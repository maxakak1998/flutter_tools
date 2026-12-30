#!/usr/bin/env npx tsx
/**
 * Evidence friction (Epic knowle-li625md, packet evidence-friction): `--row` takes evidence row ids only, a CI proof must belong
 * to the commit it proves and a newer one replaces the older, rerun does not replay a CI run, the re-attach line names its /tmp
 * file, the test result says why old-code proofs count, and a documentation-only commit still makes proofs stale.
 * The red cases fail on the rule they check before the fix; the guard cases (E-3, E-5, E-6, E-8, E-11 second half, E-12) pass on both codes.
 * A stand-in `gh` first on PATH prints a chosen `headSha` and notes each call in a file. Needs `npm run build`.
 * Usage: npx tsx scripts/pr-evidence-friction-test.ts
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { makeGoodPacketCopy, withRefs, type GoodPacket } from './fixtures/pr-fixture.js';
import { commitAll, gitc } from './fixtures/pr-git.js';
import { writeExe } from './fixtures/exe.js';
import { directStatus, latestProofs, loadLedger, proofState, recordId, renderTestResultBody, type RunRecord } from '../src/pr/evidence.js';
import { diffHash } from '../src/pr/diff-hash.js';
import { getSetting } from '../src/pr/settings.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CI = 'gh run view 123 --exit-status --json headSha,conclusion';
const OTHER = 'd'.repeat(40);
const OLD = 'sha256:' + 'a'.repeat(64);
const NOW = 'sha256:' + 'b'.repeat(64);
const text = (r: { out: string; errOut: string }) => `${r.out}\n${r.errOut}`;
const runs = (g: GoodPacket) => loadLedger(g.dir).records;
const own = (g: GoodPacket, body: string) => { writeFileSync(join(g.root, 'lib', 'export.dart'), body); commitAll(g.root, withRefs('own line', g.beadRef)); };
const head = (g: GoodPacket) => gitc(g.root, 'rev-parse', 'HEAD').trim();
const put = (g: GoodPacket, r: RunRecord) => writeFileSync(join(g.dir, 'runs', `${r.id}.json`), `${JSON.stringify(r, null, 2)}\n`);

let tick = 0;
/** A record as `evidence run` writes it, with its real id (X3). */
function rec(over: Record<string, unknown>): RunRecord {
  const base: Record<string, unknown> = {
    schema: 'kg-pr-run/1', kind: 'run', rows: ['EV-4'], command: 'make gate', exit_code: 0,
    started_at: `2026-12-22T10:00:${String(10 + tick++).padStart(2, '0')}.000Z`, duration_ms: 5, output_sha256: 'e'.repeat(64), output_bytes: 3, tail: 'x',
    diff_hash: OLD, head_sha: 'c'.repeat(40), dirty: false, kg_version: 'test', ...over,
  };
  base.id = recordId(base);
  return base as unknown as RunRecord;
}

/** A packet whose PATH starts with a stand-in `gh`: it prints `GH_SHA` (or no headSha when GH_NOSHA is set) and notes each call. */
async function ghPacket(): Promise<{ g: GoodPacket; calls: () => string }> {
  const g = await makeGoodPacketCopy();
  const bin = join(g.repo.tmp, 'bin');
  mkdirSync(bin, { recursive: true });
  const calls = join(g.repo.tmp, 'gh-calls.txt');
  writeExe(join(bin, 'gh'), '#!/bin/sh\n[ -n "$GH_CALLS" ] && echo "$@" >> "$GH_CALLS"\nif [ -n "$GH_NOSHA" ]; then echo \'{"conclusion":"success"}\'; else echo "{\\"conclusion\\":\\"success\\",\\"headSha\\":\\"$GH_SHA\\"}"; fi\n');
  g.env.PATH = `${bin}:${process.env.PATH}`;
  g.env.GH_CALLS = calls;
  g.env.GH_SHA = OTHER;
  delete g.env.GH_NOSHA;
  return { g, calls: () => (existsSync(calls) ? readFileSync(calls, 'utf-8') : '') };
}
const hashNow = (g: GoodPacket): string => diffHash(g.root, String(getSetting(g.settings(), 'pr.remote')), g.target).hash;

console.error('\n== --row refuses ids that are not evidence rows (R-1) ==');
{
  const g = await makeGoodPacketCopy();
  try {
    const n0 = runs(g).length;
    const r = g.kg(['pr', 'evidence', 'run', '--row', 'EV-1,R-3', '--packet', g.id, '--', 'make', 'gate', 'X=1']);
    assert(r.status === 2 && text(r).includes('R-3 is a requirement, proven through EV-1 | fix: --row EV-1') && runs(g).length === n0, 'E-1: run refuses a requirement id with the fix line, exit 2, nothing recorded', `${r.status} ${text(r)}`);
    const cap = join(g.repo.tmp, 'cap.txt'); writeFileSync(cap, 'a capture\n');
    const a = g.kg(['pr', 'evidence', 'attach', '--row', 'EV-1,R-3', '--steps', 'open it', '--packet', g.id, cap]);
    assert(a.status === 2 && text(a).includes('R-3 is a requirement, proven through EV-1 | fix: --row EV-1') && runs(g).length === n0, 'E-1: attach refuses it the same way', `${a.status} ${text(a)}`);
    const m = g.kg(['pr', 'evidence', 'manual', '--row', 'EV-1,R-3', '--packet', g.id]);
    assert(m.status === 2 && text(m).includes('R-3 is a requirement, proven through EV-1 | fix: --row EV-1'), 'E-1: manual without a terminal refuses it the same way', `${m.status} ${text(m)}`);
    const mOk = g.kg(['pr', 'evidence', 'manual', '--row', 'EV-1', '--packet', g.id]);
    assert(mOk.status === 2 && text(mOk).includes('needs a terminal'), 'E-1: manual with a valid row still gets the terminal refusal', `${mOk.status} ${text(mOk)}`);

    for (const id of ['EV-99', 'R-9']) {
      const x = g.kg(['pr', 'evidence', 'run', '--row', id, '--packet', g.id, '--', 'make', 'gate', 'X=2']);
      assert(x.status === 2 && text(x).includes(`${id} is not an evidence row of this packet | fix: one of EV-1`) && runs(g).length === n0, `E-2: --row ${id} is refused with the list of evidence rows, nothing recorded`, `${x.status} ${text(x)}`);
    }
    const ok = g.kg(['pr', 'evidence', 'run', '--packet', g.id, '--', 'make', 'gate', 'X=3']);
    assert(ok.status === 0 && runs(g).some(x => x.command === 'make gate X=3' && x.rows.length === 0), 'E-3: run without --row records as today (passes on both codes)', text(ok));
  } finally { g.cleanup(); }
}

console.error('\n== --row answers a task or edge-case id with its proofs (pr-frictions R-3, R-4) ==');
{
  const g = await makeGoodPacketCopy();
  try {
    const edit = (name: string, from: string, to: string): void => {
      const f = join(g.dir, name);
      const t = readFileSync(f, 'utf-8');
      if (!t.includes(from)) throw new Error(`setup: ${name} has no "${from}"`);
      writeFileSync(f, t.replace(from, to));
    };
    // E-4, E-6: tasks with no proof of their own, a requirement with no proof, and an edge case with two proofs
    edit('OUTPUT.md', '(R-4, E-3)', '(R-4, E-3, E-2)');
    edit('OUTPUT.md', '## Edge Cases', '- [ ] [R-6] A requirement nothing proves. (AC-1)\n## Edge Cases');
    edit('TODO.md', '**Definition of Done:** Every evidence item has a run.', [
      '- [ ] [T-4.2] Only a requirement. (R-4)', '- [ ] [T-4.3] Only an edge case. (E-2)', '- [ ] [T-4.4] Both ways. (R-4, E-3)', '- [ ] [T-4.5] No proof behind it. (R-6)',
      '**Definition of Done:** Every evidence item has a run.',
    ].join('\n'));
    const n0 = runs(g).length;
    const ask = (row: string) => g.kg(['pr', 'evidence', 'run', '--row', row, '--packet', g.id, '--', 'make', 'gate', 'X=9']);
    const says = (row: string, line: string, name: string) => {
      const r = ask(row);
      assert(r.status === 2 && text(r).split('\n').some(l => l.endsWith(line)) && runs(g).length === n0, name, `${r.status} ${text(r)}`);
    };
    const KEEP = ' (keep only those this command proves)';
    says('T-4.1', `T-4.1 is a task, proven through EV-1, EV-2, EV-3, EV-4, EV-5 | fix: --row EV-1,EV-2,EV-3,EV-4,EV-5${KEEP}`, 'R-3: a task with several proofs gets them');
    says('T-1.1', 'T-1.1 is a task, proven through EV-1 | fix: --row EV-1', 'R-3, E-5: a task with one proof gets it, without the words in brackets');
    says('E-2', `E-2 is an edge case, proven through EV-2, EV-4 | fix: --row EV-2,EV-4${KEEP}`, 'R-3: an edge case gets the proofs that list it');
    says('T-4.2', `T-4.2 is a task, proven through EV-1, EV-4 | fix: --row EV-1,EV-4${KEEP}`, 'R-3, E-4: a task with only a requirement leads to its proofs');
    says('T-4.3', `T-4.3 is a task, proven through EV-2, EV-4 | fix: --row EV-2,EV-4${KEEP}`, 'R-3, E-4: a task with only an edge case leads to its proofs');
    says('T-4.4', `T-4.4 is a task, proven through EV-1, EV-4 | fix: --row EV-1,EV-4${KEEP}`, 'R-3, E-4: a proof reached both ways is named once');
    says('T-1.1,EV-3', 'T-1.1 is a task, proven through EV-1 | fix: --row EV-1', 'R-3, E-3: T-1.1,EV-3 is answered for the task');
    says('EV-3,E-2', `E-2 is an edge case, proven through EV-2, EV-4 | fix: --row EV-2,EV-4${KEEP}`, 'R-3, E-3: EV-3,E-2 is answered for the edge case');
    const list = 'is not an evidence row of this packet | fix: one of EV-1, EV-2, EV-3, EV-4, EV-5';
    says('T-4.5', `T-4.5 ${list}`, 'R-4, E-6: a task whose requirement has no proof gets the list');
    says('R-6', `R-6 ${list}`, 'R-4: a requirement with no proof gets the list');
    says('T-9.9', `T-9.9 ${list}`, 'R-4: an unknown id gets the list');
    const cap = join(g.repo.tmp, 'cap.txt'); writeFileSync(cap, 'a capture\n');
    const a = g.kg(['pr', 'evidence', 'attach', '--row', 'T-1.1', '--steps', 'open it', '--packet', g.id, cap]);
    assert(a.status === 2 && text(a).includes('T-1.1 is a task, proven through EV-1 | fix: --row EV-1') && runs(g).length === n0, 'R-3: attach answers a task id the same way', `${a.status} ${text(a)}`);
  } finally { g.cleanup(); }
}

console.error('\n== two commands for one proof id (pr-frictions R-5) ==');
{
  const g = await makeGoodPacketCopy();
  try {
    const run = (...argv: string[]) => g.kg(['pr', 'evidence', 'run', '--row', 'EV-4', '--packet', g.id, '--', ...argv]);
    const row = () => latestProofs('EV-4', runs(g));
    run('make', 'gate', 'TEST=a');
    run('make', 'gate', 'TEST=b');
    const two = row().filter(x => x.command === 'make gate TEST=a' || x.command === 'make gate TEST=b');
    assert(two.length === 2 && directStatus(row(), hashNow(g)) === 'pass', 'R-5: two commands give two run records under the id; both passed: pass', JSON.stringify(row().map(x => [x.command, x.exit_code])));
    run('make', 'fail');
    assert(directStatus(row(), hashNow(g)) !== 'pass', 'R-5: one of them failing: not a pass', directStatus(row(), hashNow(g)));
    const HOW = 'one command per run: a proof with two commands takes two runs, or one committed script';
    const none = g.kg(['pr', 'evidence', 'run', '--packet', g.id]);
    assert(none.status === 2 && text(none).includes(HOW), 'R-5: the usage line of evidence run names both ways', text(none));
    const help = g.kg(['pr', 'evidence', '--help']);
    assert(text(help).includes(HOW), 'R-5: the usage line of kg change evidence names both ways', text(help));
  } finally { g.cleanup(); }
}

console.error('\n== a CI proof must belong to its commit (R-2) ==');
{
  const { g, calls } = await ghPacket();
  try {
    const bad = g.kg(['pr', 'evidence', 'run', '--row', 'EV-1', '--packet', g.id, '--', ...CI.split(' ')]);
    const r = runs(g).find(x => x.command === CI) as (RunRecord & { ci_head_sha?: string }) | undefined;
    assert(!!r && r.ci_head_sha === OTHER, 'E-4: the record holds ci_head_sha', `${text(bad)} ${JSON.stringify(r)}`);
    const st = r ? proofState(r, r.diff_hash) : null;
    assert(st?.state === 'failed' && st.reason === `CI run 123 is for commit ${OTHER.slice(0, 7)}, recorded at ${head(g).slice(0, 7)}`, 'E-4: the row is failing with the reason naming both commits', JSON.stringify(st));

    g.env.GH_SHA = head(g);
    g.kg(['pr', 'evidence', 'run', '--row', 'EV-2', '--packet', g.id, '--', 'gh', 'run', 'view', '124', '--exit-status', '--json', 'headSha,conclusion']);
    const good = runs(g).find(x => x.command?.startsWith('gh run view 124'));
    assert(!!good && proofState(good, good.diff_hash).state === 'ok', 'E-5: a headSha equal to HEAD passes (passes on both codes)', JSON.stringify(good));

    g.env.GH_NOSHA = '1';
    g.kg(['pr', 'evidence', 'run', '--row', 'EV-3', '--packet', g.id, '--', 'gh', 'run', 'view', '125', '--exit-status', '--json', 'headSha,conclusion']);
    const none = runs(g).find(x => x.command?.startsWith('gh run view 125'));
    const { id: _id, ...fields } = (none ?? {}) as unknown as Record<string, unknown>; void _id;
    assert(!!none && !('ci_head_sha' in none) && recordId(fields) === none.id && proofState(none, none.diff_hash).state === 'failed' && proofState(none, none.diff_hash).reason.includes('names no commit'), 'E-6: no headSha in the output: no field, own id, and no proof (knowle-imlklpv)', JSON.stringify(none));
    assert(calls().split('\n').filter(Boolean).length === 3, 'setup: the stand-in gh was called once per run', calls());
  } finally { g.cleanup(); }
}

console.error('\n== a newer CI proof replaces the older one (R-3) ==');
{
  const ci = (n: number) => `gh run view ${n} --exit-status --json headSha,conclusion`;
  const stale = rec({ command: ci(111), diff_hash: OLD });
  const cur = rec({ command: ci(222), diff_hash: NOW });
  assert(directStatus(latestProofs('EV-4', [stale, cur]), NOW) === 'pass' && latestProofs('EV-4', [stale, cur]).length === 1, 'E-7: a stale CI proof of run 111 and a current one of run 222: proven with no retire');
  const other = rec({ command: 'gh run view 333 --exit-status --json conclusion', diff_hash: NOW });
  assert(latestProofs('EV-4', [stale, other]).length === 2 && directStatus(latestProofs('EV-4', [stale, other]), NOW) === 'not_proven', 'E-7: a run with other options is another proof, not replaced');
  const a = rec({ command: 'make gate TEST=a', diff_hash: OLD });
  const b = rec({ command: 'make gate TEST=b', diff_hash: NOW });
  assert(directStatus(latestProofs('EV-4', [a, b]), NOW) === 'not_proven', 'E-8: a stale run of one test command next to a current run of another: not proven (passes on both codes)');
}

console.error('\n== rerun does not replay a CI run (R-4) ==');
{
  // E-9: stale CI proofs (with and without a headSha) and a stale test command
  const { g, calls } = await ghPacket();
  try {
    const withSha = rec({ rows: ['EV-1'], command: CI, diff_hash: OLD, ci_head_sha: OTHER });
    const noSha = rec({ rows: ['EV-2'], command: 'gh run view 124 --exit-status --json headSha,conclusion', diff_hash: OLD });
    put(g, withSha); put(g, noSha);
    own(g, 'void exportInvoices() { /* ci one */ }\n');
    const before = runs(g).length;
    const r = g.kg(['pr', 'evidence', 'rerun', '--packet', g.id]);
    const h7 = head(g).slice(0, 7);
    assert(calls() === '' && runs(g).length > before, 'E-9: the stand-in gh is not called, the test commands ran', `${calls()}\n${text(r)}`);
    assert(text(r).includes(`EV-1 CI run: needs a CI run of ${h7} (push it first if it is not pushed), then kg change evidence run --row EV-1 -- gh run view <run id> --exit-status --json headSha,conclusion`), 'E-9: EV-1 gets the CI line naming the current head', text(r));
    assert(text(r).includes(`EV-2 CI run: needs a CI run of ${h7} (push it first if it is not pushed), then kg change evidence run --row EV-2 -- gh run view <run id> --exit-status --json headSha,conclusion`) && r.status === 0, 'E-9: EV-2 gets the same line shape; the CI lines do not fail the rerun, the test commands passed (exit 0)', text(r));
  } finally { g.cleanup(); }
  // E-14: a CI proof at the current diff that failed through a commit mismatch (r-915b17f9)
  const m = await ghPacket();
  try {
    const gate = runs(m.g).find(x => x.command === 'make gate')!;
    put(m.g, rec({ rows: ['EV-1'], command: CI, diff_hash: gate.diff_hash, head_sha: gate.head_sha, ci_head_sha: OTHER, started_at: new Date(Date.now() + 5000).toISOString() }));
    const r = m.g.kg(['pr', 'evidence', 'rerun', '--packet', m.g.id]);
    assert(m.calls() === '' && text(r).includes(`EV-1 CI run: needs a CI run of ${head(m.g).slice(0, 7)} (push it first if it is not pushed), then kg change evidence run --row EV-1 -- gh run view <run id>`) && r.status === 0, 'E-14: a mismatched CI proof at the current diff is not replayed: CI line, exit 0 (only the CI row is left)', `${m.calls()}\n${text(r)}`);
  } finally { m.g.cleanup(); }
  // E-15: a CI proof recorded on a dirty tree at the current diff
  const d = await ghPacket();
  try {
    const gate = runs(d.g).find(x => x.command === 'make gate')!;
    put(d.g, rec({ rows: ['EV-1'], command: CI, diff_hash: gate.diff_hash, head_sha: gate.head_sha, dirty: true, started_at: new Date(Date.now() + 5000).toISOString() }));
    const r = d.g.kg(['pr', 'evidence', 'rerun', '--packet', d.g.id]);
    assert(d.calls() === '' && text(r).includes('EV-1 CI run: needs a CI run of ') && r.status === 0, 'E-15: a dirty CI proof is not replayed: CI line, exit 0 (only the CI row is left)', `${d.calls()}\n${text(r)}`);
  } finally { d.g.cleanup(); }
}

console.error('\n== a CI row with no proof does not fail the rerun (handover-cmds R-4) ==');
{
  const CI_LINE = (h7: string, row: string) => `${row} CI run: needs a CI run of ${h7} (push it first if it is not pushed), then kg change evidence run --row ${row} -- gh run view <run id> --exit-status --json headSha,conclusion`;
  // an extra evidence row after EV-5: the item text decides whether it is a CI row
  const addRow = (g: GoodPacket, id: string, itemText: string) => {
    const f = join(g.dir, 'OUTPUT.md');
    const t = readFileSync(f, 'utf-8');
    writeFileSync(f, t.replace(/^(- \[.\] \[EV-5\].*)$/m, `$1\n- [ ] [${id}] ${itemText} (R-5)`));
  };
  // E-5 (red on the old code: the CI row counted as left and the rerun exited 1)
  const a = await ghPacket();
  try {
    addRow(a.g, 'EV-6', 'A captured run of gh run view for the CI run');
    own(a.g, 'void exportInvoices() { /* ci row */ }\n');
    const before = runs(a.g).length;
    const r = a.g.kg(['pr', 'evidence', 'rerun', '--packet', a.g.id]);
    assert(runs(a.g).length > before && a.calls() === '', 'R-4: the stale test rows are re-run, the stand-in gh is not called', `${a.calls()}\n${text(r)}`);
    assert(text(r).includes(CI_LINE(head(a.g).slice(0, 7), 'EV-6')) && !text(r).includes('EV-6 has no proof yet'), 'R-4: a CI row with no proof gets the CI line, not the no-proof line', text(r));
    assert(r.status === 0, 'R-4: a stale test row and a CI row with no proof: the test row is re-run and the rerun exits 0', `${r.status} ${text(r)}`);
  } finally { a.g.cleanup(); }
  // a failing re-run with the CI row: exit 1 (E-5; passes on both codes)
  const b = await ghPacket();
  try {
    addRow(b.g, 'EV-6', 'A captured run of gh run view for the CI run');
    put(b.g, rec({ rows: ['EV-2'], command: 'make fail', diff_hash: OLD }));
    own(b.g, 'void exportInvoices() { /* failing */ }\n');
    const r = b.g.kg(['pr', 'evidence', 'rerun', '--packet', b.g.id]);
    assert(r.status === 1 && text(r).includes(CI_LINE(head(b.g).slice(0, 7), 'EV-6')) && /rerun EV-2: make fail -> exit 2/.test(text(r)), 'E-5: a failing re-run next to the CI row: exit 1, both lines printed', `${r.status} ${text(r)}`);
  } finally { b.g.cleanup(); }
  // a row that is not a CI row and has no proof still counts as left (passes on both codes)
  const c = await ghPacket();
  try {
    addRow(c.g, 'EV-6', 'A plain unit test of the audit entry');
    const r = c.g.kg(['pr', 'evidence', 'rerun', '--packet', c.g.id]);
    assert(r.status === 1 && text(r).includes('EV-6 has no proof yet'), 'R-4: a non-CI row with no proof: no-proof line, exit 1', `${r.status} ${text(r)}`);
  } finally { c.g.cleanup(); }
}

console.error('\n== the re-attach line names its /tmp file (R-5) ==');
{
  const g = await makeGoodPacketCopy();
  try {
    const f1 = join(g.repo.tmp, 'incidents.md'); writeFileSync(f1, 'incidents\n');
    const f2 = join(g.repo.tmp, 'my log.txt'); writeFileSync(f2, 'a log\n');
    g.kg(['pr', 'evidence', 'attach', '--row', 'EV-3', '--steps', 'read it', '--packet', g.id, f1]);
    g.kg(['pr', 'evidence', 'attach', '--row', 'EV-4', '--steps', 'read it', '--packet', g.id, f2]);
    own(g, 'void exportInvoices() { /* attach */ }\n');
    const r = g.kg(['pr', 'evidence', 'rerun', '--packet', g.id]);
    const lines = r.out.split('\n');
    assert(lines.some(l => l.startsWith('EV-3 attached file incidents.md:') && l.endsWith(` /tmp/${g.id}-EV-3-incidents.md`)), 'E-10: the line ends with /tmp/<packet>-<EV>-<file name>', r.out);
    assert(lines.some(l => l.startsWith('EV-4 attached file my_log.txt:') && l.endsWith(` /tmp/${g.id}-EV-4-my_log.txt`)), 'E-10: a name with a space is written with an underscore', r.out);
  } finally { g.cleanup(); }
}

console.error('\n== the test result says why old-code proofs count (R-6) ==');
{
  const line = '- old-code proofs count after later commits and rebases: they show the test failing on the code before the fix';
  const old = rec({ old_code: true, exit_code: 1, diff_hash: OLD });
  const cur = rec({ command: 'make gate TEST=cur', diff_hash: NOW });
  const earlier = rec({ command: 'make gate TEST=earlier', diff_hash: OLD });
  const body = renderTestResultBody({ hash: NOW, targetRef: 'main', base: 'b', head: 'h', records: [old, cur, earlier] });
  const at = body.indexOf(line);
  assert(body.filter(l => l === line).length === 1 && at > body.findIndex(l => l.startsWith('- run:')) && at < body.findIndex(l => l.startsWith('- earlier:')), 'E-11: one old-code record shown: the line appears once, after the records and before the earlier line', body.join('\n'));
  const none = renderTestResultBody({ hash: NOW, targetRef: 'main', base: 'b', head: 'h', records: [cur, earlier] });
  assert(!none.includes(line), 'E-11: no old-code record: no line (passes on both codes)', none.join('\n'));
}

console.error('\n== a documentation-only commit still makes proofs stale (R-7) ==');
{
  const g = await makeGoodPacketCopy();
  try {
    const all = runs(g).filter(x => x.kind === 'run');
    const before = hashNow(g);
    assert(all.every(x => proofState(x, before).state === 'ok'), 'setup: every proof is current');
    mkdirSync(join(g.root, 'docs'), { recursive: true });
    writeFileSync(join(g.root, 'docs', 'notes.md'), '# a note\n');
    commitAll(g.root, withRefs('docs only', g.beadRef));
    const after = hashNow(g);
    assert(after !== before && directStatus(latestProofs('EV-4', runs(g)), after) === 'not_proven', 'E-12: after a documentation-only commit the row is not proven (passes on both codes)');
  } finally { g.cleanup(); }
}

console.error('\n== the docs hold the rules (R-8) ==');
{
  const rule = readFileSync(join(ROOT, '.claude', 'rules', 'pr-flow.md'), 'utf-8');
  const cli = readFileSync(join(ROOT, 'docs', 'cli.md'), 'utf-8');
  const phrases = ['`--row` takes evidence row ids only', 'ci_head_sha', 'headSha', 'e3cb3f3b', 'the full suite is proven by the CI row only', 'is not reflowed'];
  const missing = phrases.filter(p => !rule.includes(p));
  assert(missing.length === 0, 'E-13: pr-flow.md holds the BR-11 bullet phrases', `missing: ${missing.join(' | ')}`);
  assert(/`--row` takes evidence row ids only/.test(cli), 'E-13: docs/cli.md says --row takes evidence row ids only');
  assert(['key-files.md', 'testing.md'].every(f => readFileSync(join(ROOT, 'docs', f), 'utf-8').includes('pr-evidence-friction-test')), 'E-13: docs/key-files.md and docs/testing.md list the new test');
}

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
