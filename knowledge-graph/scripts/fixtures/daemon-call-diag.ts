/**
 * The daemon-call wrapper of goal-test part C (Epic knowle-lfi0bfa, R-7, R-8). Part C failed once with `read ECONNRESET` and the
 * output held nothing about the daemon. `makeDaemonCaller()` returns the `call()` that part C uses for every daemon call: it times
 * each call, and on a failure prints ONE line through `print` and rethrows the same error (so the file still fails). The line
 * (`daemonCallLine()`) names the method, the error chain, the time since the previous call, the time since the daemon started (the pid
 * file's modification time, named `(pid file time)` in the line, so a restart between two calls shows as a new pid and a new time), the
 * daemon pid and whether it runs, and the last 20 lines of the daemon log. It records a cause when one happens; it proves none.
 * Test-only: never under src/ or dist/. The call itself is `rpcCall` of the built dist/client.js.
 */
import { existsSync, readFileSync, statSync } from 'fs';

export interface DaemonCallDeps {
  url: string;
  pidFile: string;
  logFile: string;
  print: (line: string) => void;
}

/** `Name: message (code)` of the error and of every `cause` below it (at most 6), joined with ` <- `. */
export function errorChain(e: unknown): string {
  const parts: string[] = [];
  for (let cur: unknown = e, i = 0; cur !== undefined && cur !== null && i < 6; i++) {
    if (cur instanceof Error || (typeof cur === 'object' && 'message' in (cur as object))) {
      const x = cur as { name?: string; message?: string; code?: string; cause?: unknown };
      parts.push(`${x.name ?? 'Error'}: ${x.message ?? ''}${x.code ? ` (${x.code})` : ''}`);
      cur = x.cause;
    } else { parts.push(String(cur)); break; }
  }
  return parts.join(' <- ');
}

/** The last `n` lines of a file, or a one-element list saying why there are none. */
export function logTail(file: string, n = 20): string[] {
  if (!existsSync(file)) return [`(no log file ${file})`];
  const lines = readFileSync(file, 'utf-8').split('\n').filter(l => l !== '');
  return lines.length ? lines.slice(-n) : ['(empty log)'];
}

function pidRuns(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; }
}

/** The one failure line of a daemon call. `sinceLastMs` null means the first call; `startedAgoMs` null means no pid file; its time is the pid file's, and the line says so. */
export function daemonCallLine(o: { method: string; error: unknown; sinceLastMs: number | null; startedAgoMs: number | null; pid: number | null; tail: string[] }): string {
  const gap = o.sinceLastMs === null ? 'first call' : `${Math.round(o.sinceLastMs)} ms after the previous call`;
  const started = o.startedAgoMs === null ? 'daemon start unknown' : `daemon started ${Math.round(o.startedAgoMs)} ms ago (pid file time)`;
  const pid = o.pid === null ? 'no daemon pid recorded' : `pid ${o.pid} ${pidRuns(o.pid) ? 'running' : 'not running'}`;
  return `daemon call ${o.method} failed: ${errorChain(o.error)} | ${gap} | ${started} | ${pid} | log tail: ${o.tail.join(' / ')}`;
}

/** The pid in the pid file and the time it was written (the daemon's start), or nulls when there is no file. */
function readPidFile(pidFile: string): { pid: number | null; startedAt: number | null } {
  try { return { pid: Number(readFileSync(pidFile, 'utf-8').trim()) || null, startedAt: statSync(pidFile).mtimeMs }; } catch { return { pid: null, startedAt: null }; }
}

export function makeDaemonCaller(deps: DaemonCallDeps): (method: string, params: unknown) => Promise<unknown> {
  let last: number | null = null;
  // Read when the caller is made: a daemon that stops by itself (the idle stop) deletes its pid file, and the line must still name it.
  let known = readPidFile(deps.pidFile);
  return async (method, params) => {
    const { rpcCall } = await import('../../dist/client.js');
    const begun = Date.now();
    const sinceLastMs = last === null ? null : begun - last;
    try {
      return await rpcCall(deps.url, method, params);
    } catch (error) {
      const now = readPidFile(deps.pidFile);
      if (now.pid !== null) known = now; // a daemon restarted since: the newer pid file wins
      const pid = known.pid;
      const startedAgoMs = known.startedAt === null ? null : Date.now() - known.startedAt;
      deps.print(daemonCallLine({ method, error, sinceLastMs, startedAgoMs, pid, tail: logTail(deps.logFile, 20) }));
      throw error;
    } finally { last = Date.now(); }
  };
}
