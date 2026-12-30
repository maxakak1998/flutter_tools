#!/usr/bin/env npx tsx
/**
 * The shared notes come back after `kg reset-db`, and programs that start a project's daemon at the same moment are all
 * answered (bead knowle-8d0lid5). Needs `npm run build`. Temp HOME, temp projects, dist/ with the fake Ollama.
 * The argument `docs` runs only the phrases of R-5.
 *   R-1 every note back   R-2 a tracked manifest is left alone   R-3 starts at one moment   R-4 another start failure
 */
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'child_process';
import { createServer, type Socket } from 'net';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startFakeOllama, type FakeOllamaControl } from './fake-ollama.js';
import { computeContentHash, stableStringify } from '../src/sync/format.js';
import { createStorage } from '../src/storage/interface.js';

const REPO = new URL('..', import.meta.url).pathname;
const CLI = join(REPO, 'dist', 'cli.js');
const HOLD = join(REPO, 'scripts', 'fixtures', 'hold-daemon-listen.cjs');
const HOLDER = join(REPO, 'scripts', 'fixtures', 'hold-database.ts');
let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const until = async (ok: () => boolean | Promise<boolean>, ms = 60_000): Promise<boolean> => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await ok()) return true; await sleep(100); }
  return false;
};

function docs(): void {
  console.error('\n📋 R-5: the docs say it');
  const rows: Array<[string, string, string?]> = [
    ['docs/cli.md', 'the next start reads the shared notes in again', '| `reset-db` |'],
    ['.claude/rules/daemon-client.md', 'a daemon that loses the database lock is not an error'],
    ['docs/testing.md', 'reset-notes-and-starts-test'],
    ['docs/key-files.md', 'reset-notes-and-starts-test'],
  ];
  for (const [file, phrase, row] of rows) {
    const text = readFileSync(join(REPO, file), 'utf-8');
    const where = row ? text.split('\n').filter((l) => l.startsWith(row)).join('\n') : text;
    assert(where.includes(phrase), `R-5: ${file} holds "${phrase}"`);
  }
}

async function main(): Promise<void> {
  if (process.argv[2] === 'docs') { docs(); return done(); }
  if (!existsSync(CLI)) { assert(false, 'dist/cli.js exists (run npm run build)'); return done(); }
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'kg-reset-notes-')));
  process.env.HOME = join(root, 'home');
  process.env.TMPDIR = join(root, 'tmp');
  process.env.KG_SESSIONS_DIR = join(root, 'sessions');
  delete process.env.CLAUDE_PROJECT_DIR;
  process.env.CLAUDE_CODE_SESSION_ID = 'reset-notes-typed';
  mkdirSync(process.env.HOME, { recursive: true });
  mkdirSync(process.env.TMPDIR, { recursive: true });
  const control: FakeOllamaControl = {};
  const fake = await startFakeOllama(control);
  process.env.OLLAMA_URL = fake.url;
  const children: ChildProcessWithoutNullStreams[] = [];
  const projects: string[] = [];

  const project = (name: string, notes: number): { proj: string; kgDir: string; chunks: string; db: string } => {
    const proj = join(root, name);
    const kgDir = join(proj, '.knowledge-graph');
    const chunks = join(kgDir, 'sync', 'chunks');
    mkdirSync(chunks, { recursive: true });
    writeFileSync(join(kgDir, 'config.json'), JSON.stringify({ version: 2, project_id: name, project_name: name, created_at: '2026-12-30T00:00:00Z', daemon: { port_range_start: 0, idle_timeout_ms: 600_000 }, overrides: {} }) + '\n');
    for (let i = 1; i <= notes; i++) {
      const content = `shared note ${name} ${i}`;
      writeFileSync(join(chunks, `sync-${name}-${i}.json`), stableStringify({
        sync_id: `sync-${name}-${i}`, version: 1, content_hash: computeContentHash(content), content, summary: `note ${name} ${i}.`,
        domain: 'reset', category: 'fact', importance: 'medium', layer: 'core-knowledge', keywords: ['reset'], entities: [], tags: [],
        lifecycle: 'active', source: null, created_at: '2026-12-30T00:00:00.000Z', updated_at: '2026-12-30T00:00:00.000Z',
      }) + '\n');
    }
    projects.push(proj);
    return { proj, kgDir, chunks, db: join(kgDir, 'data', 'knowledge') };
  };
  const start = (cwd: string, args: string[], env: Record<string, string> = {}): ChildProcessWithoutNullStreams => {
    const child = spawn(process.execPath, [CLI, ...args], { cwd, env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
    children.push(child);
    return child;
  };
  const kg = (cwd: string, args: string[], env: Record<string, string> = {}): Promise<{ code: number | null; out: string }> => new Promise((resolve) => {
    const c = start(cwd, args, env);
    let out = '';
    c.stdout.on('data', (x) => { out += x; });
    c.stderr.on('data', (x) => { out += x; });
    c.on('close', (code) => resolve({ code, out }));
  });
  /** The daemon of the project, once its start import has ended. */
  const imported = (kgDir: string): Promise<boolean> => until(async () => {
    try {
      const port = readFileSync(join(kgDir, 'daemon.port'), 'utf-8').trim();
      const h = await (await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(2000) })).json() as { startup_import?: string };
      return h.startup_import === 'done';
    } catch { return false; }
  });
  /** How many of the project's notes `kg list` shows, after the daemon's start import. */
  const listed = async (p: { proj: string; kgDir: string }, name: string): Promise<number> => {
    await kg(p.proj, ['list']);
    await imported(p.kgDir);
    const { out } = await kg(p.proj, ['list']);
    return new Set(out.match(new RegExp(`note ${name} \\d+\\.`, 'g')) ?? []).size;
  };
  const files = (dir: string): string => readdirSync(dir).sort().map((f) => `${f}:${readFileSync(join(dir, f), 'utf-8')}`).join('\n');
  /** A server part of a project, spoken to over stdio; `call` answers null when the part has ended. */
  const part = async (cwd: string, session: string, env: Record<string, string> = {}) => {
    const child = start(cwd, ['serve'], { KG_MCP_RELAY_PROTOCOL: '1', KG_MCP_HOST_PID: String(process.pid), CLAUDE_CODE_SESSION_ID: session, ...env });
    let buf = '';
    child.stdout.on('data', (x) => { buf += x; });
    child.stderr.on('data', () => {});
    const msgs = (): any[] => buf.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    const send = (o: unknown): void => { if (child.stdin.writable) child.stdin.write(`${JSON.stringify(o)}\n`); };
    const answer = async (id: number): Promise<any> => {
      await until(() => msgs().some((m) => m.id === id) || child.exitCode !== null);
      return msgs().find((m) => m.id === id) ?? null;
    };
    let id = 1;
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 't', version: '0' } } });
    return {
      call: async (name: string, args: Record<string, unknown> = {}): Promise<any> => {
        if (id === 1) { await answer(1); send({ jsonrpc: '2.0', method: 'notifications/initialized' }); }
        send({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } });
        return answer(id);
      },
    };
  };
  const text = (m: any): string => String(m?.result?.content?.[0]?.text ?? '');

  try {
    console.error('\n📋 R-1: three notes come back after kg reset-db');
    const s = project('small', 3);
    assert(await listed(s, 'small') === 3, 'setup: the three notes are taken in');
    assert((await kg(s.proj, ['reset-db'])).code === 0 && !existsSync(s.db), 'setup: kg reset-db removed the database');
    const first = await kg(s.proj, ['list']);
    assert(first.code === 0 && [1, 2, 3].every((i) => first.out.includes(`note small ${i}.`)), 'R-1: the first call after the reset lists all 3 notes', first.out.slice(0, 300));

    console.error('\n📋 E-4: the database removed by hand, the record beside it kept');
    assert((await kg(s.proj, ['stop'])).code === 0 && existsSync(`${s.db}.synced.json`), 'setup: the daemon is stopped and <db>.synced.json is there');
    const before = files(s.chunks);
    rmSync(s.db, { recursive: true, force: true });
    rmSync(`${s.db}.wal`, { recursive: true, force: true });
    assert(await listed(s, 'small') === 3, 'E-4: all 3 notes are read in again');
    assert(files(s.chunks) === before, 'E-4: no file in sync/chunks is removed or changed');

    console.error('\n📋 E-5: only never-shared notes in the database');
    await kg(s.proj, ['stop']);
    for (const f of [s.db, `${s.db}.wal`, `${s.db}.synced.json`]) rmSync(f, { recursive: true, force: true });
    const storage = await createStorage('kuzu', s.db);
    await storage.createChunk({ id: 'learning-1', content: 'a learning', summary: 'a learning', domain: 'reset', category: 'insight', importance: 'medium', layer: 'operational', keywords: ['x'], entities: [], tags: [], source: '', confidence: 0.5, lifecycle: 'active', validation_count: 0, refutation_count: 0, last_validated_at: '', access_count: 0, version: 1, created_at: '2026-12-30T00:00:00.000Z', updated_at: '2026-12-30T00:00:00.000Z', embedding: new Array(1024).fill(0.5) } as never);
    await storage.close();
    assert(await listed(s, 'small') === 3, 'E-5: all 3 shared notes are read in');

    console.error('\n📋 R-1: twenty-five notes, a call meanwhile');
    const m = project('many', 25);
    assert(await listed(m, 'many') === 25, 'setup: the 25 notes are taken in');
    await kg(m.proj, ['reset-db']);
    control.delayEmbedMs = 400;
    const many = await part(m.proj, 'many');
    const during = await many.call('knowledge_list', { limit: 200 });
    assert(/KG is importing \d+ of 25 chunks/.test(text(during)), 'R-1: a call made while they are read in gets the importing answer', text(during).slice(0, 200));

    console.error('\n📋 E-3: the daemon is stopped while it reads them');
    const port = readFileSync(join(m.kgDir, 'daemon.port'), 'utf-8').trim();
    assert(await until(async () => {
      const r = await (await fetch(`http://127.0.0.1:${port}/rpc`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'knowledge_list', params: { client_session_id: 't' } }) })).json() as { error?: { message: string } };
      return /importing [1-9]\d* of 25/.test(r.error?.message ?? '');
    }), 'setup: some of the 25 notes are read in');
    const pid = Number(readFileSync(join(m.kgDir, 'daemon.pid'), 'utf-8').trim());
    process.kill(pid, 'SIGKILL');
    assert(await until(() => spawnSync('/bin/ps', ['-p', String(pid)]).status !== 0 || spawnSync('/bin/ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf-8' }).stdout.startsWith('Z')), 'setup: that daemon is gone');
    control.delayEmbedMs = 0;
    assert(await listed(m, 'many') === 25, 'E-3: the next start ends with all 25 listed');

    console.error('\n📋 R-1: the same call after an uninterrupted reading');
    const u = project('uninterrupted', 25);
    assert(await listed(u, 'uninterrupted') === 25, 'setup: the 25 notes are taken in');
    await kg(u.proj, ['reset-db']);
    const again = await part(u.proj, 'uninterrupted');
    await again.call('knowledge_list', { limit: 200 });
    assert(await imported(u.kgDir), 'setup: the reading ends');
    const all = await again.call('knowledge_list', { limit: 200 });
    assert(!all?.result?.isError && Array.from({ length: 25 }, (_, i) => `note uninterrupted ${i + 1}.`).every((n) => text(all).includes(n)), 'R-1: the same call then lists all 25 notes', text(all).slice(0, 200));

    console.error('\n📋 E-1: no shared note');
    const e = project('empty', 0);
    const empty = await kg(e.proj, ['list']);
    assert(empty.code === 0 && !existsSync(`${e.db}.reading`), 'E-1: the daemon starts and nothing is being read in', empty.out.slice(0, 200));

    console.error('\n📋 R-2: a manifest tracked by git');
    const g = project('tracked', 3);
    assert(await listed(g, 'tracked') === 3, 'setup: the notes are taken in');
    await kg(g.proj, ['stop']);
    writeFileSync(join(g.proj, '.gitignore'), '.knowledge-graph/data/\n.knowledge-graph/logs/\n');
    const git = (...args: string[]): string => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: g.proj, encoding: 'utf-8' }).stdout;
    git('init', '-q');
    git('add', '-f', '.gitignore', '.knowledge-graph/config.json', '.knowledge-graph/sync');
    git('commit', '-q', '-m', 'x');
    assert(git('ls-files').includes('manifest.json'), 'setup: git tracks the manifest');
    assert((await kg(g.proj, ['reset-db'])).code === 0, 'setup: reset');
    const changed = git('status', '--porcelain', '--', '.knowledge-graph/sync');
    assert(changed === '', 'R-2: right after the reset git shows no change of the manifest or the shared notes', changed);
    assert(await listed(g, 'tracked') === 3, 'R-2: the next call lists the notes');

    console.error('\n📋 R-3: two server parts and a typed command start at one moment');
    const t = project('together', 1);
    const hold = join(root, 'hold');
    mkdirSync(hold);
    const env = { NODE_OPTIONS: `--require ${HOLD}`, KG_TEST_HOLD_DIR: hold };
    const one = await part(t.proj, 'together-1', env);
    const two = await part(t.proj, 'together-2', env);
    const typed = kg(t.proj, ['list'], env);
    const calls = [one.call('issue_list'), two.call('issue_list')];
    const exits = (): string[] => readdirSync(hold).filter((f) => f.startsWith('exit-'));
    assert(await until(() => existsSync(join(hold, 'held')) && exits().length >= 2), 'setup: one daemon holds the lock and two others have ended', `exit files ${exits().length}`);
    const holder = readFileSync(join(hold, 'held'), 'utf-8');
    writeFileSync(join(hold, 'release'), '');
    const [a, b] = await Promise.all(calls);
    const c = await typed;
    assert(!!a?.result && !a.result.isError && !!b?.result && !b.result.isError, 'R-3: both server parts answer their first call', `${text(a).slice(0, 150)} | ${text(b).slice(0, 150)}`);
    assert(c.code === 0, 'R-3: the typed command is answered', c.out.slice(0, 300));
    assert(readFileSync(join(t.kgDir, 'daemon.pid'), 'utf-8').trim() === holder, 'R-3: all by the one daemon that held the lock');

    console.error('\n📋 R-3: an old address file that a silent program now answers');
    const o = project('oldaddress', 1);
    const silent = createServer(() => {}); // accepts, never answers
    const sockets: Socket[] = [];
    silent.on('connection', (c) => sockets.push(c));
    await new Promise<void>((r) => silent.listen(0, '127.0.0.1', () => r()));
    writeFileSync(join(o.kgDir, 'daemon.port'), String((silent.address() as { port: number }).port));
    writeFileSync(join(o.kgDir, 'daemon.pid'), String(spawnSync(process.execPath, ['-e', '0']).pid));
    // The typed command starts 2 s before its own second look, so its look ends after the server parts have started a daemon.
    const late = kg(o.proj, ['list']);
    const p1 = await part(o.proj, 'old-1');
    const p2 = await part(o.proj, 'old-2');
    const [r1, r2, r3] = await Promise.all([p1.call('issue_list'), p2.call('issue_list'), late]);
    assert(!!r1?.result && !r1.result.isError && !!r2?.result && !r2.result.isError, 'R-3: both server parts answer', `${text(r1).slice(0, 150)} | ${text(r2).slice(0, 150)}`);
    assert(r3.code === 0, 'R-3: the typed command is answered', r3.out.slice(-300));
    assert(existsSync(join(o.kgDir, 'daemon.port')) && existsSync(join(o.kgDir, 'daemon.pid')), 'R-3: the address and number files of the running daemon are there');
    for (const c of sockets) c.destroy();
    silent.close();

    console.error('\n📋 E-2, E-6: the database is held by a process that never becomes ready');
    for (const [label, endsAfter] of [['E-2', 0], ['E-6', 4000]] as const) {
      const h = project(label.toLowerCase().replace('-', ''), 0);
      mkdirSync(join(h.kgDir, 'data'), { recursive: true });
      const holder = spawn(process.execPath, ['--import', 'tsx', HOLDER, h.db], { cwd: REPO, stdio: ['pipe', 'pipe', 'pipe'] });
      children.push(holder);
      let said = '';
      holder.stdout.on('data', (x) => { said += x; });
      assert(await until(() => said.includes('HELD')), `${label}: setup: another process holds the database`);
      const release = (): Promise<void> => new Promise((r) => {
        if (holder.exitCode !== null || holder.signalCode !== null) return r();
        holder.once('close', () => r());
        holder.kill('SIGKILL');
      });
      const early = endsAfter > 0 ? setTimeout(() => { void release(); }, endsAfter) : null;
      const t1 = Date.now();
      const waited = await kg(h.proj, ['list']);
      const ms = Date.now() - t1;
      if (early) clearTimeout(early);
      assert(waited.code !== 0 && /startup timed out/i.test(waited.out) && ms >= 14_000, `${label}: the request ends at the start limit with an error that says so`, `${ms} ms code ${waited.code} ${waited.out.slice(-300)}`);
      const starts = readFileSync(join(h.kgDir, 'logs', 'daemon.log'), 'utf-8').split('\n').filter((l) => l.includes('Starting — project=')).length;
      assert(starts === 1, `${label}: the waiting program started no second daemon`, `daemon starts ${starts}`);
      await release();
      assert((await kg(h.proj, ['list'])).code === 0, `${label}: a later request is answered`);
    }

    console.error('\n📋 R-4: the daemon cannot start for another reason');
    const x = project('broken', 0);
    writeFileSync(join(x.kgDir, 'data'), 'a file where the data folder belongs');
    const t0 = Date.now();
    const broken = await kg(x.proj, ['list']);
    assert(broken.code !== 0 && /ENOTDIR|EEXIST/.test(broken.out) && Date.now() - t0 < 15_000, 'R-4: an error that names it, in under 15 seconds', `${Date.now() - t0} ms code ${broken.code} ${broken.out.slice(-300)}`);
    // The same for a failure before the database is opened (the log folder) and after it (the port).
    const noLogs = project('nologs', 0);
    writeFileSync(join(noLogs.kgDir, 'logs'), 'a file where the log folder belongs');
    const busy = createServer(() => {});
    await new Promise<void>((r) => busy.listen(0, '127.0.0.1', () => r()));
    const noPort = project('noport', 0);
    const config = JSON.parse(readFileSync(join(noPort.kgDir, 'config.json'), 'utf-8'));
    config.daemon.port_range_start = (busy.address() as { port: number }).port;
    writeFileSync(join(noPort.kgDir, 'config.json'), JSON.stringify(config) + '\n');
    for (const [label, p, reason] of [['the log folder cannot be made', noLogs, /ENOTDIR|EEXIST/], ['the port is taken', noPort, /EADDRINUSE/]] as const) {
      const t2 = Date.now();
      const r = await kg(p.proj, ['list']);
      assert(r.code !== 0 && reason.test(r.out) && Date.now() - t2 < 15_000, `R-4: ${label}: an error that names it, in under 15 seconds`, `${Date.now() - t2} ms code ${r.code} ${r.out.slice(-300)}`);
    }
    busy.close();
  } catch (err) {
    console.error(`  💥 ${err instanceof Error ? err.stack : err}`);
    failed++;
  } finally {
    for (const c of children) if (c.exitCode === null && c.signalCode === null) c.kill('SIGTERM');
    for (const p of projects) spawnSync(process.execPath, [CLI, 'stop'], { cwd: p, env: process.env });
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
