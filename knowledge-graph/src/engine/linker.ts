import { IStorage } from '../storage/interface.js';
import { Embedder } from './embedder.js';
import {
  SuggestedRelation,
  RELATION_TABLE_MAP,
  AutoLink,
  isArchived,
  log,
} from '../types.js';
import { DEFAULT_CONFIG } from '../config.js';

export class Linker {
  constructor(
    private storage: IStorage,
    private embedder: Embedder,
    private similarityThreshold = DEFAULT_CONFIG.search.similarityThreshold,
    private autoLinkTopK = DEFAULT_CONFIG.search.autoLinkTopK,
    private crossDomainThreshold = DEFAULT_CONFIG.search.crossDomainThreshold,
  ) {}

  /**
   * Auto-link a newly stored chunk:
   * 1. Find similar chunks by vector similarity → create RELATES_TO edges (tagged auto_created)
   * 2. Process Claude's suggested_relations → match by domain/keyword/embedding
   *
   * Domain-aware: same-domain uses similarityThreshold, cross-domain uses crossDomainThreshold.
   * `excludeBeads`: skip neighbours that are beads; set for a bead.
   */
  async autoLink(
    chunkId: string,
    embedding: number[],
    suggestedRelations?: SuggestedRelation[],
    sourceLayer?: string,
    sourceDomain?: string,
    excludeBeads = false,
  ): Promise<AutoLink[]> {
    const links: AutoLink[] = [];

    // An evolve snapshot is history: it is never an auto-link source either (else the import's relink
    // would link an imported archive to its live chunk and derived edges would differ per machine).
    const source = await this.storage.getChunk(chunkId).catch(() => null);
    if (source && isArchived(source)) return links;

    // 1. Vector similarity auto-linking
    try {
      const similar = await this.storage.vectorSearch(
        embedding,
        this.autoLinkTopK + 1 // +1 to exclude self
      );

      for (const hit of similar) {
        if (hit.chunk.id === chunkId) continue;
        if (isArchived(hit.chunk)) continue; // an evolve snapshot is history, not a neighbour
        // Links 4.3: a bead never gets an automatic edge to another bead (meaning is a hint, not a fact).
        // Nor to a note found wrong.
        if (excludeBeads && (hit.chunk.issue_ref || hit.chunk.lifecycle === 'refuted')) continue;
        // Cross-layer isolation: only link within same layer when sourceLayer is specified
        if (sourceLayer && hit.chunk.layer !== sourceLayer) continue;
        const similarity = 1 - hit.distance;
        const sameDomain = sourceDomain && hit.chunk.domain === sourceDomain;
        const threshold = sameDomain
          ? this.similarityThreshold
          : Math.max(this.similarityThreshold, this.crossDomainThreshold);
        if (similarity >= threshold) {
          try {
            await this.storage.createRelation(
              chunkId,
              hit.chunk.id,
              'RELATES_TO',
              { auto_created: 'true' }
            );
            links.push({
              target_id: hit.chunk.id,
              relation: 'relates_to',
              score: Math.round(similarity * 1000) / 1000,
            });
          } catch (e) {
            log('Auto-link failed for', hit.chunk.id, ':', e);
          }
        }
      }
    } catch (e) {
      log('Vector similarity auto-linking failed:', e);
    }

    // 2. Suggested relations from Claude
    if (suggestedRelations && suggestedRelations.length > 0) {
      for (const sr of suggestedRelations) {
        try {
          const match = await this.findBestMatch(sr.concept, sourceDomain);
          if (match) {
            const relTable = RELATION_TABLE_MAP[sr.relation] || 'RELATES_TO';
            await this.storage.createRelation(
              chunkId,
              match.id,
              relTable,
            );
            links.push({
              target_id: match.id,
              relation: sr.relation,
              score: match.score,
            });
          }
        } catch (e) {
          log('Suggested relation linking failed for', sr.concept, ':', e);
        }
      }
    }

    return links;
  }

  /**
   * Find the best matching chunk for a concept string.
   * Strategy: domain match > keyword match (same-domain preferred) > embedding match
   *
   * Cross-domain matches require embedding similarity >= crossDomainThreshold.
   */
  private async findBestMatch(
    concept: string,
    sourceDomain?: string,
  ): Promise<{ id: string; score: number } | null> {
    // 1. Try domain match (concept AS a domain name — inherently intentional)
    try {
      const domainChunks = (await this.storage.findChunksByDomain(concept)).filter(c => !isArchived(c));
      if (domainChunks.length > 0) {
        return { id: domainChunks[0].id, score: 0.9 };
      }
    } catch {
      // Domain not found
    }

    // 2. Try keyword match — prefer same-domain, skip cross-domain (fall through to embedding)
    try {
      const keywordChunks = (await this.storage.findChunksByKeyword(concept)).filter(c => !isArchived(c));
      if (keywordChunks.length > 0) {
        if (sourceDomain) {
          const sameDomainChunk = keywordChunks.find(c => c.domain === sourceDomain);
          if (sameDomainChunk) {
            return { id: sameDomainChunk.id, score: 0.7 };
          }
          // Cross-domain keyword match: skip, fall through to embedding check
        } else {
          return { id: keywordChunks[0].id, score: 0.7 };
        }
      }
    } catch {
      // Keyword not found
    }

    // 3. Try embedding match — same-domain: 0.5 threshold, cross-domain: crossDomainThreshold
    try {
      const conceptEmbedding = await this.embedder.embed(concept);
      const hits = (await this.storage.vectorSearch(conceptEmbedding, 5)).filter(h => !isArchived(h.chunk));

      if (sourceDomain) {
        // Prefer same-domain hit
        const sameDomainHit = hits.find(
          h => h.chunk.domain === sourceDomain && (1 - h.distance) >= 0.5
        );
        if (sameDomainHit) {
          const similarity = 1 - sameDomainHit.distance;
          return {
            id: sameDomainHit.chunk.id,
            score: Math.round(similarity * 1000) / 1000,
          };
        }
      }

      // Cross-domain or no sourceDomain: apply crossDomainThreshold
      if (hits.length > 0) {
        const similarity = 1 - hits[0].distance;
        const threshold = sourceDomain ? this.crossDomainThreshold : 0.5;
        if (similarity >= threshold) {
          return {
            id: hits[0].chunk.id,
            score: Math.round(similarity * 1000) / 1000,
          };
        }
      }
    } catch {
      // Embedding match failed
    }

    return null;
  }

  /**
   * Re-run auto-linking for an updated chunk (after evolve).
   * Removes old auto-created RELATES_TO edges, preserves manual links, then creates new auto-links.
   * `excludeBeads`: skip neighbours that are beads; set for a bead.
   */
  async relinkChunk(
    chunkId: string,
    newEmbedding: number[],
    suggestedRelations?: SuggestedRelation[],
    sourceLayer?: string,
    sourceDomain?: string,
    excludeBeads = false,
  ): Promise<AutoLink[]> {
    // Delete only auto-created RELATES_TO edges — manual links are preserved
    await this.storage.deleteAutoRelations(chunkId);
    return this.autoLink(chunkId, newEmbedding, suggestedRelations, sourceLayer, sourceDomain, excludeBeads);
  }
}
