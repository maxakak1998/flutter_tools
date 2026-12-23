#!/usr/bin/env npx tsx
/**
 * Epic knowle-lfi0bfa, R-8: the daemon-call wrapper of goal-test part C (scripts/fixtures/daemon-call-diag.ts). A failed call prints one line
 * (method, error chain, time since the previous call, time since the daemon started, the daemon pid and whether it runs, the log tail) and
 * rethrows. The controls drive `makeDaemonCaller()` against a stand-in server that answers with a TCP reset (a reproduction of
 * `read ECONNRESET`) and a pid that never runs. Needs `npm run build` (the call goes through dist/client.js); no daemon, no Ollama.
 */
import { createServer } from 'http';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { makeDaemonCaller } from './fixtures/daemon-call-diag.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

async function main(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'kg-diag-'));
  const srv = createServer((req, res) => { req.resume(); req.socket.resetAndDestroy(); void res; }); // a TCP reset for every call
  await new Promise<void>(ok => srv.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  const pidFile = join(dir, 'daemon.pid');
  const logFile = join(dir, 'daemon.log');
  writeFileSync(logFile, Array.from({ length: 30 }, (_, i) => `log line ${i + 1}`).join('\n') + '\n');
  try {
    console.error('R-8: a failed call prints one line and rethrows');
    writeFileSync(pidFile, '99999999\n'); // above the macOS and Linux pid limits: never runs
    const lines: string[] = [];
    const call = makeDaemonCaller({ url, pidFile, logFile, print: l => lines.push(l) });
    let err: unknown;
    try { await call('state_set_context', { a: 1 }); } catch (e) { err = e; }
    assert(err instanceof Error, 'the call rethrows the error', String(err));
    assert(lines.length === 1 && lines[0].includes('ECONNRESET') && lines[0].includes('state_set_context'), 'one line names the method and ECONNRESET', lines.join('\n'));
    assert(lines[0]?.includes('first call') && /pid 99999999 not running/.test(lines[0] ?? ''), 'the first call reads "first call"; the pid reads "not running"', lines[0]);
    assert((lines[0] ?? '').includes('log line 30') && (lines[0] ?? '').includes('log line 11') && !/log line 10(?!\d)/.test(lines[0] ?? ''), 'the log tail is the last 20 lines', lines[0]);

    let err2: unknown;
    try { await call('state_set_context', { a: 2 }); } catch (e) { err2 = e; }
    assert(err2 instanceof Error && /\d+ ms after the previous call/.test(lines[1] ?? ''), 'a later call reads the time since the previous call', lines[1]);
    assert(/daemon started \d+ ms ago \(pid file time\)/.test(lines[1] ?? ''), 'the line gives the time since the daemon started and names its source: `(pid file time)`', lines[1]);

    writeFileSync(pidFile, `${process.pid}\n`); // the test's own pid runs
    try { await call('state_set_context', {}); } catch { /* the reset again */ }
    assert(new RegExp(`pid ${process.pid} running`).test(lines[2] ?? '') && !(lines[2] ?? '').includes('not running'), 'a running pid reads "running"', lines[2]);

    // the daemon removes its pid file when it stops by itself (idle stop): the caller read the pid and the start time when it was made
    writeFileSync(pidFile, '99999999\n');
    const gone: string[] = [];
    const callGone = makeDaemonCaller({ url, pidFile, logFile, print: l => gone.push(l) });
    rmSync(pidFile);
    try { await callGone('state_set_context', {}); } catch { /* the reset */ }
    assert(/pid 99999999 not running/.test(gone[0] ?? '') && /daemon started \d+ ms ago/.test(gone[0] ?? ''), 'a pid file removed before the failing call: the line still names the pid ("not running") and the start time', gone[0]);

    // a restart between two calls (R-7): the pid file is rewritten with another pid, and the second failure line names the new pid and the source of the time
    writeFileSync(pidFile, '99999998\n');
    const restarted: string[] = [];
    const callRestart = makeDaemonCaller({ url, pidFile, logFile, print: l => restarted.push(l) });
    try { await callRestart('state_set_context', {}); } catch { /* the reset */ }
    writeFileSync(pidFile, '99999997\n'); // the daemon was restarted: a new pid file, a new start time
    try { await callRestart('state_set_context', {}); } catch { /* the reset */ }
    assert(/pid 99999998 not running/.test(restarted[0] ?? ''), 'before the restart the line names the first pid', restarted[0]);
    assert(/pid 99999997 not running/.test(restarted[1] ?? '') && !(restarted[1] ?? '').includes('99999998') && /daemon started \d+ ms ago \(pid file time\)/.test(restarted[1] ?? ''), 'after a restart the second line names the new pid and `(pid file time)`', restarted[1]);
  } finally {
    srv.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

main().then(() => {
  console.error(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}, e => { console.error(e); process.exit(1); });
