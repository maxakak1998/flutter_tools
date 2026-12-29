# Layer 2: Tool Handlers

Each handler lives in `src/tools/` and receives injected dependencies (storage, embedder, linker).

---

## knowledge_store (`store.ts`)

**Purpose**: Store a new knowledge chunk with embedding, dedup, auto-linking, and the `near` list.

**Parameters**: `content` (string, max 5000 Zod hard limit), `metadata` (ChunkMetadata)

**Flow**:
1. Embed content via Ollama
2. One `vectorSearchUnfiltered(embedding, 50)` and one `getSupersessionEdges` of its hits serve steps 3 and 4. A bead runs neither. A failed search fails the dedup check; for a decision it only drops `near`
3. Semantic dedup (not for decisions and beads): the closest note that is not a coding lesson, entity entry or archive decides; if it is replaced there is no duplicate. Similarity >= threshold (default 0.88) returns the existing ID with `duplicate_of`, `similarity`, `existing_content`, `existing_summary`, `action_hint`
4. `near: { notes, ask }` for a new decision, rule or fact: up to three older decisions, rules and facts among the 50 closest entries with similarity 0.5 or more, closest first, one line each (`<short id> <category> <date> <summary, at most 100 characters>`); beads, archives, coding lessons, entity entries, refuted and replaced notes and the one in `supersedes_id` are left out. Absent when there is none, or when the search or the replacement links fail. Then normalize metadata (keywords, tags, entities, domain, source)
5. Infer layer from category if not provided (`inferLayer()`)
6. Set learning defaults: insights/questions get `lifecycle=hypothesis`, `confidence=0.3`; others get `lifecycle=active`, `confidence=0.5`
7. Create chunk in KuzuDB with UUID
8. Run `linker.autoLink()` (vector similarity + suggested_relations)
9. Return `{ id, auto_links[], warnings[], near? }`

**Result type**: `StoreResult` — `{ id, auto_links: AutoLink[], warnings: string[], duplicate_of?: string, similarity?: number, existing_content?: string, existing_summary?: string, action_hint?: string, near?: { notes: string[], ask: string } }`

---

## knowledge_query (`query.ts`)

**Purpose**: Search the knowledge base.

**Parameters**: `query` (string), optional `filters` (QueryFilters)

**Flow**: Passthrough to `retriever.search()`. See [engine.md — Retriever](engine.md#retriever-engineretrieverts) for the full pipeline. `sessionAnswer` in `src/client.ts` turns the result into the MCP tool's answer.

**Result type**: `QueryResult` — `{ chunks: QueryChunk[], total: number }`

---

## knowledge_evolve (`evolve.ts`)

**Purpose**: Update a chunk with version tracking, archival, and confidence preservation.

**Parameters**: `id`, `new_content` (max 5000 Zod hard limit), optional `new_metadata`, `reason`

**Flow**:
1. Fetch existing chunk — throw if not found; throw if it is a bead (non-empty `issue_ref`; message names `issue_update`). A category-`issue` chunk with an empty ref is ordinary knowledge and evolves; its archive has an empty ref and is hidden from the issue tools by `listAllIssues`
2. Create archive chunk:
   - ID: `archive-{uuid8}`
   - Summary: `[ARCHIVED v{N}] {original summary}`
   - Importance: forced to `low`
   - Tags: appends `archived`
   - Same embedding (no re-embed of old content)
   - Copies all learning fields: confidence, validation_count, refutation_count, last_validated_at, lifecycle, access_count
3. Create SUPERSEDES edge: `current → archive` with `reason` property
4. Re-embed new content
5. Update chunk (delete + re-create if embedding changed — see [storage.md — The Unused Index of an Old Database](storage.md#the-unused-index-of-an-old-database))
6. Version bump: `version + 1`
7. Preserve learning fields: confidence, validation_count, refutation_count, lifecycle, last_validated_at, access_count
8. Run `linker.relinkChunk()` — deletes auto-created RELATES_TO edges (vector-similarity links). Edges from suggested_relations (no `auto_created` property) are preserved like manual links.
9. Return `{ id, version, reason, superseded_id, note }`

Note: The `note` field is always returned unconditionally with the message "Content evolved. If the meaning changed significantly, consider re-validating this chunk."

**Result type**: `EvolveResult` — `{ id, version, reason, superseded_id, note: string }`

---

## knowledge_link (`link.ts`)

**Purpose**: Manually create a relationship between two chunks.

**Parameters**: `source_id`, `target_id`, `relation` (one of 15 relation types — see `RELATION_TABLE_MAP` in `types.ts`), `reason` (`supersedes` only)

**Flow**:
1. Validate relation type against `RELATION_TABLE_MAP`
2. For `supersedes`: the replacement checks (`supersede`, see `docs/tools.md` section 4), then the edge with `{ reason }`
3. Otherwise: refuse a `reason`, verify both chunks exist and the layer rule
4. Create relationship in KuzuDB
5. Return `{ created: true, source_id, target_id, relation }`

Note: Manual links created via `knowledge_link` set no edge property except `reason` on SUPERSEDES (no `description`, no `auto_created`). Edge properties are only set by the auto-linker (`auto_created: 'true'` on RELATES_TO) and by `knowledge_evolve` (`reason` on SUPERSEDES). The `current_issue` anchor edge (`autoLinkToIssue`) and `issue_link` set `auto_created: 'false'`, so both sync and survive relink.

**Result type**: `LinkResult` — `{ created, source_id, target_id, relation }`

---

## knowledge_list (`list.ts`)

**Purpose**: Browse chunks with optional filters. Returns summary view with effective confidence.

**Parameters**: optional `filters` (domain, category, importance, tags, source, layer, lifecycle, min_confidence, since), `limit` (default 50)

**Flow**:
1. Strip `min_confidence` from filters, pass remaining filters to `storage.listChunks()`
2. Compute effective confidence with temporal decay for each chunk
3. Apply `min_confidence` filter against effective (decayed) confidence
4. Map results to summary view: id, sync_id, issue_ref, summary, domain, category, importance, layer, source, version, updated_at, tags, confidence, effective_confidence, lifecycle, validation_count, access_count, last_validated_at
5. Return `{ chunks[], total }`

---

## knowledge_delete (`delete.ts`)

**Purpose**: Delete a chunk and all its relationships. Lifecycle guard protects validated/promoted/canonical chunks.

**Parameters**: `id`, optional `reason`

**Flow**:
1. Verify chunk exists — throw if not found
2. **Lifecycle guard**: If chunk lifecycle is `validated`, `promoted`, or `canonical` and no `reason` provided — throw error: "Cannot delete {lifecycle} chunk without a reason."
3. Capture snapshot: `{ domain, category, lifecycle, confidence, summary }`
4. `storage.deleteChunk()` (uses `DETACH DELETE` to remove all relationships)
5. Return `{ deleted: true, id, snapshot, reason? }`

Note: `hypothesis`, `active`, and `refuted` chunks can be deleted without a reason (low blast radius — these are unvalidated or already discredited knowledge).

**Result type**: `DeleteResult` — `{ deleted, id, snapshot?: { domain, category, lifecycle, confidence, summary }, reason? }`

---

## knowledge_validate (`validate.ts`)

**Purpose**: Confirm or refute a knowledge chunk, driving the lifecycle state machine.

**Parameters**: `id`, `action` (`confirm` | `refute`), `evidence_kind` (`reality` | `owner` | `reasoning`; required for a refute), `evidence`, optional `context`; the daemon adds the session as `by` (the dashboard trigger: `dashboard`)

**Flow**:
1. Fetch existing chunk — throw if not found
2. Refuse (nothing written): refute without a known kind, refute of a bead, confirm with `reasoning` or an unknown kind, empty evidence where a kind is named or on a refute
3. Build the verdict (`src/verdicts.ts`): `at` is the later of now and the latest kept `at` + 1 ms; it replaces the element of the same (kind, action)
4. `confirm`: `min(1.0, old + boost * (1 / (1 + 0.3 * validation_count)))`, `validation_count` + 1, auto-promote hypothesis → validated; a refuted chunk becomes hypothesis (with a kind: in one call, confidence at least `hypothesisInitialConfidence`; without: once `confidence >= 0.2`)
5. `refute` with `reality` or `owner`: lifecycle `refuted`, confidence 0.05, `refutation_count` + 1
6. `refute` with `reasoning`: only the verdict is stored
7. Return `{ id, action, confidence, validation_count, refutation_count, lifecycle, auto_promoted, promotion_details?, next_step? }`

`knowledge_evolve` on a refuted chunk with different content sets lifecycle `active` and confidence 0.5. A duplicate answer of `knowledge_store` or `life_store` that hits a refuted chunk says so in `action_hint`.

**Result type**: `ValidateResult` — `action: 'confirmed' | 'refuted' | 'doubted'`, plus `next_step` after a doubt.

---

## knowledge_promote (`promote.ts`)

**Purpose**: Graduate a knowledge chunk to a higher lifecycle status.

**Parameters**: `id`, `reason`, optional `new_category`, optional `new_importance`

**Flow**:
1. Fetch existing chunk — throw if not found
2. Guard: cannot promote refuted chunks (lifecycle `refuted`, or `confidence < 0.2`)
3. Guard: cannot promote low-confidence chunks (`confidence < 0.5`)
4. Guard: cannot promote already-canonical chunks
5. Caller-side policy: Claude should verify golden evidence before calling; the handler does not inspect evidence sources itself.
6. Determine next lifecycle: hypothesis → validated → promoted → canonical. Also supports `active` → `promoted` directly.

Note: the lifecycle is checked too because a refute received by sync keeps the local confidence.
7. Guard: canonical requires `confidence >= 0.9`
8. Update lifecycle, optionally update category and importance
9. Return `{ id, previous_category, new_category, previous_lifecycle, new_lifecycle, confidence, reason }`

**Result type**: `PromoteResult` — `{ id, previous_category, new_category, previous_lifecycle, new_lifecycle, confidence, reason }`

---

## decision_record (`decision.ts`)

**Purpose**: Record a durable architectural/design decision as a `Chunk` (category `decision`, layer `core-knowledge`).

**Parameters**: `content`, `summary`, `domain`, `keywords`, optional `importance` (default `high`), optional `supersedes_id`, optional `rationale`

**Flow**:
1. Build metadata with `category='decision'`
2. Delegate to `handleStore()` with `skipDedup=true` — the 0.88 dedup check is bypassed so near-identical iterative decisions each persist as separate chunks
3. If `supersedes_id` is set, create a `SUPERSEDES` edge (new → prior) carrying `rationale`, forming a queryable decision lineage
4. Return the `StoreResult` (`{ id, auto_links[], superseded_id?, ... }`)

---

## goal_set (`goal.ts`)

**Purpose**: Record the current session's anti-drift north star (see CLAUDE.md "Goal Subsystem").

**Parameters**: `goal` (required), optional `done_criteria`, optional `non_goals`, optional `issue_ref` (the bead whose close ends the goal)

**Flow**:
1. `handleGoalSet()` calls `normalizeGoalInput()` (`goal-store.ts`) — trims and requires a non-empty goal (no hard length cap), trims `issue_ref`. Throws a `validation` error on an empty goal.
2. Returns `{ ok: true, goal, note }` — a VALIDATE-AND-ECHO trigger only. It does NOT persist: an MCP tool handler cannot learn the Claude Code `session_id`, so the authoritative per-session write is done by the `kg goal bind` PostToolUse hook (`cli.ts` → `writeGoal()`), which keys the file by the CC `session_id` from stdin. The hook always writes origin `agent` ("set by agent, unverified") and refuses a subagent (`agent_id`) or teammate (`parent_id`): only the root session changes its goal. `writeGoal()` archives the previous goal as `replaced`.

## goal_clear (`goal.ts`)

**Parameters**: `reason` (required, non-empty).

**Flow**: `handleGoalClear()` trims the reason (throws `validation` when empty) and returns `{ ok: true, reason, note }` — validate-and-echo like `goal_set`. The `kg goal bind` hook archives the goal to `state/goals/.archive/<root>-<time>.json` with `ended_at` and `end_reason` (`archiveGoal()`); a subagent's or teammate's call gets `Check: goal not changed: ...` in a `<kg hook="goal">` block. The daemon route (`case 'goal_clear'`) and the `anchor_cleared` / `next_step` fields of `issue_close` and `anchored_issue` of `life_store` live in `daemon.ts`. Injection (session start + periodic per-prompt ledger / pre-edit / post-compact) is done by `kg context`, `kg goal pre-edit`, and `kg prime` reading `<kgDir>/state/goals/<session_id>.json`.

---

## issue_steps_sync (`issue-steps.ts`, daemon method only)

`handleIssueStepsSync(storage, {epic_ref, packet_id, steps})` (decision 6c0e065f): `checkStepRequest` refuses a bad Epic ref, packet id, step id or a duplicate (`Cannot sync step beads: ...`); an unknown Epic is `Issue not found`, a step ref as Epic is refused. `planStepSync` (pure, `step-ref.ts`) decides: steps are created with no approval; ticked (closed), reopened and dropped (closed + tag `pr-step-dropped`) as the file says; phase n is blocked_by every step of the highest phase below it plus the tasks named by `(after T-x)`; a closed Epic is not synced. The Epic's `blocked_by` names its steps without raising its `version`. A created step is an issue chunk tagged `pr-step`, ref `<epic>/<packet>/<T-id>`, source `todo:<packet>`, with a placeholder embedding (`placeholderEmbedding`): no embedder call, no dedup, no backward scan, no auto-link. The result lists `created`, `updated`, `skipped` and `changed_ids`; the daemon route queues their exports. `/rpc` only (`kg change todo sync`), never an MCP tool.

`handleIssueUpdate` (so `handleIssueClose` too) refuses to close an Epic while a step bead is open (`Cannot close <ref>: N step bead(s) still open (...) | fix: sync them (kg change todo sync), tick them (kg change tick T-x) or drop the packet (kg change abandon); with no packet folder on this machine: kg change abandon --epic <ref> --reason TEXT`); nothing is swept closed any more; `handleIssueList` / `handleIssueReady` take `include_steps`; `handleIssueShow` returns `steps`; `handleIssueStale` and `beadHintsFromHits` skip steps.

---

## issue_relate (`issue.ts`)

`handleIssueRelate(storage, {issue_ref, other_ref, relation, note?, by})`: validates `relation` (`fixes fixed_by related rejected`), a non-empty `by`, no `|` in refs or `by`, two different beads that both exist (`Issue not found`), and a note for `rejected` (`a rejected link requires a note`). The element is stored on the bead whose ref sorts first (`storingRef`), with the relation flipped when stored on the other side, replacing any element for the same other ref. A proposal (`by` starts with `agent:`) over a person's element is refused (`Cannot record a proposal over a person's link`). The update raises `version` and does not re-embed; the daemon route queues the storing bead's chunk export.

## issue_related base (`issue.ts`)

`handleIssueRelatedBase(storage, embedder, {issue_ref?, chunk_id?, text?, with_meaning?, meaning_floor, hub_chunk_beads?, knowledge_floor?})`: every bead as a `BeadBrief` (with its `bead_links`), for a subject bead the knowledge kind (`src/links/knowledge.ts`, read from the graph's edges), for a `chunk_id` the beads linked to it and their relatives (`chunk_subject`, `knowledge`), for a `text` the meaning kind and up to 5 chunks by search (`chunks`), and for a subject bead the meaning kind (`beadHintsFromHits`: vector hits that are beads, at or above the floor, never itself, one per ref, top 5). If the embedder fails the meaning list is empty and `missing` holds `meaning: Ollama not reachable`. The daemon route adds the session's `current_issue`. Git is not read here.

`handleIssueCreate` also takes `meaningFloor` and returns `related_beads` from the backward scan (`scanBackwardCandidates`), plus a `next_step` sentence; no edge is created to those beads.

## Session-State Handlers (`state-*.ts`)

All session-state handlers read/write the `SessionState` table (volatile, no embedding). The daemon threads the calling `session_id` into each; a caller-supplied `session_id` overrides it (empty string = all project sessions).

### state_set_context / state_get_context (`state-context.ts`)

- **set**: append an `active_context` row (`title=focus`, `body={next_step, note}`, `refs`). Returns `{ id, session_id, focus, next_step, refs, created_at }`. The daemon opportunistically triggers compaction after the write when the session is far over the keep-recent window.
- **get**: list `active_context` rows (own session by default; empty session spans all), newest-first, sliced to `limit`, optional `since` filter. Returns `{ session_id, latest, trail[], total }`.

### state_save_plan / state_get_plan (`state-plan.ts`)

- **save**: clone the source `.md` into `<kgDir>/state/plans/<project>/<session>/<ts>-<slug>.md`, mint an immutable `plan` row (v1 = original), mark any prior active plan of the same title `superseded`. Returns `{ id, title, version, status, source_path, clone_path, refs[], created_at }`.
- **get**: resolve the active version by default (or a specific `version`), project-scoped. Returns `{ session_id, title, requested_version, plan, versions[], total }`.

### state_task_upsert / state_task_list (`state-task.ts`)

- **upsert**: create (no `task_id`) or update-in-place a `task` row; `status` in the status field, `note` in the JSON body, `blocked_by` encoded as `blocked_by:<id>` refs. Optional `expected_version` enforces optimistic concurrency (conflict on mismatch). Returns the task entry.
- **list**: filter `task` rows by session/status. Returns `{ session_id, status, tasks[], total }`.

### state_checkpoint / state_resume (`state-checkpoint.ts`)

- **checkpoint**: fold the session's `active_context` + active `plan` + open `task`s + recent `decision` chunks (limit 10) into `{ session_id, active_context[], open_tasks[], active_plan, recent_decisions[] }`.
- **resume**: project-scoped (works on a fresh session). Adds `active_plans[]`, `orphaned[]` (tasks untouched > 7 days), and a rendered `markdown` briefing.

### state_prune (`state-prune.ts`)

**Purpose**: anti-orphaning GC. Finds `task`/`event` rows that are active, unpinned, not done/compacted, and untouched past the cutoff (default 7 days). `mode='surface'` reports only; `mode='evict'` soft-evicts (`active=false`). Plans and pinned rows are never orphaned. Returns `{ project_id, mode, older_than_days, cutoff, orphaned[], evicted_count?, message }`.

### state_compact (`state-compact.ts`)

**Purpose**: fold old `active_context` events per session into a summary `event` snapshot, keeping the newest `keep_recent` (default 50) verbatim. Pinned rows, plans, and tasks are never compacted. Returns `{ project_id, keep_recent, compacted_count, sessions_affected, summaries[], message }`.

### state_sessions / state_projection

- **state_sessions**: served directly by the daemon from its in-memory registry (not a `tools/` handler). Returns `{ sessions: [{ session_id, connectedAt, last_seen }] }`.
- **state_projection** (`engine/projection.ts`): folds a cross-session board — per-session latest focus, union of edited files, combined open tasks — plus a `markdown` summary. Returns `ProjectionView & { markdown }`.

---

## Error Handling

- Chunk not found: throw `Error("Chunk not found: {id}")`
- Invalid relation: throw `Error("Invalid relation type: ...")`

---

## Result Type Reference

| Interface | Purpose |
|-----------|---------|
| `StoreResult` | Store response: `{ id, auto_links[], warnings[], duplicate_of?, near? }` |
| `AutoLink` | Auto-created link: target_id, relation, score |
| `QueryResult` | Search response: `{ chunks: QueryChunk[], total }` |
| `QueryChunk` | Enriched chunk with score, confidence, lifecycle |
| `LinkResult` | Link response: created, source_id, target_id, relation |
| `EvolveResult` | Evolve response: id, version, reason, superseded_id, note |
| `ValidateResult` | Validate response: id, action, confidence, validation_count, refutation_count, lifecycle, auto_promoted, next_step |
| `PromoteResult` | Promote response: id, previous/new category, previous/new lifecycle, confidence, reason |
| `ListResult` | List response: chunks[] (summary view with effective_confidence), total |
| `DeleteResult` | Delete response: { deleted, id, snapshot?, reason? } |

All interfaces defined in `src/types.ts`.
