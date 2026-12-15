/**
 * issue_show's `related` (links spec 7.2): the beads related to one bead, by kind, with evidence. The daemon
 * answers the kinds that need no git: a graph edge to another bead, a person's link, shared knowledge, meaning.
 * The code kind is merged in by the MCP client only when the call asks for it (`with_code`).
 */
import type { IStorage } from '../storage/interface.js';
import type { Embedder } from '../engine/embedder.js';
import { findByRef, handleIssueRelatedBase } from '../tools/issue.js';
import { isStepBead } from '../tools/step-ref.js';
import { computeRelated, type RelatedLink, type RelatedResult } from './related.js';
import type { LinksSettings } from './config.js';

const SHOW_LIMIT = 10;

export async function showRelated(
  storage: IStorage, embedder: Embedder, ref: string, o: { kgDir: string; root: string; settings: LinksSettings },
): Promise<{ links: RelatedLink[]; missing: string[] }> {
  const base = await handleIssueRelatedBase(storage, embedder, {
    issue_ref: ref, meaning_floor: o.settings.meaning_floor, hub_chunk_beads: o.settings.hub_chunk_beads, knowledge_floor: o.settings.knowledge_floor,
  });
  const self = await findByRef(storage, ref);
  const edges: Array<{ ref: string; relation: string }> = [];
  if (self) {
    for (const e of await storage.getAllEdges()) {
      const otherId = e.from === self.id ? e.to : e.to === self.id ? e.from : null;
      const other = otherId ? await storage.getChunk(otherId) : null;
      if (other?.category === 'issue' && other.issue_ref && other.issue_ref !== ref && !isStepBead(other)) edges.push({ ref: other.issue_ref, relation: e.relation });
    }
  }
  const r = computeRelated({
    subject: { issue_ref: ref }, base: { ...base, edges, current_issue: null }, root: o.root, kgDir: o.kgDir, settings: o.settings,
    kinds: ['confirmed', 'edge', 'knowledge', 'meaning'], limit: SHOW_LIMIT,
  });
  return { links: r.links, missing: r.missing };
}

/** Adds the code kind (computed in the MCP client) to the daemon's `related`; its gaps join the missing list. */
export function mergeCode(related: RelatedLink[], code: Pick<RelatedResult, 'links' | 'missing'>): { related: RelatedLink[]; missing: string[] } {
  return { related: [...related, ...code.links.filter(l => l.kind === 'code')], missing: code.missing.filter(m => m.startsWith('code')) };
}
