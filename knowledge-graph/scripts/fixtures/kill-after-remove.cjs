// Test only (checkpoint-loss-test, E-8): the process dies right after it removed the path KG_TEST_KILL_AFTER_REMOVE.
const fs = require('fs');
const real = fs.rmSync;
fs.rmSync = (path, ...rest) => {
  real(path, ...rest);
  if (String(path) === process.env.KG_TEST_KILL_AFTER_REMOVE) process.kill(process.pid, 'SIGKILL');
};
require('module').syncBuiltinESMExports();
