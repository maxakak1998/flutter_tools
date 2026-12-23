// ============================================================
// Per-session GOAL store — the anti-drift "north star".
//
// A goal is a short, protected objective for a single Claude Code SESSION,
// keyed by the Claude Code hook `session_id` (NOT the MCP-minted id — see
// CLAUDE.md "Goal Subsystem"). It is stored as a flat JSON file under
// `<kgDir>/state/goals/<session_id>.json` so the per-prompt injection path
// (`kg context`) can read it with a cheap local file read, no daemon RPC,
// and it survives compaction/resume (the hook session_id is stable).
//
// This module is the single source of truth for the goal file format and the
// injected markdown block, shared by: the daemon `goal_set` handler (validate),
// the CLI hook commands (`kg goal bind` / `kg goal pre-edit`), and the
// injectors (`kg prime` / `kg context`).
// ============================================================

import { join } from 'path';
import { createHash } from 'crypto';
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  existsSync,
  unlinkSync,
  readdirSync,
  openSync,
  readSync,
  closeSync,
  fstatSync,
} from 'fs';
import { epicOfStep } from './tools/step-ref.js';
import { cutAtWord, cutBytes, oneLine, type HookItem } from './hook-block.js';

// No hard length cap on goal fields (by user decision). The block is injected
// at session start, before edits and periodically by `kg context` (see the
// injection ledger below), so keeping the goal short is still a good convention
// — but it is not enforced. Only a non-empty `goal` is required.

/** Who set a goal (workflow-tools spec 5.1, WT-2). Never written from an agent's claim about a person. */
export type GoalOriginKind = 'agent' | 'manual' | 'epic';

export interface GoalOrigin {
  kind: GoalOriginKind;
  /** `epic` only (written by W3: kg pr new). Old files may carry approved_by/approved_at; they are ignored. */
  bead_version?: number;
  content_sha256?: string;
  packet?: string;
}

export interface GoalRecord {
  goal: string;
  done_criteria?: string;
  non_goals?: string;
  /** The person's standing rules: one text, printed on the `Rules:` line (knowle-qkylt3j). */
  rules?: string;
  /** The bead this goal serves; its close ends the goal (spec 5.3). */
  issue_ref?: string;
  origin?: GoalOrigin;
  session_id: string;
  set_at: string;
}

export interface GoalInput {
  goal: string;
  done_criteria?: string;
  non_goals?: string;
  /** Absent: keep the replaced goal's rules. Empty: clear them. */
  rules?: string;
  issue_ref?: string;
}

/** A goal that ended: kept in state/goals/.archive/ (spec 5.3). */
export interface ArchivedGoal extends GoalRecord {
  ended_at: string;
  end_reason: string;
  reported?: boolean;
}

/** WT-1: the line a subagent or teammate gets when it tries to change the root's goal. */
export const GOAL_NOT_CHANGED_LINE =
  'Goal not changed: the session goal belongs to the lead session; ask the lead to call goal_set or goal_clear.';
/** The hook's `Check:` item for a subagent's or teammate's goal_set or goal_clear. */
export const GOAL_NOT_CHANGED_CHECK = 'goal not changed: the goal belongs to the lead session; ask the lead';

/**
 * Validate + normalize raw goal input (trim, enforce non-empty goal). No length
 * cap. Pure — used by both the daemon handler and the file writer so validation
 * is identical on the tool path and the hook path. Throws on an empty goal.
 */
export function normalizeGoalInput(input: GoalInput): GoalInput {
  const goal = (input.goal ?? '').trim();
  if (!goal) throw new Error('goal is required and cannot be empty');
  const done = (input.done_criteria ?? '').trim();
  const non = (input.non_goals ?? '').trim();
  const ref = (input.issue_ref ?? '').trim();
  return {
    goal,
    ...(done ? { done_criteria: done } : {}),
    ...(non ? { non_goals: non } : {}),
    ...(typeof input.rules === 'string' ? { rules: input.rules.trim() } : {}),
    ...(ref ? { issue_ref: ref } : {}),
  };
}

/**
 * Session ids are UUIDs, but the value comes from hook stdin, so be defensive
 * against path traversal before using it as a filename.
 */
export function sanitizeSessionId(sessionId: string): string {
  return (sessionId ?? '').replace(/[^A-Za-z0-9_-]/g, '');
}

export function goalsDir(kgDir: string): string {
  return join(kgDir, 'state', 'goals');
}

export function goalFilePath(kgDir: string, sessionId: string): string {
  return join(goalsDir(kgDir), `${sanitizeSessionId(sessionId)}.json`);
}

/** Read a session's goal, or null if none / unreadable / malformed. Never throws. */
export function readGoal(kgDir: string, sessionId: string): GoalRecord | null {
  const s = sanitizeSessionId(sessionId);
  if (!s) return null;
  const p = goalFilePath(kgDir, s);
  try {
    if (!existsSync(p)) return null;
    const parsed = JSON.parse(readFileSync(p, 'utf-8')) as GoalRecord;
    if (!parsed || typeof parsed.goal !== 'string' || !parsed.goal.trim()) return null;
    // WT-2: an old file without origin reads as `agent` (the label that claims least).
    return { ...parsed, origin: parsed.origin?.kind ? parsed.origin : { kind: 'agent' } };
  } catch {
    return null;
  }
}

/**
 * BR-4: the key a caller's own goal is read under. A pane teammate's `kg pr new` writes its Epic goal under its own session
 * id; every reader takes the caller's own file first, then its root's. The lead (session == root) and a session with
 * no goal of its own read the root's, as before.
 */
export function goalKeyFor(kgDir: string, sessionId: string, root: string): string {
  return sessionId && sessionId !== root && readGoal(kgDir, sessionId) ? sessionId : root;
}

/**
 * The rules of the session's newest ended goal, or undefined: that archive decides, with or without rules. Newest is by
 * `ended_at`; two endings inside one millisecond tie, and `archiveGoal` then numbers the later file `...Z-<n>.json`.
 */
function newestEndedRules(kgDir: string, s: string): string | undefined {
  const dir = goalArchiveDir(kgDir);
  let newest: { rec: ArchivedGoal; seq: number } | null = null;
  try {
    for (const f of readdirSync(dir)) {
      if (!f.startsWith(`${s}-`) || !f.endsWith('.json')) continue;
      try {
        const rec = JSON.parse(readFileSync(join(dir, f), 'utf-8')) as ArchivedGoal;
        if (rec.session_id !== s) continue;
        const seq = Number(/Z-(\d+)\.json$/.exec(f)?.[1] ?? 0);
        if (!newest || rec.ended_at > newest.rec.ended_at || (rec.ended_at === newest.rec.ended_at && seq > newest.seq)) newest = { rec, seq };
      } catch { /* unreadable archive: skip */ }
    }
  } catch { /* no archive folder */ }
  return newest?.rec.rules || undefined;
}

/**
 * Write a session's goal file. Latest wins: an existing goal is archived first as `replacedReason`
 * (default `replaced`, spec 5.3). The input is validated before anything is archived. Returns the stored record.
 */
export function writeGoal(
  kgDir: string,
  sessionId: string,
  input: GoalInput,
  origin: GoalOrigin = { kind: 'agent' },
  replacedReason = 'replaced',
): GoalRecord {
  const s = sanitizeSessionId(sessionId);
  if (!s) throw new Error('writeGoal: empty/invalid session_id');
  const normalized = normalizeGoalInput(input);
  const prior = readGoal(kgDir, s);
  if (prior) archiveGoal(kgDir, s, replacedReason);
  // Rules: absent in the input keeps the rules of the replaced goal, or of the session's newest ended goal when there is
  // no live one (goal_clear and a bead close have already archived it); empty clears them, else the input's.
  const { rules: inRules, ...rest } = normalized;
  const rules = inRules === undefined ? (prior ? prior.rules : newestEndedRules(kgDir, s)) : inRules;
  const record: GoalRecord = {
    ...rest,
    ...(rules ? { rules } : {}),
    origin,
    session_id: s,
    set_at: new Date().toISOString(),
  };
  mkdirSync(goalsDir(kgDir), { recursive: true });
  writeFileSync(goalFilePath(kgDir, s), JSON.stringify(record, null, 2), 'utf-8');
  return record;
}

export function goalArchiveDir(kgDir: string): string {
  return join(goalsDir(kgDir), '.archive');
}

/**
 * End a session's goal: move it to `.archive/<sid>-<time>.json` with `ended_at` and
 * `end_reason` (spec 5.3). Returns the archived record, or null when there was no goal.
 * Never throws.
 */
export function archiveGoal(kgDir: string, sessionId: string, reason: string): ArchivedGoal | null {
  const s = sanitizeSessionId(sessionId);
  const rec = s ? readGoal(kgDir, s) : null;
  if (!rec) return null;
  try {
    const endedAt = new Date().toISOString();
    const archived: ArchivedGoal = { ...rec, ended_at: endedAt, end_reason: reason };
    const dir = goalArchiveDir(kgDir);
    mkdirSync(dir, { recursive: true });
    const stamp = endedAt.replace(/[:.]/g, '-');
    let p = join(dir, `${s}-${stamp}.json`);
    for (let i = 1; existsSync(p); i++) p = join(dir, `${s}-${stamp}-${i}.json`);
    writeFileSync(p, JSON.stringify(archived, null, 2), 'utf-8');
    unlinkSync(goalFilePath(kgDir, s));
    return archived;
  } catch {
    return null;
  }
}

/** The two fixed replacement reasons; a goal_clear reason that merely starts with `replaced` is a real ending. */
export const EPIC_REPLACED_REASON = 'replaced by the Epic';
const isReplacement = (r: unknown): boolean => r === 'replaced' || r === EPIC_REPLACED_REASON || r === 'replaced by the approved Epic';

/**
 * The newest ending of a session's goal not yet reported (a replacement, reason `replaced` or the Epic one, never counts), so
 * `kg prime` can print `Last goal ended: ...` once. Marks every such archive reported.
 */
export function takeLastEnding(kgDir: string, sessionId: string): ArchivedGoal | null {
  const s = sanitizeSessionId(sessionId);
  if (!s) return null;
  const dir = goalArchiveDir(kgDir);
  const pending: Array<{ path: string; rec: ArchivedGoal }> = [];
  try {
    for (const f of readdirSync(dir)) {
      if (!f.startsWith(`${s}-`) || !f.endsWith('.json')) continue;
      const path = join(dir, f);
      try {
        const rec = JSON.parse(readFileSync(path, 'utf-8')) as ArchivedGoal;
        if (rec.session_id !== s || rec.reported || isReplacement(rec.end_reason)) continue;
        pending.push({ path, rec });
      } catch { /* unreadable archive: skip */ }
    }
  } catch {
    return null;
  }
  if (pending.length === 0) return null;
  pending.sort((a, b) => (a.rec.ended_at < b.rec.ended_at ? 1 : -1));
  for (const p of pending) {
    try { writeFileSync(p.path, JSON.stringify({ ...p.rec, reported: true }, null, 2), 'utf-8'); } catch { /* ignore */ }
  }
  return pending[0].rec;
}

/** List session ids that currently have a goal file (for `kg goal list` / debugging). */
export function listGoalSessions(kgDir: string): string[] {
  try {
    return readdirSync(goalsDir(kgDir))
      .filter((f) => f.endsWith('.json'))
      .map((f) => f.slice(0, -'.json'.length));
  } catch {
    return [];
  }
}

/** What the goal ledger hashes: the goal's own text, rules included, never its age. */
export function goalPlain(rec: GoalRecord): string {
  return [rec.goal, rec.done_criteria, rec.non_goals, rec.rules, goalSourceLine(rec)].filter(Boolean).join('\n');
}

/** The prompt hook's cut of a long criteria text (`cut` characters at a whole word, then the pointer); the full text without `cut`. */
export const GOAL_CUT_POINTER = ' (full: kg goal get)';
function cutLong(text: string, cut?: number): string {
  return cut !== undefined && text.length > cut ? cutAtWord(text, cut) + GOAL_CUT_POINTER : text;
}

/**
 * The goal as `hookBlock` items: `Goal:` (goal text, then `Done when:`, `Not in scope:` and `Source:` as list lines)
 * and `Rules:`. `now` adds the age after the source line; leave it out where the text is hashed.
 */
export function goalItems(rec: GoalRecord, now?: number, opts: { cut?: number; owner?: string } = {}): HookItem[] {
  const lines = opts.owner ? [opts.owner, rec.goal] : [rec.goal];
  if (rec.done_criteria) lines.push(`Done when: ${cutLong(rec.done_criteria, opts.cut)}`);
  if (rec.non_goals) lines.push(`Not in scope: ${cutLong(rec.non_goals, opts.cut)}`);
  lines.push(goalSourceLine(rec, now));
  const items: HookItem[] = [['Goal', lines.join('\n')]];
  if (rec.rules) items.push(['Rules', rec.rules]);
  return items;
}

/** The edit hook's one goal line: `Goal: ` plus the goal text, at most 160 bytes with the label. */
export const GOAL_LINE_MAX_BYTES = 160;
export function goalLineItem(rec: GoalRecord, ownerWord?: string): HookItem {
  const text = ownerWord ? `${ownerWord} ${oneLine(rec.goal)}` : oneLine(rec.goal);
  return ['Goal', cutBytes(text, GOAL_LINE_MAX_BYTES - Buffer.byteLength('Goal: ', 'utf-8'))];
}

/** spec 5.1: one source line rendered from `origin`, never from the goal text. */
export function goalSourceLine(rec: GoalRecord, now?: number): string {
  const o = rec.origin ?? { kind: 'agent' };
  let src: string;
  if (o.kind === 'manual') {
    src = 'typed at a terminal (kg goal set)';
  } else if (o.kind === 'epic') {
    src = `Epic ${rec.issue_ref ?? '?'} v${o.bead_version ?? '?'} (content ${(o.content_sha256 ?? '').slice(0, 8)})` +
      (o.packet ? `, packet ${o.packet}` : '');
  } else {
    src = 'set by agent, unverified (goal_set)';
  }
  return `Source: ${src}${now === undefined ? '' : `; ${goalAgeText(rec.set_at, now)}`}`;
}

export function goalAgeText(setAt: string, now: number): string {
  const ms = now - Date.parse(setAt);
  if (!Number.isFinite(ms) || ms < 60_000) return 'set just now';
  const min = Math.floor(ms / 60_000);
  if (min < 60) return `set ${min} minute${min === 1 ? '' : 's'} ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `set ${h} hour${h === 1 ? '' : 's'} ago`;
  const d = Math.floor(h / 24);
  return `set ${d} day${d === 1 ? '' : 's'} ago`;
}

/** The no-goal offer under `Check:`: both kinds of goal when a bead is anchored, else the bare call. */
export function noGoalOffer(ref?: string, title?: string): string {
  if (!ref) return 'no session goal: goal_set {goal, rules}';
  const goal = `${title?.trim() || `<title of ${ref}>`} (${ref})`;
  return `no session goal\nOne bead: goal_set {goal: ${JSON.stringify(goal)}, issue_ref: "${ref}"}\nSeveral beads: goal_set {goal, rules} without issue_ref`;
}

/**
 * The goal's bead differs from the anchor. The anchor hook runs only for the root itself ("you anchored");
 * prime cannot know who moved the shared, root-keyed anchor, so its text names the call that restores it.
 */
export function goalMismatchLine(goalRef: string, anchorRef: string, where: 'anchor' | 'prime' = 'anchor'): string {
  if (where === 'prime') {
    return `the goal belongs to bead ${goalRef}, this session is anchored on ${anchorRef}: ` +
      `state_set_context {current_issue: "${goalRef}"}, goal_clear, or goal_set for ${anchorRef}`;
  }
  return `the goal belongs to bead ${goalRef}, you anchored ${anchorRef}: goal_clear, or goal_set for ${anchorRef}`;
}

/** An umbrella goal that names beads but not the anchored one. */
export function goalDriftLine(ref: string): string {
  return `the goal does not name ${ref}: goal_set to add it, or go on`;
}

/** `goal ended: <ref> closed` or `goal ended: <reason>`, plus the rules the goal had. */
export function goalEndedLine(what: string, rules?: string): string {
  return `goal ended: ${what}${rules ? `. Its rules: ${rules}` : ''}`;
}

/** WT-2: `kg goal set` writes `manual` only when a person typed it (stdin is a terminal). */
export function originForCliSet(stdinIsTTY: boolean | undefined): GoalOrigin {
  return { kind: stdinIsTTY === true ? 'manual' : 'agent' };
}

/**
 * Item 39: at a bead close, end every goal file whose bead is the closed one or is closed in the sync folder, whoever
 * owns it (a teammate's goal is not read again once its session is gone, so no lazy check ever ends it). Exact refs only:
 * a step bead's close never ends the goal of its still open Epic. A goal with no `issue_ref`, or whose bead is not in the
 * sync folder, stays; with no readable sync folder only the closed bead's own goals go. One sync read for all goals.
 * Returns the archived session ids.
 */
export function endClosedBeadGoals(kgDir: string, closedRef: string): string[] {
  const goals: Array<{ sid: string; ref: string }> = [];
  for (const sid of listGoalSessions(kgDir)) {
    const ref = readGoal(kgDir, sid)?.issue_ref;
    if (ref) goals.push({ sid, ref });
  }
  if (goals.length === 0) return [];
  const beads = readBeadsFromSync(kgDir, [...new Set(goals.map((g) => g.ref))]);
  const ended: string[] = [];
  for (const { sid, ref } of goals) {
    if (ref !== closedRef && beads?.get(ref)?.status !== 'closed') continue;
    if (archiveGoal(kgDir, sid, `bead ${ref} closed`)) ended.push(sid);
  }
  return ended;
}

/** A step bead belongs to its Epic: goals and anchors compare the Epic, so anchoring a step is not a mismatch. */
export function beadFamily(ref: string): string {
  return epicOfStep(ref) ?? ref;
}

/** W3 (design 5.2): what the Epic does to the root's current goal. */
export type EpicGoalDecision = { action: 'write' } | { action: 'same' } | { action: 'keep'; line: string };

/**
 * No goal, or a goal for the same bead -> write (the Epic replaces an agent or manual goal,
 * and an older epic goal of other content or another packet). The same Epic again (same hash, and no
 * other packet named) -> same. A goal for another bead, or one tied to no bead, is kept (5.4).
 */
export function decideEpicGoal(
  current: GoalRecord | null,
  epic: { issue_ref: string; content_sha256: string; packet?: string },
  teammateId?: string,
): EpicGoalDecision {
  if (!current) return { action: 'write' };
  if (beadFamily(current.issue_ref ?? '') !== beadFamily(epic.issue_ref)) return { action: 'keep', line: epicGoalKeptLine(current, epic.issue_ref, teammateId) };
  const o = current.origin;
  if (o?.kind === 'epic' && o.content_sha256 === epic.content_sha256 && (epic.packet === undefined || epic.packet === o.packet)) {
    return { action: 'same' };
  }
  return { action: 'write' };
}

/** Whose goal a line talks about: a teammate's own goal says so (it is not the lead's session goal), any other session keeps `the session goal`. */
export function goalOwnerWords(teammateId?: string): string {
  return teammateId ? goalOwnerLine('own', teammateId) : 'the session goal';
}

/** Item 38: whose goal a pane teammate reads, with the full session id of the owner. */
export function goalOwnerLine(kind: 'lead' | 'own', id: string): string {
  return kind === 'lead' ? `the lead's goal (lead session ${id})` : `your own goal (teammate session ${id})`;
}

/** The line printed when the session's goal is kept (mech 2: names the ready calls). */
export function epicGoalKeptLine(current: GoalRecord, ref: string, teammateId?: string): string {
  const owner = current.issue_ref ? `belongs to bead ${current.issue_ref}` : 'is not tied to a bead';
  return `Goal kept: ${goalOwnerWords(teammateId)} ${owner}. To make the Epic ${ref} the goal: ` +
    `goal_clear {reason: "switching to ${ref}"}, then kg change new again.`;
}

// ============================================================
// Bead status from the sync folder (spec 5.5): a local read, no daemon.
// Measured 2026-12-09 on upcoz-mobile (3,102 files, 13 MB, read-only): one full scan with a
// plain-text prefilter takes 130-200 ms warm. Callers scan at most once per prime, once per
// anchor without a goal, and once per 10 minutes in pre-edit, so no index is kept (plan D1).
// ============================================================

export interface SyncBead {
  status: string;
  title: string;
  /** The bead's tags (`module:<id>` names its modules). */
  tags: string[];
}

/**
 * Beads by ref from `<kgDir>/sync/chunks/*.json`. A ref with no file is absent from the map.
 * Returns null (status unknown) when the folder is missing, empty or unreadable, or when a
 * file that names a wanted ref does not parse: unreadable is never treated as deleted.
 * Several files for one ref: the bead counts as closed only if every copy is closed.
 */
export function readBeadsFromSync(kgDir: string, refs: string[]): Map<string, SyncBead> | null {
  const dir = join(kgDir, 'sync', 'chunks');
  let files: string[];
  try {
    files = readdirSync(dir).filter((f) => f.endsWith('.json'));
  } catch {
    return null;
  }
  if (files.length === 0) return null;
  const wanted = new Set(refs.filter(Boolean));
  const found = new Map<string, SyncBead>();
  if (wanted.size === 0) return found;
  for (const f of files) {
    let text: string;
    try { text = readFileSync(join(dir, f), 'utf-8'); } catch { return null; }
    let named = false;
    for (const r of wanted) if (text.includes(r)) { named = true; break; }
    if (!named) continue;
    let o: { issue_ref?: string; issue_status?: string; summary?: string; tags?: unknown };
    try { o = JSON.parse(text); } catch { return null; }
    if (!o.issue_ref || !wanted.has(o.issue_ref)) continue;
    const prev = found.get(o.issue_ref);
    if (!prev || prev.status === 'closed') {
      found.set(o.issue_ref, { status: o.issue_status || 'open', title: o.summary ?? '', tags: Array.isArray(o.tags) ? o.tags.map(String) : [] });
    }
  }
  return found;
}

// ============================================================
// Named beads and the stale goal (knowle-qkylt3j BR-3, BR-4)
// ============================================================

export interface NamedBead { ref: string; closed: boolean }

/**
 * The beads a goal names: its `issue_ref`, and every full ref or 7-character id in the goal, done-when and rules
 * texts that is the ref, or the part after its last `-`, of a bead of this project's sync folder (one scan).
 * null = the sync folder is unreadable or empty: status unknown. A bead several files describe is closed only
 * when every copy is closed.
 */
export function namedBeads(goal: GoalRecord, kgDir: string): NamedBead[] | null {
  const text = [goal.goal, goal.done_criteria, goal.rules].filter(Boolean).join('\n').toLowerCase();
  const words = new Set((text.match(/[a-z0-9]+/g) ?? []).filter((w) => w.length === 7));
  const fulls = new Set(text.match(/(?<![a-z0-9])[a-z]+-[a-z0-9]{7}(?![a-z0-9])/g) ?? []);
  const issueRef = goal.issue_ref?.trim() ?? '';
  const dir = join(kgDir, 'sync', 'chunks');
  let files: string[];
  try { files = readdirSync(dir).filter((f) => f.endsWith('.json')); } catch { return null; }
  if (files.length === 0) return null;
  const needles = [...words, ...fulls];
  if (issueRef) needles.push(issueRef.toLowerCase());
  const found = new Map<string, boolean>();
  for (const f of files) {
    let body: string;
    try { body = readFileSync(join(dir, f), 'utf-8'); } catch { return null; }
    const lower = body.toLowerCase();
    if (!lower.includes('"issue_ref"') || !needles.some((n) => lower.includes(n))) continue;
    let o: { issue_ref?: string; issue_status?: string };
    try { o = JSON.parse(body); } catch { return null; }
    const ref = o.issue_ref;
    if (!ref || ref.includes('/')) continue;
    const low = ref.toLowerCase();
    const suffix = low.slice(low.lastIndexOf('-') + 1);
    if (!(low === issueRef.toLowerCase() || fulls.has(low) || words.has(suffix))) continue;
    const closed = o.issue_status === 'closed';
    found.set(ref, found.has(ref) ? found.get(ref)! && closed : closed);
  }
  if (issueRef && !found.has(issueRef)) found.set(issueRef, false);
  return [...found].map(([ref, closed]) => ({ ref, closed }));
}

/** The age text of the stale line: whole hours rounded down below 48 hours, whole days from there. */
export function staleAgeText(ms: number): string {
  const h = Math.floor(ms / 3_600_000);
  return h < 48 ? `goal set ${h} hours ago` : `goal set ${Math.floor(h / 24)} days ago`;
}

export const STALE_AGE_MS = 24 * 3_600_000;
const REFRESH = 'goal_set to refresh, or goal_clear';

function staleParts(rec: GoalRecord, named: NamedBead[] | null, now: number): { count: string; age: string; c: number; n: number } {
  const n = named?.length ?? 0;
  const c = named?.filter((b) => b.closed).length ?? 0;
  const count = n > 0 && c * 2 > n ? `${c} of ${n} named beads closed` : '';
  const ms = now - Date.parse(rec.set_at);
  const age = Number.isFinite(ms) && ms >= STALE_AGE_MS ? staleAgeText(ms) : '';
  return { count, age, c, n };
}

/**
 * The stale line of a full goal copy (no `Check:` label), or null: more than half of the named beads closed,
 * or the goal set 24 hours ago or more. An unparsable `set_at` skips the time test; a goal that names no bead
 * uses the time test only.
 */
export function staleLine(rec: GoalRecord, named: NamedBead[] | null, now: number): string | null {
  const { count, age } = staleParts(rec, named, now);
  if (!count && !age) return null;
  return `${[count, age].filter(Boolean).join(', ')}: ${REFRESH}`;
}

/** The close hook's count line for the lead's close of a named bead: bare when not stale, with the request when stale. */
export function closeCountLine(rec: GoalRecord, named: NamedBead[], now: number): string {
  const { count, age, c, n } = staleParts(rec, named, now);
  const base = `${c} of ${n} named beads closed`;
  if (!count && !age) return base;
  return `${[base, age].filter(Boolean).join(', ')}: ${REFRESH}`;
}

/**
 * spec 5.5 (mech 1): archive the goal when its bead is closed or absent in the sync folder.
 * `beads` lets a caller pass a map it already read (prime); undefined = read now; null = status
 * unknown, keep the goal. Returns the reason and the line to show, or null when the goal stays.
 */
export function endGoalIfBeadGone(
  kgDir: string,
  sessionId: string,
  goal: GoalRecord,
  beads?: Map<string, SyncBead> | null,
  now: number = Date.now(),
): { reason: string; line: string } | null {
  const ref = goal.issue_ref;
  if (!ref) return null;
  const map = beads === undefined ? readBeadsFromSync(kgDir, [ref]) : beads;
  if (!map) return null;
  const bead = map.get(ref);
  if (bead && bead.status !== 'closed') return null;
  // A bead created moments ago may not be exported to sync/chunks yet (debounced exporter):
  // "absent" is unknown for the first 60 s of the goal's life.
  if (!bead && now - Date.parse(goal.set_at) < 60_000) return null;
  const reason = bead ? `bead ${ref} closed` : `bead ${ref} not found`;
  if (!archiveGoal(kgDir, sessionId, reason)) return null;
  return {
    reason,
    line: bead
      ? `Goal ended: ${ref} is closed (seen in the sync folder).`
      : `Goal ended: ${ref} was not found in the sync folder.`,
  };
}

// WT-6: pre-edit re-checks the bead at most once per interval; the timestamp sits beside the
// injection ledger, keyed by the ROOT (one goal, one check). KG_GOAL_BEAD_CHECK_MS overrides
// the 10 minutes (tests use 0); it only changes how often a file is read.
export const DEFAULT_BEAD_CHECK_MS = 600_000;

export function beadCheckIntervalMs(): number {
  const v = Number.parseInt(process.env.KG_GOAL_BEAD_CHECK_MS ?? '', 10);
  return Number.isFinite(v) && v >= 0 ? v : DEFAULT_BEAD_CHECK_MS;
}

function beadCheckPath(kgDir: string, sessionId: string): string {
  return join(goalsDir(kgDir), '.checked', `${sanitizeSessionId(sessionId)}.json`);
}

export function readBeadCheck(kgDir: string, sessionId: string): number | null {
  try {
    const o = JSON.parse(readFileSync(beadCheckPath(kgDir, sessionId), 'utf-8')) as { ts?: unknown };
    return typeof o?.ts === 'number' ? o.ts : null;
  } catch {
    return null;
  }
}

export function writeBeadCheck(kgDir: string, sessionId: string, now: number): void {
  if (!sanitizeSessionId(sessionId)) return;
  try {
    mkdirSync(join(goalsDir(kgDir), '.checked'), { recursive: true });
    writeFileSync(beadCheckPath(kgDir, sessionId), JSON.stringify({ ts: now }), 'utf-8');
  } catch { /* a lost timestamp only means one extra check */ }
}

/** Pure: is the bead re-check due? */
export function beadCheckDue(last: number | null, now: number, intervalMs: number): boolean {
  return last === null || now - last >= intervalMs;
}

// ============================================================
// Goal injection ledger — when `kg context` re-injects the goal.
//
// Re-injecting an unchanged goal on every prompt only re-adds the same block to
// a context that already holds it (measured 2026-10-29: one session carried 130
// identical copies). The goal stays in context after SessionStart, so `kg context`
// re-injects it only when one of these holds:
//   - this session has no ledger entry yet
//   - the goal text changed (hash differs)
//   - the context shrank since the last injection (compact / clear / rewind)
//   - the context grew by >= KG_GOAL_REFRESH_TOKENS (default 100k) since then,
//     so the goal sits near the end of the context again (anti-drift)
//   - the context size cannot be measured (fail-open: old behavior)
// KG_GOAL_EVERY_TURN=1 restores injection on every prompt. The ledger is keyed
// by the session's OWN id (not the root): teammates share the root's goal but
// each has its own context.
// ============================================================

export const DEFAULT_GOAL_REFRESH_TOKENS = 100_000;

export interface GoalInjection {
  hash: string;
  ctx_tokens: number;
  ts: string;
  /** The goal key the injection showed (item 40); a record of the old code has none. */
  key?: string;
}

export function goalHash(block: string): string {
  return createHash('sha256').update(block).digest('hex').slice(0, 16);
}

function injectionPath(kgDir: string, sessionId: string): string {
  return join(goalsDir(kgDir), '.injected', `${sanitizeSessionId(sessionId)}.json`);
}

/** Last recorded goal injection for a session, or null. Never throws. */
export function readInjection(kgDir: string, sessionId: string): GoalInjection | null {
  if (!sanitizeSessionId(sessionId)) return null;
  try {
    const p = injectionPath(kgDir, sessionId);
    if (!existsSync(p)) return null;
    const rec = JSON.parse(readFileSync(p, 'utf-8')) as GoalInjection;
    return typeof rec?.hash === 'string' && typeof rec?.ctx_tokens === 'number' ? rec : null;
  } catch {
    return null;
  }
}

/** Record a goal injection. Never throws (a lost record only means one extra injection). */
export function writeInjection(kgDir: string, sessionId: string, hash: string, ctxTokens: number | null, key?: string): void {
  if (!sanitizeSessionId(sessionId)) return;
  try {
    mkdirSync(join(goalsDir(kgDir), '.injected'), { recursive: true });
    const rec: GoalInjection = { hash, ctx_tokens: ctxTokens ?? 0, ts: new Date().toISOString(), ...(key ? { key } : {}) };
    writeFileSync(injectionPath(kgDir, sessionId), JSON.stringify(rec), 'utf-8');
  } catch {
    /* ignore */
  }
}

/**
 * Context size of the session's latest request (input + cache read + cache write
 * of the last assistant usage in the transcript). 0 when the transcript does not
 * exist yet or has no request; null when it cannot be read (or no path given).
 */
export function lastContextTokens(transcriptPath: string | undefined): number | null {
  if (!transcriptPath) return null;
  if (!existsSync(transcriptPath)) return 0;
  let fd: number | null = null;
  try {
    fd = openSync(transcriptPath, 'r');
    const size = fstatSync(fd).size;
    const len = Math.min(size, 2_000_000);
    const buf = Buffer.alloc(len);
    readSync(fd, buf, 0, len, size - len);
    const lines = buf.toString('utf-8').split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i];
      if (!line.includes('"usage"')) continue;
      try {
        const row = JSON.parse(line);
        const u = row?.type === 'assistant' ? row.message?.usage : null;
        if (u) {
          return (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
        }
      } catch {
        /* partial first line of the tail window */
      }
    }
    return 0;
  } catch {
    return null;
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

/** Pure decision: should `kg context` inject the goal this prompt? */
export function shouldInjectGoal(
  prev: GoalInjection | null,
  hash: string,
  ctxTokens: number | null,
  refreshTokens: number = DEFAULT_GOAL_REFRESH_TOKENS,
): boolean {
  if (!prev || prev.hash !== hash || ctxTokens === null) return true;
  if (ctxTokens < prev.ctx_tokens) return true;
  return ctxTokens - prev.ctx_tokens >= refreshTokens;
}

/**
 * Item 40: true when the only reason a prompt is due is that the goal a teammate reads (its root's) changed: the same goal
 * key as the last showing, a different hash, a measured context that did not shrink and grew by less than the refresh amount.
 * Then one pointer line is enough; the full goal comes back at the refresh amount, counted from the last full showing.
 */
export function leadGoalChangedOnly(
  prev: GoalInjection | null,
  key: string,
  hash: string,
  ctxTokens: number | null,
  refreshTokens: number = DEFAULT_GOAL_REFRESH_TOKENS,
): boolean {
  return !!prev && prev.key === key && prev.hash !== hash && ctxTokens !== null
    && ctxTokens >= prev.ctx_tokens && ctxTokens - prev.ctx_tokens < refreshTokens;
}

/** Refresh threshold from KG_GOAL_REFRESH_TOKENS (positive integer), else the default. */
export function goalRefreshTokens(): number {
  const v = Number.parseInt(process.env.KG_GOAL_REFRESH_TOKENS ?? '', 10);
  return Number.isFinite(v) && v > 0 ? v : DEFAULT_GOAL_REFRESH_TOKENS;
}
