#!/usr/bin/env npx tsx
/**
 * The daemon's sync wiring (team readiness sub-project 2, task A4). Needs `npm run build`.
 * A temp project, a temp daemon from dist/ with the fake Ollama, KG_SESSIONS_DIR and HOME in temp folders.
 *   R9 the daemon raises kg_format at start; a newer project refuses every write
 *   R7 a fresh folder without manifest.json imports its sync files at start
 *   R2 a mutating call imports a pulled file first (an issue_update right after a pull keeps both changes)
 *   R3 sync_resolve answers through resolveConflict
 */
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, readdirSync, realpathSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { startTempDaemon } from './fixtures/pr-daemon.js';
import { stableStringify, computeContentHash } from '../src/sync/format.js';
import { KG_FORMAT } from '../src/version.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(fn: () => T | Promise<T>, ok: (v: T) => boolean, ms = 6000): Promise<T> {
  const end = Date.now() + ms;
  let v = await fn();
  while (!ok(v) && Date.now() < end) { await sleep(100); v = await fn(); }
  return v;
}

async function main(): Promise<void> {
  console.error('🧪 Sync daemon test');
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'kg-sync-daemon-')));
  process.env.HOME = join(root, 'home');
  process.env.KG_SESSIONS_DIR = join(root, 'sessions');
  mkdirSync(process.env.HOME, { recursive: true });
  const proj = join(root, 'proj');
  const kgDir = join(proj, '.knowledge-graph');
  const syncDir = join(kgDir, 'sync');
  mkdirSync(join(syncDir, 'chunks'), { recursive: true });
  const cfgPath = join(kgDir, 'config.json');
  writeFileSync(cfgPath, JSON.stringify({ version: 2, project_id: 'sync-daemon', project_name: 'sync-daemon', created_at: '2026-12-10T00:00:00Z', daemon: { port_range_start: 0, idle_timeout_ms: 60000 }, overrides: {} }, null, 2) + '\n');
  // A teammate's chunk, already in the sync folder of a fresh clone: no manifest.json (R7).
  const pre = { sync_id: 'pre-1', version: 1, content: 'pre-existing knowledge', content_hash: computeContentHash('pre-existing knowledge'), summary: 'pre-existing', domain: 'test', category: 'fact', importance: 'medium', layer: 'core-knowledge', keywords: ['pre'], entities: [], tags: [], lifecycle: 'active', source: '', created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-01T00:00:00.000Z' };
  writeFileSync(join(syncDir, 'chunks', 'pre-1.json'), stableStringify(pre) + '\n');

  const d = await startTempDaemon(proj);
  try {
    assert(JSON.parse(readFileSync(cfgPath, 'utf-8')).kg_format === KG_FORMAT, `R9: the daemon raised kg_format to ${KG_FORMAT} at start`);
    const list = await until(() => d.rpc('knowledge_list', {}) as Promise<any>, (v) => JSON.stringify(v).includes('pre-existing'));
    assert(JSON.stringify(list).includes('pre-existing'), 'R7: a sync folder without manifest.json is imported at start');

    const created: any = await d.rpc('issue_create', { title: 'Daemon R2 bead', description: 'r2 check', priority: 'p2' });
    const ref: string = created.issue_ref;
    const fileOfRef = () => readdirSync(join(syncDir, 'chunks')).map((f) => join(syncDir, 'chunks', f)).find((p) => { try { return JSON.parse(readFileSync(p, 'utf-8')).issue_ref === ref; } catch { return false; } });
    const path = await until(fileOfRef, (p) => !!p);
    assert(!!path, 'issue_create exported its file', ref);

    // A teammate's pull changes the status in the file.
    const f = JSON.parse(readFileSync(path!, 'utf-8'));
    writeFileSync(path!, stableStringify({ ...f, issue_status: 'in_progress', version: f.version + 1, updated_at: new Date().toISOString() }) + '\n');
    await d.rpc('issue_update', { issue_ref: ref, priority: 'p0' });
    const shown: any = await d.rpc('issue_show', { issue_ref: ref });
    const issue = shown.issue ?? shown;
    assert(issue.status === 'in_progress' && issue.priority === 'p0', 'R2: the pulled status and the local priority both survive', JSON.stringify(issue).slice(0, 400));
    const onDisk = await until(() => JSON.parse(readFileSync(path!, 'utf-8')), (v: any) => v.issue_priority === 'p0');
    assert(onDisk.issue_status === 'in_progress' && onDisk.issue_priority === 'p0', 'R2: the file carries both');

    // R9: a newer project (a teammate raised kg_format) refuses every write.
    writeFileSync(cfgPath, JSON.stringify({ ...JSON.parse(readFileSync(cfgPath, 'utf-8')), kg_format: 99 }, null, 2) + '\n');
    await d.rpc('issue_update', { issue_ref: ref, priority: 'p1' });
    const st: any = await until(() => existsSync(join(syncDir, '.status.json')) ? JSON.parse(readFileSync(join(syncDir, '.status.json'), 'utf-8')) : null, (v) => !!v);
    assert(st?.export_refused === `this project needs kg format 99, this kg has ${KG_FORMAT}: update kg`, 'R9: status export_refused', JSON.stringify(st));
    assert(JSON.parse(readFileSync(path!, 'utf-8')).issue_priority === 'p0', 'R9: the file is not written');
    writeFileSync(cfgPath, JSON.stringify({ ...JSON.parse(readFileSync(cfgPath, 'utf-8')), kg_format: 1 }, null, 2) + '\n');
    await d.rpc('issue_update', { issue_ref: ref, priority: 'p3' });
    const back = await until(() => ({ priority: JSON.parse(readFileSync(path!, 'utf-8')).issue_priority, status: existsSync(join(syncDir, '.status.json')) }), (v) => v.priority === 'p3' && !v.status);
    assert(back.priority === 'p3' && !back.status, 'R9 lifted: written again, status cleared', JSON.stringify(back));

    let err = '';
    try { await d.rpc('sync_resolve', { sync_id: 'zzzzzzzz', action: 'keep-local' }); } catch (e) { err = (e as Error).message; }
    assert(err.includes('No sync conflict'), 'sync_resolve goes through resolveConflict', err);
  } catch (e) {
    console.error(`  💥 ${e instanceof Error ? e.stack : e}`); failed++;
  } finally {
    await d.stop();
    rmSync(root, { recursive: true, force: true });
  }
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
}
main().catch((e) => { console.error('Fatal error:', e); process.exit(1); });
