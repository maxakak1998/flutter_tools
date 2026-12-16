'use strict';
/**
 * Test-only clock preload (hook-time R-7). Loaded with NODE_OPTIONS="--require <this file>"; never under src/ or dist/.
 * Acts only when KG_TEST_HOOK_CLOCK (the output file) is set. It reads that and KG_TEST_HOOK_DELAY_MS, deletes both from
 * process.env (so a child Node process finds no variable and does nothing), blocks for the delay before any KG code loads
 * (the delay falls between hook start and the lookup), and on the `exit` event writes {pid, clockMs, exitAt} with one
 * performance.now() read: clockMs = the hook clock (ms since process start), exitAt = performance.timeOrigin + clockMs.
 * A process killed by a signal fires no `exit` event, so it leaves no file.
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
