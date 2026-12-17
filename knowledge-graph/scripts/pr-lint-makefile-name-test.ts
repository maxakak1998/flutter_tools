#!/usr/bin/env npx tsx
/**
 * X4 reads the makefile the way GNU make does. See pr-lint-proof-test.ts for the other X4 cases.
 */
import { writeFileSync, mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { makeGoodPacketCopy, withRefs } from './fixtures/pr-fixture.js';
import { mkdirSync } from 'fs';
import { commitAll, gitc, makeRepo } from './fixtures/pr-git.js';
import { makefileAtRev } from '../src/pr/lint.js';
import { assert, lint, finish } from './fixtures/pr-lint-helpers.js';

// X4 reads the makefile the way GNU make does at the head: GNUmakefile, then makefile, then Makefile (first one tracked)
{
  const check = async (name: string, files: Record<string, string>, argv: string[], expectViolation: boolean, reasonRe?: RegExp, untracked: Record<string, string> = {}, expectInfo = false) => {
    const g = await makeGoodPacketCopy();
    try {
      await g.capture(['EV-1', 'EV-2', 'EV-3', 'EV-4', 'EV-5'], argv, true); await g.resync();
      // drop any tracked makefile first, so the tracked names are exactly the ones under test (also on a case-insensitive disk)
      for (const n of ['GNUmakefile', 'makefile', 'Makefile']) gitc(g.root, 'rm', '-q', '-f', '--ignore-unmatch', n);
      // the names go into the git index directly: on a case-insensitive disk `makefile` and `Makefile` are one file there
      const blobDir = mkdtempSync(join(tmpdir(), 'kg-x4-blob-'));
      for (const [n, text] of Object.entries(files)) {
        writeFileSync(join(blobDir, 'blob'), text);
        gitc(g.root, 'update-index', '--add', '--cacheinfo', `100644,${gitc(g.root, 'hash-object', '-w', join(blobDir, 'blob'))},${n}`);
      }
      rmSync(blobDir, { recursive: true, force: true });
      gitc(g.root, 'commit', '-q', '--allow-empty', '-m', withRefs('makefile names', g.beadRef));
      // files on disk that git does not track: X4 must ignore them
      for (const [n, text] of Object.entries(untracked)) writeFileSync(join(g.root, n), text);
      const r = await lint(g);
      // the good packet also records `make gate`, so every makefile here holds `gate:` and only the `arch` run is judged
      const x4 = r.violations.filter(v => v.rule === 'X4' && v.reason.includes('"arch"'));
      assert(expectViolation ? x4.length > 0 : x4.length === 0, `X4 makefile names: ${name}`, r.lines.join('; '));
      if (expectInfo) assert(r.info.some(l => l.startsWith('info: X4') && l.includes('make arch') || l.startsWith('info: X4') && l.includes(argv.join(' '))), `X4 makefile names: ${name} gives an info line`, r.info.join('; '));
      if (reasonRe) assert(x4.some(v => reasonRe.test(v.reason)), `X4 makefile names: ${name} names the file it read`, x4.map(v => v.reason).join('; '));
    } finally { g.cleanup(); }
  };
  await check('a tracked lowercase makefile holds the target', { makefile: 'gate:\narch:\n\t@echo\n' }, ['make', 'arch'], false);
  await check('a tracked GNUmakefile holds the target', { GNUmakefile: 'gate:\narch:\n\t@echo\n' }, ['make', 'arch'], false);
  await check('GNUmakefile wins over makefile and Makefile', { GNUmakefile: 'gate:\nonly:\n\t@echo\n', makefile: 'gate:\narch:\n\t@echo\n', Makefile: 'gate:\narch:\n\t@echo\n' }, ['make', 'arch'], true, /^GNUmakefile has no target "arch"$/);
  await check('makefile wins over Makefile', { makefile: 'gate:\nonly:\n\t@echo\n', Makefile: 'gate:\narch:\n\t@echo\n' }, ['make', 'arch'], true, /^makefile has no target "arch"$/);
  await check('a missing target names the Makefile it read', { Makefile: 'gate:\n\t@echo\n' }, ['make', 'arch'], true, /^Makefile has no target "arch"$/);
  await check('no tracked makefile says so', {}, ['make', 'arch'], true, /^no makefile is tracked at the head, so no target "arch"$/);
  await check('an include in the lowercase makefile is not decided', { makefile: 'include other.mk\ngate:\n' }, ['make', 'arch'], false);  // the order between makefile and Makefile: the target only in `makefile`, so a Makefile-first lookup would fail
  await check('makefile is read before Makefile', { makefile: 'gate:\narch:\n\t@echo\n', Makefile: 'gate:\n\t@echo\n' }, ['make', 'arch'], false);
  // include and -C are decided on whichever file was read
  await check('GNUmakefile holding include Makefile is not decided', { GNUmakefile: 'include Makefile\n', Makefile: 'gate:\narch:\n\t@echo\n' }, ['make', 'arch'], false);
  await check('make -C on a tracked lowercase makefile is not decided', { makefile: 'gate:\n\t@echo\n' }, ['make', '-C', '.', 'arch'], false, undefined, {}, true);
  await check('make -f with no tracked makefile is not decided', {}, ['make', '-f', 'build.mk', 'arch'], false, undefined, {}, true);
  // only tracked names count: files that exist on disk but are not tracked are ignored
  await check('an untracked makefile on disk is ignored', {}, ['make', 'arch'], true, /^no makefile is tracked at the head, so no target "arch"$/, { makefile: 'arch:\n\t@echo\n', GNUmakefile: 'arch:\n\t@echo\n' });
  await check('an untracked GNUmakefile does not hide the tracked makefile target', { makefile: 'gate:\narch:\n\t@echo\n' }, ['make', 'arch'], false, undefined, { GNUmakefile: 'gate:\n' });
  await check('a tracked makefile is not found as Makefile', { makefile: 'gate:\n\t@echo\n' }, ['make', 'arch'], true, /^makefile has no target "arch"$/);
}

// BR-5: the lookup starts in the project folder and falls back to the top of the repository, name by name
{
  const repo = makeRepo('kg-x4-mk-');
  try {
    const sub = join(repo.root, 'pkg');
    mkdirSync(sub);
    writeFileSync(join(repo.root, 'makefile'), 'top:\n');
    commitAll(repo.root, 'top makefile');
    let m = makefileAtRev(sub, 'HEAD');
    assert(m?.name === 'makefile' && m.text === 'top:\n', 'BR-5: a makefile tracked only at the top is found from the project folder', JSON.stringify(m));
    writeFileSync(join(sub, 'Makefile'), 'sub:\n');
    commitAll(repo.root, 'sub Makefile');
    m = makefileAtRev(sub, 'HEAD');
    assert(m?.name === 'Makefile' && m.text === 'sub:\n', 'BR-5: all three names are tried in the project folder before the top is tried', JSON.stringify(m));
    writeFileSync(join(sub, 'GNUmakefile'), 'gnu:\n');
    commitAll(repo.root, 'sub GNUmakefile');
    m = makefileAtRev(sub, 'HEAD');
    assert(m?.name === 'GNUmakefile' && m.text === 'gnu:\n', 'BR-5: a makefile in the project folder wins when it comes first in the order', JSON.stringify(m));
    assert(makefileAtRev(repo.root, 'HEAD')?.name === 'makefile', 'BR-5: a run from the top reads the top makefile, not the one in the other subfolder');
  } finally { repo.cleanup(); }
}

finish();
