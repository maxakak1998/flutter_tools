#!/bin/bash
# PostToolUse hook for ExitPlanMode
# Clears plan-review marker after a successful plan exit so the next plan is gated again.
INPUT=$(cat)
SESSION_ID=$(echo "$INPUT" | jq -r '.session_id // ""')
[ -z "$SESSION_ID" ] && exit 0

MARKER_DIR="${TMPDIR:-/tmp}/claude-kg-hooks-$(id -u)"
rm -f "$MARKER_DIR/kg-plan-reviewed-${SESSION_ID}" 2>/dev/null
exit 0
