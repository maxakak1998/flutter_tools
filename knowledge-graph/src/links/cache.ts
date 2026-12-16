/**
 * The local cache of a bead's last related-beads lookup (links spec 5, 7.4): `.knowledge-graph/state/links/<ref>.json`,
 * under the git-ignored `state/`. A lookup of a bead writes it; `kg prime` only reads it, so a session start
 * runs no git and no model (BR-4). It is a speed-up rebuilt from the same sources, never a record.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs';
import { join } from 'path';
import type { RelatedLink, RelatedResult } from './related.js';

export interface LinksCache { ref: string; computed_at: string; links: RelatedLink[] }

const MAX_LINES = 5;
const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 3)}...` : s);

/** A step ref has slashes: one flat, safe file name. */
export function linksCachePath(kgDir: string, ref: string): string {
  return join(kgDir, 'state', 'links', `${ref.replace(/[^A-Za-z0-9._-]/g, '_')}.json`);
}

/** Only a lookup with the default kinds, no limit and no --all is the whole answer; a partial one never replaces it. */
export function cacheable(o: { kinds?: unknown[]; limit?: number; all?: boolean }): boolean {
  return !o.kinds && o.limit === undefined && !o.all;
}

/** Best effort: a cache that cannot be written is only a missing speed-up. */
export function writeLinksCache(kgDir: string, ref: string, r: RelatedResult, now: Date = new Date()): void {
  try {
    const file = linksCachePath(kgDir, ref);
    mkdirSync(join(kgDir, 'state', 'links'), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    const body: LinksCache = { ref, computed_at: now.toISOString(), links: r.links };
    writeFileSync(tmp, `${JSON.stringify(body)}\n`);
    renameSync(tmp, file);
  } catch { /* best effort */ }
}

export function readLinksCache(kgDir: string, ref: string): LinksCache | null {
  try {
    const c = JSON.parse(readFileSync(linksCachePath(kgDir, ref), 'utf-8')) as LinksCache;
    return c && c.ref === ref && typeof c.computed_at === 'string' && Array.isArray(c.links) ? c : null;
  } catch { return null; }
}

function lineOf(l: RelatedLink): string {
  const detail = l.kind === 'confirmed' ? (l.relation ?? 'related') : l.kind === 'edge' ? 'edge' : `${l.kind} ${(l.score ?? 0).toFixed(1)}`;
  return `  ${detail} ${l.ref} ${clip(l.title, 60)} (${l.status})`;
}

/** The `kg prime` block: at most 5 beads (the best kind of each) with the cache's date; '' when there is nothing to show. */
export function primeRelatedBlock(kgDir: string, ref: string): string {
  const c = readLinksCache(kgDir, ref);
  if (!c) return '';
  const seen = new Set<string>();
  const lines = c.links.filter(l => (seen.has(l.ref) ? false : (seen.add(l.ref), true))).slice(0, MAX_LINES).map((l) => lineOf(l).trimStart()); // the block adds the indent under `Files:`
  if (!lines.length) return '';
  const when = new Date(c.computed_at);
  const stamp = Number.isNaN(when.getTime()) ? c.computed_at : `${when.toISOString().slice(0, 10)} ${when.toISOString().slice(11, 16)}`;
  return [`Related beads (${ref}, computed ${stamp})`, ...lines].join('\n');
}
