import { createHash } from 'crypto';

// ============================================================
// Sync file format types
// ============================================================

/**
 * Per-chunk JSON file stored in .knowledge-graph/sync/chunks/{sync_id}.json.
 * Contains only durable knowledge — no embeddings, no learning counters.
 */
export interface SyncChunkFile {
  sync_id: string;
  version: number;
  content_hash: string;
  content: string;
  summary: string;
  domain: string;
  category: string;
  importance: string;
  layer: string | null;
  keywords: string[];
  entities: string[];
  tags: string[];
  lifecycle: string;
  source: string | null;
  created_at: string;
  updated_at: string;
  // kg beads (issue) fields — MUST be synced or issue status/priority/blocked_by
  // silently vanish across machines (fields not listed here are dropped on export).
  // Omitted for non-issue chunks by leaving defaults; issue chunks carry real values.
  issue_ref?: string;        // STABLE short ID — blocked_by references this, survives sync
  issue_status?: string;
  issue_priority?: string;
  blocked_by?: string[];     // issue_ref values (never UUIDs)
  // Attachment linkage — evidence images attached to this chunk. Each element is
  // "<sha256>|<caption>". MUST be listed here or it is DROPPED on export (see warning
  // above) — that would silently break attachment round-trip. Linkage lives on the
  // CHUNK (like blocked_by), NOT on the attachment row, NOT as a graph edge.
  attachment_refs?: string[];
  // Approved mark of a bead (PR spec 8.4): JSON {by, at, content_sha256}, '' = none. MUST be
  // listed here or it is dropped on export, and an approval never reaches the team.
  issue_approval?: string;
  // Links between beads (links spec 6.2): "<other>|<relation>|<by>|<at>|<note>". MUST be listed here or
  // it is dropped on export. Merged latest-wins per other ref on import, not set-unioned.
  bead_links?: string[];
  // Verdicts with their evidence: "<kind>|<action>|<by>|<at>|<mark>|<evidence>" (src/verdicts.ts). MUST be listed
  // here or it is dropped on export. Merged per (kind, action) on import.
  verdicts?: string[];
}

/**
 * Per-edge JSON file stored in .knowledge-graph/sync/edges/{hash}.json.
 * Only manual (non-auto-created) edges are synced.
 */
export interface SyncEdgeFile {
  from_sync_id: string;
  to_sync_id: string;
  relation: string;
  description?: string;
  created_at: string;
}

/**
 * Manifest tracking sync state.
 * Stored at .knowledge-graph/sync/manifest.json.
 */
export interface SyncManifest {
  format_version: number;  // Start at 1
  last_export_at: string;
  last_import_at: string;
  chunk_count: number;
  edge_count: number;
  // Files this machine's daemon wrote since the last import (see sync/self-writes.ts).
  self_writes?: SelfWrites;
}

/** Per-machine ledger: relative sync path / subdir → mtimeMs right after our own write. */
export interface SelfWrites {
  files: Record<string, number>;
  dirs: Record<string, number>;
}

/**
 * Result of a delta import operation.
 */
export interface ImportResult {
  new_chunks: number;
  updated_chunks: number;
  deleted_chunks: number;
  blocked_chunks: SyncConflict[];
  new_edges: number;
  removed_edges: number;
  relinked_chunks: number;
  // Attachment sync (bytes-metadata rows rebuilt / delete-by-absence / GC'd bytes)
  new_attachments: number;
  deleted_attachments: number;
  gc_attachment_bytes: number;
  // Chunks whose merged bead_links differed from their sync file; the import rewrote those files (links 6.2).
  reexported_chunks: number;
  // R8 (team readiness 6): sync_ids whose embedding failed in this run; not imported, listed in sync/.status.json, retried later.
  deferred: string[];
}

/**
 * A chunk the import held back for a person (spec R3), stored in .knowledge-graph/sync/.conflicts.json.
 * kind 'edit': this database and the file both changed the chunk since the last sync; `fields` names the
 * non-merge fields that differ. kind 'delete': the file is gone but the chunk changed here since the last
 * sync (`fields` empty, `remote_updated` ''). Resolve with `kg sync resolve <id> keep-local|accept-remote`.
 */
export interface SyncConflict {
  sync_id: string;
  kind: 'edit' | 'delete';
  summary: string;
  fields: string[];
  local_updated: string;
  remote_updated: string;
}

// ============================================================
// Utilities
// ============================================================

/**
 * Compute a content hash for delta detection.
 * Returns "sha256:{hex}" format.
 */
export function computeContentHash(content: string): string {
  const hex = createHash('sha256').update(content).digest('hex');
  return `sha256:${hex}`;
}

/**
 * Compute a deterministic filename hash for an edge file.
 * SHA256 of "{fromSyncId}-{relation}-{toSyncId}", first 16 hex chars.
 */
export function computeEdgeHash(fromSyncId: string, relation: string, toSyncId: string): string {
  const input = `${fromSyncId}-${relation}-${toSyncId}`;
  return createHash('sha256').update(input).digest('hex').slice(0, 16);
}

function sortDeep(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortDeep);
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v as object).sort()) out[k] = sortDeep((v as Record<string, unknown>)[k]);
    return out;
  }
  return v;
}

/**
 * Serialize with keys sorted at every depth, 2-space indent, for stable git diffs.
 * (The old form passed the top-level key list as the replacer, which also dropped every nested key
 * not in that list: an unknown field holding an object was written as {}. Flat objects: same bytes.)
 */
export function stableStringify(obj: unknown): string {
  return JSON.stringify(sortDeep(obj), null, 2);
}

/** Every field this kg writes into a chunk sync file. Any other key is an unknown field (R9), kept in sync_extra. */
export const KNOWN_SYNC_FIELDS: ReadonlySet<string> = new Set([
  'sync_id', 'version', 'content_hash', 'content', 'summary', 'domain', 'category', 'importance', 'layer',
  'keywords', 'entities', 'tags', 'lifecycle', 'source', 'created_at', 'updated_at',
  'issue_ref', 'issue_status', 'issue_priority', 'blocked_by', 'attachment_refs', 'issue_approval', 'bead_links', 'verdicts',
]);

/** A chunk sync file as read from disk: the known fields plus any field a newer kg wrote. */
export type RawSyncChunk = SyncChunkFile & Record<string, unknown>;

/** The fields of a sync file that this kg does not know (R9). */
export function extrasOf(raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(raw)) if (!KNOWN_SYNC_FIELDS.has(k)) out[k] = raw[k];
  return out;
}

/** The value of the sync_extra column for a sync file: stable JSON of its unknown fields, '' when none. */
export function extrasJson(raw: Record<string, unknown>): string {
  const e = extrasOf(raw);
  return Object.keys(e).length > 0 ? stableStringify(e) : '';
}

/** Parse a sync_extra value; anything but a JSON object gives {}. */
export function parseExtras(json: string | null | undefined): Record<string, unknown> {
  if (!json) return {};
  try {
    const v = JSON.parse(json);
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/**
 * The canonical form of a chunk sync file: every known field present with the value storage would hold
 * (Kuzu stores a null source as '' and a null layer as 'core-knowledge'), content_hash recomputed from
 * content, unknown fields kept. Two files with the same canonical form describe the same chunk, so an
 * old-format file is never rewritten just to add defaults (R5, index decision 13).
 */
export function canonicalSyncFile(x: RawSyncChunk): RawSyncChunk {
  const content = typeof x.content === 'string' ? x.content : '';
  return {
    ...extrasOf(x),
    sync_id: x.sync_id,
    version: typeof x.version === 'number' ? x.version : 1,
    content_hash: computeContentHash(content),
    content,
    summary: x.summary ?? '',
    domain: x.domain ?? '',
    category: x.category ?? '',
    importance: x.importance ?? '',
    layer: x.layer ?? 'core-knowledge',
    keywords: x.keywords ?? [],
    entities: x.entities ?? [],
    tags: x.tags ?? [],
    lifecycle: x.lifecycle ?? 'active',
    source: x.source ?? '',
    created_at: x.created_at ?? '',
    updated_at: x.updated_at ?? '',
    issue_ref: x.issue_ref ?? '',
    issue_status: x.issue_status ?? '',
    issue_priority: x.issue_priority ?? '',
    blocked_by: x.blocked_by ?? [],
    attachment_refs: x.attachment_refs ?? [],
    issue_approval: x.issue_approval ?? '',
    bead_links: x.bead_links ?? [],
    verdicts: x.verdicts ?? [],
  };
}

/** R5: equal canonical forms, `updated_at` aside. */
export function sameFileIgnoringUpdatedAt(a: RawSyncChunk, b: RawSyncChunk): boolean {
  const strip = (x: RawSyncChunk): string => {
    const c: Record<string, unknown> = canonicalSyncFile(x);
    delete c.updated_at;
    return stableStringify(c);
  };
  return strip(a) === strip(b);
}
