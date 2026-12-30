#!/usr/bin/env npx tsx
/**
 * `kg reset-db` ends no kg program by name (bead knowle-vfer7d9). Needs `npm run build`. Two scratch projects, real `kg serve`
 * server parts and the relay, the fake Ollama. The argument `docs` runs only the phrases of R-4.
 * Safety: every `kg reset-db` here has a PATH whose `ps` lists only processes of this test, so no other program can be signalled.
 *   R-1 no signal by name   R-2 the own daemon ends, the database goes   R-3 each server part answers its next call
 *   (with 20 or more shared notes to read in, the new daemon says so first and answers the same call afterwards)
 */
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { writeExe } from './fixtures/exe.js';
import { startFakeOllama, type FakeOllamaControl } from './fake-ollama.js';
import { computeContentHash, stableStringify } from '../src/sync/format.js';

const REPO = new URL('..', import.meta.url).pathname;
const CLI = join(REPO, 'dist', 'cli.js');
let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

function docs(): void {
  console.error('\n📋 R-4: the docs say it');
  const rows: Array<[string, string, string?]> = [
    ['docs/cli.md', 'ends no other kg program', '| `reset-db` |'],
    ['CLAUDE.md', '`reset-db` ends no process by name'],
    ['.claude/rules/daemon-client.md', '`kg reset-db` ends no process by name'],
    ['docs/testing.md', 'reset-db-servers-test'],
    ['docs/key-files.md', 'reset-db-servers-test'],
  ];
  for (const [file, phrase, row] of rows) {
    const text = readFileSync(join(REPO, file), 'utf-8');
    const where = row ? text.split('\n').filter((l) => l.startsWith(row)).join('\n') : text;
    assert(where.includes(phrase), `R-4: ${file} holds "${phrase}"`);
  }
  assert(!readFileSync(join(REPO, 'CLAUDE.md'), 'utf-8').includes('auto-kills'), 'R-4: CLAUDE.md holds "auto-kills" no more');
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
/** false when the process is gone or waits to be collected; the default action of SIGTERM is done by then. */
const runs = (pid: number): boolean => {
  const stat = spawnSync('/bin/ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf-8' }).stdout.trim();
  return stat !== '' && !stat.startsWith('Z');
};

async function main(): Promise<void> {
  if (process.argv[2] === 'docs') { docs(); return done(); }
  if (!existsSync(CLI)) { assert(false, 'dist/cli.js exists (run npm run build)'); return done(); }
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'kg-reset-servers-')));
  process.env.HOME = join(root, 'home');
  process.env.TMPDIR = join(root, 'tmp');
  process.env.KG_SESSIONS_DIR = join(root, 'sessions');
  delete process.env.CLAUDE_PROJECT_DIR;
  delete process.env.CLAUDE_CODE_SESSION_ID;
  mkdirSync(process.env.HOME, { recursive: true });
  mkdirSync(process.env.TMPDIR, { recursive: true });
  const control: FakeOllamaControl = {};
  const fake = await startFakeOllama(control);
  process.env.OLLAMA_URL = fake.url;
  const children: ChildProcessWithoutNullStreams[] = [];

  const project = (name: string): { proj: string; kgDir: string } => {
    const proj = join(root, name);
    const kgDir = join(proj, '.knowledge-graph');
    mkdirSync(join(kgDir, 'sync'), { recursive: true });
    writeFileSync(join(kgDir, 'config.json'), JSON.stringify({ version: 2, project_id: name, project_name: name, created_at: '2026-12-30T00:00:00Z', daemon: { port_range_start: 0, idle_timeout_ms: 600_000 }, overrides: {} }) + '\n');
    return { proj, kgDir };
  };
  const a = project('reset-a');
  const b = project('reset-b');
  const daemonPid = (kgDir: string): number => { try { return Number(readFileSync(join(kgDir, 'daemon.pid'), 'utf-8').trim()); } catch { return 0; } };

  const start = (cwd: string, args: string[], env: Record<string, string>): ChildProcessWithoutNullStreams => {
    const child = spawn(process.execPath, [CLI, ...args], { cwd, env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
    children.push(child);
    child.stderr.on('data', () => {});
    return child;
  };
  /** A kg program spoken to over stdio, as Claude Code does it. */
  const speak = async (child: ChildProcessWithoutNullStreams): Promise<(name: string, args?: Record<string, unknown>) => Promise<any>> => {
    let buf = '';
    child.stdout.on('data', (x) => { buf += x.toString(); });
    const msgs = (): any[] => buf.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    const send = (o: unknown): void => { if (child.stdin.writable) child.stdin.write(`${JSON.stringify(o)}\n`); };
    const answer = async (id: number): Promise<any> => {
      for (let i = 0; i < 600 && !msgs().some((m) => m.id === id) && child.exitCode === null && child.signalCode === null; i++) await sleep(100);
      return msgs().find((m) => m.id === id) ?? null;
    };
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 't', version: '0' } } });
    await answer(1);
    send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    let id = 1;
    return async (name, args = {}) => {
      send({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } });
      return answer(id);
    };
  };
  const ok = (m: any): boolean => !!m?.result && !m.result.isError;

  try {
    const part = (cwd: string, session: string): ChildProcessWithoutNullStreams =>
      start(cwd, ['serve'], { KG_MCP_RELAY_PROTOCOL: '1', KG_MCP_HOST_PID: String(process.pid), CLAUDE_CODE_SESSION_ID: session });
    // One after the other: two parts that start a project's first daemon at the same moment can lose one of them (the
    // daemon that loses the database lock exits, and its part with it). That is a fault of its own, not the one tested here.
    const own = part(a.proj, 'reset-own');
    const callOwn = await speak(own);
    const other = part(b.proj, 'reset-other');
    const callOther = await speak(other);
    const relay = start(b.proj, ['serve'], { CLAUDE_CODE_SESSION_ID: 'reset-relay' });
    const callRelay = await speak(relay);
    assert(ok(await callOwn('issue_list')) && ok(await callOther('issue_list')) && ok(await callRelay('issue_list')), 'setup: the three connections answer');
    const relayPart = Number(spawnSync('pgrep', ['-P', String(relay.pid), '-f', 'cli.js serve'], { encoding: 'utf-8' }).stdout.trim().split('\n')[0]) || 0;
    assert(relayPart > 0, 'setup: the restarting process runs a server part');

    const listed: Array<[string, number]> = [
      ['the server part of another project', other.pid!],
      ['the server part of the same project', own.pid!],
      ['the restarting process of kg serve', relay.pid!],
      ['the server part that process runs', relayPart],
    ];
    const bin = join(root, 'bin');
    mkdirSync(bin, { recursive: true });
    const row = `node ${CLI} serve`;
    const stand = join(bin, 'ps');
    writeExe(stand, [
      '#!/bin/sh',
      '[ "$1" = --version ] && exit 0',
      'if [ "$1" = aux ]; then',
      ...listed.map(([, pid]) => `  echo "u ${pid} 0 0 0 0 ? S 0 0 ${row}"`),
      '  exit 0',
      'fi',
      'if [ "$1" = -p ]; then',
      `  case "$2" in ${listed.map(([, pid]) => pid).join('|')}) echo "${row}" ;; esac`,
      '  exit 0',
      'fi',
      'exec /bin/ps "$@"',
      '',
    ].join('\n'));
    const quiet = { PATH: `${bin}:${process.env.PATH}` };
    const reset = (cwd: string): Promise<{ code: number | null; out: string }> => new Promise((resolve) => {
      const c = start(cwd, ['reset-db'], quiet);
      let out = '';
      c.stdout.on('data', (x) => { out += x; });
      c.stderr.on('data', (x) => { out += x; });
      c.on('close', (code) => resolve({ code, out }));
    });

    console.error('\n📋 R-1 to R-3: kg reset-db in one project');
    const before = { a: daemonPid(a.kgDir), b: daemonPid(b.kgDir) };
    const database = join(a.kgDir, 'data', 'knowledge');
    assert(before.a > 0 && before.b > 0 && existsSync(database), 'setup: both projects have a daemon and project a has a database');
    const run = await reset(a.proj);
    assert(run.code === 0 && run.out.includes('Daemon stopped') && !runs(before.a) && !existsSync(database), 'R-2: the own daemon is stopped and gone, the database is removed, exit 0', `code ${run.code} ${run.out}`);
    for (const [name, pid] of listed) assert(runs(pid), `R-1: ${name} still runs`, `pid ${pid}`);
    const nextOwn = await callOwn('issue_list');
    assert(ok(nextOwn) && daemonPid(a.kgDir) > 0 && daemonPid(a.kgDir) !== before.a, 'R-3: the server part of the same project answers its next call from a new daemon', `${JSON.stringify(nextOwn)?.slice(0, 300)} daemon ${before.a} -> ${daemonPid(a.kgDir)}`);
    const nextOther = await callOther('issue_list');
    assert(ok(nextOther) && daemonPid(b.kgDir) === before.b, 'R-3: the server part of the other project answers from the daemon it had', `${JSON.stringify(nextOther)?.slice(0, 300)}`);

    console.error('\n📋 E-1: a server part runs, no daemon');
    const stopped = start(a.proj, ['stop'], {});
    await new Promise((r) => stopped.on('close', r));
    const again = await reset(a.proj);
    assert(again.code === 0 && runs(own.pid!) && !existsSync(database), 'E-1: the server part is left alone and the database is removed', `code ${again.code} ${again.out}`);

    console.error('\n📋 R-3: 25 shared notes to read in after the reset');
    const chunks = join(a.kgDir, 'sync', 'chunks');
    mkdirSync(chunks, { recursive: true });
    for (let i = 1; i <= 25; i++) {
      const content = `shared note ${i} read in after a reset`;
      writeFileSync(join(chunks, `sync-reset-${i}.json`), stableStringify({
        sync_id: `sync-reset-${i}`, version: 1, content_hash: computeContentHash(content), content, summary: `shared note ${i}`,
        domain: 'reset', category: 'fact', importance: 'medium', layer: 'core-knowledge', keywords: ['reset'], entities: [], tags: [],
        lifecycle: 'active', source: null, created_at: '2026-12-30T00:00:00.000Z', updated_at: '2026-12-30T00:00:00.000Z',
      }) + '\n');
    }
    // Slow embeddings keep the import running while the first call arrives.
    control.delayEmbedMs = 400;
    const third = await reset(a.proj);
    const during = await callOwn('knowledge_list', { limit: 200 });
    const text = String(during?.result?.content?.[0]?.text ?? '');
    assert(third.code === 0 && during?.result?.isError === true && text.includes('"importing"') && /KG is importing \d+ of 25 chunks/.test(text), 'R-3: while the new daemon reads the notes in, the next call says so', `code ${third.code} ${text.slice(0, 300)}`);
    const imported = async (): Promise<boolean> => {
      for (;;) {
        const port = readFileSync(join(a.kgDir, 'daemon.port'), 'utf-8').trim();
        const health = await (await fetch(`http://127.0.0.1:${port}/health`)).json() as { startup_import?: string };
        if (health.startup_import !== 'running') return health.startup_import === 'done';
        await sleep(100);
      }
    };
    assert(await imported(), 'setup: the import ends');
    const afterwards = await callOwn('knowledge_list', { limit: 200 });
    assert(ok(afterwards) && String(afterwards.result.content[0].text).includes('shared note 25'), 'R-3: the same call works afterwards', JSON.stringify(afterwards)?.slice(0, 300));
  } finally {
    for (const c of children) if (c.exitCode === null && c.signalCode === null) c.kill('SIGTERM');
    for (const p of [a, b]) spawnSync(process.execPath, [CLI, 'stop'], { cwd: p.proj, env: process.env });
    await fake.close();
    rmSync(root, { recursive: true, force: true });
  }
  docs();
  done();
}

function done(): void {
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
}
main().catch((e) => { console.error('Fatal error:', e); process.exit(1); });
