#!/usr/bin/env npx tsx
/**
 * scripts/run-suite-parallel.sh marks failures: three scratch test files (one passes, one fails only on its first
 * run, one always fails) must come out PASS, FLAKY and REAL with exit 1; a second run with only the passing and the
 * flaky file exits 0. It sets KG_SUITE_SKIP_BUILD=1: the runner's build would delete dist/ under other test files of a parallel run.
 */
import { mkdtempSync, writeFileSync, rmSync, existsSync, realpathSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { spawnSync } from 'child_process';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const runner = join(import.meta.dirname, 'run-suite-parallel.sh');
const dir = realpathSync(mkdtempSync(join(tmpdir(), 'kg-suite-test-')));
const marker = join(dir, 'flaky.marker');
const file = (name: string, body: string) => { const p = join(dir, name); writeFileSync(p, body); return p; };
const pass = file('ok-test.ts', "console.error('📊 Results: 3 passed, 0 failed');\n");
const flaky = file('flaky-test.ts', `import { existsSync, writeFileSync } from 'fs';
const marker = ${JSON.stringify(marker)};
if (!existsSync(marker)) { writeFileSync(marker, 'x'); console.error('📊 Results: 1 passed, 1 failed'); process.exit(1); }
console.error('📊 Results: 2 passed, 0 failed');
`);
const real = file('real-test.ts', "console.error('📊 Results: 0 passed, 1 failed');\nprocess.exit(1);\n");
const run = (files: string[], extra: Record<string, string> = {}) => { const r = spawnSync('bash', [runner, ...files], { encoding: 'utf-8', env: { ...process.env, KG_SUITE_SKIP_BUILD: '1', ...extra } }); return { status: r.status, out: r.stdout + r.stderr }; };

try {
  const a = run([pass, flaky, real]);
  assert(a.status === 1, 'three files, one real failure: exit 1', `${a.status}\n${a.out}`);
  assert(/^logs: \S+/m.test(a.out), 'the log folder is printed');
  assert(new RegExp(`^PASS ${pass} \\d+s 3/0$`, 'm').test(a.out), 'the passing file is PASS with its counts', a.out);
  assert(new RegExp(`^FAIL ${flaky} \\d+s 1/1$`, 'm').test(a.out) && new RegExp(`^FLAKY ${flaky}$`, 'm').test(a.out), 'the first-run failure is FAIL, then FLAKY', a.out);
  assert(new RegExp(`^FAIL ${real} \\d+s 0/1$`, 'm').test(a.out) && new RegExp(`^REAL ${real}$`, 'm').test(a.out), 'the always-failing file is FAIL, then REAL', a.out);
  assert(!new RegExp(`^(FLAKY|REAL) ${pass}$`, 'm').test(a.out), 'the passing file is never re-run');

  // the flaky file must fail its first run again
  rmSync(marker, { force: true });
  assert(!existsSync(marker), 'the flaky marker is reset between the runs');
  const b = run([pass, flaky]);
  assert(b.status === 0, 'only the passing and the flaky file: exit 0', `${b.status}\n${b.out}`);
  assert(new RegExp(`^FLAKY ${flaky}$`, 'm').test(b.out) && !/^REAL /m.test(b.out), 'the flaky file is FLAKY and nothing is REAL', b.out);
  assert(/^WALL \d+s$/m.test(b.out) && !/^OVER /m.test(b.out), 'the wall time is printed; no limit, no OVER line', b.out);

  const c = run([pass], { KG_SUITE_MAX_WALL: '0' });
  assert(c.status === 1 && /^OVER \d+s >= 0s$/m.test(c.out), 'KG_SUITE_MAX_WALL reached: OVER line and exit 1', `${c.status}\n${c.out}`);
  const d = run([pass], { KG_SUITE_MAX_WALL: '600' });
  assert(d.status === 0 && !/^OVER /m.test(d.out), 'KG_SUITE_MAX_WALL not reached: exit 0', `${d.status}\n${d.out}`);
} finally { rmSync(dir, { recursive: true, force: true }); }

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
