#!/bin/bash
# PostToolUse hook for session-state tools — marks that working memory was captured.
INPUT=$(cat)
SESSION_ID=$(echo "$INPUT" | jq -r '.session_id // ""')
[ -z "$SESSION_ID" ] && exit 0

MARKER_DIR="${TMPDIR:-/tmp}/claude-kg-hooks-$(id -u)"
mkdir -m 700 -p "$MARKER_DIR" 2>/dev/null
touch "$MARKER_DIR/kg-state-used-${SESSION_ID}"
exit 0
