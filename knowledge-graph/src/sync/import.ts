import { join, dirname } from 'path';
import { readFileSync, readdirSync, writeFileSync, existsSync, unlinkSync, mkdirSync, renameSync } from 'fs';
import { IStorage, ALL_ITEMS } from '../storage/interface.js';
import { Embedder } from '../engine/embedder.js';
import { Linker } from '../engine/linker.js';
import { RELATION_TABLE_MAP, log, type StoredChunk } from '../types.js';
import { KnowledgeConfig } from '../config.js';
import {
  SyncEdgeFile,
  SyncManifest,
  ImportResult,
  SyncConflict,
  type RawSyncChunk,
  canonicalSyncFile,
  computeContentHash,
  computeEdgeHash,
  extrasJson,
  sameFileIgnoringUpdatedAt,
} from './format.js';
import { writeFileWhole } from './write-file.js';
import { mergeBlockedBy } from './merge.js';
import { mergeVerdicts } from '../verdicts.js';
import {
  chunkFromSyncFile,
  chunkHash,
  decide,
  diffFields,
  fileHash,
  loadSyncBase,
  type BaseEntry,
  type SyncBase,
} from './sync-base.js';
import { checkForNewerSyncFiles } from './sync-gate.js';
import { mergeBeadLinks, sameBeadLinks } from '../links/bead-links.js';
import { exportChunk, exportChunkToFile } from './export.js';
import { recordSelfWrites, chunkRelPath } from './self-writes.js';
import { refreshStatus, deferredIds } from './status.js';
import { STEP_TAG, placeholderEmbedding } from '../tools/step-ref.js';
import type { ImportProgress } from '../import-progress.js';
import { importAttachments, gcOrphanBytesForRefs } from './attachment-sync.js';

// ============================================================
// File reading helpers
// ============================================================

/**
 * Read and parse a JSON file. Returns null if the file does not exist or is invalid.
 */
function readJsonFile<T>(filePath: string): T | null {
  if (!existsSync(filePath)) return null;
  try {
    const raw = readFileSync(filePath, 'utf-8');
    return JSON.parse(raw) as T;
  } catch (e) {
    log('readJsonFile: failed to parse', filePath, e);
    return null;
  }
}

/**
 * Read all JSON files from a directory. Returns parsed objects keyed by filename (without .json).
 */
function readJsonDir<T>(dirPath: string, present?: Set<string>, unparseable?: string[]): Map<string, T> {
  const result = new Map<string, T>();
  if (!existsSync(dirPath)) return result;

  const files = readdirSync(dirPath).filter(f => f.endsWith('.json'));
  for (const file of files) {
    const key = file.replace(/\.json$/, '');
    // A file on disk is "present" even if it cannot be parsed: absence means deleted,
    // an unreadable file is not a deletion.
    present?.add(key);
    const data = readJsonFile<T>(join(dirPath, file));
    if (data !== null) {
      result.set(key, data);
    } else {
      unparseable?.push(file);
    }
  }
  return result;
}

// ============================================================
// Delta import
// ============================================================

export interface ImportOptions {
  /** Read every file without asking the gate (the start of a daemon whose database holds no shared note). */
  all?: boolean;
  /** sync_ids of pending local exports; shields only those without a base entry (index decision 4). */
  protectSyncIds?: Iterable<string>;
  /** R9: refusal of the merge re-export when this kg is older than the project. */
  writeGuard?: () => string | null;
  /**
   * Progress of the chunks to compute (new or changed text, step beads out): once after counting (done 0), after each counted
   * file, once before linking. Only the daemon's startup import passes it; nothing else changes with it.
   */
  onProgress?: (p: ImportProgress) => void;
}

/** R7: a missing manifest reads as "never imported" (last_import_at ''), which the gate treats as "every file is new". */
export function readManifestOrEmpty(syncDir: string): Partial<SyncManifest> & { last_import_at: string } {
  const m = readJsonFile<SyncManifest>(join(syncDir, 'manifest.json'));
  return { ...(m ?? {}), last_import_at: m?.last_import_at || '' };
}

export interface FlushingExporter { flush(): Promise<void>; pendingChunkIds?(): string[] }

/**
 * importAll preceded by a flush of pending exports, so a chunk written within the
 * exporter's debounce window (file not on disk yet) is not mistaken for a teammate's
 * deletion. What is still pending after the flush (a chunk whose write was refused) is passed as
 * protected. Call it from inside the RPC mutex.
 */
export async function importAllFlushed(
  exporter: FlushingExporter,
  syncDir: string,
  storage: IStorage,
  embedder: Embedder,
  linker: Linker,
  config: KnowledgeConfig,
  opts: ImportOptions = {},
): Promise<ImportResult> {
  await exporter.flush();
  const protect = new Set<string>(opts.protectSyncIds ?? []);
  for (const id of exporter.pendingChunkIds?.() ?? []) {
    const c = await storage.getChunk(id);
    if (c?.sync_id) protect.add(c.sync_id);
  }
  return importAll(syncDir, storage, embedder, linker, config, { ...opts, protectSyncIds: protect });
}

/**
 * Run importAll only when the gate says pulled files are waiting (cooldown is the
 * caller's business). Returns null when nothing was newer. A missing manifest means
 * "never imported" (R7): every file counts.
 */
export async function importIfNewer(
  syncDir: string,
  storage: IStorage,
  embedder: Embedder,
  linker: Linker,
  config: KnowledgeConfig,
  opts: ImportOptions = {},
): Promise<ImportResult | null> {
  const m = readManifestOrEmpty(syncDir);
  if (!checkForNewerSyncFiles(syncDir, m.last_import_at, m.self_writes)) return null;
  return importAll(syncDir, storage, embedder, linker, config, opts);
}

/**
 * The daemon's one entry to an import (startup, the 30 s auto-import, R2 before every write): when a
 * sync file is new or changed and is not our own export (manifest missing = every file, R7), flush
 * pending exports and import. Returns null when there was nothing to import.
 */
export async function importPulled(
  exporter: FlushingExporter,
  syncDir: string,
  storage: IStorage,
  embedder: Embedder,
  linker: Linker,
  config: KnowledgeConfig,
  opts: ImportOptions = {},
): Promise<ImportResult | null> {
  const m = readManifestOrEmpty(syncDir);
  if (!opts.all && !checkForNewerSyncFiles(syncDir, m.last_import_at, m.self_writes)) return null;
  return importAllFlushed(exporter, syncDir, storage, embedder, linker, config, opts);
}

type RelinkList = Array<{ id: string; embedding: number[]; domain: string; layer: string | null; bead: boolean }>;

interface Merged { attachment_refs: string[]; bead_links: string[]; blocked_by: string[]; verdicts: string[] }

/** R1: each merge field by its own rule, whichever side is kept. `content` is the text that stands after the merge. */
function mergeFields(local: StoredChunk, remote: RawSyncChunk, entry: BaseEntry | undefined, content: string): Merged {
  return {
    verdicts: mergeVerdicts(local.verdicts, remote.verdicts, content),
    attachment_refs: unionAttachmentRefs(local.attachment_refs, remote.attachment_refs ?? []),
    bead_links: mergeBeadLinks(local.bead_links, remote.bead_links ?? []),
    blocked_by: mergeBlockedBy(entry?.blocked_by, local.blocked_by ?? [], remote.blocked_by ?? []),
  };
}

const sortedJson = (a: string[] = []): string => JSON.stringify([...a].sort());
/** Like sameFileIgnoringUpdatedAt, but the merge fields compare as sets: their order is not content. */
function sameFileModuloMergeOrder(a: RawSyncChunk, b: RawSyncChunk): boolean {
  const norm = (x: RawSyncChunk): RawSyncChunk => {
    const c: Record<string, unknown> = { ...canonicalSyncFile(x) };
    for (const k of ['attachment_refs', 'bead_links', 'blocked_by', 'verdicts']) {
      if (Array.isArray(c[k])) c[k] = [...(c[k] as string[])].sort();
    }
    return c as unknown as RawSyncChunk;
  };
  return sameFileIgnoringUpdatedAt(norm(a), norm(b));
}

function sameMerged(local: StoredChunk, m: Merged): boolean {
  return sortedJson(local.attachment_refs) === sortedJson(m.attachment_refs)
    && sameBeadLinks(local.bead_links, m.bead_links)
    && sortedJson(local.blocked_by) === sortedJson(m.blocked_by)
    && sortedJson(local.verdicts) === sortedJson(m.verdicts);
}

// ============================================================
// R8: an embedding failure defers one chunk; one pass shared by importAll and retryDeferred
// ============================================================

/** One run's embedding state. After the first failure the rest of the run defers without calling Ollama. */
interface Deferral { down: boolean; ids: string[]; attempts?: number }

/**
 * Embed `content` for an import. With a Deferral a failure defers the chunk (returns null) instead of
 * throwing; without one (resolveConflict: a person's command, index decision 11) it throws as before.
 */
async function embedOrDefer(embedder: Embedder, content: string, syncId: string, deferral?: Deferral): Promise<number[] | null> {
  if (!deferral) return embedder.embed(content);
  if (!deferral.down) {
    try {
      return await embedder.embed(content, deferral.attempts ? { attempts: deferral.attempts } : undefined);
    } catch (e) {
      deferral.down = true;
      log(`importAll: embedding failed, deferring every chunk that needs one in this run: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  deferral.ids.push(syncId);
  return null;
}

/** What one pass over sync files accumulates. */
interface Run {
  base: SyncBase;
  conflicts: SyncConflict[];
  relink: RelinkList;
  reexportIds: string[];
  result: ImportResult;
  deferral: Deferral;
}

async function newRun(storage: IStorage): Promise<Run> {
  return {
    base: await loadSyncBase(storage),
    conflicts: [],
    relink: [],
    reexportIds: [],
    result: {
      new_chunks: 0, updated_chunks: 0, deleted_chunks: 0, blocked_chunks: [], new_edges: 0, removed_edges: 0,
      relinked_chunks: 0, new_attachments: 0, deleted_attachments: 0, gc_attachment_bytes: 0, reexported_chunks: 0,
      deferred: [],
    },
    deferral: { down: false, ids: [] },
  };
}

const toDeferrals = (ids: string[]) => ids.map((sync_id) => ({ sync_id, reason: 'ollama_failed' }));

/** Team readiness 6: an import that throws is recorded in the status file's import_failed, then rethrown. */
async function recordingFailure<T>(syncDir: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    refreshStatus(syncDir, { importFailed: e instanceof Error ? e.message : String(e) });
    throw e;
  }
}

// ============================================================
// The relink note (Epic knowle-gmk6t27, item am): the chunks an import stored and has not relinked yet
// ============================================================

/** A chunk that is never embedded for real (a step bead) or never synced is not relinked. */
const NOT_RELINKED_LAYERS = ['operational', 'entity-index'];

/**
 * `<kgDir>/state/import-relink.json` of the project whose database is imported (the sync folder's parent, so a worktree
 * import writes the main checkout's): a JSON list of chunk ids, written whole through a temp file and a rename. A crash
 * leaves the old note or the new one, never a cut one; the next import relinks every noted chunk as well as its own.
 */
class RelinkNote {
  readonly ids = new Set<string>();
  private readonly dir: string;
  readonly file: string;
  readonly broken: string;

  constructor(syncDir: string) {
    this.dir = join(dirname(syncDir), 'state');
    this.file = join(this.dir, 'import-relink.json');
    this.broken = join(this.dir, 'import-relink.broken.json');
  }

  /** The noted ids of an earlier import; false when the file exists but cannot be read (it is kept renamed for a person). */
  load(): boolean {
    if (!existsSync(this.file)) return true;
    try {
      const parsed: unknown = JSON.parse(readFileSync(this.file, 'utf-8'));
      if (!Array.isArray(parsed) || !parsed.every((i) => typeof i === 'string')) throw new Error('not a list of chunk ids');
      for (const id of parsed) this.ids.add(id);
      return true;
    } catch (e) {
      log(`importAll: the relink note ${this.file} cannot be read (${e instanceof Error ? e.message : String(e)}); every local chunk is relinked once and the file is kept as ${this.broken}`);
      try { renameSync(this.file, this.broken); } catch (r) { log(`importAll: could not move the relink note aside: ${r instanceof Error ? r.message : String(r)}`); }
      return false;
    }
  }

  /** Note the ids and write the file now. A failed write is logged, the old file stays, the import goes on. */
  add(ids: string[]): void {
    let grew = false;
    for (const id of ids) if (!this.ids.has(id)) { this.ids.add(id); grew = true; }
    if (!grew) return;
    const tmp = `${this.file}.tmp`;
    try {
      mkdirSync(this.dir, { recursive: true });
      writeFileSync(tmp, JSON.stringify([...this.ids]) + '\n', 'utf-8');
      renameSync(tmp, this.file);
    } catch (e) {
      log(`importAll: could not write the relink note ${this.file}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** Relinking is done: the note has nothing left to say. */
  clear(): void {
    try { if (existsSync(this.file)) unlinkSync(this.file); } catch (e) { log(`importAll: could not remove the relink note ${this.file}: ${e instanceof Error ? e.message : String(e)}`); }
  }
}

/** Add the chunks of an earlier, stopped import to this run's relink list; an id with no chunk is dropped from the note. */
async function addNotedRelinks(run: Run, note: RelinkNote, storage: IStorage, readable: boolean): Promise<void> {
  const have = new Set(run.relink.map((r) => r.id));
  const candidates = readable
    ? [...note.ids]
    : (await storage.listChunks({}, ALL_ITEMS)).filter((c) => !NOT_RELINKED_LAYERS.includes(c.layer ?? '')).map((c) => c.id);
  for (const id of candidates) {
    if (have.has(id)) continue;
    const c = await storage.getChunk(id);
    if (!c) { note.ids.delete(id); continue; }
    if ((c.tags ?? []).includes(STEP_TAG) && !!c.issue_ref) continue;
    run.relink.push({ id, embedding: c.embedding, domain: c.domain, layer: c.layer ?? null, bead: !!c.issue_ref });
    have.add(id);
  }
}

/** Step 3 for one normalized sync file: create it, take the file, keep the local side, or hold a conflict (R0-R3); R8 defers. */
async function importOneFile(remote: RawSyncChunk, run: Run, storage: IStorage, embedder: Embedder): Promise<void> {
  const local = await storage.findChunkBySyncId(remote.sync_id);
  if (!local) {
    const id = await importNewChunk(remote, storage, embedder, run.relink, run.deferral);
    if (!id) return;   // R8: deferred; its file keeps it "present", the base map is untouched
    const created = await storage.getChunk(id);
    if (created) run.base.setFrom(created);
    run.result.new_chunks++;
    return;
  }

  const entry = run.base.get(remote.sync_id);
  const outcome = decide(chunkHash(local), fileHash(remote), entry?.h);
  if (outcome === 'conflict') {
    run.conflicts.push({
      sync_id: remote.sync_id,
      kind: 'edit',
      summary: remote.summary || local.summary,
      fields: diffFields(exportChunk(local) as RawSyncChunk, remote),
      local_updated: local.updated_at,
      remote_updated: remote.updated_at ?? '',
    });
    log(`importAll: both sides changed ${remote.sync_id} since the last sync — held for a person`);
    return;
  }

  const merged = mergeFields(local, remote, entry, outcome === 'remote' ? remote.content : local.content);
  if (outcome === 'remote') {
    // R8: deferred -> nothing changed, the base map keeps the old entry, so the retry sees 'remote' again
    if (!(await applyRemote(remote, local, merged, storage, embedder, run.relink, run.deferral))) return;
    run.result.updated_chunks++;
  } else {
    // 'same' or 'local': only the merge fields (and, for 'same', the larger version) can change here.
    const version = outcome === 'same' ? Math.max(local.version, canonicalSyncFile(remote).version) : local.version;
    if (!sameMerged(local, merged) || version !== local.version) {
      await storage.updateChunk(local.id, { ...merged, version });
      run.result.updated_chunks++;
    }
  }
  const after = (await storage.getChunk(local.id))!;
  // The base records "agreed with the file" only once the file holds it: when it already does, here; else
  // exportChunkToFile sets it after a write (a refused write leaves the base alone). 'local' always
  // re-exports: the file equals the base, so writing the database version overwrites nothing remote, and
  // it covers an export that was lost (daemon killed in the debounce, a failed write).
  if (outcome !== 'local' && sameFileModuloMergeOrder(exportChunk(after) as RawSyncChunk, remote)) run.base.setFrom(after);
  else run.reexportIds.push(after.id);
}

/** Step 5: import edge files whose endpoints both exist locally; existing edges are skipped. Returns how many files were read. */
async function importEdgeFiles(edgesDir: string, storage: IStorage, result: ImportResult, unparseable?: string[]): Promise<number> {
  const remoteEdges = readJsonDir<SyncEdgeFile>(edgesDir, undefined, unparseable);
  const existingEdges = await storage.getAllEdges();

  // Build a set of existing non-auto edge hashes for comparison
  const existingEdgeHashes = new Set<string>();
  for (const edge of existingEdges) {
    if (edge.auto_created === true || (edge.auto_created as unknown) === 'true') continue;

    // Look up sync_ids for the edge endpoints
    const fromChunk = await storage.getChunk(edge.from);
    const toChunk = await storage.getChunk(edge.to);
    if (fromChunk?.sync_id && toChunk?.sync_id) {
      const hash = computeEdgeHash(fromChunk.sync_id, edge.relation, toChunk.sync_id);
      existingEdgeHashes.add(hash);
    }
  }

  for (const [edgeHash, remoteEdge] of remoteEdges) {
    if (existingEdgeHashes.has(edgeHash)) continue;

    // Map sync_ids to local chunk IDs
    const fromChunk = await storage.findChunkBySyncId(remoteEdge.from_sync_id);
    const toChunk = await storage.findChunkBySyncId(remoteEdge.to_sync_id);

    if (!fromChunk || !toChunk) {
      log(`importAll: skipping edge ${edgeHash} — endpoint chunk not found`,
        { from: remoteEdge.from_sync_id, to: remoteEdge.to_sync_id });
      continue;
    }

    // Map relation name to table name
    const relTable = RELATION_TABLE_MAP[remoteEdge.relation] ?? remoteEdge.relation.toUpperCase();
    const props: Record<string, string> | undefined = remoteEdge.description
      ? { description: remoteEdge.description }
      : undefined;

    try {
      await storage.createRelation(fromChunk.id, toChunk.id, relTable, props);
      result.new_edges++;
    } catch (e) {
      log(`importAll: failed to create edge ${edgeHash}:`, e);
    }
  }
  return remoteEdges.size;
}

/** Step 6: relink new and changed chunks (the full corpus is there now). */
async function relinkChunks(run: Run, linker: Linker): Promise<void> {
  for (const chunkInfo of run.relink) {
    try {
      await linker.relinkChunk(
        chunkInfo.id,
        chunkInfo.embedding,
        undefined, // no suggested relations during import
        chunkInfo.layer ?? undefined,
        chunkInfo.domain,
        chunkInfo.bead, // links 4.3: no automatic bead-to-bead edge
      );
      run.result.relinked_chunks++;
    } catch (e) {
      log(`importAll: auto-relink failed for ${chunkInfo.id}:`, e);
    }
  }
}

/** Step 6c, R1: a merge that changed a chunk's merge fields (or a 'local' outcome) rewrites its sync file. */
async function reexportMerged(
  run: Run,
  syncDir: string,
  storage: IStorage,
  writeGuard?: () => string | null,
): Promise<{ written: string[]; refusedMarkers: string[]; refusedFormat: string | null }> {
  const out = { written: [] as string[], refusedMarkers: [] as string[], refusedFormat: null as string | null };
  for (const id of run.reexportIds) {
    try {
      const m = await storage.getChunk(id);
      if (!m?.sync_id) continue;
      const w = await exportChunkToFile(m, syncDir, { base: run.base, guard: writeGuard });
      if (w === 'written') { run.result.reexported_chunks++; out.written.push(chunkRelPath(m.sync_id)); }
      else if (w === 'refused_marker') out.refusedMarkers.push(chunkRelPath(m.sync_id));
      else if (w === 'refused_format') out.refusedFormat = writeGuard?.() ?? 'export refused';
    } catch (e) {
      log(`importAll: re-export of merged fields failed for ${id}:`, e);
    }
  }
  return out;
}

/**
 * Delta import (spec R0-R3, R7): read sync files, compare each with the local DB and the base map
 * (what this database last agreed with the file on), apply changes.
 *
 * Per file, `decide(db, file, base)`:
 *   same      -> only merge fields (and the larger version) can change
 *   local     -> this database changed it since the last sync: keep it; the import re-exports it (file == base, so nothing remote is overwritten)
 *   remote    -> take the file (content/metadata; learning counters stay local)
 *   conflict  -> both moved: held for a person (.conflicts.json), nothing imported, nothing written
 * A chunk with no local twin is created. A chunk whose file is gone is deleted only when this
 * database has not changed it since it last synced; otherwise it is kept and held (kind 'delete').
 * Edges are imported, attachments rebuilt, new/changed chunks relinked, merged values re-exported.
 *
 * R8: a chunk whose embedding fails is deferred (not created, not updated, not deleted, not exported),
 * listed in `sync/.status.json` and `result.deferred`, and retried by `retryDeferred`. An import that
 * throws is recorded as `import_failed`.
 */
export async function importAll(
  syncDir: string,
  storage: IStorage,
  embedder: Embedder,
  linker: Linker,
  config: KnowledgeConfig,
  opts: ImportOptions = {},
): Promise<ImportResult> {
  return recordingFailure(syncDir, () => importAllRun(syncDir, storage, embedder, linker, config, opts));
}

async function importAllRun(
  syncDir: string,
  storage: IStorage,
  embedder: Embedder,
  linker: Linker,
  config: KnowledgeConfig,
  opts: ImportOptions = {},
): Promise<ImportResult> {
  const chunksDir = join(syncDir, 'chunks');
  const edgesDir = join(syncDir, 'edges');
  const manifestPath = join(syncDir, 'manifest.json');

  // 1. Read manifest
  const manifest = readJsonFile<SyncManifest>(manifestPath);
  if (!manifest) {
    log('importAll: no manifest found, treating as initial import');
  }

  // 2. Scan sync/chunks/ — read all chunk files
  // Delete-by-absence is only safe for files that are truly absent: every chunks/*.json
  // filename (= sync_id) is "present" even when it fails to parse (git conflict markers,
  // truncated write) or has no content, and an unparseable file blocks the delete pass.
  const run = await newRun(storage);
  const present = new Set<string>();
  const unparseable: string[] = [];
  const remoteSyncChunks = readJsonDir<RawSyncChunk>(chunksDir, present, unparseable);
  log(`importAll: found ${remoteSyncChunks.size} sync chunk files`);
  // Decision 4: a pending export shields its chunk only when the chunk was never synced.
  for (const sid of opts.protectSyncIds ?? []) if (!run.base.get(sid)) present.add(sid);

  // 3. Process each remote sync chunk. With onProgress, the chunks to compute are counted first: a file whose sync_id has
  // no local chunk or whose local text hashes differently (a step bead is never embedded, so it is out).
  const progress = opts.onProgress;
  const toCompute = new Set<string>();
  if (progress) {
    for (const [fileKey, rawChunk] of remoteSyncChunks) {
      const remote = normalizeSyncChunk(fileKey, rawChunk);
      if (!remote || ((remote.tags ?? []).includes(STEP_TAG) && !!remote.issue_ref)) continue;
      const local = await storage.findChunkBySyncId(remote.sync_id);
      if (!local || computeContentHash(local.content) !== remote.content_hash) toCompute.add(remote.sync_id);
    }
  }
  let done = 0;
  let firstVectorAt: number | undefined;
  const report = (phase: ImportProgress['phase']): void => progress?.({ phase, done, total: toCompute.size, firstVectorAt });
  report('importing');
  // Items of a stopped import: noted before relinking, relinked now with this run's own.
  const note = new RelinkNote(syncDir);
  const noteReadable = note.load();
  await addNotedRelinks(run, note, storage, noteReadable);
  for (const [fileKey, rawChunk] of remoteSyncChunks) {
    const remote = normalizeSyncChunk(fileKey, rawChunk);
    if (!remote) continue;
    present.add(remote.sync_id);
    const counted = toCompute.has(remote.sync_id);
    if (counted) firstVectorAt ??= Date.now();
    const relinkBefore = run.relink.length;
    await importOneFile(remote, run, storage, embedder);
    // Every chunk stored by step 3 is noted before the next file is read, so a stop here loses no relink.
    note.add(run.relink.slice(relinkBefore).map((r) => r.id));
    if (counted) { done++; report('importing'); }
  }

  // 4. Delete-by-absence: only a chunk this database has not changed since it last synced (R3, TR-4).
  const carried: SyncConflict[] = [];
  if (unparseable.length > 0) {
    log(`importAll: ${unparseable.length} chunk file(s) failed to parse — skipping the delete pass: ${unparseable.join(', ')}`);
    for (const old of readConflictEntries(syncDir)) {
      if (old.kind !== 'delete' || present.has(old.sync_id)) continue;
      if (await storage.findChunkBySyncId(old.sync_id)) carried.push(old);
    }
  } else {
    for (const localChunk of await storage.listChunks({}, ALL_ITEMS)) {  // every chunk: a removed one past 10,000 is judged too
      // Skip chunks without sync_id (legacy or operational)
      if (!localChunk.sync_id) continue;
      // Skip operational/entity-index layers (not synced)
      if (localChunk.layer === 'operational' || localChunk.layer === 'entity-index') continue;
      if (present.has(localChunk.sync_id)) continue;
      const entry = run.base.get(localChunk.sync_id);
      if (entry && entry.h === chunkHash(localChunk)) {
        // [11] cascade: capture the chunk's attachment_refs BEFORE deletion so we can
        // ref-count-GC any bytes that become orphaned by this delete.
        const cascadeRefs = localChunk.attachment_refs ?? [];
        await storage.deleteChunk(localChunk.id);
        run.result.deleted_chunks++;
        if (cascadeRefs.length > 0) {
          const gc = await gcOrphanBytesForRefs(storage, syncDir, cascadeRefs);
          run.result.deleted_attachments += gc.rows_deleted;
          run.result.gc_attachment_bytes += gc.bytes_deleted;
        }
        run.base.drop(localChunk.sync_id);
        log(`importAll: deleted local chunk ${localChunk.id} (sync_id: ${localChunk.sync_id}) — removed from sync`);
      } else {
        run.conflicts.push({
          sync_id: localChunk.sync_id,
          kind: 'delete',
          summary: localChunk.summary,
          fields: [],
          local_updated: localChunk.updated_at,
          remote_updated: '',
        });
        log(`importAll: the file of ${localChunk.sync_id} is gone but the chunk changed here — kept, held for a person`);
      }
    }
  }

  // 5. Import edges from sync/edges/
  const unparseableEdges: string[] = [];
  const edgeFileCount = await importEdgeFiles(edgesDir, storage, run.result, unparseableEdges);
  if (unparseableEdges.length > 0) log(`importAll: ${unparseableEdges.length} edge file(s) failed to parse — those links are not imported: ${unparseableEdges.join(', ')}`);

  // 6. Re-run auto-linking for new/changed chunks (full corpus available)
  report('linking');
  await relinkChunks(run, linker);
  note.clear();

  // 6b. Import attachment byte-metadata rows (rebuild + delete-by-absence + byte GC).
  // Order-independent w.r.t. chunk import — linkage is lazy via chunk.attachment_refs.
  try {
    const attachResult = await importAttachments(syncDir, storage);
    run.result.new_attachments += attachResult.new_rows;
    run.result.deleted_attachments += attachResult.deleted_rows;
    run.result.gc_attachment_bytes += attachResult.gc_bytes;
  } catch (e) {
    log('importAll: attachment import failed (non-fatal):', e);
  }

  // 6c. R1: a merge that changed a chunk's merge fields rewrites its sync file, so git carries the merged
  // value and every machine converges. Written before last_import_at is stamped (step 7), so the import
  // gate does not mistake it for a pull.
  const re = await reexportMerged(run, syncDir, storage, opts.writeGuard);
  run.base.save();

  // 7. Update manifest with import timestamp. `self_writes` is deliberately dropped:
  // after an import every file on disk has been seen (see sync/self-writes.ts).
  const updatedManifest: SyncManifest = {
    format_version: manifest?.format_version ?? 1,
    last_export_at: manifest?.last_export_at ?? '',
    last_import_at: new Date().toISOString(),
    chunk_count: remoteSyncChunks.size,
    edge_count: edgeFileCount,
  };
  writeFileWhole(manifestPath, JSON.stringify(updatedManifest, null, 2) + '\n');

  run.result.blocked_chunks = [...run.conflicts, ...carried];
  run.result.deferred = [...run.deferral.ids];

  log(`importAll: ${run.result.new_chunks} new, ${run.result.updated_chunks} updated, ` +
    `${run.result.deleted_chunks} deleted, ${run.result.blocked_chunks.length} blocked, ` +
    `${run.result.new_edges} edges, ${run.result.relinked_chunks} relinked, ` +
    `${run.result.new_attachments} attachments (+${run.result.deleted_attachments} removed, ${run.result.gc_attachment_bytes} bytes GC'd), ` +
    `${run.result.deferred.length} deferred`);

  // 8. Persist conflicts to .conflicts.json for hook detection, and what sync could not do to .status.json
  persistConflicts(syncDir, run.result.blocked_chunks);
  refreshStatus(syncDir, {
    gitConflictAdd: [...unparseable.map((f) => `chunks/${f}`), ...unparseableEdges.map((f) => `edges/${f}`), ...re.refusedMarkers],
    ...(re.refusedFormat ? { exportRefused: re.refusedFormat } : {}),
    importDeferred: toDeferrals(run.result.deferred),   // a full import judges every file: it replaces the list
    importFailed: null,
  });

  return run.result;
}

// ============================================================
// Conflict persistence for hook detection
// ============================================================

/** .conflicts.json entries; a missing or unparseable file gives []. */
function readConflictEntries(syncDir: string): SyncConflict[] {
  const conflictsPath = join(syncDir, '.conflicts.json');
  if (!existsSync(conflictsPath)) return [];
  try {
    const arr = JSON.parse(readFileSync(conflictsPath, 'utf-8'));
    return Array.isArray(arr) ? (arr as SyncConflict[]) : [];
  } catch {
    return [];
  }
}

/**
 * Persist conflicts to .knowledge-graph/sync/.conflicts.json.
 * This file is read by the sync conflict detection hook (fast filesystem check).
 * If no conflicts, delete the file to signal "all clear".
 */
export function persistConflicts(syncDir: string, conflicts: SyncConflict[]): void {
  const conflictsPath = join(syncDir, '.conflicts.json');

  if (conflicts.length === 0) {
    // No conflicts — remove the file if it exists
    if (existsSync(conflictsPath)) {
      try {
        unlinkSync(conflictsPath);
        log('persistConflicts: removed .conflicts.json (no conflicts)');
      } catch (e) {
        log('persistConflicts: failed to remove .conflicts.json:', e);
      }
    }
    return;
  }

  // Write conflicts with detected_at timestamp
  const now = new Date().toISOString();
  const entries = conflicts.map(c => ({ ...c, detected_at: now }));

  try {
    writeFileWhole(conflictsPath, JSON.stringify(entries, null, 2) + '\n');
    log(`persistConflicts: wrote ${entries.length} conflict(s) to .conflicts.json`);
  } catch (e) {
    log('persistConflicts: failed to write .conflicts.json:', e);
  }
}

/**
 * Remove a single conflict from .conflicts.json by sync_id.
 * Supports both exact match and prefix match (e.g., first 8 chars).
 * Returns the remaining conflict count. Deletes the file if empty.
 */
export function removeConflict(syncDir: string, syncId: string): number {
  const conflictsPath = join(syncDir, '.conflicts.json');
  if (!existsSync(conflictsPath)) return 0;

  try {
    const raw = readFileSync(conflictsPath, 'utf-8');
    const conflicts = JSON.parse(raw) as Array<{ sync_id: string }>;
    // Support both exact match and prefix match (CLI may pass shortened sync_id)
    const remaining = conflicts.filter(c =>
      c.sync_id !== syncId && !c.sync_id.startsWith(syncId),
    );

    if (remaining.length === 0) {
      unlinkSync(conflictsPath);
      log(`removeConflict: removed .conflicts.json (last conflict resolved)`);
      return 0;
    }

    writeFileWhole(conflictsPath, JSON.stringify(remaining, null, 2) + '\n');
    log(`removeConflict: ${remaining.length} conflict(s) remaining after resolving ${syncId}`);
    return remaining.length;
  } catch (e) {
    log('removeConflict: failed to update .conflicts.json:', e);
    return -1;
  }
}

/**
 * `kg sync resolve <id> keep-local|accept-remote` (spec R3). `idOrPrefix` may be a unique prefix of a
 * sync_id listed in .conflicts.json (the hook prints 8 characters). Merge fields always merge (R1).
 *  edit   keep-local:    the database version written to the file (merged with the file's merge fields)
 *         accept-remote: the whole file imported through the normal update path
 *  delete keep-local:    the database version written back (the file returns)
 *         accept-remote: the chunk deleted (attachment bytes GC'd as the delete pass does)
 */
export async function resolveConflict(
  syncDir: string,
  storage: IStorage,
  embedder: Embedder,
  linker: Linker,
  idOrPrefix: string,
  action: 'keep-local' | 'accept-remote',
  opts: { writeGuard?: () => string | null } = {},
): Promise<{ sync_id: string; action: string; kind: 'edit' | 'delete'; summary: string }> {
  // A prefix must be >= 8 characters (like chunk ids); a shorter one only matches an exact sync_id.
  const hits = readConflictEntries(syncDir).filter((c) => c.sync_id === idOrPrefix || (idOrPrefix.length >= 8 && c.sync_id.startsWith(idOrPrefix)));
  if (hits.length === 0) throw new Error(`No sync conflict for "${idOrPrefix}"`);
  if (hits.length > 1) throw new Error(`"${idOrPrefix}" matches ${hits.length} sync conflicts: ${hits.map((h) => h.sync_id).join(', ')}`);
  const { sync_id: sid, kind } = hits[0];
  const base = await loadSyncBase(storage);
  const local = await storage.findChunkBySyncId(sid);
  const raw = readJsonFile<RawSyncChunk>(join(syncDir, 'chunks', `${sid}.json`));
  const file = raw ? normalizeSyncChunk(sid, raw) : null;
  const write = async (chunk: StoredChunk): Promise<void> => {
    const out = await exportChunkToFile(chunk, syncDir, { base, guard: opts.writeGuard });
    if (out === 'refused_marker') throw new Error(`chunks/${sid}.json still holds git conflict markers: resolve them in git first`);
    if (out === 'refused_format') throw new Error(opts.writeGuard?.() ?? 'export refused');
    if (out !== 'refused_empty') recordSelfWrites(syncDir, [chunkRelPath(sid)]);
  };
  if (action === 'keep-local') {
    if (!local) throw new Error(`Cannot keep-local: ${sid} is not in the local database`);
    let chunk = local;
    if (file) {
      await storage.updateChunk(local.id, { ...mergeFields(local, file, base.get(sid), local.content) });
      chunk = (await storage.getChunk(local.id))!;
    }
    await write(chunk);
  } else if (kind === 'delete') {
    if (local) {
      const refs = local.attachment_refs ?? [];
      await storage.deleteChunk(local.id);
      if (refs.length > 0) await gcOrphanBytesForRefs(storage, syncDir, refs);
    }
    base.drop(sid);
  } else {
    if (!file) throw new Error(`Cannot accept-remote: chunks/${sid}.json is missing or does not parse`);
    const relink: RelinkList = [];
    if (local) await applyRemote(file, local, mergeFields(local, file, base.get(sid), file.content), storage, embedder, relink);
    else await importNewChunk(file, storage, embedder, relink);
    for (const c of relink) {
      try { await linker.relinkChunk(c.id, c.embedding, undefined, c.layer ?? undefined, c.domain, c.bead); } catch (e) { log('resolveConflict: relink failed', e); }
    }
    const after = (await storage.findChunkBySyncId(sid))!;
    base.setFrom(after);
    if (!sameFileIgnoringUpdatedAt(exportChunk(after) as RawSyncChunk, file)) await write(after);
  }
  base.save();
  removeConflict(syncDir, sid);
  return { sync_id: sid, action, kind, summary: local?.summary ?? file?.summary ?? '' };
}

/** Add entries to .conflicts.json, replacing an earlier entry of the same sync_id (importAll rewrites the whole file; the retry adds). */
function addConflicts(syncDir: string, add: SyncConflict[]): void {
  const keep = readConflictEntries(syncDir).filter((c) => !add.some((a) => a.sync_id === c.sync_id));
  const now = new Date().toISOString();
  try {
    writeFileWhole(join(syncDir, '.conflicts.json'), JSON.stringify([...keep, ...add.map((c) => ({ ...c, detected_at: now }))], null, 2) + '\n');
  } catch (e) {
    log('addConflicts: failed to write .conflicts.json:', e);
  }
}

/**
 * R8: retry only the chunks the status file lists as deferred. An import read their files while embedding
 * failed and `last_import_at` moved on, so the import gate will not bring them back. Re-reads only those
 * files, then every edge file (index decision 10: an edge to a retried chunk is created now), relinks and
 * re-exports like an import. It does not stamp the manifest; its own writes go to the self-write ledger.
 * A listed file that is now gone or unparseable leaves the list (the next full import judges it).
 * Returns null when nothing is deferred.
 */
export async function retryDeferred(
  syncDir: string,
  storage: IStorage,
  embedder: Embedder,
  linker: Linker,
  opts: ImportOptions = {},
): Promise<ImportResult | null> {
  const ids = [...deferredIds(syncDir)];
  if (ids.length === 0) return null;
  return recordingFailure(syncDir, async () => {
    const run = await newRun(storage);
    run.deferral.attempts = 1;   // a hung Ollama must cost one embed timeout, not three, under the RPC mutex
    for (const sid of ids) {
      let raw = readJsonFile<RawSyncChunk>(join(syncDir, 'chunks', `${sid}.json`));
      let key = sid;
      if (!raw) {
        // The deferral records the sync_id field; a file whose name differs from it is found by scanning.
        for (const f of existsSync(join(syncDir, 'chunks')) ? readdirSync(join(syncDir, 'chunks')).filter((n) => n.endsWith('.json')) : []) {
          const c = readJsonFile<RawSyncChunk>(join(syncDir, 'chunks', f));
          if (c && typeof c.sync_id === 'string' && c.sync_id.trim() === sid) { raw = c; key = f.slice(0, -5); break; }
        }
      }
      const remote = raw ? normalizeSyncChunk(key, raw) : null;
      if (remote) await importOneFile(remote, run, storage, embedder);
    }
    await importEdgeFiles(join(syncDir, 'edges'), storage, run.result);
    await relinkChunks(run, linker);
    const re = await reexportMerged(run, syncDir, storage, opts.writeGuard);
    run.base.save();
    if (re.written.length > 0) recordSelfWrites(syncDir, re.written);
    if (run.conflicts.length > 0) addConflicts(syncDir, run.conflicts);
    run.result.blocked_chunks = run.conflicts;
    run.result.deferred = [...run.deferral.ids];
    refreshStatus(syncDir, {
      gitConflictAdd: re.refusedMarkers,
      ...(re.refusedFormat ? { exportRefused: re.refusedFormat } : {}),
      importDeferred: toDeferrals(run.result.deferred),
      importFailed: null,
    });
    log(`retryDeferred: ${ids.length} retried: ${run.result.new_chunks} new, ${run.result.updated_chunks} updated, ${run.result.new_edges} edges, ${run.result.deferred.length} still deferred`);
    return run.result;
  });
}

/** R8: deferred chunks are retried at most once per this many ms (spec: "today's cooldown, kept for mutating calls too"). */
export const DEFERRED_RETRY_MS = 30_000;

/** How long the Ollama probe waits before it calls Ollama down. */
export const OLLAMA_PROBE_TIMEOUT_MS = 5_000;

/**
 * A reachability check before a deferred retry embeds anything. It POSTs a tiny embed (`ping`) to
 * `<ollamaUrl>/api/embed`, not GET /api/tags: an old server after a brew upgrade answers /api/tags with 200
 * while /api/embed hangs. Up = HTTP 2xx with an `embeddings` array within the timeout. Every failure
 * (timeout DOMException, refused connection, bad body) is just `false`.
 */
export function ollamaProbe(ollamaUrl: string, model: string, timeoutMs: number = OLLAMA_PROBE_TIMEOUT_MS): () => Promise<boolean> {
  return async () => {
    try {
      const res = await fetch(`${ollamaUrl.replace(/\/+$/, '')}/api/embed`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, input: 'ping' }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) return false;
      const data = (await res.json()) as { embeddings?: unknown };
      return Array.isArray(data.embeddings);
    } catch {
      return false;   // TimeoutError is a DOMException, not an Error: no instanceof check here
    }
  };
}

/**
 * The R8 retry throttle, shared by the daemon and the two-machine fixture (index decision 2). An import
 * that deferred something counts as an attempt. The clock is read again when a retry ends, so a slow
 * failing retry is never followed at once by the next. With a `probe`, a round whose probe fails embeds
 * nothing, leaves the chunks deferred and still counts as an attempt.
 */
export class DeferredRetry {
  private last = 0;
  constructor(
    private readonly now: () => number = Date.now,
    private readonly probe?: () => Promise<boolean>,
    private readonly intervalMs: number = DEFERRED_RETRY_MS,
  ) {}

  noteImport(r: ImportResult | null): void {
    if (r && r.deferred.length > 0) this.last = this.now();
  }

  async runIfDue(syncDir: string, storage: IStorage, embedder: Embedder, linker: Linker, opts: ImportOptions = {}): Promise<ImportResult | null> {
    if (deferredIds(syncDir).size === 0) return null;
    if (this.now() - this.last < this.intervalMs) return null;
    this.last = this.now();
    try {
      if (this.probe && !(await this.probe())) {
        log('retryDeferred: Ollama probe failed, skipping this round');
        return null;
      }
      return await retryDeferred(syncDir, storage, embedder, linker, opts);
    } finally {
      this.last = this.now();
    }
  }
}

// ============================================================
// Import helpers
// ============================================================

/**
 * Validate a parsed sync chunk file and fill what can be derived. Returns null (skip,
 * logged) when the file cannot be imported safely.
 *
 * sync_id: the file is named `<sync_id>.json` by every exporter, so a file WITHOUT a
 * `sync_id` field (hand-written or hand-edited) takes its filename. Before this, such a
 * file was looked up as sync_id `undefined`, never matched, and was created as a brand-new
 * chunk with no sync_id on EVERY import — which deletion detection then skipped forever.
 * One such file in upcoz-mobile produced 2783 copies of the same chunk (2026-04..10).
 *
 * content_hash: always recomputed from `content`. The same hand-written file carried a
 * hash that did not match its content, so the chunk was re-embedded and "updated" on
 * every import; exporters always write the true hash, so this changes nothing for them.
 */
function normalizeSyncChunk(fileKey: string, raw: RawSyncChunk): RawSyncChunk | null {
  if (!raw || typeof raw !== 'object' || typeof raw.content !== 'string' || !raw.content.trim()) {
    log(`importAll: skipping sync file chunks/${fileKey}.json — no content`);
    return null;
  }
  const fieldId = typeof raw.sync_id === 'string' ? raw.sync_id.trim() : '';
  const syncId = fieldId || fileKey;
  if (!syncId) {
    log('importAll: skipping a sync chunk file with no sync_id and no usable filename');
    return null;
  }
  if (!fieldId) {
    log(`importAll: sync file chunks/${fileKey}.json has no sync_id field — using its filename`);
  } else if (fieldId !== fileKey) {
    log(`importAll: sync file chunks/${fileKey}.json carries sync_id ${fieldId} (filename mismatch) — using the field`);
  }
  const contentHash = computeContentHash(raw.content);
  if (raw.content_hash && raw.content_hash !== contentHash) {
    log(`importAll: sync file chunks/${fileKey}.json has a content_hash that does not match its content — using the computed one`);
  }
  return { ...raw, sync_id: syncId, content_hash: contentHash };
}

/**
 * Import a new chunk that does not exist in the local DB.
 * Generates a local UUID id, embeds content, creates chunk with the remote sync_id.
 * Learning fields start at defaults (local-only values). Returns the local id, or null when R8
 * deferred it (the embedding failed).
 */
async function importNewChunk(
  remote: RawSyncChunk,
  storage: IStorage,
  embedder: Embedder,
  chunksToRelink: RelinkList,
  deferral?: Deferral,
): Promise<string | null> {
  // A step bead (decision 6c0e065f) carries a placeholder vector: no model call, and never relinked.
  const step = (remote.tags ?? []).includes(STEP_TAG) && !!remote.issue_ref;
  const embedding = step ? placeholderEmbedding(remote.issue_ref as string) : await embedOrDefer(embedder, remote.content, remote.sync_id, deferral);
  if (!embedding) return null;   // R8: deferred
  const localId = remote.sync_id;   // one id per chunk: the sync file name is the id on every machine

  // Built from the canonical form so chunkHash(stored) === fileHash(file) (R0 round trip); learning
  // fields start at local defaults, unknown fields land in sync_extra (R9).
  const stored = chunkFromSyncFile(remote);
  await storage.createChunk({ ...stored, id: localId, embedding, bead_links: mergeBeadLinks([], stored.bead_links), verdicts: mergeVerdicts([], stored.verdicts, stored.content) });

  if (!step) chunksToRelink.push({ id: localId, embedding, domain: remote.domain, layer: remote.layer, bead: !!remote.issue_ref });
  log(`importAll: created new chunk ${localId} (sync_id: ${remote.sync_id})`);
  return localId;
}

/**
 * SET-UNION two attachment_refs arrays, deduplicated by sha256 ([19] cross-machine merge).
 *
 * Each element is "<sha256>|<caption>". Two machines may attach the SAME image to the
 * SAME chunk with DIFFERENT captions; the per-chunk invariant is one ref per sha, so we
 * union by sha (NOT by full string) and keep the LOCAL caption when both sides carry the
 * sha (local wins for stability), otherwise the remote one. This is NOT last-writer-wins:
 * a sha present on either side survives. Order: local refs first (stable), then
 * remote-only refs appended.
 */
function unionAttachmentRefs(local: string[] = [], remote: string[] = []): string[] {
  const shaOf = (ref: string): string => {
    const i = ref.indexOf('|');
    return i === -1 ? ref : ref.slice(0, i);
  };
  const seen = new Set<string>();
  const out: string[] = [];
  for (const ref of local) {
    const sha = shaOf(ref);
    if (seen.has(sha)) continue;
    seen.add(sha);
    out.push(ref);
  }
  for (const ref of remote) {
    const sha = shaOf(ref);
    if (seen.has(sha)) continue;
    seen.add(sha);
    out.push(ref);
  }
  return out;
}

/** Take the file's side of a chunk: the content path re-embeds, the metadata path does not. False when R8 deferred it. */
async function applyRemote(
  remote: RawSyncChunk,
  local: StoredChunk,
  merged: Merged,
  storage: IStorage,
  embedder: Embedder,
  relink: RelinkList,
  deferral?: Deferral,
): Promise<boolean> {
  if (computeContentHash(local.content) !== remote.content_hash) return importUpdatedChunk(remote, local.id, merged, storage, embedder, relink, deferral);
  await importMetadataUpdate(remote, local.id, merged, storage);
  return true;
}

/** The fields both update paths write: everything of the file except content, learning counters and merge fields. */
function remoteMetadata(remote: RawSyncChunk): Record<string, unknown> {
  const c = canonicalSyncFile(remote);
  return {
    summary: c.summary,
    domain: c.domain,
    category: c.category,
    importance: c.importance,
    layer: c.layer,
    keywords: c.keywords,
    entities: c.entities,
    tags: c.tags,
    source: c.source,
    version: c.version,
    lifecycle: c.lifecycle,
    sync_extra: extrasJson(remote),
    // kg beads fields — sync-carried (issue status/priority are shared truth)
    issue_ref: c.issue_ref,
    issue_status: c.issue_status,
    issue_priority: c.issue_priority,
    issue_approval: c.issue_approval,
  };
}

/**
 * Import an updated chunk where content has changed.
 * Re-embeds the new content, updates chunk fields.
 * Preserves local learning fields (confidence, validation_count, etc).
 * Returns false (nothing written) when R8 deferred it.
 */
async function importUpdatedChunk(
  remote: RawSyncChunk,
  localId: string,
  merged: Merged,
  storage: IStorage,
  embedder: Embedder,
  chunksToRelink: RelinkList,
  deferral?: Deferral,
): Promise<boolean> {
  const step = (remote.tags ?? []).includes(STEP_TAG) && !!remote.issue_ref;
  const embedding = step ? null : await embedOrDefer(embedder, remote.content, remote.sync_id, deferral);
  if (!step && !embedding) return false;   // R8: deferred, nothing written

  // Update content and metadata — but NOT learning fields
  await storage.updateChunk(localId, {
    content: remote.content,
    ...(embedding ? { embedding } : {}),
    ...remoteMetadata(remote),
    // R1: attachments union, bead_links latest-wins, blocked_by three-way
    ...merged,
    // Do NOT update: confidence, validation_count, refutation_count,
    //   access_count, last_validated_at — these are local-only
  });

  if (embedding) chunksToRelink.push({ id: localId, embedding, domain: remote.domain, layer: remote.layer, bead: !!remote.issue_ref });
  log(`importAll: updated chunk ${localId} (sync_id: ${remote.sync_id})`);
  return true;
}

/**
 * Import metadata-only changes (summary, domain, tags, etc changed but content same).
 * Does NOT re-embed or trigger relinking.
 */
async function importMetadataUpdate(
  remote: RawSyncChunk,
  localId: string,
  merged: Merged,
  storage: IStorage,
): Promise<void> {
  await storage.updateChunk(localId, {
    ...remoteMetadata(remote),
    ...merged,
  });

  log(`importAll: metadata update for chunk ${localId} (sync_id: ${remote.sync_id})`);
}
