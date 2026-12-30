/**
 * Captured evidence (spec 7.4, 9.2): the run ledger `runs/<id>.json` + `.log`, manual
 * checks, attached files (U6b). Part 2 (task C4) adds statuses and the evidence-file sync.
 * Prints nothing: the caller passes `onOutput` to tee a run to the terminal.
 */
import { spawn } from 'child_process';
import { dropGitCache, withGitCache } from '../git-cache.js';
import { closeSync, copyFileSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, rmSync, writeFileSync } from 'fs';
import { createHash } from 'crypto';
import { basename, extname, join } from 'path';
import { canonicalJson, changeCommits, commitMergedInto, diffHash, packetDiffHash, packetHead, proofHead, git, isDirty, KG_DATA_EXCLUDES, KG_OWNED_FILES, sha256Hex, shortHash, type DiffHash } from './diff-hash.js';
import { getRuntimeVersion } from '../version.js';
import { firstSymlink, readPacket, updatePacket, withPacketLock, type PacketJson } from './packet-store.js';
import { checkProofCommand, formatProofProblems } from './proof-command.js';

export interface RunRecord {
  schema: 'kg-pr-run/1';
  id: string;
  kind: 'run' | 'manual' | 'file';
  rows: string[];
  command?: string;
  steps?: string;
  observed?: string;
  by?: string;
  exit_code: number;
  started_at: string;
  duration_ms: number;
  output_sha256?: string;
  output_bytes?: number;
  tail?: string;
  /** kind `file` (U6b): the copy under `evidence/` (relative to the packet folder), its kind from the extension, sha256 and size. */
  file_name?: string;
  file_kind?: string;
  file_sha256?: string;
  file_bytes?: number;
  diff_hash: string;
  head_sha: string;
  dirty: boolean;
  kg_version: string;
  /** A proof of the OLD code (`--old-code`): a run that fails, or a file that shows the bug, on the code before the fix. Written only when true (an absent field keeps the id of older records, X3). */
  old_code?: boolean;
  /** A CI proof: the commit the CI run tested, read from `headSha` in the output of `gh run view <run number> ...`, or from the marker line. Written only when found (an absent field keeps the id of older records, X3). */
  ci_head_sha?: string;
  /** A CI proof: the result of the run, read by `ciConclusion`; `null` when the answer names none. Absent on older records (their ids stand, X3). */
  ci_conclusion?: string | null;
  /** A CI proof made through the marker (`ci-run: <run number> <commit>`, the first output line of any other command): the run number. Written only when found (X3). */
  ci_run?: string;
}

export const RUNS_DIR = 'runs';
/** The gitignored folder of the packet holding attached files. */
export const EVIDENCE_DIR = 'evidence';

export function recordId(rec: Partial<RunRecord> | Record<string, unknown>): string {
  const { id: _drop, ...rest } = rec as Record<string, unknown>;
  void _drop;
  return `r-${sha256Hex(canonicalJson(rest)).slice(0, 8)}`;
}

/** `kg pr evidence retire`: the record stops counting. Kept in `retired/<id>.json`, apart from the record, whose id is a hash of its content (X3). */
export interface Retirement { schema: 'kg-pr-retire/1'; id: string; reason: string; by: string; at: string }
export const RETIRED_DIR = 'retired';

export interface Ledger { records: RunRecord[]; retired: Retirement[]; bad: { file: string; reason: string }[] }

export function loadLedger(packetDir: string): Ledger {
  const dir = join(packetDir, RUNS_DIR);
  const records: RunRecord[] = [];
  const bad: { file: string; reason: string }[] = [];
  const retired: Retirement[] = [];
  if (!existsSync(dir)) return { records, retired, bad };
  for (const name of readdirSync(dir).filter(n => n.endsWith('.json')).sort()) {
    const file = `${RUNS_DIR}/${name}`;
    let rec: RunRecord;
    try { rec = JSON.parse(readFileSync(join(dir, name), 'utf-8')) as RunRecord; }
    catch (e) { bad.push({ file, reason: `does not parse: ${(e as Error).message}` }); continue; }
    if (recordId(rec) !== rec.id || name !== `${rec.id}.json`) { bad.push({ file, reason: 'the record does not match its id (edited after capture)' }); continue; }
    records.push(rec);
  }
  records.sort((a, b) => (a.started_at === b.started_at ? a.id.localeCompare(b.id) : a.started_at.localeCompare(b.started_at)));
  // A retired record leaves `records` (so sync, row statuses, lint and the body ignore it); the retirement is listed in `retired`.
  const rdir = join(packetDir, RETIRED_DIR);
  if (existsSync(rdir)) {
    for (const name of readdirSync(rdir).filter(n => n.endsWith('.json')).sort()) {
      try {
        const r = JSON.parse(readFileSync(join(rdir, name), 'utf-8')) as Retirement;
        if (r.schema === 'kg-pr-retire/1' && typeof r.id === 'string' && name === `${r.id}.json`) retired.push(r);
      } catch { /* an unreadable retirement retires nothing */ }
    }
  }
  const gone = new Set(retired.map(r => r.id));
  const live = records.filter(r => !gone.has(r.id));
  const shown = retired.filter(r => records.some(x => x.id === r.id)).sort((a, b) => (a.at === b.at ? a.id.localeCompare(b.id) : a.at.localeCompare(b.at)));
  return { records: live, retired: shown, bad };
}

export function quoteArg(a: string): string {
  return /^[A-Za-z0-9_/.=:,+@%-]+$/.test(a) ? a : JSON.stringify(a);
}

/** The exact inverse of `quoteArg` joined by spaces: a bare word, or a JSON string. */
export function splitCommand(s: string): string[] {
  const words: string[] = [];
  let i = 0;
  while (i < s.length) {
    if (s[i] === ' ') { i++; continue; }
    if (s[i] === '"') {
      let j = i + 1;
      while (j < s.length && s[j] !== '"') j += s[j] === '\\' ? 2 : 1;
      words.push(JSON.parse(s.slice(i, j + 1)) as string);
      i = j + 1;
    } else {
      let j = i;
      while (j < s.length && s[j] !== ' ') j++;
      words.push(s.slice(i, j));
      i = j;
    }
  }
  return words;
}

/** The options of `gh run view` that take a value (`gh run view --help`): as the next word, behind `=`, or for a short one in the same word. */
const GH_VALUE_OPTIONS = new Set(['-R', '--repo', '-a', '--attempt', '-j', '--job', '-q', '--jq', '--json', '-t', '--template']);

/** A CI proof command: its words, where the program and the run number stand (`at` -1: no number) and the repository it names. */
interface CiCommand { words: string[]; gh: number; at: number; number: string | null; repo: string | undefined; namesPart: boolean }

/** The option of a dashed word that takes a value, and that value when the word itself holds it. Short options are read letter by letter, as `gh` does. */
function ghOption(word: string): { name: string; value?: string } | null {
  if (word.startsWith('--')) {
    const [name, ...rest] = word.split('=');
    return GH_VALUE_OPTIONS.has(name) ? { name, ...(rest.length ? { value: rest.join('=') } : {}) } : null;
  }
  for (let i = 1; i < word.length; i++) {
    if (!GH_VALUE_OPTIONS.has(`-${word[i]}`)) continue;
    const value = word.slice(i + 1).replace(/^=/, '');
    return { name: `-${word[i]}`, ...(value ? { value } : {}) };
  }
  return null;
}

/**
 * The one rule for what a CI proof is: some word is the program `gh` (or a path ending in `/gh`) and what follows it is,
 * without the options, `run`, `view` and at most the run number. The words in front of it are not judged (`env`, `nice`,
 * `time`); each `gh` word is tried. Null for any other command.
 */
function ciCommand(command: string | undefined): CiCommand | null {
  if (!command) return null;
  let words: string[];
  try { words = splitCommand(command); } catch { return null; }
  for (let gh = 0; gh < words.length; gh++) {
    const found = /(^|\/)gh$/.test(words[gh]) ? runView(words, gh) : null;
    if (found) return found;
  }
  return null;
}

/** The CI proof command whose program stands at `gh`, or null when what follows it is no `run view [number]`. */
function runView(words: string[], gh: number): CiCommand | null {
  const left: number[] = [];
  let repo: string | undefined;
  let namesPart = false; // `--job`, `--attempt`: a part of one run
  for (let i = gh + 1; i < words.length; i++) {
    if (!words[i].startsWith('-')) { left.push(i); continue; }
    const option = ghOption(words[i]);
    if (!option) continue;
    const value = option.value ?? words[++i];
    if (option.name === '-R' || option.name === '--repo') repo = value;
    if (['-j', '--job', '-a', '--attempt'].includes(option.name)) namesPart = true;
  }
  const [run, view, number] = left.map(i => words[i]);
  if (run !== 'run' || view !== 'view' || left.length > 3 || (number !== undefined && !/^\d+$/.test(number))) return null;
  return { words, gh, at: left[2] ?? -1, number: number ?? null, repo, namesPart };
}

/** The run number of a CI proof command; null when it names none or the command is no CI proof. */
export function ciRunNumber(command: string | undefined): string | null {
  return ciCommand(command)?.number ?? null;
}

/** Programs that only start another one, each with its options that take the next word as their value. */
const STARTERS: Record<string, string[]> = {
  env: ['-u', '--unset', '-C', '--chdir', '-S', '--split-string'], nice: ['-n', '--adjustment'], nohup: [], command: [],
  time: ['-o', '--output', '-f', '--format'], timeout: ['-s', '--signal', '-k', '--kill-after'], caffeinate: ['-t', '-w'],
};

/** The first option of `options` in the word `w` (`--name`, `--name=v`, `-n`, `-nv`, or behind other short ones: `-in`); `value` is undefined when it is the next word. */
function valueOption(w: string, options: string[]): { name: string; value?: string } | null {
  if (w.startsWith('--')) {
    const [name, ...rest] = w.split('=');
    return options.includes(name) ? { name, value: rest.length ? rest.join('=') : undefined } : null;
  }
  for (let k = 1; k < w.length; k++) if (options.includes(`-${w[k]}`)) return { name: `-${w[k]}`, value: w.slice(k + 1) || undefined };
  return null;
}

/** The program a command runs: what stands behind the assignments and the starters with their options (`timeout` also takes a duration). */
function programOf(words: string[]): string {
  let w = words;
  for (;;) {
    while (/^[A-Za-z_]\w*=/.test(w[0] ?? '')) w = w.slice(1);
    const name = (w[0] ?? '').replace(/^.*\//, '');
    if (!Object.prototype.hasOwnProperty.call(STARTERS, name)) return name;
    let i = 1;
    while (i < w.length && w[i].startsWith('-')) {
      if (w[i] === '--') { i++; break; }
      const o = valueOption(w[i], STARTERS[name]);
      if (o && /^(-S|--split-string)$/.test(o.name)) return programOf([...(o.value ?? w[i + 1] ?? '').trim().split(/\s+/), ...w.slice(o.value === undefined ? i + 2 : i + 1)]); // its value is the start of a command
      i += o && o.value === undefined ? 2 : 1;
    }
    w = w.slice(name === 'timeout' ? i + 1 : i);
  }
}

/** A run whose program is `gh` or `glab`: it asks a server and runs no test, so its exit code is the question's or the build's. */
export function isServerQuestion(p: Pick<RunRecord, 'command'>): boolean {
  if (ciCommand(p.command)) return true;
  try { return ['gh', 'glab'].includes(programOf(splitCommand(p.command ?? ''))); } catch { return false; }
}

/** A CI answer as text: without colour codes and byte order marks. */
const plainAnswer = (text: string): string => text.replace(/\x1b\[[0-?]*[ -/]*[@-~]|\ufeff/g, '');

/** Where the bracket that opens at `from` closes (the index after it); 0 when it does not close as JSON would. */
function jsonEnd(text: string, from: number): number {
  const open: string[] = [];
  let quoted = false;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '\\') i++;
      else if (c === '"') quoted = false;
      else if (c === '\n') return 0;
    } else if (c === '"') quoted = true;
    else if (c === '{' || c === '[') open.push(c === '{' ? '}' : ']');
    else if (c === '}' || c === ']') {
      if (open.pop() !== c) return 0;
      if (open.length === 0) return i + 1;
    }
  }
  return 0;
}

/** Each JSON object or list that stands in the text; what is inside one is not looked at by itself. */
function jsonValues(text: string): unknown[] {
  const values: unknown[] = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== '{' && text[i] !== '[') continue;
    const end = jsonEnd(text, i);
    if (!end) continue;
    try { values.push(JSON.parse(text.slice(i, end))); i = end - 1; } catch { /* no JSON here: look from the next bracket */ }
  }
  return values;
}

/**
 * The result a saved GitHub answer gives for its CI run: `success` only when every answer in the text says so, else the first
 * other one (`''`: not finished; `null`: an answer that names none); `undefined` when the text holds no answer. An answer is a
 * JSON object with an own field `headSha` or `conclusion`, wherever it stands in the text.
 */
export function ciConclusion(text: string): string | null | undefined {
  const results: (string | null)[] = [];
  for (const v of jsonValues(plainAnswer(text))) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
    if (!Object.prototype.hasOwnProperty.call(v, 'headSha') && !Object.prototype.hasOwnProperty.call(v, 'conclusion')) continue;
    const c = (v as { conclusion?: unknown }).conclusion;
    results.push(typeof c === 'string' ? c : null);
  }
  const other = results.find(c => c !== 'success');
  return other !== undefined ? other : results.length ? 'success' : undefined;
}

/** True when the command names a job or an attempt: it belongs to the old run, so it cannot record a new one. */
export function ciNamesPart(command: string | undefined): boolean {
  return !!ciCommand(command)?.namesPart;
}

/** A current-code CI proof with the field `ci_conclusion` that is not green: the result `success` of a named commit together with exit code 0. */
export function ciNotGreen(p: RunRecord): boolean {
  return !p.old_code && p.ci_conclusion !== undefined && (p.ci_conclusion !== 'success' || p.exit_code !== 0 || !p.ci_head_sha);
}

/** What the result of its CI run holds against a current-code proof, whatever its exit code; null when nothing. */
function ciResultReason(p: RunRecord): string | null {
  if (p.old_code || p.ci_conclusion === undefined || (p.ci_conclusion === 'success' && p.ci_head_sha)) return null;
  const run = `CI run ${ciRunNumber(p.command) ?? '?'}`;
  if (p.ci_conclusion === null || p.ci_conclusion === 'success') return `the answer of ${run} names no ${p.ci_conclusion === null ? 'result' : 'commit'}; record it with --json headSha,conclusion, then kg change evidence retire ${p.id} --reason TEXT`;
  return p.ci_conclusion === '' ? `${run} has not finished` : `${run} ended ${p.ci_conclusion}`;
}

/** The command of a CI proof with its run number written `<run id>` (the key the newest proof of the same options replaces older ones by, and the text rerun prints); null for any other command. */
export function ciCommandTemplate(command: string | undefined): string | null {
  const c = ciCommand(command);
  return c ? c.words.map((x, i) => (i === c.at ? '<run id>' : quoteArg(x))).join(' ') : null;
}

/** The command that asks for the result, for a proof whose answer named none: the words in front of `gh` and the program path kept, the repository as `-R`. */
export function ciAskTemplate(command: string | undefined): string | null {
  const c = ciCommand(command);
  return c ? [...c.words.slice(0, c.gh + 1).map(quoteArg), 'run view <run id> --exit-status --json headSha,conclusion', ...(c.repo ? ['-R', quoteArg(c.repo)] : [])].join(' ') : null;
}

/** The run number of a CI proof, from its command or from its marker line. */
export function proofRunNumber(p: Pick<RunRecord, 'command' | 'ci_run'>): string {
  return ciRunNumber(p.command) ?? p.ci_run ?? '?';
}

/**
 * The one rule for the command to run again for an out-of-date or failed CI proof, asked by rerun and `validate`; null for any
 * other record. `asks`: the recorded command cannot prove the row (its answer named no result or no commit, or it names a job or an
 * attempt), so the command that asks for the result stands in its place. A marker proof's command holds no run number.
 */
export function ciAgain(p: RunRecord): { command: string; asks: boolean } | null {
  const recorded = ciCommandTemplate(p.command) ?? (p.ci_run ? p.command ?? null : null);
  if (!recorded) return null;
  const asks = p.ci_conclusion === null || (p.ci_conclusion !== undefined && (!p.ci_head_sha || ciNamesPart(p.command)));
  return { command: asks ? ciAskTemplate(p.command) as string : recorded, asks };
}

/** `evidence run|manual|attach --row`: null when every id is an evidence row of the packet, else one line naming the first fault. */
export function rowIdProblem(o: Pick<Opened, 'set'>, model: PacketModel | null, ids: string[]): string | null {
  const table = model ? evidenceTable(o, model) : null;
  const ev = !model ? [] : (table?.rows_for ?? []).filter(r => r !== 'requirements').flatMap(r => (model.byRole[r] ?? []).map(it => it.id));
  if (ev.length === 0) return 'cannot check --row: the packet has no readable evidence items | fix: kg change lint';
  for (const id of ids) {
    if (ev.includes(id)) continue;
    const task = (model?.byRole.tasks ?? []).find(t => t.id === id);
    if (model && (task || (model.byRole.edge_cases ?? []).some(e => e.id === id))) {
      // a task's own proofs, else those of the requirements and edge cases it names; an edge case's are the proofs that list it
      const own = task ? ev.filter(x => task.refs.includes(x)) : [];
      const reached = new Set((task ? task.refs : [id]).flatMap(r => evidenceFor(r, model).map(e => e.id)));
      const leads = own.length > 0 ? own : ev.filter(x => reached.has(x));
      if (leads.length > 0) return `${id} is ${task ? 'a task' : 'an edge case'}, proven through ${leads.join(', ')} | fix: --row ${leads.join(',')}${leads.length > 1 ? ' (keep only those this command proves)' : ''}`;
    }
    const req = (model?.byRole.requirements ?? []).find(r => r.id === id);
    const through = req && model ? evidenceFor(id, model).map(e => e.id) : [];
    if (through.length > 0) return `${id} is a requirement, proven through ${through.join(', ')} | fix: --row ${through.join(',')}`;
    return `${id} is not an evidence row of this packet | fix: one of ${ev.join(', ')}`;
  }
  return null;
}

export class DirtyTreeError extends Error {}
/** A command that cannot serve as proof (a machine path, an uncommitted file): nothing is run or recorded; exit 2. */
export class CommandRefusedError extends Error {}
/** A caller mistake in `evidence attach` (missing steps or rows, a symlink, not a file): one line, exit 2. */
export class AttachError extends Error {}

export interface CaptureOptions {
  root: string; packetDir: string; packet: PacketJson; remote: string;
  rows: string[]; argv: string[]; allowDirty: boolean; tailLines: number; oldCode?: boolean;
  onOutput?: (chunk: Buffer, stream: 'out' | 'err') => void;
}

function saveRecord(packetDir: string, rec: Omit<RunRecord, 'id'>, output?: Buffer): RunRecord {
  const full = { ...rec, id: recordId(rec) } as RunRecord;
  mkdirSync(join(packetDir, RUNS_DIR), { recursive: true });
  writeFileSync(join(packetDir, RUNS_DIR, `${full.id}.json`), `${JSON.stringify(full, null, 2)}\n`);
  if (output) writeFileSync(join(packetDir, RUNS_DIR, `${full.id}.log`), output);
  return full;
}

/** `opened`: the packet as the command found it; its branch is the one `hash` describes, whatever a rebind did meanwhile. */
function noteOriginHash(packetDir: string, opened: PacketJson, hash: string): void {
  if (opened.branch !== opened.origin_branch || opened.origin_diff_hashes.includes(hash)) return;
  updatePacket(packetDir, p => {
    if (p.origin_diff_hashes.includes(hash)) return false;
    p.origin_diff_hashes.push(hash);
  });
}

/**
 * Why the folder cannot prove a merged change (R-11 of knowle-5rcv8aq, knowle-h0coq7c), else null: it does not hold `end`, the last commit
 * of the change (`holds`), or it has a difference of its own (`own`). `proofHash` and `evidence rerun` ask here.
 */
export function unfitFolder(root: string, remote: string, packet: PacketJson, d: DiffHash): { end: string; holds: boolean; own: DiffHash } | null {
  if (!d.merged) return null;
  const end = 'why' in d.merged ? packetHead(root, packet) : d.merged.head;
  // a local target ahead of the remote one would be compared with itself, so the remote one is asked when it holds the merge
  const remoteRef = `${remote}/${packet.target}`;
  const own = diffHash(root, remote, packet.target, { base: commitMergedInto(root, end, [remoteRef]) ? remoteRef : undefined }); // plain-diff-hash: what this folder holds of its own
  const holds = commitMergedInto(root, end, ['HEAD']);
  return holds && own.empty ? null : { end, holds, own };
}

/**
 * The diff an ordinary proof (no CI run) is recorded for. A merged packet's hash is the same in every folder, so it counts only in a
 * folder that can prove the change; elsewhere the record gets that folder's own diff.
 */
function proofHash(root: string, remote: string, packet: PacketJson, d: DiffHash): string {
  return unfitFolder(root, remote, packet, d)?.own.hash ?? d.hash;
}

export function captureRun(o: CaptureOptions): Promise<{ record: RunRecord; exitCode: number }> {
  return withGitCache(() => captureRunRun(o));
}

async function captureRunRun(o: CaptureOptions): Promise<{ record: RunRecord; exitCode: number }> {
  if (o.argv.length === 0) throw new Error('no command after --');
  const refused = checkProofCommand({ mode: 'record', root: o.root, head: 'HEAD', words: o.argv });
  if (refused.length > 0) throw new CommandRefusedError(formatProofProblems(refused));
  const dirty = isDirty(o.root);
  if (dirty && !o.allowDirty) throw new DirtyTreeError('the working tree has changes outside the KG data folders; commit them, or pass --allow-dirty (such a run never proves a row)');
  const d = packetDiffHash(o.root, o.remote, o.packet);
  const held = proofHash(o.root, o.remote, o.packet, d); // of the folder as the command finds it
  const started = new Date();
  const chunks: Buffer[] = [];
  const exitCode = await new Promise<number>((resolveExit) => {
    const child = spawn(o.argv[0], o.argv.slice(1), { cwd: o.root, stdio: ['inherit', 'pipe', 'pipe'] });
    child.stdout.on('data', (c: Buffer) => { chunks.push(c); o.onOutput?.(c, 'out'); });
    child.stderr.on('data', (c: Buffer) => { chunks.push(c); o.onOutput?.(c, 'err'); });
    child.on('error', (e) => { const b = Buffer.from(`${e.message}\n`); chunks.push(b); o.onOutput?.(b, 'err'); resolveExit(127); });
    child.on('close', (code, signal) => resolveExit(code ?? (signal ? 128 : 1)));
  });
  dropGitCache(); // the proof command may have committed, checked out or reset: no answer from before it may be reused
  const output = Buffer.concat(chunks);
  const lines = output.toString('utf-8').replace(/\n$/, '').split('\n');
  // A failed run also keeps the lines that name the failure (a check line with the failure mark, an Error: line), in front of the
  // last lines, so a failing check far from the end is not lost (r-47e51556 of goal-test lost its failing line this way).
  let tail = '';
  if (o.tailLines > 0 && output.length > 0) {
    const last = lines.slice(-o.tailLines);
    const named = exitCode === 0 ? [] : lines.slice(0, Math.max(0, lines.length - last.length)).filter(l => /^\s*(❌|Error:|Fatal error:)/.test(l)).slice(0, 5);
    tail = [...named, ...last].join('\n');
  }
  const command = o.argv.map(quoteArg).join(' ');
  const isCi = !!ciCommand(command);
  // the marker counts on the first line only, in its exact form, whatever program printed it
  const marker = isCi ? null : /^ci-run: (\d+) ([0-9a-f]{40})\r?$/.exec(lines[0]);
  const ciSha = isCi ? /"headSha"\s*:\s*"([0-9a-f]{40})"/.exec(plainAnswer(output.toString('utf-8')))?.[1] : marker?.[2];
  // a CI proof of a merged change is about the merged commits, whatever this folder holds
  const headSha = ciSha && d.merged ? proofHead(o.root, o.packet, d, ciSha) : d.range.head;
  const record = saveRecord(o.packetDir, {
    schema: 'kg-pr-run/1', kind: 'run', rows: o.rows, command,
    exit_code: exitCode, started_at: started.toISOString(), duration_ms: Math.round(Date.now() - started.getTime()),
    output_sha256: sha256Hex(output), output_bytes: output.length, tail,
    diff_hash: ciSha ? d.hash : held, head_sha: headSha, dirty, kg_version: getRuntimeVersion(), ...(o.oldCode ? { old_code: true } : {}), ...(ciSha ? { ci_head_sha: ciSha } : {}), ...(isCi ? { ci_conclusion: ciConclusion(output.toString('utf-8')) ?? null } : {}), ...(marker ? { ci_run: marker[1] } : {}),
  }, output);
  noteOriginHash(o.packetDir, o.packet, d.hash);
  return { record, exitCode };
}

export function recordManual(o: { root: string; packetDir: string; packet: PacketJson; remote: string; rows: string[]; steps: string; observed: string; held: boolean; by: string }): RunRecord {
  const d = packetDiffHash(o.root, o.remote, o.packet);
  const record = saveRecord(o.packetDir, {
    schema: 'kg-pr-run/1', kind: 'manual', rows: o.rows, steps: o.steps, observed: o.observed, by: o.by,
    exit_code: o.held ? 0 : 1, started_at: new Date().toISOString(), duration_ms: 0,
    diff_hash: proofHash(o.root, o.remote, o.packet, d), head_sha: d.range.head, dirty: isDirty(o.root), kg_version: getRuntimeVersion(),
  });
  noteOriginHash(o.packetDir, o.packet, d.hash);
  return record;
}

// ---------- attached files (U6b) ----------

const KIND_BY_EXT: Record<string, string> = {
  png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', bmp: 'image', svg: 'image', heic: 'image',
  mp4: 'video', mov: 'video', webm: 'video', mkv: 'video', m4v: 'video', avi: 'video',
  log: 'log', txt: 'log', out: 'log', har: 'har', json: 'json', csv: 'csv',
  md: 'report', html: 'report', htm: 'report', pdf: 'report', xml: 'report',
};
/** Extensions whose bytes are text a reviewer can read inline (the PR/MR body shows them in a collapsed block). */
const TEXT_EXT = new Set(['log', 'txt', 'out', 'har', 'json', 'csv', 'md', 'xml']);

const extOf = (name: string): string => extname(name).slice(1).toLowerCase();
/** The kind of an evidence file, from its extension: image, video, log, har, json, csv, report or other. */
export function fileKindOf(name: string): string { return KIND_BY_EXT[extOf(name)] ?? 'other'; }
/** True when the file is text a reviewer can read inline. */
export function isTextFile(name: string): boolean { return TEXT_EXT.has(extOf(name)); }

/** `evidence/<sha8>-<name>` -> `<name>`: what a reader calls the file. */
export function fileLabel(storedName: string): string {
  return basename(storedName).replace(/^[0-9a-f]{8}-/, '');
}

/** True for `evidence/<one segment>`: the only shape `attachFile` writes. A hand-edited record may say anything (M2). */
export function isSafeEvidenceName(name: string | undefined): name is string {
  return !!name && name.startsWith(`${EVIDENCE_DIR}/`) && !/[\\/]/.test(name.slice(EVIDENCE_DIR.length + 1)) && !name.includes('..') && name.length > EVIDENCE_DIR.length + 1;
}

/** The one X3 path check for a file record: its copy under the packet folder, or null when the recorded name is not safe. */
export function evidenceFilePath(packetDir: string, rec: Pick<RunRecord, 'file_name'>): string | null {
  return isSafeEvidenceName(rec.file_name) ? join(packetDir, rec.file_name) : null;
}

/** sha256 of a file, read in chunks (a video never sits in memory). */
export function hashFile(path: string): string {
  const h = createHash('sha256');
  const fd = openSync(path, 'r');
  try {
    const buf = Buffer.allocUnsafe(1 << 20);
    for (let n = readSync(fd, buf, 0, buf.length, null); n > 0; n = readSync(fd, buf, 0, buf.length, null)) h.update(buf.subarray(0, n));
  } finally { closeSync(fd); }
  return h.digest('hex');
}

/**
 * What an evidence text file or a replay step may hold that must not leave the machine (H2): the run-record patterns plus
 * credentials headers. Three kinds of match, judged differently (dogfood item 59):
 *  - a key match (token, password, secret, api key, bearer; authorization; cookie) is judged per line, and does not count
 *    when the rest of the line after its colon or equals sign is only a mask: blank space, at most one word of letters, `***`
 *    (what GitHub prints for a secret it masks, e.g. `token: ***`, `AUTHORIZATION: basic ***`), nor when it is prose or a
 *    placeholder (`keyMatchIsQuiet`: a passing test line with a colon, or an equals sign and a space, after the word; an
 *    equals sign followed by nothing, `...`, `…` or `<word>`);
 *  - a long value (`=` then 32 or more of letters, digits, `+/_-`) is judged per match, and does not count when it sits
 *    starts with `/` (a folder path) and, when it opened with a quote, the quote closes again on the same line;
 *  - a private-key header (`-----BEGIN ... PRIVATE KEY-----`) judges the whole text.
 * Any other match counts, so a real secret still warns.
 */
const KEY_MATCHES = [
  /(api[_-]?key|token|secret|password|passwd|bearer)\s*[=:]/gi,
  /["']?authorization["']?\s*[=:]/gi,
  /["']?(set-)?cookie["']?\s*[=:]/gi,
];
/** A private-key header (RSA, EC, OPENSSH, PGP ... BLOCK); a certificate, a public key or a sentence naming the rule is not a secret. */
const PRIVATE_KEY_HEADER = /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY(?: BLOCK)?-----/;
const MASKED_REST = /^\s*(?:[A-Za-z]+\s+)?\*\*\*\s*$/;
const LONG_VALUE = /=(\s*)(["']?)([A-Za-z0-9+/_-]{32,})/g;
/** A line a test runner prints for a passed test: a leading check mark, or the TAP form `ok <n>` (`not ok` and `okay` are not). */
const PASSING_LINE = /^\s*(?:✅|✓|✔|ok [0-9]+(?=\s|$))/u;
/** What people write in replay steps in place of a value: `...`, `…` or `<word>`, not the start of a longer value. */
const PLACEHOLDER_REST = /^(?:\.\.\.|…|<[A-Za-z0-9_-]+>)(?![A-Za-z0-9+/_-])/u;

/** A key match is not a secret when its line is a passing test line and a colon (or an equals sign and a space) follows it, or when an equals sign is followed by nothing or a placeholder. */
function keyMatchIsQuiet(line: string, sign: string, rest: string): boolean {
  if (PASSING_LINE.test(line) && (sign === ':' || (sign === '=' && /^\s/.test(rest)))) return true;
  return sign === '=' && (rest === '' || PLACEHOLDER_REST.test(rest));
}

export function looksLikeSecret(text: string): boolean {
  if (PRIVATE_KEY_HEADER.test(text)) return true;
  for (const line of text.split(/\r?\n/)) {
    for (const re of KEY_MATCHES) {
      for (const m of line.matchAll(re)) {
        const rest = line.slice((m.index ?? 0) + m[0].length);
        if (!keyMatchIsQuiet(line, m[0].slice(-1), rest) && !MASKED_REST.test(rest)) return true;
      }
    }
  }
  for (const m of text.matchAll(LONG_VALUE)) {
    const [, blank, quote, value] = m;
    if (value.startsWith('/') && (!quote || closedOnLine(text, (m.index ?? 0) + 1 + blank.length, quote))) continue;
    return true;
  }
  return false;
}

/** The quote opened at `at` is closed again before the line ends. */
function closedOnLine(text: string, at: number, quote: string): boolean {
  const end = text.indexOf('\n', at);
  return text.slice(at + 1, end === -1 ? undefined : end).includes(quote);
}

/** Untracked or changed paths outside the KG data folders: why a tree is dirty (M4). */
export function dirtyPaths(root: string): string[] {
  const owned = KG_OWNED_FILES.map(p => `:(exclude)${p}`);
  return git(root, ['status', '--porcelain', '--untracked-files=all', '--', '.', ...KG_DATA_EXCLUDES, ...owned]).stdout
    .split('\n').filter(Boolean).map(l => l.slice(3));
}

export interface AttachOptions { root: string; packetDir: string; packet: PacketJson; remote: string; rows: string[]; source: string; steps: string; by: string; oldCode?: boolean }

/**
 * `kg pr evidence attach`: copy any file into the packet's gitignored `evidence/` folder and record it in the ledger
 * (kind `file`, X3-hashed like a run, with who attached it). The record is tied to the diff hash at attach time, so a
 * later change makes it stale exactly like a run (E1, E2, W4 at tick); a new attach for a row after a change replaces
 * that row's earlier files (fileProofs), and `detachFile` removes one by hand. A dirty tree is recorded and never proves
 * a row. A symlink (the source, or the evidence folder) and an empty file are refused.
 */
export function attachFile(o: AttachOptions): RunRecord {
  const steps = o.steps.replace(/\s+/g, ' ').trim();
  if (!steps) throw new AttachError('--steps is required: write the steps a reviewer follows to replay what the file shows');
  if (o.rows.length === 0) throw new AttachError('--row IDS is required: name the evidence item(s) the file proves');
  let st;
  try { st = lstatSync(o.source); } catch { throw new AttachError(`${o.source} does not exist`); }
  if (st.isSymbolicLink()) throw new AttachError(`${o.source} is a symbolic link; attach the file itself`);
  if (!st.isFile()) throw new AttachError(`${o.source} is not a regular file`);
  if (st.size === 0) throw new AttachError(`${o.source} is empty; an empty file proves nothing`);
  const sha = hashFile(o.source);
  const dir = join(o.packetDir, EVIDENCE_DIR);
  const link = firstSymlink(dir);
  if (link) throw new AttachError(`${link} is a symbolic link; kg writes no evidence through it`);
  const safe = basename(o.source).replace(/[^A-Za-z0-9._-]/g, '_').slice(-80);
  const stored = `${sha.slice(0, 8)}-${safe}`;
  mkdirSync(dir, { recursive: true });
  copyFileSync(o.source, join(dir, stored));
  const d = packetDiffHash(o.root, o.remote, o.packet);
  const record = saveRecord(o.packetDir, {
    schema: 'kg-pr-run/1', kind: 'file', rows: o.rows, steps, by: o.by,
    file_name: `${EVIDENCE_DIR}/${stored}`, file_kind: fileKindOf(safe), file_sha256: sha, file_bytes: st.size,
    exit_code: 0, started_at: new Date().toISOString(), duration_ms: 0,
    diff_hash: proofHash(o.root, o.remote, o.packet, d), head_sha: d.range.head, dirty: isDirty(o.root), kg_version: getRuntimeVersion(), ...(o.oldCode ? { old_code: true } : {}),
  });
  noteOriginHash(o.packetDir, o.packet, d.hash);
  return record;
}

/** `kg pr evidence detach <record id>`: drop one attached-file record and, when no other record uses it, its copy. */
export function detachFile(packetDir: string, id: string): RunRecord {
  const { records } = loadLedger(packetDir);
  const rec = records.find(r => r.id === id);
  if (!rec) throw new AttachError(`no record ${id} in the ledger`);
  if (rec.kind !== 'file') throw new AttachError(`${id} is a ${rec.kind} record, not an attached file; only attached files are detached`);
  rmSync(join(packetDir, RUNS_DIR, `${id}.json`), { force: true });
  const path = evidenceFilePath(packetDir, rec);
  if (path && !records.some(r => r.id !== id && r.kind === 'file' && r.file_name === rec.file_name)) rmSync(path, { force: true });
  return rec;
}

/**
 * `kg pr evidence retire <record id> --reason TEXT`: the record (run, manual check or attached file) no longer counts.
 * There is no undo: a wrong retire is fixed by a new proof. The record's own file is not touched.
 */
export function retireRecord(packetDir: string, id: string, reason: string, by: string): Retirement {
  const why = reason.replace(/\s+/g, ' ').trim();
  if (!why) throw new AttachError('--reason is required: say why this record no longer counts');
  const all = loadLedger(packetDir);
  if (all.retired.some(r => r.id === id)) throw new AttachError(`${id} is already retired`);
  if (!all.records.some(r => r.id === id)) throw new AttachError(`no record ${id} in the ledger`);
  const rec: Retirement = { schema: 'kg-pr-retire/1', id, reason: why, by, at: new Date().toISOString() };
  mkdirSync(join(packetDir, RETIRED_DIR), { recursive: true });
  writeFileSync(join(packetDir, RETIRED_DIR, `${id}.json`), `${JSON.stringify(rec, null, 2)}\n`);
  return rec;
}

/** One line of the evidence-files table: a proof row and the latest record of one file proving it. */
export interface FileProof { row: string; rec: RunRecord }

/**
 * The attached files that count: per row, the records captured for the same diff as that row's newest current-code file
 * record (a new attach after a change replaces the old capture; several files for one diff add up), the latest per (row,
 * sha256), plus every old-code file (latest per row and sha256), which no newer file replaces.
 */
export function fileProofs(records: RunRecord[]): FileProof[] {
  const files = records.filter(r => r.kind === 'file');
  const newest = new Map<string, string>();
  for (const r of files) if (!r.old_code) for (const row of r.rows) newest.set(row, r.diff_hash);
  const byKey = new Map<string, FileProof>();
  // an old-code file stays whatever newer files the row gets: it shows the code before the fix, whose hash never comes back
  for (const r of files) for (const row of r.rows) {
    if (r.old_code) byKey.set(`old|${row}|${r.file_sha256}`, { row, rec: r });
    else if (newest.get(row) === r.diff_hash) byKey.set(`${row}|${r.file_sha256}`, { row, rec: r });
  }
  return [...byKey.values()];
}

/**
 * One line per attached file whose content stopped counting for some rows between two readings of the ledger (`before`,
 * `after` of `fileProofs`): a new capture of a changed tree hides the rows' older captures. A record hidden for several rows
 * gives one line naming them all.
 */
export function hiddenCaptureLines(before: FileProof[], after: FileProof[]): string[] {
  const kept = new Set(after.map(p => `${p.row}|${p.rec.file_sha256}`)); // fileProofs keeps one record per row and content: the same content again hides nothing
  const hidden = new Map<string, { rec: RunRecord; rows: string[] }>();
  for (const p of before) {
    if (p.rec.old_code) continue; // an old-code file is never hidden
    if (kept.has(`${p.row}|${p.rec.file_sha256}`)) continue;
    const h = hidden.get(p.rec.id) ?? { rec: p.rec, rows: [] };
    h.rows.push(p.row);
    hidden.set(p.rec.id, h);
  }
  return [...hidden.values()].map(h => `attached:${h.rec.id} ${h.rec.file_name} for ${h.rows.join(', ')} was captured for an earlier diff, so it stopped counting when the code changed and now leaves the evidence files table; capture it again if ${h.rows.join(', ')} still ${h.rows.length === 1 ? 'needs' : 'need'} it`);
}

export function fileCells(table: TableDecl, p: FileProof): string[] {
  return table.columns.map(c => c.role === 'proof_row' ? p.row
    : c.role === 'file' ? p.rec.file_name ?? ''
    : c.role === 'kind' ? p.rec.file_kind ?? ''
    : c.role === 'sha256' ? (p.rec.file_sha256 ?? '').slice(0, 12)
    : c.role === 'steps' ? p.rec.steps ?? ''
    : '');
}

import { existsSync as exists2 } from 'fs';
import { parseFile, type Item, type ParsedFile, type ParsedSection } from './roles-parse.js';
import { renderSkeleton, tableRow } from './render.js';
import { getSetting } from './settings.js';
import { loadPacketModel, type Opened, type PacketModel } from './packet-store.js';
import type { TableDecl, RoleSection } from './templates.js';

export type RowStatus = 'pass' | 'fail' | 'not_proven';
export interface ExpectedRow { id: string; text: string; derived: boolean; evIds: string[]; proofs: RunRecord[]; status: RowStatus; evidence: string }

export const BYPASS_PREFIX = '- Gate bypassed ';
export const DIFF_LINE = /^Diff hash: (sha256:[0-9a-f]{64}) /;

/** The latest record per command (manual: per steps) whose rows name `id`, plus the attached files that count for it (fileProofs). */
export function latestProofs(id: string, records: RunRecord[]): RunRecord[] {
  const byKey = new Map<string, RunRecord>();
  for (const r of records) {
    if (!r.rows.includes(id) || r.kind === 'file') continue;
    // an old-code run and a current-code run of the same command are two proofs: the red run and the green one
    // a CI proof keys on its command without the run number: the newest CI proof with the same options replaces the older ones
    const cmd = (r.kind === 'run' ? ciCommandTemplate(r.command) : null) ?? r.command;
    byKey.set(r.kind === 'run' ? `${r.old_code ? 'old' : ''}run:${cmd}` : `manual:${r.steps}`, r); // records are oldest first
  }
  return [...byKey.values(), ...fileProofs(records).filter(p => p.row === id).map(p => p.rec)];
}

export type ProofState = 'ok' | 'failed' | 'dirty' | 'stale';
export interface ProofJudgement { state: ProofState; /** why the proof does not count; empty when `ok` */ reason: string }

/**
 * The one judge of a proof record, shared by the row status, W4, E2, E8 and rerun. `hash` is the diff hash the proof must
 * match; null skips the staleness check (a tick judges the proof of the moment).
 * A current-code proof: failed on a non-zero exit, a commit mismatch or a CI result that is not `success`, dirty when it ran
 * in a dirty tree, stale when captured for another diff (a non-zero exit and a CI result are stale then, not failed). An old-code proof (`old_code`) is never stale: a run counts for exit 1 to 125 and fails for a command that asks a server (`isServerQuestion`), for 0 (the test
 * passed on the old code), 126 or 127 (the command did not start) and 128 or more (stopped); an attached file counts.
 * A dirty proof of either kind never proves. `reason` names the first fault in the order exit (with the CI result behind it), commit, CI result, dirty, stale.
 * `head` (the current head commit; lint E2 and rerun pass it, a tick and the evidence file do not): a current-code CI proof that
 * holds `ci_head_sha` for another commit is stale, whatever the diff hash, because the run tested other code than the head now holds.
 */
export function proofState(p: RunRecord, hash: string | null, head?: string): ProofJudgement {
  const what = `${p.kind} ${p.id}`;
  if (p.old_code && p.kind === 'run') {
    const e = p.exit_code;
    if (isServerQuestion(p)) return { state: 'failed', reason: `old-code run ${p.id} asks a server and runs no test: how it ends does not show which test failed on the old code` };
    // a CI proof says which tests passed on a commit; its failing exit code is the wrapper's, not a test that failed on the old code
    if (p.ci_run && e !== 0) return { state: 'failed', reason: `old-code run ${p.id} is a CI proof with exit ${e}: it shows no failing test` };
    if (e === 0) return { state: 'failed', reason: `old-code run ${p.id} exit 0: the test passed on the old code` };
    if (e === 126 || e === 127) return { state: 'failed', reason: `old-code run ${p.id} exit ${e}: the command did not start` };
    if (e >= 128) return { state: 'failed', reason: `old-code run ${p.id} exit ${e}: the run was stopped or did not end normally` };
    if (e < 0) return { state: 'failed', reason: `old-code run ${p.id} exit ${e}: the run was stopped or did not end normally` };
  }
  const fresh = hash === null || p.diff_hash === hash || !!p.old_code;
  const result = ciResultReason(p);
  if (!p.old_code && p.exit_code !== 0) return { state: fresh ? 'failed' : 'stale', reason: `${what} exited ${p.exit_code}${result ? `; ${result}` : ''}` };
  if (!p.old_code && p.ci_head_sha && p.ci_head_sha !== p.head_sha) return { state: 'failed', reason: `CI run ${proofRunNumber(p)} is for commit ${p.ci_head_sha.slice(0, 7)}, recorded at ${(p.head_sha ?? '').slice(0, 7)}` };
  if (result) return { state: fresh ? 'failed' : 'stale', reason: result };
  if (p.dirty) return { state: 'dirty', reason: `${what} ran in a dirty tree` };
  if (head && !p.old_code && p.ci_head_sha && p.ci_head_sha !== head) return { state: 'stale', reason: `CI run ${proofRunNumber(p)} tested ${p.ci_head_sha.slice(0, 7)}; the head is now ${head.slice(0, 7)}` };
  if (!fresh) return { state: 'stale', reason: `${what} was captured for diff ${shortHash(p.diff_hash)}, the change is now ${shortHash(hash as string)}` };
  return { state: 'ok', reason: '' };
}

export function directStatus(proofs: RunRecord[], hash: string): RowStatus {
  const st = proofs.map(p => proofState(p, hash).state);
  if (st.includes('failed')) return 'fail';
  if (proofs.length > 0 && st.every(s => s === 'ok')) return 'pass';
  return 'not_proven';
}

/** EV items serving requirement `rid` directly or through one of its edge cases. */
export function evidenceFor(rid: string, model: PacketModel): Item[] {
  const edges = (model.byRole.edge_cases ?? []).filter(e => e.refs.includes(rid)).map(e => e.id);
  return (model.byRole.evidence_required ?? []).filter(ev => ev.refs.includes(rid) || ev.refs.some(r => edges.includes(r)));
}

const OLD_MARK = (p: RunRecord): string => `old code at ${(p.head_sha ?? '').slice(0, 7)}`;

function proofCell(p: RunRecord): string {
  const cell = p.kind === 'run' ? `run:${p.id} ${p.command}, exit ${p.exit_code}`
    : p.kind === 'file' ? `attached:${p.id} ${p.file_name}, exit ${p.exit_code}` // not `file:`, which is the citation syntax (X1)
    : `manual:${p.id} ${p.by}, exit ${p.exit_code}`;
  return p.old_code ? `${cell}, ${OLD_MARK(p)}` : cell;
}

export function evidenceTable(o: Pick<Opened, 'set'>, model: PacketModel): TableDecl | null {
  if (!model.evidenceName) return null;
  return (o.set.roles[model.evidenceName].sections ?? []).find(s => s.table && s.role === 'evidence_table')?.table ?? null;
}

/** The evidence-files table of the evidence file, or null when the template declares none (an older project template). */
export function evidenceFilesTable(o: Pick<Opened, 'set'>, model: PacketModel): TableDecl | null {
  if (!model.evidenceName) return null;
  return (o.set.roles[model.evidenceName].sections ?? []).find(s => s.table && s.role === 'evidence_files')?.table ?? null;
}

export function computeRows(o: Pick<Opened, 'set' | 'packet'>, model: PacketModel, records: RunRecord[], hash: string): ExpectedRow[] {
  const table = evidenceTable(o, model);
  if (!table) return [];
  const present = (table.rows_for ?? []).filter(role => (model.byRole[role] ?? []).length > 0);
  const direct = (id: string, text: string): ExpectedRow => {
    const proofs = latestProofs(id, records);
    return { id, text, derived: false, evIds: [], proofs, status: directStatus(proofs, hash), evidence: proofs.map(proofCell).join('; ') };
  };
  if (present.length === 0) return [];
  const rows: ExpectedRow[] = [];
  for (const role of table.rows_for ?? []) {
    for (const it of model.byRole[role] ?? []) {
      if (role !== 'requirements') { rows.push(direct(it.id, it.text)); continue; }
      const evs = evidenceFor(it.id, model);
      const st = evs.map(ev => directStatus(latestProofs(ev.id, records), hash));
      const status: RowStatus = st.includes('fail') ? 'fail' : st.length > 0 && st.every(s => s === 'pass') ? 'pass' : 'not_proven';
      rows.push({ id: it.id, text: it.text, derived: true, evIds: evs.map(e => e.id), proofs: evs.flatMap(ev => latestProofs(ev.id, records)), status, evidence: evs.map(e => e.id).join(', ') });
    }
  }
  return rows;
}

export function rowCells(table: TableDecl, row: ExpectedRow, textCells: Record<string, string> = {}): string[] {
  return table.columns.map(c => c.role === 'requirement' ? `[${row.id}] ${row.text}`
    : c.role === 'evidence' ? row.evidence
    : c.role === 'status' ? (table.status_words ?? {})[row.status]
    : textCells[c.header] ?? '');
}

export function renderTestResultBody(o: { hash: string; targetRef: string; base: string; head: string; records: RunRecord[]; retired?: Retirement[] }): string[] {
  const lines = [`Diff hash: ${o.hash} (base ${o.targetRef} ${o.base}, head ${o.head})`];
  // AC-4: only the records made at this diff hash; the ledger keeps the older ones, one line counts them
  // an old-code record is shown whatever its diff hash: it was made on the code before the fix and still counts
  const mark = (r: RunRecord): string => r.old_code ? ` (${OLD_MARK(r)})` : '';
  const shown = o.records.filter(r => r.diff_hash === o.hash || r.old_code);
  for (const r of shown) {
    if (r.kind === 'run') {
      lines.push(`- run:${r.id} exit ${r.exit_code} at ${r.started_at}${mark(r)}: ${r.command}`);
      for (const t of (r.tail ?? '').split('\n').filter(x => x.length > 0)) lines.push(`    ${t}`);
    } else if (r.kind === 'file') {
      lines.push(`- attached:${r.id} exit ${r.exit_code} at ${r.started_at}${mark(r)}: ${r.file_name} (${r.file_kind}, ${(r.file_sha256 ?? '').slice(0, 12)})`);
      lines.push(`    steps: ${r.steps}`);
    } else {
      lines.push(`- manual:${r.id} exit ${r.exit_code} at ${r.started_at} by ${r.by}`);
      lines.push(`    steps: ${r.steps}`);
      lines.push(`    seen: ${r.observed}`);
    }
  }
  if (shown.some(r => r.old_code)) lines.push('- old-code proofs count after later commits and rebases: they show the test failing on the code before the fix');
  const older = o.records.length - shown.length;
  if (older > 0) lines.push(`- earlier: ${older} record(s) made at older diffs are not shown; the ledger keeps them`);
  for (const t of o.retired ?? []) lines.push(`- retired:${t.id} by ${t.by} at ${t.at}: ${t.reason}`);
  return lines;
}

const KIND_WORD: Record<string, string> = { run: 'run', file: 'attached', manual: 'manual' };
const RECORD_LINE = /^- (run|attached|manual):(\S+) exit (-?\d+)(?=\s)/;
const RETIRED_LINE = /^- retired:(\S+) /;

/**
 * E1 for section 3 (item 29): judges the facts a reader relies on and ignores wording. `lines` are the section lines after the
 * `Diff hash:` line. Null when every expected record (the ones `renderTestResultBody` lists) has one line with its kind and exit
 * code, every record line names a record of `records` (any diff hash) with the same kind and exit code, no id is listed twice and
 * every retired record has its retirement line; else the reason. Captured output and other lines are not judged.
 */
export function testResultFault(lines: string[], records: RunRecord[], retired: Retirement[], hash: string): string | null {
  const reason = 'test result section differs from the ledger';
  const byId = new Map(records.map(r => [r.id, r]));
  const seen = new Set<string>();
  const retiredShown = new Set<string>();
  for (const l of lines) {
    const m = RECORD_LINE.exec(l);
    if (m) {
      const r = byId.get(m[2]);
      if (!r || seen.has(m[2]) || KIND_WORD[r.kind] !== m[1] || String(r.exit_code) !== m[3]) return reason;
      seen.add(m[2]);
      continue;
    }
    const t = RETIRED_LINE.exec(l);
    if (t) retiredShown.add(t[1]);
  }
  for (const r of records) if ((r.diff_hash === hash || r.old_code) && !seen.has(r.id)) return reason;
  for (const t of retired) if (!retiredShown.has(t.id)) return reason;
  return null;
}

const PROOF_TOKEN = /\b(run|attached|manual):(r-[0-9a-f]{8})\b/g;

/**
 * E1 for one row of the evidence table (item 29): true when the written cells differ from the ledger in a fact. The requirement and
 * status cells are compared as written by `rowCells`; the evidence cell of a run-proven row by its proof tokens (kind, id, order) and the
 * exit code after each; the evidence cell of a requirement row by its set of proof-row ids. Columns of role `text` are not judged.
 */
export function rowFault(table: TableDecl, cells: Record<string, string>, want: ExpectedRow): boolean {
  for (const c of table.columns) {
    const have = (cells[c.role] ?? '').trim();
    if (c.role === 'text') continue;
    if (c.role === 'requirement') { if (have !== `[${want.id}] ${want.text}`) return true; continue; }
    if (c.role === 'status') { if (have !== (table.status_words ?? {})[want.status]) return true; continue; }
    if (c.role !== 'evidence') continue;
    if (want.derived) {
      const ids = have.split(',').map(x => x.trim()).filter(x => x !== '');
      if (ids.length !== want.evIds.length || [...ids].sort().join() !== [...want.evIds].sort().join()) return true;
      continue;
    }
    const tokens = [...have.matchAll(PROOF_TOKEN)];
    if (tokens.length !== want.proofs.length) return true;
    for (let i = 0; i < tokens.length; i++) {
      const p = want.proofs[i];
      if (tokens[i][1] !== KIND_WORD[p.kind] || tokens[i][2] !== p.id) return true;
      const segment = have.slice(tokens[i].index, i + 1 < tokens.length ? tokens[i + 1].index : undefined);
      const exits = [...segment.matchAll(/, exit (-?\d+)/g)];
      if (exits.length === 0 || exits[exits.length - 1][1] !== String(p.exit_code)) return true;
    }
  }
  return false;
}

export function renderRelated(packet: { related: { ref: string; relation: string }[] }): string {
  return packet.related.length ? packet.related.map(r => `${r.ref} (${r.relation})`).join(', ') : 'none';
}

const oneLine = (t: string): string => t.replace(/\s+/g, ' ').trim();
type BypassRecord = { at: string; reason: string; command: string };

/** One list item per skip: `reason` and `command` with every run of white space (line breaks included) as one space; packet.json keeps them verbatim. */
export function bypassLines(packet: { gate_bypass: BypassRecord[] }): string[] {
  return packet.gate_bypass.map(b => `${BYPASS_PREFIX}${b.at}: ${oneLine(b.reason)} (${oneLine(b.command)})`);
}

export function sectionOf(pf: ParsedFile, role: string): ParsedSection | undefined {
  return pf.sections.find(s => s.decl.role === role);
}

/** The notes section as it holds the gate skips of packet.json: the skip lines of `noteLines` dropped, the blank end trimmed, today's skip lines appended (sync and the export copy both use it). */
export function notesWithBypass(noteLines: string[], packet: { gate_bypass: BypassRecord[] }): string[] {
  // an older build wrote a record verbatim, so a multi-line command became several lines; drop each such run as a whole, and no other line
  let lines = noteLines;
  for (const b of packet.gate_bypass) {
    const run = `${BYPASS_PREFIX}${b.at}: ${b.reason} (${b.command})`.split('\n');
    if (run.length < 2) continue;
    const kept: string[] = [];
    for (let i = 0; i < lines.length; i++) {
      if (run.every((l, k) => lines[i + k] === l)) { i += run.length - 1; continue; }
      kept.push(lines[i]);
    }
    lines = kept;
  }
  return [...trimEndBlank(lines.filter(l => !l.startsWith(BYPASS_PREFIX))), ...bypassLines(packet)];
}

function trimEndBlank(lines: string[]): string[] {
  const c = [...lines];
  while (c.length && c[c.length - 1].trim() === '') c.pop();
  return c;
}

/** Rewrite the computed parts of the evidence file (spec 9.2) and nothing else. */
export function syncEvidence(o: Opened, sessionId?: string): Promise<{ path: string; changed: boolean; prev?: string }> {
  return withGitCache(() => syncEvidenceRun(o, sessionId));
}

async function syncEvidenceRun(o: Opened, sessionId?: string): Promise<{ path: string; changed: boolean; prev?: string }> {
  const model = o.model ?? await loadPacketModel(o, sessionId);
  const name = model.evidenceName;
  if (!name) throw new Error('no file of this mode declares evidence_table');
  const roles = o.set.roles[name];
  const table = evidenceTable(o, model) as TableDecl;
  const filesTable = evidenceFilesTable(o, model);
  const path = join(o.dir, `${name}.md`);
  // git first: from the read of the proof file to its write nothing waits, so no edit and no proof made meanwhile is lost
  const d = packetDiffHash(o.project.workDir, String(getSetting(o.settings, 'pr.remote')), o.packet);
  const at = changeCommits(d); // the packet hash covers the line that names them, so a merge must not change it
  return withPacketLock(o.dir, () => {
    const packet = readPacket(o.dir); // as it is now: another command may have saved while git was asked
    const hadText = exists2(path) && readFileSync(path, 'utf-8').trim() !== '';
    if (!hadText) writeFileSync(path, renderSkeleton(roles, o.packet.title));
    const before = readFileSync(path, 'utf-8');
    const pf = parseFile(name, before, roles);
    const lines = before.replace(/\r\n/g, '\n').split('\n');
    const ledger = loadLedger(o.dir);
    const records = ledger.records;
    const rows = computeRows(o, model, records, d.hash);
    const edits: { start: number; end: number; lines: string[] }[] = [];

    const partValue: Record<string, string> = { change_ref: packet.change.url || packet.branch, commit_ref: at.head, related: renderRelated(packet) };
    for (const p of pf.parts) if (p.role in partValue) edits.push({ start: p.line, end: p.line, lines: [`${p.prefix} ${partValue[p.role]}`] });

    const pt = pf.tables.find(t => t.role === 'evidence_table');
    if (pt) {
      const textCells = new Map<string, Record<string, string>>();
      for (const r of pt.rows) if (r.id) {
        const keep: Record<string, string> = {};
        table.columns.forEach((c, i) => { if (c.role === 'text') keep[c.header] = r.cells[pt.headers.indexOf(c.header) === -1 ? i : pt.headers.indexOf(c.header)] ?? ''; });
        textCells.set(r.id, keep);
      }
      const start = (pt.separatorLine ?? pt.headerLine) + 1;
      // a row whose written cells hold the ledger's facts keeps its text (item 29); any other row is written anew
      const written = new Map(pt.rows.filter(r => r.id).map(r => [r.id as string, r]));
      edits.push({ start, end: pt.rows.length ? pt.endLine : start - 1, lines: rows.map(r => {
        const w = written.get(r.id);
        return w && !rowFault(table, w.byRole, r) ? lines[w.line - 1] : tableRow(rowCells(table, r, textCells.get(r.id)));
      }) });
    }

    // U6b: the evidence-files table is wholly computed from the ledger (kind `file`)
    const ft = pf.tables.find(t => t.role === 'evidence_files');
    if (ft && filesTable) {
      const start = (ft.separatorLine ?? ft.headerLine) + 1;
      edits.push({ start, end: ft.rows.length ? ft.endLine : start - 1, lines: fileProofs(records).map(p => tableRow(fileCells(filesTable, p))) });
    }

    const tr = sectionOf(pf, 'test_result');
    if (tr) {
      // a merged change keeps the name of the target its line has: which ref kg measures against depends on the folder
      const named = d.merged && /^Diff hash: \S+ \(base (\S+) /.exec(tr.body[0]?.text ?? '')?.[1];
      const body = renderTestResultBody({ hash: d.hash, targetRef: named || d.range.targetRef, base: at.base, head: at.head, records, retired: ledger.retired });
      // the packet hash covers this line: while the hash is unchanged keep the base and head already printed, so a sync after the merge (or the one a rerun ends with) does not change what a hand-over approval binds
      const had = DIFF_LINE.exec(tr.body[0]?.text ?? '');
      if (had && had[1] === d.hash) {
        body[0] = tr.body[0].text;
        // the packet hash covers the whole section: while it holds the ledger's facts, keep it as written, whatever build wrote it (item 29)
        if (testResultFault(trimEndBlank(tr.body.map(b => b.text)).slice(1), records, ledger.retired, d.hash) === null) body.splice(0, body.length, ...tr.body.map(b => b.text));
      }
      edits.push({ start: tr.headingLine + 1, end: tr.headingLine + tr.body.length, lines: body });
    }

    const notes = sectionOf(pf, 'notes');
    if (notes) {
      edits.push({ start: notes.headingLine + 1, end: notes.headingLine + notes.body.length, lines: notesWithBypass(notes.body.map(b => b.text), packet) });
    }

    for (const e of edits.sort((a, b) => b.start - a.start)) lines.splice(e.start - 1, e.end - e.start + 1, ...e.lines);
    let after = lines.join('\n');
    if (!after.endsWith('\n')) after += '\n';
    // the text before the latest change stays beside the file (a sync that only wrote the skeleton had no text to keep)
    const prev = hadText && after !== before ? `${path}.prev` : undefined;
    if (prev) writeFileSync(prev, before);
    if (after !== before) writeFileSync(path, after);
    return { path, changed: after !== before, prev };
  });
}

/** The lines of `kg change evidence show`: per evidence row (all, or only `only`) its status, then one line per proof, or `no proof yet`. Reads only. */
export function evidenceShowLines(o: Opened, hash: string, only: string[]): string[] {
  const records = loadLedger(o.dir).records;
  const lines: string[] = [];
  for (const ev of (o.model?.byRole.evidence_required ?? []).filter(e => only.length === 0 || only.includes(e.id))) {
    const proofs = latestProofs(ev.id, records);
    lines.push(`${ev.id} ${directStatus(proofs, hash).replace('_', ' ')}`);
    if (proofs.length === 0) { lines.push('  no proof yet'); continue; }
    for (const p of proofs) {
      const j = proofState(p, hash);
      const what = p.kind === 'run' ? (p.command ?? '') : p.kind === 'file' ? `${p.file_name} (${p.file_kind}, ${(p.file_sha256 ?? '').slice(0, 12)})` : (p.steps ?? '');
      lines.push(`  ${p.kind}:${p.id} exit ${p.exit_code} ${j.state}${j.reason ? `: ${j.reason}` : ''}: ${what}`);
    }
  }
  return lines;
}
