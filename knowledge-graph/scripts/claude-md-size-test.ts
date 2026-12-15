#!/usr/bin/env npx tsx
/**
 * CLAUDE.md size guard (Epic knowle-mnfpi7c, R-4): the package CLAUDE.md is loaded into every session, so it stays at
 * or under CLAUDE_MD_LIMIT characters; detail goes to docs/ or a path-scoped rule in .claude/rules/. The file is found
 * from this test file, so the test works from any working folder. Pure: no daemon, no Ollama.
 */
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { spawnSync } from 'child_process';

const CLAUDE_MD_LIMIT = 30000;

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

/** null when the file is within the limit, else the failure message naming its size and the limit. */
function sizeProblem(path: string, limit: number): string | null {
  const size = readFileSync(path, 'utf-8').length;
  return size <= limit
    ? null
    : `CLAUDE.md holds ${size} characters, over the limit of ${limit}: move detail to docs/ or a rule in .claude/rules/`;
}

const pkg = join(import.meta.dirname, '..');
const real = join(pkg, 'CLAUDE.md');

const problem = sizeProblem(real, CLAUDE_MD_LIMIT);
assert(problem === null, `CLAUDE.md is within ${CLAUDE_MD_LIMIT} characters`, problem ?? undefined);

const tmp = mkdtempSync(join(tmpdir(), 'claude-md-size-'));
try {
  const over = join(tmp, 'CLAUDE.md');
  writeFileSync(over, 'x'.repeat(CLAUDE_MD_LIMIT + 1));
  const msg = sizeProblem(over, CLAUDE_MD_LIMIT);
  assert(msg !== null && msg.includes(String(CLAUDE_MD_LIMIT + 1)) && msg.includes(`limit of ${CLAUDE_MD_LIMIT}`), 'a file over the limit fails with its size and the limit', msg ?? 'no failure');
  writeFileSync(over, 'x'.repeat(CLAUDE_MD_LIMIT));
  assert(sizeProblem(over, CLAUDE_MD_LIMIT) === null, 'a file exactly at the limit passes');

  // E-3: run this very file from another working folder; it must still find the package CLAUDE.md
  if (!process.argv.includes('--inner')) {
    const r = spawnSync(join(pkg, 'node_modules', '.bin', 'tsx'), [join(pkg, 'scripts', 'claude-md-size-test.ts'), '--inner'], { cwd: tmp, encoding: 'utf-8' });
    assert(/Results: \d+ passed, \d+ failed/.test(r.stderr) && !/Error:/.test(r.stderr), 'runs from another working folder and finds CLAUDE.md', r.stderr.slice(-200));
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
