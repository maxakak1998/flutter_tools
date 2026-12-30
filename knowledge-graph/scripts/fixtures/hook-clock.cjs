'use strict';
/**
 * Test-only clock preload (hook-time R-7). Loaded with NODE_OPTIONS="--require <this file>"; never under src/ or dist/.
 * Acts only when KG_TEST_HOOK_CLOCK (the output file) is set. It reads that and KG_TEST_HOOK_DELAY_MS, deletes both from
 * process.env (so a child Node process finds no variable and does nothing), blocks for the delay before any KG code loads
 * (the delay falls between hook start and the lookup), and on the `exit` event writes {pid, clockMs, exitAt} with one
 * performance.now() read: clockMs = the hook clock (ms since process start), exitAt = performance.timeOrigin + clockMs.
 * A process killed by a signal fires no `exit` event, so it leaves no file.
 *
 * Second mode, the stand-in clock (hook-speed R-8, R-9): acts only when KG_TEST_STANDIN_CLOCK (a clock file) is set. The hook's
 * `Date.now` and `performance.now` then read a stand-in, so a test decides every time cut by what it says, not by the machine's
 * speed. Three states:
 *   a  it stands still KG_TEST_STANDIN_SPENT_MS (the time "already spent before the lookup") after the hook's start, rounded up to a
 *      whole ms, and only a line `move N` in the clock file adds N ms. It does not follow the real clock: the hook reads the time
 *      spent and then the time of day to set its deadline, and a millisecond between the two reads would move that deadline;
 *   b  frozen at `deadline - N` after a line `freeze N` (the deadline is the hook's start, performance.timeOrigin, plus its budget
 *      KG_PUSH_BUDGET_MS): the call the hook starts next gets exactly N ms of real time (the hook computes its limit before it
 *      starts the call);
 *   c  running again with real time from the deadline: the hook's own process leaves state b when it starts its next child
 *      process (this file wraps `spawnSync`), never on a signal from the child, so the cut call ends with the budget gone.
 * A stand-in git appends its lines to the clock file while it runs; the lines are applied when the hook's `spawnSync` returns.
 * `Date.now` returns whole milliseconds, as the real one does (`AbortSignal.timeout` refuses a fraction).
 *
 * Third mode, the timeline (load-flakes R-4): acts only when KG_TEST_HOOK_TIMELINE (a log file) is set, deletes it from process.env
 * (a child Node process writes no timeline) and appends one line per event, at once (a process killed by a signal keeps every line it
 * wrote): `<wall clock ms> <kind> <rest>`, the wall clock being performance.timeOrigin + performance.now() read before the stand-in
 * clock can replace it. Events: `spawn start|end <first three words>` (spawnSync, execFileSync, spawn: an async child ends on its
 * `close`), `fetch start|end|error <path>`, `timer set|fired <ms>` (setTimeout of 1000 ms or more), and `stall <ms>` (the event loop
 * did not run for more than 500 ms; logged when it runs again, its own unref'd 100 ms interval), and the time limits a hook gives its
 * calls: `limit <ms> spawn` (the `timeout` option of `spawnSync`), `limit <ms> fetch` (`AbortSignal.timeout`), and, with the
 * stand-in clock, `freeze <N>` when that clock stops.
 *
 * Every other file of the test tree never sees these variables (they are deleted from process.env, so a child finds none).
 */
const { performance } = require('perf_hooks');
const { writeFileSync } = require('fs');

const out = process.env.KG_TEST_HOOK_CLOCK;
if (out) {
  const delay = Number(process.env.KG_TEST_HOOK_DELAY_MS) || 0;
  delete process.env.KG_TEST_HOOK_CLOCK;
  delete process.env.KG_TEST_HOOK_DELAY_MS;
  if (delay > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delay);
  process.on('exit', () => {
    const clockMs = performance.now();
    try { writeFileSync(out, JSON.stringify({ pid: process.pid, clockMs, exitAt: performance.timeOrigin + clockMs })); } catch { /* the judge reports a missing file */ }
  });
}

const realPerfNow = performance.now.bind(performance); // the timeline's wall clock must not follow the stand-in below
const timeline = process.env.KG_TEST_HOOK_TIMELINE;
let logEvent = () => {}; // the timeline's writer, for the stand-in clock below
if (timeline) {
  const cp = require('child_process');
  const { appendFileSync } = require('fs');
  const { basename } = require('path');
  const { syncBuiltinESMExports } = require('module');
  delete process.env.KG_TEST_HOOK_TIMELINE;
  const wall = () => performance.timeOrigin + realPerfNow();
  const log = (kind, rest, at) => {
    try { appendFileSync(timeline, `${at === undefined ? wall() : at} ${kind} ${rest}\n`); } catch { /* a timeline that cannot be written must not break the hook */ }
  };
  logEvent = log;
  const short = (w) => (w.length > 40 ? `...${w.slice(-30)}` : w); // a long path keeps its tail
  const words = (file, args) => [basename(String(file)), ...(Array.isArray(args) ? args.map(String) : [])].slice(0, 3).map(short).join(' ').replace(/\s+/g, ' ');
  const sync = (name) => {
    const orig = cp[name];
    cp[name] = function timelineSync(file, ...rest) {
      const w = words(file, rest[0]);
      log('spawn', `start ${w}`);
      const options = Array.isArray(rest[0]) ? rest[1] : rest[0];
      if (name === 'spawnSync' && options && options.timeout !== undefined) log('limit', `${options.timeout} spawn`);
      try { return orig.call(this, file, ...rest); } finally { log('spawn', `end ${w}`); }
    };
  };
  sync('spawnSync');
  sync('execFileSync');
  const origSpawn = cp.spawn;
  cp.spawn = function timelineSpawn(file, ...rest) {
    const w = words(file, rest[0]);
    log('spawn', `start ${w}`);
    const child = origSpawn.call(this, file, ...rest);
    child.once('close', () => log('spawn', `end ${w}`));
    return child;
  };
  if (typeof globalThis.fetch === 'function') {
    const origFetch = globalThis.fetch;
    globalThis.fetch = function timelineFetch(input, ...rest) {
      let path = '?';
      try { path = new URL(typeof input === 'string' || input instanceof URL ? input : input.url).pathname; } catch { /* keep ? */ }
      log('fetch', `start ${path}`);
      return origFetch.call(this, input, ...rest).then(
        (r) => { log('fetch', `end ${path}`); return r; },
        (e) => { log('fetch', `error ${path} ${(e && e.cause && e.cause.code) || (e && e.name) || 'error'}`); throw e; });
    };
  }
  const origSignalTimeout = AbortSignal.timeout;
  AbortSignal.timeout = function timelineSignalTimeout(ms) {
    log('limit', `${ms} fetch`);
    return origSignalTimeout.call(AbortSignal, ms);
  };
  const origTimeout = globalThis.setTimeout;
  const wrappedTimeout = function timelineSetTimeout(fn, ms, ...rest) {
    if (typeof fn !== 'function' || !(Number(ms) >= 1000)) return origTimeout.call(this, fn, ms, ...rest);
    log('timer', `set ${ms}`);
    return origTimeout.call(this, function timelineFired(...a) { log('timer', `fired ${ms}`); return fn.apply(this, a); }, ms, ...rest);
  };
  Object.defineProperties(wrappedTimeout, Object.getOwnPropertyDescriptors(origTimeout)); // keeps util.promisify.custom
  Object.defineProperty(wrappedTimeout, 'name', { value: 'setTimeout' });
  globalThis.setTimeout = wrappedTimeout;
  let last = realPerfNow();
  const tick = () => {
    const now = realPerfNow();
    const lost = now - last - 100;
    if (lost > 500) log('stall', String(Math.round(lost)), performance.timeOrigin + last + 100);
    last = now;
  };
  setInterval(tick, 100).unref();
  process.on('exit', tick); // a process that ends in the first callback after a stall never comes back to the interval
  syncBuiltinESMExports();
}

const standin = process.env.KG_TEST_STANDIN_CLOCK;
if (standin) {
  const cp = require('child_process');
  const { readFileSync } = require('fs');
  const { syncBuiltinESMExports } = require('module');
  const spent = Number(process.env.KG_TEST_STANDIN_SPENT_MS) || 0;
  const budget = Number(process.env.KG_PUSH_BUDGET_MS) || 0;
  delete process.env.KG_TEST_STANDIN_CLOCK;
  delete process.env.KG_TEST_STANDIN_SPENT_MS;
  const realNow = Date.now.bind(Date);
  const realPerf = performance.now.bind(performance);
  const origin = performance.timeOrigin;
  const deadline = origin + budget;
  let shift = spent;
  let frozenAt = null; // epoch ms while frozen (state b)
  let running = false; // state c: the real clock plus the shift
  let offset = 0;
  const now = () => (frozenAt !== null ? frozenAt : (running ? realNow() : Math.ceil(origin)) + shift);
  Date.now = () => Math.floor(now());
  performance.now = () => now() - origin;
  const applyLines = () => {
    let text = '';
    try { text = readFileSync(standin, 'utf-8'); } catch { return; }
    const fresh = text.slice(offset);
    offset = text.length;
    for (const line of fresh.split('\n')) {
      const m = /^(move|freeze) (-?\d+)$/.exec(line.trim());
      if (!m) continue;
      if (m[1] === 'move' && frozenAt === null) shift += Number(m[2]);
      if (m[1] === 'freeze') { frozenAt = deadline - Number(m[2]); logEvent('freeze', m[2]); }
    }
  };
  applyLines(); // a line written before the hook started counts (a test that needs the freeze before the first git program)
  const realSpawnSync = cp.spawnSync;
  cp.spawnSync = function standinSpawnSync(...args) {
    if (frozenAt !== null) { shift = deadline - realNow(); frozenAt = null; running = true; } // state c: running again from the deadline
    const r = realSpawnSync.apply(this, args);
    applyLines();
    return r;
  };
  syncBuiltinESMExports();
}
