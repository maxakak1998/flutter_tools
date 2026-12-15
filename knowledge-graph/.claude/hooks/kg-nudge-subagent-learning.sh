#!/bin/bash
# Subagent learning nudge (PostToolUse Agent/Task + SubagentStop) — exit 0, non-blocking.
INPUT=$(cat)
EVENT=$(echo "$INPUT" | jq -r '.hook_event_name // ""' 2>/dev/null)
LIFE='life_store {content, metadata: {summary, keywords, domain, category: "fact", importance: "medium", tags: ["life:gotcha"]}}'
case "$EVENT" in
  PostToolUse)
    STATUS=$(echo "$INPUT" | jq -r 'if (.tool_response|type) == "object" then (.tool_response.status // "") else "" end' 2>/dev/null)
    [ "$STATUS" = "completed" ] || exit 0
    TEXT="[KG] A subagent returned. If its report holds something reusable, record it now: $LIFE for a coding gotcha or workaround; decision_record {content, summary, domain, keywords, work} for a design decision it settled (work: [\"<bead ref>\"] or [\"none\"])."
    ;;
  SubagentStop)
    ACTIVE=$(echo "$INPUT" | jq -r '.stop_hook_active // false' 2>/dev/null)
    [ "$ACTIVE" = "true" ] && exit 0
    TEXT="[KG] Before you finish: if this task taught you a reusable coding gotcha or settled a design decision, record it now with $LIFE or decision_record {content, summary, domain, keywords, work}. Then end your turn by repeating your full final report unchanged: your caller sees only your last message."
    ;;
  *) exit 0 ;;
esac
jq -n -c --arg e "$EVENT" --arg t "$TEXT" '{hookSpecificOutput: {hookEventName: $e, additionalContext: $t}}'
exit 0
