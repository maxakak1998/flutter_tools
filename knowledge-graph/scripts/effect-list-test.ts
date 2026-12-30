#!/usr/bin/env npx tsx
/**
 * [knowle-8jfznq8] The code check first lists the single effects of the contract (a run that sees no code), then must answer
 * each number of that list. Everything is observed through `runValidate`, the `kg` command and the files they write.
 * Fixture packets and the fake runner; no model.
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join, resolve } from 'path';
import { fileURLToPath } from 'url';
import { spawnSync } from 'child_process';
import { CLI, TSX, makeGoodPacketCopy, type GoodPacket, type GoodOptions } from './fixtures/pr-fixture.js';
import { answer, type RowSpec } from './fixtures/validation-answer.js';
import { writeExe } from './fixtures/exe.js';
import { runValidate } from '../src/pr/validate.js';
import { checkTemplateSet, loadTemplateSet, shippedTemplatesDir, formatProblem, type TemplateSet } from '../src/pr/templates.js';

let passed = 0; let failed = 0;
function assert(ok: boolean, name: string, detail?: string): void {
  if (ok) { console.error(`  ✅ ${name}`); passed++; } else { console.error(`  ❌ ${name}${detail ? ` — ${detail.slice(0, 700)}` : ''}`); failed++; }
}

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf-8');
const FAKE = join(ROOT, 'scripts', 'fixtures', 'fake-runner.mjs');
const userFileOf = (g: GoodPacket): string => join(g.home, '.knowledge-graph', 'knowledge.json');
const IDS = ['R-1', 'R-2', 'R-3', 'R-4', 'R-5'];
const PLACE = 'lib/export.dart:1';

/** Part A of the output contract, word for word; `<contract>` stands last. */
const PART_A = `Below are the goal (EPIC.md) and the contract (OUTPUT.md) of a change to a program. You do not see the code.
List each single effect that the requirements [R-n] of OUTPUT.md promise or forbid: something the program does or must not do (for example a message is sent, a row is written). Write one line for one effect. A sentence, a list or a bracket that names several effects gives one line for each. Keep the words of the requirement, and name the command, tool or state it holds for.
Leave out what another change, another branch or a person has to do, and statements about documents, tests or the change itself. When nothing is left of a requirement, write the one line R-n | none
Write only lines of this form and nothing else: R-n | effect

`;
/** Rule 11 of the check's instructions, word for word. */
const PART_B = `11. Judge from the effect, not from the changed lines. The list "effects to judge" holds each single effect that the requirements promise or forbid; it was made from EPIC.md and OUTPUT.md before anyone saw the code. When the question holds this list, write this table before the required output, under the heading "### Effects", with one row for each number of the list and no number left out:
   | Number | The call that performs this effect | Every use of that call as path:line, found with Grep in the whole checkout | The input that breaks the requirement, or why the effect holds | holds or breaks |
   The second cell names the call that makes the effect happen, not the check that prevents it; when no code does it, say so there and write none in the third cell. The third cell holds its uses in code the change does not touch as well: a list of the places where the change added its check shows where the rule was remembered, not where it was forgotten. For the fourth cell ask of each use what it can be given: each member of a list it walks through, and each place and state it can be started in. It names what breaks the requirement, or says why nothing does. The last cell is one word and nothing else: holds or breaks; a row with other text there cannot be read. An effect that holds in some cases only is breaks: name the case in the fourth cell. An effect that is promised and that no code makes happen is breaks. A requirement is PASS only when none of its effects is breaks. No cell is empty.
`;
const HEADERS = ['Number', 'The call that performs this effect', 'Every use of that call as path:line, found with Grep in the whole checkout', 'The input that breaks the requirement, or why the effect holds', 'holds or breaks'];

/** One PASS row per requirement; a given [result, reason] replaces both cells. */
const reqRows = (given: Record<string, string | [string, string]> = {}): RowSpec[] => IDS.map(id => {
  const x = given[id] ?? PLACE;
  return [`[${id}] requirement ${id}`, typeof x === 'string' ? 'PASS' : x[0], typeof x === 'string' ? x : x[1]];
});
const row = (n: number | string, last = 'holds', why = 'no input'): string => `| F-${n} | \`save()\` | ${PLACE} | ${why} | ${last} |`;
const table = (...rows: string[]): string => ['### Effects', `| ${HEADERS.join(' | ')} |`, '| --- | --- | --- | --- | --- |', ...rows, ''].join('\n');
/** A full answer of the check: the effect table (when rows are given) in front of the required output. */
const checked = (rows: string[] | null, given: Record<string, string | [string, string]> = {}): string =>
  `${rows ? `${table(...rows)}\n` : ''}${answer({ rows: reqRows(given) })}`;
/** A first answer: effects for the named requirements, `none` for the others. */
const listed = (effects: Record<string, string[]>): string => IDS.flatMap(id => (effects[id] ?? ['none']).map(t => `${id} | ${t}`)).join('\n');
const ONE = listed({ 'R-1': ['a file is written'] });
const FIVE = listed(Object.fromEntries(IDS.map((id, i) => [id, [`effect ${i + 1}`]])));
const five = (last: Record<number, string> = {}): string[] => [1, 2, 3, 4, 5].map(n => row(n, last[n] ?? 'holds'));

interface Ran {
  exit: number; lines: string[];
  /** The starts of the first run, and the questions of the check, of this run. */
  first: Array<{ argv: string[]; cwd: string; files: string[]; prompt: string }>; checks: number; question: string;
  verdict: any; history: any[];
}
function fake(g: GoodPacket): (o?: { effects?: string[]; answers?: string[]; env?: Record<string, string> }) => Promise<Ran> {
  const bin = join(g.repo.tmp, 'bin');
  writeExe(join(bin, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`);
  let n = 0;
  return async (o = {}) => {
    // inside the packet's own folder: no handler of the test itself may stand between the stop signal of E-9 and runValidate
    const dir = join(g.repo.tmp, `run-${++n}`);
    mkdirSync(dir);
    const log = join(dir, 'fake.log');
    const promptOut = join(dir, 'sent.md');
    writeFileSync(join(dir, 'answers.json'), JSON.stringify(o.answers ?? [answer({ rows: reqRows() })]));
    if (o.effects) writeFileSync(join(dir, 'effects.json'), JSON.stringify(o.effects));
    const r = await runValidate({
      root: g.root, sessionId: '', userFile: userFileOf(g),
      env: { PATH: `${bin}:/usr/bin:/bin`, FAKE_RUNNER_LOG: log, FAKE_RUNNER_ANSWERS: join(dir, 'answers.json'), FAKE_RUNNER_PROMPT_OUT: promptOut, ...(o.effects ? { FAKE_RUNNER_EFFECTS: join(dir, 'effects.json') } : {}), ...(o.env ?? {}) },
    });
    const jsonLines = (p: string): any[] => (existsSync(p) ? readFileSync(p, 'utf-8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : []);
    const v = join(g.dir, 'verdict.json');
    return {
      exit: r.exitCode, lines: r.lines,
      first: jsonLines(`${log}.effects`), checks: jsonLines(log).filter(l => l.argv).length,
      question: existsSync(promptOut) ? readFileSync(promptOut, 'utf-8') : '',
      verdict: existsSync(v) ? JSON.parse(readFileSync(v, 'utf-8')) : null,
      history: jsonLines(join(g.dir, 'verdicts.jsonl')),
    };
  };
}
async function withPacket(prefix: string, body: (g: GoodPacket, run: ReturnType<typeof fake>) => Promise<void>, opts: GoodOptions = {}): Promise<void> {
  const g = await makeGoodPacketCopy({ prefix, shared: { code_validator: { timeout_seconds: 120 } }, ...opts });
  try { await body(g, fake(g)); } finally { g.cleanup(); }
}
const listOf = (question: string): string => /----- effects to judge -----\n([\s\S]*?)\n\n----- EPIC\.md -----/.exec(question)?.[1] ?? '';
const results = (r: Ran): string => (r.verdict?.requirements ?? []).map((x: any) => x.result).join(',');

async function firstRun(): Promise<void> {
  console.error('\n📋 the first run (R-1, E-13)');
  await withPacket('kg-eff-a-', async (g, run) => {
    const out = join(g.dir, 'OUTPUT.md');
    writeFileSync(out, `${readFileSync(out, 'utf-8')}\n${'a long line of the contract\n'.repeat(20000)}END-OF-CONTRACT\n`);
    const r = await run({ effects: [ONE], answers: [checked([row(1)])] });
    assert(r.first.length === 1 && r.checks === 1, 'R-1: one first run, then the check', `first=${r.first.length} checks=${r.checks}`);
    const q = r.first[0]?.prompt ?? '';
    assert(q.startsWith(`${PART_A}----- EPIC.md -----\n`), 'R-1: the question of Part A, word for word, then the contract', q.slice(0, 900));
    const contract = r.question.slice(r.question.indexOf('----- EPIC.md -----'), r.question.indexOf('----- diff -----'));
    assert(contract.length > 0 && q === `${PART_A}${contract.trimEnd()}\n`, 'R-1: <contract> is what the question of the check holds for EPIC.md and OUTPUT.md', `${q.length} ${contract.length}`);
    assert(q.includes('----- OUTPUT.md -----') && !/----- (diff|captured runs|TODO\.md|EVIDENCE\.md) -----/.test(q) && !q.includes('diff --git') && !q.includes('captured runs'), 'R-1: no diff, no captured run, no TODO.md, no EVIDENCE.md', q.slice(0, 200));
    assert(r.first[0]?.files.length === 0 && r.first[0].cwd !== g.root && !existsSync(r.first[0].cwd), 'R-1: an empty temporary folder, removed afterwards', JSON.stringify([r.first[0]?.files, r.first[0]?.cwd]));
    assert(r.first[0]?.argv.join(' ').includes('--model opus'), 'R-1: the model of the code check', JSON.stringify(r.first[0]?.argv));
    assert(q.includes('END-OF-CONTRACT'), 'E-13: a long contract is in the question whole');
  });
}

async function theList(): Promise<void> {
  console.error('\n📋 reading the list (R-2, R-5, E-1 to E-4, E-16)');
  await withPacket('kg-eff-b-', async (_g, run) => {
    const first = [
      'Here is the list:', '```', '- R-1 | a file is written', '* [R-2] | the pipe `a | b` is kept', '  1. R-3|an id is returned  ', 'R-9 | an unknown requirement', 'R-4 | none', 'R-4 | a link is shown', 'R-5 | none', '```',
    ].join('\n');
    let r = await run({ effects: [first], answers: [checked([row(1), row(2), row(3), row(4)])] });
    const want = 'F-1 R-1: a file is written\nF-2 R-2: the pipe `a | b` is kept\nF-3 R-3: an id is returned\nF-4 R-4: a link is shown';
    assert(listOf(r.question) === want, 'R-2: list marks, brackets and spaces are read, numbered in order, and put before the first packet file (E-1, E-2, E-3, E-4)', listOf(r.question) || r.question.slice(0, 300));
    const at = (s: string): number => r.question.indexOf(s);
    assert(at('You are an independent') < at('----- effects to judge -----') && at('## Required Output') < at('----- effects to judge -----') && at('----- effects to judge -----') < at('----- EPIC.md -----'), 'R-2: the list stands after the instructions and before the first packet file');
    assert(r.exit === 0 && r.verdict.status === 'pass', 'R-2: a full table passes', r.lines.join('; '));

    r = await run({ effects: [listed({ 'R-1': ['a file is written'] }).split('\n').join('\r\n')], answers: [checked([row(1)])] });
    assert(r.first.length === 1 && r.exit === 0 && listOf(r.question) === 'F-1 R-1: a file is written', 'R-2: a first answer with Windows line ends is read', `${r.first.length} ${r.exit} ${r.lines.join('; ')}`);

    r = await run({ answers: [checked(null)] });
    assert(r.first.length === 1 && !r.question.includes('----- effects to judge -----') && r.exit === 0 && r.checks === 1, 'R-5: every line `none`: no list, and the answer needs no table', `${r.first.length} ${r.exit} ${r.lines.join('; ')}`);

    r = await run({ effects: [ONE], answers: [checked([row(1)])] });
    assert(r.first.length === 1 && r.exit === 0 && r.checks === 1 && listOf(r.question) === 'F-1 R-1: a file is written', 'E-16: a requirement with `none` needs no row of the table', `${r.exit} ${r.lines.join('; ')}`);
    r = await run({ effects: [ONE], answers: [`${table(row(1))}\n${answer({ rows: reqRows().slice(0, 1) })}`] });
    assert(r.first.length === 1 && r.exit === 4 && /requirement R-2 has no row/.test(r.verdict.error?.message ?? ''), 'E-16: and it still needs its row in the requirement table', JSON.stringify(r.verdict?.error));
  });
}

async function missingRequirement(): Promise<void> {
  console.error('\n📋 a requirement without a line (R-3, E-12, E-15)');
  await withPacket('kg-eff-c-', async (_g, run) => {
    const short = IDS.slice(0, 3).map(id => `${id} | none`).join('\n');
    let r = await run({ effects: [short, ONE], answers: [checked([row(1)])] });
    const again = r.first[1]?.prompt ?? '';
    assert(r.first.length === 2 && again.startsWith(r.first[0].prompt) && again.includes('Your previous answer could not be read:') && again.includes('R-4, R-5') && again.includes('complete list'), 'R-3: a second question names the missing ids and asks for the complete list', again.slice(-400));
    assert(r.exit === 0 && r.checks === 1 && listOf(r.question) === 'F-1 R-1: a file is written', 'R-3: the second answer replaces the first and the check runs with it (E-12)', `${r.exit} ${listOf(r.question)}`);

    r = await run({ effects: [short, 'R-4 | a link is shown\nR-5 | none'] });
    assert(r.exit === 4 && r.first.length === 2 && r.checks === 0, 'R-3: still missing: error, and the check is not started', `${r.exit} ${r.first.length} ${r.checks}`);
    assert(r.verdict?.error?.code === 'malformed_output' && r.verdict.error.message.startsWith('effect list:') && r.verdict.error.message.includes('R-1, R-2, R-3'), 'E-15: the ids of the first answer are missing from the second, so the result is the error that names them', JSON.stringify(r.verdict?.error));
    assert(Array.isArray(r.history.at(-1)?.effects) && r.history.at(-1).effects.length === 0, 'R-3: the error line holds an empty list', JSON.stringify(r.history.at(-1)?.effects));
  });
}

async function brokenFirstRun(): Promise<void> {
  console.error('\n📋 a first run that fails, is slow or is stopped (R-4, E-9)');
  await withPacket('kg-eff-d-', async (g, run) => {
    let r = await run({ env: { FAKE_RUNNER_EFFECTS_EXIT: '3', FAKE_RUNNER_EFFECTS_STDERR: 'service down' } });
    assert(r.exit === 4 && r.verdict?.error?.code === 'runner_failed' && r.verdict.error.message.startsWith('effect list: exit 3:') && r.verdict.error.message.includes('service down') && r.checks === 0, 'R-4: a failed first run is runner_failed, its message starts with `effect list:`', JSON.stringify(r.verdict?.error));
    writeFileSync(join(g.kgDir, 'settings.local.json'), JSON.stringify({ pr: { code_validator: { timeout_seconds: 2 } } }));
    r = await run({ env: { FAKE_RUNNER_EFFECTS_SLEEP_MS: '30000' } });
    assert(r.exit === 4 && r.verdict?.error?.code === 'runner_timeout' && r.verdict.error.message === 'effect list: killed after 2 s' && r.checks === 0, 'R-4: a first run above the time limit of the check is runner_timeout', JSON.stringify(r.verdict?.error));
    writeFileSync(join(g.kgDir, 'settings.local.json'), '{}');
    const before = r.history.length;
    const was = readFileSync(join(g.dir, 'verdict.json'), 'utf-8');
    r = await run({ env: { FAKE_RUNNER_EFFECTS_SIGNAL_PARENT: 'SIGINT' } });
    assert(r.exit === 130 && r.checks === 0 && r.history.length === before && readFileSync(join(g.dir, 'verdict.json'), 'utf-8') === was, 'E-9: a stop signal in the first run: exit 130, no verdict, no history line', `${r.exit} ${r.history.length}/${before}`);
    assert(r.first.length === 1 && !existsSync(r.first[0].cwd), 'E-9: no folder is left', r.first[0]?.cwd);
  });
}

async function theTable(): Promise<void> {
  console.error('\n📋 the table of the answer (R-6, E-5, E-6, E-7, E-14)');
  await withPacket('kg-eff-e-', async (_g, run) => {
    const good = checked(five());
    const second = async (bad: string): Promise<Ran> => run({ effects: [FIVE], answers: [bad, good] });
    const asks = (r: Ran, ids: string): boolean => r.checks === 2 && r.exit === 0 && new RegExp(`Your previous answer could not be read:\\n[\\s\\S]*${ids}\\n`).test(r.question);
    let r = await second(checked(five().filter((_, i) => i !== 1 && i !== 3)));
    assert(asks(r, 'F-2, F-4'), 'R-6: missing rows: kg asks once more and names the numbers', `${r.checks} ${r.question.slice(-300)}`);
    r = await run({ effects: [FIVE], answers: [checked(five().slice(1))] });
    assert(r.exit === 4 && r.checks === 2 && r.verdict.error.code === 'malformed_output' && r.verdict.error.message.includes('F-1'), 'R-6: a second such answer is the error malformed_output', JSON.stringify(r.verdict?.error));
    r = await second(checked([`| F-1 |  | ${PLACE} | x | holds |`, ...five().slice(1)]));
    assert(asks(r, 'F-1'), 'R-6: an empty cell is no full row', `${r.checks}`);
    r = await second(checked(['| F-1 | `save()` | x | holds |', ...five().slice(1)]));
    assert(asks(r, 'F-1'), 'R-6: four cells are no full row', `${r.checks}`);
    r = await run({ effects: [FIVE], answers: [checked([row(1), '| F-2 | no code does it | same uses | x | holds |', ...five().slice(2)])] });
    assert(r.first.length === 1 && r.exit === 0 && r.checks === 1, 'R-6: kg does not judge the text of the second and third cell', `${r.exit} ${r.checks}`);
    r = await second(checked([row(1), row(2), `| F-3, F-4 | \`save()\` | ${PLACE} | x | holds |`, row(5)]));
    assert(asks(r, 'F-4'), 'E-5: two numbers in one row: only the first has its row', r.question.slice(-300));
    r = await run({ effects: [FIVE], answers: [checked([`| F-1 | \`a \\| b\` | ${PLACE} | x | holds |`, `| [F-2] | \`x || y\` | ${PLACE} | x | holds |`, `| **F-3** | \`p | q\` | ${PLACE} | x | holds |`, row(4), row(5)])] });
    assert(r.first.length === 1 && r.exit === 0 && r.checks === 1 && results(r) === 'pass,pass,pass,pass,pass', 'E-6: `\\|` and a bare `|` in code: the row is full and its last cell decides', `${r.exit} ${r.checks} ${r.lines.join('; ')}`);
    r = await second(checked(['| F-1 | | | | | holds |', ...five().slice(1)]));
    assert(asks(r, 'F-1'), 'E-6: more than five cells with empty ones and no code is no full row', `${r.checks} ${r.lines.join('; ')}`);
    r = await run({ effects: [FIVE], answers: [checked([row(1, 'holds', '`a | b`'), ...five().slice(1)])] });
    assert(r.first.length === 1 && r.exit === 0 && r.checks === 1 && results(r) === 'pass,pass,pass,pass,pass', 'E-6: a `|` inside backticks does not split the last cell', `${r.exit} ${results(r)} ${r.lines.join('; ')}`);
    r = await second(answer({ rows: reqRows() }));
    assert(asks(r, 'F-1, F-2, F-3, F-4, F-5'), 'E-7: a missing table is an answer in the wrong form', `${r.checks}`);
    r = await run({ effects: [FIVE], answers: [answer({ rows: reqRows() }).replace('### Issues Found', `${table(...five({ 2: 'breaks' }))}\n### Issues Found`)] });
    assert(r.exit === 3 && r.checks === 1 && results(r) === 'pass,not_proven,pass,pass,pass', 'E-7: a table after `### Validation Result` is read, and it does not break the other tables', `${r.exit} ${results(r)} ${r.lines.join('; ')}`);
    r = await run({ effects: [ONE], answers: [checked(['| F-1 | `save()` |  |  |  |', row(1), row(1, 'breaks')])] });
    assert(r.exit === 3 && r.checks === 1 && results(r).startsWith('not_proven,pass'), 'E-14: several rows of one number: one full row is enough, one broken row breaks it', `${r.exit} ${results(r)}`);
  });
}

async function shortRows(): Promise<void> {
  console.error('\n📋 a row that is not full (knowle-d1pphpc R-6; knowle-u241o73 R-3, R-5, E-3, E-5)');
  await withPacket('kg-eff-s-', async (_g, run) => {
    const short = '| F-1 | save | breaks |';
    for (const [rows, order] of [[[short, row(1)], 'before'], [[row(1), short], 'after']] as const) {
      const r = await run({ effects: [ONE], answers: [checked([...rows])] });
      assert(r.exit === 3 && r.checks === 1 && results(r).startsWith('not_proven,pass'), `E-20: a short breaks row ${order} a full row: the requirement is not proven`, `${r.exit} ${results(r)} ${r.lines.join('; ')}`);
    }
    let r = await run({ effects: [ONE], answers: [checked(['| F-1 | breaks |', row(1)])] });
    assert(r.exit === 3 && results(r).startsWith('not_proven'), 'R-3: a row of a number and breaks is broken too', `${r.exit} ${results(r)}`);
    for (const alone of [row(1, 'breaks', ''), '| F-1 | breaks |']) {
      r = await run({ effects: [ONE], answers: [checked([alone])] });
      assert(r.checks === 1 && r.exit === 3 && results(r).startsWith('not_proven'), `R-3: "${alone}" alone breaks the effect, and nothing is asked again`, `${r.checks} ${r.exit} ${results(r)}`);
    }
    r = await run({ effects: [ONE], answers: [checked([row(1, 'breaks', ''), row(1)])] });
    assert(r.exit === 3 && r.checks === 1 && results(r).startsWith('not_proven'), 'E-5: an empty reason ending breaks still breaks the effect', `${r.exit} ${results(r)}`);
    r = await run({ effects: [ONE], answers: [checked([row(1, 'holds', '')]), checked([row(1)])] });
    assert(r.checks === 2 && r.exit === 0, 'E-5: an empty reason ending holds, alone: asked again', `${r.checks} ${r.exit}`);
    r = await run({ effects: [ONE], answers: [checked(['| F-1 | save | holds |', row(1)])] });
    assert(r.exit === 0 && r.checks === 1 && results(r).startsWith('pass'), 'E-21: a short holds row beside a full row: still passed', `${r.exit} ${results(r)} ${r.lines.join('; ')}`);
    r = await run({ effects: [ONE], answers: [checked(['| F-1 |', '| F-1 | save |  |', row(1, ''), row(1)])] });
    assert(r.exit === 0 && r.checks === 1 && results(r).startsWith('pass'), 'E-3: a number alone, and an empty last box, are neither broken nor full', `${r.exit} ${results(r)} ${r.lines.join('; ')}`);
    r = await run({ effects: [ONE], answers: [checked([row(1, '')]), checked([row(1)])] });
    assert(r.checks === 2 && r.exit === 0, 'E-3: an empty last box alone: asked again', `${r.checks} ${r.exit}`);
    r = await run({ effects: [ONE], answers: [checked([row(1, 'holds', '')])] });
    assert(r.checks === 2 && r.exit === 4 && r.verdict.error?.code === 'malformed_output' && r.verdict.error.message.includes('F-1'), 'R-5: a holds row that is not full in both answers is the error that names the number', `${r.checks} ${r.exit} ${JSON.stringify(r.verdict?.error)}`);
    for (const last of ['holds', 'the bulk path']) {
      r = await run({ effects: [ONE], answers: [checked([`| F-1 | save | ${last} |`]), checked([row(1)])] });
      assert(r.checks === 2 && r.exit === 0 && results(r).startsWith('pass'), `R-5: a short row "${last}" and no full row: asked again, the second answer alone counts`, `${r.checks} ${r.exit} ${results(r)}`);
    }
  });
}

async function verdictWords(): Promise<void> {
  console.error('\n📋 the verdict is one word (knowle-u241o73 R-2, R-4, E-1, E-2, E-4)');
  await withPacket('kg-eff-v-', async (_g, run) => {
    const free = 'none on these pages (capture EV-9)';
    let r = await run({ effects: [ONE], answers: [checked([`| F-1 | \`save()\` | ${PLACE} | ${free} |`]), checked([row(1)])] });
    assert(r.checks === 2 && r.exit === 0 && results(r).startsWith('pass'), `E-1: a passed requirement with a row "${free}" is not read as broken: asked again`, `${r.checks} ${r.exit} ${results(r)} ${r.lines.join('; ')}`);
    assert(r.question.includes('has no full row for F-1'), 'R-4: the second question names the number', r.question.slice(-300));
    r = await run({ effects: [ONE], answers: [checked([row(1, 'holds', free)])] });
    assert(r.checks === 1 && r.exit === 0 && results(r).startsWith('pass'), 'R-2: the reason box is not judged', `${r.checks} ${r.exit} ${results(r)}`);
    for (const last of ['HOLDS', '**Holds.**', '`holds`', '"holds"', '(holds)', '_holds_!', '!holds!', '\u201cholds\u201d', '\u00abholds\u00bb', '{holds}']) {
      r = await run({ effects: [ONE], answers: [checked([row(1, last)])] });
      assert(r.checks === 1 && r.exit === 0, `R-2: "${last}" is read as holds`, `${r.checks} ${r.exit} ${results(r)}`);
    }
    for (const last of ['Breaks.', '**BREAKS**']) {
      r = await run({ effects: [ONE], answers: [checked([row(1, last)])] });
      assert(r.checks === 1 && r.exit === 3 && results(r).startsWith('not_proven'), `R-3: "${last}" is read as breaks`, `${r.checks} ${r.exit} ${results(r)}`);
    }
    for (const last of ['holds in part', 'holds?', '~~holds~~', 'breaks on an empty list', 'none']) {
      r = await run({ effects: [ONE], answers: [checked([row(1, last), row(1)])] });
      assert(r.checks === 2 && r.exit === 4 && r.verdict.error?.code === 'malformed_output' && r.verdict.error.message.includes('F-1'), `E-2: "${last}" cannot be read, also beside a full holds row; the second such answer is an error`, `${r.checks} ${r.exit} ${JSON.stringify(r.verdict?.error)}`);
    }
    r = await run({ effects: [ONE], answers: [checked([row(1, 'holds in part'), row(1, 'breaks')])] });
    assert(r.checks === 1 && r.exit === 3 && results(r).startsWith('not_proven'), 'R-4: beside a breaks row kg does not ask again', `${r.checks} ${r.exit} ${results(r)}`);
    r = await run({ effects: [ONE], answers: [checked([`| F-1 | save | ${PLACE} | a \` stray | \`holds\` |`])] });
    assert(r.checks === 1 && r.exit === 0, 'E-4: a stray backtick in the reason box does not swallow the verdict box', `${r.checks} ${r.exit} ${r.lines.join('; ')}`);
    r = await run({ effects: [ONE], answers: [checked([row(1, 'holds in part'), row(1)]), checked([row(1)])] });
    assert(r.question.includes('a row of F-1 ends in neither holds nor breaks'), 'R-4: the second question says why', r.question.slice(-300));
    r = await run({ effects: [ONE], answers: [checked([`| F-1 | save | ${PLACE} | a | b | holds |`])] });
    assert(r.checks === 1 && r.exit === 0, 'E-4: a stray `|` in the reason box: the verdict is still the last box', `${r.checks} ${r.exit}`);
  });
}

async function brokenRows(): Promise<void> {
  console.error('\n📋 a broken effect beside a passed requirement (R-7, E-8, E-10, E-11)');
  await withPacket('kg-eff-f-', async (g, run) => {
    let r = await run({ effects: [FIVE], answers: [checked(five({ 2: 'breaks' }))] });
    const reqs = r.verdict.requirements;
    assert(reqs[1].result === 'not_proven' && reqs[1].reason === `kg: effect F-2 is reported as broken; ${PLACE}`, 'R-7: the passed requirement is not_proven with the number of the row in front of its reason', JSON.stringify(reqs[1]));
    assert(r.verdict.status === 'needs_review' && r.verdict.model_status === 'pass' && r.exit === 3 && r.lines.some(l => l.includes('R-2: not_proven: kg: effect F-2 is reported as broken; ')), 'R-7: the result is at best needs_review, and the printed lines show it', `${r.verdict.status} ${r.exit}`);
    const md = readFileSync(join(g.dir, 'VALIDATION.md'), 'utf-8');
    assert(md.includes(`| [R-2] requirement R-2 | PASS | ${PLACE} |`), 'R-7: VALIDATION.md keeps the text of the model', md.slice(0, 500));
    r = await run({ effects: [FIVE], answers: [checked(five({ 1: 'breaks', 2: 'breaks' }), { 'R-1': ['FAIL', 'no test'], 'R-2': ['NOT_PROVEN', 'not shown: no test'] })] });
    assert(r.first.length === 1 && r.verdict.requirements[0].reason === 'no test' && r.verdict.requirements[0].result === 'fail' && r.verdict.requirements[1].reason === 'not shown: no test', 'R-7: a FAIL or NOT_PROVEN requirement is unchanged', JSON.stringify(r.verdict.requirements.slice(0, 2)));
    const two = listed({ 'R-1': ['a', 'b'], 'R-2': ['c'] });
    r = await run({ effects: [two], answers: [checked([row(1, 'breaks'), row(2, 'breaks'), row(3)])] });
    assert(r.verdict.requirements[0].reason === `kg: effects F-1, F-2 are reported as broken; ${PLACE}`, 'E-10: two broken numbers of one requirement: one front text that names both', r.verdict.requirements[0].reason);
    r = await run({ effects: [ONE], answers: [checked([row(1, 'breaks')], { 'R-1': 'proved by a run' })] });
    assert(r.verdict.requirements[0].reason === 'kg: effect F-1 is reported as broken; proved by a run', 'E-11: no place and a broken effect: only the front text of the effect', r.verdict.requirements[0].reason);
  });
}

async function history(): Promise<void> {
  console.error('\n📋 the history, the printed line and --print-prompt (R-8, R-10)');
  await withPacket('kg-eff-g-', async (g, run) => {
    const full = checked([row(1), row(2)]);
    const two = listed({ 'R-1': ['a file is written'], 'R-3': ['an id is returned'] });
    let r = await run({ effects: [two], answers: [full] });
    const line = r.history.at(-1);
    assert(JSON.stringify(line.effects) === JSON.stringify([{ number: 'F-1', requirement: 'R-1', text: 'a file is written' }, { number: 'F-2', requirement: 'R-3', text: 'an id is returned' }]), 'R-8: the history line holds the list: number, requirement id, text', JSON.stringify(line.effects));
    assert(line.answer === full && line.answer.includes('### Effects') && !('effects' in r.verdict), 'R-8: beside the full answer with the table; verdict.json has no new field', Object.keys(r.verdict).join(','));
    assert(r.lines.some(l => /^effect list: 2 effects in \d+ s$/.test(l)), 'R-10: one line with the number of effects and the seconds of the first run', r.lines.join(' / '));
    r = await run({ effects: [two], answers: ['garbage'] });
    assert(r.exit === 4 && r.history.at(-1).effects?.length === 2, 'R-8: an error line holds the list when it was made', JSON.stringify(r.history.at(-1).effects));

    const file = join(g.repo.tmp, 'printed.md');
    const log = join(g.repo.tmp, 'print.log');
    await runValidate({ root: g.root, printPrompt: file, sessionId: '', userFile: userFileOf(g), env: { FAKE_RUNNER_LOG: log } });
    const q = readFileSync(file, 'utf-8');
    const place = q.indexOf('effects to judge: made by a first run, not shown here');
    assert(place > q.indexOf('## Required Output') && place < q.indexOf('----- EPIC.md -----') && !q.includes('----- effects to judge -----') && !existsSync(`${log}.effects`), 'R-10: --print-prompt starts no run and says where the list would stand', `${place}`);
  });
}

async function gateLine(): Promise<void> {
  console.error('\n📋 what kg change gate says before the start (R-10)');
  await withPacket('kg-eff-h-', async (g) => {
    const bin = join(g.repo.tmp, 'bin');
    writeFileSync(join(g.repo.tmp, 'answers.json'), JSON.stringify([checked(null)]));
    const r = spawnSync(TSX, [CLI, 'change', 'gate'], { cwd: g.root, encoding: 'utf-8', env: { ...g.env, PATH: `${bin}:${g.env.PATH}`, FAKE_RUNNER_ANSWERS: join(g.repo.tmp, 'answers.json') } });
    const want = 'kg change gate: starting the code validator (claude, opus); it has two runs, each can take up to 120 s, twice that when an answer cannot be read; run this command in the background';
    assert(r.stderr.split('\n').includes(want), 'R-10: two runs, how long each can take, twice that when an answer cannot be read', r.stderr);
  }, { shared: { code_validator: { required: true, timeout_seconds: 120 } } });
}

function templates(): void {
  console.error('\n📋 the declared table and the instructions (R-9)');
  const set = loadTemplateSet(shippedTemplatesDir(), 'shipped').set as TemplateSet;
  const decl = (set.roles.VALIDATION_PROMPT.output as any)?.effects;
  assert(decl?.heading === '### Effects' && JSON.stringify(decl.columns?.map((c: any) => c.header)) === JSON.stringify(HEADERS) && decl.none_word === undefined && JSON.stringify(decl.words) === JSON.stringify({ holds: 'holds', breaks: 'breaks' }), 'R-1: the shipped roles declare the heading, the five headers and the two words', JSON.stringify(decl));
  assert(read('assets/pr/templates/VALIDATION_PROMPT.md').includes(`${PART_B}## Required Output`), 'R-9: Part B, word for word, after rule 10 and before `## Required Output`');
  const faults = (edit: (text: string) => string): string => {
    const dir = mkdtempSync(join(tmpdir(), 'kg-eff-tpl-'));
    cpSync(shippedTemplatesDir(), dir, { recursive: true });
    const file = join(dir, 'VALIDATION_PROMPT.md');
    writeFileSync(file, edit(readFileSync(file, 'utf-8')));
    const s = loadTemplateSet(dir, 'project').set as TemplateSet;
    const found = checkTemplateSet(s, s.set.modes ?? {}).problems.filter(p => p.rule === 'T2').map(formatProblem).join('; ');
    rmSync(dir, { recursive: true, force: true });
    return found;
  };
  assert(faults(t => t) === '', 'R-9: T2 accepts the shipped text', faults(t => t));
  assert(faults(t => t.split('### Effects').join('### Results')).includes('"### Effects"'), 'R-9: T2 reports a declared heading that the text does not hold');
  assert(faults(t => t.replace('| Number |', '| No |')).includes('"Number"'), 'R-9: T2 reports a declared header that the table does not hold');
  assert(faults(t => t.replace(/\bholds\b/g, 'stands')).includes('"holds"'), 'R-8: T2 reports a declared word that the text does not hold');
  const refused = (edit: (effects: any) => void): string => {
    const dir = mkdtempSync(join(tmpdir(), 'kg-eff-tpl-'));
    cpSync(shippedTemplatesDir(), dir, { recursive: true });
    const file = join(dir, 'VALIDATION_PROMPT.roles.json');
    const roles = JSON.parse(readFileSync(file, 'utf-8'));
    edit(roles.output.effects);
    writeFileSync(file, JSON.stringify(roles));
    const s = loadTemplateSet(dir, 'project').set as TemplateSet;
    const found = checkTemplateSet(s, s.set.modes ?? {}).problems.map(formatProblem).join('; ');
    rmSync(dir, { recursive: true, force: true });
    return found;
  };
  const cases: Array<[string, (e: any) => void]> = [
    ['both forms', e => { e.none_word = 'none'; }], ['neither form', e => { delete e.words; }],
    ['a missing word', e => { e.words = { holds: 'holds' }; }], ['a word used twice', e => { e.words = { holds: 'holds', breaks: 'holds' }; }],
    ['one word in two letter cases', e => { e.words = { holds: 'holds', breaks: 'Holds' }; }], ['an empty none word beside the words', e => { e.none_word = ''; }],
    ['an empty block', e => { for (const k of Object.keys(e)) delete e[k]; }], ['words that are not text', e => { e.words = { holds: 1, breaks: 2 }; }],
    ['no columns', e => { delete e.columns; }],
  ];
  for (const [name, edit] of cases) assert(/VALIDATION_PROMPT\.roles\.json: .*effects/.test(refused(edit)), `R-8: ${name} is refused with the file and the reason`, refused(edit));
}

async function oldCopy(): Promise<void> {
  console.error('\n📋 a template set without the key (R-9, AC-6)');
  await withPacket('kg-eff-i-', async (g, run) => {
    const r = await run({ effects: [ONE], answers: [checked(null)] });
    assert(r.first.length === 0 && r.checks === 1 && r.exit === 0 && !r.question.includes('----- effects to judge -----'), 'R-9: no first run, no list, the answer is read as today', `${r.first.length} ${r.exit} ${r.lines.join('; ')}`);
    const file = join(g.repo.tmp, 'printed.md');
    await runValidate({ root: g.root, printPrompt: file, sessionId: '', userFile: userFileOf(g), env: {} });
    assert(!readFileSync(file, 'utf-8').includes('effects to judge: made by'), 'R-9: --print-prompt is as today');
    assert(!r.lines.some(l => l.startsWith('effect list:')), 'R-9: and no line about an effect list');
  }, {
    editTemplates: dir => {
      const file = join(dir, 'VALIDATION_PROMPT.roles.json');
      const roles = JSON.parse(readFileSync(file, 'utf-8'));
      delete roles.output.effects;
      writeFileSync(file, JSON.stringify(roles, null, 2));
    },
  });
}

async function oldForm(): Promise<void> {
  console.error('\n📋 a set in the old form: four columns and none_word (knowle-u241o73 R-6)');
  const old = (n: number, last: string): string => `| F-${n} | \`save()\` | ${PLACE} | ${last} |`;
  await withPacket('kg-eff-o-', async (_g, run) => {
    const cases: Array<[string, boolean]> = [
      ['none', false], ['**None**', false], ['none (only a comment changed)', false], ['none; the return comes before it', false], ['None.', false],
      ['none: nothing calls it', false], ['`NONE`', false], ['none, except an old case', true], ['none for the stated case', true], ['none on these pages (capture EV-9)', true],
    ];
    for (let i = 0; i < cases.length; i += 5) {
      const part = cases.slice(i, i + 5);
      const r = await run({ effects: [FIVE], answers: [checked(part.map(([last], k) => old(k + 1, last)))] });
      part.forEach(([last, broken], k) => assert(r.checks === 1 && r.verdict?.requirements[k]?.result === (broken ? 'not_proven' : 'pass'), `R-6: last cell "${last}" is ${broken ? 'broken' : 'not broken'}`, `${r.verdict?.requirements[k]?.result} ${r.lines.join('; ')}`));
    }
    let r = await run({ effects: [FIVE], answers: [checked([old(1, 'none')]), checked([1, 2, 3, 4, 5].map(n => old(n, 'none')))] });
    assert(r.checks === 2 && r.exit === 0 && r.question.includes('has no full row for F-2, F-3, F-4, F-5'), 'R-6: missing rows are asked again, as before', `${r.checks} ${r.exit} ${r.question.slice(-300)}`);
    r = await run({ effects: [ONE], answers: [checked(['| F-1 | the bulk path |', old(1, 'none')])] });
    assert(r.exit === 3 && results(r).startsWith('not_proven'), 'R-6: a short row that does not say none is broken, as before', `${r.exit} ${results(r)}`);
  }, {
    editTemplates: dir => {
      const rf = join(dir, 'VALIDATION_PROMPT.roles.json');
      const roles = JSON.parse(readFileSync(rf, 'utf-8'));
      roles.output.effects = { heading: '### Effects', none_word: 'none', columns: [
        { role: 'number', header: 'Number' }, { role: 'call', header: 'The call that performs this effect' },
        { role: 'uses', header: 'Every use' }, { role: 'broken', header: 'Uses that break, or none' }] };
      writeFileSync(rf, JSON.stringify(roles, null, 2));
      const md = join(dir, 'VALIDATION_PROMPT.md');
      writeFileSync(md, readFileSync(md, 'utf-8').replace('## Required Output', '### Effects\n| Number | The call that performs this effect | Every use | Uses that break, or none |\n## Required Output'));
    },
  });
}

async function refusedSet(): Promise<void> {
  console.error('\n📋 a refused effects block stops the code check (knowle-u241o73 R-8)');
  await withPacket('kg-eff-r-', async (g, run) => {
    const rf = join(g.root, '.knowledge-graph', 'pr-templates', 'VALIDATION_PROMPT.roles.json');
    const roles = JSON.parse(readFileSync(rf, 'utf-8'));
    roles.output.effects.none_word = 'none';
    writeFileSync(rf, JSON.stringify(roles, null, 2));
    spawnSync('git', ['commit', '-qm', 'both forms', rf], { cwd: g.root, env: g.env });
    const r = await run({ effects: [ONE], answers: [checked([row(1)])] });
    assert(r.exit !== 0 && r.first.length === 0 && r.checks === 0 && r.lines.some(l => l.includes('VALIDATION_PROMPT.roles.json') && l.includes('none_word or words')), 'R-8: the line names the file and the reason, and no run starts', `${r.exit} ${r.first.length} ${r.checks} ${r.lines.join('; ')}`);
  }, { editTemplates: () => {} });
}

function docs(): void {
  console.error('\n📋 the docs (R-16, R-18)');
  const engine = read('docs/engine.md');
  assert(!engine.includes('amplify_factor') && !/penalty[^\n]*0\.15/.test(engine) && /confidence 0\.05/.test(engine), 'R-16: docs/engine.md drops the removed function and its default penalty, and says what a refute does');
  const has = (rel: string, ...words: string[]): void => {
    const text = read(rel);
    const missing = words.filter(w => !text.includes(w));
    assert(missing.length === 0, `R-18: ${rel} describes the change`, `missing: ${missing.join(' | ')}`);
  };
  has('.claude/rules/pr-flow.md', 'effects to judge', '### Effects', 'effect list:', 'is reported as broken', 'output.effects', '`holds` or `breaks`', 'none_word');
  has('docs/cli.md', 'makes the effect list first');
  has('docs/key-files.md', 'src/pr/effects.ts', 'scripts/effect-list-test.ts');
  has('docs/testing.md', 'scripts/effect-list-test.ts', 'and its reason holds one word of each group (a row that kg changed does not count)', 'At most six runs are open at a time', 'Each case folder holds at most 300,000 bytes');
}

(async () => {
  await verdictWords();
  templates();
  await firstRun();
  await theList();
  await missingRequirement();
  await brokenFirstRun();
  await theTable();
  await shortRows();
  await brokenRows();
  await oldForm();
  await refusedSet();
  await history();
  await gateLine();
  await oldCopy();
  docs();
})().catch(e => { console.error(e); failed++; }).finally(() => {
  console.error(`\n${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
});
