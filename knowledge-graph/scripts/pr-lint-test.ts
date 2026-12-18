#!/usr/bin/env npx tsx
/**
 * The linter (spec 9.1, tests 14.3), part 1 of 3: one good packet from the fixture, and one mutation per
 * rule (first half of the cases); each mutation must produce its rule's id and no other. In-process (runLint).
 * Parts 2 and 3: pr-lint-extra-test.ts, pr-lint-proof-test.ts; shared helpers: fixtures/pr-lint-helpers.ts.
 */
import { readFileSync, writeFileSync, unlinkSync, readdirSync, mkdirSync } from 'fs';
import { join } from 'path';
import { makeGoodPacketCopy, injectRun } from './fixtures/pr-fixture.js';
import { commitAll, GIT_ENV } from './fixtures/pr-git.js';
import { spawnSync } from 'child_process';
import { assert, lint, reprove, edit, editJson, runCases, finish, type Case } from './fixtures/pr-lint-helpers.js';

const CASES: Case[] = [
  { rule: 'K2', mutate: g => editJson(g, 'packet.json', p => { p.template.roles_hash = 'sha256:' + '0'.repeat(64); }), also: r => r.exitCode === 4 },
  { rule: 'P1', mutate: g => unlinkSync(join(g.dir, 'TODO.md')), also: r => r.violations[0]?.reason.startsWith('missing (mode full requires') === true },
  { rule: 'P2', mutate: g => edit(g, 'OUTPUT.md', s => s.replace('Text for expected_behavior.\n', '')) },
  { rule: 'P2', note: 'part', mutate: g => edit(g, 'TODO.md', s => s.replace('Goal: Shape the request.', 'Goal:')) },
  { rule: 'P3', mutate: g => edit(g, 'EVIDENCE.md', s => s.replace(/## 5\. Notes\n/, '## 5. Notes\nSee <commit SHA>.\n')) },
  { rule: 'I1', mutate: g => edit(g, 'OUTPUT.md', s => s.replace('## Edge Cases / Failure Cases', '- [ ] An extra requirement. (AC-1)\n## Edge Cases / Failure Cases')), also: r => r.violations[0]?.reason === 'item has no id (expected prefix R)' },
  { rule: 'I1', note: 'duplicate', mutate: g => edit(g, 'OUTPUT.md', s => s.replace('## Edge Cases / Failure Cases', '- [ ] [R-2] Twice. (AC-1)\n## Edge Cases / Failure Cases')) },
  { rule: 'I2', mutate: g => edit(g, 'TODO.md', s => s.replace('Enforce the 500 maximum. (R-1, E-1, EV-3)', 'Enforce the 500 maximum. (R-1, E-9, EV-3)')) },
  { rule: 'I2', note: 'role', mutate: g => edit(g, 'OUTPUT.md', s => s.replace('Boundary test `test:test/export_test.dart::rejects 501 invoices` (R-1, E-1)', 'Boundary test `test:test/export_test.dart::rejects 501 invoices` (R-1, E-1, BR-2)')) },
  // C7: coverage and bead rules (fixture graph: see makeGoodPacket in scripts/fixtures/pr-fixture.ts)
  { rule: 'C1', mutate: g => { const f = join(g.kgDir, 'sync', 'chunks', `${g.beadRef}.json`); const b = JSON.parse(readFileSync(f, 'utf-8')); b.content += '\n- [AC-3] A third criterion nobody serves.'; writeFileSync(f, JSON.stringify(b)); } },
  { rule: 'C2', mutate: g => edit(g, 'OUTPUT.md', s => s.replace('A failed job shows its failure. (R-4)', 'A failed job shows its failure.')) },
  { rule: 'C3', mutate: g => { const f = join(g.kgDir, 'sync', 'chunks', `${g.beadRef}.json`); const b = JSON.parse(readFileSync(f, 'utf-8')); b.content = b.content.replace('- [BR-3] Audit trail must be preserved.', '- [BR-3] Audit trail must be preserved.\n- [BR-4] A rule nothing implements.'); writeFileSync(f, JSON.stringify(b)); } },
  { rule: 'C4', mutate: g => edit(g, 'OUTPUT.md', s => s.replace('Regression test for the single download (R-4, E-3)', 'Regression test for the single download (R-4)')) },
  { rule: 'C5', mutate: g => edit(g, 'TODO.md', s => s.replace('Define the request type. (R-3, EV-1)', 'Define the request type. (R-4, EV-1)')) },
  { rule: 'C7', mutate: g => edit(g, 'TODO.md', s => s.replace('Define the request type. (R-3, EV-1)', 'Define the request type. (R-3)')) },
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
];

const good = await makeGoodPacketCopy();
try {
  const r = await lint(good);
  assert(r.exitCode === 0 && r.violations.length === 0, 'the good packet lints clean with --complete', r.violations.map(v => v.rule + ' ' + v.reason).join('; '));
  assert(r.info.some(l => l.startsWith('info: bead read from the sync folder')), 'info: the bead came from the sync folder');
  assert(!r.info.some(l => l.startsWith('info: P4 ')), 'knowle-1csz67m: no P4 info line for an unstamped good packet under --complete (only drift prints one)', r.info.join('\n'));
} finally { good.cleanup(); }

await runCases(CASES);

// L4: a misplaced "(after ...)" is only text; lint says so
{
  const g = await makeGoodPacketCopy();
  try {
    edit(g, 'TODO.md', s => s.replace('Define the request type. (R-3, EV-1)', 'Define the request (After T-1.2) type. (R-3, EV-1)'));
    const r = await lint(g);
    assert(r.exitCode === 0 && r.info.some(l => l.includes('T-1.1') && l.includes('"(after" in the task text')), 'a misplaced (after ...) gives an info line', r.info.join('; ') + r.lines.join('; '));
  } finally { g.cleanup(); }
}

// B5: the fix line of links 6.1 makes it pass; the locked key set to false skips it
{
  const g = await makeGoodPacketCopy();
  try {
    writeFileSync(join(g.root, 'lib', 'extra.dart'), 'void extra() {}\n'); commitAll(g.root, 'no trailer'); await reprove(g);
    let r = await lint(g);
    const fix = (r.violations.find(v => v.rule === 'B5')?.fix ?? '').split(', then a force push')[0];
    const sh = spawnSync('bash', ['-c', fix], { cwd: g.root, env: { ...process.env, ...GIT_ENV, GIT_EDITOR: 'true' }, encoding: 'utf-8' });
    assert(fix.length > 0 && sh.status === 0, 'B5 fix line runs', sh.stderr);
    r = await lint(g);
    assert(r.exitCode === 0, 'after the fix line the packet lints clean (the content, so the diff hash, is unchanged)', r.lines.join('; '));
  } finally { g.cleanup(); }
  const dot = await makeGoodPacketCopy();
  try {
    writeFileSync(join(dot.root, 'lib', 'extra.dart'), 'void extra() {}\n'); commitAll(dot.root, `trailing dot\n\nRefs: ${dot.beadRef}.`); await reprove(dot);
    const r = await lint(dot);
    assert(!r.violations.some(v => v.rule === 'B5'), 'B5: a trailer "Refs: <ref>." (trailing punctuation) passes', r.lines.join('; '));
  } finally { dot.cleanup(); }
  // knowle-j74is92 R-3: a Refs: line glued to a text paragraph is not a trailer; B5 names that fault, not a missing line
  const glued = await makeGoodPacketCopy();
  try {
    writeFileSync(join(glued.root, 'lib', 'extra.dart'), 'void extra() {}\n');
    commitAll(glued.root, `glued\n\nWhy: the check was wrong, and this is a long prose line\nthat goes on without any colon at all\nRefs: ${glued.beadRef}`);
    await reprove(glued);
    const parsed = spawnSync('git', ['log', '-1', '--format=%(trailers:key=Refs,valueonly)'], { cwd: glued.root, encoding: 'utf-8' }).stdout.trim();
    const b5 = (await lint(glued)).violations.filter(v => v.rule === 'B5');
    assert(parsed === '' && b5.length === 1 && b5[0].reason.includes('does not read it as a trailer') && (b5[0].fix ?? '').includes('blank line before the Refs: line') && !(b5[0].fix ?? '').includes('--trailer'), 'B5: a Refs: line glued to a paragraph gets the blank-line fix', JSON.stringify([parsed, b5]));
    writeFileSync(join(glued.root, 'lib', 'extra.dart'), 'void extra2() {}\n');
    commitAll(glued.root, 'plain missing');
    await reprove(glued);
    const both = (await lint(glued)).violations.filter(v => v.rule === 'B5');
    assert(both.length === 2 && both.filter(v => v.reason === `no Refs: trailer names ${glued.beadRef}`).length === 1, 'B5: a commit with no Refs: line keeps the missing-trailer message', JSON.stringify(both.map(v => v.reason)));
  } finally { glued.cleanup(); }
  // knowle-jlzmnf7 R-3: a Refs: line above a later paragraph is case b; the fix moves it, it does not add a blank line
  const notLast = await makeGoodPacketCopy();
  try {
    writeFileSync(join(notLast.root, 'lib', 'extra.dart'), 'void extra() {}\n');
    commitAll(notLast.root, `not last\n\nRefs: ${notLast.beadRef}\n\nCo-Authored-By: Claude <noreply@anthropic.com>`);
    await reprove(notLast);
    const b5 = (await lint(notLast)).violations.filter(v => v.rule === 'B5');
    assert(b5.length === 1 && b5[0].reason.includes('not in the last paragraph') && (b5[0].fix ?? '').includes('directly above Co-Authored-By:') && !(b5[0].fix ?? '').includes('blank line before the Refs: line') && !(b5[0].fix ?? '').includes('--trailer'), 'B5: a Refs: line above a later paragraph gets the move fix (case b)', JSON.stringify(b5));
  } finally { notLast.cleanup(); }
  const off = await makeGoodPacketCopy({ shared: { code_validator: { required: false }, gate: { accepted_status: ['pass'], require_bead_ref: false } } });
  try {
    writeFileSync(join(off.root, 'lib', 'extra.dart'), 'void extra() {}\n'); commitAll(off.root, 'no trailer'); await reprove(off);
    const r = await lint(off);
    assert(r.exitCode === 0, 'pr.gate.require_bead_ref false skips B5', r.lines.join('; '));
  } finally { off.cleanup(); }
}

// B5 (sub-project 6, decision 05566306): a commit of KG data paths only (a committed hand-over folder) is not judged
{
  const g = await makeGoodPacketCopy();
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

// knowle-jt539zw R-3: a placeholder inside a run's captured output is not P3; the same text elsewhere in the section still is
{
  const g = await makeGoodPacketCopy();
  try {
    await injectRun(g, 'make gate', { tail: 'pick <commit SHA> from the log\nsecond line\n' });
    const text = readFileSync(join(g.dir, 'EVIDENCE.md'), 'utf-8');
    assert(text.includes('    pick <commit SHA> from the log'), 'P3 setup: the run output with a placeholder is in the test result');
    let r = await lint(g);
    assert(!r.violations.some(v => v.rule === 'P3'), 'P3: a placeholder in a run output line is skipped', r.violations.map(v => `${v.rule} ${v.reason}`).join('; '));
    edit(g, 'EVIDENCE.md', s => s.replace(/^Diff hash: /m, 'Diff hash <commit SHA>: '));
    r = await lint(g);
    assert(r.violations.some(v => v.rule === 'P3'), 'P3: the same placeholder on the Diff hash line is still reported', r.violations.map(v => v.rule).join(','));
  } finally { g.cleanup(); }
}

// knowle-jt539zw R-5 / E-6: a row whose only current proofs are runs with no captured output gets an info line, never a violation
{
  const g = await makeGoodPacketCopy();
  try {
    const base = await lint(g);
    assert(base.exitCode === 0 && !base.info.some(l => l.includes('weak proof:')), 'weak proof: the good packet (runs with output) has none', base.info.join('; '));
    const emptyId = await injectRun(g, 'make gate', { tail: '' });
    let r = await lint(g);
    const weak = r.info.filter(l => l.startsWith('info: weak proof:'));
    assert(weak.length > 0 && weak.some(l => l.includes('EV-2') && l.includes(`run:${emptyId}`)), 'weak proof: a row proven only by an empty-output run gets the info line', r.info.join('; '));
    assert(r.exitCode === base.exitCode && !r.violations.some(v => v.rule === 'E2') , 'weak proof: no violation and the same exit code', r.violations.map(v => v.rule).join(','));
    const full = await injectRun(g, 'make gate', { tail: 'all green', started_at: new Date(Date.now() + 9000).toISOString() });
    r = await lint(g);
    assert(!r.info.some(l => l.startsWith('info: weak proof:')), 'weak proof: a row with a run that captured output gets no warning (the latest run per command counts)', r.info.join('; ') + full);
    const retired = g.kg(['pr', 'evidence', 'retire', full, '--reason', 'test']);
    await g.resync();
    r = await lint(g);
    assert(retired.status === 0 && r.info.some(l => l.startsWith('info: weak proof:') && l.includes(`run:${emptyId}`)) && !r.info.some(l => l.includes(`run:${full}`)), 'weak proof: a retired run is not counted', retired.errOut + r.info.join('; '));
  } finally { g.cleanup(); }
}

finish();
