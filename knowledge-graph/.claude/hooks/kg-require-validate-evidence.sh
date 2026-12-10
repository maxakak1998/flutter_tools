#!/bin/bash
# PreToolUse hook for knowledge_validate
# Requires non-empty evidence when confirming or refuting.
INPUT=$(cat)

MARKER_DIR="${TMPDIR:-/tmp}/claude-kg-hooks-$(id -u)"
mkdir -m 700 -p "$MARKER_DIR" 2>/dev/null

EVIDENCE=$(echo "$INPUT" | jq -r '.tool_input.evidence // ""')
ACTION=$(echo "$INPUT" | jq -r '.tool_input.action // ""')

if [ -z "$EVIDENCE" ]; then
  echo "BLOCKED: knowledge_validate requires 'evidence' field." >&2
  echo "Provide evidence citing where you found confirmation/refutation." >&2
  echo "Suggested prefixes: user:, docs:, code:, tests:, task:" >&2
  echo "Example: evidence: 'code:src/engine/retriever.ts:55 — search weights confirmed'" >&2
  exit 2
fi

exit 0
