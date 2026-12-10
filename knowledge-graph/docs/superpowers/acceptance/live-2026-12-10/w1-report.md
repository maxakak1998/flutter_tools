# W1 live check, fresh headless sessions (scratch /tmp/kg-live/w1/proj, kg doctor: all passed, Gate hooks 18/18, Nudges 2/2)
Root sessions: run1 4f2799d1-87e3-4c25-86b2-22df0c1ebd38; run2 6361b8e1-d673-4052-a6f1-06603bb278fc; run3/run4 plan-mode runs.
Hook text is read from the session transcripts (stream-json omits hook attachments).

| Item | Result | Proof (quoted) | Evidence |
|---|---|---|---|
| 2 anchor -> goal_set call, made without asking | PASS | PostToolUse:state_set_context additionalContext: "No session goal. Set it from bead proj-uowmudj now: goal_set {goal: \"W1 live check (proj-uowmudj)\", issue_ref: \"proj-uowmudj\"}"; audit shows lead goal_set 12:50:34 (agent_id null) | evidence/transcript_main.jsonl, audit.txt |
| 3 goal block on Edit | PASS | PreToolUse:Edit additionalContext: "## 🎯 SESSION GOAL — stay on target\nW1 live check (proj-uowmudj)\nSource: set by agent, unverified (goal_set); set just now" | evidence/transcript_main.jsonl |
| 4 foreground subagent goal_set | PASS (run2; run1 step was parallel, inconclusive) | subagent transcript PostToolUse:goal_set: "Goal not changed: the session goal belongs to the lead session; ask the lead to call goal_set or goal_clear."; after the subagent's goal_set (12:52:33) `kg goal get --session 6361b8e1...` still {"goal": "W1 live check 2 (proj-14pdssw)", ... "set_at": "2026-12-10T12:52:26.341Z"}; lead got "[KG] A subagent returned. ..." (1x); subagent got "[KG] Before you finish: ..." (SubagentStop, 1x) | evidence/sub/agent-*.jsonl, run2_goalget.txt, transcript_run2.jsonl |
| 5 issue_close ends goal | PASS | PostToolUse:issue_close: "Goal ended: proj-uowmudj closed. Anchor the next bead to get its goal_set call, or leave none."; `kg goal get` after: "No goal set for session 4f2799d1..."; archive end_reason "bead proj-uowmudj closed" | evidence/step5_goalget.txt, archive.json, goal_get_after.txt |
| 6 audit lines | PASS | goal_set + issue_close rows for root 4f2799d1 (also 6361b8e1); no `kg goal clear` was run | evidence/audit.txt, audit_run2.txt |
| 7b ExitPlanMode "[KG] Plan finalized" | PASS (interactive tmux session 3c65dd8d-31fb-4129-8b6d-5b5c19852508, headless -p was BLOCKED) | PostToolUse:ExitPlanMode additionalContext: "[KG] Plan finalized. Capture it now:\n- state_save_plan {source_path: \"/Users/kiet.phi/.claude/plans/plan-a-one-line-change-wondrous-oasis.md\"}\n- decision_record ... - state_task_upsert ... - goal_set ..." (plan file exists at that path) | evidence/plan_finalized_excerpt.json, transcript_7b.jsonl |

Surprises:
- Subagent's goal_set result text and audit row say ok:true (audit: ok:true, agent_id a6199adb..., refs []); only the PostToolUse hook line says "Goal not changed". The model noted it as a misleading mismatch (tool result "recorded" vs hook "not changed").
- In run1 the model ran `kg goal get` in parallel with issue_close, so run2 was needed for the item 4 proof.
- The model also stored KG chunks of its own in the scratch KG (harmless, scratch only).
- `timeout` is not available on this macOS (rc 127).
