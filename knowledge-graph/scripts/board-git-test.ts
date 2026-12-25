#!/usr/bin/env npx tsx
/**
 * kg board git step (Epic knowle-79m9b55, packet kg-board, T-2.2): merge state and the remote come from local git, per
 * project in parallel, inside one 2000 ms budget each, without a write. Real temp repositories; a `git` wrapper named
 * in KG_GIT (the override `resolveGit` reads first) logs argv and GIT_OPTIONAL_LOCKS and sleeps 5 s for the slow projects,
 * then runs the real git by its absolute path.
 * Usage: npx tsx scripts/board-git-test.ts
 */
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, realpathSync, readFileSync, existsSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { randomUUID } from 'crypto';
import { execFileSync } from 'child_process';
import * as reader from '../src/board/reader.js';
import { readBoard, type BoardData, type BoardBead } from '../src/board/reader.js';
import { writeExe } from './fixtures/exe.js';
import { diffHash } from '../src/pr/diff-hash.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const eq = (a: unknown, b: unknown, name: string): void => assert(JSON.stringify(a) === JSON.stringify(b), name, `got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);

const NOW = new Date('2026-12-16T12:00:00.000Z');
const ago = (ms: number): string => new Date(NOW.getTime() - ms).toISOString();
const DAY = 24 * 3_600_000;
const REAL_GIT = execFileSync('which', ['git'], { encoding: 'utf-8' }).trim();
const home = realpathSync(mkdtempSync(join(tmpdir(), 'kg-board-git-')));
const projects: Record<string, { name: string; path: string; id: string }> = {};
mkdirSync(join(home, '.knowledge-graph'), { recursive: true });

const git = (cwd: string, ...args: string[]): string => execFileSync(REAL_GIT, ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf-8' });

/** A KG project folder that is also a real git repository: main with two commits, a merged branch and an unmerged one. */
function project(name: string, remote: string | null): string {
  const path = join(home, 'work', name);
  mkdirSync(join(path, '.knowledge-graph', 'sync', 'chunks'), { recursive: true });
  mkdirSync(join(path, '.knowledge-graph', 'state', 'pr'), { recursive: true });
  git(path, 'init', '-q', '-b', 'main');
  writeFileSync(join(path, 'f.txt'), '1');
  git(path, 'add', 'f.txt'); git(path, 'commit', '-q', '-m', 'one');
  git(path, 'branch', 'feat/merged');
  writeFileSync(join(path, 'f.txt'), '2');
  git(path, 'commit', '-q', '-am', 'two');
  git(path, 'checkout', '-q', '-b', 'feat/unmerged');
  writeFileSync(join(path, 'g.txt'), 'x');
  git(path, 'add', 'g.txt'); git(path, 'commit', '-q', '-m', 'three');
  git(path, 'checkout', '-q', 'main');
  if (remote) git(path, 'remote', 'add', 'origin', remote);
  projects[path] = { name, path, id: randomUUID() };
  writeFileSync(join(home, '.knowledge-graph', 'registry.json'), JSON.stringify({ version: 1, projects }));
  return path;
}
/** A ready hand-over as `kg change export` records it (Epic knowle-g6sa315); `legacy` leaves out `head` and `draft` (an older packet). */
interface Ready { diff: string; head?: string; draft?: boolean; legacy?: boolean }
/** The diff hash the push gate computes for `branch`, made with the real git (not the logging wrapper). */
const hashOf = (p: string, branch: string): string => {
  const saved = process.env.KG_GIT; delete process.env.KG_GIT;
  try { return diffHash(p, 'origin', 'main', { head: branch }).hash; } finally { if (saved !== undefined) process.env.KG_GIT = saved; }
};
const tip = (p: string, branch: string): string => git(p, 'rev-parse', branch).trim();
function bead(p: string, ref: string, o: { url?: string; branch?: string; target?: string; closed?: boolean; ready?: Ready; blocked_by?: string[] } = {}): void {
  const id = randomUUID();
  writeFileSync(join(p, '.knowledge-graph', 'sync', 'chunks', `${id}.json`), JSON.stringify({
    sync_id: id, category: 'issue', issue_ref: ref, issue_status: o.closed ? 'closed' : 'open', issue_priority: 'p2', blocked_by: o.blocked_by ?? [], summary: `T ${ref}`,
    content: `T ${ref}\n\nbody`, tags: [], lifecycle: 'active', created_at: ago(9 * DAY), updated_at: ago(DAY), version: 1,
  }));
  if (o.url === undefined) return;
  const dir = join(p, '.knowledge-graph', 'state', 'pr', `k-${ref}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'packet.json'), JSON.stringify({
    schema: 'kg-pr-packet/1', id: `k-${ref}`, title: `P ${ref}`, branch: o.branch ?? 'feat/merged', target: o.target ?? 'main', bead: { ref, version: 1, content_sha256: 'x' },
    change: { url: o.url, opened_at: ago(2 * DAY) }, updated_at: ago(DAY),
    handed_over: o.ready
      ? { ...(o.ready.legacy ? {} : { head: o.ready.head ?? '', draft: o.ready.draft ?? false }), at: ago(DAY), diff_hash: o.ready.diff, packet_hash: '', ready: { at: ago(DAY), diff_hash: o.ready.diff, packet_hash: '' } }
      : { at: '', diff_hash: '', packet_hash: '', draft: false, ready: { at: '', diff_hash: '', packet_hash: '' } },
  }));
  writeFileSync(join(dir, 'OUTPUT.md'), '# Output\n');
}
const find = (d: BoardData, folder: string, ref: string): BoardBead => {
  const b = d.beads.find(x => x.folder === folder && x.ref === ref);
  if (!b) throw new Error(`bead ${ref} missing`);
  return b;
};
const ALLOWED = /\|-c gc\.auto=0 (config --get |cat-file --batch-check$|rev-list |merge-base --is-ancestor |merge-base [0-9a-f]{40} |rev-parse --verify (-q )?|-c core\.quotepath=off diff --no-color --no-ext-diff --no-textconv --no-renames --diff-algorithm=myers --unified=0 --full-index )/;
const OWN = 'https://github.com/acme/kg/pull/7';
const OTHER = 'https://github.com/other/app/pull/3';

async function main(): Promise<void> {
  const log = join(home, 'git-calls.log');
  const stdinLog = join(home, 'git-stdin.log');
  const wrapper = join(home, 'slow-git.sh');
  // writeExe runs the new file once before anything is timed: macOS scans each new executable on its first exec (seconds), which would eat the 2 s budget
  writeExe(wrapper, `#!/bin/bash\necho "$GIT_OPTIONAL_LOCKS|$PWD|$*" >> "${log}"\ncase ":$KB_SLOW:" in *":$PWD:"*) sleep 5;; esac\ncase " $* " in *" cat-file "*) tee -a "${stdinLog}" | "${REAL_GIT}" "$@"; exit \${PIPESTATUS[1]};; esac\nexec "${REAL_GIT}" "$@"\n`);
  writeFileSync(log, ''); // drop the warm-up call

  const main1 = project('main-proj', 'git@github.com:Acme/KG.git');
  bead(main1, 'm-merged', { url: OWN, branch: 'feat/merged' });
  bead(main1, 'm-unmerged', { url: OWN, branch: 'feat/unmerged' });
  bead(main1, 'm-ready-fresh', { url: OWN, branch: 'feat/unmerged', ready: { diff: hashOf(main1, 'feat/unmerged'), head: tip(main1, 'feat/unmerged') } });
  bead(main1, 'm-unknown-branch', { url: OWN, branch: 'feat/nope' });
  bead(main1, 'm-other-repo', { url: OTHER, branch: 'feat/merged' });
  bead(main1, 'm-closed', { url: OWN, branch: 'feat/merged', closed: true });
  bead(main1, 'm-plain');
  const norem = project('no-remote', null);
  bead(norem, 'n-merged', { url: OWN, branch: 'feat/merged' });
  const fast = project('fast-proj', 'git@github.com:Acme/KG.git');
  bead(fast, 'f-merged', { url: OWN, branch: 'feat/merged' });
  const slow1 = project('slow-one', 'git@github.com:Acme/KG.git');
  bead(slow1, 's1-merged', { url: OWN, branch: 'feat/merged', ready: { diff: 'sha256:x', head: tip(slow1, 'feat/merged') } }); bead(slow1, 's1-other', { url: OTHER, branch: 'feat/merged' }); bead(slow1, 's1-plain');
  const slow2 = project('slow-two', 'git@github.com:Acme/KG.git');
  bead(slow2, 's2-merged', { url: OWN, branch: 'feat/merged' }); bead(slow2, 's2-other', { url: OTHER, branch: 'feat/merged' });

  process.env.KG_GIT = wrapper;
  const useProjects = (paths: string[]): void => {
    writeFileSync(join(home, '.knowledge-graph', 'registry.json'), JSON.stringify({ version: 1, projects: Object.fromEntries(paths.map(p => [p, projects[p]])) }));
  };

  // Part 1, correctness: what merged, not merged and unknown mean. The answer must not depend on how fast this machine starts a process
  // (a process start can take seconds when an endpoint-security agent scans it), so the budget is large and no project is slow.
  console.error('E-9 merged state');
  process.env.KB_SLOW = '';
  useProjects([main1, norem]);
  const d = await readBoard({ home, now: NOW, gitTimeoutMs: 120_000 });
  eq(['m-merged', 'm-unmerged', 'm-unknown-branch', 'm-other-repo', 'm-closed', 'm-plain', 'm-ready-fresh'].map(r => find(d, main1, r).stage),
    ['merged', 'planned', 'planned', 'planned', 'closed', 'open', 'change_open'], 'R-5 merged; no ready hand-over: Planned (not Change open); closed; plain; a ready hand-over at the branch tip: Change open');
  eq(find(d, norem, 'n-merged').stage, 'merged', 'no remote: the address counts as own, merge checked');
  assert(d.faults.length === 0, 'an unknown branch is not a fault', d.faults.join('|'));
  eq(d.waiting.filter(r => r.folder === main1 && r.kind === 'merge').map(r => r.label), ['Merge in other/app'], 'Merge-in row for the other repository only');

  // Part 2, the budget: two projects whose git sleeps 5 s run at once under the real 2000 ms budget, next to one fast project.
  console.error('E-10 slow git');
  process.env.KB_SLOW = `${slow1}:${slow2}`;
  useProjects([fast, slow1, slow2]);
  const t0 = Date.now();
  const t = await readBoard({ home, now: NOW });
  const took = Date.now() - t0;
  assert(took < 4000, 'two slow projects: the answer comes in under 4000 ms (they run in parallel)', `took ${took} ms`);
  for (const [folder, name] of [[slow1, 'slow-one'], [slow2, 'slow-two']] as const) {
    assert(t.projects.find(p => p.folder === folder)?.git_timed_out === true, `${name} has git_timed_out`);
    assert(t.faults.includes(`${name}: git timed out after 2 s; merge state and "Merge in" rows unknown`), `${name} has its fault line`, t.faults.join('|'));
    assert(!t.beads.some(b => b.folder === folder && b.stage === 'merged'), `${name}: no Merged`);
    assert(!t.waiting.some(r => r.folder === folder && r.kind === 'merge'), `${name}: no Merge-in rows`);
  }
  eq([find(t, slow1, 's1-plain').stage, find(t, slow1, 's1-merged').stage, find(t, slow1, 's1-merged').merge_unknown], ['open', 'change_open', true], 'other beads of a slow project are complete, the change says merge state unknown');
  eq([find(t, fast, 'f-merged').stage, t.projects.find(p => p.folder === fast)?.git_timed_out], ['merged', false], 'a fast project keeps its merge state');

  // Part 3, the pool: many projects must not start their git all at once (a process start costs more when many start together, and on a
  // machine whose security agent handles one exec at a time the late projects ran out of budget). The test asserts the state, not a time:
  // a fake git records when it starts and ends, and the most that ever ran together stays within the cap. The budget is large so no fake is killed.
  console.error('E-24 parallel git calls');
  const cap = (reader as { BOARD_GIT_PARALLEL?: number }).BOARD_GIT_PARALLEL;
  assert(typeof cap === 'number' && cap >= 2, 'the reader exports its cap of parallel git calls (BOARD_GIT_PARALLEL, at least 2)', String(cap));
  const trace = join(home, 'trace.log');
  const slowFake = join(home, 'delay-git.sh');
  writeExe(slowFake, `#!/bin/bash\necho "S $$" >> "${trace}"\nsleep 0.3\necho "E $$" >> "${trace}"\nexec "${REAL_GIT}" "$@"\n`);
  writeFileSync(trace, '');
  process.env.KG_GIT = slowFake;
  process.env.KB_SLOW = '';
  const many: string[] = [];
  for (let i = 0; i < 12; i++) many.push(project(`many-${i}`, null));
  for (const m of many.slice(0, 2)) for (let k = 0; k < 3; k++) bead(m, `x-${k}`, { url: OWN, branch: 'feat/merged' }); // a project with several merge checks
  useProjects(many);
  const tp = await readBoard({ home, now: NOW, gitTimeoutMs: 120_000 });
  let running = 0; let peak = 0; let calls = 0;
  for (const l of readFileSync(trace, 'utf-8').split('\n').filter(Boolean)) { if (l[0] === 'S') { running++; calls++; peak = Math.max(peak, running); } else running--; }
  eq(calls, 12 + 2 + 2 + 2, 'board-days R-2: every project asked git: 12 remote lookups, then one batched lookup, one rev-list and one merge-time call for each of the 2 projects with merged changes');
  assert(typeof cap === 'number' && peak <= cap, `at most ${cap} git calls ran at once`, `peak ${peak}`);
  assert(peak >= 2, 'but the projects still run in parallel', `peak ${peak}`);
  assert(tp.faults.length === 0 && tp.beads.filter(b => b.stage === 'merged').length === 6, 'every project finished: no fault, the 6 own-repository changes are merged', `${tp.faults.join('|')} merged ${tp.beads.filter(b => b.stage === 'merged').length}`);

  console.error('E-11 git calls');
  const lines = existsSync(log) ? readFileSync(log, 'utf-8').split('\n').filter(Boolean) : [];
  assert(lines.length > 0, 'the wrapper logged calls');
  assert(lines.some(l => /\|-c gc\.auto=0 config --get remote\.origin\.url$/.test(l)), 'a `config --get remote.origin.url` call');
  const batchedNames = existsSync(stdinLog) ? readFileSync(stdinLog, 'utf-8').split('\n').filter(Boolean) : [];
  assert(['feat/merged^{commit}', 'refs/remotes/origin/main^{commit}', 'refs/heads/main^{commit}'].every(n => batchedNames.includes(n)), 'BR-5: the batched names hold the change commit, the remote-tracking target and the local one', batchedNames.slice(0, 8).join('|'));
  assert(lines.every(l => l.startsWith('0|')), 'every call has GIT_OPTIONAL_LOCKS=0');
  assert(lines.every(l => ALLOWED.test(l)), 'R-6: every call starts with -c gc.auto=0 and is one of the read-only commands (config --get, cat-file --batch-check, rev-list, the shared diff measure)', lines.find(l => !ALLOWED.test(l)));
  assert(!lines.some(l => /\b(fetch|status|ls-files)\b/.test(l)), 'no fetch, status or ls-files');
  const mainCalls = lines.filter(l => l.startsWith(`0|${main1}|`));
  eq([mainCalls.filter(l => l.includes(' cat-file ')).length, mainCalls.filter(l => l.includes(' rev-list ')).length, mainCalls.some(l => l.includes('merge-base --is-ancestor'))], [1, 2, false], 'board-days R-2: main-proj: one batched lookup, one rev-list for its open own-repository changes and one for their merge times, no merge-base call of its own');

  // Epic knowle-vib4568 BR-5: the commit is the hand-over head (else the branch); asked against refs/remotes/<pr.remote>/<target>, then refs/heads/<target>.
  console.error('R-6 merged against the remote-tracking target');
  {
    process.env.KG_GIT = wrapper;
    process.env.KB_SLOW = '';
    const runOne = async (paths: string[]): Promise<{ data: BoardData; calls: string[]; names: string[] }> => {
      useProjects(paths); writeFileSync(log, ''); writeFileSync(stdinLog, '');
      const data = await readBoard({ home, now: NOW, gitTimeoutMs: 120_000 });
      return { data, calls: readFileSync(log, 'utf-8').split('\n').filter(Boolean), names: readFileSync(stdinLog, 'utf-8').split('\n').filter(Boolean) };
    };
    const setRef = (p: string, ref: string, sha: string): void => { git(p, 'update-ref', ref, sha); };
    // local main is behind: the branch work is in refs/remotes/origin/main only
    const rt = project('rt-behind', 'git@github.com:Acme/KG.git');
    setRef(rt, 'refs/remotes/origin/main', tip(rt, 'feat/unmerged'));
    bead(rt, 'rt-head', { url: OWN, branch: 'feat/nope', ready: { diff: 'sha256:x', head: tip(rt, 'feat/unmerged') } });
    bead(rt, 'rt-branch', { url: OWN, branch: 'feat/unmerged' });
    bead(rt, 'rt-neither', { url: OWN, branch: 'feat/nope2', ready: { diff: 'sha256:x', head: 'a'.repeat(40) } });
    const a = await runOne([rt]);
    eq([find(a.data, rt, 'rt-head').stage, find(a.data, rt, 'rt-branch').stage], ['merged', 'merged'], 'R-6: a hand-over head (and, with none, the branch) in refs/remotes/origin/main shows merged while local main is behind');
    assert(find(a.data, rt, 'rt-neither').stage !== 'merged', 'R-6 E-4: a head that is in neither ref (and not in the repository) is not merged');
    assert(a.names.includes(`${tip(rt, 'feat/unmerged')}^{commit}`) && a.names.includes('refs/remotes/origin/main^{commit}'), 'R-6: the batched names hold the hand-over head and the configured remote copy');
    // no remote: the local target decides, the head wins over the branch
    const nr = project('rt-noremote', null);
    bead(nr, 'nr-head', { url: OWN, branch: 'feat/unmerged', ready: { diff: 'sha256:x', head: tip(nr, 'feat/merged') } });
    bead(nr, 'nr-none', { url: OWN, branch: 'feat/unmerged' });
    const b = await runOne([nr]);
    eq([find(b.data, nr, 'nr-head').stage, find(b.data, nr, 'nr-none').stage === 'merged'], ['merged', false], 'R-6 E-3: with no remote the local target decides; the hand-over head is used before the branch; a head in neither stays open');
    // pr.remote = upstream: only refs/remotes/upstream/main counts
    const up = project('rt-upstream', 'git@github.com:Acme/KG.git');
    writeFileSync(join(up, '.knowledge-graph', 'settings.json'), JSON.stringify({ pr: { remote: 'upstream' } }));
    git(up, 'remote', 'add', 'upstream', 'git@github.com:Acme/KG.git');
    setRef(up, 'refs/remotes/upstream/main', tip(up, 'feat/unmerged'));
    bead(up, 'up-merged', { url: OWN, branch: 'feat/nope', ready: { diff: 'sha256:x', head: tip(up, 'feat/unmerged') } });
    const c = await runOne([up]);
    eq(find(c.data, up, 'up-merged').stage, 'merged', 'R-6: with pr.remote set to upstream, a head in refs/remotes/upstream/main and not in local main shows merged');
    assert(c.names.includes('refs/remotes/upstream/main^{commit}') && !c.names.some(n => /refs\/remotes\/origin/.test(n)), 'R-6: the configured remote is the one asked');
    assert(!c.calls.some(l => /\b(fetch|status|ls-files)\b/.test(l)) && c.calls.every(l => ALLOWED.test(l)), 'R-6: no fetch; only the listed read-only commands');
  }

  // Epic knowle-g6sa315 D9: a ready hand-over is Change open only while the branch still carries the handed-over difference.
  console.error('R-5 R-6 freshness of a ready hand-over');
  {
    process.env.KG_GIT = wrapper; // E-24 left its own fake in place
    process.env.KB_SLOW = '';
    const OWN2 = OWN;
    const branchOff = (p: string, name: string, file: string): void => {
      git(p, 'checkout', '-q', '-b', name, 'main'); writeFileSync(join(p, file), name); git(p, 'add', file); git(p, 'commit', '-q', '-m', name); git(p, 'checkout', '-q', 'main');
    };
    const onBranch = (p: string, name: string, fn: () => void): void => { git(p, 'checkout', '-q', name); fn(); git(p, 'checkout', '-q', 'main'); };
    const commit = (p: string, file: string, msg: string): void => { writeFileSync(join(p, file), msg); git(p, 'add', file); git(p, 'commit', '-q', '-m', msg); };
    const R = (p: string, b: string, o: Partial<Ready> = {}): Ready => ({ diff: hashOf(p, b), head: tip(p, b), ...o });
    const freshCalls: string[] = [];
    let lastCalls: string[] = [];
    const run = async (paths: string[], extra: { gitTimeoutMs?: number } = {}): Promise<BoardData> => {
      useProjects(paths); writeFileSync(log, ''); writeFileSync(stdinLog, '');
      const data = await readBoard({ home, now: NOW, gitTimeoutMs: 120_000, ...extra });
      lastCalls = readFileSync(log, 'utf-8').split('\n').filter(Boolean); freshCalls.push(...lastCalls);
      return data;
    };

    // fresh tip: the fast path, one rev-parse and no diff
    const fr = project('fresh-tip', 'git@github.com:Acme/KG.git');
    bead(fr, 'fr', { url: OWN2, branch: 'feat/unmerged', ready: R(fr, 'feat/unmerged') });
    const dfr = await run([fr]);
    eq(find(dfr, fr, 'fr').stage, 'change_open', 'R-5: the branch tip equals the recorded head: Change open');
    const frLines = lastCalls;
    eq([frLines.some(l => / rev-parse /.test(l)), frLines.some(l => / diff /.test(l)), readFileSync(stdinLog, 'utf-8').includes('refs/heads/feat/unmerged^{commit}')], [false, false, true], 'R-5: the branch tip comes from the batched lookup: no call of its own and no diff call');

    // rebased onto a newer target with the same difference
    const rb = project('rebased', 'git@github.com:Acme/KG.git');
    branchOff(rb, 'feat/reb', 'r.txt');
    const rbReady = R(rb, 'feat/reb');
    commit(rb, 'h.txt', 'main moved');
    onBranch(rb, 'feat/reb', () => git(rb, 'rebase', '-q', 'main'));
    assert(tip(rb, 'feat/reb') !== rbReady.head, 'the rebase changed the branch tip');
    bead(rb, 'rb', { url: OWN2, branch: 'feat/reb', ready: rbReady });
    const drb = await run([rb]);
    eq(find(drb, rb, 'rb').stage, 'change_open', 'R-5: a branch rebased onto a newer target with the same difference: Change open');
    assert(lastCalls.some(l => / diff /.test(l)), 'R-5: the full diff hash decided (a diff call)');

    // a commit after the hand-over; ready then draft (same difference / more difference); older format
    const st = project('stale', 'git@github.com:Acme/KG.git');
    branchOff(st, 'feat/late', 'l.txt');
    const late = R(st, 'feat/late');
    onBranch(st, 'feat/late', () => commit(st, 'l2.txt', 'late commit'));
    bead(st, 'late', { url: OWN2, branch: 'feat/late', ready: late });
    branchOff(st, 'feat/dsame', 'd.txt');
    const dsame = R(st, 'feat/dsame');
    onBranch(st, 'feat/dsame', () => git(st, 'commit', '-q', '--allow-empty', '-m', 'empty'));
    bead(st, 'dsame', { url: OWN2, branch: 'feat/dsame', ready: { diff: dsame.diff, head: tip(st, 'feat/dsame'), draft: true } });
    branchOff(st, 'feat/dmore', 'm.txt');
    const dmore = R(st, 'feat/dmore');
    onBranch(st, 'feat/dmore', () => commit(st, 'm2.txt', 'more'));
    bead(st, 'dmore', { url: OWN2, branch: 'feat/dmore', ready: { diff: dmore.diff, head: tip(st, 'feat/dmore'), draft: true } });
    branchOff(st, 'feat/old', 'o.txt');
    bead(st, 'old-same', { url: OWN2, branch: 'feat/old', ready: { diff: hashOf(st, 'feat/old'), legacy: true } });
    branchOff(st, 'feat/old2', 'o2.txt');
    bead(st, 'old-diff', { url: OWN2, branch: 'feat/old2', ready: { diff: hashOf(st, 'feat/old'), legacy: true } });
    // an umbrella whose only part past To do has a stale ready hand-over, and no sign of work
    bead(st, 'um-stale', { blocked_by: ['late'] });
    // and one whose part is found merged (feat/merged is an ancestor of main)
    bead(st, 'merged-part', { url: OWN2, branch: 'feat/merged' });
    bead(st, 'um-merged', { blocked_by: ['merged-part'] });
    const dst = await run([st]);
    eq(['late', 'dsame', 'dmore', 'old-same', 'old-diff'].map(r => find(dst, st, r).stage), ['planned', 'change_open', 'planned', 'change_open', 'planned'],
      'R-5 E-3: a commit after the hand-over: Planned; ready then a draft of the same difference: Change open; of another difference: Planned; no head or draft recorded: the full hash decides');
    eq(find(dst, st, 'um-stale').stage, 'planned', 'R-5: an umbrella whose only part past To do is stale (Planned): Planned');
    eq([find(dst, st, 'merged-part').stage, find(dst, st, 'um-merged').stage], ['merged', 'building'], 'R-5: an umbrella whose part is found merged: Building (the merge check runs before the stages are set)');

    // stacked branch whose lower change was merged with a merge commit, tip unchanged
    const sk = project('stacked', 'git@github.com:Acme/KG.git');
    branchOff(sk, 'feat/a', 'a.txt');
    git(sk, 'checkout', '-q', '-b', 'feat/b', 'feat/a'); commit(sk, 'b.txt', 'b'); git(sk, 'checkout', '-q', 'main');
    const stacked = R(sk, 'feat/b');
    git(sk, 'merge', '-q', '--no-ff', '-m', 'merge a', 'feat/a');
    assert(hashOf(sk, 'feat/b') !== stacked.diff, 'after the merge commit the diff of the stacked branch differs (the gate refuses its push)');
    bead(sk, 'stacked', { url: OWN2, branch: 'feat/b', ready: stacked });
    const dsk = await run([sk]);
    eq(find(dsk, sk, 'stacked').stage, 'change_open', 'E-6: a stacked branch, tip unchanged after its lower change was merged with a merge commit: Change open');

    // another repository and a missing branch need no git for the freshness
    const oth = project('other-repo', 'git@github.com:Acme/KG.git');
    bead(oth, 'other', { url: OTHER, branch: 'feat/unmerged', ready: { diff: 'sha256:stale', head: 'deadbeef' } });
    bead(oth, 'nobranch', { url: OWN2, branch: 'feat/nope', ready: { diff: 'sha256:stale', head: 'deadbeef' } });
    const doth = await run([oth]);
    eq(['other', 'nobranch'].map(r => find(doth, oth, r).stage), ['change_open', 'change_open'], 'R-6: a change in another repository and a missing branch stay Change open');

    // a merged change next to an unchecked one; the budget runs out in the freshness checks (a diff takes 10 s)
    const to = project('fresh-timeout', 'git@github.com:Acme/KG.git');
    branchOff(to, 'feat/slow', 's.txt');
    const slowReady = R(to, 'feat/slow');
    onBranch(to, 'feat/slow', () => commit(to, 's2.txt', 'after hand-over'));
    bead(to, 'tm-merged', { url: OWN2, branch: 'feat/merged', ready: { diff: 'sha256:x', head: tip(to, 'feat/merged') } });
    bead(to, 'tm-slow', { url: OWN2, branch: 'feat/slow', ready: slowReady });
    const slowDiff = join(home, 'slow-diff-git.sh');
    writeExe(slowDiff, `#!/bin/bash\necho "$GIT_OPTIONAL_LOCKS|$PWD|$*" >> "${log}"\ncase " $* " in *" diff "*) sleep 10;; esac\nexec "${REAL_GIT}" "$@"\n`);
    process.env.KG_GIT = slowDiff;
    const t1 = Date.now();
    const dto = await run([to], { gitTimeoutMs: 3000 });
    const tookTo = Date.now() - t1;
    process.env.KG_GIT = wrapper;
    eq([find(dto, to, 'tm-merged').stage, find(dto, to, 'tm-slow').stage], ['merged', 'change_open'], 'R-6: the budget ran out in the freshness checks: a merged change stays Merged, an unchecked ready hand-over stays Change open');
    eq([find(dto, to, 'tm-slow').merge_unknown, dto.projects.find(p => p.folder === to)?.git_timed_out], [false, false], 'R-6: merge state is known: merge_unknown and git_timed_out stay false');
    eq(dto.faults, ['fresh-timeout: git timed out after 3 s; Change open not checked'], 'R-6: one fault line: Change open not checked');
    assert(tookTo < 8000, 'the slow diff was cut at the budget', `took ${tookTo} ms`);

    // the budget runs out in the merge checks: as before, merge state unknown, Change open kept
    const tm = project('merge-timeout', 'git@github.com:Acme/KG.git');
    bead(tm, 'mt', { url: OWN2, branch: 'feat/merged', ready: { diff: 'sha256:x', head: tip(tm, 'feat/merged') } });
    process.env.KB_SLOW = tm;
    const dtm = await run([tm], { gitTimeoutMs: 1500 });
    process.env.KB_SLOW = '';
    eq([find(dtm, tm, 'mt').stage, find(dtm, tm, 'mt').merge_unknown, dtm.faults], ['change_open', true, ['merge-timeout: git timed out after 1.5 s; merge state and "Merge in" rows unknown']], 'R-6: the budget ran out in the merge checks: Change open, merge_unknown, the old fault line');
    const bad = freshCalls.filter(l => !l.startsWith('0|') || !ALLOWED.test(l));
    assert(freshCalls.length > 0 && bad.length === 0, 'R-7: every git call of these cases is read-only, has GIT_OPTIONAL_LOCKS=0 and -c gc.auto=0, and is one of the listed commands', bad[0]);
    assert(!freshCalls.some(l => /\b(fetch|status|ls-files)\b/.test(l)), 'R-7: no fetch, status or ls-files');
  }

  // Epic knowle-fgunzd8 (item 49): the git calls of a project do not grow with its open changes. A second wrapper also copies the
  // standard input of `cat-file` (the names of the batched lookup) to its own file.
  console.error('R-1 R-2 R-3 E-1 E-2 batched git step');
  {
    const log2 = join(home, 'git-calls-batch.log');
    const stdin2 = join(home, 'git-stdin-batch.log');
    const wrapper2 = join(home, 'batch-git.sh');
    writeExe(wrapper2, `#!/bin/bash\necho "$GIT_OPTIONAL_LOCKS|$PWD|$*" >> "${log2}"\ncase " $* " in *" cat-file "*) tee -a "${stdin2}" | "${REAL_GIT}" "$@"; exit \${PIPESTATUS[1]};; esac\nexec "${REAL_GIT}" "$@"\n`);
    process.env.KG_GIT = wrapper2;
    process.env.KB_SLOW = '';
    const run2 = async (p: string): Promise<{ data: BoardData; calls: string[]; names: string[] }> => {
      useProjects([p]); writeFileSync(log2, ''); writeFileSync(stdin2, '');
      const data = await readBoard({ home, now: NOW, gitTimeoutMs: 120_000 });
      return { data, calls: readFileSync(log2, 'utf-8').split('\n').filter(Boolean), names: readFileSync(stdin2, 'utf-8').split('\n').filter(Boolean) };
    };
    const branchAt = (p: string, name: string, from: string, file?: string): void => {
      git(p, 'branch', name, from);
      if (!file) return;
      git(p, 'checkout', '-q', name); writeFileSync(join(p, file), name); git(p, 'add', file); git(p, 'commit', '-q', '-m', name); git(p, 'checkout', '-q', 'main');
    };

    // R-2: a project with no open change (closed, no change address, another repository) makes the remote lookup only
    const none = project('batch-none', 'git@github.com:Acme/KG.git');
    bead(none, 'z-closed', { url: OWN, branch: 'feat/merged', closed: true });
    bead(none, 'z-plain');
    bead(none, 'z-other', { url: OTHER, branch: 'feat/merged' });
    const rn = await run2(none);
    eq(rn.calls.length, 1, 'R-2: a project with no open change makes exactly 1 git call');

    // R-1 E-1: 12 open changes, one target, each with a ready hand-over at its branch tip: at most 3 calls, each judged by the merged rule
    const many12 = project('batch-many', 'git@github.com:Acme/KG.git');
    for (let i = 0; i < 6; i++) { branchAt(many12, `m${i}`, 'feat/merged'); bead(many12, `bm-${i}`, { url: OWN, branch: `m${i}`, ready: { diff: 'sha256:x', head: tip(many12, `m${i}`) } }); }
    for (let i = 0; i < 6; i++) { branchAt(many12, `u${i}`, 'main', `u${i}.txt`); bead(many12, `bu-${i}`, { url: OWN, branch: `u${i}`, ready: { diff: 'sha256:x', head: tip(many12, `u${i}`) } }); }
    const r12 = await run2(many12);
    assert(r12.calls.length <= 4, 'board-days R-2: 12 open changes, one target with merged ones: at most 4 git calls', `calls ${r12.calls.length}: ${r12.calls.join(' ; ')}`);
    eq([0, 1, 2, 3, 4, 5].map(i => find(r12.data, many12, `bm-${i}`).stage), Array(6).fill('merged'), 'R-1: the 6 changes already in main are merged');
    eq([0, 1, 2, 3, 4, 5].map(i => find(r12.data, many12, `bu-${i}`).stage), Array(6).fill('change_open'), 'R-1 R-4: the 6 others stay Change open (tip equals the handed-over head: no diff call)');
    assert(!r12.calls.some(l => / diff /.test(l)), 'R-4: no diff call for a branch at its handed-over head');
    assert(r12.names.length === new Set(r12.names).size && r12.names.some(n => n === 'refs/remotes/origin/main^{commit}'), 'E-1: every name is sent once, the remote copy of the target among them', r12.names.join('|'));

    const none12 = project('batch-none-merged', 'git@github.com:Acme/KG.git');
    for (let i = 0; i < 12; i++) { branchAt(none12, `v${i}`, 'main', `v${i}.txt`); bead(none12, `bv-${i}`, { url: OWN, branch: `v${i}`, ready: { diff: 'sha256:x', head: tip(none12, `v${i}`) } }); }
    const r0 = await run2(none12);
    assert(r0.calls.length <= 3 && !r0.calls.some(l => / --timestamp /.test(l)), 'board-days R-2: 12 open changes with none merged: at most 3 git calls and no merge-time call', `calls ${r0.calls.length}: ${r0.calls.join(' ; ')}`);

    // R-3: the merged rule for one commit each: only in the remote copy, only in the local target, in neither, unknown to git
    const r3 = project('batch-r3', 'git@github.com:Acme/KG.git');
    branchAt(r3, 'only-remote', 'feat/merged', 'or.txt');
    const remoteTip = tip(r3, 'only-remote');
    const mainTip = tip(r3, 'main');
    const neitherTip = tip(r3, 'feat/unmerged');
    git(r3, 'update-ref', 'refs/remotes/origin/main', remoteTip);
    const rd = (head: string) => ({ diff: 'sha256:x', head });
    bead(r3, 'c-remote', { url: OWN, branch: 'feat/nope', ready: rd(remoteTip) });
    bead(r3, 'c-local', { url: OWN, branch: 'feat/nope', ready: rd(mainTip) });
    bead(r3, 'c-neither', { url: OWN, branch: 'feat/nope', ready: rd(neitherTip) });
    bead(r3, 'c-unknown', { url: OWN, branch: 'feat/nope', ready: rd('a'.repeat(40)) });
    const a3 = await run2(r3);
    eq(['c-remote', 'c-local', 'c-neither', 'c-unknown'].map(r => find(a3.data, r3, r).stage === 'merged'), [true, true, false, false], 'R-3: only in the remote copy: merged; only in the local target: merged; in neither: not merged; unknown to git: not merged');

    // R-3: the remote copy missing, the local target missing, both missing; the other changes of the project keep their state
    const rm = project('batch-no-remote-copy', 'git@github.com:Acme/KG.git');
    bead(rm, 'a-local', { url: OWN, branch: 'feat/nope', ready: rd(tip(rm, 'main')) });
    bead(rm, 'a-neither', { url: OWN, branch: 'feat/nope', ready: rd(tip(rm, 'feat/unmerged')) });
    bead(rm, 'a-other', { url: OTHER, branch: 'feat/merged' });
    bead(rm, 'a-closed', { url: OWN, branch: 'feat/merged', closed: true });
    const am = await run2(rm);
    eq(['a-local', 'a-neither', 'a-other', 'a-closed'].map(r => find(am.data, rm, r).stage), ['merged', 'change_open', 'planned', 'closed'], 'R-3: no remote copy: the local target decides; the others keep their state');
    const lm = project('batch-no-local', 'git@github.com:Acme/KG.git');
    branchAt(lm, 'only-remote', 'feat/merged', 'or.txt');
    git(lm, 'update-ref', 'refs/remotes/origin/main', tip(lm, 'only-remote'));
    bead(lm, 'l-remote', { url: OWN, branch: 'feat/nope', ready: rd(tip(lm, 'only-remote')) });
    bead(lm, 'l-neither', { url: OWN, branch: 'feat/nope', ready: rd(tip(lm, 'feat/unmerged')) });
    bead(lm, 'l-other', { url: OTHER, branch: 'feat/merged' });
    git(lm, 'update-ref', '-d', 'refs/heads/main');
    const al = await run2(lm);
    eq(['l-remote', 'l-neither', 'l-other'].map(r => find(al.data, lm, r).stage), ['merged', 'change_open', 'planned'], 'R-3: no local target: the remote copy decides; the others keep their state');
    const bm = project('batch-no-target', 'git@github.com:Acme/KG.git');
    bead(bm, 'b-a', { url: OWN, branch: 'feat/merged', ready: rd(tip(bm, 'feat/merged')) });
    bead(bm, 'b-other', { url: OTHER, branch: 'feat/merged' });
    git(bm, 'update-ref', '-d', 'refs/heads/main');
    const ab = await run2(bm);
    eq(['b-a', 'b-other'].map(r => find(ab.data, bm, r).stage), ['change_open', 'planned'], 'R-3: both missing: not merged; the other change keeps its state');

    // E-2: two targets, one `rev-list` each; a commit is judged against its own target only
    const two = project('batch-two-targets', 'git@github.com:Acme/KG.git');
    branchAt(two, 'rel', 'feat/merged', 'rel.txt');
    const relTip = tip(two, 'rel');
    const t2 = tip(two, 'main');
    bead(two, 't-rel-in-main', { url: OWN, branch: 'feat/nope', target: 'main', ready: rd(relTip) });
    bead(two, 't-rel-in-rel', { url: OWN, branch: 'feat/nope', target: 'rel', ready: rd(relTip) });
    bead(two, 't-main-in-main', { url: OWN, branch: 'feat/nope', target: 'main', ready: rd(t2) });
    bead(two, 't-main-in-rel', { url: OWN, branch: 'feat/nope', target: 'rel', ready: rd(t2) });
    const a2 = await run2(two);
    eq(['t-rel-in-main', 't-rel-in-rel', 't-main-in-main', 't-main-in-rel'].map(r => find(a2.data, two, r).stage === 'merged'), [false, true, true, false], 'E-2: each commit is merged for the change aimed at the target that holds it, and only for that one');
    eq(a2.calls.filter(l => / rev-list /.test(l)).length, 4, 'board-days R-2: per target one rev-list and, with a merged change, one merge-time call');

    // E-3: a change whose commit is far ahead of the target: `rev-list` prints more than a pipe holds (64 KB); the whole output is read before the answer
    const longP = project('batch-long', 'git@github.com:Acme/KG.git');
    const LONG = 2500;
    let fi = `commit refs/heads/long\ncommitter t <t@t> 1700000000 +0000\ndata 1\nx\nfrom ${tip(longP, 'main')}\nM 100644 inline f0.txt\ndata 1\nx\n\n`;
    for (let i = 1; i < LONG; i++) fi += `commit refs/heads/long\ncommitter t <t@t> ${1700000000 + i} +0000\ndata 1\nx\nM 100644 inline f${i}.txt\ndata 1\nx\n\n`;
    execFileSync(REAL_GIT, ['fast-import', '--quiet'], { cwd: longP, input: fi });
    bead(longP, 'lg-long', { url: OWN, branch: 'long', ready: rd(tip(longP, 'long')) });
    bead(longP, 'lg-merged', { url: OWN, branch: 'feat/merged', ready: rd(tip(longP, 'feat/merged')) });
    const lg = await run2(longP);
    eq([find(lg.data, longP, 'lg-long').stage, find(lg.data, longP, 'lg-merged').stage], ['change_open', 'merged'], `E-3: a branch ${LONG} commits ahead of its target stays not merged and the merged change next to it is merged`);

    // E-4: a `cat-file` answer with fewer lines than names (a killed child) marks no change merged
    const short = join(home, 'short-git.sh');
    writeExe(short, `#!/bin/bash\ncase " $* " in *" cat-file "*) cat > /dev/null; echo "missing"; exit 0;; esac\nexec "${REAL_GIT}" "$@"\n`);
    process.env.KG_GIT = short;
    const sh = await run2(two);
    eq(['t-rel-in-main', 't-rel-in-rel', 't-main-in-main', 't-main-in-rel'].map(r => find(sh.data, two, r).stage === 'merged'), [false, false, false, false], 'E-4: a short cat-file answer marks no change merged');
    process.env.KG_GIT = wrapper;
  }
}

main().catch(e => { console.error(e); failed++; }).finally(() => {
  delete process.env.KG_GIT; delete process.env.KB_SLOW;
  rmSync(home, { recursive: true, force: true });
  console.error(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
});
