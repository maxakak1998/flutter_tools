#!/usr/bin/env npx tsx

/**
 * Ghost-issue fix test (spec 8.7 / 14.1).
 *
 * Part A (source, temp KuzuDB, fake embeddings, no Ollama):
 *   - knowledge_evolve on an issue chunk is refused (validation, names issue_update), no chunk created
 *   - issue_update title / description edits in place: no new chunk, content + summary + version change,
 *     re-embedded only when the text changed
 *   - issue_list / issue_ready / issue_stale ignore issue-category chunks with an empty issue_ref
 * Part B (built dist/ daemon, temp project, the fake Ollama of scripts/fake-ollama.ts, no real Ollama): run `npm run build` first.
 *   - issue_update reaches the sync file
 *   - scripts/cleanup-ghost-issues.ts: dry run lists archive ghosts and changes nothing;
 *     --apply deletes them AND their sync files; real issues and non-archive chunks survive.
 */

import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { randomUUID } from 'crypto';
import { spawnSync } from 'child_process';
import { createStorage } from '../src/storage/interface.js';
import { EMBEDDING_DIMENSIONS } from '../src/types.js';
import { handleEvolve } from '../src/tools/evolve.js';
import { handleIssueUpdate, handleIssueList, handleIssueReady, handleIssueStale } from '../src/tools/issue.js';
import { classifyError } from '../src/client.js';
import { startFakeOllama } from './fake-ollama.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const ZERO = new Array(EMBEDDING_DIMENSIONS).fill(0);
let embedCalls = 0;
const embedder = { embed: async () => { embedCalls++; return ZERO; } } as any;
const linker = { relinkChunk: async () => [] } as any;

function chunk(id: string, extra: Record<string, unknown> = {}) {
  return {
    id, sync_id: `sync-${id}`, content: `Title ${id}\n\nbody ${id}`, summary: `Title ${id}`,
    embedding: ZERO, source: null, category: 'issue', domain: 'issues', importance: 'medium',
    layer: 'core-knowledge', keywords: ['issue'], entities: [], tags: [], version: 1,
    confidence: 0.5, validation_count: 0, refutation_count: 0, last_validated_at: '',
    lifecycle: 'active', access_count: 0,
    issue_ref: `kg-${id}`, issue_status: 'open', issue_priority: 'p2', blocked_by: [],
    ...extra,
  } as any;
}

async function partA(): Promise<void> {
  console.error('\n📋 Part A: handlers (temp KuzuDB)');
  const dir = mkdtempSync(join(tmpdir(), 'kg-ghost-a-'));
  const storage = await createStorage('kuzu', join(dir, 'data', 'knowledge'));
  try {
    await storage.createChunk(chunk('a1'));
    const before = (await storage.listChunks({}, 1000)).length;

    // evolve refused
    let err: unknown = null;
    try { await handleEvolve(storage, embedder, linker, 'a1', 'new text', undefined, 'edit'); } catch (e) { err = e; }
    assert(err instanceof Error && /issue_update/.test(err.message), 'evolve on an issue chunk throws naming issue_update', String(err));
    assert(!!err && classifyError(err).code === 'validation', 'the refusal classifies as a validation error', err ? classifyError(err).code : 'no error');
    assert((await storage.listChunks({}, 1000)).length === before, 'refused evolve creates no chunk');

    // a category-issue chunk with no ref is ordinary knowledge: evolve works, no ghost in issue_list
    await storage.createChunk(chunk('n1', { issue_ref: '', issue_status: '', issue_priority: '', summary: 'Loose finding' }));
    let noRefErr: unknown = null;
    try { await handleEvolve(storage, embedder, linker, 'n1', 'Loose finding v2', undefined, 'edit'); } catch (e) { noRefErr = e; }
    assert(noRefErr === null, 'evolve on a no-ref issue-category chunk succeeds', String(noRefErr));
    assert((await storage.getChunk('n1'))?.content === 'Loose finding v2', 'the no-ref chunk was updated');
    const afterNoRef = await handleIssueList(storage, { include_closed: true });
    assert(afterNoRef.length === 1 && afterNoRef[0].issue_ref === 'kg-a1', 'issue_list shows neither the no-ref chunk nor its archive', JSON.stringify(afterNoRef.map(i => i.issue_ref)));

    // issue_update text edit
    const beforeEdit = (await storage.listChunks({}, 1000)).length;
    embedCalls = 0;
    const r = await handleIssueUpdate(storage, { issue_ref: 'kg-a1', title: 'New title', description: 'New body' }, embedder);
    const after = await storage.getChunk('a1');
    assert((await storage.listChunks({}, 1000)).length === beforeEdit, 'issue_update text edit creates no chunk');
    assert(after?.content === 'New title\n\nNew body', 'content is title + blank line + description', JSON.stringify(after?.content));
    assert(after?.summary === 'New title', 'summary follows the title', after?.summary);
    assert(after?.version === 2 && r.version === 2, 'version raised once');
    assert(embedCalls === 1, 're-embedded once when the text changed', String(embedCalls));

    // title only keeps the description
    await handleIssueUpdate(storage, { issue_ref: 'kg-a1', title: 'Third title' }, embedder);
    assert((await storage.getChunk('a1'))?.content === 'Third title\n\nNew body', 'title-only edit keeps the description');
    // description only keeps the title; empty description clears it
    await handleIssueUpdate(storage, { issue_ref: 'kg-a1', description: '' }, embedder);
    assert((await storage.getChunk('a1'))?.content === 'Third title', 'empty description clears the body');

    // status-only update does not re-embed
    embedCalls = 0;
    await handleIssueUpdate(storage, { issue_ref: 'kg-a1', status: 'in_progress' }, embedder);
    assert(embedCalls === 0, 'status-only update does not re-embed');

    // read side ignores empty issue_ref
    await storage.createChunk(chunk('g1', { issue_ref: '', issue_status: '', issue_priority: '', summary: '[ARCHIVED v1] ghost', tags: ['archived'] }));
    const list = await handleIssueList(storage, { include_closed: true });
    assert(list.length === 1 && list[0].issue_ref === 'kg-a1', 'issue_list ignores a chunk with an empty issue_ref', JSON.stringify(list.map(i => i.issue_ref)));
    assert((await handleIssueReady(storage)).every(i => i.issue_ref !== ''), 'issue_ready ignores it');
    assert((await handleIssueStale(storage, { days: 0, now: '2999-01-01T00:00:00Z' })).every(i => i.issue_ref !== ''), 'issue_stale ignores it');
  } finally {
    await storage.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------- Part B
async function waitFor(pred: () => boolean | Promise<boolean>, ms: number): Promise<boolean> {
  const t = Date.now();
  while (Date.now() - t < ms) { if (await pred()) return true; await new Promise(r => setTimeout(r, 150)); }
  return false;
}

async function partB(): Promise<void> {
  console.error('\n📋 Part B: daemon + cleanup script (temp project, built dist/)');
  const { ensureDaemon } = await import('../dist/daemon-manager.js');
  const { loadConfig } = await import('../dist/config.js');
  const { rpcCall } = await import('../dist/client.js');

  const projectDir = mkdtempSync(join(tmpdir(), 'kg-ghost-b-'));
  const kgDir = join(projectDir, '.knowledge-graph');
  mkdirSync(join(kgDir, 'data'), { recursive: true });
  const projectId = randomUUID();
  const projectConfig = {
    version: 1, project_id: projectId, project_name: 'ghosttest', created_at: new Date().toISOString(),
    daemon: { port_range_start: 0, idle_timeout_ms: 60_000 }, overrides: {},
  };
  writeFileSync(join(kgDir, 'config.json'), JSON.stringify(projectConfig));
  const project = {
    projectId, projectName: 'ghosttest', projectDir, kgDir, dbPath: join(kgDir, 'data', 'knowledge'),
    configPath: join(kgDir, 'config.json'), daemonPortFile: join(kgDir, 'daemon.port'), daemonPidFile: join(kgDir, 'daemon.pid'), config: projectConfig,
  };
  const fake = await startFakeOllama();
  const config = loadConfig();
  config.ollama.url = fake.url;
  const url: string = await ensureDaemon(project as any, config);
  const rpc = (m: string, p: Record<string, unknown> = {}) => rpcCall(url, m, { client_session_id: 'ghost-test', ...p }) as Promise<any>;
  const syncFile = (syncId: string) => join(kgDir, 'sync', 'chunks', `${syncId}.json`);
  const meta = (summary: string, extra: Record<string, unknown> = {}) => ({
    summary, keywords: ['ghost', 'test'], domain: 'ghost-test', category: 'issue', importance: 'low', ...extra,
  });

  try {
    const created = await rpc('issue_create', { title: 'Real issue', description: 'real body' });
    const ghostA = await rpc('knowledge_store', { content: 'archived body one', metadata: meta('[ARCHIVED v1] ghost one', { tags: ['archived'] }) });
    const ghostB = await rpc('knowledge_store', { content: 'archived body two zzz', metadata: meta('[ARCHIVED v2] ghost two', { tags: ['archived'] }) });
    const keeper = await rpc('knowledge_store', { content: 'a real finding stored with category issue', metadata: meta('Keeper finding no ref') });
    const all = (await rpc('knowledge_list', { filters: { category: 'issue' }, limit: 100 })).chunks as any[];
    const syncIdOf = (id: string) => all.find(c => c.id === id)?.sync_id as string;
    const files = [created.id, ghostA.id, ghostB.id, keeper.id].map(syncIdOf);
    assert(files.every(Boolean), 'knowledge_list exposes sync_id and issue_ref', JSON.stringify(all[0]));
    assert(await waitFor(() => files.every(f => f && existsSync(syncFile(f))), 20_000), 'all four chunks exported to the sync folder');

    // issue_update -> sync file carries new text
    await rpc('issue_update', { issue_ref: created.issue_ref, title: 'Renamed issue', description: 'edited body' });
    const ok = await waitFor(() => {
      try { return JSON.parse(readFileSync(syncFile(files[0]), 'utf-8')).content === 'Renamed issue\n\nedited body'; } catch { return false; }
    }, 20_000);
    assert(ok, 'sync file carries the edited title and description');
    const afterEdit = (await rpc('knowledge_list', { filters: { category: 'issue' }, limit: 100 })).total;
    assert(afterEdit === 4, 'issue_update created no extra chunk', String(afterEdit));
    let evolveErr = '';
    try { await rpc('knowledge_evolve', { id: created.id, new_content: 'x', reason: 'r' }); } catch (e) { evolveErr = String(e); }
    assert(/issue_update/.test(evolveErr), 'daemon refuses knowledge_evolve on an issue', evolveErr);

    const run = (...args: string[]) => spawnSync('npx', ['tsx', 'scripts/cleanup-ghost-issues.ts', '--project', projectDir, ...args], { encoding: 'utf-8', timeout: 120_000 });

    const dry = run('--dry-run');
    const dryOut = dry.stdout + dry.stderr;
    assert(dry.status === 0, 'dry run exits 0', dryOut);
    assert(dryOut.includes(ghostA.id) && dryOut.includes(ghostB.id), 'dry run lists both planted ghosts');
    assert(dryOut.includes(syncIdOf(ghostA.id)) && dryOut.includes('ghost one'), 'dry run line shows sync file and summary');
    assert(!dryOut.includes(keeper.id) || /skipp/i.test(dryOut), 'dry run does not offer the keeper for deletion');
    assert(/total:?\s*2/i.test(dryOut), 'dry run prints total 2', dryOut);
    assert(files.every(f => existsSync(syncFile(f))), 'dry run removed no sync file');
    assert((await rpc('knowledge_list', { filters: { category: 'issue' }, limit: 100 })).total === 4, 'dry run deleted no chunk');

    const real = run('--apply');
    assert(real.status === 0, 'apply exits 0', real.stdout + real.stderr);
    assert(await waitFor(() => !existsSync(syncFile(syncIdOf(ghostA.id))) && !existsSync(syncFile(syncIdOf(ghostB.id))), 20_000), 'apply removed the ghosts\' sync files');
    const left = (await rpc('knowledge_list', { filters: { category: 'issue' }, limit: 100 })).chunks.map((c: any) => c.id);
    assert(left.length === 2 && left.includes(created.id) && left.includes(keeper.id), 'apply kept the real issue and the non-archive chunk', JSON.stringify(left));
    assert(existsSync(syncFile(files[0])) && existsSync(syncFile(files[3])), 'kept chunks keep their sync files');
  } finally {
    try { await fetch(`${url}/rpc/shutdown`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ force: true }) }); } catch { /* ignore */ }
    await new Promise(r => setTimeout(r, 1500));
    await fake.close();
    rmSync(projectDir, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  try { await partA(); } catch (e) { console.error('  💥 Part A', e instanceof Error ? e.stack : e); failed++; }
  try { await partB(); } catch (e) { console.error('  💥 Part B', e instanceof Error ? e.stack : e); failed++; }
  console.error(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
main();
