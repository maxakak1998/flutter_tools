#!/usr/bin/env npx tsx
/**
 * Runners and launchers (spec 5.1, 5.2; tests 14.6, 14.8 "Launcher"). Temp home and project; the fake runner
 * scripts/fixtures/fake-runner.mjs; no model is ever called.
 *   Part A (task B3): resolveRunnerCommand.   Part B (task B4): runStep.
 *   Part C (task B4): only runner.ts starts a process from runner settings.   Part D (task B5): the launcher report, kg doctor.
 *   Part E (T-2.2): the abort option of runStep.   Part F (Epic knowle-8n6fcpe): roles, models, sealed refusals.
 * Usage: npx tsx scripts/pr-runner-test.ts [A|B|C|D|E|F]
 */
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, realpathSync, chmodSync, readdirSync, symlinkSync, existsSync } from 'fs';
import { basename, dirname, join } from 'path';
import { tmpdir } from 'os';
import { spawnSync } from 'child_process';
import { loadSettings } from '../src/pr/settings.js';
import { resolveRunnerCommand, RunnerError, runStep, checkStep, launcherReport, missingLauncher, sealedRunnerRefusal, SEALED_RUNNER_KEYS } from '../src/pr/runner.js';
import { writeExe } from './fixtures/exe.js';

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
for (const p of ['claude', 'ccs', 'codex']) writeExe(join(bin, p), '#!/bin/sh\nexit 0\n');
const PATHENV = { PATH: bin };
const errOf = (f: () => unknown): string => { try { f(); return ''; } catch (e) { return e instanceof RunnerError ? e.message : `not a RunnerError: ${String(e)}`; } };

function partA(): void {
  console.error('\n📋 Part A: resolveRunnerCommand (task B3)');
  files({});
  let r = resolveRunnerCommand('claude', load(), { env: PATHENV, cwd: root });
  assert(r.argv[0] === 'claude' && r.launcher_program === 'claude' && r.launcher_layer === 'default' && r.model === 'opus', 'no setting: the claude runner starts claude', JSON.stringify(r));
  files({ user: { agents: { launchers: { claude: ['ccs', 'claude'] } } } });
  r = resolveRunnerCommand('claude', load(), { env: PATHENV, cwd: root });
  const want = ['ccs', 'claude', '-p', '--model', 'opus', '--output-format', 'text', '--permission-mode', 'dontAsk', '--tools', 'Read,Grep,Glob', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--setting-sources', '', '--disable-slash-commands', '--no-session-persistence', '--max-budget-usd', '5'];
  assert(JSON.stringify(r.argv) === JSON.stringify(want), 'a user launcher ["ccs","claude"] gives exactly the argv of spec 5.2', JSON.stringify(r.argv));
  assert(r.launcher_program === 'ccs' && r.launcher_layer === 'user', 'its program base name and layer');
  files({ user: { agents: { launchers: { claude: ['ccs', 'claude'] } } }, local: { agents: { launchers: { claude: ['claude'] } } } });
  r = resolveRunnerCommand('claude', load(), { env: PATHENV, cwd: root });
  assert(r.argv.slice(0, 2).join(' ') === 'claude -p' && r.launcher_layer === 'local', 'a local launcher beats the user one');
  files({ shared: { pr: { version: 1 } } });
  r = resolveRunnerCommand('claude', load(), { env: PATHENV, cwd: root, model: 'sonnet' });
  assert(r.argv.includes('sonnet') && !r.argv.includes('opus') && r.argv.includes('--max-budget-usd') && r.model === 'sonnet', 'the role model option replaces the runner model, the rest stays');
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
  writeExe(join(root, 'tools', 'review.sh'), '#!/bin/sh\n');
  files({ shared: { pr: { version: 1, runners: { k: { command: ['./tools/review.sh'], args: [], prompt: 'stdin', result: 'stdout', credential_env: 'KG_TEST_KEY' } } } } });
  assert(errOf(() => resolveRunnerCommand('k', load(), { env: PATHENV, cwd: root })).includes('KG_TEST_KEY'), 'credential_env unset: refused before the start');
  r = resolveRunnerCommand('k', load(), { env: { ...PATHENV, KG_TEST_KEY: 'x' }, cwd: root });
  assert(r.launcher_layer === 'shared' && r.launcher_program === 'review.sh', 'a project command with its credential set');
  files({ shared: { pr: { version: 1, runners: { both: { agent: 'claude', command: ['x'], args: [], prompt: 'stdin', result: 'stdout' } } } } });
  assert(errOf(() => resolveRunnerCommand('both', load(), { env: PATHENV })).includes('exactly one of agent and command'), 'agent and command together');

  // Epic knowle-uwl16pz R-5: the codex runner (spec 5.1)
  files({});
  const ph = { workdir: root, prompt_file: '/p', result_file: '/r' };
  const cx = resolveRunnerCommand('codex', load(), { env: PATHENV, cwd: root, placeholders: ph });
  assert(JSON.stringify(cx.argv) === JSON.stringify(['codex', 'exec', '--sandbox', 'read-only', '--ephemeral', '--color', 'never', '-C', root, '-o', '/r', '-']) && cx.runner.prompt === 'stdin' && cx.runner.result === 'file' && cx.model === 'unknown', 'codex: exec, read-only sandbox, the result in a file, no -m while no model is set', JSON.stringify(cx.argv));
  files({ shared: { pr: { version: 1, runners: { codex: { model: 'gpt-x' } } } } });
  assert(resolveRunnerCommand('codex', load(), { env: PATHENV, cwd: root, placeholders: ph }).argv.join(' ').includes('-m gpt-x'), 'a project model puts -m back for codex');
  for (const fam of ['codex']) {
    files({ user: { agents: { launchers: { [fam]: ['npx', fam] } } } });
    assert(errOf(() => resolveRunnerCommand(fam, load(), { env: { PATH: join(tmp, 'empty') }, cwd: root })).startsWith(`launcher "npx" for ${fam} is not on PATH`), `${fam}: a launcher not on PATH is a setup error`);
    files({ shared: { pr: { version: 1, runners: { [fam]: { credential_env: 'KG_TEST_CRED' } } } } });
    const miss = errOf(() => resolveRunnerCommand(fam, load(), { env: PATHENV, cwd: root }));
    assert(miss.includes('KG_TEST_CRED') && miss.includes('before the command'), `${fam}: a credential_env a project sets is refused before the start when unset`, miss);
    const okc = resolveRunnerCommand(fam, load(), { env: { ...PATHENV, KG_TEST_CRED: 'secret-value-2' }, cwd: root, placeholders: ph });
    assert(okc.argv[0] === fam && !okc.argv.join(' ').includes('secret-value-2'), `E-7: ${fam}: with the variable set it resolves and no value is in the argv`);
  }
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
  let run = await runStep('code_validator', { settings: load(), prompt: 'hello prompt', workdir: root, timeoutMs: 10_000, env });
  assert(run.kind === 'ok' && run.output === 'first' && run.exitCode === 0, 'the prompt goes in on stdin; stdout is the result', JSON.stringify(run));
  assert(readFileSync(promptOut, 'utf-8') === 'hello prompt' && run.resolved.launcher_program === basename(process.execPath), 'the prompt arrives whole; provenance is the base name');
  const first = JSON.parse(readFileSync(log, 'utf-8').split('\n')[0]) as { argv: string[]; cwd: string };
  assert(first.argv[0] === '-p' && first.argv.includes('--max-budget-usd') && realpathSync(first.cwd) === root, 'the runner args follow the launcher; it starts in the project root', JSON.stringify(first));
  run = await runStep('code_validator', { settings: load(), prompt: 'x', workdir: root, timeoutMs: 10_000, env });
  assert(run.output === 'second', 'the second start gets the second answer');
  run = await runStep('code_validator', { settings: load(), prompt: 'x', workdir: root, timeoutMs: 10_000, env: { ...env, FAKE_RUNNER_EXIT: '3' } });
  assert(run.kind === 'failed' && run.exitCode === 3, 'a non-zero exit is failed');
  const doneBefore = readFileSync(log, 'utf-8').split('\n').filter(l => l.includes('"done"')).length;
  const t0 = Date.now();
  run = await runStep('code_validator', { settings: load(), prompt: 'x', workdir: root, timeoutMs: 500, env: { ...env, FAKE_RUNNER_SLEEP_MS: '20000' } });
  const doneAfter = readFileSync(log, 'utf-8').split('\n').filter(l => l.includes('"done"')).length;
  assert(run.kind === 'timeout' && Date.now() - t0 < 8000 && doneAfter === doneBefore, 'timeout: the runner is killed before it answers', `${run.kind} ${Date.now() - t0}ms`);
  let msg = '';
  try { await runStep('code_validator', { settings: load(), runner: 'nope', prompt: 'x', workdir: root, timeoutMs: 1000, env }); } catch (e) { msg = e instanceof RunnerError ? e.message : String(e); }
  assert(msg.startsWith('runner "nope" is not defined'), 'an unknown --runner is a setup error before any start');
  // HIGH-1: a wrapper launcher's grandchild dies with the timeout (process group kill)
  const t1 = Date.now();
  const marker = `kg-grandchild-${process.pid}`;
  files({ shared: { pr: { version: 1, runners: { gc: { command: ['/bin/sh'], args: ['-c', `sleep 12; echo late # ${marker}`], prompt: 'stdin', result: 'stdout' } } } } });
  run = await runStep('code_validator', { settings: load(), runner: 'gc', prompt: 'x', workdir: root, timeoutMs: 500, env: { PATH: '/usr/bin:/bin' } });
  const alive = spawnSync('/bin/sh', ['-c', `ps -ax -o command= | grep -F "${marker}" | grep -v grep`], { encoding: 'utf-8' }).stdout.trim();
  assert(run.kind === 'timeout' && Date.now() - t1 < 3000 && alive === '', 'timeout: a wrapper launcher returns promptly and its grandchild is gone', `${run.kind} ${Date.now() - t1}ms alive=${alive}`);
  // MED-4: the child env drops the session variables, keeps the rest
  const envOut = join(tmp, 'env.out');
  files({ user: { agents: { launchers: { claude: [process.execPath, FAKE] } } } });
  await runStep('code_validator', { settings: load(), prompt: 'x', workdir: root, timeoutMs: 10_000, env: { ...env, FAKE_RUNNER_ENV_OUT: envOut, CLAUDE_CODE_SESSION_ID: 's', CLAUDECODE: '1', TMUX_PANE: '%9', MY_CRED: 'k' } });
  const childEnv = JSON.parse(readFileSync(envOut, 'utf-8')) as Record<string, string>;
  assert(!('CLAUDE_CODE_SESSION_ID' in childEnv) && !('CLAUDECODE' in childEnv) && !('TMUX_PANE' in childEnv) && childEnv.MY_CRED === 'k', 'child env: CLAUDE_CODE_*, CLAUDECODE and TMUX_PANE stripped; other variables kept', Object.keys(childEnv).join());
}

function partC(): void {
  console.error('\n📋 Part C: only runner.ts starts a process from runner settings (task B4)');
  const dir = join(REPO, 'src', 'pr');
  const srcs = [...readdirSync(dir), ...readdirSync(join(dir, 'commands')).map(f => `commands/${f}`)].filter(f => f.endsWith('.ts'));
  const text = (f: string) => readFileSync(join(dir, f), 'utf-8');
  const starters = srcs.filter(f => /from 'child_process'/.test(text(f))).sort();
  assert(starters.join() === 'diff-hash.ts,evidence.ts,runner.ts,sealed-copy.ts', 'processes are started only by runner.ts, diff-hash.ts and sealed-copy.ts (git, a fixed program) and evidence.ts (the captured command)', starters.join());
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
  assert(lines.some(x => x.name === 'Runner code_validator' && x.ok && x.detail.startsWith('claude: ccs claude -p --model opus')), 'the code_validator role resolves to its argv', JSON.stringify(lines));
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

/** T-2.2: the abort option of runStep stops the child's process group and returns only after the child has exited. */
async function partE(): Promise<void> {
  console.error('\n📋 Part E: abort (T-2.2)');
  const FAKE = join(REPO, 'scripts', 'fixtures', 'fake-runner.mjs');
  files({ user: { agents: { launchers: { claude: [process.execPath, FAKE] } } } });
  const work = join(tmp, 'abort-work');
  mkdirSync(work, { recursive: true });
  const log = join(tmp, 'abort.log');
  const answers = join(tmp, 'abort-answers.json');
  writeFileSync(answers, JSON.stringify(['ok']));
  const lines = (): Array<Record<string, unknown>> => (existsSync(log) ? readFileSync(log, 'utf-8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : []);
  const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };
  const until = async (f: () => boolean): Promise<void> => { const t = Date.now(); while (!f()) { if (Date.now() - t > 30000) throw new Error('timed out waiting'); await new Promise(r => setTimeout(r, 25)); } };
  const start = (extra: Record<string, string>, ac: AbortController) => {
    rmSync(log, { force: true });
    return runStep('code_validator', { settings: load(), prompt: 'q', workdir: work, timeoutMs: 120000, abort: ac.signal, env: { PATH: process.env.PATH ?? '', FAKE_RUNNER_LOG: log, FAKE_RUNNER_ANSWERS: answers, ...extra } });
  };
  const pidOf = (): number => Number(lines().find(l => 'pid' in l)?.pid);

  // a sleeping runner: abort stops it, and its pid is gone when runStep returns
  let ac = new AbortController();
  let p = start({ FAKE_RUNNER_SLEEP_MS: '60000' }, ac);
  await until(() => lines().some(l => 'pid' in l));
  let pid = pidOf();
  const t0 = Date.now();
  ac.abort();
  let r = await p;
  assert(r.kind === 'interrupted' && !alive(pid) && Date.now() - t0 < 4000, 'an abort stops a sleeping runner: kind interrupted, its pid gone when runStep returns', `${r.kind} alive=${alive(pid)} ${Date.now() - t0}ms`);

  // the gate: held until the file exists, then it answers normally; an abort while held stops it too
  const gate = join(tmp, 'gate');
  rmSync(gate, { force: true });
  ac = new AbortController();
  p = start({ FAKE_RUNNER_GATE: gate }, ac);
  await until(() => lines().some(l => 'pid' in l));
  const listing = lines().find(l => 'pid' in l) as { files?: string[]; cwd?: string };
  assert(listing.cwd === work && Array.isArray(listing.files), 'the fake runner logs its working folder, its listing and its pid');
  writeFileSync(gate, '');
  r = await p;
  assert(r.kind === 'ok' && r.output === 'ok', 'a held runner answers once the gate file exists');
  rmSync(gate, { force: true });
  ac = new AbortController();
  p = start({ FAKE_RUNNER_GATE: gate }, ac);
  await until(() => lines().some(l => 'pid' in l));
  pid = pidOf();
  ac.abort();
  r = await p;
  assert(r.kind === 'interrupted' && !alive(pid), 'an abort while the runner is held stops it');

  // a runner that ignores SIGTERM: alive for about 5 s, then SIGKILL; the folder exists at every tick; gone when runStep returns
  ac = new AbortController();
  p = start({ FAKE_RUNNER_IGNORE_TERM: '1' }, ac);
  await until(() => lines().some(l => 'pid' in l) && lines().filter(l => 'tick' in l).length >= 2);
  pid = pidOf();
  const t1 = Date.now();
  ac.abort();
  await new Promise(r2 => setTimeout(r2, 1500));
  assert(alive(pid), 'a runner that ignores SIGTERM is still alive 1.5 s after the abort, and runStep has not returned');
  r = await p;
  const ticks = lines().filter(l => 'tick' in l);
  assert(r.kind === 'interrupted' && !alive(pid) && Date.now() - t1 >= 4500 && ticks.length > 0 && ticks.every(t => t.folder_exists === true), 'then SIGKILL lands about 5 s after the abort; the folder existed at every tick; the pid is gone when runStep returns', `${r.kind} ${Date.now() - t1}ms ticks=${ticks.length}`);

  // already aborted: nothing is started
  ac = new AbortController();
  ac.abort();
  r = await start({}, ac);
  assert(r.kind === 'interrupted' && lines().length === 0, 'a signal that is already aborted starts nothing');
}

/** Epic knowle-8n6fcpe (T-2.1): each checker starts with its own runner and model; the reviewers stay on opus. */
function partF(): void {
  console.error('\n📋 Part F: roles, models and the sealed refusals (T-2.1)');
  const loadEnv = (env: object) => loadSettings({ projectRoot: root, userFile, env: { KG_SETTINGS: JSON.stringify(env) } });
  const local = (pr: object) => files({ shared: { pr: { version: 1 } }, local: { pr } });
  const argvOf = (role: 'epic_reviewer' | 'output_reviewer' | 'code_validator', st: ReturnType<typeof load>, variant?: 'review') => checkStep(role, { settings: st, workdir: root, env: PATHENV, variant });
  // the role's model starts the runner and is shown
  local({ code_validator: { model: 'sonnet' } });
  let x = argvOf('code_validator', load());
  assert(x.argv.join(' ').includes('--model sonnet') && x.model === 'sonnet', 'code_validator.model sonnet: the start line and Resolved.model say sonnet', x.argv.join(' '));
  for (const role of ['epic_reviewer', 'output_reviewer'] as const) {
    x = argvOf(role, load(), 'review');
    assert(x.argv.join(' ').includes('--model opus') && x.model === 'opus', `${role} starts with --model opus`, x.argv.join(' '));
  }
  // E-4: reviewer models
  const msgOf = (role: 'epic_reviewer' | 'output_reviewer' | 'code_validator', st: ReturnType<typeof load>) => sealedRunnerRefusal(role, st);
  for (const ok of ['claude-opus-4-1', 'Opus']) { local({ epic_reviewer: { model: ok }, output_reviewer: { model: ok } }); assert(msgOf('epic_reviewer', load()) === null && msgOf('output_reviewer', load()) === null, `E-4: reviewer model ${ok} accepted`); }
  const bad: Array<[unknown, string]> = [['sonnet', 'sonnet'], ['sonnet-opus', 'sonnet-opus'], ['', '""'], [5, '5']];
  for (const [v, shownAs] of bad) {
    local({ epic_reviewer: { model: v }, output_reviewer: { model: v } });
    assert(msgOf('epic_reviewer', load()) === `the Epic review runs on opus, so pr.epic_reviewer.model ${shownAs} (local settings) is refused | fix: kg settings unset pr.epic_reviewer.model --local`, `E-4: Epic reviewer model ${shownAs} refused with layer and fix`, String(msgOf('epic_reviewer', load())));
    assert(msgOf('output_reviewer', load()) === `the output review runs on opus, so pr.output_reviewer.model ${shownAs} (local settings) is refused | fix: kg settings unset pr.output_reviewer.model --local`, `E-4: output reviewer model ${shownAs} refused`, String(msgOf('output_reviewer', load())));
    files({ shared: { pr: { version: 1 } } });
    assert(msgOf('epic_reviewer', loadEnv({ pr: { epic_reviewer: { model: v } } })) === `the Epic review runs on opus, so pr.epic_reviewer.model ${shownAs} (env settings) is refused | fix: remove it from KG_SETTINGS`, `E-4: ${shownAs} from KG_SETTINGS names the variable`, String(msgOf('epic_reviewer', loadEnv({ pr: { epic_reviewer: { model: v } } }))));
  }
  // only the winning value is judged: a user-file value under a shared one is never refused
  files({ user: { pr: { epic_reviewer: { model: 'sonnet' } } }, shared: { pr: { version: 1, epic_reviewer: { model: 'opus' } } } });
  assert(msgOf('epic_reviewer', load()) === null, 'a hidden user-file reviewer model is not refused');
  // E-5: validator models
  for (const [v, shownAs] of [['', '""'], [5, '5']] as Array<[unknown, string]>) {
    local({ code_validator: { model: v } });
    assert(msgOf('code_validator', load()) === `pr.code_validator.model must be a model name, not ${shownAs} (local settings) | fix: kg settings set pr.code_validator.model '"opus"' --local`, `E-5: validator model ${shownAs} refused`, String(msgOf('code_validator', load())));
    files({ shared: { pr: { version: 1 } } });
    assert(msgOf('code_validator', loadEnv({ pr: { code_validator: { model: v } } })) === `pr.code_validator.model must be a model name, not ${shownAs} (env settings) | fix: remove it from KG_SETTINGS`, `E-5: validator model ${shownAs} from KG_SETTINGS`);
  }
  local({ code_validator: { model: 'sonnet' } });
  assert(msgOf('code_validator', load()) === null, 'E-5: validator model sonnet is allowed');
  // the allow-list and the old runners.claude.model (E-6)
  assert(JSON.stringify(SEALED_RUNNER_KEYS) === '["budget_usd"]', 'SEALED_RUNNER_KEYS is budget_usd only');
  local({ runners: { claude: { model: 'sonnet' } } });
  const old = load();
  assert(msgOf('code_validator', old) === null && msgOf('epic_reviewer', old) === null && msgOf('output_reviewer', old) === null, 'E-6: an old runners.claude.model is renamed, never refused');
  assert(argvOf('code_validator', old).argv.includes('sonnet') && argvOf('epic_reviewer', old, 'review').argv.includes('opus') && argvOf('output_reviewer', old, 'review').argv.includes('opus'), 'E-6: the validation starts with sonnet, both reviews with opus');
  local({ runners: { claude: { args: ['x'] } } });
  assert((msgOf('code_validator', load()) ?? '').includes('pr.runners.claude.args (local settings) is refused'), 'E-6: runners.claude.args is still refused');
  local({ runners: { claude: { budget_usd: 1 } } });
  assert(msgOf('code_validator', load()) === null, 'budget_usd may stay');
  // E-9: a runner other than claude, from a flag or a setting, names the role key
  files({ shared: { pr: { version: 1 } } });
  assert((sealedRunnerRefusal('code_validator', load(), 'codex') ?? '').includes('needs the built-in claude runner, not "codex"') && (sealedRunnerRefusal('code_validator', load(), 'codex') ?? '').includes('pr.code_validator.runner'), 'E-9: --runner codex for the validation names pr.code_validator.runner');
  assert((sealedRunnerRefusal('epic_reviewer', load(), 'mine') ?? '').includes('the Epic review needs the built-in claude runner, not "mine"') && (sealedRunnerRefusal('epic_reviewer', load(), 'mine') ?? '').includes('pr.epic_reviewer.runner'), 'E-9: --runner mine for the Epic review names pr.epic_reviewer.runner');
  local({ output_reviewer: { runner: 'x' } });
  assert(sealedRunnerRefusal('output_reviewer', load()) === 'the output review needs the built-in claude runner, not "x" | fix: set pr.output_reviewer.runner to claude', 'a setting names the role key in its fix');
  // the report: one Runner line per role
  files({ shared: { pr: { version: 1 } } });
  const lines = launcherReport(load(), { env: PATHENV, cwd: root, adopted: true });
  assert(['epic_reviewer', 'output_reviewer', 'code_validator'].every(role => lines.some(l => l.name === `Runner ${role}` && l.ok && l.detail.startsWith('claude: claude -p --model opus'))) && !lines.some(l => l.name === 'Runner validate' || l.name === 'Runner review'), 'launcherReport prints Runner epic_reviewer, output_reviewer and code_validator', JSON.stringify(lines));
}

const only = process.argv[2];
(async () => {
  if (!only || only === 'A') partA();
  if (!only || only === 'B') await partB();
  if (!only || only === 'C') partC();
  if (!only || only === 'D') partD();
  if (!only || only === 'E') await partE();
  if (!only || only === 'F') partF();
  // <parts>
})().catch(e => { console.error(e); failed++; }).finally(() => {
  rmSync(tmp, { recursive: true, force: true });
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
});
