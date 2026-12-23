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
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { join } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { writeExe } from './fixtures/exe.js';
import { tempDir } from './fixtures/test-cleanup.js';

const repoRoot = join(fileURLToPath(import.meta.url), '..', '..');
const cliJs = join(repoRoot, 'dist', 'cli.js');
const distProject = join(repoRoot, 'dist', 'project.js');

const root = realpathSync(tempDir('kg-project-root-'));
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
  env.TMPDIR = home; // hook runs write their marks folder (claude-kg-hooks-<uid>) here, and it goes away with the home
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

// Worktrees of a submodule and of a separate-git-dir repository (knowle-el5whql): the common git folder is not named
// `.git`, so the main checkout comes from `core.worktree` of its config, when the main checkout's `.git` leads back to it.
//   sub layout:  <base>/sup (superproject) / sub (submodule main, project in kg/) and sub/.claude/worktrees/w (its worktree)
//   sep layout:  <base>/<name> (main, `.git` FILE) + <base>/<name>.git (common folder) + <base>/<name>-wt (worktree)
const gitSm = (cwd: string, ...args: string[]): void => git(cwd, '-c', 'protocol.file.allow=always', ...args);
function buildSub(base: string): { sup: string; sub: string; wt: string } {
  const src = join(base, 'subsrc');
  mkdirSync(join(src, 'kg'), { recursive: true });
  writeConfig(join(src, 'kg'), 'smkg');
  mkdirSync(join(src, 'kg', 'deep'), { recursive: true });
  writeFileSync(join(src, 'kg', 'deep', 'f.txt'), 'x');
  git(src, 'init', '-q', '-b', 'main');
  git(src, 'add', '-A');
  git(src, 'commit', '-q', '-m', 'init');
  const sup = join(base, 'sup');
  mkdirSync(sup, { recursive: true });
  writeFileSync(join(sup, 'README.md'), 'sup\n');
  git(sup, 'init', '-q', '-b', 'main');
  git(sup, 'add', '-A');
  git(sup, 'commit', '-q', '-m', 'init');
  gitSm(sup, 'submodule', 'add', '-q', src, 'sub');
  git(sup, 'commit', '-q', '-m', 'add sub');
  const sub = join(sup, 'sub');
  const wt = join(sub, '.claude', 'worktrees', 'w');
  git(sub, 'worktree', 'add', '-q', '-b', 'bw', wt);
  return { sup, sub, wt };
}
type CoreWorktree = 'rel' | 'abs' | 'none';
function buildSep(base: string, name: string, mode: CoreWorktree): { main: string; gd: string; wt: string } {
  const main = join(base, name);
  const gd = join(base, `${name}.git`);
  const wt = join(base, `${name}-wt`);
  mkdirSync(main, { recursive: true });
  git(base, 'init', '-q', '--separate-git-dir', gd, '-b', 'main', main);
  writeConfig(main, name);
  git(main, 'add', '-A');
  git(main, 'commit', '-q', '-m', 'init');
  git(main, 'worktree', 'add', '-q', '-b', `b-${name.length}`, wt);
  if (mode !== 'none') git(base, 'config', '--file', join(gd, 'config'), 'core.worktree', mode === 'rel' ? `../${name}` : main);
  return { main, gd, wt };
}
const sm = buildSub(join(root, 'smbase'));
const smKg = join(sm.sub, 'kg');
const sepRel = buildSep(root, 'sprel', 'rel');
const sepAbs = buildSep(root, 'spabs', 'abs');
const sepNone = buildSep(root, 'spnone', 'none');
// a plain repository whose .git/config names another folder as core.worktree: its worktree still maps by rule (a)
const pcw = join(root, 'pcw');
mkdirSync(pcw, { recursive: true });
writeConfig(pcw, 'pcw');
git(pcw, 'init', '-q', '-b', 'main');
git(pcw, 'add', '-A');
git(pcw, 'commit', '-q', '-m', 'init');
const pcwWt = join(root, 'pcw-wt');
git(pcw, 'worktree', 'add', '-q', '-b', 'bp', pcwWt);
git(root, 'config', '--file', join(pcw, '.git', 'config'), 'core.worktree', join(root, 'elsewhere'));
// a bare repository with core.worktree set: bare, so the worktree keeps its own project
git(root, 'config', '--file', join(bare, 'config'), 'core.worktree', wtmain);

// E-8 links: root/link -> root/real. (1) searched through the link, (2) a worktree `.git` file naming the common folder
// through the link, (3) a separate-git-dir repository with an absolute core.worktree written through the link.
const real = join(root, 'real');
const link = join(root, 'link');
mkdirSync(real, { recursive: true });
symlinkSync(real, link);
const l1 = buildSub(join(real, 'l1'));
const l2 = buildSub(join(real, 'l2'));
writeFileSync(join(l2.wt, '.git'), `gitdir: ${join(link, 'l2', 'sup', '.git', 'modules', 'sub', 'worktrees', 'w')}\n`);
const l3 = buildSep(real, 'l3', 'none');
git(real, 'config', '--file', join(l3.gd, 'config'), 'core.worktree', join(link, 'l3'));
const viaLink = (p: string): string => join(link, p.slice(real.length + 1));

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
  // submodule and separate-git-dir worktrees (E-1, E-2, E-6, E-8)
  [join(sm.wt, 'kg'), smKg],
  [join(sm.wt, 'kg', 'deep'), smKg],
  [smKg, smKg],                   // the submodule main checkout itself
  [join(sepRel.wt), sepRel.main],
  [join(sepAbs.wt), sepAbs.main],
  [sepNone.wt, sepNone.wt],       // no core.worktree line: its own project
  [sepRel.main, sepRel.main], [sepAbs.main, sepAbs.main], [sepNone.main, sepNone.main],
  [pcwWt, pcw],                   // plain repository with core.worktree elsewhere: rule (a), unchanged
  [join(viaLink(l1.wt), 'kg'), join(l1.sub, 'kg')],   // E-8 (1): searched through a symbolic link
  [join(l2.wt, 'kg'), join(l2.sub, 'kg')],             // E-8 (2): the worktree's gitdir line goes through the link
  [l3.wt, l3.main],                                    // E-8 (3): absolute core.worktree written through the link
  ...BAD_CONFIGS.map(([name]): [string, string] => [join(repo, name), '']), // not one JSON object: none, on both sides
];


// E-3: the forms of `core.worktree` and `bare` both searches must read the same way. Each form is written as the whole
// `config` of a separate-git-dir repository (main `fm`, common folder `fm.git`, worktree `fm-wt`, `hash#main` for a `#` in
// the folder name); mapped = the worktree maps to the main checkout, else it keeps its own project.
const fm = buildSep(root, 'fm', 'none');
const hm = buildSep(root, 'hash#main', 'none');
const FM = '../fm';
const HM = '../hash#main';
const C = (...l: string[]): string => `[core]\n${l.join('\n')}\n`;
interface Form { name: string; text: string; mapped: boolean; hash?: boolean }
const FORMS: Form[] = [
  { name: 'tab-indented', text: C(`\tworktree = ${FM}`), mapped: true },
  { name: '[CORE] and WorkTree', text: `[CORE]\n\tWorkTree = ${FM}\n`, mapped: true },
  { name: 'no spaces around =', text: C(`worktree=${FM}`), mapped: true },
  { name: 'quoted', text: C(`worktree = "${FM}"`), mapped: true },
  { name: 'quoted with a comment', text: C(`worktree = "${FM}" # c`), mapped: true },
  { name: 'quoted with a ; comment', text: C(`worktree = "${FM}";c`), mapped: true },
  { name: 'plain with a # comment', text: C(`worktree = ${FM} # c`), mapped: true },
  { name: 'plain with a ; comment', text: C(`worktree = ${FM} ; c`), mapped: true },
  { name: 'quoted value holding #', text: C(`worktree = "${HM}"`), mapped: true, hash: true },
  { name: 'plain value cut at #', text: C(`worktree = ${HM}`), mapped: false, hash: true },
  { name: 'a bad line then a later good line', text: C('worktree = ..\\x', `worktree = ${FM}`), mapped: true },
  { name: 'the later [core] section wins', text: `[core]\nworktree = ..\\x\n[user]\nname = a\n[core]\nworktree = ${FM}\n`, mapped: true },
  { name: 'bare = false', text: C(`worktree = ${FM}`, 'bare = false'), mapped: true },
  { name: 'bare with an empty value', text: C(`worktree = ${FM}`, 'bare ='), mapped: true },
  { name: 'bare with a backslash', text: C(`worktree = ${FM}`, 'bare = x\\y'), mapped: true },
  { name: 'bare = true then bare = false', text: C(`worktree = ${FM}`, 'bare = true', 'bare = false'), mapped: true },
  { name: 'a backslash value', text: C('worktree = ..\\fm'), mapped: false },
  { name: 'a plain value holding a quote', text: C('worktree = ../f"m'), mapped: false },
  { name: 'empty quotes', text: C('worktree = ""'), mapped: false },
  { name: 'an empty plain value', text: C('worktree ='), mapped: false },
  { name: 'no =', text: C('worktree'), mapped: false },
  { name: 'text after the closing quote', text: C(`worktree = "${FM}" x`), mapped: false },
  { name: 'a good line then a later bad line', text: C(`worktree = ${FM}`, 'worktree = ..\\x'), mapped: false },
  { name: '[include]', text: `[include]\npath = x\n[core]\nworktree = ${FM}\n`, mapped: false },
  { name: '[Include] after the key', text: `[core]\nworktree = ${FM}\n[Include]\npath = x\n`, mapped: false },
  { name: '[includeIf]', text: `[core]\nworktree = ${FM}\n[includeIf "gitdir:x"]\npath = x\n`, mapped: false },
  { name: '[INCLUDEIF]', text: `[INCLUDEIF "gitdir:x"]\npath = x\n[core]\nworktree = ${FM}\n`, mapped: false },
  ...['true', '"true"', 'yes', 'on', '1', 'TRUE'].map((v): Form => ({ name: `bare = ${v}`, text: C(`worktree = ${FM}`, `bare = ${v}`), mapped: false })),
  { name: 'bare with no =', text: C(`worktree = ${FM}`, 'bare'), mapped: false },
  { name: '[core "x"] holding the key', text: `[core "x"]\nworktree = ${FM}\n`, mapped: false },
  { name: 'a key on the header line', text: `[core] worktree = ${FM}\n`, mapped: false },
  { name: 'the header [ core ]', text: `[ core ]\nworktree = ${FM}\n`, mapped: false },
];
const formWt = (f: Form): string => (f.hash ? hm.wt : fm.wt);
const formWant = (f: Form): string => (f.mapped ? (f.hash ? hm.main : fm.main) : formWt(f));
const writeForm = (f: Form): void => writeFileSync(join(f.hash ? hm.gd : fm.gd, 'config'), f.text);

// E-4: a good core.worktree whose target cannot be trusted: the worktree keeps its own project. `apply` breaks the
// fixture and returns the undo.
const e4 = buildSep(root, 'e4', 'rel');
const e4Cfg = join(e4.gd, 'config');
const e4Good = readFileSync(e4Cfg, 'utf-8');
const e4DotGit = readFileSync(join(e4.main, '.git'), 'utf-8');
const e4Json = readFileSync(join(e4.main, '.knowledge-graph', 'config.json'), 'utf-8');
const other = join(root, 'other-repo');
mkdirSync(other, { recursive: true });
writeConfig(other, 'other');
git(other, 'init', '-q', '-b', 'main');
const noGit = join(root, 'no-git-folder');
mkdirSync(noGit, { recursive: true });
writeConfig(noGit, 'nogit');
const E4: Array<{ name: string; apply: () => void; skip?: boolean }> = [
  { name: 'a target that is another repository holding a project', apply: () => writeFileSync(e4Cfg, C(`worktree = ${other}`)) },
  { name: 'a target with no project', apply: () => rmSync(join(e4.main, '.knowledge-graph'), { recursive: true }) },
  { name: 'a config that is not one JSON object', apply: () => writeFileSync(join(e4.main, '.knowledge-graph', 'config.json'), '[]') },
  { name: 'a folder that does not exist', apply: () => writeFileSync(e4Cfg, C(`worktree = ${join(root, 'no-such-folder')}`)) },
  { name: 'a target with no .git', apply: () => writeFileSync(e4Cfg, C(`worktree = ${noGit}`)) },
  { name: 'a .git file pointing nowhere', apply: () => writeFileSync(join(e4.main, '.git'), `gitdir: ${join(root, 'nowhere.git')}\n`) },
  { name: 'a config that cannot be read', apply: () => chmodSync(e4Cfg, 0o000), skip: process.getuid?.() === 0 },
];
function e4Restore(): void {
  chmodSync(e4Cfg, 0o644);
  writeFileSync(e4Cfg, e4Good);
  writeFileSync(join(e4.main, '.git'), e4DotGit);
  mkdirSync(join(e4.main, '.knowledge-graph'), { recursive: true });
  writeFileSync(join(e4.main, '.knowledge-graph', 'config.json'), e4Json);
}

/** stderr without the one `Discovered project` line every successful discovery already logs (unchanged). */
const noise = (err: string): string => err.split('\n').filter((l) => l.trim() && !l.includes('Discovered project')).join('\n');

// Rows that must make both searches print nothing (E-4): the new layouts.
const SILENT_PREFIXES = ['smbase', 'sprel', 'spabs', 'spnone', 'pcw', 'real', 'link'].map((n) => join(root, n));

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


  // E-3 / E-4: the forms of core.worktree and the untrusted targets, and silence while searching.
  const quiet: string[] = [];
  const origErr = console.error;
  const origLog = console.log;
  const capture = (...a: unknown[]): void => { quiet.push(a.map(String).join(' ')); };
  for (const f of FORMS) {
    writeForm(f);
    console.error = capture; console.log = capture;
    let got = '';
    try { got = discoverProject(formWt(f))?.projectDir ?? ''; } finally { console.error = origErr; console.log = origLog; }
    assert(got === formWant(f), `A: form "${f.name}" -> ${f.mapped ? 'main checkout' : 'own project'}`, `got ${rel(got)}`);
  }
  for (const k of E4) {
    if (k.skip) continue;
    k.apply();
    console.error = capture; console.log = capture;
    let got = '';
    try { got = discoverProject(e4.wt)?.projectDir ?? ''; } finally { console.error = origErr; console.log = origLog; e4Restore(); }
    assert(got === e4.wt, `A: ${k.name} -> own project`, `got ${rel(got)}`);
  }
  const quietNoise = quiet.filter((l) => !l.includes('Discovered project'));
  assert(quietNoise.length === 0, 'A: no search of the E-3 / E-4 rows prints anything', quietNoise.slice(0, 3).join(' | '));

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

  // A stand-in `git` first on PATH logs every call: neither search may start a git process (BR-9).
  const fakeBin = join(root, 'fake-git-bin');
  const gitLog = join(root, 'git-calls.log');
  mkdirSync(fakeBin, { recursive: true });
  writeExe(join(fakeBin, 'git'), `#!/bin/sh\necho "$@" >> ${JSON.stringify(gitLog)}\nexit 1\n`);
  rmSync(gitLog, { force: true }); // writeExe's warm-up call logged one line
  const envG = { ...env, PATH: `${fakeBin}:${env.PATH ?? ''}` };
  const findRun = (cwd: string, projectDir?: string): { out: string; err: string } => {
    const e: Record<string, string> = { ...envG, PWD: cwd };
    if (projectDir) e.CLAUDE_PROJECT_DIR = projectDir;
    const r = spawnSync('bash', ['-c', '. "$1"; kg_find_dir', 'kg-lib', lib], { cwd, env: e, encoding: 'utf-8' });
    return { out: (r.stdout ?? '').trim(), err: r.stderr ?? '' };
  };
  const findDir = (cwd: string, projectDir?: string): string => findRun(cwd, projectDir).out;
  const nodeRun = (from: string): { out: string; err: string } => {
    const r = spawnSync(process.execPath, ['-e',
      `import(${JSON.stringify(pathToFileURL(distProject).href)}).then((m) => { const p = m.discoverProject(process.argv[1]); console.log(p ? p.projectDir : ''); })`,
      from], { env: envG, encoding: 'utf-8' });
    return { out: (r.stdout ?? '').trim(), err: r.stderr ?? '' };
  };
  const nodeFind = (from: string): string => nodeRun(from).out;

  const loud: string[] = [];
  for (const [from, want] of TABLE) {
    const sh = findRun(from);
    const js = nodeRun(from);
    assert(sh.out === want && js.out === want, `B: ${rel(from)} -> ${rel(want)} in kg_find_dir and discoverProject`, `kg_find_dir ${rel(sh.out)}, discoverProject ${rel(js.out)}`);
    if (SILENT_PREFIXES.some((x) => from.startsWith(x)) && (noise(sh.err) || noise(js.err))) loud.push(`${rel(from)}: ${sh.err}${js.err}`.slice(0, 120));
  }
  // E-3 / E-4: the same forms in kg_find_dir and in the built discoverProject, and silence (stderr empty).
  const both = (name: string, from: string, want: string): void => {
    const sh = findRun(from);
    const js = nodeRun(from);
    assert(sh.out === want && js.out === want, `B: ${name} -> ${rel(want)} in kg_find_dir and discoverProject`, `kg_find_dir ${rel(sh.out)}, discoverProject ${rel(js.out)}`);
    if (noise(sh.err) || noise(js.err)) loud.push(`${name}: ${sh.err}${js.err}`.slice(0, 120));
  };
  for (const f of FORMS) { writeForm(f); both(`form "${f.name}"`, formWt(f), formWant(f)); }
  for (const k of E4) {
    if (k.skip) continue;
    k.apply();
    try { both(k.name, e4.wt, e4.wt); } finally { e4Restore(); }
  }
  assert(loud.length === 0, 'B: neither search prints on stderr for the submodule, separate-git-dir, form and E-4 rows', loud.slice(0, 3).join(' | '));
  assert(!existsSync(gitLog), 'B: no git process started by kg_find_dir or discoverProject over all rows', existsSync(gitLog) ? readFileSync(gitLog, 'utf-8').slice(-600) : '');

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

  // E-7: from a submodule worktree the Project line names the main checkout's project folder.
  const smDoctor = doctor(join(sm.wt, 'kg'));
  assert(smDoctor.includes(`(${smKg})`), 'C: kg doctor from a submodule worktree names the main checkout project folder', smDoctor.slice(0, 300));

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
