#!/bin/bash
# PreToolUse hook for knowledge_store and knowledge_evolve
# Enforces source/category compatibility to ensure interview protocol.
INPUT=$(cat)
TOOL_NAME=$(echo "$INPUT" | jq -r '.tool_name // ""')

MARKER_DIR="${TMPDIR:-/tmp}/claude-kg-hooks-$(id -u)"
mkdir -m 700 -p "$MARKER_DIR" 2>/dev/null

# For knowledge_evolve: only check category, skip source (not in evolve schema)
if [ "$TOOL_NAME" = "mcp__knowledge-graph__knowledge_evolve" ]; then
  HAS_NEW_META=$(echo "$INPUT" | jq -r '.tool_input.new_metadata // empty')
  if [ -z "$HAS_NEW_META" ]; then
    exit 0
  fi
  CATEGORY=$(echo "$INPUT" | jq -r '.tool_input.new_metadata.category // ""')
  if [ -z "$CATEGORY" ]; then
    exit 0
  fi
  # Block evolving category to insight/question — store as insight first via knowledge_store
  case "$CATEGORY" in
    insight|question)
      echo "BLOCKED: Cannot evolve category to '$CATEGORY'. Store as '$CATEGORY' first via knowledge_store with proper source." >&2
      exit 2
      ;;
    *) exit 0 ;;
  esac
fi

# For knowledge_store: full source/category check
CATEGORY=$(echo "$INPUT" | jq -r '.tool_input.metadata.category // ""')
SOURCE=$(echo "$INPUT" | jq -r '.tool_input.metadata.source // ""')

# insight/question: MUST have source matching allowed prefixes
case "$CATEGORY" in
  insight|question)
    if [ -z "$SOURCE" ]; then
      echo "BLOCKED: Category '$CATEGORY' requires a source field." >&2
      echo "Allowed sources: user-confirmed:*, observed:*, code-review:*, discussion-with-user:*" >&2
      echo "This ensures the interview protocol was followed." >&2
      exit 2
    fi
    case "$SOURCE" in
      user-confirmed:*|observed:*|code-review:*|discussion-with-user:*) exit 0 ;;
      *)
        echo "BLOCKED: Invalid source '$SOURCE' for category '$CATEGORY'." >&2
        echo "Allowed: user-confirmed:*, observed:*, code-review:*, discussion-with-user:*" >&2
        exit 2
        ;;
    esac
    ;;
  fact|rule|workflow)
    # fact/rule/workflow: block if source is observed:* or code-review:* (must be user-confirmed or no source)
    case "$SOURCE" in
      observed:*|code-review:*)
        echo "BLOCKED: Category '$CATEGORY' cannot use source '$SOURCE'." >&2
        echo "Facts/rules/workflows must be user-confirmed (use source 'user-confirmed:*') or have no source (user said it directly)." >&2
        echo "If this was inferred from code, store as 'insight' first, interview the user, then evolve to 'fact'/'rule'." >&2
        exit 2
        ;;
      *) exit 0 ;;
    esac
    ;;
  *) exit 0 ;;
esac
