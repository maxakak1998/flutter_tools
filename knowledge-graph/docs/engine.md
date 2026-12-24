# Layer 3: Knowledge Engine

The engine layer (`src/engine/`) contains four modules: Embedder, Retriever, Linker, and Confidence. The first three are class-based components that receive configuration via constructor injection from `config.ts` values. Confidence provides pure utility functions used by Retriever, List, and Validate handlers.

---

## Embedder (`engine/embedder.ts`)

`MAX_EMBED_CHARS` = 5,000: `embed` and `embedBatch` cut every text to its first 5,000 characters before the cache key and the Ollama call, so a 30,000-character bead is embedded (and found) by its first part.

All Ollama settings are injected via constructor from config:

```typescript
constructor(
  ollamaUrl = DEFAULT_CONFIG.ollama.url,       // from config.ts
  model = DEFAULT_CONFIG.ollama.model,          // from config.ts
  cacheSize = DEFAULT_CONFIG.cache.embeddingCacheSize,  // from config.ts
)
```

### Ollama Integration

Calls `POST {ollamaUrl}/api/embed` with the configured model. bge-m3 produces **1024-dimensional** vectors.

```
Request:  POST /api/embed { model: "bge-m3", input: "text" }
Response: { embeddings: [number[1024]] }
```

For batch: pass `input: ["text1", "text2", ...]` — returns `embeddings: [vec1, vec2, ...]`.

### Retry with Backoff

Both `doEmbed` (single) and `embedBatch` route through a shared `embedFetch(input, label)` helper that retries transient Ollama failures. Ollama returns 5xx / EOF errors under load (e.g. a large `import-memory-bank` run) and `fetch` itself rejects on connection resets — both are retried up to **3 attempts** with exponential backoff (250ms → 500ms → 1000ms). Permanent errors fail fast with no retry: a `not found` model error (throws `Run: ollama pull <model>`) and any 4xx (bad request) except one: Ollama 0.32.3 answers **400** `{"error":"do embedding request: ...: EOF"}` (or a refused connection) when its model runner dies mid-call and restarts it on the next call. A 400 whose body matches `"error": "do embedding request:` is a runner fault, kept as the last error and retried like a 5xx (same 3 attempts and waits); after the last attempt the error reads `Ollama embed failed after 3 attempts: Ollama's model runner stopped during the call (400 <error text>); Ollama restarts it on the next call, so the call can be repeated.` Any other 400 body stays permanent. Each retry is logged via `log()` (never `console.log` — that would corrupt JSON-RPC stdio). This prevents the silent import-data-loss where one Ollama hiccup dropped a `decision_record` / `knowledge_store` write.

Each attempt is bounded by a per-call timeout (`EMBED_TIMEOUT_MS`, 60s) via `AbortSignal.timeout()` on the `fetch`. Node's `fetch` has **no default timeout**, so without this an Ollama that accepts the TCP connection but never sends a response body — observed when a `brew` upgrade leaves the runner on a mismatched version, or when the model store lives on an external volume that unmounted — would hang the call forever. Because every RPC handler runs under the daemon's single `AsyncMutex`, one hung embed holds the lock indefinitely and stalls **every** later RPC, including non-embedding `state_*` calls (visible as `rpc_locked:true` + a climbing `rpc_queue_depth` in `GET /health`). The timeout converts that silent infinite hang into a rejection that flows through the retry/throw path, releasing the lock — fail-fast instead of whole-daemon deadlock. The timeout rejection is a `TimeoutError` (a `DOMException`, **not** `instanceof Error` in Node); the catch normalizes it to an `Error` whose message contains `Ollama … timed out`, so `client.ts` `classifyError` tags it `ollama_failed` (retryable) rather than the catch-all `internal`. The 60s ceiling is sized above the measured ~29s external-volume cold-load of bge-m3 so a legitimately slow first read is not aborted.

### SHA256 Embedding Cache (LRU)

In-memory LRU cache keyed by SHA256 hash of the input text. Prevents redundant Ollama API calls for repeated texts. Max size is configurable via `cache.embeddingCacheSize` (default: 10,000 entries). Evicts oldest entries when full.

```
text → SHA256 hash → LRU cache lookup → hit? return cached : call Ollama → cache result → evict if over capacity
```

### Batch Embedding

`embedBatch(texts)` checks cache for each text first, then sends only uncached texts to Ollama in a single API call. Results are mapped back to original indices.

### Health Check

`GET {ollamaUrl}/api/tags` — checks Ollama is running and the configured model is available. Called at server startup. Non-blocking: server starts even if health check fails.

---

## Retriever (`engine/retriever.ts`)

### Hybrid Search Pipeline

```
Query → [1] Embed → [2] Vector Search → [3] Extract Terms
                                      → [4] Graph Expand
      → [5] Merge & Score (vector + keyword + graph + confidence)
      → [6] Sort, Filter & Return
```

**Step 1 — Embed query**: Call `embedder.embed(query)`. If embedding fails, fall back to keyword-only search.

**Step 2 — Vector search**: `storage.vectorSearch(embedding, 50, filters)`. Fetches 50 candidates from HNSW index with cosine metric. Applies filters (domain/category/importance/layer/tags/min_confidence/lifecycle/since) at the storage layer — note that `min_confidence` here filters on **raw** stored confidence, not effective (decayed) confidence. The retriever applies a second `min_confidence` filter on **effective** confidence in Step 6. Since temporal decay only reduces confidence, the raw filter is always less restrictive than the effective filter, so the double filtering is redundant but not harmful.

**Step 3 — Extract terms**: Lowercase, remove non-alphanumeric (except underscores), split on whitespace, filter out terms ≤2 chars (keep only >2 chars), deduplicate.

**Step 4 — Graph expansion**: Take top 3 vector hits. For each, traverse all 15 relationship types at depth 1. Collect related chunk IDs.

**Step 5 — Merge and score**: Combine all candidates with weighted scoring:

| Signal | Weight | Score Source |
|--------|--------|-------------|
| Vector similarity | 0.55 | `1 - cosine_distance` |
| Keyword/entity match | 0.2 | `computeKeywordScore()` |
| Graph connection | 0.2 | Flat 0.2 if already in results, 0.15 if graph-only |
| Confidence boost | configurable (default 0.1) | `(effective_confidence - 0.5) * confidenceSearchWeight` |

**Step 6 — Sort, filter, and return**: Sort by score descending. Filter out refuted chunks (unless explicitly requested). Apply post-filters (min_confidence on effective/decayed confidence, lifecycle, since). Track access counts for returned chunks.

Archived chunks (tag `archived`, from `knowledge_evolve`) are dropped from the vector hits, the graph-expansion candidates and the keyword fallback (`isArchived` in `types.ts`). So is any chunk that another chunk supersedes (a `SUPERSEDES` edge, read with `storage.getSupersessionEdges`; `Retriever.supersession`), also from `governing_rules`; a returned successor gets `supersedes: [<id>]`. After the cap, `governingRules()` asks `storage.getGoverningNeighbors(id)` (CONSTRAINS / GOVERNED_BY, either direction) for each returned chunk and returns up to 3 non-refuted, non-archived `rule`/`decision` chunks not already returned, ordered by confidence then `updated_at` desc, as `governing_rules` outside `filters.limit`.

### Keyword Scoring Algorithm

`computeKeywordScore(chunk, queryTerms)`:

1. Build a set from: chunk keywords + entities + tags + domain (all lowercase)
2. For each query term:
   - **Exact match** in set: +0.3
   - **Partial match** (substring either direction): +0.1
3. Cap total at 1.0

### Keyword-Only Fallback

When embedding fails (Ollama down), the retriever:
1. Extract terms from query
2. Search first 5 terms via `storage.findChunksByKeyword()`
3. Deduplicate, apply filters
4. Score by keyword algorithm
5. Boost +0.1 per duplicate hit across keyword searches (same chunk found by multiple terms)

### Error Handling

- Embedding failure: falls back to keyword-only search
- Graph traversal failure: caught per-hit, skipped (handles isolated nodes)

### Retriever Constants

| Parameter | Value | Source |
|-----------|-------|--------|
| Vector candidate pool (HNSW) | 50 | `retriever.ts` |
| Graph expansion sources | top 3 vector hits | `retriever.ts` |
| Graph traversal depth | 1 hop | `retriever.ts` |
| Keyword-only fallback terms | first 5 | `retriever.ts` |
| Score: vector weight | 0.55 | `retriever.ts` |
| Score: keyword weight | 0.2 | `retriever.ts` |
| Score: graph weight | 0.2 (in vector results), 0.15 (graph-only) | `retriever.ts` |
| Score: confidence weight | 0.1 | `config.ts` |
| Keyword exact match boost | +0.3 | `retriever.ts` |
| Keyword partial match boost | +0.1 | `retriever.ts` |
| Keyword score cap | 1.0 | `retriever.ts` |
| Term min length | 3 chars | `retriever.ts` |

---

## Linker (`engine/linker.ts`)

Similarity threshold and auto-link candidate count injected via constructor from `search.similarityThreshold` and `search.autoLinkTopK` config values.

### Auto-Linking (Vector Similarity)

When a new chunk is stored:
1. Vector search for top `autoLinkTopK + 1` similar chunks (default: 6)
2. Exclude self and archived chunks (tag `archived`); the suggested-relation matcher skips them too
3. For each with `similarity >= similarityThreshold` (default: 0.82):
   - Create `RELATES_TO` edge with `auto_created: 'true'` property

### Suggested Relations Matching

For each `suggested_relation` from Claude's metadata, find the best matching chunk. Tries strategies in order and creates the edge on the first successful match:

```
1. Domain match:    findChunksByDomain(concept)    → score 0.9
2. Keyword match:   findChunksByKeyword(concept)   → score 0.7
3. Embedding match: embed(concept) → vectorSearch  → score = similarity (≥0.5)
4. No match:        skip
```

If matched, create the specified relationship type (e.g., relates_to, depends_on, contradicts).

`autoLink(..., excludeBeads)`: when true (set by `handleStore` for a bead, and by the import's relink for a bead chunk) neighbours that are beads (non-empty `issue_ref`) are skipped, so a bead never gets an automatic edge to another bead (links L2); beads that read alike come back as `related_beads` hints instead.

### Relink After Evolve

`relinkChunk()` first deletes all auto-created `RELATES_TO` edges (via `storage.deleteAutoRelations()`), then re-runs `autoLink()` with the new embedding. Manually-created links are preserved. `relinkChunk` takes the same `excludeBeads` argument and passes it on.

Note: Only vector-similarity RELATES_TO edges carry `auto_created: 'true'`. Edges created via suggested_relations matching have no properties set and are treated like manual links — they persist across `relinkChunk()` and are not refreshed on evolve.

### Error Handling

- Auto-link failure: logged, skipped (non-fatal)
- findBestMatch failures: caught per-strategy, tries next strategy

---

## Confidence (`engine/confidence.ts`)

Pure functions for confidence computation. No side effects — used by `validate.ts` (on confirm/refute) and by `retriever.ts` + `list.ts` (query-time temporal decay).

### Confirmation (Diminishing Returns)

Each confirmation boosts confidence, but successive confirmations have less impact:

```
decay_factor = 1 / (1 + 0.3 * validation_count)
new_confidence = min(1.0, old + boost * decay_factor)
```

Where `validation_count` is the count **before** the current action. With the default `boost` of 0.25: 1st confirm +0.25, 5th +0.11, 10th +0.07.

### Refutation (Amplifying Impact)

`knowledge_validate` no longer uses this: a refute with `reality` or `owner` sets confidence 0.05 at once. `life_feedback` keeps its own score rule. The pure function:

```
amplify_factor = 1 + 0.1 * refutation_count
new_confidence = max(0.0, old - penalty * amplify_factor)
```

Where `refutation_count` is the count **before** the current action. With the default `penalty` of 0.15: 1st refute -0.15, 5th -0.21, 10th -0.29.

### Temporal Decay

Computed at query/list time, NOT stored. Only applies when `last_validated_at` is set:

```
months_since = (now - last_validated_at) / 30_days
effective_confidence = confidence * decay_rate^months_since
```

Per-category decay rates (configurable via `learning.decayRates`):

| Category | Rate | Effect |
|----------|------|--------|
| `fact` | 1.0 | No decay |
| `rule` | 1.0 | No decay |
| `insight` | 0.95 | 5% monthly decay |
| `question` | 0.90 | 10% monthly decay |
| `workflow` | 0.98 | 2% monthly decay |

### Consumers

| Consumer | Function Used | When |
|----------|--------------|------|
| `validate.ts` | `computeConfirmation` | On confirm |
| `retriever.ts` | `computeDecay` | Confidence boost during search scoring |
| `list.ts` | `computeDecay` | Effective confidence in list results |


---

## Reference moved from CLAUDE.md

## Continuous Learning System

### Lifecycle State Machine

```
  hypothesis ──[confirm x3 + conf≥0.85]──> validated ──[promote]──> promoted ──[conf≥0.9]──> canonical
       │                                                                │                        │
       └────[one refute: reality/owner]──> refuted <─────────────────────┘─────────────────────────┘
                                             │
                                             └──[confirm: reality/owner]──> hypothesis

  active ──[promote]──> promoted   (direct path for fact/rule/workflow chunks)
```

- `active` = default for `fact`, `rule`, `workflow` chunks. Can be promoted directly to `promoted` via `knowledge_promote`.
- `hypothesis` = auto-set for `insight` and `question` chunks (confidence starts at 0.3)
- `refuted` = chunks hidden from search by default (unless `lifecycle: 'refuted'` filter is explicit), and left out of `recent_decisions`, `issue_orphans`, the `issue_create` back-scan, the auto-link of a bead and the close confirm list
- A refute with `reasoning` changes no state: the chunk carries a doubt line until a confirm or a new text (`src/verdicts.ts`)

### Validation Policy (Golden Evidence)

Promotion from `validated` → `promoted` requires verification against **all 4 golden evidence sources**. Verifying the sources is a behavioral policy — Claude follows these rules when deciding whether to call `knowledge_promote`. The server (`src/tools/guards.ts`) and `kg-tool-guard.sh` refuse a `reason` without the four tags `[docs:]`, `[code:]`, `[tests:]`, `[task:]`.

**Evidence Tiers**:

| Tier | Source | What It Proves | Effect |
|------|--------|---------------|--------|
| Golden | Documentation (`docs/`, `CLAUDE.md`) | Knowledge is documented | Required for promotion |
| Golden | Code (`src/`, `lib/`) | Knowledge matches implementation | Required for promotion |
| Golden | Tests (`test/`, `scripts/`) | Knowledge is verified by tests | Required for promotion |
| Golden | Task tracking (Jira/beads issue) | Knowledge is tracked and reviewed | Required for promotion |
| Weak | User prompt/answer | User believes it's true | Confirm/refute only |
| Weak | LLM inference | Claude believes it's true | Confirm/refute only |
| Weak | Other sources | Unverified origin | Confirm/refute only |

**When to validate** (`knowledge_validate`):
- **Confirm** with `evidence` citing the source (e.g., `"Confirmed in src/config.ts:42"`)
- **Refute** with `evidence` explaining why it's wrong
- Weak evidence adjusts confidence via confirm/refute but cannot trigger promotion

**When to promote** (`knowledge_promote`):
- ALL 4 golden sources must be verified before calling `knowledge_promote`
- If any golden source is missing, ask the user to create it (e.g., "This knowledge has no test coverage — should I write a test?")
- Use the `reason` field to cite all 4 sources:
  ```
  Golden Evidence: [docs:docs/architecture.md] [code:src/engine/retriever.ts:55] [tests:scripts/regression-test.ts] [task:KG-42]
  ```

**Updated lifecycle with golden evidence gate**:

```
  hypothesis ──[confirm x3 + conf≥0.85]──> validated ──[golden evidence]──> promoted ──[conf≥0.9]──> canonical
       │                                                     │                   │                        │
       │                                        ALL 4 sources verified:          │                        │
       │                                        docs + code + tests + task       │                        │
       │                                                                         │                        │
       └────[one refute: reality/owner]──> refuted <──────────────────────────────┘─────────────────────────┘

  active ──[promote]──> promoted   (direct path for fact/rule/workflow chunks)
```

### Confidence Scoring (`engine/confidence.ts`)

**On confirmation** (diminishing returns):
```
decay_factor = 1 / (1 + 0.3 * validation_count)
new_confidence = min(1.0, old + boost * decay_factor)
```
Where `validation_count` is the count **before** the current action. With `boost: 0.25`: 1st confirm +0.25, 5th +0.11, 10th +0.07.

**On refutation**: `reality` or `owner` sets confidence 0.05 and lifecycle `refuted` in one call; `reasoning` changes no number and marks a doubt.

**Temporal decay** (computed at query/list time, NOT stored):
```
months_since = (now - last_validated_at) / 30_days
effective_confidence = confidence * decay_rate^months_since
```
Only applied when `last_validated_at` is set. Per-category decay rates:
- `fact`, `rule`: 1.0 (no decay)
- `insight`: 0.95/month
- `question`: 0.90/month
- `workflow`: 0.98/month

### Near notes at store time

`near: { notes, ask }` for a new decision, rule or fact: up to three older decisions, rules and facts among the 50 closest entries with similarity 0.5 or more, closest first, one line each (`<short id> <category> <date> <summary, at most 100 characters>`); beads, archives, coding lessons, entity entries, refuted and replaced notes and the one in `supersedes_id` are left out. Absent when there is none, or when the search or the replacement links fail (`tools/store.ts`). The store runs one 50-nearest search and one read of the replacement links for this and the dedup check.

### Access Tracking

Every query increments `access_count` for all returned chunks. This is tracked but not currently used in scoring — available for future utility-weighted ranking.

## Search Pipeline (Retriever — `engine/retriever.ts`)

1. Embed query → 2. Vector search (HNSW, 50 candidates, applies filters on raw confidence) → 3. Extract terms → 4. Graph expansion (depth 1 from top 3 hits) → 5. Merge & score (vector 0.55 + keyword 0.2 + graph 0.2/0.15 + confidence boost) → 6. Sort, filter refuted + post-filters (min_confidence on effective/decayed confidence) → 7. cap to top-N (`filters.limit`, default 25) → track access. The cap is applied AFTER sort+filter so it always keeps the highest-scoring chunks. Falls back to keyword-only if embedding fails (fallback honors `limit` too).

**Archived versions are hidden** (`isArchived` in `types.ts`: tag `archived`, which `knowledge_evolve` puts on its snapshot; ids are re-minted per machine, so never the `archive-` id prefix): the retriever (vector hits, graph-expansion candidates, keyword fallback), store dedup and `near`, life_store dedup, the linker (auto-link and suggested-relation match), the issue backward scan and bead meaning hints, and ingest all skip them. `knowledge_list` still lists them.

**Superseded decisions are hidden** (knowle-jt539zw): a chunk named by another chunk's `SUPERSEDES` edge (`decision_record` `supersedes_id`, or `knowledge_link` `supersedes`) is left out of `knowledge_query` (so `kg query` and `kg context`): vector hits, graph-expansion candidates, the keyword fallback and `governing_rules`, through `IStorage.getSupersessionEdges(ids)` (both backends; `Retriever.supersession`). A returned successor carries `supersedes: [<id>]` in its hit (evolve archives left out, they are hidden by tag; absent when it supersedes nothing). `knowledge_list` and the edges are unchanged; `issue_show` marks such a linked chunk `superseded: true` and the consult-push block (`src/consult-push.ts`) does not show it. Test: `scripts/governing-rules-test.ts` Part E, `scripts/consult-push-test.ts` EV-10.

**Governing rules**: `knowledge_query` returns `{ chunks, total, governing_rules }`. `governing_rules` are chunks of category `rule` or `decision`, not refuted, not archived, joined by a `CONSTRAINS` or `GOVERNED_BY` edge (either direction, `IStorage.getGoverningNeighbors`) to a chunk in the post-limit result and not already in it; at most 3, by confidence then `updated_at` desc; outside `filters.limit`, always an array. `kg query` prints them in a "Governing rules:" block; `kg context` (a different printer) does not. Test: `scripts/governing-rules-test.ts`.

**Score Weights**: vector 0.55 + keyword 0.2 + graph 0.2 (in vector results) or 0.15 (graph-only) + confidence boost (configurable, default weight 0.1).

**Confidence boost formula**: `(effective_confidence - 0.5) * confidenceSearchWeight`. Range: -0.05 (refuted) to +0.05 (canonical).

**Pipeline Parameters**:

| Parameter | Value | Location |
|---|---|---|
| Vector candidate pool (HNSW) | 50 | `retriever.ts` |
| Graph expansion sources | top 3 vector hits | `retriever.ts` |
| Graph traversal depth | 1 hop | `retriever.ts` |
| Score: vector weight | 0.55 | `retriever.ts` |
| Score: keyword weight | 0.2 | `retriever.ts` |
| Score: graph weight | 0.2 (in vector results), 0.15 (graph-only) | `retriever.ts` |
| Score: confidence weight | 0.1 | `config.ts` → `learning.confidenceSearchWeight` |

**Keyword Scoring** (`computeKeywordScore`):
- Exact match in keywords/entities/tags/domain: +0.3 per term
- Partial match (substring): +0.1 per term
- Capped at `Math.min(score, 1.0)`

### Auto-Linking (Linker — `engine/linker.ts`)

On store: creates `RELATES_TO` edges tagged `auto_created: 'true'` for chunks above similarity threshold. A bead never gets an automatic edge to another bead (`autoLink` / `relinkChunk` `excludeBeads`, passed by `handleStore` for a bead and by the import's relink); the backward scan of `issue_create` returns other beads as `related_beads` (>= `links.meaning_floor`, top 5), hints only. On evolve: deletes only auto-created edges, preserves manual links, re-runs auto-linking. An evolve archive (tag `archived`) is never an auto-link source (`autoLink` returns no links for it, so `relinkChunk` and the import's relink leave it with its SUPERSEDES edge only) and never a target.

| Parameter | Value | Location |
|---|---|---|
| Auto-link similarity threshold | 0.82 | `config.ts` → `search.similarityThreshold` |
| Max auto-links per chunk | 5 | `config.ts` → `search.autoLinkTopK` |
| Suggested relation match threshold | 0.50 | `linker.ts` |

### Deduplication (`tools/store.ts`)

Before storing, the system checks for semantic duplicates:

| Parameter | Value | Location |
|---|---|---|
| Dedup similarity threshold | 0.88 | `config.ts` → `dedup.similarityThreshold` |

When a duplicate is detected (similarity >= 0.88), the store returns the existing chunk ID with `duplicate_of`, `similarity`, `existing_content`, `existing_summary`, and `action_hint` fields. No new chunk is created. The hint suggests using `knowledge_evolve` to merge new information into the existing chunk. A replaced note is no duplicate, so a text hidden by a mistaken replacement comes back by storing it again; on a tie (similarity equal at 4 decimals) a live note goes before a replaced one; when the replacement links cannot be read, no note counts as replaced.

## Query Philosophy: Network, Not RAG

This is a knowledge network, not a RAG system. When Claude queries a topic, the goal is to return the neighborhood of related knowledge — not just the single closest match. The graph decides what's related through vector similarity, keyword matching, graph traversal, and confidence scoring. The connected chunks come back sorted by relevance, capped at the top `limit` (default 25, override via `filters.limit`) so the payload stays bounded — the full-neighborhood return previously ran ~40-70 full-content chunks (~80KB) per query, enough to crowd out the caller's own context. Claude gets context, not snippets, but no longer the entire graph in one call.
