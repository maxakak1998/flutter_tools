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
function bead(p: string, ref: string, o: { url?: string; branch?: string; closed?: boolean } = {}): void {
  const id = randomUUID();
  writeFileSync(join(p, '.knowledge-graph', 'sync', 'chunks', `${id}.json`), JSON.stringify({
    sync_id: id, category: 'issue', issue_ref: ref, issue_status: o.closed ? 'closed' : 'open', issue_priority: 'p2', blocked_by: [], summary: `T ${ref}`,
    content: `T ${ref}\n\nbody`, tags: [], lifecycle: 'active', created_at: ago(9 * DAY), updated_at: ago(DAY), version: 1,
  }));
  if (o.url === undefined) return;
  const dir = join(p, '.knowledge-graph', 'state', 'pr', `k-${ref}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'packet.json'), JSON.stringify({
    schema: 'kg-pr-packet/1', id: `k-${ref}`, title: `P ${ref}`, branch: o.branch ?? 'feat/merged', target: 'main', bead: { ref, version: 1, content_sha256: 'x' },
    change: { url: o.url, opened_at: ago(2 * DAY) }, handed_over: { at: '', diff_hash: '', packet_hash: '' }, updated_at: ago(DAY),
  }));
  writeFileSync(join(dir, 'OUTPUT.md'), '# Output\n');
}
const find = (d: BoardData, folder: string, ref: string): BoardBead => {
  const b = d.beads.find(x => x.folder === folder && x.ref === ref);
  if (!b) throw new Error(`bead ${ref} missing`);
  return b;
};
const OWN = 'https://github.com/acme/kg/pull/7';
const OTHER = 'https://github.com/other/app/pull/3';

async function main(): Promise<void> {
  const log = join(home, 'git-calls.log');
  const wrapper = join(home, 'slow-git.sh');
  // writeExe runs the new file once before anything is timed: macOS scans each new executable on its first exec (seconds), which would eat the 2 s budget
  writeExe(wrapper, `#!/bin/bash\necho "$GIT_OPTIONAL_LOCKS|$PWD|$*" >> "${log}"\ncase ":$KB_SLOW:" in *":$PWD:"*) sleep 5;; esac\nexec "${REAL_GIT}" "$@"\n`);
  writeFileSync(log, ''); // drop the warm-up call

  const main1 = project('main-proj', 'git@github.com:Acme/KG.git');
  bead(main1, 'm-merged', { url: OWN, branch: 'feat/merged' });
  bead(main1, 'm-unmerged', { url: OWN, branch: 'feat/unmerged' });
  bead(main1, 'm-unknown-branch', { url: OWN, branch: 'feat/nope' });
  bead(main1, 'm-other-repo', { url: OTHER, branch: 'feat/merged' });
  bead(main1, 'm-closed', { url: OWN, branch: 'feat/merged', closed: true });
  bead(main1, 'm-plain');
  const norem = project('no-remote', null);
  bead(norem, 'n-merged', { url: OWN, branch: 'feat/merged' });
  const fast = project('fast-proj', 'git@github.com:Acme/KG.git');
  bead(fast, 'f-merged', { url: OWN, branch: 'feat/merged' });
  const slow1 = project('slow-one', 'git@github.com:Acme/KG.git');
  bead(slow1, 's1-merged', { url: OWN, branch: 'feat/merged' }); bead(slow1, 's1-other', { url: OTHER, branch: 'feat/merged' }); bead(slow1, 's1-plain');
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
  eq(['m-merged', 'm-unmerged', 'm-unknown-branch', 'm-other-repo', 'm-closed', 'm-plain'].map(r => find(d, main1, r).stage),
    ['merged', 'change_open', 'change_open', 'change_open', 'closed', 'open'], 'merged, not merged, unknown branch, other repository never merged, closed, plain');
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
  assert(calls >= 12 + 6, 'every project asked git (12 remote lookups and 6 merge checks)', `calls ${calls}`);
  assert(typeof cap === 'number' && peak <= cap, `at most ${cap} git calls ran at once`, `peak ${peak}`);
  assert(peak >= 2, 'but the projects still run in parallel', `peak ${peak}`);
  assert(tp.faults.length === 0 && tp.beads.filter(b => b.stage === 'merged').length === 6, 'every project finished: no fault, the 6 own-repository changes are merged', `${tp.faults.join('|')} merged ${tp.beads.filter(b => b.stage === 'merged').length}`);

  console.error('E-11 git calls');
  const lines = existsSync(log) ? readFileSync(log, 'utf-8').split('\n').filter(Boolean) : [];
  assert(lines.length > 0, 'the wrapper logged calls');
  assert(lines.some(l => /\|-c gc\.auto=0 config --get remote\.origin\.url$/.test(l)), 'a `config --get remote.origin.url` call');
  assert(lines.some(l => / merge-base --is-ancestor feat\/merged main$/.test(l)), 'a `merge-base --is-ancestor` call');
  assert(lines.every(l => l.startsWith('0|')), 'every call has GIT_OPTIONAL_LOCKS=0');
  assert(lines.every(l => /\|-c gc\.auto=0 (config --get |merge-base --is-ancestor )/.test(l)), 'every call starts with -c gc.auto=0 and is config --get or merge-base --is-ancestor', lines.find(l => !/\|-c gc\.auto=0 (config --get |merge-base --is-ancestor )/.test(l)));
  assert(!lines.some(l => /\b(fetch|status|rev-parse|ls-files)\b/.test(l)), 'no fetch, status, rev-parse or ls-files');
  const mergeChecks = lines.filter(l => l.startsWith(`0|${main1}|`) && l.includes('merge-base'));
  eq(mergeChecks.length, 3, 'main-proj: merge checks for the three open own-repository changes only (not the closed bead, not the other repository)');
}

main().catch(e => { console.error(e); failed++; }).finally(() => {
  delete process.env.KG_GIT; delete process.env.KB_SLOW;
  rmSync(home, { recursive: true, force: true });
  console.error(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
});
