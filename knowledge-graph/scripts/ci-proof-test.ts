#!/usr/bin/env npx tsx
/**
 * `scripts/ci-proof.ts` against a stand-in `gh` in temporary git repositories (packet ci-proof, R-1 to R-5). The stand-in's
 * JSON and log lines (scripts/fixtures/ci-proof/) are copied from the CI runs 52537121068 (green) and 52513412109 (with a
 * flaky file). Usage: npx tsx scripts/ci-proof-test.ts
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { spawnSync } from 'child_process';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { writeExe } from './fixtures/exe.js';
import { gitc } from './fixtures/pr-git.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TSX = join(ROOT, 'node_modules', '.bin', 'tsx');
const SCRIPT = join(ROOT, 'scripts', 'ci-proof.ts');
const fixture = (name: string): string => readFileSync(join(ROOT, 'scripts', 'fixtures', 'ci-proof', name), 'utf-8');
const GREEN = fixture('green.log');
const FLAKY = fixture('flaky.log');
const UNKNOWN = fixture('unknown-step.log');
/** The log with `line` as the last line of the suite part, before the `WALL` line. */
const inSuite = (line: string, log = GREEN): string => log.replace(/^(.*Z WALL \d+s)$/m, `${suiteLine(line)}\n$1`);
/** The log without its suite part's first line, or without its `WALL` line. */
const without = (needle: string, log = GREEN): string => log.split('\n').filter(l => !l.includes(needle)).join('\n');
const FIRST = '##[group]Run bash scripts/run-suite-parallel.sh';
const RUN = (JSON.parse(fixture('green.json')) as Record<string, unknown>[])[0];
const ACTOR = 'scripts/actor-state-test.ts';
const TRUTH = 'scripts/proof-truth-test.ts';
const LOSS = 'scripts/checkpoint-loss-test.ts';
const REGRESSION = 'scripts/regression-test.ts';
const USAGE = 'usage: npx tsx scripts/ci-proof.ts scripts/<name>-test.ts...';

const tmp = mkdtempSync(join(tmpdir(), 'kg-ci-proof-'));
const which = (p: string): string => spawnSync('/bin/sh', ['-c', `command -v ${p}`], { encoding: 'utf-8' }).stdout.trim();
/** A folder with node and git only, so `gh` is found only when the stand-in's folder is put in front. */
const tools = join(tmp, 'tools');
mkdirSync(tools);
symlinkSync(process.execPath, join(tools, 'node'));
symlinkSync(which('git'), join(tools, 'git'));
const bin = join(tmp, 'bin');
writeExe(join(bin, 'gh'), `#!/bin/sh
[ "$1" = --version ] && exit 0
echo "$@" >> "$GH_DIR/calls"
[ -f "$GH_DIR/$2.err" ] && { /bin/cat "$GH_DIR/$2.err" >&2; exit 1; }
/bin/cat "$GH_DIR/$2.out"
`);

const repo = join(tmp, 'repo');
mkdirSync(repo);
gitc(repo, 'init', '-q', '-b', 'main');
gitc(repo, 'commit', '-q', '--allow-empty', '-m', 'one');
const headOf = (dir: string): string => gitc(dir, 'rev-parse', 'HEAD').trim();

interface Case { files?: string[]; runs?: unknown; log?: string; err?: { list?: string; view?: string }; cwd?: string; path?: string; node?: string }
let n = 0;
/** One call of the script; `runs` defaults to the green run of the checked-out commit. */
function run(c: Case = {}) {
  const cwd = c.cwd ?? repo;
  const dir = join(tmp, `case-${++n}`);
  mkdirSync(dir);
  const runs = c.runs ?? [{ ...RUN, headSha: c.cwd && !existsSync(join(cwd, '.git')) ? '' : headOf(cwd) }];
  writeFileSync(join(dir, 'list.out'), typeof runs === 'string' ? runs : JSON.stringify(runs));
  writeFileSync(join(dir, 'view.out'), c.log ?? GREEN);
  if (c.err?.list) writeFileSync(join(dir, 'list.err'), c.err.list);
  if (c.err?.view) writeFileSync(join(dir, 'view.err'), c.err.view);
  const r = spawnSync(TSX, [SCRIPT, ...(c.files ?? [ACTOR])], { cwd, encoding: 'utf-8', env: { ...process.env, GH_DIR: dir, PATH: c.path ?? `${bin}:${tools}`, ...(c.node ? { NODE_OPTIONS: `--require=${c.node}` } : {}) } });
  const calls = existsSync(join(dir, 'calls')) ? readFileSync(join(dir, 'calls'), 'utf-8').split('\n').filter(Boolean) : [];
  return { status: r.status, out: r.stdout, err: r.stderr, lines: r.stdout.split('\n').filter(Boolean), errors: r.stderr.split('\n').filter(Boolean), calls, all: `${r.status}\n${r.stdout}\n${r.stderr}` };
}
/** A refusal: code 126, nothing on standard output, exactly these lines. */
function refused(r: ReturnType<typeof run>, want: (string | RegExp)[], name: string): void {
  const same = r.errors.length === want.length && want.every((w, i) => (typeof w === 'string' ? r.errors[i] === w : w.test(r.errors[i])));
  assert(r.status === 126 && r.out === '' && same, name, r.all);
}
const passLine = (log: string, file: string): string => (log.split('\n').find(l => l.includes(`PASS ${file} `)) as string).split('Z ').slice(1).join('Z ');
const suiteLine = (text: string): string => `suite\tRun the suite\t2026-12-29T14:20:00.0000000Z ${text}`;
const HEAD_LINE = 'CI tested: HEAD is now at 014abb5 Merge cee914a13352a28e4cfd440d2229a6e3b88b5ea0 into 36f95d9ac934897f9613fb7e9311ea9458d6a630';

try {
  const head = headOf(repo);
  const short = head.slice(0, 7);

  console.error('\n== R-1, R-2: a proof ==');
  {
    const r = run({ files: [ACTOR, TRUTH] });
    const want = [`ci-run: ${RUN.databaseId} ${head}`, `run ${RUN.url} conclusion success attempt 1`, HEAD_LINE, passLine(GREEN, ACTOR), passLine(GREEN, TRUTH)];
    assert(r.status === 0 && r.out === `${want.join('\n')}\n` && r.err === '', 'R-1: marker, address, joined commit and one PASS line for each file, in this order', r.all);
    assert(r.calls.length === 2 && r.calls[0] === `run list --workflow kg-ci.yml --commit ${head} --json databaseId,headSha,status,conclusion,attempt,url` && r.calls[1] === `run view ${RUN.databaseId} --log`, 'R-1: gh is asked twice, for the checked-out commit', r.calls.join(' / '));
    const noHead = run({ log: inSuite('HEAD is now at 1111111 printed by a test', without('HEAD is now at')) });
    assert(noHead.status === 0 && noHead.lines[2] === 'CI tested: the log does not name the joined commit', 'R-2, E-11: no line before the suite part: says so, a line inside it is not taken', noHead.all);
    const two = run({ log: GREEN.replace('suite\tRun the suite\t', 'suite\tRun actions/checkout@v4\t2026-12-29T14:04:51.0000000Z HEAD is now at 2222222 a later line\nsuite\tRun the suite\t') });
    assert(two.lines[2] === HEAD_LINE, 'R-1: the first line before the suite part counts', two.all);
    const named = run({ files: [ACTOR, TRUTH] });
    const unnamed = run({ files: [ACTOR, TRUTH], log: UNKNOWN });
    assert(unnamed.status === 0 && unnamed.out === named.out && UNKNOWN.includes('\tUNKNOWN STEP\t') && !UNKNOWN.includes('\tRun the suite\t'), 'E-14: a log with UNKNOWN STEP on every line: the same proof', unnamed.all);
    const badNamed = run({ files: [REGRESSION, 'scripts/none-test.ts'] });
    const badUnnamed = run({ files: [REGRESSION, 'scripts/none-test.ts'], log: UNKNOWN });
    assert(badUnnamed.status === 126 && badUnnamed.err === badNamed.err && badNamed.status === 126, 'E-14: the same refusal', badUnnamed.all);
    const bom = run({ files: [ACTOR], log: `${suiteLine(FIRST)}\nsuite\tRun the suite\t\uFEFF2026-12-29T14:05:27.0686130Z PASS ${ACTOR} 13s 58/0\r\n${suiteLine('WALL 1s')}\r\n` });
    assert(bom.status === 0 && bom.lines[3] === `PASS ${ACTOR} 13s 58/0` && !bom.out.includes('\r'), 'E-5: a byte order mark before the time and a carriage return at the end', bom.all);
    const other = run({ log: inSuite(`FLAKY ${LOSS}`) });
    assert(other.status === 0, 'E-4: a file that was not named is flaky: the named file is proven', other.all);
    gitc(repo, 'worktree', 'add', '-q', '--detach', join(tmp, 'linked'));
    gitc(join(tmp, 'linked'), 'commit', '-q', '--allow-empty', '-m', 'two');
    const linkedHead = headOf(join(tmp, 'linked'));
    const w = run({ cwd: join(tmp, 'linked'), runs: [{ ...RUN, headSha: linkedHead }] });
    assert(w.status === 0 && linkedHead !== head && w.lines[0] === `ci-run: ${RUN.databaseId} ${linkedHead}` && w.calls[0].includes(`--commit ${linkedHead} `), 'E-6: a linked worktree with a detached head: its own commit', w.all);
  }

  console.error('\n== R-3: files that are not proven ==');
  {
    refused(run({ files: [ACTOR, LOSS], log: FLAKY }), [`${LOSS}: flaky in this run; fix the cause first, a green run here does not answer it`], 'E-1: one passed, one flaky: only the flaky one is named');
    const reason = (GREEN.split('\n').find(l => l.includes(`SKIP ${REGRESSION} `)) as string).split(`SKIP ${REGRESSION} `)[1];
    refused(run({ files: [ACTOR, REGRESSION, 'scripts/none-test.ts'] }), [`${REGRESSION}: on the CI skip list: ${reason}`, 'scripts/none-test.ts: no result line in the log'], 'R-3: skip list with its reason, and no result line');
    for (const [word, line] of [['FAIL', `FAIL ${ACTOR} 3s 1/1`], ['REAL', `REAL ${ACTOR}`], ['LEFTOVER', `LEFTOVER ${ACTOR} 1 folders, 0 processes: x`], ['NOT RUN', `NOT RUN ${ACTOR}`]]) {
      refused(run({ log: inSuite(line) }), [`${ACTOR}: not a pass: ${line}`], `R-3: a ${word} line beside the PASS line: quoted`);
    }
    refused(run({ files: ['scripts/x-test.ts'], log: `${suiteLine('PASS scripts/x-test.ts 1s -')}\n${inSuite('    PASS scripts/x-test.ts 1s -')}${suiteLine('PASS scripts/x-test.ts 1s -')}\n` }), ['scripts/x-test.ts: no result line in the log'], 'E-10: a PASS text before or after the suite part, or indented inside it, is no result line');
    refused(run({ files: ['scripts/x-test.ts'], log: inSuite('PASS scripts/x-test.ts-more-test.ts 1s -') }), ['scripts/x-test.ts: no result line in the log'], 'E-3: a longer file name that begins with the named one does not count');
  }

  console.error('\n== R-4: the run cannot be used ==');
  {
    const green = { ...RUN, headSha: head };
    const states: [string, unknown[], string][] = [
      ['no run', [], `commit ${short}: no CI run`],
      ['two runs', [green, green], `commit ${short}: 2 CI runs, one is needed`],
      ['still running', [{ ...green, status: 'in_progress', conclusion: '' }], `commit ${short}: the CI run is not completed (status in_progress)`],
      ['queued', [{ ...green, status: 'queued', conclusion: '' }], `commit ${short}: the CI run is not completed (status queued)`],
      ['red', JSON.parse(fixture('flaky.json')) as unknown[], `commit ${short}: the CI run is not green (conclusion failure)`],
      ['cancelled', [{ ...green, conclusion: 'cancelled' }], `commit ${short}: the CI run is not green (conclusion cancelled)`],
      ['started again', [{ ...green, attempt: 2 }], `commit ${short}: the CI run was started again (attempt 2)`],
    ];
    for (const [name, runs, line] of states) {
      const r = run({ runs });
      refused(r, [line], `R-4: ${name}: one line`);
      assert(r.calls.length === 1, `R-4: ${name}: the log is not asked for`, r.calls.join(' / '));
    }
  }

  console.error('\n== R-5: something cannot be read ==');
  {
    refused(run({ path: tools }), ['gh is not installed'], 'R-5: gh is not installed');
    refused(run({ err: { list: 'To get started with GitHub CLI, please run:  gh auth login\n' } }), ['gh run list failed: To get started with GitHub CLI, please run:  gh auth login'], 'R-5: gh run list fails: its message');
    refused(run({ runs: 'no json here\n' }), ['gh run list gave no JSON list: no json here'], 'R-5: the answer is no JSON');
    refused(run({ runs: '{"message":"x"}\n' }), ['gh run list gave no JSON list: {"message":"x"}'], 'R-5: the answer is JSON but no list');
    refused(run({ err: { view: 'failed to get run log: HTTP 410\nlog expired\n' } }), ['gh run view failed: failed to get run log: HTTP 410 log expired'], 'R-5: gh run view fails: its message on one line');
    refused(run({ log: without(FIRST) }), [`the log holds no suite part (no line "${FIRST}")`], 'R-5: no suite part');
    refused(run({ log: without('Z WALL ') }), ['the log holds the first line of the suite part and no WALL line after it'], 'R-5: the suite part has no end');
    refused(run({ log: inSuite('    WALL 3s', without('Z WALL ', GREEN) + suiteLine('WALL 1s')).replace(/.*Z WALL 1s$/m, '') }), ['the log holds the first line of the suite part and no WALL line after it'], 'R-5: an indented WALL text does not end it');
    for (const [name, entry] of [['null', null], ['an empty object', {}], ['a short commit', { ...RUN, headSha: 'abc' }], ['an attempt that is text', { ...RUN, attempt: '1' }]] as [string, unknown][]) {
      refused(run({ runs: [entry] }), [/^gh run list gave an entry that is not of the expected form: /], `R-5: an entry that is ${name}`);
    }
    const boom = join(tmp, 'boom.cjs');
    writeFileSync(boom, "const cp = require('child_process'); const real = cp.spawnSync; cp.spawnSync = (p, ...a) => { if (p === 'gh') throw new Error('made up\\nfault'); return real(p, ...a); };\n");
    refused(run({ node: boom }), ['made up fault'], 'R-5: any other error: its message on one line, code 126');
    const plain = join(tmp, 'plain');
    mkdirSync(plain);
    refused(run({ cwd: plain, runs: [] }), [/^git rev-parse HEAD failed: fatal: not a git repository/], 'R-5: not in a git repository');
    for (const [name, files] of [['no file name', []], ['another folder', ['src/x-test.ts']], ['not a test name', ['scripts/ci-proof.ts']], ['a path inside scripts', ['scripts/a/b-test.ts']]] as [string, string[]][]) {
      const r = run({ files });
      refused(r, [USAGE], `R-5: ${name}: the usage line`);
      assert(r.calls.length === 0, `R-5: ${name}: gh is not started`, r.calls.join(' / '));
    }
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
