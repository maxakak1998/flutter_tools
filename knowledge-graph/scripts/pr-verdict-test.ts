#!/usr/bin/env npx tsx
/** verdict.ts (spec 7.7, 10 step 5, 14.8): parse through the output roles, tighten, launcher noise. Pure. */
import { loadTemplateSet, shippedTemplatesDir, type TemplateSet } from '../src/pr/templates.js';
import { parseValidation, tighten } from '../src/pr/verdict.js';
import { answer, ALL_ROWS } from './fixtures/validation-answer.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const set = loadTemplateSet(shippedTemplatesDir(), 'shipped').set as TemplateSet;
const out = set.roles[set.set.step_prompts.validate].output!;
const IDS = ['R-1', 'R-2', 'R-3', 'R-4', 'R-5'];
const parse = (t: string, ids = IDS) => parseValidation(t, out, ids);

let p = parse(answer());
assert(p.ok && p.model_status === 'pass' && tighten(p, out) === 'pass' && p.requirements.map(r => r.id).join() === IDS.join(), 'a pass answer: pass, one row per requirement', JSON.stringify(p));
assert(p.text === answer().trimEnd() && p.issues.length === 0 && p.missing_evidence.length === 0, 'the text is the answer; none-texts give empty lists');
const noisy = parse(`[i] Joined existing CLIProxy on port 8317 (http)\n${answer()}`);
assert(JSON.stringify(noisy) === JSON.stringify(p), 'launcher lines before the answer give the same verdict (14.8)');
p = parse(answer({ rows: [...ALL_ROWS.slice(0, 4), ['[R-5] requirement R-5', 'FAIL', 'no test']] }));
assert(p.ok && p.model_status === 'pass' && tighten(p, out) === 'fail', 'a failed row tightens pass to fail');
p = parse(answer({ issues: ['* [HIGH] Boundary not tested', '* Evidence: no test at 500', '* Expected: a test at 500', '* Actual: none'] }));
assert(p.ok && p.issues[0]?.severity === 'high' && p.issues[0].evidence === 'no test at 500' && p.issues[0].actual === 'none' && tighten(p, out) === 'fail', 'a blocking issue fails, with its fields', JSON.stringify(p.issues));
p = parse(answer({ issues: ['* [MEDIUM] A naming nit'] }));
assert(p.ok && tighten(p, out) === 'pass', 'a non-blocking issue does not fail');
p = parse(answer({ rows: [...ALL_ROWS.slice(0, 4), ['[R-5] requirement R-5', 'NOT_PROVEN', 'no run']] }));
assert(tighten(p, out) === 'needs_review', 'a not_proven row needs review');
p = parse(answer({ missing: ['R-4 has no download test'] }));
assert(p.missing_evidence.join() === 'R-4 has no download test' && tighten(p, out) === 'needs_review', 'missing evidence needs review');
assert(tighten(parse(answer({ status: 'NEEDS_REVIEW' })), out) === 'needs_review' && tighten(parse(answer({ status: 'FAIL' })), out) === 'fail', 'the model status is never loosened');

for (const none of ['None', '- None', 'none.', '* None.', '  NONE  ']) {
  assert(parse(answer().replace('### Missing Evidence\nNone.', `### Missing Evidence\n${none}`)).missing_evidence.length === 0, `LOW-4: "${none}" under Missing Evidence means none`);
}
p = parse(answer().replace('### Missing Evidence\nNone.', '### Missing Evidence\n```\n* R-4 has no test\nSome prose about it\n```'));
assert(p.missing_evidence.join('|') === 'R-4 has no test', 'LOW-4: only list lines count; fences and prose are not findings', JSON.stringify(p.missing_evidence));

const bad = (t: string, ids = IDS) => { const r = parse(t, ids); return r.ok ? '' : r.problems.join('; '); };
assert(bad(answer().replace('Status: PASS', 'Verdict: PASS')).includes('status line is missing'), 'malformed: no status line');
assert(bad(answer({ status: 'PASS / FAIL / NEEDS_REVIEW' })).includes('is not one of'), 'malformed: the template placeholder copied');
assert(bad(answer().replace('### Missing Evidence', '### Gaps')).includes('is missing'), 'malformed: a declared heading is missing');
assert(bad(answer({ rows: [...ALL_ROWS.slice(0, 4), ['[R-5] x', 'MAYBE', 'y']] })).includes('"MAYBE"'), 'malformed: an unknown result word');
assert(bad(answer(), [...IDS, 'R-6']).includes('R-6 has no row'), 'malformed: a requirement of the Output has no row');
assert(bad(answer({ issues: ['* [CRITICAL] x'] })).includes('severity'), 'malformed: an undeclared severity word (index deviation 12)');
assert(bad('no answer at all').includes('no declared heading'), 'malformed: no answer');
p = parse(answer({ rows: [['User can export', 'PASS', 'ok']] }), []);
assert(p.ok && p.requirements[0].id === null && p.requirements[0].text === 'User can export', 'a row without an id is read as it is (a returned file, 11.3)');

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
