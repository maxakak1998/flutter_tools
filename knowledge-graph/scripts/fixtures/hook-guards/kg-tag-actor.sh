#!/bin/bash
# Actor tag (PreToolUse, actor-keyed KG tools) — exit 0, non-blocking.
INPUT=$(cat)
command -v jq >/dev/null 2>&1 || exit 0
AID=$(echo "$INPUT" | jq -r '.agent_id // ""' 2>/dev/null)
if [ -n "$AID" ]; then
  echo "$INPUT" | jq -c --arg a "$AID" \
    '{hookSpecificOutput: {hookEventName: "PreToolUse", updatedInput: ((.tool_input // {}) + {agent_id: $a})}}' 2>/dev/null
elif [ "$(echo "$INPUT" | jq -r 'if (.tool_input | type) == "object" and (.tool_input | has("agent_id")) then "forged" else "" end' 2>/dev/null)" = "forged" ]; then
  echo "$INPUT" | jq -c \
    '{hookSpecificOutput: {hookEventName: "PreToolUse", updatedInput: (.tool_input | del(.agent_id))}}' 2>/dev/null
fi
exit 0
