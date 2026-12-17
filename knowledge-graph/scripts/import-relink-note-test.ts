#!/usr/bin/env npx tsx
/**
 * Import relink note and removal check (Epic knowle-gmk6t27, items am; R-2, R-3, E-2, E-3). Source via tsx, temp KuzuDB,
 * fake embedder and linker, no Ollama, no daemon.
 *   A  an import stopped in step 3 or before step 6 leaves <kgDir>/state/import-relink.json; the next import relinks
 *      the noted chunks and deletes the note; a removed chunk is dropped from it; a broken note and an unwritable note
 *      folder never stop an import
 *   B  the removal check judges every local chunk, also number 10,040 of 10,050
 * Run one part: npx tsx scripts/import-relink-note-test.ts B
 */
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, realpathSync, existsSync, unlinkSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { createStorage, type IStorage } from '../src/storage/interface.js';
import { EMBEDDING_DIMENSIONS } from '../src/types.js';
import { exportAll } from '../src/sync/export.js';
import { importAll } from '../src/sync/import.js';
import { stableStringify, computeContentHash } from '../src/sync/format.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const only = process.argv[2]?.toUpperCase();
const ZERO = new Array(EMBEDDING_DIMENSIONS).fill(0);

function input(id: string): any {
  return {
    id, sync_id: `sync-${id}`, content: `content of ${id}`, summary: `summary ${id}`,
    embedding: ZERO, source: null, category: 'fact', domain: 'test', importance: 'medium',
    layer: 'core-knowledge', keywords: ['note'], entities: [], tags: [], version: 1,
    confidence: 0.5, validation_count: 0, refutation_count: 0, last_validated_at: '',
    lifecycle: 'active', access_count: 0,
  };
}

interface Hooks { createChunk?: (n: number) => void; listChunks?: (created: number) => void }
/** The storage with a throw where a test wants the import to stop. */
function stopping(s: IStorage, h: Hooks): IStorage {
  let creates = 0;
  return new Proxy(s, {
    get(t, p) {
      const v = Reflect.get(t, p, t) as unknown;
      if (p === 'createChunk') return async (...a: unknown[]) => { creates++; h.createChunk?.(creates); return (v as Function).apply(t, a); };
      if (p === 'listChunks') return async (...a: unknown[]) => { h.listChunks?.(creates); return (v as Function).apply(t, a); };
      return typeof v === 'function' ? (v as Function).bind(t) : v;
    },
  });
}

interface Env { root: string; syncDir: string; note: string; s: IStorage; relinked: string[]; embedder: any; linker: any }
async function withEnv(name: string, fn: (e: Env) => Promise<void>): Promise<void> {
  console.error(`\n[case] ${name}`);
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'kg-relink-note-')));
  const syncDir = join(root, '.knowledge-graph', 'sync');
  mkdirSync(join(syncDir, 'chunks'), { recursive: true });
  const s = await createStorage('kuzu', join(root, '.knowledge-graph', 'data', 'knowledge'));
  const relinked: string[] = [];
  const e: Env = {
    root, syncDir, note: join(root, '.knowledge-graph', 'state', 'import-relink.json'), s, relinked,
    embedder: { embed: async () => ZERO },
    linker: { relinkChunk: async (id: string) => { relinked.push(id); return []; } },
  };
  try { await fn(e); } catch (x) { console.error(`  CRASH ${name}: ${x instanceof Error ? x.stack : x}`); failed++; }
  finally { await s.close(); rmSync(root, { recursive: true, force: true }); }
}

/** n sync files for chunks that do not exist locally yet. */
function writeFiles(e: Env, n: number): void {
  for (let i = 1; i <= n; i++) {
    const text = `remote chunk ${i}`;
    const base = input(`r${i}`);
    writeFileSync(join(e.syncDir, 'chunks', `sync-r${i}.json`), stableStringify({
      sync_id: `sync-r${i}`, content: text, content_hash: computeContentHash(text), summary: `remote ${i}`, category: 'fact', domain: 'test',
      importance: 'medium', layer: 'core-knowledge', keywords: ['note'], entities: [], tags: [], version: 1, source: null,
      created_at: base.created_at, updated_at: new Date().toISOString(),
    }) + '\n');
  }
}
const readNote = (e: Env): string[] => JSON.parse(readFileSync(e.note, 'utf-8'));
const importPlain = (e: Env, s: IStorage = e.s) => importAll(e.syncDir, s, e.embedder, e.linker, {} as any);
async function rejects(p: Promise<unknown>): Promise<boolean> { try { await p; return false; } catch { return true; } }

async function partA(): Promise<void> {
  console.error('\n📋 Part A: the relink note');
  await withEnv('stopped part-way through step 3 (after 5 of 12 files)', async (e) => {
    writeFiles(e, 12);
    const stopped = await rejects(importPlain(e, stopping(e.s, { createChunk: (n) => { if (n === 6) throw new Error('stop after five'); } })));
    assert(stopped, 'the import stopped');
    assert(existsSync(e.note), 'a note exists after the stop');
    const ids = existsSync(e.note) ? readNote(e) : [];
    assert(ids.length === 5, 'the note lists the 5 chunks written', String(ids.length));
    assert(ids.length === 5 && (await Promise.all(ids.map(id => e.s.getChunk(id)))).every(Boolean), 'every noted id is a stored chunk');
    e.relinked.length = 0;
    const r = await importPlain(e);
    assert(r.new_chunks === 7, 'the next import copies the other 7', String(r.new_chunks));
    assert(ids.length === 5 && ids.every(id => e.relinked.includes(id)), 'the next import relinks the 5 noted chunks too', `${e.relinked.length} relinked`);
    assert(r.relinked_chunks === 12, 'relinked count is 5 noted + 7 new', String(r.relinked_chunks));
    assert(!existsSync(e.note), 'the note is gone after a finished import');
  });
  await withEnv('stopped before step 4; the next import has nothing new to copy', async (e) => {
    writeFiles(e, 12);
    assert(await rejects(importPlain(e, stopping(e.s, { listChunks: (n) => { if (n > 0) throw new Error('stop before step 4'); } }))), 'the import stopped');
    const ids = existsSync(e.note) ? readNote(e) : [];
    assert(ids.length === 12, 'the note lists all 12 stored chunks', String(ids.length));
    e.relinked.length = 0;
    const r = await importPlain(e);
    assert(r.new_chunks === 0 && r.relinked_chunks === 12, 'nothing new, the 12 noted chunks are relinked', `${r.new_chunks} new, ${r.relinked_chunks} relinked`);
    assert(!existsSync(e.note), 'the note is gone');
  });
  await withEnv('a noted chunk that no longer exists is dropped', async (e) => {
    writeFiles(e, 3);
    await importPlain(e);
    mkdirSync(join(e.root, '.knowledge-graph', 'state'), { recursive: true });
    const real = (await e.s.listChunks({}, 100)).map(c => c.id)[0];
    writeFileSync(e.note, JSON.stringify([real, 'ghost-chunk-id']));
    e.relinked.length = 0;
    const r = await importPlain(e);
    assert(e.relinked.includes(real) && !e.relinked.includes('ghost-chunk-id'), 'the live noted chunk is relinked, the ghost is dropped without error', JSON.stringify(e.relinked));
    assert(r.relinked_chunks === 1 && !existsSync(e.note), 'one relinked, note removed');
  });
  await withEnv('a cut-off note: warning, every local chunk relinked once, the file kept renamed', async (e) => {
    writeFiles(e, 4);
    await importPlain(e);
    mkdirSync(join(e.root, '.knowledge-graph', 'state'), { recursive: true });
    writeFileSync(e.note, '["abc", "de');
    e.relinked.length = 0;
    const r = await importPlain(e);
    const all = (await e.s.listChunks({}, 100)).length;
    assert(r.relinked_chunks === all && all === 4, 'every local chunk is relinked once', `${r.relinked_chunks} of ${all}`);
    assert(!existsSync(e.note) && existsSync(join(e.root, '.knowledge-graph', 'state', 'import-relink.broken.json')), 'the broken file is kept as import-relink.broken.json, the note is gone');
  });
  await withEnv('a state folder that cannot be written: the import still finishes and relinks its own chunks', async (e) => {
    writeFiles(e, 6);
    writeFileSync(join(e.root, '.knowledge-graph', 'state'), 'a file where the folder should be');
    const r = await importPlain(e);
    assert(r.new_chunks === 6 && r.relinked_chunks === 6, 'six copied and six relinked', `${r.new_chunks}/${r.relinked_chunks}`);
  });
  await withEnv('the note is the project folder of the synced database', async (e) => {
    writeFiles(e, 2);
    const other = join(e.root, 'worktree', '.knowledge-graph');
    mkdirSync(other, { recursive: true });
    await rejects(importPlain(e, stopping(e.s, { listChunks: (n) => { if (n > 0) throw new Error('stop'); } })));
    assert(existsSync(e.note) && !existsSync(join(other, 'state', 'import-relink.json')), 'the note is under the database owner\'s .knowledge-graph/state, not the folder the command ran in');
  });
}

async function partB(): Promise<void> {
  console.error('\n📋 Part B: the removal check reaches every local chunk (R-3)');
  await withEnv('10,050 chunks, the file of number 10,041 is gone', async (e) => {
    const N = 10050;
    writeFiles(e, N);
    await importPlain(e); // a big first import: the base now holds every chunk
    // number 10,041 of the order the old 10,000-record listing used: it never saw this chunk
    const gone = (await e.s.listChunks({}, N + 10))[10040].sync_id!;
    unlinkSync(join(e.syncDir, 'chunks', `${gone}.json`));
    const r = await importPlain(e);
    assert((await e.s.findChunkBySyncId(gone)) === null && r.deleted_chunks === 1, 'the chunk past 10,000 is deleted', `deleted ${r.deleted_chunks}`);
    assert((await e.s.listChunks({}, N + 10)).length === N - 1, 'every other chunk is kept');
  });
}

if (!only || only === 'A') await partA();
if (!only || only === 'B') await partB();
console.error(`\n${failed ? '❌' : '✅'} import-relink-note-test: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
