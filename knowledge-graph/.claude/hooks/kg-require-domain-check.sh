#!/bin/bash
# PreToolUse hook for knowledge_store
# Blocks store if knowledge_list was not called first in this session.
INPUT=$(cat)
. "$(dirname "$0")/kg-lib.sh" 2>/dev/null
KEY=$(kg_marker_key "$INPUT" 2>/dev/null) || exit 0

MARKER_DIR="${TMPDIR:-/tmp}/claude-kg-hooks-$(id -u)"
mkdir -m 700 -p "$MARKER_DIR" 2>/dev/null
MARKER="$MARKER_DIR/kg-domains-checked-${KEY}"

if [ -f "$MARKER" ]; then
  exit 0
fi

echo "BLOCKED: Call knowledge_list first to check existing domains before storing." >&2
echo "This prevents domain fragmentation (e.g., 'di' vs 'dependency-injection')." >&2
echo "Run knowledge_list, scan the returned domains, reuse a matching one, then retry." >&2
exit 2
