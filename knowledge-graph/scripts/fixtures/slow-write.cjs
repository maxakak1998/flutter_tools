'use strict';
/**
 * Test-only slow write (knowle-9599g1l), loaded with NODE_OPTIONS="--require <this file>"; never under src/ or dist/. A
 * `fs.writeFileSync` of a file directly in KG_TEST_SLOW_WRITE_DIR creates the file empty, waits 400 ms, then writes the text:
 * the window a plain write leaves between the two, held open long enough for a reader to meet it every time.
 */
const fs = require('fs');
const { syncBuiltinESMExports } = require('module');
const { dirname } = require('path');

const dir = process.env.KG_TEST_SLOW_WRITE_DIR;
const write = fs.writeFileSync;
fs.writeFileSync = function (file, ...rest) {
  if (dir && typeof file === 'string' && dirname(file) === dir) {
    write(file, '');
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 400);
  }
  return write.call(this, file, ...rest);
};
syncBuiltinESMExports();
