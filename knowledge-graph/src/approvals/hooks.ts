/**
 * What the hooks tell a session about approval questions (board-approvals, choices 12 and 13): the `Approvals` line of the
 * start block and the Stop reminder `kg goal stop`. Local file reads only; a hook never breaks a turn, so every error is silence.
 */
import { readdirSync } from 'fs';
import { listApprovals, approvalsDir, type ApprovalRecord } from './store.js';
import { hookBlock } from '../hook-block.js';

const WEEK_MS = 7 * 24 * 3600 * 1000;
const MAX_START = 4;
const MAX_STOP = 3;

/** Process ids of the live `kg change wait` markers of `id` (`<id>.wait-<pid>`), dead ones ignored. */
export function liveWaits(kgDir: string, id: string, isAlive: (pid: number) => boolean = processAlive): number[] {
  let names: string[] = [];
  try { names = readdirSync(approvalsDir(kgDir)); } catch { return []; }
  return names
    .filter(n => n.startsWith(`${id}.wait-`))
    .map(n => Number(n.slice(id.length + 6)))
    .filter(pid => Number.isInteger(pid) && pid > 0 && isAlive(pid));
}

export function processAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; }
}

function ago(iso: string, now: number): string {
  const min = Math.max(0, Math.round((now - Date.parse(iso)) / 60000));
  if (min < 60) return `${min}m ago`;
  if (min < 48 * 60) return `${Math.round(min / 60)}h ago`;
  return `${Math.round(min / 1440)}d ago`;
}

/** The newest record of each point among those that belong to the packet (or, for the epic, its bead). */
function newestPerPoint(recs: ApprovalRecord[], packetId: string, beadRef: string): ApprovalRecord[] {
  const mine = recs.filter(r => r.status !== 'stale' && r.kind !== 'release' && (r.packet === packetId || (r.kind === 'epic' && beadRef !== '' && r.bead === beadRef)));
  const by = new Map<string, ApprovalRecord>();
  for (const r of mine) by.set(r.kind, r); // oldest ask first, so the last one wins
  return [...by.values()];
}

/**
 * `Approvals: handover 3f9a1c2e approved (board, 2h ago); epic 1a2b3c4d pending, no wait, question "Approve epic 1a2b3c4d?" | fix: kg change wait 1a2b3c4d`:
 * first the newest record per point of the active packet (not stale, pending or answered within 7 days, newest activity first),
 * then the project's other pending records asked within 7 days, release included (newest ask first); each record once, at most 4,
 * `and N more` when records were left out. An empty `packetId` means no active packet. null when there is nothing to say.
 */
export function approvalsLine(kgDir: string, packetId: string, beadRef: string, now: Date = new Date(), isAlive: (pid: number) => boolean = processAlive): string | null {
  const t = now.getTime();
  const all = listApprovals(kgDir);
  const recent = (r: ApprovalRecord): boolean => r.status === 'pending' || t - Date.parse(r.answered_at || r.asked_at) <= WEEK_MS;
  const when = (r: ApprovalRecord): string => r.answered_at || r.asked_at;
  const mine = packetId ? newestPerPoint(all, packetId, beadRef).filter(recent).sort((a, b) => when(b).localeCompare(when(a))) : [];
  const seen = new Set(mine.map(r => r.id));
  const others = all.filter(r => r.status === 'pending' && !seen.has(r.id) && t - Date.parse(r.asked_at) <= WEEK_MS)
    .sort((a, b) => b.asked_at.localeCompare(a.asked_at));
  const every = [...mine, ...others];
  if (!every.length) return null;
  let fix = '';
  const parts = every.slice(0, MAX_START).map(r => {
    if (r.status !== 'pending') return `${r.kind} ${r.id} ${r.status} (${r.via || 'unknown'}, ${ago(r.answered_at, t)})`;
    const waiting = liveWaits(kgDir, r.id, isAlive).length > 0;
    if (!waiting && !fix) fix = ` | fix: kg change wait ${r.id}`;
    return `${r.kind} ${r.id} pending, ${waiting ? 'waiting' : 'no wait'}, question "Approve ${r.kind} ${r.id}?"`;
  });
  if (every.length > MAX_START) parts.push(`and ${every.length - MAX_START} more`);
  return `${parts.join('; ')}${fix}`;
}

/**
 * The Stop hook (BR-14): pending records asked by this root session with no live wait. Returns the hook's answer JSON, or null
 * to stay silent (`stop_hook_active`, nothing pending, another session's records, any error).
 */
export function stopAnswer(kgDir: string, rootSession: string, input: { stop_hook_active?: unknown }, isAlive: (pid: number) => boolean = processAlive): string | null {
  try {
    if (input.stop_hook_active === true || !rootSession) return null;
    const open = listApprovals(kgDir).filter(r => r.status === 'pending' && r.asked_by === rootSession && liveWaits(kgDir, r.id, isAlive).length === 0).slice(0, MAX_STOP);
    if (!open.length) return null;
    const items = open.map((r): ['Approval', string] => ['Approval', `${r.kind} ${r.id} is pending and no wait runs | fix: start kg change wait ${r.id} as a background command, then end the turn`]);
    return JSON.stringify({ decision: 'block', reason: hookBlock('stop', items) });
  } catch { return null; }
}
