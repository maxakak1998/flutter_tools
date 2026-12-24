import { appendFileSync, readFileSync, renameSync, statSync } from 'fs';

/**
 * `.knowledge-graph/activity.log` — local JSONL session analytics (per machine,
 * never synced). Writers: `kg prime` (session_start, this module) and
 * kg-activity-tracker.sh (installed by scripts/setup-hooks.sh: one line per tool call) and
 * `kg goal stop` (`turn_stop`, one line per assistant turn with edits). It had no rotation and reached 62 MB in 7 months.
 *
 * Rotation is size-based and keeps ONE previous file: above the cap the log is
 * renamed to activity.log.1 (replacing the old .1), so at most ~2x the cap stays on
 * disk. The bash hooks apply the same rule with the same env override.
 */

export const ACTIVITY_LOG_MAX_BYTES_DEFAULT = 5 * 1024 * 1024;

export function activityLogMaxBytes(): number {
  const n = parseInt(process.env.KG_ACTIVITY_LOG_MAX_BYTES || '', 10);
  return Number.isFinite(n) && n > 0 ? n : ACTIVITY_LOG_MAX_BYTES_DEFAULT;
}

/** Rename `path` to `path.1` when it is larger than `maxBytes`. Returns true if rotated. */
export function rotateIfLarge(path: string, maxBytes: number = activityLogMaxBytes()): boolean {
  try {
    if (statSync(path).size <= maxBytes) return false;
    renameSync(path, `${path}.1`);
    return true;
  } catch {
    return false; // missing file or a concurrent rotation by a hook — nothing to do
  }
}

/** Append one JSONL entry, rotating first if the file is over the cap. */
export function appendActivity(path: string, entry: Record<string, unknown>): void {
  rotateIfLarge(path);
  appendFileSync(path, JSON.stringify(entry) + '\n');
}

/** Files whose edits are not work: the daemon's own and logs and lock files. */
const NOT_AN_EDIT = /(\/daemon\.(port|pid)|\.log|\.lock)$/;

/**
 * The `turn_stop` line of a finished turn (R-4): N is the Edit and Write lines of the session's main agent (no `agent`)
 * after its previous `turn_stop` line, in activity.log.1 then activity.log. Nothing is written when N is 0.
 */
export function logTurnStop(path: string, sessionId: string): void {
  let edits = 0;
  for (const file of [`${path}.1`, path]) {
    let text: string;
    try { text = readFileSync(file, 'utf-8'); } catch { continue; }
    for (const line of text.split('\n')) {
      if (!line.includes(sessionId)) continue;
      let l: { session?: string; event?: string; tool?: string; file?: string; agent?: string };
      try { l = JSON.parse(line); } catch { continue; }
      if (l.session !== sessionId) continue;
      if (l.event === 'turn_stop') edits = 0;
      else if (l.event === 'tool' && (l.tool === 'Edit' || l.tool === 'Write') && !l.agent && !NOT_AN_EDIT.test(l.file ?? '')) edits++;
    }
  }
  if (edits > 0) appendActivity(path, { ts: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'), session: sessionId, event: 'turn_stop', edits });
}
