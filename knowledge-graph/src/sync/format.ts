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
  blocked_chunks: LifecycleConflict[];
  new_edges: number;
  removed_edges: number;
  relinked_chunks: number;
  // Attachment sync (bytes-metadata rows rebuilt / delete-by-absence / GC'd bytes)
  new_attachments: number;
  deleted_attachments: number;
  gc_attachment_bytes: number;
  // Chunks whose merged bead_links differed from their sync file; the import rewrote those files (links 6.2).
  reexported_chunks: number;
}

/**
 * A lifecycle conflict that blocks import for one chunk.
 * Requires human resolution via `kg sync resolve`.
 */
export interface LifecycleConflict {
  sync_id: string;
  summary: string;
  local_lifecycle: string;
  remote_lifecycle: string;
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

/**
 * Serialize an object to JSON with sorted keys for stable git diffs.
 * Uses 2-space indentation.
 */
export function stableStringify(obj: unknown): string {
  return JSON.stringify(obj, Object.keys(obj as object).sort(), 2);
}
