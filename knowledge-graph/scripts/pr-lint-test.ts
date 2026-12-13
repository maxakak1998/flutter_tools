#!/usr/bin/env npx tsx
/**
 * The linter (spec 9.1, tests 14.3): one good packet from the fixture, and one mutation per
 * rule; each mutation must produce its rule's id and no other. In-process (runLint).
 */
import { readFileSync, writeFileSync, unlinkSync, readdirSync, mkdirSync, mkdtempSync, rmSync, realpathSync, symlinkSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { attachFile } from '../src/pr/evidence.js';
import { readPacket } from '../src/pr/packet-store.js';
import { makeGoodPacket, makePrProject, writeBead, withRefs, injectRun, type GoodPacket, type GoodOptions } from './fixtures/pr-fixture.js';
import { shippedTemplatesDir } from '../src/pr/templates.js';
import { packetsDir } from '../src/pr/packet-store.js';
import { commitAll, gitc, makeRepo, GIT_ENV } from './fixtures/pr-git.js';
import { spawnSync } from 'child_process';
import { runLint, type LintRun } from '../src/pr/lint.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const lint = (g: GoodPacket, complete = true): Promise<LintRun> =>
  runLint({ root: g.root, complete, sessionId: '', userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {} });
/** Capture every row set of the fixture again and re-sync: after a new commit only the rule under test fires. */
async function reprove(g: GoodPacket): Promise<void> {
  if (g.beadRef.includes('hot')) await g.capture(['H-1'], ['make', 'gate']);
  else { await g.capture(['EV-1', 'EV-3'], ['make', 'gate', 'TEST=test/export_test.dart']); await g.capture(['EV-2', 'EV-4', 'EV-5'], ['make', 'gate']); }
  await g.resync();
}
const ids = (r: LintRun) => [...new Set(r.violations.map(v => v.rule))].sort().join(',');
const edit = (g: GoodPacket, file: string, f: (s: string) => string) => writeFileSync(join(g.dir, file), f(readFileSync(join(g.dir, file), 'utf-8')));
const editJson = (g: GoodPacket, file: string, f: (o: any) => void) => { const o = JSON.parse(readFileSync(join(g.dir, file), 'utf-8')); f(o); writeFileSync(join(g.dir, file), JSON.stringify(o, null, 2)); };

interface Case { rule: string; complete?: boolean; opts?: GoodOptions; mutate: (g: GoodPacket) => void | Promise<void>; also?: (r: LintRun) => boolean; note?: string }
const CASES: Case[] = [
  { rule: 'K2', mutate: g => editJson(g, 'packet.json', p => { p.template.roles_hash = 'sha256:' + '0'.repeat(64); }), also: r => r.exitCode === 4 },
  { rule: 'P1', mutate: g => unlinkSync(join(g.dir, 'TODO.md')), also: r => r.violations[0]?.reason.startsWith('missing (mode full requires') === true },
  { rule: 'P2', mutate: g => edit(g, 'OUTPUT.md', s => s.replace('Text for expected_behavior.\n', '')) },
  { rule: 'P2', note: 'part', mutate: g => edit(g, 'TODO.md', s => s.replace('Goal: Shape the request.', 'Goal:')) },
  { rule: 'P3', mutate: g => edit(g, 'EVIDENCE.md', s => s.replace(/## 5\. Notes\n/, '## 5. Notes\nSee <commit SHA>.\n')) },
  { rule: 'I1', mutate: g => edit(g, 'OUTPUT.md', s => s.replace('## Edge Cases / Failure Cases', '- [ ] An extra requirement. (AC-1)\n## Edge Cases / Failure Cases')), also: r => r.violations[0]?.reason === 'item has no id (expected prefix R)' },
  { rule: 'I1', note: 'duplicate', mutate: g => edit(g, 'OUTPUT.md', s => s.replace('## Edge Cases / Failure Cases', '- [ ] [R-2] Twice. (AC-1)\n## Edge Cases / Failure Cases')) },
  { rule: 'I2', mutate: g => edit(g, 'TODO.md', s => s.replace('Enforce the 500 maximum. (R-1, E-1)', 'Enforce the 500 maximum. (R-1, E-9)')) },
  { rule: 'I2', note: 'role', mutate: g => edit(g, 'OUTPUT.md', s => s.replace('Boundary test `test:test/export_test.dart::rejects 501 invoices` (R-1, E-1)', 'Boundary test `test:test/export_test.dart::rejects 501 invoices` (R-1, E-1, BR-2)')) },
  // C7: coverage and bead rules (fixture graph: see makeGoodPacket in scripts/fixtures/pr-fixture.ts)
  { rule: 'C1', mutate: g => { const f = join(g.kgDir, 'sync', 'chunks', `${g.beadRef}.json`); const b = JSON.parse(readFileSync(f, 'utf-8')); b.content += '\n- [AC-3] A third criterion nobody serves.'; writeFileSync(f, JSON.stringify(b)); } },
  { rule: 'C2', mutate: g => edit(g, 'OUTPUT.md', s => s.replace('A failed job shows its failure. (R-4)', 'A failed job shows its failure.')) },
  { rule: 'C3', mutate: g => { const f = join(g.kgDir, 'sync', 'chunks', `${g.beadRef}.json`); const b = JSON.parse(readFileSync(f, 'utf-8')); b.content = b.content.replace('- [BR-3] Audit trail must be preserved.', '- [BR-3] Audit trail must be preserved.\n- [BR-4] A rule nothing implements.'); writeFileSync(f, JSON.stringify(b)); } },
  { rule: 'C4', mutate: g => edit(g, 'OUTPUT.md', s => s.replace('Regression test for the single download (R-4, E-3)', 'Regression test for the single download (R-4)')) },
  { rule: 'C5', mutate: g => edit(g, 'TODO.md', s => s.replace('Define the request type. (R-3)', 'Define the request type. (R-4)')) },
  { rule: 'C6', mutate: g => edit(g, 'EVIDENCE.md', s => s.replace(/(\| \[R-1\][^\n]*\n)/, '$1| [R-7] An extra row. | EV-1 | PASS |\n')) },
  { rule: 'C6', note: 'missing row', mutate: g => edit(g, 'EVIDENCE.md', s => s.replace(/\| \[R-2\][^\n]*\n/, '')) },
  { rule: 'B1', mutate: g => editJson(g, 'packet.json', p => { p.bead.ref = 'upcozm-gone000'; }), also: r => r.info.some(l => l.includes('skipped')) },
  { rule: 'B3', opts: { scope: ['AC-1', 'AC-2', 'BR-1', 'BR-2', 'BR-3', 'AC-7'] }, mutate: () => {} },
  { rule: 'B4', opts: { scope: ['AC-1', 'BR-1'] }, mutate: () => {} },
  { rule: 'B5', mutate: async g => { writeFileSync(join(g.root, 'lib', 'extra.dart'), 'void extra() {}\n'); commitAll(g.root, 'no trailer'); await reprove(g); },
    also: r => /^commit [0-9a-f]{7,}$/.test(r.violations[0]?.file ?? '') && r.violations[0]?.reason === 'no Refs: trailer names upcozm-fix0001'
      && (r.violations[0]?.fix ?? '').startsWith('git rebase ') && (r.violations[0]?.fix ?? '').includes('--trailer "Refs: upcozm-fix0001"') },
  { rule: 'B5', note: 'ref in the body only', mutate: async g => { writeFileSync(join(g.root, 'lib', 'extra.dart'), 'void extra() {}\n'); commitAll(g.root, 'body names it\n\nThis is for upcozm-fix0001, honestly.'); await reprove(g); } },
  { rule: 'P1', note: 'skip info', mutate: g => unlinkSync(join(g.dir, 'TODO.md')), also: r => r.info.some(l => l.startsWith('info: C5 skipped: TODO.md is missing')) },
  { rule: 'G2', mutate: g => editJson(g, 'sources.json', s => { s['E-2'][0].path = 'docs/architect/M09-nope/contract.yaml'; }) },
  { rule: 'G2', note: 'kind', mutate: g => editJson(g, 'sources.json', s => { s['AC-1'].push({ kind: 'rumour' }); }) },
  { rule: 'G3', mutate: g => editJson(g, 'sources.json', s => { s['BR-3'] = [{ kind: 'kg', id: '9d01aa27', category: 'insight', lifecycle: 'hypothesis', confidence: 0.3, summary: 'x' }]; }) },
  { rule: 'X0', opts: { emptyDiff: true }, mutate: () => {} },
  { rule: 'X1', mutate: async g => { edit(g, 'OUTPUT.md', s => s.replace('Audit log test (R-5)', 'Audit log test `file:lib/missing.dart` (R-5)')); await g.resync(); } },
  { rule: 'X1', note: 'line', mutate: async g => { edit(g, 'OUTPUT.md', s => s.replace('Audit log test (R-5)', 'Audit log test `file:lib/export.dart:99` (R-5)')); await g.resync(); } },
  { rule: 'X2', mutate: async g => { edit(g, 'OUTPUT.md', s => s.replace('::rejects 501 invoices', '::rejects 502 invoices')); await g.resync(); }, also: r => /^no test named "rejects 502 invoices" in test\/export_test\.dart at the head [0-9a-f]{7}$/.test(r.violations[0]?.reason ?? '') },
  { rule: 'X3', mutate: g => { const runs = join(g.dir, 'runs'); const f = readdirSync(runs).find(n => n.endsWith('.json')) as string; const rec = JSON.parse(readFileSync(join(runs, f), 'utf-8')); rec.exit_code = 1; writeFileSync(join(runs, f), JSON.stringify(rec)); } },
  { rule: 'X3', note: 'cited run missing', mutate: g => { const runs = join(g.dir, 'runs'); const f = readdirSync(runs).find(n => n.endsWith('.json')) as string; unlinkSync(join(runs, f)); } },
  { rule: 'X4', mutate: g => injectRun(g, 'make nothere'), also: r => r.violations[0]?.reason.includes('nothere') === true },
  { rule: 'E1', mutate: g => edit(g, 'EVIDENCE.md', s => s.replace(/(\[EV-2\][^\n]*), exit 0/, '$1, exit 7')) },
  { rule: 'E1', note: 'test result', mutate: g => edit(g, 'EVIDENCE.md', s => s.replace(/^- run:(r-[0-9a-f]{8}) exit 0/m, '- run:$1 exit 9')) },
  { rule: 'E1', note: 'status cell', mutate: g => edit(g, 'EVIDENCE.md', s => s.replace('| [R-1] User can export up to 500 invoices. | EV-3 | PASS |', '| [R-1] User can export up to 500 invoices. | EV-3 | NOT_PROVEN |').replace(/## 5\. Notes\n/, '## 5. Notes\n- [R-1] not proven: hand edit\n')) },
  { rule: 'X3', note: 'E rules skipped', mutate: g => { const runs = join(g.dir, 'runs'); const f = readdirSync(runs).find(n => n.endsWith('.json')) as string; const rec = JSON.parse(readFileSync(join(runs, f), 'utf-8')); rec.exit_code = 1; writeFileSync(join(runs, f), JSON.stringify(rec)); }, also: r => r.info.some(l => l.startsWith('info: E rules skipped')) },
  { rule: 'E1,E2,W4', note: 'stale diff: the Diff hash line is stale too (MED-2)', mutate: g => { writeFileSync(join(g.root, 'lib', 'export.dart'), 'void later() {}\n'); commitAll(g.root, withRefs('after the runs', g.beadRef)); } },
  { rule: 'E3,W4', mutate: async g => { await g.capture(['EV-4'], ['make', 'fail']); await g.resync(); } },
  { rule: 'E4,W4', complete: false, mutate: async g => { writeFileSync(join(g.root, 'scratch.txt'), 'x'); await g.capture(['EV-4'], ['make', 'gate'], true); unlinkSync(join(g.root, 'scratch.txt')); await g.resync(); } },
  { rule: 'I3', mutate: g => edit(g, 'TODO.md', s => s.replace('Define the request type. (R-3)', 'Define the request type. (R-3) (after T-9.9)')) },
  { rule: 'I3', note: 'itself', mutate: g => edit(g, 'TODO.md', s => s.replace('Define the request type. (R-3)', 'Define the request type. (R-3) (after T-1.1)')), also: r => r.violations[0]?.reason === 'after T-1.1, the task itself' },
  { rule: 'I3', note: 'later phase', mutate: g => edit(g, 'TODO.md', s => s.replace('Define the request type. (R-3)', 'Define the request type. (R-3) (after T-2.1)')), also: r => r.violations[0]?.reason.includes('later phase') },
  { rule: 'I3', note: 'cycle', mutate: g => edit(g, 'TODO.md', s => s.replace('Define the request type. (R-3)', 'Define the request type. (R-3) (after T-1.2)').replace('Resolve permitted invoices. (R-2)', 'Resolve permitted invoices. (R-2) (after T-1.1)')), also: r => r.violations.length === 2 && r.violations.every(v => v.reason.includes('cycle')) },
  { rule: 'E4,W4', note: 'no captured proof', complete: false, mutate: async g => { const runs = join(g.dir, 'runs'); for (const n of readdirSync(runs).filter(x => x.endsWith('.json'))) { if (JSON.parse(readFileSync(join(runs, n), 'utf-8')).rows.includes('EV-4')) unlinkSync(join(runs, n)); } await g.resync(); },
    also: r => r.violations.some(v => v.rule === 'W4' && v.reason.includes('no captured proof')) },
  { rule: 'E7,W4', note: 'no captured proof, --complete', mutate: async g => { const runs = join(g.dir, 'runs'); for (const n of readdirSync(runs).filter(x => x.endsWith('.json'))) { if (JSON.parse(readFileSync(join(runs, n), 'utf-8')).rows.includes('EV-4')) unlinkSync(join(runs, n)); } await g.resync(); },
    also: r => r.violations.some(v => v.rule === 'W4' && v.reason.includes('no captured proof')) },
  { rule: 'E5,W5', note: 'after', mutate: g => edit(g, 'TODO.md', s => s.replace('Resolve permitted invoices. (R-2)', 'Resolve permitted invoices. (R-2) (after T-1.1)').replace('- [x] [T-1.1]', '- [ ] [T-1.1]')),
    also: r => r.violations.some(v => v.rule === 'W5' && v.item === 'T-1.2' && v.reason === 'ticked before its blocker T-1.1') },
  { rule: 'E1,E2', note: 'stale run is W4 only under --complete', complete: false, mutate: g => { writeFileSync(join(g.root, 'lib', 'export.dart'), 'void later() {}\n'); commitAll(g.root, withRefs('after the runs', g.beadRef)); } },
  { rule: 'E5,W5', mutate: g => edit(g, 'TODO.md', s => s.replace('- [x] [T-3.2]', '- [ ] [T-3.2]')) },
  { rule: 'E6', mutate: g => edit(g, 'EVIDENCE.md', s => s.replace('- PR: feat/bulk-export', '- PR: feat/other')) },
  { rule: 'E6', note: 'related', mutate: g => edit(g, 'EVIDENCE.md', s => s.replace('- Related: none', '- Related: !212 (depends_on)')) },
  { rule: 'E7,W4', mutate: async g => { writeFileSync(join(g.root, 'scratch.txt'), 'x'); await g.capture(['EV-4'], ['make', 'gate'], true); unlinkSync(join(g.root, 'scratch.txt')); await g.resync(); } },
  { rule: 'E7', note: 'floor', mutate: async g => {
      writeFileSync(join(g.root, 'scratch.txt'), 'x');
      await g.capture(['EV-1', 'EV-3'], ['make', 'gate', 'TEST=test/export_test.dart'], true);
      await g.capture(['EV-2', 'EV-4', 'EV-5'], ['make', 'gate'], true);
      unlinkSync(join(g.root, 'scratch.txt')); await g.resync();
      edit(g, 'EVIDENCE.md', s => s.replace(/## 5\. Notes\n[\s\S]*$/, `## 5. Notes\n${['R-1', 'R-2', 'R-3', 'R-4', 'R-5', 'EV-1', 'EV-2', 'EV-3', 'EV-4', 'EV-5'].map(id => `- [${id}] not proven: needs a device`).join('\n')}\n`));
    }, also: r => r.violations.every(v => v.reason === 'no pass row proves it') },
  { rule: 'E7', note: 'one requirement', mutate: async g => {
      writeFileSync(join(g.root, 'scratch.txt'), 'x'); await g.capture(['EV-5'], ['make', 'gate'], true); unlinkSync(join(g.root, 'scratch.txt')); await g.resync();
      edit(g, 'EVIDENCE.md', s => s.replace(/## 5\. Notes\n[\s\S]*$/, '## 5. Notes\n- [EV-5] not proven: no audit store here\n- [R-5] not proven: EV-5 is not proven\n'));
    }, also: r => r.violations.length === 1 && r.violations[0].item === 'R-5' && r.violations[0].reason === 'no pass row proves it' },
];

const good = await makeGoodPacket();
try {
  const r = await lint(good);
  assert(r.exitCode === 0 && r.violations.length === 0, 'the good packet lints clean with --complete', r.violations.map(v => v.rule + ' ' + v.reason).join('; '));
  assert(r.info.some(l => l.startsWith('info: bead read from the sync folder')), 'info: the bead came from the sync folder');
  assert(r.info.some(l => l.startsWith('info: P4 ')), 'info only: P4 for unstamped slots under --complete');
} finally { good.cleanup(); }

for (const c of CASES) {
  const g = await makeGoodPacket(c.opts);
  try {
    await c.mutate(g);
    const r = await lint(g, c.complete ?? true);
    const label = `${c.rule}${c.note ? ` (${c.note})` : ''}`;
    assert(ids(r) === c.rule && (c.also ? c.also(r) : true), `${label}: exactly ${c.rule}`, `got [${ids(r)}] ${r.violations.map(v => `${v.rule} ${v.file}:${v.line ?? ''} ${v.item ?? ''} ${v.reason}`).join(' / ')}`);
  } finally { g.cleanup(); }
}

// L4: a misplaced "(after ...)" is only text; lint says so
{
  const g = await makeGoodPacket();
  try {
    edit(g, 'TODO.md', s => s.replace('Define the request type. (R-3)', 'Define the request (After T-1.2) type. (R-3)'));
    const r = await lint(g);
    assert(r.exitCode === 0 && r.info.some(l => l.includes('T-1.1') && l.includes('"(after" in the task text')), 'a misplaced (after ...) gives an info line', r.info.join('; ') + r.lines.join('; '));
  } finally { g.cleanup(); }
}

// B5: the fix line of links 6.1 makes it pass; the locked key set to false skips it
{
  const g = await makeGoodPacket();
  try {
    writeFileSync(join(g.root, 'lib', 'extra.dart'), 'void extra() {}\n'); commitAll(g.root, 'no trailer'); await reprove(g);
    let r = await lint(g);
    const fix = (r.violations.find(v => v.rule === 'B5')?.fix ?? '').split(', then a force push')[0];
    const sh = spawnSync('bash', ['-c', fix], { cwd: g.root, env: { ...process.env, ...GIT_ENV, GIT_EDITOR: 'true' }, encoding: 'utf-8' });
    assert(fix.length > 0 && sh.status === 0, 'B5 fix line runs', sh.stderr);
    r = await lint(g);
    assert(r.exitCode === 0, 'after the fix line the packet lints clean (the content, so the diff hash, is unchanged)', r.lines.join('; '));
  } finally { g.cleanup(); }
  const dot = await makeGoodPacket();
  try {
    writeFileSync(join(dot.root, 'lib', 'extra.dart'), 'void extra() {}\n'); commitAll(dot.root, `trailing dot\n\nRefs: ${dot.beadRef}.`); await reprove(dot);
    const r = await lint(dot);
    assert(!r.violations.some(v => v.rule === 'B5'), 'B5: a trailer "Refs: <ref>." (trailing punctuation) passes', r.lines.join('; '));
  } finally { dot.cleanup(); }
  const off = await makeGoodPacket({ shared: { gate: { require_validation: false, accepted_status: ['pass'], require_bead_ref: false } } });
  try {
    writeFileSync(join(off.root, 'lib', 'extra.dart'), 'void extra() {}\n'); commitAll(off.root, 'no trailer'); await reprove(off);
    const r = await lint(off);
    assert(r.exitCode === 0, 'pr.gate.require_bead_ref false skips B5', r.lines.join('; '));
  } finally { off.cleanup(); }
}

// B5 (sub-project 6, decision 05566306): a commit of KG data paths only (a committed hand-over folder) is not judged
{
  const g = await makeGoodPacket();
  try {
    const ho = join(g.root, '.knowledge-graph', 'reports', 'pr', g.id);
    mkdirSync(ho, { recursive: true });
    writeFileSync(join(ho, 'EVIDENCE.md'), 'hand-over copy\n');
    commitAll(g.root, 'hand-over without a trailer');
    let r = await lint(g);
    assert(r.exitCode === 0 && r.info.some(l => /^info: B5 commit [0-9a-f]+ changes only KG data paths of this project \(under \.knowledge-graph\/\); not judged$/.test(l)), 'B5: a KG-data-only commit without a trailer is an info line', r.lines.join('; ') + ' / ' + r.info.join('; '));
    writeFileSync(join(g.root, 'lib', 'extra.dart'), 'void extra() {}\n');
    writeFileSync(join(ho, 'EVIDENCE.md'), 'hand-over copy 2\n');
    commitAll(g.root, 'code and hand-over, no trailer'); await reprove(g);
    r = await lint(g);
    assert(r.violations.filter(v => v.rule === 'B5').length === 1, 'B5: a commit that also changes code is still judged', r.lines.join('; '));
  } finally { g.cleanup(); }
}

// scope: an unscoped criterion without a requirement is not C1; a carried one passes B4
{
  const g = await makeGoodPacket({ scope: ['AC-1', 'BR-1', 'BR-2', 'BR-3'], related: [{ ref: 'feat/bulk-later', relation: 'follows', carries: ['AC-2'] }] });
  try {
    const f = join(g.kgDir, 'sync', 'chunks', `${g.beadRef}.json`);
    const b = JSON.parse(readFileSync(f, 'utf-8')); b.content += '\n- [AC-3] Out of scope here.'; writeFileSync(f, JSON.stringify(b));
    editJson(g, 'packet.json', p => { p.related[0].carries.push('AC-3'); });
    await g.resync();
    const r = await lint(g);
    assert(r.exitCode === 0, 'scope: unscoped AC-3 without a requirement is not C1, and B4 passes when a related entry carries it', r.lines.join('; '));
  } finally { g.cleanup(); }
}

{
  const g = await makeGoodPacket();
  try {
    editJson(g, 'sources.json', s => { s['BR-1'].unshift({ kind: 'kg', id: 'aa', category: 'rule', lifecycle: 'hypothesis', confidence: 0.3, summary: 'x' }); });
    assert((await lint(g)).exitCode === 0, 'G3: a human source on the same item confirms a hypothesis');
    editJson(g, 'packet.json', p => { p.grounding.kg = 'empty'; });
    assert((await lint(g)).info.some(l => l.includes('grounding.kg is "empty"')), 'grounding.kg empty is an info line');
  } finally { g.cleanup(); }
}

{
  const g = await makeGoodPacket();
  try {
    edit(g, 'OUTPUT.md', s => s.replace('Authorization test (R-2, E-2)', 'Authorization test `test:test/export_test.dart::exports selected invoices` (R-2, E-2)'));
    await g.resync();
    const r = await lint(g);
    assert(r.exitCode === 0 && r.info.some(l => l.startsWith('info: X5 OUTPUT.md EV-2: cites test/export_test.dart')), 'X5: a cited test no proving run names is an info line, not a violation', r.lines.join('; '));
  } finally { g.cleanup(); }
}

// E7 with a reason passes (EV-4 and R-4 not proven, R-4 still has EV-1)
{
  const g = await makeGoodPacket();
  try {
    writeFileSync(join(g.root, 'scratch.txt'), 'x'); await g.capture(['EV-4'], ['make', 'gate'], true); unlinkSync(join(g.root, 'scratch.txt')); await g.resync();
    edit(g, 'EVIDENCE.md', s => s.replace(/## 5\. Notes\n[\s\S]*$/, '## 5. Notes\n- [EV-4] not proven: needs a real device\n- [R-4] not proven: EV-4 needs a real device\n'));
    const r = await lint(g);
    assert(r.exitCode === 0, 'E7: a not_proven row with a reason in the notes passes', r.lines.join('; '));
  } finally { g.cleanup(); }
}


// HIGH-1: a missing diff hash under --complete is X0; without --complete only an info line
{
  const g = await makeGoodPacket();
  try {
    writeFileSync(join(g.root, 'lib', 'export.dart'), 'void later() {}\n'); commitAll(g.root, withRefs('after the runs', g.beadRef));
    gitc(g.root, 'update-ref', '-d', 'refs/remotes/origin/main');
    const r = await lint(g, true);
    assert(r.exitCode !== 0 && r.violations.some(v => v.rule === 'X0' && v.reason.startsWith('cannot compute the diff hash:')), 'HIGH-1: --complete without a diff hash is X0', r.lines.join('; '));
    const r2 = await lint(g, false);
    assert(!r2.violations.some(v => v.rule === 'X0') && r2.info.some(l => l.startsWith('info: no diff hash')), 'HIGH-1: without --complete only an info line', r2.lines.join('; '));
  } finally { g.cleanup(); }
}

// MED-2: a Diff hash line that is not the current diff is E1
{
  const g = await makeGoodPacket();
  try {
    edit(g, 'EVIDENCE.md', s => s.replace(/^Diff hash: sha256:[0-9a-f]{64}/m, 'Diff hash: sha256:' + 'a'.repeat(64)));
    const r = await lint(g);
    assert(r.violations.some(v => v.rule === 'E1' && v.reason.startsWith('test result is for diff ')), 'MED-2: stale Diff hash line is E1', r.lines.join('; '));
  } finally { g.cleanup(); }
}

// MED-4: skipped-rule info lines do not print on every lint
{
  const h = await makeGoodPacket();
  try {
    const r = await lint(h);
    assert(!r.info.some(l => l.includes('will not run')), 'MED-4: no "will not run" info in lint output', r.info.join('; '));
    // an old packet that still holds claims: one info line, nothing else changes
    editJson(h, 'packet.json', p => { p.claims = [{ id: 'H-1', text: 'a claim' }, { id: 'H-2', text: 'another' }]; });
    const r2 = await lint(h);
    assert(r2.exitCode === 0 && r2.info.includes('info: packet bulk-export holds claims (H-1, H-2); write each as a required proof item'), 'old claims: one info line', r2.info.join('; '));
  } finally { h.cleanup(); }
}

// LOW-6: X4 cannot decide -> info, not violation
{
  const check = async (name: string, argv: string[] | null, makefile: string, expectViolation: boolean, expectInfo: boolean) => {
    const g = await makeGoodPacket();
    try {
      // a path leading outside the repository cannot be recorded any more: such a record is written straight to the ledger
      if (argv && argv[0].startsWith('/')) await injectRun(g, argv.join(' '));
      else if (argv) { await g.capture(['EV-1', 'EV-2', 'EV-3', 'EV-4', 'EV-5'], argv, true); await g.resync(); }
      // X4 reads the Makefile at the head of the change, so the Makefile under test is committed
      writeFileSync(join(g.root, 'Makefile'), makefile);
      commitAll(g.root, withRefs('makefile', g.beadRef));
      const r = await lint(g);
      const x4 = r.violations.filter(v => v.rule === 'X4');
      assert(expectViolation ? x4.length > 0 : x4.length === 0, `LOW-6: ${name}`, r.lines.join('; '));
      if (expectInfo) assert(r.info.some(l => l.startsWith('info: X4')), `LOW-6: ${name} gives an info line`, r.info.join('; '));
    } finally { g.cleanup(); }
  };
  await check('make -C is not decided', ['make', '-C', '.', 'gate'], 'gate:\n\t@echo\n', false, true);
  await check('make -f is not decided', ['make', '-f', 'Makefile', 'gate'], 'gate:\n\t@echo\n', false, true);
  await check('a Makefile with include is not decided', null, 'include other.mk\n', false, true);
  await check('an absolute command path is an X4 violation', ['/usr/bin/true'], 'gate:\n\t@echo\n', true, false);
  await check('`lint gate:` counts as the gate target', null, 'lint gate:\n\t@echo\n', false, false);
  await check('a missing plain target is still X4', null, 'gates:\n\t@echo\n', true, false);
}

// EV-6 (R-5): a `file:` citation printed by a run is copied into the test-result section and is not judged; the same one in the notes is
{
  const g = await makeGoodPacket();
  try {
    await injectRun(g, 'make gate', { tail: 'see file:lib/nothere.dart' });
    assert(readFileSync(join(g.dir, 'EVIDENCE.md'), 'utf-8').includes('file:lib/nothere.dart'), 'EV-6: the run output tail is copied into EVIDENCE.md');
    let r = await lint(g);
    assert(!r.violations.some(v => v.rule === 'X1'), 'EV-6: a file: citation of a missing path inside the copied run output gives no X1 line', r.lines.join('; '));
    edit(g, 'EVIDENCE.md', s => s.replace(/## 5\. Notes\n/, '## 5. Notes\nSee `file:lib/nothere.dart`.\n')); await g.resync();
    r = await lint(g);
    assert(r.violations.filter(v => v.rule === 'X1').length === 1, 'EV-6: the same citation in the notes is still X1', r.lines.join('; '));
  } finally { g.cleanup(); }
}

// Proof commands (EV-2): X4 judges every cited run's command at the head, from its text and the head tree only
{
  const x4 = (r: LintRun) => r.violations.filter(v => v.rule === 'X4');
  const commit = (g: GoodPacket, msg: string) => commitAll(g.root, withRefs(msg, g.beadRef));
  const bad: Array<[string, string, string, ((g: GoodPacket) => void) | null]> = [
    ['an absolute path', '/usr/bin/true', 'machine path', null],
    ['a path leaving the repository', 'bash ../outside/x.sh', 'machine path', null],
    ['a committed symbolic link to /tmp', 'bash link-out/x.sh', 'symbolic link', g => { symlinkSync('/tmp', join(g.root, 'link-out')); commit(g, 'link'); }],
  ];
  for (const [name, cmd, why, prep] of bad) {
    const g = await makeGoodPacket();
    try {
      if (prep) { prep(g); await reprove(g); }
      const id = await injectRun(g, cmd);
      const r = await lint(g);
      assert(x4(r).length === 1 && x4(r)[0].item === id && x4(r)[0].reason.includes(why) && x4(r)[0].reason.includes(cmd.split(' ').pop() as string) && (x4(r)[0].fix ?? '').includes('commit the script'), `X4: ${name} fails with the piece and the reason`, r.lines.join('; '));
      const gate = g.kg(['pr', 'gate']);
      assert(gate.status !== 0 && (gate.out + gate.errOut).includes('X4'), `gate: ${name} fails X4`, gate.out + gate.errOut);
    } finally { g.cleanup(); }
  }
  {
    const g = await makeGoodPacket();
    try {
      await injectRun(g, 'node dist/cli.js');
      const without = x4(await lint(g)).map(v => v.reason);
      mkdirSync(join(g.root, 'dist'), { recursive: true }); writeFileSync(join(g.root, 'dist', 'cli.js'), '1\n');
      const withFile = x4(await lint(g)).map(v => v.reason);
      assert(without.length === 0 && JSON.stringify(without) === JSON.stringify(withFile), 'X4: the same record gives the same lines with and without an ignored file of that name on disk', `${without} / ${withFile}`);
    } finally { g.cleanup(); }
  }
  {
    const g = await makeGoodPacket();
    try {
      mkdirSync(join(g.root, 'scripts'), { recursive: true });
      writeFileSync(join(g.root, 'scripts', 'x.sh'), 'echo x\n'); writeFileSync(join(g.root, 'scripts', 'x-test.ts'), 'console.log(1)\n');
      commit(g, 'scripts'); await reprove(g);
      for (const cmd of ['bash scripts/x.sh', 'ls scripts/', 'npx tsx scripts/x-test.ts']) {
        await injectRun(g, cmd);
        assert(x4(await lint(g)).length === 0, `X4: a committed script, folder or test passes: ${cmd}`);
      }
      await injectRun(g, 'bash scripts/x.sh');
      unlinkSync(join(g.root, 'scripts', 'x.sh')); commit(g, 'drop the script');
      const r = await lint(g);
      assert(r.violations.some(v => v.rule === 'E2'), 'a script deleted after the run changes the diff: E2 reports the run as stale', r.lines.join('; '));
    } finally { g.cleanup(); }
  }
  {
    // E-3: a project in a repository subfolder judges paths against the top level
    const pcMod = await import('../src/pr/proof-command.js').catch(() => null);
    const repo = makeRepo('kg-pr-sub-');
    try {
      mkdirSync(join(repo.root, 'proj'), { recursive: true }); mkdirSync(join(repo.root, 'tools'), { recursive: true });
      writeFileSync(join(repo.root, 'tools', 'x.sh'), 'echo x\n'); writeFileSync(join(repo.root, 'proj', 'a.txt'), 'a\n');
      commitAll(repo.root, 'sub');
      const judge = (words: string[]) => pcMod?.checkProofCommand({ mode: 'lint', root: join(repo.root, 'proj'), head: 'HEAD', words }) ?? null;
      assert(judge(['bash', '../tools/x.sh'])?.length === 0, 'a project in a subfolder accepts bash ../tools/x.sh (committed above the project)');
      const above = judge(['bash', '../../x.sh']);
      assert(above?.length === 1 && above[0].reason.includes('machine path'), 'a path above the top level is a machine path');
    } finally { repo.cleanup(); }
  }
}

// Proof commands, code review findings (EV-6)
{
  const x4 = (r: LintRun) => r.violations.filter(v => v.rule === 'X4');
  const pcMod = await import('../src/pr/proof-command.js').catch(() => null);
  {
    const g = await makeGoodPacket();
    try {
      await injectRun(g, 'sh -c "unterminated');
      const r: LintRun | null = await lint(g).catch(() => null);
      assert(!!r && x4(r).length === 1 && x4(r)[0].reason.includes('cannot be split'), 'X4: a command splitCommand cannot split is one X4 line, never a crash', r ? r.lines.join('; ') : 'lint threw');
    } finally { g.cleanup(); }
  }
  {
    const repo = makeRepo('kg-pr-head-');
    try {
      const res = pcMod?.checkProofCommand({ mode: 'lint', root: repo.root, head: '0'.repeat(40), words: ['bash', 'x.sh'] }) ?? null;
      assert(res?.length === 1 && `${res[0].piece} ${res[0].reason}`.includes('is not available') && `${res[0].piece} ${res[0].reason}`.includes('0000000'), 'a head that is not available is one problem, not a pass', JSON.stringify(res));
    } finally { repo.cleanup(); }
  }
  {
    // an ignored, uncommitted symbolic link on disk changes nothing: lint reads the head tree only
    const g = await makeGoodPacket();
    try {
      writeFileSync(join(g.root, '.gitignore'), 'link-out\n'); commitAll(g.root, withRefs('ignore', g.beadRef)); await reprove(g);
      await injectRun(g, 'bash link-out/x.sh');
      const without = x4(await lint(g)).map(v => v.reason);
      symlinkSync('/tmp', join(g.root, 'link-out'));
      const withLink = x4(await lint(g)).map(v => v.reason);
      assert(without.length === 0 && JSON.stringify(without) === JSON.stringify(withLink), 'X4: an ignored uncommitted symbolic link on disk adds no X4 line', `${without} / ${withLink}`);
    } finally { g.cleanup(); }
  }
  {
    // one head-tree read per lint: a command of 60 path words costs a fixed number of git processes for X4
    const g = await makeGoodPacket();
    const wrap = join(g.repo.tmp, 'gitwrap'); const log = join(g.repo.tmp, 'git.log');
    const realGit = spawnSync('bash', ['-c', 'command -v git'], { encoding: 'utf-8' }).stdout.trim();
    const oldPath = process.env.PATH;
    try {
      mkdirSync(wrap, { recursive: true });
      writeFileSync(join(wrap, 'git'), `#!/bin/sh\necho "$@" >> "${log}"\nexec "${realGit}" "$@"\n`, { mode: 0o755 });
      const words = Array.from({ length: 60 }, (_, i) => `d${i}/e${i}/f${i}.txt`).join(' ');
      await injectRun(g, `bash scripts/x.sh ${words}`);
      process.env.PATH = `${wrap}:${oldPath}`;
      await lint(g);
      const n = readFileSync(log, 'utf-8').split('\n').filter(l => /\b(ls-tree|cat-file)\b/.test(l) || /\bshow\b.*(Makefile|package\.json)$/.test(l)).length;
      assert(n <= 6, `X4: a command of 60 path words reads the head with at most 6 git processes (got ${n})`, String(n));
    } finally { process.env.PATH = oldPath; g.cleanup(); }
  }
}

// U4b: a short packet. Placeholders fail P3 (the short text is a P3 source, in the packet files and in the bead);
// once every placeholder is filled, the failing-test proof is captured and the tasks are ticked, `lint --complete` is clean.
{
  const fx = makePrProject();
  try {
    const fill = (s: string) => s.replace(/<[^<>\n]+>/g, 'Concrete text.');
    const rulesOf = (out: string) => [...new Set([...out.matchAll(/^([A-Z]\d+) /gm)].map(m => m[1]))];
    gitc(fx.root, 'checkout', '-q', '-b', 'fix/quick');
    writeFileSync(join(fx.root, 'lib', 'export.dart'), 'void exportInvoices() { /* fixed */ }\n');
    commitAll(fx.root, withRefs('fix', 'upcozm-short01'));
    const epic = readFileSync(join(shippedTemplatesDir(), 'short', 'EPIC.md'), 'utf-8');
    const epicBody = epic.slice(epic.indexOf('\n') + 1);
    writeBead(fx.kgDir, 'upcozm-short01', 'Export crash', epicBody, 1);
    assert(fx.kg(['pr', 'new', 'quick', '--bead', 'upcozm-short01', '--short']).status === 0, 'short packet: kg pr new --short');
    const dir = join(packetsDir(fx.kgDir), 'quick');
    const before = fx.kg(['pr', 'lint', '--complete']);
    const bRules = rulesOf(before.out);
    assert(before.status === 1 && bRules.includes('P3') && before.out.includes('P3 EPIC.md') && before.out.includes('P3 TODO.md') && before.out.includes('P3 OUTPUT.md') && before.out.includes('P3 EVIDENCE.md'), 'short packet with placeholders: P3 in the bead and in every file', before.out);
    writeBead(fx.kgDir, 'upcozm-short01', 'Export crash', fill(epicBody), 1);
    for (const f of ['TODO.md', 'OUTPUT.md']) {
      let t = fill(readFileSync(join(dir, f), 'utf-8'));
      if (f === 'OUTPUT.md') t = t.replace('- [ ] [R-1]', '- [x] [R-1]').replace('- [ ] [EV-1] Concrete text.', '- [ ] [EV-1] Fix test `test:test/export_test.dart::exports selected invoices`');
      writeFileSync(join(dir, f), t);
    }
    assert(fx.kg(['pr', 'tick', 'T-1.1']).status === 0, 'short packet: T-1.1 ticks with no passing proof (it serves E-1)');
    assert(fx.kg(['pr', 'tick', 'T-1.2']).status === 0, 'short packet: T-1.2 ticks');
    assert(fx.kg(['pr', 'tick', 'T-1.3']).status !== 0, 'short packet: T-1.3 (EV-1) is refused before the proof exists');
    assert(fx.kg(['pr', 'evidence', 'run', '--row', 'EV-1', '--', 'make', 'gate', 'TEST=test/export_test.dart']).status === 0, 'short packet: the proof run is recorded');
    assert(fx.kg(['pr', 'evidence', 'sync']).status === 0, 'short packet: evidence sync');
    assert(fx.kg(['pr', 'tick', 'T-1.3']).status === 0, 'short packet: T-1.3 ticks once the proof passes');
    const after = fx.kg(['pr', 'lint', '--complete']);
    assert(after.status === 0 && !/^[A-Z]\d+ /m.test(after.out), 'a filled short packet: lint --complete has no violation (no C, E3, P3, X)', after.out);
    // what remains is info only: P4 (nobody stamped the files), "step beads not synced" (the fixture has no session id),
    // the bead read from the sync folder, and the bead edited after the packet was written (this test filled it in)
    const infos = after.errOut.split('\n').filter(l => l.startsWith('info:')).filter(l => !/^info: (P4 |step beads not synced|bead read from the sync folder|bead content changed)/.test(l));
    assert(infos.length === 0, 'a filled short packet: only the P4, step-sync, bead-read and bead-changed info lines remain', infos.join('; '));
  } finally { fx.cleanup(); }
}

// U6b: an attached file is a proof like a run (kind file): its table (E1), its integrity (X3) and its staleness (E2) are judged
{
  const g = await makeGoodPacket();
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'kg-u6b-lint-')));
  try {
    const shot = join(scratch, 'shot.png'); writeFileSync(shot, 'png-bytes');
    const rec = attachFile({ root: g.root, packetDir: g.dir, packet: readPacket(g.dir), remote: 'origin', rows: ['EV-1'], source: shot, steps: 'Open the app; tap export', by: 'test' });
    const unsynced = await lint(g, false);
    assert(unsynced.violations.some(v => v.rule === 'E1' && v.reason === 'evidence files table differs from the ledger' && v.fix === 'kg pr evidence sync'), 'U6b E1: an attached file missing from the evidence-files table', unsynced.lines.join('; '));
    await g.resync();
    const clean = await lint(g, false);
    assert(clean.violations.length === 0, 'U6b: after evidence sync the packet lints clean', clean.lines.join('; '));
    edit(g, 'EVIDENCE.md', s => s.replace('| Open the app; tap export |', '| something else |'));
    const hand = await lint(g, false);
    assert(ids(hand) === 'E1' && hand.violations[0].reason === 'evidence files table differs from the ledger', 'U6b E1: a hand-edited cell of the files table (and nothing else fires)', hand.lines.join('; '));
    await g.resync();
    // X3: the stored copy must be what was recorded; a missing copy is info (a teammate's restored packet)
    writeFileSync(join(g.dir, rec.file_name as string), 'tampered');
    const tampered = await lint(g, false);
    assert(tampered.violations.some(v => v.rule === 'X3' && v.reason.includes('the file changed after it was attached')) && tampered.info.some(l => l.startsWith('info: E rules skipped')), 'U6b X3: a stored file edited after attach', tampered.lines.join('; '));
    unlinkSync(join(g.dir, rec.file_name as string));
    const gone = await lint(g, false);
    assert(gone.violations.length === 0 && gone.info.some(l => l.startsWith(`info: X3 ${rec.file_name}`) && l.includes('is not on this machine')), 'U6b X3: a stored file missing on this machine is an info line, not a violation', gone.lines.join('; ') + gone.info.join('; '));
    writeFileSync(join(g.dir, rec.file_name as string), 'png-bytes');
    // E2: after a commit the file is stale like a run, and the fix names attach
    writeFileSync(join(g.root, 'lib', 'export.dart'), 'void later() {}\n'); commitAll(g.root, withRefs('later', g.beadRef));
    const stale = await lint(g);
    assert(stale.violations.some(v => v.rule === 'E2' && v.reason.startsWith(`file ${rec.id} was captured for diff`) && v.fix?.startsWith('kg pr evidence attach --row EV-1 ')), 'U6b E2: a stale attached file, with an attach fix', stale.lines.join('; '));
  } finally { rmSync(scratch, { recursive: true, force: true }); g.cleanup(); }
}

// EV-1 (packet epic-citations-at-base): the Epic's file and test citations are read at the merge base, the other files' at the head
{
  const rev = (g: GoodPacket) => gitc(g.root, 'rev-parse', 'HEAD').slice(0, 7);
  const base = (g: GoodPacket) => gitc(g.root, 'merge-base', 'HEAD', 'origin/main').slice(0, 7);
  /** The Epic with one citation added to its BR-1 line (same ids, same text otherwise). */
  const epicCite = (g: GoodPacket, cite: string) => {
    const content: string = JSON.parse(readFileSync(join(g.kgDir, 'sync', 'chunks', `${g.beadRef}.json`), 'utf-8')).content;
    const description = content.split('\n').slice(2).join('\n').replace('Only accessible invoices can be exported.', `Only accessible invoices can be exported. \`${cite}\``);
    writeBead(g.kgDir, g.beadRef, 'Bulk invoice export', description, 1, 'Kiet');
  };
  const fileCite = (g: GoodPacket, file: string, from: string, cite: string) => edit(g, file, s => s.replace(from, from.replace(/ \(/, ` \`${cite}\` (`)));
  const inOutput = (g: GoodPacket, cite: string) => fileCite(g, 'OUTPUT.md', 'Audit log test (R-5)', cite);
  const inTask = (g: GoodPacket, cite: string) => fileCite(g, 'TODO.md', 'Define the request type. (R-3)', cite);
  const delExport = (g: GoodPacket) => { gitc(g.root, 'rm', '-q', 'lib/export.dart'); };
  const dropFail = (g: GoodPacket) => writeFileSync(join(g.root, 'Makefile'), 'gate:\n\t@echo gate $(TEST)\n');
  const renameTest = (g: GoodPacket) => {
    writeFileSync(join(g.root, 'test', 'export_test.dart'), "test('exports selected invoices', () {});\ntest('turns away 501 invoices', () {});\n");
    edit(g, 'OUTPUT.md', s => s.replace('::rejects 501 invoices', '::turns away 501 invoices'));
  };
  interface Cite { name: string; repo?: (g: GoodPacket) => void; edit: (g: GoodPacket) => void; noDiff?: boolean; rule: string; reason?: (g: GoodPacket) => RegExp }
  const CITES: Cite[] = [
    { name: 'an Epic citing a file the change deletes passes', repo: delExport, edit: g => epicCite(g, 'file:lib/export.dart'), rule: '' },
    { name: 'the same citation in the output contract is X1 at the head', repo: delExport, edit: g => inOutput(g, 'file:lib/export.dart'), rule: 'X1', reason: g => new RegExp(`^lib/export\\.dart does not exist at the head ${rev(g)}$`) },
    { name: 'an Epic citing a line the change removes passes', repo: dropFail, edit: g => epicCite(g, 'file:Makefile:4'), rule: '' },
    { name: 'the same line in the output contract is X1 at the head', repo: dropFail, edit: g => inOutput(g, 'file:Makefile:4'), rule: 'X1', reason: g => new RegExp(`^Makefile has no line 4 at the head ${rev(g)}$`) },
    { name: 'an Epic naming a test the change renames passes X2', repo: g => { /* the rename is in edit */ renameTest(g); }, edit: g => epicCite(g, 'test:test/export_test.dart::rejects 501 invoices'), rule: '' },
    { name: 'the same test name in the task file is X2 at the head', repo: renameTest, edit: g => inTask(g, 'test:test/export_test.dart::rejects 501 invoices'), rule: 'X2', reason: g => new RegExp(`^no test named "rejects 501 invoices" in test/export_test\\.dart at the head ${rev(g)}$`) },
    { name: 'an Epic citing a file the change adds passes (guard)', repo: g => writeFileSync(join(g.root, 'lib', 'added.dart'), 'void added() {}\n'), edit: g => epicCite(g, 'file:lib/added.dart'), rule: '' },
    { name: 'an Epic citing a path at neither revision is X1 at both', edit: g => epicCite(g, 'file:lib/nowhere.dart'), rule: 'X1', reason: g => new RegExp(`^lib/nowhere\\.dart does not exist at the merge base ${base(g)} or the head ${rev(g)}$`) },
    { name: 'an Epic line past the end at the merge base fails though the head has it', repo: g => writeFileSync(join(g.root, 'Makefile'), 'gate:\n\t@echo gate $(TEST)\nfail:\n\t@exit 1\n' + '# c\n'.repeat(6)), edit: g => epicCite(g, 'file:Makefile:9'), rule: 'X1', reason: g => new RegExp(`^Makefile has no line 9 at the merge base ${base(g)}$`) },
    { name: 'an Epic test name missing at the merge base fails X2', repo: g => writeFileSync(join(g.root, 'test', 'export_test.dart'), "test('exports selected invoices', () {});\ntest('rejects 501 invoices', () {});\ntest('brand new test', () {});\n"), edit: g => epicCite(g, 'test:test/export_test.dart::brand new test'), rule: 'X2', reason: g => new RegExp(`^no test named "brand new test" in test/export_test\\.dart at the merge base ${base(g)}$`) },
    { name: 'no diff: an Epic citation of an existing file passes', noDiff: true, edit: g => epicCite(g, 'file:Makefile'), rule: '' },
    { name: 'no diff: a missing file is X1 at HEAD', noDiff: true, edit: g => epicCite(g, 'file:lib/nowhere.dart'), rule: 'X1', reason: () => /^lib\/nowhere\.dart does not exist at HEAD$/ },
  ];
  for (const c of CITES) {
    const g = await makeGoodPacket();
    try {
      if (c.repo) { c.repo(g); commitAll(g.root, withRefs('change', g.beadRef)); }
      c.edit(g);
      if (c.noDiff) gitc(g.root, 'update-ref', '-d', 'refs/remotes/origin/main'); else await reprove(g);
      const r = await lint(g, !c.noDiff);
      const hits = r.violations.filter(v => v.rule === 'X1' || v.rule === 'X2');
      const shown = r.violations.map(v => `${v.rule} ${v.file} ${v.reason}`).join(' / ');
      if (c.noDiff) assert((c.rule === '' ? hits.length === 0 : hits.length === 1 && hits[0].rule === c.rule && c.reason!(g).test(hits[0].reason)), `EV-1: ${c.name}`, shown);
      // an OUTPUT citation is echoed into EVIDENCE.md too, so every violation must match, not just one
      else assert(ids(r) === c.rule && (!c.reason || (r.violations.length > 0 && r.violations.every(v => c.reason!(g).test(v.reason)))), `EV-1: ${c.name}`, shown);
    } finally { g.cleanup(); }
  }
}

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
