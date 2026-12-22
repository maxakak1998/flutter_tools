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
 *   a  the real clock plus a shift: it starts at KG_TEST_STANDIN_SPENT_MS (the time "already spent before the lookup"), and a
 *      line `move N` in the clock file adds N ms;
 *   b  frozen at `deadline - N` after a line `freeze N` (the deadline is the hook's start, performance.timeOrigin, plus its budget
 *      KG_PUSH_BUDGET_MS): the call the hook starts next gets exactly N ms of real time (the hook computes its limit before it
 *      starts the call);
 *   c  running again with real time from the deadline: the hook's own process leaves state b when it starts its next child
 *      process (this file wraps `spawnSync`), never on a signal from the child, so the cut call ends with the budget gone.
 * A stand-in git appends its lines to the clock file while it runs; the lines are applied when the hook's `spawnSync` returns.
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
  let offset = 0;
  const now = () => (frozenAt === null ? realNow() + shift : frozenAt);
  Date.now = now;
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
      if (m[1] === 'freeze') frozenAt = deadline - Number(m[2]);
    }
  };
  applyLines(); // a line written before the hook started counts (a test that needs the freeze before the first git program)
  const realSpawnSync = cp.spawnSync;
  cp.spawnSync = function standinSpawnSync(...args) {
    if (frozenAt !== null) { shift = deadline - realNow(); frozenAt = null; } // state c: running again from the deadline
    const r = realSpawnSync.apply(this, args);
    applyLines();
    return r;
  };
  syncBuiltinESMExports();
}
