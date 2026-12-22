#!/usr/bin/env npx tsx
/**
 * build-stamp: `writeStamp` (E-11) and `ownCommit` (R-10) of src/build-stamp.ts, and the build script that ends with it (R-1).
 * Run: npx tsx scripts/build-stamp-test.ts
 */
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { gitc } from './fixtures/pr-git.js';
import { distSha256, ownCommit, readStamp, writeStamp, qualify } from '../src/build-stamp.js';

const ROOT = new URL('..', import.meta.url).pathname;
let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const scratch = (): string => realpathSync(mkdtempSync(join(tmpdir(), 'kg-build-stamp-')));
const put = (p: string, text: string): void => { mkdirSync(join(p, '..'), { recursive: true }); writeFileSync(p, text); };

console.error('build-stamp-test');
const repo = scratch();
const plain = scratch(); // outside git
try {
  gitc(repo, 'init', '-q', '-b', 'main');
  put(join(repo, 'src', 'a.ts'), 'export const a = 1;\n');
  put(join(repo, 'package.json'), '{"name":"knowledge-graph-mcp"}\n');
  put(join(repo, 'docs', 'x.md'), 'x\n');
  put(join(repo, '.gitignore'), 'dist/\n');
  put(join(repo, 'dist', 'cli.js'), '// built\n');
  put(join(repo, 'dist', 'util', 'b.js'), '// helper\n');
  gitc(repo, 'add', '-A'); gitc(repo, 'commit', '-q', '-m', 'init');
  const head = gitc(repo, 'rev-parse', 'HEAD');

  console.error('\n📋 E-11: the stamp');
  let s = writeStamp(repo);
  assert(s.commit === head && s.inputs_clean === true && /^[0-9a-f]{64}$/.test(s.dist_sha256) && s.schema === 'kg-build-stamp/1', 'a clean repo: the commit, inputs_clean true, a sha256 of dist', JSON.stringify(s));
  assert(JSON.stringify(readStamp(repo)) === JSON.stringify(s), 'readStamp reads back what writeStamp wrote');
  put(join(repo, 'src', 'a.ts'), 'export const a = 2;\n');
  assert(writeStamp(repo).inputs_clean === false, 'an edited tracked file under src/: inputs_clean false');
  gitc(repo, 'checkout', '-q', '--', 'src/a.ts');
  put(join(repo, 'src', 'new.ts'), 'export const n = 1;\n');
  assert(writeStamp(repo).inputs_clean === false, 'an untracked file under src/: inputs_clean false');
  rmSync(join(repo, 'src', 'new.ts'));
  put(join(repo, 'docs', 'x.md'), 'edited\n');
  assert(writeStamp(repo).inputs_clean === true, 'an edited docs/x.md only: inputs_clean stays true');
  gitc(repo, 'checkout', '-q', '--', 'docs/x.md');
  const base = writeStamp(repo).dist_sha256;
  put(join(repo, 'dist', 'util', 'b.js'), '// changed\n');
  assert(writeStamp(repo).dist_sha256 !== base, 'dist_sha256 changes when a dist file changes');
  put(join(repo, 'dist', 'util', 'b.js'), '// helper\n');
  const before = distSha256(join(repo, 'dist'));
  put(join(repo, 'dist', 'build-stamp.json'), '{"anything":"else"}\n');
  assert(distSha256(join(repo, 'dist')) === before && before === base, 'dist_sha256 does not change when only build-stamp.json changes');

  put(join(plain, 'src', 'a.ts'), 'x\n'); put(join(plain, 'dist', 'cli.js'), '//\n');
  s = writeStamp(plain);
  assert(s.commit === null && s.inputs_clean === false, 'a folder outside git: commit null (and nothing to call clean)', JSON.stringify(s));

  console.error('\n📋 R-10: ownCommit');
  const own = (record: unknown, stamp?: unknown): string => {
    const d = scratch(); mkdirSync(join(d, 'dist'));
    if (record !== undefined) writeFileSync(join(d, '.install-source.json'), JSON.stringify(record));
    if (stamp !== undefined) writeFileSync(join(d, 'dist', 'build-stamp.json'), JSON.stringify(stamp));
    return d;
  };
  const dirs: string[] = [];
  const mk = (r: unknown, st?: unknown): string => { const d = own(r, st); dirs.push(d); return d; };
  const rem = { form: 'remote', repo: 'r', ref: 'main', kind: 'branch', commit: 'c0ffee1' };
  assert(JSON.stringify(ownCommit(mk(rem))) === '{"ok":true,"commit":"c0ffee1"}', 'a remote install record gives its commit');
  assert(JSON.stringify(ownCommit(mk({ form: 'local', folder: '/x', commit: 'abc1234', dirty: false }))) === '{"ok":true,"commit":"abc1234"}', 'a local install record with dirty false gives its commit');
  const dirty = ownCommit(mk({ form: 'local', folder: '/x', commit: 'abc1234', dirty: true }));
  assert(!dirty.ok && dirty.why === 'the installed kg was installed from a folder with uncommitted changes', 'a local install record with dirty true is unusable, with its why', JSON.stringify(dirty));
  const stampOnly = ownCommit(mk(undefined, { schema: 'kg-build-stamp/1', commit: 'beef123', inputs_clean: true, dist_sha256: '0' }));
  assert(stampOnly.ok && stampOnly.commit === 'beef123', 'no install record: the clean own stamp gives the commit', JSON.stringify(stampOnly));
  const unclean = ownCommit(mk(undefined, { schema: 'kg-build-stamp/1', commit: 'beef123', inputs_clean: false, dist_sha256: '0' }));
  const nothing = ownCommit(mk(undefined));
  assert(!unclean.ok && !nothing.ok && nothing.why === 'the installed kg does not know its own commit', 'an unclean stamp or no stamp: unusable, "does not know its own commit"', JSON.stringify([unclean, nothing]));
  // a forged KG_INSTALL_SOURCE_FILE is never read
  const forged = join(scratch(), 'forged.json'); writeFileSync(forged, JSON.stringify(rem));
  const was = process.env.KG_INSTALL_SOURCE_FILE; process.env.KG_INSTALL_SOURCE_FILE = forged;
  try { assert(!ownCommit(mk(undefined)).ok, 'KG_INSTALL_SOURCE_FILE is never read'); } finally { if (was === undefined) delete process.env.KG_INSTALL_SOURCE_FILE; else process.env.KG_INSTALL_SOURCE_FILE = was; }

  console.error('\n📋 qualify: the cheap cases (the hand-off cases are in pr-newer-build-test)');
  assert(JSON.stringify(qualify(plain, { ok: true, commit: head })) === '{"ok":false,"why":null}', 'a folder without the kg package name is no candidate');
  writeStamp(repo);
  const same = qualify(repo, { ok: true, commit: head });
  assert(!same.ok && /same commit/.test(same.why ?? ''), 'a folder whose own commit equals its HEAD does not qualify', JSON.stringify(same));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });

  console.error('\n📋 R-1: the build script');
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf-8'));
  assert(String(pkg.scripts.build).trim().endsWith('node dist/build-stamp.js'), 'the package.json build script ends with `node dist/build-stamp.js`', pkg.scripts.build);
} finally { rmSync(repo, { recursive: true, force: true }); rmSync(plain, { recursive: true, force: true }); }
console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
