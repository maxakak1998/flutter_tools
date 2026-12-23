#!/usr/bin/env npx tsx
/**
 * Test-only helper (test-load R-14): which test files name a source file. `npx tsx scripts/tests-for.ts [FILE...]` prints one line per file,
 * `<file>: <test files>` or `<file>: none`. With no FILE it takes the files this branch changed against origin/main plus the uncommitted and
 * new ones (paths relative to the package folder). A test file is listed when its text holds the file's path with or without its extension
 * (`src/pr/gate.ts` matches `../src/pr/gate.js`), the file's folder path (`src/board`), or the folder's parts quoted side by side (`'src', 'board'`).
 * A deleted file is searched by its name like any other. No file and no change prints nothing. Exit 0. It reads files; it runs no test.
 */
import { readdirSync, readFileSync } from 'fs';
import { spawnSync } from 'child_process';
import { dirname, join } from 'path';

const scripts = import.meta.dirname;
const tests = readdirSync(scripts).filter(n => n.endsWith('-test.ts')).sort().map(n => ({ name: `scripts/${n}`, text: readFileSync(join(scripts, n), 'utf-8') }));

const git = (args: string[]): string[] => {
  const r = spawnSync('git', args, { encoding: 'utf-8' });
  return r.status === 0 ? r.stdout.split('\n').filter(Boolean) : []; // no origin/main or not a repository: nothing changed
};
const changed = (): string[] => [...new Set([
  ...git(['diff', '--name-only', '--relative', 'origin/main...HEAD']),
  ...git(['diff', '--name-only', '--relative', 'HEAD']),
  ...git(['ls-files', '--others', '--exclude-standard']),
])];

export function testsFor(file: string): string[] {
  const base = file.replace(/\.[^./]+$/, '');
  const dir = dirname(file);
  const parts = dir === '.' ? [] : dir.split('/');
  const quoted = parts.length ? new RegExp(parts.map(p => `'${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}'`).join(",\\s*")) : null;
  return tests.filter(t => t.name !== file && (t.text.includes(base) || (parts.length > 0 && (t.text.includes(dir) || quoted!.test(t.text))))).map(t => t.name);
}

const files = process.argv.slice(2).length ? process.argv.slice(2) : changed();
for (const f of files) {
  const found = testsFor(f);
  console.log(`${f}: ${found.length ? found.join(' ') : 'none'}`);
}
