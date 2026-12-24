#!/bin/bash
# PostToolUseFailure hook for knowledge-graph tools.
# Classifies failure and injects remediation guidance via additionalContext.
INPUT=$(cat)

TOOL_NAME=$(echo "$INPUT" | jq -r '.tool_name // ""')
# A failed Bash command is none of this hook's business (an old settings file may still register it): print nothing.
[ "$TOOL_NAME" = "Bash" ] && exit 0

ERROR=$(echo "$INPUT" | jq -r '.error // ""')

# A rule refusal of the server already says what to do, and "BLOCKED" holds the word "lock": print nothing.
echo "$ERROR" | grep -q '"message": *"BLOCKED: ' && exit 0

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
