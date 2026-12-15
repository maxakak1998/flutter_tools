#!/usr/bin/env npx tsx
/**
 * X1 reads a `file:` citation at a revision (Epic knowle-p4knd8w, R-6, E-6): a path under the KG project folder first, then
 * a path from the repository top (a project in a sub-folder cites `.github/workflows/...`). Never a path outside the repository.
 * Usage: npx tsx scripts/pr-citation-outside-test.ts
 */
import { mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import { makeRepo, commitAll } from './fixtures/pr-git.js';
import { fileAtRev } from '../src/pr/lint.js';

let passed = 0, failed = 0;
const assert = (ok: boolean, name: string, d?: string) => { if (ok) { console.error(`  ✅ ${name}`); passed++; } else { console.error(`  ❌ ${name}${d ? ` — ${d}` : ''}`); failed++; } };

const r = makeRepo('kg-cite-');
try {
  const proj = join(r.root, 'proj');
  mkdirSync(join(proj, 'src'), { recursive: true });
  mkdirSync(join(r.root, '.github', 'workflows'), { recursive: true });
  writeFileSync(join(proj, 'src', 'a.ts'), 'a\n');
  writeFileSync(join(r.root, '.github', 'workflows', 'ci.yml'), 'name: ci\n');
  writeFileSync(join(r.tmp, 'outside.txt'), 'x\n');
  commitAll(r.root, 'files');
  console.error('\n📋 R-6: a citation outside the KG project folder');
  assert(fileAtRev(proj, 'src/a.ts', 'HEAD') === 'a\n', 'a path under the project folder is read as before');
  assert(fileAtRev(proj, '.github/workflows/ci.yml', 'HEAD') === 'name: ci\n', 'R-6: a repository file outside the project folder is read from the repository top');
  assert(fileAtRev(proj, '.github/workflows/none.yml', 'HEAD') === null, 'E-6: a missing repository file is still missing');
  assert(fileAtRev(proj, '../outside.txt', 'HEAD') === null && fileAtRev(proj, '../../outside.txt', 'HEAD') === null, 'E-6: a path outside the repository is never read');
} finally { r.cleanup(); }
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
