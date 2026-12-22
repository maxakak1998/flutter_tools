#!/usr/bin/env npx tsx
/**
 * One id per new chunk (packet daemon-tools, item 24). Temp KuzuDB, fake embedder, no Ollama.
 *   R-1: every creator makes id === sync_id; the archive chunk of evolve keeps archive-<8 hex>; the sync file is named by the printed id.
 *   R-2: import creates a chunk under the file's sync_id (also an archive), keeps the archived tag, updates in place when the id is local.
 */
import { mkdtempSync, rmSync, realpathSync, mkdirSync, existsSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { createStorage, type IStorage } from '../src/storage/interface.js';
import { EMBEDDING_DIMENSIONS, isArchived } from '../src/types.js';
import { Linker } from '../src/engine/linker.js';
import { Retriever } from '../src/engine/retriever.js';
import { handleStore } from '../src/tools/store.js';
import { handleDecisionRecord } from '../src/tools/decision.js';
import { handleLifeStore } from '../src/tools/life-store.js';
import { handleIssueCreate } from '../src/tools/issue.js';
import { handleIssueStepsSync } from '../src/tools/issue-steps.js';
import { handleEvolve } from '../src/tools/evolve.js';
import { exportAll } from '../src/sync/export.js';
import { importAll } from '../src/sync/import.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const V = new Array(EMBEDDING_DIMENSIONS).fill(0).map((_, j) => (j === 0 ? 1 : 0));
const embedder = { embed: async () => V } as any;

async function withDb<T>(prefix: string, fn: (storage: IStorage, dir: string) => Promise<T>): Promise<T> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  const storage = await createStorage('kuzu', join(root, 'data', 'knowledge'));
  try { return await fn(storage, root); } finally { await storage.close(); rmSync(root, { recursive: true, force: true }); }
}
const meta = (extra: Record<string, unknown> = {}) => ({ summary: 's', keywords: ['k'], domain: 'test', category: 'fact', importance: 'medium', ...extra }) as any;
async function same(storage: IStorage, id: string, label: string): Promise<void> {
  const c = await storage.getChunk(id);
  assert(!!c && c.id === c.sync_id, `${label}: id === sync_id`, c ? `${c.id} vs ${c.sync_id}` : 'chunk missing');
}

async function partR1(): Promise<void> {
  console.error('\n📋 R-1: one id at creation');
  await withDb('kg-oneid-1-', async (storage, root) => {
    const linker = new Linker(storage, embedder);
    const r1 = await handleStore(storage, embedder, linker, 'A fact about nothing in particular.', meta({ entities: ['OneIdEntity'] }));
    await same(storage, r1.id, 'handleStore (fact)');
    const ent = (await storage.listChunks({}, 1000)).find(c => c.content === 'Entity: OneIdEntity');
    assert(!!ent && ent.id === ent.sync_id, 'handleStore entity chunk: id === sync_id');
    const r2 = await handleDecisionRecord(storage, embedder, linker, 'We decided X.', 'Decision X', 'test', ['k'], undefined, undefined, undefined);
    await same(storage, r2.id, 'handleDecisionRecord');
    const r3 = await handleLifeStore(storage, embedder, linker, { operational: { initialScore: 0.5 }, dedup: { similarityThreshold: 0.88 } }, 'A gotcha learned.', meta({ category: 'insight', tags: ['life:gotcha'] }));
    await same(storage, r3.id, 'handleLifeStore');
    const r4 = await handleIssueCreate(storage, embedder, linker, { title: 'A bead', description: 'text' }, 'kgtest', undefined, 0.88, 0.82, 0.55);
    const bead = (await storage.listChunks({ category: 'issue' }, 1000)).find(c => c.issue_ref === r4.issue_ref)!;
    assert(bead.id === bead.sync_id, 'handleIssueCreate: id === sync_id');
    const st = await handleIssueStepsSync(storage, { epic_ref: r4.issue_ref, packet_id: 'pk', steps: [{ tid: 'T-1.1', text: 'do it', phase: 1, done: false }] });
    await same(storage, st.changed_ids[0], 'handleIssueStepsSync step bead');

    const ev = await handleEvolve(storage, embedder, linker, r1.id, 'A fact, rewritten, with EvolveEntity.', { entities: ['EvolveEntity'] }, 'test');
    assert(ev.id === r1.id, 'evolve keeps the rewritten chunk id');
    const arch = (await storage.getChunk(ev.superseded_id))!;
    assert(arch.id.startsWith('archive-') && arch.id !== arch.sync_id, 'evolve archive: archive-<hex> id, own sync_id', arch.id);
    const ent2 = (await storage.listChunks({}, 1000)).find(c => c.content === 'Entity: EvolveEntity');
    assert(!!ent2 && ent2.id === ent2.sync_id, 'handleEvolve entity chunk: id === sync_id');

    const syncDir = join(root, 'sync');
    mkdirSync(syncDir, { recursive: true });
    await exportAll(storage, syncDir);
    assert(existsSync(join(syncDir, 'chunks', `${r2.id}.json`)), 'the decision export file is chunks/<printed id>.json');
  });
}

async function seed(storage: IStorage, id: string, syncId: string, extra: Record<string, unknown> = {}): Promise<void> {
  await storage.createChunk({
    id, sync_id: syncId, content: `content of ${syncId}`, summary: `summary ${syncId}`, embedding: V, source: null,
    category: 'fact', domain: 'test', importance: 'medium', layer: 'core-knowledge', keywords: ['k'], entities: [], tags: [],
    version: 1, confidence: 0.5, validation_count: 0, refutation_count: 0, last_validated_at: '', lifecycle: 'active', access_count: 0, ...extra,
  } as any);
}

async function partR2(): Promise<void> {
  console.error('\n📋 R-2: import keeps the sync id as the id');
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'kg-oneid-2-')));
  const syncDir = join(root, 'sync');
  mkdirSync(syncDir, { recursive: true });
  const a = await createStorage('kuzu', join(root, 'a', 'knowledge'));
  const b = await createStorage('kuzu', join(root, 'b', 'knowledge'));
  try {
    await seed(a, 'old-db-id-1', 'sync-old-1');
    await seed(a, 'archive-ab12cd34', 'sync-arch-1', { tags: ['archived'], content: 'archived text zzz' });
    await seed(a, 'same-id', 'same-id');
    await exportAll(a, syncDir);
    const linker = new Linker(b, embedder);
    await importAll(syncDir, b, embedder, linker, {} as any);
    const old = await b.getChunk('sync-old-1');
    assert(!!old && old.sync_id === 'sync-old-1', 'E-1: a file written by old code becomes a chunk whose id is its sync_id');
    const arch = await b.getChunk('sync-arch-1');
    assert(!!arch && isArchived(arch), 'E-2: an archive file becomes a chunk under its sync_id and keeps the archived tag');
    const res = await new Retriever(b, embedder).search('archived text zzz');
    assert(!JSON.stringify(res).includes('sync-arch-1'), 'search returns no archive');
    assert((await b.getChunk('old-db-id-1')) === null, 'no chunk under the old database id');
    // E-3: the sync id is already local under another id -> update in place, id kept.
    const dir2 = join(root, 'sync2');
    mkdirSync(dir2, { recursive: true });
    await seed(b, 'local-x', 'sync-upd-1', { content: 'shared text' });
    await exportAll(b, dir2);
    await importAll(dir2, b, embedder, linker, {} as any);   // records the sync base for local-x
    await seed(a, 'remote-x', 'sync-upd-1', { content: 'new remote text', version: 5 });
    await exportAll(a, dir2);                                // overwrites chunks/sync-upd-1.json
    await importAll(dir2, b, embedder, linker, {} as any);
    const upd = await b.getChunk('local-x');
    assert(!!upd && upd.content === 'new remote text', 'E-3: a local sync_id updates that chunk and keeps its id', upd?.content);
    assert((await b.getChunk('sync-upd-1')) === null, 'E-3: no second chunk made');
  } finally { await a.close(); await b.close(); rmSync(root, { recursive: true, force: true }); }
}

await partR1();
await partR2();
console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
