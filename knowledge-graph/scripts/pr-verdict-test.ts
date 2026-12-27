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

// An issue line counts however it begins, or the reader says that it could not read it (Epic knowle-k48w6ey)
const section = (lines: string[], o = out) => parseValidation(answer({ issues: ['HOLE'] }).replace('HOLE', () => lines.join('\n')), o, IDS);
const FORM = 'write each issue with its severity as "* [BLOCKER/HIGH/MEDIUM/LOW] <issue>"';
const unreadable = (n: number, first: string) => `${n} line(s) under "### Issues Found" belong to an issue that cannot be read, the first is ${JSON.stringify(first.slice(0, 80))}; ${FORM}`;
const NEITHER = `"### Issues Found" holds neither an issue nor "None."; ${FORM}`;
const only = (r: ReturnType<typeof section>, problem: string) => r.problems.length === 1 && r.problems[0] === problem;
const sevs = (r: ReturnType<typeof section>) => r.issues.map(i => i.severity).join();
const note = (name: string, lines: string[]) => { const r = section(lines); assert(r.ok && r.issues.length === 0, name, JSON.stringify([r.problems, r.issues])); };

for (const line of ['1. [HIGH] x', '1) [HIGH] x', '(1) [HIGH] x', '1. **[HIGH]** x', '**1. [HIGH] x**', '[HIGH] x', '### [HIGH] x', '`[HIGH]` x', '``[HIGH]`` x']) {
  p = section([line]);
  assert(p.ok && p.issues.length === 1 && p.issues[0].severity === 'high' && p.issues[0].title === 'x', `R-1: "${line}" is one HIGH issue titled "x"`, JSON.stringify([p.problems, p.issues]));
}
for (const line of ['| [HIGH] x |', '[x] [HIGH] y', '1] [HIGH] x', ']( [HIGH] x']) {
  p = section([line]);
  assert(p.issues.length === 0 && only(p, unreadable(1, line)), `R-1, R-3: "${line}" is no issue line, and a sign`, JSON.stringify([p.problems, p.issues]));
}
for (const sev of ['HIGH', 'BLOCKER']) {
  p = section([`1. [${sev}] Boundary not tested`, '* Evidence: no test at 500', '* Expected: a test at 500', '* Actual: none']);
  assert(p.model_status === 'pass' && p.issues[0]?.evidence === 'no test at 500' && p.issues[0].expected === 'a test at 500' && p.issues[0].actual === 'none' && tighten(p, out) === 'fail', `R-2: a numbered ${sev} issue has its parts and turns a PASS into fail`, JSON.stringify(p.issues));
}
for (const line of ['Issue 2: [HIGH] x', 'Issue 2: [High] x', 'Boundary not tested [high]', '1. HIGH: x', '**HIGH** x', 'High: x', 'High - x', '1. [High] x', '`[High]` x', '[HIGH/MEDIUM] x', '* [R-1] holds', '* [CRITICAL] x', 'HIGH- x', '2. HIGH- x', 'HIGH-', 'HIGH-- x', '* `[CRITICAL]` x', '- `[CRITICAL]` x', '* **`[CRITICAL]`** x', '* `[R-1]` holds', '* _[CRITICAL]_ x', '‘[HIGH] x’', '[HIGH-1] x', '[HIGH-MEDIUM] x', 'High \u2012 x', 'High\u2011 x', '[HIGH-SEVERITY] x', '1. [SEVERITY-HIGH] x', 'Issue 2: [HIGH-SEVERITY] x', 'See [HIGH-level design](docs/x.md)', 'See [HIGH\u2011level design](docs/x.md)', 'HIGH-1: x', 'HIGH-MEDIUM: x', 'HIGH-1 x', 'High-1: x', '2. High-Medium: x', 'HIGH\u20111 - x']) {
  p = section([line]);
  assert(only(p, unreadable(1, line)), `R-3: "${line}" is a sign of an issue that cannot be read`, JSON.stringify(p.problems));
}
p = section(['#### HIGH', 'Boundary not tested']);
assert(only(p, unreadable(1, '#### HIGH')), 'E-4: a heading over a group of issues without brackets is a sign', JSON.stringify(p.problems));
p = section(['Boundary not tested', '* Evidence: no test at 500']);
assert(only(p, unreadable(1, '* Evidence: no test at 500')), 'R-3: a part before the first issue is a sign', JSON.stringify(p.problems));
p = section(['None.', '* Evidence: no test']);
assert(only(p, unreadable(1, '* Evidence: no test')), 'E-6: the none word and a part below it is a sign', JSON.stringify(p.problems));
p = section(['* [LOW] a', '* Evidence: e', 'Issue 2: [HIGH] b']);
assert(only(p, unreadable(1, 'Issue 2: [HIGH] b')), 'E-2: a sign is seen inside a part too', JSON.stringify(p.problems));
p = section(['* [LOW] a', '* Evidence: e', '2. [HIGH] b']);
assert(p.ok && sevs(p) === 'low,high' && p.issues[0].evidence === 'e', 'E-1: a numbered issue line under a part is a second issue, not more evidence', JSON.stringify(p.issues));
p = section(['* [LOW] a', '* Evidence: two places:', '1. the first', '2) the second']);
assert(p.ok && p.issues.length === 1 && p.issues[0].evidence === 'two places:\n1. the first\n2) the second', 'E-3: numbered lines without a severity stay evidence', JSON.stringify(p.issues));
p = section(['* [LOW] a', '* Evidence: the log holds', '```', '1. [HIGH] x', '```']);
assert(sevs(p) === 'low,high', 'E-12: an issue line in a fenced block begins a new issue', JSON.stringify([p.problems, p.issues]));
p = section(['### Issue 1', '* [HIGH] b', '* Evidence: e']);
assert(p.ok && p.issues.length === 1 && p.issues[0].evidence === 'e', 'E-5: a heading above an issue is a note', JSON.stringify([p.problems, p.issues]));
p = section(['None.', '* [HIGH] b']);
assert(p.ok && sevs(p) === 'high', 'E-7: the none word and an issue: the issue counts', JSON.stringify([p.problems, p.issues]));
p = section(['* [LOW] a', '* Expected: the form `* [HIGH] x` and [HIGH] in the title']);
assert(p.ok && p.issues.length === 1, 'E-8: the first line of a part that names a severity in brackets is no sign', JSON.stringify(p.problems));

for (const lines of [[], ['The boundary is not tested.'], ['None of the tests covers the boundary.']]) {
  p = section(lines);
  assert(only(p, NEITHER), `R-4, R-7: ${JSON.stringify(lines)} holds neither an issue nor the none word`, JSON.stringify(p.problems));
}
for (const none of ['None.', '- None', '**None.**', 'None. All rows hold.']) note(`R-4: "${none}" is the none word`, [none]);
p = section(['HIGH: Boundary not tested']);
assert(only(p, unreadable(1, 'HIGH: Boundary not tested')), 'R-4, R-7: a section with a sign and no none word gives one problem, that of the sign', JSON.stringify(p.problems));
const noNone = { ...out, issues: { ...out.issues!, none_text: undefined } };
assert(section([], noNone).ok, 'R-4: a template set without a none word has no problem for an empty section');
p = parse(answer().replace('### Issues Found', '### Gaps'));
assert(only(p, 'heading "### Issues Found" is missing'), 'E-10: a missing issues heading gives that problem only', JSON.stringify(p.problems));
p = parse(answer().replace('### Issues Found\nNone.', '### Issues Found\n### Issues Found'));
assert(only(p, 'heading "### Issues Found" occurs 2 times'), 'E-10: a repeated issues heading gives that problem only', JSON.stringify(p.problems));

for (const line of ['I found no BLOCKER or HIGH defect', 'Low risk overall.', 'High-level summary: no defects', '[R-1] holds', '1. [R-1] holds', '### [R-1] holds', 'the line `1. [HIGH] x` is read', 'the line "1. [HIGH] x" is read', '`1. [HIGH] x`', '"1. [HIGH] x"', 'HIGH-level', '`[CRITICAL]` x', '* `[CRITICAL] x` is quoted', '“[HIGH] x”', 'the line “[HIGH] x” is read', 'See [high-level design](docs/x.md)', 'HIGH\u2011level summary', '"Boundary not tested" (HIGH) is fixed.', '`tighten`: HIGH and BLOCKER still fail.', '- `severity`: high', '**`severity`**: high', '\u201Cx\u201D: high', '\u201Ex\u201C - high', '\u00ABx\u00BB HIGH', '\u00AB[HIGH] x\u00BB', '\u201E[HIGH] x\u201C', '``[HIGH] x``', 'the line ``a `[HIGH]` b`` is read', '[high-level design](docs/x.md) was read', 'HIGH-2nd floor', 'HIGH-MEDIUM-level summary', 'High-1 priority list', 'High-level HIGH: x', '1. [high-level design](docs/x.md) was read', '### [High-level] notes']) {
  note(`R-5: "${line}" stays a note`, ['None.', line]);
}

p = section(['1. [High] a', 'HIGH: b']);
assert(only(p, unreadable(2, '1. [High] a')), 'E-13, R-7: two signs give one problem with both counted', JSON.stringify(p.problems));
const long = `HIGH: ${'y'.repeat(200)}`;
p = section([long]);
assert(only(p, unreadable(1, long)) && !p.problems[0].includes('y'.repeat(75)), 'E-11, R-7: the problem shows the first 80 characters of the line', JSON.stringify(p.problems));
const other = { ...out, issues: { ...out.issues!, severities: [{ word: 'SEV1', key: 'high', blocking: true }, { word: 'SEV2', key: 'low', blocking: false }] } };
p = section(['1. [SEV1] x'], other);
assert(p.ok && sevs(p) === 'high' && tighten(p, other) === 'fail', 'E-9: other severity words make issue lines', JSON.stringify([p.problems, p.issues]));
p = section(['SEV1: x'], other);
assert(p.problems.length === 1 && p.problems[0].endsWith('write each issue with its severity as "* [SEV1/SEV2] <issue>"'), 'E-9: other severity words make signs and the form', JSON.stringify(p.problems));
p = section(['None.', 'HIGH: x'], other);
assert(p.ok, 'E-9: a word the set does not declare is no sign', JSON.stringify(p.problems));

// knowle-5grc3ck: a part named again in one issue adds to the part (R-1, R-2)
p = section(['* [HIGH] a', '* Evidence: "one"', '* Evidence: "two"', 'more of two', '* Expected: x', '* Expected: y', '* Actual: z', '* Actual: w', '* [LOW] b', '* Evidence: "three"']);
assert(p.ok && p.issues[0]?.evidence === '"one"\n"two"\nmore of two' && p.issues[0].expected === 'x\ny' && p.issues[0].actual === 'z\nw', 'R-1: each part keeps the text of every line that names it, in order', JSON.stringify(p.issues));
assert(p.issues.length === 2 && p.issues[1].evidence === '"three"', 'E-1: the next issue starts with empty parts', JSON.stringify(p.issues));
p = section(['* [HIGH] a', '* Evidence: one', '* Actual: z', '', '- Evidence: two']);
assert(p.issues[0]?.evidence === 'one\ntwo' && p.issues[0].actual === 'z', 'E-2: another part and a blank line may stand between the two', JSON.stringify(p.issues));
p = section(['* [HIGH] a', '* Evidence:', '* Evidence: one', '* Evidence:']);
assert(p.issues[0]?.evidence === 'one', 'E-3: a part line without text adds nothing, no empty line', JSON.stringify(p.issues));
p = section(['* [HIGH] a', '* Evidence: "one"', '* Evidence:', 'two', '* Actual:', 'z']);
assert(p.issues[0]?.evidence === '"one"\ntwo' && p.issues[0].actual.trim() === 'z', 'E-4: a part line without text adds no text of its own, the lines below go on in its part', JSON.stringify(p.issues));

const missingAs = (line: string) => parse(answer().replace('### Missing Evidence\nNone.', () => `### Missing Evidence\n${line}`));
for (const mark of ['1.', '1)', '(1)']) {
  p = missingAs(`${mark} R-4 has no test`);
  assert(p.missing_evidence.join('|') === 'R-4 has no test' && tighten(p, out) === 'needs_review', `R-6: "${mark}" starts an item of the missing evidence`, JSON.stringify(p.missing_evidence));
  p = missingAs(`${mark} None.`);
  assert(p.missing_evidence.length === 0, `R-6: "${mark} None." is no item`, JSON.stringify(p.missing_evidence));
}

const stored = JSON.parse(readFileSync(new URL('./fixtures/check-answers-2026-12-25.json', import.meta.url), 'utf8')) as Array<{ record: string; text: string }>;
const WANT = ['high,high,medium,medium,medium,low,low,low', 'high,high,medium,low'];
assert(stored.length === 2, 'R-10: the fixture holds the two stored answers');
stored.forEach((a, i) => {
  const r = parseValidation(a.text, out, []);
  assert(r.ok && sevs(r) === WANT[i] && r.issues.every(x => x.title && x.evidence && x.expected && x.actual), `R-10: ${a.record}: ${WANT[i].split(',').length} issues with their parts`, JSON.stringify([r.problems, sevs(r)]));
});

// R-12: the docs say what the reader does
const doc = (path: string): string[] => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').split('\n');
assert(doc('.claude/rules/pr-flow.md').filter(l => l.startsWith('- ') && ['issue line', 'asks again', 'note'].every(w => l.includes(w))).length === 1, 'R-12: one bullet of .claude/rules/pr-flow.md names the issue line, when kg asks again and the note');
assert(doc('docs/key-files.md').some(l => l.includes('src/pr/verdict.ts') && l.includes('issue line')), 'R-12: the row of src/pr/verdict.ts in docs/key-files.md names the issue line');
assert(doc('.claude/rules/pr-flow.md').some(l => l.startsWith('- Issue lines') && l.includes('A part named again in the same issue adds a line to it.')), 'R-9 (knowle-5grc3ck): the bullet Issue lines says that a part named again adds to the part');

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
