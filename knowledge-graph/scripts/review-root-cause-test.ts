#!/usr/bin/env npx tsx
/**
 * [knowle-41xyrsa] The reviewers check the owner's root-cause rule: the code validator prompt (rule 9) and the output
 * reviewer prompt (rule 3) name the symptom patches, the proof on the old code and the exceptions; this repository's
 * shared settings require the code validator. Reads the shipped texts and files; no daemon, no model.
 */
import { readFileSync } from 'fs';
import { join, dirname, resolve } from 'path';
import { fileURLToPath } from 'url';
import { shippedTemplatesDir, loadTemplateSet, formatProblem } from '../src/pr/templates.js';
import { loadSettings, getSetting } from '../src/pr/settings.js';

let passed = 0; let failed = 0;
function assert(ok: boolean, name: string, detail?: string): void {
  if (ok) { console.error(`  ✅ ${name}`); passed++; } else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf-8');

/** The symptom patches both prompts name (BR-1). */
const PATCHES = ['retry', 'sleep', 'longer timeout', 'skip', 'weaker assertion', 'lowered limit or budget'];
/** The three exceptions both prompts name (BR-4), as a word of each that no other exception uses. */
const EXCEPTIONS: Array<[string, RegExp]> = [
  ['a timeout or limit that is the product\'s own requirement', /product's own requirement/],
  ['a flaky outside service the change does not own and documents', /flaky outside service[^.;]*documents/],
  ['a bug where a red-first test is not practical, with a stated reason and another proof', /red-first test is not practical[^.]*another proof/],
];
const BUG_FIX = /feature that also raises a limit is not (a bug fix|one)/;

function checkRule(label: string, text: string): void {
  for (const p of PATCHES) assert(text.includes(p), `${label}: names the symptom patch "${p}"`);
  assert(/root cause/.test(text), `${label}: asks for the root cause`);
  assert(/red on the old code|failing run on the old code/.test(text), `${label}: asks for the proof on the old code`);
  assert(/HIGH/.test(text), `${label}: sets HIGH`);
  assert(BUG_FIX.test(text), `${label}: defines a bug fix (a feature that also raises a limit is not one)`);
  for (const [name, re] of EXCEPTIONS) assert(re.test(text), `${label}: names the exception ${name}`);
  assert(/\bnormally\b/i.test(text), `${label}: states the normal case with "normally"`);
  assert(!/\b(never|always)\b/i.test(text), `${label}: makes no "never" or "always" claim`);
}

// --- R-1, R-2, R-9: the code validator prompt, rule 9, read from the set that loads without a project copy
const shipped = loadTemplateSet(shippedTemplatesDir(), 'shipped');
assert(shipped.set !== null && shipped.problems.length === 0, 'R-4: the shipped template set loads with no problem', shipped.problems.map(formatProblem).join('; '));
const texts = shipped.set?.texts ?? {};
const validation = texts.VALIDATION_PROMPT ?? '';
const review = texts.REVIEW_PROMPT ?? '';
assert(validation.length > 0 && review.length > 0, 'R-9: the loaded set holds both prompts');

const r9 = /^9\. [\s\S]*?(?=^## )/m.exec(validation)?.[0] ?? '';
assert(r9.length > 0, 'R-1: VALIDATION_PROMPT.md has a rule 9 before "Required Output"');
assert(/bug fix/i.test(r9) && /names no cause|no cause/.test(r9) && /no failing run on the old code/.test(r9), 'R-1: rule 9 sets HIGH when a bug fix names no cause or has no failing run on the old code');
assert(/attached log/.test(r9), 'R-1: rule 9 says the old-code proof is the attached log in the proof file');
checkRule('VALIDATION_PROMPT rule 9', r9);

// --- R-3: the output reviewer prompt, rule 3
const r3 = /^3\. .*$/m.exec(review)?.[0] ?? '';
assert(r3.length > 0, 'R-3: REVIEW_PROMPT.md has a rule 3');
assert(/proven root cause/.test(r3) && /proof row that is red on the old code/.test(r3) && /only treats the symptom[^.]*is HIGH/.test(r3), 'R-3: rule 3 asks for a proven cause and a proof row red on the old code; a symptom-only plan is HIGH');
checkRule('REVIEW_PROMPT rule 3', r3);
assert(/a requirement for every rule and acceptance criterion of the Epic/.test(r3), 'R-3: the old content of rule 3 is kept');

// --- R-5: the repository's shared settings require the code validator
const shared = JSON.parse(read('.knowledge-graph/settings.json'));
assert(shared?.pr?.code_validator?.required === true, 'R-5: .knowledge-graph/settings.json sets pr.code_validator.required to true');
const loaded = loadSettings({ projectRoot: ROOT, userFile: join(ROOT, 'no-such-user-file.json'), env: {} });
assert(getSetting(loaded, 'pr.code_validator.required') === true, 'R-5: getSetting reads it as true', JSON.stringify(getSetting(loaded, 'pr.code_validator.required')));

// --- R-8: the docs name the rule and the test
const flow = read('.claude/rules/pr-flow.md');
const flowLines = flow.split('\n');
assert(flowLines.some(l => l.includes('VALIDATION_PROMPT') && l.includes('REVIEW_PROMPT') && /root cause/.test(l)), 'R-8: pr-flow.md names the root-cause rule in both prompts');
assert(flowLines.some(l => l.includes('pr.code_validator.required') && l.includes('V1') && l.includes('V2') && l.includes('V3')), 'R-8: pr-flow.md names the required validator and what the gate then asks');
assert(read('docs/testing.md').includes('review-root-cause-test'), 'R-8: docs/testing.md lists this test');
assert(read('docs/key-files.md').includes('review-root-cause-test'), 'R-8: docs/key-files.md lists this test');

console.error(`\nResults: ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
