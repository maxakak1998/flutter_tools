#!/usr/bin/env npx tsx
/**
 * Epic wording checks (P5: a name the terms section does not explain; P6: a claimed number with no source; P2: no summary),
 * against `kg pr epic check` and `kg pr lint`, plus the shipped template text (version 5, R/E/EV lines, summary, examples).
 * Temp folders only.
 */
import { mkdtempSync, writeFileSync, readFileSync, rmSync, realpathSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { checkEpic, fullTemplateCheck, shortCheckProblems } from '../src/pr/lint.js';
import { sentencesOf } from '../src/pr/epic-quality.js';
import * as agentReview from '../src/pr/agent-review.js';
import { shippedTemplatesDir, loadTemplateSet, type TemplateSet } from '../src/pr/templates.js';
import { makePrProject, epicDescription, FIX_TITLE } from './fixtures/pr-fixture.js';
import { makeGoodPacketCopy } from './fixtures/pr-fixture.js';
import { assert, lint, ids, finish } from './fixtures/pr-lint-helpers.js';

const set = loadTemplateSet(shippedTemplatesDir(), 'shipped').set as TemplateSet;
const roles = set.roles[set.set.bead];
const heading = (key: string) => roles.sections!.find(s => s.key === key || s.role === key)!.heading;
const termsH = heading('terms');
const problemH = heading('problem');
const journeyH = heading('user_journey');
const summaryH = heading('in_short');
const goodEpic = epicDescription(set);
const rules = (text: string) => checkEpic(set, text, 'draft').map(v => v.rule).join(',');
/** Replace the body line of a section (`Text for <key>.` lines of the fixture) with `text`. */
const put = (epic: string, key: string, text: string) => epic.replace(`Text for ${key}.`, text);

assert(rules(goodEpic) === '', 'a generated Epic with Terms None passes (no backticked name, no file path)', rules(goodEpic));

// ---------- terms ----------
const withName = put(goodEpic, 'goal', 'Make `lintRules` stricter.');
assert(rules(withName) === 'P5', 'a backticked name that Terms (None) does not explain gives P5', rules(withName));
const v = checkEpic(set, withName, 'draft');
assert(v[0].reason.includes('lintRules') && v[0].file === 'draft' && v[0].line !== undefined, 'P5 names the term and its line', JSON.stringify(v[0]));
const explained = withName.replace(`${termsH}\n${roles.sections!.find(s => s.role === 'terms')!.none_text}`, `${termsH}\n- \`lintRules\`: checks the four packet files.`);
assert(rules(explained) === '', 'the same Epic with a Terms item passes', rules(explained));
const plainItem = withName.replace(`${termsH}\n${roles.sections!.find(s => s.role === 'terms')!.none_text}`, `${termsH}\n- lintRules: checks the four packet files.`);
assert(rules(plainItem) === '', 'a Terms item whose name has no backticks explains the backticked name', rules(plainItem));
const noExplanation = withName.replace(`${termsH}\n${roles.sections!.find(s => s.role === 'terms')!.none_text}`, `${termsH}\n- \`lintRules\`:`);
assert(rules(noExplanation).includes('P5'), 'a Terms item with a name and no explanation does not explain it', rules(noExplanation));
const withPath = put(goodEpic, 'goal', 'Edit src/pr/lint.ts and see https://example.com/a/b.html (source: file:src/pr/lint.ts:12).');
const pathHits = checkEpic(set, withPath, 'draft');
assert(pathHits.length === 1 && pathHits[0].reason.includes('src/pr/lint.ts'), 'a file path outside sources gives P5 once; a URL and the path inside a source do not', JSON.stringify(pathHits));
const twice = put(put(goodEpic, 'goal', 'Use `x`.'), 'problem', 'Also `x` here.');
assert(checkEpic(set, twice, 'draft').filter(x => x.rule === 'P5').length === 1, 'a name used twice is reported once');
const cited = put(goodEpic, 'goal', 'See `file:lib/export.dart`, `file:Makefile:4` and `test:test/export_test.dart::rejects 501 invoices`, also file:src/pr/lint.ts:9.');
assert(rules(cited) === '', 'a file or test citation is a source, not a P5 term', rules(cited));
const barePath = put(goodEpic, 'goal', 'See `lib/export.dart` for it.');
assert(rules(barePath) === 'P5', 'a bare backticked path is still a P5 term', rules(barePath));
const inTerms = put(goodEpic, 'goal', 'Use `x`.').replace(`${termsH}\n${roles.sections!.find(s => s.role === 'terms')!.none_text}`, `${termsH}\n- \`x\`: a thing.\n- \`y\`: another thing, never used.`);
assert(rules(inTerms) === '', 'names inside Terms are not checked, and an unused item is harmless', rules(inTerms));

// the terms section holds items or exactly the none-text, nothing else (BR-4)
const noneText = roles.sections!.find(s => s.role === 'terms')!.none_text!;
const termsWith = (epic: string, body: string) => epic.replace(`${termsH}\n${noneText}`, `${termsH}\n${body}`);
const prose = termsWith(goodEpic, 'This Epic has nothing to explain.');
assert(rules(prose) === 'P5' && checkEpic(set, prose, 'draft')[0].reason.includes('This Epic has nothing to explain.'), 'free prose under Terms gives P5 and names the line', rules(prose));
assert(rules(termsWith(goodEpic, `${noneText}\nBut also this.`)).includes('P5'), 'None plus other text under Terms gives P5');
assert(rules(termsWith(goodEpic, `${noneText}\n- a: b.`)).includes('P5'), 'None plus an item under Terms gives P5');
assert(rules(termsWith(goodEpic, '- a name with no colon')) === 'P5', 'an item with no explanation under Terms gives P5');
assert(rules(termsWith(goodEpic, '- a: its meaning.\n- b: another meaning.')) === '', 'only real items under Terms pass');

// paths without an extension, and folders (BR-4 / AC-1); plain words with a slash are not paths
for (const [path, word] of [['scripts/setup-hooks', 'an extensionless file'], ['.knowledge-graph/state/pr/', 'a folder with a trailing slash'], ['src/pr/epic', 'a path with two slashes'], ['.claude/rules', 'a hidden folder']] as const) {
  const hit = checkEpic(set, put(goodEpic, 'goal', `See ${path} for it.`), 'draft');
  assert(hit.length === 1 && hit[0].rule === 'P5' && hit[0].reason.includes(path), `${word} (${path}) gives P5`, JSON.stringify(hit));
}
assert(rules(put(goodEpic, 'goal', 'Use and/or, read/write, yes/no, input/output, 1/2, km/h and 2026/12/16 freely.')) === '', 'and/or, read/write, fractions and slash dates are not paths');

// ---------- sources ----------
const unsourced = put(goodEpic, 'problem', 'The owner needed 4 chat rounds.');
const u = checkEpic(set, unsourced, 'draft');
assert(u.length === 1 && u[0].rule === 'P6' && u[0].reason.includes('The owner needed 4 chat rounds.'), 'a number in Problem with no source gives P6 naming the sentence', JSON.stringify(u));
assert(rules(put(goodEpic, 'problem', 'The owner needed 4 chat rounds (source: human:owner chat).')) === '', 'the same sentence with a source passes');
assert(rules(put(goodEpic, 'problem', 'It cost 4 rounds (source: file:a/b.ts:3; kg:chunk 12).')) === '', 'several sources joined by semicolons pass');
assert(rules(put(goodEpic, 'user_journey', 'Step takes 3 seconds.')) === 'P6', 'a number in User journey with no source gives P6');
assert(rules(put(goodEpic, 'goal', 'Allow 500 invoices.')) === '', 'a number in Goal is a target: no source needed');
assert(rules(put(goodEpic, 'problem', 'On 2026-12-11 AC-1 and T6 and PR5 failed (item BR-2).')) === '', 'dates, ids and mixed words are not numbers');
assert(rules(put(goodEpic, 'user_journey', '1. Run the step.')) === '' && rules(put(goodEpic, 'problem', 'See `step 4`.').replace(`${termsH}\n${roles.sections!.find(s => s.role === 'terms')!.none_text}`, `${termsH}\n- step 4: the fourth step.`)) === '', 'a list number and a number inside backticks are not claims');
assert(rules(put(goodEpic, 'problem', 'It cost 4 rounds (source: rumor:somebody).')) === 'P6', 'a source of an unknown kind gives P6');
assert(rules(put(goodEpic, 'problem', 'It cost 4 rounds (source: file:).')) === 'P6', 'a source with no value gives P6');
assert(rules(put(goodEpic, 'problem', 'It cost 4 rounds (source: file:x) and more.')) === 'P6', 'a source not at the sentence end gives P6');
assert(rules(put(goodEpic, 'problem', 'Sad. It cost 4 rounds (source: human:owner, "a. b"). Fine.')) === '', 'only the sentence with the number needs the source, and a dot inside brackets does not split');
assert(sentencesOf('One. Two (a. b). Three').join('|') === 'One.|Two (a. b).|Three', 'sentencesOf splits outside brackets only');

// ---------- summary ----------
const noSummary = goodEpic.replace(new RegExp(`${summaryH}\\n[^\\n]*\\n`), '');
const ns = checkEpic(set, noSummary, 'draft');
assert(ns.length >= 1 && ns.every(x => x.rule === 'P2') && ns.some(x => x.reason.includes('in_short')), 'an Epic with no summary section gives P2', JSON.stringify(ns));
assert(rules(goodEpic.replace(/Text for in_short\.\n/, '')).includes('P2'), 'an Epic with an empty summary gives P2');

// ---------- both commands, end to end ----------
{
  const fx = makePrProject({ prefix: 'kg-epic-quality-' });
  try {
    const draft = join(fx.root, 'draft-epic.md');
    const title = roles.title!.line.replace('{name}', FIX_TITLE);
    const run = (body: string) => { writeFileSync(draft, `${title}\n\n${body}\n`); return fx.kg(['pr', 'epic', 'check', '--file', draft]); };
    let r = run(goodEpic);
    assert(r.status === 0 && r.out.includes('ok: draft-epic.md'), 'epic check: a good draft passes', r.out + r.errOut);
    r = run(withName);
    assert(r.status === 1 && /^P5 draft-epic\.md:\d+.*lintRules/m.test(r.out), 'epic check: an unexplained term exits 1 and names it', r.out + r.errOut);
    r = run(unsourced);
    assert(r.status === 1 && /^P6 draft-epic\.md:\d+.*4 chat rounds/m.test(r.out), 'epic check: an unsourced number exits 1 and names the sentence', r.out + r.errOut);
    r = run(noSummary);
    assert(r.status === 1 && /^P2 draft-epic\.md/m.test(r.out), 'epic check: no summary exits 1', r.out + r.errOut);
  } finally { fx.cleanup(); }
}
for (const [name, text, rule] of [['a missing term', withName, 'P5'], ['an unsourced number', unsourced, 'P6'], ['a missing summary', noSummary, 'P2']] as const) {
  const g = await makeGoodPacketCopy();
  try {
    assert((await lint(g)).exitCode === 0, `lint: the good packet passes before ${name}`);
    const f = join(g.kgDir, 'sync', 'chunks', `${g.beadRef}.json`);
    const b = JSON.parse(readFileSync(f, 'utf-8'));
    b.content = `${b.content.split('\n')[0]}\n\n${text}`;
    writeFileSync(f, JSON.stringify(b));
    await g.resync();
    const r = await lint(g);
    assert(r.exitCode === 1 && ids(r) === rule, `lint: ${name} exits 1 with ${rule}`, `[${ids(r)}] ${r.lines.join(' / ')}`);
  } finally { g.cleanup(); }
}

// ---------- the shipped template text ----------
assert(set.set.version === 5, 'the shipped set is version 5');
assert(fullTemplateCheck(set, { full: [...set.set.files] }).problems.length === 0 && shortCheckProblems(set).length === 0, 'kg pr templates check passes on the shipped set and its short texts (T6, T10)', JSON.stringify(fullTemplateCheck(set, { full: [...set.set.files] }).problems.concat(shortCheckProblems(set))));
const order = roles.sections!.map(s => s.role === 'section' ? s.key : s.role);
assert(order[0] === 'in_short' && order.indexOf('terms') === order.indexOf('goal') + 1, 'the summary opens the Epic and Terms follows Goal');
assert(roles.sections!.find(s => s.role === 'terms')!.required === true && roles.sections!.find(s => s.key === 'in_short')!.required === true, 'Terms and the summary are required');
for (const [label, texts] of [['full', set.texts], ['short', set.shortTexts!]] as const) {
  const e = texts[set.set.bead];
  assert(e.includes(summaryH) && e.includes(termsH), `${label} Epic text carries the summary and the Terms section`);
  const o = texts[set.roles[set.set.files.find(f => f !== set.set.bead && set.roles[f].sections?.some(s => s.role === 'requirements'))!].file];
  const out = (h: string, word: RegExp) => { const body = o.slice(o.indexOf(h) + h.length).split('\n')[1] ?? ''; return word.test(body); };
  assert(out('## Acceptance Criteria', /\bR id\b/) && out('## Edge Cases / Failure Cases', /\bE id\b/) && out('## Evidence Required', /\bEV id\b/), `${label} output contract: one line under each heading says what an R, an E and an EV id is`);
}
assert(/Example:/.test(set.texts[set.set.bead]) && /When .*, then /.test(set.texts[set.set.bead]) && set.shortTexts![set.set.bead].includes('Example:') && /When .*, then /.test(set.shortTexts![set.set.bead]), 'the Epic templates ask for an example per rule and "When X, then Y" criteria');
const vp = readFileSync(join(shippedTemplatesDir(), `${set.set.step_prompts.validate}.md`), 'utf-8');
assert(/plain|everyday/i.test(vp), 'the validation prompt tells the reviewer to judge plain wording');

// ---------- examples are not names; Terms folders explain the paths they hold (dogfood5b: E-1, E-2) ----------
{
  const withText = (t: string) => put(goodEpic, 'goal', t);
  const p5 = (epic: string) => checkEpic(set, epic, 'draft').filter(x => x.rule === 'P5').map(x => x.reason).join(' | ');
  assert(p5(withText('Run `kg change gate --packet x`, read `Converged: yes`, set `"opus"` or `\'x\'`.')) === '', 'E-1: a backticked command line, output line and quoted values are examples, not terms', p5(withText('Run `kg change gate --packet x`, read `Converged: yes`, set `"opus"` or `\'x\'`.')));
  assert(p5(withText('Call `lintRules` here.')).includes('lintRules'), 'E-1: a backticked single word is still a term');
  assert(p5(withText('See `src/pr/lint.ts` here.')).includes('src/pr/lint.ts'), 'E-1: a backticked path is still a term');
  assert(p5(withText('Say `"opus` or `"a\'` here.')).includes('"opus'), 'E-1: an opening quote with no closing quote is still a term', p5(withText('Say `"opus` or `"a\'` here.')));
  assert(p5(withText('Say `"a\'` here.')).includes('"a\''), 'E-1: mixed quote marks are still a term');
  const terms = (line: string) => goodEpic.replace(`${termsH}\n${noneText}`, `${termsH}\n${line}`);
  const using = (path: string) => terms('- `src/pr/`: the change-flow code.').replace('Text for goal.', `Edit ${path} now.`);
  assert(p5(using('src/pr/lint.ts')) === '', 'E-2: a Terms folder with a trailing slash explains a file inside it', p5(using('src/pr/lint.ts')));
  assert(p5(terms('- `src/pr`: the change-flow code.').replace('Text for goal.', 'Edit src/pr/lint.ts now.')) === '', 'E-2: a Terms folder without a trailing slash explains a file inside it');
  assert(p5(using('src/prx/a.ts')).includes('src/prx/a.ts'), 'E-2: a sibling folder whose name starts the same is not explained', p5(using('src/prx/a.ts')));
  const packetTerms = terms('- `.knowledge-graph/state/pr/<id>/`: the packet folder.');
  assert(p5(packetTerms.replace('Text for goal.', 'Read .knowledge-graph/state/pr/dogfood5b/OUTPUT.md now.')) === '', 'E-2: a Terms folder with an angle-bracket part explains a file in any packet folder', p5(packetTerms.replace('Text for goal.', 'Read .knowledge-graph/state/pr/dogfood5b/OUTPUT.md now.')));
  assert(p5(packetTerms.replace('Text for goal.', 'Read `.knowledge-graph/state/pr/<id>/uploads.json` now.')) === '', 'E-2: a backticked path with an angle-bracket part inside the Terms folder is explained', p5(packetTerms.replace('Text for goal.', 'Read `.knowledge-graph/state/pr/<id>/uploads.json` now.')));
  assert(p5(withText('Read .knowledge-graph/state/pr/<id>/uploads.json now.')).includes('.knowledge-graph/state/pr/<id>/uploads.json'), 'E-2: an unbacked path with an angle-bracket part is judged whole, not cut at the bracket', p5(withText('Read .knowledge-graph/state/pr/<id>/uploads.json now.')));
}

// ---------- knowle-1csz67m: file locations, item ids, grouped Terms items ----------
{
  const p5 = (epic: string, st: TemplateSet = set) => checkEpic(st, epic, 'draft').filter(x => x.rule === 'P5').map(x => x.reason).join(' | ');
  const p6 = (epic: string) => checkEpic(set, epic, 'draft').filter(x => x.rule === 'P6').length;
  const terms = (line: string) => goodEpic.replace(`${termsH}\n${noneText}`, `${termsH}\n${line}`);
  const lintTerm = terms('- src/pr/lint.ts: the lint rules');
  const goal = (epic: string, text: string) => epic.replace('Text for goal.', text);
  const prob = (epic: string, text: string) => epic.replace('Text for problem.', text);
  // E-2: a file location is its file reference for P5 and no claim for P6
  for (const loc of ['src/pr/lint.ts:721', '`src/pr/lint.ts:721`', 'src/pr/lint.ts:721:5', '`src/pr/lint.ts:721:5`', 'src/pr/lint.ts:721-730', '`src/pr/lint.ts:721-730`']) {
    assert(p5(goal(lintTerm, `See ${loc} now.`)) === '', `E-2: ${loc} is explained by the Terms item of its file`, p5(goal(lintTerm, `See ${loc} now.`)));
    assert(p6(prob(lintTerm, `It is in ${loc}.`)) === 0, `E-2: ${loc} is not a claimed number`, String(p6(prob(lintTerm, `It is in ${loc}.`))));
  }
  assert(p5(goal(goodEpic, 'See `src/pr/lint.ts:721` now.')).includes('src/pr/lint.ts') && !p5(goal(goodEpic, 'See `src/pr/lint.ts:721` now.')).includes('lint.ts:721'), 'E-2: with no Terms item, P5 names the file, not the line', p5(goal(goodEpic, 'See `src/pr/lint.ts:721` now.')));
  assert(p5(goal(goodEpic, 'See `lint.ts:74` now.')).includes('"lint.ts"'), 'E-2: a bare file name with a line is judged as the file name', p5(goal(goodEpic, 'See `lint.ts:74` now.')));
  assert(p6(prob(lintTerm, 'It is in src/pr/lint.ts:721 and touches 12 files.')) === 1, 'E-2: the claim next to a location still gives P6');
  // E-3: item ids of the set's id kinds are not names
  const idLine = (id: string) => goal(goodEpic, `Serves \`${id}\` here.`);
  for (const id of ['BR-1', 'AC-2', 'R-3', 'E-1', 'EV-2', 'T-1.2', 'PB-4']) assert(p5(idLine(id)) === '', `E-3: backticked ${id} needs no Terms item`, p5(idLine(id)));
  for (const n of ['X6', 'KG_FORMAT']) assert(p5(idLine(n)).includes(n), `E-3: backticked ${n} still needs a Terms item`);
  const other = structuredClone(set) as TemplateSet;
  for (const r of Object.values(other.roles)) for (const sec of r.sections ?? []) {
    if (sec.list?.id_prefix === 'R') sec.list.id_prefix = 'REQ';
    for (const part of sec.parts ?? []) if (part.list?.id_prefix === 'R') part.list.id_prefix = 'REQ';
  }
  assert(p5(idLine('REQ-1'), other) === '' && p5(idLine('R-3'), other).includes('R-3'), 'E-3: the id kinds come from the set: REQ passes and R needs a Terms item in a set that renames it', p5(idLine('R-3'), other));
  // E-4: a grouped Terms item explains each name
  const grouped = (line: string, text: string) => p5(goal(terms(line), text));
  assert(grouped('- `--packet ID`, `--packet`: the option', 'Use `--packet ID` or `--packet`.') === '', 'E-4: comma-joined names are both explained', grouped('- `--packet ID`, `--packet`: the option', 'Use `--packet` here.'));
  for (const j of ['/', 'and', 'or']) assert(grouped(`- \`aa\` ${j} \`bb\`: x`, 'Use `aa` and `bb`.') === '', `E-4: names joined by ${j} are both explained`, grouped(`- \`aa\` ${j} \`bb\`: x`, 'Use `aa` and `bb`.'));
  assert(grouped('- sync folder, sync id: x', 'Use `sync` here.').includes('sync') && grouped('- `aa`, plain: x', 'Use `aa`.') === '', 'E-4: plain words keep today\'s reading; a mixed list now explains its backticked name (plan-checks R-6)');
  assert(rules(terms('- `aa`, `bb`: x')) === '', 'E-4: a grouped line is accepted as an item by the Terms line-shape check', rules(terms('- `aa`, `bb`: x')));
}

// ---------- lint-agree-c6: comma Terms lists, copied fixes, labels and times, the title line ----------
{
  const p5 = (epic: string) => checkEpic(set, epic, 'draft').filter(x => x.rule === 'P5');
  const p6 = (epic: string) => checkEpic(set, epic, 'draft').filter(x => x.rule === 'P6').length;
  const terms = (line: string) => goodEpic.replace(`${termsH}\n${noneText}`, `${termsH}\n${line}`);
  const goal = (epic: string, text: string) => epic.replace('Text for goal.', text);
  const prob = (epic: string, text: string) => epic.replace('Text for problem.', text);
  const names = (epic: string) => p5(epic).map(x => x.reason).join(' | ');
  // R-1, E-1
  assert(names(goal(terms('- cat, ls, grep: commands that read files.'), 'Use `cat`, `ls` and `grep`.')) === '', 'R-1: a plain comma list explains each name', names(goal(terms('- cat, ls, grep: commands that read files.'), 'Use `cat`, `ls` and `grep`.')));
  assert(rules(terms('- cat, ls, grep: commands that read files.')) === '', 'R-1: the Terms line-shape check accepts the comma list');
  assert(names(goal(terms('- ExportId: the number of a request.'), 'Use `ExportId`.')) === '', 'E-1: a plain head without a comma is one name');
  // R-2: the suggestion is copyable
  const suggestion = (name: string) => {
    const fix = checkEpic(set, goal(goodEpic, `Use \`${name}\` here.`), 'draft').find(x => x.rule === 'P5')?.fix ?? '';
    return { fix, item: (/"(- `[^"]+`: <[^>]+>)"/.exec(fix)?.[1] ?? '').replace(/<[^>]+>/, 'a thing') };
  };
  for (const name of ['EPIC:', 'lintRules', 'src/pr/lint.ts']) {
    const s = suggestion(name);
    assert(s.item.startsWith(`- \`${name}\`: `), `R-2: the fix text suggests the backticked item for ${name}`, s.fix);
    const pasted = goal(terms(s.item), `Use \`${name}\` here.`);
    assert(rules(pasted) === '', `R-2: pasting the suggestion for ${name} into Terms makes the Epic pass`, `${rules(pasted)} | ${names(pasted)}`);
  }
  const pathFix = suggestion('src/pr/lint.ts').fix;
  assert(pathFix.includes('`src/pr/`') && pathFix.includes('file:'), 'R-2: a path name also gets the folder item and the file: citation hint', pathFix);
  assert(!suggestion('lintRules').fix.includes('file:'), 'R-2: a plain name gets no folder or citation hint', suggestion('lintRules').fix);
  // R-3, E-2
  assert(p6(prob(goodEpic, 'It came up in item 3 at 10:30 on PR #83.')) === 0, 'R-3: a label number, a #number and a time are not claims', String(p6(prob(goodEpic, 'It came up in item 3 at 10:30 on PR #83.'))));
  for (const t of ['9:05', '10:30', '9:05:07']) assert(p6(prob(goodEpic, `It ran at ${t}.`)) === 0, `R-3: the time ${t} is not a claim`);
  for (const w of ['item', 'step', 'phase', 'line', 'section', 'row', 'round', 'version', 'rule', 'task', 'part']) assert(p6(prob(goodEpic, `See ${w} 3 and ${w.toUpperCase()} 4.`)) === 0, `R-3: "${w} 3" is a label`);
  assert(p6(prob(goodEpic, 'It took 5 minutes.')) === 1, 'R-3: a real count still gives P6');
  assert(p6(prob(goodEpic, 'Fix task 3 of 12.')) === 1, 'E-2: a label number next to a real count still gives P6 for the count');
  assert(p6(prob(goodEpic, 'It took items 3 times.')) === 1, 'R-3: a plural label word is not in the list (singular only), so its number is a claim', String(p6(prob(goodEpic, 'It took items 3 times.'))));
  // R-4, E-3: the title line, only when the check is given a file
  const titleLine = roles.title!.line.replace('{name}', FIX_TITLE);
  const fileRules = (text: string) => checkEpic(set, text, 'draft', undefined, { requireTitle: true });
  assert(fileRules(`${titleLine}\n\n${goodEpic}`).length === 0, 'R-4: a file with a title line passes');
  assert(fileRules(`\n\n# ${FIX_TITLE}\n\n${goodEpic}`).length === 0, 'R-4: blank lines before the title line are skipped');
  for (const [name, text] of [['no title line', goodEpic], ['a first line that is a section heading', `# Problem\n${goodEpic}`]] as const) {
    const r = fileRules(text);
    assert(r.length >= 1 && r[0].rule === 'P2' && r[0].reason.includes('no title line'), `R-4/E-3: ${name} gives P2`, JSON.stringify(r));
  }
  assert(checkEpic(set, goodEpic, 'bead x').length === 0, 'R-4: the bead form (no option) is unchanged');
  const shared = (agentReview as unknown as { missingTitle?: (r: typeof roles) => { reason: string } }).missingTitle?.(roles);
  assert(!!shared && shared.reason.includes(roles.title!.line.replace('{name}', '<title>')), 'R-4: the shared title fault names the expected form', JSON.stringify(shared));
}

finish();
