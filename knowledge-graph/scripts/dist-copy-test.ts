#!/usr/bin/env npx tsx
/**
 * copyDist (Epic knowle-frcnol9, R-7): a scratch copy of a repository's `dist` is a real folder even when the repository's
 * `dist` is a link to another build, so a test that replaces or deletes the copy's board page never touches that build.
 * Usage: npx tsx scripts/dist-copy-test.ts
 */
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { copyDist } from './fixtures/dist-copy.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const scripts = dirname(fileURLToPath(import.meta.url));
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'kg-dist-copy-')));
let copyDir = '';
try {
  // a repository folder whose `dist` is a link to a build folder elsewhere
  const build = join(tmp, 'other-build');
  mkdirSync(join(build, 'board'), { recursive: true });
  writeFileSync(join(build, 'board', 'board.html'), '<html>the build\'s page</html>');
  writeFileSync(join(build, 'cli.js'), '// a cli\n');
  const repo = join(tmp, 'repo');
  mkdirSync(join(repo, 'node_modules'), { recursive: true });
  writeFileSync(join(repo, 'package.json'), '{}');
  symlinkSync(build, join(repo, 'dist'));

  console.error('\n== E-15: a linked dist is copied as a real folder ==');
  const c = copyDist(repo);
  copyDir = c.dir;
  assert(!lstatSync(join(c.dir, 'dist')).isSymbolicLink() && lstatSync(join(c.dir, 'dist')).isDirectory(), 'the copy\'s dist is a real folder, not a link');
  assert(readFileSync(c.page, 'utf-8').includes('the build\'s page'), 'the copy holds the page of the build');
  rmSync(c.page, { force: true });
  assert(existsSync(join(build, 'board', 'board.html')), 'removing the copy\'s page leaves the build folder\'s page in place');

  console.error('\n== E-16: board-server-test uses copyDist ==');
  const src = readFileSync(join(scripts, 'board-server-test.ts'), 'utf-8');
  assert(/import \{ copyDist \} from '\.\/fixtures\/dist-copy(\.js)?'/.test(src) && !/\bcpSync\(/.test(src), 'it imports copyDist and holds no cpSync call of its own');
} finally {
  rmSync(tmp, { recursive: true, force: true });
  if (copyDir) rmSync(copyDir, { recursive: true, force: true });
}

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
