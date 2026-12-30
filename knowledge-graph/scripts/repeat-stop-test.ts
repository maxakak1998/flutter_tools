#!/usr/bin/env npx tsx
/**
 * The stop after repeated fails of the code check (knowle-6ce0k8n): every combination of the table of requirement R-1, the
 * counting of fails, the faults of a table of situations and the mark of the history. Fixture packet, the stand-in AI
 * program; no model, no daemon.
 * Usage: npx tsx scripts/repeat-stop-test.ts
 */
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { createServer } from 'http';
import { join } from 'path';
import { standIn } from './fixtures/early-read-run.js';
import { makeGoodPacketCopy, writeBead } from './fixtures/pr-fixture.js';
import { answer, ALL_ROWS, type RowSpec } from './fixtures/validation-answer.js';
import { fullTemplateCheck } from '../src/pr/lint.js';
import { openPacket, readPacket, writePacket, type Opened } from '../src/pr/packet-store.js';
import { writeRecord, textHash } from '../src/pr/agent-review.js';
import { sha256Hex } from '../src/pr/diff-hash.js';
import { runValidate } from '../src/pr/validate.js';
import { answerApproval, approvalsDir, createApproval } from '../src/approvals/store.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const done = (): never => { console.error(`\n📊 Results: ${passed} passed, ${failed} failed`); process.exit(failed > 0 ? 1 : 0); };

const stop: any = await import('../src/pr/repeat-stop.js').catch(() => ({}));
const needs: Array<[string, string]> = [['R-1', 'repeatStop'], ['R-2', 'failCounts'], ['R-3', 'tableFault'], ['R-5', 'historyChanged']];
const missing = needs.filter(([, f]) => typeof stop[f] !== 'function');
if (missing.length) {
  for (const [id, f] of missing) assert(false, `${id}: src/pr/repeat-stop.ts has no ${f}: kg holds no check after repeated fails`);
  done();
}

// ── the packet every case writes into ──────────────────────────────────────
const g = await makeGoodPacketCopy({ prefix: 'kg-stop-' });
const HISTORY = join(g.dir, 'verdicts.jsonl');
const CONTRACT = join(g.dir, 'OUTPUT.md');
const SENTENCE = 'A run older than a day is not repeated';
const opened = (): Promise<Opened> => openPacket({ root: g.root, packetId: g.id, sessionId: '', parse: true, check: fullTemplateCheck });
const first = await opened();
const bead = first.model!.bead!;
const writeEpic = (extra: string): void => writeBead(g.kgDir, g.beadRef, bead.title, `${bead.description}${extra}`);
writeEpic(`\n${SENTENCE}.\n`);
const o = await opened();
const original = readFileSync(CONTRACT, 'utf-8');
const PROOF = '- [ ] [EV-90] `npx tsx test/export_test.dart` passes (R-1, R-2, R-3, R-8)';
const BASE = `${original.trimEnd()}\n${PROOF}\n\nThe agreed limit: ${SENTENCE}.\n`;
const without = (text: string, id: string): string => text.split('\n').filter(l => !new RegExp(`^- \\[.\\] \\[${id}\\]`).test(l)).join('\n');
const tableOf = (id: string, rows: string[] = ['| few | exported |', '| many | refused |'], header = '| count: few, many | Result |', test = 'Test: test/export_test.dart'): string =>
  [`### Situations of ${id}`, test, header, '| --- | --- |', ...rows, ''].join('\n');

/** One answered check: the ids of `fails` failed, the others of R-1 to R-3 passed. */
const check = (...fails: string[]): string => JSON.stringify({ requirements: ['R-1', 'R-2', 'R-3'].map(id => ({ id, result: fails.includes(id) ? 'fail' : 'pass' })) });
const errored = JSON.stringify({ requirements: [], error: { code: 'runner_failed' } });
const markOf = (text: string): { bytes: number; sha256: string } => ({ bytes: Buffer.byteLength(text), sha256: sha256Hex(text) });
function setHistory(lines: string[] | null, mark: 'whole' | 'changed' | 'none' = 'whole'): string {
  const text = (lines ?? []).map(l => `${l}\n`).join('');
  if (lines === null) rmSync(HISTORY, { force: true }); else writeFileSync(HISTORY, text);
  const p = readPacket(g.dir) as any;
  if (mark === 'none') delete p.check_history;
  else p.check_history = markOf(mark === 'whole' ? text : `${text}one more line\n`);
  writePacket(g.dir, p);
  return text;
}
const review = (text: string, more: Record<string, unknown> = { converged: true }, status = 'pass'): void => {
  const now = new Date().toISOString();
  writeRecord(g.kgDir, { schema: 'kg-review/1', kind: 'output', sha256: textHash(text), status, model_status: status, findings: [], text: '', error: null, source: 'fixture',
    runner: 'claude', launcher: 'claude', model: 'opus', prompt_sha256: '0'.repeat(64), kg_version: 'test', started_at: now, finished_at: now, ...more } as any);
};
function setContract(text: string): void { writeFileSync(CONTRACT, text); review(text); }

const linesHash = (lines: string[]): string => `sha256:${sha256Hex(lines.filter(l => l !== errored).join('\n'))}`;
function answerFor(hash: string, choice: Record<string, unknown>, status?: 'approved' | 'rejected'): void {
  const r = createApproval(g.kgDir, { kind: 'recheck', work: g.id, subject: { hash }, choice, history_state: stop.historyState(g.dir), bead: g.beadRef, packet: g.id, askedBy: 't' } as any);
  if (status) answerApproval(g.kgDir, r.id, { status, via: 'board', reason: status === 'rejected' ? 'split it first' : '' });
}
const noAnswers = (): void => rmSync(approvalsDir(g.kgDir), { recursive: true, force: true });

const run = async (): Promise<string[]> => stop.repeatStop(o, '');
const PREFIX = 'no further code check: ';
function kindOf(lines: string[]): string {
  const table = lines.some(l => l.startsWith(PREFIX) && l.includes('| fix: complete each table'));
  const person = lines.some(l => l.startsWith(PREFIX) && !l.includes('| fix: complete each table'));
  return person && table ? "person's line and table line" : person ? "person's line" : table ? 'table line' : 'no line';
}

// ── R-1: the table of the contract, copied ────────────────────────────────
const SITUATIONS = `
| Check history: whole, changed | Fails: none, 1, 2, 3 or more | In the contract: yes, no | Table: complete, not complete | Answer: none, waits, rejected, earlier check, not written, go-on, limit, split | Result |
| --- | --- | --- | --- | --- | --- |
| whole | none | any | any | any | no line |
| whole | 1 | yes | any | any | no line |
| whole | 2 | yes | complete | any | no line |
| whole | 2 | yes | not complete | any | table line |
| whole | 3 or more | yes | complete | go-on, limit | no line |
| whole | 3 or more | yes | not complete | go-on, limit | table line |
| whole | 3 or more | yes | complete | none, waits, rejected, earlier check, not written, split | person's line |
| whole | 3 or more | yes | not complete | none, waits, rejected, earlier check, not written, split | person's line and table line |
| whole | 1, 2, 3 or more | no | any | split | no line |
| whole | 1, 2, 3 or more | no | any | none, waits, rejected, earlier check, not written, go-on, limit | person's line |
| changed | none | any | any | go-on, limit | no line |
| changed | none | yes | any | split | person's line |
| changed | none | no | any | split | no line |
| changed | none | any | any | none, waits, rejected, earlier check, not written | person's line |
| changed | 1 | yes | any | go-on, limit | no line |
| changed | 1 | yes | any | none, waits, rejected, earlier check, not written, split | person's line |
| changed | 2, 3 or more | yes | complete | go-on, limit | no line |
| changed | 2, 3 or more | yes | not complete | go-on, limit | table line |
| changed | 2, 3 or more | yes | complete | none, waits, rejected, earlier check, not written, split | person's line |
| changed | 2, 3 or more | yes | not complete | none, waits, rejected, earlier check, not written, split | person's line and table line |
| changed | 1, 2, 3 or more | no | any | split | no line |
| changed | 1, 2, 3 or more | no | any | none, waits, rejected, earlier check, not written, go-on, limit | person's line |
`;

async function situations(): Promise<void> {
  console.error('\n📋 every combination of the table of R-1 (EV-2)');
  const rows = SITUATIONS.trim().split('\n').map(l => l.replace(/^\||\|$/g, '').split('|').map(c => c.trim()));
  const columns = rows[0].slice(0, -1).map(h => h.slice(h.indexOf(':') + 1).split(',').map(v => v.trim()));
  const body = rows.slice(2).map(r => ({ cells: r.slice(0, -1).map((c, i) => (c === 'any' ? columns[i] : c.split(',').map(v => v.trim()))), want: r[r.length - 1] }));
  let all: string[][] = [[]];
  for (const c of columns) all = all.flatMap(p => c.map(v => [...p, v]));
  assert(all.length === 256, 'the table has 256 combinations', String(all.length));
  const wrong: string[] = [];
  let ambiguous = 0;
  for (const combo of all) {
    const hit = body.filter(r => combo.every((v, i) => r.cells[i].includes(v)));
    if (hit.length !== 1) { ambiguous++; continue; }
    const [history, fails, inContract, table, ans] = combo;
    noAnswers();
    const checks = fails === 'none' ? [check()] : fails === '1' ? [check('R-1')] : fails === '2' ? [check('R-1'), check('R-1')] : [check('R-1'), check('R-1'), check('R-1')];
    setHistory(checks, history as 'whole' | 'changed');
    let text = inContract === 'yes' ? BASE : without(BASE, 'R-1');
    if (table === 'complete') text += `\n${tableOf('R-1')}`;
    setContract(text);
    const hash = linesHash(checks);
    if (ans === 'waits') answerFor(hash, { way: 'go-on' });
    else if (ans === 'rejected') answerFor(hash, { way: 'go-on' }, 'rejected');
    else if (ans === 'earlier check') answerFor(linesHash([...checks, check()]), { way: 'go-on' }, 'approved');
    else if (ans === 'not written') answerFor(hash, { way: 'limit', sentence: 'a sentence nobody wrote down' }, 'approved');
    else if (ans === 'go-on') answerFor(hash, { way: 'go-on' }, 'approved');
    else if (ans === 'limit') answerFor(hash, { way: 'limit', sentence: SENTENCE }, 'approved');
    else if (ans === 'split') answerFor(hash, { way: 'split', ids: ['R-1'] }, 'approved');
    const got = kindOf(await run());
    if (got !== hit[0].want) wrong.push(`${combo.join(' / ')}: ${got}, the table says ${hit[0].want}`);
  }
  assert(ambiguous === 0, 'each combination has one row', String(ambiguous));
  assert(wrong.length === 0, 'R-1: repeatStop holds as the table says, for all 256 combinations', `${wrong.length} differ, first: ${wrong.slice(0, 3).join('; ')}`);
}

function counting(): void {
  console.error('\n📋 the counting of fails (R-2, E-1, E-2)');
  const one = (letters: string): string => [...letters].map(c => (c === 'X' ? errored : JSON.stringify({ requirements: [{ id: 'R-1', result: c === 'F' ? 'fail' : c === 'P' ? 'pass' : 'not_proven' }] }))).join('\n');
  const counts = (text: string): string => JSON.stringify([...stop.failCounts(text, 'R')].sort());
  for (const [letters, n] of [['FF', 2], ['FPF', 2], ['F', 1], ['FFP', 0], ['FFN', 0], ['FNF', 2], ['FFX', 2], ['FXF', 2], ['FFPF', 3], ['FFNF', 3]] as const) {
    assert(counts(one(letters)) === (n ? `[["R-1",${n}]]` : '[]'), `R-2: ${letters} is ${n || 'not failing'}`, counts(one(letters)));
  }
  assert(counts([check('R-1', 'R-2'), check('R-1', 'R-2')].join('\n')) === '[["R-1",2],["R-2",2]]', 'R-2: two requirements that fail twice each');
  assert(counts([check('R-1', 'R-2'), check('R-1')].join('\n')) === '[["R-1",2]]', 'R-2: the newest check decides which is failing');
  assert(counts([check('R-2'), check('R-1', 'R-2')].join('\n')) === '[["R-1",1],["R-2",2]]', 'R-2: one fails twice and one once');
  assert(counts('') === '[]' && counts('\n') === '[]', 'R-2: no history and an empty one');
  const beside = JSON.stringify({ requirements: [{ id: 'R-1', result: 'fail' }, { id: 'R-10', result: 'fail' }, { id: 'R-10', result: 'fail' }] });
  assert(counts([beside, beside].join('\n')) === '[["R-1",2],["R-10",2]]', 'R-2: R-1 beside R-10, and two entries of one id count once', counts([beside, beside].join('\n')));
  const noise = ['', '{"requirements":[{"id":"R-1","res', 'null', '{}', '{"requirements":[]}', '7', '"x"', '{"requirements":"R-1"}', '{"requirements":[null]}'];
  const mixed = [check('R-1'), ...noise, check('R-1')].join('\n');
  assert(counts(mixed) === '[["R-1",2]]', 'E-1: lines that are no answered check are passed over', counts(mixed));
  const phased = JSON.stringify({ requirements: [{ id: 'R-1.2', result: 'fail' }] });
  assert(counts([phased, phased].join('\n')) === '[["R-1.2",2]]', 'R-2: an id with a phase number is counted', counts([phased, phased].join('\n')));
  const others = JSON.stringify({ requirements: [{ id: 'E-2', result: 'fail' }, { id: 'EV-1', result: 'fail' }, { id: 'R-1', result: 'pass' }] });
  assert(counts([others, others, others].join('\n')) === '[]', 'E-2: E-2 and EV-1 that failed three times are not counted');
}

async function faults(): Promise<void> {
  console.error('\n📋 the faults of a table (R-3, E-10, E-12)');
  noAnswers();
  setHistory([check('R-1'), check('R-1')]);
  const fault = (section: string, more?: Record<string, unknown>, status?: string, text = `${BASE}\n${section}`): string | null => {
    writeFileSync(CONTRACT, text);
    review(text, more, status);
    return stop.tableFault(o, 'R-1');
  };
  const is = (name: string, got: string | null, want: RegExp): void => assert(got !== null && want.test(got), `R-3: ${name}`, String(got));
  assert(fault(tableOf('R-1')) === null, 'R-3: a complete table has no fault', String(fault(tableOf('R-1'))));
  // the example of the contract: two columns, `any` and a list of values
  const example = ['| none | any | waiting |', '| good | any | done |', '| failed | none | failed |', '| failed | good | failed, with the older result named |'];
  const two = '| Newest run: none, good, failed | Older run: none, good | Result |';
  assert(fault(tableOf('R-1', example, two)) === null, "R-3: the contract's example table has no fault", String(fault(tableOf('R-1', example, two))));
  is('(t6) a combination of two columns without a row', fault(tableOf('R-1', example.slice(0, -1), two)), /no row for Newest run = failed, Older run = good$/);
  is('(t1) no table', fault(''), /no table of situations in OUTPUT\.md/);
  is('(t1) a table of another id', fault(tableOf('R-10')), /no table of situations/);
  is('(t2) two tables', fault(`${tableOf('R-1')}\n${tableOf('R-1')}`), /two tables/);
  for (const [name, header] of [
    ['no situation column', '| Result |'], ['a column with no name', '| few, many | Result |'], ['an empty name', '| : few, many | Result |'],
    ['one value', '| count: few | Result |'], ['a value twice', '| count: few, few | Result |'], ['an empty value', '| count: few,, many | Result |'],
    ['the value any', '| count: few, any | Result |'], ['a name twice', '| count: few, many | count: a, b | Result |'],
  ]) is(`(t3) ${name}`, fault(tableOf('R-1', ['| few | x |'], header)), /the header/);
  is('(t3) no header', fault('### Situations of R-1\nTest: test/export_test.dart\n'), /the header/);
  is('(t4) another number of cells', fault(tableOf('R-1', ['| few | a | b |', '| many | c |'])), /row 1 has 3 cells/);
  is('(t4) a value the column does not list', fault(tableOf('R-1', ['| few | a |', '| lots | b |'])), /row 2.*"lots"/);
  is('(t4) any beside a value', fault(tableOf('R-1', ['| any, few | a |', '| many | b |'])), /row 1.*"any"/);
  is('(t4) an empty result', fault(tableOf('R-1', ['| few | |', '| many | b |'])), /row 1.*result/);
  const wide = (n: number, values: number): string[] => [`| ${Array.from({ length: n }, (_, i) => `c${i}: ${Array.from({ length: values }, (_, v) => `v${v}`).join(', ')}`).join(' | ')} | Result |`,
    `| ${Array(n).fill('any').join(' | ')} | a |`];
  const big = (n: number, values: number, extra: string[] = []): string => { const [header, all] = wide(n, values); return `### Situations of R-1\nTest: test/export_test.dart\n${header}\n${[all, ...extra].join('\n')}\n`; };
  is('(t5) more than 100,000 combinations', fault(big(17, 2)), /more than 100000 combinations/);
  is('(t8) not (t5): 100,000 combinations are taken', fault(big(5, 10)), /same result/);
  is('(t6) a combination without a row', fault(tableOf('R-1', ['| few | a |'])), /no row for count = many/);
  is('(t7) a combination with two rows', fault(tableOf('R-1', ['| any | a |', '| many | b |'])), /two rows for count = many/);
  is('(t6) before (t7)', fault(tableOf('R-1', ['| many | a |', '| many | b |'])), /no row for count = few/);
  is('(t8) one result for all through any', fault(tableOf('R-1', ['| any | never |'])), /same result/);
  is('(t8) one result for all through a list', fault(tableOf('R-1', ['| few, many | never |'])), /same result/);
  assert(fault(tableOf('R-1', ['| few | never |', '| many | never |'])) === null, 'R-3: the same result written out for each combination is accepted');
  is('(t9) no Test: line', fault(tableOf('R-1', undefined, undefined, '')), /no "Test:" line/);
  is('(t9) two Test: lines', fault(tableOf('R-1', undefined, undefined, 'Test: test/export_test.dart\nTest: lib/export.dart')), /two "Test:" lines/);
  is('(t9) no file of HEAD', fault(tableOf('R-1', undefined, undefined, 'Test: test/nothing.dart')), /not a file of the commit/);
  is('(t9) a folder is no file', fault(tableOf('R-1', undefined, undefined, 'Test: test')), /not a file of the commit/);
  is('(t9) no proof row of this requirement holds the path', fault(tableOf('R-1', undefined, undefined, 'Test: lib/export.dart')), /no proof row/);
  is('(t10) no record', (writeFileSync(CONTRACT, `${BASE}\n${tableOf('R-1')}\nedited\n`), stop.tableFault(o, 'R-1')), /review/);
  is('(t10) status fail', fault(tableOf('R-1', ['| few | b |', '| many | a |']), { converged: true }, 'fail'), /review/);
  is('(t10) E-12: a pass with a MEDIUM finding open', fault(tableOf('R-1', ['| few | c |', '| many | d |']), { converged: false }), /review/);
  is('(t10) E-12: a record without converged', fault(tableOf('R-1', ['| few | e |', '| many | f |']), {}), /review/);
  is('(t1) E-12: the table in a code block', fault(`\`\`\`\n${tableOf('R-1')}\`\`\`\n`), /no table of situations/);
  is('(t1) E-12: the table in a tilde block with an inner fence', fault(`~~~~\n\`\`\`\n~~~\n${tableOf('R-1')}~~~~\n`), /no table of situations/);
  writeFileSync(join(g.root, 'test', 'new_test.dart'), '// not committed\n');
  is('(t9) E-12: a file of the working folder that is not committed', fault('', undefined, undefined, `${BASE.replace(PROOF, `${PROOF}\n- [ ] [EV-91] \`test/new_test.dart\` passes (R-1)`)}\n${tableOf('R-1', undefined, undefined, 'Test: test/new_test.dart')}`), /not a file of the commit/);
  rmSync(join(g.root, 'test', 'new_test.dart'));
  assert(fault(`${tableOf('R-1')}\n## Another heading\n| not | a row |\n`) === null, 'R-3: the table ends at the next heading');

  // the order of the faults: a table with two faults names the earlier one
  writeFileSync(join(g.root, 'test', 'new_test.dart'), '// not committed\n');
  const wideRows = (header: number): string => `| ${Array(header).fill('any').join(' | ')} | a |`;
  const wideHeader = `| ${Array.from({ length: 17 }, (_, i) => `c${i}: x, y`).join(' | ')} | Result |`;
  is('(t2) before (t3)', fault(`${tableOf('R-1', [], '| count: few | Result |')}\n${tableOf('R-1')}`), /two tables/);
  is('(t3) before (t4)', fault(tableOf('R-1', ['| few | a | b |'], '| count: few | Result |')), /the header/);
  is('(t4) before (t5)', fault(tableOf('R-1', [`${wideRows(17)} b |`], wideHeader)), /cells/);
  is('(t5) before (t6)', fault(tableOf('R-1', [], wideHeader)), /more than 100000/);
  is('(t7) before (t8)', fault(tableOf('R-1', ['| any | a |', '| many | a |'])), /two rows for/);
  is('(t8) before (t9)', fault(tableOf('R-1', ['| any | a |'], undefined, '')), /same result/);
  is('(t9) before (t10)', fault(tableOf('R-1', undefined, undefined, ''), { converged: false }), /Test:/);
  rmSync(join(g.root, 'test', 'new_test.dart'));

  // E-10: a requirement kg cannot read is gone
  for (const [name, text] of [['the contract is missing', null], ['the line has no checkbox', BASE.replace(/^- \[.\] \[R-1\]/m, '- [R-1]')]] as Array<[string, string | null]>) {
    if (text === null) rmSync(CONTRACT); else writeFileSync(CONTRACT, text);
    const lines = await run();
    assert(lines.length === 1 && lines[0].includes('R-1 is gone from OUTPUT.md (put it back, or ask for a split)'), `E-10: ${name}: R-1 is gone`, lines.join(' / '));
  }
}

async function several(): Promise<void> {
  console.error('\n📋 several requirements at once (R-4, E-8)');
  noAnswers();
  const checks = [check('R-1', 'R-2', 'R-3'), check('R-1', 'R-2', 'R-3'), check('R-1', 'R-2', 'R-3')];
  const fail3 = setHistory(checks);
  setContract(without(BASE, 'R-3'));
  const lines = await run();
  const [person, table] = lines;
  assert(person === 'no further code check: R-1 failed 3 checks, R-2 failed 3 checks, R-3 is gone from OUTPUT.md (put it back, or ask for a split) | the person decides | fix: kg change ask recheck --split <ids>, --limit "<sentence>" or --go-on', "R-4: the person's line names each cause", person);
  assert(table === `no further code check: R-1 failed 3 checks: no table of situations in OUTPUT.md; R-2 failed 3 checks: no table of situations in OUTPUT.md | fix: complete each table in OUTPUT.md, then kg change output review, then repair the code for each situation | reasons of all checks: ${HISTORY}`, 'R-4: the table line names each requirement with its fault', table);
  assert(lines.slice(2).join('\n') === '### Situations of R-1\nTest: <path of the test>\n| <what it depends on>: <value>, <value> | <result> |\n| --- | --- |', 'R-4: the form follows with the first requirement that has no table', lines.slice(2).join('\n'));
  answerFor(linesHash(checks), { way: 'go-on' }, 'approved');
  assert((await run())[0] === `no further code check: R-3 is gone from OUTPUT.md (put it back, or ask for a split) | the person decides | fix: kg change ask recheck --split <ids>, --limit "<sentence>" or --go-on`, 'R-4: go-on with a gone requirement: the first form with the gone id', (await run()).join(' / '));
  noAnswers();
  answerFor(linesHash(checks), { way: 'split', ids: ['R-2', 'R-3'] }, 'approved');
  assert(/\| recheck [0-9a-f]{8} is accepted \| fix: take R-2 out of OUTPUT\.md$/.test((await run())[0]), 'R-7: an accepted split names only the ids still in the contract', (await run())[0]);
  noAnswers();
  answerFor(linesHash(checks), { way: 'split', ids: ['R-3'] }, 'approved');
  const lifted = await run();
  assert(lifted[0].startsWith('no further code check: R-1 failed 3 checks: '), "R-4: one approved answer lifts the person's line for all; the tables stay", lifted.join(' / '));
  setContract(without(without(BASE, 'R-3'), 'R-2'));
  assert((await run())[0].startsWith('no further code check: R-2 is gone from OUTPUT.md (put it back, or ask for a split) | the person decides | '), 'R-4: a gone id the split does not name: the first form with that id alone', (await run()).join(' / '));
  assert(fail3.length > 0, 'the history was written');

  // E-8: 18 failed checks and no mark
  noAnswers();
  setHistory(Array.from({ length: 18 }, (_, i) => check(...[i >= 8 ? 'R-1' : '', i >= 13 ? 'R-2' : '', i >= 15 ? 'R-3' : ''])), 'none');
  setContract(BASE);
  const old = await run();
  assert(old[0].startsWith('no further code check: R-1 failed 10 checks, R-2 failed 5 checks, R-3 failed 3 checks | the person decides | ') && old[1].startsWith('no further code check: R-1 failed 10 checks: '), 'E-8: both lines, each requirement with its own number', old.join(' / '));
}

// ── a yes and a history that was changed afterwards (E-4) ──────────────────
async function usedYes(): Promise<void> {
  console.error('\n📋 a yes and a changed history (E-4)');
  noAnswers();
  const checks = [check('R-1'), check('R-1'), check('R-1')];
  setHistory(checks);
  setContract(`${BASE}\n${tableOf('R-1')}`);
  answerFor(linesHash(checks), { way: 'go-on' }, 'approved');
  assert((await run()).length === 0, 'E-4: the yes lifts the line');
  setHistory([...checks, check('R-1')]); // the check the yes allowed ran: kg added its line and moved the mark
  const mark = (readPacket(g.dir) as any).check_history;
  writeFileSync(HISTORY, checks.map(l => `${l}\n`).join(''));
  const held = await run();
  assert(held.length === 1 && held[0].includes('verdicts.jsonl was changed (restore it) | the person decides | '), 'E-4: a used yes and the last line deleted: held, although the answered lines are those of the yes', held.join(' / '));
  assert(mark.bytes > readFileSync(HISTORY).length, 'the fixture: the mark is of the longer file');
  noAnswers();
  answerFor(linesHash(checks), { way: 'go-on' }, 'approved');
  assert((await run()).length === 0, 'E-4: a yes asked after the change lifts');
  appendFileSync(HISTORY, `${errored}\n`);
  assert((await run()).length === 1, 'E-4: after one more edit of the changed history that yes counts no more');
  noAnswers();
  setHistory(checks);
  answerFor(linesHash(checks), { way: 'go-on' }, 'approved');
  setHistory([...checks, errored]); // a check that ended with an error: its line and the new mark
  assert((await run()).length === 0, 'E-4: a yes is kept after a check that ended with an error');
}

async function limits(): Promise<void> {
  console.error('\n📋 the sentence of a limit (E-7)');
  const checks = [check('R-1'), check('R-1'), check('R-1')];
  setHistory(checks);
  const text = `${BASE}\n${tableOf('R-1')}`;
  const said = 'Only the   newest run\ncounts';
  noAnswers();
  answerFor(linesHash(checks), { way: 'limit', sentence: 'Only the newest run counts' }, 'approved');
  const held = async (contract: string, epic: string): Promise<string[]> => { writeEpic(epic); setContract(contract); return run(); };
  const only = await held(`${text}\n${said}\n`, '\n');
  assert(only.length === 1 && only[0].endsWith('is accepted | fix: write this into the Epic and OUTPUT.md, word for word: "Only the newest run counts"'), 'E-7: only in the contract: held', only.join(' / '));
  assert((await held(text, `\n${said}\n`)).length === 1, 'E-7: only in the Epic: held');
  assert((await held(`${text}\n${said}\n`, `\n${said}\n`)).length === 0, 'E-7: in both, with other line ends inside: free');
  const chunk = join(g.kgDir, 'sync', 'chunks', `${g.beadRef}.json`);
  const kept = readFileSync(chunk, 'utf-8');
  rmSync(chunk);
  assert((await run()).length === 1, 'E-7: the bead cannot be read: held');
  writeFileSync(chunk, kept);
  // the Epic as the daemon holds it, ahead of its sync copy: a command of a session asks the daemon
  writeEpic('\n');
  setContract(`${text}\n${said}\n`);
  const content = `${bead.title}\n\n${bead.description}\n${said}\n`;
  const daemon = createServer((req, res) => {
    req.resume();
    res.end(JSON.stringify(req.url === '/health' ? { status: 'ok', project_id: 'fixture' } : { jsonrpc: '2.0', id: 1, result: { issue: { content, version: 9 } } }));
  });
  await new Promise<void>(done => daemon.listen(0, '127.0.0.1', () => done()));
  writeFileSync(join(g.kgDir, 'daemon.port'), String((daemon.address() as { port: number }).port));
  const session = process.env.CLAUDE_CODE_SESSION_ID;
  process.env.CLAUDE_CODE_SESSION_ID = 'a-session';
  try {
    const free = await stop.repeatStop(o);
    assert(free.length === 0, 'E-7: the sentence is in the Epic of the daemon and the sync copy is behind: free', free.join(' / '));
  } finally {
    process.env.CLAUDE_CODE_SESSION_ID = session ?? '';
    rmSync(join(g.kgDir, 'daemon.port'));
    daemon.close();
  }
  writeEpic(`\n${SENTENCE}.\n`);
}

// ── the mark, written by real runs of the check (R-5, E-3, E-4, E-9) ───────
async function mark(): Promise<void> {
  console.error('\n📋 the mark of the history (R-5, E-3, E-4, E-9)');
  noAnswers();
  writeFileSync(CONTRACT, original);
  rmSync(HISTORY, { force: true });
  setHistory(null, 'none');
  const s = standIn(g);
  const whole = (): boolean => { const m = (readPacket(g.dir) as any).check_history; const t = readFileSync(HISTORY, 'utf-8'); return !!m && m.bytes === Buffer.byteLength(t) && m.sha256 === sha256Hex(t); };
  const real = async (answers: string[]): Promise<number> => (await s.run({ validate: { early: false }, answers })).r.exitCode;
  assert(await real(['garbage']) === 4 && whole(), 'R-5: a first check that ends with an error writes the mark');
  assert(await real([answer()]) === 0 && whole(), 'R-5: a finished check writes the mark', readFileSync(HISTORY, 'utf-8').slice(0, 100));
  await Promise.all([runValidate(s.options({ early: false })), runValidate(s.options({ early: false }))]);
  assert(readFileSync(HISTORY, 'utf-8').split('\n').filter(Boolean).length === 4 && whole(), 'E-9: two checks that end together: two history lines and the mark fits the file');
  const good = readFileSync(HISTORY, 'utf-8');
  const all = good.split('\n').filter(Boolean);
  const changed = (): boolean => stop.historyChanged(g.dir, (readPacket(g.dir) as any).check_history);
  const says = async (): Promise<string> => (await run()).join(' / ');
  const edits: Array<[string, () => void]> = [
    ['removed', () => rmSync(HISTORY)], ['cut by its last line', () => writeFileSync(HISTORY, `${all.slice(0, -1).join('\n')}\n`)],
    ['edited in one letter of its first line', () => writeFileSync(HISTORY, good.replace('kg-pr-verdict', 'kg-pr-verdicT'))], ['emptied', () => writeFileSync(HISTORY, '')],
    ['given one line by hand that says R-1 passed', () => appendFileSync(HISTORY, `${check()}\n`)],
  ];
  for (const [name, edit] of edits) {
    edit();
    const text = await says();
    assert(changed() && text.includes('verdicts.jsonl was changed (restore it)') && !text.includes('--split <ids>'), `E-3: ${name}: changed`, text);
    writeFileSync(HISTORY, good);
  }
  assert(!changed() && (await run()).length === 0, 'E-3: put back as it was: whole');
  const p = readPacket(g.dir) as any;
  delete p.check_history;
  writePacket(g.dir, p);
  writeFileSync(HISTORY, '');
  assert(!changed() && (await run()).length === 0, 'E-3: a packet without a mark is whole');

  // a last line cut off in the middle, as a killed write leaves it: the next check's line stands alone
  const answeredNow = (): number => readFileSync(HISTORY, 'utf-8').split('\n').filter(l => { try { return JSON.parse(l).requirements.length > 0; } catch { return false; } }).length;
  writeFileSync(HISTORY, good.slice(0, -40));
  writePacket(g.dir, { ...p, check_history: markOf(good) } as any);
  const before = answeredNow();
  noAnswers();
  answerFor(stop.answeredHash(readFileSync(HISTORY, 'utf-8')), { way: 'go-on' }, 'approved');
  assert(await real([answer()]) === 0 && answeredNow() === before + 1 && whole(), 'E-1: a check after a line cut off in the middle is counted', `${before} -> ${answeredNow()}`);
  noAnswers();
  writeFileSync(HISTORY, good);
  writePacket(g.dir, { ...p, check_history: markOf(good) } as any);

  // E-4: the yes survives an error check and is used up by an answered one
  writeFileSync(HISTORY, good);
  setContract(BASE);
  const rows: RowSpec[] = ALL_ROWS.map(r => (r[0].startsWith('[R-1]') ? [r[0], 'FAIL', 'no handling'] : r));
  const fail = answer({ rows });
  assert(await real([fail]) === 1 && await real([fail]) === 1, 'the fixture: R-1 fails two checks');
  writeFileSync(CONTRACT, `${BASE}\n${tableOf('R-1')}`);
  review(readFileSync(CONTRACT, 'utf-8'));
  assert(await real([fail]) === 1, 'the fixture: with the table a third check runs and fails R-1');
  const held = await run();
  assert(held.length === 1 && held[0].startsWith('no further code check: R-1 failed 3 checks | '), "three fails: the person's line", held.join(' / '));
  const answered = readFileSync(HISTORY, 'utf-8').split('\n').filter(Boolean).filter(l => JSON.parse(l).requirements.length > 0);
  answerFor(`sha256:${sha256Hex(answered.join('\n'))}`, { way: 'go-on' }, 'approved');
  assert((await run()).length === 0, 'E-4: the yes lifts the line');
  assert(await real(['garbage']) === 4 && (await run()).length === 0, 'E-4: after an error check the yes still counts', (await run()).join(' / '));
  assert(await real([fail]) === 1, 'E-4: the check after the yes runs');
  const again = await run();
  assert(again[0]?.startsWith('no further code check: R-1 failed 4 checks | the person decides | fix: kg change ask recheck --split <ids>'), 'E-4: an answered check uses the yes up: the first form again', again.join(' / '));
}

try {
  await situations();
  counting();
  await faults();
  await several();
  await limits();
  await usedYes();
  await mark();
} finally { if (existsSync(g.dir)) g.cleanup(); }
done();
