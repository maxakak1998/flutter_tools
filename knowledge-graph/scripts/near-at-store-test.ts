#!/usr/bin/env npx tsx
/**
 * A stored decision, rule or fact shows the closest older notes, and the agent can say which one it replaces
 * (bead knowle-aut3ugg). Each check line starts with its requirement (R) or edge case (E) id.
 *   Part A: the `near` list, its size and its failures.
 *   Part B: a replaced note is not a duplicate.
 *   Part C: knowledge_link with supersedes, and each refusal.
 *   Part D: the same through a temporary daemon with scripts/fake-ollama.ts (needs `npm run build`).
 *   Part E: the words the agent reads, and their sizes.
 * A to C: temp KuzuDB, fake deterministic embedder, no Ollama, no daemon.
 * Run: npx tsx scripts/near-at-store-test.ts [A|B|C|D|E ...]   (no argument: every part)
 */
import { rmSync, realpathSync, readFileSync, readdirSync, mkdirSync, writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { randomUUID } from 'crypto';
import { createStorage, type IStorage } from '../src/storage/interface.js';
import { EMBEDDING_DIMENSIONS, type ChunkCategory, type StoreResult } from '../src/types.js';
import { Linker } from '../src/engine/linker.js';
import { Retriever } from '../src/engine/retriever.js';
import { handleQuery } from '../src/tools/query.js';
import { handleStore } from '../src/tools/store.js';
import { handleDecisionRecord } from '../src/tools/decision.js';
import { handleLifeStore } from '../src/tools/life-store.js';
import { handleEvolve } from '../src/tools/evolve.js';
import { handleLink } from '../src/tools/link.js';
import { classifyError } from '../src/client.js';
import { tempDir } from './fixtures/test-cleanup.js';
import { startTempDaemon } from './fixtures/pr-daemon.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ASK = 'Does the new note change one? Replaced whole: knowledge_link new to old, relation supersedes, with reason. A part changed: knowledge_evolve the old one, reason names the new id. All still true: nothing.';

let passed = 0;
let failed = 0;
function assert(cond: boolean, name: string, detail?: string): void {
  if (cond) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

/** Unit vector in the (0,1) plane at `deg` degrees: cosine similarity of two vectors = cos(angle between). */
function vec(deg: number): number[] {
  const v = new Array(EMBEDDING_DIMENSIONS).fill(0);
  v[0] = Math.cos((deg * Math.PI) / 180);
  v[1] = Math.sin((deg * Math.PI) / 180);
  return v;
}

/** A text's vector: the angle named by `@<deg>` in the text; 'query' is at 0, anything else at 90. */
function angleOf(t: string): number {
  if (t === 'query') return 0;
  const m = /@(-?[\d.]+)/.exec(t);
  return m ? Number(m[1]) : 90;
}

interface World {
  s: IStorage;
  linker: Linker;
  embedder: any;
  calls: { embed: number; search: number; links: number };
  /** What a test makes fail or reorder. */
  faults: { links?: boolean; search?: boolean; first?: string };
}

/** One temp database; storage and embedder are wrapped to count calls and to inject a fault. */
async function withWorld(fn: (w: World) => Promise<void>): Promise<void> {
  const root = realpathSync(tempDir('kg-near-'));
  const real = await createStorage('kuzu', join(root, 'knowledge'));
  const calls = { embed: 0, search: 0, links: 0 };
  const faults: World['faults'] = {};
  const s = new Proxy(real, {
    get(target, prop) {
      if (prop === 'vectorSearchUnfiltered') return async (e: number[], k: number) => {
        calls.search++;
        if (faults.search) throw new Error('search down');
        const hits = await target.vectorSearchUnfiltered(e, k);
        return faults.first ? [...hits].sort((a, b) => Number(b.chunk.id === faults.first) - Number(a.chunk.id === faults.first)) : hits;
      };
      if (prop === 'getSupersessionEdges') return async (ids: string[]) => {
        calls.links++;
        if (faults.links) throw new Error('links down');
        return target.getSupersessionEdges(ids);
      };
      const v = Reflect.get(target, prop);
      return typeof v === 'function' ? v.bind(target) : v;
    },
  }) as IStorage;
  const embedder = { embed: async (t: string) => { calls.embed++; return vec(angleOf(t)); } } as any;
  try {
    await fn({ s, linker: new Linker(s, embedder), embedder, calls, faults });
  } finally {
    await real.close();
    rmSync(root, { recursive: true, force: true });
  }
}

interface Seed {
  deg: number; category?: string; summary?: string; layer?: string; tags?: string[];
  lifecycle?: string; issue_ref?: string; content?: string; created_at?: string;
}

/** An older note written straight into the storage, so no store rule touches it. */
async function mk(w: World, o: Seed): Promise<string> {
  const id = randomUUID();
  await w.s.createChunk({
    id, sync_id: id, content: o.content ?? `note @${o.deg}`, summary: o.summary ?? `note at ${o.deg}`, embedding: vec(o.deg),
    source: 'test', category: o.category ?? 'rule', domain: 'near-test', importance: 'medium', layer: o.layer ?? 'core-knowledge',
    keywords: ['near'], entities: [], tags: o.tags ?? [], version: 1, confidence: 0.5, validation_count: 0,
    refutation_count: 0, last_validated_at: '', lifecycle: o.lifecycle ?? 'active', access_count: 0,
    issue_ref: o.issue_ref ?? '', ...(o.created_at ? { created_at: o.created_at } : {}),
  } as any);
  return id;
}

const replace = (w: World, newer: string, older: string) => w.s.createRelation(newer, older, 'SUPERSEDES', { reason: 'test' });

const meta = (category: ChunkCategory, summary = `a new ${category}`) =>
  ({ summary, keywords: ['near'], domain: 'near-test', category, importance: 'medium' as const });

const store = (w: World, content: string, category: ChunkCategory) => handleStore(w.s, w.embedder, w.linker, content, meta(category));
const decide = (w: World, content: string, supersedes?: string) =>
  handleDecisionRecord(w.s, w.embedder, w.linker, content, 'a new decision', 'near-test', ['near'], 'medium', supersedes, undefined);

type Near = { notes: string[]; ask: string };
const nearOf = (r: unknown): Near | undefined => (r as { near?: Near }).near;
const listed = (r: unknown): string[] => (nearOf(r)?.notes ?? []).map(n => n.split(' ')[0]);
const short = (...ids: string[]): string[] => ids.map(i => i.slice(0, 8));
const same = (a: string[], b: string[]): boolean => JSON.stringify(a) === JSON.stringify(b);

/** The answer as the client sends it (src/client.ts). */
const sent = (data: unknown): string => JSON.stringify({ ok: true, data }, null, 2);

async function partA(): Promise<void> {
  console.error('\n📋 Part A: the list at store time');

  for (const how of ['decision_record', 'knowledge_store rule', 'knowledge_store fact', 'knowledge_store decision']) {
    await withWorld(async w => {
      // 35..50 degrees: similarity 0.82..0.64, under the duplicate limit 0.88
      const b = await mk(w, { deg: 40, category: 'rule' });
      const a = await mk(w, { deg: 35, category: 'decision' });
      const d = await mk(w, { deg: 50, category: 'fact' });
      const c = await mk(w, { deg: 45, category: 'fact' });
      const r = how === 'decision_record' ? await decide(w, 'new @0') : await store(w, 'new @0', how.split(' ')[1] as ChunkCategory);
      assert(same(listed(r), short(a, b, c)), `R-1 ${how}: the three closest, closest first`, JSON.stringify(nearOf(r)) + ` d=${d.slice(0, 8)}`);
      assert(nearOf(r)?.ask === ASK, `R-5 ${how}: near.ask is the stated text`, nearOf(r)?.ask);
      assert(!('related_knowledge' in r), `R-8 ${how}: no related_knowledge`);
    });
  }

  await withWorld(async w => {
    await mk(w, { deg: 30, category: 'issue', issue_ref: 'kg-bead' });
    await mk(w, { deg: 31, category: 'decision', issue_ref: 'kg-bead2' });
    await mk(w, { deg: 32, category: 'insight' });
    await mk(w, { deg: 33, category: 'question' });
    await mk(w, { deg: 34, category: 'workflow' });
    await mk(w, { deg: 35, category: 'fact', layer: 'operational' });
    await mk(w, { deg: 36, category: 'fact', layer: 'entity-index' });
    await mk(w, { deg: 37, tags: ['archived'] });
    await mk(w, { deg: 38, lifecycle: 'refuted' });
    const replaced = await mk(w, { deg: 39 });
    const successor = await mk(w, { deg: 89 }); // below the floor
    await replace(w, successor, replaced);
    const named = await mk(w, { deg: 39.5, category: 'decision' });
    const v1 = await mk(w, { deg: 40 });
    const v2 = await mk(w, { deg: 41 });
    const v3 = await mk(w, { deg: 42 });
    await mk(w, { deg: 43 });
    const r = await decide(w, 'new @0', named);
    assert(same(listed(r), short(v1, v2, v3)), 'R-2 only current decisions, rules and facts; the note in supersedes_id is left out', JSON.stringify(nearOf(r)?.notes));
  });

  await withWorld(async w => {
    const one = await mk(w, { deg: 40 });
    const r = await decide(w, 'new @0');
    assert(same(listed(r), short(one)), 'E-1 one valid note: one line', JSON.stringify(nearOf(r)));
  });
  await withWorld(async w => {
    const one = await mk(w, { deg: 40 });
    const two = await mk(w, { deg: 45 });
    await mk(w, { deg: 42, category: 'insight' });
    const r = await decide(w, 'new @0');
    assert(same(listed(r), short(one, two)), 'E-1 two valid notes: two lines', JSON.stringify(nearOf(r)));
  });

  await withWorld(async w => {
    const above = await mk(w, { deg: 59.34 }); // similarity 0.51
    await mk(w, { deg: 60.66 }); // similarity 0.49
    const r = await decide(w, 'new @0');
    assert(same(listed(r), short(above)), 'R-3 0.51 is listed and 0.49 is not', JSON.stringify(nearOf(r)));
  });
  await withWorld(async w => {
    const twin = await mk(w, { deg: 0, category: 'decision', content: 'same text @0' });
    const r = await decide(w, 'same text @0');
    assert(same(listed(r), short(twin)), 'R-3 a decision with an older one’s text lists that one', JSON.stringify(nearOf(r)));
  });

  await withWorld(async w => {
    await mk(w, { deg: 80 });
    const r = await decide(w, 'new @0');
    assert(!('near' in r), 'R-4 no valid hit: no near key', JSON.stringify(r));
  });
  for (const category of ['insight', 'question', 'workflow'] as ChunkCategory[]) {
    await withWorld(async w => {
      await mk(w, { deg: 40 });
      const r = await store(w, `new ${category} @0`, category);
      assert(!r.duplicate_of && !('near' in r), `R-4 ${category}: no near key`, JSON.stringify(r));
    });
  }
  await withWorld(async w => {
    await mk(w, { deg: 40 });
    const bead = await handleStore(w.s, w.embedder, w.linker, 'new bead @0', meta('issue'), undefined, 0.88, 0.3, undefined, undefined, undefined, false,
      { issue_ref: 'kg-new', issue_status: 'open', issue_priority: 'p2', blocked_by: [] });
    assert(!('near' in bead), 'R-4 a bead: no near key', JSON.stringify(bead));
    assert(w.calls.search === 0 && w.calls.links === 0, 'R-7 a bead store runs no search and reads no links', JSON.stringify(w.calls));
  });
  await withWorld(async w => {
    await mk(w, { deg: 40 });
    const life = await handleLifeStore(w.s, w.embedder, w.linker, { operational: { initialScore: 5 }, dedup: { similarityThreshold: 0.88 } },
      'new lesson @0', { ...meta('fact'), tags: ['life:gotcha'] });
    assert(!('near' in life), 'R-4 life_store: no near key', JSON.stringify(life));
  });
  await withWorld(async w => {
    const old = await mk(w, { deg: 0 });
    await mk(w, { deg: 40 });
    const dup = await store(w, 'new @0', 'rule');
    assert(dup.duplicate_of === old && !('near' in dup), 'R-4 a duplicate answer: no near key', JSON.stringify(dup));
  });

  await withWorld(async w => {
    const long = `first line\nsecond line ${'x'.repeat(200)}`;
    const id = await mk(w, { deg: 40, category: 'fact', summary: long, created_at: '2026-12-10T15:30:00.000Z' });
    const exact = await mk(w, { deg: 45, category: 'decision', summary: 'y'.repeat(100), created_at: '2026-12-11T00:00:00.000Z' });
    const r = await decide(w, 'new @0');
    const notes = nearOf(r)?.notes ?? [];
    const cut = `first line second line ${'x'.repeat(200)}`.slice(0, 99) + '…';
    assert(notes[0] === `${id.slice(0, 8)} fact 2026-12-10 ${cut}`, 'R-5 E-2 one line: short id, category, date, summary cut to 100 ending in …', JSON.stringify(notes[0]));
    assert(notes[1] === `${exact.slice(0, 8)} decision 2026-12-11 ${'y'.repeat(100)}`, 'R-5 a summary of 100 characters is not cut', JSON.stringify(notes[1]));
  });

  await withWorld(async w => {
    for (const deg of [40, 45, 50]) await mk(w, { deg, category: 'decision', summary: 'word '.repeat(20) });
    const r = await decide(w, 'new @0');
    const { near, ...rest } = r as StoreResult & { near?: Near };
    const added = sent(r).length - sent(rest).length;
    assert(near?.notes.length === 3 && added <= 700, 'R-6 near with three 100-character summaries adds at most 700 characters', `added=${added}`);
  });

  for (const how of ['decision', 'rule'] as const) {
    await withWorld(async w => {
      await mk(w, { deg: 40 });
      const r = how === 'decision' ? await decide(w, 'new @0') : await store(w, 'new @0', 'rule');
      assert(!!nearOf(r), `R-7 ${how}: near is there`);
      assert(w.calls.embed === 1 && w.calls.search === 1 && w.calls.links === 1, `R-7 ${how}: one embed, one search, one read of the links`, JSON.stringify(w.calls));
    });
  }

  await withWorld(async w => {
    await mk(w, { deg: 40 });
    w.faults.links = true;
    for (const [how, r] of [['decision', await decide(w, 'new @0')], ['rule', await store(w, 'new rule @-40', 'rule')]] as const) {
      assert(!!r.id && !!(await w.s.getChunk(r.id)) && !r.duplicate_of && !('near' in r), `R-9 ${how}: links unreadable, the note is saved, no near`, JSON.stringify(r));
    }
  });
  await withWorld(async w => {
    await mk(w, { deg: 40 });
    w.faults.search = true;
    const r = await decide(w, 'new @0');
    assert(!!(await w.s.getChunk(r.id)) && !('near' in r), 'E-11 R-9 search down: the decision is saved without near', JSON.stringify(r));
    const before = (await w.s.listChunks({}, 100)).length;
    let error = '';
    try { await store(w, 'new rule @0', 'rule'); } catch (e) { error = (e as Error).message; }
    const after = (await w.s.listChunks({}, 100)).length;
    assert(error.includes('search down') && before === after, 'E-11 search down: knowledge_store of a rule fails and saves nothing', `${error} ${before}->${after}`);
  });

  await withWorld(async w => {
    const orig = await store(w, 'old claim @40', 'fact');
    await handleEvolve(w.s, w.embedder, w.linker, orig.id, 'edited claim @41', undefined, 'corrected');
    const r = await decide(w, 'new @0');
    assert(same(listed(r), short(orig.id)), 'E-7 R-2 an edited note: the live note is listed, its archive is not', JSON.stringify(nearOf(r)));
  });

  const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true })
    .flatMap(e => e.isDirectory() ? sources(join(dir, e.name)) : [join(dir, e.name)]);
  const docs = readdirSync(join(ROOT, 'docs')).filter(f => f.endsWith('.md')).map(f => join(ROOT, 'docs', f));
  const left = [...sources(join(ROOT, 'src')), ...docs, join(ROOT, 'scripts', 'regression-test.ts')]
    .filter(f => readFileSync(f, 'utf-8').includes('related_knowledge'));
  assert(left.length === 0, 'R-8 related_knowledge is gone from src/, docs/*.md and scripts/regression-test.ts', left.join(', '));
}

async function partB(): Promise<void> {
  console.error('\n📋 Part B: a replaced note is not a duplicate');

  await withWorld(async w => {
    const a = await mk(w, { deg: 0, content: 'rule A @0' });
    const b = await mk(w, { deg: 10 }); // similarity 0.985 to A's text: itself above the duplicate limit
    await replace(w, b, a);
    const nearB = await store(w, 'close to B @9', 'rule');
    assert(nearB.duplicate_of === b, 'E-9 the closest hit is B: the duplicate answer names B', JSON.stringify(nearB));
    const again = await store(w, 'rule A @0', 'rule');
    assert(!again.duplicate_of && again.id !== a && again.id !== b, 'R-13 E-9 A’s text stored again is a new note, also with B above the limit', JSON.stringify(again));
    const res = await handleQuery(new Retriever(w.s, w.embedder), 'query');
    const ids = res.chunks.map(c => c.id);
    assert(ids.includes(again.id) && !ids.includes(a), 'R-13 knowledge_query returns the new note and not A', JSON.stringify(ids));
  });

  await withWorld(async w => {
    const a = await mk(w, { deg: 0, content: 'rule A @0' });
    const b = await mk(w, { deg: 80 });
    await replace(w, b, a);
    const a2 = await mk(w, { deg: 0, content: 'rule A @0' });
    w.faults.first = a; // the search gives the replaced note before its copy
    const again = await store(w, 'rule A @0', 'rule');
    assert(again.duplicate_of === a2, 'E-13 R-13 on a tie the live copy wins: the duplicate answer names A2', JSON.stringify(again));
    assert((await w.s.listChunks({}, 100)).length === 3, 'E-13 nothing is saved');
  });

  await withWorld(async w => {
    const a = await mk(w, { deg: 0 });
    const b = await mk(w, { deg: 80 });
    await replace(w, b, a);
    w.faults.links = true;
    const above = await store(w, 'new @0', 'rule');
    assert(above.duplicate_of === a, 'E-10 links unreadable, above the limit: the duplicate answer, as before', JSON.stringify(above));
    const below = await store(w, 'new @45', 'rule');
    assert(!below.duplicate_of && !!(await w.s.getChunk(below.id)) && !('near' in below), 'E-10 links unreadable, below the limit: saved without near', JSON.stringify(below));
  });
}

type Link = (source: string, target: string, relation: string, reason?: string) => Promise<unknown>;

const supersededEdges = async (w: World) => (await w.s.getAllEdges()).filter(e => e.relation === 'supersedes').length;

/** The call must be refused with a text naming `cause`, as a validation error, and write no replacement. */
async function refused(w: World, id: string, cause: RegExp, source: string, target: string, reason?: string): Promise<void> {
  const before = await supersededEdges(w);
  let error: Error | undefined;
  try { await (handleLink as unknown as (s: IStorage, ...a: Parameters<Link>) => Promise<unknown>)(w.s, source, target, 'supersedes', reason); }
  catch (e) { error = e as Error; }
  const after = await supersededEdges(w);
  assert(!!error && error.message.startsWith('Cannot link:') && cause.test(error.message), `${id}: refused with its cause`, error?.message ?? 'accepted');
  assert(before === after, `${id}: no edge is written`, `${before}->${after}`);
  assert(!!error && classifyError(error).code === 'validation', `${id}: the code is validation`, error && classifyError(error).code);
}

const link = (w: World, source: string, target: string, relation: string, reason?: string) =>
  (handleLink as unknown as (s: IStorage, ...a: Parameters<Link>) => Promise<unknown>)(w.s, source, target, relation, reason);

async function partC(): Promise<void> {
  console.error('\n📋 Part C: replacing a note after the store');
  const OLD = '2026-12-01T09:00:00.000Z';
  const NEW = '2026-12-01T15:00:00.000Z';

  await withWorld(async w => {
    const older = await mk(w, { deg: 5, category: 'decision', created_at: OLD });
    const newer = await mk(w, { deg: 10, category: 'fact', created_at: NEW });
    await link(w, newer, older, 'supersedes', 'exports moved to the night');
    const rows = await (w.s as any).query('MATCH (a:Chunk)-[r:SUPERSEDES]->(b:Chunk) RETURN a.id AS newer, b.id AS older, r.reason AS reason');
    assert(rows.length === 1 && rows[0].newer === newer && rows[0].older === older && rows[0].reason === 'exports moved to the night',
      'R-10 the edge goes newer to older and holds the reason', JSON.stringify(rows));
    const ids = (await handleQuery(new Retriever(w.s, w.embedder), 'query')).chunks.map(c => c.id);
    assert(ids.includes(newer) && !ids.includes(older), 'R-10 knowledge_query returns the newer note and not the older', JSON.stringify(ids));
    await refused(w, 'E-4 R-11 the same link again', /already replaced/, newer, older, 'again');
    await refused(w, 'E-5 R-11 the other way round after B replaced A', /already replaced/, older, newer, 'back');
    const third = await mk(w, { deg: 80, created_at: NEW });
    await refused(w, 'R-11 the newer note is already replaced', /newer note .* already replaced/, older, third, 'why');
    await refused(w, 'R-11 the older note is already replaced', /older note .* already replaced/, third, older, 'why');
  });

  await withWorld(async w => {
    const older = await mk(w, { deg: 5, created_at: OLD });
    const newer = await mk(w, { deg: 10, created_at: NEW });
    const late = (o: Partial<Seed>) => mk(w, { deg: 20, created_at: NEW, ...o });
    await refused(w, 'R-11 no reason', /reason/, newer, older);
    await refused(w, 'E-6 R-11 a blank reason', /reason/, newer, older, '  ');
    await refused(w, 'R-11 the same note twice', /same note/, newer, newer, 'why');
    await refused(w, 'R-11 the newer note does not exist', /no note has id/, randomUUID(), older, 'why');
    await refused(w, 'R-11 the older note does not exist', /no note has id/, newer, randomUUID(), 'why');
    const kinds: Array<[string, Partial<Seed>, RegExp]> = [
      ['an insight', { category: 'insight' }, /decision, rule or fact/],
      ['a bead', { category: 'decision', issue_ref: 'kg-bead' }, /bead/],
      ['an archive', { tags: ['archived'] }, /archive/],
      ['a coding lesson', { category: 'fact', layer: 'operational' }, /coding lesson/],
      ['an entity entry', { category: 'fact', layer: 'entity-index' }, /entity entry/],
    ];
    for (const [what, o, cause] of kinds) {
      await refused(w, `R-11 the newer note is ${what}`, cause, await late(o), older, 'why');
      await refused(w, `R-11 the older note is ${what}`, cause, newer, await mk(w, { deg: 20, created_at: OLD, ...o }), 'why');
    }
    await refused(w, 'R-11 the newer note is refuted', /refuted/, await late({ lifecycle: 'refuted' }), older, 'why');
    await refused(w, 'E-3 R-11 stored one millisecond before the target', /stored before/,
      await mk(w, { deg: 20, created_at: '2026-12-01T08:59:59.999Z' }), older, 'why');
    const twin = await mk(w, { deg: 20, created_at: OLD });
    await link(w, twin, older, 'supersedes', 'why');
    assert(await supersededEdges(w) === 1, 'E-3 R-11 two equal times: accepted');
    const wrong = await mk(w, { deg: 20, created_at: OLD, lifecycle: 'refuted' });
    await link(w, newer, wrong, 'supersedes', 'why');
    assert(await supersededEdges(w) === 2, 'E-8 R-11 an older note already refuted: accepted');
  });

  await withWorld(async w => {
    const a = (await store(w, 'claim a @30', 'fact')).id;
    await new Promise(r => setTimeout(r, 5));
    const b = (await store(w, 'claim b @-30', 'fact')).id;
    await new Promise(r => setTimeout(r, 5));
    await handleEvolve(w.s, w.embedder, w.linker, a, 'claim a edited @31', undefined, 'corrected');
    await refused(w, 'E-12 R-11 A, stored first and edited last, does not replace B', /stored before/, a, b, 'why');
    const before = await supersededEdges(w);
    await link(w, b, a, 'supersedes', 'why');
    assert(await supersededEdges(w) === before + 1, 'E-12 R-11 B replaces A, edited after B was stored');
  });

  await withWorld(async w => {
    const x = await mk(w, { deg: 5, category: 'insight' });
    const y = await mk(w, { deg: 10, category: 'workflow' });
    await link(w, x, y, 'relates_to');
    const has = (await w.s.getAllEdges()).some(e => e.from === x && e.to === y && e.relation === 'relates_to');
    assert(has, 'R-12 another relation with no reason links as before');
    let error = '';
    try { await link(w, x, y, 'depends_on', 'why'); } catch (e) { error = (e as Error).message; }
    assert(error.startsWith('Cannot link:') && error.includes('reason'), 'R-12 another relation with a reason is refused', error || 'accepted');
    assert(!(await w.s.getAllEdges()).some(e => e.relation === 'depends_on'), 'R-12 nothing is written');
  });
}

async function partD(): Promise<void> {
  console.error('\n📋 Part D: through the daemon');
  const root = realpathSync(tempDir('kg-near-d-'));
  const project = join(root, 'project');
  const kgDir = join(project, '.knowledge-graph');
  mkdirSync(join(kgDir, 'data'), { recursive: true });
  writeFileSync(join(kgDir, 'config.json'), JSON.stringify({ project_id: randomUUID(), project_name: 'kgnear' }) + '\n');
  const daemon = await startTempDaemon(project, { vectorFor: t => vec(angleOf(t)) });
  let older = '';
  let newer = '';
  try {
    const put = (content: string, category: ChunkCategory) =>
      daemon.rpc('knowledge_store', { content, metadata: meta(category, content) }) as Promise<StoreResult & { near?: Near }>;
    older = (await put('exports run at once @30', 'rule')).id;
    await new Promise(r => setTimeout(r, 5));
    const second = await put('exports run at night @-20', 'fact');
    newer = second.id;
    assert(same(listed(second), short(older)), 'R-1 through the daemon: near lists the older note', JSON.stringify(second.near));

    const args = { source_id: newer.slice(0, 8), target_id: older.slice(0, 8), relation: 'supersedes', reason: 'exports moved to the night' };
    const linked = await daemon.rpc('knowledge_link', args) as { source_id: string; target_id: string };
    assert(linked.source_id === newer && linked.target_id === older, 'R-10 short ids work', JSON.stringify(linked));

    const found = await daemon.rpc('knowledge_query', { query: 'query' }) as { chunks: Array<{ id: string }> };
    const ids = found.chunks.map(c => c.id);
    assert(ids.includes(newer) && !ids.includes(older), 'R-10 knowledge_query returns the newer note and not the older', JSON.stringify(ids));

    let error: unknown;
    try { await daemon.rpc('knowledge_link', args); } catch (e) { error = e; }
    assert(!!error && classifyError(error).code === 'validation' && classifyError(error).message.includes('already replaced'),
      'R-11 a refusal through the daemon is a validation error', error ? JSON.stringify(classifyError(error)) : 'accepted');
  } finally {
    await daemon.stop(); // flushes the exporter
  }
  const dir = join(kgDir, 'sync', 'edges');
  const files = readdirSync(dir, { recursive: true, encoding: 'utf-8' }).filter(f => f.endsWith('.json'));
  const texts = files.map(f => readFileSync(join(dir, f), 'utf-8').toLowerCase());
  assert(texts.some(t => t.includes('supersedes') && t.includes(newer) && t.includes(older)), 'R-10 the edge file is in sync/edges', files.join(', '));
  rmSync(root, { recursive: true, force: true });
}

async function partE(): Promise<void> {
  console.error('\n📋 Part E: the words the agent reads');
  const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf-8');

  const rule = read('rules/knowledge-graph.md');
  const working = rule.slice(rule.indexOf('| While working |'), rule.indexOf('| Finishing a unit |'));
  const row = working.split('\n').find(l => l.includes('`near`')) ?? '';
  assert(row.includes('`knowledge_link` supersedes') && row.includes('`knowledge_evolve`') && row.length <= 130,
    'R-14 the protocol rule has the near row, at most 130 characters', `${row.length}: ${row}`);
  assert(rule.length <= 3000, 'R-14 the protocol rule stays within 3,000 characters', String(rule.length));

  const skill = read('skills/kg-storing/SKILL.md');
  const at = skill.indexOf('## After the store: `near`');
  const section = at < 0 ? '' : skill.slice(at, skill.indexOf('\n## ', at + 3));
  for (const word of ['knowledge_link', 'supersedes', 'reason', 'knowledge_evolve', 'new id', 'do nothing']) {
    assert(section.includes(word), `R-14 the kg-storing section names ${word}`, section);
  }
  assert(section.length > 0 && section.length <= 700, 'R-14 the kg-storing section has at most 700 characters', String(section.length));

  const client = read('src/client.ts');
  const tool = client.slice(client.indexOf("'knowledge_link',"), client.indexOf("'knowledge_list',"));
  const description = /'(Create a relationship[^\n]*)',\n/.exec(tool)?.[1] ?? '';
  const reason = /reason: z\.string\(\)\.optional\(\)\.describe\('([^\n]*)'\)/.exec(tool);
  const added = description.length - 'Create a relationship between two knowledge chunks.'.length + (reason ? 'reason'.length + reason[1].length : 0);
  assert(!!reason && description.includes('newer') && added > 0 && added <= 350,
    'R-14 the knowledge_link schema says the direction and takes a reason, in at most 350 added characters', `${added}: ${description}`);
}

async function main(): Promise<void> {
  const parts: Record<string, () => Promise<void>> = { A: partA, B: partB, C: partC, D: partD, E: partE };
  const wanted = process.argv.slice(2);
  for (const [name, part] of Object.entries(parts)) {
    if (wanted.length === 0 || wanted.includes(name)) await part();
  }
  console.error(`\n${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch(e => { console.error(e); process.exit(1); });
