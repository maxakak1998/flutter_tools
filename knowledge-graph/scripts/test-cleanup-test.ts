#!/usr/bin/env npx tsx
/**
 * test-load R-9, R-11, E-7: the clean-up fixture (scripts/fixtures/test-cleanup.ts) and the proof that board-server-test uses it.
 *   R-9  a child script registers a folder and a `sleep 60` child; after it (a) exits, (b) gets SIGTERM, (c) SIGINT, (d) throws, (e) gets SIGTERM
 *        twice 10 ms apart, the folder is gone and the sleep is gone; the exit codes are 0, 143, 130, 1 and 143.
 *   E-7  (e) cleans once: a stand-in child that counts its `kill` calls is killed once.
 *   R-11 board-server-test, sent SIGTERM while its `cli.js board` child runs, leaves no child and none of its folders (the cause found on 39796c1:
 *        a signal ended it before its clean-up step, so the child kept running with parent 1 and its folders stayed).
 * Needs `npm run build` (R-11 runs the board); no daemon, no Ollama.
 */
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'fs';
import { spawn, spawnSync } from 'child_process';
import { tmpdir } from 'os';
import { join } from 'path';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const pkg = join(import.meta.dirname, '..');
const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };
const pause = (ms: number): Promise<void> => new Promise(r => setTimeout(r, ms));
/** Waits (at most `ms`) until `cond` holds: the system reaps a killed process a moment after the kill, so "gone" is an event, not an instant. */
async function until(cond: () => boolean, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  for (;;) {
    if (cond()) return true;
    if (Date.now() >= end) return false;
    await pause(25);
  }
}
const TMP = mkdtempSync(join(tmpdir(), 'kg-cleanup-test-'));
const pids: number[] = []; // every pid this test started and must not leave behind, whatever happens

const script = join(TMP, 'child.ts');
const info = join(TMP, 'info.json');
const killLog = join(TMP, 'kill.log');
writeFileSync(script, `import { appendFileSync, renameSync, writeFileSync } from 'fs';
import { spawn } from 'child_process';
import { tempDir, track } from ${JSON.stringify(join(pkg, 'scripts', 'fixtures', 'test-cleanup.js'))};
const d = tempDir('kg-tc-');
const k = track(spawn('sleep', ['60'], { stdio: 'ignore' }));
track({ exitCode: null, signalCode: null, kill: () => { appendFileSync(${JSON.stringify(killLog)}, 'kill\\n'); return true; } });
writeFileSync(${JSON.stringify(`${info}.tmp`)}, JSON.stringify({ dir: d, pid: k.pid }));
renameSync(${JSON.stringify(`${info}.tmp`)}, ${JSON.stringify(info)});
const mode = process.argv[2];
if (mode === 'exit') process.exit(0);
if (mode === 'throw') throw new Error('stop');
setInterval(() => {}, 1000);
`);

/** Runs the child script in `mode` (sending `signals` once its info file exists), returns the exit code and what it registered. */
async function runChild(mode: string, signals: string[]): Promise<{ code: number | null; dir: string; sleepPid: number }> {
  rmSync(info, { force: true });
  writeFileSync(killLog, '');
  const c = spawn(process.execPath, ['--import', 'tsx', script, mode], { cwd: pkg, stdio: 'ignore', env: { ...process.env, TMPDIR: TMP } });
  const done = new Promise<number | null>(r => c.on('close', code => r(code)));
  if (!(await until(() => existsSync(info), 20_000))) { c.kill('SIGKILL'); throw new Error(`child ${mode} never registered`); }
  const { dir, pid } = JSON.parse(readFileSync(info, 'utf-8')) as { dir: string; pid: number };
  pids.push(pid);
  for (let i = 0; i < signals.length; i++) { c.kill(signals[i] as NodeJS.Signals); if (i < signals.length - 1) await pause(10); }
  const code = await done;
  return { code, dir, sleepPid: pid };
}

/** R-6: the waiting helper gives the answer it saw. */
async function waiting(): Promise<void> {
  console.error('R-6: until');
  let calls = 0;
  const seen = await until(() => ++calls === 2, 1000);
  assert(seen && calls === 2, 'R-6: a question that holds on its second call: true after exactly two calls', `${seen} after ${calls} calls`);
  assert(!(await until(() => false, 100)), 'R-6: a question that never holds: false');
}

async function fixture(): Promise<void> {
  console.error('R-9, E-7: the fixture');
  const cases: Array<[string, string, string[], number, number | null]> = [
    ['(a) the file exits', 'exit', [], 0, 1],
    ['(b) SIGTERM', 'wait', ['SIGTERM'], 143, 1],
    ['(c) SIGINT', 'wait', ['SIGINT'], 130, 1],
    ['(d) an uncaught error', 'throw', [], 1, 1],
    ['(e) SIGTERM twice, 10 ms apart', 'wait', ['SIGTERM', 'SIGTERM'], 143, 1],
  ];
  for (const [label, mode, signals, code, kills] of cases) {
    const r = await runChild(mode, signals);
    assert(r.code === code, `${label}: exit code ${code}`, String(r.code));
    assert(!existsSync(r.dir), `${label}: the registered folder is gone`, r.dir);
    assert(await until(() => !alive(r.sleepPid), 3000), `${label}: the sleep child is gone`, String(r.sleepPid));
    assert(readFileSync(killLog, 'utf-8').split('\n').filter(Boolean).length === kills, `${label}: the stand-in child was stopped once`, readFileSync(killLog, 'utf-8'));
  }
}

/** R-11: board-server-test gets SIGTERM while its first `cli.js board` child runs. */
async function boardServer(): Promise<void> {
  console.error('R-11: board-server-test sent SIGTERM while its board child runs');
  const home = mkdtempSync(join(tmpdir(), 'kg-cleanup-board-'));
  const t = spawn(process.execPath, ['--import', 'tsx', join(pkg, 'scripts', 'board-server-test.ts')], { cwd: pkg, stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, TMPDIR: home } });
  const t0 = Date.now();
  let tErr = '';
  t.stderr!.on('data', c => { tErr += c; });
  let tEnd = 'running';
  const done = new Promise<void>(r => t.on('close', (code, sig) => { tEnd = `ended ${code ?? sig} after ${Date.now() - t0} ms`; r(); }));
  let child = 0;
  const found = await until(() => {
    const ps = spawnSync('ps', ['-o', 'pid=,command=', '-p', (spawnSync('pgrep', ['-P', String(t.pid)], { encoding: 'utf-8' }).stdout || '').trim().split('\n').filter(Boolean).join(',') || '0'], { encoding: 'utf-8' }).stdout;
    const line = ps.split('\n').find(l => /cli\.js board/.test(l));
    child = line ? Number(line.trim().split(/\s+/)[0]) : 0;
    return child > 0;
  }, 60_000);
  assert(found, 'the test started a `cli.js board` child', `board-server-test ${tEnd} after ${Date.now() - t0} ms of looking; its stderr tail: ${tErr.slice(-400)}`);
  if (child) pids.push(child);
  t.kill('SIGTERM');
  await done;
  assert(child > 0 && await until(() => !alive(child), 3000), 'the board child is gone within 3 s of the signal', `pid ${child}; board-server-test ${tEnd}`);
  const left = readdirSync(home).filter(n => /^kg-board-(server|cwd)-/.test(n));
  assert(left.length === 0, 'its two folders (kg-board-server-*, kg-board-cwd-*) are removed', left.join(' '));
  rmSync(home, { recursive: true, force: true });
}

try {
  await waiting();
  await fixture();
  await boardServer();
} finally {
  for (const p of pids) if (alive(p)) { try { process.kill(p, 'SIGKILL'); } catch { /* gone */ } } // a failed check must not leave its child running
  rmSync(TMP, { recursive: true, force: true });
}
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
