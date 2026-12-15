/**
 * What a closed bead left in the KG (Epic knowle-ig3nuc4): the decisions, learnings and rules linked by an
 * edge to the bead or to one of its step beads. Information only: it stores nothing and never refuses a close.
 */
import type { IStorage } from './storage/interface.js';
import { isArchived, type StoredChunk } from './types.js';
import { ISSUE_LIST_CAP } from './tools/issue.js';

export interface CaptureCount { decisions: number; learnings: number; rules: number }

/** One class per chunk, first match wins: a `life:` tag is a learning, then category decision, then rule. */
function classify(c: StoredChunk): keyof CaptureCount | null {
  if ((c.tags ?? []).some(t => t.startsWith('life:'))) return 'learnings';
  if (c.category === 'decision') return 'decisions';
  if (c.category === 'rule') return 'rules';
  return null;
}

/** Distinct chunks joined (depth 1, either direction) to `bead` or its step beads (`<ref>/...`), counted by class. */
export async function closeCapture(storage: IStorage, bead: StoredChunk): Promise<CaptureCount> {
  const prefix = `${bead.issue_ref}/`;
  const steps = (await storage.listChunks({ category: 'issue' }, ISSUE_LIST_CAP)).filter(c => !!c.issue_ref && c.issue_ref.startsWith(prefix));
  const seen = new Set<string>();
  const count: CaptureCount = { decisions: 0, learnings: 0, rules: 0 };
  for (const owner of [bead, ...steps]) {
    for (const c of await storage.getRelatedChunks(owner.id, 1)) {
      if (seen.has(c.id) || c.category === 'issue' || isArchived(c) || c.lifecycle === 'refuted') continue;
      seen.add(c.id);
      const k = classify(c);
      if (k) count[k]++;
    }
  }
  return count;
}

/** The one line of the close result; with nothing captured it ends in a ready `life_store` call naming the bead. */
export function captureLine(ref: string, n: CaptureCount): string {
  const line = `Captured by ${ref}: ${n.decisions} decisions, ${n.learnings} learnings, ${n.rules} rules.`;
  if (n.decisions + n.learnings + n.rules > 0) return line;
  return `${line} If this work taught something, record it: life_store {content: "<what ${ref} taught>", metadata: {summary: "...", keywords: [...], domain: "...", category: "fact", importance: "medium", tags: ["life:gotcha"]}}`;
}
