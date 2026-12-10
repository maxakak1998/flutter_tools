/**
 * Vector search after a re-embed, and the order of vector hits (bead knowle-plz7771, life chunk bc93111f).
 *
 * KuzuDB cannot SET a vector-indexed column, so updateChunk with a new embedding deletes the
 * node and re-creates it. The suspicion was that the index then loses the chunk. It does not:
 * the chunk is still returned, but KuzuDB's QUERY_VECTOR_INDEX returns its k hits in node order,
 * not by distance, and a re-created node sorts last. Callers that take the first hit (the dedup
 * check in store.ts) then compare against the wrong chunk. Both search methods must return hits
 * nearest first, as the SurrealDB backend already does.
 *
 * Temp database, deterministic vectors, no Ollama, no daemon. Default backend kuzu; pass
 * `surreal` as the argument to run the SurrealDB backend.
 * Run: npx tsx scripts/vector-reembed-test.ts [kuzu|surreal]
 */
import { mkdtempSync, rmSync, realpathSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { createStorage, type IStorage, type StorageBackend } from '../src/storage/interface.js';
import { EMBEDDING_DIMENSIONS } from '../src/types.js';

let passed = 0;
let failed = 0;
function assert(cond: boolean, name: string, detail?: string): void {
  if (cond) { passed++; console.error(`  ✅ ${name}`); }
  else { failed++; console.error(`  ❌ ${name}${detail ? `\n     ${detail}` : ''}`); }
}

/** Deterministic unit vector from a seed (xorshift), so every run sees the same space. */
function vec(seed: number): number[] {
  let x = (seed * 2654435761) >>> 0 || 1;
  const v = new Array(EMBEDDING_DIMENSIONS);
  let norm = 0;
  for (let i = 0; i < EMBEDDING_DIMENSIONS; i++) {
    x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0;
    v[i] = (x / 0xffffffff) * 2 - 1;
    norm += v[i] * v[i];
  }
  norm = Math.sqrt(norm);
  return v.map((n) => n / norm);
}

async function addChunk(s: IStorage, id: string, embedding: number[]): Promise<void> {
  await s.createChunk({
    id, sync_id: id, content: `content ${id}`, summary: `summary ${id}`, embedding,
    source: 'test', category: 'fact', domain: 'test', importance: 'medium', layer: 'core-knowledge',
    keywords: ['test'], entities: [], tags: [], version: 1,
    confidence: 0.5, validation_count: 0, refutation_count: 0, last_validated_at: '',
    lifecycle: 'active', access_count: 0,
  } as any);
}

type Hit = { id: string; d: number };
const ids = (r: Array<{ chunk: { id: string }; distance: number }>): Hit[] => r.map((x) => ({ id: x.chunk.id, d: x.distance }));
const sorted = (h: Hit[]): boolean => h.every((x, i) => i === 0 || h[i - 1].d <= x.d);

const N = 300;
const TARGET = 'chunk-0042';

async function run(backend: StorageBackend): Promise<void> {
  console.error(`\n📋 ${backend}: re-embed ${TARGET} among ${N} chunks`);
  const root = realpathSync(mkdtempSync(join(tmpdir(), `kg-reembed-${backend}-`)));
  const dbPath = join(root, 'knowledge');
  let s = await createStorage(backend, dbPath);
  try {
    for (let i = 0; i < N; i++) await addChunk(s, `chunk-${String(i).padStart(4, '0')}`, vec(i + 1));

    const check = async (label: string, embedding: number[], expected: string): Promise<void> => {
      const filtered = ids(await s.vectorSearch(embedding, 5));
      const raw = ids(await s.vectorSearchUnfiltered(embedding, 50));
      assert(sorted(filtered) && sorted(raw), `${label}: hits come nearest first (both methods)`,
        JSON.stringify(filtered));
      assert(filtered[0]?.id === expected && filtered[0].d < 1e-3, `${label}: vectorSearch puts ${expected} first`,
        JSON.stringify(filtered));
      assert(raw[0]?.id === expected && raw[0].d < 1e-3, `${label}: vectorSearchUnfiltered (dedup) puts ${expected} first`,
        JSON.stringify(raw.slice(0, 5)));
    };

    await check('before any update', vec(43), TARGET);

    // Three successive re-embeds, as knowledge_evolve / issue_update would do.
    const seeds = [10_001, 10_002, 10_003];
    for (const [n, seed] of seeds.entries()) {
      await s.updateChunk(TARGET, { embedding: vec(seed), content: `evolved ${n + 1}` });
      await check(`update ${n + 1}`, vec(seed), TARGET);
      const old = ids(await s.vectorSearch(n === 0 ? vec(43) : vec(seeds[n - 1]), 5));
      assert(!old.some((h) => h.id === TARGET && h.d < 1e-3), `update ${n + 1}: no exact match left for the previous embedding`,
        JSON.stringify(old));
      assert((await s.getChunk(TARGET))?.content === `evolved ${n + 1}`, `update ${n + 1}: the node holds the new content`);
    }

    // A chunk that was never updated is still found first (the delete did not damage the index).
    await check('untouched chunk', vec(100), 'chunk-0099');

    const n = (await s.listChunks({}, 10_000)).length;
    assert(n === N, `still ${N} chunks after the updates`, `got ${n}`);

    // Reopen: the index read back from disk must agree.
    await s.close();
    s = await createStorage(backend, dbPath);
    await check('after close + reopen', vec(seeds[seeds.length - 1]), TARGET);
  } finally {
    await s.close().catch(() => undefined);
    rmSync(root, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  const backend = (process.argv[2] ?? 'kuzu') as StorageBackend;
  try { await run(backend); }
  catch (e) { failed++; console.error(`  ❌ ${backend} threw: ${(e as Error).stack ?? e}`); }
  console.error(`\n${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

main();
