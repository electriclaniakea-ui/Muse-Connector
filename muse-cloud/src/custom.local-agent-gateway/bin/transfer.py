#!/usr/bin/env python3
"""Segmented large-file transfer for the Muse Connector custom connector.

Usage:
    python transfer.py download TASK_UUID <cloud target file>
    python transfer.py upload   TASK_UUID <cloud source file>

TASK_UUID is the task id returned by invoking the transfer_file tool.
This script waits for that task, validates the grant it returns
(direction, size, SHA-256 and a strict /v1/transfer/<32 lowercase hex>
path), then moves the file in serial 1 MiB segments over the same
authenticated private-network route as gateway.py. A segment that
reads short or hits a temporary network error is retried at the same
offset. Downloads are published without overwriting, and only after
the whole file verifies against the grant size and SHA-256.

Output is a short JSON status line. Credentials and the transfer
path are never printed.
"""
import argparse
import hashlib
import http.client
import json
import os
import re
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import gateway as g  # same directory: opener, wait, unpack, credentials

SEGMENT = 1024 * 1024
MAX_RETRIES = 4          # retries after the first attempt, per segment
REQUEST_TIMEOUT = 120    # per-request socket (stall) timeout, seconds
WAIT_SECONDS = 120
PATH_RE = re.compile(r"^/v1/transfer/[0-9a-f]{32}$")
SHA_RE = re.compile(r"^[0-9a-f]{64}$")
UUID_RE = re.compile(
    r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")


class TransferError(Exception):
    pass


class ShortRead(TransferError):
    pass


def progress(direction, index, total):
    print(f"{direction} {index}/{total}", file=sys.stderr, flush=True)


def load_grant(task_uuid, direction):
    status, body = g.wait(task_uuid, WAIT_SECONDS)
    data = g.unpack(body)
    if status != 200 or not isinstance(data, dict):
        raise TransferError(f"task wait failed (http {status})")
    if data.get("state") not in (None, "completed"):
        raise TransferError(f"task not completed (state {data.get('state')})")
    output = data.get("output")
    if not isinstance(output, str):
        raise TransferError("task output missing")
    try:
        grant = json.loads(output)
    except json.JSONDecodeError:
        raise TransferError("task output is not JSON")
    if not isinstance(grant, dict):
        raise TransferError("grant is not an object")
    if not PATH_RE.fullmatch(str(grant.get("path", ""))):
        raise TransferError("grant path rejected")
    if grant.get("direction") != direction:
        raise TransferError("grant direction mismatch")
    size = grant.get("bytes")
    if not isinstance(size, int) or isinstance(size, bool) or size <= 0:
        raise TransferError("grant size invalid")
    if not SHA_RE.fullmatch(str(grant.get("sha256", ""))):
        raise TransferError("grant sha256 invalid")
    return grant


def segments(size):
    offset = 0
    while offset < size:
        length = min(SEGMENT, size - offset)
        yield offset, length
        offset += length


def request(method, path, headers, data=None):
    req = urllib.request.Request(g.BASE + path, data=data, method=method,
                                 headers=headers)
    req.add_header("X-Muse-Device", g.DEVICE_ID)
    g.add_surrogate_to_request(req, g.PROVIDER, allowed_hosts=[g.HOST])
    return g.opener().open(req, timeout=REQUEST_TIMEOUT)


def with_retries(fn, label, offset):
    """Run fn(); retry short reads / temporary network errors at same offset."""
    last = None
    for attempt in range(MAX_RETRIES + 1):
        try:
            return fn(), attempt
        except urllib.error.HTTPError as exc:
            exc.read(4096)  # drain; body is never printed
            if exc.code >= 500 and attempt < MAX_RETRIES:
                last = TransferError(f"{label} offset {offset}: http {exc.code}")
                continue
            raise TransferError(f"{label} offset {offset}: http {exc.code}")
        except (ShortRead, http.client.IncompleteRead, ConnectionError,
                TimeoutError, urllib.error.URLError) as exc:
            if attempt < MAX_RETRIES:
                last = exc
                continue
            raise TransferError(
                f"{label} offset {offset} failed after {attempt + 1} attempts: "
                f"{type(exc).__name__}")
    raise TransferError(f"{label} offset {offset} failed: {last}")


def get_segment(path, offset, length):
    buf = bytearray()
    with request("GET", path, {
            "Accept": "application/octet-stream",
            "X-Transfer-Offset": str(offset),
            "X-Transfer-Length": str(length)}) as resp:
        if resp.status != 200:
            raise TransferError(f"download offset {offset}: http {resp.status}")
        try:
            while len(buf) <= length:
                chunk = resp.read(min(64 * 1024, length + 1 - len(buf)))
                if not chunk:
                    break
                buf += chunk
        except http.client.IncompleteRead as exc:
            if exc.partial:
                buf += exc.partial
            raise ShortRead(f"download offset {offset}: short read "
                            f"{len(buf)}/{length}")
    if len(buf) > length:
        raise TransferError(f"download offset {offset}: segment too long")
    if len(buf) != length:
        raise ShortRead(f"download offset {offset}: short read "
                        f"{len(buf)}/{length}")
    return bytes(buf)


def put_segment(path, offset, data, sha256):
    with request("PUT", path, {
            "Content-Length": str(len(data)),
            "Content-Type": "application/octet-stream",
            "X-Transfer-Offset": str(offset),
            "X-Content-SHA256": sha256}, data=data) as resp:
        status = resp.status
        raw = resp.read(65536)
    if status != 200:
        raise TransferError(f"upload offset {offset}: http {status}")
    try:
        payload = json.loads(raw.decode()) if raw.strip() else {}
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise TransferError(f"upload offset {offset}: ack is not JSON")
    if not isinstance(payload, dict):
        raise TransferError(f"upload offset {offset}: ack is not an object")
    return payload


def download(task_uuid, target):
    target = Path(target)
    if target.exists() or target.is_symlink():
        raise TransferError("target already exists; refusing to overwrite")
    if not target.parent.is_dir():
        raise TransferError("target directory does not exist")
    grant = load_grant(task_uuid, "download")
    size, sha256 = grant["bytes"], grant["sha256"]
    segs = list(segments(size))
    digest = hashlib.sha256()
    retries_total = 0
    fd, part_name = tempfile.mkstemp(dir=target.parent,
                                     prefix=target.name + ".part-")
    part = Path(part_name)
    try:
        with os.fdopen(fd, "wb") as out:
            for index, (offset, length) in enumerate(segs, 1):
                data, retries = with_retries(
                    lambda o=offset, n=length: get_segment(grant["path"], o, n),
                    "download", offset)
                retries_total += retries
                out.write(data)
                digest.update(data)
                progress("download", index, len(segs))
            out.flush()
            os.fsync(out.fileno())
        if part.stat().st_size != size or digest.hexdigest() != sha256:
            raise TransferError("download verification failed (size or sha256)")
        try:
            os.link(part, target)  # atomic publish, never overwrites
        except FileExistsError:
            raise TransferError("target already exists; refusing to overwrite")
        part.unlink()
    except BaseException:
        part.unlink(missing_ok=True)
        raise
    return {"ok": True, "direction": "download", "bytes": size,
            "sha256": sha256, "segments": len(segs),
            "retries": retries_total, "file": str(target)}


def upload(task_uuid, source):
    source = Path(source)
    if not source.is_file():
        raise TransferError("source file does not exist")
    grant = load_grant(task_uuid, "upload")
    size, sha256 = grant["bytes"], grant["sha256"]
    if source.stat().st_size != size:
        raise TransferError("source size does not match grant")
    digest = hashlib.sha256()
    with open(source, "rb") as f:
        while chunk := f.read(256 * 1024):
            digest.update(chunk)
    if digest.hexdigest() != sha256:
        raise TransferError("source sha256 does not match grant")
    segs = list(segments(size))
    retries_total = 0
    with open(source, "rb") as f:
        for index, (offset, length) in enumerate(segs, 1):
            data = f.read(length)
            if len(data) != length:
                raise TransferError(f"source changed while reading at {offset}")
            payload, retries = with_retries(
                lambda o=offset, d=data: put_segment(grant["path"], o, d, sha256),
                "upload", offset)
            retries_total += retries
            if index < len(segs):
                if payload.get("offset") != offset + length:
                    raise TransferError(f"upload ack mismatch at offset {offset}")
            elif payload.get("bytes") != size or payload.get("sha256") != sha256:
                raise TransferError("upload final ack mismatch")
            progress("upload", index, len(segs))
    return {"ok": True, "direction": "upload", "bytes": size,
            "sha256": sha256, "segments": len(segs),
            "retries": retries_total, "file": str(source)}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("direction", choices=("download", "upload"))
    parser.add_argument("task_uuid")
    parser.add_argument("file")
    args = parser.parse_args(argv)
    if not UUID_RE.fullmatch(args.task_uuid):
        print(json.dumps({"ok": False, "error": "invalid task uuid"}))
        return 2
    started = time.monotonic()
    try:
        if args.direction == "download":
            result = download(args.task_uuid, args.file)
        else:
            result = upload(args.task_uuid, args.file)
    except TransferError as exc:
        print(json.dumps({"ok": False, "direction": args.direction,
                          "error": str(exc)}))
        return 1
    result["elapsed_s"] = round(time.monotonic() - started, 3)
    print(json.dumps(result))
    return 0


if __name__ == "__main__":
    sys.exit(main())
