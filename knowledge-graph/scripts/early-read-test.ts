#!/usr/bin/env npx tsx
/**
 * The early read (knowle-lr1hpdx). Fixture packets and the stand-in AI program; no model, no daemon.
 *   Part A: the section, the reader of the table, the findings, the lines, the file; then the question and the start of the built command.
 *   Part B: what stays as it is (stored files, gate, errors, refusals), changes during the run, the status line.
 * Usage: npx tsx scripts/early-read-test.ts [A|B]
 */
import { spawnSync } from 'child_process';
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs';
import { join, relative } from 'path';
import { earlyLines, earlySection, EARLY_FILE, findings, namesNothing, planHash, readEarlyHeader, readKinds, withoutKinds, writeEarlyRead, type Answer, type Kind } from '../src/pr/early-read.js';
import { loadTemplateSet, PROJECT_TEMPLATES_REL, shippedTemplatesDir, type TemplateSet } from '../src/pr/templates.js';
import type { VerdictRow } from '../src/pr/verdict.js';
import { tempDir } from './fixtures/test-cleanup.js';
import { answer } from './fixtures/validation-answer.js';
import { copyGoodPacket, injectRun, makeGoodPacketCopy, withRefs, writeBead, type GoodPacket } from './fixtures/pr-fixture.js';
import { commitAll, gitc } from './fixtures/pr-git.js';
import { runGate } from '../src/pr/gate.js';
import { OWN_RESULT_REASON } from '../src/pr/proof-command.js';
import { runValidate, type ValidateOptions } from '../src/pr/validate.js';
import { early, IDS as ALL_IDS, kindRow, kindsTable, NO_AI_PATH, standIn, type Stand } from './fixtures/early-read-run.js';

const REPO = new URL('..', import.meta.url).pathname;
const walk = (dir: string): string[] => readdirSync(dir).flatMap(f => { const p = join(dir, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const set = loadTemplateSet(shippedTemplatesDir(), 'shipped').set as TemplateSet;
const out = set.roles[set.set.step_prompts.validate].output!;
const IDS = ['R-1', 'R-2'];

const table = (...rows: string[]): string => ['### Kinds of input', '', '| Id | Kind | Code | Test | holds or breaks |', '|---|---|---|---|---|', ...rows, '', '### Validation Result', '| R-9 | outside | the table | x | partly |'].join('\n');
const good = (id: string, last = 'holds'): string => `| ${id} | empty list | src/a.ts:1 | no test | ${last} |`;

function section(): void {
  console.error('\n📋 the section of the question');
  const s = earlySection(out, ['TODO', 'EVIDENCE']);
  const lines = s.split('\n');
  const PART_A = `## Early read
This is an early read: it runs before the proofs are recorded, and the full check comes later. Judge the code and the tests of the change only. There are no captured runs, no TODO.md and no EVIDENCE.md, so what the rules above say about them does not apply, and a missing run, capture or proof file is no finding. When only a run, a measurement or something outside the repository can show a requirement, its result is NOT_PROVEN and the reason starts with "needs a run:".
A requirement often holds for the example it names and breaks for another kind of input. So write this table too, before the required output, under the heading "### Kinds of input", with at least one row for each requirement:
   | Id | The kind of input or state | What the code does with it, as path:line | The test that covers it as path:line, or no test | holds or breaks |
   A kind is a group of inputs or states the code treats in its own way: for example empty, missing, an old format, several at once, two runs at the same time, another folder or a linked worktree, after a merge or a restart, stopped halfway. List the kinds the requirement names and the kinds the code can be given that it does not name, and follow each one through the code. The first word of the last cell is holds or breaks; write breaks only with the input that shows it, and use the word breaks in no cell that holds. A kind that holds in part is two rows. No cell is empty. A requirement with a kind that breaks is not PASS.`;
  assert(s === PART_A, 'Part A, word for word', s);
  assert(lines.length === 5 && lines[0] === '## Early read', 'five lines under its heading', String(lines.length));
  assert(s.includes('There are no captured runs, no TODO.md and no EVIDENCE.md, so what the rules above say') && s.includes('its result is NOT_PROVEN and the reason starts with "needs a run:".') && s.endsWith('A requirement with a kind that breaks is not PASS.'), 'the notes and the result words are filled');
  assert(lines[3] === '   | Id | The kind of input or state | What the code does with it, as path:line | The test that covers it as path:line, or no test | holds or breaks |', 'the columns of the table');
  assert(earlySection(out, []).includes('There are no captured runs, so what'), 'a set with no notes file names the runs only');
}

function reader(): void {
  console.error('\n📋 the reader of the table (R-4, E-3, E-4)');
  const last = (cell: string): { kinds: Kind[]; problems: string[] } => readKinds(table(good('R-1', cell)), ['R-1'], out);
  for (const [cell, breaks] of [['**Breaks**', true], ['breaks: two at once', true], ['`breaks`', true], ['holds as far as reading shows', false], ['**HOLDS**', false]] as Array<[string, boolean]>) {
    const r = last(cell);
    assert(r.problems.length === 0 && r.kinds[0]?.breaks === breaks, `last cell ${cell}: ${breaks ? 'breaks' : 'holds'}`, JSON.stringify(r));
  }
  for (const cell of ['holds, but breaks for an empty list', 'holds, nothing breaks it', 'partly', '']) {
    const r = last(cell);
    assert(r.problems.length === 1 && r.kinds.length === 0, `last cell "${cell}" is not readable`, JSON.stringify(r));
  }
  const ids = readKinds(table(good('R-1'), good('[R-1]'), good('**R-1**'), good('E-3', 'partly'), good('R-7', 'partly'), good('R-2 (also R-7)')), IDS, out);
  assert(ids.problems.length === 0 && ids.kinds.map(k => k.id).join() === 'R-1,R-1,R-1,R-2', 'the marks around an id do not count; rows of another id are skipped', JSON.stringify(ids));
  const pipe = readKinds(table('| R-1 | `a | b` given | src/a.ts:1 | no test | holds |'), ['R-1'], out);
  assert(pipe.problems.length === 0 && pipe.kinds[0].kind === '`a | b` given', 'a | between backticks splits no cell', JSON.stringify(pipe));
  const double = readKinds(table('| R-1 | ``a | `b` `` given | src/a.ts:1 | no test | holds |'), ['R-1'], out);
  assert(double.problems.length === 0 && double.kinds[0].kind === '``a | `b` `` given', 'a | between double backticks splits no cell', JSON.stringify(double));
  const rest = withoutKinds(['### Effects', '| F-1 | x |', '### Kinds of input', '| F-1 | holds |', '### Validation Result', 'Status: PASS', '### Kinds of input', '| R-1 | y |'].join('\n'), out);
  assert(rest === ['### Effects', '| F-1 | x |', '### Validation Result', 'Status: PASS'].join('\n'), 'the table of kinds is left out of what the other readers get, wherever it stands', rest);
  assert(readKinds(table('| R-1 | empty | src/a.ts:1 | holds |'), ['R-1'], out).problems.length === 1, 'a row of four cells is not readable');
  assert(readKinds(table('| R-1 | empty |  | no test | holds |'), ['R-1'], out).problems.length === 1, 'a row with an empty cell is not readable');
  assert(readKinds(table(good('R-1')), IDS, out).problems.join() === 'the table "### Kinds of input" has no row for R-2', 'a requirement with no row is named');
  assert(readKinds('no table at all', IDS, out).problems.length === 2, 'no table: each requirement is named');
}

const row = (id: string, result: string, reason = 'src/a.ts:1'): VerdictRow => ({ id, text: id, result, reason });
const answerOf = (rows: VerdictRow[], more: Partial<Answer> = {}): Answer => ({ asked: rows, held: rows, kinds: [], effects: [], broken: new Set(), issues: [], ...more });
const fault = (severity: string): Answer['issues'][number] => ({ severity, title: `a ${severity} fault`, evidence: '', expected: '', actual: '' });
const broken = (id: string): Kind => ({ id, kind: 'two at once', does: 'src/a.ts:2 keeps one', breaks: true });
const found = (a: Answer) => findings(a, out, IDS);

function rule(): void {
  console.error('\n📋 the findings (R-5, E-5, E-6, E-7, E-8)');
  const run = 'needs a run: the server';
  for (const [name, a] of [
    ['only a MEDIUM and a LOW fault', answerOf([row('R-1', 'pass'), row('R-2', 'pass')], { issues: [fault('medium'), fault('low')] })],
    ['only a proof row that is not proven', answerOf([row('R-1', 'pass'), row('EV-1', 'not_proven', 'run not current')])],
    ['only a requirement that needs a run', answerOf([row('R-1', 'pass'), row('R-2', 'not_proven', run)])],
  ] as Array<[string, Answer]>) assert(found(a).count === 0, `${name}: nothing found`, JSON.stringify(found(a)));
  assert(found(answerOf([row('R-2', 'not_proven', 'Needs a run: x')])).left.join() === 'R-2', 'the requirement that needs a run is left for the proofs');
  const pass = found(answerOf([row('R-1', 'pass')], { kinds: [broken('R-1')] }));
  assert(pass.count === 1 && pass.rows[0].breaks.length === 1, 'a passed requirement with a kind that breaks is a finding');
  const needs = found(answerOf([row('R-1', 'not_proven', run)], { kinds: [broken('R-1')] }));
  assert(needs.count === 1 && needs.left.length === 0, 'one that needs a run and has a kind that breaks is a finding and is not left', JSON.stringify(needs));
  const effects = [{ number: 'F-1', requirement: 'R-1', text: 'x' }];
  const effect = found(answerOf([row('R-1', 'not_proven', run)], { effects, broken: new Set(['F-1']) }));
  assert(effect.count === 1 && effect.left.length === 0 && effect.rows[0].reason.startsWith('kg: reported as broken: F-1; needs a run:'), 'one that needs a run and has a broken effect is a finding, and its line names the effect', JSON.stringify(effect));
  const turned = found(answerOf([row('R-1', 'pass', 'reads fine')], { held: [row('R-1', 'not_proven', 'kg: names no place that was read; reads fine')] }));
  assert(turned.count === 1 && turned.rows[0].reason.startsWith('kg: names no place'), 'a passed row kg turned into not proven is a finding');
  assert(found(answerOf([row('R-1', 'pass', run)], { held: [row('R-1', 'not_proven', `kg: names no place that was read; ${run}`)] })).left.join() === 'R-1', 'the reason the AI program gave decides, not the one kg put in front');
  const two = found(answerOf([row('R-1', 'fail', 'x'), row('R-1', 'fail', 'y')], { kinds: [broken('R-1')] }));
  assert(two.count === 2 && two.rows.map(r => r.reason).join() === 'x,y' && two.rows.map(r => r.breaks.length).join() === '1,0', 'two counted rows with one id: each is listed, the kinds that break once', JSON.stringify(two));
  assert(found(answerOf([row('R-1', 'pass'), row('R-1', 'pass')], { kinds: [broken('R-1')] })).count === 1, 'two passed rows of a requirement with a kind that breaks: one finding');
  assert(found(answerOf([row('R-1', 'pass'), row('R-1', 'not_proven', 'no test')])).count === 1, 'a passed row and a row not proven with one id: one finding');
  assert(found(answerOf([row('R-1', 'pass'), row('E-3', 'fail', 'x')])).count === 1, 'a failed row of another id is a finding');
  assert(found(answerOf([row('R-1', 'not_proven', 'no test')])).count === 1, 'a requirement not proven for another reason is a finding');
  const high = found(answerOf([row('R-1', 'pass')], { issues: [fault('high'), fault('blocker'), fault('medium')] }));
  assert(high.count === 2 && high.faults.length === 3, 'HIGH and BLOCKER count; MEDIUM is listed and not counted');
  const none = { status: 'fail', rows: [row('R-1', 'pass')], kinds: [], broken: new Set<string>(), issues: [], missing: [] };
  assert(namesNothing(none), 'a failed status that names nothing cannot be read');
  for (const [name, a] of [['another status', { ...none, status: 'needs_review' }], ['a row not proven', { ...none, rows: [row('EV-1', 'not_proven')] }], ['a kind that breaks', { ...none, kinds: [broken('R-1')] }], ['a broken effect', { ...none, broken: new Set(['F-1']) }], ['a fault', { ...none, issues: [fault('low')] }], ['missing evidence', { ...none, missing: ['a log'] }]] as const) {
    assert(!namesNothing(a), `${name}: it can be read`);
  }
}

function printed(): void {
  console.error('\n📋 the printed lines and the file (R-6, R-8)');
  const run = { head: '0123456789abcdef', runner: 'claude', model: 'opus', seconds: 7 };
  const f = found(answerOf([row('R-1', 'pass', 'src/a.ts:1 reads fine'), row('R-2', 'not_proven', 'needs a run: the server')], { kinds: [broken('R-1')], issues: [fault('high'), fault('medium')] }));
  assert(earlyLines(f, run, '/p/EARLY_READ.md').join('\n') === [
    'early read of 0123456: 1 requirement(s) and 1 fault(s) to look at; runner claude, model opus, 7 s',
    'it decides nothing: the full check still has to run (kg change gate)',
    '  R-1: src/a.ts:1 reads fine',
    '    breaks: two at once: src/a.ts:2 keeps one',
    '  [HIGH] a high fault',
    '  [MEDIUM] a medium fault',
    'left for the proofs: R-2',
    'wrote /p/EARLY_READ.md',
  ].join('\n'), 'the lines with findings', earlyLines(f, run, '/p/EARLY_READ.md').join('\n'));
  const clean = earlyLines(found(answerOf([row('R-1', 'pass')])), run, '/p/EARLY_READ.md');
  assert(clean.length === 3 && clean[0] === 'early read of 0123456: nothing found; runner claude, model opus, 7 s' && !/pass/i.test(clean.join(' ')), 'the lines with nothing found', clean.join('\n'));

  const dir = tempDir('kg-early-');
  assert(readEarlyHeader(dir) === null, 'no file: no header');
  const header = { ...run, diff_hash: 'sha256:d', plan_hash: planHash('bead', 'contract'), findings: 2, left: ['R-2'], at: '2026-01-01T00:00:00.000Z', model: 'a --> b' };
  writeEarlyRead(dir, header, clean, 'the whole\nanswer\n');
  const text = readFileSync(join(dir, EARLY_FILE), 'utf-8');
  assert(text.split('\n')[0].startsWith('<!-- kg early read {"schema":"kg-early-read/1","head":"0123456789abcdef"') && text.split('\n')[0].indexOf('-->') === text.split('\n')[0].length - 3, 'line 1 is one comment', text.split('\n')[0]);
  assert(text.includes(clean.join('\n')) && text.endsWith('the whole\nanswer\n'), 'then the printed lines and the whole answer');
  assert(JSON.stringify(readEarlyHeader(dir)) === JSON.stringify({ schema: 'kg-early-read/1', ...header }), 'line 1 is read back');
  assert(readdirSync(dir).join() === EARLY_FILE, 'no other file is left');
  writeFileSync(join(dir, EARLY_FILE), '<!-- kg early read {broken -->\n');
  assert(readEarlyHeader(dir) === null, 'a damaged line 1 counts as none');
  assert(planHash('bead', 'contract') !== planHash('bead', 'contract ') && planHash('bead', 'contract') !== planHash('bead2', 'contract'), 'the plan hash covers the bead and the contract');
}

const readText = (p: string): string => (existsSync(p) ? readFileSync(p, 'utf-8') : '');
const edit = (p: string, from: string | RegExp, to: string): void => writeFileSync(p, readFileSync(p, 'utf-8').replace(from, to));
/** A packet whose contract holds a proof row for the test server, so each state of R-1 shares one plan. */
async function serverRowPacket(): Promise<GoodPacket> {
  const g = await makeGoodPacketCopy({ prefix: 'kg-early-q-' });
  edit(join(g.dir, 'OUTPUT.md'), /(- \[x\] \[EV-5\].*\n)/, '$1- [x] [EV-6] Capture of the suite on the test server: `gh run view` for the run (R-5)\n');
  return g;
}

function bareHeadings(): void {
  console.error('\n📋 a template whose answer headings have no # (R-4, E-14)');
  const bare = JSON.parse(JSON.stringify(out)) as typeof out;
  bare.verdict!.heading = '**Validation Result**';
  bare.effects!.heading = '**Effects**';
  const rows = ['### Kinds of input', '| R-1 | empty | src/a.ts:1 | no test | holds |'];
  const answer = [...rows, '**Validation Result**', 'Status: x', '| R-1 | a row of the required output |', '**Effects**', '| R-2 | a row of the effect table |'];
  const read = readKinds(answer.join('\n'), ['R-1'], bare);
  assert(read.problems.length === 0 && read.kinds.length === 1, 'the table of kinds ends at a declared heading without #', JSON.stringify(read));
  assert(withoutKinds(answer.join('\n'), bare) === answer.slice(2).join('\n'), 'the other readers get the answer from that heading on', withoutKinds(answer.join('\n'), bare));
}

async function questions(): Promise<void> {
  console.error('\n📋 the question and the start (R-1, R-2, R-3, R-11, E-2)');
  const base = await serverRowPacket();
  const head0 = gitc(base.root, 'rev-parse', 'main').trim();
  const states: Array<[string, (g: GoodPacket) => Promise<unknown> | unknown]> = [
    ['no proof recorded', g => rmSync(join(g.dir, 'runs'), { recursive: true, force: true })],
    ['every proof current, the test server row without one', () => undefined],
    ['the server row has a proof of an older commit', g => injectRun(g, 'gh run view 7 --exit-status --json headSha,conclusion', { ci_head_sha: head0 })],
    ['a recorded run that failed', g => injectRun(g, 'make broken', { exit_code: 2 })],
    ['a proof file that is missing and one that is changed', g => {
      const logs = readdirSync(join(g.dir, 'runs')).filter(f => f.endsWith('.log'));
      rmSync(join(g.dir, 'runs', logs[0])); writeFileSync(join(g.dir, 'runs', logs[1]), 'changed');
    }],
    ['a task unticked and the notes edited', g => { edit(join(g.dir, 'TODO.md'), '- [x] [T-1.1]', '- [ ] [T-1.1]'); edit(join(g.dir, 'EVIDENCE.md'), /$/, '\nAUTHOR-NOTE\n'); }],
  ];
  const seen: string[] = [];
  try {
    for (const [name, change] of states) {
      const g = copyGoodPacket(base, 'kg-early-s-');
      try {
        await change(g);
        const x = await standIn(g).run();
        const same = (t: string): string => t.split(g.repo.tmp).join('<tmp>');
        assert(x.r.exitCode === 0 && x.lists.length === 1 && x.checks.length === 1, `${name}: the early read starts and ends with nothing found`, `${x.r.exitCode} ${x.r.lines.join('; ')}`);
        seen.push(JSON.stringify([same(x.lists[0]?.prompt ?? ''), same(x.question)]));
        assert(seen[seen.length - 1] === seen[0], `${name}: the same two questions, byte for byte`, same(x.question).slice(0, 300));
        assert(x.lists[0]?.files.length === 0 && !x.checks[0]?.files.includes('.knowledge-graph'), `${name}: the first folder is empty, the second holds nothing of the packet`, JSON.stringify([x.lists[0]?.files, x.checks[0]?.files]));
        if (name !== 'every proof current, the test server row without one') continue;
        const q = x.question;
        const order = ['Facts about this change', '- head commit: ', '- changed files:', '- scope: ', '3. Answer in the required format', 'You are an independent Software Validation Agent', '## Required Output', '## Early read', '----- EPIC.md -----', '----- OUTPUT.md -----', '----- diff -----', 'diff --git'].map(s => q.indexOf(s));
        assert(order.every((v, i) => v >= 0 && (i === 0 || v > order[i - 1])), 'the parts stand in their order', order.join());
        assert(q.includes(earlySection(out, ['TODO', 'EVIDENCE'])), 'the section of the early read, word for word');
        for (const absent of ['- lint (', '4. Before listing', '----- captured runs', "author's notes", '----- TODO.md', '----- EVIDENCE.md', 'AUTHOR-NOTE', 'runs/', '.knowledge-graph/packet', 'r-']) {
          assert(!(absent === 'r-' ? /\br-[0-9a-f]{8}\b/.test(q) : absent === 'runs/' ? /runs\/r-/.test(q) : q.split('## Early read')[1].includes(absent) || (absent !== '.knowledge-graph/packet' && q.includes(absent))), `the question holds no ${absent}`);
        }
      } finally { g.cleanup(); }
    }
  } finally { base.cleanup(); }

  const g = await makeGoodPacketCopy({ prefix: 'kg-early-a-' });
  try {
    const s = standIn(g);
    const full = await s.run({ answers: [answer()], validate: { early: false } });
    const first = await s.run();
    assert(full.r.exitCode === 0 && JSON.stringify(full.checks[0]?.argv) === JSON.stringify(first.checks[0]?.argv) && JSON.stringify(full.lists[0]?.argv) === JSON.stringify(first.lists[0]?.argv), 'the AI program is started with the arguments and model of the full check', `${full.r.lines.join('; ')}`);

    const big = await s.run({ validate: { inlineDiffBytes: 10 } });
    assert(big.question.includes('so it is in .knowledge-graph/packet/change.diff') && !big.question.includes('diff --git'), 'a diff above the limit is a file of the copy', big.r.lines.join('; '));
    const kept = join(g.repo.tmp, 'kept');
    await s.run({ validate: { inlineDiffBytes: 10 }, env: { FAKE_RUNNER_PACKET_OUT: kept } });
    assert(readdirSync(kept).join() === 'change.diff', 'the copy holds no run log and no attached file', existsSync(kept) ? readdirSync(kept).join() : 'none');

    rmSync(join(g.dir, EARLY_FILE), { force: true });
    const file = join(g.repo.tmp, 'question.md');
    const p = await s.run({ validate: { printPrompt: file } });
    const printedPrompt = readText(file);
    assert(p.r.exitCode === 0 && p.checks.length === 0 && p.lists.length === 0 && !existsSync(join(g.dir, EARLY_FILE)), '--print-prompt starts nothing and writes no result file', p.r.lines.join('; '));
    assert(printedPrompt.includes('## Early read') && printedPrompt.includes('effects to judge: made by a first run, not shown here') && !printedPrompt.includes('----- captured runs'), 'it writes the question of the early read with the placeholder');
    const usage = g.kg(['change', 'validate', '--help']);
    assert((usage.out + usage.errOut).includes('[--early]'), 'the usage line names --early', usage.out + usage.errOut);
  } finally { g.cleanup(); }
}

async function answers(): Promise<void> {
  console.error('\n📋 answers of the AI program (R-4, R-5, R-6, E-3, E-7, E-8)');
  const g = await makeGoodPacketCopy({ prefix: 'kg-early-n-' });
  try {
    const s = standIn(g);
    const file = join(g.dir, EARLY_FILE);
    const bad: Array<[string, string]> = [
      ['no table', answer()],
      ['a table that lacks one requirement', early({}, ALL_IDS.slice(1).map(id => kindRow(id)))],
      ['a row of four cells', early({}, ['| R-1 | empty | lib/export.dart:1 | holds |', ...ALL_IDS.slice(1).map(id => kindRow(id))])],
      ['a row with an empty cell', early({}, ['| R-1 | empty |  | no test | holds |', ...ALL_IDS.slice(1).map(id => kindRow(id))])],
      ['a last cell partly', early({}, ALL_IDS.map(id => kindRow(id, id === 'R-1' ? 'partly' : 'holds')))],
      ['a failed status that names nothing', early({ status: 'FAIL' })],
    ];
    for (const [name, text] of bad) {
      writeFileSync(file, 'earlier\n');
      const twice = await s.run({ answers: [text, text] });
      assert(twice.r.exitCode === 4 && twice.checks.length === 2 && twice.r.lines[0].includes('malformed_output') && readText(file) === 'earlier\n', `${name}, twice: asked once more, then the error; the earlier file stays`, twice.r.lines.join('; '));
      assert(twice.question.includes('Your previous answer could not be read:'), `${name}: the second question gives the reason`);
      const second = await s.run({ answers: [text, early()] });
      assert(second.r.exitCode === 0 && second.checks.length === 2 && readText(file) !== 'earlier\n', `${name}, then a right one: it is used`, second.r.lines.join('; '));
    }
    const rows = [...ALL_IDS.map(id => [`[${id}] requirement ${id}`, 'PASS', 'lib/export.dart:1'] as [string, string, string])];
    const quiet: Array<[string, Parameters<typeof early>[0], string | null]> = [
      ['only a MEDIUM fault', { issues: ['* [MEDIUM] A slow path'] }, '  [MEDIUM] A slow path'],
      ['only missing evidence', { missing: ['the run log'] }, null],
      ['only a proof row not proven', { rows: [...rows, ['[EV-1] the test', 'NOT_PROVEN', 'run not current']] }, null],
      ['only a requirement that needs a run', { rows: [['[R-1] requirement R-1', 'NOT_PROVEN', 'needs a run: the server'], ...rows.slice(1)] }, 'left for the proofs: R-1'],
    ];
    for (const [name, a, line] of quiet) for (const status of ['PASS', 'FAIL', 'NEEDS_REVIEW']) {
      const x = await s.run({ answers: [early({ ...a, status })] });
      // a failed status beside missing evidence, a row not proven or a fault names something, so it is read
      assert(x.r.exitCode === 0 && x.checks.length === 1 && x.r.lines[0].includes('nothing found') && (!line || x.r.lines.includes(line)), `${name}, status ${status}: nothing found, exit 0`, x.r.lines.join('; '));
    }
    s.hook(1, 'sleep 6'); // the first check question: its time is part of the time of the command
    const slow = await s.run({ answers: [answer(), early()] });
    rmSync(join(g.repo.tmp, 'stand', 'hook-1'));
    assert(slow.r.exitCode === 0 && slow.checks.length === 2 && Number(/, (\d+) s$/.exec(slow.r.lines[0])?.[1]) >= 6, 'the printed seconds hold the question that was asked again', slow.r.lines[0]);

    writeFileSync(join(g.dir, 'runs', 'r-bad.json'), 'null\n');
    const bad2 = await s.run();
    assert(bad2.r.exitCode === 0, 'a damaged run record does not touch an early read: it reads no run', bad2.r.lines.join('; '));
    rmSync(join(g.dir, 'runs', 'r-bad.json'));

    const failed = await s.run({ answers: [early({ rows: [...rows, ['[E-3] a failed job', 'FAIL', 'no handling']] })] });
    assert(failed.r.exitCode === 1 && failed.r.lines[0].includes('1 requirement(s) and 0 fault(s)') && failed.r.lines.includes('  E-3: no handling'), 'a failed row E-3 alone is one finding', failed.r.lines.join('; '));

    const all = await s.run({
      effects: ['R-1 | writes a row\nR-2 | none\nR-3 | none\nR-4 | none\nR-5 | none'],
      answers: [`### Effects\n| Number | Call | Uses | Why | Verdict |\n|---|---|---|---|---|\n| F-1 | add | lib/export.dart:1 | an empty list | breaks |\n\n${early({ rows: [['[R-1] a', 'PASS', 'lib/export.dart:1'], ['[R-2] b', 'PASS', 'nowhere'], ['[R-3] c', 'PASS', 'lib/export.dart:1'], ['[R-4] d', 'NOT_PROVEN', 'needs a run: the server'], ['[R-5] e', 'PASS', 'lib/export.dart:1']], issues: ['* [HIGH] Data loss'] }, [kindRow('R-1'), kindRow('R-2'), kindRow('R-3', 'breaks: two at once'), kindRow('R-4'), kindRow('R-5')])}`],
    });
    assert(all.r.exitCode === 1 && all.r.lines[0].startsWith(`early read of ${gitc(g.root, 'rev-parse', 'HEAD').slice(0, 7)}: 3 requirement(s) and 1 fault(s) to look at; runner claude, model opus, `), 'a broken effect, a row with no place and a kind that breaks are findings', all.r.lines.join('\n'));
    assert(all.r.lines.some(l => l.startsWith('  R-1: kg: effect F-1 is reported as broken; ')) && all.r.lines.some(l => l.startsWith('  R-2: kg: names no place')) && all.r.lines.includes('    breaks: empty list: lib/export.dart:1') && all.r.lines.includes('left for the proofs: R-4') && all.r.lines.includes(`wrote ${file}`), 'the lines name each', all.r.lines.join('\n'));
    const late = await s.run({
      effects: ['R-1 | writes a row\nR-2 | none\nR-3 | none\nR-4 | none\nR-5 | none'],
      answers: [`### Effects\n| Number | Call | Uses | Why | Verdict |\n|---|---|---|---|---|\n| F-1 | add | lib/export.dart:1 | no input | holds |\n\n${early({}, [...ALL_IDS.map(id => kindRow(id)), '| F-1 | a row of another id | lib/export.dart:1 | no test | holds |'])}`],
    });
    assert(late.r.exitCode === 0 && late.checks.length === 1, 'a row of another id in the table of kinds is skipped, also by the reader of the effect table', late.r.lines.join('; '));
    await s.run({ effects: ['R-1 | writes a row\nR-2 | none\nR-3 | none\nR-4 | none\nR-5 | none'], answers: [`### Effects\n| Number | Call | Uses | Why | Verdict |\n|---|---|---|---|---|\n| F-1 | add | lib/export.dart:1 | an empty list | breaks |\n\n${early({ rows: [['[R-1] a', 'PASS', 'lib/export.dart:1'], ['[R-2] b', 'PASS', 'nowhere'], ['[R-3] c', 'PASS', 'lib/export.dart:1'], ['[R-4] d', 'NOT_PROVEN', 'needs a run: the server'], ['[R-5] e', 'PASS', 'lib/export.dart:1']], issues: ['* [HIGH] Data loss'] }, [kindRow('R-1'), kindRow('R-2'), kindRow('R-3', 'breaks: two at once'), kindRow('R-4'), kindRow('R-5')])}`] });
    const h = readEarlyHeader(g.dir);
    assert(h?.findings === 4 && h.left.join() === 'R-4' && h.head === gitc(g.root, 'rev-parse', 'HEAD').trim() && readText(file).includes('### Kinds of input'), 'line 1 and the whole answer are stored', JSON.stringify(h));
  } finally { g.cleanup(); }
}

async function customTemplates(): Promise<void> {
  console.error('\n📋 a template copy with no effects table (E-14)');
  const g = await makeGoodPacketCopy({ prefix: 'kg-early-t-' });
  try {
    const dir = join(g.root, PROJECT_TEMPLATES_REL);
    cpSync(shippedTemplatesDir(), dir, { recursive: true });
    const roles = join(dir, 'VALIDATION_PROMPT.roles.json');
    const r = JSON.parse(readFileSync(roles, 'utf-8'));
    delete r.output.effects;
    writeFileSync(roles, JSON.stringify(r));
    commitAll(g.root, withRefs('template copy', g.beadRef));
    const x = await standIn(g).run();
    assert(x.r.exitCode === 0 && x.lists.length === 0 && x.checks.length === 1 && !x.question.includes('effects to judge:') && !x.question.includes('----- effects to judge') && x.question.includes('### Kinds of input'), 'one run, no effects part, the table of kinds is asked for', x.r.lines.join('; '));
    cpSync(shippedTemplatesDir(), dir, { recursive: true });
    const headings = ['### Validation Result', '### Requirement Validation', '### Issues Found', '### Missing Evidence', '### Final Summary', '### Effects'];
    const bare = (text: string): string => headings.reduce((t, h) => t.split(h).join(`**${h.slice(4)}**`), text);
    for (const f of ['VALIDATION_PROMPT.md', 'VALIDATION_PROMPT.roles.json']) writeFileSync(join(dir, f), bare(readFileSync(join(dir, f), 'utf-8')));
    commitAll(g.root, withRefs('headings without #', g.beadRef));
    for (const [place, text] of [['in front of', `${kindsTable()}${bare(answer())}`], ['behind', `${bare(answer())}\n${kindsTable()}`]]) {
      const y = await standIn(g).run({ answers: [text] });
      assert(y.r.exitCode === 0 && y.checks.length === 1, `headings without #, the table ${place} the required output: read at the first try`, y.r.lines.join('; '));
    }
  } finally { g.cleanup(); }
}

const STORED = ['verdict.json', 'VALIDATION.md', 'verdicts.jsonl', 'packet.json'];
const stored = (g: GoodPacket): string => JSON.stringify(STORED.map(n => (existsSync(join(g.dir, n)) ? readFileSync(join(g.dir, n)).toString('base64') : null)));
const required = (g: GoodPacket): void => writeFileSync(join(g.kgDir, 'settings.local.json'), JSON.stringify({ pr: { code_validator: { required: true, timeout_seconds: 120 } } }));
async function gateOf(g: GoodPacket, userFile: string): Promise<string> {
  const r = await runGate({ root: g.root, sessionId: '', userFile, env: {} });
  return JSON.stringify([r.exitCode, r.violations, r.lines]);
}
const HARNESS = new URL('./fixtures/validate-harness.ts', import.meta.url).pathname;
const TSX = new URL('../node_modules/.bin/tsx', import.meta.url).pathname;
/** The early read in a process of its own, so a stop signal reaches it and not the test. */
function child(g: GoodPacket, s: Stand, env: Record<string, string>): { code: number | null; out: string } {
  const r = spawnSync(TSX, [HARNESS], { env: { ...s.env(env), HARNESS_ROOT: g.root, HARNESS_USER_FILE: s.userFile, HARNESS_EARLY: '1', HOME: g.home }, encoding: 'utf-8' });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

async function staysAsItIs(): Promise<void> {
  console.error('\n📋 the stored files and the gate (R-7, E-9, E-10)');
  const g = await makeGoodPacketCopy({ prefix: 'kg-early-k-' });
  try {
    required(g);
    const s = standIn(g);
    const file = join(g.dir, EARLY_FILE);
    const states: Array<[string, () => Promise<unknown>]> = [
      ['no stored result', async () => undefined],
      ['a passed full check', () => s.run({ validate: { early: false }, answers: [answer()] })],
      ['a failed full check', () => s.run({ validate: { early: false }, answers: [answer({ status: 'FAIL', issues: ['* [BLOCKER] Data loss'] })] })],
      ['an error of the full check', () => s.run({ validate: { early: false }, answers: ['garbage'] })],
      ['an outdated result', () => s.run({ validate: { early: false }, answers: [answer()] }).then(() => edit(join(g.dir, 'TODO.md'), '- [x] [T-1.1]', '- [ ] [T-1.1]'))],
    ];
    for (const [name, make] of states) {
      await make();
      const before = stored(g);
      const gate = await gateOf(g, s.userFile);
      const codes: number[] = [];
      codes.push((await s.run()).r.exitCode);
      codes.push((await s.run({ answers: [early({ issues: ['* [HIGH] Data loss'] })] })).r.exitCode);
      codes.push((await s.run({ answers: ['garbage'] })).r.exitCode);
      writeFileSync(join(g.root, 'lib', 'export.dart'), 'edited\n');
      codes.push((await s.run()).r.exitCode);
      gitc(g.root, 'checkout', '-q', '--', 'lib/export.dart');
      codes.push(child(g, s, { FAKE_RUNNER_SIGNAL_PARENT: 'SIGTERM', FAKE_RUNNER_SLEEP_MS: '0' }).code ?? -1);
      assert(codes.join() === '0,1,4,2,130', `${name}: the five exit codes`, codes.join());
      assert(stored(g) === before, `${name}: the four stored files are as they were`);
      assert(await gateOf(g, s.userFile) === gate, `${name}: the gate answers as before`);
      rmSync(file, { force: true });
    }

    await s.run();
    const kept = readText(file);
    const errors: Array<[string, Record<string, string>, number]> = [
      ['the list run fails', { FAKE_RUNNER_EFFECTS_EXIT: '3' }, 4],
      ['the check run fails', { FAKE_RUNNER_EXIT: '3' }, 4],
    ];
    for (const [name, env, code] of errors) {
      const x = await s.run({ env });
      assert(x.r.exitCode === code && x.r.lines[0].includes('runner_failed') && readText(file) === kept, `${name}: error, the earlier file stays`, x.r.lines.join('; '));
    }
    for (const [name, env] of [['the list run is stopped', { FAKE_RUNNER_EFFECTS_SIGNAL_PARENT: 'SIGTERM' }], ['the check run is stopped', { FAKE_RUNNER_SIGNAL_PARENT: 'SIGTERM' }]] as Array<[string, Record<string, string>]>) {
      const x = child(g, s, env);
      assert(x.code === 130 && readText(file) === kept, `${name} by SIGTERM: 130, the earlier file stays`, `${x.code} ${x.out}`);
    }
    writeFileSync(join(g.kgDir, 'settings.local.json'), JSON.stringify({ pr: { code_validator: { timeout_seconds: 3 } } }));
    for (const [name, env] of [['the list run', { FAKE_RUNNER_EFFECTS_SLEEP_MS: '30000' }], ['the check run', { FAKE_RUNNER_SLEEP_MS: '30000' }]] as Array<[string, Record<string, string>]>) {
      const x = await s.run({ env });
      assert(x.r.exitCode === 4 && x.r.lines[0].includes('runner_timeout') && readText(file) === kept, `${name} runs out of time: error, the earlier file stays`, x.r.lines.join('; '));
    }
    const readers = walk(join(REPO, 'src')).filter(f => /EARLY_FILE|EARLY_READ|readEarlyHeader/.test(readFileSync(f, 'utf-8'))).map(f => relative(join(REPO, 'src'), f)).sort();
    assert(readers.join() === 'pr/commands/status.ts,pr/early-read.ts,pr/validate.ts', 'no gate, lint or export reads the result file', readers.join());
    const own = g.kg(['change', 'evidence', 'run', '--row', 'EV-1', '--', 'kg', 'change', 'validate', '--early']);
    assert(own.status !== 0 && (own.out + own.errOut).includes(OWN_RESULT_REASON), 'the early read is never the run of a proof row (E-15)', own.out + own.errOut);
  } finally { g.cleanup(); }
}

async function refusals(): Promise<void> {
  console.error('\n📋 refusals before any start (R-9)');
  const g = await makeGoodPacketCopy({ prefix: 'kg-early-f-' });
  try {
    const s = standIn(g);
    const starts = async (validate: Partial<ValidateOptions> = {}, env: Record<string, string> = {}) => s.run({ validate, env });
    const same = async (name: string, validate: Partial<ValidateOptions>, env: Record<string, string> = {}): Promise<void> => {
      const e = await starts(validate, env);
      const full = await starts({ ...validate, early: false }, env);
      assert(e.r.exitCode === 2 && e.checks.length === 0 && e.lists.length === 0 && e.r.lines.join('\n') === full.r.lines.join('\n') && e.r.lines.length === 1 && !existsSync(join(g.dir, EARLY_FILE)), `${name}: exit 2, the line of the full check, no start`, `${e.r.lines.join('; ')} / ${full.r.lines.join('; ')}`);
    };
    writeFileSync(join(g.root, 'lib', 'export.dart'), 'edited\n');
    await same('a tracked file with an edit', {});
    gitc(g.root, 'checkout', '-q', '--', 'lib/export.dart');
    await same('the AI program is not installed', {}, { PATH: NO_AI_PATH });
    await same('the settings are refused', { runner: 'codex' });
    writeFileSync(join(g.root, 'new-file.txt'), 'untracked\n');
    assert((await starts()).r.exitCode === 0, 'a file git does not track does not stop it');
    rmSync(join(g.dir, EARLY_FILE));

    const refused = async (name: string, word: string): Promise<void> => {
      const e = await starts();
      assert(e.r.exitCode === 2 && e.checks.length + e.lists.length === 0 && e.r.lines.length === 1 && e.r.lines[0].includes(word) && e.r.lines[0].includes('fix:') && !existsSync(join(g.dir, EARLY_FILE)), `${name}: exit 2, one line with the way out, no start`, e.r.lines.join('; '));
    };
    const contract = readFileSync(join(g.dir, 'OUTPUT.md'), 'utf-8');
    edit(join(g.dir, 'OUTPUT.md'), /^- \[.\] \[R-\d\].*\n/gm, '');
    await refused('the contract has no requirement', 'holds no requirement');
    writeFileSync(join(g.dir, 'OUTPUT.md'), contract);
    const chunk = join(g.kgDir, 'sync', 'chunks', `${g.beadRef}.json`);
    const bead = readFileSync(chunk);
    rmSync(chunk);
    await refused('the Epic cannot be read', 'cannot be read');
    writeFileSync(chunk, bead);
    gitc(g.root, 'reset', '-q', '--hard', 'main');
    const none = await starts();
    assert(none.r.exitCode === 2 && none.checks.length + none.lists.length === 0 && none.r.lines.length === 1 && none.r.lines[0].includes('holds no change'), 'no difference to the target: exit 2, no start', none.r.lines.join('; '));
  } finally { g.cleanup(); }
}

async function duringTheRun(): Promise<void> {
  console.error('\n📋 changes while it runs, two reads, another worktree (R-8, E-1, E-11, E-12, E-17)');
  const base = await makeGoodPacketCopy({ prefix: 'kg-early-d-' });
  const withCopy = async (body: (g: GoodPacket, s: Stand) => Promise<void>): Promise<void> => {
    const g = copyGoodPacket(base, 'kg-early-dc-');
    try { await body(g, standIn(g)); } finally { g.cleanup(); }
  };
  try {
    await withCopy(async (g, s) => {
      s.hook(0, `sed -i.bak 's/- \\[x\\] \\[T-1.1\\]/- [ ] [T-1.1]/' "${join(g.dir, 'TODO.md')}"; echo '{}' > "${join(g.dir, 'runs', 'r-00000000.json.tmp')}"`);
      const x = await s.run();
      assert(x.r.exitCode === 0 && x.checks.length === 1 && readText(join(g.dir, 'TODO.md')).includes('- [ ] [T-1.1]'), 'a task unticked between the questions: it goes on', x.r.lines.join('; '));
    });
    const planChanged = (g: GoodPacket): string => `validate: the plan of packet ${g.id} changed since this command read it; nothing was saved | fix: kg change validate --early`;
    await withCopy(async (g, s) => {
      s.hook(0, `echo 'more' >> "${join(g.dir, 'OUTPUT.md')}"`);
      const x = await s.run();
      assert(x.r.exitCode === 2 && x.lists.length === 1 && x.checks.length === 0 && x.r.lines.join() === planChanged(g) && !existsSync(join(g.dir, EARLY_FILE)), 'the contract edited between the questions: exit 2, no second run', x.r.lines.join('; '));
    });
    await withCopy(async (g, s) => {
      const other = tempDir('kg-early-bead-');
      writeBead(other, g.beadRef, 'Bulk invoice export', 'Another text of the Epic.', 2, undefined, false);
      s.hook(0, `cp "${join(other, 'sync', 'chunks', `${g.beadRef}.json`)}" "${join(g.kgDir, 'sync', 'chunks')}/"`);
      const x = await s.run();
      assert(x.r.exitCode === 2 && x.checks.length === 0 && x.r.lines.join() === planChanged(g), 'a new version of the Epic between the questions: exit 2', x.r.lines.join('; '));
    });
    await withCopy(async (g, s) => {
      s.hook(0, `rm "${join(g.kgDir, 'sync', 'chunks', `${g.beadRef}.json`)}"`);
      const x = await s.run();
      assert(x.r.exitCode === 2 && x.checks.length === 0 && x.r.lines[0].includes('could not be read again') && x.r.lines[0].endsWith('fix: kg change validate --early'), 'the bead gone between the questions: exit 2', x.r.lines.join('; '));
    });
    const answerOfList = 'R-1 | none\nR-2 | none\nR-3 | none\nR-4 | none\nR-5 | none';
    const ends: Array<[string, Parameters<Stand['run']>[0]]> = [
      ['a list', { effects: [answerOfList] }],
      ['an unreadable answer', { effects: ['nothing'] }],
      ['a failed run', { env: { FAKE_RUNNER_EFFECTS_EXIT: '3' } }],
      ['a time-out', { env: { FAKE_RUNNER_EFFECTS_SLEEP_MS: '30000' } }],
    ];
    for (const [name, how] of ends) {
      for (const change of ['the plan', 'a tick']) {
        await withCopy(async (g, s) => {
          if (name === 'a time-out') writeFileSync(join(g.kgDir, 'settings.local.json'), JSON.stringify({ pr: { code_validator: { timeout_seconds: 3 } } }));
          await s.run();
          const before = stored(g);
          const kept = readText(join(g.dir, EARLY_FILE));
          s.hook(0, change === 'a tick' ? `sed -i.bak 's/- \\[x\\] \\[T-1.1\\]/- [ ] [T-1.1]/' "${join(g.dir, 'TODO.md')}"` : `echo 'more' >> "${join(g.dir, 'OUTPUT.md')}"`);
          const x = await s.run(how);
          if (change === 'the plan') {
            assert(x.r.exitCode === 2 && x.lists.length === 1 && x.checks.length === 0 && x.r.lines.join() === planChanged(g) && readText(join(g.dir, EARLY_FILE)) === kept && stored(g) === before,
              `the plan changed while the first question ended in ${name}: exit 2, no other start, the files stay`, `${x.r.exitCode} ${x.lists.length} ${x.r.lines.join('; ')}`);
          } else {
            const ran = name === 'a list' ? x.r.exitCode === 0 : x.r.exitCode === 4;
            assert(ran && !x.r.lines.join().includes('changed since'), `a tick while the first question ended in ${name} does not stop it`, `${x.r.exitCode} ${x.r.lines.join('; ')}`);
          }
        });
      }
    }
    await withCopy(async (g, s) => {
      const head = gitc(g.root, 'rev-parse', 'HEAD').trim();
      required(g);
      s.hook(1, `echo 'more' >> "${join(g.root, 'lib', 'export.dart')}"; git -C "${g.root}" -c user.name=t -c user.email=t@t commit -qam later; echo 'more' >> "${join(g.dir, 'OUTPUT.md')}"`);
      const x = await s.run();
      assert(x.r.exitCode === 0 && readEarlyHeader(g.dir)?.head === head && gitc(g.root, 'rev-parse', 'HEAD').trim() !== head, 'a commit and an edit while the check run works: line 1 names what was asked about', x.r.lines.join('; '));
      const st = g.kg(['change', 'status']).out;
      assert(st.includes(`early read: nothing found, for an older state (${head.slice(0, 7)}) | to read again: kg change validate --early`), 'status says it is for an older state', st);
    });
    await withCopy(async (g, s) => {
      const gate = join(g.repo.tmp, 'gate');
      const answersOf = (name: string, text: string): Record<string, string> => { writeFileSync(join(g.repo.tmp, name), JSON.stringify([text])); return { FAKE_RUNNER_ANSWERS: join(g.repo.tmp, name) }; };
      const first = runValidate(s.options({}, { ...answersOf('first.json', early({ issues: ['* [HIGH] of the first'] })), FAKE_RUNNER_GATE: gate }));
      let ended = false;
      void first.finally(() => { ended = true; });
      while (!ended && !readText(s.log).includes('"argv"')) await new Promise(r => setTimeout(r, 20)); // the first one has asked its check question, or has ended
      const second = await runValidate(s.options({}, answersOf('second.json', early({ issues: ['* [HIGH] of the second'] }))));
      assert(second.exitCode === 1 && readText(join(g.dir, EARLY_FILE)).includes('of the second'), 'the second read ends first', second.lines.join('; '));
      writeFileSync(gate, '');
      await first;
      const text = readText(join(g.dir, EARLY_FILE));
      assert(text.includes('of the first') && !text.includes('of the second') && readEarlyHeader(g.dir)?.findings === 1, 'the file is the one of the read that ended last');
    });
    await withCopy(async (g, s) => {
      const tree = join(g.repo.tmp, 'linked');
      gitc(g.root, 'checkout', '-q', '--detach');
      gitc(g.root, 'worktree', 'add', '-q', tree, g.branch);
      writeFileSync(join(tree, 'lib', 'export.dart'), 'void exportInvoices() { /* in the worktree */ }\n');
      commitAll(tree, withRefs('worktree change', g.beadRef));
      const x = await s.run({ validate: { root: tree } });
      assert(x.r.exitCode === 0 && readEarlyHeader(g.dir)?.head === gitc(tree, 'rev-parse', 'HEAD').trim() && !existsSync(join(tree, '.knowledge-graph', 'state')), 'in a linked worktree: its commit, the packet folder of the main checkout', x.r.lines.join('; '));
    });
  } finally { base.cleanup(); }
}

const IDS_REST: Array<[string, string, string]> = ['R-2', 'R-3', 'R-4', 'R-5'].map(id => [`[${id}] requirement ${id}`, 'PASS', 'lib/export.dart:1']);
async function statusLine(): Promise<void> {
  console.error('\n📋 the line of kg change status (R-10, E-13)');
  const linesOf = (g: GoodPacket): string[] => g.kg(['change', 'status']).out.split('\n');
  const lineOf = (g: GoodPacket): string | undefined => linesOf(g).find(l => l.startsWith('early read:'));
  const NONE = 'early read: none yet | when the code of the last task is committed, before its proofs: kg change validate --early, in the background (a few minutes)';
  const empty = await makeGoodPacketCopy({ prefix: 'kg-early-e-', emptyDiff: true });
  try { required(empty); assert(lineOf(empty) === undefined, 'no code yet: no line', lineOf(empty)); } finally { empty.cleanup(); }
  const g = await makeGoodPacketCopy({ prefix: 'kg-early-s-' });
  try {
    const s = standIn(g);
    assert(lineOf(g) === undefined, 'a project that does not require the full check: no line', lineOf(g));
    required(g);
    assert(lineOf(g) === NONE && NONE.length <= 170, 'none yet', lineOf(g));
    await s.run();
    assert(lineOf(g) === 'early read: nothing found, for the present state', 'nothing found', lineOf(g));
    await s.run({ answers: [early({ issues: ['* [HIGH] Data loss'] })] });
    assert(lineOf(g) === 'early read: 1 finding(s), for the present state', 'findings', lineOf(g));
    gitc(g.root, 'checkout', '-q', '-b', 'feat/unrelated', 'main');
    const elsewhere = g.kg(['change', 'status', '--packet', g.id]).out.split('\n').find(l => l.startsWith('early read:'));
    assert(elsewhere === 'early read: 1 finding(s), for the present state', '--packet from a folder on another branch reads the branch of the packet', elsewhere);
    gitc(g.root, 'checkout', '-q', g.branch);
    const json = g.kg(['change', 'status', '--json']).out;
    assert(!json.includes('early read'), '--json is unchanged', json.slice(0, 200));
    const head = (readEarlyHeader(g.dir)?.head ?? '').slice(0, 7);
    const older = `early read: 1 finding(s), for an older state (${head}) | to read again: kg change validate --early`;
    const contract = readFileSync(join(g.dir, 'OUTPUT.md'), 'utf-8');
    writeFileSync(join(g.dir, 'OUTPUT.md'), `${contract}- [E-4] another case (R-1)\n`);
    assert(lineOf(g) === older, 'an edited contract', lineOf(g));
    writeFileSync(join(g.dir, 'OUTPUT.md'), contract);
    writeFileSync(join(g.root, 'lib', 'export.dart'), 'void exportInvoices() { /* more */ }\n');
    commitAll(g.root, withRefs('more', g.beadRef));
    assert(lineOf(g) === older, 'a new commit', lineOf(g));
    writeFileSync(join(g.dir, EARLY_FILE), 'not a header\n');
    assert(lineOf(g) === NONE, 'a damaged first line counts as none', lineOf(g));
    await s.run({ validate: { early: false }, answers: ['garbage'] });
    const lines = linesOf(g);
    const at = lines.findIndex(l => l.startsWith('validation:'));
    assert(at >= 0 && lines[at + 1] === NONE, 'it stands directly below the validation line', lines.join('\n'));
    const failing = answer({ rows: [['[R-1] a', 'FAIL', 'no handling'], ...IDS_REST] });
    await s.run({ validate: { early: false }, answers: [failing] });
    const twice = await s.run({ validate: { early: false }, answers: [failing] });
    assert(twice.r.lines.some(l => l.startsWith('no further code check: ')), 'the fixture: the full check names a requirement that failed again', twice.r.lines.join('; '));
    const quiet = await s.run({ answers: [early({ rows: [['[R-1] a', 'FAIL', 'no handling'], ...IDS_REST] })] });
    assert(quiet.r.exitCode === 1 && !quiet.r.lines.some(l => l.startsWith('no further code check: ')), 'an early read prints no repeat notice', quiet.r.lines.join('; '));
    assert(lineOf(g) === undefined, 'a current full check that failed gives V3: no early read line', lineOf(g));
    writeFileSync(join(g.dir, 'OUTPUT.md'), `${contract}- [E-4] another case (R-1)\n`);
    const both = linesOf(g);
    const top = both.findIndex(l => l.startsWith('validation:'));
    assert(top >= 0 && both[top + 1]?.startsWith('early read:') && both[top + 2]?.startsWith('no further code check: '), 'the early read line stands between the validation line and the repeat notice', both.join('\n'));
    writeFileSync(join(g.dir, 'OUTPUT.md'), contract);
    rmSync(join(g.dir, 'verdict.json'));
    gitc(g.root, 'reset', '-q', '--hard', 'HEAD~1');
    await g.capture(['EV-1', 'EV-2', 'EV-3', 'EV-4', 'EV-5'], ['make', 'gate']);
    await g.resync();
    // the two fails would hold the last full check (repeat-stop.ts): the history and its mark go
    rmSync(join(g.dir, 'verdicts.jsonl'));
    const kept = JSON.parse(readFileSync(join(g.dir, 'packet.json'), 'utf-8'));
    delete kept.check_history;
    writeFileSync(join(g.dir, 'packet.json'), `${JSON.stringify(kept, null, 2)}\n`);
    const full = await s.run({ validate: { early: false }, answers: [answer()] });
    assert(full.r.exitCode === 0 && lineOf(g) === undefined, 'a current full check: no line', `${full.r.lines.join('; ')} / ${lineOf(g)}`);
    rmSync(join(g.dir, 'verdict.json'));
    gitc(g.root, 'checkout', '-q', 'main');
    gitc(g.root, 'merge', '-q', '--no-ff', '-m', 'merge', g.branch);
    gitc(g.root, 'push', '-q', 'origin', 'main');
    gitc(g.root, 'checkout', '-q', g.branch);
    assert(lineOf(g) === undefined, 'a merged change: no line', lineOf(g));
  } finally { g.cleanup(); }
}

const part = process.argv[2];
if (!part || part === 'A') { section(); reader(); rule(); printed(); bareHeadings(); await questions(); await answers(); await customTemplates(); }
if (!part || part === 'B') { await staysAsItIs(); await refusals(); await duringTheRun(); await statusLine(); }
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
