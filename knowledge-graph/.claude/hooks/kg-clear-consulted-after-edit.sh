#!/bin/bash
# PostToolUse hook for Edit and Write
# Clears KG consultation marker after each edit → enforces per-edit consultation.
# Exempt files (same patterns as kg-require-consult-before-edit.sh) don't clear the marker.
INPUT=$(cat)
. "$(dirname "$0")/kg-lib.sh" 2>/dev/null
KEY=$(kg_marker_key "$INPUT" 2>/dev/null) || exit 0

MARKER_DIR="${TMPDIR:-/tmp}/claude-kg-hooks-$(id -u)"

# Exempt file patterns — don't clear marker for generated/build/KG files
FILE_PATH=$(echo "$INPUT" | jq -r '.tool_input.file_path // ""')
case "$FILE_PATH" in
  */.knowledge-graph/*) exit 0 ;;
  */dist/*|*/build/*|*/out/*|*/target/*|*/node_modules/*) exit 0 ;;
  */.dart_tool/*|*/.next/*|*/.nuxt/*|*/.turbo/*|*/coverage/*) exit 0 ;;
  *.log|*.lock|*.pid|*.port) exit 0 ;;
  *.g.dart|*.freezed.dart) exit 0 ;;
  *.gen.*|*.generated.*|*.pb.*) exit 0 ;;
esac

# Clear marker — next production-file edit will require fresh KG query
rm -f "$MARKER_DIR/kg-consulted-${KEY}" 2>/dev/null
exit 0
