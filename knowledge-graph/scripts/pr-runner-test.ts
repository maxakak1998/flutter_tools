#!/usr/bin/env npx tsx
/**
 * Runners and launchers (spec 5.1, 5.2; tests 14.6, 14.8 "Launcher"). Temp home and project; the fake runner
 * scripts/fixtures/fake-runner.mjs; no model is ever called.
 *   Part A (task B3): resolveRunnerCommand.   Part B (task B4): runStep.
 *   Part C (task B4): only runner.ts starts a process from runner settings.   Part D (task B5): the launcher report, kg doctor.
 * Usage: npx tsx scripts/pr-runner-test.ts [A|B|C|D]
 */
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, realpathSync, chmodSync, readdirSync, symlinkSync } from 'fs';
import { basename, dirname, join } from 'path';
import { tmpdir } from 'os';
import { spawnSync } from 'child_process';
import { loadSettings } from '../src/pr/settings.js';
import { resolveRunnerCommand, RunnerError, runStep, launcherReport, missingLauncher } from '../src/pr/runner.js';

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
for (const p of ['claude', 'ccs', 'codex', 'gemini']) { writeFileSync(join(bin, p), '#!/bin/sh\nexit 0\n'); chmodSync(join(bin, p), 0o755); }
const PATHENV = { PATH: bin };
const TOOLS = 'Read Grep Glob Agent Bash(git diff *) Bash(git log *) Bash(git show *)';
const DENY = 'Bash(git diff *--output*) Bash(git diff --output*)';
const errOf = (f: () => unknown): string => { try { f(); return ''; } catch (e) { return e instanceof RunnerError ? e.message : `not a RunnerError: ${String(e)}`; } };

function partA(): void {
  console.error('\n📋 Part A: resolveRunnerCommand (task B3)');
  files({});
  let r = resolveRunnerCommand('claude', load(), { env: PATHENV, cwd: root });
  assert(r.argv[0] === 'claude' && r.launcher_program === 'claude' && r.launcher_layer === 'default' && r.model === 'opus', 'no setting: the claude runner starts claude', JSON.stringify(r));
  files({ user: { agents: { launchers: { claude: ['ccs', 'claude'] } } } });
  r = resolveRunnerCommand('claude', load(), { env: PATHENV, cwd: root });
  const want = ['ccs', 'claude', '-p', '--model', 'opus', '--output-format', 'text', '--permission-mode', 'dontAsk', '--allowedTools', TOOLS, '--disallowedTools', DENY, '--no-session-persistence', '--max-budget-usd', '5'];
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

  // Epic knowle-uwl16pz R-5: the runners claude-bare, codex and gemini (spec 5.1)
  files({});
  const ph = { workdir: root, prompt_file: '/p', result_file: '/r' };
  const bare = resolveRunnerCommand('claude-bare', load(), { env: { ...PATHENV, ANTHROPIC_API_KEY: 'secret-value-1' }, cwd: root, placeholders: ph });
  const wantBare = ['claude', '-p', '--bare', '--model', 'opus', '--output-format', 'text', '--permission-mode', 'dontAsk', '--allowedTools', TOOLS, '--disallowedTools', DENY, '--no-session-persistence', '--max-budget-usd', '5'];
  assert(JSON.stringify(bare.argv) === JSON.stringify(wantBare) && bare.model === 'opus', 'claude-bare: the claude argv with --bare, still read only', JSON.stringify(bare.argv));
  const bareMiss = errOf(() => resolveRunnerCommand('claude-bare', load(), { env: PATHENV, cwd: root }));
  assert(bareMiss.includes('ANTHROPIC_API_KEY') && bareMiss.includes('before the command'), 'claude-bare: ANTHROPIC_API_KEY unset is refused before the start, naming the variable', bareMiss);
  files({ user: { agents: { launchers: { claude: ['ccs', 'claude'] } } } });
  const viaCcs = resolveRunnerCommand('claude-bare', load(), { env: { ...PATHENV, ANTHROPIC_API_KEY: 'v' }, cwd: root, placeholders: ph });
  assert(viaCcs.argv.slice(0, 3).join(' ') === 'ccs claude -p' && viaCcs.launcher_layer === 'user', 'claude-bare follows the claude launcher');
  files({});
  const cx = resolveRunnerCommand('codex', load(), { env: PATHENV, cwd: root, placeholders: ph });
  assert(JSON.stringify(cx.argv) === JSON.stringify(['codex', 'exec', '--sandbox', 'read-only', '--ephemeral', '--color', 'never', '-C', root, '-o', '/r', '-']) && cx.runner.prompt === 'stdin' && cx.runner.result === 'file' && cx.model === 'unknown', 'codex: exec, read-only sandbox, the result in a file, no -m while no model is set', JSON.stringify(cx.argv));
  const gm = resolveRunnerCommand('gemini', load(), { env: PATHENV, cwd: root, placeholders: ph });
  assert(JSON.stringify(gm.argv) === JSON.stringify(['gemini', '--approval-mode', 'plan', '-o', 'text', '-p', 'Follow the instructions given on standard input.']) && gm.runner.result === 'stdout', 'gemini: plan (read-only) mode, text output, the prompt text after -p, no -m while no model is set', JSON.stringify(gm.argv));
  files({ shared: { pr: { version: 1, runners: { codex: { model: 'gpt-x' }, gemini: { model: 'gem-x' } } } } });
  assert(resolveRunnerCommand('codex', load(), { env: PATHENV, cwd: root, placeholders: ph }).argv.join(' ').includes('-m gpt-x') && resolveRunnerCommand('gemini', load(), { env: PATHENV, cwd: root, placeholders: ph }).argv.join(' ').startsWith('gemini -m gem-x'), 'a project model puts -m back for codex and gemini');
  for (const fam of ['codex', 'gemini']) {
    files({ user: { agents: { launchers: { [fam]: ['npx', fam] } } } });
    assert(errOf(() => resolveRunnerCommand(fam, load(), { env: { PATH: join(tmp, 'empty') }, cwd: root })).startsWith(`launcher "npx" for ${fam} is not on PATH`), `${fam}: a launcher not on PATH is a setup error`);
    files({ shared: { pr: { version: 1, runners: { [fam]: { credential_env: 'KG_TEST_CRED' } } } } });
    const miss = errOf(() => resolveRunnerCommand(fam, load(), { env: PATHENV, cwd: root }));
    assert(miss.includes('KG_TEST_CRED') && miss.includes('before the command'), `${fam}: a credential_env a project sets is refused before the start when unset`, miss);
    const okc = resolveRunnerCommand(fam, load(), { env: { ...PATHENV, KG_TEST_CRED: 'secret-value-2' }, cwd: root, placeholders: ph });
    assert(okc.argv[0] === fam && !okc.argv.join(' ').includes('secret-value-2'), `E-7: ${fam}: with the variable set it resolves and no value is in the argv`);
  }
  assert(!errOf(() => resolveRunnerCommand('claude-bare', load(), { env: { PATH: join(tmp, 'empty'), ANTHROPIC_API_KEY: 'secret-value-3' }, cwd: root })).includes('secret-value-3'), 'E-7: no error line holds a credential value');
  const ml = missingLauncher('codex', 'codex');
  assert(ml.includes("kg settings set agents.launchers.codex '[\"<program>\"]' --user") && !ml.includes('deferred'), 'the launcher error names kg settings set, not "deferred"', ml);
}

const TSX = join(REPO, 'node_modules', '.bin', 'tsx');
const CLI = join(REPO, 'src', 'cli.ts');
const FAKE = join(REPO, 'scripts', 'fixtures', 'fake-runner.mjs');
// A PATH holding only node (a symlink in a temp folder): the node folder itself may hold a real ccs, which a test must never start.
const NODE_BIN = join(tmp, 'node-bin');
mkdirSync(NODE_BIN);
symlinkSync(process.execPath, join(NODE_BIN, 'node'));
const NODE_PATH = `${NODE_BIN}:/usr/bin:/bin`;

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
  // HIGH-1: a wrapper launcher's grandchild dies with the timeout (process group kill)
  const t1 = Date.now();
  const marker = `kg-grandchild-${process.pid}`;
  files({ shared: { pr: { version: 1, runners: { gc: { command: ['/bin/sh'], args: ['-c', `sleep 12; echo late # ${marker}`], prompt: 'stdin', result: 'stdout' } } } } });
  run = await runStep('validate', { settings: load(), runner: 'gc', prompt: 'x', workdir: root, timeoutMs: 500, env: { PATH: '/usr/bin:/bin' } });
  const alive = spawnSync('/bin/sh', ['-c', `ps -ax -o command= | grep -F "${marker}" | grep -v grep`], { encoding: 'utf-8' }).stdout.trim();
  assert(run.kind === 'timeout' && Date.now() - t1 < 3000 && alive === '', 'timeout: a wrapper launcher returns promptly and its grandchild is gone', `${run.kind} ${Date.now() - t1}ms alive=${alive}`);
  // MED-4: the child env drops the session variables, keeps the rest
  const envOut = join(tmp, 'env.out');
  files({ user: { agents: { launchers: { claude: [process.execPath, FAKE] } } } });
  await runStep('validate', { settings: load(), prompt: 'x', workdir: root, timeoutMs: 10_000, env: { ...env, FAKE_RUNNER_ENV_OUT: envOut, CLAUDE_CODE_SESSION_ID: 's', CLAUDECODE: '1', TMUX_PANE: '%9', MY_CRED: 'k' } });
  const childEnv = JSON.parse(readFileSync(envOut, 'utf-8')) as Record<string, string>;
  assert(!('CLAUDE_CODE_SESSION_ID' in childEnv) && !('CLAUDECODE' in childEnv) && !('TMUX_PANE' in childEnv) && childEnv.MY_CRED === 'k', 'child env: CLAUDE_CODE_*, CLAUDECODE and TMUX_PANE stripped; other variables kept', Object.keys(childEnv).join());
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
  // a PATH holding only node (its own folder may hold a real ccs): the launcher must come out missing
  const onlyNode = join(tmp, 'only-node');
  mkdirSync(onlyNode, { recursive: true });
  symlinkSync(process.execPath, join(onlyNode, 'node'));
  const r = spawnSync(TSX, [CLI, 'doctor'], { cwd: root, encoding: 'utf-8', env: { PATH: `${onlyNode}:/usr/bin:/bin`, HOME: home, OLLAMA_URL: 'http://127.0.0.1:9', KG_SETTINGS: '', CLAUDE_PROJECT_DIR: '', CLAUDE_CODE_SESSION_ID: '' } });
  assert((r.stdout ?? '').includes('launcher "ccs" for claude is not on PATH') && (r.stdout ?? '').includes('| fix: '), 'kg doctor with a PATH lacking ccs reports it with the fix line', r.stdout + r.stderr);
  assert(/Settings: .*agents\.launchers\.claude \(user\)/.test(r.stdout ?? ''), 'kg doctor lists a non-default setting with its layer', r.stdout);
}


const only = process.argv[2];
(async () => {
  if (!only || only === 'A') partA();
  if (!only || only === 'B') await partB();
  if (!only || only === 'C') partC();
  if (!only || only === 'D') partD();
  // <parts>
})().catch(e => { console.error(e); failed++; }).finally(() => {
  rmSync(tmp, { recursive: true, force: true });
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
});
