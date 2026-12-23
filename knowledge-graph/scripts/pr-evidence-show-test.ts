#!/usr/bin/env npx tsx
/**
 * `kg change evidence show` and the `EVIDENCE.md.prev` copy (packet handover-cmds, R-6, R-7): show prints each evidence row with
 * its status and proofs and writes nothing; a sync or rerun that changes the proof file keeps the earlier text beside it.
 * The red cases fail on the code before the change (no `show`, no copy); needs `npm run build`.
 * Usage: npx tsx scripts/pr-evidence-show-test.ts
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { makeGoodPacketCopy, withRefs, type GoodPacket } from './fixtures/pr-fixture.js';
import { commitAll } from './fixtures/pr-git.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const text = (r: { out: string; errOut: string }) => `${r.out}\n${r.errOut}`;
const evPath = (g: GoodPacket) => join(g.dir, 'EVIDENCE.md');
const prevPath = (g: GoodPacket) => `${evPath(g)}.prev`;
const slurp = (p: string): string => (existsSync(p) ? readFileSync(p, 'utf-8') : ''); // '' when there is no file, so a missing copy fails an assert and ends no run
const own = (g: GoodPacket, body: string) => { writeFileSync(join(g.root, 'lib', 'export.dart'), body); commitAll(g.root, withRefs('own line', g.beadRef)); };
/** Every file under a folder with its content: what "byte for byte the same" compares. */
function snapshot(dir: string, base = dir, into: Record<string, string> = {}): Record<string, string> {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) snapshot(p, base, into);
    else into[p.slice(base.length)] = readFileSync(p).toString('base64');
  }
  return into;
}

console.error('\n== show: every row, one row, unknown ids (R-6) ==');
{
  const g = await makeGoodPacketCopy();
  try {
    const before = snapshot(g.dir);
    const r = g.kg(['pr', 'evidence', 'show', '--packet', g.id]);
    const lines = r.out.split('\n');
    assert(r.status === 0 && ['EV-1', 'EV-2', 'EV-3', 'EV-4', 'EV-5'].every(id => lines.includes(`${id} pass`)), 'R-6: show lists every evidence row with its status', text(r));
    assert(/^ {2}run:r-[0-9a-f]{8} exit 0 ok: make gate TEST=test\/export_test\.dart$/m.test(r.out), 'R-6: a run proof line holds its id, exit, state and command', r.out);
    assert(JSON.stringify(snapshot(g.dir)) === JSON.stringify(before), 'R-6: show writes no file in the packet folder', '');
    const one = g.kg(['pr', 'evidence', 'show', '--row', 'EV-2', '--packet', g.id]);
    assert(one.status === 0 && one.out.split('\n').includes('EV-2 pass') && !/^EV-[134]/m.test(one.out), 'R-6: --row EV-2 prints only that row', one.out);
    const bad = g.kg(['pr', 'evidence', 'show', '--row', 'EV-99', '--packet', g.id]);
    assert(bad.status === 2 && text(bad).includes('EV-99 is not an evidence row of this packet | fix: one of EV-1'), 'R-6: an unknown id exits 2 with the row-id line', `${bad.status} ${text(bad)}`);
    const req = g.kg(['pr', 'evidence', 'show', '--row', 'R-3', '--packet', g.id]);
    assert(req.status === 2 && text(req).includes('R-3 is a requirement, proven through EV-1'), 'R-6: a requirement id exits 2 the same way', `${req.status} ${text(req)}`);
    assert(JSON.stringify(snapshot(g.dir)) === JSON.stringify(before), 'R-6: the refused calls wrote nothing either', '');
  } finally { g.cleanup(); }
}

console.error('\n== show: stale, failed, no proof, attached file (E-7) ==');
{
  const g = await makeGoodPacketCopy();
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'kg-show-ev-')));
  try {
    const f = join(scratch, 'cap.txt'); writeFileSync(f, 'a capture\n');
    g.kg(['pr', 'evidence', 'attach', '--row', 'EV-3', '--steps', 'read it', '--packet', g.id, f]);
    const a = g.kg(['pr', 'evidence', 'show', '--row', 'EV-3', '--packet', g.id]);
    assert(/^ {2}file:r-[0-9a-f]{8} exit 0 ok: \S*cap\.txt \(\w+, [0-9a-f]{12}\)$/m.test(a.out), 'R-6: a file proof line holds the file, its kind and the first 12 characters of its sha256', a.out);
    const o = join(g.dir, 'OUTPUT.md');
    writeFileSync(o, readFileSync(o, 'utf-8').replace(/^(- \[.\] \[EV-5\].*)$/m, '$1\n- [ ] [EV-6] A plain unit test of the audit entry (R-5)'));
    g.kg(['pr', 'evidence', 'run', '--row', 'EV-4', '--packet', g.id, '--', 'make', 'fail']);
    own(g, 'void exportInvoices() { /* show */ }\n');
    const r = g.kg(['pr', 'evidence', 'show', '--packet', g.id]);
    assert(/^EV-1 not proven$/m.test(r.out) && /^ {2}run:r-[0-9a-f]{8} exit 0 stale: run r-[0-9a-f]{8} was captured for diff [0-9a-f]{12}, the change is now [0-9a-f]{12}: make gate TEST=test\/export_test\.dart$/m.test(r.out), 'E-7: a proof of an earlier diff prints stale with its reason', r.out);
    assert(/^EV-6 not proven\n {2}no proof yet$/m.test(r.out), 'R-6: a row with no proof prints no proof yet', r.out);
    g.kg(['pr', 'evidence', 'run', '--row', 'EV-4', '--packet', g.id, '--', 'make', 'fail']);
    const f2 = g.kg(['pr', 'evidence', 'show', '--row', 'EV-4', '--packet', g.id]);
    assert(/^EV-4 fail$/m.test(f2.out) && /^ {2}run:r-[0-9a-f]{8} exit 2 failed: run r-[0-9a-f]{8} exited 2: make fail$/m.test(f2.out), 'R-6: a failed run prints fail and failed with its reason', f2.out);
  } finally { rmSync(scratch, { recursive: true, force: true }); g.cleanup(); }
}

console.error('\n== the previous proof file is kept (R-7) ==');
{
  const g = await makeGoodPacketCopy();
  try {
    const sync = () => g.kg(['pr', 'evidence', 'sync', '--packet', g.id]);
    sync();
    const first = readFileSync(evPath(g), 'utf-8');
    own(g, 'void exportInvoices() { /* prev */ }\n');
    const s = sync();
    const second = readFileSync(evPath(g), 'utf-8');
    assert(second !== first && existsSync(prevPath(g)) && slurp(prevPath(g)) === first, 'R-7: a sync that changes EVIDENCE.md leaves the earlier text in EVIDENCE.md.prev', s.out);
    assert(s.out.includes(`synced ${evPath(g)} (previous text: ${prevPath(g)})`), 'R-7: the sync names the copy', s.out);
    const u = sync();
    assert(u.out.includes(`unchanged ${evPath(g)}`) && slurp(prevPath(g)) === first && readFileSync(evPath(g), 'utf-8') === second, 'R-7: a sync with no change writes no new copy', u.out);
    // a rerun that changes the file keeps the earlier text too
    rmSync(prevPath(g), { force: true });
    own(g, 'void exportInvoices() { /* prev two */ }\n');
    const beforeRerun = readFileSync(evPath(g), 'utf-8');
    const rr = g.kg(['pr', 'evidence', 'rerun', '--packet', g.id]);
    const afterRerun = readFileSync(evPath(g), 'utf-8');
    assert(rr.status === 0 && afterRerun !== beforeRerun && existsSync(prevPath(g)) && slurp(prevPath(g)) !== afterRerun, 'R-7: a rerun that changes EVIDENCE.md leaves an earlier text in EVIDENCE.md.prev', text(rr));
  } finally { g.cleanup(); }
}

console.error('\n== no copy when there was no earlier text (E-8) ==');
{
  const g = await makeGoodPacketCopy();
  try {
    rmSync(evPath(g), { force: true }); rmSync(prevPath(g), { force: true });
    const s = g.kg(['pr', 'evidence', 'sync', '--packet', g.id]);
    assert(s.status === 0 && existsSync(evPath(g)) && !existsSync(prevPath(g)) && s.out.includes(`synced ${evPath(g)}`) && !s.out.includes('previous text'), 'E-8: a sync that first writes the skeleton writes no .prev and names none', text(s));
  } finally { g.cleanup(); }
}

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
