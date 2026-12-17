/**
 * Runners mapped to steps (spec 5.1-5.3; D4, D16, D18): the ONLY file under src/pr that starts a process
 * from runner settings. A runner is a named command that takes a prompt and returns a result; the
 * launcher (agents.launchers.<family>) is the per-machine command line of an agent family. A thin
 * launcher (D17): resolve, start, kill on timeout. No scheduling, no provider SDK, no host (D12). Prints nothing.
 */
import { spawn } from 'child_process';
import { accessSync, constants, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { basename, delimiter, isAbsolute, join, resolve } from 'path';
import { getSetting, type Layer, type LoadedSettings } from './settings.js';
import { CHECKER_ROLES, roleKey } from './config.js';
import { modelFamily } from './validation-rules.js';

export const FAMILIES = ['claude', 'codex', 'gemini'] as const;

/** The three checkers, each named by its job (Epic knowle-8n6fcpe); the settings block of a role is `pr.<role>`. */
export type CheckerRole = (typeof CHECKER_ROLES)[number];

export interface RunnerConfig {
  agent?: string;
  command?: string[];
  args: string[];
  /** The start line of the independent Epic and output-contract review (Epic knowle-mpwa6d9, BR-1, BR-2); absent = the runner's `args`. */
  review_args?: string[];
  model?: string;
  budget_usd?: number;
  prompt: 'stdin' | 'file';
  result: 'stdout' | 'file';
  credential_env?: string;
}

/**
 * The isolated start of the review (Epic knowle-mpwa6d9, BR-2): Read as the only tool, plan mode, no settings source at all (`--setting-sources ""`: no
 * user hooks, plugins, ~/.claude/CLAUDE.md or CLAUDE.md in a folder above its own), no MCP server and so no KG, no skills or slash commands, no saved session,
 * a cap on turns and on spend. Its working folder is an empty temporary folder that holds only copies of the texts.
 */
const CLAUDE_REVIEW_ARGS = ['-p', '--model', '{model}', '--output-format', 'text', '--permission-mode', 'plan',
  '--tools', 'Read', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--setting-sources', '',
  '--disable-slash-commands', '--no-session-persistence', '--max-turns', '12', '--max-budget-usd', '{budget_usd}'];

/**
 * The sealed start of the validation (Epic knowle-um4mc6z, R-5): it reads and searches only (no shell, no agent, no edit),
 * has no MCP server, no skills or slash commands, no saved session, and `--setting-sources ""` (the empty list) turns off
 * every settings source: user, project and local settings, so no hooks, no CLAUDE.md above its working folder and no
 * user instructions. Its working folder is the sealed copy of the checked commit (src/pr/sealed-copy.ts).
 */
const CLAUDE_ARGS = ['-p', '--model', '{model}', '--output-format', 'text', '--permission-mode', 'dontAsk',
  '--tools', 'Read,Grep,Glob', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--setting-sources', '',
  '--disable-slash-commands', '--no-session-persistence', '--max-budget-usd', '{budget_usd}'];

/**
 * The built-in runners (spec 5.1): `claude` and `codex` (flags as read from `claude --help` 2.1.340 and `codex exec --help`,
 * codex-cli 0.145.0). Only a runner with a real smoke run ships (Epic knowle-uwl16pz R-6, decision 9fc1a8a0); `claude-bare`
 * and `gemini` wait in commit 55429a4 (bead knowle-3iiunv4). `codex` signs in through its own login, so it carries no
 * `credential_env`; a project may set one, and an unset variable is then refused before the start.
 */
export const BUILTIN_RUNNERS: Record<string, RunnerConfig> = {
  claude: { agent: 'claude', args: CLAUDE_ARGS, review_args: CLAUDE_REVIEW_ARGS, model: 'opus', budget_usd: 5, prompt: 'stdin', result: 'stdout' },
  codex: {
    agent: 'codex',
    args: ['exec', '--sandbox', 'read-only', '--ephemeral', '--color', 'never', '-m', '{model}', '-C', '{workdir}', '-o', '{result_file}', '-'],
    prompt: 'stdin', result: 'file',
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
  return `launcher "${program}" for ${family} is not on PATH | fix: kg settings set agents.launchers.${family} '["<program>"]' --user, or install ${program}`;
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

/** `variant: 'review'` starts the runner with its `review_args` (else its `args`). */
export interface ResolveOptions {
  env?: NodeJS.ProcessEnv; cwd?: string; placeholders?: Placeholders; checkPath?: boolean; variant?: 'review';
  /** The model of the role that starts the runner: it fills `{model}` and is the `Resolved.model`; absent = the runner's own model. */
  model?: string;
}

/** The one resolver (spec 5.2): the launcher (or command) followed by args with the placeholders filled. */
export function resolveRunnerCommand(name: string, settings: LoadedSettings, o: ResolveOptions = {}): Resolved {
  const env = o.env ?? process.env;
  const cwd = o.cwd ?? process.cwd();
  const r = runnerConfig(name, settings);
  if (!r) throw new RunnerError(`runner "${name}" is not defined | fix: use a built-in runner (${Object.keys(BUILTIN_RUNNERS).join(', ')}) or add pr.runners.${name} to .knowledge-graph/settings.json`);
  if (!!r.agent === !!r.command) throw new RunnerError(`runner "${name}" must name exactly one of agent and command`);
  if (!Array.isArray(r.args) || !r.args.every(a => typeof a === 'string')) throw new RunnerError(`runner "${name}": args must be an array of strings`);
  if (r.review_args !== undefined && (!Array.isArray(r.review_args) || !r.review_args.every(a => typeof a === 'string'))) throw new RunnerError(`runner "${name}": review_args must be an array of strings`);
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
  if (o.model !== undefined) r.model = o.model;
  return { name, runner: r, argv: [...head, ...fillArgs(o.variant === 'review' ? r.review_args ?? r.args : r.args, r, ph)], launcher_program: basename(head[0]), launcher_layer: layer, model: r.model ?? 'unknown' };
}

export interface StepOptions {
  settings: LoadedSettings;
  /** --runner (layer flag); else pr.<role>.runner. */
  runner?: string;
  prompt: string;
  workdir: string;
  timeoutMs: number;
  env?: NodeJS.ProcessEnv;
  /** `'review'`: start with the runner's `review_args` (src/pr/agent-review.ts). */
  variant?: 'review';
  /** On abort: SIGTERM to the child's process group, SIGKILL 5 s later; the promise resolves only after the child has exited (kind `interrupted`). */
  abort?: AbortSignal;
}

export interface StepRun {
  kind: 'ok' | 'timeout' | 'failed' | 'interrupted';
  exitCode: number | null;
  output: string;
  stderrTail: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  resolved: Resolved;
}

/** What explains a failed runner: the last non-blank lines of its answer channel (Claude prints an API error there), at most five, then those of its error channel, at most five, each in printed order. */
export function failureLines(run: Pick<StepRun, 'output' | 'stderrTail'>): string {
  const last = (t: string): string[] => t.split('\n').map(l => l.trimEnd()).filter(l => l.trim() !== '').slice(-5);
  return [...last(run.output), ...last(run.stderrTail)].join('\n');
}

/** The only runner key a KG settings layer may still give the Claude runner for a sealed step (R-17); all else is refused. The model moved to the role blocks. */
export const SEALED_RUNNER_KEYS = ['budget_usd'];

const WHAT: Record<CheckerRole, string> = { epic_reviewer: 'the Epic review', output_reviewer: 'the output review', code_validator: 'validation' };
/** A model value as the refusal shows it: the text itself when it is a non-empty string, else its JSON form (`""`, `5`). */
const shown = (v: unknown): string => (typeof v === 'string' && v !== '' ? v : JSON.stringify(v) ?? 'unset');

/**
 * R-17: validation and the two reviews start the KG's own fixed `claude` command (the sealed argument lists above), so a start
 * command, a launcher, a wrapper program, an extra environment variable or any other runner would reopen the seal. The reviews run
 * on opus (Epic knowle-8n6fcpe, BR-3) and the validator needs a model name. Only the value that wins across the layers is judged.
 * Returns the refusal line (with its fix), or null when the step may run. Setup only: nothing is started or written.
 */
export function sealedRunnerRefusal(role: CheckerRole, settings: LoadedSettings, flag?: string): string | null {
  const what = WHAT[role];
  const name = runnerNameFor(role, settings, flag);
  if (name !== 'claude') return `${what} needs the built-in claude runner, not "${name}" | fix: ${flag ? `drop --runner or use --runner claude (${roleKey(role, 'runner')} holds the default)` : `set ${roleKey(role, 'runner')} to claude`}`;
  const own = getSetting(settings, 'pr.runners.claude');
  const keys = typeof own === 'object' && own !== null && !Array.isArray(own) ? Object.keys(own) : [];
  const bad = keys.find(k => !SEALED_RUNNER_KEYS.includes(k));
  if (bad) {
    const layer = settings.layerOf[`pr.runners.claude.${bad}`];
    return `${what} starts claude with a fixed sealed command, so pr.runners.claude.${bad}${layer ? ` (${layer} settings)` : ''} is refused | fix: remove runners.claude.${bad} (only budget_usd may stay)`;
  }
  if (getSetting(settings, 'agents.launchers.claude') !== undefined) {
    return `${what} starts claude itself from PATH, so agents.launchers.claude (${settings.layerOf['agents.launchers.claude'] ?? 'default'} settings) is refused | fix: remove agents.launchers.claude`;
  }
  const key = roleKey(role, 'model');
  const model = getSetting(settings, key);
  const layer = settings.layerOf[key] ?? 'default';
  const fix = layer === 'env' ? 'remove it from KG_SETTINGS'
    : role === 'code_validator' ? `kg settings set pr.code_validator.model '"opus"' --${layer}` : `kg settings unset ${key} --${layer}`;
  if (role === 'code_validator') {
    if (typeof model !== 'string' || model.trim() === '') return `${key} must be a model name, not ${shown(model)} (${layer} settings) | fix: ${fix}`;
  } else if (typeof model !== 'string' || modelFamily(model) !== 'opus') {
    return `${what} runs on opus, so ${key} ${shown(model)} (${layer} settings) is refused | fix: ${fix}`;
  }
  return null;
}

/** The runner of a role: --runner, else pr.<role>.runner (spec 5.1). */
export function runnerNameFor(role: CheckerRole, settings: LoadedSettings, flag?: string): string {
  const n = flag ?? getSetting(settings, roleKey(role, 'runner'));
  if (typeof n !== 'string' || !n) throw new RunnerError(`no runner for ${role} | fix: set ${roleKey(role, 'runner')} in .knowledge-graph/settings.json`);
  return n;
}

/** The model the role starts with: its own `pr.<role>.model`, or the runner's when the block names none. */
function roleModel(role: CheckerRole, settings: LoadedSettings): string | undefined {
  const m = getSetting(settings, roleKey(role, 'model'));
  return typeof m === 'string' && m !== '' ? m : undefined;
}

/** Resolve without starting, so a setup error comes out before a prompt is built (spec 5.2). */
export function checkStep(role: CheckerRole, o: Pick<StepOptions, 'settings' | 'runner' | 'workdir' | 'env' | 'variant'>): Resolved {
  return resolveRunnerCommand(runnerNameFor(role, o.settings, o.runner), o.settings, { env: o.env, cwd: o.workdir, variant: o.variant, model: roleModel(role, o.settings) });
}

/** Start the role's runner once: prompt in, result out; SIGTERM after timeoutMs, SIGKILL 5 s later. The only process start from runner settings. */
export async function runStep(role: CheckerRole, o: StepOptions): Promise<StepRun> {
  const env = o.env ?? process.env;
  const tmp = mkdtempSync(join(tmpdir(), 'kg-runner-'));
  const ph: Placeholders = { workdir: o.workdir, prompt_file: join(tmp, 'prompt.md'), result_file: join(tmp, 'result.md') };
  try {
    const resolved = resolveRunnerCommand(runnerNameFor(role, o.settings, o.runner), o.settings, { env, cwd: o.workdir, placeholders: ph, variant: o.variant, model: roleModel(role, o.settings) });
    if (resolved.runner.prompt === 'file') writeFileSync(ph.prompt_file, o.prompt);
    const started = Date.now();
    if (o.abort?.aborted) {
      return { kind: 'interrupted', exitCode: null, output: '', stderrTail: '', startedAt: new Date(started).toISOString(), finishedAt: new Date(started).toISOString(), durationMs: 0, resolved };
    }
    const r = await new Promise<{ code: number | null; out: string; errTail: string; timedOut: boolean; aborted: boolean }>((done) => {
      const childEnv = { ...env };
      for (const k of Object.keys(childEnv)) if (k.startsWith('CLAUDE_CODE_') || k === 'CLAUDECODE' || k === 'TMUX_PANE') delete childEnv[k];
      // the KG's fixed sealed claude start (not configurable): Claude's auto-memory is keyed by the working folder and is no settings source, so the flag cannot turn it off
      if (resolved.runner.agent === 'claude') childEnv.CLAUDE_CODE_DISABLE_AUTO_MEMORY = '1';
      // detached: the child leads its own process group, so a timeout can stop a wrapper launcher's grandchild too
      const child = spawn(resolved.argv[0], resolved.argv.slice(1), { cwd: o.workdir, env: childEnv, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
      let out = '';
      let errTail = '';
      let timedOut = false;
      let aborted = false;
      let killer: NodeJS.Timeout | undefined;
      let settled = false;
      const signal = (sig: NodeJS.Signals): void => {
        try { if (child.pid) process.kill(-child.pid, sig); else child.kill(sig); } catch { /* already gone */ }
      };
      // stop the child's process group: SIGTERM now, SIGKILL after 5 s, and finish only once the child has exited
      let stopping = false;
      const stop = (): void => {
        if (stopping) return;
        stopping = true;
        signal('SIGTERM');
        killer = setTimeout(() => signal('SIGKILL'), 5000);
        child.on('exit', (code) => setTimeout(() => { signal('SIGKILL'); finish(code); }, 200));
      };
      const timer = setTimeout(() => { timedOut = true; stop(); }, o.timeoutMs);
      const onAbort = (): void => { aborted = true; stop(); };
      o.abort?.addEventListener('abort', onAbort, { once: true });
      const finish = (code: number | null, extra = ''): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (killer) clearTimeout(killer);
        o.abort?.removeEventListener('abort', onAbort);
        child.stdout.destroy();
        child.stderr.destroy();
        done({ code, out, errTail: `${errTail}${extra}`, timedOut, aborted });
      };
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
      kind: r.aborted ? 'interrupted' : r.timedOut ? 'timeout' : r.code === 0 ? 'ok' : 'failed', exitCode: r.code, output, stderrTail: r.errTail.slice(-2000),
      startedAt: new Date(started).toISOString(), finishedAt: new Date(finished).toISOString(), durationMs: finished - started, resolved,
    };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

export interface ReportLine { name: string; ok: boolean; detail: string }

/** kg doctor and kg pr setup --check (spec 4.2, 5.2): each launcher, its layer and its program; in an adopted project each role's runner. */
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
  for (const role of CHECKER_ROLES) {
    const n = getSetting(settings, roleKey(role, 'runner'));
    const runner = typeof n === 'string' ? n : '';
    try {
      const r = resolveRunnerCommand(runner, settings, { env, cwd, checkPath: false, model: roleModel(role, settings) });
      lines.push({ name: `Runner ${role}`, ok: true, detail: `${runner}: ${r.argv.join(' ')}` });
    } catch (e) { lines.push({ name: `Runner ${role}`, ok: false, detail: (e as Error).message }); }
  }
  return lines;
}
