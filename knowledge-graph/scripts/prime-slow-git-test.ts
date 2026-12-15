#!/usr/bin/env npx tsx
/**
 * The local-only packets warning does not depend on machine speed (Epic knowle-p4knd8w, dogfood item 35, R-12).
 * Cause, proven: `packetsIgnoreWarning` killed `git check-ignore` after 500 ms and then said nothing, so the same repository
 * gave the warning on a quiet machine and no line on a loaded one (4 of 40 calls, median call 250 ms, 2026-12-15).
 * A git that needs 1.5 s must give the same answer as a fast one.
 * Usage: npx tsx scripts/prime-slow-git-test.ts
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { spawnSync } from 'child_process';
import { writeExe } from './fixtures/exe.js';

let passed = 0, failed = 0;
const assert = (ok: boolean, name: string, d?: string) => { if (ok) { console.error(`  ✅ ${name}`); passed++; } else { console.error(`  ❌ ${name}${d ? ` — ${d}` : ''}`); failed++; } };

const tmp = mkdtempSync(join(tmpdir(), 'kg-slowgit-'));
try {
  const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf-8' }).stdout.trim();
  const repo = join(tmp, 'repo');
  mkdirSync(join(repo, '.knowledge-graph'), { recursive: true });
  spawnSync(real, ['init', '-q', repo]);
  writeFileSync(join(repo, '.gitignore'), 'node_modules/\n');
  process.env.KG_GIT = writeExe(join(tmp, 'slowgit'), `#!/bin/sh\n[ "$1" = --version ] && exit 0\nsleep 1.5\nexec ${real} "$@"\n`);
  const { packetsIgnoreWarning, PACKETS_NOT_IGNORED_LINE } = await import('../src/project.js');
  console.error('\n📋 item 35: a slow git gives the same answer');
  assert(packetsIgnoreWarning(repo) === PACKETS_NOT_IGNORED_LINE, 'a repository without the ignore line: the warning, although git needs 1.5 s');
  writeFileSync(join(repo, '.gitignore'), '.knowledge-graph/packets/\n');
  assert(packetsIgnoreWarning(repo) === null, 'a repository with the ignore line: no warning, although git needs 1.5 s');
} finally { rmSync(tmp, { recursive: true, force: true }); }
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
