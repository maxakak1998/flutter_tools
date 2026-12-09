# PR flow sub-project 4, part b: F4, T7, the runner and the launcher

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**The "Rules for every task" section of part a (`2026-12-09-pr-flow-sub4-a.md`) applies to every task below**: the karpathy-guidelines skill, the consult gate (`kg query` unpiped before each edit cycle), tests first, `npx tsc --noEmit -p .`, the build lock, the CLI locks, marker files `/tmp/kg-sub4/<TASK>.done` (waits wrapped in a subshell), no `console.log` in `src/pr/`, PR5, no commit / install / live KG, no real model call, every new file in its module's `owns`, line numbers as of b3dc953.

Spec: 5.0 (F4), 5.1 (runner config), 5.2 (launcher, `resolveRunnerCommand`, doctor), 5.3 (`runStep`), 6.6 (T7), 14.8 "Launcher". D4: a runner is an existing agent command named in config; D18: the launcher is per machine; D17: `runner.ts` is a thin launcher (resolve, start, kill on timeout), no scheduling, no provider SDK.

---

### Task B1: Rule F4

Spec 5.0: `agents.launchers.codex` and `agents.launchers.gemini` must not start with `ccs` (`ccs codex` / `ccs gemini` start Claude Code on another model, 5.1). Exit 2, like F1 and F3; every command that loads settings applies it (index deviation 10).

**Files:** Modify `src/pr/settings.ts` (`SettingsFinding.rule`, `checkFatal` after the F1 block); Modify `scripts/pr-settings-test.ts`.

**Depends on:** nothing. **Parallel:** lane `runner`, b3.

- [ ] **Step 1: Write the failing test** — in `scripts/pr-settings-test.ts`, insert before the line `} finally {`:

```ts
  // F4 (spec 5.0, 14.8; sub-project 4): a codex or gemini launcher that starts ccs runs Claude Code
  files({ user: { agents: { launchers: { codex: ['ccs', 'codex'] } } } });
  s = load();
  const f4 = s.findings.filter(f => f.rule === 'F4');
  assert(f4.length === 1 && f4[0].fatal && f4[0].message.startsWith('F4 ~/.knowledge-graph/knowledge.json: agents.launchers.codex starts ccs, which runs Claude Code | fix: '), 'F4: agents.launchers.codex = ["ccs","codex"] is refused', JSON.stringify(f4));
  files({ local: { agents: { launchers: { gemini: ['ccs', 'gemini'] } } } });
  assert(load().findings.some(f => f.rule === 'F4' && f.fatal && f.source === '.knowledge-graph/settings.local.json'), 'F4 in the local file too');
  files({ user: { agents: { launchers: { claude: ['ccs', 'claude'], codex: ['codex'] } } } });
  assert(!load().findings.some(f => f.rule === 'F4'), 'F4: ccs for claude and a plain codex launcher are fine');
```

- [ ] **Step 2: Run it; expected FAIL** — `npx tsx scripts/pr-settings-test.ts`: the three F4 assertions fail (no F4 finding).

- [ ] **Step 3: Implement** in `src/pr/settings.ts`: the `rule` union becomes `'F1' | 'F2' | 'F3' | 'F4'`; in `checkFatal`, after the `if (isObj(sharedAgents) && 'launchers' in sharedAgents) { ... }` block:

```ts
  // F4 (spec 5.0; sub-project 4): a ccs profile starts Claude Code on another model, never the codex or gemini program (5.1).
  for (const layer of ORDER) {
    if (layer === 'default') continue;
    const agents = raw[layer].agents;
    const launchers = isObj(agents) ? agents.launchers : undefined;
    if (!isObj(launchers)) continue;
    for (const fam of ['codex', 'gemini']) {
      const v = launchers[fam];
      if (!Array.isArray(v) || v[0] !== 'ccs') continue;
      found.push({
        rule: 'F4', source: SOURCE_OF[layer], key: `agents.launchers.${fam}`, fatal: true,
        message: `F4 ${SOURCE_OF[layer]}: agents.launchers.${fam} starts ccs, which runs Claude Code | fix: remove agents.launchers.${fam} from ${SOURCE_OF[layer]}; add a runner with "command": ["ccs","${fam}"] and the claude runner's args`,
      });
    }
  }
```

and the file's comment line `/** F1 and F3 (both fatal). Every layer but the built-in one. */` becomes `/** F1, F3 and F4 (all fatal). Every layer but the built-in one. */`.

- [ ] **Step 4: Run; expected PASS** — `npx tsx scripts/pr-settings-test.ts` ends `0 failed`; `npx tsx scripts/pr-no-literal-test.ts` exits 0; `tsc` clean.

- [ ] **Step 5: Mark done** — `mkdir -p /tmp/kg-sub4 && touch /tmp/kg-sub4/B1.done`

**Done when:** both tests pass, `tsc` clean.

---

### Task B2: Rule T7

Spec 6.6: "every `{{...}}` token in a step prompt's text is a declared slot and every declared slot occurs in it"; message `T7 VALIDATION_PROMPT.md: slot {{repo}} is declared but absent`. A T rule fails the set (K1, exit 4) wherever the set is loaded.

**Files:** Modify `src/pr/templates.ts` (`checkTemplateSet`, before `const evidenceFile = ...`); Modify `scripts/pr-templates-test.ts`.

**Depends on:** B1 (lane order). **Parallel:** lane `runner`, b3.

- [ ] **Step 1: Write the failing test** — in `scripts/pr-templates-test.ts`, insert before the line `} finally {`:

```ts
  // T7 (spec 6.6; sub-project 4): every {{slot}} of a step prompt is declared, and every declared slot occurs
  assert(!rules(copy()).includes('T7'), 'T7: the shipped prompt passes');
  const t7a = loadTemplateSet(copy(d => wr(d, 'VALIDATION_PROMPT.md', rd(d, 'VALIDATION_PROMPT.md').replace(' at repos {{repo}}', ''))), 'project').set as TemplateSet;
  const pa = checkTemplateSet(t7a, t7a.set.modes).problems.filter(p => p.rule === 'T7');
  assert(pa.length === 1 && formatProblem(pa[0]) === 'T7 VALIDATION_PROMPT.md: slot {{repo}} is declared but absent', 'T7: a declared slot missing from the text', pa.map(formatProblem).join('; '));
  const t7b = loadTemplateSet(copy(d => wr(d, 'VALIDATION_PROMPT.md', `${rd(d, 'VALIDATION_PROMPT.md')}Ticket: {{ticket}}\n`)), 'project').set as TemplateSet;
  assert(checkTemplateSet(t7b, t7b.set.modes).problems.some(p => p.rule === 'T7' && p.reason === 'slot {{ticket}} is used but not declared'), 'T7: an undeclared slot in the text');
```

- [ ] **Step 2: Run it; expected FAIL** — `npx tsx scripts/pr-templates-test.ts`: the two T7 problem assertions fail.

- [ ] **Step 3: Implement** in `src/pr/templates.ts`, `checkTemplateSet`, right before `const evidenceFile = declaredRoles.get('evidence_table');`:

```ts
  // T7 (spec 6.6; sub-project 4, where a step prompt is first read)
  for (const name of Object.values(set.set.step_prompts)) {
    const declared = Object.values(set.roles[name]?.slots ?? {});
    const used = new Set((set.texts[name] ?? '').match(/\{\{[^{}\s]+\}\}/g) ?? []);
    for (const tok of used) if (!declared.includes(tok)) push('T7', `${name}.md`, `slot ${tok} is used but not declared`);
    for (const tok of declared) if (!used.has(tok)) push('T7', `${name}.md`, `slot ${tok} is declared but absent`);
  }
```

and its doc comment `/** T2-T5 and T8 (spec 6.6). T6 is added by task C6. */` becomes `/** T2-T5, T7 and T8 (spec 6.6); T6 is fullTemplateCheck's (lint.ts). */`.

- [ ] **Step 4: Run; expected PASS** — `npx tsx scripts/pr-templates-test.ts`, `npx tsx scripts/pr-no-literal-test.ts`, `npx tsx scripts/pr-lint-test.ts` exit 0; `tsc` clean.

- [ ] **Step 5: Mark done** — `mkdir -p /tmp/kg-sub4 && touch /tmp/kg-sub4/B2.done`

**Done when:** the three tests pass, `tsc` clean.

---

### Task B3: `runner.ts`: the `claude` runner, the launcher, `resolveRunnerCommand`

Spec 5.1 (runner keys, placeholders, "a `{model}` argument and the flag right before it are left out" when unset; exactly one of `agent` and `command`; `credential_env` unset = setup error before the start), 5.2 (one resolver returning `{argv, launcher_program, launcher_layer}`; a missing program is a setup error with the fix line), 16.2 (the `claude` runner only). Index deviation 9.

**Files:** Create `src/pr/runner.ts`, `scripts/pr-runner-test.ts` (Part A).

**Depends on:** B2 (lane order). **Parallel:** lane `runner`, b3.

- [ ] **Step 1: Write the failing test** `scripts/pr-runner-test.ts`

```ts
#!/usr/bin/env npx tsx
/**
 * Runners and launchers (spec 5.1, 5.2; tests 14.6, 14.8 "Launcher"). Temp home and project; the fake runner
 * scripts/fixtures/fake-runner.mjs; no model is ever called.
 *   Part A (task B3): resolveRunnerCommand.   Part B (task B4): runStep.
 *   Part C (task B4): only runner.ts starts a process from runner settings.   Part D (task B5): the launcher report, kg doctor.
 * Usage: npx tsx scripts/pr-runner-test.ts [A|B|C|D]
 */
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, realpathSync, chmodSync, readdirSync } from 'fs';
import { basename, dirname, join } from 'path';
import { tmpdir } from 'os';
import { spawnSync } from 'child_process';
import { loadSettings } from '../src/pr/settings.js';
import { resolveRunnerCommand, RunnerError } from '../src/pr/runner.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const REPO = new URL('..', import.meta.url).pathname;
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'kg-pr-runner-')));
const root = join(tmp, 'proj');
const kgDir = join(root, '.knowledge-graph');
const home = join(tmp, 'home');
const userFile = join(home, '.knowledge-graph', 'knowledge.json');
mkdirSync(kgDir, { recursive: true });
mkdirSync(dirname(userFile), { recursive: true });
writeFileSync(join(kgDir, 'config.json'), JSON.stringify({ project_id: 'runner-test', project_name: 'runner-test' }));
function files(f: { user?: object; shared?: object; local?: object }): void {
  writeFileSync(userFile, JSON.stringify({ ollama: { url: 'x' }, ...(f.user ?? {}) }));
  writeFileSync(join(kgDir, 'settings.json'), JSON.stringify(f.shared ?? { pr: { version: 1 } }));
  if (f.local) writeFileSync(join(kgDir, 'settings.local.json'), JSON.stringify(f.local));
  else rmSync(join(kgDir, 'settings.local.json'), { force: true });
}
const load = () => loadSettings({ projectRoot: root, userFile, env: {} });
const bin = join(tmp, 'bin');
mkdirSync(bin);
for (const p of ['claude', 'ccs', 'codex']) { writeFileSync(join(bin, p), '#!/bin/sh\nexit 0\n'); chmodSync(join(bin, p), 0o755); }
const PATHENV = { PATH: bin };
const TOOLS = 'Read Grep Glob Agent Bash(git diff *) Bash(git log *) Bash(git show *) Bash(git grep *)';
const errOf = (f: () => unknown): string => { try { f(); return ''; } catch (e) { return e instanceof RunnerError ? e.message : `not a RunnerError: ${String(e)}`; } };

function partA(): void {
  console.error('\n📋 Part A: resolveRunnerCommand (task B3)');
  files({});
  let r = resolveRunnerCommand('claude', load(), { env: PATHENV, cwd: root });
  assert(r.argv[0] === 'claude' && r.launcher_program === 'claude' && r.launcher_layer === 'default' && r.model === 'opus', 'no setting: the claude runner starts claude', JSON.stringify(r));
  files({ user: { agents: { launchers: { claude: ['ccs', 'claude'] } } } });
  r = resolveRunnerCommand('claude', load(), { env: PATHENV, cwd: root });
  const want = ['ccs', 'claude', '-p', '--model', 'opus', '--output-format', 'text', '--permission-mode', 'dontAsk', '--allowedTools', TOOLS, '--no-session-persistence', '--max-budget-usd', '5'];
  assert(JSON.stringify(r.argv) === JSON.stringify(want), 'a user launcher ["ccs","claude"] gives exactly the argv of spec 5.2', JSON.stringify(r.argv));
  assert(r.launcher_program === 'ccs' && r.launcher_layer === 'user', 'its program base name and layer');
  files({ user: { agents: { launchers: { claude: ['ccs', 'claude'] } } }, local: { agents: { launchers: { claude: ['claude'] } } } });
  r = resolveRunnerCommand('claude', load(), { env: PATHENV, cwd: root });
  assert(r.argv.slice(0, 2).join(' ') === 'claude -p' && r.launcher_layer === 'local', 'a local launcher beats the user one');
  files({ shared: { pr: { version: 1, runners: { claude: { model: 'sonnet' } } } } });
  r = resolveRunnerCommand('claude', load(), { env: PATHENV, cwd: root });
  assert(r.argv.includes('sonnet') && r.argv.includes('--max-budget-usd') && r.model === 'sonnet', 'runners.claude.model replaces the built-in model, the rest stays');
  const codexArgs = ['exec', '--sandbox', 'read-only', '--ephemeral', '--color', 'never', '-m', '{model}', '-C', '{workdir}', '-o', '{result_file}', '-'];
  files({ shared: { pr: { version: 1, runners: { cx: { agent: 'codex', args: codexArgs, prompt: 'stdin', result: 'file' } } } } });
  r = resolveRunnerCommand('cx', load(), { env: PATHENV, cwd: root, placeholders: { workdir: root, prompt_file: '/p', result_file: '/r' } });
  assert(r.argv.join(' ') === `codex exec --sandbox read-only --ephemeral --color never -C ${root} -o /r -` && r.model === 'unknown', 'a runner with no model starts without its -m flag; model unknown (spec 5.1)', r.argv.join(' '));

  files({});
  assert(errOf(() => resolveRunnerCommand('nope', load(), { env: PATHENV })).startsWith('runner "nope" is not defined'), 'an unknown runner is a setup error');
  files({ user: { agents: { launchers: { claude: ['ccs', 'claude'] } } } });
  const miss = errOf(() => resolveRunnerCommand('claude', load(), { env: { PATH: join(tmp, 'empty') } }));
  assert(miss.startsWith('launcher "ccs" for claude is not on PATH | fix: '), 'a launcher not on PATH is a setup error with its fix line', miss);
  files({ user: { agents: { launchers: { claude: 'ccs claude' } } } });
  assert(errOf(() => resolveRunnerCommand('claude', load(), { env: PATHENV })).includes('must be a non-empty array of strings'), 'a launcher that is not an array');
  mkdirSync(join(root, 'tools'), { recursive: true });
  writeFileSync(join(root, 'tools', 'review.sh'), '#!/bin/sh\n');
  chmodSync(join(root, 'tools', 'review.sh'), 0o755);
  files({ shared: { pr: { version: 1, runners: { k: { command: ['./tools/review.sh'], args: [], prompt: 'stdin', result: 'stdout', credential_env: 'KG_TEST_KEY' } } } } });
  assert(errOf(() => resolveRunnerCommand('k', load(), { env: PATHENV, cwd: root })).includes('KG_TEST_KEY'), 'credential_env unset: refused before the start');
  r = resolveRunnerCommand('k', load(), { env: { ...PATHENV, KG_TEST_KEY: 'x' }, cwd: root });
  assert(r.launcher_layer === 'shared' && r.launcher_program === 'review.sh', 'a project command with its credential set');
  files({ shared: { pr: { version: 1, runners: { both: { agent: 'claude', command: ['x'], args: [], prompt: 'stdin', result: 'stdout' } } } } });
  assert(errOf(() => resolveRunnerCommand('both', load(), { env: PATHENV })).includes('exactly one of agent and command'), 'agent and command together');
}

// Parts B, C, D: tasks B4, B5.

const only = process.argv[2];
(async () => {
  if (!only || only === 'A') partA();
  // <parts>
})().catch(e => { console.error(e); failed++; }).finally(() => {
  rmSync(tmp, { recursive: true, force: true });
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
});
```

- [ ] **Step 2: Run it; expected FAIL** — `npx tsx scripts/pr-runner-test.ts A`: `Cannot find module '../src/pr/runner.js'`.

- [ ] **Step 3: Implement** `src/pr/runner.ts`

```ts
/**
 * Runners mapped to steps (spec 5.1-5.3; D4, D16, D18): the ONLY file under src/pr that starts a process
 * from runner settings. A runner is a named command that takes a prompt and returns a result; the
 * launcher (agents.launchers.<family>) is the per-machine command line of an agent family. A thin
 * launcher (D17): resolve, start, kill on timeout. No scheduling, no provider SDK, no host (D12). Prints nothing.
 */
import { accessSync, constants } from 'fs';
import { basename, delimiter, isAbsolute, join, resolve } from 'path';
import { getSetting, type Layer, type LoadedSettings } from './settings.js';

export const FAMILIES = ['claude', 'codex', 'gemini'] as const;

export interface RunnerConfig {
  agent?: string;
  command?: string[];
  args: string[];
  model?: string;
  budget_usd?: number;
  prompt: 'stdin' | 'file';
  result: 'stdout' | 'file';
  credential_env?: string;
}

/** 16.2: the claude runner only. Flags as read from `claude --help` 2.1.340 (spec 5.1, 5.2). */
export const BUILTIN_RUNNERS: Record<string, RunnerConfig> = {
  claude: {
    agent: 'claude',
    args: ['-p', '--model', '{model}', '--output-format', 'text', '--permission-mode', 'dontAsk',
      '--allowedTools', 'Read Grep Glob Agent Bash(git diff *) Bash(git log *) Bash(git show *) Bash(git grep *)',
      '--no-session-persistence', '--max-budget-usd', '{budget_usd}'],
    model: 'opus', budget_usd: 5, prompt: 'stdin', result: 'stdout',
  },
};

/** A setup error: exit 2, before any start; no verdict is written (spec 5.2, 7.7). */
export class RunnerError extends Error {}

export interface Placeholders { workdir: string; prompt_file: string; result_file: string }

export interface Resolved {
  name: string;
  runner: RunnerConfig;
  argv: string[];
  /** Base name of the program only, never its arguments (spec 5.2 provenance). */
  launcher_program: string;
  launcher_layer: Layer;
  /** The runner's model, or 'unknown' (spec 5.1). */
  model: string;
}

/** The built-in runner by name, overridden key by key by pr.runners.<name> (spec 5.0 "may add or replace"). */
export function runnerConfig(name: string, settings: LoadedSettings): RunnerConfig | null {
  const own = getSetting(settings, `pr.runners.${name}`);
  const base = BUILTIN_RUNNERS[name];
  const ownObj = typeof own === 'object' && own !== null && !Array.isArray(own) ? (own as Partial<RunnerConfig>) : null;
  if (!base && !ownObj) return null;
  return { ...(base ?? { args: [], prompt: 'stdin', result: 'stdout' }), ...(ownObj ?? {}) } as RunnerConfig;
}

/** agents.launchers.<family>, else [family] (spec 5.2). */
export function launcherOf(family: string, settings: LoadedSettings): { argv: string[]; layer: Layer } {
  const key = `agents.launchers.${family}`;
  const v = getSetting(settings, key);
  if (v === undefined) return { argv: [family], layer: 'default' };
  if (!Array.isArray(v) || v.length === 0 || !v.every(x => typeof x === 'string' && x.length > 0)) {
    throw new RunnerError(`${key} must be a non-empty array of strings, like ["ccs","claude"]`);
  }
  return { argv: v as string[], layer: settings.layerOf[key] ?? 'default' };
}

/** The setup error of spec 5.2, also printed by kg doctor and kg pr setup --check. */
export function missingLauncher(family: string, program: string): string {
  return `launcher "${program}" for ${family} is not on PATH | fix: set agents.launchers.${family} to ["<program>", ...] in ~/.knowledge-graph/knowledge.json (kg settings set is deferred), or install ${program}`;
}

/** The program's full path (PATH, or a path relative to `cwd`) when it is executable, else null. */
export function findProgram(program: string, env: NodeJS.ProcessEnv, cwd: string): string | null {
  const ok = (p: string): boolean => { try { accessSync(p, constants.X_OK); return true; } catch { return false; } };
  if (program.includes('/')) { const p = isAbsolute(program) ? program : resolve(cwd, program); return ok(p) ? p : null; }
  for (const dir of (env.PATH ?? '').split(delimiter)) if (dir && ok(join(dir, program))) return join(dir, program);
  return null;
}

/** Fill the placeholders; a whole-argument placeholder whose value is unset is left out with the flag right before it (spec 5.1). */
export function fillArgs(args: string[], r: RunnerConfig, ph: Placeholders): string[] {
  const values: Record<string, string | undefined> = {
    model: r.model, budget_usd: r.budget_usd === undefined ? undefined : String(r.budget_usd),
    workdir: ph.workdir, prompt_file: ph.prompt_file, result_file: ph.result_file,
  };
  const out: string[] = [];
  for (const a of args) {
    const m = /^\{(\w+)\}$/.exec(a);
    if (m && m[1] in values && values[m[1]] === undefined) { if (out.length && out[out.length - 1].startsWith('-')) out.pop(); continue; }
    out.push(a.replace(/\{(\w+)\}/g, (all, k: string) => values[k] ?? all));
  }
  return out;
}

export interface ResolveOptions { env?: NodeJS.ProcessEnv; cwd?: string; placeholders?: Placeholders; checkPath?: boolean }

/** The one resolver (spec 5.2): the launcher (or command) followed by args with the placeholders filled. */
export function resolveRunnerCommand(name: string, settings: LoadedSettings, o: ResolveOptions = {}): Resolved {
  const env = o.env ?? process.env;
  const cwd = o.cwd ?? process.cwd();
  const r = runnerConfig(name, settings);
  if (!r) throw new RunnerError(`runner "${name}" is not defined | fix: use a built-in runner (${Object.keys(BUILTIN_RUNNERS).join(', ')}) or add pr.runners.${name} to .knowledge-graph/settings.json`);
  if (!!r.agent === !!r.command) throw new RunnerError(`runner "${name}" must name exactly one of agent and command`);
  if (!Array.isArray(r.args) || !r.args.every(a => typeof a === 'string')) throw new RunnerError(`runner "${name}": args must be an array of strings`);
  if (r.prompt !== 'stdin' && r.prompt !== 'file') throw new RunnerError(`runner "${name}": prompt must be "stdin" or "file"`);
  if (r.result !== 'stdout' && r.result !== 'file') throw new RunnerError(`runner "${name}": result must be "stdout" or "file"`);
  let head: string[];
  let layer: Layer;
  if (r.agent) {
    if (!(FAMILIES as readonly string[]).includes(r.agent)) throw new RunnerError(`runner "${name}": agent "${r.agent}" is not one of ${FAMILIES.join(', ')}`);
    ({ argv: head, layer } = launcherOf(r.agent, settings));
  } else {
    const c = r.command;
    if (!Array.isArray(c) || c.length === 0 || !c.every(x => typeof x === 'string' && x.length > 0)) throw new RunnerError(`runner "${name}": command must be a non-empty array of strings`);
    head = c;
    layer = settings.layerOf[`pr.runners.${name}.command`] ?? 'default';
  }
  if (o.checkPath !== false && !findProgram(head[0], env, cwd)) {
    throw new RunnerError(r.agent ? missingLauncher(r.agent, head[0]) : `command "${head[0]}" of runner "${name}" is not found | fix: install it, or correct pr.runners.${name}.command`);
  }
  if (r.credential_env && !env[r.credential_env]) {
    throw new RunnerError(`runner "${name}" needs the environment variable ${r.credential_env} | fix: export ${r.credential_env} before the command (settings name the variable, never its value)`);
  }
  const ph = o.placeholders ?? { workdir: cwd, prompt_file: '{prompt_file}', result_file: '{result_file}' };
  return { name, runner: r, argv: [...head, ...fillArgs(r.args, r, ph)], launcher_program: basename(head[0]), launcher_layer: layer, model: r.model ?? 'unknown' };
}
```

- [ ] **Step 4: Run; expected PASS** — `npx tsx scripts/pr-runner-test.ts A` ends `0 failed`; `npx tsx scripts/pr-no-literal-test.ts` exits 0; `tsc` clean.

- [ ] **Step 5: Mark done** — `mkdir -p /tmp/kg-sub4 && touch /tmp/kg-sub4/B3.done`

**Done when:** Part A passes, the no-literal test passes, `tsc` clean.

---

### Task B4: `runStep`, the fake runner, and the one-process-starter test

Spec 5.2: "`runStep` is the only code that starts a runner and it always calls the resolver ... A test fails when any other file under `src/pr/` starts a process from runner config." Spec 10 step 4: "kill it after `validator.timeout_seconds`". Assumptions 7, 8.

**Files:** Modify `src/pr/runner.ts` (append); Create `scripts/fixtures/fake-runner.mjs`; Modify `scripts/pr-runner-test.ts` (Parts B, C).

**Depends on:** B3. **Parallel:** lane `runner`, b3.

- [ ] **Step 1: The fake runner** `scripts/fixtures/fake-runner.mjs` (plain Node ESM: no tsx start-up per run)

```js
#!/usr/bin/env node
// A stand-in for an agent program, for tests only: it never calls a model. It reads the prompt on stdin and
// prints a canned answer. Environment:
//   FAKE_RUNNER_ANSWERS  JSON file holding an array of answers; start n prints answer n (the last one repeats)
//   FAKE_RUNNER_LOG      appends {argv, prompt_bytes, cwd} per start, and {done} when it answered
//   FAKE_RUNNER_PROMPT_OUT  writes the prompt it received
//   FAKE_RUNNER_NOISE    a line printed before the answer (a launcher's notice, spec 14.8)
//   FAKE_RUNNER_SLEEP_MS wait before answering; FAKE_RUNNER_EXIT the exit code
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'fs';

const chunks = [];
for await (const c of process.stdin) chunks.push(c);
const prompt = Buffer.concat(chunks).toString('utf-8');
const log = process.env.FAKE_RUNNER_LOG;
const starts = log && existsSync(log) ? readFileSync(log, 'utf-8').split('\n').filter(l => l.includes('"argv"')).length : 0;
if (log) appendFileSync(log, `${JSON.stringify({ argv: process.argv.slice(2), prompt_bytes: Buffer.byteLength(prompt), cwd: process.cwd() })}\n`);
if (process.env.FAKE_RUNNER_PROMPT_OUT) writeFileSync(process.env.FAKE_RUNNER_PROMPT_OUT, prompt);
const sleep = Number(process.env.FAKE_RUNNER_SLEEP_MS ?? 0);
if (sleep) await new Promise(r => setTimeout(r, sleep));
const answers = process.env.FAKE_RUNNER_ANSWERS ? JSON.parse(readFileSync(process.env.FAKE_RUNNER_ANSWERS, 'utf-8')) : ['ok'];
if (process.env.FAKE_RUNNER_NOISE) process.stdout.write(`${process.env.FAKE_RUNNER_NOISE}\n`);
process.stdout.write(answers[Math.min(starts, answers.length - 1)]);
if (log) appendFileSync(log, `${JSON.stringify({ done: starts })}\n`);
process.exitCode = Number(process.env.FAKE_RUNNER_EXIT ?? 0);
```

- [ ] **Step 2: Write the failing tests** — in `scripts/pr-runner-test.ts` extend the runner import to `import { resolveRunnerCommand, RunnerError, runStep } from '../src/pr/runner.js';`, add `partB` and `partC` above `// Parts B, C, D`, and after `// <parts>`: `if (!only || only === 'B') await partB();` and `if (!only || only === 'C') partC();`

```ts
const FAKE = join(REPO, 'scripts', 'fixtures', 'fake-runner.mjs');
const NODE_PATH = `${dirname(process.execPath)}:/usr/bin:/bin`;

async function partB(): Promise<void> {
  console.error('\n📋 Part B: runStep (task B4)');
  const log = join(tmp, 'fake.log');
  const answers = join(tmp, 'answers.json');
  const promptOut = join(tmp, 'prompt.out');
  writeFileSync(answers, JSON.stringify(['first', 'second']));
  files({ user: { agents: { launchers: { claude: [process.execPath, FAKE] } } } });
  const env = { PATH: NODE_PATH, FAKE_RUNNER_LOG: log, FAKE_RUNNER_ANSWERS: answers, FAKE_RUNNER_PROMPT_OUT: promptOut };
  let run = await runStep('validate', { settings: load(), prompt: 'hello prompt', workdir: root, timeoutMs: 10_000, env });
  assert(run.kind === 'ok' && run.output === 'first' && run.exitCode === 0, 'the prompt goes in on stdin; stdout is the result', JSON.stringify(run));
  assert(readFileSync(promptOut, 'utf-8') === 'hello prompt' && run.resolved.launcher_program === basename(process.execPath), 'the prompt arrives whole; provenance is the base name');
  const first = JSON.parse(readFileSync(log, 'utf-8').split('\n')[0]) as { argv: string[]; cwd: string };
  assert(first.argv[0] === '-p' && first.argv.includes('--max-budget-usd') && realpathSync(first.cwd) === root, 'the runner args follow the launcher; it starts in the project root', JSON.stringify(first));
  run = await runStep('validate', { settings: load(), prompt: 'x', workdir: root, timeoutMs: 10_000, env });
  assert(run.output === 'second', 'the second start gets the second answer');
  run = await runStep('validate', { settings: load(), prompt: 'x', workdir: root, timeoutMs: 10_000, env: { ...env, FAKE_RUNNER_EXIT: '3' } });
  assert(run.kind === 'failed' && run.exitCode === 3, 'a non-zero exit is failed');
  const doneBefore = readFileSync(log, 'utf-8').split('\n').filter(l => l.includes('"done"')).length;
  const t0 = Date.now();
  run = await runStep('validate', { settings: load(), prompt: 'x', workdir: root, timeoutMs: 500, env: { ...env, FAKE_RUNNER_SLEEP_MS: '20000' } });
  const doneAfter = readFileSync(log, 'utf-8').split('\n').filter(l => l.includes('"done"')).length;
  assert(run.kind === 'timeout' && Date.now() - t0 < 8000 && doneAfter === doneBefore, 'timeout: the runner is killed before it answers', `${run.kind} ${Date.now() - t0}ms`);
  let msg = '';
  try { await runStep('validate', { settings: load(), runner: 'nope', prompt: 'x', workdir: root, timeoutMs: 1000, env }); } catch (e) { msg = e instanceof RunnerError ? e.message : String(e); }
  assert(msg.startsWith('runner "nope" is not defined'), 'an unknown --runner is a setup error before any start');
}

function partC(): void {
  console.error('\n📋 Part C: only runner.ts starts a process from runner settings (task B4)');
  const dir = join(REPO, 'src', 'pr');
  const srcs = readdirSync(dir).filter(f => f.endsWith('.ts'));
  const text = (f: string) => readFileSync(join(dir, f), 'utf-8');
  const starters = srcs.filter(f => /from 'child_process'/.test(text(f))).sort();
  assert(starters.join() === 'diff-hash.ts,evidence.ts,runner.ts', 'processes are started only by runner.ts, diff-hash.ts (git) and evidence.ts (the captured command)', starters.join());
  assert(['diff-hash.ts', 'evidence.ts'].every(f => !/pr\.runners|agents\.launchers|resolveRunnerCommand|launcherOf/.test(text(f))), 'the two other starters never read runner or launcher settings');
  const resolvers = srcs.filter(f => f !== 'runner.ts' && /resolveRunnerCommand\(|launcherOf\(/.test(text(f)));
  assert(resolvers.length === 0, 'no other file resolves a runner (they call runStep / checkStep)', resolvers.join());
}
```

- [ ] **Step 3: Run; expected FAIL** — `npx tsx scripts/pr-runner-test.ts B`: `runStep` is not exported.

- [ ] **Step 4: Implement** — append to `src/pr/runner.ts` (and add `import { spawn } from 'child_process';`, `import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';` merged with the existing `fs` import, `import { tmpdir } from 'os';`):

```ts
export interface StepOptions {
  settings: LoadedSettings;
  /** --runner (layer flag); else pr.steps.<step>.runner. */
  runner?: string;
  prompt: string;
  workdir: string;
  timeoutMs: number;
  env?: NodeJS.ProcessEnv;
}

export interface StepRun {
  kind: 'ok' | 'timeout' | 'failed';
  exitCode: number | null;
  output: string;
  stderrTail: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  resolved: Resolved;
}

/** The runner of a step: --runner, else pr.steps.<step>.runner (spec 5.1). */
export function runnerNameFor(step: string, settings: LoadedSettings, flag?: string): string {
  const n = flag ?? getSetting(settings, `pr.steps.${step}.runner`);
  if (typeof n !== 'string' || !n) throw new RunnerError(`no runner for step ${step} | fix: set pr.steps.${step}.runner in .knowledge-graph/settings.json`);
  return n;
}

/** Resolve without starting, so a setup error comes out before a prompt is built (spec 5.2). */
export function checkStep(step: string, o: Pick<StepOptions, 'settings' | 'runner' | 'workdir' | 'env'>): Resolved {
  return resolveRunnerCommand(runnerNameFor(step, o.settings, o.runner), o.settings, { env: o.env, cwd: o.workdir });
}

/** Start the step's runner once: prompt in, result out; SIGTERM after timeoutMs, SIGKILL 5 s later. The only process start from runner settings. */
export async function runStep(step: string, o: StepOptions): Promise<StepRun> {
  const env = o.env ?? process.env;
  const tmp = mkdtempSync(join(tmpdir(), 'kg-runner-'));
  const ph: Placeholders = { workdir: o.workdir, prompt_file: join(tmp, 'prompt.md'), result_file: join(tmp, 'result.md') };
  try {
    const resolved = resolveRunnerCommand(runnerNameFor(step, o.settings, o.runner), o.settings, { env, cwd: o.workdir, placeholders: ph });
    if (resolved.runner.prompt === 'file') writeFileSync(ph.prompt_file, o.prompt);
    const started = Date.now();
    const r = await new Promise<{ code: number | null; out: string; errTail: string; timedOut: boolean }>((done) => {
      const child = spawn(resolved.argv[0], resolved.argv.slice(1), { cwd: o.workdir, env, stdio: ['pipe', 'pipe', 'pipe'] });
      let out = '';
      let errTail = '';
      let timedOut = false;
      let killer: NodeJS.Timeout | undefined;
      const timer = setTimeout(() => { timedOut = true; child.kill('SIGTERM'); killer = setTimeout(() => child.kill('SIGKILL'), 5000); }, o.timeoutMs);
      const finish = (code: number | null, extra = ''): void => { clearTimeout(timer); if (killer) clearTimeout(killer); done({ code, out, errTail: `${errTail}${extra}`, timedOut }); };
      child.stdout.on('data', (c: Buffer) => { out += c.toString('utf-8'); });
      child.stderr.on('data', (c: Buffer) => { errTail = `${errTail}${c.toString('utf-8')}`.slice(-4000); });
      child.on('error', (e) => finish(null, e.message));
      child.on('close', (code) => finish(code));
      child.stdin.on('error', () => { /* a runner that exits without reading its prompt */ });
      child.stdin.end(resolved.runner.prompt === 'stdin' ? o.prompt : '');
    });
    const finished = Date.now();
    const output = resolved.runner.result === 'file' ? (existsSync(ph.result_file) ? readFileSync(ph.result_file, 'utf-8') : '') : r.out;
    return {
      kind: r.timedOut ? 'timeout' : r.code === 0 ? 'ok' : 'failed', exitCode: r.code, output, stderrTail: r.errTail.slice(-2000),
      startedAt: new Date(started).toISOString(), finishedAt: new Date(finished).toISOString(), durationMs: finished - started, resolved,
    };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
```

- [ ] **Step 5: Run; expected PASS** — `npx tsx scripts/pr-runner-test.ts` (Parts A-C) ends `0 failed`; `npx tsx scripts/pr-no-literal-test.ts` exits 0; `tsc` clean.

- [ ] **Step 6: Mark done** — `mkdir -p /tmp/kg-sub4 && touch /tmp/kg-sub4/B4.done`

**Done when:** Parts A-C pass, the no-literal test passes, `tsc` clean.

---

### Task B5: The launcher report: `kg doctor` and `kg pr setup --check`

Spec 4.1 (`kg doctor`: "each effective setting and its layer, each launcher and whether its program is on `PATH`"), 4.2 (`setup --check`: "each runner named in `steps` resolves to a launcher on `PATH`", F lines), 5.2 ("inside a project that adopted the flow, also what each runner named in `steps` resolves to"), 14.8 ("`kg doctor` with a fake `PATH` lacking `ccs` reports the launcher as missing with its fix line"). Index deviation 11. A missing launcher is a doctor `warn` (doctor's `fail` means "the server cannot start").

**Files:** Modify `src/pr/runner.ts` (append `launcherReport`), `src/pr/setup.ts` (`setupCheck`), `src/cli.ts` (`runDoctor`, lock), `scripts/pr-runner-test.ts` (Part D), `scripts/pr-setup-test.ts`.

**Depends on:** B4. **Parallel:** lane `runner`, b3.

- [ ] **Step 1: Write the failing tests**

`scripts/pr-runner-test.ts`: extend the import to `..., launcherReport } from '../src/pr/runner.js';`, add `const TSX = join(REPO, 'node_modules', '.bin', 'tsx'); const CLI = join(REPO, 'src', 'cli.ts');`, `partD` below `partC`, and `if (!only || only === 'D') partD();` after the Part C line:

```ts
function partD(): void {
  console.error('\n📋 Part D: the launcher report, kg doctor (task B5)');
  files({ user: { agents: { launchers: { claude: ['ccs', 'claude'] } } } });
  const lines = launcherReport(load(), { env: { PATH: join(tmp, 'empty') }, cwd: root, adopted: true });
  const l = lines.find(x => x.name === 'Launcher claude');
  assert(!!l && !l.ok && l.detail.startsWith('launcher "ccs" for claude is not on PATH') && l.detail.includes('| fix: '), 'a launcher not on PATH, with its fix line', JSON.stringify(lines));
  assert(lines.some(x => x.name === 'Runner validate' && x.ok && x.detail.startsWith('claude: ccs claude -p --model opus')), 'the validate step resolves to its argv', JSON.stringify(lines));
  const ok = launcherReport(load(), { env: PATHENV, cwd: root, adopted: true }).find(x => x.name === 'Launcher claude');
  assert(!!ok && ok.ok && ok.detail.startsWith('ccs claude (user): '), 'on PATH: the command line, its layer and the program found');
  assert(!launcherReport(load(), { env: PATHENV, cwd: root, adopted: false }).some(x => x.name.startsWith('Runner ')), 'outside an adopted project: launchers only');
  files({ user: { agents: { launchers: { claude: ['ccs', 'claude'] } } } });
  const r = spawnSync(TSX, [CLI, 'doctor'], { cwd: root, encoding: 'utf-8', env: { PATH: NODE_PATH, HOME: home, OLLAMA_URL: 'http://127.0.0.1:9', KG_SETTINGS: '', CLAUDE_PROJECT_DIR: '', CLAUDE_CODE_SESSION_ID: '' } });
  assert((r.stdout ?? '').includes('launcher "ccs" for claude is not on PATH') && (r.stdout ?? '').includes('| fix: '), 'kg doctor with a PATH lacking ccs reports it with the fix line', r.stdout + r.stderr);
  assert(/Settings: .*agents\.launchers\.claude \(user\)/.test(r.stdout ?? ''), 'kg doctor lists a non-default setting with its layer', r.stdout);
}
```

`scripts/pr-setup-test.ts`: after the line `writeFileSync(skillSrc, ...)` add (a launcher that exists on every machine, so the check is hermetic):

```ts
writeFileSync(join(home, '.knowledge-graph', 'knowledge.json'), JSON.stringify({ agents: { launchers: { claude: ['node'] } } }));
```

and in the assertion `'--check prints one line per item'` replace `/^info: runners/m.test(c.out)` with `/^ok: Launcher claude: node \(user\)/m.test(c.out) && /^ok: Runner validate: claude: node -p /m.test(c.out)`.

- [ ] **Step 2: Run; expected FAIL** — `npx tsx scripts/pr-runner-test.ts D` (no `launcherReport`) and `npx tsx scripts/pr-setup-test.ts` (no `Launcher claude` line).

- [ ] **Step 3: `launcherReport`** — append to `src/pr/runner.ts`:

```ts
export interface ReportLine { name: string; ok: boolean; detail: string }

/** kg doctor and kg pr setup --check (spec 4.2, 5.2): each launcher, its layer and its program; in an adopted project each step's runner. */
export function launcherReport(settings: LoadedSettings, o: { env?: NodeJS.ProcessEnv; cwd?: string; adopted: boolean }): ReportLine[] {
  const env = o.env ?? process.env;
  const cwd = o.cwd ?? process.cwd();
  const lines: ReportLine[] = [];
  for (const fam of FAMILIES.filter(f => f === 'claude' || getSetting(settings, `agents.launchers.${f}`) !== undefined)) {
    const name = `Launcher ${fam}`;
    let l: { argv: string[]; layer: Layer };
    try { l = launcherOf(fam, settings); } catch (e) { lines.push({ name, ok: false, detail: (e as Error).message }); continue; }
    const at = findProgram(l.argv[0], env, cwd);
    lines.push(at ? { name, ok: true, detail: `${l.argv.join(' ')} (${l.layer}): ${at}` } : { name, ok: false, detail: missingLauncher(fam, l.argv[0]) });
  }
  if (!o.adopted) return lines;
  const steps = getSetting(settings, 'pr.steps');
  for (const [step, v] of Object.entries(typeof steps === 'object' && steps !== null ? steps as Record<string, { runner?: unknown }> : {})) {
    const runner = typeof v?.runner === 'string' ? v.runner : '';
    try {
      const r = resolveRunnerCommand(runner, settings, { env, cwd, checkPath: false });
      lines.push({ name: `Runner ${step}`, ok: true, detail: `${runner}: ${r.argv.join(' ')}` });
    } catch (e) { lines.push({ name: `Runner ${step}`, ok: false, detail: (e as Error).message }); }
  }
  return lines;
}
```

- [ ] **Step 4: `kg pr setup --check`** — in `src/pr/setup.ts` add `import { launcherReport } from './runner.js';` and replace the line `lines.push({ status: 'info', text: 'runners and launchers: checked from sub-project 4 on' });` with:

```ts
  // Spec 4.2, 5.2: each launcher on PATH, each step's runner resolved (a personal value is listed by F2 above).
  if (settings) for (const l of launcherReport(settings, { env: o.env, cwd: projectRoot, adopted: settings.adopted })) {
    lines.push({ status: l.ok ? 'ok' : 'fail', text: `${l.name}: ${l.detail}` });
  }
```

(the existing `settings parse; F1 and F3 pass` text becomes `settings parse; F1, F3 and F4 pass`).

- [ ] **Step 5: `kg doctor`** — take `/tmp/kg-maincli.lock`, re-read `src/cli.ts`. Add to the imports `import { loadSettings as loadPrSettings, SettingsError as PrSettingsError } from './pr/settings.js';` and `import { launcherReport } from './pr/runner.js';`. In `runDoctor`, right before the comment `// 7. Log file`:

```ts
  // 6e. Settings and launchers (PR spec 4.1, 5.2): the F lines, the settings not at their built-in default with
  // their layer, each launcher and whether its program is on PATH, and each step's runner in an adopted project.
  try {
    const ps = loadPrSettings({ projectRoot: project?.projectDir ?? null });
    for (const f of ps.findings) checks.push({ name: `Settings ${f.rule}`, status: f.fatal ? 'fail' : 'warn', detail: f.message });
    const own = Object.keys(ps.layerOf).filter(k => ps.layerOf[k] !== 'default').sort();
    const defaults = Object.keys(ps.layerOf).length - own.length;
    checks.push({ name: 'Settings', status: 'ok', detail: `${own.map(k => `${k} (${ps.layerOf[k]})`).join(', ') || 'none set'}; ${defaults} at their built-in default (kg settings show lists every key)` });
    for (const l of launcherReport(ps, { adopted: ps.adopted, cwd: root })) checks.push({ name: l.name, status: l.ok ? 'ok' : 'warn', detail: l.detail });
  } catch (e) {
    checks.push({ name: 'Settings', status: 'fail', detail: e instanceof PrSettingsError ? e.message : `could not be read: ${(e as Error).message}` });
  }
```

Release the lock.

- [ ] **Step 6: Run; expected PASS** — `npx tsx scripts/pr-runner-test.ts` (all parts), `npx tsx scripts/pr-setup-test.ts`, `npx tsx scripts/workflow-hooks-test.ts` (needs `npm run build`; build under the lock), `npx tsx scripts/project-root-test.ts C` exit 0; `npx tsx scripts/pr-no-literal-test.ts` exits 0; `tsc` clean.

- [ ] **Step 7: Mark done** — `mkdir -p /tmp/kg-sub4 && touch /tmp/kg-sub4/B5.done`

**Done when:** the tests above pass, `tsc` clean.

---

## End of part b
