/**
 * Hands input to a child process and closes its stdin. A child that exits before it reads all its input makes the write fail with
 * EPIPE; with no 'error' listener on the stream that is an uncaught exception that kills the test process. EPIPE here only means
 * "the child did not need the rest", so it is ignored; any other error is rethrown (an uncaught exception, as without a listener).
 */
import type { ChildProcess } from 'child_process';

export function endInput(child: ChildProcess, input?: string | Buffer): void {
  child.stdin!.on('error', (e: NodeJS.ErrnoException) => { if (e.code !== 'EPIPE') throw e; });
  child.stdin!.end(input);
}
