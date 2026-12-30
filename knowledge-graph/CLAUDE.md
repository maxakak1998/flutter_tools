# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What This Is

A **domain knowledge** graph MCP server for Claude Code. Stores **business logic, domain rules, and workflow rationale** as atomic nodes with semantic embeddings (Ollama/bge-m3) in a graph database. This is NOT a code index — it captures the "why" behind code (business constraints, domain decisions, cross-feature relationships) that Claude infers by reasoning across code, docs, and user context. Supports two storage backends: **KuzuDB** (default) and **SurrealDB** (embedded mode). Features confidence scoring, lifecycle management, temporal decay, validation/refutation, and proactive surfacing. It also runs a **session-state subsystem** (volatile working memory: context, plans, tasks, checkpoints), a **kg beads issue tracker** (bugs/tickets as first-class graph nodes that replace the external `beads` tool), and a **per-session goal** (an anti-drift "north star", file-backed and auto-injected) alongside the durable knowledge graph. and a **machine-wide session dictionary** (root-session attribution) alongside the durable knowledge graph. Exposes 48 tools via JSON-RPC.

### Content Boundary: Domain Knowledge vs Code Knowledge

**STORE** (domain knowledge — not derivable from a single file):
- Business rules and constraints (e.g., "Withdrawals require 3-step verification because the payment gateway rejects single-step flows over $500")
- Domain rationale / the "why" behind code decisions
- Cross-feature relationships and dependencies with business context
- User-confirmed workflow logic and edge cases
- Regulatory or compliance requirements that drive code structure

**NEVER STORE** (code knowledge — derivable by reading code):
- Class names, method signatures, inheritance hierarchies
- DI patterns, state management patterns, folder structures
- File paths, import relationships, API endpoint definitions
- Framework behavior (Flutter, Bloc, GoRouter, Firestore)
- Code syntax or technical implementation details

**Interview Protocol**: When Claude infers business logic from code but isn't certain, it MUST ask the user to confirm before storing. The KG usage skills live per-project — `kg init` (or `kg setup-skills`) installs the 9 of them flat at `<project>/.claude/skills/<name>/SKILL.md` (knowledge-graph-guide, kg-storing, kg-exploring, kg-lifecycle, kg-life-knowledge, kg-session-state, kg-beads, kg-troubleshooting, kg-work), together with the protocol rule `.claude/rules/knowledge-graph.md` that says when to load each; with the rule installed `kg prime` prints one header line instead of static rules. See `kg-storing` for interview rules. (Not a user-level skill — each project gets them through `kg init`.)

**Third boundary — session state**: The `state_*` tools store **volatile working memory** (current focus, plans, tasks, checkpoints) in a separate `SessionState` table. This is DISTINCT from both domain knowledge (durable `Chunk` truths, above) and operational learnings (`life:*` chunks — coding gotchas/patterns). Session state is transient per-work-session scratch: it is not embedded, not semantically searched, and not synced. Use it to answer "what was I doing / where did I leave off", never to record durable facts. Durable design decisions go through `decision_record` (a `Chunk`), not `state_*`. See [Session-State Subsystem](.claude/rules/sessions-goals.md#session-state-subsystem).

## Commands

```bash
npm install          # Install dependencies
npm run build        # Clean dist/, compile TypeScript, emit all TS artifacts (including http-utils/version), copy dashboard HTML
npm run dev          # Dev mode via tsx (no build step)
npm start            # Start MCP server (production, from dist/)
npm run setup        # Write default config + print MCP registration instructions
npm run doctor       # Health check: Ollama, DB, Node version, daemon

bash install.sh      # (a piped script (`curl ... | bash`) has no file and always takes the remote form, even in a clone's package folder; remote form: KG_REF = branch, tag or commit to install, default env/live; the install records its source in $KG_HOME/src/.install-source.json) Full install: jq, build in ~/.knowledge-graph/src, link kg, Ollama + bge-m3, register MCP (user scope), kg doctor in a KG project
```


### Testing

`npm test` is the full suite: it builds, then runs every `scripts/*-test.ts` one after another (`scripts/run-tests.sh`), prints one `PASS`/`FAIL` line per file and exits 1 when any file fails; the per-file commands below run one test. `bash scripts/run-suite-parallel.sh [FILE...]` is the faster form: it builds once, runs the files 4 at a time, re-runs each failed file alone once and prints `FLAKY <file>` (passes alone) or `REAL <file>` (fails again); it ends with `WALL <seconds>s` and exits 1 only for a real failure, or when `KG_SUITE_MAX_WALL=<seconds>` is set and the run took that long (`OVER` line). It starts every given file whatever its path length; a given file that got no `PASS`/`FAIL` line is printed `NOT RUN <name>` (in the given order, before the re-runs) and the runner then exits 2, which wins over 1. When no test file is left to run (a skip list names them all) it prints `no test files to run` and exits 2, before its `logs:` line and the build. It re-runs failed files in the order their first runs finished. `KG_SUITE_SKIP_BUILD=1` skips the build. `KG_SUITE_SKIP=<list>` (no file arguments only) leaves out the files of a skip list and prints `SKIP <file> <reason>` for each; a line without a reason or naming a missing file exits 2. Its own test is `scripts/run-suite-parallel-test.ts`. **CI**: the workflow `.github/workflows/kg-ci.yml` (job `kg-ci / suite`, ubuntu-latest, 60 minutes, no secret, no packet file) runs `npm ci`, `npm run build` and this runner with `KG_SUITE_SKIP=scripts/ci-skip.txt` on every pull request that changes `knowledge-graph/` or the workflow; `scripts/ci-skip.txt` lists each file the runner cannot run with its reason (today `regression-test.ts`, which needs a real Ollama); the job summary lists the `FLAKY` and `REAL` lines and a failed job prints the last 80 lines of each `REAL` file's re-run log. `scripts/ci-workflow-test.ts` pins the workflow and the skip list (plain text checks).

One command per test file, with what each covers and what it needs: `docs/testing.md`. A new test file under `scripts/*-test.ts` is picked up by the suite runners without a list. `scripts/claude-md-size-test.ts` fails when this file holds more than 30,000 characters.

```

**Prerequisites**: Node.js >= 18, Ollama running (`ollama serve`), bge-m3 model (`ollama pull bge-m3`)

**IMPORTANT**: After making any code changes, run `bash install.sh` to sync the build to `~/.knowledge-graph/` (the user-scope install). The MCP server runs from `~/.knowledge-graph/src/dist/`, not from this project directory. Without syncing, Claude Code will still use the old code.

## Architecture

### Operating Mode

The server requires a `.knowledge-graph/` directory (created by `kg init`). A background daemon owns the database. The MCP client is a thin proxy that forwards tool calls over HTTP. If no project is found (the start folder or a parent up to the first `.git`, see `discoverProject` below), the server answers the MCP handshake with zero tools and one neutral line of instructions (`knowledge-graph: no KG project in <folder>; KG tools are off here.`; the `run kg init there to create one` hint goes to stderr only, so it never reaches the model) and stays up until the client closes stdin (`serveNoProject` in `src/client.ts`), because `install.sh` registers the server at user scope and Claude Code starts it in every repository.

```
Claude Code ←stdio MCP→ client.ts ←HTTP JSON-RPC→ daemon.ts ←→ KuzuDB/SurrealDB
                                                       ↕
                                                  Dashboard (HTTP + SSE)
```

### Component Overview

```
CLI (cli.ts) → discover project → ensureDaemon() → clientMain()
                                        ↓
  daemon-manager.ts  → ensures daemon is running, spawns if needed
  daemon.ts          → HTTP server, owns DB lock, hosts dashboard
  mcp-relay.ts       → what `kg serve` runs for Claude Code: owns stdio, restarts the client (server part) after an install
  client.ts          → stdio MCP proxy, forwards tool calls to daemon; self-heals (respawn+retry) on daemon death
  http-utils.ts      → shared localhost CORS/origin checks, body reading, HTTP request errors
  version.ts         → reads runtime version from package.json
  rpc.ts             → JSON-RPC 2.0 request/response utilities
  core.ts            → creates and wires engine components (used by daemon)
  project.ts         → per-project .knowledge-graph/ management, discovery, registry
  engine/embedder.ts → Ollama bge-m3, SHA256-keyed LRU cache, retry-with-backoff on transient failures
  engine/retriever.ts → hybrid search: vector + keyword + graph + confidence boost
  engine/linker.ts    → auto-link by vector similarity, match suggested_relations
  engine/confidence.ts → confirmation/refutation formulas, temporal decay
  storage/interface.ts → IStorage abstraction + backend factory
  storage/kuzu.ts     → KuzuDB backend (cosine search over every note, 1024 dims)
  storage/surreal.ts  → SurrealDB backend (embedded mode via @surrealdb/node)
  tools/*.ts          → 8 tool handlers
  src/pr/*.ts         → change flow (module M10): daemon-less `kg change` / `kg settings`, no calls to a host or model
  dashboard/          → HTTP + SSE for real-time pipeline visualization
```


### Critical Implementation Details

- **Never use `console.log`** — corrupts JSON-RPC stdio. Use `log()` from `types.ts` (writes to `console.error`).
- **No batch store** — all stores are single-chunk to ensure dedup feedback is processed per-chunk.
- **`reset-db` ends no process by name**: it stops this project's daemon only; a running server part starts a new daemon at its next call. The `serve` and `serve-standalone` commands call `ensureDaemon()` from `cli.ts`; after the daemon URL is resolved, `client.ts` runs as the stdio proxy.
- **Storage abstraction** — All storage access goes through `IStorage` interface (`storage/interface.ts`). Backend is selected by `createStorage(backend, dbPath)` factory. Tool handlers and engine components are backend-agnostic.


## Where the detail lives

This file holds what every session needs. Detail is in `docs/` (read on demand) and in path-scoped rules in `.claude/rules/` (loaded when a file of the area is read). New detail goes there, never here (`scripts/claude-md-size-test.ts` enforces 30,000 characters).

| Topic | File |
|---|---|
| Test commands, one per test file, suite runners | `docs/testing.md` |
| CLI commands and options (all but `change` and the gate hook) | `docs/cli.md` |
| Key files table (one line per source file, script and doc) | `docs/key-files.md` |
| MCP tool reference (all 48 tools) | `docs/tools.md` |
| Search pipeline, auto-linking, dedup, learning system, query philosophy | `docs/engine.md` |
| Graph schema, categories, edges, storage backends | `docs/storage.md` |
| Metadata schema, content philosophy, interview-first | `docs/metadata.md` |
| Configuration, all system constraints, attachment subsystem | `docs/architecture.md` |
| change flow: `kg change` rows and the gate hook | `.claude/rules/pr-flow.md` (`src/pr/**`, `scripts/pr-*`, `assets/pr/**`) |
| Sync folder, import and export, conflicts | `.claude/rules/sync.md` (`src/sync/**`, `scripts/sync-*`) |
| Session state, goals, session dictionary, state and goal tools | `.claude/rules/sessions-goals.md` |
| Daemon, daemon manager, client proxy, response envelope | `.claude/rules/daemon-client.md` |
| Bead links, consult push, decision promises, close gate, links settings | `.claude/rules/links-push.md` |
| Module awareness: a bead's modules, the module card and scope line before an edit, `modules.pre_edit` | `.claude/rules/module-awareness.md` (`src/module-awareness.ts`, `src/bead-modules.ts`, `scripts/module-*`) |
| Project discovery, shared artifacts, installer | `.claude/rules/artifacts-install.md` |
| Protocol for using the KG tools | `.claude/rules/knowledge-graph.md` (not edited here) |

## Documentation Consistency

After any code change, run the `sync-docs` skill (`.claude/skills/sync-docs/SKILL.md`) to keep `docs/`, the area rules and code in sync. New detail goes to `docs/` or the area rule, never to this file. The skill defines what to check and which files to update for each type of change. See `.claude/skills/sync-docs/references/doc-map.md` for the full change-to-file matrix.
