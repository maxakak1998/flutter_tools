/**
 * The proof-command rule: a recorded run may name only files committed in the repository (and bare programs found on
 * PATH), never a machine path and never shell code. One check, two modes:
 *  - `lint`: judges only what is the same on every machine: the command's text and the head tree (symbolic links are
 *    read from the head tree, never from the disk).
 *  - `record`: also looks at the working tree: any word naming a file or folder must be committed at HEAD, and its
 *    real path on disk must stay inside the repository.
 * Terms (Epic knowle-j6eo0y7 v2): shell code, path word, machine path, file reference.
 * The head tree is read once per context (`makeProofContext`), so a lint costs a fixed number of git processes.
 */
import { lstatSync, realpathSync } from 'fs';
import { join, posix, sep } from 'path';
import { git } from './diff-hash.js';

export interface ProofProblem { piece: string; reason: string; fix: string }
/** `planned`: the command is a promise in a plan (an evidence line), where a whole word such as `<id>` stands for a value filled in later. */
export interface ProofCheck { mode: 'lint' | 'record'; root: string; head: string; words: string[]; ctx?: ProofContext; planned?: boolean }

export const PROOF_FIX = 'commit the script and run it by its path relative to the project, or make it a Makefile target or package script';
/** The fix for a shell started with -c: several test files go through a runner script, named when the head tree holds it. */
const RUNNER_SCRIPT = 'scripts/run-suite-parallel.sh';
const SHELL_FIX_RUNNER = `run several test files through the committed runner script: bash ${RUNNER_SCRIPT} <file> <file>`;
const SHELL_FIX_GENERAL = 'run several test files through a committed runner script that takes them as arguments (bash <script> <file> <file>), or a Makefile target or package script';

/** The only absolute paths a proof command may name: the shared temporary folder and the null device exist on every machine. */
const SHARED_PATHS = new Set(['/tmp', '/tmp/', '/dev/null']);

/** A whole word that is only a placeholder: `<`, one or more words of letters, digits, `_` or `-` with single spaces between them, `>`. */
const PLACEHOLDER_WORD = /^<[A-Za-z0-9_-]+(?: [A-Za-z0-9_-]+)*>$/;
const SHELL_CODE = /[$`;|&<>\n]/;
const OPTION_VALUE = /^(?:--?[A-Za-z][\w.-]*=|[A-Za-z_][A-Za-z0-9_]*=)(.*)$/s;
const SHORT_OPTION_VALUE = /^-[A-Za-z](.+)$/s;

interface TopLevel { top: string; prefix: string }
const topCache = new Map<string, TopLevel | null>();

function topLevelOf(root: string): TopLevel | null {
  if (topCache.has(root)) return topCache.get(root) as TopLevel | null;
  let res: TopLevel | null = null;
  const t = git(root, ['rev-parse', '--show-toplevel']);
  if (t.status === 0) {
    const p = git(root, ['rev-parse', '--show-prefix']);
    let top = t.stdout.trim();
    try { top = realpathSync(top); } catch { /* keep the printed path */ }
    res = { top, prefix: p.stdout.trim().replace(/\/$/, '') };
  }
  topCache.set(root, res);
  return res;
}

/** What one lint needs of the head commit: its files, folders and symbolic links, read with one `git ls-tree`. */
export interface ProofContext {
  root: string; head: string; tl: TopLevel | null; sha: string | null;
  files: Set<string>; dirs: Set<string>; links: Map<string, string>; linkText: Map<string, string>;
}

export function makeProofContext(root: string, head: string): ProofContext {
  const ctx: ProofContext = { root, head, tl: topLevelOf(root), sha: null, files: new Set(), dirs: new Set(), links: new Map(), linkText: new Map() };
  if (!ctx.tl) return ctx;
  const v = git(ctx.tl.top, ['rev-parse', '--verify', '--quiet', `${head}^{commit}`]);
  if (v.status !== 0) return ctx;
  ctx.sha = v.stdout.trim();
  const list = git(ctx.tl.top, ['ls-tree', '-r', '-z', '--full-tree', ctx.sha]);
  for (const entry of list.stdout.split('\0')) {
    const m = /^(\d+) \w+ ([0-9a-f]+)\t([\s\S]*)$/.exec(entry);
    if (!m) continue;
    const path = m[3];
    if (m[1] === '120000') ctx.links.set(path, m[2]); else ctx.files.add(path);
    for (let i = path.indexOf('/'); i !== -1; i = path.indexOf('/', i + 1)) ctx.dirs.add(path.slice(0, i));
  }
  return ctx;
}

/** Follow `rel` (relative to the top-level folder) through the head tree; true when a committed symbolic link leads outside. */
function leadsOutsideAtHead(ctx: ProofContext, rel: string): boolean {
  if (ctx.links.size === 0 || !ctx.tl) return false;
  let parts = rel.split('/').filter(p => p && p !== '.');
  const cur: string[] = [];
  let hops = 0;
  while (parts.length > 0) {
    const p = parts.shift() as string;
    if (p === '..') { if (cur.length === 0) return true; cur.pop(); continue; }
    const path = [...cur, p].join('/');
    const blob = ctx.links.get(path);
    if (blob === undefined) { cur.push(p); continue; }
    if (++hops > 20) return true;
    let target = ctx.linkText.get(blob);
    if (target === undefined) { target = git(ctx.tl.top, ['cat-file', 'blob', blob]).stdout; ctx.linkText.set(blob, target); }
    if (target.startsWith('/') || target.startsWith('~')) return true;
    parts = [...target.split('/').filter(x => x && x !== '.'), ...parts];
  }
  return false;
}

const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh']);
const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
const unquote = (w: string): string => w.replace(/^'+|'+$/g, '');

/**
 * True when the command starts a shell with -c (the code to run is then inside the command, not in a committed file).
 * The program is the first word, or after `env` the first word that is not an env option, an option value (-u, -C), `--` or
 * NAME=value; the value of `-S` / `--split-string` is split into words and judged as the start of the program.
 */
export function startsShellWithC(words: string[]): boolean {
  let w = words;
  const baseOf = (x: string): string => x.slice(x.lastIndexOf('/') + 1);
  if (w.length > 0 && baseOf(w[0]) === 'env') {
    let i = 1;
    for (; i < w.length; i++) {
      const x = w[i];
      if (x === '-S' || x === '--split-string') { w = [...unquote(w[i + 1] ?? '').split(/\s+/).filter(Boolean), ...w.slice(i + 2)]; i = -1; break; }
      if (x.startsWith('--split-string=') || (x.startsWith('-S') && !x.startsWith('--') && x.length > 2)) { w = [...unquote(x.slice(x.startsWith('-S') ? 2 : 15)).split(/\s+/).filter(Boolean), ...w.slice(i + 1)]; i = -1; break; }
      if (x === '-u' || x === '-C' || x === '--unset' || x === '--chdir') { i++; continue; }
      if (x.startsWith('-') || ENV_ASSIGNMENT.test(x)) continue;
      break;
    }
    if (i !== -1) w = w.slice(i);
  }
  if (w.length === 0 || !SHELLS.has(baseOf(w[0]))) return false;
  for (let j = 1; j < w.length; j++) {
    const x = w[j];
    if (x === '--') return false;
    if (x.startsWith('--')) continue;
    if (x === '-o' || x === '+o' || x === '-O' || x === '+O') { j++; continue; }
    if (/^[-+][A-Za-z]+$/.test(x)) { if (x[0] === '-' && x.includes('c')) return true; continue; }
    return false;
  }
  return false;
}

export const OWN_RESULT_REASON = "runs the KG's own validate or gate: the gate checks that result itself, and recording it changes the packet the verdict is made for";
export const OWN_RESULT_FIX = 'drop the row; verdict.json and the gate carry this result';

/** True when a word is the KG program (`kg`, or a path ending in cli.js / cli.ts) and a later pair is `change` or `pr` followed by `validate` or `gate`. */
function runsOwnValidateOrGate(words: string[]): boolean {
  const at = words.findIndex(w => w === 'kg' || w.endsWith('cli.js') || w.endsWith('cli.ts'));
  if (at === -1) return false;
  for (let j = at + 1; j + 1 < words.length; j++) {
    if (/^(?:change|pr)$/.test(words[j]) && /^(?:validate|gate)$/.test(words[j + 1])) return true;
  }
  return false;
}

const lstatOk = (p: string): boolean => { try { lstatSync(p); return true; } catch { return false; } };
const isDir = (p: string): boolean => { try { return lstatSync(p).isDirectory(); } catch { return false; } };

export const formatProofProblem = (p: ProofProblem): string => (p.piece ? `${p.piece}: ${p.reason}` : p.reason);

/** Judge a command (its words, as run) and return what stops it from serving as proof; empty when it passes. */
export function checkProofCommand(o: ProofCheck): ProofProblem[] {
  const problems: ProofProblem[] = [];
  const add = (piece: string, reason: string, fix = PROOF_FIX): void => { if (!problems.some(p => p.piece === piece && p.reason === reason)) problems.push({ piece, reason, fix }); };
  const ctx = o.ctx ?? makeProofContext(o.root, o.head);
  const tl = ctx.tl;
  if (tl && !ctx.sha) return [{ piece: '', reason: `head ${o.head.slice(0, 7)} is not available`, fix: PROOF_FIX }];
  const prefix = tl?.prefix ?? '';
  const sha7 = (ctx.sha ?? o.head).slice(0, 7);

  if (startsShellWithC(o.words)) add(o.words[0], 'shell code', ctx.files.has(posix.join(prefix, RUNNER_SCRIPT)) ? SHELL_FIX_RUNNER : SHELL_FIX_GENERAL);
  if (runsOwnValidateOrGate(o.words)) problems.push({ piece: '', reason: OWN_RESULT_REASON, fix: OWN_RESULT_FIX });

  const judgePiece = (p: string, isValue: boolean): void => {
    if (!p || p.startsWith('-') || SHARED_PATHS.has(p)) return;
    if (p.startsWith('/') || p.startsWith('~')) { add(p, 'machine path'); return; }
    const rel = posix.normalize(posix.join(prefix, p)).replace(/\/$/, '');
    if (rel === '..' || rel.startsWith('../')) { add(p, 'machine path'); return; }
    if (!tl) return;
    if (leadsOutsideAtHead(ctx, rel)) { add(p, 'leads through a symbolic link'); return; }
    if (o.mode !== 'record' || rel === '.' || rel === '') return;
    const disk = join(tl.top, rel);
    // a word without `/` (`build`, `test`) is a file reference only when it names a file; a folder of that name is an argument
    const bare = !p.includes('/');
    const onDisk = lstatOk(disk) && !(bare && isDir(disk));
    const inHead = ctx.files.has(rel) || ctx.links.has(rel) || (!bare && ctx.dirs.has(rel));
    if (!onDisk && !inHead) return; // names nothing: an argument (a git ref, a pattern, a test id)
    if (!inHead) {
      // an ignored value of an option or assignment is an output path the run itself writes
      if (isValue && git(tl.top, ['check-ignore', '-q', '--', rel]).status === 0) return;
      add(p, `not committed at HEAD ${sha7}`);
      return;
    }
    if (onDisk) {
      let real = disk;
      try { real = realpathSync(disk); } catch { /* dangling */ }
      if (real !== tl.top && !real.startsWith(tl.top + sep)) add(p, 'leads through a symbolic link');
    }
  };

  const judgeValue = (v: string): void => {
    if (v.includes('file://')) { add(v, 'machine path'); return; }
    if (v.includes('://')) return;
    for (const piece of v.split(/[=:,]/)) judgePiece(piece, true);
  };

  const judgeWord = (w: string): void => {
    if (o.planned && PLACEHOLDER_WORD.test(w)) return;
    if (SHELL_CODE.test(w)) { add(w, 'shell code'); return; }
    if (w.includes('file://')) { add(w, 'machine path'); return; }
    if (w.includes('://')) return;
    if (/\s/.test(w)) { for (const piece of w.split(/[\s'"]+/).filter(Boolean)) judgeWord(piece); return; }
    const m = OPTION_VALUE.exec(w) ?? SHORT_OPTION_VALUE.exec(w);
    if (m) { judgeValue(m[1]); return; }
    judgePiece(w, false);
  };

  for (const w of o.words) judgeWord(w);
  return problems;
}

export const formatProofProblems = (ps: ProofProblem[]): string => `${ps.map(formatProofProblem).join('; ')} | fix: ${[...new Set(ps.map(p => p.fix))].join('; or ')}`;
