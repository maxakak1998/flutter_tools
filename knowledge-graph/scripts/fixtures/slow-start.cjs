'use strict';
/**
 * Test-only start delay (timed-tests-2 R-1). Loaded with NODE_OPTIONS="--require <this file>" by slow-machine.sh; never
 * under src/ or dist/. Acts only when KG_SLOW_START_MS, KG_SLOW_START_MATCH and KG_SLOW_START_MARKER are set. The first
 * Node process whose command line holds the match text and that removes the marker file waits the delay before any
 * other code loads, after writing its own command line to `<marker>.hit`; every other process finds no marker (or a
 * command line without the text) and goes on at once. The variables stay in place: the marker is the once-only state.
 */
const { unlinkSync, writeFileSync } = require('fs');

const ms = Number(process.env.KG_SLOW_START_MS) || 0;
const match = process.env.KG_SLOW_START_MATCH;
const marker = process.env.KG_SLOW_START_MARKER;
if (ms > 0 && match && marker) {
  const line = process.argv.join(' ');
  if (line.includes(match)) {
    let won = false;
    try { unlinkSync(marker); won = true; } catch { /* another process took it, or the command ended */ }
    if (won) {
      try { writeFileSync(`${marker}.hit`, line); } catch { /* the helper reports "no process matched" */ }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
    }
  }
}
