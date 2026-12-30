#!/usr/bin/env npx tsx
/**
 * [knowle-nj1tn3i] The code check trusts only what it read itself: the order of the question, the instructions,
 * the place check on passed requirements, the history of verdicts and the setup line. Fixture packets and the
 * fake runner; no model.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'fs';
import { join, dirname, resolve } from 'path';
import { fileURLToPath } from 'url';
import { clearLedger, makeGoodPacket, makeGoodPacketCopy, withRefs, type GoodPacket } from './fixtures/pr-fixture.js';
import { answer, type RowSpec } from './fixtures/validation-answer.js';
import { writeExe } from './fixtures/exe.js';
import { commitAll, gitc } from './fixtures/pr-git.js';
import { tempDir } from './fixtures/test-cleanup.js';
import { runValidate } from '../src/pr/validate.js';
import { attachFile, loadLedger } from '../src/pr/evidence.js';
import { readPacket } from '../src/pr/packet-store.js';
import { loadTemplateSet, shippedTemplatesDir, formatProblem } from '../src/pr/templates.js';
import { runGate } from '../src/pr/gate.js';

let passed = 0; let failed = 0;
function assert(ok: boolean, name: string, detail?: string): void {
  if (ok) { console.error(`  ✅ ${name}`); passed++; } else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf-8');
const FAKE = join(ROOT, 'scripts', 'fixtures', 'fake-runner.mjs');
const KG = 'kg: names no place that was read; ';
const WORDS = 'shown by a capture only';
const userFileOf = (g: GoodPacket): string => join(g.home, '.knowledge-graph', 'knowledge.json');

/** Run the validation with a fake `claude` that answers `text`. */
function fakeClaude(g: GoodPacket): { run(text: string, extra?: Record<string, string>, inlineDiffBytes?: number): Promise<Awaited<ReturnType<typeof runValidate>>>; verdict(): any; question(): string; packetCopy: string } {
  const bin = join(g.repo.tmp, 'bin');
  const answers = join(g.repo.tmp, 'answers.json');
  const promptOut = join(g.repo.tmp, 'sent.md');
  const packetCopy = join(g.repo.tmp, 'sent-packet');
  writeExe(join(bin, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`);
  return {
    packetCopy,
    run: (text, extra = {}, inlineDiffBytes) => {
      writeFileSync(answers, JSON.stringify([text]));
      return runValidate({ root: g.root, sessionId: '', userFile: userFileOf(g), env: { PATH: `${bin}:/usr/bin:/bin`, FAKE_RUNNER_ANSWERS: answers, FAKE_RUNNER_PROMPT_OUT: promptOut, FAKE_RUNNER_PACKET_OUT: packetCopy, ...extra }, ...(inlineDiffBytes ? { inlineDiffBytes } : {}) });
    },
    verdict: () => JSON.parse(readFileSync(join(g.dir, 'verdict.json'), 'utf-8')),
    question: () => readFileSync(promptOut, 'utf-8'),
  };
}
/** One PASS row per requirement; `reasons` replaces the reason of R-1.. in order, and a given [result, reason] pair replaces both. */
const rows = (reasons: Array<string | [string, string]>): RowSpec[] => ['R-1', 'R-2', 'R-3', 'R-4', 'R-5'].map((id, i) => {
  const x = reasons[i] ?? 'lib/export.dart:1';
  return [`[${id}] requirement ${id}`, typeof x === 'string' ? 'PASS' : x[0], typeof x === 'string' ? x : x[1]];
});
/** Validate `reasons` (at most five per run) and report for each whether kg kept the PASS. */
async function judged(f: ReturnType<typeof fakeClaude>, reasons: string[], inlineDiffBytes?: number): Promise<boolean[]> {
  const out: boolean[] = [];
  for (let i = 0; i < reasons.length; i += 5) {
    const part = reasons.slice(i, i + 5);
    await f.run(answer({ rows: rows(part) }), {}, inlineDiffBytes);
    const got = f.verdict().requirements as Array<{ result: string; reason: string }>;
    part.forEach((_, k) => out.push(got[k].result === 'pass'));
  }
  return out;
}
async function places(f: ReturnType<typeof fakeClaude>, table: Array<[string, boolean, string]>, inlineDiffBytes?: number): Promise<void> {
  const got = await judged(f, table.map(t => t[0]), inlineDiffBytes);
  table.forEach(([reason, kept, name], i) => assert(got[i] === kept, `${name}: "${reason}" ${kept ? 'stays PASS' : 'becomes NOT_PROVEN'}`, `kept=${got[i]}`));
}

async function placeChecks(): Promise<void> {
  console.error('\n📋 the place check (R-3, R-4, R-5)');
  const g = await makeGoodPacketCopy({ prefix: 'kg-acc-p-' });
  try {
    const shot = join(g.repo.tmp, 'screen.png');
    writeFileSync(shot, Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]));
    const att = attachFile({ root: g.root, packetDir: g.dir, packet: readPacket(g.dir), remote: 'origin', rows: ['EV-2'], source: shot, steps: 'Open the export page', by: 'Kiet' });
    await g.resync();
    const run = loadLedger(g.dir).records.find(r => r.kind === 'run')!;
    const f = fakeClaude(g);

    await f.run(answer({ rows: rows(['lib/export.dart:1 and test/export_test.dart:2', 'proved by the captured run', ['FAIL', 'no test'], ['NOT_PROVEN', 'not shown: no test']]) }));
    let v = f.verdict();
    const r = v.requirements as Array<{ id: string; result: string; reason: string }>;
    assert(r[0].result === 'pass' && r[0].reason === 'lib/export.dart:1 and test/export_test.dart:2', 'R-3: a row with an existing place stays as the model gave it', JSON.stringify(r[0]));
    assert(r[1].result === 'not_proven' && r[1].reason === `${KG}proved by the captured run`, 'R-3: a row that names no place becomes not_proven with the front text', JSON.stringify(r[1]));
    assert(r[2].result === 'fail' && r[2].reason === 'no test' && r[3].result === 'not_proven' && r[3].reason === 'not shown: no test', 'E-5: a FAIL or NOT_PROVEN row is unchanged', JSON.stringify(r.slice(2, 4)));
    assert(readFileSync(join(g.dir, 'VALIDATION.md'), 'utf-8').includes('| PASS | proved by the captured run |'), 'R-3: VALIDATION.md keeps the text of the model');

    const res = await f.run(answer({ rows: rows(['proved by the captured run']) }));
    v = f.verdict();
    assert(v.status === 'needs_review' && v.model_status === 'pass' && res.exitCode === 3, 'R-3: an otherwise passing result becomes needs_review', `${v.status} ${res.exitCode}`);
    assert(res.lines.some(l => l.includes('R-1: not_proven: ' + KG)), 'R-3: the printed lines show the changed row', res.lines.join(' / '));

    await places(f, [
      ['lib/export.dart:99', false, 'E-1'], ['lib/nothing.dart:1', false, 'E-1'], ['export.dart:1', true, 'E-2'],
      ['port.dart:1', false, 'E-2'], ['`lib/export.dart:1-1`', true, 'R-3'], ['see (test/export_test.dart:1-2).', true, 'R-3'],
      ['test/export_test.dart:2-3', false, 'E-1'], ['lib/export.dart', false, 'R-3'], ['EVIDENCE.md:12', false, 'R-4'],
      ['TODO.md:3', false, 'R-4'],
      // R-5: a capture needs the words and a file that was handed over
      [`${WORDS}: .knowledge-graph/packet/runs/${run.id}.log`, true, 'R-5'], [`runs/${run.id}.log, ${WORDS}`, true, 'R-5'],
      [`${WORDS}: ${att.file_name}`, true, 'R-5 (a picture has no line)'], [`see runs/${run.id}.log`, false, 'R-5'],
      [`see .knowledge-graph/packet/runs/${run.id}.log:1`, false, 'R-5'], [`${WORDS}: runs/r-00000000.log`, false, 'E-4'],
      [`${WORDS}: EVIDENCE.md`, false, 'E-4'], [`${WORDS}`, false, 'E-4'],
    ]);
  } finally { g.cleanup(); }
}

async function committedFiles(): Promise<void> {
  console.error('\n📋 removed files and committed packet names (E-3, E-12)');
  const g = await makeGoodPacketCopy({ prefix: 'kg-acc-c-' });
  try {
    rmSync(join(g.root, 'test', 'export_test.dart'));
    mkdirSync(join(g.root, 'docs'), { recursive: true });
    for (const p of ['EVIDENCE.md', 'TODO.md', join('docs', 'EVIDENCE.md')]) writeFileSync(join(g.root, p), 'one\ntwo\nthree\n');
    commitAll(g.root, withRefs('remove the test, add notes', g.beadRef));
    await places(fakeClaude(g), [
      ['test/export_test.dart was removed', true, 'E-3'], ['EVIDENCE.md:2', false, 'E-12'], ['TODO.md:2', false, 'E-12'], ['docs/EVIDENCE.md:2', true, 'E-12'],
    ]);
  } finally { g.cleanup(); }
}

async function statusRule(): Promise<void> {
  console.error('\n📋 a HIGH finding fails (R-6)');
  const g = await makeGoodPacketCopy({ prefix: 'kg-acc-s-' });
  try {
    const todo = join(g.dir, 'TODO.md');
    writeFileSync(todo, `${readFileSync(todo, 'utf-8')}\nThe owner accepts this case.\n`);
    const f = fakeClaude(g);
    await f.run(answer({ rows: rows([]), issues: ['* [HIGH] the goal is contradicted'] }));
    assert(f.verdict().status === 'fail' && f.verdict().model_status === 'pass', 'R-6: a HIGH finding is fail, also when the model says pass');
    await f.run(answer({ rows: rows([]), issues: ['* [MEDIUM] small'] }));
    assert(f.verdict().status === 'pass', 'R-17: a MEDIUM finding keeps the status it has today');
  } finally { g.cleanup(); }
}

async function history(): Promise<void> {
  console.error('\n📋 the history of verdicts (R-14)');
  const g = await makeGoodPacketCopy({ prefix: 'kg-acc-h-', shared: { code_validator: { required: true, timeout_seconds: 120 } } });
  try {
    const f = fakeClaude(g);
    const file = join(g.dir, 'verdicts.jsonl');
    const lines = (): any[] => (existsSync(file) ? readFileSync(file, 'utf-8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : []);
    const failing = answer({ rows: rows([['FAIL', 'no test']]) });
    await f.run(failing);
    await f.run(answer({ rows: rows([]) }));
    let h = lines();
    assert(h.length === 2 && h[0].status === 'fail' && h[1].status === 'pass', 'R-14: each finished check adds one line', JSON.stringify(h.map(x => x.status)));
    assert(h[0]?.answer === failing && typeof h[0]?.kg_commit === 'string' && h[0]?.requirements[0].result === 'fail', 'R-14: a line is the verdict with the full answer and kg_commit');
    assert(f.verdict().status === 'pass' && !('answer' in f.verdict()), 'R-14: verdict.json holds the newest and has no new field');
    const gate = await runGate({ root: g.root, sessionId: '', userFile: userFileOf(g), env: {} });
    assert(!gate.violations.some(x => /^V[123]$/.test(x.rule)), 'R-14: the history does not change the packet hash', gate.lines.join('; '));
    await f.run('garbage');
    h = lines();
    assert(h.length === 3 && h[2].status === 'error' && h[2].answer === '', 'R-14: an error adds one line with an empty answer', JSON.stringify(h[2]));
    await f.run(answer({ rows: rows([]) }), { FAKE_RUNNER_SIGNAL_PARENT: 'SIGINT' });
    assert(lines().length === 3, 'E-6: an interrupted run adds no line', `${lines().length}`);
    assert(!existsSync(join(f.packetCopy, 'verdicts.jsonl')) && !f.question().includes('verdicts.jsonl'), 'R-14: the sealed copy and the question hold no history');
  } finally { g.cleanup(); }
}

/** A changed file that the sealed copy leaves out is a place, as its differences stand in the question (E-15). */
async function leftOutFiles(): Promise<void> {
  console.error('\n📋 changed files that the sealed copy leaves out (E-15)');
  const g = await makeGoodPacketCopy({ prefix: 'kg-acc-l-' });
  try {
    const put = (path: string, text: string): void => {
      mkdirSync(dirname(join(g.root, path)), { recursive: true });
      writeFileSync(join(g.root, path), text);
    };
    gitc(g.root, 'checkout', '-q', 'main');
    put('.claude/rules/kept.md', 'one\ntwo\nthree\n');
    commitAll(g.root, 'a rule of the base');
    gitc(g.root, 'push', '-q', 'origin', 'main');
    gitc(g.root, 'checkout', '-q', g.branch);
    gitc(g.root, 'rebase', '-q', 'main');
    put('.claude/rules/changed.md', 'one\ntwo\nthree\n');
    put('.knowledge-graph/notes.md', 'one\ntwo\nthree\n');
    commitAll(g.root, withRefs('change a rule and a note', g.beadRef));
    const f = fakeClaude(g);
    const table: Array<[string, boolean, string]> = [
      ['.claude/rules/changed.md:2', true, 'E-15'], ['.claude/rules/changed.md:4', false, 'E-15'], ['.claude/rules/changed.md', false, 'E-15'],
      ['.claude/rules/kept.md:1', false, 'E-15'], ['.knowledge-graph/notes.md:1', false, 'E-15'],
    ];
    await places(f, table);
    assert(f.question().includes('+++ b/.claude/rules/changed.md'), 'E-15: the differences of the left-out file stand in the question');
    await places(f, table, 10);
    assert(f.question().includes('.knowledge-graph/packet/change.diff'), 'E-15: the second round had the diff as a file');
  } finally { g.cleanup(); }
}

/** The headers of the question's parts, in the order of the contract. */
const PARTS = ['Facts about this change', 'Answer form:', 'You are an independent Software Validation Agent', '----- EPIC.md -----', '----- OUTPUT.md -----', '----- diff -----', '----- captured runs -----', '- proof files: ', '----- author\'s notes: claims to check, read last -----', '----- TODO.md -----', '----- EVIDENCE.md -----'];
const inOrder = (q: string, parts: string[]): boolean => parts.map(p => q.indexOf(p)).every((x, i, a) => x >= 0 && (i === 0 || x > a[i - 1]));
const printed = async (g: GoodPacket, inlineDiffBytes?: number): Promise<string> => {
  const file = join(g.repo.tmp, 'q.md');
  const r = await runValidate({ root: g.root, printPrompt: file, sessionId: '', userFile: userFileOf(g), env: {}, ...(inlineDiffBytes ? { inlineDiffBytes } : {}) });
  if (r.exitCode !== 0) throw new Error(r.lines.join('; '));
  return readFileSync(file, 'utf-8');
};
/** The instructions as they stand in a question: from their first line to the Epic. */
const instructionsOf = (q: string): string => q.slice(q.indexOf('You are an independent'), q.indexOf('----- EPIC.md -----'));

async function order(): Promise<void> {
  console.error('\n📋 the order of the question (R-1, R-17)');
  const g = await makeGoodPacketCopy({ prefix: 'kg-acc-o-' });
  try {
    const q = await printed(g);
    assert(inOrder(q, PARTS), 'R-1: --print-prompt: facts, instructions, Epic, contract, diff, runs, notes', PARTS.map(p => q.indexOf(p)).join(','));
    const big = await printed(g, 10);
    assert(inOrder(big, PARTS) && big.indexOf('.knowledge-graph/packet/change.diff') > big.indexOf('----- diff -----') && big.indexOf('.knowledge-graph/packet/change.diff') < big.indexOf('----- captured runs -----'), 'R-1: a diff as a file: the same order, the file named in the diff part');
    assert(instructionsOf(q) === instructionsOf(big), 'R-17: a one-line and a large change get the same instructions');
    const f = fakeClaude(g);
    await f.run(answer({ rows: rows([]) }));
    assert(inOrder(f.question(), PARTS), 'R-1: the question the runner gets has the same order');
    assert(q.indexOf('- lint (') < q.indexOf('Answer form:') && q.indexOf('- captured runs:') > q.indexOf('----- captured runs -----'), 'R-1: the run lines stand in the captured runs part, not in the facts');
    await clearLedger(g);
    const none = await printed(g);
    assert(/- captured runs:\n  - none\n/.test(none) && !none.includes('module verdicts'), 'E-8: no run and no module map: none is said, no module line');
    writeFileSync(join(g.kgDir, 'settings.json'), JSON.stringify({ ...JSON.parse(readFileSync(join(g.kgDir, 'settings.json'), 'utf-8')), modules: { impact: 'on' } }));
    const mods = await printed(g);
    assert(mods.indexOf('- module verdicts') > mods.indexOf('----- author\'s notes') && mods.indexOf('- module verdicts') < mods.indexOf('----- TODO.md -----'), 'R-1: the module verdicts stand in the notes, before the task file');
  } finally { g.cleanup(); }
  const h = await makeGoodPacket({
    prefix: 'kg-acc-r-',
    editTemplates: dir => {
      for (const [from, to] of [['TODO', 'TASKS'], ['EVIDENCE', 'PROOF']]) {
        for (const ext of ['.md', '.roles.json']) renameSync(join(dir, `${from}${ext}`), join(dir, `${to}${ext}`));
        for (const file of ['set.json', 'PR_BODY.roles.json', `${to}.roles.json`]) writeFileSync(join(dir, file), readFileSync(join(dir, file), 'utf-8').replaceAll(`"${from}"`, `"${to}"`));
      }
    },
  });
  try {
    const q = await printed(h);
    assert(inOrder(q, ['----- OUTPUT.md -----', '----- diff -----', '----- captured runs -----', '----- author\'s notes', '----- TASKS.md -----', '----- PROOF.md -----']), 'E-7: task and proof files of other names are found by their roles and stand last');
  } finally { h.cleanup(); }
}

/** The new texts of Part B of the output contract, word for word. */
const TEXTS = [
  ['the list', 'You will receive, in this order:\n* EPIC.md — business context and overall goal\n* OUTPUT.md — expected final behavior / acceptance criteria\n* The change — actual code changes on branch {{branch}} at repos {{repo}}\n* Captured runs — what the commands printed that the author chose and the knowledge graph tool ran\n* TODO.md — the author\'s tasks and notes\n* EVIDENCE.md — the author\'s claims about the proof\n'],
  ['the order of work', 'Work in this order: from EPIC.md, OUTPUT.md and the code, first list for yourself what could be wrong. Only then read the captured runs, TODO.md and EVIDENCE.md. A note explains a choice; it proves nothing.'],
  ['rule 1', '1. Treat OUTPUT.md as the primary validation contract. Rule 10 is its one limit.\n'],
  ['rule 4', '4. Treat EVIDENCE.md and TODO.md as the author\'s claims: a list of things to check. What they say is not a reason for a PASS.\n'],
  ['rule 5', 'A requirement is PASS only when you saw it hold yourself: in the code, and in a test at the head commit that exercises it and would fail if it were broken. A test that replaces a part with a stand-in shows nothing about that part: read the real part. A requirement about a text (a document, a setting, an instruction) needs the text only. In the Evidence / Reason cell name what you read as path:line (for example src/cli.ts:442), the code or text and the test. kg counts a passed requirement whose cell holds no path:line of a file of the commit as NOT_PROVEN: a file name, a test title, a run id or an attached file alone is no such place. There are two exceptions: a file the change deletes, named by its path, and a requirement about something outside the repository (the last sentence of this paragraph). When a file you need is not viewable, name its line in the diff, counted as the file is after the change; when the diff does not show the file either, name the line of the test that checks it. For a requirement about the change as a whole (code only moved, a version raised, a part left alone), name a line you read that shows it, as the file is after the change. A captured run is a fact about what that command printed on that commit: it shows that the test the author chose passed, not that the requirement is met. When no test exercises the requirement, or only a run you do not have would show it, the result is NOT_PROVEN and the reason starts with "not shown:" and says what is missing. When a test exercises it but leaves out one of its cases, report that gap as an issue. A requirement about something outside the repository (a CI result, a service, a screen, a measurement) is judged from the captured output or the attached file: Read it, name its path, and write "shown by a capture only".'],
  ['the proof rows', 'For a proof row (a check to run, not a requirement): normally a passing run marked "for the current diff: yes" proves its row'],
  ['rule 10', '10. The goal decides over the contract. The goal is what EPIC.md says in its summary, its goal section and its acceptance criteria. A result that contradicts it is at least HIGH, also when OUTPUT.md allows or prescribes that result: quote the sentence of the goal and name the OUTPUT.md row. The exception is a case that EPIC.md itself names as not covered by the goal; an exception that only OUTPUT.md, TODO.md or EVIDENCE.md states does not lower the severity.'],
  ['the answer form', '| <requirement> | PASS / FAIL / NOT_PROVEN | <path:line you read, then a short explanation> |\n'],
];

function instructions(): void {
  console.error('\n📋 the instructions (R-2)');
  const set = loadTemplateSet(shippedTemplatesDir(), 'shipped');
  assert(set.set !== null && set.problems.length === 0, 'R-2: the shipped set loads with no problem', set.problems.map(formatProblem).join('; '));
  const text = read('assets/pr/templates/VALIDATION_PROMPT.md');
  for (const [name, want] of TEXTS) assert(text.includes(want), `R-2: ${name} holds the text of the contract word for word`);
  for (let n = 1; n <= 10; n++) assert(new RegExp(`^${n}\\. `, 'm').test(text), `R-2: rule ${n} is under its number`);
  assert(text.indexOf('\n10. ') > text.indexOf('\n9. ') && text.indexOf('\n10. ') < text.indexOf('## Required Output'), 'R-2: rule 10 follows rule 9');
  assert([...text].length <= 9183, 'R-2: at most 9,183 characters (7,527, the 1,442 of rule 11 and the 214 of the sentence on tables of situations)', `${[...text].length}`);
  const roles = JSON.parse(read('assets/pr/templates/VALIDATION_PROMPT.roles.json'));
  assert(roles.output?.requirement_table?.places?.capture_words === WORDS, 'R-15: the shipped set declares the places key');
}

async function setupLine(): Promise<void> {
  console.error('\n📋 the setup line and a copy without the places key (R-15)');
  const g = await makeGoodPacket({
    prefix: 'kg-acc-t-',
    editTemplates: dir => {
      const file = join(dir, 'VALIDATION_PROMPT.roles.json');
      const roles = JSON.parse(readFileSync(file, 'utf-8'));
      delete roles.output.requirement_table.places;
      writeFileSync(file, JSON.stringify(roles, null, 2));
      writeFileSync(join(dir, 'VALIDATION_PROMPT.md'), `${readFileSync(join(dir, 'VALIDATION_PROMPT.md'), 'utf-8')}\nOur own note.\n`);
    },
  });
  try {
    const out = g.kg(['change', 'setup', '--check']).out;
    const line = 'info: .knowledge-graph/pr-templates/VALIDATION_PROMPT.md differs from the shipped text, so this project may miss newer validation rules | fix: kg change templates init --force (replaces every file of the copy, keeps the old copy aside), put your own edits back, commit';
    assert(out.split('\n').includes(line), 'R-15: one information line about the validate text', out);
    assert(!out.includes('REVIEW_PROMPT.md differs'), 'R-15: a review text equal to the shipped one gets no line');
    const f = fakeClaude(g);
    await f.run(answer({ rows: rows(['proved by the captured run']) }));
    assert(f.verdict().requirements[0].result === 'pass', 'R-15: without the places key no row is changed', JSON.stringify(f.verdict().requirements[0]));
  } finally { g.cleanup(); }
}

function docs(): void {
  console.error('\n📋 the docs (R-18)');
  const has = (rel: string, ...words: string[]): void => {
    const text = read(rel);
    const missing = words.filter(w => !text.includes(w));
    assert(missing.length === 0, `R-18: ${rel} describes the change`, `missing: ${missing.join(' | ')}`);
  };
  has('docs/testing.md', 'npx tsx scripts/checker-accuracy-test.ts', 'npx tsx scripts/checker-replay-test.ts', 'checker-replay.ts', '--start-paid-runs', '--judge', 'case.json', 'does not hold');
  has('docs/key-files.md', 'checker-replay.ts', 'checker-accuracy-test', 'checker-cases');
  has('docs/cli.md', 'verdicts.jsonl');
  has('.claude/rules/pr-flow.md', 'verdicts.jsonl', WORDS, 'checker-replay');
}

(async () => {
  instructions();
  await order();
  await placeChecks();
  await committedFiles();
  await leftOutFiles();
  await statusRule();
  await history();
  await setupLine();
  docs();
})().catch(e => { console.error(e); failed++; }).finally(() => {
  console.error(`\n${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
});
