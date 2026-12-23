#!/usr/bin/env npx tsx
/**
 * Epic knowle-8zu3a0g (packet dogfood6e): a gated command run from a session of KG project A into a folder of ANOTHER
 * git repository that is a KG project B is judged by B's own rules, with one head line naming B. Real git, real
 * packets, no mocks. Cases are named after the packet's edge cases (E-n) and requirements (R-n).
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync, cpSync } from 'fs';
import { createHash } from 'crypto';
import { join } from 'path';
import { tmpdir } from 'os';
import { spawnSync } from 'child_process';
import { makeGoodPacketCopy, type GoodPacket } from './fixtures/pr-fixture.js';
import { gitc, commitAll } from './fixtures/pr-git.js';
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

const NOPKT = (b: string): string => `commit: ${b} has no packet | fix: load the kg-work skill (branch, bead, Epic reviewed by the person, kg change new <slug> --bead <ref>) before committing code`;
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
