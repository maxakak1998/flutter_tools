#!/usr/bin/env npx tsx
/** roles-parse over the shipped template texts and hand-made texts (spec 6.3, 7.2). Pure. */
import { loadTemplateSet, shippedTemplatesDir, type TemplateSet } from '../src/pr/templates.js';
import { parseFile, parseItemLine, sectionName, splitRow } from '../src/pr/roles-parse.js';
import { checkStructure } from '../src/pr/lint.js';
import { renderSkeleton, renderDocument, formatItem, epicText, tableRow } from '../src/pr/render.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const set = loadTemplateSet(shippedTemplatesDir(), 'shipped').set as TemplateSet;
const P = (name: string, text?: string) => parseFile(name, text ?? set.texts[name], set.roles[name]);

const epic = P('EPIC');
assert(epic.sections.map(s => sectionName(s.decl)).join() === 'in_short,problem,goal,terms,users,user_journey,business_rules,assumptions_constraints,out_of_scope,acceptance_criteria', 'EPIC: every declared section found in order');
assert(epic.items.map(i => i.id).join() === 'BR-1,BR-2,BR-3,AC-1,AC-2', 'EPIC: items of the declared lists only (the Users bullets are prose)');
assert(epic.items[3].role === 'acceptance_criteria' && epic.items[3].text.startsWith('When a customer selects invoices'), 'item role and text');

const output = P('OUTPUT');
const r1 = output.items.find(i => i.id === 'R-1');
assert(r1?.refs.join() === 'AC-2,BR-2' && r1.checked === false && r1.text === 'User can export up to 500 invoices.', 'checkbox item: refs, unchecked, text without tag and refs', JSON.stringify(r1));
assert(output.items.filter(i => i.role === 'edge_cases').length === 3 && output.badItems.length === 0, 'OUTPUT: three edge cases, no bad item');

const todo = P('TODO');
assert(todo.sections.filter(s => s.decl.role === 'phases').length === 4, 'TODO: four phase sections');
assert(todo.items.find(i => i.id === 'T-2.1')?.phase === 2, 'a task knows its phase');
// U4b: the optional Problems section (role problems, bullet list, prefix PB)
assert(todo.sections.some(s => s.decl.role === 'problems') && !todo.items.some(i => i.role === 'problems') && todo.badItems.length === 0, 'Problems: the none-text section parses with no item');
const withPb = P('TODO', set.texts.TODO.replace(/## Problems\nNone\.\n?$/, '## Problems\n- [PB-1] The fixture is flaky on CI.\n- [PB-2] The mock hides the 500 case.\n'));
assert(withPb.items.filter(i => i.role === 'problems').map(i => i.id).join() === 'PB-1,PB-2' && withPb.items.find(i => i.id === 'PB-1')?.text === 'The fixture is flaky on CI.' && withPb.badItems.length === 0, 'Problems: bullet items PB-n are parsed with their text', JSON.stringify(withPb.items.filter(i => i.role === 'problems')));
assert(todo.parts.filter(p => p.role === 'phase_goal').length === 4 && todo.parts.every(p => p.value.length > 0), 'parts: four goals and definitions of done, none empty');
{
  const list = { marker: 'checkbox', id_prefix: 'T', id_scope: 'phase' } as never;
  const at = (raw: string) => parseItemLine(raw, list, 'tasks', 'TODO.md', 1, 1) as { refs: string[]; after: string[]; text: string };
  const both = at('- [ ] [T-1.2] Do it (R-1) (after T-1.1, T-1.3)');
  assert(both.refs.join() === 'R-1' && both.after.join() === 'T-1.1,T-1.3' && both.text === 'Do it', '(after T-x) after the refs: refs, after and text split', JSON.stringify(both));
  const only = at('- [ ] [T-1.2] Do it (after T-1.1)');
  assert(only.refs.length === 0 && only.after.join() === 'T-1.1' && only.text === 'Do it', '(after T-x) alone', JSON.stringify(only));
  const none = at('- [ ] [T-1.2] Do it (R-1)');
  assert(none.after.length === 0 && none.refs.join() === 'R-1', 'an item without it has after = []');
  // lint-agree-c6 R-5: any number of trailing (after ...) groups and one refs group, in any order
  const two = at('- [ ] [T-1.3] Do it (R-1) (after T-1.1) (after T-1.2)');
  assert(two.refs.join() === 'R-1' && two.after.join() === 'T-1.1,T-1.2' && two.text === 'Do it', 'R-5: two after groups give the union in written order and keep the refs', JSON.stringify(two));
  const refsLast = at('- [ ] [T-1.3] Do it (after T-1.1) (EV-1)');
  assert(refsLast.refs.join() === 'EV-1' && refsLast.after.join() === 'T-1.1' && refsLast.text === 'Do it', 'E-4: the refs group last still links and the wait holds', JSON.stringify(refsLast));
  const sandwiched = at('- [ ] [T-1.4] Do it (after T-1.1) (R-2) (after T-1.3)');
  assert(sandwiched.refs.join() === 'R-2' && sandwiched.after.join() === 'T-1.1,T-1.3' && sandwiched.text === 'Do it', 'R-5: a refs group between two after groups is read', JSON.stringify(sandwiched));
  const dup = at('- [ ] [T-1.4] Do it (R-2) (after T-1.1) (after T-1.1, T-1.2)');
  assert(dup.after.join() === 'T-1.1,T-1.2', 'E-5: a task named by two after groups is one wait', JSON.stringify(dup));
}
const t13 = todo.items.find(i => i.id === 'T-1.1');
assert(t13?.text.includes('(invoice IDs, requester, scope)') === true && t13.refs.join() === 'R-3', 'parentheses inside the text are text; only the trailing id list is refs');

const ev = P('EVIDENCE');
const table = ev.tables[0];
assert(table?.headers.join('|') === 'Requirement|Evidence|Status' && table.rows.length === 2, 'EVIDENCE: the table header and its two example rows');
assert(ev.sections.find(s => s.decl.role === 'reproduce_failure')?.body.some(b => b.text.startsWith('### ')) === true, 'an undeclared ### heading stays in its section');
assert(ev.parts.find(p => p.role === 'change_ref')?.value === '`<PR URL>`', 'summary part value');

// hand-made mistakes
const bad = P('OUTPUT', set.texts.OUTPUT.replace('- [ ] [R-3] Export returns an export ID. (AC-1)', '- [ ] Export returns an export ID. (AC-1)').replace('- [E-2]', '- [X-2]'));
assert(bad.badItems.length === 2 && bad.badItems[0].reason === 'item has no id (expected prefix R)', 'no id and wrong prefix are bad items', JSON.stringify(bad.badItems));
const badPhase = P('TODO', set.texts.TODO.replace('[T-2.1]', '[T-3.9]'));
assert(badPhase.badItems.some(b => b.reason.includes('T-2.<n>')), 'a task id in the wrong phase is a bad item');
const unchecked = P('OUTPUT', set.texts.OUTPUT.replace('- [ ] [R-2]', '- [R-2]'));
assert(unchecked.badItems.some(b => b.reason.startsWith('expected a checkbox item')), 'a bullet in a checkbox list is a bad item');
const ticked = P('TODO', set.texts.TODO.replace('- [ ] [T-1.1]', '- [x] [T-1.1]'));
assert(ticked.items.find(i => i.id === 'T-1.1')?.checked === true, 'a ticked task');

const fenced = P('EVIDENCE', set.texts.EVIDENCE.replace('## 5. Notes', '```\n## 5. Notes\n```\n## 5. Notes'));
assert(fenced.sections.filter(s => s.decl.role === 'notes').length === 1, 'a heading inside a fenced block is not a heading');

assert(splitRow('| [R-1] a \\| b | run:r-1 | PASS |').join('#') === '[R-1] a | b#run:r-1#PASS', 'splitRow honours \\|');

const cited = P('OUTPUT', set.texts.OUTPUT.replace('Happy-path test', 'Happy-path test `test:test/export_test.dart::exports selected invoices` and `file:lib/export.dart:12`'));
const c = cited.citations;
assert(c.some(x => x.kind === 'test' && x.path === 'test/export_test.dart' && x.name === 'exports selected invoices' && x.item === 'EV-1'), 'test citation with a name holding spaces, attributed to its item', JSON.stringify(c));
assert(c.some(x => x.kind === 'file' && x.path === 'lib/export.dart' && x.line === 12), 'file citation with a line');
const urlCited = P('OUTPUT', set.texts.OUTPUT.replace('Happy-path test', 'Happy-path test `node --import=file:///tmp/x` and `file:src/a.ts:3`')).citations;
assert(!urlCited.some(x => x.path.includes('tmp/x')) && urlCited.some(x => x.kind === 'file' && x.path === 'src/a.ts' && x.line === 3), 'a file:// URL is not a file: citation; file:src/a.ts:3 still is', JSON.stringify(urlCited));

// --- render.ts: skeletons parse back with every section found and nothing filled
for (const name of set.set.files) {
  const skel = renderSkeleton(set.roles[name], 'Racing deeplink');
  const back = P(name, skel);
  const declared = (set.roles[name].sections ?? []).length;
  assert(back.sections.length === declared && back.items.length === 0 && back.badItems.length === 0, `skeleton of ${name}: ${declared} sections, no items`, skel);
}
const skelEv = renderSkeleton(set.roles.EVIDENCE, 'x');
assert(skelEv.includes('| Requirement | Evidence | Status |') && skelEv.includes('| --- | --- | --- |'), 'skeleton writes the table header and separator');
assert(!skelEv.includes('Briefly describe') && !skelEv.includes('<PR URL>'), 'skeleton has no example text');
assert(renderSkeleton(set.roles.TODO, 'Racing deeplink').includes('## Phase 1: Racing deeplink'), 'a repeating heading is written once with n=1 and the title');

// round trip: render items, parse them back
const out2 = renderDocument(set.roles.OUTPUT, 'x', d => {
  if (d.role === 'requirements') return { items: [{ id: 'R-1', text: 'A | b.', refs: ['AC-1'], checked: true }] };
  if (d.role === 'edge_cases') return { items: [{ id: 'E-1', text: 'Edge.', refs: ['R-1'] }] };
  if (d.role === 'evidence_required') return { items: [{ id: 'EV-1', text: 'Test.', refs: ['R-1', 'E-1'] }] };
  return { lines: ['Prose.'] };
});
const back2 = P('OUTPUT', out2);
assert(back2.items.map(i => `${i.id}:${i.refs.join('+')}:${i.checked}`).join() === 'R-1:AC-1:true,E-1:R-1:null,EV-1:R-1+E-1:false', 'items render and parse back', out2);
assert(formatItem({ marker: 'checkbox', id_prefix: 'R' }, { id: 'R-2', text: 'T.' }) === '- [ ] [R-2] T.', 'formatItem: an unchecked item without refs');
assert(tableRow(['[R-1] a | b', 'x']) === '| [R-1] a \\| b | x |', 'tableRow escapes |');
const todo2 = renderDocument(set.roles.TODO, 'x', (d, i) => ({ title: `P${i + 1}`, parts: { phase_goal: `G${i + 1}`, tasks: [{ id: `T-${i + 1}.1`, text: 'Do.', refs: ['R-1'], checked: true }], definition_of_done: 'Done.' } }), { phases: 2 });
const back3 = P('TODO', todo2);
assert(back3.items.map(i => i.id).join() === 'T-1.1,T-2.1' && back3.parts.filter(p => p.role === 'phase_goal').map(p => p.value).join() === 'G1,G2', 'repeating sections render with their parts');
const et = epicText(set.roles.EPIC, 'Bulk export', '# Problem\nText.');
assert(et === 'EPIC: Bulk export\n\n# Problem\nText.\n', 'epicText: title line, blank line, description', JSON.stringify(et));


// knowle-1csz67m E-5: an undeclared heading of the same or a smaller level ends the open section
{
  const out = set.texts.OUTPUT;
  const o = (text: string) => P('OUTPUT', text);
  const noBad = (text: string) => o(text).badItems.length === 0;
  const tail = o(`${out.trimEnd()}\n## Choices\n- 1. keep it\n`);
  assert(tail.badItems.length === 0 && tail.items.some(i => i.id === 'EV-1'), 'E-5: ## Choices after the last section: no bad item for its lines', JSON.stringify(tail.badItems));
  const mid = o(out.replace('## Edge Cases / Failure Cases', '## Choices\n- 1. keep it\n## Edge Cases / Failure Cases'));
  assert(mid.badItems.length === 0 && mid.items.filter(i => i.role === 'requirements').length === o(out).items.filter(i => i.role === 'requirements').length && mid.items.filter(i => i.role === 'edge_cases').length === 3, 'E-5: ## Choices between two sections: the items around it still parse', JSON.stringify(mid.badItems));
  const deeper = o(out.replace('## Evidence Required', '## Evidence Required\n### Notes\n- note'));
  assert(deeper.badItems.some(b => b.line > 0 && b.reason.length > 0), 'E-5: a deeper ### heading stays in the section, its bullet is still a bad item');
  const typo = checkStructure(o(out.replace('## Evidence Required', '## Evidence Requird')), set.roles.OUTPUT);
  assert(typo.some(x => x.rule === 'P2' && x.reason.includes('is missing')), 'E-5: a misspelled required heading is still P2 missing', JSON.stringify(typo));
  const ep = set.texts.EPIC;
  assert(P('EPIC', `${ep.trimEnd()}\n# Choices\n- 1. keep it\n`).badItems.length === 0 && P('EPIC', ep).items.length === 5, 'E-5: an Epic with # Choices after Acceptance criteria: no bad item');
  // a line indented by 4 or more is code, as in Markdown: TAP output captured into Test Result must not end its section
  const ev = set.texts.EVIDENCE.replace('## 3. Test Result', '## 3. Test Result\n    # tests 12\n    # pass 12\n  # note');
  const evSec = P('EVIDENCE', ev).sections.find(x => x.decl.role === 'test_result');
  assert(!!evSec && evSec.body.some(b => b.text.trim() === '# pass 12') && evSec.body.some(b => b.text.trim() === '# note') === false, 'E-5: lines indented by 4 spaces stay in their section; one indented by 2 is a heading and ends it', JSON.stringify(evSec?.body.map(b => b.text)));
  const fencedHash = o(out.replace('- [ ] [EV-1]', '```\n# comment\n```\n- [ ] [EV-1]'));
  assert(noBad(out.replace('- [ ] [EV-1]', '```\n# comment\n```\n- [ ] [EV-1]')) && fencedHash.items.some(i => i.id === 'EV-1') && checkStructure(fencedHash, set.roles.OUTPUT).every(x => x.rule !== 'P2'), 'E-5: a # line inside a fenced block ends nothing');
}

// Epic knowle-jpcdd00 E-9: a fence is three backticks with at most three spaces in front (the heading rule's own limit);
// run output captured into Test Result is written four spaces in, and a line such as "     ```bash" in it is output, not a fence
{
  const TR = '## 3. Test Result\n';
  const withTr = (body: string) => set.texts.EVIDENCE.replace(TR, `${TR}${body}\n`);
  const roleOf = (text: string) => P('EVIDENCE', text).sections.map(s => sectionName(s.decl));
  const deepFence = roleOf(withTr('    run output:\n     ```bash'));
  assert(deepFence.includes('reproduce_failure') && deepFence.includes('notes'), 'E-9: a line of five spaces and three backticks opens no block, the later sections are found', deepFence.join());
  const noIndent = roleOf(withTr('```'));
  assert(!noIndent.includes('notes'), 'E-9: three backticks with no space in front still open a block');
  const three = roleOf(withTr('   ```'));
  assert(!three.includes('notes'), 'E-9: three spaces and three backticks still open a block');
  const four = roleOf(withTr('    ```'));
  assert(four.includes('notes'), 'E-9: four spaces and three backticks open no block');
  const deepP2 = checkStructure(P('EVIDENCE', withTr('     ```bash')), set.roles.EVIDENCE);
  assert(deepP2.every(x => x.rule !== 'P2'), 'E-9: such a line causes no P2', JSON.stringify(deepP2));
}

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
