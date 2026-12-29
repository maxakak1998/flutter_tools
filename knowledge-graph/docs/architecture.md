# Knowledge Graph Architecture

High-level overview of the system. Each layer has its own deep-dive document.

---

## Table of Contents

1. [System Overview](#system-overview)
2. [4-Layer Architecture](#4-layer-architecture)
3. [Layer Relationships](#layer-relationships)
4. [Data Flows](#data-flows)
5. [Configuration](#configuration)
6. [Known Limitations](#known-limitations)

**Layer deep-dives**:
- [Layer 1: MCP Server](mcp-server.md) — CLI, transport, tool registration, startup, shutdown
- [Layer 2: Tool Handlers](tool-handlers.md) — Each tool handler's flow and behavior
- [Layer 3: Knowledge Engine](engine.md) — Embedder, Retriever (search pipeline), Linker, Confidence
- [Layer 4: Storage](storage.md) — IStorage abstraction, KuzuDB + SurrealDB backends, schema, CRUD, search by meaning

**Other references**:
- [Metadata Schema](metadata.md) — Metadata standards for knowledge operations
- [MCP Tool Reference](tools.md) — Tool parameter specs and examples
- [Claude Interaction Guide](claude-interaction.md) — Full interaction flows between Claude Code and the MCP server

---

## System Overview

### Problem

The project has ~78 markdown skill/rule files totaling ~46K tokens. Loading them all into every Claude session:
- Wastes context window (most sessions need 2-3 files)
- Increases latency and cost
- Dilutes Claude's focus with irrelevant information

### Solution

On-demand semantic + graph retrieval. Instead of blind-loading, Claude queries for what it needs, and the server returns only relevant chunks with their graph connections.

### Design Principle

**Claude = reasoning engine. MCP server = mechanical operations.**

Claude decides:
- What content to store
- What metadata to attach (summary, keywords, domain, category, importance)
- What relations to suggest
- When to evolve or delete knowledge

The server handles:
- Embedding via Ollama
- Graph storage and indexing via KuzuDB or SurrealDB
- Hybrid search (vector + keyword + graph)
- Auto-linking by vector similarity
- Version management and archival

---

## 4-Layer Architecture

```
┌─────────────────────────────────────────────────┐
│   Entry Point: CLI (src/cli.ts) + Config (src/config.ts) │
│   Arg parsing · knowledge.json · config resolution       │
├─────────────────────────────────────────────────┤
│         Layer 1: MCP Server (daemon + client)       │
│  client.ts (stdio MCP) ↔ daemon.ts (HTTP JSON-RPC) │
│  zod validation · startup lifecycle · shutdown     │
│  http-utils.ts · version.ts                         │
├─────────────────────────────────────────────────┤
│         Layer 2: Tool Handlers (src/tools/)        │
│  store · query · evolve · link · validate · promote │
│  list · delete · briefing · export · ingest        │
│  life_* · decision_record · state_* (session state) │
│  Orchestrate engine + storage for each tool call   │
├─────────────────────────────────────────────────┤
│         Layer 3: Knowledge Engine (src/engine/)    │
│  Embedder: Ollama + LRU SHA256 cache               │
│  Retriever: hybrid search pipeline                  │
│  Linker: auto-link by similarity + suggestions     │
│  Confidence: confirmation/refutation + decay        │
│  Projection: cross-session focus/task board         │
├─────────────────────────────────────────────────┤
│         Layer 4: Storage (src/storage/)             │
│  IStorage interface + backend factory               │
│  KuzuDB (default) or SurrealDB (opt-in)            │
│  Cosine search · Chunk + SessionState tables       │
│  15 relations · SessionState: no embedding          │
└─────────────────────────────────────────────────┘
```

### Session-State Subsystem

Alongside the durable knowledge graph, Layer 2 exposes a **session-state subsystem** (`decision_record` + `state_*` tools) for volatile working memory — current focus, plans, tasks, and derived checkpoints. It stores 4 artifact types (`active_context`, `task`, `event`, `plan`) in a dedicated `SessionState` table with **no embedding and no vector index** (Layer 3's engine is bypassed for these), so it is never semantically searched. `state_projection` uses `engine/projection.ts` to fold a cross-session board from the live sessions tracked by the daemon's in-memory registry.

`SessionState` is **local-only**: it is not synced or exported (the sync path covers only durable `Chunk` knowledge), reflecting that working memory is machine-/session-local scratch, not shared truth. Durable design decisions are the exception — `decision_record` writes them into the `Chunk` table (category `decision`), so they are embedded, queryable, and part of the synced graph.

---

## Layer Relationships

Dependencies flow **downward only**. Each layer depends on the layer(s) below it, never upward.

```
Layer 1 (MCP Server)
  ├── creates → Layer 3 (Embedder, Retriever, Linker)
  ├── creates → Layer 4 (IStorage via createStorage factory)
  └── registers tool handlers that call → Layer 2

Layer 2 (Tool Handlers)
  ├── calls → Layer 3 (Embedder for embedding, Linker for auto-linking)
  └── calls → Layer 4 (Storage for CRUD and search)

Layer 3 (Knowledge Engine)
  └── calls → Layer 4 (Storage for vector search, graph traversal, relations)

Layer 4 (Storage)
  └── owns → KuzuDB or SurrealDB (no upward dependencies)
```

**What each layer owns**:

| Layer | Owns | Does NOT own |
|-------|------|-------------|
| 1 — MCP Server | Transport, tool registration, startup/shutdown, config injection, localhost-only origin checks, request-size enforcement, runtime version reporting | Business logic, data access |
| 2 — Tool Handlers | Orchestration logic per tool, input validation, result formatting | Embedding, search algorithms, DB queries |
| 3 — Engine | Embedding, search pipeline, auto-linking, keyword scoring | Raw DB operations, schema management |
| 4 — Storage | IStorage abstraction, backend-specific schema/CRUD/search by meaning | Business logic, tool semantics |

---

## Data Flows

### Store Flow

```
Claude calls knowledge_store(content, metadata)
  │
  ├─ 1. embedder.embed(content) → DOUBLE[1024]
  ├─ 2. vectorSearchUnfiltered(embedding, 50) + getSupersessionEdges → closest note live and ≥ 0.88? return existing ID + duplicate_of
  ├─ 3. same hits → near: up to 3 older decisions/rules/facts, sim ≥ 0.5 (new decision, rule or fact)
  ├─ 4. Normalize metadata, infer layer, set learning defaults
  ├─ 5. storage.createChunk(UUID, content, embedding, metadata)
  ├─ 6. linker.autoLink(chunkId, embedding, suggested_relations)
  │     ├─ vectorSearch(embedding, autoLinkTopK + 1) → filter ≥ 0.82 similarity → RELATES_TO edges
  │     │   (default: autoLinkTopK=5, so 6 candidates to exclude self-match)
  │     └─ For each suggested_relation:
  │           findBestMatch(concept) → domain/keyword/embedding → create edge
  └─ 7. Return { id, auto_links[], warnings[], near? }
```

### Query Flow

```
Claude calls knowledge_query(query, filters?)
  │
  ├─ 1. embedder.embed(query) → DOUBLE[1024]
  │     └─ On failure: keyword-only fallback
  ├─ 2. storage.vectorSearch(embedding, 50, filters) → vector hits
  ├─ 3. extractTerms(query) → lowercase, filter >2 chars, dedupe
  ├─ 4. Graph expansion: top 3 hits → getRelatedChunks(id, depth=1)
  ├─ 5. Merge all candidates with weighted scoring:
  │     ├─ Vector: (1 - distance) × 0.55
  │     ├─ Keyword: computeKeywordScore() × 0.2
  │     ├─ Graph: 0.2 (in vector results) or 0.15 (graph-only)
  │     └─ Confidence boost: (effective_confidence - 0.5) × weight
  ├─ 6. Sort by score, filter refuted, min_confidence on the decayed confidence
  └─ 7. Return { chunks[], total }
```

### Evolve Flow

```
Claude calls knowledge_evolve(id, new_content, new_metadata?, reason)
  │
  ├─ 1. storage.getChunk(id) → existing
  ├─ 2. Archive: storage.createChunk(archive-{uuid8}, old content, importance=low, tag=archived)
  ├─ 3. storage.createRelation(id → archiveId, SUPERSEDES, {reason})
  ├─ 4. embedder.embed(new_content) → new embedding
  ├─ 5. storage.updateChunk(id, merged fields, version+1)
  │     └─ Embedding changed? → KuzuDB: save relations → DETACH DELETE + CREATE → restore; SurrealDB: direct UPDATE
  ├─ 6. linker.relinkChunk(id, newEmbedding, suggested_relations)
  └─ 7. Return { id, version, reason, superseded_id, note }
```

### Re-Ingestion Flow

```
To update knowledge from a changed source file:
  1. knowledge_list(filters: { source: "path/to/file.md" })
  2. Read the file (Claude's built-in Read tool)
  3. For each chunk:
     ├─ Content changed? → knowledge_evolve(id, new_content, reason)
     ├─ Content removed? → knowledge_delete(id)
     └─ New content? → knowledge_store(content, metadata)
```

---

## Configuration

### Config File

All configurable values live in `~/.knowledge-graph/knowledge.json`. The config module (`src/config.ts`) provides `loadConfig()`, `saveDefaultConfig()`, and `applyOverrides()`.

### Priority Chain

```
CLI flags  >  env vars  >  knowledge.json  >  DEFAULT_CONFIG (config.ts)
(highest)                                      (lowest)
```

### Config Sections

| Section | Key | Default | Consumed By |
|---------|-----|---------|-------------|
| `storage` | `backend` | `kuzu` | createStorage factory |
| `db` | `path` | `~/.knowledge-graph/data/knowledge` | IStorage backend |
| `ollama` | `url` | `http://localhost:11434` | Embedder |
| `ollama` | `model` | `bge-m3` | Embedder |
| `search` | `similarityThreshold` | `0.82` | Linker |
| `search` | `autoLinkTopK` | `5` | Linker |
| `dedup` | `similarityThreshold` | `0.88` | Store (dedup check) |
| `cache` | `embeddingCacheSize` | `10000` | Embedder LRU cache |
| `learning` | `autoPromoteConfidence` | `0.85` | Validate (auto-promote) |
| `learning` | `autoPromoteValidations` | `3` | Validate (auto-promote) |
| `learning` | `confirmationBoost` | `0.25` | Validate (confirmation) |
| `learning` | `confidenceSearchWeight` | `0.1` | Retriever (scoring) |
| `learning` | `hypothesisInitialConfidence` | `0.3` | Store (learning defaults) |
| `learning` | `decayRates.*` | `0.95` (default) | List, Retriever (temporal decay) |

### CLI Flags & Env Vars

| CLI Flag | Env Variable | Maps To |
|----------|-------------|---------|
| `--storage <backend>` | `KNOWLEDGE_STORAGE_BACKEND` | `storage.backend` |
| `--db-path <path>` | `KNOWLEDGE_DB_PATH` | `db.path` |
| `--ollama-url <url>` | `OLLAMA_URL` | `ollama.url` |
| `--ollama-model <name>` | `OLLAMA_MODEL` | `ollama.model` |

### Hard Constants

| Constant | Value | File | Purpose |
|----------|-------|------|---------|
| `EMBEDDING_DIMENSIONS` | 1024 | `types.ts` | bge-m3 vector size, baked into both KuzuDB and SurrealDB schemas |
| `MAX_REQUEST_BODY_BYTES` | 1048576 (1 MB) | `http-utils.ts` | Shared POST body size limit for daemon RPC and dashboard trigger routes |

Changing `EMBEDDING_DIMENSIONS` requires a database migration.

---

## Known Limitations

### Localhost-Only HTTP Surface

The daemon binds to `127.0.0.1`. Browser-facing dashboard routes and SSE subscriptions accept origins only from `127.0.0.1`, `localhost`, or `::1`. Shared request parsing in `src/http-utils.ts` enforces a 1 MB limit on POST bodies for RPC and dashboard trigger routes.

### No Pagination for Large Result Sets

`knowledge_list` and `knowledge_query` use LIMIT but have no offset/cursor mechanism. Browsing beyond the first N results requires different filters.

**Impact**: Projects with thousands of chunks cannot efficiently browse all of them.

### No TTL/Expiration for Chunks

Chunks persist indefinitely. There is no automatic cleanup of stale knowledge or archived versions.

**Impact**: Database grows monotonically. Old archived chunks (from evolve) accumulate.

**Mitigation**: Manual cleanup via `knowledge_delete` or periodic maintenance scripts.

### ~~Evolve Loses Relationships~~ (RESOLVED)

`updateChunk()` now uses `saveChunkRelations()`/`restoreChunkRelations()` to preserve ALL relationships (both auto-created and manual) across the DETACH DELETE + re-create cycle. The `relinkChunk()` call after only refreshes auto-created links.

### ~~Embedding Cache is Unbounded~~ (RESOLVED)

The embedding cache is now an LRU with configurable max size (`cache.embeddingCacheSize`, default: 10,000).

### ~~relinkChunk Doesn't Remove Old Auto-Links~~ (RESOLVED)

`linker.relinkChunk()` now calls `storage.deleteAutoRelations(chunkId)` first.


---

## Reference moved from CLAUDE.md

### Attachment Subsystem

Alongside the durable knowledge graph and the volatile session-state subsystem, the daemon runs an **attachment subsystem** for content-addressed **image evidence** — screenshots/photos/pdfs that visually prove a chunk or issue (e.g. 6 dialog screenshots documenting a bug). This is a **fifth content boundary**, orthogonal to the four routed by the `knowledge-graph-guide` skill (kg beads / session-state / knowledge chunks / life learnings): an attachment never stands alone — it always attaches to an already-existing chunk/issue. Images are NOT embedded (bge-m3 only embeds text), captions are display-only (NOT indexed for search).

- **Bytes storage** — the KG COPIES the source file's bytes into `.knowledge-graph/attachments/<sha256>.<ext>` (content-addressed → natural dedup; adding the same image twice = one file). This directory is git-committed (NOT gitignored), so it is simultaneously the working store and the synced store — the team gets the evidence via git, and the original source file can be deleted. Claude views an image by calling `Read` on the returned `rel_path`.
- **`Attachment` node table** — a separate node table (KuzuDB) / SCHEMAFULL table (SurrealDB), mirroring `SessionState`: **no embedding, no vector index**, cheap in-place `SET`. It is a pure **bytes index** (`sha256` PK, `filename`, `mime`, `size_bytes`, timestamps) used only for dedup + ref-count GC. It holds NO chunk linkage.
- **Linkage lives on the chunk, not the attachment** — the relationship + caption are stored as `attachment_refs: string[]` on the `Chunk`, each element `"<sha256>|<caption>"` (synced through the existing chunk sync file, exactly like kg beads' `blocked_by`). This is deliberate: (a) sha256 is stable while `chunk.id` is re-minted per machine on import; (b) two machines attaching the same image to two different chunks touch two different chunk sync files → no merge conflict; (c) same-chunk edits set-union `attachment_refs` on import (never last-writer-wins); (d) deleting a chunk drops its `attachment_refs`, so linkage never dangles — only orphaned bytes need GC. There is NO Chunk→Attachment graph edge (graph edges are Chunk→Chunk only and would not sync).
- **Sync path** — bytes are already git-committed; only per-sha bytes-metadata JSON (`sync/attachments/<sha256>.json`, no caption/linkage) is exported. `checkForNewerSyncFiles` also stats `sync/attachments/` so an attachment-only pull triggers import. `importAttachments` rebuilds rows and does delete-by-absence (a row whose sync JSON is gone → row + bytes removed). Orphaned bytes are GC'd by ref-count on chunk delete, import-delete, and `attachment_gc`.
- **Query** — "images of chunk X" = read `X.attachment_refs`; `attachment_list` and `issue_show` parse them and join the `Attachment` row for filename/size.

## Configuration (`config.ts`)

File: `~/.knowledge-graph/knowledge.json` (created by `knowledge-graph setup`)

**Resolution priority** (highest wins): CLI flags → env vars → `knowledge.json` → hard defaults.

### Defaults

| Setting | Default | Env Override |
|---|---|---|
| Storage backend | `kuzu` | `KNOWLEDGE_STORAGE_BACKEND` |
| DB path | `~/.knowledge-graph/data/knowledge` | `KNOWLEDGE_DB_PATH` |
| Ollama URL | `http://localhost:11434` | `OLLAMA_URL` (read by `loadConfig` itself since knowle-p4knd8w, so a daemon started by a test sees it; a refused connection reaches the client as `ollama_failed`) |
| Ollama model | `bge-m3` | `OLLAMA_MODEL` |
| Embedding cache size | `10,000` entries | — |
| Auto-link similarity threshold | `0.82` | — |
| Auto-link top-K | `5` | — |
| Dedup similarity threshold | `0.88` | — |

### Learning Configuration

| Setting | Default | Purpose |
|---|---|---|
| `autoPromoteConfidence` | 0.85 | Min confidence for auto-promotion |
| `autoPromoteValidations` | 3 | Min validations for auto-promotion |
| `confirmationBoost` | 0.25 | Base boost per confirmation (diminishing) |
| `confidenceSearchWeight` | 0.1 | Weight of confidence in search scoring |
| `hypothesisInitialConfidence` | 0.3 | Starting confidence for insights/questions |
| `decayRates.default` | 0.95 | Monthly decay rate (default) |
| `decayRates.fact` | 1.0 | No decay for facts |
| `decayRates.rule` | 1.0 | No decay for rules |
| `decayRates.insight` | 0.95 | 5% monthly decay |
| `decayRates.question` | 0.90 | 10% monthly decay |
| `decayRates.workflow` | 0.98 | 2% monthly decay |
| `decayRates.decision` | 1.0 | No decay for decisions |

### Project Configuration (`.knowledge-graph/config.json`)

| Setting | Default | Purpose |
|---|---|---|
| `daemon.port_range_start` | 0 (auto) | Starting port for daemon (0 = OS auto-assign) |
| `daemon.idle_timeout_ms` | 300000 (5 min) | Auto-shutdown when no clients are connected and no call has ended or is running for this long (the countdown restarts at the end of every `/rpc` call) |

## All System Constraints (Quick Reference)

| Constraint | Value | Source |
|---|---|---|
| Doubt line / stored evidence / refuted confidence | 80 characters / 200 characters / 0.05 | `src/verdicts.ts`, `src/tools/validate.ts` |
| Max content | 1–5000 chars (Zod hard limit in `client.ts`); per-category size warnings in `store.ts` | `client.ts` / `store.ts` |
| Max summary | 200 chars | `client.ts` zod |
| Keywords per chunk | 1–15, each 2+ chars | `client.ts` zod |
| Domain max length | 50 chars (no min — empty string passes) | `client.ts` zod |
| Embedding dimensions | 1024, fixed | `types.ts` |
| `near` notes / similarity floor | 3 / 0.5 (hardcoded) | `store.ts` |
| Dedup threshold | 0.88 | `config.ts` |
| Auto-link threshold | 0.82 | `config.ts` |
| Auto-link max per chunk | 5 | `config.ts` |
| issue_create backward-scan floor | 0.5 | `tools/issue.ts` (`BACKSCAN_FLOOR`) |
| issue_create backward-scan per-band cap | 20 | `tools/issue.ts` (`BACKSCAN_LIMIT`) |
| Suggested relation threshold | 0.50 | `linker.ts` |
| Vector search candidates | 50 | `retriever.ts` |
| Graph expansion sources | top 3 hits | `retriever.ts` |
| Graph traversal depth | 1 hop | `retriever.ts` |
| Score: vector weight | 0.55 | `retriever.ts` |
| Score: keyword weight | 0.2 | `retriever.ts` |
| Score: graph weight | 0.2 (in vector results), 0.15 (graph-only) | `retriever.ts` |
| Score: confidence weight | 0.1 | `config.ts` |
| Keyword exact match boost | +0.3 | `retriever.ts` |
| Keyword partial match boost | +0.1 | `retriever.ts` |
| Keyword score cap | 1.0 | `retriever.ts` |
| Term min length (extraction) | 3 chars | `retriever.ts` |
| Keyword-only fallback terms | first 5 | `retriever.ts` |
| Embedding cache | 10,000 LRU | `config.ts` |
| List default limit | 50 | `daemon.ts` |
| Query default limit | 25 (override via `filters.limit`) | `retriever.ts` |
| Query answer for a session | 49,000 characters; a bead's text 700 | `client.ts` |

| Chunk→Chunk relation types | 12 | `types.ts` |
| Confirmation boost | 0.25 (diminishing) | `config.ts` |
| Auto-promote threshold | conf ≥ 0.85, validations ≥ 3 | `config.ts` |
| Refute | one call with `reality` or `owner` | `validate.ts` |
| Hypothesis initial confidence | 0.3 | `config.ts` |
| Daemon idle timeout | 300s (5 min) | `project.ts` default; restarts at the end of each `/rpc` call, waits for calls in flight (`daemon.ts`) |
| Daemon startup timeout | 15s, not counting the time the repair mark is there | `daemon-manager.ts` |
| Deferred-import retry (R8) | 30 s (`DEFERRED_RETRY_MS`); Ollama probe 5 s (`OLLAMA_PROBE_TIMEOUT_MS`) | `sync/import.ts` |
| MCP tools exposed | 48 | `client.ts` |
| Goal size | no hard cap (only `goal` required/non-empty; keep short — re-injected at start, before edits and periodically) | `goal-store.ts` |
| Chunk categories | 7 (`fact` `rule` `insight` `question` `workflow` `decision` `issue`) | `types.ts` |
| Issue tools (kg beads) | 9 (`issue_create` `issue_update` `issue_close` `issue_list` `issue_ready` `issue_show` `issue_link` `issue_orphans` `issue_stale`); `issue_create` takes `source`; `issue_show` also returns `source`; `issue_show` / `issue_list` no longer return `approval`, and the daemon method `issue_approve` is gone (KG decision 07a5a90c) | `tools/issue.ts` |
| Max issue description | 30,000 chars (`ISSUE_DESCRIPTION_MAX`; checked in the MCP schema and in the `issue_create` and `issue_update` handlers, one refusal line `description is <n> characters, over the limit of 30,000 \| fix: shorten the Epic`; sync import and rebuild load any stored bead whole; `kg change bead write` is the command that writes an Epic file) | `issue-cap.ts`, re-exported by `client.ts` |
| `MAX_EMBED_CHARS` | 5,000: only the first 5,000 characters of a text are embedded | `engine/embedder.ts` |
| `issue_approval` chunk column | JSON `{by, at, content_sha256}`, `''` when none; synced in the chunk sync file, imported by the metadata-only path; legacy: never written (KG decision 07a5a90c: no approval command), kept so old values still sync | `types.ts`, `storage/*`, `sync/*` |
| Session-state artifact types | 4 (`active_context` `task` `event` `plan`) | `types.ts` |
| Task statuses | 5 (pending/in_progress/blocked/done/deferred) | `client.ts` zod |
| State compaction keep-recent | 50 events/session | `daemon.ts` |
| Orphan age cutoff | 7 days (default) | `state-prune.ts` / `state-checkpoint.ts` |
| Checkpoint recent-decisions limit | 10 | `state-checkpoint.ts` |

## Git process cost

Every git question is a process start (20-30 ms) and on macOS `/usr/bin/git` is the Xcode shim, which costs about 35 ms more per call. `src/git-bin.ts` returns the real binary behind the shim (no process start, once per process; a fake or Homebrew git first on PATH is kept; `KG_GIT` overrides). `src/git-cache.ts` gives each command run (lint, gate, export, evidence capture, evidence sync) a cache of read-only answers, so the same cwd + arguments start one process; status, ls-files, check-ignore and writers are never cached and nothing is shared between runs. Test: `scripts/git-binary-test.ts`.

## Board (`kg board`)

`kg board` is read only and needs no daemon: `src/board/reader.ts` reads the machine's project list and each project's sync files, packets and review records straight from disk, and `src/board/server.ts` serves one page and `/api/board` on `127.0.0.1`. Its writes are the owner's answer to an approval (`POST /api/answer`, guarded by a per-start token and the board's own origin; `src/board/server.ts` calls `answerApproval` and so changes only that approval record) and the port it keeps for the next start in `~/.knowledge-graph/board.json` (`src/board/port-file.ts`, a temp file renamed over it; nothing is written into a project); it never otherwise writes to a project, never calls the daemon, `activeTemplateSet` (its `git status` can rewrite `.git/index`) or the registry helpers that write. Its only git calls are `config --get remote.<pr.remote>.url`, one `cat-file --batch-check` that resolves every name of the project at once (each open change's commit, the hand-over head else the branch; `refs/remotes/<pr.remote>/<target>` and `refs/heads/<target>` of each target; the branch tip of each change with a ready hand-over; names on standard input, an unknown name is an answer line) and one `rev-list <commits> --not <target ids>` per target (a commit it does not list is in the remote copy or the local target: merged; no network call), so the number of calls does not grow with the open changes (a project with no open change makes the first call only); for the merge times one more `rev-list --parents --timestamp --max-count=5000 <target ids>` per target with a merged bead, read in the reader (a commit on the tip's chain of first parents is a `last commit`; else the oldest merge of that chain whose other parent reaches it through first parents is its `merged` time; any other shape is unknown); then, for each open change with a ready hand-over that is not merged, the branch tip from that batch (a tip equal to the recorded head of a ready export: no more) and else the push gate's diff hash through `diffHashAsync` (`rev-parse --verify`, `merge-base`, `diff`; a change whose hash differs from `handed_over.ready.diff_hash` is no longer Change open; unknown when the change is in another repository, the branch is missing or a call fails), with `-c gc.auto=0` and `GIT_OPTIONAL_LOCKS=0`, inside a 2000 ms budget per project (a budget that runs out in the freshness checks keeps the merge state and adds the fault line `Change open not checked`), which starts when the project gets its place in a pool of 2 (`BOARD_GIT_PARALLEL`: many git processes started together cost more per start, and 12 of 14 projects timed out when all started at once); a project over budget shows a fault line and no merge state. The existing dashboard (`src/dashboard/`) is unrelated: it needs the daemon and shows one project's pipeline events.

To judge the owner's answer the board reads each project's approval records and settings once more per answer (the owner's answer per point, `judgeApproval` in `src/approvals/check.ts`, the gate's rule). Media are looked up only while a panel is open: `/api/media` lists a bead's attachments and counted captures (`src/board/media.ts`) and `/media` streams one file whose name is in the listing of the attachment folder or of a packet's `evidence/` folder and whose real path stays inside it, with `Cross-Origin-Resource-Policy: same-origin`, `X-Frame-Options: SAMEORIGIN`, `nosniff` and a fixed type table without script-bearing types.

## Module boundaries (architecture gate 2)

Code that changes how modules depend on each other fails until the architecture docs say so too. `src/pr/boundaries.ts` holds the check; it is independent of any project: the KG parses no language and builds no graph.

- **Graph.** The project supplies its import graph as JSON and names it in the shared setting `modules.import_graph` = `{"path": "<project-relative file>", "command": "<text>"}` (a locked key: only `.knowledge-graph/settings.json` decides). Form: `{"version": 1, "include": ["<glob>", ...], "files": {"<path>": {"sha256": "<64 hex of the file's bytes>", "imports": ["<path>", ...]}}}`. The KG never runs the command: a missing, unreadable or stale graph (a listed file changed or gone, or an `include` file not listed) is fault D3 that names the command. This repository writes it with `scripts/import-graph.ts` (`npm run arch:graph`, TypeScript `preProcessFile`, output gitignored).
- **Dependency list.** Each module's `contract.yaml` lists `depends_on: - {to: M07, transport: import|rpc|cli|file}`; only `import` lines are checked against the graph. A bad line is D6.
- **Rules D1 to D7.** D1 an import with no `import` line (`A imports B`), D2 an `import` line with no import in the code, D3 graph missing, unreadable or stale, D4 a baseline line that no longer occurs, D5 a baseline line added since the starting point, D6 a bad `depends_on` line, D7 a bad baseline file or line. Each docs folder is judged on its own; an import that touches a file with no module is skipped (gate 1 reports it) and counted in an info line.
- **Baseline.** `<docs folder>-boundaries-baseline.json` (beside the folder: the architect-docs checker rejects other files inside it), `{"version": 1, "accepted": [` one `{"rule": "D1"|"D2", "from", "to", "reason"}` per line `]}`, sorted. A listed D1 or D2 is accepted; the file is a two-way ratchet (`--write-baseline` once at adoption, `--shrink-baseline` to drop D4 lines; D5 fails a line added against the starting point, except when that point has no file).
- **Where it runs.** `kg change modules --check [--base REF]` (all modules) and `kg change lint --complete` (D1, D2, D4, D5 for the modules the change touches; D3, D6, D7 always; one info line "boundaries check off" when the shared settings name no graph). CI runs `npm run arch:check -- --base origin/<base>`.

