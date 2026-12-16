#!/usr/bin/env npx tsx
/**
 * The legacy issue_approval column of a bead (PR spec 8.2, 8.4, 14.4; never written since U3), server side. Temp KuzuDB, fake
 * embedder, no Ollama, no daemon.
 *   Part A (task A1): the issue_approval column round-trips through create, update and the
 *     delete-and-recreate path of a re-embed.
 *   Part B (task A2): the sync file carries it (new, updated, metadata-only import).
 *   Part C (task A3): issue_create source, the 30,000 cap, MAX_EMBED_CHARS.
 *   Part D (U3): there is no approval command; the column stays legacy and is never written.
 */
import { mkdtempSync, rmSync, realpathSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { createStorage, type IStorage } from '../src/storage/interface.js';
import { EMBEDDING_DIMENSIONS } from '../src/types.js';
import { exportChunkToFile } from '../src/sync/export.js';
import { importAll } from '../src/sync/import.js';
import { Embedder, MAX_EMBED_CHARS } from '../src/engine/embedder.js';
import { ISSUE_DESCRIPTION_MAX, issueDescriptionSchema } from '../src/client.js';
import { handleIssueCreate, handleIssueShow, handleIssueList, handleIssueUpdate } from '../src/tools/issue.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const ZERO = new Array(EMBEDDING_DIMENSIONS).fill(0);
const ONE = ZERO.map((_, i) => (i === 0 ? 1 : 0));
const APPROVAL = JSON.stringify({ by: 'Kiet', at: '2026-12-09T03:10:00Z', content_sha256: 'a'.repeat(64) });

function issueChunk(id: string, extra: Record<string, unknown> = {}) {
  return {
    id, sync_id: `sync-${id}`, content: `Title ${id}\n\nbody ${id}`, summary: `Title ${id}`,
    embedding: ONE, source: 'prompt', category: 'issue', domain: 'issues', importance: 'medium',
    layer: 'core-knowledge', keywords: ['issue'], entities: [], tags: [], version: 1,
    confidence: 0.5, validation_count: 0, refutation_count: 0, last_validated_at: '',
    lifecycle: 'active', access_count: 0,
    issue_ref: `kg-${id}`, issue_status: 'open', issue_priority: 'p2', blocked_by: [],
    ...extra,
  } as any;
}

async function withStorage(prefix: string, fn: (s: IStorage, dir: string) => Promise<void>): Promise<void> {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  const storage = await createStorage('kuzu', join(dir, 'data', 'knowledge'));
  try { await fn(storage, dir); } finally { await storage.close(); rmSync(dir, { recursive: true, force: true }); }
}

async function partA(): Promise<void> {
  console.error('\n📋 Part A: the issue_approval column (task A1)');
  await withStorage('kg-approval-a-', async (s) => {
    await s.createChunk(issueChunk('a1'));
    assert((await s.getChunk('a1'))?.issue_approval === '', 'a new chunk without approval reads as empty string');
    await s.updateChunk('a1', { issue_approval: APPROVAL });
    assert((await s.getChunk('a1'))?.issue_approval === APPROVAL, 'updateChunk SET stores the approval');
    await s.updateChunk('a1', { embedding: ONE.map(x => x * 0.5), content: 'Title a1\n\nedited' });
    assert((await s.getChunk('a1'))?.issue_approval === APPROVAL, 'the delete-and-recreate path of a re-embed keeps the approval');
    await s.createChunk(issueChunk('a2', { issue_approval: APPROVAL }));
    assert((await s.getChunk('a2'))?.issue_approval === APPROVAL, 'createChunk stores a given approval');
    const listed = (await s.listChunks({ category: 'issue' }, 100)).find(c => c.id === 'a2');
    assert(listed?.issue_approval === APPROVAL, 'listChunks maps the column');
  });
  // separate storage: the HNSW index returns nothing after a delete-and-recreate in the same session (existing Kuzu behaviour)
  await withStorage('kg-approval-a2-', async (s) => {
    await s.createChunk(issueChunk('a3', { issue_approval: APPROVAL }));
    const hit = (await s.vectorSearchUnfiltered(ONE, 5)).find(r => r.chunk.id === 'a3');
    assert(hit?.chunk.issue_approval === APPROVAL, 'vector search maps the column');
  });
}

await partA();
async function partB(): Promise<void> {
  console.error('\n📋 Part B: the sync file carries the approval (task A2)');
  const syncRoot = realpathSync(mkdtempSync(join(tmpdir(), 'kg-approval-b-sync-')));
  const syncDir = join(syncRoot, 'sync');
  const embedder = { embed: async () => ONE, embedBatch: async (t: string[]) => t.map(() => ONE) } as any;
  const linker = { relinkChunk: async () => [], autoLink: async () => [] } as any;
  try {
    // machine A: an approved bead is exported (file name = sync_id, src/sync/export.ts:116-122)
    await withStorage('kg-approval-b-a-', async (a) => {
      await a.createChunk(issueChunk('b1', { issue_approval: APPROVAL }));
      await exportChunkToFile((await a.getChunk('b1'))!, syncDir);
    });
    const file = join(syncDir, 'chunks', 'sync-b1.json');
    const exported = JSON.parse(readFileSync(file, 'utf-8'));
    assert(exported.issue_approval === APPROVAL, 'export writes issue_approval into the sync file');

    await withStorage('kg-approval-b-b-', async (b) => {
      // machine B: a new chunk imports with its approval
      await importAll(syncDir, b, embedder, linker, {} as any);
      assert((await b.findChunkBySyncId('sync-b1'))?.issue_approval === APPROVAL, 'a new chunk imports its approval');

      // an approval made later on machine A (content unchanged) arrives by the metadata-only path
      const later = JSON.stringify({ by: 'Other', at: '2026-12-10T00:00:00Z', content_sha256: 'b'.repeat(64) });
      writeFileSync(file, JSON.stringify({ ...exported, issue_approval: later }, null, 2));
      await importAll(syncDir, b, embedder, linker, {} as any);
      assert((await b.findChunkBySyncId('sync-b1'))?.issue_approval === later, 'a changed approval with unchanged content is imported (hasMetadataChanged)');

      // a content change imports the remote approval too (here: none)
      writeFileSync(file, JSON.stringify({ ...exported, content: 'Title b1\n\nedited remotely', content_hash: '', issue_approval: '' }, null, 2));
      await importAll(syncDir, b, embedder, linker, {} as any);
      const upd = await b.findChunkBySyncId('sync-b1');
      assert(upd?.content === 'Title b1\n\nedited remotely' && upd.issue_approval === '', 'the updated-content path takes the remote approval');
    });
  } finally { rmSync(syncRoot, { recursive: true, force: true }); }
}

await partB();
async function partC(): Promise<void> {
  console.error('\n📋 Part C: source, the 30,000 cap, MAX_EMBED_CHARS (task A3)');
  assert(MAX_EMBED_CHARS === 5000, 'MAX_EMBED_CHARS is 5,000');
  assert(ISSUE_DESCRIPTION_MAX === 30000, 'the bead description cap is 30,000');
  assert(issueDescriptionSchema.safeParse('x'.repeat(30000)).success, 'the schema accepts 30,000 characters');
  assert(!issueDescriptionSchema.safeParse('x'.repeat(30001)).success, 'the schema refuses 30,001 characters');

  // a recording fetch stands in for Ollama (/api/embed, body {model, input}): the embedder must send at most MAX_EMBED_CHARS
  const sent: unknown[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (_url: unknown, init?: { body?: string }) => {
    const body = JSON.parse(String(init?.body ?? '{}'));
    sent.push(body.input);
    const n = Array.isArray(body.input) ? body.input.length : 1;
    return new Response(JSON.stringify({ embeddings: Array.from({ length: n }, () => ONE) }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  try {
    const e = new Embedder('http://127.0.0.1:1', 'bge-m3', 10);
    const long = 'a'.repeat(4990) + 'BOUNDARY' + 'z'.repeat(7002); // 12,000 characters
    await e.embed(long);
    assert(sent[0] === long.slice(0, 5000), 'embed sends exactly the first 5,000 characters', `sent ${String(sent[0]).length}`);
    const other = 'Q' + long; // differs from `long` inside the first 5,000 characters, so no cache hit
    await e.embedBatch([other, 'short']);
    const batch = sent[1] as string[];
    assert(Array.isArray(batch) && batch[0] === other.slice(0, 5000) && batch[1] === 'short', 'embedBatch cuts each input to 5,000 characters');

    await withStorage('kg-approval-c-', async (s) => {
      const r = await handleIssueCreate(s, e, { relinkChunk: async () => [], autoLink: async () => [] } as any,
        { title: 'Long Epic', description: long, source: 'https://tracker.example/FT-1' }, 'kg');
      const c = await s.getChunk(r.id);
      assert(c?.content === `Long Epic\n\n${long}`, 'a 12,000-character description is stored whole');
      assert(c?.source === 'https://tracker.example/FT-1', 'issue_create stores source');
    });
  } finally { globalThis.fetch = realFetch; }
}

await partC();
async function partD(): Promise<void> {
  console.error('\n📋 Part D: no approval command: issue_show / issue_list carry none, issue_approve is gone (U3)');
  const embedder = { embed: async () => ONE } as any;
  const linker = { relinkChunk: async () => [], autoLink: async () => [] } as any;
  await withStorage('kg-approval-d-', async (s) => {
    const created = await handleIssueCreate(s, embedder, linker, { title: 'Epic', description: '# Problem\nSlow.', source: 'prompt' }, 'kg');
    const ref = created.issue_ref;
    const show = await handleIssueShow(s, { issue_ref: ref });
    assert(!('approval' in show.issue), 'issue_show carries no approval field');
    assert(show.issue.source === 'prompt', 'issue_show returns source');
    const listed = (await handleIssueList(s, {})).find(i => i.issue_ref === ref);
    assert(!!listed && !('approval' in listed), 'issue_list carries no approval field');
    assert((await s.getChunk(created.id))?.issue_approval === '', 'issue_approval is never written: it stays empty on a new bead');
    await handleIssueUpdate(s, { issue_ref: ref, description: '# Problem\nSlow and edited.' }, embedder);
    assert((await s.getChunk(created.id))?.issue_approval === '', 'issue_update does not write it either');
  });
  await withStorage('kg-approval-crlf-', async (s) => {
    const r = await handleIssueCreate(s, embedder, linker, { title: '  Epic with CRLF \r\n', description: '# Problem\r\nSlow.\r\n\r\nMore.\r\n', source: 'prompt' }, 'kg');
    const c = await s.getChunk(r.id);
    assert(c?.content === 'Epic with CRLF\n\n# Problem\nSlow.\n\nMore.', 'issue_create: CRLF becomes LF and the title is trimmed (CI recomputes the same hash)', JSON.stringify(c?.content));
  });
  const repo = new URL('..', import.meta.url).pathname;
  assert(!readFileSync(join(repo, 'src', 'client.ts'), 'utf-8').includes("'issue_approve'"), 'issue_approve is not registered as an MCP tool');
  assert(!readFileSync(join(repo, 'src', 'daemon.ts'), 'utf-8').includes("issue_approve"), 'the daemon no longer routes issue_approve');
}

await partD();
async function partE(): Promise<void> {
  console.error('\n📋 Part E: the 30,000 cap holds in the daemon handlers, not only in the MCP schema');
  const embedder = { embed: async () => ONE } as any;
  const linker = { relinkChunk: async () => [], autoLink: async () => [] } as any;
  const refusal = (n: string): string => `description is ${n} characters, over the limit of 30,000 | fix: shorten the Epic`;
  const refused = async (fn: () => Promise<unknown>): Promise<string> => { try { await fn(); return ''; } catch (e) { return (e as Error).message; } };
  await withStorage('kg-approval-e-', async (s) => {
    const ok = await handleIssueCreate(s, embedder, linker, { title: 'Cap', description: 'x'.repeat(30000), source: 'prompt' }, 'kg');
    assert((await s.getChunk(ok.id))?.content === `Cap\n\n${'x'.repeat(30000)}`, 'create: exactly 30,000 characters is stored whole');
    const msg = await refused(() => handleIssueCreate(s, embedder, linker, { title: 'Cap2', description: 'x'.repeat(30001), source: 'prompt' }, 'kg'));
    assert(msg === refusal('30,001'), 'create: 30,001 characters is refused with the one line', msg);
    const emoji = await refused(() => handleIssueCreate(s, embedder, linker, { title: 'Cap3', description: '😀'.repeat(15001), source: 'prompt' }, 'kg'));
    assert(emoji === refusal('30,002'), 'create: 15,001 emoji (30,002 UTF-16 units) is refused', emoji);
    const stored = await handleIssueCreate(s, embedder, linker, { title: 'Cap4', description: '😀'.repeat(15000), source: 'prompt' }, 'kg');
    assert(!!stored.issue_ref, 'create: 15,000 emoji (30,000 units) is stored');

    const ref = ok.issue_ref;
    const up = await refused(() => handleIssueUpdate(s, { issue_ref: ref, description: 'y'.repeat(30001) }, embedder));
    assert(up === refusal('30,001'), 'update: 30,001 characters is refused with the one line', up);
    assert((await s.getChunk(ok.id))?.content === `Cap\n\n${'x'.repeat(30000)}`, 'update: the refused text left the bead unchanged');
    await handleIssueUpdate(s, { issue_ref: ref, description: 'y'.repeat(30000) }, embedder);
    assert((await s.getChunk(ok.id))?.content === `Cap\n\n${'y'.repeat(30000)}`, 'update: exactly 30,000 characters is stored');
  });
  // a bead already over the cap (loaded from a sync file) stays editable by metadata
  const syncRoot = realpathSync(mkdtempSync(join(tmpdir(), 'kg-approval-e-sync-')));
  const syncDir = join(syncRoot, 'sync');
  try {
    await withStorage('kg-approval-e-a-', async (a) => {
      await a.createChunk(issueChunk('e1', { content: `Title e1\n\n${'z'.repeat(32000)}` }));
      await exportChunkToFile((await a.getChunk('e1'))!, syncDir);
    });
    await withStorage('kg-approval-e-b-', async (b) => {
      await importAll(syncDir, b, embedder, linker, {} as any);
      const c = await b.findChunkBySyncId('sync-e1');
      assert(c?.content === `Title e1\n\n${'z'.repeat(32000)}`, 'sync import loads a 32,000-character bead whole');
      const ref = c!.issue_ref!;
      await handleIssueUpdate(b, { issue_ref: ref, status: 'in_progress' }, embedder);
      await handleIssueUpdate(b, { issue_ref: ref, priority: 'p1' }, embedder);
      await handleIssueUpdate(b, { issue_ref: ref, title: 'Title e1 renamed' }, embedder);
      const after = await b.findChunkBySyncId('sync-e1');
      assert(after?.issue_status === 'in_progress' && after.issue_priority === 'p1' && after.content.startsWith('Title e1 renamed\n\n'), 'status, priority and title updates of an over-cap bead are accepted');
    });
  } finally { rmSync(syncRoot, { recursive: true, force: true }); }
}

await partE();
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
