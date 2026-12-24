#!/bin/bash
# PreToolUse hook for knowledge_store
# Enforces entity-centric decomposition: if 2+ entities, relations[] required.
INPUT=$(cat)
TOOL_NAME=$(echo "$INPUT" | jq -r '.tool_name // ""')

# Only applies to knowledge_store
case "$TOOL_NAME" in
  *knowledge_store) ;;
  *) exit 0 ;;
esac

ENTITY_COUNT=$(echo "$INPUT" | jq '[.tool_input.metadata.entities // [] | length] | .[0]')
RELATION_COUNT=$(echo "$INPUT" | jq '[.tool_input.metadata.relations // [] | length] | .[0]')
CATEGORY=$(echo "$INPUT" | jq -r '.tool_input.metadata.category // ""')

# Rule: 2+ entities requires at least 1 relation
if [ "$ENTITY_COUNT" -ge 2 ] && [ "$RELATION_COUNT" -eq 0 ]; then
  cat >&2 <<BLOCKMSG
BLOCKED: Chunk has $ENTITY_COUNT entities but no relations.

When a chunk mentions 2+ entities, you MUST describe how they interact via metadata.relations[].
This creates typed edges between entity-index chunks in the knowledge graph.

Fix: Add relations[] to metadata. Example:
  "relations": [
    {"from_entity": "EntityA", "to_entity": "EntityB", "relation": "depends_on"}
  ]

Available relations: relates_to, depends_on, contradicts, triggers, requires,
  produces, is_part_of, constrains, precedes, transitions_to, governed_by

If entities are truly independent, split into separate chunks with 1 entity each.
BLOCKMSG
  exit 2
fi

exit 0
