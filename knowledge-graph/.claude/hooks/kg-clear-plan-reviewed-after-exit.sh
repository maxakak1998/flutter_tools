#!/bin/bash
# PostToolUse hook for ExitPlanMode
# Clears plan-review marker after a successful plan exit so the next plan is gated again.
INPUT=$(cat)
. "$(dirname "$0")/kg-lib.sh" 2>/dev/null
KEY=$(kg_marker_key "$INPUT" 2>/dev/null) || exit 0

MARKER_DIR="${TMPDIR:-/tmp}/claude-kg-hooks-$(id -u)"
rm -f "$MARKER_DIR/kg-plan-reviewed-${KEY}" 2>/dev/null
exit 0
