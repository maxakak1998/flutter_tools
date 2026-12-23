#!/usr/bin/env npx tsx
/**
 * The work packet stays honest from planning to hand-over (Epic knowle-zs1ifqo).
 *   Part A: planning scope (R-7, E-9) and a test citation written before its test (R-8, E-10).
 *   Part C: the test result shows the records of the current diff hash and counts the rest (R-4, E-3).
 *   Part D: W6, a ticked task whose step bead a daemon never closed (R-5).
 *   Part B: failed runs and marked findings explained in the task file (R-1, R-2, E-1, E-2).
 * Usage: npx tsx scripts/pr-honest-test.ts [A]
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'fs';
import { join } from 'path';
import { makeGoodPacketCopy, injectRun, withRefs } from './fixtures/pr-fixture.js';
import { commitAll } from './fixtures/pr-git.js';
import { assert, lint, edit, editJson, ids, finish } from './fixtures/pr-lint-helpers.js';
import { loadLedger } from '../src/pr/evidence.js';
import { runLint } from '../src/pr/lint.js';
import type { GoodPacket } from './fixtures/pr-fixture.js';
import { hasRule } from './fixtures/rule-id.js';

const SKELETON = `# Evidence
## 1. Summary
- PR:
- Commit:
- Related:
## 2. Output Validation
| Requirement | Evidence | Status |
| --- | --- | --- |
## 2b. Evidence Files
| Proof row | Evidence file | Kind | SHA-256 | Replay steps |
| --- | --- | --- | --- | --- |
## 3. Test Result
## 4. Reproduce Failure
None.
## 5. Notes
None.
`;

const planning = (g: GoodPacket) => runLint({ root: g.root, packetId: g.id, complete: false, planning: true, sessionId: '', userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {} });

async function partA(): Promise<void> {
  console.error('\n📋 Part A: planning scope and test citations (R-7, R-8, E-9, E-10)');
  const g = await makeGoodPacketCopy({ emptyDiff: true });
  try {
    // a freshly drafted packet: no code, no runs, an unfilled proof file
    writeFileSync(join(g.dir, 'EVIDENCE.md'), SKELETON);
    rmSync(join(g.dir, 'runs'), { recursive: true, force: true });
    const plain = await lint(g, false);
    assert(plain.exitCode === 1 && ids(plain).split(',').every(r => ['P2', 'C6', 'X0', 'E1', 'E6', 'W4'].includes(r)), 'R-7 setup: plain lint fails on the proof-file rules only', ids(plain));
    const r = await planning(g);
    assert(r.exitCode === 0 && r.violations.length === 0, 'R-7: planning lint of a fresh packet with no code exits 0', r.lines.join('; '));
    const okOutput = readFileSync(join(g.dir, 'OUTPUT.md'), 'utf-8');
    edit(g, 'OUTPUT.md', s => s.replace('## Edge Cases / Failure Cases\n', ''));
    const p2 = await planning(g);
    assert(p2.exitCode === 1 && p2.violations.some(v => v.rule === 'P2' && v.file === 'OUTPUT.md'), 'R-7: planning still judges the output contract (P2)', ids(p2));
    writeFileSync(join(g.dir, 'OUTPUT.md'), okOutput);
    edit(g, 'TODO.md', s => s.replace('- [x] [T-1.1]', '- [ ] [T-1.1]'));
    assert((await planning(g)).exitCode === 0, 'R-7: planning lint ignores ticks and the diff (no E, W, X0 rules)');
    const cli = g.kg(['pr', 'lint', '--planning', '--packet', g.id]);
    assert(cli.status === 0, 'R-7: kg pr lint --planning exits 0 through the CLI', cli.out + cli.errOut);
    const both = g.kg(['pr', 'lint', '--planning', '--complete']);
    assert(both.status === 2 && both.errOut.includes('--planning') && both.errOut.includes('--complete'), 'E-9: --planning with --complete is a usage error', both.errOut);
  } finally { g.cleanup(); }

  const h = await makeGoodPacketCopy();
  try {
    edit(h, 'OUTPUT.md', s => s.replace('test:test/export_test.dart::exports selected invoices', 'test:test/export_test.dart::exports later'));
    await h.resync();
    const plain = await lint(h, false);
    assert(plain.exitCode === 0 && plain.info.some(l => hasRule(l, 'X2') && l.includes('exports later') && l.includes('a task will add it')), 'R-8: plain lint accepts a test citation not written yet, with an info line', `${ids(plain)} ${plain.info.join(' | ')}`);
    const pl = await planning(h);
    assert(pl.exitCode === 0 && pl.info.some(l => hasRule(l, 'X2') && l.includes('exports later')), 'R-8: planning lint accepts it too, with the info line', pl.lines.join('; '));
    const full = await lint(h, true);
    assert(full.violations.some(v => v.rule === 'X2' && v.reason.includes('exports later')), 'E-10: --complete fails X2 while the test is missing', ids(full));
    writeFileSync(join(h.root, 'test', 'export_test.dart'), `${readFileSync(join(h.root, 'test', 'export_test.dart'), 'utf-8')}test('exports later', () {});\n`);
    commitAll(h.root, withRefs('the test', h.beadRef));
    const added = await lint(h, true);
    assert(!added.violations.some(v => v.rule === 'X2'), 'E-10: once the test exists X2 passes', added.lines.filter(l => l.startsWith('X2')).join('; '));
  } finally { h.cleanup(); }
}

const problems = (g: GoodPacket, line: string) => edit(g, 'TODO.md', s => s.replace(/## Problems\n[\s\S]*$/, `## Problems\n${line}\n`));
const e8 = (r: { violations: { rule: string }[] }) => r.violations.filter(v => v.rule === 'E8');
const e9 = (r: { violations: { rule: string }[] }) => r.violations.filter(v => v.rule === 'E9');

async function partB(): Promise<void> {
  console.error('\n📋 Part B: failed runs and marked findings (R-1, R-2, E-1, E-2)');
  const g = await makeGoodPacketCopy();
  try {
    await g.capture(['EV-4'], ['make', 'fail']);
    await g.resync();
    const bad = loadLedger(g.dir).records.find(r => r.kind === 'run' && r.exit_code !== 0);
    assert(!!bad, 'setup: the ledger holds a failed run');
    const id = bad?.id ?? '';
    assert(e8(await lint(g, false)).length === 0 && e8(await planning(g)).length === 0, 'R-1/BR-1: plain and planning lint never report a failed run');
    const full = await lint(g, true);
    assert(e8(full).length === 1 && e8(full)[0].reason.includes(id) && (e8(full) as { fix?: string }[])[0].fix?.includes('under ## Problems in TODO.md') === true, 'R-1: --complete reports the failed run no Problems item names, with its fix', full.lines.filter(l => l.startsWith('E8')).join('; '));
    problems(g, `- [PB-1] make fail exited 1 because the target is a probe (${id}); fixed by running make gate`);
    { const ok = await lint(g, true); assert(e8(ok).length === 0, 'R-1: a PB-n item naming the run id passes', ok.lines.filter(l => /^(E8|I1)/.test(l)).join('; ')); }
    problems(g, '- [PB-1] something failed once');
    assert(e8(await lint(g, true)).length === 1, 'R-1: a PB-n item that does not name the run does not');
    const r = g.kg(['pr', 'evidence', 'retire', id, '--reason', 'the probe was a mistake']);
    assert(r.status === 0, 'setup: the run is retired', r.out + r.errOut);
    assert(e8(await lint(g, true)).length === 0, 'E-1: a retired failed run needs no explanation');
  } finally { g.cleanup(); }

  const h = await makeGoodPacketCopy();
  try {
    editJson(h, 'packet.json', p => { p.feedback_marked = ['f-0123456789']; });
    assert(e9(await lint(h, false)).length === 0 && e9(await planning(h)).length === 0, 'R-2/BR-1: plain and planning lint never report a marked key');
    const full = await lint(h, true);
    assert(e9(full).length === 1 && e9(full)[0].reason.includes('f-0123456789'), 'R-2: --complete reports a marked key no item mentions', full.lines.filter(l => l.startsWith('E9')).join('; '));
    problems(h, '- [PB-1] review finding f-0123456789 was a false alarm: the cap is 500, not 50');
    { const ok = await lint(h, true); assert(e9(ok).length === 0, 'R-2: a Problems item that names the key passes', ok.lines.filter(l => /^(E9|I1)/.test(l)).join('; ')); }
    problems(h, 'None.');
    edit(h, 'OUTPUT.md', s => s.replace('- [E-1] More than 500 invoices are rejected. (R-1)', '- [E-1] More than 500 invoices are rejected (finding f-0123456789). (R-1)'));
    assert(e9(await lint(h, true)).length === 0, 'R-2: an edge case that names the key passes');
  } finally { h.cleanup(); }

  const t = await makeGoodPacketCopy({
    prefix: 'kg-honest-noprob-',
    editTemplates: dir => { const f = join(dir, 'TODO.roles.json'); const j = JSON.parse(readFileSync(f, 'utf-8')); j.sections = j.sections.filter((x: { role: string }) => x.role !== 'problems'); writeFileSync(f, JSON.stringify(j, null, 2)); },
  });
  try {
    await t.capture(['EV-4'], ['make', 'fail']);
    const full = await lint(t, true);
    assert(e8(full).length === 0 && e9(full).length === 0 && full.info.some(l => l.includes('E8 skipped')), 'E-2: no Problems section: E8 and E9 are skipped with an info line', full.info.join(' | '));
  } finally { t.cleanup(); }
}

async function partC(): Promise<void> {
  console.error('\n📋 Part C: the test result shows the current runs only (R-4, E-3)');
  const g = await makeGoodPacketCopy();
  try {
    const section = (t: string) => (/## 3\. Test Result\n([\s\S]*?)\n## 4\./.exec(t)?.[1]) ?? '';
    const evidence = () => section(readFileSync(join(g.dir, 'EVIDENCE.md'), 'utf-8'));
    assert(!evidence().includes('- earlier:') && evidence().includes('- run:'), 'E-3: records all at the current hash: no count line, the runs are listed');
    const oldId = await injectRun(g, 'make gate TEST=old', { diff_hash: '0'.repeat(64), head_sha: '1'.repeat(40) });
    const oldId2 = await injectRun(g, 'make gate TEST=older', { diff_hash: '2'.repeat(64), head_sha: '3'.repeat(40) });
    // sync keeps a section whose facts hold (packet truth, item 29): a run at the current hash is the new fact that makes it write the section anew, with the count line
    await injectRun(g, 'make gate TEST=current');
    const text = evidence();
    assert(!text.includes(`run:${oldId}`) && !text.includes(`run:${oldId2}`), 'R-4: runs of older diff hashes are not written to the proof file', text.split('\n').filter(l => l.includes(oldId)).join('|'));
    assert(text.includes('- earlier: 2 record(s) made at older diffs are not shown; the ledger keeps them'), 'R-4: one line counts the records left out');
    assert(loadLedger(g.dir).records.some(r => r.id === oldId) && loadLedger(g.dir).records.length >= 2, 'R-4: the ledger keeps every record');
    const r = await lint(g, true);
    assert(!r.violations.some(v => v.rule === 'E1'), 'R-4: E1 agrees with the shortened test result', r.lines.filter(l => l.startsWith('E1')).join('; '));
    const ex = g.kg(['pr', 'export', '--draft']);
    const body = join(g.dir, 'body', 'EVIDENCE.md');
    const bodyText = existsSync(body) ? section(readFileSync(body, 'utf-8')) : '';
    assert(bodyText.includes('- earlier: 2 record(s)') && !bodyText.includes(`run:${oldId}`), 'R-4: the PR body copy shows the same test result', ex.out + ex.errOut);
  } finally { g.cleanup(); }
}

async function partD(): Promise<void> {
  console.error('\n📋 Part D: W6 (R-5)');
  const g = await makeGoodPacketCopy();
  try {
    const w6 = (r: { violations: { rule: string; item?: string }[] }) => r.violations.filter(v => v.rule === 'W6');
    editJson(g, 'packet.json', p => { p.ticks = { 'T-1.1': { at: new Date().toISOString(), diff_hash: '', served: {}, steps_open: true } }; });
    const chunks = join(g.kgDir, 'sync', 'chunks');
    mkdirSync(chunks, { recursive: true });
    assert(w6(await lint(g, true)).length === 0, 'W6: a flagged tick whose step bead does not exist (no daemon ever made it) blocks nothing');
    writeFileSync(join(chunks, 'step-t11.json'), JSON.stringify({ sync_id: 'step-t11', issue_ref: `${g.beadRef}/${g.id}/T-1.1`, issue_status: 'open', content: 'T-1.1 x', tags: ['pr-step'] }));
    assert(w6(await lint(g, false)).length === 0 && w6(await planning(g)).length === 0, 'W6 is a --complete rule: plain and planning lint do not report it');
    const full = await lint(g, true);
    assert(w6(full).length === 1 && w6(full)[0].item === 'T-1.1', 'W6: --complete reports the ticked task whose step bead is still open', ids(full));
    edit(g, 'TODO.md', s => s.replace('- [x] [T-1.1]', '- [ ] [T-1.1]'));
    assert(w6(await lint(g, true)).length === 0, 'W6: an unticked task is not reported');
  } finally { g.cleanup(); }
}

const only = process.argv[2];
if (!only || only === 'C') await partC();
if (!only || only === 'A') await partA();
if (!only || only === 'B') await partB();
if (!only || only === 'D') await partD();
finish();
