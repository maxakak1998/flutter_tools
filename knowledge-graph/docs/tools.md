# MCP Tool Reference

31 tools exposed to Claude via JSON-RPC over stdio, in six groups: domain-knowledge, operational-learning, decision-record, session-state, goal, and session-dictionary. (The kg-beads issue tools and attachment tools are also exposed to Claude but documented in CLAUDE.md rather than here.) Bead changes of the change flow: `issue_create` takes `source` (a ticket address or "prompt"); `issue_create` and `issue_update` accept a description of up to 30,000 characters, checked by the daemon handlers as well as the MCP schema (a longer one is refused with `description is <n> characters, over the limit of 30,000 | fix: shorten the Epic`; an Epic file goes into its bead with `kg change bead write`, never a raw daemon call) (only the first 5,000 are embedded, `MAX_EMBED_CHARS`); `issue_show` also returns `source` and `description` (the text after the title and its blank line; the daemon's answer also has `content`, which is the title, a blank line and the description); `issue_create` and `issue_update` refuse a description that repeats the title (its first line equals the title, then a blank line or the end), with the one line `description repeats the title "<title>" | fix: pass issue_show's description field, without the title` (a status-only or priority-only update is never refused; a rename is checked against the new and the old title). There is no approval: `issue_show` / `issue_list` carry no `approval` and the daemon method `issue_approve` is gone (KG decision 07a5a90c).

**Chunk ids accept a unique prefix.** Every parameter that names a chunk (`id` on evolve/delete/validate/promote/life_feedback, `source_id`/`target_id` on link, `supersedes_id`, `chunk_id` on issue_link/attachment_*) takes the full UUID or a unique prefix of at least 8 hex characters (the short id shown in listings). The daemon resolves it before the handler runs; an ambiguous prefix fails with a `validation` error listing the candidates; an unknown prefix fails `not_found` as before.

**Hard limits on `knowledge_store` metadata** (zod rejects the call before it reaches the daemon): `metadata` is required; `summary` 1-200 chars; `keywords` 1-15 items of ≥2 chars; `domain` ≤50 chars; `category` ∈ fact | rule | insight | question | workflow | decision | issue; `importance` ∈ critical | high | medium | low. The tool schema `.describe()` texts state these limits.

---

## Overview

### Domain-knowledge tools

| # | Tool | Purpose | When to use |
|---|------|---------|-------------|
| 1 | `knowledge_store` | Store one chunk | Single piece of knowledge with metadata |
| 2 | `knowledge_query` | Search | Find relevant knowledge by natural language |
| 3 | `knowledge_list` | Browse | See what's stored, filter by domain/category/lifecycle/confidence |
| 4 | `knowledge_link` | Link chunks | Create manual relationship between two chunks |
| 5 | `knowledge_evolve` | Update chunk | New content, re-embed, version bump, re-link |
| 6 | `knowledge_delete` | Delete chunk | Remove chunk and all its relationships |
| 7 | `knowledge_validate` | Confirm/refute | Drive lifecycle via evidence-backed validation |
| 8 | `knowledge_promote` | Graduate chunk | Promote lifecycle status (the reason cites golden evidence; caller verifies it) |
| 9 | `knowledge_briefing` | Domain overview | Session-start briefing: summaries, open questions, stale knowledge |
| 10 | `knowledge_export` | Export graph | Markdown/JSON dump grouped by domain/category/lifecycle |
| 11 | `knowledge_ingest` | Chunk raw text | Turn raw text into review candidates (does NOT auto-store) |

### Operational-learning tools

| # | Tool | Purpose | When to use |
|---|------|---------|-------------|
| 12 | `life_store` | Store a learning | Coding gotcha/pattern/workaround (requires a `life:*` tag); while a bead is anchored it links to it (local edge; life chunks never sync) and the result carries `anchored_issue` |
| 13 | `life_feedback` | Score a learning | Report success/failure after applying it |
| 14 | `life_draft_skill` | Draft a skill | Generate a Claude skill from high-score learnings |

### Decision & session-state tools

| # | Tool | Purpose | When to use |
|---|------|---------|-------------|
| 15 | `decision_record` | Durable decision | Record a design decision (Chunk, dedup bypassed, supersede lineage); names its `work` bead(s) or `none` |
| 15b | `decision_promises` | Open promises | List active decisions whose promised work is not done (id, date, summary, reason); reads the sync folder, no daemon; one more text block per item file that does not parse (a `warning: .knowledge-graph/<path> ...` line), the JSON result unchanged |
| 16 | `state_set_context` | Set working focus | Record what you're doing now + next step (append-only) |
| 17 | `state_get_context` | Read working focus | "What was I doing?" — latest focus + recent trail |
| 18 | `state_save_plan` | Snapshot a plan | Clone a `.md` plan into immutable, versioned state |
| 19 | `state_get_plan` | Retrieve a plan | Active version by default, or a specific version |
| 20 | `state_task_upsert` | Track a task | Create/update task with status + `blocked_by` |
| 21 | `state_task_list` | List tasks | "What's the current status?" |
| 22 | `state_checkpoint` | Fold state | Snapshot context + plan + tasks + decisions |
| 23 | `state_resume` | Resume briefing | Project-scoped "catch me up" (works on a fresh session) |
| 24 | `state_sessions` | List live sessions | See what other sessions are connected |
| 25 | `state_projection` | Cross-session board | Merged focus/task view across all live sessions |
| 26 | `state_prune` | Anti-orphaning GC | READ-ONLY report of forgotten tasks untouched for N days |
| 27 | `state_evict_orphans` | Anti-orphaning GC | DESTRUCTIVE soft-evict of surfaced orphans |
| 28 | `state_compact` | Bound the stream | Fold old active-context events into a summary |

### Goal tool

| # | Tool | Purpose | When to use |
|---|------|---------|-------------|
| 30 | `session_list` | List the session dictionary | Machine-wide sessions (newest first) with computed `root_id`; client-side tool |
| 31 | `session_update` | Edit a dictionary entry | `{id, fields}` merge arbitrary fields (null deletes); cycle links warn |
| 29 | `goal_set` | Set the session's north star | Short anti-drift goal (+ optional `done_criteria`/`non_goals`/`rules`/`issue_ref`; `rules` = the person's standing rules); auto-injected at session start, periodically by `kg context`, before edits, and after compaction. Stored as "set by agent, unverified"; ends when its bead closes or by `goal_clear`; root session only; latest call wins. |
| 32 | `goal_clear` | End the session's goal | Archive the goal with a reason; root session only. |

The two links tools (`issue_related`, `issue_relate`) are kg-beads tools like the issue family and are documented in [Links Tools](#links-tools-detail-links-l2). Tools 1-8 are documented in full below; 9-14 predate this reference. The decision & session-state tools (15-28) and the goal tool (29) are documented in the [Decision & Session-State Tools](#decision--session-state-tools-detail) section.

---

## 1. knowledge_store

Store a single knowledge chunk. Embeds content, creates graph node, auto-links to similar chunks, checks for duplicates.

**Parameters**:

| Param | Type | Required | Description |
|-------|------|----------|-------------|
| `content` | string | yes | Knowledge text (max 5000 chars) |
| `metadata.summary` | string | yes | 1-sentence description (max 200 chars) |
| `metadata.keywords` | string[] | yes | 1-15 key terms (each 2+ chars) |
| `metadata.domain` | string | yes | Topic area, free-form (max 50 chars, e.g. `"dependency-injection"`) |
| `metadata.category` | enum | yes | `fact` `rule` `insight` `question` `workflow` `decision` |
| `metadata.importance` | enum | yes | `critical` `high` `medium` `low` |
| `metadata.entities` | string[] | no | Named things (class names, tools), each 2+ chars |
| `metadata.suggested_relations` | object[] | no | `{ concept, relation }` — hints for auto-linking |
| `metadata.tags` | string[] | no | Free-form tags |
| `metadata.source` | string | no | Origin file path or identifier |
| `metadata.layer` | string | no | Auto-inferred from category if omitted |

**Returns**: `{ id, auto_links[], warnings[], duplicate_of?, similarity?, existing_content?, existing_summary?, action_hint?, near? }`

**Behavior**:
- Semantic dedup: near-identical content (>= dedup threshold, default 0.88) returns existing chunk ID with `duplicate_of` and `action_hint` suggesting `knowledge_evolve`. A replaced note is no duplicate; on a tie (4 decimals) a live note goes before a replaced one
- Embeds via Ollama (1 API call)
- Auto-links to similar chunks above similarity threshold (default 0.82)
- `near: { notes, ask }` for a new decision, rule or fact: up to three older decisions, rules and facts among the 50 closest entries with similarity 0.5 or more, closest first, one line each (`<short id> <category> <date> <summary, at most 100 characters>`); beads, archives, coding lessons, entity entries, refuted and replaced notes and the one in `supersedes_id` are left out. Absent when there is none, or when the search or the replacement links fail
- Learning defaults: `insight`/`question` start at lifecycle `hypothesis` with confidence 0.3; others start at `active` with confidence 0.5

---

## 2. knowledge_query

Search the knowledge base using hybrid retrieval: vector similarity + keyword matching + graph traversal + confidence boost.

**Parameters**:

| Param | Type | Required | Description |
|-------|------|----------|-------------|
| `query` | string | yes | Natural language search query |
| `filters.domain` | string | no | Filter by domain |
| `filters.category` | enum | no | `fact` `rule` `insight` `question` `workflow` `decision` |
| `filters.importance` | enum | no | `critical` `high` `medium` `low` |
| `filters.tags` | string[] | no | Filter by tags |
| `filters.layer` | string | no | Filter by layer |
| `filters.min_confidence` | number | no | Min effective confidence (0.0-1.0, applies temporal decay) |
| `filters.lifecycle` | enum | no | `hypothesis` `validated` `promoted` `canonical` `refuted` `active` |
| `filters.since` | string | no | ISO timestamp — only chunks updated after this date |
| `filters.limit` | number | no | Max results to return (default 25). Applied AFTER sort+filter, so it always keeps the highest-scoring chunks. Raise it to widen recall for a broad topic. |

**Returns**: `{ chunks: QueryChunk[], total, governing_rules: GoverningRule[], left_out? }` (`total` — the post-cap count)

The answer of the MCP tool is built by `sessionAnswer` (`src/client.ts`) and holds at most 49,000 characters, because Claude Code moves an answer over 50,000 to a file. It has no indentation. A bead comes with the first 700 characters of its text after the title and, when that cuts it, `… [700 of <n> characters, the rest: issue_show <ref>]`; every other chunk and the governing rules keep their full text. Chunks that still do not fit are left out from the lowest rank up, and `left_out` (absent when 0) counts them: `total = chunks.length + left_out`. The daemon's own answer (`kg query`, the hooks, the dashboard) is not cut.

The `issue_show` tool gives a session the whole `title` and `description`; the daemon's own answer has the title cut at 200 characters and also holds `content` (both in one text), which the change flow reads (`src/pr/bead.ts`). It asks with `text_only: true`, a field of the daemon request and not of the tool: the answer is then `{ issue }` alone, without links, steps and related beads, which cost several reads of every bead and an embedding call.

Archived versions (the snapshot `knowledge_evolve` leaves, tag `archived`) are never returned.

`governing_rules` (always present, `[]` when none): chunks of category `rule` or `decision`, not refuted, not archived, joined by a `CONSTRAINS` or `GOVERNED_BY` edge (either direction) to a returned chunk and not already in `chunks`. At most 3, by confidence then `updated_at` desc, and outside `filters.limit`, so a small limit cannot cut the rule that governs a hit. Each entry: `id`, `summary`, `category`, `confidence`, `lifecycle`, `updated_at`, `content`, `governs` (the returned chunk ids it is linked to). To make a restated rule surface, store it as `rule` and `knowledge_link` it `constrains` to the chunks it governs.

Each `QueryChunk` contains:
- `id` — chunk identifier
- `content` — full knowledge text (a bead in a session's answer: the start of it, see above)
- `metadata` — includes all `ChunkMetadata` fields (summary, keywords, domain, category, importance, entities, tags, source, layer) plus: `version`, `created_at`, `updated_at`, `confidence` (raw stored value — no temporal decay applied), `lifecycle`, `validation_count`, `access_count`
- `score` — relevance score (0-1)
- `issue_ref`, `status` — ref and status of a bead; absent on every other chunk
- `supersedes` — ids of the chunks this hit supersedes (`SUPERSEDES` edges, evolve archives left out); absent when none. A chunk that another chunk supersedes is never returned (nor in `governing_rules`); `knowledge_list` still lists it
- `similarity` — cosine similarity to the query (1 - distance) of a vector hit, unrounded; absent for a hit added by graph expansion or by the keyword-only fallback (consult-push: the pre-edit block compares it with `links.meaning_floor`)

Note: `knowledge_query` returns raw `confidence`. For effective confidence with temporal decay, use `knowledge_list` which returns both `confidence` and `effective_confidence`.

**Behavior**:
- Embeds query, runs vector search (50 candidates), keyword boost, graph expansion (depth 1 from top 3), score merge, confidence boost
- Excludes `lifecycle=refuted` by default (unless explicitly filtered)
- Falls back to keyword-only search if Ollama is unavailable
- Increments `access_count` for all returned chunks

---

## 3. knowledge_list

Browse stored chunks with optional filters. Returns summary view with effective confidence.

**Parameters**:

| Param | Type | Required | Description |
|-------|------|----------|-------------|
| `filters.domain` | string | no | Filter by domain |
| `filters.category` | enum | no | `fact` `rule` `insight` `question` `workflow` `decision` |
| `filters.importance` | enum | no | `critical` `high` `medium` `low` |
| `filters.tags` | string[] | no | Filter by tags |
| `filters.source` | string | no | Filter by source |
| `filters.layer` | string | no | Filter by layer |
| `filters.min_confidence` | number | no | Min effective confidence (0.0-1.0) |
| `filters.lifecycle` | enum | no | `hypothesis` `validated` `promoted` `canonical` `refuted` `active` |
| `filters.since` | string | no | ISO timestamp — only chunks updated after this date |
| `limit` | number | no | Max results (default 50) |

**Returns**: `{ chunks[], total }`

Each chunk summary: `id`, `sync_id`, `issue_ref` (empty unless an issue), `summary`, `domain`, `category`, `importance`, `layer`, `source`, `version`, `updated_at`, `tags`, `confidence`, `effective_confidence`, `lifecycle`, `validation_count`, `access_count`, `last_validated_at`.

Note: Unlike `knowledge_query`, `knowledge_list` does NOT filter out `lifecycle=refuted` chunks by default. Refuted chunks are included unless explicitly filtered out with `filters.lifecycle`.

---

## 4. knowledge_link

Create a manual relationship between two knowledge chunks.

**Parameters**:

| Param | Type | Required | Description |
|-------|------|----------|-------------|
| `source_id` | string | yes | Source chunk ID |
| `target_id` | string | yes | Target chunk ID |
| `relation` | enum | yes | `relates_to` `depends_on` `contradicts` `supersedes` `triggers` `requires` `produces` `is_part_of` `constrains` `precedes` `transitions_to` `governed_by` |
| `reason` | string | for `supersedes` only | What changed; stored on the edge. Refused with any other relation |

**Returns**: `{ created, source_id, target_id, relation }`

**Behavior**:
- Validates both chunks exist
- Creates a directed edge in the graph
- `supersedes` goes from the newer note (source) to the older one (target), which then leaves search. Refused (`Cannot link: ...`, code `validation`), in this order: no or blank reason; same note; a note missing; either note not a decision, rule or fact, or a bead, archive, coding lesson or entity entry; older note already replaced; newer note already replaced; newer note refuted; source stored before target (`created_at`, which an edit does not change; equal times pass)

---

## 5. knowledge_evolve

Update an existing chunk with new content. Re-embeds, bumps version, re-links. Preserves confidence and lifecycle. Refuses a bead, i.e. a chunk with a non-empty `issue_ref` (validation error naming `issue_update`; a category-`issue` chunk with no ref is ordinary knowledge and evolves normally): an issue's title and description are edited with `issue_update`, which replaces the text in place and writes no archive chunk.

**Parameters**:

| Param | Type | Required | Description |
|-------|------|----------|-------------|
| `id` | string | yes | Chunk ID to evolve |
| `new_content` | string | yes | Updated content (max 5000 chars) |
| `new_metadata` | object | no | Partial metadata: `summary`, `keywords`, `domain`, `category`, `importance`, `layer`, `entities`, `suggested_relations`, `tags`. Note: `source` is NOT available. |
| `reason` | string | yes | Why this chunk is being updated |

**Returns**: `{ id, version, reason, superseded_id, note }`

**Behavior**:
- Archives old version as a separate chunk (importance forced to `low`, tagged `archived`)
- Creates `SUPERSEDES` edge from current to archive
- Re-embeds new content
- Version bumps (`v1` -> `v2` -> ...)
- Deletes auto-created links, preserves manual links, re-runs auto-linking
- Preserves confidence, validation_count, lifecycle, and other learning fields
- Always returns `note` suggesting re-validation (unconditional)

---

## 6. knowledge_delete

Delete a chunk and all its relationships. Validated/promoted/canonical chunks require a reason.

**Parameters**:

| Param | Type | Required | Description |
|-------|------|----------|-------------|
| `id` | string | yes | Chunk ID to delete |
| `reason` | string | no | Why this chunk should be removed. **Required** for `validated`, `promoted`, or `canonical` chunks. |

**Returns**: `{ deleted, id, snapshot, reason? }`

The `snapshot` field captures the chunk's state before deletion: `{ domain, category, lifecycle, confidence, summary }`. This enables audit logging even though the chunk no longer exists.

**Behavior**:
- **Lifecycle guard**: If chunk lifecycle is `validated`, `promoted`, or `canonical`, the `reason` field is required. Rejects with error if missing. For `hypothesis`, `active`, or `refuted` chunks, reason is optional (low blast radius).
- Uses `DETACH DELETE` — removes the node and every edge touching it
- Irreversible

---

## 7. knowledge_validate

Confirm or refute a knowledge chunk. Drives the lifecycle state machine.

**Parameters**:

| Param | Type | Required | Description |
|-------|------|----------|-------------|
| `id` | string | yes | Chunk ID to validate |
| `action` | enum | yes | `confirm` or `refute` |
| `evidence_kind` | enum | refute: yes | `reality` (checked the code, a test or a run), `owner` (the owner said so), `reasoning` (only a thought; refute only) |
| `evidence` | string | refute, or a confirm with a kind: yes | Citation or proof, kept with the chunk, cut to 200 characters |
| `context` | string | no | Additional context for the validation |

**Returns**: `{ id, action, confidence, validation_count, refutation_count, lifecycle, auto_promoted, promotion_details?, next_step? }`

Note: The `action` field in the response returns the past tense form: `'confirmed'`, `'refuted'` or `'doubted'` (not the input values `'confirm'`/`'refute'`).

**Behavior**:
- **Confirm**: boosts confidence (diminishing returns), increments `validation_count`
- **Refute with `reality` or `owner`**: one call sets `lifecycle=refuted`, confidence 0.05, `refutation_count` + 1
- **Refute with `reasoning`**: stores the verdict only (lifecycle, confidence, counts and `last_validated_at` stay); the result is `doubted` with a `next_step` that says to ask the owner
- Auto-promotes `hypothesis` → `validated` when `validation_count >= 3` AND `confidence >= 0.85`
- Revives `refuted` → `hypothesis` on a confirm with `reality` or `owner` (confidence at least `hypothesisInitialConfidence`), or on a confirm without a kind once `confidence >= 0.2`
- Refused with a `validation` error and nothing written: a refute with no or an unknown kind or with empty evidence, a confirm with `reasoning` or an unknown kind, a confirm with a kind and empty evidence, a refute of a bead
- **Verdicts**: the newest element per (kind, action) is kept in `verdicts` (six at most) and synced; `issue_related {chunk_id}` returns them as `subject.chunk.evidence` (`about`: `present text` or `earlier text`)
- **Doubt line**: a chunk with a `reasoning` doubt about its present text, not refuted and not confirmed since, carries `doubt: "in doubt <date>: <reason>"` (at most 80 characters) on `knowledge_query` chunks and `governing_rules`, `knowledge_list` rows, `issue_show` / `issue_briefs` linked rows and `recent_decisions`; hook and terminal texts append ` | <line>`

**Golden evidence guidance**: Always include `evidence` citing the specific source. Golden sources (docs, code, tests, task tracking) count toward promotion readiness. Weak sources (user prompt, LLM inference) adjust confidence but cannot satisfy golden evidence requirements. See CLAUDE.md Validation Policy.

---

## 8. knowledge_promote

Promote a knowledge chunk to a higher lifecycle status. The server refuses a `reason` that lacks `[docs:]`, `[code:]`, `[tests:]` or `[task:]`; verifying that the four sources hold stays the caller's job.

**Server rules** (`src/tools/guards.ts`): the server checks six rules on an agent's `knowledge_store` (topics list read first; source fits the category; 2+ entities have relations), `knowledge_evolve` (no change to `insight` or `question`), `knowledge_promote` (the four proofs) and `knowledge_validate` (evidence not blank). A broken call is refused with a `validation` error that starts with `BLOCKED: `, nothing written. The hook script `kg-tool-guard.sh` gives the same words before the call; it also judges the topics list per helper agent.

**Parameters**:

| Param | Type | Required | Description |
|-------|------|----------|-------------|
| `id` | string | yes | Chunk ID to promote |
| `reason` | string | yes | Why this chunk is being promoted (use golden evidence format) |
| `new_category` | enum | no | Optionally change category: `fact` `rule` `insight` `question` `workflow` `decision` |
| `new_importance` | enum | no | Optionally change importance: `critical` `high` `medium` `low` |

**Returns**: `{ id, previous_category, new_category, previous_lifecycle, new_lifecycle, confidence, reason }`

**Lifecycle transitions**: hypothesis → validated → promoted → canonical (requires conf >= 0.9). Also supports `active` → `promoted` directly.

**Guards**:
- Cannot promote refuted chunks (lifecycle `refuted`, or confidence < 0.2)
- Cannot promote low-confidence chunks (confidence < 0.5)
- Cannot promote already-canonical chunks

**Golden evidence guidance**: Before calling, verify ALL 4 golden evidence sources. The server checks that the reason names each of the four tags, not that they are true:
1. Documentation — `docs/` or `CLAUDE.md` confirms the knowledge
2. Code — `src/` or `lib/` proves it
3. Tests — `test/` or `scripts/` verifies it
4. Task tracking — Jira/beads issue tracks it

Use reason format: `Golden Evidence: [docs:path] [code:path:line] [tests:path] [task:issue-id]`

If any source is missing, ask the user to create it before promoting.

---

## Decision & Session-State Tools (detail)

`decision_record` writes **durable** knowledge into the Chunk table (category `decision`). The `state_*` tools operate on **volatile** working memory in a separate `SessionState` table (no embedding, not synced, not semantically searched). Every `state_*` call is threaded with the client-minted `session_id`; a caller-supplied `session_id` overrides it (an empty string spans all project sessions).

### decision_record

Record an architectural/design decision as a durable, queryable chunk. Unlike `knowledge_store`, the 0.88 semantic-dedup check is **bypassed** so near-identical iterative decisions each persist.

| Param | Type | Required | Description |
|-------|------|----------|-------------|
| `content` | string | yes | Natural-language decision + rationale (max 5000 chars) |
| `summary` | string | yes | One-sentence description (max 200 chars) |
| `domain` | string | yes | Topic area (max 50 chars) |
| `keywords` | string[] | yes | 1-15 search terms (each 2+ chars) |
| `importance` | enum | no | `critical` `high` `medium` `low` (defaults to `high`) |
| `supersedes_id` | string | no | Chunk id of the decision this replaces |
| `rationale` | string | no | Reason for superseding (used on the `SUPERSEDES` edge) |
| `work` | string[] | yes (unless `open_bead`) | Bead ref(s) that will do the work the decision promises, or `["none"]`. `none` stands alone; an unknown ref or a step ref is refused; refused before anything is written. Stored as tags `work:<ref>` / `work:none`. After the write the decision is linked to **each** named work bead (`RELATES_TO`, not auto-created, so it syncs); a closed bead is linked too and adds `work bead <ref> is closed; the decision is linked to it`; a missing bead adds a warning naming it. The session anchor is linked only when `work` is `["none"]`; with work beads and no session anchor one more warning line is added: `No current_issue anchor set: knowledge_store and life_store calls made now join no bead until state_set_context{current_issue: <ref>}.`; the orphan warning appears only when nothing was linked (`linkDecisionToBeads`, `src/tools/decision-work.ts`). `anchored_issue` is the session's anchor (null with none) and `linked_issues` the beads the decision joined (the work beads linked, or the anchor for `work: ["none"]`; an empty list with the orphan warning) |
| `open_bead` | `{title, description?, priority?}` | no | Create the bead first; its ref joins `work` and is returned as `opened_bead` |

**Returns**: `StoreResult` — `{ id, auto_links[], warnings[], superseded_id?, ... }` (same shape as `knowledge_store`). Category is forced to `decision`, layer to `core-knowledge`. When `supersedes_id` is given, a `SUPERSEDES` edge is created from the new chunk to the prior decision, forming a queryable lineage.

### state_set_context

Append a working-context entry (append-only trail). Call when starting or pivoting a task.

| Param | Type | Required | Description |
|-------|------|----------|-------------|
| `focus` | string | yes | What you are currently working on |
| `next_step` | string | no | The immediate next step |
| `refs` | string[] | no | Files/features being touched |
| `note` | string | no | Extra context |

**Returns**: `{ id, session_id, focus, next_step, refs, created_at }`. Opportunistically triggers `state_compact` when the session runs far over the keep-recent window.

**Per actor (F3)**: the row is written under the caller's *actor* (`session_id` in the result): the root for the lead, the teammate's own id for a pane teammate, `<root>/<agent_id>` for a subagent. A subagent's anchor (`current_issue`) therefore never moves the lead's. `agent_id` is set by the `kg-tool-guard.sh` PreToolUse hook; never pass it yourself. The same applies to `state_get_context`, `state_checkpoint`, `knowledge_store`, `life_store`, `decision_record`, `issue_close`, `issue_related` and `state_projection`.

### state_get_context

Read back the current working context (own session by default).

| Param | Type | Required | Description |
|-------|------|----------|-------------|
| `session_id` | string | no | Session to read (default: own; empty string spans all project sessions) |
| `limit` | number | no | Max trail entries (default 10) |
| `since` | string | no | ISO timestamp — only entries at/after this time |

**Returns**: `{ session_id, latest, trail[], total }`. `session_id` is `null` when spanning all sessions; `latest` is the newest entry or `null`. By default it reads the caller's *actor* trail (see `state_set_context`), falling back to the root's trail when the actor has none.

### state_save_plan

Clone a `.md` plan file into local state storage — immutable and versioned (v1 = original). Saving a new version of the same title marks the prior active plan `superseded` (preserved for history).

| Param | Type | Required | Description |
|-------|------|----------|-------------|
| `source_path` | string | yes | Absolute path to the `.md` plan file to clone |
| `title` | string | no | Plan title (defaults to source filename); versions group by title |
| `ts` | string | no | Timestamp for the clone filename (defaults to now) |

**Returns**: `{ id, title, version, status, source_path, clone_path, refs[], created_at }`.

### state_get_plan

Retrieve a saved plan — active version by default, or a specific version. Project-scoped so a fresh session can read the original/current plan.

| Param | Type | Required | Description |
|-------|------|----------|-------------|
| `title` | string | no | Plan title (defaults to most recently saved) |
| `version` | number | no | Specific version (1 = original); omit for active/latest |
| `session_id` | string | no | Narrow to a single session's plans (default: project-scoped) |

**Returns**: `{ session_id, title, requested_version, plan, versions[], total }`. `plan` is the selected version entry (or `null`); `versions` lists all versions for the title.

### state_task_upsert

Create or update a task/subtask.

| Param | Type | Required | Description |
|-------|------|----------|-------------|
| `title` | string | yes | Task title |
| `status` | enum | yes | `pending` `in_progress` `blocked` `done` `deferred` |
| `task_id` | string | no | Task id to update in place; omit to create |
| `blocked_by` | string[] | no | Task ids this task is blocked by |
| `note` | string | no | Free-text note |
| `expected_version` | number | no | Optimistic concurrency: write only succeeds if task is still at this version, else fails with a conflict |

**Returns**: task entry `{ id, title, status, blocked_by[], note, session_id, created_at, updated_at, version }`. `status='deferred'` marks intentionally-parked work — prime candidates for `state_prune` and resume nudges.

### state_task_list

List tasks filtered by status/session.

| Param | Type | Required | Description |
|-------|------|----------|-------------|
| `session_id` | string | no | Session to list (default: all sessions of the project) |
| `status` | enum | no | Filter: `pending` `in_progress` `blocked` `done` `deferred` |

**Returns**: `{ session_id, status, tasks[], total }`.

### state_checkpoint

Fold current session state into a resume packet.

**Parameters**: none (session-scoped via the threaded `session_id`).

**Returns**: `{ session_id, active_context[], open_tasks[], active_plan, recent_decisions[] }`. `recent_decisions` are durable Chunk-table `decision` chunks (newest first, limit 10).

### state_resume

Full project-scoped resume briefing — works on a brand-new session.

| Param | Type | Required | Description |
|-------|------|----------|-------------|
| `since_days` | number | no | Only surface state touched within the last N days (default: all time) |

**Returns**: `{ project_id, since_days, active_context[], open_tasks[], active_plans[], recent_decisions[], orphaned[], markdown }`. `markdown` is a rendered human-readable briefing; `orphaned` lists tasks untouched past the 7-day cutoff.

### state_sessions

List currently-connected sessions from the daemon's in-memory registry.

**Parameters**: none.

**Returns**: `{ sessions: [{ session_id, connectedAt, last_seen }] }`.

### state_projection

Merged cross-session focus/task board across all live sessions of the project.

| Param | Type | Required | Description |
|-------|------|----------|-------------|
| `project_id` | string | no | Project to view (defaults to current) |

**Returns**: `{ project_id, sessions[], edited_files[], open_tasks[], generated_at, markdown }`. `sessions[]` is one entry per *actor* (F4: `session_id` = actor key, `root_id`, `kind` lead|teammate|subagent, `anchor` = that actor's own current issue, plus its latest focus), sorted by root with the lead first; the markdown groups them in a `### <root8>` block per root (at most 5 subagents each, the JSON keeps all); `edited_files` is the union of active-context refs (anchor markers excluded); `open_tasks` is the combined non-done task board.

### state_prune

READ-ONLY. Report orphaned tasks/intentions not touched in N days (anti-orphaning GC). Does not modify anything — call `state_evict_orphans` to clear them. Plans and pinned rows are never orphaned.

| Param | Type | Required | Description |
|-------|------|----------|-------------|
| `project_id` | string | no | Project to inspect (defaults to current) |
| `older_than_days` | number | no | Age cutoff (default 7) |

**Returns**: `{ project_id, mode: 'surface', older_than_days, cutoff, orphaned[], evicted_count: 0, message }`.

### state_evict_orphans

DESTRUCTIVE (soft). Soft-evict (`active=false`) the orphans that `state_prune` surfaces, dropping them out of the working ledger. Pinned rows and plans are never touched.

| Param | Type | Required | Description |
|-------|------|----------|-------------|
| `project_id` | string | no | Project to evict from (defaults to current) |
| `older_than_days` | number | no | Age cutoff (default 7) |

**Returns**: `{ project_id, mode: 'evict', older_than_days, cutoff, orphaned[], evicted_count, message }`.

### state_compact

Fold old active-context events into a summary snapshot to keep the working-memory stream bounded. Pinned rows, plans, tasks, and the newest N events per session are never compacted.

| Param | Type | Required | Description |
|-------|------|----------|-------------|
| `project_id` | string | no | Project to compact (defaults to current) |
| `keep_recent` | number | no | Newest N active-context events per session to keep verbatim (default 50) |

**Returns**: `{ project_id, keep_recent, compacted_count, sessions_affected, summaries[], message }`.

---

## Goal Tool (detail)

`goal_set` records the current session's anti-drift **north star**; `goal_clear` ends it. Both are validate-and-echo triggers only — the authoritative per-session write (or archive) is done by the `kg goal bind` PostToolUse hook (which receives the Claude Code `session_id` on stdin), because an MCP tool handler cannot learn its own session id. Only the root (lead) session may change the goal: the hook refuses a subagent (`agent_id`) or a teammate (`parent_id`) with `Check: goal not changed: ...`. A goal ends by `goal_clear`, by the close of its `issue_ref` bead (hook `kg goal on-close`), or by a new `goal_set`; it is archived to `state/goals/.archive/`, never deleted. The goal is stored file-backed at `<kgDir>/state/goals/<root_session_id>.json` (volatile, not synced) and is PUSH-injected: at session start by `kg prime`, periodically by `kg context` (only when the goal changed or the context shrank or grew >= 100k since the last injection), before file edits by the `kg goal pre-edit` PreToolUse hook (one goal line), and after compaction by `kg prime`. There is deliberately no `goal_get` tool (it would hit the same session-id gap); Claude reads the goal from its injected context. See CLAUDE.md "Goal Subsystem".

### session_list / session_update

Handled **client-side** in `client.ts` (machine-wide data at `~/.knowledge-graph/sessions/`, not the per-project daemon); wrapped in the standard `{ok,data}`/`{ok:false,error}` envelope. See CLAUDE.md "Session Dictionary".

**session_list** params: `id?` (string, read one), `include_archived?` (boolean, default false). **Returns**: `{ this_session, this_root, sessions: [{...record, root_id}] }`.

**session_update** params: `id` (string, required; created if missing), `fields` (object, required; arbitrary keys, `null` deletes, unknown fields preserved). **Returns**: `{ session: {...record, root_id}, warning? }` — `warning` is set when the edit creates a parent/continuation cycle (allowed).

### goal_set

| Param | Type | Required | Description |
|-------|------|----------|-------------|
| `goal` | string | yes | The session objective — one short, outcome-focused sentence (required/non-empty; no hard length cap, but keep it short — it is re-injected periodically) |
| `done_criteria` | string | no | How you will know the goal is achieved |
| `non_goals` | string | no | Explicitly out-of-scope, to fight scope drift |
| `issue_ref` | string | no | The bead this goal serves; closing that bead ends the goal |

**Returns**: `{ ok: true, goal: { goal, done_criteria?, non_goals?, rules?, issue_ref? }, note }`. The goal is stored as "set by agent, unverified"; latest call wins (the old one is archived as `replaced`). Root session only. `rules` holds the standing rules of the person: without it the rules of the session's last goal stay, also after that goal ended (`goal_clear` or a bead close; the newest ended goal of the same session), an empty text clears them. When the anchor hook offers a `goal_set`, make the call that fits.

### goal_clear

| Param | Type | Required | Description |
|-------|------|----------|-------------|
| `reason` | string | yes | Why the goal ends, e.g. `"done"` or `"objective changed"` |

**Returns**: `{ ok: true, reason, note }`. The `kg goal bind` job (run by `kg hook post-tool`) archives the goal with this reason; a subagent's or teammate's call is refused.

---

## Links Tools (detail, links L2)

Both tools are registered in `client.ts` over the daemon RPC methods `issue_related` and `issue_relate`. Git (the code kind) runs in the MCP client, never under the daemon's RPC mutex.

### issue_related

Read. Exactly one subject: `issue_ref` (a bead), `paths` (files), `text` (an error message, a log line or a user's words; not blank) or `chunk_id` (a decision, rule or learning; an 8+ char prefix works). Returns beads that relate, grouped by kind: **knowledge** (beads linked to the same non-bead chunk of the `core-knowledge`, `learning`, `procedural` or `operational` layer: score = sum of `ln(B / k)` over the shared chunks, a chunk linked to more than `links.hub_chunk_beads` beads ignored, shown at `links.knowledge_floor`; the shared chunks are the evidence), **code** (local git: blame of removed or changed lines first, then rarity-weighted file history of the touched files; commits map to beads through `Refs:` trailers, ticket keys and bead refs), **meaning** (embedding similarity at or above `links.meaning_floor`, top 5), and the **stored** links a person or an agent recorded. A rejected pair is hidden from every kind and counted; a proposal hides nothing. A text subject also lists up to 5 chunks found by search with the beads they are linked to (`chunks`), and its code part searches the translation files (`links.text_paths`) for the text's key, then `git log -S` over `links.source_paths` for the key and for the text; a chunk subject lists the beads linked to it and, through each, its knowledge relatives (`via`). A lookup of a bead with the default kinds writes the cache that `kg prime` reads. A kind that could not run is listed under `missing` (for example `meaning: Ollama not reachable`, `knowledge: daemon not running`).

### issue_relate

Propose a link: `{issue_ref, other_ref, relation, note?}`, `relation` one of `fixes` (issue_ref repairs a defect in other_ref's work), `fixed_by`, `related`, `rejected` (needs a note). The client sets `by` to `agent:<session>`: the link is stored as a proposal, never as a person's confirmation, and cannot replace a link a person set. A person confirms at a terminal with `kg links confirm <ref> <other> --relation <relation>`.

### Module fields (module awareness)

`issue_create` takes `modules` (module ids `M<digits>`, any case), stored as tags `module:<ID>`. `issue_update` takes `modules` (replaces the set) and `modules_reason`: adding a module to a bead that already names some is refused without a reason (`modules_reason is missing`), and with one the line `Modules widened on <date> to <ids>: <reason>` is appended to the description; it returns `modules`. `issue_show` returns `issue.modules`; `issue_list` takes `module` (one id) and lists `modules` per bead. A bad id is refused. Detail: `.claude/rules/module-awareness.md`.

### Related-bead fields on other tools

A bead write (`issue_create`, `issue_update`, `issue_close`, `issue_relate`, and `decision_record` with `open_bead`) answers after the bead's sync file is written. When it could not be written, the change is still saved and the answer has `sync_behind`: one line that says so and what to do.

`issue_create` answers briefly (dogfood item 20): at most 3 `candidate_orphans` (`id`, `similarity`, `title` cut to 60 characters), 3 `related_beads` (`ref`, `title`, `status`, `score`; earlier beads that read alike, meaning hints only, never linked) and 3 `auto_linked_chunks` (`id`, `similarity`), each list with its total (`candidate_total`, `related_total`, `auto_linked_total`), and a short `next_step` naming `issue_orphans`, `issue_relate` and `kg links confirm`; the scan is unchanged, `issue_show` and `issue_orphans` give the full text. A `knowledge_store`, `life_store` or `decision_record` made while anchored on bead A whose text matches another OPEN bead at least 0.15 closer (and at least `links.meaning_floor`) adds one warning naming both beads and the `issue_link` call; it never relinks or blocks (item 4, `betterBeadWarning`). `issue_show` returns `linked` (chunks only; each with `id`, `category`, `summary`, `created_at`), `related` (the related beads by kind `edge`, `confirmed`, `knowledge`, `meaning`, plus `code` when called with `with_code: true`; `related_missing` lists gaps) and `files` (W2: the files of the commits whose `Refs:` trailer names the bead, with commit counts; empty outside a git repository, `missing` says why). `attachment_add` refuses a file that is neither an image nor a PDF and names the `Refs:` trailer.

Step beads (decision 6c0e065f, tag `pr-step`, ref `<epic>/<packet>/<T-id>`) are the TODO items of an Epic's packet (no approval needed; `(after T-x)` on a task adds a blocker), written only by `kg change todo sync` or `kg change tick` through the daemon method `issue_steps_sync` (`/rpc` only, not an MCP tool: the tool count stays 48). `issue_list` and `issue_ready` take `include_steps` (default false: steps are hidden); `issue_stale` and the meaning hints of `issue_create` / `issue_related` never show them; `issue_show` on the Epic returns `steps` (`issue_ref`, `title`, `status`, `blocked_by`, `dropped`); `issue_close` on the Epic is refused while any step is open (`Cannot close <ref>: N step bead(s) still open (...)`, a `validation` error): tick them (`kg change tick T-x`) or drop the packet (`kg change abandon`, dropped steps are closed). A close of a non-step bead (`issue_close`, `issue_update` to closed) also needs proof its work was done: the client runs the complete lint of the bead's packet when one is on this machine (a failure refuses the close), and with no packet here the close is refused unless `no_packet_reason` is given; the daemon appends a `Closed by <name> on <date>: ...` line to the bead text, and a reason close adds the tag `closed-no-packet` (never counted as done by `kg promises`). The packet id in that line is whitespace-collapsed like the name and the reason, so every close note is one line. Epic knowle-zgymje5: the change flow reads a bead without its trailing close notes (`withoutCloseNotes` in `src/pr/bead.ts`, applied by `readBead` for the daemon and the sync folder: the six endings written here, matched in full), so a close never changes the bead's `contentSha256`, the packet hash (V2) or the Epic review lookup (V5); the stored text, `issue_show`, the sync files, `kg board` and `kg promises` still hold and read the note. It no longer sweeps steps closed and returns no `closed_steps`. A close that actually closes a non-step bead also returns `capture` (`{decisions, learnings, rules}`) and one `capture_line`: the distinct chunks joined by an edge to the bead or its step beads, one class each (a `life:` tag is a learning, then category `decision`, then `rule`; archived and refuted chunks and other categories add nothing); with all three at zero the line ends in a ready `life_store` call naming the bead. It is information only: a count failure is logged and the close stands; an already closed bead returns neither field.

Every close of a bead that is not a step bead adds the tag `closed-at:<ISO time>` (the time `kg board` shows; a later edit keeps it, reopening removes it). `issue_close` and `issue_update` (to closed) take `no_packet_reason` (a free-text reason; the bead never counts as done for `kg promises`) and `merged_change` (dogfood item 55): the address of the change that merged the bead's work in ANOTHER repository, `http(s)://<host>/<owner>/<name>/pull/<n>` or `http(s)://<host>/<group>/.../<name>/-/merge_requests/<n>` (what follows the number and any user name and password are dropped). It is accepted only with no packet of the bead on this machine (a packet decides), never together with `no_packet_reason`, and never for an address of this repository's own `pr.remote` (that work needs a packet); the close line reads `work merged in another repository: <address>`, the bead gets the tag `closed-elsewhere` and `kg promises` counts it as done without step beads. `issue_update` that does not close ignores `merged_change`. Detail: `.claude/rules/links-push.md` (Close gate). **Consent (Epic knowle-z2lrhvq):** a close with `no_packet_reason`, and an umbrella close, go through only with the person's own words: the client reads the person records of the caller's root session (`src/pr/consent.ts`) and refuses with `Cannot close <ref> without proof: ...` naming the line to end the message with, `Close without proof: <ref>?`, or the command the person may type, `close <short>`; with no session id it refuses too. **Coverage path (Epic knowle-quswalr):** an umbrella close needs no consent when `kg change coverage review` left a record of source `umbrella <ref>` whose newest verdict is pass, that covers the same sorted children and the same umbrella text (`coverageCloseProof`, `src/pr/coverage.ts`) and the call sets no `blocked_by`: the client then sends the internal field `coverage_review` (12 lowercase hex characters, never in a tool schema) and the daemon writes `Closed by <name> on <date> as an umbrella (coverage review <id12> passed): children done: <refs>`. In every other case the refusal ends with `coverage path not used: <why> | fix: kg change coverage review ...`. Nothing closes the umbrella at the last child's close. An umbrella bead (no packet here, no reason, no `merged_change`) closes when every non-step ref of its `blocked_by` is done by the rule of `kg promises`; the close line reads `as an umbrella (the person asked at <time>): children done: <a>, <b>` and the tags `closed-umbrella` and `umbrella-of:<child>` freeze the list. The internal fields `person_asked_at` and `umbrella_children` are set by the client and are in no tool schema.

## Typical Workflows

### Search and explore

```
1. knowledge_query("how to register repositories")   -- find relevant chunks
2. knowledge_list(filters: { domain: "dependency-injection" })  -- browse a domain
```

### Update stale knowledge

```
1. knowledge_list(filters: { source: "path/to/file.md" })  -- find existing chunks
2. Read the file (Claude's Read tool)                        -- get current content
3. knowledge_evolve(id, new_content, reason)                 -- update changed chunks
4. knowledge_delete(id)                                      -- remove deleted sections
5. knowledge_store(content, metadata)                        -- add new sections
```

### Validate and promote

```
1. knowledge_validate(id, "confirm", evidence: "Confirmed in src/config.ts:42")  -- confirm with evidence
2. knowledge_validate(id, "confirm", evidence: "Tests pass in scripts/regression-test.ts")  -- confirm again
3. knowledge_validate(id, "confirm", evidence: "Documented in docs/architecture.md")  -- third confirmation
   -- chunk auto-promotes to "validated" (conf >= 0.85, 3 validations)
4. Verify all 4 golden evidence sources exist (docs, code, tests, task)
5. knowledge_promote(id, reason: "Golden Evidence: [docs:...] [code:...] [tests:...] [task:...]")
```

### Link related knowledge

```
1. knowledge_store(content, metadata)                        -- store the rule
2. knowledge_link(source_id, target_id, "depends_on")        -- link to related rules
```


---

## Reference moved from CLAUDE.md

## Tools (48 total)

### Domain-Knowledge Tools

| Tool | Purpose |
|------|---------|
| `knowledge_store` | Store chunk with learning-aware defaults + older notes under `near` |
| `knowledge_query` | Confidence-boosted semantic search with lifecycle filters |
| `knowledge_list` | Browse with lifecycle/confidence/time filters, effective confidence |
| `knowledge_link` | Create chunk→chunk relationships |
| `knowledge_evolve` | Update content with confidence preservation (refuses beads, i.e. chunks with an `issue_ref`: use `issue_update`) |
| `knowledge_delete` | Delete chunk (lifecycle guard: validated/promoted/canonical require reason) |
| `knowledge_validate` | Confirm or refute knowledge (drives lifecycle) |
| `knowledge_promote` | Graduate knowledge to higher lifecycle status |
| `knowledge_briefing` | Domain overview briefing (summaries, open questions, stale knowledge) |
| `knowledge_export` | Export graph as markdown/JSON grouped by domain/category/lifecycle |
| `knowledge_ingest` | Chunk raw text into review candidates (does NOT auto-store) |

### Operational-Learning Tools

| Tool | Purpose |
|------|---------|
| `life_store` | Store an operational learning (coding gotcha/pattern/workaround); requires a `life:*` tag; links to the anchored bead (local edge, life chunks never sync) and returns `anchored_issue`. `issue_close` returns `anchor_cleared`, for linked rule/fact/workflow chunks a `next_step` with ready `knowledge_validate` calls, and `capture` / `capture_line` (what the bead and its steps left in the KG) |
| `life_feedback` | Report success/failure after applying a learning (adjusts score) |
| `life_draft_skill` | Draft a Claude skill from high-score learnings in a domain |

### Attachment Tools

`attachment_*` tools attach content-addressed **image evidence** to an existing chunk or issue. Bytes are copied into the KG (never a bare path), keyed by sha256, and git-synced. `attachment_add` refuses a file that is neither an image nor a PDF and names the `Refs:` trailer through which a document reaches its bead (W2). Linkage + caption live on the chunk (`attachment_refs`), not on the attachment row. See [Attachment Subsystem](architecture.md#attachment-subsystem).

| Tool | Purpose |
|------|---------|
| `attachment_add` | Copy an image/pdf into the KG (content-addressed by sha256, deduped) and attach it to a chunk/issue with a display-only caption; returns `rel_path` to `Read` |
| `attachment_list` | List images attached to a chunk/issue (`sha256`, `rel_path`, `filename`, `caption`, `mime`, `size`); missing bytes skipped with a warning |
| `attachment_remove` | Detach an image (by sha256) from a chunk/issue; ref-count GC removes the row + bytes when no chunk references it anymore |
| `attachment_gc` | Report (and optionally `evict`) orphaned attachments: rows with zero refs + on-disk bytes with no row (read-only by default) |


### knowledge_validate

```typescript
// Input
{ id: string, action: 'confirm' | 'refute', evidence_kind?: 'reality' | 'owner' | 'reasoning', evidence?: string, context?: string }
// Output (note: action returns past tense 'confirmed' | 'refuted' | 'doubted')
{ id, action: 'confirmed' | 'refuted' | 'doubted', confidence, validation_count, refutation_count, lifecycle, auto_promoted, promotion_details?, next_step? }
```

Auto-promotes hypothesis → validated when `validation_count >= 3` AND `confidence >= 0.85`. A refute with `reality` or `owner` refutes in one call; `reasoning` only marks a doubt. A confirm with a kind revives a refuted chunk to hypothesis.

**Golden evidence**: Always include `evidence` citing the specific source. Weak evidence (user prompt, LLM inference) adjusts confidence but cannot trigger promotion. See [Validation Policy](engine.md#validation-policy-golden-evidence).

### knowledge_promote

```typescript
// Input
{ id: string, reason: string, new_category?: ChunkCategory, new_importance?: Importance }
// Output
{ id, previous_category, new_category, previous_lifecycle, new_lifecycle, confidence, reason }
```

Lifecycle transitions: hypothesis → validated → promoted → canonical (requires conf ≥ 0.9). Also supports `active` → `promoted` directly. Guards: cannot promote chunks with confidence < 0.2 (typically refuted), cannot promote low-confidence chunks (confidence < 0.5), cannot promote already-canonical chunks. Note: The promote handler has no case for `refuted` lifecycle. In practice, `knowledge_validate` always revives refuted chunks to `hypothesis` before confidence can reach the 0.5 promotion threshold.

**Golden evidence**: Caller should verify ALL 4 golden evidence sources before calling. The server refuses a reason that lacks one of the four tags (`src/tools/guards.ts`); whether the sources hold is not checked. Use `reason` format: `Golden Evidence: [docs:path] [code:path:line] [tests:path] [task:issue-id]`. See [Validation Policy](engine.md#validation-policy-golden-evidence).

### knowledge_list (enhanced)

Returns `sync_id`, `issue_ref` (empty unless an issue), `confidence`, `effective_confidence` (with temporal decay), `lifecycle`, `validation_count`, `access_count`, `last_validated_at`, `layer`. The `min_confidence` filter applies to **effective** (decayed) confidence, not raw stored value. Note: unlike `knowledge_query`, `knowledge_list` does NOT filter out refuted chunks by default.

### knowledge_evolve (enhanced)

Preserves confidence, validation_count, lifecycle, and other learning fields on content evolution. Always returns a `note` suggesting re-validation (unconditional). Archive chunks also copy all learning fields (confidence, validation_count, refutation_count, last_validated_at, lifecycle, access_count). Metadata provided to evolve is normalized using the same rules as store (domain→kebab-case, keywords→lowercased+deduplicated, tags→kebab-case+deduplicated, entities→deduplicated+filtered to 2+ chars). When category changes and no explicit layer is provided, the layer is automatically re-inferred from the new category. Zod constraints for evolve match store: domain max 50 chars, keywords 1–15 items with min 2 chars each, entities each min 2 chars. `source` is NOT available in evolve metadata. Order: re-embedding and metadata/entity resolution run before the first write; only then the archive chunk, the SUPERSEDES edge and `updateChunk` (a failed embedding leaves the database untouched).

### knowledge_delete (lifecycle guard)

```typescript
// Input
{ id: string, reason?: string }
// Output
{ deleted: true, id, snapshot: { domain, category, lifecycle, confidence, summary }, reason? }
```

**Lifecycle guard**: Chunks with lifecycle `validated`, `promoted`, or `canonical` require a `reason` field. Attempting to delete without reason returns an error: "Cannot delete {lifecycle} chunk without a reason." Chunks with lifecycle `hypothesis`, `active`, or `refuted` can be deleted without reason (low blast radius). The `snapshot` field in the result captures the chunk's metadata before deletion, enabling audit trail even after the chunk is removed.
`issue_briefs` (hook-speed) is a daemon request, not an MCP tool (the tool count is unchanged, like `decision_set_work`): `{ issue_refs: string[] }` -> `{ beads: [{ issue_ref, title, linked }], missing: string[] }`, for the edit hook's `Push:` block. It reads the bead list once, answers a repeated ref once, names unknown refs in `missing`, and builds `linked` with the function `issue_show` uses; `issue_show` is unchanged.
