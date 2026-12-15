/**
 * The code part of a text lookup (links spec 7.3): an error message, a log line or a user's words.
 * The translation files (links.text_paths) are searched first for a key whose value is the text; then
 * `git log -S<key>` over links.source_paths finds the code that uses that key, and `git log -S<text>`
 * finds text that is not translated. Each commit maps to the bead its message names. Git runs in the
 * calling process, never in the daemon. Reads only; prints nothing.
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { epicOfStep } from '../tools/step-ref.js';
import type { BeadBrief } from './bead-links.js';
import type { LinksSettings } from './config.js';
import { ALL_REFS, commitNamesRef, commitSizes, gitState, namesToken, readCommits, runGit, ticketKeys, timeLeft } from './git-history.js';
import { whyOf, type CommitEvidence, type CommitWithoutBead } from './related.js';

export interface TextLink { ref: string; basis: 'text'; score: number; evidence: CommitEvidence[] }
export interface TextCodeResult { links: TextLink[]; commits_without_bead: CommitWithoutBead[]; keys: string[]; missing: string[] }

const MAX_KEYS = 5;
const MAX_COMMITS_PER_TOKEN = 100;
const norm = (s: string): string => s.toLowerCase().replace(/\s+/g, ' ').trim();

function leaves(v: unknown, prefix: string, out: Array<[string, string]>): void {
  if (typeof v === 'string') out.push([prefix, v]);
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) leaves(x, prefix ? `${prefix}.${k}` : k, out);
}

/** Dotted keys of the translation files whose value is the text (or, for a text of 8+ characters, contains it). */
export function translationKeys(root: string, text: string, textPaths: string[], deadline?: number): { keys: string[]; missing: string[] } {
  if (!textPaths.length) return { keys: [], missing: [] };
  const ls = runGit(root, ['ls-files', '--', ...textPaths.map(p => `:(glob)${p}`)], timeLeft(deadline));
  if (!ls.ok) return { keys: [], missing: [`code: translation files not listed${ls.timedOut ? ' (git timed out)' : ''}`] };
  const want = norm(text);
  const keys = new Set<string>();
  for (const f of ls.stdout.split('\n').map(l => l.trim()).filter(f => f.endsWith('.json'))) {
    let json: unknown;
    try { json = JSON.parse(readFileSync(join(root, f), 'utf-8')); } catch { continue; }
    const rows: Array<[string, string]> = [];
    leaves(json, '', rows);
    for (const [k, v] of rows) {
      const val = norm(v);
      if (val === want || (want.length >= 8 && val.includes(want))) keys.add(k);
    }
  }
  return { keys: [...keys].sort().slice(0, MAX_KEYS), missing: [] };
}

export function textCode(i: { root: string; cacheFile: string; text: string; settings: LinksSettings; beads: BeadBrief[]; budgetMs?: number }): TextCodeResult {
  const res: TextCodeResult = { links: [], commits_without_bead: [], keys: [], missing: [] };
  const st = gitState(i.root);
  res.missing.push(...st.missing);
  if (!st.ok) return res;
  const s = i.settings;
  const deadline = Date.now() + (i.budgetMs ?? 30_000);
  const kt = translationKeys(i.root, i.text, s.text_paths, deadline);
  res.keys = kt.keys;
  res.missing.push(...kt.missing);

  // The commits whose change adds or removes the key (or the text): the first token that finds a commit names it.
  const matched = new Map<string, string>();
  for (const token of [...kt.keys, i.text]) {
    const r = runGit(i.root, ['log', ...ALL_REFS, '--no-merges', '-F', `-S${token}`, '--format=%H', '--', ...s.source_paths], timeLeft(deadline));
    if (!r.ok) { res.missing.push(`code: git log -S failed${r.timedOut ? ' (timed out)' : ''}`); if (r.timedOut) break; continue; }
    for (const sha of r.stdout.split('\n').map(l => l.trim()).filter(Boolean).slice(0, MAX_COMMITS_PER_TOKEN)) if (!matched.has(sha)) matched.set(sha, token);
  }
  if (!matched.size) return res;

  const sizeStatus = { ok: true };
  const sizes = commitSizes(i.root, i.cacheFile, sizeStatus);
  if (!sizeStatus.ok) res.missing.push('code: history: commit sizes unavailable (sweeps not applied)');
  const info = readCommits(i.root, [...matched.keys()], deadline);
  const keysOf = new Map(i.beads.map(b => [b.ref, ticketKeys(b.title, b.source, s.ticket_pattern)]));
  const byBead = new Map<string, TextLink>();
  for (const [sha, token] of matched) {
    const c = info.get(sha);
    if (!c || (sizes.get(sha) ?? 0) > s.sweep_files) continue;
    const why = whyOf(c.body);
    const ev: CommitEvidence = { commit: sha.slice(0, 9), date: c.date, subject: c.subject, ...(why ? { why } : {}), matched: token };
    const refs = [...new Set(i.beads
      .filter(b => commitNamesRef(c, b.ref, s.refs_only_since) || (keysOf.get(b.ref) ?? []).some(k => namesToken(c.body, k)))
      .map(b => epicOfStep(b.ref) ?? b.ref))];
    if (!refs.length) { res.commits_without_bead.push({ ...ev, basis: 'text', score: 1 }); continue; }
    for (const ref of refs) {
      const cur = byBead.get(ref) ?? { ref, basis: 'text' as const, score: 0, evidence: [] };
      cur.evidence.push({ ...ev, names: ref });
      cur.score += 1;
      byBead.set(ref, cur);
    }
  }
  const newest = (l: TextLink): string => l.evidence.reduce((m, e) => (e.date > m ? e.date : m), '');
  res.links = [...byBead.values()].sort((a, b) => b.score - a.score || (newest(a) < newest(b) ? 1 : -1));
  return res;
}
