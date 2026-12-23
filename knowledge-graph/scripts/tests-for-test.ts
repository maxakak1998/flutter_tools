#!/usr/bin/env npx tsx
/**
 * test-load R-14, E-4: scripts/tests-for.ts names the test files that mention a source file.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { spawnSync } from 'child_process';
import { tmpdir } from 'os';
import { join } from 'path';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const pkg = join(import.meta.dirname, '..');
const tool = join(import.meta.dirname, 'tests-for.ts');
const tsx = import.meta.resolve('tsx'); // an absolute address: the scratch repository below has no node_modules
const run = (args: string[], cwd = pkg): { code: number | null; out: string; err: string } => {
  const r = spawnSync(process.execPath, ['--import', tsx, tool, ...args], { cwd, encoding: 'utf-8' });
  return { code: r.status, out: r.stdout, err: r.stderr };
};
// a path no file names, written from pieces so this test does not name it itself
const ghost = ['src', 'nev' + 'er-named-qzx', 'nothing-' + 'here.ts'].join('/');
const lineOf = (out: string, f: string): string => out.split('\n').find(l => l.startsWith(`${f}: `)) ?? '';

const a = run(['src/board/port-file.ts']);
assert(a.code === 0 && lineOf(a.out, 'src/board/port-file.ts').split(' ').includes('scripts/board-reader-test.ts'), 'a source file is matched through its folder: src/board/port-file.ts lists scripts/board-reader-test.ts', a.out);
const b = run(['src/pr/gate.ts']);
assert(b.code === 0 && lineOf(b.out, 'src/pr/gate.ts').split(' ').includes('scripts/pr-gate-test.ts'), 'a source file is matched through its own path with another extension: src/pr/gate.ts lists scripts/pr-gate-test.ts', b.out);
const c = run([ghost]);
assert(c.code === 0 && lineOf(c.out, ghost) === `${ghost}: none`, 'a file no test names prints `none`', c.out);
const d = run(['src/pr/gate.ts', ghost]);
assert(d.out.trim().split('\n').length === 2, 'one line per file, in the given order', d.out);

// E-4: no file and no change prints nothing and exits 0 (a scratch repository with one commit and no origin/main)
const scratch = mkdtempSync(join(tmpdir(), 'kg-tests-for-'));
try {
  const g = (...x: string[]): void => { spawnSync('git', ['-C', scratch, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...x], { encoding: 'utf-8' }); };
  g('init', '-q'); writeFileSync(join(scratch, 'a.txt'), 'x'); g('add', '.'); g('commit', '-q', '-m', 'init');
  const e = run([], scratch);
  assert(e.code === 0 && e.out === '', 'E-4: no file and no change: nothing printed, exit 0', `${e.code} ${JSON.stringify(e.out)} ${e.err.slice(-300)}`);
  const fresh = ['zz', 'fre' + 'sh-qzx'].join('-') + '.ts'; // written from pieces: no test names it
  writeFileSync(join(scratch, fresh), 'x');
  const f = run([], scratch);
  assert(f.code === 0 && f.out === `${fresh}: none\n`, 'a new uncommitted file is taken as a change', JSON.stringify(f.out));
} finally { rmSync(scratch, { recursive: true, force: true }); }

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
