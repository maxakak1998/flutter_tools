'use strict';
/**
 * Test-only slow write (knowle-9599g1l), loaded with NODE_OPTIONS="--require <this file>"; never under src/ or dist/. A
 * `fs.writeFileSync` of a file directly in KG_TEST_SLOW_WRITE_DIR creates the file empty, waits 400 ms, then writes the text:
 * the window a plain write leaves between the two, held open long enough for a reader to meet it every time. A `fs.unlinkSync` of a file
 * directly in that folder waits 400 ms after the file is gone (knowle-jnl3vog), so a reader meets the state between two removals.
 */
const fs = require('fs');
const { syncBuiltinESMExports } = require('module');
const { dirname } = require('path');

const dir = process.env.KG_TEST_SLOW_WRITE_DIR;
const write = fs.writeFileSync;
const unlink = fs.unlinkSync;
const pause = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 400);
const within = (file) => dir && typeof file === 'string' && dirname(file) === dir;
fs.writeFileSync = function (file, ...rest) {
  if (within(file)) {
    write(file, '');
    pause();
  }
  return write.call(this, file, ...rest);
};
fs.unlinkSync = function (file) {
  unlink.call(this, file);
  if (within(file)) pause();
};
syncBuiltinESMExports();
