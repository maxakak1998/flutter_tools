#!/usr/bin/env npx tsx

/**
 * Sync data-loss regression test (source, temp KuzuDB, fake embeddings, no Ollama).
 *
 * Common root: import treats "no sync file" as "a teammate deleted it", so every path that
 * leaves a file missing (unparseable, not yet exported, overwritten) becomes a delete.
 *
 *  1. unparseable / empty chunk file must not delete its chunk or the chunk's attachment bytes
 *  2. shutdown must drain the in-flight RPC BEFORE flushing the exporter; the debounced
 *     flush must run under the RPC mutex; importAll paths must flush pending exports first
 *  4. an export must not overwrite files pulled by git but not yet imported (chunks + edges)
 *  5. knowledge_evolve's archive chunk (+ SUPERSEDES edge) must be exported
 */

import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, readdirSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { createStorage, type IStorage } from '../src/storage/interface.js';
import { EMBEDDING_DIMENSIONS } from '../src/types.js';
import * as autoExport from '../src/sync/auto-export.js';
import { exportAll } from '../src/sync/export.js';
import * as importer from '../src/sync/import.js';
import { exportAttachment } from '../src/sync/attachment-sync.js';
import { computeContentHash } from '../src/sync/format.js';
import { handleEvolve } from '../src/tools/evolve.js';
import { AsyncMutex } from '../src/async-mutex.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ZERO = new Array(EMBEDDING_DIMENSIONS).fill(0);
const embedder = { embed: async () => ZERO } as any;
const linker = { relinkChunk: async () => [] } as any;

async function seedChunk(storage: IStorage, id: string, extra: Record<string, unknown> = {}): Promise<void> {
  await storage.createChunk({
    id, sync_id: `sync-${id}`, content: `content of ${id}`, summary: `summary ${id}`,
    embedding: ZERO, source: null, category: 'fact', domain: 'test', importance: 'medium',
    layer: 'core-knowledge', keywords: ['loss'], entities: [], tags: [], version: 1,
    confidence: 0.5, validation_count: 0, refutation_count: 0, last_validated_at: '',
    lifecycle: 'active', access_count: 0, ...extra,
  } as any);
}

async function withEnv(name: string, fn: (storage: IStorage, syncDir: string, dir: string) => Promise<void>): Promise<void> {
  console.error(`\n📋 ${name}`);
  const dir = mkdtempSync(join(tmpdir(), 'kg-dataloss-'));
  const syncDir = join(dir, 'sync');
  mkdirSync(syncDir, { recursive: true });
  const storage = await createStorage('kuzu', join(dir, 'data', 'knowledge'));
  try {
    await fn(storage, syncDir, dir);
  } catch (e) {
    console.error(`  💥 ${name}: ${e instanceof Error ? e.stack : e}`);
    failed++;
  } finally {
    await storage.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

const chunkFile = (syncDir: string, id: string) => join(syncDir, 'chunks', `sync-${id}.json`);

// ---------------------------------------------------------------- BUG 1
async function bug1(storage: IStorage, syncDir: string, dir: string): Promise<void> {
  const sha = 'a'.repeat(64);
  const bytesDir = join(dir, 'attachments');
  mkdirSync(bytesDir, { recursive: true });
  writeFileSync(join(bytesDir, `${sha}.png`), 'png-bytes');
  await storage.createAttachment({ sha256: sha, filename: 'x.png', mime: 'image/png', size_bytes: 9 });
  await seedChunk(storage, 'c1', { attachment_refs: [`${sha}|evidence`] });
  await seedChunk(storage, 'c2');
  await seedChunk(storage, 'c3');
  await exportAll(storage, syncDir);
  exportAttachment((await storage.getAttachment(sha))!, syncDir);
  await importer.importAll(syncDir, storage, embedder, linker, {} as any);

  // c1: git conflict markers (unparseable). c2: valid JSON but empty content.
  writeFileSync(chunkFile(syncDir, 'c1'), '<<<<<<< HEAD\n{"sync_id":"sync-c1"}\n=======\n{}\n>>>>>>> branch\n');
  const c2 = JSON.parse(readFileSync(chunkFile(syncDir, 'c2'), 'utf-8'));
  writeFileSync(chunkFile(syncDir, 'c2'), JSON.stringify({ ...c2, content: '' }));
  // c3 is genuinely deleted by a "teammate".
  rmSync(chunkFile(syncDir, 'c3'));

  const r = await importer.importAll(syncDir, storage, embedder, linker, {} as any);
  assert((await storage.getChunk('c1')) !== null, 'chunk with an unparseable sync file is NOT deleted', JSON.stringify(r));
  assert((await storage.getChunk('c2')) !== null, 'chunk with an empty-content sync file is NOT deleted');
  assert(existsSync(join(bytesDir, `${sha}.png`)) && (await storage.getAttachment(sha)) !== null, 'its attachment bytes + row survive');
  assert((await storage.getChunk('c3')) !== null, 'delete pass is skipped while any file failed to parse', JSON.stringify(r));

  // Repair c1: the genuine deletion of c3 now applies.
  writeFileSync(chunkFile(syncDir, 'c1'), JSON.stringify({ ...c2, sync_id: 'sync-c1', content: 'content of c1', content_hash: computeContentHash('content of c1') }));
  writeFileSync(chunkFile(syncDir, 'c2'), JSON.stringify(c2));
  const r2 = await importer.importAll(syncDir, storage, embedder, linker, {} as any);
  assert((await storage.getChunk('c3')) === null && r2.deleted_chunks === 1, 'once all files parse, a real deletion still deletes', JSON.stringify(r2));
}

// ---------------------------------------------------------------- BUG 2
async function bug2Shutdown(storage: IStorage, syncDir: string): Promise<void> {
  await seedChunk(storage, 'c1');
  const exporter = autoExport.createAutoExporter(storage, syncDir);
  const mutex = new AsyncMutex();
  // An in-flight write handler that finishes AFTER shutdown has started.
  const handler = mutex.runExclusive(async () => { await sleep(150); exporter.queueChunkExport('c1'); });
  await autoExport.drainAndFlush(exporter, (fn) => mutex.runExclusive(fn), 3000);
  await handler;
  assert(existsSync(chunkFile(syncDir, 'c1')), 'a write handler finishing during shutdown still gets its sync file');
}

async function bug2TimerUnderMutex(storage: IStorage, syncDir: string): Promise<void> {
  await seedChunk(storage, 'c1');
  const mutex = new AsyncMutex();
  const exporter = autoExport.createAutoExporter(storage, syncDir, { runExclusive: (fn: any) => mutex.runExclusive(fn) });
  // An import (holds the mutex) is running while an export gets queued.
  const busy = mutex.runExclusive(async () => { exporter.queueChunkExport('c1'); await sleep(500); });
  await sleep(380); // debounce (250ms) has fired, mutex still held
  assert(!existsSync(chunkFile(syncDir, 'c1')), 'debounced flush waits for the RPC mutex (does not write mid-import)');
  await busy;
  await sleep(300);
  assert(existsSync(chunkFile(syncDir, 'c1')), 'and runs once the mutex is free');
  exporter.destroy();
}

async function bug2ImportFlushesFirst(storage: IStorage, syncDir: string): Promise<void> {
  await seedChunk(storage, 'c1');
  await exportAll(storage, syncDir);
  await importer.importAll(syncDir, storage, embedder, linker, {} as any);
  await seedChunk(storage, 'c9'); // new local chunk, export still pending in the debounce window
  const exporter = autoExport.createAutoExporter(storage, syncDir);
  exporter.queueChunkExport('c9');
  await (importer as any).importAllFlushed(exporter, syncDir, storage, embedder, linker, {} as any);
  exporter.destroy();
  assert((await storage.getChunk('c9')) !== null, 'import started inside the debounce window does not delete the pending chunk');
  assert(existsSync(chunkFile(syncDir, 'c9')), 'and its sync file was written first');
}

// ---------------------------------------------------------------- BUG 4
async function bug4(storage: IStorage, syncDir: string): Promise<void> {
  await seedChunk(storage, 'c1');
  await seedChunk(storage, 'c2');
  await exportAll(storage, syncDir);
  await importer.importAll(syncDir, storage, embedder, linker, {} as any);
  await sleep(30);

  // "git pull": c1 edited by a teammate, new chunk p1, new edge c2 -> p1.
  const c1 = JSON.parse(readFileSync(chunkFile(syncDir, 'c1'), 'utf-8'));
  writeFileSync(chunkFile(syncDir, 'c1'), JSON.stringify({ ...c1, summary: 'pulled edit' }));
  const p1 = { ...c1, sync_id: 'sync-p1', content: 'pulled new', content_hash: computeContentHash('pulled new'), summary: 'pulled new' };
  writeFileSync(chunkFile(syncDir, 'p1'), JSON.stringify(p1));
  mkdirSync(join(syncDir, 'edges'), { recursive: true });
  writeFileSync(join(syncDir, 'edges', 'pulled-edge.json'), JSON.stringify({ from_sync_id: 'sync-c2', to_sync_id: 'sync-p1', relation: 'depends_on', created_at: new Date().toISOString() }));

  // Local activity that never triggers the 30s auto-import (issue_*/decision/attachment).
  await seedChunk(storage, 'c9');
  const exporter = autoExport.createAutoExporter(storage, syncDir, {
    beforeWrite: (protect: Set<string>) => importer.importIfNewer(syncDir, storage, embedder, linker, {} as any, { protectSyncIds: protect }).then(() => undefined),
  });
  exporter.queueChunkExport('c1'); // e.g. an attachment bump re-exports c1 with the OLD local summary
  exporter.queueChunkExport('c9'); // brand-new local chunk with no file yet
  exporter.queueEdgeRefresh();
  await exporter.flush();
  exporter.destroy();

  const c1After = JSON.parse(readFileSync(chunkFile(syncDir, 'c1'), 'utf-8'));
  assert(c1After.summary === 'pulled edit', 'export does not overwrite a pulled-but-unimported chunk file', `summary=${c1After.summary}`);
  assert((await storage.getChunk('c1'))?.summary === 'pulled edit', 'the pulled edit reached the local DB');
  assert((await storage.findChunkBySyncId('sync-p1')) !== null, 'pulled new chunk was imported');
  const edgeFiles = readdirSync(join(syncDir, 'edges')).map((f) => JSON.parse(readFileSync(join(syncDir, 'edges', f), 'utf-8')));
  assert(edgeFiles.some((e) => e.from_sync_id === 'sync-c2' && e.to_sync_id === 'sync-p1'), 'edge refresh keeps the pulled-but-unimported edge', `edges=${edgeFiles.length}`);
  assert((await storage.getChunk('c9')) !== null && existsSync(chunkFile(syncDir, 'c9')), 'the pre-import import does not delete a pending new local chunk');
}

// ---------------------------------------------------------------- BUG 5
async function bug5(storage: IStorage, syncDir: string): Promise<void> {
  await seedChunk(storage, 'c1');
  await exportAll(storage, syncDir);
  await importer.importAll(syncDir, storage, embedder, linker, {} as any);

  const ev = await handleEvolve(storage, embedder, linker, 'c1', 'evolved content', undefined, 'test');
  const exporter = autoExport.createAutoExporter(storage, syncDir);
  autoExport.queueEvolveExports(exporter, ev);
  await exporter.flush();
  exporter.destroy();

  const archive = await storage.getChunk(ev.superseded_id);
  assert(!!archive?.sync_id && existsSync(join(syncDir, 'chunks', `${archive!.sync_id}.json`)), 'archive chunk has a sync file');
  const edges = readdirSync(join(syncDir, 'edges')).map((f) => JSON.parse(readFileSync(join(syncDir, 'edges', f), 'utf-8')));
  assert(edges.some((e) => e.to_sync_id === archive?.sync_id), 'SUPERSEDES edge file exported');
  const r = await importer.importAll(syncDir, storage, embedder, linker, {} as any);
  assert((await storage.getChunk(ev.superseded_id)) !== null && r.deleted_chunks === 0, 'next import does not delete the archive chunk', JSON.stringify(r));
}

async function main(): Promise<void> {
  console.error('🧪 Sync data-loss test');
  console.error('═'.repeat(50));
  await withEnv('Bug 1: unparseable / empty sync file must not delete', bug1);
  await withEnv('Bug 2a: shutdown drains the in-flight RPC before flushing', bug2Shutdown);
  await withEnv('Bug 2b: debounced flush runs under the RPC mutex', bug2TimerUnderMutex);
  await withEnv('Bug 2c: import flushes pending exports first', bug2ImportFlushesFirst);
  await withEnv('Bug 4: export must not clobber pulled-but-unimported files', bug4);
  await withEnv('Bug 5: evolve archive chunk is exported', bug5);
  console.error('═'.repeat(50));
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}
main().catch((e) => { console.error('Fatal error:', e); process.exit(1); });
