#!/usr/bin/env npx tsx
/**
 * KG links L2, stored links between beads (links spec 6.2, 7.3, 8, 11 row links-sync-test).
 * Temp KuzuDB, fake embedder, no Ollama, no daemon.
 *   Part A (task A1): the bead_links column round-trips through create, update, re-embed, list, vector search.
 *   Part B (task A2): the element model, latest-wins merge, both-sides view, sync-folder read, footer line.
 *   Part C (task A3): export and import (new, updated, metadata-only), latest-wins across machines, re-export.
 *   Part D (task A4): issue_relate (stored side, direction, refusals) and the issue_related base.
 */
import { mkdtempSync, rmSync, realpathSync, readFileSync, writeFileSync, mkdirSync, readdirSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { createStorage, type IStorage } from '../src/storage/interface.js';
import { EMBEDDING_DIMENSIONS } from '../src/types.js';
import { exportAll } from '../src/sync/export.js';
import { importAll } from '../src/sync/import.js';
import { Linker } from '../src/engine/linker.js';
import { handleIssueRelate, handleIssueRelatedBase, handleIssueCreate } from '../src/tools/issue.js';
import { parseBeadLink, formatBeadLink, flipRelation, storingRef, mergeBeadLinks, sameBeadLinks, storedLinksFor, briefsFromSync, relatedBeadsLine } from '../src/links/bead-links.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const ZERO = new Array(EMBEDDING_DIMENSIONS).fill(0);
const unit = (i: number) => ZERO.map((_, j) => (j === i ? 1 : 0));
const ONE = unit(0);
const LINK = 'kg-bbbbbbb|fixed_by|Kiet|2026-12-09T08:00:00.000Z|blame of a.dart | b.dart';

function beadChunk(id: string, ref: string, extra: Record<string, unknown> = {}) {
  return {
    id, sync_id: `sync-${id}`, content: `Title ${ref}\n\nbody ${ref}`, summary: `Title ${ref}`,
    embedding: ONE, source: 'prompt', category: 'issue', domain: 'issues', importance: 'medium',
    layer: 'core-knowledge', keywords: ['issue'], entities: [], tags: [], version: 1,
    confidence: 0.5, validation_count: 0, refutation_count: 0, last_validated_at: '',
    lifecycle: 'active', access_count: 0,
    issue_ref: ref, issue_status: 'open', issue_priority: 'p2', blocked_by: [],
    ...extra,
  } as any;
}

async function withStorage(prefix: string, fn: (s: IStorage, dir: string) => Promise<void>): Promise<void> {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  const storage = await createStorage('kuzu', join(dir, 'data', 'knowledge'));
  try { await fn(storage, dir); } finally { await storage.close(); rmSync(dir, { recursive: true, force: true }); }
}

async function partA(): Promise<void> {
  console.error('\n📋 Part A: the bead_links column (task A1)');
  await withStorage('kg-links-sync-a-', async (s) => {
    await s.createChunk(beadChunk('a1', 'kg-aaaaaaa'));
    assert(JSON.stringify((await s.getChunk('a1'))?.bead_links) === '[]', 'a new chunk without links reads as []');
    await s.updateChunk('a1', { bead_links: [LINK] });
    assert((await s.getChunk('a1'))?.bead_links?.[0] === LINK, 'updateChunk SET stores the links');
    await s.updateChunk('a1', { embedding: ONE.map(x => x * 0.5), content: 'Title kg-aaaaaaa\n\nedited' });
    assert((await s.getChunk('a1'))?.bead_links?.[0] === LINK, 'the delete-and-recreate path of a re-embed keeps the links');
    await s.createChunk(beadChunk('a2', 'kg-ccccccc', { bead_links: [LINK] }));
    assert((await s.getChunk('a2'))?.bead_links?.[0] === LINK, 'createChunk stores given links');
    const listed = (await s.listChunks({ category: 'issue' }, 100)).find(c => c.id === 'a2');
    assert(listed?.bead_links?.[0] === LINK, 'listChunks maps the column');
  });
  // Separate database: after a re-embed (delete-and-recreate) Kuzu's HNSW index returns no hits in this
  // temp setup, which is unrelated to the new column; the vector projection is checked on a clean one.
  await withStorage('kg-links-sync-a2-', async (s) => {
    await s.createChunk(beadChunk('a3', 'kg-ddddddd', { bead_links: [LINK] }));
    const hit = (await s.vectorSearchUnfiltered(ONE, 5)).find(r => r.chunk.id === 'a3');
    assert(hit?.chunk.bead_links?.[0] === LINK, 'vector search maps the column');
  });
}

await partA();
async function partB(): Promise<void> {
  console.error('\n📋 Part B: the element model (task A2)');
  const e = parseBeadLink(LINK);
  assert(!!e && e.other === 'kg-bbbbbbb' && e.relation === 'fixed_by' && e.by === 'Kiet' && e.note === 'blame of a.dart | b.dart', 'parse: everything after the fourth | is the note', JSON.stringify(e));
  assert(formatBeadLink(e!) === LINK, 'format round-trips');
  assert(parseBeadLink('kg-b|likes|Kiet|2026-12-09T08:00:00.000Z|x') === null, 'an unknown relation does not parse');
  assert(parseBeadLink('kg-b|fixes|Kiet') === null, 'fewer than four fields does not parse');
  assert(flipRelation('fixes') === 'fixed_by' && flipRelation('fixed_by') === 'fixes' && flipRelation('related') === 'related' && flipRelation('rejected') === 'rejected', 'flip keeps the direction of fixes');
  assert(storingRef('kg-bbbbbbb', 'kg-aaaaaaa') === 'kg-aaaaaaa' && storingRef('kg-aaaaaaa', 'kg-bbbbbbb') === 'kg-aaaaaaa', 'the pair lives on the ref that sorts first');

  const confirmOld = 'kg-b|fixed_by|Kiet|2026-12-09T08:00:00.000Z|blame';
  const rejectNew = 'kg-b|rejected|Ann|2026-12-09T09:00:00.000Z|not this one';
  const confirmNewer = 'kg-b|fixed_by|Kiet|2026-12-09T10:00:00.000Z|blame again';
  const other = 'kg-c|related|Kiet|2026-12-01T00:00:00.000Z|';
  assert(JSON.stringify(mergeBeadLinks([confirmOld], [rejectNew])) === JSON.stringify([rejectNew]), 'latest wins: a later reject beats an earlier confirm');
  assert(JSON.stringify(mergeBeadLinks([rejectNew], [confirmOld])) === JSON.stringify([rejectNew]), 'latest wins in either order');
  assert(JSON.stringify(mergeBeadLinks([rejectNew], [confirmNewer])) === JSON.stringify([confirmNewer]), 'a newer confirm beats an older reject');
  assert(JSON.stringify(mergeBeadLinks([other], [confirmOld])) === JSON.stringify([confirmOld, other]), 'different pairs union, sorted by other ref');
  const personT1 = 'kg-b|fixed_by|Kiet|2026-12-09T08:00:00.000Z|checked';
  const agentT2 = 'kg-b|rejected|agent:s9|2026-12-09T09:00:00.000Z|looks unrelated';
  assert(JSON.stringify(mergeBeadLinks([personT1], [agentT2])) === JSON.stringify([personT1]) && JSON.stringify(mergeBeadLinks([agentT2], [personT1])) === JSON.stringify([personT1]), "merge: a person's element outranks a later agent proposal, in either order");
  const agentT3 = 'kg-b|related|agent:s9|2026-12-09T10:00:00.000Z|again';
  assert(JSON.stringify(mergeBeadLinks([agentT2], [agentT3])) === JSON.stringify([agentT3]), 'merge: between two agent proposals the latest wins');
  const vs = storedLinksFor('kg-a', [{ ref: 'kg-a', bead_links: [personT1] }, { ref: 'kg-b', bead_links: ['kg-a|related|agent:s9|2026-12-09T09:00:00.000Z|x'] }]);
  assert(vs.length === 1 && vs[0].by === 'Kiet' && !vs[0].proposed, "storedLinksFor: a person's link outranks a later agent proposal stored on the other bead", JSON.stringify(vs));
  assert(JSON.stringify(mergeBeadLinks(['garbage'], [])) === '[]', 'an unparseable element is dropped');
  assert(sameBeadLinks([other, confirmOld], [confirmOld, other]) && !sameBeadLinks([confirmOld], [rejectNew]), 'sameBeadLinks compares normalised lists');

  const beads = [
    { ref: 'kg-a', bead_links: ['kg-b|fixed_by|Kiet|2026-12-09T08:00:00.000Z|blame', 'kg-c|related|agent:s1|2026-12-09T08:00:00.000Z|'] },
    { ref: 'kg-b', bead_links: [] },
    { ref: 'kg-c', bead_links: [] },
  ];
  const fromB = storedLinksFor('kg-b', beads);
  assert(fromB.length === 1 && fromB[0].other === 'kg-a' && fromB[0].relation === 'fixes' && !fromB[0].proposed, 'seen from the other side the relation flips (b fixes a)', JSON.stringify(fromB));
  const fromA = storedLinksFor('kg-a', beads);
  assert(fromA.length === 2 && fromA.find(v => v.other === 'kg-b')?.relation === 'fixed_by' && fromA.find(v => v.other === 'kg-c')?.proposed === true, 'seen from the storing side: as stored; agent:* is proposed', JSON.stringify(fromA));
  assert(relatedBeadsLine('kg-a', beads) === 'Related beads: kg-b (fixed_by, confirmed by Kiet), kg-c (related, proposed by agent)', 'footer line: stored links only, marked confirmed or proposed', String(relatedBeadsLine('kg-a', beads)));
  assert(relatedBeadsLine('kg-a', [{ ref: 'kg-a', bead_links: ['kg-b|rejected|Kiet|2026-12-09T08:00:00.000Z|no'] }]) === null, 'footer line: a rejected pair is not a related bead');

  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'kg-links-sync-b-')));
  try {
    const chunks = join(dir, 'sync', 'chunks');
    mkdirSync(chunks, { recursive: true });
    writeFileSync(join(chunks, 's1.json'), JSON.stringify({ sync_id: 's1', content: 'T\n\nd', summary: 'Bead one', issue_ref: 'kg-one', issue_status: 'closed', source: 'FT-1140', bead_links: [LINK] }));
    writeFileSync(join(chunks, 's2.json'), JSON.stringify({ sync_id: 's2', content: 'a rule', summary: 'A rule', issue_ref: '' }));
    writeFileSync(join(chunks, 's3.json'), '<<<<<<< conflict');
    const briefs = briefsFromSync(dir);
    assert(briefs.length === 1 && briefs[0].ref === 'kg-one' && briefs[0].title === 'Bead one' && briefs[0].status === 'closed' && briefs[0].source === 'FT-1140' && briefs[0].bead_links[0] === LINK, 'briefsFromSync: beads only, unparseable files skipped', JSON.stringify(briefs));
    assert(briefsFromSync(join(dir, 'none')).length === 0, 'no sync folder: no beads');
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
await partB();
async function partC(): Promise<void> {
  console.error('\n📋 Part C: sync, latest wins, re-export (task A3)');
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'kg-links-sync-c-')));
  const syncDir = join(root, 'sync');
  mkdirSync(syncDir, { recursive: true });
  const embedder = { embed: async () => ONE } as any;
  const noLinks = (s: IStorage) => { const l = new Linker(s, embedder); (l as any).autoLink = async () => []; return l; };
  const A = await createStorage('kuzu', join(root, 'A', 'knowledge'));
  const B = await createStorage('kuzu', join(root, 'B', 'knowledge'));
  const fileOf = (sid: string) => JSON.parse(readFileSync(join(syncDir, 'chunks', `${sid}.json`), 'utf-8'));
  const linksOf = async (s: IStorage, sid: string) => (await s.findChunkBySyncId(sid))?.bead_links ?? [];
  try {
    const confirmT1 = 'kg-bbbbbbb|fixed_by|Kiet|2026-12-09T08:00:00.000Z|blame';
    const rejectT2 = 'kg-bbbbbbb|rejected|Ann|2026-12-09T09:00:00.000Z|wrong feature';
    const confirmT3 = 'kg-bbbbbbb|fixed_by|Kiet|2026-12-09T10:00:00.000Z|checked again';
    await A.createChunk(beadChunk('x1', 'kg-aaaaaaa', { bead_links: [confirmT1] }));
    await A.createChunk(beadChunk('x2', 'kg-bbbbbbb'));
    await exportAll(A, syncDir);
    assert(fileOf('sync-x1').bead_links?.[0] === confirmT1, 'export writes bead_links into the sync file');

    let r = await importAll(syncDir, B, embedder, noLinks(B), {} as any);
    assert(r.new_chunks === 2 && (await linksOf(B, 'sync-x1'))[0] === confirmT1, 'a new chunk imports its links', JSON.stringify(r));

    await B.updateChunk((await B.findChunkBySyncId('sync-x1'))!.id, { bead_links: [rejectT2], version: 2 });
    await exportAll(B, syncDir);
    r = await importAll(syncDir, A, embedder, noLinks(A), {} as any);
    assert(r.updated_chunks === 1 && (await linksOf(A, 'sync-x1'))[0] === rejectT2, 'metadata-only import: a later reject made on B wins on A', JSON.stringify(r));

    // A confirms again (newer); git still holds B's file with the reject (as after a pull that took theirs).
    await A.updateChunk((await A.findChunkBySyncId('sync-x1'))!.id, { bead_links: [confirmT3] });
    r = await importAll(syncDir, A, embedder, noLinks(A), {} as any);
    assert((await linksOf(A, 'sync-x1'))[0] === confirmT3, 'a newer local confirm beats the older reject in the file');
    assert(r.reexported_chunks === 1 && fileOf('sync-x1').bead_links?.[0] === confirmT3, 'the import rewrote the sync file with the merged list', JSON.stringify(r));
    r = await importAll(syncDir, B, embedder, noLinks(B), {} as any);
    assert((await linksOf(B, 'sync-x1'))[0] === confirmT3, 'B converges on the newer confirm');
    r = await importAll(syncDir, B, embedder, noLinks(B), {} as any);
    assert(r.reexported_chunks === 0 && r.updated_chunks === 0, 'a second import changes nothing', JSON.stringify(r));

    // A content change on B keeps A's newer links (updated path merges, never overwrites).
    const bx = (await B.findChunkBySyncId('sync-x1'))!;
    await B.updateChunk(bx.id, { content: 'Title kg-aaaaaaa\n\nedited on B', embedding: ONE, bead_links: [confirmT1], version: 3 });
    await exportAll(B, syncDir);
    r = await importAll(syncDir, A, embedder, noLinks(A), {} as any);
    const ax = (await A.findChunkBySyncId('sync-x1'))!;
    assert(ax.content.endsWith('edited on B') && ax.bead_links[0] === confirmT3, 'updated path: content from the file, links merged latest-wins');
    assert(fileOf('sync-x1').bead_links?.[0] === confirmT3, 'updated path: the merged list is written back');

    // A person's confirm (machine A, t1) against an agent proposal (machine B, t2 > t1): the person wins on both sides.
    const personT1 = 'kg-yyyyyyy|related|Kiet|2026-12-09T08:00:00.000Z|checked by hand';
    const agentT2 = 'kg-yyyyyyy|rejected|agent:s9|2026-12-09T09:00:00.000Z|looks unrelated';
    await A.createChunk(beadChunk('x3', 'kg-xxxxxxx', { bead_links: [personT1] }));
    await A.createChunk(beadChunk('x4', 'kg-yyyyyyy'));
    await exportAll(A, syncDir);
    await importAll(syncDir, B, embedder, noLinks(B), {} as any);
    await B.updateChunk((await B.findChunkBySyncId('sync-x3'))!.id, { bead_links: [agentT2], version: 2 });
    await exportAll(B, syncDir);
    await importAll(syncDir, A, embedder, noLinks(A), {} as any);
    assert((await linksOf(A, 'sync-x3'))[0] === personT1, "after sync a later agent proposal does not replace a person's link (A)", String((await linksOf(A, 'sync-x3'))[0]));
    await importAll(syncDir, B, embedder, noLinks(B), {} as any);
    assert((await linksOf(B, 'sync-x3'))[0] === personT1, "after sync a later agent proposal does not replace a person's link (B)", String((await linksOf(B, 'sync-x3'))[0]));

    writeFileSync(join(syncDir, 'chunks', 'sync-x2.json'), '<<<<<<< ours');
    r = await importAll(syncDir, A, embedder, noLinks(A), {} as any);
    assert(r.deleted_chunks === 0 && !!(await A.findChunkBySyncId('sync-x2')), 'an unparseable file deletes nothing');
  } finally {
    await A.close(); await B.close();
    rmSync(root, { recursive: true, force: true });
  }
}
await partC();
async function partD(): Promise<void> {
  console.error('\n📋 Part D: issue_relate and the issue_related base (task A4)');
  await withStorage('kg-links-sync-d-', async (s) => {
    await s.createChunk(beadChunk('d1', 'kg-aaaaaaa'));
    await s.createChunk(beadChunk('d2', 'kg-bbbbbbb', { embedding: unit(1) }));
    await s.createChunk(beadChunk('d3', 'kg-ccccccc', { embedding: unit(0) }));
    const rel = await handleIssueRelate(s, { issue_ref: 'kg-bbbbbbb', other_ref: 'kg-aaaaaaa', relation: 'fixes', note: 'blame of a.dart', by: 'Kiet' });
    const a = (await s.getChunk('d1'))!;
    assert(rel.stored_on === 'kg-aaaaaaa' && rel.id === 'd1' && !rel.proposed, 'stored on the bead whose ref sorts first', JSON.stringify(rel));
    assert(a.bead_links.length === 1 && a.bead_links[0].startsWith('kg-bbbbbbb|fixed_by|Kiet|') && a.bead_links[0].endsWith('|blame of a.dart'), 'direction kept: a is fixed by b', a.bead_links[0]);
    assert(a.version === 2 && (await s.getChunk('d2'))!.bead_links.length === 0, 'version raised on the storing bead only');

    const refused = async (args: any, word: RegExp, name: string) => {
      try { await handleIssueRelate(s, args); assert(false, name, 'no error'); }
      catch (e) { assert(word.test((e as Error).message), name, (e as Error).message); }
    };
    await refused({ issue_ref: 'kg-aaaaaaa', other_ref: 'kg-bbbbbbb', relation: 'rejected', note: '  ', by: 'Kiet' }, /requires a note/, 'a rejected link with an empty note is refused');
    await refused({ issue_ref: 'kg-aaaaaaa', other_ref: 'kg-zzzzzzz', relation: 'related', by: 'Kiet' }, /not found/i, 'an unknown ref is refused');
    await refused({ issue_ref: 'kg-aaaaaaa', other_ref: 'kg-aaaaaaa', relation: 'related', by: 'Kiet' }, /itself/, 'a bead cannot link to itself');
    await refused({ issue_ref: 'kg-aaaaaaa', other_ref: 'kg-bbbbbbb', relation: 'likes', by: 'Kiet' }, /must be one of/, 'an unknown relation is refused');
    await refused({ issue_ref: 'kg-aaaaaaa', other_ref: 'kg-bbbbbbb', relation: 'related', by: 'agent:s1' }, /Cannot record a proposal over a person's link/, "an agent's proposal never overrides a person's link");

    const p1 = await handleIssueRelate(s, { issue_ref: 'kg-ccccccc', other_ref: 'kg-aaaaaaa', relation: 'related', by: 'agent:s1' });
    assert(p1.proposed && (await s.getChunk('d1'))!.bead_links.some(l => l.startsWith('kg-ccccccc|related|agent:s1|')), 'an agent proposal is stored with by agent:<session>');
    const p2 = await handleIssueRelate(s, { issue_ref: 'kg-aaaaaaa', other_ref: 'kg-ccccccc', relation: 'rejected', note: 'unrelated', by: 'Kiet' });
    const links = (await s.getChunk('d1'))!.bead_links;
    assert(!p2.proposed && links.length === 2 && links.some(l => l.startsWith('kg-ccccccc|rejected|Kiet|')), "a person's element replaces the proposal (one element per other ref)", JSON.stringify(links));

    const fake = { embed: async () => unit(0) } as any;
    const base = await handleIssueRelatedBase(s, fake, { issue_ref: 'kg-aaaaaaa', meaning_floor: 0.55 });
    assert(base.beads.length === 3 && base.beads.find(b => b.ref === 'kg-aaaaaaa')!.bead_links.length === 2, 'base: every bead with its stored links');
    assert(base.meaning.length === 1 && base.meaning[0].ref === 'kg-ccccccc' && base.meaning[0].score === 1, 'base: meaning returns beads above the floor, never itself', JSON.stringify(base.meaning));
    const broken = { embed: async () => { throw new Error('ECONNREFUSED'); } } as any;
    const down = await handleIssueRelatedBase(s, broken, { issue_ref: 'kg-aaaaaaa', meaning_floor: 0.55 });
    assert(down.meaning.length === 0 && down.missing.includes('meaning: Ollama not reachable'), 'base: Ollama down is listed under missing');
    const noRef = await handleIssueRelatedBase(s, broken, { meaning_floor: 0.55 });
    assert(noRef.missing.length === 0 && noRef.beads.length === 3, 'base without a subject bead: beads only');

    const linker = new Linker(s, fake);
    const created = await handleIssueCreate(s, fake, linker, { title: 'Hotfix for the betslip label' }, 'kgtest', undefined, 0.88, 0.82, 0.55);
    assert(created.related_beads.some(h => h.ref === 'kg-aaaaaaa' && h.kind === 'meaning'), 'issue_create returns earlier beads as related_beads', JSON.stringify(created.related_beads));
    assert(/issue_relate \{relation: "fixes"\}/.test(created.next_step) && /kg links confirm/.test(created.next_step), 'next_step names issue_relate and kg links confirm');
    const edges = await s.getAllEdges();
    assert(!edges.some(e => [e.from, e.to].includes(created.id) && ['d1', 'd2', 'd3'].includes(e.from === created.id ? e.to : e.from)), 'no edge between the new bead and the beads it read alike');
  });
}
await partD();
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
