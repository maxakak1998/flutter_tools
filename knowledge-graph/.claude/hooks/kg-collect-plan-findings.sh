#!/bin/bash
# PreToolUse hook for ExitPlanMode
# Blocks plan exit until Claude reviews findings for KG-worthy knowledge.
# Uses a marker so Claude only needs to do this once per plan exit retry cycle.
INPUT=$(cat)
SESSION_ID=$(echo "$INPUT" | jq -r '.session_id // ""')
[ -z "$SESSION_ID" ] && exit 0

MARKER_DIR="${TMPDIR:-/tmp}/claude-kg-hooks-$(id -u)"

# Already reviewed findings for this plan exit retry cycle → ALLOW
[ -f "$MARKER_DIR/kg-plan-reviewed-${SESSION_ID}" ] && exit 0

# No knowledge-graph project for this session → ALLOW (kg-lib.sh rule)
. "$(dirname "$0")/kg-lib.sh" 2>/dev/null || echo "[KG] kg-lib.sh missing: run kg setup-hooks" >&2
[ -z "$(kg_find_dir 2>/dev/null)" ] && exit 0

# kg is not installed on this machine (same PATH as kg-run.sh) → ALLOW with one line: a committed gate never blocks a
# teammate who has no kg.
PATH="$PATH:${KG_RUN_EXTRA_PATH-$HOME/.local/bin:/usr/local/bin:/opt/homebrew/bin}"
command -v kg >/dev/null 2>&1 || { echo "kg not installed: KG gates skipped; install: bash install.sh from the knowledge-graph source" >&2; exit 0; }

# Create marker so retry can pass after review
mkdir -m 700 -p "$MARKER_DIR" 2>/dev/null
touch "$MARKER_DIR/kg-plan-reviewed-${SESSION_ID}"

cat >&2 <<'BLOCKMSG'
BLOCKED: Before exiting plan mode, review plan findings for the Knowledge Graph.

During planning you may have discovered:
  - Business rules or domain constraints (from code, docs, user input)
  - Cross-feature dependencies or relationships
  - Workflow rationale — why a flow must run in this order
  - Edge cases or gotchas the plan must handle

YOU MUST:
  1. QUERY KG — check whether the findings already exist:
       kg query '<topic from the plan>'

  2. REVIEW — list for the user:
       - New domain knowledge discovered during planning
       - Whether it already exists in the KG
       - Recommend: store, skip, or ask the user to confirm

  3. STORE new knowledge (after user confirms):
       knowledge_store with the right category (fact/rule/insight/workflow)

  4. If nothing new, state clearly: "Planning surfaced no new domain knowledge"

After reviewing, retry ExitPlanMode.
BLOCKMSG
exit 2
