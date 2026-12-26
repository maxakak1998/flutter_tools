#!/usr/bin/env npx tsx
/**
 * knowle-9599g1l: the daemon writes daemon.port and daemon.pid so that a reader never meets an empty file.
 * The daemon runs with scripts/fixtures/slow-write.cjs (a write creates the file empty and waits 400 ms), so a plain
 * write is seen every time. Needs `npm run build`: a temp daemon from dist/, the fake Ollama, temp HOME and KG_SESSIONS_DIR.
 */
import { mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, realpathSync } from 'fs';
import { join } from 'path';
import { fileURLToPath } from 'url';
import dc from 'diagnostics_channel';
import type { ChildProcess } from 'child_process';
import { startFakeOllama } from './fake-ollama.js';
import { shutdownAndWait } from './fixtures/pr-daemon.js';
import { tempDir, track } from './fixtures/test-cleanup.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const read = (file: string): string | null => { try { return readFileSync(file, 'utf-8'); } catch { return null; } };
const PRELOAD = fileURLToPath(new URL('./fixtures/slow-write.cjs', import.meta.url));

// The processes this test forks: the daemon is stopped by its own process number, also when the address it gave is wrong.
const forked: ChildProcess[] = [];
dc.subscribe('child_process', (m) => { forked.push(track((m as { process: ChildProcess }).process)); });

/** One start through `ensureDaemon`, with a watcher that records every content daemon.port and daemon.pid ever show. */
async function start(name: string, ollamaUrl: string, leftover?: string) {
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
  const project = { projectId: cfg.project_id, projectName: cfg.project_name, projectDir: proj, kgDir, dbPath: join(kgDir, 'data', 'knowledge'), configPath: join(kgDir, 'config.json'), daemonPortFile: portFile, daemonPidFile: pidFile, config: cfg };
  const config = loadConfig();
  config.ollama.url = ollamaUrl;
  process.env.KG_TEST_SLOW_WRITE_DIR = kgDir;

  const seen = { port: new Set<string>(), pid: new Set<string>() };
  let full = false;
  const look = () => {
    const port = read(portFile);
    const pid = read(pidFile);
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
  return { kgDir, portFile, pidFile, projectId: cfg.project_id, url, error, daemon, seen, port, health, healthError };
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

async function main(): Promise<void> {
  console.error('🧪 daemon port and pid files (knowle-9599g1l)');
  const root = realpathSync(tempDir('kg-port-home-'));
  process.env.HOME = join(root, 'home');
  process.env.KG_SESSIONS_DIR = join(root, 'sessions');
  mkdirSync(process.env.HOME, { recursive: true });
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
    await stop(a);
    assert(!existsSync(a.portFile) && !existsSync(a.pidFile), 'E-1: a normal stop removes both files');

    const left = '.write-99999999.tmp';
    const b = await start('b', fake.url, left);
    starts.push(b);
    assert(b.url === `http://127.0.0.1:${b.port}` && b.health.project_id === b.projectId,
      'E-2: with a second file left by a killed daemon the start gives the right address', `${b.error} url ${b.url} listening on ${b.port} ${b.healthError}`);
    assert(read(join(b.kgDir, left)) === 'left by a killed daemon', 'E-2: that file is untouched', String(read(join(b.kgDir, left))));
  } finally {
    for (const s of starts) await stop(s);
    await fake.close();
  }

  console.error(`\n📊 Results: ${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
