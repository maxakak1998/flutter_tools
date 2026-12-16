#!/usr/bin/env npx tsx

/**
 * Self-write ledger race (bead knowle-mpcaifm, the sync-daemon-test R2 flake): the exporter writes a chunk file, and only
 * at the end of the flush records the file's mtime in the ledger as "our own write". A teammate's pull that rewrites the file
 * in between was recorded as our own write, the import gate skipped it, and the next export overwrote the pulled edit
 * (sync-daemon-test R2: "the pulled status was lost").
 *
 * The window is made by the test, not by a sleep: the storage the exporter reads from is wrapped, and when the exporter asks
 * for the second chunk (the first file is already written, the ledger is not yet) the test rewrites the first file the way a
 * pull does. Source, temp KuzuDB, no Ollama, no daemon.
 */

import { mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, unlinkSync, utimesSync, writeFileSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { createStorage, type IStorage } from '../src/storage/interface.js';
import { EMBEDDING_DIMENSIONS } from '../src/types.js';
import { createAutoExporter } from '../src/sync/auto-export.js';
import { exportAll, exportChunkToFile } from '../src/sync/export.js';
import { captureSelfWrites, chunkRelPath } from '../src/sync/self-writes.js';
import { importAll, importPulled } from '../src/sync/import.js';
import { checkForNewerSyncFiles } from '../src/sync/sync-gate.js';
import type { SyncManifest } from '../src/sync/format.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const ZERO = new Array(EMBEDDING_DIMENSIONS).fill(0);
const embedder = { embed: async () => ZERO } as any;
const linker = { relinkChunk: async () => [] } as any;

const manifest = (syncDir: string): SyncManifest => JSON.parse(readFileSync(join(syncDir, 'manifest.json'), 'utf-8'));
const gate = (syncDir: string): boolean => { const m = manifest(syncDir); return checkForNewerSyncFiles(syncDir, m.last_import_at, m.self_writes); };

async function seedChunk(storage: IStorage, id: string): Promise<void> {
  await storage.createChunk({
    id, sync_id: `sync-${id}`, content: `content of ${id}`, summary: `summary ${id}`,
    embedding: ZERO, source: null, category: 'fact', domain: 'test', importance: 'medium',
    layer: 'core-knowledge', keywords: ['race'], entities: [], tags: [], version: 1,
    confidence: 0.5, validation_count: 0, refutation_count: 0, last_validated_at: '',
    lifecycle: 'active', access_count: 0,
  } as any);
}

/** The storage with two hooks: `onRead(id)` runs when the exporter reads that chunk, `onEdges()` when the full export asks for the edges (after all chunk files are written); both run before the answer. */
function hooked(storage: IStorage, onRead: (id: string) => void, onEdges: () => void = () => {}): IStorage {
  return new Proxy(storage, {
    get(target, prop) {
      if (prop === 'getAllEdges') return async () => { onEdges(); return target.getAllEdges(); };
      if (prop === 'getChunk') return async (id: string) => { onRead(id); return target.getChunk(id); };
      const v = (target as any)[prop];
      return typeof v === 'function' ? v.bind(target) : v;
    },
  });
}

/** What a git pull does to a file the exporter wrote: new content and a newer mtime (set, so no sleep is needed to tell it apart). */
function pullEdit(path: string): void {
  const before = statSync(path).mtimeMs;
  const c = JSON.parse(readFileSync(path, 'utf-8'));
  c.importance = 'high'; // a field the local side did not touch, like the pulled status of R2
  writeFileSync(path, JSON.stringify(c));
  const later = new Date(before + 5000);
  utimesSync(path, later, later);
}

async function main(): Promise<void> {
  console.error('🧪 Self-write ledger race');
  const dir = mkdtempSync(join(tmpdir(), 'kg-selfwrite-race-'));
  const syncDir = join(dir, 'sync');
  mkdirSync(syncDir, { recursive: true });
  const storage = await createStorage('kuzu', join(dir, 'data', 'knowledge'));
  try {
    for (const id of ['c1', 'c2']) await seedChunk(storage, id);
    await exportAll(storage, syncDir);
    await importAll(syncDir, storage, embedder, linker, {} as any); // the baseline: the gate is closed, the ledger is empty
    const c1 = join(syncDir, 'chunks', 'sync-c1.json');

    console.error('\n📋 control: a flush with nothing else happening');
    await storage.updateChunk('c1', { summary: 'summary c1 v2' });
    await storage.updateChunk('c2', { summary: 'summary c2 v2' });
    const plain = createAutoExporter(storage, syncDir);
    plain.queueChunkExport('c1'); plain.queueChunkExport('c2');
    await plain.flush();
    plain.destroy();
    assert(JSON.parse(readFileSync(c1, 'utf-8')).summary === 'summary c1 v2', 'the flush wrote the new summary');
    assert(gate(syncDir) === false, 'our own writes leave the gate closed');
    await importAll(syncDir, storage, embedder, linker, {} as any);

    console.error('\n📋 a pull rewrites a file after the exporter wrote it and before the flush ends');
    await storage.updateChunk('c1', { summary: 'summary c1 v3' });
    await storage.updateChunk('c2', { summary: 'summary c2 v3' });
    let edited = false;
    const racing = createAutoExporter(hooked(storage, (id) => {
      if (id === 'c2' && !edited) { edited = true; pullEdit(c1); } // c1 is written already, the ledger is not
    }), syncDir);
    racing.queueChunkExport('c1'); racing.queueChunkExport('c2');
    await racing.flush();
    racing.destroy();
    assert(edited, 'the hook ran between the two writes');
    assert(JSON.parse(readFileSync(c1, 'utf-8')).importance === 'high', 'the pulled edit is on disk');
    assert(gate(syncDir) === true, 'the pulled edit is not taken for our own write: the gate is open', JSON.stringify(manifest(syncDir).self_writes?.files));

    // What a user sees (R2 of sync-daemon-test): the daemon imports the pulled edit before its next write, and the next export keeps it.
    const importer = createAutoExporter(storage, syncDir);
    const imported = await importPulled(importer, syncDir, storage, embedder, linker, {} as any);
    assert(imported !== null, 'the import that runs before a write finds the pulled file');
    assert((await storage.getChunk('c1'))?.importance === 'high' && (await storage.getChunk('c1'))?.summary === 'summary c1 v3', 'the chunk holds the pulled importance and the local summary');
    await storage.updateChunk('c1', { summary: 'summary c1 v4' }); // the local write that follows
    importer.queueChunkExport('c1');
    await importer.flush();
    importer.destroy();
    const finalFile = JSON.parse(readFileSync(c1, 'utf-8'));
    assert(finalFile.importance === 'high' && finalFile.summary === 'summary c1 v4', 'the next export keeps both: the pulled importance and the local summary', JSON.stringify({ importance: finalFile.importance, summary: finalFile.summary }));

    console.error('\n📋 E-7: the full export (exportAll) with a pull after its chunk files are written');
    await storage.updateChunk('c1', { summary: 'summary c1 v7' });
    let pulledInFull = false;
    await exportAll(hooked(storage, () => {}, () => { if (!pulledInFull) { pulledInFull = true; pullEdit(c1); } }), syncDir);
    assert(pulledInFull && JSON.parse(readFileSync(c1, 'utf-8')).importance === 'high', 'E-7: the pull landed after the full export wrote c1');
    assert(manifest(syncDir).self_writes?.files?.[chunkRelPath('sync-c1')] !== statSync(c1).mtimeMs, 'E-7: the ledger of the full export does not hold the pulled file\'s mtime', JSON.stringify(manifest(syncDir).self_writes?.files));

    console.error('\n📋 E-8: a chunk queued in the flush but not written gets no new ledger entry');
    const c2Rel = chunkRelPath('sync-c2');
    await storage.updateChunk('c1', { summary: 'summary c1 v8' });
    const c2Before = manifest(syncDir).self_writes?.files?.[c2Rel];
    const partial = createAutoExporter(storage, syncDir);
    partial.queueChunkExport('c1'); partial.queueChunkExport('c2'); // c2 is unchanged: its write is skipped
    await partial.flush();
    partial.destroy();
    assert(JSON.parse(readFileSync(c1, 'utf-8')).summary === 'summary c1 v8', 'E-8: the changed chunk was written');
    assert(manifest(syncDir).self_writes?.files?.[c2Rel] === c2Before, 'E-8: the unwritten chunk keeps the ledger entry it had', JSON.stringify({ c2Before, after: manifest(syncDir).self_writes?.files?.[c2Rel] }));

    // The ledger rules around a stamp (E-4 to E-6), on the writer and on captureSelfWrites directly.
    console.error('\n📋 the stamp rules');
    const stamps = new Map<string, number>();
    const chunkNow = (await storage.getChunk('c1'))!;
    await storage.updateChunk('c1', { summary: 'summary c1 v5' });
    const first = await exportChunkToFile((await storage.getChunk('c1'))!, syncDir, { stamps });
    const stamp1 = stamps.get(chunkRelPath('sync-c1')) ?? -1;
    await storage.updateChunk('c1', { summary: 'summary c1 v6' });
    const second = await exportChunkToFile((await storage.getChunk('c1'))!, syncDir, { stamps });
    const stamp2 = stamps.get(chunkRelPath('sync-c1')) ?? -1;
    const onDisk = statSync(c1).mtimeMs;
    assert(first === 'written' && second === 'written' && chunkNow !== undefined, 'a chunk written twice in one flush is written both times');
    assert(stamp2 >= stamp1 && stamp2 === onDisk, 'E-4: the later stamp replaces the earlier one and is the file mtime right after the second write', JSON.stringify({ stamp1, stamp2, onDisk }));
    const later = new Date(onDisk + 7000);
    utimesSync(c1, later, later); // a pull after the write
    const rel = chunkRelPath('sync-c1');
    assert(captureSelfWrites(syncDir, [rel], {}, new Map([[rel, stamp2]])).files[rel] === stamp2, 'E-4: the ledger records the stamp, not the pull\'s mtime');
    assert(captureSelfWrites(syncDir, [rel], {}).files[rel] === statSync(c1).mtimeMs && statSync(c1).mtimeMs !== stamp2, 'E-5: a path with no stamp takes the mtime it has now');
    const gone = join(syncDir, 'chunks', 'sync-c2.json');
    const goneRel = chunkRelPath('sync-c2');
    unlinkSync(gone);
    assert(!(goneRel in captureSelfWrites(syncDir, [goneRel], { files: { [goneRel]: 1 }, dirs: {} } as any, new Map([[goneRel, 123]])).files), 'E-6: a file deleted before the record step is dropped, whatever its stamp');
  } catch (e) {
    console.error(`\n💥 FATAL: ${e}`);
    if (e instanceof Error) console.error(e.stack);
    failed++;
  } finally {
    await storage.close();
    rmSync(dir, { recursive: true, force: true });
  }
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

main();
