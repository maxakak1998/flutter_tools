#!/usr/bin/env npx tsx
/**
 * lint-cites: an X1 citation of a file on this machine that is outside the project gets a true fault with a fix
 * (R-3), and the other X1 texts keep today's wording (R-4, E-3 to E-5). Fixture and Epic helper as in pr-lint-proof-test.ts.
 */
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from 'fs';
import { join, relative } from 'path';
import { tmpdir } from 'os';
import { makeGoodPacketCopy, writeBead } from './fixtures/pr-fixture.js';
import { assert, finish } from './fixtures/pr-lint-helpers.js';

{
  const { runLint } = await import('../src/pr/lint.js');
  const g = await makeGoodPacketCopy();
  const outside = mkdtempSync(join(tmpdir(), 'lint-cites-'));
  try {
    const lintRun = (planning: boolean, complete: boolean) => runLint({ root: g.root, complete, planning, sessionId: '', userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {} });
    const x1 = (r: { violations: Array<{ rule: string; file: string; item?: string; reason: string; fix?: string }> }) => r.violations.filter(v => v.rule === 'X1');
    const content: string = JSON.parse(readFileSync(join(g.kgDir, 'sync', 'chunks', `${g.beadRef}.json`), 'utf-8')).content;
    const epicCite = (cite: string) => writeBead(g.kgDir, g.beadRef, 'Bulk invoice export', content.split('\n').slice(2).join('\n').replace('Only accessible invoices can be exported.', `Only accessible invoices can be exported. \`${cite}\``), 1, 'Kiet');
    const log = join(outside, 'repro.log');
    writeFileSync(log, 'output\n');
    mkdirSync(join(g.root, 'docs'), { recursive: true });
    writeFileSync(join(g.root, 'docs', 'draft.md'), 'not committed\n');

    const machine = (v: { reason: string; fix?: string }, path: string) => new RegExp(`^${path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} is a path on this machine, which other readers cannot open at (HEAD|the head [0-9a-f]{7}|the merge base [0-9a-f]{7}( or the head [0-9a-f]{7})?)$`).test(v.reason) && (v.fix ?? '').includes('write what the file shows into the bead and cite the bead (source: bead:<ref>), or commit the file and cite it by its path in the project');
    // R-3: an existing absolute path outside the project
    epicCite(`file:${log}`);
    const check = g.kg(['pr', 'epic', 'check', g.beadRef]);
    assert(check.out.includes(`${log} is a path on this machine, which other readers cannot open`) && check.out.includes('source: bead:<ref>'), 'R-3: the Epic check names a file on this machine', check.out + check.errOut);
    for (const [name, p, c] of [['plan check', true, false], ['hand-over check', false, true]] as const) {
      const v = x1(await lintRun(p, c)).filter(x => x.reason.includes(log));
      assert(v.length >= 1 && v.every(x => machine(x, log)), `R-3: the ${name} says the same, with the fix`, JSON.stringify(v));
    }
    // R-3: a relative path that climbs out of the project and exists
    const rel = relative(g.root, log);
    epicCite(`file:${rel}`);
    const climb = x1(await lintRun(true, false)).filter(x => x.reason.includes(rel));
    assert(climb.length >= 1 && climb.every(x => machine(x, rel)), 'R-3: a path resolving outside the project gets the same fault', JSON.stringify(climb));
    // R-3: an absolute path to a committed project file
    epicCite(`file:${join(g.root, 'Makefile')}`);
    const abs = x1(await lintRun(true, false)).filter(x => x.reason.includes(join(g.root, 'Makefile')));
    assert(abs.length >= 1 && abs.every(x => machine(x, join(g.root, 'Makefile'))), 'R-3: an absolute path to a committed project file gets the same fault', JSON.stringify(abs));
    // R-4 / E-3: absolute path present nowhere
    const gone = join(outside, 'gone.log');
    epicCite(`file:${gone}`);
    const goneV = x1(await lintRun(true, false)).filter(x => x.reason.includes(gone));
    assert(goneV.length >= 1 && goneV.every(x => x.reason === `${gone} does not exist at HEAD` || x.reason.startsWith(`${gone} does not exist at `)), 'E-3: an absolute path present nowhere keeps "does not exist"', JSON.stringify(goneV));
    // R-4: uncommitted project file by its path
    epicCite('file:docs/draft.md');
    const unc = x1(await lintRun(true, false)).filter(x => x.reason.includes('docs/draft.md'));
    assert(unc.length >= 1 && unc.every(x => /^docs\/draft\.md is on this machine but not committed at /.test(x.reason) && (x.fix ?? '').includes('cite the bead instead (source: bead:<ref>), or commit the file')), 'R-4: an uncommitted project file keeps the "not committed" fault', JSON.stringify(unc));
    // E-4: a path with .. that stays inside the project
    epicCite('file:docs/../docs/draft.md');
    const inside = x1(await lintRun(true, false)).filter(x => x.reason.includes('docs/../docs/draft.md'));
    assert(inside.length >= 1 && inside.every(x => x.reason.includes('is on this machine but not committed at')), 'E-4: a ../ path inside the project, uncommitted, gives "not committed"', JSON.stringify(inside));
    // E-5: a path that climbs out and exists nowhere
    epicCite('file:../nowhere/none.md');
    const out = x1(await lintRun(true, false)).filter(x => x.reason.includes('../nowhere/none.md'));
    assert(out.length >= 1 && out.every(x => x.reason.startsWith('../nowhere/none.md does not exist at ')), 'E-5: a climbing path present nowhere keeps "does not exist"', JSON.stringify(out));
  } finally { rmSync(outside, { recursive: true, force: true }); g.cleanup(); }
}

finish();
