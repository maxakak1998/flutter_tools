#!/usr/bin/env npx tsx
/**
 * A step names its Epic (KG decision 6c0e065f, task A6).
 *   Part A: rule B5 passes a commit whose Refs: trailer names one of the Epic's steps, and still fails another bead's step.
 *   Part B: the links code kind: an Epic's footprint holds its steps' commits, a commit naming another Epic's step
 *     counts for that Epic (never the step itself), and beadFiles of the Epic sees its steps' commits.
 */
import { writeFileSync, mkdirSync } from 'fs';
import { join } from 'path';
import { makeGoodPacket } from './fixtures/pr-fixture.js';
import { makeRepo, commitAll, numbered } from './fixtures/pr-git.js';
import { runLint } from '../src/pr/lint.js';
import { computeRelated, beadFiles } from '../src/links/related.js';
import { LINKS_DEFAULTS } from '../src/links/config.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

async function partA(): Promise<void> {
  console.error('\n📋 Part A: B5 accepts a step of the Epic');
  for (const [refs, want, name] of [
    ['upcozm-fix0001/bulk-export/T-1.1', false, 'a step of the Epic passes B5'],
    ['upcozm-other00/x/T-1.1', true, "another bead's step fails B5"],
  ] as const) {
    const g = await makeGoodPacket({ prefix: 'kg-step-b5-' });
    try {
      writeFileSync(join(g.root, 'lib', 'extra.dart'), 'void extra() {}\n');
      commitAll(g.root, `extra\n\nRefs: ${refs}`);
      await g.capture(['EV-1', 'EV-3'], ['make', 'gate', 'TEST=test/export_test.dart']);
      await g.capture(['EV-2', 'EV-4', 'EV-5'], ['make', 'gate']);
      await g.resync();
      const r = await runLint({ root: g.root, complete: true, sessionId: '', userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {} });
      assert(r.violations.some(v => v.rule === 'B5') === want, name, r.lines.join('; '));
    } finally { g.cleanup(); }
  }
}

function partB(): void {
  console.error('\n📋 Part B: the code kind folds steps into their Epic');
  const repo = makeRepo('kg-step-links-');
  try {
    mkdirSync(join(repo.root, 'lib'), { recursive: true });
    mkdirSync(join(repo.root, '.knowledge-graph', 'cache'), { recursive: true });
    writeFileSync(join(repo.root, 'lib', 'a.dart'), numbered(8));
    commitAll(repo.root, 'feature b\n\nRefs: kgtest-epicb01/pb/T-1.1');
    writeFileSync(join(repo.root, 'lib', 'a.dart'), numbered(8, { 4: 'changed 4' }));
    commitAll(repo.root, 'fix in a\n\nRefs: kgtest-epica01/pa/T-2.1');
    const brief = (ref: string) => ({ ref, title: ref, status: 'open', source: '', bead_links: [] as string[] });
    const settings = { ...LINKS_DEFAULTS, refs_only_since: '2000-01-01' };
    const r = computeRelated({
      subject: { issue_ref: 'kgtest-epica01' },
      base: { beads: ['kgtest-epica01', 'kgtest-epica01/pa/T-2.1', 'kgtest-epicb01', 'kgtest-epicb01/pb/T-1.1'].map(brief), meaning: [], current_issue: null, missing: [] },
      root: repo.root, kgDir: join(repo.root, '.knowledge-graph'), settings, kinds: ['code'],
    });
    const refs = r.links.map(l => l.ref);
    assert(refs.includes('kgtest-epicb01') && !refs.some(x => x.includes('/')), 'the commit of a step of B counts for Epic B, never for the step', JSON.stringify(r));
    assert(!refs.includes('kgtest-epica01'), 'the subject and its own steps are never a link');
    const f = beadFiles(repo.root, 'kgtest-epica01', settings);
    assert(f.files.some(x => x.path === 'lib/a.dart'), "the Epic's files include its steps' commits", JSON.stringify(f));
  } finally { repo.cleanup(); }
}

(async () => { await partA(); partB(); })().catch(e => { console.error(e); failed++; }).finally(() => {
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
});
