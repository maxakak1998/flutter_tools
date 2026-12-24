#!/usr/bin/env npx tsx
/**
 * The text of the approval design and docs (Epic knowle-d0n51rt, R-12; the stop rule amended by knowle-9xbm4fb): the amended spec
 * sections 1, 3 and 4, and the docs that describe the changed commands and the new test files.
 */
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const flat = (rel: string): string => readFileSync(join(REPO, rel), 'utf-8').replace(/\s+/g, ' ');

const spec = readFileSync(join(REPO, 'docs/superpowers/specs/2026-12-17-board-approvals-design.md'), 'utf-8');
const section = (n: number): string => {
  const m = new RegExp(`^## ${n}\\. [^\\n]*\\n([\\s\\S]*?)(?=^## |$(?![\\s\\S]))`, 'm').exec(spec);
  return (m?.[1] ?? '').replace(/\s+/g, ' ');
};

console.error('\n📋 R-12: the design spec');
assert(section(1).includes('no approved record is needed for the step to pass'), 'section 1 defines agent as "no approved record is needed for the step to pass"');
assert(!section(1).includes('the agent approves itself'), 'section 1 no longer says "the agent approves itself"');
assert(section(3).includes('`owner` means stop and record') && section(3).includes('knowle-9xbm4fb on 2026-12-24'), 'section 3 holds the person-stop rule, amended by knowle-9xbm4fb');
assert(section(4).includes('Approve <point> <id>?'), 'section 4 holds the plain reply to the question line');

console.error('\n📋 R-12: the docs');
for (const f of ['docs/cli.md', '.claude/rules/pr-flow.md']) assert(flat(f).includes('Approve <point> <id>?'), `${f} holds the question line`);
for (const f of ['docs/testing.md', 'docs/key-files.md']) {
  const t = flat(f);
  assert(t.includes('approvals-chat-test.ts') && t.includes('approvals-docs-test.ts'), `${f} names approvals-chat-test.ts and approvals-docs-test.ts`);
}
console.error('\n📋 R-12 (Epic knowle-e7erx1q): the owner words, the ask line, the coverage frame and the proof-cell checks');
{
  const cli = flat('docs/cli.md');
  assert(cli.includes('kg change coverage new'), 'docs/cli.md names `kg change coverage new`');
  assert(cli.includes('accepted replies') && cli.includes('duyet'), 'docs/cli.md names the accepted replies of ask, duyet included');
  assert(cli.includes('machine temp path') && cli.includes('<proof>'), 'docs/cli.md names the proof-cell faults (machine temp path, <proof>)');
  assert(cli.includes('did not converge') || cli.includes('converged'), 'docs/cli.md says the umbrella close needs a converged review');
  for (const f of ['docs/testing.md', 'docs/key-files.md']) {
    const t = flat(f);
    assert(t.includes('scripts/approval-words-test.ts') && t.includes('scripts/coverage-rows-test.ts'), `${f} names approval-words-test.ts and coverage-rows-test.ts`);
  }
  const rule = flat('.claude/rules/pr-flow.md');
  assert(rule.includes('coverage new') && rule.includes('machine temp path'), 'the PR flow area rule names coverage new and the proof-cell faults');
}
console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
