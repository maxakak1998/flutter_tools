# Team readiness sub-project 3, part b: R8 in the importer, T-8 and T-9, docs

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Index, lanes, owners, decisions, risks: `docs/superpowers/plans/2026-12-09-team-readiness-tr3.md`. The "Rules for every task" are in part a (`2026-12-09-team-readiness-tr3-a.md`) and bind this part too. Spec: `docs/superpowers/specs/2026-12-09-kg-team-readiness-design.md` (cited "spec N.N").

Lane **import** (builder b2): V3 -> V6 -> V7. Test files of the lane: `scripts/sync-defer-test.ts` (new; parts A-D selectable by argument), `scripts/team-sync-visible-test.ts` (new; cases T-8, T-9 selectable by argument).

---

### Task V3: R8 in the importer

Spec R8 ("`importNewChunk` and `importUpdatedChunk` catch an embedding error per chunk: the chunk is deferred ..., the import goes on, and after the first failure the rest of that run defers without calling Ollama. `last_import_at` advances as today; the deferred ids go to the status file and are retried at most once per 30 s ... by re-reading only their files"); ruling TR-7 (a per-chunk catch that keeps the cooldown); index decisions 2, 6, 9, 10, 11; claims 1, 3.

**Files:**
- Modify: `src/sync/format.ts` (`ImportResult.deferred`)
- Modify: `src/sync/import.ts`
- Create: `scripts/sync-defer-test.ts`

**Depends on:** V1 (`refreshStatus` keys, `deferredIds`) before step 4. Steps 1-2 run at once.

- [ ] **Step 1: Write the test file**

Create `scripts/sync-defer-test.ts`:

```ts
#!/usr/bin/env npx tsx
/**
 * R8 in the importer (team readiness sub-project 3, task V3). Source, temp KuzuDB, fake embedders, no Ollama.
 *   A  an embedding failure defers that chunk and the rest imports; one Ollama call per run
 *   B  retryDeferred: only the deferred files, then the edges; no manifest stamp
 *   C  DeferredRetry: at most once per 30 s; an import that deferred counts as an attempt
 *   D  import_failed: an import that throws is recorded, the next one that finishes clears it
 * Run one part: npx tsx scripts/sync-defer-test.ts B
 */
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, realpathSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { createStorage, type IStorage } from '../src/storage/interface.js';
import { EMBEDDING_DIMENSIONS } from '../src/types.js';
import * as status from '../src/sync/status.js';
import { exportAll } from '../src/sync/export.js';
import { importAll, retryDeferred, DeferredRetry, DEFERRED_RETRY_MS } from '../src/sync/import.js';
import { stableStringify, computeContentHash, computeEdgeHash } from '../src/sync/format.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const ZERO = new Array(EMBEDDING_DIMENSIONS).fill(0);
const okEmbedder = { embed: async () => ZERO } as any;
const linker = { relinkChunk: async () => [] } as any;
const only = process.argv[2];
const tmp = (p: string) => realpathSync(mkdtempSync(join(tmpdir(), p)));
/** An embedder that always fails the way the real one does after its retries, and counts its calls. */
function failing(): { calls: number; embed: (t: string) => Promise<number[]> } {
  const e = { calls: 0, embed: async (_t: string): Promise<number[]> => { e.calls++; throw new Error('Ollama embed failed: connect ECONNREFUSED 127.0.0.1:11434'); } };
  return e;
}

function input(id: string, extra: Record<string, unknown> = {}): any {
  return {
    id, sync_id: `sync-${id}`, content: `content of ${id}`, summary: `summary ${id}`,
    embedding: ZERO, source: null, category: 'fact', domain: 'test', importance: 'medium',
    layer: 'core-knowledge', keywords: ['defer'], entities: [], tags: [], version: 1,
    confidence: 0.5, validation_count: 0, refutation_count: 0, last_validated_at: '',
    lifecycle: 'active', access_count: 0, ...extra,
  };
}

async function withDb(prefix: string, fn: (s: IStorage, syncDir: string) => Promise<void>): Promise<void> {
  const root = tmp(prefix);
  const syncDir = join(root, '.knowledge-graph', 'sync');
  mkdirSync(join(syncDir, 'chunks'), { recursive: true });
  const s = await createStorage('kuzu', join(root, '.knowledge-graph', 'data', 'knowledge'));
  try { await fn(s, syncDir); }
  catch (e) { console.error(`  💥 ${e instanceof Error ? e.stack : e}`); failed++; }
  finally { await s.close(); rmSync(root, { recursive: true, force: true }); }
}

/**
 * Chunks u, m, o exported and imported once (base map and manifest set), then a teammate's pull:
 * u's content changed, m's summary changed, a new chunk n, an edge file n -> o.
 */
async function seed(s: IStorage, syncDir: string): Promise<void> {
  for (const id of ['u', 'm', 'o']) await s.createChunk(input(id));
  await exportAll(s, syncDir);
  await importAll(syncDir, s, okEmbedder, linker, {} as any);
  const path = (id: string) => join(syncDir, 'chunks', `sync-${id}.json`);
  const read = (id: string) => JSON.parse(readFileSync(path(id), 'utf-8'));
  const u = read('u');
  const uText = 'content of u, rewritten by a teammate';
  writeFileSync(path('u'), stableStringify({ ...u, content: uText, content_hash: computeContentHash(uText), version: u.version + 1 }) + '\n');
  const m = read('m');
  writeFileSync(path('m'), stableStringify({ ...m, summary: 'summary of m, edited by a teammate', version: m.version + 1 }) + '\n');
  const o = read('o');
  writeFileSync(path('n'), stableStringify({ ...o, sync_id: 'sync-n', content: 'content of n', content_hash: computeContentHash('content of n'), summary: 'summary n' }) + '\n');
  mkdirSync(join(syncDir, 'edges'), { recursive: true });
  writeFileSync(join(syncDir, 'edges', `${computeEdgeHash('sync-n', 'DEPENDS_ON', 'sync-o')}.json`),
    stableStringify({ from_sync_id: 'sync-n', to_sync_id: 'sync-o', relation: 'DEPENDS_ON', created_at: '2026-12-10T00:00:00.000Z' }) + '\n');
}

// ---------------------------------------------------------------- Part A
async function partA(): Promise<void> {
  console.error('\n📋 Part A: an embedding failure defers that chunk, the rest imports');
  await withDb('kg-defer-a-', async (s, syncDir) => {
    await seed(s, syncDir);
    const f = failing();
    const r = await importAll(syncDir, s, f as any, linker, {} as any);
    assert(JSON.stringify([...r.deferred].sort()) === JSON.stringify(['sync-n', 'sync-u']), 'result.deferred lists n and u', JSON.stringify(r.deferred));
    assert(f.calls === 1, 'after the first failure the rest of the run defers without calling Ollama', `calls=${f.calls}`);
    assert((await s.findChunkBySyncId('sync-n')) === null, 'the new chunk is not created');
    assert((await s.findChunkBySyncId('sync-u'))?.content === 'content of u', 'the changed chunk keeps its old content (not deleted, not half-written)');
    assert((await s.findChunkBySyncId('sync-m'))?.summary === 'summary of m, edited by a teammate', 'a metadata-only change imports without embedding');
    const st = status.readStatus(syncDir);
    assert(JSON.stringify(st.import_deferred) === JSON.stringify([{ sync_id: 'sync-n', reason: 'ollama_failed' }, { sync_id: 'sync-u', reason: 'ollama_failed' }]), 'status: import_deferred', JSON.stringify(st));
    assert((await s.getAllEdges()).length === 0, 'the edge to the deferred chunk waits');
    assert(JSON.parse(readFileSync(join(syncDir, 'manifest.json'), 'utf-8')).last_import_at !== '', 'the import finished and stamped last_import_at (advances as today)');
  });
}

// ---------------------------------------------------------------- Part B
async function partB(): Promise<void> {
  console.error('\n📋 Part B: retryDeferred');
  await withDb('kg-defer-b-', async (s, syncDir) => {
    await seed(s, syncDir);
    await importAll(syncDir, s, failing() as any, linker, {} as any);
    const manifestPath = join(syncDir, 'manifest.json');
    const stamp = JSON.parse(readFileSync(manifestPath, 'utf-8')).last_import_at;
    const f = failing();
    let r = await retryDeferred(syncDir, s, f as any, linker);
    assert(!!r && r.deferred.length === 2 && f.calls === 1, 'a retry while Ollama is still down: one call, both still deferred', JSON.stringify(r?.deferred));
    r = await retryDeferred(syncDir, s, okEmbedder, linker);
    assert(r?.new_chunks === 1 && r?.updated_chunks === 1 && r?.deferred.length === 0, 'with Ollama back: n created, u updated', JSON.stringify(r));
    assert((await s.findChunkBySyncId('sync-u'))?.content === 'content of u, rewritten by a teammate', "u has the teammate's text");
    assert(r?.new_edges === 1, 'the edge n -> o is created by the retry', JSON.stringify(r));
    assert(!existsSync(join(syncDir, '.status.json')), 'the status file is gone');
    assert(JSON.parse(readFileSync(manifestPath, 'utf-8')).last_import_at === stamp, 'the retry does not stamp the manifest');
    assert((await retryDeferred(syncDir, s, okEmbedder, linker)) === null, 'nothing deferred: null');
    const again = await importAll(syncDir, s, okEmbedder, linker, {} as any);
    assert(again.blocked_chunks.length === 0 && again.updated_chunks === 0 && again.new_chunks === 0, 'the next full import finds everything in sync (the retry set the base map)', JSON.stringify(again));
    status.refreshStatus(syncDir, { importDeferred: [{ sync_id: 'sync-gone', reason: 'ollama_failed' }] });
    r = await retryDeferred(syncDir, s, okEmbedder, linker);
    assert(!!r && r.new_chunks === 0 && status.readStatus(syncDir).import_deferred.length === 0, 'a deferred id whose file is gone leaves the list');
  });
}

// ---------------------------------------------------------------- Part C
async function partC(): Promise<void> {
  console.error('\n📋 Part C: DeferredRetry');
  await withDb('kg-defer-c-', async (s, syncDir) => {
    let t = 1_000_000;
    const dr = new DeferredRetry(() => t);
    const due = () => dr.runIfDue(syncDir, s, okEmbedder, linker);
    const defer = () => status.refreshStatus(syncDir, { importDeferred: [{ sync_id: 'sync-zz', reason: 'ollama_failed' }] });
    assert((await due()) === null, 'nothing deferred: no retry');
    defer();
    dr.noteImport({ deferred: ['sync-zz'] } as any);
    t += DEFERRED_RETRY_MS - 1;
    assert((await due()) === null && status.deferredIds(syncDir).has('sync-zz'), 'within 30 s of the deferring import: no retry');
    t += 1;
    assert((await due()) !== null && !status.deferredIds(syncDir).has('sync-zz'), 'at 30 s: the retry runs');
    defer();
    t += 10_000;
    assert((await due()) === null, 'a retry counts as an attempt too: the next waits 30 s');
    dr.noteImport({ deferred: [] } as any);
    t += 20_000;
    assert((await due()) !== null, 'an import that deferred nothing does not reset the clock');
  });
}

// ---------------------------------------------------------------- Part D
async function partD(): Promise<void> {
  console.error('\n📋 Part D: import_failed');
  await withDb('kg-defer-d-', async (s, syncDir) => {
    await s.createChunk(input('a'));
    await exportAll(s, syncDir);
    const broken = new Proxy(s, {
      get(target, p) {
        if (p === 'findChunkBySyncId') return async () => { throw new Error('boom from the test'); };
        const v = (target as any)[p];
        return typeof v === 'function' ? v.bind(target) : v;
      },
    }) as IStorage;
    let threw = '';
    try { await importAll(syncDir, broken, okEmbedder, linker, {} as any); } catch (e) { threw = (e as Error).message; }
    assert(threw === 'boom from the test' && status.readStatus(syncDir).import_failed === 'boom from the test', 'an import that throws is rethrown and recorded as import_failed', threw);
    await importAll(syncDir, s, okEmbedder, linker, {} as any);
    assert(!existsSync(join(syncDir, '.status.json')), 'the next import that finishes clears it');
  });
}

async function main(): Promise<void> {
  console.error('🧪 Sync defer test');
  if (!only || only === 'A') await partA();
  if (!only || only === 'B') await partB();
  if (!only || only === 'C') await partC();
  if (!only || only === 'D') await partD();
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
}
main().catch((e) => { console.error('Fatal error:', e); process.exit(1); });
```

- [ ] **Step 2: Run it, see it fail**

Run: `npx tsx scripts/sync-defer-test.ts`
Expected: FAIL at load: `The requested module '../src/sync/import.js' does not provide an export named 'DEFERRED_RETRY_MS'` (or `retryDeferred`).

- [ ] **Step 3: Wait for V1**

`until [ -f /tmp/kg-tr3/V1.done ]; do sleep 30; done`

- [ ] **Step 4: `src/sync/format.ts`**

In `interface ImportResult`, after `reexported_chunks: number;`:

```ts
  // R8 (team readiness 6): sync_ids whose embedding failed in this run; not imported, listed in sync/.status.json, retried later.
  deferred: string[];
```

- [ ] **Step 5: `src/sync/import.ts`, the R8 pieces**

Imports: change `import { refreshStatus } from './status.js';` to `import { refreshStatus, deferredIds } from './status.js';`; add `type SyncBase,` to the import list from `./sync-base.js`.

Add after `sameMerged` (before the `importAll` doc comment):

```ts
// ============================================================
// R8: an embedding failure defers one chunk; one pass shared by importAll and retryDeferred
// ============================================================

/** One run's embedding state. After the first failure the rest of the run defers without calling Ollama. */
interface Deferral { down: boolean; ids: string[] }

/**
 * Embed `content` for an import. With a Deferral a failure defers the chunk (returns null) instead of
 * throwing; without one (resolveConflict: a person's command, index decision 11) it throws as before.
 */
async function embedOrDefer(embedder: Embedder, content: string, syncId: string, deferral?: Deferral): Promise<number[] | null> {
  if (!deferral) return embedder.embed(content);
  if (!deferral.down) {
    try {
      return await embedder.embed(content);
    } catch (e) {
      deferral.down = true;
      log(`importAll: embedding failed, deferring every chunk that needs one in this run: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  deferral.ids.push(syncId);
  return null;
}

/** What one pass over sync files accumulates. */
interface Run {
  base: SyncBase;
  conflicts: SyncConflict[];
  relink: RelinkList;
  reexportIds: string[];
  result: ImportResult;
  deferral: Deferral;
}

async function newRun(storage: IStorage): Promise<Run> {
  return {
    base: await loadSyncBase(storage),
    conflicts: [],
    relink: [],
    reexportIds: [],
    result: {
      new_chunks: 0, updated_chunks: 0, deleted_chunks: 0, blocked_chunks: [], new_edges: 0, removed_edges: 0,
      relinked_chunks: 0, new_attachments: 0, deleted_attachments: 0, gc_attachment_bytes: 0, reexported_chunks: 0,
      deferred: [],
    },
    deferral: { down: false, ids: [] },
  };
}

const toDeferrals = (ids: string[]) => ids.map((sync_id) => ({ sync_id, reason: 'ollama_failed' }));

/** Team readiness 6: an import that throws is recorded in the status file's import_failed, then rethrown. */
async function recordingFailure<T>(syncDir: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    refreshStatus(syncDir, { importFailed: e instanceof Error ? e.message : String(e) });
    throw e;
  }
}

/** Step 3 for one normalized sync file: create it, take the file, keep the local side, or hold a conflict (R0-R3); R8 defers. */
async function importOneFile(remote: RawSyncChunk, run: Run, storage: IStorage, embedder: Embedder): Promise<void> {
  const local = await storage.findChunkBySyncId(remote.sync_id);
  if (!local) {
    const id = await importNewChunk(remote, storage, embedder, run.relink, run.deferral);
    if (!id) return;   // R8: deferred; its file keeps it "present", the base map is untouched
    const created = await storage.getChunk(id);
    if (created) run.base.setFrom(created);
    run.result.new_chunks++;
    return;
  }

  const entry = run.base.get(remote.sync_id);
  const outcome = decide(chunkHash(local), fileHash(remote), entry?.h);
  if (outcome === 'conflict') {
    run.conflicts.push({
      sync_id: remote.sync_id,
      kind: 'edit',
      summary: remote.summary || local.summary,
      fields: diffFields(exportChunk(local) as RawSyncChunk, remote),
      local_updated: local.updated_at,
      remote_updated: remote.updated_at ?? '',
    });
    log(`importAll: both sides changed ${remote.sync_id} since the last sync — held for a person`);
    return;
  }

  const merged = mergeFields(local, remote, entry);
  if (outcome === 'remote') {
    // R8: deferred -> nothing changed, the base map keeps the old entry, so the retry sees 'remote' again
    if (!(await applyRemote(remote, local, merged, storage, embedder, run.relink, run.deferral))) return;
    run.result.updated_chunks++;
  } else {
    // 'same' or 'local': only the merge fields (and, for 'same', the larger version) can change here.
    const version = outcome === 'same' ? Math.max(local.version, canonicalSyncFile(remote).version) : local.version;
    if (!sameMerged(local, merged) || version !== local.version) {
      await storage.updateChunk(local.id, { ...merged, version });
      run.result.updated_chunks++;
    }
  }
  const after = (await storage.getChunk(local.id))!;
  // The base records "agreed with the file" only once the file holds it: when it already does, here; else
  // exportChunkToFile sets it after a write (a refused write leaves the base alone). 'local' always
  // re-exports: the file equals the base, so writing the database version overwrites nothing remote, and
  // it covers an export that was lost (daemon killed in the debounce, a failed write).
  if (outcome !== 'local' && sameFileModuloMergeOrder(exportChunk(after) as RawSyncChunk, remote)) run.base.setFrom(after);
  else run.reexportIds.push(after.id);
}

/** Step 5: import edge files whose endpoints both exist locally; existing edges are skipped. Returns how many files were read. */
async function importEdgeFiles(edgesDir: string, storage: IStorage, result: ImportResult): Promise<number> {
  // (body: today's step 5 of importAll, moved here unchanged: from `const remoteEdges = readJsonDir<SyncEdgeFile>(edgesDir);`
  //  through the end of its `for (const [edgeHash, remoteEdge] of remoteEdges)` loop; `result.new_edges++` stays)
  return remoteEdges.size;
}

/** Step 6: relink new and changed chunks (the full corpus is there now). */
async function relinkChunks(run: Run, linker: Linker): Promise<void> {
  for (const c of run.relink) {
    try {
      await linker.relinkChunk(c.id, c.embedding, undefined, c.layer ?? undefined, c.domain, c.bead); // links 4.3: no automatic bead-to-bead edge
      run.result.relinked_chunks++;
    } catch (e) {
      log(`importAll: auto-relink failed for ${c.id}:`, e);
    }
  }
}

/** Step 6c, R1: a merge that changed a chunk's merge fields (or a 'local' outcome) rewrites its sync file. */
async function reexportMerged(run: Run, syncDir: string, storage: IStorage, writeGuard?: () => string | null): Promise<{ written: string[]; refusedMarkers: string[]; refusedFormat: string | null }> {
  const out = { written: [] as string[], refusedMarkers: [] as string[], refusedFormat: null as string | null };
  for (const id of run.reexportIds) {
    try {
      const m = await storage.getChunk(id);
      if (!m?.sync_id) continue;
      const w = await exportChunkToFile(m, syncDir, { base: run.base, guard: writeGuard });
      if (w === 'written') { run.result.reexported_chunks++; out.written.push(chunkRelPath(m.sync_id)); }
      else if (w === 'refused_marker') out.refusedMarkers.push(chunkRelPath(m.sync_id));
      else if (w === 'refused_format') out.refusedFormat = writeGuard?.() ?? 'export refused';
    } catch (e) {
      log(`importAll: re-export of merged fields failed for ${id}:`, e);
    }
  }
  return out;
}
```

`importEdgeFiles`'s body is the existing step-5 code of `importAll`, moved as is (from `const remoteEdges = readJsonDir<SyncEdgeFile>(edgesDir);` to the end of the `for (const [edgeHash, remoteEdge] of remoteEdges)` loop), followed by `return remoteEdges.size;`. Its `result.new_edges++` keeps working because the parameter is named `result`.

- [ ] **Step 6: `importAll` uses the pieces**

Rename the existing `export async function importAll(...)` to `async function importAllRun(...)` (same parameters) and add above it:

```ts
export async function importAll(
  syncDir: string,
  storage: IStorage,
  embedder: Embedder,
  linker: Linker,
  config: KnowledgeConfig,
  opts: ImportOptions = {},
): Promise<ImportResult> {
  return recordingFailure(syncDir, () => importAllRun(syncDir, storage, embedder, linker, config, opts));
}
```

Add to `importAll`'s doc comment (it stays on the exported wrapper): "R8: a chunk whose embedding fails is deferred (not created, not updated, not deleted, not exported), listed in `sync/.status.json` and `result.deferred`, and retried by `retryDeferred`. An import that throws is recorded as `import_failed`."

Inside `importAllRun`:
1. Replace the `const result: ImportResult = { ... };` block with nothing, and replace `const base = await loadSyncBase(storage);` with `const run = await newRun(storage);`. In the rest of the function, `base` becomes `run.base`, `result` becomes `run.result`, `conflicts` becomes `run.conflicts`, `chunksToRelink` becomes `run.relink`, `reexportIds` becomes `run.reexportIds`; delete the now unused local declarations `const conflicts: SyncConflict[] = [];`, `const chunksToRelink: RelinkList = [];`, `const reexportIds: string[] = [];`.
2. Step 3: the loop body after `present.add(remote.sync_id);` becomes the single line `await importOneFile(remote, run, storage, embedder);` (the code moved to `importOneFile`).
3. Step 5: replace the moved code with `const edgeFileCount = await importEdgeFiles(edgesDir, storage, run.result);`; in step 7's manifest use `edge_count: edgeFileCount,` instead of `remoteEdges.size`.
4. Step 6: replace the relink loop with `await relinkChunks(run, linker);`.
5. Step 6c: replace the re-export loop and its `refusedMarkers` / `refusedFormat` declarations with `const re = await reexportMerged(run, syncDir, storage, opts.writeGuard);`; `base.save();` becomes `run.base.save();`.
6. After `run.result.blocked_chunks = [...run.conflicts, ...carried];` add `run.result.deferred = [...run.deferral.ids];`, and append `, ${run.result.deferred.length} deferred` to the summary `log(...)` line.
7. Step 8: the `refreshStatus` call becomes:

```ts
  refreshStatus(syncDir, {
    gitConflictAdd: [...unparseable.map((f) => `chunks/${f}`), ...re.refusedMarkers],
    ...(re.refusedFormat ? { exportRefused: re.refusedFormat } : {}),
    importDeferred: toDeferrals(run.result.deferred),   // a full import judges every file: it replaces the list
    importFailed: null,
  });
  return run.result;
```

- [ ] **Step 7: the three helpers take a Deferral**

`importNewChunk`: add the parameter `deferral?: Deferral`, return `Promise<string | null>`, and replace the embedding line with:

```ts
  const embedding = step ? placeholderEmbedding(remote.issue_ref as string) : await embedOrDefer(embedder, remote.content, remote.sync_id, deferral);
  if (!embedding) return null;   // R8: deferred
```

`importUpdatedChunk`: add `deferral?: Deferral`, return `Promise<boolean>`, replace `const embedding = step ? null : await embedder.embed(remote.content);` with:

```ts
  const embedding = step ? null : await embedOrDefer(embedder, remote.content, remote.sync_id, deferral);
  if (!step && !embedding) return false;   // R8: deferred, nothing written
```

and end it with `return true;`.

`applyRemote`: add `deferral?: Deferral`, return `Promise<boolean>`:

```ts
  if (computeContentHash(local.content) !== remote.content_hash) return importUpdatedChunk(remote, local.id, merged, storage, embedder, relink, deferral);
  await importMetadataUpdate(remote, local.id, merged, storage);
  return true;
```

`resolveConflict` keeps calling `applyRemote(...)` and `importNewChunk(...)` without a Deferral (decision 11: a failure throws).

- [ ] **Step 8: `retryDeferred`, `addConflicts`, `DeferredRetry`**

Add after `resolveConflict`:

```ts
/** Add entries to .conflicts.json, replacing an earlier entry of the same sync_id (importAll rewrites the whole file; the retry adds). */
function addConflicts(syncDir: string, add: SyncConflict[]): void {
  const keep = readConflictEntries(syncDir).filter((c) => !add.some((a) => a.sync_id === c.sync_id));
  const now = new Date().toISOString();
  try {
    writeFileSync(join(syncDir, '.conflicts.json'), JSON.stringify([...keep, ...add.map((c) => ({ ...c, detected_at: now }))], null, 2) + '\n', 'utf-8');
  } catch (e) {
    log('addConflicts: failed to write .conflicts.json:', e);
  }
}

/**
 * R8: retry only the chunks the status file lists as deferred. An import read their files while embedding
 * failed and `last_import_at` moved on, so the import gate will not bring them back. Re-reads only those
 * files, then every edge file (index decision 10: an edge to a retried chunk is created now), relinks and
 * re-exports like an import. It does not stamp the manifest; its own writes go to the self-write ledger.
 * A listed file that is now gone or unparseable leaves the list (the next full import judges it).
 * Returns null when nothing is deferred.
 */
export async function retryDeferred(
  syncDir: string,
  storage: IStorage,
  embedder: Embedder,
  linker: Linker,
  opts: ImportOptions = {},
): Promise<ImportResult | null> {
  const ids = [...deferredIds(syncDir)];
  if (ids.length === 0) return null;
  return recordingFailure(syncDir, async () => {
    const run = await newRun(storage);
    for (const sid of ids) {
      const raw = readJsonFile<RawSyncChunk>(join(syncDir, 'chunks', `${sid}.json`));
      const remote = raw ? normalizeSyncChunk(sid, raw) : null;
      if (remote) await importOneFile(remote, run, storage, embedder);
    }
    await importEdgeFiles(join(syncDir, 'edges'), storage, run.result);
    await relinkChunks(run, linker);
    const re = await reexportMerged(run, syncDir, storage, opts.writeGuard);
    run.base.save();
    if (re.written.length > 0) recordSelfWrites(syncDir, re.written);
    if (run.conflicts.length > 0) addConflicts(syncDir, run.conflicts);
    run.result.blocked_chunks = run.conflicts;
    run.result.deferred = [...run.deferral.ids];
    refreshStatus(syncDir, {
      gitConflictAdd: re.refusedMarkers,
      ...(re.refusedFormat ? { exportRefused: re.refusedFormat } : {}),
      importDeferred: toDeferrals(run.result.deferred),
      importFailed: null,
    });
    log(`retryDeferred: ${ids.length} retried: ${run.result.new_chunks} new, ${run.result.updated_chunks} updated, ${run.result.new_edges} edges, ${run.result.deferred.length} still deferred`);
    return run.result;
  });
}

/** R8: deferred chunks are retried at most once per this many ms (spec: "today's cooldown, kept for mutating calls too"). */
export const DEFERRED_RETRY_MS = 30_000;

/**
 * The R8 retry throttle, shared by the daemon and the two-machine fixture (index decision 2). An import
 * that deferred something counts as an attempt. The clock is read again when a retry ends, so a slow
 * failing retry (a hung Ollama: 3 x 60 s) is never followed at once by the next.
 */
export class DeferredRetry {
  private last = 0;
  constructor(private readonly now: () => number = Date.now) {}

  noteImport(r: ImportResult | null): void {
    if (r && r.deferred.length > 0) this.last = this.now();
  }

  async runIfDue(syncDir: string, storage: IStorage, embedder: Embedder, linker: Linker, opts: ImportOptions = {}): Promise<ImportResult | null> {
    if (deferredIds(syncDir).size === 0) return null;
    if (this.now() - this.last < DEFERRED_RETRY_MS) return null;
    this.last = this.now();
    try {
      return await retryDeferred(syncDir, storage, embedder, linker, opts);
    } finally {
      this.last = this.now();
    }
  }
}
```

- [ ] **Step 9: Run, see it pass**

Run: `npx tsx scripts/sync-defer-test.ts` → `0 failed`. Run: `npx tsc --noEmit -p .` → exit 0 (V2's files excepted while V2 is open; name them).
Run each, every one exit 0 (unchanged tests guard the refactor, risk 2):

```bash
for t in sync-rules team-sync sync-dataloss sync-gate links-sync issue-approval step-beads links-related links-anchor; do
  npx tsx scripts/$t-test.ts >/tmp/kg-tr3-$t.out 2>&1; echo "$t exit=$?  $(grep -E '[0-9]+ passed' /tmp/kg-tr3-$t.out | tail -1)"
done
```

- [ ] **Step 10: Marker**

`mkdir -p /tmp/kg-tr3 && touch /tmp/kg-tr3/V3.done`

---

### Task V6: the fixture and the two-machine cases T-8, T-9

Spec 8.2 T-8 ("B's `sync/chunks` made read-only, B stores a chunk, an import runs, permission restored | the chunk survives the import, is in `export_failed`, and is written after the fix") and T-9 ("B's embedder throws; A pushes one new chunk linked to an old one, one edited text, one status change | B imports the status change; the other two are in `import_deferred`, not deleted, not exported; the edge file to the new chunk stays (R6); with the embedder restored, the next retry (30 s on the test clock) imports them (R8)"); 9 item 3's done criterion (hook and `kg sync status` in T-8); index decision 1; claim 4.

**Files:**
- Modify: `scripts/fixtures/team-sync.ts` (additive: the existing behaviour stays identical)
- Create: `scripts/team-sync-visible-test.ts`

**Depends on:** V3 (same lane), V2 (the exporter re-queue). Steps 1-2 run before the wait.

- [ ] **Step 1: The fixture (`scripts/fixtures/team-sync.ts`)**

Import: change `import { importIfNewer, importPulled, resolveConflict } from '../../src/sync/import.js';` to `import { DeferredRetry, importAllFlushed, importIfNewer, importPulled, resolveConflict } from '../../src/sync/import.js';`.

In class `Machine`, after `format = 1;` add:

```ts
  /** The embedder of this machine's "daemon" (T-9 makes B's throw); defaults to the zero embedder. */
  embedder: { embed: (text: string) => Promise<number[]> } = embedder;
  /** The test clock of R8's 30 s retry (T-9 moves it). */
  clock = Date.now();
  private readonly retry = new DeferredRetry(() => this.clock);
```

(`embedder` on the right is the module-level zero embedder already declared at the top of the file; keep that declaration.)

Replace every use of the module-level `embedder` inside the class methods by `this.embedder as any` (in `open`'s `beforeWrite`, `write`, `sync`, `resolve`, `evolve`), and wire the retry like `src/daemon.ts` does (V5):

```ts
  async open(): Promise<this> {
    mkdirSync(join(this.syncDir, 'chunks'), { recursive: true });
    this.storage = await createStorage('kuzu', join(this.kgDir, 'data', 'knowledge'));
    this.exporter = createAutoExporter(this.storage, this.syncDir, {
      runExclusive: (() => Promise.resolve(undefined)) as any,
      beforeWrite: async (protect) => {
        this.retry.noteImport(await importIfNewer(this.syncDir, this.storage, this.embedder as any, this.linker, {} as any, { protectSyncIds: protect, writeGuard: this.guard }));
      },
      writeGuard: this.guard,
    });
    return this;
  }

  /** The daemon's mutating path: import what was pulled (R2, no cooldown), the R8 retry when due, then run `fn`. */
  write<T>(fn: () => Promise<T>): Promise<T> {
    return this.mutex.runExclusive(async () => {
      this.retry.noteImport(await importPulled(this.exporter, this.syncDir, this.storage, this.embedder as any, this.linker, {} as any, { writeGuard: this.guard }));
      await this.retry.runIfDue(this.syncDir, this.storage, this.embedder as any, this.linker, { writeGuard: this.guard });
      return fn();
    });
  }
  /** The daemon's startup import, or a read past the cooldown (plus the R8 retry when due). */
  sync(): Promise<ImportResult | null> {
    return this.mutex.runExclusive(async () => {
      const r = await importPulled(this.exporter, this.syncDir, this.storage, this.embedder as any, this.linker, {} as any, { writeGuard: this.guard });
      this.retry.noteImport(r);
      await this.retry.runIfDue(this.syncDir, this.storage, this.embedder as any, this.linker, { writeGuard: this.guard });
      return r;
    });
  }
  /** What `kg sync import` runs: flush, then a full import whatever the gate says (T-8). */
  importNow(): Promise<ImportResult> {
    return this.mutex.runExclusive(async () => {
      const r = await importAllFlushed(this.exporter, this.syncDir, this.storage, this.embedder as any, this.linker, {} as any, { writeGuard: this.guard });
      this.retry.noteImport(r);
      return r;
    });
  }
```

`resolve` and `evolve` change only `embedder` -> `this.embedder as any`. With the default embedder and no `import_deferred` in any status file, `noteImport` and `runIfDue` do nothing, so T-0..T-14 behave exactly as before.

- [ ] **Step 2: Write `scripts/team-sync-visible-test.ts`**

```ts
#!/usr/bin/env npx tsx
/**
 * The two-machine test of team readiness 8.2, sub-project 3: T-8 (a failed export) and T-9 (no Ollama on B).
 * Same fixture as scripts/team-sync-test.ts (index decision 1). Temp folders, real git, no Ollama.
 * Run one case: npx tsx scripts/team-sync-visible-test.ts T-9
 */
import { chmodSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { spawnSync } from 'child_process';
import { newTop, firstMachine, cloneMachine, chunkInput, beadInput, type Machine } from './fixtures/team-sync.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const only = process.argv[2];
const sorted = (a: string[] = []) => JSON.stringify([...a].sort());

async function run(name: string, fn: (top: string, bare: string, keep: (m: Machine) => Machine) => Promise<void>): Promise<void> {
  if (only && only !== name) return;
  console.error(`\n📋 ${name}`);
  const { top, bare } = newTop(`kg-team-${name}-`);
  const machines: Machine[] = [];
  try { await fn(top, bare, (m) => { machines.push(m); return m; }); }
  catch (e) { console.error(`  💥 ${name}: ${e instanceof Error ? e.stack : e}`); failed++; }
  finally {
    for (const m of machines) { try { await m.close(); } catch { /* ignore */ } }
    rmSync(top, { recursive: true, force: true });
  }
}

/** A and B with chunks `sids` and beads (`sid -> ref`) created on A, pushed, imported by B. */
async function pair(top: string, bare: string, keep: (m: Machine) => Machine, sids: string[], beads: Record<string, string> = {}): Promise<[Machine, Machine]> {
  const A = keep(await firstMachine(top, bare, 'A'));
  await A.write(async () => {
    for (const s of sids) await A.store(chunkInput(s));
    for (const [s, ref] of Object.entries(beads)) await A.store(beadInput(s, ref));
  });
  await A.flush();
  A.commit('seed');
  A.push();
  const B = keep(await cloneMachine(top, bare, 'B'));
  await B.sync();
  return [A, B];
}
async function ship(m: Machine, msg: string): Promise<void> { await m.flush(); m.commit(msg); m.push(); }

/** The prompt hook, installed in its own folder; run with CLAUDE_PROJECT_DIR = a machine's root. */
function installHooks(top: string, home: string): string {
  const hp = join(top, 'hooks');
  mkdirSync(join(hp, '.knowledge-graph'), { recursive: true });
  mkdirSync(home, { recursive: true });
  writeFileSync(join(hp, '.knowledge-graph', 'config.json'), JSON.stringify({ version: 2, project_id: 'hooks', project_name: 'hooks', kg_format: 1 }));
  const r = spawnSync('bash', [join(ROOT, 'scripts', 'setup-hooks.sh')], { cwd: hp, encoding: 'utf-8', env: { ...process.env, HOME: home } });
  if (r.status !== 0) throw new Error(`setup-hooks.sh failed: ${r.stderr}`);
  return hp;
}
function hookContext(projectRoot: string, home: string, hp: string): string {
  const r = spawnSync('bash', [join(hp, '.claude', 'hooks', 'kg-sync-conflict-check.sh')], { cwd: projectRoot, input: '{}', encoding: 'utf-8', env: { ...process.env, HOME: home, CLAUDE_PROJECT_DIR: projectRoot } });
  const out = (r.stdout ?? '').trim();
  if (!out) return '';
  try { return JSON.parse(out).hookSpecificOutput.additionalContext as string; } catch { return out; }
}
function syncStatus(projectRoot: string, home: string): string {
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, KG_SESSIONS_DIR: join(home, 'sessions'), OLLAMA_URL: 'http://127.0.0.1:9' };
  delete env.CLAUDE_PROJECT_DIR;
  const r = spawnSync('npx', ['tsx', join(ROOT, 'src', 'cli.ts'), 'sync', 'status'], { cwd: projectRoot, encoding: 'utf-8', env });
  return `${r.stdout ?? ''}${r.stderr ?? ''}`;
}

async function main(): Promise<void> {
  console.error('🧪 Team sync visible test (two clones, one bare remote)');

  await run('T-8', async (top, bare, keep) => {
    if (process.getuid?.() === 0) { console.error('  ⏭️  running as root: chmod cannot force a write failure, T-8 skipped'); return; }
    const [A, B] = await pair(top, bare, keep, ['o']);
    const home = join(top, 'home');
    const hp = installHooks(top, home);
    const chunks = join(B.syncDir, 'chunks');
    chmodSync(chunks, 0o555);
    try {
      await B.write(() => B.store(chunkInput('n8')));
      await B.flush();
      let st = B.status();
      assert(st?.export_failed?.[0]?.sync_id === 'n8' && st.export_failed[0].attempts === 1, 'T-8: the failed export is listed in export_failed', JSON.stringify(st));
      const ctx = hookContext(B.root, home, hp);
      assert(ctx.includes('KG sync problem: 1 chunk(s) not exported') && ctx.includes('n8'), "T-8: the next prompt's hook output shows it", ctx.slice(0, 600));
      const out = syncStatus(B.root, home);
      assert(out.includes('Not exported: 1 chunk(s)') && out.includes('n8'), 'T-8: kg sync status shows it', out.slice(-800));
      const r = await B.importNow();   // claim 4: a pull cannot write into the read-only folder; this is what kg sync import runs
      assert(!!(await B.find('n8')) && r.deleted_chunks === 0, 'T-8: the chunk survives the import', JSON.stringify(r));
      st = B.status();
      assert((st?.export_failed?.[0]?.attempts ?? 0) >= 2, "T-8: the import's flush retried it and it is still listed", JSON.stringify(st));
    } finally { chmodSync(chunks, 0o755); }
    await B.flush();
    assert(B.fileOf('n8')?.summary === 'summary n8', 'T-8: written after the fix');
    assert(B.status() === null, 'T-8: the status file is gone', JSON.stringify(B.status()));
    assert(hookContext(B.root, home, hp) === '', 'T-8: the hook is silent again');
    await ship(B, 'B stores n8');
    A.pull();
    await A.sync();
    assert(!!(await A.find('n8')), 'T-8: A gets n8 once B pushes');
  });

  await run('T-9', async (top, bare, keep) => {
    const [A, B] = await pair(top, bare, keep, ['o', 'x', 'p'], { z: 'Z-1' });
    const zero = B.embedder;
    let calls = 0;
    B.embedder = { embed: async () => { calls++; throw new Error('Ollama embed failed: connect ECONNREFUSED 127.0.0.1:11434'); } };
    await A.write(async () => {
      await A.store(chunkInput('n9'));
      await A.link('n9', 'o');
      await A.edit('x', { content: 'x rewritten by A' });
      await A.edit('z', { issue_status: 'in_progress' });
    });
    await ship(A, 'A: a new chunk n9 linked to o, an edited text x, a status change z');
    const edgeFiles = () => existsSync(join(B.syncDir, 'edges')) ? readdirSync(join(B.syncDir, 'edges')).sort() : [];
    B.pull();
    const pulledEdges = edgeFiles();   // holds A's edge file n9 -> o
    const r = await B.sync();
    assert((await B.byS('z')).issue_status === 'in_progress', 'T-9: B imports the status change (no embedding needed)');
    assert((await B.find('n9')) === null && (await B.byS('x')).content === 'content of x', 'T-9: the new chunk and the edited text are not imported');
    assert(sorted(r?.deferred) === sorted(['n9', 'x']) && sorted((B.status()?.import_deferred ?? []).map((d: any) => d.sync_id)) === sorted(['n9', 'x']), 'T-9: both are in import_deferred', JSON.stringify(B.status()));
    assert(calls === 1, 'T-9: one embedding attempt for the whole import', `calls=${calls}`);
    assert(B.rawFile('x') === A.rawFile('x') && B.rawFile('n9') === A.rawFile('n9'), "T-9: B's files are A's (not deleted)");

    // Not exported while deferred: a queued export of x and an edge refresh write nothing over the pulled files.
    const xId = (await B.byS('x')).id;
    B.exporter.queueChunkExport(xId);
    await B.write(() => B.link('o', 'p'));
    await B.flush();
    assert(B.rawFile('x') === A.rawFile('x') && B.exporter.pendingChunkIds().includes(xId), 'T-9: x is held, not exported over the pulled file');
    assert(pulledEdges.every((f) => edgeFiles().includes(f)), 'T-9: the edge file to the deferred chunk stays (R6)', JSON.stringify({ pulledEdges, now: edgeFiles() }));
    assert(B.porcelain('.knowledge-graph/sync/chunks').length === 0, "T-9: B's chunk files are unchanged in git", JSON.stringify(B.porcelain('.knowledge-graph/sync/chunks')));

    // Ollama back: nothing before 30 s on the test clock, everything after.
    B.embedder = zero;
    B.clock += 10_000;
    await B.write(async () => undefined);
    assert((await B.find('n9')) === null, 'T-9: no retry within 30 s');
    B.clock += 30_000;
    await B.write(async () => undefined);
    assert(!!(await B.find('n9')) && (await B.byS('x')).content === 'x rewritten by A', 'T-9: the next retry imports both (R8)');
    assert((await B.edges()).includes('depends_on:n9>o'), 'T-9: and the edge n9 -> o', JSON.stringify(await B.edges()));
    await B.flush();
    assert(B.status() === null && B.rawFile('x') === A.rawFile('x') && B.porcelain('.knowledge-graph/sync/chunks').length === 0, 'T-9: status cleared, x not rewritten', JSON.stringify(B.status()));
  });

  console.error(`\n📊 Results: ${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
}
main().catch((e) => { console.error('Fatal error:', e); process.exit(1); });
```

- [ ] **Step 3: Wait, run, see it pass**

`until [ -f /tmp/kg-tr3/V2.done ] && [ -f /tmp/kg-tr3/V3.done ]; do sleep 30; done`. V4's hook and CLI lines are needed by T-8's two display assertions; if `/tmp/kg-tr3/V4.done` is not there yet, wait for it too: `until [ -f /tmp/kg-tr3/V4.done ]; do sleep 30; done`.

Run: `npx tsx scripts/team-sync-visible-test.ts` → `0 failed`.
Run: `npx tsx scripts/team-sync-test.ts` → exit 0 (the file is unchanged; this proves the fixture change is behaviour-neutral).

A failing assertion here is a bug in this plan's source: after `V3.done` and `V5.done`, this lane owns every plan file (index), so fix it surgically, test first, and say which file and why in the report.

- [ ] **Step 4: Marker**

`touch /tmp/kg-tr3/V6.done`

---

### Task V7: docs, the spec amendment, the final targeted run

Spec 9 ("Each sub-project ... ends with its tests green, `CLAUDE.md` and `docs/` updated through the `sync-docs` skill").

**Files:**
- Modify: `CLAUDE.md`, `docs/*.md` as the `sync-docs` skill's doc map says
- Modify: `docs/architect/M06-git-sync-and-attachments/module.yaml` (responsibilities line only, if it names the status file)
- Modify: `docs/superpowers/specs/2026-12-09-kg-team-readiness-design.md` (one amendment paragraph in section 6)

**Depends on:** V4, V5, V6: `until [ -f /tmp/kg-tr3/V4.done ] && [ -f /tmp/kg-tr3/V5.done ] && [ -f /tmp/kg-tr3/V6.done ]; do sleep 30; done`.

- [ ] **Step 1: Load the `sync-docs` skill** (`.claude/skills/sync-docs/SKILL.md` and its `references/doc-map.md`) and follow it for this change set: `src/sync/{status,auto-export,import,export,format}.ts`, `src/daemon.ts`, `src/cli.ts`, `scripts/setup-hooks.sh`, `scripts/fixtures/team-sync.ts`, four new test scripts.

- [ ] **Step 2: `CLAUDE.md` (under `/tmp/kg-docs.lock`)**, at least:
  - Testing block: one entry for `scripts/sync-visible-test.ts` (parts A, B, D; source, temp KuzuDB, no Ollama), `scripts/sync-defer-test.ts` (R8, parts A-D), `scripts/team-sync-visible-test.ts` (T-8, T-9; real git, no Ollama; one case: `pass T-9`), `scripts/sync-visible-daemon-test.ts` (needs `npm run build`; temp daemon + fake Ollama).
  - Daemon Architecture: a bullet "**Sync problems are visible (team readiness 3)**": a thrown chunk write stays queued and is listed in `sync/.status.json` `export_failed` (sync_id, error, since, attempts) instead of being dropped; at shutdown `drainAndFlush` records what is still queued (not chunks held by `.conflicts.json` or `import_deferred`), and the next start re-queues it (`requeueFailed`); R8: an embedding failure during an import defers that chunk (not created, not updated, not deleted, not exported; after the first failure the rest of the run defers without calling Ollama), lists it in `import_deferred` and `ImportResult.deferred`, and `DeferredRetry` (30 s, `DEFERRED_RETRY_MS`) re-reads only those files plus the edge files (`retryDeferred`); an import that throws is `import_failed`; the prompt hook `kg-sync-conflict-check.sh` prints "KG sync problem: ..." lines (not blocking) and `kg sync status` prints a Problems block.
  - The sentence that says `src/sync/status.ts` "(... sub-project 3 fills its other fields)": now says every field is filled and by whom.
  - Key Files: the four new test scripts; the `src/sync/status.ts` row adds `deferredIds`, `formatStatusLines`.
  - All System Constraints: a row `Deferred-import retry | 30 s | import.ts (DEFERRED_RETRY_MS)`.

- [ ] **Step 3: The spec amendment (under `/tmp/kg-docs.lock`)**. In section 6 of the spec, after its last bullet, add:

```markdown
**Amended by the sub-project 3 plan (docs/superpowers/plans/2026-12-09-team-readiness-tr3.md, decisions 1-13).** A failed write is re-queued with no timer and retried by the next flush; at shutdown only chunks not held by `.conflicts.json` or `import_deferred` are recorded. `import_failed` is filled and shown too. The hook does not repeat `git_conflict` (its marker grep already shows those files). The R8 retry is one throttle (`DeferredRetry`) that counts a deferring import as an attempt and re-reads only the deferred files plus the edge files. The seeding exception of R0 is not built (risk 4 of the plan). T-8 and T-9 live in `scripts/team-sync-visible-test.ts`; T-8's import is the forced one, since a pull cannot write into a read-only folder.
```

- [ ] **Step 4: Architecture docs (under `/tmp/kg-docs.lock`)**. If `docs/architect/M06-git-sync-and-attachments/module.yaml` describes the status file in its responsibilities, extend that line with "export_failed, import_deferred, import_failed; the R8 deferred retry". No new file needs an `owns` entry. Run `node ~/.claude/skills/architect-docs/scripts/archdocs.mjs check` → last line reports 0 errors.

- [ ] **Step 5: The final targeted run**

```bash
cd /Users/kiet.phi/Documents/AC_Project/upcoz-mobile/flutter_tools/knowledge-graph
npx tsc --noEmit -p .; echo "tsc exit=$?"
until mkdir /tmp/kg-build.lock 2>/dev/null; do sleep 5; done; npm run build >/tmp/kg-tr3-build.out 2>&1; rc=$?; rmdir /tmp/kg-build.lock; echo "build rc=$rc"
for t in sync-visible sync-defer team-sync-visible sync-visible-daemon sync-base sync-rules sync-daemon team-sync sync-dataloss sync-gate links-sync issue-approval step-beads links-related links-anchor daemon-integration build-artifact; do
  env -u CLAUDE_PROJECT_DIR npx tsx scripts/$t-test.ts >/tmp/kg-tr3-$t.out 2>&1; echo "$t exit=$?  $(grep -E -i '[0-9]+ passed' /tmp/kg-tr3-$t.out | tail -1)"
done
```

Expected: `tsc exit=0`, `build rc=0`, every line `exit=0`.

- [ ] **Step 6: Report and marker**

Report to the lead: the targeted run's output lines, the docs files changed, any fix made in V6 step 3 (file, reason). Then `touch /tmp/kg-tr3/V7.done`. The lead runs the full suite (`bash /tmp/kg-suite.sh /tmp/kg-tr3-suite.log`), commits and deploys.

## V7 checklist

- [ ] `CLAUDE.md`: tests, daemon bullet, status.ts sentence, key files, constraints row
- [ ] `docs/*.md` per the doc map
- [ ] spec section 6 amendment
- [ ] archdocs 0 errors
- [ ] targeted run all `exit=0`
