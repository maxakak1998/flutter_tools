#!/usr/bin/env npx tsx
/**
 * Red CI (Epic knowle-sbz8uap, packet red-ci): a CI proof needs the result `success` (R-1 to R-6), the umbrella check U8 refuses a
 * red, unfinished or unnamed result (R-7) and the docs (R-8). The cases fail on the rule they check before the fix; the cases
 * marked "both" pass on both codes. A stand-in `gh` first on PATH prints the answer of `GH_ANSWER`, in the forms real GitHub uses.
 * Needs `npm run build`. Usage: npx tsx scripts/red-ci-test.ts
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { makeGoodPacketCopy, makePrProject, type GoodPacket } from './fixtures/pr-fixture.js';
import { gitc, commitAll } from './fixtures/pr-git.js';
import { writeExe } from './fixtures/exe.js';
import { ciAskTemplate, ciCommandTemplate, ciRunNumber, loadLedger, proofState, recordId, splitCommand, type RunRecord } from '../src/pr/evidence.js';
import { checkCoverage } from '../src/pr/coverage.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const cmd = (n: number, json = 'headSha,conclusion') => ['gh', 'run', 'view', String(n), '--exit-status', ...(json ? ['--json', json] : [])];
type Rec = RunRecord & { ci_conclusion?: string | null };
type Out = { out: string; errOut: string; status: number | null };
const text = (r: Out) => `${r.out}\n${r.errOut}`;
const lastLine = (r: Out) => r.errOut.trim().split('\n').pop() ?? '';
const head = (g: GoodPacket) => gitc(g.root, 'rev-parse', 'HEAD').trim();
const one = (conclusion: string, sha: string) => JSON.stringify({ conclusion, headSha: sha });

async function ciPacket(prefix: string): Promise<GoodPacket> {
  const g = await makeGoodPacketCopy({ prefix });
  const bin = join(g.repo.tmp, 'bin');
  mkdirSync(bin, { recursive: true });
  writeExe(join(bin, 'gh'), '#!/bin/sh\necho "$@" >> "$GH_CALLS"\nprintf \'%s\\n\' "$GH_ANSWER"\nexit ${GH_EXIT:-0}\n');
  g.env.PATH = `${bin}:${process.env.PATH}`;
  g.env.GH_CALLS = join(g.repo.tmp, 'gh-calls.txt');
  return g;
}
const ghCalls = (g: GoodPacket) => (existsSync(g.env.GH_CALLS as string) ? readFileSync(g.env.GH_CALLS as string, 'utf-8').split('\n').filter(Boolean).length : 0);

/** Record `command` for EV-2 with the stand-in answering `answer`; returns the output and the new record. */
function record(g: GoodPacket, answer: string, command: string[] = cmd(123), more: string[] = []): { r: Out; rec: Rec } {
  const before = new Set(loadLedger(g.dir).records.map(x => x.id));
  g.env.GH_ANSWER = answer;
  const r = g.kg(['change', 'evidence', 'run', ...more, '--row', 'EV-2', '--packet', g.id, '--', ...command]);
  const rec = loadLedger(g.dir).records.find(x => !before.has(x.id)) as Rec;
  if (!rec) throw new Error(`no record was written: ${text(r)}`);
  return { r, rec };
}
const show = (g: GoodPacket) => g.kg(['change', 'evidence', 'show', '--row', 'EV-2', '--packet', g.id]).out;
const rowPasses = (g: GoodPacket) => show(g).split('\n').includes('EV-2 pass');
const lineOfRecord = (g: GoodPacket, id: string) => show(g).split('\n').find(l => l.includes(id)) ?? '';
const retire = (g: GoodPacket, id: string) => g.kg(['change', 'evidence', 'retire', id, '--reason', 'red-ci test', '--packet', g.id]);
const retireCi = (g: GoodPacket) => { for (const r of loadLedger(g.dir).records.filter(x => x.command?.includes(' view'))) retire(g, r.id); };
const NO_PROOF = 'does not prove its row';
const noResult = (id: string) => `the answer of CI run 123 names no result; record it with --json headSha,conclusion, then kg change evidence retire ${id} --reason TEXT`;

/** A not-green record: the reason is printed as the last line with exit 1, the row is not proven and `show` names the reason. */
function notProven(g: GoodPacket, x: { r: Out; rec: Rec }, reason: string, name: string): void {
  assert(x.r.status === 1 && lastLine(x.r) === `kg change evidence: ${x.rec.id} ${NO_PROOF}: ${reason}`, `${name}: the last line names the reason, exit 1`, `${x.r.status} ${text(x.r)}`);
  const line = lineOfRecord(g, x.rec.id);
  assert(!rowPasses(g) && line.includes(` failed: ${reason}: `), `${name}: the row is not proven and show prints the reason`, show(g));
}

console.error('\n== R-1 to R-3: the result of the run decides ==');
{
  const g = await ciPacket('kg-red-ci-');
  try {
    const h = head(g);
    const green = record(g, one('success', h));
    assert(green.r.status === 0 && !text(green.r).includes(NO_PROOF) && rowPasses(g), 'AC-1: a green run proves the row (both)', `${text(green.r)} ${show(g)}`);

    const red = record(g, one('failure', h));
    assert(red.rec.ci_conclusion === 'failure' && red.rec.exit_code === 0, 'R-1: the record holds the result and the exit code of gh', JSON.stringify(red.rec));
    notProven(g, red, 'CI run 123 ended failure', 'R-5: red after green');

    const again = record(g, one('success', h), cmd(456));
    assert(again.rec.ci_conclusion === 'success' && rowPasses(g) && !lineOfRecord(g, red.rec.id), 'R-5: green after red, another run number: proven with no retire', show(g));

    for (const [answer, word, name] of [
      [one('cancelled', h), 'cancelled', 'a cancelled run'],
      [`{"conclusion":"failure","headSha":"${h}","jobs":[{"conclusion":"success","name":"suite"}]}`, 'failure', 'E-2: a red run with green jobs'],
    ]) {
      const x = record(g, answer);
      assert(x.rec.ci_conclusion === word, `${name}: the field is ${word}`, JSON.stringify(x.rec));
      notProven(g, x, `CI run 123 ended ${word}`, name);
    }

    const going = record(g, one('', h));
    assert(going.rec.ci_conclusion === '', 'AC-3: an unfinished run stores the empty result', JSON.stringify(going.rec));
    notProven(g, going, 'CI run 123 has not finished', 'an unfinished run');
    record(g, one('success', h));
    assert(rowPasses(g), 'AC-3: the green answer of the same command proves the row with no further step (both)', show(g));

    const warned = record(g, `A new release of gh is available\n${one('failure', h)}\nTo upgrade, run: brew upgrade gh`);
    assert(warned.rec.ci_conclusion === 'failure', 'E-3: a warning line before and after: the result is read', JSON.stringify(warned.rec));
    const lines = record(g, `$ gh run view 123\n{\n  "conclusion": "failure",\n  "headSha": "${h}"\n}`);
    assert(lines.rec.ci_conclusion === 'failure', 'E-10: an answer over several lines below a command line', JSON.stringify(lines.rec));
    notProven(g, lines, 'CI run 123 ended failure', 'E-10');

    retireCi(g);
    const jobs = record(g, `{"headSha":"${h}","jobs":[{"conclusion":"success","name":"suite"}]}`, cmd(123, 'headSha,jobs'));
    assert(jobs.rec.ci_conclusion === null, 'E-1: the results of the jobs do not stand in for the result of the run', JSON.stringify(jobs.rec));
    notProven(g, jobs, noResult(jobs.rec.id), 'E-1');
    retireCi(g);
    const plain = record(g, '- main kg-ci - 123\nTriggered via push', cmd(123, ''));
    assert(plain.rec.ci_conclusion === null && !plain.rec.ci_head_sha, 'E-4: no --json: no commit and no result', JSON.stringify(plain.rec));
    notProven(g, plain, noResult(plain.rec.id), 'E-4');

    retireCi(g);
    const bare = record(g, `{"headSha":"${h}"}`, cmd(123, 'headSha'));
    notProven(g, bare, noResult(bare.rec.id), 'AC-4: only the commit');
    record(g, one('success', h));
    assert(!rowPasses(g), 'E-9: the green answer of the recommended command does not replace the other command', show(g));
    retire(g, bare.rec.id);
    assert(rowPasses(g), 'E-9: after the retire of the reason the row is proven (both)', show(g));

    retireCi(g);
    g.env.GH_EXIT = '1';
    const unknown = record(g, 'could not find any workflow run');
    delete g.env.GH_EXIT;
    const exited = `run ${unknown.rec.id} exited 1; ${noResult(unknown.rec.id)}`;
    assert(unknown.r.status === 1 && lastLine(unknown.r).endsWith(`${NO_PROOF}: ${exited}`) && lineOfRecord(g, unknown.rec.id).includes(`failed: ${exited}: `), 'E-5: an unknown run: the exit code in front, the reason of the result behind it', `${text(unknown.r)} ${show(g)}`);

    retireCi(g);
    const other = record(g, one('failure', 'a'.repeat(40)));
    assert(lineOfRecord(g, other.rec.id).includes(`failed: CI run 123 is for commit aaaaaaa, recorded at ${h.slice(0, 7)}: `), 'E-6: red and for another commit: the commit is the reason (both)', show(g));
    assert(other.r.status === 1 && lastLine(other.r).includes(`${NO_PROOF}: CI run 123 is for commit aaaaaaa`), 'E-6: the record line names the commit', text(other.r));

    retireCi(g);
    const test = record(g, '', ['node', '-e', `console.log(${JSON.stringify(one('failure', h))})`]);
    assert(test.r.status === 0 && test.rec.ci_conclusion === undefined && !text(test.r).includes(NO_PROOF) && rowPasses(g), 'E-7: a program other than gh is an ordinary run (both)', `${text(test.r)} ${JSON.stringify(test.rec)}`);
    retire(g, test.rec.id);
    const oldCode = record(g, one('failure', h), cmd(123), ['--old-code']);
    assert(oldCode.r.status === 1 && lastLine(oldCode.r).includes(`${NO_PROOF}: old-code run ${oldCode.rec.id} asks about CI run 123`), 'R-3: a CI question saved with --old-code shows no failing test (knowle-imlklpv)', text(oldCode.r));
  } finally { g.cleanup(); }
}

console.error('\n== R-2, R-4, R-5: rerun, and a new commit ==');
{
  const g = await ciPacket('kg-red-ci-rr-');
  try {
    const h1 = head(g);
    const red = record(g, one('failure', h1));
    const calls = ghCalls(g);
    const line = (h: string) => `EV-2 CI run: needs a CI run of ${h.slice(0, 7)} (push it first if it is not pushed), then kg change evidence run --row EV-2 -- gh run view <run id> --exit-status --json headSha,conclusion`;
    const rr = g.kg(['change', 'evidence', 'rerun', '--packet', g.id]);
    assert(rr.status === 0 && text(rr).includes(line(h1)) && ghCalls(g) === calls, 'AC-7: rerun names the CI line of a red proof, exits 0 and does not call gh', `${rr.status} ${text(rr)}`);

    writeFileSync(join(g.root, 'lib', 'export.dart'), 'void exportInvoices() {} // repaired\n');
    gitc(g.root, 'add', 'lib/export.dart');
    gitc(g.root, 'commit', '-q', '-m', 'repair');
    const h2 = head(g);
    await g.resync();
    assert(lineOfRecord(g, red.rec.id).includes(' stale: '), 'E-8: after a new commit the red proof is stale (both)', show(g));
    const after = g.kg(['change', 'evidence', 'rerun', '--packet', g.id]);
    assert(text(after).includes(line(h2)), 'E-8: rerun names the CI line for the new commit (both)', text(after));
    const green = record(g, one('success', h2), cmd(456));
    assert(lineOfRecord(g, green.rec.id).includes(' ok: ') && !lineOfRecord(g, red.rec.id), 'E-11: the green run of the next commit replaces the red one (both)', show(g));
  } finally { g.cleanup(); }
}

const ESC = '\x1b';
const coloured = (conclusion: string, sha: string) => `${ESC}[1;37m{${ESC}[m\n  ${ESC}[1;34m"conclusion"${ESC}[m${ESC}[1;37m:${ESC}[m ${ESC}[32m"${conclusion}"${ESC}[m,\n  ${ESC}[1;34m"headSha"${ESC}[m${ESC}[1;37m:${ESC}[m ${ESC}[32m"${sha}"${ESC}[m\n${ESC}[1;37m}${ESC}[m`;
const SHAPES: [string, (c: string, sha: string) => string][] = [
  ['in colour and indented', coloured],
  ['indented', (c, sha) => `   ${one(c, sha)}`],
  ['behind a byte order mark', (c, sha) => `\ufeff${one(c, sha)}`],
  ['behind a word on the same line', (c, sha) => `answer: ${one(c, sha)}`],
  ['in front of other text on its last line', (c, sha) => `{\n  "conclusion": "${c}",\n  "headSha": "${sha}"\n} (end) [sic`],
];
const FLAGS = ['--exit-status', '--json', 'headSha,conclusion'];
const FORMS: [string, string[]][] = [
  ['the number behind the options', ['gh', 'run', 'view', ...FLAGS, '123']],
  ['an option in front of run', ['gh', '--exit-status', 'run', 'view', '123', '--json', 'headSha,conclusion']],
  ['-R o/r', ['gh', 'run', 'view', '-R', 'o/r', '123', ...FLAGS]],
  ['-Ro/r', ['gh', 'run', '-Ro/r', 'view', '123', ...FLAGS]],
  ['--repo o/r', ['gh', '--repo', 'o/r', 'run', 'view', '123', ...FLAGS]],
  ['--repo=o/r', ['gh', 'run', 'view', '--repo=o/r', '123', ...FLAGS]],
  ['-vR o/r', ['gh', 'run', 'view', '-vR', 'o/r', '123', ...FLAGS]],
  ['-vRo/r', ['gh', 'run', 'view', '-vRo/r', '123', ...FLAGS]],
  ['env GH_REPO=o/r in front', ['env', 'GH_REPO=o/r', 'gh', 'run', 'view', '123', ...FLAGS]],
  ['env -u GH_TOKEN in front', ['env', '-u', 'GH_TOKEN', 'gh', 'run', 'view', '123', ...FLAGS]],
  ['env -u gh in front', ['env', '-u', 'gh', 'gh', 'run', 'view', '123', ...FLAGS]],
  ['nice -n 5 in front', ['nice', '-n', '5', 'gh', 'run', 'view', '123', ...FLAGS]],
  ['--job and no run number', ['gh', 'run', 'view', '--job', '77', ...FLAGS]],
];

console.error('\n== E-13, E-14, E-16: the form of the command and of the answer ==');
{
  // `evidence run` refuses a machine path, so the form with a path of gh is checked on the command reader itself
  const path = '/opt/bin/gh -R o/r run view --exit-status 123';
  assert(ciRunNumber(path) === '123' && ciCommandTemplate(path) === '/opt/bin/gh -R o/r run view --exit-status <run id>', 'E-13: a path of gh, options in front and behind: the number is found and replaced where it stands', `${ciRunNumber(path)} ${ciCommandTemplate(path)}`);
  assert(ciAskTemplate(path) === '/opt/bin/gh run view <run id> --exit-status --json headSha,conclusion -R o/r', 'R-4: the command that asks for the result keeps the path of gh', String(ciAskTemplate(path)));
}
{
  const g = await ciPacket('kg-red-ci-forms-');
  try {
    const h = head(g);
    for (const [name, command] of FORMS) {
      retireCi(g);
      const red = record(g, one('failure', h), command);
      const run = name.startsWith('--job') ? '?' : '123';
      assert(red.r.status === 1 && lastLine(red.r).endsWith(`${NO_PROOF}: CI run ${run} ended failure`) && !rowPasses(g), `E-13: ${name}: a red answer proves nothing`, `${red.r.status} ${lastLine(red.r)} ${show(g)}`);
      const wrapped = command[0] !== 'gh'; // words in front of gh: the green run has another number, and replaces the red one with no retire
      const green = record(g, one('success', h), wrapped ? command.map(w => (w === '123' ? '456' : w)) : command);
      assert(green.r.status === 0 && green.rec.ci_conclusion === 'success' && rowPasses(g) && !(wrapped && lineOfRecord(g, red.rec.id)), `E-13: ${name}: a green answer proves the row`, `${text(green.r)} ${show(g)}`);
    }
    for (const [name, shape] of SHAPES) {
      retireCi(g);
      const red = record(g, shape('failure', h));
      assert(red.rec.ci_conclusion === 'failure' && !rowPasses(g), `E-14: ${name}: red is refused`, JSON.stringify(red.rec.ci_conclusion));
      const green = record(g, shape('success', h));
      assert(green.rec.ci_conclusion === 'success' && green.rec.ci_head_sha === h && rowPasses(g), `E-14: ${name}: green counts`, `${JSON.stringify(green.rec)} ${show(g)}`);
    }
    for (const [name, answer] of [
      ['a list', `[${one('success', h)}]`],
      ['a list below a line of text', `runs:\n[\n${one('success', h)}\n]`],
      ['a text inside another value', JSON.stringify({ log: one('success', h) })],
    ]) {
      retireCi(g);
      const x = record(g, answer);
      assert(x.rec.ci_conclusion === null && !rowPasses(g), `E-16: ${name} is no answer`, JSON.stringify(x.rec.ci_conclusion));
    }
  } finally { g.cleanup(); }
}

console.error('\n== E-15: the line of rerun, word for word ==');
{
  const g = await ciPacket('kg-red-ci-line-');
  try {
    const h = head(g);
    for (const [name, command, word] of [
      ['a plain command', cmd(123, 'headSha')],
      ['-R o/r', ['gh', 'run', 'view', '123', '-R', 'o/r', '--exit-status', '--json', 'headSha']],
      ['env GH_REPO=o/r', ['env', 'GH_REPO=o/r', 'gh', 'run', 'view', '123', '--exit-status', '--json', 'headSha']],
      ['env -u GH_TOKEN', ['env', '-u', 'GH_TOKEN', 'gh', 'run', 'view', '123', '--exit-status', '--json', 'headSha']],
      ['-vRo/r', ['gh', 'run', 'view', '123', '-vRo/r', '--exit-status', '--json', 'headSha']],
      ['--repo=o/r', ['gh', 'run', 'view', '123', '--repo=o/r', '--exit-status', '--json', 'headSha']],
      ['--job and no run number', ['gh', 'run', 'view', '--job', '77', '--exit-status', '--json', 'headSha']],
      ['a red --job run', ['gh', 'run', 'view', '--job', '77', ...FLAGS], 'failure'],
      ['a red --attempt run', ['gh', 'run', 'view', '123', '--attempt', '1', ...FLAGS], 'failure'],
    ] as [string, string[], string?][]) {
      retireCi(g);
      const bare = record(g, word ? one(word, h) : `{"headSha":"${h}"}`, command);
      const rr = g.kg(['change', 'evidence', 'rerun', '--packet', g.id]);
      const m = /then kg change evidence run --row EV-2 -- (.*), then kg change evidence retire (r-[0-9a-f]+) --reason TEXT/.exec(rr.out);
      assert(rr.status === 0 && !!m && m[2] === bare.rec.id && m[1].includes('gh run view <run id> --exit-status --json headSha,conclusion'), `E-15: ${name}: the line names the recommended command and the retire`, `${rr.status} ${text(rr)}`);
      if (!m) continue;
      const said = splitCommand(m[1].replace('<run id>', '456'));
      const kept = [...command.slice(0, command.indexOf('gh')), ...(command.some(w => w.endsWith('o/r') && !w.startsWith('GH_REPO')) ? ['-R o/r'] : [])];
      assert(kept.every(w => m[1].includes(w)), `E-15: ${name}: env is kept and the repository is written -R <repository>`, m[1]);
      record(g, one('success', h), said);
      retire(g, m[2]);
      assert(rowPasses(g), `E-15: ${name}: proven after the green answer and that one retire`, show(g));
    }
  } finally { g.cleanup(); }
}

console.error('\n== R-4: a proof that gh itself ended with another exit code ==');
{
  const g = await ciPacket('kg-red-ci-exit-');
  try {
    const h = head(g);
    const asked = 'gh run view <run id> --exit-status --json headSha,conclusion';
    for (const [name, answer, command, retired] of [
      ['a red run without --json', 'X main kg-ci - 123', cmd(123, ''), true],
      ['a red run with --json', one('failure', h), cmd(123), false],
    ] as [string, string, string[], boolean][]) {
      retireCi(g);
      g.env.GH_EXIT = '1';
      const x = record(g, answer, command);
      delete g.env.GH_EXIT;
      const rr = g.kg(['change', 'evidence', 'rerun', '--packet', g.id]);
      const want = `then kg change evidence run --row EV-2 -- ${asked}${retired ? `, then kg change evidence retire ${x.rec.id} --reason TEXT` : ''}\n`;
      assert(rr.status === 0 && `${rr.out}\n`.includes(want), `R-4: ${name}, exit 1: rerun names the CI run that is still needed`, `${rr.status} ${text(rr)}`);
    }
  } finally { g.cleanup(); }
}

console.error('\n== R-3, E-5: not green with another exit code; E-17: an older record ==');
{
  const g = await ciPacket('kg-red-ci-notgreen-');
  try {
    const h = head(g);
    const exitRecord = (answer: string, code: number, command = cmd(123)) => { g.env.GH_EXIT = String(code); const x = record(g, answer, command); delete g.env.GH_EXIT; return x; };
    for (const [name, answer, command, code, tail] of [
      ['a red run without --json', 'X main kg-ci - 123', cmd(123, ''), 1, (id: string) => `; ${noResult(id)}`],
      ['a red answer in JSON', one('failure', h), cmd(123), 4, () => '; CI run 123 ended failure'],
      ['success with exit code 1', one('success', h), cmd(123), 1, () => ''],
    ] as [string, string, string[], number, (id: string) => string][]) {
      retireCi(g);
      const x = exitRecord(answer, code, command);
      const reason = `run ${x.rec.id} exited ${code}${tail(x.rec.id)}`;
      assert(x.r.status === code && lastLine(x.r) === `kg change evidence: ${x.rec.id} ${NO_PROOF}: ${reason}`, `E-5: ${name}: the reason line, the program's own exit code`, `${x.r.status} ${lastLine(x.r)}`);
      assert(lineOfRecord(g, x.rec.id).includes(` failed: ${reason}: `), `E-5: ${name}: show prints the reason`, show(g));
    }
    const listed = g.kg(['change', 'evidence', 'rerun', '--packet', g.id]);
    assert(listed.status === 0 && `${listed.out}\n`.includes('-- gh run view <run id> --exit-status --json headSha,conclusion\n'), 'E-5: success with exit code 1: rerun prints the CI line with the recorded command', text(listed));

    // E-18: lint asks for a problem line that names each failed run; that is no red-first test for a CI proof
    retireCi(g);
    const namedCi = exitRecord('X main kg-ci - 123', 1, cmd(123, ''));
    const namedTest = record(g, '', ['node', '-e', 'process.exit(1)']);
    const todo = join(g.dir, 'TODO.md');
    const before = readFileSync(todo, 'utf-8');
    const after = `${before.trimEnd()}\n- [PB-1] run ${namedCi.rec.id} was red, and run ${namedTest.rec.id} failed, because of a broken test\n`;
    assert(/\n## Problems\n(\s*\n)?- \[PB-1\]/.test(after), 'setup: the problem line stands under Problems (both)', after);
    writeFileSync(todo, after);
    const rrNamed = g.kg(['change', 'evidence', 'rerun', '--packet', g.id]);
    assert(rrNamed.status === 0 && rrNamed.out.includes(`then kg change evidence retire ${namedCi.rec.id} --reason TEXT`), 'E-18: a red CI proof a problem line names: rerun prints its CI line', `${rrNamed.status} ${text(rrNamed)}`);
    assert(!rrNamed.out.includes('rerun EV-2: node'), 'E-18: a failed test run named there is left alone (both)', text(rrNamed));
    writeFileSync(todo, before);
    retire(g, namedTest.rec.id);

    // a record without the field: the released kg wrote none
    retireCi(g);
    const seed = record(g, one('success', h), ['gh', '-R', 'o/r', 'run', 'view', '1', ...FLAGS]).rec;
    retire(g, seed.id);
    const olderRecord = (exit_code: number): string => {
      const old = { ...seed, exit_code, started_at: '2026-12-01T00:00:00.000Z' } as Record<string, unknown>;
      delete old.ci_conclusion;
      old.id = recordId(old);
      writeFileSync(join(g.dir, 'runs', `${old.id}.json`), JSON.stringify(old));
      return old.id as string;
    };
    const failedOld = olderRecord(1);
    const kept = g.kg(['change', 'evidence', 'rerun', '--packet', g.id]);
    assert(!kept.out.includes('CI run: needs') && lineOfRecord(g, failedOld).includes(`failed: run ${failedOld} exited 1: `), 'R-4: a record without the field stays as it is in show and rerun (both)', `${text(kept)} ${show(g)}`);
    retire(g, failedOld);
    const older = olderRecord(0);
    assert(rowPasses(g), 'E-17: the older record proves its row (both)', show(g));
    const red = record(g, one('failure', h), ['gh', '-R', 'o/r', 'run', 'view', '2', ...FLAGS]);
    assert(!rowPasses(g) && !lineOfRecord(g, older), 'E-17: a newer red answer of the same command replaces the older record', show(g));
    record(g, one('success', h), ['gh', '-R', 'o/r', 'run', 'view', '3', ...FLAGS]);
    assert(rowPasses(g) && !lineOfRecord(g, red.rec.id), 'E-17: the green one with number 3 proves the row', show(g));
  } finally { g.cleanup(); }
}

console.error('\n== R-6: a record written before this change ==');
{
  // written by the released kg (packet worktree-settings, 2026-12-26), copied as it stands
  const old = JSON.parse('{"schema":"kg-pr-run/1","kind":"run","rows":["EV-8"],"command":"gh run view 51889482967 --exit-status --json headSha,conclusion","exit_code":0,"started_at":"2026-12-26T03:33:54.482Z","duration_ms":1024,"output_sha256":"a2f67cba326451da63ee30bd379baaacd99db9c74b56c2ce807ddc1c8d6525e4","output_bytes":78,"tail":"{\\"conclusion\\":\\"success\\",\\"headSha\\":\\"bcc31955f3da255ed3a3dfe62c994a2228654ddc\\"}","diff_hash":"sha256:4abf45e94d6b856188f642964df1e142483eb13578183784e645715171bdd8ed","head_sha":"bcc31955f3da255ed3a3dfe62c994a2228654ddc","dirty":false,"kg_version":"1.0.0","ci_head_sha":"bcc31955f3da255ed3a3dfe62c994a2228654ddc","id":"r-d53572b4"}') as RunRecord;
  assert(recordId(old as unknown as Record<string, unknown>) === 'r-d53572b4', 'AC-5: the id stands (both)', recordId(old as unknown as Record<string, unknown>));
  const j = proofState(old, old.diff_hash, old.head_sha);
  assert(j.state === 'ok' && j.reason === '', 'AC-5: the judgement stands (both)', JSON.stringify(j));
}

console.error('\n== R-7: the umbrella check U8 ==');
{
  const fx = makePrProject({ prefix: 'kg-red-ci-cov-' });
  try {
    const chunks = join(fx.kgDir, 'sync', 'chunks');
    mkdirSync(chunks, { recursive: true });
    const put = (ref: string, status: string, tags: string[] = [], blocked: string[] = []): void =>
      writeFileSync(join(chunks, `${ref.replace(/\//g, '_')}.json`), JSON.stringify({ sync_id: `b-${ref}`, category: 'issue', summary: ref, content: 'T\n\nbody', tags, issue_ref: ref, issue_status: status, blocked_by: blocked, lifecycle: 'active' }));
    put('knowle-aaaaaaa', 'closed'); put('knowle-aaaaaaa/pkt/T-1.1', 'closed', ['pr-step']);
    put('knowle-umbrell', 'open', [], ['knowle-aaaaaaa']);
    writeFileSync(join(fx.root, 'a.txt'), 'a');
    const sha = gitc(fx.root, 'rev-parse', commitAll(fx.root, 'feat: a\n\nWhy: x\n\nRefs: knowle-aaaaaaa\nCo-Authored-By: Claude <noreply@anthropic.com>'));
    const short = sha.slice(0, 7);
    const table = '| # | item | by | verdict | proof |\n|---|---|---|---|---|\n| 1 | one | knowle-aaaaaaa | fixed | #1 |\n';
    const u8 = (ci: string) => checkCoverage({ project: fx.project(), umbrella: 'knowle-umbrell', table, commit: sha, ci, decisions: [] }).problems.filter(p => p.startsWith('U8 '));
    const refused = (ci: string, reason: string, name: string): void => {
      const p = u8(ci);
      assert(p.length === 1 && p[0].includes(reason) && p[0].endsWith(`| fix: capture the green CI run of ${short}`), name, p.join('; ') || 'no U8 problem');
    };
    refused(one('failure', sha), 'the captured CI run ended failure', 'R-7: a red answer is refused');
    refused(one('', sha), 'the captured CI run has not finished', 'R-7: an unfinished answer is refused');
    refused(`{"headSha":"${sha}"}`, 'the capture names no result of the CI run', 'R-7: an answer with no result is refused');
    refused(`$ gh run view 1\n{\n  "conclusion": "failure",\n  "headSha": "${sha}"\n}\n`, 'the captured CI run ended failure', 'E-10: a red answer over several lines');
    refused(`${one('success', sha)}\n${one('cancelled', sha)}\n`, 'the captured CI run ended cancelled', 'E-12: two answers, the second red');
    assert(u8(one('success', sha)).length === 0, 'R-7: a green answer passes (both)', u8(one('success', sha)).join('; '));
    assert(u8(`suite passed for ${short}\n`).length === 0, 'R-7: a text in another form passes (both)');
    assert(u8(`[${one('failure', sha)}]`).length === 0, 'R-7: a JSON list passes (both)', u8(`[${one('failure', sha)}]`).join('; '));
    for (const [name, shape] of SHAPES) {
      refused(shape('failure', sha), 'the captured CI run ended failure', `E-14: U8, ${name}: red is refused`);
      assert(u8(shape('success', sha)).length === 0, `E-14: U8, ${name}: green passes`, u8(shape('success', sha)).join('; '));
    }
    assert(u8(`runs:\n[\n${one('failure', sha)}\n]`).length === 0, 'E-16: U8, a list below a line of text is no answer', u8(`runs:\n[\n${one('failure', sha)}\n]`).join('; '));
    const elsewhere = u8(one('failure', '0'.repeat(40)));
    assert(elsewhere.length === 1 && elsewhere[0].includes("does not hold the commit's first 7 characters"), 'R-7: no commit in the capture: only that problem (both)', elsewhere.join('; '));
  } finally { fx.cleanup(); }
}

console.error('\n== R-8: the docs ==');
for (const doc of ['.claude/rules/pr-flow.md', 'docs/cli.md', 'docs/testing.md', 'docs/key-files.md']) {
  const lines = readFileSync(join(ROOT, doc), 'utf-8').split('\n');
  assert(lines.some(l => l.includes('ci_conclusion') && l.includes('success')) && lines.some(l => l.includes('red-ci-test')), `R-8: ${doc} names the result success, ci_conclusion and the test`);
}

console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
