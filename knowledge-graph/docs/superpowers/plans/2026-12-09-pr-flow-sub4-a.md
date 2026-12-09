# PR flow sub-project 4, part a: step beads (part 0, KG decision 6c0e065f)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Index, lanes, file owners, rule index, deviations and assumptions: `docs/superpowers/plans/2026-12-09-pr-flow-sub4.md`. Spec: `docs/superpowers/specs/2026-12-09-ai-pr-flow-design.md` (cited "spec N.N"). Decision `6c0e065f` (read it: `kg query 'step beads'`).

## Rules for every task (all three parts)

1. Load the skill `andrej-karpathy-skills:karpathy-guidelines` before writing code (avoid overcomplication, make surgical changes, state assumptions, define verifiable success criteria). Without a Skill tool, Read `~/.claude/plugins/cache/karpathy-skills/andrej-karpathy-skills/1.0.0/skills/karpathy-guidelines/SKILL.md`.
2. Work in `/Users/kiet.phi/Documents/AC_Project/upcoz-mobile/flutter_tools/knowledge-graph` (called REPO). Use absolute paths.
3. Consult gate: a PreToolUse hook blocks Edit/Write until the KG was consulted. Right before each edit cycle run, from REPO, UNPIPED (no `| head`, no `2>&1 |`): `kg query '<topic of the task>'`, and say in one line what it returned and whether it conflicts with the task.
4. Tests first. Write the test, run it, see it FAIL for the reason the task states, then implement, then see it PASS. Test style: the repo's `scripts/*-test.ts` (an `assert(condition, name, detail)` helper printing to stderr, `console.error('\n📊 Results: ...')`, `process.exit(failed > 0 ? 1 : 0)`), temporary folders from `mkdtempSync` + `realpathSync`, scratch repositories (`scripts/fixtures/pr-git.ts`, `pr-fixture.ts`), never live data.
5. Type check with `npx tsc --noEmit -p .` (expected: no output, exit 0).
6. `npm run build` wipes `dist/`. Run it only where a task says so, under the build lock:
   `until mkdir /tmp/kg-build.lock 2>/dev/null; do sleep 5; done; npm run build; rc=$?; rmdir /tmp/kg-build.lock; exit $rc`
7. Shared files take a lock around each edit (take it, re-read the file, edit, release):
   - `src/pr/cli.ts`: `until mkdir /tmp/kg-prcli.lock 2>/dev/null; do sleep 2; done` ... `rmdir /tmp/kg-prcli.lock`. New handlers go inside the `// <pr-commands>` block.
   - `src/cli.ts`: `until mkdir /tmp/kg-maincli.lock 2>/dev/null; do sleep 2; done` ... `rmdir /tmp/kg-maincli.lock`.
8. Lanes coordinate ONLY by marker files, never by messages. A task whose "Depends on" names other tasks starts with a wait in a subshell, for example
   `( until [ -f /tmp/kg-sub4/A2.done ] && [ -f /tmp/kg-sub4/A3.done ]; do sleep 30; done )` (run it in the foreground, repeat the call if the tool times out; macOS has no `timeout` command), and its last step is `mkdir -p /tmp/kg-sub4 && touch /tmp/kg-sub4/<TASK>.done`. A wait on many markers: `( until for t in A1 A2; do [ -f /tmp/kg-sub4/$t.done ] || exit 1; done; do sleep 30; done )`. Never edit a file another lane owns (the index lists the owner of every file).
9. Never `console.log` in `src/pr/`, `src/tools/`, `src/links/` (it corrupts the MCP stdio). Command output goes through `out()` / `err()` of `src/pr/cli.ts`; other modules return data.
10. PR5 (no template literal in code): no string literal or regular expression in `src/pr/**/*.ts` may contain a template heading (also without its `#` marks: `Goal`, `Problem`, `Users`, `Phase`, ...), line prefix (`Status:`, `* Evidence:`, ...), column header (`Requirement`, `Evidence`, `Status`, `Result`, ...), status / verdict / severity word (`PASS`, `NOT_PROVEN`, `NEEDS_REVIEW`, `BLOCKER`, `HIGH`, ...), none-text (`None.`) or template file name (`EPIC`, `OUTPUT`, `TODO`, `EVIDENCE`, `VALIDATION_PROMPT`, `VALIDATION`). The match is case-sensitive and word-bounded: write prose in lower case (`requirement table`, `status line`). Read the real ones from the role files and `set.json`. `scripts/pr-no-literal-test.ts` enforces it.
11. No commit, no `bash install.sh`, no deploy: the coordinator does those. Never read or write `/Users/kiet.phi/Documents/AC_Project/upcoz-mobile/.knowledge-graph` (the owner's live KG). Tests use temp folders only. No test calls a real model; only task C6 step 5 does, in a scratch folder.
12. Every new `src/**/*.ts` file must be in the `owns` list of its architecture module (task C4 step 2 writes them first: `src/tools/step-ref.ts`, `src/tools/issue-steps.ts` in M05; `src/pr/steps.ts`, `src/pr/runner.ts`, `src/pr/verdict.ts`, `src/pr/validate.ts` in M10).
13. A task is done when its "Done when" line holds; report the exact command output that shows it.
14. Line numbers are as of commit b3dc953 and drift as tasks land: find each spot by the quoted text, not by the number.

---

### Task A1: Step refs, the placeholder embedding and the sync plan (pure)

Decision 6c0e065f: "keyed by packet id + T-id; tick closes, untick reopens, a removed id closes as dropped; dependencies only from phase order; the Epic is blocked_by its steps; tagged pr-step; no embedding; created only after the Epic is approved". Index deviations 1-4.

**Files:**
- Create: `src/tools/step-ref.ts`
- Create: `scripts/step-beads-test.ts` (Part A here; A2, A3, A4 add Parts B, C, D)

**Depends on:** nothing. **Parallel:** lane `server` (b1); beside lanes `runner` and `pr-steps`.

- [ ] **Step 1: Write the failing test** `scripts/step-beads-test.ts`

```ts
#!/usr/bin/env npx tsx
/**
 * Step beads (KG decision 6c0e065f, PR sub-project 4 part 0).
 *   Part A (task A1): ref form, placeholder embedding, the sync plan. Pure.
 *   Part B (task A2): handleIssueStepsSync on a temp KuzuDB (the fake embedder is never called for a step).
 *   Part C (task A3): hidden from issue_list / issue_ready / issue_stale, listed by issue_show, Epic close
 *     closes leftovers, meaning hints skip steps.
 *   Part D (task A4): export, then import into a second database: no embedding, no relink for a step.
 * Usage: npx tsx scripts/step-beads-test.ts [A|B|C|D]   (no argument: every part)
 */
import { mkdtempSync, mkdirSync, rmSync, realpathSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { EMBEDDING_DIMENSIONS } from '../src/types.js';
import {
  STEP_TAG, DROPPED_TAG, stepRef, parseStepRef, epicOfStep, isStepBead, placeholderEmbedding, planStepSync, checkStepRequest,
  type StepSpec, type ExistingStep,
} from '../src/tools/step-ref.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const cos = (a: number[], b: number[]): number => a.reduce((s, x, i) => s + x * b[i], 0) / (Math.hypot(...a) * Math.hypot(...b));
const S = (tid: string, phase: number, done = false): StepSpec => ({ tid, text: `do ${tid}`, phase, done });
const ZERO = new Array(EMBEDDING_DIMENSIONS).fill(0);
const V = ZERO.map((_, j) => (j === 0 ? 1 : 0));

function partA(): void {
  console.error('\n📋 Part A: ref form, placeholder, plan (task A1)');
  const r = stepRef('kg-epic001', 'bulk-export', 'T-2.1');
  assert(r === 'kg-epic001/bulk-export/T-2.1', 'stepRef form');
  assert(JSON.stringify(parseStepRef(r)) === JSON.stringify({ epic: 'kg-epic001', packet: 'bulk-export', tid: 'T-2.1' }), 'parseStepRef round trip');
  assert(parseStepRef('kg-epic001') === null && parseStepRef('a/B C/T-1') === null && epicOfStep(r) === 'kg-epic001' && epicOfStep('kg-epic001') === null, 'a minted ref is no step ref');
  assert(isStepBead({ tags: [STEP_TAG] }) && !isStepBead({ tags: [] }) && !isStepBead({ tags: null }), 'isStepBead reads the tag');
  const p1 = placeholderEmbedding(r);
  const p2 = placeholderEmbedding(stepRef('kg-epic001', 'bulk-export', 'T-2.2'));
  assert(p1.length === EMBEDDING_DIMENSIONS && Math.abs(Math.hypot(...p1) - 1) < 1e-9, 'placeholder: 1024 dims, unit length');
  assert(JSON.stringify(p1) === JSON.stringify(placeholderEmbedding(r)), 'placeholder is deterministic');
  assert(Math.abs(cos(p1, p2)) < 0.2 && Math.abs(cos(p1, V)) < 0.2, 'placeholders are far from each other and from a real vector', `${cos(p1, p2)} ${cos(p1, V)}`);

  const ref = (t: string) => stepRef('kg-epic001', 'p', t);
  const desired = [S('T-1.1', 1, true), S('T-1.2', 1), S('T-2.1', 2)];
  const E = { ref: 'kg-epic001', status: 'open', approved: true, blocked_by: ['kg-other01'] };
  let plan = planStepSync(E, 'p', desired, []);
  assert(plan.create.length === 3 && plan.update.length === 0 && plan.skipped === '', 'approved Epic: every step is created');
  const t11 = plan.create.find(w => w.ref === ref('T-1.1'))!;
  const t21 = plan.create.find(w => w.ref === ref('T-2.1'))!;
  assert(JSON.stringify(t21.blocked_by) === JSON.stringify([ref('T-1.1'), ref('T-1.2')]) && t11.blocked_by.length === 0, 'phase 2 is blocked by phase 1; phase 1 by nothing');
  assert(t11.status === 'closed' && t21.status === 'open' && t21.content === 'T-2.1 do T-2.1' && t21.tags.join() === STEP_TAG, 'tick = closed, content = T-id and text, tag pr-step');
  assert(JSON.stringify(plan.epicBlockedBy) === JSON.stringify(['kg-other01', ref('T-1.1'), ref('T-1.2'), ref('T-2.1')]), 'the Epic is blocked by its steps; its other blockers are kept');

  const existing: ExistingStep[] = plan.create.map(w => ({ ref: w.ref, status: w.status, content: w.content, blocked_by: w.blocked_by, tags: w.tags }));
  const E2 = { ...E, blocked_by: plan.epicBlockedBy! };
  plan = planStepSync(E2, 'p', desired, existing);
  assert(plan.create.length === 0 && plan.update.length === 0 && plan.epicBlockedBy === null, 'a second sync changes nothing');
  plan = planStepSync(E2, 'p', [S('T-1.1', 1), S('T-1.2', 1), S('T-2.1', 2)], existing);
  assert(plan.update.length === 1 && plan.update[0].ref === ref('T-1.1') && plan.update[0].status === 'open', 'untick reopens');
  plan = planStepSync(E2, 'p', [S('T-1.1', 1, true), S('T-2.1', 2)], existing);
  const drop = plan.update.find(w => w.ref === ref('T-1.2'));
  assert(!!drop && drop.status === 'closed' && drop.tags.includes(DROPPED_TAG), 'a removed id closes as dropped');
  assert(JSON.stringify(plan.update.find(w => w.ref === ref('T-2.1'))?.blocked_by) === JSON.stringify([ref('T-1.1')]), 'the next phase is blocked by what remains');
  assert(!(plan.epicBlockedBy ?? []).includes(ref('T-1.2')), 'a dropped step leaves the Epic blockers');
  const dropped = existing.map(e => (e.ref === ref('T-1.2') ? { ...e, status: 'closed', tags: [STEP_TAG, DROPPED_TAG] } : e));
  plan = planStepSync(E2, 'p', desired, dropped);
  assert(plan.update.some(w => w.ref === ref('T-1.2') && w.status === 'open' && w.tags.join() === STEP_TAG), 'an id that comes back is reopened, the dropped tag gone');

  plan = planStepSync({ ...E, approved: false }, 'p', desired, []);
  assert(plan.create.length === 0 && plan.skipped.includes('no valid approval') && plan.epicBlockedBy === null, 'no approval: nothing created, and it says why');
  plan = planStepSync({ ...E2, approved: false }, 'p', [...desired.map(s => ({ ...s, done: true })), S('T-3.1', 3)], existing);
  assert(plan.create.length === 0 && plan.update.length === 2 && plan.skipped.startsWith('1 new step'), 'void approval: existing steps still tick, a new one waits', JSON.stringify(plan));
  plan = planStepSync({ ...E2, status: 'closed' }, 'p', desired, existing);
  assert(plan.skipped.includes('closed') && plan.update.length === 0 && plan.create.length === 0 && plan.epicBlockedBy === null, 'a closed Epic is not synced');
  plan = planStepSync({ ...E, blocked_by: [stepRef('kg-epic001', 'q', 'T-1.1')] }, 'p', desired, []);
  assert(plan.epicBlockedBy![0] === stepRef('kg-epic001', 'q', 'T-1.1'), "another packet's steps stay among the Epic's blockers");
  assert(checkStepRequest('kg-epic001', 'p', desired) === null, 'a good request passes');
  assert(checkStepRequest('kg-epic001', 'Bad Id', []) !== null && checkStepRequest('a/b', 'p', []) !== null
    && checkStepRequest('kg-epic001', 'p', [S('T-1', 1), S('T-1', 1)]) !== null && checkStepRequest('kg-epic001', 'p', [S('task1', 1)]) !== null,
    'checkStepRequest refuses a bad Epic ref, packet id, step id and a duplicate');
}

// Parts B, C and D are added by tasks A2, A3 and A4 (each an async function called below).

const only = process.argv[2];
async function main(): Promise<void> {
  if (!only || only === 'A') partA();
  // <parts>
}
main().catch(e => { console.error(e); failed++; }).finally(() => {
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
});
```

- [ ] **Step 2: Run it; expected FAIL** — `npx tsx scripts/step-beads-test.ts A`: `Cannot find module '../src/tools/step-ref.js'`.

- [ ] **Step 3: Implement** `src/tools/step-ref.ts`

```ts
/**
 * Step beads (KG decision 6c0e065f, PR sub-project 4 part 0): the TODO items of an approved Epic's
 * packet, projected one way into hidden beads. Pure: the ref form, the tags, the placeholder
 * embedding and the sync plan. No storage and no I/O, so the CLI (src/pr, src/links) may import it.
 */
import { createHash } from 'crypto';
import { EMBEDDING_DIMENSIONS } from '../types.js';

export const STEP_TAG = 'pr-step';
export const DROPPED_TAG = 'pr-step-dropped';
const PACKET = /^[a-z0-9][a-z0-9._-]*$/;
const TID = /^[A-Z]+-\d+(?:\.\d+)?$/;

export interface StepSpec { tid: string; text: string; phase: number; done: boolean }
export interface ExistingStep { ref: string; status: string; content: string; blocked_by: string[]; tags: string[] }
export interface StepWrite { ref: string; content: string; status: 'open' | 'closed'; blocked_by: string[]; tags: string[] }
export interface StepPlan { skipped: string; create: StepWrite[]; update: StepWrite[]; epicBlockedBy: string[] | null }
export interface EpicView { ref: string; status: string; approved: boolean; blocked_by: string[] }

/** `<epic>/<packet>/<T-id>`: sync-stable; a minted ref (`<prefix>-<base36>`) never holds `/`. */
export function stepRef(epic: string, packet: string, tid: string): string {
  return `${epic}/${packet}/${tid}`;
}

export function parseStepRef(ref: string): { epic: string; packet: string; tid: string } | null {
  const p = ref.split('/');
  return p.length === 3 && p[0] !== '' && PACKET.test(p[1]) && TID.test(p[2]) ? { epic: p[0], packet: p[1], tid: p[2] } : null;
}

export function epicOfStep(ref: string): string | null {
  return parseStepRef(ref)?.epic ?? null;
}

export function isStepBead(c: { tags?: string[] | null }): boolean {
  return (c.tags ?? []).includes(STEP_TAG);
}

/** Why a request cannot be acted on, or null. */
export function checkStepRequest(epicRef: string, packet: string, steps: StepSpec[]): string | null {
  if (!epicRef || /[/|\s]/.test(epicRef)) return `epic_ref "${epicRef}" is not a bead ref`;
  if (!PACKET.test(packet)) return `packet_id "${packet}" must be lower-case letters, digits, "-", "." or "_"`;
  for (const s of steps) {
    if (!TID.test(s.tid)) return `step id "${s.tid}" is not an item id like T-1.2`;
    if (!Number.isInteger(s.phase) || s.phase < 0) return `step ${s.tid}: phase must be a whole number`;
  }
  if (new Set(steps.map(s => s.tid)).size !== steps.length) return 'a step id appears twice';
  return null;
}

/** A unit vector from the SHA-256 chain of `seed`: no model call, cosine near 0 to any real embedding. */
export function placeholderEmbedding(seed: string): number[] {
  const v: number[] = [];
  let block = createHash('sha256').update(seed).digest();
  let at = 0;
  while (v.length < EMBEDDING_DIMENSIONS) {
    if (at + 2 > block.length) { block = createHash('sha256').update(block).digest(); at = 0; }
    v.push(block.readUInt16BE(at) / 32767.5 - 1);
    at += 2;
  }
  const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
  return v.map(x => x / n);
}

const same = (a: string[], b: string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * What one sync writes. A step is created only while the Epic's approval is valid; existing steps are
 * ticked, reopened and dropped regardless. Phase n is blocked_by the highest phase below n. A closed Epic
 * is not synced (issue_close closed its steps).
 */
export function planStepSync(epic: EpicView, packet: string, desired: StepSpec[], existing: ExistingStep[]): StepPlan {
  if (epic.status === 'closed') return { skipped: `Epic ${epic.ref} is closed; its steps were closed with it`, create: [], update: [], epicBlockedBy: null };
  const phases = [...new Set(desired.map(s => s.phase))].sort((a, b) => a - b);
  const want = new Map<string, StepWrite>();
  for (const s of desired) {
    const prev = phases.filter(p => p < s.phase).pop();
    const blockers = prev === undefined ? [] : desired.filter(d => d.phase === prev).map(d => stepRef(epic.ref, packet, d.tid));
    const ref = stepRef(epic.ref, packet, s.tid);
    want.set(ref, { ref, content: `${s.tid} ${s.text}`.trim(), status: s.done ? 'closed' : 'open', blocked_by: blockers, tags: [STEP_TAG] });
  }
  const have = new Map(existing.map(e => [e.ref, e]));
  const changed = (e: ExistingStep, w: StepWrite): boolean =>
    e.status !== w.status || e.content !== w.content || !same(e.blocked_by, w.blocked_by) || !same(e.tags, w.tags);
  const create: StepWrite[] = [];
  const update: StepWrite[] = [];
  for (const w of want.values()) {
    const e = have.get(w.ref);
    if (!e) create.push(w);
    else if (changed(e, w)) update.push(w);
  }
  for (const e of existing) {
    if (want.has(e.ref)) continue;
    const w: StepWrite = { ref: e.ref, content: e.content, status: 'closed', blocked_by: e.blocked_by, tags: [STEP_TAG, DROPPED_TAG] };
    if (changed(e, w)) update.push(w);
  }
  const skipped = !epic.approved && create.length
    ? `${create.length} new step(s) not created: Epic ${epic.ref} has no valid approval (kg pr approve ${epic.ref})` : '';
  const prefix = `${epic.ref}/${packet}/`;
  const live = [...want.keys()].filter(r => epic.approved || have.has(r));
  const blockers = [...epic.blocked_by.filter(r => !r.startsWith(prefix)), ...live];
  return { skipped, create: epic.approved ? create : [], update, epicBlockedBy: same(blockers, epic.blocked_by) ? null : blockers };
}
```

- [ ] **Step 4: Run it; expected PASS** — `npx tsx scripts/step-beads-test.ts A` ends `📊 Results: N passed, 0 failed`; `npx tsc --noEmit -p .` prints nothing.

- [ ] **Step 5: Mark done** — `mkdir -p /tmp/kg-sub4 && touch /tmp/kg-sub4/A1.done`

**Done when:** Part A passes, `tsc` clean.

---

### Task A2: The daemon method `issue_steps_sync`

Decision 6c0e065f: "only `kg pr todo sync` writes them"; "no embedding, no backward scan, no auto-link". The writer is a daemon method (the daemon owns the database), not an MCP tool (an agent never writes steps; the tool count stays 47), like `issue_approve`. Index deviation 4: the Epic's `blocked_by` changes without a version raise.

**Files:**
- Create: `src/tools/issue-steps.ts`
- Modify: `src/daemon.ts` (the import line of `./tools/issue.js` about line 38; a new `case` after `case 'issue_approve'` about line 791)
- Modify: `scripts/step-beads-test.ts` (Part B)

**Depends on:** A1. **Parallel:** lane `server`, b1.

- [ ] **Step 1: Write the failing test** — in `scripts/step-beads-test.ts`, add the imports below the existing ones, `partB` above the `// Parts B, C and D` comment, and `if (!only || only === 'B') await partB();` on the line after `// <parts>`:

```ts
import { createStorage, type IStorage } from '../src/storage/interface.js';
import { Linker } from '../src/engine/linker.js';
import { handleIssueCreate, handleIssueApprove, findByRef } from '../src/tools/issue.js';
import { handleIssueStepsSync } from '../src/tools/issue-steps.js';

/** A temp database with an Epic; `approve` adds a person's approval. The embedder records every text. */
async function epicDb(prefix: string, approve: boolean): Promise<{ storage: IStorage; root: string; epic: string; calls: string[]; embedder: any }> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  const storage = await createStorage('kuzu', join(root, 'db', 'knowledge'));
  const calls: string[] = [];
  const embedder = { embed: async (t: string) => { calls.push(t); return V; } } as any;
  const e = await handleIssueCreate(storage, embedder, new Linker(storage, embedder), { title: 'Bulk export', description: 'Epic text.' }, 'kgtest', undefined, 0.88, 0.82, 0.55);
  if (approve) await handleIssueApprove(storage, { issue_ref: e.issue_ref, by: 'Kiet' });
  return { storage, root, epic: e.issue_ref, calls, embedder };
}
const DESIRED = [S('T-1.1', 1, true), S('T-1.2', 1), S('T-2.1', 2)];

async function partB(): Promise<void> {
  console.error('\n📋 Part B: handleIssueStepsSync (task A2)');
  const none = await epicDb('kg-steps-b0-', false);
  try {
    const r = await handleIssueStepsSync(none.storage, { epic_ref: none.epic, packet_id: 'bulk-export', steps: DESIRED });
    assert(r.created.length === 0 && r.skipped.includes('no valid approval'), 'not approved: nothing created');
  } finally { await none.storage.close(); rmSync(none.root, { recursive: true, force: true }); }

  const { storage, root, epic, calls } = await epicDb('kg-steps-b-', true);
  try {
    const before = calls.length;
    const v0 = (await findByRef(storage, epic))!.version;
    let r = await handleIssueStepsSync(storage, { epic_ref: epic, packet_id: 'bulk-export', steps: DESIRED });
    assert(r.created.length === 3 && r.changed_ids.length === 4 && r.epic_blocked_by_changed, 'approved: three steps created, the Epic marked for export', JSON.stringify(r));
    assert(calls.length === before, 'no embedding call for a step');
    const step = (await findByRef(storage, `${epic}/bulk-export/T-2.1`))!;
    assert(step.tags.includes(STEP_TAG) && step.domain === STEP_TAG && step.issue_status === 'open' && step.source === 'todo:bulk-export', 'the step chunk: tag, domain, status, source');
    assert(Math.abs(step.embedding[5] - placeholderEmbedding(step.issue_ref)[5]) < 1e-6, 'its embedding is the placeholder');
    const ep = (await findByRef(storage, epic))!;
    assert(ep.blocked_by.length === 3 && ep.version === v0, "the Epic's blocked_by names its steps; its version is not raised");
    const edges = await storage.getAllEdges();
    assert(edges.every(e => e.from !== step.id && e.to !== step.id), 'no edge touches a step (no auto-link, no backward scan)');
    r = await handleIssueStepsSync(storage, { epic_ref: epic, packet_id: 'bulk-export', steps: DESIRED });
    assert(r.created.length + r.updated.length === 0 && r.changed_ids.length === 0, 'a second sync writes nothing');
    r = await handleIssueStepsSync(storage, { epic_ref: epic, packet_id: 'bulk-export', steps: [S('T-1.1', 1, true), S('T-1.2', 1, true), S('T-2.1', 2)] });
    assert(r.updated.join() === `${epic}/bulk-export/T-1.2` && (await findByRef(storage, r.updated[0]))!.issue_status === 'closed', 'a tick closes its step');
    let msg = '';
    try { await handleIssueStepsSync(storage, { epic_ref: step.issue_ref, packet_id: 'x', steps: [] }); } catch (e) { msg = (e as Error).message; }
    assert(msg.startsWith('Cannot sync step beads'), 'a step ref is refused as an Epic', msg);
    msg = '';
    try { await handleIssueStepsSync(storage, { epic_ref: 'kgtest-none000', packet_id: 'x', steps: [] }); } catch (e) { msg = (e as Error).message; }
    assert(msg.startsWith('Issue not found'), 'an unknown Epic is not_found', msg);
  } finally { await storage.close(); rmSync(root, { recursive: true, force: true }); }
}
```

- [ ] **Step 2: Run it; expected FAIL** — `npx tsx scripts/step-beads-test.ts B`: `Cannot find module '../src/tools/issue-steps.js'`.

- [ ] **Step 3: Implement** `src/tools/issue-steps.ts`

```ts
/**
 * The daemon method issue_steps_sync (KG decision 6c0e065f): writes the step beads of one packet of an
 * Epic as planned by planStepSync. Daemon method only, never an MCP tool: `kg pr todo sync` calls it.
 * No embedding call (placeholder vector), no dedup, no backward scan, no auto-link.
 */
import { randomUUID } from 'crypto';
import type { IStorage } from '../storage/interface.js';
import { log, type StoredChunk } from '../types.js';
import { ISSUE_LIST_CAP, approvalView } from './issue.js';
import { STEP_TAG, checkStepRequest, isStepBead, placeholderEmbedding, planStepSync, type StepSpec } from './step-ref.js';

export interface StepsSyncResult {
  epic_ref: string;
  packet_id: string;
  /** Why something was not written ('' when everything was). */
  skipped: string;
  created: string[];
  updated: string[];
  epic_blocked_by_changed: boolean;
  /** Chunk ids whose sync files must be rewritten: the steps written, and the Epic when its blockers changed. */
  changed_ids: string[];
}

export async function handleIssueStepsSync(storage: IStorage, args: { epic_ref: string; packet_id: string; steps: StepSpec[] }): Promise<StepsSyncResult> {
  const steps = Array.isArray(args.steps) ? args.steps : [];
  const bad = checkStepRequest(args.epic_ref ?? '', args.packet_id ?? '', steps);
  if (bad) throw new Error(`Cannot sync step beads: ${bad}`);
  const all = (await storage.listChunks({ category: 'issue' }, ISSUE_LIST_CAP)).filter(c => !!c.issue_ref);
  const epic = all.find(c => c.issue_ref === args.epic_ref);
  if (!epic) throw new Error(`Issue not found: ${args.epic_ref}`);
  if (isStepBead(epic)) throw new Error(`Cannot sync step beads: ${args.epic_ref} is a step bead, not an Epic`);
  const prefix = `${args.epic_ref}/${args.packet_id}/`;
  const existing = all.filter(c => c.issue_ref.startsWith(prefix));
  const plan = planStepSync(
    { ref: epic.issue_ref, status: epic.issue_status, approved: approvalView(epic)?.valid === true, blocked_by: epic.blocked_by ?? [] },
    args.packet_id, steps,
    existing.map(c => ({ ref: c.issue_ref, status: c.issue_status, content: c.content, blocked_by: c.blocked_by ?? [], tags: c.tags ?? [] })),
  );
  const res: StepsSyncResult = { epic_ref: args.epic_ref, packet_id: args.packet_id, skipped: plan.skipped, created: [], updated: [], epic_blocked_by_changed: false, changed_ids: [] };
  for (const w of plan.create) {
    const id = randomUUID();
    await storage.createChunk({
      id, sync_id: randomUUID(), content: w.content, summary: w.content.slice(0, 200), embedding: placeholderEmbedding(w.ref),
      source: `todo:${args.packet_id}`, category: 'issue', domain: STEP_TAG, importance: epic.importance, layer: 'core-knowledge',
      keywords: [STEP_TAG], entities: [], tags: w.tags, version: 1, confidence: 0.5, validation_count: 0, refutation_count: 0,
      last_validated_at: '', lifecycle: 'active', access_count: 0,
      issue_ref: w.ref, issue_status: w.status, issue_priority: epic.issue_priority || 'p2', blocked_by: w.blocked_by,
    });
    res.created.push(w.ref);
    res.changed_ids.push(id);
  }
  for (const w of plan.update) {
    const c = existing.find(e => e.issue_ref === w.ref) as StoredChunk;
    // No embedding in the update: the placeholder is keyed by the ref, which never changes (SET path, no re-insert).
    await storage.updateChunk(c.id, { content: w.content, summary: w.content.slice(0, 200), issue_status: w.status, blocked_by: w.blocked_by, tags: w.tags, version: c.version + 1 });
    res.updated.push(w.ref);
    res.changed_ids.push(c.id);
  }
  if (plan.epicBlockedBy) {
    // Derived data, like an approval: the Epic's version is not raised (a packet compares it).
    await storage.updateChunk(epic.id, { blocked_by: plan.epicBlockedBy });
    res.epic_blocked_by_changed = true;
    res.changed_ids.push(epic.id);
  }
  log('Step beads:', args.epic_ref, args.packet_id, `${res.created.length} created, ${res.updated.length} updated`);
  return res;
}
```

- [ ] **Step 4: The daemon case** — in `src/daemon.ts` add `import { handleIssueStepsSync } from './tools/issue-steps.js';` on the line after the import of `./tools/issue.js`, and right after the closing `}` of `case 'issue_approve': { ... }`:

```ts
        // Step beads (KG decision 6c0e065f): the TODO of an approved Epic's packet, written by
        // `kg pr todo sync`. Daemon method only, never an MCP tool (an agent edits TODO.md instead).
        case 'issue_steps_sync': {
          const ssResult = await handleIssueStepsSync(storage, { epic_ref: params.epic_ref, packet_id: params.packet_id, steps: params.steps });
          if (ssResult.changed_ids.length) scheduleCacheRegen();
          for (const id of ssResult.changed_ids) autoExporter.queueChunkExport(id); // the team's copy and its ready queue
          result = ssResult;
          break;
        }
```

- [ ] **Step 5: Run; expected PASS** — `npx tsx scripts/step-beads-test.ts A && npx tsx scripts/step-beads-test.ts B` both end with `0 failed`; `npx tsc --noEmit -p .` clean; `npx tsx scripts/issue-approval-test.ts` still exits 0.

- [ ] **Step 6: Mark done** — `mkdir -p /tmp/kg-sub4 && touch /tmp/kg-sub4/A2.done`

**Done when:** Parts A and B pass, `issue-approval-test` passes, `tsc` clean.

---

### Task A3: Hidden by default, listed on the Epic, closed with the Epic, never a meaning hint

Decision 6c0e065f: "hidden from issue_list, issue_ready and prime by default, listed by issue_show on the Epic; closing or abandoning the Epic closes leftovers". Links L2 note: "skip pr-step beads in beadHintsFromHits". Index deviation 7 (`issue_stale` hides them too).

**Files:**
- Modify: `src/tools/issue.ts` (`beadHintsFromHits` about line 101, `handleIssueClose` about line 403, `handleIssueList` :427, `handleIssueShow` :448, `handleIssueReady` :504, `handleIssueStale` :539)
- Modify: `src/daemon.ts` (cases `issue_close`, `issue_list`, `issue_ready`)
- Modify: `src/client.ts` (schemas of `issue_list` about line 884 and `issue_ready` about line 972)
- Modify: `scripts/step-beads-test.ts` (Part C)

**Depends on:** A2. **Parallel:** lane `server`, b1.

- [ ] **Step 1: Write the failing test** — add to the imports of `scripts/step-beads-test.ts`: `handleIssueList, handleIssueReady, handleIssueStale, handleIssueShow, handleIssueClose, beadHintsFromHits` (extend the existing `../src/tools/issue.js` import), add `partC` below `partB`, and `if (!only || only === 'C') await partC();` after the Part B line:

```ts
async function partC(): Promise<void> {
  console.error('\n📋 Part C: hidden by default, listed on the Epic, closed with it (task A3)');
  const { storage, root, epic } = await epicDb('kg-steps-c-', true);
  try {
    await handleIssueStepsSync(storage, { epic_ref: epic, packet_id: 'bulk-export', steps: DESIRED });
    const refs = (xs: Array<{ issue_ref: string }>) => xs.map(x => x.issue_ref).sort().join();
    assert(refs(await handleIssueList(storage, {})) === epic, 'issue_list hides steps');
    assert((await handleIssueList(storage, { include_steps: true })).length === 4, 'issue_list include_steps shows them');
    assert(!refs(await handleIssueReady(storage, {})).includes('/'), 'issue_ready hides steps (and the Epic waits for them)');
    assert(refs(await handleIssueReady(storage, { include_steps: true })) === `${epic}/bulk-export/T-1.2`, 'include_steps: only the open step of the first phase is ready');
    assert(!refs(await handleIssueStale(storage, { days: 0, now: '2099-01-01T00:00:00Z' })).includes('/'), 'issue_stale hides steps');
    const show = await handleIssueShow(storage, { issue_ref: epic });
    assert(show.steps.map(s => s.issue_ref).join() === ['T-1.1', 'T-1.2', 'T-2.1'].map(t => `${epic}/bulk-export/${t}`).join()
      && show.steps[0].status === 'closed' && show.steps[0].dropped === false, 'issue_show on the Epic lists its steps in order', JSON.stringify(show.steps));
    const step = (await findByRef(storage, `${epic}/bulk-export/T-1.2`))!;
    assert(beadHintsFromHits([{ chunk: step, distance: 0 }], 'x', 0.5).length === 0, 'a step is never a meaning hint');
    const closed = await handleIssueClose(storage, { issue_ref: epic });
    assert(closed.closed_steps.sort().join() === [`${epic}/bulk-export/T-1.2`, `${epic}/bulk-export/T-2.1`].join() && closed.closed_step_ids.length === 2, 'closing the Epic closes its open steps', JSON.stringify(closed));
    assert((await handleIssueList(storage, { include_steps: true, include_closed: true })).every(i => i.status === 'closed'), 'every step is closed');
    const again = await handleIssueClose(storage, { issue_ref: epic });
    assert(again.already_closed && again.closed_steps.length === 0, 'closing again closes nothing more');
  } finally { await storage.close(); rmSync(root, { recursive: true, force: true }); }
}
```

- [ ] **Step 2: Run it; expected FAIL** — `npx tsx scripts/step-beads-test.ts C`: type errors or failures on `include_steps`, `steps`, `closed_steps`.

- [ ] **Step 3: Implement in `src/tools/issue.ts`**

1. Imports: add `import { DROPPED_TAG, isStepBead } from './step-ref.js';`.
2. `beadHintsFromHits`: the first `.filter(...)` gains `&& !isStepBead(h.chunk)`.
3. `handleIssueClose`: replace the function body after `if (!issue) throw ...` with:

```ts
  // Decision 6c0e065f: closing an Epic closes its leftover step beads (`<ref>/<packet>/<T-id>`).
  const sweep = async (): Promise<{ refs: string[]; ids: string[] }> => {
    const out = { refs: [] as string[], ids: [] as string[] };
    if (isStepBead(issue)) return out;
    for (const s of await listAllIssues(storage)) {
      if (!s.issue_ref.startsWith(`${args.issue_ref}/`) || s.issue_status === 'closed') continue;
      await storage.updateChunk(s.id, { issue_status: 'closed', version: s.version + 1 });
      out.refs.push(s.issue_ref);
      out.ids.push(s.id);
    }
    return out;
  };
  if (issue.issue_status === 'closed') {
    const s = await sweep();
    return { issue_ref: args.issue_ref, status: 'closed', version: issue.version, already_closed: true, closed_steps: s.refs, closed_step_ids: s.ids };
  }
  const updated = await handleIssueUpdate(storage, { issue_ref: args.issue_ref, status: 'closed', expected_version: args.expected_version });
  const s = await sweep();
  log('Closed issue:', args.issue_ref, s.refs.length ? `and ${s.refs.length} step(s)` : '');
  return { issue_ref: args.issue_ref, status: updated.status, version: updated.version, already_closed: false, closed_steps: s.refs, closed_step_ids: s.ids };
```

   and its return type becomes `Promise<{ issue_ref: string; status: string; version: number; already_closed: boolean; closed_steps: string[]; closed_step_ids: string[] }>`. (The second `close` already returns `already_closed: true` before the sweep finds anything, so the test's "closing again" holds.)
4. `handleIssueList`: `args` gains `include_steps?: boolean`; after `let issues = await listAllIssues(storage);` add `if (!args.include_steps) issues = issues.filter(i => !isStepBead(i));`.
5. `handleIssueReady`: `args: { priority?: IssuePriority; include_steps?: boolean } = {}`; keep `statusByRef` built from ALL issues (steps block the Epic), and change `let ready = all.filter(i =>` to `let ready = all.filter(i => (args.include_steps || !isStepBead(i)) &&`.
6. `handleIssueStale`: `const all = (await listAllIssues(storage)).filter(i => !isStepBead(i));`.
7. `handleIssueShow`: the return type gains `steps: Array<{ issue_ref: string; title: string; status: string; blocked_by: string[]; dropped: boolean }>`; before the `return`:

```ts
  // Decision 6c0e065f: an Epic lists its step beads (hidden from issue_list / issue_ready by default).
  const steps = isStepBead(issue) ? [] : (await listAllIssues(storage))
    .filter(c => c.issue_ref.startsWith(`${issue.issue_ref}/`))
    .sort((a, b) => a.issue_ref.localeCompare(b.issue_ref, undefined, { numeric: true }))
    .map(c => ({ issue_ref: c.issue_ref, title: c.summary, status: c.issue_status, blocked_by: c.blocked_by, dropped: (c.tags ?? []).includes(DROPPED_TAG) }));
```

   and the returned object gains `steps`.

- [ ] **Step 4: Daemon and MCP schemas**

- `src/daemon.ts`, `case 'issue_close'`: after `if (closed) autoExporter.queueChunkExport(closed.id);` add `for (const id of closeResult.closed_step_ids) autoExporter.queueChunkExport(id);`. In the final `result = { ...closeResult, ... }` replace `...closeResult` by `...(({ closed_step_ids, ...rest }) => rest)(closeResult)` (internal ids are not shown to the agent).
- `case 'issue_list'`: add `include_steps: params.include_steps,` to the argument object. `case 'issue_ready'`: `handleIssueReady(storage, { priority: params.priority, include_steps: params.include_steps })`.
- `src/client.ts`, the `issue_list` schema object gains `include_steps: z.boolean().optional().describe('Also list step beads (tag pr-step: the TODO items of an Epic packet, written by kg pr todo sync); default false'),` and its description sentence ends with ` Step beads are hidden unless include_steps is true; issue_show on the Epic lists them.`. The `issue_ready` schema gains the same `include_steps` line.

- [ ] **Step 5: Run; expected PASS** — `npx tsx scripts/step-beads-test.ts` (all parts so far) ends `0 failed`; `npx tsc --noEmit -p .` clean; `npx tsx scripts/links-related-test.ts` and `npx tsx scripts/issue-ghost-test.ts` exit 0 (Part B of the ghost test needs Ollama: report it if not run).

- [ ] **Step 6: Mark done** — `mkdir -p /tmp/kg-sub4 && touch /tmp/kg-sub4/A3.done`

**Done when:** Parts A-C pass, the two regression tests pass, `tsc` clean.

---

### Task A4: Import a step without embedding or relink

Index deviation 1. Today `importNewChunk` and `importUpdatedChunk` (`src/sync/import.ts` about :486 and :572) embed `remote.content` with Ollama and queue the chunk for relinking; a teammate's pull of 30 steps would cost 30 embeddings and auto-links.

**Files:**
- Modify: `src/sync/import.ts`
- Modify: `scripts/step-beads-test.ts` (Part D)

**Depends on:** A3 (lane order; the test uses A2's handler). **Parallel:** lane `server`, b1.

- [ ] **Step 1: Write the failing test** — imports `import { exportAll } from '../src/sync/export.js';` and `import { importAll } from '../src/sync/import.js';`, `partD` below `partC`, and `if (!only || only === 'D') await partD();`:

```ts
async function partD(): Promise<void> {
  console.error('\n📋 Part D: a synced step imports without embedding or relink (task A4)');
  const a = await epicDb('kg-steps-d-', true);
  const syncDir = join(a.root, 'sync');
  mkdirSync(syncDir, { recursive: true });
  const B = await createStorage('kuzu', join(a.root, 'B', 'knowledge'));
  const seen: string[] = [];
  const embB = { embed: async (t: string) => { seen.push(t); return V; } } as any;
  try {
    await handleIssueStepsSync(a.storage, { epic_ref: a.epic, packet_id: 'bulk-export', steps: DESIRED });
    await exportAll(a.storage, syncDir);
    await importAll(syncDir, B, embB, new Linker(B, embB), {} as any);
    const ref = `${a.epic}/bulk-export/T-1.2`;
    const s = await findByRef(B, ref);
    assert(!!s && s.tags.includes(STEP_TAG), 'the step arrives with its tag');
    assert(!seen.some(t => t.startsWith('T-')), 'no embedding of a step on import', seen.join(' | '));
    assert(!!s && Math.abs(s.embedding[7] - placeholderEmbedding(ref)[7]) < 1e-6, 'its embedding is the placeholder');
    assert((await B.getAllEdges()).every(e => e.from !== s!.id && e.to !== s!.id), 'no relink edge on a step');
    await handleIssueStepsSync(a.storage, { epic_ref: a.epic, packet_id: 'bulk-export', steps: [S('T-1.1', 1, true), S('T-1.2', 1, true), S('T-2.1', 2)] });
    await exportAll(a.storage, syncDir);
    await importAll(syncDir, B, embB, new Linker(B, embB), {} as any);
    assert((await findByRef(B, ref))?.issue_status === 'closed' && !seen.some(t => t.startsWith('T-')), 'a tick arrives, still without embedding');
  } finally { await B.close(); await a.storage.close(); rmSync(a.root, { recursive: true, force: true }); }
}
```

- [ ] **Step 2: Run it; expected FAIL** — `npx tsx scripts/step-beads-test.ts D`: `no embedding of a step on import` fails (the import embedded `T-1.1 do T-1.1`, ...).

- [ ] **Step 3: Implement in `src/sync/import.ts`**

Add `import { STEP_TAG, placeholderEmbedding } from '../tools/step-ref.js';` after the other imports. In `importNewChunk` replace `const embedding = await embedder.embed(remote.content);` with:

```ts
  // A step bead (decision 6c0e065f) carries a placeholder vector: no model call, and never relinked.
  const step = (remote.tags ?? []).includes(STEP_TAG) && !!remote.issue_ref;
  const embedding = step ? placeholderEmbedding(remote.issue_ref as string) : await embedder.embed(remote.content);
```

and its `chunksToRelink.push(...)` line becomes `if (!step) chunksToRelink.push(...)` (same arguments). In `importUpdatedChunk` replace `const embedding = await embedder.embed(remote.content);` with:

```ts
  const step = (remote.tags ?? []).includes(STEP_TAG) && !!remote.issue_ref;
  const embedding = step ? null : await embedder.embed(remote.content);
```

in its `storage.updateChunk(localId, { ... })` replace the line `embedding,` with `...(embedding ? { embedding } : {}),` (a step's text change takes the SET path, its placeholder stays), and guard its `chunksToRelink.push(...)` the same way, passing `embedding` only when it is not null: `if (embedding) chunksToRelink.push({ id: localId, embedding, domain: remote.domain, layer: remote.layer, bead: !!remote.issue_ref });`.

- [ ] **Step 4: Run; expected PASS** — `npx tsx scripts/step-beads-test.ts` (all four parts) ends `0 failed`; `npx tsx scripts/sync-gate-test.ts`, `npx tsx scripts/sync-dataloss-test.ts`, `npx tsx scripts/links-sync-test.ts` exit 0; `tsc` clean.

- [ ] **Step 5: Mark done** — `mkdir -p /tmp/kg-sub4 && touch /tmp/kg-sub4/A4.done`

**Done when:** all four parts and the three sync tests pass, `tsc` clean.

---

### Task A5: `kg pr todo sync`, `kg pr abandon`, and the calls from lint and evidence sync

Decision 6c0e065f: "written only by `kg pr todo sync` (also run by lint and evidence sync)"; "closing or abandoning the Epic closes leftovers (`kg pr abandon` if needed)". Index deviations 5, 6; assumptions 3, 4. Never starts a daemon (like `bead.ts`).

**Files:**
- Create: `src/pr/steps.ts`, `scripts/pr-steps-test.ts`
- Modify: `src/pr/cli.ts` (lock; imports; helpers `openParsed`, `stepsAfter` after `open()`; handlers `todo`, `abandon`; the `lint` handler and the `evidence sync` branch)

**Depends on:** A1 (code and Part A); A2 and A3 (Part B needs the built daemon). **Parallel:** lane `pr-steps`, b2. Start at once; before Part B wait: `( until [ -f /tmp/kg-sub4/A2.done ] && [ -f /tmp/kg-sub4/A3.done ]; do sleep 30; done )`.

- [ ] **Step 1: Write the failing test** `scripts/pr-steps-test.ts`

```ts
#!/usr/bin/env npx tsx
/**
 * Step beads from the CLI (KG decision 6c0e065f, task A5).
 *   Part A: no daemon: the tasks as step specs, the reasons a sync does not run, the CLI exit codes,
 *     kg pr abandon with and without open steps in the sync folder.
 *   Part B: a temp daemon from dist/ (npm run build first) and the fake Ollama: create, hide, list, untick,
 *     abandon, through syncSteps and the CLI.
 * Usage: npx tsx scripts/pr-steps-test.ts [A|B]
 */
import { existsSync, readFileSync, writeFileSync, readdirSync, unlinkSync } from 'fs';
import { join } from 'path';
import { spawnSync } from 'child_process';
import { makeGoodPacket, TSX, CLI, type GoodPacket } from './fixtures/pr-fixture.js';
import { openPacket } from '../src/pr/packet-store.js';
import { fullTemplateCheck } from '../src/pr/lint.js';
import { desiredSteps, syncSteps, abandonPacket } from '../src/pr/steps.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const opened = (g: GoodPacket, sessionId = '') => openPacket({ root: g.root, packetId: g.id, sessionId, userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {}, parse: true, check: fullTemplateCheck });
const todo = (g: GoodPacket) => join(g.dir, 'TODO.md');

async function partA(): Promise<void> {
  console.error('\n📋 Part A: no daemon (task A5)');
  const g = await makeGoodPacket({ prefix: 'kg-steps-a-' });
  try {
    const d = desiredSteps(await opened(g));
    assert(d.steps?.map(s => s.tid).join() === 'T-1.1,T-1.2,T-2.1,T-2.2,T-3.1,T-3.2,T-4.1', 'the tasks become step specs in order', JSON.stringify(d));
    assert(d.steps?.map(s => s.phase).join() === '1,1,2,2,3,3,4' && d.steps.every(s => s.done) && d.steps[0].text === 'Define the request type.', 'phase, tick and text');
    const o = await opened(g);
    let r = await syncSteps(o, '');
    assert(!r.synced && r.info.join().includes('no session id'), 'no session id: not synced, said why');
    r = await syncSteps(o, 'session-a');
    assert(!r.synced && r.info.join().includes('no running daemon'), 'no daemon: not synced, never started', r.info.join());
    let c = g.kg(['pr', 'todo', 'sync']);
    assert(c.status === 2 && c.errOut.includes('not synced'), 'kg pr todo sync exits 2 when it could not sync', c.errOut);
    c = g.kg(['pr', 'lint']);
    assert(c.status === 0 && c.errOut.includes('step beads not synced'), 'kg pr lint keeps its exit code and says the steps were not synced', c.errOut);
    c = g.kg(['pr', 'evidence', 'sync']);
    assert(c.status === 0 && c.errOut.includes('step beads not synced'), 'kg pr evidence sync too', c.errOut);
    writeFileSync(todo(g), `${readFileSync(todo(g), 'utf-8').trimEnd()}\n- [ ] a task line without an id\n`);
    assert((desiredSteps(await opened(g)).why).includes('rejects'), 'a task line the linter rejects: no projection');
    unlinkSync(todo(g));
    assert((desiredSteps(await opened(g)).why).includes('.md is missing'), 'no task file: no projection');
    // a step bead as the daemon exports it (a step ref holds "/", so not through writeBead, which names the file by ref)
    writeFileSync(join(g.kgDir, 'sync', 'chunks', 'step-t11.json'), JSON.stringify({ sync_id: 'step-t11', issue_ref: `${g.beadRef}/${g.id}/T-1.1`, issue_status: 'open', content: 'T-1.1 x', tags: ['pr-step'] }));
    c = g.kg(['pr', 'abandon', '--reason', 'dropped']);
    assert(c.status === 2 && existsSync(g.dir) && c.out.includes('still open'), 'abandon refuses while a step is open and no daemon can close it', c.out + c.errOut);
    unlinkSync(join(g.kgDir, 'sync', 'chunks', 'step-t11.json'));
  } finally { g.cleanup(); }
  const h = await makeGoodPacket({ prefix: 'kg-steps-h-', mode: 'hotfix' });
  try {
    assert((desiredSteps(await opened(h)).why).includes('hotfix'), 'a hotfix packet has no step beads');
    const c = h.kg(['pr', 'abandon', '--reason', 'not needed']);
    const moved = join(h.kgDir, 'state', 'pr-abandoned');
    assert(c.status === 0 && !existsSync(h.dir) && readdirSync(moved).length === 1, 'abandon with no open step moves the packet folder', c.out + c.errOut);
    const kept = join(moved, readdirSync(moved)[0], 'abandoned.json');
    assert(JSON.parse(readFileSync(kept, 'utf-8')).reason === 'not needed', 'and records the reason');
  } finally { h.cleanup(); }
}

async function partB(): Promise<void> {
  console.error('\n📋 Part B: a temp daemon (task A5; needs npm run build)');
  const { startTempDaemon } = await import('./fixtures/pr-daemon.js');
  const g = await makeGoodPacket({ prefix: 'kg-steps-b-' });
  const d = await startTempDaemon(g.root);
  try {
    const sid = d.sessionId;
    let r = await syncSteps(await opened(g, sid), sid);
    assert(r.synced && r.lines.join().includes('7 created'), 'seven steps created', JSON.stringify(r));
    const list = await d.rpc('issue_list', {}) as Array<{ issue_ref: string }>;
    assert(list.map(x => x.issue_ref).join() === g.beadRef, 'issue_list shows only the Epic');
    assert((await d.rpc('issue_list', { include_steps: true }) as unknown[]).length === 8, 'include_steps shows the seven steps');
    const show = await d.rpc('issue_show', { issue_ref: g.beadRef }) as { steps: Array<{ issue_ref: string; status: string }> };
    assert(show.steps.length === 7 && show.steps.every(s => s.status === 'closed'), 'issue_show lists them; all ticked in the fixture');
    writeFileSync(todo(g), readFileSync(todo(g), 'utf-8').replace('- [x] [T-4.1]', '- [ ] [T-4.1]'));
    r = await syncSteps(await opened(g, sid), sid);
    assert(r.lines.join().includes('1 updated'), 'an untick updates one step', JSON.stringify(r));
    const ready = await d.rpc('issue_ready', { include_steps: true }) as Array<{ issue_ref: string }>;
    assert(ready.some(x => x.issue_ref === `${g.beadRef}/${g.id}/T-4.1`), 'the reopened last step is ready (its phase 3 blockers are closed)');
    const c = spawnSync(TSX, [CLI, 'pr', 'lint'], { cwd: g.root, env: { ...g.env, CLAUDE_CODE_SESSION_ID: sid }, encoding: 'utf-8' });
    assert(/step beads of \S+: current/.test(c.stderr ?? ''), 'kg pr lint in a session syncs (nothing left to change)', c.stderr);
    const deadline = Date.now() + 10_000;
    const exported = () => readdirSync(join(g.kgDir, 'sync', 'chunks')).some(f => { try { return JSON.parse(readFileSync(join(g.kgDir, 'sync', 'chunks', f), 'utf-8')).issue_ref === `${g.beadRef}/${g.id}/T-4.1`; } catch { return false; } });
    while (!exported() && Date.now() < deadline) await new Promise(res => setTimeout(res, 250));
    assert(exported(), 'the step reaches the sync folder (the team sees it)');
    const ab = await abandonPacket(await opened(g, sid), { sessionId: sid, reason: 'replaced by another packet' });
    const after = await d.rpc('issue_show', { issue_ref: g.beadRef }) as { steps: Array<{ status: string; dropped: boolean }> };
    assert(ab.exitCode === 0 && !existsSync(g.dir) && after.steps.every(s => s.status === 'closed' && s.dropped), 'abandon drops every step and moves the folder', JSON.stringify(ab));
  } finally { await d.stop(); g.cleanup(); }
}

const only = process.argv[2];
(async () => {
  if (!only || only === 'A') await partA();
  if (!only || only === 'B') await partB();
})().catch(e => { console.error(e); failed++; }).finally(() => {
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
});
```

- [ ] **Step 2: Run Part A; expected FAIL** — `npx tsx scripts/pr-steps-test.ts A`: `Cannot find module '../src/pr/steps.js'`.

- [ ] **Step 3: Implement** `src/pr/steps.ts`

```ts
/**
 * Step beads from the CLI (KG decision 6c0e065f): the packet's tasks as step specs, the call of the
 * daemon method issue_steps_sync (through a healthy daemon of this project; never starts one), and
 * `kg pr abandon`. Prints nothing.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'fs';
import { join } from 'path';
import { healthyDaemonUrl } from './bead.js';
import { fileDeclaring } from './templates.js';
import type { Opened } from './packet-store.js';
import type { StepSpec } from '../tools/step-ref.js';

export interface StepsSync { synced: boolean; lines: string[]; info: string[] }

/** The tasks of the packet's task file, or null with the reason the projection does not apply. */
export function desiredSteps(o: Pick<Opened, 'set' | 'packet' | 'model' | 'modeFiles'>): { steps: StepSpec[] | null; why: string } {
  if (o.packet.mode !== 'full') return { steps: null, why: `a ${o.packet.mode} packet has no step beads` };
  const name = fileDeclaring(o.set, 'tasks');
  if (!name || !o.modeFiles.includes(name)) return { steps: null, why: `no file of mode ${o.packet.mode} declares tasks` };
  const pf = o.model?.files[name] ?? null;
  if (!pf) return { steps: null, why: `${name}.md is missing` };
  const bad = pf.badItems.filter(b => b.role === 'tasks');
  if (bad.length) return { steps: null, why: `${name}.md has ${bad.length} task line(s) the linter rejects (kg pr lint)` };
  const steps = pf.items.filter(i => i.role === 'tasks').map(i => ({ tid: i.id, text: i.text, phase: i.phase ?? 0, done: i.checked === true }));
  return { steps, why: '' };
}

const notSynced = (why: string): StepsSync => ({ synced: false, lines: [], info: [`info: step beads not synced: ${why}`] });

/** Project the tasks (or `override`, e.g. [] to drop every step) through the daemon. */
export async function syncSteps(o: Opened, sessionId: string, override?: StepSpec[]): Promise<StepsSync> {
  let steps = override;
  if (!steps) {
    const d = desiredSteps(o);
    if (!d.steps) return notSynced(d.why);
    steps = d.steps;
  }
  if (!sessionId) return notSynced('no session id (CLAUDE_CODE_SESSION_ID, or --session ID)');
  const url = await healthyDaemonUrl(o.project);
  if (!url) return notSynced('no running daemon of this project (kg never starts one for this)');
  let body: { result?: { created: string[]; updated: string[]; skipped: string }; error?: { message?: string } };
  try {
    const res = await fetch(`${url}/rpc`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'issue_steps_sync', params: { epic_ref: o.packet.bead.ref, packet_id: o.packet.id, steps, client_session_id: sessionId }, id: 1 }),
      signal: AbortSignal.timeout(15000),
    });
    body = await res.json() as typeof body;
  } catch (e) { return notSynced((e as Error).message); }
  if (body.error || !body.result) return notSynced(body.error?.message ?? 'the daemon gave no result');
  const r = body.result;
  const n = r.created.length + r.updated.length;
  return {
    synced: true,
    lines: [n ? `step beads of ${o.packet.bead.ref}: ${r.created.length} created, ${r.updated.length} updated` : `step beads of ${o.packet.bead.ref}: current`],
    info: r.skipped ? [`info: ${r.skipped}`] : [],
  };
}

/** Open step beads of one packet in the sync folder (no daemon). */
export function openStepsInSync(kgDir: string, epic: string, packet: string): string[] {
  const dir = join(kgDir, 'sync', 'chunks');
  if (!existsSync(dir)) return [];
  const prefix = `${epic}/${packet}/`;
  const open: string[] = [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.json')) continue;
    try {
      const f = JSON.parse(readFileSync(join(dir, name), 'utf-8')) as { issue_ref?: unknown; issue_status?: unknown };
      if (typeof f.issue_ref === 'string' && f.issue_ref.startsWith(prefix) && f.issue_status !== 'closed') open.push(f.issue_ref);
    } catch { /* an unreadable file is not a step we can judge */ }
  }
  return open.sort();
}

export const ABANDONED_DIR = 'pr-abandoned';

/** `kg pr abandon`: drop the packet's steps (through the daemon), then move its folder out of state/pr/. */
export async function abandonPacket(o: Opened, a: { sessionId: string; reason: string; now?: Date }): Promise<{ exitCode: number; lines: string[]; info: string[] }> {
  const s = await syncSteps(o, a.sessionId, []);
  if (!s.synced) {
    const open = openStepsInSync(o.project.kgDir, o.packet.bead.ref, o.packet.id);
    if (open.length) {
      return { exitCode: 2, info: s.info, lines: [`abandon: ${open.length} step bead(s) of ${o.packet.id} are still open (${open.join(', ')}) and no daemon dropped them | fix: run kg pr abandon inside a Claude Code session of this project`] };
    }
  }
  const at = (a.now ?? new Date()).toISOString();
  const base = join(o.project.kgDir, 'state', ABANDONED_DIR);
  mkdirSync(base, { recursive: true });
  const dest = join(base, `${o.packet.id}-${at.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}`);
  writeFileSync(join(o.dir, 'abandoned.json'), `${JSON.stringify({ at, reason: a.reason, bead: o.packet.bead.ref }, null, 2)}\n`);
  renameSync(o.dir, dest);
  return {
    exitCode: 0, info: s.info,
    lines: [...s.lines, `abandoned packet ${o.packet.id}: moved to ${dest}`, `bead ${o.packet.bead.ref} stays open; close it with issue_close when the work is dropped`],
  };
}
```

- [ ] **Step 4: The CLI** (take `/tmp/kg-prcli.lock`, re-read `src/pr/cli.ts`)

Imports: add `import { syncSteps, abandonPacket } from './steps.js';`. After the `open()` function add:

```ts
/** openPacket with the parsed model (the step beads need the tasks). */
async function openParsed(flags: Record<string, string | boolean>, sessionId: string): Promise<Opened | number> {
  try {
    const o = await openPacket({ check: fullTemplateCheck, root: startDir(), packetId: typeof flags.packet === 'string' ? flags.packet : undefined, parse: true, sessionId });
    for (const n of o.notes) err(n);
    return o;
  } catch (e) {
    if (e instanceof OpenError) { for (const l of e.lines) out(l); return e.exitCode; }
    throw e;
  }
}

/** After lint and evidence sync (decision 6c0e065f): project the tasks into step beads; stderr only, the exit code is the command's. */
async function stepsAfter(flags: Record<string, string | boolean>): Promise<void> {
  const sid = cliSessionId();
  try {
    const o = await openPacket({ check: fullTemplateCheck, root: startDir(), packetId: typeof flags.packet === 'string' ? flags.packet : undefined, parse: true, sessionId: sid });
    const r = await syncSteps(o, sid);
    for (const l of [...r.lines, ...r.info]) err(l);
  } catch { /* the command itself already said why the packet cannot be read */ }
}
```

Inside `// <pr-commands>` add:

```ts
  todo: async (args) => {
    const [sub, ...rest] = args;
    if (sub !== 'sync') throw new UsageError('usage: kg pr todo sync [--packet ID] [--session ID]');
    const { flags } = parseFlags(rest, { packet: 'string', session: 'string' });
    const sid = cliSessionId(typeof flags.session === 'string' ? flags.session : undefined);
    const o = await openParsed(flags, sid); if (typeof o === 'number') return o;
    const r = await syncSteps(o, sid);
    for (const l of r.lines) out(l);
    for (const l of r.info) err(l);
    return r.synced ? EXIT.OK : EXIT.USAGE;
  },
  abandon: async (args) => {
    const { flags } = parseFlags(args, { packet: 'string', reason: 'string', session: 'string' });
    if (typeof flags.reason !== 'string' || !flags.reason.trim()) throw new UsageError('usage: kg pr abandon [--packet ID] --reason TEXT [--session ID]');
    const sid = cliSessionId(typeof flags.session === 'string' ? flags.session : undefined);
    const o = await open(flags); if (typeof o === 'number') return o;
    const r = await abandonPacket(o, { sessionId: sid, reason: flags.reason.trim() });
    for (const l of r.lines) out(l);
    for (const l of r.info) err(l);
    return r.exitCode;
  },
```

In the `lint` handler, replace `return r.exitCode;` with `if (r.exitCode !== 2 && r.exitCode !== 4) await stepsAfter(flags);` followed by `return r.exitCode;`. In the `evidence` handler's `sync` branch, after `out(r.changed ? ... );` add `await stepsAfter(flags);`. Release the lock.

- [ ] **Step 5: Run Part A; expected PASS** — `npx tsx scripts/pr-steps-test.ts A` ends `0 failed`; `npx tsx scripts/pr-cli-test.ts`, `npx tsx scripts/pr-lint-test.ts`, `npx tsx scripts/pr-evidence-test.ts`, `npx tsx scripts/pr-no-literal-test.ts` exit 0; `tsc` clean.

- [ ] **Step 6: Part B** — wait for A2 and A3 (above), then build under the lock (rule 6), then `npx tsx scripts/pr-steps-test.ts B`; expected `0 failed`. A failure in the daemon side goes back to lane `server` through the coordinator.

- [ ] **Step 7: Mark done** — `mkdir -p /tmp/kg-sub4 && touch /tmp/kg-sub4/A5.done`

**Done when:** `pr-steps-test.ts` Parts A and B pass, the four regression tests pass, `tsc` clean.

---

### Task A6: B5 and the links code kind accept a step for its Epic

Decision 6c0e065f: "B5 accepts the Epic or one of its steps". L2 planner notes: the footprint of an Epic includes its steps' commits; "fold steps into their Epic in beadsOf". One rule in one place: a `Refs:` word `<ref>/...` names `<ref>` (`commitNamesRef`), so the code kind's footprint, `beadFiles` (W2: `issue_show.files`, prime's `Files of`) and the reverse lookup all follow; `beadsOf` folds a matched step into its Epic. `ruleB5` keeps its message (`pr-lint-test.ts` asserts it).

**Files:**
- Modify: `src/pr/lint.ts` (`ruleB5` about line 470), `src/links/git-history.ts` (`commitNamesRef` :72), `src/links/related.ts` (`beadsOf` about :178, import)
- Create: `scripts/step-links-test.ts`

**Depends on:** A1 (`epicOfStep`). **Parallel:** lane `pr-steps`, b2, after A5.

- [ ] **Step 1: Write the failing test** `scripts/step-links-test.ts`

```ts
#!/usr/bin/env npx tsx
/**
 * A step names its Epic (KG decision 6c0e065f, task A6).
 *   Part A: rule B5 passes a commit whose Refs: trailer names one of the Epic's steps, and still fails another bead's step.
 *   Part B: the links code kind: an Epic's footprint holds its steps' commits, a commit naming another Epic's step
 *     counts for that Epic (never the step itself), and beadFiles of the Epic sees its steps' commits.
 */
import { writeFileSync, mkdirSync } from 'fs';
import { join } from 'path';
import { makeGoodPacket } from './fixtures/pr-fixture.js';
import { makeRepo, commitAll, numbered } from './fixtures/pr-git.js';
import { runLint } from '../src/pr/lint.js';
import { computeRelated, beadFiles } from '../src/links/related.js';
import { LINKS_DEFAULTS } from '../src/links/config.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

async function partA(): Promise<void> {
  console.error('\n📋 Part A: B5 accepts a step of the Epic');
  for (const [refs, want, name] of [
    ['upcozm-fix0001/bulk-export/T-1.1', false, 'a step of the Epic passes B5'],
    ['upcozm-other00/x/T-1.1', true, "another bead's step fails B5"],
  ] as const) {
    const g = await makeGoodPacket({ prefix: 'kg-step-b5-' });
    try {
      writeFileSync(join(g.root, 'lib', 'extra.dart'), 'void extra() {}\n');
      commitAll(g.root, `extra\n\nRefs: ${refs}`);
      await g.capture(['EV-1', 'EV-3'], ['make', 'gate', 'TEST=test/export_test.dart']);
      await g.capture(['EV-2', 'EV-4', 'EV-5'], ['make', 'gate']);
      await g.resync();
      const r = await runLint({ root: g.root, complete: true, sessionId: '', userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {} });
      assert(r.violations.some(v => v.rule === 'B5') === want, name, r.lines.join('; '));
    } finally { g.cleanup(); }
  }
}

function partB(): void {
  console.error('\n📋 Part B: the code kind folds steps into their Epic');
  const repo = makeRepo('kg-step-links-');
  try {
    mkdirSync(join(repo.root, 'lib'), { recursive: true });
    mkdirSync(join(repo.root, '.knowledge-graph', 'cache'), { recursive: true });
    writeFileSync(join(repo.root, 'lib', 'a.dart'), numbered(8));
    commitAll(repo.root, 'feature b\n\nRefs: kgtest-epicb01/pb/T-1.1');
    writeFileSync(join(repo.root, 'lib', 'a.dart'), numbered(8, { 4: 'changed 4' }));
    commitAll(repo.root, 'fix in a\n\nRefs: kgtest-epica01/pa/T-2.1');
    const brief = (ref: string) => ({ ref, title: ref, status: 'open', source: '', bead_links: [] as string[] });
    const settings = { ...LINKS_DEFAULTS, refs_only_since: '2000-01-01' };
    const r = computeRelated({
      subject: { issue_ref: 'kgtest-epica01' },
      base: { beads: ['kgtest-epica01', 'kgtest-epica01/pa/T-2.1', 'kgtest-epicb01', 'kgtest-epicb01/pb/T-1.1'].map(brief), meaning: [], current_issue: null, missing: [] },
      root: repo.root, kgDir: join(repo.root, '.knowledge-graph'), settings, kinds: ['code'],
    });
    const refs = r.links.map(l => l.ref);
    assert(refs.includes('kgtest-epicb01') && !refs.some(x => x.includes('/')), 'the commit of a step of B counts for Epic B, never for the step', JSON.stringify(r));
    assert(!refs.includes('kgtest-epica01'), 'the subject and its own steps are never a link');
    const f = beadFiles(repo.root, 'kgtest-epica01', settings);
    assert(f.files.some(x => x.path === 'lib/a.dart'), "the Epic's files include its steps' commits", JSON.stringify(f));
  } finally { repo.cleanup(); }
}

(async () => { await partA(); partB(); })().catch(e => { console.error(e); failed++; }).finally(() => {
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
});
```

- [ ] **Step 2: Run it; expected FAIL** — `npx tsx scripts/step-links-test.ts`: `a step of the Epic passes B5` fails (B5 fires), and the Part B assertions fail (no footprint commit).

- [ ] **Step 3: Implement**

1. `src/pr/lint.ts`, `ruleB5`: replace the condition `!refs.split(/[\s,]+/).some(w => w.replace(/[.,;:!?]+$/, '') === ref)` with
   `!refs.split(/[\s,]+/).map(w => w.replace(/[.,;:!?]+$/, '')).some(w => w === ref || w.startsWith(`${ref}/`))`
   and the comment above the function becomes `/** B5 (links 6.1): every non-merge commit in <merge base>..HEAD names the bead, or one of its step beads (<ref>/<packet>/<T-id>, decision 6c0e065f), in a Refs: trailer. Both modes. */`. The message stays.
2. `src/links/git-history.ts`, `commitNamesRef`:

```ts
export function commitNamesRef(c: CommitInfo, ref: string, since: string): boolean {
  const r = ref.toLowerCase();
  // A step bead's ref is <epic>/<packet>/<T-id> (decision 6c0e065f): naming a step names its Epic.
  if (c.date >= since) return c.refs.some(w => { const x = w.toLowerCase(); return x === r || x.startsWith(`${r}/`); });
  return namesToken(c.body, ref);
}
```

   (Before `refs_only_since` the word-bounded `namesToken` already matches `<ref>/...`, because `/` is a boundary.)
3. `src/links/related.ts`: add `import { epicOfStep } from '../tools/step-ref.js';` and replace `beadsOf` with:

```ts
  // A step bead counts for its Epic (decision 6c0e065f); the subject and its footprint never.
  const beadsOf = (c: CommitInfo): string[] => [...new Set(i.beads
    .filter(b => commitNamesRef(c, b.ref, s.refs_only_since) || (keysOf.get(b.ref) ?? []).some(k => namesToken(c.body, k)))
    .map(b => epicOfStep(b.ref) ?? b.ref))]
    .filter(r => !i.footprintRefs.includes(r) && r !== i.subjectRef);
```

   and the comment of `CodeInput.footprintRefs` becomes `/** Refs whose commits make the footprint (the subject; a commit naming one of its steps names it, commitNamesRef). */`.

- [ ] **Step 4: Run; expected PASS** — `npx tsx scripts/step-links-test.ts` ends `0 failed`; `npx tsx scripts/pr-lint-test.ts`, `npx tsx scripts/links-git-test.ts`, `npx tsx scripts/links-related-test.ts`, `npx tsx scripts/links-cli-test.ts` (Part B of it needs `npm run build`; run it under the build lock only if `dist/` is older than A5's build) and `npx tsx scripts/bead-files-test.ts` exit 0; `tsc` clean.

- [ ] **Step 5: Mark done** — `mkdir -p /tmp/kg-sub4 && touch /tmp/kg-sub4/A6.done`

**Done when:** `step-links-test.ts` and the five regression tests pass, `tsc` clean.

---

## End of part a
