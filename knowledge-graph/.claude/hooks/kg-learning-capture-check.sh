#!/bin/bash
# Stop hook — context-aware reminder about KG usage.
# Checks if code was edited without KG consultation.
# NEVER blocks (always exit 0).
INPUT=$(cat)
SESSION_ID=$(echo "$INPUT" | jq -r '.session_id')

# Prevent a loop: Claude Code sets stop_hook_active when a Stop hook already continued this turn.
STOP_ACTIVE=$(echo "$INPUT" | jq -r '.stop_hook_active // false' 2>/dev/null)
[ "$STOP_ACTIVE" = "true" ] && exit 0

# Markers are keyed by actor (kg_marker_key); a Stop has no agent_id, so this reads the lead's own files only.
. "$(dirname "$0")/kg-lib.sh" 2>/dev/null || echo "[KG] kg-lib.sh missing: run kg setup-hooks" >&2
KEY=$(kg_marker_key "$INPUT" 2>/dev/null) || exit 0
MARKER_DIR="${TMPDIR:-/tmp}/claude-kg-hooks-$(id -u)"
TOOL_MARKER="$MARKER_DIR/kg-tool-used-${KEY}"
EDITS_FILE="$MARKER_DIR/kg-code-edits-${KEY}"

# Locate the .knowledge-graph dir (needed for activity log + research signal; kg-lib.sh rule).
KG_ROOT=$(kg_find_dir 2>/dev/null)
KG_DIR=""
[ -n "$KG_ROOT" ] && KG_DIR="$KG_ROOT/.knowledge-graph"

# Edit signal (may be zero for a pure research/investigation session).
EDIT_COUNT=0
AREA_LIST=""
if [ -f "$EDITS_FILE" ]; then
  EDIT_COUNT=$(wc -l < "$EDITS_FILE" | tr -d ' ')
  AREA_LIST=$(sort -u "$EDITS_FILE" | head -5 | tr '\n' ', ' | sed 's/,$//')
fi

# Research signal: how many tool calls this session logged (Read/Grep/Bash/query/
# etc.). A high-activity, zero-edit turn is exactly an investigation session whose
# findings deserve capture — the previous edit-only gate silently missed these.
RESEARCH_ACTIVITY=0
if [ -n "$KG_DIR" ] && [ -f "$KG_DIR/activity.log" ]; then
  RESEARCH_ACTIVITY=$(tail -c 200000 "$KG_DIR/activity.log" 2>/dev/null | grep -c "\"session\":\"${SESSION_ID}\"" 2>/dev/null || true)
fi

KG_USED="false"
[ -f "$TOOL_MARKER" ] && KG_USED="true"

# Nothing happened at all this turn — no edits, no tracked activity. Stay silent.
if [ "$EDIT_COUNT" -eq 0 ] && [ "$RESEARCH_ACTIVITY" -eq 0 ]; then
  exit 0
fi

# Log a turn summary to activity.log (always). Event is `turn_stop`: the Stop hook
# fires after EVERY assistant turn, not once per session (logs before 2026-10-27
# carry the same per-turn line under the misleading name `session_stop`; nothing
# reads either name). Rotation is done by kg-activity-tracker.sh, the main writer.
if [ -n "$KG_DIR" ]; then
  TIMESTAMP=$(date -u +"%Y-%m-%dT%H:%M:%SZ")
  jq -n -c \
    --arg ts "$TIMESTAMP" --arg sid "$SESSION_ID" \
    --arg edits "${EDIT_COUNT:-0}" --argjson kg_used "$KG_USED" \
    --arg areas "${AREA_LIST:-}" \
    '{ts:$ts,session:$sid,event:"turn_stop",edits:($edits|tonumber),kg_consulted:$kg_used,areas:$areas}' \
    >> "$KG_DIR/activity.log"
fi

# Session-state nudge (independent of KG-knowledge usage): if meaningful work
# happened this turn, suggest capturing working memory so the next session can
# resume. SUGGESTION only — the AI decides. Two triggers so we never miss a
# capture-worthy turn: (a) code work (>=3 files edited), OR (b) a research/
# investigation turn (zero edits but heavy tool activity — the finding-rich case
# the user most wants tracked). Suppressed once state was already captured.
STATE_USED="false"
[ -f "$MARKER_DIR/kg-state-used-${KEY}" ] && STATE_USED="true"
if [ "$STATE_USED" = "false" ]; then
  if [ "${EDIT_COUNT:-0}" -ge 3 ]; then
    echo "" >&2
    echo "[Session-State] Wrapping up after editing ${EDIT_COUNT} file(s) in: ${AREA_LIST}." >&2
    echo "  If this work is worth resuming later, consider (your call — skip if trivial):" >&2
    echo "    state_set_context {focus, next_step} — the hand-over note a future session resumes from" >&2
    echo "    state_task_upsert — mark finished tasks done / note what's left" >&2
  elif [ "${EDIT_COUNT:-0}" -eq 0 ] && [ "${RESEARCH_ACTIVITY:-0}" -ge 12 ]; then
    echo "" >&2
    echo "[Session-State] That was a research-heavy turn (${RESEARCH_ACTIVITY} tool calls, no edits)." >&2
    echo "  If you uncovered findings worth keeping, consider (your call):" >&2
    echo "    state_set_context {focus, next_step} — what you learned + the next step, so it isn't lost" >&2
    echo "    decision_record {..., work} — a design decision the investigation settled (work: ["<bead ref>"] or ["none"])" >&2
    echo "    knowledge_store / life_store — a durable business rule or reusable gotcha you found" >&2
  fi
fi

# KG was used — no knowledge nudge needed
if [ "$KG_USED" = "true" ]; then
  exit 0
fi

# Nothing was edited: the "Edited N file(s)" nudge has nothing to say (the research nudge above covers this case)
[ "${EDIT_COUNT:-0}" -eq 0 ] && exit 0

# Files edited but KG not consulted — give specific nudge
echo "" >&2
echo "[KG Nudge] Edited ${EDIT_COUNT} file(s) in: ${AREA_LIST} — without consulting the knowledge graph." >&2
echo "" >&2
echo "SESSION START (missed):" >&2
echo "  knowledge_list + knowledge_query('<topic>') — check existing domain knowledge" >&2
echo "" >&2
echo "SESSION END (still possible):" >&2
echo "  life_store — store coding gotchas/patterns discovered during this session" >&2
echo "  knowledge_store — store business rules confirmed by user" >&2
echo "  state_set_context {focus, next_step} — where you are, for the next session" >&2

exit 0
