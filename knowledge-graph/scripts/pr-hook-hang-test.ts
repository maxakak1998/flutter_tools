#!/usr/bin/env npx tsx
/**
 * The U5c hang check, alone (Epic knowle-lfi0bfa, R-1): a daemon that answers /health and hangs on /rpc must not keep the commit
 * hook alive: it exits within the read timeout (2 s) plus 1 s of the work call. It was part of pr-hook-test.ts; here it runs in
 * seconds, so the load runner can loop it. `runHangCheck(opts)` is the one path of the real check and of its controls: on a failure its
 * `detail` says where the time went. Each control injects one fault on purpose (a reproduction, not a fix) and asserts that the check
 * fails with its cause in `detail`, so a broken failure line fails the controls.
 * Runs the built dist/cli.js: run `npm run build` first. Needs git; no daemon, no Ollama.
 */
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'fs';
import { spawn, spawnSync } from 'child_process';
import { createServer } from 'http';
import { join } from 'path';
import { makeGoodPacketCopy, type GoodPacket } from './fixtures/pr-fixture.js';
import { gitc } from './fixtures/pr-git.js';
import { writeExe } from './fixtures/exe.js';
import { endInput } from './fixtures/child-input.js';
import { HOOK_KILL_MS, hangLine, judgeClock, liveChildren, preloadEnv, readClock, readTimeline, type TimelineEvent } from './fixtures/hook-clock.js';
const ROOT = new URL('..', import.meta.url).pathname;

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const wall = (): number => performance.timeOrigin + performance.now();
const sleep = (ms: number): Promise<void> => new Promise(ok => setTimeout(ok, ms));

/** One fault a control injects; no field = the real check. */
export interface HangOpts {
  /** The stand-in daemon answers /health this many ms late. */
  healthDelayMs?: number;
  /** A stand-in `git` first on the hook's PATH writes its pid to `marker` and sleeps; the test kills the hook once the marker exists. */
  hangGit?: { dir: string; marker: string };
  /** The stand-in daemon stops the hook (SIGSTOP) when /rpc arrives and continues it this many ms later. */
  lateExitMs?: number;
}

export interface HangResult {
  pass: boolean;
  /** Exactly the text the real check prints on a failure. */
  detail: string;
  killed: boolean;
  code: number | null;
  stderr: string;
  healthAt?: number;
  receivedAt?: number;
  /** The time the test spawned the hook, and the time its run ended (both wall clock). */
  spawnedAt: number;
  endedAt: number;
  timeline: TimelineEvent[];
}

/** The commit hook over a staged code change, against a stand-in daemon that answers /health and hangs on /rpc. */
async function runHangCheck(n: GoodPacket, name: string, opts: HangOpts = {}): Promise<HangResult> {
  gitc(n.root, 'checkout', '-q', '-f', n.branch);
  gitc(n.root, 'reset', '-q', '--hard');
  mkdirSync(join(n.root, 'lib'), { recursive: true });
  writeFileSync(join(n.root, 'lib', 'slow.dart'), 'void a() {}\n');
  gitc(n.root, 'add', 'lib/slow.dart');
  let healthAt: number | undefined;
  let receivedAt: number | undefined;
  let child: ReturnType<typeof spawn> | undefined;
  const srv = createServer((req, res) => {
    if (req.url === '/health') {
      healthAt = wall();
      const answer = (): void => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ status: 'ok', project_id: 'fixture' })); };
      if (opts.healthDelayMs) setTimeout(answer, opts.healthDelayMs); else answer();
    } else {
      receivedAt = wall(); // /rpc never answers
      if (opts.lateExitMs && child?.pid) {
        const pid = child.pid;
        try { process.kill(pid, 'SIGSTOP'); } catch { /* already gone */ }
        setTimeout(() => { try { process.kill(pid, 'SIGCONT'); } catch { /* already gone */ } }, opts.lateExitMs);
      }
    }
  });
  await new Promise<void>(ok => srv.listen(0, '127.0.0.1', ok));
  writeFileSync(join(n.kgDir, 'daemon.port'), String((srv.address() as { port: number }).port));
  const clockFile = join(n.home, `${name}-clock.json`);
  const timelineFile = join(n.home, `${name}-timeline.log`);
  writeFileSync(timelineFile, '');
  const base: NodeJS.ProcessEnv = { ...process.env, HOME: n.home, CLAUDE_PROJECT_DIR: n.root, CLAUDE_CODE_SESSION_ID: '' };
  if (opts.hangGit) base.PATH = `${opts.hangGit.dir}:${process.env.PATH ?? ''}`;
  const env = { ...preloadEnv(clockFile, 3000, base), KG_TEST_HOOK_TIMELINE: timelineFile };
  const spawnedAt = wall();
  child = spawn(process.execPath, [join(ROOT, 'dist', 'cli.js'), 'pr', 'gate', '--hook'], { cwd: n.root, env, stdio: ['pipe', 'ignore', 'pipe'] });
  let stderr = '';
  child.stderr!.on('data', x => { stderr += x; });
  let killed = false;
  let killedAt = 0;
  let children = '';
  const kill = (): void => { killed = true; killedAt = wall(); children = liveChildren(child!.pid!); child!.kill('SIGKILL'); };
  const killer = setTimeout(kill, HOOK_KILL_MS);
  const poll = opts.hangGit ? setInterval(() => { if (existsSync(opts.hangGit!.marker)) { clearInterval(poll); kill(); } }, 25) : undefined;
  endInput(child, JSON.stringify({ tool_name: 'Bash', cwd: n.root, session_id: 'sess-slow', tool_input: { command: 'git commit -m x' } }));
  const code = await new Promise<number | null>(ok => child!.on('close', ok));
  clearTimeout(killer);
  if (poll) clearInterval(poll);
  srv.closeAllConnections(); srv.close(); unlinkSync(join(n.kgDir, 'daemon.port'));
  const verdict = judgeClock({ killed, clockFile, pid: child.pid!, receivedAt });
  const clock = readClock(clockFile);
  const waited = clock && receivedAt !== undefined ? clock.exitAt - receivedAt : Infinity;
  const timeline = readTimeline(timelineFile);
  const detail = hangLine({ spawnedAt, healthAt, receivedAt, killedAtMs: killed ? killedAt - spawnedAt : undefined, exitAt: clock?.exitAt, code, stderr, timeline, children, verdict });
  return { pass: verdict === null && waited < 3000, detail, killed, code, stderr, healthAt, receivedAt, spawnedAt, endedAt: wall(), timeline };
}

/** Polls `ps` every 50 ms until the pid is gone or a zombie; the hang guard is HOOK_KILL_MS. */
async function waitGone(pid: number): Promise<{ gone: boolean; state: string }> {
  const end = Date.now() + HOOK_KILL_MS;
  for (;;) {
    const state = (spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf-8' }).stdout ?? '').trim();
    if (state === '' || state.startsWith('Z')) return { gone: true, state };
    if (Date.now() >= end) return { gone: false, state };
    await sleep(50);
  }
}

async function main(): Promise<void> {
  const n = await makeGoodPacketCopy({ prefix: 'kg-hang-' });
  try {
    // the setup of the old check: the gate is required here, the branch is pushed and checked out, a code file is staged
    writeFileSync(join(n.kgDir, 'installed.json'), JSON.stringify({ artifacts: { '.claude/skills/kg-work/SKILL.md': 'abc123abc123' } }));
    gitc(n.root, 'push', '-q', '-u', 'origin', n.branch);

    console.error('U5c: the hook exits within the read timeout when the daemon hangs');
    const real = await runHangCheck(n, 'real');
    assert(real.pass, `U5c: the hook exits within the read timeout when the daemon hangs (exit ${real.code})`, real.detail);

    console.error('control: /health answered 2,500 ms late (a reproduction of the read limit running out before /rpc)');
    const h = await runHangCheck(n, 'health', { healthDelayMs: 2500 });
    console.error(`  line: ${h.detail}`);
    const line = 'kg-pr-gate: not gated: commit: reading the packet took too long';
    assert(!h.pass && h.code === 0 && h.stderr.includes(line) && h.healthAt !== undefined && h.receivedAt === undefined, 'health control: the check fails: exit 0, the read limit line, /health received, /rpc never', `${h.detail} | code ${h.code} | ${h.stderr.trim()}`);
    assert(h.detail.includes('work never') && h.detail.includes('exit 0 at') && h.detail.includes(line), 'health control: the failure line names work never, the exit and the hook line', h.detail);
    // the base of every time in the line: ms after the test spawned the hook. The preload holds the hook back 3,000 ms before any KG code loads,
    // so /health cannot arrive before 3,000 ms; it cannot arrive after the run ended. A raw wall-clock or a hook-clock base is far outside this window.
    const healthMs = Number(/health (\d+)/.exec(h.detail)?.[1]);
    const ranMs = h.endedAt - h.spawnedAt;
    assert(h.healthAt !== undefined && Math.abs(healthMs - (h.healthAt - h.spawnedAt)) <= 1 && healthMs >= 3000 && healthMs <= ranMs, `health control: the times in the line are ms after the spawn (health ${healthMs} is at least 3,000, the preload delay, and at most the run's ${Math.round(ranMs)})`, h.detail);
    // the timeline uses the same zero point: its /health fetch starts before the stand-in sees the request, every event lies between the spawn and the exit,
    // and the 2000 ms timer fired at least 2000 ms (1 ms for timer rounding) after it was set.
    const exitMs = Number(/exit 0 at (\d+)/.exec(h.detail)?.[1]);
    const rel = (re: RegExp): number => { const e = h.timeline.find(x => re.test(`${x.kind} ${x.rest}`)); return e ? e.at - h.spawnedAt : NaN; };
    const fetchMs = rel(/^fetch start \/health/);
    const setMs = rel(/^timer set 2000/);
    const firedMs = rel(/^timer fired 2000/);
    assert(fetchMs >= 3000 && fetchMs <= healthMs + 1 && h.timeline.every(e => e.at - h.spawnedAt >= 0 && e.at - h.spawnedAt <= exitMs + 1) && firedMs - setMs >= 1999 && exitMs >= firedMs - 1, `health control: the timeline shares the zero point (the /health fetch at ${Math.round(fetchMs)} is between 3,000 and the stand-in's ${healthMs}; the 2000 ms timer ran ${Math.round(firedMs - setMs)}; every event is before the exit at ${exitMs})`, h.detail);
    const tl = h.timeline.map(e => `${e.kind} ${e.rest}`);
    assert(tl.includes('timer set 2000') && tl.includes('timer fired 2000') && tl.some(t => t.startsWith('fetch start /health')), 'health control: the timeline holds the 2000 ms timer set and fired and the /health fetch', tl.join(' | '));

    console.error('control: a hung git first on PATH (a reproduction; the test kills the hook once the stand-in git has started)');
    const dir = join(n.home, 'hang-bin');
    const marker = join(n.home, 'hang-git.marker');
    writeExe(join(dir, 'git'), `#!/bin/sh\ncase "$1" in --version) exit 0;; esac\necho $$ > "${marker}.tmp"\nmv "${marker}.tmp" "${marker}"\nexec sleep 60\n`);
    if (existsSync(marker)) unlinkSync(marker);
    const k = await runHangCheck(n, 'kill', { hangGit: { dir, marker } });
    console.error(`  line: ${k.detail}`);
    const pid = existsSync(marker) ? Number(readFileSync(marker, 'utf-8').trim()) : 0;
    let gone = { gone: true, state: 'no pid' };
    if (pid) { try { process.kill(pid, 'SIGKILL'); } catch { /* already gone */ } gone = await waitGone(pid); }
    assert(!k.pass && k.killed && pid > 0, 'kill control: the check fails, the hook was killed, the stand-in git left its pid', `${k.detail} | pid ${pid}`);
    assert(new RegExp(`\\b${pid}\\b`).test(k.detail), "kill control: the failure line lists the stand-in git's pid among the hook's live children", k.detail);
    const last = k.detail.match(/last event: ([^|]*)/)?.[1] ?? '';
    assert(/^spawn start git\b/.test(last), 'kill control: the last timeline event is a git spawn with no end', k.detail);
    assert(new RegExp(`\\b${pid} (?:\\d+-)?(?:\\d+:)?\\d+:\\d+ sleep\\b`).test(k.detail), "kill control: the listed child has its age (ps etime) and its command (the stand-in git is `sleep` after its exec)", k.detail);
    assert(gone.gone, `kill control: the stand-in git (pid ${pid}) is gone or a zombie (last state "${gone.state}")`);

    console.error('control: the hook stopped for 3,500 ms after the work call (a reproduction of a late exit)');
    const l = await runHangCheck(n, 'late', { lateExitMs: 3500 });
    console.error(`  line: ${l.detail}`);
    const m = /work (\d+), exit 0 at (\d+)/.exec(l.detail);
    assert(!l.pass && !!m && Number(m[2]) - Number(m[1]) >= 3500, 'late-exit control: the check fails and the line shows the work call and an exit at least 3,500 ms after it', l.detail);
  } finally { n.cleanup(); }
}

main().then(() => {
  console.error(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}, e => { console.error(e); process.exit(1); });
