#!/bin/bash
# PreToolUse hook for Edit and Write
# Blocks edits until KG is consulted for this edit cycle (via MCP tools or CLI).
# Circuit breaker: allows edits if KG consultation was attempted but failed.
INPUT=$(cat)
SESSION_ID=$(echo "$INPUT" | jq -r '.session_id // ""')
[ -z "$SESSION_ID" ] && exit 0

MARKER_DIR="${TMPDIR:-/tmp}/claude-kg-hooks-$(id -u)"

# 1. Already consulted → ALLOW
[ -f "$MARKER_DIR/kg-consulted-${SESSION_ID}" ] && exit 0

# 2. Consultation failed (circuit breaker) → ALLOW with warning
if [ -f "$MARKER_DIR/kg-consult-failed-${SESSION_ID}" ]; then
  echo "[KG] Warning: KG consultation failed earlier. Proceeding without KG context." >&2
  exit 0
fi

# 3. No knowledge-graph project for this session → ALLOW (KG not configured; kg-lib.sh rule)
. "$(dirname "$0")/kg-lib.sh" 2>/dev/null || echo "[KG] kg-lib.sh missing: run kg setup-hooks" >&2
[ -z "$(kg_find_dir 2>/dev/null)" ] && exit 0

# kg is not installed on this machine (same PATH as kg-run.sh) → ALLOW with one line: a committed gate never blocks a
# teammate who has no kg.
PATH="$PATH:${KG_RUN_EXTRA_PATH-$HOME/.local/bin:/usr/local/bin:/opt/homebrew/bin}"
command -v kg >/dev/null 2>&1 || { echo "kg not installed: KG gates skipped; install: bash install.sh from the knowledge-graph source" >&2; exit 0; }

# 4. Check file path — exempt known noise patterns
FILE_PATH=$(echo "$INPUT" | jq -r '.tool_input.file_path // ""')
case "$FILE_PATH" in
  # KG internal data
  */.knowledge-graph/*) exit 0 ;;
  # Build output directories
  */dist/*|*/build/*|*/out/*|*/target/*|*/node_modules/*) exit 0 ;;
  */.dart_tool/*|*/.next/*|*/.nuxt/*|*/.turbo/*|*/coverage/*) exit 0 ;;
  # Runtime artifacts
  *.log|*.lock|*.pid|*.port) exit 0 ;;
  # Generated code
  *.g.dart|*.freezed.dart) exit 0 ;;
  *.gen.*|*.generated.*|*.pb.*) exit 0 ;;
esac

# 5. BLOCK — not consulted, not failed, not exempt
cat >&2 <<'BLOCKMSG'
BLOCKED: Knowledge Graph not consulted before editing.

Before editing, you MUST:

  1. CONSULT KG — find knowledge related to the file/feature being edited:
       kg query '<related topic>'
       kg list (if you need a domain overview)

  2. EXPLAIN — show the user:
       - What the KG has that is relevant (cite chunk IDs or summarize)
       - Does this edit conflict with KG knowledge?
       - If the KG has nothing relevant, state clearly "KG has no knowledge on this topic"

  If the KG is unavailable: kg doctor -> kg serve

WHY: the KG holds business rules, domain constraints, and gotchas from prior sessions.
Explaining shows the user you cross-checked before changing code.
BLOCKMSG
exit 2
