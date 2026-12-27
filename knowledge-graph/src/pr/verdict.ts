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
/** An issue line: a severity in brackets, with no letter, quote, bar or other bracket before it. */
const ISSUE_LINE = /^[^\p{L}"'“”‘’„‚«»‹›`|[\]]*(`*)\[([^\]]+)\]\1\**\s*(.*)$/u;
const LIST_MARK = /^(?:[-*]|\d+[.)]|\(\d+\))\s+/;
const SEPARATOR = /^:?-+:?$/;

const tokens = (s: string): string => ` ${s.replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
const words = (s: string): string => tokens(s).toLowerCase();
/** Text between backticks or double quotes. */
const QUOTED = /(`+)(?:(?!\1).)+\1|"[^"]*"|„[^“”]*[“”]|“[^”]*”|«[^»]*»/g;
/** Hyphens join words; the longer dashes separate them. */
const HYPHENATED = /[\p{L}\p{N}]+(?:[-\u2010\u2011][\p{L}\p{N}]+)+/gu;
/** A severity joined by a hyphen to a word that is none ("high-level") is another word; `q` stands where it was. A severity or a number joined to it is not. */
function withoutJoined(s: string, declared: string[]): string {
  const is = (x: string): boolean => declared.some(w => words(x) === words(w));
  return s.replace(HYPHENATED, t => (!is(t) && t.split(/[-\u2010\u2011]/).some(p => /\p{L}/u.test(p) && !is(p)) ? ' q ' : t));
}
/** Whether bracket text names a severity: written as declared it counts joined or not. */
function namesOne(s: string, declared: string[]): boolean {
  return declared.some(w => tokens(s).includes(tokens(w)) || words(withoutJoined(s, declared)).includes(words(w)));
}
/** A line outside a title or a part that names a severity in brackets, or starts with one; text in backticks or double quotes is a quotation. */
function namesSeverity(line: string, declared: string[]): boolean {
  const own = line.replace(QUOTED, ' q '); // a word stays where the quotation stood: what follows it does not start the line
  if ([...own.matchAll(/\[([^\]]+)\]/g)].some(m => namesOne(m[1], declared))) return true;
  // the declared word itself, or the word in another case when a colon, a dash or the line's end follows ("Low risk overall." is a sentence)
  const start = withoutJoined(own, declared).replace(/^[^\p{L}]+/u, '');
  return declared.some(w => {
    const rest = start.slice(w.length).replace(/^(?:[-\u2010\u2011][\p{L}\p{N}]+)+/u, ''); // what is still joined is a severity or a number
    return start.startsWith(w) ? !/^[\p{L}\p{N}]/u.test(rest) : start.toLowerCase().startsWith(w.toLowerCase()) && /^[*_)\s]*(?::|[\p{Pd}\u2212]\s|$)/u.test(rest);
  });
}

/** The headings every answer must hold. */
export function answerHeadings(out: OutputDecl): string[] {
  return [out.verdict?.heading, out.requirement_table?.heading, out.issues?.heading, out.missing_evidence?.heading, out.summary?.heading]
    .filter((h): h is string => !!h);
}

export function parseValidation(raw: string, out: OutputDecl, requiredIds: string[] = []): ParsedValidation {
  const problems: string[] = [];
  const headings = answerHeadings(out);
  const earlierHeading = out.earlier?.heading;
  // an optional section is never required, but it ends the section before it
  const ends = [...headings, ...[earlierHeading, out.effects?.heading].filter((h): h is string => !!h)];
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
  const noneWord = (x: string): string => x.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const sevWords = (is?.severities ?? []).map(s => s.word);
  const unread: string[] = []; // lines that belong to an issue kg cannot read
  let none = false;
  // A part (Evidence, Expected, Actual) keeps the lines after it until a blank line, a finding, a part or a heading.
  let open: { issue: VerdictIssue; role: string } | null = null;
  if (is) for (const line of body(is.heading)) {
    const trimmed = line.trim();
    const l = trimmed.replace(/^-\s+/, '* ');
    const field = is.fields.find(f => l.startsWith(f.line_prefix));
    if (field) {
      const last = issues[issues.length - 1];
      if (!last) unread.push(trimmed);
      open = last ? { issue: last, role: field.role } : null;
      // a part named again in the same issue goes on below what stands there
      if (open) { const rec = last as unknown as Record<string, string>; rec[field.role] = [rec[field.role], l.slice(field.line_prefix.length).trim()].filter(Boolean).join('\n'); }
      continue;
    }
    const m = ISSUE_LINE.exec(l);
    const sev = m && is.severities.find(s => s.word === clean(m[2]));
    if (m && (sev || /^\*\s+[*_]*`*\[/.test(l) || namesOne(m[2], sevWords))) {
      open = null;
      if (!sev) { unread.push(trimmed); continue; }
      issues.push({ severity: sev.key, title: m[3].replace(/\*/g, '').trim(), evidence: '', expected: '', actual: '' });
      continue;
    }
    if (namesSeverity(trimmed, sevWords)) unread.push(trimmed);
    const bare = trimmed.replace(/^[^\p{L}]+/u, '');
    if (is.none_text !== undefined && (bare.startsWith(is.none_text) || (bare && noneWord(bare) === noneWord(is.none_text)))) none = true;
    if (!trimmed || trimmed.startsWith('#')) { open = null; continue; }
    if (open) { const rec = open.issue as unknown as Record<string, string>; rec[open.role] = `${rec[open.role]}\n${trimmed}`; }
  }

  if (is) {
    const form = `write each issue with its severity as "* [${sevWords.join('/')}] <issue>"`;
    if (unread.length) problems.push(`${unread.length} line(s) under "${is.heading}" belong to an issue that cannot be read, the first is ${JSON.stringify(unread[0].slice(0, 80))}; ${form}`);
    else if (hits(is.heading).length === 1 && !issues.length && !none && is.none_text !== undefined) problems.push(`"${is.heading}" holds neither an issue nor "${is.none_text}"; ${form}`);
  }

  const me = out.missing_evidence;
  const missing_evidence = me
    ? body(me.heading).map(l => l.trim()).filter(l => LIST_MARK.test(l)).map(l => l.replace(LIST_MARK, '').trim())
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

/** The front text of a passed row kg turned into not_proven (knowle-nj1tn3i): it names no fault the checker found. */
export const NO_PLACE = 'kg: names no place that was read; ';

/** What a passed requirement may point at. Paths are written from the repository's top. */
export interface Places {
  captureWords: string;
  /** The number of lines of a file of the sealed copy that comes from the commit; null when there is no such file. */
  files: Map<string, () => number>;
  /** The files the change deletes. */
  deleted: string[];
  /** The run logs and attached files copied for this run, as paths in the sealed copy. */
  captures: string[];
  /** The names of the packet files of the template set: a bare one of these is no place. */
  packetNames: string[];
}

/** Where a path may start in free text: the start, or after a space, a quote, a bracket or punctuation. */
const BOUNDARY = /[\s`'"()[\]{}<>,;:|=*]/;
/** The path text that ends at `end` and may be one of `paths`, whole or shortened from the left at a `/`. */
function pathsEndingAt(text: string, end: number, paths: Map<string, string[]>): string[] {
  for (let start = 0; start < end; start++) {
    if (start > 0 && !BOUNDARY.test(text[start - 1])) continue;
    const hit = paths.get(text.slice(start, end).replace(/^\.\//, ''));
    if (hit) return hit;
  }
  return [];
}
/** Each path and each of its forms shortened from the left at a `/`, mapped to the full paths it may mean. */
function shortForms(paths: Iterable<string>, packetNames: string[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const path of paths) {
    const parts = path.split('/');
    for (let i = 0; i < parts.length; i++) {
      const short = parts.slice(i).join('/');
      if (packetNames.includes(short)) continue;
      out.set(short, [...(out.get(short) ?? []), path]);
    }
  }
  return out;
}

/** A passed requirement stays when its reason names a place that exists; else it becomes not_proven. Other rows are unchanged. */
export function checkPlaces(rows: VerdictRow[], requiredIds: string[], p: Places): VerdictRow[] {
  const files = shortForms(p.files.keys(), p.packetNames);
  const deleted = shortForms(p.deleted, p.packetNames);
  const captures = shortForms(p.captures, p.packetNames);
  /** `path`, then optionally `:line` or `:line-line`, followed by no further part of a path. */
  const named = (reason: string, paths: Map<string, string[]>): boolean => [...reason.matchAll(/(?=$|[\s`'"()[\]{}<>,;|*]|[.:](?:\s|$|\d))/g)]
    .some(m => pathsEndingAt(reason, m.index, paths).length > 0);
  const readPlace = (reason: string): boolean => [...reason.matchAll(/:(\d+)(?:-(\d+))?/g)].some(m => {
    const first = Number(m[1]); const last = Number(m[2] ?? m[1]);
    return pathsEndingAt(reason, m.index, files).some(path => { const n = (p.files.get(path) as () => number)(); return first >= 1 && first <= last && last <= n; });
  });
  return rows.map(r => {
    if (r.result !== 'pass' || r.id === null || !requiredIds.includes(r.id)) return r;
    const ok = readPlace(r.reason) || named(r.reason, deleted) || (r.reason.toLowerCase().includes(p.captureWords.toLowerCase()) && named(r.reason, captures));
    return ok ? r : { ...r, result: 'not_proven', reason: `${NO_PLACE}${r.reason}` };
  });
}
