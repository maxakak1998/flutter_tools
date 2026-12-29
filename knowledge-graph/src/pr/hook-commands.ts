/**
 * Which Bash commands the PR gate hook judges (spec 9.4): the commands that open a change, mark one
 * ready, push or commit. These are the PR flow's trigger words (spec 1B); the neutral splitting is gate-hook.ts
 * and the rules are gate.ts. Pure: no git, no files.
 */
import { splitSegments, type Segment } from './gate-hook.js';

/** GitLab 13.12's draft prefixes, which upcoz-mobile's hygiene check also uses (spec 9.4). */
export const DRAFT_PREFIXES = ['Draft:', '[Draft]', '(Draft)', 'WIP:'];

export function isDraftTitle(title: string | null | undefined): boolean {
  const t = (title ?? '').trimStart().toLowerCase();
  return DRAFT_PREFIXES.some(p => t.startsWith(p.toLowerCase()));
}

/** The line a command that sends a request to the board's answer address is refused with (board-approvals-ui, BR-13). */
export const ANSWER_ADDRESS_REFUSAL = 'answer: only the owner answers an approval, on the board page | fix: tell the person the id; they answer on kg board or in this chat';
const SENDS_REQUEST = /(?<![\w-])(?:curl|wget|http|https|nc|fetch|request|urllib|requests|Invoke-WebRequest)(?![\w-])/i;

/** The refusal line when the command text names `/api/answer` together with a word that sends a request; null for a read of the code. */
export function answerAddressRefusal(command: string): string | null {
  return command.includes('/api/answer') && SENDS_REQUEST.test(command) ? ANSWER_ADDRESS_REFUSAL : null;
}

export interface Refspec { src: string; dst: string; del: boolean }

/** What a `git commit` would record (U5c): the flags that change which paths it takes. */
export interface CommitInfo {
  all: boolean; amend: boolean; include: boolean; paths: string[];
  /** An earlier command of the same line (git add, rm, mv, apply, stash, checkout) changes what the commit records. */
  after: boolean;
  /** With `after`: the pathspecs of the earlier `git add`s, null when anything else (or a whole-tree add) came before. */
  addSpecs: string[] | null;
}

export interface HookAction {
  kind: 'open' | 'ready' | 'mark-draft' | 'merge' | 'push' | 'commit';
  /** Only for kind 'commit'. */
  commit: CommitInfo | null;
  /** e.g. `glab mr create`, `gh pr ready`, `git push`, `gh api`. */
  tool: string;
  draft: boolean;
  /** The change's branch when the command names one; null = the current branch. */
  branch: string | null;
  /** An explicit change number or address (`glab mr update 23`, `gh pr ready <url>`). */
  changeRef: string | null;
  /** A repository named by --repo / -R, GH_REPO, or a gh / glab api path; null = this one. */
  repo: string | null;
  /** The command pushes the branch itself (glab --push / --fill / -f; any git push). */
  pushes: boolean;
  refspecs: Refspec[];
  remote: string | null;
  /** Why a push is not judged (--all, --mirror, --tags, a delete), else null. */
  unjudged: string | null;
  /** A `cd <dir>` earlier in the line, or `git -C <dir>`; null = the hook's cwd. */
  dir: string | null;
  /** Position in the line (segment index); what an inner line holds has the position of the segment that holds it. */
  index: number;
  /** A number of this action alone among all of the line, the inner ones included. */
  id: number;
  /** The `id`s of the `mark-draft` actions this one follows through an unbroken `&&` chain (no subshell word in between). */
  afterDraft: number[];
  /** The repository the command itself names (a flag or an api path), without `GH_REPO`. */
  named: string | null;
  /** Whether kg can tell the folder and `GH_REPO` of the line this command stands in (R-14). Only the question "is this about this repository" asks. */
  told: Told;
  /** The folders the line moved through to get here, as written: each must be there for the folder to be told. */
  moves: string[];
  /** R-15: the folder and repository origin/main reads for this command, judged where kg cannot tell its own better reading. */
  plain: { dir: string | null; repo: string | null };
  /** What a bypass records: this segment's words (KG_PR_GATE_SKIP kept, other env words dropped), one line, at most 300 chars. */
  text: string;
}

export interface Told { folder: boolean; repo: boolean }

/** `noEnd`: a text or a substitution of the line has no end kg can find, and the rest may push, commit, or open, update or merge a change. */
export interface Analysis { actions: HookAction[]; skipReason: string | null; noEnd: boolean }

/**
 * Value of a flag given as `--long v`, `--long=v`, `-s v`, `-sv` or at the end of a bundle (`-ys v`); null when absent. Read once from
 * left to right, as gh and glab do: the value of another flag of `valueFlags` is no flag, the last one counts.
 */
function flagValue(words: string[], names: string[], valueFlags: string[]): string | null {
  return flagValues(words, names, valueFlags).at(-1) ?? null;
}

/** All values of a flag that may stand more than once (`-o a -ob`, `-f a=1 -if b=2`), read as `flagValue` says. */
function flagValues(words: string[], names: string[], valueFlags: string[]): string[] {
  const found: string[] = [];
  for (let i = 0; i < words.length && words[i] !== '--'; i++) {
    const w = words[i];
    if (w.startsWith('--')) {
      const eq = w.indexOf('=');
      if (names.includes(w)) found.push(words[i + 1] ?? '');
      else if (eq > 0 && names.includes(w.slice(0, eq))) found.push(w.slice(eq + 1));
      if (valueFlags.includes(w)) i++;
      continue;
    }
    const at = shortFlagAt(w, [...names, ...valueFlags]);
    if (at === null) continue;
    const last = at === w.length - 1;
    if (names.includes(`-${w[at]}`)) found.push(last ? words[i + 1] ?? '' : w.slice(w[at + 1] === '=' ? at + 2 : at + 1)); // pflag: `-R=o/r` and `-Ro/r` both give o/r
    if (last) i++;
  }
  return found;
}

/** Where the first flag of `flags` stands in a bundle of short flags (`-yR`): what follows it is its value; null when there is none. */
function shortFlagAt(w: string, flags: string[]): number | null {
  if (!w.startsWith('-') || w.startsWith('--')) return null;
  for (let k = 1; k < w.length; k++) { if (flags.includes(`-${w[k]}`)) return k; if (w[k + 1] === '=') return null; } // `-i=t`: the value of -i, no -t
  return null;
}

const has = (words: string[], names: string[]): boolean => words.some(w => names.includes(w));
/** A draft flag, bare or `--draft=true`. */
const draftFlag = (words: string[], names: string[]): boolean => has(words, names) || words.includes('--draft=true');

/** Positional words after `skip` leading words, leaving out flags and the values of `valueFlags`. */
const positionals = (words: string[], skip: number, valueFlags: string[]): string[] => positionalsAt(words, skip, valueFlags).map(i => words[i]);

/** Where the words of `positionals` stand. */
function positionalsAt(words: string[], skip: number, valueFlags: string[]): number[] {
  const out: number[] = [];
  for (let i = skip; i < words.length; i++) {
    const w = words[i];
    if (w.startsWith('-')) { if (valueFlags.includes(w) || shortFlagAt(w, valueFlags) === w.length - 1) i++; continue; }
    out.push(i);
  }
  return out;
}

const fieldValues = (words: string[]): string[] => flagValues(words, ['-f', '-F', '--field', '--raw-field'], API_VALUE_FLAGS);

/** The fields written as `name=value`. */
function fieldsOf(words: string[]): Record<string, string> {
  const f: Record<string, string> = {};
  for (const kv of fieldValues(words)) {
    const eq = kv.indexOf('=');
    if (eq > 0) f[kv.slice(0, eq)] = kv.slice(eq + 1);
  }
  return f;
}

const base = (o: Partial<HookAction> & Pick<HookAction, 'kind' | 'tool' | 'index'>): HookAction => {
  const a: HookAction = { draft: false, id: 0, afterDraft: [], named: null, told: { folder: true, repo: true }, moves: [], plain: { dir: null, repo: null }, branch: null, changeRef: null, repo: null, pushes: false, refspecs: [], remote: null, unjudged: null, dir: null, text: '', commit: null, ...o };
  return { ...a, plain: o.plain ?? { dir: a.dir, repo: a.repo } };
};

/** `git commit` flags that take a value (a bundle letter takes the rest of the word, else the next word). */
const COMMIT_VALUE_SHORT = 'mFCctSu';
const COMMIT_VALUE_LONG = ['--message', '--file', '--reuse-message', '--reedit-message', '--author', '--date', '--template', '--cleanup', '--fixup', '--squash', '--trailer'];

/** The flags and pathspecs of `git commit <args>`: -a/--all, --amend, -i/--include, and the named paths. */
function parseCommit(args: string[]): CommitInfo {
  const c: CommitInfo = { all: false, amend: false, include: false, paths: [], after: false, addSpecs: null };
  for (let i = 0; i < args.length; i++) {
    const w = args[i];
    if (w === '--') { c.paths.push(...args.slice(i + 1)); break; }
    if (w.startsWith('--')) {
      if (w === '--all') c.all = true;
      else if (w === '--amend') c.amend = true;
      else if (w === '--include') c.include = true;
      else if (w === '--pathspec-from-file') { c.all = true; i++; } // the paths are in a file: judged like -a
      else if (w.startsWith('--pathspec-from-file=')) c.all = true;
      else if (COMMIT_VALUE_LONG.includes(w)) i++; // `--long value`; `--long=value` is one word
      continue;
    }
    if (w.startsWith('-') && w.length > 1) {
      for (let k = 1; k < w.length; k++) {
        const ch = w[k];
        if (ch === 'a') c.all = true;
        else if (ch === 'i') c.include = true;
        else if (COMMIT_VALUE_SHORT.includes(ch)) { if (k === w.length - 1 && 'mFCct'.includes(ch)) i++; break; }
      }
      continue;
    }
    c.paths.push(w);
  }
  return c;
}

const GLAB_VALUE_FLAGS = ['-t', '--title', '-d', '--description', '-l', '--label', '-a', '--assignee', '-R', '--repo', '-b', '--target-branch', '-s', '--source-branch', '-m', '--milestone', '--reviewer', '--unlabel', '--unassign'];
const GH_CREATE_VALUE_FLAGS = ['-t', '--title', '-b', '--body', '-F', '--body-file', '-B', '--base', '-H', '--head', '-R', '--repo', '-l', '--label', '-a', '--assignee', '-m', '--milestone', '-p', '--project', '-r', '--reviewer', '-T', '--template', '--attach', '--recover'];
/** From `glab mr merge -h`: -s is --squash (no value); --sha, --squash-message and -m take one. */
const GLAB_MERGE_VALUE_FLAGS = ['-m', '--message', '--sha', '--squash-message', '-R', '--repo'];
/** From `glab mr update -h`. */
const GLAB_UPDATE_VALUE_FLAGS = ['-a', '--assignee', '--attach', '-d', '--description', '--description-file', '-l', '--label', '-m', '--milestone', '--reviewer', '-R', '--repo', '--target-branch', '-t', '--title', '-u', '--unlabel'];
const GH_MERGE_VALUE_FLAGS = ['-b', '--body', '-F', '--body-file', '-t', '--subject', '-A', '--author-email', '--match-head-commit', '-R', '--repo'];
const GH_READY_VALUE_FLAGS = ['-R', '--repo'];
/** From `gh api --help` and `glab api --help`: every flag that takes a value (`-R` is glab's). */
const API_VALUE_FLAGS = ['-R', '--repo', '-X', '--method', '-f', '-F', '--field', '--raw-field', '-H', '--header', '--hostname', '--input', '--cache', '-q', '--jq', '-t', '--template', '-p', '--preview', '--form', '--output', '--placeholder'];
/** Global options of git that take the next word as their value, and those that print something and run no command (asked of git 2.50). */
const GIT_VALUE_OPTIONS = ['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--config-env', '--attr-source', '--shallow-file'];
const GIT_PRINT_OPTIONS = ['-h', '--help', '-v', '--version', '--exec-path', '--html-path', '--man-path', '--info-path'];

/** Where the command word of `git <options> <command>` stands; past the end when an option prints and stops. */
function gitCommandAt(words: string[]): number {
  let k = 1;
  while (k < words.length && words[k].startsWith('-')) {
    if (GIT_PRINT_OPTIONS.includes(words[k])) return words.length;
    k += GIT_VALUE_OPTIONS.includes(words[k]) ? 2 : 1;
  }
  return k;
}
const PUSH_VALUE_FLAGS = ['-o', '--push-option', '--repo', '--receive-pack', '--exec'];

/** `--help` / `-h` as a word of its own (not the value of a flag that takes one): the command only prints usage. */
function helpCall(words: string[], skip: number, valueFlags: string[]): boolean {
  for (let i = skip; i < words.length; i++) {
    const w = words[i];
    if (w === '--help' || w === '-h') return true;
    if (valueFlags.includes(w)) i++;
  }
  return false;
}

/** A bool flag that is on: bare, or `=true` (`--undo=false` is off). */
const boolOn = (words: string[], name: string): boolean => words.includes(name) || words.includes(`${name}=true`);

/** Flags that sit before the subcommand and take a value (`gh -R o/r pr ready`, `gh pr -R o/r merge`). */
const PRE_VALUE_FLAGS = ['-R', '--repo', '--hostname'];

/**
 * `gh <group> <verb>` and `glab <group> <verb>` with the group and verb words moved in front of every flag, so a flag
 * before the subcommand (`gh pr -R o/r merge 36`) reads like `gh pr merge 36 -R o/r`; other words are left alone.
 */
function canonicalCommand(words: string[]): string[] {
  if (words[0] !== 'gh' && words[0] !== 'glab') return words;
  const [api] = positionalsAt(words, 1, API_VALUE_FLAGS); // `api` has no verb: its path and its flags are read by the flag table, wherever they stand
  if (words[api] === 'api') return [words[0], 'api', ...words.filter((_, i) => i > 0 && i !== api)];
  const at: number[] = [];
  const host: number[] = []; // `--hostname h` names the host, not the repository: dropped
  for (let i = 1; i < words.length && at.length < 2; i++) {
    if (words[i].startsWith('-')) { if (PRE_VALUE_FLAGS.includes(words[i])) { if (words[i] === '--hostname') host.push(i, i + 1); i++; } continue; }
    at.push(i);
  }
  if (at.length < 2) return words;
  return [words[0], words[at[0]], words[at[1]], ...words.filter((_, i) => i > 0 && !at.includes(i) && !host.includes(i))];
}

/** A project name of an api path; one that cannot be decoded is taken as written. */
function decoded(name: string): string { try { return decodeURIComponent(name); } catch { return name; } }

function classify(rawWords: string[], env: Record<string, string>, index: number, dir: string | null): HookAction | null {
  const words = canonicalCommand(rawWords);
  const [w0, w1, w2] = words;
  const flag = (valueFlags: string[], ...names: string[]): string | null => flagValue(words, names, valueFlags);
  if (w0 === 'glab' && w1 === 'mr' && w2 === 'create') {
    if (helpCall(words, 3, GLAB_VALUE_FLAGS)) return null;
    return base({ kind: 'open', tool: 'glab mr create', index, dir,
      draft: draftFlag(words, ['--draft', '--wip']) || isDraftTitle(flag(GLAB_VALUE_FLAGS, '--title', '-t')),
      branch: flag(GLAB_VALUE_FLAGS, '--source-branch', '-s'),
      repo: flag(GLAB_VALUE_FLAGS, '--repo', '-R'),
      pushes: has(words, ['--push', '--fill', '-f']) });
  }
  if (w0 === 'glab' && w1 === 'mr' && w2 === 'update') {
    // marks ready: `--ready`, or a new title without a draft prefix (the gate sees only the new title); `--draft` and a draft title put it back
    const retitled = flag(GLAB_UPDATE_VALUE_FLAGS, '--title', '-t');
    const marksReady = has(words, ['--ready', '-r']) || (retitled !== null && !isDraftTitle(retitled) && !has(words, ['--draft', '--wip']) && !words.includes('--draft=true'));
    const marksDraft = !marksReady && boolOn(words, '--draft');
    if ((!marksReady && !marksDraft) || helpCall(words, 3, GLAB_UPDATE_VALUE_FLAGS)) return null;
    const id = positionals(words, 3, GLAB_UPDATE_VALUE_FLAGS)[0] ?? null;
    const isRef = id !== null && (/^!?\d+$/.test(id) || /^https?:\/\//.test(id));
    return base({ kind: marksDraft ? 'mark-draft' : 'ready', tool: 'glab mr update', index, dir, repo: flag(GLAB_UPDATE_VALUE_FLAGS, '--repo', '-R'),
      changeRef: isRef ? (id as string).replace(/^!/, '') : null, branch: isRef ? null : id });
  }
  if (w0 === 'gh' && w1 === 'pr' && (w2 === 'create' || w2 === 'new')) {
    if (helpCall(words, 3, GH_CREATE_VALUE_FLAGS)) return null;
    return base({ kind: 'open', tool: `gh pr ${w2}`, index, dir,
      draft: draftFlag(words, ['--draft', '-d']) || isDraftTitle(flag(GH_CREATE_VALUE_FLAGS, '--title', '-t')),
      branch: flag(GH_CREATE_VALUE_FLAGS, '--head', '-H'),
      repo: flag(GH_CREATE_VALUE_FLAGS, '--repo', '-R') || (env.GH_REPO ?? null) });
  }
  if (w0 === 'gh' && w1 === 'pr' && w2 === 'ready') {
    if (helpCall(words, 3, GH_READY_VALUE_FLAGS)) return null;
    const id = positionals(words, 3, GH_READY_VALUE_FLAGS)[0] ?? null;
    const isRef = id !== null && (/^#?\d+$/.test(id) || /^https?:\/\//.test(id));
    return base({ kind: boolOn(words, '--undo') ? 'mark-draft' : 'ready', tool: 'gh pr ready', index, dir, repo: flag(GH_READY_VALUE_FLAGS, '--repo', '-R') || (env.GH_REPO ?? null),
      changeRef: isRef ? (id as string).replace(/^#/, '') : null, branch: isRef ? null : id });
  }
  if (w0 === 'gh' && w1 === 'pr' && w2 === 'merge') {
    if (boolOn(words, '--disable-auto') || helpCall(words, 3, GH_MERGE_VALUE_FLAGS)) return null; // cancelling a pending auto-merge only reduces merging
    const id = positionals(words, 3, GH_MERGE_VALUE_FLAGS)[0] ?? null;
    const isRef = id !== null && (/^#?\d+$/.test(id) || /^https?:\/\//.test(id));
    return base({ kind: 'merge', tool: 'gh pr merge', index, dir, repo: flag(GH_MERGE_VALUE_FLAGS, '--repo', '-R') || (env.GH_REPO ?? null),
      changeRef: isRef ? (id as string).replace(/^#/, '') : null, branch: isRef ? null : id });
  }
  if (w0 === 'glab' && w1 === 'mr' && (w2 === 'merge' || w2 === 'accept')) { // accept is GitLab's alias of merge
    if (helpCall(words, 3, GLAB_MERGE_VALUE_FLAGS)) return null;
    const id = positionals(words, 3, GLAB_MERGE_VALUE_FLAGS)[0] ?? null;
    const isRef = id !== null && (/^!?\d+$/.test(id) || /^https?:\/\//.test(id));
    return base({ kind: 'merge', tool: `glab mr ${w2}`, index, dir, repo: flag(GLAB_MERGE_VALUE_FLAGS, '--repo', '-R'),
      changeRef: isRef ? (id as string).replace(/^!/, '') : null, branch: isRef ? null : id });
  }
  if ((w0 === 'glab' || w0 === 'gh') && w1 === 'api') {
    if (helpCall(words, 2, API_VALUE_FLAGS)) return null;
    const path = (positionals(words, 2, API_VALUE_FLAGS)[0] ?? '').split('?')[0].replace(/\/+$/, '');
    const fields = fieldsOf(words);
    const method = (flag(API_VALUE_FLAGS, '-X', '--method') ?? (fieldValues(words).length || flag(API_VALUE_FLAGS, '--input', '--form') !== null ? 'POST' : 'GET')).toUpperCase();
    if (method !== 'POST') return null;
    if (w0 === 'glab' && path.endsWith('/merge_requests')) {
      const proj = /^\/?projects\/([^/]+)\/merge_requests$/.exec(path)?.[1] ?? null;
      return base({ kind: 'open', tool: 'glab api', index, dir,
        draft: isDraftTitle(fields.title) || fields.draft === 'true', branch: fields.source_branch ?? null,
        repo: proj && !proj.startsWith(':') ? decoded(proj) : null });
    }
    if (w0 === 'gh' && path.endsWith('/pulls')) {
      const m = /^\/?repos\/([^/]+)\/([^/]+)\/pulls$/.exec(path);
      const named = m && !/^[{:]/.test(m[1]) && !/^[{:]/.test(m[2]) ? `${m[1]}/${m[2]}` : null; // `{owner}/{repo}` and `:owner/:repo`: the folder's
      return base({ kind: 'open', tool: 'gh api', index, dir,
        draft: isDraftTitle(fields.title) || fields.draft === 'true', branch: fields.head ?? null, repo: named ?? env.GH_REPO ?? null });
    }
    return null;
  }
  if (w0 === 'git') {
    let k = 1;
    let gitDir = dir;
    const through: string[] = [];
    let gitFolder: string | null = null;
    let lastDir = dir; // origin/main: the last `-C` alone, from the folder of the line
    while (k < words.length && words[k].startsWith('-')) {
      if (words[k] === '-C') { const y = words[k + 1] ?? null; gitDir = y !== null && gitDir !== null && !y.startsWith('/') ? `${gitDir.replace(/\/+$/, '')}/${y}` : y; lastDir = y !== null && dir !== null && !y.startsWith('/') ? `${dir.replace(/\/+$/, '')}/${y}` : y; if (gitDir !== null) through.push(gitDir); k += 2; continue; } // `cd x && git -C y -C z` is x/y/z
      if (/^--git-dir(=|$)/.test(words[k])) gitFolder = words[k].startsWith('--git-dir=') ? words[k].slice(10) : words[k + 1] ?? null;
      k += GIT_VALUE_OPTIONS.includes(words[k]) ? 2 : 1;
    }
    k = gitCommandAt(words);
    if (gitFolder !== null) { // the repository git works on is this one, wherever `-C` stands; `<x>/.git` is read as the folder x
      const of = (from: string | null): string => { const g = gitFolder!.replace(/\/+$/, ''); const y = g === '.git' ? '.' : g.replace(/\/\.git$/, '') || '/'; return y.startsWith('/') || from === null ? y : `${from.replace(/\/+$/, '')}/${y}`; };
      gitDir = of(gitDir); lastDir = of(lastDir);
    }
    if (words[k] === 'commit') {
      const cargs = words.slice(k + 1);
      if (cargs.includes('--dry-run')) return null; // records nothing
      return base({ kind: 'commit', tool: 'git commit', index, dir: gitDir, moves: through, plain: { dir: lastDir, repo: null }, commit: parseCommit(cargs) });
    }
    if (words[k] !== 'push') return null;
    const args = words.slice(k + 1);
    if (has(args, ['--dry-run', '-n'])) return null;
    const opts = flagValues(args, ['-o', '--push-option'], PUSH_VALUE_FLAGS);
    const pos = positionals(args, 0, PUSH_VALUE_FLAGS);
    const remote = pos[0] ?? null;
    const del = has(args, ['--delete', '-d']);
    const specs = pos[1] === 'tag' ? pos.slice(2) : pos.slice(1); // `git push origin tag v1` names tags, not branches
    const refspecs: Refspec[] = specs.map(s => {
      const t = s.replace(/^\+/, '');
      const c = t.indexOf(':');
      const src = c === -1 ? t : t.slice(0, c);
      const dst = (c === -1 ? t : t.slice(c + 1)).replace(/^refs\/heads\//, '');
      return { src, dst, del: del || (c !== -1 && src === '') };
    });
    const whole = ['--all', '--mirror', '--tags'].find(f => args.includes(f));
    const unjudged = whole ? `git push ${whole} is not judged` : refspecs.some(r => r.del) ? 'a delete refspec is not judged' : null;
    if (opts.includes('merge_request.create')) {
      const title = opts.find(o => o.startsWith('merge_request.title='))?.slice('merge_request.title='.length);
      return base({ kind: 'open', tool: 'git push', index, dir: gitDir, moves: through, plain: { dir: lastDir, repo: null }, pushes: true, refspecs, remote,
        draft: opts.includes('merge_request.draft') || isDraftTitle(title), branch: refspecs[0]?.src && refspecs[0].src !== 'HEAD' ? refspecs[0].src : null });
    }
    return base({ kind: 'push', tool: 'git push', index, dir: gitDir, moves: through, plain: { dir: lastDir, repo: null }, pushes: true, refspecs, remote, unjudged });
  }
  return null;
}

/** One line, at most 300 chars: what a packet may hold of a command or reason typed by someone else. */
export function oneLine(s: string): string {
  return s.replace(/\s+/g, ' ').trim().slice(0, 300);
}

const WRAPPERS = ['env', 'command', 'time', 'nohup'];

const LEADERS = ['then', 'do', 'else', 'elif', 'if', 'while', 'until', '!', '{', '(', 'sudo'];
const SHELLS = ['bash', 'sh', 'zsh', 'dash'];
const isAssign = (w: string): boolean => /^[A-Za-z_][A-Za-z0-9_]*=/.test(w);
const MOVES = ['cd', 'pushd', 'popd'];
/** With one of these words on a line kg does not know whether, where or how often a move or an export there happens (R-14). */
const UNSURE = ['if', 'while', 'until', 'for', 'select', 'case', 'function', 'eval', 'exec', 'trap', 'coproc', 'time', 'sudo', 'env', 'nohup', 'builtin', 'command', '!'];
const MOVE_IN_TEXT = /(^|[\s;&|({])(cd|pushd|popd)($|[\s;&|)}])/;
const GH_REPO_IN_TEXT = /(^|[^$A-Za-z0-9_{])GH_REPO($|[^A-Za-z0-9_])/;

/**
 * R-14: whether kg can tell the folder and `GH_REPO` of a line, from its words alone. Nothing is recovered inside a line: one form
 * outside the list, and kg has no answer for any command of it.
 */
function tellable(segments: Segment[]): Told {
  const words = segments.flatMap(s => s.words.map(w => w.replace(/^\(+/, '')));
  const unsure = words.some(w => UNSURE.includes(w) || w.startsWith('{') || w.startsWith('()') || /^[A-Za-z_][\w-]*\(\)/.test(w));
  let folder = true, repo = true, moving = false, exporting = false;
  const remembered: number[] = [0]; // the `pushd`s open at each bracket depth
  for (const seg of segments) {
    for (let k = 0; k < seg.opens; k++) remembered.push(remembered[remembered.length - 1]);
    const all = seg.words.map(w => w.replace(/^\(+/, ''));
    const [first = ''] = all;
    // `eval` and `trap` run their words as a command line
    const text = all.some(w => w === 'eval' || w === 'trap');
    if (text && all.some(w => MOVE_IN_TEXT.test(w))) { folder = false; }
    if (text && all.some(w => GH_REPO_IN_TEXT.test(w))) repo = false;
    if (all.some(w => MOVES.includes(w))) {
      moving = true;
      const plain = all.length === 2 && !/^[-+]/.test(all[1]);
      const open = remembered.length - 1;
      if (first === 'cd' && plain) { /* told */ }
      else if (first === 'pushd' && plain) remembered[open]++;
      else if (first === 'popd' && all.length === 1 && remembered[open] > 0) remembered[open]--;
      else folder = false;
    }
    // `GH_REPO` is told only in front of a command, or as `export GH_REPO=<value>`
    let at = 0;
    while (at < all.length && (LEADERS.includes(all[at]) || WRAPPERS.includes(all[at]) || all[at] === 'builtin' || isAssign(all[at]))) at++;
    const command = all[at];
    const rest = all.slice(at + 1);
    if (command === undefined && (seg.env.GH_REPO !== undefined || all.some(w => w.startsWith('GH_REPO=')))) repo = false;
    const plainExport = command === 'export' && !rest.some(w => w.startsWith('-'));
    if (plainExport && rest.some(w => w.startsWith('GH_REPO='))) exporting = true;
    const named = (w: string): boolean => /^GH_REPO(\+?=|$)/.test(w);
    if (all.some((w, k) => named(w) && !(w.startsWith('GH_REPO=') && (k < at || (plainExport && k > at))))) repo = false;
    for (let k = 0; k < seg.closes && remembered.length > 1; k++) remembered.pop();
  }
  return { folder: folder && !(moving && unsure), repo: repo && !(exporting && unsure) };
}

/**
 * Every judged command of a line, in order, with the bypass reason when one is given. The shells disagree where a comment inside
 * `$(...)` ends, and kg cannot always tell where one starts, so a line with a `#` is read twice: first with a comment's text read as
 * code, then with the comment skipped. What either reading finds is judged, the same command once; `noEnd` needs both.
 */
export function analyzeCommand(cmd: string): Analysis {
  const ids = { n: 0 };
  const read = (second: boolean): Analysis => readLine(cmd, second, 0, { dir: null, env: {}, told: { folder: true, repo: true }, moves: [], plain: null, ids });
  const one = read(false);
  if (!cmd.includes('#')) return one;
  const two = read(true);
  const actions = joined(one.actions, two.actions);
  return { actions, skipReason: one.skipReason ?? two.skipReason, noEnd: one.noEnd && two.noEnd };
}

/**
 * The commands of two readings of one line, joined by their longest common sequence: what stands in it is there once, as `one` says
 * it, and every other command keeps its place between its neighbours. A command is never taken for a later equal one while another
 * way of joining keeps more of the line. Equal is: all kg read of it, and of the commands that put the change back to draft for it.
 */
function joined(one: HookAction[], two: HookAction[]): HookAction[] {
  const keys = (list: HookAction[]): string[] => {
    const byId = new Map<number, string>();
    return list.map(a => {
      const key = JSON.stringify({ ...a, id: 0, index: 0, afterDraft: a.afterDraft.map(id => byId.get(id)) });
      byId.set(a.id, key);
      return key;
    });
  };
  const a = keys(one), b = keys(two);
  let head = 0, tail = 0; // equal at both ends: the usual case, and no table is needed for it
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const n = a.length - head - tail, m = b.length - head - tail;
  const len = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1)); // len[x][y]: the longest common sequence from x and y on
  for (let x = n - 1; x >= 0; x--) for (let y = m - 1; y >= 0; y--) len[x][y] = a[head + x] === b[head + y] ? len[x + 1][y + 1] + 1 : Math.max(len[x + 1][y], len[x][y + 1]);
  const out = one.slice(0, head);
  const idOf = new Map<number, number>(two.slice(0, head).map((c, k) => [c.id, one[k].id])); // the number of a command found twice is the one of `one`
  const match = (x: number, y: number): void => { idOf.set(two[y].id, one[x].id); out.push(one[x]); };
  let x = 0, y = 0;
  while (x < n || y < m) {
    if (x < n && y < m && a[head + x] === b[head + y]) match(head + x++, head + y++);
    else if (y === m || (x < n && len[x + 1][y] >= len[x][y + 1])) out.push(one[head + x++]);
    else out.push(two[head + y++]);
  }
  for (let k = tail; k > 0; k--) match(one.length - k, two.length - k);
  if (out.length === one.length) return out;
  return out.map((c, index) => ({ ...c, index, afterDraft: c.afterDraft.map(id => idOf.get(id) ?? id) }));
}

/** One reading of a line. `bash -c "..."` is read one level deep. */
function readLine(cmd: string, second: boolean, depth: number, start: Inherited): Analysis {
  const actions: HookAction[] = [];
  let skipReason = null as string | null;
  let dir = start.dir;
  let moves = start.moves;
  // the reading of origin/main: only `cd` moves it, and an exported variable stays after its bracket
  let plainDir = start.plain;
  const plainExported: Record<string, string> = {};
  const exported: Record<string, string> = { ...start.env };
  const mut = { seen: false, specs: [] as string[], whole: false };
  let chain: number[] = []; // the mark-draft actions still joined to the current segment by `&&` alone
  // what a bracket gives back at its end: the folder, the folders `pushd` remembers and the exported GH_REPO
  const dirStack: { dir: string | null; plain: string | null; pushed: (string | null)[]; repo: string | undefined }[] = [];
  let pushed: (string | null)[] = [];
  let noEnd = false;
  const segments = splitSegments(cmd, () => { noEnd = true; }, second);
  const own = tellable(segments);
  const told: Told = { folder: own.folder && start.told.folder, repo: own.repo && start.told.repo };
  segments.forEach((seg: Segment, index) => {
    for (let k = 0; k < seg.opens; k++) dirStack.push({ dir, plain: plainDir, pushed: [...pushed], repo: exported.GH_REPO });
    runSegment(seg, index);
    for (let k = 0; k < seg.closes && dirStack.length; k++) {
      const was = dirStack.pop()!;
      ({ dir, pushed, plain: plainDir } = was);
      if (was.repo === undefined) delete exported.GH_REPO; else exported.GH_REPO = was.repo;
    }
  });
  return { actions, skipReason, noEnd };
  /** The folder after `cd y`: `cd x && cd y` is x/y, as `git -C` below. */
  function moveTo(y: string | null): void {
    dir = joined(dir, y);
    if (dir !== null) moves = [...moves, dir];
  }
  function joined(from: string | null, y: string | null): string | null {
    return y !== null && from !== null && !/^[/~$]/.test(y) ? `${from.replace(/\/+$/, '')}/${y}` : y;
  }
  function inner(line: string, level: number, env: Record<string, string>, index: number, plain: string | null): HookAction[] {
    const read = readLine(line, second, level, { dir, env, told, moves, plain, ids: start.ids });
    if (read.skipReason) skipReason = read.skipReason;
    if (read.noEnd) noEnd = true;
    return read.actions.map(x => ({ ...x, index }));
  }
  function runSegment(seg: Segment, index: number): void {
    // a command substitution is a command line of its own, run in the folder in force here with the exported variables (the shell expands it
    // before it sets a prefix variable); a push inside it is never freed by an earlier mark-draft
    for (const sub of seg.subs) actions.push(...inner(sub, depth, exported, index, plainDir).map(x => ({ ...x, afterDraft: [] })));
    const subshell = seg.opens > 0 || seg.closes > 0 || seg.words.some(w => w.startsWith('$('));
    if (seg.sep !== '&&' || subshell) chain = [];
    const env = { ...exported, ...seg.env };
    const local: Record<string, string> = { ...seg.env };
    let words = seg.words;
    for (;;) {
      if (words.length && LEADERS.includes(words[0])) { words = words.slice(1); continue; }
      if (words.length && isAssign(words[0])) { const w = words.shift() as string; env[w.slice(0, w.indexOf('='))] = local[w.slice(0, w.indexOf('='))] = w.slice(w.indexOf('=') + 1); continue; }
      const m = /^[({]+/.exec(words[0] ?? '');
      if (m && words[0].length > m[0].length) { words = [words[0].slice(m[0].length), ...words.slice(1)]; continue; }
      break;
    }
    if (env.KG_PR_GATE_SKIP && env.KG_PR_GATE_SKIP.trim()) skipReason = oneLine(env.KG_PR_GATE_SKIP);
    while (words.length && WRAPPERS.includes(words[0])) {
      words = words.slice(1);
      while (words.length && isAssign(words[0])) { const w = words.shift() as string; env[w.slice(0, w.indexOf('='))] = local[w.slice(0, w.indexOf('='))] = w.slice(w.indexOf('=') + 1); }
    }
    if (env.KG_PR_GATE_SKIP && env.KG_PR_GATE_SKIP.trim()) skipReason = oneLine(env.KG_PR_GATE_SKIP);
    if (words[0] === 'export') { for (const w of words.slice(1)) { const eq = w.indexOf('='); if (eq > 0) exported[w.slice(0, eq)] = plainExported[w.slice(0, eq)] = w.slice(eq + 1); } return; }
    if (words[0] === 'cd') { plainDir = joined(plainDir, words[1] ?? null); moveTo(words[1] ?? null); return; }
    // `pushd <path>` and `popd` are followed only on a line kg can tell: on any other the folder stays, as before they were read
    if (words[0] === 'pushd' || words[0] === 'popd') {
      if (!told.folder) return;
      if (words[0] === 'pushd') { pushed.push(dir); moveTo(words[1]); }
      else dir = pushed.pop() as string | null;
      return;
    }
    if (depth === 0 && SHELLS.includes(words[0] ?? '')) {
      const at = words.findIndex(w => /^-[a-z]*c[a-z]*$/.test(w));
      // origin/main starts a `bash -c` line with no folder, and takes the folder around it when the line names none
      if (at > 0 && words[at + 1]) { actions.push(...inner(words[at + 1], 1, env, index, null).map(x => ({ ...x, plain: { ...x.plain, dir: x.plain.dir ?? plainDir } }))); return; }
    }
    const a = classify(words, env, index, dir);
    if (a?.commit) { a.commit.after = mut.seen; a.commit.addSpecs = mut.seen && !mut.whole ? mut.specs : null; }
    if (!a && words[0] === 'git') {
      const k = gitCommandAt(words);
      const sub = words[k];
      if (['add', 'rm', 'mv', 'apply', 'stash', 'checkout'].includes(sub)) {
        mut.seen = true;
        const rest = words.slice(k + 1);
        const specs = sub === 'add' ? positionals(rest, 0, []) : [];
        if (sub !== 'add' || specs.length === 0 || has(rest, ['-A', '--all', '-u', '--update', '-a']) || specs.some(x => x === '.' || x === ':/')) mut.whole = true;
        else mut.specs.push(...specs);
      }
    }
    if (!a) return;
    const main = classify(words, { ...plainExported, ...local }, index, plainDir);
    Object.assign(a, { id: ++start.ids.n, told, moves: [...moves, ...a.moves], plain: main?.plain ?? { dir: null, repo: null }, named: classify(words, {}, index, dir)?.repo ?? null });
    // after `||`, `|` or `&` a mark-draft command may never run while the push does: it starts no chain
    a.afterDraft = [...chain];
    if (a.kind === 'mark-draft' && !subshell && ['', '&&', ';'].includes(seg.sep)) chain.push(a.id);
    a.text = oneLine([...(env.KG_PR_GATE_SKIP ? [`KG_PR_GATE_SKIP=${env.KG_PR_GATE_SKIP}`] : []), ...words].join(' '));
    actions.push(a);
  }
}

/** What an inner line starts with: the state in force where it stands. */
interface Inherited { dir: string | null; env: Record<string, string>; told: Told; moves: string[]; plain: string | null; ids: { n: number } }
