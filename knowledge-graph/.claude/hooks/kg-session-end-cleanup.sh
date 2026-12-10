#!/bin/bash
# SessionEnd hook — cleans up session-specific marker files.
# Direct path deletion only (no glob/scan) to stay within 1.5s timeout.
INPUT=$(cat)
SESSION_ID=$(echo "$INPUT" | jq -r '.session_id')

MARKER_DIR="${TMPDIR:-/tmp}/claude-kg-hooks-$(id -u)"

# Direct deletion of known session files — no glob, no scan
rm -f "$MARKER_DIR/kg-domains-checked-${SESSION_ID}" 2>/dev/null
rm -f "$MARKER_DIR/kg-tool-used-${SESSION_ID}" 2>/dev/null
rm -f "$MARKER_DIR/kg-code-edits-${SESSION_ID}" 2>/dev/null
rm -f "$MARKER_DIR/kg-session-reminder-${SESSION_ID}" 2>/dev/null
rm -f "$MARKER_DIR/kg-consulted-${SESSION_ID}" 2>/dev/null
rm -f "$MARKER_DIR/kg-consult-failed-${SESSION_ID}" 2>/dev/null
rm -f "$MARKER_DIR/kg-plan-reviewed-${SESSION_ID}" 2>/dev/null
rm -f "$MARKER_DIR/kg-state-used-${SESSION_ID}" 2>/dev/null

exit 0
