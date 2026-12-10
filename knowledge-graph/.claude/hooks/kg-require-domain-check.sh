#!/bin/bash
# PreToolUse hook for knowledge_store
# Blocks store if knowledge_list was not called first in this session.
INPUT=$(cat)
SESSION_ID=$(echo "$INPUT" | jq -r '.session_id')

MARKER_DIR="${TMPDIR:-/tmp}/claude-kg-hooks-$(id -u)"
mkdir -m 700 -p "$MARKER_DIR" 2>/dev/null
MARKER="$MARKER_DIR/kg-domains-checked-${SESSION_ID}"

if [ -f "$MARKER" ]; then
  exit 0
fi

echo "BLOCKED: Call knowledge_list first to check existing domains before storing." >&2
echo "This prevents domain fragmentation (e.g., 'di' vs 'dependency-injection')." >&2
echo "Run knowledge_list, scan the returned domains, reuse a matching one, then retry." >&2
exit 2
