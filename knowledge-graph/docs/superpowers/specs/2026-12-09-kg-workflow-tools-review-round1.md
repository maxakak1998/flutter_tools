# Workflow-tools spec (2026-12-09-kg-workflow-tools-design.md, 574 lines) - round-1 adversarial review, verbatim, then the rulings.

## review-workflow-tools (opus), received 2026-12-09

Review of kg-workflow-tools spec: no BLOCKER, 4 HIGH; plan can follow the fixes.

FINDINGS
1 HIGH 5.3/5.4: subagents are judged non-root only by dictionary parent_id. Hooks inside an in-process subagent/teammate carry the PARENT session_id + agent_id (hooks docs), so a subagent anchoring on Y archives the lead's goal and its goal_set overwrites it (cli.ts:2091-2104). Anchoring elsewhere to look something up also loses it. Fix: re-anchor never archives (mismatch line only); agent_id or parent_id = non-root.
2 HIGH 5.1: bind labels ANY goal_set "user_confirmed" ("after the user confirmed" reads as a person's word). An agent reaches "manual" via Bash kg goal set (env session id, cli.ts:2146). Fix: "set by agent, unverified"; manual needs a TTY.
3 HIGH 3A.2/10: the W0 rule names goal_clear, issue_doc, goal_set.issue_ref, state_save_plan.issue_ref, which arrive in W1/W2 (W2 waits on PR sub1); the test lets it pass. Fix: rows ship with their tools; test only registered ones.
4 HIGH 4.3: main-agent Agent calls default to background, so PostToolUse Agent fires at launch (status async_launched), before any learning. Fix: nudge on completed only; else SubagentStop context to the subagent once (stop_hook_active).
5 MED 5.3: on-close/on-anchor must check tool_response ok:true; a failed close would archive a live goal.
6 MED 5.5: only prime checks staleness, and prime doesn't start the daemon (cli.ts:1483), so it is skipped after idle shutdown. A bead closed elsewhere or via pull keeps its goal before every edit. Fix: pre-edit re-checks the sync file every N min.
7 MED 6.2 doc_refs: branch commits are lost after squash/rebase (keep blob only); a rename fails A1 (use --follow); a branch-only path leaks to main and fails A1 there; a session id on a synced chunk breaks KG CLAUDE.md; the paths-on-chunks exception must be stated there.
8 MED 3A.2: rules load from parent dirs, so nested KG projects get 2 rules (maybe 2 versions) and non-KG subfolders get a rule while MCP fails. Fix: line "ignore if KG tools are absent".
9 MED 3A.3: descriptions promise what bodies lack. session-state: no anchor/goal, still state_checkpoint. guide: no goal_set. troubleshooting: no envelope codes. exploring: no "results disagree". Fix bodies in W0.
10 LOW: the 3 loose ends stay open: life_store unanchored (daemon.ts:649); Refs line for closed/deleted bead (cli.ts:1799); consult marker matches any "kg query" text, even failed (setup-hooks.sh:907).
11 LOW 11.1: D21 wants agents to set goals; until W3 they still ask. Owner call.

VERIFIED TRUE
exit-0 stderr unseen; additionalContext on PostToolUse/Stop/SubagentStop (to subagent; Stop continues the turn, so 11.4 holds); stop_hook_active; SessionStart/UserPromptSubmit stdout reaches context; rules load in all sessions except Explore/Plan subagents; skills found only at .claude/skills/<name>/SKILL.md; other rule tools/params exist; rule 2,289 chars (~600 tok). Context7 docs + code.

CAN BE CUT
W2 doc_refs (derive docs from Refs: trailers, no schema); W4 life_feedback list, prime knowledge line; handed_over/void states; silent Stop text; archive-on-re-anchor.

Verdict: YES, plannable after fixes 1-4; none needs a redesign.

## Rulings (coordinator, 2026-12-09, automated mode)

Every finding is accepted. The spec is corrected in place; no second review round (the remaining faults
surface more cheaply while the plan is written, as ruled for the PR-flow spec).

| # | Finding | Ruling |
|---|---|---|
| WT-1 | 1 | A hook input that carries `agent_id`, or a session whose dictionary record has `parent_id`, is NON-ROOT. A non-root caller never archives, replaces or clears the root's goal: its `goal_set` and `goal_clear` are refused by the bind hook with one visible line naming the lead as the owner of the goal; its anchor (`state_set_context current_issue`) changes no goal. For the root itself, re-anchoring onto another bead never archives: it prints one mismatch line ("goal belongs to bead X, you anchored Y: goal_clear, or goal_set for Y") and leaves the goal alone. A goal ends only by `goal_clear`, by the close of ITS bead (WT-5), or by a new `goal_set` from the root. |
| WT-2 | 2 | `origin` has three values, and none of them is written from an agent's claim about a person: `agent` (any `goal_set` MCP call; shown as "set by agent, unverified" in every injection), `manual` (`kg goal set` typed in a terminal: stdin is a TTY; without a TTY the CLI writes `agent`), `epic` (built by the harness from an approved Epic, W3). The value `user_confirmed` is removed everywhere, and the tool description of `goal_set` no longer says "after the user confirms". |
| WT-3 | 3 | The rule file ships only rows whose tools and params are registered at that commit. `protocol-test` reads the tool names and param names from `src/client.ts` and fails on any name the rule mentions that is not registered. W0's rule has no `goal_clear`, `issue_doc`, `goal_set.issue_ref` or `state_save_plan.issue_ref` unless the sub-project that adds them has landed first; each later sub-project adds its own rows and bumps the protocol version line. |
| WT-4 | 4 | The PostToolUse `Agent`/`Task` nudge fires only when `tool_response.status` is `completed` (a foreground call). For a background launch (`async_launched`) it stays silent, and the learning nudge is given to the subagent itself by SubagentStop `additionalContext`, once (skipped when `stop_hook_active` is true). |
| WT-5 | 5 | `kg goal on-close` and `on-anchor` act only when the envelope in `tool_response` parses and holds `ok: true`; anything else is a no-op with exit 0. |
| WT-6 | 6 | The pre-edit hook re-checks the goal's bead status from its sync file (a local read, no daemon), at most once every 10 minutes per session (a timestamp beside the injection ledger). A bead found closed or absent ends the goal the same way `on-close` does and the hook says so in its output. Prime keeps its own check. |
| WT-7 | 7, cut 1 | `doc_refs`, `issue_doc`, the plan auto-link by `issue_ref` param, gate rule A1 and decision 11.9 are CUT from v1. A bead's files are derived, with no schema and no new tool: the files touched by commits whose `Refs:` trailer names the bead (the trailer habit shipped in links L1; the git reading belongs to links L2). W2 shrinks to: (a) `issue_show` and the prime block print a `Files:` line built that way, reusing L2's git reader, so W2 is built right after links L2; (b) the `attachment_add` refusal of unknown types (11.8). Nothing about a session id or a path is stored on a synced chunk, so KG CLAUDE.md needs no exception. Decision 11.5 is reworded to "derived from commits, not stored"; 11.6 stays. |
| WT-8 | 8 | The rule file starts with two lines: it applies only when the `mcp__knowledge-graph__*` tools are present in the session (otherwise ignore the whole file), and when more than one copy is loaded (nested projects) the copy nearest the working folder wins. |
| WT-9 | 9 | W0 fixes the bodies, not only the descriptions: session-state gains the anchor and goal steps and drops the claim that `state_checkpoint` persists; the guide gains `goal_set`; troubleshooting gains the envelope error codes; exploring gains the "results disagree" step. `protocol-test` checks that every tool a description names appears in that skill's body. |
| WT-10 | 10 | The three loose ends are closed in W1, each with one test: `life_store` auto-links to the anchored bead like `decision_record`; the prime `Refs:` line is omitted for a closed or deleted bead; the consult marker is written only by a query that succeeded (the hook reads the result, not the command text). |
| WT-11 | 11 | Decided for the owner (he can reverse it): on anchoring a bead that has no approved Epic, the harness prints the exact `goal_set` call built from the bead's title and acceptance lines, and the AGENT makes that call itself without asking the person. The goal is stored with origin `agent` and every injection shows "set by agent, unverified" (WT-2), so nothing reads as a person's word; an approved Epic later replaces it with origin `epic` (W3). Reason: D21 is the owner's complaint that agents do not set goals on their own; asking first keeps that complaint alive until W3. Decision 11.1 is rewritten to this. KG CLAUDE.md's sentence "Set only after the user confirms" is replaced by the three origins when W1 is built. |
| WT-12 | cuts | Also cut from v1: the `life_feedback` list on close and the prime knowledge line (W4), the goal states `handed_over` and `void`, the silent Stop text (the Stop hook prints nothing for the model, 11.4 stays), archive-on-re-anchor (WT-1). W4 keeps only the hand-over row in session state on a ready export, and the feedback calls. |
| WT-13 | build order | W1 has no dependency left besides links L1 (landed): it is planned and built FIRST, before W0. W0 is planned together with the team-readiness installer sub-project it ships with. W2 after links L2. W3 after PR sub-projects 2 and 3. W4 after PR 3 (row) and PR 5 (feedback calls). |
| WT-14 | Appendix A | Rewritten to match what survives: A3 (prime knowledge line), A5 (rule A1) and the "marks the goal handed over" half of A6 are dropped; A7 becomes "documents are derived from the commits that name the bead: workflow-tools design 6". The surviving edits are then applied to the two approved specs. |
