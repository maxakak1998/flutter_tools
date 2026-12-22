#!/usr/bin/env npx tsx
/**
 * The shipped plan-review prompt (assets/pr/templates/REVIEW_PROMPT.md), rule 5: two HIGH cases are named, with their exceptions.
 *   (a) a proof that is the change flow's own merge check (kg change gate / kg change validate);
 *   (b) a fixed value that depends on which other change merges first (the rule is "one above the base's value at merge time").
 * Also pins that rules 1 to 8 keep their numbers (the re-review text and .claude/rules/pr-flow.md name rules 6 to 8) and that the
 * fixture Epic scripts/fixtures/review-merge-epic.md holds the cases the live review capture (EV-3) uses.
 * Usage: npx tsx scripts/review-prompt-rules-test.ts
 */
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const REPO = new URL('..', import.meta.url).pathname;
const PROMPT = readFileSync(join(REPO, 'assets', 'pr', 'templates', 'REVIEW_PROMPT.md'), 'utf-8');
const lines = PROMPT.split('\n');

function ruleText(n: number): string {
  const start = lines.findIndex(l => l.startsWith(`${n}. `));
  if (start < 0) return '';
  let end = start + 1;
  while (end < lines.length && !/^\d+\. /.test(lines[end]) && !lines[end].startsWith('#')) end++;
  return lines.slice(start, end).join('\n');
}

console.error('\n📋 Rule numbers');
for (let n = 1; n <= 8; n++) assert(ruleText(n) !== '', `rule ${n} exists`);
assert(ruleText(5).includes('BLOCKER or HIGH only when'), 'rule 5 is still the BLOCKER/HIGH rule');
assert(ruleText(6).includes('Judge each P-number'), 'rule 6 is still the P-number rule');
assert(ruleText(7).includes('new MEDIUM or LOW'), 'rule 7 is still the new-finding rule');
assert(ruleText(8).includes('evidence passage'), 'rule 8 is still the evidence rule');
assert(!lines.some(l => l.startsWith('9. ')), 'there is no rule 9');

console.error('\n📋 Rule 5 phrases');
const r5 = ruleText(5);
for (const phrase of [
  'kg change gate', 'kg change validate', 'merges first', "one above the base's value at merge time",
  'the lead runs that check at merge is not a finding', 'a value no other change can move is not a finding',
]) assert(r5.includes(phrase), `rule 5 holds "${phrase}"`);
assert(!PROMPT.slice(PROMPT.indexOf('## Required Output')).includes('merges first'), 'the phrases sit in rule 5, not in the answer form');

console.error('\n📋 Fixture Epic');
const fx = join(REPO, 'scripts', 'fixtures', 'review-merge-epic.md');
assert(existsSync(fx), 'the fixture exists');
const epic = existsSync(fx) ? readFileSync(fx, 'utf-8') : '';
assert(epic.includes('`kg change gate` exits 0'), 'it holds the gate criterion');
assert(/number is 36 after this change/.test(epic), 'it holds an exact format number');
assert(epic.includes("one above the base's value at merge time"), 'it holds the rule sentence');
assert(epic.includes('The lead runs the gate at merge'), 'it holds the lead-runs-the-gate sentence');

console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
