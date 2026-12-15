#!/usr/bin/env npx tsx
/**
 * git-binary-test (Epic knowle-p3gx8pn BR-6, EV-6).
 * A: the git binary resolver (src/git-bin.ts) with injected platform, env, link and file checks: no process is started.
 * B: the per-run cache of read-only git answers (src/git-cache.ts), added with T-4.2.
 * Run: npx tsx scripts/git-binary-test.ts
 */
import { chmodSync, readFileSync, writeFileSync, mkdtempSync, rmSync, existsSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { commitAll, makeRepo } from './fixtures/pr-git.js';
import { cacheable, withGitCache } from '../src/git-cache.js';
import { git, gitOk } from '../src/pr/diff-hash.js';
import { FALLBACK_DEVELOPER_DIRS, resolveGit, SHIM_GIT, XCODE_SELECT_LINK, type GitBinDeps } from '../src/git-bin.js';

let passed = 0; let failed = 0;
function assert(c: boolean, name: string, detail?: string): void {
  if (c) { console.error(`  ok   ${name}`); passed++; } else { console.error(`  FAIL ${name}${detail ? ` -- ${detail}` : ''}`); failed++; }
}

const DEV = '/Applications/Xcode.app/Contents/Developer';
const REAL = `${DEV}/usr/bin/git`;

/** A fake machine: `files` are the executable paths, `link` the xcode-select link target (null = missing). */
function deps(o: { platform?: string; env?: Record<string, string>; files: string[]; link?: string | null }): GitBinDeps {
  return {
    platform: o.platform ?? 'darwin',
    env: { PATH: '/usr/bin:/bin', ...(o.env ?? {}) },
    readlink: (p) => (p === XCODE_SELECT_LINK ? (o.link ?? null) : null),
    isExecutable: (p) => o.files.includes(p),
  };
}

console.error('\n[Part A] the resolver');
assert(resolveGit(deps({ files: [SHIM_GIT, REAL], link: DEV })) === REAL, 'a developer folder behind the link: its usr/bin/git');
assert(resolveGit(deps({ files: [SHIM_GIT, '/x/usr/bin/git', REAL], link: DEV, env: { DEVELOPER_DIR: '/x' } })) === '/x/usr/bin/git', 'DEVELOPER_DIR wins over the link');
assert(resolveGit(deps({ files: [SHIM_GIT], link: DEV })) === 'git', 'the link points at a folder with no git (stale link): plain git (E-5)');
assert(resolveGit(deps({ files: [SHIM_GIT, REAL], link: DEV, env: { DEVELOPER_DIR: '/nowhere' } })) === 'git', 'DEVELOPER_DIR without a git: plain git, no second guess (E-5)');
assert(resolveGit(deps({ files: [SHIM_GIT, REAL], link: null })) === REAL, 'no link: the Xcode folder is tried');
assert(resolveGit(deps({ files: [SHIM_GIT, `${FALLBACK_DEVELOPER_DIRS[1]}/usr/bin/git`], link: null })) === `${FALLBACK_DEVELOPER_DIRS[1]}/usr/bin/git`, 'no link, no Xcode: the command line tools folder');
assert(resolveGit(deps({ files: [SHIM_GIT], link: null })) === 'git', 'no link and no developer folder: plain git (E-5)');
assert(resolveGit(deps({ platform: 'linux', files: [SHIM_GIT, REAL], link: DEV })) === 'git', 'Linux: plain git (E-5)');
assert(resolveGit(deps({ files: [REAL], link: DEV })) === 'git', 'no git on PATH at all: plain git');
assert(resolveGit(deps({ files: ['/fake/git', SHIM_GIT, REAL], link: DEV, env: { PATH: '/fake:/usr/bin' } })) === 'git', 'a fake git first on PATH is kept (plain git finds it)');
assert(resolveGit(deps({ files: ['/opt/homebrew/bin/git', SHIM_GIT, REAL], link: DEV, env: { PATH: '/opt/homebrew/bin:/usr/bin' } })) === 'git', 'Homebrew git first on PATH is kept');
assert(resolveGit(deps({ files: ['/fake/git', SHIM_GIT, REAL], link: DEV, env: { PATH: '/fake:/usr/bin', KG_GIT: '/my/git' } })) === '/my/git', 'KG_GIT overrides');

console.error('\n[Part B] the per-run cache');
// KG_GIT points at a wrapper that logs one line per process start, then runs the real git.
const tmp = mkdtempSync(join(tmpdir(), 'kg-git-binary-'));
const logFile = join(tmp, 'calls.log');
const wrapper = join(tmp, 'git-spy.sh');
writeFileSync(wrapper, `#!/bin/sh\necho "$*" >> "${logFile}"\nexec git "$@"\n`);
chmodSync(wrapper, 0o755);
process.env.KG_GIT = wrapper;
const calls = (): string[] => (existsSync(logFile) ? readFileSync(logFile, 'utf-8').split('\n').filter(Boolean) : []);
const reset = (): void => { writeFileSync(logFile, ''); };
const repo = makeRepo('kg-git-binary-repo-');
try {
  assert(cacheable(['rev-parse', 'HEAD']) && cacheable(['-c', 'core.quotepath=off', 'log', '--format=%h', 'a..b']) && cacheable(['show', 'abc:f']), 'read-only commands are cacheable');
  assert(!cacheable(['status', '--porcelain']) && !cacheable(['commit', '-m', 'x']) && !cacheable(['add', '-A']) && !cacheable(['update-ref', 'x', 'y']) && !cacheable(['push']) && !cacheable(['ls-files']) && !cacheable(['check-ignore', 'x']), 'status, writers, ls-files and check-ignore are never cached');
  assert(!cacheable(['diff']) && !cacheable(['diff', '--cached']) && cacheable(['diff', 'a..b']), 'a bare or cached diff is not cacheable, a range diff is');

  reset();
  git(repo.root, ['rev-parse', 'HEAD']); git(repo.root, ['rev-parse', 'HEAD']);
  assert(calls().length === 2, 'outside a run every call starts a process', String(calls().length));

  reset();
  withGitCache(() => {
    for (let i = 0; i < 4; i++) git(repo.root, ['rev-parse', 'HEAD']);
    git(repo.root, ['rev-parse', '--show-toplevel']);
    for (let i = 0; i < 3; i++) git(repo.root, ['status', '--porcelain']);
    for (let i = 0; i < 2; i++) git(repo.root, ['rev-parse', '--verify', '-q', 'refs/heads/nope^{commit}']);
  });
  const inRun = calls();
  assert(inRun.filter(l => l.includes('rev-parse HEAD')).length === 1, 'one process per distinct question within a run');
  assert(inRun.filter(l => l.includes('status')).length === 3, 'status is asked every time');
  assert(inRun.filter(l => l.includes('refs/heads/nope')).length === 1, 'a failing answer (status 1) is cached too');

  reset();
  const a = withGitCache(() => git(repo.root, ['rev-parse', 'HEAD']).stdout.trim());
  assert(calls().length === 1, 'first run: one process');
  writeFileSync(join(repo.root, 'next.txt'), 'x\n');
  const sha2 = commitAll(repo.root, 'second');
  reset();
  const b = withGitCache(() => git(repo.root, ['rev-parse', 'HEAD']).stdout.trim());
  assert(calls().length === 1 && a !== b && b === sha2, 'a second run asks again and sees the commit made between the runs (E-6)', `${a} ${b} ${sha2}`);

  reset();
  withGitCache(() => { git(repo.root, ['rev-parse', 'HEAD']); withGitCache(() => git(repo.root, ['rev-parse', 'HEAD'])); });
  assert(calls().length === 1, 'a nested run joins the outer one');

  reset();
  await withGitCache(async () => { git(repo.root, ['rev-parse', 'HEAD']); await new Promise(r => setTimeout(r, 5)); gitOk(repo.root, ['rev-parse', 'HEAD']); });
  assert(calls().length === 1, 'the scope survives an await');

  reset();
  withGitCache(() => { git(repo.root, ['rev-parse', 'HEAD'], 5000); git(repo.root, ['rev-parse', 'HEAD'], 5000); });
  assert(calls().length === 2, 'a call with a timeout is never cached (a timeout is not an answer)');
} finally {
  repo.cleanup(); rmSync(tmp, { recursive: true, force: true });
}

console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
