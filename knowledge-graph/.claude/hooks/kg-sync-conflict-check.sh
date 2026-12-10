#!/bin/bash
# UserPromptSubmit hook — checks for unresolved sync conflicts.
# Fast filesystem-only check (no daemon calls). Silent exit if no conflicts.
# Must run BEFORE kg context so conflicts are shown first.

# 1. Find the project's .knowledge-graph/sync/ (kg-lib.sh: the same rule as the CLI and the MCP server)
. "$(dirname "$0")/kg-lib.sh" 2>/dev/null || echo "[KG] kg-lib.sh missing: run kg setup-hooks" >&2
KG_ROOT=$(kg_find_dir 2>/dev/null)
SYNC_DIR=""
[ -n "$KG_ROOT" ] && [ -d "$KG_ROOT/.knowledge-graph/sync" ] && SYNC_DIR="$KG_ROOT/.knowledge-graph/sync"

# No sync directory — nothing to check
[ -z "$SYNC_DIR" ] && exit 0

CONTEXT_PARTS=""

# 2. Check for git merge conflict markers in sync files
GIT_CONFLICTS=""
if [ -d "$SYNC_DIR/chunks" ] || [ -d "$SYNC_DIR/edges" ]; then
  GIT_CONFLICTS=$(grep -rl '<<<<<<<' "$SYNC_DIR/chunks/" "$SYNC_DIR/edges/" 2>/dev/null || true)
fi

if [ -n "$GIT_CONFLICTS" ]; then
  FILE_LIST=$(echo "$GIT_CONFLICTS" | head -10 | while IFS= read -r f; do
    echo "  - $(basename "$f")"
  done)
  FILE_COUNT=$(echo "$GIT_CONFLICTS" | wc -l | tr -d ' ')
  CONTEXT_PARTS="GIT MERGE CONFLICTS in knowledge-graph sync files ($FILE_COUNT file(s)):\n$FILE_LIST\n\nThese files have unresolved git merge conflict markers (<<<<<<< / ======= / >>>>>>>).\nRead each conflicting file, show the user both versions, and ask which to keep.\nAfter resolving, the user should stage and commit the fixed files.\n"
fi

# 3. Check for sync conflicts (.conflicts.json): both sides changed a chunk, or its file is gone
CONFLICTS_FILE="$SYNC_DIR/.conflicts.json"
LIFECYCLE_CONTEXT=""
if [ -f "$CONFLICTS_FILE" ]; then
  # Quick check: file must be non-empty and contain at least one object
  FILE_SIZE=$(wc -c < "$CONFLICTS_FILE" | tr -d ' ')
  if [ "$FILE_SIZE" -gt 5 ]; then
    # Parse conflicts using jq (available per prereqs)
    CONFLICT_COUNT=$(jq 'length' "$CONFLICTS_FILE" 2>/dev/null || echo "0")
    if [ "$CONFLICT_COUNT" -gt 0 ]; then
      CONFLICT_DETAILS=$(jq -r '.[] | "  - \(.sync_id[:8]) (\(.kind // "edit")\(if ((.fields // []) | length) > 0 then ": " + ((.fields // []) | join(", ")) else "" end)) \(.summary)\n    local updated: \((.local_updated // "")[:10])  remote updated: \(if (.remote_updated // "") == "" then "-" else (.remote_updated[:10]) end)\n    Resolve: kg sync resolve \(.sync_id[:8]) keep-local  OR  kg sync resolve \(.sync_id[:8]) accept-remote"' "$CONFLICTS_FILE" 2>/dev/null)
      LIFECYCLE_CONTEXT="KG SYNC CONFLICTS ($CONFLICT_COUNT chunk(s) held back from sync import):\n$CONFLICT_DETAILS\n\nedit: this machine and the pulled file both changed the chunk since the last sync (the fields listed differ).\ndelete: the chunk's file is gone but the chunk changed here since the last sync.\nThe user must choose which version to keep for each one. Run the kg sync resolve commands shown above.\n"
    fi
  fi
fi

# 3b. What sync could not do (.status.json, team readiness 6): reported, never blocking.
#     git_conflict is not repeated here: step 2 already shows every file with markers.
STATUS_FILE="$SYNC_DIR/.status.json"
STATUS_CONTEXT=""
if [ -f "$STATUS_FILE" ]; then
  STATUS_CONTEXT=$(jq -r '
    def sid: (.sync_id // "")[:8];
    [
      (if ((.export_failed // []) | length) > 0 then
        "KG sync problem: \(.export_failed | length) chunk(s) not exported to the sync folder; the database keeps them and the next KG write retries.\n"
        + ([.export_failed[] | "  - \(sid) \(.error // "") (\(.attempts // 0) attempt(s))"] | join("\n"))
        + "\n  Fix the cause (disk space, permissions of .knowledge-graph/sync/chunks). Details: kg sync status"
       else empty end),
      (if ((.import_deferred // []) | length) > 0 then
        "KG sync problem: \(.import_deferred | length) pulled chunk(s) not imported yet: embedding failed (is Ollama running? ollama serve). Retried at the next KG call, at most every 30 s.\n"
        + ([.import_deferred[] | "  - \(sid) (\(.reason // ""))"] | join("\n"))
       else empty end),
      (if (.export_refused // null) then "KG sync problem: export refused: \(.export_refused)" else empty end),
      (if (.import_failed // null) then "KG sync problem: import failed: \(.import_failed). Details: kg sync status" else empty end)
    ] | join("\n")' "$STATUS_FILE" 2>/dev/null)
  [ -n "$STATUS_CONTEXT" ] && STATUS_CONTEXT="${STATUS_CONTEXT}\nTell the user about this KG sync problem; it does not block other work."
fi

# 4. Combine context
FULL_CONTEXT=""
if [ -n "$CONTEXT_PARTS" ] && [ -n "$LIFECYCLE_CONTEXT" ]; then
  FULL_CONTEXT="SYNC CONFLICTS DETECTED — RESOLVE BEFORE PROCEEDING\n\n${CONTEXT_PARTS}\n${LIFECYCLE_CONTEXT}\nHelp the user resolve ALL sync conflicts before doing any other work."
elif [ -n "$CONTEXT_PARTS" ]; then
  FULL_CONTEXT="SYNC CONFLICTS DETECTED — RESOLVE BEFORE PROCEEDING\n\n${CONTEXT_PARTS}\nHelp the user resolve these git merge conflicts before doing any other work."
elif [ -n "$LIFECYCLE_CONTEXT" ]; then
  FULL_CONTEXT="SYNC CONFLICTS DETECTED — RESOLVE BEFORE PROCEEDING\n\n${LIFECYCLE_CONTEXT}\nHelp the user resolve these sync conflicts before doing any other work."
fi
if [ -n "$STATUS_CONTEXT" ]; then
  if [ -n "$FULL_CONTEXT" ]; then FULL_CONTEXT="${FULL_CONTEXT}\n\n${STATUS_CONTEXT}"; else FULL_CONTEXT="$STATUS_CONTEXT"; fi
fi
# Nothing to report — exit silently
[ -z "$FULL_CONTEXT" ] && exit 0

# 5. Output hook-specific JSON
printf '%s' "$FULL_CONTEXT" | jq -Rs '{
  hookSpecificOutput: {
    hookEventName: "UserPromptSubmit",
    additionalContext: .
  }
}'

exit 0
