#!/usr/bin/env npx tsx
/**
 * kg's side of a CI proof made through the marker line (packet ci-proof). Part `A`: the record and its judgement (R-6 to
 * R-9, R-11), with a fixture packet whose proof command is a committed script that prints what a case needs. Part `B`: the
 * added text of the kg-work guide and the docs (R-10, R-12). Needs `npm run build`.
 * Usage: npx tsx scripts/ci-marker-test.ts [A|B]
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { makeGoodPacketCopy, withRefs, type GoodPacket } from './fixtures/pr-fixture.js';
import { commitAll, gitc } from './fixtures/pr-git.js';
import { runValidate } from '../src/pr/validate.js';
import { writeExe } from './fixtures/exe.js';
import { answer } from './fixtures/validation-answer.js';
import { directStatus, loadLedger, proofState, recordId, RUNS_DIR, type RunRecord } from '../src/pr/evidence.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PART = process.argv[2];
const FAKE = join(ROOT, 'scripts', 'fixtures', 'fake-runner.mjs');

/** Two records as the released kg wrote them (scripts/fixtures/checker-cases/switch-clean/runs): with and without `ci_head_sha`. */
const OLD_CI = {
  "schema": "kg-pr-run/1",
  "kind": "run",
  "rows": [
    "EV-12"
  ],
  "command": "gh run view 51687625226 --exit-status --json headSha,conclusion",
  "exit_code": 0,
  "started_at": "2026-12-24T23:53:30.920Z",
  "duration_ms": 1076,
  "output_sha256": "972755581b4a04ca26844f55f863a2fdb279435746587b1ca81a39dca323983b",
  "output_bytes": 78,
  "tail": "{\"conclusion\":\"success\",\"headSha\":\"a6b469fcfe2688bf171f9df6b10b9c4a806cac0c\"}",
  "diff_hash": "sha256:76887d0a6d372b289decb87fd04202a1ba9f5d7c0f7e342adbc08954c2491ae1",
  "head_sha": "a6b469fcfe2688bf171f9df6b10b9c4a806cac0c",
  "dirty": false,
  "kg_version": "1.0.0",
  "ci_head_sha": "a6b469fcfe2688bf171f9df6b10b9c4a806cac0c",
  "id": "r-075fae7a"
};
const OLD_RUN = {
  "schema": "kg-pr-run/1",
  "kind": "run",
  "rows": [
    "EV-4"
  ],
  "command": "bash scripts/run-suite-parallel.sh scripts/release-test.ts",
  "exit_code": 0,
  "started_at": "2026-12-24T23:28:29.497Z",
  "duration_ms": 68013,
  "output_sha256": "d037f69f15ee2a08d5f950d969cb85e7394ee2251960160f9789263701c09604",
  "output_bytes": 78,
  "tail": "logs: $TMPDIR//kg-suite.SoA5N7\nPASS scripts/release-test.ts 64s 33/0\nWALL 68s",
  "diff_hash": "sha256:76887d0a6d372b289decb87fd04202a1ba9f5d7c0f7e342adbc08954c2491ae1",
  "head_sha": "a6b469fcfe2688bf171f9df6b10b9c4a806cac0c",
  "dirty": false,
  "kg_version": "1.0.0",
  "id": "r-5b0198f3"
};

const text = (r: { out: string; errOut: string }) => `${r.out}\n${r.errOut}`;
const head = (g: GoodPacket) => gitc(g.root, 'rev-parse', 'HEAD').trim();
const lint = (g: GoodPacket) => g.kg(['change', 'lint', '--complete', '--packet', g.id]);
/** The lint lines about row `id` that say it is not proven: E2 (out of date), E3 (failed) and E7 (no proof). */
const faults = (g: GoodPacket, id = 'EV-2') => lint(g).out.split('\n').filter(l => /\bE[237]\b/.test(l) && new RegExp(`\\b${id}\\b`).test(l));
const newest = (g: GoodPacket) => loadLedger(g.dir).records.at(-1) as RunRecord;
const marker = (sha: string, run = '42') => `ci-run: ${run} ${sha}`;

/** A good packet whose proof command `sh ci.sh` prints `$CI_OUT` (printf %b), exits `$CI_EXIT` and notes each call. `rows` have no older proof. */
async function packet(rows = ['EV-2']): Promise<GoodPacket> {
  const g = await makeGoodPacketCopy({ prefix: 'kg-cim-' });
  writeFileSync(join(g.root, 'ci.sh'), 'echo call >> "$CI_CALLS"\nprintf "%b" "$CI_OUT"\nexit "${CI_EXIT:-0}"\n');
  commitAll(g.root, withRefs('the proof script', g.beadRef));
  g.env.CI_CALLS = join(g.repo.tmp, 'calls');
  for (const r of loadLedger(g.dir).records.filter(x => x.rows.some(i => rows.includes(i)))) g.kg(['change', 'evidence', 'retire', r.id, '--reason', 'ci-marker test', '--packet', g.id]);
  const others = ['EV-2', 'EV-4', 'EV-5'].filter(i => !rows.includes(i)); // the retired record also proved these
  await g.capture(others, ['make', 'gate']);
  return g;
}
const calls = (g: GoodPacket) => (existsSync(g.env.CI_CALLS as string) ? readFileSync(g.env.CI_CALLS as string, 'utf-8').split('\n').filter(Boolean).length : 0);
function capture(g: GoodPacket, out: string, o: { exit?: number; rows?: string; old?: boolean } = {}) {
  g.env.CI_OUT = out;
  g.env.CI_EXIT = String(o.exit ?? 0);
  return g.kg(['change', 'evidence', 'run', '--row', o.rows ?? 'EV-2', '--packet', g.id, ...(o.old ? ['--old-code'] : []), '--', 'sh', 'ci.sh']);
}
/** `kg change validate` with the fake runner in place of the model; `starts` counts the model runs. */
async function validate(g: GoodPacket) {
  const log = join(g.repo.tmp, 'fake.log');
  const answers = join(g.repo.tmp, 'answers.json');
  const claudeBin = join(g.repo.tmp, 'claudebin');
  writeExe(join(claudeBin, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`);
  const nodeBin = join(g.repo.tmp, 'nodebin');
  mkdirSync(nodeBin, { recursive: true });
  if (!existsSync(join(nodeBin, 'node'))) symlinkSync(process.execPath, join(nodeBin, 'node'));
  writeFileSync(answers, JSON.stringify([answer()]));
  rmSync(log, { force: true });
  const r = await runValidate({ root: g.root, sessionId: '', userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: { PATH: `${claudeBin}:${nodeBin}:/usr/bin:/bin`, FAKE_RUNNER_LOG: log, FAKE_RUNNER_ANSWERS: answers } });
  return { ...r, starts: existsSync(log) ? readFileSync(log, 'utf-8').split('\n').filter(l => l.includes('"argv"')).length : 0 };
}
const rerun = (g: GoodPacket) => g.kg(['change', 'evidence', 'rerun', '--packet', g.id]);
const newCommit = (g: GoodPacket) => { writeFileSync(join(g.root, 'lib', 'more.dart'), '// more\n'); commitAll(g.root, withRefs('more', g.beadRef)); };
/** Move the target by one commit in another file; with `rebase` the branch follows it: the same change hash, another head. */
function moveTarget(g: GoodPacket, rebase: boolean): void {
  const branch = g.branch;
  gitc(g.root, 'checkout', '-q', 'main');
  writeFileSync(join(g.root, 'other.txt'), 'a commit of another change\n');
  gitc(g.root, 'add', 'other.txt');
  gitc(g.root, 'commit', '-q', '-m', 'other change');
  gitc(g.root, 'push', '-q', 'origin', 'main');
  gitc(g.root, 'checkout', '-q', branch);
  if (rebase) gitc(g.root, 'rebase', '-q', 'main');
}

async function partA(): Promise<void> {
  console.error('\n== R-6: the form of the marker ==');
  {
    const g = await packet();
    try {
      const h = head(g);
      const forms: [string, string, string | null][] = [
        ['the exact line', `${marker(h)}\nPASS x\n`, '42'],
        ['a carriage return at its end', `${marker(h)}\r\nPASS x\r\n`, '42'],
        ['E-9: on a later line', `test output\n${marker(h)}\nmore\n`, null],
        ['a short commit', `${marker(h.slice(0, 7))}\n`, null],
        ['an upper-case commit', `${marker(h.toUpperCase())}\n`, null],
        ['more text on the line', `${marker(h)} green\n`, null],
        ['no output', '', null],
      ];
      for (const [name, out, run] of forms) {
        const r = capture(g, out);
        const rec = newest(g);
        const ok = run ? rec.ci_run === run && rec.ci_head_sha === h : !('ci_run' in rec) && !('ci_head_sha' in rec);
        assert(r.status === 0 && ok, `R-6: ${name}: ${run ? 'a CI proof' : 'an ordinary run, neither field'}`, `${text(r)} ${JSON.stringify(rec)}`);
      }
    } finally { g.cleanup(); }
  }

  console.error('\n== R-7: a marker proof is judged like the gh run view one ==');
  {
    const g = await packet();
    try {
      const h1 = head(g);
      capture(g, `${marker(h1)}\n`);
      const first = newest(g).id;
      await g.resync();
      assert(faults(g).length === 0 && directStatus([newest(g)], newest(g).diff_hash) === 'pass', 'R-7: proven at its commit', lint(g).out);
      moveTarget(g, false);
      await g.resync();
      assert(faults(g).length === 0, 'E-12: the target moves and the head stays: still proven', faults(g).join('\n'));
      newCommit(g);
      const h2 = head(g);
      // no resync here: E2 judges a row the evidence file still shows as pass (the same as for a `gh run view` proof)
      const want = `CI run 42 tested ${h1.slice(0, 7)}; the head is now ${h2.slice(0, 7)}`;
      assert(lint(g).out.includes(want), 'R-7: a new commit: lint names the run and both commits', lint(g).out);
      const before = calls(g);
      const r = rerun(g);
      const line = `EV-2 CI run: needs a CI run of ${h2.slice(0, 7)} (push it first if it is not pushed), then kg change evidence run --row EV-2 -- sh ci.sh; or run the test here and kg change evidence retire ${first} --reason TEXT`;
      assert(r.status === 0 && text(r).includes(line) && calls(g) === before, 'R-8: rerun prints the CI line, exits 0 and does not start the command', `${r.status} ${text(r)}`);
      const v = await validate(g);
      const stop = `EV-2: CI run 42 tested ${h1.slice(0, 7)}; the head is now ${h2.slice(0, 7)}`;
      assert(v.exitCode === 2 && v.starts === 0 && v.lines.some(x => x.includes(stop) && x.includes('kg change evidence run --row EV-2 -- sh ci.sh,')), 'R-7: validate stops for a row whose text names no gh run view, naming the recorded command', `${v.exitCode} ${v.starts} ${v.lines.join('; ')}`);
      capture(g, `${marker(h2, '43')}\n`);
      await g.resync();
      assert(faults(g).length === 0, 'E-8: the same command recorded for the new head replaces the older proof', faults(g).join('\n'));
    } finally { g.cleanup(); }
    const b = await packet();
    try {
      const h1 = head(b);
      capture(b, `${marker(h1)}\n`);
      const hash = newest(b).diff_hash;
      moveTarget(b, true);
      const h2 = head(b);
      await b.resync();
      assert(proofState(newest(b), hash).state === 'ok' && faults(b).some(l => l.includes(`CI run 42 tested ${h1.slice(0, 7)}; the head is now ${h2.slice(0, 7)}`)), 'R-7: a rebase with the same change hash: out of date all the same', faults(b).join('\n'));
      capture(b, `${marker(h1)}\n`);
      await b.resync();
      const reason = proofState(newest(b), newest(b).diff_hash).reason;
      assert(reason === `CI run 42 is for commit ${h1.slice(0, 7)}, recorded at ${h2.slice(0, 7)}` && faults(b).length > 0, 'R-7: a marker for another commit than the recording head: not proven, both named', `${reason} ${faults(b).join('\n')}`);
      capture(b, `${marker(h2)}\n`, { exit: 1 });
      await b.resync();
      assert(newest(b).ci_run === '42' && directStatus([newest(b)], newest(b).diff_hash) === 'fail' && faults(b).length > 0, 'E-7: the marker with exit 1: failed', faults(b).join('\n'));
    } finally { b.cleanup(); }
  }

  console.error('\n== R-7: validate names the command rerun names ==');
  const ASK = 'gh run view <run id> --exit-status --json headSha,conclusion';
  for (const [name, json, command, named, older] of [
    ['the plain command', '{"headSha":"$GH_SHA","conclusion":"success"}', ['gh', 'run', 'view', '42', '--json', 'headSha,conclusion'], 'gh run view <run id> --json headSha,conclusion'],
    ['an answer with no result', '{"headSha":"$GH_SHA"}', ['gh', 'run', 'view', '42', '--json', 'headSha'], ASK],
    ['a command of an attempt', '{"headSha":"$GH_SHA","conclusion":"success"}', ['gh', 'run', 'view', '42', '--attempt', '1', '--exit-status', '--json', 'headSha,conclusion'], ASK],
    ['a command of a job', '{"headSha":"$GH_SHA","conclusion":"success"}', ['gh', 'run', 'view', '--job', '7', '--exit-status', '--json', 'headSha,conclusion'], ASK],
    ['an older record, without ci_conclusion, of a job', '{"headSha":"$GH_SHA","conclusion":"success"}', ['gh', 'run', 'view', '--job', '7', '--json', 'headSha'], 'gh run view --job 7 --json headSha', true],
  ] as [string, string, string[], string, boolean?][]) {
    const g = await packet();
    try {
      const bin = join(g.repo.tmp, 'ghbin');
      writeExe(join(bin, 'gh'), `#!/bin/sh\necho "${json.replace(/"/g, '\\"')}"\n`);
      g.env.PATH = `${bin}:${process.env.PATH}`;
      g.env.GH_SHA = head(g);
      g.kg(['change', 'evidence', 'run', '--row', 'EV-2', '--packet', g.id, '--', ...command]);
      if (older) {
        // the record as the kg of before the field wrote it: without it, under its own id
        const { id, ci_conclusion: _drop, ...rest } = newest(g) as RunRecord & { ci_conclusion?: string | null };
        rmSync(join(g.dir, RUNS_DIR, `${id}.json`));
        const old = { ...rest, id: recordId(rest) };
        writeFileSync(join(g.dir, RUNS_DIR, `${old.id}.json`), `${JSON.stringify(old, null, 2)}\n`);
      }
      newCommit(g);
      const ask = `kg change evidence run --row EV-2 -- ${named}`;
      const v = await validate(g);
      const r = rerun(g);
      assert(v.exitCode === 2 && v.lines.some(x => x.includes(`${ask},`)) && text(r).includes(ask), `R-7: ${name}: validate and rerun name ${named}`, `${v.lines.join('; ')} | ${text(r)}`);
    } finally { g.cleanup(); }
  }
  {
    const g = await packet();
    try {
      capture(g, `${marker(head(g))}\n`);
      newCommit(g);
      await g.resync();
      assert(faults(g).some(l => l.includes('not proven')) && text(rerun(g)).includes(`EV-2 CI run: needs a CI run of ${head(g).slice(0, 7)}`), 'R-7: after a sync lint says not proven and rerun names the commit', faults(g).join('\n'));
    } finally { g.cleanup(); }
  }

  console.error('\n== R-6, R-8: gh run view keeps its own reading; a rebase with the same change ==');
  for (const exit of [0, 1]) {
    const g = await packet();
    try {
      capture(g, `${marker(head(g))}\n`, { exit });
      const hash = newest(g).diff_hash;
      const id = newest(g).id;
      moveTarget(g, true);
      await g.resync();
      const before = calls(g);
      const r = rerun(g);
      const line = `EV-2 CI run: needs a CI run of ${head(g).slice(0, 7)} (push it first if it is not pushed), then kg change evidence run --row EV-2 -- sh ci.sh; or run the test here and kg change evidence retire ${id} --reason TEXT`;
      assert(!!hash && text(r).includes(line) && calls(g) === before, `R-8: a marker proof with exit ${exit} after a rebase with the same change: rerun prints its line`, `${r.status} ${text(r)}`);
    } finally { g.cleanup(); }
  }
  {
    const g = await packet();
    try {
      const bin = join(g.repo.tmp, 'ghbin');
      writeExe(join(bin, 'gh'), `#!/bin/sh\necho "ci-run: 42 $GH_SHA"\n`);
      g.env.PATH = `${bin}:${process.env.PATH}`;
      g.env.GH_SHA = head(g);
      g.kg(['change', 'evidence', 'run', '--row', 'EV-2', '--packet', g.id, '--', 'gh', 'run', 'view', '42']);
      assert(!('ci_run' in newest(g)) && !('ci_head_sha' in newest(g)), 'R-6: the marker printed by gh run view is not read', JSON.stringify(newest(g)));
    } finally { g.cleanup(); }
  }

  console.error('\n== R-8: two rows, and a marker in the middle ==');
  {
    const g = await packet(['EV-2', 'EV-5']);
    try {
      capture(g, `${marker(head(g))}\n`, { rows: 'EV-2,EV-5' });
      const id = newest(g).id;
      newCommit(g);
      const h2 = head(g);
      const before = calls(g);
      const r = rerun(g);
      const line = (row: string) => `${row} CI run: needs a CI run of ${h2.slice(0, 7)} (push it first if it is not pushed), then kg change evidence run --row ${row} -- sh ci.sh; or run the test here and kg change evidence retire ${id} --reason TEXT`;
      assert(r.status === 0 && text(r).includes(line('EV-2')) && text(r).includes(line('EV-5')) && calls(g) === before, 'E-13: one line for each of the two rows', `${r.status} ${text(r)}`);
    } finally { g.cleanup(); }
    const m = await packet();
    try {
      capture(m, `test output\n${marker(head(m))}\n`);
      newCommit(m);
      const before = calls(m);
      const r = rerun(m);
      assert(calls(m) === before + 1 && !text(r).includes('CI run: needs'), 'E-9: a marker in the middle: rerun repeats the command', `${r.status} ${text(r)}`);
    } finally { m.cleanup(); }
  }

  console.error('\n== R-8: a failed marker proof a problem line names ==');
  {
    const g = await packet();
    try {
      capture(g, `${marker(head(g))}\n`, { exit: 1 });
      const id = newest(g).id;
      const todo = join(g.dir, 'TODO.md');
      writeFileSync(todo, `${readFileSync(todo, 'utf-8').trimEnd()}\n- [PB-1] run ${id} was red because of a broken script\n`);
      newCommit(g);
      const before = calls(g);
      const r = rerun(g);
      assert(text(r).includes(`EV-2 CI run: needs a CI run of ${head(g).slice(0, 7)}`) && text(r).includes(`retire ${id} --reason TEXT`) && calls(g) === before, 'R-8: rerun still prints its CI line', `${r.status} ${text(r)}`);
    } finally { g.cleanup(); }
  }

  console.error('\n== R-8: the test run here instead ==');
  {
    const g = await packet();
    try {
      capture(g, `${marker(head(g))}\n`);
      const id = newest(g).id;
      newCommit(g);
      await g.capture(['EV-2'], ['make', 'gate']);
      await g.resync();
      assert(faults(g).length > 0, 'E-15: the older script proof still keeps the row unproven', lint(g).out);
      g.kg(['change', 'evidence', 'retire', id, '--reason', 'run here', '--packet', g.id]);
      await g.resync();
      assert(faults(g).length === 0, 'E-15: retired as the line says: proven', faults(g).join('\n'));
    } finally { g.cleanup(); }
  }

  console.error('\n== R-9: a refusal proves nothing ==');
  {
    const g = await packet();
    try {
      for (const [name, out, o] of [
        ['a refusal', 'commit 1234567: no CI run\n', { exit: 126 }],
        ['a refusal recorded as old-code proof', 'commit 1234567: no CI run\n', { exit: 126, old: true }],
        ['a success recorded as old-code proof', `${marker(head(g))}\n`, { old: true }],
      ] as [string, string, { exit?: number; old?: boolean }][]) {
        for (const r of loadLedger(g.dir).records.filter(x => x.rows.includes('EV-2'))) g.kg(['change', 'evidence', 'retire', r.id, '--reason', 'next case', '--packet', g.id]);
        capture(g, out, o);
        await g.resync();
        assert(newest(g).rows.includes('EV-2') && faults(g).length > 0, `R-9: ${name}: the row is not proven`, `${JSON.stringify(newest(g))} ${lint(g).out}`);
      }
    } finally { g.cleanup(); }
  }

  {
    const g = await packet();
    try {
      capture(g, `${marker(head(g))}\n`, { exit: 1, old: true });
      const rec = newest(g);
      assert(rec.ci_run === '42' && proofState(rec, rec.diff_hash).state === 'failed', 'R-7: the marker with exit 1 recorded as old-code proof: failed', JSON.stringify(proofState(rec, rec.diff_hash)));
    } finally { g.cleanup(); }
  }

  console.error('\n== R-11: records of the released kg ==');
  {
    const dir = mkdtempSync(join(tmpdir(), 'kg-cim-old-'));
    try {
      mkdirSync(join(dir, RUNS_DIR));
      for (const r of [OLD_CI, OLD_RUN]) writeFileSync(join(dir, RUNS_DIR, `${r.id}.json`), `${JSON.stringify(r, null, 2)}\n`);
      const ledger = loadLedger(dir);
      const [run, ci] = [OLD_RUN, OLD_CI].map(o => ledger.records.find(r => r.id === o.id) as RunRecord);
      assert(ledger.bad.length === 0 && !!run && !!ci && recordId(ci) === 'r-075fae7a' && recordId(run) === 'r-5b0198f3' && !('ci_run' in ci) && !('ci_run' in run), 'R-11: both are read with the same ids, and no new field', JSON.stringify(ledger));
      const other = 'f'.repeat(40);
      assert(proofState(ci, ci.diff_hash, ci.head_sha).state === 'ok' && proofState(ci, ci.diff_hash, other).reason === `CI run 51687625226 tested a6b469f; the head is now ${other.slice(0, 7)}`, 'R-11: the CI record: ok at its commit, out of date at another, its run number from the command', proofState(ci, ci.diff_hash, other).reason);
      assert(proofState(run, run.diff_hash, other).state === 'ok' && proofState(run, `sha256:${'b'.repeat(64)}`).state === 'stale', 'R-11: the plain record: judged by the diff hash only');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
}

function partB(): void {
  console.error('\n== R-10: the guide ==');
  const read = (f: string) => readFileSync(join(ROOT, f), 'utf-8');
  const skill = read('skills/kg-work/SKILL.md');
  const from = skill.indexOf(' A row that only says a test passes');
  const end = 'is fixed first.';
  const added = skill.slice(from, skill.indexOf(end, from) + end.length);
  const block6 = skill.split('\n').find(l => l.startsWith('6. ')) ?? '';
  assert(from > 0 && block6.includes(added), 'R-10: the text is part of block 6', block6);
  assert(added.length <= 400, 'R-10: at most 400 added characters', String(added.length));
  const points = ['only says a test passes', 'build server run of the pushed commit', 'has a script for it', '`ci-run: <run number> <full commit>`', 'while that commit is the head', 'Run the script alone first', 'A test the server skipped is run here', 'failed and then passed is fixed first'];
  assert(points.every(p => added.includes(p)), 'R-10: each point is there', points.filter(p => !added.includes(p)).join(' | '));
  assert(!/github|gitlab|bitbucket|actions|\bgh\b|\bglab\b/i.test(added), 'R-10: it names no code host', added);
  assert(read('.claude/skills/kg-work/SKILL.md') === skill, 'R-10: the installed copy is the same file');
  // the kg-work file of the newest release (env/live, 149e4c88), so `kg init` updates an unchanged installed copy instead of keeping it as edited
  const manifest = JSON.parse(read('artifacts.json')) as Record<string, unknown>;
  const entry = Object.values(manifest).flat().find(e => typeof e === 'object' && !!e && (e as { source?: string }).source === 'skills/kg-work/SKILL.md') as { previous?: string[] } | undefined;
  assert(!!entry?.previous?.includes('5ad880d9e4eb'), 'R-10: the previous list of kg-work holds the released file\'s hash', JSON.stringify(entry?.previous));

  console.error('\n== R-12: the docs ==');
  const lines = (f: string) => read(f).split('\n').filter(l => /ci-proof|ci-run/.test(l)).join('\n');
  for (const f of ['docs/testing.md', 'docs/key-files.md', 'docs/cli.md', '.claude/rules/pr-flow.md']) {
    const missing = ['scripts/ci-proof.ts', 'GitHub', 'ci-run: <run number> <full commit>', '126', 'run here', 'flaky'].filter(p => !lines(f).includes(p));
    assert(missing.length === 0, `R-12: ${f} names the script, the host, the marker, the code and when to run here`, missing.join(' | '));
  }
}

if (PART !== 'B') await partA();
if (PART !== 'A') partB();

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
