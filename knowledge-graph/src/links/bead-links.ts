/**
 * Links stored between beads (links spec 4.4, 6.2, 8): the one thing about links the KG stores,
 * because it is a person's judgment that no file or commit can recompute. Pure helpers plus one
 * read of the sync folder for the daemon-less paths (`kg links`, the Epic footer). Prints nothing.
 */
import { existsSync, readdirSync, readFileSync } from 'fs';
import { join } from 'path';

export const BEAD_RELATIONS = ['fixes', 'fixed_by', 'related', 'rejected'] as const;
export type BeadRelation = typeof BEAD_RELATIONS[number];

/** One element of `bead_links`: "<other>|<relation>|<by>|<at>|<note>"; the note may hold "|". */
export interface BeadLinkElement { other: string; relation: BeadRelation; by: string; at: string; note: string }

/** One bead as the link code needs it: from the daemon (issue_related) or from the sync folder. */
export interface BeadBrief { ref: string; title: string; status: string; source: string; bead_links: string[] }

/** An element seen from one bead: `relation` is from that bead's side. */
export interface StoredLinkView extends BeadLinkElement { proposed: boolean }

export function parseBeadLink(raw: string): BeadLinkElement | null {
  const parts = raw.split('|');
  if (parts.length < 4) return null;
  const [other, relation, by, at] = parts;
  if (!other || !by || !at || !(BEAD_RELATIONS as readonly string[]).includes(relation)) return null;
  return { other, relation: relation as BeadRelation, by, at, note: parts.slice(4).join('|') };
}

export function formatBeadLink(e: BeadLinkElement): string {
  return `${e.other}|${e.relation}|${e.by}|${e.at}|${e.note}`;
}

export function flipRelation(r: BeadRelation): BeadRelation {
  return r === 'fixes' ? 'fixed_by' : r === 'fixed_by' ? 'fixes' : r;
}

/** A pair lives on the bead whose ref sorts first (plain string order, links 6.2). */
export function storingRef(a: string, b: string): string {
  return a < b ? a : b;
}

/** An agent's element (`by` = agent:<session>) is a proposal: it never hides a pair and is never confirmed. */
export function isProposed(e: Pick<BeadLinkElement, 'by'>): boolean {
  return e.by.startsWith('agent:');
}

/** A person's element ranks above any agent proposal; `at` is compared only within one class. */
function outranks(n: { by: string; at: string }, cur: { by: string; at: string }): boolean {
  const a = isProposed(n);
  const b = isProposed(cur);
  return a !== b ? !a : n.at > cur.at;
}

/**
 * Merge bead_links lists: per other ref, a person's element beats any agent proposal, and within a class
 * the element with the latest `at` wins (links 6.2); a tie goes to the greater string so every machine
 * picks the same one. Unparseable elements are dropped.
 * Sorted by other ref, so the list is stable in the sync file.
 */
export function mergeBeadLinks(a: string[] = [], b: string[] = []): string[] {
  const best = new Map<string, { raw: string; at: string; by: string }>();
  for (const raw of [...a, ...b]) {
    const e = parseBeadLink(raw);
    if (!e) continue;
    const cur = best.get(e.other);
    if (!cur || outranks(e, cur) || (isProposed(e) === isProposed(cur) && e.at === cur.at && raw > cur.raw)) best.set(e.other, { raw, at: e.at, by: e.by });
  }
  return [...best.keys()].sort().map(k => best.get(k)!.raw);
}

/** Equal after normalising (parsed, one element per other ref, sorted). */
export function sameBeadLinks(a: string[] = [], b: string[] = []): boolean {
  return JSON.stringify(mergeBeadLinks(a)) === JSON.stringify(mergeBeadLinks(b));
}

/** Every stored element about `ref`, seen from `ref`: its own as stored, the others' flipped; latest per other. */
export function storedLinksFor(ref: string, beads: Array<Pick<BeadBrief, 'ref' | 'bead_links'>>): StoredLinkView[] {
  const best = new Map<string, StoredLinkView>();
  for (const b of beads) {
    for (const raw of b.bead_links ?? []) {
      const e = parseBeadLink(raw);
      if (!e) continue;
      let v: StoredLinkView | null = null;
      if (b.ref === ref) v = { ...e, proposed: isProposed(e) };
      else if (e.other === ref) v = { ...e, other: b.ref, relation: flipRelation(e.relation), proposed: isProposed(e) };
      if (!v || v.other === ref) continue;
      const cur = best.get(v.other);
      if (!cur || outranks(v, cur)) best.set(v.other, v);
    }
  }
  return [...best.values()].sort((x, y) => (x.other < y.other ? -1 : x.other > y.other ? 1 : 0));
}

/** The Epic footer line (links 7.5): stored links only, a rejected pair left out, each marked confirmed or proposed. */
export function relatedBeadsLine(ref: string, beads: Array<Pick<BeadBrief, 'ref' | 'bead_links'>>): string | null {
  const views = storedLinksFor(ref, beads).filter(v => v.relation !== 'rejected');
  if (!views.length) return null;
  return `Related beads: ${views.map(v => `${v.other} (${v.relation}, ${v.proposed ? 'proposed by agent' : `confirmed by ${v.by}`})`).join(', ')}`;
}

/** Every bead of `.knowledge-graph/sync/chunks/` (a non-empty issue_ref), sorted by ref; unreadable files skipped. */
export function briefsFromSync(kgDir: string): BeadBrief[] {
  const dir = join(kgDir, 'sync', 'chunks');
  if (!existsSync(dir)) return [];
  const out: BeadBrief[] = [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.json')) continue;
    let f: Record<string, unknown>;
    try { f = JSON.parse(readFileSync(join(dir, name), 'utf-8')); } catch { continue; }
    if (!f || typeof f.issue_ref !== 'string' || !f.issue_ref) continue;
    out.push({
      ref: f.issue_ref,
      title: typeof f.summary === 'string' ? f.summary : '',
      status: typeof f.issue_status === 'string' ? f.issue_status : '',
      source: typeof f.source === 'string' ? f.source : '',
      bead_links: Array.isArray(f.bead_links) ? f.bead_links.map(String) : [],
    });
  }
  return out.sort((a, b) => (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0));
}
