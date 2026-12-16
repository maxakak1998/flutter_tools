#!/usr/bin/env npx tsx
/**
 * Epic knowle-rh8cloq: the KG hooks judge the folder an edit happens in (src/edit-folder.ts).
 * Every case runs the built CLI with CLAUDE_PROJECT_DIR = the main checkout (Claude Code keeps it at the session's start
 * folder) and the hook input `cwd` / `file_path` in a REAL linked worktree under <repo>/.claude/worktrees/. No daemon.
 * Needs `npm run build`, git.
 *   Part A (R-1, R-2, R-3, R-7, E-3): `kg goal pre-edit`: the no-packet line, the file's beads, the main checkout, no file path.
 *   Part B (R-8, E-2): a file in another repository, a folder that is gone: silent, exit 0.
 *   Part C (R-5, E-4): `kg prime` names the worktree's branch; a session started inside the worktree.
 *   Part D (R-4, E-5): the same for a submodule and for separate-git-dir repositories (knowle-el5whql).
 *   Part E (R-4, E-8): `editFolder` through symbolic links, for the same layouts.
 */
import { existsSync, mkdirSync, realpathSync, symlinkSync, writeFileSync } from 'fs';
import { spawnSync } from 'child_process';
import { dirname, join, resolve } from 'path';
import { fileURLToPath } from 'url';
import { makePrProject } from './fixtures/pr-fixture.js';
import { makeRepo, gitc, commitAll } from './fixtures/pr-git.js';
import { discoverProject } from '../src/project.js';
import { editFolder } from '../src/edit-folder.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = join(ROOT, 'dist', 'cli.js');
let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
if (!existsSync(CLI)) { console.error('dist/cli.js missing: run npm run build'); process.exit(1); }

const nudge = (b: string): string => `Packet: No packet on ${b}: a work request goes through kg-work first (branch, bead, the person reviews the Epic and output contract) before any code edit.`;

const fx = makePrProject({ prefix: 'kg-wt-hook-' });
const { root, kgDir } = fx;
const TMPDIR_ = join(fx.repo.tmp, 'tmpdir'); mkdirSync(TMPDIR_, { recursive: true });
const SESSIONS = join(fx.repo.tmp, 'sessions');

function put(dir: string, rel: string, text: string): void { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), text); }
/** The hook, run from the main checkout with CLAUDE_PROJECT_DIR there, like Claude Code does for a worktree session. */
function run(args: string[], input: Record<string, unknown>, o: { projectDir?: string; cwd?: string } = {}): { code: number; out: string; err: string } {
  const r = spawnSync(process.execPath, [CLI, ...args], {
    input: JSON.stringify(input), cwd: o.cwd ?? root, encoding: 'utf-8',
    // KG_PUSH_NO_DEADLINE: these cases judge the block's content, not the 2000 ms promise: no deadline, so speed cannot fail them
    env: { ...fx.env, CLAUDE_PROJECT_DIR: o.projectDir ?? root, KG_SESSIONS_DIR: SESSIONS, TMPDIR: TMPDIR_, KG_PUSH_NO_DEADLINE: '1' },
  });
  return { code: r.status ?? -1, out: r.stdout ?? '', err: r.stderr ?? '' };
}
function hookText(out: string): string {
  const line = out.trim().split('\n').filter(l => l.startsWith('{')).pop();
  if (!line) return '';
  try { return JSON.parse(line).hookSpecificOutput?.additionalContext ?? ''; } catch { return ''; }
}
/** additionalContext of the hook JSON line (prime prints one). */
const ctx = hookText;
let sid = 0;
const pre = (file: string | undefined, cwd: string, o: { projectDir?: string } = {}): { code: number; text: string; err: string } => {
  const r = run(['goal', 'pre-edit'], { session_id: `WT${++sid}`, cwd, tool_name: 'Edit', ...(file ? { tool_input: { file_path: file } } : { tool_input: {} }) }, o);
  return { code: r.code, text: hookText(r.out), err: r.err };
};
const noPkt = (t: string): string => (t.split('\n').find(l => l.startsWith('Packet: No packet on ')) ?? '');

// ---- fixture: flow required, a bead with a commit on lib/w.dart (on main), two worktrees, one packet
writeFileSync(join(kgDir, 'installed.json'), JSON.stringify({ artifacts: { '.claude/skills/kg-work/SKILL.md': 'abc123abc123' } }));
put(kgDir, 'sync/chunks/kg-wt.json', JSON.stringify({ issue_ref: 'kg-wt', summary: 'Bead of the worktree file', issue_status: 'open' }));
put(root, 'lib/w.dart', 'w0\n');
commitAll(root, 'feat: w\n\nRefs: kg-wt');
const WT = join(root, '.claude', 'worktrees');
const wtA = join(WT, 'agent-a');
const wtB = join(WT, 'agent-b');
gitc(root, 'worktree', 'add', '-q', '-b', 'feat/wt-a', wtA);
gitc(root, 'worktree', 'add', '-q', '-b', 'feat/wt-b', wtB);
const pdir = join(kgDir, 'state', 'pr', 'px');
put(pdir, 'packet.json', JSON.stringify({ schema: 'kg-pr-packet/1', id: 'px', branch: 'feat/wt-a', target: 'main', bead: { ref: 'kg-wt' }, template: { name: 'x', version: 1, files: ['EPIC', 'OUTPUT', 'TODO', 'EVIDENCE'], roles_hash: 'sha256:0' } }));

console.error('\n📋 Part A: kg goal pre-edit in a linked worktree (CLAUDE_PROJECT_DIR = the main checkout)');
{
  const a = pre(join(wtA, 'lib', 'x.dart'), wtA);
  assert(a.code === 0 && noPkt(a.text) === '', 'R-1: a worktree on a branch with a packet: no "No packet" line', a.text);
  const b = pre(join(wtB, 'lib', 'x.dart'), wtB);
  assert(b.code === 0 && noPkt(b.text) === nudge('feat/wt-b'), 'R-2: a worktree on a branch with no packet: the line names that branch, not main', b.text);
  const m = pre(join(root, 'lib', 'x.dart'), root);
  assert(m.code === 0 && noPkt(m.text) === nudge('main'), 'R-7: the main checkout still names its own branch', m.text);
  const nf = pre(undefined, wtB);
  assert(nf.code === 0 && noPkt(nf.text) === nudge('feat/wt-b'), 'E-3: no file path: the input cwd is the edit folder', nf.text);
  const inMain = pre(join(wtB, 'lib', 'x.dart'), root);
  assert(inMain.code === 0 && noPkt(inMain.text) === nudge('feat/wt-b'), 'R-2: the file picks the folder, whatever the input cwd says', inMain.text);
  // the consult push: the same file, the same beads, in the main checkout and in the worktree
  const wf = pre(join(wtA, 'lib', 'w.dart'), wtA);
  const mf = pre(join(root, 'lib', 'w.dart'), root);
  const push = (t: string): string => { const ls = t.split('\n'); const i = ls.findIndex(l => l.startsWith('Push:')); return i < 0 ? '' : ls.slice(i, ls.indexOf('</kg>')).join('\n'); };
  assert(push(mf.text).includes('kg-wt Bead of the worktree file'), 'R-3 setup: the main checkout shows the bead for lib/w.dart', mf.text);
  assert(push(wf.text) === push(mf.text) && push(wf.text) !== '', 'R-3: the worktree file shows the same beads block as the main checkout', `${wf.text}\n---\n${mf.text}`);
}

console.error('\n📋 Part B: nothing to judge: silent, exit 0 (R-8, E-2)');
{
  const other = makeRepo('kg-wt-other-');
  put(other.root, 'lib/o.dart', 'o\n');
  const o = pre(join(other.root, 'lib', 'o.dart'), other.root);
  assert(o.code === 0 && noPkt(o.text) === '' && !o.text.includes('KG for'), 'E-2: a file in another repository: no line of ours', o.text);
  const gone = pre(join(WT, 'agent-gone', 'lib', 'x.dart'), join(WT, 'agent-gone'));
  assert(gone.code === 0 && !/\n\s+at /.test(gone.err), 'E-2: a folder that does not exist: exit 0, no crash', gone.text + gone.err);
  other.cleanup();
}

console.error('\n📋 Part C: kg prime and a session started inside the worktree (R-5, E-4)');
{
  const p = run(['prime'], { session_id: 'WTP1', source: 'startup', cwd: wtA });
  assert(p.code === 0 && ctx(p.out).includes('Branch feat/wt-a -> packet px'), 'R-5: prime with input cwd in the worktree names the worktree branch and its packet', ctx(p.out).slice(-600));
  const pm = run(['prime'], { session_id: 'WTP2', source: 'startup', cwd: root });
  assert(pm.code === 0 && !ctx(pm.out).includes('Branch main') && ctx(pm.out).includes('no packet: open one'), 'R-7: prime in the main checkout still reports the target branch', ctx(pm.out).slice(-600));
  const inside = pre(join(wtA, 'lib', 'x.dart'), wtA, { projectDir: wtA });
  assert(inside.code === 0 && noPkt(inside.text) === '', 'E-4: a session started inside the worktree: no "No packet" line', inside.text);
  const insideB = pre(join(wtB, 'lib', 'x.dart'), wtB, { projectDir: wtB });
  assert(insideB.code === 0 && noPkt(insideB.text) === nudge('feat/wt-b'), 'E-4: a session started inside the worktree with no packet: its branch', insideB.text);
}

console.error('\n📋 Part D: a submodule and separate-git-dir repositories (R-4, E-5)');
const fxM = makePrProject({ prefix: 'kg-wt-mod-' });
const fxS = makePrProject({ prefix: 'kg-wt-sup-' });
const LAY = join(fxS.repo.tmp, 'lay');
mkdirSync(LAY, { recursive: true });
const flow = (dir: string): void => writeFileSync(join(dir, '.knowledge-graph', 'installed.json'), JSON.stringify({ artifacts: { '.claude/skills/kg-work/SKILL.md': 'abc123abc123' } }));
interface Lay { name: string; main: string; wt: string; mb: string; wb: string }
const layouts: Lay[] = [];
{
  // submodule: superproject on super-main, submodule main on sub-main, a worktree of the submodule on feat/smw
  gitc(fxS.root, 'switch', '-q', '-c', 'super-main');
  gitc(fxS.root, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', fxM.root, 'sub');
  gitc(fxS.root, 'commit', '-q', '-m', 'add sub');
  const sub = join(fxS.root, 'sub');
  gitc(sub, 'switch', '-q', '-c', 'sub-main');
  const wt = join(sub, '.claude', 'worktrees', 'smw');
  gitc(sub, 'worktree', 'add', '-q', '-b', 'feat/smw', wt);
  flow(sub); flow(wt); flow(fxS.root);
  layouts.push({ name: 'submodule', main: sub, wt, mb: 'sub-main', wb: 'feat/smw' });
}
for (const mode of ['none', 'rel'] as const) {
  const main = join(LAY, `sep-${mode}`);
  const gd = join(LAY, `sep-${mode}.git`);
  gitc(LAY, 'clone', '-q', `--separate-git-dir=${gd}`, fxM.root, main);
  gitc(main, 'switch', '-q', '-c', `sep-${mode}-main`);
  const wt = join(main, '.claude', 'worktrees', 'sepw');
  gitc(main, 'worktree', 'add', '-q', '-b', `feat/sepw-${mode}`, wt);
  if (mode === 'rel') gitc(LAY, 'config', '--file', join(gd, 'config'), 'core.worktree', `../sep-${mode}`);
  flow(main); flow(wt);
  layouts.push({ name: `separate-git-dir (core.worktree ${mode})`, main, wt, mb: `sep-${mode}-main`, wb: `feat/sepw-${mode}` });
}
for (const L of layouts) {
  const inWt = pre(join(L.wt, 'lib', 'x.dart'), L.wt, { projectDir: L.main });
  assert(inWt.code === 0 && noPkt(inWt.text) === nudge(L.wb), `E-5: ${L.name}: session in the main checkout, file in the worktree: the worktree's branch`, inWt.text);
  const inMain = pre(join(L.main, 'lib', 'x.dart'), L.main, { projectDir: L.wt });
  assert(inMain.code === 0 && noPkt(inMain.text) === nudge(L.mb), `E-5: ${L.name}: session in the worktree, file in the main checkout: the main's branch`, inMain.text);
  const same = pre(join(L.wt, 'lib', 'x.dart'), L.wt, { projectDir: L.wt });
  assert(same.code === 0 && noPkt(same.text) === nudge(L.wb), `E-5: ${L.name}: session in the worktree, file in the worktree: the worktree's branch (BR-2)`, same.text);
}
{
  // a superproject session editing a file inside its submodule: the submodule is another repository (BR-5)
  const sup = pre(join(fxS.root, 'sub', 'lib', 'x.dart'), fxS.root, { projectDir: fxS.root });
  assert(sup.code === 0 && noPkt(sup.text) === nudge('super-main') && !sup.text.includes('sub-main'),
    'E-5: a superproject session editing a file in its submodule: the same output as before, never the submodule branch', sup.text);
}

console.error('\n📋 Part E: editFolder through symbolic links (R-4, E-8)');
{
  const real = join(fxS.repo.tmp, 'real');
  const link = join(fxS.repo.tmp, 'link');
  mkdirSync(real, { recursive: true });
  symlinkSync(real, link);
  const mkSub = (name: string): { main: string; wt: string } => {
    const sup = join(real, name);
    mkdirSync(sup, { recursive: true });
    writeFileSync(join(sup, 'README.md'), `${name}\n`);
    gitc(sup, 'init', '-q', '-b', 'main');
    commitAll(sup, 'init');
    gitc(sup, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', fxM.root, 'sub');
    const main = join(sup, 'sub');
    const wt = join(main, '.claude', 'worktrees', 'w');
    gitc(main, 'worktree', 'add', '-q', '-b', `b-${name}`, wt);
    return { main, wt };
  };
  const toLink = (p: string): string => join(link, p.slice(real.length + 1));
  const both = (name: string, mainSession: string, wtSession: string, main: string, wt: string): void => {
    const pm = discoverProject(mainSession);
    const toWt = pm ? editFolder(pm, { filePath: join(wt, 'README.md') }).project.workDir : '';
    assert(toWt === wt, `E-8: ${name}: main session, file in the worktree: the worktree folder`, `got ${toWt}`);
    const pw = discoverProject(wtSession);
    const toMain = pw ? editFolder(pw, { filePath: join(main, 'README.md') }).project.workDir : '';
    assert(toMain === main, `E-8: ${name}: worktree session, file in the main checkout: the main folder`, `got ${toMain}`);
  };
  const one = mkSub('l1');
  both('(1) searched through the link', toLink(one.main), toLink(one.wt), one.main, one.wt);
  const two = mkSub('l2');
  const l2common = realpathSync(resolve(two.main, gitc(two.main, 'rev-parse', '--git-common-dir')));
  writeFileSync(join(two.wt, '.git'), `gitdir: ${join(toLink(l2common), 'worktrees', 'w')}\n`);
  both('(2) the worktree .git file goes through the link', two.main, two.wt, two.main, two.wt);
  const sep = join(real, 'l3');
  const sepGd = join(real, 'l3.git');
  gitc(real, 'clone', '-q', `--separate-git-dir=${sepGd}`, fxM.root, sep);
  const sepWt = join(sep, '.claude', 'worktrees', 'w');
  gitc(sep, 'worktree', 'add', '-q', '-b', 'b-l3', sepWt);
  gitc(real, 'config', '--file', join(sepGd, 'config'), 'core.worktree', toLink(sep));
  both('(3) absolute core.worktree through the link', sep, sepWt, sep, sepWt);
}

fxM.cleanup();
fxS.cleanup();

fx.cleanup();
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
