/**
 * Output shapes of KG links (spec docs/superpowers/specs/2026-12-09-kg-links-design.md section 7).
 * L1 holds the prime `Refs:` line; L2 adds the text shape of section 7 and the prime `Files of` / `Full list` lines.
 */
import { posix } from 'path';
import type { RelatedLink, RelatedResult } from './related.js';

/** The `kg prime` line that keeps the `Refs:` commit-trailer habit for the session's bead. */
export function refsPrimeLine(ref: string): string {
  return `Commits on this branch end with: Refs: ${ref}`;
}

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 3)}...` : s);
const col = (word: string): string => `${word.padEnd(7)} `;
const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

function itemText(l: RelatedLink): string {
  if (l.kind === 'confirmed') return `${col(l.relation ?? '')}${l.proposed ? 'proposed by agent' : `confirmed by ${l.by}`} ${(l.at ?? '').slice(0, 10)}`;
  if (l.kind === 'edge') return `${col('edge')}${(l.evidence[0] as { summary?: string } | undefined)?.summary ?? 'linked'}  graph edge`;
  if (l.kind === 'knowledge') {
    const ev = l.evidence as Array<{ chunk?: string; category?: string; summary?: string }>;
    const first = ev[0] ?? {};
    const more = ev.length > 1 ? ` + ${ev.length - 1} more` : '';
    if (l.via) return `${col('knowledge')}${(l.score ?? 0).toFixed(1)}  via ${l.via}; shares ${first.category ?? 'chunk'} ${first.chunk ?? ''} "${clip(first.summary ?? '', 60)}"${more}`;
    return `${col('knowledge')}${(l.score ?? 0).toFixed(1)}  shares ${first.category ?? 'chunk'} ${first.chunk ?? ''} "${clip(first.summary ?? '', 60)}"${more}`;
  }
  if (l.kind === 'meaning') return `${col('meaning')}${(l.score ?? 0).toFixed(2)}  similar text (suggestion)`;
  if (l.basis === 'text') {
    const t = (l.evidence[0] ?? {}) as { commit?: string; date?: string; subject?: string; matched?: string };
    return `${col('code')}text  ${plural(l.score ?? 0, 'commit')} changed ${clip(t.matched ?? '', 40)}; ${t.commit ?? ''} ${t.date ?? ''} ${clip(t.subject ?? '', 60)}`;
  }
  const top = (l.evidence[0] ?? {}) as { commit?: string; date?: string; subject?: string; files?: Array<{ file: string; df: number }> };
  const commit = `${top.commit ?? ''} ${top.date ?? ''} ${clip(top.subject ?? '', 60)}`;
  if (l.basis === 'blame') return `${col('code')}blame ${plural(l.score ?? 0, 'line')}; ${commit}`;
  const f = top.files ?? [];
  const shares = f.length ? `shares ${posix.basename(f[0].file)} (${plural(f[0].df, 'commit')})${f.length > 1 ? ` + ${f.length - 1} more` : ''}; ` : '';
  return `${col('code')}${(l.score ?? 0).toFixed(1)}  ${shares}${commit}`;
}

/** The text shape of links 7 (CLI, the skill's summary to a person). */
export function formatRelatedText(r: RelatedResult): string {
  const s = r.subject;
  const lines: string[] = [];
  if (s.issue_ref) lines.push(`Related to ${s.issue_ref}${s.title ? ` "${s.title}"` : ''}${s.status ? ` (${s.status})` : ''}`);
  else if (s.text !== undefined) lines.push(`Related to text "${clip(s.text, 80)}"`);
  else if (s.chunk) lines.push(`Related to chunk ${s.chunk.id} ${s.chunk.category} "${clip(s.chunk.summary, 60)}"`);
  else if (s.paths?.length) lines.push(`Related to ${s.paths.join(', ')}`);
  else lines.push(`Related to commit ${s.commit ?? ''}`);
  const groups = new Map<string, RelatedLink[]>();
  for (const l of r.links) groups.set(l.ref, [...(groups.get(l.ref) ?? []), l]);
  if (!groups.size) lines.push('  No related beads found.');
  for (const [ref, items] of groups) {
    lines.push(`  ${ref} ${items[0].title} (${items[0].status})`);
    for (const l of items) lines.push(`    ${itemText(l)}`);
  }
  if (r.commits_without_bead.length) {
    lines.push(`  Earlier commits with no bead: ${r.commits_without_bead.map(c => `${c.commit} ${c.date} ${clip(c.subject, 60)} (${c.basis === 'blame' ? `blame ${c.score}` : c.basis === 'text' ? `text ${clip(c.matched ?? '', 30)}` : c.score.toFixed(1)})`).join('; ')}`);
  }
  if (r.chunks?.length) lines.push(`  Chunks: ${r.chunks.map(c => `${c.id.slice(0, 8)} ${c.category} "${clip(c.summary, 60)}" (${c.similarity.toFixed(2)}${c.beads.length ? `; ${c.beads.join(', ')}` : ''})`).join('; ')}`);
  for (const v of r.rejected ?? []) lines.push(`  Rejected (hidden): ${v.ref} by ${v.by} ${(v.at ?? '').slice(0, 10)}: ${v.note}`);
  const tail: string[] = [];
  if (r.missing.length) tail.push(`Missing: ${r.missing.map(m => m.replace(/^([a-z]+): (.*)$/s, '$1 ($2)')).join('; ')}.`);
  if (r.hidden_rejected) tail.push(`${plural(r.hidden_rejected, 'rejected link')} hidden.`);
  if (tail.length) lines.push(`  ${tail.join(' ')}`);
  return `${lines.join('\n')}\n`;
}

export interface PathLinks {
  files: Array<{ file: string; history: boolean; beads: Array<{ ref: string; title: string; status: string; score: number; newest: number; commits: number; files: number }> }>;
  missing: string[];
}

/** `kg links --path` (consult-push R-1): one list per file, score with 3 decimals, or one of the two empty lines. */
export function formatPathLinks(r: PathLinks): string {
  const lines: string[] = [];
  for (const f of r.files) {
    if (!f.history) { lines.push(`no git history for ${f.file}`); continue; }
    if (!f.beads.length) { lines.push(`no linked beads for ${f.file}`); continue; }
    lines.push(`Related to ${f.file}`);
    for (const b of f.beads) lines.push(`  ${b.ref} ${b.title} (${b.status})  ${b.score.toFixed(3)}  ${plural(b.commits, 'commit')} of ${plural(b.files, 'file')}`);
  }
  if (r.missing.length) lines.push(`Missing: ${r.missing.map(m => m.replace(/^([a-z]+): (.*)$/s, '$1 ($2)')).join('; ')}.`);
  return `${lines.join('\n')}\n`;
}

/** Workflow-tools 6.2 (W2): the prime line of a bead's files; '' when there is nothing to show. */
export function filesPrimeLine(ref: string, paths: string[], missing?: string): string {
  if (missing) return `Files of ${ref}: not checked (${missing.replace(/^code: /, '')})`;
  if (!paths.length) return '';
  const more = paths.length - 8;
  return `Files of ${ref}: ${paths.slice(0, 8).join(', ')}${more > 0 ? ` (+${more} more: issue_show)` : ''}`;
}

/** Links 7.4: where the full list is. */
export function fullListPrimeLine(ref: string): string {
  return `Full list: kg links ${ref}`;
}
