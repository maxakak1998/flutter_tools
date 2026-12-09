# PR flow sub-project 3, part b: the gate, the hook, stamp and rebind

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Index, lanes, file owners, rule index and assumptions: `docs/superpowers/plans/2026-12-09-pr-flow-sub3.md`. **The "Rules for every task" of part a (`2026-12-09-pr-flow-sub3-a.md`) apply to every task here; read them first.** Spec: `docs/superpowers/specs/2026-12-09-ai-pr-flow-design.md` (cited "spec N.N").

Two lanes live in this part:

- lane `hook` (B1 -> B2 -> B3): pure command recognition, the installed shell script, `kg pr stamp`. Starts at once.
- lane `gate` (B4 -> B5 -> B6 -> B7): the gate check, V1-V3, rebind, the hook's decision. B4 waits for A6 and A7 (approved fixture beads, `Refs:` trailers); B7 also waits for B1 and B2.

New `src/pr` files of this part: `gate-hook.ts` (neutral seam, spec 1B: split a command line), `hook-commands.ts` (the PR trigger words: which commands open, ready or push a change), `stamp.ts` (provenance), `gate.ts` (the rules S0-S3, V1-V3 and the hook's decision).

---

### Task B1: `src/pr/gate-hook.ts` and `src/pr/hook-commands.ts`: split a command line, recognise the commands that open, ready or push a change

Spec 9.4 ("The hook (b)": split into segments at `&&`, `||`, `;`, `|` and line ends, outside quotes and heredoc bodies; follow `cd <dir>` and `git -C <dir>`; the table of commands; draft prefixes `Draft:`, `[Draft]`, `(Draft)`, `WIP:`), 1B (the gate seam: `gate-hook.ts` is neutral; the trigger words are PR-specific). Pure functions, no I/O.

**Files:**
- Create: `src/pr/gate-hook.ts`
- Create: `src/pr/hook-commands.ts`
- Create: `scripts/pr-hook-test.ts`

**Depends on:** nothing. **Parallel:** lane `hook`; starts at once. Lane `hook` owns `scripts/pr-hook-test.ts` until B2 is done; B7 appends its part after that.

- [ ] **Step 1: Write the failing test** `scripts/pr-hook-test.ts`

```ts
#!/usr/bin/env npx tsx
/**
 * The PR gate hook (spec 9.4, tests 14.5 row b).
 *   Part A (task B1): command recognition, pure.
 *   Part B (task B2): the installed shell script, the installer, the remover, kg doctor (needs bash, jq; doctor needs `npm run build`).
 *   Part C (task B7): the hook's decision on real packets (scratch repos), in-process and through `kg pr gate --hook`.
 */
import { analyzeCommand, isDraftTitle, type HookAction } from '../src/pr/hook-commands.js';
import { splitSegments } from '../src/pr/gate-hook.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const one = (cmd: string): HookAction | undefined => analyzeCommand(cmd).actions[0];
const show = (cmd: string) => JSON.stringify(analyzeCommand(cmd));

function partA(): void {
  console.error('\n📋 Part A: command recognition (task B1)');
  const segs = splitSegments('git commit -m "fix: mention gh pr ready; and more" && gh pr create --fill');
  assert(segs.length === 2 && segs[1].words.join(' ') === 'gh pr create --fill', 'split at && outside quotes; a quoted ; is text', JSON.stringify(segs));
  assert(analyzeCommand('git commit -m "... gh pr ready ..."').actions.length === 0, 'a commit message that mentions gh pr ready is not a command');
  assert(analyzeCommand("echo 'a; gh pr ready' | cat").actions.length === 0, 'single quotes hide a ;');
  const hd = "git commit -F - <<'EOF'\nsubject\n\ngh pr ready\nEOF\ngh pr create";
  const heredoc = analyzeCommand(hd);
  assert(heredoc.actions.length === 1 && heredoc.actions[0].kind === 'open', 'a heredoc body is skipped; the command after it counts', show(hd));
  assert(analyzeCommand('git status').actions.length === 0 && analyzeCommand('ls -la; echo hi').actions.length === 0, 'no trigger: no action');
  const red = one('git push origin feat/x 2>&1 | tail -1');
  assert(red?.kind === 'push' && red.refspecs.length === 1 && red.refspecs[0].src === 'feat/x' && red.refspecs[0].dst === 'feat/x', 'a redirection is not a refspec', show('git push origin feat/x 2>&1 | tail -1'));

  let a = one('glab mr create --fill');
  assert(a?.kind === 'open' && a.tool === 'glab mr create' && !a.draft && a.pushes, 'glab mr create --fill opens and pushes');
  assert(one('glab mr create -f')?.pushes === true && one('glab mr create --push --title x')?.pushes === true, '-f and --push push too');
  assert(one('glab mr create --title x')?.pushes === false, 'without --push / --fill / -f it does not push');
  assert(one('glab mr create --draft')?.draft === true && one('glab mr create --wip')?.draft === true, '--draft and --wip are drafts');
  assert(one('glab mr create -t "Draft: x"')?.draft === true && one('glab mr create --title=WIP:x')?.draft === true && one('glab mr create -t "(Draft) y"')?.draft === true, 'a draft title prefix makes a draft');
  assert(one('glab mr create -t "Fix the draft"')?.draft === false, 'a title that only contains the word is not a draft');
  assert(one('glab mr create -s feat/y --fill')?.branch === 'feat/y' && one('glab mr create --source-branch=feat/z')?.branch === 'feat/z', '-s / --source-branch name the branch');
  assert(one('glab mr create -R acme/other')?.repo === 'acme/other', '-R names the repository');

  a = one('gh pr create --title t --body b');
  assert(a?.kind === 'open' && !a.draft && !a.pushes && a.branch === null, 'gh pr create opens');
  assert(one('gh pr new')?.kind === 'open', 'gh pr new opens');
  assert(one('gh pr create -d')?.draft === true && one('gh pr create --draft')?.draft === true, '-d / --draft');
  assert(one('gh pr create -H feat/q')?.branch === 'feat/q' && one('gh pr create --head feat/r')?.branch === 'feat/r', '-H / --head name the branch');
  assert(one('gh pr create --repo acme/other')?.repo === 'acme/other' && one('GH_REPO=acme/x gh pr create')?.repo === 'acme/x', '--repo and a GH_REPO prefix name the repository');

  a = one('git push -o merge_request.create origin feat/x');
  assert(a?.kind === 'open' && a.pushes && a.branch === 'feat/x' && !a.draft, 'git push -o merge_request.create opens');
  assert(one('git push -o merge_request.create -o merge_request.draft')?.draft === true, 'merge_request.draft makes a draft');
  assert(one('git push --push-option=merge_request.create --push-option="merge_request.title=Draft: x"')?.draft === true, 'a draft title push option makes a draft');

  a = one('glab api projects/:id/merge_requests -X POST -f title=x -f source_branch=feat/z');
  assert(a?.kind === 'open' && a.branch === 'feat/z' && !a.draft, 'glab api POST .../merge_requests opens; source_branch names the branch');
  assert(one('glab api projects/:id/merge_requests -f title=x -f draft=true')?.draft === true, 'a field implies POST; draft=true makes a draft');
  assert(analyzeCommand('glab api projects/:id/merge_requests').actions.length === 0, 'a GET is not an open');
  a = one('gh api repos/{owner}/{repo}/pulls -f title=x -f head=feat/q');
  assert(a?.kind === 'open' && a.branch === 'feat/q' && a.repo === null, 'gh api POST .../pulls opens; head names the branch; a placeholder path is this repository');
  const ghOther = one('gh api repos/acme/other/pulls -f title="Draft: x" -f head=h');
  assert(ghOther?.repo === 'acme/other' && ghOther.draft === true, 'gh api names the repository in its path; a draft title');

  a = one('glab mr update --ready');
  assert(a?.kind === 'ready' && a.changeRef === null && !a.draft, 'glab mr update --ready marks ready');
  assert(one('glab mr update 23 -r')?.changeRef === '23', 'glab mr update <id> -r names the change');
  assert(analyzeCommand('glab mr update 23 --title x').actions.length === 0, 'an update without --ready is not gated');
  assert(one('gh pr ready')?.kind === 'ready' && one('gh pr ready 12')?.changeRef === '12', 'gh pr ready [number]');
  assert(one('gh pr ready https://github.com/acme/app/pull/12')?.changeRef === 'https://github.com/acme/app/pull/12', 'gh pr ready <url>');
  assert(one('gh pr ready feat/b')?.branch === 'feat/b' && one('gh pr ready feat/b')?.changeRef === null, 'gh pr ready <branch>');
  assert(analyzeCommand('gh pr ready --undo').actions.length === 0, 'gh pr ready --undo converts to draft: not gated');

  a = one('git push');
  assert(a?.kind === 'push' && a.refspecs.length === 0 && a.remote === null && a.unjudged === null, 'a bare git push');
  a = one('git push origin other:feat/x');
  assert(a?.refspecs[0]?.src === 'other' && a.refspecs[0].dst === 'feat/x' && a.remote === 'origin', 'src:dst refspec');
  assert(one('git push -u origin +HEAD:feat/x')?.refspecs[0]?.src === 'HEAD', 'a forced refspec');
  assert(!!one('git push --all')?.unjudged && !!one('git push --mirror')?.unjudged && !!one('git push origin --tags')?.unjudged, '--all / --mirror / --tags are not judged');
  assert(!!one('git push origin :feat/x')?.unjudged && !!one('git push origin --delete feat/x')?.unjudged, 'a delete refspec is not judged');
  assert(analyzeCommand('git push --dry-run').actions.length === 0, 'a dry run pushes nothing');

  assert(one('cd ../other && gh pr create')?.dir === '../other', 'cd before the command is followed');
  assert(one('git -C ../x push')?.dir === '../x' && one('git -C ../x push')?.kind === 'push', 'git -C is followed');
  const two = analyzeCommand('git push && gh pr create');
  assert(two.actions.length === 2 && two.actions[0].index < two.actions[1].index, 'actions keep their order in the line');

  assert(analyzeCommand('KG_PR_GATE_SKIP="hook misread" gh pr create').skipReason === 'hook misread', 'KG_PR_GATE_SKIP="<reason>" is the bypass');
  assert(analyzeCommand('KG_PR_GATE_SKIP= gh pr create').skipReason === null, 'an empty reason is no bypass');
  assert(isDraftTitle('[Draft] x') && isDraftTitle('wip: lower case') && !isDraftTitle('Drafted'), 'draft prefixes, case-insensitive, prefix only');
}

partA();
// PART-B
// PART-C
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx tsx scripts/pr-hook-test.ts`
Expected: a load error: `Cannot find module '../src/pr/hook-commands.js'`.

- [ ] **Step 3: Implement**

`src/pr/gate-hook.ts`:

```ts
/**
 * The neutral half of a gate hook (spec 1B, 9.4): split a shell command line into the segments a
 * hook judges. Knows no PR concept: the trigger words live in hook-commands.ts, the rules in gate.ts.
 * A shell is not parsed in full: no $(...), no aliases, no variables (spec 9.4 "known holes").
 */

export interface Segment {
  /** Words after quote removal; leading NAME=value words are moved to `env`. */
  words: string[];
  env: Record<string, string>;
}

/**
 * Split at `&&`, `||`, `;`, `|`, `&` and line ends, outside quotes and outside heredoc bodies;
 * drop redirections (`2>&1`, `> f`, `<f`). A heredoc body is text, never a command.
 */
export function splitSegments(cmd: string): Segment[] {
  const segs: Segment[] = [];
  let words: string[] = [];
  let cur = '';
  let inWord = false;
  let dropNext = false;
  const heredocs: { tag: string; strip: boolean }[] = [];
  let i = 0;
  const flushWord = (): void => {
    if (!inWord) return;
    if (dropNext) dropNext = false; else words.push(cur);
    cur = ''; inWord = false;
  };
  const flushSeg = (): void => {
    flushWord();
    const env: Record<string, string> = {};
    while (words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0])) {
      const w = words.shift() as string;
      const eq = w.indexOf('=');
      env[w.slice(0, eq)] = w.slice(eq + 1);
    }
    if (words.length || Object.keys(env).length) segs.push({ words, env });
    words = [];
  };
  const skipHeredocBodies = (): void => {
    while (heredocs.length) {
      const h = heredocs.shift() as { tag: string; strip: boolean };
      while (i < cmd.length) {
        const nl = cmd.indexOf('\n', i);
        const line = cmd.slice(i, nl === -1 ? cmd.length : nl);
        i = nl === -1 ? cmd.length : nl + 1;
        if ((h.strip ? line.replace(/^\t+/, '') : line) === h.tag) break;
      }
    }
  };
  while (i < cmd.length) {
    const c = cmd[i];
    if (c === '\\' && i + 1 < cmd.length) {
      if (cmd[i + 1] !== '\n') { cur += cmd[i + 1]; inWord = true; }
      i += 2; continue;
    }
    if (c === "'") {
      const j = cmd.indexOf("'", i + 1);
      const end = j === -1 ? cmd.length : j;
      cur += cmd.slice(i + 1, end); inWord = true; i = end + 1; continue;
    }
    if (c === '"') {
      let j = i + 1;
      while (j < cmd.length && cmd[j] !== '"') {
        if (cmd[j] === '\\' && j + 1 < cmd.length) { cur += cmd[j + 1]; j += 2; continue; }
        cur += cmd[j]; j++;
      }
      inWord = true; i = j + 1; continue;
    }
    if (c === '\n') { flushSeg(); i++; skipHeredocBodies(); continue; }
    if (c === '<' && cmd[i + 1] === '<' && cmd[i + 2] !== '<') {
      flushWord();
      let j = i + 2;
      let strip = false;
      if (cmd[j] === '-') { strip = true; j++; }
      while (cmd[j] === ' ' || cmd[j] === '\t') j++;
      let tag = '';
      const q = cmd[j];
      if (q === "'" || q === '"') { const k = cmd.indexOf(q, j + 1); tag = cmd.slice(j + 1, k === -1 ? cmd.length : k); j = k === -1 ? cmd.length : k + 1; }
      else while (j < cmd.length && /[A-Za-z0-9_.-]/.test(cmd[j])) { tag += cmd[j]; j++; }
      if (tag) heredocs.push({ tag, strip });
      i = j; continue;
    }
    if (c === '>' || c === '<' || (c === '&' && cmd[i + 1] === '>')) {
      if (inWord && /^\d+$/.test(cur)) { cur = ''; inWord = false; } else flushWord();
      i += c === '&' ? 2 : 1;
      if (cmd[i] === '>') i++;
      if (cmd[i] === '&') { i++; while (/[0-9-]/.test(cmd[i] ?? '')) i++; continue; }
      dropNext = true; continue;
    }
    if (c === ';' || c === '&' || c === '|') { flushSeg(); i += cmd[i + 1] === c ? 2 : 1; continue; }
    if (c === ' ' || c === '\t') { flushWord(); i++; continue; }
    cur += c; inWord = true; i++;
  }
  flushSeg();
  return segs;
}
```

`src/pr/hook-commands.ts`:

```ts
/**
 * Which Bash commands the PR gate hook judges (spec 9.4): the commands that open a change, mark one
 * ready, or push. These are the PR flow's trigger words (spec 1B); the neutral splitting is gate-hook.ts
 * and the rules are gate.ts. Pure: no git, no files.
 */
import { splitSegments, type Segment } from './gate-hook.js';

/** GitLab 13.12's draft prefixes, which upcoz-mobile's hygiene check also uses (spec 9.4). */
export const DRAFT_PREFIXES = ['Draft:', '[Draft]', '(Draft)', 'WIP:'];

export function isDraftTitle(title: string | null | undefined): boolean {
  const t = (title ?? '').trimStart().toLowerCase();
  return DRAFT_PREFIXES.some(p => t.startsWith(p.toLowerCase()));
}

export interface Refspec { src: string; dst: string; del: boolean }

export interface HookAction {
  kind: 'open' | 'ready' | 'push';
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
  /** Position in the line (segment index). */
  index: number;
}

export interface Analysis { actions: HookAction[]; skipReason: string | null }

/** Value of a flag given as `--long v`, `--long=v`, `-s v` or `-sv`; null when absent. */
function flagValue(words: string[], names: string[]): string | null {
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    for (const n of names) {
      if (w === n) return words[i + 1] ?? '';
      if (n.startsWith('--') && w.startsWith(`${n}=`)) return w.slice(n.length + 1);
      if (!n.startsWith('--') && n.length === 2 && w.startsWith(n) && w.length > 2 && !w.startsWith('--')) return w.slice(2);
    }
  }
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

/** Positional words after `skip` leading words, leaving out flags and the values of `valueFlags`. */
function positionals(words: string[], skip: number, valueFlags: string[]): string[] {
  const out: string[] = [];
  for (let i = skip; i < words.length; i++) {
    const w = words[i];
    if (w.startsWith('-')) { if (valueFlags.includes(w)) i++; continue; }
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
  draft: false, branch: null, changeRef: null, repo: null, pushes: false, refspecs: [], remote: null, unjudged: null, dir: null, ...o,
});

const GLAB_VALUE_FLAGS = ['-t', '--title', '-d', '--description', '-l', '--label', '-a', '--assignee', '-R', '--repo', '-b', '--target-branch', '-s', '--source-branch', '-m', '--milestone', '--reviewer', '--unlabel', '--unassign'];
const PUSH_VALUE_FLAGS = ['-o', '--push-option', '--repo', '--receive-pack', '--exec'];

function classify(words: string[], env: Record<string, string>, index: number, dir: string | null): HookAction | null {
  const [w0, w1, w2] = words;
  if (w0 === 'glab' && w1 === 'mr' && w2 === 'create') {
    return base({ kind: 'open', tool: 'glab mr create', index, dir,
      draft: has(words, ['--draft', '--wip']) || isDraftTitle(flagValue(words, ['--title', '-t'])),
      branch: flagValue(words, ['--source-branch', '-s']),
      repo: flagValue(words, ['--repo', '-R']),
      pushes: has(words, ['--push', '--fill', '-f']) });
  }
  if (w0 === 'glab' && w1 === 'mr' && w2 === 'update') {
    if (!has(words, ['--ready', '-r'])) return null;
    const id = positionals(words, 3, GLAB_VALUE_FLAGS)[0] ?? null;
    const isRef = id !== null && (/^!?\d+$/.test(id) || /^https?:\/\//.test(id));
    return base({ kind: 'ready', tool: 'glab mr update', index, dir, repo: flagValue(words, ['--repo', '-R']),
      changeRef: isRef ? (id as string).replace(/^!/, '') : null, branch: isRef ? null : id });
  }
  if (w0 === 'gh' && w1 === 'pr' && (w2 === 'create' || w2 === 'new')) {
    return base({ kind: 'open', tool: `gh pr ${w2}`, index, dir,
      draft: has(words, ['--draft', '-d']) || isDraftTitle(flagValue(words, ['--title', '-t'])),
      branch: flagValue(words, ['--head', '-H']),
      repo: flagValue(words, ['--repo', '-R']) ?? env.GH_REPO ?? null });
  }
  if (w0 === 'gh' && w1 === 'pr' && w2 === 'ready') {
    if (has(words, ['--undo'])) return null;
    const id = positionals(words, 3, ['-R', '--repo'])[0] ?? null;
    const isRef = id !== null && (/^#?\d+$/.test(id) || /^https?:\/\//.test(id));
    return base({ kind: 'ready', tool: 'gh pr ready', index, dir, repo: flagValue(words, ['--repo', '-R']) ?? env.GH_REPO ?? null,
      changeRef: isRef ? (id as string).replace(/^#/, '') : null, branch: isRef ? null : id });
  }
  if ((w0 === 'glab' || w0 === 'gh') && w1 === 'api') {
    const path = (positionals(words, 2, ['-X', '--method', '-f', '-F', '--field', '--raw-field', '-H', '--header', '--hostname'])[0] ?? '').split('?')[0].replace(/\/+$/, '');
    const fields = fieldsOf(words);
    const method = (flagValue(words, ['-X', '--method']) ?? (Object.keys(fields).length ? 'POST' : 'GET')).toUpperCase();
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
      if (words[k] === '-C') { gitDir = words[k + 1] ?? null; k += 2; continue; }
      if (words[k] === '-c') { k += 2; continue; }
      k++;
    }
    if (words[k] !== 'push') return null;
    const args = words.slice(k + 1);
    if (has(args, ['--dry-run', '-n'])) return null;
    const opts = flagValues(args, ['-o', '--push-option']);
    const pos = positionals(args, 0, PUSH_VALUE_FLAGS);
    const remote = pos[0] ?? null;
    const del = has(args, ['--delete', '-d']);
    const refspecs: Refspec[] = pos.slice(1).map(s => {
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

const WRAPPERS = ['env', 'command', 'time', 'nohup'];

/** Every judged command of a line, in order, with the bypass reason when one is given. */
export function analyzeCommand(cmd: string): Analysis {
  const actions: HookAction[] = [];
  let skipReason = null as string | null;
  let dir = null as string | null;
  const exported: Record<string, string> = {};
  splitSegments(cmd).forEach((seg: Segment, index) => {
    const env = { ...exported, ...seg.env };
    if (env.KG_PR_GATE_SKIP && env.KG_PR_GATE_SKIP.trim()) skipReason = env.KG_PR_GATE_SKIP.trim();
    let words = seg.words;
    while (words.length && WRAPPERS.includes(words[0])) {
      words = words.slice(1);
      while (words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0])) { const w = words.shift() as string; env[w.slice(0, w.indexOf('='))] = w.slice(w.indexOf('=') + 1); }
    }
    if (words[0] === 'export') { for (const w of words.slice(1)) { const eq = w.indexOf('='); if (eq > 0) exported[w.slice(0, eq)] = w.slice(eq + 1); } return; }
    if (words[0] === 'cd') { dir = words[1] ?? null; return; }
    const a = classify(words, env, index, dir);
    if (a) actions.push(a);
  });
  return { actions, skipReason };
}
```

- [ ] **Step 4: Run the test and see it pass**

Run: `npx tsx scripts/pr-hook-test.ts` — expected: every Part A case ✅, exit 0. Where a case fails, fix the code, not the case, unless the case contradicts spec 9.4 (then say so in the report).
Run: `npx tsc --noEmit -p .` and `npx tsx scripts/pr-no-literal-test.ts` — expected: clean / exit 0.

- [ ] **Step 5: Mark done** — `mkdir -p /tmp/kg-sub3 && touch /tmp/kg-sub3/B1.done`

**Done when:** Part A green, `tsc` clean, no-literal test green.

---

### Task B2: The installed hook `.claude/hooks/kg-pr-gate.sh`: installer, remover, `kg doctor`

Spec 9.4 ("The hook (b)": installed and removed by `kg setup-hooks` / `kg remove-hooks`, registered with `add_hook "PreToolUse" "Bash" ".claude/hooks/kg-pr-gate.sh"`; a shell `case` on the raw JSON, no trigger word -> exit 0 without starting Node; otherwise pipe the JSON to `kg pr gate --hook`), 3.2 (M09: `kg doctor`'s hook lists gain the gate hook), 14.5 row b ("`git status` -> 0 and Node was not started (a fake `kg` first on `PATH` records calls)", "the installer run twice registers the hook once; `kg doctor` lists the hook; `kg remove-hooks` removes script and registration").

The script only ever exits 0 or 2: a crash of `kg` (any other code) lets the command run (spec 9.4: "an internal error of the hook" opens). Besides `git push`, the case also triggers on `git -C ` (a push through `git -C <dir> push` holds no `git push` text).

**Files:**
- Modify: `scripts/setup-hooks.sh` (a new hook section before `# Remove old kg-session-query-reminder.sh`; one `add_hook` line; the summary)
- Modify: `scripts/remove-hooks.sh` (`NEW_HOOKS`; one `remove_hook_command`)
- Modify: `src/cli.ts` (`expectedHooks` about :414; `expectedGateHooks` about :516; main-CLI lock)
- Modify: `scripts/pr-hook-test.ts` (replace `// PART-B`)

**Depends on:** B1 (same test file). **Parallel:** lane `hook`.

- [ ] **Step 1: Write the failing test.** Add to the imports of `scripts/pr-hook-test.ts`:

```ts
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, chmodSync, realpathSync, unlinkSync } from 'fs';
import { spawnSync } from 'child_process';
import { join } from 'path';
import { tmpdir } from 'os';
const ROOT = new URL('..', import.meta.url).pathname;
```

and replace `// PART-B` with:

```ts
/** A temp project with config.json and the hooks installed by setup-hooks.sh. */
function installProject(): string {
  const proj = realpathSync(mkdtempSync(join(tmpdir(), 'kg-pr-hook-')));
  mkdirSync(join(proj, '.knowledge-graph'), { recursive: true });
  writeFileSync(join(proj, '.knowledge-graph', 'config.json'), JSON.stringify({ version: 1, project_id: 'pr-hook-test', project_name: 'pr-hook-test' }) + '\n');
  const r = spawnSync('bash', [join(ROOT, 'scripts', 'setup-hooks.sh')], { cwd: proj, encoding: 'utf-8' });
  if (r.status !== 0) throw new Error(`setup-hooks.sh failed: ${(r.stderr || r.stdout).slice(-400)}`);
  return proj;
}

const bashJson = (command: string, cwd: string) => JSON.stringify({ session_id: 'H1', hook_event_name: 'PreToolUse', tool_name: 'Bash', cwd, tool_input: { command, description: 'x' } });

function partB(): void {
  console.error('\n📋 Part B: the installed script, installer, remover, doctor (task B2)');
  if (spawnSync('jq', ['--version']).status !== 0) { assert(false, 'jq is installed (required by setup-hooks.sh)'); return; }
  const proj = installProject();
  const bin = realpathSync(mkdtempSync(join(tmpdir(), 'kg-pr-hook-bin-')));
  const log = join(bin, 'calls.log');
  // a fake kg: records its arguments and stdin, exits with $FAKE_KG_EXIT
  writeFileSync(join(bin, 'kg'), `#!/bin/bash\n{ echo "ARGS: $*"; echo "STDIN: $(cat)"; } >> "${log}"\necho "fake kg says no" >&2\nexit "\${FAKE_KG_EXIT:-0}"\n`);
  chmodSync(join(bin, 'kg'), 0o755);
  const hook = join(proj, '.claude', 'hooks', 'kg-pr-gate.sh');
  const run = (command: string, fakeExit: number, path = `${bin}:${process.env.PATH}`) => spawnSync('bash', [hook], {
    cwd: proj, input: bashJson(command, proj), encoding: 'utf-8',
    env: { ...process.env, PATH: path, FAKE_KG_EXIT: String(fakeExit), CLAUDE_PROJECT_DIR: proj },
  });
  try {
    assert(existsSync(hook), 'setup-hooks.sh writes .claude/hooks/kg-pr-gate.sh');
    let r = run('git status', 2);
    assert(r.status === 0 && !existsSync(log), 'no trigger word: exit 0 and kg was not started', r.stderr);
    r = run('gh pr create --fill', 2);
    const calls = existsSync(log) ? readFileSync(log, 'utf-8') : '';
    assert(r.status === 2 && calls.includes('ARGS: pr gate --hook') && calls.includes('"command":"gh pr create --fill"'), 'a trigger: the JSON is piped to kg pr gate --hook, and its exit 2 blocks', calls + r.stderr);
    assert(r.stderr.includes('fake kg says no'), "the gate's lines reach stderr (Claude Code shows them to the agent)");
    assert(run('glab mr create --fill', 0).status === 0, 'kg says pass: exit 0');
    assert(run('git push', 4).status === 0, 'a kg crash (any code but 2) never blocks');
    unlinkSync(log);
    assert(run('git -C sub push', 2).status === 2 && existsSync(log), 'git -C <dir> push triggers too');
    r = run('gh pr ready', 2, '/usr/bin:/bin');
    assert(r.status === 0 && r.stderr.includes('kg-pr-gate: not gated: kg is not on PATH'), 'no kg on PATH: exit 0 with one line');

    spawnSync('bash', [join(ROOT, 'scripts', 'setup-hooks.sh')], { cwd: proj, encoding: 'utf-8' });
    const settings = JSON.parse(readFileSync(join(proj, '.claude', 'settings.local.json'), 'utf-8'));
    const regs = (settings.hooks?.PreToolUse ?? []).filter((e: any) => e.matcher === 'Bash').flatMap((e: any) => e.hooks).filter((h: any) => String(h.command).endsWith('.claude/hooks/kg-pr-gate.sh'));
    assert(regs.length === 1, 'the installer run twice registers the hook once', JSON.stringify(regs));

    const cliJs = join(ROOT, 'dist', 'cli.js');
    if (!existsSync(cliJs)) assert(false, 'dist/cli.js exists (run npm run build)');
    else {
      const doctor = () => (spawnSync(process.execPath, [cliJs, 'doctor'], { cwd: proj, encoding: 'utf-8',
        env: { ...process.env, CLAUDE_PROJECT_DIR: proj, OLLAMA_URL: 'http://127.0.0.1:9', KG_SESSIONS_DIR: join(proj, '.sessions') } }).stdout ?? '').replace(/\x1b\[[0-9;]*m/g, '');
      let out = doctor();
      const gate = out.match(/Gate hooks: (\d+)\/(\d+) registered/);
      assert(!!gate && gate[1] === gate[2], 'doctor: every gate hook registered, the PR gate included', out.split('\n').filter(l => l.includes('Gate hooks')).join(' '));
      unlinkSync(hook);
      out = doctor();
      assert(/Hooks: .*missing: .*kg-pr-gate\.sh/.test(out), 'doctor names a missing kg-pr-gate.sh', out.split('\n').filter(l => l.includes('Hooks')).join(' '));
      spawnSync('bash', [join(ROOT, 'scripts', 'setup-hooks.sh')], { cwd: proj, encoding: 'utf-8' });
    }

    const rm = spawnSync('bash', [join(ROOT, 'scripts', 'remove-hooks.sh')], { cwd: proj, encoding: 'utf-8' });
    const after = JSON.parse(readFileSync(join(proj, '.claude', 'settings.local.json'), 'utf-8'));
    const left = JSON.stringify(after.hooks?.PreToolUse ?? []).includes('kg-pr-gate.sh');
    assert(rm.status === 0 && !existsSync(hook) && !left, 'remove-hooks.sh removes the script and its registration', rm.stderr);
  } finally {
    rmSync(proj, { recursive: true, force: true });
    rmSync(bin, { recursive: true, force: true });
  }
}

partB();
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx tsx scripts/pr-hook-test.ts`
Expected: Part A green; `❌ setup-hooks.sh writes .claude/hooks/kg-pr-gate.sh`, then the script cases fail.

- [ ] **Step 3: Implement**

`scripts/setup-hooks.sh`, before the line `# Remove old kg-session-query-reminder.sh (replaced by kg prime)`:

```bash
# --------------------------------------------------------------------------
# Hook 20: kg-pr-gate.sh — the PR-flow gate (PR spec 9.4), PreToolUse on Bash
# A shell case on the raw hook JSON: no trigger word -> exit 0 without starting Node (about
# 40-50 ms per Bash call, half of it the shell start any command hook pays). Otherwise
# `kg pr gate --hook` judges the command: its exit 2 blocks (the lines go to the agent), anything
# else lets the command run. Silent in a project that has not adopted the PR flow.
# --------------------------------------------------------------------------
cat > "$HOOKS_DIR/kg-pr-gate.sh" <<'HOOKEOF'
#!/bin/bash
# kg-pr-gate.sh — generated by setup-hooks.sh (PR spec 9.4). Blocks only through `kg pr gate --hook`.
INPUT=$(cat)
case "$INPUT" in
  *"mr create"*|*"mr update"*|*"pr create"*|*"pr new"*|*"pr ready"*|*merge_request*|*"/pulls"*|*"git push"*|*"git -C "*) ;;
  *) exit 0 ;;
esac
command -v kg >/dev/null 2>&1 || { echo "kg-pr-gate: not gated: kg is not on PATH" >&2; exit 0; }
printf '%s' "$INPUT" | kg pr gate --hook
[ $? -eq 2 ] && exit 2
exit 0
HOOKEOF
```

In the `# --- PreToolUse hooks ---` group, after the line registering `kg-require-validate-evidence.sh`:

```bash
# --- PR-flow gate before a Bash command that opens or readies a change, or pushes one handed over as ready ---
add_hook "PreToolUse" "Bash" ".claude/hooks/kg-pr-gate.sh"
```

In the summary, change `echo "Hooks installed (23 scripts + kg prime + kg context, 10 events):"` to `echo "Hooks installed (24 scripts + kg prime + kg context, 10 events):"`, and after the `kg-require-consult-before-edit.sh` summary line add:

```bash
echo "  [PreToolUse]          kg-pr-gate.sh (Bash: opening / readying a change, or pushing one handed over as ready -> kg pr gate --hook)"
```

`scripts/remove-hooks.sh`: add `"kg-pr-gate.sh"` to `NEW_HOOKS` (before `"kg-lib.sh"`), and after the block removing the consultation gate:

```bash
# Remove the PR-flow gate hook (PR spec 9.4)
remove_hook_command "PreToolUse" ".claude/hooks/kg-pr-gate.sh"
echo "  Removed kg-pr-gate.sh from PreToolUse"
```

`src/cli.ts` (take `/tmp/kg-maincli.lock`): add `'kg-pr-gate.sh',` to `expectedHooks` (after `'kg-nudge-subagent-learning.sh',`), and to `expectedGateHooks`, after the `kg session audit` entry:

```ts
        // PR-flow gate (PR spec 9.4)
        { event: 'PreToolUse', matcher: 'Bash', command: '.claude/hooks/kg-pr-gate.sh' },
```

- [ ] **Step 4: Run the tests and see them pass**

Build under the build lock (rule 6). Then:
Run: `npx tsx scripts/pr-hook-test.ts` — expected: Parts A and B green, exit 0.
Run: `npx tsx scripts/workflow-hooks-test.ts` — expected: exit 0 (its doctor check `gate[1] === gate[2]` still holds).
Run: `npx tsc --noEmit -p .` — expected: clean.

- [ ] **Step 5: Mark done** — `mkdir -p /tmp/kg-sub3 && touch /tmp/kg-sub3/B2.done`

**Done when:** `pr-hook-test.ts` Parts A+B and `workflow-hooks-test.ts` exit 0; `tsc` clean.

---

### Task B3: `kg pr stamp <SLOT> [--producer person] [--model M]`: provenance, and "edited since stamped"

Spec 5.3 (provenance per slot, the bead's slot included: `{producer, runner, launcher, model, model_source, session_id, at, sha256}`; written by `kg pr stamp <SLOT>`; the model from the transcript's last assistant row (best effort), else `--model` (self-reported), else `unknown`, never guessed; without a session id the producer is `person`; a file edited after its stamp shows as "edited since stamped"), 9.1 (P4: an `info:` line for a file whose content no longer matches its entry), 14.5 ("`kg pr stamp` inside a fake session folder records the transcript's model, and `unknown` without one").

`launcher` is written only when a runner wrote the file (spec 5.3); `kg pr stamp` never does. The drift lines are a function here (`stampDrift`); task C3 calls it from the linter's P4 block, which `kg pr status` prints.

**Files:**
- Create: `src/pr/stamp.ts`
- Modify: `src/pr/cli.ts` (handler `stamp`; CLI lock)
- Create: `scripts/pr-stamp-test.ts`

**Depends on:** B2 (lane order only). **Parallel:** lane `hook`.

- [ ] **Step 1: Write the failing test** `scripts/pr-stamp-test.ts`

```ts
#!/usr/bin/env npx tsx
/** `kg pr stamp` (spec 5.3, 14.5): provenance per slot; the model from the session transcript, never guessed. */
import { mkdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { spawnSync } from 'child_process';
import { createHash } from 'crypto';
import { makeGoodPacket, TSX, CLI } from './fixtures/pr-fixture.js';
import { readPacket, openPacket } from '../src/pr/packet-store.js';
import { stampDrift, transcriptModel } from '../src/pr/stamp.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

const g = await makeGoodPacket();
try {
  const kg = (args: string[], session: string) => {
    const r = spawnSync(TSX, [CLI, ...args], { cwd: g.root, env: { ...g.env, CLAUDE_CODE_SESSION_ID: session }, encoding: 'utf-8' });
    return { status: r.status, out: r.stdout ?? '', err: r.stderr ?? '' };
  };
  const tdir = join(g.home, '.claude', 'projects', '-tmp-some-project');
  mkdirSync(tdir, { recursive: true });
  writeFileSync(join(tdir, 'sess-9.jsonl'), [
    JSON.stringify({ type: 'user', message: { role: 'user', content: 'hi' } }),
    JSON.stringify({ type: 'assistant', message: { role: 'assistant', model: 'claude-test-1', content: [] } }),
    JSON.stringify({ type: 'assistant', message: { role: 'assistant', model: 'claude-test-2', content: [] } }),
    JSON.stringify({ type: 'user', message: { role: 'user', content: 'later' } }),
  ].join('\n') + '\n');
  assert(transcriptModel(g.home, 'sess-9') === 'claude-test-2', 'transcriptModel: the last assistant row wins');
  assert(transcriptModel(g.home, 'sess-none') === null && transcriptModel(g.home, '') === null, 'no transcript, or no session: null');

  let r = kg(['pr', 'stamp', 'OUTPUT'], 'sess-9');
  let e = (readPacket(g.dir).provenance as any).OUTPUT;
  assert(r.status === 0 && e?.producer === 'session' && e.model === 'claude-test-2' && e.model_source === 'transcript' && e.session_id === 'sess-9', 'inside a session: producer session, the transcript model', r.out + r.err);
  assert(e?.sha256 === sha(readFileSync(join(g.dir, 'OUTPUT.md'), 'utf-8')) && e.runner === '' && !('launcher' in e), 'sha256 of the file; no runner, no launcher');

  r = kg(['pr', 'stamp', 'TODO', '--model', 'my-model'], 'sess-elsewhere');
  e = (readPacket(g.dir).provenance as any).TODO;
  assert(r.status === 0 && e.model === 'my-model' && e.model_source === 'self-reported', 'no transcript: --model is self-reported');
  r = kg(['pr', 'stamp', 'EVIDENCE'], 'sess-elsewhere');
  e = (readPacket(g.dir).provenance as any).EVIDENCE;
  assert(r.status === 0 && e.model === 'unknown' && e.model_source === 'none', 'no transcript and no --model: unknown');
  r = kg(['pr', 'stamp', 'EVIDENCE', '--producer', 'person'], 'sess-9');
  e = (readPacket(g.dir).provenance as any).EVIDENCE;
  assert(r.status === 0 && e.producer === 'person' && e.session_id === '' && e.model === 'unknown', '--producer person: no session, no model guessed');
  r = kg(['pr', 'stamp', 'OUTPUT'], '');
  assert((readPacket(g.dir).provenance as any).OUTPUT.producer === 'person', 'without a session id the producer is person');

  const beadFile = JSON.parse(readFileSync(join(g.kgDir, 'sync', 'chunks', `${g.beadRef}.json`), 'utf-8'));
  r = kg(['pr', 'stamp', 'EPIC'], 'sess-9');
  assert(r.status === 0 && (readPacket(g.dir).provenance as any).EPIC.sha256 === sha(beadFile.content), "the bead's slot: sha256 is the bead's content hash", r.out + r.err);
  assert(kg(['pr', 'stamp', 'NOPE'], 'sess-9').status === 2, 'an unknown slot is a usage error');
  assert(kg(['pr', 'stamp', 'OUTPUT', '--producer', 'robot'], 'sess-9').status === 2, '--producer accepts only person');

  const uf = join(g.home, '.knowledge-graph', 'knowledge.json');
  const o = await openPacket({ root: g.root, sessionId: '', userFile: uf, env: {} });
  assert(stampDrift(o, sha(beadFile.content)).length === 0, 'nothing edited: no drift line');
  writeFileSync(join(g.dir, 'OUTPUT.md'), readFileSync(join(g.dir, 'OUTPUT.md'), 'utf-8') + '\nEdited.\n');
  const o2 = await openPacket({ root: g.root, sessionId: '', userFile: uf, env: {} });
  assert(JSON.stringify(stampDrift(o2, sha(beadFile.content))) === JSON.stringify(['info: P4 OUTPUT.md: edited since stamped']), 'an edit after the stamp: one info line');
} finally { g.cleanup(); }

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
```

(The slot names here are the shipped set's file names; a test may name them, PR5 covers `src/pr` and the skill only.)

- [ ] **Step 2: Run it and see it fail**

Run: `npx tsx scripts/pr-stamp-test.ts`
Expected: `Cannot find module '../src/pr/stamp.js'`.

- [ ] **Step 3: Implement**

`src/pr/stamp.ts`:

```ts
/**
 * `kg pr stamp <SLOT>` (spec 5.3): record who wrote a slot's file, or the bead for the bead's slot,
 * in packet.json `provenance`. The model is never guessed: the session transcript (best effort; Claude
 * Code's private format, any read failure falls through), else --model (self-reported), else `unknown`.
 */
import { existsSync, readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { sha256Hex } from './diff-hash.js';
import { readBead } from './bead.js';
import { writePacket, type Opened } from './packet-store.js';

export interface ProvenanceEntry {
  producer: 'session' | 'person';
  runner: string;
  model: string;
  model_source: 'transcript' | 'self-reported' | 'none';
  session_id: string;
  at: string;
  sha256: string;
}

export class StampError extends Error {}

/** The model of the last assistant row of `~/.claude/projects/<any>/<session id>.jsonl`, or null. */
export function transcriptModel(home: string, sessionId: string): string | null {
  if (!sessionId) return null;
  const root = join(home, '.claude', 'projects');
  let dirs: string[];
  try { dirs = readdirSync(root); } catch { return null; }
  for (const d of dirs) {
    const file = join(root, d, `${sessionId}.jsonl`);
    if (!existsSync(file)) continue;
    try {
      const lines = readFileSync(file, 'utf-8').split('\n');
      for (let i = lines.length - 1; i >= 0; i--) {
        if (!lines[i].trim()) continue;
        let row: { type?: string; model?: unknown; message?: { model?: unknown } };
        try { row = JSON.parse(lines[i]); } catch { continue; }
        const m = row.type === 'assistant' ? (row.message?.model ?? row.model) : undefined;
        if (typeof m === 'string' && m) return m;
      }
    } catch { return null; }
    return null;
  }
  return null;
}

function fileSha(o: Pick<Opened, 'dir'>, slot: string): string | null {
  const p = join(o.dir, `${slot}.md`);
  return existsSync(p) ? sha256Hex(readFileSync(p, 'utf-8')) : null;
}

export async function stampSlot(o: Opened, slot: string, opts: { person: boolean; model?: string; sessionId: string; home: string; now?: Date }): Promise<ProvenanceEntry> {
  if (!o.modeFiles.includes(slot)) throw new StampError(`${slot} is not a slot of mode ${o.packet.mode} (${o.modeFiles.join(', ')})`);
  const sha = slot === o.set.set.bead
    ? (await readBead(o.project, o.packet.bead.ref, opts.sessionId)).bead?.contentSha256 ?? null
    : fileSha(o, slot);
  if (!sha) throw new StampError(`${slot}: nothing to stamp (its file or the bead is missing)`);
  const person = opts.person || !opts.sessionId;
  const fromTranscript = person ? null : transcriptModel(opts.home, opts.sessionId);
  const entry: ProvenanceEntry = {
    producer: person ? 'person' : 'session',
    runner: '',
    model: fromTranscript ?? opts.model ?? 'unknown',
    model_source: fromTranscript ? 'transcript' : opts.model ? 'self-reported' : 'none',
    session_id: person ? '' : opts.sessionId,
    at: (opts.now ?? new Date()).toISOString(),
    sha256: sha,
  };
  o.packet.provenance[slot] = entry;
  writePacket(o.dir, o.packet);
  return entry;
}

/** `info: P4 <file>: edited since stamped` for every slot whose content no longer matches its stamp (spec 5.3, 9.1). */
export function stampDrift(o: Pick<Opened, 'dir' | 'modeFiles' | 'packet' | 'set'>, beadSha: string | null): string[] {
  const lines: string[] = [];
  for (const slot of o.modeFiles) {
    const e = o.packet.provenance[slot] as Partial<ProvenanceEntry> | undefined;
    if (!e?.sha256) continue;
    const isBead = slot === o.set.set.bead;
    const now = isBead ? beadSha : fileSha(o, slot);
    if (now && now !== e.sha256) lines.push(`info: P4 ${isBead ? `bead ${o.packet.bead.ref}` : `${slot}.md`}: edited since stamped`);
  }
  return lines;
}
```

`src/pr/cli.ts` (CLI lock): add `import { stampSlot, StampError } from './stamp.js';` and `import { homedir } from 'os';`; inside `// <pr-commands>`:

```ts
  stamp: async (args) => {
    const { flags, positional } = parseFlags(args, { producer: 'string', model: 'string', packet: 'string' });
    const slot = positional[0];
    if (!slot) throw new UsageError('usage: kg pr stamp <SLOT> [--producer person] [--model M]');
    if (flags.producer !== undefined && flags.producer !== 'person') throw new UsageError('--producer takes only "person" (a runner records itself)');
    const o = await open(flags); if (typeof o === 'number') return o;
    try {
      const e = await stampSlot(o, slot, { person: flags.producer === 'person', model: typeof flags.model === 'string' ? flags.model : undefined, sessionId: process.env.CLAUDE_CODE_SESSION_ID ?? '', home: homedir() });
      out(`stamped ${slot}: producer ${e.producer}, model ${e.model} (${e.model_source})`);
      return EXIT.OK;
    } catch (e2) { if (e2 instanceof StampError) throw new UsageError(e2.message); throw e2; }
  },
```

- [ ] **Step 4: Run the tests and see them pass**

Run: `npx tsx scripts/pr-stamp-test.ts` — expected: all ✅, exit 0.
Run: `npx tsc --noEmit -p .` and `npx tsx scripts/pr-no-literal-test.ts` — expected: clean / exit 0.

- [ ] **Step 5: Mark done** — `mkdir -p /tmp/kg-sub3 && touch /tmp/kg-sub3/B3.done`

**Done when:** `pr-stamp-test.ts` exits 0, `tsc` clean, no-literal green.

---

### Task B4: `src/pr/gate.ts` and `kg pr gate`: S0, lint `--complete`, S1, slot numbers, the packet hash

Spec 9.4 ("The check": S0; template check then `kg pr lint --complete` in the packet's mode; the S rules; one line per problem with its fix; exit 0 complete, 1 incomplete, 2 usage / not adopted / packet unreadable or claimed twice, 4 K1 or K2; the example lines with `slot N`), S1, 7.6 (the packet hash, used by V2 in B5 and the export in C1), 14.5 row "the check" ("no packet -> exit 1 with S0 and its fix line; unapproved bead -> B2; one file missing -> P1 with the slot number; complete -> 0; hotfix packet created on a hotfix branch against a target matching `hotfix.target_patterns` -> 0, created on another branch -> S1; ... the gate run from a subfolder of the project finds the packet"), links 11 (B5 at the gate).

`kg pr new --hotfix` on `hotfix/x` against `main` creating a full packet is already tested by sub-project 2 (`scripts/pr-packet-test.ts`).

**Files:**
- Create: `src/pr/gate.ts`
- Modify: `src/pr/packet-store.ts` (`OpenError` gains `lookup`; `openPacket` passes the lookup kind)
- Modify: `src/pr/cli.ts` (handler `gate`; CLI lock)
- Create: `scripts/pr-gate-test.ts`

**Depends on:** A6, A7. **Parallel:** lane `gate` (B4 -> B5 -> B6 -> B7). Lane `gate` owns `src/pr/gate.ts`, `src/pr/packet-store.ts` and `scripts/pr-gate-test.ts`.

- [ ] **Step 1: Write the failing test** `scripts/pr-gate-test.ts`

```ts
#!/usr/bin/env npx tsx
/**
 * The local gate (spec 9.4, tests 14.5 "the check"): S0, lint --complete with slot numbers, S1,
 * B5 at the gate; V1-V3 (task B5); rebind (task B6). Scratch repos from the fixture; no daemon.
 */
import { readFileSync, writeFileSync, unlinkSync } from 'fs';
import { join } from 'path';
import { spawnSync } from 'child_process';
import { makeGoodPacket, withRefs, TSX, CLI, type GoodPacket } from './fixtures/pr-fixture.js';
import { gitc, commitAll } from './fixtures/pr-git.js';
import { readPacket, writePacket } from '../src/pr/packet-store.js';
import { runGate } from '../src/pr/gate.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const kgIn = (g: GoodPacket, cwd: string, args: string[]) => {
  const r = spawnSync(TSX, [CLI, ...args], { cwd, env: g.env, encoding: 'utf-8' });
  return { status: r.status, out: r.stdout ?? '', err: r.stderr ?? '' };
};
const gate = (g: GoodPacket, extra: string[] = []) => kgIn(g, g.root, ['pr', 'gate', ...extra]);
const userFileOf = (g: GoodPacket) => join(g.home, '.knowledge-graph', 'knowledge.json');

console.error('\n📋 the check (task B4)');
{
  const g = await makeGoodPacket();
  try {
    let r = gate(g);
    assert(r.status === 0 && r.out.trim() === '', 'a complete packet: exit 0, nothing on stdout', r.out + r.err);
    r = kgIn(g, join(g.root, 'lib'), ['pr', 'gate']);
    assert(r.status === 0, 'run from a subfolder of the project it finds the packet', r.out + r.err);
    const j = JSON.parse(gate(g, ['--json']).out);
    assert(j.exit === 0 && Array.isArray(j.lines) && j.lines.length === 0, '--json gives exit and lines');
    assert(gate(g, ['--packet-dir', '/tmp/x']).status === 2, '--packet-dir is deferred to sub-project 6: exit 2');
    unlinkSync(join(g.dir, 'TODO.md'));
    r = gate(g);
    assert(r.status === 1 && /^P1 slot 3 TODO\.md: missing/m.test(r.out) && r.out.includes('| fix: write it with the kg-pr-flow skill, then kg pr lint'), 'one file missing: P1 with the slot number and its fix', r.out);
  } finally { g.cleanup(); }
}
{
  const g = await makeGoodPacket();
  try {
    const f = join(g.kgDir, 'sync', 'chunks', `${g.beadRef}.json`);
    const b = JSON.parse(readFileSync(f, 'utf-8')); b.issue_approval = ''; writeFileSync(f, JSON.stringify(b));
    const r = gate(g);
    assert(r.status === 1 && r.out.includes(`B2 slot 1 bead ${g.beadRef}: not approved | fix: kg pr approve ${g.beadRef}`), 'an unapproved bead: B2 on slot 1 with its fix', r.out);
  } finally { g.cleanup(); }
}
{
  const g = await makeGoodPacket();
  try {
    unlinkSync(join(g.dir, 'EVIDENCE.md'));
    const r = gate(g);
    assert(/^P1 slot 4 EVIDENCE\.md: missing.*\| fix: kg pr evidence run --row <EV id> -- <test command>, then kg pr evidence sync$/m.test(r.out), 'the evidence slot: its own fix line', r.out);
  } finally { g.cleanup(); }
}
{
  const g = await makeGoodPacket();
  try {
    gitc(g.root, 'checkout', '-q', '-b', 'feat/no-packet');
    const r = gate(g);
    assert(r.status === 1 && /^S0 packet: branch feat\/no-packet has no packet \| fix: kg pr new <slug> --bead <ref>$/m.test(r.out), 'no packet: exit 1 with S0 and its fix line', r.out + r.err);
    const p = readPacket(g.dir); p.template.roles_hash = 'sha256:' + '0'.repeat(64); writePacket(g.dir, p);
    assert(gate(g, ['--packet', g.id]).status === 4, 'K2: exit 4');
    writeFileSync(join(g.dir, 'packet.json'), '{ broken');
    assert(gate(g, ['--branch', g.branch]).status === 2, 'an unreadable packet.json: exit 2');
  } finally { g.cleanup(); }
}
{
  const g = await makeGoodPacket();
  try {
    writeFileSync(join(g.root, 'lib', 'extra.dart'), 'void extra() {}\n'); commitAll(g.root, 'no trailer');
    await g.capture(['EV-1', 'EV-3'], ['make', 'gate', 'TEST=test/export_test.dart']); await g.capture(['EV-2', 'EV-4', 'EV-5'], ['make', 'gate']); await g.resync();
    const r = gate(g);
    assert(r.status === 1 && /^B5 commit [0-9a-f]{7,}: no Refs: trailer names upcozm-fix0001/m.test(r.out), 'B5 at the gate (links 11)', r.out);
  } finally { g.cleanup(); }
}

console.error('\n📋 S1 (task B4)');
{
  const h = await makeGoodPacket({ mode: 'hotfix' });
  try {
    let r = gate(h);
    assert(r.status === 0, 'a hotfix packet created on hotfix/* against a target matching hotfix.target_patterns: exit 0', r.out + r.err);
    const p = readPacket(h.dir); p.origin_branch = 'feat/sneaky'; writePacket(h.dir, p);
    r = gate(h);
    assert(r.status === 1 && /^S1 packet: mode is hotfix, but it was created on feat\/sneaky, which matches no hotfix\.branch_patterns/m.test(r.out), 'created on another branch: S1', r.out);
    const q = readPacket(h.dir); q.origin_branch = h.branch; q.origin_target = 'main'; writePacket(h.dir, q);
    r = gate(h);
    assert(r.status === 1 && /^S1 packet: mode is hotfix, but its target at creation origin\/main matches no hotfix\.target_patterns/m.test(r.out), 'created against a target that is not a hotfix target: S1', r.out);
    const back = readPacket(h.dir); back.origin_target = 'env/prod'; writePacket(h.dir, back);
    const ri = await runGate({ root: h.root, sessionId: '', userFile: userFileOf(h), env: {} });
    assert(ri.exitCode === 0 && ri.violations.length === 0, 'runGate in-process: the same result as the command');
  } finally { h.cleanup(); }
}
// PART-V
// PART-REBIND

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx tsx scripts/pr-gate-test.ts`
Expected: `Cannot find module '../src/pr/gate.js'`.

- [ ] **Step 3: Implement**

`src/pr/packet-store.ts`: replace the `OpenError` class with

```ts
/** A command cannot go on: print `lines`, exit with `exitCode` (2 usage/config, 4 template). `lookup` = why no packet was found. */
export class OpenError extends Error {
  constructor(message: string, public exitCode: number, public lines: string[], public lookup?: PacketLookupError['kind']) { super(message); }
}
```

and in `openPacket` change the packet-lookup catch to

```ts
  catch (e) { if (e instanceof PacketLookupError) throw new OpenError(e.message, 2, [`packet: ${e.message}`], e.kind); throw e; }
```

`src/pr/gate.ts`:

```ts
/**
 * The local completeness gate (spec 9.4): `kg pr gate`. S0 (the branch has a packet), lint
 * --complete in the packet's mode, S1 (hotfix mode tied to where it started), V1-V3 when the team
 * requires Validation (task B5), and the hook's decision (task B7). No model, no host, no daemon.
 */
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { diffHash, sha256Hex, type DiffHash } from './diff-hash.js';
import { formatViolation, runLint, fullTemplateCheck, type Violation } from './lint.js';
import { openPacket, OpenError, type Opened } from './packet-store.js';
import { getSetting } from './settings.js';
import { globMatch } from './modules.js';
import { fileDeclaring } from './templates.js';
import { BYPASS_PREFIX } from './evidence.js';

export interface GateOptions { root: string; packetId?: string; branch?: string; sessionId?: string; userFile?: string; env?: NodeJS.ProcessEnv }

export interface GateRun {
  exitCode: number;
  violations: Violation[];
  /** One line per problem, with `slot N` for the slot rules, ending with the fix. */
  lines: string[];
  info: string[];
  opened: Opened | null;
  diff: DiffHash | null;
}

/** Spec 7.6: one line per name of the mode; the change and commit lines and the bypass lines are left out. */
export function packetHash(o: Pick<Opened, 'set' | 'modeFiles' | 'dir' | 'packet'>, beadSha: string | null): string {
  const drop: string[] = [];
  for (const r of Object.values(o.set.roles)) for (const s of r.sections ?? []) for (const p of s.parts ?? []) {
    if ((p.role === 'change_ref' || p.role === 'commit_ref') && p.line_prefix) drop.push(p.line_prefix);
  }
  const lines: string[] = [];
  for (const name of o.modeFiles) {
    if (name === o.set.set.bead) { if (o.packet.mode === 'full') lines.push(`${name} ${beadSha ?? 'missing'}`); continue; }
    const path = join(o.dir, `${name}.md`);
    if (!existsSync(path)) { lines.push(`${name} missing`); continue; }
    const kept = readFileSync(path, 'utf-8').replace(/\r\n/g, '\n').split('\n')
      .filter(l => !drop.some(d => l.startsWith(d)) && !l.startsWith(BYPASS_PREFIX));
    while (kept.length && !kept[kept.length - 1].trim()) kept.pop();
    lines.push(`${name} ${sha256Hex(kept.join('\n'))}`);
  }
  return `sha256:${sha256Hex(lines.join('\n'))}`;
}

/** S1 (spec 9.4): hotfix mode only where the hotfix started, or on content captured there. */
export function ruleS1(o: Opened, diff: DiffHash | null): Violation[] {
  const p = o.packet;
  if (p.mode !== 'hotfix') return [];
  const remote = String(getSetting(o.settings, 'pr.remote'));
  const bp = (getSetting(o.settings, 'pr.hotfix.branch_patterns') as string[] | undefined) ?? [];
  const tp = (getSetting(o.settings, 'pr.hotfix.target_patterns') as string[] | undefined) ?? [];
  const toFull = `kg pr rebind --branch ${p.branch} --full`;
  if (!bp.some(gl => globMatch(gl, p.origin_branch))) return [{ rule: 'S1', file: 'packet', reason: `mode is hotfix, but it was created on ${p.origin_branch}, which matches no hotfix.branch_patterns`, fix: toFull }];
  const t = `${remote}/${p.origin_target}`;
  if (!tp.some(gl => globMatch(gl, t))) return [{ rule: 'S1', file: 'packet', reason: `mode is hotfix, but its target at creation ${t} matches no hotfix.target_patterns`, fix: toFull }];
  if (p.branch === p.origin_branch) return [];
  const fix = `${toFull}, or --bypass "<reason>"`;
  if (!diff) return [{ rule: 'S1', file: 'packet', reason: `mode is hotfix on ${p.branch}, and its diff hash cannot be computed`, fix }];
  if (p.origin_diff_hashes.includes(diff.hash)) return [];
  if (p.gate_bypass.some(b => b.kind === 'rebind' && b.diff_hash === diff.hash)) return [];
  return [{ rule: 'S1', file: 'packet', reason: `mode is hotfix on ${p.branch}, whose diff ${diff.short} was never captured on ${p.origin_branch}`, fix }];
}

/** The gate's form of a violation: `slot N` for P1 and the bead rules; the evidence slot's own P1 fix. */
export function gateLine(v: Violation, o: Opened): string {
  const ev = fileDeclaring(o.set, 'evidence_table');
  let x = v;
  if (v.rule === 'P1' && ev && v.file === `${ev}.md`) x = { ...v, fix: 'kg pr evidence run --row <EV id> -- <test command>, then kg pr evidence sync' };
  let n = 0;
  if (v.rule === 'P1') n = o.modeFiles.findIndex(f => `${f}.md` === v.file) + 1;
  else if (/^B[1-4]$/.test(v.rule) && o.packet.mode === 'full') n = o.modeFiles.indexOf(o.set.set.bead) + 1;
  const line = formatViolation(x);
  return n > 0 ? line.replace(`${v.rule} `, `${v.rule} slot ${n} `) : line;
}

export async function runGate(go: GateOptions): Promise<GateRun> {
  let o: Opened;
  try {
    o = await openPacket({ root: go.root, packetId: go.packetId, branch: go.branch, sessionId: go.sessionId, userFile: go.userFile, env: go.env, check: fullTemplateCheck });
  } catch (e) {
    if (e instanceof OpenError && e.lookup === 'none') {
      const [reason, fix] = e.message.split(' | fix: ');
      const v: Violation = { rule: 'S0', file: 'packet', reason, fix: fix ?? 'kg pr new <slug> --bead <ref>' };
      return { exitCode: 1, violations: [v], lines: [formatViolation(v)], info: [], opened: null, diff: null };
    }
    if (e instanceof OpenError) return { exitCode: e.exitCode, violations: [], lines: e.lines, info: [], opened: null, diff: null };
    throw e;
  }
  const lint = await runLint({ root: go.root, packetId: o.packet.id, complete: true, sessionId: go.sessionId, userFile: go.userFile, env: go.env });
  if (lint.exitCode === 2 || lint.exitCode === 4) return { exitCode: lint.exitCode, violations: lint.violations, lines: lint.lines, info: lint.info, opened: o, diff: null };
  let diff: DiffHash | null = null;
  try { diff = diffHash(o.project.projectDir, String(getSetting(o.settings, 'pr.remote')), o.packet.target); } catch { /* lint reported X0 */ }
  const v: Violation[] = [...lint.violations, ...ruleS1(o, diff)];
  // <gate-rules> task B5 adds V1-V3 here </gate-rules>
  return { exitCode: v.length ? 1 : 0, violations: v, lines: v.map(x => gateLine(x, o)), info: lint.info, opened: o, diff };
}
```

`src/pr/cli.ts` (CLI lock): add `import { runGate } from './gate.js';` and inside `// <pr-commands>`:

```ts
  gate: async (args) => {
    const { flags } = parseFlags(args, { packet: 'string', branch: 'string', hook: 'bool', json: 'bool', 'packet-dir': 'string', base: 'string', head: 'string' });
    if (flags['packet-dir'] !== undefined) throw new UsageError('--packet-dir is deferred to sub-project 6 (spec 16.2)');
    // <gate-hook> task B7 handles --hook here </gate-hook>
    const r = await runGate({ root: startDir(), packetId: typeof flags.packet === 'string' ? flags.packet : undefined, branch: typeof flags.branch === 'string' ? flags.branch : undefined });
    if (flags.json) out(JSON.stringify({ exit: r.exitCode, violations: r.violations, info: r.info, lines: r.lines }, null, 2));
    else { for (const l of r.lines) out(l); for (const l of r.info) err(l); }
    return r.exitCode;
  },
```

- [ ] **Step 4: Run the tests and see them pass**

Run: `npx tsx scripts/pr-gate-test.ts` — expected: every case ✅, exit 0.
Run: `npx tsx scripts/pr-lint-test.ts && npx tsx scripts/pr-cli-test.ts` — expected: exit 0.
Run: `npx tsc --noEmit -p .` and `npx tsx scripts/pr-no-literal-test.ts` — expected: clean / exit 0.

- [ ] **Step 5: Mark done** — `mkdir -p /tmp/kg-sub3 && touch /tmp/kg-sub3/B4.done`

**Done when:** `pr-gate-test.ts`, `pr-lint-test.ts`, `pr-cli-test.ts` exit 0; `tsc` clean.

---

### Task B5: V1-V3 (only when the team requires Validation)

Spec 9.4 ("Requiring Validation (D15)": V1 `VALIDATION.md` and `verdict.json` exist; V2 the verdict's diff hash, packet hash and mode are the current ones; V3 its status is in `gate.accepted_status`; "opening the change does not make the verdict stale, because the packet hash leaves out the change and commit lines and the bypass lines"), 7.6, 7.7, 14.5 ("with `gate.require_validation`: no verdict -> V1, a commit after the verdict -> V2 with both hash pairs, status needs_review -> V3, and opening the change (`export --url`) does not make it stale").

The validation file's name is the set's `validation_file`, never a literal (PR5). `kg pr validate` arrives in sub-project 4; the test writes `verdict.json` itself.

**Files:**
- Modify: `src/pr/gate.ts` (new `rulesV`; `runGate` calls it at the `<gate-rules>` marker; import `readBead`)
- Modify: `scripts/pr-gate-test.ts` (replace `// PART-V`)

**Depends on:** B4. **Parallel:** lane `gate`.

- [ ] **Step 1: Write the failing test.** Extend the imports of `scripts/pr-gate-test.ts`: `openPacket` from the packet-store import, `packetHash` from the gate import, and

```ts
import { diffHash } from '../src/pr/diff-hash.js';
import { readBead } from '../src/pr/bead.js';
```

then replace `// PART-V` with:

```ts
console.error('\n📋 V1-V3 (task B5)');
{
  const g = await makeGoodPacket({ shared: { gate: { require_validation: true, accepted_status: ['pass'], require_bead_ref: true } } });
  try {
    const vName = `${g.set().set.validation_file}.md`;
    const current = async () => {
      const o = await openPacket({ root: g.root, sessionId: '', userFile: userFileOf(g), env: {} });
      const bead = (await readBead(o.project, o.packet.bead.ref, '')).bead!;
      return { diff: diffHash(g.root, 'origin', o.packet.target).hash, packet: packetHash(o, bead.contentSha256) };
    };
    const writeVerdict = (v: Record<string, unknown>) => {
      writeFileSync(join(g.dir, vName), '# Validation\nanswer\n');
      writeFileSync(join(g.dir, 'verdict.json'), JSON.stringify({ schema: 'kg-pr-verdict/1', mode: 'full', status: 'pass', model_status: 'pass', ...v }, null, 2));
    };
    let r = gate(g);
    assert(r.status === 1 && /^V1 packet: no local validation \| fix: kg pr validate$/m.test(r.out), 'no verdict: V1', r.out);
    const now = await current();
    writeVerdict({ diff_hash: now.diff, packet_hash: now.packet });
    r = gate(g);
    assert(r.status === 0, 'a current verdict with status pass: exit 0', r.out);
    const p = readPacket(g.dir); p.change.url = 'https://gitlab.example/g/p/-/merge_requests/7'; writePacket(g.dir, p);
    await g.resync();
    r = gate(g);
    assert(r.status === 0, 'opening the change (an address in the change line) does not make the verdict stale', r.out);
    writeVerdict({ diff_hash: now.diff, packet_hash: now.packet, status: 'needs_review' });
    r = gate(g);
    assert(r.status === 1 && r.out.includes(`V3 verdict.json: status is needs_review, accepted: pass | fix: answer the findings in ${vName}, then kg pr validate`), 'status needs_review: V3', r.out);
    writeVerdict({ diff_hash: now.diff, packet_hash: now.packet });
    writeFileSync(join(g.root, 'lib', 'extra.dart'), 'void extra() {}\n'); commitAll(g.root, withRefs('later', g.beadRef));
    await g.capture(['EV-1', 'EV-3'], ['make', 'gate', 'TEST=test/export_test.dart']); await g.capture(['EV-2', 'EV-4', 'EV-5'], ['make', 'gate']); await g.resync();
    const later = await current();
    r = gate(g);
    const short = (h: string) => h.replace(/^sha256:/, '').slice(0, 12);
    assert(r.status === 1 && r.out.includes(`V2 verdict.json: made for diff ${short(now.diff)} / packet ${short(now.packet)}, the change is now ${short(later.diff)} / ${short(later.packet)} | fix: kg pr validate`), 'a commit after the verdict: V2 with both hash pairs', r.out);
  } finally { g.cleanup(); }
}
{
  const g = await makeGoodPacket();
  try { assert(gate(g).status === 0, 'require_validation off (default): no V rule runs without a verdict'); } finally { g.cleanup(); }
}
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx tsx scripts/pr-gate-test.ts`
Expected: `❌ no verdict: V1` (no V rule yet); the earlier cases ✅.

- [ ] **Step 3: Implement** in `src/pr/gate.ts` (add `import { readBead } from './bead.js';`)

```ts
const short = (h: string | undefined): string => (h ?? '').replace(/^sha256:/, '').slice(0, 12) || 'none';

/** V1-V3 (spec 9.4), only when gate.require_validation is on (a local file may turn it on, never off). */
export function rulesV(o: Opened, diff: DiffHash | null, beadSha: string | null): Violation[] {
  if (getSetting(o.settings, 'pr.gate.require_validation') !== true) return [];
  const vName = `${o.set.set.validation_file}.md`;
  const verdictPath = join(o.dir, 'verdict.json');
  if (!existsSync(join(o.dir, vName)) || !existsSync(verdictPath)) return [{ rule: 'V1', file: 'packet', reason: 'no local validation', fix: 'kg pr validate' }];
  let verdict: { diff_hash?: string; packet_hash?: string; mode?: string; status?: string };
  try { verdict = JSON.parse(readFileSync(verdictPath, 'utf-8')); }
  catch (e) { return [{ rule: 'V1', file: 'verdict.json', reason: `does not parse: ${(e as Error).message}`, fix: 'kg pr validate' }]; }
  const ph = packetHash(o, beadSha);
  const dh = diff?.hash ?? '';
  if (verdict.diff_hash !== dh || verdict.packet_hash !== ph || verdict.mode !== o.packet.mode) {
    const mode = verdict.mode !== o.packet.mode ? ` in mode ${verdict.mode}` : '';
    return [{ rule: 'V2', file: 'verdict.json', reason: `made for diff ${short(verdict.diff_hash)} / packet ${short(verdict.packet_hash)}${mode}, the change is now ${short(dh)} / ${short(ph)}`, fix: 'kg pr validate' }];
  }
  const accepted = (getSetting(o.settings, 'pr.gate.accepted_status') as string[] | undefined) ?? ['pass'];
  if (!accepted.includes(String(verdict.status))) return [{ rule: 'V3', file: 'verdict.json', reason: `status is ${verdict.status}, accepted: ${accepted.join(', ')}`, fix: `answer the findings in ${vName}, then kg pr validate` }];
  return [];
}
```

In `runGate`, replace the marker line `// <gate-rules> task B5 adds V1-V3 here </gate-rules>` with:

```ts
  const beadSha = o.packet.mode === 'full' ? (await readBead(o.project, o.packet.bead.ref, go.sessionId)).bead?.contentSha256 ?? null : null;
  v.push(...rulesV(o, diff, beadSha));
```

- [ ] **Step 4: Run the tests and see them pass**

Run: `npx tsx scripts/pr-gate-test.ts` — expected: exit 0.
Run: `npx tsc --noEmit -p .` and `npx tsx scripts/pr-no-literal-test.ts` — expected: clean / exit 0.

- [ ] **Step 5: Mark done** — `mkdir -p /tmp/kg-sub3 && touch /tmp/kg-sub3/B5.done`

**Done when:** `pr-gate-test.ts` exits 0 with the V cases; `tsc` clean.

---

### Task B6: `kg pr rebind --branch B [--target T] [--packet ID] [--full | --bypass REASON]`

Spec 4.1 (command row), 7.1 (`rebind` changes only `branch` and `target` and appends `{at, from, to, target, diff_hash, matched}` to `rebinds`; a `gate_bypass` entry of kind `rebind`), 9.4 (Hotfix), 12.2 step 5, 13 (refused, unless `--full` or `--bypass`, exit 1; a branch that has a packet: refused), 14.5 ("a hotfix packet rebound to a squash-merge branch with a clean merge -> 0 with no new run; `rebind` after a conflicting merge is refused, with `--bypass` it keeps hotfix mode and records the bypass, with `--full` the packet needs an approved bead; `rebind` of a throwaway hotfix packet onto a feature branch is refused; a commit added after the rebind -> S1; `rebind` to a branch that has a packet is refused").

After a rebind the evidence file's change line still names the old branch; `kg pr evidence sync` rewrites it (no new run), and the command prints that step. `--full` writes skeletons for the full mode's missing files and moves the packet's `template` to the full mode's files.

**Files:**
- Modify: `src/pr/packet-store.ts` (type `Rebind`; `PacketJson.rebinds: Rebind[]`; `RebindRefused`; `rebindPacket`)
- Modify: `src/pr/cli.ts` (handler `rebind`; CLI lock)
- Modify: `scripts/pr-gate-test.ts` (replace `// PART-REBIND`)

**Depends on:** B5. **Parallel:** lane `gate`.

- [ ] **Step 1: Write the failing test.** Replace `// PART-REBIND` in `scripts/pr-gate-test.ts` with:

```ts
console.error('\n📋 rebind (task B6)');
const HOT = 'upcozm-hot0001';
/** main moves on in another file; fix/login = main + a squash merge of hotfix/login (optionally "resolved by hand"). */
function squashOntoMain(h: GoodPacket, resolvedByHand = false): void {
  gitc(h.root, 'checkout', '-q', 'main');
  writeFileSync(join(h.root, 'README.md'), 'scratch\nmain moved on\n'); commitAll(h.root, 'main moves'); gitc(h.root, 'push', '-q', 'origin', 'main');
  gitc(h.root, 'checkout', '-q', '-b', 'fix/login');
  gitc(h.root, 'merge', '-q', '--squash', 'hotfix/login');
  if (resolvedByHand) writeFileSync(join(h.root, 'lib', 'export.dart'), 'void exportInvoices() { /* max 500, resolved by hand */ }\n');
  commitAll(h.root, withRefs('fix: login', HOT));
}
{
  const h = await makeGoodPacket({ mode: 'hotfix' });
  try {
    squashOntoMain(h);
    const runsBefore = readPacket(h.dir).origin_diff_hashes.length;
    let r = kgIn(h, h.root, ['pr', 'rebind', '--branch', 'fix/login', '--target', 'main']);
    const p = readPacket(h.dir);
    assert(r.status === 0 && p.mode === 'hotfix' && p.branch === 'fix/login' && p.target === 'main' && p.origin_branch === 'hotfix/login' && p.origin_target === 'env/prod', 'a clean squash merge: hotfix mode kept; only branch and target change', r.out + r.err);
    assert(p.rebinds.length === 1 && p.rebinds[0].from === 'hotfix/login' && p.rebinds[0].to === 'fix/login' && p.rebinds[0].matched === true, 'rebinds records from, to and matched');
    assert(r.out.includes('next: kg pr evidence sync'), 'it names the next step');
    kgIn(h, h.root, ['pr', 'evidence', 'sync']);
    r = gate(h);
    assert(r.status === 0 && readPacket(h.dir).origin_diff_hashes.length === runsBefore, 'the gate passes on the new branch with no new run', r.out + r.err);
    writeFileSync(join(h.root, 'lib', 'more.dart'), 'void more() {}\n'); commitAll(h.root, withRefs('more', HOT));
    r = gate(h);
    assert(r.status === 1 && /^S1 packet: mode is hotfix on fix\/login, whose diff [0-9a-f]{12} was never captured on hotfix\/login/m.test(r.out), 'a commit added after the rebind: S1', r.out);
  } finally { h.cleanup(); }
}
{
  const h = await makeGoodPacket({ mode: 'hotfix' });
  try {
    squashOntoMain(h, true);
    let r = kgIn(h, h.root, ['pr', 'rebind', '--branch', 'fix/login', '--target', 'main']);
    assert(r.status === 1 && /S1 packet: mode is hotfix, and the diff [0-9a-f]{12} of fix\/login was never captured on hotfix\/login \| fix: kg pr rebind --branch fix\/login --full, or --bypass "<reason>"/.test(r.out), 'after a merge resolved by hand: refused, exit 1', r.out + r.err);
    assert(readPacket(h.dir).branch === 'hotfix/login', 'a refused rebind changes nothing');
    r = kgIn(h, h.root, ['pr', 'rebind', '--branch', 'fix/login', '--target', 'main', '--bypass', 'squash merge conflicted']);
    const p = readPacket(h.dir);
    const b = p.gate_bypass.at(-1);
    assert(r.status === 0 && p.mode === 'hotfix' && b?.kind === 'rebind' && b.reason === 'squash merge conflicted' && b.diff_hash.startsWith('sha256:'), '--bypass keeps hotfix mode and records a bypass of kind rebind', r.out + r.err);
    assert(p.rebinds.at(-1)?.matched === false, 'the rebind is recorded as not matched');
    kgIn(h, h.root, ['pr', 'evidence', 'sync']);
    r = gate(h);
    assert(!/^S1 /m.test(r.out), 'S1 accepts the content of a recorded rebind bypass', r.out);
  } finally { h.cleanup(); }
}
{
  const h = await makeGoodPacket({ mode: 'hotfix' });
  try {
    squashOntoMain(h, true);
    const r = kgIn(h, h.root, ['pr', 'rebind', '--branch', 'fix/login', '--target', 'main', '--full']);
    const p = readPacket(h.dir);
    assert(r.status === 0 && p.mode === 'full' && p.template.files.length === 4 && p.template.files.includes('OUTPUT'), '--full switches to full mode and its files', r.out + r.err);
    const gr = gate(h);
    assert(gr.status === 1 && gr.out.includes(`B2 slot 1 bead ${HOT}: not approved`), 'with --full the packet needs an approved bead', gr.out);
    assert(kgIn(h, h.root, ['pr', 'rebind', '--branch', 'x', '--full', '--bypass', 'r']).status === 2, '--full and --bypass together: usage error');
  } finally { h.cleanup(); }
}
{
  const h = await makeGoodPacket({ mode: 'hotfix' });
  try {
    gitc(h.root, 'checkout', '-q', '-b', 'feat/big', 'main');
    writeFileSync(join(h.root, 'lib', 'feature.dart'), 'void feature() {}\n'); commitAll(h.root, withRefs('a whole feature', HOT));
    const r = kgIn(h, h.root, ['pr', 'rebind', '--branch', 'feat/big', '--target', 'main']);
    assert(r.status === 1 && readPacket(h.dir).branch === 'hotfix/login', 'a throwaway hotfix packet onto a feature branch: refused', r.out + r.err);
  } finally { h.cleanup(); }
}
{
  const g = await makeGoodPacket();
  try {
    const { mkdirSync } = await import('fs');
    const other = { ...readPacket(g.dir), id: 'other', branch: 'feat/other' };
    mkdirSync(join(g.kgDir, 'state', 'pr', 'other'), { recursive: true });
    writePacket(join(g.kgDir, 'state', 'pr', 'other'), other);
    gitc(g.root, 'branch', 'feat/other');
    const r = kgIn(g, g.root, ['pr', 'rebind', '--branch', 'feat/other', '--packet', g.id]);
    assert(r.status === 2 && /already has packet other/.test(r.err + r.out), 'rebind to a branch that has a packet: refused', r.out + r.err);
  } finally { g.cleanup(); }
}
```

The fixture's hotfix branch was cut from `env/prod` (= `main` when the fixture was made) with one commit changing `lib/export.dart`; its squash merge onto a `main` that moved on in another file has the same diff hash (spec 12.2, measured in section 18). The "resolved by hand" variant changes the fixed line, which is what a hand-resolved conflict does to the content.

- [ ] **Step 2: Run it and see it fail**

Run: `npx tsx scripts/pr-gate-test.ts`
Expected: `❌ a clean squash merge: ...` with `unknown or not yet available subcommand "rebind"`.

- [ ] **Step 3: Implement**

`src/pr/packet-store.ts`: change the `diff-hash.js` import to `import { git, diffHash, shortHash } from './diff-hash.js';`, add

```ts
export interface Rebind { at: string; from: string; to: string; target: string; diff_hash: string; matched: boolean }
```

change `rebinds: unknown[];` in `PacketJson` to `rebinds: Rebind[];`, and add after `createPacket`:

```ts
/** A hotfix packet that may not keep its mode on the new branch (spec 4.1, S1): exit 1. */
export class RebindRefused extends Error {}

export interface RebindInput {
  root: string; kgDir: string; dir: string; packet: PacketJson; set: TemplateSet; modes: Record<string, string[]>;
  branch: string; target?: string; remote: string; full: boolean; bypass?: string; command: string;
}

/** Spec 4.1, 7.1: move a packet to another branch; only branch, target, mode (with --full), rebinds and gate_bypass change. */
export function rebindPacket(i: RebindInput): { packet: PacketJson; matched: boolean; created: string[] } {
  const claim = listPackets(i.kgDir).find(e => e.packet?.branch === i.branch && e.id !== i.packet.id);
  if (claim) throw new PacketLookupError(`branch ${i.branch} already has packet ${claim.id}`, 'ambiguous');
  const p = i.packet;
  const target = i.target ?? p.target;
  const hash = diffHash(i.root, i.remote, target, { head: i.branch }).hash;
  const matched = p.origin_diff_hashes.includes(hash);
  const now = new Date().toISOString();
  const created: string[] = [];
  if (p.mode === 'hotfix' && !matched) {
    if (i.full) {
      const files = i.modes.full ?? [];
      p.mode = 'full';
      p.template = { name: i.set.set.name, version: i.set.set.version, files, roles_hash: rolesHash(i.set, files) };
      for (const name of files) {
        if (name === i.set.set.bead || existsSync(join(i.dir, `${name}.md`))) continue;
        writeFileSync(join(i.dir, `${name}.md`), renderSkeleton(i.set.roles[name], p.title));
        created.push(`${name}.md`);
      }
    } else if (i.bypass) {
      p.gate_bypass.push({ at: now, kind: 'rebind', reason: i.bypass, command: i.command, diff_hash: hash });
    } else {
      throw new RebindRefused(`S1 packet: mode is hotfix, and the diff ${shortHash(hash)} of ${i.branch} was never captured on ${p.origin_branch} | fix: kg pr rebind --branch ${i.branch} --full, or --bypass "<reason>"`);
    }
  }
  p.rebinds.push({ at: now, from: p.branch, to: i.branch, target, diff_hash: hash, matched });
  p.branch = i.branch;
  p.target = target;
  writePacket(i.dir, p);
  return { packet: p, matched, created };
}
```

`src/pr/cli.ts` (CLI lock): add `rebindPacket, RebindRefused` to the `./packet-store.js` import, and inside `// <pr-commands>`:

```ts
  rebind: async (args) => {
    const { flags } = parseFlags(args, { branch: 'string', target: 'string', packet: 'string', full: 'bool', bypass: 'string' });
    if (typeof flags.branch !== 'string') throw new UsageError('usage: kg pr rebind --branch B [--target T] [--packet ID] [--full | --bypass REASON]');
    if (flags.full && flags.bypass !== undefined) throw new UsageError('--full and --bypass exclude each other');
    if (flags.bypass !== undefined && !String(flags.bypass).trim()) throw new UsageError('--bypass needs a reason');
    const o = await open(flags); if (typeof o === 'number') return o;
    try {
      const r = rebindPacket({
        root: o.project.projectDir, kgDir: o.project.kgDir, dir: o.dir, packet: o.packet, set: o.set, modes: o.modes,
        branch: flags.branch, target: typeof flags.target === 'string' ? flags.target : undefined, remote: String(getSetting(o.settings, 'pr.remote')),
        full: !!flags.full, bypass: typeof flags.bypass === 'string' ? flags.bypass : undefined, command: ['kg', 'pr', 'rebind', ...args].join(' '),
      });
      out(`packet ${r.packet.id} -> ${r.packet.branch} (target ${r.packet.target}), mode ${r.packet.mode}${r.matched ? ', diff matches a run captured on the origin branch' : ''}`);
      for (const f of r.created) out(`  wrote skeleton ${f}`);
      out('next: kg pr evidence sync (the change line names the new branch), then kg pr gate');
      return EXIT.OK;
    } catch (e) {
      if (e instanceof RebindRefused) { out(e.message); return EXIT.NEGATIVE; }
      if (e instanceof PacketLookupError) throw new UsageError(e.message);
      throw e;
    }
  },
```

- [ ] **Step 4: Run the tests and see them pass**

Run: `npx tsx scripts/pr-gate-test.ts` — expected: exit 0 with the rebind cases.
Run: `npx tsc --noEmit -p .`, `npx tsx scripts/pr-no-literal-test.ts`, `npx tsx scripts/pr-packet-test.ts` — expected: clean / exit 0 / exit 0.

- [ ] **Step 5: Mark done** — `mkdir -p /tmp/kg-sub3 && touch /tmp/kg-sub3/B6.done`

**Done when:** `pr-gate-test.ts` and `pr-packet-test.ts` exit 0; `tsc` clean.

---

### Task B7: The hook's decision: `kg pr gate --hook` (block / open / pass), S2, S3, the bypass

Spec 9.4 ("The hook (b)" and its outcome table; S2; S3; "Bypass": `KG_PR_GATE_SKIP="<reason>"` lets the command through and records it twice, `{at, kind: "hook", reason, command, diff_hash}` in `gate_bypass` and one `pr_gate_bypass` line in `.knowledge-graph/activity.log`), 4.2 step 3 (the hook does nothing in a project whose shared settings have no `pr` section), 13 (hook rows), 14.5 row b.

Settled here (index, "where the spec cannot be built as written" 6): with no `.knowledge-graph/` or no `pr` section the hook is silent (4.2), not "open with one stderr line" (9.4's table): the one installer serves every project, and that line would print on every push of every project that never adopted the flow. Every other "open" case prints its one line.

**Files:**
- Modify: `src/pr/gate.ts` (new `hookDecision`, `repoPath`, helpers)
- Modify: `src/pr/cli.ts` (the `--hook` branch at the `<gate-hook>` marker; CLI lock)
- Modify: `scripts/pr-hook-test.ts` (replace `// PART-C`)

**Depends on:** B6 (lane order), B1, B2. **Parallel:** lane `gate`.

- [ ] **Step 1: Write the failing test.** Add to the imports of `scripts/pr-hook-test.ts`:

```ts
import { cpSync } from 'fs';
import { makeGoodPacket, withRefs, TSX, CLI, type GoodPacket } from './fixtures/pr-fixture.js';
import { gitc, commitAll } from './fixtures/pr-git.js';
import { readPacket, writePacket } from '../src/pr/packet-store.js';
import { hookDecision } from '../src/pr/gate.js';
import { diffHash } from '../src/pr/diff-hash.js';
import { shippedTemplatesDir } from '../src/pr/templates.js';
```

and replace `// PART-C` with:

```ts
async function partC(): Promise<void> {
  console.error('\n📋 Part C: the decision on real packets (task B7)');
  const decide = (g: GoodPacket, command: string, cwd = g.root) =>
    hookDecision({ command, cwd, sessionId: '' }, { userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {} });
  const reprove = async (g: GoodPacket) => { await g.capture(['EV-1', 'EV-3'], ['make', 'gate', 'TEST=test/export_test.dart']); await g.capture(['EV-2', 'EV-4', 'EV-5'], ['make', 'gate']); await g.resync(); };
  const short = (h: string) => h.replace(/^sha256:/, '').slice(0, 12);

  const g = await makeGoodPacket();
  try {
    gitc(g.root, 'push', '-q', '-u', 'origin', g.branch);
    let r = await decide(g, 'gh pr create --title x');
    assert(r.code === 0 && r.lines.length === 0, 'complete and pushed: gh pr create passes silently', r.lines.join('\n'));
    assert((await decide(g, 'glab mr create --fill')).code === 0, 'complete: glab mr create --fill passes');
    assert((await decide(g, 'git status')).code === 0 && (await decide(g, 'git commit -m "x gh pr ready y"')).lines.length === 0, 'no judged command: pass, no line');
    assert((await decide(g, 'gh pr create', join(g.root, 'lib'))).code === 0, 'a hook cwd in a subfolder is gated like the root');

    writeFileSync(join(g.root, 'lib', 'extra.dart'), 'void extra() {}\n'); commitAll(g.root, withRefs('later', g.beadRef)); await reprove(g);
    r = await decide(g, 'gh pr create');
    assert(r.code === 2 && r.lines.some(l => /^S2 branch feat\/bulk-export: HEAD [0-9a-f]{7} is not pushed; the change would show [0-9a-f]{7} \| fix: git push, then run the command again$/.test(l)), 'an unpushed HEAD at gh pr create: S2', r.lines.join('\n'));
    r = await decide(g, 'git push && gh pr create');
    assert(r.code === 0, 'git push earlier in the same line: gated normally (passes)', r.lines.join('\n'));
    gitc(g.root, 'push', '-q');

    const handed = diffHash(g.root, 'origin', 'main').hash;
    const p = readPacket(g.dir);
    p.handed_over = { at: '2026-12-09T05:00:00Z', diff_hash: handed, packet_hash: 'sha256:x', draft: false, ready: { at: '2026-12-09T05:00:00Z', diff_hash: handed, packet_hash: 'sha256:x' } };
    writePacket(g.dir, p);
    assert((await decide(g, 'git push')).code === 0, 'a push with an unchanged diff hash passes');
    gitc(g.root, 'branch', 'other', gitc(g.root, 'rev-parse', 'HEAD'));
    writeFileSync(join(g.root, 'lib', 'more.dart'), 'void more() {}\n'); commitAll(g.root, withRefs('more', g.beadRef));
    r = await decide(g, 'git push');
    const nowHash = diffHash(g.root, 'origin', 'main').hash;
    assert(r.code === 2 && r.lines.some(l => l.startsWith(`S3 push: feat/bulk-export was handed over for diff ${short(handed)}, this push makes it ${short(nowHash)} | fix: kg pr evidence run`)), 'a push that changes a change handed over as ready: S3', r.lines.join('\n'));
    assert((await decide(g, 'git push origin other:feat/bulk-export')).code === 0, 'git push origin other:feat hashes other, not HEAD');
    for (const c of ['git push --all', 'git push origin --tags', 'git push origin :feat/bulk-export']) {
      r = await decide(g, c);
      assert(r.code === 0 && r.lines.length === 1 && r.lines[0].includes('not judged'), `${c}: passes with one line`, r.lines.join('\n'));
    }
    const q = readPacket(g.dir); q.handed_over.ready.diff_hash = nowHash; writePacket(g.dir, q);
    assert((await decide(g, 'git push')).code === 0, 'after the export is redone the push passes');
    const d = readPacket(g.dir); d.handed_over = { at: '2026-12-09T06:00:00Z', diff_hash: 'sha256:old', packet_hash: '', draft: true, ready: { at: '', diff_hash: '', packet_hash: '' } }; writePacket(g.dir, d);
    assert((await decide(g, 'git push')).code === 0, 'a branch handed over only as a draft: pushes are free');

    gitc(g.root, 'remote', 'set-url', 'origin', 'https://github.com/acme/app.git');
    gitc(g.root, 'config', 'remote.origin.pushurl', g.repo.origin);
    r = await decide(g, 'gh pr create -R acme/other');
    assert(r.code === 0 && r.lines.length === 1 && r.lines[0].startsWith('kg-pr-gate: not gated: acme/other'), '--repo naming another repository: open with a note', r.lines.join('\n'));
    unlinkSync(join(g.dir, 'TODO.md'));
    assert((await decide(g, 'gh pr create -R acme/app')).code === 2, '--repo naming this repository: gated');
    r = await decide(g, 'cd ../other && gh pr create');
    assert(r.code === 0 && r.lines.length === 1 && r.lines[0].includes('outside this repository'), 'cd out of the repository: open with a note', r.lines.join('\n'));
  } finally { g.cleanup(); }

  const i = await makeGoodPacket();
  try {
    gitc(i.root, 'push', '-q', '-u', 'origin', i.branch);
    unlinkSync(join(i.dir, 'TODO.md'));
    let r = await decide(i, 'glab mr create --fill');
    assert(r.code === 2 && r.lines.some(l => /^P1 slot 3 TODO\.md: missing/.test(l)), 'glab mr create --fill with an incomplete packet: block with the fix lines', r.lines.join('\n'));
    for (const c of ['glab mr create --draft', 'glab mr create -t "Draft: x"', 'gh pr create -d', 'git push -o merge_request.create -o merge_request.draft']) assert((await decide(i, c)).code === 0, `${c}: a draft opens ungated`);
    for (const c of ['gh pr create', 'git push -o merge_request.create', 'glab api projects/:id/merge_requests -X POST -f title=x -f source_branch=feat/bulk-export', 'gh api repos/{owner}/{repo}/pulls -f title=x -f head=feat/bulk-export', 'glab mr update --ready', 'glab mr update -r', 'gh pr ready'])
      assert((await decide(i, c)).code === 2, `${c}: gated (incomplete -> block)`);
    assert((await decide(i, 'gh pr ready --undo')).code === 0, 'gh pr ready --undo: not gated');
    r = await decide(i, 'glab mr update 23 --ready');
    assert(r.code === 0 && r.lines[0] === 'kg-pr-gate: not gated: !23 is not recorded for feat/bulk-export; record it with kg pr export --draft --url <address>', 'a number while none is recorded: open with the note', r.lines.join('\n'));
    const p = readPacket(i.dir); p.change.url = 'https://gitlab.example/g/p/-/merge_requests/23'; writePacket(i.dir, p);
    assert((await decide(i, 'glab mr update 23 --ready')).code === 2, 'the number recorded for this branch: gated');
    assert((await decide(i, 'glab mr update 24 --ready')).code === 0, 'another number: open');
    r = await decide(i, 'gh pr create -H feat/none');
    assert(r.code === 2 && r.lines.some(l => l.startsWith('S0 packet: branch feat/none has no packet')), 'a named branch without a packet: S0 blocks');

    r = await decide(i, 'KG_PR_GATE_SKIP="hook misread" glab mr create --fill');
    const b = readPacket(i.dir).gate_bypass.at(-1);
    const act = readFileSync(join(i.kgDir, 'activity.log'), 'utf-8');
    assert(r.code === 0 && b?.kind === 'hook' && b.reason === 'hook misread' && b.command.includes('glab mr create --fill') && b.diff_hash.startsWith('sha256:'), 'KG_PR_GATE_SKIP lets it through and records the bypass in packet.json', r.lines.join('\n'));
    assert(act.includes('"event":"pr_gate_bypass"') && act.includes('hook misread'), 'and one pr_gate_bypass line in activity.log');

    const cli = (cmd: string) => spawnSync(TSX, [CLI, 'pr', 'gate', '--hook'], { cwd: i.root, env: i.env, encoding: 'utf-8', input: JSON.stringify({ session_id: 'H1', hook_event_name: 'PreToolUse', tool_name: 'Bash', cwd: i.root, tool_input: { command: cmd } }) });
    const c1 = cli('gh pr create');
    assert(c1.status === 2 && /P1 slot 3 TODO\.md/.test(c1.stderr), 'kg pr gate --hook: exit 2, the lines on stderr', c1.stdout + c1.stderr);
    assert(cli('git status').status === 0, 'kg pr gate --hook: no judged command, exit 0');
  } finally { i.cleanup(); }

  const k = await makeGoodPacket();
  try {
    gitc(k.root, 'push', '-q', '-u', 'origin', k.branch);
    const p = readPacket(k.dir); p.template.roles_hash = 'sha256:' + '0'.repeat(64); writePacket(k.dir, p);
    assert((await decide(k, 'gh pr create')).code === 2, 'K2 (other roles): block');
    writeFileSync(join(k.dir, 'packet.json'), '{ broken');
    assert((await decide(k, 'gh pr create')).code === 2, 'an unparsable packet.json: block');
  } finally { k.cleanup(); }
  const t = await makeGoodPacket();
  try {
    gitc(t.root, 'push', '-q', '-u', 'origin', t.branch);
    cpSync(shippedTemplatesDir(), join(t.kgDir, 'pr-templates'), { recursive: true }); // untracked: K1
    const r = await decide(t, 'gh pr create');
    assert(r.code === 0 && r.lines.length === 1 && r.lines[0].includes('K1'), "K1 (the team's set is unusable): open with a note", r.lines.join('\n'));
  } finally { t.cleanup(); }

  const n = await makeGoodPacket();
  try {
    let r = await decide(n, 'gh pr create');
    assert(r.code === 2 && r.lines.includes('S2 branch feat/bulk-export: never pushed | fix: push first (git push -u origin feat/bulk-export), then run the command again'), 'a branch never pushed at gh pr create: S2 push first', r.lines.join('\n'));
    for (const c of ['glab mr create --fill', 'glab mr create -f']) { r = await decide(n, c); assert(r.code === 0, `${c} pushes itself: gated normally`, r.lines.join('\n')); }
    assert((await decide(n, 'git push')).code === 0, 'a push of a branch never handed over passes');
    const sp = join(n.kgDir, 'settings.json'); const s = JSON.parse(readFileSync(sp, 'utf-8')); delete s.pr; writeFileSync(sp, JSON.stringify(s));
    r = await decide(n, 'gh pr create');
    assert(r.code === 0 && r.lines.length === 0, 'no pr section: silent pass (spec 4.2)');
  } finally { n.cleanup(); }
}

await partC();
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx tsx scripts/pr-hook-test.ts`
Expected: Parts A and B green; Part C fails to import `hookDecision` from `../src/pr/gate.js`.

- [ ] **Step 3: Implement** in `src/pr/gate.ts`

Extend the imports: `relative, resolve, isAbsolute` from `path` (merge with `join`); `git` from `./diff-hash.js` (merge); `loadSettings, SettingsError` from `./settings.js` (merge with `getSetting`); `currentBranch, findPacket, writePacket, PacketLookupError` from `./packet-store.js` (merge); and

```ts
import { discoverProject } from '../project.js';
import { analyzeCommand, type HookAction } from './hook-commands.js';
import { appendActivity } from '../activity-log.js';
```

Then add:

```ts
export interface HookInput { command: string; cwd: string; sessionId?: string }
export interface HookResult { code: 0 | 2; lines: string[] }
type Outcome = { kind: 'open'; line: string } | { kind: 'block'; lines: string[] };

const NOT_GATED = 'kg-pr-gate: not gated: ';

/** `owner/name` (or a GitLab group path) of a remote URL or a --repo value, lower-cased. */
export function repoPath(s: string): string {
  let t = s.trim().replace(/\.git$/, '').replace(/\/+$/, '');
  t = t.replace(/^[a-z][a-z0-9+.-]*:\/\/(?:[^@/]+@)?[^/]+\//i, '');
  t = t.replace(/^[^@\s/]+@[^:]+:/, '');
  const parts = t.split('/');
  if (parts.length > 2 && parts[0].includes('.')) parts.shift();
  return parts.join('/').toLowerCase();
}

/** True when `ref` (a number or an address) is the change recorded in `url`. */
function recorded(ref: string, url: string): boolean {
  if (!url) return false;
  if (/^\d+$/.test(ref)) return new RegExp(`/(merge_requests|pull|pulls)/${ref}/?$`).test(url);
  return ref.replace(/\/+$/, '') === url.replace(/\/+$/, '');
}

/** The branches an action is about, with the commit each push sends. */
function targetsOf(a: HookAction, current: string | null): { branch: string; src: string }[] {
  if (a.kind !== 'push') return [{ branch: a.branch ?? current ?? '', src: 'HEAD' }];
  if (a.refspecs.length === 0) return current ? [{ branch: current, src: 'HEAD' }] : [];
  return a.refspecs.map(r => ({ branch: r.dst === 'HEAD' ? current ?? '' : r.dst, src: r.src || 'HEAD' }));
}

/**
 * `kg pr gate --hook` (spec 9.4): block the author's own gap, open (with one line) what the hook
 * cannot judge, pass the rest. Silent where the flow is not adopted (spec 4.2).
 */
export async function hookDecision(input: HookInput, deps: { userFile?: string; env?: NodeJS.ProcessEnv } = {}): Promise<HookResult> {
  const a = analyzeCommand(input.command);
  if (a.actions.length === 0) return { code: 0, lines: [] };
  const project = discoverProject(input.cwd);
  if (!project) return { code: 0, lines: [] };
  const root = project.projectDir;
  let settings;
  try { settings = loadSettings({ projectRoot: root, userFile: deps.userFile, env: deps.env }); }
  catch (e) { if (e instanceof SettingsError) return { code: 0, lines: [`${NOT_GATED}${e.message}`] }; throw e; }
  if (!settings.adopted) return { code: 0, lines: [] };
  const fatal = settings.findings.filter(f => f.fatal);
  if (fatal.length) return { code: 0, lines: [`${NOT_GATED}settings refused (${fatal.map(f => f.rule).join(', ')})`] };
  if (git(root, ['rev-parse', '--show-toplevel']).status !== 0) return { code: 0, lines: [`${NOT_GATED}not a git repository`] };
  const remote = String(getSetting(settings, 'pr.remote'));
  const current = currentBranch(root);

  if (a.skipReason) {
    const at = new Date().toISOString();
    for (const act of a.actions) for (const t of targetsOf(act, current)) {
      try {
        const { dir, packet } = findPacket(project.kgDir, root, { branch: t.branch });
        let hash = '';
        try { hash = diffHash(root, remote, packet.target).hash; } catch { /* recorded without a hash */ }
        packet.gate_bypass.push({ at, kind: 'hook', reason: a.skipReason, command: input.command, diff_hash: hash });
        writePacket(dir, packet);
      } catch { /* no packet for that branch: the activity line still records it */ }
    }
    appendActivity(join(project.kgDir, 'activity.log'), { ts: at, session: input.sessionId || 'unknown', event: 'pr_gate_bypass', reason: a.skipReason, command: input.command });
    return { code: 0, lines: [`kg-pr-gate: bypassed (${a.skipReason}); recorded in the packet and in .knowledge-graph/activity.log`] };
  }

  const remoteUrl = git(root, ['remote', 'get-url', remote]).stdout.trim();
  const outcomes: Outcome[] = [];
  for (const act of a.actions) {
    const where = act.dir ? resolve(input.cwd, act.dir) : input.cwd;
    const rel = relative(root, where);
    if (rel.startsWith('..') || isAbsolute(rel)) { outcomes.push({ kind: 'open', line: `${NOT_GATED}${act.tool} runs outside this repository` }); continue; }
    if (act.repo && repoPath(act.repo) !== repoPath(remoteUrl)) { outcomes.push({ kind: 'open', line: `${NOT_GATED}${act.repo} is not this repository's ${remote}` }); continue; }

    if (act.kind === 'push') {
      if (act.unjudged) { outcomes.push({ kind: 'open', line: `kg-pr-gate: ${act.unjudged}` }); continue; }
      for (const t of targetsOf(act, current)) {
        let found;
        try { found = findPacket(project.kgDir, root, { branch: t.branch }); }
        catch (e) { if (e instanceof PacketLookupError && e.kind === 'none') continue; outcomes.push({ kind: 'block', lines: [`packet: ${(e as Error).message}`] }); continue; }
        const ready = found.packet.handed_over?.ready;
        if (!ready?.at) continue; // never handed over as ready: pushes are free (S3)
        let now = '';
        try { now = diffHash(root, remote, found.packet.target, { head: t.src }).hash; }
        catch (e) { outcomes.push({ kind: 'open', line: `${NOT_GATED}${(e as Error).message.split('\n')[0]}` }); continue; }
        if (now !== ready.diff_hash) outcomes.push({ kind: 'block', lines: [`S3 push: ${t.branch} was handed over for diff ${short(ready.diff_hash)}, this push makes it ${short(now)} | fix: kg pr evidence run ..., kg pr evidence sync, kg pr export --url <address>, then push and replace the attached files`] });
      }
      continue;
    }
    if (act.draft) continue; // a draft opens ungated
    const branch = act.branch ?? current;
    if (!branch) { outcomes.push({ kind: 'open', line: `${NOT_GATED}HEAD is detached` }); continue; }
    if (act.changeRef) {
      let url = '';
      try { url = findPacket(project.kgDir, root, { branch }).packet.change.url; } catch { /* no packet: nothing recorded */ }
      if (!recorded(act.changeRef, url)) {
        const shown = /^\d+$/.test(act.changeRef) ? `${act.tool.startsWith('glab') ? '!' : '#'}${act.changeRef}` : act.changeRef;
        outcomes.push({ kind: 'open', line: `${NOT_GATED}${shown} is not recorded for ${branch}; record it with kg pr export --draft --url <address>` });
        continue;
      }
    }
    const g = await runGate({ root, branch, sessionId: input.sessionId, userFile: deps.userFile, env: deps.env });
    if (g.exitCode === 4 && !g.lines.some(l => l.startsWith('K2'))) { outcomes.push({ kind: 'open', line: `${NOT_GATED}the team's template set is unusable (K1); run kg pr templates check` }); continue; }
    const lines = g.exitCode === 0 ? [] : [...g.lines];
    // S2: the change must show the content the evidence describes
    const pushedEarlier = act.pushes || a.actions.some(x => x.index < act.index && x.kind !== 'ready' && x.pushes && targetsOf(x, current).some(t => t.branch === branch));
    if (!pushedEarlier) {
      const pushed = git(root, ['rev-parse', '--verify', '-q', `${branch}@{push}`]);
      if (pushed.status !== 0) lines.push(`S2 branch ${branch}: never pushed | fix: push first (git push -u ${remote} ${branch}), then run the command again`);
      else {
        const head = git(root, ['rev-parse', branch]).stdout.trim();
        const shown = pushed.stdout.trim();
        if (head && head !== shown) lines.push(`S2 branch ${branch}: HEAD ${head.slice(0, 7)} is not pushed; the change would show ${shown.slice(0, 7)} | fix: git push, then run the command again`);
      }
    }
    if (lines.length) outcomes.push({ kind: 'block', lines });
  }
  const blocks = outcomes.flatMap(o => (o.kind === 'block' ? o.lines : []));
  if (blocks.length) return { code: 2, lines: blocks };
  return { code: 0, lines: outcomes.flatMap(o => (o.kind === 'open' ? [o.line] : [])) };
}
```

(`short` is the helper task B5 added to `gate.ts`.)

`src/pr/cli.ts` (CLI lock): add `hookDecision` to the `./gate.js` import and replace the marker line `// <gate-hook> task B7 handles --hook here </gate-hook>` with:

```ts
    if (flags.hook) {
      // Hook mode (spec 9.4): JSON on stdin; only exit 0 (run) or 2 (block); lines on stderr.
      try {
        let raw = '';
        for await (const c of process.stdin) raw += c;
        const j = JSON.parse(raw || '{}') as { tool_name?: string; cwd?: string; session_id?: string; tool_input?: { command?: string } };
        if (j.tool_name && j.tool_name !== 'Bash') return EXIT.OK;
        const r = await hookDecision({ command: String(j.tool_input?.command ?? ''), cwd: j.cwd || startDir(), sessionId: j.session_id ?? '' });
        for (const l of r.lines) err(l);
        return r.code;
      } catch (e) {
        err(`kg-pr-gate: not gated: internal error: ${(e as Error).message}`);
        return EXIT.OK;
      }
    }
```

- [ ] **Step 4: Run the tests and see them pass**

Run: `npx tsx scripts/pr-hook-test.ts` — expected: Parts A, B and C green, exit 0.
Run: `npx tsx scripts/pr-gate-test.ts` — expected: exit 0.
Run: `npx tsc --noEmit -p .` and `npx tsx scripts/pr-no-literal-test.ts` — expected: clean / exit 0.

- [ ] **Step 5: Mark done** — `mkdir -p /tmp/kg-sub3 && touch /tmp/kg-sub3/B7.done`

**Done when:** `pr-hook-test.ts` (all three parts) and `pr-gate-test.ts` exit 0; `tsc` clean.

---

## End of part b

Part b delivers `kg pr gate` (S0, S1, V1-V3, slot numbers, B5 through lint), the hook (`kg-pr-gate.sh`, its installer, remover and doctor lines, `kg pr gate --hook` with S2, S3 and the recorded bypass), `kg pr stamp` and `kg pr rebind`. Spec tests 14.5 rows "the check" and b are covered here; row a (export), the prime block, setup and the command-line row are part c.
