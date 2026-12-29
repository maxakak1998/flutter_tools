#!/usr/bin/env npx tsx
/**
 * The search by meaning keeps finding every note (bead knowle-cmhdrps). Kuzu's vector index starts each search at the first
 * note it ever got and does nothing when a note is deleted, so after enough replaced notes it returns no row, for good. The
 * store compares the question with every stored vector instead. The expected answer of a search is computed here from the
 * stored vectors of all notes, twice: in plain arithmetic, on vectors whose distances from the question are far apart, and
 * with the engine's own function without order and limit. The engine takes an approximate square root (up to 1.53e-7 off
 * on x86-64), so the first is compared within 1e-6 and the second within 1e-9. Temp KuzuDB, fixed vectors, no Ollama,
 * no daemon.
 * Usage: npx tsx scripts/vector-scan-test.ts
 */
import { mkdtempSync, realpathSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { KuzuStorage } from '../src/storage/kuzu.js';
import { compactDatabase } from '../src/storage/compact.js';
import { handleStore } from '../src/tools/store.js';
import { Linker } from '../src/engine/linker.js';
import { EMBEDDING_DIMENSIONS } from '../src/types.js';

let passed = 0, failed = 0;
const assert = (ok: boolean, name: string, d?: string) => { if (ok) { console.error(`  ✅ ${name}`); passed++; } else { console.error(`  ❌ ${name}${d ? ` — ${d}` : ''}`); failed++; } };

const root = realpathSync(mkdtempSync(join(tmpdir(), 'kg-vector-scan-')));
let dbs = 0;
const newPath = () => join(root, `db${++dbs}`, 'knowledge');
const open = async (path = newPath()): Promise<KuzuStorage> => { const s = new KuzuStorage(path); await s.initialize(); return s; };

/** A fixed pseudo-random vector for each seed. */
function vec(seed: number): number[] {
  let x = seed * 7919 + 1;
  return Array.from({ length: EMBEDDING_DIMENSIONS }, () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648 - 0.5; });
}
/**
 * The vector of a note or a question whose answer is compared: one axis they all share and one of its own. The distance
 * between two of them is 1 - k(a) * k(b), so the distances from one question are far apart.
 */
const own = new Map<number, number>();
function apart(seed: number): number[] {
  if (!own.has(seed)) own.set(seed, own.size + 1);
  const axis = own.get(seed)!;
  const k = 1 - 0.0004 * ((axis * 389) % 1021);
  const v = new Array(EMBEDDING_DIMENSIONS).fill(0);
  v[0] = 1;
  v[axis] = Math.sqrt(1 / (k * k) - 1);
  return v;
}
/** A vector close to `base` (cosine similarity about 0.95). */
const close = (base: number[], seed: number) => vec(seed).map((v, i) => base[i] + 0.3 * v);

const fields = {
  summary: 's', source: '', category: 'fact', domain: 'scan', importance: 'medium', layer: 'core-knowledge', keywords: ['scan'],
  entities: [], tags: [], version: 1, confidence: 0.5, validation_count: 0, refutation_count: 0, last_validated_at: '', lifecycle: 'active', access_count: 0,
};
const add = (s: KuzuStorage, id: string, embedding: number[], more: Record<string, unknown> = {}) =>
  s.createChunk({ ...fields, id, sync_id: `sync-${id}`, content: `content ${id}`, embedding, ...more } as any);
const replace = (s: KuzuStorage, id: string, seed: number) => s.updateChunk(id, { embedding: apart(seed) });
/** A statement past the store's methods. */
const sql = (s: KuzuStorage, cypher: string): Promise<any[]> => (s as any).query(cypher);
const OLD_CREATE = "CALL CREATE_VECTOR_INDEX('Chunk', 'chunk_embedding_idx', 'embedding', metric := 'cosine')";
const indexes = async (s: KuzuStorage): Promise<string[]> => (await sql(s, 'CALL SHOW_INDEXES() RETURN *')).map((r) => r.index_name);
const askIndex = async (s: KuzuStorage, q: number[]): Promise<string[]> =>
  (await (s as any).queryParams("CALL QUERY_VECTOR_INDEX('Chunk', 'chunk_embedding_idx', $emb, 50) RETURN node.id AS id", { emb: q })).map((r: any) => r.id);

type Note = { id: string; e: number[] };
const stored = async (s: KuzuStorage): Promise<Note[]> =>
  (await sql(s, 'MATCH (c:Chunk) RETURN c.id AS id, c.embedding AS e')).filter((r) => r.e).map((r) => ({ id: r.id, e: r.e }));
function distance(a: number[], b: number[]): number {
  let ab = 0, aa = 0, bb = 0;
  for (let i = 0; i < a.length; i++) { ab += a[i] * b[i]; aa += a[i] * a[i]; bb += b[i] * b[i]; }
  return aa && bb ? 1 - ab / Math.sqrt(aa * bb) : 1;
}
type Hit = { id: string; distance: number };
const sorted = (l: Hit[]) => l.sort((a, b) => a.distance - b.distance || (a.id < b.id ? -1 : 1));
/** The full comparison in the test's own arithmetic. */
const plain = async (s: KuzuStorage, q: number[]): Promise<Hit[]> => sorted((await stored(s)).map((n) => ({ id: n.id, distance: distance(n.e, q) })));
/** The full comparison with the engine's function: one statement over all notes, no order, no limit. */
const engine = async (s: KuzuStorage, q: number[]): Promise<Hit[]> => sorted((await (s as any).queryParams(
  `MATCH (c:Chunk) WHERE c.embedding IS NOT NULL RETURN c.id AS id, 1 - array_cosine_similarity(c.embedding, cast($emb, 'DOUBLE[${EMBEDDING_DIMENSIONS}]')) AS distance`,
  { emb: q })) as Hit[]);
/** The smallest step between two neighbours; the plain comparison decides the order only when it is clear. */
const gap = (l: Hit[]) => Math.min(...l.slice(1).map((h, i) => h.distance - l[i].distance));

type Hits = Awaited<ReturnType<KuzuStorage['vectorSearch']>>;
const flat = (hits: Hits): Hit[] => hits.map((h) => ({ id: h.chunk.id, distance: h.distance }));
const short = (l: Hit[]) => JSON.stringify(l.slice(0, 4).map((h) => [h.id, +h.distance.toFixed(9)])) + ` (${l.length})`;
const same = (got: Hit[], want: Hit[], limit: number) =>
  got.length === want.length && got.every((h, i) => h.id === want[i].id && Math.abs(h.distance - want[i].distance) < limit);

/** `got` against what `pick` takes of both full comparisons for `q`; '' or the difference. */
async function differs(s: KuzuStorage, q: number[], got: Hit[], pick: (all: Hit[]) => Hit[]): Promise<string> {
  const mine = await plain(s, q);
  if (!(gap(mine) > 1e-5)) return `the made vectors are not apart: a step of ${gap(mine)}`;
  for (const [by, all, limit] of [['plain arithmetic', mine, 1e-6], ['the engine', await engine(s, q), 1e-9]] as const) {
    const want = pick([...all]);
    if (!same(got, want, limit)) return `against ${by}: got ${short(got)}, want ${short(want)}`;
  }
  return '';
}

/** Both searches, with the vector of each stored note and k 50, against the full comparisons; '' or the first difference. */
async function wrong(s: KuzuStorage): Promise<string> {
  for (const n of await stored(s)) {
    for (const method of ['vectorSearch', 'vectorSearchUnfiltered'] as const) {
      const hits = await s[method](n.e, 50);
      if (hits.some((h) => h.chunk.embedding.length || h.chunk.content !== `content ${h.chunk.id}`)) return `${method}: another form of the result`;
      const d = await differs(s, n.e, flat(hits), (all) => all.slice(0, 50));
      if (d) return `${method} of ${n.id}: ${d}`;
    }
  }
  return '';
}
const right = async (s: KuzuStorage, name: string) => { const w = await wrong(s); assert(!w, name, w); };

/**
 * One part on its own stores; a throw is a failed line, so every part runs. An open database reserves 8 TB of address space
 * and a process has room for only a few of them, so `fresh` closes the one before it opens the next.
 */
async function part(title: string, ids: string, job: (fresh: (path?: string) => Promise<KuzuStorage>) => Promise<void>): Promise<void> {
  console.error(`\n📋 ${title}`);
  let store: KuzuStorage | undefined;
  const fresh = async (path?: string) => {
    await store?.close();
    return (store = await open(path));
  };
  try {
    await job(fresh);
  } catch (e) {
    assert(false, `${ids}: the part threw`, e instanceof Error ? e.message : String(e));
  } finally {
    await store?.close().catch(() => {});
  }
}

await part('A: replaced and deleted notes against the full comparison', 'R-1', async (fresh) => {
  const bad: string[] = [];
  for (let r = 0; r < 10; r++) {
    const s = await fresh();
    await add(s, 'a', apart(r + 1));
    await replace(s, 'a', r + 100);
    const w = await wrong(s);
    if (w) bad.push(`database ${r}: ${w}`);
    await s.close();
  }
  assert(!bad.length, 'R-1: ten databases with one note that is replaced once', `${bad.length} of 10 differ; ${bad[0]}`);

  const rounds = await fresh();
  for (let i = 0; i < 5; i++) await add(rounds, `a${i}`, apart(i));
  for (let k = 0; k < 40; k++) await replace(rounds, `a${k % 5}`, 100 + k);
  await right(rounds, 'R-1: 5 notes, each replaced 8 times');

  const gone = await fresh();
  for (let i = 0; i < 5; i++) await add(gone, `a${i}`, apart(i));
  for (let i = 0; i < 5; i++) await gone.deleteChunk(`a${i}`);
  for (let i = 0; i < 5; i++) await add(gone, `b${i}`, apart(50 + i));
  await right(gone, 'R-1: 5 notes deleted and 5 new ones stored');

  const many = await fresh();
  for (let i = 0; i < 120; i++) await add(many, `n${i}`, apart(i));
  for (let i = 0; i < 60; i++) await replace(many, `n${i}`, 500 + i);
  await right(many, 'R-1: 120 notes of which 60 are replaced');
});

await part('B: an old database whose index is dead', 'R-2', async (fresh) => {
  const path = newPath();
  let s = await fresh(path);
  if (!(await indexes(s)).includes('chunk_embedding_idx')) await sql(s, OLD_CREATE);
  for (let i = 0; i < 5; i++) await add(s, `c${i}`, apart(i));
  let q = apart(0);
  let dead = false;
  for (let u = 0; u < 300 && !dead; u++) {
    await replace(s, `c${u % 5}`, 1000 + u);
    q = apart(1000 + u);
    dead = (await askIndex(s, q)).length === 0;
  }
  assert(dead, 'R-2: the made database holds an index for which QUERY_VECTOR_INDEX returns no row');
  await s.close();
  s = await fresh(path);
  assert((await askIndex(s, q)).length === 0 && (await indexes(s)).includes('chunk_embedding_idx'), 'R-2: after a new open the index is still there and still returns no row');
  await right(s, 'R-2: the first search on the opened file is right');
  await add(s, 'new', apart(7));
  await right(s, 'R-2: searches stay right after a new note');
  await replace(s, 'c1', 2000);
  await right(s, 'R-2: searches stay right after a replaced note');
  await s.deleteChunk('c2');
  await right(s, 'R-2: searches stay right after a deleted note');
  await s.close();
  s = await fresh(path);
  await right(s, 'R-2: searches stay right after a close and a new open');
});

await part('C: edge cases and filters', 'R-1, R-3', async (fresh) => {
  const none = await fresh();
  const empty = async () => (await none.vectorSearch(vec(1), 50)).length + (await none.vectorSearchUnfiltered(vec(1), 50)).length;
  assert((await empty()) === 0, 'E-1, R-1: no note stored, both searches give an empty list');
  await add(none, 'a', vec(1));
  await add(none, 'b', vec(2));
  await none.deleteChunk('a');
  await none.deleteChunk('b');
  assert((await empty()) === 0, 'E-1: all notes deleted, both searches give an empty list');

  const ties = await fresh();
  for (const id of ['c', 'a', 'b']) await add(ties, id, vec(3));
  for (const method of ['vectorSearch', 'vectorSearchUnfiltered'] as const) {
    const all = (await ties[method](vec(3), 50)).map((h) => h.chunk.id).join();
    const two = (await ties[method](vec(3), 2)).map((h) => h.chunk.id).join();
    assert(all === 'a,b,c' && two === 'a,b', `E-2: ${method}: notes with the same vector come in the order of their ids, also with k 2`, `${all} | ${two}`);
  }

  const bare = await fresh();
  for (let i = 0; i < 4; i++) await add(bare, `n${i}`, apart(i));
  await sql(bare, "CREATE (c:Chunk {id: 'novector', content: 'content novector', summary: 's'})");
  const got = flat(await bare.vectorSearchUnfiltered(apart(2), 50));
  const off = await differs(bare, apart(2), got, (all) => all);
  assert(!off && got.length === 4, 'E-3: a note without a vector is not in the answer, the others are, nearest first', off || short(got));

  const zero = await fresh();
  await add(zero, 'zero', new Array(EMBEDDING_DIMENSIONS).fill(0));
  await add(zero, 'other', vec(4));
  const z = flat(await zero.vectorSearchUnfiltered(vec(4), 50));
  assert(z.length === 2 && z[1].id === 'zero' && z[1].distance === 1, 'E-4: a stored vector of zeros has the distance 1', short(z));

  const big = await fresh();
  for (let i = 0; i < 3; i++) await add(big, `n${i}`, vec(i));
  const all = (await big.vectorSearch(vec(0), 1000)).map((h) => h.chunk.id);
  assert(all.length === 3 && new Set(all).size === 3, 'E-5: with k larger than the number of notes each note comes once', all.join());

  const filtered = await fresh();
  for (let i = 0; i < 12; i++) await add(filtered, `n${i}`, apart(i), { domain: i % 2 ? 'odd' : 'even' });
  const q = apart(100);
  const order = await plain(filtered, q);
  const odd = (h: { id: string }) => Number(h.id.slice(1)) % 2 === 1;
  const k = 1 + order.findIndex(odd) + 1;   // the k closest hold a note of each kind
  const want = order.slice(0, k).filter(odd);
  assert(want.length > 0 && want.length < k && want.length < order.filter(odd).length, 'R-3: the made case has fitting notes inside and outside the k closest', `k ${k}, ${want.length} inside`);
  const hits = flat(await filtered.vectorSearch(q, k, { domain: 'odd' }));
  const off3 = await differs(filtered, q, hits, (all) => all.slice(0, k).filter(odd));
  assert(!off3, 'R-3: a filter keeps the fitting ones of the k closest notes, none from outside', off3);

  console.error('\n📋 C: searches together with replacing');
  const both = await fresh();
  for (let i = 0; i < 30; i++) await add(both, `n${i}`, apart(i));
  const question = apart(200);
  const comparisons = async () => [[await plain(both, question), 1e-6], [await engine(both, question), 1e-9]] as const;
  const before = await comparisons();
  const searches: Array<Promise<Hits>> = [];
  const writes: Array<Promise<void>> = [];
  for (let i = 0; i < 20; i++) {
    searches.push(both.vectorSearchUnfiltered(question, 50));
    if (i % 4 === 0) writes.push(replace(both, `n${i / 4}`, 300 + i / 4));
  }
  const answers = await Promise.all(searches);
  await Promise.all(writes);
  const after = await comparisons();
  assert(gap(before[0][0]) > 1e-5 && gap(after[0][0]) > 1e-5, 'E-6: the made vectors are apart before and after the replacing');
  const holds = (h: Hit) => [0, 1].every((by) => [before, after].some((when) => {
    const [all, limit] = when[by];
    return Math.abs(h.distance - all.find((n) => n.id === h.id)!.distance) < limit;
  }));
  const bad = answers.map(flat).filter((a) => a.length !== 30 || new Set(a.map((h) => h.id)).size !== 30 || !a.every(holds));
  assert(!bad.length, 'E-6: 20 searches during the replacing of 5 of 30 notes each hold the 30 notes once, with old or new distances', `${bad.length} of 20 wrong; ${bad[0] && short(bad[0])}`);
});

await part('D: a new database, an old one, and compactDatabase', 'R-4', async (fresh) => {
  const work = async (s: KuzuStorage, tag: string) => {
    await add(s, `${tag}1`, apart(tag.length * 10 + 1));
    await add(s, `${tag}2`, apart(tag.length * 10 + 2));
    await replace(s, `${tag}1`, tag.length * 10 + 3);
    await s.deleteChunk(`${tag}2`);
    return wrong(s);
  };
  for (const old of [false, true]) {
    const name = old ? 'an old database with the index' : 'a new database';
    const path = newPath();
    let s = await fresh(path);
    if (old) {
      if (!(await indexes(s)).includes('chunk_embedding_idx')) await sql(s, OLD_CREATE);
      await add(s, 'first', apart(1));
      await s.close();
      s = await fresh(path);
    }
    const kept = async () => { const l = await indexes(s); return { ok: old ? l.includes('chunk_embedding_idx') : l.length === 0, l: JSON.stringify(l) }; };
    let w = await work(s, 'before');
    let i = await kept();
    assert(i.ok, `R-4: ${name}: SHOW_INDEXES ${old ? 'still lists chunk_embedding_idx' : 'gives no row'}`, i.l);
    assert(!w, `R-4: ${name}: store, replace, delete and search work before compactDatabase`, w);
    await s.close();
    const res = await compactDatabase(path);
    assert(res.ok, `R-4: ${name}: compactDatabase rebuilds it`, JSON.stringify(res));
    s = await fresh(path);
    i = await kept();
    assert(i.ok, `R-4: ${name}: SHOW_INDEXES ${old ? 'still lists chunk_embedding_idx' : 'gives no row'} after compactDatabase`, i.l);
    w = await work(s, 'afterwards');
    assert(!w, `R-4: ${name}: store, replace, delete and search work after compactDatabase`, w);
    await s.close();
  }

  const path = newPath();
  let s = await fresh(path);
  for (let i = 0; i < 6; i++) await add(s, `n${i}`, apart(i));
  await s.close();
  s = await fresh(path);
  let refused = '';
  try { await sql(s, OLD_CREATE); } catch (e) { refused = e instanceof Error ? e.message : String(e); }
  assert(!refused, 'E-7: the statement an older kg runs at each open works on a new database with notes', refused);
  const found = await askIndex(s, apart(3));
  assert(found[0] !== undefined && found.includes('n3'), 'E-7: QUERY_VECTOR_INDEX then finds the notes', found.join());
  await right(s, 'E-7: the store still searches right after that');
});

await part('E: duplicates and links after many replaced notes', 'R-5', async (fresh) => {
  const s = await fresh();
  for (let i = 0; i < 5; i++) await add(s, `a${i}`, vec(i));
  for (let k = 0; k < 40; k++) await s.updateChunk(`a${k % 5}`, { embedding: vec(100 + k) });
  const target = (await s.getChunk('a2'))!.embedding;
  const embedder = { embed: async () => close(target, 900) } as any;
  const linker = new Linker(s, embedder);
  const res = await handleStore(s, embedder, linker, 'the same thing again', { summary: 'again', keywords: ['scan'], domain: 'scan', category: 'fact', importance: 'medium' } as any);
  assert(res.duplicate_of === 'a2', 'R-5: handleStore with a vector near a stored one returns duplicate_of with its id', `duplicate_of ${res.duplicate_of}`);
  const related = close(target, 901);
  await add(s, 'related', related);
  const links = await linker.autoLink('related', related, undefined, 'core-knowledge', 'scan');
  assert(links.some((l) => l.target_id === 'a2'), 'R-5: Linker.autoLink of a new note with a related vector returns a link to it', JSON.stringify(links));
});

rmSync(root, { recursive: true, force: true });
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
