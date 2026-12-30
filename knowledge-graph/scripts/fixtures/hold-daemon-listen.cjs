// Test only (reset-notes-and-starts-test, R-3): in a daemon process, the first to reach listen() waits there until the file
// <KG_TEST_HOLD_DIR>/release exists, so it holds the database lock while other daemons of the project start. Every daemon
// leaves <KG_TEST_HOLD_DIR>/exit-<pid> when it ends.
const fs = require('fs');
const path = require('path');
const http = require('http');
const dir = process.env.KG_TEST_HOLD_DIR;
if (dir && String(process.argv[1]).endsWith('daemon.js')) {
  process.on('exit', (code) => fs.writeFileSync(path.join(dir, `exit-${process.pid}`), String(code)));
  const listen = http.Server.prototype.listen;
  http.Server.prototype.listen = function (...args) {
    try { fs.writeFileSync(path.join(dir, 'held'), String(process.pid), { flag: 'wx' }); } catch { return listen.apply(this, args); }
    const timer = setInterval(() => {
      if (!fs.existsSync(path.join(dir, 'release'))) return;
      clearInterval(timer);
      listen.apply(this, args);
    }, 50);
    return this;
  };
}
