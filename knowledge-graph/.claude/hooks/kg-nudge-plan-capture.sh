#!/bin/bash
# PostToolUse hook for ExitPlanMode — ready capture calls (exit 0, non-blocking).
INPUT=$(cat)
PLAN_PATH=$(echo "$INPUT" | jq -r '(if (.tool_response|type) == "object" then .tool_response.filePath else null end) // .tool_input.planFilePath // ""' 2>/dev/null)
[ -n "$PLAN_PATH" ] || PLAN_PATH="<path of the plan .md>"
TEXT="[KG] Plan finalized. Capture it now:
- state_save_plan {source_path: \"$PLAN_PATH\"}
- decision_record {content, summary, domain, keywords, work} for each design decision the plan commits to (work: [\"<bead ref>\"] names the bead that will do its work, [\"none\"] when it promises none)
- state_task_upsert {title, status: \"pending\"} for each plan step, only outside a work packet (inside one, its TODO.md is the task ledger)
- goal_set {goal, done_criteria, issue_ref} if the plan changes this session's goal or its done criteria
- knowledge_store for a business rule the plan found: only if \`kg query\` shows it is new and the user confirmed it"
jq -n -c --arg t "$TEXT" '{hookSpecificOutput: {hookEventName: "PostToolUse", additionalContext: $t}}'
exit 0
