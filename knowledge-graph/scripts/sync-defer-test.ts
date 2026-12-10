#!/usr/bin/env npx tsx
/**
 * R8 in the importer (team readiness sub-project 3, task V3). Source, temp KuzuDB, fake embedders, no Ollama.
 *   A  an embedding failure defers that chunk and the rest imports; one Ollama call per run
 *   B  retryDeferred: only the deferred files, then the edges; no manifest stamp
 *   C  DeferredRetry: at most once per 30 s; an import that deferred counts as an attempt; the Ollama probe
 *   D  import_failed: an import that throws is recorded, the next one that finishes clears it
 * Run one part: npx tsx scripts/sync-defer-test.ts B
 */
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, realpathSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { createStorage, type IStorage } from '../src/storage/interface.js';
import { EMBEDDING_DIMENSIONS } from '../src/types.js';
import * as status from '../src/sync/status.js';
import { exportAll } from '../src/sync/export.js';
import { importAll, retryDeferred, DeferredRetry, DEFERRED_RETRY_MS, ollamaProbe } from '../src/sync/import.js';
import { startFakeOllama } from './fake-ollama.js';
import { stableStringify, computeContentHash, computeEdgeHash } from '../src/sync/format.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const ZERO = new Array(EMBEDDING_DIMENSIONS).fill(0);
const okEmbedder = { embed: async () => ZERO } as any;
const linker = { relinkChunk: async () => [] } as any;
const only = process.argv[2];
const tmp = (p: string) => realpathSync(mkdtempSync(join(tmpdir(), p)));
/** An embedder that always fails the way the real one does after its retries, and counts its calls. */
function failing(): { calls: number; embed: (t: string) => Promise<number[]> } {
  const e = { calls: 0, embed: async (_t: string): Promise<number[]> => { e.calls++; throw new Error('Ollama embed failed: connect ECONNREFUSED 127.0.0.1:11434'); } };
  return e;
}
/** A counting embedder that works. */
function counting(): { calls: number; embed: (t: string) => Promise<number[]> } {
  const e = { calls: 0, embed: async (_t: string): Promise<number[]> => { e.calls++; return ZERO; } };
  return e;
}

function input(id: string, extra: Record<string, unknown> = {}): any {
  return {
    id, sync_id: `sync-${id}`, content: `content of ${id}`, summary: `summary ${id}`,
    embedding: ZERO, source: null, category: 'fact', domain: 'test', importance: 'medium',
    layer: 'core-knowledge', keywords: ['defer'], entities: [], tags: [], version: 1,
    confidence: 0.5, validation_count: 0, refutation_count: 0, last_validated_at: '',
    lifecycle: 'active', access_count: 0, ...extra,
  };
}

async function withDb(prefix: string, fn: (s: IStorage, syncDir: string) => Promise<void>): Promise<void> {
  const root = tmp(prefix);
  const syncDir = join(root, '.knowledge-graph', 'sync');
  mkdirSync(join(syncDir, 'chunks'), { recursive: true });
  const s = await createStorage('kuzu', join(root, '.knowledge-graph', 'data', 'knowledge'));
  try { await fn(s, syncDir); }
  catch (e) { console.error(`  💥 ${e instanceof Error ? e.stack : e}`); failed++; }
  finally { await s.close(); rmSync(root, { recursive: true, force: true }); }
}

/**
 * Chunks u, m, o exported and imported once (base map and manifest set), then a teammate's pull:
 * u's content changed, m's summary changed, a new chunk n, an edge file n -> o.
 */
async function seed(s: IStorage, syncDir: string): Promise<void> {
  for (const id of ['u', 'm', 'o']) await s.createChunk(input(id));
  await exportAll(s, syncDir);
  await importAll(syncDir, s, okEmbedder, linker, {} as any);
  const path = (id: string) => join(syncDir, 'chunks', `sync-${id}.json`);
  const read = (id: string) => JSON.parse(readFileSync(path(id), 'utf-8'));
  const u = read('u');
  const uText = 'content of u, rewritten by a teammate';
  writeFileSync(path('u'), stableStringify({ ...u, content: uText, content_hash: computeContentHash(uText), version: u.version + 1 }) + '\n');
  const m = read('m');
  writeFileSync(path('m'), stableStringify({ ...m, summary: 'summary of m, edited by a teammate', version: m.version + 1 }) + '\n');
  const o = read('o');
  writeFileSync(path('n'), stableStringify({ ...o, sync_id: 'sync-n', content: 'content of n', content_hash: computeContentHash('content of n'), summary: 'summary n' }) + '\n');
  mkdirSync(join(syncDir, 'edges'), { recursive: true });
  writeFileSync(join(syncDir, 'edges', `${computeEdgeHash('sync-n', 'DEPENDS_ON', 'sync-o')}.json`),
    stableStringify({ from_sync_id: 'sync-n', to_sync_id: 'sync-o', relation: 'DEPENDS_ON', created_at: '2026-12-10T00:00:00.000Z' }) + '\n');
}

// ---------------------------------------------------------------- Part A
async function partA(): Promise<void> {
  console.error('\n📋 Part A: an embedding failure defers that chunk, the rest imports');
  await withDb('kg-defer-a-', async (s, syncDir) => {
    await seed(s, syncDir);
    const f = failing();
    const r = await importAll(syncDir, s, f as any, linker, {} as any);
    assert(JSON.stringify([...r.deferred].sort()) === JSON.stringify(['sync-n', 'sync-u']), 'result.deferred lists n and u', JSON.stringify(r.deferred));
    assert(f.calls === 1, 'after the first failure the rest of the run defers without calling Ollama', `calls=${f.calls}`);
    assert((await s.findChunkBySyncId('sync-n')) === null, 'the new chunk is not created');
    assert((await s.findChunkBySyncId('sync-u'))?.content === 'content of u', 'the changed chunk keeps its old content (not deleted, not half-written)');
    assert((await s.findChunkBySyncId('sync-m'))?.summary === 'summary of m, edited by a teammate', 'a metadata-only change imports without embedding');
    const st = status.readStatus(syncDir);
    assert(JSON.stringify(st.import_deferred) === JSON.stringify([{ sync_id: 'sync-n', reason: 'ollama_failed' }, { sync_id: 'sync-u', reason: 'ollama_failed' }]), 'status: import_deferred', JSON.stringify(st));
    assert((await s.getAllEdges()).length === 0, 'the edge to the deferred chunk waits');
    assert(JSON.parse(readFileSync(join(syncDir, 'manifest.json'), 'utf-8')).last_import_at !== '', 'the import finished and stamped last_import_at (advances as today)');
  });
}

// ---------------------------------------------------------------- Part B
async function partB(): Promise<void> {
  console.error('\n📋 Part B: retryDeferred');
  await withDb('kg-defer-b-', async (s, syncDir) => {
    await seed(s, syncDir);
    await importAll(syncDir, s, failing() as any, linker, {} as any);
    const manifestPath = join(syncDir, 'manifest.json');
    const stamp = JSON.parse(readFileSync(manifestPath, 'utf-8')).last_import_at;
    const f = failing();
    let r = await retryDeferred(syncDir, s, f as any, linker);
    assert(!!r && r.deferred.length === 2 && f.calls === 1, 'a retry while Ollama is still down: one call, both still deferred', JSON.stringify(r?.deferred));
    r = await retryDeferred(syncDir, s, okEmbedder, linker);
    assert(r?.new_chunks === 1 && r?.updated_chunks === 1 && r?.deferred.length === 0, 'with Ollama back: n created, u updated', JSON.stringify(r));
    assert((await s.findChunkBySyncId('sync-u'))?.content === 'content of u, rewritten by a teammate', "u has the teammate's text");
    assert(r?.new_edges === 1, 'the edge n -> o is created by the retry', JSON.stringify(r));
    assert(!existsSync(join(syncDir, '.status.json')), 'the status file is gone');
    assert(JSON.parse(readFileSync(manifestPath, 'utf-8')).last_import_at === stamp, 'the retry does not stamp the manifest');
    assert((await retryDeferred(syncDir, s, okEmbedder, linker)) === null, 'nothing deferred: null');
    const again = await importAll(syncDir, s, okEmbedder, linker, {} as any);
    assert(again.blocked_chunks.length === 0 && again.updated_chunks === 0 && again.new_chunks === 0, 'the next full import finds everything in sync (the retry set the base map)', JSON.stringify(again));
    status.refreshStatus(syncDir, { importDeferred: [{ sync_id: 'sync-gone', reason: 'ollama_failed' }] });
    r = await retryDeferred(syncDir, s, okEmbedder, linker);
    assert(!!r && r.new_chunks === 0 && status.readStatus(syncDir).import_deferred.length === 0, 'a deferred id whose file is gone leaves the list');
  });
}

// ---------------------------------------------------------------- Part C
async function partC(): Promise<void> {
  console.error('\n📋 Part C: DeferredRetry');
  await withDb('kg-defer-c-', async (s, syncDir) => {
    let t = 1_000_000;
    const dr = new DeferredRetry(() => t);
    const due = () => dr.runIfDue(syncDir, s, okEmbedder, linker);
    const defer = () => status.refreshStatus(syncDir, { importDeferred: [{ sync_id: 'sync-zz', reason: 'ollama_failed' }] });
    assert((await due()) === null, 'nothing deferred: no retry');
    defer();
    dr.noteImport({ deferred: ['sync-zz'] } as any);
    t += DEFERRED_RETRY_MS - 1;
    assert((await due()) === null && status.deferredIds(syncDir).has('sync-zz'), 'within 30 s of the deferring import: no retry');
    t += 1;
    assert((await due()) !== null && !status.deferredIds(syncDir).has('sync-zz'), 'at 30 s: the retry runs');
    defer();
    t += 10_000;
    assert((await due()) === null, 'a retry counts as an attempt too: the next waits 30 s');
    dr.noteImport({ deferred: [] } as any);
    t += 20_000;
    assert((await due()) !== null, 'an import that deferred nothing does not reset the clock');
  });
}

// ---------------------------------------------------------------- Part C2: the Ollama probe (lead ruling)
async function partP(): Promise<void> {
  console.error('\n📋 Part P: the Ollama probe before a deferred retry');
  await withDb('kg-defer-p-', async (s, syncDir) => {
    await seed(s, syncDir);
    await importAll(syncDir, s, failing() as any, linker, {} as any);   // n and u deferred
    let t = 5_000_000;
    let probes = 0;
    let up = false;
    const dr = new DeferredRetry(() => t, async () => { probes++; return up; });
    dr.noteImport({ deferred: ['sync-n', 'sync-u'] } as any);
    t += DEFERRED_RETRY_MS;
    const e1 = counting();
    const r1 = await dr.runIfDue(syncDir, s, e1 as any, linker);
    assert(r1 === null && probes === 1 && e1.calls === 0, 'probe fails: no embed call, the round is skipped', `probes=${probes} calls=${e1.calls}`);
    assert(status.deferredIds(syncDir).size === 2 && (await s.findChunkBySyncId('sync-n')) === null, 'probe fails: the chunks stay deferred');
    t += 1_000;
    const r1b = await dr.runIfDue(syncDir, s, e1 as any, linker);
    assert(r1b === null && probes === 1, 'a skipped round counts as an attempt: no probe within the next 30 s', `probes=${probes}`);
    up = true;
    t += DEFERRED_RETRY_MS;
    const e2 = counting();
    const r2 = await dr.runIfDue(syncDir, s, e2 as any, linker);
    assert(probes === 2 && e2.calls > 0 && r2?.new_chunks === 1 && r2?.updated_chunks === 1, 'probe ok: the chunks are embedded', JSON.stringify(r2));
    assert(status.deferredIds(syncDir).size === 0, 'probe ok: nothing deferred any more');
  });
}

// ---------------------------------------------------------------- Part P2: the real probe, one-attempt retry, file key
async function partP2(): Promise<void> {
  console.error('\n📋 Part P2: probe posts a tiny embed; retry embeds once; a renamed file is retried');
  const ctl = { hangEmbed: false };
  const fake = await startFakeOllama(ctl);
  try {
    assert((await ollamaProbe(fake.url, 'bge-m3')()) === true, 'probe: a normal server answers true');
    ctl.hangEmbed = true;
    const t0 = Date.now();
    const hung = await ollamaProbe(fake.url, 'bge-m3')();
    const dt = Date.now() - t0;
    assert(hung === false && dt < 6_500, '/api/tags 200 but /api/embed hangs: false within ~5 s', `hung=${hung} dt=${dt}`);
  } finally { await fake.close(); }
  const t1 = Date.now();
  assert((await ollamaProbe('http://127.0.0.1:1', 'bge-m3')()) === false && Date.now() - t1 < 2_000, 'probe: a closed port is false, fast');

  await withDb('kg-defer-p2-', async (s, syncDir) => {
    await seed(s, syncDir);
    await importAll(syncDir, s, failing() as any, linker, {} as any);
    const seen: unknown[] = [];
    const rec = { embed: async (_t: string, o?: unknown) => { seen.push(o); return ZERO; } } as any;
    await retryDeferred(syncDir, s, rec, linker);
    assert(seen.length > 0 && seen.every((o) => (o as any)?.attempts === 1), 'retryDeferred embeds with one attempt', JSON.stringify(seen));
  });

  await withDb('kg-defer-p2b-', async (s, syncDir) => {
    // LOW-1: file name differs from the sync_id inside
    const body = { ...input('q'), sync_id: 'sync-q', content: 'content of q', content_hash: computeContentHash('content of q'), version: 1 };
    const { id: _i, embedding: _e, ...rest } = body;
    writeFileSync(join(syncDir, 'chunks', 'misnamed.json'), stableStringify(rest) + '\n');
    const r0 = await importAll(syncDir, s, failing() as any, linker, {} as any);
    assert(r0.deferred.includes('sync-q'), 'misnamed file is deferred under its sync_id', JSON.stringify(r0.deferred));
    const r1 = await retryDeferred(syncDir, s, okEmbedder, linker);
    assert(r1?.new_chunks === 1 && !!(await s.findChunkBySyncId('sync-q')), 'the retry finds the file by its sync_id field and imports it', JSON.stringify(r1));
  });
}

// ---------------------------------------------------------------- Part D
async function partD(): Promise<void> {
  console.error('\n📋 Part D: import_failed');
  await withDb('kg-defer-d-', async (s, syncDir) => {
    await s.createChunk(input('a'));
    await exportAll(s, syncDir);
    const broken = new Proxy(s, {
      get(target, p) {
        if (p === 'findChunkBySyncId') return async () => { throw new Error('boom from the test'); };
        const v = (target as any)[p];
        return typeof v === 'function' ? v.bind(target) : v;
      },
    }) as IStorage;
    let threw = '';
    try { await importAll(syncDir, broken, okEmbedder, linker, {} as any); } catch (e) { threw = (e as Error).message; }
    assert(threw === 'boom from the test' && status.readStatus(syncDir).import_failed === 'boom from the test', 'an import that throws is rethrown and recorded as import_failed', threw);
    await importAll(syncDir, s, okEmbedder, linker, {} as any);
    assert(!existsSync(join(syncDir, '.status.json')), 'the next import that finishes clears it');
  });
}

async function main(): Promise<void> {
  console.error('🧪 Sync defer test');
  if (!only || only === 'A') await partA();
  if (!only || only === 'B') await partB();
  if (!only || only === 'C') await partC();
  if (!only || only === 'P') await partP();
  if (!only || only === 'P2') await partP2();
  if (!only || only === 'D') await partD();
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
}
main().catch((e) => { console.error('Fatal error:', e); process.exit(1); });
