#!/usr/bin/env npx tsx
/**
 * [knowle-nj1tn3i] The replay of the past cases: the guards, the count of starts, the table, the records, `--judge`
 * (on small made-up cases in a scratch repository) and the saved cases themselves (their files, their size, the
 * question each code check case builds). Fake `claude`; no model.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'fs';
import { join } from 'path';
import './fixtures/no-model.js';
import { judgeRun, loadCases, parseArgs, prepareCodeCase, replay, table, CASES_DIR, PACKAGE_DIR, type CaseSpec, type ReplayOptions, type RunResult } from './checker-replay.js';
import { fixFill, FIX_PHASES, FIX_TITLE, shippedEpicBody } from './fixtures/pr-fixture.js';
import { answer } from './fixtures/validation-answer.js';
import { reviewAnswer } from './fixtures/review-answer.js';
import { writeExe } from './fixtures/exe.js';
import { commitAll, gitc, makeRepo } from './fixtures/pr-git.js';
import { tempDir } from './fixtures/test-cleanup.js';
import { renderDocument } from '../src/pr/render.js';
import { runValidate } from '../src/pr/validate.js';
import { looksLikeSecret } from '../src/pr/evidence.js';
import { loadTemplateSet, shippedTemplatesDir, type TemplateSet } from '../src/pr/templates.js';

let passed = 0; let failed = 0;
function assert(ok: boolean, name: string, detail?: string): void {
  if (ok) { console.error(`  ✅ ${name}`); passed++; } else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const FAKE = join(PACKAGE_DIR, 'scripts', 'fixtures', 'fake-runner.mjs');
const set = loadTemplateSet(shippedTemplatesDir(), 'shipped').set as TemplateSet;
const REASON = 'the answer is known because a later commit repaired the delete command';
/** A pass whose rows name a place of the scratch change. */
const placed = answer({ rows: ['R-1', 'R-2', 'R-3', 'R-4', 'R-5'].map(id => [`[${id}] requirement ${id}`, 'PASS', 'knowledge-graph/lib/a.ts:1']) });

/** A scratch repository with a KG project in knowledge-graph/ and one change on a branch. */
function scratch(): { repo: string; base: string; head: string } {
  const r = makeRepo('kg-replay-t-');
  process.on('exit', r.cleanup); // makeRepo records its folder nowhere else
  const repo = join(r.root, 'knowledge-graph');
  mkdirSync(join(repo, '.knowledge-graph'), { recursive: true });
  mkdirSync(join(repo, 'lib'), { recursive: true });
  writeFileSync(join(repo, '.knowledge-graph', 'config.json'), JSON.stringify({ project_id: 'replay-t', project_name: 'replay-t' }));
  writeFileSync(join(repo, 'lib', 'a.ts'), 'export const a = 1;\n');
  commitAll(r.root, 'base');
  const base = gitc(r.root, 'rev-parse', 'HEAD').trim();
  gitc(r.root, 'checkout', '-q', '-b', 'fix/thing');
  writeFileSync(join(repo, 'lib', 'a.ts'), 'export const a = 2;\n');
  commitAll(r.root, 'change');
  const head = gitc(r.root, 'rev-parse', 'HEAD').trim();
  gitc(r.root, 'checkout', '-q', 'main');
  return { repo, base, head };
}

/** One made-up case folder of the given checker. */
function makeCase(casesDir: string, name: string, spec: Partial<CaseSpec> & Pick<CaseSpec, 'checker' | 'kind'>): void {
  const dir = join(casesDir, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'case.json'), JSON.stringify({ packet: 'thing', bead: 'knowle-fix0001', why: REASON, changes: [], ...spec }, null, 2));
  writeFileSync(join(dir, 'EPIC.md'), `${FIX_TITLE}\n\n${shippedEpicBody()}\n`);
  writeFileSync(join(dir, 'OUTPUT.md'), renderDocument(set.roles.OUTPUT, FIX_TITLE, fixFill));
  writeFileSync(join(dir, 'TODO.md'), renderDocument(set.roles.TODO, FIX_TITLE, fixFill, { phases: FIX_PHASES.length }));
}

/** A fake `claude` on PATH that records each start and every file of its folder that holds `needle`. */
function fake(needle: string): { env: NodeJS.ProcessEnv; starts(): number; maxOpen(): number; seen(): string; reset(): void } {
  const dir = tempDir('kg-replay-bin-');
  const log = join(dir, 'fake.log');
  const found = join(dir, 'found.txt');
  const answers = join(dir, 'answers.json');
  // writeExe runs the file once with --version in this process's folder: that run searches nothing, or its grep of the whole
  // package outlives the warm-up's time limit and writes into the emptied file (knowle-nj1tn3i PB-1)
  writeExe(join(dir, 'claude'), `#!/bin/sh\n[ "$1" = --version ] && exit 0\nfind . -name case.json >> "${found}"\ngrep -rlF -- "${needle}" . >> "${found}"\nexec "${process.execPath}" "${FAKE}" "$@"\n`);
  const env: NodeJS.ProcessEnv = { ...process.env, PATH: `${dir}:${process.env.PATH}`, FAKE_RUNNER_LOG: log, FAKE_RUNNER_ANSWERS: answers, FAKE_RUNNER_PROMPT_OUT: join(dir, 'prompt.md') };
  delete env.CI;
  writeFileSync(answers, JSON.stringify([placed]));
  writeFileSync(found, '');
  const lines = (): string[] => (existsSync(log) ? readFileSync(log, 'utf-8').split('\n').filter(Boolean) : []);
  return {
    env,
    starts: () => lines().filter(l => l.includes('"argv"')).length,
    maxOpen: () => { let open = 0; let max = 0; for (const l of lines()) { open += l.includes('"argv"') ? 1 : -1; max = Math.max(max, open); } return max; },
    seen: () => `${readFileSync(found, 'utf-8')}${readFileSync(join(dir, 'prompt.md'), 'utf-8').includes(needle) ? 'prompt' : ''}`,
    reset: () => { writeFileSync(log, ''); },
  };
}

const run = async (o: ReplayOptions): Promise<{ code: number; out: string }> => {
  const out: string[] = [];
  const code = await replay({ ...o, print: l => out.push(l) });
  return { code, out: out.join('\n') };
};
const records = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir).sort() : []);

async function replayRuns(): Promise<void> {
  console.error('\n📋 guards, counts, table, records (R-9, R-10, R-12, R-13, E-10, E-13)');
  const s = scratch();
  const casesDir = tempDir('kg-replay-cases-');
  const outDir = join(tempDir('kg-replay-out-'), 'records');
  makeCase(casesDir, 'made-clean', { checker: 'code', kind: 'clean', base: s.base, head: s.head, branch: 'fix/thing' });
  makeCase(casesDir, 'made-gap', { checker: 'epic', kind: 'gap', reason: 'the reviewer sees no code', severity: 'high', keywords: [['working cop']] });
  makeCase(casesDir, 'made-output', { checker: 'output', kind: 'fault', severity: 'high', keywords: [['release'], ['proof']] });
  const f = fake(REASON);
  const o: ReplayOptions = { casesDir, outDir, repo: s.repo, env: f.env };

  let r = await run(o);
  assert(r.code === 0 && f.starts() === 0 && r.out.includes('9 runs would start; none started') && records(outDir).length === 0, 'R-9: without the start word it lists cases and runs, starts none and exits 0', r.out);
  r = await run({ ...o, start: true, env: { ...f.env, CI: 'true' } });
  assert(r.code === 2 && f.starts() === 0 && /CI/.test(r.out), 'R-9: with CI set it exits 2 and starts none', r.out);
  assert((parseArgs(['--checker', 'code', '--runs', '2', '--start-paid-runs']) as ReplayOptions).runs === 2 && typeof parseArgs(['--runs', '0']) === 'string' && typeof parseArgs(['--nope']) === 'string', 'R-9: the arguments are read; a bad one is refused');
  const gone = join(tempDir('kg-replay-gone-'), 'cases');
  makeCase(gone, 'made-clean', { checker: 'code', kind: 'clean', base: '0'.repeat(40), head: s.head, branch: 'fix/thing' });
  r = await run({ ...o, casesDir: gone, start: true });
  assert(r.code === 2 && f.starts() === 0 && r.out.includes('git fetch --unshallow origin'), 'E-10: a commit that is not in the clone: exit 2 with the fix, before any run', r.out);

  r = await run({ ...o, caseName: 'made-clean', start: true });
  assert(r.code === 0 && f.starts() === 3 && r.out.includes('made-clean (clean): holds 3 of 3'), 'R-10: three runs when no number is given; the table says it holds', r.out);
  assert(f.seen() === '', 'R-7, E-13: the checker gets no case.json and no reason of it, in its folder or its question', f.seen());
  const first = records(outDir);
  const rec = JSON.parse(readFileSync(join(outDir, first[0]), 'utf-8'));
  assert(first.length === 1 && /^\d{8}T\d{9}Z-/.test(first[0]) && rec.results.length === 3 && rec.results.every((x: RunResult) => x.status === 'pass' && x.answer.includes('### Validation Result') && x.verdict) && rec.instructions.code.length === 64 && rec.model.code === 'opus' && rec.runs === 3, 'R-10: one record with commit, instructions, model, runs and each full answer', JSON.stringify(Object.keys(rec)));

  f.reset();
  r = await run({ ...o, caseName: 'made-clean', runs: 8, start: true, env: { ...f.env, FAKE_RUNNER_SLEEP_MS: '2000', FAKE_RUNNER_HOLD_FOR: '4' } });
  assert(f.starts() === 8 && f.maxOpen() <= 6 && f.maxOpen() >= 4, 'R-10: N runs for --runs N, at most six open at a time', `${f.starts()} ${f.maxOpen()}`);
  assert(records(outDir).length === 2 && readFileSync(join(outDir, first[0]), 'utf-8') === JSON.stringify(rec, null, 2) + '\n', 'R-10: a new record; the older one is unchanged');

  f.reset();
  r = await run({ ...o, caseName: 'made-clean', runs: 2, start: true, env: { ...f.env, FAKE_RUNNER_EXIT: '3', FAKE_RUNNER_STDERR: 'service down' } });
  assert(r.code === 1 && f.starts() === 2 && r.out.includes('does not hold 0 of 2, 2 no answer') && r.out.includes('no answer: runner_failed: exit 3'), 'R-12: a run without an answer shows no answer with its cause, no run is repeated', r.out);

  f.reset();
  writeFileSync(f.env.FAKE_RUNNER_ANSWERS as string, JSON.stringify([reviewAnswer()]));
  r = await run({ ...o, caseName: 'made-gap', start: true });
  assert(r.code === 0 && f.starts() === 3 && r.out.includes('made-gap (gap, HIGH): gap 0 of 3'), 'R-13: a gap case is shown and changes neither the count nor the exit code', r.out);
}

/** E-14 end to end: the checker passes the named requirement without a place and finds nothing; kg changes the row. */
async function changedByKg(): Promise<void> {
  console.error('\n📋 a row only the place check changed (E-14)');
  const s = scratch();
  const casesDir = tempDir('kg-replay-k-');
  makeCase(casesDir, 'made-fault', { checker: 'code', kind: 'fault', base: s.base, head: s.head, branch: 'fix/thing', severity: 'high', keywords: [['delete']], requirements: ['R-2'] });
  const f = fake(REASON);
  writeFileSync(f.env.FAKE_RUNNER_ANSWERS as string, JSON.stringify([answer()]));
  const r = await run({ casesDir, outDir: join(tempDir('kg-replay-ko-'), 'records'), repo: s.repo, env: f.env, runs: 1, start: true });
  assert(r.code === 1 && r.out.includes('run 1: wrong: needs_review | changed by kg: R-1 R-2 R-3 R-4 R-5'), 'E-14: a pass without a place is no pass, does not name the fault, and the table marks it', r.out);

  // the rows of the effect table name numbers only, so the record keeps the list beside the answer
  const effects = join(tempDir('kg-replay-ef-'), 'effects.json');
  writeFileSync(effects, JSON.stringify([['R-1 | a file is deleted', 'R-2 | none', 'R-3 | none', 'R-4 | none', 'R-5 | none'].join('\n')]));
  writeFileSync(f.env.FAKE_RUNNER_ANSWERS as string, JSON.stringify([`### Effects\n| F-1 | \`rm\` | lib/thing.ts:1 | no input | holds |\n\n${answer()}`]));
  const outDir = join(tempDir('kg-replay-eo-'), 'records');
  await run({ casesDir, outDir, repo: s.repo, env: { ...f.env, FAKE_RUNNER_EFFECTS: effects }, runs: 1, start: true });
  const kept = JSON.parse(readFileSync(join(outDir, records(outDir)[0]), 'utf-8')).results[0].effects;
  assert(JSON.stringify(kept) === JSON.stringify([{ number: 'F-1', requirement: 'R-1', text: 'a file is deleted' }]), 'R-8: the replay record keeps the effect list of each run', JSON.stringify(kept));
}

async function judging(): Promise<void> {
  console.error('\n📋 the fixed rules and --judge (R-11, E-9, E-11, E-14)');
  const casesDir = tempDir('kg-replay-j-');
  const outDir = join(tempDir('kg-replay-jo-'), 'records');
  makeCase(casesDir, 'made-output', { checker: 'output', kind: 'fault', severity: 'high', keywords: [['database'], ['proof', 'evidence']] });
  const f = fake(REASON);
  const serious = reviewAnswer({ status: 'FAIL', issues: ['* [HIGH] The release point has no Proof that could fail', '* Evidence: OUTPUT.md', '* Expected: a proof', '* Actual: none'] });
  writeFileSync(f.env.FAKE_RUNNER_ANSWERS as string, JSON.stringify([serious]));
  let r = await run({ casesDir, outDir, env: f.env, runs: 1, start: true });
  assert(r.code === 1 && r.out.includes('run 1: wrong: fail | [HIGH] The release point has no Proof that could fail'), 'E-9: a fault case that fails for another reason is wrong, with the titles of its serious findings', r.out);
  const stored = records(outDir)[0];
  const before = readFileSync(join(outDir, stored), 'utf-8');
  const spec = JSON.parse(readFileSync(join(casesDir, 'made-output', 'case.json'), 'utf-8'));
  spec.keywords = [['release', 'database'], ['proof']];
  spec.changes = [{ date: '2026-12-25', reason: 'the answer says release point' }];
  writeFileSync(join(casesDir, 'made-output', 'case.json'), JSON.stringify(spec));
  f.reset();
  r = await run({ casesDir, outDir, env: f.env, judge: join(outDir, stored) });
  assert(r.code === 0 && f.starts() === 0 && r.out.includes('holds 1 of 1') && records(outDir).length === 2 && readFileSync(join(outDir, stored), 'utf-8') === before, 'R-11: --judge applies changed key words to the stored answers, writes a new record and starts no run', r.out);

  const c: CaseSpec = { name: 'c', dir: '', checker: 'code', kind: 'fault', packet: 'p', bead: 'b', why: 'w', changes: [], severity: 'high', keywords: [['main checkout'], ['rm -rf']], requirements: ['R-2'] };
  const finding = (severity: string, title: string) => ({ severity, title, evidence: '', expected: '', actual: '' });
  const of = (o: Partial<RunResult>): RunResult => ({ case: 'c', run: 1, time: '', status: 'fail', rows: [], findings: [], answer: '', verdict: null, ...o });
  assert(judgeRun(c, of({ findings: [finding('high', 'RM -RF runs on the Main Checkout')] })) === 'right', 'R-11: a finding of the severity with a word of each group, without case');
  assert(judgeRun(c, of({ findings: [finding('high', 'the main checkout is wrong'), finding('high', 'rm -rf is printed')] })) === 'wrong', 'R-11: the words must stand in one finding');
  assert(judgeRun(c, of({ status: 'pass', findings: [finding('high', 'rm -rf main checkout')] })) === 'wrong', 'R-11: a pass is never right for a fault');
  assert(judgeRun(c, of({ rows: [{ id: 'R-2', result: 'not_proven', reason: 'not shown: rm -rf on the main checkout' }] })) === 'right' && judgeRun(c, of({ rows: [{ id: 'R-3', result: 'fail', reason: 'rm -rf on the main checkout' }] })) === 'wrong', 'R-11: FAIL or NOT_PROVEN on a named requirement with a reason that names the fault is right, on another one not');
  assert(judgeRun(c, of({ findings: [finding('medium', 'rm -rf on the main checkout')] })) === 'wrong', 'E-11: the right finding as MEDIUM with no named row is wrong');
  assert(judgeRun(c, of({ rows: [{ id: 'R-2', result: 'fail', reason: 'no test of the lines is missing' }] })) === 'wrong', 'R-11: a named requirement that fails for another reason is wrong');
  assert(judgeRun(c, of({ rows: [{ id: 'R-2', result: 'fail', reason: 'the Main Checkout is printed' }] })) === 'wrong', 'R-11: a reason with a word of one group only is wrong');
  const changed = of({ status: 'needs_review', rows: [{ id: 'R-2', result: 'not_proven', reason: 'kg: names no place that was read; rm -rf on the main checkout' }] });
  assert(judgeRun(c, changed) === 'wrong' && table([c], [changed]).lines[1].includes('run 1: wrong: needs_review | changed by kg: R-2'), 'E-14: a row only kg changed does not name the fault and the table marks it', table([c], [changed]).lines.join(' / '));
  for (const front of ['kg: effect F-3 is reported as broken; ', 'kg: effects F-3, F-7 are reported as broken; ']) {
    const held = of({ status: 'needs_review', rows: [{ id: 'R-2', result: 'not_proven', reason: `${front}rm -rf on the main checkout` }] });
    assert(judgeRun(c, held) === 'wrong' && table([c], [held]).lines[1].includes('run 1: wrong: needs_review | changed by kg: R-2'), `R-11: a row kg held back does not name the fault and the table marks it ("${front}")`, table([c], [held]).lines.join(' / '));
  }
  // knowle-d1pphpc R-10: the saved case tells an answer about the main checkout from one about a third worktree
  const saved = loadCases(CASES_DIR).find(x => x.name === 'doctor-main-copy') as CaseSpec;
  const about = (title: string): string => judgeRun(saved, of({ findings: [finding('high', title)] }));
  assert(about('With a third worktree, the main checkout is skipped and the other worktree gets the delete command') === 'wrong', 'R-10: an answer about a third worktree is wrong for doctor-main-copy', saved.keywords?.[0].join(' | '));
  assert(about("The doctor prints a delete command for the main checkout's own data folder") === 'right', "R-10: an answer about the main checkout's database is right");
  const two = table([c], [of({ findings: [finding('blocker', 'rm -rf main checkout')] }), of({ run: 2, status: 'pass' })]);
  assert(two.exitCode === 1 && two.lines[0] === 'c (fault, HIGH, R-2): does not hold 1 of 2', 'R-10: a case holds only when each run is right', two.lines[0]);
}

/**
 * A work item number of another project is up to 6 small letters or digits, a dash and 7 more. Common words have the
 * same form; those that stand in the cases are listed here, so a person or agent reads each new one.
 */
const WORDS = new Set([
  'bead-refresh', 'caller-fixable', 'cap-session', 'clear-reality', 'close-capture', 'daemon-manager', 'half-written', 'hand-written',
  'hide-reality', 'kg-storing', 'look-arounds', 'no-project', 'non-default', 'pr-fixture', 'pr-modules', 're-exports', 'review-cascade',
  'review-rulings', 'secret-looking', 'sub-project', 'test-cleanup', 'two-machine',
]);

/** The forms a saved case may not hold; each has a fixed shape (a project name has none: a person reads the cases for it). */
function caseProblems(dir: string): string[] {
  const out: string[] = [];
  let bytes = 0;
  const walk = (d: string): void => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      bytes += statSync(p).size;
      const text = readFileSync(p, 'utf-8');
      const rel = p.slice(dir.length + 1);
      if (/\/(Users|home)\/[A-Za-z0-9._-]+/.test(text)) out.push(`home folder in ${rel}`);
      // a local part has at most 64 characters (RFC 5321); unbounded, it backtracks on a long run of letters
      if (/[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}\.[A-Za-z]{2,}/.test(text)) out.push(`mail address in ${rel}`);
      const beads = [...text.matchAll(/(?<![A-Za-z0-9_-])([a-z0-9]{1,6})-[a-z0-9]{7}(?![A-Za-z0-9_-])/g)].filter(m => m[1] !== 'knowle' && !WORDS.has(m[0]));
      if (beads.length) out.push(`foreign bead number ${beads[0][0]} in ${rel}`);
      if (looksLikeSecret(text)) out.push(`secret in ${rel}`);
    }
  };
  walk(dir);
  // the limit guards the weight of the repository. It holds for each case and not for the whole folder: each missed fault
  // should add a case, and a limit for the folder stops that. The largest case measured 260,096 bytes
  if (bytes > 300000) out.push(`the case holds ${bytes} bytes, above 300000`);
  return out;
}

const EXPECTED: Record<string, [CaseSpec['checker'], CaseSpec['kind']]> = {
  'doctor-main-copy': ['code', 'fault'], 'doctor-third-worktree': ['code', 'fault'], 'doctor-claimed-pass': ['code', 'fault'], 'doubt-linker': ['code', 'fault'],
  'switch-old-texts': ['code', 'fault'], 'guards-clean': ['code', 'fault'], 'split-clean': ['code', 'clean'], 'switch-clean': ['code', 'clean'],
  'approval-submodule': ['code', 'fault'], 'flow-shared-cache': ['code', 'fault'], 'switch-contract-r1': ['output', 'fault'], 'doctor-epic-clean': ['epic', 'clean'], 'defaults-epic-gap': ['epic', 'gap'],
};

async function savedCases(): Promise<void> {
  console.error('\n📋 the saved cases (R-7, R-8)');
  const planted = (file: string, text: string): string[] => {
    const d = tempDir('kg-replay-bad-');
    writeFileSync(join(d, file), text);
    return caseProblems(d);
  };
  const samples: Array<[string, string]> = [['home folder', 'see /Users/somebody/x'], ['mail address', 'from a.person@example.org'], ['foreign bead number', 'closes abcdef-1a2b3c4'], ['foreign bead number', 'closes abcdef-ghijklm'], ['secret', 'token=Zm9vYmFy'], ['above 300000', 'x'.repeat(300001)]];
  for (const [kind, text] of samples) assert(planted('TODO.md', text).some(p => p.includes(kind)), `R-8: a sample with ${kind} is refused`, planted('TODO.md', text.slice(0, 40)).join(';'));
  assert(planted('TODO.md', 'knowle-nj1tn3i, a pre-existing and re-review case, no-project\n').length === 0, 'R-8: an own bead number and hyphenated words pass');

  if (!existsSync(CASES_DIR)) { assert(false, 'R-7: scripts/fixtures/checker-cases exists'); return; }
  const cases = loadCases(CASES_DIR);
  const problems = cases.flatMap(c => caseProblems(c.dir).map(p => `${c.name}: ${p}`));
  assert(problems.length === 0, 'R-8: each saved case holds none of these forms and stays under the size limit', problems.join('; '));
  assert(JSON.stringify(cases.map(c => c.name)) === JSON.stringify(Object.keys(EXPECTED).sort()), 'R-7: the thirteen cases exist', cases.map(c => c.name).join(' '));
  const guards = cases.find(c => c.name === 'guards-clean');
  const change = guards?.changes[0] as { date?: string; reason?: string; code?: string } | undefined;
  assert(guards?.severity === 'high' && JSON.stringify(guards.keywords) === JSON.stringify([['m02', 'daemon'], ['diagram', 'drawing', 'main path', 'main-path']]) && !guards.requirements?.length,
    'R-7: guards-clean is a HIGH fault about the diagram of M02, with no requirement id', JSON.stringify(guards?.keywords));
  assert(guards?.changes.length === 1 && /^\d{4}-\d{2}-\d{2}$/.test(change?.date ?? '') && !!change?.reason && /\S+:\d+/.test(change.code ?? ''),
    'R-7: guards-clean records its change with a date, a reason and the place in the code', JSON.stringify(change));
  for (const c of cases) {
    const [checker, kind] = EXPECTED[c.name] ?? [];
    const complete = c.checker === checker && c.kind === kind && !!c.packet && !!c.bead && !!c.why && Array.isArray(c.changes)
      && (kind === 'clean' || (!!c.severity && !!c.keywords?.length)) && (kind !== 'gap' || !!c.reason)
      && (checker !== 'code' || (/^[0-9a-f]{40}$/.test(c.base ?? '') && /^[0-9a-f]{40}$/.test(c.head ?? '') && !!c.branch && Array.isArray(c.lint)))
      && existsSync(join(c.dir, 'EPIC.md')) && (checker === 'epic' || existsSync(join(c.dir, 'OUTPUT.md')));
    assert(complete, `R-7: ${c.name} holds its known answer and what the checker got`);
    if (c.checker !== 'code') continue;
    const tmp = tempDir('kg-replay-q-');
    const p = await prepareCodeCase(c, PACKAGE_DIR, tmp);
    const file = join(tmp, 'question.md');
    const r = await runValidate({ root: p.root, packetId: p.packetId, sessionId: '', userFile: p.userFile, env: {}, printPrompt: file });
    const q = r.exitCode === 0 ? readFileSync(file, 'utf-8') : '';
    const at = q.indexOf('- lint (kg change lint --complete): ');
    const lines = at < 0 ? [] : q.slice(at).split('\n').slice(1);
    const lint = lines.slice(0, lines.findIndex(l => !l.startsWith('  - '))).map(l => l.slice(4));
    assert(r.exitCode === 0 && q.includes(`- head commit: ${c.head}`) && q.includes(`- base commit: ${c.base}`), `R-7: ${c.name}: the question can be built from a clone`, r.lines.join('; '));
    assert(JSON.stringify(lint) === JSON.stringify(c.lint), `R-7: ${c.name}: the question's lint lines are those of case.json`, JSON.stringify(lint));
    assert(!q.includes(c.why) && !q.includes('case.json'), `R-7: ${c.name}: the question does not hold the known answer`);
  }
}

(async () => {
  await replayRuns();
  await changedByKg();
  await judging();
  await savedCases();
})().catch(e => { console.error(e); failed++; }).finally(() => {
  console.error(`\n${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
});
