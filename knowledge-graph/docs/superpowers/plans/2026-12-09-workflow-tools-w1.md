# KG workflow tools, sub-project W1: visible nudges, the goal lifecycle core, the three loose ends. Implementation Plan (index)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the KG's workflow nudges reach the model, give the session goal a lifecycle the harness runs (origin, bead, root-only changes, end on the bead's close, `goal_clear`, stale checks, the ready `goal_set` call on anchor), and close three loose ends (`life_store` anchor link, `Refs:` line only for an open bead, consult marker only after a successful query).

**Architecture:** Everything sits in existing files (no new `src/` file). `src/goal-store.ts` gains the record fields, the archive, the source/mismatch/call lines and a sync-folder bead read; `src/cli.ts` gains two hook commands (`kg goal on-close`, `kg goal on-anchor`) and changes `bind`, `set`, `clear`, `pre-edit`, `kg prime` and `kg doctor`; `src/tools/goal.ts` + `src/client.ts` add `goal_clear` (45 tools); `src/daemon.ts` routes it, links `life_store` to the anchor and returns `anchor_cleared` + `next_step` from `issue_close`; `scripts/setup-hooks.sh` makes the nudges print `hookSpecificOutput.additionalContext` and registers the new hooks.

**Tech Stack:** TypeScript (ESM, NodeNext), KuzuDB, bash + jq hook generators, `npx tsx scripts/*-test.ts` (temp folders, temp daemons, a fake Ollama; never the real Ollama or a live KG).

**Spec:** `docs/superpowers/specs/2026-12-09-kg-workflow-tools-design.md`, sections 3, 4.3, 5 (all), 7, 8, 9, 10 row W1, 11. **Rulings:** `docs/superpowers/specs/2026-12-09-kg-workflow-tools-review-round1.md`, WT-1, WT-2, WT-4, WT-5, WT-6, WT-10, WT-11 (a ruling wins over the spec). **Builds on:** links L1 (landed, `f285fe2`) and TR1 (`docs/superpowers/plans/2026-12-09-team-readiness-tr1.md`, built BEFORE W1: `cliStartDir()` in `src/cli.ts`, `.claude/hooks/kg-lib.sh` with `kg_find_dir`).

## Plan files

| File | Holds | Builder |
|---|---|---|
| this index | global rules, decisions, ownership, Task 0, Task D (docs), Task V (verification), the coordinator's manual check | builder 1 does Task 0 and Task D; the coordinator or builder 1 does Task V |
| `2026-12-09-workflow-tools-w1-a.md` | A1 goal store, A2 `goal_clear` tool, A3 bind/set/clear, A4 on-close/on-anchor, A5 pre-edit + prime, A6 doctor | builder 1 (owns `src/cli.ts`, `src/goal-store.ts`, `src/tools/goal.ts`, `src/client.ts`) |
| `2026-12-09-workflow-tools-w1-b.md` | B1 nudges, Stop guard, consult marker, registrations; B2 daemon routes, `life_store` anchor, `issue_close` result | builder 2 (owns `scripts/setup-hooks.sh`, `scripts/remove-hooks.sh`, `src/daemon.ts`, `src/types.ts`) |

---

## Global rules for every task (read before Task 0)

1. **Load the skill first.** Before writing code, load the skill `andrej-karpathy-skills:karpathy-guidelines` (avoid overcomplication, make surgical changes, state assumptions, define verifiable success criteria). If you have no Skill tool, Read `~/.claude/plugins/cache/karpathy-skills/andrej-karpathy-skills/1.0.0/skills/karpathy-guidelines/SKILL.md`.
2. **Repo root.** Work in `/Users/kiet.phi/Documents/AC_Project/upcoz-mobile/flutter_tools/knowledge-graph` with absolute paths. Uncommitted work from other sub-projects (TR1, PR-flow plans) is the current state: do not revert, stash or reformat it.
3. **KG consult gate.** A PreToolUse hook blocks Edit/Write until an MCP `knowledge_query` (or a successful `kg query`) ran in the current edit cycle; one query unlocks about one edit. Before each edit run a query on the topic of the edit (for example `knowledge_query {query: "session goal bind root"}`).
4. **Tests first.** Every code step is preceded by a test you run and see failing, with the failure named in the task.
5. **Never `console.log` in `src/` except where a CLI command or hook prints its answer** (the existing hook commands in `src/cli.ts` already do; the daemon and the MCP client must not). Use `log()` from `src/types.ts` elsewhere.
6. **Build lock.** `npm run build` wipes `dist/` and other sessions build too. Build only through the lock, in one command:
   `until mkdir /tmp/kg-build.lock 2>/dev/null; do sleep 5; done; npm run build; rc=$?; rmdir /tmp/kg-build.lock; [ $rc -eq 0 ]`
   For a type check without touching `dist/`, use `npx tsc --noEmit`.
7. **No deploy, no live daemon.** Never run `bash install.sh`, `kg setup-hooks`, `kg stop`, `kg serve`, or kill/restart any daemon (the spec's "ends with bash install.sh" is overridden: deploy is the coordinator's, later). Tests use temp folders, `KG_SESSIONS_DIR` pointed into the temp folder, temp daemons they start and shut down themselves, and `scripts/fake-ollama.ts`.
8. **Generated hooks.** Never hand-edit installed hook copies under any project's `.claude/hooks/` or `.claude/settings*.json`: change `scripts/setup-hooks.sh` / `scripts/remove-hooks.sh`.
9. **Live data is read-only.** Never write anything under `/Users/kiet.phi/Documents/AC_Project/upcoz-mobile/.knowledge-graph`. No `git commit`, no `git push`: where the writing-plans format has a "Commit" step, this plan says "No commit".
10. **Edit locations.** Every edit is named by a function or heredoc plus a quoted snippet of the current code. If a quoted snippet does not match, stop and report (do not guess); Task 0 checks them all up front.

## Decisions this plan takes (where spec, rulings and code disagree or are silent)

| # | Decision | Why |
|---|---|---|
| D1 | **Bead lookup by `issue_ref` = one plain scan of `<kg>/sync/chunks/*.json`**, text prefilter (`includes(ref)`) before `JSON.parse`, no index, no cache | Measured 2026-12-09, read-only, on upcoz-mobile's `sync/chunks` (3,102 files, 13 MB): 130-200 ms warm for one full scan (parse-all 143-197 ms, prefiltered 129-172 ms). Callers scan at most once per `kg prime`, once per anchor without a goal, once per 10 minutes in `pre-edit`: an index would be a second source of truth for ~150 ms. A folder that is missing, empty or unreadable, or a file naming the ref that does not parse, means "status unknown" (goal kept): unreadable is never treated as deleted (the KG's own import rule). |
| D2 | **Mismatch line, two wordings.** The on-anchor hook (root only) prints the spec's text `The goal belongs to bead X, you anchored Y: goal_clear, or goal_set for Y.` Prime prints `The goal belongs to bead X, but this session is anchored on Y (a subagent or teammate may have moved the shared anchor): state_set_context {current_issue: "X"} to restore it, goal_clear, or goal_set for Y.` | Fixer's note 2: anchor rows are keyed by the root, so a subagent's `state_set_context` moves the lead's anchor (pre-existing, left as is). W1's on-anchor stays silent for a subagent (agent_id), so it never misfires; prime cannot know who moved the anchor, so it says both possibilities and names the restore call instead of claiming "you anchored". |
| D3 | **The printed `goal_set` call is title only**: `goal_set {goal: "<title> (<ref>)", issue_ref: "<ref>"}`, title = the bead's `summary` in its sync file, JSON-quoted; unknown title -> `<title of <ref>>`. No `done_criteria` (no Epic roles parser before W3). A closed bead gets no call. | Fixer's note 3; spec 5.2. |
| D4 | **The unanchored no-goal prime hint also drops "after the user confirms"**: `(Session: <id> — no goal set; if this session has a clear objective, set it: goal_set {goal, done_criteria})`. | Spec 5.2 only replaces the anchored case, but WT-2 removes every "after the user confirms"; keeping it would contradict the new `goal_set` description. |
| D5 | **`issue_close` returns `anchor_cleared`** (new field) and the on-close hook reads it for the "anchored bead closed, goal has no issue_ref" row of 5.3. | Code: the daemon clears the anchor inside `issue_close`, before any PostToolUse hook runs, so the hook cannot read the anchor any more. `next_step` is computed in `src/daemon.ts` as spec 8 says. |
| D6 | **`life_store` anchor link: same calls as `decision_record` (`getCurrentIssue` + `autoLinkToIssue`) and `anchored_issue` on the result, but no orphan warning and no edge refresh.** | Life chunks are `layer: 'operational'`, which never syncs (`EXCLUDED_LAYERS`, `exportEdge`), so the edge is local by design; a learning is cross-cutting, so "orphan" is no fault. Spec 7 says "exactly as decision_record": the link is; the warning is not. |
| D7 | **`kg goal set` / `kg goal clear` from a session whose dictionary record has `parent_id` exit 1** with the refusal line. | Spec 5.3: a goal ends only "by goal_clear (or kg goal clear) from the root". A subagent's Bash call carries the lead's id and cannot be told apart from the CLI: only the teammate case is detectable. |
| D8 | **No new hook script.** The subagent nudge stays one script (`kg-nudge-subagent-learning.sh`), registered on PostToolUse `Agent`, `Task` and SubagentStop, branching on `hook_event_name`. None of W1's scripts needs the KG folder, so none sources `kg-lib.sh`; a future W1 change that does must source it (`. "$(dirname "$0")/kg-lib.sh"`, `kg_find_dir`). The new hook COMMANDS (`kg goal on-close/on-anchor`) find the project through `discoverProject(cliStartDir())` (TR1). | Brief: new hook scripts must use `kg_find_dir`; there are none. |
| D9 | **The age (`set 3 days ago`) is rendered only when a caller passes `now`** (prime, pre-edit). `kg context` and every ledger hash use the block without it. | Code: `kg context` re-injects when `goalHash(block)` changes; an age in the hashed block would re-inject the goal on every prompt as minutes pass. |
| D10 | **The pre-edit re-check interval is overridable by `KG_GOAL_BEAD_CHECK_MS`** (default 600000; tests use 0); the pure `beadCheckDue(last, now, interval)` takes an injected clock. The timestamp file is `state/goals/.checked/<root>.json`, keyed by the root (one goal, one check). | WT-6 asks for an injectable clock or override; the variable changes only how often a file is read, so it grants nothing. |
| D11 | **Origin `manual` = `process.stdin.isTTY === true`, no override.** The test gives the CLI a pseudo-terminal through macOS `script -q /dev/null` (skipped with a note on another OS). | An env override would let an agent write `manual` through Bash. Honest limit, as spec 5.1: an agent can run `script` too; the label stops mistakes, not cheats. |
| D12 | **Consult marker "success"** = the Bash PostToolUse fired (only for exit 0; a failure fires PostToolUseFailure, whose `tool_response` is the error string) AND `tool_response.stdout` holds one of the CLI's own success lines (`Results for "`, `No results for "`, `No chunks found.`, `chunk(s)`). | WT-10: "reads the result, not the command text"; a pipeline (`kg query x | head`) hides a failed exit code. |
| D13 | **The Stop hook stays on stderr** (silent to the model, spec 11.4); W1 fixes only its guard (`stop_hook_active`) and texts (`state_set_context {focus, next_step}`). `kg doctor`'s "nudge invisible" check covers the two real nudges only. | Spec 11.4, F2, F12. |
| D14 | **`state_task_upsert` in the plan nudge** is offered "only outside a PR packet (inside one, its TODO.md is the task ledger)" as text: packets do not exist before PR sub-project 2, so the hook cannot test for one. | Spec 7, 11.7. |
| D15 | **`scripts/session-test.ts` changes one expectation**: `child1` (`parent_id=root1`, a teammate) binding a goal is now refused, the root keeps its goal. | WT-1 reverses the old behaviour that test pinned. |
| D16 | **The epic source line is rendered now** (`Source: Epic <ref> v<n>, approved by <who> <date> (content <8 hex>)`), nothing writes `epic` until W3. | Spec 5.1 lists all three; the type and its one line belong to the record W1 defines. |

## File ownership and parallel groups

| File | Tasks (in order) | Builder |
|---|---|---|
| `scripts/fake-ollama.ts` (new) | 0 | 1 |
| `src/goal-store.ts` | A1 | 1 |
| `src/tools/goal.ts`, `src/client.ts` | A2 | 1 |
| `src/cli.ts` | A3 -> A4 -> A5 -> A6 (sequential, one builder) | 1 |
| `scripts/goal-test.ts` | A1 -> A2 -> A3 -> A4 -> A5 | 1 |
| `scripts/session-test.ts` | A3 | 1 |
| `scripts/links-format-test.ts` | A5 | 1 |
| `scripts/setup-hooks.sh`, `scripts/remove-hooks.sh` | B1 (one task, one builder) | 2 |
| `scripts/workflow-hooks-test.ts` (new) | B1 creates, A6 appends | 2, then 1 |
| `src/daemon.ts`, `src/types.ts` | B2 | 2 |
| `scripts/links-anchor-test.ts` | B2 | 2 |
| `CLAUDE.md`, `docs/*.md`, `docs/architect/M09-*` | D | 1 |

Parallel groups (the coordinator sequences them):
1. Builder 1: Task 0 (re-anchor check + fake Ollama). Builder 2 may start B1 as soon as Task 0's check printed `ALL MATCH` (B1 needs neither the fake nor part A).
2. Builder 1: A1, A2, A3, A4, A5 in order. Builder 2: B1, then B2 once A2 is done (B2 imports `handleGoalClear`).
3. Builder 1: A6 once B1 is done (it appends to `scripts/workflow-hooks-test.ts`).
4. Builder 1: Task D. Then Task V (one builder or the coordinator), after everything.

`dist/` is shared: both builders build only through the lock (rule 6); a test run that reads `dist/` right after the other builder's build sees both builders' changes, which is fine.

## Task list

| Id | Title | Files | Group |
|---|---|---|---|
| 0 | Re-anchor check and the fake Ollama | `scripts/fake-ollama.ts` (new); reads all | 1 (builder 1) |
| A1 | Goal record: origin, issue_ref, archive, lines, sync read, throttle | `src/goal-store.ts`, `scripts/goal-test.ts` | 2 (builder 1) |
| A2 | `goal_clear` tool, `goal_set.issue_ref` + description | `src/tools/goal.ts`, `src/client.ts`, `scripts/goal-test.ts` | 2 (builder 1) |
| A3 | `kg goal bind` root-only + origin agent + goal_clear; `set` by TTY; `clear` archives | `src/cli.ts`, `scripts/goal-test.ts`, `scripts/session-test.ts` | 2 (builder 1) |
| A4 | Hooks `kg goal on-close`, `kg goal on-anchor` | `src/cli.ts`, `scripts/goal-test.ts` | 2 (builder 1) |
| A5 | pre-edit re-check; prime goal_set call, mismatch, stale, last ending, Refs for open beads | `src/cli.ts`, `scripts/goal-test.ts`, `scripts/links-format-test.ts` | 2 (builder 1) |
| B1 | Nudges to additionalContext, subagent nudge (completed / SubagentStop once), Stop guard + texts, consult marker on success, registrations, removal | `scripts/setup-hooks.sh`, `scripts/remove-hooks.sh`, `scripts/workflow-hooks-test.ts` | 1-2 (builder 2) |
| B2 | Daemon: `goal_clear` route, `goal_set.issue_ref`, `life_store` anchor, `issue_close` `anchor_cleared` + `next_step` | `src/daemon.ts`, `src/types.ts`, `scripts/links-anchor-test.ts` | 2 (builder 2, after A2) |
| A6 | `kg doctor` lists the W1 hooks, flags an invisible nudge | `src/cli.ts`, `scripts/workflow-hooks-test.ts` | 3 (builder 1, after B1) |
| D | Docs: CLAUDE.md, `docs/` via `sync-docs`, `docs/architect` M09 | docs only | 4 |
| V | Full verification | none | 4 |

## Every W1 ruling has a named test

| Ruling | Test (script: case name) |
|---|---|
| WT-1 root-only | `goal-test` Part W: "WT-1: bind with agent_id does not change the goal", "WT-1: the refusal is PostToolUse additionalContext naming the lead", "WT-1: goal_clear with agent_id is refused", "WT-1: bind from a parent_id session is refused", "WT-1: goal_clear from a parent_id session is refused", "WT-1: re-anchoring prints the mismatch line", "WT-1: re-anchoring never archives the goal", "WT-1: a subagent anchor prints nothing and changes no goal"; `session-test`: "goal bind from a teammate is refused; the root keeps its goal" |
| WT-2 origins | `goal-test` Part A: "WT-2: a goal file without origin reads as origin agent", "WT-2: no origin renders \"set by agent, unverified\"", "WT-2: manual only with a TTY on stdin", "WT-2: goal_set note no longer asks for user confirmation"; Part W: "WT-2: bind writes origin agent even when tool_input carries an origin", "WT-2: kg goal set without a TTY writes origin agent", "WT-2: kg goal set with a TTY on stdin writes origin manual" (pseudo-terminal through `script`, D11), "WT-2: the unanchored no-goal hint no longer asks for user confirmation" |
| WT-4 subagent nudge | `workflow-hooks-test`: "WT-4: PostToolUse Agent completed -> lead gets the ready life_store call" (and `Task`), "WT-4: PostToolUse Agent async_launched -> silent" (and `Task`), "WT-4: SubagentStop -> the subagent gets the nudge", "WT-4: SubagentStop with stop_hook_active -> nothing (once only)" |
| WT-5 `ok: true` only | `goal-test` Part W: "WT-5: on-close with ok:false does nothing, exit 0", "WT-5: on-close with an unparsable response does nothing", "WT-5: on-anchor with ok:false prints nothing" |
| WT-6 10-minute re-check | `goal-test` Part A: "never checked -> due", "checked under 10 minutes ago -> not due", "checked 10 minutes ago -> due" (injected clock); Part W: "WT-6: within 10 minutes pre-edit does not re-read the sync folder", "WT-6: a due re-check finds the bead closed and archives the goal" (`KG_GOAL_BEAD_CHECK_MS=0`), "WT-6: pre-edit says so instead of the goal block" |
| WT-10 loose ends | `links-anchor-test` case 9: "WT-10: life_store while anchored creates the anchor edge to the bead, as decision_record does"; `links-format-test`: "WT-10: no Refs line when the anchored bead is closed", "... is deleted (absent from the sync folder)"; `workflow-hooks-test`: "marker set after a successful kg query", "no marker when kg query failed (a pipeline hid the exit code)", "no marker for an error-string tool_response" |
| WT-11 agent makes the call | `goal-test` Part W: "WT-11: anchoring without a goal prints the ready goal_set call with the bead title"; Part C: "WT-11: prime, anchored with no goal, prints the ready goal_set call" |
| spec 9 extras | `goal-test`: on-close archives + prints JSON, another ref keeps it, goal without issue_ref prints the goal_clear line; prime archives a closed-bead goal and prints `Last goal ended` once with the daemon stopped. `workflow-hooks-test`: every nudge prints valid JSON, exit 0, no stderr; Stop with `stop_hook_active` prints nothing; installer twice registers once; `remove-hooks` removes all; doctor lists the registrations and flags an invisible nudge. `links-anchor-test` case 9: `issue_close` `next_step`, `anchor_cleared`, `goal_clear` route |

---

### Task 0: Re-anchor check (TR1 landed, every quoted snippet still matches) and the fake Ollama

**Files:**
- Create: `scripts/fake-ollama.ts`
- Read only: every file the plan edits

- [ ] **Step 1: Run the re-anchor check.** From the repo root, run this as one Bash call:
```bash
MISS=0
chk() { if grep -qF -- "$2" "$1"; then echo "ok   $1"; else echo "MISS $1 :: $2"; MISS=1; fi; }
# TR1 must have landed (W1 is written on top of it)
chk src/cli.ts 'discoverProject(cliStartDir())'
chk src/cli.ts "const hooksDir = join(root, '.claude', 'hooks');"
chk scripts/setup-hooks.sh 'kg_find_dir'
# src/cli.ts
chk src/cli.ts '  deleteGoal,'
chk src/cli.ts 'function rootOf(sessionId: string): string {'
chk src/cli.ts 'function extractText(resp: unknown): string {'
chk src/cli.ts "if (sub === 'bind') {"
chk src/cli.ts "if (sub === 'pre-edit') {"
chk src/cli.ts 'const goal = project ? readGoal(project.kgDir, rootOf(sessionId)) : null;'
chk src/cli.ts "case '--non-goals': nonGoals = args[++i]; break;"
chk src/cli.ts 'const { session, done, nonGoals, rest } = parseGoalFlags(after.slice(1));'
chk src/cli.ts 'const record = writeGoal(project.kgDir, rootOf(sid), { goal: goalText, done_criteria: done, non_goals: nonGoals });'
chk src/cli.ts 'const removed = deleteGoal(project.kgDir, rootOf(sid));'
chk src/cli.ts '  // Per-session GOAL (anti-drift north star). Goals are keyed by the ROOT session and'
chk src/cli.ts 'propose it and call goal_set after the user confirms)`;'
chk src/cli.ts "const refsText = anchorRef ? refsPrimeLine(anchorRef) : '';"
chk src/cli.ts "{ event: 'PostToolUse', matcher: 'mcp__knowledge-graph__goal_set', command: 'kg goal bind' },"
chk src/cli.ts '// 6d. KG usage skills (existence + staleness via content comparison)'
# src/goal-store.ts, src/tools/goal.ts, src/client.ts
chk src/goal-store.ts 'export function deleteGoal(kgDir: string, sessionId: string): boolean {'
chk src/goal-store.ts 'export function formatGoalBlock(rec: GoalRecord, opts?: { antiDrift?: boolean }): string {'
chk src/goal-store.ts '    return parsed;'
chk src/tools/goal.ts 'Only propose+confirm a goal with the user before calling this.'
chk src/client.ts 'Set it ONLY after proposing the goal to the user'
# src/daemon.ts, src/types.ts
chk src/daemon.ts "import { handleGoalSet } from './tools/goal.js';"
chk src/daemon.ts "case 'goal_set': {"
chk src/daemon.ts 'result = lsResult;'
chk src/daemon.ts 'if (!closeResult.already_closed) {'
chk src/daemon.ts 'result = closeResult;'
chk src/types.ts 'export interface LifeStoreResult {'
# scripts
chk scripts/setup-hooks.sh 'STOP_MARKER_VAR="KG_STOP_HOOK_ACTIVE"'
chk scripts/setup-hooks.sh 'state_checkpoint — snapshot focus + tasks + plan so a future session can catch up'
chk scripts/setup-hooks.sh "state_checkpoint — snapshot what you learned + next step so it isn't lost"
chk scripts/setup-hooks.sh 'state_checkpoint — save working memory for the next session'
chk scripts/setup-hooks.sh '*kg\ list*|*kg\ query*|*knowledge-graph\ list*|*knowledge-graph\ query*)'
chk scripts/setup-hooks.sh '# Hook 17: kg-nudge-plan-capture.sh (NEW)'
chk scripts/setup-hooks.sh '# Hook 18: kg-nudge-subagent-learning.sh (NEW)'
chk scripts/setup-hooks.sh 'add_hook "PostToolUse" "mcp__knowledge-graph__goal_set" "kg goal bind"'
chk scripts/setup-hooks.sh 'add_hook "SubagentStop" "" ".claude/hooks/kg-nudge-subagent-learning.sh"'
chk scripts/remove-hooks.sh 'remove_hook_command "PostToolUse" "kg session audit"'
chk scripts/remove-hooks.sh 'remove_hook_command "SubagentStop" ".claude/hooks/kg-nudge-subagent-learning.sh"'
chk scripts/goal-test.ts "assert(deleteGoal(kgDir, 'S1') === true, 'deleteGoal removes an existing goal');"
chk scripts/session-test.ts 'goal bind from a child writes the goal under the root'
chk scripts/links-format-test.ts 'url = await ensureDaemon(project as any, loadConfig());'
chk scripts/links-anchor-test.ts 'await backfillCliSafety();'
[ $MISS -eq 0 ] && echo "ALL MATCH" || echo "RE-ANCHOR FAILED"
```
Expected: the last line is `ALL MATCH`.

If any line says `MISS`: stop, do not edit anything, and report to the coordinator the exact `MISS` lines (and, for each, `grep -n` of a shorter part of the snippet so the coordinator sees what the code says now). If only the three TR1 lines miss, TR1 has not landed: report "TR1 not built yet" and stop.

- [ ] **Step 2: Create `scripts/fake-ollama.ts`** with exactly:
```ts
/**
 * A fake Ollama for tests that start a temp daemon (workflow-tools W1 plan). It answers
 * /api/tags and /api/embed with one deterministic 1024-dim vector per input text: different
 * texts give near-orthogonal vectors (no dedup, no auto-link), the same text gives the same
 * vector. Tests set `config.ollama.url` to its url so the daemon never calls the real Ollama.
 */

import { createServer } from 'http';
import { createHash } from 'crypto';
import { EMBEDDING_DIMENSIONS } from '../src/types.js';

export function fakeVector(text: string): number[] {
  const bytes = createHash('sha256').update(text).digest();
  const v = new Array<number>(EMBEDDING_DIMENSIONS);
  for (let i = 0; i < EMBEDDING_DIMENSIONS; i++) {
    v[i] = (bytes[(i >> 3) % bytes.length] >> (i & 7)) & 1 ? 1 : -1;
  }
  return v;
}

export async function startFakeOllama(): Promise<{ url: string; close: () => Promise<void> }> {
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if ((req.url ?? '').startsWith('/api/tags')) {
        res.end(JSON.stringify({ models: [{ name: 'bge-m3:latest' }] }));
        return;
      }
      let input: unknown = '';
      try { input = JSON.parse(body).input; } catch { /* empty body */ }
      const texts = Array.isArray(input) ? input.map(String) : [String(input ?? '')];
      res.end(JSON.stringify({ embeddings: texts.map(fakeVector) }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
```

- [ ] **Step 3: Check it.** Run:
```bash
npx tsx -e "import('./scripts/fake-ollama.ts').then(async (m) => { const f = await m.startFakeOllama(); const r = await (await fetch(f.url + '/api/embed', { method: 'POST', body: JSON.stringify({ model: 'x', input: ['a', 'b'] }) })).json(); console.log(r.embeddings.length, r.embeddings[0].length); await f.close(); })"
```
Expected: `2 1024`.

- [ ] **Step 4: Report `ALL MATCH` to the coordinator in your final message for this task (it unblocks builder 2's B1). No commit.**

---

### Task D: Docs (after A1-A6 and B1-B2)

**Files:** `CLAUDE.md`, the `docs/` files `sync-docs` names, `docs/architect/M09-hooks-goal-and-sessions/contract.yaml`, `docs/architect/M09-hooks-goal-and-sessions/examples/hook_request.schema.yaml` (and what `archdocs gen` regenerates).

- [ ] **Step 1: KG `CLAUDE.md`** (query the KG first, rule 3). Known edits; find each by its quoted text:
  - Line starting `A **domain knowledge** graph MCP server`: `Exposes 44 tools via JSON-RPC.` -> `Exposes 45 tools via JSON-RPC.`; constraints table row `| MCP tools exposed | 44 | \`client.ts\` |` -> `45`.
  - Section "Goal Subsystem":
    - In the bullet `**Set = tool + hook bridge**`, replace the sentence `Set only after the user confirms a proposed goal (a wrong goal kept in context amplifies drift).` with: `A goal records its origin, and no origin is written from an agent's claim about a person: \`agent\` (every \`goal_set\`; every injection shows "Source: set by agent, unverified (goal_set)"), \`manual\` (\`kg goal set\` typed at a terminal: stdin is a TTY; without one it writes \`agent\`), \`epic\` (written only by the harness from an approved Epic, W3). Anchoring a bead (\`state_set_context {current_issue}\`) with no goal prints the ready call \`goal_set {goal: "<title> (<ref>)", issue_ref: "<ref>"}\` (hook \`kg goal on-anchor\`), and the agent makes it without asking.`
    - Add bullets after it:
      - `**Root only** — only the root session sets, replaces or clears its goal. A hook input with \`agent_id\` (an in-process subagent, whose hooks carry the lead's \`session_id\`) or a session whose dictionary record has \`parent_id\` (a pane teammate) is refused by \`kg goal bind\` with the visible line "Goal not changed: the session goal belongs to the lead session; ask the lead to call goal_set or goal_clear."; its anchor changes no goal. Re-anchoring onto another bead never ends a goal: it prints a mismatch line.`
      - `**Ends** — a goal ends only by \`goal_clear {reason}\` / \`kg goal clear [--reason]\` from the root, by the close of ITS bead (\`issue_ref\`; hook \`kg goal on-close\`, acting only on an \`ok: true\` envelope), or by a new \`goal_set\` from the root. It is archived, never deleted: \`state/goals/.archive/<root>-<time>.json\` with \`ended_at\` and \`end_reason\`; \`kg prime\` says \`Last goal ended: <reason>\` once.`
      - `**Stale checks** — \`kg goal pre-edit\` re-reads the goal's bead from \`sync/chunks\` (local, no daemon) at most once per 10 minutes (\`KG_GOAL_BEAD_CHECK_MS\`, timestamp in \`state/goals/.checked/<root>.json\`) and \`kg prime\` on every start; a closed or absent bead archives the goal (\`bead <ref> closed\` / \`not found\`). An unreadable sync folder means "unknown": the goal stays.`
    - Bullet `**Refresh after planning**`: replace its text with `the ExitPlanMode PostToolUse nudge (\`kg-nudge-plan-capture.sh\`) returns \`additionalContext\` (the model sees it) with the ready calls \`state_save_plan {source_path}\`, \`decision_record\`, \`state_task_upsert\` (outside a PR packet) and \`goal_set\` to refresh done criteria.`
    - Bullet `**Optional**`: keep; append `The source line's age (\`set 3 days ago\`) is shown at prime and pre-edit only; \`kg context\` hashes the block without it.`
  - Section "Goal Tool": table row of `goal_set` -> `Set this session's goal (+ optional \`done_criteria\`/\`non_goals\`/\`issue_ref\`); stored as "set by agent, unverified"; ends when its bead closes or by \`goal_clear\`; root only. Latest call wins.`; add row `| \`goal_clear\` | End this session's goal with a reason (archived); root only; validate-and-echo, the \`kg goal bind\` hook archives |`; heading text `Goal Tool` -> `Goal Tools`.
  - CLI table row `goal`: `set`/`get`/`clear`/`list` (manual) + `bind`/`pre-edit`/`on-close`/`on-anchor` (hooks); `clear` archives.
  - CLI table row `prime`: append `; with an anchor and no goal it prints the ready goal_set call, with a goal for another bead the mismatch line, and the Refs line only while the anchored bead is open (sync folder)`.
  - Testing block: add `npx tsx scripts/workflow-hooks-test.ts` with the comment `# W1 hooks: nudges reach the model (additionalContext), subagent nudge completed vs async_launched, SubagentStop once, Stop guard, consult marker on success, registrations once, removal, doctor (needs npm run build). bash + jq, temp project.`; update the `goal-test` comment to `Part A pure; Part B/W against dist/ (bind/set/clear/on-close/on-anchor/pre-edit/prime, no daemon); Part C temp daemon + fake Ollama (prime with an anchor). Run npm run build first.`; and the `links-anchor-test` comment gains `case 9 uses a temp dist daemon + scripts/fake-ollama.ts (needs npm run build)`.
  - Key Files: `src/goal-store.ts` row -> `Per-session goal file store (read/write/archive/list/format; origin, issue_ref, source/mismatch/goal_set lines, bead status from sync/chunks, re-check throttle) — shared by handler, hooks, injectors`; `src/tools/goal.ts` row -> `\`goal_set\` / \`goal_clear\` handlers — validate-and-echo (the \`kg goal bind\` hook writes or archives)`; new rows `scripts/workflow-hooks-test.ts` (W1 hook generator test) and `scripts/fake-ollama.ts` (deterministic fake Ollama for temp-daemon tests); `scripts/goal-test.ts` row updated as in the Testing block.
  - Daemon section, `issue_close`/`life_store` where described (if `sync-docs` finds them): `issue_close` returns `anchor_cleared` and, for linked rule/fact/workflow chunks, a `next_step` with ready `knowledge_validate` calls; `life_store` links to the anchored bead (local edge, life chunks never sync) and returns `anchored_issue`.
- [ ] **Step 2: Run the `sync-docs` skill** (`.claude/skills/sync-docs/SKILL.md`, matrix `references/doc-map.md`). Known drift it must fix beyond CLAUDE.md: `docs/mcp-server.md` "Register all 44 tools" -> 45; `docs/tools.md` (`goal_set` param `issue_ref` and description, new `goal_clear`, `issue_close` result fields, `life_store` `anchored_issue`); `docs/tool-handlers.md` (goal handlers, the `issue_close` `next_step`/`anchor_cleared`, `life_store` anchor link); `docs/hooks-deep-dive.md` (nudges now print `additionalContext`; the subagent nudge's two deliveries; the Stop guard `stop_hook_active`; the consult marker on success; `kg goal on-close` / `on-anchor`; the bind refusal). Write English only.
- [ ] **Step 3: `docs/architect` M09.** No new `src/` file, so no `owns` change (test scripts are in no module's `owns`). Contract and data shape:
  - `docs/architect/M09-hooks-goal-and-sessions/contract.yaml`, `lifecycle`: replace
```yaml
states: [no_goal, goal_set, injected]
```
with
```yaml
states: [no_goal, goal_set, injected, archived]
```
and in `lifecycle`: labels gain `archived: "Goal archived"`, `final: []` -> `final: [archived]`, transitions become:
```yaml
    - {from: no_goal, to: goal_set, event: "root sets goal"}
    - {from: goal_set, to: injected, event: "prompt hook injects"}
    - {from: injected, to: goal_set, event: "goal changes"}
    - {from: goal_set, to: archived, event: "bead closed, cleared or replaced"}
    - {from: injected, to: archived, event: "bead closed, cleared or replaced"}
```
  - `examples/hook_request.schema.yaml`, entity `goal`: add
```yaml
  issue_ref: {type: "string", required: false, description: "the bead the goal serves; its close ends the goal"}
  origin: {type: "string", required: false, description: "agent, manual or epic; never a claim about a person"}
```
  - Then run, from the repo root: `node ~/.claude/skills/architect-docs/scripts/archdocs.mjs gen`, `node ~/.claude/skills/architect-docs/scripts/archdocs.mjs render --stale`, `node ~/.claude/skills/architect-docs/scripts/archdocs.mjs check`, `node ~/.claude/skills/architect-docs/scripts/archdocs.mjs overlap`. Expected: `archdocs check: 0 violation(s) in docs/architect` and 0 overlaps. If a gate fails, load the `architect-docs` skill and fix exactly the file the message names. If `render` cannot run (arch-kit missing), stop and report the message; do not hand-edit pngs.
- [ ] **Step 4: No commit.**

---

### Task V: Full verification (after every task)

- [ ] **Step 1: Type check and build.**
```
npx tsc --noEmit
until mkdir /tmp/kg-build.lock 2>/dev/null; do sleep 5; done; npm run build; rc=$?; rmdir /tmp/kg-build.lock; [ $rc -eq 0 ] && echo BUILD-OK
```
- [ ] **Step 2: Every test script**, one after the other, logs to `/tmp/kg-w1-tests/`:
```bash
mkdir -p /tmp/kg-w1-tests
for t in scripts/*-test.ts; do
  n=$(basename "$t" .ts)
  npx tsx "$t" > "/tmp/kg-w1-tests/$n.log" 2>&1; echo "$n exit=$?"
done
```
Expected: every line `exit=0` (today: activity-log, build-artifact, chunk-id, daemon-integration, embed-retry, envelope, goal, init-gitignore, issue-ghost, links-anchor, links-format, project-root (TR1), regression, self-heal, session, sync-dataloss, sync-gate, workflow-hooks). `regression-test` and `issue-ghost-test` Part B use the REAL Ollama (read-only embedding calls into temp databases, allowed); if Ollama is down they fail with an Ollama error: report that, do not change them.
- [ ] **Step 3: Gates.** `node ~/.claude/skills/architect-docs/scripts/archdocs.mjs check` -> `0 violation(s)`; `bash -n scripts/setup-hooks.sh && bash -n scripts/remove-hooks.sh` silent; `grep -c "^  proxyTool(" src/client.ts` -> `43`.
- [ ] **Step 4: Scope check.** `git status --short` lists only: `src/goal-store.ts`, `src/tools/goal.ts`, `src/client.ts`, `src/cli.ts`, `src/daemon.ts`, `src/types.ts`, `scripts/setup-hooks.sh`, `scripts/remove-hooks.sh`, `scripts/goal-test.ts`, `scripts/session-test.ts`, `scripts/links-anchor-test.ts`, `scripts/links-format-test.ts`, new `scripts/workflow-hooks-test.ts`, new `scripts/fake-ollama.ts`, `CLAUDE.md`, `docs/*.md` named by sync-docs, `docs/architect/M09-*`, plus whatever was already modified before W1 (TR1, plans). Nothing under any `.claude/hooks/` or `.claude/settings*.json` changed by W1.
- [ ] **Step 5: Report** (to the coordinator): the `exit=` lines, the archdocs line, the scope list. No commit, no deploy.

---

## The coordinator's manual check after a deploy ("one real session", spec 10 row W1)

Builders never do this. After `bash install.sh` (which kills the stale daemon), run `kg setup-hooks` in the project used for the check (this repository is fine), then start a NEW Claude Code session in its root. Check off:

1. [ ] `kg doctor` shows `Gate hooks: N/N registered` and `Nudges: reach the model`.
2. [ ] Create a throwaway bead (`issue_create {title: "W1 live check"}`), then `state_set_context {focus: "w1 check", current_issue: <ref>}` with no goal set: the tool result is followed by `No session goal. Set it from bead <ref> now: goal_set {goal: "W1 live check (<ref>)", issue_ref: "<ref>"}`, and the agent makes that call WITHOUT asking (WT-11).
3. [ ] The next Edit shows the goal block with `Source: set by agent, unverified (goal_set); set just now`.
4. [ ] Ask the agent to spawn a FOREGROUND subagent that calls `goal_set {goal: "subagent goal"}`: the subagent's tool result carries `Goal not changed: the session goal belongs to the lead session; ...`, and `kg goal get --session <root id>` still shows the lead's goal. When the subagent returns, the lead sees the `[KG] A subagent returned...` line; the subagent itself got the `Before you finish` line once.
5. [ ] `issue_close {issue_ref: <ref>}`: the result is followed by `Goal ended: <ref> closed. ...`; `kg goal get --session <root>` says no goal; `.knowledge-graph/state/goals/.archive/` holds the ended goal with `end_reason: "bead <ref> closed"`.
6. [ ] `~/.knowledge-graph/sessions/<root>.audit.jsonl` shows `goal_set` and `issue_close` lines for that root (`grep -E '"tool":"(goal_set|issue_close)"' ~/.knowledge-graph/sessions/<root>.audit.jsonl`), and no `kg goal clear` was typed.
7. [ ] Extra checks of facts the tests could only simulate: (a) run `kg query 'goal'` through Bash, then an Edit passes the consult gate (proves Bash's `tool_response.stdout` field name, D12); if it does not, the MCP `knowledge_query` path still unlocks edits: report it as a W1 bug; (b) ExitPlanMode in plan mode shows the `[KG] Plan finalized` lines with the real plan path; (c) a BACKGROUND Agent launch shows no subagent nudge in the lead at launch.
8. [ ] Clean up: `kg goal clear` is not needed (the goal ended); delete the throwaway bead only if the owner wants (it is synced).

## Out of scope (other sub-projects)

- W0: the rule file `rules/knowledge-graph.md`, skill descriptions and bodies, flat skill layout, prime's static text trim, installer entries. W2: the `Files:` line, `issue_show.files`, the `attachment_add` refusal. W3: the Epic goal (`kg pr approve` / `kg pr new` write origin `epic`). W4: the hand-over row, `kg pr feedback` calls.
- The root-keyed anchor that a subagent's `state_set_context` moves (pre-existing; W1 only keeps its own lines from misfiring, D2).
- A `--issue-ref` flag on `kg goal set` (the MCP path carries `issue_ref`; YAGNI).
