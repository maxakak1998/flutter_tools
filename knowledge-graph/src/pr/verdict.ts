/**
 * A Validation answer read through the step prompt's `output` roles (spec 7.7, 10 step 5, 11.3) and the
 * tightened status. Every heading, prefix and word comes from the roles (PR5); the answer is found at its
 * first declared heading, so a launcher's notices in front of it are ignored (14.8). No I/O, prints nothing.
 */
import type { OutputDecl } from './templates.js';
import { splitRow } from './roles-parse.js';

export interface VerdictRow { id: string | null; text: string; result: string; reason: string }
export interface VerdictIssue { severity: string; title: string; evidence: string; expected: string; actual: string }
export interface ParsedValidation {
  ok: boolean; problems: string[]; text: string; model_status: string;
  requirements: VerdictRow[]; issues: VerdictIssue[]; missing_evidence: string[];
  /** The optional earlier-findings section of a re-review: one verdict per P-number the answer names (Epic knowle-t9aqmft). */
  earlier?: EarlierVerdict[];
}
export interface EarlierVerdict { id: string; verdict: 'fixed' | 'open' | 'withdrawn'; reason: string }

const clean = (s: string): string => s.replace(/[*`]/g, '').trim();
const EARLIER_LINE = /^(?:-\s*)?\[?(P\d+)\]?[\s:]+([A-Za-z_]+)\b[\s:]*(.*)$/;
const LEADING_ID = /^\[?([A-Z]+-\d+(?:\.\d+)?)\]?(?![\w.-])/;
const SEPARATOR = /^:?-+:?$/;

export function parseValidation(raw: string, out: OutputDecl, requiredIds: string[] = []): ParsedValidation {
  const problems: string[] = [];
  const headings = [out.verdict?.heading, out.requirement_table?.heading, out.issues?.heading, out.missing_evidence?.heading, out.summary?.heading]
    .filter((h): h is string => !!h);
  const earlierHeading = out.earlier?.heading;
  // the optional section is never required, but it ends the section before it
  const ends = earlierHeading ? [...headings, earlierHeading] : headings;
  const all = raw.replace(/\r\n/g, '\n').split('\n');
  const start = all.findIndex(l => headings.includes(l.trim()));
  if (start < 0) return { ok: false, problems: ['no declared heading of the answer was found'], text: '', model_status: '', requirements: [], issues: [], missing_evidence: [] };
  const lines = all.slice(start);
  const hits = (h: string): number[] => lines.flatMap((l, i) => (l.trim() === h ? [i] : []));
  if (earlierHeading && hits(earlierHeading).length > 1) problems.push(`heading "${earlierHeading}" occurs ${hits(earlierHeading).length} times`);
  for (const h of headings) { const n = hits(h).length; if (n !== 1) problems.push(n ? `heading "${h}" occurs ${n} times` : `heading "${h}" is missing`); }
  const body = (h: string | undefined): string[] => {
    const i = h ? hits(h)[0] : undefined;
    if (i === undefined) return [];
    const rest = lines.slice(i + 1);
    const end = rest.findIndex(l => ends.includes(l.trim()));
    return end < 0 ? rest : rest.slice(0, end);
  };

  let model_status = '';
  const v = out.verdict;
  if (v) {
    const st = body(v.heading).filter(l => l.trim().startsWith(v.line_prefix));
    if (st.length !== 1) problems.push(st.length ? 'the status line is repeated' : 'the status line is missing');
    else {
      const word = clean(st[0].trim().slice(v.line_prefix.length));
      const key = Object.entries(v.words).find(([, w]) => w === word)?.[0];
      if (key) model_status = key;
      else problems.push(`status "${word}" is not one of ${Object.values(v.words).join(', ')}`);
    }
  }

  const requirements: VerdictRow[] = [];
  const t = out.requirement_table;
  if (t) {
    const rows = body(t.heading).filter(l => l.trim().startsWith('|'));
    const header = rows.length ? splitRow(rows[0]).map(clean) : [];
    const col = (role: string): number => { const h = t.columns.find(c => c.role === role)?.header; return h === undefined ? -1 : header.indexOf(h); };
    const [ci, cr, cw] = [col('requirement'), col('result'), col('reason')];
    if (ci < 0 || cr < 0) problems.push('the requirement table has no header row with the declared columns');
    else for (const line of rows.slice(1)) {
      const cells = splitRow(line);
      if (cells.every(c => SEPARATOR.test(c.trim()))) continue;
      const text = clean(cells[ci] ?? '');
      const word = clean(cells[cr] ?? '');
      const key = Object.entries(t.result_words).find(([, w]) => w === word)?.[0];
      if (!key) { problems.push(`row "${text}": result "${word}" is not one of ${Object.values(t.result_words).join(', ')}`); continue; }
      requirements.push({ id: LEADING_ID.exec(text)?.[1] ?? null, text, result: key, reason: cw >= 0 ? clean(cells[cw] ?? '') : '' });
    }
    for (const id of requiredIds) if (!requirements.some(r => r.id === id)) problems.push(`requirement ${id} has no row`);
  }

  const issues: VerdictIssue[] = [];
  const is = out.issues;
  // A part (Evidence, Expected, Actual) keeps the lines after it until a blank line, a finding, a part or a heading.
  let open: { issue: VerdictIssue; role: string } | null = null;
  if (is) for (const line of body(is.heading)) {
    const trimmed = line.trim();
    const l = trimmed.replace(/^-\s+/, '* ');
    const field = is.fields.find(f => l.startsWith(f.line_prefix));
    if (field) {
      const last = issues[issues.length - 1];
      open = last ? { issue: last, role: field.role } : null;
      if (open) (last as unknown as Record<string, string>)[field.role] = l.slice(field.line_prefix.length).trim();
      continue;
    }
    const m = /^\*\s+\**\[([^\]]+)\]\**\s*(.*)$/.exec(l);
    if (m) {
      open = null;
      const sev = is.severities.find(s => s.word === clean(m[1]));
      if (!sev) { problems.push(`issue severity "${m[1]}" is not one of ${is.severities.map(s => s.word).join(', ')}`); continue; }
      issues.push({ severity: sev.key, title: m[2].replace(/\*/g, '').trim(), evidence: '', expected: '', actual: '' });
      continue;
    }
    if (!trimmed || trimmed.startsWith('#')) { open = null; continue; }
    if (open) { const rec = open.issue as unknown as Record<string, string>; rec[open.role] = `${rec[open.role]}\n${trimmed}`; }
  }

  const me = out.missing_evidence;
  const noneWord = (x: string): string => x.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const missing_evidence = me
    ? body(me.heading).map(l => l.trim()).filter(l => /^[-*]\s/.test(l)).map(l => l.replace(/^[-*]\s+/, '').trim())
      .filter(x => x && !(me.none_text !== undefined && noneWord(x) === noneWord(me.none_text)))
    : [];
  const earlier: EarlierVerdict[] = [];
  const e = out.earlier;
  if (e && hits(e.heading).length) for (const line of body(e.heading)) {
    const m = EARLIER_LINE.exec(clean(line).replace(/^\s*\*\s*/, ''));
    if (!m) continue;
    const key = Object.entries(e.words).find(([, w]) => w === m[2])?.[0];
    earlier.push({ id: m[1], verdict: (key as EarlierVerdict['verdict'] | undefined) ?? 'open', reason: m[3].trim() });
  }
  return { ok: problems.length === 0, problems, text: lines.join('\n').trimEnd(), model_status, requirements, issues, missing_evidence, earlier };
}

/** Spec 7.7: fail on a fail status, row or blocking issue; else needs_review on a not_proven row or missing evidence; never looser than the model. */
export function tighten(p: Pick<ParsedValidation, 'model_status' | 'requirements' | 'issues' | 'missing_evidence'> & { earlier?: EarlierVerdict[] }, out: OutputDecl, earlier: Array<{ id: string; severity: string }> = []): 'pass' | 'fail' | 'needs_review' {
  const blocking = new Set((out.issues?.severities ?? []).filter(s => s.blocking).map(s => s.key));
  // an earlier BLOCKER or HIGH that is not judged FIXED or WITHDRAWN (an unanswered number counts as OPEN) fails as if raised again
  const stillOpen = earlier.some(f => blocking.has(f.severity) && !['fixed', 'withdrawn'].includes(p.earlier?.find(x => x.id === f.id)?.verdict ?? 'open'));
  if (stillOpen || p.model_status === 'fail' || p.requirements.some(r => r.result === 'fail') || p.issues.some(i => blocking.has(i.severity))) return 'fail';
  if (p.model_status === 'needs_review' || p.requirements.some(r => r.result === 'not_proven') || p.missing_evidence.length > 0) return 'needs_review';
  return 'pass';
}
