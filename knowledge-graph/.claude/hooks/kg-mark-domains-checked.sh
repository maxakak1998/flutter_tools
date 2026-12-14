#!/bin/bash
# PostToolUse hook for knowledge_list
# Marks that domain reuse check was performed in this session.
INPUT=$(cat)
. "$(dirname "$0")/kg-lib.sh" 2>/dev/null
KEY=$(kg_marker_key "$INPUT" 2>/dev/null) || exit 0

MARKER_DIR="${TMPDIR:-/tmp}/claude-kg-hooks-$(id -u)"
mkdir -m 700 -p "$MARKER_DIR" 2>/dev/null
touch "$MARKER_DIR/kg-domains-checked-${KEY}"

exit 0
