#!/bin/bash
# PostToolUseFailure hook for knowledge-graph tools.
# Classifies failure and injects remediation guidance via additionalContext.
INPUT=$(cat)

. "$(dirname "$0")/kg-lib.sh" 2>/dev/null
# Circuit breaker: mark KG consultation as failed for query/list tools (per actor: kg_marker_key)
TOOL_NAME=$(echo "$INPUT" | jq -r '.tool_name // ""')
case "$TOOL_NAME" in
  *knowledge_query|*knowledge_list)
    KEY=$(kg_marker_key "$INPUT" 2>/dev/null)
    if [ -n "$KEY" ]; then
      MARKER_DIR="${TMPDIR:-/tmp}/claude-kg-hooks-$(id -u)"
      mkdir -m 700 -p "$MARKER_DIR" 2>/dev/null
      touch "$MARKER_DIR/kg-consult-failed-${KEY}"
    fi
    ;;
  Bash)
    # A failed CLI kg query/list opens the same breaker (the Bash consult marker needs a success,
    # so without this an MCP outage plus a failing CLI would block every edit). Any other failed
    # Bash command is none of this hook's business: exit silently, no remediation text.
    CMD=$(echo "$INPUT" | jq -r '.tool_input.command // ""' 2>/dev/null)
    case "$CMD" in
      *kg\ list*|*kg\ query*|*knowledge-graph\ list*|*knowledge-graph\ query*)
        KEY=$(kg_marker_key "$INPUT" 2>/dev/null)
        if [ -n "$KEY" ]; then
          MARKER_DIR="${TMPDIR:-/tmp}/claude-kg-hooks-$(id -u)"
          mkdir -m 700 -p "$MARKER_DIR" 2>/dev/null
          touch "$MARKER_DIR/kg-consult-failed-${KEY}"
        fi
        ;;
    esac
    exit 0
    ;;
esac

ERROR=$(echo "$INPUT" | jq -r '.error // ""')

# Classify likely root cause
if echo "$ERROR" | grep -qi 'ECONNREFUSED\|fetch failed\|daemon.*not.*running\|connection refused'; then
  HINT="KG daemon is not running. Try: kg doctor, then kg serve"
elif echo "$ERROR" | grep -qi 'no.*\.knowledge-graph\|project.*not.*found\|not.*initialized'; then
  HINT="No .knowledge-graph/ found in this project. Run: kg init"
elif echo "$ERROR" | grep -qi 'ollama\|embedding\|bge-m3\|model.*not.*found'; then
  HINT="Ollama may be unavailable. Check: ollama serve, then ollama pull bge-m3"
elif echo "$ERROR" | grep -qi 'lock\|locked\|busy\|database'; then
  HINT="Database may be locked by another process. Try: kg stop, then kg serve"
elif echo "$ERROR" | grep -qi 'cannot delete.*without.*reason\|lifecycle.*guard\|policy.*reject'; then
  HINT="Delete blocked by lifecycle guard. Add a 'reason' field explaining why this validated/promoted/canonical chunk should be removed."
else
  HINT="KG tool failed unexpectedly. Run: kg doctor. If you were applying a stored learning that did not work, consider life_feedback(outcome='failure') so its score drops."
fi

# Truncate error for context (max 200 chars)
SHORT_ERROR=$(echo "$ERROR" | head -c 200)

jq -n --arg hint "$HINT" --arg err "$SHORT_ERROR" '{
  hookSpecificOutput: {
    hookEventName: "PostToolUseFailure",
    additionalContext: ("[KG Recovery] " + $hint + " | Error: " + $err)
  }
}'

exit 0
