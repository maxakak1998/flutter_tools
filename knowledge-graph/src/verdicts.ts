/**
 * The verdicts a note keeps (knowle-d129tsb): one string per (kind, action), six at most,
 * `<kind>|<action>|<by>|<at>|<mark>|<evidence>`. Pure: no storage and no tool import, so every module may use it.
 * The doubt is derived from the list, never stored.
 */
import { createHash } from 'crypto';

/** The kinds a caller may name; a confirm with no kind is stored as `unstated`. */
export const EVIDENCE_KINDS = ['reality', 'owner', 'reasoning'] as const;
export type EvidenceKind = typeof EVIDENCE_KINDS[number] | 'unstated';
export type VerdictAction = 'confirm' | 'refute';
export interface Verdict { kind: EvidenceKind; action: VerdictAction; by: string; at: string; mark: string; text: string }
export interface VerdictView { kind: EvidenceKind; action: VerdictAction; by: string; at: string; text: string; about: 'present text' | 'earlier text' }

/** The evidence is cut to this many characters, the doubt line (all of it) to the other. */
export const EVIDENCE_MAX = 200;
export const DOUBT_LINE_MAX = 80;

const KINDS = 'reality (you checked the code, a test or a run), owner (the owner said so), reasoning (you only think so: marks doubt)';
export const REFUTE_KIND_REFUSAL = `knowledge_validate refute requires evidence_kind: ${KINDS}`;
export const EMPTY_EVIDENCE_REFUSAL = 'knowledge_validate requires evidence that is not empty: say what you checked or who said it';
export const CONFIRM_KIND_REFUSAL = 'knowledge_validate confirm: invalid evidence_kind, a confirm takes reality or owner (reasoning alone proves nothing), or no kind';
export const beadRefusal = (ref: string): string => `${ref} is a bead: a bead must be closed or edited, not judged; use issue_update or issue_close`;

/** First `max` characters (code points), the last one `…` when the text was longer. */
function clip(text: string, max: number): string {
  const chars = [...text];
  return chars.length <= max ? text : chars.slice(0, max - 1).join('') + '…';
}
const collapse = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** Which content a verdict judged: the first 8 hex of its sha256. */
export function textMark(content: string): string {
  return createHash('sha256').update(content).digest('hex').slice(0, 8);
}

export function formatVerdict(v: Verdict): string {
  return [v.kind, v.action, v.by.replace(/\|/g, ''), v.at, v.mark, clip(collapse(v.text), EVIDENCE_MAX)].join('|');
}

/** undefined for anything that is not a verdict (a hand-edited file). */
export function parseVerdict(line: unknown): Verdict | undefined {
  if (typeof line !== 'string') return undefined;
  const [kind, action, by, at, mark, ...rest] = line.split('|');
  if (![...EVIDENCE_KINDS, 'unstated'].includes(kind as EvidenceKind) || (action !== 'confirm' && action !== 'refute')) return undefined;
  if (!/^\d{4}-\d\d-\d\dT/.test(at ?? '') || Number.isNaN(Date.parse(at)) || !/^[0-9a-f]{8}$/.test(mark ?? '') || rest.length === 0) return undefined;
  return { kind: kind as EvidenceKind, action, by, at, mark, text: rest.join('|') };
}

type Parsed = Verdict & { line: string };
const parsed = (lines: readonly string[] | undefined): Parsed[] =>
  (lines ?? []).flatMap((line) => { const v = parseVerdict(line); return v ? [{ ...v, line }] : []; });

/**
 * Per (kind, action): an element about the present content beats one that is not, then the later `at`, then the
 * greater string. A maximum over a total order, so the merge is commutative, associative and idempotent.
 */
export function mergeVerdicts(a: readonly string[] | undefined, b: readonly string[] | undefined, content: string): string[] {
  const mark = textMark(content);
  const rank = (v: Parsed): string => `${v.mark === mark ? 1 : 0}|${v.at}|${v.line}`;
  const best = new Map<string, Parsed>();
  for (const v of [...parsed(a), ...parsed(b)]) {
    const key = `${v.kind}|${v.action}`;
    const held = best.get(key);
    if (!held || rank(v) > rank(held)) best.set(key, v);
  }
  return [...best.values()].map((v) => v.line).sort();
}

/** The `at` of a new element: now, or 1 ms after the latest `at` already kept (another machine's clock may be ahead). */
export function nextAt(lines: readonly string[] | undefined, now = Date.now()): string {
  return new Date(Math.max(now, ...parsed(lines).map((v) => Date.parse(v.at) + 1))).toISOString();
}

export interface Judged { content: string; lifecycle?: string; verdicts?: readonly string[] }

/** `in doubt <date>: <reason>`, or undefined when the note carries no doubt about its present text. */
export function doubtLine(chunk: Judged): string | undefined {
  if (chunk.lifecycle === 'refuted') return undefined;
  const mark = textMark(chunk.content);
  const present = parsed(chunk.verdicts).filter((v) => v.mark === mark);
  const doubt = present.filter((v) => v.kind === 'reasoning' && v.action === 'refute').sort((x, y) => (x.at < y.at ? 1 : -1))[0];
  if (!doubt || present.some((v) => v.action === 'confirm' && v.at >= doubt.at)) return undefined;
  return clip(`in doubt ${doubt.at.slice(0, 10)}: ${collapse(doubt.text)}`, DOUBT_LINE_MAX);
}

/** `{doubt}` for a tool result, `{}` when there is none, so a note without a doubt gains no key. */
export function doubtField(chunk: Judged): { doubt?: string } {
  const doubt = doubtLine(chunk);
  return doubt ? { doubt } : {};
}

/** ` | <doubt line>` for a hook or terminal text, appended after the summary's own cut; '' when there is none. */
export const doubtSuffix = (doubt: string | undefined): string => (doubt ? ` | ${doubt}` : '');

/** The kept evidence of one note, oldest first. */
export function verdictViews(chunk: Judged): VerdictView[] {
  const mark = textMark(chunk.content);
  return parsed(chunk.verdicts)
    .sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : 0))
    .map((v) => ({ kind: v.kind, action: v.action, by: v.by, at: v.at, text: v.text, about: v.mark === mark ? 'present text' : 'earlier text' }));
}
