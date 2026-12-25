/**
 * `kg change wait <id>` (board-approvals, choice 6): no timer, no poll loop, no time limit. It watches the approvals folder
 * (a rename replaces the record file, so the folder is watched, not the file), re-reads the record on each notice, and
 * keeps the marker `<id>.wait-<pid>` while it runs so the start line and the Stop hook can tell a wait is alive.
 */
import { mkdirSync, unlinkSync, watch, writeFileSync } from 'fs';
import { join } from 'path';
import { approvalsDir, readApproval, type ApprovalRecord } from './store.js';

export const waitMarker = (kgDir: string, id: string, pid: number): string => join(approvalsDir(kgDir), `${id}.wait-${pid}`);

/** The line and exit code a record in this state ends a wait with, or null while it is pending. */
export function endOf(r: ApprovalRecord): { line: string; code: number } | null {
  if (r.status === 'approved') return { line: `approved ${r.id} (${r.via || 'unknown'})`, code: 0 };
  if (r.status === 'rejected') return { line: `rejected ${r.id}: ${r.reason}`, code: 1 };
  if (r.status === 'stale') {
    const why = r.replaced_by ? `replaced by ${r.replaced_by}` : r.reason;
    return { line: `stale ${r.id}${why ? `: ${why}` : ''}`, code: 1 };
  }
  return null;
}

export function waitForApproval(kgDir: string, id: string, out: (line: string) => void): Promise<number> {
  return new Promise<number>(resolve => {
    mkdirSync(approvalsDir(kgDir), { recursive: true });
    const marker = waitMarker(kgDir, id, process.pid);
    let finished = false;
    let watcher: ReturnType<typeof watch> | null = null;
    const cleanup = (): void => { try { watcher?.close(); } catch { /* closed */ } try { unlinkSync(marker); } catch { /* gone */ } };
    const finish = (line: string, code: number): void => {
      if (finished) return;
      finished = true;
      cleanup();
      out(line);
      resolve(code);
    };
    const check = (): void => {
      const r = readApproval(kgDir, id);
      if (!r) { finish(`kg change wait: no approval ${id} | fix: kg change ask <point>`, 2); return; }
      const e = endOf(r);
      if (e) finish(e.line, e.code);
    };
    for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
      process.once(sig, () => { finished = true; cleanup(); process.exit(128 + ({ SIGINT: 2, SIGTERM: 15, SIGHUP: 1 })[sig]); });
    }
    watcher = watch(approvalsDir(kgDir), () => check()); // arm first, so an answer between the read and the arm is not lost
    writeFileSync(marker, `${process.pid}\n`);
    check();
  });
}
