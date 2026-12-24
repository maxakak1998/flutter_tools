#!/bin/bash
# PostToolUse + PostToolUseFailure hook for ALL tools.
# Appends lightweight JSONL to .knowledge-graph/activity.log for session analytics.
# Non-blocking, append-only. Designed for retrospective analysis.
INPUT=$(cat)

# Find the project's .knowledge-graph/ (kg-lib.sh: the same rule as the CLI and the MCP server)
. "$(dirname "$0")/kg-lib.sh" 2>/dev/null || echo "[KG] kg-lib.sh missing: run kg setup-hooks" >&2
KG_ROOT=$(kg_find_dir 2>/dev/null)
KG_DIR=""
[ -n "$KG_ROOT" ] && KG_DIR="$KG_ROOT/.knowledge-graph"
[ -z "$KG_DIR" ] && exit 0

ACTIVITY_LOG="$KG_DIR/activity.log"

# Size-based rotation (same rule as src/activity-log.ts): above
# KG_ACTIVITY_LOG_MAX_BYTES (default 5 MB) the log moves to activity.log.1,
# replacing the previous one, so at most ~2x the cap stays on disk.
# stat -c is GNU, stat -f is BSD/macOS.
# Rotation runs under a lock holding this process id, with the size checked again
# inside it: two writers that both saw a large log would else rename twice, the
# second time a nearly empty file over the full .1. `ln` creates the lock with its
# content in one step and fails when it exists; then this writer only appends.
# A dead owner's lock is removed by `kg` (rotateIfLarge), not here.
MAX_BYTES="${KG_ACTIVITY_LOG_MAX_BYTES:-5242880}"
log_too_large() {
  [ -f "$ACTIVITY_LOG" ] || return 1
  SIZE=$(stat -c%s "$ACTIVITY_LOG" 2>/dev/null || stat -f%z "$ACTIVITY_LOG" 2>/dev/null || echo 0)
  [ "$SIZE" -gt "$MAX_BYTES" ] 2>/dev/null
}
if log_too_large; then
  LOCK="$ACTIVITY_LOG.lock"
  if echo "$$" > "$LOCK.$$" 2>/dev/null && ln "$LOCK.$$" "$LOCK" 2>/dev/null; then
    log_too_large && mv -f "$ACTIVITY_LOG" "$ACTIVITY_LOG.1" 2>/dev/null
    rm -f "$LOCK"
  fi
  rm -f "$LOCK.$$"
fi

TS=$(date -u +"%Y-%m-%dT%H:%M:%SZ")
SID=$(echo "$INPUT" | jq -r '.session_id // ""')
TOOL=$(echo "$INPUT" | jq -r '.tool_name // ""')

# --- Failure event ---
ERROR=$(echo "$INPUT" | jq -r '.error // empty')
if [ -n "$ERROR" ]; then
  SHORT_ERR=$(echo "$ERROR" | head -c 200 | tr '\n\t' '  ')
  jq -n -c --arg ts "$TS" --arg sid "$SID" --arg tool "$TOOL" --arg err "$SHORT_ERR" \
    '{ts:$ts,session:$sid,event:"tool_error",tool:$tool,error:$err}' >> "$ACTIVITY_LOG"
  exit 0
fi

# --- Success event — extract metadata by tool type ---
case "$TOOL" in
  Read|Edit|Write)
    FILE=$(echo "$INPUT" | jq -r '.tool_input.file_path // ""')
    AREA=""
    if [[ "$FILE" =~ lib/features/([^/]+)/ ]]; then AREA="${BASH_REMATCH[1]}"
    elif [[ "$FILE" =~ lib/core/([^/]+)/ ]]; then AREA="core/${BASH_REMATCH[1]}"
    elif [[ "$FILE" =~ src/([^/]+)/ ]]; then AREA="src/${BASH_REMATCH[1]}"
    elif [[ "$FILE" =~ test/([^/]+)/ ]]; then AREA="test/${BASH_REMATCH[1]}"
    elif [[ "$FILE" =~ docs/ ]]; then AREA="docs"
    fi
    AGENT=$(echo "$INPUT" | jq -r '.agent_id // ""')
    jq -n -c --arg ts "$TS" --arg sid "$SID" --arg tool "$TOOL" --arg file "$FILE" --arg area "$AREA" --arg agent "$AGENT" \
      '{ts:$ts,session:$sid,event:"tool",tool:$tool,file:$file,area:$area} + (if $agent == "" then {} else {agent:$agent} end)' >> "$ACTIVITY_LOG"
    ;;

  Bash)
    CMD=$(echo "$INPUT" | jq -r '.tool_input.command // ""' | head -c 120 | tr '\n\t' '  ')
    jq -n -c --arg ts "$TS" --arg sid "$SID" --arg tool "$TOOL" --arg cmd "$CMD" \
      '{ts:$ts,session:$sid,event:"tool",tool:$tool,command:$cmd}' >> "$ACTIVITY_LOG"
    ;;

  Grep)
    PAT=$(echo "$INPUT" | jq -r '.tool_input.pattern // ""' | head -c 60)
    P=$(echo "$INPUT" | jq -r '.tool_input.path // ""')
    jq -n -c --arg ts "$TS" --arg sid "$SID" --arg tool "$TOOL" --arg pattern "$PAT" --arg path "$P" \
      '{ts:$ts,session:$sid,event:"tool",tool:$tool,pattern:$pattern,path:$path}' >> "$ACTIVITY_LOG"
    ;;

  Glob)
    PAT=$(echo "$INPUT" | jq -r '.tool_input.pattern // ""')
    P=$(echo "$INPUT" | jq -r '.tool_input.path // ""')
    jq -n -c --arg ts "$TS" --arg sid "$SID" --arg tool "$TOOL" --arg pattern "$PAT" --arg path "$P" \
      '{ts:$ts,session:$sid,event:"tool",tool:$tool,pattern:$pattern,path:$path}' >> "$ACTIVITY_LOG"
    ;;

  Agent)
    SUB=$(echo "$INPUT" | jq -r '.tool_input.subagent_type // "general-purpose"')
    DESC=$(echo "$INPUT" | jq -r '.tool_input.description // ""' | head -c 100)
    jq -n -c --arg ts "$TS" --arg sid "$SID" --arg tool "$TOOL" --arg subagent "$SUB" --arg desc "$DESC" \
      '{ts:$ts,session:$sid,event:"tool",tool:$tool,subagent:$subagent,description:$desc}' >> "$ACTIVITY_LOG"
    ;;

  *knowledge_store|*life_store)
    DOM=$(echo "$INPUT" | jq -r '.tool_input.metadata.domain // ""')
    CAT=$(echo "$INPUT" | jq -r '.tool_input.metadata.category // ""')
    SRC=$(echo "$INPUT" | jq -r '.tool_input.metadata.source // ""')
    SUM=$(echo "$INPUT" | jq -r '.tool_input.metadata.summary // ""' | head -c 100 | tr '\n\t' '  ')
    CID=$(echo "$INPUT" | jq -r '.tool_response.id // .tool_response.duplicate_of // ""')
    IS_DEDUP=$(echo "$INPUT" | jq -r '.tool_response.duplicate_of // empty')
    EVT="tool"
    [ -n "$IS_DEDUP" ] && EVT="dedup"
    jq -n -c --arg ts "$TS" --arg sid "$SID" --arg tool "$TOOL" --arg evt "$EVT" \
      --arg id "$CID" --arg domain "$DOM" --arg category "$CAT" --arg source "$SRC" --arg summary "$SUM" \
      '{ts:$ts,session:$sid,event:$evt,tool:$tool,id:$id,domain:$domain,category:$category,source:$source,summary:$summary}' >> "$ACTIVITY_LOG"
    ;;

  *knowledge_query)
    Q=$(echo "$INPUT" | jq -r '.tool_input.query // ""' | head -c 100)
    HITS=$(echo "$INPUT" | jq -r '.tool_response.results // [] | length')
    jq -n -c --arg ts "$TS" --arg sid "$SID" --arg tool "$TOOL" --arg query "$Q" --arg hits "$HITS" \
      '{ts:$ts,session:$sid,event:"tool",tool:$tool,query:$query,hits:($hits|tonumber)}' >> "$ACTIVITY_LOG"
    ;;

  *knowledge_validate|*life_feedback)
    CID=$(echo "$INPUT" | jq -r '.tool_input.id // ""')
    ACT=$(echo "$INPUT" | jq -r '.tool_response.action // .tool_input.outcome // ""')
    CONF=$(echo "$INPUT" | jq -r '.tool_response.confidence // .tool_response.score // ""')
    LC=$(echo "$INPUT" | jq -r '.tool_response.lifecycle // ""')
    EV=$(echo "$INPUT" | jq -r '.tool_input.evidence // ""' | head -c 100 | tr '\n\t' '  ')
    jq -n -c --arg ts "$TS" --arg sid "$SID" --arg tool "$TOOL" \
      --arg id "$CID" --arg action "$ACT" --arg confidence "$CONF" --arg lifecycle "$LC" --arg evidence "$EV" \
      '{ts:$ts,session:$sid,event:"tool",tool:$tool,id:$id,action:$action,confidence:$confidence,lifecycle:$lifecycle,evidence:$evidence}' >> "$ACTIVITY_LOG"
    ;;

  *knowledge_promote)
    CID=$(echo "$INPUT" | jq -r '.tool_input.id // ""')
    REASON=$(echo "$INPUT" | jq -r '.tool_input.reason // ""' | head -c 120 | tr '\n\t' '  ')
    PREV_LC=$(echo "$INPUT" | jq -r '.tool_response.previous_lifecycle // ""')
    NEW_LC=$(echo "$INPUT" | jq -r '.tool_response.new_lifecycle // ""')
    CONF=$(echo "$INPUT" | jq -r '.tool_response.confidence // ""')
    jq -n -c --arg ts "$TS" --arg sid "$SID" --arg tool "$TOOL" \
      --arg id "$CID" --arg reason "$REASON" --arg prev "$PREV_LC" --arg new "$NEW_LC" --arg conf "$CONF" \
      '{ts:$ts,session:$sid,event:"tool",tool:$tool,id:$id,reason:$reason,prev_lifecycle:$prev,new_lifecycle:$new,confidence:$conf}' >> "$ACTIVITY_LOG"
    ;;

  *knowledge_evolve)
    CID=$(echo "$INPUT" | jq -r '.tool_response.id // ""')
    DOM=$(echo "$INPUT" | jq -r '.tool_input.new_metadata.domain // ""')
    CAT=$(echo "$INPUT" | jq -r '.tool_input.new_metadata.category // ""')
    jq -n -c --arg ts "$TS" --arg sid "$SID" --arg tool "$TOOL" \
      --arg id "$CID" --arg domain "$DOM" --arg category "$CAT" \
      '{ts:$ts,session:$sid,event:"tool",tool:$tool,id:$id,domain:$domain,category:$category}' >> "$ACTIVITY_LOG"
    ;;

  *knowledge_delete)
    CID=$(echo "$INPUT" | jq -r '.tool_response.id // ""')
    DOM=$(echo "$INPUT" | jq -r '.tool_response.snapshot.domain // ""')
    LC=$(echo "$INPUT" | jq -r '.tool_response.snapshot.lifecycle // ""')
    REASON=$(echo "$INPUT" | jq -r '.tool_input.reason // ""' | head -c 100 | tr '\n\t' '  ')
    jq -n -c --arg ts "$TS" --arg sid "$SID" --arg tool "$TOOL" \
      --arg id "$CID" --arg domain "$DOM" --arg lifecycle "$LC" --arg reason "$REASON" \
      '{ts:$ts,session:$sid,event:"tool",tool:$tool,id:$id,domain:$domain,lifecycle:$lifecycle,reason:$reason}' >> "$ACTIVITY_LOG"
    ;;

  *knowledge_link)
    SRC=$(echo "$INPUT" | jq -r '.tool_input.source_id // ""')
    TGT=$(echo "$INPUT" | jq -r '.tool_input.target_id // ""')
    REL=$(echo "$INPUT" | jq -r '.tool_input.relation // ""')
    jq -n -c --arg ts "$TS" --arg sid "$SID" --arg tool "$TOOL" --arg src "$SRC" --arg tgt "$TGT" --arg rel "$REL" \
      '{ts:$ts,session:$sid,event:"tool",tool:$tool,source_id:$src,target_id:$tgt,relation:$rel}' >> "$ACTIVITY_LOG"
    ;;

  *knowledge_list)
    jq -n -c --arg ts "$TS" --arg sid "$SID" --arg tool "$TOOL" \
      '{ts:$ts,session:$sid,event:"tool",tool:$tool}' >> "$ACTIVITY_LOG"
    ;;

  *life_draft_skill)
    DOM=$(echo "$INPUT" | jq -r '.tool_input.domain // ""')
    SPATH=$(echo "$INPUT" | jq -r '.tool_response.skill_path // ""')
    jq -n -c --arg ts "$TS" --arg sid "$SID" --arg tool "$TOOL" --arg domain "$DOM" --arg path "$SPATH" \
      '{ts:$ts,session:$sid,event:"tool",tool:$tool,domain:$domain,skill_path:$path}' >> "$ACTIVITY_LOG"
    ;;

  *)
    # Generic fallback: just tool name
    jq -n -c --arg ts "$TS" --arg sid "$SID" --arg tool "$TOOL" \
      '{ts:$ts,session:$sid,event:"tool",tool:$tool}' >> "$ACTIVITY_LOG"
    ;;
esac

exit 0
