# Workflow tools W3 (goal from the approved Epic) + W4's hand-over row Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a person approves an Epic (`kg pr approve`) or an agent opens a packet on an approved Epic (`kg pr new --bead`), the harness writes the root session's goal from the Epic with origin `epic`; a ready `kg pr export` records the hand-over in the session state.

**Architecture:** One pure decision (`decideEpicGoal`) and a replaced-reason parameter land in the goal module (`src/goal-store.ts`, M09). One new M10 file, `src/pr/epic-goal.ts`, builds the goal text through the Epic roles (role `acceptance_criteria`, keyed section `out_of_scope`, never headings) and writes it for the root session; `runApprove` and the `new` handler of `src/pr/cli.ts` call it after a valid approval. `src/pr/export.ts` gains the hand-over row: one `state_set_context` RPC through a healthy daemon of the project (never started), else the ready call printed. No `src/cli.ts` change, no new MCP tool, no hook change, no workflow engine (D17).

**Tech Stack:** Node.js >= 18, TypeScript (NodeNext ESM, `.js` import suffixes), tests as `scripts/*-test.ts` run with `npx tsx`, the built `dist/` plus `scripts/fake-ollama.ts` for temp-daemon tests (`scripts/fixtures/pr-daemon.ts`), the architect-docs checker.

**Source of truth:** `docs/superpowers/specs/2026-12-09-kg-workflow-tools-design.md` (cited "design N.N"): 3 (the binding lesson), 5.1 (origin `epic`), 5.2 (rows "`kg pr approve`", "`kg pr new`", "Text of an Epic goal"), 5.3 (root only), 5.4 (one session, several beads), 7 (hand-over row), 8 (M10 row), 9 (`goal-epic-test`), 10 (W3, W4 "Done when"). PR design `docs/superpowers/specs/2026-12-09-ai-pr-flow-design.md` ("PR N.N"): 4.1, 7.8, 8.4, 8.5. KG decisions: `b5588b45` (review round 1, WT-1..WT-14), `28d4e8a8` (W3 and W4's row are this separate plan, written after PR sub-project 3), `6c0e065f` (sub-project 4's hidden step beads; Refs and the goal anchor stay on the Epic), `90fa6f99` (approve carries the confirmed content hash). Owner decisions D17, D21 (`docs/superpowers/specs/2026-12-09-ai-pr-flow-architecture.md`).

**Prerequisite:** HEAD 4d7124a (W1 1651f43; PR sub-projects 2 and 3 built: `issue_approve`, `kg pr approve`, `kg pr export`, `scripts/fixtures/pr-daemon.ts`).

---

## Rules for every task

1. Load the skill `andrej-karpathy-skills:karpathy-guidelines` before writing code (avoid overcomplication, make surgical changes, state assumptions, define verifiable success criteria). Without a Skill tool, Read `~/.claude/plugins/cache/karpathy-skills/andrej-karpathy-skills/1.0.0/skills/karpathy-guidelines/SKILL.md`.
2. Work in `/Users/kiet.phi/Documents/AC_Project/upcoz-mobile/flutter_tools/knowledge-graph` (called REPO). Use absolute paths.
3. Consult gate: a PreToolUse hook blocks Edit/Write until the KG was consulted. Right before each edit cycle run, from REPO, UNPIPED (no `| head`, no `2>&1 |`; the hook reads the plain command): `kg query '<topic of the task>'`, and say in one line what it returned and whether it conflicts with the task.
4. Tests first. Write the test, run it, see it FAIL for the reason the task states, then implement, then see it PASS. Test style: the repo's `scripts/*-test.ts` (an `assert(condition, name, detail)` helper printing to stderr, `process.exit(failed > 0 ? 1 : 0)`), temporary folders from `mkdtempSync` + `realpathSync`, the fixtures of `scripts/fixtures/`, never live data.
5. Type check with `npx tsc --noEmit -p .` (expected: no output, exit 0). It does not touch `dist/`.
6. `npm run build` wipes `dist/`. Run it only where a task says so, and only under the build lock:
   `until mkdir /tmp/kg-build.lock 2>/dev/null; do sleep 5; done; npm run build; rc=$?; rmdir /tmp/kg-build.lock; exit $rc`
7. Shared files take a lock around each edit (take it, re-read the file, edit, release). These files are also edited by the links L2 plan (see "Shared with L2"), so its builders take the same locks:
   - `src/pr/cli.ts`: `until mkdir /tmp/kg-prcli.lock 2>/dev/null; do sleep 2; done` ... `rmdir /tmp/kg-prcli.lock`. Edit only inside `runApprove` and the `new` handler.
   - `src/pr/export.ts`: `/tmp/kg-prexport.lock`. Edit only `runExport` and add new functions; never `renderEpicFile` (L2's).
   - `CLAUDE.md`, `docs/*.md`, `docs/architect/**`: `/tmp/kg-docs.lock`.
8. Two builders coordinate ONLY by marker files, never by messages. A task whose "Depends on" names other tasks starts with a wait such as
   `until [ -f /tmp/kg-w3/T2.done ]; do sleep 30; done` (one test per named task; run it in the foreground, repeat the call if the tool times out), and its last step is `mkdir -p /tmp/kg-w3 && touch /tmp/kg-w3/<TASK>.done`. Never edit a file the other lane owns.
9. Never `console.log` in `src/pr/` or `src/goal-store.ts`. Command output goes through `out()` / `err()` of `src/pr/cli.ts` (`info:` lines to `err`); `src/pr/epic-goal.ts` and `src/pr/export.ts` return lines and never print.
10. PR5 (no template literal in `src/pr/**`): no string literal or regular expression may contain a template heading, line prefix, column header, status word, none-text or template file name (`EPIC`, `OUTPUT`, `TODO`, `EVIDENCE`, ...). Canonical role and key names (`acceptance_criteria`, `out_of_scope`) and this tool's own fixed forms (`goal:`, `Goal kept:`, `Handed over`) are allowed. `scripts/pr-no-literal-test.ts` enforces it.
11. Only the root session's goal is ever written, keyed by `resolveRoot(sessionId)` (fail open: the id itself). Origin `epic` is written only by `src/pr/epic-goal.ts`, only from a valid approval (`approval.content_sha256` equals the bead's current content hash), never from tool input or an agent's claim.
12. No commit, no `bash install.sh`, no deploy: the coordinator does those. Never read or write `/Users/kiet.phi/Documents/AC_Project/upcoz-mobile/.knowledge-graph` (the owner's live KG) or the real `~/.knowledge-graph/sessions/` (tests set `KG_SESSIONS_DIR` or a temp `HOME`).
13. A task is done when its "Done when" line holds; report the exact command output that shows it.
14. Line numbers are as of 4d7124a and drift: find each spot by the quoted text.

## Lanes and builders

| Lane | Tasks | Builder | Starts after |
|---|---|---|---|
| goal | T1 -> T2 -> T3 | b1 | nothing |
| handover | T5 step 1 at once -> T4 -> T5 rest | b2 | nothing |
| docs | T6 -> T7 | b1 | T6: T3, T4, T5; T7: everything |

Builder load: b1 = T1, T2, T3, T6, T7 (about 2.5 hours); b2 = T4, T5 (about 1.5 hours). Each builder is spawned with `model: "sonnet"`, `effort: "medium"`; its brief says to load `andrej-karpathy-skills:karpathy-guidelines` (or Read its SKILL.md without a Skill tool).

### Who owns which file

| File | Owner |
|---|---|
| `src/goal-store.ts` | T1 |
| `src/pr/epic-goal.ts` (new), `scripts/goal-epic-test.ts` (new) | T2, T3 (Parts A-D: T1 writes the file, T2 and T3 append) |
| `src/pr/cli.ts` (shared, `/tmp/kg-prcli.lock`) | T3 |
| `src/pr/export.ts` (shared with L2, `/tmp/kg-prexport.lock`), `scripts/pr-export-test.ts` | T4 |
| `docs/architect/**` (`/tmp/kg-docs.lock`) | T5 |
| `CLAUDE.md`, `docs/*.md` (`/tmp/kg-docs.lock`) | T6 |

### Shared with L2

The links L2 plan (written in parallel) touches `src/links/`, issue linking and the prime `Refs:` / related lines in `src/cli.ts` `runPrime`. This plan does not edit `src/cli.ts`, `src/links/`, `src/daemon.ts` or `src/tools/`. Files both plans may edit, each under the lock of rule 7:

| File | This plan | L2 (expected) |
|---|---|---|
| `src/pr/export.ts` | `runExport` end + new `handOverRow`, `handOverCallLine`, `recordHandOver` | `renderEpicFile` (the `Related beads:` footer line, PR sub-project 3 index, item 4) |
| `scripts/pr-export-test.ts` | one appended section | possibly one appended section |
| `src/pr/cli.ts` | `runApprove`, the `new` handler | none expected |
| `CLAUDE.md`, `docs/mcp-server.md`, `docs/architect/M10-pr-packet/module.yaml`, `docs/architect/glossary.yaml` | docs of W3/W4 | docs of L2 |

If the coordinator runs both plans at once, it gives both sets of builders rule 7's locks; otherwise it runs them one after the other.

## Spec to task

Every design item W3 and W4's row need, with the one task that builds it. Proof that none is missing (from REPO; prints `missing: none`):

```bash
missing=""; for id in S3-binding S5.1-origin S5.2-approve S5.2-new S5.2-text S5.2-valid S5.3-root S5.4-switch S7-handover S8-module S8-docs S9-test S10-W3 S10-W4 K-6c0e065f; do
  n=$(grep -c "^| $id | T[0-9] |" docs/superpowers/plans/2026-12-09-workflow-tools-w3.md); [ "$n" = "1" ] || missing="$missing $id"; done; echo "missing:${missing:- none}"
```

| Item | Task | Design text it builds |
|---|---|---|
| S3-binding | T2 | 3: `epic` written only by the harness from a valid approval, with the approver and the content hash; no MCP path writes it |
| S5.1-origin | T2 | 5.1: `origin {kind: epic, bead_version, content_sha256, approved_by, approved_at, packet}` (the source line `Source: Epic ...` already exists, W1) |
| S5.2-approve | T3 | 5.2 row `kg pr approve`: no goal, or an `agent`/`manual` goal for the same bead -> the Epic goal, the old one archived `replaced by the approved Epic`; a goal for another bead kept with a line |
| S5.2-new | T3 | 5.2 row `kg pr new <slug> --bead <ref>` on a bead with a valid approval: the same, with the packet's scope |
| S5.2-text | T2 | 5.2 "Text of an Epic goal": title + ` (<ref>)`; scoped AC ids and first lines joined with `; `; first 300 chars of `out_of_scope`; a set without these keys gives the title alone with an `info:` line |
| S5.2-valid | T1 | 5.2 "Approved means only a valid approval"; 5.3 "a new goal_set ... old one archived": the write / same / keep decision |
| S5.3-root | T2 | 5.3, WT-1: a non-root caller never replaces the root's goal (`kg pr new` from a teammate session writes nothing) |
| S5.4-switch | T1 | 5.4 "B's approved Epic replaces it only when it is for B" |
| S7-handover | T4 | 7, row `state_set_context` hand-over: ready export, healthy daemon and a session id -> the row; otherwise the call printed |
| S8-module | T5 | 8, row M10 `src/pr/*` (goal writes in approve and new, hand-over row); gates O1/O2 |
| S8-docs | T6 | 8 docs paragraph (Goal subsystem origins) and 4.2 row `kg pr approve`, `new`, `export` |
| S9-test | T3 | 9 `scripts/goal-epic-test.ts` (Parts A-D across T1-T3, complete in T3) |
| S10-W3 | T7 | 10 W3 "Done when": `goal-epic-test` green; the real-session check (owner checklist) |
| S10-W4 | T7 | 10 W4 "Done when" (row part): a ready export leaves a row `state_resume` returns |
| K-6c0e065f | T2 | decision 6c0e065f: the Epic goal's `issue_ref` is the packet's bead (the Epic), never a step bead |

Not in this plan, on purpose: W4's ready `life_store` calls of `kg pr feedback` (the command arrives with PR sub-project 5, design 10 row W4), W0, W2.

## Where the design cannot be built as written, and what this plan does

1. **Test file of the hand-over row.** Design 9 puts it in `scripts/pr-feedback-test.ts` (extended), which does not exist before PR sub-project 5. The row's cases go into `scripts/pr-export-test.ts` (task T4).
2. **`kg pr approve` "with stdin a pseudo-terminal in the test"** (design 9). As in PR sub-project 3 task A9, the test drives the exported `runApprove` in-process with an injected `confirm` against a temp daemon: the same code after the terminal check, which A9's test already covers.
3. **"`approve` prints the mismatch line"** (design 5.2). W1's `goalMismatchLine` talks about anchoring ("you anchored ..."), which is wrong after an approval. W3 prints its own line from the goal module: `Goal kept: the session goal belongs to bead <x>. To make the approved Epic <ref> the goal: goal_clear {reason: "switching to <ref>"}, then kg pr new or kg pr approve <ref> again.` (a ready call, mech 2).
4. **`kg pr approve` on an already approved bead** writes the goal too (the design names only a successful approval). Without it the line of item 3 could not be acted on: re-running approve is the way back after a kept goal.
5. **An `epic` goal for the same bead.** The design does not say. Unchanged when the content hash is the same and the call names no other packet (approve never replaces it; `kg pr new` for another packet of the same Epic writes that packet's scope); replaced when the hash differs (approved again after an edit).
6. **A scope naming only business rules** gives no `done_criteria` (the packet delivers no acceptance criterion); "all" applies only to an empty scope (PR 8.5).
7. **Hotfix packets.** A hotfix bead is usually free text and unapproved: `kg pr new --hotfix` on one prints nothing about the goal; on an approved bead it writes the goal like full mode.
8. **W3's real-session acceptance** needs a person's `kg pr approve` at a terminal. T7 runs everything else automatically and leaves the owner a 5-step checklist (design 10, W3 "Done when").

## Assumptions

1. `kg pr new` takes the session from `CLAUDE_CODE_SESSION_ID` (it has no `--session` flag in PR 4.1; `kg pr stamp` and `readBead` already read the same variable). Without one it writes no goal and prints one `info:` line.
2. `kg pr approve --session <id>` names the agent's session (`kg pr status` prints the approve line with it). The goal goes to that session's ROOT even when the id is a teammate's: a person at a terminal is not the "non-root caller" WT-1 guards against.
3. An in-process subagent's Bash call carries the lead's `CLAUDE_CODE_SESSION_ID` and no `agent_id`, so `kg pr new` cannot tell it from the lead (honest limit, as design 5.1's). The outcome equals the lead's own run: the goal can only become the approved Epic of the bead named, and a goal for another bead is kept.
4. The hand-over row carries no `current_issue`, so it never moves the anchor (`currentIssueFromRows` takes the newest row WITH a marker).
5. `kg context` re-injects the goal on the next prompt after `kg pr approve` because the goal's hash changed (the W1 injection ledger); no hook is added.
6. Decision `6c0e065f`: sub-project 4's step beads are created after approval and the goal anchor stays on the Epic, so W3 writes `issue_ref` = `packet.bead.ref` / the approved ref, the Epic. Closing a step bead never ends the goal (`kg goal on-close` compares the goal's own `issue_ref`); closing the Epic does.

---

### Task T1: The Epic-goal decision and the replaced reason (M09, `src/goal-store.ts`)

Design 5.2 (approve row: replace an `agent` or `manual` goal for the same bead, keep one for another bead), 5.3 ("A new goal_set ... old one archived (`replaced`)"; archive reason `replaced by the approved Epic`), 5.4. `takeLastEnding` already skips `replaced`; it must skip the longer reason too, or prime would print "Last goal ended: replaced by the approved Epic" next to the new goal.

**Files:**
- Modify: `src/goal-store.ts` (`writeGoal`, `takeLastEnding`, new `EpicGoalDecision`, `decideEpicGoal`, `epicGoalKeptLine`)
- Create: `scripts/goal-epic-test.ts` (header + Part A)

**Depends on:** nothing. **Parallel:** lane `goal`, builder b1.

- [ ] **Step 1: Write the failing test** — `scripts/goal-epic-test.ts`:

```ts
#!/usr/bin/env npx tsx
/**
 * Workflow-tools W3 (design 5.2, 9 "goal-epic-test"): the session goal written by the harness from
 * an approved Epic, origin `epic`. Part A: the pure goal-store decision (T1). Part B:
 * src/pr/epic-goal.ts on a sync-folder bead (T2). Part C: `kg pr new` and `kg prime` through the
 * CLI (T3). Part D: `runApprove` against a temp daemon (T3; needs `npm run build`).
 * Temp folders only: never the live KG, never the real ~/.knowledge-graph/sessions/.
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { decideEpicGoal, epicGoalKeptLine, writeGoal, readGoal, takeLastEnding, goalArchiveDir, archiveGoal } from '../src/goal-store.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const REPO = new URL('..', import.meta.url).pathname;
const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'kg-goal-epic-')));
// Read at call time by sessionsDir(); set before any root is resolved (and before a temp daemon forks).
process.env.KG_SESSIONS_DIR = join(TMP, 'sessions');
const archived = (kgDir: string) => (existsSync(goalArchiveDir(kgDir)) ? readdirSync(goalArchiveDir(kgDir)) : [])
  .map(f => JSON.parse(readFileSync(join(goalArchiveDir(kgDir), f), 'utf-8')) as { goal: string; end_reason: string });

console.error('\n📋 Part A: decideEpicGoal and the replaced reason (task T1)');
{
  const kg = join(TMP, 'a', '.knowledge-graph');
  const epic = { issue_ref: 'kgt-e1', content_sha256: 'a'.repeat(64) };
  const agentGoal = { goal: 'g', issue_ref: 'kgt-e1', origin: { kind: 'agent' as const }, session_id: 'R', set_at: '' };
  assert(decideEpicGoal(null, epic).action === 'write', 'no goal: write');
  assert(decideEpicGoal(agentGoal, epic).action === 'write', 'an agent goal for the same bead: write (replace)');
  assert(decideEpicGoal({ ...agentGoal, origin: { kind: 'manual' } }, epic).action === 'write', 'a manual goal for the same bead: write (replace)');
  const epicGoal = { ...agentGoal, origin: { kind: 'epic' as const, content_sha256: epic.content_sha256, packet: 'p1' } };
  assert(decideEpicGoal(epicGoal, epic).action === 'same', 'the same approved Epic from kg pr approve (no packet): unchanged');
  assert(decideEpicGoal(epicGoal, { ...epic, packet: 'p1' }).action === 'same', 'the same Epic and the same packet: unchanged');
  assert(decideEpicGoal(epicGoal, { ...epic, packet: 'p2' }).action === 'write', 'another packet of the same Epic: write (its scope)');
  assert(decideEpicGoal(epicGoal, { ...epic, content_sha256: 'b'.repeat(64) }).action === 'write', 'approved again after an edit (new hash): write');
  const otherGoal = { ...agentGoal, issue_ref: 'kgt-other' };
  const other = decideEpicGoal(otherGoal, epic);
  assert(other.action === 'keep' && other.line === epicGoalKeptLine(otherGoal, 'kgt-e1'), 'a goal for another bead: kept (5.4)', JSON.stringify(other));
  assert(other.action === 'keep' && other.line === 'Goal kept: the session goal belongs to bead kgt-other. To make the approved Epic kgt-e1 the goal: goal_clear {reason: "switching to kgt-e1"}, then kg pr new or kg pr approve kgt-e1 again.', 'the kept line names the ready calls', other.action === 'keep' ? other.line : '');
  const noRef = decideEpicGoal({ goal: 'g', session_id: 'R', set_at: '' }, epic);
  assert(noRef.action === 'keep' && noRef.line.startsWith('Goal kept: the session goal is not tied to a bead.'), 'a goal with no bead: kept', JSON.stringify(noRef));

  writeGoal(kg, 'R1', { goal: 'first', issue_ref: 'kgt-e1' });
  writeGoal(kg, 'R1', { goal: 'second', issue_ref: 'kgt-e1' }, { kind: 'epic' }, 'replaced by the approved Epic');
  const arch = archived(kg);
  assert(arch.length === 1 && arch[0].goal === 'first' && arch[0].end_reason === 'replaced by the approved Epic', 'writeGoal archives the old goal with the given reason', JSON.stringify(arch));
  assert(readGoal(kg, 'R1')?.goal === 'second' && readGoal(kg, 'R1')?.origin?.kind === 'epic', 'the new goal is written with its origin');
  writeGoal(kg, 'R1', { goal: 'third' });
  assert(archived(kg).some(a => a.goal === 'second' && a.end_reason === 'replaced'), 'the default reason stays replaced');
  assert(takeLastEnding(kg, 'R1') === null, 'takeLastEnding never reports a replacement, whatever follows "replaced"');
  archiveGoal(kg, 'R1', 'bead kgt-e1 closed');
  assert(takeLastEnding(kg, 'R1')?.end_reason === 'bead kgt-e1 closed', 'a real ending is still reported');
}

// <parts-b-c-d>
// </parts-b-c-d>

rmSync(TMP, { recursive: true, force: true });
console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx tsx scripts/goal-epic-test.ts`
Expected: FAIL at import: `does not provide an export named 'decideEpicGoal'` (or `epicGoalKeptLine`).

- [ ] **Step 3: Implement** in `src/goal-store.ts`

(a) `writeGoal` gains a last parameter; replace the function's signature and its archive line:

```ts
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
  if (readGoal(kgDir, s)) archiveGoal(kgDir, s, replacedReason);
```

(the rest of the function is unchanged; update its doc comment's "archived first as `replaced`" to "archived first as `replacedReason` (default `replaced`)").

(b) In `takeLastEnding`, the line
`if (rec.session_id !== s || rec.reported || rec.end_reason === 'replaced') continue;`
becomes
`if (rec.session_id !== s || rec.reported || String(rec.end_reason ?? '').startsWith('replaced')) continue;`
and its doc comment's "(`replaced` never counts)" becomes "(a replacement, any reason starting with `replaced`, never counts)".

(c) After `originForCliSet`, add:

```ts
/** W3 (design 5.2): what an approved Epic does to the root's current goal. */
export type EpicGoalDecision = { action: 'write' } | { action: 'same' } | { action: 'keep'; line: string };

/**
 * No goal, or a goal for the same bead -> write (the approved Epic replaces an agent or manual goal,
 * and an older epic goal of other content or another packet). The same Epic again (same hash, and no
 * other packet named) -> same. A goal for another bead, or one tied to no bead, is kept (5.4).
 */
export function decideEpicGoal(
  current: GoalRecord | null,
  epic: { issue_ref: string; content_sha256: string; packet?: string },
): EpicGoalDecision {
  if (!current) return { action: 'write' };
  if (current.issue_ref !== epic.issue_ref) return { action: 'keep', line: epicGoalKeptLine(current, epic.issue_ref) };
  const o = current.origin;
  if (o?.kind === 'epic' && o.content_sha256 === epic.content_sha256 && (epic.packet === undefined || epic.packet === o.packet)) {
    return { action: 'same' };
  }
  return { action: 'write' };
}

/** The line printed when the root's goal is kept (mech 2: names the ready calls). */
export function epicGoalKeptLine(current: GoalRecord, ref: string): string {
  const owner = current.issue_ref ? `belongs to bead ${current.issue_ref}` : 'is not tied to a bead';
  return `Goal kept: the session goal ${owner}. To make the approved Epic ${ref} the goal: ` +
    `goal_clear {reason: "switching to ${ref}"}, then kg pr new or kg pr approve ${ref} again.`;
}
```

- [ ] **Step 4: Run the tests and see them pass**

Run: `npx tsx scripts/goal-epic-test.ts` — expected: Part A all ✅, `0 failed`, exit 0.
Run: `npx tsx scripts/goal-test.ts` — expected: exit 0 (Parts B/W/C need the current `dist/`; if `dist/` is missing, build under the lock first). Run `npx tsc --noEmit -p .` — expected: clean.

- [ ] **Step 5: Mark done** — `mkdir -p /tmp/kg-w3 && touch /tmp/kg-w3/T1.done`

**Done when:** `goal-epic-test.ts` Part A and `goal-test.ts` exit 0, `tsc` clean.

---

### Task T2: The Epic goal text and its writer (M10, new `src/pr/epic-goal.ts`)

Design 3 (only the harness writes `epic`, from a valid approval), 5.1 (the origin's fields), 5.2 "Text of an Epic goal" (through the Epic roles, never headings; nothing else enters the goal), 5.3 / WT-1 (a teammate session writes no goal), decision 6c0e065f (the goal's bead is the Epic).

**Files:**
- Create: `src/pr/epic-goal.ts`
- Modify: `scripts/goal-epic-test.ts` (Part B, inside `// <parts-b-c-d>`)

**Depends on:** T1 (same lane). **Parallel:** lane `goal`, builder b1. T5 step 1 (b2) adds the file to M10's `owns` before it exists, so the checker stays at 0.

- [ ] **Step 1: Write the failing test** — add to the imports of `scripts/goal-epic-test.ts`:

```ts
import { makePrProject, writeBead, epicDescription, FIX_TITLE, BEAD_REF } from './fixtures/pr-fixture.js';
import { readBeadFromSync } from '../src/pr/bead.js';
import { epicGoalInput, applyEpicGoal, NON_GOALS_MAX } from '../src/pr/epic-goal.js';
import { writeSession } from '../src/session-store.js';
import type { TemplateSet } from '../src/pr/templates.js';
```

and inside `// <parts-b-c-d>`:

```ts
console.error('\n📋 Part B: the Epic goal text and applyEpicGoal (task T2)');
{
  const fx = makePrProject({ prefix: 'kg-goal-epic-b-' });
  try {
    const set = fx.set();
    writeBead(fx.kgDir, BEAD_REF, FIX_TITLE, epicDescription(set), 3, 'Kiet');
    const bead = readBeadFromSync(fx.kgDir, BEAD_REF)!;
    let r = epicGoalInput(set, bead, []);
    assert(r.input.goal === `${FIX_TITLE} (${BEAD_REF})` && r.input.issue_ref === BEAD_REF, 'goal = the bead title plus (ref); issue_ref = the Epic (6c0e065f)', JSON.stringify(r.input));
    assert(r.input.done_criteria === 'AC-1 A customer can export selected invoices in one go.; AC-2 An export of up to 500 invoices completes and is audited.', 'no scope: every acceptance criterion, id and line, joined with "; "', r.input.done_criteria);
    assert(r.input.non_goals === 'Text for out_of_scope.' && r.info.length === 0, 'non_goals from the keyed section out_of_scope', JSON.stringify(r));
    r = epicGoalInput(set, bead, ['AC-2', 'BR-1']);
    assert(r.input.done_criteria === 'AC-2 An export of up to 500 invoices completes and is audited.', 'a scope: only the scoped criteria', r.input.done_criteria);
    assert(epicGoalInput(set, bead, ['BR-1']).input.done_criteria === undefined, 'a scope of business rules only: no done criteria');
    const long = { ...bead, description: bead.description.replace('Text for out_of_scope.', 'x'.repeat(400)) };
    assert(epicGoalInput(set, long, []).input.non_goals?.length === NON_GOALS_MAX && NON_GOALS_MAX === 300, 'non_goals keeps the first 300 characters');
    const bare: TemplateSet = JSON.parse(JSON.stringify(set));
    const er = bare.roles[bare.set.bead];
    er.sections = (er.sections ?? []).filter(d => d.role !== 'acceptance_criteria' && d.key !== 'out_of_scope');
    r = epicGoalInput(bare, bead, []);
    assert(r.input.done_criteria === undefined && r.input.non_goals === undefined && r.info.length === 2 && r.info.every(l => l.startsWith('info: ')), 'a set without these keys: the title alone, with info lines', JSON.stringify(r));

    const approval = bead.approval!;
    const base = { kgDir: fx.kgDir, bead, approval, set, scope: [] as string[] };
    let lines = applyEpicGoal({ ...base, sessionId: 'W3-R1', by: 'person' });
    let g = readGoal(fx.kgDir, 'W3-R1');
    assert(g?.origin?.kind === 'epic' && g.origin.bead_version === 3 && g.origin.approved_by === 'Kiet' && g.origin.approved_at === approval.at
      && g.origin.content_sha256 === bead.contentSha256 && g.origin.packet === undefined && g.issue_ref === BEAD_REF,
      'no goal: the Epic goal is written with origin epic, version, approver, time and hash', JSON.stringify(g));
    assert(lines.includes(`goal: the session goal is now the approved Epic ${BEAD_REF} v3, approved by Kiet`), 'it says so', lines.join('\n'));
    lines = applyEpicGoal({ ...base, sessionId: 'W3-R1', by: 'person' });
    assert(lines.includes(`goal: unchanged, already the approved Epic ${BEAD_REF}`), 'the same Epic again: unchanged', lines.join('\n'));

    writeGoal(fx.kgDir, 'W3-R2', { goal: 'agent goal', issue_ref: BEAD_REF });
    lines = applyEpicGoal({ ...base, sessionId: 'W3-R2', by: 'agent', packet: 'bulk-export' });
    g = readGoal(fx.kgDir, 'W3-R2');
    assert(g?.origin?.kind === 'epic' && g.origin.packet === 'bulk-export' && lines.some(l => l.endsWith('(replaced "agent goal")')), 'an agent goal for the same bead: replaced, the packet recorded', lines.join('\n'));
    assert(archived(fx.kgDir).some(a => a.goal === 'agent goal' && a.end_reason === 'replaced by the approved Epic'), 'the old goal is archived as replaced by the approved Epic');

    writeGoal(fx.kgDir, 'W3-R3', { goal: 'other work', issue_ref: 'upcozm-other01' });
    lines = applyEpicGoal({ ...base, sessionId: 'W3-R3', by: 'person' });
    assert(readGoal(fx.kgDir, 'W3-R3')?.goal === 'other work' && lines.some(l => l.startsWith('Goal kept: the session goal belongs to bead upcozm-other01')), 'a goal for another bead: kept, with the line', lines.join('\n'));

    writeSession({ id: 'W3-LEAD' });
    writeSession({ id: 'W3-TM', parent_id: 'W3-LEAD' });
    lines = applyEpicGoal({ ...base, sessionId: 'W3-TM', by: 'agent' });
    assert(readGoal(fx.kgDir, 'W3-LEAD') === null && readGoal(fx.kgDir, 'W3-TM') === null && (lines[0] ?? '').startsWith('info: goal not written: the session goal belongs to the lead session'), 'kg pr new from a teammate session: no goal written (WT-1)', lines.join('\n'));
    applyEpicGoal({ ...base, sessionId: 'W3-TM', by: 'person' });
    assert(readGoal(fx.kgDir, 'W3-LEAD')?.origin?.kind === 'epic' && readGoal(fx.kgDir, 'W3-TM') === null, "kg pr approve naming a teammate's session: the goal goes to its root");

    lines = applyEpicGoal({ ...base, sessionId: 'W3-R4', approval: { ...approval, content_sha256: 'f'.repeat(64) }, by: 'person' });
    assert(readGoal(fx.kgDir, 'W3-R4') === null && (lines[0] ?? '').startsWith('info: goal not written: the approval does not match'), 'an approval of other content: no goal (design 5.2 "valid approval")', lines.join('\n'));
    lines = applyEpicGoal({ ...base, sessionId: '', by: 'agent' });
    assert((lines[0] ?? '').startsWith('info: no session id'), 'no session id: one info line, nothing written', lines.join('\n'));
  } finally { fx.cleanup(); }
}
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx tsx scripts/goal-epic-test.ts`
Expected: FAIL at import: `Cannot find module '../src/pr/epic-goal.js'`.

- [ ] **Step 3: Implement** — create `src/pr/epic-goal.ts`:

```ts
/**
 * Workflow-tools W3 (design 5.2): the session goal the harness writes from an approved Epic, origin
 * `epic`. Read through the Epic roles (the role acceptance_criteria and the keyed section
 * out_of_scope), never through headings. Called by `kg pr approve` and `kg pr new` after a valid
 * approval; written only for the ROOT session (WT-1). Returns lines; prints nothing.
 */
import { decideEpicGoal, readGoal, writeGoal, type GoalInput, type GoalOrigin } from '../goal-store.js';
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
  if (!o.sessionId) return ['info: no session id; no goal written (kg pr new reads CLAUDE_CODE_SESSION_ID, kg pr approve takes --session)'];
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
  writeGoal(o.kgDir, root, input, origin, 'replaced by the approved Epic');
  const replaced = current ? ` (replaced "${current.goal}")` : '';
  return [...info, `goal: the session goal is now the approved Epic ${o.bead.ref} v${o.bead.version}, approved by ${o.approval.by}${replaced}`];
}
```

- [ ] **Step 4: Run the tests and see them pass**

Run: `npx tsx scripts/goal-epic-test.ts` — expected: Parts A and B all ✅, exit 0.
Run: `npx tsc --noEmit -p .` and `npx tsx scripts/pr-no-literal-test.ts` — expected: clean / exit 0.

- [ ] **Step 5: Mark done** — `mkdir -p /tmp/kg-w3 && touch /tmp/kg-w3/T2.done`

**Done when:** Parts A and B green, `tsc` clean, no-literal test green.

---

### Task T3: `kg pr new` and `kg pr approve` write the goal (M10, `src/pr/cli.ts`)

Design 5.2 rows `kg pr approve` and `kg pr new`; 10 W3 "the person's `kg pr approve` makes the agent's next prime show the Epic goal with `Source: Epic ..., approved by ...`". Items 3, 4 and 7 of "Where the design cannot be built as written".

**Files:**
- Modify: `src/pr/cli.ts` (`runApprove`, the `new` handler; CLI lock `/tmp/kg-prcli.lock`)
- Modify: `scripts/goal-epic-test.ts` (Parts C, D)

**Depends on:** T2 (same lane). **Parallel:** lane `goal`, builder b1.

- [ ] **Step 1: Write the failing test** — add to the imports of `scripts/goal-epic-test.ts`:

```ts
import { spawnSync } from 'child_process';
import { TSX, CLI, type PrProjectFixture } from './fixtures/pr-fixture.js';
import { runApprove } from '../src/pr/cli.js';
```

(merge `TSX`, `CLI` and the type into the existing `./fixtures/pr-fixture.js` import line), and after Part B, still inside `// <parts-b-c-d>`:

```ts
console.error('\n📋 Part C: kg pr new and kg prime through the CLI (task T3)');
{
  const run = (fx: PrProjectFixture, args: string[], sid: string, input?: string) => {
    const r = spawnSync(TSX, [CLI, ...args], { cwd: fx.root, encoding: 'utf-8', input,
      env: { ...fx.env, CLAUDE_CODE_SESSION_ID: sid, TMUX_PANE: '', CLAUDE_CODE_MESSAGING_SOCKET: '' } });
    return { status: r.status, out: r.stdout ?? '', err: r.stderr ?? '' };
  };
  const fx = makePrProject({ prefix: 'kg-goal-epic-c-' });
  try {
    writeBead(fx.kgDir, BEAD_REF, FIX_TITLE, epicDescription(fx.set()), 1, 'Kiet');
    writeBead(fx.kgDir, 'upcozm-free001', 'Free text bead', 'No Epic here.');
    let r = run(fx, ['pr', 'new', 'bulk-export', '--bead', BEAD_REF, '--scope', 'AC-2,BR-1'], 'W3-NEW');
    const g = readGoal(fx.kgDir, 'W3-NEW');
    assert(r.status === 0 && r.out.includes(`goal: the session goal is now the approved Epic ${BEAD_REF} v1, approved by Kiet`), 'kg pr new on an approved bead: exit 0 and the goal line', r.out + r.err);
    assert(g?.origin?.kind === 'epic' && g.origin.packet === 'bulk-export' && g.done_criteria === 'AC-2 An export of up to 500 invoices completes and is audited.', 'the goal carries the packet and its scope', JSON.stringify(g));
    r = run(fx, ['pr', 'new', 'free', '--bead', 'upcozm-free001', '--branch', 'feat/free'], 'W3-FREE');
    assert(r.status === 0 && readGoal(fx.kgDir, 'W3-FREE') === null && r.err.includes('info: no goal written: bead upcozm-free001 has no valid approval (kg pr approve upcozm-free001)'), 'kg pr new on an unapproved bead: no goal, one info line', r.out + r.err);
    const p = run(fx, ['prime'], 'W3-NEW', JSON.stringify({ source: 'startup', session_id: 'W3-NEW' }));
    assert(p.out.includes(`Source: Epic ${BEAD_REF} v1, approved by Kiet 2026-12-09`), "the next prime shows the Epic goal's source line", p.out.slice(0, 3000) + p.err);
  } finally { fx.cleanup(); }
}

console.error('\n📋 Part D: kg pr approve writes the Epic goal (task T3; needs npm run build)');
{
  if (!existsSync(join(REPO, 'dist', 'cli.js'))) assert(false, 'dist/cli.js exists (run npm run build)');
  else {
    const { startTempDaemon } = await import('./fixtures/pr-daemon.js');
    const fx = makePrProject({ prefix: 'kg-goal-epic-d-' });
    const d = await startTempDaemon(fx.root);
    try {
      const userFile = join(fx.home, '.knowledge-graph', 'knowledge.json');
      const desc = epicDescription(fx.set());
      const e1 = (await d.rpc('issue_create', { title: FIX_TITLE, description: desc, source: 'prompt' }) as { issue_ref: string }).issue_ref;
      const e2 = (await d.rpc('issue_create', { title: 'Second epic', description: desc, source: 'prompt' }) as { issue_ref: string }).issue_ref;
      const root = d.sessionId; // no dictionary record: its own root
      writeGoal(fx.kgDir, root, { goal: 'agent goal for e1', issue_ref: e1 });
      const printed: string[] = [];
      const approve = (ref: string) => runApprove({ root: fx.root, ref, by: 'Kiet', sessionId: d.sessionId, waitMs: 20000, userFile, env: {},
        confirm: async () => true, print: (l) => printed.push(l) });
      let code = await approve(e1);
      const g = readGoal(fx.kgDir, root);
      assert(code === 0 && g?.origin?.kind === 'epic' && g.origin.approved_by === 'Kiet' && g.issue_ref === e1
        && (g.done_criteria ?? '').startsWith('AC-1 ') && g.non_goals === 'Text for out_of_scope.',
        "approve replaces the agent goal for the same bead with the Epic goal", `${code} ${JSON.stringify(g)} ${printed.join(' | ')}`);
      assert(archived(fx.kgDir).some(a => a.goal === 'agent goal for e1' && a.end_reason === 'replaced by the approved Epic'), 'the agent goal is archived as replaced by the approved Epic');
      printed.length = 0;
      code = await approve(e2);
      assert(code === 0 && readGoal(fx.kgDir, root)?.issue_ref === e1 && printed.some(l => l.startsWith(`Goal kept: the session goal belongs to bead ${e1}`)), 'approving another bead keeps the goal and prints the kept line', printed.join(' | '));
      archiveGoal(fx.kgDir, root, 'switching');
      printed.length = 0;
      code = await approve(e2);
      assert(code === 0 && printed.some(l => l.startsWith('already approved')) && readGoal(fx.kgDir, root)?.issue_ref === e2, 'approve on an already approved bead writes the goal when the session has none', printed.join(' | '));
    } finally { await d.stop(); fx.cleanup(); }
  }
}
```

- [ ] **Step 2: Run it and see it fail**

Build under the build lock (rule 6) if `dist/` is missing. Run: `npx tsx scripts/goal-epic-test.ts`
Expected: Part C `❌ kg pr new on an approved bead: exit 0 and the goal line` (no goal line), `❌ the goal carries ...`, `❌ the next prime ...`; Part D `❌ approve replaces the agent goal ...` (the goal is still the agent's).

- [ ] **Step 3: Implement** in `src/pr/cli.ts` (take `/tmp/kg-prcli.lock`, re-read the file)

(a) Imports: add `import { applyEpicGoal } from './epic-goal.js';` after the `./bead.js` import (`approvalValid` and `cliSessionId` are already imported).

(b) `runApprove`: the "already approved" line

```ts
  if (approvalValid(bead)) { o.print(`already approved by ${bead.approval!.by} ${bead.approval!.at.slice(0, 10)}`); return EXIT.OK; }
```

becomes

```ts
  if (approvalValid(bead)) {
    o.print(`already approved by ${bead.approval!.by} ${bead.approval!.at.slice(0, 10)}`);
    // W3 (design 5.2): an approved Epic becomes the root's goal; re-running approve is the way back after a kept goal
    for (const l of applyEpicGoal({ kgDir: project.kgDir, sessionId: o.sessionId, bead, approval: bead.approval!, set, scope: [], by: 'person' })) o.print(l);
    return EXIT.OK;
  }
```

and right after `const a = await approveBead(project, { ... });` add

```ts
  for (const l of applyEpicGoal({ kgDir: project.kgDir, sessionId: o.sessionId, bead, approval: a, set, scope: [], by: 'person' })) o.print(l);
```

(before the `waitForSyncApproval` poll: the goal is local and does not wait for the team's copy).

(c) The `new` handler: hoist the scope and write the goal after the packet lines. The block

```ts
    const modeFiles = effectiveModes(active.set, modesSetting)[mode];
    try {
      const r = createPacket(project.kgDir, {
        id, mode, branch, target, bead, set: active.set, modeFiles,
        scope: typeof flags.scope === 'string' ? flags.scope.split(',').map(s => s.trim()).filter(Boolean) : [],
```

becomes

```ts
    const modeFiles = effectiveModes(active.set, modesSetting)[mode];
    const scope = typeof flags.scope === 'string' ? flags.scope.split(',').map(s => s.trim()).filter(Boolean) : [];
    try {
      const r = createPacket(project.kgDir, {
        id, mode, branch, target, bead, set: active.set, modeFiles,
        scope,
```

and the lines

```ts
      for (const f of r.files) out(`  ${f}`);
      return EXIT.OK;
```

become

```ts
      for (const f of r.files) out(`  ${f}`);
      // W3 (design 5.2): on an approved Epic the packet's scope becomes the root's goal; a hotfix's free-text bead says nothing
      const goalLines = bead.approval && approvalValid(bead)
        ? applyEpicGoal({ kgDir: project.kgDir, sessionId: cliSessionId(), bead, approval: bead.approval, set: active.set, scope, packet: id, by: 'agent' })
        : mode === 'full' ? [`info: no goal written: bead ${bead.ref} has no valid approval (kg pr approve ${bead.ref})`] : [];
      for (const l of goalLines) (l.startsWith('info:') ? err : out)(l);
      return EXIT.OK;
```

Release the lock.

- [ ] **Step 4: Run the tests and see them pass**

Build under the build lock (rule 6), then:
Run: `npx tsx scripts/goal-epic-test.ts` — expected: Parts A-D all ✅, exit 0.
Run: `npx tsx scripts/pr-bead-test.ts; npx tsx scripts/pr-packet-test.ts; npx tsx scripts/pr-cli-test.ts` — expected: each exit 0 (they call `approve` and `new`; the new `info:` line goes to stderr).
Run: `npx tsc --noEmit -p .` and `npx tsx scripts/pr-no-literal-test.ts` — expected: clean / exit 0.

- [ ] **Step 5: Mark done** — `mkdir -p /tmp/kg-w3 && touch /tmp/kg-w3/T3.done`

**Done when:** `goal-epic-test.ts` exits 0 with Part D run, the three PR tests exit 0, `tsc` and no-literal clean.

---

### Task T4: The hand-over row of a ready export (W4, M10, `src/pr/export.ts`)

Design 7, row "`state_set_context` hand-over row": `kg pr export` without `--draft`, with a healthy daemon and a known session id (PR 4.1), appends `{focus: "Handed over <packet> for <ref>", next_step: "wait for review; then kg pr feedback <file>", refs: [<change url>]}`; otherwise it prints that call. PR 7.8, last line. Design 10 W4 "Done when" (row part): `state_resume` returns it in the next session. Deviation 1 (test file).

**Files:**
- Modify: `src/pr/export.ts` (`runExport` end; new `handOverRow`, `handOverCallLine`, `recordHandOver`; lock `/tmp/kg-prexport.lock`)
- Modify: `scripts/pr-export-test.ts` (one appended section, before the final results line)

**Depends on:** nothing (do T5 step 1 first). **Parallel:** lane `handover`, builder b2.

- [ ] **Step 1: Write the failing test** — in `scripts/pr-export-test.ts`, extend the import from `../src/pr/export.js` with `handOverRow, handOverCallLine, recordHandOver`, and append before the results line:

```ts
console.error('\n📋 W4: the hand-over row (workflow-tools design 7; task T4)');
{
  const g = await makeGoodPacket();
  try {
    let r = await runExport({ root: g.root, draft: true, sessionId: '', userFile: userFileOf(g), env: {} });
    assert(r.exitCode === 0 && !r.lines.some(l => l.includes('state_set_context')), 'a draft export records no hand-over and prints no call', r.lines.join('\n'));
    r = await runExport({ root: g.root, draft: false, url: URL, sessionId: '', userFile: userFileOf(g), env: {} });
    const row = handOverRow(g.id, g.beadRef, URL);
    assert(row.focus === `Handed over ${g.id} for ${g.beadRef}` && row.next_step === 'wait for review; then kg pr feedback <file>' && JSON.stringify(row.refs) === JSON.stringify([URL]), 'the row holds the packet, the bead and the change address', JSON.stringify(row));
    assert(r.exitCode === 0 && r.lines[r.lines.length - 1] === handOverCallLine(row) && handOverCallLine(row).startsWith('next: record the hand-over: state_set_context {'), 'a ready export without a daemon or session prints the ready call last', r.lines.join('\n'));
    assert(JSON.stringify(handOverRow('p', 'r', '').refs) === '[]', 'no address recorded yet: refs is empty');
  } finally { g.cleanup(); }
}

// needs `npm run build`: a temp daemon of a scratch project (fake Ollama)
{
  if (!existsSync(join(new URL('..', import.meta.url).pathname, 'dist', 'cli.js'))) assert(false, 'dist/cli.js exists (run npm run build)');
  else {
    const { startTempDaemon } = await import('./fixtures/pr-daemon.js');
    const { makePrProject } = await import('./fixtures/pr-fixture.js');
    const fx = makePrProject({ prefix: 'kg-w4-' });
    const d = await startTempDaemon(fx.root);
    try {
      const row = handOverRow('bulk-export', 'upcozm-fix0001', URL);
      assert(await recordHandOver(fx.project(), d.sessionId, row), 'a healthy daemon and a session id: the row is recorded');
      const ctx = await d.rpc('state_get_context', { session_id: d.sessionId }) as { latest: { focus: string; next_step: string | null; refs: string[] } | null };
      assert(ctx.latest?.focus === row.focus && ctx.latest?.next_step === row.next_step && (ctx.latest?.refs ?? []).includes(URL), 'state_get_context returns the hand-over row', JSON.stringify(ctx.latest));
      assert(JSON.stringify(await d.rpc('state_resume', {})).includes(row.focus), 'state_resume (what the next session reads) returns it');
      assert(!(await recordHandOver(fx.project(), '', row)), 'no session id: nothing recorded (the call is printed instead)');
    } finally { await d.stop(); fx.cleanup(); }
  }
}
```

If `scripts/pr-export-test.ts` does not import `existsSync` and `join` already, add them (it imports both at 4d7124a).

- [ ] **Step 2: Run it and see it fail**

Build under the build lock if `dist/` is missing. Run: `npx tsx scripts/pr-export-test.ts`
Expected: FAIL at import: `does not provide an export named 'handOverRow'`.

- [ ] **Step 3: Implement** in `src/pr/export.ts` (take `/tmp/kg-prexport.lock`, re-read the file)

(a) Imports: the `./bead.js` import becomes `import { approvalValid, healthyDaemonUrl, type BeadProject, type BeadRead } from './bead.js';` and add `import { cliSessionId, resolveRoot } from '../session-store.js';`.

(b) Above `runExport`, add:

```ts
/** Workflow-tools W4 (design 7): the session-state row a ready export leaves. */
export interface HandOverRow { focus: string; next_step: string; refs: string[] }

export function handOverRow(packetId: string, beadRef: string, changeUrl: string): HandOverRow {
  return { focus: `Handed over ${packetId} for ${beadRef}`, next_step: 'wait for review; then kg pr feedback <file>', refs: changeUrl ? [changeUrl] : [] };
}

/** mech 2: the ready call printed when the row cannot be recorded. */
export function handOverCallLine(row: HandOverRow): string {
  return `next: record the hand-over: state_set_context ${JSON.stringify(row)}`;
}

/**
 * mech 1: append the row through a healthy daemon of THIS project (never starts one), keyed by the
 * root of `sessionId` like every MCP call (the row carries no current_issue, so the anchor stays).
 * False when there is no session id, no healthy daemon, or the daemon refused.
 */
export async function recordHandOver(project: BeadProject, sessionId: string, row: HandOverRow): Promise<boolean> {
  if (!sessionId) return false;
  const url = await healthyDaemonUrl(project);
  if (!url) return false;
  let root = sessionId;
  try { root = resolveRoot(sessionId); } catch { /* fail open: the id itself */ }
  try {
    const res = await fetch(`${url}/rpc`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'state_set_context', params: { ...row, session_id: root, client_session_id: sessionId }, id: 1 }),
      signal: AbortSignal.timeout(5000),
    });
    const body = await res.json() as { result?: unknown; error?: unknown };
    return !body.error && !!body.result;
  } catch {
    return false;
  }
}
```

(c) At the end of `runExport`, the lines

```ts
  if (gate.exitCode !== 0) lines.push(`draft: the gate is not passed (${gate.lines.length} problems); the files hold what exists`, ...gate.lines);
  return { exitCode: 0, dir, files, lines, info };
```

become

```ts
  if (gate.exitCode !== 0) lines.push(`draft: the gate is not passed (${gate.lines.length} problems); the files hold what exists`, ...gate.lines);
  // workflow-tools W4 (design 7): a ready export records the hand-over in the session state, else prints the call
  if (!eo.draft) {
    const row = handOverRow(o.packet.id, o.packet.bead.ref, o.packet.change.url);
    const sid = eo.sessionId ?? cliSessionId(undefined, eo.env ?? process.env);
    lines.push(await recordHandOver(o.project, sid, row) ? 'recorded the hand-over in the session state (state_set_context)' : handOverCallLine(row));
  }
  return { exitCode: 0, dir, files, lines, info };
```

Update the file's header comment: after "records the hashes in `handed_over`" add "; a ready export also records the hand-over row in the session state (workflow-tools W4)". Release the lock.

- [ ] **Step 4: Run the tests and see them pass**

Build under the build lock (rule 6), then:
Run: `npx tsx scripts/pr-export-test.ts` — expected: every case ✅ (the earlier ones unchanged), exit 0.
Run: `npx tsx scripts/pr-hook-test.ts; npx tsx scripts/pr-cli-test.ts` — expected: exit 0 (they run `kg pr export`).
Run: `npx tsc --noEmit -p .` and `npx tsx scripts/pr-no-literal-test.ts` — expected: clean / exit 0.

- [ ] **Step 5: Mark done** — `mkdir -p /tmp/kg-w3 && touch /tmp/kg-w3/T4.done`

**Done when:** `pr-export-test.ts` exits 0 with the daemon section run, `pr-hook-test` and `pr-cli-test` exit 0, `tsc` and no-literal clean.

---

### Task T5: Architecture docs (M10 owns and does, decision D004, two outputs; M09 and M05 inputs)

Design 8 (M10 row: goal writes in approve and new, hand-over row), gates O1/O2 (every `src/pr/*.ts` file is owned by exactly one module; a PROPOSED module's `owns` may name a file not written yet), the contract conventions of `docs/architect/stages.yaml` (steps numbered across stages; stage 6 "SHIP A CHANGE" holds steps 49-51 today; 52 and 53 are free).

**Files:**
- Modify: `docs/architect/M10-pr-packet/module.yaml`, `contract.yaml`
- Create: `docs/architect/M10-pr-packet/decisions/D004-the-epic-goal-is-written-by-the-harness-from-a-valid-approval.yaml`, `docs/architect/M10-pr-packet/examples/epic_goal.schema.yaml`
- Modify: `docs/architect/M09-hooks-goal-and-sessions/contract.yaml`; `docs/architect/M05-work-tracking/contract.yaml`
- Generated: `README.md` files, diagram specs and PNGs that `gen` / `render --stale` rewrite

**Depends on:** nothing (step 2 at once, before T2 creates the file). **Parallel:** lane `handover`, builder b2. All edits under `/tmp/kg-docs.lock`.

- [ ] **Step 1: Load the skill `architect-docs`** and read `~/.claude/skills/architect-docs/references/gates.md`. Commands, from REPO: `A=~/.claude/skills/architect-docs/scripts/archdocs.mjs; node $A check`. Expected now: `archdocs check: 0 violation(s) in docs/architect`.

- [ ] **Step 2: M10 `module.yaml` owns** (first, at once): `owns` gains after `"src/pr/export.ts"`:

```yaml
  - "src/pr/epic-goal.ts"
```

Run `node $A check` — expected: 0 violations (a PROPOSED module may own a file not written yet; if the checker says otherwise, report it and wait for `/tmp/kg-w3/T2.done` before re-running).

- [ ] **Step 3: M10 `module.yaml` text**

- `build_note:` becomes `"sub-projects 2 and 3: settings, templates, linter, evidence capture, bead approval, gate, hook, hand-over; workflow tools W3 (goal from the approved Epic) and W4's hand-over row"`.
- `responsibilities.does` gains, after `"Record who wrote each slot (provenance)"`:

```yaml
    - "Write the session goal from an approved Epic for the root session (origin epic)"
    - "Record a ready hand-over in the session state"
```

- `responsibilities.does_not` gains `- "Write a goal from an agent's claim, or for a subagent or teammate session"`.

- [ ] **Step 4: Outputs and their schema**

Append to M10 `contract.yaml` `outputs:` (shape of the existing `handover_folder`; if the checker names other valid values for `to`, `format` or `step`, use the ones its message names):

```yaml
  - id: epic_goal
    label: "Epic goal"
    to: M09
    stage: 6
    step: 52
    format: file
    schema: examples/epic_goal.schema.yaml
    trigger: "a person runs kg pr approve, or an agent runs kg pr new on an approved bead"
  - id: handover_row
    label: "hand-over row"
    to: M05
    stage: 6
    step: 53
    format: http
    schema: examples/epic_goal.schema.yaml
    trigger: "an agent or a person runs kg pr export without --draft"
```

Append to M09 `contract.yaml` `inputs:` `- {id: epic_goal, from: M10, step: 52, format: file}` (the shape of its `handover_folder` input) and to M05 `contract.yaml` `inputs:` `- {id: handover_row, from: M10, step: 53, format: http}` (create the `inputs:` list if M05 has none, in the shape M09 uses).

In M09 `contract.yaml` `lifecycle.transitions` add `- {from: no_goal, to: goal_set, event: "approved Epic"}` after the `root sets goal` transition.

`docs/architect/M10-pr-packet/examples/epic_goal.schema.yaml`:

```yaml
# Example record shapes of the Epic goal (workflow-tools design 5.1, 5.2) and the hand-over row (design 7).
epic_goal:
  goal: {type: "string", key: true, description: "the bead title plus (ref)"}
  done_criteria: {type: "string", description: "ids and lines of the packet's scoped acceptance criteria, joined with '; '; all when the scope is empty"}
  non_goals: {type: "string", description: "the first 300 characters of the keyed section out_of_scope"}
  issue_ref: {type: "string", description: "the Epic bead; never a step bead"}
  origin: {type: "object", description: "kind epic, bead_version, content_sha256, approved_by, approved_at, packet (kg pr new only)"}
handover_row:
  focus: {type: "string", key: true, description: "Handed over <packet> for <ref>"}
  next_step: {type: "string", description: "wait for review; then kg pr feedback <file>"}
  refs: {type: "list<string>", description: "the change address when one is recorded"}
```

- [ ] **Step 5: Decision** (the style of `D003-an-approval-is-a-hashed-mark-that-only-the-daemon-writes.yaml`)

`docs/architect/M10-pr-packet/decisions/D004-the-epic-goal-is-written-by-the-harness-from-a-valid-approval.yaml`:

```yaml
id: D004
title: "The Epic goal is written by the harness from a valid approval"
status: DECIDED
date: "2026-12-10"
decided_by: "agent in automated mode (workflow-tools design 3, 5.2; review round 1 WT-1, WT-2)"
global_ref: null
context: "An approved Epic should become the session goal without an agent claiming a person's word, and without a subagent or teammate changing the lead's goal."
options:
  - {id: A, summary: "The agent calls goal_set with the Epic text after approval", pros: ["no new code"], cons: ["origin agent: reads as unverified", "an agent could claim an approval that does not exist"]}
  - {id: B, summary: "kg pr approve and kg pr new write the root's goal with origin epic, only when the approval's hash equals the bead's content hash", pros: ["the source line names the approver and the hash", "no MCP path can write epic"], cons: ["kg pr new cannot tell an in-process subagent from the lead (same session id)"]}
chosen: B
consequences: ["An agent or manual goal for the same bead is replaced (archived as replaced by the approved Epic); a goal for another bead is kept with a Goal kept line", "kg pr new from a teammate session writes no goal", "The goal's bead is the Epic, never a step bead"]
evidence: ["scripts/goal-epic-test.ts"]
supersedes: null
superseded_by: null
```

Before writing it, check the file name style of the existing decisions (`ls docs/architect/M10-pr-packet/decisions`); if the checker requires the slug to equal the title, it does.

- [ ] **Step 6: Generate, render, check**

Run: `node $A gen && node $A render --stale && node $A check`
Expected: `archdocs check: 0 violation(s) in docs/architect`. Fix every violation the checker names in the files of this task (glossary terms go into `docs/architect/glossary.yaml` in sorted position, gate N6). If `render` fails for a tooling reason, stop and report it to the coordinator (never hand-stamp a `source_sha256`).

- [ ] **Step 7: Mark done** — `mkdir -p /tmp/kg-w3 && touch /tmp/kg-w3/T5.done`

**Done when:** `node ~/.claude/skills/architect-docs/scripts/archdocs.mjs check` prints `0 violation(s)` and `grep -c 'src/pr/' docs/architect/M10-pr-packet/module.yaml` prints `20`.

---

### Task T6: Docs sync (`CLAUDE.md`, `docs/*.md`)

Design 8 docs paragraph (the Goal subsystem's origins), 4.2 row `kg pr approve`, `new`, `export`. Write the facts the code has after T1-T4, nothing later steps add. All edits under `/tmp/kg-docs.lock`.

**Files:**
- Modify: `CLAUDE.md`, `docs/mcp-server.md`, other `docs/*.md` the doc map names for these changes
- No source change

**Depends on:** T3, T4, T5. Wait first: `until [ -f /tmp/kg-w3/T3.done ] && [ -f /tmp/kg-w3/T4.done ] && [ -f /tmp/kg-w3/T5.done ]; do sleep 30; done`. **Parallel:** lane `docs`, builder b1.

- [ ] **Step 1: Load the repo skill `sync-docs`** (`.claude/skills/sync-docs/SKILL.md`) and its doc map (`.claude/skills/sync-docs/references/doc-map.md`). Read the real code of T1-T4 before writing each fact (the code wins over this plan).

- [ ] **Step 2: `CLAUDE.md`**

1. Goal Subsystem, bullet "Set = tool + hook bridge": the clause ``, `epic` (written only by the harness from an approved Epic, W3)`` becomes: ``, `epic` (written only by the harness from a valid approval, `src/pr/epic-goal.ts`: `kg pr approve` for the root of the named session, `kg pr new --bead` on an approved bead for the root of `CLAUDE_CODE_SESSION_ID`, refused for a teammate session; goal = bead title plus ref, `done_criteria` = the packet's scoped acceptance criteria, `non_goals` = the first 300 characters of `out_of_scope`; it replaces an `agent` or `manual` goal for the same bead (archived as `replaced by the approved Epic`) and keeps a goal for another bead with a `Goal kept:` line)``.
2. Goal Subsystem, bullet "Ends": after "or by a new `goal_set` from the root" add "or an approved Epic for the same bead (W3)".
3. CLI Commands, row `pr <sub>`: after "`export [--url URL] [--out DIR] [--draft]`" add " (a ready export records the hand-over row in the session state, `state_set_context`, through a running daemon, else prints the call)"; after "`new <slug> --bead REF`" add " (`approve` and `new` write the session goal from an approved Epic, origin `epic`)".
4. Testing: after the `issue-approval-test.ts` block add

```bash
# W3 goal from the approved Epic: goal-store decision (pure), src/pr/epic-goal.ts, kg pr new + kg prime
# through the CLI, runApprove against a temp daemon (fake Ollama; Part D needs npm run build).
npx tsx scripts/goal-epic-test.ts
```

5. Key Files: a row `| src/pr/epic-goal.ts | W3: the session goal written from an approved Epic (roles acceptance_criteria and out_of_scope), root only, origin epic |` after the `src/pr/export.ts` row; that row gains "; the W4 hand-over row (`state_set_context`)"; the `src/goal-store.ts` row gains "`decideEpicGoal`, the replaced reason"; a row `| scripts/goal-epic-test.ts | W3: decideEpicGoal, epicGoalInput / applyEpicGoal, kg pr new and kg prime, runApprove (temp daemon) |`.

- [ ] **Step 3: `docs/*.md`** per the doc map, at least `docs/mcp-server.md`, row `pr <sub>`: `approve` and `new` write the session goal from an approved Epic (origin `epic`); a ready `export` records the hand-over row through a running daemon, else prints the `state_set_context` call.

- [ ] **Step 4: Check that every fact landed**

```bash
for s in 'src/pr/epic-goal.ts' 'goal-epic-test' 'replaced by the approved Epic' 'Goal kept:' 'hand-over row' 'decideEpicGoal'; do
  grep -q -- "$s" CLAUDE.md || echo "CLAUDE.md lacks: $s"; done
grep -q 'hand-over row' docs/mcp-server.md || echo 'mcp-server.md lacks the hand-over row'
```

Expected: no output.

- [ ] **Step 5: Mark done** — `mkdir -p /tmp/kg-w3 && touch /tmp/kg-w3/T6.done`

**Done when:** step 4 prints nothing.

---

### Task T7: Final run: the full suite, the spec-to-task proof, acceptance on a scratch project, the owner's checklist

Design 10, W3 "Done when" (`goal-epic-test` green; in a real session the person's `kg pr approve` makes the agent's next prime show the Epic goal with `Source: Epic ..., approved by ...`, with no `goal_set` call in the audit) and W4 (row part).

**Files:** none (a fix found here goes back to the task that owns the file, through the coordinator).

**Depends on:** everything. Wait first: `until for t in T1 T2 T3 T4 T5 T6; do [ -f /tmp/kg-w3/$t.done ] || exit 1; done; do sleep 30; done`. **Parallel:** no; builder b1 (or the coordinator).

- [ ] **Step 1: The full suite**

Run: `bash /tmp/kg-suite.sh /tmp/kg-w3-final.log; cat /tmp/kg-w3-final.log`
Expected: `tsc exit=0`, `build exit=0`, every `*-test` line `exit=0` (`goal-epic-test` among them), `archdocs: archdocs check: 0 violation(s) in docs/architect`, `DONE`. Tests that need Ollama count only when `curl -s localhost:11434/api/tags` answers; otherwise list them as not run. A failing line: read `/tmp/kg-suite-<name>.out` and report the failing assertion.

- [ ] **Step 2: The spec-to-task proof** — run the block under "Spec to task". Expected: `missing: none`.

- [ ] **Step 3: Acceptance on a scratch project through the BUILT CLI** (no daemon, no Ollama; never the live repositories or KG). From REPO:

```bash
REPO=$PWD; T=$(mktemp -d /tmp/kg-acceptw3-XXXX); mkdir -p $T/bin
printf '#!/bin/bash\nexec node %s/dist/cli.js "$@"\n' "$REPO" > $T/bin/kg; chmod +x $T/bin/kg
cat > $T/make.ts <<EOF
import { makeGoodPacket } from '$REPO/scripts/fixtures/pr-fixture.ts';
const g = await makeGoodPacket({ prefix: 'kg-acceptw3-' });
process.stdout.write(JSON.stringify({ root: g.root, home: g.home, bead: g.beadRef }));
EOF
J=$(npx tsx $T/make.ts); echo "$J"
val() { echo "$J" | node -e 'const j=JSON.parse(require("fs").readFileSync(0,"utf-8")); process.stdout.write(j[process.argv[1]])' "$1"; }
R=$(val root); B=$(val bead)
export HOME=$(val home) PATH=$T/bin:$PATH CLAUDE_PROJECT_DIR= KG_SESSIONS_DIR=$T/sessions TMUX_PANE= CLAUDE_CODE_MESSAGING_SOCKET= OLLAMA_URL=http://127.0.0.1:9
cd $R
```

Then, recording each output for the report:

1. `CLAUDE_CODE_SESSION_ID=ACC-W3 kg pr new bulk-two --bead $B --branch feat/two --scope AC-1` — expected: exit 0, the packet lines, then `goal: the session goal is now the approved Epic upcozm-fix0001 v1, approved by Kiet`.
2. `kg goal get --session ACC-W3` — expected: JSON with `"kind": "epic"`, `"packet": "bulk-two"`, `"done_criteria": "AC-1 ..."`, `"issue_ref": "upcozm-fix0001"`.
3. `printf '{"session_id":"ACC-W3","source":"startup"}' | kg prime | grep -o 'Source: Epic upcozm-fix0001 v1, approved by Kiet 2026-12-09 (content [0-9a-f]*)'` — expected: one match.
4. `CLAUDE_CODE_SESSION_ID=ACC-W3 kg pr export --draft; echo "exit=$?"` — expected: exit 0, no line containing `state_set_context`.
5. `CLAUDE_CODE_SESSION_ID=ACC-W3 kg pr export --url https://gitlab.example/g/p/-/merge_requests/7; echo "exit=$?"` — expected: exit 0, last stdout line `next: record the hand-over: state_set_context {"focus":"Handed over bulk-export for upcozm-fix0001","next_step":"wait for review; then kg pr feedback <file>","refs":["https://gitlab.example/g/p/-/merge_requests/7"]}` (no daemon runs, so the call is printed).
6. `cd / && rm -rf $T $(dirname $R)`.

- [ ] **Step 4: The owner's checklist** (needs a person; not run by a builder). Copy it into the report verbatim:

```text
W3 real-session check (design 10). In this repository, after `bash install.sh`:
1. Open a Claude Code session; have the agent create an Epic bead that passes `kg pr epic check`, anchor it,
   and print its session id (`kg pr status` prints the approve line once a packet exists; else use the id `kg prime` shows).
2. In your own terminal: `kg pr approve <ref> --session <that id>`; answer y. Expected: "approved ..." and
   "goal: the session goal is now the approved Epic <ref> v<N>, approved by <you>".
3. In the session, send any prompt (kg context re-injects the changed goal) or /clear: the goal block shows
   "Source: Epic <ref> v<N>, approved by <you> <date> (content xxxxxxxx)".
4. `grep -c goal_set ~/.knowledge-graph/sessions/<root>.audit.jsonl` taken before step 2 and after step 3:
   the count did not grow (the goal came from the harness, not from goal_set).
5. W4: `kg pr export` (ready) in that session's project prints "recorded the hand-over in the session state";
   the next session's prime resume block shows "Handed over <packet> for <ref>".
```

- [ ] **Step 5: Report** — the suite log, the proof output, each acceptance step's output, what was not run and why, the owner's checklist; then `mkdir -p /tmp/kg-w3 && touch /tmp/kg-w3/T7.done`.

**Done when:** steps 1-3 are green and the coordinator has the report with the checklist.

---

## Self-review (2026-12-10)

Checked once against design 3, 5.1-5.4, 7, 8, 9, 10 (W3, W4), PR 4.1, 7.8, 8.4, 8.5, decisions b5588b45, 28d4e8a8, 6c0e065f, 90fa6f99, and the code at 4d7124a (`src/goal-store.ts`, `src/cli.ts` `runGoal` and `rootOf` / `isNonRootCaller`, `src/session-store.ts`, `src/pr/cli.ts` `runApprove` and the `new` handler, `src/pr/bead.ts`, `src/pr/export.ts`, `src/pr/roles-parse.ts`, `src/pr/render.ts`, `assets/pr/templates/EPIC.roles.json`, `src/tools/state-context.ts`, `src/daemon.ts` `state_set_context`, `scripts/fixtures/pr-fixture.ts`, `scripts/fixtures/pr-daemon.ts`, `scripts/pr-export-test.ts`):

- Every spec item has one task (proof block). W4's `kg pr feedback` calls are out on purpose (PR sub-project 5).
- Names used across tasks match: `decideEpicGoal(current, {issue_ref, content_sha256, packet?})` and `epicGoalKeptLine(current, ref)` (T1) are used by `applyEpicGoal` (T2); `applyEpicGoal({kgDir, sessionId, bead, approval, set, scope, packet?, by})` (T2) is called with those fields in T3; `writeGoal(kgDir, sid, input, origin, replacedReason)` (T1) is called in T2; `handOverRow`, `handOverCallLine`, `recordHandOver(project, sessionId, row)` (T4) match their test. Existing names checked in the code: `readBeadFromSync`, `healthyDaemonUrl`, `BeadProject`, `BeadApproval`, `approvalValid`, `parseFile`, `epicText`, `resolveRoot`, `readSession`, `writeSession`, `cliSessionId`, `makePrProject`, `makeGoodPacket`, `writeBead(kgDir, ref, title, description, version, approvedBy)`, `epicDescription`, `startTempDaemon`, `fx.project()`, `goalArchiveDir`, `archiveGoal`.
- The fixture's Epic text gives `AC-1`, `AC-2` and `Text for out_of_scope.` (`fixFill`), which the expected strings use.
- PR5: the new literals in `src/pr/` (`goal:`, `Goal kept:`, `Handed over`, `info: ...`, `acceptance_criteria`, `out_of_scope`, `^- `) are not tokens of the shipped set.
- The root rule: `applyEpicGoal` writes only `rootOf(sessionId)`; `kg pr new` (`by: 'agent'`) is refused for a session with `parent_id`; nothing reads an origin from tool input.
- Shared with L2: `src/pr/export.ts` (different functions), `scripts/pr-export-test.ts`, docs; no `src/cli.ts` edit here.
