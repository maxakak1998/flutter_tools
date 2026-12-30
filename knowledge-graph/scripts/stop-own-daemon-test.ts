#!/usr/bin/env npx tsx
/**
 * `kg stop` (and the stop inside `kg reset-db`) ends only this project's daemon (bead knowle-qmww4fj). Needs `npm run build`.
 * One scratch project per case, a temp HOME, the built CLI as a child process; each stranger is a child of this test.
 *   R-7 a stranger by the number   R-8 a stranger by the address   R-9 the own daemon   R-10 nothing runs
 *   R-11 the start time cannot be read   R-12 reset-db beside a stranger   E-4, E-5   `docs` (argument): R-13 only
 *
 * Two safety rules: no 0 and no negative number ever goes into a number file for a run of the command (that would signal a
 * whole process group), and `reset-db` runs only with a PATH in which `ps aux` lists no process.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, unlinkSync, utimesSync, writeFileSync } from 'fs';
import { createServer as createHttp } from 'http';
import { createServer as createTcp, type AddressInfo, type Socket } from 'net';
import { spawn, type ChildProcess } from 'child_process';
import { tmpdir } from 'os';
import { join } from 'path';
import { startTempDaemon, type TempDaemon } from './fixtures/pr-daemon.js';
import { writeExe } from './fixtures/exe.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const REPO = new URL('..', import.meta.url).pathname;
const DIST_CLI = join(REPO, 'dist', 'cli.js');
const NODAEMON = 'No daemon running for this project.';
const otherLine = (pid: number): string => `process ${pid} is not this project's daemon: not stopped; the left-behind daemon.pid and daemon.port were removed`;
const unknownLine = (pid: number): string => `not stopped: the start time of process ${pid} could not be read, so it may be another program | fix: look at process ${pid}; if it is the kg daemon, end it with: kill ${pid}`;

function docs(): void {
  console.error('\n📋 R-13: the docs say it');
  const rows: [string, string, string?][] = [
    ['docs/cli.md', "signals only this project's daemon", '| `stop` |'],
    ['docs/cli.md', "another program's number", '| `reset-db` |'],
    ['docs/cli.md', 'sync_behind', '| `change bead write'],
    ['docs/tools.md', 'sync_behind'],
    ['.claude/rules/sync.md', 'A bead write answers after its file is written'],
    ['.claude/rules/sync.md', 'exportBeads'],
    ['.claude/rules/sync.md', 'a flush that throws puts its work back'],
    ...['M02-daemon-host/diagrams/flow/01-main-path', 'M02-daemon-host/diagrams/sequence/02-system-steps-2-3', '_system/diagrams/sequence/05-stage-3']
      .flatMap((d): [string, string][] => ['bead write', 'before the answer'].map((p) => [`docs/architect/${d}/diagram.spec.json`, p])),
    ['.claude/rules/daemon-client.md', 'pidFileOwner'],
    ['.claude/rules/daemon-client.md', 'asks `/health` for the project id before the shutdown post'],
    ...['docs/testing.md', 'docs/key-files.md'].flatMap((f): [string, string][] => [[f, 'bead-file-before-answer-test'], [f, 'stop-own-daemon-test']]),
  ];
  for (const [file, phrase, row] of rows) {
    const text = readFileSync(join(REPO, file), 'utf-8');
    const where = row ? text.split('\n').filter((l) => l.startsWith(row)).join('\n') : text;
    assert(where.includes(phrase), `R-13: ${file}${row ? ` (row ${row.replace(/[|`]/g, '').trim()})` : ''} holds "${phrase}"`);
  }
}

const base = realpathSync(mkdtempSync(join(tmpdir(), 'kg-stop-own-')));
const env: NodeJS.ProcessEnv = { ...process.env, HOME: join(base, 'home'), KG_SESSIONS_DIR: join(base, 'sessions') };
delete env.CLAUDE_PROJECT_DIR;

interface Project { id: string; root: string; kgDir: string; pidFile: string; portFile: string; db: string; projectDir: string; dbPath: string; configPath: string; daemonPortFile: string; daemonPidFile: string; projectId: string; config: unknown }
let projects = 0;
function makeProject(): Project {
  const id = `stop-own-${++projects}`;
  const root = join(base, id);
  const kgDir = join(root, '.knowledge-graph');
  mkdirSync(join(kgDir, 'sync'), { recursive: true });
  const config = { version: 1, project_id: id, project_name: id, created_at: '2026-12-09T00:00:00Z', daemon: { port_range_start: 0, idle_timeout_ms: 60000 }, overrides: {} };
  writeFileSync(join(kgDir, 'config.json'), JSON.stringify(config));
  const db = join(kgDir, 'data', 'knowledge');
  const pidFile = join(kgDir, 'daemon.pid');
  const portFile = join(kgDir, 'daemon.port');
  return { id, root, kgDir, pidFile, portFile, db, projectId: id, projectDir: root, dbPath: db, configPath: join(kgDir, 'config.json'), daemonPortFile: portFile, daemonPidFile: pidFile, config };
}

interface Run { status: number | null; out: string[]; errOut: string; ms: number }
/** The built CLI as an async child; a run that has not ended after 30 s is killed and reads as status null. */
function kg(p: Project, command: string, extra: NodeJS.ProcessEnv = {}): Promise<Run> {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const child = spawn(process.execPath, [DIST_CLI, command], { cwd: p.root, env: { ...env, ...extra } });
    let out = ''; let errOut = '';
    child.stdout.on('data', (x) => { out += x; });
    child.stderr.on('data', (x) => { errOut += x; });
    const limit = setTimeout(() => child.kill('SIGKILL'), 30_000);
    child.on('close', (status) => { clearTimeout(limit); resolve({ status, out: out.split('\n').map((l) => l.trim()).filter(Boolean), errOut, ms: Date.now() - t0 }); });
  });
}

const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; } };
async function gone(pid: number): Promise<boolean> {
  for (let i = 0; i < 600 && alive(pid); i++) await new Promise((r) => setTimeout(r, 50));
  return !alive(pid);
}

/** A program that writes `marker` and ends on SIGTERM, and answers each line on stdin. */
const STRANGER = `const fs = require('fs');
process.on('SIGTERM', () => { fs.writeFileSync(process.env.MARK, 'SIGTERM'); process.exit(0); });
process.stdin.on('data', () => process.stdout.write('pong\\n'));
process.stdout.write('ready\\n');
setInterval(() => {}, 1000);
`;
const children: ChildProcess[] = [];
let strangers = 0;
interface Stranger { pid: number; /** true when it still runs and no SIGTERM reached it */ untouched(): Promise<boolean> }
async function stranger(scriptName: string, folder = join(base, `p${++strangers}`)): Promise<Stranger> {
  mkdirSync(folder, { recursive: true });
  const script = join(folder, scriptName);
  const marker = join(folder, `${scriptName}.mark`);
  writeFileSync(script, STRANGER);
  const child = spawn(process.execPath, [script], { env: { ...env, MARK: marker }, stdio: ['pipe', 'pipe', 'ignore'] });
  children.push(child);
  const line = (): Promise<boolean> => new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) return resolve(false);
    const done = (ok: boolean) => { child.stdout!.off('data', yes); child.off('exit', no); resolve(ok); };
    const yes = () => done(true);
    const no = () => done(false);
    child.stdout!.on('data', yes);
    child.on('exit', no);
  });
  await line();
  return {
    pid: child.pid!,
    // two round trips: a signal sent before the first is handled by the loop before the second is answered
    untouched: async () => {
      for (let i = 0; i < 2; i++) {
        const answered = line();
        child.stdin!.write('ping\n');
        if (!(await answered)) return false;
      }
      return !existsSync(marker);
    },
  };
}

/** The number of a process that has ended. */
function endedPid(): Promise<number> {
  return new Promise((resolve) => { const c = spawn(process.execPath, ['-e', '']); c.on('exit', () => resolve(c.pid!)); });
}

/** Writes the number file; `ageS` moves its write time into the past. */
function noteNumber(p: Project, value: number | string, ageS = 0): void {
  writeFileSync(p.pidFile, String(value));
  if (ageS) { const t = new Date(Date.now() - ageS * 1000); utimesSync(p.pidFile, t, t); }
}
const notePort = (p: Project, port: number): void => writeFileSync(p.portFile, String(port));

/** A port on which nothing listens. */
function closedPort(): Promise<number> {
  return new Promise((resolve) => { const s = createTcp(); s.listen(0, '127.0.0.1', () => { const { port } = s.address() as AddressInfo; s.close(() => resolve(port)); }); });
}
const noFiles = (p: Project): boolean => !existsSync(p.pidFile) && !existsSync(p.portFile);
const only = (run: Run, ...lines: string[]): boolean => JSON.stringify(run.out) === JSON.stringify(lines);
const show = (run: Run): string => JSON.stringify({ status: run.status, out: run.out, errOut: run.errOut.slice(-600) });

/** A directory to use as PATH; with a text it holds a `ps` with that body. */
let stubs = 0;
function psPath(body?: string): string {
  const dir = join(base, `bin${++stubs}`);
  mkdirSync(dir, { recursive: true });
  if (body !== undefined) writeExe(join(dir, 'ps'), `#!/bin/sh\n[ "$1" = --version ] && exit 0\n${body}\n`);
  return dir;
}
/** `ps aux` lists nothing; every other call is the real one. */
const quietPs = (): string => psPath('[ "$1" = aux ] && exit 0\nexec /bin/ps "$@"');

const daemons: TempDaemon[] = [];
interface Own { p: Project; d: TempDaemon; pid: number; port: number }
async function ownDaemon(): Promise<Own> {
  const p = makeProject();
  const d = await startTempDaemon(p.root);
  daemons.push(d);
  return { p, d, pid: Number(readFileSync(p.pidFile, 'utf-8').trim()), port: Number(readFileSync(p.portFile, 'utf-8').trim()) };
}
const health = async (o: Own): Promise<string> => {
  try {
    const ask = async () => (await (await fetch(`http://127.0.0.1:${o.port}/health`, { signal: AbortSignal.timeout(20_000) })).json() as { status: string }).status;
    await ask();
    return await ask();
  } catch (e) { return `no answer: ${(e as Error).message}`; }
};

async function ownerOf(p: Project, path?: string): Promise<string> {
  const before = process.env.PATH;
  try {
    const { pidFileOwner } = await import('../dist/daemon-manager.js') as unknown as { pidFileOwner(x: unknown): { pid: number; whose: string } };
    if (path !== undefined) process.env.PATH = path;
    return pidFileOwner(p).whose;
  } catch (e) { return `error: ${(e as Error).message}`; }
  finally { process.env.PATH = before; }
}

async function caseOf(name: string, run: () => Promise<void>): Promise<void> {
  console.error(`\n📋 ${name}`);
  try { await run(); } catch (e) { assert(false, `${name}: no unexpected error`, e instanceof Error ? e.stack : String(e)); }
}

async function main(): Promise<void> {
  if (process.argv[2] === 'docs') { docs(); return; }
  if (!existsSync(DIST_CLI)) { assert(false, 'dist/cli.js exists (run npm run build)'); return; }
  mkdirSync(env.HOME!, { recursive: true });
  process.env.HOME = env.HOME;
  process.env.KG_SESSIONS_DIR = env.KG_SESSIONS_DIR;

  const strangerCase = async (name: string, p: Project, check: () => Promise<boolean>, pid: number): Promise<void> => {
    const run = await kg(p, 'stop');
    assert(await check(), `R-7: ${name}: it runs on and got no SIGTERM`, show(run));
    assert(run.status === 0 && only(run, otherLine(pid), NODAEMON), `R-7: ${name}: the lines for another program, exit 0`, show(run));
    assert(noFiles(p), `R-7: ${name}: both files are removed`);
    const again = await kg(p, 'stop');
    assert(again.status === 0 && only(again, NODAEMON), `R-7: ${name}: a second kg stop prints only that no daemon runs`, show(again));
  };

  await caseOf('R-7: a program with another command', async () => {
    const p = makeProject();
    const s = await stranger('other.js');
    notePort(p, await closedPort());
    noteNumber(p, s.pid);
    await strangerCase('another command', p, s.untouched, s.pid);
  });

  await caseOf('R-7: a daemon.js started after the number file was written', async () => {
    const p = makeProject();
    notePort(p, await closedPort());
    const s = await stranger('daemon.js');
    noteNumber(p, s.pid, 3600); // the file is an hour older than the program
    await strangerCase('started later', p, s.untouched, s.pid);
  });

  await caseOf('R-7: the daemon of another project, by the number', async () => {
    const b = await ownDaemon();
    const p = makeProject();
    notePort(p, await closedPort());
    noteNumber(p, b.pid, 3600);
    await strangerCase('another project', p, async () => (await health(b)) === 'ok', b.pid);
  });

  await caseOf('R-8: the address of another project', async () => {
    const b = await ownDaemon();
    const p = makeProject();
    notePort(p, b.port);
    noteNumber(p, await endedPid());
    const run = await kg(p, 'stop');
    assert((await health(b)) === 'ok', 'R-8: the other daemon still answers /health', show(run));
    assert(run.status === 0 && only(run, NODAEMON) && noFiles(p), 'R-8: only "no daemon", both files removed, exit 0', show(run));
  });

  await caseOf('R-8: the address of a server that is no kg', async () => {
    const seen: string[] = [];
    const server = createHttp((req, res) => { seen.push(req.url ?? ''); res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"status":"ok"}'); });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    try {
      const p = makeProject();
      notePort(p, (server.address() as AddressInfo).port);
      noteNumber(p, await endedPid());
      const run = await kg(p, 'stop');
      assert(!seen.includes('/rpc/shutdown'), 'R-8: no request to /rpc/shutdown', JSON.stringify(seen));
      assert(run.status === 0 && only(run, NODAEMON) && noFiles(p), 'R-8: only "no daemon", both files removed, exit 0', show(run));
    } finally { server.closeAllConnections(); server.close(); }
  });

  await caseOf('R-9: the own daemon answers', async () => {
    const o = await ownDaemon();
    const run = await kg(o.p, 'stop');
    assert(run.status === 0 && only(run, `Daemon stopped (was on port ${o.port})`), 'R-9: stopped by its address', show(run));
    assert(await gone(o.pid), 'R-9: the process is gone (address)');
  });

  await caseOf('R-9: the own daemon, no daemon.port', async () => {
    const o = await ownDaemon();
    unlinkSync(o.p.portFile);
    const run = await kg(o.p, 'stop', { LC_ALL: 'vi_VN.UTF-8', TZ: 'Asia/Ho_Chi_Minh' });
    assert(run.status === 0 && only(run, `Daemon stopped (killed PID ${o.pid})`), 'R-9: stopped by SIGTERM with another locale and time zone', show(run));
    assert(await gone(o.pid), 'R-9: the process is gone (no port file)');
  });

  await caseOf('R-9: the noted port accepts and never answers', async () => {
    const o = await ownDaemon();
    const held: Socket[] = [];
    const silent = createTcp((s) => { held.push(s); });
    await new Promise<void>((r) => silent.listen(0, '127.0.0.1', r));
    try {
      notePort(o.p, (silent.address() as AddressInfo).port);
      const run = await kg(o.p, 'stop');
      assert(run.status === 0 && only(run, `Daemon stopped (killed PID ${o.pid})`), 'R-9: stopped by SIGTERM when the address is silent', show(run));
      assert(await gone(o.pid), 'R-9: the process is gone (silent address)');
    } finally {
      held.forEach((s) => s.destroy());
      silent.close();
      if (existsSync(o.p.portFile)) notePort(o.p, o.port); // a run that left the daemon: the teardown posts to its real port
    }
  });

  await caseOf('R-9: the noted port answers /health and never the shutdown post', async () => {
    const o = await ownDaemon();
    let posts = 0;
    const half = createHttp((req, res) => {
      if (req.url === '/health') { res.end(JSON.stringify({ status: 'ok', project_id: o.p.id })); return; }
      posts++; // never answered
    });
    await new Promise<void>((r) => half.listen(0, '127.0.0.1', () => r()));
    try {
      notePort(o.p, (half.address() as AddressInfo).port);
      const run = await kg(o.p, 'stop');
      assert(posts === 1 && run.status === 0 && only(run, `Daemon stopped (killed PID ${o.pid})`), 'R-9: stopped by SIGTERM when the shutdown post is never answered', `posts ${posts} ${show(run)}`);
      assert(await gone(o.pid), 'R-9: the process is gone (post never answered)');
    } finally {
      half.closeAllConnections();
      half.close();
      if (existsSync(o.p.portFile)) notePort(o.p, o.port);
    }
  });

  await caseOf('R-9: a long command that ends in daemon.js', async () => {
    const p = makeProject();
    const folder = join(base, 'x'.repeat(100), 'y'.repeat(100), 'z'.repeat(100));
    const s = await stranger('daemon.js', folder);
    noteNumber(p, s.pid);
    assert((await ownerOf(p)) === 'ours', 'R-9: pidFileOwner answers ours for a command over 300 characters', await ownerOf(p));
  });

  await caseOf('R-10: nothing runs', async () => {
    for (const [name, value] of [['no files', null], ['an ended process', await endedPid()], ['an empty number file', ''], ['text in the number file', 'not a number']] as const) {
      const p = makeProject();
      if (value !== null) noteNumber(p, value);
      assert((await ownerOf(p)) === 'none', `R-10: ${name}: pidFileOwner answers none`, await ownerOf(p));
      const run = await kg(p, 'stop');
      assert(run.status === 0 && only(run, NODAEMON) && noFiles(p), `R-10: ${name}: "no daemon", no file left, exit 0`, show(run));
    }
    for (const value of [0, -5]) { // pidFileOwner only: the command never runs with these
      const p = makeProject();
      noteNumber(p, value);
      assert((await ownerOf(p)) === 'none', `R-10: ${value}: pidFileOwner answers none`, await ownerOf(p));
    }
  });

  await caseOf('E-5: a process of another user', async () => {
    const p = makeProject();
    noteNumber(p, 1); // pidFileOwner only: the command never runs with this number
    assert((await ownerOf(p)) === 'other', 'E-5: pidFileOwner answers other for process 1', await ownerOf(p));
  });

  await caseOf('E-4: the process ends between the look and ps', async () => {
    const p = makeProject();
    // started through a shell, so that it is not a child of this blocked process and is reaped at once
    const sh = spawn('/bin/sh', ['-c', '/bin/sleep 60 >/dev/null 2>&1 & echo $!'], { stdio: ['ignore', 'pipe', 'ignore'] });
    let printed = '';
    sh.stdout.on('data', (x) => { printed += x; });
    await new Promise((r) => sh.on('close', r));
    const pid = Number(printed.trim());
    noteNumber(p, pid);
    const whose = await ownerOf(p, psPath(`kill -9 ${pid}\nwhile kill -0 ${pid} 2>/dev/null; do :; done\nexit 1`));
    assert(whose === 'none', 'E-4: pidFileOwner answers none', whose);
  });

  const noTimes: [string, () => string][] = [
    ['ps is not found', () => psPath()],
    ['ps exits 1 with no output', () => psPath('exit 1')],
    ['ps prints no time', () => psPath('[ "$1" = aux ] && exit 0\necho "node daemon.js"')],
  ];
  for (const [name, path] of noTimes) {
    await caseOf(`R-11: ${name}`, async () => {
      const o = await ownDaemon();
      const PATH = path();
      unlinkSync(o.p.portFile);
      const stop = await kg(o.p, 'stop', { PATH });
      assert((await health(o)) === 'ok', `R-11: ${name}: the daemon got no signal and runs on`, show(stop));
      assert(stop.status === 1 && stop.errOut.includes(unknownLine(o.pid)) && existsSync(o.p.pidFile), `R-11: ${name}: kg stop prints the line, exits 1, daemon.pid stays`, show(stop));
      const reset = await kg(o.p, 'reset-db', { PATH });
      assert(reset.status === 1 && reset.errOut.includes(unknownLine(o.pid)) && reset.errOut.includes('not removed: the daemon did not stop') && existsSync(o.p.db),
        `R-11: ${name}: kg reset-db exits 1 and the database stays`, show(reset));
      assert(reset.ms < 14_000, `R-11: ${name}: kg reset-db does not wait the 15 s for the daemon`, `${reset.ms} ms`);
      notePort(o.p, o.port);
      const byAddress = await kg(o.p, 'stop', { PATH });
      assert(byAddress.status === 0 && only(byAddress, `Daemon stopped (was on port ${o.port})`), `R-11: ${name}: with its address it is stopped with the same ps`, show(byAddress));
    });
  }

  await caseOf('R-12: reset-db beside another program', async () => {
    const p = makeProject();
    const s = await stranger('other.js');
    mkdirSync(join(p.kgDir, 'data'), { recursive: true });
    writeFileSync(p.db, 'database');
    noteNumber(p, s.pid);
    const run = await kg(p, 'reset-db', { PATH: quietPs() });
    assert(await s.untouched(), 'R-12: the other program runs on and got no SIGTERM', show(run));
    assert(run.status === 0 && !existsSync(p.db), 'R-12: the database is removed and the exit is 0', show(run));
  });

  await caseOf('R-12: reset-db beside the own daemon', async () => {
    const o = await ownDaemon();
    const run = await kg(o.p, 'reset-db', { PATH: quietPs() });
    assert(run.status === 0 && !alive(o.pid) && !existsSync(o.p.db), 'R-12: it waits for the own daemon to end, then removes the database', show(run));
  });

  await caseOf('R-12: reset-db beside the own daemon whose number file names another program', async () => {
    const o = await ownDaemon();
    const s = await stranger('other.js');
    noteNumber(o.p, s.pid);
    const run = await kg(o.p, 'reset-db', { PATH: quietPs() });
    assert(await s.untouched(), 'R-12: the other program runs on and got no SIGTERM', show(run));
    assert(run.status === 0 && !existsSync(o.p.db), 'R-12: the database is removed without a wait for the other program', show(run));
  });

  docs();
}

main()
  .catch((e) => assert(false, 'no unexpected error', e instanceof Error ? e.stack : String(e)))
  .finally(async () => {
    for (const c of children) c.kill('SIGKILL');
    for (const d of daemons) { try { await d.stop(); } catch (e) { assert(false, 'a temp daemon stops', (e as Error).message); } }
    rmSync(base, { recursive: true, force: true });
    console.error(`\n📊 Results: ${passed} passed, ${failed} failed\n`);
    process.exit(failed > 0 ? 1 : 0);
  });
