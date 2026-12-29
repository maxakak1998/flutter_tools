# Layer 4: Storage

**Files**: `src/storage/interface.ts`, `src/storage/kuzu.ts`, `src/storage/surreal.ts`

---

## Storage Abstraction

All storage access goes through the `IStorage` interface (`storage/interface.ts`). The `createStorage(backend, dbPath)` factory dynamically imports the selected backend. Tool handlers and engine components are backend-agnostic.

### Available Backends

| Backend | Package | Connection | Default? |
|---------|---------|------------|----------|
| KuzuDB | `kuzu` | File-based embedded | **Yes** |
| SurrealDB | `surrealdb` + `@surrealdb/node` | `surrealkv://` embedded | No (opt-in via `--storage surreal`) |

---

## KuzuDB (`storage/kuzu.ts`)

Embedded graph database with vector extension. No external server needed — database files live in the configured `DB_PATH` directory.

---

## Schema

### Chunk Node Table (21 columns)

15 columns in CREATE TABLE + 6 via ALTER TABLE migrations.

`issue_approval` (STRING DEFAULT '', change-flow spec 8.4) is a further column (legacy, KG decision 07a5a90c: never written, kept so old values still sync): JSON `{by, at, content_sha256}` or `''`. KuzuDB adds it in the CREATE TABLE and an `ALTER TABLE Chunk ADD issue_approval STRING DEFAULT ''` migration; SurrealDB defines it with `DEFINE FIELD IF NOT EXISTS`. It is carried by `createChunk`, the `SET` clauses of `updateChunk`, the delete-and-recreate re-insert of a re-embed, both vector projections and the row mappers (like `attachment_refs`).

`bead_links` (STRING[], links L2) is one more column handled the same way: elements `"<other ref>|<relation>|<by>|<at>|<note>"` on bead chunks. KuzuDB adds it in the CREATE TABLE and an `ALTER TABLE Chunk ADD bead_links STRING[]` migration; SurrealDB defines `bead_links` (array, default `[]`) and `bead_links.*` (string). In the sync file it is merged latest-wins per other ref on import (`mergeBeadLinks`), not set-unioned; an import whose merge differs from a chunk's sync file rewrites that file before the manifest's `last_import_at` is stamped (`ImportResult.reexported_chunks`).

`verdicts` (STRING[], knowle-d129tsb) holds `"<kind>|<action>|<by>|<at>|<mark>|<evidence>"`, one element per (kind, action); added like `bead_links`, synced, and merged per (kind, action) on import (`mergeVerdicts` in `src/verdicts.ts`).

`sync_extra` (STRING DEFAULT '', team readiness 2, R9) is the last column, handled like `bead_links`: JSON of the sync-file fields this build does not know (`x_future` and the like), kept on import and written back byte-equal on export so an older kg never drops a newer kg's field. KuzuDB adds it in the CREATE TABLE and an `ALTER TABLE Chunk ADD sync_extra STRING DEFAULT ''` migration; SurrealDB defines it with `DEFINE FIELD IF NOT EXISTS`. `IStorage.dbPath` is public: the sync base map lives beside the database (`<dbPath>.synced.json`).

| Column | Type | Description | Source |
|--------|------|-------------|--------|
| `id` | STRING (PK) | UUID | CREATE |
| `content` | STRING | Full knowledge text (Zod hard limit 5000 chars; per-category size warnings in `store.ts`) | CREATE |
| `summary` | STRING | 1-sentence description (max 200 chars) | CREATE |
| `embedding` | DOUBLE[1024] | bge-m3 vector embedding (a step bead, tag `pr-step`, holds a placeholder unit vector from the SHA-256 chain of its ref instead: no model call, near-zero cosine to real vectors, never relinked) | CREATE |
| `source` | STRING | Origin file path or identifier | CREATE |
| `category` | STRING | fact, rule, insight, question, workflow, decision | CREATE |
| `domain` | STRING | Topic area (e.g., "dependency-injection") | CREATE |
| `importance` | STRING | critical, high, medium, low | CREATE |
| `layer` | STRING | core-knowledge, learning, procedural, or custom (DEFAULT 'core-knowledge') | CREATE |
| `keywords` | STRING[] | Search terms | CREATE |
| `entities` | STRING[] | Named things (class names, tools) | CREATE |
| `tags` | STRING[] | Free-form tags | CREATE |
| `created_at` | STRING | ISO 8601 timestamp | CREATE |
| `updated_at` | STRING | ISO 8601 timestamp | CREATE |
| `version` | INT64 | Version counter (starts at 1) | CREATE |
| `confidence` | DOUBLE | Trust score 0.0–1.0 (DEFAULT 0.5) | ALTER |
| `validation_count` | INT64 | Times confirmed (DEFAULT 0) | ALTER |
| `refutation_count` | INT64 | Times refuted (DEFAULT 0) | ALTER |
| `last_validated_at` | STRING | ISO timestamp of last validation (DEFAULT '') | ALTER |
| `lifecycle` | STRING | hypothesis, validated, promoted, canonical, refuted, active (DEFAULT 'active') | ALTER |
| `access_count` | INT64 | Times retrieved via query (DEFAULT 0) | ALTER |

### One id per new chunk

A new chunk has one id: `id === sync_id` (one `randomUUID()` in `handleStore`, `handleDecisionRecord`, `handleLifeStore`, step beads and the entity chunks), so the id a tool prints is the name of its sync file `chunks/<id>.json` on every machine. `importAll` creates a chunk under the file's `sync_id` (an archive too: archives are found by the `archived` tag, never by the `archive-` start). The archive chunk of `knowledge_evolve` keeps `archive-<8 hex>` and its own `sync_id`. Chunks made before this change keep their two ids; a chunk whose `sync_id` is already local is updated in place and keeps its local id. No sync format change.

### Content Size Warning Targets

The `store` handler emits warnings when content exceeds category-specific size targets. These are advisory only -- the Zod hard limit of 5000 chars (in `client.ts`) is the enforced maximum.

| Category | Warning Target |
|----------|---------------|
| `fact` | 500 chars |
| `rule` | 800 chars |
| `insight` | 600 chars |
| `question` | 400 chars |
| `workflow` | 800 chars |
| `decision` | 1500 chars (the p90 of the project's decisions; was 800, which warned on 69% of them) |

### 15 Relationship Tables (Chunk → Chunk)

| Table | Properties | Semantics |
|-------|-----------|-----------|
| `RELATES_TO` | `auto_created STRING` | General semantic relationship |
| `DEPENDS_ON` | `auto_created STRING` (via migration) | Source requires target |
| `CONTRADICTS` | `auto_created STRING` (via migration) | Source conflicts with target |
| `SUPERSEDES` | `reason STRING` | Source is newer version of target |
| `TRIGGERS` | `description STRING, auto_created STRING` | Source triggers target |
| `REQUIRES` | `description STRING, auto_created STRING` | Source requires target |
| `PRODUCES` | `description STRING, auto_created STRING` | Source produces target |
| `IS_PART_OF` | `description STRING, auto_created STRING` | Source is part of target |
| `CONSTRAINS` | `description STRING, auto_created STRING` | Source constrains target |
| `PRECEDES` | `description STRING, auto_created STRING` | Source precedes target |
| `TRANSITIONS_TO` | `description STRING, auto_created STRING` | Source transitions to target |
| `GOVERNED_BY` | `description STRING, auto_created STRING` | Source is governed by target |

### SessionState Node Table (15 columns)

A separate node table for **volatile working memory** (session context, plans, tasks, compaction events). It holds NO embedding and has NO vector index — updates use cheap in-place `SET` (KuzuDB) / direct `UPDATE` (SurrealDB) instead of the delete+recreate workaround `Chunk` needs. It is local-only and is never included in the sync/export path.

| Column | Type | Description |
|--------|------|-------------|
| `id` | STRING (PK) | UUID |
| `session_id` | STRING (DEFAULT '') | Owner key. `active_context` rows: the ACTOR (root, a pane teammate's own id, or `<root>/<agent_id>`, F3); tasks/plans/events: the root session |
| `root_id` | STRING (DEFAULT '') | F3: the root session that owns the row (readers use `root_id \|\| session_id`). Added by a guarded `ALTER TABLE ... ADD` (Kuzu) / `DEFINE FIELD IF NOT EXISTS` (Surreal), so older databases migrate on open; local, never synced |
| `project_id` | STRING (DEFAULT '') | Owning project |
| `artifact_type` | STRING | `active_context`, `task`, `event`, or `plan` |
| `status` | STRING (DEFAULT '') | Artifact-specific status (e.g. task: pending/in_progress/blocked/done/deferred; plan: active/superseded) |
| `title` | STRING (DEFAULT '') | Focus statement / task title / plan title |
| `body` | STRING (DEFAULT '') | Free text or JSON payload (e.g. `{next_step, note}`) |
| `refs` | STRING[] | File paths / chunk ids / `blocked_by:<taskId>` refs |
| `version` | INT64 (DEFAULT 1) | Version counter (plans immutable-versioned; tasks CAS via `expected_version`) |
| `pinned` | BOOLEAN (DEFAULT false) | Exempt from compaction |
| `active` | BOOLEAN (DEFAULT true) | Soft-evict flag (anti-orphaning) |
| `created_at` | STRING | ISO 8601 timestamp |
| `updated_at` | STRING | ISO 8601 timestamp |
| `last_touched_at` | STRING (DEFAULT '') | For anti-orphaning age checks |

KuzuDB: `CREATE NODE TABLE SessionState (...)`. SurrealDB: SCHEMAFULL `session_state` table defined via `DEFINE TABLE/FIELD ... IF NOT EXISTS`. CRUD: `createSessionState`, `getSessionState`, `updateSessionState` (in-place SET), `listSessionState` (filtered by session/project/artifact_type/status/active), `deleteSessionState`.

---

## Graph Schema Diagram

```
                    ┌──────────────────────────────────────────────┐
                    │                                              │
          RELATES_TO│   DEPENDS_ON   CONTRADICTS   SUPERSEDES     │
        (auto_created)  TRIGGERS     REQUIRES      (reason)       │
                    │   PRODUCES     IS_PART_OF    CONSTRAINS     │
                    │   PRECEDES     TRANSITIONS_TO GOVERNED_BY   │
                    │                                              │
                 ┌──┴──┐                                    ┌──┴──┐
                 │Chunk│────────────────────────────────────│Chunk│
                 └─────┘                                    └─────┘
```

### Query Examples

**"What knowledge relates to this chunk?"**
```cypher
MATCH (c:Chunk {id: $id})-[:RELATES_TO|DEPENDS_ON*1..2]-(related:Chunk)
RETURN DISTINCT related.id, related.summary, related.domain
```

Note: Simplified example — the actual `getRelatedChunks()` implementation traverses all 15 relation types (see full query at line 147).

---

## Search by Meaning

The KuzuDB store compares the question with every stored vector: `1 - array_cosine_similarity(embedding, $vector)`, ordered by this distance and then by id, the first `k`. One private method, `nearest`, serves `vectorSearch` and `vectorSearchUnfiltered`. It is one statement, so it sees one state of the database: `updateChunk` replaces a note in a transaction that runs alone, and a search comes before or after it. The statement takes ids and distances first and reads the other columns only for the `k` notes found (reading them for all notes doubles the time). A note without a vector is left out. The time grows with the number of notes: 26 ms for 5,928 notes on an Apple M4.

kg does not ask Kuzu's vector index (test: `scripts/vector-scan-test.ts`). Kuzu 0.11.3 does nothing in the index when a note is deleted and starts each search at the first note the index ever got. `updateChunk` with a new vector deletes a note and creates it again, so once the first note and the notes linked to it are gone, `QUERY_VECTOR_INDEX` returns no row, a new note gets no link, and it stays so.

### The Unused Index of an Old Database

A database made by an older kg holds the index `chunk_embedding_idx`; a new database has none. kg does not take it out: `DROP_VECTOR_INDEX` leaves the index object in the node table, a new `CREATE_VECTOR_INDEX` on that column is then refused, and after the next open the next new note ends the process with a segmentation fault. So the index stays in the file, unused, and the engine still adds new notes to it. While it is there, the engine refuses `SET` on the vector column, so a changed vector is stored this way:

1. Save all existing relationships via `saveChunkRelations()`
2. `DETACH DELETE` the old node
3. `CREATE` a new node with merged data
4. Restore all saved relationships via `restoreChunkRelations()`

All relationships (both auto-created and manual) are preserved across this cycle. The `evolve` handler then runs `relinkChunk()` to refresh auto-created links with the new embedding. The four steps run in one transaction, alone like a save: an error or a killed process leaves the note with its old text, vector and links, other statements wait for the end, and a save that comes due starts after it. When the `ROLLBACK` itself throws, the store closes the database and opens it again.

---

## Saves, the repair and the swap mark

Writes go into the log `<db>.wal`; a save (`CHECKPOINT`) moves them into the database file. In KuzuDB 0.11.3 a `CHECKPOINT` that throws (buffer pool full) leaves the open `Database` object with an emptied column, and the next save, or the one the engine makes in `close()`, writes that column to the file. So:

- **Only kg saves.** `openDatabase` (`storage/compact.ts`) is the one way the store and the rebuild open a database; before any other statement it sets `force_checkpoint_on_close=false` and `auto_checkpoint=false`. The store saves every 100 changes and in `close()`. A log that is not empty at `initialize()` makes the first change start a save, so a save that failed in `close()` is repaired in the next run.
- **A save runs alone.** New statements wait, running ones end first. When they have not ended after 10 s the save is left out. The count of changes starts from zero when a save begins.
- **After a failed save** the store closes the database (nothing more is asked of that object), rebuilds the file and opens it again; the waiting statements then go on. When the rebuild refuses, the old file and its log are opened again. When that open throws, each waiting statement gets the reason and the next statement tries again.
- **The rebuild** (also `kg compact`) makes no save on the old file: it reads the file with its log, exports, imports into `<db>.compact-new` with one thread (each import thread holds buffers of its own), saves the new file, and then compares every table: row count and the content of all rows and columns. A row of a link table is a link whose two notes exist: Kuzu's `MATCH ()-[r:T]->() RETURN count(*)` also counts links of deleted notes (after a `DETACH DELETE` read back from the log), so it is not used.
- **The swap.** New file closed, without a log and flushed; backup links `<db>.before-compact` and `<db>.before-compact.wal`; the mark `<db>.swap`, flushed; then `finishSwap`: old log and `<db>.shadow` removed, the new file renamed onto `<db>`, the mark removed, the folder flushed after each. Before the mark the old file with its log counts and a failed attempt is removed; from the mark on the new file counts. Each open runs `finishSwap` first, and opens nothing when it cannot finish.

**One process at a time.** The engine's lock on the file is free while the store has the database closed for a repair. So the store writes the repair mark `<db>.repair` (process number and that process's start time from `ps` in UTC and the C locale; written under another name and renamed) while it still has the file open, and removes it when the open after the repair has ended. `checkRepairMark` (`storage/compact.ts`) is asked before a database is opened, a swap finished or leftovers removed, and once more after an open: with another living process's mark it throws `the database is being repaired by another kg process (<number>); call again when it ends (mark: <path>)` and changes nothing. A mark of a dead process, of this process, or whose number now has another start time is removed; one that can not be read does not count; when the start time can not be asked, a living number counts. When the mark can not be written there is no rebuild: the old file and its log are opened again. `kg compact` and `kg reset-db` ask first. No `catch` of the store hides this line or the one of a failed open.

**Log lines.** The lines for a failed save, a rebuild, a refused rebuild, an empty text that is not written and a daemon that cannot start are written at the level `error` (`logError`), so each value of `logging.level` keeps them in `daemon.log`, which the daemon opens before the database.

**Limits and a finished swap.** A command typed by a person and the start of the daemon keep their time limits, but no time passes while a repair mark that counts (its process is alive, same start time) is there (`repairAwareTimeout`) (the calls of `src/pr/` and `src/links/cli.ts` through `daemonLimit`); a process that a hook starts (`kg prime`, the commit check and the others) says `keepPlainLimits` at its start and keeps plain limits. When a step behind the swap mark fails, the open that follows finishes the swap and the line of the rebuild gives the reason; `kg compact` finishes it itself (`finishPending`), or says that the next open does.

Daemon log lines: `KuzuStorage: checkpoint failed: <reason>`, `KuzuStorage: database rebuilt after a failed checkpoint: <a> MB -> <b> MB`, `KuzuStorage: database not rebuilt: <reason>`.

---

## CRUD Operations

**createChunk**: Accepts the normal chunk payload plus optional `created_at` and `updated_at` overrides. If omitted, timestamps are auto-generated. This lets Kuzu's delete-and-recreate evolve path preserve the original `created_at`. Parameterized `CREATE` with `cast($embedding, 'DOUBLE[1024]')` for the vector column.

**getChunk**: `MATCH (c:Chunk) WHERE c.id = $id RETURN c.*`

**updateChunk**: If embedding changes → delete + re-create. Otherwise → `MATCH ... SET` for changed fields only.

**deleteChunk**: `MATCH (c:Chunk) WHERE c.id = $id DETACH DELETE c` — removes node and all relationships.

**listChunks**: Dynamic WHERE clause built from filters. Parameterized query with LIMIT. Note: although `listChunks()` supports `min_confidence` in its WHERE clause (filtering on raw confidence), the `list` tool handler (`list.ts`) strips `min_confidence` from filters before calling storage, then applies it post-query against effective (decayed) confidence instead.

**vectorSearchUnfiltered**: Used for semantic deduplication. Raw vector search with no metadata filters — returns top-K nearest chunks by cosine distance.

---

## Search Operations

**vectorSearch**: the `k` notes closest to the question ([Search by Meaning](#search-by-meaning)), then the filters on those `k` (domain/category/importance/layer/tags/min_confidence/lifecycle/since). Returns chunks sorted by cosine distance, nearest first and then by id (as `vectorSearchUnfiltered`); first-hit callers such as the dedup check depend on the order. The embedding column is not selected in vectorSearch results (for performance). Returned chunks have an empty embedding array (`flatRowToChunk` defaults to `[]`).

**getRelatedChunks**: Variable-length path traversal across all 12 Chunk→Chunk relationship types. Configurable depth (function signature default 2, but the retriever always calls with depth 1).

```cypher
MATCH (c:Chunk {id: $id})-[r:RELATES_TO|DEPENDS_ON|CONTRADICTS|SUPERSEDES|TRIGGERS|REQUIRES|PRODUCES|IS_PART_OF|CONSTRAINS|PRECEDES|TRANSITIONS_TO|GOVERNED_BY*1..N]-(related:Chunk)
RETURN DISTINCT related.*
```

**getSupersessionEdges(ids)**: the `SUPERSEDES` edges (newer -> older, with the older chunk's tags) that have an endpoint in `ids`; Kuzu `MATCH (a:Chunk)-[:SUPERSEDES]->(b:Chunk) WHERE a.id IN $ids OR b.id IN $ids`, SurrealDB a `SELECT in, out FROM supersedes` over the same ids. The retriever hides the older end and `issue_show` marks it.

**findChunksByDomain**: `WHERE c.domain = $domain`. Exact match only. Used by the linker for suggested relation matching.

Note: Hierarchical domain matching (`domain STARTS WITH $domainPrefix`) is available in `listChunks()` and `vectorSearch()` post-filters, but NOT in `findChunksByDomain()`.

**findChunksByKeyword**: Lowercases the search keyword, then runs `WHERE c.content CONTAINS $keyword OR c.summary CONTAINS $keyword`. Note: KuzuDB `CONTAINS` is case-sensitive, and content/summary are stored as-is (not lowered). The lowercased query will only match lowercase occurrences in stored text — mixed-case content (e.g., "GetIt") will NOT match a lowercased query (e.g., "getit").

---

## Semantic Deduplication

Before a store (not of a decision or a bead), the embedding is computed and `vectorSearchUnfiltered(embedding, 50)` is run. If the closest note (no coding lesson, entity entry or archive) is not replaced and has cosine similarity >= the configured threshold (default 0.88), the store returns the existing chunk ID along with `duplicate_of`, `similarity`, and `existing_summary` fields. This catches reformatted, paraphrased, or slightly edited content that SHA256 hashing would miss.

---

## Row Mapping

Two helpers handle KuzuDB row format differences:

- **rowToChunk**: Maps `c.*` or `related.*` prefixed columns (from MATCH queries)
- **flatRowToChunk**: Maps unprefixed column aliases (from the search by meaning)

---

## Idempotent Schema Creation

The `run()` helper catches "already exists" errors silently. This makes `initialize()` safe to call on an existing database — it won't fail on pre-existing tables.

---

## Relation Table Mappings

`RELATION_TABLE_MAP` in `src/types.ts` converts relation strings to KuzuDB table names (15 Chunk → Chunk relations):

| Key | Table |
|-----|-------|
| `relates_to` | `RELATES_TO` |
| `depends_on` | `DEPENDS_ON` |
| `contradicts` | `CONTRADICTS` |
| `supersedes` | `SUPERSEDES` |
| `triggers` | `TRIGGERS` |
| `requires` | `REQUIRES` |
| `produces` | `PRODUCES` |
| `is_part_of` | `IS_PART_OF` |
| `constrains` | `CONSTRAINS` |
| `precedes` | `PRECEDES` |
| `transitions_to` | `TRANSITIONS_TO` |
| `governed_by` | `GOVERNED_BY` |

---

## Type System Reference

### Stored Types

| Interface | Purpose |
|-----------|---------|
| `StoredChunk` | Full chunk as stored in the database (fields including embedding, version, learning fields) |

### Enums (Type Aliases)

| Type | Values |
|------|--------|
| `ChunkCategory` | fact, rule, insight, question, workflow, decision |
| `SessionArtifactType` | active_context, task, event, plan |
| `Importance` | critical, high, medium, low |
| `KnowledgeRelation` | 15 relation types (see RELATION_TABLE_MAP above) |

### Constants

| Constant | Value | File | Purpose |
|----------|-------|------|---------|
| `EMBEDDING_DIMENSIONS` | 1024 | `types.ts` | bge-m3 output dimensions (used in KuzuDB `DOUBLE[N]` columns) |

Changing `EMBEDDING_DIMENSIONS` requires a database migration (re-create tables with new column type).

### log() Function

```typescript
export function log(...args: unknown[]): void {
  console.error('[knowledge-graph]', ...args);
}
```

Uses `console.error` because `console.log` writes to stdout and would corrupt the JSON-RPC stdio transport.

---

## Error Handling (KuzuDB)

- "Already exists" errors: silently ignored (idempotent schema creation)
- Connection not initialized: throws immediately
- Prepare failure: throws with KuzuDB error message

---

## SurrealDB (`storage/surreal.ts`)

Embedded graph+document database using `@surrealdb/node` native bindings. No external server needed — uses `surrealkv://` protocol for file-based storage.

### Connection

```typescript
const db = new Surreal({ engines: createNodeEngines() });
await db.connect(`surrealkv://${dbPath}`);
await db.use({ namespace: 'knowledge', database: 'graph' });
```

### Schema

SCHEMAFULL `chunk` table with all 24 fields. Array fields use typed sub-fields (e.g., `keywords.*` TYPE string). Embedding field is `array<float>` with HNSW vector index (1024 dims, COSINE distance).

A second SCHEMAFULL `session_state` table mirrors the KuzuDB SessionState table (15 fields, no embedding, no vector index) — see [SessionState Node Table](#sessionstate-node-table-15-columns). Defined idempotently via `DEFINE TABLE/FIELD ... IF NOT EXISTS`; updates use direct `UPDATE`.

### Key Differences from KuzuDB

| Aspect | KuzuDB | SurrealDB |
|--------|--------|-----------|
| `updateChunk` with embedding | Delete + recreate workaround | Direct `UPDATE` — no workaround needed |
| Record IDs | Plain strings | `RecordId` objects — `extractId()` strips table prefix |
| Relation tables | UPPERCASE (e.g., `RELATES_TO`) | lowercase (e.g., `relates_to`) |
| `REQUIRES` table | `REQUIRES` | `requires_rel` (reserved word) |
| Vector search | `array_cosine_similarity` over every note | `embedding <\|K, COSINE\|> $vec` KNN operator |
| Graph traversal | Variable-length Cypher path | Per-table outgoing+incoming queries with FETCH |
| Row mapping | `rowToChunk` + `flatRowToChunk` (prefixed columns) | Single `rowToChunk` (flat objects) |

### Relation Table Mapping

`SURREAL_REL_TABLE` maps UPPERCASE relation types to SurrealDB table names:

| Relation Type | SurrealDB Table |
|---------------|-----------------|
| `RELATES_TO` | `relates_to` |
| `DEPENDS_ON` | `depends_on` |
| `REQUIRES` | `requires_rel` |
| ... (12 more) | lowercase equivalent |

### Error Handling (SurrealDB)

- Schema uses `DEFINE ... IF NOT EXISTS` for idempotent creation
- `deleteAutoRelations` wrapped in try-catch (table may be empty)
- Empty query results return `[]` (never null)


---

## Reference moved from CLAUDE.md

### Graph Schema

**Node Tables**: `Chunk` (all durable knowledge — chunks with metadata + learning fields) and `SessionState` (volatile working memory, no embedding — see [Session-State Subsystem](../.claude/rules/sessions-goals.md#session-state-subsystem)). KuzuDB uses node tables; SurrealDB uses SCHEMAFULL tables with the same fields.

**Chunk Fields**: Each chunk has a `layer` field (`core-knowledge`, `learning`, `procedural`, or custom). Auto-inferred from category if not provided.

**Learning Fields** (per chunk):

| Field | Type | Default | Purpose |
|---|---|---|---|
| `confidence` | DOUBLE | 0.5 | Trust score 0.0–1.0 |
| `validation_count` | INT64 | 0 | Times confirmed |
| `refutation_count` | INT64 | 0 | Times refuted |
| `last_validated_at` | STRING | '' | ISO timestamp of last validation |
| `lifecycle` | STRING | 'active' | hypothesis/validated/promoted/canonical/refuted/active |
| `access_count` | INT64 | 0 | Times retrieved via query |

### Categories (6)

| Category | Meaning | Example | Size Target | Initial Lifecycle | Initial Confidence |
|---|---|---|---|---|---|
| `fact` | A verified domain truth or business statement | "Geo-blocked users can still see the app but cannot place bets — this is a legal requirement in AU" | 500 chars | `active` | 0.5 |
| `rule` | A business constraint or domain guideline | "Betslip odds must be re-validated within 3 seconds of submission because WebSocket odds can drift" | 800 chars | `active` | 0.5 |
| `insight` | A business pattern Claude inferred from code (needs user confirmation) | "It seems withdrawal limits are tiered by verification level — unverified: $500, basic: $5000, full: unlimited" | 600 chars | `hypothesis` | 0.3 |
| `question` | An open business question to ask the user | "Why does the product soft-delete flow skip the confirmation dialog for admin users?" | 400 chars | `hypothesis` | 0.3 |
| `workflow` | A business process or user journey with rationale | "User onboarding: signup → email verify → ID upload → manual review (24h SLA) → account activated" | 800 chars | `active` | 0.5 |
| `decision` | A durable architectural/design decision with rationale (via `decision_record`) | "Switched session state off the Chunk table into a separate SessionState table so volatile working memory never pollutes semantic search" | 800 chars | `active` | 0.5 |

**Why categories matter**: Layer auto-inference, content size warnings, predictable filtering. Categories do NOT affect search scoring, auto-linking, or deduplication. Note that `insight` and `question` start as hypotheses — Claude should interview the user to confirm before these can be promoted.

### Edges

Chunk→Chunk only (12 relation types, focused on domain/business relationships):

| Relation | Purpose | Example |
|---|---|---|
| `RELATES_TO` | General association (auto-linking) | "KYC policy relates to withdrawal limits" |
| `DEPENDS_ON` | A requires B to function | "Bet placement depends on odds validation" |
| `CONTRADICTS` | A conflicts with B | "Old refund policy contradicts new compliance rule" |
| `SUPERSEDES` | A replaces B (system-managed by evolve) | "Updated withdrawal rule supersedes legacy rule" |
| `TRIGGERS` | A causes B to happen | "Failed verification triggers account review" |
| `REQUIRES` | A needs B as prerequisite | "Withdrawal requires completed KYC" |
| `PRODUCES` | A creates/outputs B | "Signup flow produces user profile + wallet" |
| `IS_PART_OF` | A is a component of B | "Email verify is part of onboarding workflow" |
| `CONSTRAINS` | A limits/restricts B | "Geo-blocking constrains bet placement" |
| `PRECEDES` | A happens before B | "ID upload precedes manual review in KYC" |
| `TRANSITIONS_TO` | A changes state to B | "Pending bet transitions to settled after match" |
| `GOVERNED_BY` | A is controlled by B | "Withdrawal limits governed by compliance regulation" |

Properties: `RELATES_TO` has `auto_created`. `DEPENDS_ON`, `CONTRADICTS` have `auto_created`. `SUPERSEDES` has `reason`. All others have `description` + `auto_created`.

All 12 relations are available via `knowledge_link`. However, `suggested_relations` in metadata accepts only 11 — `supersedes` is excluded: it is made by `knowledge_evolve` (archiving old versions; never for beads, which it refuses), `decision_record` `supersedes_id`, or the guarded `knowledge_link`.

Relation mappings defined in `types.ts`: `RELATION_TABLE_MAP`.

### Storage Backends

Both backends implement the `IStorage` interface (`storage/interface.ts`). Backend selection: `--storage <kuzu|surreal>` or `KNOWLEDGE_STORAGE_BACKEND` env var or `storage.backend` in config.

#### KuzuDB (`storage/kuzu.ts`) — Default

- **Embedding dimensions**: fixed at 1024 (`EMBEDDING_DIMENSIONS` in `types.ts`). Cast as `DOUBLE[1024]` in all create operations. Changing requires full DB migration.
- **Search by meaning**: cosine distance to every note, no index ([Search by Meaning](#search-by-meaning)).
- **Changed vector**: an old database refuses `SET` on the column (it has the unused vector index), so `updateChunk()` works by saving relations → deleting node → re-creating with new embedding → restoring all relations.
- **Primary keys**: `Chunk.id` (STRING) — must be unique.
- **Chunk defaults**: `layer` defaults to `'core-knowledge'`, `version` starts at 1, timestamps auto-set.
- **Learning columns**: Added via ALTER TABLE migrations — `confidence`, `validation_count`, `refutation_count`, `last_validated_at`, `lifecycle`, `access_count`.
- **SessionState table**: separate node table for volatile working memory. **No embedding, no vector index** → `updateSessionState()` uses cheap in-place `SET` (no delete+recreate workaround). Not synced.

#### SurrealDB (`storage/surreal.ts`) — Opt-in

- **Embedded mode**: Uses `@surrealdb/node` with `surrealkv://` protocol. No external server needed.
- **Namespace/database**: `knowledge` / `graph`.
- **Schema**: SCHEMAFULL `chunk` table with all 24 fields. `embedding` field is `array<float>`.
- **Vector index**: HNSW with COSINE distance, 1024 dimensions (same as KuzuDB).
- **No vector-indexed column limitation**: `updateChunk()` uses direct `UPDATE` — no workaround needed.
- **Record IDs**: SurrealDB returns `RecordId` objects (`chunk:uuid`). `extractId()` helper strips the table prefix.
- **Reserved words**: `REQUIRES` is reserved in SurrealDB — mapped to `requires_rel` table internally.
- **Relation tables**: 15 TYPE RELATION tables (FROM chunk TO chunk), mapped via `SURREAL_REL_TABLE`.
- **Engine versions**: `@surrealdb/node` 3.2.0 with `@surrealdb/node-native` 4.x (a direct dependency, since 3.2.0 takes it as a peer) and `surrealdb` 2.2.2. With `@surrealdb/node` 3.0.1 a database that holds the HNSW index and any committed write never finishes `connect()` when opened again, so the backend could not restart.
- **KNN syntax**: `embedding <|k,COSINE|> $vec` with `vector::distance::knn()` for distance (the index form `<|k,ef|>` returns every row on 3.0.1).
- **SurrealDB 3.x syntax** (run on 3.0.1 and 3.2.0) the backend relies on (`scripts/surreal-storage-test.ts` runs every method): `type::record('chunk', $id)` (not `type::thing`); an absent optional field (`source`, `layer`) is NONE, never NULL (`$source ?? NONE` on create, `source = NONE` on update); `RELATE` takes each record in brackets: `RELATE (type::record('chunk', $fromId)) -> <table> -> (type::record('chunk', $toId))`; `getRelatedChunks` selects edges without renaming `in` or `out` before `FETCH`.
- **SessionState table**: SCHEMAFULL `session_state` table for volatile working memory — no embedding, no vector index, direct `UPDATE`. Defined with `DEFINE ... IF NOT EXISTS`. Not synced.
