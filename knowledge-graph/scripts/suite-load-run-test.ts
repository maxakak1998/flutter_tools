#!/usr/bin/env npx tsx
/**
 * The load helper scripts/fixtures/suite-load-run.sh stops only what it started (packet backend-fixes, R-11 to R-15, R-17).
 * It starts the helper with KG_SUITE_SKIP_BUILD=1 on a stand-in test file (scripts/fixtures/suite-load-wait.ts) that waits for a file,
 * records the helper's tree by walking `pgrep -P` from the helper's pid, and checks:
 *   (a) SIGTERM, SIGINT and SIGHUP: the helper exits 128 + the signal and every recorded pid is gone;
 *   (b) SIGKILL: every burner ends by itself; the runner ends by itself once the stand-in ends;
 *   (c) a run that ends on its own: exit 0, the pid line first, the closing line last, no burner left;
 *   (d) a decoy, a second run of the same helper started beside it (same command line, same burners), is alive with its whole tree after every stop;
 *   (e) no shell script under scripts/ (and neither file of this test) runs a machine-wide kill by name.
 * Processes are found only through the helper's pid, never by name. A wait ends on what the helper does. It gives up, and the check fails,
 * when a burner of the decoy got 30 s of processor time meanwhile: a busy machine gives less of it to the burner and to the helper alike, so
 * the limit moves with the load, and a helper that hangs still fails. The test then stops what is left by recorded pid.
 * Run: npx tsx scripts/suite-load-run-test.ts
 */
import { spawn, spawnSync, type ChildProcess } from 'child_process';
import { existsSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'fs';
import { tempDir } from './fixtures/test-cleanup.js';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const HELPER = join(ROOT, 'scripts/fixtures/suite-load-run.sh');
const STAND_IN_REL = 'scripts/fixtures/suite-load-wait.ts';   // relative: the runner's xargs -I refuses a long absolute path (255 bytes)
const STAND_IN = join(ROOT, STAND_IN_REL);
const LIMIT_CPU_S = 30;
const BURNERS = 12;

let passed = 0;
let failed = 0;

async function check(name: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
    console.error(`  ✅ ${name}`);
    passed++;
  } catch (e) {
    console.error(`  ❌ ${name} — ${(e instanceof Error ? e.message : String(e)).split('\n')[0]}`);
    failed++;
  }
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

function children(pid: number): number[] {
  const r = spawnSync('pgrep', ['-P', String(pid)], { encoding: 'utf8' });
  return r.stdout.split('\n').filter(Boolean).map(Number);
}

/** The pids below `pid` (not `pid` itself), found by walking `pgrep -P`. */
function tree(pid: number): number[] {
  const out: number[] = [];
  for (const c of children(pid)) out.push(c, ...tree(c));
  return out;
}

let burner: number | undefined;   // a burner of the decoy: it runs from the start of the test to its end

/** The text of `ps -o time=` in seconds: `M:SS.ss` (macOS) or `HH:MM:SS` (Linux). Any other text throws. */
function psSeconds(text: string): number {
  if (!/^(\d+:)?\d+:\d\d(\.\d+)?$/.test(text)) throw new Error(`cannot read the processor time ${JSON.stringify(text)}`);
  return text.split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
}

/** The processor time the decoy's burner has had, in seconds. */
function burnerSeconds(): number {
  const time = spawnSync('ps', ['-o', 'time=', '-p', String(burner)], { encoding: 'utf8' }).stdout.trim();
  if (!time) throw new Error(`the decoy's burner ${burner} is gone`);
  return psSeconds(time);
}

/** Wait for a condition; the check fails when the decoy's burner got LIMIT_CPU_S of processor time before it holds. */
async function until(cond: () => boolean, what: string): Promise<void> {
  const start = burnerSeconds();
  while (!cond()) {
    if (burnerSeconds() - start >= LIMIT_CPU_S) throw new Error(`${what}: not reached while a burner got ${LIMIT_CPU_S} s of processor time`);
    await sleep(50);
  }
}

interface Helper {
  child: ChildProcess;
  pid: number;
  stderr: () => string;
  exit: () => { code: number | null; signal: string | null } | undefined;
}

const HELPER_LOGS = tempDir('kg-suite-load-logs-');
function startHelper(waitFile: string): Helper {
  const child = spawn('bash', [HELPER, STAND_IN_REL], {
    cwd: ROOT,
    env: { ...process.env, TMPDIR: HELPER_LOGS, KG_SUITE_SKIP_BUILD: '1', KG_SUITE_LOAD_WAIT_FILE: waitFile }, // the helper and its runner keep log folders in TMPDIR: one that goes away with this test
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let err = '';
  let ended: { code: number | null; signal: string | null } | undefined;
  child.stderr!.on('data', (d) => { err += String(d); });
  child.on('exit', (code, signal) => { ended = { code, signal }; });
  return { child, pid: child.pid!, stderr: () => err, exit: () => ended };
}

/** Wait until the stand-in runs under the helper and the twelve burners run beside the runner; return the recorded tree. */
async function waitRunning(h: Helper, waitFile: string): Promise<{ all: number[]; burners: number[]; runner: number }> {
  await until(() => existsSync(`${waitFile}.ready`) || h.exit() !== undefined, 'the stand-in is waiting');
  if (h.exit() !== undefined) throw new Error(`the helper ended before the stand-in was waiting: ${JSON.stringify(h.exit())}`);
  await until(() => children(h.pid).length >= BURNERS + 1, `${BURNERS} burners and the runner run`);
  const direct = children(h.pid);
  const withKids = direct.filter((p) => children(p).length > 0);
  if (withKids.length !== 1) throw new Error(`expected one runner below the helper, found ${withKids.length}`);
  return { all: tree(h.pid), burners: direct.filter((p) => p !== withKids[0]), runner: withKids[0] };
}

/** Clean-up by recorded pid only. */
function stopPids(pids: number[]): void {
  for (const p of pids) { try { process.kill(p, 'SIGKILL'); } catch { /* already gone */ } }
}

/** Clean-up after a case: the recorded pids, plus whatever still hangs below a helper that is still alive. */
function stopAll(h: Helper, recorded: number[]): void {
  stopPids([...(alive(h.pid) ? tree(h.pid) : []), ...recorded, h.pid]);
}

const SIGNALS: Array<[NodeJS.Signals, number]> = [['SIGTERM', 143], ['SIGINT', 130], ['SIGHUP', 129]];

async function main(): Promise<void> {
  // One sample of each form `ps` prints: a wrong reading would move the limit of every wait.
  for (const [text, seconds] of [['1:05.50', 65.5], ['01:01:05', 3665]] as const) {
    if (psSeconds(text) !== seconds) throw new Error(`the processor time ${text} was read as ${psSeconds(text)} s, expected ${seconds}`);
  }
  const dir = realpathSync(tempDir('kg-suite-load-test-'));
  // The decoy is a second helper with its own wait file that this test never creates: a kill by name or pattern would hit it.
  const decoyWait = join(dir, 'decoy-wait');
  const decoy = startHelper(decoyWait);
  let decoyTree: number[] = [decoy.pid];
  const left: number[] = [decoy.pid];
  const decoyIntact = () => decoyTree.every((p) => alive(p));
  try {
    await check('the decoy helper is running with its burners', async () => {
      while (children(decoy.pid).length < BURNERS && decoy.exit() === undefined) await sleep(50);   // no burner to measure by yet
      if (decoy.exit() !== undefined) throw new Error(`the decoy ended before its burners ran: ${JSON.stringify(decoy.exit())}`);
      burner = children(decoy.pid)[0];
      const run = await waitRunning(decoy, decoyWait);
      decoyTree = [decoy.pid, ...run.all];
      left.push(...run.all);
    });
    console.error('(a) a signal stops the tree by pid');
    for (const [sig, code] of SIGNALS) {
      const wf = join(dir, `a-${sig}`);
      const h = startHelper(wf);
      let rec: number[] = [h.pid];
      await check(`${sig}: the helper exits ${code} and every recorded pid is gone (E-5 for SIGINT)`, async () => {
        const run = await waitRunning(h, wf);
        rec = [h.pid, ...run.all];
        process.kill(h.pid, sig);
        await until(() => h.exit() !== undefined, 'the helper exits');
        if (h.exit()!.code !== code) throw new Error(`exit ${JSON.stringify(h.exit())}, expected ${code}`);
        await until(() => rec.every((p) => !alive(p)), 'every recorded pid ends');
      });
      stopAll(h, rec);
      await check(`${sig}: the decoy outside the helper is alive (d)`, async () => {
        if (!decoyIntact()) throw new Error(`decoy tree is not intact: ${decoyTree.filter((p) => !alive(p)).join(' ')} gone`);
      });
    }

    console.error('(b) SIGKILL: the burners end by themselves, the runner ends once the stand-in ends');
    {
      const wf = join(dir, 'b-kill');
      const h = startHelper(wf);
      let rec: number[] = [h.pid];
      await check('SIGKILL: every burner ends; then the stand-in ends and the runner ends by itself', async () => {
        const run = await waitRunning(h, wf);
        rec = [h.pid, ...run.all];
        process.kill(h.pid, 'SIGKILL');
        await until(() => h.exit() !== undefined, 'the helper is killed');
        await until(() => run.burners.every((p) => !alive(p)), 'every burner ends');
        if (!alive(run.runner)) throw new Error('the runner ended before the stand-in did');
        writeFileSync(wf, 'go');
        await until(() => !alive(run.runner), 'the runner ends by itself');
      });
      stopAll(h, rec);
      await check('SIGKILL: the decoy outside the helper is alive (d)', async () => {
        if (!decoyIntact()) throw new Error(`decoy tree is not intact: ${decoyTree.filter((p) => !alive(p)).join(' ')} gone`);
      });
    }

    console.error('(c) a run that ends on its own');
    {
      const wf = join(dir, 'c-own');
      writeFileSync(wf, 'go');
      const h = startHelper(wf);
      const seen = new Set<number>([h.pid]);
      let sampleError: string | undefined;
      const sampler = (async () => {
        while (h.exit() === undefined) {
          for (const p of tree(h.pid)) seen.add(p);
          await sleep(50);
        }
      })().catch((e) => { sampleError = String(e); });
      await check('exit 0, the pid line first, the closing line last, no recorded pid alive after it ends', async () => {
        for (const n of [2, 3]) await until(() => h.stderr().includes(`: run ${n} of 3,`) || h.exit() !== undefined, `run ${n} of 3 starts`);
        await until(() => h.exit() !== undefined, 'the helper ends on its own');
        await sampler;
        if (sampleError) throw new Error(sampleError);
        if (h.exit()!.code !== 0) throw new Error(`exit ${JSON.stringify(h.exit())}\n${h.stderr()}`);
        const lines = h.stderr().split('\n').filter(Boolean);
        const pidLine = `suite-load-run: pid ${h.pid}; stop it with: kill ${h.pid}`;
        if (lines[0] !== pidLine) throw new Error(`first line is ${JSON.stringify(lines[0])}, expected ${JSON.stringify(pidLine)}`);
        if (lines[lines.length - 1] !== 'suite-load-run: three runs, no FLAKY or REAL line') throw new Error(`last line is ${JSON.stringify(lines[lines.length - 1])}`);
        const stillThere = [...seen].filter((p) => alive(p));
        if (stillThere.length > 0) throw new Error(`pids alive after the end: ${stillThere.join(' ')}`);
      });
      stopAll(h, [...seen]);
      await check('the decoy outside the helper is alive after a run that ends on its own (d)', async () => {
        if (!decoyIntact()) throw new Error(`decoy tree is not intact: ${decoyTree.filter((p) => !alive(p)).join(' ')} gone`);
      });
    }

    console.error('(e) no machine-wide kill by name');
    await check('no shell script under scripts/ has a non-comment line with a machine-wide kill by name (R-17)', async () => {
      const bad = scanShellScripts(join(ROOT, 'scripts'));
      if (bad.length > 0) throw new Error(bad.join('; '));
    });
    await check('this test and the stand-in hold no machine-wide kill by name either', async () => {
      const bad = [fileURLToPath(import.meta.url), STAND_IN].flatMap((f) => scanLines(f, /^\s*(\/\/|\*|\/\*)/));
      if (bad.length > 0) throw new Error(bad.join('; '));
    });
  } finally {
    stopAll(decoy, left);
    rmSync(dir, { recursive: true, force: true });
  }
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

// The two words are built from parts, so this file does not match its own scan.
const KILL_WORDS = new RegExp(`\\b(${'pk' + 'ill'}|${'kill' + 'all'})\\b`);

function scanLines(file: string, comment: RegExp): string[] {
  const out: string[] = [];
  readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
    if (!comment.test(line) && KILL_WORDS.test(line)) out.push(`${file}:${i + 1}`);
  });
  return out;
}

function scanShellScripts(folder: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(folder)) {
    const p = join(folder, name);
    if (statSync(p).isDirectory()) out.push(...scanShellScripts(p));
    else if (name.endsWith('.sh')) out.push(...scanLines(p, /^\s*#/));
  }
  return out;
}

main().catch((e) => {
  console.error('FATAL', e);
  process.exit(1);
});
