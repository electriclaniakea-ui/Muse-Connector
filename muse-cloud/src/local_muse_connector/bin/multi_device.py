#!/usr/bin/env python3
"""Independent multi-device wrapper for Muse Connector (candidate, 2026-12-28).

Does not modify or replace the original single-device client.

Implicit cloud enrolment (2026-12-31): before listing devices, syncing,
resolving a project or routing, the wrapper pulls /v1/workspace through an
already-bound entry point and auto-registers every directory device by its
full device id, for any current or future device (no hard-coded roster).
Directory registration makes a device *visible* (locatable, online state
tracked); it never makes it *executable*. Execution still requires an
independent binding (provider + HTTPS MagicDNS host + full device id) in the
device table, live catalog verification, and the local approval flow. No
keys are copied and no address or credential is trusted from a replica.
No real device is contacted by the offline self-test.
"""
import argparse, contextlib, copy, hashlib, json, os, re, subprocess, sys, tempfile, time
import urllib.error, urllib.request, uuid
if os.name != "nt":
    import fcntl
else:
    import msvcrt
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, "/opt/muse/skills/custom-connector-setup/bin")
try:
    from dynamic_credentials import add_surrogate_to_request
except Exception:  # offline environments: real calls fail closed below
    add_surrogate_to_request = None

SKILL_DIR = Path(__file__).resolve().parent.parent
DEFAULT_DEVICES = SKILL_DIR / "references" / "devices.json"
DEFAULT_REPLICA_DIR = Path.home() / "workspace" / "private" / "muse-connector" / "replicas"
DEFAULT_STATE = Path.home() / "workspace" / "private" / "muse-connector" / "thread-routes.json"
DEFAULT_DIRECTORY = Path.home() / "workspace" / "private" / "muse-connector" / "directory-devices.json"
DEFAULT_TAILSCALE_NODES = Path.home() / "workspace" / "private" / "muse-connector" / "tailscale-nodes.json"
TAILSCALE_BIN = "/opt/hatch/bin/tailscale"
# A directory refresh younger than this is reused instead of re-pulling
# /v1/workspace on every routing call; enrolment still happens automatically
# on the first call and whenever the registry goes stale.
DIRECTORY_TTL_SECS = 60
# Tool schemas and workspace routing metadata change far less often than tasks.
# Cache only the public catalog snapshot; every actual tool call is still
# authorised by the target device gateway.
CATALOG_TTL_SECS = 45
DEFAULT_CATALOG_CACHE = Path.home() / "workspace" / "private" / "muse-connector" / "catalog-cache.json"
# An online=true flag whose last-seen timestamp is older than this is stale
# and must not be treated as online.
ONLINE_STALE_SECS = 600
THREAD_ID_RE = re.compile(
    r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")
CONNECTOR_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$")
PREFIX_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]*__$")
PROJECT_KEY_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$")
# Unified-workspace logical key for the default Muse-Inbox project. It is a
# shared-table locator only: never use it (or any merged logical key) as a
# tool prefix. The executable prefix is location.projectKey + "__", verified
# against the target device's live catalog.
INBOX_LOGICAL_KEY = "p000000000000"

HOST_RE = re.compile(r"^[a-z0-9-]+\.[0-9a-z-]+\.ts\.net$")
PROVIDER_RE = re.compile(r"^custom\.[a-z0-9][a-z0-9-]*$")
DEVICE_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{7,127}$")
ALLOWED_PATH_RE = re.compile(r"^/v1/(catalog|catalog/revision|guide|workspace|call|skills/[A-Za-z0-9_-]+)$")
ABS_PATH_RE = re.compile(r"^([A-Za-z]:[\\/]|\\\\|/)")
FORBIDDEN_KEYS = {"token", "secret", "password", "credential", "credentials", "api_key", "apikey", "authorization"}

class MultiDeviceError(RuntimeError):
    pass

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        raise MultiDeviceError("redirect refused, verify the endpoint")

def opener():
    proxy = os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy")
    if not proxy:
        raise MultiDeviceError("HTTPS_PROXY is not set; cannot reach the tailnet")
    port = os.environ.get("GATEWAY_PROXY_PORT", "3130")
    tunnel = proxy.rsplit(":", 1)[0] + f":{port}"
    return urllib.request.build_opener(
        urllib.request.ProxyHandler({"https": tunnel, "http": tunnel}), NoRedirect())

def load_devices(path=DEFAULT_DEVICES):
    """Strict whitelist table. Entries: {device_id, name, provider, host}."""
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    if not isinstance(data, dict) or data.get("version") != 1 or not isinstance(data.get("devices"), list):
        raise MultiDeviceError("device table must be {version:1, devices:[...]}")
    seen = set(); out = []
    for e in data["devices"]:
        if not isinstance(e, dict) or set(e) != {"device_id", "name", "provider", "host"}:
            raise MultiDeviceError("device entry must have exactly device_id/name/provider/host")
        if not DEVICE_ID_RE.fullmatch(str(e["device_id"])):
            raise MultiDeviceError("invalid full device id in table")
        if not PROVIDER_RE.fullmatch(str(e["provider"])):
            raise MultiDeviceError("invalid provider in table")
        if not HOST_RE.fullmatch(str(e["host"])):
            raise MultiDeviceError("host must be an HTTPS MagicDNS name")
        if e["device_id"] in seen:
            raise MultiDeviceError("duplicate device id in table")
        seen.add(e["device_id"]); out.append(dict(e))
    return out

def select_device(devices, selector):
    hits = [d for d in devices if d["device_id"] == selector or d["name"] == selector]
    if len(hits) != 1:
        raise MultiDeviceError("target device not uniquely found in whitelist; not rerouting")
    return hits[0]

def build_request(device, method, path, body=None):
    if path == "/v1/peer-sync" or path.startswith("/v1/peer-sync"):
        raise MultiDeviceError("direct /v1/peer-sync calls are forbidden")
    if not ALLOWED_PATH_RE.fullmatch(path):
        raise MultiDeviceError(f"path not in whitelist: {path}")
    req = urllib.request.Request(
        f"https://{device['host']}{path}", method=method,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"Content-Type": "application/json",
                 "X-Muse-Device": device["device_id"]})
    if add_surrogate_to_request is None:
        raise MultiDeviceError("credential helper unavailable; failing closed")
    add_surrogate_to_request(req, device["provider"], allowed_hosts=[device["host"]])
    return req

def real_transport(device, method, path, body=None, timeout=30):
    req = build_request(device, method, path, body)
    try:
        with opener().open(req, timeout=timeout) as r:
            raw = r.read().decode()
            return r.status, json.loads(raw) if raw.strip() else None
    except urllib.error.HTTPError as e:
        raw = e.read().decode(errors="replace")
        try: return e.code, json.loads(raw) if raw.strip() else None
        except json.JSONDecodeError: return e.code, {"error": "non_json_response"}

def verify_catalog(device, catalog):
    """Returns requireTarget. Old catalogs without device -> None (use original client)."""
    if not isinstance(catalog, dict):
        raise MultiDeviceError("catalog is not an object")
    dev = catalog.get("device")
    if dev is None:
        return None
    if not isinstance(dev, dict) or dev.get("id") != device["device_id"]:
        raise MultiDeviceError("catalog device id mismatch; wrong machine, aborting")
    if not isinstance(dev.get("name"), str) or not isinstance(dev.get("requireTarget"), bool):
        raise MultiDeviceError("catalog device must carry name and requireTarget")
    return dev["requireTarget"]

def _scan_forbidden(obj):
    if isinstance(obj, dict):
        for k, v in obj.items():
            if str(k).lower() in FORBIDDEN_KEYS:
                raise MultiDeviceError("workspace payload contains a forbidden credential-like key")
            _scan_forbidden(v)
    elif isinstance(obj, list):
        for v in obj: _scan_forbidden(v)

def validate_workspace(device, ws):
    _scan_forbidden(ws)
    if not isinstance(ws, dict) or ws.get("version") != 1:
        raise MultiDeviceError("workspace version must be 1")
    if ws.get("id") != device["device_id"]:
        raise MultiDeviceError("workspace id mismatch; wrong machine, aborting")
    if not isinstance(ws.get("devices"), list) or not isinstance(ws.get("projects"), list):
        raise MultiDeviceError("workspace devices/projects must be lists")
    for d in ws["devices"]:
        if not isinstance(d, dict) or not DEVICE_ID_RE.fullmatch(str(d.get("id", ""))) \
           or not isinstance(d.get("name"), str) or not isinstance(d.get("seq"), int):
            raise MultiDeviceError("workspace device entry must be {id,name,seq}")
        # Optional online flag (newer servers): boolean only when present.
        # Missing or non-boolean never counts as online.
        if "online" in d and not isinstance(d["online"], bool):
            raise MultiDeviceError("workspace device online must be a boolean when present")
        for ts_key in ("lastSeenAt", "updatedAt", "seenAt"):
            if ts_key in d and not isinstance(d[ts_key], (str, int, float)):
                raise MultiDeviceError(f"workspace device {ts_key} must be a timestamp")
    for p in ws["projects"]:
        # New unified schema: {key,name,locations:[{deviceId,projectKey,folders}],
        # chats:[{deviceId,projectKey,title,id?,connectorId?}]}. The legacy
        # schema {key,name,stamp,locations:[{deviceId,folders}]} stays valid.
        if not isinstance(p, dict) or not isinstance(p.get("key"), str) \
           or not PROJECT_KEY_RE.fullmatch(p["key"]) \
           or not isinstance(p.get("name"), str) \
           or not isinstance(p.get("locations"), list):
            raise MultiDeviceError("workspace project must be {key,name,locations}")
        for loc in p["locations"]:
            if not isinstance(loc, dict) or not DEVICE_ID_RE.fullmatch(str(loc.get("deviceId", ""))) \
               or not isinstance(loc.get("folders"), list) \
               or not all(isinstance(f, str) and ABS_PATH_RE.match(f) for f in loc["folders"]):
                raise MultiDeviceError("workspace location must be {deviceId,projectKey?,folders:[absolute paths]}")
            if "projectKey" in loc and not (isinstance(loc["projectKey"], str)
                                            and PROJECT_KEY_RE.fullmatch(loc["projectKey"])):
                raise MultiDeviceError("workspace location projectKey is malformed")
        chats = p.get("chats", [])
        if not isinstance(chats, list):
            raise MultiDeviceError("workspace project chats must be a list")
        for chat in chats:
            if not isinstance(chat, dict) \
               or not DEVICE_ID_RE.fullmatch(str(chat.get("deviceId", ""))) \
               or not (isinstance(chat.get("projectKey"), str)
                       and PROJECT_KEY_RE.fullmatch(chat["projectKey"])) \
               or not isinstance(chat.get("title"), str):
                raise MultiDeviceError("workspace chat must be {deviceId,projectKey,title,id?,connectorId?}")
            for opt in ("id", "connectorId"):
                if opt in chat and not isinstance(chat[opt], str):
                    raise MultiDeviceError(f"workspace chat {opt} must be a string")
    return ws

def _norm_win_path(path):
    return str(path).replace("/", "\\").rstrip("\\").casefold()

def _path_within(path, folder):
    path, folder = _norm_win_path(path), _norm_win_path(folder)
    return path == folder or path.startswith(folder + "\\")

def workspace_locations(ws):
    """Flatten the shared table into per-device locations (locator only).

    Ordinary same-name projects keep separate logical keys and are never
    merged here; Muse-Inbox locations keep each device's own projectKey.
    """
    out = []
    for p in ws.get("projects", []):
        for loc in p.get("locations", []):
            project_key = loc.get("projectKey")
            out.append({"logical_key": p["key"], "name": p["name"],
                        "device_id": loc["deviceId"], "project_key": project_key,
                        "prefix": (project_key + "__") if project_key else None,
                        "folders": list(loc.get("folders", []))})
    return out

def resolve_workspace_location(ws, device_id=None, logical_key=None,
                               project_name=None, target_path=None):
    """Resolve exactly one location from the shared table, or raise.

    The table only locates; it grants no authorisation. Ambiguity (including
    same-name projects on different keys/devices, or a path under several
    locations) is an error the caller must ask about, never a guess.
    """
    hits = workspace_locations(ws)
    if device_id: hits = [h for h in hits if h["device_id"] == device_id]
    if logical_key: hits = [h for h in hits if h["logical_key"] == logical_key]
    if project_name: hits = [h for h in hits if h["name"] == project_name]
    if target_path:
        hits = [h for h in hits
                if any(_path_within(target_path, f) for f in h["folders"])]
    if len(hits) != 1:
        raise MultiDeviceError(
            f"workspace location matches {len(hits)} candidates; ask the user, not guessing")
    return hits[0]

def workspace_chat_hints(ws, thread_id):
    """Chats-table entries for a verified thread UUID (hints, not authority).

    Only an exact UUID id counts. local: ids, titles and favourites are not
    authorisation and are ignored here.
    """
    thread_id = thread_id.lower()
    out = []
    for p in ws.get("projects", []):
        for chat in p.get("chats", []) or []:
            cid = chat.get("id")
            if isinstance(cid, str) and THREAD_ID_RE.fullmatch(cid) \
                    and cid.lower() == thread_id:
                out.append({"logical_key": p["key"], "name": p["name"],
                            "device_id": chat["deviceId"],
                            "project_key": chat["projectKey"],
                            "connector_id": chat.get("connectorId"),
                            "title": chat["title"]})
    return out

def save_replica(replica_dir, device, workspace):
    """Atomic save, separated by source device. Index only: no files/credentials."""
    replica_dir = Path(replica_dir); replica_dir.mkdir(parents=True, exist_ok=True)
    try: os.chmod(replica_dir, 0o700)
    except OSError: pass
    target = replica_dir / f"{device['device_id']}.json"
    payload = {"sourceDeviceId": device["device_id"], "workspace": workspace}
    fd, tmp = tempfile.mkstemp(dir=replica_dir, suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(payload, f, ensure_ascii=False); f.flush(); os.fsync(f.fileno())
        os.chmod(tmp, 0o600); os.replace(tmp, target)
    finally:
        if os.path.exists(tmp): os.unlink(tmp)
    return target

def load_replica(replica_dir, device_id):
    if not DEVICE_ID_RE.fullmatch(str(device_id)):
        raise MultiDeviceError("invalid device id")
    p = Path(replica_dir) / f"{device_id}.json"
    if not p.exists():
        return None
    data = json.loads(p.read_text(encoding="utf-8"))
    if data.get("sourceDeviceId") != device_id:
        raise MultiDeviceError("replica source mismatch")
    return data["workspace"]

def sync_device(device, replica_dir=DEFAULT_REPLICA_DIR, transport=real_transport):
    """Catalog first; only fetch workspace when requireTarget=true."""
    status, catalog = transport(device, "GET", "/v1/catalog")
    if status != 200:
        raise MultiDeviceError(f"catalog failed with HTTP {status}; not rerouting")
    require = verify_catalog(device, catalog)
    if require is None:
        return {"device": device["device_id"], "mode": "legacy", "replica": None}
    if require is not True:
        return {"device": device["device_id"], "mode": "replica-disabled", "replica": None}
    status, ws = transport(device, "GET", "/v1/workspace")
    if status != 200:
        raise MultiDeviceError(f"workspace failed with HTTP {status}; not rerouting")
    validate_workspace(device, ws)
    path = save_replica(replica_dir, device, ws)
    return {"device": device["device_id"], "mode": "synced", "replica": str(path),
            "projects": len(ws["projects"])}

# --- Implicit cloud enrolment (directory registry) -------------------------
# Every list/sync/resolve/route entry point first pulls /v1/workspace via an
# already-bound device and auto-registers all directory devices by full id.
# Registration is visibility only: `executable` stays False until the device
# has its own binding in the device table. Online is True only for an
# explicit boolean true that is not stale; missing/expired means not online.

def _parse_ts(value):
    if isinstance(value, (int, float)):
        return float(value) / 1000.0 if value > 1e11 else float(value)
    if isinstance(value, str):
        try:
            return datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp()
        except ValueError:
            return None
    return None

def device_online(entry, now=None):
    """True only for explicit online=true with a fresh (or absent) timestamp.

    Missing field, false, non-boolean, or a last-seen timestamp older than
    ONLINE_STALE_SECS all mean *not* online. Returns True/False/None where
    None is unknown (field absent) -- callers must not treat None as online.
    """
    if not isinstance(entry, dict) or "online" not in entry:
        return None
    if entry["online"] is not True:
        return False
    now = time.time() if now is None else now
    for ts_key in ("lastSeenAt", "updatedAt", "seenAt"):
        if ts_key in entry:
            ts = _parse_ts(entry[ts_key])
            if ts is None or now - ts > ONLINE_STALE_SECS:
                return False
            break
    return True

def _empty_directory():
    return {"version": 1, "devices": {}, "refreshed_at": None}

def _load_directory_unlocked(path):
    path = Path(path)
    if not path.exists():
        return _empty_directory()
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict) or data.get("version") != 1 \
            or not isinstance(data.get("devices"), dict):
        raise MultiDeviceError("directory registry is malformed; refusing to overwrite it")
    return data

def _directory_path(path=None):
    if path is not None:
        return Path(path)
    env = os.environ.get("MUSE_CONNECTOR_DIRECTORY")
    return Path(env) if env else DEFAULT_DIRECTORY

def read_directory(path=None):
    path = _directory_path(path)
    with _state_lock(path):
        return copy.deepcopy(_load_directory_unlocked(path))

def _update_directory(path, mutator):
    with _state_lock(path):
        data = _load_directory_unlocked(path)
        result = mutator(data)
        _save_state_unlocked(path, data)
        return copy.deepcopy(result)

def register_directory_devices(ws, bound_ids, source_device_id,
                               path=None, now=None):
    path = _directory_path(path)
    """Auto-register every workspace device by full id (visibility only)."""
    now = time.time() if now is None else now
    stamp = datetime.fromtimestamp(now, timezone.utc).isoformat()
    def apply(data):
        seen = set()
        for entry in ws.get("devices", []):
            device_id = entry["id"]
            seen.add(device_id)
            prior = data["devices"].get(device_id, {})
            data["devices"][device_id] = {
                "device_id": device_id,
                "name": entry.get("name"),
                "seq": entry.get("seq"),
                "online": device_online(entry, now),
                "visible": True,
                "executable": device_id in bound_ids,
                "bound": device_id in bound_ids,
                "stale": False,
                "source_device_id": source_device_id,
                "first_seen_at": prior.get("first_seen_at", stamp),
                "last_seen_at": stamp,
            }
        for device_id, record in data["devices"].items():
            if device_id not in seen:
                # No longer in the directory: keep the record for continuity
                # but it is stale and must not count as online or visible-now.
                record["stale"] = True
                record["online"] = False
                record["executable"] = device_id in bound_ids
                record["bound"] = device_id in bound_ids
        data["refreshed_at"] = stamp
        return data
    return _update_directory(path, apply)

def refresh_directory(devices, replica_dir=DEFAULT_REPLICA_DIR,
                      path=None, transport=real_transport,
                      force=False, ttl=DIRECTORY_TTL_SECS):
    """Pull /v1/workspace via a bound entry and auto-register directory devices.

    Returns a summary dict. Raises only when no bound device could be synced
    at all; callers on the execution path may treat that as non-fatal because
    catalog verification still gates every executable call.
    """
    if not force:
        try:
            current = read_directory(path)
            refreshed = _parse_ts(current.get("refreshed_at"))
            if refreshed is not None and time.time() - refreshed < ttl \
                    and current.get("devices"):
                return {"refreshed": False, "reason": "within_ttl",
                        "devices": len(current["devices"])}
        except Exception:
            pass
    path = _directory_path(path)
    bound_ids = {d["device_id"] for d in devices}
    errors = []
    for device in devices:
        try:
            result = sync_device(device, replica_dir, transport)
            if result["mode"] != "synced":
                errors.append(f"{device['name']}: {result['mode']}")
                continue
            ws = load_replica(replica_dir, device["device_id"])
            registry = register_directory_devices(
                ws, bound_ids, device["device_id"], path=path)
            records = list(registry["devices"].values())
            return {"refreshed": True, "source": device["device_id"],
                    "devices": len(records),
                    "visible": sum(1 for r in records if r["visible"] and not r["stale"]),
                    "executable": sum(1 for r in records if r["executable"]),
                    "online": sum(1 for r in records if r["online"] is True)}
        except Exception as e:
            errors.append(f"{device['name']}: {type(e).__name__}")
    raise MultiDeviceError(
        "implicit enrolment refresh failed via every bound entry; "
        "directory state unchanged, nothing rerouted")

def refresh_directory_best_effort(devices, **kwargs):
    try:
        return refresh_directory(devices, **kwargs)
    except Exception as e:
        return {"refreshed": False, "error": type(e).__name__}

def list_devices(devices, replica_dir=DEFAULT_REPLICA_DIR,
                 path=None, transport=real_transport):
    """Refresh enrolment, then list visible devices with executable flags."""
    summary = refresh_directory_best_effort(
        devices, replica_dir=replica_dir, path=path, transport=transport)
    bound_ids = {d["device_id"] for d in devices}
    try:
        registry = read_directory(path)["devices"]
    except Exception:
        registry = {}
    out = []
    for device_id, record in sorted(registry.items()):
        out.append({"device_id": device_id, "name": record.get("name"),
                    "visible": bool(record.get("visible")) and not record.get("stale"),
                    "stale": bool(record.get("stale")),
                    "online": record.get("online"),
                    "executable": device_id in bound_ids,
                    "bound": device_id in bound_ids})
    for device in devices:  # bound but never seen in a directory pull
        if device["device_id"] not in registry:
            out.append({"device_id": device["device_id"], "name": device["name"],
                        "visible": False, "stale": False, "online": None,
                        "executable": True, "bound": True})
    # Any tailnet node, Connector or not, discovered read-only. Nodes are
    # never name-matched to Connector devices and never gain execution.
    ts = tailscale_nodes()
    return {"refresh": summary, "devices": out,
            "tailscale": {"available": ts["available"], "count": ts["count"],
                          "network_online_known": ts["network_online_known"],
                          "nodes": ts["nodes"]}}

def backfill_threads(devices, replica_dir=DEFAULT_REPLICA_DIR,
                     directory_path=None, state_path=DEFAULT_STATE,
                     transport=real_transport):
    """Backfill historical thread routes from the workspace chats table.

    Only entries carrying a verified thread UUID plus that project's own
    connectorId are used; titles are never guessed. Existing identical
    routes are deduplicated, existing conflicting routes are left untouched,
    and chats on devices without an independent binding are counted as
    skipped (visible, not executable). Registration itself only reads the
    live catalog; no local task is run and no chat message is sent.
    """
    refresh_directory(devices, replica_dir=replica_dir, path=directory_path,
                      transport=transport, force=True)
    bound = {d["device_id"]: d for d in devices}
    ws = None
    for device in devices:
        ws = load_replica(replica_dir, device["device_id"])
        if ws is not None:
            break
    if ws is None:
        raise MultiDeviceError("no workspace replica available after refresh")
    counts = {"candidates": 0, "registered": 0, "already": 0,
              "conflict": 0, "unbound_device": 0, "failed": 0,
              "no_uuid": 0}
    seen = {}
    for project in ws.get("projects", []):
        for chat in project.get("chats", []) or []:
            thread_id = chat.get("id")
            if not (isinstance(thread_id, str) and THREAD_ID_RE.fullmatch(thread_id)):
                counts["no_uuid"] += 1
                continue
            thread_id = thread_id.lower()
            connector_id = chat.get("connectorId")
            if not connector_id or not chat.get("projectKey"):
                continue  # bookmarks do not grant execution
            prefix = chat["projectKey"] + "__"
            key = (connector_id, prefix, chat["deviceId"])
            if thread_id in seen:
                if seen[thread_id] != key:
                    counts["conflict"] += 1
                continue
            seen[thread_id] = key
            counts["candidates"] += 1
            existing = read_state(state_path)["threads"].get(thread_id)
            if existing is not None:
                if existing.get("connector_id") == connector_id \
                        and existing.get("prefix") == prefix \
                        and existing.get("device_id") == chat["deviceId"]:
                    counts["already"] += 1
                else:
                    counts["conflict"] += 1  # never overwrite a conflict
                continue
            device = bound.get(chat["deviceId"])
            if device is None or not connector_id:
                counts["unbound_device"] += 1
                continue
            try:
                register_thread(thread_id, connector_id, prefix, devices,
                                device_selector=device["device_id"],
                                path=state_path, transport=transport)
                # Read back and verify the persisted route matches.
                saved = read_state(state_path)["threads"].get(thread_id)
                if saved and saved.get("connector_id") == connector_id \
                        and saved.get("prefix") == prefix \
                        and saved.get("device_id") == chat["deviceId"]:
                    counts["registered"] += 1
                else:
                    counts["failed"] += 1
            except Exception:
                counts["failed"] += 1
    counts["threads_total"] = len(read_state(state_path)["threads"])
    return counts

# --- Tailscale node discovery (read-only list only) ------------------------
# Listing devices also reads the existing tailnet node list via the native
# read-only `tailscale status` tool, so any current or future node is
# discovered even without a Connector. This never sends a request to a new
# address, never changes the network, never adds authorisation and never
# collects credentials. Nodes cannot be reliably matched to Connector
# devices from this list (that would be name guessing), so every node is
# shown independently with executable=False; Connector online/executable
# state comes only from the directory registry above. The status output
# carries no per-node online flag, so network_online stays None (unknown)
# unless a future version explicitly reports it.

def parse_tailscale_status(text):
    """Parse native status text into nodes. Addresses are hashed, not kept.

    Real shape: a help preamble, a tailnet line, this VM's own bare address
    lines, then one ``name<TAB>ipv4, ipv6`` line per other node. There is
    no per-node online marker in this output.
    """
    lines = [l.rstrip() for l in text.splitlines() if l.strip()]
    tab_at = [i for i, l in enumerate(lines) if "\t" in l]
    if not tab_at:
        raise MultiDeviceError("tailscale status has no device list")
    ip_re = re.compile(r"^(\d{1,3}\.){3}\d{1,3}$|^[0-9a-fA-F:]*:[0-9a-fA-F:]+$")
    self_addrs = [l.strip() for l in lines[:tab_at[0]]
                  if ip_re.fullmatch(l.strip())]
    raw = []
    if self_addrs:
        raw.append({"name": None, "addresses": ", ".join(self_addrs),
                    "self": True})
    for i in tab_at:
        name, _, rest = lines[i].partition("\t")
        raw.append({"name": name.strip(), "addresses": rest.strip(),
                    "self": False})
    out = []
    for node in raw:
        lowered = node["addresses"].lower()
        if "offline" in lowered:
            online = False
        elif "online" in lowered or "active" in lowered:
            online = True
        else:
            online = None  # not reported: unknown, never assumed online
        digest = hashlib.sha256(
            (str(node["name"]) + "|" + node["addresses"]).encode()).hexdigest()
        out.append({"node_key": digest, "name": node["name"],
                    "self": node["self"], "network_online": online,
                    "connector_matched": False, "executable": False})
    return out

def tailscale_nodes(path=None, runner=None):
    """Read the tailnet node list on demand and register nodes by hash."""
    if runner is None:
        def runner():
            binary = os.environ.get("MUSE_CONNECTOR_TAILSCALE_BIN", TAILSCALE_BIN)
            return subprocess.run([binary, "status"],
                                  capture_output=True, text=True, timeout=20)
    try:
        result = runner()
        text = result.stdout if hasattr(result, "stdout") else str(result)
        if getattr(result, "returncode", 0) != 0 or not text.strip():
            raise MultiDeviceError("tailscale status unavailable")
        nodes = parse_tailscale_status(text)
    except Exception:
        # Python could not read the list: caller falls back to the native
        # read-only tool step documented in SKILL.md. Never fabricate nodes.
        return {"available": False, "nodes": [], "count": 0,
                "network_online_known": 0}
    registry_path = Path(path) if path else Path(
        os.environ.get("MUSE_CONNECTOR_TAILSCALE_NODES",
                       DEFAULT_TAILSCALE_NODES))
    stamp = datetime.now(timezone.utc).isoformat()
    def apply(data):
        seen = set()
        for node in nodes:
            seen.add(node["node_key"])
            prior = data["devices"].get(node["node_key"], {})
            data["devices"][node["node_key"]] = {
                "name": node["name"], "self": node["self"],
                "network_online": node["network_online"],
                "connector_matched": False, "executable": False,
                "stale": False,
                "first_seen_at": prior.get("first_seen_at", stamp),
                "last_seen_at": stamp}
        for key, record in data["devices"].items():
            if key not in seen:
                record["stale"] = True
                record["network_online"] = None
        data["refreshed_at"] = stamp
        return data
    try:
        _update_directory(registry_path, apply)
    except Exception:
        pass  # discovery display must not fail on registry bookkeeping
    return {"available": True, "nodes": nodes, "count": len(nodes),
            "network_online_known": sum(
                1 for n in nodes if n["network_online"] is not None)}


def call_tool(device, name, arguments, transport=real_transport):
    status, body = transport(device, "POST", "/v1/call", {"name": name, "arguments": arguments})
    return status, body

# --- Per-thread (side-chat) device routing ---------------------------------
# A thread is identified only by the thread_id explicitly supplied in a
# Connector registration (the side-chat URL UUID). Titles are never used to
# infer it. Each thread has its own current target; every submitted task
# snapshots device/project/connector and gets a receipt bound to that thread,
# so switching a thread never reroutes or interrupts its earlier tasks.

def _now():
    return datetime.now(timezone.utc).isoformat()

def _validate_thread_id(thread_id):
    if not isinstance(thread_id, str) or not THREAD_ID_RE.fullmatch(thread_id):
        raise MultiDeviceError("thread_id must be the explicit side-chat UUID; ask the user if it is not uniquely known")
    return thread_id.lower()

def _validate_connector(connector_id, prefix):
    if not isinstance(connector_id, str) or not CONNECTOR_ID_RE.fullmatch(connector_id):
        raise MultiDeviceError("invalid connector_id")
    if not isinstance(prefix, str) or not PREFIX_RE.fullmatch(prefix):
        raise MultiDeviceError("invalid project prefix")
    return connector_id, prefix

def _empty_state():
    return {"version": 1, "threads": {}, "tasks": {}}

def _load_state_unlocked(path):
    path = Path(path)
    if not path.exists():
        return _empty_state()
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict) or data.get("version") != 1 \
            or not isinstance(data.get("threads"), dict) \
            or not isinstance(data.get("tasks"), dict):
        raise MultiDeviceError("thread route state is malformed; refusing to overwrite it")
    return data

def _save_state_unlocked(path, state):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    try: os.chmod(path.parent, 0o700)
    except OSError: pass
    fd, tmp = tempfile.mkstemp(dir=path.parent, suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(state, f, ensure_ascii=False, sort_keys=True)
            f.flush(); os.fsync(f.fileno())
        os.chmod(tmp, 0o600); os.replace(tmp, path)
        if os.name == 'nt': return
        dir_fd = os.open(path.parent, os.O_RDONLY)
        try: os.fsync(dir_fd)
        finally: os.close(dir_fd)
    finally:
        if os.path.exists(tmp): os.unlink(tmp)

@contextlib.contextmanager
def _state_lock(path):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    try: os.chmod(path.parent, 0o700)
    except OSError: pass
    with open(path.with_suffix(path.suffix + ".lock"), "a+", encoding="utf-8") as lock:
        try: os.chmod(path.with_suffix(path.suffix + ".lock"), 0o600)
        except OSError: pass
        if os.name == 'nt':
            lock.seek(0)
            msvcrt.locking(lock.fileno(), msvcrt.LK_LOCK, 1)
            try: yield
            finally:
                lock.seek(0)
                msvcrt.locking(lock.fileno(), msvcrt.LK_UNLCK, 1)
            return
        fcntl.flock(lock.fileno(), fcntl.LOCK_EX)
        try: yield
        finally: fcntl.flock(lock.fileno(), fcntl.LOCK_UN)

def read_state(path=DEFAULT_STATE):
    with _state_lock(path):
        return copy.deepcopy(_load_state_unlocked(path))

def _update_state(path, mutator):
    """Locked read-modify-write; mutator(state) -> result. No save on error."""
    with _state_lock(path):
        state = _load_state_unlocked(path)
        result = mutator(state)
        _save_state_unlocked(path, state)
        return copy.deepcopy(result)

def get_thread_route(thread_id, path=DEFAULT_STATE):
    thread_id = _validate_thread_id(thread_id)
    route = read_state(path)["threads"].get(thread_id)
    if route is None:
        raise MultiDeviceError("thread has no registered device route; register it explicitly first")
    return route

def _catalog_cache_key(device):
    return str(device["device_id"]) + "|" + str(device["host"]).lower()

def fetch_catalog(device, transport=real_transport, force=False,
                  ttl=CATALOG_TTL_SECS, cache_path=None):
    """Read a short-lived, private catalog snapshot across CLI invocations.

    Registration/switching forces a live read. Normal task routing reuses the
    snapshot for a short window. This is a performance cache, never an
    execution grant: /v1/call still reaches the target gateway, which checks
    the live device, project, connector and tool permissions.
    """
    cache_path = Path(cache_path) if cache_path else DEFAULT_CATALOG_CACHE
    key = _catalog_cache_key(device)
    stale = None
    if transport is real_transport and not force:
        try:
            with _state_lock(cache_path):
                cache = json.loads(cache_path.read_text(encoding="utf-8")) if cache_path.exists() else {"version": 1, "entries": {}}
                row = cache.get("entries", {}).get(key)
                if (cache.get("version") == 1 and isinstance(row, dict)
                        and isinstance(row.get("catalog"), dict)
                        and isinstance(row.get("saved_at"), (int, float))
                        and time.time() >= row["saved_at"]):
                    if time.time() - row["saved_at"] <= ttl:
                        return copy.deepcopy(row["catalog"])
                    stale = row["catalog"]
        except Exception:
            # A corrupt or unavailable cache is a miss; never trust it.
            pass
    catalog = None
    if stale and stale.get("revision"):
        status, info = transport(device, "GET", "/v1/catalog/revision")
        if (status == 200 and isinstance(info, dict) and info.get("id") == device["device_id"]
                and info.get("revision") == stale["revision"]):
            catalog = stale
    if catalog is None:
        status, catalog = transport(device, "GET", "/v1/catalog")
    if status != 200 or not isinstance(catalog, dict):
        raise MultiDeviceError(f"catalog failed with HTTP {status}; keeping the previous target")
    if transport is real_transport and isinstance(catalog.get("device"), dict) and catalog["device"].get("id") == device["device_id"]:
        try:
            with _state_lock(cache_path):
                cache = json.loads(cache_path.read_text(encoding="utf-8")) if cache_path.exists() else {"version": 1, "entries": {}}
                if not isinstance(cache, dict) or cache.get("version") != 1 or not isinstance(cache.get("entries"), dict):
                    cache = {"version": 1, "entries": {}}
                cache["entries"][key] = {"saved_at": time.time(), "catalog": catalog}
                # Bound growth when devices are removed/repaired.
                if len(cache["entries"]) > 64:
                    cache["entries"] = dict(list(cache["entries"].items())[-64:])
                _save_state_unlocked(cache_path, cache)
        except Exception:
            # Cache persistence must never block a live, successful request.
            pass
    return catalog

def verify_thread_target(device, catalog, connector_id, prefix):
    """Verify device identity plus project/connector permission in a live catalog."""
    connector_id, prefix = _validate_connector(connector_id, prefix)
    require = verify_catalog(device, catalog)
    if require is None:
        raise MultiDeviceError("catalog has no device identity; cannot use it for per-thread routing")
    if catalog.get("protocol") != "workspace-v2" and not (catalog.get("mode") == "multi" and catalog.get("linked") is True):
        raise MultiDeviceError("catalog has no workspace routing metadata; connector permission cannot be verified")
    projects = [p for p in catalog.get("projects", [])
                if isinstance(p, dict) and p.get("prefix") == prefix]
    if len(projects) != 1:
        raise MultiDeviceError("project prefix not uniquely present on this device; keeping the previous target")
    project = projects[0]
    if project.get("blocked") or connector_id not in (project.get("connectorIds") or []):
        raise MultiDeviceError("connector_id is not authorised for this project on this device; keeping the previous target")
    tools = [t.get("name") for t in catalog.get("tools", []) if isinstance(t, dict)]
    if not any(isinstance(n, str) and n.startswith(prefix) for n in tools):
        raise MultiDeviceError("no tools exposed for this project prefix; keeping the previous target")
    return {"name": project.get("name"), "prefix": prefix, "mode": project.get("mode")}

def _route_record(thread_id, device, connector_id, project, revision):
    return {"thread_id": thread_id, "device_id": device["device_id"],
            "device_name": device["name"], "connector_id": connector_id,
            "prefix": project["prefix"], "project": project,
            "revision": revision, "updated_at": _now()}

def set_thread_target(thread_id, device, connector_id, prefix,
                      path=DEFAULT_STATE, transport=real_transport, devices=None):
    """Register or switch one thread only, after live catalog verification.

    Verification happens outside the lock; the write is a compare-and-swap on
    the thread revision, so a concurrent change to the same thread fails
    instead of being silently overwritten, and other threads are untouched.
    On any verification failure the previous target is kept.
    """
    thread_id = _validate_thread_id(thread_id)
    connector_id, prefix = _validate_connector(connector_id, prefix)
    # Implicit enrolment before routing: refresh the directory registry via
    # a bound entry (TTL-cached). Best-effort here; live catalog verification
    # below remains the gate for the executable target itself.
    refresh_directory_best_effort(devices or [device], transport=transport)
    before = read_state(path)["threads"].get(thread_id)
    expected = before.get("revision", 0) if before else 0
    project = verify_thread_target(device, fetch_catalog(device, transport, force=True),
                                   connector_id, prefix)
    def apply(state):
        current = state["threads"].get(thread_id)
        if (current.get("revision", 0) if current else 0) != expected:
            raise MultiDeviceError("thread target changed concurrently; re-read it and retry, nothing was overwritten")
        record = _route_record(thread_id, device, connector_id, project, expected + 1)
        state["threads"][thread_id] = record
        return record
    return _update_state(path, apply)

def register_thread(thread_id, connector_id, prefix, devices, device_selector=None,
                    path=DEFAULT_STATE, transport=real_transport):
    """Register a Connector-supplied thread/connector/prefix triple.

    With an explicit device selector, verify against that bound device only.
    Without one, check every independently bound device and register only on
    exactly one match; zero or multiple matches save nothing and the caller
    must ask the user. Never trusts a workspace replica for the address.
    """
    thread_id = _validate_thread_id(thread_id)
    connector_id, prefix = _validate_connector(connector_id, prefix)
    previous = read_state(path)["threads"].get(thread_id)
    if previous and previous["connector_id"] == connector_id and previous["prefix"] == prefix:
        current = _device_by_id(devices, previous["device_id"])
        verify_thread_target(current, fetch_catalog(current, transport, force=True), connector_id, prefix)
        return previous
    if device_selector:
        return set_thread_target(thread_id, select_device(devices, device_selector),
                                 connector_id, prefix, path, transport, devices=devices)
    matches, errors = [], []
    for device in devices:
        try:
            verify_thread_target(device, fetch_catalog(device, transport, force=True),
                                 connector_id, prefix)
            matches.append(device)
        except Exception as e:  # per-device probe; ambiguity handled below
            errors.append(f"{device['name']}: {e}")
    if len(matches) != 1:
        raise MultiDeviceError(
            f"registration matches {len(matches)} bound devices; ask the user which device, nothing saved")
    return set_thread_target(thread_id, matches[0], connector_id, prefix, path, transport,
                             devices=devices)

def _catalog_prefix_for(device, connector_id, name, folders, transport):
    """Legacy fallback: derive the real prefix from the live catalog.

    Used when a location lacks projectKey, or its projectKey is just the
    merged Muse-Inbox logical key. Exactly one catalog project must carry
    this connector and match the name or a folder; otherwise ask.
    """
    catalog = fetch_catalog(device, transport, force=True)
    if verify_catalog(device, catalog) is None:
        raise MultiDeviceError("catalog has no device identity; keeping the previous target")
    hits = []
    for p in catalog.get("projects", []):
        if not isinstance(p, dict) or connector_id not in (p.get("connectorIds") or []):
            continue
        p_folders = p.get("folders") or ([p["folder"]] if p.get("folder") else [])
        if p.get("name") == name or any(_norm_win_path(a) == _norm_win_path(b)
                                        for a in p_folders for b in folders):
            hits.append(p)
    if len(hits) != 1 or not isinstance(hits[0].get("prefix"), str):
        raise MultiDeviceError("legacy prefix not uniquely verifiable in live catalog; ask the user, keeping the previous target")
    return hits[0]["prefix"]

def switch_thread_by_workspace(thread_id, connector_id, ws, devices,
                               explicit_device=None, target_path=None,
                               logical_key=None, project_name=None,
                               path=DEFAULT_STATE, transport=real_transport):
    """Switch one thread using the unified workspace table as a locator.

    A switch happens only when the task explicitly names a device, or the
    target file/folder uniquely locates to one location. Merely opening the
    chat on another computer (or a chats-table hint) changes nothing: with
    neither signal the current binding is returned unchanged, and a thread
    with no local directory on the opening machine keeps executing on its
    bound device. The executable prefix is location.projectKey + "__"
    (never the merged logical key, never another device's number), then
    set_thread_target verifies device/project/connector/tools against the
    target's live catalog with its independent binding; offline or missing
    authorisation keeps the original binding and raises, with no reroute.
    """
    thread_id = _validate_thread_id(thread_id)
    connector_id, _ = _validate_connector(connector_id, "p__")
    if not explicit_device and not target_path:
        return {"switched": False, "route": get_thread_route(thread_id, path),
                "reason": "no explicit device or unique target file; keeping the original binding"}
    device = select_device(devices, explicit_device) if explicit_device else None
    location = resolve_workspace_location(
        ws, device_id=device["device_id"] if device else None,
        logical_key=logical_key, project_name=project_name,
        target_path=target_path)
    if device is None:
        device = _device_by_id(devices, location["device_id"])
    project_key = location["project_key"]
    if project_key and not (location["logical_key"] == INBOX_LOGICAL_KEY
                            and project_key == INBOX_LOGICAL_KEY):
        prefix = project_key + "__"
    else:
        prefix = _catalog_prefix_for(device, connector_id, location["name"],
                                     location["folders"], transport)
    record = set_thread_target(thread_id, device, connector_id, prefix,
                               path=path, transport=transport, devices=devices)
    return {"switched": True, "route": record, "location": location}

def _device_by_id(devices, device_id):
    hits = [d for d in devices if d["device_id"] == device_id]
    if len(hits) != 1:
        raise MultiDeviceError("snapshot device is no longer uniquely bound; not rerouting to another device")
    return hits[0]

def _extract_task(body):
    """Best-effort remote task id/state from a /v1/call response body."""
    candidates = [body]
    if isinstance(body, dict):
        content = body.get("content")
        if isinstance(content, list) and content and isinstance(content[0], dict):
            try: candidates.append(json.loads(content[0].get("text", "")))
            except (TypeError, ValueError): pass
    for c in candidates:
        if isinstance(c, dict):
            for key in ("task_id", "taskId", "id"):
                if isinstance(c.get(key), str) and c[key]:
                    return c[key], c.get("state") or c.get("status")
    return None, None

def thread_call(thread_id, name, arguments, devices, path=DEFAULT_STATE,
                transport=real_transport, request_id=None):
    """Submit a tool call on the thread's current target, with a receipt.

    Device/project/connector are snapshotted and persisted (state
    'submitting') before the POST, so a switch or restart during submission
    cannot move the task; an uncertain submission is marked as such and must
    not be blindly resent.
    """
    if not isinstance(arguments, dict):
        raise MultiDeviceError("arguments must be a JSON object")
    route = get_thread_route(thread_id, path)
    device = _device_by_id(devices, route["device_id"])
    catalog = fetch_catalog(device, transport)
    verify_thread_target(device, catalog,
                         route["connector_id"], route["prefix"])
    if "connector_id" in arguments and arguments["connector_id"] != route["connector_id"]:
        raise MultiDeviceError("arguments connector_id conflicts with the thread snapshot; refusing")
    tool = name if name.startswith(route["prefix"]) else route["prefix"] + name
    args = dict(arguments); args["connector_id"] = route["connector_id"]
    receipt = {"receipt_id": uuid.uuid4().hex, "thread_id": route["thread_id"],
               "device_id": route["device_id"], "device_name": route["device_name"],
               "connector_id": route["connector_id"], "prefix": route["prefix"],
               "project": copy.deepcopy(route["project"]), "tool": tool,
               "remote_task_id": None, "state": "submitting",
               "submitted_at": _now(), "updated_at": _now()}
    import hashlib
    if request_id is not None and not re.fullmatch(r"[a-zA-Z0-9_-]{8,96}", request_id):
        raise MultiDeviceError("invalid request id")
    project = next(p for p in catalog["projects"] if isinstance(p, dict) and p.get("prefix") == route["prefix"])
    scope = project.get("logicalKey") or route["connector_id"]
    write = tool[len(route["prefix"]):] not in {
        "task_status", "project_find", "inbox_list", "inbox_read", "list_files",
        "read_file", "read_many", "search_files", "transfer_list", "notify_complete"
    }
    fingerprint = hashlib.sha256(json.dumps([tool, args, route["device_id"]], sort_keys=True).encode()).hexdigest()
    receipt.update(write_scope=scope if write else None, request_id=request_id, fingerprint=fingerprint)
    class Busy(Exception):
        pass

    def reserve(s):
        if s["threads"].get(route["thread_id"]) != route:
            raise MultiDeviceError("route changed before submission; check target again")
        for old in s["tasks"].values():
            if request_id and old.get("request_id") == request_id and old["thread_id"] == route["thread_id"]:
                if old.get("fingerprint") != fingerprint:
                    raise MultiDeviceError("request id already used with different arguments or target")
                return old
            if (write and old.get("write_scope") == scope and old["device_id"] != route["device_id"]
                    and old["state"] in {"submitting", "uncertain", "pending", "queued", "running", "preparing", "unknown"}):
                raise Busy(old)
        s["tasks"][receipt["receipt_id"]] = receipt
        return receipt
    # Do not perform network I/O under the state lock. Re-enter the same atomic
    # reservation after polling each conflicting writer at most once.
    checked = set()
    while True:
        try:
            saved = _update_state(path, reserve)
            break
        except Busy as conflict:
            old = conflict.args[0]
            rid = old["receipt_id"]
            if rid in checked or not old.get("remote_task_id") or old["state"] in {"uncertain", "unknown"}:
                raise MultiDeviceError("project busy on another device; check original receipt " + rid) from None
            checked.add(rid)
            thread_task(old["thread_id"], rid, devices, path=path, transport=transport)
    if saved["receipt_id"] != receipt["receipt_id"]:
        return {"receipt": saved, "status": saved.get("http_status", 202), "body": {"duplicate": True}}
    try:
        status, body = transport(device, "POST", "/v1/call",
                                 {"name": tool, "arguments": args})
    except Exception as e:
        def mark(s):
            r = s["tasks"][receipt["receipt_id"]]
            r["state"] = "uncertain"; r["error"] = type(e).__name__; r["updated_at"] = _now()
            return r
        _update_state(path, mark)
        raise MultiDeviceError("submission outcome uncertain; do not resend; original receipt " + receipt["receipt_id"])
    remote_id, remote_state = _extract_task(body)
    def finish(s):
        r = s["tasks"][receipt["receipt_id"]]
        r["remote_task_id"] = remote_id
        r["state"] = remote_state or ("submitted" if 200 <= status < 300 else
                                       "uncertain" if status >= 500 and status != 503 else "failed")
        r["http_status"] = status; r["updated_at"] = _now()
        return r
    receipt = _update_state(path, finish)
    return {"receipt": receipt, "status": status, "body": body}

def reconcile_receipt(thread_id, receipt_id, path=DEFAULT_STATE):
    """Explicit operator acknowledgement after checking the original device."""
    thread_id = _validate_thread_id(thread_id)
    def reconcile(s):
        r = s["tasks"].get(receipt_id)
        if not r or r["thread_id"] != thread_id or r["state"] not in {"uncertain", "unknown", "submitting"}:
            raise MultiDeviceError("receipt missing, wrong thread or not an uncertain submission")
        r["previous_state"] = r["state"]
        r["state"] = "reconciled"
        r["updated_at"] = _now()
        return r
    return _update_state(path, reconcile)

def thread_task(thread_id, receipt_id, devices, action="status",
                path=DEFAULT_STATE, transport=real_transport):
    """Query/cancel/fetch a task strictly on its receipt's original device."""
    thread_id = _validate_thread_id(thread_id)
    if action not in ("status", "result", "cancel"):
        raise MultiDeviceError("action must be status, result or cancel")
    receipt = read_state(path)["tasks"].get(receipt_id)
    if receipt is None:
        raise MultiDeviceError("unknown receipt; not guessing a device or task")
    if receipt["thread_id"] != thread_id:
        raise MultiDeviceError("receipt belongs to a different thread; refusing")
    if not receipt.get("remote_task_id"):
        raise MultiDeviceError("receipt has no remote task id (uncertain or immediate result); cannot query it")
    device = _device_by_id(devices, receipt["device_id"])
    # Identity check only: the project may since have been unlinked, but the
    # task still lives on this device and must be queried there.
    if verify_catalog(device, fetch_catalog(device, transport)) is None:
        raise MultiDeviceError("catalog has no device identity; not querying")
    args = {"id": receipt["remote_task_id"], "connector_id": receipt["connector_id"]}
    if action == "cancel": args["cancel"] = True
    status, body = transport(device, "POST", "/v1/call",
                             {"name": receipt["prefix"] + "task_status", "arguments": args})
    returned_id, remote_state = _extract_task(body)
    if not 200 <= status < 300 or returned_id != receipt["remote_task_id"]:
        remote_state = None
        if status == 200 and isinstance(body, dict) and body.get("content"):
            try:
                if json.loads(body["content"][0]["text"]).get("state") == "unknown":
                    remote_state = "unknown"
            except (KeyError, IndexError, AttributeError, TypeError, ValueError):
                pass
    def finish(s):
        r = s["tasks"][receipt_id]
        if remote_state and r["state"] in {"unknown", "uncertain", "pending", "running", "queued", "preparing", "submitted"}:
            r["state"] = remote_state
        r["updated_at"] = _now()
        return r
    receipt = _update_state(path, finish)
    return {"receipt": receipt, "status": status, "body": body}

def self_test():
    """Offline only: fake transport, fake data, temp dirs. No network, no credentials."""
    import copy
    fake_a = {"device_id": "fake-device-a-0001", "name": "FakeA",
              "provider": "custom.fake-a", "host": "a.tailtest.ts.net"}
    fake_b = {"device_id": "fake-device-b-0002", "name": "FakeB",
              "provider": "custom.fake-b", "host": "b.tailtest.ts.net"}
    ws = {"version": 1, "id": fake_a["device_id"],
          "devices": [{"id": fake_a["device_id"], "name": "FakeA", "seq": 3},
                      {"id": fake_b["device_id"], "name": "FakeB", "seq": 1}],
          "projects": [{"key": "fake-proj", "name": "Fake Project", "stamp": 7,
                        "locations": [{"deviceId": fake_a["device_id"],
                                       "folders": ["D:\\fake\\proj"]},
                                      {"deviceId": fake_b["device_id"],
                                       "folders": ["D:\\fake\\proj-b"]}]}]}
    calls = []
    def transport(device, method, path, body=None, timeout=30):
        calls.append((device["device_id"], method, path))
        # header construction is exercised separately; fake transport never networks
        if path == "/v1/catalog":
            return 200, {"device": {"id": device["device_id"], "name": device["name"],
                                    "requireTarget": device is fake_a}, "tools": []}
        if path == "/v1/workspace":
            return 200, copy.deepcopy(ws)
        if path == "/v1/call":
            return 200, {"ok": True, "echo": body}
        return 404, {"error": "not_found"}
    checks = []
    with tempfile.TemporaryDirectory() as td:
        td = Path(td)
        os.environ["MUSE_CONNECTOR_DIRECTORY"] = str(td / "directory-devices.json")
        os.environ["MUSE_CONNECTOR_TAILSCALE_NODES"] = str(td / "tailscale-nodes.json")
        os.environ["MUSE_CONNECTOR_TAILSCALE_BIN"] = "/bin/false"  # offline self-test
        table = td / "devices.json"
        table.write_text(json.dumps({"version": 1, "devices": [fake_a, fake_b]}), encoding="utf-8")
        devices = load_devices(table); checks.append("whitelist table load")
        assert select_device(devices, "FakeB") is devices[1]; checks.append("select by name")
        try:
            select_device(devices, "nope"); raise AssertionError("should fail")
        except MultiDeviceError: checks.append("unknown device: no reroute")
        # header + whitelist, without credential helper: stub it out
        global add_surrogate_to_request
        saved = add_surrogate_to_request
        add_surrogate_to_request = lambda req, provider, allowed_hosts: None
        try:
            req = build_request(fake_a, "POST", "/v1/call", {"name": "x", "arguments": {}})
            assert req.get_header("X-muse-device") == fake_a["device_id"]
            checks.append("X-Muse-Device full id header")
            try:
                build_request(fake_a, "POST", "/v1/peer-sync", {}); raise AssertionError("should fail")
            except MultiDeviceError: checks.append("/v1/peer-sync forbidden")
        finally:
            add_surrogate_to_request = saved
        r = sync_device(fake_a, td / "replicas", transport)
        assert r["mode"] == "synced" and r["projects"] == 1; checks.append("sync requireTarget=true")
        back = load_replica(td / "replicas", fake_a["device_id"])
        assert back == ws; checks.append("replica atomic save + read back")
        before = len(calls)
        r = sync_device(fake_b, td / "replicas", transport)
        assert r["mode"] == "replica-disabled"
        assert all(c[2] != "/v1/workspace" for c in calls[before:])
        checks.append("requireTarget=false: no workspace fetch")
        def wrong(device, method, path, body=None, timeout=30):
            return 200, {"device": {"id": "fake-device-z-9999", "name": "Z", "requireTarget": True}}
        try:
            sync_device(fake_a, td / "replicas", wrong); raise AssertionError("should fail")
        except MultiDeviceError: checks.append("wrong machine catalog: abort")
        def legacy(device, method, path, body=None, timeout=30):
            return 200, {"tools": []}
        assert sync_device(fake_a, td / "replicas", legacy)["mode"] == "legacy"
        checks.append("legacy catalog without device")
        bad = copy.deepcopy(ws); bad["projects"][0]["token"] = "fake"
        try:
            validate_workspace(fake_a, bad); raise AssertionError("should fail")
        except MultiDeviceError: checks.append("credential-like key rejected")

        # --- per-thread routing simulation (fake transport only) ---
        from concurrent.futures import ThreadPoolExecutor
        state = td / "thread-routes.json"
        thread_a = "11111111-1111-4111-8111-111111111111"
        thread_b = "22222222-2222-4222-8222-222222222222"
        thread_c = "33333333-3333-4333-8333-333333333333"
        routes = {fake_a["device_id"]: ("conn-a-0001", "paaaa__", "ProjectA"),
                  fake_b["device_id"]: ("conn-b-0002", "pbbbb__", "ProjectB")}
        seen = []
        def thread_transport(device, method, path_, body=None, timeout=30):
            seen.append((device["device_id"], method, path_, copy.deepcopy(body)))
            conn, prefix, proj = routes[device["device_id"]]
            if path_ == "/v1/catalog":
                return 200, {"device": {"id": device["device_id"], "name": device["name"],
                                        "requireTarget": True},
                             "mode": "multi", "linked": True,
                             "projects": [{"name": proj, "prefix": prefix, "mode": "smart",
                                           "connectorIds": [conn],
                                           "folders": ["D:\\shared-a", "D:\\fake\\proj"]
                                           if device is fake_a else
                                           ["D:\\shared-b", "D:\\fake\\proj-b"]},
                                          {"name": "Muse-Inbox", "mode": "smart",
                                           "prefix": "pinboxa__" if device is fake_a else "pinboxb__",
                                           "connectorIds": [conn]}],
                             "tools": [{"name": prefix + "run_terminal"},
                                       {"name": prefix + "task_status"},
                                       {"name": ("pinboxa__" if device is fake_a
                                                 else "pinboxb__") + "task_status"}]}
            if path_ == "/v1/call" and body["name"].endswith("task_status"):
                return 200, {"content": [{"text": json.dumps(
                    {"id": body["arguments"]["id"], "state": "completed",
                     "output": device["name"]})}]}
            if path_ == "/v1/call":
                return 200, {"content": [{"text": json.dumps(
                    {"id": "task-on-" + device["name"], "state": "running"})}]}
            return 404, {"error": "not_found"}
        register_thread(thread_a, "conn-a-0001", "paaaa__", [fake_a, fake_b],
                        device_selector="FakeA", path=state, transport=thread_transport)
        register_thread(thread_b, "conn-b-0002", "pbbbb__", [fake_a, fake_b],
                        device_selector="FakeB", path=state, transport=thread_transport)
        checks.append("two threads registered to different devices")
        out_a = thread_call(thread_a, "run_terminal", {}, [fake_a, fake_b],
                            path=state, transport=thread_transport)
        out_b = thread_call(thread_b, "run_terminal", {}, [fake_a, fake_b],
                            path=state, transport=thread_transport)
        assert out_a["receipt"]["device_id"] == fake_a["device_id"]
        assert out_b["receipt"]["device_id"] == fake_b["device_id"]
        assert out_a["receipt"]["remote_task_id"] == "task-on-FakeA"
        checks.append("thread calls snapshot their own device/project/connector")
        # Switch thread A to FakeB while its FakeA task is still running.
        set_thread_target(thread_a, fake_b, "conn-b-0002", "pbbbb__",
                          path=state, transport=thread_transport)
        assert get_thread_route(thread_a, state)["device_id"] == fake_b["device_id"]
        assert get_thread_route(thread_b, state)["device_id"] == fake_b["device_id"]
        before = len(seen)
        got = thread_task(thread_a, out_a["receipt"]["receipt_id"], [fake_a, fake_b],
                          action="result", path=state, transport=thread_transport)
        assert got["receipt"]["state"] == "completed"
        assert all(c[0] == fake_a["device_id"] for c in seen[before:])
        checks.append("switch does not reroute or interrupt the old task")
        # Restart recovery: a fresh read of the persisted state finds both the
        # switched target and the original receipt, still bound to FakeA.
        recovered = read_state(state)
        assert recovered["threads"][thread_a]["device_id"] == fake_b["device_id"]
        assert recovered["tasks"][out_a["receipt"]["receipt_id"]]["device_id"] == fake_a["device_id"]
        checks.append("restart recovery from persisted state")
        # Failed switch keeps the previous target.
        try:
            set_thread_target(thread_b, fake_a, "conn-wrong-9", "paaaa__",
                              path=state, transport=thread_transport)
            raise AssertionError("should fail")
        except MultiDeviceError:
            assert get_thread_route(thread_b, state)["device_id"] == fake_b["device_id"]
            checks.append("failed switch keeps previous target")
        # Ambiguous registration (same triple matches both) saves nothing.
        def ambiguous(device, method, path_, body=None, timeout=30):
            conn, prefix = "conn-a-0001", "paaaa__"
            return 200, {"device": {"id": device["device_id"], "name": device["name"],
                                    "requireTarget": True},
                         "mode": "multi", "linked": True,
                         "projects": [{"name": "P", "prefix": prefix, "mode": "smart",
                                       "connectorIds": [conn]}],
                         "tools": [{"name": prefix + "task_status"}]}
        try:
            register_thread(thread_c, "conn-a-0001", "paaaa__", [fake_a, fake_b],
                            path=state, transport=ambiguous)
            raise AssertionError("should fail")
        except MultiDeviceError:
            assert thread_c not in read_state(state)["threads"]
            checks.append("ambiguous registration: ask, nothing saved")
        def peers(device, *args, **kwargs):
            status, catalog = ambiguous(device, *args, **kwargs)
            catalog.pop("mode")
            catalog.pop("linked")
            catalog["protocol"] = "workspace-v2"
            return status, catalog
        peer_state = state.with_name("peers.json")
        def enroll(name):
            return register_thread(thread_c, "conn-a-0001", "paaaa__", [fake_a, fake_b],
                                   device_selector=name, path=peer_state, transport=peers)
        original = enroll("FakeB")
        assert original["device_id"] == fake_b["device_id"] and enroll("FakeA") == original
        switched = set_thread_target(thread_c, fake_a, "conn-a-0001", "paaaa__", peer_state, peers)
        assert switched["device_id"] == fake_a["device_id"] and enroll("FakeB") == switched
        checks.append("equal peers: preserve target on registration, switch explicitly")
        # Concurrent registration of two more threads: both persist.
        thread_d = "44444444-4444-4444-8444-444444444444"
        thread_e = "55555555-5555-4555-8555-555555555555"
        with ThreadPoolExecutor(max_workers=2) as pool:
            list(pool.map(lambda spec: register_thread(
                spec[0], spec[1], spec[2], [fake_a, fake_b],
                device_selector=spec[3], path=state, transport=thread_transport),
                [(thread_d, "conn-a-0001", "paaaa__", "FakeA"),
                 (thread_e, "conn-b-0002", "pbbbb__", "FakeB")]))
        final = read_state(state)["threads"]
        assert final[thread_d]["device_id"] == fake_a["device_id"]
        assert final[thread_e]["device_id"] == fake_b["device_id"]
        checks.append("concurrent thread updates both persist")
        # Uncertain submission keeps a receipt and refuses blind query/resend.
        def dropping(device, method, path_, body=None, timeout=30):
            if path_ == "/v1/call": raise ConnectionError("dropped")
            return thread_transport(device, method, path_, body, timeout)
        try:
            thread_call(thread_d, "run_terminal", {}, [fake_a, fake_b],
                        path=state, transport=dropping)
            raise AssertionError("should fail")
        except MultiDeviceError:
            uncertain = [r for r in read_state(state)["tasks"].values()
                         if r["thread_id"] == thread_d and r["state"] == "uncertain"]
            assert len(uncertain) == 1
            checks.append("uncertain submission receipt kept, no blind resend")

        # --- unified workspace simulation ---
        unified = {"version": 1, "id": fake_a["device_id"],
                   "devices": [{"id": fake_a["device_id"], "name": "FakeA", "seq": 3},
                               {"id": fake_b["device_id"], "name": "FakeB", "seq": 2}],
                   "projects": [
                       {"key": "sharedproj01", "name": "Shared",
                        "locations": [
                            {"deviceId": fake_a["device_id"], "projectKey": "paaaa",
                             "folders": ["D:\\shared-a"]},
                            {"deviceId": fake_b["device_id"], "projectKey": "pbbbb",
                             "folders": ["D:\\shared-b"]}],
                        "chats": [
                            {"deviceId": fake_b["device_id"], "projectKey": "pbbbb",
                             "title": "Opened on B", "id": thread_d,
                             "connectorId": "conn-b-0002"},
                            {"deviceId": fake_b["device_id"], "projectKey": "pbbbb",
                             "title": "Opened on B", "id": "local:123"}]},
                       {"key": INBOX_LOGICAL_KEY, "name": "Muse-Inbox",
                        "locations": [
                            {"deviceId": fake_a["device_id"], "projectKey": "pinboxa",
                             "folders": ["D:\\inbox-a"]},
                            {"deviceId": fake_b["device_id"], "projectKey": "pinboxb",
                             "folders": ["D:\\inbox-b"]}],
                        "chats": []},
                       {"key": "samekey00001", "name": "Same",
                        "locations": [{"deviceId": fake_a["device_id"],
                                       "projectKey": "paaaa", "folders": ["D:\\same-a"]}],
                        "chats": []},
                       {"key": "samekey00002", "name": "Same",
                        "locations": [{"deviceId": fake_b["device_id"],
                                       "projectKey": "pbbbb", "folders": ["D:\\same-b"]}],
                        "chats": []}]}
        validate_workspace(fake_a, unified)
        hit = resolve_workspace_location(unified, device_id=fake_b["device_id"],
                                         logical_key="sharedproj01")
        assert hit["prefix"] == "pbbbb__"
        hit = resolve_workspace_location(unified, target_path="D:\\shared-a\\file.txt")
        assert hit["device_id"] == fake_a["device_id"] and hit["prefix"] == "paaaa__"
        checks.append("dual-device same project: per-device projectKey prefix")
        try:
            resolve_workspace_location(unified, project_name="Same")
            raise AssertionError("should fail")
        except MultiDeviceError:
            checks.append("same-name ordinary projects not merged: ambiguous")
        hints = workspace_chat_hints(unified, thread_d)
        assert len(hints) == 1 and hints[0]["device_id"] == fake_b["device_id"]
        checks.append("chats table: verified UUID hint only, local: ignored")
        # Cross-computer continue: chat opened on B, binding stays on A, and a
        # call still executes on A (no local directory needed on B).
        out = switch_thread_by_workspace(thread_d, "conn-a-0001", unified,
                                         [fake_a, fake_b], path=state,
                                         transport=thread_transport)
        assert out["switched"] is False
        assert out["route"]["device_id"] == fake_a["device_id"]
        old = thread_call(thread_d, "run_terminal", {}, [fake_a, fake_b],
                          path=state, transport=thread_transport)
        assert old["receipt"]["device_id"] == fake_a["device_id"]
        checks.append("cross-computer continue keeps original execution device")
        # Explicit device switch affects only this thread's new tasks.
        b_before = get_thread_route(thread_b, state)
        out = switch_thread_by_workspace(thread_d, "conn-b-0002", unified,
                                         [fake_a, fake_b], explicit_device="FakeB",
                                         logical_key="sharedproj01", path=state,
                                         transport=thread_transport)
        assert out["switched"] and out["route"]["prefix"] == "pbbbb__"
        assert get_thread_route(thread_b, state) == b_before
        before = len(seen)
        got = thread_task(thread_d, old["receipt"]["receipt_id"], [fake_a, fake_b],
                          action="result", path=state, transport=thread_transport)
        assert got["receipt"]["state"] == "completed"
        assert all(c[0] == fake_a["device_id"] for c in seen[before:])
        checks.append("explicit switch: old task still on original device, threads isolated")
        # Unique target file switches back; missing authorisation keeps binding.
        out = switch_thread_by_workspace(thread_d, "conn-a-0001", unified,
                                         [fake_a, fake_b],
                                         target_path="D:\\shared-a\\file.txt",
                                         path=state, transport=thread_transport)
        assert out["switched"] and out["route"]["device_id"] == fake_a["device_id"]
        checks.append("unique target file locates the switch")
        try:
            switch_thread_by_workspace(thread_e, "conn-b-0002", unified,
                                       [fake_a, fake_b], explicit_device="FakeA",
                                       logical_key="sharedproj01", path=state,
                                       transport=thread_transport)
            raise AssertionError("should fail")
        except MultiDeviceError:
            assert get_thread_route(thread_e, state)["device_id"] == fake_b["device_id"]
            checks.append("missing authorisation keeps original binding, no reroute")
        # Muse-Inbox: logical key is never the prefix; location key wins.
        out = switch_thread_by_workspace(thread_e, "conn-a-0001", unified,
                                         [fake_a, fake_b], explicit_device="FakeA",
                                         logical_key=INBOX_LOGICAL_KEY, path=state,
                                         transport=thread_transport)
        assert out["route"]["prefix"] == "pinboxa__"
        checks.append("Muse-Inbox uses location projectKey, not logical key")
        # Legacy workspace (no projectKey/chats): prefix derived from catalog.
        validate_workspace(fake_a, ws)
        out = switch_thread_by_workspace(thread_e, "conn-b-0002", ws,
                                         [fake_a, fake_b], explicit_device="FakeB",
                                         logical_key="fake-proj", path=state,
                                         transport=thread_transport)
        assert out["switched"] and out["route"]["prefix"] == "pbbbb__"
        checks.append("legacy workspace compatibility via live catalog")

        # --- implicit enrolment simulation ---
        now = time.time()
        assert device_online({"online": True}) is True
        assert device_online({"online": False}) is False
        assert device_online({}) is None  # missing: unknown, never online
        assert device_online({"online": True, "lastSeenAt": now - 3600}, now) is False
        assert device_online({"online": True, "lastSeenAt": now - 60}, now) is True
        checks.append("online boolean: missing/stale never counts as online")
        fake_c = {"device_id": "fake-device-c-0003", "name": "FakeC",
                  "provider": "custom.fake-c", "host": "c.tailtest.ts.net"}
        enrol_ws = {"version": 1, "id": fake_a["device_id"],
                    "devices": [{"id": fake_a["device_id"], "name": "FakeA",
                                 "seq": 4, "online": True},
                                {"id": fake_c["device_id"], "name": "FakeC",
                                 "seq": 1, "online": True}],
                    "projects": [{"key": "sharedproj01", "name": "Shared",
                                  "locations": [{"deviceId": fake_a["device_id"],
                                                 "projectKey": "paaaa",
                                                 "folders": ["D:\\shared-a"]}],
                                  "chats": [
                                      {"deviceId": fake_a["device_id"],
                                       "projectKey": "paaaa", "title": "Hist A",
                                       "id": "66666666-6666-4666-8666-666666666666",
                                       "connectorId": "conn-a-0001"},
                                      {"deviceId": fake_a["device_id"],
                                       "projectKey": "paaaa", "title": "Hist A again",
                                       "id": "66666666-6666-4666-8666-666666666666",
                                       "connectorId": "conn-a-0001"},
                                      {"deviceId": fake_c["device_id"],
                                       "projectKey": "pcccc", "title": "Hist C",
                                       "id": "77777777-7777-4777-8777-777777777777",
                                       "connectorId": "conn-c-0003"},
                                      {"deviceId": fake_a["device_id"],
                                       "projectKey": "paaaa", "title": "No uuid",
                                       "id": "local:999",
                                       "connectorId": "conn-a-0001"}]}]}
        def enrol_transport(device, method, path_, body=None, timeout=30):
            if path_ == "/v1/workspace":
                return 200, copy.deepcopy(enrol_ws)
            return thread_transport(device, method, path_, body, timeout)
        registry = register_directory_devices(
            enrol_ws, {fake_a["device_id"]}, fake_a["device_id"],
            path=td / "directory-devices.json")
        rec_a = registry["devices"][fake_a["device_id"]]
        rec_c = registry["devices"][fake_c["device_id"]]
        assert rec_a["visible"] and rec_a["executable"] and rec_a["online"] is True
        assert rec_c["visible"] and not rec_c["executable"] and rec_c["online"] is True
        checks.append("directory auto-register: visible vs executable split")
        listed = list_devices([fake_a], replica_dir=td / "replicas",
                              path=td / "directory-devices.json",
                              transport=enrol_transport)
        by_id = {d["device_id"]: d for d in listed["devices"]}
        assert by_id[fake_c["device_id"]]["visible"]
        assert not by_id[fake_c["device_id"]]["executable"]
        checks.append("list refreshes enrolment before listing")
        counts = backfill_threads([fake_a], replica_dir=td / "replicas",
                                  directory_path=td / "directory-devices.json",
                                  state_path=state, transport=enrol_transport)
        assert counts["registered"] == 1 and counts["unbound_device"] == 1
        assert counts["no_uuid"] == 1 and counts["candidates"] == 2
        counts2 = backfill_threads([fake_a], replica_dir=td / "replicas",
                                   directory_path=td / "directory-devices.json",
                                   state_path=state, transport=enrol_transport)
        assert counts2["registered"] == 0 and counts2["already"] == 1
        checks.append("backfill: dedupe, unbound skipped, read-back verified")
        fake_status = ("Connected\n\nTailnet: example.ts.net\n"
                       "100.64.0.1\nfd00::1\n"
                       "node-b\t100.64.0.2, fd00::2\n"
                       "node-c\t100.64.0.3, fd00::3 offline\n")
        parsed = parse_tailscale_status(fake_status)
        assert len(parsed) == 3 and parsed[0]["self"]
        assert parsed[0]["network_online"] is None
        assert parsed[1]["network_online"] is None
        assert parsed[2]["network_online"] is False
        assert all(not n["executable"] and not n["connector_matched"]
                   for n in parsed)
        assert all("100." not in json.dumps(n) for n in parsed)
        checks.append("tailscale nodes: discovered, unmatched, not executable")
        unavailable = tailscale_nodes(path=td / "tailscale-nodes.json")
        assert unavailable["available"] is False and unavailable["count"] == 0
        checks.append("tailscale list unavailable: reported, never fabricated")
    for var in ("MUSE_CONNECTOR_DIRECTORY", "MUSE_CONNECTOR_TAILSCALE_NODES",
                "MUSE_CONNECTOR_TAILSCALE_BIN"):
        os.environ.pop(var, None)
    return checks

def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--devices", type=Path, default=DEFAULT_DEVICES)
    p.add_argument("--replica-dir", type=Path, default=DEFAULT_REPLICA_DIR)
    p.add_argument("--state", type=Path, default=DEFAULT_STATE,
                   help="per-thread route/receipt state file")
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("list")
    sub.add_parser("directory")
    sub.add_parser("backfill-threads")
    sub.add_parser("self-test")
    for cmd in ("sync", "replica"):
        s = sub.add_parser(cmd); s.add_argument("--device", required=True)
    s = sub.add_parser("call-tool"); s.add_argument("--device", required=True)
    s.add_argument("--name", required=True); s.add_argument("--args", default="{}")
    # Per-thread routing. thread_id is only ever the explicit registration UUID.
    for cmd in ("register-thread", "switch-thread"):
        s = sub.add_parser(cmd)
        s.add_argument("--thread-id", required=True)
        s.add_argument("--connector-id", required=True)
        s.add_argument("--prefix", required=True)
        s.add_argument("--device", required=(cmd == "switch-thread"),
                       help="bound device name or full id; omit on register only "
                            "to resolve a unique match across bound devices")
    s = sub.add_parser("thread-target"); s.add_argument("--thread-id", required=True)
    sub.add_parser("thread-list")
    s = sub.add_parser("thread-call")
    s.add_argument("--request-id")
    s.add_argument("--thread-id", required=True)
    s.add_argument("--name", required=True); s.add_argument("--args", default="{}")
    s = sub.add_parser("thread-reconcile")
    s.add_argument("--thread-id", required=True)
    s.add_argument("--receipt-id", required=True)
    s.add_argument("--confirmed-stopped", action="store_true", required=True)
    for cmd in ("thread-task-status", "thread-task-result", "thread-task-cancel"):
        s = sub.add_parser(cmd)
        s.add_argument("--thread-id", required=True)
        s.add_argument("--receipt-id", required=True)
    # Unified-workspace location/switching. The workspace file may be a raw
    # /v1/workspace payload or a saved replica ({sourceDeviceId, workspace}).
    for cmd in ("workspace-resolve", "switch-thread-workspace"):
        s = sub.add_parser(cmd)
        s.add_argument("--workspace-file", type=Path,
                       help="omit to pull /v1/workspace live via a bound entry")
        s.add_argument("--device", help="explicitly named bound device (name or full id)")
        s.add_argument("--target-path", help="target file/folder that must locate uniquely")
        s.add_argument("--logical-key")
        s.add_argument("--project-name")
        if cmd == "switch-thread-workspace":
            s.add_argument("--thread-id", required=True)
            s.add_argument("--connector-id", required=True)
    a = p.parse_args(argv)
    if a.cmd == "self-test":
        print(json.dumps({"ok": True, "checks": self_test()}, ensure_ascii=False)); return 0
    devices = load_devices(a.devices)
    if a.cmd == "list":
        print(json.dumps(list_devices(devices, replica_dir=a.replica_dir),
                         ensure_ascii=False)); return 0
    if a.cmd == "directory":
        summary = refresh_directory(devices, replica_dir=a.replica_dir, force=True)
        print(json.dumps({"refresh": summary,
                          "devices": list_devices(devices, replica_dir=a.replica_dir)["devices"]},
                         ensure_ascii=False)); return 0
    if a.cmd == "backfill-threads":
        print(json.dumps(backfill_threads(devices, replica_dir=a.replica_dir,
                                          state_path=a.state),
                         ensure_ascii=False)); return 0
    if a.cmd == "thread-target":
        print(json.dumps(get_thread_route(a.thread_id, a.state), ensure_ascii=False)); return 0
    if a.cmd == "thread-list":
        print(json.dumps(list(read_state(a.state)["threads"].values()),
                         ensure_ascii=False)); return 0
    if a.cmd in ("register-thread", "switch-thread"):
        if a.cmd == "register-thread":
            record = register_thread(a.thread_id, a.connector_id, a.prefix, devices,
                                     device_selector=a.device, path=a.state)
        else:
            record = set_thread_target(a.thread_id, select_device(devices, a.device),
                                       a.connector_id, a.prefix, path=a.state,
                                       devices=devices)
        print(json.dumps(record, ensure_ascii=False)); return 0
    if a.cmd == "thread-reconcile":
        print(json.dumps(reconcile_receipt(a.thread_id, a.receipt_id, a.state), ensure_ascii=False))
        return 0
    if a.cmd == "thread-call":
        out = thread_call(a.thread_id, a.name, json.loads(a.args), devices, path=a.state, request_id=a.request_id)
        print(json.dumps(out, ensure_ascii=False))
        return 0 if 200 <= out["status"] < 300 else 1
    if a.cmd in ("workspace-resolve", "switch-thread-workspace"):
        # Implicit enrolment before resolving/routing, via a bound entry.
        refresh_directory_best_effort(devices, replica_dir=a.replica_dir)
        if a.workspace_file:
            payload = json.loads(a.workspace_file.read_text(encoding="utf-8-sig"))
            ws = payload.get("workspace", payload) if isinstance(payload, dict) else payload
        else:
            refresh_directory(devices, replica_dir=a.replica_dir, force=True)
            ws = None
            for device in devices:
                ws = load_replica(a.replica_dir, device["device_id"])
                if ws is not None:
                    break
            if ws is None:
                raise MultiDeviceError("no workspace available from any bound entry")
        if not isinstance(ws, dict) or not isinstance(ws.get("projects"), list):
            raise MultiDeviceError("workspace file has no projects list")
        if a.cmd == "workspace-resolve":
            device = select_device(devices, a.device) if a.device else None
            hit = resolve_workspace_location(
                ws, device_id=device["device_id"] if device else None,
                logical_key=a.logical_key, project_name=a.project_name,
                target_path=a.target_path)
            print(json.dumps(hit, ensure_ascii=False)); return 0
        out = switch_thread_by_workspace(
            a.thread_id, a.connector_id, ws, devices,
            explicit_device=a.device, target_path=a.target_path,
            logical_key=a.logical_key, project_name=a.project_name, path=a.state)
        print(json.dumps(out, ensure_ascii=False)); return 0
    if a.cmd.startswith("thread-task-"):
        out = thread_task(a.thread_id, a.receipt_id, devices,
                          action=a.cmd.rsplit("-", 1)[1], path=a.state)
        print(json.dumps(out, ensure_ascii=False))
        return 0 if 200 <= out["status"] < 300 else 1
    device = select_device(devices, a.device)
    if a.cmd == "sync":
        result = sync_device(device, a.replica_dir)
        if result["mode"] == "synced":
            ws = load_replica(a.replica_dir, device["device_id"])
            register_directory_devices(ws, {d["device_id"] for d in devices},
                                       device["device_id"])
            result["directory"] = list_devices(devices, replica_dir=a.replica_dir)["devices"]
        print(json.dumps(result, ensure_ascii=False)); return 0
    if a.cmd == "replica":
        print(json.dumps(load_replica(a.replica_dir, device["device_id"]), ensure_ascii=False)); return 0
    status, body = call_tool(device, a.name, json.loads(a.args))
    print(json.dumps({"status": status, "body": body}, ensure_ascii=False))
    return 0 if 200 <= status < 300 else 1

if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except MultiDeviceError as e:
        print(json.dumps({"error": str(e)}, ensure_ascii=False)); raise SystemExit(1)
