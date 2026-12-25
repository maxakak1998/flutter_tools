#!/usr/bin/env npx tsx
/**
 * hook-time EV-5: the test-only clock preload (scripts/fixtures/hook-clock.cjs) and the judge helper (hook-clock.ts).
 *   E-18: the parent's pid and clock, the delay once (a child Node process sees no variable), no variable = no effect,
 *         nothing of the preload under src/ or in dist/.
 *   E-22: each judgeClock failure line, with a 1000 ms kill time.
 *   R-5, R-6, E-5 (test-load): clockLine, the failure line of a timed hook run: a recorded timeline, an empty one, no clock.
 * Needs no daemon and no Ollama; `dist/` is only searched when it exists.
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs';
import { spawn, spawnSync } from 'child_process';
import { tmpdir } from 'os';
import { dirname, join, resolve } from 'path';
import { fileURLToPath } from 'url';
import { HOOK_KILL_MS, STANDIN_BUDGET_MS, clockLine, clockPath, judgeClock, judgeLimits, preloadEnv, readClock, readTimeline, standInEnv, timelineEnv } from './fixtures/hook-clock.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = mkdtempSync(join(tmpdir(), 'kg-hook-clock-'));
let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

/** Runs `node -e <code>` with `env`; kills it after `killMs`. */
function runNode(code: string, env: NodeJS.ProcessEnv, killMs: number): Promise<{ pid: number; killed: boolean; stdout: string }> {
  return new Promise(done => {
    const c = spawn(process.execPath, ['-e', code], { env, stdio: ['ignore', 'pipe', 'ignore'] });
    let stdout = '';
    let killed = false;
    c.stdout.on('data', x => { stdout += x; });
    const t = setTimeout(() => { killed = true; c.kill('SIGKILL'); }, killMs);
    c.on('close', () => { clearTimeout(t); done({ pid: c.pid!, killed, stdout }); });
  });
}

/**
 * R-8, R-9: the stand-in clock (hook-clock.cjs, second mode): state a (a shift: the time spent before the lookup and `move N`),
 * state b (`freeze N`: frozen N ms before the deadline), state c (the hook's own process leaves the freeze when it starts its next
 * child process, whatever that child does first). Each case is a Node child that prints what it saw.
 */
async function standIn(): Promise<void> {
  console.error('R-8, R-9: the stand-in clock');
  const file = (n: string): string => { const f = join(TMP, `standin-${n}.txt`); writeFileSync(f, ''); return f; };
  const see = async (n: string, spent: number, code: string): Promise<Record<string, number | string | boolean>> => {
    const f = file(n);
    const r = await runNode(`const F=${JSON.stringify(f)};const {spawnSync}=require('child_process');const sh=c=>spawnSync('sh',['-c',c],{timeout:20000});const D=Math.floor(performance.timeOrigin)+${STANDIN_BUDGET_MS};const o={};${code};console.log(JSON.stringify(o))`, standInEnv(f, spent, { ...process.env, NODE_OPTIONS: '' }), HOOK_KILL_MS);
    try { return JSON.parse(r.stdout.trim().split('\n').pop() ?? '{}'); } catch { return { raw: r.stdout, killed: r.killed }; }
  };

  // state a: starts `spent` ahead (Date.now and performance.now agree), and `move N` adds N after the child returns
  const a = await see('a', 5000, `const t0=Date.now();o.ahead=t0-performance.timeOrigin;o.perf=performance.now();Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,60);o.stood=Date.now()-t0;sh('echo "move 7000" >> '+F);o.moved=Date.now()-t0;o.vars=[process.env.KG_TEST_STANDIN_CLOCK,process.env.KG_TEST_STANDIN_SPENT_MS].every(v=>v===undefined)`);
  assert(Number(a.ahead) >= 5000 && Number(a.ahead) < 8000, 'state a: Date.now starts the time spent before the lookup ahead of the process start', JSON.stringify(a));
  assert(Math.abs(Number(a.perf) - Number(a.ahead)) < 500, 'state a: performance.now agrees with Date.now', JSON.stringify(a));
  assert(a.stood === 0, 'state a: the clock stands still while real time passes', JSON.stringify(a));
  assert(Number(a.moved) >= 7000 && Number(a.moved) < 10_000 && a.vars === true, 'state a: `move 7000` written by the child moves the clock forward by that much when it returns; the variables are gone from process.env', JSON.stringify(a));

  // state b: frozen N ms before the deadline, whatever real time passes
  const b = await see('b', 0, `sh('echo "freeze 100" >> '+F);o.d1=Date.now()-D;Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,60);o.d2=Date.now()-D;o.perf=performance.now()-${STANDIN_BUDGET_MS}`);
  assert(Math.abs(Number(b.d1) + 100) < 0.001 && b.d1 === b.d2, 'state b: after `freeze 100` the clock stands 100 ms before the deadline and does not move while real time passes', JSON.stringify(b));
  assert(Math.abs(Number(b.perf) + 100) < 0.001, 'state b: performance.now stands still too', JSON.stringify(b));

  // state c: the hook's own process leaves the freeze when it starts its next child; the limit it computed before is N ms, and the cut
  // call ends with the deadline passed. The child sleeps first and never writes a line: the end of the freeze does not wait for it.
  const c = await see('c', 0, `sh('echo "freeze 100" >> '+F);const lim=D-Date.now();const t=Date.now();const r=spawnSync('sh',['-c','exec sleep 5'],{timeout:lim});o.lim=lim;o.cut=r.error&&r.error.code;o.after=Date.now()-D`);
  assert(Math.abs(Number(c.lim) - 100) < 0.001 && c.cut === 'ETIMEDOUT', 'state c: the next call gets the 100 ms the freeze left and is cut at that limit', JSON.stringify(c));
  assert(Number(c.after) >= 0 && Number(c.after) < 5000, 'state c: the clock runs again from the deadline, so the budget is gone when the cut call returns', JSON.stringify(c));
  const c2 = await see('c2', 0, `sh('echo "freeze 100" >> '+F);sh('sleep 0.3; echo "move 99999" >> '+F);o.after=Date.now()-D`);
  assert(Number(c2.after) >= 99_999 && Number(c2.after) < 105_000, 'state c: the next child sleeps first and writes `move 99999` while the clock runs again from the deadline: a plain move on top of it', JSON.stringify(c2));

  // a line written before the hook started counts: frozen from the first read, left at the first child
  const fpre = join(TMP, 'standin-pre.txt');
  writeFileSync(fpre, 'freeze 100\n');
  const pre = await runNode(`const {spawnSync}=require('child_process');const D=Math.floor(performance.timeOrigin)+${STANDIN_BUDGET_MS};const o={start:Date.now()-D};spawnSync('true');o.after=Date.now()-D;console.log(JSON.stringify(o))`, standInEnv(fpre, 0, { ...process.env, NODE_OPTIONS: '' }), HOOK_KILL_MS);
  const preSeen = JSON.parse(pre.stdout.trim().split('\n').pop() ?? '{}') as { start: number; after: number };
  assert(Math.abs(preSeen.start + 100) < 0.001 && preSeen.after >= 0 && preSeen.after < 5000, 'a `freeze 100` written before the start freezes the clock from the first read and ends at the first child process', JSON.stringify(preSeen));

  // no variable, no effect
  const none = await new Promise<string>(done => { const ch = spawn(process.execPath, ['-e', 'console.log(String(Math.abs(Date.now()-performance.timeOrigin-performance.now())<50))'], { env: { ...process.env, NODE_OPTIONS: `--require "${join(ROOT, 'scripts', 'fixtures', 'hook-clock.cjs')}"` }, stdio: ['ignore', 'pipe', 'ignore'] }); let o = ''; ch.stdout.on('data', x => { o += x; }); ch.on('close', () => done(o.trim())); });
  assert(none === 'true', 'with no stand-in variable the clock is the real one');
}

/**
 * R-4, R-9, E-1, E-2, E-4: the timeline mode (hook-clock.cjs, third mode), switched on by KG_TEST_HOOK_TIMELINE. A Node child does one
 * spawnSync, one fetch that works, one fetch to a refused port, a 1,500 ms timer and an 800 ms block of the event loop; its timeline must
 * hold each event. A grandchild Node process writes no line, and a SIGKILLed child keeps the lines it wrote before the kill.
 */
async function timeline(): Promise<void> {
  console.error('R-4, R-9: the timeline');
  const base = { ...process.env, NODE_OPTIONS: '' };
  const f = join(TMP, 'timeline.log');
  writeFileSync(f, '');
  const code = `const cp=require('child_process');cp.spawnSync('true');
    cp.spawnSync(process.execPath,['-e',"require('child_process').spawnSync('echo',['grand'+'child'])"]);
    const srv=require('http').createServer((q,s)=>s.end('ok')).listen(0,'127.0.0.1',async()=>{
      await fetch('http://127.0.0.1:'+srv.address().port+'/okpath').then(r=>r.text());
      await fetch('http://127.0.0.1:1/refusedpath').catch(()=>{});
      srv.close();
      await new Promise(r=>setTimeout(r,1500));
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,800);
      await new Promise(r=>setTimeout(r,300));
      console.log(JSON.stringify({vars:process.env.KG_TEST_HOOK_TIMELINE===undefined}));
    })`;
  const r = await runNode(code, timelineEnv(f, base), HOOK_KILL_MS);
  const ev = readTimeline(f);
  const text = ev.map(e => `${e.kind} ${e.rest}`);
  const find = (re: RegExp): number => text.findIndex(t => re.test(t));
  const detail = text.join(' | ');
  assert(!r.killed && r.stdout.includes('"vars":true'), 'timeline: the child ends by itself and finds no KG_TEST_HOOK_TIMELINE variable', r.stdout);
  assert(find(/^spawn start true\b/) >= 0 && find(/^spawn end true\b/) > find(/^spawn start true\b/), 'timeline: spawnSync gives a spawn line with a start and an end', detail);
  assert(find(/^fetch start \/okpath/) >= 0 && find(/^fetch end \/okpath/) > find(/^fetch start \/okpath/), 'timeline: a fetch that works gives a start and an end line', detail);
  assert(find(/^fetch start \/refusedpath/) >= 0 && find(/^fetch error \/refusedpath/) > find(/^fetch start \/refusedpath/), 'timeline: a fetch to a refused port gives a start and an error line', detail);
  assert(find(/^timer set 1500\b/) >= 0 && find(/^timer fired 1500\b/) > find(/^timer set 1500\b/), 'timeline: a 1,500 ms timer gives a set and a fired line', detail);
  const stalls = ev.filter(e => e.kind === 'stall');
  assert(stalls.length === 1 && Number(stalls[0].rest) >= 500, 'timeline: an 800 ms block gives one stall line of at least 500 ms', detail);
  assert(!text.some(t => t.includes('grandchild')), 'timeline: a grandchild Node process writes no line', detail);
  assert(ev.length > 0 && ev.every((e, i) => i === 0 || e.at >= ev[i - 1].at - 1000) && ev.every(e => Math.abs(e.at - Date.now()) < 120_000), 'timeline: times are wall clock', detail);

  // E-1: SIGKILL right after the first events
  const fk = join(TMP, 'timeline-kill.log');
  writeFileSync(fk, '');
  const killed = await new Promise<boolean>(done => {
    const c = spawn(process.execPath, ['-e', "require('child_process').spawnSync('true');console.log('ready');setInterval(()=>{},1000)"], { env: timelineEnv(fk, base), stdio: ['ignore', 'pipe', 'ignore'] });
    c.stdout.on('data', () => c.kill('SIGKILL'));
    c.on('close', (_c, sig) => done(sig === 'SIGKILL'));
  });
  const kev = readTimeline(fk).map(e => `${e.kind} ${e.rest}`);
  assert(killed && kev.some(t => /^spawn start true\b/.test(t)) && kev.some(t => /^spawn end true\b/.test(t)), 'timeline: a SIGKILLed child keeps the lines written before the kill', kev.join(' | '));
}

/** R-5, R-6, E-5: `clockLine` says where the time went: the hook clock, the start delay, the start-up before the first event and every event as ms after the spawn. */
function clockLines(): void {
  console.error('R-5, R-6, E-5: clockLine');
  const t0 = 1_000_000;
  const ev = [{ at: t0 + 700, kind: 'spawn', rest: 'start git symbolic-ref | x' }, { at: t0 + 1900, kind: 'spawn', rest: 'end git symbolic-ref' }];
  assert(clockLine({ spawnedAt: t0, clockMs: 3100, delayMs: 300, timeline: ev }) === 'hook clock 3100 | start delay 300 | start-up 400 | timeline: 700 spawn start git symbolic-ref / x; 1900 spawn end git symbolic-ref',
    'a recorded timeline: clock, delay, start-up (first event minus spawn minus delay) and the events in ms after the spawn (a `|` inside an event becomes `/`)', clockLine({ spawnedAt: t0, clockMs: 3100, delayMs: 300, timeline: ev }));
  assert(clockLine({ spawnedAt: t0, clockMs: 3100, delayMs: 0, timeline: [] }) === 'hook clock 3100 | start delay 0 | start-up unknown | timeline: none', 'an empty timeline: `start-up unknown | timeline: none`');
  assert(clockLine({ spawnedAt: t0, delayMs: 0, timeline: [] }) === 'hook clock none | start delay 0 | start-up unknown | timeline: none', 'no clock: `hook clock none`');
  assert(clockLine({ spawnedAt: t0, clockMs: Infinity, delayMs: 0, timeline: [] }).startsWith('hook clock none |'), 'a clock that is not finite (no clock file) reads `hook clock none`');
  assert(clockLine({ spawnedAt: t0, clockMs: 9999, delayMs: 0, timeline: ev }).startsWith('hook clock 9999 |'), 'a 9,999 ms clock reads `hook clock 9999`');
}

/** R-3, E-2: the limits of a stand-in run: the events a child writes, and one failure line of `judgeLimits` per fault. */
async function limits(): Promise<void> {
  console.error('R-3, E-2: the limit and freeze events, judgeLimits');
  const f = join(TMP, 'limits.log');
  const clock = join(TMP, 'limits-clock.txt');
  writeFileSync(f, '');
  writeFileSync(clock, '');
  const code = `const cp=require('child_process');
    cp.spawnSync('sh',['-c','echo "freeze 700" >> ${clock}'],{timeout:4000});
    AbortSignal.timeout(Math.floor(performance.timeOrigin)+${STANDIN_BUDGET_MS}-Date.now());
    console.log(String(Number.isInteger(Date.now())))`;
  const r = await runNode(code, standInEnv(clock, 600, timelineEnv(f, { ...process.env, NODE_OPTIONS: '' })), HOOK_KILL_MS);
  const seen = readTimeline(f).map(e => `${e.kind} ${e.rest}`).filter(t => /^(limit|freeze) /.test(t));
  assert(seen.join('|') === 'limit 4000 spawn|freeze 700|limit 700 fetch', 'timeline: the spawnSync timeout, the freeze and the AbortSignal.timeout are logged', seen.join('|'));
  assert(r.stdout.trim() === 'true', 'the stand-in Date.now returns whole milliseconds, frozen too', r.stdout);

  // a budget counted from the lookup's start, not the hook's: the 600 ms already spent come on top of N, and judgeLimits fails it
  const late = join(TMP, 'limits-late.log');
  writeFileSync(late, '');
  writeFileSync(clock, '');
  await runNode(`const cp=require('child_process');const D=Date.now()+${STANDIN_BUDGET_MS};
    cp.spawnSync('sh',['-c','echo "freeze 700" >> ${clock}'],{timeout:D-Date.now()});
    AbortSignal.timeout(D-Date.now());fetch('http://127.0.0.1:1/x').catch(()=>{})`, standInEnv(clock, 600, timelineEnv(late, { ...process.env, NODE_OPTIONS: '' })), HOOK_KILL_MS);
  const lateLine = judgeLimits(readTimeline(late), 700);
  const over = Number(/has a limit of (\d+) ms/.exec(lateLine ?? '')?.[1]);
  assert(over >= 1300 && over <= 1301, 'a budget counted from the lookup\'s start: a limit of N plus the 600 ms already spent, a failure line', String(lateLine));

  const t = (...lines: string[]) => lines.map(l => { const [kind, ...rest] = l.split(' '); return { at: 0, kind, rest: rest.join(' ') }; });
  const before = ['spawn start git rev-parse', 'limit 3599400 spawn', 'spawn end git rev-parse', 'spawn start git for-each-ref', 'limit 3599399 spawn', 'spawn end git for-each-ref'];
  const health = ['limit 1000 fetch', 'fetch start /health', 'fetch end /health'];
  const cutFetch = ['limit 999 fetch', 'fetch start /rpc', 'fetch error /rpc TimeoutError'];
  const good = judgeLimits(t(...before, 'freeze 1000', ...health, ...cutFetch), 1000);
  assert(good === null, 'judgeLimits: git calls with about one hour before the freeze, fetches with N after it: null', String(good));
  const gitCut = judgeLimits(t('freeze 500', 'spawn start git rev-parse', 'limit 500 spawn', 'spawn end git rev-parse'), 500);
  assert(gitCut === null, 'judgeLimits: a git call cut at N: null', String(gitCut));
  const faults: [string, string[], RegExp][] = [
    ['a limit above N after the freeze', [...before, 'freeze 1000', 'limit 2000 fetch', 'fetch start /health'], /fetch `\/health` has a limit of 2000 ms, not 999 to 1000/],
    ['a fetch with no limit', [...before, 'freeze 1000', ...health, 'fetch start /rpc'], /fetch `\/rpc` has no limit of its own/],
    ['a git call with no limit', ['freeze 500', 'spawn start git rev-parse', 'spawn end git rev-parse'], /git call `git rev-parse` has no limit of its own/],
    ['a git call after the cut fetch', [...before, 'freeze 1000', ...cutFetch, 'spawn start git log', 'limit 1000 spawn'], /git call `git log` starts after the cut one/],
    ['a fetch after the cut git call', ['freeze 500', 'spawn start git rev-parse', 'limit 500 spawn', 'limit 500 fetch', 'fetch start /health'], /fetch `\/health` starts after the cut one/],
    ['no freeze event', [...before, ...health], /^no freeze event/],
  ];
  for (const [name, lines, want] of faults) {
    const got = judgeLimits(t(...lines), name === 'a git call with no limit' || name.startsWith('a fetch after') ? 500 : 1000);
    assert(want.test(got ?? ''), `judgeLimits: ${name}: a failure line`, String(got));
  }
}

async function main(): Promise<void> {
  console.error('E-18: the preload');
  const f1 = clockPath(TMP, 'parent');
  const parentCode = `const r=require('child_process').spawnSync(process.execPath,['-e','console.log(JSON.stringify({seen:process.env.KG_TEST_HOOK_CLOCK===undefined&&process.env.KG_TEST_HOOK_DELAY_MS===undefined}))'],{encoding:'utf8'});process.stdout.write(r.stdout)`;
  const p = await runNode(parentCode, preloadEnv(f1, 300), HOOK_KILL_MS);
  const c1 = readClock(f1);
  assert(!!c1 && c1.pid === p.pid, 'the clock file holds the parent pid', JSON.stringify(c1));
  assert(!!c1 && c1.clockMs >= 300, 'clockMs includes the 300 ms start delay', String(c1?.clockMs));
  assert(!!c1 && c1.exitAt > c1.clockMs, 'exitAt is performance.timeOrigin + clockMs');
  assert(p.stdout.includes('"seen":true'), 'a child Node process finds no preload variable');
  assert(judgeClock({ killed: false, clockFile: f1, pid: p.pid }) === null, 'judgeClock accepts the good run');

  const f2 = clockPath(TMP, 'novar');
  const env2 = preloadEnv(f2, 60_000);
  delete env2.KG_TEST_HOOK_CLOCK; // the delay variable alone must do nothing
  const n = await runNode('0', env2, 5000);
  assert(!n.killed && !existsSync(f2), 'with no KG_TEST_HOOK_CLOCK the preload adds no delay and writes nothing');

  const hit = spawnSync('grep', ['-rn', 'hook-clock', join(ROOT, 'src')], { encoding: 'utf-8' });
  assert(hit.status === 1 && hit.stdout === '', 'grep -rn hook-clock src/ finds nothing', hit.stdout);
  const distHas = (d: string): boolean => readdirSync(d).some(e => { const p2 = join(d, e); return e.includes('hook-clock') || (statSync(p2).isDirectory() && distHas(p2)); });
  assert(!existsSync(join(ROOT, 'dist')) || !distHas(join(ROOT, 'dist')), 'dist/ holds no hook-clock file');

  console.error('E-22: judgeClock lines with a 1000 ms kill');
  const f3 = clockPath(TMP, 'hang');
  const h = await runNode('setInterval(()=>{},1000)', preloadEnv(f3, 0), 1000);
  assert(h.killed && judgeClock({ killed: h.killed, clockFile: f3, pid: h.pid, killMs: 1000 }) === 'killed after 1000 ms', 'a hung child is killed and judged "killed after 1000 ms"');
  assert(!existsSync(f3) && judgeClock({ killed: false, clockFile: f3, pid: h.pid }) === 'no clock file', 'a killed child leaves no clock file: "no clock file"');
  const other = judgeClock({ killed: false, clockFile: f1, pid: p.pid + 1 });
  assert(other === `clock written by pid ${p.pid}, not the hook's ${p.pid + 1}`, 'another pid gives its line', String(other));
  const bad = join(TMP, 'bad.json');
  writeFileSync(bad, JSON.stringify({ pid: p.pid, clockMs: 5 }));
  assert(judgeClock({ killed: false, clockFile: bad, pid: p.pid }) === 'clock file without a numeric clockMs or exitAt', 'a clock without exitAt gives its line');
  assert(judgeClock({ killed: false, clockFile: f1, pid: p.pid, receivedAt: undefined }) === 'the daemon never received the call', 'U5c with no receivedAt: "the daemon never received the call"');
  assert(judgeClock({ killed: false, clockFile: f1, pid: p.pid, receivedAt: 1 }) === null, 'U5c with a receivedAt and a good clock: null');
  await standIn();
  await timeline();
  clockLines();
  await limits();
  assert(HOOK_KILL_MS === 20_000 && readFileSync(f1, 'utf-8').length > 0, 'HOOK_KILL_MS is 20000');
}

main().then(() => {
  rmSync(TMP, { recursive: true, force: true });
  console.error(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}, e => { console.error(e); process.exit(1); });
