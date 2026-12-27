#!/usr/bin/env npx tsx
/**
 * kg pr validate (spec 10, 7.7; tests 14.6, 14.8). Fixture packets and the fake runner; no model.
 *   Part A (task C2): the prompt: order, slots, a diff above the inline limit; --print-prompt needs no runner.
 *   Part B (task C3): the run: verdicts, retries, timeout, setup errors, provenance, the status line.
 *   Part C (T-2.1): the sealed start lines, pinned flag by flag.
 *   Part E (evidence-flow): the proof lines of the question: log, file, manual, missing and changed.
 *   Part G (knowle-k48w6ey): an issue that cannot be read starts the check once more.
 * Usage: npx tsx scripts/pr-validate-test.ts [A|B|C|D|E|F|G]
 */
import { existsSync, readFileSync, writeFileSync, rmSync, mkdirSync, chmodSync, symlinkSync } from 'fs';
import { join } from 'path';
import { makeGoodPacketCopy, withRefs, type GoodPacket } from './fixtures/pr-fixture.js';
import { runValidate } from '../src/pr/validate.js';
import { resolveRunnerCommand, runStep } from '../src/pr/runner.js';
import { loadSettings } from '../src/pr/settings.js';
import { commitAll, gitc } from './fixtures/pr-git.js';
import { spawnSync } from 'child_process';
import { answer, ALL_ROWS } from './fixtures/validation-answer.js';
import { runGate } from '../src/pr/gate.js';
import { attachFile, loadLedger, recordManual } from '../src/pr/evidence.js';
import { readPacket } from '../src/pr/packet-store.js';
import { writeExe } from './fixtures/exe.js';
import { tempDir } from './fixtures/test-cleanup.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const userFileOf = (g: GoodPacket) => join(g.home, '.knowledge-graph', 'knowledge.json');

async function partA(): Promise<void> {
  console.error('\n📋 Part A: the prompt (task C2)');
  const g = await makeGoodPacketCopy({ prefix: 'kg-val-a-' });
  try {
    const file = join(g.repo.tmp, 'prompt.md');
    const r = await runValidate({ root: g.root, printPrompt: file, sessionId: '', userFile: userFileOf(g), env: {} });
    const p = existsSync(file) ? readFileSync(file, 'utf-8') : '';
    assert(r.exitCode === 0 && p.length > 0, '--print-prompt writes the prompt and needs no runner (env has no PATH)', r.lines.join('; '));
    const order = ['Facts about this change', 'You are an independent Software Validation Agent', '----- EPIC.md -----', '----- OUTPUT.md -----', '----- diff -----', 'diff --git', '----- captured runs -----', '----- TODO.md -----', '----- EVIDENCE.md -----'].map(s => p.indexOf(s));
    assert(order.every((x, i) => x >= 0 && (i === 0 || x > order[i - 1])), 'facts, the step prompt, the Epic, the contract, the diff, the runs, the notes, in that order (14.6, knowle-nj1tn3i)', order.join(','));
    assert(p.includes('on branch feat/bulk-export at repos ') && !p.includes('{{'), 'the slots are filled');
    assert(p.includes('- mode: full') && p.includes('Bead: upcozm-fix0001') && p.includes('- diff hash: sha256:'), 'the facts and the Epic footer');
  } finally { g.cleanup(); }
  const h = await makeGoodPacketCopy({ prefix: 'kg-val-h-' });
  try {
    const file = join(h.repo.tmp, 'prompt.md');
    await runValidate({ root: h.root, printPrompt: file, sessionId: '', userFile: userFileOf(h), env: {}, inlineDiffBytes: 10 });
    const p = readFileSync(file, 'utf-8');
    assert(p.includes('above 10, so it is in .knowledge-graph/packet/change.diff of your working folder') && !p.includes('diff --git') && !/git (diff|show|log)/.test(p), 'a diff above the inline limit: the list and the path of the diff file in the copy, no git command (R-20)');
  } finally { h.cleanup(); }
}

const REPO = new URL('..', import.meta.url).pathname;
const FAKE = join(REPO, 'scripts', 'fixtures', 'fake-runner.mjs');
// A PATH holding only node (a symlink in a temp folder): the node folder itself may hold a real ccs, which a test must never start.
const NODE_BIN = tempDir('kg-val-node-');
symlinkSync(process.execPath, join(NODE_BIN, 'node'));
const NODE_PATH = `${NODE_BIN}:/usr/bin:/bin`;

async function partB(): Promise<void> {
  console.error('\n📋 Part B: the run (task C3)');
  const g = await makeGoodPacketCopy({ prefix: 'kg-val-b-', shared: { code_validator: { timeout_seconds: 120 } } });
  const log = join(g.repo.tmp, 'fake.log');
  const answers = join(g.repo.tmp, 'answers.json');
  // validation starts `claude` from PATH only (R-17): a fake `claude` in its own folder stands in for the model
  const bin = join(g.repo.tmp, 'bin');
  writeExe(join(bin, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`);
  const PATH_WITH_CLAUDE = `${bin}:${NODE_PATH}`;
  const starts = () => (existsSync(log) ? readFileSync(log, 'utf-8').split('\n').filter(l => l.includes('"argv"')).length : 0);
  const verdict = () => JSON.parse(readFileSync(join(g.dir, 'verdict.json'), 'utf-8'));
  const vmd = join(g.dir, 'VALIDATION.md');
  const run = async (texts: string[], extra: Record<string, string> = {}, opts: { runner?: string; base?: string } = {}) => {
    writeFileSync(answers, JSON.stringify(texts));
    rmSync(log, { force: true });
    return runValidate({ root: g.root, sessionId: '', userFile: userFileOf(g), env: { PATH: PATH_WITH_CLAUDE, FAKE_RUNNER_LOG: log, FAKE_RUNNER_ANSWERS: answers, ...extra }, ...opts });
  };
  try {
    let r = await run([answer()]);
    let vd = verdict();
    assert(r.exitCode === 0 && vd.status === 'pass' && vd.model_status === 'pass' && readFileSync(vmd, 'utf-8') === `${answer().trimEnd()}\n`, 'canned pass: exit 0, VALIDATION.md equals the answer', r.lines.join('; '));
    assert(vd.runner === 'claude' && vd.launcher === 'claude' && vd.producer === 'runner' && vd.model === 'opus' && vd.requirements.length === 5 && /^sha256:/.test(vd.diff_hash), 'verdict fields (7.7)');
    assert(Array.isArray(vd.overrides), 'the verdict lists the settings overrides (14.8)');
    assert(Object.keys(vd).join(',') === 'schema,status,model_status,mode,diff_hash,packet_hash,producer,runner,launcher,model,overrides,kg_version,prompt_sha256,started_at,finished_at,requirements,issues,missing_evidence,error', 'verdict.json has the same field names in the same order as before (R-14)', Object.keys(vd).join(','));
    const prov = JSON.parse(readFileSync(join(g.dir, 'packet.json'), 'utf-8')).provenance.VALIDATION;
    assert(prov?.producer === 'runner' && prov.launcher === 'claude' && prov.model_source === 'runner', 'the runner-written file has its provenance');
    writeFileSync(join(g.kgDir, 'settings.local.json'), JSON.stringify({ pr: { code_validator: { required: true } } }));
    const gate = await runGate({ root: g.root, sessionId: '', userFile: userFileOf(g), env: {} });
    assert(!gate.violations.some(x => /^V[123]$/.test(x.rule)), 'with code_validator.required the gate accepts this verdict (V1-V3)', gate.lines.join('; '));
    rmSync(join(g.kgDir, 'settings.local.json'));
    const st = g.kg(['pr', 'status']);
    assert(st.out.includes('validation: pass (model said pass)') && !st.out.includes('stale'), 'kg pr status shows the verdict line', st.out);

    r = await run([answer({ rows: [...ALL_ROWS.slice(0, 4), ['[R-5] requirement R-5', 'FAIL', 'no test']] })]);
    assert(r.exitCode === 1 && verdict().status === 'fail' && verdict().model_status === 'pass', 'pass with a failed row: fail (tightening)');
    r = await run([answer({ issues: ['* [BLOCKER] Data loss'] })]);
    assert(r.exitCode === 1 && verdict().issues[0].severity === 'blocker', 'a blocking issue: fail');
    r = await run([answer({ rows: [...ALL_ROWS.slice(0, 4), ['[R-5] requirement R-5', 'NOT_PROVEN', 'no run']] })]);
    assert(r.exitCode === 3 && verdict().status === 'needs_review', 'a not_proven row: needs_review, exit 3');
    r = await run(['garbage', 'garbage again']);
    assert(r.exitCode === 4 && starts() === 2 && verdict().status === 'error' && verdict().error.code === 'malformed_output' && !existsSync(vmd), 'malformed twice: exit 4, the runner started exactly twice, no VALIDATION.md');
    r = await run(['garbage', answer()]);
    assert(r.exitCode === 0 && starts() === 2, 'malformed once, then good: pass on the second start');
    r = await run(['API Error: 429 usage limit reached\n'], { FAKE_RUNNER_EXIT: '3', FAKE_RUNNER_STDERR: '[claude-code:unrecognized_model] {"model":"claude-nonexistent-model-x"}' });
    assert(r.exitCode === 4 && verdict().error.code === 'runner_failed' && verdict().error.message === 'exit 3: API Error: 429 usage limit reached\n[claude-code:unrecognized_model] {"model":"claude-nonexistent-model-x"}', 'runner_failed shows the answer-channel API error first, then the error-channel warning (AC-1)', verdict().error.message);
    r = await run([''], { FAKE_RUNNER_EXIT: '3', FAKE_RUNNER_STDERR: Array.from({ length: 12 }, (_, i) => `trace ${i + 1}`).join('\n') });
    assert(verdict().error.message === 'exit 3: trace 8\ntrace 9\ntrace 10\ntrace 11\ntrace 12', 'a long error output keeps only its last five lines (AC-2)', verdict().error.message);
    // Only this case has a short budget (its fake runner sleeps 30 s, so it times out whatever the load); every other case runs with a
    // 120 s budget it never approaches (dogfood item 45: a 2 s budget for all of them turned a slow first exec into runner_timeout).
    writeFileSync(join(g.kgDir, 'settings.local.json'), JSON.stringify({ pr: { code_validator: { timeout_seconds: 2 } } }));
    const t0 = Date.now();
    r = await run([answer()], { FAKE_RUNNER_SLEEP_MS: '30000' });
    // Killed, not waited for: the fake runner logs {done} only after its 30 s sleep and its answer, so no {done} line means the timeout killed it.
    // (A wall-clock bound on the whole run measured the machine: node start-up of the validator alone took 14 s under load, dogfood item 38 family.)
    const answered = existsSync(log) && readFileSync(log, 'utf-8').includes('"done"');
    assert(r.exitCode === 4 && verdict().error.code === 'runner_timeout' && !answered, 'timeout: killed, error runner_timeout', `${Date.now() - t0}ms, answered=${answered}`);
    rmSync(join(g.kgDir, 'settings.local.json'), { force: true });

    rmSync(join(g.dir, 'verdict.json'), { force: true });
    r = await run([answer()], {}, { runner: 'nope' });
    assert(r.exitCode === 2 && starts() === 0 && !existsSync(join(g.dir, 'verdict.json')), 'unknown runner: exit 2 before any start, no verdict');
    r = await run([answer()], { PATH: NODE_PATH });
    assert(r.exitCode === 2 && r.lines[0].startsWith('launcher "claude" for claude is not on PATH') && !existsSync(join(g.dir, 'verdict.json')), 'claude not on PATH: exit 2, no verdict (14.8)', r.lines.join('; '));
    r = await run([answer()]);
    assert(r.exitCode === 0 && verdict().launcher === 'claude', 'the verdict records the program name (14.8)');
    r = await run([answer()], {}, { base: 'no-such-ref' });
    assert(r.exitCode === 2 && r.lines[0].includes('cannot compute the diff hash'), 'no diff hash: exit 2 (index deviation 13)');
    const c = g.kg(['pr', 'validate', '--packet-dir', 'x']);
    assert(c.status === 2 && /unknown flag --packet-dir/.test(c.errOut), '--packet-dir is an unknown flag (knowle-xnzgw4r)', c.errOut);
  } finally { g.cleanup(); }
}

/** T-2.1: the sealed start lines are pinned flag by flag, and an empty argument survives the runner's argument handling and the spawn. */
async function partC(): Promise<void> {
  console.error('\n📋 Part C: the start lines (T-2.1)');
  const tmp = tempDir('kg-val-c-');
  const bin = join(tmp, 'bin');
  mkdirSync(bin);
  writeExe(join(bin, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`);
  const log = join(tmp, 'fake.log');
  const env = { PATH: `${bin}:${NODE_PATH}`, FAKE_RUNNER_LOG: log, FAKE_RUNNER_ANSWERS: join(tmp, 'a.json') };
  writeFileSync(join(tmp, 'a.json'), JSON.stringify(['ok']));
  try {
    const settings = loadSettings({ projectRoot: tmp, userFile: join(tmp, 'none.json'), env: {} });
    const argvOf = (variant?: 'review') => resolveRunnerCommand('claude', settings, { env, cwd: tmp, variant }).argv;
    const SEALED = ['claude', '-p', '--model', 'opus', '--output-format', 'text', '--permission-mode', 'dontAsk', '--tools', 'Read,Grep,Glob',
      '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--setting-sources', '', '--disable-slash-commands', '--no-session-persistence', '--max-budget-usd', '5'];
    assert(JSON.stringify(argvOf()) === JSON.stringify(SEALED), 'the claude validation line is exactly the sealed list (R-5)', JSON.stringify(argvOf()));
    const v = argvOf();
    assert(!v.some(a => /^(Bash|Agent|Edit)\b/.test(a) || /allowedTools|disallowedTools/.test(a)) && !v.join(' ').includes('Bash'), 'it holds no Bash, Agent or Edit tool (R-5)');
    const REVIEW = ['claude', '-p', '--model', 'opus', '--output-format', 'text', '--permission-mode', 'plan', '--tools', 'Read', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}',
      '--setting-sources', '', '--disable-slash-commands', '--no-session-persistence', '--max-turns', '12', '--max-budget-usd', '5'];
    assert(JSON.stringify(argvOf('review')) === JSON.stringify(REVIEW), 'the review line differs from before only by --setting-sources "" in place of project,local (R-21)', JSON.stringify(argvOf('review')));
    const codex = resolveRunnerCommand('codex', settings, { env: { PATH: `${bin}:${NODE_PATH}` }, cwd: tmp, checkPath: false, placeholders: { workdir: '/w', prompt_file: '/p', result_file: '/r' } }).argv;
    assert(codex.join(' ') === 'codex exec --sandbox read-only --ephemeral --color never -C /w -o /r -', 'the codex line is unchanged', codex.join(' '));
    // the empty element reaches the spawned program, for both runs
    for (const variant of [undefined, 'review'] as const) {
      rmSync(log, { force: true });
      const envOut = join(tmp, 'env.json');
      const r = await runStep(variant ? 'epic_reviewer' : 'code_validator', { settings, prompt: 'q', workdir: tmp, timeoutMs: 60000, env: { ...env, FAKE_RUNNER_ENV_OUT: envOut, CLAUDE_CODE_SESSION_ID: 'x', CLAUDE_CODE_DISABLE_AUTO_MEMORY: '0' }, variant });
      const argv: string[] = JSON.parse(readFileSync(log, 'utf-8').split('\n').find(l => l.includes('"argv"')) ?? '{}').argv ?? [];
      const at = argv.indexOf('--setting-sources');
      const childEnv = JSON.parse(readFileSync(envOut, 'utf-8'));
      assert(childEnv.CLAUDE_CODE_DISABLE_AUTO_MEMORY === '1' && !('CLAUDE_CODE_SESSION_ID' in childEnv), `the child env turns auto-memory off and still drops the other CLAUDE_CODE_* variables (${variant ?? 'validate'}) (PB-1)`);
      assert(r.kind === 'ok' && at >= 0 && argv[at + 1] === '' && argv[at + 2] === '--disable-slash-commands', `an empty element follows --setting-sources in the spawned argv (${variant ?? 'validate'}) (R-21)`, JSON.stringify(argv));
    }
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

// ---- the question (T-3.3, T-3.4): golden compare ------------------------------------------------------------------
const GOLDEN = join(REPO, 'scripts', 'fixtures', 'golden');
/** Volatile parts of a question (commit and diff hashes, run ids, the temporary repository path) replaced by fixed words. */
function normalizeQuestion(text: string, g: GoodPacket): string {
  return text.split(g.repo.tmp).join('<tmp>')
    .replace(/\b[0-9a-f]{40}\b/g, '<sha>').replace(/sha256:[0-9a-f]{64}/g, 'sha256:<hash>').replace(/\br-[0-9a-f]{8}\b/g, '<run>')
    .replace(/\(sha256 [0-9a-f]{12};/g, '(sha256 <short>;').replace(/\b(commit|head|at) [0-9a-f]{7}\b/g, '$1 <short-sha>').replace(/at \d{4}-\d\d-\d\dT[\d:.]+Z/g, 'at <time>').replace(/^index [0-9a-f]+\.\.[0-9a-f]+/gm, 'index <a>..<b>');
}
/** The fixed changes of the `all` fixture: a deleted file, a `.claude` hook, a CLAUDE.md, a knowledge graph file (R-23, R-24). */
function changeEverything(g: GoodPacket): void {
  rmSync(join(g.root, 'test', 'export_test.dart'));
  mkdirSync(join(g.root, '.claude'), { recursive: true });
  writeFileSync(join(g.root, '.claude', 'settings.json'), '{"hooks":{"SessionStart":[]}}\n');
  writeFileSync(join(g.root, 'CLAUDE.md'), 'Project rules.\n');
  mkdirSync(join(g.root, '.knowledge-graph', 'notes'), { recursive: true });
  writeFileSync(join(g.root, '.knowledge-graph', 'notes', 'note.md'), 'A template note.\n');
  commitAll(g.root, withRefs('change everything', g.beadRef));
}
const CASES: Array<{ name: string; max: number; all: boolean }> = [
  { name: 'short', max: 400000, all: false }, { name: 'cut', max: 10, all: false },
  { name: 'all-short', max: 400000, all: true }, { name: 'all-cut', max: 10, all: true },
];
async function questionOf(c: { max: number; all: boolean }): Promise<{ text: string; g: GoodPacket }> {
  const g = await makeGoodPacketCopy({ prefix: 'kg-val-q-' });
  if (c.all) changeEverything(g);
  const file = join(g.repo.tmp, 'question.md');
  const r = await runValidate({ root: g.root, printPrompt: file, sessionId: '', userFile: userFileOf(g), env: {}, ...(c.max === 10 ? { inlineDiffBytes: 10 } : {}) });
  if (r.exitCode !== 0) throw new Error(`--print-prompt failed: ${r.lines.join('; ')}`);
  return { text: normalizeQuestion(readFileSync(file, 'utf-8'), g), g };
}

const KG_LINE = 'The differences of files inside a .knowledge-graph folder are left out of this question.';
function firstDifference(a: string, b: string): string {
  const x = a.split('\n'); const y = b.split('\n');
  const i = x.findIndex((l, k) => l !== y[k]);
  return i < 0 ? 'same lines' : `line ${i + 1}: got "${x[i]}" want "${y[i]}"`;
}

async function partD(): Promise<void> {
  console.error('\n📋 Part D: the question, golden compare (T-3.3, T-3.4)');
  mkdirSync(GOLDEN, { recursive: true });
  for (const c of CASES) {
    const { text, g } = await questionOf(c);
    try {
      const path = join(GOLDEN, `question-${c.name}.txt`);
      if (process.env.KG_WRITE_GOLDEN === '1') writeFileSync(path, text);
      let expected = readFileSync(path, 'utf-8');
      if (c.all && c.max === 10) {
        // the size git itself gives the diff the question would hold: the whole change minus the knowledge graph data and the .knowledge-graph files
        const git = (...a: string[]) => spawnSync('git', ['-C', g.root, ...a], { encoding: 'utf-8' }).stdout;
        const base = git('merge-base', 'origin/main', 'HEAD').trim();
        const bytes = Buffer.byteLength(git('-c', 'core.quotepath=off', 'diff', '--no-color', '--no-ext-diff', '--no-renames', '--unified=3', base, 'HEAD', '--', '.', ':(exclude).knowledge-graph/sync', ':(exclude).knowledge-graph/state', ':(exclude).knowledge-graph/attachments', ':(exclude).knowledge-graph/reports', ':(exclude).knowledge-graph/packets', ':(exclude,glob)**/.knowledge-graph/**'));
        expected = expected.replace(/The diff is \d+ bytes/, `The diff is ${bytes} bytes`);
      }
      assert(text === expected, `${c.name}: the question is today's saved copy${c.max === 10 ? ' with the cut-diff hint (R-20)' : ''}${c.all ? ', the .knowledge-graph differences left out with one line (R-24)' : ', byte for byte (R-14)'}${c.all && c.max === 10 ? ' and the not-viewable list (R-23)' : ''}`, firstDifference(text, expected));
      if (c.max === 10) assert(!/git (diff|show|log)/.test(text), `${c.name}: the cut question holds no git diff, git show or git log (E-25)`);
      const section = text.split('----- diff -----\n')[1] ?? '';
      if (c.all && c.max !== 10) assert(section.includes('diff --git a/.claude/settings.json') && section.includes('diff --git a/CLAUDE.md') && section.includes('deleted file mode') && !section.includes('.knowledge-graph/notes/note.md'), `${c.name}: the uncut question holds the .claude, CLAUDE.md and deleted-file differences in full and no .knowledge-graph difference (R-23, R-24)`);
      if (c.all && c.max === 10) assert(/- test\/export_test\.dart \(deleted by this change\)/.test(section) && /- \.claude\/settings\.json \(left out of your working folder\)/.test(section) && /- CLAUDE\.md \(left out of your working folder\)/.test(section) && !/- \.knowledge-graph/.test(section), `${c.name}: the cut question names the deleted file as deleted and the .claude and CLAUDE.md files as not viewable, and no .knowledge-graph file one by one (AC-15, AC-20)`);
      if (!c.all) assert(!text.includes(KG_LINE) && !text.includes('Not viewable'), `${c.name}: no .knowledge-graph line and no not-viewable list where nothing calls for them`);
    } finally { g.cleanup(); }
  }
}

async function partE(): Promise<void> {
  console.error('\n📋 Part E: the proof lines of the question (R-2)');
  const g = await makeGoodPacketCopy({ prefix: 'kg-val-e-' });
  try {
    const shot = join(g.repo.tmp, 'screen.png');
    writeFileSync(shot, Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]));
    const att = attachFile({ root: g.root, packetDir: g.dir, packet: readPacket(g.dir), remote: 'origin', rows: ['EV-2'], source: shot, steps: 'Open the export page', by: 'Kiet' });
    const man = recordManual({ root: g.root, packetDir: g.dir, packet: readPacket(g.dir), remote: 'origin', rows: ['EV-2'], steps: 'Open the page as a viewer', observed: 'The button is hidden', held: true, by: 'Kiet' });
    const out = join(g.repo.tmp, 'question.md');
    const question = async (): Promise<string[]> => {
      const r = await runValidate({ root: g.root, printPrompt: out, sessionId: '', userFile: userFileOf(g), env: {} });
      if (r.exitCode !== 0) throw new Error(r.lines.join('; '));
      return readFileSync(out, 'utf-8').split('\n');
    };
    const live = loadLedger(g.dir).records;
    const run = live.find(r => r.kind === 'run')!;
    const lineOf = (lines: string[], id: string): string => lines.find(l => l.startsWith(`  - ${id} `)) ?? '';
    let lines = await question();
    assert(lineOf(lines, run.id).endsWith(`, log: .knowledge-graph/packet/runs/${run.id}.log`), 'R-2: a run line ends with log: <path in the copy>', lineOf(lines, run.id));
    assert(lineOf(lines, att.id).endsWith(`, file: .knowledge-graph/packet/${att.file_name}`), 'R-2: an attached file line ends with file: <path in the copy>', lineOf(lines, att.id));
    assert(lineOf(lines, man.id).includes('manual check') && lineOf(lines, man.id).includes('Open the page as a viewer') && lineOf(lines, man.id).includes('The button is hidden') && !/log:|file:|not copied/.test(lineOf(lines, man.id)), 'R-2: a manual check line gives its steps and what the person saw, and no path', lineOf(lines, man.id));
    assert(lines.some(l => l.startsWith('- proof files: ') && l.includes('.knowledge-graph/packet/') && l.includes('not part of the commit')), 'R-2: the facts name the folder that holds the proof files');
    // a proof path in the packet files (EVIDENCE.md says evidence/<name>, runs/<id>.log) is the same path under .knowledge-graph/packet/ in the copy; a file is "missing" only after a failed Read
    assert(lines.includes('- proof paths: a path evidence/<name> or runs/<id>.log in the packet files is .knowledge-graph/packet/<same path> in your working folder; a path that already starts with .knowledge-graph/packet/ is complete as it is'), 'the facts map a packet-file proof path to its place in the copy');
    assert(lines.includes('4. Before listing a proof file under missing evidence, Read it at .knowledge-graph/packet/<path>; list it only if that Read fails, quoting the error.'), 'the answer form tells the validator to Read a proof file before calling it missing');
    // Epic knowle-jpcdd00 R-6: a proof of the old code names the commit it was made on instead of "for the current diff: no"
    const oldShot = join(g.repo.tmp, 'red.log'); writeFileSync(oldShot, 'FAIL on the old code\n');
    const oldAtt = attachFile({ root: g.root, packetDir: g.dir, packet: readPacket(g.dir), remote: 'origin', rows: ['EV-2'], source: oldShot, steps: 'Open the red log', by: 'Kiet', oldCode: true });
    lines = await question();
    assert(lineOf(lines, oldAtt.id).includes(`for the current diff: old code at ${oldAtt.head_sha.slice(0, 7)}, counts at later commits`), 'R-6: the record line of an old-code proof says old code at <head7>, counts at later commits', lineOf(lines, oldAtt.id));
    // R-4: a deleted log; R-3: an attached file edited by hand after it was recorded
    rmSync(join(g.dir, 'runs', `${run.id}.log`));
    writeFileSync(join(g.dir, att.file_name!), 'edited by hand');
    lines = await question();
    assert(lineOf(lines, run.id).endsWith(', not copied: missing'), 'R-4: a run whose log is gone ends with not copied: missing', lineOf(lines, run.id));
    assert(lineOf(lines, att.id).endsWith(', not copied: changed after it was recorded'), 'R-3: an attached file edited after it was recorded ends with not copied: changed after it was recorded', lineOf(lines, att.id));
  } finally { g.cleanup(); }
}

/** knowle-qmv1pu3 R-6, R-9: the module verdicts in the question (gate 3). */
async function partF(): Promise<void> {
  console.error('\n📋 Part F: the module verdicts in the question (gate 3)');
  const g = await makeGoodPacketCopy({ prefix: 'kg-val-f-' });
  try {
    const setSwitch = (on: boolean): void => {
      const f = join(g.kgDir, 'settings.json'); const s = JSON.parse(readFileSync(f, 'utf-8'));
      if (on) s.modules = { impact: 'on' }; else delete s.modules;
      writeFileSync(f, JSON.stringify(s, null, 2));
    };
    const prompt = async (): Promise<string> => {
      const file = join(g.repo.tmp, 'prompt-f.md');
      await runValidate({ root: g.root, printPrompt: file, sessionId: '', userFile: userFileOf(g), env: {} });
      return readFileSync(file, 'utf-8');
    };
    setSwitch(true);
    writeFileSync(join(g.dir, 'modules.md'), '# Module impact\n\n| Module | Verdict | Reason |\n| --- | --- | --- |\n| M01 Export | unchanged | the export rules still hold |\n');
    let p = await prompt();
    assert(p.includes('- module verdicts (modules.md, the implementer\'s claims; judge each):') && p.includes('| M01 Export | unchanged | the export rules still hold |; card: M01 Export'), 'R-6: the question holds the row and the card of the touched module', p.slice(0, 1500));
    assert(p.includes('Contract: docs/architect/M01-export/contract.yaml') && p.includes('Decisions: docs/architect/M01-export/decisions/'), 'R-6: the card names the contract and the decisions folder');
    assert(/\n5\. For each module verdict, read the module's card/.test(p) && p.includes('[HIGH]') && p.includes('[MEDIUM]') && /unchanged verdict that the change makes untrue/.test(p), 'R-6: answer-form line 5 names HIGH for a wrong unchanged and MEDIUM for a wrong changed');
    assert(p.indexOf('- module verdicts') > p.indexOf("----- author's notes") && p.indexOf('- module verdicts') < p.indexOf('----- TODO.md -----'), 'the verdicts stand in the author notes, before the task file (knowle-nj1tn3i)');
    rmSync(join(g.dir, 'modules.md'));
    p = await prompt();
    assert(p.includes('M01 Export: verdict: none; card: M01 Export'), 'a touched module with no row shows verdict: none', p.slice(0, 1500));
    // R-9: the card comes from the work folder's map
    writeFileSync(join(g.root, 'docs', 'architect', 'M01-export', 'module.yaml'), 'id: M01\nname: "Export"\npurpose: "WORKTREE PURPOSE"\nowns:\n  - "lib/**"\n');
    commitAll(g.root, 'purpose');
    p = await prompt();
    assert(p.includes('WORKTREE PURPOSE'), 'R-9: the card is read from the work folder');
    setSwitch(false);
    p = await prompt();
    assert(!p.includes('module verdicts') && !/\n5\. For each module verdict/.test(p), 'R-6: the switch off gives neither the verdicts nor line 5');
  } finally { g.cleanup(); }
}

/** Epic knowle-k48w6ey R-8: an answer whose issues cannot be read starts the code check once more. */
async function partG(): Promise<void> {
  console.error('\n📋 Part G: an issue that cannot be read (R-8)');
  const g = await makeGoodPacketCopy({ prefix: 'kg-val-g-', shared: { code_validator: { timeout_seconds: 120 } } });
  const log = join(g.repo.tmp, 'fake.log');
  const answers = join(g.repo.tmp, 'answers.json');
  const asked = join(g.repo.tmp, 'asked.md');
  const bin = join(g.repo.tmp, 'bin');
  writeExe(join(bin, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`);
  const starts = () => (existsSync(log) ? readFileSync(log, 'utf-8').split('\n').filter(l => l.includes('"argv"')).length : 0);
  const verdict = () => JSON.parse(readFileSync(join(g.dir, 'verdict.json'), 'utf-8'));
  const run = async (texts: string[]) => {
    writeFileSync(answers, JSON.stringify(texts));
    rmSync(log, { force: true });
    rmSync(asked, { force: true });
    return runValidate({ root: g.root, sessionId: '', userFile: userFileOf(g), env: { PATH: `${bin}:${NODE_PATH}`, FAKE_RUNNER_LOG: log, FAKE_RUNNER_ANSWERS: answers, FAKE_RUNNER_PROMPT_OUT: asked } });
  };
  try {
    await run([answer({ issues: ['* [HIGH] Boundary not tested', '* Evidence: no test at 500', '* Evidence: no test at 501'] })]);
    assert(verdict().issues[0]?.evidence === 'no test at 500\nno test at 501', 'R-3: a code check: verdict.json keeps both evidence lines of an issue (knowle-5grc3ck)', JSON.stringify(verdict().issues));
    const cases: Array<[string, string, string]> = [
      ['"HIGH: Boundary not tested"', answer({ issues: ['HIGH: Boundary not tested'] }), 'the first is "HIGH: Boundary not tested"'],
      ['an empty issues section', answer().replace('### Issues Found\nNone.', '### Issues Found'), '"### Issues Found" holds neither an issue nor "None."'],
    ];
    for (const [name, bad, problem] of cases) {
      let r = await run([bad, answer({ issues: ['* [HIGH] Boundary not tested'] })]);
      const q = existsSync(asked) ? readFileSync(asked, 'utf-8') : '';
      assert(starts() === 2 && q.includes('Your previous answer could not be read:') && q.includes(problem), `R-8: status PASS with ${name}: the check starts again and the question holds the problem`, `${starts()} start(s)`);
      assert(r.exitCode === 1 && verdict().status === 'fail' && verdict().issues.length === 1, `R-8: after ${name} a readable second answer gives its result`, r.lines.join('; '));
      r = await run([bad, bad]);
      assert(r.exitCode === 4 && starts() === 2 && verdict().status === 'error' && verdict().error.code === 'malformed_output' && !existsSync(join(g.dir, 'VALIDATION.md')), `R-8: ${name} twice: malformed_output, exit 4, no pass`, `exit ${r.exitCode}, ${starts()} start(s), ${verdict().status}`);
    }
  } finally { g.cleanup(); }
}

const only = process.argv[2];
(async () => {
  if (!only || only === 'A') await partA();
  if (!only || only === 'B') await partB();
  if (!only || only === 'C') await partC();
  if (!only || only === 'D') await partD();
  if (!only || only === 'E') await partE();
  if (!only || only === 'F') await partF();
  if (!only || only === 'G') await partG();
})().catch(e => { console.error(e); failed++; }).finally(() => {
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
});
