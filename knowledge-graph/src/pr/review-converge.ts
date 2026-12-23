/**
 * The pure rules of a re-review (Epic knowle-t9aqmft): which lines changed, where a finding's quoted passage sits, which
 * earlier findings get a P-number, whether the author is done and the Converged line. No I/O, prints nothing; the
 * review run (agent-review.ts) reads the earlier record, writes the two files and stores the result.
 */

export interface ConvFinding { severity: string; title: string; evidence: string; expected: string; actual: string; counted?: boolean; carried?: boolean; answer?: string; kept_open_with?: string; id?: string; ruled?: string }
export interface Changes { changed: { line: number; text: string }[]; removed: string[] }
export interface Judgement { id: string; verdict: 'fixed' | 'open' | 'withdrawn' | 'ruled'; reason: string }

/** Severities from MEDIUM up: the findings a P-number can name (LOW never). */
const MEDIUM_UP = new Set(['blocker', 'high', 'medium']);
const BLOCKING = new Set(['blocker', 'high']);
const MIN_PASSAGE = 12;

const trimmed = (text: string): string[] => text.replace(/\r\n/g, '\n').split('\n').map(l => l.trim());
const collapse = (s: string): string => s.replace(/\s+/g, ' ').trim();

/**
 * Lines compared after trimming both ends. A new line is unchanged when its trimmed form equals the trimmed form of some earlier
 * line (a moved line is unchanged; a line that is only part of a longer earlier line is changed); a removed line is an earlier
 * line that equals no new line. Blank lines are never listed. Line numbers are 1-based in the new text.
 */
export function diffLines(oldText: string, newText: string): Changes {
  const before = trimmed(oldText);
  const after = trimmed(newText);
  const oldSet = new Set(before.filter(Boolean));
  const newSet = new Set(after.filter(Boolean));
  return {
    changed: after.flatMap((text, i) => (text && !oldSet.has(text) ? [{ line: i + 1, text }] : [])),
    removed: before.filter(l => l && !newSet.has(l)),
  };
}

/** The pieces of evidence between a pair of double quotes (straight or curly), marks paired left to right; an unpaired last mark is ignored. */
export function quotedPassages(evidence: string): string[] {
  const marks: number[] = [];
  for (let i = 0; i < evidence.length; i++) if (evidence[i] === '"' || evidence[i] === '“' || evidence[i] === '”') marks.push(i);
  const out: string[] = [];
  for (let k = 0; k + 1 < marks.length; k += 2) out.push(collapse(evidence.slice(marks[k] + 1, marks[k + 1])));
  return out;
}

/**
 * Is every quoted passage of this evidence unchanged in the new text? True only when there is at least one passage of 12 or
 * more characters, each occurs in the new text only inside unchanged lines (every place) and in no removed line; a paraphrase
 * found nowhere, no quote or only short passages are not unchanged.
 */
export function passagesUnchanged(evidence: string, newText: string, ch: Changes): boolean {
  const passages = quotedPassages(evidence).filter(p => p.length >= MIN_PASSAGE);
  if (!passages.length) return false;
  // the new text as the passages are compared with it: one space between lines, and the range of each changed line in it
  const changedLines = new Set(ch.changed.map(c => c.line));
  let hay = '';
  const ranges: Array<[number, number]> = [];
  trimmed(newText).forEach((l, i) => {
    const c = collapse(l);
    if (!c) return;
    if (hay) hay += ' ';
    if (changedLines.has(i + 1)) ranges.push([hay.length, hay.length + c.length]);
    hay += c;
  });
  const removed = ch.removed.map(collapse).join(' ');
  for (const p of passages) {
    if (removed.includes(p)) return false;
    let at = hay.indexOf(p);
    if (at < 0) return false;
    for (; at >= 0; at = hay.indexOf(p, at + 1)) if (ranges.some(([s, e]) => at < e && at + p.length > s)) return false;
  }
  return true;
}

/** Does a new finding count? A BLOCKER or HIGH always does; a MEDIUM or LOW does not only when its passages are unchanged (`passagesUnchanged`). */
export function countsAsNew(f: { severity: string; evidence: string }, newText: string, ch: Changes): boolean {
  return BLOCKING.has(f.severity) || !passagesUnchanged(f.evidence, newText, ch);
}

/**
 * A dispute (an earlier finding the reviewer kept open while reading an answer) the reviewer is not asked about again: the
 * answer it would read now equals the one it kept it open with and its quoted passages are unchanged.
 */
export function isSkippedDispute(f: ConvFinding, answerNow: string | undefined, newText: string, ch: Changes): boolean {
  return f.kept_open_with !== undefined && answerNow === f.kept_open_with && passagesUnchanged(f.evidence, newText, ch);
}

const RANK: Record<string, number> = { blocker: 3, high: 2, medium: 1, low: 0 };

/**
 * The P-number of the skipped dispute a new finding repeats: it quotes a passage (12 or more characters) equal to one of the
 * dispute's and its severity is not above the dispute's (PB-1: a more severe one is a new finding). Null when none.
 */
export function repeatOf(f: { severity: string; evidence: string }, disputes: Array<{ id: string; f: ConvFinding }>): string | null {
  const mine = new Set(quotedPassages(f.evidence).filter(p => p.length >= MIN_PASSAGE));
  if (!mine.size) return null;
  for (const d of disputes) {
    if ((RANK[f.severity] ?? 0) > (RANK[d.f.severity] ?? 0)) continue;
    if (quotedPassages(d.f.evidence).some(p => mine.has(p))) return d.id;
  }
  return null;
}

/** The earlier findings that get P-numbers (BR-13): carried ones first, then counted new ones; MEDIUM and above only. */
export function pickEarlier<T extends ConvFinding>(findings: T[]): T[] {
  const up = findings.filter(f => MEDIUM_UP.has(f.severity));
  return [...up.filter(f => f.carried), ...up.filter(f => !f.carried && f.counted !== false)];
}

export const pNumber = (i: number): string => `P${i + 1}`;

/** The P-number of the i-th picked earlier finding: the one it was given, else its position (a record written before ids). */
export const idOf = (f: ConvFinding, i: number): string => f.id ?? pNumber(i);

const numberOf = (id: string | undefined): number => Number(/^P(\d+)$/.exec(id ?? '')?.[1] ?? 0);

/**
 * The ids of the findings a record holds, in the order `pickEarlier` lists them (BR-1, BR-2): a picked finding keeps the id it
 * has; every other one gets the next number above `base` (the earlier record's `last_id`, else the highest earlier id, else 0)
 * in list order, on the objects themselves. Returns `last_id`: the highest number given so far in the history.
 */
export function assignIds<T extends ConvFinding>(findings: T[], earlierIds: string[], lastId: number | undefined): number {
  let next = lastId ?? Math.max(0, ...earlierIds.map(numberOf));
  const picked = new Set(pickEarlier(findings));
  // in place: the review run keeps finding objects as the keys of its printing marks
  for (const f of findings) if (picked.has(f) && f.id === undefined) f.id = `P${++next}`;
  return Math.max(next, lastId ?? 0, ...earlierIds.map(numberOf));
}

/** The answer a picked finding carries into this run: a new `--answer` for its P-number, else the one it already holds. */
export const answerFor = (f: ConvFinding, id: string, answers: Record<string, string>): string | undefined => answers[id] || f.answer || undefined;

/**
 * PREVIOUS_REVIEW.md: one block per picked finding with its answer (a skipped dispute or a ruled finding is left out, the others keep
 * their numbers), or `None.`. `ids` are the P-numbers of the picked findings; `shown` is the answer text to print (default: `answerFor`).
 */
export function buildPreviousReview(picked: ConvFinding[], answers: Record<string, string>, none: string, skip: ReadonlySet<number> = new Set(), ids?: string[], shown?: (f: ConvFinding, id: string) => string | undefined): string {
  const blocks = picked.flatMap((f, i) => {
    if (skip.has(i)) return [];
    const id = ids?.[i] ?? pNumber(i);
    const a = shown ? shown(f, id) : answerFor(f, id, answers);
    return [[`## ${id} [${f.severity.toUpperCase()}] ${f.title}`, `Quoted: ${f.evidence || '-'}`, `Should say: ${f.expected || '-'}`, ...(a ? [`Author's answer: ${a}`] : [])].join('\n')];
  });
  if (!blocks.length) return `${none}\n`;
  return `# Earlier findings\n\n${blocks.join('\n\n')}\n`;
}

/** CHANGES.md: the changed lines with their numbers in the new text, then the removed lines; `No lines changed.` when both are empty. */
export function buildChanges(ch: Changes, none: string): string {
  if (!ch.changed.length && !ch.removed.length) return 'No lines changed.\n';
  const changed = ch.changed.length ? ch.changed.map(c => `- line ${c.line}: ${c.text}`).join('\n') : none;
  const removed = ch.removed.length ? ch.removed.map(r => `- ${r}`).join('\n') : none;
  return `# Changed lines (numbers are lines of the new text)\n${changed}\n\n# Removed lines (earlier lines that no longer occur)\n${removed}\n`;
}

export interface ConvergeInput {
  status: string;
  /** Why this run is a first review, or null for a re-review. */
  firstReason: string | null;
  judgements: Judgement[];
  /** The new findings, each with its counted mark. */
  newFindings: Array<{ severity: string; counted: boolean }>;
  changedLines: number;
  /** How many of the open judgements are disputes not asked again. */
  disputed?: number;
  /** The P-numbers the next run will list (carried first, then counted new). */
  nextIds: string[];
  /** The command to run again. */
  rerun: string;
  /** At or past the cap with a MEDIUM listed: the P-number of the first MEDIUM, which `next:` offers to rule (BR-7). */
  ruleId?: string;
  /** The reviewer's word for the MEDIUM severity (from the roles file), for the first-review line. */
  mediumWord: string;
}

/** The first-review reason when the source simply has no earlier record; a Converged: yes line leaves it out. */
export const NO_EARLIER_REVIEW = 'no earlier review of this source';

const plural = (n: number, word: string): string => `${n} ${word}`;
const bySeverity = (fs: Array<{ severity: string }>): string => ['blocker', 'high', 'medium'].map(s => [s, fs.filter(f => f.severity === s).length] as const).filter(([, n]) => n).map(([s, n]) => `${n} ${s}`).join(', ');

/** Converged (BR-7) and the line the command prints (BR-8, BR-10). */
export function convergence(i: ConvergeInput): { converged: boolean; line: string } {
  const countedUp = i.newFindings.filter(f => f.counted && MEDIUM_UP.has(f.severity));
  const disputed = i.disputed ?? 0;
  const open = i.judgements.filter(j => j.verdict === 'open').length - disputed;
  const converged = i.status === 'pass' && open === 0 && disputed === 0 && countedUp.length === 0;
  const word = converged ? 'yes' : 'no';
  const rule = i.ruleId ? `, or rule a ${i.mediumWord.toUpperCase()} one (--rule ${i.ruleId}=<decision id>)` : '';
  const next = converged ? '' : ` | next: ${i.nextIds.length ? `fix or answer ${i.nextIds.length === 1 ? i.nextIds[0] : `${i.nextIds.slice(0, -1).join(', ')} and ${i.nextIds[i.nextIds.length - 1]}`} (--answer ${i.nextIds[0]}=TEXT)${rule}, then ` : ''}${i.rerun}`;
  if (i.firstReason !== null) {
    const parts = converged ? [...(i.firstReason === NO_EARLIER_REVIEW ? [] : [i.firstReason]), `no finding at ${i.mediumWord} or above`] : [i.firstReason, ...(countedUp.length ? [bySeverity(countedUp)] : []), ...(i.status !== 'pass' ? [`status ${i.status}`] : [])];
    return { converged, line: `Converged: ${word} (first review: ${parts.join('; ')})${next}` };
  }
  const count = (v: string): number => i.judgements.filter(j => j.verdict === v).length;
  const earlier = [['fixed', count('fixed')], ['withdrawn', count('withdrawn')], ['ruled', count('ruled')], ['open', open], ['disputed', disputed]].filter(([, n]) => n).map(([w, n]) => plural(n as number, w as string)).join(', ');
  const parts = [`earlier review: ${earlier || 'nothing to judge'}`, ...(countedUp.length ? [`new: ${bySeverity(countedUp)}`] : []), ...(i.changedLines ? [`${i.changedLines} changed line${i.changedLines === 1 ? '' : 's'}`] : [])];
  return { converged, line: `Converged: ${word} (${parts.join('; ')})${next}` };
}
