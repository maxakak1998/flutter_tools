#!/usr/bin/env npx tsx
/** scripts/run-tests.sh (EV-4): one PASS or FAIL line per file, every file runs, exit 1 when one failed. */
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const REPO = fileURLToPath(new globalThis.URL('..', import.meta.url));
const PASS = 'scripts/fixtures/runner-pass.ts';
const FAIL = 'scripts/fixtures/runner-fail.ts';
const run = (files: string[]) => {
  const r = spawnSync('bash', ['scripts/run-tests.sh', ...files], { cwd: REPO, encoding: 'utf-8' });
  const lines = (r.stdout ?? '').split('\n').filter(l => /^(PASS|FAIL) /.test(l));
  return { status: r.status, lines, all: `${r.stdout}${r.stderr}` };
};

// the failing file first: the runner must not stop at it
const both = run([FAIL, PASS]);
assert(both.lines.length === 2, 'one PASS or FAIL line per file (two files, two lines)', both.all);
assert(/^FAIL scripts\/fixtures\/runner-fail\.ts \d+s$/.test(both.lines[0] ?? ''), 'the failing file prints FAIL <file> <seconds>s', both.lines[0]);
assert(/^PASS scripts\/fixtures\/runner-pass\.ts \d+s$/.test(both.lines[1] ?? ''), 'the file after the failing one still runs and prints PASS <file> <seconds>s', both.lines[1]);
assert(both.status === 1, 'exit 1 when one file failed', String(both.status));

const one = run([PASS]);
assert(one.status === 0 && one.lines.length === 1 && one.lines[0].startsWith('PASS '), 'the passing file alone: PASS and exit 0', one.all);

// a file argument is relative to the folder the runner is started from, not to the repository
const other = spawnSync('bash', ['../run-tests.sh', 'runner-pass.ts'], { cwd: `${REPO}scripts/fixtures`, encoding: 'utf-8' });
assert(other.status === 0 && /^PASS runner-pass\.ts \d+s$/m.test(other.stdout ?? ''), 'a relative file argument from another folder runs', `${other.status} ${other.stdout}${other.stderr}`);

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
