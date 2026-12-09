# PR flow sub-project 2, part a: command line, project root (from TR1's `discoverProject`), diff hash, settings, bead read, module map

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The foundation of `src/pr/`: early dispatch of `pr` / `settings` / `goal` / `session`, the project root from `discoverProject` (walking up since sub-project TR1), the diff hash, layered settings with F1-F3, `kg settings show`, a minimal `kg pr setup`, reading a bead without starting a daemon, and mapping paths to architecture modules.

**Architecture:** Pure modules under `src/pr/` that return data; only `src/pr/cli.ts` writes to stdout/stderr. Tests run the source through `tsx` in temporary folders and scratch git repositories.

**Tech Stack:** TypeScript (NodeNext ESM), `git` through `spawnSync`, `npx tsx` tests.

Index, lanes and rule table: `docs/superpowers/plans/2026-12-09-pr-flow-sub2.md`. Spec: `docs/superpowers/specs/2026-12-09-ai-pr-flow-design.md`.

---

## Rules for every task (all three parts)

1. Load the skill `andrej-karpathy-skills:karpathy-guidelines` before writing code. Without a Skill tool, Read `~/.claude/plugins/cache/karpathy-skills/andrej-karpathy-skills/1.0.0/skills/karpathy-guidelines/SKILL.md`.
2. Work in `/Users/kiet.phi/Documents/AC_Project/upcoz-mobile/flutter_tools/knowledge-graph` (called REPO). Use absolute paths.
3. A PreToolUse hook blocks Edit/Write until the KG was consulted. Before each edit cycle run, from REPO: `kg query '<topic of the task>'`, and say in one line what it returned and whether it conflicts with the task.
4. Tests first. Write the test, run it, see it FAIL for the reason the task states, then implement, then see it PASS. Test style: the repo's `scripts/*-test.ts` (an `assert(condition, name, detail)` helper printing to stderr, `process.exit(failed > 0 ? 1 : 0)`), temporary folders from `mkdtempSync` + `realpathSync`, scratch git repositories, never live data.
5. Type check with `npx tsc --noEmit -p .` (expected: no output, exit 0). It does not touch `dist/`.
6. `npm run build` wipes `dist/`. Run it only where a task says so, and only under the build lock:
   `until mkdir /tmp/kg-build.lock 2>/dev/null; do sleep 5; done; npm run build; rc=$?; rmdir /tmp/kg-build.lock; exit $rc`
7. `src/pr/cli.ts` is shared by tasks that may run in parallel. Around each edit of it take the CLI lock: `until mkdir /tmp/kg-prcli.lock 2>/dev/null; do sleep 2; done` before the Edit, `rmdir /tmp/kg-prcli.lock` after. Re-read the file after taking the lock.
8. Never `console.log` in `src/pr/`. Command output goes through `out()` / `err()` of `src/pr/cli.ts`; other `src/pr` modules return data and never print. `log()` from `src/types.ts` is for daemon-style diagnostics only.
9. No string literal or regular expression in `src/pr/**/*.ts` may contain a template heading, line prefix, column header, status / verdict / severity word, none-text or template file name (`EPIC`, `OUTPUT`, `TODO`, `EVIDENCE`, `VALIDATION_PROMPT`, `VALIDATION`). Read them from the role files. Task B8 adds the test that enforces this (principle PR5); write code that passes it from the start. Canonical keys (`pass`, `fail`, `not_proven`, `needs_review`, `requirements`, `evidence_required`, ...) are code vocabulary and allowed.
10. No commit, no `bash install.sh`, no deploy: the coordinator does those. Never read or write `/Users/kiet.phi/Documents/AC_Project/upcoz-mobile/.knowledge-graph`.
11. Every new `src/pr/*.ts` file must be listed in `docs/architect/M10-pr-packet/module.yaml` `owns` (task C13 writes the planned list; if you add a file the list does not name, add it there).
12. A task is done when its "Done when" line holds; report the exact command output that shows it.

Shared test helper, created in task A3 and used by later tests: `scripts/fixtures/pr-git.ts`.

---

### Task A1: Early dispatch of `pr`, `settings`, `goal`, `session`; the `kg pr` command skeleton

Spec 3.2 (M09 row), 4.1. Today `parseArgs` (`src/cli.ts:88`, called at `src/cli.ts:3015`; line numbers as of commit 4c870be, TR1 may shift them: find each spot by its text) reads any positional holding `:` as `serve:PORT` and exits: `kg goal get "fix a:b"` prints `Error: Invalid port number "b"` (re-checked on 2026-12-09 with `tsx src/cli.ts goal get "fix a:b"`).

**Files:**
- Modify: `src/cli.ts` (the line `const parsed = parseArgs();`, about line 3015; the `switch (parsed.command)` that starts about line 3027; one import near line 29)
- Create: `src/pr/cli.ts`
- Test: `scripts/pr-cli-test.ts`

**Depends on:** nothing. **Parallel:** no; every later task builds on it.

- [ ] **Step 1: Write the failing test** `scripts/pr-cli-test.ts`

```ts
#!/usr/bin/env npx tsx
/**
 * kg command line: `pr`, `settings`, `goal` and `session` are dispatched BEFORE the
 * global parseArgs, which reads any positional holding ':' as serve:PORT and exits.
 * Spawns the CLI from SOURCE through the tsx binary inside a temp project. No daemon.
 */
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { spawnSync } from 'child_process';

const REPO = new URL('..', import.meta.url).pathname;
const TSX = join(REPO, 'node_modules', '.bin', 'tsx');
const CLI = join(REPO, 'src', 'cli.ts');

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'kg-pr-cli-')));
const proj = join(tmp, 'proj');
const home = join(tmp, 'home');
mkdirSync(join(proj, '.knowledge-graph'), { recursive: true });
mkdirSync(home, { recursive: true });
writeFileSync(join(proj, '.knowledge-graph', 'config.json'), JSON.stringify({
  version: 1, project_id: 'cli-test', project_name: 'proj', created_at: '2026-12-09T00:00:00Z',
  daemon: { port_range_start: 0, idle_timeout_ms: 300000 }, overrides: {},
}));
const env = { ...process.env, HOME: home, KG_SESSIONS_DIR: join(tmp, 'sessions'), CLAUDE_CODE_SESSION_ID: 'cli-test-session', CLAUDE_PROJECT_DIR: '' };

function kg(args: string[]): { status: number | null; all: string } {
  const r = spawnSync(TSX, [CLI, ...args], { cwd: proj, env, encoding: 'utf-8' });
  return { status: r.status, all: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

try {
  const goal = kg(['goal', 'get', 'fix a:b']);
  assert(!goal.all.includes('Invalid port number'), 'kg goal get "fix a:b" is not read as serve:PORT', goal.all);
  assert(goal.status === 0, 'kg goal get exits 0', `status ${goal.status}: ${goal.all}`);

  const exp = kg(['pr', 'export', '--url', 'https://host/x/-/merge_requests/1']);
  assert(!exp.all.includes('Invalid port number'), 'kg pr export --url https://... is not read as serve:PORT', exp.all);
  assert(exp.status === 2, 'a kg pr subcommand that is not built exits 2', `status ${exp.status}`);

  const set = kg(['settings', 'set', 'pr.runners.x', '{"a":1}']);
  assert(!set.all.includes('Invalid port number'), 'kg settings set k {"a":1} is not read as serve:PORT', set.all);
  assert(set.status === 2, 'kg settings set exits 2 (not built / deferred)', `status ${set.status}`);

  const bare = kg(['pr']);
  assert(bare.status === 2 && bare.all.includes('kg pr'), 'bare kg pr prints usage and exits 2', bare.all);
  const help = kg(['pr', '--help']);
  assert(help.status === 0 && help.all.includes('kg pr'), 'kg pr --help prints usage and exits 0', help.all);

  const serve = kg(['serve:notaport']);
  assert(serve.all.includes('Invalid port number'), 'serve:PORT parsing is unchanged for other commands', serve.all);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
```

- [ ] **Step 2: Run it, see it fail**

Run: `npx tsx scripts/pr-cli-test.ts`
Expected: FAIL on `kg goal get "fix a:b" is not read as serve:PORT` (output holds `Invalid port number "b"`) and on the `pr` lines (`Unknown command` or `Invalid port number`).

- [ ] **Step 3: Create `src/pr/cli.ts`**

```ts
/**
 * `kg pr ...` and `kg settings ...`: argument parsing and dispatch (spec 4.1).
 * The ONLY file under src/pr that writes to stdout / stderr. Every other module
 * returns data. Exit codes (spec 4.1): 0 ok, 1 negative result, 2 usage / config /
 * not adopted, 3 needs-review, 4 a template or a tool failed.
 */

export const EXIT = { OK: 0, NEGATIVE: 1, USAGE: 2, NEEDS_REVIEW: 3, TOOL: 4 } as const;

export function out(line = ''): void { process.stdout.write(`${line}\n`); }
export function err(line: string): void { process.stderr.write(`${line}\n`); }

/** A caller mistake: printed as one line, exit 2. */
export class UsageError extends Error {}

export type FlagKind = 'bool' | 'string';
export interface ParsedFlags {
  flags: Record<string, string | boolean>;
  positional: string[];
  /** Everything after a bare `--` (the command of `kg pr evidence run -- CMD...`). */
  rest: string[];
}

/** Parse `--name value` / `--name` flags by spec; unknown flags are a UsageError. */
export function parseFlags(args: string[], spec: Record<string, FlagKind>): ParsedFlags {
  const flags: Record<string, string | boolean> = {};
  const positional: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--') return { flags, positional, rest: args.slice(i + 1) };
    if (a.startsWith('--')) {
      const name = a.slice(2);
      const kind = spec[name];
      if (!kind) throw new UsageError(`unknown flag ${a}`);
      if (kind === 'bool') { flags[name] = true; continue; }
      const v = args[i + 1];
      if (v === undefined) throw new UsageError(`${a} needs a value`);
      flags[name] = v;
      i++;
      continue;
    }
    positional.push(a);
  }
  return { flags, positional, rest: [] };
}

type Handler = (args: string[]) => Promise<number>;

// Each task of sub-project 2 adds its handlers inside these blocks (take /tmp/kg-prcli.lock).
const PR_COMMANDS: Record<string, Handler> = {
  // <pr-commands>
  // </pr-commands>
};
const SETTINGS_COMMANDS: Record<string, Handler> = {
  // <settings-commands>
  // </settings-commands>
};

function usage(family: string): void {
  const table = family === 'pr' ? PR_COMMANDS : SETTINGS_COMMANDS;
  const names = Object.keys(table).sort();
  err(`usage: kg ${family} <subcommand> [flags]`);
  err(`subcommands: ${names.length ? names.join(', ') : '(none built yet)'}`);
}

/** argv = process.argv.slice(2), so argv[0] is 'pr' or 'settings'. Returns the exit code. */
export async function runPrCli(argv: string[]): Promise<number> {
  const [family, sub, ...rest] = argv;
  if (!sub) { usage(family); return EXIT.USAGE; }
  if (sub === '--help' || sub === '-h') { usage(family); return EXIT.OK; }
  const table = family === 'pr' ? PR_COMMANDS : SETTINGS_COMMANDS;
  const handler = table[sub];
  if (!handler) {
    err(`kg ${family}: unknown or not yet available subcommand "${sub}"`);
    usage(family);
    return EXIT.USAGE;
  }
  try {
    return await handler(rest);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    err(`kg ${family} ${sub}: ${msg}`);
    return e instanceof UsageError ? EXIT.USAGE : EXIT.TOOL;
  }
}
```

- [ ] **Step 4: Wire the early dispatch in `src/cli.ts`**

Add the import next to the other local imports (after `import { log } from './types.js';`, line 29):

```ts
import { runPrCli } from './pr/cli.js';
```

Replace the line `const parsed = parseArgs();` (about line 3015, under the `// Main dispatcher` banner) with:

```ts
// `pr`, `settings`, `goal` and `session` parse their own arguments, so they are
// dispatched before parseArgs, which reads any positional holding ':' as serve:PORT
// and exits ("kg goal get \"fix a:b\"" used to die with "Invalid port number").
const EARLY_COMMANDS = new Set(['pr', 'settings', 'goal', 'session']);
const parsed: ParsedArgs = EARLY_COMMANDS.has(rawArgs[0] ?? '')
  ? { command: rawArgs[0], keepData: false, force: false, dryRun: false, help: false, version: false, positionalArgs: rawArgs.slice(1) }
  : parseArgs();
```

Inside `switch (parsed.command)`, directly before `case 'goal':`, add:

```ts
  case 'pr':
  case 'settings':
    runPrCli(rawArgs).then((code) => process.exit(code)).catch((e) => {
      console.error(`kg ${parsed.command} failed:`, e);
      process.exit(4);
    });
    break;
```

(`goal` and `session` keep their existing cases; `runGoal` / `runSession` read `process.argv` themselves.)

- [ ] **Step 5: Run the test and the type check**

Run: `npx tsx scripts/pr-cli-test.ts && npx tsc --noEmit -p .`
Expected: `📊 Results: 9 passed, 0 failed`, then no tsc output.

- [ ] **Step 6: The existing goal and session tests still pass**

Run: `npx tsx scripts/goal-test.ts 2>&1 | tail -1; npx tsx scripts/session-test.ts 2>&1 | tail -1`
Their Part B runs against `dist/`. If a Part B line fails only because `dist/` is older than the source, do NOT build here: report it; C14 builds once and reruns them.
Expected: `0 failed`, or Part-B-only failures that name `dist/`.

**Done when:** `npx tsx scripts/pr-cli-test.ts` prints `0 failed` and `npx tsc --noEmit -p .` is silent.

---

### Task A2: The PR flow's project root is `discoverProject` (built by TR1); the start-folder helper

Spec 4.1 last paragraph, 17.15. Sub-project TR1 ("one project rule", `docs/superpowers/plans/2026-12-09-team-readiness-tr1.md`, closing section "For the PR-flow sub-project 2 plan") is built BEFORE this plan. It makes `discoverProject(startDir)` in `src/project.ts` walk up from the start folder to the nearest folder holding `.knowledge-graph/config.json`, stopping at the first `.git` found on disk (folder or file: a repository, a submodule, a worktree); outside any git tree it walks up to `/`; an unparseable `config.json` gives `null`. `ProjectInfo.projectDir` is "the folder that holds `.knowledge-graph/`".

So the PR flow has NO project finder of its own: there is no `src/pr/project-root.ts` and no `scripts/pr-project-root-test.ts` (TR1's own tests cover the walk). Every `kg pr` / `kg settings` command calls `discoverProject(startDir())` and uses the returned `ProjectInfo` (`import { discoverProject, type ProjectInfo } from '../project.js';`). Field map from the earlier `PrProject`: `root` -> `projectDir` (the folder every git command runs `-C` in), `kgDir` -> `kgDir`, `projectId` -> `projectId`; `gitTop` has no field and no task of this plan needs it (if a later task does, add `gitTopLevel(dir)` = `git -C <dir> rev-parse --show-toplevel`, realpath'd, as a local helper in `src/pr/diff-hash.ts`). `projectDir` is `path.resolve`d, NOT realpath'd: realpath it before comparing it with git output. The "no project" error text lives where it is used (`src/pr/cli.ts`, task A6).

The start folder is `process.env.CLAUDE_PROJECT_DIR || process.cwd()`, what TR1's `cliStartDir()` in `src/cli.ts` returns. `src/pr/cli.ts` cannot import from `src/cli.ts` (that file runs its dispatcher at load time and imports `src/pr/cli.ts`), so this task adds the same one-line helper `startDir()` to `src/pr/cli.ts`. Tests spawn the CLI with `CLAUDE_PROJECT_DIR: ''` in the environment, so a value inherited from a Claude session never points a test at the wrong project.

**Files:**
- Modify: `src/pr/cli.ts` under the CLI lock (export `startDir`)

**Depends on:** A1 and sub-project TR1. **Parallel:** yes (lane root/bead); takes `/tmp/kg-prcli.lock`.

- [ ] **Step 0: Confirm TR1 is in the tree**

Run: `grep -n "export function discoverProject\|function cliStartDir" src/project.ts src/cli.ts` and read `discoverProject`. Expected: `export function discoverProject(startDir: string): ProjectInfo | null` in `src/project.ts`, walking up through parent folders, and `cliStartDir` in `src/cli.ts`. If the export has another name, use that name in every import of this plan that names `discoverProject` or `ProjectInfo` (A3 test, A6 `src/pr/cli.ts`, A7 `src/pr/bead.ts`, C1 fixture, C3 `openPacket`) and say so in your report. If `discoverProject` still checks only the exact folder, TR1 is not built: STOP and report to the coordinator; do not write a walk under `src/pr/`.

Note: `discoverProject` may write one `[knowledge-graph] Discovered project ...` line to stderr through `log()`. No test of this plan asserts an empty stderr; do not add one.

- [ ] **Step 1: Add the helper to `src/pr/cli.ts`** (take `/tmp/kg-prcli.lock`), below `err`:

```ts
/** The folder project discovery starts from: the session's project dir when a Claude hook sets it, else the cwd (same as cliStartDir() in src/cli.ts, TR1). */
export function startDir(): string {
  return process.env.CLAUDE_PROJECT_DIR || process.cwd();
}
```

- [ ] **Step 2: Type check and the A1 test**

Run: `npx tsc --noEmit -p . && npx tsx scripts/pr-cli-test.ts 2>&1 | tail -1`
Expected: no tsc output, then `📊 Results: 9 passed, 0 failed`. (The walk from a subfolder is exercised through the CLI in C2, `kg pr diff-hash` from `lib/`, and in-process in A3 test 8.)

**Done when:** step 2 succeeds and `grep -c "export function startDir" src/pr/cli.ts` prints `1`.

---

### Task A3: `src/pr/diff-hash.ts`: hashing helpers, the diff hash, the dirty check, changed paths

Spec 7.4 (canonical JSON), 7.5 (diff hash; every command with `-C <project root>`; KG data paths excluded), 9.2 step 1 (dirty check), 11.1 (`kg pr modules --diff` paths). `canonicalJson` and `sha256Hex` live here because every hash of the flow (roles hash, run id) uses them (index, "cannot be built as written" item 8).

**Files:**
- Create: `src/pr/diff-hash.ts`
- Create: `scripts/fixtures/pr-git.ts` (shared scratch-repo helper)
- Test: `scripts/pr-diff-hash-test.ts`

**Depends on:** A1 and sub-project TR1 (one assertion uses `discoverProject` from `src/project.ts`; A2 confirms it). **Parallel:** yes (lane hash).

- [ ] **Step 1: Create the shared helper `scripts/fixtures/pr-git.ts`**

```ts
/**
 * Scratch git repositories for the PR-flow tests: a bare `origin` and a work tree on
 * `main` with one pushed commit. Identity, hooks and signing are pinned so the
 * machine's git config cannot change a result.
 */
import { mkdtempSync, writeFileSync, rmSync, realpathSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { spawnSync } from 'child_process';

export const GIT_ENV = {
  GIT_AUTHOR_NAME: 'KG Test', GIT_AUTHOR_EMAIL: 'kg@test.local',
  GIT_COMMITTER_NAME: 'KG Test', GIT_COMMITTER_EMAIL: 'kg@test.local',
  GIT_CONFIG_NOSYSTEM: '1',
};

export function gitc(cwd: string, ...args: string[]): string {
  const r = spawnSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', '-c', 'init.defaultBranch=main', ...args], {
    cwd, env: { ...process.env, ...GIT_ENV }, encoding: 'utf-8',
  });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed in ${cwd}: ${r.stderr}`);
  return (r.stdout ?? '').trim();
}

export function commitAll(root: string, message: string): string {
  gitc(root, 'add', '-A');
  gitc(root, 'commit', '-q', '-m', message);
  return gitc(root, 'rev-parse', 'HEAD');
}

export interface ScratchRepo { tmp: string; root: string; origin: string; cleanup(): void }

export function makeRepo(prefix = 'kg-pr-'): ScratchRepo {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  const origin = join(tmp, 'origin.git');
  const root = join(tmp, 'work');
  gitc(tmp, 'init', '-q', '--bare', origin);
  gitc(tmp, 'init', '-q', root);
  gitc(root, 'remote', 'add', 'origin', origin);
  writeFileSync(join(root, 'README.md'), 'scratch\n');
  commitAll(root, 'init');
  gitc(root, 'push', '-q', '-u', 'origin', 'main');
  return { tmp, root, origin, cleanup: () => rmSync(tmp, { recursive: true, force: true }) };
}

/** Lines `line 1` .. `line n`, newline-terminated; `edit` replaces chosen lines. */
export function numbered(n: number, edit: Record<number, string> = {}): string {
  return Array.from({ length: n }, (_, i) => edit[i + 1] ?? `line ${i + 1}`).join('\n') + '\n';
}
```

- [ ] **Step 2: Write the failing test** `scripts/pr-diff-hash-test.ts`

```ts
#!/usr/bin/env npx tsx
/** Diff hash (spec 7.5, tests of 14.3), canonical JSON (7.4), dirty check (9.2). Scratch repos only. */
import { writeFileSync, mkdirSync, chmodSync, renameSync } from 'fs';
import { join } from 'path';
import { makeRepo, gitc, commitAll, numbered } from './fixtures/pr-git.js';
import { canonicalJson, diffHash, normalizeDiff, isDirty, changedPaths, shortHash, sha256Hex } from '../src/pr/diff-hash.js';
import { discoverProject } from '../src/project.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const h = (root: string, opts: { base?: string; head?: string } = {}) => diffHash(root, 'origin', 'main', opts).hash;

// --- pure parts
assert(canonicalJson({ b: 1, a: [2, { d: 'x', c: null }] }) === '{"a":[2,{"c":null,"d":"x"}],"b":1}', 'canonicalJson sorts keys at every level, keeps array order');
assert(canonicalJson(JSON.parse('{ "b" : 1,\n "a":2 }')) === canonicalJson({ a: 2, b: 1 }), 'canonicalJson ignores key order and spacing');
assert(sha256Hex('') === 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', 'sha256Hex of the empty text');
assert(shortHash('sha256:0123456789abcdef') === '0123456789ab', 'shortHash keeps 12 digits');
const raw = [
  'diff --git a/f.txt b/f.txt', 'index 1111111..2222222 100644', '--- a/f.txt', '+++ b/f.txt',
  '@@ -9,3 +9,3 @@ line 8', ' line 9', '-line 10', '+changed', ' line 11',
  'diff --git a/b.bin b/b.bin', 'index 3333333..4444444 100644', 'Binary files a/b.bin and b/b.bin differ', '',
].join('\n');
const norm = normalizeDiff(raw);
assert(!norm.includes('index ') && norm.includes('\n@@\n'), 'normalizeDiff drops index lines and empties hunk headers', norm);
assert(norm.includes('binary 4444444') && !norm.includes('Binary files'), 'normalizeDiff replaces a binary index pair by the new blob id', norm);

// --- 1. stable across a real rebase over a target that changed a line 2 lines from the hunk
{
  const r = makeRepo();
  try {
    writeFileSync(join(r.root, 'f.txt'), numbered(20)); commitAll(r.root, 'f'); gitc(r.root, 'push', '-q', 'origin', 'main');
    gitc(r.root, 'checkout', '-q', '-b', 'feat');
    writeFileSync(join(r.root, 'f.txt'), numbered(20, { 10: 'feature' })); const before = commitAll(r.root, 'feat');
    const h1 = h(r.root);
    gitc(r.root, 'checkout', '-q', 'main');
    writeFileSync(join(r.root, 'f.txt'), numbered(20, { 12: 'main moved' })); commitAll(r.root, 'main'); gitc(r.root, 'push', '-q', 'origin', 'main');
    gitc(r.root, 'checkout', '-q', 'feat'); gitc(r.root, 'rebase', '-q', 'origin/main');
    const after = gitc(r.root, 'rev-parse', 'HEAD');
    assert(before !== after, '1: the rebase changed the commit id');
    assert(h(r.root) === h1, '1: diff hash equal before and after the rebase');

    // 3. a stale LOCAL main does not change the hash (base is origin/main)
    gitc(r.root, 'branch', '-f', 'main', 'main~1');
    assert(h(r.root) === h1, '3: stale local main, hash still equal (remote-tracking base)');
    assert(h(r.root, { base: 'main' }) !== h1, '3: with the stale local main as base the hash differs');

    // 8. the same hash from a subfolder: callers pass the PROJECT root found from the subfolder
    mkdirSync(join(r.root, 'lib'), { recursive: true });
    writeFileSync(join(r.root, 'lib', 'keep.txt'), 'k\n');
    mkdirSync(join(r.root, '.knowledge-graph'), { recursive: true });
    writeFileSync(join(r.root, '.knowledge-graph', 'config.json'), '{"project_id":"x"}');
    commitAll(r.root, 'kg project');
    const fromRoot = h(r.root);
    const found = discoverProject(join(r.root, 'lib'));
    assert(found?.projectDir === r.root && h(found.projectDir) === fromRoot, '8: computed from lib/ through discoverProject equals the root hash');
  } finally { r.cleanup(); }
}

// --- 2. a branch and its clean squash merge into a target that moved on
{
  const r = makeRepo();
  try {
    writeFileSync(join(r.root, 'f.txt'), numbered(30)); writeFileSync(join(r.root, 'g.txt'), 'g\n');
    commitAll(r.root, 'base'); gitc(r.root, 'push', '-q', 'origin', 'main');
    gitc(r.root, 'branch', 'env'); gitc(r.root, 'push', '-q', 'origin', 'env');
    gitc(r.root, 'checkout', '-q', '-b', 'hotfix/x', 'env');
    writeFileSync(join(r.root, 'f.txt'), numbered(30, { 15: 'fix' })); commitAll(r.root, 'fix');
    const hot = diffHash(r.root, 'origin', 'env').hash;
    gitc(r.root, 'checkout', '-q', 'main');
    writeFileSync(join(r.root, 'g.txt'), 'g moved\n'); writeFileSync(join(r.root, 'f.txt'), numbered(30, { 5: 'far', 25: 'far' }));
    commitAll(r.root, 'main moves'); gitc(r.root, 'push', '-q', 'origin', 'main');
    gitc(r.root, 'checkout', '-q', '-b', 'fix/x', 'main'); gitc(r.root, 'merge', '-q', '--squash', 'hotfix/x'); commitAll(r.root, 'squash');
    assert(h(r.root) === hot, '2: squash merge into a moved target keeps the hotfix diff hash');
  } finally { r.cleanup(); }
}

// --- 4-7 content sensitivity, KG data paths, policy files; dirty check; changed paths
{
  const r = makeRepo();
  try {
    writeFileSync(join(r.root, 'a.txt'), 'a()\nb()\nc()\nd()\n'); writeFileSync(join(r.root, 'bin.dat'), Buffer.from([0, 1, 2]));
    writeFileSync(join(r.root, 'm.sh'), 'echo\n'); commitAll(r.root, 'base'); gitc(r.root, 'push', '-q', 'origin', 'main');
    gitc(r.root, 'checkout', '-q', '-b', 'p1');
    writeFileSync(join(r.root, 'a.txt'), 'a()\nx()\nb()\nc()\nd()\n'); commitAll(r.root, 'x after a');
    const p1 = h(r.root);
    gitc(r.root, 'checkout', '-q', '-b', 'p2', 'main');
    writeFileSync(join(r.root, 'a.txt'), 'a()\nb()\nc()\nx()\nd()\n'); commitAll(r.root, 'x after c');
    assert(h(r.root) !== p1, '4: the same line added in two places gives two hashes');

    const changes: Array<[string, () => void]> = [
      ['text edit', () => writeFileSync(join(r.root, 'a.txt'), 'a()\nb()\nc()\nx()\nd()\ne()\n')],
      ['binary edit', () => writeFileSync(join(r.root, 'bin.dat'), Buffer.from([0, 1, 3]))],
      ['rename', () => renameSync(join(r.root, 'm.sh'), join(r.root, 'n.sh'))],
      ['mode change', () => chmodSync(join(r.root, 'a.txt'), 0o755)],
    ];
    let prev = h(r.root);
    for (const [name, apply] of changes) {
      apply(); commitAll(r.root, name);
      const now = h(r.root);
      assert(now !== prev, `5: a ${name} changes the hash`);
      prev = now;
    }
    for (const d of ['sync', 'attachments', 'reports']) {
      mkdirSync(join(r.root, '.knowledge-graph', d), { recursive: true });
      writeFileSync(join(r.root, '.knowledge-graph', d, 'c.json'), `{"d":"${d}"}`);
      commitAll(r.root, `kg ${d}`);
      assert(h(r.root) === prev, `6: a commit under .knowledge-graph/${d}/ leaves the hash unchanged`);
    }
    writeFileSync(join(r.root, '.knowledge-graph', 'settings.json'), '{"pr":{}}'); commitAll(r.root, 'settings');
    const s = h(r.root);
    assert(s !== prev, '7: a commit of .knowledge-graph/settings.json changes the hash');
    mkdirSync(join(r.root, '.knowledge-graph', 'pr-templates'), { recursive: true });
    writeFileSync(join(r.root, '.knowledge-graph', 'pr-templates', 'set.json'), '{}'); commitAll(r.root, 'templates');
    assert(h(r.root) !== s, '7: a commit under .knowledge-graph/pr-templates/ changes the hash');

    assert(!isDirty(r.root), 'dirty: a clean tree is not dirty');
    mkdirSync(join(r.root, '.knowledge-graph', 'state'), { recursive: true });
    writeFileSync(join(r.root, '.knowledge-graph', 'state', 'x.json'), '{}');
    writeFileSync(join(r.root, '.knowledge-graph', 'sync', 'c.json'), '{"edited":true}');
    assert(!isDirty(r.root), 'dirty: changes only under KG data paths do not count');
    writeFileSync(join(r.root, 'new.txt'), 'untracked\n');
    assert(isDirty(r.root), 'dirty: an untracked file outside the KG data paths counts');
    const range = diffHash(r.root, 'origin', 'main').range;
    const paths = changedPaths(r.root, range.base, range.head);
    assert(paths.includes('a.txt') && !paths.some(p => p.includes('.knowledge-graph/sync')), 'changedPaths lists code paths, leaves out KG data paths', paths.join(','));
  } finally { r.cleanup(); }
}

// --- empty diff
{
  const r = makeRepo();
  try {
    gitc(r.root, 'checkout', '-q', '-b', 'empty');
    const d = diffHash(r.root, 'origin', 'main');
    assert(d.empty && d.hash === `sha256:${sha256Hex('')}`, 'empty diff: empty flag and the hash of the empty text');
  } finally { r.cleanup(); }
}

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
```

- [ ] **Step 3: Run it, see it fail**

Run: `npx tsx scripts/pr-diff-hash-test.ts`
Expected: FAIL: `Cannot find module '../src/pr/diff-hash.js'`.

- [ ] **Step 4: Implement `src/pr/diff-hash.ts`**

```ts
/**
 * Hashing for the PR flow (spec 7.4, 7.5): canonical JSON, the diff hash, the dirty
 * check and the changed paths. Every git command runs with `-C <project root>`, so
 * pathspecs are relative to the project; the KG data paths are left out everywhere.
 */
import { createHash } from 'crypto';
import { spawnSync } from 'child_process';

export const KG_DATA_PATHS = ['.knowledge-graph/sync', '.knowledge-graph/attachments', '.knowledge-graph/reports', '.knowledge-graph/state'];
export const KG_DATA_EXCLUDES = KG_DATA_PATHS.map(p => `:(exclude)${p}`);

export function sha256Hex(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

/** Keys sorted at every level (code-unit order; keys are ASCII), no whitespace, JSON.stringify escapes. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj).filter(k => obj[k] !== undefined).sort();
    return `{${keys.map(k => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function shortHash(hash: string): string {
  return hash.replace(/^sha256:/, '').slice(0, 12);
}

export interface GitResult { status: number; stdout: string; stderr: string }

export function git(root: string, args: string[]): GitResult {
  const r = spawnSync('git', ['-C', root, ...args], { encoding: 'utf-8', maxBuffer: 512 * 1024 * 1024 });
  return { status: r.status ?? 1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

export function gitOk(root: string, args: string[]): string {
  const r = git(root, args);
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr.trim()}`);
  return r.stdout;
}

/** Spec 7.5 step 2: drop index lines (a binary pair becomes `binary <new blob>`), empty every hunk header. */
export function normalizeDiff(raw: string): string {
  const lines = raw.split('\n');
  const kept: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('index ')) {
      if ((lines[i + 1] ?? '').startsWith('Binary files')) {
        const m = /^index [0-9a-f]+\.\.([0-9a-f]+)/.exec(line);
        kept.push(`binary ${m ? m[1] : ''}`);
        i++;
      }
      continue;
    }
    if (/^@@ -\d/.test(line)) { kept.push('@@'); continue; }
    kept.push(line);
  }
  return kept.join('\n');
}

export interface DiffRange { targetRef: string; base: string; head: string }

/** T = `opts.base` or `<remote>/<target>`; H = `opts.head` or HEAD; B = merge-base(H, T). */
export function diffRange(root: string, remote: string, target: string, opts: { base?: string; head?: string } = {}): DiffRange {
  const targetRef = opts.base ?? `${remote}/${target}`;
  const head = gitOk(root, ['rev-parse', '--verify', `${opts.head ?? 'HEAD'}^{commit}`]).trim();
  const base = gitOk(root, ['merge-base', head, targetRef]).trim();
  return { targetRef, base, head };
}

export function rawDiff(root: string, base: string, head: string): string {
  return gitOk(root, ['-c', 'core.quotepath=off', 'diff', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames',
    '--diff-algorithm=myers', '--unified=1', '--full-index', base, head, '--', '.', ...KG_DATA_EXCLUDES]);
}

export interface DiffHash { hash: string; short: string; empty: boolean; range: DiffRange }

export function diffHash(root: string, remote: string, target: string, opts: { base?: string; head?: string } = {}): DiffHash {
  const range = diffRange(root, remote, target, opts);
  const text = normalizeDiff(rawDiff(root, range.base, range.head));
  const hash = `sha256:${sha256Hex(text)}`;
  return { hash, short: shortHash(hash), empty: text.length === 0, range };
}

/** Spec 9.2 step 1: tracked changes or untracked non-ignored files outside the KG data paths. */
export function isDirty(root: string): boolean {
  return gitOk(root, ['status', '--porcelain', '--untracked-files=all', '--', '.', ...KG_DATA_EXCLUDES]).trim().length > 0;
}

/** Paths changed between base and head, relative to the project root, KG data paths left out. */
export function changedPaths(root: string, base: string, head: string): string[] {
  return gitOk(root, ['-c', 'core.quotepath=off', 'diff', '--name-only', '--relative', '--no-renames', base, head, '--', '.', ...KG_DATA_EXCLUDES])
    .split('\n').filter(Boolean);
}
```

- [ ] **Step 5: Run test and type check**

Run: `npx tsx scripts/pr-diff-hash-test.ts && npx tsc --noEmit -p .`
Expected: `📊 Results: N passed, 0 failed` (N is about 27), tsc silent.

**Done when:** step 5 shows `0 failed` and tsc is silent.

---

### Task A4: Settings layers, merge, locked and stricter-only keys, F2 (`src/pr/config.ts`, `src/pr/settings.ts`)

Spec 5, 5.0. Layers: built-in default < user (`~/.knowledge-graph/knowledge.json`, keys `agents` and `pr` only; `src/config.ts:69-70` reads the same file for its own keys and ignores unknown ones) < shared (`.knowledge-graph/settings.json`) < local (`.knowledge-graph/settings.local.json`) < `KG_SETTINGS` (a JSON object in the environment) < a command's flag. Objects merge key by key; arrays and scalars are replaced whole. Locked keys take the shared value (or the default); `gate.require_validation` may only be turned on by a non-shared layer. Every `runners`, `steps` or `agents.launchers` value from a layer other than shared is used AND listed (F2). F4 is NOT built (spec 16.2: sub-project 4).

Fix lines: spec 5.0 names `kg settings unset`, which is deferred; F2's fix line here says `remove <key> from <file>` (index, "cannot be built as written" item 3). F2 reports a non-shared value of a locked key only when it differs from the team's value (an equal value has no effect).

**Files:**
- Create: `src/pr/config.ts`, `src/pr/settings.ts`
- Test: `scripts/pr-settings-test.ts`

**Depends on:** A1. **Parallel:** yes (lane settings).

- [ ] **Step 1: Write the failing test** `scripts/pr-settings-test.ts` (A5 appends F1/F3, A6 appends the CLI part)

```ts
#!/usr/bin/env npx tsx
/** Settings layers (spec 5, 5.0; tests 14.8 "Settings"). Temp home and project; no daemon. */
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { loadSettings, getSetting, type LoadOptions } from '../src/pr/settings.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'kg-pr-settings-')));
const root = join(tmp, 'proj');
const kg = join(root, '.knowledge-graph');
const userFile = join(tmp, 'home', '.knowledge-graph', 'knowledge.json');
mkdirSync(kg, { recursive: true });
mkdirSync(join(tmp, 'home', '.knowledge-graph'), { recursive: true });

function files(f: { user?: object; shared?: object; local?: object }): void {
  writeFileSync(userFile, JSON.stringify({ ollama: { url: 'x' }, ...(f.user ?? {}) }));
  writeFileSync(join(kg, 'settings.json'), JSON.stringify(f.shared ?? {}));
  if (f.local) writeFileSync(join(kg, 'settings.local.json'), JSON.stringify(f.local));
  else rmSync(join(kg, 'settings.local.json'), { force: true });
}
function load(extra: Partial<LoadOptions> = {}) {
  return loadSettings({ projectRoot: root, userFile, env: {}, ...extra });
}
const T = (n: number) => ({ pr: { validator: { timeout_seconds: n } } });
let s: ReturnType<typeof load>;

try {
  // precedence: each higher layer wins in turn
  files({ user: T(1), shared: T(2), local: T(3) });
  const env4 = { KG_SETTINGS: JSON.stringify(T(4)) };
  s = load({ env: env4, flags: T(5) });
  assert(getSetting(s, 'pr.validator.timeout_seconds') === 5 && s.layerOf['pr.validator.timeout_seconds'] === 'flag', 'flag beats everything');
  s = load({ env: env4 });
  assert(getSetting(s, 'pr.validator.timeout_seconds') === 4 && s.layerOf['pr.validator.timeout_seconds'] === 'env', 'KG_SETTINGS beats local');
  assert(load().layerOf['pr.validator.timeout_seconds'] === 'local', 'local beats shared');
  files({ user: T(1), shared: T(2) });
  assert(load().layerOf['pr.validator.timeout_seconds'] === 'shared', 'shared beats user');
  files({ user: T(1) });
  assert(load().layerOf['pr.validator.timeout_seconds'] === 'user', 'user beats default');
  files({});
  s = load();
  assert(getSetting(s, 'pr.validator.timeout_seconds') === 1500 && s.layerOf['pr.validator.timeout_seconds'] === 'default', 'built-in default');
  assert(s.adopted === false, 'no pr section in the shared file: not adopted');

  // objects merge, arrays replace
  files({ user: { pr: { validator: { timeout_seconds: 9 } } }, shared: { pr: { validator: { max_diff_bytes: 7 }, runners: { x: { args: ['a', 'b'] } } } }, local: { pr: { runners: { x: { args: ['c'] } } } } });
  s = load();
  assert(getSetting(s, 'pr.validator.timeout_seconds') === 9 && getSetting(s, 'pr.validator.max_diff_bytes') === 7, 'objects merge key by key across layers');
  assert(JSON.stringify(getSetting(s, 'pr.runners.x.args')) === '["c"]', 'an array is replaced whole, not appended');
  assert(s.adopted === true, 'a pr section in the shared file: adopted');

  // locked keys
  files({ shared: { pr: { gate: { accepted_status: ['pass'] } } }, local: { pr: { gate: { accepted_status: ['pass', 'needs_review'] } } } });
  s = load();
  assert(JSON.stringify(getSetting(s, 'pr.gate.accepted_status')) === '["pass"]', 'a local accepted_status is ignored (locked)');
  assert(s.findings.some(f => f.rule === 'F2' && f.key === 'pr.gate.accepted_status' && f.source.endsWith('settings.local.json') && !f.fatal), 'F2 names the local file and the key');
  files({ user: { pr: { target_branch: 'dev' } }, shared: { pr: {} } });
  s = load({ env: { KG_SETTINGS: JSON.stringify({ pr: { remote: 'up' } }) } });
  assert(getSetting(s, 'pr.target_branch') === 'main' && getSetting(s, 'pr.remote') === 'origin', 'locked keys from user and env layers are ignored');
  assert(s.findings.filter(f => f.rule === 'F2').length === 2, 'two F2 warnings (user, env)');
  files({ shared: { pr: {} }, local: { pr: { gate: { modes: { hotfix: ['EVIDENCE', 'TODO'] } } } } });
  s = load();
  assert(getSetting(s, 'pr.gate.modes') === undefined && s.findings.some(f => f.rule === 'F2' && f.key.startsWith('pr.gate.modes')), 'a local gate.modes is ignored with F2');

  // stricter only
  files({ shared: { pr: {} }, local: { pr: { gate: { require_validation: true } } } });
  s = load();
  assert(getSetting(s, 'pr.gate.require_validation') === true && !s.findings.some(f => f.rule === 'F2'), 'local require_validation true is used, no F2');
  files({ shared: { pr: { gate: { require_validation: true } } }, local: { pr: { gate: { require_validation: false } } } });
  s = load();
  assert(getSetting(s, 'pr.gate.require_validation') === true && s.findings.some(f => f.rule === 'F2' && f.key === 'pr.gate.require_validation'), 'local false under shared true is ignored with F2');

  // listed overrides
  files({ shared: { pr: {} }, local: { pr: { steps: { validate: { runner: 'my-runner' } }, runners: { claude: { model: 'sonnet' } } } } });
  s = load();
  assert(getSetting(s, 'pr.steps.validate.runner') === 'my-runner', 'a local steps.validate.runner is used');
  assert(getSetting(s, 'pr.runners.claude.model') === 'sonnet', 'a local runners.claude is used');
  assert(s.overrides.some(o => o.key === 'pr.steps.validate.runner' && o.layer === 'local') && s.overrides.some(o => o.key === 'pr.runners.claude' && o.layer === 'local'), 'both are listed as overrides');
  assert(s.findings.filter(f => f.rule === 'F2').length === 2, 'and printed by F2');

  // the user file's other keys are not settings
  assert(!Object.keys(s.layerOf).some(k => k.startsWith('ollama')), 'user-file keys other than agents and pr are ignored');
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
```

- [ ] **Step 2: Run it, see it fail**

Run: `npx tsx scripts/pr-settings-test.ts`
Expected: FAIL: `Cannot find module '../src/pr/settings.js'`.

- [ ] **Step 3: Implement `src/pr/config.ts`**

```ts
/**
 * The `pr` section (spec 5, 5.0): built-in defaults and the policy of every key.
 * `gate.modes` has no default here: its default is the template set's set.json `modes`.
 * `gate.require_bead_ref` (rule B5) is added by the links design, not here.
 */

export const PR_DEFAULTS = {
  version: 1,
  target_branch: 'main',
  hotfix: { branch_patterns: ['hotfix/*'], target_patterns: [] as string[] },
  steps: { validate: { runner: 'claude' } },
  validator: { timeout_seconds: 1500, max_diff_bytes: 400000 },
  gate: { require_validation: false, accepted_status: ['pass'] },
  remote: 'origin',
  evidence: { tail_lines: 20 },
  grounding: { min_confidence: 0.5, architect_docs: [] as string[] },
  runners: {} as Record<string, unknown>,
};

/** Only the shared file (or the default) decides these; any other layer is ignored with F2. */
export const LOCKED_KEYS = [
  'pr.gate.modes', 'pr.target_branch', 'pr.remote', 'pr.hotfix.branch_patterns', 'pr.hotfix.target_patterns',
  'pr.gate.accepted_status', 'pr.grounding.min_confidence', 'pr.grounding.architect_docs',
];
/** Another layer may turn these on, never off. */
export const STRICTER_ONLY_KEYS = ['pr.gate.require_validation'];
/** Used from any layer, but listed by F2 and recorded as an override when not from shared. */
export const LISTED_PREFIXES = ['pr.runners.', 'pr.steps.', 'agents.launchers.'];

export type KeyPolicy = 'locked' | 'stricter_only' | 'listed' | 'normal';

const under = (key: string, prefix: string): boolean => key === prefix || key.startsWith(`${prefix}.`);

export function policyOf(key: string): KeyPolicy {
  if (LOCKED_KEYS.some(p => under(key, p))) return 'locked';
  if (STRICTER_ONLY_KEYS.includes(key)) return 'stricter_only';
  if (LISTED_PREFIXES.some(p => key.startsWith(p))) return 'listed';
  return 'normal';
}

/** The key an override is reported under: `pr.runners.<name>`, `pr.steps.<step>.<k>`, `agents.launchers.<family>`. */
export function overrideKeyOf(key: string): string {
  if (key.startsWith('pr.runners.') || key.startsWith('agents.launchers.')) return key.split('.').slice(0, 3).join('.');
  return key;
}
```

- [ ] **Step 4: Implement `src/pr/settings.ts` (layers, merge, F2; F1/F3 come in A5)**

```ts
/**
 * Layered settings (spec 5, D19): a neutral KG mechanism, the PR flow is its first user.
 * Precedence: default < user < shared < local < env (KG_SETTINGS) < flag, except locked
 * keys (shared or default only) and stricter-only keys (only ever turned on).
 */
import { existsSync, readFileSync } from 'fs';
import { homedir } from 'os';
import { join } from 'path';
import { PR_DEFAULTS, policyOf, overrideKeyOf } from './config.js';

export type Layer = 'default' | 'user' | 'shared' | 'local' | 'env' | 'flag';
const ORDER: Layer[] = ['default', 'user', 'shared', 'local', 'env', 'flag'];

export const SOURCE_OF: Record<Layer, string> = {
  default: 'built-in default',
  user: '~/.knowledge-graph/knowledge.json',
  shared: '.knowledge-graph/settings.json',
  local: '.knowledge-graph/settings.local.json',
  env: 'KG_SETTINGS',
  flag: 'command flag',
};

export interface SettingsFinding { rule: 'F1' | 'F2' | 'F3'; source: string; key: string; message: string; fatal: boolean }

export interface LoadedSettings {
  /** Effective values: `{ pr: {...}, agents: {...} }`. */
  values: Record<string, unknown>;
  /** Dotted leaf key -> the layer its effective value came from. */
  layerOf: Record<string, Layer>;
  /** The shared file has a `pr` object (spec 5 "Adoption"). */
  adopted: boolean;
  findings: SettingsFinding[];
  overrides: { key: string; layer: Layer }[];
}

export interface LoadOptions {
  /** Folder holding `.knowledge-graph/`; null outside a project (user and default layers only). */
  projectRoot: string | null;
  /** Defaults to ~/.knowledge-graph/knowledge.json, resolved at call time. */
  userFile?: string;
  env?: NodeJS.ProcessEnv;
  /** A command's own flags, in the same shape (`{ pr: { steps: ... } }`). */
  flags?: Record<string, unknown>;
}

/** A settings file or KG_SETTINGS that does not parse: exit 2. */
export class SettingsError extends Error {}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

function readLayerFile(path: string, label: string): Obj | null {
  if (!existsSync(path)) return null;
  let v: unknown;
  try { v = JSON.parse(readFileSync(path, 'utf-8')); } catch (e) { throw new SettingsError(`${label}: does not parse: ${(e as Error).message}`); }
  if (!isObj(v)) throw new SettingsError(`${label}: is not a JSON object`);
  return v;
}

/** Only the `agents` and `pr` sections are settings (the user file holds other config). */
function sections(o: Obj | null): Obj {
  const r: Obj = {};
  if (o && isObj(o.pr)) r.pr = o.pr;
  if (o && isObj(o.agents)) r.agents = o.agents;
  return r;
}

/** Dotted leaves; arrays and scalars are leaves; empty objects produce no leaf. */
export function flatten(o: unknown, prefix = '', acc: Map<string, unknown> = new Map()): Map<string, unknown> {
  if (isObj(o)) { for (const [k, v] of Object.entries(o)) flatten(v, prefix ? `${prefix}.${k}` : k, acc); }
  else if (prefix) acc.set(prefix, o);
  return acc;
}

function unflatten(leaves: Map<string, unknown>): Obj {
  const root: Obj = {};
  for (const [key, value] of leaves) {
    const parts = key.split('.');
    let cur: Obj = root;
    for (const p of parts.slice(0, -1)) { if (!isObj(cur[p])) cur[p] = {}; cur = cur[p] as Obj; }
    cur[parts[parts.length - 1]] = value;
  }
  return root;
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

function readLayers(opts: LoadOptions): { maps: Record<Layer, Map<string, unknown>>; raw: Record<Layer, Obj> } {
  const userFile = opts.userFile ?? join(homedir(), '.knowledge-graph', 'knowledge.json');
  const env = opts.env ?? process.env;
  const raw: Record<Layer, Obj> = {
    default: { pr: PR_DEFAULTS },
    user: sections(readLayerFile(userFile, SOURCE_OF.user)),
    shared: opts.projectRoot ? sections(readLayerFile(join(opts.projectRoot, '.knowledge-graph', 'settings.json'), SOURCE_OF.shared)) : {},
    local: opts.projectRoot ? sections(readLayerFile(join(opts.projectRoot, '.knowledge-graph', 'settings.local.json'), SOURCE_OF.local)) : {},
    env: {},
    flag: sections(opts.flags ?? null),
  };
  if (env.KG_SETTINGS) {
    let v: unknown;
    try { v = JSON.parse(env.KG_SETTINGS); } catch (e) { throw new SettingsError(`KG_SETTINGS: does not parse: ${(e as Error).message}`); }
    if (!isObj(v)) throw new SettingsError('KG_SETTINGS: is not a JSON object');
    raw.env = sections(v);
  }
  const maps = Object.fromEntries(ORDER.map(l => [l, flatten(raw[l])])) as Record<Layer, Map<string, unknown>>;
  return { maps, raw };
}

function f2Ignored(layer: Layer, key: string, v: unknown, team: unknown): SettingsFinding {
  return {
    rule: 'F2', source: SOURCE_OF[layer], key, fatal: false,
    message: `F2 ${SOURCE_OF[layer]}: ${key} ${JSON.stringify(v)} differs from the team's ${team === undefined ? 'unset' : JSON.stringify(team)}; ignored | fix: remove ${key} from ${SOURCE_OF[layer]}`,
  };
}

export function loadSettings(opts: LoadOptions): LoadedSettings {
  const { maps, raw } = readLayers(opts);
  const findings: SettingsFinding[] = [];
  const overrides: { key: string; layer: Layer }[] = [];
  const effective = new Map<string, unknown>();
  const layerOf: Record<string, Layer> = {};
  const allKeys = new Set<string>();
  for (const l of ORDER) for (const k of maps[l].keys()) allKeys.add(k);

  for (const key of [...allKeys].sort()) {
    const policy = policyOf(key);
    const teamLayer: Layer | null = maps.shared.has(key) ? 'shared' : maps.default.has(key) ? 'default' : null;
    const teamValue = teamLayer ? maps[teamLayer].get(key) : undefined;
    let winner: Layer | null = teamLayer;
    let value = teamValue;
    for (const l of ORDER) {
      if (l === 'default' || l === 'shared' || !maps[l].has(key)) continue;
      const v = maps[l].get(key);
      if (policy === 'locked') {
        if (!same(v, teamValue)) findings.push(f2Ignored(l, key, v, teamValue));
        continue;
      }
      if (policy === 'stricter_only') {
        if (v === true || same(v, value)) { winner = l; value = v; } else findings.push(f2Ignored(l, key, v, value));
        continue;
      }
      winner = l; value = v;
    }
    if (winner === null) continue;
    effective.set(key, value);
    layerOf[key] = winner;
    if (policy === 'listed' && winner !== 'shared' && winner !== 'default') {
      const okey = overrideKeyOf(key);
      if (!overrides.some(o => o.key === okey && o.layer === winner)) {
        overrides.push({ key: okey, layer: winner });
        findings.push({
          rule: 'F2', source: SOURCE_OF[winner], key: okey, fatal: false,
          message: `F2 ${SOURCE_OF[winner]}: ${key} = ${JSON.stringify(value)} (not the team's ${teamValue === undefined ? 'unset' : JSON.stringify(teamValue)}); used, and recorded in the verdict`,
        });
      }
    }
  }
  return { values: unflatten(effective), layerOf, adopted: isObj(raw.shared.pr), findings, overrides };
}

/** Read an effective value by dotted key (`pr.gate.require_validation`). */
export function getSetting(s: LoadedSettings, key: string): unknown {
  let cur: unknown = s.values;
  for (const p of key.split('.')) { if (!isObj(cur)) return undefined; cur = cur[p]; }
  return cur;
}
```

`getSetting(s, 'pr.gate.modes')` is `undefined` unless the shared file sets it; callers fall back to the template set's `modes` (task B3, `effectiveModes`).

- [ ] **Step 5: Run test and type check**

Run: `npx tsx scripts/pr-settings-test.ts && npx tsc --noEmit -p .`
Expected: `📊 Results: 22 passed, 0 failed`, tsc silent.

**Done when:** step 5 succeeds.

---

### Task A5: F1 (launcher in the shared file) and F3 (secret-looking values)

Spec 5.0 table. F1 and F3 are fatal (exit 2) for every command that loads settings. F4 is not built (sub-project 4); the test asserts that `agents.launchers.codex = ["ccs","codex"]` gives no fatal finding in this build. F1's fix line names the file to move the key to (`kg settings set/unset` are deferred).

**Files:**
- Modify: `src/pr/settings.ts` (add `keyWords`, `walk`, `checkFatal`; call `checkFatal` in `loadSettings`)
- Modify (test): `scripts/pr-settings-test.ts` (append inside the `try`, after the last assertion)

**Depends on:** A4. **Parallel:** no (same files as A4).

- [ ] **Step 1: Append the failing tests** inside the `try` of `scripts/pr-settings-test.ts`:

```ts
  // F1: a launcher in the shared file
  files({ shared: { pr: {}, agents: { launchers: { claude: ['ccs', 'claude'] } } } });
  s = load();
  assert(s.findings.some(f => f.rule === 'F1' && f.fatal && f.source === '.knowledge-graph/settings.json'), 'F1: agents.launchers in the shared file is fatal');
  files({ shared: { pr: {} }, user: { agents: { launchers: { claude: ['ccs', 'claude'] } } } });
  assert(!load().findings.some(f => f.rule === 'F1'), 'F1: a launcher in the user file is fine');
  files({ shared: { pr: {} }, user: { agents: { launchers: { codex: ['ccs', 'codex'] } } } });
  assert(!load().findings.some(f => f.fatal), 'F4 is not built in sub-project 2: a ccs codex launcher is not refused');

  // F3: secrets, in any layer
  const secretCases: Array<[string, Parameters<typeof files>[0]]> = [
    ['sk- value in local', { shared: { pr: {} }, local: { pr: { runners: { x: { args: ['--model', 'sk-test123'] } } } } }],
    ['AIza value in user', { shared: { pr: {} }, user: { pr: { runners: { x: { model: 'AIzaSyAbc' } } } } }],
    ['eyJ value in shared', { shared: { pr: { runners: { x: { model: 'eyJhbGciOi' } } } } }],
    ['key named api_token', { shared: { pr: {} }, local: { pr: { runners: { x: { api_token: 'abc' } } } } }],
  ];
  for (const [name, layerFiles] of secretCases) {
    files(layerFiles);
    assert(load().findings.some(f => f.rule === 'F3' && f.fatal), `F3: ${name}`);
  }
  files({ shared: { pr: {} }, local: { pr: { runners: { x: { max_tokens: 100 } } } } });
  assert(!load().findings.some(f => f.rule === 'F3'), 'F3: a key named max_tokens is not a secret');
  files({ shared: { pr: { runners: { x: { credential_env: 'my key' } } } } });
  assert(load().findings.some(f => f.rule === 'F3' && f.key.endsWith('credential_env')), 'F3: credential_env must be a variable name');
  files({ shared: { pr: { runners: { x: { credential_env: 'ANTHROPIC_API_KEY' } } } } });
  assert(!load().findings.some(f => f.rule === 'F3'), 'F3: credential_env ANTHROPIC_API_KEY passes');
  files({ shared: { pr: {} } });
  const f3 = load({ env: { KG_SETTINGS: JSON.stringify({ pr: { runners: { y: { args: ['a', 'ghp_x'] } } } }) } }).findings.find(f => f.rule === 'F3');
  assert(f3?.message.startsWith('F3 KG_SETTINGS: pr.runners.y.args[1] looks like a secret') === true, 'F3 is checked in KG_SETTINGS and names the array element', f3?.message);
```

- [ ] **Step 2: Run, see the new assertions fail**

Run: `npx tsx scripts/pr-settings-test.ts`
Expected: the F1 and F3 assertions FAIL (no such findings yet); the A4 assertions still pass.

- [ ] **Step 3: Implement in `src/pr/settings.ts`**

Add below `f2Ignored`:

```ts
const SECRET_PREFIXES = ['sk-', 'ghp_', 'github_pat_', 'glpat-', 'xoxb-', 'AKIA', 'AIza', 'eyJ'];
const SECRET_WORDS = new Set(['key', 'token', 'secret', 'password']);
const ENV_NAME = /^[A-Z][A-Z0-9_]*$/;

/** Words of a key, split at `_`, `-` and case changes: `api_token` -> api, token; `maxTokens` -> max, tokens. */
export function keyWords(key: string): string[] {
  return key.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().split(/[_-]+/).filter(Boolean);
}

/** Walk one layer's sections, arrays included: `[path, keyName, value]` per leaf. */
function* walk(o: unknown, path: string, keyName: string): Generator<[string, string, unknown]> {
  if (Array.isArray(o)) { for (let i = 0; i < o.length; i++) yield* walk(o[i], `${path}[${i}]`, keyName); return; }
  if (isObj(o)) { for (const [k, v] of Object.entries(o)) yield* walk(v, path ? `${path}.${k}` : k, k); return; }
  yield [path, keyName, o];
}

/** F1 and F3 (both fatal). Every layer but the built-in one. */
function checkFatal(raw: Record<Layer, Obj>): SettingsFinding[] {
  const found: SettingsFinding[] = [];
  const sharedAgents = raw.shared.agents;
  if (isObj(sharedAgents) && 'launchers' in sharedAgents) {
    found.push({
      rule: 'F1', source: SOURCE_OF.shared, key: 'agents.launchers', fatal: true,
      message: `F1 ${SOURCE_OF.shared}: agents.launchers is a per-machine setting | fix: move agents.launchers to ${SOURCE_OF.user} (or ${SOURCE_OF.local})`,
    });
  }
  for (const layer of ORDER) {
    if (layer === 'default') continue;
    for (const [path, keyName, value] of walk(raw[layer], '', '')) {
      const segments = path.replace(/\[\d+\]/g, '').split('.');
      const badKey = segments.some(seg => keyWords(seg).some(w => SECRET_WORDS.has(w)));
      const badValue = typeof value === 'string' && SECRET_PREFIXES.some(p => value.startsWith(p));
      if (badKey || badValue) {
        found.push({
          rule: 'F3', source: SOURCE_OF[layer], key: path, fatal: true,
          message: `F3 ${SOURCE_OF[layer]}: ${path} looks like a secret; settings name environment variables, never hold keys | fix: put it in an environment variable and name it in credential_env`,
        });
      } else if (keyName === 'credential_env' && (typeof value !== 'string' || !ENV_NAME.test(value))) {
        found.push({
          rule: 'F3', source: SOURCE_OF[layer], key: path, fatal: true,
          message: `F3 ${SOURCE_OF[layer]}: ${path} must be an environment variable name (^[A-Z][A-Z0-9_]*$) | fix: name the variable that holds the credential`,
        });
      }
    }
  }
  return found;
}
```

In `loadSettings`, change `const findings: SettingsFinding[] = [];` to `const findings: SettingsFinding[] = checkFatal(raw);`.

The key check splits each path segment into words, so `credential_env` (`credential`, `env`) and `max_tokens` (`max`, `tokens`) pass, `api_token` (`api`, `token`) fails.

- [ ] **Step 4: Run test and type check**

Run: `npx tsx scripts/pr-settings-test.ts && npx tsc --noEmit -p .`
Expected: `0 failed`, tsc silent.

**Done when:** step 4 succeeds.

---

### Task A6: `kg settings show`, deferred `set` / `unset`, the `.gitignore` entry, minimal `kg pr setup`, the adoption guard

Spec 4.2 step 1, 5 ("Adoption", "Setting a key"), 3.2 (M02 row). `ensureGitignoreEntries(targetDir)` already exists, is exported (`src/project.ts:102`) and is called by `initProject` (`src/project.ts:205`), with its test `scripts/init-gitignore-test.ts`; only the new entry is added. `kg pr setup` is step 1 of spec 4.2 only (index, "cannot be built as written" item 1); sub-project 3 extends `src/pr/setup.ts`.

**Files:**
- Modify: `src/project.ts` (the `requiredEntries` array inside `ensureGitignoreEntries`, lines 111-120)
- Create: `src/pr/setup.ts`
- Modify: `src/pr/cli.ts` under the CLI lock (handlers `pr setup`, `settings show|set|unset`; exported helpers `loadProjectSettings`, `requireAdopted`)
- Modify (tests): `scripts/init-gitignore-test.ts`, `scripts/pr-settings-test.ts`

**Depends on:** A5, A2 (TR1's `discoverProject` confirmed, `startDir`), A3 (`scripts/fixtures/pr-git.ts`). **Parallel:** beside lanes hash, modules, templates (CLI lock).

- [ ] **Step 1: Failing test for the ignore entry**: in `scripts/init-gitignore-test.ts`, inside the `try`, after block D:

```ts
  // E. the PR flow's local settings file is ignored; the shared one stays tracked.
  assert(read(b).includes('.knowledge-graph/settings.local.json'), 'E: settings.local.json is in the entries');
  assert(ignored('.knowledge-graph/settings.local.json'), 'E: git ignores settings.local.json');
  assert(!ignored('.knowledge-graph/settings.json'), 'E: settings.json stays tracked');
```

Run: `npx tsx scripts/init-gitignore-test.ts`
Expected: FAIL on the first two E assertions.

- [ ] **Step 2: Add the entry** in `src/project.ts`, in `requiredEntries`, after `'.knowledge-graph/sync/manifest.json',`:

```ts
    '.knowledge-graph/settings.local.json',
```

Run: `npx tsx scripts/init-gitignore-test.ts`
Expected: `0 failed`.

- [ ] **Step 3: Failing CLI tests**: in `scripts/pr-settings-test.ts` add to the imports at the top:

```ts
import { spawnSync } from 'child_process';
import { readFileSync, existsSync } from 'fs';
import { makeRepo } from './fixtures/pr-git.js';
```

and, after the existing `finally { ... }` block and before the results line, this block:

```ts
// --- CLI: kg settings show / set / unset, kg pr setup, adoption (spawned from source through tsx)
{
  const REPO = new URL('..', import.meta.url).pathname;
  const TSX = join(REPO, 'node_modules', '.bin', 'tsx');
  const CLI = join(REPO, 'src', 'cli.ts');
  const r = makeRepo('kg-pr-setup-');
  const home = join(r.tmp, 'home');
  mkdirSync(join(home, '.knowledge-graph'), { recursive: true });
  mkdirSync(join(r.root, '.knowledge-graph'), { recursive: true });
  writeFileSync(join(r.root, '.knowledge-graph', 'config.json'), JSON.stringify({ project_id: 'p', project_name: 'p' }));
  const env = { ...process.env, HOME: home, KG_SETTINGS: '', CLAUDE_PROJECT_DIR: '' };
  const kgc = (args: string[]) => {
    const x = spawnSync(TSX, [CLI, ...args], { cwd: r.root, env, encoding: 'utf-8' });
    return { status: x.status, out: x.stdout ?? '', errOut: x.stderr ?? '' };
  };
  try {
    const s1 = kgc(['pr', 'setup']);
    assert(s1.status === 0, 'kg pr setup exits 0', s1.errOut);
    const shared = JSON.parse(readFileSync(join(r.root, '.knowledge-graph', 'settings.json'), 'utf-8'));
    assert(shared.pr?.target_branch === 'main' && shared.pr?.gate?.require_validation === false, 'setup writes the pr section with the defaults');
    shared.pr.remote = 'upstream';
    writeFileSync(join(r.root, '.knowledge-graph', 'settings.json'), JSON.stringify(shared, null, 2));
    kgc(['pr', 'setup']);
    const again = JSON.parse(readFileSync(join(r.root, '.knowledge-graph', 'settings.json'), 'utf-8'));
    assert(again.pr.remote === 'upstream', 'a second setup keeps an existing pr section');
    const gi = readFileSync(join(r.root, '.gitignore'), 'utf-8');
    assert(gi.split('.knowledge-graph/settings.local.json').length === 2, 'setup run twice writes the ignore line once');
    assert(!existsSync(join(r.root, '.knowledge-graph', 'settings.local.json')), 'setup creates no local file');

    writeFileSync(join(r.root, '.knowledge-graph', 'settings.local.json'), JSON.stringify({ pr: { evidence: { tail_lines: 5 } } }));
    const show = kgc(['settings', 'show', '--json']);
    const rows = JSON.parse(show.out).settings as Array<{ key: string; value: unknown; layer: string }>;
    assert(rows.find(x => x.key === 'pr.evidence.tail_lines')?.layer === 'local', 'settings show --json: a local key');
    assert(rows.find(x => x.key === 'pr.remote')?.layer === 'shared', 'settings show --json: a shared key');
    assert(rows.length > 10 && rows.every(x => typeof x.layer === 'string' && x.layer.length > 0), 'settings show --json names the layer of every key');
    const text = kgc(['settings', 'show']);
    assert(text.status === 0 && text.out.includes('pr.evidence.tail_lines = 5  (local)'), 'settings show prints "key = value  (layer)"', text.out);
    const set = kgc(['settings', 'set', 'pr.remote', '"x"']);
    assert(set.status === 2 && set.errOut.includes('deferred'), 'kg settings set is deferred (exit 2)');
    const uns = kgc(['settings', 'unset', 'pr.remote']);
    assert(uns.status === 2 && uns.errOut.includes('deferred'), 'kg settings unset is deferred (exit 2)');
    writeFileSync(join(r.root, '.knowledge-graph', 'settings.json'), JSON.stringify({ pr: {}, agents: { launchers: { claude: ['ccs', 'claude'] } } }));
    const f1 = kgc(['settings', 'show']);
    assert(f1.status === 2 && f1.errOut.includes('F1 .knowledge-graph/settings.json'), 'F1 makes settings show exit 2 with the F1 line');
  } finally { r.cleanup(); }
}
```

Run: `npx tsx scripts/pr-settings-test.ts`
Expected: FAIL from `kg pr setup exits 0` on (the subcommand is unknown, exit 2).

- [ ] **Step 4: Create `src/pr/setup.ts`**

```ts
/**
 * `kg pr setup` (spec 4.2), step 1 only in sub-project 2: write the shared `pr`
 * section when the shared file has none, and add `.knowledge-graph/settings.local.json`
 * to `.gitignore` through ensureGitignoreEntries. No local file is created.
 * Sub-project 3 adds the skill copy, `--check` and `kg pr remove` here.
 */
import { existsSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { ensureGitignoreEntries } from '../project.js';
import { PR_DEFAULTS } from './config.js';

export interface SetupResult { settingsPath: string; wroteSection: boolean }

export function setupSettings(projectRoot: string): SetupResult {
  const settingsPath = join(projectRoot, '.knowledge-graph', 'settings.json');
  let obj: Record<string, unknown> = {};
  if (existsSync(settingsPath)) {
    const parsed: unknown = JSON.parse(readFileSync(settingsPath, 'utf-8'));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error(`${settingsPath} is not a JSON object`);
    obj = parsed as Record<string, unknown>;
  }
  let wroteSection = false;
  if (!(typeof obj.pr === 'object' && obj.pr !== null)) {
    obj.pr = JSON.parse(JSON.stringify(PR_DEFAULTS));
    writeFileSync(settingsPath, `${JSON.stringify(obj, null, 2)}\n`);
    wroteSection = true;
  }
  ensureGitignoreEntries(projectRoot);
  return { settingsPath, wroteSection };
}
```

- [ ] **Step 5: Add the handlers to `src/pr/cli.ts`** (take `/tmp/kg-prcli.lock`)

Imports at the top:

```ts
import { discoverProject, type ProjectInfo } from '../project.js';
import { loadSettings, SettingsError, type LoadedSettings } from './settings.js';
import { setupSettings } from './setup.js';
```

Above `type Handler`:

```ts
function valueAt(values: Record<string, unknown>, key: string): unknown {
  let cur: unknown = values;
  for (const p of key.split('.')) { if (typeof cur !== 'object' || cur === null) return undefined; cur = (cur as Record<string, unknown>)[p]; }
  return cur;
}

export interface ProjectContext { project: ProjectInfo; settings: LoadedSettings }

/** Load the settings of the project found from the cwd; print F lines; F1/F3 or a parse error -> UsageError (exit 2). */
export function loadProjectSettings(flags?: Record<string, unknown>): { project: ProjectInfo | null; settings: LoadedSettings } {
  const project = discoverProject(startDir());
  let settings: LoadedSettings;
  try {
    settings = loadSettings({ projectRoot: project?.projectDir ?? null, flags });
  } catch (e) {
    if (e instanceof SettingsError) throw new UsageError(e.message);
    throw e;
  }
  for (const f of settings.findings) err(f.message);
  if (settings.findings.some(f => f.fatal)) throw new UsageError('settings refused (see the F lines above)');
  return { project, settings };
}

/** Spec 5 "Adoption": every kg pr command except setup needs a project whose shared file has a pr section. */
export function requireAdopted(flags?: Record<string, unknown>): ProjectContext {
  const { project, settings } = loadProjectSettings(flags);
  if (!project) throw new UsageError('no .knowledge-graph/ up to the git top level | fix: kg init, then kg pr setup');
  if (!settings.adopted) throw new UsageError('this project has not adopted the PR flow (no pr section in .knowledge-graph/settings.json) | fix: kg pr setup');
  return { project, settings };
}
```

Inside `// <pr-commands>`:

```ts
  setup: async (args) => {
    parseFlags(args, {});
    const project = discoverProject(startDir());
    if (!project) throw new UsageError('no .knowledge-graph/ up to the git top level | fix: kg init first');
    const r = setupSettings(project.projectDir);
    out(r.wroteSection ? `wrote the pr section of ${r.settingsPath}` : `${r.settingsPath} already has a pr section; left as it is`);
    out('ignored: .knowledge-graph/settings.local.json');
    return EXIT.OK;
  },
```

Inside `// <settings-commands>`:

```ts
  show: async (args) => {
    const { flags } = parseFlags(args, { json: 'bool' });
    const { settings } = loadProjectSettings();
    const rows = Object.keys(settings.layerOf).sort().map(key => ({ key, value: valueAt(settings.values, key), layer: settings.layerOf[key] }));
    if (flags.json) { out(JSON.stringify({ settings: rows, findings: settings.findings, overrides: settings.overrides }, null, 2)); return EXIT.OK; }
    for (const r of rows) out(`${r.key} = ${JSON.stringify(r.value)}  (${r.layer})`);
    return EXIT.OK;
  },
  set: async () => { throw new UsageError('kg settings set is deferred in this version (spec 16.2); edit the settings file by hand'); },
  unset: async () => { throw new UsageError('kg settings unset is deferred in this version (spec 16.2); edit the settings file by hand'); },
```

- [ ] **Step 6: Run the tests and the type check**

Run: `npx tsx scripts/pr-settings-test.ts && npx tsx scripts/init-gitignore-test.ts && npx tsx scripts/pr-cli-test.ts && npx tsc --noEmit -p .`
Expected: each prints `0 failed`; tsc silent.

**Done when:** step 6 succeeds.

---

### Task A7: `src/pr/bead.ts`: the read path (daemon when healthy and a session id is known, else the sync folder)

Spec 4.1 ("Reading a bead needs no daemon"), 8.3, 15 item 2. Facts checked in the code: the content form is the title, a blank line, the trimmed description, or the title alone (`src/tools/issue.ts:264-266` create, `:334-342` update); a sync chunk file has `content`, `version`, `issue_ref`, `source` (`src/sync/format.ts:11-41`); a tool RPC without a non-blank `client_session_id` is rejected (`src/daemon.ts:481`); `issue_show` (`src/daemon.ts:813`, handler `handleIssueShow`, `src/tools/issue.ts:419`) returns `{issue: {content, version, ...}, linked, attachments}` (`toIssueSummary`, `src/tools/issue.ts:606-616`, plus `content`) and throws `Issue not found: <ref>`; health is `GET /health` -> `{status, project_id}` (pattern of `getDaemonUrl`, `src/cli.ts:2434-2447`). The approval check and the approve call are sub-project 3.

**Files:**
- Create: `src/pr/bead.ts`
- Test: `scripts/pr-bead-test.ts` (its Part A; sub-project 3 appends the rest of spec 14.4)

**Depends on:** A2 (TR1's `ProjectInfo` in `src/project.ts`), A3 (`sha256Hex`). **Parallel:** yes (lane root/bead).

- [ ] **Step 1: Write the failing test** `scripts/pr-bead-test.ts`

```ts
#!/usr/bin/env npx tsx
/**
 * Part A (sub-project 2): reading a bead without starting a daemon (spec 4.1).
 * A fake daemon (node http on 127.0.0.1:0) stands in for the real one. Temp folders only.
 * Run with CLAUDE_CODE_SESSION_ID unset: `CLAUDE_CODE_SESSION_ID= npx tsx scripts/pr-bead-test.ts`.
 */
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { createServer, type Server } from 'http';
import { createHash } from 'crypto';
import { readBead, splitBeadContent } from '../src/pr/bead.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'kg-pr-bead-')));
const kgDir = join(tmp, '.knowledge-graph');
mkdirSync(join(kgDir, 'sync', 'chunks'), { recursive: true });
const project = { kgDir, projectId: 'proj-1' };
const SYNC_CONTENT = 'Bulk export\n\n# Problem\nOne by one today.';
writeFileSync(join(kgDir, 'sync', 'chunks', 'a.json'), JSON.stringify({ sync_id: 'a', version: 3, content: SYNC_CONTENT, issue_ref: 'upcozm-abc1234', category: 'issue', source: 'https://tracker/FT-1' }));
writeFileSync(join(kgDir, 'sync', 'chunks', 'b.json'), JSON.stringify({ sync_id: 'b', version: 1, content: 'ghost', issue_ref: '', category: 'issue' }));
writeFileSync(join(kgDir, 'sync', 'chunks', 'broken.json'), '{ not json');

async function fakeDaemon(handler: (method: string, params: any) => { result?: unknown; error?: { message: string } }, projectId = 'proj-1'): Promise<Server> {
  const server = createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/health') { res.end(JSON.stringify({ status: 'ok', project_id: projectId })); return; }
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => { const m = JSON.parse(body); res.end(JSON.stringify({ jsonrpc: '2.0', id: m.id, ...handler(m.method, m.params) })); });
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', () => r()));
  const addr = server.address();
  writeFileSync(join(kgDir, 'daemon.port'), String(typeof addr === 'object' && addr ? addr.port : 0));
  return server;
}

try {
  const split = splitBeadContent('T\n\nline 1\n\nline 2');
  assert(split.title === 'T' && split.description === 'line 1\n\nline 2', 'splitBeadContent splits at the first blank line');
  assert(splitBeadContent('only title').description === '', 'a bead without description');

  // sync folder, no daemon, no session id
  let r = await readBead(project, 'upcozm-abc1234', '');
  assert(r.bead?.via === 'sync' && r.bead.version === 3 && r.bead.source === 'https://tracker/FT-1', 'read from the sync folder');
  assert(r.bead?.contentSha256 === createHash('sha256').update(SYNC_CONTENT).digest('hex'), 'content hash = sha256 hex of the content');
  assert(r.bead?.title === 'Bulk export' && r.bead.description.startsWith('# Problem'), 'title and description');
  assert(r.info.some(l => l.startsWith('info: bead read from the sync folder')), 'the sync-folder info line is returned');
  assert((await readBead(project, 'upcozm-nope000', '')).bead === null, 'an unknown ref is null; a no-ref chunk and a broken file are skipped');

  // healthy daemon + session id -> through the daemon (its content wins over a lagging sync file)
  const calls: any[] = [];
  let server = await fakeDaemon((method, params) => {
    calls.push({ method, params });
    if (params.issue_ref === 'upcozm-abc1234') return { result: { issue: { issue_ref: 'upcozm-abc1234', title: 'Bulk export', version: 4, content: 'Bulk export\n\nEdited, not yet exported.' }, linked: [], attachments: [] } };
    return { error: { message: `Issue not found: ${params.issue_ref}` } };
  });
  r = await readBead(project, 'upcozm-abc1234', 'sess-1');
  assert(r.bead?.via === 'daemon' && r.bead.version === 4 && r.bead.description === 'Edited, not yet exported.', 'read through a healthy daemon when a session id is known');
  assert(calls[0]?.method === 'issue_show' && calls[0]?.params.client_session_id === 'sess-1', 'issue_show is called with client_session_id');
  assert(r.info.length === 0, 'no info line when read through the daemon');
  assert((await readBead(project, 'upcozm-nope000', 'sess-1')).bead === null, 'daemon "Issue not found" -> null');
  r = await readBead(project, 'upcozm-abc1234', '');
  assert(r.bead?.via === 'sync', 'no session id: the sync folder even with a daemon up');
  server.close();

  // a daemon of another project is not used
  server = await fakeDaemon(() => ({ result: {} }), 'other-project');
  r = await readBead(project, 'upcozm-abc1234', 'sess-1');
  assert(r.bead?.via === 'sync' && r.info.length === 1, 'project_id mismatch: falls back to the sync folder');
  server.close();
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
```

- [ ] **Step 2: Run it, see it fail**

Run: `CLAUDE_CODE_SESSION_ID= npx tsx scripts/pr-bead-test.ts`
Expected: FAIL: `Cannot find module '../src/pr/bead.js'`.

- [ ] **Step 3: Implement `src/pr/bead.ts`**

```ts
/**
 * Read a bead (spec 4.1): through a healthy daemon of THIS project when a session id is
 * known, never starting one; otherwise from `.knowledge-graph/sync/chunks/`, the file
 * whose non-empty issue_ref equals the ref. Sub-project 3 adds the approval here.
 */
import { existsSync, readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { sha256Hex } from './diff-hash.js';
import type { ProjectInfo } from '../project.js';

/** The two fields the read path needs; callers pass the full ProjectInfo of discoverProject. */
export type BeadProject = Pick<ProjectInfo, 'kgDir' | 'projectId'>;

export interface BeadRead {
  ref: string;
  title: string;
  description: string;
  /** The stored content: title, a blank line, the description (or the title alone). */
  content: string;
  version: number;
  /** Lower-case hex SHA-256 of `content` (UTF-8). */
  contentSha256: string;
  /** The chunk's `source` (known from the sync file; '' through the daemon). */
  source: string;
  via: 'daemon' | 'sync';
}

export interface BeadReadResult { bead: BeadRead | null; info: string[] }

export const SYNC_INFO = 'info: bead read from the sync folder; an edit not yet exported is not seen';

export function splitBeadContent(content: string): { title: string; description: string } {
  const sep = content.indexOf('\n\n');
  return sep === -1 ? { title: content, description: '' } : { title: content.slice(0, sep), description: content.slice(sep + 2) };
}

function make(ref: string, content: string, version: number, source: string, via: 'daemon' | 'sync'): BeadRead {
  const { title, description } = splitBeadContent(content);
  return { ref, title, description, content, version, contentSha256: sha256Hex(content), source, via };
}

export function readBeadFromSync(kgDir: string, ref: string): BeadRead | null {
  const dir = join(kgDir, 'sync', 'chunks');
  if (!existsSync(dir)) return null;
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.json')) continue;
    let f: { issue_ref?: unknown; content?: unknown; version?: unknown; source?: unknown };
    try { f = JSON.parse(readFileSync(join(dir, name), 'utf-8')); } catch { continue; }
    if (typeof f.issue_ref === 'string' && f.issue_ref !== '' && f.issue_ref === ref && typeof f.content === 'string') {
      return make(ref, f.content, Number(f.version ?? 0), typeof f.source === 'string' ? f.source : '', 'sync');
    }
  }
  return null;
}

/** undefined = no healthy daemon of this project, or a transport / unexpected error: fall back. */
export async function readBeadFromDaemon(project: BeadProject, ref: string, sessionId: string): Promise<BeadRead | null | undefined> {
  const portFile = join(project.kgDir, 'daemon.port');
  if (!existsSync(portFile)) return undefined;
  const port = parseInt(readFileSync(portFile, 'utf-8').trim(), 10);
  if (!(port > 0)) return undefined;
  const url = `http://127.0.0.1:${port}`;
  try {
    const health = await (await fetch(`${url}/health`, { signal: AbortSignal.timeout(2000) })).json() as { status?: string; project_id?: string };
    if (health.status !== 'ok' || health.project_id !== project.projectId) return undefined;
    const res = await fetch(`${url}/rpc`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'issue_show', params: { issue_ref: ref, client_session_id: sessionId }, id: 1 }),
      signal: AbortSignal.timeout(5000),
    });
    const body = await res.json() as { result?: { issue?: { content?: string; version?: number } }; error?: { message?: string } };
    if (body.error) return /not found/i.test(body.error.message ?? '') ? null : undefined;
    const issue = body.result?.issue;
    if (!issue || typeof issue.content !== 'string') return undefined;
    return make(ref, issue.content, Number(issue.version ?? 0), '', 'daemon');
  } catch {
    return undefined;
  }
}

/** `sessionId` defaults to CLAUDE_CODE_SESSION_ID; pass '' to force the sync folder. */
export async function readBead(project: BeadProject, ref: string, sessionId: string | undefined = process.env.CLAUDE_CODE_SESSION_ID): Promise<BeadReadResult> {
  if (sessionId) {
    const viaDaemon = await readBeadFromDaemon(project, ref, sessionId);
    if (viaDaemon !== undefined) return { bead: viaDaemon, info: [] };
  }
  return { bead: readBeadFromSync(project.kgDir, ref), info: [SYNC_INFO] };
}
```

- [ ] **Step 4: Run test and type check**

Run: `CLAUDE_CODE_SESSION_ID= npx tsx scripts/pr-bead-test.ts && npx tsc --noEmit -p .`
Expected: `📊 Results: 13 passed, 0 failed`, tsc silent.

**Done when:** step 4 succeeds.

---

### Task A8: `src/pr/modules.ts`: map paths to architecture-doc modules; the one glob matcher

Spec 11.1 "Finding the touched modules": read every `M*/module.yaml` under each architecture-docs folder (`grounding.architect_docs`, else every folder under `docs/` that has an `arch-kit.yaml`), take `id`, `name` and the `owns` block list in the form the architect-docs generator writes (see `docs/architect/M09-hooks-goal-and-sessions/module.yaml`: `owns:` followed by `  - "src/cli.ts"` lines; `owns: []` when empty; `!path` excludes, per `docs/architect/_template/module.yaml`), and match each path exactly or by `*` / `**`. Paths are relative to the project root. The same matcher serves the hotfix branch and target patterns (task C1). The `kg pr modules` command is wired in task C2.

**Files:**
- Create: `src/pr/modules.ts`
- Test: `scripts/pr-modules-test.ts`

**Depends on:** A1. **Parallel:** yes (lane modules).

- [ ] **Step 1: Write the failing test** `scripts/pr-modules-test.ts`

```ts
#!/usr/bin/env npx tsx
/** Path -> architecture module mapping (spec 11.1) and the glob matcher. Temp folders only. */
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { architectDocFolders, readModules, mapPaths, globMatch } from '../src/pr/modules.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

assert(globMatch('src/*.ts', 'src/a.ts') && !globMatch('src/*.ts', 'src/x/a.ts'), '* stays inside one folder');
assert(globMatch('lib/**', 'lib/a/b/c.dart') && globMatch('lib/**/x.dart', 'lib/x.dart'), '** crosses folders, **/ may be empty');
assert(globMatch('src/cli.ts', 'src/cli.ts') && !globMatch('src/cli.ts', 'src/cli.tsx'), 'exact paths');
assert(globMatch('hotfix/*', 'hotfix/login') && !globMatch('hotfix/*', 'feat/hotfix/x'), 'branch patterns use the same matcher');
assert(globMatch('origin/env/*', 'origin/env/prod') && !globMatch('origin/env/*', 'origin/main'), 'target patterns written <remote>/<target>');

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'kg-pr-modules-')));
try {
  const arch = join(tmp, 'docs', 'architect');
  mkdirSync(join(arch, 'M01-first-thing', 'decisions'), { recursive: true });
  mkdirSync(join(arch, 'M02-second'), { recursive: true });
  mkdirSync(join(arch, '_template'), { recursive: true });
  mkdirSync(join(tmp, 'docs', 'other'), { recursive: true });
  writeFileSync(join(arch, 'arch-kit.yaml'), 'title: x\n');
  writeFileSync(join(arch, 'M01-first-thing', 'module.yaml'), 'id: M01\nname: "First thing"\nc4_type: component\nowns:\n  - "src/a.ts"\n  - "lib/**"\ndiagrams: []\n');
  writeFileSync(join(arch, 'M02-second', 'module.yaml'), 'id: M02\nname: "Second"\nowns:\n  - "src/b/*.ts"\n  - "!src/b/skip.ts"\n');
  writeFileSync(join(arch, '_template', 'module.yaml'), 'id: M00\nname: "Module name"\nowns: []\n');

  const folders = architectDocFolders(tmp, []);
  assert(folders.join() === 'docs/architect', 'default: every docs/* folder with an arch-kit.yaml', folders.join(','));
  assert(architectDocFolders(tmp, ['docs/other']).join() === 'docs/other', 'configured folders win');

  const mods = readModules(tmp, folders);
  assert(mods.map(m => m.id).join() === 'M01,M02', 'M* folders only (the template is not a module)', mods.map(m => m.id).join());
  assert(mods[0].name === 'First thing' && mods[0].owns.join() === 'src/a.ts,lib/**', 'id, name and owns read from the block list');
  assert(mods[0].moduleYaml === 'docs/architect/M01-first-thing/module.yaml' && mods[0].contractYaml === 'docs/architect/M01-first-thing/contract.yaml' && mods[0].decisionsDir === 'docs/architect/M01-first-thing/decisions/', 'paths of module.yaml, contract.yaml and decisions/');

  const m = mapPaths(mods, ['src/a.ts', 'lib/x/y.dart', 'src/b/c.ts', 'src/b/skip.ts', 'README.md']);
  assert(m.modules.find(x => x.module.id === 'M01')?.paths.join() === 'src/a.ts,lib/x/y.dart', 'M01 gets its paths');
  assert(m.modules.find(x => x.module.id === 'M02')?.paths.join() === 'src/b/c.ts', 'M02 gets its glob path, not the excluded one');
  assert(m.unowned.join() === 'src/b/skip.ts,README.md', 'paths no module owns are listed', m.unowned.join());
  assert(mapPaths(readModules(tmp, []), ['x']).unowned.join() === 'x', 'no architecture docs: every path is unowned');
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
```

- [ ] **Step 2: Run it, see it fail**

Run: `npx tsx scripts/pr-modules-test.ts`
Expected: FAIL: `Cannot find module '../src/pr/modules.js'`.

- [ ] **Step 3: Implement `src/pr/modules.ts`**

```ts
/**
 * Map paths to architecture-doc modules (spec 11.1). No YAML dependency: reads `id`,
 * `name` and the `owns` block list in the form the architect-docs generator writes.
 * Also the one glob matcher of src/pr (owns globs, hotfix branch / target patterns).
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';

export interface ModuleInfo {
  id: string;
  name: string;
  moduleYaml: string;
  contractYaml: string;
  decisionsDir: string;
  owns: string[];
}

export function globToRegExp(glob: string): RegExp {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      if (glob[i + 2] === '/') { re += '(?:.*/)?'; i += 2; } else { re += '.*'; i += 1; }
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

export function globMatch(glob: string, path: string): boolean {
  return globToRegExp(glob).test(path);
}

/** `configured` (relative folders) when non-empty, else every docs/<x>/ holding arch-kit.yaml. */
export function architectDocFolders(root: string, configured: string[]): string[] {
  if (configured.length > 0) return configured;
  const docs = join(root, 'docs');
  if (!existsSync(docs)) return [];
  return readdirSync(docs)
    .filter(n => statSync(join(docs, n)).isDirectory() && existsSync(join(docs, n, 'arch-kit.yaml')))
    .sort()
    .map(n => `docs/${n}`);
}

function scalar(text: string, key: string): string {
  const m = new RegExp(`^${key}:\\s*(.*)$`, 'm').exec(text);
  return m ? m[1].trim().replace(/^"(.*)"$/, '$1') : '';
}

function ownsList(text: string): string[] {
  const lines = text.split('\n');
  const start = lines.findIndex(l => /^owns:/.test(l));
  if (start === -1 || /\[\s*\]/.test(lines[start])) return [];
  const owns: string[] = [];
  for (const l of lines.slice(start + 1)) {
    const m = /^\s+-\s+"?([^"]+?)"?\s*$/.exec(l);
    if (!m) break;
    owns.push(m[1]);
  }
  return owns;
}

export function readModules(root: string, folders: string[]): ModuleInfo[] {
  const mods: ModuleInfo[] = [];
  for (const folder of folders) {
    const abs = join(root, folder);
    if (!existsSync(abs)) continue;
    for (const dir of readdirSync(abs).filter(n => /^M\d+/.test(n)).sort()) {
      const yamlPath = join(abs, dir, 'module.yaml');
      if (!existsSync(yamlPath)) continue;
      const text = readFileSync(yamlPath, 'utf-8');
      const rel = `${folder}/${dir}`;
      mods.push({
        id: scalar(text, 'id'), name: scalar(text, 'name'),
        moduleYaml: `${rel}/module.yaml`, contractYaml: `${rel}/contract.yaml`, decisionsDir: `${rel}/decisions/`,
        owns: ownsList(text),
      });
    }
  }
  return mods;
}

function ownsPath(m: ModuleInfo, path: string): boolean {
  const include = m.owns.filter(g => !g.startsWith('!'));
  const exclude = m.owns.filter(g => g.startsWith('!')).map(g => g.slice(1));
  return include.some(g => globMatch(g, path)) && !exclude.some(g => globMatch(g, path));
}

export function mapPaths(mods: ModuleInfo[], paths: string[]): { modules: { module: ModuleInfo; paths: string[] }[]; unowned: string[] } {
  const result = mods.map(module => ({ module, paths: [] as string[] }));
  const unowned: string[] = [];
  for (const p of paths) {
    const hits = result.filter(r => ownsPath(r.module, p));
    if (hits.length === 0) unowned.push(p);
    for (const h of hits) h.paths.push(p);
  }
  return { modules: result.filter(r => r.paths.length > 0), unowned };
}
```

- [ ] **Step 4: Run test and type check**

Run: `npx tsx scripts/pr-modules-test.ts && npx tsc --noEmit -p .`
Expected: `📊 Results: 14 passed, 0 failed`, tsc silent.

**Done when:** step 4 succeeds.

---

## End of part a

Run from REPO; every line must end in `0 failed`, then `tsc-ok`:

```bash
for t in pr-cli pr-diff-hash pr-settings pr-bead pr-modules init-gitignore; do
  printf '%s: ' $t; CLAUDE_CODE_SESSION_ID= npx tsx scripts/$t-test.ts 2>&1 | tail -1; done
npx tsc --noEmit -p . && echo tsc-ok
```
