#!/usr/bin/env npx tsx
/**
 * Read-only measurement of the review records (decision 42adf84b, item 18 of dogfood 9): how many rounds an Epic or an output
 * contract needed until its first converged review, how many findings each round counted, and how often a bead's first review
 * found MEDIUM-or-higher defects in a text a file review had already passed.
 *   bar (a): met at 2 or more such pairs. bar (b): met when a quarter or more of the texts needed more than 4 rounds.
 * Usage: npx tsx scripts/review-rounds-measure.ts   (run in a KG project; exit 0, also with no records)
 */
import { listRecords, type ReviewRecord } from '../src/pr/agent-review.js';
import { NO_EARLIER_REVIEW } from '../src/pr/review-converge.js';
import { discoverProject } from '../src/project.js';

export interface TextRounds { kind: string; source: string; rounds: number; open: boolean; perRound: string[] }
export interface Pair { source: string; bead: string; counted: number }
export interface Report { texts: TextRounds[]; skipped: number; pairs: Pair[]; barA: boolean; barB: boolean; over4: number }

const SEVERITIES = ['blocker', 'high', 'medium', 'low'];
const MEDIUM_UP = new Set(['blocker', 'high', 'medium']);
const sev = (f: { severity: string }): string => f.severity.toLowerCase();
const counted = (r: ReviewRecord) => r.findings.filter(f => f.counted !== false);
const dropTitle = (t: string): string => t.split('\n').slice(1).join('\n').trim();

function severityWords(r: ReviewRecord): string {
  const c = counted(r);
  const parts = SEVERITIES.map(s => [s, c.filter(f => sev(f) === s).length] as const).filter(([, n]) => n > 0).map(([s, n]) => `${n} ${s}`);
  return parts.length ? parts.join(', ') : 'none';
}

export function measure(records: ReviewRecord[]): Report {
  const usable = (r: ReviewRecord): boolean => (r.kind === 'epic' || r.kind === 'output') && r.status !== 'error' && typeof r.reviewed_text === 'string';
  const used = records.filter(usable);
  const skipped = records.length - used.length;
  const byText = new Map<string, ReviewRecord[]>();
  for (const r of used) { const k = `${r.kind}\0${r.source}`; byText.set(k, [...(byText.get(k) ?? []), r]); }
  const texts: TextRounds[] = [];
  for (const [k, list] of byText) {
    list.sort((a, b) => a.started_at.localeCompare(b.started_at));
    const conv = list.findIndex(r => r.converged === true);
    const upTo = conv >= 0 ? list.slice(0, conv + 1) : list;
    texts.push({ kind: k.split('\0')[0], source: k.split('\0')[1], rounds: upTo.length, open: conv < 0, perRound: upTo.map(severityWords) });
  }
  texts.sort((a, b) => `${a.kind} ${a.source}`.localeCompare(`${b.kind} ${b.source}`));
  const pairs: Pair[] = [];
  for (const b of used) {
    if (b.kind !== 'epic' || !b.source.startsWith('bead ') || b.first_review_reason !== NO_EARLIER_REVIEW) continue;
    const text = dropTitle(b.reviewed_text as string);
    const file = used.find(f => f.kind === 'epic' && !f.source.startsWith('bead ') && f.status === 'pass' && f.finished_at <= b.started_at && dropTitle(f.reviewed_text as string) === text);
    if (!file) continue;
    pairs.push({ source: file.source, bead: b.source, counted: counted(b).filter(f => MEDIUM_UP.has(sev(f))).length });
  }
  const hit = pairs.filter(p => p.counted > 0).length;
  const over4 = texts.filter(t => t.rounds > 4).length;
  return { texts, skipped, pairs, over4, barA: hit >= 2, barB: texts.length > 0 && over4 * 4 >= texts.length };
}

export function formatReport(r: Report): string {
  const out: string[] = [];
  for (const t of r.texts) out.push(`${t.kind} ${t.source}: ${t.rounds} rounds${t.open ? ' (open)' : ''} | ${t.perRound.map((w, i) => `r${i + 1}: ${w}`).join('; ')}`);
  for (const p of r.pairs) out.push(`pair: ${p.bead} after ${p.source}: ${p.counted} counted MEDIUM or higher`);
  out.push(`skipped: ${r.skipped} records (no reviewed_text, an error or a coverage record)`);
  const hit = r.pairs.filter(p => p.counted > 0).length;
  out.push(`bar (a): ${r.barA ? 'met' : 'not met'} (${hit} pairs with a counted MEDIUM or higher)`);
  out.push(`bar (b): ${r.barB ? 'met' : 'not met'} (${r.over4} of ${r.texts.length} texts over 4 rounds)`);
  return out.join('\n');
}

if (process.argv[1] && process.argv[1].endsWith('review-rounds-measure.ts')) {
  const project = discoverProject(process.cwd(), true);
  console.log(formatReport(measure(project ? listRecords(project.kgDir) : [])));
}
