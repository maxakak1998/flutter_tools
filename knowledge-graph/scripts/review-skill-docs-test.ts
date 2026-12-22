#!/usr/bin/env npx tsx
/**
 * The docs name what the review-skill packet changed: the two HIGH cases of rule 5 of the plan-review prompt, the refusal of an
 * existing packet with its refresh fix, and the five new scripts.
 * Usage: npx tsx scripts/review-skill-docs-test.ts
 */
import { readFileSync } from 'fs';
import { join } from 'path';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const REPO = new URL('..', import.meta.url).pathname;
const read = (rel: string): string => readFileSync(join(REPO, rel), 'utf-8');

const prFlow = read('.claude/rules/pr-flow.md');
assert(prFlow.includes('kg change gate') && prFlow.includes('merge check'), 'pr-flow.md names the first HIGH case of rule 5 (a proof that is the merge check)');
assert(prFlow.includes('merges first'), 'pr-flow.md names the second HIGH case of rule 5 (a value the merge order decides)');
assert(prFlow.includes('kg change bead refresh --packet'), 'pr-flow.md names the refusal fix kg change bead refresh --packet');
assert(read('docs/cli.md').includes('kg change bead refresh --packet'), 'docs/cli.md shows the refusal with kg change bead refresh --packet');
for (const doc of ['docs/testing.md', 'docs/key-files.md']) {
  const text = read(doc);
  for (const f of ['review-prompt-rules-test.ts', 'repo-artifacts-test.ts', 'review-rounds-measure.ts', 'review-rounds-measure-test.ts', 'review-skill-docs-test.ts']) {
    assert(text.includes(`scripts/${f}`), `${doc} names scripts/${f}`);
  }
}

console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
