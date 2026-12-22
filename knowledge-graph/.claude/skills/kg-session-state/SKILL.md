---
name: kg-session-state
description: "Use when starting, pivoting, pausing or finishing work, or when a plan is finalized. Gives the state_* call for each moment: anchor, goal, plan snapshot, tasks, hand-over note."
---

# Session State — Working Memory Across Sessions

Volatile per-work-session scratch: current focus, plans, tasks, checkpoints. Stored in a separate `SessionState` table — NOT embedded, NOT semantically searched, NOT synced between machines. This is DISTINCT from durable knowledge (`knowledge_store`) and operational learnings (`life_store`).

**When NOT to use:** a durable business rule → `knowledge_store`. A reusable coding gotcha → `life_store`. A design decision you'll want to find later → `decision_record` (a durable Chunk, not session state).

## Core workflow

**At session start (resume):** call `state_resume` (project-scoped — works even on a brand-new session with no history). It answers: what was I doing, current status, active plan. `kg prime` also injects this automatically at SessionStart.

**While working:**
- `state_set_context` when you start or pivot a task — record focus + next step + files being touched. Append-only, so it builds a trail.
- `state_task_upsert` to track subtasks with status (`pending`/`in_progress`/`blocked`/`done`/`deferred`). Use `deferred` for "someday/maybe" — these are prime orphan candidates.
- `state_save_plan <path>` right after finalizing a plan `.md` — clones it immutably. Version 1 is always the original ("what was the original plan?").
- `decision_record` (with `work: ["<bead ref>"]` or `work: ["none"]`) when you commit to a design choice — goes to the durable Chunk graph with SUPERSEDES lineage (bypasses dedup, so iterative near-identical decisions each persist).

**At boundaries (before a long pause / compaction / end of session):** write the hand-over note: `state_set_context {focus, next_step}`. `state_checkpoint` returns a read-only snapshot and persists nothing; the next session reads the context trail, the tasks and the plans back with `state_resume`.

## Anchor and goal (start of a task)

1. Anchor on the task's bead: `state_set_context {focus, current_issue: <ref>}`. Every decision, learning and chunk you write afterwards links back to that bead.
2. Two kinds of goal. A **bead goal** has `issue_ref` and ends by itself when that bead closes. An **umbrella goal** has no `issue_ref`: it covers several beads, names them in its text, and ends only with `goal_clear` or a new `goal_set`. With no goal yet, the anchor hook (`Check: no session goal`) offers both on two lines: make the call that fits, without asking. It is stored as "set by agent, unverified".
3. `rules` holds the person's standing rules, one text shown on the `Rules:` line of every full goal copy. When the person states a rule ("from now on", "never", "must"), the prompt hook asks you to add it: `goal_set` with `rules` (keep the others; a `goal_set` without `rules` keeps the old ones, an empty text clears them) and add it to memory.
4. Keep an umbrella goal current. When the hook says most named beads are closed, or the goal is a day old (`Check: ... goal_set to refresh, or goal_clear`), refresh it: a `goal_set` that names only the beads still open. Anchoring a bead the goal does not name prints a drift line: add the bead with `goal_set`, or go on.
5. Only the lead (root) session sets, replaces or clears the goal; a subagent's or teammate's `goal_set` / `goal_clear` is refused (`Check: goal not changed`). Closing a bead goal's bead (`issue_close`) ends the goal; a goal with no bead ends with `goal_clear {reason}`.
6. Anchoring another bead never ends a bead goal: it prints a mismatch line; then `goal_clear` or `goal_set` for the new bead.
7. Hooks print one `<kg hook="NAME">` block of labelled lines (`Goal:`, `Rules:`, `Check:` ...). They only remind: none refuses a call.

## Autonomous capture rules (record WITHOUT being asked)

Do not wait for the user to say "save state". Capture proactively at these exact moments — one tool call per trigger, no exploratory retries:

| WHEN (trigger) | DO (exactly one call) |
|---|---|
| You begin a task, or pivot to a different focus/file | `state_set_context` {focus, next_step, refs} |
| You start a task on a bead | `state_set_context` {focus, current_issue}; then the `goal_set` call the `Check:` line offers |
| You break work into steps, OR the user gives a multi-item request | `state_task_upsert` once per item (status `pending`; the one you start now → `in_progress`) |
| A task changes state (start / finish / get blocked / park) | `state_task_upsert` {task_id, status} — update in place, do NOT create a new row |
| You finalize a plan `.md` (e.g. after ExitPlanMode) | `state_save_plan` {source_path} |
| You commit to a design choice with a rationale | `decision_record {..., work: ["<bead ref>"] or ["none"]}` |
| Before a long pause, before compaction, or when wrapping up | `state_set_context` {focus, next_step} |

**Anti-dithering rules (avoid the "called 4 times" thrash):**
- "update state" / "save progress" (vague) = `state_set_context` with your current focus, THEN `state_task_upsert` for each open task IF the ledger is behind. Do not probe with repeated reads first — write what you know.
- Check the ledger with ONE `state_task_list` only if you are unsure what already exists; otherwise upsert directly.
- One focus per `state_set_context`. Don't split a single focus into multiple calls.
- Never mix knowledge into these: a business rule is `knowledge_store`, a coding gotcha is `life_store`, a decision is `decision_record` — none of those are `state_*`.

## Answering the classic questions
- "What did I do recently?" → `state_get_context` or `state_resume`.
- "What's the status?" → `state_task_list` or `state_resume` open tasks.
- "What was the original plan?" → `state_get_plan` with `version: 1`.
- "What plan am I on now?" → `state_get_plan` (active).
- "What did I mean to do but forgot?" → `state_prune` (read-only) — or watch the "orphaned" section in `state_resume`. To actually clear them, call `state_evict_orphans` (destructive) afterward.

## Concurrency + hygiene
- Multiple sessions run against one daemon (serialized, no torn writes). Each session's context is its own; `state_projection` shows what all live sessions are focused on.
- Orphaned tasks (untouched > 7 days, not done, not pinned) resurface in resume and can be pruned. Keep the ledger clean — mark done, defer, or let prune evict.
- Plans and pinned rows are never pruned or compacted.
