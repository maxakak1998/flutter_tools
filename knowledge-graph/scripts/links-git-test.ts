#!/usr/bin/env npx tsx
/**
 * KG links L2, the code kind (links spec 4.1, 9, 11 row links-git-test). Scratch git repositories,
 * no daemon, no Ollama, no host.
 *   Part A (task B1): links.* settings, defaults and the shared layer.
 *   Part B (task B2): the git reads: commits naming a ref (trailer rule after refs_only_since), ticket
 *     keys word-bounded, hunks, blame, --follow with "created or moved by", the size cache, shallow and
 *     not-a-repository.
 *   Part C (task B3): the code kind on one scenario: blame first, history fallback across a rename,
 *     split "moved by", generated file and sweep dropped, hub-only under the floor, feature first,
 *     uncommitted changes of the branch's bead.
 */
import { mkdtempSync, rmSync, realpathSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { spawnSync } from 'child_process';
import { LINKS_DEFAULTS, linksSettings } from '../src/links/config.js';
import { makeRepo, gitc, GIT_ENV } from './fixtures/pr-git.js';
import { runGit, gitState, commitsNaming, commitNamesRef, namesToken, ticketKeys, parseRemovedHunks, commitHunks, blameLines, followLog, commitSizes, filesOfCommits, readCommits, mergeBase, revList, branchHunks, branchFiles } from '../src/links/git-history.js';
import { codeKind, passFloors, whyOf } from '../src/links/related.js';
import type { BeadBrief } from '../src/links/bead-links.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

/** Commit everything with a fixed author and committer date (YYYY-MM-DD). */
function commitAt(root: string, date: string, message: string): string {
  gitc(root, 'add', '-A');
  const stamp = `${date}T10:00:00+00:00`;
  const r = spawnSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', message], {
    cwd: root, encoding: 'utf-8', env: { ...process.env, ...GIT_ENV, GIT_AUTHOR_DATE: stamp, GIT_COMMITTER_DATE: stamp },
  });
  if (r.status !== 0) throw new Error(`commit failed: ${r.stderr}`);
  return gitc(root, 'rev-parse', 'HEAD');
}
function put(root: string, rel: string, text: string): void {
  mkdirSync(join(root, rel, '..'), { recursive: true });
  writeFileSync(join(root, rel), text);
}

function partA(): void {
  console.error('\n📋 Part A: links.* settings (task B1)');
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'kg-links-git-a-')));
  const userFile = join(dir, 'user.json');
  try {
    const none = linksSettings(null, { userFile, env: {} });
    assert(JSON.stringify(none) === JSON.stringify(LINKS_DEFAULTS), 'no project: the built-in defaults');
    assert(LINKS_DEFAULTS.refs_only_since === '2026-12-10' && LINKS_DEFAULTS.sweep_files === 50 && LINKS_DEFAULTS.code_min_score === 3 && LINKS_DEFAULTS.code_relative_floor === 0.5 && LINKS_DEFAULTS.meaning_floor === 0.55 && LINKS_DEFAULTS.git_timeout_ms === 2000, 'the spec defaults');
    assert(LINKS_DEFAULTS.ignore_paths.join(',') === '.knowledge-graph/**,lib/generated/**,*.g.dart,*.freezed.dart', 'built-in ignore globs');
    mkdirSync(join(dir, '.knowledge-graph'), { recursive: true });
    writeFileSync(join(dir, '.knowledge-graph', 'settings.json'), JSON.stringify({ links: { sweep_files: 10, ignore_paths: ['tools/test_names.txt'], code_min_score: 'high' } }));
    const s = linksSettings(dir, { userFile, env: {} });
    assert(s.sweep_files === 10 && s.ignore_paths.join(',') === 'tools/test_names.txt', 'the shared layer overrides a key (a list replaces the list)');
    assert(s.code_min_score === 3, 'a value of the wrong type is ignored');
    writeFileSync(join(dir, '.knowledge-graph', 'settings.json'), '{ not json');
    assert(JSON.stringify(linksSettings(dir, { userFile, env: {} })) === JSON.stringify(LINKS_DEFAULTS), 'an unreadable settings file falls back to the defaults');
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

partA();
function partB(): void {
  console.error('\n📋 Part B: git reads (task B2)');
  const repo = makeRepo('kg-links-git-b-');
  const R = repo.root;
  try {
    put(R, 'a.dart', 'a\n'); const p1 = commitAt(R, '2026-03-01', 'feat: label\n\nBead kg-feat001 is in free text here.');
    put(R, 'b.dart', 'b\n'); const p2 = commitAt(R, '2026-07-01', 'fix: x\n\nrelated: kg-feat001');
    put(R, 'c.dart', 'c\n'); const p3 = commitAt(R, '2026-07-02', 'fix: y\n\nRefs: kg-feat001');
    put(R, 'd.dart', 'd\n'); const p4 = commitAt(R, '2026-03-05', 'feat(race): tote labels FT-1140');
    put(R, 'e.dart', 'e\n'); const p5 = commitAt(R, '2026-03-06', 'chore: FT-11401 cleanup');
    put(R, 'f.dart', 'f\n'); const p6 = commitAt(R, '2026-03-07', 'chore: not kg-feat0012 nor xkg-feat001');

    const named = commitsNaming(R, ['kg-feat001'], [], '2026-06-01');
    const shas = named.commits.map(c => c.sha);
    assert(named.ok && shas.includes(p1) && shas.includes(p3), 'route 1: free text before refs_only_since, a Refs: trailer after it', JSON.stringify(shas));
    assert(!shas.includes(p2), 'route 1: a ref in free text after refs_only_since does not count');
    assert(!shas.includes(p6), 'route 1: word-bounded (kg-feat0012 and xkg-feat001 are other tokens)');
    const keyed = commitsNaming(R, [], ['FT-1140'], '2026-06-01').commits.map(c => c.sha);
    assert(keyed.length === 1 && keyed[0] === p4 && !keyed.includes(p5), 'route 2: FT-1140 does not match a commit naming FT-11401', JSON.stringify(keyed));
    assert(namesToken('fixes FT-1140.', 'FT-1140') && !namesToken('FT-11401', 'FT-1140'), 'namesToken is word-bounded');
    const c3 = readCommits(R, [p3]).get(p3)!;
    assert(c3.refs.includes('kg-feat001') && c3.date === '2026-07-02' && c3.subject === 'fix: y' && commitNamesRef(c3, 'kg-feat001', '2026-06-01'), 'readCommits: trailer refs, committer date, subject');
    assert(JSON.stringify(ticketKeys('FT-1140 tote labels', 'ticket FT-1140; https://x/FT-1140', LINKS_DEFAULTS.ticket_pattern)) === JSON.stringify(['FT-1140']), 'ticket keys from title and source, deduplicated');

    const diff = ['diff --git a/x.dart b/x.dart', '--- a/x.dart', '+++ b/x.dart', '@@ -3,2 +3,2 @@', '-old', '+new', '@@ -10 +11,4 @@', '-one', '+four', '@@ -20,0 +25,2 @@', '+ins', '--- /dev/null', '+++ b/new.dart', '@@ -0,0 +1,3 @@', '+n'].join('\n');
    assert(JSON.stringify(parseRemovedHunks(diff)) === JSON.stringify([{ path: 'x.dart', start: 3, count: 2 }, { path: 'x.dart', start: 10, count: 1 }]), 'hunks: removed or changed lines only (pure inserts and new files left out)');

    put(R, 'g.dart', 'one\ntwo\nthree\n'); const g1 = commitAt(R, '2026-03-08', 'feat: g');
    put(R, 'g.dart', 'one\nTWO\nthree\n'); const g2 = commitAt(R, '2026-03-09', 'fix: g');
    const hs = commitHunks(R, g2)!;
    assert(hs.length === 1 && hs[0].path === 'g.dart' && hs[0].start === 2 && hs[0].count === 1, 'commitHunks of a commit', JSON.stringify(hs));
    const bl = blameLines(R, `${g2}^`, hs[0], null);
    assert(bl.get(g1) === 1 && bl.size === 1, 'blame on the parent names the commit that wrote the line', JSON.stringify([...bl]));
    assert(commitHunks(R, gitc(R, 'rev-list', '--max-parents=0', 'HEAD')) === null, 'a root commit has no parent to blame');

    gitc(R, 'mv', 'g.dart', 'h.dart'); const mv = commitAt(R, '2026-03-10', 'refactor: rename g');
    const fl = followLog(R, 'h.dart');
    assert(JSON.stringify(fl.shas) === JSON.stringify([mv, g2, g1]) && JSON.stringify(fl.movedBy) === JSON.stringify([mv]), '--follow crosses the rename; movedBy lists the rename commit, not the creator', JSON.stringify(fl));
    assert(JSON.stringify(filesOfCommits(R, [mv]).get(mv)) === JSON.stringify(['h.dart']), 'files of a commit (renames by their new path)');

    const cache = join(repo.tmp, 'kg', 'cache', 'commit-sizes.json');
    const sizes = commitSizes(R, cache);
    const total = Number(gitc(R, 'rev-list', '--count', '--no-merges', '--branches', '--remotes', '--tags'));
    assert(sizes.size === total && sizes.get(p1) === 1 && existsSync(cache), 'size cache: one entry per non-merge commit, written to disk', `${sizes.size} vs ${total}`);
    put(R, 'i.dart', 'i\n'); put(R, 'j.dart', 'j\n'); const p7 = commitAt(R, '2026-03-11', 'feat: two files');
    const again = commitSizes(R, cache);
    assert(again.size === total + 1 && again.get(p7) === 2 && JSON.parse(readFileSync(cache, 'utf-8')).tips.includes(p7), 'size cache: extended from the ref tips it last saw (an older-dated commit too)');

    gitc(R, 'checkout', '-q', '-b', 'hotfix/x');
    put(R, 'README.md', 'changed\n');
    const base = mergeBase(R, 'origin', 'main');
    assert(base === gitc(R, 'rev-parse', 'origin/main'), 'merge base with <remote>/<target>');
    assert(revList(R, `${base}..HEAD`).has(p7), 'revList of a range');
    assert(branchFiles(R, base!).includes('README.md') && branchHunks(R, base!).some(h => h.path === 'README.md'), 'the branch diff includes uncommitted changes');

    assert(gitState(R).ok && gitState(R).missing.length === 0, 'a full clone: nothing missing');
    const shallow = join(repo.tmp, 'shallow');
    gitc(repo.tmp, 'clone', '-q', '--depth', '1', `file://${R}`, shallow);
    const st = gitState(shallow);
    assert(st.ok && /^code: history starts at \d{4}-\d{2}-\d{2} \(shallow\); git fetch --unshallow$/.test(st.missing[0] ?? ''), 'a shallow clone is reported under missing', JSON.stringify(st));
    const plain = realpathSync(mkdtempSync(join(tmpdir(), 'kg-links-nogit-')));
    try {
      const ng = gitState(plain);
      assert(!ng.ok && ng.missing[0] === 'code: not a git repository', 'not a git repository');
    } finally { rmSync(plain, { recursive: true, force: true }); }
    const slow = runGit(R, ['log', '--all', '-p', '--follow', '--', 'h.dart'], 1);
    assert(!slow.ok && slow.timedOut, 'runGit honours its timeout (1 ms)');
  } finally { repo.cleanup(); }
}
partB();
function partC(): void {
  console.error('\n📋 Part C: the code kind on one scenario (task B3)');
  const repo = makeRepo('kg-links-git-c-');
  const R = repo.root;
  // Long lines: git blame -C needs >= 40 alphanumeric characters to recognise lines moved between files.
  const long = (i: number, tag = '') => `final labelLine${i} = "promotion label text number ${i} for the betslip widget${tag}";`;
  const label = (edit: Record<number, string> = {}, from = 1, to = 20) => Array.from({ length: to - from + 1 }, (_, k) => edit[from + k] ?? long(from + k)).join('\n') + '\n';
  const hub = (n: number) => Array.from({ length: n }, (_, k) => `entry ${k}`).join('\n') + '\n';
  let h = 0;
  const touchHub = () => put(R, 'tools/hub.txt', hub(++h));
  try {
    const fillers: string[] = [];
    for (let k = 1; k <= 30; k++) { put(R, `lib/filler_${k}.dart`, `// ${k}\n`); touchHub(); fillers.push(commitAt(R, '2026-01-10', `chore: filler ${k}`)); }
    put(R, 'lib/old_name.dart', 'class Banner {}\n'); touchHub(); const base0 = commitAt(R, '2026-01-15', 'chore: scaffold the banner');
    put(R, 'lib/old_name.dart', 'class Banner {\n  final slot = 1;\n}\n'); touchHub();
    const oldFeat = commitAt(R, '2026-02-01', 'feat(home): improve banner\n\nWhy: the banner slot must stay when the list is empty. More text.\n\nBead kg-old0001');
    put(R, 'lib/label.dart', label()); put(R, 'lib/label.g.dart', '// generated 1\n'); touchHub();
    const feat = commitAt(R, '2026-03-01', 'feat(betslip): promotion label\n\nBead: kg-feat001');
    gitc(R, 'mv', 'lib/old_name.dart', 'lib/banner.dart'); touchHub();
    const rename = commitAt(R, '2026-03-10', 'refactor: rename the banner file');
    put(R, 'lib/label.g.dart', '// generated 2\n'); touchHub(); const gen2 = commitAt(R, '2026-03-12', 'chore: regenerate');
    for (let k = 1; k <= 60; k++) put(R, `lib/sweep/s_${k}.dart`, `// s ${k}\n`);
    put(R, 'lib/label.dart', label({ 10: long(10, ' (sweep)') })); touchHub();
    const sweep = commitAt(R, '2026-03-15', 'refactor(arch): sweep 62 files');
    // The split: lines 11-20 move from label.dart to label_parts.dart.
    put(R, 'lib/label.dart', label({ 10: long(10, ' (sweep)') }, 1, 10)); put(R, 'lib/label_parts.dart', label({}, 11, 20)); touchHub();
    const split = commitAt(R, '2026-03-20', 'refactor: split the label file');

    // The fix: changes lines 3, 4 (FEAT) and 10 (SWEEP) of label.dart and line 15 of label_parts.dart (FEAT,
    // moved by the split); changes the generated file; inserts into banner.dart (a pure insert); appends to the hub.
    put(R, 'lib/label.dart', label({ 3: 'final orange = true;', 4: 'final pill = true;', 10: 'final tenth = 0;' }, 1, 10));
    put(R, 'lib/label_parts.dart', label({ 15: 'final fifteen = 0;' }, 11, 20));
    put(R, 'lib/label.g.dart', '// generated 3\n');
    put(R, 'lib/banner.dart', 'class Banner {\n  final slot = 1;\n  final keepWhenEmpty = true;\n}\n'); touchHub();
    const fix = commitAt(R, '2026-07-10', 'fix(betslip): promotion is an orange pill\n\nRefs: kg-fix0001');

    const beads: BeadBrief[] = [
      { ref: 'kg-fix0001', title: 'Betslip +x% shows as grey text', status: 'open', source: '', bead_links: [] },
      { ref: 'kg-feat001', title: 'Auto-apply price promotion', status: 'closed', source: '', bead_links: [] },
      { ref: 'kg-old0001', title: 'Banner slot', status: 'closed', source: '', bead_links: [] },
    ];
    const settings = { ...LINKS_DEFAULTS, refs_only_since: '2026-06-01', code_min_score: 1 };
    const cacheFile = join(repo.tmp, 'kg', 'cache', 'commit-sizes.json');
    const r = codeKind({ root: R, cacheFile, settings, beads, subjectRef: 'kg-fix0001', footprintRefs: ['kg-fix0001'], footprintKeys: [], branchBase: null, paths: [], commit: null });
    const short = (s: string) => s.slice(0, 9);
    const allCommits = [...r.links.flatMap(l => l.evidence.map(e => e.commit)), ...r.commits_without_bead.map(c => c.commit)];
    assert(r.footprint_commits === 1 && r.missing.length === 0, 'footprint: the one commit with the trailer', JSON.stringify(r.missing));
    assert(r.links[0]?.ref === 'kg-feat001' && r.links[0].basis === 'blame', 'the feature ranks first, found by blame', JSON.stringify(r.links.map(l => [l.ref, l.basis, l.score])));
    assert((r.links[0]?.score ?? 0) >= 3, 'blame counts lines 3, 4 and the split line 15 for the feature', String(r.links[0]?.score));
    const old = r.links.find(l => l.ref === 'kg-old0001');
    assert(!!old && old.basis === 'history' && old.evidence.some(e => e.commit === short(oldFeat) && (e.files ?? []).some(f => f.file === 'lib/banner.dart')), 'a pure insert falls back to file history, across the rename', JSON.stringify(old));
    assert(old?.evidence.find(e => e.commit === short(oldFeat))?.why === 'the banner slot must stay when the list is empty.', 'evidence carries the first sentence after Why:');
    assert(r.moved_by.some(m => m.file === 'lib/label_parts.dart' && m.commit === split), 'the split commit is moved_by for the split-off file', JSON.stringify(r.moved_by));
    assert(r.moved_by.some(m => m.file === 'lib/banner.dart' && m.commit === rename) && !r.moved_by.some(m => m.commit === base0 || m.commit === feat), 'a rename commit is moved_by and the creator is not', JSON.stringify(r.moved_by));
    assert(!r.commits_without_bead.some(c => c.commit === short(split) && c.basis === 'blame'), 'blame of the split lines goes to the commit that wrote them, not the split');
    assert(!allCommits.includes(short(sweep)), 'the sweep is dropped');
    assert(!allCommits.includes(short(gen2)), 'the generated file is dropped');
    assert(!allCommits.includes(short(fix)), "the bead's own commit is never a candidate");
    assert(!fillers.some(f => allCommits.includes(short(f))), 'hub-only commits score under the absolute floor');
    assert(!allCommits.includes(short(rename)) && r.moved_by.some(m => m.commit === rename), 'a rename commit is shown as moved by, not scored as a candidate');
    assert(passFloors(1.4, 3, { code_min_score: 1, code_relative_floor: 0.5 }) === false && passFloors(1.6, 3, { code_min_score: 1, code_relative_floor: 0.5 }) === true && passFloors(0.9, 1, { code_min_score: 1, code_relative_floor: 0.5 }) === false, 'floors: relative (half the best) and absolute');
    assert(whyOf('fix: x\n\nWhy: first. second.') === 'first.' && whyOf('fix: x') === null, 'whyOf');

    // --commit: the same fix as the subject, no bead needed
    const byCommit = codeKind({ root: R, cacheFile, settings, beads, subjectRef: null, footprintRefs: [], footprintKeys: [], branchBase: null, paths: [], commit: fix });
    assert(byCommit.links[0]?.ref === 'kg-feat001', '--commit: the same answer from the commit');
    // --path: the banner file
    const byPath = codeKind({ root: R, cacheFile, settings: { ...settings, code_min_score: 0 }, beads, subjectRef: null, footprintRefs: [], footprintKeys: [], branchBase: null, paths: ['lib/banner.dart'], commit: null });
    assert(byPath.links.some(l => l.ref === 'kg-old0001'), '--path: the beads whose commits touched the path');

    // Route 3: the branch's bead with only uncommitted changes
    gitc(R, 'checkout', '-q', '-b', 'hotfix/label');
    put(R, 'lib/label.dart', label({ 3: 'final orange = true;', 4: 'final pill = true;', 5: 'final five = 0;', 10: 'final tenth = 0;' }, 1, 10));
    const hot = codeKind({ root: R, cacheFile, settings, beads: [...beads, { ref: 'kg-hot0001', title: 'label line five', status: 'open', source: '', bead_links: [] }], subjectRef: 'kg-hot0001', footprintRefs: ['kg-hot0001'], footprintKeys: [], branchBase: gitc(R, 'rev-parse', 'HEAD'), paths: [], commit: null });
    assert(hot.footprint_commits === 0 && hot.links[0]?.ref === 'kg-feat001' && hot.links[0].basis === 'blame', 'uncommitted changes join the footprint of the branch bead', JSON.stringify(hot.links.map(l => [l.ref, l.basis])));
  } finally { repo.cleanup(); }
}
partC();
function partD(): void {
  console.error('\n📋 Part D: review fixes (MED-3, MED-4, LOW-a, LOW-b, LOW-c)');
  const base = { cacheFile: '', beads: [] as BeadBrief[], subjectRef: null, footprintRefs: [] as string[], footprintKeys: [] as string[], branchBase: null, paths: [] as string[], commit: null as string | null };
  const settings = { ...LINKS_DEFAULTS, code_min_score: 0, code_relative_floor: 0 };
  // LOW-b: a path with a space (git ends the --- line with a TAB) and a quoted path.
  const hunkDiff = ['diff --git a/my file.dart b/my file.dart', '--- a/my file.dart\t', '+++ b/my file.dart\t', '@@ -2 +2 @@', '-x', '+y', 'diff --git "a/q\\"t.dart" "b/q\\"t.dart"', '--- "a/q\\"t.dart"', '+++ "b/q\\"t.dart"', '@@ -4 +4 @@', '-x', '+y'].join('\n');
  const hh = parseRemovedHunks(hunkDiff);
  assert(hh.length === 2 && hh[0].path === 'my file.dart' && hh[1].path === 'q"t.dart', 'hunks: a trailing TAB is stripped and a quoted path is unquoted', JSON.stringify(hh));

  const repo = makeRepo('kg-links-git-d-');
  const R = repo.root;
  const cacheFile = join(repo.tmp, 'kg', 'cache', 'commit-sizes.json');
  try {
    // A file with a space in its name: blame of its changed line reaches the commit that wrote it.
    put(R, 'my file.dart', 'one\ntwo\nthree\n'); const w1 = commitAt(R, '2026-03-01', 'feat: spaced file');
    put(R, 'my file.dart', 'one\nTWO\nthree\n'); const w2 = commitAt(R, '2026-03-02', 'fix: spaced file');
    const sp = codeKind({ ...base, root: R, cacheFile, settings, commit: w2 });
    assert(sp.commits_without_bead.some(c => c.basis === 'blame' && c.commit === w1.slice(0, 9)), 'blame works on a path with a space', JSON.stringify(sp.commits_without_bead));

    // MED-4: a short sha is resolved first, so the footprint commit is not its own candidate.
    const viaShort = codeKind({ ...base, root: R, cacheFile, settings, commit: w2.slice(0, 7) });
    assert(viaShort.footprint_commits === 1 && !viaShort.commits_without_bead.some(c => c.commit === w2.slice(0, 9)) && viaShort.commits_without_bead.some(c => c.commit === w1.slice(0, 9)), '--commit with a short sha: not listed as its own candidate', JSON.stringify(viaShort.commits_without_bead));
    const bad = codeKind({ ...base, root: R, cacheFile, settings, commit: 'deadbee' });
    assert(bad.missing.some(m => /commit deadbee not found/.test(m)), '--commit with an unknown sha is reported under missing', JSON.stringify(bad.missing));

    // MED-3: caps, time budget, footprint sweep.
    put(R, 'lib/m1.dart', '0\n'); const m0 = commitAt(R, '2026-03-02', 'feat: first file');
    for (let k = 1; k <= 4; k++) { put(R, `lib/m${k}.dart`, `${k}\n`); }
    const m1 = commitAt(R, '2026-03-03', 'feat: four files');
    for (let k = 1; k <= 4; k++) { put(R, `lib/m${k}.dart`, `${k}${k}\n`); }
    const m2 = commitAt(R, '2026-03-04', 'fix: four files');
    const capF = codeKind({ ...base, root: R, cacheFile, settings, commit: m2, maxFiles: 2 });
    assert(capF.missing.includes('code: partial (file cap)'), 'a file cap stops the history pass and says so', JSON.stringify(capF.missing));
    const capH = codeKind({ ...base, root: R, cacheFile, settings, commit: m2, maxHunks: 1 });
    assert(capH.missing.includes('code: partial (hunk cap)'), 'a hunk cap stops the blame pass and says so', JSON.stringify(capH.missing));
    const slow = codeKind({ ...base, root: R, cacheFile, settings, commit: m2, budgetMs: 0 });
    assert(slow.missing.includes('code: partial (time budget)'), 'an exhausted time budget is reported under missing', JSON.stringify(slow.missing));
    const swept = codeKind({ ...base, root: R, cacheFile, settings: { ...settings, sweep_files: 3 }, commit: m2 });
    const full = codeKind({ ...base, root: R, cacheFile, settings, commit: m2 });
    assert(full.commits_without_bead.some(c => c.commit === m0.slice(0, 9)) && !swept.commits_without_bead.some(c => c.commit === m0.slice(0, 9)) && swept.missing.some(m => /footprint commit.*skipped/.test(m)), 'a footprint commit over sweep_files is skipped (no blame, no history) and reported', JSON.stringify([swept.commits_without_bead, swept.missing]));
    assert(!full.missing.some(m => /partial/.test(m)), 'defaults: no partial line on a small repository', JSON.stringify(full.missing));

    // LOW-c: an abbreviated sha in .git-blame-ignore-revs makes git blame fail: reported, not swallowed.
    writeFileSync(join(R, '.git-blame-ignore-revs'), `${w1.slice(0, 7)}\n`);
    const ig = codeKind({ ...base, root: R, cacheFile, settings, commit: w2 });
    assert(ig.missing.some(m => /^code: blame failed/.test(m)), 'a blame failure is reported under missing', JSON.stringify(ig.missing));
  } finally { repo.cleanup(); }

  // LOW-a: the size pass fails: commitSizes says so, and codeKind turns it into a missing line.
  const plain = realpathSync(mkdtempSync(join(tmpdir(), 'kg-links-git-e-')));
  try {
    const status = { ok: true };
    commitSizes(plain, join(plain, 'c.json'), status);
    assert(status.ok === false, 'commitSizes reports a failed pass through its status argument');
  } finally { rmSync(plain, { recursive: true, force: true }); }
}
partD();
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
