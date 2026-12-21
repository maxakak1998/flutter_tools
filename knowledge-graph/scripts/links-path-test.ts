#!/usr/bin/env npx tsx
/**
 * consult-push R-1 / EV-1: `kg links --path <file>` ranks the beads whose non-sweep commits changed the file.
 * Scratch git repositories, source via tsx, no daemon (the beads come from the sync folder), no Ollama.
 * Runs the same scenario twice: a project at the repository root and a project in a subfolder (path relative
 * to the current folder and absolute). Also: the two empty lines, a sweep commit ignored, a focused bead above
 * a broad one, a tie broken by the committer timestamp, 3-decimal scores, links.ignore_paths kept, a time budget.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import { spawnSync } from 'child_process';
import { makeRepo, gitc, GIT_ENV } from './fixtures/pr-git.js';
import { runPathLinks, parseLinksArgs } from '../src/links/cli.js';
import { formatPathLinks } from '../src/links/format.js';
import { rankBeadsForFile, relToRoot } from '../src/links/path-rank.js';
import { LINKS_DEFAULTS } from '../src/links/config.js';
import { commitNamesRef, commitsNaming, filesOfCommits, followLog, readCommits } from '../src/links/git-history.js';
import { isIgnored } from '../src/links/related.js';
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

/**
 * The clock of the time-promise checks (timed-tests-2 R-2, choice 3). The lookup reads `Date.now` only to decide, before
 * each git call, whether the deadline has passed and how long that call may run; it then starts the call with a real
 * operating-system timer of that length. So `Date.now` reads one hour before `deadline` until the fake git has written
 * `flag` (the call before the hanging one has answered, so every normal call has no practical limit), then stands still
 * 5 s before it: the hanging call is always started and is cut after 5 s, on any machine. 5 s only has to be far under the
 * 20 s the fake hangs and one hour far over any normal git call. The real clock comes back in `finally`.
 */
function withClock<T>(flag: string, fn: (deadline: number) => T): T {
  const realNow = Date.now;
  const deadline = realNow();
  Date.now = () => (existsSync(flag) ? deadline - 5000 : deadline - 3_600_000);
  try { return fn(deadline); } finally { Date.now = realNow; }
}

/**
 * A fake git for one hanging call: `body` is a `case "$*" in ... esac` that either runs `"$REAL"` and writes the flag, or
 * hangs 20 s and then writes the done line. 20 s sits far above the 5 s cut and under the 30 s safety limit of every KG
 * git call, so a missing cut would let the call finish and write the done line (the fake runs no git there, so a git delay
 * never touches it; the cut kills the fake's own shell, so a cut call writes no done line).
 */
function writeFakeGit(bin: string, real: string, flag: string, done: string, counter: string, body: string): void {
  rmSync(flag, { force: true }); rmSync(done, { force: true }); rmSync(counter, { force: true });
  writeExe(join(bin, 'git'), `#!/bin/sh\nREAL="${real}"\ncount() { n=$(cat ${counter} 2>/dev/null || echo 0); n=$((n+1)); echo $n > ${counter}; }\n${body}\nexec "$REAL" "$@"\n`);
}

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

    // A git that hangs on one call. A hang in the commits or files of the candidate beads ends with the reason and no
    // beads (the ranking asks git once for all of them); a hung `--show-prefix` is a timeout, never "no ignore_paths".
    const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf-8' }).stdout.trim();
    const bin = join(repo.tmp, 'fakegit');
    mkdirSync(bin, { recursive: true });
    // Each fake is a new file: writeExe runs it once (--version matches no pattern) before the timed call that follows.
    const flag = join(repo.tmp, 'flag');
    const done = join(repo.tmp, 'done');
    const counter = join(repo.tmp, 'count');
    const oldPath = process.env.PATH;
    process.env.PATH = `${bin}:${oldPath}`;
    try {
      // hook-noise R-1: four candidate beads cost one commit search (--grep) and one file list (--name-only), not two each.
      const calls = join(repo.tmp, 'calls');
      rmSync(calls, { force: true });
      writeFakeGit(bin, real, flag, done, counter, [
        'case "$*" in',
        '  *--grep*) echo naming >> ' + calls + ';;',
        '  *--name-only*) echo files >> ' + calls + ';;',
        'esac',
      ].join('\n'));
      const four = rankBeadsForFile({ root: proj, file: 'lib/a.dart', beads: [brief('kg-broad'), brief('kg-focus'), brief('kg-ign'), brief('kg-newer')], settings: LINKS_DEFAULTS });
      const log = existsSync(calls) ? readFileSync(calls, 'utf-8').trim().split('\n') : [];
      assert(four.beads.length === 4, 'R-1: the four candidates are all ranked', JSON.stringify(four));
      assert(log.filter(l => l === 'naming').length === 1 && log.filter(l => l === 'files').length === 1, 'R-1: one commit search and one file list for four candidate beads', log.join(','));

      // The commit search for the candidates hangs (the call before it, the message read, answered and wrote the flag).
      writeFakeGit(bin, real, flag, done, counter, [
        'case "$*" in',
        '  *--grep*) sleep 20; echo done > ' + done + '; exit 0;;',
        '  *--no-walk*) "$REAL" "$@"; s=$?; : > ' + flag + '; exit $s;;',
        'esac',
      ].join('\n'));
      const naming = withClock(flag, deadline => rankBeadsForFile({ root: proj, file: 'lib/a.dart', beads: [brief('kg-broad'), brief('kg-focus'), brief('kg-ign')], settings: LINKS_DEFAULTS, deadline }));
      assert(existsSync(flag), 'R-1: the lookup reached the commit search before the hang', JSON.stringify(naming));
      assert(naming.missing.includes('code: git timed out') && naming.beads.length === 0, 'R-1: a hang in the commit search is a timeout with no beads', JSON.stringify(naming));
      assert(!existsSync(done), 'R-1: the hanging commit search was cut: it never wrote its done line');
      // The file list hangs after the commit search answered.
      writeFakeGit(bin, real, flag, done, counter, [
        'case "$*" in',
        '  *--name-only*) sleep 20; echo done > ' + done + '; exit 0;;',
        '  *--grep*) "$REAL" "$@"; s=$?; : > ' + flag + '; exit $s;;',
        'esac',
      ].join('\n'));
      const filesHang = withClock(flag, deadline => rankBeadsForFile({ root: proj, file: 'lib/a.dart', beads: [brief('kg-broad'), brief('kg-focus'), brief('kg-ign')], settings: LINKS_DEFAULTS, deadline }));
      assert(existsSync(flag), 'R-1: the lookup reached the file list before the hang', JSON.stringify(filesHang));
      assert(filesHang.missing.includes('code: git timed out') && filesHang.beads.length === 0, 'R-1: a hang in the file list is a timeout with no beads', JSON.stringify(filesHang));
      assert(!existsSync(done), 'R-1: the hanging file list was cut: it never wrote its done line');
      // The hanging call of M1 is `--show-prefix`; the call before it is the shallow-repository question.
      writeFakeGit(bin, real, flag, done, counter, [
        'case "$*" in',
        '  *--is-shallow-repository*) "$REAL" "$@"; s=$?; : > ' + flag + '; exit $s;;',
        '  *--show-prefix*) sleep 20; echo done > ' + done + '; exit 0;;',
        'esac',
      ].join('\n'));
      const noPrefix = withClock(flag, deadline => rankBeadsForFile({ root: proj, file: 'lib/a.dart', beads: [brief('kg-focus')], settings: LINKS_DEFAULTS, deadline }));
      assert(existsSync(flag), 'M1: the lookup reached the shallow-repository question before the hang', JSON.stringify(noPrefix));
      assert(noPrefix.missing.includes('code: git timed out') && noPrefix.beads.length === 0, 'M1: a timed-out `--show-prefix` is a timeout, not an empty prefix that turns ignore_paths off', JSON.stringify(noPrefix));
      assert(!existsSync(done), 'M1: the hanging call was cut: it never wrote its done line');
    } finally {
      process.env.PATH = oldPath;
    }
  } finally {
    repo.cleanup();
  }
}

// L4: more than 200 commits means more than one batch; a git that hangs on the second batch must end at the deadline
// (timeLeft per batch), not run for runGit's own 30 s default per call.
{
  console.error('\n📋 batches: a hang on the second --no-walk batch ends at the deadline');
  const repo = makeRepo('kg-links-batch-');
  try {
    const stream = Array.from({ length: 230 }, (_, i) => `commit refs/heads/main\ncommitter T <t@t> ${1700000000 + i} +0000\ndata 3\nc${String(i % 10)}\n\n`).join('');
    const fi = spawnSync('git', ['-C', repo.root, 'fast-import', '--force', '--quiet'], { input: stream, encoding: 'utf-8' });
    assert(fi.status === 0, 'fixture: 230 commits', fi.stderr);
    const shas = spawnSync('git', ['-C', repo.root, 'rev-list', 'refs/heads/main'], { encoding: 'utf-8' }).stdout.trim().split('\n');
    const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf-8' }).stdout.trim();
    const bin = join(repo.tmp, 'fakegit2');
    const counter = join(repo.tmp, 'count');
    const flag = join(repo.tmp, 'flag');
    const done = join(repo.tmp, 'done');
    mkdirSync(bin, { recursive: true });
    // The first `--no-walk` batch answers and writes the flag; the second hangs. writeExe ran the wrapper once (not a
    // --no-walk call, so the counter stays 0).
    const fakeBatches = (): void => writeFakeGit(bin, real, flag, done, counter, [
      'case "$*" in',
      '  *--no-walk*) count; if [ "$(cat ' + counter + ')" -ge 2 ]; then sleep 20; echo done > ' + done + '; exit 0; fi; "$REAL" "$@"; s=$?; : > ' + flag + '; exit $s;;',
      'esac',
    ].join('\n'));
    const oldPath = process.env.PATH;
    process.env.PATH = `${bin}:${oldPath}`;
    try {
      fakeBatches();
      const infos = withClock(flag, deadline => readCommits(repo.root, shas, deadline));
      assert(existsSync(flag), 'readCommits: the first batch answered before the hang');
      assert(infos.size === 200, 'readCommits: the second batch is cut at the deadline, the first kept', `${infos.size} commits`);
      assert(!existsSync(done), 'readCommits: the hanging call was cut: it never wrote its done line');
      fakeBatches();
      const files = withClock(flag, deadline => filesOfCommits(repo.root, shas, deadline));
      assert(existsSync(flag), 'filesOfCommits: the first batch answered before the hang');
      assert(files.size === 200, 'filesOfCommits: the second batch is cut at the deadline, the first kept', `${files.size} commits`);
      assert(!existsSync(done), 'filesOfCommits: the hanging call was cut: it never wrote its done line');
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

/**
 * hook-noise R-1 / E-1 / E-2 / E-3: the one-call ranking equals the old per-bead algorithm (one naming call and one file
 * call per candidate) on a commit naming two beads and on a bead ref that is a prefix of another.
 */
async function batchScenario(): Promise<void> {
  console.error('\n📋 one combined git call equals the per-bead calls');
  const repo = makeRepo('kg-links-batch-eq-');
  try {
    const root = repo.root;
    const refs = ['kg-ab1', 'kg-ab12', 'kg-x', 'kg-y', 'kg-solo'];
    put(root, 'lib/a.dart', 'a0\n');
    commitAt(root, '2026-12-11T09:00:00+00:00', 'chore: scaffold');
    put(root, 'lib/a.dart', 'a1\n'); put(root, 'lib/b.dart', 'b1\n');
    commitAt(root, '2026-12-11T10:00:00+00:00', 'feat: longer ref only\n\nRefs: kg-ab12');
    put(root, 'lib/a.dart', 'a2\n');
    commitAt(root, '2026-12-11T11:00:00+00:00', 'feat: shorter ref\n\nRefs: kg-ab1');
    put(root, 'lib/a.dart', 'a3\n'); put(root, 'lib/c.dart', 'c1\n');
    commitAt(root, '2026-12-11T12:00:00+00:00', 'feat: two beads in one commit\n\nRefs: kg-x kg-y');
    put(root, 'lib/a.dart', 'a4\n');
    commitAt(root, '2026-12-11T13:00:00+00:00', 'feat: solo\n\nRefs: kg-solo');
    const brief = (ref: string) => ({ ref, title: '', status: 'open', source: '', bead_links: [] });
    const s = LINKS_DEFAULTS;
    // The old algorithm, kept here as the reference: per candidate, one naming call and one file call.
    const hist = followLog(root, 'lib/a.dart');
    const touching = new Set(hist.shas);
    const old = refs.map(ref => {
      const named = commitsNaming(root, [ref], [], s.refs_only_since);
      const filesOf = filesOfCommits(root, named.commits.map(c => c.sha));
      const distinct = new Set<string>(); let commits = 0; let newest = 0;
      for (const c of named.commits) {
        const fs = filesOf.get(c.sha) ?? [];
        if (fs.length > s.sweep_files) continue;
        for (const f of fs) if (!isIgnored(f, s.ignore_paths)) distinct.add(f);
        if (touching.has(c.sha)) { commits++; if (c.time > newest) newest = c.time; }
      }
      return { ref, score: commits / Math.max(distinct.size, 1), newest, commits, files: distinct.size };
    }).filter(b => b.commits > 0).sort((a, b) => b.score - a.score || b.newest - a.newest || (a.ref < b.ref ? -1 : 1));
    assert(commitNamesRef({ sha: '', date: '2026-12-11', time: 0, subject: '', body: '', refs: ['kg-ab12'] }, 'kg-ab1', s.refs_only_since) === false, 'fixture: a commit naming kg-ab12 does not name kg-ab1');
    const now = rankBeadsForFile({ root, file: 'lib/a.dart', beads: refs.map(brief), settings: s });
    assert(old.length === 5, 'fixture: the reference finds all five beads', JSON.stringify(old));
    assert(JSON.stringify(now.beads) === JSON.stringify(old), 'E-1 E-2: the same beads, scores, newest, commits and files as the per-bead calls', JSON.stringify(now.beads) + ' vs ' + JSON.stringify(old));
    assert(now.beads.find(b => b.ref === 'kg-ab1')?.commits === 1 && now.beads.find(b => b.ref === 'kg-ab12')?.commits === 1, 'E-2: the longer ref does not count for the shorter one');
    assert(now.beads.find(b => b.ref === 'kg-x')?.commits === 1 && now.beads.find(b => b.ref === 'kg-y')?.commits === 1, 'E-1: a commit naming two beads counts for both');
    const one = rankBeadsForFile({ root, file: 'lib/a.dart', beads: [brief('kg-solo')], settings: s });
    assert(one.beads.map(b => b.ref).join(',') === 'kg-solo' && one.missing.length === 0, 'E-3: one candidate bead', JSON.stringify(one));
  } finally {
    repo.cleanup();
  }
}

await scenario('');
await scenario('app/mobile');
await worktreeScenario();
await batchScenario();
assert(relToRoot('/p', '/p/lib', 'a.dart') === 'lib/a.dart' && relToRoot('/p', '/', '/p/lib/a.dart') === 'lib/a.dart', 'relToRoot: relative and absolute');
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
