#!/usr/bin/env npx tsx
/** scripts/run-tests.sh (EV-4): one PASS or FAIL line per file, every file runs, exit 1 when one failed. */
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { tempDir } from './fixtures/test-cleanup.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const LOGS = tempDir('kg-run-tests-logs-'); // run-tests.sh keeps its logs folder in TMPDIR: give it one that goes away with this test
const ENV = { ...process.env, TMPDIR: LOGS };
const REPO = fileURLToPath(new globalThis.URL('..', import.meta.url));
const PASS = 'scripts/fixtures/runner-pass.ts';
const FAIL = 'scripts/fixtures/runner-fail.ts';
const run = (files: string[]) => {
  const r = spawnSync('bash', ['scripts/run-tests.sh', ...files], { cwd: REPO, encoding: 'utf-8', env: ENV });
  const lines = (r.stdout ?? '').split('\n').filter(l => /^(PASS|FAIL) /.test(l));
  return { status: r.status, lines, all: `${r.stdout}${r.stderr}` };
};

// the failing file first: the runner must not stop at it
const both = run([FAIL, PASS]);
assert(both.lines.length === 2, 'one PASS or FAIL line per file (two files, two lines)', both.all);
assert(/^FAIL scripts\/fixtures\/runner-fail\.ts \d+s$/.test(both.lines[0] ?? ''), 'the failing file prints FAIL <file> <seconds>s', both.lines[0]);
assert(/^PASS scripts\/fixtures\/runner-pass\.ts \d+s$/.test(both.lines[1] ?? ''), 'the file after the failing one still runs and prints PASS <file> <seconds>s', both.lines[1]);
assert(both.status === 1, 'exit 1 when one file failed', String(both.status));

// R-5 (evidence-flow): after a FAIL line the runner prints the last 80 lines of that file's log, each indented by 4 spaces; a PASS file prints none
const LONG = 'scripts/fixtures/runner-fail-long.ts';
const two = run([FAIL, LONG, PASS]);
const all = two.all.split('\n');
const iFail = all.findIndex(l => l.startsWith('FAIL scripts/fixtures/runner-fail.ts'));
const iLong = all.findIndex(l => l.startsWith('FAIL scripts/fixtures/runner-fail-long.ts'));
const iPass = all.findIndex(l => l.startsWith('PASS scripts/fixtures/runner-pass.ts'));
assert(all[iFail + 1] === '    runner fixture: fail', 'R-5: the FAIL line is followed by the failing file\'s own log, indented by 4 spaces', all.slice(iFail, iFail + 3).join(' | '));
const longBlock = all.slice(iLong + 1, iPass);
assert(longBlock.length === 80 && longBlock[0] === '    long-line-21' && longBlock[79] === '    long-line-100', 'R-5: only the last 80 lines of a long log follow the FAIL line (E-7: each file its own lines)', `${longBlock.length} ${longBlock[0]} ${longBlock[longBlock.length - 1]}`);
assert(!two.all.includes('long-line-20\n') && !all.slice(iFail + 1, iLong).some(l => l.includes('long-line')), 'R-5: lines before the last 80 are not printed and the first file shows none of the second file\'s lines');
assert(all[iPass + 1] !== undefined && !/^ {4}/.test(all[iPass + 1]), 'R-5: a PASS file prints only its line', all.slice(iPass, iPass + 2).join(' | '));

const one = run([PASS]);
assert(one.status === 0 && one.lines.length === 1 && one.lines[0].startsWith('PASS '), 'the passing file alone: PASS and exit 0', one.all);

// a file argument is relative to the folder the runner is started from, not to the repository
const other = spawnSync('bash', ['../run-tests.sh', 'runner-pass.ts'], { cwd: `${REPO}scripts/fixtures`, encoding: 'utf-8', env: ENV });
assert(other.status === 0 && /^PASS runner-pass\.ts \d+s$/m.test(other.stdout ?? ''), 'a relative file argument from another folder runs', `${other.status} ${other.stdout}${other.stderr}`);

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
