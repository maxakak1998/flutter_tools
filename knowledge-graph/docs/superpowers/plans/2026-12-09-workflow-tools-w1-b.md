# Workflow tools W1, part B (builder 2): visible nudges, consult marker, daemon routes and links

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Read the index first: `docs/superpowers/plans/2026-12-09-workflow-tools-w1.md` (global rules, decisions D1-D16, Task 0).

Order: B1 can start as soon as Task 0's re-anchor check passed (it touches only the two shell generators and a new test). B2 starts after part A's A2 is done (it imports `handleGoalClear` from `src/tools/goal.ts`) and after Task 0 created `scripts/fake-ollama.ts`. Edit locations are named by function or heredoc plus a quoted snippet, never by line number. TR1 (built before W1) rewrote the five KG-folder walks in `setup-hooks.sh` to source `.claude/hooks/kg-lib.sh`; nothing below touches those lines, and W1 adds no new hook script (plan D8).

---

### Task B1: the three nudges reach the model, the Stop guard, the consult marker on success, the registrations

**Files:**
- Create: `scripts/workflow-hooks-test.ts`
- Modify: `scripts/setup-hooks.sh` (heredocs `kg-learning-capture-check.sh`, `kg-mark-consulted-bash.sh`, `kg-nudge-plan-capture.sh`, `kg-nudge-subagent-learning.sh`; Part 3 registrations; Part 4 summary)
- Modify: `scripts/remove-hooks.sh` (settings cleanup)

Facts (Claude Code hooks docs, verified by the reviewer and in this plan's research): stderr of an exit-0 hook never reaches the model; `{"hookSpecificOutput": {"hookEventName": "<event>", "additionalContext": "..."}}` on stdout does, for PostToolUse, Stop and SubagentStop (SubagentStop's goes to the subagent and keeps it running one more turn; the next SubagentStop then has `stop_hook_active: true`). PostToolUse on `Agent`/`Task` carries `tool_response.status`: `completed` for a foreground call, `async_launched` for a background launch. ExitPlanMode's PostToolUse carries `tool_response.filePath` and `tool_input.planFilePath`. A Bash call that exits non-zero fires PostToolUseFailure, not PostToolUse; PostToolUse's Bash `tool_response` is an object with `stdout` and `stderr`.

- [ ] **Step 1: Write the failing test.** Create `scripts/workflow-hooks-test.ts` with exactly:
```ts
#!/usr/bin/env npx tsx

/**
 * W1 hooks (workflow-tools spec 4.3, 7, 9; rulings WT-4, WT-10). Installs the generated hooks with
 * scripts/setup-hooks.sh into a TEMP project and feeds each script its event JSON. Needs bash + jq.
 * Marker files go to a temp TMPDIR, never the real one. The doctor part (plan task A6) needs `npm run build`.
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { spawnSync } from 'child_process';
import { dirname, join, resolve } from 'path';
import { tmpdir } from 'os';
import { fileURLToPath } from 'url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ok   ${name}`); passed++; }
  else { console.error(`  FAIL ${name}${detail ? ` -- ${detail}` : ''}`); failed++; }
}

/** A temp project (with config.json, so kg_find_dir finds it) and the hooks installed by setup-hooks.sh. */
function installProject(): string {
  const proj = mkdtempSync(join(tmpdir(), 'kg-wf-hooks-'));
  mkdirSync(join(proj, '.knowledge-graph'), { recursive: true });
  writeFileSync(join(proj, '.knowledge-graph', 'config.json'), JSON.stringify({ version: 1, project_id: 'wf-hooks-test', project_name: 'wf-hooks-test' }) + '\n');
  const r = spawnSync('bash', [join(ROOT, 'scripts', 'setup-hooks.sh')], { cwd: proj, encoding: 'utf-8' });
  if (r.status !== 0) throw new Error(`setup-hooks.sh failed: ${(r.stderr || r.stdout).slice(-400)}`);
  return proj;
}

function runHook(proj: string, script: string, payload: unknown, tmp: string): { code: number; out: string; err: string } {
  const r = spawnSync('bash', [join(proj, '.claude', 'hooks', script)], {
    cwd: proj,
    input: typeof payload === 'string' ? payload : JSON.stringify(payload),
    encoding: 'utf-8',
    env: { ...process.env, CLAUDE_PROJECT_DIR: proj, TMPDIR: tmp },
  });
  return { code: r.status ?? -1, out: r.stdout ?? '', err: r.stderr ?? '' };
}

/** additionalContext when stdout is exactly one hook JSON for `event`, else null. */
function contextOf(out: string, event: string): string | null {
  try {
    const o = JSON.parse(out.trim());
    const h = o?.hookSpecificOutput;
    return h?.hookEventName === event && typeof h.additionalContext === 'string' ? h.additionalContext : null;
  } catch {
    return null;
  }
}

function markerDir(tmp: string): string {
  return join(tmp, `claude-kg-hooks-${process.getuid!()}`);
}

// ---------------------------------------------------------------- nudges (F1, WT-4)
function partNudges(proj: string, tmp: string): void {
  console.error('\n[nudges] reach the model through additionalContext; nothing on stderr');
  let r = runHook(proj, 'kg-nudge-plan-capture.sh', {
    session_id: 'N1', hook_event_name: 'PostToolUse', tool_name: 'ExitPlanMode',
    tool_input: { planFilePath: '/tmp/in-input.md' }, tool_response: { plan: '# p', filePath: '/tmp/plan-w1.md' },
  }, tmp);
  let ctx = contextOf(r.out, 'PostToolUse');
  assert(r.code === 0 && r.err === '' && ctx !== null, 'plan nudge: valid PostToolUse JSON, exit 0, no stderr', r.out + r.err);
  assert(!!ctx && ctx.includes('state_save_plan {source_path: "/tmp/plan-w1.md"}'), 'plan nudge: ready state_save_plan call with the plan path');
  assert(!!ctx && ctx.includes('decision_record') && ctx.includes('state_task_upsert') && ctx.includes('goal_set'), 'plan nudge: names decision_record, state_task_upsert (outside a packet), goal_set');
  r = runHook(proj, 'kg-nudge-plan-capture.sh', { session_id: 'N1', hook_event_name: 'PostToolUse', tool_name: 'ExitPlanMode', tool_input: { planFilePath: '/tmp/in-input.md' }, tool_response: {} }, tmp);
  assert((contextOf(r.out, 'PostToolUse') ?? '').includes('source_path: "/tmp/in-input.md"'), 'plan nudge: falls back to tool_input.planFilePath');

  for (const tool of ['Agent', 'Task']) {
    r = runHook(proj, 'kg-nudge-subagent-learning.sh', { session_id: 'N1', hook_event_name: 'PostToolUse', tool_name: tool, tool_response: { status: 'completed', content: [] } }, tmp);
    ctx = contextOf(r.out, 'PostToolUse');
    assert(r.code === 0 && r.err === '' && !!ctx && ctx.includes('life_store {content, metadata:'), `WT-4: PostToolUse ${tool} completed -> lead gets the ready life_store call`, r.out + r.err);
    r = runHook(proj, 'kg-nudge-subagent-learning.sh', { session_id: 'N1', hook_event_name: 'PostToolUse', tool_name: tool, tool_response: { status: 'async_launched', agentId: 'a1' } }, tmp);
    assert(r.code === 0 && r.out === '' && r.err === '', `WT-4: PostToolUse ${tool} async_launched -> silent`);
  }
  r = runHook(proj, 'kg-nudge-subagent-learning.sh', { session_id: 'N1', hook_event_name: 'SubagentStop', agent_id: 'a1', stop_hook_active: false }, tmp);
  ctx = contextOf(r.out, 'SubagentStop');
  assert(r.code === 0 && r.err === '' && !!ctx && ctx.includes('life_store'), 'WT-4: SubagentStop -> the subagent gets the nudge');
  r = runHook(proj, 'kg-nudge-subagent-learning.sh', { session_id: 'N1', hook_event_name: 'SubagentStop', agent_id: 'a1', stop_hook_active: true }, tmp);
  assert(r.code === 0 && r.out === '' && r.err === '', 'WT-4: SubagentStop with stop_hook_active -> nothing (once only)');
  r = runHook(proj, 'kg-nudge-subagent-learning.sh', 'not json', tmp);
  assert(r.code === 0 && r.out === '' && r.err === '', 'subagent nudge: garbage input -> silent exit 0');
}

// ---------------------------------------------------------------- Stop hook (F2, 11.4)
function partStop(proj: string, tmp: string): void {
  console.error('\n[stop] stop_hook_active guard; stays silent to the model; names state_set_context');
  mkdirSync(markerDir(tmp), { recursive: true });
  writeFileSync(join(markerDir(tmp), 'kg-code-edits-ST1'), 'lib/a\nlib/b\nlib/c\n');
  let r = runHook(proj, 'kg-learning-capture-check.sh', { session_id: 'ST1', hook_event_name: 'Stop', stop_hook_active: true }, tmp);
  assert(r.code === 0 && r.out === '' && r.err === '', 'Stop hook with stop_hook_active:true prints nothing');
  r = runHook(proj, 'kg-learning-capture-check.sh', { session_id: 'ST1', hook_event_name: 'Stop', stop_hook_active: false }, tmp);
  assert(r.code === 0 && r.out === '', 'Stop hook stays silent to the model (no stdout)');
  assert(r.err.includes('state_set_context {focus, next_step}') && !r.err.includes('state_checkpoint'), 'Stop texts name state_set_context, not state_checkpoint', r.err.slice(0, 400));
}

// ---------------------------------------------------------------- consult marker (WT-10)
function partConsult(proj: string, tmp: string): void {
  console.error('\n[consult] the Bash marker is set only by a kg query/list that succeeded');
  const marker = join(markerDir(tmp), 'kg-consulted-C1');
  const bash = (command: string, tool_response: unknown) =>
    runHook(proj, 'kg-mark-consulted-bash.sh', { session_id: 'C1', hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command }, tool_response }, tmp);
  rmSync(marker, { force: true });
  let r = bash("kg query 'goal lifecycle'", { stdout: '\nResults for "goal lifecycle" (3 hits)\n', stderr: '', interrupted: false });
  assert(r.code === 0 && existsSync(marker), 'marker set after a successful kg query');
  rmSync(marker, { force: true });
  bash("kg query 'x' 2>&1 | head -5", { stdout: 'Daemon not running. Start with: kg serve\n', stderr: '', interrupted: false });
  assert(!existsSync(marker), 'no marker when kg query failed (a pipeline hid the exit code)');
  bash("kg query 'x'", 'Exit code 1\nDaemon not running. Start with: kg serve');
  assert(!existsSync(marker), 'no marker for an error-string tool_response');
  bash('ls -la', { stdout: 'Results for "x"', stderr: '' });
  assert(!existsSync(marker), 'no marker for a command that is not kg query/list');
  bash('kg list', { stdout: '\nID  Domain\n\n2 chunk(s)\n', stderr: '' });
  assert(existsSync(marker), 'marker set after a successful kg list');
  rmSync(marker, { force: true });
  bash("kg query 'nothing here'", { stdout: 'No results for "nothing here".\n', stderr: '' });
  assert(existsSync(marker), 'a query with no hits still counts as consulted');
}

// ---------------------------------------------------------------- registrations + removal
const W1_REGS: Array<{ event: string; matcher: string; cmd: string }> = [
  { event: 'PostToolUse', matcher: 'mcp__knowledge-graph__goal_clear', cmd: 'kg goal bind' },
  { event: 'PostToolUse', matcher: 'mcp__knowledge-graph__issue_close', cmd: 'kg goal on-close' },
  { event: 'PostToolUse', matcher: 'mcp__knowledge-graph__state_set_context', cmd: 'kg goal on-anchor' },
  { event: 'PostToolUse', matcher: 'Agent', cmd: '.claude/hooks/kg-nudge-subagent-learning.sh' },
  { event: 'PostToolUse', matcher: 'Task', cmd: '.claude/hooks/kg-nudge-subagent-learning.sh' },
  { event: 'SubagentStop', matcher: '', cmd: '.claude/hooks/kg-nudge-subagent-learning.sh' },
  { event: 'PostToolUse', matcher: 'ExitPlanMode', cmd: '.claude/hooks/kg-nudge-plan-capture.sh' },
];

function countReg(settings: any, event: string, matcher: string, cmd: string): number {
  let n = 0;
  for (const entry of settings?.hooks?.[event] ?? []) {
    if ((entry.matcher ?? '') !== matcher) continue;
    for (const h of entry.hooks ?? []) if (h.command === cmd || String(h.command).endsWith(cmd)) n++;
  }
  return n;
}

function partRegistrations(proj: string): void {
  console.error('\n[install] registered once after two runs; remove-hooks removes them');
  const again = spawnSync('bash', [join(ROOT, 'scripts', 'setup-hooks.sh')], { cwd: proj, encoding: 'utf-8' });
  assert(again.status === 0, 'setup-hooks.sh runs a second time');
  const settingsFile = join(proj, '.claude', 'settings.local.json');
  const settings = JSON.parse(readFileSync(settingsFile, 'utf-8'));
  for (const reg of W1_REGS) {
    const n = countReg(settings, reg.event, reg.matcher, reg.cmd);
    assert(n === 1, `registered exactly once: ${reg.cmd} @ ${reg.event}:${reg.matcher || '(all)'}`, `count ${n}`);
  }
  const rm = spawnSync('bash', [join(ROOT, 'scripts', 'remove-hooks.sh')], { cwd: proj, encoding: 'utf-8' });
  assert(rm.status === 0, 'remove-hooks.sh succeeds', (rm.stderr || rm.stdout).slice(-300));
  const after = JSON.parse(readFileSync(settingsFile, 'utf-8'));
  for (const reg of W1_REGS) {
    assert(countReg(after, reg.event, reg.matcher, reg.cmd) === 0, `removed: ${reg.cmd} @ ${reg.event}:${reg.matcher || '(all)'}`);
  }
}

function main(): void {
  console.error('W1 workflow hooks test');
  console.error('='.repeat(50));
  if (spawnSync('jq', ['--version']).status !== 0) { assert(false, 'jq is installed (required by the hooks)'); }
  else {
    const proj = installProject();
    const tmp = mkdtempSync(join(tmpdir(), 'kg-wf-markers-'));
    try {
      partNudges(proj, tmp);
      partStop(proj, tmp);
      partConsult(proj, tmp);
      partRegistrations(proj);
    } catch (e) {
      console.error(`  CRASH ${e instanceof Error ? e.stack : e}`);
      failed++;
    } finally {
      rmSync(proj, { recursive: true, force: true });
      rmSync(tmp, { recursive: true, force: true });
    }
  }
  console.error('='.repeat(50));
  console.error(`\nResults: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

main();
```
(Task A6 later adds `partDoctor()` and calls it in `main()` after `partRegistrations(proj);`, inside the same `try`; it builds its own project with `installProject()`.)

- [ ] **Step 2: Run, see it fail.** `npx tsx scripts/workflow-hooks-test.ts 2>&1 | grep -c FAIL` -> more than 10 (nudges print to stderr, no JSON; marker set on any command text; registrations missing).

- [ ] **Step 3: `scripts/setup-hooks.sh`, the Stop hook (heredoc `kg-learning-capture-check.sh`).**

(a) Replace
```bash
# Prevent infinite loop
STOP_MARKER_VAR="KG_STOP_HOOK_ACTIVE"
if [ "${!STOP_MARKER_VAR:-}" = "1" ]; then
  exit 0
fi
```
with
```bash
# Prevent a loop: Claude Code sets stop_hook_active when a Stop hook already continued this turn.
STOP_ACTIVE=$(echo "$INPUT" | jq -r '.stop_hook_active // false' 2>/dev/null)
[ "$STOP_ACTIVE" = "true" ] && exit 0
```
(b) `state_checkpoint` persists nothing (spec F12); the texts name `state_set_context`. Replace, each line exactly:
```bash
    echo "    state_checkpoint — snapshot focus + tasks + plan so a future session can catch up" >&2
```
->
```bash
    echo "    state_set_context {focus, next_step} — the hand-over note a future session resumes from" >&2
```
```bash
    echo "    state_checkpoint — snapshot what you learned + next step so it isn't lost" >&2
```
->
```bash
    echo "    state_set_context {focus, next_step} — what you learned + the next step, so it isn't lost" >&2
```
```bash
echo "  state_checkpoint — save working memory for the next session" >&2
```
->
```bash
echo "  state_set_context {focus, next_step} — where you are, for the next session" >&2
```
The hook stays on stderr, silent to the model (spec 11.4); its `turn_stop` log is unchanged.

- [ ] **Step 4: `scripts/setup-hooks.sh`, the consult marker.** Replace the whole heredoc
```bash
cat > "$HOOKS_DIR/kg-mark-consulted-bash.sh" <<'HOOKEOF'
#!/bin/bash
# PostToolUse hook for Bash — detects kg list/kg query CLI usage.
# Sets kg-consulted marker when CLI wrappers are used successfully.
INPUT=$(cat)
COMMAND=$(echo "$INPUT" | jq -r '.tool_input.command // ""')

case "$COMMAND" in
  *kg\ list*|*kg\ query*|*knowledge-graph\ list*|*knowledge-graph\ query*)
    SESSION_ID=$(echo "$INPUT" | jq -r '.session_id // ""')
    [ -z "$SESSION_ID" ] && exit 0
    MARKER_DIR="${TMPDIR:-/tmp}/claude-kg-hooks-$(id -u)"
    mkdir -m 700 -p "$MARKER_DIR" 2>/dev/null
    touch "$MARKER_DIR/kg-consulted-${SESSION_ID}"
    ;;
esac

exit 0
HOOKEOF
```
with
```bash
cat > "$HOOKS_DIR/kg-mark-consulted-bash.sh" <<'HOOKEOF'
#!/bin/bash
# PostToolUse hook for Bash — sets the kg-consulted marker only after a kg list / kg query that
# SUCCEEDED (workflow-tools spec 7, WT-10). PostToolUse fires only for a command that exited 0
# (a failure fires PostToolUseFailure, whose tool_response is the error text), but a pipeline
# can hide a failed kg, so the CLI's own success line must also be on stdout.
INPUT=$(cat)
COMMAND=$(echo "$INPUT" | jq -r '.tool_input.command // ""' 2>/dev/null)
case "$COMMAND" in
  *kg\ list*|*kg\ query*|*knowledge-graph\ list*|*knowledge-graph\ query*) ;;
  *) exit 0 ;;
esac

OUT=$(echo "$INPUT" | jq -r 'if (.tool_response|type) == "object" then (.tool_response.stdout // "") else "" end' 2>/dev/null)
case "$OUT" in
  *'Results for "'*|*'No results for "'*|*'No chunks found.'*|*'chunk(s)'*) ;;
  *) exit 0 ;;
esac

SESSION_ID=$(echo "$INPUT" | jq -r '.session_id // ""' 2>/dev/null)
[ -z "$SESSION_ID" ] && exit 0
MARKER_DIR="${TMPDIR:-/tmp}/claude-kg-hooks-$(id -u)"
mkdir -m 700 -p "$MARKER_DIR" 2>/dev/null
touch "$MARKER_DIR/kg-consulted-${SESSION_ID}"
exit 0
HOOKEOF
```
(The success lines are the ones `runQuery` / `runList` in `src/cli.ts` print: `Results for "<q>"`, `No results for "<q>".`, `No chunks found.`, `<n> chunk(s)`.)

- [ ] **Step 5: `scripts/setup-hooks.sh`, the plan nudge.** Replace the comment block and heredoc that start with `# Hook 17: kg-nudge-plan-capture.sh (NEW)` and end with the `HOOKEOF` after `echo "  goal_set — if a session goal is set, refresh its done_criteria/non_goals to match this finalized plan" >&2` / `exit 0` with:
```bash
# --------------------------------------------------------------------------
# Hook 17: kg-nudge-plan-capture.sh
# PostToolUse on ExitPlanMode — the plan .md now exists: put the ready capture calls in front
# of the model (additionalContext; stderr of an exit-0 hook is never shown, spec F1).
# Never blocks, always exit 0, nothing on stderr.
# --------------------------------------------------------------------------
cat > "$HOOKS_DIR/kg-nudge-plan-capture.sh" <<'HOOKEOF'
#!/bin/bash
# PostToolUse hook for ExitPlanMode — ready session-state capture calls (exit 0, non-blocking).
INPUT=$(cat)
PLAN_PATH=$(echo "$INPUT" | jq -r '(if (.tool_response|type) == "object" then .tool_response.filePath else null end) // .tool_input.planFilePath // ""' 2>/dev/null)
[ -n "$PLAN_PATH" ] || PLAN_PATH="<path of the plan .md>"
TEXT="[KG] Plan finalized. Capture it now:
- state_save_plan {source_path: \"$PLAN_PATH\"}
- decision_record {content, summary, domain, keywords} for each design decision the plan commits to
- state_task_upsert {title, status: \"pending\"} for each plan step, only outside a PR packet (inside one, its TODO.md is the task ledger)
- goal_set {goal, done_criteria, issue_ref} if the plan changes this session's goal or its done criteria"
jq -n -c --arg t "$TEXT" '{hookSpecificOutput: {hookEventName: "PostToolUse", additionalContext: $t}}'
exit 0
HOOKEOF
```

- [ ] **Step 6: `scripts/setup-hooks.sh`, the subagent nudge.** Replace the comment block and heredoc that start with `# Hook 18: kg-nudge-subagent-learning.sh (NEW)` and end with its `HOOKEOF` with:
```bash
# --------------------------------------------------------------------------
# Hook 18: kg-nudge-subagent-learning.sh — two deliveries (workflow-tools spec 4.3, WT-4)
#   PostToolUse Agent/Task: to the LEAD, only for a finished foreground call (status
#     "completed"); a background launch ("async_launched") has learned nothing yet.
#   SubagentStop: to the SUBAGENT itself, once (silent when stop_hook_active is true).
# Always exit 0, nothing on stderr.
# --------------------------------------------------------------------------
cat > "$HOOKS_DIR/kg-nudge-subagent-learning.sh" <<'HOOKEOF'
#!/bin/bash
# Subagent learning nudge (PostToolUse Agent/Task + SubagentStop) — exit 0, non-blocking.
INPUT=$(cat)
EVENT=$(echo "$INPUT" | jq -r '.hook_event_name // ""' 2>/dev/null)
LIFE='life_store {content, metadata: {summary, keywords, domain, category: "fact", importance: "medium", tags: ["life:gotcha"]}}'
case "$EVENT" in
  PostToolUse)
    STATUS=$(echo "$INPUT" | jq -r 'if (.tool_response|type) == "object" then (.tool_response.status // "") else "" end' 2>/dev/null)
    [ "$STATUS" = "completed" ] || exit 0
    TEXT="[KG] A subagent returned. If its report holds something reusable, record it now: $LIFE for a coding gotcha or workaround; decision_record {content, summary, domain, keywords} for a design decision it settled."
    ;;
  SubagentStop)
    ACTIVE=$(echo "$INPUT" | jq -r '.stop_hook_active // false' 2>/dev/null)
    [ "$ACTIVE" = "true" ] && exit 0
    TEXT="[KG] Before you finish: if this task taught you a reusable coding gotcha or settled a design decision, record it now with $LIFE or decision_record {content, summary, domain, keywords}, then end with your report. If nothing is worth keeping, just end."
    ;;
  *) exit 0 ;;
esac
jq -n -c --arg e "$EVENT" --arg t "$TEXT" '{hookSpecificOutput: {hookEventName: $e, additionalContext: $t}}'
exit 0
HOOKEOF
```

- [ ] **Step 7: `scripts/setup-hooks.sh`, registrations (Part 3).**

(a) After the line `add_hook "PostToolUse" "mcp__knowledge-graph__goal_set" "kg goal bind"` add:
```bash
# --- W1 goal lifecycle (workflow-tools spec 5): goal_clear also goes through bind (root only);
# --- the close of the goal's bead ends it; anchoring without a goal prints the ready goal_set call.
add_hook "PostToolUse" "mcp__knowledge-graph__goal_clear" "kg goal bind"
add_hook "PostToolUse" "mcp__knowledge-graph__issue_close" "kg goal on-close"
add_hook "PostToolUse" "mcp__knowledge-graph__state_set_context" "kg goal on-anchor"
```
(b) After the line `add_hook "SubagentStop" "" ".claude/hooks/kg-nudge-subagent-learning.sh"` add:
```bash
# --- The same nudge to the LEAD after a finished foreground subagent (the script is silent for a
# --- background launch). Agent = today's tool name, Task = older Claude Code builds.
add_hook "PostToolUse" "Agent" ".claude/hooks/kg-nudge-subagent-learning.sh"
add_hook "PostToolUse" "Task" ".claude/hooks/kg-nudge-subagent-learning.sh"
```
(c) Part 4 summary: replace these three lines
```bash
echo "  [PostToolUse]         kg-nudge-plan-capture.sh (ExitPlanMode → save_plan + decision_record + goal-refresh nudge)"
echo "  [SubagentStop]        kg-nudge-subagent-learning.sh (harvest life_store from subagent)"
echo "  [PostToolUse]         kg goal bind (goal_set → persist session goal keyed by root session id)"
```
with
```bash
echo "  [PostToolUse]         kg-nudge-plan-capture.sh (ExitPlanMode → ready capture calls, additionalContext)"
echo "  [SubagentStop]        kg-nudge-subagent-learning.sh (to the subagent once; also PostToolUse Agent/Task to the lead when completed)"
echo "  [PostToolUse]         kg goal bind (goal_set/goal_clear → write or archive the root's goal; refuses a subagent or teammate)"
echo "  [PostToolUse]         kg goal on-close (issue_close ok → the goal of that bead ends)"
echo "  [PostToolUse]         kg goal on-anchor (state_set_context ok → ready goal_set call, or the mismatch line)"
```

- [ ] **Step 8: `scripts/remove-hooks.sh`.**
(a) After `remove_hook_command "PostToolUse" "kg session audit"` add:
```bash
remove_hook_command "PostToolUse" "kg goal on-close"
remove_hook_command "PostToolUse" "kg goal on-anchor"
```
(`remove_hook_command "PostToolUse" "kg goal bind"` already removes bind from every matcher, goal_clear included.)
(b) After `remove_hook_command "SubagentStop" ".claude/hooks/kg-nudge-subagent-learning.sh"` add:
```bash
remove_hook_command "PostToolUse" ".claude/hooks/kg-nudge-subagent-learning.sh"
```
(c) The echo `  Removed kg goal pre-edit from PreToolUse and kg goal bind from PostToolUse` becomes `  Removed kg goal pre-edit from PreToolUse and kg goal bind/on-close/on-anchor from PostToolUse`.

- [ ] **Step 9: Run.**
```
bash -n scripts/setup-hooks.sh && bash -n scripts/remove-hooks.sh
npx tsx scripts/workflow-hooks-test.ts 2>&1 | tail -3
npx tsx scripts/activity-log-test.ts 2>&1 | tail -3
```
Expected: `bash -n` silent; `Results: N passed, 0 failed`; activity-log-test with no `❌` line (its Stop call has no `stop_hook_active`, so it still logs `turn_stop`).

- [ ] **Step 10: No commit.** Do not run `kg setup-hooks` in this repository or any project (installed copies under `.claude/hooks/` are deploy, the coordinator's).

---

### Task B2: daemon routes (`goal_clear`, `goal_set.issue_ref`), `life_store` anchor link, `issue_close` `anchor_cleared` + `next_step`

**Files:**
- Modify: `src/daemon.ts` (cases `'goal_set'`, new `'goal_clear'`, `'life_store'`, `'issue_close'`; import from `./tools/goal.js`)
- Modify: `src/types.ts` (`LifeStoreResult`)
- Modify: `scripts/links-anchor-test.ts` (new daemon part)

Facts (checked): `decision_record` anchors with `getCurrentIssue` + `autoLinkToIssue` (case `'decision_record'` in `src/daemon.ts`); `autoLinkToIssue` skips a closed or unknown bead. `life_store` chunks have `layer: 'operational'`, which the exporter never syncs (`EXCLUDED_LAYERS` in `src/sync/export.ts` and `src/sync/auto-export.ts`, and `exportEdge` skips an edge touching that layer): the life-to-bead edge is local to the machine, so no edge refresh is queued (plan D6). `issue_close` clears the session anchor when it named the closed bead, BEFORE any hook runs, so the on-close hook (A4) learns it only from the result: `anchor_cleared`. `storage.getRelatedChunks(id, 1)` returns the 1-hop neighbours with `category`, `layer`, `summary` (as `handleIssueShow` uses).

- [ ] **Step 1: Write the failing test.** In `scripts/links-anchor-test.ts`:

(a) Imports: add `writeFileSync` to the existing `fs` import line (`import { copyFileSync, existsSync, ... } from 'fs';`), change `import { createHash } from 'crypto';` to `import { createHash, randomUUID } from 'crypto';`, and add
```ts
import { startFakeOllama } from './fake-ollama.js';
```

(b) Before `async function main()` add:
```ts
// ---------------------------------------------------------------- 9 (W1): through a temp dist daemon + fake Ollama
async function daemonW1(): Promise<void> {
  console.error('\n[case] 9: W1 daemon routes (dist daemon, fake Ollama)');
  if (!existsSync(join(ROOT, 'dist', 'daemon.js'))) { assert(false, 'dist/ is built (npm run build under the lock)'); return; }
  const { ensureDaemon } = await import('../dist/daemon-manager.js');
  const { loadConfig } = await import('../dist/config.js');
  const { rpcCall } = await import('../dist/client.js');
  const projectDir = mkdtempSync(join(tmpdir(), 'kg-links-w1-'));
  const kgDir = join(projectDir, '.knowledge-graph');
  mkdirSync(join(kgDir, 'data'), { recursive: true });
  const cfg = { version: 1, project_id: randomUUID(), project_name: 'kgw1', created_at: new Date().toISOString(), daemon: { port_range_start: 0, idle_timeout_ms: 60_000 }, overrides: {} };
  writeFileSync(join(kgDir, 'config.json'), JSON.stringify(cfg, null, 2) + '\n');
  const project = { projectId: cfg.project_id, projectName: cfg.project_name, projectDir, kgDir, dbPath: join(kgDir, 'data', 'knowledge'), configPath: join(kgDir, 'config.json'), daemonPortFile: join(kgDir, 'daemon.port'), daemonPidFile: join(kgDir, 'daemon.pid'), config: cfg };
  process.env.KG_SESSIONS_DIR = join(projectDir, '.sessions'); // the forked daemon inherits it
  const fake = await startFakeOllama();
  let url: string | null = null;
  try {
    const config = loadConfig();
    config.ollama.url = fake.url; // never the real Ollama
    url = await ensureDaemon(project as any, config);
    const call = (method: string, params: Record<string, unknown>) =>
      rpcCall(url!, method, { client_session_id: 'S1', session_id: 'S1', ...params }) as Promise<any>;

    const bead = await call('issue_create', { title: 'W1 anchor bead', description: 'bead for links-anchor-test case 9' });
    const ref: string = bead.issue_ref;
    await call('state_set_context', { focus: 'w1 case 9', current_issue: ref });
    const life = await call('life_store', { content: 'Gotcha: the fake Ollama answers every embed call in tests.', metadata: { summary: 'fake Ollama gotcha', keywords: ['gotcha', 'ollama'], domain: 'links-test', category: 'fact', importance: 'medium', tags: ['life:gotcha'] } });
    assert(life.anchored_issue === ref, 'WT-10: life_store while anchored reports anchored_issue', JSON.stringify(life).slice(0, 300));
    const rule = await call('knowledge_store', { content: 'Rule: a bead closes only when its last packet is done.', metadata: { summary: 'bead close rule', keywords: ['bead', 'close'], domain: 'links-test', category: 'rule', importance: 'medium' } });
    const shown = await call('issue_show', { issue_ref: ref });
    const linkedIds: string[] = (shown.linked ?? []).map((l: { id: string }) => l.id);
    assert(linkedIds.includes(life.id), 'WT-10: life_store while anchored creates the anchor edge to the bead, as decision_record does');
    assert(linkedIds.includes(rule.id), 'control: knowledge_store while anchored is linked too');

    const gs = await call('goal_set', { goal: 'g', issue_ref: ref });
    assert(gs.goal?.issue_ref === ref, 'daemon goal_set passes issue_ref through');
    const gc = await call('goal_clear', { reason: ' done ' });
    assert(gc.ok === true && gc.reason === 'done', 'daemon routes goal_clear (validate-and-echo)');

    const closed = await call('issue_close', { issue_ref: ref });
    assert(closed.anchor_cleared === true, 'issue_close reports anchor_cleared when it cleared the anchor');
    const want = `knowledge_validate {id: "${rule.id}", action: "confirm", evidence: "held in ${ref}"}`;
    assert(typeof closed.next_step === 'string' && closed.next_step.includes(want), 'issue_close next_step names each linked rule with its ready confirm call', String(closed.next_step));
    assert(!String(closed.next_step).includes(life.id), 'next_step leaves out operational (life) chunks');
    const again = await call('issue_close', { issue_ref: ref });
    assert(again.already_closed === true && again.anchor_cleared === false && again.next_step === undefined, 'a second close: no anchor change, no next_step');
  } finally {
    if (url) { try { await fetch(`${url}/rpc/shutdown`, { method: 'POST', signal: AbortSignal.timeout(1500) }); } catch { /* ignore */ } }
    await fake.close();
    rmSync(projectDir, { recursive: true, force: true });
  }
}
```
(c) In `main()`, after the last existing case call (case 8, the backfill CLI), add `await daemonW1();`.

- [ ] **Step 2: Build (lock) and run, see it fail.**
```
until mkdir /tmp/kg-build.lock 2>/dev/null; do sleep 5; done; npm run build; rc=$?; rmdir /tmp/kg-build.lock; [ $rc -eq 0 ]
npx tsx scripts/links-anchor-test.ts 2>&1 | grep FAIL
```
Expected FAIL lines: `life_store while anchored reports anchored_issue`, the anchor edge, `goal_set passes issue_ref`, a CRASH or FAIL on `Unknown method: goal_clear`, `anchor_cleared`, `next_step`. (If the run stops at the first rpc error, that is the failure; Step 3 fixes all of them.)

- [ ] **Step 3: Implement.**

(a) `src/types.ts`, interface `LifeStoreResult`: after `  warnings: string[];` add
```ts
  /** The anchored bead this learning was linked to, or null (workflow-tools W1). Local only: life chunks never sync. */
  anchored_issue?: string | null;
```

(b) `src/daemon.ts`, the import of the goal handler: find the line importing `handleGoalSet` from `'./tools/goal.js'` and add `handleGoalClear` to it (`import { handleGoalSet, handleGoalClear } from './tools/goal.js';`).

(c) Case `'life_store'`: replace
```ts
          onStep('complete', `Stored ${lsResult.id} (score ${lsResult.score})`, { duration_ms: Math.round(performance.now() - t0), id: lsResult.id });
          result = lsResult;
```
with
```ts
          onStep('complete', `Stored ${lsResult.id} (score ${lsResult.score})`, { duration_ms: Math.round(performance.now() - t0), id: lsResult.id });
          // W1 (workflow-tools spec 7, WT-10): a learning made while anchored joins the bead, like
          // decision_record. Life chunks are operational (never synced), so the edge stays local
          // and no edge refresh is queued.
          if (!lsResult.duplicate_of) {
            const lsAnchor = await getCurrentIssue(storage, params.session_id ?? '', projectId ?? '');
            const lsLinkedIssueId = await autoLinkToIssue(storage, lsResult.id, lsAnchor);
            lsResult.anchored_issue = lsLinkedIssueId ? lsAnchor : null;
          }
          result = lsResult;
```

(d) Case `'goal_set'`: replace
```ts
          result = handleGoalSet({
            goal: params.goal,
            done_criteria: params.done_criteria,
            non_goals: params.non_goals,
          });
          break;
        }
```
with
```ts
          result = handleGoalSet({
            goal: params.goal,
            done_criteria: params.done_criteria,
            non_goals: params.non_goals,
            issue_ref: params.issue_ref,
          });
          break;
        }
        // goal_clear (spec 5.6): validate-and-echo; the `kg goal bind` hook archives the goal.
        case 'goal_clear': {
          result = handleGoalClear({ reason: params.reason });
          break;
        }
```

(e) Case `'issue_close'`: replace
```ts
          if (!closeResult.already_closed) {
            const curAnchor = await getCurrentIssue(storage, params.session_id ?? '', projectId ?? '');
            if (curAnchor === params.issue_ref) {
              await handleStateSetContext(
                storage, params.session_id ?? '', projectId ?? '',
                `Closed ${params.issue_ref}`, undefined, undefined,
                'Anchor cleared on issue close.',
                '', // empty current_issue → clears the anchor
              );
              invalidateProjection(projectId ?? '');
            }
          }
          result = closeResult;
```
with
```ts
          let anchorCleared = false;
          if (!closeResult.already_closed) {
            const curAnchor = await getCurrentIssue(storage, params.session_id ?? '', projectId ?? '');
            if (curAnchor === params.issue_ref) {
              await handleStateSetContext(
                storage, params.session_id ?? '', projectId ?? '',
                `Closed ${params.issue_ref}`, undefined, undefined,
                'Anchor cleared on issue close.',
                '', // empty current_issue → clears the anchor
              );
              invalidateProjection(projectId ?? '');
              anchorCleared = true;
            }
          }
          // W1 (workflow-tools spec 5.3, 7): `anchor_cleared` tells the kg goal on-close hook the
          // anchor went with the bead; `next_step` names each linked rule/fact/workflow (domain
          // knowledge, not life chunks) with its ready confirm call (mech 2).
          let closeNextStep: string | undefined;
          if (closed && !closeResult.already_closed) {
            const held = (await storage.getRelatedChunks(closed.id, 1)).filter((n) =>
              n.id !== closed.id && n.layer !== 'operational' && ['rule', 'fact', 'workflow'].includes(n.category));
            if (held.length > 0) {
              const ref = params.issue_ref;
              closeNextStep =
                `Closed ${ref}. Confirm each linked rule that held in this work (skip any that did not):\n` +
                held.slice(0, 10).map((c) => `knowledge_validate {id: "${c.id}", action: "confirm", evidence: "held in ${ref}"} -- ${c.summary}`).join('\n') +
                (held.length > 10 ? `\n(+${held.length - 10} more: issue_show ${ref})` : '');
            }
          }
          result = { ...closeResult, anchor_cleared: anchorCleared, ...(closeNextStep ? { next_step: closeNextStep } : {}) };
```
(`closed` is the `findByRef` result declared a few lines above in the same case.)

- [ ] **Step 4: Type check, build (lock), run.**
```
npx tsc --noEmit
until mkdir /tmp/kg-build.lock 2>/dev/null; do sleep 5; done; npm run build; rc=$?; rmdir /tmp/kg-build.lock; [ $rc -eq 0 ]
npx tsx scripts/links-anchor-test.ts 2>&1 | tail -3
npx tsx scripts/envelope-test.ts 2>&1 | tail -2
```
Expected: tsc silent; links-anchor-test `Results: N passed, 0 failed` (cases 1-8 unchanged); envelope-test green.

- [ ] **Step 5: No commit.**
