#!/usr/bin/env npx tsx
/**
 * A capture that fits another open bead better than the anchored one gets a warning (Epic knowle-p4knd8w, R-2, E-2,
 * dogfood item 4): knowledge_store, life_store and decision_record name both beads and the issue_link call, and still store and
 * link to the anchored bead (BR-2). Temp daemon, fake Ollama with known vectors: [v=N] is the unit vector e(N); [w=N] has cosine 0.8 to e(N); [mix] is e1 + e2.
 * Usage: npx tsx scripts/capture-bead-warning-test.ts  (needs npm run build)
 */
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startTempDaemon } from './fixtures/pr-daemon.js';
import { EMBEDDING_DIMENSIONS } from '../src/types.js';

let passed = 0, failed = 0;
const assert = (ok: boolean, name: string, d?: string) => { if (ok) { console.error(`  ✅ ${name}`); passed++; } else { console.error(`  ❌ ${name}${d ? ` — ${d}` : ''}`); failed++; } };
const e = (k: number, s = 1): number[] => { const v = new Array<number>(EMBEDDING_DIMENSIONS).fill(0); v[k] = s; return v; };
const vectorFor = (t: string): number[] | undefined => {
  const m = /^\[v=(\d+)\]/.exec(t);
  if (m) return e(Number(m[1]));
  const w = /^\[w=(\d+)\]/.exec(t); // cosine 0.8 to e(N): below the dedup threshold (0.88) and the auto-link threshold (0.82)
  if (w) { const v = e(Number(w[1]), 0.8); v[3] = 0.6; return v; }
  if (t.startsWith('[mix]')) { const v = e(1, Math.SQRT1_2); v[2] = Math.SQRT1_2; return v; }
  return undefined;
};

const root = realpathSync(mkdtempSync(join(tmpdir(), 'kg-capture-warn-')));
mkdirSync(join(root, '.knowledge-graph'), { recursive: true });
writeFileSync(join(root, '.knowledge-graph', 'config.json'), JSON.stringify({ project_id: 'cw', project_name: 'cw' }));
const d = await startTempDaemon(root, { vectorFor });
const call = (m: string, p: Record<string, unknown>) => d.rpc(m, p) as Promise<any>;
try {
  const A = (await call('issue_create', { title: '[v=1] Bead A: the invoice export' })).issue_ref as string;
  const B = (await call('issue_create', { title: '[v=2] Bead B: the login redirect' })).issue_ref as string;
  await call('state_set_context', { focus: 'capture warning test', current_issue: A });
  const meta = (summary: string) => ({ summary, keywords: ['cw'], domain: 'cw-test', category: 'fact', importance: 'medium' });
  const WARN = /reads more like open bead/;

  console.error('\n📋 R-2: a capture about bead B while anchored on A');
  const s = await call('knowledge_store', { content: '[w=2] the redirect keeps the query string', metadata: meta('Redirect keeps the query') });
  const w = (s.warnings as string[]).find(x => WARN.test(x)) ?? '';
  assert(w.includes(A) && w.includes(B) && w.includes('issue_link') && w.includes(s.id), 'knowledge_store: the warning names both beads, the chunk and the issue_link call', JSON.stringify(s.warnings));
  assert(s.anchored_issue === A, 'BR-2: the capture still links to the anchored bead (no relink, no block)', String(s.anchored_issue));
  const l = await call('life_store', { content: '[v=2] a gotcha of the redirect', metadata: { summary: 'Redirect gotcha', keywords: ['cw'], domain: 'cw-test', category: 'fact', importance: 'medium', tags: ['life:gotcha'] } });
  assert(((l.warnings ?? []) as string[]).some(x => WARN.test(x) && x.includes(B)), 'life_store: the same warning', JSON.stringify(l.warnings));
  const dr = await call('decision_record', { content: '[v=2] we keep the query string on redirect', summary: 'Keep the query string', domain: 'cw-test', keywords: ['cw'], importance: 'medium', work: ['none'] });
  assert(((dr.warnings ?? []) as string[]).some(x => WARN.test(x) && x.includes(A) && x.includes(B)), 'decision_record: the same warning', JSON.stringify(dr.warnings));

  console.error('\n📋 E-2: no warning when the anchored bead fits as well or better');
  const own = await call('knowledge_store', { content: '[w=1] the export keeps the column order', metadata: meta('Export keeps the order') });
  assert(!(own.warnings as string[]).some(x => WARN.test(x)), 'a capture on the best-matching (anchored) bead: no warning', JSON.stringify(own.warnings));
  const mix = await call('knowledge_store', { content: '[mix] touches both the export and the redirect', metadata: meta('Touches both') });
  assert(!(mix.warnings as string[]).some(x => WARN.test(x)), 'a capture that fits both beads equally: no warning (below the margin)', JSON.stringify(mix.warnings));
  const none = await call('knowledge_store', { content: '[v=9] nothing to do with either bead', metadata: meta('Unrelated') });
  assert(!(none.warnings as string[]).some(x => WARN.test(x)), 'a capture that fits no open bead: no warning', JSON.stringify(none.warnings));

  console.error('\n📋 E-2: a closed bead is never proposed');
  await call('issue_close', { issue_ref: B, reason: 'test', no_packet_reason: 'test fixture' });
  const afterClose = await call('knowledge_store', { content: '[w=2] more about the redirect', metadata: meta('Redirect again') });
  assert(!(afterClose.warnings as string[]).some(x => WARN.test(x)), 'with B closed the capture gets no warning', JSON.stringify(afterClose.warnings));
} finally {
  await d.stop();
  rmSync(root, { recursive: true, force: true });
}
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
