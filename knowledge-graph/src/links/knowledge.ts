/**
 * The knowledge kind of related beads (links spec 4.2): beads X and Y relate when a chunk of the
 * knowledge layers is linked to both. Score = sum over the shared chunks of ln(B / k), B = beads,
 * k = beads the chunk links to; a hub chunk (k above hub_chunk_beads) adds nothing. Derived at query
 * time from the graph's edges; nothing is stored. Pure functions over plain rows, plus one loader.
 */
import { ALL_ITEMS, type IStorage } from '../storage/interface.js';
import { isArchived } from '../types.js';
import { epicOfStep } from '../tools/step-ref.js';

/** Layers whose chunks carry shared knowledge; `operational` holds life_store learnings (local to a machine). */
export const KNOWLEDGE_LAYERS = ['core-knowledge', 'learning', 'procedural', 'operational'];

export interface KnowledgeChunk { id: string; category: string; summary: string }
export interface KnowledgeEvidence { chunk: string; category: string; summary: string }
export interface KnowledgeHint { ref: string; title: string; status: string; kind: 'knowledge'; score: number; evidence: KnowledgeEvidence[]; via?: string }
export interface KnowledgeHit { ref: string; score: number; evidence: KnowledgeEvidence[] }

export interface KnowledgeIndex {
  /** Distinct beads, steps folded into their Epic. */
  totalBeads: number;
  /** Every usable chunk with the beads (by ref) it is linked to; a chunk linked to no bead is absent. */
  chunks: Map<string, { chunk: KnowledgeChunk; beads: Set<string> }>;
}

interface IndexInput {
  /** Bead chunks: the chunk id and the bead ref (a step's ref is folded to its Epic here). */
  beads: Array<{ id: string; ref: string }>;
  chunks: Array<KnowledgeChunk & { layer: string; lifecycle: string; tags: string[] }>;
  edges: Array<{ from: string; to: string }>;
}

export function buildKnowledgeIndex(i: IndexInput): KnowledgeIndex {
  const refOf = new Map(i.beads.map(b => [b.id, epicOfStep(b.ref) ?? b.ref]));
  const usable = new Map(i.chunks
    .filter(c => c.category !== 'issue' && KNOWLEDGE_LAYERS.includes(c.layer) && c.lifecycle !== 'refuted' && !isArchived(c))
    .map(c => [c.id, c]));
  const chunks: KnowledgeIndex['chunks'] = new Map();
  for (const e of i.edges) {
    for (const [a, b] of [[e.from, e.to], [e.to, e.from]]) {
      const ref = refOf.get(a);
      const c = usable.get(b);
      if (!ref || !c) continue;
      const cur = chunks.get(c.id) ?? { chunk: { id: c.id, category: c.category, summary: c.summary }, beads: new Set<string>() };
      cur.beads.add(ref);
      chunks.set(c.id, cur);
    }
  }
  return { totalBeads: new Set(refOf.values()).size, chunks };
}

const round1 = (x: number): number => Math.round(x * 10) / 10;
const evidenceOf = (c: KnowledgeChunk): KnowledgeEvidence => ({ chunk: c.id.slice(0, 8), category: c.category, summary: c.summary });

/** Beads related to `ref` by shared knowledge, best first, at or above `floor`. */
export function knowledgeHits(ix: KnowledgeIndex, ref: string, o: { hub: number; floor: number }): KnowledgeHit[] {
  const byBead = new Map<string, { score: number; evidence: KnowledgeEvidence[] }>();
  for (const { chunk, beads } of ix.chunks.values()) {
    if (!beads.has(ref) || beads.size > o.hub) continue;
    const w = Math.log(ix.totalBeads / beads.size);
    for (const other of beads) {
      if (other === ref) continue;
      const cur = byBead.get(other) ?? { score: 0, evidence: [] };
      cur.score += w;
      cur.evidence.push(evidenceOf(chunk));
      byBead.set(other, cur);
    }
  }
  return [...byBead].filter(([, v]) => v.score >= o.floor)
    .map(([r, v]) => ({ ref: r, score: round1(v.score), evidence: v.evidence }))
    .sort((a, b) => b.score - a.score || (a.ref < b.ref ? -1 : 1));
}

/** The beads a chunk is linked to (the chunk-as-subject lookup), or null when it is not a knowledge chunk. */
export function beadsOfChunk(ix: KnowledgeIndex, chunkId: string): { chunk: KnowledgeEvidence; beads: string[] } | null {
  const e = ix.chunks.get(chunkId);
  return e ? { chunk: evidenceOf(e.chunk), beads: [...e.beads].sort() } : null;
}

/** Reads the graph once: every bead and chunk, and every edge. */
export async function loadKnowledgeIndex(storage: IStorage, beadChunks: Array<{ id: string; issue_ref: string }>): Promise<KnowledgeIndex> {
  const chunks = await storage.listChunks({}, ALL_ITEMS);
  const edges = await storage.getAllEdges();
  return buildKnowledgeIndex({
    beads: beadChunks.map(b => ({ id: b.id, ref: b.issue_ref })),
    chunks: chunks.map(c => ({ id: c.id, category: c.category, summary: c.summary, layer: c.layer ?? '', lifecycle: c.lifecycle, tags: c.tags ?? [] })),
    edges,
  });
}
