#!/usr/bin/env npx tsx
/**
 * KG links L3, a chunk as the subject (Epic knowle-614t9xv, R-3): which beads is this decision or learning
 * linked to, and which beads are theirs. Temp KuzuDB, fake embedder, no Ollama, no daemon.
 */
import { mkdtempSync, rmSync, realpathSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { createStorage } from '../src/storage/interface.js';
import { EMBEDDING_DIMENSIONS } from '../src/types.js';
import { handleIssueRelatedBase } from '../src/tools/issue.js';
import { resolveChunkIdParams } from '../src/tools/chunk-id.js';
import { computeRelated } from '../src/links/related.js';
import { formatRelatedText } from '../src/links/format.js';
import { LINKS_DEFAULTS } from '../src/links/config.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const V = new Array(EMBEDDING_DIMENSIONS).fill(0).map((_, j) => (j === 0 ? 1 : 0));
const embedder = { embed: async () => V } as any;
const D1 = 'aaaa1111-0000-4000-8000-000000000001';
const D2 = 'aaaa1111-9999-4000-8000-000000000002';
const L1 = 'bbbb2222-0000-4000-8000-000000000003';
const LONE = 'cccc3333-0000-4000-8000-000000000004';
const ref = (n: number): string => `kg-${String(n).padStart(7, '0')}`;

const root = realpathSync(mkdtempSync(join(tmpdir(), 'kg-links-chunk-')));
const S = await createStorage('kuzu', join(root, 'db', 'knowledge'));
const mk = (id: string, over: Record<string, unknown>) => S.createChunk({
  id, sync_id: `sync-${id}`, content: `Text ${id}`, summary: `Summary ${id}`, embedding: V, source: '', category: 'decision',
  domain: 'kg', importance: 'medium', layer: 'core-knowledge', keywords: ['kg'], entities: [], tags: [], version: 1,
  confidence: 0.5, validation_count: 0, refutation_count: 0, last_validated_at: '', lifecycle: 'active', access_count: 0, ...over,
} as any);
const link = (chunk: string, n: number) => S.createRelation(chunk, `b${n}`, 'RELATES_TO', { auto_created: 'false' });
const lookup = async (chunk_id: string) => {
  const p = await resolveChunkIdParams(S, 'issue_related', { chunk_id });
  const base = await handleIssueRelatedBase(S, embedder, { chunk_id: p.chunk_id as string, meaning_floor: 0.55, hub_chunk_beads: 8, knowledge_floor: 2.0 } as any);
  return computeRelated({ subject: { chunk_id: p.chunk_id as string }, base: { ...base, current_issue: null } as any, root, kgDir: join(root, '.knowledge-graph'), settings: LINKS_DEFAULTS });
};
try {
  for (let n = 1; n <= 20; n++) await mk(`b${n}`, { category: 'issue', summary: `Bead ${n}`, issue_ref: ref(n), issue_status: 'open', issue_priority: 'p2', blocked_by: [] });
  await mk(D1, { summary: 'The decision' }); await link(D1, 1); await link(D1, 2);
  await mk(D2, { summary: 'Another decision' });
  await mk(L1, { category: 'insight', layer: 'operational', summary: 'A learning' }); await link(L1, 1); await link(L1, 3);
  await mk(LONE, { summary: 'Linked to no bead' });

  console.error('\n📋 a chunk as the subject');
  const r = await lookup(D1);
  const direct = r.links.filter(l => !l.via);
  assert(direct.map(l => l.ref).join() === `${ref(1)},${ref(2)}`, 'the beads linked to the chunk are listed', JSON.stringify(r.links.map(l => l.ref)));
  assert(direct.every(l => l.kind === 'knowledge' && (l.evidence[0] as any).chunk === D1.slice(0, 8) && (l.evidence[0] as any).summary === 'The decision'), 'each carries the chunk as evidence (8-char id, summary)');
  const rel = r.links.find(l => l.via);
  assert(rel?.ref === ref(3) && rel.via === ref(1) && rel.kind === 'knowledge', 'a bead of a linked bead is listed with the bead it came through', JSON.stringify(r.links));
  assert(r.subject.chunk?.id === D1.slice(0, 8) && r.subject.chunk.category === 'decision', 'the subject names the chunk');
  assert(/via kg-0000001/.test(formatRelatedText(r)) && formatRelatedText(r).startsWith('Related to chunk aaaa1111'), 'the text shape names the chunk and the bead a relative came through', formatRelatedText(r));
  const byPrefix = await lookup('aaaa1111-0');
  assert(JSON.stringify(byPrefix.links.map(l => l.ref)) === JSON.stringify(r.links.map(l => l.ref)), 'a unique prefix gives the same answer');

  console.error('\n📋 failures');
  const msg = async (f: () => Promise<unknown>): Promise<string> => { try { await f(); return ''; } catch (e) { return (e as Error).message; } };
  assert(/ambiguous/i.test(await msg(() => lookup('aaaa1111'))), 'an ambiguous prefix names the cause');
  assert(/not found/i.test(await msg(() => lookup('ffffffff-0000-4000-8000-00000000ffff'))), 'an unknown chunk is not found');
  assert(/bead/i.test(await msg(() => lookup('b1'))), 'a bead is refused: use issue_ref');
  const lone = await lookup(LONE);
  assert(lone.links.length === 0 && lone.missing.some(m => /linked to no bead/.test(m)), 'a chunk linked to no bead says so under missing', JSON.stringify(lone.missing));
} finally {
  await S.close();
  rmSync(root, { recursive: true, force: true });
}
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
