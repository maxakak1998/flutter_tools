/**
 * Workflow-tools W3 (design 5.2): the session goal the harness writes from an approved Epic, origin
 * `epic`. Read through the Epic roles (the role acceptance_criteria and the keyed section
 * out_of_scope), never through headings. Called by `kg pr approve` and `kg pr new` after a valid
 * approval; written only for the ROOT session (WT-1). Returns lines; prints nothing.
 */
import { decideEpicGoal, EPIC_REPLACED_REASON, readGoal, sanitizeSessionId, writeGoal, type GoalInput, type GoalOrigin } from '../goal-store.js';
import { readSession, resolveRoot } from '../session-store.js';
import type { BeadApproval, BeadRead } from './bead.js';
import { parseFile } from './roles-parse.js';
import { epicText } from './render.js';
import type { TemplateSet } from './templates.js';

/** design 5.2: non_goals = the first 300 characters of out_of_scope. */
export const NON_GOALS_MAX = 300;

/** Title + ` (<ref>)`; the scoped acceptance criteria (all when the scope is empty); out_of_scope. Nothing else. */
export function epicGoalInput(set: TemplateSet, bead: BeadRead, scope: string[]): { input: GoalInput; info: string[] } {
  const roles = set.roles[set.set.bead];
  const decls = roles.sections ?? [];
  const pf = parseFile(set.set.bead, epicText(roles, bead.title, bead.description), roles);
  const info: string[] = [];
  const input: GoalInput = { goal: `${bead.title} (${bead.ref})`, issue_ref: bead.ref };
  if (decls.some(d => d.role === 'acceptance_criteria')) {
    const acs = pf.items.filter(i => i.role === 'acceptance_criteria' && (scope.length === 0 || scope.includes(i.id)));
    if (acs.length) input.done_criteria = acs.map(i => `${i.id} ${i.text}`).join('; ');
    else if (scope.length) info.push(`info: scope ${scope.join(', ')} matches no acceptance criterion; the goal has no done criteria`);
  } else {
    info.push('info: the Epic roles declare no acceptance_criteria list; the goal has no done criteria');
  }
  if (decls.some(d => d.role === 'section' && d.key === 'out_of_scope')) {
    const sec = pf.sections.find(s => s.decl.role === 'section' && s.decl.key === 'out_of_scope');
    const text = (sec?.body ?? []).filter(b => !b.fenced).map(b => b.text.trim().replace(/^- /, '')).filter(Boolean).join('; ');
    if (text) input.non_goals = text.slice(0, NON_GOALS_MAX);
  } else {
    info.push('info: the Epic roles declare no out_of_scope section; the goal has no non-goals');
  }
  return { input, info };
}

export interface EpicGoalOptions {
  kgDir: string;
  /** The caller's session: `--session` / CLAUDE_CODE_SESSION_ID; the goal goes to its root. */
  sessionId: string;
  bead: BeadRead;
  /** The approval just written (approve) or read with the bead (new, already approved). */
  approval: BeadApproval;
  set: TemplateSet;
  /** The packet's scope; [] = every criterion. */
  scope: string[];
  /** `kg pr new`'s packet id; absent for `kg pr approve`. */
  packet?: string;
  /** 'person' = kg pr approve at a terminal; 'agent' = kg pr new, refused for a teammate session (WT-1). */
  by: 'person' | 'agent';
}

function rootOf(sessionId: string): string {
  try { return resolveRoot(sessionId); } catch { return sessionId; }
}

function isTeammate(sessionId: string): boolean {
  try { return !!readSession(sessionId)?.parent_id; } catch { return false; }
}

export function applyEpicGoal(o: EpicGoalOptions): string[] {
  if (!o.sessionId || !sanitizeSessionId(o.sessionId)) return ['info: no session id; no goal written (kg pr new reads CLAUDE_CODE_SESSION_ID, kg pr approve takes --session)'];
  if (o.approval.content_sha256 !== o.bead.contentSha256) {
    return [`info: goal not written: the approval does not match the current content of bead ${o.bead.ref}`];
  }
  if (o.by === 'agent' && isTeammate(o.sessionId)) {
    return ["info: goal not written: the session goal belongs to the lead session; the lead's kg pr new or a person's kg pr approve writes the Epic goal"];
  }
  const root = rootOf(o.sessionId);
  const current = readGoal(o.kgDir, root);
  const d = decideEpicGoal(current, { issue_ref: o.bead.ref, content_sha256: o.approval.content_sha256, packet: o.packet });
  if (d.action === 'keep') return [d.line];
  if (d.action === 'same') return [`goal: unchanged, already the approved Epic ${o.bead.ref}`];
  const { input, info } = epicGoalInput(o.set, o.bead, o.scope);
  const origin: GoalOrigin = {
    kind: 'epic', bead_version: o.bead.version, content_sha256: o.approval.content_sha256,
    approved_by: o.approval.by, approved_at: o.approval.at, ...(o.packet ? { packet: o.packet } : {}),
  };
  try {
    writeGoal(o.kgDir, root, input, origin, EPIC_REPLACED_REASON);
  } catch (e) {
    return [`info: goal not written: ${e instanceof Error ? e.message : String(e)}`];
  }
  const replaced = current ? ` (replaced "${current.goal}")` : '';
  return [...info, `goal: the session goal is now the approved Epic ${o.bead.ref} v${o.bead.version}, approved by ${o.approval.by}${replaced}`];
}
