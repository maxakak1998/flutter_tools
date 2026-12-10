#!/bin/bash
# PostToolUse hook for knowledge_list
# Marks that domain reuse check was performed in this session.
INPUT=$(cat)
SESSION_ID=$(echo "$INPUT" | jq -r '.session_id')

MARKER_DIR="${TMPDIR:-/tmp}/claude-kg-hooks-$(id -u)"
mkdir -m 700 -p "$MARKER_DIR" 2>/dev/null
touch "$MARKER_DIR/kg-domains-checked-${SESSION_ID}"

exit 0
