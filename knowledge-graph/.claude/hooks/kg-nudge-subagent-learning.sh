#!/bin/bash
# Subagent learning nudge (PostToolUse Agent/Task + SubagentStart) — exit 0, non-blocking.
INPUT=$(cat)
EVENT=$(echo "$INPUT" | jq -r '.hook_event_name // ""' 2>/dev/null)
LIFE='life_store {content, metadata: {summary, keywords, domain, category: "fact", importance: "medium", tags: ["life:gotcha"]}}'
case "$EVENT" in
  PostToolUse)
    STATUS=$(echo "$INPUT" | jq -r 'if (.tool_response|type) == "object" then (.tool_response.status // "") else "" end' 2>/dev/null)
    [ "$STATUS" = "completed" ] || exit 0
    TEXT="[KG] A subagent returned. If its report holds something reusable, record it now: $LIFE for a coding gotcha or workaround; decision_record {content, summary, domain, keywords, work} for a design decision it settled (work: [\"<bead ref>\"] or [\"none\"])."
    ;;
  SubagentStart)
    TEXT="[KG] A reusable coding gotcha or workaround is stored with $LIFE. A design decision a task settles is stored with decision_record {content, summary, domain, keywords, work}."
    ;;
  *) exit 0 ;;
esac
jq -n -c --arg e "$EVENT" --arg t "$TEXT" '{hookSpecificOutput: {hookEventName: $e, additionalContext: $t}}'
exit 0
