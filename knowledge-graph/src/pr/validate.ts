/**
 * `kg pr validate` (spec 10, 7.7): the optional local validation. Template check and lint --complete,
 * the diff and packet hashes, the prompt (facts, the step prompt with its slots filled, the Epic and the
 * packet files, the diff), the runner through runStep (runner.ts, the only process start), parse and tighten
 * (verdict.ts), VALIDATION.md and verdict.json. Where the step prompt's roles declare a table of effects, a first run
 * lists the effects of the contract without the code, and the check answers each of them (effects.ts). No host, no scheduling (D12, D17). Prints nothing.
 * The runner works in a sealed copy of the checked commit (Epic knowle-um4mc6z, sealed-copy.ts), never in the developer's folder.
 */
import { appendFileSync, constants, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { basename, dirname, join } from 'path';
import { changedPaths, changeToCheck, git, NothingToCheckError, proofHead, sha256Hex, KG_DATA_EXCLUDES, type DiffHash } from './diff-hash.js';
import { impactFacts, verdictAnswerLine } from './module-impact.js';
import { fullTemplateCheck, runLint } from './lint.js';
import { openPacket, OpenError, updatePacket, type Opened } from './packet-store.js';
import { readBead } from './bead.js';
import { getSetting, loadSettings, projectSettingsRoots } from './settings.js';
import { packetHash } from './gate.js';
import { renderEpicFile } from './export.js';
import { evidenceFilePath, hashFile, loadLedger, latestProofs, proofRunNumber, proofState, ciAgain, evidenceTable, RUNS_DIR, type RunRecord } from './evidence.js';
import { briefsFromSync, relatedBeadsLine } from '../links/bead-links.js';
import { checkStep, failureLines, runStep, RunnerError, sealedRunnerRefusal, type StepRun } from './runner.js';
import { assertCleanTracked, DirtyTreeError, InterruptedError, isLeftOut, makeSealedCopy, readHead, removeSealedCopy, SealedCopyError, type SealedCopy } from './sealed-copy.js';
import { answerHeadings, checkPlaces, parseValidation, tighten, type ParsedValidation, type Places } from './verdict.js';
import { effectsQuestion, holdBack, readEffects, readEffectTable, type Effect } from './effects.js';
import { fileDeclaring } from './templates.js';
import { EARLY_FILE, earlyLines, earlySection, findings, namesNothing, openedPlanHash, readKinds, withoutKinds, writeEarlyRead, type Kind } from './early-read.js';
import { getRuntimeVersion } from '../version.js';
import { reviewBuildCommit } from './agent-review.js';
import { defaultOwnPackageDir } from '../build-stamp.js';

const KG_DIFF_LINE = 'The differences of files inside a .knowledge-graph folder are left out of this question.';

/** Where the proof logs and attached files sit in the validator's working folder; the folder is not part of the commit. */
export const PROOF_DIR = '.knowledge-graph/packet';
const NOT_MISSING = 'not copied: missing';
const NOT_CHANGED = 'not copied: changed after it was recorded';

/**
 * The one diff rule (knowle-u1n678b): up to this many bytes the diff is text in the question, above it a file in the
 * sealed copy. 400,000 is the former built-in value, so a change at or under it is judged as before in a project that
 * used it (a project with another value now gets this one). 400,000 bytes measured 161,825 tokens, close to a window
 * of 200,000: a higher limit would need a claim about the window of each model a project can choose. A question too
 * large for the model ends in an error the gate does not start again, while the file lets a diff of any size be judged.
 */
const INLINE_DIFF_BYTES = 400000;
const DIFF_FILE = `${PROOF_DIR}/change.diff`;
const EFFECTS_HEADER = '----- effects to judge -----';
const EFFECTS_NOT_SHOWN = 'effects to judge: made by a first run, not shown here';

/** One live proof record that has a file in the packet folder: a run's log or an attached file. `state` is the hash check's answer. */
export interface ProofFile { id: string; kind: 'run' | 'file'; src: string; rel: string; sha: string | undefined; state: 'ok' | 'missing' | 'changed' }

/** Judge every live run log and attached file by its sha256 against its record (R-1, R-3, R-4); retired records are not in the ledger. */
export function planProofFiles(packetDir: string): ProofFile[] {
  const plan: ProofFile[] = [];
  for (const r of loadLedger(packetDir).records) {
    if (r.kind === 'manual') continue;
    const file = r.kind === 'file';
    const src = file ? evidenceFilePath(packetDir, r) : join(packetDir, RUNS_DIR, `${r.id}.log`);
    const rel = file ? (r.file_name as string) : `${RUNS_DIR}/${r.id}.log`;
    const sha = file ? r.file_sha256 : r.output_sha256;
    const state = !src || !existsSync(src) ? 'missing' : hashFile(src) === sha ? 'ok' : 'changed';
    plan.push({ id: r.id, kind: file ? 'file' : 'run', src: src ?? '', rel, sha, state });
  }
  return plan;
}

/** Copy each file that passed the check into `<copy>/.knowledge-graph/packet/`, hash the copy, and drop one that differs (E-6). */
export async function copyProofFiles(copyDir: string, plan: ProofFile[], o: { beforeFile?: (path: string) => Promise<void> | void; signal?: AbortSignal }): Promise<void> {
  for (const f of plan) {
    if (f.state !== 'ok') continue;
    if (o.signal?.aborted) throw new InterruptedError();
    const dst = join(copyDir, PROOF_DIR, f.rel);
    mkdirSync(dirname(dst), { recursive: true });
    if (o.beforeFile) await o.beforeFile(`${PROOF_DIR}/${f.rel}`);
    copyFileSync(f.src, dst, constants.COPYFILE_FICLONE); // copy-on-write where the file system has it; a plain copy elsewhere
    if (hashFile(dst) !== f.sha) { rmSync(dst, { force: true }); f.state = 'changed'; }
  }
}

/** A file inside a `.knowledge-graph` folder: its differences are not in the question. */
const inKg = (path: string): boolean => path.split('/').includes('.knowledge-graph');

/**
 * What the place check reads (verdict.ts checkPlaces), taken from the sealed copy while it exists. A changed file that the
 * copy leaves out is given too, as its differences stand in the question; its lines are counted at the head commit.
 */
function placesOf(o: Opened, diff: DiffHash, copy: SealedCopy, proof: ProofFile[], captureWords: string): Places {
  const range = [diff.range.base, diff.range.head];
  const count = (text: string): number => {
    const t = text.split('\n');
    return t.length - (t[t.length - 1] === '' ? 1 : 0);
  };
  const leftOut = git(o.project.workDir, ['-c', 'core.quotepath=off', 'diff', '--name-only', '--no-renames', '--diff-filter=d', ...range, '--', '.', ...KG_DATA_EXCLUDES]).stdout
    .split('\n').filter(f => isLeftOut(f) && !inKg(f));
  return {
    captureWords,
    files: new Map([
      ...copy.files.map((f): [string, () => number] => [f, () => count(readFileSync(join(copy.dir, f), 'utf-8'))]),
      ...leftOut.map((f): [string, () => number] => [f, () => count(git(o.project.workDir, ['show', `${diff.range.head}:${f}`]).stdout)]),
    ]),
    deleted: git(o.project.workDir, ['-c', 'core.quotepath=off', 'diff', '--name-only', '--no-renames', '--diff-filter=D', ...range]).stdout.split('\n').filter(Boolean),
    captures: proof.filter(f => f.state === 'ok').map(f => `${PROOF_DIR}/${f.rel}`),
    packetNames: [...o.set.set.files.map(n => `${n}.md`), 'modules.md'],
  };
}

/** The end of each proof record's line in the question: the copy's path, or why there is none (R-2). */
function proofNotes(plan: ProofFile[]): Map<string, string> {
  return new Map(plan.map(f => [f.id, f.state === 'ok' ? `${f.kind === 'file' ? 'file' : 'log'}: ${PROOF_DIR}/${f.rel}` : f.state === 'missing' ? NOT_MISSING : NOT_CHANGED]));
}

/** The answer-form line about attached files (number 5: the module-verdict line moves to 6 when both are present). The words come from the templates (rule PR5). */
function attachedFileLine(o: Opened): string {
  const words = o.set.roles[o.set.set.step_prompts.validate]?.output?.requirement_table?.result_words ?? {};
  const evidence = o.model?.evidenceName ?? '';
  const tasks = (o.set.set.files ?? []).find(n => (o.set.roles[n]?.sections ?? []).some(sec => sec.role === 'phases')) ?? '';
  const pass = (o.model ? evidenceTable(o, o.model)?.status_words?.pass : undefined) ?? words.pass ?? 'pass';
  return `5. A row proven by an attached file is ${pass} in ${evidence}.md because a current file is attached; kg does not read it. Read each such file, judge the row's sentence against it and against the problem list of ${tasks}.md, and give the row ${words.fail ?? 'fail'} or ${words.not_proven ?? 'not_proven'} when the file or a problem item shows a case the sentence does not cover.`;
}

export interface PromptInput { o: Opened; diff: DiffHash; lintLines: string[]; maxDiffBytes: number; repo: string; proof: ProofFile[]; /** The sealed copy that takes the diff file; none under --print-prompt. */ copyDir?: string; /** The lines between the instructions and the first packet file. */ effects?: string[]; /** The question of the early read: no lint, proofs, runs or notes. */ early?: boolean }

function runLine(r: RunRecord, hash: string, note: string | undefined): string {
  const forDiff = `for the current diff: ${r.old_code ? `old code at ${(r.head_sha ?? '').slice(0, 7)}, ${proofState(r, null).state === 'failed' ? 'does not count' : 'counts at later commits'}` : r.diff_hash === hash ? 'yes' : 'no'}${note ? `, ${note}` : ''}`;
  // an attached file ran no command: no exit code, and the question says kg did not read it (knowle-frcnol9 R-3)
  if (r.kind === 'file') return `  - ${r.id} attached file ${r.file_name} (sha256 ${(r.file_sha256 ?? '').slice(0, 12)}; replay: ${r.steps}), kg did not read its content, rows ${r.rows.join(', ')}, ${forDiff}`;
  const what = r.kind === 'manual' ? `manual check (steps: ${r.steps}; saw: ${r.observed})` : `\`${r.command}\``;
  return `  - ${r.id} ${what}, exit ${r.exit_code}, rows ${r.rows.join(', ')}, ${forDiff}`;
}

/**
 * A file of the set is the author's notes when it holds the task sections or the evidence table and no requirements
 * (knowle-nj1tn3i): the question gives such files last, as claims to check. Found by role, so no file name stands in code.
 */
function isAuthorNotes(o: Opened, name: string): boolean {
  const roles = (o.set.roles[name]?.sections ?? []).flatMap(s => [s.role, ...(s.parts ?? []).map(p => p.role)]);
  return (roles.includes('phases') || roles.includes('evidence_table')) && !roles.includes('requirements');
}

/** A packet file as a question holds it: its name line, its text and an empty line. */
function fileBlock(o: Opened, name: string): string[] {
  const path = join(o.dir, `${name}.md`);
  return [`----- ${name}.md -----`, existsSync(path) ? readFileSync(path, 'utf-8').trimEnd() : '(missing)', ''];
}

/** The files of the question that are no author notes: the Epic, rendered from the bead, and the contract. */
function contractBlocks(o: Opened): string[] {
  return o.modeFiles.filter(n => !isAuthorNotes(o, n)).flatMap(f => {
    if (f !== o.set.set.bead) return fileBlock(o, f);
    const bead = o.model?.bead;
    return bead ? [`----- ${f}.md -----`, renderEpicFile(o.set.roles[f], bead, o.packet, relatedBeadsLine(bead.ref, briefsFromSync(o.project.kgDir))).trimEnd(), ''] : [];
  });
}

/** The question of the first run: the two names are the Epic and the file that declares the requirements. */
function firstQuestion(o: Opened): string {
  return effectsQuestion(`${o.set.set.bead}.md`, `${fileDeclaring(o.set, 'requirements')}.md`, `${contractBlocks(o).join('\n').trimEnd()}\n`);
}

/**
 * Spec 10 step 3, in the order of knowle-nj1tn3i: the facts and the answer's form, the step prompt with its slots filled,
 * the Epic and the files that are no author notes, the diff, the captured runs, and last the author's notes.
 */
export function buildPrompt(i: PromptInput): string {
  const { o, diff } = i;
  const p = o.packet;
  const set = o.set;
  const root = o.project.workDir;
  const range = [diff.range.base, diff.range.head, '--', '.', ...KG_DATA_EXCLUDES];
  const files = git(root, ['-c', 'core.quotepath=off', 'diff', '--numstat', '--no-renames', ...range]).stdout.split('\n').filter(Boolean)
    .map(l => { const [a, d, f] = l.split('\t'); return `  - ${f} (+${a} -${d})`; });
  const notes = proofNotes(i.proof);
  const records = i.early ? [] : loadLedger(o.dir).records; // the early read reads no run record
  const runs = records.map(r => runLine(r, diff.hash, notes.get(r.id)));
  const verdictFacts = i.early ? [] : impactFacts(o, changedPaths(root, diff.range.base, diff.range.head));
  const facts = [
    'Facts about this change, from kg change validate (the knowledge graph tool):',
    `- repository: ${i.repo}`,
    `- branch: ${p.branch}, target ${p.target} (diff base ${diff.range.targetRef})`,
    `- base commit: ${diff.range.base}`,
    `- head commit: ${diff.range.head}`,
    `- diff hash: ${diff.hash}`,
    '- mode: full',
    '- changed files:', ...(files.length ? files : ['  - none']),
    ...(i.early ? [] : [`- lint (kg change lint --complete): ${i.lintLines.length ? `${i.lintLines.length} problem(s)` : 'clean'}`, ...i.lintLines.map(l => `  - ${l}`)]),
    `- scope: ${p.scope.length ? p.scope.join(', ') : 'every item of the bead'}`,
    ...p.related.filter(r => r.carries.length).map(r => `- related change ${r.ref} (${r.relation}) carries ${r.carries.join(', ')}`),
    'Answer form:',
    '1. Start each row of the requirement table with the item id in brackets, for example [R-1].',
    '2. Read only; change nothing in the checkout.',
    '3. Answer in the required format below and write nothing after it.',
    ...(i.early ? [] : [`4. Before listing a proof file under missing evidence, Read it at ${PROOF_DIR}/<path>; list it only if that Read fails, quoting the error.`]),
    ...(!i.early && records.some(r => r.kind === 'file' && r.diff_hash === diff.hash) ? [attachedFileLine(o)] : []),
    ...(verdictFacts.length ? [verdictAnswerLine(set.roles[set.set.step_prompts.validate]?.output, records.some(r => r.kind === 'file' && r.diff_hash === diff.hash) ? 6 : 5)] : []),
  ];
  const name = set.set.step_prompts.validate;
  let prompt = set.texts[name] ?? '';
  const values: Record<string, string> = { branch: p.branch, repo: i.repo }; // keys = FILLED_SLOTS (templates.ts, rule T7)
  for (const [slot, token] of Object.entries(set.roles[name]?.slots ?? {})) prompt = prompt.split(token).join(values[slot] ?? '');
  const parts = [facts.join('\n'), '', prompt.trimEnd(), ''];
  const out = set.roles[name]?.output;
  if (i.early && out) parts.push(earlySection(out, set.set.files.filter(n => isAuthorNotes(o, n))), '');
  if (i.effects) parts.push(...i.effects, '');
  parts.push(...contractBlocks(o));
  // R-24: the differences of files inside a `.knowledge-graph` folder are not in the question (the copy leaves that folder out); one line says so
  const changes = git(root, ['-c', 'core.quotepath=off', 'diff', '--name-status', '--no-renames', ...range]).stdout.split('\n').filter(Boolean)
    .map(l => { const t = l.indexOf('\t'); return { status: l.slice(0, t), path: l.slice(t + 1) }; });
  const d = git(root, ['-c', 'core.quotepath=off', 'diff', '--no-color', '--no-ext-diff', '--no-renames', '--unified=3', ...range, ':(exclude,glob)**/.knowledge-graph/**']).stdout;
  parts.push('----- diff -----');
  if (changes.some(c => inKg(c.path))) parts.push(KG_DIFF_LINE);
  if (Buffer.byteLength(d) <= i.maxDiffBytes) parts.push(d.trimEnd());
  else {
    if (i.copyDir) {
      mkdirSync(join(i.copyDir, PROOF_DIR), { recursive: true });
      writeFileSync(join(i.copyDir, DIFF_FILE), d.trimEnd());
    }
    parts.push(`The diff is ${Buffer.byteLength(d)} bytes, above ${i.maxDiffBytes}, so it is in ${DIFF_FILE} of your working folder: read it in parts with Read (offset, limit) or search it with Grep.`);
    // R-23: a deleted file, and a changed file under a left-out path, are not in the copy, so the question says so
    const missing = changes.filter(c => !inKg(c.path) && (c.status === 'D' || isLeftOut(c.path)))
      .map(c => `- ${c.path} (${c.status === 'D' ? 'deleted by this change' : 'left out of your working folder'})`);
    if (missing.length) parts.push('Not viewable in your working folder:', ...missing);
  }
  if (i.early) return `${parts.join('\n').trimEnd()}\n`;
  parts.push('', '----- captured runs -----',
    '- captured runs:', ...(runs.length ? runs : ['  - none']),
    `- proof files: the ${PROOF_DIR}/ folder of your working folder holds the logs and attached files named in the runs above; it is not part of the commit`,
    `- proof paths: a path evidence/<name> or runs/<id>.log in the packet files is ${PROOF_DIR}/<same path> in your working folder; a path that already starts with ${PROOF_DIR}/ is complete as it is`,
    '', "----- author's notes: claims to check, read last -----", ...verdictFacts);
  for (const f of o.modeFiles.filter(n => isAuthorNotes(o, n))) parts.push(...fileBlock(o, f));
  return `${parts.join('\n').trimEnd()}\n`;
}

/** One line per row with a CI proof of a commit other than the head, and per CI row (its text holds `gh run view`) with no proof. */
function ciRowsNotCurrent(o: Opened, diff: DiffHash): string[] {
  const records = loadLedger(o.dir).records;
  const lines: string[] = [];
  for (const ev of o.model?.byRole.evidence_required ?? []) {
    const proofs = latestProofs(ev.id, records);
    const tested = (sha?: string): string => proofHead(o.project.workDir, o.packet, diff, sha); // the commit the lint asks a CI proof to have tested
    const old = proofs.find(p => !p.old_code && p.ci_head_sha && p.ci_head_sha !== tested(p.ci_head_sha));
    const what = proofs.length === 0 && ev.text.includes('gh run view') ? `${ev.id} waits for the pushed head` : old ? `${ev.id}: CI run ${proofRunNumber(old)} tested ${(old.ci_head_sha ?? '').slice(0, 7)}; the head is now ${tested().slice(0, 7)}` : '';
    if (what) lines.push(`kg change validate: ${what}; a verdict made now goes stale when the CI run is captured | fix: push, wait for CI, kg change evidence run --row ${ev.id} -- ${(old && ciAgain(old)?.command) || 'gh run view <run id> --exit-status --json headSha,conclusion'}, then kg change validate`);
  }
  return lines;
}

/** The text of the packet is no longer the one the check took its fingerprint of; the message is the line to print. */
class TextChanged extends Error {}

/** An answer that could be read gives its value; else the reasons. */
type Read<T> = { value: T; problems?: undefined } | { problems: string[]; value?: undefined };
interface Asked<T> { run: StepRun; value: T | null; error: { code: string; message: string } | null }

/**
 * One question to the runner; when its answer cannot be read, once more with the reasons. A run that fails or runs out of
 * time is not asked again. null: a stop signal reached the run.
 */
async function ask<T>(q: { question: string; again: string; prefix: string; timeoutMs: number; before?: () => Promise<void>; start: (question: string) => Promise<StepRun>; read: (output: string) => Read<T> }): Promise<Asked<T> | null> {
  let question = q.question;
  let run!: StepRun;
  let error: Asked<T>['error'] = null;
  const failed = (code: string, message: string): Asked<T> => ({ run, value: null, error: { code, message: `${q.prefix}${message}` } });
  for (let attempt = 1; attempt <= 2; attempt++) {
    await q.before?.();
    run = await q.start(question);
    if (run.kind === 'interrupted') return null;
    if (run.kind === 'timeout') return failed('runner_timeout', `killed after ${q.timeoutMs / 1000} s`);
    if (run.kind === 'failed') return failed('runner_failed', `exit ${run.exitCode}: ${failureLines(run)}`);
    const read = q.read(run.output);
    if (!read.problems) return { run, value: read.value, error: null };
    error = failed('malformed_output', read.problems.join('; ')).error;
    question = `${q.question}\nYour previous answer could not be read:\n${read.problems.map(x => `- ${x}`).join('\n')}\n${q.again}\n`;
  }
  return { run, value: null, error };
}

export interface ValidateOptions {
  root: string; packetId?: string; runner?: string; base?: string; printPrompt?: string;
  sessionId?: string; userFile?: string; env?: NodeJS.ProcessEnv; now?: () => Date;
  /** Test seam (delay or fault before each file of the copy); reachable only from code, never from the command line or the environment (R-25). */
  copyHooks?: { beforeFile?: (path: string) => Promise<void> | void };
  /** The early read (early-read.ts): the code and tests only, before any proof; it writes its own file and no verdict. */
  early?: boolean;
  /** Test seam: another limit than INLINE_DIFF_BYTES; code only, like copyHooks. */
  inlineDiffBytes?: number;
}
export interface ValidateRun { exitCode: number; lines: string[]; info: string[] }

export async function runValidate(v: ValidateOptions): Promise<ValidateRun> {
  let o: Opened;
  try { o = await openPacket({ root: v.root, packetId: v.packetId, sessionId: v.sessionId, userFile: v.userFile, env: v.env, parse: true, check: fullTemplateCheck }); }
  catch (e) { if (e instanceof OpenError) return { exitCode: e.exitCode, lines: e.lines, info: e.notes }; throw e; }
  // the fingerprint of the text this check judges, taken before anything slow: the verdict carries this one
  const beadAtStart = o.model?.bead ?? null;
  const startHash = packetHash(o, beadAtStart?.contentSha256 ?? null);
  // the early read asks about the plan only, so a tick or a new proof does not stop it
  const startPlan = openedPlanHash(o, beadAtStart?.contentSha256 ?? null);
  const rerun = v.early ? 'kg change validate --early' : 'kg change validate';
  /** Until the last question is sent, a changed text stops the check: this throws the line that says so. */
  const stopIfChanged = async (): Promise<void> => {
    let sha: string | null = null;
    if (beadAtStart) {
      const now = (await readBead(o.project, o.packet.bead.ref, v.sessionId)).bead;
      if (!now) throw new TextChanged(`validate: bead ${o.packet.bead.ref} could not be read again, so kg cannot tell whether the text of packet ${o.packet.id} changed; nothing was saved | fix: ${rerun}`);
      sha = now.contentSha256;
    }
    if (v.early ? openedPlanHash(o, sha) !== startPlan : packetHash(o, sha) !== startHash) throw new TextChanged(`validate: the ${v.early ? 'plan' : 'text'} of packet ${o.packet.id} changed since this command read it; nothing was saved | fix: ${rerun}`);
  };
  const info = [...o.notes];
  const name = o.set.set.step_prompts.validate;
  const out = name ? o.set.roles[name]?.output : undefined;
  if (!name || !out) return { exitCode: 4, lines: ['K1 template: set.json names no validate step prompt with an output block'], info };
  const env = v.env ?? process.env;
  const required = (o.model?.byRole.requirements ?? []).map(x => x.id);
  if (v.early && !required.length) return { exitCode: 2, lines: [`validate: the output contract of packet ${o.packet.id} holds no requirement | fix: write them, then ${rerun}`], info };
  if (v.early && !beadAtStart) return { exitCode: 2, lines: [`validate: bead ${o.packet.bead.ref} cannot be read, so the early read has no Epic | fix: kg sync import, then ${rerun}`], info };
  const settings = loadSettings({ ...projectSettingsRoots(o.project), userFile: v.userFile, env: v.env, flags: v.runner ? { pr: { code_validator: { runner: v.runner } } } : undefined });
  let headSha: string | undefined;
  if (!v.printPrompt) {
    try {
      const refusal = sealedRunnerRefusal('code_validator', settings, v.runner);
      if (refusal) return { exitCode: 2, lines: [refusal], info };
      checkStep('code_validator', { settings, workdir: o.project.workDir, env });
    } catch (e) { if (e instanceof RunnerError) return { exitCode: 2, lines: [e.message], info }; throw e; }
    try { headSha = readHead(o.project.workDir); } // HEAD is read once: the copy, the question's diff and the fingerprint all use it (R-16)
    catch (e) { if (e instanceof SealedCopyError) return { exitCode: 2, lines: [e.message], info }; throw e; }
  }
  const remote = String(getSetting(o.settings, 'pr.remote'));
  let diff: DiffHash;
  try { diff = changeToCheck(o.project.workDir, remote, o.packet, { base: v.base, head: headSha }); }
  catch (e) {
    if (e instanceof NothingToCheckError) return { exitCode: 2, lines: [`validate: ${e.message}`], info };
    return { exitCode: 2, lines: [`validate: cannot compute the diff hash: ${(e as Error).message.split('\n')[0]} | fix: git fetch ${remote}`], info };
  }
  // merged commits that git names are read from git, so what the folder holds uncommitted is no part of them (knowle-5rcv8aq R-6)
  if (!v.printPrompt && !(diff.merged && !('why' in diff.merged))) {
    try { assertCleanTracked(o.project.workDir); }
    catch (e) { if (e instanceof DirtyTreeError || e instanceof SealedCopyError) return { exitCode: 2, lines: [e.message], info }; throw e; }
  }
  // the early read judges the code before any proof: no lint, no proof file
  const lint = v.early ? { lines: [] as string[], info: [] as string[] } : await runLint({ root: o.project.workDir, packetId: o.packet.id, complete: true, skipValidationRules: true, sessionId: v.sessionId, userFile: v.userFile, env: v.env });
  const url = git(o.project.workDir, ['remote', 'get-url', remote]);
  const proof = v.early ? [] : planProofFiles(o.dir);
  const question = (copyDir?: string, effects?: string[]): string => buildPrompt({ o, diff, lintLines: lint.lines, maxDiffBytes: v.inlineDiffBytes ?? INLINE_DIFF_BYTES, repo: url.status === 0 ? url.stdout.trim() : basename(o.project.workDir), proof, copyDir, effects, early: v.early });
  const table = out.effects;
  if (v.printPrompt) { writeFileSync(v.printPrompt, question(undefined, table ? [EFFECTS_NOT_SHOWN] : undefined)); return { exitCode: 0, lines: [`wrote the prompt to ${v.printPrompt}`], info }; }
  // knowle-frcnol9 R-5: a verdict made before the CI proof is captured (or while it is out of date) goes stale when the capture rewrites EVIDENCE.md (V2)
  const waiting = v.early ? [] : ciRowsNotCurrent(o, diff);
  if (waiting.length) return { exitCode: 2, lines: waiting, info };
  const timeoutMs = Number(getSetting(settings, 'pr.code_validator.timeout_seconds') ?? 1500) * 1000;
  const startedAt = (v.now?.() ?? new Date()).toISOString();
  // Stop signals (SIGINT, SIGTERM, SIGHUP) set one flag: the copy loop and the runner both watch it (R-12). The handlers are installed before the
  // copy and removed in `finally`; an interrupt exits 130 with one line and no verdict.
  const ac = new AbortController();
  const onSignal = (): void => ac.abort();
  const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;
  for (const sig of SIGNALS) process.on(sig, onSignal);
  const start = (workdir: string) => (q: string): Promise<StepRun> => runStep('code_validator', { settings, prompt: q, workdir, timeoutMs, env, abort: ac.signal });
  try {
    let listed: Asked<Effect[]> | null = null;
    let listSeconds = 0;
    let checkSeconds = 0; // every attempt of the check question
    let effects: Effect[] = [];
    let prompt = '';
    let checked: Asked<{ answer: string; p: ParsedValidation; broken: Set<string>; kinds: Kind[] }> | null = null;
    let parsed: ParsedValidation | null = null;
    const couldNotCopy = (e: unknown): ValidateRun => e instanceof InterruptedError
      ? { exitCode: 130, lines: ['interrupted'], info }
      : { exitCode: 2, lines: [`could not write the sealed copy: ${(e as Error).message}`], info };
    // the copy comes first, so a change that cannot be copied costs no run
    let copy: SealedCopy;
    try {
      copy = await makeSealedCopy(o.project.workDir, diff.range.head, { beforeFile: v.copyHooks?.beforeFile, signal: ac.signal });
      try { await copyProofFiles(copy.dir, proof, { beforeFile: v.copyHooks?.beforeFile, signal: ac.signal }); }
      catch (e) { removeSealedCopy(copy.dir); throw e; }
    } catch (e) { return couldNotCopy(e); }
    try {
      if (table) {
        prompt = firstQuestion(o);
        const empty = mkdtempSync(join(tmpdir(), 'kg-effects-')); // no file of the change is in reach of the first run
        const began = Date.now();
        try {
          listed = await ask({
            question: prompt, again: 'Answer again with the complete list, for every requirement, in the required format only.', prefix: 'effect list: ', timeoutMs, before: stopIfChanged, start: start(empty),
            read: output => { const r = readEffects(output, required); return r.missing.length ? { problems: [`no line for ${r.missing.join(', ')}`] } : { value: r.effects }; },
          });
        } finally { rmSync(empty, { recursive: true, force: true }); }
        if (!listed) return { exitCode: 130, lines: ['interrupted'], info };
        listSeconds = Math.round((Date.now() - began) / 1000);
        effects = listed.value ?? [];
      }
      if (!listed?.error) {
        // the question is built after the copy, from what the copy step found, so every path it names exists and matches its record
        try { prompt = question(copy.dir, effects.length ? [EFFECTS_HEADER, ...effects.map(e => `${e.number} ${e.requirement}: ${e.text}`)] : undefined); }
        catch (e) { return couldNotCopy(e); }
      }
      // after the first run, whatever its end, and after the last question is built: one comparison for both
      await stopIfChanged();
      if (!listed?.error) {
        const asked = Date.now();
        checked = await ask({
          question: prompt, again: v.early ? 'Answer again: the tables named above, then the required output, and nothing after it.' : 'Answer again, in the required format only.', prefix: '', timeoutMs, start: start(copy.dir),
          read: answer => {
            const output = v.early ? withoutKinds(answer, out) : answer;
            const p = parseValidation(output, out, required);
            const rows = table && effects.length ? readEffectTable(output, table, answerHeadings(out), effects) : { missing: [], broken: new Set<string>() };
            const problems = [...p.problems, ...(rows.missing.length ? [`the table "${table?.heading}" has no full row for ${rows.missing.join(', ')}`] : [])];
            const kindTable = v.early ? readKinds(answer, required, out) : { kinds: [], problems: [] };
            problems.push(...kindTable.problems);
            if (v.early && !problems.length && namesNothing({ status: p.model_status, rows: p.requirements, kinds: kindTable.kinds, broken: rows.broken, issues: p.issues, missing: p.missing_evidence })) {
              problems.push('the answer says it failed and names no requirement, kind of input, effect, fault or missing evidence that did');
            }
            return problems.length ? { problems } : { value: { answer, p, broken: rows.broken, kinds: kindTable.kinds } };
          },
        });
        if (!checked) return { exitCode: 130, lines: ['interrupted'], info };
        checkSeconds = Math.round((Date.now() - asked) / 1000);
        if (checked.value) {
          const { p, broken } = checked.value;
          const places = out.requirement_table?.places;
          const held = holdBack(p.requirements, effects, broken);
          parsed = { ...p, requirements: places ? checkPlaces(held, required, placesOf(o, diff, copy, proof, places.capture_words)) : held };
        }
      }
    } finally {
      removeSealedCopy(copy.dir); // after the runner has exited (runStep returns only then)
    }
    const { run, error } = (checked ?? listed) as Asked<unknown>;
    const answer = checked?.value?.answer ?? '';
    // a signal that came after the runner's answer: the flag is read right before the synchronous writes, so no verdict is written
    if (ac.signal.aborted) return { exitCode: 130, lines: ['interrupted'], info };
    // the early read ends here: it builds no verdict and writes none of the stored files
    if (v.early) {
      if (!parsed || !checked?.value) return { exitCode: 4, lines: [`validate: the early read gave no answer: ${error?.code} (${error?.message}); nothing was saved | fix: remove the cause, then ${rerun}`], info };
      const found = findings({ asked: checked.value.p.requirements, held: parsed.requirements, kinds: checked.value.kinds, effects, broken: checked.value.broken, issues: parsed.issues }, out, required);
      const facts = { head: diff.range.head, runner: run.resolved.name, model: run.resolved.model, seconds: listSeconds + checkSeconds };
      const lines = earlyLines(found, facts, join(o.dir, EARLY_FILE));
      writeEarlyRead(o.dir, { ...facts, diff_hash: diff.hash, plan_hash: startPlan, findings: found.count, left: found.left, at: (v.now?.() ?? new Date()).toISOString() }, lines, answer);
      return { exitCode: found.count ? 1 : 0, lines, info };
    }
    const status = parsed ? tighten(parsed, out) : 'error';
    const finishedAt = (v.now?.() ?? new Date()).toISOString();
    const vName = o.set.set.validation_file;
    const vPath = join(o.dir, `${vName}.md`);
    const text = parsed ? `${parsed.text.trimEnd()}\n` : '';
    const verdict = {
      schema: 'kg-pr-verdict/1', status, model_status: parsed?.model_status ?? '', mode: o.packet.mode,
      diff_hash: diff.hash, packet_hash: startHash, producer: 'runner', runner: run.resolved.name,
      launcher: run.resolved.launcher_program, model: run.resolved.model, overrides: settings.overrides,
      kg_version: getRuntimeVersion(), prompt_sha256: sha256Hex(prompt), started_at: startedAt, finished_at: finishedAt,
      requirements: (parsed?.requirements ?? []).map(r => ({ id: r.id, result: r.result, reason: r.reason })),
      issues: parsed?.issues ?? [], missing_evidence: parsed?.missing_evidence ?? [], error,
    };
    const line = `${JSON.stringify({ ...verdict, answer, effects, kg_commit: reviewBuildCommit(defaultOwnPackageDir()) })}\n`;
    // one lock for the text, the verdict and the stamp: two checks that end together cannot mix them
    updatePacket(o.dir, p => {
      // a stale text never sits beside a new verdict (index deviation 12)
      if (parsed) writeFileSync(vPath, text); else rmSync(vPath, { force: true });
      // every verdict is kept: one line per finished check, with the full answer; repeatNotice counts its fails, and no command reads it as a verdict (knowle-nj1tn3i, knowle-28ctmpl)
      appendFileSync(join(o.dir, 'verdicts.jsonl'), line);
      writeFileSync(join(o.dir, 'verdict.json'), `${JSON.stringify(verdict, null, 2)}\n`);
      if (!parsed) {
        if (!p.provenance[vName]) return false;
        delete p.provenance[vName]; // the entry of the earlier run goes with its text
        return;
      }
      p.provenance[vName] = { producer: 'runner', runner: run.resolved.name, launcher: run.resolved.launcher_program, model: run.resolved.model, model_source: run.resolved.model === 'unknown' ? 'none' : 'runner', session_id: '', at: finishedAt, sha256: sha256Hex(text) };
    });
    const head = `validation ${status}${parsed && status !== parsed.model_status ? ` (the model said ${parsed.model_status}; tightened, 7.7)` : ''}: runner ${run.resolved.name} via ${run.resolved.launcher_program}, model ${run.resolved.model}, ${Math.round(run.durationMs / 1000)} s`;
    const again = repeatNotice(o);
    const lines = [head, ...(listed?.value ? [`effect list: ${effects.length} effects in ${listSeconds} s`] : []), parsed ? `wrote ${vPath} and verdict.json` : `no ${vName}.md: ${error?.code} (${error?.message}); verdict.json records it`,
      ...(parsed?.requirements ?? []).filter(r => r.result !== 'pass').map(r => `  ${r.id ?? r.text}: ${r.result}: ${r.reason}`), ...(again ? [again] : [])];
    return { exitCode: ({ pass: 0, fail: 1, needs_review: 3, error: 4 } as Record<string, number>)[status], lines, info: [...info, ...lint.info] };
  } catch (e) {
    if (e instanceof RunnerError || e instanceof TextChanged) return { exitCode: 2, lines: [e.message], info };
    throw e;
  } finally {
    for (const sig of SIGNALS) process.off(sig, onSignal);
  }
}

/**
 * The requirements among `ids` that failed two checks or more and failed the newest one (knowle-28ctmpl). `history`
 * is the text of verdicts.jsonl; a line without requirement results is no answered check and is passed over.
 */
export function repeatFails(history: string, ids: string[]): { id: string; checks: number }[] {
  const answered = history.split('\n').flatMap(line => {
    try {
      const rows: unknown = JSON.parse(line)?.requirements;
      return Array.isArray(rows) && rows.length ? [new Set(rows.filter(r => r?.result === 'fail').map(r => r.id))] : [];
    } catch { return []; }
  });
  const newest = answered.at(-1);
  return ids.filter(id => newest?.has(id))
    .map(id => ({ id, checks: answered.filter(failed => failed.has(id)).length }))
    .filter(r => r.checks > 1);
}

/** The one line that says which requirements of the contract failed again, and what to do; null when none did. */
export function repeatNotice(o: Opened): string | null {
  const path = join(o.dir, 'verdicts.jsonl');
  if (!existsSync(path)) return null;
  const again = repeatFails(readFileSync(path, 'utf-8'), (o.model?.byRole.requirements ?? []).map(x => x.id));
  if (!again.length) return null;
  const which = again.map(r => `${r.id} failed ${r.checks} checks`).join(', ');
  return `failed again: ${which} | fix: rewrite each in ${fileDeclaring(o.set, 'requirements')}.md as one rule or a closed list of cases, not for one more case, then kg change output review, then change the code; where it is one already, try the code on each case it covers | reasons of all checks: ${path}`;
}

/** Spec 7.7: `kg pr status` shows the tightened status and the model's, and whether the verdict is stale. */
export function verdictLine(o: Opened, diff: DiffHash | null, beadSha: string | null): string | null {
  const path = join(o.dir, 'verdict.json');
  if (!existsSync(path)) return null;
  let v: { status?: string; model_status?: string; diff_hash?: string; packet_hash?: string; mode?: string };
  try { v = JSON.parse(readFileSync(path, 'utf-8')); } catch { return 'validation: verdict.json does not parse (kg change validate)'; }
  const stale = v.diff_hash !== (diff?.hash ?? '') || v.packet_hash !== packetHash(o, beadSha) || v.mode !== o.packet.mode;
  return `validation: ${v.status} (model said ${v.model_status || 'nothing'})${stale ? ', stale (kg change gate)' : ''}`;
}
