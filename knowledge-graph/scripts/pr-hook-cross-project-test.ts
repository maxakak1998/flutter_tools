#!/usr/bin/env npx tsx
/**
 * Epic knowle-8zu3a0g (packet dogfood6e): a gated command run from a session of KG project A into a folder of ANOTHER
 * git repository that is a KG project B is judged by B's own rules, with one head line naming B. Real git, real
 * packets, no mocks. Cases are named after the packet's edge cases (E-n) and requirements (R-n).
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync, cpSync } from 'fs';
import { createHash } from 'crypto';
import { join } from 'path';
import { tmpdir } from 'os';
import { spawnSync } from 'child_process';
import { makeGoodPacketCopy, type GoodPacket } from './fixtures/pr-fixture.js';
import { gitc, commitAll, makeRepo } from './fixtures/pr-git.js';
import { hookDecision } from '../src/pr/gate.js';
import { readPacket, writePacket } from '../src/pr/packet-store.js';
import { diffHash } from '../src/pr/diff-hash.js';

const ROOT = new URL('..', import.meta.url).pathname;
let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const NOPKT = (b: string): string => `commit: ${b} has no packet | fix: load the kg-work skill (branch, bead, Epic reviewed, kg change new <slug> --bead <ref>) before committing code`;
const HEAD = (dir: string): string => `kg-pr-gate: judged by the KG project at ${dir}; run each fix there`;
const KG_WORK = JSON.stringify({ artifacts: { '.claude/skills/kg-work/SKILL.md': 'abc123abc123' } });

const cleanups: Array<() => void> = [];
const trash = (p: string): void => { cleanups.push(() => rmSync(p, { recursive: true, force: true })); };

/** A project's decision for a command run in `cwd`, as a session started there would get it. */
const decideFor = (g: GoodPacket) => (command: string, cwd = g.root, sessionId = '') =>
  hookDecision({ command, cwd, sessionId }, { userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {} });

/** A KG project on main whose flow is required; `branch` checked out with `lib/<file>` staged (code, no packet on it). */
async function project(prefix: string, branch: string, file: string): Promise<GoodPacket> {
  const g = await makeGoodPacketCopy({ prefix });
  cleanups.push(() => g.cleanup());
  gitc(g.root, 'checkout', '-q', '-f', 'main');
  gitc(g.root, 'checkout', '-q', '-b', branch);
  writeFileSync(join(g.root, 'lib', file), 'void f() {}\n');
  gitc(g.root, 'add', `lib/${file}`);
  writeFileSync(join(g.kgDir, 'installed.json'), KG_WORK);
  return g;
}

/** Every file under `dir` with a hash of its content: a byte-level picture to compare before and after. */
function snapshot(dir: string): string {
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const n of readdirSync(d).sort()) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else out.push(`${p.slice(dir.length)}:${createHash('sha1').update(readFileSync(p)).digest('hex')}`);
    }
  };
  walk(dir);
  return out.join('\n');
}

const settingsFile = (g: GoodPacket): string => join(g.kgDir, 'settings.json');
const editSettings = (g: GoodPacket, f: (pr: Record<string, unknown>) => void): void => {
  const s = JSON.parse(readFileSync(settingsFile(g), 'utf-8'));
  f(s.pr);
  writeFileSync(settingsFile(g), JSON.stringify(s, null, 2));
};


type Who = 'owner' | 'agent';
const APPROVAL_LINE = "epic needs the owner's approval";
const editShared = (dir: string, f: (s: any) => void): void => {
  const file = join(dir, '.knowledge-graph', 'settings.json');
  const s = JSON.parse(readFileSync(file, 'utf-8'));
  f(s);
  writeFileSync(file, JSON.stringify(s, null, 2));
};
const points = (dir: string, who: Who): void => editShared(dir, s => { s.pr.approvals = { epic: who, output: who, handover: who, release: 'agent' }; });
const stage = (dir: string, file: string): void => { mkdirSync(join(dir, 'lib'), { recursive: true }); writeFileSync(join(dir, 'lib', file), 'void f() {}\n'); gitc(dir, 'add', `lib/${file}`); };
const show = (r: { code: number; lines: string[] }): string => `${r.code}|${r.lines.join(' / ')}`;
const same = (x: { code: number; lines: string[] }, y: { code: number; lines: string[] }): boolean => x.code === y.code && x.lines.join('\n') === y.lines.join('\n');

/** The fixture's packet branch checked out in a linked worktree `wt` with its own copy of the kg project; the main checkout on main. */
async function copies(prefix: string): Promise<{ g: GoodPacket; wt: string; addWorktree(name: string, branch: string): string; at(command: string, cwd?: string): Promise<{ code: number; lines: string[] }> }> {
  const g = await makeGoodPacketCopy({ prefix });
  cleanups.push(() => g.cleanup());
  writeFileSync(join(g.kgDir, 'installed.json'), KG_WORK);
  gitc(g.root, 'checkout', '-q', '-f', 'main');
  const copyKg = (dir: string): void => {
    mkdirSync(join(dir, '.knowledge-graph'), { recursive: true });
    for (const f of ['config.json', 'settings.json']) writeFileSync(join(dir, '.knowledge-graph', f), readFileSync(join(g.kgDir, f)));
  };
  const addWorktree = (name: string, branch: string): string => {
    const dir = join(g.repo.tmp, name);
    if (branch === g.branch) gitc(g.root, 'worktree', 'add', '-q', dir, branch);
    else gitc(g.root, 'worktree', 'add', '-q', '-b', branch, dir, 'main');
    copyKg(dir);
    return dir;
  };
  const wt = addWorktree('wt', g.branch);
  stage(wt, 'z.dart');
  const decide = decideFor(g);
  return { g, wt, addWorktree, at: (command, cwd) => decide(command, cwd ?? g.root) };
}

/** A second packet, a copy of the fixture's, for `branch`. */
function secondPacket(g: GoodPacket, branch: string): string {
  const dir = join(g.kgDir, 'state', 'pr', 'second');
  cpSync(g.dir, dir, { recursive: true });
  const p = readPacket(dir); p.id = 'second'; p.branch = branch; writePacket(dir, p);
  return dir;
}

async function workingCopies(): Promise<void> {
  for (const [main, copy, label] of [['owner', 'agent', 'R-1 / AC-1'], ['agent', 'owner', 'R-1 / AC-2']] as const) {
    const c = await copies('kg-wc1-');
    points(c.g.root, main); points(c.wt, copy);
    const inside = await c.at('git commit -m x', c.wt);
    assert(main === 'agent' ? inside.code === 0 : inside.code === 2 && inside.lines.some(l => l.includes(APPROVAL_LINE)), `${label}: baseline from inside the worktree: main says ${main}`, show(inside));
    const dash = await c.at(`git -C ${c.wt} commit -m x`);
    assert(same(dash, inside), `${label}: main says ${main}, worktree ${copy}: git -C from main answers as inside`, `${show(dash)} want ${show(inside)}`);
    const cd = await c.at(`cd ${c.wt} && git commit -m x`);
    assert(same(cd, inside), `${label}: cd <worktree> && git commit from main answers as inside`, `${show(cd)} want ${show(inside)}`);
    // E-2: a subfolder of the worktree
    const sub = await c.at(`git -C ${join(c.wt, 'lib')} commit -m x`);
    assert(same(sub, inside), 'E-2: a subfolder of the worktree gets the worktree\'s answer', `${show(sub)} want ${show(inside)}`);
    // E-1: the session stands in another linked worktree, whose settings say the opposite of the target's
    const other = c.addWorktree('wt-s', 'feat/session');
    points(other, main);
    const fromOther = await c.at(`git -C ${c.wt} commit -m x`, other);
    assert(same(fromOther, inside), 'E-1: from another linked worktree the answer is the one from inside', `${show(fromOther)} want ${show(inside)}`);
  }

  console.error('\n📋 R-2: the personal settings raise a point and never lower it');
  for (const [shared, local] of [['agent', 'owner'], ['owner', 'agent']] as const) {
    const c = await copies('kg-wc2-');
    points(c.g.root, shared); points(c.wt, shared === 'agent' ? 'owner' : 'agent');
    writeFileSync(join(c.g.kgDir, 'settings.local.json'), JSON.stringify({ pr: { approvals: { epic: local, output: local } } }));
    for (const [r, from] of [[await c.at(`git -C ${c.wt} commit -m x`), 'the main copy'], [await c.at('git commit -m x', c.wt), 'the worktree']] as const) {
      assert(r.code === 2 && r.lines.some(l => l.includes(APPROVAL_LINE)), `R-2 / AC-10: shared ${shared}, personal ${local}: refused from ${from}`, show(r));
    }
  }

  console.error('\n📋 R-3, E-5: a worktree without a kg project of its own is judged by the session\'s');
  {
    const c = await copies('kg-wc3-');
    points(c.g.root, 'owner'); points(c.wt, 'agent');
    writeFileSync(join(c.wt, '.knowledge-graph', 'config.json'), '{ not json');
    let r = await c.at(`git -C ${c.wt} commit -m x`);
    assert(r.code === 2 && r.lines.some(l => l.includes(APPROVAL_LINE)), 'E-5: config.json that cannot be read: the main copy\'s owner stop holds', show(r));
    rmSync(join(c.wt, '.knowledge-graph'), { recursive: true });
    r = await c.at(`git -C ${c.wt} commit -m x`);
    assert(r.code === 2 && r.lines.some(l => l.includes(APPROVAL_LINE)), 'R-3 / AC-3: no kg folder in the worktree: the main copy\'s owner stop holds', show(r));
  }

  console.error('\n📋 R-15, E-26: a worktree with no branch checked out keeps the session\'s project');
  for (const [main, copy] of [['agent', 'owner'], ['owner', 'agent']] as const) {
    const c = await copies('kg-wc16-');
    gitc(c.wt, 'checkout', '-q', '--detach');
    points(c.g.root, main); points(c.wt, copy);
    const r = await c.at(`git -C ${c.wt} commit -m x`);
    assert(r.code === 0 && r.lines.length === 1 && r.lines[0].includes('no branch is checked out in'), `R-15 / E-26: main ${main}, detached worktree ${copy}: passes with the note, as before`, show(r));
  }

  console.error('\n📋 E-3, E-4: a copy without a pr section, and one that does not parse, are not read');
  for (const [edit, label] of [[(s: any) => { delete s.pr; }, 'E-3: no pr section'], [null, 'E-4: not JSON']] as const) {
    const c = await copies('kg-wc4-');
    if (edit) editShared(c.wt, edit); else writeFileSync(join(c.wt, '.knowledge-graph', 'settings.json'), '{ broken');
    points(c.g.root, 'owner');
    const inside = await c.at('git commit -m x', c.wt);
    const viaMain = await c.at(`git -C ${c.wt} commit -m x`);
    assert(inside.code === 2 && inside.lines.some(l => l.includes(APPROVAL_LINE)) && same(viaMain, inside), `${label}: main's settings decide, the same answer as from inside`, `${show(viaMain)} want ${show(inside)}`);
  }

  console.error('\n📋 E-2: the project in a subfolder of the repository');
  {
    const repo = makeRepo('kg-wc5-'); cleanups.push(() => repo.cleanup());
    const proj = join(repo.root, 'proj');
    mkdirSync(join(proj, '.knowledge-graph'), { recursive: true });
    writeFileSync(join(proj, '.knowledge-graph', 'config.json'), JSON.stringify({ project_id: 'sub', project_name: 'sub' }));
    writeFileSync(join(proj, '.knowledge-graph', 'settings.json'), JSON.stringify({ pr: {} }));
    writeFileSync(join(proj, '.knowledge-graph', 'installed.json'), KG_WORK);
    commitAll(repo.root, 'kg project in proj');
    const wt = join(repo.tmp, 'wt');
    gitc(repo.root, 'worktree', 'add', '-q', '-b', 'fix/w', wt, 'main');
    editShared(join(wt, 'proj'), s => { delete s.pr; });
    stage(join(wt, 'proj'), 'w.dart');
    const home = join(repo.tmp, 'home'); mkdirSync(home);
    const at = (command: string, cwd: string) => hookDecision({ command, cwd, sessionId: '' }, { userFile: join(home, 'none.json'), env: {}, handoff: false });
    const inside = await at('git commit -m x', join(wt, 'proj'));
    const viaMain = await at(`git -C ${join(wt, 'proj')} commit -m x`, proj);
    assert(inside.lines.some(l => l.includes('has no packet')) && !inside.lines.some(l => l.includes('change flow missing')) && same(viaMain, inside), 'E-2: the main checkout\'s proj/ settings decide', `${show(viaMain)} want ${show(inside)}`);
  }

  console.error('\n📋 R-6: the parts of one line in two working copies');
  {
    const c = await copies('kg-wc6-');
    gitc(c.g.root, 'remote', 'set-url', 'origin', 'https://github.com/acme/app.git');
    gitc(c.g.root, 'config', 'remote.origin.pushurl', c.g.repo.origin);
    const p = readPacket(c.g.dir);
    p.change.url = 'https://github.com/acme/app/pull/1';
    p.handed_over.ready = { at: '2026-12-09T05:00:00Z', diff_hash: 'sha256:old', packet_hash: 'sha256:x' };
    writePacket(c.g.dir, p);
    gitc(c.wt, 'commit', '-q', '-m', 'z');
    const alone = await c.at(`git -C ${c.wt} push`);
    assert(alone.code === 2 && alone.lines.some(l => l.startsWith('S3 push')), 'E-6 baseline: a push after a ready hand-over is blocked', show(alone));
    const marked = await c.at(`gh pr ready --undo 1 && git -C ${c.wt} push`);
    assert(marked.code === 0, 'E-6 / AC-4: mark-draft in the main copy frees the push from the worktree', show(marked));
    gitc(c.g.root, 'push', '-q', 'origin', c.g.branch);
    const p2 = readPacket(c.g.dir); p2.handed_over.ready = { at: '', diff_hash: '', packet_hash: '' }; writePacket(c.g.dir, p2);
    const later = await c.at(`git -C ${c.wt} push && gh pr ready 1`);
    assert(!later.lines.some(l => l.includes('never pushed')), 'E-6: a push before mark-ready gives no never-pushed line', show(later));
  }
  {
    const c = await copies('kg-wc17-'); // the switch is off in the worktree's copy, which does not count: the mark-draft frees the push and withdraws the record
    const p = readPacket(c.g.dir);
    p.change.url = 'https://github.com/acme/app/pull/1';
    p.handed_over.ready = { at: '2026-12-09T05:00:00Z', diff_hash: 'sha256:old', packet_hash: 'sha256:x' };
    writePacket(c.g.dir, p);
    gitc(c.g.root, 'remote', 'set-url', 'origin', 'https://github.com/acme/app.git');
    gitc(c.g.root, 'config', 'remote.origin.pushurl', c.g.repo.origin);
    editShared(c.wt, s => { s.pr.enabled = false; });
    gitc(c.wt, 'commit', '-q', '-m', 'z');
    const r = await c.at(`gh pr ready --undo 1 && git -C ${c.wt} push`);
    assert(r.code === 0 && readPacket(c.g.dir).handed_over.ready.at === '' && r.lines.filter(l => l.includes('back to draft')).length === 1, 'R-6: a push freed by a mark-draft withdraws the ready record, said once', `${show(r)} ${readPacket(c.g.dir).handed_over.ready.at}`);
  }
  {
    const c = await copies('kg-wc7-'); // E-7: main says owner, the worktree's copy agent
    points(c.g.root, 'owner'); points(c.wt, 'agent');
    const inside = await c.at('git commit -m x', c.wt);
    const r = await c.at(`git commit -m a && git -C ${c.wt} commit -m b`);
    assert(inside.code === 2 && same(r, inside), 'E-7 / AC-4: refused with the lines of the commit in the worktree', `${show(r)} want ${show(inside)}`);
  }
  {
    const c = await copies('kg-wc8-'); // E-8: a skip in two working copies
    const wt2 = c.addWorktree('wt2', 'feat/second');
    stage(wt2, 'y.dart');
    const second = secondPacket(c.g, 'feat/second');
    const before = [readPacket(c.g.dir).gate_bypass.length, readPacket(second).gate_bypass.length];
    const r = await c.at(`KG_PR_GATE_SKIP="rebase" git -C ${c.wt} commit -m a && git -C ${wt2} commit -m b`);
    const after = [readPacket(c.g.dir).gate_bypass.length, readPacket(second).gate_bypass.length];
    assert(r.code === 0 && r.lines.length === 1 && r.lines[0].startsWith('kg-pr-gate: bypassed (rebase)') && after[0] === before[0] + 1 && after[1] === before[1] + 1, 'E-8: one bypass line, a skip record on each packet', `${show(r)} ${before} -> ${after}`);
  }
  {
    const c = await copies('kg-wc9-'); // E-23: each working copy causes a refusal
    points(c.g.root, 'owner'); points(c.wt, 'agent');
    stage(c.g.root, 'm.dart');
    const r = await c.at(`git commit -m a && git -C ${c.wt} commit -m b`);
    assert(r.code === 2 && r.lines.some(l => l.includes('main is the target branch')) && r.lines.some(l => l.includes(APPROVAL_LINE)) && !r.lines.some(l => l.includes('newer build')), 'E-23: the block lines of both working copies, no newer build', show(r));
  }

  console.error('\n📋 R-10: equal lines are said once');
  {
    const c = await copies('kg-wc18-'); // refused: the main checkout lacks the change flow
    const wt2 = c.addWorktree('wt2', 'feat/second');
    stage(wt2, 'y.dart');
    editShared(c.g.root, s => { delete s.pr; });
    const r = await c.at(`git -C ${c.wt} commit -m a && git -C ${wt2} commit -m b`);
    assert(r.code === 2 && r.lines.length === 1 && r.lines[0] === 'change flow missing: run kg init', 'R-10: two refused commits say the change-flow line once', show(r));
  }
  {
    const c = await copies('kg-wc19-'); // refused: two commits in a branch with no packet
    const wt2 = c.addWorktree('wt2', 'feat/second');
    stage(wt2, 'y.dart');
    const r = await c.at(`git -C ${wt2} commit -m a && git -C ${wt2} commit -m b`);
    assert(r.code === 2 && r.lines.filter(l => l === NOPKT('feat/second')).length === 1, 'R-10: the "has no packet" line is said once', show(r));
  }
  {
    const c = await copies('kg-wc20-'); // passing: the same note twice
    gitc(c.wt, 'checkout', '-q', '--detach');
    const r = await c.at(`git -C ${c.wt} commit -m a && git -C ${c.wt} commit -m b`);
    assert(r.code === 0 && r.lines.length === 1 && r.lines[0].includes('no branch is checked out in'), 'R-10: a note of a passing line is said once', show(r));
  }

  console.error('\n📋 E-6, E-18: two worktrees on one line; the target branch decides');
  {
    const c = await copies('kg-wc21-'); // E-6: one copy says owner, main says agent, both branches have a complete packet
    const wt2 = c.addWorktree('wt2', 'feat/second');
    stage(wt2, 'y.dart');
    secondPacket(c.g, 'feat/second');
    points(c.g.root, 'agent'); points(c.wt, 'owner'); points(wt2, 'agent');
    const r = await c.at(`git -C ${c.wt} commit -m a && git -C ${wt2} commit -m b`);
    assert(r.code === 0 && !r.lines.some(l => l.includes(APPROVAL_LINE)), 'E-6: neither commit waits for the owner', show(r));
  }
  {
    const c = await copies('kg-wc22-'); // E-18 refused: the target's branch has no plan, the session's own branch has a complete one
    const target = c.addWorktree('wt2', 'feat/second');
    stage(target, 'y.dart');
    const inside = await c.at('git commit -m x', target);
    assert(inside.code === 2 && inside.lines.includes(NOPKT('feat/second')), 'E-18: refused from inside, naming the target\'s branch', show(inside));
    for (const [command, from, label] of [[`git -C ${target} commit -m x`, c.g.root, 'git -C from main'], [`cd ${target} && git commit -m x`, c.g.root, 'cd from main'], [`git -C ${target} commit -m x`, c.wt, 'from the worktree of the complete plan']] as const) {
      const r = await c.at(command, from);
      assert(same(r, inside), `E-18: ${label}: the same answer`, `${show(r)} want ${show(inside)}`);
    }
  }

  console.error('\n📋 R-13, E-19, E-20: push, ready and merge with no number from the main copy into the worktree');
  {
    const c = await copies('kg-wc10-');
    const up = join(c.g.repo.tmp, 'upstream.git'); gitc(c.g.repo.tmp, 'init', '-q', '--bare', up);
    gitc(c.g.root, 'remote', 'add', 'upstream', up);
    editShared(c.g.root, s => { s.pr.remote = 'upstream'; });
    const inside = await c.at('gh pr ready', c.wt);
    const viaMain = await c.at(`cd ${c.wt} && gh pr ready`);
    assert(inside.lines.some(l => l.includes('git push -u upstream')) && same(viaMain, inside), 'R-13 / E-19: the never-pushed line names the main copy\'s remote', `${show(viaMain)} want ${show(inside)}`);
  }
  {
    const c = await copies('kg-wc11-'); // E-20: the worktree switches the check off
    const p = readPacket(c.g.dir);
    p.handed_over.ready = { at: '2026-12-09T05:00:00Z', diff_hash: 'sha256:old', packet_hash: 'sha256:x' };
    writePacket(c.g.dir, p);
    editShared(c.wt, s => { s.pr.enabled = false; });
    for (const cmd of ['git push', 'gh pr merge']) {
      const inside = await c.at(cmd, c.wt);
      const viaMain = await c.at(`cd ${c.wt} && ${cmd}`);
      assert(same(viaMain, inside), `R-13 / E-20: ${cmd} with the switch off in the worktree answers as inside`, `${show(viaMain)} want ${show(inside)}`);
    }
  }

  console.error('\n📋 R-4, R-14, E-21, E-25: a change named by its number');
  const numbered = async (prefix: string): Promise<Awaited<ReturnType<typeof copies>>> => {
    const c = await copies(prefix);
    gitc(c.g.root, 'remote', 'set-url', 'origin', 'https://github.com/acme/app.git');
    gitc(c.g.root, 'config', 'remote.origin.pushurl', c.g.repo.origin);
    const p = readPacket(c.g.dir); p.change.url = 'https://github.com/acme/app/pull/1'; writePacket(c.g.dir, p);
    return c;
  };
  for (const [main, copy] of [['agent', 'owner'], ['owner', 'agent']] as const) {
    const c = await numbered('kg-wc12-');
    points(c.g.root, main); points(c.wt, copy);
    const r = await c.at('gh pr ready 1');
    assert(r.lines.some(l => l.startsWith('A1')) === (main === 'owner'), `R-4 / AC-11: main ${main}, the branch's worktree ${copy}: the main copy's hand-over setting decides`, show(r));
  }
  {
    const c = await numbered('kg-wc13-'); // E-21
    editShared(c.g.root, s => { s.pr.enabled = false; });
    const r = await c.at('gh pr ready 1');
    assert(r.code === 2 && r.lines.some(l => l.includes('change flow missing')), 'E-21 / R-14: the main copy\'s switch decides', show(r));
  }
  {
    const c = await numbered('kg-wc14-'); // E-25
    const up = join(c.g.repo.tmp, 'upstream.git'); gitc(c.g.repo.tmp, 'init', '-q', '--bare', up);
    gitc(c.g.root, 'remote', 'add', 'upstream', up);
    editShared(c.wt, s => { s.pr.remote = 'upstream'; });
    const r = await c.at('gh pr ready 1');
    assert(r.lines.some(l => l.includes('git push -u origin')), 'E-25 / R-14: the never-pushed line names the main copy\'s remote', show(r));
  }

  console.error('\n📋 R-5: a session in a folder with no kg project');
  {
    const plain = realpathSync(mkdtempSync(join(tmpdir(), 'kg-wc15-'))); trash(plain);
    const r = await hookDecision({ command: 'git commit -m x', cwd: plain, sessionId: '' }, { userFile: join(plain, 'none.json'), env: {} });
    assert(r.code === 0 && r.lines.length === 0, 'R-5 / AC-12: not checked', show(r));
  }
}

/**
 * [knowle-d1pphpc] R-7, R-8, R-9: which repository a mark-draft command and a skip are about. The fixture's change is
 * https://github.com/acme/app/pull/1 with a stale ready record, so a push of its branch is refused (S3) until a mark-draft
 * command of this change withdraws the record.
 */
async function otherRepositories(): Promise<void> {
  const ADDRESS = 'https://github.com/acme/app/pull/1';
  const change = async (prefix: string) => {
    const g = await makeGoodPacketCopy({ prefix });
    cleanups.push(() => g.cleanup());
    const p = readPacket(g.dir);
    p.change.url = ADDRESS;
    writePacket(g.dir, p);
    gitc(g.root, 'remote', 'set-url', 'origin', 'https://github.com/acme/app.git');
    gitc(g.root, 'config', 'remote.origin.pushurl', g.repo.origin);
    const arm = (): void => {
      const q = readPacket(g.dir);
      q.handed_over.ready = { at: '2026-12-09T05:00:00Z', diff_hash: 'sha256:old', packet_hash: 'sha256:x' };
      writePacket(g.dir, q);
    };
    const at = async (command: string) => { arm(); return decideFor(g)(command); };
    return { g, at, push: `git -C ${g.root} push`, armed: (): boolean => !!readPacket(g.dir).handed_over.ready.at, record: () => readPacket(g.dir) };
  };
  /** Another repository that holds a branch of the same name, and a folder git cannot read. */
  const elsewhere = (branch: string) => {
    const other = realpathSync(mkdtempSync(join(tmpdir(), 'kg-md-other-'))); trash(other);
    spawnSync('git', ['init', '-q', '-b', branch, other]);
    writeFileSync(join(other, 'x'), 'x');
    commitAll(other, 'x');
    const nogit = realpathSync(mkdtempSync(join(tmpdir(), 'kg-md-nogit-'))); trash(nogit);
    return { other, nogit };
  };

  const c = await change('kg-md1-');
  const { other, nogit } = elsewhere(c.g.branch);
  const away: Array<[string, string, string]> = [[other, 'another repository', ''], [other, 'the same branch name there', c.g.branch], [nogit, 'a folder without git', ''], ['$DIR', 'a folder kg cannot tell', '']];

  console.error('\n📋 R-7, E-11: a mark-draft command in another repository frees no push and withdraws nothing');
  for (const [dir, label, branch] of away) {
    const r = await c.at(`cd ${dir} && gh pr ready --undo ${branch || 1} && ${c.push}`);
    assert(r.code === 2 && r.lines.some(l => l.startsWith('S3 push')) && c.armed(), `R-7 / E-11: ${label}: the push is judged and the ready record stays`, show(r));
    const alone = await c.at(`cd ${dir} && gh pr ready --undo ${branch || 1}`);
    assert(alone.code === 0 && alone.lines.some(l => l.includes('not gated') && l.includes('runs outside this repository')) && c.armed(), `R-7: ${label}: the "not gated" line appears`, show(alone));
  }
  const glab = await c.at(`cd ${other} && glab mr update 1 --draft && ${c.push}`);
  assert(glab.code === 2 && c.armed(), 'R-7: glab mr update --draft in another repository: the same', show(glab));

  const moved = await c.at(`pushd ${other} >/dev/null && gh pr ready --undo 1 && ${c.push}`);
  assert(moved.code === 2 && moved.lines.some(l => l.startsWith('S3 push')) && c.armed(), 'R-7: after pushd into another repository the push is judged and the ready record stays', show(moved));
  const back = await c.at(`pushd ${other} >/dev/null && popd >/dev/null && gh pr ready --undo 1 && ${c.push}`);
  assert(back.code === 0 && !c.armed(), 'E-22: after popd the command is about this repository again', show(back));

  console.error('\n📋 E-25: forms after which the folder is not this repository for sure');
  mkdirSync(join(c.g.root, 'sub'), { recursive: true });
  mkdirSync(join(other, 'sub'), { recursive: true });
  const undo = 'gh pr ready --undo 1';
  for (const lead of [`pushd ${other} && pushd && popd && ${undo}`, `pushd ${c.g.root} && pushd -n ${other} && popd && ${undo}`, `cd && ${undo}`, `cd $DIR && cd .. && ${undo}`, `cd $DIR/.. && ${undo}`, `cd ${other} && bash -c 'cd sub && ${undo}'`]) {
    const r = await c.at(`${lead} && ${c.push}`);
    assert(r.code === 2 && r.lines.some(l => l.startsWith('S3 push')) && c.armed(), `E-25: ${lead.replace(other, '<other>').replace(c.g.root, '<here>')}: the push is judged and the record stays`, show(r));
  }
  // a push after `bash -c` is never joined to what runs inside it, so these two are told by the ready record of the command alone
  const away6 = await c.at(`cd ${other} && bash -c 'cd sub && ${undo}'`);
  assert(away6.code === 0 && c.armed(), "E-25: the same bash -c line alone: the record stays", show(away6));
  const inner = await c.at(`cd sub && bash -c '${undo}'`);
  assert(inner.code === 0 && !c.armed(), "E-25: cd <a folder of this project> && bash -c stays about this repository", show(inner));

  console.error('\n📋 E-26: an inner line starts with the variables in force');
  for (const [lead, label] of [[`GH_REPO=acme/other bash -c '${undo}'`, 'a prefix'], [`export GH_REPO=acme/other && bash -c '${undo}'`, 'an export']]) {
    const r = await c.at(`${lead} && ${c.push}`);
    assert(r.code === 2 && r.lines.some(l => l.startsWith('S3 push')) && c.armed(), `E-26: ${label} that names another repository: the push is judged and the record stays`, show(r));
    const alone = await c.at(lead);
    assert(alone.code === 0 && c.armed(), `E-26: ${label}, the bash -c line alone: the record stays`, show(alone));
  }
  for (const [lead, label] of [[`cd ${other} && GH_REPO=acme/app bash -c '${undo}'`, 'a prefix'], [`cd ${other} && export GH_REPO=acme/app && bash -c '${undo}'`, 'an export']]) {
    const r = await c.at(lead);
    assert(r.code === 0 && !c.armed(), `E-26: ${label} that names this repository, from another folder: the record is withdrawn`, show(r));
  }

  console.error('\n📋 R-7, E-12: from those folders, a command that names this repository');
  for (const [dir, label] of away) {
    for (const named of [ADDRESS, '1 -R acme/app']) {
      const r = await c.at(`cd ${dir} && gh pr ready --undo ${named} && ${c.push}`);
      assert(r.code === 0 && !c.armed() && r.lines.filter(l => l.includes('back to draft')).length === 1, `R-7 / E-12: ${label}, ${named}: the push is free and the record is withdrawn once`, show(r));
    }
  }
  const env = await c.at(`cd ${other} && GH_REPO=acme/app gh pr ready --undo 1 && ${c.push}`);
  assert(env.code === 0 && !c.armed(), 'R-7: GH_REPO names this repository too', show(env));

  console.error('\n📋 R-7, E-13: the command runs here and names another repository');
  for (const named of ['https://github.com/acme/other/pull/1', '1 -R acme/other']) {
    const r = await c.at(`gh pr ready --undo ${named} && ${c.push}`);
    assert(r.code === 2 && r.lines.some(l => l.startsWith('S3 push')) && c.armed(), `R-7 / E-13: ${named}: the push is judged and the record stays`, show(r));
    const alone = await c.at(`gh pr ready --undo ${named}`);
    // as today: a repository given with -R gets the "not gated" line, a mark-draft of another repository's address says nothing
    const line = named.includes('-R') ? alone.lines.length === 1 && alone.lines[0].includes("is not this repository's origin") : alone.lines.length === 0;
    assert(alone.code === 0 && line && c.armed(), `R-7 / E-13: ${named}: alone, the same answer as today and the record stays`, show(alone));
  }

  console.error('\n📋 R-8, E-15: a skip records only what is about this repository');
  const skip = 'KG_PR_GATE_SKIP="why"';
  const bypassLines = (): number => readFileSync(join(c.g.kgDir, 'activity.log'), 'utf-8').split('\n').filter(l => l.includes('"event":"pr_gate_bypass"')).length;
  const skipped = async (command: string) => {
    const before = c.record().gate_bypass.length;
    const r = await c.at(command);
    const after = c.record();
    return { r, bypass: after.gate_bypass.length - before, ready: after.handed_over.ready.diff_hash !== 'sha256:old' };
  };
  for (const command of [`cd ${other} && ${skip} gh pr ready 1`, `cd ${other} && ${skip} gh pr merge ${c.g.branch}`, `cd ${other} && ${skip} git push origin ${c.g.branch}`, `${skip} gh pr ready 1 -R acme/other`]) {
    const x = await skipped(command);
    const logged = existsSync(join(c.g.kgDir, 'activity.log')) ? bypassLines() : 0;
    assert(x.r.code === 0 && x.bypass === 0 && !x.ready && x.r.lines.some(l => l.startsWith('kg-pr-gate: bypassed (why)')) && logged > 0, `R-8 / E-15: ${command.replace(other, '<other>')}: no record in the packet; the activity line and the printed line stay`, `${show(x.r)} bypass=${x.bypass} ready=${x.ready} logged=${logged}`);
  }
  const pushed = await skipped(`pushd ${other} && ${skip} gh pr ready 1`);
  assert(pushed.r.code === 0 && pushed.bypass === 0 && !pushed.ready, 'R-8: a skip after pushd into another repository writes nothing in the packet', `${show(pushed.r)} bypass=${pushed.bypass} ready=${pushed.ready}`);
  let x = await skipped(`cd ${other} && ${skip} gh pr ready ${ADDRESS}`);
  assert(x.bypass === 1 && x.ready, "R-8 / E-15: the same with this change's address: gate_bypass and the ready record", `${show(x.r)} bypass=${x.bypass} ready=${x.ready}`);
  x = await skipped(`cd ${other} && ${skip} gh pr merge ${ADDRESS}`);
  assert(x.bypass === 1, 'R-8: a skipped merge by this address is recorded', `${show(x.r)} bypass=${x.bypass}`);

  const innerSkip = await skipped(`GH_REPO=acme/other ${skip} bash -c 'gh pr ready 1'`);
  assert(innerSkip.r.code === 0 && innerSkip.bypass === 0 && !innerSkip.ready, 'E-26: a skip of a bash -c line whose GH_REPO names another repository writes nothing in the packet', `${show(innerSkip.r)} bypass=${innerSkip.bypass} ready=${innerSkip.ready}`);

  console.error('\n📋 E-28: the forms kg reads are a closed list');
  {
    const mine = 'acme/app', theirs = 'acme/other';
    const gh = 'gh pr ready --undo 1';
    const foreign = [
      `${gh} -R ${mine} -R ${theirs}`,
      `glab mr update 1 --draft -d "-R${mine}" -R ${theirs}`,
      `gh -R ${mine} pr ready --undo 1 -R ${theirs}`,
      `GH_REPO=${theirs}; export GH_REPO; ${gh}`,
      `export GH_REPO=${mine}; GH_REPO=${theirs}; ${gh}`,
      `declare -x GH_REPO=${theirs}; ${gh}`,
      `cd ${other} && export GH_REPO=${mine} && unset GH_REPO && ${gh}`,
      `builtin cd ${other} && ${gh}`,
      `command -p cd ${other} && ${gh}`,
      `time -p cd ${other} && ${gh}`,
      `case x in x) cd ${other};; esac; ${gh}`,
      `eval "cd ${other}"; ${gh}`,
      `f() { cd ${other}; }; f; ${gh}`,
      `cd ${other} && env cd ${c.g.root} && ${gh}`,
      `cd ${other}; nohup cd ${c.g.root}; ${gh}`,
    ];
    const short = (line: string): string => line.split(other).join('<other>').split(c.g.root).join('<here>');
    for (const line of foreign) {
      const r = await c.at(`${line} && ${c.push}`);
      assert(r.code === 2 && r.lines.some(l => l.startsWith('S3 push')) && c.armed(), `E-28: ${short(line)}: the push is judged and the record stays`, show(r));
      const x = await skipped(`export ${skip}; ${line.replace(' --undo', '').replace(' --draft', ' --ready')}`);
      assert(x.bypass === 0 && !x.ready, `E-28: ${short(line)}, skipped: nothing is written here`, `${show(x.r)} bypass=${x.bypass} ready=${x.ready}`);
    }
    const ours = [
      `${gh} -R ${theirs} -R ${mine}`,
      `glab mr update 1 --draft -d "-R${theirs}" -R ${mine}`,
      `gh -R ${theirs} pr ready --undo 1 -R ${mine}`,
      `export GH_REPO=${theirs}; export GH_REPO=${mine}; ${gh}`,
    ];
    for (const line of ours) {
      const r = await c.at(`${line} && ${c.push}`);
      assert(r.code === 0 && !c.armed(), `E-28: ${short(line)}: the push is free`, show(r));
      const x = await skipped(`export ${skip}; ${line.replace(' --undo', '').replace(' --draft', ' --ready')}`);
      assert(x.bypass === 1, `E-28: ${short(line)}, skipped: the skip is recorded`, `${show(x.r)} bypass=${x.bypass} ready=${x.ready}`);
    }
    console.error('\n📋 E-30: a sourced file does not show what it does');
    for (const line of [`source env.sh && ${gh}`, `. env.sh && ${gh}`]) {
      const r = await c.at(`${line} && ${c.push}`);
      assert(r.code === 0 && !c.armed(), `E-30: ${line}: read as without the first command: free`, show(r));
    }
    console.error('\n📋 E-31: brackets, links, bundles and an empty -R');
    {
      const aside = realpathSync(mkdtempSync(join(tmpdir(), 'kg-md-links-'))); trash(aside);
      mkdirSync(join(other, 'sub'), { recursive: true });
      const out = join(c.g.root, 'link-out'), into = join(aside, 'link-in');
      symlinkSync(join(other, 'sub'), out);
      symlinkSync(join(c.g.root, 'sub'), into);
      for (const line of [
        `cd ${other}; (export GH_REPO=${mine}; true); ${gh}`,
        `cd ${out} && ${gh}`,
        `(cd ${other}; case x in x) true;; esac; ${gh})`,
        `glab mr update 1 --draft -yR ${theirs}`,
        `GH_REPO=${theirs} ${gh} -R ""`,
        `export GH_REPO=${theirs}; for i in 1; do (export GH_REPO=${mine}; true); done; ${gh}`,
        `cd ${other}; case x in x) case y in y) true;; esac; cd ${c.g.root};; esac; ${gh}`,
        `cd ${other}; case x in z) true;; x) case y in y) true;; esac; cd ${c.g.root};; esac; ${gh}`,
      ]) {
        // a line that closes its bracket after the command gets the push before the bracket
        const inside = line.endsWith(')') ? `${line.slice(0, -1)} && ${c.push})` : `${line} && ${c.push}`;
        const r = await c.at(inside);
        assert(r.code === 2 && r.lines.some(l => l.startsWith('S3 push')) && c.armed(), `E-31: ${short(line)}: the push is judged and the record stays`, show(r));
        const x = await skipped(`export ${skip}; ${line.replace(' --undo', '').replace(' --draft', ' --ready')}`);
        assert(x.bypass === 0 && !x.ready, `E-31: ${short(line)}, skipped: nothing is written here`, `${show(x.r)} bypass=${x.bypass} ready=${x.ready}`);
      }
      for (const [line, alone] of [[`(export GH_REPO=${theirs}; gh pr view 1); gh pr merge 1`, 'gh pr merge 1'], [`cd ${into} && git push`, 'git push']]) {
        const r = await c.at(line), a = await c.at(alone);
        assert(r.code === a.code && r.lines.join() === a.lines.join(), `E-31: ${short(line).split(aside).join('<aside>')}: judged as ${alone} alone`, `${show(r)} / ${show(a)}`);
      }
      unlinkSync(out);
    }

    console.error('\n📋 E-33: forms kg cannot tell free nothing and record nothing here');
    for (const lead of [`cd ${other}; time ( cd ${c.g.root} ); `, `cd ${other}; sudo cd ${c.g.root}; `, `cd ${other}; { cd ${c.g.root}; }; `, `cd ${other}; if false; then cd ${c.g.root}; fi; `, `f() { cd ${c.g.root}; }; cd ${other}; `]) {
      const r = await c.at(`${lead}${gh} && ${c.push}`);
      assert(r.code === 2 && r.lines.some(l => l.startsWith('S3 push')) && c.armed(), `E-33: ${short(lead)}: the push is judged and the record stays`, show(r));
      const x = await skipped(`export ${skip}; ${lead}gh pr ready 1`);
      assert(x.bypass === 0 && !x.ready, `E-33: ${short(lead)}, skipped: nothing is written here`, `${show(x.r)} bypass=${x.bypass} ready=${x.ready}`);
      const named = await c.at(`${lead}gh pr ready --undo ${ADDRESS} && ${c.push}`);
      assert(named.code === 0 && !c.armed(), `E-33: ${short(lead)}, by this change's address: free`, show(named));
    }

    console.error('\n📋 E-34: a `..` behind a link means one folder to the shell and another to git');
    {
      mkdirSync(join(c.g.root, 'sub'), { recursive: true });
      const into = join(other, 'into-here');
      symlinkSync(join(c.g.root, 'sub'), into);
      for (const lead of [`cd ${into}/.. && `, `cd ${into}; cd ..; `]) {
        const r = await c.at(`${lead}${gh} && ${c.push}`);
        assert(r.code === 2 && r.lines.some(l => l.startsWith('S3 push')) && c.armed(), `E-34: ${short(lead)}: the push is judged and the record stays`, show(r));
        const x = await skipped(`export ${skip}; ${lead}gh pr ready 1`);
        assert(x.bypass === 0 && !x.ready, `E-34: ${short(lead)}, skipped: nothing is written here`, `${show(x.r)} bypass=${x.bypass} ready=${x.ready}`);
      }
      const plain = await c.at(`cd ${c.g.root}/sub/.. && ${gh} && ${c.push}`);
      assert(plain.code === 0 && !c.armed(), 'E-34: `..` without a link: free', show(plain));
      unlinkSync(into);
    }

    console.error('\n📋 E-32: what kg cannot tell lets no command pass that is judged (R-15)');
    {
      const aside = realpathSync(mkdtempSync(join(tmpdir(), 'kg-md-32-'))); trash(aside);
      mkdirSync(join(aside, 'there'));
      mkdirSync(join(c.g.root, 'sub'), { recursive: true });
      const away = join(c.g.root, 'link-away');
      symlinkSync(join(aside, 'there'), away);
      const leads = [`for i in 1 2 3; do cd ${c.g.root} && ACT && break; done`, `trap 'cd /' EXIT; ACT`, 'for i in 1; do cd sub; done; ACT', 'if true; then cd sub; fi; ACT', 'eval "cd /"; ACT', `cd ${away}/../sub && ACT`];
      for (const lead of leads) {
        const line = lead.replace('ACT', 'git push');
        const r = await c.at(line);
        assert(r.code === 2 && r.lines.some(l => l.startsWith('S3 push')), `E-32: ${short(line).split(aside).join('<aside>')}: refused by S3`, show(r));
      }
      const branch = spawnSync('git', ['-C', c.g.root, 'rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf-8' }).stdout.trim();
      gitc(c.g.root, 'checkout', '-q', '-b', 'fix/no-packet');
      writeFileSync(join(c.g.root, 'loose.dart'), 'void loose() {}\n');
      gitc(c.g.root, 'add', 'loose.dart');
      const installed = join(c.g.kgDir, 'installed.json');
      const before = existsSync(installed) ? readFileSync(installed, 'utf-8') : null;
      writeFileSync(installed, KG_WORK); // the flow is required: a commit without a packet is refused
      for (const line of ['git commit -m x', ...leads.map(lead => lead.replace('ACT', 'git commit -m x'))]) {
        const r = await c.at(line);
        assert(r.code === 2 && r.lines.includes(NOPKT('fix/no-packet')), `E-32: ${short(line).split(aside).join('<aside>')}: a commit without a packet is refused`, show(r));
      }
      if (before === null) rmSync(installed); else writeFileSync(installed, before);
      gitc(c.g.root, 'reset', '-q', 'loose.dart');
      rmSync(join(c.g.root, 'loose.dart'));
      gitc(c.g.root, 'checkout', '-q', branch);
      unlinkSync(away);
    }

    console.error('\n📋 E-35: an inner line keeps the reading of origin/main for what kg cannot tell (R-14, R-15)');
    {
      const aside = realpathSync(mkdtempSync(join(tmpdir(), 'kg-md-35-'))); trash(aside);
      mkdirSync(join(aside, 'there'));
      mkdirSync(join(c.g.root, 'sub'), { recursive: true });
      const away = join(c.g.root, 'link-away');
      symlinkSync(join(aside, 'there'), away);
      const lost = `export GH_REPO=${theirs}; unset GH_REPO; `;
      for (const line of [`${lost}bash -c 'gh pr merge 99'`, `${lost}echo "$(gh pr merge 99)"`]) {
        const r = await c.at(line), plain = await c.at('gh pr merge 99');
        assert(r.code === 2 && r.lines.join() === plain.lines.join(), `E-35: ${line}: refused as gh pr merge 99 alone`, show(r));
      }
      for (const line of [`if false; then cd ${aside}; fi; bash -c 'cd sub && git push'`, `cd ${away}/.. && bash -c 'git push'`]) {
        const r = await c.at(line);
        assert(r.code === 2 && r.lines.some(l => l.startsWith('S3 push')), `E-35: ${short(line).split(aside).join('<aside>')}: refused by S3`, show(r));
      }
      // origin/main reads `$DIR` as the folder of the inner push too: not gated there, and here
      const unread = await c.at(`cd $DIR && bash -c 'git push'`);
      assert(unread.code === 0 && unread.lines.some(l => l.includes('git cannot read a repository')), 'E-35: cd $DIR before bash -c: judged in the folder origin/main reads', show(unread));
      for (const line of [`export GH_REPO=${theirs}; bash -c 'gh pr merge 99'`, `cd ${other} && bash -c 'git push'`]) {
        const r = await c.at(line);
        assert(r.code === 0 && r.lines.some(l => l.includes('not gated')), `E-35: ${short(line)}: not gated, the better reading`, show(r));
      }
      unlinkSync(away);
    }

    console.error('\n📋 E-36: the folders a git -C goes through are moves too (R-8, R-14)');
    {
      mkdirSync(join(c.g.root, 'sub'), { recursive: true });
      mkdirSync(join(other, 'sub'), { recursive: true });
      const out = join(c.g.root, 'out-link');
      symlinkSync(join(other, 'sub'), out);
      for (const line of [`${skip} git -C $DIR/.. push origin ${c.g.branch}`, `cd ${out} && ${skip} git -C .. push origin ${c.g.branch}`]) {
        const x = await skipped(line);
        assert(x.r.lines.some(l => l.startsWith('kg-pr-gate: bypassed (why)')) && x.bypass === 0 && !x.ready, `E-36: ${short(line)}, skipped: nothing is written here`, `${show(x.r)} bypass=${x.bypass} ready=${x.ready}`);
      }
      const x = await skipped(`${skip} git -C ${c.g.root}/sub -C .. push origin ${c.g.branch}`);
      assert(x.bypass === 1, 'E-36: git -C without a link: written as today', `${show(x.r)} bypass=${x.bypass}`);
      unlinkSync(out);
    }

    // a GH_REPO kg cannot tell opens no gate: a mark-ready is still judged
    const ready = await c.at('unset GH_REPO; gh pr ready 99');
    assert(ready.code === 2, 'E-28: after unset GH_REPO a mark-ready is still judged', show(ready));

    console.error('\n📋 E-29: joins inside one bash -c line, and several git -C');
    for (const line of [`bash -c 'cd ${c.g.root}/sub && ${gh} && ${c.push}'`, `cd sub && bash -c 'cd ${c.g.root}/sub && ${gh} && ${c.push}'`]) {
      const r = await c.at(line);
      assert(r.code === 0 && !c.armed(), `E-29: ${short(line)}: free`, show(r));
    }
    const judged = `bash -c '${gh} -R ${theirs} && ${c.push}; ${gh}'`;
    const r = await c.at(judged);
    assert(r.code === 2 && r.lines.some(l => l.startsWith('S3 push')) && c.armed(), `E-29: ${short(judged)}: the push is judged`, show(r));
    for (const line of [`git -C ${other} -C sub push origin ${c.g.branch}`, `git -C ${other} -C . push origin ${c.g.branch}`]) {
      const x = await skipped(`${skip} ${line}`);
      assert(x.bypass === 0 && !x.ready, `E-29: ${short(line)}, skipped: nothing is written here`, `${show(x.r)} bypass=${x.bypass} ready=${x.ready}`);
    }
  }

  console.error('\n📋 R-7, E-14, E-16: a project with no pull-request remote');
  editShared(c.g.root, s => { s.pr.remote = 'none-here'; });
  for (const named of ['1', '1 -R some/other', ADDRESS]) {
    const r = await c.at(`gh pr ready --undo ${named} && git push`);
    assert(r.code === 0 && !c.armed(), `R-7 / E-14: ${named} in the project's folder: about this repository`, show(r));
  }
  const foreign = await c.at(`gh pr ready --undo https://github.com/acme/other/pull/1 && ${c.push}`);
  assert(foreign.code === 2 && c.armed(), "R-7 / E-14: an address of another repository than the packet recorded finds no change: the push is refused and the record stays", show(foreign));
  for (const named of ['1', ADDRESS]) {
    const r = await c.at(`cd ${other} && gh pr ready --undo ${named} && ${c.push}`);
    assert(r.code === 2 && c.armed(), `R-7 / E-16: ${named} from another folder: the push is judged and the record stays`, show(r));
  }

  const strange = await skipped(`${skip} gh pr ready https://github.com/acme/other/pull/1`);
  assert(strange.r.code === 0 && strange.bypass === 0 && !strange.ready && strange.r.lines.some(l => l.startsWith('kg-pr-gate: bypassed (why)')), "E-24: no remote, a skip with another repository's address: no record in the packet", `${show(strange.r)} bypass=${strange.bypass} ready=${strange.ready}`);

  console.error('\n📋 R-9: the folder of another kg project');
  {
    const d = await change('kg-md2-');
    const b = await project('kg-md3-', 'fix/b', 'b.dart');
    for (const named of ['1', ADDRESS]) {
      const r = await d.at(`cd ${b.root} && gh pr ready --undo ${named} && ${d.push}`);
      assert(r.code === 2 && d.armed(), `R-9: ${named} from the folder of another kg project: this project frees no push and withdraws nothing`, show(r));
    }
  }
}

async function main(): Promise<void> {
  const a = await project('kg-xa-', 'fix/a', 'a.dart');
  const decideA = decideFor(a);

  console.error('\n📋 E-1, E-2, E-4: commits into another KG project');
  {
    const b = await project('kg-xb-', 'fix/b', 'b.dart');
    const inB = decideFor(b);
    const own = await inB('git commit -m x');
    assert(own.code === 2 && own.lines[0] === NOPKT('fix/b'), 'baseline: a session in B blocks its own commit', own.lines.join('\n'));
    const viaC = await decideA(`git -C ${b.root} commit -m x`);
    assert(viaC.code === 2 && viaC.lines.join('\n') === [HEAD(b.root), NOPKT('fix/b')].join('\n'), 'E-1 / AC-1: git -C <B> commit is blocked by B with the head line', viaC.code + '|' + viaC.lines.join('\n'));
    const viaCd = await decideA(`cd ${b.root} && git commit -m x`);
    assert(viaCd.code === 2 && viaCd.lines.join('\n') === [HEAD(b.root), NOPKT('fix/b')].join('\n'), 'E-1: cd <B> && git commit gives the same answer', viaCd.code + '|' + viaCd.lines.join('\n'));
    const p = readPacket(b.dir); p.branch = 'fix/b'; writePacket(b.dir, p); // E-2: B's branch gets the filled packet
    const ok = await decideA(`git -C ${b.root} commit -m x`);
    assert(ok.code === 0 && ok.lines.length === 0, 'E-2: with a filled packet on fix/b the same commit passes with no line', ok.code + '|' + ok.lines.join('\n'));

    // E-4: a repository with no KG project, and a folder git cannot read
    const plain = join(b.home, 'plain-repo'); mkdirSync(plain); trash(plain);
    spawnSync('git', ['init', '-q', plain]); writeFileSync(join(plain, 'c.dart'), 'x'); spawnSync('git', ['-C', plain, 'add', 'c.dart']);
    let r = await decideA(`git -C ${plain} commit -m x`);
    assert(r.code === 0 && r.lines.length === 1 && r.lines[0].includes('different repository') && !r.lines.some(l => l.includes('judged by')), 'E-4: a plain repository passes with today\'s note and no head line', r.lines.join('\n'));
    const nogit = realpathSync(mkdtempSync(join(tmpdir(), 'kg-xn-'))); trash(nogit);
    r = await decideA(`git -C ${nogit} commit -m x`);
    assert(r.code === 0 && r.lines.length === 1 && r.lines[0].includes('git cannot read a repository at') && !r.lines.some(l => l.includes('judged by')), 'E-4: a folder git cannot read passes with today\'s note and no head line', r.lines.join('\n'));

    // E-13: a target folder above B's project (repository top, the project in a sub-folder)
    const top = join(b.home, 'top-repo'); mkdirSync(join(top, 'sub', '.knowledge-graph'), { recursive: true }); trash(top);
    writeFileSync(join(top, 'sub', '.knowledge-graph', 'config.json'), JSON.stringify({ project_id: 'sub', project_name: 'sub' }));
    spawnSync('git', ['init', '-q', top]); writeFileSync(join(top, 'c.dart'), 'x'); spawnSync('git', ['-C', top, 'add', 'c.dart']);
    r = await decideA(`git -C ${top} commit -m x`);
    assert(r.code === 0 && r.lines.length === 1 && r.lines[0].includes('different repository') && !r.lines.some(l => l.includes('judged by')), 'E-13: a folder above the project passes with today\'s note', r.lines.join('\n'));
    r = await decideA('gh pr ready 36 -R other/repo');
    assert(r.code === 0 && r.lines.some(l => l.includes('not this repository')) && !r.lines.some(l => l.includes('judged by')), 'E-13: --repo of another repository keeps today\'s note', r.lines.join('\n'));
  }

  console.error('\n📋 E-3: change commands use B\'s remote');
  for (const [cmd, label] of [['gh pr create --title x', 'gh pr create'], ['glab mr create --title x', 'glab mr create']] as const) {
    const b = await project('kg-xb-', 'fix/b', 'b.dart');
    gitc(b.root, 'reset', '-q', '--hard'); gitc(b.root, 'checkout', '-q', '-f', b.branch);
    const up = join(b.repo.tmp, 'upstream.git'); gitc(b.repo.tmp, 'init', '-q', '--bare', up);
    gitc(b.root, 'remote', 'add', 'upstream', up); gitc(b.root, 'push', '-q', 'upstream', 'main');
    editSettings(b, pr => { pr.remote = 'upstream'; });
    const before = await decideA(`cd ${b.root} && ${cmd}`);
    assert(before.code === 2 && before.lines[0] === HEAD(b.root) && before.lines.some(l => l.includes(`git push -u upstream ${b.branch}`)), `E-3: ${label} into B is blocked on B's remote (upstream), head line first`, before.code + '|' + before.lines.join('\n'));
    gitc(b.root, 'push', '-q', '-u', 'upstream', b.branch);
    const after = await decideA(`cd ${b.root} && ${cmd}`);
    assert(after.code === 0 && after.lines.every(l => /^kg-pr-gate: \S+ is marked ready: its ready record is written for diff [0-9a-f]{12}$/.test(l)), `E-3: ${label} passes once the branch is pushed to upstream only (the hook may only add the marked-ready line)`, after.code + '|' + after.lines.join('\n'));
  }

  console.error('\n📋 E-5, E-6: B\'s settings and flow-required mark');
  {
    const b = await project('kg-xb-', 'fix/b', 'b.dart');
    const inB = decideFor(b);
    const saved = readFileSync(settingsFile(b), 'utf-8');
    // E-5: no pr section
    const s = JSON.parse(saved); delete s.pr; writeFileSync(settingsFile(b), JSON.stringify(s));
    writeFileSync(join(b.kgDir, 'installed.json'), JSON.stringify({ artifacts: {} }));
    let r = await decideA(`git -C ${b.root} commit -m x`);
    assert(r.code === 0 && r.lines.length === 0, 'E-5: no pr section and no kg-work entry: no line at all', r.code + '|' + r.lines.join('\n'));
    writeFileSync(join(b.kgDir, 'installed.json'), KG_WORK);
    r = await decideA(`git -C ${b.root} commit -m x`);
    assert(r.code === 2 && r.lines.join('\n') === [HEAD(b.root), 'change flow missing: run kg init'].join('\n'), 'E-5 / R-3: with the kg-work entry and no pr section: change flow missing after the head line', r.code + '|' + r.lines.join('\n'));
    // E-6: a broken value
    writeFileSync(settingsFile(b), '{ broken');
    const own = await inB('git commit -m x');
    r = await decideA(`git -C ${b.root} commit -m x`);
    assert(own.lines.length === 1 && own.lines[0].startsWith('kg-pr-gate: not gated:') && r.code === 0 && r.lines.join('\n') === [HEAD(b.root), own.lines[0]].join('\n'), 'E-6 / R-3: a settings error is B\'s own line after the head line', `own=${own.lines.join('|')} got=${r.lines.join('|')}`);
  }

  console.error('\n📋 E-7: a line that mixes A and B');
  {
    const b = await project('kg-xb-', 'fix/b', 'b.dart');
    gitc(a.root, 'reset', '-q'); // A has nothing staged: a push alone passes in A
    let r = await decideA(`git -C ${b.root} commit -m x && git push`);
    assert(r.code === 2 && r.lines.join('\n') === [HEAD(b.root), NOPKT('fix/b')].join('\n'), 'E-7: B\'s block shows although A\'s push passes', r.code + '|' + r.lines.join('\n'));
    gitc(a.root, 'add', 'lib/a.dart');
    r = await decideA(`git -C ${b.root} commit -m x && git commit -m y`);
    assert(r.code === 2 && r.lines.join('\n') === [NOPKT('fix/a'), HEAD(b.root), NOPKT('fix/b')].join('\n'), 'E-7: both groups\' block lines show, A first', r.code + '|' + r.lines.join('\n'));
  }

  console.error('\n📋 E-8, E-12: the bypass is written in B, nothing in A, no daemon');
  {
    const b = await project('kg-xb-', 'fix/b', 'b.dart');
    const p = readPacket(b.dir); p.branch = 'fix/b'; writePacket(b.dir, p);
    const aBefore = snapshot(a.kgDir);
    const bPackets = readPacket(b.dir).gate_bypass.length;
    const r = await decideA(`KG_PR_GATE_SKIP="rebase" git -C ${b.root} commit -m x`, a.root, 'sess-xp');
    assert(r.code === 0 && r.lines.join('\n') === [HEAD(b.root), 'kg-pr-gate: bypassed (rebase); recorded in the packet and in .knowledge-graph/activity.log'].join('\n'), 'E-8: the bypass answer comes after the head line', r.lines.join('\n'));
    const bp = readPacket(b.dir);
    assert(bp.gate_bypass.length === bPackets + 1 && bp.gate_bypass.at(-1)?.reason === 'rebase', 'E-8 / R-6: the bypass is recorded in B\'s packet');
    const log = existsSync(join(b.kgDir, 'activity.log')) ? readFileSync(join(b.kgDir, 'activity.log'), 'utf-8') : '';
    assert(log.includes('"event":"pr_gate_bypass"') && log.includes('sess-xp'), 'E-8: B\'s activity.log holds the bypass with the session id', log);
    // E-1 on the same B: a blocked line (no packet on another branch) writes nothing either
    gitc(b.root, 'checkout', '-q', '-b', 'fix/b2');
    await decideA(`git -C ${b.root} commit -m x`);
    assert(snapshot(a.kgDir) === aBefore, 'E-8 / E-12: A\'s .knowledge-graph file list and contents are unchanged');
    assert(!existsSync(join(b.kgDir, 'daemon.port')) && !existsSync(join(b.kgDir, 'daemon.pid')), 'E-12: B holds no daemon.port or daemon.pid');
  }

  console.error('\n📋 E-9: B\'s own target branch');
  {
    const b = await project('kg-xb-', 'develop', 'd.dart');
    editSettings(b, pr => { pr.target_branch = 'develop'; });
    let r = await decideA(`git -C ${b.root} commit -m x`);
    assert(r.code === 2 && r.lines.join('\n') === [HEAD(b.root), r.lines[1] ?? ''].join('\n') && /commit: develop is the target branch/.test(r.lines[1] ?? ''), 'E-9: a code commit into B on its target branch is blocked', r.code + '|' + r.lines.join('\n'));
    gitc(b.root, 'reset', '-q');
    mkdirSync(join(b.root, '.knowledge-graph', 'sync', 'chunks'), { recursive: true });
    writeFileSync(join(b.root, '.knowledge-graph', 'sync', 'chunks', 'z.json'), '{}\n');
    gitc(b.root, 'add', '-f', '.knowledge-graph/sync/chunks/z.json');
    r = await decideA(`git -C ${b.root} commit -m x`);
    assert(r.code === 0 && r.lines.length === 0, 'E-9: a commit of KG data only into B on its target branch passes with no line', r.code + '|' + r.lines.join('\n'));
  }

  console.error('\n📋 E-10: B\'s push gate');
  {
    const b = await project('kg-xb-', 'fix/b', 'b.dart');
    commitAll(b.root, 'feat(b): b');
    const p = readPacket(b.dir); p.branch = 'fix/b';
    const handed = diffHash(b.root, 'origin', 'main').hash;
    p.handed_over = { at: '2026-12-09T05:00:00Z', diff_hash: handed, packet_hash: 'sha256:x', draft: false, ready: { at: '2026-12-09T05:00:00Z', diff_hash: handed, packet_hash: 'sha256:x' } };
    writePacket(b.dir, p);
    let r = await decideA(`git -C ${b.root} push`);
    assert(r.code === 0 && r.lines.length === 0, 'E-10: a push with the handed-over diff passes', r.code + '|' + r.lines.join('\n'));
    writeFileSync(join(b.root, 'lib', 'more.dart'), 'void m() {}\n'); commitAll(b.root, 'feat(b): more');
    r = await decideA(`git -C ${b.root} push`);
    assert(r.code === 2 && r.lines[0] === HEAD(b.root) && r.lines.some(l => l.startsWith('S3 push: fix/b was handed over for diff')), 'E-10: a new commit after the hand-over is blocked by B\'s S3 line', r.code + '|' + r.lines.join('\n'));
  }

  console.error('\n📋 E-11, E-14, E-15: nested clone, same-repository sub-project, linked worktree');
  {
    const b = await project('kg-xb-', 'fix/b', 'b.dart');
    // E-11: a clone inside A's checkout with its own KG project
    const nested = join(a.root, 'nested'); trash(nested);
    gitc(a.root, 'clone', '-q', b.repo.origin, nested);
    mkdirSync(join(nested, '.knowledge-graph'), { recursive: true });
    cpSync(join(b.kgDir, 'config.json'), join(nested, '.knowledge-graph', 'config.json'));
    cpSync(settingsFile(b), join(nested, '.knowledge-graph', 'settings.json'));
    writeFileSync(join(nested, '.knowledge-graph', 'installed.json'), KG_WORK);
    gitc(nested, 'checkout', '-q', '-b', 'fix/n'); mkdirSync(join(nested, 'lib'), { recursive: true });
    writeFileSync(join(nested, 'lib', 'n.dart'), 'void n() {}\n'); gitc(nested, 'add', 'lib/n.dart');
    let r = await decideA(`git -C ${nested} commit -m x`);
    assert(r.code === 2 && r.lines.join('\n') === [HEAD(nested), NOPKT('fix/n')].join('\n'), 'E-11: a nested clone with its own KG project is judged by that project', r.code + '|' + r.lines.join('\n'));
    // E-14: a second KG project in a sub-folder of A's own repository stays A's
    const sub = join(a.root, 'subproj'); mkdirSync(join(sub, '.knowledge-graph'), { recursive: true });
    writeFileSync(join(sub, '.knowledge-graph', 'config.json'), JSON.stringify({ project_id: 'sub', project_name: 'sub' }));
    const own = await decideA('git commit -m x');
    r = await decideA(`git -C ${sub} commit -m x`);
    assert(r.code === own.code && r.lines.join('\n') === own.lines.join('\n') && !r.lines.some(l => l.includes('judged by')), 'E-14: a sub-folder project of A\'s repository gets A\'s answer, no head line', r.lines.join('\n'));
    rmSync(sub, { recursive: true, force: true });
    // E-15: a linked worktree of B is B, and the head line names the worktree folder
    const wt = join(b.home, 'wt-bw'); trash(wt);
    gitc(b.root, 'worktree', 'add', '-q', '-b', 'fix/bw', wt, 'main');
    writeFileSync(join(wt, 'lib', 'w.dart'), 'void w() {}\n'); gitc(wt, 'add', 'lib/w.dart');
    r = await decideA(`git -C ${wt} commit -m x`);
    assert(r.code === 2 && r.lines.join('\n') === [HEAD(wt), NOPKT('fix/bw')].join('\n'), 'E-15: a linked worktree of B is judged by B and named by its own folder', r.code + '|' + r.lines.join('\n'));
  }

  console.error('\n📋 flow-faults: the main checkout\'s shared settings judge a command in any working copy, not the session folder\'s');
  await workingCopies();

  await otherRepositories();

  console.error('\n📋 R-8: the docs name the rule');
  {
    const rules = readFileSync(join(ROOT, '.claude', 'rules', 'pr-flow.md'), 'utf-8');
    assert(rules.includes('judged by the KG project at'), 'EV-5: pr-flow.md holds the head line text');
    assert(rules.includes('a repository named only by `--repo` or an address') && rules.includes('a folder above the project'), 'EV-5: pr-flow.md names both out-of-scope cases');
  }
}

main()
  .catch(e => { console.error('❌ crashed:', e); failed++; })
  .finally(() => {
    for (const c of cleanups.reverse()) { try { c(); } catch { /* best effort */ } }
    console.error(`\n${passed} passed, ${failed} failed`);
    process.exit(failed ? 1 : 0);
  });
