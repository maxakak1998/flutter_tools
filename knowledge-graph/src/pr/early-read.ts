/**
 * The early read (knowle-lr1hpdx): the code check before any proof exists. Here: the section its question adds, the reader of
 * the table of kinds of input, the rule for what counts as a finding, the printed lines, and the result file. The file is
 * advice: no gate, lint, export or check reads it. The words a template declares come from the roles (PR5). Prints nothing.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from 'fs';
import { join } from 'path';
import { sha256Hex, type DiffHash } from './diff-hash.js';
import type { Effect } from './effects.js';
import { splitRow } from './roles-parse.js';
import type { Opened } from './packet-store.js';
import { fileDeclaring, type OutputDecl } from './templates.js';
import { answerHeadings, type VerdictIssue, type VerdictRow } from './verdict.js';

export const EARLY_FILE = 'EARLY_READ.md';
const SCHEMA = 'kg-early-read/1';
const KINDS_HEADING = '### Kinds of input';
const NEEDS_A_RUN = 'needs a run:';
const LINE_START = '<!-- kg early read ';
const LINE_END = ' -->';

/** The section the question adds; `notes` are the files of the set that hold the author's notes. */
export function earlySection(out: OutputDecl, notes: string[]): string {
  const words = out.requirement_table?.result_words ?? {};
  const absent = ['no captured runs', ...notes.map(n => `no ${n}.md`)];
  const named = absent.length > 1 ? `${absent.slice(0, -1).join(', ')} and ${absent[absent.length - 1]}` : absent[0];
  return `## Early read
This is an early read: it runs before the proofs are recorded, and the full check comes later. Judge the code and the tests of the change only. There are ${named}, so what the rules above say about them does not apply, and a missing run, capture or proof file is no finding. When only a run, a measurement or something outside the repository can show a requirement, its result is ${words.not_proven} and the reason starts with "${NEEDS_A_RUN}".
A requirement often holds for the example it names and breaks for another kind of input. So write this table too, before the required output, under the heading "${KINDS_HEADING}", with at least one row for each requirement:
   | Id | The kind of input or state | What the code does with it, as path:line | The test that covers it as path:line, or no test | holds or breaks |
   A kind is a group of inputs or states the code treats in its own way: for example empty, missing, an old format, several at once, two runs at the same time, another folder or a linked worktree, after a merge or a restart, stopped halfway. List the kinds the requirement names and the kinds the code can be given that it does not name, and follow each one through the code. The first word of the last cell is holds or breaks; write breaks only with the input that shows it, and use the word breaks in no cell that holds. A kind that holds in part is two rows. No cell is empty. A requirement with a kind that breaks is not ${words.pass}.`;
}

export interface Kind { id: string; kind: string; does: string; breaks: boolean }

const ROW_ID = /[A-Z]+-\d+(?:\.\d+)?/;
const FIRST_WORD = /^[^\p{L}]*(\p{L}+)/u;
const SAYS_BREAKS = /(?<!\p{L})breaks(?!\p{L})/iu;
const PIPE_IN_CODE = '\u0001';

/** A run of backticks up to the next run of the same length. */
const CODE_SPAN = /(`+)[\s\S]*?(?<!`)\1(?!`)/g;

/** A row's cells; a `|` between backticks splits no cell. */
function cellsOf(line: string): string[] {
  return splitRow(line.replace(CODE_SPAN, code => code.replace(/\|/g, PIPE_IN_CODE))).map(c => c.split(PIPE_IN_CODE).join('|'));
}

/**
 * The lines of an answer, each marked when it belongs to the table of kinds: from its heading up to the next line that
 * starts with `#` or is a heading the roles declare for the answer, which a project's templates may write without `#`.
 */
function kindLines(answer: string, out: OutputDecl): Array<{ line: string; inside: boolean }> {
  const ends = [...answerHeadings(out), ...(out.effects ? [out.effects.heading] : [])];
  let inside = false;
  return answer.split('\n').map(line => {
    const t = line.trim();
    if (t.startsWith('#') || ends.includes(t)) inside = t === KINDS_HEADING;
    return { line, inside };
  });
}

/**
 * The answer without the table of kinds: the readers of the required output and of the effect table must not take its
 * rows for theirs, wherever the AI program put it.
 */
export function withoutKinds(answer: string, out: OutputDecl): string {
  return kindLines(answer, out).filter(l => !l.inside).map(l => l.line).join('\n');
}

/**
 * The table of kinds: the lines that start with `|` under its heading, up to where `kindLines` ends it.
 * `problems`: each requirement with no row, and each of its rows that cannot be read. A row of another id is skipped.
 */
export function readKinds(answer: string, requiredIds: string[], out: OutputDecl): { kinds: Kind[]; problems: string[] } {
  const kinds: Kind[] = [];
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const { line: raw, inside } of kindLines(answer, out)) {
    const line = raw.trim();
    if (!inside || !line.startsWith('|')) continue;
    const cells = cellsOf(line);
    const id = ROW_ID.exec(cells[0])?.[0];
    if (!id || !requiredIds.includes(id)) continue;
    seen.add(id);
    const last = cells[cells.length - 1];
    const word = FIRST_WORD.exec(last)?.[1].toLowerCase();
    const breaks = word === 'breaks';
    if (cells.length >= 5 && cells.every(c => c) && (breaks || (word === 'holds' && !SAYS_BREAKS.test(last)))) kinds.push({ id, kind: cells[1], does: cells[2], breaks });
    else problems.push(`the table "${KINDS_HEADING}": a row of ${id} needs five cells, none empty, the last one starting with holds or breaks, and no "breaks" in a cell that holds`);
  }
  for (const id of requiredIds) if (!seen.has(id)) problems.push(`the table "${KINDS_HEADING}" has no row for ${id}`);
  return { kinds, problems };
}

export interface Answer {
  /** The rows as the AI program wrote them, and the same rows, in the same order, after holdBack and checkPlaces. */
  asked: VerdictRow[]; held: VerdictRow[];
  kinds: Kind[]; effects: Effect[]; broken: Set<string>; issues: VerdictIssue[];
}
export interface Findings {
  rows: Array<{ id: string; reason: string; breaks: Kind[] }>;
  faults: Array<{ level: string; title: string; blocking: boolean }>;
  left: string[];
  count: number;
}

const needsARun = (r: VerdictRow): boolean => r.reason.trim().toLowerCase().startsWith(NEEDS_A_RUN);

/** An answer that says it failed and names nothing that did: it cannot be read. */
export function namesNothing(a: { status: string; rows: VerdictRow[]; kinds: Kind[]; broken: Set<string>; issues: VerdictIssue[]; missing: string[] }): boolean {
  return a.status === 'fail' && a.rows.every(r => r.result === 'pass') && !a.kinds.some(k => k.breaks)
    && !a.broken.size && !a.issues.length && !a.missing.length;
}

/**
 * A finding: a requirement with a kind that breaks or a broken effect; a failed row of any id; a requirement not proven for
 * another reason than a run it needs; a fault of a blocking level. The status word of the answer does not count.
 */
export function findings(a: Answer, out: OutputDecl, requiredIds: string[]): Findings {
  const rows: Findings['rows'] = [];
  const left: string[] = [];
  a.held.forEach((r, i) => {
    const id = r.id ?? r.text;
    const required = requiredIds.includes(id);
    const breaks = a.kinds.filter(k => k.breaks && k.id === id);
    const hit = a.effects.filter(e => e.requirement === id && a.broken.has(e.number)).map(e => e.number);
    // each row that did not hold by itself is listed; a kind or an effect that breaks is a fact of the requirement, listed once
    const listed = rows.some(x => x.id === id);
    const own = r.result === 'fail' || (required && r.result === 'not_proven' && !needsARun(a.asked[i]));
    const counted = own || (required && !listed && (breaks.length > 0 || hit.length > 0));
    // holdBack names the effects in front of a passed row's reason only; the line of another row names them here
    const cause = hit.length && r.reason === a.asked[i].reason ? `kg: reported as broken: ${hit.join(', ')}; ` : '';
    if (counted) rows.push({ id, reason: `${cause}${r.reason}`, breaks: listed ? [] : breaks });
    else if (required && !listed && needsARun(a.asked[i]) && !left.includes(id)) left.push(id);
  });
  const faults = a.issues.map(f => {
    const s = out.issues?.severities.find(x => x.key === f.severity);
    return { level: s?.word ?? f.severity, title: f.title, blocking: !!s?.blocking };
  });
  return { rows, faults, left: left.filter(id => !rows.some(r => r.id === id)), count: rows.length + faults.filter(f => f.blocking).length };
}

export interface RunFacts { head: string; runner: string; model: string; seconds: number }

/** The lines the command prints; `path` is the result file. */
export function earlyLines(f: Findings, run: RunFacts, path: string): string[] {
  const found = f.count ? `${f.rows.length} requirement(s) and ${f.count - f.rows.length} fault(s) to look at` : 'nothing found';
  return [
    `early read of ${run.head.slice(0, 7)}: ${found}; runner ${run.runner}, model ${run.model}, ${run.seconds} s`,
    'it decides nothing: the full check still has to run (kg change gate)',
    ...f.rows.flatMap(r => [`  ${r.id}: ${r.reason}`, ...r.breaks.map(k => `    breaks: ${k.kind}: ${k.does}`)]),
    ...f.faults.map(x => `  [${x.level}] ${x.title}`),
    ...(f.left.length ? [`left for the proofs: ${f.left.join(', ')}`] : []),
    `wrote ${path}`,
  ];
}

export interface EarlyHeader extends RunFacts { schema: string; diff_hash: string; plan_hash: string; findings: number; left: string[]; at: string }

/** The plan an early read was made for: the bead's content hash and the text of the contract file. */
export function planHash(beadSha: string | null, contract: string): string {
  return sha256Hex(JSON.stringify([beadSha, contract]));
}

/** The plan hash of an opened packet, with its contract file as it is on disk now. */
export function openedPlanHash(o: Pick<Opened, 'set' | 'dir'>, beadSha: string | null): string {
  const name = fileDeclaring(o.set, 'requirements');
  const path = name ? join(o.dir, `${name}.md`) : '';
  return planHash(beadSha, path && existsSync(path) ? readFileSync(path, 'utf-8') : '');
}

/** The line of `kg change status` while the full check is still ahead: whether there is an early read, and whether it read this state. */
export function earlyStatusLine(h: EarlyHeader | null, diff: DiffHash, plan: string): string {
  if (!h) return 'early read: none yet | when the code of the last task is committed, before its proofs: kg change validate --early, in the background (a few minutes)';
  const found = h.findings ? `early read: ${h.findings} finding(s)` : 'early read: nothing found';
  return h.diff_hash === diff.hash && h.plan_hash === plan ? `${found}, for the present state` : `${found}, for an older state (${h.head.slice(0, 7)}) | to read again: kg change validate --early`;
}

/** Written whole or not at all: of two reads that overlap, the file is the one that was written last. */
export function writeEarlyRead(packetDir: string, header: Omit<EarlyHeader, 'schema'>, lines: string[], answer: string): void {
  const path = join(packetDir, EARLY_FILE);
  const temp = `${path}.${process.pid}.tmp`;
  // `>` is written as its JSON escape, so no text of the header can close the comment
  const json = JSON.stringify({ schema: SCHEMA, ...header }).replace(/>/g, '\\u003e');
  writeFileSync(temp, `${LINE_START}${json}${LINE_END}\n${lines.join('\n')}\n\n${answer.trimEnd()}\n`);
  renameSync(temp, path);
}

/** Line 1 of the result file; null when there is no file or its line cannot be read. */
export function readEarlyHeader(packetDir: string): EarlyHeader | null {
  const path = join(packetDir, EARLY_FILE);
  if (!existsSync(path)) return null;
  const line = readFileSync(path, 'utf-8').split('\n', 1)[0];
  if (!line.startsWith(LINE_START) || !line.endsWith(LINE_END)) return null;
  try {
    const h = JSON.parse(line.slice(LINE_START.length, -LINE_END.length)) as EarlyHeader;
    return h?.schema === SCHEMA && typeof h.head === 'string' && typeof h.findings === 'number' ? h : null;
  } catch { return null; }
}
