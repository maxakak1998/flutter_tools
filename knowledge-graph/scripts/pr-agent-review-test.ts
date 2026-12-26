#!/usr/bin/env npx tsx
/**
 * The independent agent review of Epics and output contracts (Epic knowle-mpwa6d9; folds in knowle-vf22pc0).
 *   Part A (T-1.1): the reviewer's start (runner variant, isolation flags, working folder) and the review record.
 *   Part B (T-2.1): `kg pr epic review` and `kg pr output review`: exit codes, records, urgent note.
 *   Part C (T-3.1): `kg pr new` and the commit gate need current records; KG data and urgent packets do not.
 *   Part D (T-4.1): the autonomy mode: `kg pr new --review agent`, validation required, V4 (another model) and V5 (records pass).
 *   Part E (T-5.1): `Review: agent` in `kg pr status`, `kg prime` and `kg pr export`.
 *   Part F (AC-6): `kg pr lint --complete` reports the same V1 to V5 for an autonomy packet, once, and the validator's prompt does not.
 *   Part G (knowle-k48w6ey): an issue that cannot be read starts the review once more.
 * Fixture packets and the fake runner (scripts/fixtures/fake-runner.mjs); no model is ever started.
 * Usage: npx tsx scripts/pr-agent-review-test.ts [A|B|C|D|E|F|G]
 */
import { writeExe } from './fixtures/exe.js';
import { spawnSync } from 'child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { basename, join } from 'path';
import { TSX, CLI, makePrProject, makeGoodPacketCopy, writeBead, writeCurrentVerdict, fakeReview, fakeFileReview, epicOf, shippedEpicBody, type GoodPacket } from './fixtures/pr-fixture.js';
import { reviewAnswer } from './fixtures/review-answer.js';
import { runReview, currentRecord, readRecord, textHash, normalizeText, reviewsDir, listRecords, writeRecord, type ReviewKind } from '../src/pr/agent-review.js';
import { readBead } from '../src/pr/bead.js';
import { epicText } from '../src/pr/render.js';
import { readPacket, writePacket } from '../src/pr/packet-store.js';
import { runLint } from '../src/pr/lint.js';
import { runValidate } from '../src/pr/validate.js';
import { runExport } from '../src/pr/export.js';
import { primeBlock } from '../src/pr/status.js';
import { hookDecision, runGate } from '../src/pr/gate.js';
import { gitc } from './fixtures/pr-git.js';
import { loadSettings } from '../src/pr/settings.js';
import { resolveRunnerCommand } from '../src/pr/runner.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const REPO = new URL('..', import.meta.url).pathname;
const FAKE = join(REPO, 'scripts', 'fixtures', 'fake-runner.mjs');
// A PATH holding only node (a symlink in a temp folder): the node folder itself may hold a real ccs or claude, which a test must never start.
const NODE_BIN = mkdtempSync(join(tmpdir(), 'kg-rev-node-'));
symlinkSync(process.execPath, join(NODE_BIN, 'node'));
const NODE_PATH = `${NODE_BIN}:/usr/bin:/bin`;
const userFileOf = (g: GoodPacket) => join(g.home, '.knowledge-graph', 'knowledge.json');
/** The review starts `claude` from PATH only (R-17): a fake `claude` in its own folder stands in for the model; the PATH that finds it. */
function fakeClaudePath(g: GoodPacket): string {
  const bin = join(g.repo.tmp, 'bin');
  writeExe(join(bin, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`);
  return `${bin}:${NODE_PATH}`;
}

interface Start { argv: string[]; cwd: string; files: string[] }

async function partA(): Promise<void> {
  console.error('\n📋 Part A: the start and the record (T-1.1)');
  const g = await makeGoodPacketCopy({ prefix: 'kg-rev-a-' });
  const log = join(g.repo.tmp, 'fake.log');
  const answers = join(g.repo.tmp, 'answers.json');
  const P = fakeClaudePath(g);
  const starts = (): Start[] => (existsSync(log) ? readFileSync(log, 'utf-8').split('\n').filter(l => l.includes('"argv"')).map(l => JSON.parse(l) as Start) : []);
  const set = g.set();
  const bead = (await readBead(g.project(), g.beadRef, '')).bead;
  if (!bead) throw new Error('fixture bead missing');
  const epic = epicText(set.roles[set.set.bead], bead.title, bead.description);
  const output = readFileSync(join(g.dir, 'OUTPUT.md'), 'utf-8');
  const review = async (kind: ReviewKind, texts: string[], extra: Record<string, string> = {}, o: { text?: string; runner?: string } = {}) => {
    writeFileSync(answers, JSON.stringify(texts));
    rmSync(log, { force: true });
    // every call here is a first review of its text (Epic knowle-t9aqmft: a record of the same source makes the next run a re-review, tested in pr-review-converge-test.ts)
    for (const n of existsSync(reviewsDir(g.kgDir)) ? readdirSync(reviewsDir(g.kgDir)).filter(x => x.startsWith(`${kind}-`)) : []) rmSync(join(reviewsDir(g.kgDir), n));
    return runReview({
      kgDir: g.kgDir, settings: g.settings(), set, kind, text: o.text ?? (kind === 'epic' ? epic : output), epic, source: kind === 'epic' ? `bead ${g.beadRef}` : 'OUTPUT.md',
      runner: o.runner, env: { PATH: P, FAKE_RUNNER_LOG: log, FAKE_RUNNER_ANSWERS: answers, ...extra },
    });
  };
  try {
    // the text hash: CRLF and trailing blank space do not matter, one character does (BR-3)
    assert(textHash('a\nb\n\n') === textHash('a\r\nb') && textHash('a\nb') !== textHash('a\nc'), 'the text hash ignores line ends and trailing blank space, and sees an edit (R-4, BR-3)');
    assert(normalizeText('x \r\n') === 'x', 'normalizeText drops the CR and the trailing blank space');

    // the built-in claude runner: the review start line (R-3, BR-2)
    const argv = resolveRunnerCommand('claude', g.settings(), { env: { PATH: NODE_PATH }, checkPath: false, variant: 'review' }).argv;
    const flag = (f: string) => argv[argv.indexOf(f) + 1];
    assert(flag('--tools') === 'Read' && flag('--permission-mode') === 'plan' && flag('--setting-sources') === '' && flag('--model') === 'opus', 'the claude review start: Read only, plan mode, no user settings, opus', argv.join(' '));
    assert(argv.includes('--strict-mcp-config') && flag('--mcp-config') === '{"mcpServers":{}}' && argv.includes('--disable-slash-commands') && argv.includes('--no-session-persistence'), 'no MCP server, no slash commands, no saved session', argv.join(' '));
    assert(Number(flag('--max-turns')) > 0 && Number(flag('--max-budget-usd')) > 0, 'a cap on turns and on spend', argv.join(' '));
    const val = resolveRunnerCommand('claude', g.settings(), { env: { PATH: NODE_PATH }, checkPath: false }).argv;
    assert(val.includes('--tools') && val.includes('Read,Grep,Glob') && !val.includes('--allowedTools'), 'the validation start is the sealed one (T-2.1)');

    let r = await review('epic', [reviewAnswer()]);
    const s1 = starts();
    assert(r.exitCode === 0 && r.record?.status === 'pass' && s1.length === 1, 'a pass: exit 0, one start, a record', r.lines.join('; '));
    assert(s1[0]?.argv.includes('--tools') && s1[0].argv.includes('plan'), 'the program got the review start line (R-2, BR-1)', JSON.stringify(s1[0]?.argv));
    assert(JSON.stringify(s1[0]?.files) === '["EPIC.md"]' && !s1[0].cwd.startsWith(g.root) && !existsSync(s1[0].cwd), 'the working folder holds only EPIC.md, is outside the project and is gone after (R-3, E-6)', JSON.stringify(s1[0]));
    r = await review('output', [reviewAnswer()]);
    assert(r.exitCode === 0 && JSON.stringify(starts()[0]?.files) === '["EPIC.md","OUTPUT.md"]', 'an output review holds EPIC.md and OUTPUT.md only (E-6)', JSON.stringify(starts()[0]?.files));

    // the record is bound to the text (R-4, BR-3)
    const rec = currentRecord(g.kgDir, 'epic', epic);
    assert(!!rec && rec.sha256 === textHash(epic) && rec.model === 'opus' && rec.runner === 'claude' && rec.launcher === 'claude' && rec.source === `bead ${g.beadRef}` && /^[0-9a-f]{64}$/.test(rec.prompt_sha256), 'the record holds the hash, model, runner, launcher and source');
    assert(currentRecord(g.kgDir, 'epic', epic.replace(/\n/g, '\r\n')) !== null, 'the same text with CRLF finds the record: a draft file and the bead share it');
    assert(currentRecord(g.kgDir, 'epic', `${epic}\nOne more word.`) === null && currentRecord(g.kgDir, 'output', epic) === null, 'an edited text, or the other kind, has no record: stale (R-4)');
    assert(currentRecord(g.kgDir, 'output', output) !== null && listRecords(g.kgDir).length >= 2 && existsSync(reviewsDir(g.kgDir)), 'the output record is kept beside it');

    // verdicts and exit codes (R-1)
    r = await review('epic', [reviewAnswer({ status: 'FAIL', issues: ['* [HIGH] The goal cannot be proven', '* Expected: a measurable goal'] })]);
    assert(r.exitCode === 1 && r.record?.status === 'fail' && r.record.findings[0]?.severity === 'high' && r.lines.some(l => l.includes('The goal cannot be proven')), 'a blocking finding: fail, exit 1, the finding is printed', r.lines.join('; '));
    r = await review('epic', [reviewAnswer({ status: 'FAIL', issues: ['* **[HIGH]** Bold severity finding', '  * Expected: cases for these:', '    - case one', '    - case two', '', '* **[LOW] Whole line bold**'] })]);
    assert(r.record?.findings.length === 2 && ['  P1 [high] Bold severity finding | expected: cases for these:', '    - case one', '    - case two', '  [low] Whole line bold'].every((x, i) => r.lines[r.lines.length - 4 + i] === x), 'bold findings and a multi-line part: every finding and each line is printed', r.lines.join('; '));
    assert(currentRecord(g.kgDir, 'epic', epic)?.status === 'fail', 'a fail is a current record: the person reads its findings (E-4)');
    r = await review('epic', [reviewAnswer({ status: 'NEEDS_REVIEW' })]);
    assert(r.exitCode === 3 && r.record?.status === 'needs_review', 'needs_review: exit 3');
    r = await review('epic', [reviewAnswer({ issues: ['* [BLOCKER] Data loss'] })]);
    assert(r.exitCode === 1 && r.record?.model_status === 'pass', 'a pass with a blocking finding is tightened to fail');
    r = await review('epic', ['garbage', reviewAnswer()]);
    assert(r.exitCode === 0 && starts().length === 2, 'an unreadable answer once, then a good one: pass on the second start');
    rmSync(reviewsDir(g.kgDir), { recursive: true, force: true });
    r = await review('epic', ['garbage', 'garbage again']);
    assert(r.exitCode === 4 && starts().length === 2 && r.record?.status === 'error' && r.record.error?.code === 'malformed_output', 'unreadable twice: exit 4, started exactly twice, a record with status error', r.lines.join('; '));
    assert(readRecord(g.kgDir, 'epic', epic)?.status === 'error' && currentRecord(g.kgDir, 'epic', epic) === null, 'an error record is not a current review (E-2)');
    r = await review('epic', [reviewAnswer()], { FAKE_RUNNER_EXIT: '3' });
    assert(r.exitCode === 4 && r.record?.error?.code === 'runner_failed', 'a reviewer that exits non-zero: exit 4, runner_failed (E-2)', r.lines.join('; '));
    r = await review('epic', ['API Error: 429 usage limit reached\n'], { FAKE_RUNNER_EXIT: '3', FAKE_RUNNER_STDERR: '[claude-code:unrecognized_model] {"model":"claude-nonexistent-model-x"}' });
    assert(r.record?.error?.message === 'exit 3: API Error: 429 usage limit reached\n[claude-code:unrecognized_model] {"model":"claude-nonexistent-model-x"}', 'runner_failed shows the answer-channel API error first, then the error-channel warning (AC-1)', r.record?.error?.message);
    r = await review('epic', [''], { FAKE_RUNNER_EXIT: '3', FAKE_RUNNER_STDERR: Array.from({ length: 12 }, (_, i) => `trace ${i + 1}`).join('\n') });
    assert(r.record?.error?.message === 'exit 3: trace 8\ntrace 9\ntrace 10\ntrace 11\ntrace 12', 'a long error output keeps only its last five lines (AC-2)', r.record?.error?.message);
    const slow = loadSettings({ projectRoot: g.root, userFile: userFileOf(g), env: {}, flags: { pr: { epic_reviewer: { timeout_seconds: 2 } } } });
    writeFileSync(answers, JSON.stringify([reviewAnswer()]));
    const t0 = Date.now();
    r = await runReview({ kgDir: g.kgDir, settings: slow, set, kind: 'epic', text: epic, source: 'x', env: { PATH: P, FAKE_RUNNER_LOG: log, FAKE_RUNNER_ANSWERS: answers, FAKE_RUNNER_SLEEP_MS: '30000' } });
    assert(r.exitCode === 4 && r.record?.error?.code === 'runner_timeout' && Date.now() - t0 < 12000, 'a reviewer that never answers is killed: exit 4, runner_timeout (E-2)', `${Date.now() - t0}ms`);

    // a project cannot point the review at another program, another start command or a launcher (R-17)
    rmSync(reviewsDir(g.kgDir), { recursive: true, force: true });
    writeFileSync(join(g.kgDir, 'settings.local.json'), JSON.stringify({ pr: { runners: { mine: { command: [process.execPath, FAKE], args: ['--mine', '{model}'], model: 'opus', prompt: 'stdin', result: 'stdout' } }, epic_reviewer: { runner: 'mine' } } }));
    r = await review('epic', [reviewAnswer()]);
    assert(r.exitCode === 2 && /needs the built-in claude runner/.test(r.lines[0]) && starts().length === 0 && listRecords(g.kgDir).length === 0, 'a custom runner is refused for the review: exit 2, no start, no record (R-17)', r.lines.join('; '));
    for (const [k, v] of [['args', ['--resume', 'x']], ['review_args', ['--only-review']], ['command', ['/tmp/wrapper']]] as Array<[string, unknown]>) {
      writeFileSync(join(g.kgDir, 'settings.local.json'), JSON.stringify({ pr: { runners: { claude: { [k]: v } } } }));
      r = await review('epic', [reviewAnswer()]);
      assert(r.exitCode === 2 && r.lines[0].includes(`runners.claude.${k}`) && starts().length === 0 && listRecords(g.kgDir).length === 0, `a configured ${k} of the claude runner is refused for the review, naming the key (R-17, E-27)`, r.lines.join('; '));
    }
    // the two reviews read their own blocks (Epic knowle-8n6fcpe, BR-2, BR-3): the model reaches the start line, and a model outside opus is refused before any start
    const modelOf = (i = 0): string | undefined => starts()[i]?.argv[starts()[i].argv.indexOf('--model') + 1];
    writeFileSync(join(g.kgDir, 'settings.local.json'), JSON.stringify({ pr: { epic_reviewer: { model: 'claude-opus-4-1' } } }));
    r = await review('epic', [reviewAnswer()]);
    assert(r.exitCode === 0 && modelOf() === 'claude-opus-4-1' && r.record?.model === 'claude-opus-4-1', 'epic_reviewer.model reaches the Epic review start line and its record', r.lines.join('; '));
    r = await review('output', [reviewAnswer()]);
    assert(r.exitCode === 0 && modelOf() === 'opus' && r.record?.model === 'opus', 'the output review keeps its own model (opus)', r.lines.join('; '));
    writeFileSync(join(g.kgDir, 'settings.local.json'), JSON.stringify({ pr: { output_reviewer: { model: 'sonnet' } } }));
    r = await review('output', [reviewAnswer()]);
    assert(r.exitCode === 2 && r.lines[0].includes('the output review runs on opus, so pr.output_reviewer.model sonnet (local settings) is refused') && starts().length === 0, 'E-4: a sonnet output reviewer is refused before any start', r.lines.join('; '));
    const before = listRecords(g.kgDir).length;
    r = await review('epic', [reviewAnswer()]);
    assert(r.exitCode === 0 && modelOf() === 'opus' && listRecords(g.kgDir).length >= before, 'a refused output reviewer does not stop the Epic review');
    rmSync(reviewsDir(g.kgDir), { recursive: true, force: true });
    writeFileSync(join(g.kgDir, 'settings.local.json'), JSON.stringify({ pr: { epic_reviewer: { model: 'sonnet' } } }));
    r = await review('epic', [reviewAnswer()]);
    assert(r.exitCode === 2 && r.lines[0].includes('the Epic review runs on opus, so pr.epic_reviewer.model sonnet (local settings) is refused') && starts().length === 0 && listRecords(g.kgDir).length === 0, 'E-4: a sonnet Epic reviewer is refused: exit 2, no start, no record', r.lines.join('; '));
    writeFileSync(join(g.kgDir, 'settings.local.json'), JSON.stringify({ pr: { runners: { claude: { model: 'sonnet' } } } }));
    r = await review('epic', [reviewAnswer()]);
    assert(r.exitCode === 0 && modelOf() === 'opus', 'E-6: an old runners.claude.model belongs to the validator: both reviews still start with opus', r.lines.join('; '));
    writeFileSync(join(g.kgDir, 'settings.local.json'), JSON.stringify({ pr: { output_reviewer: { runner: 'mine' }, runners: { mine: { command: [process.execPath, FAKE], args: [], model: 'opus', prompt: 'stdin', result: 'stdout' } } } }));
    r = await review('epic', [reviewAnswer()]);
    assert(r.exitCode === 0, 'a custom output_reviewer.runner leaves the Epic review alone', r.lines.join('; '));
    r = await review('output', [reviewAnswer()]);
    assert(r.exitCode === 2 && r.lines[0].includes('the output review needs the built-in claude runner, not "mine"') && r.lines[0].includes('pr.output_reviewer.runner'), 'E-9: the output review names pr.output_reviewer.runner', r.lines.join('; '));
    // each review has its own time limit: the output limit does not cut the Epic review
    writeFileSync(join(g.kgDir, 'settings.local.json'), JSON.stringify({ pr: { output_reviewer: { timeout_seconds: 2 } } }));
    r = await review('epic', [reviewAnswer()], { FAKE_RUNNER_SLEEP_MS: '3000' });
    assert(r.exitCode === 0, 'E-2: output_reviewer.timeout_seconds 2 does not limit the Epic review (3 s run passes)', r.lines.join('; '));
    r = await review('output', [reviewAnswer()], { FAKE_RUNNER_SLEEP_MS: '30000' });
    assert(r.exitCode === 4 && r.record?.error?.code === 'runner_timeout', 'E-2: the output review is cut at its own 2 s', r.lines.join('; '));
    rmSync(join(g.kgDir, 'settings.local.json'));
    writeFileSync(userFileOf(g), JSON.stringify({ agents: { launchers: { claude: [process.execPath, FAKE] } } }));
    r = await review('epic', [reviewAnswer()]);
    assert(r.exitCode === 2 && /agents\.launchers\.claude/.test(r.lines[0]) && starts().length === 0, 'a launcher is refused for the review (R-17)', r.lines.join('; '));
    rmSync(userFileOf(g), { force: true });

    // setup errors write nothing and start nothing (E-1)
    rmSync(reviewsDir(g.kgDir), { recursive: true, force: true });
    r = await review('epic', [reviewAnswer()], {}, { runner: 'nope' });
    assert(r.exitCode === 2 && starts().length === 0 && listRecords(g.kgDir).length === 0, 'an unknown runner: exit 2, no start, no record', r.lines.join('; '));
    r = await runReview({ kgDir: g.kgDir, settings: g.settings(), set, kind: 'epic', text: epic, source: 'x', env: { PATH: NODE_PATH, FAKE_RUNNER_LOG: log } });
    assert(r.exitCode === 2 && r.lines[0].startsWith('launcher "claude" for claude is not on PATH') && starts().length === 0 && listRecords(g.kgDir).length === 0, 'claude not on PATH: exit 2, one line with its fix, no record (E-1)', r.lines.join('; '));
    const noPrompt = { ...set, set: { ...set.set, step_prompts: { validate: set.set.step_prompts.validate } } };
    r = await runReview({ kgDir: g.kgDir, settings: g.settings(), set: noPrompt, kind: 'epic', text: epic, source: 'x', env: { PATH: NODE_PATH } });
    assert(r.exitCode === 4 && r.lines[0].startsWith('K1 template') && listRecords(g.kgDir).length === 0, 'a template set without the review prompt: exit 4 with its fix');
  } finally { g.cleanup(); }
}

async function partB(): Promise<void> {
  console.error('\n📋 Part B: the commands (T-2.1)');
  const g = await makeGoodPacketCopy({ prefix: 'kg-rev-b-' });
  const log = join(g.repo.tmp, 'fake.log');
  const answers = join(g.repo.tmp, 'answers.json');
  const set = g.set();
  const bead = (await readBead(g.project(), g.beadRef, '')).bead;
  if (!bead) throw new Error('fixture bead missing');
  const epic = epicText(set.roles[set.set.bead], bead.title, bead.description);
  const output = readFileSync(join(g.dir, 'OUTPUT.md'), 'utf-8');
  const P = fakeClaudePath(g);
  const cli = (args: string[], texts: string[] = [reviewAnswer()], path = P) => {
    writeFileSync(answers, JSON.stringify(texts));
    rmSync(log, { force: true });
    const r = spawnSync(TSX, [CLI, ...args], { cwd: g.root, encoding: 'utf-8', env: { ...g.env, PATH: path, FAKE_RUNNER_LOG: log, FAKE_RUNNER_ANSWERS: answers } });
    return { status: r.status, out: r.stdout ?? '', errOut: r.stderr ?? '' };
  };
  const startsN = () => (existsSync(log) ? readFileSync(log, 'utf-8').split('\n').filter(l => l.includes('"argv"')).length : 0);
  try {
    const draft = join(g.repo.tmp, 'draft-epic.md');
    writeFileSync(draft, epic.replace(/\n/g, '\r\n'));
    let r = cli(['pr', 'epic', 'review', '--file', draft]);
    assert(r.status === 0 && r.out.includes('Epic review pass') && currentRecord(g.kgDir, 'epic', epic)?.source === 'draft-epic.md', 'epic review --file F: exit 0, a record for that text (R-1)', r.out + r.errOut);
    rmSync(reviewsDir(g.kgDir), { recursive: true, force: true });
    r = cli(['pr', 'epic', 'review', g.beadRef]);
    assert(r.status === 0 && currentRecord(g.kgDir, 'epic', epic)?.source === `bead ${g.beadRef}`, 'epic review <bead ref>: the record of the bead\'s Epic text', r.out + r.errOut);
    r = cli(['pr', 'epic', 'review', g.beadRef], [reviewAnswer({ status: 'FAIL', issues: ['* [HIGH] The goal cannot be proven'] })]);
    assert(r.status === 1 && r.out.includes('The goal cannot be proven'), 'a fail: exit 1, the finding on stdout', r.out + r.errOut);
    rmSync(reviewsDir(g.kgDir), { recursive: true, force: true }); // the fail record above would make this a re-review with an open HIGH (pr-review-converge-test.ts)
    r = cli(['pr', 'epic', 'review', g.beadRef], [reviewAnswer({ status: 'NEEDS_REVIEW' })]);
    assert(r.status === 3, 'needs_review: exit 3');
    r = cli(['pr', 'epic', 'review', g.beadRef], ['garbage', 'garbage']);
    assert(r.status === 4 && startsN() === 2 && r.out.includes('no verdict'), 'unreadable twice: exit 4', r.out + r.errOut);
    r = cli(['pr', 'epic', 'review']);
    assert(r.status === 2 && /usage: kg change epic review/.test(r.errOut) && startsN() === 0, 'no ref and no file: usage, exit 2');
    r = cli(['pr', 'epic', 'review', 'no-such-bead']);
    assert(r.status === 1 && r.out.includes('not found') && startsN() === 0, 'an unknown bead: exit 1 before any start');
    r = cli(['pr', 'epic', 'review', '--file', join(g.repo.tmp, 'nope.md')]);
    assert(r.status === 2 && r.errOut.includes('does not exist'), 'a missing file: exit 2');
    r = cli(['pr', 'epic', 'review', g.beadRef, '--runner', 'nope']);
    assert(r.status === 2 && startsN() === 0, 'an unknown runner: exit 2, no start (setup error)', r.out + r.errOut);

    rmSync(reviewsDir(g.kgDir), { recursive: true, force: true });
    r = cli(['pr', 'output', 'review']);
    assert(r.status === 0 && r.out.includes('output contract review pass') && currentRecord(g.kgDir, 'output', output) !== null, 'output review on the current packet: exit 0, a record for its output file (R-1)', r.out + r.errOut);
    rmSync(reviewsDir(g.kgDir), { recursive: true, force: true });
    const od = join(g.repo.tmp, 'draft-output.md');
    writeFileSync(od, output);
    r = cli(['pr', 'output', 'review', '--file', od, '--epic-file', draft]);
    assert(r.status === 0 && currentRecord(g.kgDir, 'output', output)?.source === 'draft-output.md', 'output review --file F --epic-file F: a draft output contract', r.out + r.errOut);
    r = cli(['pr', 'output', 'review', '--file', od, '--bead', g.beadRef]);
    assert(r.status === 0, 'output review --file F --bead REF');
    r = cli(['pr', 'output', 'bogus']);
    assert(r.status === 2 && /usage: kg change output review/.test(r.errOut), 'an unknown subcommand: usage, exit 2');

    // BR-5: an urgent packet's review that cannot start says the hotfix goes on, and nothing refuses
    const p = readPacket(g.dir);
    p.urgent = { words: 'urgent: bulk export is broken', at: new Date().toISOString(), sha256: 'a'.repeat(64) };
    writePacket(g.dir, p);
    r = cli(['pr', 'output', 'review'], [reviewAnswer()], NODE_PATH);
    assert(r.status === 2 && r.out.includes('the review never blocks it, the hotfix goes on'), 'an urgent packet: a setup error prints the note (R-7, BR-5)', r.out + r.errOut);
    const q = readPacket(g.dir); delete q.urgent; writePacket(g.dir, q);
    r = cli(['pr', 'output', 'review'], [reviewAnswer()], NODE_PATH);
    assert(r.status === 2 && !r.out.includes('hotfix goes on'), 'a packet that is not urgent gets no such note');
  } finally { g.cleanup(); }
}

async function partC(): Promise<void> {
  console.error('\n📋 Part C: review before code (T-3.1)');
  // kg pr new
  const fx = makePrProject({ prefix: 'kg-rev-c-' });
  try {
    gitc(fx.root, 'checkout', '-q', '-b', 'feat/review-me');
    const set = fx.set();
    const ref = 'upcozm-rev0001';
    const cli = (args: string[]) => { const r = spawnSync(TSX, [CLI, ...args], { cwd: fx.root, encoding: 'utf-8', env: fx.env }); return { status: r.status, out: r.stdout ?? '', errOut: r.stderr ?? '' }; };
    writeBead(fx.kgDir, ref, 'Review me', 'The description of the Epic.', 1, undefined, false);
    const text = epicOf(set, 'Review me', 'The description of the Epic.');
    const packets = join(fx.kgDir, 'state', 'pr', 'rev');
    let r = cli(['pr', 'new', 'rev', '--bead', ref]);
    assert(r.status === 2 && r.errOut.includes('no current agent review of the Epic') && r.errOut.includes(`kg change epic review ${ref}`) && !existsSync(packets), 'kg change new without a record: exit 2, names the command, creates nothing (R-5, AC-3)', r.errOut);
    fakeReview(fx.kgDir, 'epic', text, 'error');
    r = cli(['pr', 'new', 'rev', '--bead', ref]);
    assert(r.status === 2 && !existsSync(packets), 'an error record is not a review (E-2)', r.errOut);
    fakeReview(fx.kgDir, 'epic', `${text}\nAnother paragraph.`);
    r = cli(['pr', 'new', 'rev', '--bead', ref]);
    assert(r.status === 2, 'a record for another text does not count: stale (R-4, E-3)');
    fakeReview(fx.kgDir, 'epic', text, 'fail');
    r = cli(['pr', 'new', 'rev', '--bead', ref]);
    assert(r.status === 0 && existsSync(packets), 'a record whose verdict is fail still lets the packet open: the person reads the findings (E-4)', r.out + r.errOut);
  } finally { fx.cleanup(); }

  // the commit gate
  const g = await makeGoodPacketCopy({ prefix: 'kg-rev-cg-' });
  try {
    const userFile = userFileOf(g);
    const decide = (command: string) => hookDecision({ command, cwd: g.root, sessionId: '' }, { userFile, env: {} });
    writeFileSync(join(g.kgDir, 'installed.json'), JSON.stringify({ artifacts: { '.claude/skills/kg-work/SKILL.md': 'abc123abc123' } }));
    const set = g.set();
    const bead = (await readBead(g.project(), g.beadRef, '')).bead;
    if (!bead) throw new Error('fixture bead missing');
    const epic = epicOf(set, bead.title, bead.description);
    const outPath = join(g.dir, 'OUTPUT.md');
    const output = readFileSync(outPath, 'utf-8');
    mkdirSync(join(g.root, 'lib'), { recursive: true });
    writeFileSync(join(g.root, 'lib', 'reviewed.dart'), 'void reviewed() {}\n');
    gitc(g.root, 'add', 'lib/reviewed.dart');
    let d = await decide('git commit -m fix');
    assert(d.code === 0 && d.lines.length === 0, 'a code commit with both records current passes (R-6)', d.lines.join('\n'));
    rmSync(reviewsDir(g.kgDir), { recursive: true, force: true });
    d = await decide('git commit -m fix');
    const lines = d.lines.join('\n');
    assert(d.code === 2 && lines.includes('no current agent review of the Epic') && lines.includes(`kg change epic review ${g.beadRef}`) && lines.includes('no current agent review of the output contract') && lines.includes('kg change output review'), 'without records: blocked, both fixes named (R-6, AC-4)', lines);
    fakeReview(g.kgDir, 'epic', epic);
    d = await decide('git commit -m fix');
    assert(d.code === 2 && !d.lines.join('\n').includes('of the Epic') && d.lines.join('\n').includes('output contract'), 'only the output contract is missing: only it is named', d.lines.join('\n'));
    fakeReview(g.kgDir, 'output', output, 'error');
    assert((await decide('git commit -m fix')).code === 2, 'an error record of the output contract does not count (E-2)');
    fakeReview(g.kgDir, 'output', output, 'fail');
    assert((await decide('git commit -m fix')).code === 0, 'a record whose verdict is fail lets the commit through (E-4)');
    // an edit after the review (E-3)
    writeFileSync(outPath, output.replace('## Evidence Required', '- [E-9] A late edge case. (R-1)\n## Evidence Required'));
    d = await decide('git commit -m fix');
    assert(d.code === 2 && d.lines.join('\n').includes('no current agent review of the output contract'), 'the output contract edited after its review: blocked again (R-4, E-3)', d.lines.join('\n'));
    writeFileSync(outPath, output);
    writeBead(g.kgDir, g.beadRef, bead.title, `${bead.description}\nA late rule.`, 2, 'Kiet', false);
    d = await decide('git commit -m fix');
    assert(d.code === 2 && d.lines.join('\n').includes('no current agent review of the Epic'), 'the Epic edited after its review: blocked again (R-4, E-3)', d.lines.join('\n'));
    // an urgent packet is never refused for a missing record (R-7, E-7)
    const p = readPacket(g.dir);
    p.urgent = { words: 'urgent: bulk export is broken', at: new Date().toISOString(), sha256: 'a'.repeat(64) };
    writePacket(g.dir, p);
    d = await decide('git commit -m fix');
    assert(d.code === 0 && d.lines.length === 0, 'an urgent packet commits with no record at all (R-7, AC-5)', d.lines.join('\n'));
    const q = readPacket(g.dir); delete q.urgent; writePacket(g.dir, q);
    // a commit of KG data only needs no review (R-6, AC-4)
    gitc(g.root, 'reset', '-q');
    mkdirSync(join(g.kgDir, 'sync', 'chunks'), { recursive: true });
    writeFileSync(join(g.kgDir, 'sync', 'chunks', 'kg-data-only.json'), '{}\n');
    gitc(g.root, 'add', '.knowledge-graph/sync/chunks/kg-data-only.json');
    d = await decide('git commit -m data');
    assert(d.code === 0 && d.lines.length === 0, 'a KG-data-only commit passes with no record (R-6, AC-4)', d.lines.join('\n'));
  } finally { g.cleanup(); }
}

/** Item 10 (bead knowle-1e2pqpj): the commit gate names the earlier review and the size of the re-review it would need. */
async function partC10(): Promise<void> {
  console.error('\n📋 Part C10: the commit gate line after an edit (item 10)');
  const g = await makeGoodPacketCopy({ prefix: 'kg-rev-c10-' });
  try {
    const userFile = userFileOf(g);
    const decide = () => hookDecision({ command: 'git commit -m fix', cwd: g.root, sessionId: '' }, { userFile, env: {} });
    writeFileSync(join(g.kgDir, 'installed.json'), JSON.stringify({ artifacts: { '.claude/skills/kg-work/SKILL.md': 'abc123abc123' } }));
    const set = g.set();
    const bead = (await readBead(g.project(), g.beadRef, '')).bead;
    if (!bead) throw new Error('fixture bead missing');
    const epic = epicOf(set, bead.title, bead.description);
    const outPath = join(g.dir, 'OUTPUT.md');
    const output = readFileSync(outPath, 'utf-8');
    const packetId = readPacket(g.dir).id;
    mkdirSync(join(g.root, 'lib'), { recursive: true });
    writeFileSync(join(g.root, 'lib', 'reviewed.dart'), 'void reviewed() {}\n');
    gitc(g.root, 'add', 'lib/reviewed.dart');
    const at = '2026-12-17T09:30:00.000Z';
    const rec = (kind: ReviewKind, text: string, source: string, epicForOutput?: string): void => {
      writeRecord(g.kgDir, { schema: 'kg-review/1', kind, sha256: textHash(text), status: 'pass', model_status: 'pass', findings: [], text: '', error: null, source,
        runner: 'claude', launcher: 'claude', model: 'opus', prompt_sha256: '0'.repeat(64), kg_version: 'test', started_at: at, finished_at: at,
        reviewed_text: normalizeText(text), ...(epicForOutput !== undefined ? { epic_sha256: textHash(epicForOutput) } : {}) });
    };
    const outSource = `OUTPUT.md of packet ${packetId}`;
    const lines = (): Promise<string> => decide().then(d => d.lines.join('\n'));
    const edit = (text: string): string => text.split('\n').map(l => (l.includes('[R-1]') ? `${l} More words.` : l)).join('\n');
    rec('epic', epic, `bead ${g.beadRef}`);
    rec('output', output, outSource, epic);
    assert((await decide()).code === 0, 'E-11: a record of the exact current text: no review line');
    // E-9: one line edited
    writeFileSync(outPath, edit(output));
    let l = await lines();
    assert(l.includes('commit: the output contract changed since its review of 2026-12-17 09:30 UTC (1 changed, 1 removed line) | fix: kg change output review (re-reviews those lines and the earlier findings)'), 'E-9: an edited output contract: the line names the review time and the size of the change', l);
    // E-10: only reordered lines: 0 and 0
    const rows = output.split('\n');
    const i = rows.findIndex(x => x.includes('[R-1]'));
    const j = rows.findIndex(x => x.includes('[R-2]'));
    [rows[i], rows[j]] = [rows[j], rows[i]];
    writeFileSync(outPath, rows.join('\n'));
    l = await lines();
    assert(l.includes('(0 changed, 0 removed line)'), 'E-10: lines only reordered: 0 changed, 0 removed', l);
    // E-10: the Epic changed since the output review: not a re-review, today's line
    writeFileSync(outPath, edit(output));
    rec('output', output, outSource, `${epic}\nAnother rule.`);
    l = await lines();
    assert(l.includes('no current agent review of the output contract') && !l.includes('changed since its review'), 'E-10: the Epic changed since the earlier output review: today\'s line', l);
    // E-10: never reviewed: today's line
    rmSync(reviewsDir(g.kgDir), { recursive: true, force: true });
    l = await lines();
    assert(l.includes('no current agent review of the output contract') && l.includes('no current agent review of the Epic') && !l.includes('changed since its review'), 'E-10: never reviewed: today\'s line for both', l);
    // E-13: the Epic with one line edited
    writeFileSync(outPath, output);
    rec('epic', epic, `bead ${g.beadRef}`);
    rec('output', output, outSource, epic);
    const lead = bead.description.split('\n').find(x => x.trim().length > 20) ?? '';
    writeBead(g.kgDir, g.beadRef, bead.title, bead.description.replace(lead, `${lead} More words.`), 2, 'Kiet', false);
    l = await lines();
    assert(l.includes(`commit: the Epic changed since its review of 2026-12-17 09:30 UTC (1 changed, 1 removed line) | fix: kg change epic review ${g.beadRef} (re-reviews those lines and the earlier findings)`), 'E-13: an edited Epic: the line names the review time and the size of the change', l);
  } finally { g.cleanup(); }
}

/** Dogfood item 56 (T-2.1): an Epic reviewed as a file counts for the bead whose description is that file's text. */
async function partC56(): Promise<void> {
  console.error('\n📋 Part C (item 56): a reviewed Epic file counts for its bead (E-12, E-13)');
  // kg pr new, through the real `kg pr epic review --file` and the fake runner
  const fx = makePrProject({ prefix: 'kg-rev-c56-' });
  try {
    gitc(fx.root, 'checkout', '-q', '-b', 'feat/f56-a');
    const bin = join(fx.repo.tmp, 'bin');
    writeExe(join(bin, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`);
    const answers = join(fx.repo.tmp, 'answers.json');
    const env = { ...fx.env, PATH: `${bin}:${NODE_PATH}`, FAKE_RUNNER_LOG: join(fx.repo.tmp, 'fake.log'), FAKE_RUNNER_ANSWERS: answers };
    const cli = (args: string[]) => { writeFileSync(answers, JSON.stringify([reviewAnswer()])); const r = spawnSync(TSX, [CLI, ...args], { cwd: fx.root, encoding: 'utf-8', env }); return { status: r.status, out: r.stdout ?? '', errOut: r.stderr ?? '' }; };
    // the review runs the Epic check first (Epic knowle-7m4qrap): the text is an Epic the check accepts
    const body = shippedEpicBody();
    const F = `# Review me\n\n${body}\n`;
    const file = join(fx.repo.tmp, 'review-me-epic.md');
    writeFileSync(file, F.replace(/\n/g, '\r\n')); // CRLF endings and a final newline
    let r = cli(['pr', 'epic', 'review', '--file', file]);
    assert(r.status === 0 && r.out.includes('Epic review pass'), 'the Epic file is reviewed with pass', r.out + r.errOut);
    const packets = join(fx.kgDir, 'state', 'pr');
    // E-13: one word different, and blank space at the end of an inner line: refused with today's line
    for (const [name, d] of [['one word changed', F.replace('invoices', 'bills')], ['inner trailing blank space', F.replace(body.split('\n')[0], `${body.split('\n')[0]} `)]] as const) {
      writeBead(fx.kgDir, 'upcozm-f560001', 'Review me', d, 1, undefined, false);
      r = cli(['pr', 'new', 'rev-a', '--bead', 'upcozm-f560001']);
      assert(r.status === 2 && r.errOut.includes('no current agent review of the Epic') && r.errOut.includes('kg change epic review upcozm-f560001') && !existsSync(join(packets, 'rev-a')), `E-13: a description with ${name}: refused with today's line`, r.errOut);
    }
    // E-12 / E-13: the description IS the file text (LF, no final newline)
    writeBead(fx.kgDir, 'upcozm-f560001', 'Review me', F, 1, undefined, false);
    r = cli(['pr', 'new', 'rev-a', '--bead', 'upcozm-f560001']);
    assert(r.status === 0 && existsSync(join(packets, 'rev-a')), 'E-12: kg pr new passes when the bead description is the reviewed file (CRLF and final newline in the file only)', r.out + r.errOut);
    // E-13: a record made through `kg pr epic review <ref>` before this change is still found
    gitc(fx.root, 'checkout', '-q', 'main');
    gitc(fx.root, 'checkout', '-q', '-b', 'feat/f56-b');
    writeBead(fx.kgDir, 'upcozm-f560002', 'Second one', body, 1, undefined, false);
    r = cli(['pr', 'epic', 'review', 'upcozm-f560002']);
    assert(r.status === 0, 'a review of the bead by its ref', r.out + r.errOut);
    r = cli(['pr', 'new', 'rev-b', '--bead', 'upcozm-f560002']);
    assert(r.status === 0 && existsSync(join(packets, 'rev-b')), 'E-13: a record of the whole Epic text (made by ref) is still found', r.out + r.errOut);
  } finally { fx.cleanup(); }

  // the commit gate and V5 (lint --complete of an autonomy packet) through the same lookup
  const g = await makeGoodPacketCopy({ prefix: 'kg-rev-c56g-' });
  try {
    const userFile = userFileOf(g);
    const bead = (await readBead(g.project(), g.beadRef, '')).bead;
    if (!bead) throw new Error('fixture bead missing');
    const output = readFileSync(join(g.dir, 'OUTPUT.md'), 'utf-8');
    writeFileSync(join(g.kgDir, 'installed.json'), JSON.stringify({ artifacts: { '.claude/skills/kg-work/SKILL.md': 'abc123abc123' } }));
    mkdirSync(join(g.root, 'lib'), { recursive: true });
    writeFileSync(join(g.root, 'lib', 'reviewed.dart'), 'void reviewed() {}\n');
    gitc(g.root, 'add', 'lib/reviewed.dart');
    rmSync(reviewsDir(g.kgDir), { recursive: true, force: true });
    fakeReview(g.kgDir, 'output', output);
    let d = await hookDecision({ command: 'git commit -m fix', cwd: g.root, sessionId: '' }, { userFile, env: {} });
    assert(d.code === 2 && d.lines.join('\n').includes('no current agent review of the Epic'), 'the commit gate: no record of the Epic at all is refused', d.lines.join('\n'));
    fakeReview(g.kgDir, 'epic', bead.description);
    d = await hookDecision({ command: 'git commit -m fix', cwd: g.root, sessionId: '' }, { userFile, env: {} });
    assert(d.code === 0 && d.lines.length === 0, 'E-12: the commit gate takes a current record of the description alone', d.lines.join('\n'));

  } finally { g.cleanup(); }
}

async function partD(): Promise<void> {
  console.error('\n📋 Part D: the autonomy mode (T-4.1)');
  const fx = makePrProject({ prefix: 'kg-rev-d-' });
  try {
    const ref = 'upcozm-aut0001';
    const cli = (args: string[]) => { const r = spawnSync(TSX, [CLI, ...args], { cwd: fx.root, encoding: 'utf-8', env: fx.env }); return { status: r.status, out: r.stdout ?? '', errOut: r.stderr ?? '' }; };
    writeBead(fx.kgDir, ref, 'Autonomy', 'The description of the Epic.');
    gitc(fx.root, 'checkout', '-q', '-b', 'feat/auto');
    const folder = join(fx.kgDir, 'state', 'pr', 'auto');
    let r = cli(['pr', 'new', 'auto', '--bead', ref, '--review', 'agent']);
    assert(r.status === 2 && /--author-model/.test(r.errOut) && !existsSync(folder), '--review agent without --author-model: refused, nothing created (E-5)', r.errOut);
    r = cli(['pr', 'new', 'auto', '--bead', ref, '--review', 'person', '--author-model', 'sonnet']);
    assert(r.status === 2 && /--review takes agent/.test(r.errOut), '--review takes agent only');
    r = cli(['pr', 'new', 'auto', '--bead', ref, '--author-model', 'sonnet']);
    assert(r.status === 2 && /--author-model needs --review agent/.test(r.errOut), '--author-model alone is refused');
    r = cli(['pr', 'new', 'auto', '--bead', ref, '--review', 'agent', '--author-model', 'sonnet', '--urgent']);
    assert(r.status === 2 && /urgent/.test(r.errOut) && !existsSync(folder), 'an urgent packet takes the person\'s review, not the agent\'s: refused');
    r = cli(['pr', 'new', 'auto', '--bead', ref, '--review', 'agent', '--author-model', 'sonnet']);
    const p = existsSync(folder) ? readPacket(folder) : null;
    assert(r.status === 0 && p?.review_mode === 'agent' && p.author_model === 'sonnet', 'new --review agent --author-model M: the packet records the mode and the author model (R-8, AC-6)', r.out + r.errOut);
    const plain = (() => { gitc(fx.root, 'checkout', '-q', '-b', 'feat/plain'); return cli(['pr', 'new', 'plain', '--bead', ref]); })();
    assert(plain.status === 0 && readPacket(join(fx.kgDir, 'state', 'pr', 'plain')).review_mode === undefined, 'a packet made without the flag has no review_mode');
  } finally { fx.cleanup(); }

  const g = await makeGoodPacketCopy({ prefix: 'kg-rev-dg-' });
  try {
    const userFile = userFileOf(g);
    const gate = async () => runGate({ root: g.root, sessionId: '', userFile, env: {} });
    const rules = (x: { violations: { rule: string }[] }) => x.violations.map(v => v.rule).filter(v => /^V\d$/.test(v)).sort().join(',');
    const setMode = (author?: string) => { const q = readPacket(g.dir); if (author === undefined) { delete q.review_mode; delete q.author_model; } else { q.review_mode = 'agent'; q.author_model = author; } writePacket(g.dir, q); };
    assert(rules(await gate()) === '', 'a packet that is not in autonomy mode is judged as before: no V rule (setting off)');
    setMode('sonnet');
    assert(rules(await gate()) === 'V1', 'autonomy mode requires validation although pr.code_validator.required is off: V1 with no local validation (R-8, BR-6)');
    await writeCurrentVerdict(g, { model: 'opus' });
    let x = await gate();
    assert(rules(x) === '' && x.exitCode === 0, 'a current pass validated by opus for a sonnet author: no V rule (R-8)', x.lines.join('; '));
    await writeCurrentVerdict(g, { model: 'sonnet' });
    x = await gate();
    assert(rules(x) === 'V4' && x.lines.join(' ').includes('sonnet'), 'the validator model equals the author\'s: V4 (R-8, AC-6)', x.lines.join('; '));
    await writeCurrentVerdict(g, { model: 'claude-sonnet-4-5' });
    assert(rules(await gate()) === 'V4', 'the same model family under another name: V4');
    await writeCurrentVerdict(g, {});
    x = await gate();
    assert(rules(x) === 'V4' && x.lines.join(' ').includes('unknown'), 'a verdict with no model cannot prove a different one: V4');
    await writeCurrentVerdict(g, { model: 'opus' });
    setMode('claude-opus-4');
    assert(rules(await gate()) === 'V4', 'the author on opus, the validator on opus: V4');
    setMode('sonnet');
    // V5: the records must be a pass
    const set = g.set();
    const bead = (await readBead(g.project(), g.beadRef, '')).bead;
    if (!bead) throw new Error('fixture bead missing');
    const epic = epicOf(set, bead.title, bead.description);
    const output = readFileSync(join(g.dir, 'OUTPUT.md'), 'utf-8');
    fakeReview(g.kgDir, 'output', output, 'fail');
    x = await gate();
    assert(rules(x) === 'V5' && x.lines.join(' ').includes('output contract') && x.lines.join(' ').includes('fail'), 'an output review that said fail does not stand in for the person: V5 (R-8, E-4)', x.lines.join('; '));
    fakeReview(g.kgDir, 'output', output);
    rmSync(reviewsDir(g.kgDir), { recursive: true, force: true });
    x = await gate();
    assert(rules(x) === 'V5,V5' && x.lines.join(' ').includes('Epic') && x.lines.join(' ').includes('output contract'), 'no records at all: V5 names both', x.lines.join('; '));
    fakeReview(g.kgDir, 'epic', epic, 'needs_review');
    fakeReview(g.kgDir, 'output', output);
    assert(rules(await gate()) === 'V5', 'needs_review is not a pass either');
    fakeReview(g.kgDir, 'epic', epic);
    x = await gate();
    assert(rules(x) === '' && x.exitCode === 0, 'both records pass, validation current and by another model: the gate passes (AC-6)', x.lines.join('; '));
  } finally { g.cleanup(); }
}

async function partE(): Promise<void> {
  console.error('\n📋 Part E: Review: agent is visible (T-5.1)');
  const g = await makeGoodPacketCopy({ prefix: 'kg-rev-e-' });
  try {
    const userFile = userFileOf(g);
    const LINE = 'Review: agent';
    const cli = (args: string[]) => { const x = spawnSync(TSX, [CLI, ...args], { cwd: g.root, encoding: 'utf-8', env: g.env }); return { status: x.status, out: x.stdout ?? '' }; };
    const prime = async () => (await primeBlock(g.root, { userFile, env: {} })).lines.join('\n');
    assert(!cli(['pr', 'status']).out.includes(LINE) && !(await prime()).includes(LINE), 'a packet in the person-review mode shows no such line');
    const q = readPacket(g.dir); q.review_mode = 'agent'; q.author_model = 'sonnet'; writePacket(g.dir, q);
    assert(cli(['pr', 'status']).out.includes(LINE), '`kg pr status` shows Review: agent (R-9, AC-6)', cli(['pr', 'status']).out);
    assert((await prime()).includes(LINE), '`kg prime` shows Review: agent (R-9, AC-6)', await prime());
    await writeCurrentVerdict(g, { model: 'opus' });
    const ex = await runExport({ root: g.root, draft: true, sessionId: '', userFile, env: g.env });
    assert(ex.lines.some(l => l.includes(LINE)), '`kg pr export` prints Review: agent (R-9, AC-6)', ex.lines.join('\n'));
    const p = readPacket(g.dir); delete p.review_mode; delete p.author_model; writePacket(g.dir, p);
    const ex2 = await runExport({ root: g.root, draft: true, sessionId: '', userFile, env: g.env });
    assert(!ex2.lines.some(l => l.includes(LINE)), 'an export of a person-review packet has no such line');
  } finally { g.cleanup(); }
}

async function partF(): Promise<void> {
  console.error('\n📋 Part F: lint --complete carries V1 to V5 for an autonomy packet (AC-6)');
  const g = await makeGoodPacketCopy({ prefix: 'kg-rev-f-' });
  try {
    const userFile = userFileOf(g);
    const lint = () => runLint({ root: g.root, complete: true, sessionId: '', userFile, env: {} });
    const gate = () => runGate({ root: g.root, sessionId: '', userFile, env: {} });
    const vs = (x: { violations: { rule: string }[] }) => x.violations.map(v => v.rule).filter(r => /^V\d$/.test(r)).sort().join(',');
    const setMode = (author?: string) => { const q = readPacket(g.dir); if (author === undefined) { delete q.review_mode; delete q.author_model; } else { q.review_mode = 'agent'; q.author_model = author; } writePacket(g.dir, q); };
    let l = await lint();
    assert(vs(l) === '' && l.exitCode === 0, 'a packet that is not in autonomy mode: lint has no V rule, as before', l.lines.join('; '));
    setMode('sonnet');
    l = await lint();
    assert(l.exitCode === 1 && vs(l) === 'V1', 'autonomy packet with no validation: lint --complete fails naming V1', l.lines.join('; '));
    let gt = await gate();
    assert(vs(gt) === 'V1', 'the gate reports V1 once, not twice (one implementation)', gt.lines.join('; '));
    await writeCurrentVerdict(g, { model: 'sonnet' });
    l = await lint();
    assert(vs(l) === 'V4' && vs(await gate()) === 'V4', 'a validator of the author\'s model family: V4 in lint and in the gate');
    await writeCurrentVerdict(g, { model: 'opus' });
    l = await lint(); gt = await gate();
    assert(l.exitCode === 0 && gt.exitCode === 0, 'another family and passing records: lint passes and so does the gate', `${l.lines.join('; ')} | ${gt.lines.join('; ')}`);
    rmSync(reviewsDir(g.kgDir), { recursive: true, force: true });
    l = await lint();
    assert(vs(l) === 'V5,V5' && vs(await gate()) === 'V5,V5', 'no review records: V5 for both texts in lint and in the gate');
    // item 56 (E-12): V5 takes a record of the bead description alone, the file the agent reviewed
    {
      const bead = (await readBead(g.project(), g.beadRef, '')).bead;
      if (!bead) throw new Error('fixture bead missing');
      const output = readFileSync(join(g.dir, 'OUTPUT.md'), 'utf-8');
      setMode('sonnet');
      await writeCurrentVerdict(g, { model: 'opus' });
      rmSync(reviewsDir(g.kgDir), { recursive: true, force: true });
      fakeReview(g.kgDir, 'output', output);
      assert(vs(await lint()) === 'V5', 'item 56: no record of the Epic: V5');
      fakeReview(g.kgDir, 'epic', bead.description);
      l = await lint();
      assert(vs(l) === '' && vs(await gate()) === '', 'E-12: V5 takes a passing record of the description alone, in lint and in the gate', l.lines.join('; '));
      fakeReview(g.kgDir, 'epic', bead.description, 'fail');
      l = await lint();
      assert(vs(l) === 'V5' && l.lines.join('\n').includes('says fail'), 'a failing record of the description is judged by V5 as a failing review', l.lines.join('; '));
      // Epic knowle-n1z37og: the file "# T" the agent reviewed, stored as title T plus the rest, is found by its Epic key (no text hash matches)
      rmSync(reviewsDir(g.kgDir), { recursive: true, force: true });
      fakeReview(g.kgDir, 'output', output);
      fakeFileReview(g.kgDir, `# ${bead.title}\n\n${bead.description}`, 'pass', '2026-12-17T00:00:00.000Z');
      l = await lint();
      assert(vs(l) === '' && vs(await gate()) === '', 'a pass record of the "# T" file counts by its Epic key, in lint (V5) and in the gate', l.lines.join('; '));
      fakeFileReview(g.kgDir, `EPIC: ${bead.title}\n\n${bead.description}\n\nA later line.`, 'fail', '2026-12-18T00:00:00.000Z');
      assert(vs(await lint()) === '', 'a newer fail of another text does not count');
      fakeFileReview(g.kgDir, `EPIC: ${bead.title}\n\n${bead.description}`, 'fail', '2026-12-18T00:00:00.000Z');
      l = await lint();
      assert(vs(l) === 'V5' && l.lines.join('\n').includes('says fail'), 'E-5: an older pass and a newer fail with the same key: V5 refuses', l.lines.join('; '));
    }
    // the validator's own prompt must not show the validation rules it is about to satisfy
    rmSync(join(g.dir, 'verdict.json'), { force: true });
    const file = join(g.repo.tmp, 'prompt.md');
    await runValidate({ root: g.root, printPrompt: file, sessionId: '', userFile, env: {} });
    assert(readFileSync(file, 'utf-8').includes('lint (kg change lint --complete): clean'), 'kg change validate leaves the V rules out of the lint it shows the validator');
  } finally { g.cleanup(); }
}

/** Epic knowle-k48w6ey R-8: a text review whose answer holds an issue that cannot be read is started once more. */
async function partG(): Promise<void> {
  console.error('\n📋 Part G: an issue that cannot be read (R-8)');
  const g = await makeGoodPacketCopy({ prefix: 'kg-rev-g-' });
  const log = join(g.repo.tmp, 'fake.log');
  const answers = join(g.repo.tmp, 'answers.json');
  const asked = join(g.repo.tmp, 'asked.md');
  const P = fakeClaudePath(g);
  const set = g.set();
  const bead = (await readBead(g.project(), g.beadRef, '')).bead;
  if (!bead) throw new Error('fixture bead missing');
  const epic = epicText(set.roles[set.set.bead], bead.title, bead.description);
  const starts = () => (existsSync(log) ? readFileSync(log, 'utf-8').split('\n').filter(l => l.includes('"argv"')).length : 0);
  const review = async (texts: string[]) => {
    writeFileSync(answers, JSON.stringify(texts));
    for (const f of [log, asked]) rmSync(f, { force: true });
    rmSync(reviewsDir(g.kgDir), { recursive: true, force: true });
    return runReview({ kgDir: g.kgDir, settings: g.settings(), set, kind: 'epic', text: epic, epic, source: 'x', env: { PATH: P, FAKE_RUNNER_LOG: log, FAKE_RUNNER_ANSWERS: answers, FAKE_RUNNER_PROMPT_OUT: asked } });
  };
  try {
    const bad = reviewAnswer({ issues: ['HIGH: The goal cannot be proven'] });
    let r = await review([bad, reviewAnswer({ issues: ['* [HIGH] The goal cannot be proven'] })]);
    const q = existsSync(asked) ? readFileSync(asked, 'utf-8') : '';
    assert(starts() === 2 && q.includes('Your previous answer could not be read:') && q.includes('the first is "HIGH: The goal cannot be proven"'), 'R-8: a review answer with a sign is started twice and the second question holds the problem', `${starts()} start(s)`);
    assert(r.exitCode === 1 && r.record?.status === 'fail' && r.record.findings.length === 1, 'R-8: a readable second answer gives its result', r.lines.join('; '));
    r = await review([bad, bad]);
    assert(r.exitCode === 4 && starts() === 2 && r.record?.status === 'error' && r.record.error?.code === 'malformed_output' && currentRecord(g.kgDir, 'epic', epic) === null, 'R-8: a sign twice: malformed_output, exit 4, no pass', `exit ${r.exitCode}, ${starts()} start(s)`);
  } finally { g.cleanup(); }
}

const only = process.argv[2];
(async () => {
  if (!only || only === 'A') await partA();
  if (!only || only === 'B') await partB();
  if (!only || only === 'C') await partC();
  if (!only || only === 'C') await partC56();
  if (!only || only === 'C') await partC10();
  if (!only || only === 'D') await partD();
  if (!only || only === 'E') await partE();
  if (!only || only === 'F') await partF();
  if (!only || only === 'G') await partG();
})().catch(e => { console.error(e); failed++; }).finally(() => {
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
  rmSync(NODE_BIN, { recursive: true, force: true });
  process.exit(failed > 0 ? 1 : 0);
});
