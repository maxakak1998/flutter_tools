/**
 * Test-only clean-up of what a test file makes (test-load R-9): `tempDir(prefix)` makes a folder under `tmpdir()` and records it,
 * `track(child)` records a child process, `cleanupNow()` stops every recorded child that has not ended (SIGKILL) and removes every recorded
 * folder. The same runs on `exit`, and on SIGINT, SIGTERM and SIGHUP the process cleans once and exits with 128 plus the signal number, so a
 * test that is stopped (a timeout, Ctrl-C, the runner) leaves no folder and no child. Never under src/ or dist/.
 * It records only what the file hands it: a child started with its own environment or detached from the file's own folders is the file's to track.
 */
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import type { ChildProcess } from 'child_process';

const dirs = new Set<string>();
const kids = new Set<Pick<ChildProcess, 'exitCode' | 'signalCode' | 'kill'>>();

/** A folder under `tmpdir()` that `cleanupNow()` removes. */
export function tempDir(prefix: string): string {
  const d = mkdtempSync(join(tmpdir(), prefix));
  dirs.add(d);
  return d;
}

/** Records `child` for `cleanupNow()`; returns it. */
export function track<T extends Pick<ChildProcess, 'exitCode' | 'signalCode' | 'kill'>>(child: T): T {
  kids.add(child);
  return child;
}

/** Stops every recorded child that is still running, then removes every recorded folder. Safe to call twice. */
export function cleanupNow(): void {
  for (const c of kids) {
    if (c.exitCode !== null || c.signalCode !== null) continue;
    try { c.kill('SIGKILL'); } catch { /* already gone */ }
  }
  kids.clear();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  dirs.clear();
}

let cleaning = false;
process.on('exit', cleanupNow);
for (const [sig, num] of [['SIGINT', 2], ['SIGTERM', 15], ['SIGHUP', 1]] as const) {
  process.on(sig, () => {
    if (cleaning) return; // a second signal while the first one cleans: no second clean-up
    cleaning = true;
    cleanupNow();
    process.exit(128 + num);
  });
}
