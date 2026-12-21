#!/usr/bin/env npx tsx
/**
 * A proof of the old code (Epic knowle-jpcdd00, packet evidence-churn): a record with `"old_code": true` is a run or file
 * that must fail or show the bug on the code BEFORE the fix, so it stays valid after later commits and a rebase.
 * The judging cases write such records into the ledger directly (the way `evidence run --old-code` will), so on the code
 * before this change they fail on the rule they check. The E-7 and E-10 cases check what must not change and pass on both.
 * Usage: npx tsx scripts/pr-old-code-test.ts
 */
import { writeFileSync, readFileSync } from 'fs';
import { join } from 'path';
import { makeGoodPacketCopy, withRefs, type GoodPacket } from './fixtures/pr-fixture.js';
import { commitAll } from './fixtures/pr-git.js';
import { hasRule } from './fixtures/rule-id.js';
import { directStatus, latestProofs, fileProofs, hiddenCaptureLines, loadLedger, recordId, renderTestResultBody, type RunRecord } from '../src/pr/evidence.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const NOW = 'sha256:' + 'b'.repeat(64);
const OLD = 'sha256:' + 'a'.repeat(64);
const OLD2 = 'sha256:' + 'c'.repeat(64);
let tick = 0;
/** A record as `evidence run` or `evidence attach` writes it, with its real id (X3). */
function rec(over: Partial<RunRecord> & Record<string, unknown>): RunRecord {
  const base: Record<string, unknown> = {
    schema: 'kg-pr-run/1', kind: 'run', rows: ['EV-4'], command: 'make gate', exit_code: 1,
    started_at: `2026-12-21T10:00:${String(10 + tick++).padStart(2, '0')}.000Z`, duration_ms: 5, output_sha256: 'e'.repeat(64), output_bytes: 3, tail: 'x',
    diff_hash: OLD, head_sha: '954a896d1f2e3c4b5a69788796a5b4c3d2e1f001', dirty: false, kg_version: 'test', ...over,
  };
  base.id = recordId(base);
  return base as unknown as RunRecord;
}
const file = (over: Record<string, unknown>): RunRecord => rec({ kind: 'file', command: undefined, exit_code: 0, steps: 'open it', file_name: 'evidence/abcd1234-red.log', file_kind: 'log', file_sha256: 'abcd1234'.repeat(8), file_bytes: 9, ...over });
const status = (proofs: RunRecord[], hash = NOW) => directStatus(proofs, hash);

console.error('\n== judging, pure ==');
{
  const green = (exit: number, over: Record<string, unknown> = {}) => rec({ old_code: true, exit_code: exit, ...over });
  assert(status([green(1)]) === 'pass', 'E-1: an old-code run with exit 1 at an old diff hash proves the row');
  assert(status([green(1, { head_sha: 'f'.repeat(40) }), green(2, { command: 'make other', diff_hash: OLD2 })]) === 'pass', 'E-1: two old-code runs of different old diffs: still proven');
  assert(status([green(0)]) === 'fail', 'E-2: an old-code run with exit 0 fails the row (the test passed on the old code)');
  assert(status([green(127)]) === 'fail', 'E-2: exit 127 fails the row (the command did not start)');
  assert(status([green(137)]) === 'fail', 'E-2: exit 137 fails the row (the run was stopped)');
  assert(status([green(125)]) === 'pass' && status([green(126)]) === 'fail' && status([green(128)]) === 'fail', 'E-2: exit 125 passes, 126 and 128 fail (the range is 1 to 125)');
  assert(status([green(1, { dirty: true })]) !== 'pass' && status([green(1)]) === 'pass', 'E-6: a dirty old-code run proves nothing; the same run clean does');
  assert(status([file({ old_code: true })]) === 'pass', 'E-3: an old-code file at an old diff hash proves the row');
  assert(status([file({ old_code: true, dirty: true })]) !== 'pass' && status([file({ old_code: true })]) === 'pass', 'E-6: a dirty old-code file proves nothing');
  const oldRun = green(1);
  const curRunOld = rec({ command: 'make gate TEST=a', exit_code: 0, diff_hash: OLD });
  assert(status([oldRun, curRunOld]) !== 'pass', 'E-4: a current-code run made before the last commit keeps the row unproven next to an old-code run');
  assert(status([oldRun, rec({ command: 'make gate TEST=a', exit_code: 0, diff_hash: NOW })]) === 'pass', 'an old-code run and a current-code run at the final diff: proven');

  // E-7: current-code rules unchanged (pass on both codes)
  assert(status([rec({ exit_code: 1, diff_hash: NOW })]) === 'fail', 'E-7: a current-code run with exit 1 fails the row');
  assert(status([rec({ exit_code: 0, diff_hash: OLD })]) === 'not_proven', 'E-7: a current-code run of an older diff is not proven (stale)');
  assert(status([rec({ exit_code: 0, diff_hash: NOW })]) === 'pass', 'E-7: a current-code run at the final diff passes');
  assert(status([file({ diff_hash: OLD })]) === 'not_proven', 'E-7: a current-code file attached before a commit is stale');

  // E-10: a record written before this change has no old_code field and keeps its id
  const plain = rec({ exit_code: 0, diff_hash: NOW });
  assert(!('old_code' in plain) && recordId(plain) === plain.id, 'E-10: a record with no old_code field keeps its id (X3)');
  assert(status([plain]) === 'pass' && status([plain], OLD) === 'not_proven', 'E-10: it is judged as before');

  // E-11: old-code files stay beside a newer current-code file of the same row
  const oldFile = file({ old_code: true, diff_hash: OLD, file_sha256: '11111111'.repeat(8), file_name: 'evidence/11111111-red.log' });
  const newFile = file({ diff_hash: NOW, file_sha256: '22222222'.repeat(8), file_name: 'evidence/22222222-green.log' });
  const kept = fileProofs([oldFile, newFile]).map(p => p.rec.id);
  assert(kept.includes(oldFile.id) && kept.includes(newFile.id), 'E-11: fileProofs keeps the old-code file beside a newer current-code file', kept.join());
  const before = fileProofs([oldFile]);
  assert(hiddenCaptureLines(before, fileProofs([oldFile, newFile])).length === 0, 'E-11: attaching a current-code file prints no "replaces" line for the old-code file');
  assert(status([oldFile, newFile]) === 'pass', 'E-11: the row with both files is proven');
  assert(latestProofs('EV-4', [oldFile, newFile]).length === 2, 'E-11: latestProofs counts both files');
  // a newer old-code capture of the same file does not hide an older old-code capture of a different file
  const oldFile2 = file({ old_code: true, diff_hash: OLD2, file_sha256: '33333333'.repeat(8), file_name: 'evidence/33333333-red2.log' });
  assert(fileProofs([oldFile, oldFile2]).length === 2, 'E-11: two old-code files of different old diffs both stay');

  // R-6: the test result lists old-code records whatever their diff hash, and does not count them as earlier
  const body = renderTestResultBody({ hash: NOW, targetRef: 'main', base: 'b', head: 'h', records: [oldRun, oldFile, newFile] });
  const text = body.join('\n');
  assert(text.includes(`- run:${oldRun.id} exit 1 at ${oldRun.started_at} (old code at 954a896): make gate`), 'R-6: an old-code run is listed with its head', text);
  assert(text.includes(`- attached:${oldFile.id} exit 0 at ${oldFile.started_at} (old code at 954a896): evidence/11111111-red.log (log, 111111111111)`), 'R-6: an old-code file is listed with its head', text);
  assert(!/- earlier:/.test(text), 'R-6: old-code records are not counted in the earlier line', text);
}

console.error('\n== judging through the packet ==');
const runs = (g: GoodPacket) => loadLedger(g.dir).records;
const own = (g: GoodPacket, body: string) => { writeFileSync(join(g.root, 'lib', 'export.dart'), body); commitAll(g.root, withRefs('own line', g.beadRef)); };
const put = (g: GoodPacket, r: RunRecord) => writeFileSync(join(g.dir, 'runs', `${r.id}.json`), `${JSON.stringify(r, null, 2)}\n`);
const lint = (g: GoodPacket) => { const r = g.kg(['pr', 'lint', '--complete', '--packet', g.id]); return `${r.out}\n${r.errOut}`; };
/** The output lines of one rule: the rule id after a word boundary, never a bare match on the text. */
const linesOf = (text: string, rule: string) => text.split('\n').filter(l => hasRule(l, rule));

{
  const g = await makeGoodPacketCopy();
  try {
    const head = runs(g).find(r => r.command === 'make gate')!;
    // R-1: the option is accepted by run and attach, and written only then
    const r1 = g.kg(['pr', 'evidence', 'run', '--old-code', '--row', 'EV-5', '--packet', g.id, '--', 'false']);
    const made = runs(g).find(r => r.command === 'false');
    assert(!!made && (made as unknown as { old_code?: boolean }).old_code === true && r1.status === 1, 'R-1: evidence run --old-code records "old_code": true', `${r1.out}${r1.errOut}`);
    const plainRun = g.kg(['pr', 'evidence', 'run', '--row', 'EV-5', '--packet', g.id, '--', 'make', 'gate', 'X=1']);
    const plainRec = runs(g).find(r => r.command === 'make gate X=1');
    assert(plainRun.status === 0 && !!plainRec && !('old_code' in plainRec), 'R-1: without the option the field is absent', `${plainRun.out}${plainRun.errOut}`);
    const cap = join(g.repo.tmp, 'red.log'); writeFileSync(cap, 'FAIL on the old code\n');
    const a1 = g.kg(['pr', 'evidence', 'attach', '--old-code', '--row', 'EV-5', '--steps', 'open the log', '--packet', g.id, cap]);
    const fileRec = runs(g).find(r => r.kind === 'file');
    assert(a1.status === 0 && (fileRec as unknown as { old_code?: boolean } | undefined)?.old_code === true, 'R-1: evidence attach --old-code records "old_code": true', `${a1.out}${a1.errOut}`);
    const usage = g.kg(['pr', 'evidence', '--help']);
    assert(/run[^\n]*--old-code/.test(`${usage.out}${usage.errOut}`) && /attach[^\n]*--old-code/.test(`${usage.out}${usage.errOut}`), 'R-1: the usage lines name --old-code for run and attach', `${usage.out}${usage.errOut}`);
    assert(head.id.length > 0, 'setup: the fixture holds a make gate run');
  } finally { g.cleanup(); }
}

{
  // E-1 / E-3: an old-code proof survives two commits; E-12: E8 judges old-code runs by proofState
  const g = await makeGoodPacketCopy();
  try {
    const gate = runs(g).filter(r => r.command === 'make gate' || r.command?.startsWith('make gate TEST'));
    for (const r of gate) g.kg(['pr', 'evidence', 'retire', r.id, '--reason', 'replaced by the cases of this test', '--packet', g.id]);
    own(g, 'void exportInvoices() { /* one */ }\n');
    own(g, 'void exportInvoices() { /* two */ }\n');
    await g.capture(['EV-1', 'EV-2', 'EV-3', 'EV-5'], ['make', 'gate']);
    const red1 = rec({ old_code: true, rows: ['EV-4'], command: 'make gate TEST=old1', exit_code: 1, diff_hash: OLD });
    const red0 = rec({ old_code: true, rows: ['EV-4'], command: 'make gate TEST=old0', exit_code: 0, diff_hash: OLD });
    put(g, red1);
    await g.resync();
    let out = lint(g);
    assert(!linesOf(out, 'W4').some(l => l.includes('EV-4')) && !linesOf(out, 'E2').some(l => l.includes('EV-4')) && !linesOf(out, 'E8').some(l => l.includes(red1.id)), 'E-1: an old-code run with exit 1 made two commits ago: no W4, E2 or E8 line for it', out);
    const evText = readFileSync(join(g.dir, 'EVIDENCE.md'), 'utf-8');
    assert(/old code at 954a896/.test(evText), 'R-6: the evidence file marks the proof "old code at <head7>"', evText);
    put(g, red0);
    out = lint(g);
    const e8 = linesOf(out, 'E8').filter(l => l.includes(red0.id));
    assert(e8.length > 0 && e8.every(l => l.includes('change the test until it fails on the old code')) && !e8.some(l => l.includes('--old-code')), 'E-12: E8 lists an old-code run with exit 0, with the old-code fix text', out);
    assert(!linesOf(out, 'E8').some(l => l.includes(red1.id)), 'E-12: E8 does not list the old-code run with exit 1', out);
    const w4 = linesOf(out, 'W4').filter(l => /exit 0: the test passed on the old code/.test(l));
    assert(w4.length > 0 && !w4.some(l => l.includes('--old-code')), 'E-2: W4 refuses an old-code run with exit 0 with its reason and no --old-code fix', out);
  } finally { g.cleanup(); }
}

{
  // E-2 (127, 137) through lint, and E-5: an old-code run made on the final code
  const g = await makeGoodPacketCopy();
  try {
    const h = runs(g).find(r => r.command === 'make gate')!;
    const r127 = rec({ old_code: true, rows: ['EV-5'], command: 'make gate TEST=missing', exit_code: 127, diff_hash: OLD });
    const r137 = rec({ old_code: true, rows: ['EV-5'], command: 'make gate TEST=killed', exit_code: 137, diff_hash: OLD });
    put(g, r127); put(g, r137);
    const out = lint(g);
    assert(/exit 127: the command did not start/.test(out), 'E-2: the 127 reason is printed', out);
    assert(/exit 137: the run was stopped or did not end normally/.test(out), 'E-2: the 137 reason is printed', out);
    assert(!['W4', 'E2', 'E8'].flatMap(r => linesOf(out, r)).filter(l => /exit 127|exit 137/.test(l)).some(l => l.includes('--old-code')), 'E-2: no fix text names --old-code', out);
  } finally { g.cleanup(); }
  const g2 = await makeGoodPacketCopy();
  try {
    const h = runs(g2).find(r => r.command === 'make gate')!;
    const same = rec({ old_code: true, rows: ['EV-5'], command: 'make gate TEST=same', exit_code: 1, diff_hash: h.diff_hash, head_sha: h.head_sha });
    put(g2, same);
    await g2.resync();
    const out = lint(g2);
    assert(new RegExp(`run ${same.id} is an old-code run made on the final code \\(diff [^)]+\\), so it shows no old code \\| fix: record it on the commit before the fix, or kg change evidence retire ${same.id} --reason TEXT`).test(out), 'E-5: E2 prints the line for an old-code run made at the final diff hash', out);
  } finally { g2.cleanup(); }
}

{
  // E-13 (new fix text) and E-7 (unchanged refusal) for a current-code run with exit 1
  const g = await makeGoodPacketCopy();
  try {
    const h = runs(g).find(r => r.command === 'make gate')!;
    const bad = rec({ rows: ['EV-5'], command: 'make fail', exit_code: 1, diff_hash: h.diff_hash, head_sha: h.head_sha });
    put(g, bad); // no resync: the file still says EV-5 passes, so E2 judges it too
    const out = lint(g);
    const of = (rule: string) => linesOf(out, rule).filter(l => l.includes(bad.id) || (l.includes('EV-5') && l.includes('exited 1')));
    for (const rule of ['W4', 'E2', 'E8']) {
      const ls = of(rule);
      assert(ls.length > 0, `E-7: ${rule} still refuses a current-code run with exit 1`, out);
      assert(ls.some(l => /, or kg change evidence run --old-code --row \S+ -- .+ when the run was meant to fail on the old code/.test(l)), `E-13: the ${rule} fix text ends with the --old-code suggestion`, ls.join('\n'));
    }
  } finally { g.cleanup(); }
}

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
