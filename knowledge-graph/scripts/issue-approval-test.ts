#!/usr/bin/env npx tsx
/**
 * The approved mark on a bead (PR spec 8.2, 8.4, 14.4), server side. Temp KuzuDB, fake
 * embedder, no Ollama, no daemon.
 *   Part A (task A1): the issue_approval column round-trips through create, update and the
 *     delete-and-recreate path of a re-embed.
 *   Part B (task A2): the sync file carries it (new, updated, metadata-only import).
 *   Part C (task A3): issue_create source, the 20,000 cap, MAX_EMBED_CHARS.
 *   Part D (task A4): issue_approve, approval in issue_show / issue_list, void after an edit.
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
import { handleIssueCreate, handleIssueApprove, handleIssueShow, handleIssueList, handleIssueUpdate } from '../src/tools/issue.js';
import { createHash } from 'crypto';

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
  console.error('\n📋 Part C: source, the 20,000 cap, MAX_EMBED_CHARS (task A3)');
  assert(MAX_EMBED_CHARS === 5000, 'MAX_EMBED_CHARS is 5,000');
  assert(ISSUE_DESCRIPTION_MAX === 20000, 'the bead description cap is 20,000');
  assert(issueDescriptionSchema.safeParse('x'.repeat(20000)).success, 'the schema accepts 20,000 characters');
  assert(!issueDescriptionSchema.safeParse('x'.repeat(20001)).success, 'the schema refuses 20,001 characters');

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
  console.error('\n📋 Part D: issue_approve, approval in issue_show / issue_list (task A4)');
  const embedder = { embed: async () => ONE } as any;
  const linker = { relinkChunk: async () => [], autoLink: async () => [] } as any;
  await withStorage('kg-approval-d-', async (s) => {
    const created = await handleIssueCreate(s, embedder, linker, { title: 'Epic', description: '# Problem\nSlow.', source: 'prompt' }, 'kg');
    const ref = created.issue_ref;
    let show = await handleIssueShow(s, { issue_ref: ref });
    assert(show.issue.approval === null, 'issue_show: approval is null before approval');
    assert(show.issue.source === 'prompt', 'issue_show returns source');

    let err = '';
    try { await handleIssueApprove(s, { issue_ref: ref, by: 'Kiet', expected_version: 99 }); } catch (e) { err = (e as Error).message; }
    assert(/Version conflict/.test(err), 'issue_approve with a stale expected_version is refused', err);
    err = '';
    try { await handleIssueApprove(s, { issue_ref: ref, by: 'Kiet', expected_content_sha256: 'f'.repeat(64) }); } catch (e) { err = (e as Error).message; }
    assert(/Content changed/.test(err) && !(await handleIssueShow(s, { issue_ref: ref })).issue.approval, 'issue_approve with a stale expected_content_sha256 is refused and stores nothing', err);
    err = '';
    try { await handleIssueApprove(s, { issue_ref: ref, by: '  ' }); } catch (e) { err = (e as Error).message; }
    assert(/requires by/.test(err), 'issue_approve needs a name', err);

    const before = await s.getChunk(created.id);
    const r = await handleIssueApprove(s, { issue_ref: ref, by: 'Kiet', expected_version: before!.version });
    const sha = createHash('sha256').update(before!.content).digest('hex');
    assert(r.approval.by === 'Kiet' && r.approval.content_sha256 === sha && /^\d{4}-\d\d-\d\dT/.test(r.approval.at), 'issue_approve stores name, time and the content hash');
    assert((await s.getChunk(created.id))!.version === before!.version, 'an approval does not raise the version');
    show = await handleIssueShow(s, { issue_ref: ref });
    assert(show.issue.approval?.valid === true && show.issue.approval.by === 'Kiet' && show.issue.approval.content_sha256 === sha, 'issue_show reports the approval valid');
    const listed = (await handleIssueList(s, {})).find(i => i.issue_ref === ref);
    assert(listed?.approval?.valid === true, 'issue_list returns the approval');

    await handleIssueUpdate(s, { issue_ref: ref, description: '# Problem\nSlow and edited.' }, embedder);
    show = await handleIssueShow(s, { issue_ref: ref });
    assert(show.issue.approval?.valid === false && show.issue.approval.by === 'Kiet', 'an edit of the description voids it, with no call that clears it');

    err = '';
    try { await handleIssueApprove(s, { issue_ref: 'kg-nope', by: 'Kiet' }); } catch (e) { err = (e as Error).message; }
    assert(/not found/i.test(err), 'issue_approve on an unknown ref: not found', err);
  });
  await withStorage('kg-approval-crlf-', async (s) => {
    const r = await handleIssueCreate(s, embedder, linker, { title: '  Epic with CRLF \r\n', description: '# Problem\r\nSlow.\r\n\r\nMore.\r\n', source: 'prompt' }, 'kg');
    const c = await s.getChunk(r.id);
    assert(c?.content === 'Epic with CRLF\n\n# Problem\nSlow.\n\nMore.', 'issue_create: CRLF becomes LF and the title is trimmed (CI recomputes the same hash)', JSON.stringify(c?.content));
  });
  const repo = new URL('..', import.meta.url).pathname;
  assert(!readFileSync(join(repo, 'src', 'client.ts'), 'utf-8').includes("'issue_approve'"), 'issue_approve is not registered as an MCP tool');
  assert(readFileSync(join(repo, 'src', 'daemon.ts'), 'utf-8').includes("case 'issue_approve':"), 'the daemon routes issue_approve');
}

await partD();
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
