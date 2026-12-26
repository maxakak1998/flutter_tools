#!/usr/bin/env npx tsx
/**
 * Every linked worktree of a project uses the shared settings of the main checkout (bead knowle-n11vnk6, packet
 * worktree-settings). Real git repositories and worktrees in a temp folder with its own HOME, no daemon, no model. The
 * CLI runs from source (tsx src/cli.ts). Cases carry the ids of the output contract (R-n requirements, E-n edge cases).
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { spawnSync } from 'child_process';
import { TSX, CLI, makeGoodPacketCopy } from './fixtures/pr-fixture.js';
import { gitc, commitAll } from './fixtures/pr-git.js';
import { hasRule } from './fixtures/rule-id.js';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'kg-wts-')));
const HOME = join(tmp, 'home');
mkdirSync(join(HOME, '.knowledge-graph'), { recursive: true });
process.env.HOME = HOME;
delete process.env.KG_SETTINGS;
delete process.env.CLAUDE_PROJECT_DIR;
const userFile = join(HOME, '.knowledge-graph', 'knowledge.json');

// loaded after HOME is set: the project list path is read when the module loads
const { discoverProject } = await import('../src/project.js');
const { loadSettings, getSetting, projectSettingsRoots } = await import('../src/pr/settings.js');
const { hookDecision } = await import('../src/pr/gate.js');
const { setupSettings } = await import('../src/pr/setup.js');
const { primeBlock } = await import('../src/pr/status.js');
const { primeModulesLine } = await import('../src/module-awareness.js');
const { withBeadFiles } = await import('../src/client.js');
const { resolveRunnerCommand, runnerNameFor } = await import('../src/pr/runner.js');
const { runLint } = await import('../src/pr/lint.js');
const { branchBaseFor } = await import('../src/links/related.js');
const { closeAsks } = await import('../src/approvals/close-asks.js');
const { createApproval, readApproval } = await import('../src/approvals/store.js');

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail.slice(0, 400)}` : ''}`); failed++; }
}

type Obj = Record<string, any>;
const sharedFile = (root: string): string => join(root, '.knowledge-graph', 'settings.json');
const localFile = (root: string): string => join(root, '.knowledge-graph', 'settings.local.json');
const put = (file: string, value: Obj | string): void => writeFileSync(file, typeof value === 'string' ? value : `${JSON.stringify(value, null, 2)}\n`);
const read = (file: string): string => (existsSync(file) ? readFileSync(file, 'utf-8') : '');
const pr = (over: Obj = {}): Obj => ({ pr: { version: 1, ...over } });
const KG_WORK = JSON.stringify({ artifacts: { '.claude/skills/kg-work/SKILL.md': 'abc123abc123' } });

interface Layout { main: string; wt: string }
let layouts = 0;
/**
 * A KG project on `main` and a linked worktree `wt` on fix/x. `main`/`copy`: the shared settings file of each (null: none).
 * `tracked`: git tracks the file (main's is committed before the worktree is made).
 */
function layout(o: { main: Obj | string | null; copy?: Obj | string | null; tracked?: boolean; sub?: string }): Layout {
  const dir = join(tmp, `l${++layouts}`);
  const mainTop = join(dir, 'main');
  const main = join(mainTop, o.sub ?? '');
  mkdirSync(join(main, '.knowledge-graph'), { recursive: true });
  writeFileSync(join(main, '.knowledge-graph', 'config.json'), JSON.stringify({ project_id: `p${layouts}`, project_name: 'p' }));
  writeFileSync(join(mainTop, '.gitignore'), `.knowledge-graph/settings.local.json\n.knowledge-graph/state/\n${o.tracked ? '' : '.knowledge-graph/settings.json\n'}`);
  if (o.tracked && o.main !== null) put(sharedFile(main), o.main);
  gitc(mainTop, 'init', '-q', '-b', 'main');
  commitAll(mainTop, 'init');
  if (!o.tracked && o.main !== null) put(sharedFile(main), o.main);
  const wtTop = join(dir, 'wt');
  gitc(mainTop, 'worktree', 'add', '-q', '-b', 'fix/x', wtTop);
  const wt = join(wtTop, o.sub ?? '');
  if (o.copy === null) rmSync(sharedFile(wt), { force: true });
  else if (o.copy !== undefined) put(sharedFile(wt), o.copy);
  return { main, wt };
}

const marks = join(tmp, 'marks');
mkdirSync(marks, { recursive: true });
function kg(cwd: string, ...args: string[]): { status: number | null; out: string; err: string; all: string } {
  const env = { ...process.env, HOME, TMPDIR: marks, KG_SESSIONS_DIR: join(marks, 'sessions'), CLAUDE_CODE_SESSION_ID: 'lead-s', CLAUDE_PROJECT_DIR: '', KG_SETTINGS: '' };
  const r = spawnSync(TSX, [CLI, ...args], { cwd, encoding: 'utf-8', env });
  const clean = (s: string | null): string => (s ?? '').replace(/\x1b\[[0-9;]*m/g, '');
  return { status: r.status, out: clean(r.stdout), err: clean(r.stderr), all: clean(r.stdout) + clean(r.stderr) };
}
const load = (root: string) => loadSettings({ ...projectSettingsRoots(discoverProject(root, true)!), userFile, env: {} });
const target = (root: string): string => String(getSetting(load(root), 'pr.target_branch'));
const commit = async (cwd: string, command = 'git commit -m x') => hookDecision({ command, cwd, sessionId: '' }, { userFile, env: {}, handoff: false });
const show = (r: { code: number; lines: string[] }): string => `${r.code} | ${r.lines.join(' / ')}`;
function stage(dir: string, file: string): void {
  mkdirSync(join(dir, 'lib'), { recursive: true });
  writeFileSync(join(dir, 'lib', file), 'void f() {}\n');
  gitc(dir, 'add', `lib/${file}`);
}

/** The line of Part A as `kg change status` prints it, and doctor's `Settings file` detail; [] when there is none. */
const statusLines = (wt: string): string[] => kg(wt, 'change', 'status').out.split('\n').filter(l => l.startsWith('settings: '));
const doctorLines = (wt: string): string[] => kg(wt, 'doctor').all.split('\n').filter(l => /Settings file/.test(l));
const DIFFERS = (main: string): string => `settings: from ${sharedFile(main)}; this worktree's own copy differs and does not count`;
const NOFILE = (main: string): string => `settings: no shared file in ${join(main, '.knowledge-graph')} (defaults used); this worktree's own copy does not count`;
const END = " (the main checkout's file: every worktree uses it; commit it there if git tracks it)";

/** A good packet on a branch checked out in a linked worktree, `lib/z.dart` staged there; main on `main`. */
async function packetWorktree(prefix: string): Promise<{ main: string; wt: string; kgDir: string; cleanup(): void; editMain(f: (s: Obj) => void): void; editCopy(f: (s: Obj) => void): void }> {
  const g = await makeGoodPacketCopy({ prefix });
  writeFileSync(join(g.kgDir, 'installed.json'), KG_WORK);
  gitc(g.root, 'checkout', '-q', '-f', 'main');
  const wt = join(g.repo.tmp, 'wt');
  gitc(g.root, 'worktree', 'add', '-q', wt, g.branch);
  mkdirSync(join(wt, '.knowledge-graph'), { recursive: true });
  for (const f of ['config.json', 'settings.json']) writeFileSync(join(wt, '.knowledge-graph', f), readFileSync(join(g.kgDir, f)));
  stage(wt, 'z.dart');
  const edit = (dir: string) => (f: (s: Obj) => void): void => { const s = JSON.parse(read(sharedFile(dir))); f(s); put(sharedFile(dir), s); };
  return { main: g.root, wt, kgDir: g.kgDir, cleanup: () => g.cleanup(), editMain: edit(g.root), editCopy: edit(wt) };
}

/* ------------------------------------------------------------------ cases */

async function r1(): Promise<void> {
  console.error('\n📋 R-1: every read in a worktree uses the file of main');
  for (const tracked of [false, true]) {
    for (const copy of ['differs', 'none'] as const) {
      const label = `${tracked ? 'tracked' : 'ignored'} file, ${copy === 'none' ? 'no copy' : 'a differing copy'}`;
      const l = layout({ main: pr({ target_branch: 'develop' }), copy: copy === 'none' ? null : pr({ target_branch: 'stale' }), tracked });
      assert(target(l.wt) === 'develop', `R-1: loadSettings: ${label}`, target(l.wt));
      const s = kg(l.wt, 'settings', 'show');
      assert(s.out.includes('pr.target_branch = "develop"  (shared)'), `R-1: kg settings show: ${label}`, s.all);
    }
  }
  const off = layout({ main: { ...pr(), modules: { pre_edit: 'off' } }, copy: { ...pr(), modules: { pre_edit: 'card' } } });
  const card = primeModulesLine(discoverProject(off.wt, true)!, 'p-x1', ['module:M01'], { userFile, env: {} });
  assert(card === '', 'R-1: the module card follows modules.pre_edit of main', card);
  const flow = layout({ main: pr(), copy: {} });
  const prime = (await primeBlock(flow.wt, { userFile, env: {} })).lines.join('\n');
  assert(!prime.includes('change flow is off'), 'R-1: kg prime takes the change flow of main', prime);

  const p = await packetWorktree('kg-wts-r1-');
  try {
    p.editMain(s => { s.pr.approvals = { release: 'owner' }; });
    p.editCopy(s => { s.pr.approvals = { release: 'agent' }; });
    const a = kg(p.wt, 'change', 'approved', 'release', '--subject', `dev:${'c'.repeat(40)}`);
    assert(a.status === 1 && a.all.includes('owner'), 'R-1: kg change approved asks by the settings of main', `${a.status} ${a.all}`);
  } finally { p.cleanup(); }

  const sub = layout({ main: pr({ target_branch: 'develop' }), copy: pr({ target_branch: 'stale' }), sub: 'proj' });
  assert(target(sub.wt) === 'develop', 'E-3: a project in a subfolder: the file of main at the same place counts', target(sub.wt));
  const local = layout({ main: pr({ approvals: { epic: 'agent' } }), copy: pr({ approvals: { epic: 'agent' } }) });
  put(localFile(local.main), pr({ approvals: { epic: 'owner' } }));
  assert(getSetting(load(local.wt), 'pr.approvals.epic') === 'owner', 'E-5: the personal file of main raises a point to owner in a worktree');
}

async function r2(): Promise<void> {
  console.error('\n📋 R-2: a copy without a shared file in main counts for nothing');
  const l = layout({ main: null, copy: pr({ target_branch: 'stale', approvals: { release: 'owner' } }) });
  const s = load(l.wt);
  assert(!s.adopted && getSetting(s, 'pr.approvals.release') !== 'owner' && getSetting(s, 'pr.target_branch') !== 'stale', 'R-2: the shared layer is empty and the project has no change-flow settings', JSON.stringify({ adopted: s.adopted, target: getSetting(s, 'pr.target_branch') }));
  const shown = kg(l.wt, 'settings', 'show').out;
  assert(shown.length > 0 && !shown.includes('(shared)'), 'R-2: kg settings show gives the built-in values', shown);
}

async function r3(): Promise<void> {
  console.error('\n📋 R-3: the links settings of issue_show and issue_related come from main');
  const l = layout({ main: { ...pr({ target_branch: 'develop', remote: 'origin' }), links: { ignore_paths: ['a.txt'] } }, copy: { ...pr(), links: { ignore_paths: [] } } });
  writeFileSync(join(l.wt, 'a.txt'), 'a\n');
  writeFileSync(join(l.wt, 'b.txt'), 'b\n');
  gitc(l.wt, 'add', 'a.txt', 'b.txt');
  gitc(l.wt, 'commit', '-q', '-m', 'two files\n\nRefs: p-x000001');
  const files = ((withBeadFiles({}, l.wt, 'p-x000001') as any).files as { path: string }[]).map(f => f.path);
  assert(files.join() === 'b.txt', 'R-3: the files of a bead leave out what main ignores', files.join());

  // develop stays at the first commit; a main that moved on is where the copy would look
  gitc(l.main, 'branch', 'develop');
  writeFileSync(join(l.main, 'm.txt'), 'm\n');
  gitc(l.main, 'add', 'm.txt');
  gitc(l.main, 'commit', '-q', '-m', 'main moves');
  gitc(l.wt, 'reset', '-q', '--hard', 'main');
  const base = branchBaseFor(l.wt, join(l.main, '.knowledge-graph'), 'p-x000001', 'p-x000001', { userFile, env: {} });
  assert(base === gitc(l.main, 'rev-parse', 'develop').trim(), 'R-3: the base of the branch uses the target branch of main', `${base}`);
}

async function r5(): Promise<void> {
  console.error('\n📋 R-5: a shared write in a worktree writes the file of main');
  const l = layout({ main: pr(), copy: pr({ target_branch: 'mine' }) });
  const before = read(sharedFile(l.wt));
  const r = kg(l.wt, 'settings', 'set', 'pr.remote', '"up"', '--shared');
  assert(r.status === 0 && r.out.trim() === `set pr.remote = "up" in .knowledge-graph/settings.json (shared): ${sharedFile(l.main)}${END}`, 'R-5: set names the file of main and says every worktree uses it', r.all);
  assert(JSON.parse(read(sharedFile(l.main))).pr.remote === 'up' && read(sharedFile(l.wt)) === before, 'R-5: main changed, the copy keeps its bytes');
  const u = kg(l.wt, 'settings', 'unset', 'pr.remote', '--shared');
  assert(u.status === 0 && u.out.trim() === `unset pr.remote in .knowledge-graph/settings.json (shared): ${sharedFile(l.main)}${END}` && !('remote' in JSON.parse(read(sharedFile(l.main))).pr), 'R-5: unset writes the file of main too', u.all);
  const e14 = kg(l.wt, 'settings', 'unset', 'pr.target_branch', '--shared');
  assert(e14.status === 1 && e14.out.startsWith('nothing to change') && read(sharedFile(l.wt)) === before, 'E-14: a key only the copy holds: nothing to change, the copy untouched', e14.all);
  const mainBefore = read(sharedFile(l.main));
  const e12 = kg(l.wt, 'settings', 'set', 'pr.approvals.epic', '"nobody"', '--shared');
  assert(e12.status === 2 && hasRule(e12.all, 'F6') && read(sharedFile(l.main)) === mainBefore && read(sharedFile(l.wt)) === before, 'E-12: a write that adds a fatal finding writes nothing', e12.all);
  const inMain = kg(l.main, 'settings', 'set', 'pr.remote', '"up"', '--shared');
  assert(inMain.out.trim() === `set pr.remote = "up" in .knowledge-graph/settings.json (shared): ${sharedFile(l.main)}`, 'R-5: in main the answer is the one of today', inMain.all);
  const own = kg(l.wt, 'settings', 'set', 'links.sweep_files', '7');
  assert(own.status === 0 && own.out.trim().endsWith(localFile(l.main)), 'R-5: --local is as today', own.all);

  const none = layout({ main: null, copy: pr() });
  const copyBefore = read(sharedFile(none.wt));
  const c = kg(none.wt, 'settings', 'set', 'pr.remote', '"up"', '--shared');
  assert(c.status === 0 && existsSync(sharedFile(none.main)) && read(sharedFile(none.wt)) === copyBefore, 'R-5: with no file in main, set creates it there', c.all);
}

async function r6(): Promise<void> {
  console.error('\n📋 R-6: a branch that lowers a stop in its copy changes nothing');
  const APPROVAL = "needs the owner's approval";
  const p = await packetWorktree('kg-wts-r6-');
  try {
    p.editMain(s => { s.pr.approvals = { epic: 'owner', output: 'owner', handover: 'owner', release: 'agent' }; });
    p.editCopy(s => { s.pr.approvals = { epic: 'agent', output: 'agent', handover: 'agent', release: 'agent' }; });
    gitc(p.wt, 'add', '.knowledge-graph/settings.json');
    for (const [from, r] of [['the worktree', await commit(p.wt)], ['main', await commit(p.main, `git -C ${p.wt} commit -m x`)]] as const) {
      assert(r.code === 2 && r.lines.some(l => l.includes(APPROVAL)), `R-6: the stop of main holds, judged from ${from}`, show(r));
    }
  } finally { p.cleanup(); }

  const l = layout({ main: pr({ approvals: { epic: 'owner' } }), tracked: true });
  gitc(l.main, 'checkout', '-q', '-b', 'older');
  put(sharedFile(l.main), pr({ approvals: { epic: 'agent' } }));
  gitc(l.main, 'commit', '-qam', 'older values');
  assert(getSetting(load(l.wt), 'pr.approvals.epic') === 'agent', 'E-16: the file that lies in main counts, whatever branch is checked out there', String(getSetting(load(l.wt), 'pr.approvals.epic')));
  const line = statusLines(l.wt);
  assert(line.join() === `${DIFFERS(l.main)}; only the copy says: pr.approvals.epic "owner"`, 'E-16: the line names the key', line.join());
}

async function r7r8(): Promise<void> {
  console.error('\n📋 R-7, R-8: the line about a copy');
  const l = layout({ main: pr({ approvals: { release: 'agent' }, code_validator: { required: false } }), copy: pr({ code_validator: { required: true }, approvals: { release: 'owner', epic: 'agent' } }) });
  const want = `${DIFFERS(l.main)}; only the copy says: pr.approvals.release "owner", pr.code_validator.required true`;
  const st = statusLines(l.wt);
  assert(st.length === 1 && st[0] === want, 'R-7, R-8: kg change status prints one line with the stricter keys', st.join(' | '));
  const dr = doctorLines(l.wt);
  assert(dr.length === 1 && dr[0].includes(want.replace('settings: ', '')), 'R-7: kg doctor prints the same line', dr.join(' | '));
  const js = kg(l.wt, 'change', 'status', '--json');
  assert(js.err.split('\n').includes(want) && !js.out.includes('does not count'), 'R-7: with --json the line is on stderr', js.all);
  assert(statusLines(l.main).length === 0, 'R-7: no line in main');
  const hook = await commit(l.wt);
  const prime = (await primeBlock(l.wt, { userFile, env: {} })).lines;
  assert(![...hook.lines, ...prime].some(x => x.includes('does not count')), 'R-7: no hook output holds the line', `${show(hook)} ${prime.join(' / ')}`);

  const value: Obj = { pr: { version: 1, remote: 'origin', target_branch: 'main' } };
  const equal = layout({ main: value, copy: '{"pr":{"target_branch":"main",   "remote":"origin","version":1}}' });
  assert(statusLines(equal.wt).length === 0 && doctorLines(equal.wt).length === 0, 'R-7: equal values (other spaces and key order): no line', statusLines(equal.wt).join());
  const missing = layout({ main: value, copy: null });
  assert(statusLines(missing.wt).length === 0 && doctorLines(missing.wt).length === 0, 'R-7: no copy: no line', statusLines(missing.wt).join());
  const linkedCopy = layout({ main: value, copy: null });
  symlinkSync(sharedFile(linkedCopy.main), sharedFile(linkedCopy.wt));
  assert(statusLines(linkedCopy.wt).length === 0, 'E-15: the copy is a link to the file of main: no line', statusLines(linkedCopy.wt).join());
  const broken = layout({ main: value, copy: '{ broken' });
  const b = statusLines(broken.wt);
  assert(b.join() === DIFFERS(broken.main), 'E-2: a copy that does not parse: the line without the end', b.join());
  const array = layout({ main: value, copy: '[1]' });
  assert(statusLines(array.wt).join() === DIFFERS(array.main), 'E-2: a copy that is no JSON object: the line without the end', statusLines(array.wt).join());
  const noMain = layout({ main: null, copy: value });
  assert(statusLines(noMain.wt).join() === NOFILE(noMain.main), 'R-7: no shared file in main: the second form', statusLines(noMain.wt).join());

  const bad = layout({ main: '{ broken', copy: pr({ approvals: { release: 'owner' } }) });
  const e1 = kg(bad.wt, 'change', 'status');
  assert(e1.status === 2 && e1.all.includes(sharedFile(bad.main)) && !e1.all.includes('does not count'), 'E-1: the file of main does not parse: exit 2 with the full path, no line', `${e1.status} ${e1.all}`);
  stage(bad.wt, 'w.dart');
  const h = await commit(bad.wt);
  assert(h.code === 0 && h.lines.some(x => x.includes('not gated') && x.includes(sharedFile(bad.main))), 'E-1: the commit check answers "not gated" with the reason', show(h));

  const held = layout({ main: pr({ approvals: { epic: 'owner' } }), copy: pr({ approvals: { epic: 'owner' }, target_branch: 'x' }) });
  assert(statusLines(held.wt).join() === DIFFERS(held.main), 'E-4: main says owner too: the key is not named', statusLines(held.wt).join());
  const byLocal = layout({ main: pr({ approvals: { epic: 'agent' } }), copy: pr({ approvals: { epic: 'owner' } }) });
  put(localFile(byLocal.main), pr({ approvals: { epic: 'owner' } }));
  assert(statusLines(byLocal.wt).join() === DIFFERS(byLocal.main), 'E-4: owner by the personal file of main: the key is not named', statusLines(byLocal.wt).join());
  const byDefault = layout({ main: pr(), copy: pr({ approvals: { epic: 'owner' } }) });
  assert(statusLines(byDefault.wt).join() === DIFFERS(byDefault.main), 'E-4: owner by the built-in value: the key is not named', statusLines(byDefault.wt).join());
}

async function r9(): Promise<void> {
  console.error('\n📋 R-9: in a worktree a finding names the file with its full path');
  const main: Obj = { pr: { version: 1, code_validator: { required: true }, approvals: { epic: 'nobody' } } };
  const l = layout({ main, copy: main });
  put(localFile(l.main), pr({ code_validator: { required: false } }));
  const want = [`F6 ${sharedFile(l.main)}: `, `in ${sharedFile(l.main)}`, `F2 ${localFile(l.main)}: `, `from ${localFile(l.main)}`];
  for (const [name, args] of [['kg settings show', ['settings', 'show']], ['kg change status', ['change', 'status']], ['kg change setup --check', ['change', 'setup', '--check']], ['kg doctor', ['doctor']]] as const) {
    const out = kg(l.wt, ...args).all;
    // status stops on the fatal finding and prints that one only, as it does in main
    const gone = (name === 'kg change status' ? want.slice(0, 2) : want).filter(w => !out.includes(w));
    assert(gone.length === 0, `R-9: ${name}: full paths in the finding and in its fix`, `missing ${gone.join(' ; ')} in ${out}`);
  }
  const inMain = kg(l.main, 'change', 'setup', '--check').out;
  assert(inMain.includes('F6 .knowledge-graph/settings.json: ') && inMain.includes('in .knowledge-graph/settings.json') && inMain.includes('from .knowledge-graph/settings.local.json') && !inMain.includes(sharedFile(l.main)), 'R-9: in main the texts are as today', inMain);

  const old = layout({ main: pr({ validator: { timeout_seconds: 5 } }), copy: pr() });
  const f5 = kg(old.wt, 'settings', 'show').all;
  assert(f5.includes(`F5 ${sharedFile(old.main)}: `), 'R-9: F5 names the full path', f5);
  const secret = layout({ main: { ...pr(), agents: { launchers: { codex: ['ccs', 'codex'] } }, links: { api_token: 'x' } }, copy: pr() });
  const all = kg(secret.wt, 'settings', 'show').all;
  for (const rule of ['F1', 'F3', 'F4']) assert(all.includes(`${rule} ${sharedFile(secret.main)}: `), `R-9: ${rule} names the full path`, all);
  const parse = layout({ main: '{ broken', copy: pr() });
  const e = kg(parse.wt, 'settings', 'show');
  assert(e.status === 2 && e.all.includes(`${sharedFile(parse.main)}: does not parse`), 'R-9: the parse error names the full path', e.all);
}

/** The five messages outside the F lines that ask a person to edit a settings file: the full path in a worktree, today's text in main. */
async function r9Messages(): Promise<void> {
  console.error('\n📋 R-9: the other messages that ask to edit a settings file');
  const SHORT = '.knowledge-graph/settings.json';
  const l = layout({ main: pr({ handover: { dir: 'docs/out' }, epic_reviewer: { runner: '' } }), copy: pr() });
  put(localFile(l.main), {});
  for (const [root, name, where] of [[l.wt, sharedFile(l.main), 'worktree'], [l.main, SHORT, 'main']] as const) {
    const doctor = kg(root, 'doctor').all;
    assert(doctor.includes(`then set modules.coverage on in ${name}`), `R-9: ${where}: doctor's Module map line`, doctor.split('\n').find(x => x.includes('Module map')) ?? doctor);
    const check = kg(root, 'change', 'setup', '--check').out;
    assert(check.includes(`fix: remove it from ${name}`), `R-9: ${where}: the pr.handover.dir line of setup --check`, check.split('\n').find(x => x.includes('handover.dir')) ?? check);
    const said = (f: () => unknown): string => { try { f(); return 'no error'; } catch (e) { return (e as Error).message; } };
    const undefinedRunner = said(() => resolveRunnerCommand('nope', load(root)));
    assert(undefinedRunner.endsWith(`add pr.runners.nope to ${name}`), `R-9: ${where}: a runner that is not defined`, undefinedRunner);
    const noRunner = said(() => runnerNameFor('epic_reviewer', load(root)));
    assert(noRunner.endsWith(`set pr.epic_reviewer.runner in ${name}`), `R-9: ${where}: a role with no runner`, noRunner);
  }

  const g = await makeGoodPacketCopy({ prefix: 'kg-wts-o0-' });
  try {
    const map = (root: string): void => {
      mkdirSync(join(root, 'docs', 'architect', 'M01-a'), { recursive: true });
      writeFileSync(join(root, 'docs', 'architect', 'arch-kit.yaml'), 'name: x\n');
      writeFileSync(join(root, 'docs', 'architect', 'M01-a', 'module.yaml'), 'id: M01\nname: "A"\nowns:\n  - "src/**"\n');
    };
    const shared = sharedFile(g.root);
    put(shared, { ...JSON.parse(read(shared)), modules: { coverage: 'on' } });
    const o0 = async (root: string): Promise<string> => {
      const r = await runLint({ root, complete: true, sessionId: '', userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {} });
      return [...r.lines, ...r.info].find(x => x.includes('O0')) ?? r.lines.join(' / ');
    };
    map(g.root);
    const inMain = await o0(g.root);
    assert(inMain.endsWith(`or set modules.coverage off in ${SHORT}`), 'R-9: main: the O0 fix', inMain);
    rmSync(join(g.root, 'docs', 'architect'), { recursive: true, force: true });
    gitc(g.root, 'checkout', '-q', 'main');
    const wt = join(g.repo.tmp, 'wt');
    gitc(g.root, 'worktree', 'add', '-q', wt, g.branch);
    map(wt);
    const inWt = await o0(wt);
    assert(inWt.endsWith(`or set modules.coverage off in ${shared}`), 'R-9: worktree: the O0 fix', inWt);
  } finally { g.cleanup(); }
}

async function r11(): Promise<void> {
  console.error('\n📋 R-11: close-asks decides by the settings of main');
  const run = (root: string): string => closeAsks({ projects: [root], mounts: [], userFile, env: {} }).join('\n');
  const pend = (root: string, packet = '', n = 0): string => createApproval(join(root, '.knowledge-graph'), { kind: 'output', work: `output-${packet || n}`, subject: { hash: `sha256:${'a'.repeat(64)}` }, packet, askedBy: 'lead-s' }).id;
  const packetOf = (root: string, id: string, branch: string): string => {
    const dir = join(root, '.knowledge-graph', 'state', 'pr', id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'packet.json'), JSON.stringify({ id, branch }));
    return id;
  };
  const open = (root: string, id: string): boolean => readApproval(join(root, '.knowledge-graph'), id)?.status === 'pending';

  const l = layout({ main: pr({ approvals: { output: 'agent' } }), copy: pr({ approvals: { output: 'owner' } }) });
  const a = pend(l.main);
  const b = pend(l.main, packetOf(l.main, 'pa', 'fix/x'));
  rmSync(l.wt, { recursive: true, force: true });
  const gone = pend(l.main, packetOf(l.main, 'pgone', 'feat/deleted'));
  const out = run(l.main);
  assert(!open(l.main, a) && !open(l.main, b) && !open(l.main, gone), 'R-11 / E-9: a deleted worktree takes no question away: closed with and without a packet', out);

  const own = layout({ main: pr({ approvals: { output: 'owner' } }), copy: pr({ approvals: { output: 'agent' } }) });
  const k = pend(own.main, packetOf(own.main, 'pk', 'fix/x'));
  const k2 = pend(own.main);
  const ownOut = run(own.main);
  assert(open(own.main, k) && open(own.main, k2) && ownOut === '0 closed', 'R-11: main says owner: the question stays open without a line', ownOut);

  const plain = join(tmp, 'plain');
  mkdirSync(join(plain, '.knowledge-graph'), { recursive: true });
  writeFileSync(join(plain, '.knowledge-graph', 'config.json'), JSON.stringify({ project_id: 'plain', project_name: 'plain' }));
  put(sharedFile(plain), pr({ approvals: { output: 'agent' } }));
  const q = pend(plain);
  const plainOut = run(plain);
  assert(!open(plain, q), 'R-11 / E-10: a project outside git: the question is closed', plainOut);
}

async function r12(): Promise<void> {
  console.error('\n📋 R-12: the change flow is the one of main');
  const PLAIN = 'change flow missing: run kg init';
  const l = layout({ main: {}, copy: pr() });
  writeFileSync(join(l.main, '.knowledge-graph', 'installed.json'), KG_WORK);
  stage(l.wt, 'w.dart');
  const r = await commit(l.wt);
  assert(r.code === 2 && r.lines.join('\n') === PLAIN, 'R-12 / E-13: main without a pr section: refused with the plain text', show(r));
  const viaMain = await commit(l.main, `git -C ${l.wt} commit -m x`);
  assert(show(viaMain) === show(r), 'E-13: the commit check answers in the worktree as from main', show(viaMain));
  setupSettings(l.main, { userFile });
  const after = await commit(l.wt);
  assert(!after.lines.join('\n').includes('change flow missing'), 'R-12: after kg init in main the commit is no longer refused for this', show(after));

  const lacks = layout({ main: pr(), copy: {} });
  writeFileSync(join(lacks.main, '.knowledge-graph', 'installed.json'), KG_WORK);
  stage(lacks.wt, 'w.dart');
  const j = await commit(lacks.wt);
  assert(!j.lines.join('\n').includes('change flow missing') && j.lines.join('\n').includes('has no packet'), 'R-12: only the copy lacks the section: judged as any branch', show(j));
}

async function r13(): Promise<void> {
  console.error('\n📋 R-13: a worktree needs config.json only');
  const l = layout({ main: pr({ target_branch: 'develop' }), copy: null });
  rmSync(join(l.wt, '.knowledge-graph'), { recursive: true, force: true });
  const out = kg(l.wt, 'doctor').all;
  const line = out.split('\n').find(x => x.includes('no project here')) ?? '';
  assert(line.includes('copy config.json from the main checkout') && !line.includes('settings.json'), 'R-13: doctor in a folder without a project asks to copy config.json only', line || out);
  mkdirSync(join(l.wt, '.knowledge-graph'), { recursive: true });
  writeFileSync(join(l.wt, '.knowledge-graph', 'config.json'), read(join(l.main, '.knowledge-graph', 'config.json')));
  const p = discoverProject(l.wt, true)!;
  assert(p.dbPath.startsWith(join(l.main, '.knowledge-graph')) && target(l.wt) === 'develop', 'R-13: config.json alone gets the database and the settings of main', `${p.dbPath} ${target(l.wt)}`);
}

async function r15(): Promise<void> {
  console.error('\n📋 R-15: a folder kg does not map to a main checkout reads its own file');
  const dir = join(tmp, 'layouts');
  mkdirSync(dir, { recursive: true });
  const kgFolder = (root: string, branch: string): void => {
    mkdirSync(join(root, '.knowledge-graph'), { recursive: true });
    writeFileSync(join(root, '.knowledge-graph', 'config.json'), JSON.stringify({ project_id: 'x', project_name: 'x' }));
    put(sharedFile(root), pr({ target_branch: branch }));
  };
  const source = join(dir, 'source');
  mkdirSync(source);
  gitc(dir, 'init', '-q', '-b', 'main', source);
  kgFolder(source, 'source');
  commitAll(source, 'init');

  const bare = join(dir, 'bare.git');
  gitc(dir, 'clone', '-q', '--bare', source, bare);
  const bareWt = join(dir, 'bare-wt');
  gitc(bare, 'worktree', 'add', '-q', '-b', 'b1', bareWt);
  put(sharedFile(bareWt), pr({ target_branch: 'own-bare' }));
  assert(target(bareWt) === 'own-bare', 'R-15: a worktree of a bare repository', target(bareWt));

  const sep = join(dir, 'sep');
  gitc(dir, 'clone', '-q', `--separate-git-dir=${join(dir, 'sep-git')}`, source, sep);
  const sepWt = join(dir, 'sep-wt');
  gitc(sep, 'worktree', 'add', '-q', '-b', 'b2', sepWt);
  put(sharedFile(sepWt), pr({ target_branch: 'own-sep' }));
  assert(target(sepWt) === 'own-sep', 'R-15: a worktree of a --separate-git-dir repository without core.worktree', target(sepWt));

  const outer = join(dir, 'outer');
  gitc(dir, 'clone', '-q', source, outer);
  gitc(outer, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', source, 'mod');
  gitc(outer, 'commit', '-q', '-m', 'submodule');
  const outerWt = join(dir, 'outer-wt');
  gitc(outer, 'worktree', 'add', '-q', '-b', 'b3', outerWt);
  gitc(outerWt, '-c', 'protocol.file.allow=always', 'submodule', 'update', '-q', '--init');
  put(sharedFile(join(outerWt, 'mod')), pr({ target_branch: 'own-sub' }));
  assert(target(join(outerWt, 'mod')) === 'own-sub', 'R-15: a submodule inside a worktree of the outer repository', target(join(outerWt, 'mod')));

  const modWt = join(dir, 'mod-wt');
  put(sharedFile(join(outer, 'mod')), pr({ target_branch: 'submodule-main' }));
  gitc(join(outer, 'mod'), 'worktree', 'add', '-q', '-b', 'b4', modWt);
  assert(target(modWt) === 'submodule-main', 'R-15: a worktree made from a submodule reads the submodule\'s main folder', target(modWt));

  const late = layout({ main: pr({ target_branch: 'develop' }), copy: pr({ target_branch: 'own-late' }) });
  const config = join(late.main, '.knowledge-graph', 'config.json');
  const text = read(config);
  unlinkSync(config);
  assert(target(late.wt) === 'own-late', 'R-15: a main folder without config.json: the worktree reads its own file', target(late.wt));
  writeFileSync(config, text);
  assert(target(late.wt) === 'develop', 'E-17: the main folder gets config.json later: the next read uses its settings', target(late.wt));
}

function r18(): void {
  console.error('\n📋 R-18: the docs state the new rule');
  const root = new URL('..', import.meta.url).pathname;
  const doc = (f: string): string => readFileSync(join(root, f), 'utf-8');
  const moduleDocs = readdirSync(join(root, 'docs', 'architect'), { recursive: true }).map(String).filter(f => f.startsWith('M10-') && f.endsWith('.md')).map(f => join('docs/architect', f));
  const files = ['docs/cli.md', '.claude/rules/pr-flow.md', '.claude/rules/artifacts-install.md', 'docs/key-files.md', 'docs/testing.md', ...moduleDocs];
  for (const f of files) {
    const hits = ['sharedRoot', 'projectInCopy', "the worktree's own `.knowledge-graph/settings.json`", 'says owner', 'judged by that working copy'].filter(w => doc(f).includes(w));
    assert(hits.length === 0, `R-18: ${f} no longer states the old rule`, hits.join(', '));
  }
  const cli = doc('docs/cli.md');
  for (const s of ["this worktree's own copy differs and does not count", 'every worktree uses it']) assert(cli.includes(s), `R-18: docs/cli.md says "${s}"`);
  const row = cli.split('\n').find(l => l.startsWith('|') && l.split('|')[1]?.includes('projects close-asks')) ?? '';
  assert(row.includes('the settings of the main checkout'), 'R-18: the row projects close-asks says "the settings of the main checkout"');
  for (const s of ["judged by the main checkout's settings", 'whoever merges a settings change brings it to the main checkout']) assert(doc('.claude/rules/pr-flow.md').includes(s), `R-18: pr-flow.md says "${s}"`);
  assert(doc('.claude/rules/artifacts-install.md').includes('`config.json` alone is enough'), 'R-18: artifacts-install.md says "`config.json` alone is enough"');
}

const CASES: Array<[string, () => void | Promise<void>]> = [['R-1', r1], ['R-2', r2], ['R-3', r3], ['R-5', r5], ['R-6', r6], ['R-7', r7r8], ['R-9', async () => { await r9(); await r9Messages(); }], ['R-11', r11], ['R-12', r12], ['R-13', r13], ['R-15', r15], ['R-18', r18]];
const asked = process.argv.slice(2);
try {
  for (const [id, run] of CASES) {
    if (asked.length && !asked.includes(id)) continue;
    try { await run(); }
    catch (e) { console.error(`  ❌ ${id}: CRASH: ${e instanceof Error ? e.stack : String(e)}`); failed++; }
  }
} finally { rmSync(tmp, { recursive: true, force: true }); }
console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
