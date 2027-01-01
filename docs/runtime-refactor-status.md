# Runtime stages 1–3: implementation status

Date: 2027-01-01
Base release: 2.2.4

This document distinguishes code already present in 2.2.4 from the incremental work in this branch. It is not a claim that all three stages are complete.

## Existing implementation found in 2.2.4

### Runtime lifecycle

- `runtime/desktop.cjs` starts one long-lived `gateway/gateway.js` child when the local tool connection is enabled.
- The gateway owns one bridge instance; `runtime/residents.mjs` keeps one service per mapped project while that gateway remains connected.
- `runtime/bridge.mjs` keeps MCP stdio clients alive for the lifetime of each project service.
- `runtime/kernel-pool.mjs` reuses project Python kernels within the current local connection (up to four persistent sessions, idle timeout 30 minutes).
- This is a session-resident runtime, **not** a Windows background service. Closing/disconnecting the desktop currently stops the gateway and closes project services. A detached supervisor/service is still outstanding.

### Workspace and catalog

- The local device index already uses encrypted, authenticated peer sync and versioned per-device rows in `runtime/device-sync.cjs`.
- The Muse-side `multi_device.py` already caches the shared device directory for 60 seconds.
- Before this branch, `fetch_catalog()` always fetched the complete catalog from the target device. Repeated route verification therefore repeatedly paid the full catalog round trip.

### Task routing and execution

- `thread-routes.json` persists a thread's target device, project prefix and connector ID.
- `thread_call()` persists a submission receipt before POST, snapshots the original device/project/connector, and marks uncertain submissions rather than blindly retrying.
- Task status/result/cancel operations use the receipt's original device snapshot; switching a thread changes only subsequent tasks.
- `runtime/delivery.mjs` already uses bounded queues (terminal concurrency 3, Python setup/kernel operations serial) and task state records per project.
- These are meaningful parts of stage 3, but there is not yet a central cloud scheduler or durable local task journal that can resume arbitrary in-flight work after a device process exits. Arbitrary running processes are not migrated between devices.

## Changes in this branch

- Adds a private, cross-invocation catalog cache in `multi_device.py`, keyed by full device ID and MagicDNS host.
- Default catalog metadata TTL is 45 seconds. Cache writes use the existing file lock, private directory permissions and atomic replacement helpers.
- Explicit registration and device/project switching force a live catalog read.
- Actual tool calls still go to the target device. The target gateway checks the current device identity, project mapping, connector authorization, tool availability and local approval; a cached catalog is never an execution grant.
- Cache corruption or cache write failure degrades to a cache miss / uncached request. A failed live fetch is an error; stale data is not returned as fallback.
- Adds focused cache tests and includes them in the Windows release workflow.

## Remaining work before calling stages 1–3 complete

1. Stage 1: decide and implement a Windows Runtime Supervisor lifecycle (start at sign-in, own the gateway, expose authenticated local IPC, restart on crash, graceful shutdown). Keep it separate from the Electron UI. The current gateway is only resident while the desktop connection is active.
2. Stage 1: add phase-level timings around Python wrapper startup, credential injection, proxy/Tailscale connection, catalog/workspace calls, tool execution and result verification. Without this, the reported 1.5–2 seconds and 48/34 seconds cannot be attributed reliably.
3. Stage 2: add explicit cache invalidation/version hints from the device gateway for catalog changes, and a small route-validation response so the cloud wrapper need not transfer the full 300+ tool schema repeatedly. Keep live authorization at the gateway.
4. Stage 3: make approval/task records durable on the executing device and reconcile them after Runtime restart. Preserve original-device receipts; never auto-reroute an in-flight task.
5. Stage 3: add project-level write locks across workers/devices, and define recovery semantics for tasks whose process died mid-operation. Git Worktree isolation remains a later opt-in.
6. Run Windows CI, cloud bundle tests, multi-device routing tests, update tests and a two-device acceptance test before release.

## Safety invariants

- Workspace replicas are locators, not execution grants.
- Registration and device/project switches require a fresh catalog.
- A task receipt remains bound to the device/project/connector snapshot that accepted it.
- A stale cache never overrides target-side authorization or approval.
- No credential, approval record, task body or project file content is stored in the catalog cache.
