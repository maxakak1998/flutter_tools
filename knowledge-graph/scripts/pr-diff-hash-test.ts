#!/usr/bin/env npx tsx
/** Diff hash (spec 7.5, tests of 14.3), canonical JSON (7.4), dirty check (9.2). Scratch repos only. */
import { writeFileSync, mkdirSync, chmodSync, renameSync } from 'fs';
import { join } from 'path';
import { makeRepo, gitc, commitAll, numbered } from './fixtures/pr-git.js';
import { canonicalJson, diffHash, diffHashAsync, git, normalizeDiff, isDirty, changedPaths, shortHash, sha256Hex } from '../src/pr/diff-hash.js';
import { discoverProject } from '../src/project.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const h = (root: string, opts: { base?: string; head?: string } = {}) => diffHash(root, 'origin', 'main', opts).hash;

// --- pure parts
assert(canonicalJson({ b: 1, a: [2, { d: 'x', c: null }] }) === '{"a":[2,{"c":null,"d":"x"}],"b":1}', 'canonicalJson sorts keys at every level, keeps array order');
assert(canonicalJson(JSON.parse('{ "b" : 1,\n "a":2 }')) === canonicalJson({ a: 2, b: 1 }), 'canonicalJson ignores key order and spacing');
assert(sha256Hex('') === 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', 'sha256Hex of the empty text');
assert(shortHash('sha256:0123456789abcdef') === '0123456789ab', 'shortHash keeps 12 digits');
const raw = [
  'diff --git a/f.txt b/f.txt', 'index 1111111..2222222 100644', '--- a/f.txt', '+++ b/f.txt',
  '@@ -9,3 +9,3 @@ line 8', ' line 9', '-line 10', '+changed', ' line 11',
  'diff --git a/b.bin b/b.bin', 'index 3333333..4444444 100644', 'Binary files a/b.bin and b/b.bin differ', '',
].join('\n');
const norm = normalizeDiff(raw);
assert(!norm.includes('index ') && norm.includes('\n@@ line 8\n') && !/@@ -\d/.test(norm), 'normalizeDiff drops index lines and the line numbers of every hunk header, keeps the function context', norm);
assert(norm.includes('binary 4444444') && !norm.includes('Binary files'), 'normalizeDiff replaces a binary index pair by the new blob id', norm);

// --- 1. stable across a real rebase over a target that changed a line 2 lines from the hunk
{
  const r = makeRepo();
  try {
    writeFileSync(join(r.root, 'f.txt'), numbered(20)); commitAll(r.root, 'f'); gitc(r.root, 'push', '-q', 'origin', 'main');
    gitc(r.root, 'checkout', '-q', '-b', 'feat');
    writeFileSync(join(r.root, 'f.txt'), numbered(20, { 10: 'feature' })); const before = commitAll(r.root, 'feat');
    const h1 = h(r.root);
    gitc(r.root, 'checkout', '-q', 'main');
    writeFileSync(join(r.root, 'f.txt'), numbered(20, { 12: 'main moved' })); commitAll(r.root, 'main'); gitc(r.root, 'push', '-q', 'origin', 'main');
    gitc(r.root, 'checkout', '-q', 'feat'); gitc(r.root, 'rebase', '-q', 'origin/main');
    const after = gitc(r.root, 'rev-parse', 'HEAD');
    assert(before !== after, '1: the rebase changed the commit id');
    assert(h(r.root) === h1, '1: diff hash equal before and after the rebase');

    // 3. a stale LOCAL main does not change the hash (base is origin/main)
    gitc(r.root, 'branch', '-f', 'main', 'main~1');
    assert(h(r.root) === h1, '3: stale local main, hash still equal (remote-tracking base)');
    assert(h(r.root, { base: 'main' }) !== h1, '3: with the stale local main as base the hash differs');

    // 8. the same hash from a subfolder: callers pass the PROJECT root found from the subfolder
    mkdirSync(join(r.root, 'lib'), { recursive: true });
    writeFileSync(join(r.root, 'lib', 'keep.txt'), 'k\n');
    mkdirSync(join(r.root, '.knowledge-graph'), { recursive: true });
    writeFileSync(join(r.root, '.knowledge-graph', 'config.json'), '{"project_id":"x"}');
    commitAll(r.root, 'kg project');
    const fromRoot = h(r.root);
    const found = discoverProject(join(r.root, 'lib'));
    assert(found?.projectDir === r.root && h(found.projectDir) === fromRoot, '8: computed from lib/ through discoverProject equals the root hash');
  } finally { r.cleanup(); }
}

// --- 2. a branch and its clean squash merge into a target that moved on
{
  const r = makeRepo();
  try {
    writeFileSync(join(r.root, 'f.txt'), numbered(30)); writeFileSync(join(r.root, 'g.txt'), 'g\n');
    commitAll(r.root, 'base'); gitc(r.root, 'push', '-q', 'origin', 'main');
    gitc(r.root, 'branch', 'env'); gitc(r.root, 'push', '-q', 'origin', 'env');
    gitc(r.root, 'checkout', '-q', '-b', 'hotfix/x', 'env');
    writeFileSync(join(r.root, 'f.txt'), numbered(30, { 15: 'fix' })); commitAll(r.root, 'fix');
    const hot = diffHash(r.root, 'origin', 'env').hash;
    gitc(r.root, 'checkout', '-q', 'main');
    writeFileSync(join(r.root, 'g.txt'), 'g moved\n'); writeFileSync(join(r.root, 'f.txt'), numbered(30, { 5: 'far', 25: 'far' }));
    commitAll(r.root, 'main moves'); gitc(r.root, 'push', '-q', 'origin', 'main');
    gitc(r.root, 'checkout', '-q', '-b', 'fix/x', 'main'); gitc(r.root, 'merge', '-q', '--squash', 'hotfix/x'); commitAll(r.root, 'squash');
    assert(h(r.root) === hot, '2: squash merge into a moved target keeps the hotfix diff hash');
  } finally { r.cleanup(); }
}

// --- 4-7 content sensitivity, KG data paths, policy files; dirty check; changed paths
{
  const r = makeRepo();
  try {
    writeFileSync(join(r.root, 'a.txt'), 'a()\nb()\nc()\nd()\n'); writeFileSync(join(r.root, 'bin.dat'), Buffer.from([0, 1, 2]));
    writeFileSync(join(r.root, 'm.sh'), 'echo\n'); commitAll(r.root, 'base'); gitc(r.root, 'push', '-q', 'origin', 'main');
    gitc(r.root, 'checkout', '-q', '-b', 'p1');
    writeFileSync(join(r.root, 'a.txt'), 'a()\nx()\nb()\nc()\nd()\n'); commitAll(r.root, 'x after a');
    const p1 = h(r.root);
    gitc(r.root, 'checkout', '-q', '-b', 'p2', 'main');
    writeFileSync(join(r.root, 'a.txt'), 'a()\nb()\nc()\nx()\nd()\n'); commitAll(r.root, 'x after c');
    assert(h(r.root) !== p1, '4: the same line added in two places gives two hashes');

    const changes: Array<[string, () => void]> = [
      ['text edit', () => writeFileSync(join(r.root, 'a.txt'), 'a()\nb()\nc()\nx()\nd()\ne()\n')],
      ['binary edit', () => writeFileSync(join(r.root, 'bin.dat'), Buffer.from([0, 1, 3]))],
      ['rename', () => renameSync(join(r.root, 'm.sh'), join(r.root, 'n.sh'))],
      ['mode change', () => chmodSync(join(r.root, 'a.txt'), 0o755)],
    ];
    let prev = h(r.root);
    for (const [name, apply] of changes) {
      apply(); commitAll(r.root, name);
      const now = h(r.root);
      assert(now !== prev, `5: a ${name} changes the hash`);
      prev = now;
    }
    for (const d of ['sync', 'attachments', 'reports', 'packets']) {
      mkdirSync(join(r.root, '.knowledge-graph', d), { recursive: true });
      writeFileSync(join(r.root, '.knowledge-graph', d, 'c.json'), `{"d":"${d}"}`);
      commitAll(r.root, `kg ${d}`);
      assert(h(r.root) === prev, `6: a commit under .knowledge-graph/${d}/ leaves the hash unchanged`);
    }
    writeFileSync(join(r.root, '.knowledge-graph', 'settings.json'), '{"pr":{}}'); commitAll(r.root, 'settings');
    const s = h(r.root);
    assert(s !== prev, '7: a commit of .knowledge-graph/settings.json changes the hash');
    mkdirSync(join(r.root, '.knowledge-graph', 'pr-templates'), { recursive: true });
    writeFileSync(join(r.root, '.knowledge-graph', 'pr-templates', 'set.json'), '{}'); commitAll(r.root, 'templates');
    assert(h(r.root) !== s, '7: a commit under .knowledge-graph/pr-templates/ changes the hash');

    assert(!isDirty(r.root), 'dirty: a clean tree is not dirty');
    mkdirSync(join(r.root, '.knowledge-graph', 'state'), { recursive: true });
    writeFileSync(join(r.root, '.knowledge-graph', 'state', 'x.json'), '{}');
    writeFileSync(join(r.root, '.knowledge-graph', 'sync', 'c.json'), '{"edited":true}');
    assert(!isDirty(r.root), 'dirty: changes only under KG data paths do not count');
    writeFileSync(join(r.root, 'new.txt'), 'untracked\n');
    assert(isDirty(r.root), 'dirty: an untracked file outside the KG data paths counts');
    const range = diffHash(r.root, 'origin', 'main').range;
    const paths = changedPaths(r.root, range.base, range.head);
    assert(paths.includes('a.txt') && !paths.some(p => p.includes('.knowledge-graph/sync')), 'changedPaths lists code paths, leaves out KG data paths', paths.join(','));
  } finally { r.cleanup(); }
}

// --- 10. the hash covers the own lines and where they sit (function context), not the line numbers (BR-5, E-3)
{
  const r = makeRepo();
  try {
    const fn = (body: string[]): string => ['function f() {', ...body.map(l => `  ${l}`), '}', 'function g() {', '  z', '}', ''].join('\n');
    writeFileSync(join(r.root, 'f.ts'), fn(['a', 'b', 'c', 'd'])); commitAll(r.root, 'base'); gitc(r.root, 'push', '-q', 'origin', 'main');
    gitc(r.root, 'checkout', '-q', '-b', 'own');
    writeFileSync(join(r.root, 'f.ts'), fn(['a', 'b', 'X', 'c', 'd'])); writeFileSync(join(r.root, 'g.ts'), 'g\n'); commitAll(r.root, 'own lines');
    const before = h(r.root);
    gitc(r.root, 'checkout', '-q', 'main');
    writeFileSync(join(r.root, 'f.ts'), ['// a header', '// of three', '// lines', fn(['a', 'b', 'M', 'c', 'd'])].join('\n')); writeFileSync(join(r.root, 'other.txt'), 'o\n'); commitAll(r.root, 'main moves'); gitc(r.root, 'push', '-q', 'origin', 'main');
    gitc(r.root, 'checkout', '-q', 'own');
    try { gitc(r.root, 'rebase', '-q', 'origin/main'); } catch { /* the conflict is the case */ }
    writeFileSync(join(r.root, 'f.ts'), ['// a header', '// of three', '// lines', fn(['a', 'b', 'M', 'X', 'c', 'd'])].join('\n'));
    gitc(r.root, 'add', '-A'); gitc(r.root, '-c', 'core.editor=true', 'rebase', '--continue');
    assert(h(r.root) === before, '10/E-3: main\'s line beside ours and shifted line numbers keep the hash');
    writeFileSync(join(r.root, 'f.ts'), ['// a header', '// of three', '// lines', fn(['a', 'b', 'M', 'Y', 'c', 'd'])].join('\n')); commitAll(r.root, 'edit own line');
    assert(h(r.root) !== before, '10/E-3: editing our own line changes the hash');
  } finally { r.cleanup(); }
}

// --- 11. the same line added in two different functions of one file: two hashes (position kept without line numbers)
{
  const r = makeRepo();
  try {
    const src = (inF: string[], inG: string[]): string => ['function f() {', '  a', ...inF, '  b', '}', 'function g() {', '  c', ...inG, '  d', '}', ''].join('\n');
    writeFileSync(join(r.root, 'm.ts'), src([], [])); commitAll(r.root, 'base'); gitc(r.root, 'push', '-q', 'origin', 'main');
    gitc(r.root, 'checkout', '-q', '-b', 'in-f');
    writeFileSync(join(r.root, 'm.ts'), src(['  x'], [])); commitAll(r.root, 'x in f');
    const inF = h(r.root);
    gitc(r.root, 'checkout', '-q', '-b', 'in-g', 'main');
    writeFileSync(join(r.root, 'm.ts'), src([], ['  x'])); commitAll(r.root, 'x in g');
    assert(h(r.root) !== inF, '11: the same line added in two functions of one file gives two hashes');
  } finally { r.cleanup(); }
}

// --- empty diff
{
  const r = makeRepo();
  try {
    gitc(r.root, 'checkout', '-q', '-b', 'empty');
    const d = diffHash(r.root, 'origin', 'main');
    assert(d.empty && d.hash === `sha256:${sha256Hex('')}`, 'empty diff: empty flag and the hash of the empty text');
  } finally { r.cleanup(); }
}

// MED-3: the hash does not depend on per-user git config
{
  const r = makeRepo();
  try {
    mkdirSync(join(r.root, 'sub'), { recursive: true });
    writeFileSync(join(r.root, 'sub', 'f.txt'), numbered(20)); commitAll(r.root, 'f'); gitc(r.root, 'push', '-q', 'origin', 'main');
    gitc(r.root, 'checkout', '-q', '-b', 'feat');
    writeFileSync(join(r.root, 'sub', 'f.txt'), numbered(20, { 10: 'feature' })); commitAll(r.root, 'feat');
    const plain = h(r.root);
    gitc(r.root, 'config', 'diff.noprefix', 'true');
    assert(h(r.root) === plain, 'MED-3: diff.noprefix does not change the hash');
    gitc(r.root, 'config', 'diff.mnemonicPrefix', 'true');
    assert(h(r.root) === plain, 'MED-3: diff.mnemonicPrefix does not change the hash');
    gitc(r.root, 'config', 'diff.relative', 'true');
    assert(h(r.root) === plain, 'MED-3: diff.relative does not change the hash');
    gitc(r.root, 'config', 'diff.interHunkContext', '5');
    assert(h(r.root) === plain, 'MED-3: diff.interHunkContext does not change the hash');
  } finally { r.cleanup(); }
}

// --- 9. stacked target (BR-7, E-8): the local target branch when it holds the remote one or the remote ref is missing
{
  const r = makeRepo();
  try {
    const range = (target: string, opts: { base?: string } = {}) => diffHash(r.root, 'origin', target, opts);
    const sha = (ref: string) => gitc(r.root, 'rev-parse', ref);
    gitc(r.root, 'checkout', '-q', '-b', 'stack-base');
    writeFileSync(join(r.root, 'base.txt'), 'base\n'); commitAll(r.root, 'base work');
    gitc(r.root, 'checkout', '-q', '-b', 'stack-top');
    writeFileSync(join(r.root, 'top.txt'), 'top\n'); commitAll(r.root, 'top work');
    // R-7: the target is an unpushed local branch (no origin/stack-base): its own commits only
    const d = range('stack-base');
    assert(d.range.targetRef === 'stack-base' && d.range.base === sha('stack-base') && !d.empty, '9: an unpushed local target is used (the remote ref is missing)', JSON.stringify(d.range));
    assert(changedPaths(r.root, d.range.base, d.range.head).join() === 'top.txt', '9: the stacked change lists only the top branch\'s own file');
    assert(gitc(r.root, 'log', '--format=%s', `${d.range.base}..${d.range.head}`) === 'top work', '9: the commit list (rule B5\'s range) holds only the branch\'s own commits');
    // E-8: local target missing -> the remote one, as today
    gitc(r.root, 'checkout', '-q', 'stack-top');
    gitc(r.root, 'branch', '-q', '-D', 'main');
    assert(range('main').range.targetRef === 'origin/main', 'E-8: the local target missing: origin/main as today');
    gitc(r.root, 'branch', '-q', 'main', 'origin/main');
    assert(range('main').range.targetRef === 'origin/main', 'E-8: local at the same commit as the remote ref: origin/main as today');
    assert(range('main').hash === range('main', { base: 'origin/main' }).hash, 'E-8: the same commit gives an equal hash either way');
    // local ahead of the remote: local
    gitc(r.root, 'checkout', '-q', 'main');
    writeFileSync(join(r.root, 'ahead.txt'), 'a\n'); commitAll(r.root, 'ahead on local main');
    gitc(r.root, 'checkout', '-q', '-b', 'on-ahead');
    writeFileSync(join(r.root, 'own.txt'), 'o\n'); commitAll(r.root, 'own');
    assert(range('main').range.targetRef === 'main' && changedPaths(r.root, range('main').range.base, 'HEAD').join() === 'own.txt', 'E-8: local ahead of origin/main: the local branch, own commits only');
    assert(range('main', { base: 'origin/main' }).range.targetRef === 'origin/main', 'E-8: --base still wins');
    // diverged: remote as today
    gitc(r.root, 'checkout', '-q', 'main'); gitc(r.root, 'reset', '-q', '--hard', 'origin/main');
    writeFileSync(join(r.root, 'remote-side.txt'), 'r\n'); commitAll(r.root, 'remote side'); gitc(r.root, 'push', '-q', 'origin', 'main');
    gitc(r.root, 'reset', '-q', '--hard', 'HEAD~1');
    writeFileSync(join(r.root, 'local-side.txt'), 'l\n'); commitAll(r.root, 'local side');
    gitc(r.root, 'checkout', '-q', 'stack-top');
    assert(range('main').range.targetRef === 'origin/main', 'E-8: local and remote diverged: origin/main as today');
  } finally { r.cleanup(); }
}

// --- 12. R-8 (Epic knowle-g6sa315): diffHashAsync with a runner over git() gives what diffHash gives, in each target-ref case
async function parity(): Promise<void> {
  const r = makeRepo();
  try {
    const calls: string[][] = [];
    const run = async (args: string[]) => git(r.root, args);
    const same = async (name: string, opts: { base?: string; head?: string } = {}, target = 'main'): Promise<void> => {
      const a = diffHash(r.root, 'origin', target, opts);
      const b = await diffHashAsync(async args => { calls.push(args); return run(args); }, 'origin', target, opts);
      assert(JSON.stringify([a.hash, a.short, a.empty, a.range]) === JSON.stringify([b.hash, b.short, b.empty, b.range]), `12: ${name}: the same hash, short, empty and range`, `${a.hash} ${b.hash}`);
    };
    gitc(r.root, 'checkout', '-q', '-b', 'feat');
    writeFileSync(join(r.root, 'x.txt'), 'x\n'); commitAll(r.root, 'feat');
    await same('remote-only target (no local main ahead)');
    assert(calls.some(c => c[0] === 'rev-parse') && calls.some(c => c.includes('diff')), '12: the runner saw the rev-parse and diff steps');
    await same('an explicit base', { base: 'origin/main' });
    await same('an explicit head', { head: 'feat' });
    gitc(r.root, 'checkout', '-q', 'main');
    writeFileSync(join(r.root, 'ahead.txt'), 'a\n'); commitAll(r.root, 'local main ahead');
    gitc(r.root, 'checkout', '-q', '-b', 'on-ahead');
    writeFileSync(join(r.root, 'own.txt'), 'o\n'); commitAll(r.root, 'own');
    await same('a local target ahead of the remote');
    gitc(r.root, 'checkout', '-q', 'main'); gitc(r.root, 'reset', '-q', '--hard', 'origin/main');
    writeFileSync(join(r.root, 'remote-side.txt'), 'r\n'); commitAll(r.root, 'remote side'); gitc(r.root, 'push', '-q', 'origin', 'main');
    gitc(r.root, 'reset', '-q', '--hard', 'HEAD~1');
    writeFileSync(join(r.root, 'local-side.txt'), 'l\n'); commitAll(r.root, 'local side');
    gitc(r.root, 'checkout', '-q', 'feat');
    await same('local and remote diverged');
    let syncErr = ''; let asyncErr = '';
    try { diffHash(r.root, 'origin', 'main', { head: 'no-such-branch' }); } catch (e) { syncErr = (e as Error).message; }
    try { await diffHashAsync(run, 'origin', 'main', { head: 'no-such-branch' }); } catch (e) { asyncErr = (e as Error).message; }
    assert(syncErr !== '' && syncErr === asyncErr, '12: a head that does not exist: both throw the same error', `${syncErr} | ${asyncErr}`);
  } finally { r.cleanup(); }
}
await parity();

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
