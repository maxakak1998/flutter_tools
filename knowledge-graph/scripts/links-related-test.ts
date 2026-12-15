#!/usr/bin/env npx tsx
/**
 * KG links L2, which beads relate (links spec 4.3, 8, 11 row links-related-test, the L2 cases; the
 * knowledge kind is a later sub-project). Temp KuzuDB, fake embedder, no Ollama, no daemon.
 *   Part A (task A5): a stored bead creates no bead-to-bead auto edge, nor does the import of a new or
 *     changed bead (relink); a non-bead chunk still auto-links to a bead.
 *   Part B (task B4): the assembled lookup: blocked_by never a link, a rejected pair hidden from every
 *     kind and counted, a proposed pair hides nothing.
 */
import { mkdtempSync, rmSync, realpathSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { createStorage, type IStorage } from '../src/storage/interface.js';
import { EMBEDDING_DIMENSIONS } from '../src/types.js';
import { Linker } from '../src/engine/linker.js';
import { handleIssueCreate } from '../src/tools/issue.js';
import { handleStore } from '../src/tools/store.js';
import { exportAll } from '../src/sync/export.js';
import { importAll } from '../src/sync/import.js';
import { handleIssueRelate, handleIssueRelatedBase } from '../src/tools/issue.js';
import { computeRelated } from '../src/links/related.js';
import { formatRelatedText } from '../src/links/format.js';
import { LINKS_DEFAULTS } from '../src/links/config.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const ZERO = new Array(EMBEDDING_DIMENSIONS).fill(0);
const V = ZERO.map((_, j) => (j === 0 ? 1 : 0));
// Similarity 0.85 to V: above the auto-link threshold (0.82), below dedup (0.88), so the fact is stored and linked.
const W = ZERO.map((_, j) => (j === 0 ? 0.85 : j === 1 ? Math.sqrt(1 - 0.85 * 0.85) : 0));
// Every bead reads alike (the worst case for auto-links); the fact is close to them.
const embedder = { embed: async (t: string) => (t.startsWith('Promotions') ? W : V) } as any;

async function partA(): Promise<void> {
  console.error('\n📋 Part A: no automatic bead-to-bead edge (task A5)');
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'kg-links-related-a-')));
  const syncDir = join(root, 'sync');
  mkdirSync(syncDir, { recursive: true });
  const A = await createStorage('kuzu', join(root, 'A', 'knowledge'));
  const B = await createStorage('kuzu', join(root, 'B', 'knowledge'));
  try {
    const lA = new Linker(A, embedder);
    const first = await handleIssueCreate(A, embedder, lA, { title: 'Betslip shows the promotion' }, 'kgtest', undefined, 0.88, 0.82, 0.55);
    const fact = await handleStore(A, embedder, lA, 'Promotions are applied on the betslip automatically.', { summary: 'Promotions auto-apply', keywords: ['promotion'], domain: 'issues', category: 'fact', importance: 'medium' });
    const second = await handleIssueCreate(A, embedder, lA, { title: 'Hotfix: promotion label is grey' }, 'kgtest', undefined, 0.88, 0.82, 0.55);
    const beads = new Set([first.id, second.id]);
    const isBeadPair = (e: { from: string; to: string }) => beads.has(e.from) && beads.has(e.to);
    let edges = await A.getAllEdges();
    assert(!edges.some(isBeadPair), 'store: a bead gets no auto edge to another bead', JSON.stringify(edges));
    assert(edges.some(e => [e.from, e.to].includes(fact.id) && [e.from, e.to].includes(second.id)), 'a bead still auto-links to a non-bead chunk');
    assert(second.related_beads.some(h => h.ref === first.issue_ref), 'the earlier bead comes back as a meaning hint instead');

    await exportAll(A, syncDir);
    await importAll(syncDir, B, embedder, new Linker(B, embedder), {} as any);
    const idB = async (sid: string) => (await B.findChunkBySyncId(sid))!.id;
    const sidOf = async (id: string) => (await A.getChunk(id))!.sync_id;
    const bBeads = new Set([await idB(await sidOf(first.id)), await idB(await sidOf(second.id))]);
    edges = await B.getAllEdges();
    assert(!edges.some(e => bBeads.has(e.from) && bBeads.has(e.to)), 'import of new beads: the relink makes no bead-to-bead edge', JSON.stringify(edges));

    const file = join(syncDir, 'chunks', `${await sidOf(second.id)}.json`);
    const f = JSON.parse(readFileSync(file, 'utf-8'));
    f.content = `${f.content}\n\nchanged on another machine`;
    f.version = (f.version ?? 1) + 1;
    writeFileSync(file, JSON.stringify(f));
    const r = await importAll(syncDir, B, embedder, new Linker(B, embedder), {} as any);
    edges = await B.getAllEdges();
    assert(r.updated_chunks === 1 && !edges.some(e => bBeads.has(e.from) && bBeads.has(e.to)), 'import of a changed bead: the relink makes no bead-to-bead edge', JSON.stringify(r));
  } finally {
    await A.close(); await B.close();
    rmSync(root, { recursive: true, force: true });
  }
}

await partA();
async function partB(): Promise<void> {
  console.error('\n📋 Part B: the assembled lookup (task B4)');
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'kg-links-related-b-'))); // not a git repository
  const S = await createStorage('kuzu', join(root, 'db', 'knowledge'));
  const U = ZERO.map((_, j) => (j === 1 ? 1 : 0));
  const bead = (id: string, ref: string, emb: number[], extra: Record<string, unknown> = {}) => S.createChunk({
    id, sync_id: `sync-${id}`, content: `Title ${ref}`, summary: `Title ${ref}`, embedding: emb, source: '', category: 'issue',
    domain: 'issues', importance: 'medium', layer: 'core-knowledge', keywords: ['issue'], entities: [], tags: [], version: 1,
    confidence: 0.5, validation_count: 0, refutation_count: 0, last_validated_at: '', lifecycle: 'active', access_count: 0,
    issue_ref: ref, issue_status: 'open', issue_priority: 'p2', blocked_by: [], ...extra,
  } as any);
  try {
    await bead('r1', 'kg-aaaaaaa', V);
    await bead('r2', 'kg-bbbbbbb', U, { blocked_by: ['kg-aaaaaaa'] });
    await bead('r3', 'kg-ccccccc', V);
    await bead('r4', 'kg-ddddddd', V);
    await bead('r5', 'kg-eeeeeee', U);
    await handleIssueRelate(S, { issue_ref: 'kg-aaaaaaa', other_ref: 'kg-ccccccc', relation: 'rejected', note: 'another screen', by: 'Kiet' });
    await handleIssueRelate(S, { issue_ref: 'kg-ddddddd', other_ref: 'kg-aaaaaaa', relation: 'rejected', note: 'looks unrelated', by: 'agent:s1' });
    await handleIssueRelate(S, { issue_ref: 'kg-eeeeeee', other_ref: 'kg-aaaaaaa', relation: 'fixes', note: 'blame', by: 'Kiet' });
    const base = await handleIssueRelatedBase(S, embedder, { issue_ref: 'kg-aaaaaaa', meaning_floor: 0.55 });
    const kgDir = join(root, '.knowledge-graph');
    const r = computeRelated({ subject: { issue_ref: 'kg-aaaaaaa' }, base: { ...base, current_issue: null }, root, kgDir, settings: LINKS_DEFAULTS });
    const refs = r.links.map(l => l.ref);
    assert(!refs.includes('kg-bbbbbbb'), 'blocked_by never appears as a link');
    assert(!refs.includes('kg-ccccccc') && r.hidden_rejected === 1, "a person's rejection hides the pair from every kind (meaning here) and is counted", JSON.stringify(r.links));
    assert(r.links.some(l => l.ref === 'kg-ddddddd' && l.kind === 'meaning') && r.links.some(l => l.ref === 'kg-ddddddd' && l.kind === 'confirmed' && l.proposed === true && l.relation === 'rejected'), 'a proposed rejection hides nothing and shows as proposed');
    assert(r.links[0].ref === 'kg-eeeeeee' && r.links[0].kind === 'confirmed' && r.links[0].relation === 'fixed_by' && r.links[0].by === 'Kiet', 'a confirmed link comes first, seen from the subject (a is fixed by e)', JSON.stringify(r.links[0]));
    assert(r.missing.includes('code: not a git repository'), 'no git: the code kind is listed under missing');
    assert(r.subject.title === 'Title kg-aaaaaaa' && r.subject.status === 'open', 'the subject carries its title and status');
    const all = computeRelated({ subject: { issue_ref: 'kg-aaaaaaa' }, base: { ...base, current_issue: null }, root, kgDir, settings: LINKS_DEFAULTS, all: true });
    assert(all.rejected?.length === 1 && all.rejected[0].ref === 'kg-ccccccc' && all.rejected[0].note === 'another screen', '--all shows the hidden pair with its reason');
    const one = computeRelated({ subject: { issue_ref: 'kg-aaaaaaa' }, base: { ...base, current_issue: null }, root, kgDir, settings: LINKS_DEFAULTS, limit: 1, kinds: ['confirmed'] });
    assert(one.links.length === 1 && one.links[0].ref === 'kg-eeeeeee', 'limit and kinds');
    const empty = computeRelated({ subject: { paths: ['lib'] }, base: { beads: [], meaning: [], current_issue: null, missing: [] }, root, kgDir, settings: LINKS_DEFAULTS });
    assert(empty.missing.includes('no beads yet'), 'an empty KG says so');
    let threw = '';
    try { computeRelated({ subject: { issue_ref: 'kg-zzzzzzz' }, base: { ...base, current_issue: null }, root, kgDir, settings: LINKS_DEFAULTS }); } catch (e) { threw = (e as Error).message; }
    assert(/not found/i.test(threw), 'an unknown subject bead is not found');
  } finally {
    await S.close();
    rmSync(root, { recursive: true, force: true });
  }
}
await partB();

async function partC(): Promise<void> {
  console.error('\n📋 Part C: the knowledge kind (links 4.2)');
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'kg-links-related-c-')));
  const S = await createStorage('kuzu', join(root, 'db', 'knowledge'));
  const mk = (id: string, over: Record<string, unknown>) => S.createChunk({
    id, sync_id: `sync-${id}`, content: `Text ${id}`, summary: `Summary ${id}`, embedding: V, source: '', category: 'decision',
    domain: 'kg', importance: 'medium', layer: 'core-knowledge', keywords: ['kg'], entities: [], tags: [], version: 1,
    confidence: 0.5, validation_count: 0, refutation_count: 0, last_validated_at: '', lifecycle: 'active', access_count: 0, ...over,
  } as any);
  const ref = (n: number): string => `kg-${String(n).padStart(7, '0')}`;
  const link = (chunk: string, n: number) => S.createRelation(chunk, `b${n}`, 'RELATES_TO', { auto_created: 'false' });
  const getBase = () => handleIssueRelatedBase(S, embedder, { issue_ref: ref(1), meaning_floor: 0.55, hub_chunk_beads: 8, knowledge_floor: 2.0 } as any);
  const run = async (extra: Record<string, unknown> = {}) => computeRelated({
    subject: { issue_ref: ref(1) }, base: { ...(await getBase()), current_issue: null } as any, root, kgDir: join(root, '.knowledge-graph'),
    settings: LINKS_DEFAULTS, kinds: ['knowledge'], ...extra,
  } as any);
  try {
    for (let n = 1; n <= 20; n++) await mk(`b${n}`, { category: 'issue', summary: `Bead ${n}`, content: `Bead ${n}`, issue_ref: ref(n), issue_status: n === 2 ? 'closed' : 'open', issue_priority: 'p2', blocked_by: [] });
    // A step bead of bead 10: its edge counts for the Epic.
    await mk('s10', { category: 'issue', summary: 'Step of 10', issue_ref: `${ref(10)}/pk/T-1.1`, issue_status: 'open', issue_priority: 'p2', blocked_by: [], tags: ['pr-step'] });
    await mk('d1', { summary: 'Decision shared by 1 and 2' }); await link('d1', 1); await link('d1', 2);
    await mk('l1', { category: 'insight', layer: 'operational', summary: 'Learning shared by 1 and 3' }); await link('l1', 1); await link('l1', 3);
    await mk('hub', { summary: 'Hub chunk' }); for (const n of [1, 5, 12, 13, 14, 15, 16, 17, 18]) await link('hub', n);
    await mk('arch', { summary: 'Archived', tags: ['archived'] }); await link('arch', 1); await link('arch', 6);
    await mk('ref', { summary: 'Refuted', lifecycle: 'refuted' }); await link('ref', 1); await link('ref', 7);
    await mk('cust', { summary: 'Other layer', layer: 'custom' }); await link('cust', 1); await link('cust', 4);
    await mk('d3', { summary: 'Shared by three' }); await link('d3', 1); await link('d3', 8); await link('d3', 9);
    await mk('d4', { summary: 'Decision on a step' }); await link('d4', 1); await S.createRelation('d4', 's10', 'RELATES_TO', { auto_created: 'false' });
    await S.createRelation('b1', 'b11', 'RELATES_TO', { auto_created: 'false' }); // a bead-to-bead edge is not shared knowledge
    await mk('solo', { summary: 'Only bead 1' }); await link('solo', 1);

    let r = await run();
    const byRef = new Map(r.links.map(l => [l.ref, l]));
    const two = byRef.get(ref(2));
    assert(!!two && two.kind === 'knowledge' && two.score === 2.3, 'a decision shared by two beads of twenty scores ln(20/2) = 2.3', JSON.stringify(two));
    const ev = two?.evidence[0] as { chunk?: string; category?: string; summary?: string } | undefined;
    assert(ev?.chunk === 'd1' && ev.category === 'decision' && ev.summary === 'Decision shared by 1 and 2', 'evidence: 8-char id, category, summary', JSON.stringify(two?.evidence));
    assert(byRef.get(ref(3))?.kind === 'knowledge', 'a learning (operational layer) counts');
    assert(!byRef.has(ref(5)) && !byRef.has(ref(12)), 'a hub chunk (linked to more than 8 beads) adds nothing');
    assert(!byRef.has(ref(6)) && !byRef.has(ref(7)), 'an archived or a refuted chunk adds nothing');
    assert(!byRef.has(ref(4)), 'a chunk of another layer adds nothing');
    assert(!byRef.has(ref(8)) && !byRef.has(ref(9)), 'a score below the floor (ln(20/3) = 1.9) is not shown');
    assert(byRef.get(ref(10))?.kind === 'knowledge' && !r.links.some(l => l.ref.includes('/')), 'a chunk linked to a step relates the Epic of the step');
    assert(!byRef.has(ref(11)) && r.links.every(l => l.kind === 'knowledge'), 'a bead-to-bead edge is not knowledge');
    const text = formatRelatedText(r);
    assert(/knowledge +2\.3/.test(text) && text.includes('Decision shared by 1 and 2'), 'the text shape shows score and shared chunk', text);

    await handleIssueRelate(S, { issue_ref: ref(1), other_ref: ref(2), relation: 'rejected', note: 'unrelated', by: 'Kiet' });
    r = await run();
    assert(!r.links.some(l => l.ref === ref(2)) && r.hidden_rejected === 1, "a person's rejection hides the knowledge link and is counted");
    const both = computeRelated({ subject: { issue_ref: ref(1) }, base: { ...(await getBase()), current_issue: null } as any, root, kgDir: join(root, '.knowledge-graph'), settings: LINKS_DEFAULTS, kinds: ['confirmed', 'knowledge'] } as any);
    assert(both.links.some(l => l.ref === ref(3) && l.kind === 'knowledge'), 'knowledge is part of the default kinds');
    const noDaemon = computeRelated({ subject: { issue_ref: ref(1) }, base: { beads: (await getBase()).beads, meaning: [], current_issue: null, missing: ['knowledge: daemon not running'] } as any, root, kgDir: join(root, '.knowledge-graph'), settings: LINKS_DEFAULTS, kinds: ['knowledge'] } as any);
    assert(noDaemon.links.length === 0 && noDaemon.missing.includes('knowledge: daemon not running'), 'without the daemon the gap is listed under missing');
  } finally {
    await S.close();
    rmSync(root, { recursive: true, force: true });
  }
}
await partC();
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
