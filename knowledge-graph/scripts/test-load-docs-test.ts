#!/usr/bin/env npx tsx
/**
 * test-load R-15, R-16: the doc lines of packet test-load exist. Plain text checks of docs/key-files.md, docs/metadata.md and docs/testing.md;
 * no build, no daemon, no Ollama.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const doc = (n: string): string => readFileSync(join(import.meta.dirname, '..', 'docs', n), 'utf-8');
const keyFiles = doc('key-files.md');
const metadata = doc('metadata.md');
const testing = doc('testing.md');
const row = (file: string): string => keyFiles.split('\n').find(l => l.startsWith('|') && l.includes(`\`${file}\``)) ?? '';

for (const f of ['scripts/pr-hook-hang-test.ts', 'scripts/fixtures/daemon-call-diag.ts', 'scripts/daemon-call-diag-test.ts', 'scripts/fixtures/test-cleanup.ts', 'scripts/test-cleanup-test.ts',
  'scripts/fixtures/detached.sh', 'scripts/detached-test.ts', 'scripts/tests-for.ts', 'scripts/tests-for-test.ts', 'scripts/test-load-docs-test.ts']) {
  assert(row(f) !== '', `key-files.md has a line for ${f}`);
}
const clock = row('scripts/fixtures/hook-clock.ts');
for (const n of ['timelineEnv', 'readTimeline', 'hangLine', 'liveChildren', 'clockLine']) assert(clock.includes(`\`${n}\``), `the hook-clock line of key-files.md names ${n}`);
assert(/decision: 1500/.test(metadata.split('\n').find(l => l.startsWith('The server warns when content exceeds')) ?? ''), 'metadata.md lists `decision: 1500` with the other size targets');
assert(testing.includes('`LEFTOVER <name> <n> folders, <m> processes: <first 4 names>`') && /exits 1/.test(testing), 'testing.md names the LEFTOVER line and the exit 1');
assert(testing.includes('`KG_SUITE_RUN=<id>`'), 'testing.md names the runner id marker next to KG_SUITE_FILE');
assert(testing.includes('bash scripts/fixtures/detached.sh LOG -- COMMAND...') && /no `setsid` command/.test(testing), 'testing.md names the detached start for long suites on macOS');
assert(testing.includes('npx tsx scripts/tests-for.ts [FILE...]'), 'testing.md names the tests-for command');
for (const t of ['test-cleanup', 'detached', 'tests-for', 'test-load-docs']) assert(testing.includes(`npx tsx scripts/${t}-test.ts`), `testing.md names the command of ${t}-test.ts`);
const goalLines = testing.split('\n').filter(l => l.startsWith('#') && /Items 59/.test(l)).join('\n');
assert(goalLines.includes('decision 983b292b') && /not reproduced/.test(goalLines), 'the goal-test lines of testing.md cite decision 983b292b for items 59 and 61');

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
