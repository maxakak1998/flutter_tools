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

// Review answers written with bold marks and multi-line parts (real records of 2026-12-16)
import { readFileSync } from 'node:fs';
const records = JSON.parse(readFileSync(new URL('./fixtures/review-records-2026-12-16.json', import.meta.url), 'utf8')) as Record<string, { kind: string; text: string }>;
const FINDING_LINE = /^\s*[*-]\s+\**\[(BLOCKER|HIGH|MEDIUM|LOW)\]/;
const reviewOut = set.roles[set.set.step_prompts.review].output!;
const answerlessReview = (): string => ['### Review Result', 'Status: PASS', '', '### Findings', 'None.', '', '### Final Summary', 'ok', ''].join('\n');
for (const [id, rec] of Object.entries(records)) {
  const want = rec.text.split('\n').flatMap(l => { const m = FINDING_LINE.exec(l); return m ? [m[1].toLowerCase()] : []; });
  const got = parseValidation(rec.text, reviewOut, []).issues.map(i => i.severity);
  assert(want.length > 0 && got.join() === want.join(), `real record ${id}: ${want.length} findings with their severities`, `got ${got.length}: ${got.join()}`);
}
const multi = parseValidation(records['epic-1555dbb040cf4e7c'].text, reviewOut, []).issues.find(i => i.expected.startsWith('Acceptance criteria for these four cases'));
assert(!!multi && multi.expected.split('\n').length === 5 && multi.expected.includes('`-R` behaves like `--repo`.') && multi.actual.startsWith('These rule branches'), 'record epic-1555dbb040cf4e7c: the Expected part holds all four cases', JSON.stringify(multi));
const boldAnswer = (issues: string[]) => parse(answer({ issues }));
p = boldAnswer(['* **[HIGH]** Bold severity only', '* Evidence: e1']);
assert(p.issues.length === 1 && p.issues[0].severity === 'high' && p.issues[0].title === 'Bold severity only' && p.issues[0].evidence === 'e1', 'bold around the severity is read', JSON.stringify(p.issues));
p = boldAnswer(['* **[HIGH] whole title in bold**']);
assert(p.issues.length === 1 && p.issues[0].title === 'whole title in bold' && !p.issues[0].title.includes('*'), 'bold around the whole line gives a title without asterisks', JSON.stringify(p.issues));
p = boldAnswer(['* [MEDIUM] Many cases', '* Expected: cases for these:', '  - case one', '- case two', 'case three', '', '* Actual: none']);
assert(p.issues[0]?.expected === 'cases for these:\n- case one\n- case two\ncase three' && p.issues[0].actual === 'none', 'a part keeps its continuation lines until a blank line', JSON.stringify(p.issues));
p = boldAnswer(['* [LOW] One', '* Actual: first', 'more', '* [LOW] Two', '* Actual: second']);
assert(p.issues.length === 2 && p.issues[0].actual === 'first\nmore' && p.issues[1].actual === 'second', 'a new finding ends the part');
p = boldAnswer(['* [LOW] One', 'stray line before the first part', '* Evidence: e', '* Actual: last line']);
assert(p.issues[0]?.evidence === 'e' && p.issues[0].actual === 'last line', 'a line before the first part is ignored');
p = parse(answer({ issues: ['* [LOW] Last', '* Actual: final line'] }).replace('### Missing Evidence', '### Missing Evidence\n'));
assert(p.issues[0]?.actual === 'final line', 'the last part stops at the next heading', JSON.stringify(p.issues));
p = parse(answer({ issues: ['* [LOW] Last', '* Actual: final line', '### Extra heading', 'text under it'] }));
assert(p.issues[0]?.actual === 'final line', 'a heading line ends a part', JSON.stringify(p.issues));
p = parse(answer({ issues: ['* **[HIGH]** Bold high'] }));
assert(p.ok && p.model_status === 'pass' && tighten(p, out) === 'fail', 'a pass answer with a bold HIGH finding tightens to fail');
assert(boldAnswer(['* [High] Wrong case']).ok === false, 'a severity word in the wrong case is still refused');


// Sealed reviews converge (Epic knowle-t9aqmft): the optional "### Earlier Findings" section
const withEarlier = (earlier: string[], issues: string[] = [], status = 'PASS') => ['### Review Result', `Status: ${status}`, '', '### Earlier Findings', ...earlier, '', '### Findings', ...(issues.length ? issues : ['None.']), '', '### Final Summary', 'ok', ''].join('\n');
const rv = (t: string) => parseValidation(t, reviewOut, []);
const verdicts = (t: string) => (rv(t).earlier ?? []).map(e => `${e.id}:${e.verdict}`).join();
assert(reviewOut.earlier?.heading === '### Earlier Findings', 'the shipped review roles declare the earlier section');
assert(verdicts(withEarlier(['* [P1] FIXED: done', '* [P2] OPEN: still', '* [P3] WITHDRAWN: not a defect'])) === 'P1:fixed,P2:open,P3:withdrawn', 'the earlier section is read in the prompt form');
assert(verdicts(withEarlier(['P1 FIXED', 'P3 WITHDRAWN: reason', '- [P2] OPEN: x', '- P4 OPEN'])) === 'P1:fixed,P3:withdrawn,P2:open,P4:open', 'the Epic form is read: no brackets, no bullet, an optional colon');
assert(verdicts(withEarlier(['* [P1] **FIXED**: bold word'])) === 'P1:fixed' && rv(withEarlier(['* [P1] FIXED: why: because'])).earlier?.[0].reason === 'why: because', 'a bold word and a reason holding a colon');
assert(verdicts(withEarlier(['* [P1] DONE: all good', '* [P2] fixed'])) === 'P1:open,P2:open', 'an unknown or wrong-case word gives OPEN, and is no parse problem');
assert(rv(withEarlier(['* [P1] DONE: x'])).ok && rv(withEarlier(['None.'])).earlier?.length === 0, 'an unknown word is not a problem; "None." gives no verdict');
p = rv(answerlessReview());
assert(p.ok && (p.earlier ?? []).length === 0, 'a missing earlier section is not a parse problem');
assert(rv(withEarlier(['* [P1] FIXED'], ['* [MEDIUM] A finding', '* Evidence: "x"'])).issues.length === 1, 'the earlier section does not swallow the findings');
const picked = [{ id: 'P1', severity: 'high' }, { id: 'P2', severity: 'medium' }];
const tight = (t: string, pk = picked) => { const r = rv(t); return tighten(r, reviewOut, pk); };
assert(tight(withEarlier(['P1 OPEN: x', 'P2 FIXED'])) === 'fail', 'an earlier HIGH judged OPEN tightens pass to fail');
assert(tight(withEarlier(['P2 FIXED'])) === 'fail', 'an earlier HIGH with no answer counts as OPEN: fail (E-5)');
assert(tight(withEarlier(['P1 DONE', 'P2 FIXED'])) === 'fail', 'an earlier HIGH with an unknown word counts as OPEN: fail (E-5)');
assert(tight(withEarlier(['P1 FIXED', 'P2 OPEN'])) === 'pass', 'an earlier MEDIUM OPEN does not fail the status (BR-4 is for BLOCKER and HIGH)');
assert(tight(withEarlier(['P1 WITHDRAWN: no', 'P2 FIXED'])) === 'pass', 'withdrawn and fixed pass');
assert(tight(withEarlier(['P1 OPEN']), [{ id: 'P1', severity: 'blocker' }]) === 'fail', 'an earlier BLOCKER OPEN fails');
assert(tighten(rv(answerlessReview()), reviewOut) === 'pass' && tighten(rv(answerlessReview()), reviewOut, []) === 'pass', 'without earlier findings tighten is as before');

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
