#!/usr/bin/env npx tsx
/** [PB-7] hasRule finds a rule id in output and never a temporary folder name that happens to hold the letters. */
import { readFileSync } from 'fs';
import { hasRule, lacksRule } from './fixtures/rule-id.js';

let passed = 0; let failed = 0;
function assert(ok: boolean, name: string, detail?: string): void {
  if (ok) { console.error(`  ✅ ${name}`); passed++; } else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

assert(hasRule('B2 EPIC.md: not approved', 'B2') && hasRule('ok\nE5 TODO.md T-1.7: not done', 'E5') && hasRule('fails the lint (E5)', 'E5') && hasRule('rules: P3, X0', 'X0') && hasRule('X0: no diff', 'X0'), 'finds an id at the start of a line, in brackets, in a list and before a colon');
assert(!hasRule('Discovered project "fixture" at /tmp/kg-epic-check-cB2y8A/work', 'B2'), 'a random temp folder name holding B2 is not rule B2');
assert(!hasRule('/private/tmp/zzB2zz/kg-epic-check-U1ASdV/work', 'B2') && !hasRule('/private/tmp/zzB2zz/kg-epic-check-U1ASdV/work', 'U1'), 'a folder named zzB2zz and a suffix U1ASdV hold no rule');
assert(!hasRule('kg-pr-fx-aX0bcd/lib', 'X0') && !hasRule('a-B2-b', 'B2') && !hasRule('XB2 y', 'B2'), 'an id inside a word is not a rule');
assert(!hasRule('E50 x', 'E5') && !hasRule('E5x', 'E5'), 'E50 is not E5');
// knowle-sjc6cup: change-name-test failed once because its output held the random folder kg-change-d-VK2L6n and the check looked for the text K2
assert(lacksRule('Discovered project "fixture" at /tmp/kg-change-d-VK2L6n/work', 'K2'), 'a temp folder name holding K2 is not rule K2 (lacksRule)');
assert(!lacksRule('K2 EVIDENCE.md: roles changed', 'K2') && !lacksRule('ok\nK2 EVIDENCE.md: x', 'K2'), 'a real K2 line is still found (lacksRule)');
assert(!hasRule('Discovered project "fixture" at /tmp/kg-x-W4abc/work', 'W4') && lacksRule('Discovered project "fixture" at /tmp/kg-x-W4abc/work', 'W4'), 'a folder named kg-x-W4abc holds no W4 rule');
assert(hasRule('W4 TODO.md: not done', 'W4') && !hasRule('W41 TODO.md: not done', 'W4') && hasRule('W41 TODO.md: not done', 'W41'), 'a rule line W4 is found and W41 is not W4');
const cn = readFileSync(new URL('./change-name-test.ts', import.meta.url), 'utf-8');
assert(cn.includes("lacksRule(st.out + st.err, 'K2')") && !/\/K2\/\.test\(/.test(cn), 'change-name-test checks K2 through lacksRule and holds no bare /K2/ match');
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
