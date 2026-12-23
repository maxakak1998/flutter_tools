#!/usr/bin/env npx tsx
/**
 * SurrealDB backend on the installed engine (SurrealDB 3.x through @surrealdb/node).
 * Runs every method of IStorage on a temporary database. Fixed 1024-number vectors, no Ollama, no daemon.
 * Imports only the SurrealDB backend: the KuzuDB and SurrealDB native addons must not share a process.
 * Each check runs on its own, so one broken method does not hide the others.
 * Run: npx tsx scripts/surreal-storage-test.ts
 */
import { rmSync, realpathSync } from 'fs';
import { join } from 'path';
import { createStorage, type IStorage } from '../src/storage/interface.js';
import { EMBEDDING_DIMENSIONS } from '../src/types.js';
import { tempDir } from './fixtures/test-cleanup.js';

let passed = 0;
let failed = 0;

async function check(name: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
    console.error(`  ✅ ${name}`);
    passed++;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error(`  ❌ ${name} — ${msg.split('\n')[0]}`);
    failed++;
  }
}

function eq(actual: unknown, expected: unknown, what: string): void {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

/** A fixed vector: 1 at position `i`, 0 elsewhere. Two different `i` are orthogonal (cosine distance 1). */
function vec(i: number): number[] {
  const v = new Array(EMBEDDING_DIMENSIONS).fill(0);
  v[i] = 1;
  return v;
}

function chunk(id: string, i: number, extra: Record<string, unknown> = {}): any {
  return {
    id, sync_id: `sync-${id}`, content: `content of ${id} alpha`, summary: `summary ${id}`,
    embedding: vec(i), source: null, category: 'fact', domain: 'surreal-test', importance: 'medium',
    layer: 'core-knowledge', keywords: ['k'], entities: [], tags: ['t1'], version: 1,
    confidence: 0.5, validation_count: 0, refutation_count: 0, last_validated_at: '',
    lifecycle: 'active', access_count: 0, ...extra,
  };
}

async function main(): Promise<void> {
  const dir = realpathSync(tempDir('kg-surreal-storage-'));
  process.env.TMPDIR = tempDir('kg-surreal-tmp-'); // the embedded engine keeps a `surrealdb` folder in TMPDIR: one that goes away with this test
  let storage: IStorage | undefined;
  try {
    const dbPath = join(dir, 'db');
    storage = await createStorage('surreal', dbPath);
    const s = storage;

    console.error('Chunk CRUD');
    await check('createChunk with source null, getChunk reads null (E-1)', async () => {
      await s.createChunk(chunk('c-a', 0));
      const got = await s.getChunk('c-a');
      eq(got?.id, 'c-a', 'id');
      eq(got?.source, null, 'source');
      eq(got?.layer, 'core-knowledge', 'layer');
    });
    await check('createChunk with a string source reads it back (E-1)', async () => {
      await s.createChunk(chunk('c-b', 1, { source: 'user' }));
      eq((await s.getChunk('c-b'))?.source, 'user', 'source');
    });
    await check('updateChunk source null reads null (E-1)', async () => {
      await s.updateChunk('c-b', { source: null });
      eq((await s.getChunk('c-b'))?.source, null, 'source');
    });
    await check('updateChunk layer null reads back null (R-2)', async () => {
      await s.updateChunk('c-b', { layer: null });
      eq((await s.getChunk('c-b'))?.layer, null, 'layer');
    });
    await check('updateChunk changes content and version', async () => {
      await s.updateChunk('c-b', { content: 'changed beta', version: 2 });
      const got = await s.getChunk('c-b');
      eq(got?.content, 'changed beta', 'content');
      eq(got?.version, 2, 'version');
    });
    await check('getChunk of an unknown id is null', async () => {
      eq(await s.getChunk('nope'), null, 'unknown');
    });
    await check('createChunk of two more chunks', async () => {
      await s.createChunk(chunk('c-c', 2, { domain: 'surreal-test.sub' }));
      await s.createChunk(chunk('c-d', 3, { domain: 'other', tags: ['t2'] }));
    });

    await check('listChunks filters by domain (prefix included) and tags', async () => {
      const byDomain = await s.listChunks({ domain: 'surreal-test' }, 50);
      eq(byDomain.map((c) => c.id).sort(), ['c-a', 'c-b', 'c-c'], 'domain');
      const byTag = await s.listChunks({ tags: ['t2'] }, 50);
      eq(byTag.map((c) => c.id), ['c-d'], 'tags');
    });
    await check('findChunksByDomain and findChunksByKeyword', async () => {
      eq((await s.findChunksByDomain('other')).map((c) => c.id), ['c-d'], 'domain');
      eq((await s.findChunksByKeyword('CHANGED beta')).map((c) => c.id), ['c-b'], 'keyword');
    });
    await check('findChunkBySyncId and findChunkIdsByPrefix', async () => {
      eq((await s.findChunkBySyncId('sync-c-c'))?.id, 'c-c', 'sync id');
      eq(await s.findChunkIdsByPrefix('c-', 10), ['c-a', 'c-b', 'c-c', 'c-d'], 'prefix');
    });
    await check('incrementAccessCount adds one', async () => {
      await s.incrementAccessCount(['c-a']);
      eq((await s.getChunk('c-a'))?.access_count, 1, 'access_count');
    });

    console.error('Search');
    await check('vectorSearchUnfiltered: k=2, nearest first, identical vector at distance 0 (R-4)', async () => {
      const r = await s.vectorSearchUnfiltered(vec(0), 2);
      eq(r.length, 2, 'count');
      eq(r[0].chunk.id, 'c-a', 'nearest');
      if (Math.abs(r[0].distance) > 1e-6) throw new Error(`distance ${r[0].distance}`);
      if (r[1].distance < r[0].distance) throw new Error('not nearest first');
    });
    await check('vectorSearchUnfiltered: k larger than the store returns every chunk (E-2)', async () => {
      const r = await s.vectorSearchUnfiltered(vec(1), 50);
      eq(r.length, 4, 'count');
      eq(r[0].chunk.id, 'c-b', 'nearest');
    });
    await check('vectorSearch: k limit and filters', async () => {
      const r = await s.vectorSearch(vec(2), 1);
      eq(r.map((x) => x.chunk.id), ['c-c'], 'k=1');
      const f = await s.vectorSearch(vec(0), 50, { domain: 'other' });
      eq(f.map((x) => x.chunk.id), ['c-d'], 'domain filter');
    });

    console.error('Relations');
    await check('createRelation writes edges, with and without properties', async () => {
      await s.createRelation('c-a', 'c-b', 'RELATES_TO', { auto_created: 'true' });
      await s.createRelation('c-b', 'c-c', 'RELATES_TO');
      await s.createRelation('c-d', 'c-a', 'CONSTRAINS', { description: 'rule' });
      await s.createRelation('c-b', 'c-d', 'SUPERSEDES', { reason: 'newer' });
    });
    await check('getAllEdges lists the four edges', async () => {
      const edges = await s.getAllEdges();
      eq(edges.length, 4, 'count');
      const rel = edges.find((e) => e.from === 'c-a' && e.to === 'c-b');
      eq(rel?.relation, 'relates_to', 'relation');
      eq(rel?.auto_created, true, 'auto_created');
    });
    await check('getRelatedChunks: depth 1 is the direct links, depth 2 adds the two-hop chunk (E-6)', async () => {
      // c-a links: c-b (relates_to out), c-d (constrains in). c-c is two hops away through c-b.
      const d1 = (await s.getRelatedChunks('c-a', 1)).map((c) => c.id).sort();
      eq(d1, ['c-b', 'c-d'], 'depth 1');
      const d2 = (await s.getRelatedChunks('c-a', 2)).map((c) => c.id).sort();
      eq(d2, ['c-b', 'c-c', 'c-d'], 'depth 2');
    });
    await check('getGoverningNeighbors returns the CONSTRAINS neighbour', async () => {
      eq((await s.getGoverningNeighbors('c-a')).map((c) => c.id), ['c-d'], 'neighbours');
    });
    await check('getSupersessionEdges returns newer, older and older tags', async () => {
      eq(await s.getSupersessionEdges(['c-b']), [{ newer: 'c-b', older: 'c-d', older_tags: ['t2'] }], 'edges');
      eq(await s.getSupersessionEdges([]), [], 'empty');
    });
    await check('deleteAutoRelations removes only the auto edge', async () => {
      await s.deleteAutoRelations('c-a');
      const edges = await s.getAllEdges();
      eq(edges.length, 3, 'count');
    });

    console.error('Stats and delete');
    await check('getStats counts chunks, edges and groups', async () => {
      const st = await s.getStats();
      eq(st.total_chunks, 4, 'chunks');
      eq(st.total_edges, 3, 'edges');
      eq(st.by_domain['other'], 1, 'by_domain');
    });
    await check('deleteChunk removes the chunk and its links from every table (E-7)', async () => {
      await s.deleteChunk('c-d');
      eq(await s.getChunk('c-d'), null, 'chunk');
      const edges = await s.getAllEdges();
      eq(edges.filter((e) => e.from === 'c-d' || e.to === 'c-d').length, 0, 'edges of c-d');
      eq(edges.length, 1, 'edges left');
    });

    console.error('SessionState');
    await check('session state create, get, update, list, delete', async () => {
      const row = {
        id: 'ss-1', session_id: 'sess', project_id: 'p', artifact_type: 'task', status: 'open', title: 'T', body: 'B',
        refs: ['r1'], version: 1, pinned: false, active: true, last_touched_at: '',
      };
      await s.createSessionState(row as any);
      eq((await s.getSessionState('ss-1'))?.title, 'T', 'title');
      await s.updateSessionState('ss-1', { status: 'done', pinned: true });
      const got = await s.getSessionState('ss-1');
      eq(got?.status, 'done', 'status');
      eq(got?.pinned, true, 'pinned');
      eq((await s.listSessionState({ session_id: 'sess' })).map((r) => r.id), ['ss-1'], 'list');
      await s.deleteSessionState('ss-1');
      eq(await s.getSessionState('ss-1'), null, 'deleted');
    });

    console.error('Attachment');
    await check('attachment create, get, list, count refs, delete', async () => {
      await s.createAttachment({ sha256: 'abc123', filename: 'f.png', mime: 'image/png', size_bytes: 3 } as any);
      eq((await s.getAttachment('abc123'))?.filename, 'f.png', 'filename');
      eq((await s.listAttachments({ sha256: 'abc123' })).length, 1, 'list');
      await s.updateChunk('c-a', { attachment_refs: ['abc123|cap'] });
      eq(await s.countAttachmentRefs('abc123'), 1, 'refs');
      await s.deleteAttachment('abc123');
      eq(await s.getAttachment('abc123'), null, 'deleted');
    });

    console.error('Reopen');
    await check('close and open again: the open returns within 30 s and the chunk reads back (R-18)', async () => {
      await s.close();
      storage = undefined;
      // The deadline is owned by this test: on an engine that never returns from the open call (3.0.1 with the HNSW
      // index and a committed write) the check fails here instead of hanging.
      let timer: ReturnType<typeof setTimeout> | undefined;
      const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('the open call did not return within 30 s')), 30_000);
      });
      try {
        storage = await Promise.race([createStorage('surreal', dbPath), deadline]);
      } finally {
        clearTimeout(timer);
      }
      eq((await storage.getChunk('c-a'))?.id, 'c-a', 'chunk after reopen');
    });
  } finally {
    if (storage) await storage.close().catch(() => undefined);
    rmSync(dir, { recursive: true, force: true });
  }

  console.error(`\n${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error('FATAL', e);
  process.exit(1);
});
