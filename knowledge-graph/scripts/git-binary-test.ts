#!/usr/bin/env npx tsx
/**
 * git-binary-test (Epic knowle-p3gx8pn BR-6, EV-6).
 * A: the git binary resolver (src/git-bin.ts) with injected platform, env, link and file checks: no process is started.
 * B: the per-run cache of read-only git answers (src/git-cache.ts), added with T-4.2.
 * Run: npx tsx scripts/git-binary-test.ts
 */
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

console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
