#!/usr/bin/env npx tsx
/**
 * [knowle-sl4u5qz] A found fault is written down with its proven cause, and an Epic says what it fixes and what it only
 * rules on: rule 2 of the shipped Epic reviewer prompt (cause check, "fixes" / "rules on"), the findings row of the
 * kg-beads skill, and the doc lines that name them. Reads the shipped texts and files; no daemon, no model.
 */
import { readFileSync } from 'fs';
import { join, dirname, resolve } from 'path';
import { fileURLToPath } from 'url';
import { shippedTemplatesDir, loadTemplateSet } from '../src/pr/templates.js';

let passed = 0; let failed = 0;
function assert(ok: boolean, name: string, detail?: string): void {
  if (ok) { console.error(`  ✅ ${name}`); passed++; } else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf-8');

// --- R-1, R-4, E-4: rule 2 of the Epic reviewer prompt
const shipped = loadTemplateSet(shippedTemplatesDir(), 'shipped');
const review = shipped.set?.texts.REVIEW_PROMPT ?? '';
const r2 = /^2\. .*$/m.exec(review)?.[0] ?? '';
assert(r2.length > 0, 'R-1: REVIEW_PROMPT.md has a rule 2');
assert(/every internal name explained/.test(r2) && /missing edge cases/.test(r2), 'R-1: the old content of rule 2 is kept');
assert(/\bNormally\b/.test(r2), 'R-1: rule 2 states the normal case with "Normally"');
assert(/plans to correct a fault/.test(r2) && /proven cause/.test(r2) && /no proven cause[^.]*is HIGH|HIGH[^.]*no proven cause/.test(r2), 'R-1: rule 2 sets HIGH for a planned fix of a fault with no proven cause');
assert(/a file and line/.test(r2) && /a reproduction: a command and what it printed/.test(r2), 'R-1: rule 2 names the first allowed form (a file and line, or a reproduction with a command and what it printed)');
assert(/investigation whose first step reproduces the fault \(a failing test or run\)/.test(r2) && /fix depend on the cause it shows/.test(r2), 'R-1: rule 2 names the second allowed form (an investigation that reproduces first and a fix that depends on the cause it shows)');
assert(/corrects no fault[^.]*needs neither/.test(r2), 'E-4: rule 2 exempts a change that corrects no fault');
assert(/"fixes"/.test(r2) && /"rules on"/.test(r2), 'R-4: rule 2 asks each list item to say "fixes" or "rules on"');
assert(/"fixes" needs a business rule or acceptance criterion that changes the behaviour for that item/.test(r2), 'R-4: rule 2 says "fixes" needs a rule or criterion that changes the behaviour');
assert(/"fixes" for an item[^.]*only decides on[^.]*is HIGH/.test(r2), 'R-4: rule 2 sets HIGH for "fixes" on an item the Epic only decides on');
assert(!/\b(never|always)\b/i.test(r2), 'R-1: rule 2 makes no "never" or "always" claim');

// --- R-2: the findings row of the kg-beads skill
const skill = read('skills/kg-beads/SKILL.md');
const row = skill.split('\n').find(l => l.startsWith('|') && /fault in a tool/.test(l) && /findings list/.test(l)) ?? '';
assert(row.length > 0, 'R-2: the "Autonomous rules" table has the findings row');
assert(/<n>\. <what goes wrong>\. Cause: <path>:<line> \\\| unproven \(<what is known>\)\. Direction: <next step>\./.test(row), 'R-2: the row gives the item shape with Cause (file and line, or unproven with what is known) and Direction');
assert(/kg change bead write <ref> --file F --version N/.test(row), 'R-2: the row names `kg change bead write <ref> --file F --version N`');
assert(/list name and a colon/.test(row), 'R-2: the row gives the title convention (list name and a colon)');
assert(/the open bead the person named/.test(row), 'R-2: bead choice 1: the bead the person named');
assert(/the only open bead/.test(row), 'R-2: bead choice 2: the only open bead');
assert(/several open and none named: ask/.test(row), 'R-2: bead choice 3: several open and none named: ask');
assert(/none open and the person asked for a list: `kg change bead write --new --file F`/.test(row), 'R-2: bead choice 4: none open and a list asked for: create with --new');
assert(/none open and nobody asked: ask whether to create/.test(row), 'R-2: bead choice 5: none open and nobody asked: ask whether to create one');
assert(/notes file outside the KG is not the place/.test(row), 'R-2: the row refuses a notes file outside the KG');

// --- R-6: the docs name the change
const flowLines = read('.claude/rules/pr-flow.md').split('\n');
const flowLine = flowLines.find(l => l.includes('REVIEW_PROMPT') && /root cause/.test(l)) ?? '';
assert(/rule 2[^.]*proven cause/.test(flowLine) && /rules on/.test(flowLine), 'R-6: the pr-flow.md root-cause line names rule 2\'s cause check and "rules on"');
assert(read('docs/testing.md').includes('finding-cause-test'), 'R-6: docs/testing.md lists this test');
assert(read('docs/key-files.md').includes('finding-cause-test'), 'R-6: docs/key-files.md lists this test');

console.error(`\nResults: ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
