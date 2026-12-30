/**
 * The effect list of the code check (knowle-8jfznq8): the question of the first run, which sees no code; the reading of
 * its list; the reading of the table the check answers it with; and the rule that a broken effect does not stand beside
 * a passed requirement. The heading, the columns and the verdict words of the table come from the step prompt's roles (PR5).
 * No I/O, prints nothing.
 */
import { splitRow } from './roles-parse.js';
import type { OutputDecl } from './templates.js';
import type { VerdictRow } from './verdict.js';

export interface Effect { number: string; requirement: string; text: string }
export type EffectTable = NonNullable<OutputDecl['effects']>;

/** The question of the first run; `goal` and `contract` are the files the two names stand for, `texts` what the question of the check holds for them. */
export function effectsQuestion(goal: string, contract: string, texts: string): string {
  return `Below are the goal (${goal}) and the contract (${contract}) of a change to a program. You do not see the code.
List each single effect that the requirements [R-n] of ${contract} promise or forbid: something the program does or must not do (for example a message is sent, a row is written). Write one line for one effect. A sentence, a list or a bracket that names several effects gives one line for each. Keep the words of the requirement, and name the command, tool or state it holds for.
Leave out what another change, another branch or a person has to do, and statements about documents, tests or the change itself. When nothing is left of a requirement, write the one line R-n | none
Write only lines of this form and nothing else: R-n | effect

${texts}`;
}

/** `R-n | text`, with an optional list mark in front and brackets around the id. */
const LIST_LINE = /^\s*(?:(?:[-*+]|\d+[.)])\s+)?\[?\s*([A-Z]+-\d+)\s*\]?\s*\|(.*)$/;
const NO_EFFECT = /^none\.?$/i;

/** The numbered effects of a first answer, and the requirements that have no line at all. A line of an unknown id is skipped. */
export function readEffects(output: string, requiredIds: string[]): { effects: Effect[]; missing: string[] } {
  const seen = new Set<string>();
  const effects: Effect[] = [];
  for (const line of output.split(/\r?\n/)) {
    const m = LIST_LINE.exec(line);
    const text = m?.[2].trim();
    if (!m || !text || !requiredIds.includes(m[1])) continue;
    seen.add(m[1]);
    if (!NO_EFFECT.test(text)) effects.push({ number: `F-${effects.length + 1}`, requirement: m[1], text });
  }
  return { effects, missing: requiredIds.filter(id => !seen.has(id)) };
}

/** A cell without the marks that only dress its words. */
const plain = (cell: string): string => cell.replace(/[*_`]/g, '').trim();
/** The number a row is for; of two numbers in one cell only the first counts. */
const ROW_NUMBER = /^\[?(F-\d+)/;

/** The older form. Not broken: the none word, alone or followed by a reason that starts with `(`, `;`, `:` or `.`. */
function isNone(cell: string, word: string): boolean {
  return cell.toLowerCase().startsWith(word.toLowerCase()) && /^\s*(?:$|[(;:.])/.test(cell.slice(word.length));
}

/** What may stand around a verdict word: spaces, quotes and brackets of any kind, a full stop, an exclamation mark. */
const AROUND_WORD = /^[\s"'.!\p{Ps}\p{Pe}\p{Pi}\p{Pf}]+|[\s"'.!\p{Ps}\p{Pe}\p{Pi}\p{Pf}]+$/gu;

/** Whether a last cell breaks the effect; null when the declared words are in use and the cell is neither of them. */
function breaks(cell: string, table: EffectTable): boolean | null {
  if (!table.words) return !isNone(cell, table.none_word ?? '');
  const word = cell.replace(AROUND_WORD, '').toLowerCase();
  if (word === table.words.breaks.toLowerCase()) return true;
  return word === table.words.holds.toLowerCase() ? false : null;
}

/**
 * The table under its heading, up to the next heading of the answer: the numbers still to be answered, and the numbers
 * with a broken row. A full row has at least the declared columns and no empty cell; a `|` inside backticks is code and
 * splits no cell. With the declared words a number is also unanswered when one of its rows ends in another text
 * (`unread`), a broken row answers it (nothing more is asked about an effect that is broken), and a row with an odd number
 * of backticks is split at every `|`, because its code cannot be told apart.
 */
export function readEffectTable(answer: string, table: EffectTable, headings: string[], effects: Effect[]): { missing: string[]; broken: Set<string>; unread: string[] } {
  const full = new Set<string>();
  const broken = new Set<string>();
  const unread = new Set<string>();
  let inside = false;
  for (const line of answer.split('\n').map(l => l.trim())) {
    if (line === table.heading) inside = true;
    else if (headings.includes(line)) inside = false;
    if (!inside || !line.startsWith('|')) continue;
    const stray = table.words !== undefined && line.split('`').length % 2 === 0;
    const cells = splitRow(stray ? line : line.replace(/`[^`]*`/g, code => code.replace(/\|/g, ' ')));
    const number = ROW_NUMBER.exec(plain(cells[0]))?.[1];
    const last = plain(cells[cells.length - 1]);
    if (!number || cells.length < 2 || !last) continue;
    const verdict = breaks(last, table);
    if (verdict === null) { unread.add(number); continue; }
    if (verdict) broken.add(number);
    if (cells.length >= table.columns.length && cells.every(c => c)) full.add(number);
  }
  const answered = (n: string): boolean => (table.words && broken.has(n)) || (full.has(n) && !unread.has(n));
  const numbers = effects.map(e => e.number);
  return { missing: numbers.filter(n => !answered(n)), broken, unread: numbers.filter(n => unread.has(n) && !broken.has(n)) };
}

/** A passed requirement with a broken effect becomes not_proven, with the numbers in front of its reason. Other rows are unchanged. */
export function holdBack(rows: VerdictRow[], effects: Effect[], broken: Set<string>): VerdictRow[] {
  return rows.map(r => {
    const hit = effects.filter(e => e.requirement === r.id && broken.has(e.number)).map(e => e.number);
    if (r.result !== 'pass' || !hit.length) return r;
    const which = hit.length === 1 ? `effect ${hit[0]} is` : `effects ${hit.join(', ')} are`;
    return { ...r, result: 'not_proven', reason: `kg: ${which} reported as broken; ${r.reason}` };
  });
}
