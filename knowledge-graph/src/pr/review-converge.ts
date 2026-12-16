/**
 * The pure rules of a re-review (Epic knowle-t9aqmft): which lines changed, where a finding's quoted passage sits, which
 * earlier findings get a P-number, whether the author is done and the Converged line. No I/O, prints nothing; the
 * review run (agent-review.ts) reads the earlier record, writes the two files and stores the result.
 */

export interface ConvFinding { severity: string; title: string; evidence: string; expected: string; actual: string; counted?: boolean; carried?: boolean }
export interface Changes { changed: { line: number; text: string }[]; removed: string[] }
export interface Judgement { id: string; verdict: 'fixed' | 'open' | 'withdrawn'; reason: string }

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
 * Does a new finding count? A BLOCKER or HIGH always does. A MEDIUM or LOW does not only when it has a passage of at least 12
 * characters and every such passage occurs in the new text only inside unchanged lines (every place) and in no removed line;
 * a paraphrase found nowhere, no quote or only short passages count.
 */
export function countsAsNew(f: { severity: string; evidence: string }, newText: string, ch: Changes): boolean {
  if (BLOCKING.has(f.severity)) return true;
  const passages = quotedPassages(f.evidence).filter(p => p.length >= MIN_PASSAGE);
  if (!passages.length) return true;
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
    if (removed.includes(p)) return true;
    let at = hay.indexOf(p);
    if (at < 0) return true;
    for (; at >= 0; at = hay.indexOf(p, at + 1)) if (ranges.some(([s, e]) => at < e && at + p.length > s)) return true;
  }
  return false;
}

/** The earlier findings that get P-numbers (BR-13): carried ones first, then counted new ones; MEDIUM and above only. */
export function pickEarlier<T extends ConvFinding>(findings: T[]): T[] {
  const up = findings.filter(f => MEDIUM_UP.has(f.severity));
  return [...up.filter(f => f.carried), ...up.filter(f => !f.carried && f.counted !== false)];
}

export const pNumber = (i: number): string => `P${i + 1}`;

/** PREVIOUS_REVIEW.md: one block per picked finding with its answer, or `None.`. */
export function buildPreviousReview(picked: ConvFinding[], answers: Record<string, string>, none: string): string {
  if (!picked.length) return `${none}\n`;
  const blocks = picked.map((f, i) => {
    const id = pNumber(i);
    return [`## ${id} [${f.severity.toUpperCase()}] ${f.title}`, `Quoted: ${f.evidence || '-'}`, `Should say: ${f.expected || '-'}`, ...(answers[id] ? [`Author's answer: ${answers[id]}`] : [])].join('\n');
  });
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
  /** The P-numbers the next run will list (carried first, then counted new). */
  nextIds: string[];
  /** The command to run again. */
  rerun: string;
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
  const open = i.judgements.filter(j => j.verdict === 'open').length;
  const converged = i.status === 'pass' && open === 0 && countedUp.length === 0;
  const word = converged ? 'yes' : 'no';
  const next = converged ? '' : ` | next: ${i.nextIds.length ? `fix or answer ${i.nextIds.length === 1 ? i.nextIds[0] : `${i.nextIds.slice(0, -1).join(', ')} and ${i.nextIds[i.nextIds.length - 1]}`}, then ` : ''}${i.rerun}`;
  if (i.firstReason !== null) {
    const parts = converged ? [...(i.firstReason === NO_EARLIER_REVIEW ? [] : [i.firstReason]), `no finding at ${i.mediumWord} or above`] : [i.firstReason, ...(countedUp.length ? [bySeverity(countedUp)] : []), ...(i.status !== 'pass' ? [`status ${i.status}`] : [])];
    return { converged, line: `Converged: ${word} (first review: ${parts.join('; ')})${next}` };
  }
  const count = (v: string): number => i.judgements.filter(j => j.verdict === v).length;
  const earlier = [['fixed', count('fixed')], ['withdrawn', count('withdrawn')], ['open', open]].filter(([, n]) => n).map(([w, n]) => plural(n as number, w as string)).join(', ');
  const parts = [`earlier review: ${earlier || 'nothing to judge'}`, ...(countedUp.length ? [`new: ${bySeverity(countedUp)}`] : []), ...(i.changedLines ? [`${i.changedLines} changed line${i.changedLines === 1 ? '' : 's'}`] : [])];
  return { converged, line: `Converged: ${word} (${parts.join('; ')})${next}` };
}
