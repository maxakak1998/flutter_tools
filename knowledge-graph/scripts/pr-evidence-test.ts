#!/usr/bin/env npx tsx
/** Evidence capture (spec 7.4, 9.2; tests 14.3 "Evidence"). Scratch repos; real `make`, `true`, `false`. */
import { readFileSync, writeFileSync, readdirSync, mkdirSync, unlinkSync } from 'fs';
import { join } from 'path';
import { gitc, commitAll } from './fixtures/pr-git.js';
import { makePrProject, writeBead, makeGoodPacket } from './fixtures/pr-fixture.js';
import { loadLedger, recordId, recordManual } from '../src/pr/evidence.js';
import { packetsDir, readPacket } from '../src/pr/packet-store.js';
import { canonicalJson } from '../src/pr/diff-hash.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const fx = makePrProject({ shared: { evidence: { tail_lines: 2 } } });
try {
  writeBead(fx.kgDir, 'upcozm-ev00001', 'Bulk export', '# Problem\nSlow.');
  gitc(fx.root, 'checkout', '-q', '-b', 'feat/ev');
  writeFileSync(join(fx.root, 'lib', 'export.dart'), 'void x() {}\n'); commitAll(fx.root, 'feature');
  fx.kg(['pr', 'new', 'ev', '--bead', 'upcozm-ev00001']);
  const dir = join(packetsDir(fx.kgDir), 'ev');
  const packet = () => JSON.parse(readFileSync(join(dir, 'packet.json'), 'utf-8'));

  const ok = fx.kg(['pr', 'evidence', 'run', '--row', 'EV-1,EV-3', '--', 'true']);
  assert(ok.status === 0, 'a passing command: exit 0', ok.errOut);
  const bad = fx.kg(['pr', 'evidence', 'run', '--row', 'EV-2', '--', 'false']);
  assert(bad.status === 1, 'kg exits with the command exit code (1)');
  let ledger = loadLedger(dir);
  assert(ledger.records.length === 2 && ledger.bad.length === 0, 'two records, none bad');
  const rTrue = ledger.records.find(r => r.command === 'true');
  const rFalse = ledger.records.find(r => r.command === 'false');
  assert(rTrue?.exit_code === 0 && rFalse?.exit_code === 1, 'exit codes 0 and 1 recorded');
  assert(rTrue?.rows.join() === 'EV-1,EV-3' && /^r-[0-9a-f]{8}$/.test(rTrue.id) && rTrue.dirty === false && /^sha256:/.test(rTrue.diff_hash), 'rows, id form, clean, diff hash');
  assert(rTrue?.schema === 'kg-pr-run/1' && rTrue.kind === 'run' && typeof rTrue.kg_version === 'string' && rTrue.head_sha.length === 40, 'schema, kind, kg_version, head sha');
  assert(packet().origin_diff_hashes.includes(rTrue?.diff_hash), 'on the origin branch the diff hash joins origin_diff_hashes');

  // tail and log
  fx.kg(['pr', 'evidence', 'run', '--', 'sh', '-c', 'echo one; echo two; echo three']);
  const rEcho = loadLedger(dir).records.find(r => r.command.startsWith('sh'));
  assert(rEcho?.tail === 'two\nthree' && rEcho.rows.length === 0, 'tail keeps evidence.tail_lines lines; no --row proves nothing', JSON.stringify(rEcho));
  assert(readFileSync(join(dir, 'runs', `${rEcho?.id}.log`), 'utf-8') === 'one\ntwo\nthree\n', 'the .log file holds the whole output');
  assert(rEcho?.command === 'sh -c "echo one; echo two; echo three"', 'command quoting', rEcho?.command);

  // dirty tree
  writeFileSync(join(fx.root, 'scratch.txt'), 'x\n');
  const dirty = fx.kg(['pr', 'evidence', 'run', '--row', 'EV-1', '--', 'true']);
  assert(dirty.status === 2 && dirty.errOut.includes('--allow-dirty'), 'a dirty tree is refused (exit 2)');
  const allowed = fx.kg(['pr', 'evidence', 'run', '--row', 'EV-1', '--allow-dirty', '--', 'true']);
  assert(allowed.status === 0 && loadLedger(dir).records.some(r => r.dirty), '--allow-dirty runs and records dirty: true');
  unlinkSync(join(fx.root, 'scratch.txt'));
  mkdirSync(join(fx.kgDir, 'sync'), { recursive: true });
  writeFileSync(join(fx.kgDir, 'sync', 'x.json'), '{}');
  assert(fx.kg(['pr', 'evidence', 'run', '--', 'true']).status === 0, 'a change only under .knowledge-graph/sync/ is not dirty');

  // record ids: canonical JSON, tamper evidence
  ledger = loadLedger(dir);
  const f = join(dir, 'runs', `${rTrue?.id}.json`);
  const rec = JSON.parse(readFileSync(f, 'utf-8'));
  const reordered = Object.fromEntries(Object.entries(rec).reverse());
  writeFileSync(f, JSON.stringify(reordered, null, 4));
  assert(loadLedger(dir).bad.length === 0 && recordId(reordered) === rec.id, 'the id does not depend on key order or spacing');
  assert(canonicalJson(reordered) === canonicalJson(rec), 'canonical JSON equal');
  writeFileSync(f, JSON.stringify({ ...rec, exit_code: 1 }, null, 2));
  assert(loadLedger(dir).bad.some(b => b.reason.includes('does not match its id')), 'an exit code edited by hand breaks the id');
  writeFileSync(f, JSON.stringify(rec, null, 2));

  // manual needs a terminal; claims
  const man = fx.kg(['pr', 'evidence', 'manual', '--row', 'EV-4'], 'steps\nseen\ny\nKiet\n');
  assert(man.status === 2 && man.errOut.includes('terminal'), 'manual with stdin not a terminal is refused (exit 2)');
  assert(readdirSync(join(dir, 'runs')).filter(n => n.endsWith('.json')).length === loadLedger(dir).records.length, 'and wrote no record');
  const c1 = fx.kg(['pr', 'evidence', 'claim', 'Login no longer crashes']);
  const c2 = fx.kg(['pr', 'evidence', 'claim', 'Token refresh retried once']);
  assert(c1.out.trim() === 'H-1' && c2.out.trim() === 'H-2' && packet().claims.map((c: { id: string }) => c.id).join() === 'H-1,H-2', 'claims get H-1, H-2 and are stored');
} finally {
  fx.cleanup();
}
// --- C4: statuses and sync
{
  const g = await makeGoodPacket();
  try {
    const ev = () => readFileSync(join(g.dir, 'EVIDENCE.md'), 'utf-8');
    const text = ev();
    assert(text.includes('| [R-1] User can export up to 500 invoices. | EV-3 | PASS |'), 'an R row: its EV ids and PASS', text);
    assert(/\| \[EV-1\] Happy-path test `test:test\/export_test.dart::exports selected invoices` \| run:r-[0-9a-f]{8} make gate TEST=test\/export_test.dart, exit 0 \| PASS \|/.test(text), 'an EV row: its proof and PASS');
    assert(/^Diff hash: sha256:[0-9a-f]{64} \(base origin\/main [0-9a-f]{40}, head [0-9a-f]{40}\)$/m.test(text), 'the test result section starts with the Diff hash line');
    assert(text.includes('- PR: feat/bulk-export') && text.includes('- Related: none') && /- Commit: [0-9a-f]{40}/.test(text), 'change line = branch, related = none, commit = head');
    await g.resync();
    assert(ev() === text, 'sync twice changes nothing');

    // a requirement text with | renders one cell
    const out0 = readFileSync(join(g.dir, 'OUTPUT.md'), 'utf-8');
    writeFileSync(join(g.dir, 'OUTPUT.md'), out0.replace('Export returns an export id.', 'Export returns an id | a link.'));
    await g.resync();
    assert(ev().includes('| [R-3] Export returns an id \\| a link. | EV-1 | PASS |'), 'a | in an item text is escaped, one cell');
    writeFileSync(join(g.dir, 'OUTPUT.md'), out0);
    await g.resync();

    // a commit after the run: rows become not_proven on the next sync
    writeFileSync(join(g.root, 'lib', 'export.dart'), 'void changed() {}\n'); commitAll(g.root, 'later');
    await g.resync();
    assert(ev().includes('| EV-3 | NOT_PROVEN |'), 'after a commit the R-1 row is NOT_PROVEN');
    // a failing run fails its row
    await g.capture(['EV-4'], ['make', 'fail']);
    await g.resync();
    assert(/\[EV-4\][^\n]*\| FAIL \|/.test(ev()) && /\[R-4\][^\n]*\| FAIL \|/.test(ev()), 'a failing run for the current diff: EV-4 and R-4 FAIL');
    assert(/- run:r-[0-9a-f]{8} exit 2 at [^:]+:\d\d:\d\d\.\d+Z: make fail/.test(ev()) || /- run:r-[0-9a-f]{8} exit \d+ at .*: make fail/.test(ev()), 'each run is written out in the test result section');
    // a manual check is written out in the test result section (spec 14.3); recorded in-process because the CLI needs a terminal
    recordManual({ root: g.root, packetDir: g.dir, packet: readPacket(g.dir), remote: 'origin', rows: ['EV-2'], steps: 'Open the export page as a viewer', observed: 'The export button is hidden', held: true, by: 'Kiet' });
    await g.resync();
    assert(/^- manual:r-[0-9a-f]{8} exit 0 at \S+ by Kiet\n {4}steps: Open the export page as a viewer\n {4}seen: The export button is hidden$/m.test(ev()), 'a manual check is written out in the test result section', ev());
  } finally { g.cleanup(); }

  const h = await makeGoodPacket({ mode: 'hotfix' });
  try {
    const t = readFileSync(join(h.dir, 'EVIDENCE.md'), 'utf-8');
    assert(/\| \[H-1\] Login no longer crashes on an expired token \| run:r-[0-9a-f]{8} make gate, exit 0 \| PASS \|/.test(t), 'hotfix: one row per claim', t);
    assert(/^Bead: upcozm-hot0001$/m.test(t) && /base origin\/env\/prod /.test(t), 'hotfix: the Bead line and the hotfix target');
    // claim adds H-2 and sync renders its row (spec 14.3)
    const c2 = h.kg(['pr', 'evidence', 'claim', 'Token refresh retried once']);
    await h.resync();
    assert(c2.out.trim() === 'H-2' && readFileSync(join(h.dir, 'EVIDENCE.md'), 'utf-8').includes('| [H-2] Token refresh retried once |  | NOT_PROVEN |'), 'hotfix: sync renders a row per claim, H-2 included', c2.out + c2.errOut);
  } finally { h.cleanup(); }
}

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
