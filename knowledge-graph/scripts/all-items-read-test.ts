#!/usr/bin/env npx tsx
/**
 * Every read that means "all" asks for ALL_ITEMS (packet dogfood6b, rows E-1). A limit spy wraps a real temp
 * storage and records the limit of each listChunks call, so no test needs 10,000 items. No daemon, no Ollama;
 * the `kg list` row needs `npm run build` and talks to a stand-in daemon port.
 * Usage: npx tsx scripts/all-items-read-test.ts
 */
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, realpathSync } from 'fs';
import { join, dirname } from 'path';
import { tmpdir } from 'os';
import { fileURLToPath } from 'url';
import { randomUUID } from 'crypto';
import { createServer } from 'http';
import { spawn } from 'child_process';
import { createStorage, ALL_ITEMS, type IStorage, type StorageBackend } from '../src/storage/interface.js';
import { EMBEDDING_DIMENSIONS } from '../src/types.js';
import { exportAll } from '../src/sync/export.js';
import { loadSyncBase } from '../src/sync/sync-base.js';
import { backfillSyncIds } from '../src/sync/migrate.js';
import { handleExport } from '../src/tools/export.js';
import { handleBriefing } from '../src/tools/briefing.js';
import { handleIssueList } from '../src/tools/issue.js';
import { handleIssueStepsSync } from '../src/tools/issue-steps.js';
import { handleList } from '../src/tools/list.js';
import { loadKnowledgeIndex } from '../src/links/knowledge.js';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const ZERO = new Array(EMBEDDING_DIMENSIONS).fill(0);
const tmp = (p: string) => realpathSync(mkdtempSync(join(tmpdir(), p)));

function input(n: number, extra: Record<string, unknown> = {}): any {
  const id = randomUUID();
  return {
    id, sync_id: `sync-${n}`, content: `content ${n}`, summary: `summary ${n}`, embedding: ZERO, source: null,
    category: 'fact', domain: 'test', importance: 'medium', layer: 'core-knowledge', keywords: ['all'], entities: [], tags: [],
    version: 1, confidence: 0.5, validation_count: 0, refutation_count: 0, last_validated_at: '', lifecycle: 'active', access_count: 0, ...extra,
  };
}

/** A storage whose listChunks calls are recorded; every other member is the real storage's. */
function spy(real: IStorage): { storage: IStorage; limits: Array<number | undefined> } {
  const limits: Array<number | undefined> = [];
  const storage = new Proxy(real, {
    get(target, prop) {
      if (prop === 'listChunks') return (filters: any, limit?: number) => { limits.push(limit); return target.listChunks(filters, limit); };
      const v = (target as any)[prop];
      return typeof v === 'function' ? v.bind(target) : v;
    },
  });
  return { storage, limits };
}
const everyItem = (limits: Array<number | undefined>): boolean => limits.length > 0 && limits.every(l => l === ALL_ITEMS);

async function backendRows(backend: StorageBackend): Promise<void> {
  console.error(`\n📋 ${backend}: the limit of every read that means all`);
  const root = tmp('kg-all-items-');
  const syncDir = join(root, 'sync');
  mkdirSync(join(syncDir, 'chunks'), { recursive: true });
  const real = await createStorage(backend, join(root, 'data', 'knowledge'));
  try {
    for (let n = 1; n <= 3; n++) await real.createChunk(input(n));
    await real.createChunk(input(4, { sync_id: '' }));
    await real.createChunk(input(5, { category: 'issue', issue_ref: 'kg-aaa', issue_status: 'open', issue_priority: 'p2', sync_id: 'sync-5' }));

    assert((await real.listChunks({}, ALL_ITEMS)).length === 5, 'listChunks({}, ALL_ITEMS) returns every item');

    let s = spy(real);
    await exportAll(s.storage, syncDir);
    assert(everyItem(s.limits), 'exportAll reads with ALL_ITEMS', JSON.stringify(s.limits));

    // a base file that does not parse is reseeded from the database
    writeFileSync(`${real.dbPath}.synced.json`, '{cut off');
    s = spy(real);
    await loadSyncBase(s.storage);
    assert(everyItem(s.limits), 'loadSyncBase reseed reads with ALL_ITEMS', JSON.stringify(s.limits));

    s = spy(real);
    await backfillSyncIds(s.storage);
    assert(everyItem(s.limits), 'the sync id fill-in reads with ALL_ITEMS', JSON.stringify(s.limits));

    s = spy(real);
    await handleExport(s.storage, 'domain', undefined, 'json', false);
    assert(everyItem(s.limits), 'handleExport reads with ALL_ITEMS', JSON.stringify(s.limits));

    s = spy(real);
    await handleBriefing(s.storage, undefined, 5, 7);
    assert(everyItem(s.limits), 'handleBriefing reads with ALL_ITEMS', JSON.stringify(s.limits));

    s = spy(real);
    await handleIssueList(s.storage, {});
    assert(everyItem(s.limits), 'issue_list reads with ALL_ITEMS', JSON.stringify(s.limits));

    s = spy(real);
    await handleIssueStepsSync(s.storage, { epic_ref: 'kg-aaa', packet_id: 'pkt', steps: [] }).catch(() => undefined);
    assert(everyItem(s.limits), 'the step list reads with ALL_ITEMS', JSON.stringify(s.limits));

    s = spy(real);
    await loadKnowledgeIndex(s.storage, [{ id: 'x', issue_ref: 'kg-aaa' }]);
    assert(everyItem(s.limits), 'loadKnowledgeIndex reads with ALL_ITEMS', JSON.stringify(s.limits));

    // a caller that gives a number keeps it
    s = spy(real);
    const r = await handleList(s.storage, {}, 2);
    assert(s.limits[0] === 2 && r.chunks.length === 2, 'knowledge_list with limit 2 records 2 and returns 2');
    s = spy(real);
    const all = await handleList(s.storage, {}, ALL_ITEMS);
    assert(s.limits[0] === ALL_ITEMS && all.chunks.length >= 4, 'the list handler called with ALL_ITEMS records ALL_ITEMS and returns every item');
  } finally { await real.close(); rmSync(root, { recursive: true, force: true }); }
}

/** `kg list` against a stand-in daemon port that records the request body. */
async function kgListRow(): Promise<void> {
  console.error('\n📋 kg list: the request it sends');
  const root = tmp('kg-all-items-cli-');
  const kgDir = join(root, '.knowledge-graph');
  mkdirSync(join(kgDir, 'data'), { recursive: true });
  const projectId = randomUUID();
  writeFileSync(join(kgDir, 'config.json'), JSON.stringify({
    version: 1, project_id: projectId, project_name: 'all-items-test', created_at: new Date().toISOString(),
    daemon: { port_range_start: 0, idle_timeout_ms: 60_000 }, overrides: {},
  }));
  let body: any = null;
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', d => { raw += d; });
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/health') { res.end(JSON.stringify({ status: 'ok', project_id: projectId })); return; }
      body = JSON.parse(raw);
      res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { chunks: [] } }));
    });
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  try {
    writeFileSync(join(kgDir, 'daemon.port'), String((server.address() as { port: number }).port));
    const child = spawn(process.execPath, [join(REPO, 'dist', 'cli.js'), 'list', '--session', 'all-items-test'], {
      cwd: root, env: { ...process.env, HOME: root, CLAUDE_PROJECT_DIR: '', CLAUDE_CODE_SESSION_ID: '', KG_SESSIONS_DIR: join(root, '.sessions') }, stdio: 'ignore',
    });
    await new Promise<void>(r => child.on('close', () => r()));
    assert(body?.method === 'knowledge_list', 'kg list sent a knowledge_list request', JSON.stringify(body));
    assert(body?.params?.limit === ALL_ITEMS, 'kg list sends limit equal to ALL_ITEMS', `sent ${body?.params?.limit}`);
  } finally { server.close(); rmSync(root, { recursive: true, force: true }); }
}

await backendRows('kuzu');
// SurrealDB: not run here, because the KuzuDB and SurrealDB native addons must not share a process; scripts/surreal-storage-test.ts runs every storage method on SurrealDB in a process of its own.
await kgListRow();
console.error(`\n${failed ? '❌' : '✅'} all-items-read-test: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
