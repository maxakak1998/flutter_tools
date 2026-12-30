# Layer 1: MCP Server

**Entry point**: `src/cli.ts` → `src/daemon-manager.ts` → `src/daemon.ts` + `src/client.ts`

The system uses a daemon+client architecture. The CLI (`cli.ts`) handles arg parsing, config resolution, and command dispatch. The `serve` command discovers the project, ensures a daemon is running via `daemon-manager.ts`, and starts the MCP client proxy (`client.ts`) that forwards tool calls to the daemon over HTTP.

---

## Transport

The client (`client.ts`) uses `StdioServerTransport` from `@modelcontextprotocol/sdk`. Communication with Claude Code happens over stdin/stdout using the JSON-RPC protocol. The client forwards all tool calls to the daemon via HTTP `POST /rpc`.

HTTP request parsing and localhost-only origin checks are shared in `src/http-utils.ts`. The daemon listens on `127.0.0.1`, accepts browser origins only from `127.0.0.1`, `localhost`, or `::1`, and caps POST request bodies at 1 MB. Disallowed origins receive `403 {"error":"Origin not allowed"}` and oversized bodies receive HTTP 413.

**Critical constraint**: `console.log` is forbidden. Any stdout output corrupts the JSON-RPC stream. All logging uses `console.error` via the `log()` wrapper from `types.ts`.

---

## Tool Registration

Tools are registered in `client.ts` using a `proxyTool()` helper that wraps each tool as an HTTP proxy to the daemon:

```typescript
function proxyTool(name, description, schema, methodName) {
  server.tool(name, description, schema, async (params) => {
    try {
      const result = await rpcCall(daemonUrl, methodName, params);
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    } catch (e) {
      return {
        content: [{ type: 'text', text: `Error: ${e.message}` }],
        isError: true,
      };
    }
  });
}
```

Zod schemas in `client.ts` validate input before forwarding. The daemon dispatches to the actual handler via `dispatchRpc()` in `daemon.ts`.

31 tools are registered: 11 domain-knowledge (`knowledge_*`), 3 operational-learning (`life_*`), `decision_record`, 12 session-state (`state_*`), and 4 attachment (`attachment_*`). See `docs/tools.md` for the full list.

**Session identity**: `proxyTool()` threads the **root session id** into every RPC as `session_id` (the client uses `CLAUDE_CODE_SESSION_ID`, falling back to a minted UUID, and resolves it to its root through the machine-wide session dictionary — see CLAUDE.md "Session Dictionary"); the real process id travels as `client_session_id`, which the daemon REQUIRES on every tool RPC (missing/blank => `client_session_id is required` error, classified `validation`); it also feeds the registry below. A caller-supplied `session_id` in the tool params wins over the minted id (e.g. `state_get_context`/`state_get_plan` reading another session, or `''` to span all project sessions).

---

## CLI Commands

| Command | Action |
|---------|--------|
| `serve` | Discover project → ensure daemon → start MCP client proxy |
| `stop` | Stop the running daemon for the current project |
| `init [--force] [--overwrite]` | Create `.knowledge-graph/` here, or catch an existing project up. Installs the protocol rule `.claude/rules/knowledge-graph.md`, the 9 flat skills `.claude/skills/<name>/SKILL.md`, the hook scripts (with `kg-run.sh`) and their shared registrations in `.claude/settings.json`; records versions in `.knowledge-graph/installed.json`; never overwrites a person's edit without `--overwrite`; refuses to create a project in `$HOME` without `--force`; refuses a newer `kg_format` (R9) |
| `setup-hooks [--local]` | Shared hooks by default (registrations in `.claude/settings.json`, KG registrations moved out of `.claude/settings.local.json`); `--local` runs `scripts/setup-hooks.sh` into `.claude/settings.local.json` |
| `remove-hooks` | Clean both settings files and delete `kg-run.sh` |
| `setup-skills` | Install the 9 skills flat; remove a legacy nested copy that equals a shipped version |
| `remove-skills` | Remove the KG skills |
| `serve-standalone` | Start daemon + dashboard without MCP (standalone browsing mode) |
| `setup` | Write default config + print the `claude mcp add --scope user` command |
| `doctor` | Check Node version, Ollama, model, DB path, daemon, port; each installed artifact as `ok` / `stale` / `modified` / `missing` (rule, hooks, skills, `Hook registrations`) with `note:` lines |
| `reset-db` | Delete the database (all chunks, edges, embeddings) |
| `uninstall [--keep-data]` | Remove installed files, config, and MCP registration |
| `import-memory-bank <path>` | Import a flat-file memory-bank (`decisionLog.md`) into the KG as `decision` chunks |
| `session <sub>` | Machine-wide session dictionary: `list [--all]`, `show <id>`, `set <id> key=value...`, `repair [--dry-run]` (flatten chains to the root) (manual) and `audit` (PostToolUse hook on `mcp__knowledge-graph__.*`; always exits 0). `kg prime` also registers the session and chains `continues_id` (to the previous session's root) on `source=clear` |
| `change <sub>`, `settings <sub>` | change-flow family, routed by `src/pr/cli.ts` (`runPrCli`) to one command file per group in `src/pr/commands/`: daemon-less, no MCP. Subcommands: `setup [--check]`, `templates`, `epic check`, `epic review <ref> | --file F`, `output review [--file F] [--bead REF | --epic-file F]` (the independent agent review, see pr-flow.md "Agent review"), `new [--grounding used|empty|unavailable] [--short | --urgent] [--review agent --author-model M]` (`--urgent`: needs the person's recorded declaration, see pr-flow.md "Urgent work"; writes the session goal from the Epic, origin `epic`; there is no approval command, KG decision 07a5a90c), `evidence run|manual|attach|detach|retire|sync` (U6b: `attach --row IDS --steps "..." <file>` copies any file into the packet's gitignored `evidence/` and records it in the ledger; `export` also writes the change body and prints one `gh`/`glab` command), `feedback <file> [--mark KEYS] [--json]` (reads a returned Validation file, copies it to the packet's `validations/`, lists the unmarked findings and ends with one ready `life_store` call each), `status`, `lint`, `gate [--hook]`, `review --person` (an urgent packet's one review before merge), `stamp`, `rebind`, `export` (records the hashes in `handed_over`, writes the change body into `state/pr/<id>/` and prints the host command; no hand-over folder, no `ci/`: a packet stays on the developer's machine, knowle-xnzgw4r; a ready export records the hand-over row through a running daemon, else prints the `state_set_context` call), `diff-hash`, `evidence`, `modules`, `validate` (`kg change validate`: the validation prompt through the built-in `claude` runner in a sealed copy of the checked commit (a folder `kg-validate-<random>` of the temporary folder), refused with exit 2 on uncommitted edits of tracked files and on any configured start command; exit 130 on an interrupt; writes `VALIDATION.md` and `verdict.json`), `todo sync` (step beads through `/rpc` `issue_steps_sync`, daemon method only; `lint` and `evidence sync` also run it) `tick <T-id> [--undo]` (flips one task checkbox under a per-packet lock, refused when W4/W5 would fire, then syncs the steps) and `abandon --reason` (drops the packet's steps, moves the folder to `state/pr-abandoned/`) or `abandon --epic REF --reason` (no packet folder on this machine: drops the Epic's open steps). `kg doctor` also prints the launchers (`Launcher <runner>`, a missing one with its fix line), the runners and the non-default settings. With a `pr` section `kg prime` adds the work packet block (rule, branch, one line per slot). The work skill `kg-work` ships in `skills/` and is installed by `kg init` and `kg setup-skills` like the other skills (the retired skill folder `.claude/skills/kg-pr-flow` is removed by `kg init`). See `CLAUDE.md` for flags |
| `links <ref> \| --path P \| --commit SHA [--all] [--json] [--session ID]` | Related beads: code kind from local git, meaning kind, stored links (`src/links/cli.ts`); daemon-less except the meaning kind |
| `links confirm <ref> <other> --relation fixes\|fixed_by\|related\|rejected [--by NAME] [--note TEXT] [--session ID]` | A person's link, terminal only (refused without a TTY), sent to a running daemon as `issue_relate` |
| `goal <sub>` | Per-session goal north star: `set`/`get`/`clear`/`list` (manual) and `bind`/`pre-edit` (hook subcommands, driven by PostToolUse(goal_set) and PreToolUse(Edit/Write)) |

`change` (`pr` is its old name), `settings`, `goal`, `session`, `links` (`kg links`, `kg links confirm`) and `promises` (`kg promises`, `kg promises set`) are dispatched early in `cli.ts`, before the global argument parser, so their own arguments (for example `kg goal get "fix a:b"`) are never read as global options.

Note: Running `knowledge-graph` with no command prints help text. `import-memory-bank` accepts either a directory (looks for `decisionLog.md` inside) or a file path directly; it parses `##`-heading decision sections via `parseDecisionLog()` in `src/tools/import-memory-bank.ts`.

### CLI Options

| Option | Description |
|--------|-------------|
| `--storage <backend>` | Storage backend: `kuzu` or `surreal` |
| `--db-path <path>` | Override database path |
| `--ollama-url <url>` | Ollama API endpoint |
| `--ollama-model <name>` | Embedding model name |
| `--force, -f` | Allow `kg init` to create a nested project, or one in `$HOME` |
| `--overwrite` | `kg init`: replace locally modified KG artifacts |
| `--local` | `kg setup-hooks`: register in `.claude/settings.local.json` (not shared) |
| `--keep-data` | Keep database on uninstall |
| `-h, --help` | Print help text |
| `-v, --version` | Print runtime version from `package.json` via `src/version.ts` |

### Environment Variables

| Variable | Maps To | Purpose |
|----------|---------|---------|
| `KNOWLEDGE_DB_PATH` | `db.path` | Database directory path |
| `OLLAMA_URL` | `ollama.url` | Ollama API endpoint |
| `OLLAMA_MODEL` | `ollama.model` | Embedding model name |

Priority: CLI flags > env vars > `knowledge.json` > hard defaults.

---

## Startup Lifecycle

### Client startup (`serve` command)

```
1. CLI parses args and resolves config:
   CLI flags → env vars → knowledge.json → hard defaults (highest priority first)
2. discoverProject(cwd) → walk up to the nearest .knowledge-graph/config.json (stop after the first .git)
   (a linked git worktree whose main checkout holds the project at the same relative path uses the main checkout's project: one daemon, one database; ProjectInfo.workDir keeps the worktree folder for git questions)
   └─ If not found: serveNoProject() — answer the MCP handshake with zero tools and one instructions line
      ("knowledge-graph: no KG project in <folder>; KG tools are off here."; the kg init hint is stderr only), stay up until stdin ends (exit 0)
3. ensureDaemon(project, config):
   ├─ Check daemon.port file → health check existing daemon (verifies `status === 'ok'` AND `project_id` matches current project)
   │   └─ `status === 'shutting_down'` → never adopted: wait (≤15s) for that pid to exit, then spawn
   ├─ Check daemon.pid file → detect zombie processes
   └─ If no valid daemon → fork() new daemon, poll for daemon.port file (15s timeout → "Daemon startup timed out", classified daemon_unreachable); a daemon that ends first is reported with its reason, except one that lost the database lock (`LOCK_LOST_EXIT`): then the healthy daemon of this project is waited for, within the same limit. Stale daemon files are removed only when they still hold what was read before the health check
4. clientMain(daemonUrl, projectId):
   ├─ session_id = CLAUDE_CODE_SESSION_ID (no fallback: missing => every tool call returns a validation error); register in session dictionary (fill-empty-only, teammate parent detection)
   ├─ POST /rpc/connect { session_id, pid } to register with daemon (pid lets the daemon reap it if it dies silently)
   ├─ Create McpServer instance
   ├─ Register all 48 tools: 43 via proxyTool() + 5 with client-side code (session_list/session_update; decision_promises; issue_related/issue_relate, whose code kind reads local git) (with Zod schemas; each threads session_id)
   ├─ Connect StdioServerTransport
   └─ Register SIGINT + leave handlers (SIGTERM, SIGHUP, stdin end/close → POST /rpc/disconnect { session_id })
```

### Daemon startup (spawned by `daemon-manager.ts`)

```
1. Parse 3 required env vars: KG_DAEMON_CONFIG (JSON config), KG_PROJECT_DIR (.knowledge-graph/ path), KG_PROJECT_ID (project identifier). Also reads KG_IDLE_TIMEOUT_MS (default 300000) and KG_PORT_RANGE_START (default 0).
2. createCore(config):
   ├─ Instantiate: KuzuStorage, Embedder, Retriever, Linker, EventBus
   ├─ Health check Ollama (GET /api/tags, verify configured model)
   │   └─ If fails: log warning, continue (embedding will fail until Ollama ready)
   └─ Initialize storage (create dirs, load vector extension, create schema)
       └─ If fails: log error, send the reason to the starter, exit 1 (`LOCK_LOST_EXIT` when another process holds the database)
3. Create DashboardServer (hosts API routes + SSE)
4. Register dashboard triggers for query, store, evolve, validate, promote
5. Create HTTP server on `127.0.0.1` (port 0 = OS auto-assign, or set `daemon.port_range_start` in `.knowledge-graph/config.json`)
   Endpoints: POST /rpc (tool dispatch), POST /rpc/connect, POST /rpc/disconnect, POST /rpc/shutdown, GET /health (returns { status ('ok' | 'shutting_down'), project_id, clients, sessions[], uptime_ms, rpc_queue_depth, rpc_locked, startup_import ('pending' | 'running' | 'done') }), all other routes → dashboard
   All HTTP routes apply localhost-only origin checks (`127.0.0.1`, `localhost`, `::1`). POST routes use the shared request body reader in `src/http-utils.ts` with a 1 MB limit.
6. Write daemon.pid, then daemon.port (listen callback): every program that waits for a start waits for the address file, so the number file is there when it reads it
7. Startup sync delta import (only if sync/ has changes newer than manifest.last_import_at that are not this daemon's own exports — see the self-write ledger in `src/sync/self-writes.ts`; or if the database holds no shared note or `<db>.reading` marks an unfinished reading, judged before anything of the start writes: then every file is read) — runs AFTER listen, inside the RPC mutex. Before 2026-10-27 it ran before listen and took 48-127s on ~3000 sync files, so clients hit the 15s spawn timeout. RPCs arriving meanwhile queue FIFO behind it (KuzuDB cannot overlap queries on one connection, so letting them run concurrently would race the import); /health answers immediately and reports `startup_import`.
8. Start idle timer (auto-shutdown after configurable timeout, default 300s) and the session reaper (every 60s, `KG_SESSION_REAP_MS`)
```

---

## Verification Scripts

- `scripts/daemon-integration-test.ts` runs against built `dist/` files and verifies daemon startup on a localhost URL, health responses, connect/disconnect refcounting, shutdown cleanup, stale PID recovery, non-blocking startup import (via the test-only `KG_TEST_STARTUP_IMPORT_DELAY_MS`), dead-pid session reaping, and shutdown with RPCs in flight (fast refusal + fresh daemon from `ensureDaemon`).
- `scripts/build-artifact-test.ts` verifies `dist/` contains the expected compiled outputs for `src/` plus copied assets, including `http-utils.js`, `version.js`, and `dashboard/index.html`.

---

## Client Self-Heal (daemon revive)

The client resolves the daemon URL once at startup, but keeps it **mutable**. `rpcCall` distinguishes two failure kinds:

- **Transport failure** — `fetch` rejects (`ECONNREFUSED` / "fetch failed") because the daemon is gone (idle-timeout, `kg stop`, crash). `rpcCall` wraps this as a `DaemonUnreachableError`.
- **JSON-RPC error** — the daemon responded with a well-formed `error` (validation, unknown method). This is a real caller failure. Exception: "Daemon is shutting down" and "Storage is closing" mean the daemon process is going away, so `rpcCall` raises them as `DaemonUnreachableError` too (`isDaemonGoneMessage`).

`callWithRevive(call, revive)` retries only on `DaemonUnreachableError`: it runs `revive()` (→ `ensureDaemon()` respawns/rediscovers the daemon, updates `daemonUrl`, and re-POSTs `/rpc/connect` to re-register the session), then retries the RPC **once**. A JSON-RPC error propagates immediately with no revive. If `revive()` itself fails (e.g. "Daemon startup timed out"), the failure is rethrown as `DaemonUnreachableError`, so the envelope reports `daemon_unreachable` (retryable), not `internal`.

Re-registering the session on revive is required: a freshly respawned daemon starts its idle timer with `clients=0`, so without a re-`connect` it would idle-shut-down again in ~5min mid-session. `callWithRevive` and `rpcCall` are exported from `client.ts` so `scripts/self-heal-test.ts` can exercise them against a real daemon killed mid-run.

## Graceful Shutdown

### Client shutdown

- **SIGINT / SIGTERM / SIGHUP / stdin end or close** (Claude Code exiting — it stops stdio MCP servers with SIGINT on every normal exit, or just closes stdin, which is why the 2026-10-27 log held 374 connects vs 1 disconnect): Preserve daemon for other sessions. SIGINT used to `POST /rpc/shutdown`, which killed the daemon every other session shared
  1. Send `POST /rpc/disconnect` to decrement client count (2s timeout)
  2. Close MCP server
  3. `process.exit(0)`

### Daemon shutdown

Triggered by `/rpc/shutdown`, SIGTERM, SIGINT, or idle timeout:

1. Set `shuttingDown`: `/health` reports `status: 'shutting_down'`; new and queued RPCs are refused with "Daemon is shutting down" (the client revives + retries)
2. Wait (≤10s) for the in-flight RPC to release the RPC mutex, so a multi-query handler never dies half-way on "Storage is closing"
3. Flush the auto-exporter (inside that mutex, AFTER the drain: the in-flight handler queues its export when it finishes), then destroy it
4. Close DashboardServer (stop SSE connections)
5. Close KuzuStorage (connection + database)
6. Close HTTP server
7. Remove `daemon.port` and `daemon.pid` files
8. `process.exit(0)`

### Idle auto-shutdown

The daemon starts an idle timer immediately on startup (before any client connects). On `/rpc/connect`, the timer is reset (cleared). On `/rpc/disconnect`, if no clients remain (`clientCount <= 0`), the timer restarts. If no client connects or reconnects before the timer expires (default 300s, configurable via `daemon.idle_timeout_ms` in `.knowledge-graph/config.json`), the daemon shuts itself down.

Idle auto-shutdown is now harmless to a live session: if the daemon dies while a client still needs it, the client's self-heal (above) respawns and re-registers it on the next RPC. Before self-heal existed, this idle-death was the root cause of the "MCP crashed, reconnect required" symptom.

---

## Session Registry

The daemon keeps a lightweight **in-memory** registry of live sessions, keyed on the client-minted `session_id` (an object of `{ connectedAt, lastSeen }` per session). It is not persisted — a client restart is a new session, and a daemon restart clears the registry.

- **`POST /rpc/connect`** reads `session_id` (+ optional `pid`) from the body and records the session (`connectedAt`/`lastSeen` = now). Keyed by session id, so a re-connect after a revive overwrites the same entry (no double count; `connectedAt` kept). A client with no `session_id` (older clients) falls back to an anonymous counter. Resets the idle timer. Since F6 the MCP client also sends `client_pid` on every proxied `/rpc` call, and a call from an untracked session with a live pid registers it the same way (a restarted daemon counts a client that only sends calls); calls without a pid (CLI, hooks) register nothing.
- **Reaper**: every 60s (`KG_SESSION_REAP_MS`) sessions whose `pid` no longer exists are dropped (clients killed without a disconnect inflated `clients` to 13 with ~3 live sessions and kept the daemon from idling out). Sessions without a pid are kept.
- **`POST /rpc/disconnect`** reads `session_id` and removes that session (or decrements the anonymous counter). Restarts the idle timer when no clients remain.
- Every RPC advances the calling session's `lastSeen`.
- **`state_sessions`** returns the registry as `{ sessions: [{ session_id, connectedAt, last_seen }] }`; **`GET /health`** reports the same list under `sessions[]`.

The registry backs cross-session tools: `state_projection` and the `state_*` project-scoped reads work across all sessions of a project, while `state_get_context` defaults to the calling session.

---

## Error Handling

### Two-Layer Error Wrapping

Errors are caught at two levels:

**Layer 1 — Client proxy** (`client.ts`):
```typescript
// proxyTool wraps each forwarded call
try {
  const result = await rpcCall(daemonUrl, methodName, params);
  return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
} catch (e) {
  return {
    content: [{ type: 'text', text: `Error: ${e.message}` }],
    isError: true,
  };
}
```

**Layer 2 — Daemon RPC dispatch** (`daemon.ts`):
```typescript
// dispatchRpc catches handler errors and returns JSON-RPC error responses
try {
  const result = await dispatchRpc(rpcReq.method, rpcReq.params);
  sendJson(res, formatResult(rpcReq.id, result));
} catch (e) {
  sendJson(res, formatError(rpcReq.id, -32603, e.message));
}
```

This ensures tool errors are returned as error responses rather than crashing either process.

### Startup Health Check

```
Ollama check (in createCore):
├─ GET /api/tags → not responding? → log warning, continue
├─ Response OK but no bge-m3? → log "run ollama pull bge-m3", continue
└─ bge-m3 found? → log "health check passed"

Storage init (in createCore):
├─ mkdirSync parent directory
├─ new Database(path) + init()
├─ new Connection(db) + init()
├─ INSTALL/LOAD vector extension
├─ Create schema (idempotent)
└─ Any failure? → log error, process.exit(1)
```

### Error Patterns

- Client proxy errors: `{ isError: true, text: "Error: ..." }` (MCP error response)
- Daemon RPC errors: JSON-RPC error format `{ error: { code: -32603, message: "..." } }`
- HTTP origin errors: `403 {"error":"Origin not allowed"}` for non-local browser origins
- HTTP body-size errors: `413` when a POST body exceeds 1 MB
- Fatal startup errors: `process.exit(1)`
- Daemon spawn timeout: throws `Error("Daemon startup timed out after 15s")` — classified `daemon_unreachable` (retryable)
