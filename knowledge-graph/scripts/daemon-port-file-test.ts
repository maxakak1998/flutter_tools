#!/usr/bin/env npx tsx
/**
 * knowle-9599g1l: the daemon writes daemon.port and daemon.pid so that a reader never meets an empty file.
 * knowle-jnl3vog: the number file is there before the address file (R-1), a removal at the stop goes address first (E-1), and each
 * command answers as today when it finds the number of a live process and no address file (R-2; the answer of R-2 (h) changed with knowle-8d0lid5).
 * The daemon runs with scripts/fixtures/slow-write.cjs (a write creates the file empty and waits 400 ms), so a plain
 * write is seen every time. Needs `npm run build`: a temp daemon from dist/, the fake Ollama, temp HOME and KG_SESSIONS_DIR.
 */
import { mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, realpathSync, renameSync, unlinkSync } from 'fs';
import { join } from 'path';
import { fileURLToPath } from 'url';
import dc from 'diagnostics_channel';
import { spawn, spawnSync, type ChildProcess } from 'child_process';
import { createServer } from 'http';
import { startFakeOllama } from './fake-ollama.js';
import { shutdownAndWait } from './fixtures/pr-daemon.js';
import { tempDir, track } from './fixtures/test-cleanup.js';
import { endInput } from './fixtures/child-input.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const read = (file: string): string | null => { try { return readFileSync(file, 'utf-8'); } catch { return null; } };
const PRELOAD = fileURLToPath(new URL('./fixtures/slow-write.cjs', import.meta.url));
const CLI = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
/** The process number of a process that has ended. */
const deadPid = (): number => spawnSync(process.execPath, ['-e', '0']).pid;
/** What a reader that reads the address file, then the number file, finds; only looks that find an address count. */
function record(pairs: Set<string>, portFile: string, pidFile: string): { port: string | null; pid: string | null } {
  const port = read(portFile);
  const pid = read(pidFile);
  if (port !== null) pairs.add(`${port}|${pid}`);
  return { port, pid };
}
/** The numbers seen beside `port`. */
const beside = (pairs: Set<string>, port: string): string[] => [...pairs].filter((x) => x.startsWith(`${port}|`)).map((x) => x.slice(port.length + 1));

// The processes this test forks: the daemon is stopped by its own process number, also when the address it gave is wrong.
const forked: ChildProcess[] = [];
dc.subscribe('child_process', (m) => { forked.push(track((m as { process: ChildProcess }).process)); });

/** One start through `ensureDaemon`, with a watcher that records every content daemon.port and daemon.pid ever show. */
async function start(name: string, ollamaUrl: string, leftover?: string, dead?: 'both' | 'number') {
  const { ensureDaemon } = await import('../dist/daemon-manager.js');
  const { loadConfig } = await import('../dist/config.js');
  const proj = join(realpathSync(tempDir(`kg-port-${name}-`)), 'proj');
  const kgDir = join(proj, '.knowledge-graph');
  mkdirSync(join(kgDir, 'sync', 'chunks'), { recursive: true });
  const cfg = { version: 2, project_id: `port-file-${name}`, project_name: `port-file-${name}`, created_at: '2026-12-26T00:00:00Z', daemon: { port_range_start: 0, idle_timeout_ms: 60_000 }, overrides: {} };
  writeFileSync(join(kgDir, 'config.json'), JSON.stringify(cfg, null, 2) + '\n');
  if (leftover) writeFileSync(join(kgDir, leftover), 'left by a killed daemon');
  const portFile = join(kgDir, 'daemon.port');
  const pidFile = join(kgDir, 'daemon.pid');
  if (dead) writeFileSync(pidFile, String(deadPid()));
  if (dead === 'both') writeFileSync(portFile, '1');
  const project = { projectId: cfg.project_id, projectName: cfg.project_name, projectDir: proj, kgDir, dbPath: join(kgDir, 'data', 'knowledge'), configPath: join(kgDir, 'config.json'), daemonPortFile: portFile, daemonPidFile: pidFile, config: cfg };
  const config = loadConfig();
  config.ollama.url = ollamaUrl;
  process.env.KG_TEST_SLOW_WRITE_DIR = kgDir;

  const seen = { port: new Set<string>(), pid: new Set<string>() };
  const pairs = new Set<string>();
  let full = false;
  const look = () => {
    const { port, pid } = record(pairs, portFile, pidFile);
    if (port !== null) seen.port.add(port);
    if (pid !== null) seen.pid.add(pid);
    full = Number(port) > 0 && Number(pid) > 0;
  };
  const watcher = setInterval(look, 5);
  const before = forked.length;
  let url = '';
  let error = '';
  try { url = await ensureDaemon(project as never, config); } catch (e) { error = (e as Error).message.split('\n')[0]; }
  const daemon = forked[before];
  for (const end = Date.now() + 15_000; !full && Date.now() < end;) await sleep(5);
  clearInterval(watcher);

  let health: { project_id?: string } = {};
  let healthError = '';
  try { health = await (await fetch(`${url}/health`, { signal: AbortSignal.timeout(5000) })).json() as typeof health; } catch (e) { healthError = (e as Error).message; }
  // What the daemon itself says it listens on: the number the port file must hold.
  const port = /listening on http:\/\/127\.0\.0\.1:(\d+)/.exec(read(join(kgDir, 'logs', 'daemon.log')) ?? '')?.[1] ?? 'no listening line';
  return { kgDir, portFile, pidFile, projectId: cfg.project_id, url, error, daemon, seen, pairs, port, health, healthError };
}

/** Ends the daemon of one start: the normal shutdown, or SIGTERM by its process number when that cannot be asked. */
async function stop(s: Awaited<ReturnType<typeof start>>): Promise<void> {
  const d = s.daemon;
  if (!d || d.exitCode !== null || d.signalCode !== null) return;
  const exited = new Promise((r) => d.once('exit', r));
  if (s.port !== 'no listening line') await shutdownAndWait(`http://127.0.0.1:${s.port}`, s.pidFile);
  else d.kill('SIGTERM');
  await exited;
}

/** R-1: every look that found the address of the new daemon found its number too. */
function numberFirst(s: Awaited<ReturnType<typeof start>>, folder: string): void {
  const found = beside(s.pairs, s.port);
  assert(found.length > 0 && found.every((n) => n === String(s.daemon?.pid)), `R-1: ${folder}: each look that finds the address of the new daemon finds its process number`, `daemon ${s.daemon?.pid}, numbers ${JSON.stringify(found)}, ${s.error}`);
}

/** A scratch project with no daemon; its session and project are in the temp HOME. */
function scratch(name: string): { proj: string; kgDir: string; id: string } {
  const proj = join(realpathSync(tempDir(`kg-port-${name}-`)), 'proj');
  const kgDir = join(proj, '.knowledge-graph');
  mkdirSync(join(kgDir, 'sync', 'chunks'), { recursive: true });
  const id = `port-file-${name}`;
  writeFileSync(join(kgDir, 'config.json'), JSON.stringify({ version: 2, project_id: id, project_name: id, created_at: '2026-12-29T00:00:00Z', daemon: { port_range_start: 0, idle_timeout_ms: 60_000 }, overrides: {} }) + '\n');
  return { proj, kgDir, id };
}

/** One `kg` command; `timeout` only ends a command that hangs, so that the test itself ends. */
function kg(cwd: string, args: string[], input = ''): { child: ChildProcess; done: Promise<{ code: number | null; out: string }> } {
  const child = track(spawn(process.execPath, [CLI, ...args], { cwd, env: { ...process.env, CLAUDE_CODE_SESSION_ID: 'port-file-test-cli' }, stdio: ['pipe', 'pipe', 'pipe'], timeout: 90_000 }));
  let out = '';
  child.stdout!.on('data', (x) => { out += x; });
  child.stderr!.on('data', (x) => { out += x; });
  endInput(child as never, input);
  return { child, done: new Promise((r) => child.on('close', (code) => r({ code, out }))) };
}

/** A project whose number file names a live stand-in for its daemon (a `daemon.js` started before the file), with no address file. */
function numberOnly(name: string): { proj: string; kgDir: string; id: string; sleeper: ChildProcess } {
  const s = scratch(name);
  const script = join(s.proj, 'daemon.js');
  writeFileSync(script, 'setTimeout(() => {}, 300_000);\n');
  const sleeper = track(spawn(process.execPath, [script], { stdio: 'ignore' }));
  writeFileSync(join(s.kgDir, 'daemon.pid'), String(sleeper.pid));
  return { ...s, sleeper };
}

/** `kg query` forks a daemon of its own: it is stopped before it writes a file, then `after` runs while the command waits. */
async function query(proj: string, after: () => Promise<void>): Promise<{ daemon: number; code: number | null; out: string }> {
  const q = kg(proj, ['query', 'anything']);
  let daemon = 0;
  for (let i = 0; i < 2000 && !daemon && q.child.exitCode === null; i++) {
    daemon = Number(spawnSync('pgrep', ['-P', String(q.child.pid), '-f', 'daemon.js'], { encoding: 'utf-8' }).stdout.trim().split('\n')[0]) || 0;
    if (!daemon) await sleep(5);
  }
  if (daemon) process.kill(daemon, 'SIGSTOP');
  try {
    await after();
    return { daemon, ...(await q.done) };
  } finally {
    if (daemon) try { process.kill(daemon, 'SIGKILL'); } catch { /* gone */ }
  }
}

/** R-2: the answers of the commands that find the number of a live process and no address file. */
async function numberWithoutAddress(root: string): Promise<void> {
  const stopA = numberOnly('stop');
  const ended = new Promise<string>((r) => stopA.sleeper.once('exit', (_c, signal) => r(String(signal))));
  const status = numberOnly('status');
  writeFileSync(join(root, 'home', '.knowledge-graph', 'registry.json'), JSON.stringify({ version: 1, projects: { [status.proj]: { name: status.id, path: status.proj, id: status.id } } }));
  // status reads the registry as it is now: the other cases add their projects to it only after it has run
  const b = await kg(status.proj, ['status']).done;
  const answered = numberOnly('query');
  const silent = numberOnly('silent');
  const server = createServer((req, res) => {
    if (req.url === '/health') { res.end(JSON.stringify({ status: 'ok', project_id: answered.id })); return; }
    res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { total: 1, chunks: [{ score: 1, content: '', metadata: { summary: 'the answer of the stand-in', domain: 'd', category: 'fact' } }] } }));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  try {
    const [a, e, f] = await Promise.all([
      kg(stopA.proj, ['stop']).done,
      query(answered.proj, async () => {
        const file = join(answered.kgDir, 'daemon.port');
        writeFileSync(`${file}.new`, String((server.address() as { port: number }).port));
        renameSync(`${file}.new`, file);
      }),
      query(silent.proj, async () => {}),
    ]);
    assert(a.code === 0 && await Promise.race([ended, sleep(5000).then(() => 'still running')]) === 'SIGTERM', 'R-2 (a): kg stop ends the process of the number file and exits 0', `code ${a.code}, ${a.out.slice(-200)}`);
    assert(b.out.includes('running (no port file)'), 'R-2 (b): kg status prints running (no port file)', b.out.slice(-300));
    assert(e.daemon > 0 && e.code === 0 && e.out.includes('the answer of the stand-in'), 'R-2 (e): kg query prints the answer of the process whose address file appears while it waits', `daemon ${e.daemon}, code ${e.code}, ${e.out.slice(-300)}`);
    assert(f.daemon > 0 && f.code === 1 && f.out.includes('Daemon startup timed out after 15s'), 'R-2 (f): kg query with no address file ends with Daemon startup timed out after 15s', `daemon ${f.daemon}, code ${f.code}, ${f.out.slice(-300)}`);
  } finally {
    server.closeAllConnections();
    server.close();
    for (const s of [stopA, status, answered, silent]) s.sleeper.kill('SIGKILL');
  }
}

/**
 * R-2 (h): the number is that of a real daemon that holds the database, and its address file is gone. Its own daemon loses
 * the database lock, so the command waits for the holder to the start limit (knowle-8d0lid5 AC-5, E-2).
 */
async function heldDatabase(): Promise<void> {
  const s = scratch('held');
  const pidFile = join(s.kgDir, 'daemon.pid');
  const list = await kg(s.proj, ['list']).done; // starts a real daemon
  const daemon = Number(read(pidFile));
  try {
    unlinkSync(join(s.kgDir, 'daemon.port'));
    const asked = kg(s.proj, ['query', 'anything']);
    const second = new Set<number>(); // the daemons the command itself forked
    const watch = setInterval(() => {
      for (const n of spawnSync('pgrep', ['-P', String(asked.child.pid), '-f', 'daemon.js'], { encoding: 'utf-8' }).stdout.split('\n')) if (Number(n)) second.add(Number(n));
    }, 20);
    const q = await asked.done;
    clearInterval(watch);
    const left = [...second].filter((n) => { try { return process.kill(n, 0); } catch { return false; } });
    let alive = false;
    try { alive = process.kill(daemon, 0); } catch { /* gone */ }
    assert(daemon > 0 && q.code === 1 && q.out.includes('Daemon startup timed out after 15s') && alive && read(pidFile) === String(daemon) && left.length === 0,
      'R-2 (h): with a real daemon holding the database and no address file, kg query ends with Daemon startup timed out after 15s, that daemon goes on with its number in daemon.pid, and no second daemon is left',
      `daemon ${daemon}, alive ${alive}, second ${[...second]} left ${left}, pid file ${read(pidFile)}, list ${list.code}, code ${q.code}, ${q.out.slice(-300)}`);
  } finally {
    if (daemon > 0) try { process.kill(daemon, 'SIGKILL'); } catch { /* gone */ }
  }
}

/** R-2 (g): kg prime shows the lines of the background process with its address file, and none of them without it. */
async function primeWithoutAddress(root: string): Promise<void> {
  const s = scratch('prime');
  const portFile = join(s.kgDir, 'daemon.port');
  await kg(s.proj, ['list']).done; // starts a real daemon
  const daemon = Number(read(join(s.kgDir, 'daemon.pid')));
  const prime = async (session: string): Promise<{ code: number | null; ms: number; lines: string[] }> => {
    const t0 = Date.now();
    const r = await kg(s.proj, ['prime'], JSON.stringify({ session_id: session, source: 'startup' })).done;
    const hook = r.out.split('\n').find((l) => l.startsWith('{')) ?? '{}';
    return { code: r.code, ms: Date.now() - t0, lines: String(JSON.parse(hook).hookSpecificOutput?.additionalContext ?? '').split('\n') };
  };
  const fromDaemon = ['Knowledge:', 'Focus:', 'Next:', 'Tasks:', 'Plans:', 'Decisions:'];
  const shown = (lines: string[]): string[] => fromDaemon.filter((head) => lines.some((l) => l.startsWith(head)));
  try {
    const url = `http://127.0.0.1:${read(portFile)}`;
    const rpc = async (method: string, params: Record<string, unknown>): Promise<void> => {
      const res = await fetch(`${url}/rpc`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: { client_session_id: 'port-file-test-cli', ...params } }) });
      const body = await res.json() as { error?: { message: string } };
      if (body.error) throw new Error(`${method}: ${body.error.message}`);
    };
    const plan = join(root, 'plan.md');
    writeFileSync(plan, '# a saved plan\n');
    await rpc('knowledge_store', { content: 'a note for the prime check', metadata: { summary: 'a note', keywords: ['prime'], domain: 'prime', category: 'fact', importance: 'medium' } });
    await rpc('decision_record', { content: 'a decision for the prime check', summary: 'a decision', domain: 'prime', keywords: ['prime'], work: ['none'] });
    await rpc('state_set_context', { focus: 'a saved focus', next_step: 'a saved next step' });
    await rpc('state_task_upsert', { title: 'a saved task' });
    await rpc('state_save_plan', { source_path: plan, title: 'a saved plan' });
    const control = await prime('port-file-test-hook-with');
    unlinkSync(portFile);
    const without = await prime('port-file-test-hook-without');
    assert(shown(control.lines).length === fromDaemon.length, 'R-2 (g): with the address file kg prime prints Knowledge:, Focus:, Next:, Tasks:, Plans: and Decisions:', `${shown(control.lines).join(' ')} of ${control.lines.join(' / ').slice(0, 600)}`);
    assert(daemon > 0 && without.code === 0 && without.ms < 15_000 && without.lines.some((l) => l.startsWith('Session: port-file-test-hook-without')) && shown(without.lines).length === 0,
      'R-2 (g): without the address file kg prime exits 0 without waiting, prints Session: and none of the lines the background process gives',
      `code ${without.code}, ${without.ms} ms, ${without.lines.join(' / ').slice(0, 600)}`);
  } finally {
    if (daemon > 0) try { process.kill(daemon, 'SIGKILL'); } catch { /* gone */ }
  }
}

async function main(): Promise<void> {
  console.error('🧪 daemon port and pid files (knowle-9599g1l)');
  const root = realpathSync(tempDir('kg-port-home-'));
  process.env.HOME = join(root, 'home');
  process.env.KG_SESSIONS_DIR = join(root, 'sessions');
  mkdirSync(process.env.HOME, { recursive: true });
  const plainOptions = process.env.NODE_OPTIONS ?? '';
  process.env.NODE_OPTIONS = `${process.env.NODE_OPTIONS ?? ''} --require ${JSON.stringify(PRELOAD)}`.trim();
  const fake = await startFakeOllama();
  const starts: Awaited<ReturnType<typeof start>>[] = [];
  try {
    const a = await start('a', fake.url);
    starts.push(a);
    assert(a.url === `http://127.0.0.1:${a.port}` && a.health.project_id === a.projectId,
      'R-1: ensureDaemon resolves with the port of the daemon, and /health answers with the project id', `${a.error} url ${a.url} listening on ${a.port} ${a.healthError}`);
    assert([...a.seen.port].join() === a.port, 'R-2: daemon.port is missing or whole in every look', JSON.stringify([...a.seen.port]));
    assert([...a.seen.pid].join() === String(a.daemon?.pid), 'R-2: daemon.pid is missing or whole in every look', JSON.stringify([...a.seen.pid]));
    assert(read(a.portFile) === a.port && read(a.pidFile) === String(a.daemon?.pid), 'R-3: both files hold the right number', `${read(a.portFile)} ${read(a.pidFile)}`);
    const tmp = readdirSync(a.kgDir).filter((f) => /^\.write-.*\.tmp$/.test(f));
    assert(tmp.length === 0, 'R-3: no .write-*.tmp stays in the folder', tmp.join(' '));
    numberFirst(a, 'a folder with neither file');
    const stopping = new Set<string>();
    const watcher = setInterval(() => record(stopping, a.portFile, a.pidFile), 5);
    await stop(a);
    clearInterval(watcher);
    assert(!existsSync(a.portFile) && !existsSync(a.pidFile), 'E-1: a normal stop removes both files');
    const atStop = beside(stopping, a.port);
    assert(atStop.length > 0 && atStop.every((n) => n === String(a.daemon?.pid)), 'E-1: no look during the stop finds the address without the process number', JSON.stringify(atStop));

    const left = '.write-99999999.tmp';
    const b = await start('b', fake.url, left);
    starts.push(b);
    assert(b.url === `http://127.0.0.1:${b.port}` && b.health.project_id === b.projectId,
      'E-2: with a second file left by a killed daemon the start gives the right address', `${b.error} url ${b.url} listening on ${b.port} ${b.healthError}`);
    assert(read(join(b.kgDir, left)) === 'left by a killed daemon', 'E-2: that file is untouched', String(read(join(b.kgDir, left))));
    await stop(b);

    const c = await start('c', fake.url, undefined, 'both');
    starts.push(c);
    numberFirst(c, 'a folder with both files of a dead process');
    await stop(c);
    const d = await start('d', fake.url, undefined, 'number');
    starts.push(d);
    numberFirst(d, 'a folder with only the number file of a dead process');
    await stop(d);

    process.env.NODE_OPTIONS = plainOptions;
    delete process.env.KG_TEST_SLOW_WRITE_DIR;
    delete process.env.CLAUDE_PROJECT_DIR;
    process.env.OLLAMA_URL = fake.url;
    process.env.TMPDIR = join(root, 'tmp');
    mkdirSync(process.env.TMPDIR, { recursive: true });
    mkdirSync(join(root, 'home', '.knowledge-graph'), { recursive: true });
    await numberWithoutAddress(root);
    await heldDatabase();
    await primeWithoutAddress(root);
  } finally {
    for (const s of starts) await stop(s);
    await fake.close();
  }

  console.error(`\n📊 Results: ${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
