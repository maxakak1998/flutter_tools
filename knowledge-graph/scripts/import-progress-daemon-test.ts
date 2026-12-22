#!/usr/bin/env npx tsx
/**
 * "importing N of M" (bead knowle-jbmt52z), the daemon side. Needs `npm run build`. Temp HOME, temp projects, temp daemons from
 * dist/ with the fake Ollama (never the real Ollama, never this machine's daemons). Timing is proved by ORDER: the fake Ollama
 * counts the embed requests it has answered, and a call that did not wait for the import sees at most 1 more of them between its
 * send and its answer (decision f2f90381: no clock budgets).
 *   A  E-1  25 files: kg query, a direct /rpc, the control paths, the envelope, nothing stored while it answers
 *   B  E-2  a call queued before the count is known gets the line, 0 of 25, and is never run
 *   C  E-5  5 files (a short import): a kg query queues and gets its normal answer
 *   D  E-6  kg prime during a long import
 *   E  E-8  a stop during the import, then a restart that counts only what is left
 *   F  E-9  Ollama fails mid-import: the import ends, calls answer normally
 * Run one part: npx tsx scripts/import-progress-daemon-test.ts B
 */
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, realpathSync } from 'fs';
import { spawn } from 'child_process';
import { join } from 'path';
import { tmpdir } from 'os';
import { startTempDaemon, type TempDaemon } from './fixtures/pr-daemon.js';
import type { FakeOllamaControl } from './fake-ollama.js';
import { stableStringify, computeContentHash } from '../src/sync/format.js';
import { createStorage } from '../src/storage/interface.js';
import { endInput } from './fixtures/child-input.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const only = process.argv[2];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const cliJs = join(import.meta.dirname, '..', 'dist', 'cli.js');
const root = realpathSync(mkdtempSync(join(tmpdir(), 'kg-import-progress-')));
process.env.HOME = join(root, 'home');
process.env.KG_SESSIONS_DIR = join(root, 'sessions');
delete process.env.CLAUDE_PROJECT_DIR;
mkdirSync(process.env.HOME, { recursive: true });

function mkProject(name: string, files: number): string {
  const proj = join(root, name);
  const kgDir = join(proj, '.knowledge-graph');
  mkdirSync(join(kgDir, 'sync', 'chunks'), { recursive: true });
  writeFileSync(join(kgDir, 'config.json'), JSON.stringify({ version: 2, project_id: name, project_name: name, created_at: '2026-12-17T00:00:00Z', daemon: { port_range_start: 0, idle_timeout_ms: 600_000 }, overrides: {} }, null, 2) + '\n');
  for (let i = 1; i <= files; i++) {
    const content = `progress file ${name} number ${i}`;
    writeFileSync(join(kgDir, 'sync', 'chunks', `sync-${name}-${i}.json`), stableStringify({
      sync_id: `sync-${name}-${i}`, version: 1, content_hash: computeContentHash(content), content, summary: `summary ${name} ${i}`,
      domain: 'progress', category: 'fact', importance: 'medium', layer: 'core-knowledge', keywords: ['progress'], entities: [], tags: [],
      lifecycle: 'active', source: null, created_at: '2026-12-17T00:00:00.000Z', updated_at: '2026-12-17T00:00:00.000Z',
    }) + '\n');
  }
  return proj;
}

async function health(url: string): Promise<{ startup_import?: string } | null> {
  try { return await (await fetch(`${url}/health`, { signal: AbortSignal.timeout(2000) })).json() as { startup_import?: string }; } catch { return null; }
}
async function importDone(url: string, ms = 120_000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) { if ((await health(url))?.startup_import === 'done') return true; await sleep(250); }
  return false;
}
async function rawRpc(url: string, method: string, params: Record<string, unknown>): Promise<{ result?: unknown; error?: { code: number; message: string } }> {
  const res = await fetch(`${url}/rpc`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', method, params: { client_session_id: 'ip-test', session_id: 'ip-test', ...params }, id: 'x' }) });
  return await res.json() as { result?: unknown; error?: { code: number; message: string } };
}
function runCli(args: string[], proj: string, stdin = ''): Promise<{ code: number; out: string; err: string }> {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, [cliJs, ...args], { cwd: proj, env: { ...process.env, CLAUDE_CODE_SESSION_ID: 'ip-test-session', KG_PUSH_NO_DEADLINE: '1', TMPDIR: join(root, 'tmp') } });
    let out = ''; let err = '';
    c.stdout.on('data', (d) => { out += d; });
    c.stderr.on('data', (d) => { err += d; });
    c.on('close', (code) => resolve({ code: code ?? -1, out, err }));
    endInput(c, stdin);
  });
}
const decision = (tag: string) => ({ content: `Import progress decision ${tag}: a note stored only when the import is over.`, summary: `progress decision ${tag}`, domain: 'progress', keywords: ['progress', tag], work: ['none'] });
const listText = async (d: TempDaemon): Promise<string> => JSON.stringify(await d.rpc('knowledge_list', { limit: 200 }));

async function withDaemon(name: string, files: number, control: FakeOllamaControl, fn: (d: TempDaemon, proj: string) => Promise<void>, startupDelayMs = 0): Promise<void> {
  const proj = mkProject(name, files);
  if (startupDelayMs > 0) process.env.KG_TEST_STARTUP_IMPORT_DELAY_MS = String(startupDelayMs); else delete process.env.KG_TEST_STARTUP_IMPORT_DELAY_MS;
  const d = await startTempDaemon(proj, control);
  try { await fn(d, proj); }
  catch (e) { console.error(`  💥 ${e instanceof Error ? e.stack : e}`); failed++; }
  finally { await d.stop(); }
}

// ---------------------------------------------------------------- Part A (E-1)
async function partA(): Promise<void> {
  console.error('\n📋 Part A: 25 files, a call during the import');
  const control: FakeOllamaControl = { delayEmbedMs: 400 };
  await withDaemon('a', 25, control, async (d, proj) => {
    // wait until the count is known: a probe answers with the line
    let probe = await rawRpc(d.url, 'knowledge_list', { limit: 1 });
    assert(probe.error?.code === -32002 && /^KG is importing \d+ of 25 chunks/.test(probe.error?.message ?? ''), 'a call during the import answers with JSON-RPC -32002 and the line', JSON.stringify(probe).slice(0, 300));

    const cli = await runCli(['query', 'x'], proj);
    assert(cli.code === 1 && /Error: KG is importing \d+ of 25 chunks/.test(cli.err), 'kg query prints "Error: KG is importing <n> of 25 chunks" and exits 1', `code=${cli.code} err=${cli.err.slice(0, 300)}`);

    const before = control.embedsAnswered ?? 0;
    probe = await rawRpc(d.url, 'knowledge_query', { query: 'x' });
    const after = control.embedsAnswered ?? 0;
    assert(probe.error?.code === -32002 && after - before <= 1, 'a direct /rpc answers with the line without waiting for the import (at most 1 embed answered meanwhile)', `error=${JSON.stringify(probe.error)} embeds ${before} -> ${after}`);

    const conn = await (await fetch(`${d.url}/rpc/connect`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId: 'ip-conn', pid: process.pid }) })).json() as { ok?: boolean };
    const disc = await (await fetch(`${d.url}/rpc/disconnect`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId: 'ip-conn' }) })).json() as { ok?: boolean };
    assert(conn.ok === true && disc.ok === true, '/rpc/connect and /rpc/disconnect still answer ok');

    const { rpcCall, wrapError } = await import('../dist/client.js');
    let env: any = null;
    try { await rpcCall(d.url, 'decision_record', { client_session_id: 'ip-test', session_id: 'ip-test', ...decision('a') }); } catch (e) { env = wrapError(e); }
    assert(env?.ok === false && env.error.code === 'importing' && env.error.retryable === true, 'a decision_record through the client path gets the importing envelope', JSON.stringify(env));

    const h = await health(d.url);
    assert(h?.startup_import === 'running', '/health still says startup_import: running (the import went on)', JSON.stringify(h));
    assert(await importDone(d.url), 'the import ends');
    assert(!(await listText(d)).includes('progress decision a'), 'nothing was stored by the call that was answered with the line');
    assert((await listText(d)).includes('summary a 1'), 'the files were imported');
  });
}

// ---------------------------------------------------------------- Part B (E-2)
async function partB(): Promise<void> {
  console.error('\n📋 Part B: a call queued before the count is known');
  await withDaemon('b', 25, { delayEmbedMs: 400 }, async (d) => {
    const { rpcCall, wrapError } = await import('../dist/client.js');
    let env: any = null;
    try { await rpcCall(d.url, 'decision_record', { client_session_id: 'ip-test', session_id: 'ip-test', ...decision('b') }); } catch (e) { env = wrapError(e); }
    assert(env?.ok === false && env.error.code === 'importing', 'the queued call gets the importing envelope', JSON.stringify(env));
    assert(/^KG is importing 0 of 25 chunks\. /.test(env?.error?.message ?? ''), 'the line names exactly 0 of 25 (the answer is built when the count is known)', env?.error?.message);
    assert(await importDone(d.url), 'the import ends');
    assert(!(await listText(d)).includes('progress decision b'), 'the answered call was never run: no decision stored');
    await d.rpc('decision_record', decision('b'));
    assert((await listText(d)).includes('progress decision b'), 'the same call after the import stores it');
  }, 3000);
}

// ---------------------------------------------------------------- Part C (E-5)
async function partC(): Promise<void> {
  console.error('\n📋 Part C: 5 files, a short import');
  const control: FakeOllamaControl = { delayEmbedMs: 1000 };
  await withDaemon('c', 5, control, async (d, proj) => {
    const h = await health(d.url);
    const embeds = control.embedsAnswered ?? 0;
    assert(h?.startup_import === 'running' && embeds < 5, 'precondition: the import is running and has embedded fewer than 5', `${JSON.stringify(h)} embeds=${embeds}`);
    const cli = await runCli(['query', 'x'], proj);
    assert(cli.code === 0 && !/importing/.test(cli.err), 'kg query queues behind a short import and exits 0', `code=${cli.code} err=${cli.err.slice(0, 300)}`);
    assert((control.embedsAnswered ?? 0) >= 5, 'it answered after the import (all 5 embeds were answered first)', `embeds=${control.embedsAnswered}`);
  });
}

// ---------------------------------------------------------------- Part D (E-6)
async function partD(): Promise<void> {
  console.error('\n📋 Part D: kg prime during a long import');
  await withDaemon('d', 25, { delayEmbedMs: 400 }, async (d, proj) => {
    const probe = await rawRpc(d.url, 'knowledge_list', { limit: 1 });
    assert(probe.error?.code === -32002, 'precondition: the count is known');
    const prime = await runCli(['prime'], proj, JSON.stringify({ session_id: 'ip-prime', source: 'startup' }));
    assert(prime.code === 0 && !/Error:/.test(prime.out + prime.err), 'prime exits 0 and prints no Error:', `code=${prime.code} ${prime.err.slice(0, 200)}`);
    assert(/Knowledge: KG is importing \d+ of 25 chunks/.test(prime.out), 'prime prints the line as its Knowledge item', prime.out.slice(0, 500));
    assert(!/(Focus|Next|Tasks|Plans|Decisions):/.test(prime.out), 'prime prints none of the daemon-fed items', prime.out.slice(0, 500));
    assert((prime.out.match(/Knowledge:/g) ?? []).length === 1, 'the line is the only Knowledge item');
    await importDone(d.url);
  });
}

// ---------------------------------------------------------------- Part E (E-8)
async function partE(): Promise<void> {
  console.error('\n📋 Part E: a stop during a long import, then a restart');
  const FILES = 120;
  const proj = mkProject('e', FILES);
  delete process.env.KG_TEST_STARTUP_IMPORT_DELAY_MS;
  // This part stops d1 WITHOUT force and expects it accepted, which holds only while no client is registered: no registration here.
  const d1 = await startTempDaemon(proj, { delayEmbedMs: 400 }, { client: false });
  let d2: TempDaemon | null = null;
  try {
    const first = await rawRpc(d1.url, 'knowledge_list', { limit: 1 });
    assert(first.error?.code === -32002, 'the first daemon answers with the line while it imports', JSON.stringify(first).slice(0, 200));
    const pid = Number(readFileSync(join(proj, '.knowledge-graph', 'daemon.pid'), 'utf-8').trim());
    const stop = await (await fetch(`${d1.url}/rpc/shutdown`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).json() as { ok?: boolean };
    assert(stop.ok === true, 'a stop without force is accepted (no client registered)', JSON.stringify(stop));
    const alive = (): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };
    const end = Date.now() + 60_000;
    while (alive() && Date.now() < end) await sleep(100);
    assert(!alive(), 'the daemon exits although answered calls were left in its queue');
    await d1.stop();
    const s = await createStorage('kuzu', join(proj, '.knowledge-graph', 'data', 'knowledge'));
    const written = (await s.listChunks({}, 10000)).filter((c) => (c.sync_id ?? '').startsWith('sync-e-')).length;
    await s.close();
    const m = FILES - written;
    assert(m >= 20 && m < FILES, `the stopped import wrote some chunks and left at least 20 (written=${written}, m=${m}); raise FILES if not`);
    process.env.KG_TEST_STARTUP_IMPORT_DELAY_MS = '2000';
    d2 = await startTempDaemon(proj, { delayEmbedMs: 400 });
    const { rpcCall, wrapError } = await import('../dist/client.js');
    let env: any = null;
    try { await rpcCall(d2.url, 'knowledge_list', { client_session_id: 'ip-test', session_id: 'ip-test', limit: 1 }); } catch (e) { env = wrapError(e); }
    assert(env?.error?.code === 'importing' && new RegExp(`^KG is importing 0 of ${m} chunks\\. `).test(env?.error?.message ?? ''), `the restarted daemon counts only what is left: 0 of ${m}`, env?.error?.message);
  } finally {
    delete process.env.KG_TEST_STARTUP_IMPORT_DELAY_MS;
    if (d2) await d2.stop();
  }
}

// ---------------------------------------------------------------- Part F (E-9)
async function partF(): Promise<void> {
  console.error('\n📋 Part F: Ollama fails mid-import');
  const control: FakeOllamaControl = { delayEmbedMs: 400 };
  await withDaemon('f', 24, control, async (d) => {
    const line = await rawRpc(d.url, 'knowledge_list', { limit: 1 });
    assert(line.error?.code === -32002, 'one call is answered with the line first', JSON.stringify(line).slice(0, 200));
    control.failEmbed = true;
    assert(await importDone(d.url), 'the import defers the rest and ends');
    const after = await rawRpc(d.url, 'knowledge_list', { limit: 1 });
    assert(!after.error && after.result !== undefined, 'the next call answers normally, with no importing line', JSON.stringify(after).slice(0, 200));
  });
}

async function main(): Promise<void> {
  console.error('🧪 Import progress daemon test');
  const parts: Array<[string, () => Promise<void>]> = [['A', partA], ['B', partB], ['C', partC], ['D', partD], ['E', partE], ['F', partF]];
  for (const [k, fn] of parts) if (!only || only === k) await fn().catch((e) => { console.error(`  💥 ${e instanceof Error ? e.stack : e}`); failed++; });
  rmSync(root, { recursive: true, force: true });
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
