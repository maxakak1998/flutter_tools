import { join } from 'path';
import { mkdirSync, readdirSync, existsSync } from 'fs';
import { IStorage } from '../storage/interface.js';
import { log } from '../types.js';
import { exportChunkToFile, removeChunkFile, syncEdgeFiles } from './export.js';
import { loadSyncBase } from './sync-base.js';
import { readConflictIds } from './merge.js';
import { refreshStatus, readStatus, deferredIds, type ExportFailure } from './status.js';
import { exportAttachment, removeAttachmentSyncFile } from './attachment-sync.js';
import { recordSelfWrites, chunkRelPath } from './self-writes.js';

// ============================================================
// Auto-exporter interface
// ============================================================

export interface AutoExporter {
  /** Queue a chunk for export by local DB id. */
  queueChunkExport(chunkId: string): void;
  /** Queue removal of a sync file by sync_id. */
  queueChunkRemoval(syncId: string): void;
  /** Queue re-export of all manual edges. */
  queueEdgeRefresh(): void;
  /** Queue export of an attachment's byte-metadata JSON by sha256 (on add). */
  queueAttachmentExport(sha256: string): void;
  /** Queue removal of an attachment's byte-metadata JSON by sha256 (on GC/remove). */
  queueAttachmentRemoval(sha256: string): void;
  /** Local chunk ids still queued (a write refused or held). */
  pendingChunkIds(): string[];
  /** Local chunk ids whose file kept its text because the text in the database is empty; not queued. */
  emptyTextChunkIds(): string[];
  /** The message of the error with which the last flush failed to write this chunk; undefined when no error did. */
  writeError(chunkId: string): string | undefined;
  /** After an error left work queued: schedules one more flush. The daemon calls it at each call, so the next one retries. */
  retryFailed(): void;
  /** Spec 6: queue again the chunks the status file lists as not exported (a previous daemon's). Returns how many. */
  requeueFailed(): Promise<number>;
  /** Spec 6: record every chunk still queued (except held ones) in the status file's export_failed. Called before destroy. */
  persistPending(): Promise<void>;
  /** Force flush all pending exports immediately. */
  flush(): Promise<void>;
  /** Cancel pending timers and clear state. */
  destroy(): void;
}

// ============================================================
// Layers excluded from sync (same as export.ts)
// ============================================================

const EXCLUDED_LAYERS = ['operational', 'entity-index'];

// ============================================================
// Factory
// ============================================================

const DEBOUNCE_MS = 250;

export interface AutoExporterOptions {
  /** Runs a function while holding the daemon's RPC mutex (timer flushes use it). */
  runExclusive?: <T>(fn: () => Promise<T>) => Promise<T>;
  /**
   * Called before a flush writes anything. `protectSyncIds` are the sync_ids of chunks
   * about to be exported (their files may not exist yet). The daemon wires this to
   * importIfNewer so pulled-but-unimported files are merged before we overwrite them.
   */
  beforeWrite?: (protectSyncIds: Set<string>) => Promise<void>;
  /** R9: returns a refusal while this kg is older than the project; nothing is written then. */
  writeGuard?: () => string | null;
}

export function createAutoExporter(
  storage: IStorage,
  syncDir: string,
  opts: AutoExporterOptions = {},
): AutoExporter {
  const pendingExports = new Set<string>();       // local chunk IDs to export
  const pendingRemovals = new Set<string>();       // sync_ids to remove
  const pendingAttachExports = new Set<string>();  // attachment sha256s to export
  const pendingAttachRemovals = new Set<string>(); // attachment sha256s to remove
  let edgeRefreshNeeded = false;
  const emptyText = new Set<string>();             // local chunk IDs refused as 'refused_empty'
  let errorLeftWork = false;                       // an error put work back; no timer retries it by itself
  const writeErrors = new Map<string, string>();   // local chunk ID -> the error of the last flush
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let destroyed = false;

  // Spec 6 export_failed: sync_id -> entry + local id. A chunk whose write throws stays queued and is retried
  // by the next flush; no timer, a permanent EACCES would spin (index decision 3).
  const failures = new Map<string, { chunkId: string; entry: ExportFailure }>();
  function noteFailure(sid: string, chunkId: string, error: string): void {
    const prev = failures.get(sid)?.entry;
    failures.set(sid, { chunkId, entry: { sync_id: sid, error, since: prev?.since ?? new Date().toISOString(), attempts: (prev?.attempts ?? 0) + 1 } });
  }
  const failureList = (): ExportFailure[] => [...failures.values()].map((f) => f.entry);
  /** R3 conflicts and R8 deferrals: a person or the retry decides first; never written over. */
  const heldIds = (): Set<string> => new Set([...readConflictIds(syncDir), ...deferredIds(syncDir)]);

  function resetTimer(): void {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
  }

  function scheduleFlush(): void {
    if (destroyed) return;
    resetTimer();
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      // Under the RPC mutex when the daemon supplies one: an unlocked timer flush could
      // run in the middle of an import (or a handler) and race its deletes/writes.
      const run = opts.runExclusive ? opts.runExclusive(() => runFlush()) : runFlush();
      void run.catch(e => {
        log('AutoExporter: flush error:', e);
      });
    }, DEBOUNCE_MS);
  }

  /** What a flush took out of the queues and has not yet written or removed. */
  interface Work { chunks: Set<string>; removals: Set<string>; attachExports: Set<string>; attachRemovals: Set<string>; edges: boolean }

  function putBack(w: Work): void {
    for (const id of w.chunks) pendingExports.add(id);
    for (const sid of w.removals) pendingRemovals.add(sid);
    for (const sha of w.attachExports) pendingAttachExports.add(sha);
    for (const sha of w.attachRemovals) pendingAttachRemovals.add(sha);
    if (w.edges) edgeRefreshNeeded = true;
  }

  async function runFlush(): Promise<void> {
    writeErrors.clear();
    // Snapshot and clear pending sets atomically
    const left: Work = {
      chunks: new Set(pendingExports),
      removals: new Set(pendingRemovals),
      attachExports: new Set(pendingAttachExports),
      attachRemovals: new Set(pendingAttachRemovals),
      edges: edgeRefreshNeeded,
    };
    pendingExports.clear();
    pendingRemovals.clear();
    pendingAttachExports.clear();
    pendingAttachRemovals.clear();
    edgeRefreshNeeded = false;

    try {
      await write(left);
    } catch (e) {
      putBack(left); // a flush that throws loses no work
      errorLeftWork = true;
      throw e;
    }
  }

  async function write(left: Work): Promise<void> {
    const chunkIds = [...left.chunks];
    const removalSyncIds = [...left.removals];
    const attachExports = [...left.attachExports];
    const attachRemovals = [...left.attachRemovals];
    const doEdgeRefresh = left.edges;

    if (
      chunkIds.length === 0 &&
      removalSyncIds.length === 0 &&
      attachExports.length === 0 &&
      attachRemovals.length === 0 &&
      !doEdgeRefresh
    ) {
      return; // Nothing to do
    }

    // R9: an older kg never writes into a newer project, not even a removal. Everything stays queued.
    // (No scheduleFlush here: the next queue call or flush retries; a timer would spin.)
    const refusal = opts.writeGuard?.() ?? null;
    if (refusal) {
      putBack(left);
      refreshStatus(syncDir, { exportRefused: refusal });
      log(`AutoExporter: export refused — ${refusal}`);
      return;
    }

    const chunksDir = join(syncDir, 'chunks');
    const edgesDir = join(syncDir, 'edges');
    mkdirSync(chunksDir, { recursive: true });
    mkdirSync(edgesDir, { recursive: true });

    let exportedCount = 0;
    let removedCount = 0;
    // Every sync path this flush wrote or removed → the self-write ledger (manifest),
    // so the import gate does not mistake our own exports for a git pull.
    const touched: string[] = [];
    // The mtime each chunk file had right after we wrote it: the ledger records that, not the one it has when the flush ends.
    const stamps = new Map<string, number>();

    // 1. Remove pending chunk files. Done BEFORE the pre-write import below, which would
    // otherwise re-create a locally deleted chunk from its still-present file. Recorded in
    // the ledger right away so our own removal does not open the import gate.
    // A sync_id held by a conflict or a deferral keeps its removal queued: the file is the teammate's pulled
    // version, which a person or the retry has not yet judged (no timer: the next flush retries).
    const heldNow = heldIds();
    const removals = removalSyncIds.filter((sid) => !heldNow.has(sid));
    for (const sid of removalSyncIds) if (heldNow.has(sid)) pendingRemovals.add(sid);
    for (const syncId of removals) {
      try {
        await removeChunkFile(syncId, syncDir);
        left.removals.delete(syncId);
        touched.push(chunkRelPath(syncId));
        removedCount++;
      } catch (e) {
        log(`AutoExporter: failed to remove sync file for ${syncId}:`, e);
        pendingRemovals.add(syncId);
        errorLeftWork = true;
      }
    }
    if (removals.length > 0) recordSelfWrites(syncDir, touched);

    // 2. Merge pulled-but-unimported files first: an export would overwrite them, and the
    // edge refresh below deletes every edge file. Chunks about to be exported are protected
    // from the import's delete-by-absence (their files may not exist yet).
    if (opts.beforeWrite && (chunkIds.length > 0 || doEdgeRefresh || attachExports.length > 0)) {
      try {
        const protect = new Set<string>();
        for (const chunkId of chunkIds) {
          const c = await storage.getChunk(chunkId);
          if (c?.sync_id) protect.add(c.sync_id);
        }
        await opts.beforeWrite(protect);
      } catch (e) {
        // Writing now could clobber pulled files: put the work back and retry on the next flush.
        log('AutoExporter: pre-write import failed, deferring this flush:', e);
        errorLeftWork = true;
        for (const id of chunkIds) writeErrors.set(id, e instanceof Error ? e.message : String(e));
        for (const id of chunkIds) pendingExports.add(id);
        for (const sha of attachExports) pendingAttachExports.add(sha);
        for (const sha of attachRemovals) pendingAttachRemovals.add(sha);
        if (doEdgeRefresh) edgeRefreshNeeded = true;
        return;
      }
    }

    // The base map is read AFTER the pre-write import, which saved its own changes to it.
    const base = await loadSyncBase(storage);
    for (const sid of removals) base.drop(sid);
    const held = heldIds();
    const markers: string[] = [];

    // 3. Export pending chunks
    for (const chunkId of chunkIds) {
      let sid = '';
      left.chunks.delete(chunkId); // every outcome below, the catch too, keeps it queued where it must stay
      emptyText.delete(chunkId);
      try {
        const chunk = await storage.getChunk(chunkId);
        if (!chunk) {
          log(`AutoExporter: chunk ${chunkId} not found, skipping export`);
          for (const [s, f] of failures) if (f.chunkId === chunkId) failures.delete(s);
          continue;
        }
        // Skip excluded layers
        if (EXCLUDED_LAYERS.includes(chunk.layer ?? '')) continue;
        // Skip chunks without sync_id
        if (!chunk.sync_id) {
          log(`AutoExporter: chunk ${chunkId} has no sync_id, skipping export`);
          continue;
        }
        sid = chunk.sync_id;
        if (held.has(sid)) { pendingExports.add(chunkId); continue; }
        const out = await exportChunkToFile(chunk, syncDir, { base, stamps });
        if (out === 'written') { touched.push(chunkRelPath(sid)); exportedCount++; failures.delete(sid); }
        else if (out === 'unchanged') failures.delete(sid);
        else if (out === 'refused_empty') { failures.delete(sid); emptyText.add(chunkId); }
        else if (out === 'refused_marker') { pendingExports.add(chunkId); markers.push(chunkRelPath(sid)); }
      } catch (e) {
        // Spec 6: never dropped; kept queued (and so protected from the import's delete pass) and reported.
        log(`AutoExporter: failed to export chunk ${chunkId}, kept queued:`, e);
        pendingExports.add(chunkId);
        errorLeftWork = true;
        writeErrors.set(chunkId, e instanceof Error ? e.message : String(e));
        if (sid) noteFailure(sid, chunkId, writeErrors.get(chunkId)!);
      }
    }

    // 4. Edge files (R6): only missing files are written, dangling ones removed
    if (doEdgeRefresh) {
      try {
        const r = await syncEdgeFiles(storage, syncDir);
        touched.push(...r.touched);
        log(`AutoExporter: edge files in sync (${r.wanted} wanted, ${r.touched.length} touched)`);
      } catch (e) {
        log('AutoExporter: edge refresh failed:', e);
        edgeRefreshNeeded = true;
        errorLeftWork = true;
      }
      left.edges = false;
    }

    // 3b. Export / remove attachment byte-metadata JSON files.
    // On add: publish sync/attachments/<sha>.json so teammates can rebuild the row.
    // On GC/remove: drop the JSON (bytes are content-addressed & GC'd separately).
    for (const sha of attachExports) {
      left.attachExports.delete(sha);
      try {
        const row = await storage.getAttachment(sha);
        if (row) {
          exportAttachment(row, syncDir);
        } else {
          // Row already gone (e.g. immediately GC'd) — ensure no stale JSON lingers.
          removeAttachmentSyncFile(sha, syncDir);
        }
        touched.push(`attachments/${sha}.json`);
      } catch (e) {
        log(`AutoExporter: failed to export attachment ${sha.slice(0, 12)}…:`, e);
        pendingAttachExports.add(sha);
        errorLeftWork = true;
      }
    }
    for (const sha of attachRemovals) {
      left.attachRemovals.delete(sha);
      try {
        removeAttachmentSyncFile(sha, syncDir);
        touched.push(`attachments/${sha}.json`);
      } catch (e) {
        log(`AutoExporter: failed to remove attachment sync file ${sha.slice(0, 12)}…:`, e);
        pendingAttachRemovals.add(sha);
        errorLeftWork = true;
      }
    }

    base.save();

    // 5. Update manifest (+ self-write ledger)
    try {
      await updateManifest(syncDir, touched, stamps);
    } catch (e) {
      log('AutoExporter: manifest update failed:', e);
    }
    refreshStatus(syncDir, { gitConflictAdd: markers, exportRefused: null, exportFailed: failureList() });

    if (exportedCount > 0 || removedCount > 0) {
      log(`AutoExporter: exported ${exportedCount} chunks, removed ${removedCount} files`);
    }
  }

  return {
    queueChunkExport(chunkId: string): void {
      if (destroyed) return;
      pendingExports.add(chunkId);
      scheduleFlush();
    },

    queueChunkRemoval(syncId: string): void {
      if (destroyed) return;
      pendingRemovals.add(syncId);
      scheduleFlush();
    },

    queueEdgeRefresh(): void {
      if (destroyed) return;
      edgeRefreshNeeded = true;
      scheduleFlush();
    },

    queueAttachmentExport(sha256: string): void {
      if (destroyed) return;
      pendingAttachExports.add(sha256);
      // If a removal was queued for the same sha in this window, the export wins.
      pendingAttachRemovals.delete(sha256);
      scheduleFlush();
    },

    queueAttachmentRemoval(sha256: string): void {
      if (destroyed) return;
      pendingAttachRemovals.add(sha256);
      pendingAttachExports.delete(sha256);
      scheduleFlush();
    },

    pendingChunkIds(): string[] {
      return [...pendingExports];
    },

    emptyTextChunkIds(): string[] {
      return [...emptyText];
    },

    writeError(chunkId: string): string | undefined {
      return writeErrors.get(chunkId);
    },

    retryFailed(): void {
      if (!errorLeftWork) return;
      errorLeftWork = false;
      scheduleFlush();
    },

    async requeueFailed(): Promise<number> {
      let n = 0;
      for (const f of readStatus(syncDir).export_failed) {
        const c = await storage.findChunkBySyncId(f.sync_id);
        if (!c) continue;   // deleted since: nothing left to export
        failures.set(f.sync_id, { chunkId: c.id, entry: f });
        pendingExports.add(c.id);
        n++;
      }
      refreshStatus(syncDir, { exportFailed: failureList() });
      if (n > 0) scheduleFlush();
      return n;
    },

    async persistPending(): Promise<void> {
      const held = heldIds();
      const recorded = new Set([...failures.values()].map((f) => f.chunkId));
      for (const id of pendingExports) {
        if (recorded.has(id)) continue;
        const c = await storage.getChunk(id);
        if (!c?.sync_id || held.has(c.sync_id)) continue;   // index decision 4
        failures.set(c.sync_id, { chunkId: id, entry: { sync_id: c.sync_id, error: 'not written before the daemon stopped', since: new Date().toISOString(), attempts: 0 } });
      }
      refreshStatus(syncDir, { exportFailed: failureList() });
    },

    async flush(): Promise<void> {
      resetTimer();
      await runFlush();
    },

    destroy(): void {
      destroyed = true;
      resetTimer();
      pendingExports.clear();
      failures.clear();
      pendingRemovals.clear();
      pendingAttachExports.clear();
      pendingAttachRemovals.clear();
      edgeRefreshNeeded = false;
    },
  };
}

// ============================================================
// Manifest update helper
// ============================================================

async function updateManifest(syncDir: string, touched: string[], stamps: ReadonlyMap<string, number>): Promise<void> {
  const chunksDir = join(syncDir, 'chunks');
  const edgesDir = join(syncDir, 'edges');

  const chunkCount = existsSync(chunksDir)
    ? readdirSync(chunksDir).filter(f => f.endsWith('.json')).length
    : 0;
  const edgeCount = existsSync(edgesDir)
    ? readdirSync(edgesDir).filter(f => f.endsWith('.json')).length
    : 0;

  // Preserves last_import_at/format_version and merges `touched` into the ledger.
  recordSelfWrites(syncDir, touched, {
    last_export_at: new Date().toISOString(),
    chunk_count: chunkCount,
    edge_count: edgeCount,
  }, stamps);
}

// ============================================================
// Daemon-facing helpers (exported so they are unit-testable)
// ============================================================

/**
 * Shutdown sequence for the exporter: drain the in-flight RPC, flush pending exports, then destroy.
 * `runExclusive` is the RPC mutex; `timeoutMs` bounds the wait on a hung handler.
 */
export async function drainAndFlush(
  exporter: AutoExporter,
  runExclusive: <T>(fn: () => Promise<T>) => Promise<T>,
  timeoutMs: number,
): Promise<void> {
  // Drain first: an in-flight write handler queues its export when it finishes, so the
  // flush must come after it (destroy() makes every later queue call a no-op). Flushing
  // inside the mutex also keeps it from racing a handler that is queued behind.
  try {
    await Promise.race([
      runExclusive(() => exporter.flush()),
      new Promise((r) => setTimeout(r, timeoutMs)),
    ]);
  } catch (e) {
    log('drainAndFlush: flush error:', e);
  }
  // Spec 6: what is still queued (a refused or failed write) is recorded, so the loss is visible and the
  // next daemon start queues it again (requeueFailed).
  try {
    await exporter.persistPending();
  } catch (e) {
    log('drainAndFlush: recording the queue failed:', e);
  }
  exporter.destroy();
}

/** Queue everything knowledge_evolve wrote: the evolved chunk, its archive chunk and the SUPERSEDES edge. */
export function queueEvolveExports(exporter: AutoExporter, evolved: { id: string; superseded_id: string }): void {
  exporter.queueChunkExport(evolved.id);
  exporter.queueChunkExport(evolved.superseded_id);
  exporter.queueEdgeRefresh();
}
