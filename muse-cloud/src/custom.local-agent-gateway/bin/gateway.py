#!/usr/bin/env python3
"""Muse Connector direct client. No OpenCode dependency."""
import time
import argparse
import json
import os
import re
import sys
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, "/opt/muse/skills/custom-connector-setup/bin")
from dynamic_credentials import DynamicCredentialError, add_surrogate_to_request

PROVIDER = "custom.local-agent-gateway"
HOST = "<your-host>.tail<your-tailnet>.ts.net"
DEVICE_ID = "__DEVICE_ID__"
BASE = f"https://{HOST}"



class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        raise RuntimeError("redirect refused, verify the endpoint")


def opener():
    proxy = os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy")
    if not proxy:
        raise RuntimeError("HTTPS_PROXY is not set; cannot reach the tailnet")
    port = os.environ.get("GATEWAY_PROXY_PORT", "3130")
    tunnel_proxy = proxy.rsplit(":", 1)[0] + f":{port}"
    return urllib.request.build_opener(
        urllib.request.ProxyHandler({"https": tunnel_proxy, "http": tunnel_proxy}),
        NoRedirect(),
    )


def call(method, path, body=None, timeout=30):
    request = urllib.request.Request(
        BASE + path,
        method=method,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"X-Muse-Device": DEVICE_ID, "Content-Type": "application/json"},
    )
    add_surrogate_to_request(request, PROVIDER, allowed_hosts=[HOST])
    try:
        with opener().open(request, timeout=timeout) as response:
            raw = response.read().decode()
            return response.status, json.loads(raw) if raw.strip() else None
    except urllib.error.HTTPError as error:
        raw = error.read().decode(errors="replace")
        try:
            payload = json.loads(raw) if raw.strip() else None
        except json.JSONDecodeError:
            payload = {'error':'non_json_response'}
        return error.code, payload



def invoke(name, arguments, timeout=30):
    if not re.fullmatch(r"[A-Za-z0-9_-]+", name) or not isinstance(arguments, dict):
        raise ValueError("invalid tool or arguments")
    return call("POST", "/v1/call", {"name": name, "arguments": arguments}, timeout)


def unpack(body):
    try:
        return json.loads(body["content"][0]["text"])
    except (TypeError, KeyError, IndexError, ValueError):
        return None


def wait(task_id, seconds):
    deadline = time.monotonic() + seconds
    result = (408, {"id":task_id,"error":"wait_timeout"})
    delay = 1
    while True:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            return result
        result = invoke("task_status", {"id": task_id}, min(remaining, 15))
        status, body = result
        data = unpack(body)
        if status != 200 or not isinstance(data, dict) or data.get("id") != task_id:
            return result
        if data.get("state") not in ("pending", "queued", "running"):
            return result
        time.sleep(min(delay, max(0, deadline - time.monotonic())))
        delay = min(delay + 1, 5)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    for cmd in ("catalog", "guide", "tasks"):
        sub.add_parser(cmd)
    sub.add_parser("skill-read").add_argument("name")
    tool = sub.add_parser("call-tool")
    tool.add_argument("name")
    source = tool.add_mutually_exclusive_group()
    source.add_argument("--args-file", type=Path)
    source.add_argument("--args", default="{}")
    for cmd in ("status", "wait", "cancel"):
        task = sub.add_parser(cmd)
        task.add_argument("id")
        if cmd == "wait":
            task.add_argument("--seconds", type=int, default=30)
    args = parser.parse_args()
    cmd = args.command
    if cmd in ("catalog", "guide"):
        result = call("GET", "/v1/" + cmd)
    elif cmd == "skill-read":
        if not re.fullmatch(r"[A-Za-z0-9_-]+", args.name):
            parser.error("invalid skill name")
        result = call("GET", "/v1/skills/" + args.name)
    elif cmd == "call-tool":
        raw = args.args_file.read_text(encoding="utf-8-sig") if args.args_file else args.args
        result = invoke(args.name, json.loads(raw))
    elif cmd == "wait":
        if not 1 <= args.seconds <= 120:
            parser.error("seconds must be 1..120")
        result = wait(args.id, args.seconds)
    else:
        params = {} if cmd == "tasks" else {"id": args.id}
        if cmd == "cancel":
            params["cancel"] = True
        result = invoke("task_status", params)
    status, body = result
    print(json.dumps({"status": status, "body": body}, ensure_ascii=False))
    return 0 if 200 <= status < 300 else 1


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (DynamicCredentialError, RuntimeError, OSError, ValueError) as exc:
        print(json.dumps({"error": type(exc).__name__, "retry_automatically": False}))
        sys.exit(1)
