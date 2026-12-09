# Team readiness, sub-project 1: one project rule. Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every part of the KG (CLI, MCP server, generated hooks, `kg init`) answers "which project does this folder belong to" with one rule: walk up to the nearest `.knowledge-graph/config.json`, stop after the first folder that holds `.git` (folder or file) or at `/`, and stop with no project on an unparseable config.

**Architecture:** The rule lives in `discoverProject(startDir)` (`src/project.ts`); there is no second TypeScript function, and `ProjectInfo.projectDir` stays "the folder that holds `.knowledge-graph/`". `kg init`'s nested check calls the same function from the target's parent. The CLI starts discovery at `$CLAUDE_PROJECT_DIR` when set (hook processes) else the current folder, and every "project root" path (hooks, settings, skills, session `project_dir`) uses `project.projectDir`. `scripts/setup-hooks.sh` generates one shell helper, `.claude/hooks/kg-lib.sh`, whose `kg_find_dir` implements the same rule, and the five hooks that walk today source it. `scripts/project-root-test.ts` proves TypeScript and shell agree.

**Tech Stack:** TypeScript (ESM, NodeNext), bash + `jq` (generated hooks), `npx tsx` test scripts in the `scripts/*-test.ts` style (temp folders, no Ollama).

**Spec:** `docs/superpowers/specs/2026-12-09-kg-team-readiness-design.md`: section 4 (the rule, callers, limits), 2.4 (code today), 8.1 (`scripts/project-root-test.ts`), 9 item 1 (done-when), 10 O2, O3, O10, O18. Rulings: `2026-12-09-kg-team-readiness-review-round1.md` TR-6 (hooks walk from `$CLAUDE_PROJECT_DIR`), TR-7 (no `kg root` command; parity through `node -e`).

**Out of scope (sub-projects 2-6):** sync rules, `.synced.json`, visible sync problems, `artifacts.json`, `installed.json`, `kg-run.sh`, a shared `.claude/settings.json`, the install command, `kg serve` without a KG answering with no tools (TR-8, sub-project 5). Do not add any of them.

---

## Global rules for every task (read before Task 0)

1. **Load the skill first.** Before writing code, load the skill `andrej-karpathy-skills:karpathy-guidelines` (avoid overcomplication, make surgical changes, state assumptions, define verifiable success criteria). If you have no Skill tool, Read `~/.claude/plugins/cache/karpathy-skills/andrej-karpathy-skills/1.0.0/skills/karpathy-guidelines/SKILL.md`.
2. **Repo root.** Work in `/Users/kiet.phi/Documents/AC_Project/upcoz-mobile/flutter_tools/knowledge-graph` with absolute paths. Its git top level is `flutter_tools/` (a submodule checkout of upcoz-mobile with its own `.git` directory).
3. **KG consult gate.** A PreToolUse hook blocks Edit/Write until an MCP `knowledge_query` ran in the current edit cycle; one query unlocks about one edit. Before each Edit/Write call `knowledge_query` with the topic of the edit (for example `project discovery walk up .git boundary`).
4. **Tests first.** Task 0 writes the whole test and you see it fail; every later task names the assertions it turns green.
5. **Never `console.log` in `src/` code paths that run under the MCP server** (`client.ts`, `daemon.ts`, handlers). `src/cli.ts` command output for `doctor`, `setup-hooks`, `setup-skills` already prints with `console.log` (not the `serve` path): match that.
6. **Build lock.** `npm run build` wipes `dist/` and other sessions build too. Build only through the lock, in one command:
   `until mkdir /tmp/kg-build.lock 2>/dev/null; do sleep 5; done; npm run build; rc=$?; rmdir /tmp/kg-build.lock; exit $rc`
   For a type check without touching `dist/` use `npx tsc --noEmit`.
7. **No deploy, no daemons of the owner.** Do NOT run `bash install.sh` (the spec's "ends with bash install.sh" is overridden: deploy is the coordinator's, later). Do not stop, restart or `kg stop` any running daemon. Tests use temp folders and temp daemons only.
8. **No commit, no push.** Leave every change in the working tree; the coordinator commits. Where the writing-plans format has a "Commit" step this plan says "No commit".
9. **Live data.** Never write under `/Users/kiet.phi/Documents/AC_Project/upcoz-mobile/.knowledge-graph`, nor under `~/.knowledge-graph` (tests set `HOME` and `KG_SESSIONS_DIR` to temp folders).
10. **Temp trees outside the repo.** The new rule stops at `.git`; a test tree containing `.git` must live under `os.tmpdir()`, never inside this repository. Use `realpathSync(mkdtempSync(...))` so node (`process.cwd()`, physical path) and bash (`$PWD`) print the same strings on macOS (`/var` is a symlink to `/private/var`).
11. **Generator, not installed copies.** Hooks change ONLY in `scripts/setup-hooks.sh` (it generates them). Never hand-edit any project's `.claude/hooks/*`.

## What the rule answers in this tree (risk 1, checked on 2026-12-09)

`.git` locations (`find upcoz-mobile -maxdepth 4 -name .git`): `upcoz-mobile/.git` (directory), `upcoz-mobile/flutter_tools/.git` (DIRECTORY: `flutter_tools` is a submodule of upcoz-mobile, `.gitmodules` `path = flutter_tools`, `git rev-parse --show-toplevel` from `knowledge-graph/` prints `.../flutter_tools`), `upcoz-mobile/wt/propaudit-778/.git`. Configs: `upcoz-mobile/.knowledge-graph/config.json`, `flutter_tools/knowledge-graph/.knowledge-graph/config.json` (parses), `wt/propaudit-778/.knowledge-graph/config.json`. `flutter_tools/` has no `.knowledge-graph/`.

| Start folder | Walk | Answer |
|---|---|---|
| `flutter_tools/knowledge-graph/` | config here | `knowledge-graph/` |
| `flutter_tools/knowledge-graph/src` | `src` (none) -> `knowledge-graph` (config) | `knowledge-graph/` |
| `flutter_tools/` | no config, holds `.git` -> stop | none (no longer borrows upcoz-mobile's) |
| `flutter_tools/tools` | `tools` -> `flutter_tools` (`.git`) -> stop | none |
| `upcoz-mobile/lib/...` | up to `upcoz-mobile` (config) | upcoz-mobile |
| `upcoz-mobile/wt/propaudit-778/...` | own config | that worktree |

This matches spec 4's "Consequences in this tree". It follows only because `flutter_tools/.git` exists; the brief's premise "one `.git` at upcoz-mobile's root" is not the case. Spec 4's "upcoz-mobile and its subfolders -> upcoz-mobile" is true except inside `flutter_tools/` (a separate repository) and `wt/propaudit-778/` (its own project).

## Decisions this plan takes (where spec and code disagree)

| # | Decision | Why |
|---|---|---|
| P1 | CLI discovery starts at `process.env.CLAUDE_PROJECT_DIR \|\| process.cwd()` (`cliStartDir()` in `src/cli.ts`) for all 19 `discoverProject(process.cwd())` calls | Spec 4 caller 1 says "no code change", but `kg prime`, `kg context` and `kg goal pre-edit/bind` run as hooks in the session's current folder, which a Bash `cd` moves; they would then read another KG than the MCP server and the shell hooks, which is the split TR-6 fixes. `CLAUDE_PROJECT_DIR` is not set in a Bash tool shell (checked: `echo ${CLAUDE_PROJECT_DIR:-unset}` prints `unset`), so a person's or agent's manual `kg` call still starts at its current folder. |
| P2 | `kg_find_dir` treats a config as found only if it is non-empty and `jq empty` parses it; otherwise it stops with none | Spec says "test -f"; without the parse check the hooks would find a broken config that `discoverProject` refuses, so the consult gate would block while no MCP tool can unlock it. `jq` is already required by every hook. |
| P3 | 8.1's "`kg init` in `repo/sub` without `--force` succeeds" is tested on `repo/mod` (a `.git` FILE, no KG) | In 8.1's own tree `repo/sub` already has a KG, so init there answers "Already initialized". |
| P4 | `initProject`'s nested check is `discoverProject(dirname(target))`, skipped when the target holds `.git` | Same boundary as the rule, no second walk. Behaviour change: an UNPARSEABLE parent config used to be skipped (walk went on); now it ends the walk, so init is allowed. Acceptable: a broken config is "no project" everywhere else too. |
| P5 | `resolveProjectById` (`src/project.ts:265-270`) is left unchanged | With the walk, a registry path whose KG was deleted could resolve to a parent project. It has no caller in `src/` (`grep -rn resolveProjectById src` lists only its definition). Reported, not fixed (surgical). |

## Risk 2: what relied on "CWD only"

- `scripts/activity-log-test.ts` Part B (`:66-76`) creates `.knowledge-graph/` WITHOUT `config.json` and runs the generated hooks with `cwd: projectDir`. After Task 2 the hooks find no project there and write nothing: Task 2 adds a `config.json` and sets `CLAUDE_PROJECT_DIR` in that test's `env`.
- Today's hooks match a `.knowledge-graph` FOLDER, so from any folder under `$HOME` with no project they match `~/.knowledge-graph` (the install folder, no `config.json`) and the activity tracker writes `~/.knowledge-graph/activity.log`. The new rule ends that (it needs `config.json`).
- No existing test runs a CLI command in a subfolder and expects "no project" (`grep -n "cwd" scripts/*-test.ts`: every CLI spawn uses the project folder itself). `goal-test`, `session-test`, `links-format-test` write a real `config.json` and stay green.
- `scripts/migrate-entities.ts`, `mine-entity-aliases.ts`, `cleanup-ghost-issues.ts`, `backfill-bead-edges.ts` call `discoverProject(projectDir)` with a project folder: unchanged answer.
- `currentGitBranch(dir)` (`src/client.ts:265`) reads `.git` in `dir` only; with `project.projectDir` it still prints `''` when the project root is not the git root (this repository), exactly as it did with `process.cwd()` at that folder.

## Risk 3: `kg init` in a subfolder of an existing project

Still refused without `--force`: a target whose parent walk (from `dirname(target)`, up to and including the first folder holding `.git`) finds a parseable project config, i.e. a subfolder of a project in the SAME repository (`repo/plain` in the test), or, outside any git tree, a subfolder of any project up to `/`. Still refused always: a target that already holds a parseable config ("Already initialized", `src/project.ts:132-137`, unchanged). Allowed without `--force`: a target holding its own `.git` (repository root, submodule, linked worktree: `repo/mod`), and a target whose nearest project lies above its repository root (as `flutter_tools/knowledge-graph` under upcoz-mobile). `--force` still allows everything.

## File ownership and order

| Task | Files | Runs after | May run in parallel with |
|---|---|---|---|
| T0 Test first | Create `scripts/project-root-test.ts` | none | none |
| T1 The rule | `src/project.ts` | T0 | none |
| T2 Hook helper | `scripts/setup-hooks.sh`, `scripts/remove-hooks.sh`, `scripts/activity-log-test.ts` | T1 | T3 |
| T3 MCP session record | `src/client.ts` | T1 | T2 |
| T4 CLI callers | `src/cli.ts` (one big file: one task, sequential) | T2, T3 | T5 |
| T5 Docs | `CLAUDE.md`, `docs/mcp-server.md`, `docs/claude-interaction.md`, `docs/hooks-deep-dive.md`, `docs/architect/M02-daemon-host/decisions/D002-a-folder-belongs-to-the-nearest-project-below-its-repository-root.yaml`, `docs/architect/M02-daemon-host/README.md` (generated) | T1 (content), files disjoint from T4 | T4 |
| T6 Final verification | none | all | none |

No new `src/` file is created, so no `owns` entry in `docs/architect` changes (`src/project.ts` is in M02 `owns`; `scripts/setup-hooks.sh`, `scripts/remove-hooks.sh`, `src/cli.ts` in M09; `src/client.ts` in M01; test scripts are not listed in any `owns`). `kg-lib.sh` is generated output, not a source file.

Existing test scripts that must stay green (16): `activity-log`, `build-artifact`, `chunk-id`, `daemon-integration`, `embed-retry`, `envelope`, `goal`, `init-gitignore`, `issue-ghost`, `links-anchor`, `links-format`, `regression`, `self-heal`, `session`, `sync-dataloss`, `sync-gate` (each `scripts/<name>-test.ts`). New: `project-root`.

---

### Task 0: `scripts/project-root-test.ts`, written first and seen failing

**Files:**
- Create: `scripts/project-root-test.ts`

- [ ] **Step 1: Baseline of the existing suite (before any change)**

Run (build through the lock first, so dist matches the tree):
```bash
cd /Users/kiet.phi/Documents/AC_Project/upcoz-mobile/flutter_tools/knowledge-graph
until mkdir /tmp/kg-build.lock 2>/dev/null; do sleep 5; done; npm run build; rc=$?; rmdir /tmp/kg-build.lock; [ $rc -eq 0 ] || echo BUILD FAILED
for t in scripts/*-test.ts; do n=$(basename "$t" .ts); if npx tsx "$t" > "/tmp/tr1-base-$n.log" 2>&1; then echo "PASS $n"; else echo "FAIL $n"; fi; done | tee /tmp/tr1-baseline.txt
```
Expected: 16 lines. Any `FAIL` here is pre-existing (for example `regression` without Ollama/bge-m3): note it in your report; T6 compares against this file.

- [ ] **Step 2: Write the test**

Create `scripts/project-root-test.ts` with exactly this content:

```ts
/**
 * project-root-test: one rule for "which project" (team-readiness spec section 4, test plan 8.1).
 *
 * Part A (source, no build): discoverProject walks up to the nearest .knowledge-graph/config.json,
 *   stops after the first folder holding .git (a folder or a file), and stops with no project on an
 *   unparseable config; kg init's nested check stops at the same .git.
 * Part B (built dist + bash + jq): the generated .claude/hooks/kg-lib.sh kg_find_dir gives the same
 *   answer as the built discoverProject (node -e) from every folder, starts at $CLAUDE_PROJECT_DIR,
 *   and the five hooks of spec 2.4 use it; remove-hooks.sh removes it.
 * Part C (built dist): setup-hooks, setup-skills, doctor, prime and serve run from a subfolder act
 *   on the project root.
 *
 * Run: npx tsx scripts/project-root-test.ts [A|B|C]   (no argument = all; B and C need `npm run build`)
 * Everything lives under one realpath'd temp folder (macOS /var -> /private/var), so node and bash
 * print the same paths. HOME and KG_SESSIONS_DIR point into it: nothing touches ~/.knowledge-graph.
 */
import { spawn, spawnSync } from 'child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const repoRoot = join(fileURLToPath(import.meta.url), '..', '..');
const cliJs = join(repoRoot, 'dist', 'cli.js');
const distProject = join(repoRoot, 'dist', 'project.js');

const root = realpathSync(mkdtempSync(join(tmpdir(), 'kg-project-root-')));
const home = join(root, 'home');
mkdirSync(home, { recursive: true });
// Before src/project.ts loads: initProject writes $HOME/.knowledge-graph/registry.json.
process.env.HOME = home;

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ok   ${name}`); passed++; }
  else { console.error(`  FAIL ${name}${detail ? ` -- ${detail}` : ''}`); failed++; }
}
const rel = (p: string): string => (p ? p.slice(root.length + 1) || '.' : 'none');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function writeConfig(dir: string, name: string): void {
  mkdirSync(join(dir, '.knowledge-graph'), { recursive: true });
  writeFileSync(join(dir, '.knowledge-graph', 'config.json'), JSON.stringify({
    version: 1, project_id: `id-${name}`, project_name: name, created_at: '2026-12-09T00:00:00.000Z',
    daemon: { port_range_start: 0, idle_timeout_ms: 60_000 }, overrides: {},
  }, null, 2) + '\n');
}

/** process.env without the session variables a Claude Code shell may carry; HOME is the temp home. */
function cleanEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v;
  for (const k of ['CLAUDE_PROJECT_DIR', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CODE_MESSAGING_SOCKET', 'TMUX_PANE', 'KG_SESSIONS_DIR']) delete env[k];
  env.HOME = home;
  return env;
}

// The 8.1 tree:
//   outer/.knowledge-graph                  a KG ABOVE the repository: never borrowed
//   outer/repo/.git/ + .knowledge-graph     the project
//   outer/repo/a/.knowledge-graph/          a folder without config.json: not a project
//   outer/repo/a/b
//   outer/repo/sub/.git (a FILE, like a submodule) + its own .knowledge-graph; sub/x
//   outer/repo/c/.git/ (a nested repository, no KG); c/d
//   outer/repo/broken/.knowledge-graph/config.json unparseable; broken/y
//   outer/repo/mod/.git (a FILE, no KG)     kg init there must be allowed
//   outer/repo/plain/                       kg init there must be refused
const outer = join(root, 'outer');
const repo = join(outer, 'repo');
const sub = join(repo, 'sub');
const c = join(repo, 'c');
const broken = join(repo, 'broken');
writeConfig(outer, 'outer');
mkdirSync(join(repo, '.git'), { recursive: true });
writeConfig(repo, 'repo');
mkdirSync(join(repo, 'a', '.knowledge-graph'), { recursive: true });
mkdirSync(join(repo, 'a', 'b'), { recursive: true });
mkdirSync(join(sub, 'x'), { recursive: true });
writeFileSync(join(sub, '.git'), 'gitdir: ../.git/modules/sub\n');
writeConfig(sub, 'sub');
mkdirSync(join(c, '.git'), { recursive: true });
mkdirSync(join(c, 'd'), { recursive: true });
mkdirSync(join(broken, '.knowledge-graph'), { recursive: true });
mkdirSync(join(broken, 'y'), { recursive: true });
writeFileSync(join(broken, '.knowledge-graph', 'config.json'), '{ not json');
mkdirSync(join(repo, 'mod'), { recursive: true });
writeFileSync(join(repo, 'mod', '.git'), 'gitdir: ../.git/modules/mod\n');
mkdirSync(join(repo, 'plain'), { recursive: true });

/** Start folder -> expected project folder ('' = none). Parts A and B assert this same table. */
const TABLE: Array<[string, string]> = [
  [repo, repo],
  [join(repo, 'a', 'b'), repo],   // walks up; a/.knowledge-graph without config.json is skipped
  [sub, sub],
  [join(sub, 'x'), sub],          // the nearest config wins
  [c, ''],                        // c holds .git: the walk stops, repo and outer are not borrowed
  [join(c, 'd'), ''],
  [join(broken, 'y'), ''],        // an unparseable config ends the walk with none
  [outer, outer],
];

const FIVE_HOOKS = [
  'kg-sync-conflict-check.sh',
  'kg-learning-capture-check.sh',
  'kg-activity-tracker.sh',
  'kg-require-consult-before-edit.sh',
  'kg-collect-plan-findings.sh',
];

async function partA(): Promise<void> {
  console.error('\n[Part A] discoverProject and kg init (source)');
  const { discoverProject, initProject } = await import('../src/project.js');
  for (const [from, want] of TABLE) {
    const got = discoverProject(from)?.projectDir ?? '';
    assert(got === want, `A: ${rel(from)} -> ${rel(want)}`, `got ${rel(got)}`);
  }

  const lines: string[] = [];
  const origError = console.error;
  console.error = (...args: unknown[]) => { lines.push(args.map(String).join(' ')); };
  try { discoverProject(join(broken, 'y')); } finally { console.error = origError; }
  assert(lines.some((l) => l.includes('could not parse') && l.includes(broken)), 'A: an unparseable config logs a warning naming it', lines.join(' | '));

  let refused = '';
  try { initProject(join(repo, 'plain')); } catch (e) { refused = e instanceof Error ? e.message : String(e); }
  assert(/parent directory already has/.test(refused) && refused.includes(repo), 'A: kg init in repo/plain without --force is refused (repo is its project)', refused);
  assert(!existsSync(join(repo, 'plain', '.knowledge-graph')), 'A: the refused init wrote nothing');

  let modErr = '';
  try { initProject(join(repo, 'mod')); } catch (e) { modErr = e instanceof Error ? e.message : String(e); }
  assert(modErr === '' && discoverProject(join(repo, 'mod'))?.projectDir === join(repo, 'mod'), 'A: kg init in repo/mod (.git file, like a submodule) succeeds without --force', modErr);

  let forced = '';
  try { initProject(join(repo, 'plain'), undefined, true); } catch (e) { forced = e instanceof Error ? e.message : String(e); }
  assert(forced === '' && existsSync(join(repo, 'plain', '.knowledge-graph', 'config.json')), 'A: --force still allows a nested project', forced);
}

function partB(): void {
  console.error('\n[Part B] kg-lib.sh kg_find_dir vs the built discoverProject (dist + bash + jq)');
  if (!existsSync(distProject)) { assert(false, 'B: dist/project.js exists (run npm run build)'); return; }
  if (spawnSync('jq', ['--version']).status !== 0) { assert(false, 'B: jq is installed (the hooks need it)'); return; }
  const env = cleanEnv();
  const gen = join(root, 'gen');
  mkdirSync(gen, { recursive: true });
  const setup = spawnSync('bash', [join(repoRoot, 'scripts', 'setup-hooks.sh')], { cwd: gen, env: { ...env, PWD: gen }, encoding: 'utf-8' });
  assert(setup.status === 0, 'B: setup-hooks.sh succeeds in a temp folder', (setup.stderr || setup.stdout || '').slice(-300));
  const hooks = join(gen, '.claude', 'hooks');
  const lib = join(hooks, 'kg-lib.sh');
  assert(existsSync(lib), 'B: setup-hooks.sh writes .claude/hooks/kg-lib.sh');
  if (!existsSync(lib)) return;

  const findDir = (cwd: string, projectDir?: string): string => {
    const e: Record<string, string> = { ...env, PWD: cwd };
    if (projectDir) e.CLAUDE_PROJECT_DIR = projectDir;
    return (spawnSync('bash', ['-c', '. "$1"; kg_find_dir', 'kg-lib', lib], { cwd, env: e, encoding: 'utf-8' }).stdout ?? '').trim();
  };
  const nodeFind = (from: string): string =>
    (spawnSync(process.execPath, ['-e',
      `import(${JSON.stringify(pathToFileURL(distProject).href)}).then((m) => { const p = m.discoverProject(process.argv[1]); console.log(p ? p.projectDir : ''); })`,
      from], { env, encoding: 'utf-8' }).stdout ?? '').trim();

  for (const [from, want] of TABLE) {
    const sh = findDir(from);
    const js = nodeFind(from);
    assert(sh === want && js === want, `B: ${rel(from)} -> ${rel(want)} in kg_find_dir and discoverProject`, `kg_find_dir ${rel(sh)}, discoverProject ${rel(js)}`);
  }
  assert(findDir(join(sub, 'x'), repo) === repo, 'B: kg_find_dir starts at $CLAUDE_PROJECT_DIR (repo), not $PWD (repo/sub/x)');

  for (const h of FIVE_HOOKS) {
    const body = readFileSync(join(hooks, h), 'utf-8');
    assert(body.includes('kg-lib.sh') && body.includes('kg_find_dir') && !body.includes('CHECK_DIR='), `B: ${h} sources kg-lib.sh and keeps no walk of its own`);
  }

  const gate = (cwd: string, projectDir?: string): number | null => {
    const e: Record<string, string> = { ...env, PWD: cwd };
    if (projectDir) e.CLAUDE_PROJECT_DIR = projectDir;
    return spawnSync('bash', [join(hooks, 'kg-require-consult-before-edit.sh')], {
      cwd, env: e, encoding: 'utf-8',
      input: JSON.stringify({ session_id: `pr-root-gate-${process.pid}`, tool_name: 'Edit', tool_input: { file_path: join(cwd, 'x.ts') } }),
    }).status;
  };
  assert(gate(join(c, 'd'), repo) === 2, 'B: consult gate with CLAUDE_PROJECT_DIR=repo blocks an edit after a cd into repo/c/d');
  assert(gate(join(c, 'd')) === 0, 'B: consult gate without CLAUDE_PROJECT_DIR in repo/c/d allows (no project below the .git of c)');

  spawnSync('bash', [join(hooks, 'kg-activity-tracker.sh')], {
    cwd: join(sub, 'x'), env: { ...env, PWD: join(sub, 'x'), CLAUDE_PROJECT_DIR: repo }, encoding: 'utf-8',
    input: JSON.stringify({ session_id: 'pr-root-tracker', tool_name: 'Grep', tool_input: { pattern: 'p', path: '.' } }),
  });
  assert(existsSync(join(repo, '.knowledge-graph', 'activity.log')) && !existsSync(join(sub, '.knowledge-graph', 'activity.log')),
    'B: the activity tracker logs into the CLAUDE_PROJECT_DIR project (repo), not repo/sub');

  const rm = spawnSync('bash', [join(repoRoot, 'scripts', 'remove-hooks.sh')], { cwd: gen, env: { ...env, PWD: gen }, encoding: 'utf-8' });
  assert(rm.status === 0 && !existsSync(lib), 'B: remove-hooks.sh removes kg-lib.sh', (rm.stderr || '').slice(-300));
}

async function partC(): Promise<void> {
  console.error('\n[Part C] the CLI from a subfolder acts on the project root (dist)');
  if (!existsSync(cliJs)) { assert(false, 'C: dist/cli.js exists (run npm run build)'); return; }
  // What install.sh puts in ~/.knowledge-graph, inside the temp HOME.
  mkdirSync(join(home, '.knowledge-graph', 'scripts'), { recursive: true });
  cpSync(join(repoRoot, 'scripts', 'setup-hooks.sh'), join(home, '.knowledge-graph', 'scripts', 'setup-hooks.sh'));
  cpSync(join(repoRoot, 'skills'), join(home, '.knowledge-graph', 'skills'), { recursive: true });
  const sessions = join(root, 'sessions');
  const env = { ...cleanEnv(), KG_SESSIONS_DIR: sessions };
  const ab = join(repo, 'a', 'b');
  const cli = (args: string[], cwd: string, extra: Record<string, string> = {}, input = '') =>
    spawnSync(process.execPath, [cliJs, ...args], { cwd, input, encoding: 'utf-8', env: { ...env, PWD: cwd, ...extra } });
  const session = (id: string): Record<string, unknown> | null => {
    const f = join(sessions, `${id}.json`);
    return existsSync(f) ? JSON.parse(readFileSync(f, 'utf-8')) : null;
  };

  let r = cli(['setup-hooks'], ab);
  assert(r.status === 0 && existsSync(join(repo, '.claude', 'hooks', 'kg-lib.sh')) && !existsSync(join(ab, '.claude')),
    'C: kg setup-hooks from repo/a/b installs into repo/.claude', (r.stderr || r.stdout || '').slice(-300));
  r = cli(['setup-skills'], ab);
  assert(r.status === 0 && existsSync(join(repo, '.claude', 'skills', 'knowledge-graph', 'kg-beads', 'SKILL.md')) && !existsSync(join(ab, '.claude')),
    'C: kg setup-skills from repo/a/b installs into repo/.claude', (r.stderr || r.stdout || '').slice(-300));

  const doctor = (cwd: string): string => cli(['doctor', '--ollama-url', 'http://127.0.0.1:9'], cwd).stdout ?? '';
  const pick = (out: string): string => out.split('\n').filter((l) => /(Hooks|Skills|Life tools|CLI hooks|Gate hooks):/.test(l)).join('\n');
  const fromSub = doctor(ab);
  const fromRoot = doctor(repo);
  assert(/Project: repo\b/.test(fromSub), 'C: kg doctor from repo/a/b finds project repo', fromSub.slice(0, 300));
  assert(/Hooks: (\d+)\/\1 scripts installed/.test(fromSub) && /Skills: 8\/8 installed/.test(fromSub),
    'C: kg doctor from repo/a/b reports the root hooks and skills, not "not installed"', pick(fromSub));
  assert(pick(fromSub) !== '' && pick(fromSub) === pick(fromRoot), 'C: kg doctor prints the same hook and skill lines from repo/a/b and from repo');
  assert(fromSub.includes(`start Claude Code in ${repo}`) && !fromRoot.includes('start Claude Code in'),
    'C: kg doctor from a subfolder says where to start Claude Code, and only there');

  cli(['prime'], join(c, 'd'), { CLAUDE_PROJECT_DIR: repo }, JSON.stringify({ source: 'startup', session_id: 'pr-root-prime-hook' }));
  assert(session('pr-root-prime-hook')?.project_dir === repo,
    'C: kg prime as a hook (CLAUDE_PROJECT_DIR=repo, cwd repo/c/d) records project_dir = repo', JSON.stringify(session('pr-root-prime-hook')));
  cli(['prime'], ab, {}, JSON.stringify({ source: 'startup', session_id: 'pr-root-prime-sub' }));
  assert(session('pr-root-prime-sub')?.project_dir === repo,
    'C: kg prime from repo/a/b records project_dir = repo', JSON.stringify(session('pr-root-prime-sub')));

  // The MCP server started in a subfolder: it used to exit ("Connection closed"); now it runs on repo.
  const child = spawn(process.execPath, [cliJs, 'serve'], {
    cwd: ab, env: { ...env, PWD: ab, CLAUDE_CODE_SESSION_ID: 'pr-root-serve' }, stdio: ['pipe', 'pipe', 'pipe'],
  });
  try {
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline && !session('pr-root-serve')) await sleep(200);
    assert(session('pr-root-serve')?.project_dir === repo,
      'C: kg serve started in repo/a/b runs and records project_dir = repo', JSON.stringify(session('pr-root-serve')));
  } finally {
    child.kill('SIGTERM');
    const portFile = join(repo, '.knowledge-graph', 'daemon.port');
    if (existsSync(portFile)) {
      const port = readFileSync(portFile, 'utf-8').trim();
      await fetch(`http://127.0.0.1:${port}/rpc/shutdown`, { method: 'POST' }).catch(() => {});
      for (let i = 0; i < 50 && existsSync(join(repo, '.knowledge-graph', 'daemon.pid')); i++) await sleep(200);
    }
  }
}

const only = (process.argv[2] ?? 'ABC').toUpperCase();
console.error('=== project-root-test ===');
try {
  if (only.includes('A')) await partA();
  if (only.includes('B')) partB();
  if (only.includes('C')) await partC();
} finally {
  rmSync(root, { recursive: true, force: true });
}
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
```

Assertion counts when green: Part A 13, Part B 20, Part C 9 (42 in all).

- [ ] **Step 3: Run it and see each part fail for the right reason**

Run: `npx tsx scripts/project-root-test.ts A`
Expected: `FAIL A: outer/repo/a/b -> outer/repo -- got none`, `FAIL A: outer/repo/sub/x -> outer/repo/sub -- got none`, `FAIL A: an unparseable config logs a warning naming it`, `FAIL A: kg init in repo/mod ... succeeds without --force` (message "A parent directory already has..."); exit 1.

Run: `npx tsx scripts/project-root-test.ts B`
Expected: `FAIL B: setup-hooks.sh writes .claude/hooks/kg-lib.sh`; exit 1.

Run: `npx tsx scripts/project-root-test.ts C`
Expected: `FAIL C: kg setup-hooks from repo/a/b installs into repo/.claude` and the doctor, prime and serve lines fail (serve waits 20 s: `kg serve` exits with "No .knowledge-graph/ found"); exit 1.

`tsconfig.json` includes only `src/**/*`, so the test is type-checked by tsx at run time only; `npx tsc --noEmit` stays silent.

- [ ] **Step 4: No commit.**

---

### Task 1: the rule in `discoverProject`, and `kg init`'s nested check

**Files:**
- Modify: `src/project.ts:54-83` (`discoverProject`), `src/project.ts:139-163` (nested check in `initProject`)
- Test: `scripts/project-root-test.ts` Part A, `scripts/init-gitignore-test.ts`

Current code, `src/project.ts:54-83`:
```ts
// ============================================================
// Project discovery — check CWD for .knowledge-graph/config.json
// ============================================================

export function discoverProject(startDir: string): ProjectInfo | null {
  const dir = resolve(startDir);
  const configPath = join(dir, KG_DIR_NAME, 'config.json');
  if (existsSync(configPath)) {
    try {
      const config = JSON.parse(readFileSync(configPath, 'utf-8')) as ProjectConfig;
      const kgDir = join(dir, KG_DIR_NAME);
      log(`Discovered project "${config.project_name}" at ${dir}`);
      return {
        ...
      };
    } catch (e) {
      log(`Warning: could not parse ${configPath}:`, e);
      return null;
    }
  }
  return null;
}
```

- [ ] **Step 1: Confirm the failing part**

Run: `npx tsx scripts/project-root-test.ts A` -> the four FAIL lines of Task 0 Step 3.

- [ ] **Step 2: Replace `discoverProject` (lines 54-83) with the walk**

```ts
// ============================================================
// Project discovery — walk up to the nearest .knowledge-graph/config.json, stop at the first .git
// ============================================================

/**
 * The project a folder belongs to (team-readiness spec section 4). Start at `startDir`, walk up,
 * and take the nearest folder that holds `.knowledge-graph/config.json`. Stop after checking the
 * first folder that holds `.git` (a folder or a file: repository root, submodule, linked worktree)
 * or the filesystem root, so a repository never borrows another repository's KG. A config that
 * does not parse is reported and ends the walk with no project: it never falls through to a parent.
 * `projectDir` is always the folder that holds `.knowledge-graph/`.
 * The generated hook helper `kg_find_dir` (scripts/setup-hooks.sh -> .claude/hooks/kg-lib.sh)
 * implements the same rule; scripts/project-root-test.ts checks that both agree.
 */
export function discoverProject(startDir: string): ProjectInfo | null {
  let dir = resolve(startDir);
  for (;;) {
    const configPath = join(dir, KG_DIR_NAME, 'config.json');
    if (existsSync(configPath)) {
      try {
        const config = JSON.parse(readFileSync(configPath, 'utf-8')) as ProjectConfig;
        const kgDir = join(dir, KG_DIR_NAME);
        log(`Discovered project "${config.project_name}" at ${dir}`);
        return {
          projectId: config.project_id,
          projectName: config.project_name,
          projectDir: dir,
          kgDir,
          dbPath: join(kgDir, 'data', 'knowledge'),
          configPath,
          daemonPortFile: join(kgDir, 'daemon.port'),
          daemonPidFile: join(kgDir, 'daemon.pid'),
          config,
        };
      } catch (e) {
        log(`Warning: could not parse ${configPath}:`, e);
        return null;
      }
    }
    if (existsSync(join(dir, '.git'))) return null;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}
```

- [ ] **Step 3: Replace the nested check (lines 139-163)**

Current, `src/project.ts:139-163`:
```ts
  // Check if a parent directory already has a .knowledge-graph/ project
  if (!force) {
    let checkDir = resolve(dirname(resolve(targetDir)));
    while (true) {
      const parentConfig = join(checkDir, KG_DIR_NAME, 'config.json');
      if (existsSync(parentConfig)) {
        try {
          ...
        } catch (e) {
          if (e instanceof Error && e.message.includes('parent directory already has')) throw e;
          // Could not parse parent config, continue checking
        }
      }
      const parent = dirname(checkDir);
      if (parent === checkDir) break;
      checkDir = parent;
    }
  }
```
New:
```ts
  // Refuse a project nested inside another project of the SAME repository. The check is
  // discoverProject from the parent folder, so it stops at the same .git boundary: a target
  // that holds its own .git (repository, submodule, worktree), or whose nearest project lies
  // above its repository root, is allowed without --force.
  if (!force && !existsSync(join(resolve(targetDir), '.git'))) {
    const parent = discoverProject(dirname(resolve(targetDir)));
    if (parent) {
      throw new Error(
        `A parent directory already has a knowledge-graph project:\n` +
        `  Parent: ${parent.projectDir} (project: "${parent.projectName}")\n` +
        `  Target: ${resolve(targetDir)}\n` +
        `Creating a nested .knowledge-graph/ will shadow the parent and cause data confusion.\n` +
        `Use --force to override; kg commands run anywhere inside the parent project already use it.`
      );
    }
  }
```
`readFileSync` and `ProjectConfig` stay used elsewhere in the file; do not touch imports.

- [ ] **Step 4: Run Part A and the init test**

Run: `npx tsx scripts/project-root-test.ts A && npx tsx scripts/init-gitignore-test.ts && npx tsc --noEmit`
Expected: `📊 Results: 13 passed, 0 failed`; init-gitignore `📊 Results: 10 passed, 0 failed` (unchanged); tsc silent.

- [ ] **Step 5: No commit.**

---

### Task 2: `kg-lib.sh` and the five hooks (generator only)

**Files:**
- Modify: `scripts/setup-hooks.sh:16-19` (write the helper), `:109-118`, `:284-293`, `:389-398`, `:796-806`, `:938-948` (the five walks)
- Modify: `scripts/remove-hooks.sh:26-48` (`NEW_HOOKS` list)
- Modify: `scripts/activity-log-test.ts:66-76`
- Test: `scripts/project-root-test.ts` Part B, `scripts/activity-log-test.ts`

- [ ] **Step 1: Build (Task 1 must be in dist for the parity rows) and confirm Part B fails**

Run: `until mkdir /tmp/kg-build.lock 2>/dev/null; do sleep 5; done; npm run build; rc=$?; rmdir /tmp/kg-build.lock; [ $rc -eq 0 ] && npx tsx scripts/project-root-test.ts B`
Expected: `FAIL B: setup-hooks.sh writes .claude/hooks/kg-lib.sh`.

- [ ] **Step 2: Generate the helper**

In `scripts/setup-hooks.sh`, after line 19 (`mkdir -p "$HOOKS_DIR"`) and before the `# Part 1: Hook Scripts` banner, insert:
```bash
# --------------------------------------------------------------------------
# kg-lib.sh — shared helper SOURCED by the hooks that need the project's KG (not a hook).
# kg_find_dir prints the folder that holds .knowledge-graph/, by the same rule as
# discoverProject in src/project.ts: start at $CLAUDE_PROJECT_DIR (the session's start
# folder; a Bash `cd` does not move it), else $PWD; walk up; the first folder with a
# non-empty, parseable .knowledge-graph/config.json wins; stop after the first folder that
# holds .git (a folder or a file) or at /. Prints nothing and returns 1 when there is none.
# --------------------------------------------------------------------------
cat > "$HOOKS_DIR/kg-lib.sh" <<'HOOKEOF'
#!/bin/bash
# Sourced by kg-*.sh hooks; generated by setup-hooks.sh. Same rule as discoverProject (src/project.ts).
kg_find_dir() {
  local dir="${CLAUDE_PROJECT_DIR:-$PWD}"
  while :; do
    if [ -f "$dir/.knowledge-graph/config.json" ]; then
      [ -s "$dir/.knowledge-graph/config.json" ] || return 1
      jq empty "$dir/.knowledge-graph/config.json" >/dev/null 2>&1 || return 1
      printf '%s\n' "$dir"
      return 0
    fi
    [ -e "$dir/.git" ] && return 1
    [ "$dir" = "/" ] && return 1
    dir=$(dirname "$dir")
  done
}
HOOKEOF
```
(`chmod +x "$HOOKS_DIR"/kg-*.sh` at Part 2 also marks it executable; harmless.)

- [ ] **Step 3: Replace the five walks**

Each hook sources the helper with `. "$(dirname "$0")/kg-lib.sh" 2>/dev/null`. The heredocs are quoted (`<<'HOOKEOF'`), so write the lines literally. If the helper is missing (an old partial install), `kg_find_dir` is "command not found", the hook sees no project and stays silent: fail-open, like today's no-KG path.

(a) `kg-sync-conflict-check.sh`, lines 109-118:
```bash
# 1. Find .knowledge-graph/sync/ directory (walk up from CWD)
SYNC_DIR=""
CHECK_DIR="$PWD"
while [ "$CHECK_DIR" != "/" ]; do
  if [ -d "$CHECK_DIR/.knowledge-graph/sync" ]; then
    SYNC_DIR="$CHECK_DIR/.knowledge-graph/sync"
    break
  fi
  CHECK_DIR=$(dirname "$CHECK_DIR")
done
```
becomes:
```bash
# 1. Find the project's .knowledge-graph/sync/ (kg-lib.sh: the same rule as the CLI and the MCP server)
. "$(dirname "$0")/kg-lib.sh" 2>/dev/null
KG_ROOT=$(kg_find_dir 2>/dev/null)
SYNC_DIR=""
[ -n "$KG_ROOT" ] && [ -d "$KG_ROOT/.knowledge-graph/sync" ] && SYNC_DIR="$KG_ROOT/.knowledge-graph/sync"
```
(The following `# No sync directory — nothing to check` / `[ -z "$SYNC_DIR" ] && exit 0` stay.)

(b) `kg-learning-capture-check.sh`, lines 284-293:
```bash
# Locate the .knowledge-graph dir (needed for activity log + research signal).
KG_DIR=""
CHECK_DIR="$PWD"
while [ "$CHECK_DIR" != "/" ]; do
  if [ -d "$CHECK_DIR/.knowledge-graph" ]; then
    KG_DIR="$CHECK_DIR/.knowledge-graph"
    break
  fi
  CHECK_DIR=$(dirname "$CHECK_DIR")
done
```
becomes:
```bash
# Locate the .knowledge-graph dir (needed for activity log + research signal; kg-lib.sh rule).
. "$(dirname "$0")/kg-lib.sh" 2>/dev/null
KG_ROOT=$(kg_find_dir 2>/dev/null)
KG_DIR=""
[ -n "$KG_ROOT" ] && KG_DIR="$KG_ROOT/.knowledge-graph"
```

(c) `kg-activity-tracker.sh`, lines 389-398 (the walk; line 399 `[ -z "$KG_DIR" ] && exit 0` stays):
```bash
# Find .knowledge-graph/ directory (walk up from CWD)
KG_DIR=""
CHECK_DIR="$PWD"
while [ "$CHECK_DIR" != "/" ]; do
  ...
done
```
becomes:
```bash
# Find the project's .knowledge-graph/ (kg-lib.sh: the same rule as the CLI and the MCP server)
. "$(dirname "$0")/kg-lib.sh" 2>/dev/null
KG_ROOT=$(kg_find_dir 2>/dev/null)
KG_DIR=""
[ -n "$KG_ROOT" ] && KG_DIR="$KG_ROOT/.knowledge-graph"
```

(d) `kg-require-consult-before-edit.sh`, lines 796-806:
```bash
# 3. No .knowledge-graph/ in project tree → ALLOW (KG not configured)
CHECK_DIR="$PWD"
KG_FOUND=false
while [ "$CHECK_DIR" != "/" ]; do
  if [ -d "$CHECK_DIR/.knowledge-graph" ]; then
    KG_FOUND=true
    break
  fi
  CHECK_DIR=$(dirname "$CHECK_DIR")
done
[ "$KG_FOUND" = "false" ] && exit 0
```
becomes:
```bash
# 3. No knowledge-graph project for this session → ALLOW (KG not configured; kg-lib.sh rule)
. "$(dirname "$0")/kg-lib.sh" 2>/dev/null
[ -z "$(kg_find_dir 2>/dev/null)" ] && exit 0
```

(e) `kg-collect-plan-findings.sh`, lines 938-948 (same shape as (d), comment `# No .knowledge-graph/ in project tree → ALLOW`) becomes:
```bash
# No knowledge-graph project for this session → ALLOW (kg-lib.sh rule)
. "$(dirname "$0")/kg-lib.sh" 2>/dev/null
[ -z "$(kg_find_dir 2>/dev/null)" ] && exit 0
```

Check: `grep -n 'CHECK_DIR' scripts/setup-hooks.sh` prints nothing.

- [ ] **Step 4: `remove-hooks.sh` knows the helper**

In `scripts/remove-hooks.sh`, in the `NEW_HOOKS=(` list (lines 26-48), add after `"kg-mark-state-used.sh"`:
```bash
  "kg-lib.sh"
```

- [ ] **Step 5: Fix `activity-log-test.ts` Part B (it relied on a folder without `config.json`)**

Current, `scripts/activity-log-test.ts:68-75`:
```ts
    const kgDir = join(projectDir, '.knowledge-graph');
    mkdirSync(kgDir, { recursive: true });
    const setup = spawnSync('bash', [join(__dirname, 'setup-hooks.sh')], { cwd: projectDir, encoding: 'utf-8' });
    ...
    const env = { ...process.env, KG_ACTIVITY_LOG_MAX_BYTES: '300' };
```
New (two changes; the rest stays):
```ts
    const kgDir = join(projectDir, '.knowledge-graph');
    mkdirSync(kgDir, { recursive: true });
    // A real project: the hooks find it through kg-lib.sh's kg_find_dir, which needs config.json.
    writeFileSync(join(kgDir, 'config.json'), JSON.stringify({ version: 1, project_id: 'activity-log-test', project_name: 'activity-log-test' }) + '\n');
    const setup = spawnSync('bash', [join(__dirname, 'setup-hooks.sh')], { cwd: projectDir, encoding: 'utf-8' });
    ...
    const env = { ...process.env, KG_ACTIVITY_LOG_MAX_BYTES: '300', CLAUDE_PROJECT_DIR: projectDir };
```
(`writeFileSync` is already imported at line 14.)

- [ ] **Step 6: Run**

Run: `npx tsx scripts/project-root-test.ts B && npx tsx scripts/activity-log-test.ts && bash -n scripts/setup-hooks.sh && bash -n scripts/remove-hooks.sh`
Expected: `📊 Results: 20 passed, 0 failed`; activity-log-test exits 0 with no FAIL/❌ line; both `bash -n` silent. (Part B reads the scripts from `scripts/`, not `dist/`; only the parity rows need the Task 1 build of Step 1.)

- [ ] **Step 7: No commit.**

---

### Task 3: the MCP server records the project root (parallel with Task 2)

**Files:**
- Modify: `src/client.ts:323-324`
- Test: `scripts/project-root-test.ts` Part C, assertion "kg serve started in repo/a/b ..." (needs only Task 1, this task and a build; Task 4 Step 5 runs it)

Current, `src/client.ts:319-327`:
```ts
    fillSession(sessionId, {
      started_at: new Date().toISOString(),
      status: 'active',
      project_dir: process.cwd(),
      branch: currentGitBranch(process.cwd()),
      parent_id: lead && lead !== sessionId ? lead : '',
      agent_id: mate?.agent_id ?? '',
    });
```

- [ ] **Step 1: Failing check**

Already failing from Task 0 (`C: kg serve started in repo/a/b ...`). Do not build here if Task 2 is building; Task 4 Step 5 runs the whole of Part C.

- [ ] **Step 2: Change the two lines**

```ts
      project_dir: project.projectDir, // the folder that holds .knowledge-graph/, wherever the session started
      branch: currentGitBranch(project.projectDir),
```
(`project: ProjectInfo` is the second parameter of `clientMain`, `src/client.ts:289-293`.)

- [ ] **Step 3: Type check**

Run: `npx tsc --noEmit`
Expected: silent.

- [ ] **Step 4: No commit.**

---

### Task 4: CLI callers in `src/cli.ts` (after Tasks 2 and 3)

**Files:**
- Modify: `src/cli.ts` (line numbers as of commit `f285fe2`; the function names are the anchors)
- Test: `scripts/project-root-test.ts` Part C

- [ ] **Step 1: Failing check**

Build through the lock, then: `npx tsx scripts/project-root-test.ts C`
Expected: FAIL on setup-hooks, setup-skills, doctor and prime lines; the serve line passes once Tasks 1 and 3 are built.

- [ ] **Step 2: Start folder and root helper**

(a) Line 3: `import { join, dirname } from 'path';` -> `import { join, dirname, resolve } from 'path';` (no top-level `resolve` exists in `cli.ts`; `Promise.resolve` is unaffected).

(b) After `function getScriptsDir()` (`:1185-1188`), add:
```ts
/**
 * Folder where project discovery starts. In a hook process Claude Code sets CLAUDE_PROJECT_DIR
 * (the session's start folder, which a Bash `cd` does not move), so `kg prime`, `kg context` and
 * `kg goal` hooks read the same KG as the MCP server and the shell hooks (kg-lib.sh). Elsewhere
 * (a terminal, an agent's Bash call) it is the current folder.
 */
function cliStartDir(): string {
  return process.env.CLAUDE_PROJECT_DIR || process.cwd();
}

/** Root for files that live beside .knowledge-graph/ (hooks, settings, skills); without a project, the current folder, said once. */
function projectRootOrCwd(): string {
  const project = discoverProject(cliStartDir());
  if (project) return project.projectDir;
  console.log(`No knowledge-graph project found from ${process.cwd()} (looked up to the first .git); using this folder.`);
  return process.cwd();
}
```
(Function declarations are hoisted; `runDoctor` at `:335` can call `cliStartDir`.)

(c) Replace all 19 calls (after (b), whose `projectRootOrCwd` already holds one `discoverProject(cliStartDir())`):
```bash
sed -i '' 's/discoverProject(process\.cwd())/discoverProject(cliStartDir())/g' src/cli.ts
grep -c 'discoverProject(cliStartDir())' src/cli.ts   # expect 20 (19 replaced + 1 in projectRootOrCwd)
grep -c 'discoverProject(process.cwd())' src/cli.ts   # expect 0
```
If a count differs, stop and report it.

- [ ] **Step 3: `runDoctor` uses the root**

In `runDoctor` (`:335`), after the project block (`:338-341`) add:
```ts
  // Hooks, settings and skills live beside .knowledge-graph/, not in the folder doctor runs in.
  const root = project?.projectDir ?? process.cwd();
```
Then:
- `:399` `const hooksDir = join(process.cwd(), '.claude', 'hooks');` -> `const hooksDir = join(root, '.claude', 'hooks');`
- `expectedHooks` (`:400-419`): add `'kg-lib.sh',` after `'kg-clear-plan-reviewed-after-exit.sh',`
- `:443` `const settingsFile = join(process.cwd(), '.claude', 'settings.local.json');` -> `join(root, '.claude', 'settings.local.json')`
- `:535` `const skillsDir = join(process.cwd(), '.claude', 'skills', 'knowledge-graph');` -> `join(root, '.claude', 'skills', 'knowledge-graph')`
- The print block `:590-593`:
```ts
  console.log('\nknowledge-graph doctor\n');
  if (project) {
    console.log(`  Project: ${project.projectName}\n`);
  }
```
becomes:
```ts
  console.log('\nknowledge-graph doctor\n');
  if (project) {
    console.log(`  Project: ${project.projectName} (${project.projectDir})\n`);
    if (resolve(process.cwd()) !== project.projectDir) {
      // Claude Code reads .claude/settings*.json only from the session's start folder (spec 4, O10).
      console.log(`  Note: start Claude Code in ${project.projectDir} for the project hooks to load\n`);
    }
  } else {
    console.log(`  Project: none found from ${process.cwd()} (looked up to the first .git); checking this folder\n`);
  }
```

- [ ] **Step 4: Hooks, skills, prime**

- `runSetupHooks`, `:1210-1213` `cwd: process.cwd(),` -> `cwd: projectRootOrCwd(),`
- `runRemoveHooks`, `:1242-1245` `cwd: process.cwd(),` -> `cwd: projectRootOrCwd(),`
- `runSetupSkills`, `:2351` `const targetDir = join(process.cwd(), '.claude', 'skills', 'knowledge-graph');` -> `const targetDir = join(projectRootOrCwd(), '.claude', 'skills', 'knowledge-graph');`
- `runRemoveSkills`, `:2394`: the same replacement.
- `runPrime`, `:1716` `fillSession(sessionId, { started_at: new Date().toISOString(), status: 'active', project_dir: process.cwd() });` -> `project_dir: project?.projectDir ?? process.cwd()` (`project` is discovered at `:1708`, just above).

Leave `runInit` (`:898`, the target is the current folder by design) and `runImportMemoryBank` (`:2915`, a user path relative to the current folder) unchanged. Check: `grep -n 'process.cwd()' src/cli.ts` lists only `:898`-area `runInit`, the two helpers, the doctor root fallback and print lines, the `runPrime` fallback, and `runImportMemoryBank`.

- [ ] **Step 5: Run**

Run: `npx tsc --noEmit`, then build through the lock, then `npx tsx scripts/project-root-test.ts && npx tsx scripts/goal-test.ts && npx tsx scripts/session-test.ts && npx tsx scripts/links-format-test.ts`
Expected: `📊 Results: 42 passed, 0 failed`; the other three exit 0.

- [ ] **Step 6: No commit.**

---

### Task 5: docs (CLAUDE.md, docs/, docs/architect)

**Files:**
- Modify: `CLAUDE.md` (`:129`, `:210`, `:214`, Testing section after `:85`, Key Files after `:846`)
- Modify: `docs/mcp-server.md:97`, `docs/claude-interaction.md:62-88`, `docs/hooks-deep-dive.md:381`, `:740-742`
- Create: `docs/architect/M02-daemon-host/decisions/D002-a-folder-belongs-to-the-nearest-project-below-its-repository-root.yaml`
- Regenerate: `docs/architect/M02-daemon-host/README.md` (by `archdocs gen`, never by hand)

- [ ] **Step 1: CLAUDE.md**

(a) `:129` (Operating Mode), replace `If no \`.knowledge-graph/\` is found, the server exits` with `If no project is found (the start folder or a parent up to the first \`.git\`, see \`discoverProject\` below), the server exits`.

(b) `:210` `- \`discoverProject()\`: checks CWD for \`.knowledge-graph/config.json\`` becomes:
```markdown
- `discoverProject(startDir)`: walks up from `startDir` to the nearest folder holding `.knowledge-graph/config.json`; stops after the first folder holding `.git` (folder or file) or at `/`, so a repository never borrows another repository's KG; an unparseable config ends the walk with no project. `ProjectInfo.projectDir` is always the folder that holds `.knowledge-graph/`. One rule everywhere: every CLI command, `kg serve` (the MCP server, which now starts from any subfolder of a project instead of failing with "Connection closed"), and the generated hooks' `kg_find_dir` (`.claude/hooks/kg-lib.sh`, written by `setup-hooks.sh`). CLI discovery starts at `$CLAUDE_PROJECT_DIR` when set (hook processes), else the current folder; shell hooks the same. Hooks, settings, skills and the session `project_dir` use the project root. Hooks registered in `.claude/settings*.json` still load only for sessions started at the project root (Claude Code's rule); `kg doctor` from a subfolder says so. Test: `scripts/project-root-test.ts`
```
(c) `:214` becomes:
```markdown
- Nested project prevention: `init` refuses a target inside another project of the same repository (`discoverProject` from the target's parent, so it stops at the first `.git`); a target holding its own `.git` (repository, submodule, worktree), or whose nearest project lies above its repository root, is allowed; `--force` overrides
```
(d) Testing section, after the `links-format-test` block (`:84-85`):
```bash

# One project rule — Part A source (discoverProject walk-up, .git stop, kg init); Part B kg-lib.sh
# kg_find_dir vs the built discoverProject (bash + jq); Part C the CLI from a subfolder (doctor,
# setup-hooks/skills, prime, serve). Run `npm run build` first for B and C. Optional argument A|B|C.
npx tsx scripts/project-root-test.ts
```
(e) Key Files, after the `scripts/init-gitignore-test.ts` row (`:846`):
```markdown
| `scripts/project-root-test.ts` | One project rule: `discoverProject` walk-up and `.git` stop, `kg init` nested check, `kg_find_dir` (kg-lib.sh) parity with the built `discoverProject`, CLI from a subfolder (Part B/C need `npm run build`) |
```

- [ ] **Step 2: docs/**

- `docs/mcp-server.md:97` `2. discoverProject(cwd) → find .knowledge-graph/config.json` -> `2. discoverProject(cwd) → walk up to the nearest .knowledge-graph/config.json (stop after the first .git)`.
- `docs/claude-interaction.md:64-67`: the paragraph becomes `When \`cli.ts serve\` starts, it walks up from the current working directory to the nearest folder holding \`.knowledge-graph/config.json\`, stopping after the first folder that holds \`.git\` (or at \`/\`). If none is found, the server exits with an error.`; in the diagram box replace the lines `  │  cwd/   ...`, `  │   └── .knowledge-graph/      │◄── check here only` with `  │  cwd/ → parent/ → ...        │◄── walk up` and `  │  stop after the first .git   │`, keeping the box width.
- `docs/hooks-deep-dive.md:381` `1. Walk up từ CWD tìm \`.knowledge-graph/\` directory` -> `1. Find the project with \`kg_find_dir\` from \`.claude/hooks/kg-lib.sh\` (walk up from \`$CLAUDE_PROJECT_DIR\`, stop after the first \`.git\`)`; `:740-742` `from CWD of project` -> `in the project root (found from the current folder)`, and `(11 files)` -> `(kg-*.sh plus the kg-lib.sh helper)`.
- Then load the repo's `sync-docs` skill (`.claude/skills/sync-docs/SKILL.md`) and apply what its doc map asks for a changed function behaviour in `src/project.ts`, `src/cli.ts`, `src/client.ts` and `scripts/setup-hooks.sh`. Do not change the tool count or anything outside this plan's behaviour.

- [ ] **Step 3: docs/architect decision**

Create `docs/architect/M02-daemon-host/decisions/D002-a-folder-belongs-to-the-nearest-project-below-its-repository-root.yaml`:
```yaml
id: D002
title: "A folder belongs to the nearest project below its repository root"
status: PROPOSED
date: null
decided_by: null
global_ref: null
context: "The CLI checked only the start folder while the hooks walked up to the filesystem root, so the MCP server failed in a subfolder and the hooks borrowed another repository's KG."
options:
  - {id: A, summary: "Check the start folder only", pros: ["no walk"], cons: ["the MCP server fails in a subfolder", "hooks and CLI disagree"]}
  - {id: B, summary: "Walk up to the nearest config and stop after the first .git, in discoverProject and in the hooks' kg_find_dir", pros: ["one rule for CLI, MCP server, hooks and kg init", "a repository never borrows another repository's KG"], cons: ["two implementations (TypeScript, shell) kept equal by a test"]}
chosen: B
consequences: ["An unparseable config ends the walk with no project", "kg init allows a project below its own .git without --force", "Hooks start the walk at CLAUDE_PROJECT_DIR"]
evidence: ["scripts/project-root-test.ts"]
supersedes: null
superseded_by: null
```
Run from the repo root:
```bash
node ~/.claude/skills/architect-docs/scripts/archdocs.mjs gen
node ~/.claude/skills/architect-docs/scripts/archdocs.mjs check
git status --short docs/architect
```
Expected: `archdocs check: 0 violation(s) in docs/architect`; `git status` lists only the new D002 file and `M02-daemon-host/README.md`. If the checker names a gate (for example N4 on the file name), fix that file and re-run; do not touch other modules.

- [ ] **Step 4: No commit.**

---

### Task 6: final verification

**Files:** none.

- [ ] **Step 1: Type check and build**

Run: `npx tsc --noEmit` (silent), then `until mkdir /tmp/kg-build.lock 2>/dev/null; do sleep 5; done; npm run build; rc=$?; rmdir /tmp/kg-build.lock; exit $rc` (exit 0).

- [ ] **Step 2: Every test script (17)**

Run:
```bash
for t in scripts/*-test.ts; do n=$(basename "$t" .ts); if npx tsx "$t" > "/tmp/tr1-final-$n.log" 2>&1; then echo "PASS $n"; else echo "FAIL $n"; fi; done | tee /tmp/tr1-final.txt
diff <(grep -v project-root-test /tmp/tr1-final.txt) /tmp/tr1-baseline.txt && echo "no change against the baseline"
```
Expected: 17 lines, all `PASS` (`PASS project-root-test` included); the diff prints `no change against the baseline`. A test that already failed in the Task 0 baseline is reported with its log tail, not fixed here.

- [ ] **Step 3: Done-when of spec 9 item 1, in this repository (read-only)**

Run (built CLI, not the installed `kg`; doctor only reads, and the folders it would create exist already):
```bash
diff <(node dist/cli.js doctor 2>/dev/null | grep -v 'Note: start Claude Code' | sed 's/ (.*knowledge-graph)$//') \
     <(cd src && node ../dist/cli.js doctor 2>/dev/null | grep -v 'Note: start Claude Code' | sed 's/ (.*knowledge-graph)$//') && echo SAME
(cd src && node ../dist/cli.js doctor 2>/dev/null | grep -E 'Project:|Note:')
(cd .. && node knowledge-graph/dist/cli.js doctor 2>/dev/null | grep 'Project:')
```
Expected: `SAME`; from `src` the lines `Project: knowledge-graph (/Users/.../flutter_tools/knowledge-graph)` and `Note: start Claude Code in /Users/.../flutter_tools/knowledge-graph ...`; from `flutter_tools/` the line `Project: none found from /Users/.../flutter_tools (looked up to the first .git); checking this folder`. (The installed hooks in this repo predate `kg-lib.sh`, so doctor reports `Hooks: 18/19 — missing: kg-lib.sh`; that is expected until the coordinator deploys and re-runs `kg setup-hooks`.)

- [ ] **Step 4: Report** to the coordinator: the 17 PASS lines, the three doctor outputs, the `archdocs check` line, and `git status --short` (expected changed: `src/project.ts`, `src/cli.ts`, `src/client.ts`, `scripts/setup-hooks.sh`, `scripts/remove-hooks.sh`, `scripts/activity-log-test.ts`, `CLAUDE.md`, the three `docs/*.md`, `docs/architect/M02-daemon-host/README.md`; new: `scripts/project-root-test.ts`, the D002 file). No commit.

---

## For the PR-flow sub-project 2 plan

Patch `docs/superpowers/plans/2026-12-09-pr-flow-sub2-a.md` Task A2 as follows; do not create `src/pr/project-root.ts` or `scripts/pr-project-root-test.ts`.

- "The folder that holds `.knowledge-graph/`" is `discoverProject(startDir)?.projectDir`, from `src/project.ts` (`import { discoverProject, type ProjectInfo } from '../project.js';`). Field map from the planned `PrProject`: `root` -> `ProjectInfo.projectDir`, `kgDir` -> `ProjectInfo.kgDir`, `projectId` -> `ProjectInfo.projectId`. Use `ProjectInfo` where the plan uses `PrProject`.
- Start folder: `process.env.CLAUDE_PROJECT_DIR || process.cwd()` (what `cliStartDir()` in `src/cli.ts` returns; if `kg pr` / `kg settings` dispatch inside `src/cli.ts`, call `cliStartDir()` itself).
- `gitTop` has no field: where the flow needs the git top level, keep `gitTopLevel(dir)` (`git -C <dir> rev-parse --show-toplevel`, realpath'd) as a local helper in the diff-hash file. `projectDir` is `path.resolve`d, NOT realpath'd: realpath it before comparing with git output.
- Behaviour differences from `findPrProject`: the walk stops at the first `.git` found on disk (same as the git top level for a repository, a submodule and a worktree); outside any git tree it walks up to `/` instead of checking the start folder only, so A2's case D ("no git, a subfolder finds nothing") no longer holds and must be dropped; an unparseable config gives `null` (not a project with `projectId: ''`).
