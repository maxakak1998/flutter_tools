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
import { checkStep, failureLines, runStep, RunnerError, sealedRunnerRefusal, type StepRun } from './runner.js';
import { getSetting, type LoadedSettings } from './settings.js';
import { fileDeclaring, type TemplateSet } from './templates.js';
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

/**
 * The current review record of a bead's Epic: of the whole Epic text (`epicText`: the title line and the description, what
 * `kg pr epic review <ref>` reviews), else of the description alone. The kg-work flow reviews the Epic as a file and then
 * stores that file's text as the bead description, so its record is of the description (dogfood item 56). Records are
 * stored as before; only the lookup tries the second text.
 */
export function currentEpicRecord(kgDir: string, epicTextOfBead: string, description: string): ReviewRecord | null {
  return currentRecord(kgDir, 'epic', epicTextOfBead) ?? (description.trim() ? currentRecord(kgDir, 'epic', description) : null);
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
    const record: ReviewRecord = {
      schema: 'kg-review/1', kind: o.kind, sha256: textHash(o.text), status, model_status: parsed?.model_status ?? '',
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
