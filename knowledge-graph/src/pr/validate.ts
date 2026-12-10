/**
 * `kg pr validate` (spec 10, 7.7): the optional local validation. Template check and lint --complete,
 * the diff and packet hashes, the prompt (facts, the step prompt with its slots filled, the Epic and the
 * packet files, the diff), the runner through runStep (runner.ts, the only process start), parse and tighten
 * (verdict.ts), VALIDATION.md and verdict.json. No host, no scheduling (D12, D17). Prints nothing.
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { basename, join } from 'path';
import { diffHash, git, sha256Hex, KG_DATA_EXCLUDES, type DiffHash } from './diff-hash.js';
import { fullTemplateCheck, runLint } from './lint.js';
import { openPacket, OpenError, writePacket, type Opened } from './packet-store.js';
import { getSetting, loadSettings } from './settings.js';
import { packetHash } from './gate.js';
import { renderEpicFile } from './export.js';
import { loadLedger } from './evidence.js';
import { briefsFromSync, relatedBeadsLine } from '../links/bead-links.js';
import { checkStep, runStep, RunnerError, type StepRun } from './runner.js';
import { parseValidation, tighten, type ParsedValidation } from './verdict.js';
import { getRuntimeVersion } from '../version.js';

export interface PromptInput { o: Opened; diff: DiffHash; lintLines: string[]; maxDiffBytes: number; repo: string }

/** Spec 10 step 3: (a) facts and the answer's form, (b) the step prompt, slots filled, (c) the Epic and the files, (d) the diff. */
export function buildPrompt(i: PromptInput): string {
  const { o, diff } = i;
  const p = o.packet;
  const set = o.set;
  const root = o.project.projectDir;
  const range = [diff.range.base, diff.range.head, '--', '.', ...KG_DATA_EXCLUDES];
  const files = git(root, ['-c', 'core.quotepath=off', 'diff', '--numstat', '--no-renames', ...range]).stdout.split('\n').filter(Boolean)
    .map(l => { const [a, d, f] = l.split('\t'); return `  - ${f} (+${a} -${d})`; });
  const runs = loadLedger(o.dir).records.map(r => `  - ${r.id} ${r.kind === 'manual' ? 'manual check' : `\`${r.command}\``}, exit ${r.exit_code}, rows ${r.rows.join(', ')}, for the current diff: ${r.diff_hash === diff.hash ? 'yes' : 'no'}`);
  const facts = [
    'Facts about this change, from kg pr validate (the knowledge graph tool):',
    `- repository: ${i.repo}`,
    `- branch: ${p.branch}, target ${p.target} (diff base ${diff.range.targetRef})`,
    `- base commit: ${diff.range.base}`,
    `- head commit: ${diff.range.head}`,
    `- diff hash: ${diff.hash}`,
    p.mode === 'full' ? '- mode: full' : '- mode: hotfix: there is no output contract; the contract is the claims of the evidence file',
    '- changed files:', ...(files.length ? files : ['  - none']),
    `- lint (kg pr lint --complete): ${i.lintLines.length ? `${i.lintLines.length} problem(s)` : 'clean'}`, ...i.lintLines.map(l => `  - ${l}`),
    '- captured runs:', ...(runs.length ? runs : ['  - none']),
    `- scope: ${p.scope.length ? p.scope.join(', ') : 'every item of the bead'}`,
    ...p.related.filter(r => r.carries.length).map(r => `- related change ${r.ref} (${r.relation}) carries ${r.carries.join(', ')}`),
    'Answer form:',
    '1. Start each row of the requirement table with the item id in brackets, for example [R-1].',
    '2. Read only; change nothing in the checkout.',
    '3. Answer in the required format below and write nothing after it.',
  ];
  const name = set.set.step_prompts.validate;
  let prompt = set.texts[name] ?? '';
  const values: Record<string, string> = { branch: p.branch, repo: i.repo }; // keys = FILLED_SLOTS (templates.ts, rule T7)
  for (const [slot, token] of Object.entries(set.roles[name]?.slots ?? {})) prompt = prompt.split(token).join(values[slot] ?? '');
  const parts = [facts.join('\n'), '', prompt.trimEnd(), ''];
  for (const f of o.modeFiles) {
    if (f === set.set.bead) {
      const bead = o.model?.bead;
      if (p.mode === 'full' && bead) parts.push(`----- ${f}.md -----`, renderEpicFile(set.roles[f], bead, p, relatedBeadsLine(bead.ref, briefsFromSync(o.project.kgDir))).trimEnd(), '');
      continue;
    }
    const path = join(o.dir, `${f}.md`);
    parts.push(`----- ${f}.md -----`, existsSync(path) ? readFileSync(path, 'utf-8').trimEnd() : '(missing)', '');
  }
  const d = git(root, ['-c', 'core.quotepath=off', 'diff', '--no-color', '--no-ext-diff', '--no-renames', '--unified=3', ...range]).stdout;
  parts.push('----- diff -----');
  parts.push(Buffer.byteLength(d) <= i.maxDiffBytes ? d.trimEnd()
    : `The diff is ${Buffer.byteLength(d)} bytes, above ${i.maxDiffBytes}; read each changed file listed above with: git diff ${diff.range.base} ${diff.range.head} -- <file>`);
  return `${parts.join('\n')}\n`;
}

export interface ValidateOptions {
  root: string; packetId?: string; runner?: string; base?: string; printPrompt?: string;
  sessionId?: string; userFile?: string; env?: NodeJS.ProcessEnv; now?: () => Date;
}
export interface ValidateRun { exitCode: number; lines: string[]; info: string[] }

export async function runValidate(v: ValidateOptions): Promise<ValidateRun> {
  let o: Opened;
  try { o = await openPacket({ root: v.root, packetId: v.packetId, sessionId: v.sessionId, userFile: v.userFile, env: v.env, parse: true, check: fullTemplateCheck }); }
  catch (e) { if (e instanceof OpenError) return { exitCode: e.exitCode, lines: e.lines, info: [] }; throw e; }
  const info = [...o.notes];
  const name = o.set.set.step_prompts.validate;
  const out = name ? o.set.roles[name]?.output : undefined;
  if (!name || !out) return { exitCode: 4, lines: ['K1 template: set.json names no validate step prompt with an output block'], info };
  const env = v.env ?? process.env;
  const settings = loadSettings({ projectRoot: o.project.projectDir, userFile: v.userFile, env: v.env, flags: v.runner ? { pr: { steps: { validate: { runner: v.runner } } } } : undefined });
  if (!v.printPrompt) {
    try { checkStep('validate', { settings, workdir: o.project.projectDir, env }); }
    catch (e) { if (e instanceof RunnerError) return { exitCode: 2, lines: [e.message], info }; throw e; }
  }
  const remote = String(getSetting(o.settings, 'pr.remote'));
  let diff: DiffHash;
  try { diff = diffHash(o.project.projectDir, remote, o.packet.target, { base: v.base }); }
  catch (e) { return { exitCode: 2, lines: [`validate: cannot compute the diff hash: ${(e as Error).message.split('\n')[0]} | fix: git fetch ${remote}`], info }; }
  const lint = await runLint({ root: o.project.projectDir, packetId: o.packet.id, complete: true, sessionId: v.sessionId, userFile: v.userFile, env: v.env });
  const url = git(o.project.projectDir, ['remote', 'get-url', remote]);
  const prompt = buildPrompt({ o, diff, lintLines: lint.lines, maxDiffBytes: Number(getSetting(o.settings, 'pr.validator.max_diff_bytes') ?? 400000), repo: url.status === 0 ? url.stdout.trim() : basename(o.project.projectDir) });
  if (v.printPrompt) { writeFileSync(v.printPrompt, prompt); return { exitCode: 0, lines: [`wrote the prompt to ${v.printPrompt}`], info }; }
  const timeoutMs = Number(getSetting(settings, 'pr.validator.timeout_seconds') ?? 1500) * 1000;
  const required = o.packet.mode === 'full' ? (o.model?.byRole.requirements ?? []).map(x => x.id) : [];
  const startedAt = (v.now?.() ?? new Date()).toISOString();
  let run!: StepRun;
  let parsed: ParsedValidation | null = null;
  let error: { code: string; message: string } | null = null;
  let ask = prompt;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try { run = await runStep('validate', { settings, prompt: ask, workdir: o.project.projectDir, timeoutMs, env }); }
    catch (e) { if (e instanceof RunnerError) return { exitCode: 2, lines: [e.message], info }; throw e; }
    if (run.kind === 'timeout') { error = { code: 'runner_timeout', message: `killed after ${timeoutMs / 1000} s` }; break; }
    if (run.kind === 'failed') { error = { code: 'runner_failed', message: `exit ${run.exitCode}: ${run.stderrTail.trim().split('\n').pop() ?? ''}` }; break; }
    const p = parseValidation(run.output, out, required);
    if (p.ok) { parsed = p; error = null; break; }
    error = { code: 'malformed_output', message: p.problems.join('; ') };
    ask = `${prompt}\nYour previous answer could not be read:\n${p.problems.map(x => `- ${x}`).join('\n')}\nAnswer again, in the required format only.\n`;
  }
  const status = parsed ? tighten(parsed, out) : 'error';
  const finishedAt = (v.now?.() ?? new Date()).toISOString();
  const beadSha = o.packet.mode === 'full' ? o.model?.bead?.contentSha256 ?? null : null;
  const vName = o.set.set.validation_file;
  const vPath = join(o.dir, `${vName}.md`);
  const text = parsed ? `${parsed.text.trimEnd()}\n` : '';
  const verdict = {
    schema: 'kg-pr-verdict/1', status, model_status: parsed?.model_status ?? '', mode: o.packet.mode,
    diff_hash: diff.hash, packet_hash: packetHash(o, beadSha), producer: 'runner', runner: run.resolved.name,
    launcher: run.resolved.launcher_program, model: run.resolved.model, overrides: settings.overrides,
    kg_version: getRuntimeVersion(), prompt_sha256: sha256Hex(prompt), started_at: startedAt, finished_at: finishedAt,
    requirements: (parsed?.requirements ?? []).map(r => ({ id: r.id, result: r.result, reason: r.reason })),
    issues: parsed?.issues ?? [], missing_evidence: parsed?.missing_evidence ?? [], error,
  };
  // a stale text never sits beside a new verdict (index deviation 12)
  if (parsed) writeFileSync(vPath, text); else rmSync(vPath, { force: true });
  writeFileSync(join(o.dir, 'verdict.json'), `${JSON.stringify(verdict, null, 2)}\n`);
  if (parsed) {
    o.packet.provenance[vName] = { producer: 'runner', runner: run.resolved.name, launcher: run.resolved.launcher_program, model: run.resolved.model, model_source: run.resolved.model === 'unknown' ? 'none' : 'runner', session_id: '', at: finishedAt, sha256: sha256Hex(text) };
    writePacket(o.dir, o.packet);
  }
  const head = `validation ${status}${parsed && status !== parsed.model_status ? ` (the model said ${parsed.model_status}; tightened, 7.7)` : ''}: runner ${run.resolved.name} via ${run.resolved.launcher_program}, model ${run.resolved.model}, ${Math.round(run.durationMs / 1000)} s`;
  const lines = [head, parsed ? `wrote ${vPath} and verdict.json` : `no ${vName}.md: ${error?.code} (${error?.message}); verdict.json records it`,
    ...(parsed?.requirements ?? []).filter(r => r.result !== 'pass').map(r => `  ${r.id ?? r.text}: ${r.result}: ${r.reason}`)];
  return { exitCode: ({ pass: 0, fail: 1, needs_review: 3, error: 4 } as Record<string, number>)[status], lines, info: [...info, ...lint.info] };
}

/** Spec 7.7: `kg pr status` shows the tightened status and the model's, and whether the verdict is stale. */
export function verdictLine(o: Opened, diff: DiffHash | null, beadSha: string | null): string | null {
  const path = join(o.dir, 'verdict.json');
  if (!existsSync(path)) return null;
  let v: { status?: string; model_status?: string; diff_hash?: string; packet_hash?: string; mode?: string };
  try { v = JSON.parse(readFileSync(path, 'utf-8')); } catch { return 'validation: verdict.json does not parse (kg pr validate)'; }
  const stale = v.diff_hash !== (diff?.hash ?? '') || v.packet_hash !== packetHash(o, beadSha) || v.mode !== o.packet.mode;
  return `validation: ${v.status} (model said ${v.model_status || 'nothing'})${stale ? ', stale (kg pr validate)' : ''}`;
}
