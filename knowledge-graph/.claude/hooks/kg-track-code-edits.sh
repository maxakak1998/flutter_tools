#!/bin/bash
# PostToolUse hook for Edit and Write — tracks file edits per session.
# Skips non-code files (markers, logs, lock files). No blocking, no output.
INPUT=$(cat)

FILE_PATH=$(echo "$INPUT" | jq -r '.tool_input.file_path // ""')
[ -z "$FILE_PATH" ] && exit 0

# Skip files that are clearly not code/config worth tracking
case "$FILE_PATH" in
  */daemon.port|*/daemon.pid|*.log|*.lock) exit 0 ;;
esac

. "$(dirname "$0")/kg-lib.sh" 2>/dev/null
KEY=$(kg_marker_key "$INPUT" 2>/dev/null) || exit 0
MARKER_DIR="${TMPDIR:-/tmp}/claude-kg-hooks-$(id -u)"
mkdir -m 700 -p "$MARKER_DIR" 2>/dev/null

EDITS_FILE="$MARKER_DIR/kg-code-edits-${KEY}"

# Extract area from path
AREA=""
if [[ "$FILE_PATH" =~ lib/features/([^/]+)/ ]]; then
  AREA="${BASH_REMATCH[1]}"
elif [[ "$FILE_PATH" =~ lib/core/([^/]+)/ ]]; then
  AREA="core/${BASH_REMATCH[1]}"
elif [[ "$FILE_PATH" =~ src/([^/]+)/ ]]; then
  AREA="src/${BASH_REMATCH[1]}"
elif [[ "$FILE_PATH" =~ test/([^/]+)/ ]]; then
  AREA="test/${BASH_REMATCH[1]}"
elif [[ "$FILE_PATH" =~ docs/ ]]; then
  AREA="docs"
else
  # Use filename for top-level files
  AREA=$(basename "$FILE_PATH")
fi

echo "$AREA" >> "$EDITS_FILE"

exit 0
