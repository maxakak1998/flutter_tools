#!/usr/bin/env npx tsx
/**
 * Plan checks (packet plan-checks, bead knowle-9wgjnl7): the Epic check accepts a repeated source word, punctuation spans, this
 * project's bead refs and step refs, joined Terms names; P3 judges a backticked field by the shape of its template line; the Epic
 * check's X1 line names the commit and folder; the planning X4 judges only a spaced planned command. Temp folders only.
 * Each case is its own check: on the old code a failing case reports itself and the file goes on.
 */
import { mkdtempSync, writeFileSync, rmSync, realpathSync, readFileSync } from 'fs';
import { join, basename } from 'path';
import { tmpdir } from 'os';
import { spawnSync } from 'child_process';
import { checkEpic, checkPlaceholders, placeholderSource, runLint } from '../src/pr/lint.js';
import { parseFile } from '../src/pr/roles-parse.js';
import { shippedTemplatesDir, loadTemplateSet, type TemplateSet } from '../src/pr/templates.js';
import { epicDescription, epicOf, FIX_TITLE, makeGoodPacketCopy, writeBead } from './fixtures/pr-fixture.js';
import { assert, finish, edit } from './fixtures/pr-lint-helpers.js';
import { hasRule } from './fixtures/rule-id.js';

const set = loadTemplateSet(shippedTemplatesDir(), 'shipped').set as TemplateSet;
const roles = set.roles[set.set.bead];
const termsDecl = roles.sections!.find(s => s.role === 'terms')!;
const termsH = termsDecl.heading;
const goodEpic = epicDescription(set);
const put = (epic: string, key: string, text: string) => epic.replace(`Text for ${key}.`, text);
const withTerms = (epic: string, body: string) => epic.replace(`${termsH}\n${termsDecl.none_text}`, `${termsH}\n${body}`);
type EpicOpts = { requireTitle?: boolean; prefix?: string };
const epicCheck = (text: string, opts: EpicOpts = {}, root?: string) => checkEpic(set, text, 'draft', root, opts as never);
const rules = (text: string, opts: EpicOpts = {}) => epicCheck(text, opts).map(v => v.rule).join(',');
const prefixOf = (root: string) => basename(root).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 6);

async function check(name: string, fn: () => void | Promise<void>): Promise<void> {
  try { await fn(); } catch (e) { assert(false, name, `threw: ${(e as Error).message.split('\n')[0]}`); }
}

// ---------- R-1, R-2, E-1: a source group that repeats the opening word ----------
await check('R-1', () => {
  const two = put(goodEpic, 'problem', 'The owner needed 4 chat rounds (source: human:owner chat; source: file:src/pr/lint.ts:12).');
  assert(rules(two) === '', 'R-1: a source group whose parts repeat the opening word passes', rules(two));
  const mixed = put(goodEpic, 'problem', 'It cost 4 rounds (source: file:a/b.ts:3; kg:chunk 12).');
  assert(rules(mixed) === '', 'R-1: the form without a repeated word still passes', rules(mixed));
});
await check('E-1', () => {
  const bad = put(goodEpic, 'problem', 'It cost 4 rounds (source: file:src/pr/lint.ts; source: blog:x).');
  assert(rules(bad) === 'P6', 'E-1: a repeated opening word before an undeclared kind is still P6', rules(bad));
});
await check('R-2', () => {
  const v = epicCheck(put(goodEpic, 'problem', 'It cost 4 rounds.')).find(x => x.rule === 'P6');
  const fix = v?.fix ?? '';
  assert(fix.includes('; <kind>:<value>)') && fix.includes('attachment_add') && fix.includes('(source: bead:<ref>)'), 'R-2: the P6 fix shows the two-source form and the bead way out for a captured file', fix);
});

// ---------- R-3, R-4, R-5, E-2, E-3: what P5 counts as a name ----------
await check('R-3', () => {
  const t = put(goodEpic, 'goal', 'Close it with `)` and chain with `&&`, or `---`.');
  assert(rules(t) === '', 'R-3: a backticked span with no letter or digit is not a P5 name', rules(t));
});
await check('E-2', () => {
  assert(rules(put(goodEpic, 'goal', 'Close it with `a)`.')) === 'P5', 'E-2: a span with punctuation and one letter is still a name');
});
await check('R-4 refs', () => {
  const ref = 'knowle-abc1234';
  const step = `${ref}/plan-checks/T-1.1`;
  const asRef = put(goodEpic, 'goal', `The bead \`${ref}\` holds it.`);
  assert(rules(asRef, { prefix: 'knowle' }) === '', 'R-4: a backticked bead ref of the project prefix is not a P5 name', rules(asRef, { prefix: 'knowle' }));
  assert(rules(put(goodEpic, 'goal', `Task \`${step}\` does it.`), { prefix: 'knowle' }) === '', 'R-4: a backticked step ref is not a P5 name', rules(put(goodEpic, 'goal', `Task \`${step}\` does it.`), { prefix: 'knowle' }));
  assert(rules(put(goodEpic, 'goal', `Task ${step} does it.`), { prefix: 'knowle' }) === '', 'R-4: a bare step ref in a sentence is not a P5 path', rules(put(goodEpic, 'goal', `Task ${step} does it.`), { prefix: 'knowle' }));
});
await check('E-3', () => {
  const ref = 'knowle-abc1234';
  assert(rules(put(goodEpic, 'goal', `The bead \`${ref}\` holds it.`)) === 'P5', 'E-3: without a prefix a bead ref is judged as today (P5)');
  for (const other of ['kg-storing', 'upcozm-abc1234']) {
    const t = put(goodEpic, 'goal', `See \`${other}\`.`);
    assert(rules(t, { prefix: 'knowle' }) === 'P5', `E-3: with the prefix knowle, ${other} is still a name`, rules(t, { prefix: 'knowle' }));
  }
});
await check('R-5', () => {
  for (const name of ['EOF', '.ts', '--rule', 'P5', 'lib/export.dart', 'upcozm-abc1234']) {
    const t = put(goodEpic, 'goal', `See \`${name}\`.`);
    const v = epicCheck(t, { prefix: 'knowle' }).filter(x => x.rule === 'P5');
    assert(v.length === 1 && v[0].reason.includes(`"${name}"`), `R-5: ${name} is still a P5 name`, JSON.stringify(v));
  }
  const quoted = epicCheck(put(goodEpic, 'goal', 'See "src/pr/lint.ts" here.'), { prefix: 'knowle' });
  assert(quoted.length === 1 && quoted[0].rule === 'P5', 'R-5: a path inside double quotes is still P5', JSON.stringify(quoted));
});
await check('R-4 prefix', async () => {
  const { refPrefix } = await import('../src/tools/step-ref.js') as { refPrefix?: (n: string | undefined) => string };
  assert(typeof refPrefix === 'function' && refPrefix('knowledge-graph') === 'knowle' && refPrefix(undefined) === 'kg' && refPrefix('upcoz-mobile') === 'upcozm', 'R-4: refPrefix lives in src/tools/step-ref.ts and mints the same prefixes');
});

// ---------- R-6, R-7, E-4: Terms items ----------
await check('R-6', () => {
  const forms: Array<[string, string]> = [
    ['- alpha and beta: x.', 'a plain "and"'],
    ['- alpha or beta: x.', 'a plain "or"'],
    ['- alpha/beta: x.', 'a plain slash'],
    ['- `alpha`, `beta`, and `gamma`: x.', 'backticked names with an Oxford comma'],
    ['- `alpha` and beta: x.', 'a mixed form'],
  ];
  for (const [item, what] of forms) {
    const names = ['alpha', 'beta', 'gamma'].filter(n => item.includes(n));
    const t = withTerms(put(goodEpic, 'goal', `Use ${names.map(n => `\`${n}\``).join(' and ')}.`), item);
    assert(rules(t) === '', `R-6: Terms explains every name of ${what}`, rules(t) + ' | ' + epicCheck(t).map(x => x.reason).join('; '));
  }
  assert(rules(withTerms(put(goodEpic, 'goal', 'Use `alpha` and `beta`.'), '- `alpha`/`beta`: x.')) === '', 'R-6: the form accepted today (backticked names with a slash) still passes');
  assert(rules(withTerms(put(goodEpic, 'goal', 'Use `a1`.'), '- a1, b1: x.')) === '', 'R-6: plain names joined by a comma still pass');
  for (const item of ['- the `kg` tool: x.', '- run `make`: x.']) assert(rules(withTerms(goodEpic, item)) === '', `R-6: a plain name holding a backticked word is still an item (${item})`, rules(withTerms(goodEpic, item)));
  assert(rules(withTerms(put(goodEpic, 'goal', 'Use `a,b`.'), '- `a,b`: x.')) === '', 'R-6: a backticked name holding a comma is one name, as before', rules(withTerms(put(goodEpic, 'goal', 'Use `a,b`.'), '- `a,b`: x.')));
  const folder = withTerms(put(goodEpic, 'goal', 'Edit `lib/models/user.dart`.'), '- lib/models: the data classes.');
  assert(rules(folder) === '', 'R-6: a plain two-part folder item still explains a file in it', rules(folder));
  assert(rules(withTerms(goodEpic, '- `a` foo: x.')) === 'P5', 'R-6: a name that starts with a backticked word and goes on in plain text is still not an item');
});
await check('E-4', () => {
  const t = withTerms(put(goodEpic, 'goal', 'Edit `src/pr/lint.ts`.'), '- src/pr/: the change-flow code.');
  assert(rules(t) === '', 'E-4: a plain Terms folder item still explains a file in it', rules(t));
});
await check('R-7', () => {
  const v = epicCheck(withTerms(goodEpic, 'this is not an item')).find(x => x.rule === 'P5');
  assert(!!v && (v.fix ?? '').includes('joined by a comma, a slash, "and" or "or"'), 'R-7: the P5 line for a bad Terms line names the joined forms', v?.fix);
});

// ---------- R-8, E-5: P3 by the shape of the template line ----------
const evidenceRoles = set.roles.EVIDENCE;
const p3 = (name: string, text: string) => checkPlaceholders(parseFile(name, text, set.roles[name]), placeholderSource(set, name)).filter(v => v.rule === 'P3');
await check('R-8', () => {
  assert(p3('EVIDENCE', 'See <commit SHA>.').length === 1, 'R-8: a bare field is reported');
  const sentence = p3('EVIDENCE', 'Use `<EV id>` to name the proof row.');
  assert(sentence.length === 0, 'R-8: a backticked field named in a sentence is not reported', JSON.stringify(sentence));
  const inSpan = p3('EVIDENCE', 'The form is `<prefix><kind>:<value>` for a source.');
  assert(inSpan.length === 0, 'R-8: a field inside a longer backticked span is not reported', JSON.stringify(inSpan));
  const statusFilled = p3('EVIDENCE', '| `R-1` | `<code / test / API / screenshot>` | PASS |');
  assert(statusFilled.length === 1, 'R-8: a table row with its status cell filled still reports a field left in its own cell', JSON.stringify(statusFilled));
  const wrongPlace = p3('EVIDENCE', '| `<code / test / API / screenshot>` | `R-1` | PASS |');
  assert(wrongPlace.length === 0, 'R-8: a backticked field outside its own place on the template line is not reported', JSON.stringify(wrongPlace));
});
await check('E-5', () => {
  const row = '| `<OUTPUT.md requirement>` | `<code / test / API / screenshot>` | PASS / FAIL / NOT_PROVEN |';
  assert(p3('EVIDENCE', row).length === 2, 'E-5: a table row left as the template wrote it gives one P3 line per field', JSON.stringify(p3('EVIDENCE', row)));
  const half = p3('EVIDENCE', '| `R-1` | `<code / test / API / screenshot>` | PASS / FAIL / NOT_PROVEN |');
  assert(half.length === 1 && half[0].reason.includes('<code / test / API / screenshot>'), 'E-5: a row with only its first cell filled reports the other field', JSON.stringify(half));
  const short = '- [BR-1] <the rule the fix must keep>. Example: <one concrete case>';
  assert(p3('EPIC', short).length === 2, 'E-5: an unfilled short-template Epic line gives P3 per field', JSON.stringify(p3('EPIC', short)));
  const tpl = set.texts.EVIDENCE;
  const tokens = [...new Set(placeholderSource(set, 'EVIDENCE').match(/<[^<>\n]+>/g) ?? [])];
  const expected = tpl.split('\n').reduce((n, l) => n + tokens.filter(t => l.includes(t)).length, 0);
  const got = p3('EVIDENCE', tpl).length;
  assert(got === expected && expected > 5, 'E-5: the template text as written gives a P3 line for every field of every line', `expected ${expected}, got ${got}`);
  void evidenceRoles;
});

// ---------- R-9, E-6: the Epic check's X1 line ----------
await check('R-9', async () => {
  const g = await makeGoodPacketCopy();
  try {
    const sha = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: g.root, encoding: 'utf-8' }).stdout.trim();
    const t = put(goodEpic, 'goal', 'Read `file:docs/nowhere.md`.');
    const v = epicCheck(t, {}, g.root).filter(x => x.rule === 'X1');
    assert(v.length === 1 && v[0].reason.includes(`does not exist at HEAD ${sha} of ${g.root}`), 'R-9: the X1 line names the short sha and the folder', JSON.stringify(v));
    assert(v.length === 1 && v[0].fix === 'run the check from the worktree of the branch that holds the file, or correct the path', 'R-9: the X1 fix says to run it from the worktree that holds the file', v[0]?.fix);
  } finally { g.cleanup(); }
});
await check('E-6', () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'plan-checks-nocommit-')));
  try {
    spawnSync('git', ['init', '-q'], { cwd: dir });
    const v = epicCheck(put(goodEpic, 'goal', 'Read `file:docs/nowhere.md`.'), {}, dir).filter(x => x.rule === 'X1');
    assert(v.length === 1 && v[0].reason.includes(`does not exist at HEAD of ${dir}`) && !/HEAD [0-9a-f]{7}/.test(v[0].reason), 'E-6: a folder with no commit keeps the word HEAD and names the folder', JSON.stringify(v));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ---------- R-4 entry points: the four commands pass the project prefix ----------
await check('R-4 entry points', async () => {
  const g = await makeGoodPacketCopy();
  try {
    const ref = `${prefixOf(g.root)}-abc1234`;
    const body = put(goodEpic, 'goal', `The bead \`${ref}\` holds it.`);
    const file = join(g.home, 'epic-with-ref.md');
    writeFileSync(file, epicOf(set, FIX_TITLE, body));
    const viaCheck = g.kg(['pr', 'epic', 'check', '--file', file]);
    assert(!hasRule(viaCheck.out + viaCheck.errOut, 'P5'), 'R-4: kg change epic check --file prints no P5 line', viaCheck.out + viaCheck.errOut);
    const viaReview = g.kg(['pr', 'epic', 'review', '--file', file, '--runner', 'no-such-runner']);
    assert(!(viaReview.out + viaReview.errOut).includes('the Epic check reports'), 'R-4: kg change epic review --file reaches the runner (no Epic check fault)', viaReview.out + viaReview.errOut);
    const content: string = JSON.parse(readFileSync(join(g.kgDir, 'sync', 'chunks', `${g.beadRef}.json`), 'utf-8')).content;
    const text = content.split('\n').slice(2).join('\n').replace('Only accessible invoices can be exported.', `Only accessible invoices can be exported. \`${ref}\``);
    writeBead(g.kgDir, g.beadRef, FIX_TITLE, text, 1, 'Kiet');
    const lint = await runLint({ root: g.root, complete: true, sessionId: '', userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {} });
    assert(!lint.violations.some(v => v.rule === 'P5'), 'R-4: kg change lint has no P5 line on a bead holding the ref', lint.lines.join('; '));
    const gate = g.kg(['pr', 'gate']);
    assert(!hasRule(gate.out + gate.errOut, 'P5'), 'R-4: kg change gate has no P5 line', gate.out + gate.errOut);
  } finally { g.cleanup(); }
});

// ---------- R-10, E-7, E-8: the planned command of a proof row ----------
await check('R-10', async () => {
  const g = await makeGoodPacketCopy();
  try {
    const ev2 = readFileSync(join(g.dir, 'OUTPUT.md'), 'utf-8').split('\n').find(l => l.includes('[EV-2]'))!;
    const withSpans = (spans: string) => ev2.replace('Authorization test', `Authorization test ${spans}`);
    const planning = () => runLint({ root: g.root, complete: false, planning: true, sessionId: '', userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {} });
    const x4 = (r: { violations: Array<{ rule: string; file: string; item?: string }> }) => r.violations.filter(v => v.rule === 'X4' && v.file === 'OUTPUT.md' && v.item === 'EV-2').length;
    const cases: Array<[string, boolean, string]> = [
      ['`~/x.sh`', false, 'R-10: a row whose only span is one word gets no X4 line'],
      ['`~/x.sh` and `y.sh`', false, 'R-10: a row with no spaced span gets no X4 line'],
      ['`~/x.sh --check`', true, 'R-10: a planned command with an argument and a home-folder path is still refused'],
      ['`npx tsx scripts/new-test.ts` writes `~/x.sh`', false, 'E-7: a spaced command with a one-word home path elsewhere has only the command judged'],
      ['see `~/my dir/x`', true, 'E-7: a backticked home path holding a space is still X4'],
    ];
    for (const [spans, bad, name] of cases) {
      edit(g, 'OUTPUT.md', s => s.replace(ev2, withSpans(spans)));
      const r = await planning();
      assert(bad ? x4(r) >= 1 : x4(r) === 0, name, r.lines.join('; '));
      edit(g, 'OUTPUT.md', s => s.replace(withSpans(spans), ev2));
    }
    const rec = g.kg(['pr', 'evidence', 'run', '--row', 'EV-2', '--', '~/x.sh']);
    assert(rec.status === 2 && (rec.out + rec.errOut).includes('machine path'), 'E-8: evidence run -- ~/x.sh is still refused as a machine path', `${rec.status} ${rec.out}${rec.errOut}`);
  } finally { g.cleanup(); }
});

finish();
