#!/bin/bash
# Marker cleanup, three events (C1, S4). Markers are keyed by actor: kg-<name>-<session_id>[-<agent_id>].
#   SubagentStop with agent_id: remove that agent's markers (fires twice per agent; deleting twice is harmless).
#   SessionEnd: remove the session's markers and every actor's (kg-*-<sid>-*).
#   SessionStart startup|resume: the same wipe, so a resumed session never inherits stale markers
#   (clear keeps theirs; compact removes only kg-pushed-<sid>*, kg-shell-pushed-<sid>* and kg-modules-seen-<sid>*, the records of what was shown before an edit
#   or after a shell command; a leftover start mark kg-shell-start-<sid>-<id> goes with the SessionEnd glob kg-*-<sid>-*).
# SessionEnd has a 1.5 s timeout: one jq call, direct paths plus one glob.
INPUT=$(cat)
{ read -r EVENT; read -r SID; read -r AID; read -r SRC; } <<EOF
$(printf '%s' "$INPUT" | jq -r '(.hook_event_name // ""), (.session_id // ""), (.agent_id // ""), (.source // "")' 2>/dev/null)
EOF
[ -n "$SID" ] || exit 0

MARKER_DIR="${TMPDIR:-/tmp}/claude-kg-hooks-$(id -u)"

case "$EVENT" in
  SubagentStop)
    [ -n "$AID" ] || exit 0
    for NAME in domains-checked plan-reviewed tool-used code-edits state-used pushed shell-pushed modules-seen; do
      rm -f "$MARKER_DIR/kg-${NAME}-${SID}-${AID}" 2>/dev/null
    done
    exit 0
    ;;
  SessionStart)
    case "$SRC" in
      startup|resume) ;;
      compact)
        # The agent no longer holds the pushed KG text or the module cards: forget what was shown (this session's agents), keep every other mark.
        rm -f "$MARKER_DIR/kg-pushed-${SID}" "$MARKER_DIR"/kg-pushed-"${SID}"-* 2>/dev/null
        rm -f "$MARKER_DIR/kg-shell-pushed-${SID}" "$MARKER_DIR"/kg-shell-pushed-"${SID}"-* 2>/dev/null
        rm -f "$MARKER_DIR/kg-modules-seen-${SID}" "$MARKER_DIR"/kg-modules-seen-"${SID}"-* 2>/dev/null
        exit 0
        ;;
      *) exit 0 ;;
    esac
    ;;
esac

rm -f "$MARKER_DIR/kg-pushed-${SID}" 2>/dev/null
rm -f "$MARKER_DIR/kg-shell-pushed-${SID}" 2>/dev/null
rm -f "$MARKER_DIR/kg-modules-seen-${SID}" 2>/dev/null
rm -f "$MARKER_DIR/kg-domains-checked-${SID}" 2>/dev/null
rm -f "$MARKER_DIR/kg-tool-used-${SID}" 2>/dev/null
rm -f "$MARKER_DIR/kg-code-edits-${SID}" 2>/dev/null
rm -f "$MARKER_DIR/kg-session-reminder-${SID}" 2>/dev/null
rm -f "$MARKER_DIR/kg-plan-reviewed-${SID}" 2>/dev/null
rm -f "$MARKER_DIR/kg-state-used-${SID}" 2>/dev/null
# Every subagent's markers of this session
rm -f "$MARKER_DIR"/kg-*-"${SID}"-* 2>/dev/null

exit 0
