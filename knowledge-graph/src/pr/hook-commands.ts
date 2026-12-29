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
  /** What a bypass records: this segment's words (KG_PR_GATE_SKIP kept, other env words dropped), one line, at most 300 chars. */
  text: string;
}

export interface Analysis { actions: HookAction[]; skipReason: string | null }

/**
 * Value of a flag given as `--long v`, `--long=v`, `-s v`, `-sv` or at the end of a bundle (`-ys v`); null when absent. Read once from
 * left to right, as gh and glab do: the value of another flag of `valueFlags` is no flag, the last one counts.
 */
function flagValue(words: string[], names: string[], valueFlags: string[]): string | null {
  let found: string | null = null;
  for (let i = 0; i < words.length && words[i] !== '--'; i++) {
    const w = words[i];
    if (w.startsWith('--')) {
      const eq = w.indexOf('=');
      if (names.includes(w)) found = words[i + 1] ?? '';
      else if (eq > 0 && names.includes(w.slice(0, eq))) found = w.slice(eq + 1);
      if (valueFlags.includes(w)) i++;
      continue;
    }
    const at = shortFlagAt(w, [...names, ...valueFlags]);
    if (at === null) continue;
    const last = at === w.length - 1;
    if (names.includes(`-${w[at]}`)) found = last ? words[i + 1] ?? '' : w.slice(w[at + 1] === '=' ? at + 2 : at + 1); // pflag: `-R=o/r` and `-Ro/r` both give o/r
    if (last) i++;
  }
  return found;
}

/** Where the first flag of `flags` stands in a bundle of short flags (`-yR`): what follows it is its value; null when there is none. */
function shortFlagAt(w: string, flags: string[]): number | null {
  if (!w.startsWith('-') || w.startsWith('--')) return null;
  for (let k = 1; k < w.length; k++) if (flags.includes(`-${w[k]}`)) return k;
  return null;
}

/** All values of a repeatable flag (`-o a -o b`, `--push-option=a`). */
function flagValues(words: string[], names: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    for (const n of names) {
      if (w === n && i + 1 < words.length) out.push(words[i + 1]);
      else if (n.startsWith('--') && w.startsWith(`${n}=`)) out.push(w.slice(n.length + 1));
    }
  }
  return out;
}

const has = (words: string[], names: string[]): boolean => words.some(w => names.includes(w));
/** A draft flag, bare or `--draft=true`. */
const draftFlag = (words: string[], names: string[]): boolean => has(words, names) || words.includes('--draft=true');

/** Positional words after `skip` leading words, leaving out flags and the values of `valueFlags`. */
function positionals(words: string[], skip: number, valueFlags: string[]): string[] {
  const out: string[] = [];
  for (let i = skip; i < words.length; i++) {
    const w = words[i];
    if (w.startsWith('-')) { if (valueFlags.includes(w) || shortFlagAt(w, valueFlags) === w.length - 1) i++; continue; }
    out.push(w);
  }
  return out;
}

function fieldsOf(words: string[]): Record<string, string> {
  const f: Record<string, string> = {};
  for (const kv of flagValues(words, ['-f', '-F', '--field', '--raw-field'])) {
    const eq = kv.indexOf('=');
    if (eq > 0) f[kv.slice(0, eq)] = kv.slice(eq + 1);
  }
  return f;
}

const base = (o: Partial<HookAction> & Pick<HookAction, 'kind' | 'tool' | 'index'>): HookAction => ({
  draft: false, id: 0, afterDraft: [], branch: null, changeRef: null, repo: null, pushes: false, refspecs: [], remote: null, unjudged: null, dir: null, text: '', commit: null, ...o,
});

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
const API_VALUE_FLAGS = ['-X', '--method', '-f', '-F', '--field', '--raw-field', '-H', '--header', '--hostname'];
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
  const at: number[] = [];
  const host: number[] = []; // `--hostname h` names the host, not the repository: dropped
  for (let i = 1; i < words.length && at.length < 2; i++) {
    if (words[i].startsWith('-')) { if (PRE_VALUE_FLAGS.includes(words[i])) { if (words[i] === '--hostname') host.push(i, i + 1); i++; } continue; }
    at.push(i);
  }
  if (at.length < 2) return words;
  return [words[0], words[at[0]], words[at[1]], ...words.filter((_, i) => i > 0 && !at.includes(i) && !host.includes(i))];
}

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
    const path = (positionals(words, 2, API_VALUE_FLAGS)[0] ?? '').split('?')[0].replace(/\/+$/, '');
    const fields = fieldsOf(words);
    const method = (flag(API_VALUE_FLAGS, '-X', '--method') ?? (Object.keys(fields).length ? 'POST' : 'GET')).toUpperCase();
    if (method !== 'POST') return null;
    if (w0 === 'glab' && path.endsWith('/merge_requests')) {
      const proj = /^\/?projects\/([^/]+)\/merge_requests$/.exec(path)?.[1] ?? null;
      return base({ kind: 'open', tool: 'glab api', index, dir,
        draft: isDraftTitle(fields.title) || fields.draft === 'true', branch: fields.source_branch ?? null,
        repo: proj && !proj.startsWith(':') ? decodeURIComponent(proj) : null });
    }
    if (w0 === 'gh' && path.endsWith('/pulls')) {
      const m = /^\/?repos\/([^/]+)\/([^/]+)\/pulls$/.exec(path);
      const named = m && !m[1].startsWith('{') && !m[2].startsWith('{') ? `${m[1]}/${m[2]}` : null;
      return base({ kind: 'open', tool: 'gh api', index, dir,
        draft: isDraftTitle(fields.title) || fields.draft === 'true', branch: fields.head ?? null, repo: named ?? env.GH_REPO ?? null });
    }
    return null;
  }
  if (w0 === 'git') {
    let k = 1;
    let gitDir = dir;
    while (k < words.length && words[k].startsWith('-')) {
      if (words[k] === '-C') { const y = words[k + 1] ?? null; gitDir = y !== null && gitDir !== null && !y.startsWith('/') ? `${gitDir.replace(/\/+$/, '')}/${y}` : y; k += 2; continue; } // `cd x && git -C y -C z` is x/y/z
      if (words[k] === '-c') { k += 2; continue; }
      k++;
    }
    if (words[k] === 'commit') {
      const cargs = words.slice(k + 1);
      if (cargs.includes('--dry-run')) return null; // records nothing
      return base({ kind: 'commit', tool: 'git commit', index, dir: gitDir, commit: parseCommit(cargs) });
    }
    if (words[k] !== 'push') return null;
    const args = words.slice(k + 1);
    if (has(args, ['--dry-run', '-n'])) return null;
    const opts = flagValues(args, ['-o', '--push-option']);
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
      return base({ kind: 'open', tool: 'git push', index, dir: gitDir, pushes: true, refspecs, remote,
        draft: opts.includes('merge_request.draft') || isDraftTitle(title), branch: refspecs[0]?.src && refspecs[0].src !== 'HEAD' ? refspecs[0].src : null });
    }
    return base({ kind: 'push', tool: 'git push', index, dir: gitDir, pushes: true, refspecs, remote, unjudged });
  }
  return null;
}

/** One line, at most 300 chars: what a packet may hold of a command or reason typed by someone else. */
export function oneLine(s: string): string {
  return s.replace(/\s+/g, ' ').trim().slice(0, 300);
}

const LEADERS = ['then', 'do', 'else', 'elif', 'if', 'while', 'until', '!', '{', '(', 'sudo'];
const SHELLS = ['bash', 'sh', 'zsh', 'dash'];
/** A folder no one can read, as `cd $DIR` leaves: the text after `$` names no path of the line. */
const UNTOLD_DIR = '$DIRSTACK';
/** A `GH_REPO` no one can read: it names no repository, so a mark-draft command or a skip is never counted as this repository's. */
export const UNTOLD_REPO = '$GH_REPO';
const isAssign = (w: string): boolean => /^[A-Za-z_][A-Za-z0-9_]*=/.test(w);
/** `GH_REPO` itself as a word, or an assignment to it; `$GH_REPO` in an argument is neither. */
const namesGhRepo = (w: string): boolean => /^GH_REPO(\+?=|$)/.test(w);
/** The words that run the command after them, each with its options that take a value. */
const WRAPPERS: Record<string, string[]> = { builtin: [], command: [], nohup: [], time: ['-o', '-f'], env: ['-u', '-C', '-P', '-S', '--unset', '--chdir'] };
/** The shell words behind which kg follows no move, with the word that ends their block (null: the segment alone). */
const HIDING: Record<string, string | null> = { case: 'esac', for: 'done', select: 'done', function: '}', eval: null, exec: null, trap: null, coproc: null };
const MOVE_WORD = /(^|[\s;&|({])(cd|pushd|popd)($|[\s;&|)}])/;
const GH_REPO_IN_TEXT = /(^|[^$A-Za-z0-9_{])GH_REPO($|[^A-Za-z0-9_])/;

/** The command a segment runs, with the leading words, assignments and wrappers taken off. */
interface Bare {
  words: string[];
  /** Assignments in front of the command: the prefix form. */
  set: Record<string, string>;
  /** `env` or `nohup` stands in front: the command runs in a process of its own, so a move there does not move the shell. */
  apart: boolean;
  /** What the wrappers' options say: `ran` false for `command -v`, `cleared` for an `env` that drops variables, `moved` for `env -C`. */
  ran: boolean; cleared: boolean; moved: boolean;
  /** The words of those options, which may name `GH_REPO`. */
  options: string[];
}

function unwrap(all: string[]): Bare {
  const out: Bare = { words: all, set: {}, apart: false, ran: true, cleared: false, moved: false, options: [] };
  let words = all;
  for (;;) {
    const w = words[0];
    if (w === undefined) break;
    const bracket = /^[({]+/.exec(w);
    if (LEADERS.includes(w)) words = words.slice(1);
    else if (isAssign(w)) { out.set[w.slice(0, w.indexOf('='))] = w.slice(w.indexOf('=') + 1); words = words.slice(1); }
    else if (bracket && w.length > bracket[0].length) words = [w.slice(bracket[0].length), ...words.slice(1)];
    else if (Object.prototype.hasOwnProperty.call(WRAPPERS, w)) {
      words = words.slice(1);
      if (w === 'env' || w === 'nohup') out.apart = true;
      while (words[0]?.startsWith('-')) {
        const o = words[0];
        const n = WRAPPERS[w].includes(o) ? 2 : 1;
        out.options.push(...words.slice(0, n));
        words = words.slice(n);
        if (w === 'command' && /^-[a-zA-Z]*[vV]/.test(o)) out.ran = false;
        if (w === 'env' && /^(-$|-i|-u|--unset|--ignore-environment)/.test(o)) out.cleared = true;
        if (w === 'env' && /^(-C|--chdir)/.test(o)) out.moved = true;
        if (o === '--') break;
      }
    } else break;
  }
  out.words = words;
  return out;
}

/**
 * Every judged command of a line, in order, with the bypass reason when one is given. `bash -c "..."` is read one level deep. The forms
 * read are a closed list (knowle-d1pphpc R-7): after anything else the folder or `GH_REPO` cannot be told.
 */
export function analyzeCommand(cmd: string, depth = 0, startDir: string | null = null, startEnv: Record<string, string> = {}, ids = { n: 0 }): Analysis {
  const actions: HookAction[] = [];
  let skipReason = null as string | null;
  let dir = startDir;
  const exported: Record<string, string> = { ...startEnv };
  const mut = { seen: false, specs: [] as string[], whole: false };
  let chain: number[] = []; // the mark-draft actions still joined to the current segment by `&&` alone
  // the folder and GH_REPO in force at each open bracket: a `cd` or an `export` of it inside brackets ends at the closing one
  const dirStack: { dir: string | null; pushed: (string | null)[]; repo: string | undefined }[] = [];
  let pushed: (string | null)[] = []; // the folders `pushd` remembers, for `popd`
  const blocks: { end: string; hides: boolean; awaits?: boolean }[] = []; // the open shell blocks, innermost last
  // inside a `case`, a `for` or a function a bracket is no pair to follow: `x)` and `((` have only one side
  const hiding = (): boolean => blocks.some(b => b.hides);
  splitSegments(cmd).forEach((seg: Segment, index) => {
    for (let k = 0; k < seg.opens && !hiding(); k++) dirStack.push({ dir, pushed: [...pushed], repo: exported.GH_REPO });
    runSegment(seg, index);
    for (let k = 0; k < seg.closes && dirStack.length && !hiding(); k++) {
      const was = dirStack.pop()!;
      ({ dir, pushed } = was);
      if (was.repo === undefined) delete exported.GH_REPO; else exported.GH_REPO = was.repo;
    }
  });
  return { actions, skipReason };
  /** The folder after `cd y`: `cd x && cd y` is x/y, as `git -C` below. */
  function movedTo(y: string): string {
    return dir !== null && !/^[/~$]/.test(y) ? `${dir.replace(/\/+$/, '')}/${y}` : y;
  }
  function lose(): void { dir = UNTOLD_DIR; pushed = []; }
  /**
   * `cd X`, `pushd X`, which remembers the folder left, and `popd` with one remembered move to a folder kg can tell; after any other
   * form (`cd` alone or with an option, `pushd` alone, `popd +1`) it can tell neither the folder nor the remembered ones.
   */
  function move(words: string[]): void {
    const to = words[1] !== undefined && !/^[-+]/.test(words[1]) && (words[0] === 'cd' || words.length === 2) ? words[1] : null;
    if (words[0] !== 'popd' && to !== null) { if (words[0] === 'pushd') pushed.push(dir); dir = movedTo(to); }
    else if (words[0] === 'popd' && words.length === 1 && pushed.length) dir = pushed.pop()!;
    else lose();
  }
  /**
   * Follows the shell blocks of the line: `raw` is the segment as written, whose leading words may open a group or a loop, `words` the
   * command it runs. True when the segment is a `case`, `eval` or the like, or lies in the block of one.
   */
  function behindShellWord(raw: string[], words: string[]): boolean {
    let behind = hiding();
    for (let k = 0; k < raw.length && LEADERS.includes(raw[k]); k++) {
      const top = blocks[blocks.length - 1];
      if (raw[k] === 'while' || raw[k] === 'until') blocks.push({ end: 'done', hides: false }); // its `done` must not end a block around it
      else if (raw[k] === '{') { if (top?.awaits) top.awaits = false; else blocks.push({ end: '}', hides: false }); }
    }
    const [first = '', second = ''] = words;
    // `name() { ... }` and `name () { ... }` hide what they hold as `function` does
    const word = /^[A-Za-z_][\w-]*\(\)/.test(first) || second.startsWith('()') ? 'function' : first;
    if (Object.prototype.hasOwnProperty.call(HIDING, word)) {
      behind = true;
      const end = HIDING[word];
      // a function's `{` may stand on a later line, and a further one in this segment is a group inside it
      const braces = raw.filter(w => w.includes('{')).length;
      if (end) blocks.push({ end, hides: true, awaits: end === '}' && braces === 0 });
      for (let k = 1; end === '}' && k < braces; k++) blocks.push({ end: '}', hides: false });
    } else if (word === blocks[blocks.length - 1]?.end) blocks.pop();
    // a `case` inside a `case` stands behind a pattern, never first: each further word `case` opens a block of its own
    if (blocks.some(b => b.end === 'esac')) for (let k = raw.filter(w => w === 'case').length - (word === 'case' ? 1 : 0); k > 0; k--) blocks.push({ end: 'esac', hides: true });
    return behind;
  }
  /** `export A=v` sets; any other statement with `GH_REPO` as a word leaves its value unknown. */
  function exportOrForget(bare: Bare, env: Record<string, string>): boolean {
    const [command, ...rest] = bare.words;
    const plain = command === 'export' && !rest.some(w => w.startsWith('-'));
    if (command === 'export') for (const w of rest) if (isAssign(w)) exported[w.slice(0, w.indexOf('='))] = w.slice(w.indexOf('=') + 1);
    const other = [...bare.options, ...bare.words].some(w => namesGhRepo(w) && !(plain && w.startsWith('GH_REPO=')));
    if (other || (command === undefined && bare.set.GH_REPO !== undefined)) exported.GH_REPO = UNTOLD_REPO;
    if (bare.cleared) env.GH_REPO = UNTOLD_REPO;
    return command === 'export';
  }
  function runSegment(seg: Segment, index: number): void {
    // a command substitution is a command line of its own, run in the folder in force here with the exported variables (the shell expands it
    // before it sets a prefix variable); a push inside it is never freed by an earlier mark-draft
    for (const sub of seg.subs) {
      const inner = analyzeCommand(sub, depth, dir, exported, ids);
      if (inner.skipReason) skipReason = inner.skipReason;
      for (const x of inner.actions) actions.push({ ...x, index, afterDraft: [] });
    }
    const subshell = seg.opens > 0 || seg.closes > 0 || seg.words.some(w => w.startsWith('$('));
    if (seg.sep !== '&&' || subshell) chain = [];
    const bare = unwrap(seg.words);
    bare.set = { ...seg.env, ...bare.set };
    const env = { ...exported, ...bare.set };
    const words = bare.words;
    if (env.KG_PR_GATE_SKIP && env.KG_PR_GATE_SKIP.trim()) skipReason = oneLine(env.KG_PR_GATE_SKIP);
    if (!bare.ran) return;
    const behind = behindShellWord(seg.words, words);
    const isExport = exportOrForget(bare, env);
    if (behind) { // whether and where a move or an assignment there happens is not known
      if (seg.words.some(w => MOVE_WORD.test(w))) lose();
      if (seg.words.some(w => GH_REPO_IN_TEXT.test(w))) exported.GH_REPO = env.GH_REPO = UNTOLD_REPO;
    }
    if (isExport) return;
    if (['cd', 'pushd', 'popd'].includes(words[0])) { if (bare.apart) lose(); else if (!behind) move(words); return; }
    const here = bare.moved ? UNTOLD_DIR : dir;
    if (depth === 0 && SHELLS.includes(words[0] ?? '')) {
      const at = words.findIndex(w => /^-[a-z]*c[a-z]*$/.test(w));
      if (at > 0 && words[at + 1]) {
        const inner = analyzeCommand(words[at + 1], 1, here, env, ids); // the inner line starts in the folder and with the variables in force
        if (inner.skipReason) skipReason = inner.skipReason;
        for (const x of inner.actions) actions.push({ ...x, index });
        return;
      }
    }
    const a = classify(words, env, index, here);
    if (a?.commit) { a.commit.after = mut.seen; a.commit.addSpecs = mut.seen && !mut.whole ? mut.specs : null; }
    if (!a && words[0] === 'git') {
      let k = 1;
      while (k < words.length && words[k].startsWith('-')) k += words[k] === '-C' || words[k] === '-c' ? 2 : 1;
      const sub = words[k];
      if (['add', 'rm', 'mv', 'apply', 'stash', 'checkout'].includes(sub)) {
        mut.seen = true;
        const rest = words.slice(k + 1);
        const specs = sub === 'add' ? positionals(rest, 0, []) : [];
        if (sub !== 'add' || specs.length === 0 || has(rest, ['-A', '--all', '-u', '--update', '-a']) || specs.some(x => x === '.' || x === ':/')) mut.whole = true;
        else mut.specs.push(...specs);
      }
    }
    // after `||`, `|` or `&` a mark-draft command may never run while the push does: it starts no chain
    if (a) { a.id = ++ids.n; a.afterDraft = [...chain]; if (a.kind === 'mark-draft' && !subshell && ['', '&&', ';'].includes(seg.sep)) chain.push(a.id); }
    if (a) { a.text = oneLine([...(env.KG_PR_GATE_SKIP ? [`KG_PR_GATE_SKIP=${env.KG_PR_GATE_SKIP}`] : []), ...words].join(' ')); actions.push(a); }
  }
}
