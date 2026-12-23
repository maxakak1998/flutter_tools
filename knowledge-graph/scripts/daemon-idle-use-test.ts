#!/usr/bin/env npx tsx
/**
 * A daemon in use keeps running (dogfood 10 item 66, bead knowle-fe7z0tg). The idle countdown restarts at the end of every
 * call and never fires during one; /health probes do not count as use. Needs `npm run build`. Temp HOME, temp projects, a
 * temp daemon from dist/ with the fake Ollama and an idle limit of 2 s; no client is registered unless a case says so.
 *   R-12  a plain call every 700 ms for 7 s: one pid, every call answered, no `idle for` log line; a call of 3 s (fake Ollama
 *         delay) is answered and the daemon is still up 1 s after it; after the last call it stops within limit + 10 s
 *   E-14  only /health probes every 700 ms: the daemon stops within limit + 10 s
 *   E-12  a client that registers while a call is in flight stops the countdown; when it leaves, the countdown starts again
 *   E-11  a call answered with the importing line still counts as a call: the daemon stops afterwards
 * Run: npx tsx scripts/daemon-idle-use-test.ts
 */
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, realpathSync, rmSync } from 'fs';
import { request } from 'http';
import { join } from 'path';
import { tmpdir } from 'os';
import { startTempDaemon, type TempDaemon } from './fixtures/pr-daemon.js';
import type { FakeOllamaControl } from './fake-ollama.js';
import { stableStringify, computeContentHash } from '../src/sync/format.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const IDLE_MS = 2000;
const STOP_WITHIN_MS = IDLE_MS + 10_000;
const root = realpathSync(mkdtempSync(join(tmpdir(), 'kg-idle-use-')));
process.env.HOME = join(root, 'home');
process.env.KG_SESSIONS_DIR = join(root, 'sessions');
delete process.env.CLAUDE_PROJECT_DIR;
delete process.env.KG_TEST_STARTUP_IMPORT_DELAY_MS;
mkdirSync(process.env.HOME, { recursive: true });

function mkProject(name: string, files = 0): string {
  const proj = join(root, name);
  const kgDir = join(proj, '.knowledge-graph');
  mkdirSync(join(kgDir, 'sync', 'chunks'), { recursive: true });
  writeFileSync(join(kgDir, 'config.json'), JSON.stringify({ version: 2, project_id: name, project_name: name, created_at: '2026-12-23T00:00:00Z', daemon: { port_range_start: 0, idle_timeout_ms: IDLE_MS }, overrides: {} }, null, 2) + '\n');
  for (let i = 1; i <= files; i++) {
    const content = `idle use file ${name} number ${i}`;
    writeFileSync(join(kgDir, 'sync', 'chunks', `sync-${name}-${i}.json`), stableStringify({
      sync_id: `sync-${name}-${i}`, version: 1, content_hash: computeContentHash(content), content, summary: `summary ${name} ${i}`,
      domain: 'idle', category: 'fact', importance: 'medium', layer: 'core-knowledge', keywords: ['idle'], entities: [], tags: [],
      lifecycle: 'active', source: null, created_at: '2026-12-23T00:00:00.000Z', updated_at: '2026-12-23T00:00:00.000Z',
    }) + '\n');
  }
  return proj;
}

/** One POST on a connection of its own; null when the daemon does not answer. */
function post(url: string, path: string, body: unknown): Promise<{ status: number; json: any } | null> {
  return new Promise((resolve) => {
    const data = JSON.stringify(body);
    const req = request(`${url}${path}`, { method: 'POST', agent: false, timeout: 30_000, headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } }, (res) => {
      let text = '';
      res.on('data', (c) => { text += c; });
      res.on('end', () => { let json: any = null; try { json = JSON.parse(text); } catch { /* not JSON */ } resolve({ status: res.statusCode ?? 0, json }); });
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => req.destroy());
    req.end(data);
  });
}
const call = (url: string, method: string, params: Record<string, unknown> = {}) => post(url, '/rpc', { jsonrpc: '2.0', id: 'x', method, params: { client_session_id: 'idle-use-caller', session_id: 'idle-use-caller', ...params } });   // no pid: the call registers no client
function health(url: string): Promise<{ startup_import?: string } | null> {
  return new Promise((resolve) => {
    const req = request(`${url}/health`, { agent: false, timeout: 2000 }, (res) => {
      let text = '';
      res.on('data', (c) => { text += c; });
      res.on('end', () => { try { resolve(JSON.parse(text)); } catch { resolve(null); } });
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => req.destroy());
    req.end();
  });
}
async function importDone(url: string): Promise<boolean> {
  const end = Date.now() + 60_000;
  while (Date.now() < end) { if ((await health(url))?.startup_import === 'done') return true; await sleep(100); }
  return false;
}
/** Polls /health every `everyMs` until it fails; true when that happens within `ms`. */
async function stopsWithin(url: string, ms: number, everyMs = 300): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (!(await health(url))) return true; await sleep(everyMs); }
  return !(await health(url));
}
const pidOf = (proj: string): number => { try { return Number(readFileSync(join(proj, '.knowledge-graph', 'daemon.pid'), 'utf-8').trim()); } catch { return 0; } };
const logOf = (proj: string): string => { const f = join(proj, '.knowledge-graph', 'logs', 'daemon.log'); return existsSync(f) ? readFileSync(f, 'utf-8') : ''; };
const idleLines = (proj: string): string[] => logOf(proj).split('\n').filter((l) => l.includes('idle for'));

async function withDaemon(name: string, files: number, control: FakeOllamaControl, fn: (d: TempDaemon, proj: string) => Promise<void>): Promise<void> {
  const proj = mkProject(name, files);
  const d = await startTempDaemon(proj, control, { client: false });
  try { await fn(d, proj); }
  catch (e) { console.error(`  💥 ${e instanceof Error ? e.stack : e}`); failed++; }
  finally { await d.stop(); }
}

async function r12(): Promise<void> {
  console.error('\n📋 R-12: calls keep the daemon up, a long call is not cut off, then it stops');
  const control: FakeOllamaControl = {};
  await withDaemon('r12', 0, control, async (d, proj) => {
    assert(await importDone(d.url), 'setup: the startup import is done');
    const pid = pidOf(proj);
    let answered = 0; let calls = 0;
    const end = Date.now() + 7000;
    while (Date.now() < end) {
      calls++;
      const r = await call(d.url, 'issue_list', {});
      if (r && r.status === 200 && r.json && !r.json.error) answered++;
      await sleep(700);
    }
    assert(answered === calls && calls >= 9, 'R-12: a call every 700 ms for 7 s: every call is answered', `${answered} of ${calls}`);
    assert(pidOf(proj) === pid && !!(await health(d.url)), 'R-12: the same daemon pid is still up', `${pid} -> ${pidOf(proj)}`);
    assert(idleLines(proj).length === 0, 'R-12: no `idle for` line in the log', idleLines(proj).join(' | '));

    control.delayEmbedMs = 3000;
    const long = await call(d.url, 'knowledge_query', { query: 'a slow call' });
    assert(!!long && long.status === 200 && !long.json?.error, 'R-12: a call of 3 s (longer than the idle limit) is answered', JSON.stringify(long)?.slice(0, 300));
    await sleep(1000);
    assert(!!(await health(d.url)) && pidOf(proj) === pid && idleLines(proj).length === 0, 'R-12: the daemon is still up 1 s after it', idleLines(proj).join(' | '));
    control.delayEmbedMs = 0;
    const t0 = Date.now();
    assert(await stopsWithin(d.url, STOP_WITHIN_MS), `R-12: with no more calls it stops within the idle limit plus 10 s`, `${Date.now() - t0} ms`);
    assert(idleLines(proj).length === 1, 'R-12: it logged one `idle for` line when it stopped', idleLines(proj).join(' | '));
  });
}

async function e14(): Promise<void> {
  console.error('\n📋 E-14: /health probes are not use');
  await withDaemon('e14', 0, {}, async (d) => {
    assert(await importDone(d.url), 'setup: the startup import is done');
    const t0 = Date.now();
    assert(await stopsWithin(d.url, STOP_WITHIN_MS, 700), 'E-14: only /health probes every 700 ms: it stops within the idle limit plus 10 s', `${Date.now() - t0} ms`);
  });
}

async function e12(): Promise<void> {
  console.error('\n📋 E-12: a client that registers during a call stops the countdown; leaving starts it again');
  const control: FakeOllamaControl = { delayEmbedMs: 3000 };
  await withDaemon('e12', 0, control, async (d, proj) => {
    assert(await importDone(d.url), 'setup: the startup import is done');
    const slow = call(d.url, 'knowledge_query', { query: 'a slow call' });
    await sleep(500);
    const conn = await post(d.url, '/rpc/connect', { session_id: 'idle-use-client', pid: process.pid });
    assert(conn?.status === 200, 'E-12: the client registers while the call is in flight', JSON.stringify(conn));
    const r = await slow;
    assert(!!r && r.status === 200 && !r.json?.error, 'E-12: the call is answered');
    control.delayEmbedMs = 0;
    await sleep(IDLE_MS + 1500);
    assert(!!(await health(d.url)) && idleLines(proj).length === 0, 'E-12: with the client registered the daemon outlives the idle limit', idleLines(proj).join(' | '));
    await post(d.url, '/rpc/disconnect', { session_id: 'idle-use-client' });
    const t0 = Date.now();
    assert(await stopsWithin(d.url, STOP_WITHIN_MS), 'E-12: after the client leaves, no call in flight, it stops within the idle limit plus 10 s', `${Date.now() - t0} ms`);
  });
}

async function e11(): Promise<void> {
  console.error('\n📋 E-11: a call answered with the importing line still counts as a call');
  const control: FakeOllamaControl = { delayEmbedMs: 150 };
  await withDaemon('e11', 25, control, async (d) => {
    const r = await call(d.url, 'issue_list', {});
    assert(r?.json?.error?.code === -32002, 'E-11: during the long import a call is answered with the importing line', JSON.stringify(r)?.slice(0, 300));
    control.delayEmbedMs = 0;
    assert(await importDone(d.url), 'E-11: the import ends');
    const t0 = Date.now();
    assert(await stopsWithin(d.url, STOP_WITHIN_MS), 'E-11: the answered-with-a-line call left nothing counted: the daemon stops within the idle limit plus 10 s', `${Date.now() - t0} ms`);
  });
}

try {
  await r12();
  await e14();
  await e12();
  await e11();
} finally {
  rmSync(root, { recursive: true, force: true });
}
console.error(`\n📊 Results: ${passed} passed, ${failed} failed\n`);
process.exit(failed > 0 ? 1 : 0);
