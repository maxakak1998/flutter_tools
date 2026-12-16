#!/usr/bin/env npx tsx
/**
 * The linter, part 2 of 3: the second half of the one-mutation-per-rule cases, then scope, G3, X5, E7, diff-hash and
 * skipped-rule checks. See pr-lint-test.ts; shared helpers: fixtures/pr-lint-helpers.ts.
 */
import { existsSync, readFileSync, writeFileSync, unlinkSync, readdirSync } from 'fs';
import { join } from 'path';
import { makeGoodPacketCopy, withRefs } from './fixtures/pr-fixture.js';
import { commitAll, gitc } from './fixtures/pr-git.js';
import { assert, ids, lint, edit, editJson, runCases, finish, type Case } from './fixtures/pr-lint-helpers.js';

const CASES: Case[] = [
  { rule: 'E1,E2,W4', note: 'stale diff: the Diff hash line is stale too (MED-2)', mutate: g => { writeFileSync(join(g.root, 'lib', 'export.dart'), 'void later() {}\n'); commitAll(g.root, withRefs('after the runs', g.beadRef)); } },
  { rule: 'E3,E8,W4', note: 'a failed run is also an unexplained failure (E8)', mutate: async g => { await g.capture(['EV-4'], ['make', 'fail']); await g.resync(); } },
  { rule: 'E4,W4', complete: false, mutate: async g => { writeFileSync(join(g.root, 'scratch.txt'), 'x'); await g.capture(['EV-4'], ['make', 'gate'], true); unlinkSync(join(g.root, 'scratch.txt')); await g.resync(); } },
  { rule: 'I3', mutate: g => edit(g, 'TODO.md', s => s.replace('Define the request type. (R-3, EV-1)', 'Define the request type. (R-3, EV-1) (after T-9.9)')) },
  { rule: 'I3', note: 'itself', mutate: g => edit(g, 'TODO.md', s => s.replace('Define the request type. (R-3, EV-1)', 'Define the request type. (R-3, EV-1) (after T-1.1)')), also: r => r.violations[0]?.reason === 'after T-1.1, the task itself' },
  { rule: 'I3', note: 'later phase', mutate: g => edit(g, 'TODO.md', s => s.replace('Define the request type. (R-3, EV-1)', 'Define the request type. (R-3, EV-1) (after T-2.1)')), also: r => r.violations[0]?.reason.includes('later phase') },
  { rule: 'I3', note: 'cycle', mutate: g => edit(g, 'TODO.md', s => s.replace('Define the request type. (R-3, EV-1)', 'Define the request type. (R-3, EV-1) (after T-1.2)').replace('Resolve permitted invoices. (R-2, EV-2)', 'Resolve permitted invoices. (R-2, EV-2) (after T-1.1)')), also: r => r.violations.length === 2 && r.violations.every(v => v.reason.includes('cycle')) },
  { rule: 'E4,W4', note: 'no captured proof', complete: false, mutate: async g => { const runs = join(g.dir, 'runs'); for (const n of readdirSync(runs).filter(x => x.endsWith('.json'))) { if (JSON.parse(readFileSync(join(runs, n), 'utf-8')).rows.includes('EV-4')) unlinkSync(join(runs, n)); } await g.resync(); },
    also: r => r.violations.some(v => v.rule === 'W4' && v.reason.includes('no captured proof')) },
  { rule: 'E7,W4', note: 'no captured proof, --complete', mutate: async g => { const runs = join(g.dir, 'runs'); for (const n of readdirSync(runs).filter(x => x.endsWith('.json'))) { if (JSON.parse(readFileSync(join(runs, n), 'utf-8')).rows.includes('EV-4')) unlinkSync(join(runs, n)); } await g.resync(); },
    also: r => r.violations.some(v => v.rule === 'W4' && v.reason.includes('no captured proof')) },
  { rule: 'E5,W5', note: 'after', mutate: g => edit(g, 'TODO.md', s => s.replace('Resolve permitted invoices. (R-2, EV-2)', 'Resolve permitted invoices. (R-2, EV-2) (after T-1.1)').replace('- [x] [T-1.1]', '- [ ] [T-1.1]')),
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

await runCases(CASES);

// scope: an unscoped criterion without a requirement is not C1; a carried one passes B4
{
  const g = await makeGoodPacketCopy({ scope: ['AC-1', 'BR-1', 'BR-2', 'BR-3'], related: [{ ref: 'feat/bulk-later', relation: 'follows', carries: ['AC-2'] }] });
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
  const g = await makeGoodPacketCopy();
  try {
    editJson(g, 'sources.json', s => { s['BR-1'].unshift({ kind: 'kg', id: 'aa', category: 'rule', lifecycle: 'hypothesis', confidence: 0.3, summary: 'x' }); });
    assert((await lint(g)).exitCode === 0, 'G3: a human source on the same item confirms a hypothesis');
    editJson(g, 'packet.json', p => { p.grounding.kg = 'empty'; });
    assert((await lint(g)).info.some(l => l.includes('grounding.kg is "empty"')), 'grounding.kg empty is an info line');
  } finally { g.cleanup(); }
}

{
  const g = await makeGoodPacketCopy();
  try {
    edit(g, 'OUTPUT.md', s => s.replace('Authorization test (R-2, E-2)', 'Authorization test `test:test/export_test.dart::exports selected invoices` (R-2, E-2)'));
    await g.resync();
    const r = await lint(g);
    assert(r.exitCode === 0 && r.info.some(l => l.startsWith('info: X5 OUTPUT.md EV-2: cites test/export_test.dart')), 'X5: a cited test no proving run names is an info line, not a violation', r.lines.join('; '));
  } finally { g.cleanup(); }
}

// E7 with a reason passes (EV-4 and R-4 not proven, R-4 still has EV-1)
{
  const g = await makeGoodPacketCopy();
  try {
    writeFileSync(join(g.root, 'scratch.txt'), 'x'); await g.capture(['EV-4'], ['make', 'gate'], true); unlinkSync(join(g.root, 'scratch.txt')); await g.resync();
    edit(g, 'EVIDENCE.md', s => s.replace(/## 5\. Notes\n[\s\S]*$/, '## 5. Notes\n- [EV-4] not proven: needs a real device\n- [R-4] not proven: EV-4 needs a real device\n'));
    const r = await lint(g);
    assert(r.exitCode === 0, 'E7: a not_proven row with a reason in the notes passes', r.lines.join('; '));
  } finally { g.cleanup(); }
}


// EV-1 (R-2, E-2, E-7): ACCOUNT.md is checked by P2 and P3 under --complete only; a missing one is written first
{
  const g = await makeGoodPacketCopy();
  const FIX = 'fix: write the account in ACCOUNT.md (the written part of the PR body), then kg change lint --complete';
  try {
    const accPath = join(g.dir, 'ACCOUNT.md');
    edit(g, 'ACCOUNT.md', s => s.replace('Text for summary.', '<one short paragraph: what this change does and why it was made>'));
    const r = await lint(g);
    assert(ids(r) === 'P3' && r.violations[0].file === 'ACCOUNT.md' && r.lines[0].endsWith(FIX), 'account: an unreplaced placeholder is P3 under --complete, with the account fix line', r.lines.join('; '));
    assert((await lint(g, false)).exitCode === 0, 'account: plain lint does not check it');
    edit(g, 'ACCOUNT.md', s => s.replace('<one short paragraph: what this change does and why it was made>', 'Fine.').replace('Text for tests.', ''));
    const r2 = await lint(g);
    assert(ids(r2) === 'P2' && r2.lines[0].endsWith(FIX), 'account: an empty section is P2 under --complete', r2.lines.join('; '));
    unlinkSync(accPath);
    assert((await lint(g, false)).exitCode === 0 && !existsSync(accPath), 'account: plain lint on a packet without ACCOUNT.md passes and writes nothing (E-2)');
    const r3 = await lint(g);
    assert(existsSync(accPath) && ids(r3) === 'P3' && r3.info.some(l => l.includes('ACCOUNT.md did not exist')), 'account: lint --complete writes a missing ACCOUNT.md and reports it unfilled (E-2, E-7)', r3.lines.join('; '));
  } finally { g.cleanup(); }
}

// HIGH-1: a missing diff hash under --complete is X0; without --complete only an info line
{
  const g = await makeGoodPacketCopy();
  try {
    writeFileSync(join(g.root, 'lib', 'export.dart'), 'void later() {}\n'); commitAll(g.root, withRefs('after the runs', g.beadRef));
    gitc(g.root, 'update-ref', '-d', 'refs/remotes/origin/main');
    gitc(g.root, 'branch', '-D', 'main'); // BR-7: a local target would now stand in for the missing remote ref
    const r = await lint(g, true);
    assert(r.exitCode !== 0 && r.violations.some(v => v.rule === 'X0' && v.reason.startsWith('cannot compute the diff hash:')), 'HIGH-1: --complete without a diff hash is X0', r.lines.join('; '));
    const r2 = await lint(g, false);
    assert(!r2.violations.some(v => v.rule === 'X0') && r2.info.some(l => l.startsWith('info: no diff hash')), 'HIGH-1: without --complete only an info line', r2.lines.join('; '));
  } finally { g.cleanup(); }
}

// MED-2: a Diff hash line that is not the current diff is E1
{
  const g = await makeGoodPacketCopy();
  try {
    edit(g, 'EVIDENCE.md', s => s.replace(/^Diff hash: sha256:[0-9a-f]{64}/m, 'Diff hash: sha256:' + 'a'.repeat(64)));
    const r = await lint(g);
    assert(r.violations.some(v => v.rule === 'E1' && v.reason.startsWith('test result is for diff ')), 'MED-2: stale Diff hash line is E1', r.lines.join('; '));
  } finally { g.cleanup(); }
}

// MED-4: skipped-rule info lines do not print on every lint
{
  const h = await makeGoodPacketCopy();
  try {
    const r = await lint(h);
    assert(!r.info.some(l => l.includes('will not run')), 'MED-4: no "will not run" info in lint output', r.info.join('; '));
    // an old packet that still holds claims: one info line, nothing else changes
    editJson(h, 'packet.json', p => { p.claims = [{ id: 'H-1', text: 'a claim' }, { id: 'H-2', text: 'another' }]; });
    const r2 = await lint(h);
    assert(r2.exitCode === 0 && r2.info.includes('info: packet bulk-export holds claims (H-1, H-2); write each as a required proof item'), 'old claims: one info line', r2.info.join('; '));
  } finally { h.cleanup(); }
}

finish();
