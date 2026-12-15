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
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { writeExe } from './fixtures/exe.js';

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
// Configs JSON.parse refuses or that are not one object: no project, in TypeScript and in the shell.
const BAD_CONFIGS: Array<[string, string]> = [
  ['cfgws', '  \n  '],
  ['cfgnull', 'null'],
  ['cfgtwo', '{} {}'],
  ['cfgarr', '[]'],
];
for (const [name, body] of BAD_CONFIGS) {
  mkdirSync(join(repo, name, '.knowledge-graph'), { recursive: true });
  writeFileSync(join(repo, name, '.knowledge-graph', 'config.json'), body);
}

// Linked worktrees (worktree-shared KG), real `git worktree add`:
//   wtmain/ (project, config committed) + wtmain/sub project-free subfolder; worktrees wt1 (and wt1/deep), wt3 (relative gitdir line)
//   nomain/ (repository, no project) + worktree wt2 holding its own config: today's result
//   wt4: a worktree of wtmain whose commondir file is gone: unreadable, today's result
//   bare.git (common folder not named .git) + worktree wtb with its own config: today's result
const git = (cwd: string, ...args: string[]): void => {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf-8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr}`);
};
const wtmain = join(root, 'wtmain');
mkdirSync(join(wtmain, 'deepdir'), { recursive: true });
writeConfig(wtmain, 'wtmain');
writeFileSync(join(wtmain, 'deepdir', 'f.txt'), 'x');
git(wtmain, 'init', '-q', '-b', 'main');
git(wtmain, 'add', '-A');
git(wtmain, 'commit', '-q', '-m', 'init');
const wt1 = join(root, 'wt1');
const wt3 = join(root, 'wt3');
const wt4 = join(root, 'wt4');
git(wtmain, 'worktree', 'add', '-q', '-b', 'b1', wt1);
git(wtmain, 'worktree', 'add', '-q', '-b', 'b3', wt3);
git(wtmain, 'worktree', 'add', '-q', '-b', 'b4', wt4);
writeFileSync(join(wt3, '.git'), `gitdir: ../wtmain/.git/worktrees/wt3\n`); // a relative gitdir line
rmSync(join(wtmain, '.git', 'worktrees', 'wt4', 'commondir'));
const nomain = join(root, 'nomain');
mkdirSync(nomain, { recursive: true });
writeFileSync(join(nomain, 'f.txt'), 'x');
git(nomain, 'init', '-q', '-b', 'main');
git(nomain, 'add', '-A');
git(nomain, 'commit', '-q', '-m', 'init');
const wt2 = join(root, 'wt2');
git(nomain, 'worktree', 'add', '-q', '-b', 'b2', wt2);
writeConfig(wt2, 'wt2');
const bare = join(root, 'bare.git');
git(root, 'clone', '-q', '--bare', wtmain, bare);
const wtb = join(root, 'wtb');
git(bare, 'worktree', 'add', '-q', '-b', 'bb', wtb);
const wtbCfg = join(wtb, '.knowledge-graph', 'config.json');
if (!existsSync(wtbCfg)) writeConfig(wtb, 'wtb'); // the clone carries the committed config: the worktree keeps its own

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
  [wt1, wtmain],                  // linked worktree -> the main checkout's project
  [join(wt1, 'deepdir'), wtmain],
  [wt3, wtmain],                  // relative gitdir line
  [wt2, wt2],                     // the main checkout holds no project: the worktree's own
  [wt4, wt4],                     // unreadable commondir: today's result
  [wtb, wtb],                     // bare common folder is not named .git: today's result
  ...BAD_CONFIGS.map(([name]): [string, string] => [join(repo, name), '']), // not one JSON object: none, on both sides
];

const FIVE_HOOKS = [
  'kg-sync-conflict-check.sh',
  'kg-learning-capture-check.sh',
  'kg-activity-tracker.sh',
  'kg-collect-plan-findings.sh',
];

async function partA(): Promise<void> {
  console.error('\n[Part A] discoverProject and kg init (source)');
  const { discoverProject, initProject } = await import('../src/project.js');
  for (const [from, want] of TABLE) {
    const got = discoverProject(from)?.projectDir ?? '';
    assert(got === want, `A: ${rel(from)} -> ${rel(want)}`, `got ${rel(got)}`);
  }

  // BR-8: a newer main kg_format refuses the worktree; a main with no project does not.
  const { worktreeFormatRefusal } = await import('../src/project.js');
  const { KG_FORMAT } = await import('../src/version.js');
  const mainCfg = join(wtmain, '.knowledge-graph', 'config.json');
  const orig = readFileSync(mainCfg, 'utf-8');
  assert(worktreeFormatRefusal(discoverProject(wt1)) === null && worktreeFormatRefusal(discoverProject(wtmain)) === null, 'A: no format refusal while the main kg_format is not newer');
  writeFileSync(mainCfg, JSON.stringify({ ...JSON.parse(orig), kg_format: KG_FORMAT + 1 }));
  const newer = worktreeFormatRefusal(discoverProject(wt1));
  assert(newer === `main checkout ${wtmain} holds kg_format ${KG_FORMAT + 1}, this kg knows ${KG_FORMAT} | fix: re-run the installer`, 'A: a newer main kg_format gives the refusal line naming the main checkout', String(newer));
  assert(worktreeFormatRefusal(discoverProject(wt2)) === null, 'A: a worktree whose main has no project is never refused');
  writeFileSync(mainCfg, orig);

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

  // A RELATIVE CLAUDE_PROJECT_DIR is taken from $PWD; it must neither loop forever nor print a relative path.
  const relFind = (cwd: string, projectDir: string): { out: string; timedOut: boolean } => {
    const r = spawnSync('bash', ['-c', '. "$1"; kg_find_dir', 'kg-lib', lib], {
      cwd, env: { ...env, PWD: cwd, CLAUDE_PROJECT_DIR: projectDir }, encoding: 'utf-8', timeout: 10_000,
    });
    return { out: (r.stdout ?? '').trim(), timedOut: r.error !== undefined };
  };
  const relNone = relFind(join(root, 'home'), 'zz');
  assert(!relNone.timedOut && relNone.out === '' && nodeFind(join(root, 'home', 'zz')) === '',
    'B: a relative CLAUDE_PROJECT_DIR with no project (zz) ends with none, like discoverProject', relNone.timedOut ? 'timed out (endless loop)' : `got ${relNone.out}`);
  const relHit = relFind(repo, 'a/b');
  assert(!relHit.timedOut && relHit.out === repo && nodeFind(join(repo, 'a', 'b')) === repo,
    'B: CLAUDE_PROJECT_DIR=a/b (relative, cwd repo) gives the absolute project folder, equal to discoverProject', relHit.timedOut ? 'timed out (endless loop)' : `got ${relHit.out}`);

  for (const h of FIVE_HOOKS) {
    const body = readFileSync(join(hooks, h), 'utf-8');
    assert(body.includes('kg-lib.sh') && body.includes('kg_find_dir') && !body.includes('CHECK_DIR='), `B: ${h} sources kg-lib.sh and keeps no walk of its own`);
  }

  // A missing kg-lib.sh (old partial install): the hooks stay fail-open, but say so once on stderr.
  const gen2 = join(root, 'gen2');
  mkdirSync(gen2, { recursive: true });
  spawnSync('bash', [join(repoRoot, 'scripts', 'setup-hooks.sh')], { cwd: gen2, env: { ...env, PWD: gen2 }, encoding: 'utf-8' });
  rmSync(join(gen2, '.claude', 'hooks', 'kg-lib.sh'), { force: true });
  for (const h of FIVE_HOOKS) {
    const r = spawnSync('bash', [join(gen2, '.claude', 'hooks', h)], {
      cwd: repo, env: { ...env, PWD: repo, CLAUDE_PROJECT_DIR: repo }, encoding: 'utf-8', timeout: 10_000,
      input: JSON.stringify({ session_id: 'pr-root-nolib', tool_name: 'Edit', tool_input: { file_path: join(repo, 'x.ts') } }),
    });
    assert(r.status === 0 && (r.stderr ?? '').includes('[KG] kg-lib.sh missing: run kg setup-hooks'),
      `B: ${h} without kg-lib.sh exits 0 and prints the missing-helper line`, `status ${r.status}, stderr ${(r.stderr ?? '').slice(0, 120)}`);
  }

  // The plan gate allows with one line when no `kg` is on its PATH (a teammate without kg), so a stub kg stands in: the
  // cases below judge the project walk, not the machine they run on (a CI runner has no kg).
  const stubBin = join(root, 'stub-bin');
  mkdirSync(stubBin, { recursive: true });
  writeExe(join(stubBin, 'kg'), '#!/bin/sh\nexit 0\n');
  let gateN = 0;
  const gate = (cwd: string, projectDir?: string): number | null => {
    const e: Record<string, string> = { ...env, PWD: cwd, KG_RUN_EXTRA_PATH: stubBin };
    if (projectDir) e.CLAUDE_PROJECT_DIR = projectDir;
    return spawnSync('bash', [join(hooks, 'kg-collect-plan-findings.sh')], {
      cwd, env: e, encoding: 'utf-8',
      input: JSON.stringify({ session_id: `pr-root-gate-${process.pid}-${gateN++}`, tool_name: 'ExitPlanMode', tool_input: {} }),
    }).status;
  };
  assert(gate(join(c, 'd'), repo) === 2, 'B: plan gate with CLAUDE_PROJECT_DIR=repo blocks ExitPlanMode after a cd into repo/c/d');
  assert(gate(join(c, 'd')) === 0, 'B: plan gate without CLAUDE_PROJECT_DIR in repo/c/d allows (no project below the .git of c)');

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
  assert(r.status === 0 && existsSync(join(repo, '.claude', 'skills', 'kg-beads', 'SKILL.md')) && !existsSync(join(ab, '.claude')),
    'C: kg setup-skills from repo/a/b installs into repo/.claude', (r.stderr || r.stdout || '').slice(-300));

  const doctor = (cwd: string): string => cli(['doctor', '--ollama-url', 'http://127.0.0.1:9'], cwd).stdout ?? '';
  const pick = (out: string): string => out.split('\n').filter((l) => /(Hooks|Skills|Life tools|CLI hooks|Gate hooks):/.test(l)).join('\n');
  const fromSub = doctor(ab);
  const fromRoot = doctor(repo);
  assert(/Project: repo\b/.test(fromSub), 'C: kg doctor from repo/a/b finds project repo', fromSub.slice(0, 300));
  assert(/Hooks: (\d+)\/\1 scripts installed/.test(fromSub) && /Skills: 9\/9 installed/.test(fromSub),
    'C: kg doctor from repo/a/b reports the root hooks and skills, not "not installed"', pick(fromSub));
  assert(pick(fromSub) !== '' && pick(fromSub) === pick(fromRoot), 'C: kg doctor prints the same hook and skill lines from repo/a/b and from repo');
  assert(fromSub.includes(`start Claude Code in ${repo}`) && !fromRoot.includes('start Claude Code in'),
    'C: kg doctor from a subfolder says where to start Claude Code, and only there');

  // Discovery starts at CLAUDE_PROJECT_DIR (here repo/c, which holds .git: no project), so doctor names
  // that folder and prime records it, not the cwd (repo/a/b).
  const noProj = cli(['doctor', '--ollama-url', 'http://127.0.0.1:9'], ab, { CLAUDE_PROJECT_DIR: c }).stdout ?? '';
  assert(noProj.includes(`none found from ${c} `), 'C: kg doctor names the discovery start folder (CLAUDE_PROJECT_DIR), not the cwd, when no project is found', noProj.slice(0, 300));
  cli(['prime'], ab, { CLAUDE_PROJECT_DIR: c }, JSON.stringify({ source: 'startup', session_id: 'pr-root-prime-none' }));
  assert(session('pr-root-prime-none')?.project_dir === c,
    'C: kg prime without a project records the discovery start folder (CLAUDE_PROJECT_DIR), not the cwd', JSON.stringify(session('pr-root-prime-none')));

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
      await fetch(`http://127.0.0.1:${port}/rpc/shutdown`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ force: true }) }).catch(() => {});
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
