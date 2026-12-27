import { doubtField } from '../verdicts.js';
import { IStorage } from '../storage/interface.js';
import { Embedder } from './embedder.js';
import { computeDecay } from './confidence.js';
import { isStepBead } from '../tools/step-ref.js';
import {
  QueryResult,
  QueryChunk,
  QueryFilters,
  StoredChunk,
  StepEmitter,
  GoverningRule,
  isArchived,
  log,
} from '../types.js';

/** A hit that is a bead names its ref and status. */
const beadFields = (c: StoredChunk): { issue_ref?: string; status?: string } =>
  c.category === 'issue' ? { issue_ref: c.issue_ref, status: c.issue_status } : {};

/** Max governing rules returned beside the (limit-capped) chunks. */
const MAX_GOVERNING_RULES = 3;

export class Retriever {
  constructor(
    private storage: IStorage,
    private embedder: Embedder,
    private learningConfig?: {
      confidenceSearchWeight: number;
      decayRates: Record<string, number>;
    },
  ) {}

  /**
   * Hybrid search: vector similarity + keyword/entity match + graph expansion + confidence boost.
   *
   * Pipeline:
   * 1. Embed query via Ollama
   * 2. Vector search (KuzuDB HNSW index)
   * 3. Entity/keyword boost from top hits
   * 4. Graph traversal from top vector hits
   * 5. Merge, deduplicate, rerank
   * 6. Confidence boost (decay-adjusted)
   * 7. Filter refuted chunks + post-filters
   * 8. Track access and return results
   */
  async search(query: string, filters?: QueryFilters, onStep?: StepEmitter): Promise<QueryResult> {
    const t0 = performance.now();

    // Step 1: Embed the query
    let queryEmbedding: number[];
    try {
      onStep?.('embedding', `Embedding: "${query.slice(0, 50)}"`);
      queryEmbedding = await this.embedder.embed(query);
      onStep?.('embedding_done', `Embedded in ${Math.round(performance.now() - t0)}ms`, {
        dimensions: queryEmbedding.length,
      });
    } catch (e) {
      log('Embedding failed, falling back to keyword-only search:', e);
      return this.keywordOnlySearch(query, filters);
    }

    // Step 2: Vector search — fetch generous candidate pool (graph expansion adds more)
    const vectorK = 50;
    const vectorHits = (await this.storage.vectorSearch(queryEmbedding, vectorK, filters)).filter(h => !isStepBead(h.chunk) && !isArchived(h.chunk));
    onStep?.('vector_search', `Found ${vectorHits.length} vector candidates`, {
      hits: vectorHits.map(h => ({ id: h.chunk.id, summary: h.chunk.summary, distance: Math.round(h.distance * 1000) / 1000 }))
    });

    // Step 3: Extract keywords from query for boosting
    const queryTerms = this.extractTerms(query);
    onStep?.('keyword_extract', `Extracted ${queryTerms.length} terms`, { terms: queryTerms });

    // Step 4: Graph expansion — follow relationships from top vector hits
    const graphChunkIds = new Set<string>();
    const topHitIds = vectorHits.slice(0, 3).map(h => h.chunk.id);
    onStep?.('graph_expand', `Expanding from top ${topHitIds.length} hits`, { from_ids: topHitIds });
    for (const hitId of topHitIds) {
      try {
        const related = await this.storage.getRelatedChunks(hitId, 1);
        for (const r of related) {
          graphChunkIds.add(r.id);
        }
      } catch {
        // Graph traversal may fail for isolated nodes
      }
    }
    onStep?.('graph_expand_done', `Found ${graphChunkIds.size} related chunks via graph`);

    // Step 5: Merge and score all candidates
    const scoredChunks = new Map<string, { chunk: StoredChunk; score: number }>();

    // Score vector hits (weight: 0.55); the cosine similarity itself is returned beside the score (consult-push R-2)
    const similarity = new Map<string, number>();
    for (const hit of vectorHits) {
      const vectorScore = 1 - hit.distance; // cosine distance → similarity
      similarity.set(hit.chunk.id, vectorScore);
      scoredChunks.set(hit.chunk.id, {
        chunk: hit.chunk,
        score: vectorScore * 0.55,
      });
    }

    // Boost by keyword/entity match (weight: 0.2)
    for (const [, entry] of scoredChunks) {
      const keywordScore = this.computeKeywordScore(entry.chunk, queryTerms);
      entry.score += keywordScore * 0.2;
    }

    // Boost graph-connected chunks (weight: 0.2)
    for (const graphId of graphChunkIds) {
      if (scoredChunks.has(graphId)) {
        scoredChunks.get(graphId)!.score += 0.2;
      } else {
        // Fetch the chunk from storage if not already in results
        try {
          const chunk = await this.storage.getChunk(graphId);
          if (chunk && !isStepBead(chunk) && !isArchived(chunk)) {
            scoredChunks.set(graphId, { chunk, score: 0.15 });
          }
        } catch {
          // Skip chunks we can't fetch
        }
      }
    }

    // Superseded decisions are dropped (vector hits and graph candidates alike)
    const { hidden, supersedes } = await this.supersession([...scoredChunks.keys()]);
    for (const id of hidden) scoredChunks.delete(id);

    // Confidence boost (weight from config, default 0.1)
    const confidenceWeight = this.learningConfig?.confidenceSearchWeight ?? 0.1;
    for (const [, entry] of scoredChunks) {
      const decayRate = this.learningConfig?.decayRates?.[entry.chunk.category]
        ?? this.learningConfig?.decayRates?.['default'] ?? 0.95;
      const effectiveConfidence = computeDecay(
        entry.chunk.confidence,
        entry.chunk.last_validated_at,
        decayRate
      );
      const confidenceBoost = (effectiveConfidence - 0.5) * confidenceWeight;
      entry.score += confidenceBoost;
    }

    onStep?.('score_merge', `Merged ${scoredChunks.size} candidates`, {
      top_scores: [...scoredChunks.entries()].sort((a, b) => b[1].score - a[1].score).slice(0, 10).map(([id, e]) => ({ id, score: Math.round(e.score * 1000) / 1000 }))
    });

    // Step 6: Sort by score (return full network neighborhood)
    const candidates = [...scoredChunks.values()];
    const selected = candidates.sort((a, b) => b.score - a.score);

    // Filter out refuted chunks unless explicitly requested
    const includeRefuted = filters?.lifecycle === 'refuted';
    // Exclude operational/entity-index layers unless explicitly querying them (cross-layer isolation)
    const includeOperational = filters?.layer === 'operational';
    const includeEntityIndex = filters?.layer === 'entity-index';
    const filtered = selected.filter(s => {
      if (!includeRefuted && s.chunk.lifecycle === 'refuted') return false;
      if (!includeOperational && s.chunk.layer === 'operational') return false;
      if (!includeEntityIndex && s.chunk.layer === 'entity-index') return false;
      return true;
    });

    // Post-filters for new filter types
    let postFiltered = filtered;
    if (filters?.min_confidence !== undefined) {
      // Use effective (decayed) confidence, not raw — consistent with knowledge_list
      postFiltered = postFiltered.filter(s => {
        const decayRate = this.learningConfig?.decayRates?.[s.chunk.category]
          ?? this.learningConfig?.decayRates?.['default'] ?? 0.95;
        const effective = computeDecay(s.chunk.confidence, s.chunk.last_validated_at, decayRate);
        return effective >= filters.min_confidence!;
      });
    }
    if (filters?.lifecycle && filters.lifecycle !== 'refuted') {
      postFiltered = postFiltered.filter(s => s.chunk.lifecycle === filters.lifecycle);
    }
    if (filters?.since) {
      postFiltered = postFiltered.filter(s => s.chunk.updated_at >= filters.since!);
    }

    // Cap to top-N by relevance AFTER sort+filter, so the cut never drops a high-scoring
    // chunk. Default 25 keeps the network-neighborhood shape. It bounds the count, not the size:
    // the answer for a session is cut to size in client.ts (sessionAnswer).
    const limit = filters?.limit ?? 25;
    postFiltered = postFiltered.slice(0, limit);

    onStep?.('final_rank', `Returning ${postFiltered.length} results`, {
      selected: postFiltered.map(s => ({ id: s.chunk.id, summary: s.chunk.summary, score: Math.round(s.score * 1000) / 1000 }))
    });

    // Track access
    const returnedIds = postFiltered.map(s => s.chunk.id);
    if (returnedIds.length > 0) {
      this.storage.incrementAccessCount(returnedIds).catch(() => {});
    }

    // Build results
    const chunks: QueryChunk[] = postFiltered.map(({ chunk, score }) => ({
      id: chunk.id,
      content: chunk.content,
      metadata: {
        summary: chunk.summary,
        keywords: chunk.keywords,
        domain: chunk.domain,
        category: chunk.category as QueryChunk['metadata']['category'],
        importance: chunk.importance as QueryChunk['metadata']['importance'],
        layer: chunk.layer ?? undefined,
        entities: chunk.entities,
        tags: chunk.tags,
        source: chunk.source ?? undefined,
        version: chunk.version,
        created_at: chunk.created_at,
        updated_at: chunk.updated_at,
        confidence: chunk.confidence,
        lifecycle: chunk.lifecycle,
        validation_count: chunk.validation_count,
        access_count: chunk.access_count,
      },
      score: Math.round(score * 1000) / 1000,
      ...(similarity.has(chunk.id) ? { similarity: similarity.get(chunk.id)! } : {}),
      ...(supersedes.has(chunk.id) ? { supersedes: supersedes.get(chunk.id)! } : {}),
      ...doubtField(chunk),
      ...beadFields(chunk),
    }));

    return { chunks, total: chunks.length, governing_rules: await this.governingRules(chunks.map(c => c.id)) };
  }

  /**
   * Chunks that another chunk supersedes (SUPERSEDES edge, newer -> older) are no longer true: `hidden` holds them
   * and `supersedes` maps a successor to what it replaces (evolve archives left out, they are hidden by tag).
   */
  private async supersession(ids: string[]): Promise<{ hidden: Set<string>; supersedes: Map<string, string[]> }> {
    const hidden = new Set<string>();
    const supersedes = new Map<string, string[]>();
    if (ids.length === 0) return { hidden, supersedes };
    try {
      for (const e of await this.storage.getSupersessionEdges(ids)) {
        hidden.add(e.older);
        if (isArchived({ tags: e.older_tags })) continue;
        supersedes.set(e.newer, [...(supersedes.get(e.newer) ?? []), e.older]);
      }
    } catch (err) {
      log('supersession lookup failed:', err);
    }
    return { hidden, supersedes };
  }

  /**
   * Rules/decisions tied by a CONSTRAINS or GOVERNED_BY edge (either direction) to any returned chunk.
   * Not refuted, not archived, not already returned; best 3 by confidence then recency. Sits outside
   * filters.limit so a small limit cannot cut the rule that governs the hit.
   */
  private async governingRules(returnedIds: string[]): Promise<GoverningRule[]> {
    const returned = new Set(returnedIds);
    const found = new Map<string, { chunk: StoredChunk; governs: Set<string> }>();
    for (const id of returnedIds) {
      try {
        for (const g of await this.storage.getGoverningNeighbors(id)) {
          if (returned.has(g.id)) continue;
          if (g.category !== 'rule' && g.category !== 'decision') continue;
          if (g.lifecycle === 'refuted' || isArchived(g)) continue;
          const entry = found.get(g.id) ?? { chunk: g, governs: new Set<string>() };
          entry.governs.add(id);
          found.set(g.id, entry);
        }
      } catch (e) {
        log('governing rule lookup failed for', id, ':', e);
      }
    }
    const { hidden } = await this.supersession([...found.keys()]);
    return [...found.values()]
      .filter(({ chunk }) => !hidden.has(chunk.id))
      .sort((a, b) => b.chunk.confidence - a.chunk.confidence || (a.chunk.updated_at < b.chunk.updated_at ? 1 : a.chunk.updated_at > b.chunk.updated_at ? -1 : 0))
      .slice(0, MAX_GOVERNING_RULES)
      .map(({ chunk, governs }) => ({
        id: chunk.id,
        summary: chunk.summary,
        category: chunk.category,
        confidence: chunk.confidence,
        lifecycle: chunk.lifecycle,
        updated_at: chunk.updated_at,
        content: chunk.content,
        governs: [...governs],
        ...doubtField(chunk),
      }));
  }


  /**
   * Keyword-only search fallback (when embedding fails).
   * Skips MMR since no embeddings are available.
   */
  private async keywordOnlySearch(
    query: string,
    filters: QueryFilters | undefined,
  ): Promise<QueryResult> {
    const terms = this.extractTerms(query);
    const allChunks: StoredChunk[] = [];

    for (const term of terms.slice(0, 5)) {
      try {
        const found = await this.storage.findChunksByKeyword(term);
        allChunks.push(...found);
      } catch {
        // Skip terms that don't match
      }
    }

    // Deduplicate and score
    const seen = new Map<string, { chunk: StoredChunk; score: number }>();
    for (const chunk of allChunks) {
      if (isStepBead(chunk) || isArchived(chunk)) continue;
      if (filters?.domain && chunk.domain !== filters.domain) continue;
      if (filters?.category && chunk.category !== filters.category) continue;
      if (filters?.importance && chunk.importance !== filters.importance) continue;

      const existing = seen.get(chunk.id);
      if (existing) {
        existing.score += 0.1;
      } else {
        seen.set(chunk.id, {
          chunk,
          score: this.computeKeywordScore(chunk, terms),
        });
      }
    }

    const { hidden, supersedes } = await this.supersession([...seen.keys()]);
    let sorted = [...seen.values()]
      .filter(s => !hidden.has(s.chunk.id))
      .sort((a, b) => b.score - a.score);

    // Filter out refuted chunks unless explicitly requested
    const includeRefuted = filters?.lifecycle === 'refuted';
    const includeOperational = filters?.layer === 'operational';
    const includeEntityIndex = filters?.layer === 'entity-index';
    sorted = sorted.filter(s => {
      if (!includeRefuted && s.chunk.lifecycle === 'refuted') return false;
      if (!includeOperational && s.chunk.layer === 'operational') return false;
      if (!includeEntityIndex && s.chunk.layer === 'entity-index') return false;
      return true;
    });

    // Post-filters — use effective (decayed) confidence, consistent with knowledge_list
    if (filters?.min_confidence !== undefined) {
      sorted = sorted.filter(s => {
        const decayRate = this.learningConfig?.decayRates?.[s.chunk.category]
          ?? this.learningConfig?.decayRates?.['default'] ?? 0.95;
        const effective = computeDecay(s.chunk.confidence, s.chunk.last_validated_at, decayRate);
        return effective >= filters.min_confidence!;
      });
    }
    if (filters?.lifecycle && filters.lifecycle !== 'refuted') {
      sorted = sorted.filter(s => s.chunk.lifecycle === filters.lifecycle);
    }
    if (filters?.since) {
      sorted = sorted.filter(s => s.chunk.updated_at >= filters.since!);
    }

    // Cap to top-N by relevance (same default as the vector path) so the fallback honors limit too.
    sorted = sorted.slice(0, filters?.limit ?? 25);

    // Track access
    const returnedIds = sorted.map(s => s.chunk.id);
    if (returnedIds.length > 0) {
      this.storage.incrementAccessCount(returnedIds).catch(() => {});
    }

    const chunks: QueryChunk[] = sorted.map(({ chunk, score }) => ({
      id: chunk.id,
      content: chunk.content,
      metadata: {
        summary: chunk.summary,
        keywords: chunk.keywords,
        domain: chunk.domain,
        category: chunk.category as QueryChunk['metadata']['category'],
        importance: chunk.importance as QueryChunk['metadata']['importance'],
        layer: chunk.layer ?? undefined,
        entities: chunk.entities,
        tags: chunk.tags,
        source: chunk.source ?? undefined,
        version: chunk.version,
        created_at: chunk.created_at,
        updated_at: chunk.updated_at,
        confidence: chunk.confidence,
        lifecycle: chunk.lifecycle,
        validation_count: chunk.validation_count,
        access_count: chunk.access_count,
      },
      score: Math.round(score * 1000) / 1000,
      ...(supersedes.has(chunk.id) ? { supersedes: supersedes.get(chunk.id)! } : {}),
      ...doubtField(chunk),
      ...beadFields(chunk),
    }));

    return { chunks, total: chunks.length, governing_rules: await this.governingRules(chunks.map(c => c.id)) };
  }

  /**
   * Extract search terms from a query string.
   */
  private extractTerms(query: string): string[] {
    return query
      .toLowerCase()
      .replace(/[^a-z0-9_\s]/g, ' ')
      .split(/\s+/)
      .filter(t => t.length > 2)
      .filter((t, i, arr) => arr.indexOf(t) === i);
  }

  /**
   * Compute keyword/entity match score for a chunk against query terms.
   */
  private computeKeywordScore(chunk: StoredChunk, queryTerms: string[]): number {
    let score = 0;
    const chunkTerms = new Set([
      ...chunk.keywords.map(k => k.toLowerCase()),
      ...chunk.entities.map(e => e.toLowerCase()),
      ...chunk.tags.map(t => t.toLowerCase()),
      chunk.domain.toLowerCase(),
    ]);

    for (const term of queryTerms) {
      if (chunkTerms.has(term)) {
        score += 0.3;
      } else {
        // Partial match
        for (const ct of chunkTerms) {
          if (ct.includes(term) || term.includes(ct)) {
            score += 0.1;
            break;
          }
        }
      }
    }

    return Math.min(score, 1.0);
  }
}
