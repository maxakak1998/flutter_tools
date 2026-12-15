#!/usr/bin/env npx tsx
/**
 * KG links L3, issue_show (Epic knowle-614t9xv, R-4): `related` lists beads with kind and evidence, `linked`
 * holds chunks only, and the code kind is added only when asked. Temp KuzuDB, fake embedder, no daemon.
 */
import { mkdtempSync, rmSync, realpathSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { createStorage } from '../src/storage/interface.js';
import { EMBEDDING_DIMENSIONS } from '../src/types.js';
import { handleIssueShow, handleIssueRelate } from '../src/tools/issue.js';
import { showRelated, mergeCode } from '../src/links/show-related.js';
import { LINKS_DEFAULTS } from '../src/links/config.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const ZERO = new Array(EMBEDDING_DIMENSIONS).fill(0);
const V = ZERO.map((_, j) => (j === 0 ? 1 : 0));
const U = ZERO.map((_, j) => (j === 1 ? 1 : 0));
const embedder = { embed: async () => V } as any;
const ref = (n: number): string => `kg-${String(n).padStart(7, '0')}`;

const root = realpathSync(mkdtempSync(join(tmpdir(), 'kg-links-show-')));
const S = await createStorage('kuzu', join(root, 'db', 'knowledge'));
const mk = (id: string, over: Record<string, unknown>) => S.createChunk({
  id, sync_id: `sync-${id}`, content: `Text ${id}`, summary: `Summary ${id}`, embedding: U, source: '', category: 'decision',
  domain: 'kg', importance: 'medium', layer: 'core-knowledge', keywords: ['kg'], entities: [], tags: [], version: 1,
  confidence: 0.5, validation_count: 0, refutation_count: 0, last_validated_at: '', lifecycle: 'active', access_count: 0, ...over,
} as any);
const link = (a: string, b: string) => S.createRelation(a, b, 'RELATES_TO', { auto_created: 'false' });
const o = { kgDir: join(root, '.knowledge-graph'), root, settings: LINKS_DEFAULTS };
try {
  for (let n = 1; n <= 20; n++) await mk(`b${n}`, { category: 'issue', summary: `Bead ${n}`, issue_ref: ref(n), issue_status: 'open', issue_priority: 'p2', blocked_by: [], embedding: n === 1 || n === 4 ? V : U });
  await mk('d1', { summary: 'Shared decision' }); await link('d1', 'b1'); await link('d1', 'b2');
  await mk('d2', { summary: 'Only here' }); await link('d2', 'b1');
  await link('b1', 'b11'); // a bead-to-bead edge
  await handleIssueRelate(S, { issue_ref: ref(1), other_ref: ref(5), relation: 'related', note: '', by: 'Kiet' });

  const show = await handleIssueShow(S, { issue_ref: ref(1) });
  assert(show.linked.map(c => c.id).sort().join() === 'd1,d2', 'linked holds chunks only (no bead)', JSON.stringify(show.linked.map(c => c.id)));
  const rel = await showRelated(S, embedder, ref(1), o);
  const kinds = new Map(rel.links.map(l => [`${l.ref}:${l.kind}`, l]));
  assert((kinds.get(`${ref(11)}:edge`)?.evidence[0] as any)?.summary === 'relates_to', 'a bead-to-bead edge is listed under related, kind edge, with its relation', JSON.stringify(rel.links.map(l => [l.ref, l.kind, l.evidence])));
  assert(kinds.has(`${ref(2)}:knowledge`), 'a bead sharing a chunk: kind knowledge');
  assert(kinds.has(`${ref(5)}:confirmed`), "a person's link: kind confirmed");
  assert(kinds.has(`${ref(4)}:meaning`), 'a bead that reads alike: kind meaning');
  assert(!rel.links.some(l => l.kind === 'code') && !rel.missing.some(m => m.startsWith('code')), 'the code kind does not run unless asked');
  const merged = mergeCode(rel.links, { links: [{ ref: ref(7), title: 'Bead 7', status: 'open', kind: 'code', basis: 'history', score: 4, evidence: [] }], missing: ['code: partial (time budget)'] } as any);
  assert(merged.related.some(l => l.ref === ref(7) && l.kind === 'code') && merged.missing.includes('code: partial (time budget)'), 'with_code: the code links and their gaps are merged in');
  const none = await showRelated(S, { embed: async () => { throw new Error('down'); } } as any, ref(1), o);
  assert(none.links.some(l => l.kind === 'knowledge') && none.missing.includes('meaning: Ollama not reachable'), 'no Ollama: the other kinds still answer and the gap is listed');
} finally {
  await S.close();
  rmSync(root, { recursive: true, force: true });
}
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
