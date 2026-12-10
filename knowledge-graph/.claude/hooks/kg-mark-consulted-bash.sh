#!/bin/bash
# PostToolUse hook for Bash — sets the kg-consulted marker only after a kg list / kg query that
# SUCCEEDED (workflow-tools spec 7, WT-10). PostToolUse fires only for a command that exited 0
# (a failure fires PostToolUseFailure, whose tool_response is the error text), but a pipeline
# can hide a failed kg, so the CLI's own success line must also be on stdout.
INPUT=$(cat)
COMMAND=$(echo "$INPUT" | jq -r '.tool_input.command // ""' 2>/dev/null)
case "$COMMAND" in
  *kg\ list*|*kg\ query*|*knowledge-graph\ list*|*knowledge-graph\ query*) ;;
  *) exit 0 ;;
esac

# The stdout field name is unverified against a live Claude Code: when tool_response is absent or
# an object without a stdout field, fall back to the old behaviour (command text alone) so a wrong
# guess can never lock a session out of edits. A string tool_response is an error text: no marker.
KIND=$(echo "$INPUT" | jq -r '(.tool_response|type) as $t | if $t == "object" then (if (.tool_response|has("stdout")) then "out" else "nofield" end) elif $t == "null" then "nofield" else "other" end' 2>/dev/null)
case "$KIND" in
  out)
    OUT=$(echo "$INPUT" | jq -r '.tool_response.stdout // ""' 2>/dev/null)
    case "$OUT" in
      *'Results for "'*|*'No results for "'*|*'No chunks found.'*|*'chunk(s)'*) ;;
      *) exit 0 ;;
    esac
    ;;
  nofield) ;;
  *) exit 0 ;;
esac

SESSION_ID=$(echo "$INPUT" | jq -r '.session_id // ""' 2>/dev/null)
[ -z "$SESSION_ID" ] && exit 0
MARKER_DIR="${TMPDIR:-/tmp}/claude-kg-hooks-$(id -u)"
mkdir -m 700 -p "$MARKER_DIR" 2>/dev/null
touch "$MARKER_DIR/kg-consulted-${SESSION_ID}"
exit 0
