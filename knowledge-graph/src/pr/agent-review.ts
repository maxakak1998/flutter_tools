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
import { checkStep, failureLines, runStep, RunnerError, sealedRunnerRefusal, type StepRun } from './runner.js';
import { getSetting, type LoadedSettings } from './settings.js';
import { fileDeclaring, type RolesFile, type TemplateSet } from './templates.js';
import { parseValidation, tighten, type ParsedValidation } from './verdict.js';
import { getRuntimeVersion } from '../version.js';

export type ReviewKind = 'epic' | 'output';
export type ReviewStatus = 'pass' | 'fail' | 'needs_review' | 'error';
export interface ReviewFinding { severity: string; title: string; evidence: string; expected: string; actual: string }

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
export function currentEpicRecord(kgDir: string, roles: RolesFile, title: string, description: string): ReviewRecord | null {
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
  for (const r of listRecords(kgDir)) {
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
export function missingRecordLine(kind: ReviewKind, text: string, fix: string): string {
  const label = kind === 'epic' ? 'Epic' : 'output contract';
  return `no current agent review of the ${label} (text ${textHash(text).slice(7, 19)}): never reviewed, or edited since | fix: ${fix}`;
}

export const REVIEW_FIX = { epic: (ref: string): string => `kg change epic review ${ref}`, output: 'kg change output review' };

export interface ReviewOptions {
  kgDir: string;
  settings: LoadedSettings;
  set: TemplateSet;
  kind: ReviewKind;
  /** The text under review (the Epic as the bead holds it, or the output contract file). */
  text: string;
  /** For an output review: the Epic it answers. */
  epic?: string;
  /** `bead <ref>` or a file name. */
  source: string;
  runner?: string;
  env?: NodeJS.ProcessEnv;
  now?: () => Date;
}
export interface ReviewRun { exitCode: number; lines: string[]; record: ReviewRecord | null }

/** The prompt: the facts, then the shipped step prompt (answer form included). The texts themselves are read from the folder. */
export function buildReviewPrompt(set: TemplateSet, kind: ReviewKind, files: string[]): string {
  const name = set.set.step_prompts.review;
  const facts = [
    'Facts from kg change (the knowledge graph tool):',
    `- you review: ${kind === 'epic' ? 'an Epic' : 'an output contract, against its Epic'}`,
    `- files in your current folder: ${files.join(', ')}`,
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
  const timeoutMs = Number(getSetting(settings, 'pr.reviewer.timeout_seconds') ?? 600) * 1000;
  const tmp = mkdtempSync(join(tmpdir(), 'kg-review-'));
  try {
    // the names come from the set (the shipped prompt calls the two files by them)
    const epicFile = `${o.set.set.bead}.md`;
    const outFile = `${fileDeclaring(o.set, 'requirements') ?? ''}.md`;
    const files = [epicFile, ...(o.kind === 'output' ? [outFile] : [])];
    writeFileSync(join(tmp, epicFile), `${normalizeText(o.kind === 'epic' ? o.text : o.epic ?? '')}\n`);
    if (o.kind === 'output') writeFileSync(join(tmp, outFile), `${normalizeText(o.text)}\n`);
    try {
      const refusal = sealedRunnerRefusal('review', settings, o.runner); // R-17: only the KG's own fixed claude command starts the review
      if (refusal) return { exitCode: 2, lines: [refusal], record: null };
      checkStep('review', { settings, runner: o.runner, workdir: tmp, env, variant: 'review' });
    }
    catch (e) { if (e instanceof RunnerError) return { exitCode: 2, lines: [e.message], record: null }; throw e; }
    const prompt = buildReviewPrompt(o.set, o.kind, files);
    const startedAt = (o.now?.() ?? new Date()).toISOString();
    let run!: StepRun;
    let parsed: ParsedValidation | null = null;
    let error: { code: string; message: string } | null = null;
    let ask = prompt;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try { run = await runStep('review', { settings, runner: o.runner, prompt: ask, workdir: tmp, timeoutMs, env, variant: 'review' }); }
      catch (e) { if (e instanceof RunnerError) return { exitCode: 2, lines: [e.message], record: null }; throw e; }
      if (run.kind === 'timeout') { error = { code: 'runner_timeout', message: `killed after ${timeoutMs / 1000} s` }; break; }
      if (run.kind === 'failed') { error = { code: 'runner_failed', message: `exit ${run.exitCode}: ${failureLines(run)}` }; break; }
      const p = parseValidation(run.output, out);
      if (p.ok) { parsed = p; error = null; break; }
      error = { code: 'malformed_output', message: p.problems.join('; ') };
      ask = `${prompt}\nYour previous answer could not be read:\n${p.problems.map(x => `- ${x}`).join('\n')}\nAnswer again, in the required format only.\n`;
    }
    const status: ReviewStatus = parsed ? tighten(parsed, out) : 'error';
    const key = o.kind === 'epic' ? epicKeyOfText(o.text, o.set.roles[o.set.set.bead]) : undefined;
    const record: ReviewRecord = {
      schema: 'kg-review/1', kind: o.kind, sha256: textHash(o.text),
      ...(key ? { epic_key: key } : {}), status, model_status: parsed?.model_status ?? '',
      findings: parsed?.issues ?? [], text: parsed ? `${parsed.text.trimEnd()}\n` : '', error, source: o.source,
      runner: run.resolved.name, launcher: run.resolved.launcher_program, model: run.resolved.model,
      prompt_sha256: sha256Hex(prompt), kg_version: getRuntimeVersion(), started_at: startedAt, finished_at: (o.now?.() ?? new Date()).toISOString(),
    };
    writeRecord(o.kgDir, record);
    const label = o.kind === 'epic' ? 'Epic' : 'output contract';
    const head = `${label} review ${status}${parsed && status !== parsed.model_status ? ` (the model said ${parsed.model_status}; tightened)` : ''}: runner ${record.runner} via ${record.launcher}, model ${record.model}, ${Math.round(run.durationMs / 1000)} s`;
    const lines = [head, ...(parsed ? [] : [`no verdict: ${error?.code} (${error?.message}); the record keeps the error and does not count as a review`]),
      ...record.findings.flatMap(f => { const [first, ...rest] = f.expected.split('\n'); return [`  [${f.severity}] ${f.title}${first ? ` | expected: ${first}` : ''}`, ...rest.map(x => `    ${x}`)]; })];
    return { exitCode: ({ pass: 0, fail: 1, needs_review: 3, error: 4 } as Record<string, number>)[status], lines, record };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
