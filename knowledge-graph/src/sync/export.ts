import { join } from 'path';
import { mkdirSync, unlinkSync, existsSync, readFileSync, readdirSync, statSync } from 'fs';
import { IStorage, ALL_ITEMS } from '../storage/interface.js';
import { StoredChunk, GraphEdge, log, logError } from '../types.js';
import { recordSelfWrites, chunkRelPath } from './self-writes.js';
import { writeFileWhole } from './write-file.js';
import {
  SyncChunkFile,
  SyncEdgeFile,
  SyncManifest,
  computeContentHash,
  computeEdgeHash,
  stableStringify,
  parseExtras,
  sameFileIgnoringUpdatedAt,
  type RawSyncChunk,
} from './format.js';
import type { SyncBase } from './sync-base.js';
import { refreshStatus, deferredIds } from './status.js';
import { readConflictIds } from './merge.js';

// ============================================================
// Layers excluded from sync (operational/derived data)
// ============================================================

const EXCLUDED_LAYERS = ['operational', 'entity-index'];

// ============================================================
// Single-chunk export
// ============================================================

/**
 * Map a StoredChunk to the sync file format.
 * Strips: embedding, confidence, validation_count, refutation_count,
 *         access_count, last_validated_at, id (local DB key).
 * Keeps: sync_id, content, metadata, lifecycle, version, timestamps.
 */
export function exportChunk(chunk: StoredChunk): SyncChunkFile {
  return {
    // R9: fields a newer kg wrote, kept in sync_extra on import, written back as they came.
    // Spread first so every known field below always wins.
    ...parseExtras(chunk.sync_extra),
    sync_id: chunk.sync_id,
    version: chunk.version,
    content_hash: computeContentHash(chunk.content),
    content: chunk.content,
    summary: chunk.summary,
    domain: chunk.domain,
    category: chunk.category,
    importance: chunk.importance,
    layer: chunk.layer,
    keywords: chunk.keywords,
    entities: chunk.entities,
    tags: chunk.tags,
    lifecycle: chunk.lifecycle,
    source: chunk.source,
    created_at: chunk.created_at,
    updated_at: chunk.updated_at,
    // kg beads (issue) fields — carried so status/priority/blocked_by survive sync
    issue_ref: chunk.issue_ref,
    issue_status: chunk.issue_status,
    issue_priority: chunk.issue_priority,
    blocked_by: chunk.blocked_by,
    // Attachment linkage — carried so evidence images survive sync (round-trip).
    attachment_refs: chunk.attachment_refs,
    // Approved mark of a bead — carried like blocked_by (PR spec 8.4).
    issue_approval: chunk.issue_approval,
    // Links between beads — carried like blocked_by (links spec 6.2).
    bead_links: chunk.bead_links,
    // Verdicts and their evidence — carried like bead_links.
    verdicts: chunk.verdicts,
  };
}

// ============================================================
// Single-edge export
// ============================================================

/**
 * Map a GraphEdge to the sync file format.
 * Only exports edges where auto_created is NOT true.
 * Maps local chunk IDs to sync_ids using storage lookups.
 *
 * Returns null for auto-created edges or if either chunk cannot be found.
 */
export async function exportEdge(
  edge: GraphEdge,
  storage: IStorage,
): Promise<SyncEdgeFile | null> {
  // Skip auto-created edges — they are rebuilt locally after import
  if (edge.auto_created === true || (edge.auto_created as unknown) === 'true') {
    return null;
  }

  // Look up both chunks to get their sync_ids
  const fromChunk = await storage.getChunk(edge.from);
  const toChunk = await storage.getChunk(edge.to);

  if (!fromChunk || !toChunk) {
    log('exportEdge: skipping edge — chunk not found',
      { from: edge.from, to: edge.to, relation: edge.relation });
    return null;
  }

  // Skip edges involving excluded layers
  if (EXCLUDED_LAYERS.includes(fromChunk.layer ?? '') || EXCLUDED_LAYERS.includes(toChunk.layer ?? '')) {
    return null;
  }

  if (!fromChunk.sync_id || !toChunk.sync_id) {
    log('exportEdge: skipping edge — missing sync_id',
      { from: edge.from, to: edge.to });
    return null;
  }

  return {
    from_sync_id: fromChunk.sync_id,
    to_sync_id: toChunk.sync_id,
    relation: edge.relation,
    created_at: new Date().toISOString(),
  };
}

// ============================================================
// File I/O helpers
// ============================================================

/** What one chunk write did. */
export type WriteOutcome = 'written' | 'unchanged' | 'refused_marker' | 'refused_format' | 'refused_empty';

/**
 * The one chunk-file writer (spec R4, R5, R9): used by the auto-exporter, exportAll, the import's merge
 * re-export and `kg sync resolve`.
 *  - guard returns a refusal (an older kg in a newer project) -> 'refused_format', nothing written;
 *  - the target exists and does not parse (git conflict markers) -> 'refused_marker', never written over;
 *  - the chunk's text is empty and the target's is not -> 'refused_empty': no command of kg clears a text, so it is damage;
 *  - the target's canonical form equals what would be written, updated_at aside -> 'unchanged' (R5);
 *  - else 'written'.
 * With `base`, 'written' and 'unchanged' record the chunk as agreed with its file.
 * With `stamps`, a 'written' file's mtime is read right after the write and kept under its relative path, for the self-write ledger.
 */
export async function exportChunkToFile(
  chunk: StoredChunk,
  syncDir: string,
  opts: { base?: SyncBase; guard?: () => string | null; stamps?: Map<string, number> } = {},
): Promise<WriteOutcome> {
  if (opts.guard?.()) return 'refused_format';
  const chunksDir = join(syncDir, 'chunks');
  mkdirSync(chunksDir, { recursive: true });
  const next = exportChunk(chunk) as RawSyncChunk;
  const filePath = join(chunksDir, `${next.sync_id}.json`);
  if (existsSync(filePath)) {
    let disk: RawSyncChunk;
    try {
      disk = JSON.parse(readFileSync(filePath, 'utf-8')) as RawSyncChunk;
    } catch {
      return 'refused_marker';
    }
    if (!next.content && disk.content) {
      logError(`exportChunkToFile: note ${chunk.id} has an empty text: chunks/${next.sync_id}.json keeps its text`);
      return 'refused_empty';
    }
    if (sameFileIgnoringUpdatedAt(disk, next)) {
      opts.base?.setFrom(chunk);
      return 'unchanged';
    }
  }
  writeFileWhole(filePath, stableStringify(next) + '\n');
  opts.stamps?.set(chunkRelPath(next.sync_id), statSync(filePath).mtimeMs);
  opts.base?.setFrom(chunk);
  return 'written';
}

/**
 * Remove the sync file for a chunk.
 */
export async function removeChunkFile(syncId: string, syncDir: string): Promise<void> {
  const filePath = join(syncDir, 'chunks', `${syncId}.json`);
  if (existsSync(filePath)) {
    unlinkSync(filePath);
  }
}

// ============================================================
// Full export
// ============================================================

/**
 * Export all syncable chunks and manual edges to the sync directory.
 *
 * 1. Lists all chunks (excluding operational/entity-index layers)
 * 2. Writes sync/chunks/{sync_id}.json for each
 * 3. Gets all edges, filters to non-auto-created, writes sync/edges/{hash}.json
 * 4. Writes manifest.json
 * 5. Returns counts
 */
export async function exportAll(
  storage: IStorage,
  syncDir: string,
  opts: { guard?: () => string | null } = {},
): Promise<{ chunks: number; edges: number; refused?: string; git_conflict: string[] }> {
  // R9: an older kg never writes into a newer project.
  const refusal = opts.guard?.();
  if (refusal) {
    refreshStatus(syncDir, { exportRefused: refusal });
    return { chunks: 0, edges: 0, refused: refusal, git_conflict: [] };
  }

  mkdirSync(join(syncDir, 'chunks'), { recursive: true });
  // A dynamic import keeps the module graph acyclic at load time (sync-base imports exportChunk).
  const { loadSyncBase } = await import('./sync-base.js');
  const base = await loadSyncBase(storage);
  // R3: a chunk held for a person, R8: a chunk whose pulled file is not imported yet; never overwritten
  const held = new Set([...readConflictIds(syncDir), ...deferredIds(syncDir)]);

  // 1. Export all syncable chunks through the one writer (R4, R5, R9)
  const allChunks = await storage.listChunks({}, ALL_ITEMS);
  let chunkCount = 0;
  const written: string[] = [];
  const stamps = new Map<string, number>();
  const gitConflict: string[] = [];

  for (const chunk of allChunks) {
    // Skip operational and entity-index layers
    if (EXCLUDED_LAYERS.includes(chunk.layer ?? '')) continue;
    // Skip chunks without a sync_id (should not happen after migration)
    if (!chunk.sync_id) continue;
    if (held.has(chunk.sync_id)) continue;

    const outcome = await exportChunkToFile(chunk, syncDir, { base, stamps });
    if (outcome === 'refused_marker') { gitConflict.push(chunkRelPath(chunk.sync_id)); continue; }
    if (outcome === 'written') written.push(chunkRelPath(chunk.sync_id));
    chunkCount++;
  }

  // 2. Manual edges: only missing files are written, only dead ones removed (R6)
  const edges = await syncEdgeFiles(storage, syncDir);
  written.push(...edges.touched);

  // 3. Write manifest
  const manifest: SyncManifest = {
    format_version: 1,
    last_export_at: new Date().toISOString(),
    last_import_at: '',
    chunk_count: chunkCount,
    edge_count: edges.wanted,
  };
  writeFileWhole(join(syncDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  // Our own full export must not look like a pull to the import gate.
  recordSelfWrites(syncDir, written, {}, stamps);
  base.save();
  refreshStatus(syncDir, { gitConflictAdd: gitConflict, exportRefused: null });

  log(`exportAll: exported ${chunkCount} chunks, ${edges.wanted} edges to ${syncDir}`);
  return { chunks: chunkCount, edges: edges.wanted, git_conflict: gitConflict };
}

function parses(path: string): boolean {
  try { JSON.parse(readFileSync(path, 'utf-8')); return true; } catch { return false; }
}

/**
 * R6: edge files are stable. Write a wanted (manual) edge's file only when it is missing or does not
 * parse (`created_at` = when first written); remove an edge file only when the chunk file of one of its
 * endpoints is absent. An edge file this graph does not hold but whose endpoints both have files (pulled,
 * not imported yet; endpoint deferred or in conflict) is kept: edges die only with chunks. An
 * unparseable edge file that is not wanted is left for a person. Returns the relative paths touched.
 */
export async function syncEdgeFiles(storage: IStorage, syncDir: string): Promise<{ touched: string[]; wanted: number }> {
  const edgesDir = join(syncDir, 'edges');
  mkdirSync(edgesDir, { recursive: true });
  const wanted = new Map<string, SyncEdgeFile>();
  for (const edge of await storage.getAllEdges()) {
    const e = await exportEdge(edge, storage);
    if (e) wanted.set(computeEdgeHash(e.from_sync_id, e.relation, e.to_sync_id), e);
  }
  const touched: string[] = [];
  for (const [hash, e] of wanted) {
    const p = join(edgesDir, `${hash}.json`);
    if (existsSync(p) && parses(p)) continue;
    writeFileWhole(p, stableStringify(e) + '\n');
    touched.push(`edges/${hash}.json`);
  }
  for (const f of readdirSync(edgesDir).filter((n) => n.endsWith('.json'))) {
    if (wanted.has(f.slice(0, -5))) continue;
    let e: SyncEdgeFile;
    try { e = JSON.parse(readFileSync(join(edgesDir, f), 'utf-8')) as SyncEdgeFile; } catch { continue; }
    const fromGone = !existsSync(join(syncDir, 'chunks', `${e.from_sync_id}.json`));
    const toGone = !existsSync(join(syncDir, 'chunks', `${e.to_sync_id}.json`));
    if (fromGone || toGone) {
      try { unlinkSync(join(edgesDir, f)); touched.push(`edges/${f}`); } catch { /* ignore */ }
    }
  }
  return { touched, wanted: wanted.size };
}
