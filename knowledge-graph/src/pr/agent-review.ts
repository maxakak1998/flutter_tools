/**
 * The independent agent review of an Epic and of an output contract (Epic knowle-mpwa6d9, BR-1 to BR-5): the reviewer
 * sees only copies of the texts in an empty temporary folder, starts through the validation runner (runner.ts, the only
 * process start from runner settings; `variant: 'review'`), and its verdict is saved as a review record bound to the
 * sha256 of the text it read. An edit of the text makes the record stale. No host, no scheduling (D12, D17). Prints nothing.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { sha256Hex } from './diff-hash.js';
import { epicText } from './render.js';
import { roleKey, PR_DEFAULTS } from './config.js';
import { checkStep, failureLines, runStep, RunnerError, sealedRunnerRefusal, type StepRun } from './runner.js';
import { getSetting, type LoadedSettings } from './settings.js';
import { fileDeclaring, type RolesFile, type TemplateSet } from './templates.js';
import { parseValidation, tighten, type ParsedValidation } from './verdict.js';
import { answerFor, assignIds, buildChanges, buildPreviousReview, convergence, countsAsNew, diffLines, idOf, isSkippedDispute, NO_EARLIER_REVIEW, passagesUnchanged, pickEarlier, repeatOf, type Changes, type Judgement } from './review-converge.js';
import { getRuntimeVersion } from '../version.js';
import { defaultOwnPackageDir, ownCommit } from '../build-stamp.js';

export type ReviewKind = 'epic' | 'output' | 'coverage';
export type ReviewStatus = 'pass' | 'fail' | 'needs_review' | 'error';
export interface ReviewFinding {
  severity: string; title: string; evidence: string; expected: string; actual: string;
  /** A new finding of a re-review that counts (false: quoted only unchanged text); every finding of a first review counts. Absent in old records. */
  counted?: boolean;
  /** An earlier finding judged OPEN, copied with its first severity and text. */
  carried?: boolean;
  /** The author's latest answer to this finding (a new `--answer` replaces it); kept until the finding is fixed or withdrawn. */
  answer?: string;
  /** The answer the reviewer read when it last judged this finding open; absent when it was open without an answer. */
  kept_open_with?: string;
  /** The finding's P-number for its whole review history (`P<n>`); absent in a record written before and on a finding no later run lists. */
  id?: string;
  /** The `sync_id` of the decision that ruled this finding; kept while its quoted passages are unchanged and no new answer lifts it. */
  ruled?: string;
}

export interface ReviewRecord {
  schema: 'kg-review/1';
  kind: ReviewKind;
  /** `sha256:` + the hash of the normalized text the reviewer read (BR-3). */
  sha256: string;
  /** Epic records only: the key of the Epic's title and body (`epicKey`), so a bead that stores the same text as title plus description matches. */
  epic_key?: string;
  status: ReviewStatus;
  model_status: string;
  findings: ReviewFinding[];
  /** The reviewer's answer from its first heading on; empty on an error. */
  text: string;
  error: { code: string; message: string } | null;
  /** Where the text came from: `bead <ref>` or a file name. */
  source: string;
  runner: string; launcher: string; model: string;
  prompt_sha256: string; kg_version: string; started_at: string; finished_at: string;
  // Epic knowle-t9aqmft: all optional, so a record written before still reads
  /** The normalized text the reviewer read, so the next run can list the changed lines. */
  reviewed_text?: string;
  /** An output review: the hash of the Epic it was read against. */
  epic_sha256?: string;
  /** An output or coverage review: the normalized Epic (or umbrella) text it was read against, so an edit of it keeps the next run a re-review (decision b05b8a1b). */
  reviewed_epic_text?: string;
  /** 1 for a first review, the earlier record's round plus one for a re-review; absent in a record written before, counted as 1. */
  round?: number;
  /** The earlier record this run judged (null on a first review) and each P-number's judgement. */
  earlier?: { sha256: string; finished_at: string; changed_lines?: number; removed_lines?: number; judgements: Judgement[] } | null;
  /** The author's `--answer` texts by P-number. */
  answers?: Record<string, string>;
  /** The highest P-number given so far in this source's history; absent in a record written before. */
  last_id?: number;
  /** The findings ruled in this run: P-number to the `sync_id` of the ruling decision. */
  rulings?: Record<string, string>;
  /** The round cap this run was counted against (`pr.epic_reviewer.max_rounds` or `pr.output_reviewer.max_rounds`). */
  max_rounds?: number;
  /** The commit of the kg build that made the record; empty when that build does not know its commit; absent in a record written before. */
  kg_commit?: string;
  converged?: boolean;
  /** Why the run was a first review; null on a re-review. */
  first_review_reason?: string | null;
  /** A coverage review (Epic knowle-quswalr): what the close check compares with the umbrella now. */
  coverage?: { umbrella: string; children: string[]; commit: string; ci_sha256: string; bead_sha256: string };
}

/** CRLF to LF and no trailing blank space: the same text read from a bead or from a draft file hashes the same. */
export function normalizeText(t: string): string {
  return t.replace(/\r\n/g, '\n').trimEnd();
}

export function textHash(t: string): string {
  return `sha256:${sha256Hex(normalizeText(t))}`;
}

export function reviewsDir(kgDir: string): string {
  return join(kgDir, 'state', 'reviews');
}

const fileOf = (kgDir: string, kind: ReviewKind, hash: string): string => join(reviewsDir(kgDir), `${kind}-${hash.replace(/^sha256:/, '').slice(0, 16)}.json`);

export function writeRecord(kgDir: string, r: ReviewRecord): string {
  const dir = reviewsDir(kgDir);
  mkdirSync(dir, { recursive: true });
  const path = fileOf(kgDir, r.kind, r.sha256);
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(r, null, 2)}\n`);
  renameSync(tmp, path); // atomic: a reader never sees half a file
  return path;
}

/** The record of this exact text, whatever its status; null when none or unreadable. */
export function readRecord(kgDir: string, kind: ReviewKind, text: string): ReviewRecord | null {
  const hash = textHash(text);
  const path = fileOf(kgDir, kind, hash);
  if (!existsSync(path)) return null;
  try {
    const r = JSON.parse(readFileSync(path, 'utf-8')) as ReviewRecord;
    return r.schema === 'kg-review/1' && r.kind === kind && r.sha256 === hash ? r : null;
  } catch { return null; }
}

/** A current review of this text: a verdict was reached (pass, fail or needs_review), not an error run (BR-3, BR-4). */
export function currentRecord(kgDir: string, kind: ReviewKind, text: string): ReviewRecord | null {
  const r = readRecord(kgDir, kind, text);
  return r && r.status !== 'error' ? r : null;
}

/** Title-line prefixes: the Epic file's own style (`# `) and the roles file's (`EPIC: `). */
function titlePrefixes(roles: RolesFile | undefined): string[] {
  const head = (roles?.title?.line ?? '').split('{name}')[0];
  return ['# ', ...(head.trim() ? [head] : [])];
}

/** The words of a title line, or null when the line is not one: a section heading (`# In short`), a deeper heading, or a prefix with nothing after it. */
function titleWords(line: string, roles: RolesFile | undefined): string | null {
  const l = line.trimEnd();
  if ((roles?.sections ?? []).some(s => s.heading.trim() === l.trim())) return null;
  const p = titlePrefixes(roles).find(x => l.startsWith(x));
  const words = p ? l.slice(p.length).trim() : '';
  return words || null;
}

/** A body without leading blank lines, CRLF and trailing blank space. */
const bodyOf = (t: string): string => normalizeText(t).replace(/^(\s*\n)+/, '');

/** The title line the active Epic roles ask for, with `{name}` shown as `<title>`. */
export const titleForm = (roles: RolesFile | undefined): string => (roles?.title?.line ?? '# {name}').replace('{name}', '<title>');

/** The fault of an Epic file with no title line: one text for the Epic check (P2) and the bead write. */
export function missingTitle(roles: RolesFile | undefined): { reason: string; fix: string } {
  return { reason: `has no title line (expected "${titleForm(roles)}")`, fix: 'start the file with its title line, as the Epic template says' };
}

/** An Epic text split into its title line's words (empty when the first line is not a title line) and the body without leading blank lines. */
export function splitEpicTitle(text: string, roles: RolesFile | undefined): { title: string; body: string } {
  const lines = normalizeText(text).split('\n');
  const first = lines.findIndex(l => l.trim() !== '');
  if (first === -1) return { title: '', body: '' };
  const title = titleWords(lines[first], roles);
  const rest = lines.slice(title === null ? first : first + 1).join('\n');
  return { title: title ?? '', body: bodyOf(rest) };
}

/** The Epic key: SHA-256 of the title words, a blank line and the body. `# T` and `EPIC: T` files give the same key; an empty text has none. */
export function epicKey(title: string, body: string): string | undefined {
  const t = title.trim();
  const b = normalizeText(body);
  return t || b ? sha256Hex(`${t}\n\n${b}`) : undefined;
}

/** The key of a whole Epic text (a file as it is reviewed). */
export function epicKeyOfText(text: string, roles: RolesFile | undefined): string | undefined {
  const s = splitEpicTitle(text, roles);
  return epicKey(s.title, s.body);
}

const STATUS_RANK: Record<ReviewStatus, number> = { fail: 0, needs_review: 1, pass: 2, error: 3 };

/**
 * The current review record of a bead's Epic (Epic knowle-n1z37og). The Epic is reviewed as a file ("# T" first line) or as
 * `EPIC: T` plus the description, and is stored as bead title T plus the rest, so one Epic has several texts. A record counts
 * when it matches by text hash (the whole Epic text, or the description alone, dogfood item 56) or by Epic key (the bead's title
 * and description, or the title line and the rest of a description that starts with one). Of the matching records the newest
 * `finished_at` counts (none = oldest; equal time: fail, then needs_review, then pass); an error run never matches.
 */
export function currentEpicRecord(kgDir: string, roles: RolesFile, title: string, description: string, records: ReviewRecord[] = listRecords(kgDir)): ReviewRecord | null {
  const hashes = new Set([textHash(epicText(roles, title, description))]);
  if (description.trim()) hashes.add(textHash(description));
  const keys = new Set<string>();
  // a title that reads as a section heading under today's roles file would not be a title line in a file: no key match (E-12)
  const own = titleWords(`# ${title}`, roles) === null ? undefined : epicKey(titleWords(title, roles) ?? title, bodyOf(description));
  if (own) keys.add(own);
  const inner = splitEpicTitle(description, roles);
  const innerKey = inner.title ? epicKey(inner.title, inner.body) : undefined;
  if (innerKey) keys.add(innerKey);
  let best: ReviewRecord | null = null;
  for (const r of records) {
    if (r.schema !== 'kg-review/1' || r.kind !== 'epic' || r.status === 'error') continue;
    if (!hashes.has(r.sha256) && !(r.epic_key && keys.has(r.epic_key))) continue;
    if (!best) { best = r; continue; }
    const a = r.finished_at ?? '';
    const b = best.finished_at ?? '';
    if (a > b || (a === b && STATUS_RANK[r.status] < STATUS_RANK[best.status])) best = r;
  }
  return best;
}

/** Every record on this machine, for the doctor-like listings and the tests. */
export function listRecords(kgDir: string): ReviewRecord[] {
  const dir = reviewsDir(kgDir);
  if (!existsSync(dir)) return [];
  const out: ReviewRecord[] = [];
  for (const n of readdirSync(dir).filter(x => x.endsWith('.json'))) {
    try { out.push(JSON.parse(readFileSync(join(dir, n), 'utf-8')) as ReviewRecord); } catch { /* skipped */ }
  }
  return out;
}

/** The one-line refusal of a missing or stale record, ending with the command that fixes it. */
const LABEL: Record<ReviewKind, string> = { epic: 'Epic', output: 'output contract', coverage: 'coverage table' };

export function missingRecordLine(kind: ReviewKind, text: string, fix: string): string {
  const label = LABEL[kind];
  return `no current agent review of the ${label} (text ${textHash(text).slice(7, 19)}): never reviewed, or edited since | fix: ${fix}`;
}

/** The commit of the running kg build for the record: its install record's, else its clean build stamp's, else `''` (never another kg's). */
export function reviewBuildCommit(pkgDir: string): string {
  const own = ownCommit(pkgDir);
  return own.ok ? own.commit : '';
}

/** The round cap of a reviewer: its `max_rounds` setting when a whole number of 1 or more, else the built-in default. */
export function maxRounds(settings: LoadedSettings, role: 'epic_reviewer' | 'output_reviewer'): number {
  const v = Number(getSetting(settings, roleKey(role, 'max_rounds')));
  return Number.isInteger(v) && v >= 1 ? v : PR_DEFAULTS[role].max_rounds;
}

export const REVIEW_FIX = { epic: (ref: string): string => `kg change epic review ${ref}`, output: 'kg change output review' };

export interface ReviewOptions {
  kgDir: string;
  settings: LoadedSettings;
  set: TemplateSet;
  kind: ReviewKind;
  /** The text under review (the Epic as the bead holds it, or the output contract file). */
  text: string;
  /** For an output review: the Epic it answers; for a coverage review: the umbrella's text. */
  epic?: string;
  /** A coverage review: more files for the reviewer's folder (name to text) and the record's coverage fields. */
  extraFiles?: Record<string, string>;
  coverage?: ReviewRecord['coverage'];
  /** `bead <ref>` or a file name. */
  source: string;
  runner?: string;
  /** The author's answers to earlier findings, by P-number (`P2`): `--answer P2=text`. */
  answers?: Record<string, string>;
  /** The author's rulings by P-number (`P2`): `--rule P2=<decision id>`, the id as given. */
  rulings?: Record<string, string>;
  /** The decisions a ruling may name (`sync_id`, and the printed `id` when the KG service answered). */
  decisions?: RulingDecision[];
  /** Test seam: the package folder whose build commit goes into the record (default: the running kg's own). */
  pkgDir?: string;
  env?: NodeJS.ProcessEnv;
  now?: () => Date;
}
export interface RulingDecision { id?: string; sync_id: string }
export interface ReviewRun { exitCode: number; lines: string[]; record: ReviewRecord | null }

/** The prompt: the facts, then the shipped step prompt (answer form included). The texts themselves are read from the folder. */
const PREVIOUS_FILE = 'PREVIOUS_REVIEW.md';
const CHANGES_FILE = 'CHANGES.md';
const EPIC_CHANGES_FILE = 'EPIC_CHANGES.md';

/**
 * The newest earlier verdict record of the same kind (an error run is not a review) with the same source or, for an Epic, a stored
 * text with the same title words as `text`: a file review and a bead review of one Epic share one history (decision b05b8a1b). Null when none.
 */
function earlierRecord(kgDir: string, kind: ReviewKind, source: string, text: string, roles: RolesFile | undefined): ReviewRecord | null {
  const title = kind === 'epic' ? splitEpicTitle(text, roles).title : '';
  const same = (r: ReviewRecord): boolean => r.source === source || (title !== '' && r.reviewed_text !== undefined && splitEpicTitle(r.reviewed_text, roles).title === title);
  const all = listRecords(kgDir).filter(r => r.kind === kind && r.status !== 'error' && same(r));
  return all.reduce<ReviewRecord | null>((best, r) => (!best || r.finished_at >= best.finished_at ? r : best), null);
}

/** The earlier text with its title line replaced by the new text's when both are title lines with the same title words: the title line is not a changed line. */
export function alignTitleLine(oldText: string, newText: string, roles: RolesFile | undefined): string {
  const first = (t: string): { lines: string[]; at: number } => { const lines = normalizeText(t).split('\n'); return { lines, at: lines.findIndex(l => l.trim() !== '') }; };
  const o = first(oldText);
  const n = first(newText);
  if (o.at < 0 || n.at < 0) return oldText;
  const ow = titleWords(o.lines[o.at], roles);
  if (ow === null || ow !== titleWords(n.lines[n.at], roles)) return oldText;
  o.lines[o.at] = n.lines[n.at];
  return o.lines.join('\n');
}

/** The Epic's changed and removed lines since an output or coverage record, or null: no stored Epic text, or the Epic did not change. */
function epicChangesSince(found: ReviewRecord | null, kind: ReviewKind, epic: string): Changes | null {
  if (!found || kind === 'epic' || found.reviewed_epic_text === undefined || found.epic_sha256 === textHash(epic)) return null;
  return diffLines(found.reviewed_epic_text, normalizeText(epic));
}

/** Why the next run of this source is a first review (BR-9, BR-10), or null when it would be a re-review of `found`. */
export function firstReviewReason(found: ReviewRecord | null, kind: ReviewKind, epic: string, out: { earlier?: unknown }): string | null {
  if (!found) return NO_EARLIER_REVIEW;
  if (found.reviewed_text === undefined) return 'the earlier record has no stored text';
  if (kind !== 'epic' && found.epic_sha256 !== textHash(epic) && found.reviewed_epic_text === undefined) return kind === 'coverage' ? 'the umbrella text changed since the earlier coverage review' : 'the Epic changed since the earlier output review';
  if (!out.earlier) return 'the review template does not declare the earlier-findings section';
  return null;
}

/**
 * The commit gate's line for a text with no record of its exact text (item 10): when the newest earlier record of the same source
 * could be re-reviewed, it names that review's UTC time and how many lines changed and were removed since; otherwise today's
 * missing-record line. The exact-text bind is unchanged: this only says how small the needed re-review is.
 */
export function staleReviewLine(kgDir: string, set: TemplateSet, kind: ReviewKind, source: string, text: string, epic: string, fix: string): string {
  const name = set.set.step_prompts.review;
  const out = name ? set.roles[name]?.output : undefined;
  const roles = set.roles[set.set.bead];
  const found = earlierRecord(kgDir, kind, source, text, roles);
  if (!out || !found || firstReviewReason(found, kind, epic, out) !== null) return missingRecordLine(kind, text, fix);
  const ch = diffLines(alignTitleLine(found.reviewed_text ?? '', text, roles), normalizeText(text));
  const ec = epicChangesSince(found, kind, epic);
  return `the ${kind === 'epic' ? 'Epic' : 'output contract'} changed since its review of ${found.finished_at.slice(0, 16).replace('T', ' ')} UTC (${ch.changed.length} changed, ${ch.removed.length} removed line${ec ? `; the Epic: ${ec.changed.length} changed, ${ec.removed.length} removed line` : ''}) | fix: ${fix} (re-reviews those lines and the earlier findings)`;
}

/** The four rules of a coverage review; they sit in the facts block so a project with copied templates gets them too. */
export const coverageRules = (epicFile: string): string[] => [
  `- coverage rule 1: every numbered item of the umbrella text (${epicFile}) has a row in COVERAGE.md`,
  "- coverage rule 2: each verdict is believable from the child's or the decision's text (CHILDREN.md, DECISIONS.md)",
  '- coverage rule 3: the CI capture (CI.txt) shows a pass for the commit named in the Integration block of COVERAGE.md',
  '- coverage rule 4: you judge no code, only whether the table accounts for the umbrella',
];

export function buildReviewPrompt(set: TemplateSet, kind: ReviewKind, files: string[]): string {
  const name = set.set.step_prompts.review;
  // the reviewer's own severity words come from the roles file, as in the Converged line
  const severityWord = (key: string): string => (set.roles[name]?.output?.issues?.severities.find(x => x.key === key)?.word ?? key).toUpperCase();
  const facts = [
    'Facts from kg change (the knowledge graph tool):',
    `- you review: ${kind === 'epic' ? 'an Epic' : kind === 'output' ? 'an output contract, against its Epic' : 'the coverage table of an umbrella bead, against the umbrella text'}`,
    ...(kind === 'coverage' ? coverageRules(`${set.set.bead}.md`) : []),
    `- files in your current folder: ${files.join(', ')}`,
    ...(files.includes(PREVIOUS_FILE) ? [`- this is a re-review: ${PREVIOUS_FILE} lists the earlier findings and ${CHANGES_FILE} the lines changed and removed since`] : []),
    ...(files.includes(EPIC_CHANGES_FILE) ? [`- the ${kind === 'coverage' ? 'umbrella text' : 'Epic'} changed since the earlier review: ${EPIC_CHANGES_FILE} lists its changed and removed lines; raise a new ${severityWord('medium')} or ${severityWord('low')} finding only for a changed line of ${kind === 'coverage' ? 'COVERAGE.md' : `${fileDeclaring(set, 'requirements') ?? ''}.md`} or for a defect that a changed or removed line of ${EPIC_CHANGES_FILE} caused, and quote that line`] : []),
    '',
  ];
  return `${facts.join('\n')}${(set.texts[name] ?? '').trimEnd()}\n`;
}

/** Run the reviewer once (with one retry on an unreadable answer) and write the record. Exit codes: 0 pass, 1 fail, 3 needs_review, 4 error, 2 setup. */
export async function runReview(o: ReviewOptions): Promise<ReviewRun> {
  const name = o.set.set.step_prompts.review;
  const out = name ? o.set.roles[name]?.output : undefined;
  if (!name || !out) return { exitCode: 4, lines: ['K1 template: set.json names no review step prompt with an output block | fix: kg change templates init --force (the shipped set has one), or add it to the project templates'], record: null };
  const env = o.env ?? process.env;
  const settings = o.settings;
  const role = o.kind === 'epic' ? 'epic_reviewer' : 'output_reviewer'; // a coverage review uses the output reviewer's settings (no new role)
  const timeoutMs = Number(getSetting(settings, roleKey(role, 'timeout_seconds')) ?? 600) * 1000;
  const cap = maxRounds(settings, role);
  const tmp = mkdtempSync(join(tmpdir(), 'kg-review-'));
  try {
    // the names come from the set (the shipped prompt calls the two files by them)
    const epicFile = `${o.set.set.bead}.md`;
    const outFile = o.kind === 'coverage' ? 'COVERAGE.md' : `${fileDeclaring(o.set, 'requirements') ?? ''}.md`;
    const extra = Object.entries(o.extraFiles ?? {});
    // an earlier review of this source that can be judged again (BR-9, BR-10); otherwise this is a first review and the reason is named
    const roles = o.set.roles[o.set.set.bead];
    const found = earlierRecord(o.kgDir, o.kind, o.source, o.text, roles);
    const firstReason = firstReviewReason(found, o.kind, o.epic ?? '', out);
    const before = firstReason === null ? found : null;
    const none = out.issues?.none_text ?? '-'; // the roles' own "nothing" word, so the two files read like the answer form
    const newText = normalizeText(o.text);
    const changes = before ? diffLines(alignTitleLine(before.reviewed_text ?? '', newText, roles), newText) : null;
    const epicChanges = epicChangesSince(before, o.kind, o.epic ?? '');
    const round = before ? (before.round ?? 1) + 1 : 1;
    const picked = before ? pickEarlier(before.findings) : [];
    const ids = picked.map(idOf); // a finding's P-number for its whole history (a record before ids: its position)
    const answers = o.answers ?? {};
    const rulings = o.rulings ?? {};
    const given = Object.keys(answers);
    const ruleKeys = Object.keys(rulings);
    const mediumWord = (out.issues?.severities.find(x => x.key === 'medium')?.word ?? 'medium').toUpperCase(); // the reviewer's own word for the severity, as in the Converged line
    const refuse = (line: string): ReviewRun => ({ exitCode: 2, lines: [line], record: null });
    const numbers = ids.length ? `the numbers are ${ids.join(', ')}` : 'the earlier review has no finding to answer';
    if (given.length && !before) return refuse(`--answer: there is no earlier review to answer (first review: ${firstReason}) | fix: run the same command without --answer (a first review lists its findings anew)`);
    if (ruleKeys.length && !before) return refuse(`--rule: there is no earlier review to rule on (first review: ${firstReason}) | fix: run the same command without --rule (a first review lists its findings anew)`);
    const unknown = given.filter(k => !ids.includes(k));
    if (unknown.length) return refuse(`--answer ${unknown.join(', ')}: no such earlier finding | ${numbers}`);
    const unknownRules = ruleKeys.filter(k => !ids.includes(k));
    if (unknownRules.length) return refuse(`--rule ${unknownRules.join(', ')}: no such earlier finding | ${numbers}`);
    // a ruling: the decision that ends a dispute over a MEDIUM finding, allowed only after the cap round (BR-3)
    const rulingDecision = new Map<string, string>(); // P-number -> sync_id of the decision
    for (const k of ruleKeys) {
      const idGiven = rulings[k];
      const f = picked[ids.indexOf(k)];
      const earlierRound = before ? before.round ?? 1 : 1;
      const fail = answers[k] !== undefined ? `--rule ${k} and --answer ${k}: a finding takes an answer or a ruling, not both | fix: drop one of them`
        : f.severity !== 'medium' ? `--rule ${k}: a ruling takes only a ${mediumWord} finding; ${k} is ${f.severity.toUpperCase()} | fix: fix ${k} or answer it (--answer ${k}=TEXT)`
        : earlierRound < cap ? `--rule ${k}: rulings start after round ${cap} of the ${LABEL[o.kind]} review; the earlier review was round ${earlierRound} | fix: fix or answer ${k} (--answer ${k}=TEXT)`
        : idGiven.length < 8 ? `--rule ${k}=${idGiven}: a decision id has at least 8 characters | fix: copy the id decision_record printed`
        : null;
      if (fail) return refuse(fail);
      const want = idGiven.toLowerCase();
      const hits = [...new Set((o.decisions ?? []).filter(d => d.sync_id.toLowerCase().startsWith(want) || (d.id ?? '').toLowerCase().startsWith(want)).map(d => d.sync_id))];
      if (hits.length === 0) return refuse(`--rule ${k}=${idGiven}: no decision with this id is known | fix: record it with decision_record, then use the id it prints`);
      if (hits.length > 1) return refuse(`--rule ${k}=${idGiven}: ${hits.length} decisions start with this id | fix: give more characters of the id`);
      rulingDecision.set(k, hits[0]);
    }
    // a finding is ruled in this run: a valid ruling now, or an earlier ruling whose quoted passages are unchanged and that no new answer lifts
    const ruledAt = new Map<number, string>(); // index in picked -> sync_id
    picked.forEach((f, i) => {
      const now = rulingDecision.get(ids[i]);
      if (now) ruledAt.set(i, now);
      else if (f.ruled && answers[ids[i]] === undefined && changes && passagesUnchanged(f.evidence, newText, changes)) ruledAt.set(i, f.ruled);
    });
    const decisionWord = (syncId: string): string => syncId.slice(0, 8);
    // a ruled finding that is listed again shows the ruling (and the earlier answer) or, after a new --answer, the new answer and the earlier ruling
    const shownAnswer = (f: ReviewFinding, id: string): string | undefined => {
      if (!f.ruled) return answerFor(f, id, answers);
      const d = decisionWord(f.ruled);
      return answers[id] ? `${answers[id]} (earlier ruled by decision ${d})` : `Ruled by decision ${d}${f.answer ? `; earlier answer: ${f.answer}` : ''}`;
    };
    // a dispute the reviewer already judged open with this very answer, on passages that did not change, is not asked again
    const DISPUTE_REASON = 'dispute: answer and quoted lines unchanged, not asked again';
    const skip = new Set<number>(changes ? picked.flatMap((f, i) => (!ruledAt.has(i) && isSkippedDispute(f, answerFor(f, ids[i], answers), newText, changes) ? [i] : [])) : []);
    const files = [epicFile, ...(o.kind !== 'epic' ? [outFile] : []), ...extra.map(([n]) => n), ...(before ? [PREVIOUS_FILE, CHANGES_FILE] : []), ...(epicChanges ? [EPIC_CHANGES_FILE] : [])];
    writeFileSync(join(tmp, epicFile), `${normalizeText(o.kind === 'epic' ? o.text : o.epic ?? '')}\n`);
    if (o.kind !== 'epic') writeFileSync(join(tmp, outFile), `${normalizeText(o.text)}\n`);
    for (const [n, t] of extra) writeFileSync(join(tmp, n), t.endsWith('\n') ? t : `${t}\n`);
    if (before && changes) {
      writeFileSync(join(tmp, PREVIOUS_FILE), buildPreviousReview(picked, answers, none, new Set([...skip, ...ruledAt.keys()]), ids, shownAnswer));
      writeFileSync(join(tmp, CHANGES_FILE), buildChanges(changes, none));
      if (epicChanges) writeFileSync(join(tmp, EPIC_CHANGES_FILE), buildChanges(epicChanges, none));
    }
    try {
      const refusal = sealedRunnerRefusal(role, settings, o.runner); // R-17: only the KG's own fixed claude command starts the review
      if (refusal) return { exitCode: 2, lines: [refusal], record: null };
      checkStep(role, { settings, runner: o.runner, workdir: tmp, env, variant: 'review' });
    }
    catch (e) { if (e instanceof RunnerError) return { exitCode: 2, lines: [e.message], record: null }; throw e; }
    const prompt = buildReviewPrompt(o.set, o.kind, files);
    const startedAt = (o.now?.() ?? new Date()).toISOString();
    let run!: StepRun;
    let parsed: ParsedValidation | null = null;
    let error: { code: string; message: string } | null = null;
    let ask = prompt;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try { run = await runStep(role, { settings, runner: o.runner, prompt: ask, workdir: tmp, timeoutMs, env, variant: 'review' }); }
      catch (e) { if (e instanceof RunnerError) return { exitCode: 2, lines: [e.message], record: null }; throw e; }
      if (run.kind === 'timeout') { error = { code: 'runner_timeout', message: `killed after ${timeoutMs / 1000} s` }; break; }
      if (run.kind === 'failed') { error = { code: 'runner_failed', message: `exit ${run.exitCode}: ${failureLines(run)}` }; break; }
      const p = parseValidation(run.output, out);
      if (p.ok) { parsed = p; error = null; break; }
      error = { code: 'malformed_output', message: p.problems.join('; ') };
      ask = `${prompt}\nYour previous answer could not be read:\n${p.problems.map(x => `- ${x}`).join('\n')}\nAnswer again, in the required format only.\n`;
    }
    const status: ReviewStatus = parsed ? tighten(parsed, out, picked.map((f, i) => ({ id: ids[i], severity: f.severity }))) : 'error';
    // each earlier P-number: the reviewer's word, OPEN when it said nothing usable; the OPEN ones stay as carried findings (BR-13)
    const key = o.kind === 'epic' ? epicKeyOfText(o.text, o.set.roles[o.set.set.bead]) : undefined;
    const judgements: Judgement[] = picked.map((_, i) => {
      const ruledBy = ruledAt.get(i);
      if (ruledBy) return { id: ids[i], verdict: 'ruled', reason: `ruled by decision ${decisionWord(ruledBy)}` };
      if (skip.has(i)) return { id: ids[i], verdict: 'open', reason: DISPUTE_REASON };
      const j = parsed?.earlier?.find(x => x.id === ids[i]);
      return { id: ids[i], verdict: j?.verdict ?? 'open', reason: j?.reason ?? '' };
    });
    const disputes = new Map<ReviewFinding, number>(); // carried skipped disputes, by their index in picked
    const settled = new Map<string, ReviewFinding>(); // carried skipped disputes and ruled findings by P-number: a new finding may repeat them
    const carried: ReviewFinding[] = picked.flatMap((f, i) => {
      const ruledBy = ruledAt.get(i);
      if (ruledBy) {
        const c: ReviewFinding = { severity: f.severity, title: f.title, evidence: f.evidence, expected: f.expected, actual: f.actual, carried: true, counted: true, id: ids[i], ruled: ruledBy, ...(f.answer ? { answer: f.answer } : {}) };
        settled.set(ids[i], c);
        return [c];
      }
      if (judgements[i].verdict !== 'open') return [];
      const shown = answerFor(f, ids[i], answers); // the answer the reviewer read in this run (a skipped dispute was not shown, its answer is the one it was kept with)
      const c: ReviewFinding = { severity: f.severity, title: f.title, evidence: f.evidence, expected: f.expected, actual: f.actual, carried: true, counted: true, id: ids[i], ...(shown ? { answer: shown } : {}), ...(skip.has(i) ? { kept_open_with: f.kept_open_with } : shown ? { kept_open_with: shown } : {}) };
      if (skip.has(i)) { disputes.set(c, i); settled.set(ids[i], c); }
      return [c];
    });
    const repeats = new Map<ReviewFinding, ReviewFinding>(); // a new finding -> the skipped dispute or ruled finding it repeats
    const fresh: ReviewFinding[] = (parsed?.issues ?? []).map(f => {
      const hit = repeatOf(f, [...settled].map(([id, c]) => ({ id, f: c })));
      const nf: ReviewFinding = { ...f, counted: hit ? false : changes ? countsAsNew(f, newText, changes) : true };
      if (hit) repeats.set(nf, settled.get(hit) as ReviewFinding);
      return nf;
    });
    const findings = [...carried, ...fresh];
    const lastId = assignIds(findings, ids, before?.last_id); // a finding the next run lists gets its P-number now and keeps it
    const toAsk = pickEarlier(findings).filter(f => !f.ruled);
    const conv = parsed ? convergence({
      status, firstReason, judgements, newFindings: fresh.map(f => ({ severity: f.severity, counted: f.counted === true })), changedLines: changes?.changed.length ?? 0, disputed: skip.size,
      nextIds: toAsk.map(f => f.id as string),
      ruleId: round >= cap ? toAsk.find(f => f.severity === 'medium')?.id : undefined,
      mediumWord: out.issues?.severities.find(s => s.key === 'medium')?.word ?? 'medium',
      rerun: o.kind === 'output' ? 'kg change output review' : o.kind === 'coverage' ? `kg change coverage review --umbrella ${o.source.replace(/^umbrella /, '')} ...` : `kg change epic review ${o.source.startsWith('bead ') ? o.source.slice(5) : `--file ${o.source}`}`,
    }) : null;
    const record: ReviewRecord = {
      schema: 'kg-review/1', kind: o.kind, sha256: textHash(o.text),
      ...(key ? { epic_key: key } : {}), round, status, model_status: parsed?.model_status ?? '',
      findings: parsed ? findings : [], text: parsed ? `${parsed.text.trimEnd()}\n` : '', error, source: o.source,
      runner: run.resolved.name, launcher: run.resolved.launcher_program, model: run.resolved.model,
      prompt_sha256: sha256Hex(prompt), kg_version: getRuntimeVersion(), kg_commit: reviewBuildCommit(o.pkgDir ?? defaultOwnPackageDir()), max_rounds: cap, started_at: startedAt, finished_at: (o.now?.() ?? new Date()).toISOString(),
      ...(parsed ? {
        reviewed_text: newText, ...(o.kind !== 'epic' ? { epic_sha256: textHash(o.epic ?? ''), reviewed_epic_text: normalizeText(o.epic ?? '') } : {}),
        earlier: before ? { sha256: before.sha256, finished_at: before.finished_at, changed_lines: changes?.changed.length ?? 0, removed_lines: changes?.removed.length ?? 0, judgements } : null,
        answers, last_id: lastId, ...(ruledAt.size ? { rulings: Object.fromEntries([...ruledAt].map(([i, d]) => [ids[i], d])) } : {}), converged: conv?.converged ?? false, first_review_reason: firstReason,
      } : {}),
      ...(o.coverage ? { coverage: o.coverage } : {}),
    };
    // an error run never replaces a record that holds a verdict (BR-15)
    const existing = readRecord(o.kgDir, o.kind, o.text);
    const keptVerdict = !parsed && !!existing && existing.status !== 'error';
    if (!keptVerdict) writeRecord(o.kgDir, record);
    const label = LABEL[o.kind];
    const head = `${label} review ${status}${parsed && status !== parsed.model_status ? ` (the model said ${parsed.model_status}; tightened)` : ''}, round ${round}${round > cap ? `, past the cap of ${cap}` : ` of ${cap}`}: runner ${record.runner} via ${record.launcher}, model ${record.model}, ${Math.round(run.durationMs / 1000)} s`;
    const mark = (f: ReviewFinding): string => {
      if (f.carried) return `${f.id} [${f.severity}, ${f.ruled ? `ruled by decision ${decisionWord(f.ruled)}` : disputes.has(f) ? 'disputed, not asked again' : 'still open'}]`;
      const rep = repeats.get(f);
      if (rep) return `[${f.severity}, repeats ${rep.id}, not counted]`;
      if (f.counted === false) return `[${f.severity}, outside the changes, not counted]`;
      return `${f.id ? `${f.id} ` : ''}[${f.severity}]`;
    };
    const lines = [head, ...(conv ? [conv.line] : []),
      ...(parsed ? [] : [`no verdict: ${error?.code} (${error?.message}); ${keptVerdict ? 'the earlier record of this text, which holds a verdict, is kept' : 'the record keeps the error and does not count as a review'}`]),
      ...record.findings.flatMap(f => { if (f.ruled) return [`  ${mark(f)} ${f.title}`]; if (disputes.has(f)) return [`  ${mark(f)} ${f.title} | answer: ${(f.answer ?? '').split('\n')[0]}`]; const [first, ...rest] = f.expected.split('\n'); return [`  ${mark(f)} ${f.title}${first ? ` | expected: ${first}` : ''}`, ...rest.map(x => `    ${x}`)]; })];
    return { exitCode: ({ pass: 0, fail: 1, needs_review: 3, error: 4 } as Record<string, number>)[status], lines, record };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
