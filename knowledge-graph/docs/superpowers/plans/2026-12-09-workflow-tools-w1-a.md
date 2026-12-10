# Workflow tools W1, part A (builder 1): goal store, goal tools, `kg goal` hooks, prime, doctor

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Read the index first: `docs/superpowers/plans/2026-12-09-workflow-tools-w1.md` (global rules, decisions D1-D16, Task 0). Task 0 must be done (re-anchor check passed, `scripts/fake-ollama.ts` exists) before A1.

Order inside this part: A1 -> A2 -> A3 -> A4 -> A5 -> A6. A6 also waits for part B's B1 (it appends to `scripts/workflow-hooks-test.ts`, which B1 creates). Every quoted "current code" below is the code AFTER TR1 landed (`discoverProject(cliStartDir())`, not `process.cwd()`). Find each edit by the function name and the quoted snippet, never by line number.

---

### Task A1: the goal record (origin, `issue_ref`, archive, source line, sync-folder bead read)

**Files:**
- Modify: `src/goal-store.ts`
- Modify: `scripts/goal-test.ts` (Part A)

- [ ] **Step 1: Write the failing tests (Part A of `scripts/goal-test.ts`)**

(a) In the import block from `'../src/goal-store.js'`, replace the line `  deleteGoal,` with:
```ts
  archiveGoal,
  takeLastEnding,
  goalSourceLine,
  goalAgeText,
  goalSetCallLine,
  goalMismatchLine,
  originForCliSet,
  readBeadsFromSync,
  endGoalIfBeadGone,
  beadCheckDue,
  GOAL_NOT_CHANGED_LINE,
```
and add `readdirSync,` and `readFileSync,` to the `fs` import list (after `rmSync,`).

(b) Add this helper after `function makeTempProject()` (it is used by Part A and later parts):
```ts
/** Write one bead's sync file the way the exporter does (pretty JSON, issue_ref + issue_status + summary). */
function writeSyncBead(kgDir: string, ref: string, status: string, title: string): void {
  const dir = join(kgDir, 'sync', 'chunks');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `sync-${ref}.json`), JSON.stringify({
    attachment_refs: [], blocked_by: [], category: 'issue', content: title, domain: 'goal-test',
    entities: [], importance: 'medium', issue_priority: 'p2', issue_ref: ref, issue_status: status,
    keywords: ['goal', 'test'], layer: 'core-knowledge', lifecycle: 'active', source: '', summary: title,
    sync_id: `sync-${ref}`, tags: [], version: 1,
    created_at: '2026-12-09T00:00:00.000Z', updated_at: '2026-12-09T00:00:00.000Z',
  }, null, 2), 'utf-8');
}

/** Files under <kgDir>/state/goals/.archive for one session (sorted). */
function archivesOf(kgDir: string, sid: string): string[] {
  try { return readdirSync(join(kgDir, 'state', 'goals', '.archive')).filter((f) => f.startsWith(`${sid}-`)).sort(); }
  catch { return []; }
}
```

(c) In `partA()`, replace the whole `// delete` block:
```ts
  // delete
  assert(deleteGoal(kgDir, 'S1') === true, 'deleteGoal removes an existing goal');
  assert(readGoal(kgDir, 'S1') === null, 'deleted goal reads back null');
  assert(deleteGoal(kgDir, 'S1') === false, 'deleteGoal on missing returns false');
```
with:
```ts
  // archive (spec 5.3: a goal never just disappears)
  const ended = archiveGoal(kgDir, 'S1', 'done');
  assert(ended?.end_reason === 'done' && !!ended?.ended_at, 'archiveGoal returns the record with end_reason + ended_at');
  assert(readGoal(kgDir, 'S1') === null, 'an archived goal reads back null');
  assert(archivesOf(kgDir, 'S1').length >= 1, 'archiveGoal writes .archive/S1-<time>.json');
  assert(archiveGoal(kgDir, 'S1', 'again') === null, 'archiveGoal on a missing goal returns null');
```

(d) At the end of `partA()`, just before `rmSync(join(kgDir, '..'), { recursive: true, force: true });`, add:
```ts
  // ---- W1: origin (WT-2), issue_ref, replace archives, last ending, lines, sync read, throttle ----
  writeFileSync(goalFilePath(kgDir, 'OLD'), JSON.stringify({ goal: 'legacy', session_id: 'OLD', set_at: 't' }), 'utf-8');
  assert(readGoal(kgDir, 'OLD')?.origin?.kind === 'agent', 'WT-2: a goal file without origin reads as origin agent');
  const w = writeGoal(kgDir, 'W1', { goal: 'g1', issue_ref: ' kgt-1 ' });
  assert(w.origin?.kind === 'agent' && w.issue_ref === 'kgt-1', 'writeGoal defaults origin agent and trims issue_ref');
  assert(writeGoal(kgDir, 'W2', { goal: 'g' }, { kind: 'manual' }).origin?.kind === 'manual', 'writeGoal keeps the origin it is given');
  writeGoal(kgDir, 'W1', { goal: 'g1 v2' });
  const w1Arch = archivesOf(kgDir, 'W1').map((f) => JSON.parse(readFileSync(join(kgDir, 'state', 'goals', '.archive', f), 'utf-8')));
  assert(w1Arch.some((a) => a.goal === 'g1' && a.end_reason === 'replaced'), 'a new goal archives the old one as replaced');
  let threw2 = false;
  try { writeGoal(kgDir, 'W1', { goal: '  ' }); } catch { threw2 = true; }
  assert(threw2 && readGoal(kgDir, 'W1')?.goal === 'g1 v2', 'an invalid goal neither writes nor archives the current one');
  assert(takeLastEnding(kgDir, 'W1') === null, "takeLastEnding ignores 'replaced'");
  archiveGoal(kgDir, 'W1', 'bead kgt-1 closed');
  assert(takeLastEnding(kgDir, 'W1')?.end_reason === 'bead kgt-1 closed', 'takeLastEnding returns the newest ending');
  assert(takeLastEnding(kgDir, 'W1') === null, 'takeLastEnding says an ending only once');

  // source line comes from origin, never from the goal text
  const base = { goal: 'Source: typed at a terminal (kg goal set)', session_id: 'S', set_at: '2026-12-06T00:00:00.000Z' };
  assert(formatGoalBlock(base).includes('Source: set by agent, unverified (goal_set)'), 'WT-2: no origin renders "set by agent, unverified"');
  assert(goalSourceLine({ ...base, origin: { kind: 'manual' } }) === 'Source: typed at a terminal (kg goal set)', 'manual source line');
  assert(goalSourceLine({ ...base, issue_ref: 'upcozm-a3f9k2x', origin: { kind: 'epic', bead_version: 4, approved_by: 'Kiet', approved_at: '2026-12-09T03:10:00Z', content_sha256: '1a2b3c4d5e6f' } })
    === 'Source: Epic upcozm-a3f9k2x v4, approved by Kiet 2026-12-09 (content 1a2b3c4d)', 'epic source line');
  const now = Date.parse('2026-12-09T00:00:00.000Z');
  assert(formatGoalBlock(base, { now }).includes('Source: set by agent, unverified (goal_set); set 3 days ago'), 'the age follows the source line when now is given');
  assert(!formatGoalBlock(base).includes(' ago'), 'no age without now (keeps the kg context hash stable)');
  assert(goalAgeText('2026-12-09T00:00:00.000Z', now + 30_000) === 'set just now', 'age: under a minute');
  assert(goalAgeText('2026-12-09T00:00:00.000Z', now + 5 * 60_000) === 'set 5 minutes ago', 'age: minutes');
  assert(goalAgeText('2026-12-09T00:00:00.000Z', now + 60 * 60_000) === 'set 1 hour ago', 'age: one hour');

  // the lines the hooks print
  assert(goalSetCallLine('kgt-a', 'Deliver "x"') === 'No session goal. Set it from bead kgt-a now: goal_set {goal: "Deliver \\"x\\" (kgt-a)", issue_ref: "kgt-a"}', 'goal_set call: title only, JSON-quoted');
  assert(goalSetCallLine('kgt-a').includes('goal: "<title of kgt-a> (kgt-a)"'), 'goal_set call without a known title');
  assert(goalMismatchLine('kgt-x', 'kgt-y') === 'The goal belongs to bead kgt-x, you anchored kgt-y: goal_clear, or goal_set for kgt-y.', 'mismatch line (anchor hook)');
  assert(goalMismatchLine('kgt-x', 'kgt-y', 'prime').includes('state_set_context {current_issue: "kgt-x"}'), 'mismatch line (prime) names the restore call');
  assert(GOAL_NOT_CHANGED_LINE === 'Goal not changed: the session goal belongs to the lead session; ask the lead to call goal_set or goal_clear.', 'refusal line text');
  assert(originForCliSet(true).kind === 'manual' && originForCliSet(false).kind === 'agent' && originForCliSet(undefined).kind === 'agent', 'WT-2: manual only with a TTY on stdin');

  // bead status from the sync folder (no daemon)
  assert(readBeadsFromSync(kgDir, ['kgt-1']) === null, 'no sync/chunks folder -> null (status unknown)');
  writeSyncBead(kgDir, 'kgt-open', 'open', 'Open bead');
  writeSyncBead(kgDir, 'kgt-shut', 'closed', 'Shut bead');
  writeFileSync(join(kgDir, 'sync', 'chunks', 'other.json'), JSON.stringify({ content: 'mentions kgt-gone in text only', summary: 'x' }), 'utf-8');
  const beads = readBeadsFromSync(kgDir, ['kgt-open', 'kgt-shut', 'kgt-gone']);
  assert(beads?.get('kgt-open')?.status === 'open' && beads?.get('kgt-open')?.title === 'Open bead', 'reads status + title by issue_ref');
  assert(beads?.get('kgt-shut')?.status === 'closed', 'reads a closed bead');
  assert(beads !== null && !beads.has('kgt-gone'), 'a ref named only in text is not a bead (absent)');
  writeFileSync(join(kgDir, 'sync', 'chunks', 'dup.json'), JSON.stringify({ issue_ref: 'kgt-shut', issue_status: 'open', summary: 'Shut bead' }), 'utf-8');
  assert(readBeadsFromSync(kgDir, ['kgt-shut'])?.get('kgt-shut')?.status === 'open', 'two files for one ref: closed only if every copy is closed');
  writeFileSync(join(kgDir, 'sync', 'chunks', 'broken.json'), '<<<<<<< kgt-open', 'utf-8');
  assert(readBeadsFromSync(kgDir, ['kgt-open']) === null, 'an unparseable file naming the ref -> null (never treat unreadable as gone)');
  rmSync(join(kgDir, 'sync', 'chunks', 'broken.json'));
  rmSync(join(kgDir, 'sync', 'chunks', 'dup.json'));

  writeGoal(kgDir, 'E1', { goal: 'e1', issue_ref: 'kgt-open' });
  assert(endGoalIfBeadGone(kgDir, 'E1', readGoal(kgDir, 'E1')!) === null && readGoal(kgDir, 'E1') !== null, 'open bead: goal kept');
  writeGoal(kgDir, 'E2', { goal: 'e2', issue_ref: 'kgt-shut' });
  const e2 = endGoalIfBeadGone(kgDir, 'E2', readGoal(kgDir, 'E2')!);
  assert(e2?.reason === 'bead kgt-shut closed' && e2?.line === 'Goal ended: kgt-shut is closed (seen in the sync folder).' && readGoal(kgDir, 'E2') === null, 'closed bead: goal archived with the line');
  writeGoal(kgDir, 'E3', { goal: 'e3', issue_ref: 'kgt-gone' });
  assert(endGoalIfBeadGone(kgDir, 'E3', readGoal(kgDir, 'E3')!)?.reason === 'bead kgt-gone not found', 'absent bead: goal archived (bead not found)');
  writeGoal(kgDir, 'E4', { goal: 'e4', issue_ref: 'kgt-shut' });
  assert(endGoalIfBeadGone(kgDir, 'E4', readGoal(kgDir, 'E4')!, null) === null && readGoal(kgDir, 'E4') !== null, 'status unknown (null map): goal kept');

  // WT-6 throttle with an injected clock
  assert(beadCheckDue(null, now, 600_000) === true, 'never checked -> due');
  assert(beadCheckDue(now - 599_999, now, 600_000) === false, 'checked under 10 minutes ago -> not due');
  assert(beadCheckDue(now - 600_000, now, 600_000) === true, 'checked 10 minutes ago -> due');
```

- [ ] **Step 2: Run, see it fail**

Run: `npx tsx scripts/goal-test.ts 2>&1 | tail -5`
Expected: a crash `SyntaxError: The requested module '../src/goal-store.js' does not provide an export named 'archiveGoal'` (or the first missing name).

- [ ] **Step 3: Implement in `src/goal-store.ts`**

(a) Replace the two interfaces
```ts
export interface GoalRecord {
  goal: string;
  done_criteria?: string;
  non_goals?: string;
  session_id: string;
  set_at: string;
}

export interface GoalInput {
  goal: string;
  done_criteria?: string;
  non_goals?: string;
}
```
with:
```ts
/** Who set a goal (workflow-tools spec 5.1, WT-2). Never written from an agent's claim about a person. */
export type GoalOriginKind = 'agent' | 'manual' | 'epic';

export interface GoalOrigin {
  kind: GoalOriginKind;
  /** `epic` only (written by W3 from a valid approval). */
  bead_version?: number;
  content_sha256?: string;
  approved_by?: string;
  approved_at?: string;
  packet?: string;
}

export interface GoalRecord {
  goal: string;
  done_criteria?: string;
  non_goals?: string;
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
```

(b) In `normalizeGoalInput`, replace
```ts
  const non = (input.non_goals ?? '').trim();
  return {
    goal,
    ...(done ? { done_criteria: done } : {}),
    ...(non ? { non_goals: non } : {}),
  };
```
with:
```ts
  const non = (input.non_goals ?? '').trim();
  const ref = (input.issue_ref ?? '').trim();
  return {
    goal,
    ...(done ? { done_criteria: done } : {}),
    ...(non ? { non_goals: non } : {}),
    ...(ref ? { issue_ref: ref } : {}),
  };
```

(c) In `readGoal`, replace `    return parsed;` with:
```ts
    // WT-2: an old file without origin reads as `agent` (the label that claims least).
    return { ...parsed, origin: parsed.origin?.kind ? parsed.origin : { kind: 'agent' } };
```

(d) Replace the whole `writeGoal` function and the whole `deleteGoal` function (from `/** Write (overwrite) a session's goal file. Latest-wins. Returns the stored record. */` to the closing `}` of `deleteGoal`) with:
```ts
/**
 * Write a session's goal file. Latest wins: an existing goal is archived first as `replaced`
 * (spec 5.3). The input is validated before anything is archived. Returns the stored record.
 */
export function writeGoal(
  kgDir: string,
  sessionId: string,
  input: GoalInput,
  origin: GoalOrigin = { kind: 'agent' },
): GoalRecord {
  const s = sanitizeSessionId(sessionId);
  if (!s) throw new Error('writeGoal: empty/invalid session_id');
  const normalized = normalizeGoalInput(input);
  if (readGoal(kgDir, s)) archiveGoal(kgDir, s, 'replaced');
  const record: GoalRecord = {
    ...normalized,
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

/**
 * The newest ending of a session's goal not yet reported (`replaced` never counts), so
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
        if (rec.session_id !== s || rec.reported || rec.end_reason === 'replaced') continue;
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
```
(`existsSync`, `unlinkSync`, `readdirSync` are already imported.)

(e) Replace the whole `formatGoalBlock` function with:
```ts
/**
 * Render the goal as the markdown block that gets injected into context.
 * `antiDrift` appends the strongest reminder (pre-edit path). `now` adds the age after the
 * source line; leave it out where the block is hashed (`kg context`'s injection ledger), so
 * the hash does not change as the goal ages.
 */
export function formatGoalBlock(rec: GoalRecord, opts?: { antiDrift?: boolean; now?: number }): string {
  const lines: string[] = [];
  lines.push('## 🎯 SESSION GOAL — stay on target');
  lines.push(rec.goal);
  if (rec.done_criteria) lines.push(`Done when: ${rec.done_criteria}`);
  if (rec.non_goals) lines.push(`Not in scope: ${rec.non_goals}`);
  lines.push(goalSourceLine(rec, opts?.now));
  if (opts?.antiDrift) {
    lines.push('');
    lines.push(
      'CHECK BEFORE PROCEEDING: if the change you are about to make drifts from this goal, ' +
        'stop and reconsider — or reconfirm with the user before continuing.',
    );
  }
  return lines.join('\n');
}

/** spec 5.1: one source line rendered from `origin`, never from the goal text. */
export function goalSourceLine(rec: GoalRecord, now?: number): string {
  const o = rec.origin ?? { kind: 'agent' };
  let src: string;
  if (o.kind === 'manual') {
    src = 'typed at a terminal (kg goal set)';
  } else if (o.kind === 'epic') {
    src = `Epic ${rec.issue_ref ?? '?'} v${o.bead_version ?? '?'}, approved by ${o.approved_by ?? '?'} ` +
      `${(o.approved_at ?? '').slice(0, 10)} (content ${(o.content_sha256 ?? '').slice(0, 8)})`;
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

/** spec 5.2 (WT-11, title only in W1): the ready call printed when a root anchors a bead without a goal. */
export function goalSetCallLine(ref: string, title?: string): string {
  const goal = `${title?.trim() || `<title of ${ref}>`} (${ref})`;
  return `No session goal. Set it from bead ${ref} now: goal_set {goal: ${JSON.stringify(goal)}, issue_ref: "${ref}"}`;
}

/**
 * spec 5.3: the goal's bead differs from the anchor. The anchor hook runs only for the root
 * itself ("you anchored"); prime cannot know who moved the shared, root-keyed anchor, so its
 * text says so and names the call that restores it (plan decision D2).
 */
export function goalMismatchLine(goalRef: string, anchorRef: string, where: 'anchor' | 'prime' = 'anchor'): string {
  if (where === 'prime') {
    return `The goal belongs to bead ${goalRef}, but this session is anchored on ${anchorRef} ` +
      `(a subagent or teammate may have moved the shared anchor): state_set_context {current_issue: "${goalRef}"} ` +
      `to restore it, goal_clear, or goal_set for ${anchorRef}.`;
  }
  return `The goal belongs to bead ${goalRef}, you anchored ${anchorRef}: goal_clear, or goal_set for ${anchorRef}.`;
}

/** WT-2: `kg goal set` writes `manual` only when a person typed it (stdin is a terminal). */
export function originForCliSet(stdinIsTTY: boolean | undefined): GoalOrigin {
  return { kind: stdinIsTTY === true ? 'manual' : 'agent' };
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
    let o: { issue_ref?: string; issue_status?: string; summary?: string };
    try { o = JSON.parse(text); } catch { return null; }
    if (!o.issue_ref || !wanted.has(o.issue_ref)) continue;
    const prev = found.get(o.issue_ref);
    if (!prev || prev.status === 'closed') {
      found.set(o.issue_ref, { status: o.issue_status || 'open', title: o.summary ?? '' });
    }
  }
  return found;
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
): { reason: string; line: string } | null {
  const ref = goal.issue_ref;
  if (!ref) return null;
  const map = beads === undefined ? readBeadsFromSync(kgDir, [ref]) : beads;
  if (!map) return null;
  const bead = map.get(ref);
  if (bead && bead.status !== 'closed') return null;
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
```

(f) `src/cli.ts` still imports `deleteGoal`; that compile error is fixed in A3. To type-check this task alone, run tsx (no type check) only.

- [ ] **Step 4: Run, see it pass**

Run: `npx tsx scripts/goal-test.ts 2>&1 | grep -E "❌|Part A|passed"`
Expected: no `❌` line inside Part A. (Part B runs the OLD `dist/`; ignore its lines until A3 rebuilds.)

- [ ] **Step 5: No commit.**

---

### Task A2: `goal_clear` tool and `goal_set.issue_ref` (handler and MCP registration)

**Files:**
- Modify: `src/tools/goal.ts`, `src/client.ts`
- Modify: `scripts/goal-test.ts` (Part A)

The daemon route (`case 'goal_clear'`) is part B's B2 (it owns `src/daemon.ts`). Until B2 lands, an MCP `goal_clear` call answers `Unknown method`: expected.

- [ ] **Step 1: Failing test.** In `scripts/goal-test.ts` add the import
```ts
import { handleGoalSet, handleGoalClear } from '../src/tools/goal.js';
```
and at the end of `partA()` (before the `rmSync` line):
```ts
  // goal tools (validate-and-echo; the bind hook writes)
  assert(handleGoalSet({ goal: ' g ', issue_ref: ' kgt-9 ' }).goal.issue_ref === 'kgt-9', 'goal_set echoes issue_ref');
  assert(!/after the user confirms|propose\+confirm/i.test(handleGoalSet({ goal: 'g' }).note), 'WT-2: goal_set note no longer asks for user confirmation');
  assert(handleGoalClear({ reason: ' done ' }).reason === 'done', 'goal_clear trims the reason');
  let threw3 = false;
  try { handleGoalClear({ reason: '  ' }); } catch { threw3 = true; }
  assert(threw3, 'goal_clear needs a reason');
```

- [ ] **Step 2: Run, see it fail.** `npx tsx scripts/goal-test.ts 2>&1 | tail -3` -> `does not provide an export named 'handleGoalClear'`.

- [ ] **Step 3: `src/tools/goal.ts`.** Replace the whole `handleGoalSet` function with:
```ts
export function handleGoalSet(input: GoalInput): GoalSetResult {
  const normalized = normalizeGoalInput(input);
  return {
    ok: true,
    goal: normalized,
    note:
      'Session goal recorded by the kg goal bind hook as "set by agent, unverified". It is injected at session ' +
      'start, periodically, before file edits and after compaction. With issue_ref it ends by itself when that ' +
      'bead closes; end a finished goal with goal_clear. A subagent or teammate cannot change it: the goal ' +
      'belongs to the lead session.',
  };
}

export interface GoalClearResult {
  ok: true;
  reason: string;
  note: string;
}

/** goal_clear (spec 5.6): validate-and-echo; the `kg goal bind` hook archives the goal. */
export function handleGoalClear(input: { reason?: string }): GoalClearResult {
  const reason = (input.reason ?? '').trim();
  if (!reason) throw new Error('reason is required and cannot be empty');
  return {
    ok: true,
    reason,
    note: "The kg goal bind hook archives this session's goal with this reason. A subagent's or teammate's call is refused: the goal belongs to the lead session.",
  };
}
```

- [ ] **Step 4: `src/client.ts`.** Replace the `goal_set` registration
```ts
  proxyTool(
    'goal_set',
    "Record THIS session's goal — a short north star that is auto-injected into context at session start, periodically, before file edits, and after compaction, so you do not drift. Set it ONLY after proposing the goal to the user and getting their confirmation (a wrong goal kept in context amplifies drift). Latest call wins (overwrite). Keep it short and outcome-focused. Do NOT call speculatively; a session may legitimately have no goal.",
    {
      goal: z.string().min(1).describe('The session objective — one short, outcome-focused sentence (the north star). No hard length cap, but keep it short — it is re-injected periodically.'),
      done_criteria: z.string().optional().describe('How you will know the goal is achieved (optional)'),
      non_goals: z.string().optional().describe('Explicitly out-of-scope, to fight scope drift (optional)'),
    },
    'goal_set',
  );
```
with:
```ts
  proxyTool(
    'goal_set',
    "Set THIS session's goal: a short north star injected at session start, periodically, before file edits and after compaction, so you do not drift. It is stored as \"set by agent, unverified\". Pass issue_ref when the goal serves a bead: the goal then ends by itself when that bead closes. End a finished goal with goal_clear. Only the lead (root) session sets it: a subagent's or teammate's call is refused, the goal belongs to the lead. Latest call wins. When anchoring a bead prints a ready goal_set call, make it.",
    {
      goal: z.string().min(1).describe('The session objective — one short, outcome-focused sentence (the north star). No hard length cap, but keep it short — it is re-injected periodically.'),
      done_criteria: z.string().optional().describe('How you will know the goal is achieved (optional)'),
      non_goals: z.string().optional().describe('Explicitly out-of-scope, to fight scope drift (optional)'),
      issue_ref: z.string().optional().describe('The bead this goal serves (e.g. upcozm-a3f9k2x); closing that bead ends the goal'),
    },
    'goal_set',
  );

  proxyTool(
    'goal_clear',
    "End THIS session's goal when it is done or no longer applies; it is archived with your reason and no longer injected. A goal with issue_ref also ends by itself when its bead closes. Only the lead (root) session clears it: a subagent's or teammate's call is refused.",
    {
      reason: z.string().min(1).describe('Why the goal ends, e.g. "done" or "objective changed"'),
    },
    'goal_clear',
  );
```

- [ ] **Step 5: Run.** `npx tsx scripts/goal-test.ts 2>&1 | grep -E "❌|goal_(set|clear)"` -> only `✅` lines for the new cases. `grep -c "^  proxyTool(" src/client.ts` -> `43` (43 + `session_list` + `session_update` = 45 tools).

- [ ] **Step 6: No commit.**

---

### Task A3: `kg goal bind` (origin `agent`, `goal_clear`, root only), `kg goal set` by TTY, `kg goal clear` archives

**Files:**
- Modify: `src/cli.ts` (imports, `runGoal`, `parseGoalFlags`, new helpers after `rootOf`)
- Modify: `scripts/goal-test.ts` (new Part W), `scripts/session-test.ts` (the teammate bind case)

- [ ] **Step 1: Failing tests.**

(a) `scripts/goal-test.ts`: add `spawnSync` to the `child_process` import (`import { execFileSync, spawnSync } from 'child_process';`) and add after `runCli`:
```ts
/** Like runCli but never throws: { code, out, err }. */
function runCliRaw(args: string[], stdin: string, cwd: string, env: Record<string, string> = {}): { code: number; out: string; err: string } {
  const r = spawnSync(process.execPath, [cliJs, ...args], {
    input: stdin, cwd, encoding: 'utf-8',
    env: { ...process.env, KG_SESSIONS_DIR: join(cwd, '.sessions'), CLAUDE_PROJECT_DIR: cwd, ...env },
  });
  return { code: r.status ?? -1, out: r.stdout ?? '', err: r.stderr ?? '' };
}

/** additionalContext of the last hook JSON line on stdout, '' when none. */
function hookText(out: string): string {
  const line = out.trim().split('\n').filter((l) => l.startsWith('{')).pop();
  if (!line) return '';
  try { return JSON.parse(line).hookSpecificOutput?.additionalContext ?? ''; } catch { return ''; }
}

/** An MCP tool_response holding the KG envelope, as Claude Code passes it to PostToolUse. */
function envelope(ok: boolean, data: unknown = null): unknown {
  return [{ type: 'text', text: JSON.stringify(ok ? { ok: true, data } : { ok: false, error: { code: 'not_found', message: 'x' } }) }];
}
```

(b) Add a new function after `partB()`:
```ts
// ============================================================
// Part W — W1 goal lifecycle through the built CLI (no daemon)
// ============================================================
function partW(): void {
  console.error('\nPart W — W1 goal lifecycle hooks (integration, no daemon)');
  if (!existsSync(cliJs)) { assert(false, 'dist/cli.js exists (run npm run build)'); return; }
  const proj = makeTempProject();
  const kgDir = join(proj, '.knowledge-graph');
  const bind = (payload: Record<string, unknown>) => runCliRaw(['goal', 'bind'], JSON.stringify(payload), proj);

  // WT-2: bind writes origin agent, ignores an origin in the input, keeps issue_ref
  bind({ session_id: 'R1', tool_name: 'mcp__knowledge-graph__goal_set', tool_input: { goal: 'root goal', issue_ref: 'kgt-r1', origin: { kind: 'manual' } } });
  assert(readGoal(kgDir, 'R1')?.origin?.kind === 'agent', 'WT-2: bind writes origin agent even when tool_input carries an origin');
  assert(readGoal(kgDir, 'R1')?.issue_ref === 'kgt-r1', 'bind stores issue_ref');

  // WT-1: a subagent (agent_id) is refused, the goal file is unchanged, the line reaches the model
  const sub = bind({ session_id: 'R1', agent_id: 'agent-7', tool_name: 'mcp__knowledge-graph__goal_set', tool_input: { goal: 'subagent goal' } });
  assert(readGoal(kgDir, 'R1')?.goal === 'root goal', 'WT-1: bind with agent_id does not change the goal');
  assert(hookText(sub.out) === GOAL_NOT_CHANGED_LINE && sub.out.includes('"hookEventName":"PostToolUse"'), 'WT-1: the refusal is PostToolUse additionalContext naming the lead');
  const subClear = bind({ session_id: 'R1', agent_id: 'agent-7', tool_name: 'mcp__knowledge-graph__goal_clear', tool_input: { reason: 'done' } });
  assert(readGoal(kgDir, 'R1')?.goal === 'root goal' && hookText(subClear.out) === GOAL_NOT_CHANGED_LINE, 'WT-1: goal_clear with agent_id is refused');

  // WT-1: a pane teammate (dictionary parent_id) is refused too
  runCliRaw(['session', 'set', 'T1', 'parent_id=R1'], '', proj);
  const tm = bind({ session_id: 'T1', tool_name: 'mcp__knowledge-graph__goal_set', tool_input: { goal: 'teammate goal' } });
  assert(readGoal(kgDir, 'R1')?.goal === 'root goal' && hookText(tm.out) === GOAL_NOT_CHANGED_LINE, 'WT-1: bind from a parent_id session is refused');
  bind({ session_id: 'T1', tool_name: 'mcp__knowledge-graph__goal_clear', tool_input: { reason: 'x' } });
  assert(readGoal(kgDir, 'R1')?.goal === 'root goal', 'WT-1: goal_clear from a parent_id session is refused');

  // goal_clear from the root archives with the reason
  bind({ session_id: 'R1', tool_name: 'mcp__knowledge-graph__goal_clear', tool_input: { reason: 'done' } });
  assert(readGoal(kgDir, 'R1') === null, 'goal_clear through bind (root) ends the goal');
  const r1Arch = archivesOf(kgDir, 'R1').map((f) => JSON.parse(readFileSync(join(kgDir, 'state', 'goals', '.archive', f), 'utf-8')));
  assert(r1Arch.some((a) => a.end_reason === 'done' && a.goal === 'root goal'), 'goal_clear archives with its reason');

  // WT-2: kg goal set — a pipe (an agent's Bash) writes agent; a terminal writes manual
  runCliRaw(['goal', 'set', '--session', 'C1', 'piped goal'], '', proj);
  assert(readGoal(kgDir, 'C1')?.origin?.kind === 'agent', 'WT-2: kg goal set without a TTY writes origin agent');
  if (process.platform === 'darwin') {
    // `script` gives the child a pseudo-terminal on stdin (macOS syntax). An agent can do the same:
    // the label stops mistakes, not cheats (spec 5.1).
    spawnSync('/bin/sh', ['-c', 'echo | script -q /dev/null "$@" >/dev/null', 'sh', process.execPath, cliJs, 'goal', 'set', '--session', 'M1', 'typed goal'], {
      cwd: proj, encoding: 'utf-8', env: { ...process.env, KG_SESSIONS_DIR: join(proj, '.sessions'), CLAUDE_PROJECT_DIR: proj },
    });
    assert(readGoal(kgDir, 'M1')?.origin?.kind === 'manual', 'WT-2: kg goal set with a TTY on stdin writes origin manual');
  } else {
    console.error('  (skipped: the TTY case uses macOS `script` syntax)');
  }
  const teamSet = runCliRaw(['goal', 'set', '--session', 'T1', 'teammate goal'], '', proj);
  assert(teamSet.code === 1 && readGoal(kgDir, 'R1') === null, 'kg goal set from a teammate session exits 1 and writes nothing');

  // kg goal clear archives (with --reason)
  runCliRaw(['goal', 'clear', '--session', 'C1', '--reason', 'objective changed'], '', proj);
  assert(readGoal(kgDir, 'C1') === null && archivesOf(kgDir, 'C1').length === 1, 'kg goal clear archives instead of deleting');

  rmSync(proj, { recursive: true, force: true });
}
```
and call it: in the bottom block replace `partB();` with `partB();\npartW();`.

(c) `scripts/session-test.ts`: replace
```ts
  // goal bind keyed by the ROOT session
  run(['goal', 'bind'], JSON.stringify({ session_id: 'child1', tool_input: { goal: 'shared goal' } }));
  const kgDir = join(proj, '.knowledge-graph');
  assert(readGoal(kgDir, 'root1')?.goal === 'shared goal' && readGoal(kgDir, 'child1') === null, 'goal bind from a child writes the goal under the root');
  const pre = run(['goal', 'pre-edit'], JSON.stringify({ session_id: 'root1', tool_input: { file_path: 'lib/x.dart' } }));
  assert(pre.out.includes('shared goal'), 'root session sees the goal set by its child');
```
with (WT-1 reverses the old expectation: `child1` has `parent_id=root1`, a teammate):
```ts
  // goal bind keyed by the ROOT session; a teammate (parent_id) never changes it (workflow-tools WT-1)
  run(['goal', 'bind'], JSON.stringify({ session_id: 'root1', tool_input: { goal: 'shared goal' } }));
  const kgDir = join(proj, '.knowledge-graph');
  const refused = run(['goal', 'bind'], JSON.stringify({ session_id: 'child1', tool_input: { goal: 'teammate goal' } }));
  assert(readGoal(kgDir, 'root1')?.goal === 'shared goal' && readGoal(kgDir, 'child1') === null, 'goal bind from a teammate is refused; the root keeps its goal');
  assert(refused.out.includes('Goal not changed: the session goal belongs to the lead session'), 'the refusal reaches the model as additionalContext');
  const pre = run(['goal', 'pre-edit'], JSON.stringify({ session_id: 'child1', tool_input: { file_path: 'lib/x.dart' } }));
  assert(pre.out.includes('shared goal'), 'a teammate sees the root goal before its edits');
```

- [ ] **Step 2: Build and see the failures.** `npx tsc --noEmit` fails on `deleteGoal` (expected). Do Step 3 first, then build; the "failing" proof for this task is Part W run against the OLD `dist/` before you build: `npx tsx scripts/goal-test.ts 2>&1 | grep -c "❌"` -> several (bind still writes for `agent_id`, no archive).

- [ ] **Step 3: Implement in `src/cli.ts`.**

(a) Import list from `'./goal-store.js'`: replace `  deleteGoal,` with
```ts
  archiveGoal,
  originForCliSet,
  GOAL_NOT_CHANGED_LINE,
```

(b) After the function `rootOf` (`function rootOf(sessionId: string): string {` ... `}`), add:
```ts
/**
 * WT-1: a hook input that carries agent_id (an in-process subagent: its hooks carry the
 * PARENT's session_id) or a session whose dictionary record has parent_id (a pane teammate)
 * is not the root, and never changes the root's goal. A /clear successor (continues_id) is
 * the root's own continuation, so it IS allowed.
 */
function isNonRootCaller(sessionId: string, agentId?: unknown): boolean {
  if (typeof agentId === 'string' && agentId) return true;
  try {
    return !!readSession(sessionId)?.parent_id;
  } catch {
    return false;
  }
}

/** A hook answer the model sees (stderr of an exit-0 hook is invisible to it). */
function emitHookContext(hookEventName: string, additionalContext: string): void {
  console.log(JSON.stringify({ hookSpecificOutput: { hookEventName, additionalContext } }));
}
```

(c) In `runGoal`, replace the whole `if (sub === 'bind') { ... }` block, which today reads
```ts
  if (sub === 'bind') {
    try {
      const hook = await readHookStdin();
      const sessionId: string = hook.session_id || '';
      requireHookSession(sessionId, 'goal bind');
      const ti = hook.tool_input || {};
      if (sessionId && ti.goal) {
        const project = discoverProject(cliStartDir());
        if (project) {
          writeGoal(project.kgDir, rootOf(sessionId), {
            goal: ti.goal,
            done_criteria: ti.done_criteria,
            non_goals: ti.non_goals,
          });
        }
      }
    } catch { /* never break the tool */ }
    process.exit(0);
    return;
  }
```
with:
```ts
  if (sub === 'bind') {
    // PostToolUse on goal_set AND goal_clear (spec 5.6). Root only (WT-1); origin always agent (WT-2).
    try {
      const hook = await readHookStdin();
      const sessionId: string = hook.session_id || '';
      requireHookSession(sessionId, 'goal bind');
      const ti = hook.tool_input || {};
      const isClear = String(hook.tool_name || '').endsWith('__goal_clear');
      if (sessionId && (isClear || ti.goal)) {
        const project = discoverProject(cliStartDir());
        if (project) {
          if (isNonRootCaller(sessionId, hook.agent_id)) {
            emitHookContext('PostToolUse', GOAL_NOT_CHANGED_LINE);
          } else if (isClear) {
            archiveGoal(project.kgDir, rootOf(sessionId), String(ti.reason || '').trim() || 'cleared');
          } else {
            // Any origin in tool_input is ignored: the MCP path always writes `agent`.
            writeGoal(project.kgDir, rootOf(sessionId), {
              goal: ti.goal,
              done_criteria: ti.done_criteria,
              non_goals: ti.non_goals,
              issue_ref: ti.issue_ref,
            }, { kind: 'agent' });
          }
        }
      }
    } catch { /* never break the tool */ }
    process.exit(0);
    return;
  }
```
(If TR1 left `discoverProject(process.cwd())` here, the re-anchor check of Task 0 has already stopped you.)

(d) `parseGoalFlags`: replace the function with
```ts
function parseGoalFlags(args: string[]): { session?: string; done?: string; nonGoals?: string; reason?: string; rest: string[] } {
  let session: string | undefined;
  let done: string | undefined;
  let nonGoals: string | undefined;
  let reason: string | undefined;
  const rest: string[] = [];
  for (let i = 0; i < args.length; i++) {
    switch (args[i]) {
      case '--session': session = args[++i]; break;
      case '--done': done = args[++i]; break;
      case '--non-goals': nonGoals = args[++i]; break;
      case '--reason': reason = args[++i]; break;
      default: rest.push(args[i]); break;
    }
  }
  return { session, done, nonGoals, reason, rest };
}
```
and in `runGoal` the destructuring line `const { session, done, nonGoals, rest } = parseGoalFlags(after.slice(1));` becomes `const { session, done, nonGoals, reason, rest } = parseGoalFlags(after.slice(1));`.

(e) In the `switch (sub)` of `runGoal`, replace `case 'set'` and `case 'clear'`:
```ts
    case 'set': {
      const sid = requireCliSession(session);
      const goalText = rest.join(' ').trim();
      if (!goalText) { console.error('Error: goal text is required'); process.exit(1); return; }
      const record = writeGoal(project.kgDir, rootOf(sid), { goal: goalText, done_criteria: done, non_goals: nonGoals });
      console.log(`Goal set for session ${record.session_id}:`);
      console.log(formatGoalBlock(record));
      break;
    }
```
```ts
    case 'clear': {
      const sid = requireCliSession(session);
      const removed = deleteGoal(project.kgDir, rootOf(sid));
      console.log(removed ? `Cleared goal for session ${sid}.` : `No goal to clear for session ${sid}.`);
      break;
    }
```
with:
```ts
    case 'set': {
      const sid = requireCliSession(session);
      if (isNonRootCaller(sid)) { console.error(GOAL_NOT_CHANGED_LINE); process.exit(1); return; }
      const goalText = rest.join(' ').trim();
      if (!goalText) { console.error('Error: goal text is required'); process.exit(1); return; }
      // WT-2: `manual` only when a person typed this (stdin is a terminal); an agent's Bash call writes `agent`.
      const record = writeGoal(project.kgDir, rootOf(sid), { goal: goalText, done_criteria: done, non_goals: nonGoals },
        originForCliSet(process.stdin.isTTY));
      console.log(`Goal set for session ${record.session_id}:`);
      console.log(formatGoalBlock(record));
      break;
    }
```
```ts
    case 'clear': {
      const sid = requireCliSession(session);
      if (isNonRootCaller(sid)) { console.error(GOAL_NOT_CHANGED_LINE); process.exit(1); return; }
      const ended = archiveGoal(project.kgDir, rootOf(sid), reason?.trim() || 'cleared by kg goal clear');
      console.log(ended ? `Archived goal for session ${sid} (${ended.end_reason}).` : `No goal to clear for session ${sid}.`);
      break;
    }
```

(f) The header comment block above `readHookStdin` (`//   kg goal clear --session <s>`) becomes `//   kg goal clear --session <s> [--reason <text>]   (archives)`, and add the line `//   kg goal on-close / on-anchor — PostToolUse(issue_close / state_set_context) hooks (W1)`. In `printHelp`, the line `  goal <subcommand>  Per-session north star: set|get|clear|list (bind/pre-edit are hooks)` becomes `  goal <subcommand>  Per-session north star: set|get|clear|list (bind/pre-edit/on-close/on-anchor are hooks)`. The usage line `'Usage: kg goal <set|get|clear|list|bind|pre-edit> [options]'` becomes `'Usage: kg goal <set|get|clear|list|bind|pre-edit|on-close|on-anchor> [options]'`.

- [ ] **Step 4: Type check, build, run.**
```
npx tsc --noEmit
until mkdir /tmp/kg-build.lock 2>/dev/null; do sleep 5; done; npm run build; rc=$?; rmdir /tmp/kg-build.lock; [ $rc -eq 0 ]
npx tsx scripts/goal-test.ts 2>&1 | tail -3
npx tsx scripts/session-test.ts 2>&1 | tail -3
```
Expected: tsc silent; both tests end with `0 failed`.

- [ ] **Step 5: No commit.**

---

### Task A4: hooks `kg goal on-close` and `kg goal on-anchor` (`ok: true` only)

**Files:**
- Modify: `src/cli.ts` (`runGoal`, a new `readEnvelope` beside `extractText`, imports)
- Modify: `scripts/goal-test.ts` (Part W)

Facts: an MCP tool's `tool_response` in PostToolUse is the content array (or an object with `content`) whose text is the KG envelope `{ok, data}`; `extractText` already reads it for `kg session audit`. `issue_close` clears the session anchor itself when it pointed at the closed bead (`src/daemon.ts`, case `'issue_close'`), so the hook cannot read the anchor afterwards: B2 adds `anchor_cleared: true` to the close result and on-close reads that.

- [ ] **Step 1: Failing tests.** In `partW()`, before `rmSync(proj, ...)`, add:
```ts
  // ---- on-close (spec 5.3, WT-5) ----
  const onClose = (payload: Record<string, unknown>) => runCliRaw(['goal', 'on-close'], JSON.stringify(payload), proj);
  const setRoot = (sid: string, ti: Record<string, unknown>) => bind({ session_id: sid, tool_name: 'mcp__knowledge-graph__goal_set', tool_input: ti });
  setRoot('K1', { goal: 'close me', issue_ref: 'kgt-k1' });
  let r = onClose({ session_id: 'K1', tool_input: { issue_ref: 'kgt-k1' }, tool_response: envelope(false) });
  assert(r.code === 0 && r.out.trim() === '' && readGoal(kgDir, 'K1') !== null, 'WT-5: on-close with ok:false does nothing, exit 0');
  r = onClose({ session_id: 'K1', tool_input: { issue_ref: 'kgt-k1' }, tool_response: 'not an envelope' });
  assert(r.code === 0 && r.out.trim() === '' && readGoal(kgDir, 'K1') !== null, 'WT-5: on-close with an unparsable response does nothing');
  r = onClose({ session_id: 'K1', tool_input: { issue_ref: 'kgt-other' }, tool_response: envelope(true, { issue_ref: 'kgt-other' }) });
  assert(readGoal(kgDir, 'K1') !== null && r.out.trim() === '', 'on-close of another bead keeps the goal');
  r = onClose({ session_id: 'K1', agent_id: 'agent-3', tool_input: { issue_ref: 'kgt-k1' }, tool_response: envelope(true, { issue_ref: 'kgt-k1' }) });
  assert(readGoal(kgDir, 'K1') === null, "on-close ok:true of the goal's bead archives it (a subagent's close counts)");
  assert(hookText(r.out) === 'Goal ended: kgt-k1 closed. Anchor the next bead to get its goal_set call, or leave none.', 'on-close prints the Goal ended line as additionalContext');
  setRoot('K2', { goal: 'no bead goal' });
  r = onClose({ session_id: 'K2', tool_input: { issue_ref: 'kgt-k2' }, tool_response: envelope(true, { issue_ref: 'kgt-k2', anchor_cleared: true }) });
  assert(readGoal(kgDir, 'K2') !== null && hookText(r.out) === 'The anchored bead closed. If the goal "no bead goal" is done: goal_clear {reason: "done"}', 'goal without issue_ref + anchored bead closed: goal kept, goal_clear line');

  // ---- on-anchor (spec 5.2, 5.3, WT-1, WT-5, WT-11) ----
  const onAnchor = (payload: Record<string, unknown>) => runCliRaw(['goal', 'on-anchor'], JSON.stringify(payload), proj);
  writeSyncBead(kgDir, 'kgt-a1', 'open', 'Deliver racing deeplink');
  r = onAnchor({ session_id: 'A1', tool_input: { focus: 'f', current_issue: 'kgt-a1' }, tool_response: envelope(true, {}) });
  assert(hookText(r.out) === 'No session goal. Set it from bead kgt-a1 now: goal_set {goal: "Deliver racing deeplink (kgt-a1)", issue_ref: "kgt-a1"}', 'WT-11: anchoring without a goal prints the ready goal_set call with the bead title');
  r = onAnchor({ session_id: 'A1', tool_input: { focus: 'f', current_issue: 'kgt-a1' }, tool_response: envelope(false) });
  assert(r.out.trim() === '', 'WT-5: on-anchor with ok:false prints nothing');
  r = onAnchor({ session_id: 'A1', tool_input: { focus: 'f', current_issue: '' }, tool_response: envelope(true, {}) });
  assert(r.out.trim() === '', 'clearing the anchor prints nothing');
  setRoot('A2', { goal: 'goal of x', issue_ref: 'kgt-x' });
  r = onAnchor({ session_id: 'A2', tool_input: { focus: 'f', current_issue: 'kgt-a1' }, tool_response: envelope(true, {}) });
  assert(hookText(r.out) === 'The goal belongs to bead kgt-x, you anchored kgt-a1: goal_clear, or goal_set for kgt-a1.', 'WT-1: re-anchoring prints the mismatch line');
  assert(readGoal(kgDir, 'A2')?.goal === 'goal of x', 'WT-1: re-anchoring never archives the goal');
  r = onAnchor({ session_id: 'A2', agent_id: 'agent-5', tool_input: { focus: 'f', current_issue: 'kgt-a1' }, tool_response: envelope(true, {}) });
  assert(r.out.trim() === '' && readGoal(kgDir, 'A2')?.goal === 'goal of x', 'WT-1: a subagent anchor prints nothing and changes no goal');
  r = onAnchor({ session_id: 'A3', agent_id: 'agent-5', tool_input: { focus: 'f', current_issue: 'kgt-a1' }, tool_response: envelope(true, {}) });
  assert(r.out.trim() === '', 'WT-1: a subagent anchor without a goal gets no goal_set line either');
```

- [ ] **Step 2: Run against the current build, see it fail.** `npx tsx scripts/goal-test.ts 2>&1 | grep -c "❌"` -> > 0 (`kg goal on-close` falls into the usage error, exit 1).

- [ ] **Step 3: Implement.**

(a) Imports from `'./goal-store.js'`: add `goalSetCallLine,`, `goalMismatchLine,`, `readBeadsFromSync,`.

(b) After the function `extractText` add:
```ts
/** The KG `{ok, data}` envelope inside an MCP tool_response, or null when it does not parse (WT-5). */
function readEnvelope(resp: unknown): { ok: boolean; data?: any } | null {
  try {
    const env = JSON.parse(extractText(resp));
    return env && typeof env === 'object' && typeof env.ok === 'boolean' ? env : null;
  } catch {
    return null;
  }
}
```

(c) In `runGoal`, right after the closing of the `if (sub === 'pre-edit') { ... }` block (before the comment `// --- Manual subcommands (set/get/clear/list). ---`), insert:
```ts
  // --- W1 goal lifecycle hooks (spec 5.2, 5.3). They act only on an `ok: true` envelope
  //     (WT-5) and always exit 0. on-close: PostToolUse issue_close; on-anchor: PostToolUse
  //     state_set_context. ---
  if (sub === 'on-close' || sub === 'on-anchor') {
    try {
      const hook = await readHookStdin();
      const sessionId: string = hook.session_id || '';
      requireHookSession(sessionId, `goal ${sub}`);
      const env = readEnvelope(hook.tool_response);
      const project = env?.ok === true ? discoverProject(cliStartDir()) : null;
      if (project && env) {
        const ti = hook.tool_input || {};
        const root = rootOf(sessionId);
        const goal = readGoal(project.kgDir, root);
        if (sub === 'on-close') {
          const ref = String(ti.issue_ref || '').trim();
          if (goal && ref && goal.issue_ref === ref) {
            // mech 1: the close of ITS bead ends the goal, whoever closed it (a closed bead is a fact).
            archiveGoal(project.kgDir, root, `bead ${ref} closed`);
            emitHookContext('PostToolUse', `Goal ended: ${ref} closed. Anchor the next bead to get its goal_set call, or leave none.`);
          } else if (goal && !goal.issue_ref && env.data?.anchor_cleared === true) {
            emitHookContext('PostToolUse', `The anchored bead closed. If the goal "${goal.goal}" is done: goal_clear {reason: "done"}`);
          }
        } else {
          const ref = typeof ti.current_issue === 'string' ? ti.current_issue.trim() : '';
          // A cleared or absent anchor changes nothing; a subagent's or teammate's anchor never
          // touches the goal and gets no goal line (WT-1).
          if (ref && !isNonRootCaller(sessionId, hook.agent_id)) {
            if (!goal) {
              const bead = readBeadsFromSync(project.kgDir, [ref])?.get(ref);
              if (!bead || bead.status !== 'closed') emitHookContext('PostToolUse', goalSetCallLine(ref, bead?.title));
            } else if (goal.issue_ref && goal.issue_ref !== ref) {
              emitHookContext('PostToolUse', goalMismatchLine(goal.issue_ref, ref));
            }
          }
        }
      }
    } catch { /* never break the tool */ }
    process.exit(0);
    return;
  }
```

- [ ] **Step 4: Type check, build (lock), run.** Same three commands as A3 Step 4 (goal-test only). Expected `0 failed`.

- [ ] **Step 5: No commit.**

---

### Task A5: `kg goal pre-edit` re-check (WT-6) and `kg prime` (goal_set call, mismatch, stale, last ending, `Refs:` only for an open bead)

**Files:**
- Modify: `src/cli.ts` (`runGoal` pre-edit block, `runPrime`, imports)
- Modify: `scripts/goal-test.ts` (Part W and new Part C), `scripts/links-format-test.ts` (Part B)

- [ ] **Step 1: Failing tests.**

(a) `partW()` — pre-edit and prime without a daemon. Add before `rmSync(proj, ...)`:
```ts
  // ---- pre-edit re-check from the sync folder, at most once per interval (WT-6) ----
  const preEdit = (sid: string, env: Record<string, string> = {}) =>
    runCliRaw(['goal', 'pre-edit'], JSON.stringify({ session_id: sid, tool_input: { file_path: 'lib/x.dart' } }), proj, env);
  writeSyncBead(kgDir, 'kgt-pe', 'open', 'Pre-edit bead');
  setRoot('P1', { goal: 'pre-edit goal', issue_ref: 'kgt-pe' });
  r = preEdit('P1');
  assert(hookText(r.out).includes('pre-edit goal') && hookText(r.out).includes('Source: set by agent, unverified (goal_set); set just now'), 'pre-edit shows the goal with its source line and age');
  writeSyncBead(kgDir, 'kgt-pe', 'closed', 'Pre-edit bead');
  r = preEdit('P1');
  assert(readGoal(kgDir, 'P1') !== null && hookText(r.out).includes('pre-edit goal'), 'WT-6: within 10 minutes pre-edit does not re-read the sync folder');
  r = preEdit('P1', { KG_GOAL_BEAD_CHECK_MS: '0' });
  assert(readGoal(kgDir, 'P1') === null, 'WT-6: a due re-check finds the bead closed and archives the goal');
  assert(hookText(r.out) === 'Goal ended: kgt-pe is closed (seen in the sync folder).', 'WT-6: pre-edit says so instead of the goal block');

  // ---- prime, daemon stopped: stale goal archived, Last goal ended once, new no-goal hint ----
  const primeOut = (sid: string) => hookText(runCliRaw(['prime'], JSON.stringify({ source: 'startup', session_id: sid }), proj,
    { TMUX_PANE: '', CLAUDE_CODE_MESSAGING_SOCKET: '' }).out);
  writeSyncBead(kgDir, 'kgt-pr', 'closed', 'Prime bead');
  setRoot('Q1', { goal: 'prime goal', issue_ref: 'kgt-pr' });
  const p1 = primeOut('Q1');
  assert(readGoal(kgDir, 'Q1') === null && p1.includes('Last goal ended: bead kgt-pr closed'), 'prime (no daemon) archives a goal whose bead is closed and says so');
  assert(!primeOut('Q1').includes('Last goal ended'), 'prime says the last ending only once');
  const p0 = primeOut('Q2');
  assert(p0.includes('no goal set; if this session has a clear objective, set it: goal_set {goal, done_criteria}') && !p0.includes('after the user confirms'), 'WT-2: the unanchored no-goal hint no longer asks for user confirmation');
```

(b) New Part C in `scripts/goal-test.ts` (temp daemon with the fake Ollama). Add the import `import { startFakeOllama } from './fake-ollama.js';` and `import { randomUUID } from 'crypto';` at the top, then after `partW()`:
```ts
// ============================================================
// Part C — prime with an anchor (temp dist daemon + fake Ollama; never the real Ollama)
// ============================================================
async function partC(): Promise<void> {
  console.error('\nPart C — prime with an anchor (temp daemon)');
  if (!existsSync(cliJs)) { assert(false, 'dist/cli.js exists (run npm run build)'); return; }
  const { ensureDaemon } = await import('../dist/daemon-manager.js');
  const { loadConfig } = await import('../dist/config.js');
  const { rpcCall } = await import('../dist/client.js');
  const proj = mkdtempSync(join(tmpdir(), 'kg-goal-prime-'));
  const kgDir = join(proj, '.knowledge-graph');
  mkdirSync(join(kgDir, 'data'), { recursive: true });
  const cfg = { version: 1, project_id: randomUUID(), project_name: 'goal-test-c', created_at: new Date().toISOString(), daemon: { port_range_start: 0, idle_timeout_ms: 60_000 }, overrides: {} };
  writeFileSync(join(kgDir, 'config.json'), JSON.stringify(cfg, null, 2) + '\n');
  const project = { projectId: cfg.project_id, projectName: cfg.project_name, projectDir: proj, kgDir, dbPath: join(kgDir, 'data', 'knowledge'), configPath: join(kgDir, 'config.json'), daemonPortFile: join(kgDir, 'daemon.port'), daemonPidFile: join(kgDir, 'daemon.pid'), config: cfg };
  process.env.KG_SESSIONS_DIR = join(proj, '.sessions'); // the forked daemon inherits it
  writeSyncBead(kgDir, 'kgt-c1', 'open', 'Deliver deeplink');
  writeSyncBead(kgDir, 'kgt-c2', 'open', 'Other bead');
  const fake = await startFakeOllama();
  let url: string | null = null;
  try {
    const config = loadConfig();
    config.ollama.url = fake.url;
    url = await ensureDaemon(project as any, config);
    await rpcCall(url, 'state_set_context', { client_session_id: 'C1', session_id: 'C1', focus: 'c1', current_issue: 'kgt-c1' });
    await rpcCall(url, 'state_set_context', { client_session_id: 'C2', session_id: 'C2', focus: 'c2', current_issue: 'kgt-c1' });
    runCliRaw(['goal', 'bind'], JSON.stringify({ session_id: 'C2', tool_name: 'mcp__knowledge-graph__goal_set', tool_input: { goal: 'goal of c2', issue_ref: 'kgt-c2' } }), proj);
    const prime = (sid: string) => hookText(runCliRaw(['prime'], JSON.stringify({ source: 'compact', session_id: sid }), proj).out);
    const p1 = prime('C1');
    assert(p1.includes('No session goal. Set it from bead kgt-c1 now: goal_set {goal: "Deliver deeplink (kgt-c1)", issue_ref: "kgt-c1"}'), 'WT-11: prime, anchored with no goal, prints the ready goal_set call', p1.slice(0, 600));
    assert(!p1.includes('no goal set; if this session'), 'the goal_set call replaces the generic hint');
    const p2 = prime('C2');
    assert(p2.includes('The goal belongs to bead kgt-c2, but this session is anchored on kgt-c1'), 'prime prints the mismatch line (prime wording, plan D2)', p2.slice(0, 600));
    assert(readGoal(kgDir, 'C2')?.goal === 'goal of c2', 'prime keeps a goal whose bead is open');
  } finally {
    if (url) { try { await fetch(`${url}/rpc/shutdown`, { method: 'POST', signal: AbortSignal.timeout(1500) }); } catch { /* ignore */ } }
    await fake.close();
    rmSync(proj, { recursive: true, force: true });
  }
}
```
Make the bottom block async:
```ts
async function main(): Promise<void> {
  console.error('=== goal-test ===');
  partA();
  partB();
  partW();
  await partC();
  console.error(`\n${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}
main().catch((e) => { console.error('Fatal error:', e); process.exit(1); });
```
(replacing the five lines from `console.error('=== goal-test ===');` to `process.exit(failed > 0 ? 1 : 0);`).

(c) `scripts/links-format-test.ts` Part B — `Refs:` only for an open bead (WT-10, spec 7). Add `import { startFakeOllama } from './fake-ollama.js';`. In `partB()`:
- right after `const project = makeProject();` add
```ts
  // Sync files for three beads; the daemon may import them, so it embeds through a fake Ollama.
  const chunksDir = join(project.kgDir, 'sync', 'chunks');
  mkdirSync(chunksDir, { recursive: true });
  const bead = (ref: string, status: string) => writeFileSync(join(chunksDir, `sync-${ref}.json`), JSON.stringify({
    category: 'issue', content: `bead ${ref}`, summary: `bead ${ref}`, domain: 'links', keywords: ['links'], importance: 'medium',
    issue_ref: ref, issue_status: status, issue_priority: 'p2', blocked_by: [], attachment_refs: [], entities: [], tags: [],
    layer: 'core-knowledge', lifecycle: 'active', source: '', sync_id: `sync-${ref}`, version: 1,
    created_at: '2026-12-09T00:00:00.000Z', updated_at: '2026-12-09T00:00:00.000Z',
  }, null, 2));
  bead('kgt-abc1234', 'open');
  bead('kgt-cls1234', 'closed');
  const fake = await startFakeOllama();
```
- replace `url = await ensureDaemon(project as any, loadConfig());` with
```ts
    const config = loadConfig();
    config.ollama.url = fake.url;
    url = await ensureDaemon(project as any, config);
```
- after the existing `assert(!plain.includes('Commits on this branch end with:'), ...)` add
```ts
    await rpcCall(url, 'state_set_context', { client_session_id: 'S3', session_id: 'S3', focus: 'closed one', current_issue: 'kgt-cls1234' });
    assert(!prime(project.projectDir, 'S3').includes('Commits on this branch end with:'), 'WT-10: no Refs line when the anchored bead is closed');
    await rpcCall(url, 'state_set_context', { client_session_id: 'S4', session_id: 'S4', focus: 'deleted one', current_issue: 'kgt-del1234' });
    assert(!prime(project.projectDir, 'S4').includes('Commits on this branch end with:'), 'WT-10: no Refs line when the anchored bead is deleted (absent from the sync folder)');
```
- in the `finally` block, after the shutdown `if (url) {...}` line, add `await fake.close();`.
- `prime()` in this file: add `CLAUDE_PROJECT_DIR: projectDir` to its `env` object.

- [ ] **Step 2: Run, see the new cases fail** (against the A4 build): `npx tsx scripts/goal-test.ts 2>&1 | grep "❌"` lists the pre-edit/prime cases; `npx tsx scripts/links-format-test.ts 2>&1 | grep FAIL` lists the two WT-10 cases.

- [ ] **Step 3: Implement.**

(a) Imports from `'./goal-store.js'`: add `endGoalIfBeadGone,`, `takeLastEnding,`, `readBeadCheck,`, `writeBeadCheck,`, `beadCheckDue,`, `beadCheckIntervalMs,`.

(b) `runGoal`, the pre-edit block. Replace
```ts
      if (sessionId && !isExemptEditPath(filePath)) {
        const project = discoverProject(cliStartDir());
        const goal = project ? readGoal(project.kgDir, rootOf(sessionId)) : null;
        if (goal) {
          console.log(JSON.stringify({
            hookSpecificOutput: {
              hookEventName: 'PreToolUse',
              additionalContext: formatGoalBlock(goal, { antiDrift: true }),
            },
          }));
        }
      }
```
with:
```ts
      if (sessionId && !isExemptEditPath(filePath)) {
        const project = discoverProject(cliStartDir());
        const root = rootOf(sessionId);
        let goal = project ? readGoal(project.kgDir, root) : null;
        let text = '';
        // WT-6: re-check the goal's bead in the sync folder (local read, no daemon) at most once
        // per KG_GOAL_BEAD_CHECK_MS (10 minutes); a closed or absent bead ends the goal here.
        const now = Date.now();
        if (project && goal?.issue_ref && beadCheckDue(readBeadCheck(project.kgDir, root), now, beadCheckIntervalMs())) {
          writeBeadCheck(project.kgDir, root, now);
          const ended = endGoalIfBeadGone(project.kgDir, root, goal);
          if (ended) { text = ended.line; goal = null; }
        }
        if (goal) text = formatGoalBlock(goal, { antiDrift: true, now });
        if (text) emitHookContext('PreToolUse', text);
      }
```

(c) `runPrime`. Remove the goal block that sits before the header switch, i.e. delete from the comment line
```ts
  // Per-session GOAL (anti-drift north star). Goals are keyed by the ROOT session and
```
through
```ts
    goalText = `(Session: ${sessionId} — no goal set; if this session has a clear objective, propose it and call goal_set after the user confirms)`;
  }
```
(both included). Then replace the line
```ts
  const refsText = anchorRef ? refsPrimeLine(anchorRef) : '';
```
with:
```ts
  // Per-session GOAL (anti-drift north star), keyed by the ROOT session. /clear chains the new id
  // to the old one (continues_id), so the goal survives /clear and is re-injected here; it ends
  // only by goal_clear / `kg goal clear`, its bead's close, or a new goal_set. W1 (workflow-tools
  // spec 5.2, 5.5, 7): end a goal whose bead is closed or gone in the sync folder (no daemon),
  // say the last ending once, print the ready goal_set call when anchored without a goal, the
  // mismatch line when the anchor names another bead, and the Refs line only for an open bead.
  const root = sessionId ? rootOf(sessionId) : '';
  let goalRecord: GoalRecord | null = project && sessionId ? readGoal(project.kgDir, root) : null;
  const beadRefs = [goalRecord?.issue_ref, anchorRef].filter((r): r is string => !!r);
  const beads = project && beadRefs.length > 0 ? readBeadsFromSync(project.kgDir, beadRefs) : null;
  if (project && goalRecord?.issue_ref) {
    writeBeadCheck(project.kgDir, root, Date.now());
    if (endGoalIfBeadGone(project.kgDir, root, goalRecord, beads)) goalRecord = null;
  }
  const lastEnded = project && sessionId ? takeLastEnding(project.kgDir, root) : null;
  // beads === null: the sync folder could not be read, status unknown -> keep the old behaviour.
  const anchorBead = anchorRef && beads ? beads.get(anchorRef) : undefined;
  const anchorOpen = !!anchorRef && (beads === null || (!!anchorBead && anchorBead.status !== 'closed'));
  let goalText = '';
  if (goalRecord) {
    goalText = `${formatGoalBlock(goalRecord, { now: Date.now() })}\n\n(Session: ${sessionId})`;
    if (anchorOpen && goalRecord.issue_ref && goalRecord.issue_ref !== anchorRef) {
      goalText += `\n\n${goalMismatchLine(goalRecord.issue_ref, anchorRef!, 'prime')}`;
    }
    // Ledger: hash the block WITHOUT the age, exactly what `kg context` hashes, so the first
    // prompt after prime does not repeat the goal.
    if (project) writeInjection(project.kgDir, sessionId, goalHash(formatGoalBlock(goalRecord)), lastContextTokens(transcriptPath));
  } else if (sessionId && source !== 'clear') {
    goalText = anchorOpen
      ? `${goalSetCallLine(anchorRef!, anchorBead?.title)}\n\n(Session: ${sessionId})`
      : `(Session: ${sessionId} — no goal set; if this session has a clear objective, set it: goal_set {goal, done_criteria})`;
  }
  if (lastEnded) goalText = [`Last goal ended: ${lastEnded.end_reason}`, goalText].filter(Boolean).join('\n\n');
  const refsText = anchorOpen ? refsPrimeLine(anchorRef!) : '';
```
`goalText` is used only further down (the `parts` arrays), so moving it after the fetch changes no order of output.

- [ ] **Step 4: Type check, build (lock), run.**
```
npx tsc --noEmit
until mkdir /tmp/kg-build.lock 2>/dev/null; do sleep 5; done; npm run build; rc=$?; rmdir /tmp/kg-build.lock; [ $rc -eq 0 ]
npx tsx scripts/goal-test.ts 2>&1 | tail -2
npx tsx scripts/links-format-test.ts 2>&1 | tail -3
npx tsx scripts/session-test.ts 2>&1 | tail -2
```
Expected: each ends with `0 failed`. If Part C hangs at `ensureDaemon` for 15 s, the fake Ollama is not used: check `config.ollama.url` is set before `ensureDaemon`.

- [ ] **Step 5: No commit.**

---

### Task A6: `kg doctor` knows the W1 hooks and flags an invisible nudge (after B1)

**Files:**
- Modify: `src/cli.ts` (`runDoctor`)
- Modify: `scripts/workflow-hooks-test.ts` (created by B1; append one part)

- [ ] **Step 1: Failing test.** In `scripts/workflow-hooks-test.ts` (B1 wrote it with a `partHooks()` that leaves the installed temp project in `proj`; read the file first), add before its `main()`:
```ts
// ---------------------------------------------------------------- doctor (A6)
function partDoctor(): void {
  console.error('\n[doctor] lists the W1 registrations, flags an invisible nudge');
  const cliJs = join(ROOT, 'dist', 'cli.js');
  if (!existsSync(cliJs)) { assert(false, 'dist/cli.js exists (run npm run build)'); return; }
  const proj = installProject();
  try {
    const doctor = () => spawnSync(process.execPath, [cliJs, 'doctor'], {
      cwd: proj, encoding: 'utf-8',
      // A closed port: the Ollama check fails fast and never touches the real server.
      env: { ...process.env, CLAUDE_PROJECT_DIR: proj, OLLAMA_URL: 'http://127.0.0.1:9', KG_SESSIONS_DIR: join(proj, '.sessions') },
    }).stdout ?? '';
    const out = doctor().replace(/\x1b\[[0-9;]*m/g, '');
    const gate = out.match(/Gate hooks: (\d+)\/(\d+) registered/);
    assert(!!gate && gate[1] === gate[2] && Number(gate[2]) >= 17, 'doctor: every gate hook registered, W1 ones included', out.split('\n').filter((l) => l.includes('Gate hooks')).join(' '));
    assert(/Nudges: reach the model/.test(out), 'doctor: installed nudges reach the model');
    writeFileSync(join(proj, '.claude', 'hooks', 'kg-nudge-plan-capture.sh'), '#!/bin/bash\necho "[Session-State] save the plan" >&2\nexit 0\n');
    const out2 = doctor().replace(/\x1b\[[0-9;]*m/g, '');
    assert(out2.includes('nudge invisible: kg-nudge-plan-capture.sh'), 'doctor flags a nudge without additionalContext');
  } finally {
    rmSync(proj, { recursive: true, force: true });
  }
}
```
and call `partDoctor();` in `main()` after the existing parts. (`installProject`, `ROOT`, `assert` come from B1's file.)

- [ ] **Step 2: Run against the current build, see it fail.** `npx tsx scripts/workflow-hooks-test.ts 2>&1 | grep FAIL` -> the three doctor cases.

- [ ] **Step 3: Implement in `runDoctor`.**

(a) `expectedHooks`: add at the end of the array (after its last entry, which after TR1 is `'kg-lib.sh',`):
```ts
    'kg-nudge-plan-capture.sh',
    'kg-nudge-subagent-learning.sh',
```

(b) `expectedGateHooks`: after the line
```ts
        { event: 'PostToolUse', matcher: 'mcp__knowledge-graph__goal_set', command: 'kg goal bind' },
```
add:
```ts
        // W1 (workflow-tools spec 4.3): goal lifecycle hooks and the visible nudges
        { event: 'PostToolUse', matcher: 'mcp__knowledge-graph__goal_clear', command: 'kg goal bind' },
        { event: 'PostToolUse', matcher: 'mcp__knowledge-graph__issue_close', command: 'kg goal on-close' },
        { event: 'PostToolUse', matcher: 'mcp__knowledge-graph__state_set_context', command: 'kg goal on-anchor' },
        { event: 'PostToolUse', matcher: 'ExitPlanMode', command: '.claude/hooks/kg-nudge-plan-capture.sh' },
        { event: 'PostToolUse', matcher: 'Agent', command: '.claude/hooks/kg-nudge-subagent-learning.sh' },
        { event: 'PostToolUse', matcher: 'Task', command: '.claude/hooks/kg-nudge-subagent-learning.sh' },
        { event: 'SubagentStop', matcher: '', command: '.claude/hooks/kg-nudge-subagent-learning.sh' },
```
(The `registered.length === expectedGateHooks.length` message text `(plan + per-edit consult)` may stay.)

(c) Right before the comment `// 6d. KG usage skills (existence + staleness via content comparison)`, add:
```ts
  // 6c-bis. Nudges must reach the model (workflow-tools spec F1): stderr of an exit-0 hook is
  // never shown to Claude, only hookSpecificOutput.additionalContext is.
  const nudgeScripts = ['kg-nudge-plan-capture.sh', 'kg-nudge-subagent-learning.sh'];
  const installedNudges = nudgeScripts.filter((n) => existsSync(join(hooksDir, n)));
  const invisible = installedNudges.filter((n) => !readFileSync(join(hooksDir, n), 'utf-8').includes('additionalContext'));
  if (invisible.length > 0) {
    checks.push({ name: 'Nudges', status: 'warn', detail: `nudge invisible: ${invisible.join(', ')} (stderr only) — run: kg setup-hooks` });
  } else if (installedNudges.length > 0) {
    checks.push({ name: 'Nudges', status: 'ok', detail: `reach the model (additionalContext): ${installedNudges.length}/${nudgeScripts.length}` });
  }
```
(`hooksDir` is the variable TR1 set to `join(root, '.claude', 'hooks')`.)

- [ ] **Step 4: Type check, build (lock), run.** `npx tsc --noEmit`, build, then `npx tsx scripts/workflow-hooks-test.ts 2>&1 | tail -3` -> `0 failed`.

- [ ] **Step 5: No commit.**
