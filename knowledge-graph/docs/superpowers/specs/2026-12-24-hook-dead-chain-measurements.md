# Hook clean-up: measurements before the change (2026-12-24)

| What | Result | How |
|---|---|---|
| Registrations in .claude/settings.json | 53 handlers in 43 groups | jq over .hooks |
| Dead Stop chain | 19 handlers (mark-tool-used 11, mark-state-used 5, track-code-edits 2, learning-capture-check 1); the audit says 20 | grep per script |
| Subagent transcripts holding the SubagentStop reminder as a hook attachment | 89 | subagent-stop-cost.py |
| Model requests after it, up to the next plain user message | 102 in total, median 1 | same |
| Output tokens of those requests | median 1,902, sum 178,668 | same |
| Cache-read tokens of those requests | median 124,883, sum 14,962,437 | same |
| ExitPlanMode refusals in main transcripts | 1 | plan-gate-count.py |
| turn_stop lines with edits > 0, as logged | 1,332 of 1,935 | turn-stop-recount.py on activity.log.1 + activity.log |
| Turns with at least one Edit/Write line since the session's previous turn_stop | 417 of 1,935 (subagent edits included: the log lines carry no agent id) | same |
| Installer trial A: old project, new hook set, today's installer | 53 registrations stay, SubagentStart not added, 6 scripts stay ("not managed"), registrations judged "modified" and kept | installer-trial.ts |
| Installer trial B: same, with the six scripts and the SubagentStop registration added to the retired lists | 22 registrations and 6 scripts removed, 31 left, SubagentStart still NOT added, registrations judged "modified" and kept | installer-trial.ts on a scratch copy of src |

## Counts of today and the target

"Processes" are the hook commands Claude Code starts for one event of that kind (`PreToolUse` + `PostToolUse` for a tool call). Today's column is computed from `.claude/settings.json` with the matcher rules of the hooks documentation.

| | Today | Target |
|---|---|---|
| Registration groups / handlers | 43 / 53 | 16 / 16 |
| Scripts in `.claude/hooks/` | 23 | 9 |
| One `knowledge_query` | 3 | 2 |
| One `knowledge_store` | 7 | 3 |
| One `state_set_context` | 5 | 3 |
| One Edit | 3 | 2 |
| One Bash call | 4 | 3 |
| One user prompt / one end of turn | 2 / 2 | 1 / 1 |
| One session start | 2 | 1 |
| One subagent start / stop | 0 / 2 | 1 / 1 |
| One plan exit | 5 (one refused try, then four) | 2 |
| Extra model requests caused by a reminder | 1 per plan exit, 1 per subagent stop, 1 per stop with an unwatched approval | only the last |

Text put in front of a model, in characters: SubagentStop reminder 414; plan refusal 897; reminder after a plan 523 with a 9-character plan path; reminder to the lead after a subagent 366.

`pr_gate_bypass` and `pr_gate_newer_build` lines in the same activity log (the visible part of the change gate's messages that do not block): 22 and 3.

### The target in detail

| Moment, matcher | Registration |
|---|---|
| PreToolUse, `Bash` | `kg-pr-gate.sh` (change check, also writes the start mark) |
| PreToolUse, `Edit\|Write` | `kg-run.sh goal pre-edit` |
| PreToolUse, the KG calls with a rule or an agent id | `kg-tool-guard.sh` |
| PostToolUse, all tools | `kg-activity-tracker.sh`, in the foreground (R-11) |
| PostToolUse, `Agent\|Task` | `kg-nudge-subagent-learning.sh` |
| PostToolUse, `ExitPlanMode` | `kg-nudge-plan-capture.sh` |
| PostToolUse, `mcp__knowledge-graph__.*` | `kg-run.sh hook post-tool` |
| PostToolUse, `Bash` | `kg-run.sh goal post-shell` |
| PostToolUseFailure, all tools | `kg-activity-tracker.sh`, in the foreground (R-11) |
| PostToolUseFailure, `mcp__knowledge-graph__.*` | `kg-tool-failure.sh` |
| SessionStart | `kg-run.sh prime` |
| SessionEnd | `kg-session-end-cleanup.sh` |
| Stop | `kg-run.sh goal stop` |
| SubagentStart | `kg-nudge-subagent-learning.sh` |
| SubagentStop | `kg-session-end-cleanup.sh` |
| UserPromptSubmit | `kg-run.sh context` |

Scripts (9): `kg-lib.sh`, `kg-run.sh`, `kg-activity-tracker.sh`, `kg-tool-guard.sh`, `kg-nudge-plan-capture.sh`, `kg-nudge-subagent-learning.sh`, `kg-pr-gate.sh`, `kg-session-end-cleanup.sh`, `kg-tool-failure.sh`.

Processes: a KG search = log writer + `hook post-tool`; a store or noting the current work = guard + those two; an edit = `goal pre-edit` + log writer; a shell command = `kg-pr-gate.sh` + log writer + `goal post-shell`; a prompt = `context`.

Method, so the numbers can be taken again:

- **SubagentStop cost**: over every `~/.claude/projects/*/*/subagents/**/agent-*.jsonl`, find the `attachment` record of a SubagentStop hook that holds "[KG] Before you finish"; count the distinct assistant message ids after it, up to the next user record that is not a tool result, and add up their `usage` fields.
- **Plan refusals**: over every `~/.claude/projects/*/*.jsonl`, count the failed tool results that hold "BLOCKED: Before exiting plan mode, review plan findings".
- **Turns with edits**: read `activity.log.1` then `activity.log` of the main checkout; per session, count the `tool` lines of Edit and Write since its previous `turn_stop` line.
- **Installer trials**: install the set of 3865837 with `installArtifacts` into an empty project, then install a copy of the set whose `setup-hooks.sh` has the new registrations. Trial A uses the installer of 3865837; trial B uses it with the six scripts and the SubagentStop registration added to its retired lists.

The numbers are of one machine and of the transcripts still on its disk. The script names in the table are the planner's throw-away scripts; the method above replaces them.

## Before and after

Counted with the method above after the change. Registrations, scripts and processes come from `scripts/hook-count-test.ts` over the generated set; characters from the generated scripts (`scripts/workflow-hooks-test.ts`, `scripts/pr-hook-test.ts`); requests from the cause and the real run of 2026-12-24.

| Part | Registrations | Scripts | Processes per event | Characters to a model | Model requests |
|---|---|---|---|---|---|
| End-of-turn reminder and its collectors | 19 less | 4 less | end of turn 2 to 1; `knowledge_query` 3 to 2; Edit 3 to 2 | 0 to 0 (never read) | 0 to 0 |
| Refusal when leaving planning | 2 less | 2 less | plan exit 5 to 2 | 897 + 523 to 638 | 1 less per plan exit |
| Helper reminder at the helper's start | 0 (moved) | 0 | helper start 0 to 1, helper stop 2 to 1 | 414 to 290 | at least 1 less per helper (median 1 before) |
| One `kg hook post-tool` | 5 less | 1 less | `state_set_context` 5 to 3, `knowledge_store` 7 to 3 (with the guard) | unchanged | 0 |
| One `kg-tool-guard.sh` | 6 less | 5 less (6 out, 1 in) | in the two rows above | unchanged | 0 |
| Log rotation under a lock | 0 | 0 | 0 | 0 | 0 |
| Start mark in `kg-pr-gate.sh`, one registration per matcher | 3 less | 1 less | Bash 4 to 3 | change check, exit 0 with lines: 0 to the length of those lines | 0 |
| Sync notice in `kg context` | 1 less | 1 less | prompt 2 to 1 | unchanged wording | 0 |
| Mark clean-up in `kg prime` | 1 less | 0 | session start 2 to 1 | 0 | 0 |
| Total | 53 to 16 handlers, 43 to 16 groups | 23 to 9 | as above | | |

The reminder to the lead after a subagent stays at 366 characters. The one extra request a reminder can still cause is the stop with an unwatched approval.

