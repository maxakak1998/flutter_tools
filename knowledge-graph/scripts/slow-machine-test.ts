#!/usr/bin/env npx tsx
/**
 * timed-tests-2 EV-1 (R-1, E-15): the slow-machine helper `scripts/fixtures/slow-machine.sh` and its start-delay preload
 * `scripts/fixtures/slow-start.cjs`. Runs the helper as a real child with real Node and git processes. Every check is
 * a lower bound or an exact value: nothing here asserts that something is fast.
 */
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { spawnSync } from 'child_process';
import { tmpdir } from 'os';
import { dirname, join, resolve } from 'path';
import { fileURLToPath } from 'url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const HELPER = join(ROOT, 'scripts', 'fixtures', 'slow-machine.sh');
let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

interface Ran { code: number | null; out: string; err: string; lines: string[]; ms: number }
function helper(args: string[]): Ran {
  const t0 = Date.now();
  const r = spawnSync('bash', [HELPER, ...args], { encoding: 'utf-8' });
  const err = r.stderr ?? '';
  return { code: r.status, out: r.stdout ?? '', err, lines: err.split('\n').filter(l => l.startsWith('slow-machine:')), ms: Date.now() - t0 };
}

const work = mkdtempSync(join(tmpdir(), 'slow-machine-test-'));
try {
  console.error('slow-machine helper');
  const real = spawnSync('git', ['--version'], { encoding: 'utf-8' }).stdout;

  // Exit code passthrough, and the temp folder of the first line is gone afterwards.
  for (const n of [0, 3, 7]) {
    const r = helper(['--', 'sh', '-c', `exit ${n}`]);
    assert(r.code === n, `exit code ${n} passes through`, `got ${r.code}`);
  }
  {
    const r = helper(['--', 'true']);
    const m = /^slow-machine: tmp (\S+)$/.exec(r.lines[0] ?? '');
    assert(!!m, 'the first stderr line names the temp folder', r.err);
    assert(!!m && !existsSync(m[1]), 'the temp folder is removed when the command ends', m?.[1]);
  }

  // Usage errors exit 2 with the usage line.
  const usageCases: Array<[string, string[]]> = [
    ['an unknown option', ['--nope', '--', 'true']],
    ['a missing --', ['--git-delay', '1', 'true']],
    ['--start-delay without --start-match', ['--start-delay', '100', '--', 'true']],
    ['--start-match without --start-delay', ['--start-match', 'zz', '--', 'true']],
    ['no command after --', ['--git-delay', '1', '--']],
    ['an option without its value', ['--runner-delay']],
  ];
  for (const [name, args] of usageCases) {
    const r = helper(args);
    assert(r.code === 2 && r.err.includes('usage: slow-machine.sh'), `${name} exits 2 with the usage line`, `code ${r.code}: ${r.err}`);
  }

  // Git delay: a lower bound, the real git's own output, the stderr line.
  {
    const r = helper(['--git-delay', '0.5', '--', 'git', '--version']);
    assert(r.code === 0 && r.out === real, 'a git through --git-delay prints the real git --version', `code ${r.code}, out ${r.out}`);
    assert(r.ms >= 500, 'that git took at least 500 ms', `${r.ms} ms`);
    assert(r.lines.includes('slow-machine: git +0.5 s'), 'stderr names the git delay', r.err);
  }

  // Runner delay is exported; the three lines come in option order.
  {
    const r = helper(['--runner-delay', '1234', '--git-delay', '0.1', '--start-delay', '100', '--start-match', 'zzmatch', '--', 'sh', '-c', 'echo "$KG_TEST_RUNNER_DELAY_MS"']);
    assert(r.out.trim() === '1234', '--runner-delay exports KG_TEST_RUNNER_DELAY_MS', r.out);
    const idx = (s: string) => r.lines.findIndex(l => l.startsWith(s));
    assert(r.lines[0]?.startsWith('slow-machine: tmp ') && idx('slow-machine: runner +1234 ms') === 1 && idx('slow-machine: git +0.1 s') === 2
      && idx('slow-machine: start +100 ms for "zzmatch"') === 3, 'one line per slowness in option order after the tmp line', r.lines.join(' | '));
  }

  // Start delay: a non-matching Node child leaves the marker; no match anywhere exits 3 although the command exited 0.
  {
    const r = helper(['--start-delay', '300', '--start-match', 'zzmatch', '--', 'sh', '-c', 'node -e 0; test -f "$KG_SLOW_START_MARKER" && echo kept']);
    assert(r.out.trim() === 'kept', 'a Node child that does not hold the text leaves the marker', r.out);
    assert(r.lines[r.lines.length - 1] === 'slow-machine: no process matched "zzmatch"', 'the closing line says no process matched', r.err);
    assert(r.code === 3, 'a start delay that slowed nothing exits 3 although the command exited 0', `code ${r.code}`);
  }

  // Start delay: the first matching child waits at least the delay and is the one named; a second matching child finds no marker.
  {
    const driver = join(work, 'driver.cjs');
    writeFileSync(driver, [
      "const { spawnSync } = require('child_process');",
      "const run = tag => { const t = Date.now(); spawnSync(process.execPath, ['-e', '0', 'zzmatch', tag], { stdio: 'inherit' }); return Date.now() - t; };",
      "const first = run('one');",
      "const second = run('two');",
      "console.log(JSON.stringify({ first, second }));",
    ].join('\n'));
    const r = helper(['--start-delay', '700', '--start-match', 'zzmatch', '--', process.execPath, driver]);
    const t = JSON.parse(r.out.trim().split('\n').pop() ?? '{}') as { first?: number; second?: number };
    assert(r.code === 0, 'the command exit code 0 is kept when a process matched', `code ${r.code}: ${r.err}`);
    assert((t.first ?? 0) >= 700, 'the first matching child waited at least the delay', `${t.first} ms`);
    const last = r.lines[r.lines.length - 1] ?? '';
    assert(last.startsWith('slow-machine: delayed: ') && last.endsWith(' zzmatch one'), 'the closing line names the first matching child, not the second', last);
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}

console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
