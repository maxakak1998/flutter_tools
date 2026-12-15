#!/usr/bin/env npx tsx
/**
 * Vector search among many identical vectors (Epic knowle-p4knd8w, R-9, dogfood item 27): the exact match must come back first,
 * for several limits and several numbers of identical neighbours. governing-rules-test Part B once failed on the GitHub ubuntu runner
 * (CI run 49474340628): eight identical vectors beside the hit, query = the hit's own vector, limit 1, and the query returned a
 * rule. It was not reproduced on macOS or in an Ubuntu container; this test pins the behaviour on every machine that runs it,
 * so the CI run of the pull request that adds it is the second platform. Temp KuzuDB, no Ollama.
 * Usage: npx tsx scripts/vector-duplicates-test.ts
 */
import { mkdtempSync, realpathSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { createStorage, type IStorage } from '../src/storage/interface.js';
import { EMBEDDING_DIMENSIONS } from '../src/types.js';

let passed = 0, failed = 0;
const assert = (ok: boolean, name: string, d?: string) => { if (ok) { console.error(`  ✅ ${name}`); passed++; } else { console.error(`  ❌ ${name}${d ? ` — ${d}` : ''}`); failed++; } };

/** Unit vector in the (0,1) plane at `deg` degrees. */
function vec(deg: number): number[] {
  const v = new Array(EMBEDDING_DIMENSIONS).fill(0);
  v[0] = Math.cos((deg * Math.PI) / 180);
  v[1] = Math.sin((deg * Math.PI) / 180);
  return v;
}
let seq = 0;
async function mk(s: IStorage, id: string, deg: number): Promise<void> {
  await s.createChunk({
    id, sync_id: `sync-${id}-${++seq}`, content: `content ${id}`, summary: `summary ${id}`, embedding: vec(deg),
    source: 'test', category: 'rule', domain: 'dup-test', importance: 'medium', layer: 'core-knowledge',
    keywords: ['dup'], entities: [], tags: [], version: 1,
    confidence: 0.5, validation_count: 0, refutation_count: 0, last_validated_at: '', lifecycle: 'active', access_count: 0,
  } as any);
}

for (const dups of [8, 60]) {
  console.error(`\n📋 R-9: ${dups} identical vectors (90 degrees) beside one exact match (0 degrees)`);
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'kg-vector-dup-')));
  const s = await createStorage('kuzu', join(root, 'knowledge'));
  try {
    await mk(s, 'hit', 0);
    for (let i = 0; i < dups; i++) await mk(s, `dup${i}`, 90);
    for (const k of [1, 3, 10, 50]) {
      const hits = await s.vectorSearch(vec(0), k);
      assert(hits.length > 0 && hits[0].chunk.id === 'hit' && hits[0].distance < 1e-6, `k=${k}: the exact match is the first hit`, JSON.stringify(hits.slice(0, 3).map(h => [h.chunk.id, h.distance])));
    }
    const un = await s.vectorSearchUnfiltered(vec(0), 1);
    assert(un.length === 1 && un[0].chunk.id === 'hit', 'vectorSearchUnfiltered k=1: the exact match', JSON.stringify(un.map(h => h.chunk.id)));
  } finally {
    await s.close();
    rmSync(root, { recursive: true, force: true });
  }
}
console.error('\n📋 the cause of the CI failure: a list with integral and fractional components was stored as garbage');
{
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'kg-vector-int-')));
  const s = await createStorage('kuzu', join(root, 'knowledge'));
  try {
    await mk(s, 'mixed', 90);   // [6e-17, 1, 0, ...]: a fractional first component, an integral second one
    const stored = await s.getChunk('mixed');
    const e = stored?.embedding ?? [];
    assert(Math.abs(e[0] - 6.123233995736766e-17) < 1e-12 && Math.abs(e[1] - 1) < 1e-12 && Math.abs(e[2]) < 1e-300, 'a vector with a fractional first and an integral second component is stored as written', JSON.stringify(e.slice(0, 3)));
    const near = await s.vectorSearch(vec(90), 1);
    assert(near.length === 1 && near[0].chunk.id === 'mixed' && near[0].distance < 1e-6, 'and found by its own vector at distance 0', JSON.stringify(near.map(h => [h.chunk.id, h.distance])));
    const far = await s.vectorSearch(vec(0), 1);
    assert(far.length === 1 && far[0].distance > 0.9, 'a perpendicular query is at distance 1, not at the garbage distance ~0', JSON.stringify(far.map(h => h.distance)));
  } finally {
    await s.close();
    rmSync(root, { recursive: true, force: true });
  }
}
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
