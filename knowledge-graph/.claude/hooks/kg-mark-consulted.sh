#!/bin/bash
# PostToolUse hook for knowledge_query and knowledge_list
# Marks that KG was consulted (read/query) in this session.
INPUT=$(cat)
SESSION_ID=$(echo "$INPUT" | jq -r '.session_id // ""')
[ -z "$SESSION_ID" ] && exit 0

MARKER_DIR="${TMPDIR:-/tmp}/claude-kg-hooks-$(id -u)"
mkdir -m 700 -p "$MARKER_DIR" 2>/dev/null
touch "$MARKER_DIR/kg-consulted-${SESSION_ID}"

exit 0
