#!/usr/bin/env npx tsx
/**
 * The U5c hang check, alone (Epic knowle-lfi0bfa, R-1): a daemon that answers /health and hangs on /rpc must not keep the commit
 * hook alive: it exits within the read limit (5 s) plus 1 s of the work call. The slow daemon does not switch the check off either
 * (Epic knowle-i1ijone): after the limit the saved copy of the bead is judged, and an answer within the limit is used. It was part of pr-hook-test.ts; here it runs in
 * seconds, so the load runner can loop it. `runHangCheck(opts)` is the one path of the real check and of its controls: on a failure its
 * `detail` says where the time went. Each control injects one fault on purpose (a reproduction, not a fix) and asserts that the check
 * fails with its cause in `detail`, so a broken failure line fails the controls.
 * Runs the built dist/cli.js: run `npm run build` first. Needs git; no daemon, no Ollama.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'fs';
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
/** `COMMIT_READ_MS` of src/pr/gate.ts, written out here: a changed limit must be a decision, not a side effect. */
const READ_LIMIT_MS = 5000;
const SAVED_COPY = 'the KG daemon did not give the bead in time, so its saved copy was judged | fix: if you just edited the bead, run the commit again; if this line comes back, run kg stop first (the next kg call starts a new daemon)';
/** The lines the check prints about this commit (kg's own start-up line is no part of the answer). */
const checkLines = (r: HangResult): string[] => r.stderr.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('[knowledge-graph]'));

const sleep = (ms: number): Promise<void> => new Promise(ok => setTimeout(ok, ms));

/** One fault a control injects; no field = the real check. */
export interface HangOpts {
  /** The command the hook judges; `git commit -m x` without it. */
  command?: string;
  /** The stand-in daemon answers /rpc with this bead, this many ms late; without it /rpc never answers. */
  answer?: { afterMs: number; content: string };
  /** The stand-in daemon never answers /health either: the hook gives up on it after its own 2 s limit and never sends /rpc. */
  deaf?: boolean;
  /** A stand-in `git` first on the hook's PATH writes its pid to `marker` and sleeps; the test kills the hook once the marker exists. */
  hangGit?: { dir: string; marker: string };
  /** The stand-in daemon stops the hook (SIGSTOP) when /rpc arrives and continues it this many ms later. */
  lateExitMs?: number;
}

/**
 * The hook's own wait in ms: from its first question to the daemon to its exit, without the stretches in which its process did not run
 * (the `stall` events: a busy machine once held it for 3,473 ms, which is no wait of the hook).
 */
function ownWait(from: number, exitAt: number, timeline: TimelineEvent[]): number {
  const stalled = timeline.filter(e => e.kind === 'stall' && e.at >= from).reduce((sum, e) => sum + Number(e.rest), 0);
  return exitAt - from - stalled;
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
  /** The hook's own wait in ms (`ownWait`), counted from /health. */
  waited: number;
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
      healthAt ??= wall(); // the first question: several commits on a line can ask again
      if (opts.deaf) return;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ status: 'ok', project_id: 'fixture' }));
    } else {
      receivedAt ??= wall(); // /rpc never answers, unless the case gives an answer
      if (opts.answer) {
        const { afterMs, content } = opts.answer;
        setTimeout(() => res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { issue: { content, version: 1, source: '', modules: [] } } })), afterMs);
      }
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
  endInput(child, JSON.stringify({ tool_name: 'Bash', cwd: n.root, session_id: 'sess-slow', tool_input: { command: opts.command ?? 'git commit -m x' } }));
  const code = await new Promise<number | null>(ok => child!.on('close', ok));
  clearTimeout(killer);
  if (poll) clearInterval(poll);
  srv.closeAllConnections(); srv.close(); unlinkSync(join(n.kgDir, 'daemon.port'));
  const verdict = judgeClock({ killed, clockFile, pid: child.pid!, receivedAt });
  const clock = readClock(clockFile);
  const timeline = readTimeline(timelineFile);
  const waited = clock && healthAt !== undefined ? ownWait(healthAt, clock.exitAt, timeline) : Infinity;
  const detail = hangLine({ spawnedAt, healthAt, receivedAt, killedAtMs: killed ? killedAt - spawnedAt : undefined, exitAt: clock?.exitAt, code, stderr, timeline, children, verdict });
  const asked = (path: string): number => timeline.filter(e => e.kind === 'fetch' && e.rest === `start ${path}`).length;
  // each question goes out at most once: a second wait for the daemon would hide in the stretches `ownWait` leaves out
  return { pass: verdict === null && waited < READ_LIMIT_MS + 1000 && asked('/health') === 1 && asked('/rpc') === 1, detail, killed, code, stderr, healthAt, receivedAt, spawnedAt, endedAt: wall(), timeline, waited };
}

/** The saved copy of the packet's bead: its file in the sync folder. */
function beadFile(n: GoodPacket): string {
  const dir = join(n.kgDir, 'sync', 'chunks');
  const name = readdirSync(dir).find(f => f.endsWith('.json') && JSON.parse(readFileSync(join(dir, f), 'utf-8')).issue_ref === n.beadRef);
  if (!name) throw new Error(`no saved copy of ${n.beadRef}`);
  return join(dir, name);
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

/** Edits the output contract, so its review no longer belongs to its text; the returned call puts the reviewed text back. */
function editContract(n: GoodPacket): () => void {
  const contract = join(n.dir, 'OUTPUT.md');
  const reviewed = readFileSync(contract, 'utf-8');
  writeFileSync(contract, reviewed.replace(/^(- .*)$/m, '$1 Changed after its review.'));
  return () => writeFileSync(contract, reviewed);
}

async function inOrder(n: GoodPacket): Promise<void> {
  console.error('U5c: the daemon hangs, the packet is in order: the commit goes through within the read limit');
  const real = await runHangCheck(n, 'real');
  assert(real.pass, `U5c: the hook exits within the read limit when the daemon hangs (exit ${real.code})`, real.detail);
  assert(real.code === 0 && checkLines(real).length === 0, 'AC-4: a packet in order passes on the saved copy, without a line', real.stderr);
  assert(real.timeline.some(e => `${e.kind} ${e.rest}` === `timer set ${READ_LIMIT_MS}`), `the read limit is ${READ_LIMIT_MS} ms`, real.detail);

  const two = await runHangCheck(n, 'two', { command: 'git commit -m a && git commit -m b' });
  assert(two.pass && two.code === 0 && checkLines(two).length === 0, 'R-11: two commits on one line share one wait and one request', `${two.stderr} | ${two.detail}`);

  console.error('the daemon answers the bead after 3 s: its answer is judged, not the saved copy');
  const slow = await runHangCheck(n, 'slow', { answer: { afterMs: 3000, content: 'Another text\n\nThe daemon knows a newer text than the saved copy.' } });
  // a machine that holds the hook past the limit makes a 3 s answer late: then the saved copy (a packet in order) is the right one
  const inTime = slow.timeline.some(e => `${e.kind} ${e.rest}` === 'fetch end /rpc');
  const refused = slow.stderr.includes('commit: fill the Epic, output contract and task file first (');
  assert(inTime ? slow.code === 2 && refused && !slow.stderr.includes('saved copy') : slow.code === 0 && checkLines(slow).length === 0 && slow.timeline.some(e => e.kind === 'stall' && Number(e.rest) >= 1500),
    `AC-3: ${inTime ? "the daemon's newer text is judged and no saved copy is named" : 'the machine held the hook past the limit, so the saved copy is judged'}`, `${slow.stderr} | ${slow.detail}`);
}

async function contractEdited(n: GoodPacket): Promise<void> {
  console.error('the output contract has no current review: stopped, whether the daemon answers or hangs');
  editContract(n);
  const answered = await runHangCheck(n, 'answered', { answer: { afterMs: 0, content: JSON.parse(readFileSync(beadFile(n), 'utf-8')).content } });
  const hung = await runHangCheck(n, 'hung');
  const deaf = await runHangCheck(n, 'deaf', { deaf: true });
  const deaf4 = await runHangCheck(n, 'deaf4', { deaf: true, command: 'git commit -m a; git commit -m b; git commit -m c; git commit -m d' });
  const reason = checkLines(answered);
  assert(answered.code === 2 && reason.length > 0 && !answered.stderr.includes('saved copy'), 'the daemon answers: the commit is stopped', `${answered.stderr} | ${answered.detail}`);
  const order = hung.timeline.map(e => `${e.kind} ${e.rest}`).filter(e => e === `timer set ${READ_LIMIT_MS}` || e.startsWith('fetch start'));
  assert(hung.pass && order.join() === `timer set ${READ_LIMIT_MS},fetch start /health,fetch start /rpc`, 'AC-4: the one limit starts before /health, so both questions share it', hung.detail);
  assert(hung.code === 2 && reason.every(l => hung.stderr.includes(l)) && hung.stderr.includes(SAVED_COPY), 'AC-5: the daemon hangs: stopped with the same lines and the line about the saved copy', `${hung.stderr} | ${hung.detail}`);
  assert(deaf.waited < READ_LIMIT_MS + 1000 && deaf4.code === 2 && deaf4.waited < READ_LIMIT_MS + 1000, 'R-8, R-11: the wait stays under the limit when /health is not answered, also with four commits on a line', `${deaf.waited}, ${deaf4.waited} | ${deaf4.detail}`);
  assert(deaf.code === 2 && deaf.receivedAt === undefined && reason.every(l => deaf.stderr.includes(l)) && deaf.stderr.includes(SAVED_COPY), 'AC-5: the daemon does not even answer /health: the same lines, and the line about the saved copy', `${deaf.stderr} | ${deaf.detail}`);
}

async function noSavedCopy(n: GoodPacket): Promise<void> {
  console.error('no saved copy of the bead: the Epic is not judged, the other files are');
  unlinkSync(beadFile(n));
  const restore = editContract(n);
  const noneDeaf = await runHangCheck(n, 'none-deaf', { deaf: true });
  const noneStopped = await runHangCheck(n, 'none-stopped');
  restore();
  const none = await runHangCheck(n, 'none');
  const deafNone = await runHangCheck(n, 'deaf-none', { deaf: true });
  assert(noneStopped.code === 2 && noneStopped.stderr.includes('output contract') && !noneStopped.stderr.includes('saved copy'), 'AC-6: the contract still stops the commit, no line about a saved copy', `${noneStopped.stderr} | ${noneStopped.detail}`);
  assert(noneDeaf.code === 2 && noneDeaf.receivedAt === undefined && noneDeaf.stderr.includes('output contract') && !noneDeaf.stderr.includes('saved copy'), 'AC-6: the same when the daemon does not even answer /health', `${noneDeaf.stderr} | ${noneDeaf.detail}`);
  const only = `kg-pr-gate: not gated: commit: the bead ${n.beadRef} cannot be read, so its Epic is not judged`;
  for (const [r, what] of [[none, ''], [deafNone, ', the same when the daemon does not even answer /health']] as const) {
    assert(r.code === 0 && checkLines(r).join('\n') === only, `AC-6: with the other files in order the commit goes through with the one line that the Epic is not judged${what}`, `${r.stderr} | ${r.detail}`);
  }
}

async function controls(n: GoodPacket): Promise<void> {
  console.error('control: /health never answered (the hook gives up on it after its own 2 s limit and never asks for the bead)');
  const h = await runHangCheck(n, 'health', { deaf: true });
  console.error(`  line: ${h.detail}`);
  assert(!h.pass && h.code === 0 && checkLines(h).length === 0 && h.healthAt !== undefined && h.receivedAt === undefined && h.waited < READ_LIMIT_MS + 1000, 'health control: the check fails: exit 0, /health received, /rpc never; the own wait stays under the limit', `${h.detail} | code ${h.code} | ${h.stderr.trim()}`);
  assert(h.detail.includes('work never') && h.detail.includes('exit 0 at'), 'health control: the failure line names work never and the exit', h.detail);
  // the base of every time in the line: ms after the test spawned the hook. The preload holds the hook back 3,000 ms before any KG code loads,
  // so /health cannot arrive before 3,000 ms; it cannot arrive after the run ended. A raw wall-clock or a hook-clock base is far outside this window.
  const healthMs = Number(/health (\d+)/.exec(h.detail)?.[1]);
  const ranMs = h.endedAt - h.spawnedAt;
  assert(h.healthAt !== undefined && Math.abs(healthMs - (h.healthAt - h.spawnedAt)) <= 1 && healthMs >= 3000 && healthMs <= ranMs, `health control: the times in the line are ms after the spawn (health ${healthMs} is at least 3,000, the preload delay, and at most the run's ${Math.round(ranMs)})`, h.detail);
  // the timeline uses the same zero point: its /health fetch starts before the stand-in sees the request, and every event lies between the spawn and the exit
  const exitMs = Number(/exit 0 at (\d+)/.exec(h.detail)?.[1]);
  const fetched = h.timeline.find(x => /^fetch start \/health/.test(`${x.kind} ${x.rest}`));
  const fetchMs = fetched ? fetched.at - h.spawnedAt : NaN;
  assert(fetchMs >= 3000 && fetchMs <= healthMs + 1 && h.timeline.every(e => e.at - h.spawnedAt >= 0 && e.at - h.spawnedAt <= exitMs + 1), `health control: the timeline shares the zero point (the /health fetch at ${Math.round(fetchMs)} is between 3,000 and the stand-in's ${healthMs}; every event is before the exit at ${exitMs})`, h.detail);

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

  console.error('control: the hook stopped for 6,500 ms after the work call (a machine that does not run it)');
  const l = await runHangCheck(n, 'late', { lateExitMs: 6500 });
  console.error(`  line: ${l.detail}`);
  const m = /work (\d+), exit 0 at (\d+)/.exec(l.detail);
  assert(l.pass && !!m && Number(m[2]) - Number(m[1]) >= 6500 && /stall \d{4}/.test(l.detail), 'late-exit control: the stop is no wait of the hook; the line shows the work call, the stall and the late exit', l.detail);
  assert(ownWait(1000, 7500, []) === 6500 && ownWait(1000, 7500, [{ at: 2000, kind: 'stall', rest: '3000' }, { at: 500, kind: 'stall', rest: '900' }]) === 3500, 'late-exit control: the same exit without a stall is a wait over the limit; a stall before the first question does not count');
}

/** Runs one group on its own copy of the packet; the groups run side by side. */
async function onCopy(group: (n: GoodPacket) => Promise<void>): Promise<void> {
  const n = await makeGoodPacketCopy({ prefix: 'kg-hang-' });
  try {
    // the setup of the old check: the gate is required here, the branch is pushed and checked out, a code file is staged
    writeFileSync(join(n.kgDir, 'installed.json'), JSON.stringify({ artifacts: { '.claude/skills/kg-work/SKILL.md': 'abc123abc123' } }));
    gitc(n.root, 'push', '-q', '-u', 'origin', n.branch);
    await group(n);
  } finally { n.cleanup(); }
}

async function main(): Promise<void> {
  await Promise.all([inOrder, contractEdited, noSavedCopy, controls].map(onCopy));
}

main().then(() => {
  console.error(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}, e => { console.error(e); process.exit(1); });
