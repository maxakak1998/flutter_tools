/**
 * The rules a store, new version, promotion or validation must keep, checked by the server so that they also hold where no
 * hook is installed. The same rules and the same words as `kg-tool-guard.sh` (scripts/setup-hooks.sh), which stays in front of
 * it; scripts/server-guards-test.ts compares the two. Called by `dispatchRpc` (daemon.ts) only: the sync import and the web
 * page's own address do not pass through it.
 */

const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const count = (v: unknown): number => (Array.isArray(v) ? v.length : 0);

/** A store after no `knowledge_list` in its session part. Only an explicit false: a caller that does not say is not judged. */
function topics(listed: unknown): string | null {
  if (listed !== false) return null;
  return [
    'BLOCKED: Call knowledge_list first to check existing domains before storing.',
    "This prevents domain fragmentation (e.g., 'di' vs 'dependency-injection').",
    'Run knowledge_list, scan the returned domains, reuse a matching one, then retry.',
  ].join('\n');
}

/** Source and category fit (the interview protocol). */
function storeSource(category: string, source: string): string | null {
  const from = (...prefixes: string[]) => prefixes.some((p) => source.startsWith(p));
  if (category === 'insight' || category === 'question') {
    if (!source) {
      return [
        `BLOCKED: Category '${category}' requires a source field.`,
        'Allowed sources: user-confirmed:*, observed:*, code-review:*, discussion-with-user:*',
        'This ensures the interview protocol was followed.',
      ].join('\n');
    }
    if (from('user-confirmed:', 'observed:', 'code-review:', 'discussion-with-user:')) return null;
    return [
      `BLOCKED: Invalid source '${source}' for category '${category}'.`,
      'Allowed: user-confirmed:*, observed:*, code-review:*, discussion-with-user:*',
    ].join('\n');
  }
  if ((category === 'fact' || category === 'rule' || category === 'workflow') && from('observed:', 'code-review:')) {
    return [
      `BLOCKED: Category '${category}' cannot use source '${source}'.`,
      "Facts/rules/workflows must be user-confirmed (use source 'user-confirmed:*') or have no source (user said it directly).",
      "If this was inferred from code, store as 'insight' first, interview the user, then evolve to 'fact'/'rule'.",
    ].join('\n');
  }
  return null;
}

/** 2+ entities require relations[]. */
function entityRelations(entities: number, relations: number): string | null {
  if (entities < 2 || relations > 0) return null;
  return `BLOCKED: Chunk has ${entities} entities but no relations.

When a chunk mentions 2+ entities, you MUST describe how they interact via metadata.relations[].
This creates typed edges between entity-index chunks in the knowledge graph.

Fix: Add relations[] to metadata. Example:
  "relations": [
    {"from_entity": "EntityA", "to_entity": "EntityB", "relation": "depends_on"}
  ]

Available relations: relates_to, depends_on, contradicts, triggers, requires,
  produces, is_part_of, constrains, precedes, transitions_to, governed_by

If entities are truly independent, split into separate chunks with 1 entity each.`;
}

/** A new version may not turn a note into an insight or a question (the evolve call has no source field). */
function evolveCategory(category: string): string | null {
  if (category !== 'insight' && category !== 'question') return null;
  return `BLOCKED: Cannot evolve category to '${category}'. Store as '${category}' first via knowledge_store with proper source.`;
}

/** A promotion's reason cites all 4 golden evidence sources. */
function goldenEvidence(reason: string): string | null {
  const missing = ['docs', 'code', 'tests', 'task'].filter((k) => !reason.includes(`[${k}:`)).map((k) => ` [${k}:]`).join('');
  if (!missing) return null;
  return [
    `BLOCKED: Golden evidence incomplete. Missing:${missing}`,
    'The reason field must cite ALL 4 sources. Format:',
    '  Golden Evidence: [docs:path] [code:path:line] [tests:path] [task:issue-id]',
  ].join('\n');
}

/** A validation has evidence; only spaces count as none, as `handleValidate` treats them. */
function validateEvidence(evidence: string): string | null {
  if (evidence.trim()) return null;
  return [
    "BLOCKED: knowledge_validate requires 'evidence' field.",
    'Provide evidence citing where you found confirmation/refutation.',
    'Suggested prefixes: user:, docs:, code:, tests:, task:',
    "Example: evidence: 'code:src/engine/retriever.ts:55 — search weights confirmed'",
  ].join('\n');
}

/** The refusal of this call, every broken rule in one text (topics, source, relations), or null when it keeps the rules. */
export function guardRefusal(method: string, params: any): string | null {
  const metadata = params?.metadata;
  const broken: (string | null)[] =
    method === 'knowledge_store'
      ? [
        topics(params?.topics_listed),
        storeSource(text(metadata?.category), text(metadata?.source)),
        entityRelations(count(metadata?.entities), count(metadata?.relations)),
      ]
      : method === 'knowledge_evolve' ? [evolveCategory(text(params?.new_metadata?.category))]
      : method === 'knowledge_promote' ? [goldenEvidence(text(params?.reason))]
      : method === 'knowledge_validate' ? [validateEvidence(text(params?.evidence))]
      : [];
  return broken.filter(Boolean).join('\n') || null;
}
