#!/usr/bin/env npx tsx
/**
 * writeExe (scripts/fixtures/exe.ts): it writes an executable and runs it once; no test writes an executable by hand
 * (Epic knowle-p4knd8w, R-8).
 * Usage: npx tsx scripts/exe-helper-test.ts
 */
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { writeExe } from './fixtures/exe.js';

let passed = 0, failed = 0;
const assert = (ok: boolean, name: string, d?: string) => { if (ok) { console.error(`  ✅ ${name}`); passed++; } else { console.error(`  ❌ ${name}${d ? ` — ${d}` : ''}`); failed++; } };

const tmp = mkdtempSync(join(tmpdir(), 'kg-exe-'));
try {
  console.error('\n📋 R-8: the helper');
  const mark = join(tmp, 'ran.log');
  const p = writeExe(join(tmp, 'deep', 'bin', 'tool'), `#!/bin/sh\necho "$*" >> "${mark}"\n`);
  assert(existsSync(p) && (statSync(p).mode & 0o111) !== 0, 'the file exists and is executable (parent folders made)');
  assert(readFileSync(mark, 'utf-8') === '--version\n', 'it ran once, with --version, before returning');

  console.error('\n📋 R-8: no test writes an executable by hand');
  const here = new URL('.', import.meta.url).pathname;
  // pr-diff-hash-test chmods a tracked file to prove a mode change moves the diff hash: no executable is written there
  // the sync-visible tests restore the permissions of a folder they made read-only (no executable is written)
  // pr-sealed-validate-test makes a temporary folder read-only to prove a copy into it fails, and restores its permissions (no executable is written)
  const exempt = new Set(['exe-helper-test.ts', 'pr-diff-hash-test.ts', 'sync-visible-daemon-test.ts', 'sync-visible-test.ts', 'team-sync-visible-test.ts', 'pr-sealed-validate-test.ts']);
  const offenders = readdirSync(here).filter(f => f.endsWith('-test.ts') && !exempt.has(f)).filter(f => /chmodSync\(.*0o7|mode:\s*0o7/.test(readFileSync(join(here, f), 'utf-8')));
  assert(offenders.length === 0, 'no *-test.ts calls chmodSync(..., 0o7xx) or writes with mode 0o7xx', offenders.join(', '));
} finally { rmSync(tmp, { recursive: true, force: true }); }
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
