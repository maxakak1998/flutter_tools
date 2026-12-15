#!/usr/bin/env npx tsx
/**
 * The work packet stays honest from planning to hand-over (Epic knowle-zs1ifqo).
 *   Part A: planning scope (R-7, E-9) and a test citation written before its test (R-8, E-10).
 * Usage: npx tsx scripts/pr-honest-test.ts [A]
 */
import { readFileSync, writeFileSync, rmSync } from 'fs';
import { join } from 'path';
import { makeGoodPacketCopy, withRefs } from './fixtures/pr-fixture.js';
import { commitAll } from './fixtures/pr-git.js';
import { assert, lint, edit, ids, finish } from './fixtures/pr-lint-helpers.js';
import { runLint } from '../src/pr/lint.js';
import type { GoodPacket } from './fixtures/pr-fixture.js';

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
    assert(plain.exitCode === 0 && plain.info.some(l => l.includes('X2') && l.includes('exports later') && l.includes('a task will add it')), 'R-8: plain lint accepts a test citation not written yet, with an info line', `${ids(plain)} ${plain.info.join(' | ')}`);
    const pl = await planning(h);
    assert(pl.exitCode === 0 && pl.info.some(l => l.includes('X2') && l.includes('exports later')), 'R-8: planning lint accepts it too, with the info line', pl.lines.join('; '));
    const full = await lint(h, true);
    assert(full.violations.some(v => v.rule === 'X2' && v.reason.includes('exports later')), 'E-10: --complete fails X2 while the test is missing', ids(full));
    writeFileSync(join(h.root, 'test', 'export_test.dart'), `${readFileSync(join(h.root, 'test', 'export_test.dart'), 'utf-8')}test('exports later', () {});\n`);
    commitAll(h.root, withRefs('the test', h.beadRef));
    const added = await lint(h, true);
    assert(!added.violations.some(v => v.rule === 'X2'), 'E-10: once the test exists X2 passes', added.lines.filter(l => l.startsWith('X2')).join('; '));
  } finally { h.cleanup(); }
}

const only = process.argv[2];
if (!only || only === 'A') await partA();
finish();
