---
paths:
  - "src/daemon.ts"
  - "src/daemon-manager.ts"
  - "src/client.ts"
  - "src/rpc.ts"
  - "src/http-utils.ts"
  - "src/core.ts"
  - "scripts/daemon-*"
  - "scripts/envelope-test.ts"
---
Area rule: Daemon and client (kg-rule-marker-daemon-client)

Detail for editing the daemon, its manager, the MCP client proxy and the response envelope. Loaded when a file of the area is read. Moved word for word from the package CLAUDE.md.

### Daemon Architecture (`daemon.ts`)

- Spawned by `daemon-manager.ts` via `child_process.fork()` with `detached: true`
- Requires 3 env vars: `KG_DAEMON_CONFIG` (JSON config), `KG_PROJECT_DIR` (`.knowledge-graph/` path), `KG_PROJECT_ID` (project identifier). Also reads `KG_IDLE_TIMEOUT_MS` (default 300000) and `KG_PORT_RANGE_START` (default 0 = auto-assign, or overridden by `kg serve:PORT`).
- Owns the database lock — only one daemon per project
- Serves JSON-RPC over HTTP on `127.0.0.1` (auto-assigned port)
- Applies localhost-only browser origin checks (`127.0.0.1`, `localhost`, `::1`) across daemon and dashboard HTTP routes
- Enforces a shared 1 MB POST body limit via `src/http-utils.ts`
- Writes the PID to `daemon.pid`, then the port to `.knowledge-graph/daemon.port`: programs wait for the address file, so the number is there when they read it (a stop removes the address first)
- **Shutdown drains**: `/health` reports `status: 'shutting_down'`, new/queued RPCs are refused with "Daemon is shutting down" (client revives + retries), and storage closes only after the in-flight RPC finishes (≤10s). The auto-exporter is flushed and destroyed AFTER that drain (`drainAndFlush`), never before: a handler finishing later would queue its export into a destroyed exporter and the next import would delete the chunk; `ensureDaemon()` never adopts a shutting-down daemon — it waits for the pid to exit, then spawns
- **Chunk-id prefixes**: every RPC param that holds a chunk id (`tools/chunk-id.ts` `CHUNK_ID_PARAMS`) accepts a unique prefix of ≥8 hex chars, resolved to the full id before the handler runs; an ambiguous prefix is a `validation` error listing the candidates
- Hosts dashboard on same HTTP server (delegates non-RPC routes)
- Client tracking: `/rpc/connect` (`{session_id, pid}`) registers, `/rpc/disconnect` removes; a reaper (every 60s, `KG_SESSION_REAP_MS`) drops sessions whose pid is gone — clients usually die without a disconnect, which inflated `clients` and blocked idle shutdown. The client also disconnects on SIGHUP and stdin end/close, not only SIGTERM. **F6**: the MCP client sends `client_pid` on every proxied call; a call whose `client_session_id` the daemon does not track (the daemon restarted, so the client never reconnects) and that carries a live pid registers it and stops the idle timer, as `/rpc/connect` does; a call with no pid (CLI, hooks), a dead pid or an already tracked session registers nothing (a tracked one only updates `lastSeen`). Test: `scripts/daemon-integration-test.ts` Test 9b
- Idle timer starts immediately on startup (before any client connects); reset on `/rpc/connect`, restarted on `/rpc/disconnect` when no clients remain. **A fire is ignored while `startup_import` is not `done`** (a fresh clone's first import takes minutes; it used to shut the daemon down mid-import, "Storage is closing"), and the import's `finally` restarts the timer when no client is connected, so the normal rule applies once the import is done (TR6 P1). Test: `scripts/sync-idle-daemon-test.ts` (needs `npm run build`; stretches the import with `KG_TEST_STARTUP_IMPORT_DELAY_MS`)
- **Idle rule** (item 66): the countdown restarts at the END of every `/rpc` call (`callsInFlight` is a counter around the whole branch; its `finally` calls `startIdleTimer()` when no client is registered) and the timer's fire returns while a call is in flight or a client is registered. `/health` and the other paths touch neither. A call answered with the importing line counts as a call. Test: `scripts/daemon-idle-use-test.ts`
- **Compaction mark** (item 56, `src/storage/compact.ts`): `.knowledge-graph/compact.lock` (`{pid, started_at}`) is written by `kg compact` while it rebuilds the database. `ensureDaemon` throws `CompactionRunningError` with `kg compact is rebuilding the database (started HH:MM:SS); call again when it ends` before it adopts or spawns, and `daemonMain` logs the line and exits 1 before it opens storage; a mark whose pid is gone is removed. `runServe` catches only that error, writes the line to stderr and starts the client against a closed port, so the Claude Code session stays up: its first call fails in `rpcCall`, `callWithRevive` runs `reviveDaemon`, whose `ensureDaemon` throws the line (the call's error text), and a call after the rebuild revives the daemon and registers the session. the `kg context` hook adds the line to its output while it finds no daemon and the mark is live (hooks start none). `kg compact` stops the daemon politely (no `force`: a registered session refuses with 409)
- Auto-shutdown after idle timeout (default 300s, configurable per project via `daemon.idle_timeout_ms`)
- **Port Management**: When invoked with `kg serve:PORT`, the CLI automatically kills any existing process on that port using `lsof` before starting the daemon. This allows quick port reassignment without manual cleanup.
- Health endpoint: `GET /health` returns `{ status, project_id, clients, uptime_ms }`
- Graceful shutdown via `/rpc/shutdown` or SIGTERM/SIGINT. `/rpc/shutdown` takes an optional JSON body: while any client is registered and the body lacks `force: true` it answers HTTP 409 (`{ok:false, error, clients}`) and keeps running; `kg stop` sends `force: true` (F1 of the concurrency design: one session exiting must not kill the daemon the others share)
- **`kg reset-db` ends no process by name (knowle-vfer7d9)**: only the daemon opens the database, so server parts and the relay are left running; a server part's next call revives a daemon (`callWithRevive`), which answers `importing` while a long start import runs.
- **Starts at one moment (knowle-8d0lid5)**: a daemon that loses the database lock is not an error. It exits with `LOCK_LOST_EXIT` (kuzu only; surreal gives no error of its own) and `spawnDaemon` waits, within the start limit, for a healthy daemon of this project; every other early exit fails at once. A daemon whose database holds no shared note reads every file in `sync/chunks` (mark `<db>.reading` until a reading has ended).
- **`kg stop` and `kg reset-db` end only this project's daemon (knowle-qmww4fj)**: `stopProjectDaemon` asks `/health` for the project id before the shutdown post. When no process ended that way, `pidFileOwner` (`src/daemon-manager.ts`) says whose the number in `daemon.pid` is: `ours` (a command ending in `daemon.js`, started no later than the file was written; one `ps` call with `LC_ALL=C`, `TZ=UTC`) gets SIGTERM; `other` is left alone and the files removed; `unknown` (no readable start time) sends nothing and keeps the files; `none` removes them

### Daemon Manager (`daemon-manager.ts`)

`ensureDaemon()` handles daemon lifecycle:
1. Check `daemon.port` file → health check existing daemon (verifies `status === 'ok'` AND `project_id` matches current project)
2. Check `daemon.pid` file → detect zombie processes
3. If no valid daemon → `fork()` new daemon, poll for `daemon.port` file (15s timeout; no time passes while the repair mark `<db>.repair` is there, `repairAwareTimeout`)

### Relay (`mcp-relay.ts`)

- `kg serve` without `KG_MCP_RELAY_PROTOCOL` in its environment runs the relay (`runServe`, `src/cli.ts`); Claude Code starts it once and owns its stdio. The relay spawns `kg serve` again as its server part (the client below, `process.execPath` + `process.argv[1]` with the relay's own arguments the first time and plain `serve` after a restart, so `serve:PORT` acts once, same cwd, stderr inherited) with `KG_MCP_RELAY_PROTOCOL=<RELAY_PROTOCOL>` and `KG_MCP_HOST_PID=<the relay's parent pid>`; the server part reads both with `readRelayEnv` (which deletes them, so the daemon and git children never inherit them) and uses the host pid for teammate detection.
- Before each request other than `initialize` the relay reads `buildId()`. Restart rule: the id differs from the one the running server part started on, no request is in flight, and both ids exist; no id at relay start means never restart; an unreadable record means the old server part answers. A restart ends the old part's stdin, spawns a new one, replays `initialize` (id `kg-relay-<n>`), `notifications/initialized` and its own `tools/list`, and sends `notifications/tools/list_changed` only when that list differs from the last one it passed to Claude Code. Requests arriving meanwhile wait in order.
- A server part that exits by itself: the requests in progress get JSON-RPC error -32603 (`kg server part exited (code <n>); the next KG call starts it again`); the next request starts a new part with the same replay. Session end (stdin end, SIGINT, SIGTERM, SIGHUP): the relay ends the part's stdin and exits 0 once it has exited; the daemon keeps running.
- Decision: `docs/architect/M01-mcp-proxy/decisions/D002-relay-restarts-the-server-part.yaml`. Tests: `scripts/mcp-relay-test.ts`, `scripts/stale-client-test.ts`.

### Client Proxy (`client.ts`)

- Speaks MCP protocol (stdio) to Claude Code
- Forwards all tool calls to daemon via HTTP `POST /rpc`
- **Self-healing**: `daemonUrl` is mutable. When an RPC's `fetch` fails at the transport layer (daemon dead from idle-timeout / `kg stop` / crash), `rpcCall` throws a `DaemonUnreachableError`; the `callWithRevive` wrapper then runs `ensureDaemon()` (respawn + rediscover), re-registers the session via `/rpc/connect`, and retries the RPC **once**. A well-formed JSON-RPC error (validation, unknown method) is a real caller failure and propagates immediately — it does NOT trigger a revive. This removes the old failure mode where a dead daemon forced a manual MCP reconnect. Re-registering on revive is essential: without it the fresh daemon would count `clients=0` and idle-shut-down again.
- On `SIGINT`, `SIGTERM`, `SIGHUP` or stdin end (Claude Code exit; it stops stdio MCP servers with SIGINT on every normal exit): disconnects via `/rpc/disconnect`, preserves the daemon for other sessions. The client never calls `/rpc/shutdown`; only `kg stop` does, with `force: true`

- **Stale client notice** (`stale-client.ts`): `install.sh` replaces the installed code under running sessions, but a session's client keeps the code it started with. The client reads the build id (the `commit` of `.install-source.json`; a dirty local install adds its `installed_at`; `installRecordPath()`, never `KG_INSTALL_SOURCE_FILE`; `runRelay(recordPath)` takes it as a parameter, only the test launcher passes another) at start and re-reads it on every tool result (a file read, no daemon call). A different installed id adds the line `kg client is older than the installed kg (client <7>, installed <7>): call again; the next KG call starts the installed kg` as a second text block of that result, success or error, once per installed build. The first block is untouched; a missing, unreadable or commit-less record, at start or later, says nothing. No tool is added. Stale close refusal (Epic knowle-sihi315): while the installed id differs from the client's own (a rollback too), `issue_close` and `issue_update` with `status: closed` are refused in `client.ts` before `closeParams` runs (`staleCloseRefusal`, `stale-client.ts`): the error line names both builds and says to call again (the relay starts the installed kg at the next request); nothing reaches the daemon. Other tools are unchanged.

### Response Envelope (unified, client-side)

Every tool response is wrapped in a **unified envelope** at a single chokepoint — `proxyTool` in `client.ts` — so the MCP consumer (Claude) reads one shape and can classify failures without string-matching:

```jsonc
// success — every tool
{ "ok": true, "data": <tool payload, unchanged; null if the tool returns void> }

// error — every tool
{ "ok": false, "error": { "code": "not_found", "message": "<original message>", "retryable": false, "hint": "<static, per-code>" } }
```

The envelope lives **only inside the MCP `text` content**. The daemon `/rpc` contract and all handlers are untouched — this is client-side, at the MCP boundary, and does NOT change the internal JSON-RPC shape (`body.result`) that CLI hooks and tests read. On the error path `isError: true` stays (MCP standard); the `{ok:false}` sits inside the text.

**Server rules**: `dispatchRpc` (daemon) calls `guardRefusal` (`src/tools/guards.ts`) after the chunk ids are resolved and throws its text; the handlers, the sync import and `/api/trigger/...` do not call it. `proxyTool` sends `topics_listed` with each `knowledge_store`, set after the caller's fields: true once a `knowledge_list` succeeded in this process. Only `false` breaks the topics rule, so a session part from before this change, or a direct RPC, is not judged by it.

**Error codes** (`classifyError`, ordered — first match wins):

| code | retryable | when |
|---|---|---|
| `daemon_unreachable` | true | `DaemonUnreachableError` — transport hop failed, or the daemon answered "Daemon is shutting down" / "Storage is closing", or the revive itself failed ("Daemon startup timed out"); self-heal already retried once |
| `importing` | true | the message is the importing line of a long startup import (`isImportingMessage`, src/import-progress.ts); checked right after `daemon_unreachable`; never auto-retried (`callWithRevive` revives only on `DaemonUnreachableError`); `kg prime` shows the line as its `Knowledge:` item |
| `version_conflict` | true | optimistic-concurrency `expected_version` mismatch — re-read, then retry |
| `ollama_failed` | true | embedding backend down/5xx (checked **before** `not_found` — embedder throws "Model … not found. Run: ollama pull") |
| `not_found` | false | target id/ref does not exist |
| `validation` | false | a rule refusal of the server (message starts with `BLOCKED: `, checked first, whatever it quotes), or a caller-fixable precondition/arg error (Cannot promote/delete/link, requires …, across layers, ambiguous chunk-id prefix, …) |
| `internal` | false | anything unrecognized — do not blindly retry |

**Two boundary limits Claude must know** (cannot be fixed in code — they are architectural):

1. **Zod-validation errors bypass the envelope.** The MCP SDK validates tool params *before* the `proxyTool` callback runs, so a wrong-type argument yields an SDK error whose text does NOT parse as `{ok:...}`. Treat any `isError:true` whose text is not a `{ok:false}` envelope as a **validation** failure (fix the params) — do not over-trust a missing `retryable`.
2. **The envelope unifies only the outer wrapper.** `data` still differs per tool (bare array vs `{results,total}` vs `{latest,trail}`). The big win is on the error path; success shape is not unified. Also `ok:true` does NOT guarantee a mutation — `data.duplicate_of` (store dedup no-op) and `data.warnings` (advisory) still appear on success, so read them.

Do **not** register an `outputSchema` for these tools — it would force `structuredContent` onto every success path and break the text-only envelope. `classifyError`/`wrapSuccess`/`wrapError` are pure exported functions (tested by `scripts/envelope-test.ts` without a daemon).
