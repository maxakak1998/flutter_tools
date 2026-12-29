#!/usr/bin/env npx tsx
/**
 * The early read (knowle-lr1hpdx). Fixture answers; no model, no daemon.
 *   Part A: the section of the question, the reader of the table, the findings, the printed lines, the result file.
 * Usage: npx tsx scripts/early-read-test.ts [A]
 */
import { readdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { earlyLines, earlySection, EARLY_FILE, findings, namesNothing, planHash, readEarlyHeader, readKinds, writeEarlyRead, type Answer, type Kind } from '../src/pr/early-read.js';
import { loadTemplateSet, shippedTemplatesDir, type TemplateSet } from '../src/pr/templates.js';
import type { VerdictRow } from '../src/pr/verdict.js';
import { tempDir } from './fixtures/test-cleanup.js';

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
  assert(lines.length === 5 && lines[0] === '## Early read', 'five lines under its heading', String(lines.length));
  assert(s.includes('There are no captured runs, no TODO.md and no EVIDENCE.md, so what the rules above say') && s.includes('its result is NOT_PROVEN and the reason starts with "needs a run:".') && s.endsWith('A requirement with a kind that breaks is not PASS.'), 'the notes and the result words are filled');
  assert(lines[3] === '   | Id | The kind of input or state | What the code does with it, as path:line | The test that covers it as path:line, or no test | holds or breaks |', 'the columns of the table');
  assert(earlySection(out, []).includes('There are no captured runs, so what'), 'a set with no notes file names the runs only');
}

function reader(): void {
  console.error('\n📋 the reader of the table (R-4, E-3, E-4)');
  const last = (cell: string): { kinds: Kind[]; problems: string[] } => readKinds(table(good('R-1', cell)), ['R-1']);
  for (const [cell, breaks] of [['**Breaks**', true], ['breaks: two at once', true], ['`breaks`', true], ['holds as far as reading shows', false], ['**HOLDS**', false]] as Array<[string, boolean]>) {
    const r = last(cell);
    assert(r.problems.length === 0 && r.kinds[0]?.breaks === breaks, `last cell ${cell}: ${breaks ? 'breaks' : 'holds'}`, JSON.stringify(r));
  }
  for (const cell of ['holds, but breaks for an empty list', 'holds, nothing breaks it', 'partly', '']) {
    const r = last(cell);
    assert(r.problems.length === 1 && r.kinds.length === 0, `last cell "${cell}" is not readable`, JSON.stringify(r));
  }
  const ids = readKinds(table(good('R-1'), good('[R-1]'), good('**R-1**'), good('E-3', 'partly'), good('R-7', 'partly'), good('R-2 (also R-7)')), IDS);
  assert(ids.problems.length === 0 && ids.kinds.map(k => k.id).join() === 'R-1,R-1,R-1,R-2', 'the marks around an id do not count; rows of another id are skipped', JSON.stringify(ids));
  const pipe = readKinds(table('| R-1 | `a | b` given | src/a.ts:1 | no test | holds |'), ['R-1']);
  assert(pipe.problems.length === 0 && pipe.kinds[0].kind === '`a | b` given', 'a | between backticks splits no cell', JSON.stringify(pipe));
  assert(readKinds(table('| R-1 | empty | src/a.ts:1 | holds |'), ['R-1']).problems.length === 1, 'a row of four cells is not readable');
  assert(readKinds(table('| R-1 | empty |  | no test | holds |'), ['R-1']).problems.length === 1, 'a row with an empty cell is not readable');
  assert(readKinds(table(good('R-1')), IDS).problems.join() === 'the table "### Kinds of input" has no row for R-2', 'a requirement with no row is named');
  assert(readKinds('no table at all', IDS).problems.length === 2, 'no table: each requirement is named');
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
  assert(effect.count === 1 && effect.left.length === 0, 'one that needs a run and has a broken effect is a finding', JSON.stringify(effect));
  const turned = found(answerOf([row('R-1', 'pass', 'reads fine')], { held: [row('R-1', 'not_proven', 'kg: names no place that was read; reads fine')] }));
  assert(turned.count === 1 && turned.rows[0].reason.startsWith('kg: names no place'), 'a passed row kg turned into not proven is a finding');
  assert(found(answerOf([row('R-1', 'pass', run)], { held: [row('R-1', 'not_proven', `kg: names no place that was read; ${run}`)] })).left.join() === 'R-1', 'the reason the AI program gave decides, not the one kg put in front');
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

const part = process.argv[2];
if (!part || part === 'A') { section(); reader(); rule(); printed(); }
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
