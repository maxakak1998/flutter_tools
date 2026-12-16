/**
 * Workflow-tools W3 (design 5.2): the session goal the harness writes from the Epic, origin
 * `epic`. Read through the Epic roles (the role acceptance_criteria and the keyed section
 * out_of_scope), never through headings. Called by `kg pr new` (there is no approval command, KG
 * decision 07a5a90c); written for the ROOT session, or under its own id for a pane teammate (BR-4; never the lead's file).
 * Returns lines; prints nothing.
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { archiveGoal, decideEpicGoal, EPIC_REPLACED_REASON, listGoalSessions, readGoal, sanitizeSessionId, writeGoal, type GoalInput, type GoalOrigin, type GoalRecord } from '../goal-store.js';
import { readSession, resolveRoot } from '../session-store.js';
import { readBeadFromSync, type BeadRead } from './bead.js';
import { getSetting, loadSettings } from './settings.js';
import { parseFile } from './roles-parse.js';
import { epicText } from './render.js';
import { activeTemplateSet, type TemplateSet } from './templates.js';

/** design 5.2: non_goals = the first 300 characters of out_of_scope. */
export const NON_GOALS_MAX = 300;

/** BR-10: at most `max` characters; a longer text ends at its last whole word that fits, then "…" (white space and , ; : before it dropped); one word longer than max-1 is cut there. */
function cutAtWord(text: string, max: number): string {
  if (text.length <= max) return text;
  let head = text.slice(0, max - 1);
  if (!/\s/.test(text[max - 1])) {
    const ws = head.search(/\s\S*$/);
    if (ws > 0) head = head.slice(0, ws);
  }
  return head.replace(/[\s,;:]+$/, '') + '…';
}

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
    if (text) input.non_goals = cutAtWord(text, NON_GOALS_MAX);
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
  set: TemplateSet;
  /** The packet's scope; [] = every criterion. */
  scope: string[];
  /** `kg pr new`'s packet id. */
  packet?: string;
}

function rootOf(sessionId: string): string {
  try { return resolveRoot(sessionId); } catch { return sessionId; }
}

function isTeammate(sessionId: string): boolean {
  try { return !!readSession(sessionId)?.parent_id; } catch { return false; }
}

/** BR-4: a pane teammate's Epic goal lives under its OWN session id; the lead's goal file is never written by it. */
function goalKey(sessionId: string): string {
  return isTeammate(sessionId) ? sanitizeSessionId(sessionId) : rootOf(sessionId);
}

/** True when the session (its goal key) has a goal; false for no session id. `kg change bead refresh` writes a missing goal. */
export function hasSessionGoal(kgDir: string, sessionId: string): boolean {
  if (!sessionId || !sanitizeSessionId(sessionId)) return false;
  return readGoal(kgDir, goalKey(sessionId)) !== null;
}

export function applyEpicGoal(o: EpicGoalOptions): string[] {
  if (!o.sessionId || !sanitizeSessionId(o.sessionId)) return ['info: no session id; no goal written (kg change new reads CLAUDE_CODE_SESSION_ID)'];
  const root = goalKey(o.sessionId);
  const current = readGoal(o.kgDir, root);
  const d = decideEpicGoal(current, { issue_ref: o.bead.ref, content_sha256: o.bead.contentSha256, packet: o.packet });
  if (d.action === 'keep') return [d.line];
  if (d.action === 'same') return [`goal: unchanged, already the Epic ${o.bead.ref}`];
  const { input, info } = epicGoalInput(o.set, o.bead, o.scope);
  const origin: GoalOrigin = {
    kind: 'epic', bead_version: o.bead.version, content_sha256: o.bead.contentSha256,
    ...(o.packet ? { packet: o.packet } : {}),
  };
  try {
    writeGoal(o.kgDir, root, input, origin, EPIC_REPLACED_REASON);
  } catch (e) {
    return [`info: goal not written: ${e instanceof Error ? e.message : String(e)}`];
  }
  const replaced = current ? ` (replaced "${current.goal}")` : '';
  return [...info, `goal: the session goal is now the Epic ${o.bead.ref} v${o.bead.version}${replaced}`];
}

/**
 * `kg pr abandon` ends the Epic goals made for the packet (BR-4). A teammate ends only its own; the lead (or a call with no
 * session) ends every goal written for that packet, its own and its teammates'. Archived as `packet <id> abandoned`.
 */
export function endPacketGoals(kgDir: string, packetId: string, callerSessionId: string): string[] {
  const own = callerSessionId ? sanitizeSessionId(callerSessionId) : '';
  const callerIsTeammate = !!own && isTeammate(callerSessionId);
  const ended: string[] = [];
  for (const sid of listGoalSessions(kgDir)) {
    const rec = readGoal(kgDir, sid);
    if (!rec || rec.origin?.kind !== 'epic' || rec.origin.packet !== packetId) continue;
    if (callerIsTeammate && sid !== own) continue;
    if (archiveGoal(kgDir, sid, `packet ${packetId} abandoned`)) ended.push(sid);
  }
  return ended;
}

/**
 * `readGoal` for the readers (kg prime, kg goal pre-edit, kg context): a goal whose origin is `epic` is rewritten from the Epic's
 * CURRENT text when the Epic changed since it was written (dogfood item 25, BR-3); agent and manual goals are never touched.
 * Local only: the bead comes from the sync folder, the packet's scope from its packet.json. Silent on any error (BR-4): the
 * goal as stored is returned.
 */
export function freshGoal(project: { kgDir: string; projectDir: string }, key: string): GoalRecord | null {
  const rec = readGoal(project.kgDir, key);
  const origin = rec?.origin;
  if (!rec || origin?.kind !== 'epic' || !rec.issue_ref || !origin.content_sha256) return rec; // no recorded hash: nothing to compare
  try {
    const bead = readBeadFromSync(project.kgDir, rec.issue_ref);
    if (!bead || bead.contentSha256 === origin.content_sha256) return rec;
    const settings = loadSettings({ projectRoot: project.projectDir });
    const active = activeTemplateSet(project.projectDir, getSetting(settings, 'pr.gate.modes'));
    if (!active.set) return rec;
    let scope: string[] = [];
    if (origin.packet) {
      try { scope = (JSON.parse(readFileSync(join(project.kgDir, 'state', 'pr', origin.packet, 'packet.json'), 'utf-8')) as { scope?: string[] }).scope ?? []; } catch { /* no packet file: every criterion */ }
    }
    const { input } = epicGoalInput(active.set, bead, scope);
    writeGoal(project.kgDir, key, input, {
      kind: 'epic', bead_version: bead.version, content_sha256: bead.contentSha256, ...(origin.packet ? { packet: origin.packet } : {}),
    }, EPIC_REPLACED_REASON);
    return readGoal(project.kgDir, key) ?? rec;
  } catch {
    return rec;
  }
}
