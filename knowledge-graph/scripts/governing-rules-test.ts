#!/usr/bin/env npx tsx
/**
 * Archived versions never surface, and knowledge_query returns governing rules (bead knowle-eg71e4d).
 *   Part A: an evolve archive (tag 'archived') is hidden from handleQuery, store dedup, the linker, the
 *     issue backward scan and ingest; knowledge_list still lists it.
 *   Part B: governing_rules: a rule/decision joined by CONSTRAINS/GOVERNED_BY to a returned chunk, outside
 *     filters.limit, max 3, not refuted/archived/already returned.
 *   Part D: knowledge_store, life_store and decision_record warn when no bead is anchored (temp dist
 *     daemon + scripts/fake-ollama.ts; needs `npm run build`).
 * A and B: temp KuzuDB, fake deterministic embedder, no Ollama, no daemon.
 * Run: npx tsx scripts/governing-rules-test.ts
 */
import { mkdtempSync, rmSync, realpathSync, mkdirSync, writeFileSync, existsSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { randomUUID } from 'crypto';
import { createStorage, type IStorage } from '../src/storage/interface.js';
import { EMBEDDING_DIMENSIONS, isArchived } from '../src/types.js';
import { Linker } from '../src/engine/linker.js';
import { Retriever } from '../src/engine/retriever.js';
import { handleQuery } from '../src/tools/query.js';
import { handleStore } from '../src/tools/store.js';
import { handleEvolve } from '../src/tools/evolve.js';
import { handleList } from '../src/tools/list.js';
import { handleLink } from '../src/tools/link.js';
import { handleIngest } from '../src/tools/ingest.js';
import { handleIssueCreate, scanBackwardCandidates } from '../src/tools/issue.js';
import { startFakeOllama } from './fake-ollama.js';

let passed = 0;
let failed = 0;
function assert(cond: boolean, name: string, detail?: string): void {
  if (cond) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

/** Unit vector in the (0,1) plane at `deg` degrees: cosine similarity of two vectors = cos(angle between). */
function vec(deg: number): number[] {
  const v = new Array(EMBEDDING_DIMENSIONS).fill(0);
  v[0] = Math.cos((deg * Math.PI) / 180);
  v[1] = Math.sin((deg * Math.PI) / 180);
  return v;
}
// Text decides the vector: 'old claim' at 0 deg, the corrected 'new claim' at ~18 deg (sim 0.95 to old),
// 'probe' at -32 deg (sim 0.85 to old, 0.64 to new), 'Backscan' issues at 0 deg, anything else at 90 deg.
const embedder = {
  embed: async (t: string) => {
    if (t.includes('Backscan') || t.startsWith('old claim') || t === 'query') return vec(0);
    if (t.startsWith('new claim')) return vec(18.19);
    if (t.startsWith('probe')) return vec(-31.79);
    return vec(90);
  },
} as any;

const META = { keywords: ['claim'], domain: 'rules-test', importance: 'medium' as const };

async function partA(): Promise<void> {
  console.error('\n📋 Part A: archived versions are hidden');
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'kg-governing-a-')));
  const s = await createStorage('kuzu', join(root, 'knowledge'));
  try {
    const linker = new Linker(s, embedder);
    const orig = await handleStore(s, embedder, linker, 'old claim about promotions', { ...META, summary: 'the claim', category: 'fact' });
    await handleEvolve(s, embedder, linker, orig.id, 'new claim about promotions', undefined, 'corrected');
    const all = await s.listChunks({}, 100);
    const archive = all.find(c => isArchived(c));
    assert(!!archive, 'evolve left an archive chunk (tag archived)');
    const archiveId = archive!.id;

    const retriever = new Retriever(s, embedder);
    const res = await handleQuery(retriever, 'query');
    assert(!res.chunks.some(c => c.id === archiveId), 'handleQuery: the archive is not returned');
    assert(res.chunks[0]?.id === orig.id, 'handleQuery: the corrected chunk ranks first', JSON.stringify(res.chunks.map(c => [c.id, c.score])));
    const narrow = await handleQuery(retriever, 'query', { limit: 4 });
    assert(!narrow.chunks.some(c => c.id === archiveId), 'handleQuery limit 4: the archive is not returned');

    const dup = await handleStore(s, embedder, linker, 'old claim about promotions', { ...META, summary: 'the claim again', category: 'fact' });
    assert(dup.duplicate_of !== archiveId, 'store dedup: the archive is never duplicate_of', String(dup.duplicate_of));
    assert(dup.duplicate_of === orig.id, 'store dedup: the live chunk is the duplicate', String(dup.duplicate_of));

    const probe = await handleStore(s, embedder, linker, 'probe about promotions', { ...META, summary: 'probe', category: 'fact' });
    assert(!probe.duplicate_of && !probe.auto_links.some(l => l.target_id === archiveId), 'linker: no auto-link to the archive', JSON.stringify(probe.auto_links));
    const edges = await s.getAllEdges();
    assert(!edges.some(e => (e.from === probe.id && e.to === archiveId) || (e.to === probe.id && e.from === archiveId)), 'linker: no edge between the probe and the archive');

    const ing = await handleIngest(s, embedder, 'old claim about promotions', undefined, undefined, 0.88);
    assert(ing.candidates[0]?.duplicate_of === orig.id, 'ingest: the duplicate is the live chunk, not the archive', JSON.stringify(ing.candidates[0]));

    const issue = await handleIssueCreate(s, embedder, linker, { title: 'Backscan subject' }, 'kgtest', undefined, 0.88, 0.82, 0.55);
    const scan = await scanBackwardCandidates(s, embedder, issue.id, 'Backscan subject', 0.82, 0.55);
    assert(!scan.auto_linked.some(a => a.id === archiveId) && !scan.candidates.some(c => c.id === archiveId), 'backward scan: the archive is not listed', JSON.stringify(scan).slice(0, 300));
    assert(scan.auto_linked.some(a => a.id === orig.id), 'backward scan: the live chunk still auto-links');

    const list = await handleList(s, {}, 100);
    assert(list.chunks.some(c => c.id === archiveId), 'knowledge_list still lists the archive');
  } finally {
    await s.close();
    rmSync(root, { recursive: true, force: true });
  }
}

let seq = 0;
async function mk(s: IStorage, id: string, o: { category?: string; confidence?: number; lifecycle?: string; tags?: string[]; deg: number }): Promise<string> {
  await s.createChunk({
    id, sync_id: `sync-${id}-${++seq}`, content: `content ${id}`, summary: `summary ${id}`, embedding: vec(o.deg),
    source: 'test', category: o.category ?? 'rule', domain: 'rules-test', importance: 'medium', layer: 'core-knowledge',
    keywords: ['claim'], entities: [], tags: o.tags ?? [], version: 1,
    confidence: o.confidence ?? 0.5, validation_count: 0, refutation_count: 0, last_validated_at: '',
    lifecycle: o.lifecycle ?? 'active', access_count: 0,
  } as any);
  return id;
}

async function partB(): Promise<void> {
  console.error('\n📋 Part B: governing_rules');
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'kg-governing-b-')));
  const s = await createStorage('kuzu', join(root, 'knowledge'));
  try {
    // The rules sit at distinct angles (71..79 degrees), never at one shared vector: the query is the hit's own vector, so the hit is
    // the exact nearest neighbour; eight identical vectors beside it left the approximate vector index free to miss the hit on some
    // machines (CI runner: the query returned a rule, not the hit). Every rule still scores well below the hit (cos 71 deg = 0.33).
    const hit = await mk(s, 'hit', { category: 'insight', deg: 0 });
    const R1 = await mk(s, 'r1', { confidence: 0.5, deg: 71 });
    const R5 = await mk(s, 'r5', { confidence: 0.9, deg: 72 });
    const R6 = await mk(s, 'r6', { confidence: 0.8, category: 'decision', deg: 73 });
    const R7 = await mk(s, 'r7', { confidence: 0.7, deg: 74 });
    const R8 = await mk(s, 'r8', { confidence: 0.6, deg: 75 });
    const unlinked = await mk(s, 'unlinked', { confidence: 0.99, deg: 76 });
    const refuted = await mk(s, 'refuted', { confidence: 0.99, lifecycle: 'refuted', deg: 77 });
    const archived = await mk(s, 'archived', { confidence: 0.99, tags: ['archived'], deg: 78 });
    const notRule = await mk(s, 'notrule', { category: 'fact', confidence: 0.99, deg: 79 });
    await handleLink(s, R1, hit, 'constrains');
    await handleLink(s, R5, hit, 'constrains');
    await handleLink(s, hit, R6, 'governed_by'); // the other direction and relation
    await handleLink(s, R7, hit, 'constrains');
    await handleLink(s, R8, hit, 'constrains');
    await handleLink(s, refuted, hit, 'constrains');
    await handleLink(s, archived, hit, 'constrains');
    await handleLink(s, notRule, hit, 'constrains');

    const retriever = new Retriever(s, embedder);
    const res = await handleQuery(retriever, 'query', { limit: 1 });
    assert(res.chunks.length === 1 && res.chunks[0].id === hit, 'limit 1 returns only the hit', JSON.stringify(res.chunks.map(c => c.id)));
    const ids = res.governing_rules.map(g => g.id);
    assert(ids.length === 3 && ids.join() === [R5, R6, R7].join(), 'at most 3, by confidence (both edge directions, decision included)', ids.join());
    assert(![unlinked, refuted, archived, notRule, R1, R8].some(x => ids.includes(x)), 'unlinked, refuted, archived, non-rule and lower-ranked rules are excluded');
    assert(res.governing_rules[0].governs.includes(hit) && res.governing_rules[0].content === 'content r5', 'a rule carries its content and the chunk it governs');

    const wide = await handleQuery(retriever, 'query');
    assert(wide.chunks.some(c => c.id === R5), 'default limit: the linked rule is a normal hit (graph expansion)');
    assert(!wide.governing_rules.some(g => wide.chunks.some(c => c.id === g.id)), 'a rule already in chunks is not repeated in governing_rules', JSON.stringify(wide.governing_rules.map(g => g.id)));

    const bare = await handleQuery(retriever, 'zzz', { limit: 1 });
    assert(Array.isArray(bare.governing_rules), 'governing_rules is always an array');
  } finally {
    await s.close();
    rmSync(root, { recursive: true, force: true });
  }
}

async function partE(): Promise<void> {
  console.error('\n📋 Part E: a superseded decision is hidden from search, kept by list (bead knowle-jt539zw)');
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'kg-governing-e-')));
  const s = await createStorage('kuzu', join(root, 'knowledge'));
  try {
    const A = await mk(s, 'dec-a', { category: 'decision', deg: 0 });
    const B = await mk(s, 'dec-b', { category: 'decision', deg: 0 });
    const C = await mk(s, 'dec-c', { category: 'decision', deg: 0 });
    const lone = await mk(s, 'dec-lone', { category: 'decision', deg: 0 });
    const gov = await mk(s, 'gov-rule', { category: 'rule', deg: 90, confidence: 0.9 });
    await s.createRelation(C, B, 'SUPERSEDES', { reason: 'c replaces b' });
    await s.createRelation(B, A, 'SUPERSEDES', { reason: 'b replaces a' });
    await handleLink(s, gov, A, 'constrains'); // a superseded decision is not a governing rule either
    const retriever = new Retriever(s, embedder);

    const res = await handleQuery(retriever, 'query');
    const ids = res.chunks.map(c => c.id);
    assert(ids.includes(C) && ids.includes(lone) && !ids.includes(A) && !ids.includes(B), 'chain C>B>A: only the newest decision and the unrelated one come back', ids.join());
    const hitC = res.chunks.find(c => c.id === C)!;
    assert(JSON.stringify(hitC.supersedes) === JSON.stringify([B]), 'the successor names what it replaces', JSON.stringify(hitC.supersedes));
    assert(res.chunks.find(c => c.id === lone)!.supersedes === undefined, 'a decision that supersedes nothing has no supersedes field');

    const narrow = await handleQuery(retriever, 'query', { limit: 1 });
    const govIds = narrow.governing_rules.map(g => g.id);
    assert(!govIds.includes(A), 'governing_rules: a superseded decision is left out');

    const list = await handleList(s, {}, 100);
    assert([A, B, C].every(id => list.chunks.some(c => c.id === id)), 'knowledge_list still lists the superseded decisions');
    const edges = await s.getAllEdges();
    assert(edges.filter(e => e.relation === 'supersedes' && (e.from === C || e.from === B)).length === 2, 'the SUPERSEDES edges stay');

    // keyword-only fallback hides them too
    const noEmbed = new Retriever(s, { embed: async () => { throw new Error('down'); } } as any);
    const kw = await handleQuery(noEmbed, 'content dec-a dec-b dec-c');
    const kwIds = kw.chunks.map(c => c.id);
    assert(kwIds.includes(C) && !kwIds.includes(A) && !kwIds.includes(B), 'keyword fallback: superseded decisions are hidden', kwIds.join());

    // E-2: an evolve archive hides only the archive; the live chunk shows and does not list the archive in supersedes
    const linker = new Linker(s, embedder);
    const orig = await handleStore(s, embedder, linker, 'old claim about refunds', { ...META, summary: 'refund claim', category: 'decision' });
    await handleEvolve(s, embedder, linker, orig.id, 'new claim about refunds', undefined, 'corrected');
    const after = await handleQuery(retriever, 'query');
    const live = after.chunks.find(c => c.id === orig.id);
    assert(!!live && live.supersedes === undefined, 'evolve: the live chunk still shows, with no supersedes field', JSON.stringify(live?.supersedes));
  } finally {
    await s.close();
    rmSync(root, { recursive: true, force: true });
  }
}

async function partD(): Promise<void> {
  console.error('\n📋 Part D: no-anchor warning on store, life_store and decision_record (temp daemon)');
  if (!existsSync(join(process.cwd(), 'dist', 'daemon.js'))) { assert(false, 'dist/ is built (npm run build)'); return; }
  const { ensureDaemon } = await import('../dist/daemon-manager.js');
  const { loadConfig } = await import('../dist/config.js');
  const { rpcCall } = await import('../dist/client.js');
  const projectDir = mkdtempSync(join(tmpdir(), 'kg-governing-d-'));
  const kgDir = join(projectDir, '.knowledge-graph');
  mkdirSync(join(kgDir, 'data'), { recursive: true });
  const cfg = { version: 1, project_id: randomUUID(), project_name: 'kggov', created_at: new Date().toISOString(), daemon: { port_range_start: 0, idle_timeout_ms: 60_000 }, overrides: {} };
  writeFileSync(join(kgDir, 'config.json'), JSON.stringify(cfg, null, 2) + '\n');
  const project = { projectId: cfg.project_id, projectName: cfg.project_name, projectDir, kgDir, dbPath: join(kgDir, 'data', 'knowledge'), configPath: join(kgDir, 'config.json'), daemonPortFile: join(kgDir, 'daemon.port'), daemonPidFile: join(kgDir, 'daemon.pid'), config: cfg };
  process.env.KG_SESSIONS_DIR = join(projectDir, '.sessions');
  const fake = await startFakeOllama();
  let url: string | null = null;
  try {
    const config = loadConfig();
    config.ollama.url = fake.url;
    url = await ensureDaemon(project as any, config);
    const call = (sid: string, method: string, params: Record<string, unknown>) =>
      rpcCall(url!, method, { client_session_id: sid, session_id: sid, ...params }) as Promise<any>;
    const orphan = (r: any) => (r.warnings ?? []).filter((w: string) => w.startsWith('No current_issue anchor set'));
    const storeP = { content: 'Governing test fact one about bonus payouts.', metadata: { summary: 'gov fact one', keywords: ['bonus'], domain: 'gov-test', category: 'fact', importance: 'medium' } };
    const lifeP = { content: 'Gotcha: governing test learning about cache priming.', metadata: { summary: 'gov life one', keywords: ['gotcha', 'cache'], domain: 'gov-test', category: 'fact', importance: 'medium', tags: ['life:gotcha'] } };
    const decP = { content: 'Governing test decision about payout rounding.', summary: 'gov decision one', domain: 'gov-test', keywords: ['payout', 'rounding'], importance: 'medium', work: ['none'] };

    const s1 = await call('N1', 'knowledge_store', storeP);
    const l1 = await call('N1', 'life_store', lifeP);
    const d1 = await call('N1', 'decision_record', decP);
    assert(orphan(s1).length === 1 && orphan(l1).length === 1 && orphan(d1).length === 1, 'no anchor: all three warn', JSON.stringify([s1.warnings, l1.warnings, d1.warnings]));
    assert(orphan(s1)[0] === orphan(l1)[0] && orphan(s1)[0] === orphan(d1)[0], 'the three warnings share one text');

    const bead = await call('A1', 'issue_create', { title: 'Governing anchor bead', description: 'anchor for governing-rules-test part D' });
    await call('A1', 'state_set_context', { focus: 'part d', current_issue: bead.issue_ref });
    const s2 = await call('A1', 'knowledge_store', { ...storeP, content: 'Governing test fact two about withdrawal limits.' });
    const l2 = await call('A1', 'life_store', { ...lifeP, content: 'Gotcha: governing test learning two about socket reconnects.' });
    const d2 = await call('A1', 'decision_record', { ...decP, content: 'Governing test decision two about odds drift.', summary: 'gov decision two' });
    assert(orphan(s2).length === 0 && orphan(l2).length === 0 && orphan(d2).length === 0, 'anchored: no orphan warning', JSON.stringify([s2.warnings, l2.warnings, d2.warnings]));
  } finally {
    if (url) { try { await fetch(`${url}/rpc/shutdown`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ force: true }), signal: AbortSignal.timeout(1500) }); } catch { /* gone */ } }
    await fake.close();
    rmSync(projectDir, { recursive: true, force: true });
  }
}

await partA();
await partB();
await partE();
await partD();
console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
