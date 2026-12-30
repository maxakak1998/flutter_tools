/**
 * The one check every gate uses (board-approvals, choices 8 and 9): is there an approved record of this point and work that
 * matches the version in hand? Pure reads; nothing here writes a record.
 */
import { listApprovals, type ApprovalRecord } from './store.js';
import { getSetting, type LoadedSettings } from '../pr/settings.js';
import type { ApprovalPoint, AskPoint } from '../pr/config.js';

export type CheckStatus = 'pass' | 'missing' | 'pending' | 'rejected' | 'stale';
export interface CheckResult { status: CheckStatus; record: ApprovalRecord | null }

/** Who answers this point here: `owner` or `agent`. An urgent packet's hand-over and `recheck` are the owner's whatever the setting says (BR-3). */
export function approvalWho(settings: LoadedSettings, point: AskPoint, urgent = false): 'agent' | 'owner' {
  if (point === 'recheck') return 'owner';
  if (urgent && point === 'handover') return 'owner';
  return getSetting(settings, `pr.approvals.${point}`) === 'owner' ? 'owner' : 'agent';
}

/** `approvalCheck` over records already read (the board reads a project's records once per answer). */
export function judgeApproval(records: ApprovalRecord[], point: ApprovalPoint, work: string, currentHash: string): CheckResult {
  const recs = records.filter(r => r.kind === point && r.work === work && r.status !== 'stale');
  const r = recs.length ? recs[recs.length - 1] : null;
  if (!r) return { status: 'missing', record: null };
  if (r.status === 'approved' && r.subject.hash === currentHash) return { status: 'pass', record: r };
  if (r.status === 'pending' && r.subject.hash === currentHash) return { status: 'pending', record: r };
  if (r.status === 'rejected') return { status: 'rejected', record: r };
  return { status: 'stale', record: r };
}

/**
 * The newest record of `point` and `work` that is not stale, judged against `currentHash`: approved with the same hash passes;
 * none is `missing`; pending with the same hash is `pending`; rejected is `rejected`; any other (the hash moved) is `stale`.
 * The `stale` here is computed, the file is not written.
 */
export function approvalCheck(kgDir: string, point: ApprovalPoint, work: string, currentHash: string): CheckResult {
  return judgeApproval(listApprovals(kgDir), point, work, currentHash);
}

/** The one line a refused check prints (choice 9), or null when it passes. `kg change ask` and `wait` are the fixes. */
export function approvalLine(point: ApprovalPoint, c: CheckResult): string | null {
  const id = c.record?.id ?? '<id>';
  switch (c.status) {
    case 'pass': return null;
    case 'missing': return `${point} needs the owner's approval; none is asked | fix: kg change ask ${point}, then start kg change wait <id> in the background and end the turn`;
    case 'pending': return `${point} ${id} waits for the owner | fix: kg change wait ${id} in the background`;
    case 'stale': return `${point} ${id} was answered for another version | fix: kg change ask ${point}`;
    case 'rejected': return `${point} ${id} rejected: ${c.record?.reason ?? ''} | fix: address the reason, then kg change ask ${point}`;
  }
}
