#!/bin/bash
# PreToolUse hook for knowledge_promote
# Blocks promote if reason doesn't cite all 4 golden evidence sources.
INPUT=$(cat)
REASON=$(echo "$INPUT" | jq -r '.tool_input.reason // ""')

missing=""
echo "$REASON" | grep -q '\[docs:' || missing="${missing} [docs:]"
echo "$REASON" | grep -q '\[code:' || missing="${missing} [code:]"
echo "$REASON" | grep -q '\[tests:' || missing="${missing} [tests:]"
echo "$REASON" | grep -q '\[task:' || missing="${missing} [task:]"

if [ -n "$missing" ]; then
  echo "BLOCKED: Golden evidence incomplete. Missing:${missing}" >&2
  echo "The reason field must cite ALL 4 sources. Format:" >&2
  echo "  Golden Evidence: [docs:path] [code:path:line] [tests:path] [task:issue-id]" >&2
  exit 2
fi

exit 0
