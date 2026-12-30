// === Entity-centric decomposition types ===

export interface EntityObject {
  name: string;       // canonical name
  alias?: string;     // abbreviation — auto-registered in alias registry
}

export interface StoreRelation {
  from_entity: string;
  to_entity: string;
  relation: Exclude<KnowledgeRelation, 'supersedes'>; // supersedes is system-managed
}

// === Chunk Metadata — what Claude provides when storing knowledge ===

export interface ChunkMetadata {
  summary: string;
  keywords: string[];
  domain: string;
  category: ChunkCategory;
  importance: Importance;
  layer?: ChunkLayer;
  entities?: (string | EntityObject)[];
  relations?: StoreRelation[];
  suggested_relations?: SuggestedRelation[];
  tags?: string[];
  source?: string;
}

export type ChunkLayer = 'core-knowledge' | 'learning' | 'procedural' | string;

export type ChunkCategory =
  | 'fact'
  | 'rule'
  | 'insight'
  | 'question'
  | 'workflow'
  | 'decision'
  | 'issue';

/** Issue workflow status (kg beads). Only meaningful when category === 'issue'. */
export type IssueStatus = 'open' | 'in_progress' | 'blocked' | 'closed';

/** Issue priority (kg beads). p0 = highest. */
export type IssuePriority = 'p0' | 'p1' | 'p2' | 'p3';

export type ChunkLifecycle =
  | 'hypothesis'
  | 'validated'
  | 'promoted'
  | 'canonical'
  | 'refuted'
  | 'active';

export type Importance = 'critical' | 'high' | 'medium' | 'low';

export type KnowledgeRelation =
  | 'relates_to'
  | 'depends_on'
  | 'contradicts'
  | 'supersedes'
  | 'triggers'
  | 'requires'
  | 'produces'
  | 'is_part_of'
  | 'constrains'
  | 'precedes'
  | 'transitions_to'
  | 'governed_by';

export interface SuggestedRelation {
  concept: string;
  relation: 'relates_to' | 'depends_on' | 'contradicts' | 'triggers' | 'requires' | 'produces' | 'is_part_of' | 'constrains' | 'precedes' | 'transitions_to' | 'governed_by';
}

// === Stored types (what lives in KuzuDB) ===

export interface StoredChunk {
  id: string;
  sync_id: string;
  content: string;
  summary: string;
  embedding: number[];
  source: string | null;
  category: string;
  domain: string;
  importance: string;
  layer: string | null;
  keywords: string[];
  entities: string[];
  tags: string[];
  created_at: string;
  updated_at: string;
  version: number;
  confidence: number;
  validation_count: number;
  refutation_count: number;
  last_validated_at: string;
  lifecycle: string;
  access_count: number;
  // === kg beads (issue) fields — only meaningful when category === 'issue' ===
  // Empty-string defaults for non-issue chunks (kept non-null for backend simplicity).
  issue_ref: string;        // short human ID (e.g. "upcoz-a3f9"); STABLE across sync — blocked_by + commit/PR reference this, NEVER the UUID id
  issue_status: string;     // IssueStatus: open | in_progress | blocked | closed
  issue_priority: string;   // IssuePriority: p0 | p1 | p2 | p3
  blocked_by: string[];     // issue_ref values (sync-stable IDs) this issue is blocked by
  // === Attachment linkage — evidence images attached to this chunk ===
  // Each element is "<sha256>|<caption>" (caption may be empty). Linkage + caption
  // live on the CHUNK (synced via the chunk sync file, like blocked_by), NOT on the
  // Attachment row and NOT as a graph edge. Bytes are content-addressed by sha256.
  attachment_refs: string[];

  // === Legacy approved mark of a bead (PR spec 8.4) ===
  // Never written since U3 (KG decision 07a5a90c: no approval command); kept so old values still sync.
  // JSON `{by, at, content_sha256}` or ''. Synced like blocked_by.
  issue_approval: string;

  // === Links between beads (links spec 6.2) ===
  // On bead chunks only: "<other ref>|<relation>|<by>|<at>|<note>". A pair is stored on the bead whose
  // ref sorts first. Written only by the daemon method issue_relate; merged latest-wins on import.
  bead_links: string[];

  // === Verdicts (knowle-d129tsb) ===
  // "<kind>|<action>|<by>|<at>|<mark>|<evidence>", one per (kind, action); src/verdicts.ts. Synced, merged on import.
  verdicts: string[];

  // === Unknown sync fields (team readiness R9) ===
  // JSON object of the fields a newer kg wrote into this chunk's sync file, '' when none. Kept so an
  // import + export round trip never drops a field this build does not know. Never written as a key.
  sync_extra?: string;
}

// === Attachment types (content-addressed bytes index — no embedding, no vector index) ===

/**
 * Attachment row — a pure content-store index for image evidence bytes.
 * Keyed by sha256 (stable across machines; UUIDs get re-minted on import).
 * Holds ONLY immutable byte metadata — NO chunk linkage, NO caption.
 * Linkage + caption live on the chunk via `attachment_refs`.
 */
export interface AttachmentRow {
  sha256: string;      // content hash (PK) — also the on-disk filename stem
  filename: string;    // original filename (display only)
  mime: string;        // sniffed MIME type (e.g. "image/png")
  size_bytes: number;  // byte length
  created_at: string;
  updated_at: string;
}

export interface AttachmentFilters {
  sha256?: string;
}

// === Session state types (volatile working-state — no embedding, no vector index) ===

export type SessionArtifactType =
  | 'active_context'
  | 'task'
  | 'event'
  | 'plan';

export interface SessionStateRow {
  id: string;
  session_id: string; // for active_context rows: the ACTOR (root, teammate id, or root/agent_id); others: the root
  root_id?: string; // owning root session; readers use root_id || session_id
  project_id: string;
  artifact_type: string;
  status: string;
  title: string;
  body: string; // free text or JSON payload
  refs: string[]; // file paths / chunk sync_ids / blocked_by task ids
  version: number; // for future compare-and-swap
  pinned: boolean; // exempt from compaction
  active: boolean; // soft-evict flag
  created_at: string;
  updated_at: string;
  last_touched_at: string; // for future anti-orphaning
}

export interface SessionStateFilters {
  session_id?: string;
  project_id?: string;
  artifact_type?: string;
  status?: string;
  active?: boolean;
}

// === Tool result types ===

/** A rule/decision chunk that governs (CONSTRAINS / GOVERNED_BY) a returned chunk; see knowledge_query. */
export interface GoverningRule {
  id: string;
  summary: string;
  category: string;
  confidence: number;
  lifecycle: string;
  updated_at: string;
  content: string;
  governs: string[];
  /** `in doubt <date>: <reason>` when the note's present text is doubted (src/verdicts.ts); absent otherwise. */
  doubt?: string;
}

export interface QueryResult {
  chunks: QueryChunk[];
  total: number;
  /** Rules/decisions linked CONSTRAINS/GOVERNED_BY to a returned chunk; outside filters.limit, max 3. */
  governing_rules: GoverningRule[];
}

/**
 * True for the snapshot knowledge_evolve leaves behind (tag 'archived'). Ids are re-minted per machine
 * on import, so the tag, never the 'archive-' id prefix, identifies an archive.
 */
export function isArchived(c: { tags?: string[] | null }): boolean {
  return (c.tags ?? []).includes('archived');
}

export interface QueryChunk {
  id: string;
  content: string;
  metadata: ChunkMetadata & {
    version: number;
    created_at: string;
    updated_at: string;
    confidence: number;
    lifecycle: string;
    validation_count: number;
    access_count: number;
  };
  score: number;
  /** Cosine similarity to the query (1 - distance) of a vector hit; absent for a hit added by graph expansion or by the keyword-only fallback. */
  similarity?: number;
  /** Ids of the decisions this chunk supersedes (SUPERSEDES edges to chunks that are not evolve archives); absent when none. */
  supersedes?: string[];
  /** `in doubt <date>: <reason>` when the note's present text is doubted (src/verdicts.ts); absent otherwise. */
  doubt?: string;
  /** Ref and status of a bead; absent on every other chunk. */
  issue_ref?: string;
  status?: string;
}

export interface StoreResult {
  id: string;
  auto_links: AutoLink[];
  warnings: string[];
  /**
   * The issue_ref this chunk was auto-linked to (the session's current_issue anchor),
   * or null if no anchor was set / the anchor was unresolved. Surfaced so the caller
   * can SEE whether its capture joined the closed loop or landed as an orphan.
   * Undefined when auto-link does not apply (duplicates, issue chunks themselves).
   */
  anchored_issue?: string | null;
  duplicate_of?: string;
  similarity?: number;
  existing_summary?: string;
  existing_content?: string;
  action_hint?: string;
  /** Up to three older decisions, rules and facts closest to a new one, and what to do if it changes one. */
  near?: { notes: string[]; ask: string };
  entity_chunks_created?: string[];
  superseded_id?: string;
}

export interface AutoLink {
  target_id: string;
  relation: string;
  score: number;
}

export interface LinkResult {
  created: boolean;
  source_id: string;
  target_id: string;
  relation: string;
}

export interface EvolveResult {
  id: string;
  version: number;
  reason: string;
  superseded_id: string;
  note: string;
}

export interface ValidateResult {
  id: string;
  action: 'confirmed' | 'refuted' | 'doubted';
  confidence: number;
  validation_count: number;
  refutation_count: number;
  lifecycle: string;
  auto_promoted: boolean;
  promotion_details?: { reason: string };
  /** After a doubt: what to do next. */
  next_step?: string;
}

export interface DeleteResult {
  deleted: boolean;
  id: string;
  snapshot?: {
    sync_id: string;
    domain: string;
    category: string;
    lifecycle: string;
    confidence: number;
    summary: string;
  };
  reason?: string;
  // [11] cascade: attachment bytes GC'd because this chunk (their last referrer) was deleted.
  attachment_gc?: { rows_deleted: number; bytes_deleted: number };
}

export interface ListResult {
  chunks: Array<{
    id: string;
    sync_id: string;
    issue_ref: string;
    summary: string;
    domain: string;
    category: string;
    importance: string;
    layer: string | null;
    source: string | null;
    version: number;
    updated_at: string;
    tags: string[];
    confidence: number;
    effective_confidence: number;
    lifecycle: string;
    validation_count: number;
    access_count: number;
    last_validated_at: string;
    doubt?: string;
  }>;
  total: number;
}

export interface PromoteResult {
  id: string;
  previous_category: string;
  new_category: string;
  previous_lifecycle: string;
  new_lifecycle: string;
  confidence: number;
  reason: string;
}

export interface BriefingResult {
  domains: Array<{
    name: string;
    chunk_count: number;
    top_lifecycle: string;
    avg_confidence: number;
    open_questions: number;
    categories: Record<string, number>;
  }>;
  stats: {
    total_chunks: number;
    total_edges: number;
    by_category: Record<string, number>;
    by_lifecycle: Record<string, number>;
  };
  recent_changes: Array<{
    id: string;
    summary: string;
    domain: string;
    category: string;
    updated_at: string;
  }>;
  open_questions: Array<{
    id: string;
    summary: string;
    domain: string;
    confidence: number;
  }>;
  stale_knowledge: Array<{
    id: string;
    summary: string;
    domain: string;
    effective_confidence: number;
    last_validated_at: string;
  }>;
  generated_at: string;
}

// === Life Knowledge result types (operational layer) ===

export interface LifeStoreResult {
  id: string;
  score: number;
  lifecycle: string;
  auto_links: AutoLink[];
  warnings: string[];
  /** The anchored bead this learning was linked to, or null (workflow-tools W1). Local only: life chunks never sync. */
  anchored_issue?: string | null;
  duplicate_of?: string;
  similarity?: number;
  existing_summary?: string;
  existing_content?: string;
  action_hint?: string;
}

export interface LifeFeedbackResult {
  id: string;
  previous_score: number;
  score: number;
  lifecycle: string;
  success_count: number;
  failure_count: number;
  auto_quarantined: boolean;
  eligible_for_skill_promotion: boolean;
}

export interface LifeDraftSkillResult {
  promoted_count: number;
  skill_path: string;
  skill_content: string;
  entries: Array<{
    id: string;
    summary: string;
    score: number;
    tags: string[];
    source?: string;
  }>;
  draft_ready: boolean;
}

export interface ExportResult {
  content: string;
  stats: {
    total_exported: number;
    by_group: Record<string, number>;
    excluded_refuted: number;
  };
  format: string;
}

export interface IngestCandidate {
  segment_index: number;
  content: string;
  suggested_category: ChunkCategory;
  suggested_domain: string;
  suggested_summary: string;
  duplicate_of?: string;
  duplicate_similarity?: number;
  duplicate_summary?: string;
}

export interface IngestResult {
  candidates: IngestCandidate[];
  stats: {
    total_segments: number;
    duplicates: number;
    new_candidates: number;
  };
  source?: string;
}

// === Filter types ===

export interface QueryFilters {
  domain?: string;
  category?: string;
  importance?: string;
  tags?: string[];
  layer?: string;
  min_confidence?: number;
  lifecycle?: string;
  since?: string;
  /** Cap the number of results returned (applied AFTER sort+filter). Defaults to 25 in the retriever. */
  limit?: number;
}

/**
 * Whether a chunk passes the filters of a search. Every way a chunk gets into the result asks this: the vector hits of both
 * backends, the chunks linked to a hit and the keyword hits. `min_confidence` is compared with the stored value here; the
 * retriever compares it with the decayed one too. `limit` says nothing about a chunk.
 */
export function matchesFilters(c: StoredChunk, f?: QueryFilters): boolean {
  if (!f) return true;
  if (f.domain && c.domain !== f.domain && !c.domain.startsWith(`${f.domain}.`)) return false;
  if (f.category && c.category !== f.category) return false;
  if (f.importance && c.importance !== f.importance) return false;
  if (f.layer && c.layer !== f.layer) return false;
  if (f.tags && f.tags.length > 0 && !f.tags.some((t) => c.tags.includes(t))) return false;
  if (f.min_confidence !== undefined && c.confidence < f.min_confidence) return false;
  if (f.lifecycle && c.lifecycle !== f.lifecycle) return false;
  if (f.since && c.updated_at < f.since) return false;
  return true;
}

export interface ListFilters {
  domain?: string;
  category?: string;
  importance?: string;
  tags?: string[];
  source?: string;
  layer?: string;
  min_confidence?: number;
  lifecycle?: string;
  since?: string;
}

// === Constants ===

// Embedding dimensions for bge-m3 model (tied to DB schema — do not change without migration)
export const EMBEDDING_DIMENSIONS = 1024;

// Daemon lifecycle error messages shared by daemon.ts, daemon-manager.ts and the
// client's classifier. Both mean "the daemon process is (going) away", i.e. a
// transport-level failure the client self-heals from, not a caller mistake.
export const DAEMON_SHUTTING_DOWN_MESSAGE = 'Daemon is shutting down';
export const DAEMON_STARTUP_TIMEOUT_MESSAGE = 'Daemon startup timed out';
/** Exit code of a daemon that found the database held by another process (src/daemon-manager.ts waits for that one). */
export const LOCK_LOST_EXIT = 75;

// === Knowledge relation type to KuzuDB table name mapping ===

export const RELATION_TABLE_MAP: Record<string, string> = {
  relates_to: 'RELATES_TO',
  depends_on: 'DEPENDS_ON',
  contradicts: 'CONTRADICTS',
  supersedes: 'SUPERSEDES',
  triggers: 'TRIGGERS',
  requires: 'REQUIRES',
  produces: 'PRODUCES',
  is_part_of: 'IS_PART_OF',
  constrains: 'CONSTRAINS',
  precedes: 'PRECEDES',
  transitions_to: 'TRANSITIONS_TO',
  governed_by: 'GOVERNED_BY',
};

// === Dashboard types ===

/** Granular event emitted for each pipeline step — drives dashboard animations. */
export interface DashboardEvent {
  id: string;           // UUID for the REQUEST (all steps of one request share this)
  timestamp: string;    // ISO 8601
  tool: string;         // 'store' | 'query' | 'evolve' | 'link' | ...
  step: string;         // store: embedding, embedding_done, dedup_check, dedup_hit, stored, auto_link, auto_link_done
                        // query: embedding, embedding_done, vector_search, keyword_extract, graph_expand, graph_expand_done, score_merge, final_rank
                        // evolve: fetch, archive, archive_done, re_embed, re_embed_done, update, update_done, re_link, re_link_done
  summary: string;      // Human-readable for this step
  data?: unknown;       // Step-specific payload for animation
  duration_ms?: number; // Time for this step (or total on 'complete')
}

/** Edge representation for graph visualization. */
export interface GraphEdge {
  from: string;
  to: string;
  relation: string;
  from_table: string;
  to_table: string;
  auto_created?: boolean;
}

/** Aggregate stats for the dashboard. */
export interface StorageStats {
  total_chunks: number;
  total_edges: number;
  by_domain: Record<string, number>;
  by_category: Record<string, number>;
  by_importance: Record<string, number>;
  cache_size: number;
  cache_max: number;
}

export interface DomainStatsCache {
  domains: Array<{
    name: string;
    chunk_count: number;
    top_lifecycle: string;
    avg_confidence: number;
  }>;
  total_chunks: number;
  total_edges: number;
  generated_at: string;
}

/**
 * Callback type — engine layer accepts this WITHOUT importing dashboard code.
 * Avoids engine→dashboard circular dependency.
 */
export type StepEmitter = (step: string, summary: string, data?: unknown) => void;

// === Logging (never use console.log in MCP — corrupts JSON-RPC stdio) ===

// File logger injection — avoids circular dep (logger.ts does not import types.ts)
let _fileLogger: { write(level: number, source: string, msg: string, data?: unknown): void } | null = null;

export function setFileLogger(logger: typeof _fileLogger): void {
  _fileLogger = logger;
}

function write(level: number, args: unknown[]): void {
  console.error('[knowledge-graph]', ...args);
  if (_fileLogger) {
    const msg = args.map(a =>
      typeof a === 'string' ? a : (a instanceof Error ? a.stack ?? a.message : JSON.stringify(a))
    ).join(' ');
    _fileLogger.write(level, 'general', msg);
  }
}

export function log(...args: unknown[]): void {
  write(1, args);   // info
}

/** A line each value of `logging.level` keeps in the log file. */
export function logError(...args: unknown[]): void {
  write(3, args);   // error
}
