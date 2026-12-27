#!/usr/bin/env npx tsx
/**
 * Every chunk of a search passes its filters, however it was found (bead knowle-rf5ywx3). One hit is linked to chunks that each
 * miss one filter and to one that passes them all; the vector search is cut to the hit, so the others can only come through links.
 *   Part A: linked chunks.   Part B: the keyword search.   Part C: governing rules stay outside the filters.
 *   Part D: the order, and a small limit: every filter is applied before the results are cut to it.
 *   Part E: a linked chunk that misses a filter takes no place below the limit.
 * Each check line starts with `SL` and its requirement (R) or edge case (E) id.
 * Temp KuzuDB, fake embedder, no Ollama, no daemon.
 * Run: npx tsx scripts/search-filter-test.ts
 */
import { realpathSync } from 'fs';
import { join } from 'path';
import { createStorage, type IStorage } from '../src/storage/interface.js';
import { EMBEDDING_DIMENSIONS, type QueryFilters } from '../src/types.js';
import { Retriever } from '../src/engine/retriever.js';
import { tempDir } from './fixtures/test-cleanup.js';

let passed = 0;
let failed = 0;
function assert(cond: boolean, name: string, detail?: string): void {
  if (cond) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const VEC = Array.from({ length: EMBEDDING_DIMENSIONS }, (_, i) => (i === 0 ? 1 : 0));
const GOOD = {
  category: 'decision', domain: 'odds', importance: 'high', layer: 'core-knowledge', tags: ['live'], lifecycle: 'active', confidence: 0.9,
  created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-01T00:00:00.000Z',
};
/** One chunk per filter: it misses that filter and passes the others. */
const MISS: Record<string, { filters: QueryFilters; differs: Partial<typeof GOOD> }> = {
  category: { filters: { category: 'decision' }, differs: { category: 'issue' } },
  domain: { filters: { domain: 'odds' }, differs: { domain: 'payments' } },
  importance: { filters: { importance: 'high' }, differs: { importance: 'low' } },
  layer: { filters: { layer: 'core-knowledge' }, differs: { layer: 'team-notes' } },
  tags: { filters: { tags: ['live', 'soon'] }, differs: { tags: ['old'] } },
  lifecycle: { filters: { lifecycle: 'active' }, differs: { lifecycle: 'hypothesis' } },
  since: { filters: { since: '2026-11-01T00:00:00.000Z' }, differs: { updated_at: '2026-10-01T00:00:00.000Z' } },
  min_confidence: { filters: { min_confidence: 0.8 }, differs: { confidence: 0.5 } },
};

/** Four chunks in a fixed order for both searches; the second is a bead, the third has a low confidence. */
async function partD(): Promise<void> {
  console.error('\n📋 Part D: order and limit');
  const s = await createStorage('kuzu', join(realpathSync(tempDir('kg-search-order-')), 'knowledge'));
  const at = (deg: number): number[] => VEC.map((_, i) => (i === 0 ? Math.cos((deg * Math.PI) / 180) : i === 1 ? Math.sin((deg * Math.PI) / 180) : 0));
  const rows: Array<[string, number, string[], Partial<typeof GOOD>]> = [
    ['r3', 30, ['alpha'], { confidence: 0.5 }], ['r1', 0, ['alpha', 'beta', 'gamma'], {}], ['r4', 45, ['other'], {}], ['r2', 15, ['alpha', 'beta'], { category: 'issue' }],
  ];
  try {
    for (const [id, deg, keywords, o] of rows) await s.createChunk({
      id, sync_id: id, content: 'alpha beta gamma', summary: id, embedding: at(deg), source: 'test', keywords, entities: [],
      version: 1, validation_count: 0, refutation_count: 0, last_validated_at: '', access_count: 0, ...GOOD, ...o,
    } as any);
    for (const [name, embed] of [['meaning', async () => at(0)], ['keywords', async () => { throw new Error('down'); }]] as const) {
      const ids = async (f?: QueryFilters): Promise<string> => (await new Retriever(s, { embed } as any).search('alpha beta gamma', f)).chunks.map(c => c.id).join(' ');
      const got = [await ids(), await ids({ category: 'decision', limit: 2 }), await ids({ min_confidence: 0.8, limit: 3 }), await ids({ category: 'decision', limit: 10 })];
      assert(got[0] === 'r1 r2 r3 r4', `SL R-12 D: ${name}: without a filter the order is by rank`, got[0]);
      assert(got[1] === 'r1 r3' && got[2] === 'r1 r2 r4', `SL R-13 D: ${name}: with a limit the next fitting chunks fill the answer`, `${got[1]} | ${got[2]}`);
      assert(got[3] === 'r1 r3 r4', `SL R-13 D: ${name}: fewer fitting chunks than the limit give a shorter answer`, got[3]);
    }
  } finally {
    await s.close();
  }
}

/** The linked chunk (0.15) ranks above the passing chunks that are far from the question, so a limit of 2 shows who has the second place. */
async function partE(): Promise<void> {
  console.error('\n📋 Part E: the place a linked chunk would take');
  const s = await createStorage('kuzu', join(realpathSync(tempDir('kg-search-place-')), 'knowledge'));
  const at = (deg: number): number[] => VEC.map((_, i) => (i === 0 ? Math.cos((deg * Math.PI) / 180) : i === 1 ? Math.sin((deg * Math.PI) / 180) : 0));
  const rows: Array<[string, number, Partial<typeof GOOD>]> = [['hit', 0, {}], ['far', 85, {}], ['farther', 88, {}], ['linked', 89, { category: 'issue' }]];
  try {
    for (const [id, deg, o] of rows) await s.createChunk({
      id, sync_id: id, content: id, summary: id, embedding: at(deg), source: 'test', keywords: [], entities: [],
      version: 1, validation_count: 0, refutation_count: 0, last_validated_at: '', access_count: 0, ...GOOD, ...o,
    } as any);
    await s.createRelation('hit', 'linked', 'RELATES_TO', { auto_created: 'false' });
    const got = (await new Retriever(s, { embed: async () => VEC } as any).search('question', { category: 'decision', limit: 2 })).chunks.map(c => c.id).join(' ');
    assert(got === 'hit far', 'SL E-5 R-3 R-13: the next passing chunk has the place of a linked chunk that misses the filter', got);
  } finally {
    await s.close();
  }
}

async function main(): Promise<void> {
  const real = await createStorage('kuzu', join(realpathSync(tempDir('kg-search-filter-')), 'knowledge'));
  const s = new Proxy(real, {
    get(target, prop) {
      if (prop === 'vectorSearch') return async (...a: Parameters<IStorage['vectorSearch']>) => (await target.vectorSearch(...a)).filter(h => h.chunk.id === 'hit');
      const v = Reflect.get(target, prop);
      return typeof v === 'function' ? v.bind(target) : v;
    },
  }) as IStorage;
  const mk = (id: string, o: Partial<typeof GOOD> = {}): Promise<void> => real.createChunk({
    id, sync_id: id, content: `wording of ${id}`, summary: `note ${id}`, embedding: VEC, source: 'test', keywords: ['wording'], entities: [],
    version: 1, validation_count: 0, refutation_count: 0, last_validated_at: '', access_count: 0, ...GOOD, ...o,
  } as any);
  try {
    await mk('hit');
    await mk('good');
    await mk('sub', { domain: 'odds.live' });
    await mk('maker', { domain: 'oddsmaker' });
    for (const [name, m] of Object.entries(MISS)) await mk(`miss-${name}`, m.differs);
    for (const id of ['good', 'sub', 'maker', ...Object.keys(MISS).map(n => `miss-${n}`)]) await real.createRelation('hit', id, 'RELATES_TO', { auto_created: 'false' });

    const byMeaning = new Retriever(s, { embed: async () => VEC } as any);
    const byWord = new Retriever(s, { embed: async () => { throw new Error('down'); } } as any);
    const found = async (r: Retriever, f?: QueryFilters): Promise<string[]> => (await r.search('wording', { limit: 50, ...f })).chunks.map(c => c.id).sort();

    for (const [part, r] of [['R-3 A: linked chunks', byMeaning], ['R-4 B: the keyword search', byWord]] as const) {
      console.error(`\n📋 Part ${part}`);
      const all = await found(r);
      assert(all.length === 4 + Object.keys(MISS).length, `SL E-1 ${part}: without a filter every chunk is found`, all.join(' '));
      for (const [name, m] of Object.entries(MISS)) {
        const ids = await found(r, m.filters);
        // `odds.live` is a sub-domain of `odds`, `oddsmaker` only begins with the same letters
        const want = all.filter(id => id !== `miss-${name}` && !(name === 'domain' && id === 'maker'));
        assert(ids.join(' ') === want.join(' '), `SL ${name === 'domain' ? 'R-5 E-6 ' : ''}${part}: the filter ${name} leaves out what misses it and no other`, `found ${ids.join(' ')}`);
      }
      assert((await found(r, { category: 'question' })).length === 0, `SL E-3 ${part}: a filter that no chunk passes gives an empty list`);
    }

    const direct = (await real.vectorSearch(VEC, 50, { domain: 'odds' })).map(h => h.chunk.id);
    assert(direct.includes('sub') && !direct.includes('maker'), 'SL R-5 E-6: the vector search takes the sub-domain and not the domain with the same letters', direct.join(' '));

    console.error('\n📋 Part C: governing rules');
    await mk('rule', { category: 'rule', domain: 'payments' });
    await real.createRelation('rule', 'hit', 'CONSTRAINS', { auto_created: 'false' });
    const res = await byMeaning.search('wording', { category: 'decision', domain: 'odds' });
    assert(!res.chunks.some(c => c.id === 'rule') && res.governing_rules.map(g => g.id).join() === 'rule', 'SL R-6 C: a governing rule that misses the filters is no result and still comes beside them', JSON.stringify(res.governing_rules.map(g => g.id)));
  } finally {
    await real.close();
  }
  await partD();
  await partE();
  console.error(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch(e => { console.error(e); process.exit(1); });
