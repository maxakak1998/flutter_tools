import { randomUUID } from 'crypto';
import { IStorage } from '../storage/interface.js';
import { Embedder } from '../engine/embedder.js';
import { Linker } from '../engine/linker.js';
import { ChunkMetadata, ChunkLayer, ChunkCategory, StoreResult, StoreRelation, EntityObject, StepEmitter, RELATION_TABLE_MAP, isArchived, log } from '../types.js';
import { EntityAliasRegistry } from '../entity-registry.js';

/** Convert a string to kebab-case: lowercase, replace spaces/underscores with hyphens, collapse multiple hyphens. */
export function toKebabCase(s: string): string {
  return s.toLowerCase().replace(/[\s_]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
}

/** Auto-infer layer from category when not explicitly provided. */
function inferLayer(category: ChunkCategory): ChunkLayer {
  switch (category) {
    case 'fact':
    case 'rule':
    case 'decision':
    case 'issue':
      return 'core-knowledge';
    case 'insight':
    case 'question':
      return 'learning';
    case 'workflow':
      return 'procedural';
  }
}

// Target content sizes by category — warns (does not reject) when exceeded
const CONTENT_SIZE_TARGETS: Record<string, number> = {
  fact: 500, rule: 800, insight: 600, question: 400, workflow: 800, decision: 1500, issue: 2000,
};

// `near`: the older notes a new decision, rule or fact may have made wrong. The floor sits under the lowest similarity
// measured for a replaced note (0.52).
const NEAR_CATEGORIES = new Set(['decision', 'rule', 'fact']);
const NEAR_FLOOR = 0.5;
const NEAR_MAX = 3;
const NEAR_ASK = 'Does the new note change one? Replaced whole: knowledge_link new to old, relation supersedes, with reason. A part changed: knowledge_evolve the old one, reason names the new id. All still true: nothing.';

type VectorHits = Awaited<ReturnType<IStorage['vectorSearchUnfiltered']>>;

/** A hit that stands for a note of its own: not a coding lesson, an entity entry or an evolve archive. */
function isNote(h: VectorHits[number]): boolean {
  return h.chunk.layer !== 'operational' && h.chunk.layer !== 'entity-index' && !isArchived(h.chunk);
}

/** The closest note, a live one before a replaced one when their scores are equal at 4 decimals. */
function closestNote(hits: VectorHits, replaced: Set<string>): VectorHits[number] | undefined {
  const notes = hits.filter(isNote);
  const score = (h: VectorHits[number]) => Math.round((1 - h.distance) * 1e4);
  return notes.find(h => score(h) === score(notes[0]) && !replaced.has(h.chunk.id)) ?? notes[0];
}

/** One line per note: short id, category, date stored, summary on one line and at most 100 characters. */
function nearLine({ chunk }: VectorHits[number]): string {
  const flat = chunk.summary.replace(/\s*[\r\n]+\s*/g, ' ');
  const summary = flat.length > 100 ? `${flat.slice(0, 99)}…` : flat;
  return `${chunk.id.slice(0, 8)} ${chunk.category} ${chunk.created_at.slice(0, 10)} ${summary}`;
}

/**
 * Resolve entities from mixed (string | EntityObject)[] input.
 * Returns canonical names and registers any new aliases.
 */
function resolveEntities(
  rawEntities: (string | EntityObject)[] | undefined,
  registry?: EntityAliasRegistry,
): { canonicalNames: string[]; newAliasesRegistered: boolean } {
  if (!rawEntities || rawEntities.length === 0) {
    return { canonicalNames: [], newAliasesRegistered: false };
  }

  let newAliasesRegistered = false;
  const names: string[] = [];

  for (const entry of rawEntities) {
    if (typeof entry === 'string') {
      // Plain string — resolve via alias registry
      const canonical = registry?.resolve(entry) ?? entry;
      names.push(canonical);
    } else {
      // EntityObject — register alias if provided, use canonical name
      const canonical = entry.name;
      names.push(canonical);
      if (entry.alias && registry) {
        const added = registry.addAlias(entry.alias, canonical);
        if (added) newAliasesRegistered = true;
        // Also register the canonical name resolving to itself (lowercase key)
      }
    }
  }

  // Deduplicate while preserving order, filter to 2+ chars
  const seen = new Set<string>();
  const deduped: string[] = [];
  for (const name of names) {
    if (name.length >= 2 && !seen.has(name)) {
      seen.add(name);
      deduped.push(name);
    }
  }

  return { canonicalNames: deduped, newAliasesRegistered };
}

/**
 * Validate entity-relation consistency.
 * Returns warnings (does not reject) for missing relations on multi-entity chunks.
 */
function validateEntityRelations(
  category: ChunkCategory,
  entities: string[],
  relations: StoreRelation[] | undefined,
): string[] {
  const warnings: string[] = [];
  const relationCount = relations?.length ?? 0;

  if (entities.length >= 2) {
    if (category === 'workflow') {
      if (relationCount < 2) {
        warnings.push(
          `Workflow chunk has ${entities.length} entities but only ${relationCount} relations (recommended: 2-4). ` +
          `Add relations to describe how entities interact in this workflow.`
        );
      }
    } else if (category === 'fact' || category === 'rule') {
      if (relationCount < 1) {
        warnings.push(
          `${category} chunk has ${entities.length} entities but no relations. ` +
          `Add at least 1 relation to describe how these entities interact.`
        );
      }
    }
  }

  // Validate that from_entity and to_entity reference known entities
  if (relations) {
    const entitySet = new Set(entities.map(e => e.toLowerCase()));
    for (const rel of relations) {
      if (!entitySet.has(rel.from_entity.toLowerCase())) {
        warnings.push(`Relation from_entity "${rel.from_entity}" is not in entities list`);
      }
      if (!entitySet.has(rel.to_entity.toLowerCase())) {
        warnings.push(`Relation to_entity "${rel.to_entity}" is not in entities list`);
      }
    }
  }

  return warnings;
}

/**
 * Ensure an entity-index chunk exists for a given entity name.
 * Returns the entity chunk's ID.
 */
async function ensureEntityChunk(
  storage: IStorage,
  embedder: Embedder,
  entityName: string,
  registry?: EntityAliasRegistry,
): Promise<{ id: string; created: boolean }> {
  const domain = toKebabCase(entityName);

  // Search for existing entity-index chunk by domain
  // kept limit: only the first entity-index chunk of the domain is looked up
  const existing = await storage.listChunks({ layer: 'entity-index', domain }, 1);
  if (existing.length > 0) {
    return { id: existing[0].id, created: false };
  }

  // Gather aliases for this entity (for keywords)
  const aliases: string[] = [];
  if (registry) {
    for (const [alias, canonical] of Object.entries(registry.allAliases())) {
      if (canonical === entityName) aliases.push(alias);
    }
  }

  const content = `Entity: ${entityName}`;
  const embedding = await embedder.embed(content);
  const id = randomUUID();
  const sync_id = id;

  await storage.createChunk({
    id,
    sync_id,
    content,
    summary: `Entity index: ${entityName}`,
    embedding,
    source: null,
    category: 'fact',
    domain,
    importance: 'medium',
    layer: 'entity-index',
    keywords: [entityName.toLowerCase(), ...aliases.map(a => a.toLowerCase())].filter((v, i, arr) => arr.indexOf(v) === i),
    entities: [entityName],
    tags: ['entity-index'],
    version: 1,
    confidence: 0.5,
    validation_count: 0,
    refutation_count: 0,
    last_validated_at: '',
    lifecycle: 'active',
    access_count: 0,
  });

  return { id, created: true };
}

/**
 * Find the entity-index chunk for a given entity name.
 * Returns null if not found.
 */
async function findEntityChunk(
  storage: IStorage,
  entityName: string,
  registry?: EntityAliasRegistry,
): Promise<string | null> {
  const canonical = registry?.resolve(entityName) ?? entityName;
  const domain = toKebabCase(canonical);
  // kept limit: only the first entity-index chunk of the domain is looked up
  const existing = await storage.listChunks({ layer: 'entity-index', domain }, 1);
  return existing.length > 0 ? existing[0].id : null;
}

export async function handleStore(
  storage: IStorage,
  embedder: Embedder,
  linker: Linker,
  content: string,
  metadata: ChunkMetadata,
  onStep?: StepEmitter,
  dedupThreshold = 0.88,
  hypothesisInitialConfidence = 0.3,
  domainAliases?: Record<string, string>,
  canonicalDomains?: string[],
  entityRegistry?: EntityAliasRegistry,
  skipDedup = false,
  issueFields?: { issue_ref: string; issue_status: string; issue_priority: string; blocked_by: string[] },
  supersedesId?: string,
): Promise<StoreResult> {
  // Generate embedding first (needed for both dedup check and storage)
  onStep?.('embedding', 'Generating embedding via Ollama');
  const embedding = await embedder.embed(content);
  onStep?.('embedding_done', 'Embedding generated', { dimensions: embedding.length });

  // Decisions and issues are durable, iterative knowledge — near-identical entries
  // ("lever A failed" vs "lever A retry"; two bugs with similar titles) must each
  // persist as distinct chunks, so the dedup check is bypassed entirely for them.
  const bypassDedup = skipDedup || metadata.category === 'decision' || metadata.category === 'issue';

  // One search and one read of the replacement links serve both the duplicate check and `near`.
  const forNear = NEAR_CATEGORIES.has(metadata.category);
  let hits: VectorHits = [];
  // Ids of the hits another note supersedes; null when the links could not be read.
  let replaced: Set<string> | null = null;
  if (!bypassDedup || forNear) {
    if (!bypassDedup) onStep?.('dedup_check', 'Checking for semantic duplicates');
    try {
      hits = await storage.vectorSearchUnfiltered(embedding, 50);
    } catch (e) {
      if (!bypassDedup) throw e; // without the search there is no duplicate check
      log('near: search failed:', e);
    }
    if (hits.length > 0) {
      try {
        replaced = new Set((await storage.getSupersessionEdges(hits.map(h => h.chunk.id))).map(e => e.older));
      } catch (e) {
        log('supersession lookup failed:', e);
      }
    }
  }

  // Semantic deduplication: the closest note decides; a replaced one is no duplicate.
  if (!bypassDedup) {
    const topHit = closestNote(hits, replaced ?? new Set());
    if (topHit && !replaced?.has(topHit.chunk.id)) {
      const similarity = 1 - topHit.distance;
      if (similarity >= dedupThreshold) {
        onStep?.('dedup_hit', 'Semantic duplicate detected', {
          existing_id: topHit.chunk.id,
          similarity,
          existing_summary: topHit.chunk.summary,
        });
        log('Semantic duplicate detected (similarity:', similarity.toFixed(4), '), returning existing chunk:', topHit.chunk.id);
        return {
          id: topHit.chunk.id,
          auto_links: [],
          warnings: [],
          duplicate_of: topHit.chunk.id,
          similarity,
          existing_summary: topHit.chunk.summary,
          existing_content: topHit.chunk.content,
          action_hint: topHit.chunk.lifecycle === 'refuted'
            ? 'The existing chunk was refuted. If yours is the right text, knowledge_evolve it with your text to bring it back.'
            : 'Content overlaps with existing chunk. Use knowledge_evolve to merge new information into the existing chunk, or make your content more distinct.',
        };
      }
    }
  }

  const near = forNear && replaced
    ? hits.filter(h => isNote(h)
        && NEAR_CATEGORIES.has(h.chunk.category)
        && !h.chunk.issue_ref
        && h.chunk.lifecycle !== 'refuted'
        && !replaced.has(h.chunk.id)
        && h.chunk.id !== supersedesId
        && 1 - h.distance >= NEAR_FLOOR)
      .slice(0, NEAR_MAX)
      .map(nearLine)
    : [];

  // Normalize metadata before storage
  const warnings: string[] = [];
  const normalizedKeywords = [...new Set(metadata.keywords.map(k => k.toLowerCase()))];
  const normalizedTags = [...new Set((metadata.tags ?? []).map(t => toKebabCase(t)))];

  // Resolve entities via alias registry (supports both string and EntityObject)
  const { canonicalNames: normalizedEntities, newAliasesRegistered } = resolveEntities(
    metadata.entities,
    entityRegistry,
  );

  // Validate entity-relation consistency
  const entityRelationWarnings = validateEntityRelations(
    metadata.category,
    normalizedEntities,
    metadata.relations,
  );
  warnings.push(...entityRelationWarnings);

  const resolvedDomain = domainAliases?.[metadata.domain] ?? metadata.domain;
  const normalizedDomain = toKebabCase(resolvedDomain);
  if (canonicalDomains?.length && !canonicalDomains.includes(normalizedDomain)) {
    warnings.push(`Domain "${normalizedDomain}" is not in canonical list: ${canonicalDomains.join(', ')}`);
  }
  const normalizedSource = metadata.source?.trim() ?? null;

  // Resolve layer: explicit value wins, otherwise auto-infer from category
  const layer = metadata.layer ?? inferLayer(metadata.category);

  // Learning-aware defaults: insights and questions start as hypotheses
  const isHypothesis = metadata.category === 'insight' || metadata.category === 'question';
  const confidence = isHypothesis ? hypothesisInitialConfidence : 0.5;
  const lifecycle = isHypothesis ? 'hypothesis' : 'active';

  // Create chunk
  const id = randomUUID();
  const sync_id = id;
  await storage.createChunk({
    id,
    sync_id,
    content,
    summary: metadata.summary,
    embedding,
    source: normalizedSource,
    category: metadata.category,
    domain: normalizedDomain,
    importance: metadata.importance,
    layer,
    keywords: normalizedKeywords,
    entities: normalizedEntities,
    tags: normalizedTags,
    version: 1,
    confidence,
    validation_count: 0,
    refutation_count: 0,
    last_validated_at: '',
    lifecycle,
    access_count: 0,
    // kg beads fields — empty defaults for non-issue chunks
    issue_ref: issueFields?.issue_ref ?? '',
    issue_status: issueFields?.issue_status ?? '',
    issue_priority: issueFields?.issue_priority ?? '',
    blocked_by: issueFields?.blocked_by ?? [],
  });

  onStep?.('stored', 'Chunk created in KuzuDB', { id });

  // Warn if content exceeds category-specific size target
  const sizeTarget = CONTENT_SIZE_TARGETS[metadata.category] || 800;
  if (content.length > sizeTarget) {
    warnings.push(
      `Content is ${content.length} chars (target for ${metadata.category}: ${sizeTarget}). Consider splitting into multiple focused chunks.`
    );
  }

  // Auto-link
  onStep?.('auto_link', 'Running auto-linking');
  const autoLinks = await linker.autoLink(
    id,
    embedding,
    metadata.suggested_relations,
    undefined,
    normalizedDomain,
    !!issueFields?.issue_ref, // links 4.3: no automatic bead-to-bead edge
  );
  onStep?.('auto_link_done', `Found ${autoLinks.length} auto-links`, { links: autoLinks });

  // Entity-index chunk creation and linking
  const entityChunksCreated: string[] = [];
  if (normalizedEntities.length > 0) {
    onStep?.('entity_index', `Processing ${normalizedEntities.length} entities`);

    for (const entityName of normalizedEntities) {
      try {
        const { id: entityChunkId, created } = await ensureEntityChunk(
          storage, embedder, entityName, entityRegistry,
        );
        if (created) entityChunksCreated.push(entityChunkId);

        // Create IS_PART_OF edge: knowledge chunk → entity chunk
        await storage.createRelation(id, entityChunkId, 'IS_PART_OF');
      } catch (e) {
        log('Entity chunk creation failed for', entityName, ':', e);
      }
    }

    // Create inter-entity relations from metadata.relations
    if (metadata.relations && metadata.relations.length > 0) {
      for (const rel of metadata.relations) {
        try {
          const fromEntityId = await findEntityChunk(storage, rel.from_entity, entityRegistry);
          const toEntityId = await findEntityChunk(storage, rel.to_entity, entityRegistry);
          if (fromEntityId && toEntityId) {
            const relTable = RELATION_TABLE_MAP[rel.relation];
            if (relTable) {
              // DEPENDS_ON, CONTRADICTS, RELATES_TO, SUPERSEDES have no description column
              const NO_DESC = ['DEPENDS_ON', 'CONTRADICTS', 'RELATES_TO', 'SUPERSEDES'];
              const props = NO_DESC.includes(relTable)
                ? undefined
                : { description: `${rel.from_entity} ${rel.relation} ${rel.to_entity}` };
              await storage.createRelation(fromEntityId, toEntityId, relTable, props);
            }
          }
        } catch (e) {
          log('Inter-entity relation creation failed:', rel, e);
        }
      }
    }

    onStep?.('entity_index_done', `Created ${entityChunksCreated.length} entity chunks, linked ${normalizedEntities.length} entities`);
  }

  // Persist alias registry if new aliases were registered
  if (newAliasesRegistered && entityRegistry) {
    entityRegistry.save();
  }

  log('Stored chunk:', id, 'with', autoLinks.length, 'auto-links');

  const result: StoreResult = { id, auto_links: autoLinks, warnings };
  if (near.length > 0) {
    result.near = { notes: near, ask: NEAR_ASK };
  }
  if (entityChunksCreated.length > 0) {
    result.entity_chunks_created = entityChunksCreated;
  }
  return result;
}
