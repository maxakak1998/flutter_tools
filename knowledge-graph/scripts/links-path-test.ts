#!/usr/bin/env npx tsx
/**
 * consult-push R-1 / EV-1: `kg links --path <file>` ranks the beads whose non-sweep commits changed the file.
 * Scratch git repositories, source via tsx, no daemon (the beads come from the sync folder), no Ollama.
 * Runs the same scenario twice: a project at the repository root and a project in a subfolder (path relative
 * to the current folder and absolute). Also: the two empty lines, a sweep commit ignored, a focused bead above
 * a broad one, a tie broken by the committer timestamp, 3-decimal scores, links.ignore_paths kept, a time budget.
 */
import { chmodSync, mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import { spawnSync } from 'child_process';
import { makeRepo, gitc, GIT_ENV } from './fixtures/pr-git.js';
import { runPathLinks, parseLinksArgs } from '../src/links/cli.js';
import { formatPathLinks } from '../src/links/format.js';
import { rankBeadsForFile, relToRoot } from '../src/links/path-rank.js';
import { LINKS_DEFAULTS } from '../src/links/config.js';
import { filesOfCommits, readCommits } from '../src/links/git-history.js';
import { writeExe } from './fixtures/exe.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

function commitAt(root: string, iso: string, message: string): void {
  gitc(root, 'add', '-A');
  const r = spawnSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', message], {
    cwd: root, encoding: 'utf-8', env: { ...process.env, ...GIT_ENV, GIT_AUTHOR_DATE: iso, GIT_COMMITTER_DATE: iso },
  });
  if (r.status !== 0) throw new Error(`commit failed: ${r.stderr}`);
}
function put(dir: string, rel: string, text: string): void {
  mkdirSync(join(dir, rel, '..'), { recursive: true });
  writeFileSync(join(dir, rel), text);
}
const bead = (kg: string, ref: string, title: string): void => {
  put(kg, `sync/chunks/${ref}.json`, JSON.stringify({ issue_ref: ref, summary: title, issue_status: 'open' }));
};

/** One scenario; the KG project lives in `<repo>/<sub>` (sub '' = the repository root). */
async function scenario(sub: string): Promise<void> {
  const label = sub ? `project in subfolder "${sub}"` : 'project at the repository root';
  console.error(`\n📋 ${label}`);
  const repo = makeRepo('kg-links-path-');
  try {
    const proj = sub ? join(repo.root, sub) : repo.root;
    mkdirSync(proj, { recursive: true });
    const kg = join(proj, '.knowledge-graph');
    put(proj, '.knowledge-graph/config.json', JSON.stringify({ project_id: 'p', project_name: 'p' }));
    for (const [ref, t] of [['kg-focus', 'Focused'], ['kg-broad', 'Broad'], ['kg-ign', 'Ignored files'], ['kg-newer', 'Newer tie'], ['kg-sweep', 'Sweep']]) bead(kg, ref, t);
    put(proj, 'lib/a.dart', 'a0\n');
    put(proj, 'lib/free.dart', 'f0\n');
    commitAt(repo.root, '2026-12-11T09:00:00+00:00', 'chore: scaffold');
    // focused: a.dart only; the trailer names a step of the bead (counts for the Epic)
    put(proj, 'lib/a.dart', 'a1\n');
    commitAt(repo.root, '2026-12-11T10:00:00+00:00', 'feat: focus\n\nRefs: kg-focus/pkt/T-1');
    // broad: a.dart + 5 others
    put(proj, 'lib/a.dart', 'a2\n');
    for (let i = 0; i < 5; i++) put(proj, `lib/b${i}.dart`, `b${i}\n`);
    commitAt(repo.root, '2026-12-11T11:00:00+00:00', 'feat: broad\n\nRefs: kg-broad');
    // ignored files: a.dart, other.dart (counted), plus a generated file and a KG file (not counted)
    put(proj, 'lib/a.dart', 'a3\n');
    put(proj, 'lib/other.dart', 'o\n');
    put(proj, 'lib/x.g.dart', 'g\n');
    put(proj, '.knowledge-graph/notes.txt', 'n\n');
    commitAt(repo.root, '2026-12-11T12:00:00+00:00', 'feat: ign\n\nRefs: kg-ign');
    // tie with kg-ign (0.5), newer committer time, higher ref
    put(proj, 'lib/a.dart', 'a4\n');
    put(proj, 'lib/n.dart', 'n\n');
    commitAt(repo.root, '2026-12-11T13:00:00+00:00', 'feat: newer\n\nRefs: kg-newer');
    // sweep: a.dart + 60 files
    put(proj, 'lib/a.dart', 'a5\n');
    for (let i = 0; i < 60; i++) put(proj, `lib/s${i}.dart`, `s${i}\n`);
    commitAt(repo.root, '2026-12-11T14:00:00+00:00', 'chore: sweep\n\nRefs: kg-sweep');
    // history, no bead
    put(proj, 'lib/free.dart', 'f1\n');
    commitAt(repo.root, '2026-12-11T15:00:00+00:00', 'chore: unlinked');

    const userFile = join(repo.tmp, 'user.json');
    const run = (paths: string[], cwd: string) => runPathLinks({ ...parseLinksArgs(paths.flatMap(p => ['--path', p])) }, { root: proj, cwd, sessionId: '', userFile, env: {} });

    const rel = await run(['lib/a.dart'], proj);
    const refs = rel.files[0].beads.map(b => b.ref);
    assert(refs.join(',') === 'kg-focus,kg-newer,kg-ign,kg-broad', 'order: focused, tie by newer timestamp (not by ref), broad; sweep bead absent', refs.join(','));
    assert(rel.files[0].beads.map(b => b.score.toFixed(3)).join(',') === '1.000,0.500,0.500,0.167', 'scores: ratio of commits to distinct files, ignore_paths applied', rel.files[0].beads.map(b => b.score).join(','));
    assert(!refs.includes('kg-sweep'), 'a sweep commit (60+ files) is ignored');
    const text = formatPathLinks(rel);
    assert(text.startsWith('Related to lib/a.dart\n') && text.includes('0.167') && text.includes('1.000'), 'text: the score prints with 3 decimals', text);

    const fromSub = await run(['a.dart'], join(proj, 'lib'));
    assert(fromSub.files[0].beads.map(b => b.ref).join(',') === refs.join(','), 'path relative to the current folder (a subfolder of the project)');
    const abs = await run([join(proj, 'lib', 'a.dart')], repo.tmp);
    assert(abs.files[0].beads.map(b => b.ref).join(',') === refs.join(','), 'absolute path');

    const none = await run(['lib/ghost.dart'], proj);
    assert(formatPathLinks(none).startsWith('no git history for lib/ghost.dart\n'), 'a file with no history', formatPathLinks(none));
    const unlinked = await run(['lib/free.dart'], proj);
    assert(formatPathLinks(unlinked).startsWith('no linked beads for lib/free.dart\n'), 'a file whose commits name no bead', formatPathLinks(unlinked));
    const two = formatPathLinks(await run(['lib/a.dart', 'lib/free.dart'], proj));
    assert(two.includes('Related to lib/a.dart\n') && two.includes('no linked beads for lib/free.dart'), 'several --path values: one list per file', two);

    const brief = (ref: string) => ({ ref, title: '', status: 'open', source: '', bead_links: [] });
    const slow = rankBeadsForFile({ root: proj, file: 'lib/a.dart', beads: [brief('kg-focus')], settings: LINKS_DEFAULTS, deadline: Date.now() + 1 });
    assert(slow.missing.includes('code: git timed out') && slow.beads.length === 0, 'a deadline already past ends with a reason and nothing found yet', JSON.stringify(slow));

    // A git that hangs on one call: the beads found before it are kept, sorted (R-4); a hung `--show-prefix` is a timeout, never "no ignore_paths".
    const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf-8' }).stdout.trim();
    const bin = join(repo.tmp, 'fakegit');
    mkdirSync(bin, { recursive: true });
    // Each fake is a new file: writeExe runs it once (--version matches no pattern) before the timed call that follows.
    const fake = (pattern: string, hangSeconds = 5) => { writeExe(join(bin, 'git'), `#!/bin/sh\ncase "$*" in *${pattern}*) sleep ${hangSeconds};; esac\nexec ${real} "$@"
`); };
    const oldPath = process.env.PATH;
    process.env.PATH = `${bin}:${oldPath}`;
    try {
      // The hang (20 s) is far past the deadline (8 s), and the deadline leaves room for the ten or so normal git calls
      // before it even on a loaded machine (a 2.5 s deadline failed in the 4-wide parallel suite).
      fake('kg-ign', 20);
      // candidates run in the order given: kg-broad (0.167) then kg-focus (1.0) are found, kg-ign hangs
      const t0 = Date.now();
      const partial = rankBeadsForFile({ root: proj, file: 'lib/a.dart', beads: [brief('kg-broad'), brief('kg-focus'), brief('kg-ign')], settings: LINKS_DEFAULTS, deadline: Date.now() + 8000 });
      assert(partial.missing.includes('code: git timed out') && Date.now() - t0 < 10000, 'a timeout after the first candidates ends with the reason within the budget', JSON.stringify(partial.missing));
      assert(partial.beads.map(b => b.ref).join(',') === 'kg-focus,kg-broad', 'R-4: the beads found before the timeout are kept, best first (sorted on the failure path)', partial.beads.map(b => b.ref).join(','));
      fake('--show-prefix');
      const noPrefix = rankBeadsForFile({ root: proj, file: 'lib/a.dart', beads: [brief('kg-focus')], settings: LINKS_DEFAULTS, deadline: Date.now() + 1500 });
      assert(noPrefix.missing.includes('code: git timed out') && noPrefix.beads.length === 0, 'M1: a timed-out `--show-prefix` is a timeout, not an empty prefix that turns ignore_paths off', JSON.stringify(noPrefix));
    } finally {
      process.env.PATH = oldPath;
    }
  } finally {
    repo.cleanup();
  }
}

const BATCH_DEADLINE_MS = 6000;
// L4: more than 200 commits means more than one batch; a git that hangs on the second batch must end at the deadline
// (timeLeft per batch), not run for runGit's own 30 s default per call.
{
  console.error('\n📋 batches: a hang on the second --no-walk batch ends at the deadline');
  // The first batch needs time to finish before the deadline (a loaded machine took more than the earlier 1500 ms and the case failed with 0 commits);
  // the second batch sleeps 60 s, so a deadline that is not honoured shows as a run of a minute.
  const repo = makeRepo('kg-links-batch-');
  try {
    const stream = Array.from({ length: 230 }, (_, i) => `commit refs/heads/main\ncommitter T <t@t> ${1700000000 + i} +0000\ndata 3\nc${String(i % 10)}\n\n`).join('');
    const fi = spawnSync('git', ['-C', repo.root, 'fast-import', '--force', '--quiet'], { input: stream, encoding: 'utf-8' });
    assert(fi.status === 0, 'fixture: 230 commits', fi.stderr);
    const shas = spawnSync('git', ['-C', repo.root, 'rev-list', 'refs/heads/main'], { encoding: 'utf-8' }).stdout.trim().split('\n');
    const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf-8' }).stdout.trim();
    const bin = join(repo.tmp, 'fakegit2');
    const counter = join(repo.tmp, 'count');
    mkdirSync(bin, { recursive: true });
    writeExe(join(bin, 'git'), `#!/bin/sh\ncase "$*" in *--no-walk*) n=$(cat ${counter} 2>/dev/null || echo 0); n=$((n+1)); echo $n > ${counter}; [ $n -ge 2 ] && sleep 60;; esac\nexec ${real} "$@"\n`);
    // writeExe ran the wrapper once (not a --no-walk call, so the counter stays 0)
    const oldPath = process.env.PATH;
    process.env.PATH = `${bin}:${oldPath}`;
    try {
      writeFileSync(counter, '0');
      let t0 = Date.now();
      const infos = readCommits(repo.root, shas, Date.now() + BATCH_DEADLINE_MS);
      assert(Date.now() - t0 < BATCH_DEADLINE_MS + 3500 && infos.size === 200, 'readCommits: the second batch is cut at the deadline, the first kept', `${Date.now() - t0} ms, ${infos.size} commits`);
      writeFileSync(counter, '0');
      t0 = Date.now();
      const files = filesOfCommits(repo.root, shas, Date.now() + BATCH_DEADLINE_MS);
      assert(Date.now() - t0 < BATCH_DEADLINE_MS + 3500 && files.size === 200, 'filesOfCommits: the second batch is cut at the deadline, the first kept', `${Date.now() - t0} ms, ${files.size} commits`);
    } finally {
      process.env.PATH = oldPath;
    }
  } finally {
    repo.cleanup();
  }
}

/** R-3 / E-4: in a linked worktree the commits and files are the worktree's; the beads come from the main checkout's KG. */
async function worktreeScenario(): Promise<void> {
  console.error('\n📋 linked worktree (project mapped to the main checkout)');
  const repo = makeRepo('kg-links-path-wt-');
  try {
    put(repo.root, '.knowledge-graph/config.json', JSON.stringify({ project_id: 'p', project_name: 'p' }));
    put(repo.root, 'lib/a.dart', 'a0\n');
    commitAt(repo.root, '2026-12-11T09:00:00+00:00', 'chore: scaffold');
    const wt = join(repo.tmp, 'wt');
    gitc(repo.root, 'worktree', 'add', '-q', '-b', 'feat/wt', wt);
    // A bead only the main checkout's KG holds (not committed), and a commit only the worktree's branch holds.
    bead(join(repo.root, '.knowledge-graph'), 'kg-wt', 'Worktree bead');
    put(wt, 'lib/w.dart', 'w0\n');
    commitAt(wt, '2026-12-11T10:00:00+00:00', 'feat: worktree change\n\nRefs: kg-wt');
    const userFile = join(repo.tmp, 'user.json');
    const run = (paths: string[], cwd: string) => runPathLinks({ ...parseLinksArgs(paths.flatMap(p => ['--path', p])) }, { root: wt, cwd, sessionId: '', userFile, env: {} });
    const r = await run(['lib/w.dart'], wt);
    assert(r.files[0].beads.map(b => b.ref).join(',') === 'kg-wt', 'worktree: the file ranks by the worktree branch commit and the main checkout bead', JSON.stringify(r.files[0]));
    const outside = await run([join(repo.root, 'lib', 'a.dart')], wt);
    assert(outside.files[0].beads.length === 0, 'worktree: a file in the main checkout is outside the work folder and gets nothing (E-4)', JSON.stringify(outside.files[0]));
  } finally {
    repo.cleanup();
  }
}

await scenario('');
await scenario('app/mobile');
await worktreeScenario();
assert(relToRoot('/p', '/p/lib', 'a.dart') === 'lib/a.dart' && relToRoot('/p', '/', '/p/lib/a.dart') === 'lib/a.dart', 'relToRoot: relative and absolute');
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
