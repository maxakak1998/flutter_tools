import { IStorage } from '../storage/interface.js';
import { LinkResult, RELATION_TABLE_MAP, isArchived, log, type StoredChunk } from '../types.js';

const REPLACEABLE = new Set(['decision', 'rule', 'fact']);

/** Why this note can take no part in a replacement; undefined when it can. */
function notReplaceable(c: StoredChunk): string | undefined {
  if (c.issue_ref) return 'is a bead';
  if (isArchived(c)) return 'is an archive of an edited note';
  if (c.layer === 'operational') return 'is a coding lesson';
  if (c.layer === 'entity-index') return 'is an entity entry';
  if (!REPLACEABLE.has(c.category)) return `is of category ${c.category}`;
  return undefined;
}

/**
 * The replacement of `target` by `source`, made after the store. A link typed the wrong way round would hide the
 * new note, so each way it can be wrong is refused before the write, in this order.
 */
async function supersede(storage: IStorage, sourceId: string, targetId: string, reason: string | undefined): Promise<void> {
  const why = reason?.trim();
  if (!why) throw new Error('Cannot link: supersedes needs a reason. Pass reason: what changed.');
  if (sourceId === targetId) throw new Error('Cannot link: source and target are the same note. Pass the newer note as source and the older one as target.');

  const pair: StoredChunk[] = [];
  for (const id of [sourceId, targetId]) {
    const c = await storage.getChunk(id);
    if (!c) throw new Error(`Cannot link: no note has id ${id}. Pass ids from knowledge_query.`);
    pair.push(c);
  }
  const [source, target] = pair;
  for (const c of pair) {
    const cause = notReplaceable(c);
    if (cause) throw new Error(`Cannot link: ${c.id} ${cause}; only a decision, rule or fact replaces or is replaced. Link two such notes.`);
  }

  const replaced = new Set((await storage.getSupersessionEdges([sourceId, targetId])).map(e => e.older));
  if (replaced.has(targetId)) throw new Error(`Cannot link: the older note ${targetId} is already replaced. Query for the note that replaced it and replace that one.`);
  if (replaced.has(sourceId)) throw new Error(`Cannot link: the newer note ${sourceId} is already replaced. Query for the note that replaced it and use that one.`);
  if (source.lifecycle === 'refuted') throw new Error(`Cannot link: the newer note ${sourceId} is refuted. Store the correct note and link from it.`);
  if (Date.parse(source.created_at) < Date.parse(target.created_at)) {
    throw new Error(`Cannot link: ${sourceId} was stored before ${targetId}; the link must go from the newer note to the older one. Swap source_id and target_id, or store a new note.`);
  }

  await storage.createRelation(sourceId, targetId, 'SUPERSEDES', { reason: why });
}

export async function handleLink(
  storage: IStorage,
  sourceId: string,
  targetId: string,
  relation: string,
  reason?: string,
): Promise<LinkResult> {
  const relTable = RELATION_TABLE_MAP[relation];
  if (!relTable) {
    throw new Error(
      `Invalid relation type: ${relation}. Must be one of: ${Object.keys(RELATION_TABLE_MAP).join(', ')}`
    );
  }

  if (relTable === 'SUPERSEDES') {
    await supersede(storage, sourceId, targetId, reason);
  } else {
    // Those edges have no reason column: a reason would be lost without a word.
    if (reason !== undefined) throw new Error(`Cannot link: ${relation} takes no reason. Leave reason out; only supersedes keeps one.`);

    // Verify both chunks exist
    const source = await storage.getChunk(sourceId);
    if (!source) throw new Error(`Source chunk not found: ${sourceId}`);

    const target = await storage.getChunk(targetId);
    if (!target) throw new Error(`Target chunk not found: ${targetId}`);

    // Cross-layer guard: prevent operational ↔ non-operational links
    // Entity-index chunks CAN link to any non-operational layer (they bridge knowledge ↔ entity)
    const sourceIsOp = source.layer === 'operational';
    const targetIsOp = target.layer === 'operational';
    if (sourceIsOp !== targetIsOp) {
      throw new Error('Cannot link across layers: operational ↔ non-operational. Both chunks must be in the same layer.');
    }

    await storage.createRelation(sourceId, targetId, relTable);
  }

  log('Linked', sourceId, '-[', relation, ']->', targetId);
  return {
    created: true,
    source_id: sourceId,
    target_id: targetId,
    relation,
  };
}
