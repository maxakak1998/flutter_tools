# Team readiness sub-project 2, part b: the sync engine (format helpers, base map, write helper, import)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Index, lanes, owners, decisions: `docs/superpowers/plans/2026-12-09-team-readiness-tr2.md`. Rules for every task: part a, "Rules for every task" (read them first). Spec: `docs/superpowers/specs/2026-12-09-kg-team-readiness-design.md` (cited "spec N.N"); the round-1 rulings win over it.

Lane **engine** (builder b2): B1 -> B2 -> B3 -> B4. Test file of the lane: `scripts/sync-rules-test.ts` (new), one part per task, selectable by argument.

---

### Task B1: format helpers, `SyncConflict`, `mergeBlockedBy`, `readConflictIds`

Spec R1 (merge fields), R3 (conflict entries), R9 (unknown fields); index decisions 8, 12, 13.

**Files:**
- Modify: `src/sync/format.ts` (`stableStringify`; new `KNOWN_SYNC_FIELDS`, `RawSyncChunk`, `extrasOf`, `extrasJson`, `parseExtras`, `canonicalSyncFile`, `sameFileIgnoringUpdatedAt`, `SyncConflict`; `ImportResult.blocked_chunks: SyncConflict[]`; remove `LifecycleConflict`)
- Modify: `src/sync/merge.ts` (new `mergeBlockedBy`, `readConflictIds`; `detectLifecycleConflict` returns a `SyncConflict` until B4 removes it; `formatConflictReport` takes a loose type)
- Modify: `src/sync/import.ts` (only `persistConflicts`' entry mapping and the `LifecycleConflict` import)
- Modify: `src/sync/index.ts` (exports)
- Create: `scripts/sync-rules-test.ts` (Part A)

**Depends on:** nothing. **Parallel:** beside A1, A2, C1.

- [ ] **Step 1: Create the test file with Part A.** `scripts/sync-rules-test.ts`:

```ts
#!/usr/bin/env npx tsx
/**
 * Sync rules (team readiness sub-project 2, lane engine). Source, temp KuzuDB, fake embedder, no Ollama.
 *   A  format helpers, SyncConflict, mergeBlockedBy, readConflictIds        (task B1)
 *   B  projection hashes, chunkFromSyncFile, decide, the base map            (task B2)
 *   C  write helper R4/R5/R9, stable edge files R6, exportAll                (task B3)
 *   D  import R0-R3, merge fields, delete conflicts, R7, resolveConflict     (task B4)
 * Run one part: npx tsx scripts/sync-rules-test.ts B
 */
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, readdirSync, statSync, realpathSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { createStorage, type IStorage } from '../src/storage/interface.js';
import { EMBEDDING_DIMENSIONS } from '../src/types.js';
import * as fmt from '../src/sync/format.js';
import * as merge from '../src/sync/merge.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const ZERO = new Array(EMBEDDING_DIMENSIONS).fill(0);
const embedder = { embed: async () => ZERO } as any;
const linker = { relinkChunk: async () => [] } as any;
const only = process.argv[2];

function tmp(prefix: string): string { return realpathSync(mkdtempSync(join(tmpdir(), prefix))); }

async function withDb(prefix: string, fn: (s: IStorage, syncDir: string, root: string) => Promise<void>): Promise<void> {
  const root = tmp(prefix);
  const syncDir = join(root, 'sync');
  mkdirSync(join(syncDir, 'chunks'), { recursive: true });
  const s = await createStorage('kuzu', join(root, 'data', 'knowledge'));
  try { await fn(s, syncDir, root); }
  catch (e) { console.error(`  💥 ${e instanceof Error ? e.stack : e}`); failed++; }
  finally { await s.close(); rmSync(root, { recursive: true, force: true }); }
}

/** A chunk as storage.createChunk takes it; `extra` overrides. Local id = `id`, sync_id = `sync-<id>`. */
function input(id: string, extra: Record<string, unknown> = {}): any {
  return {
    id, sync_id: `sync-${id}`, content: `content of ${id}`, summary: `summary ${id}`,
    embedding: ZERO, source: null, category: 'fact', domain: 'test', importance: 'medium',
    layer: 'core-knowledge', keywords: ['rules'], entities: [], tags: [], version: 1,
    confidence: 0.5, validation_count: 0, refutation_count: 0, last_validated_at: '',
    lifecycle: 'active', access_count: 0, ...extra,
  };
}
function bead(id: string, ref: string, extra: Record<string, unknown> = {}): any {
  return input(id, { category: 'issue', issue_ref: ref, issue_status: 'open', issue_priority: 'p2', blocked_by: [], content: `Title ${ref}\n\nbody`, ...extra });
}

// ---------------------------------------------------------------- Part A (B1)
async function partA(): Promise<void> {
  console.error('\n📋 Part A: format helpers, SyncConflict, mergeBlockedBy, readConflictIds (B1)');
  // A flat object: deep sort gives the exact bytes the old top-level replacer gave.
  const flat = { b: 1, a: ['y', 'x'], c: null, d: 'z' };
  const old = JSON.stringify(flat, Object.keys(flat).sort(), 2);
  assert(fmt.stableStringify(flat) === old, 'stableStringify: same bytes as before for a flat object');
  // A nested object keeps its nested keys (the old replacer dropped them).
  const nested = { z: { b: [2, 1], a: { d: 1, c: 2 } }, a: 1 };
  assert(fmt.stableStringify(nested) === JSON.stringify({ a: 1, z: { a: { c: 2, d: 1 }, b: [2, 1] } }, null, 2), 'stableStringify: nested keys kept and sorted', fmt.stableStringify(nested));

  const raw: any = { sync_id: 's1', content: 'c', summary: 's', x_future: { b: 1, a: 2 }, y_new: 'v' };
  assert(JSON.stringify(Object.keys(fmt.extrasOf(raw)).sort()) === '["x_future","y_new"]', 'extrasOf: only fields this kg does not know');
  assert(fmt.extrasJson(raw) === fmt.stableStringify({ x_future: { a: 2, b: 1 }, y_new: 'v' }), 'extrasJson: stable JSON of the unknown fields');
  assert(fmt.extrasJson({ sync_id: 's1', content: 'c' } as any) === '', 'extrasJson: empty string when there is none');
  assert(fmt.parseExtras('{"x":1}').x === 1 && Object.keys(fmt.parseExtras('not json')).length === 0 && Object.keys(fmt.parseExtras('')).length === 0, 'parseExtras: object, or {} for junk/empty');

  const canon = fmt.canonicalSyncFile(raw);
  assert(canon.layer === 'core-knowledge' && canon.source === '' && canon.lifecycle === 'active' && canon.version === 1
    && Array.isArray(canon.bead_links) && canon.issue_approval === '' && (canon as any).x_future?.a === 2
    && canon.content_hash === fmt.computeContentHash('c'), 'canonicalSyncFile: defaults like storage, hash recomputed, unknown fields kept', JSON.stringify(canon));
  const oldFile: any = { sync_id: 's1', version: 2, content: 'c', summary: 's', domain: 'd', category: 'fact', importance: 'low', layer: null, keywords: [], entities: [], tags: [], lifecycle: 'active', source: null, created_at: 't0', updated_at: 't1' };
  const newFile: any = { ...oldFile, layer: 'core-knowledge', source: '', updated_at: 't2', issue_ref: '', issue_status: '', issue_priority: '', blocked_by: [], attachment_refs: [], issue_approval: '', bead_links: [], content_hash: fmt.computeContentHash('c') };
  assert(fmt.sameFileIgnoringUpdatedAt(oldFile, newFile), 'sameFileIgnoringUpdatedAt: an old-format file equals its defaulted rewrite');
  assert(!fmt.sameFileIgnoringUpdatedAt(oldFile, { ...newFile, version: 3 }), 'sameFileIgnoringUpdatedAt: a version change is a change');

  assert(JSON.stringify(merge.mergeBlockedBy(['q'], ['q', 'p'], [])) === '["p"]', 'mergeBlockedBy: a removal on one side travels, an addition on the other stays');
  assert(JSON.stringify(merge.mergeBlockedBy(['q'], ['q'], ['q', 'r'])) === '["q","r"]', 'mergeBlockedBy: additions on both sides kept');
  assert(JSON.stringify(merge.mergeBlockedBy(undefined, ['a'], ['b', 'a'])) === '["a","b"]', 'mergeBlockedBy: no base -> union (nothing removed)');
  assert(JSON.stringify(merge.mergeBlockedBy(['a', 'b'], ['b'], ['a'])) === '[]', 'mergeBlockedBy: each side removed one -> both gone');

  const dir = tmp('kg-rules-a-');
  try {
    assert(merge.readConflictIds(dir).size === 0, 'readConflictIds: no file -> empty');
    writeFileSync(join(dir, '.conflicts.json'), JSON.stringify([{ sync_id: 'a1', kind: 'edit' }, { sync_id: 'b2', kind: 'delete' }]));
    const ids = merge.readConflictIds(dir);
    assert(ids.has('a1') && ids.has('b2') && ids.size === 2, 'readConflictIds: every sync_id of .conflicts.json');
    writeFileSync(join(dir, '.conflicts.json'), '<<<<<<<');
    assert(merge.readConflictIds(dir).size === 0, 'readConflictIds: unparseable -> empty');
  } finally { rmSync(dir, { recursive: true, force: true }); }

  const c: fmt.SyncConflict = { sync_id: 'abcdef1234', kind: 'edit', summary: 'a rule', fields: ['summary', 'lifecycle'], local_updated: '2026-12-09T01:00:00Z', remote_updated: '2026-12-09T02:00:00Z' };
  const report = merge.formatConflictReport([c]);
  assert(report.includes('edit') && report.includes('summary, lifecycle') && report.includes('kg sync resolve abcdef12 keep-local'), 'formatConflictReport: kind, fields, the resolve commands', report);
}

async function main(): Promise<void> {
  console.error('🧪 Sync rules test');
  if (!only || only === 'A') await partA();
  // B2-B4 add: if (!only || only === 'B') await partB(); ...
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
}
main().catch((e) => { console.error('Fatal error:', e); process.exit(1); });
```

- [ ] **Step 2: Run; expected FAIL.** `npx tsx scripts/sync-rules-test.ts A`: `extrasOf is not a function` (or the nested `stableStringify` assertion fails first).

- [ ] **Step 3: Implement in `src/sync/format.ts`.** Replace `stableStringify` and add below it:

```ts
function sortDeep(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortDeep);
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v as object).sort()) out[k] = sortDeep((v as Record<string, unknown>)[k]);
    return out;
  }
  return v;
}

/**
 * Serialize with keys sorted at every depth, 2-space indent, for stable git diffs.
 * (The old form passed the top-level key list as the replacer, which also dropped every nested key
 * not in that list: an unknown field holding an object was written as {}. Flat objects: same bytes.)
 */
export function stableStringify(obj: unknown): string {
  return JSON.stringify(sortDeep(obj), null, 2);
}

/** Every field this kg writes into a chunk sync file. Any other key is an unknown field (R9), kept in sync_extra. */
export const KNOWN_SYNC_FIELDS: ReadonlySet<string> = new Set([
  'sync_id', 'version', 'content_hash', 'content', 'summary', 'domain', 'category', 'importance', 'layer',
  'keywords', 'entities', 'tags', 'lifecycle', 'source', 'created_at', 'updated_at',
  'issue_ref', 'issue_status', 'issue_priority', 'blocked_by', 'attachment_refs', 'issue_approval', 'bead_links',
]);

/** A chunk sync file as read from disk: the known fields plus any field a newer kg wrote. */
export type RawSyncChunk = SyncChunkFile & Record<string, unknown>;

/** The fields of a sync file that this kg does not know (R9). */
export function extrasOf(raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(raw)) if (!KNOWN_SYNC_FIELDS.has(k)) out[k] = raw[k];
  return out;
}

/** The value of the sync_extra column for a sync file: stable JSON of its unknown fields, '' when none. */
export function extrasJson(raw: Record<string, unknown>): string {
  const e = extrasOf(raw);
  return Object.keys(e).length > 0 ? stableStringify(e) : '';
}

/** Parse a sync_extra value; anything but a JSON object gives {}. */
export function parseExtras(json: string | null | undefined): Record<string, unknown> {
  if (!json) return {};
  try {
    const v = JSON.parse(json);
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/**
 * The canonical form of a chunk sync file: every known field present with the value storage would hold
 * (Kuzu stores a null source as '' and a null layer as 'core-knowledge'), content_hash recomputed from
 * content, unknown fields kept. Two files with the same canonical form describe the same chunk, so an
 * old-format file is never rewritten just to add defaults (R5, index decision 13).
 */
export function canonicalSyncFile(x: RawSyncChunk): RawSyncChunk {
  const content = typeof x.content === 'string' ? x.content : '';
  return {
    ...extrasOf(x),
    sync_id: x.sync_id,
    version: typeof x.version === 'number' ? x.version : 1,
    content_hash: computeContentHash(content),
    content,
    summary: x.summary ?? '',
    domain: x.domain ?? '',
    category: x.category ?? '',
    importance: x.importance ?? '',
    layer: x.layer ?? 'core-knowledge',
    keywords: x.keywords ?? [],
    entities: x.entities ?? [],
    tags: x.tags ?? [],
    lifecycle: x.lifecycle ?? 'active',
    source: x.source ?? '',
    created_at: x.created_at ?? '',
    updated_at: x.updated_at ?? '',
    issue_ref: x.issue_ref ?? '',
    issue_status: x.issue_status ?? '',
    issue_priority: x.issue_priority ?? '',
    blocked_by: x.blocked_by ?? [],
    attachment_refs: x.attachment_refs ?? [],
    issue_approval: x.issue_approval ?? '',
    bead_links: x.bead_links ?? [],
  };
}

/** R5: equal canonical forms, `updated_at` aside. */
export function sameFileIgnoringUpdatedAt(a: RawSyncChunk, b: RawSyncChunk): boolean {
  const strip = (x: RawSyncChunk): string => {
    const c: Record<string, unknown> = canonicalSyncFile(x);
    delete c.updated_at;
    return stableStringify(c);
  };
  return strip(a) === strip(b);
}
```

Replace the `LifecycleConflict` interface with:

```ts
/**
 * A chunk the import held back for a person (spec R3), stored in .knowledge-graph/sync/.conflicts.json.
 * kind 'edit': this database and the file both changed the chunk since the last sync; `fields` names the
 * non-merge fields that differ. kind 'delete': the file is gone but the chunk changed here since the last
 * sync (`fields` empty, `remote_updated` ''). Resolve with `kg sync resolve <id> keep-local|accept-remote`.
 */
export interface SyncConflict {
  sync_id: string;
  kind: 'edit' | 'delete';
  summary: string;
  fields: string[];
  local_updated: string;
  remote_updated: string;
}
```

and in `ImportResult` change `blocked_chunks: LifecycleConflict[];` to `blocked_chunks: SyncConflict[];`.

- [ ] **Step 4: Implement in `src/sync/merge.ts`.** Change the import to `import { SyncChunkFile, SyncConflict } from './format.js';` and add `import { join } from 'path'; import { existsSync, readFileSync } from 'fs';`. Make `detectLifecycleConflict` return `SyncConflict | null` (transitional, B4 deletes it):

```ts
  return {
    sync_id: remote.sync_id,
    kind: 'edit',
    summary: remote.summary,
    fields: ['lifecycle'],
    local_updated: local.updated_at,
    remote_updated: remote.updated_at,
  };
```

Add:

```ts
/**
 * Three-way merge of a bead's blocked_by (spec R1, O15): a ref added on either side since the last sync is
 * kept, a ref removed on either side is dropped. No base (never synced) -> union, so nothing is removed.
 * Order: local first, then remote-only refs.
 */
export function mergeBlockedBy(base: string[] | undefined, local: string[] = [], remote: string[] = []): string[] {
  const L = new Set(local);
  const R = new Set(remote);
  const B = base ? new Set(base) : null;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const ref of [...local, ...remote]) {
    if (seen.has(ref)) continue;
    seen.add(ref);
    if (B && B.has(ref) && (!L.has(ref) || !R.has(ref))) continue;
    out.push(ref);
  }
  return out;
}

/** sync_ids listed in .conflicts.json; missing or unparseable file -> empty set. */
export function readConflictIds(syncDir: string): Set<string> {
  const path = join(syncDir, '.conflicts.json');
  if (!existsSync(path)) return new Set();
  try {
    const arr = JSON.parse(readFileSync(path, 'utf-8')) as Array<{ sync_id?: unknown }>;
    return new Set(arr.map((c) => c.sync_id).filter((s): s is string => typeof s === 'string'));
  } catch {
    return new Set();
  }
}
```

Rewrite `formatConflictReport` to take `conflicts: Array<{ sync_id: string; summary: string; kind?: string; fields?: string[]; local_updated?: string; remote_updated?: string }>` (loose on purpose: `src/cli.ts` passes its own JSON type until A5). Title line `SYNC CONFLICT — requires human resolution`; per entry: `chunk <8> "<summary, 30 chars>"`, `  kind:   <kind> (<fields joined by ', '>)` (the parenthesis omitted when `fields` is empty), `  local:  <local_updated[:10]>   remote: <remote_updated[:10], or '-' when empty>`, then the two `→ kg sync resolve <8> keep-local` / `accept-remote` lines. Keep today's box drawing.

- [ ] **Step 5: Update `src/sync/import.ts` (compile only) and `src/sync/index.ts`.** In `import.ts` replace `LifecycleConflict` with `SyncConflict` in the import list and in `persistConflicts(syncDir, conflicts: SyncConflict[])`; the entry mapping becomes `conflicts.map((c) => ({ ...c, detected_at: now }))`. In `index.ts` export `SyncConflict` instead of `LifecycleConflict`, and also `mergeBlockedBy`, `readConflictIds`, `KNOWN_SYNC_FIELDS`, `canonicalSyncFile`.

- [ ] **Step 6: Run; expected PASS.** `npx tsx scripts/sync-rules-test.ts A` -> `0 failed`. `npx tsc --noEmit -p .` -> no output. `npx tsx scripts/sync-dataloss-test.ts` and `npx tsx scripts/links-sync-test.ts` -> exit 0 (nothing behavioural changed yet).

- [ ] **Step 7: Marker.** `mkdir -p /tmp/kg-tr2 && touch /tmp/kg-tr2/B1.done`

---

### Task B2: the base map and the projection (`src/sync/sync-base.ts`)

Spec R0 ("changed here since last synced" is decided by content), TR-1; index decisions 1, 2, 3.

**Files:**
- Create: `src/sync/sync-base.ts`
- Modify: `src/sync/import.ts` (`importNewChunk` stores `chunkFromSyncFile(remote)`)
- Test: `scripts/sync-rules-test.ts` (Part B)

**Depends on:** B1; A1 (`( until [ -f /tmp/kg-tr2/A1.done ]; do sleep 30; done )`: `sync_extra` on `StoredChunk`, public `IStorage.dbPath`).

- [ ] **Step 1: Write the failing test.** Add to `scripts/sync-rules-test.ts`: `import * as base from '../src/sync/sync-base.js'; import { exportAll, exportChunk } from '../src/sync/export.js'; import { importAll } from '../src/sync/import.js';` and:

```ts
// ---------------------------------------------------------------- Part B (B2)
async function partB(): Promise<void> {
  console.error('\n📋 Part B: projection hashes, chunkFromSyncFile, decide, the base map (B2)');
  await withDb('kg-rules-b-', async (s, syncDir) => {
    await s.createChunk(input('c1'));
    const c1 = (await s.getChunk('c1'))!;
    const h = base.chunkHash(c1);
    assert(/^[0-9a-f]{16}$/.test(h), 'chunkHash: 16 hex', h);
    await s.updateChunk('c1', { confidence: 0.9, validation_count: 1, last_validated_at: '2026-12-10T00:00:00Z' });
    assert(base.chunkHash((await s.getChunk('c1'))!) === h, 'a knowledge_validate-like change (confidence, updated_at) leaves the hash');
    await s.updateChunk('c1', { version: 7, attachment_refs: [`${'a'.repeat(64)}|x`], bead_links: [], blocked_by: ['kg-q'] });
    assert(base.chunkHash((await s.getChunk('c1'))!) === h, 'version and the merge fields are outside the projection (decision 2)');
    await s.updateChunk('c1', { lifecycle: 'promoted' });
    assert(base.chunkHash((await s.getChunk('c1'))!) !== h, 'lifecycle is inside the projection (R1)');
    await s.updateChunk('c1', { lifecycle: 'active', sync_extra: '{"x_future":1}' });
    assert(base.chunkHash((await s.getChunk('c1'))!) !== h, 'an unknown field is inside the projection (R9)');

    // Round trip: a file imported as a new chunk hashes the same as the chunk it became (index risk 1).
    const files: any[] = [
      { sync_id: 'rt-min', content: 'hand written' },
      { sync_id: 'rt-old', version: 3, content: 'old', summary: 's', domain: 'd', category: 'rule', importance: 'high', layer: null, keywords: ['k'], entities: [], tags: [], lifecycle: 'validated', source: null, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-02T00:00:00Z' },
      { ...(exportChunk(bead('rt-bead', 'kg-rtbead', { blocked_by: ['kg-x'], bead_links: ['kg-zzzzzzz|related|Kiet|2026-12-09T08:00:00.000Z|n'], issue_approval: '{"by":"K"}' })) as any), sync_id: 'rt-bead' },
      { ...(exportChunk(bead('rt-step', 'kg-rtstep/pk/T-1', { tags: ['pr-step'] })) as any), sync_id: 'rt-step' },
      { sync_id: 'rt-extra', content: 'x', summary: 's', x_future: { b: [2, 1], a: 'z' } },
    ];
    for (const f of files) writeFileSync(join(syncDir, 'chunks', `${f.sync_id}.json`), JSON.stringify(f));
    await importAll(syncDir, s, embedder, linker, {} as any);
    for (const f of files) {
      const db = await s.findChunkBySyncId(f.sync_id);
      assert(!!db && base.fileHash(f) === base.chunkHash(db), `round trip keeps the hash: ${f.sync_id}`, db ? JSON.stringify(exportChunk(db)) : 'not imported');
    }
    const ex = (await s.findChunkBySyncId('rt-extra'))!;
    assert(JSON.parse(ex.sync_extra || '{}').x_future?.a === 'z', 'chunkFromSyncFile keeps the unknown field in sync_extra');

    assert(base.decide('a', 'a', 'z') === 'same' && base.decide('a', 'b', 'b') === 'local' && base.decide('a', 'b', 'a') === 'remote'
      && base.decide('a', 'b', 'c') === 'conflict' && base.decide('a', 'b', undefined) === 'conflict', 'decide: same / local / remote / conflict');
    const a = exportChunk(c1) as any;
    assert(JSON.stringify(base.diffFields(a, { ...a, summary: 'x', lifecycle: 'promoted', version: 9, updated_at: 'u', bead_links: ['q'] })) === '["lifecycle","summary"]', 'diffFields: projected fields only, content_hash left out, sorted');
  });

  await withDb('kg-rules-b2-', async (s) => {
    await s.createChunk(input('k1'));
    await s.createChunk(bead('k2', 'kg-kkk', { blocked_by: ['kg-a'] }));
    await s.createChunk(input('k3', { sync_id: '' }));
    await s.createChunk(input('k4', { layer: 'operational' }));
    const path = base.syncBasePath(s);
    assert(path === `${s.dbPath}.synced.json` && !existsSync(path), 'the map lives beside the database (decision 1)');
    const m = await base.loadSyncBase(s);
    assert(existsSync(path), 'loadSyncBase seeds and saves when the file is missing');
    assert(!!m.get('sync-k1') && m.get('sync-k2')?.blocked_by?.[0] === 'kg-a' && !m.get('sync-k1')!.blocked_by, 'seed: every synced chunk, blocked_by for beads only');
    assert(!m.get('') && !m.get('sync-k4'), 'seed skips chunks without sync_id and excluded layers');
    m.drop('sync-k1');
    m.save();
    const again = await base.loadSyncBase(s);
    assert(!again.get('sync-k1') && !!again.get('sync-k2'), 'save + load round trip (no reseed when the file exists)');
    writeFileSync(path, '{not json');
    assert(!!(await base.loadSyncBase(s)).get('sync-k1'), 'an unparseable map is reseeded');
  });
}
```

and in `main`: `if (!only || only === 'B') await partB();`.

- [ ] **Step 2: Run; expected FAIL** — `npx tsx scripts/sync-rules-test.ts B`: `Cannot find module '../src/sync/sync-base.js'`.

- [ ] **Step 3: Implement `src/sync/sync-base.ts`.**

```ts
import { createHash } from 'crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'fs';
import type { IStorage } from '../storage/interface.js';
import { log, type StoredChunk } from '../types.js';
import { canonicalSyncFile, extrasJson, stableStringify, type RawSyncChunk } from './format.js';
import { exportChunk } from './export.js';

/**
 * The base map (spec R0, TR-1): for each sync_id, what this DATABASE last agreed with its sync file on,
 * as a hash of the chunk's projection, plus a bead's blocked_by (R1's merge base). Written after every
 * import of the chunk and every export write or R5 no-op. It lives beside the database
 * (`<dbPath>.synced.json`, under the ignored data/ folder): it describes one database, never travels,
 * and goes with `kg reset-db` (index decision 1).
 */

const EXCLUDED_LAYERS = ['operational', 'entity-index'];

/** Fields that merge by their own rule (R1); a difference only in them is never a conflict. */
export const MERGE_FIELDS = ['attachment_refs', 'blocked_by', 'bead_links'] as const;

/** Outside the projection: the time stamp, the version every edit raises (decision 2), the merge fields. */
const NOT_PROJECTED = new Set<string>(['updated_at', 'version', ...MERGE_FIELDS]);

function projection(file: RawSyncChunk): Record<string, unknown> {
  const c: Record<string, unknown> = canonicalSyncFile(file);
  for (const k of NOT_PROJECTED) delete c[k];
  return c;
}

/** sha256 of a sync file's projection, first 16 hex. */
export function fileHash(file: RawSyncChunk): string {
  return createHash('sha256').update(stableStringify(projection(file))).digest('hex').slice(0, 16);
}

/** The hash of a database chunk: the projection of the file exportChunk would write for it. */
export function chunkHash(chunk: StoredChunk): string {
  return fileHash(exportChunk(chunk) as RawSyncChunk);
}

/** Non-merge projected field names whose values differ (content_hash left out: it follows content). */
export function diffFields(a: RawSyncChunk, b: RawSyncChunk): string[] {
  const pa = projection(a);
  const pb = projection(b);
  const keys = new Set([...Object.keys(pa), ...Object.keys(pb)]);
  keys.delete('content_hash');
  return [...keys].filter((k) => stableStringify(pa[k] ?? null) !== stableStringify(pb[k] ?? null)).sort();
}

export type Decision = 'same' | 'local' | 'remote' | 'conflict';

/**
 * Index decision 3, three-way: the file and the database agree -> 'same'; the file is what this
 * database last synced -> 'local' (a local change; its pending export writes it); the database is what
 * it last synced -> 'remote' (take the file); both moved, or never synced -> 'conflict'.
 */
export function decide(dbHash: string, fileHashValue: string, baseHash: string | undefined): Decision {
  if (fileHashValue === dbHash) return 'same';
  if (baseHash !== undefined && fileHashValue === baseHash) return 'local';
  if (baseHash !== undefined && dbHash === baseHash) return 'remote';
  return 'conflict';
}

const INITIAL_CONFIDENCE: Record<string, number> = { hypothesis: 0.3, active: 0.5, validated: 0.8, promoted: 0.9, canonical: 0.95, refuted: 0.05 };

/**
 * The chunk the import stores for a sync file, built from its canonical form so that
 * chunkHash(stored) === fileHash(file). `id` and `embedding` are the caller's to fill.
 */
export function chunkFromSyncFile(file: RawSyncChunk): StoredChunk {
  const c = canonicalSyncFile(file);
  return {
    id: '',
    sync_id: c.sync_id,
    content: c.content,
    summary: c.summary,
    embedding: [],
    source: c.source,
    category: c.category,
    domain: c.domain,
    importance: c.importance,
    layer: c.layer,
    keywords: c.keywords,
    entities: c.entities,
    tags: c.tags,
    created_at: c.created_at,
    updated_at: c.updated_at,
    version: c.version,
    confidence: INITIAL_CONFIDENCE[c.lifecycle] ?? 0.5,
    validation_count: 0,
    refutation_count: 0,
    last_validated_at: '',
    lifecycle: c.lifecycle,
    access_count: 0,
    issue_ref: c.issue_ref ?? '',
    issue_status: c.issue_status ?? '',
    issue_priority: c.issue_priority ?? '',
    blocked_by: c.blocked_by ?? [],
    attachment_refs: c.attachment_refs ?? [],
    issue_approval: c.issue_approval ?? '',
    bead_links: c.bead_links ?? [],
    sync_extra: extrasJson(file),
  };
}

export interface BaseEntry { h: string; blocked_by?: string[] }

export class SyncBase {
  private dirty = false;
  constructor(readonly path: string, private readonly entries: Record<string, BaseEntry>) {}
  get(syncId: string): BaseEntry | undefined { return this.entries[syncId]; }
  /** Record `chunk` as agreed with its file (after an import of it, or an export write / R5 no-op). */
  setFrom(chunk: StoredChunk): void {
    if (!chunk.sync_id) return;
    const e: BaseEntry = { h: chunkHash(chunk) };
    if (chunk.issue_ref) e.blocked_by = [...(chunk.blocked_by ?? [])];
    this.entries[chunk.sync_id] = e;
    this.dirty = true;
  }
  drop(syncId: string): void {
    if (this.entries[syncId]) { delete this.entries[syncId]; this.dirty = true; }
  }
  /** Write when changed: temp file + rename. Never throws (a lost write only costs a later conflict question). */
  save(): void {
    if (!this.dirty) return;
    try {
      const tmp = `${this.path}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.entries) + '\n', 'utf-8');
      renameSync(tmp, this.path);
      this.dirty = false;
    } catch (e) {
      log('SyncBase.save failed:', e);
    }
  }
}

export function syncBasePath(storage: IStorage): string {
  return `${storage.dbPath}.synced.json`;
}

/**
 * Load the map; when it is missing or unparseable, seed it from the database (every chunk with a sync_id
 * outside the excluded layers) and save: on the first start after the upgrade the file wins once, as
 * today, instead of every chunk counting as changed here (spec R0).
 */
export async function loadSyncBase(storage: IStorage): Promise<SyncBase> {
  const path = syncBasePath(storage);
  if (existsSync(path)) {
    try {
      const parsed = JSON.parse(readFileSync(path, 'utf-8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return new SyncBase(path, parsed as Record<string, BaseEntry>);
    } catch { /* reseed below */ }
    log(`loadSyncBase: ${path} does not parse, reseeding from the database`);
  }
  const base = new SyncBase(path, {});
  for (const c of await storage.listChunks({}, 10000)) {
    if (!c.sync_id || EXCLUDED_LAYERS.includes(c.layer ?? '')) continue;
    base.setFrom(c);
  }
  base.save();
  return base;
}
```

`export.ts` (B3) imports `SyncBase` as a type only, so the two modules have no value cycle.

- [ ] **Step 4: Make `importNewChunk` (in `src/sync/import.ts`) store `chunkFromSyncFile(remote)`.** The round trip of Step 1 needs the import to store canonical values; this is the one `import.ts` change of B2 (B4 rewrites the rest). Replace the `storage.createChunk({...})` literal in `importNewChunk` with:

```ts
  const stored = chunkFromSyncFile(remote as RawSyncChunk);
  await storage.createChunk({ ...stored, id: localId, embedding, bead_links: mergeBeadLinks([], stored.bead_links) });
```

Keep `step`, `embedding`, `localId`, the relink push and the log line. `deriveInitialConfidence` loses its caller here: delete it if nothing else calls it.

- [ ] **Step 5: Run; expected PASS.** `npx tsx scripts/sync-rules-test.ts B` -> `0 failed`. If a round-trip assertion fails, its detail shows the stored export: fix `canonicalSyncFile` (B1's code, same lane) so it maps that field to what storage stores; never special-case the test. tsc exit 0; `sync-gate-test.ts`, `sync-dataloss-test.ts`, `links-sync-test.ts` exit 0.

- [ ] **Step 6: Marker.** `touch /tmp/kg-tr2/B2.done`

---

### Task B3: the write helper (R4, R5, R9), stable edge files (R6), `exportAll`, `exportChunk` with unknown fields

Spec R4, R5, R6, R9 ("written back by exportChunk").

**Files:**
- Modify: `src/sync/export.ts` (`exportChunk`, `exportChunkToFile`, new `WriteOutcome`, new `syncEdgeFiles`, `exportAll`)
- Test: `scripts/sync-rules-test.ts` (Part C)

**Depends on:** B2; A2 (`( until [ -f /tmp/kg-tr2/A2.done ]; do sleep 30; done )`: `refreshStatus`, `readStatus` in `src/sync/status.ts`).

- [ ] **Step 1: Write the failing test.** Extend the export import to `import { exportAll, exportChunk, exportChunkToFile, syncEdgeFiles } from '../src/sync/export.js';`, add `import { readStatus } from '../src/sync/status.js';` and:

```ts
// ---------------------------------------------------------------- Part C (B3)
async function partC(): Promise<void> {
  console.error('\n📋 Part C: write helper R4/R5/R9, stable edge files R6, exportAll (B3)');
  await withDb('kg-rules-c-', async (s, syncDir) => {
    await s.createChunk(input('w1', { sync_extra: fmt.stableStringify({ x_future: { b: 1, a: [2, 1] } }) }));
    const file = join(syncDir, 'chunks', 'sync-w1.json');
    const b0 = await base.loadSyncBase(s);
    assert(await exportChunkToFile((await s.getChunk('w1'))!, syncDir, { base: b0 }) === 'written', 'first export: written');
    const disk = JSON.parse(readFileSync(file, 'utf-8'));
    assert(fmt.stableStringify(disk.x_future) === fmt.stableStringify({ a: [2, 1], b: 1 }) && !('sync_extra' in disk), 'exportChunk writes the unknown field back, never a sync_extra key (R9)');
    assert(b0.get('sync-w1')?.h === base.chunkHash((await s.getChunk('w1'))!), 'a write records the base');
    const bytes = readFileSync(file, 'utf-8');
    const mtime = statSync(file).mtimeMs;

    await s.updateChunk('w1', { confidence: 0.9, validation_count: 1 });
    assert(await exportChunkToFile((await s.getChunk('w1'))!, syncDir, { base: b0 }) === 'unchanged', 'R5: a confidence-only change writes nothing');
    assert(readFileSync(file, 'utf-8') === bytes && statSync(file).mtimeMs === mtime, 'R5: file bytes and mtime untouched');

    writeFileSync(file, '<<<<<<< HEAD\n{}\n=======\n{}\n>>>>>>> theirs\n');
    const marker = readFileSync(file, 'utf-8');
    await s.updateChunk('w1', { summary: 'changed' });
    assert(await exportChunkToFile((await s.getChunk('w1'))!, syncDir) === 'refused_marker', 'R4: a file that does not parse is never written over');
    assert(readFileSync(file, 'utf-8') === marker, 'R4: the marker file is byte-identical');

    rmSync(file);
    assert(await exportChunkToFile((await s.getChunk('w1'))!, syncDir, { guard: () => 'this project needs kg format 2, this kg has 1: update kg' }) === 'refused_format', 'R9: the guard refuses');
    assert(!existsSync(file), 'R9: nothing written under a refusal');
  });

  await withDb('kg-rules-c2-', async (s, syncDir) => {
    for (const id of ['e1', 'e2', 'e3', 'e4']) await s.createChunk(input(id));
    await s.createRelation('e1', 'e2', 'DEPENDS_ON');
    await s.createRelation('e2', 'e3', 'DEPENDS_ON');
    const r0 = await exportAll(s, syncDir);
    assert(r0.chunks === 4 && r0.edges === 2, 'exportAll: counts', JSON.stringify(r0));
    const edgesDir = join(syncDir, 'edges');
    const snap = new Map(readdirSync(edgesDir).map((f) => [f, { b: readFileSync(join(edgesDir, f), 'utf-8'), m: statSync(join(edgesDir, f)).mtimeMs }]));
    await new Promise((r) => setTimeout(r, 20));
    await s.createRelation('e3', 'e4', 'DEPENDS_ON');
    const r1 = await syncEdgeFiles(s, syncDir);
    assert(r1.touched.length === 1, 'R6: a new edge writes one file', JSON.stringify(r1));
    assert([...snap].every(([f, v]) => readFileSync(join(edgesDir, f), 'utf-8') === v.b && statSync(join(edgesDir, f)).mtimeMs === v.m), 'R6: every existing edge file untouched (no created_at churn)');

    // A pulled edge file this database does not hold yet (both endpoint files present): kept.
    writeFileSync(join(edgesDir, 'pulled.json'), JSON.stringify({ from_sync_id: 'sync-e4', to_sync_id: 'sync-e1', relation: 'depends_on', created_at: '2026-12-09T00:00:00.000Z' }));
    // An edge whose endpoint chunk file is gone: removed.
    writeFileSync(join(edgesDir, 'dangling.json'), JSON.stringify({ from_sync_id: 'sync-e1', to_sync_id: 'sync-gone', relation: 'depends_on', created_at: '2026-12-09T00:00:00.000Z' }));
    // A wanted edge file holding markers: rewritten.
    const firstWanted = [...snap.keys()][0];
    writeFileSync(join(edgesDir, firstWanted), '<<<<<<< ours');
    const r2 = await syncEdgeFiles(s, syncDir);
    assert(existsSync(join(edgesDir, 'pulled.json')), 'R6: an edge file not in this graph but with both endpoint files is kept');
    assert(!existsSync(join(edgesDir, 'dangling.json')), 'R6: an edge file whose endpoint chunk file is absent is removed');
    assert(JSON.parse(readFileSync(join(edgesDir, firstWanted), 'utf-8')).from_sync_id.startsWith('sync-e'), 'R6: an unparseable wanted edge file is rewritten');
    assert(r2.touched.includes('edges/dangling.json') && r2.touched.includes(`edges/${firstWanted}`), 'syncEdgeFiles reports what it touched', JSON.stringify(r2));

    const before = new Map(readdirSync(join(syncDir, 'chunks')).map((f) => [f, statSync(join(syncDir, 'chunks', f)).mtimeMs]));
    await new Promise((r) => setTimeout(r, 20));
    await exportAll(s, syncDir);
    assert([...before].every(([f, m]) => statSync(join(syncDir, 'chunks', f)).mtimeMs === m), 'exportAll: R5, an unchanged chunk file is not rewritten');

    writeFileSync(join(syncDir, 'chunks', 'sync-e1.json'), '<<<<<<< ours');
    await s.updateChunk('e1', { summary: 'new' });
    const r3 = await exportAll(s, syncDir);
    assert(r3.git_conflict.includes('chunks/sync-e1.json') && readFileSync(join(syncDir, 'chunks', 'sync-e1.json'), 'utf-8') === '<<<<<<< ours', 'exportAll: R4 refusal reported, marker kept', JSON.stringify(r3));
    assert(readStatus(syncDir).git_conflict.includes('chunks/sync-e1.json'), 'exportAll records git_conflict in the status file');
    const r4 = await exportAll(s, syncDir, { guard: () => 'needs format 9' });
    assert(r4.refused === 'needs format 9' && r4.chunks === 0, 'exportAll: R9 refusal, nothing written');
  });
}
```

and `if (!only || only === 'C') await partC();`.

- [ ] **Step 2: Run; expected FAIL** — `npx tsx scripts/sync-rules-test.ts C`: `syncEdgeFiles is not a function`; the first export returns `undefined`, not `'written'`.

- [ ] **Step 3: Implement in `src/sync/export.ts`.** Imports: add `readFileSync, readdirSync` from `fs`; `parseExtras`, `sameFileIgnoringUpdatedAt`, `type RawSyncChunk` from `./format.js`; `import type { SyncBase } from './sync-base.js';` and `import { refreshStatus } from './status.js';`.

`exportChunk` starts with the unknown fields so the known ones always win:

```ts
export function exportChunk(chunk: StoredChunk): SyncChunkFile {
  return {
    // R9: fields a newer kg wrote, kept in sync_extra on import, written back as they came.
    ...parseExtras(chunk.sync_extra),
    sync_id: chunk.sync_id,
    // ... every field exactly as today ...
  };
}
```

Replace `exportChunkToFile` with:

```ts
/** What one chunk write did. */
export type WriteOutcome = 'written' | 'unchanged' | 'refused_marker' | 'refused_format';

/**
 * The one chunk-file writer (spec R4, R5, R9): used by the auto-exporter, exportAll, the import's merge
 * re-export and `kg sync resolve`.
 *  - guard returns a refusal (an older kg in a newer project) -> 'refused_format', nothing written;
 *  - the target exists and does not parse (git conflict markers) -> 'refused_marker', never written over;
 *  - the target's canonical form equals what would be written, updated_at aside -> 'unchanged' (R5);
 *  - else 'written'.
 * With `base`, 'written' and 'unchanged' record the chunk as agreed with its file.
 */
export async function exportChunkToFile(
  chunk: StoredChunk,
  syncDir: string,
  opts: { base?: SyncBase; guard?: () => string | null } = {},
): Promise<WriteOutcome> {
  if (opts.guard?.()) return 'refused_format';
  const chunksDir = join(syncDir, 'chunks');
  mkdirSync(chunksDir, { recursive: true });
  const next = exportChunk(chunk) as RawSyncChunk;
  const filePath = join(chunksDir, `${next.sync_id}.json`);
  if (existsSync(filePath)) {
    let disk: RawSyncChunk;
    try {
      disk = JSON.parse(readFileSync(filePath, 'utf-8')) as RawSyncChunk;
    } catch {
      return 'refused_marker';
    }
    if (sameFileIgnoringUpdatedAt(disk, next)) {
      opts.base?.setFrom(chunk);
      return 'unchanged';
    }
  }
  writeFileSync(filePath, stableStringify(next) + '\n', 'utf-8');
  opts.base?.setFrom(chunk);
  return 'written';
}
```

Add `syncEdgeFiles`:

```ts
function parses(path: string): boolean {
  try { JSON.parse(readFileSync(path, 'utf-8')); return true; } catch { return false; }
}

/**
 * R6: edge files are stable. Write a wanted (manual) edge's file only when it is missing or does not
 * parse (`created_at` = when first written); remove an edge file only when the chunk file of one of its
 * endpoints is absent. An edge file this graph does not hold but whose endpoints both have files (pulled,
 * not imported yet; endpoint deferred or in conflict) is kept: edges die only with chunks. An
 * unparseable edge file that is not wanted is left for a person. Returns the relative paths touched.
 */
export async function syncEdgeFiles(storage: IStorage, syncDir: string): Promise<{ touched: string[]; wanted: number }> {
  const edgesDir = join(syncDir, 'edges');
  mkdirSync(edgesDir, { recursive: true });
  const wanted = new Map<string, SyncEdgeFile>();
  for (const edge of await storage.getAllEdges()) {
    const e = await exportEdge(edge, storage);
    if (e) wanted.set(computeEdgeHash(e.from_sync_id, e.relation, e.to_sync_id), e);
  }
  const touched: string[] = [];
  for (const [hash, e] of wanted) {
    const p = join(edgesDir, `${hash}.json`);
    if (existsSync(p) && parses(p)) continue;
    writeFileSync(p, stableStringify(e) + '\n', 'utf-8');
    touched.push(`edges/${hash}.json`);
  }
  for (const f of readdirSync(edgesDir).filter((n) => n.endsWith('.json'))) {
    if (wanted.has(f.slice(0, -5))) continue;
    let e: SyncEdgeFile;
    try { e = JSON.parse(readFileSync(join(edgesDir, f), 'utf-8')) as SyncEdgeFile; } catch { continue; }
    const fromGone = !existsSync(join(syncDir, 'chunks', `${e.from_sync_id}.json`));
    const toGone = !existsSync(join(syncDir, 'chunks', `${e.to_sync_id}.json`));
    if (fromGone || toGone) {
      try { unlinkSync(join(edgesDir, f)); touched.push(`edges/${f}`); } catch { /* ignore */ }
    }
  }
  return { touched, wanted: wanted.size };
}
```

Rewrite `exportAll(storage, syncDir, opts: { guard?: () => string | null } = {})`, returning `{ chunks: number; edges: number; refused?: string; git_conflict: string[] }`:
1. `const refusal = opts.guard?.(); if (refusal) { refreshStatus(syncDir, { exportRefused: refusal }); return { chunks: 0, edges: 0, refused: refusal, git_conflict: [] }; }`
2. `const { loadSyncBase } = await import('./sync-base.js'); const base = await loadSyncBase(storage);` (a dynamic import keeps the module graph acyclic at load time).
3. For each syncable chunk (today's filters): `const out = await exportChunkToFile(chunk, syncDir, { base })`; `'written'` -> push its relative path to `written`; `'refused_marker'` -> push it to `gitConflict`; every chunk not refused counts in `chunks`.
4. `const edges = await syncEdgeFiles(storage, syncDir); written.push(...edges.touched);` and the returned `edges` count is `edges.wanted`.
5. The manifest exactly as today; then `recordSelfWrites(syncDir, written)`, `base.save()`, `refreshStatus(syncDir, { gitConflictAdd: gitConflict, exportRefused: null })`.

- [ ] **Step 4: Run; expected PASS.** `npx tsx scripts/sync-rules-test.ts C` -> `0 failed`; parts A and B still pass; tsc exit 0 (the daemon's `exportAll(storage, syncDir)` and `await exportChunkToFile(localChunk, syncDir)` keep their call shapes). `sync-dataloss-test.ts`, `sync-gate-test.ts`, `links-sync-test.ts`, `issue-approval-test.ts`, `step-beads-test.ts` exit 0.

- [ ] **Step 5: Marker.** `touch /tmp/kg-tr2/B3.done`

---

### Task B4: the import under R0-R3 and R7, delete conflicts, `importPulled`, `resolveConflict`

Spec R0, R1, R3, R7; 5.1 rows 2-7; index decisions 3, 4, 5, 11, 12.

**Files:**
- Modify: `src/sync/import.ts`
- Modify: `src/sync/merge.ts` (delete `detectLifecycleConflict`), `src/sync/index.ts` (exports)
- Test: `scripts/sync-rules-test.ts` (Part D)

**Depends on:** B3.

- [ ] **Step 1: Write the failing test.** Add `import * as importer from '../src/sync/import.js';` and:

```ts
// ---------------------------------------------------------------- Part D (B4)
async function partD(): Promise<void> {
  console.error('\n📋 Part D: import R0-R3, merge fields, delete conflicts, R7, resolveConflict (B4)');
  const fileOf = (syncDir: string, sid: string) => JSON.parse(readFileSync(join(syncDir, 'chunks', `${sid}.json`), 'utf-8'));
  const put = (syncDir: string, f: any) => writeFileSync(join(syncDir, 'chunks', `${f.sync_id}.json`), fmt.stableStringify(f) + '\n');
  const conflicts = (syncDir: string) => existsSync(join(syncDir, '.conflicts.json')) ? JSON.parse(readFileSync(join(syncDir, '.conflicts.json'), 'utf-8')) : [];

  await withDb('kg-rules-d-', async (s, syncDir) => {
    for (const id of ['r1', 'r2', 'r3', 'r4']) await s.createChunk(input(id));
    await s.createChunk(bead('z', 'kg-zzz', { blocked_by: ['kg-q'], attachment_refs: [`${'0'.repeat(64)}|old`] }));
    await exportAll(s, syncDir);
    await importer.importAll(syncDir, s, embedder, linker, {} as any);

    // R1: a teammate's lifecycle change imports, no conflict.
    put(syncDir, { ...fileOf(syncDir, 'sync-r1'), lifecycle: 'promoted', version: 2 });
    let r = await importer.importAll(syncDir, s, embedder, linker, {} as any);
    assert((await s.getChunk('r1'))?.lifecycle === 'promoted' && r.blocked_chunks.length === 0 && conflicts(syncDir).length === 0, 'R1: lifecycle imports like any field', JSON.stringify(r));

    // Decision 3: a local edit not exported yet + an import (another file was pulled) keeps the edit, no conflict.
    await s.updateChunk('r2', { summary: 'local edit', version: 2 });
    put(syncDir, { ...fileOf(syncDir, 'sync-r3'), summary: 'pulled', version: 2 });
    r = await importer.importAll(syncDir, s, embedder, linker, {} as any);
    assert((await s.getChunk('r2'))?.summary === 'local edit' && (await s.getChunk('r3'))?.summary === 'pulled' && r.blocked_chunks.length === 0, 'a file unchanged since the base never reverts a local edit (decision 3)', JSON.stringify(r));

    // R3: both changed the same chunk -> conflict, nothing imported, nothing written.
    put(syncDir, { ...fileOf(syncDir, 'sync-r2'), summary: 'their edit', tags: ['t'], version: 3 });
    const theirs = readFileSync(join(syncDir, 'chunks', 'sync-r2.json'), 'utf-8');
    r = await importer.importAll(syncDir, s, embedder, linker, {} as any);
    const c = conflicts(syncDir).find((x: any) => x.sync_id === 'sync-r2');
    assert(!!c && c.kind === 'edit' && JSON.stringify(c.fields) === '["summary","tags"]' && !!c.local_updated && !!c.detected_at, 'R3: kind edit with the differing fields', JSON.stringify(c));
    assert((await s.getChunk('r2'))?.summary === 'local edit' && readFileSync(join(syncDir, 'chunks', 'sync-r2.json'), 'utf-8') === theirs, 'R3: neither side overwritten');

    // resolveConflict by an 8-character prefix: accept-remote imports the whole file.
    const res = await importer.resolveConflict(syncDir, s, embedder, linker, 'sync-r2'.slice(0, 8), 'accept-remote');
    const r2db = (await s.getChunk('r2'))!;
    assert(res.kind === 'edit' && r2db.summary === 'their edit' && r2db.tags[0] === 't', 'accept-remote: the whole file, not just the lifecycle', JSON.stringify(res));
    assert(conflicts(syncDir).length === 0, 'the entry is removed');
    r = await importer.importAll(syncDir, s, embedder, linker, {} as any);
    assert(r.blocked_chunks.length === 0 && r.updated_chunks === 0, 'after resolving, the next import is quiet', JSON.stringify(r));

    // keep-local writes the database version (merge fields merged).
    await s.updateChunk('r4', { summary: 'mine', version: 2 });
    put(syncDir, { ...fileOf(syncDir, 'sync-r4'), summary: 'yours', version: 2, attachment_refs: [`${'9'.repeat(64)}|theirs`] });
    await importer.importAll(syncDir, s, embedder, linker, {} as any);
    await importer.resolveConflict(syncDir, s, embedder, linker, 'sync-r4', 'keep-local');
    const kept = fileOf(syncDir, 'sync-r4');
    assert(kept.summary === 'mine' && kept.attachment_refs.some((x: string) => x.startsWith('9999')), "keep-local: the database version, the teammate's attachment kept (R1 merge fields)", JSON.stringify(kept));
    let err = '';
    try { await importer.resolveConflict(syncDir, s, embedder, linker, 'nope', 'keep-local'); } catch (e) { err = (e as Error).message; }
    assert(err.includes('No sync conflict'), 'an unknown id is refused', err);

    // R1 merge fields: only merge fields differ on both sides -> no conflict, merged, re-exported.
    await s.updateChunk('z', { attachment_refs: [`${'0'.repeat(64)}|old`, `${'2'.repeat(64)}|I2`], blocked_by: ['kg-q', 'kg-p'], version: 2 });
    put(syncDir, { ...fileOf(syncDir, 'sync-z'), attachment_refs: [`${'0'.repeat(64)}|old`, `${'1'.repeat(64)}|I1`], blocked_by: [], version: 2 });
    r = await importer.importAll(syncDir, s, embedder, linker, {} as any);
    const z = (await s.getChunk('z'))!;
    assert(r.blocked_chunks.length === 0 && z.attachment_refs.length === 3 && JSON.stringify(z.blocked_by) === '["kg-p"]', 'merge fields: attachments union, blocked_by three-way (Q removed there, P added here)', JSON.stringify({ r, z: [z.attachment_refs, z.blocked_by] }));
    assert(fileOf(syncDir, 'sync-z').attachment_refs.length === 3 && JSON.stringify(fileOf(syncDir, 'sync-z').blocked_by) === '["kg-p"]' && r.reexported_chunks >= 1, 'the merged value is re-exported (R1)');
  });

  await withDb('kg-rules-d2-', async (s, syncDir) => {
    for (const id of ['d1', 'd2', 'd3', 'd4']) await s.createChunk(input(id));
    await exportAll(s, syncDir);
    await importer.importAll(syncDir, s, embedder, linker, {} as any);
    // d1: unchanged, file gone -> deleted (a teammate's delete; also decision 5's `git stash -u` limit).
    rmSync(join(syncDir, 'chunks', 'sync-d1.json'));
    // d2: changed here, file gone -> kept, kind delete.
    await s.updateChunk('d2', { summary: 'changed here' });
    rmSync(join(syncDir, 'chunks', 'sync-d2.json'));
    // d3: pending export (protected) but it has a base and changed: judged, not shielded (decision 4).
    await s.updateChunk('d3', { summary: 'pending edit' });
    rmSync(join(syncDir, 'chunks', 'sync-d3.json'));
    // n1: brand-new local chunk, no file yet, pending: shielded.
    await s.createChunk(input('n1'));
    const r = await importer.importAll(syncDir, s, embedder, linker, {} as any, { protectSyncIds: ['sync-d3', 'sync-n1'] });
    const kinds = Object.fromEntries(conflicts(syncDir).map((x: any) => [x.sync_id, x.kind]));
    assert(!(await s.getChunk('d1')) && r.deleted_chunks === 1, 'an unchanged chunk whose file is gone is deleted', JSON.stringify(r));
    assert(!!(await s.getChunk('d2')) && kinds['sync-d2'] === 'delete', 'R3/TR-4: a changed chunk whose file is gone is kept, kind delete');
    assert(!!(await s.getChunk('d3')) && kinds['sync-d3'] === 'delete', "decision 4: protection does not hide a teammate's delete of a changed chunk");
    assert(!!(await s.getChunk('n1')) && !kinds['sync-n1'], 'a new local chunk without a file is shielded');

    // While a file does not parse the delete pass is skipped; earlier delete entries are carried over.
    writeFileSync(join(syncDir, 'chunks', 'sync-d4.json'), '<<<<<<< ours');
    await importer.importAll(syncDir, s, embedder, linker, {} as any);
    assert(conflicts(syncDir).some((x: any) => x.sync_id === 'sync-d2' && x.kind === 'delete'), 'delete entries survive an import that skipped the delete pass (decision 12)');

    await importer.resolveConflict(syncDir, s, embedder, linker, 'sync-d2', 'keep-local');
    assert(existsSync(join(syncDir, 'chunks', 'sync-d2.json')), 'keep-local on a delete writes the file back');
    await importer.resolveConflict(syncDir, s, embedder, linker, 'sync-d3', 'accept-remote');
    assert(!(await s.getChunk('d3')), 'accept-remote on a delete deletes the chunk');
  });

  // R7: no manifest means "never imported": importIfNewer imports everything.
  await withDb('kg-rules-d3-', async (s, syncDir, root) => {
    const other = await createStorage('kuzu', join(root, 'other', 'knowledge'));
    try {
      for (const id of ['m1', 'm2']) await other.createChunk(input(id));
      await exportAll(other, syncDir);
    } finally { await other.close(); }
    rmSync(join(syncDir, 'manifest.json'), { force: true });
    assert(importer.readManifestOrEmpty(syncDir).last_import_at === '', 'readManifestOrEmpty: missing -> last_import_at ""');
    const r = await importer.importIfNewer(syncDir, s, embedder, linker, {} as any);
    assert(!!r && r.new_chunks === 2 && existsSync(join(syncDir, 'manifest.json')), 'R7: a fresh clone without a manifest imports everything and writes one', JSON.stringify(r));
    const exp = { flush: async () => {}, pendingChunkIds: () => [] as string[] };
    assert((await importer.importPulled(exp, syncDir, s, embedder, linker, {} as any)) === null, 'importPulled: nothing new -> null, no import');
  });
}
```

and `if (!only || only === 'D') await partD();`.

- [ ] **Step 2: Run; expected FAIL** — `npx tsx scripts/sync-rules-test.ts D`: the lifecycle assertion fails (today: blocked) and `resolveConflict is not a function`.

- [ ] **Step 3: Implement in `src/sync/import.ts`.** Imports to add: `chunkHash, fileHash, decide, diffFields, loadSyncBase, chunkFromSyncFile, type BaseEntry` from `./sync-base.js`; `mergeBlockedBy` from `./merge.js` (drop `detectLifecycleConflict`); `canonicalSyncFile, extrasJson, sameFileIgnoringUpdatedAt, type RawSyncChunk, type SyncConflict` from `./format.js`; `exportChunk, exportChunkToFile` from `./export.js`; `recordSelfWrites, chunkRelPath` from `./self-writes.js`; `refreshStatus` from `./status.js`; `type StoredChunk` from `../types.js`.

3a. Options and the manifest:

```ts
export interface ImportOptions {
  /** sync_ids of pending local exports; shields only those without a base entry (index decision 4). */
  protectSyncIds?: Iterable<string>;
  /** R9: refusal of the merge re-export when this kg is older than the project. */
  writeGuard?: () => string | null;
}

/** R7: a missing manifest reads as "never imported" (last_import_at ''), which the gate treats as "every file is new". */
export function readManifestOrEmpty(syncDir: string): Partial<SyncManifest> & { last_import_at: string } {
  const m = readJsonFile<SyncManifest>(join(syncDir, 'manifest.json'));
  return { ...(m ?? {}), last_import_at: m?.last_import_at || '' };
}
```

`importIfNewer` uses it (no early `return null` when the manifest is missing):

```ts
  const m = readManifestOrEmpty(syncDir);
  if (!checkForNewerSyncFiles(syncDir, m.last_import_at, m.self_writes)) return null;
  return importAll(syncDir, storage, embedder, linker, config, opts);
```

3b. `importAllFlushed` passes what is still pending after the flush (a chunk whose write was refused) as protected; `importPulled` is the one gate-plus-import every daemon path uses (startup, the 30 s auto-import, R2):

```ts
export interface FlushingExporter { flush(): Promise<void>; pendingChunkIds?(): string[] }

export async function importAllFlushed(exporter: FlushingExporter, syncDir: string, storage: IStorage, embedder: Embedder, linker: Linker, config: KnowledgeConfig, opts: ImportOptions = {}): Promise<ImportResult> {
  await exporter.flush();
  const protect = new Set<string>(opts.protectSyncIds ?? []);
  for (const id of exporter.pendingChunkIds?.() ?? []) {
    const c = await storage.getChunk(id);
    if (c?.sync_id) protect.add(c.sync_id);
  }
  return importAll(syncDir, storage, embedder, linker, config, { ...opts, protectSyncIds: protect });
}

/**
 * The daemon's one entry to an import (startup, the 30 s auto-import, R2 before every write): when a
 * sync file is new or changed and is not our own export (manifest missing = every file, R7), flush
 * pending exports and import. Returns null when there was nothing to import.
 */
export async function importPulled(exporter: FlushingExporter, syncDir: string, storage: IStorage, embedder: Embedder, linker: Linker, config: KnowledgeConfig, opts: ImportOptions = {}): Promise<ImportResult | null> {
  const m = readManifestOrEmpty(syncDir);
  if (!checkForNewerSyncFiles(syncDir, m.last_import_at, m.self_writes)) return null;
  return importAllFlushed(exporter, syncDir, storage, embedder, linker, config, opts);
}
```

3c. Merge fields, one helper used by every path:

```ts
interface Merged { attachment_refs: string[]; bead_links: string[]; blocked_by: string[] }

/** R1: each merge field by its own rule, whichever side is kept. */
function mergeFields(local: StoredChunk, remote: RawSyncChunk, entry: BaseEntry | undefined): Merged {
  return {
    attachment_refs: unionAttachmentRefs(local.attachment_refs, remote.attachment_refs ?? []),
    bead_links: mergeBeadLinks(local.bead_links, remote.bead_links ?? []),
    blocked_by: mergeBlockedBy(entry?.blocked_by, local.blocked_by ?? [], remote.blocked_by ?? []),
  };
}

const sortedJson = (a: string[] = []): string => JSON.stringify([...a].sort());
function sameMerged(local: StoredChunk, m: Merged): boolean {
  return sortedJson(local.attachment_refs) === sortedJson(m.attachment_refs)
    && sameBeadLinks(local.bead_links, m.bead_links)
    && sortedJson(local.blocked_by) === sortedJson(m.blocked_by);
}
```

3d. `importUpdatedChunk` and `importMetadataUpdate` take `merged: Merged` instead of the two local lists, and write from `const c = canonicalSyncFile(remote)`: every field they write today, plus `lifecycle: c.lifecycle`, `sync_extra: extrasJson(remote)`, `version: c.version`, and the three merge fields from `merged`. Name the relink list type once (`type RelinkList = Array<{ id: string; embedding: number[]; domain: string; layer: string | null; bead: boolean }>`). One wrapper picks the path:

```ts
async function applyRemote(remote: RawSyncChunk, local: StoredChunk, merged: Merged, storage: IStorage, embedder: Embedder, relink: RelinkList): Promise<void> {
  if (computeContentHash(local.content) !== remote.content_hash) await importUpdatedChunk(remote, local.id, merged, storage, embedder, relink);
  else await importMetadataUpdate(remote, local.id, merged, storage);
}
```

Delete `hasMetadataChanged` (the projection replaces it) and `deriveInitialConfidence` if nothing calls it.

3e. The per-file loop of `importAll` (replaces steps 3-3e; `remoteSyncIds` becomes `present`):

```ts
  const base = await loadSyncBase(storage);
  const present = new Set<string>();
  const unparseable: string[] = [];
  const remoteSyncChunks = readJsonDir<RawSyncChunk>(chunksDir, present, unparseable);
  // Decision 4: a pending export shields its chunk only when the chunk was never synced.
  for (const sid of opts.protectSyncIds ?? []) if (!base.get(sid)) present.add(sid);
  const conflicts: SyncConflict[] = [];

  for (const [fileKey, rawChunk] of remoteSyncChunks) {
    const remote = normalizeSyncChunk(fileKey, rawChunk) as RawSyncChunk | null;
    if (!remote) continue;
    present.add(remote.sync_id);
    const local = await storage.findChunkBySyncId(remote.sync_id);
    if (!local) {
      const id = await importNewChunk(remote, storage, embedder, chunksToRelink);
      const created = await storage.getChunk(id);
      if (created) base.setFrom(created);
      result.new_chunks++;
      continue;
    }
    const entry = base.get(remote.sync_id);
    const outcome = decide(chunkHash(local), fileHash(remote), entry?.h);
    if (outcome === 'conflict') {
      conflicts.push({
        sync_id: remote.sync_id, kind: 'edit', summary: remote.summary || local.summary,
        fields: diffFields(exportChunk(local) as RawSyncChunk, remote),
        local_updated: local.updated_at, remote_updated: remote.updated_at ?? '',
      });
      log(`importAll: both sides changed ${remote.sync_id} since the last sync — held for a person`);
      continue;
    }
    const merged = mergeFields(local, remote, entry);
    if (outcome === 'remote') {
      await applyRemote(remote, local, merged, storage, embedder, chunksToRelink);
      result.updated_chunks++;
    } else {
      // 'same' or 'local': only the merge fields (and, for 'same', the larger version) can change here.
      const version = outcome === 'same' ? Math.max(local.version, canonicalSyncFile(remote).version) : local.version;
      if (!sameMerged(local, merged) || version !== local.version) {
        await storage.updateChunk(local.id, { ...merged, version });
        result.updated_chunks++;
      }
    }
    if (outcome === 'local') continue;   // its pending local export writes it; the base stays
    const after = (await storage.getChunk(local.id))!;
    base.setFrom(after);
    if (!sameFileIgnoringUpdatedAt(exportChunk(after) as RawSyncChunk, remote)) reexportIds.push(after.id);
  }
```

`importNewChunk` returns `localId` (`Promise<string>`).

3f. The delete pass (replaces step 4):

```ts
  // Delete-by-absence: only a chunk this database has not changed since it last synced (R3, TR-4).
  const carried: SyncConflict[] = [];
  if (unparseable.length > 0) {
    log(`importAll: ${unparseable.length} chunk file(s) failed to parse — skipping the delete pass: ${unparseable.join(', ')}`);
    for (const old of readConflictEntries(syncDir)) {
      if (old.kind !== 'delete' || present.has(old.sync_id)) continue;
      if (await storage.findChunkBySyncId(old.sync_id)) carried.push(old);
    }
  } else {
    for (const localChunk of await storage.listChunks({}, 10000)) {
      if (!localChunk.sync_id) continue;
      if (localChunk.layer === 'operational' || localChunk.layer === 'entity-index') continue;
      if (present.has(localChunk.sync_id)) continue;
      const entry = base.get(localChunk.sync_id);
      if (entry && entry.h === chunkHash(localChunk)) {
        // ... today's delete + attachment GC, unchanged ...
        base.drop(localChunk.sync_id);
      } else {
        conflicts.push({ sync_id: localChunk.sync_id, kind: 'delete', summary: localChunk.summary, fields: [], local_updated: localChunk.updated_at, remote_updated: '' });
        log(`importAll: the file of ${localChunk.sync_id} is gone but the chunk changed here — kept, held for a person`);
      }
    }
  }
```

`readConflictEntries(syncDir): SyncConflict[]` is a small private reader of `.conflicts.json` (missing or unparseable -> `[]`), shared with `resolveConflict`.

3g. The re-export (step 6c) goes through the helper; the end of `importAll` saves the base and the status:

```ts
  const refusedMarkers: string[] = [];
  let refusedFormat: string | null = null;
  for (const id of reexportIds) {
    try {
      const m = await storage.getChunk(id);
      if (!m?.sync_id) continue;
      const out = await exportChunkToFile(m, syncDir, { base, guard: opts.writeGuard });
      if (out === 'written') result.reexported_chunks++;
      else if (out === 'refused_marker') refusedMarkers.push(chunkRelPath(m.sync_id));
      else if (out === 'refused_format') refusedFormat = opts.writeGuard?.() ?? 'export refused';
    } catch (e) {
      log(`importAll: re-export of merged fields failed for ${id}:`, e);
    }
  }
  base.save();
```

Keep step 7 (the manifest) as today; then `result.blocked_chunks = [...conflicts, ...carried]; persistConflicts(syncDir, result.blocked_chunks);` and:

```ts
  refreshStatus(syncDir, {
    gitConflictAdd: [...unparseable.map((f) => `chunks/${f}`), ...refusedMarkers],
    ...(refusedFormat ? { exportRefused: refusedFormat } : {}),
  });
```

The re-export is written before `last_import_at` is stamped, as today, so the gate does not mistake it for a pull.

3h. `resolveConflict`:

```ts
/**
 * `kg sync resolve <id> keep-local|accept-remote` (spec R3). `idOrPrefix` may be a unique prefix of a
 * sync_id listed in .conflicts.json (the hook prints 8 characters). Merge fields always merge (R1).
 *  edit   keep-local:    the database version written to the file (merged with the file's merge fields)
 *         accept-remote: the whole file imported through the normal update path
 *  delete keep-local:    the database version written back (the file returns)
 *         accept-remote: the chunk deleted (attachment bytes GC'd as the delete pass does)
 */
export async function resolveConflict(
  syncDir: string, storage: IStorage, embedder: Embedder, linker: Linker,
  idOrPrefix: string, action: 'keep-local' | 'accept-remote',
  opts: { writeGuard?: () => string | null } = {},
): Promise<{ sync_id: string; action: string; kind: 'edit' | 'delete'; summary: string }> {
  const hits = readConflictEntries(syncDir).filter((c) => c.sync_id === idOrPrefix || c.sync_id.startsWith(idOrPrefix));
  if (hits.length === 0) throw new Error(`No sync conflict for "${idOrPrefix}"`);
  if (hits.length > 1) throw new Error(`"${idOrPrefix}" matches ${hits.length} sync conflicts: ${hits.map((h) => h.sync_id).join(', ')}`);
  const { sync_id: sid, kind } = hits[0];
  const base = await loadSyncBase(storage);
  const local = await storage.findChunkBySyncId(sid);
  const raw = readJsonFile<RawSyncChunk>(join(syncDir, 'chunks', `${sid}.json`));
  const file = raw ? (normalizeSyncChunk(sid, raw) as RawSyncChunk | null) : null;
  const write = async (chunk: StoredChunk): Promise<void> => {
    const out = await exportChunkToFile(chunk, syncDir, { base, guard: opts.writeGuard });
    if (out === 'refused_marker') throw new Error(`chunks/${sid}.json still holds git conflict markers: resolve them in git first`);
    if (out === 'refused_format') throw new Error(opts.writeGuard?.() ?? 'export refused');
    recordSelfWrites(syncDir, [chunkRelPath(sid)]);
  };
  if (action === 'keep-local') {
    if (!local) throw new Error(`Cannot keep-local: ${sid} is not in the local database`);
    let chunk = local;
    if (file) {
      await storage.updateChunk(local.id, { ...mergeFields(local, file, base.get(sid)) });
      chunk = (await storage.getChunk(local.id))!;
    }
    await write(chunk);
  } else if (kind === 'delete') {
    if (local) {
      const refs = local.attachment_refs ?? [];
      await storage.deleteChunk(local.id);
      if (refs.length > 0) await gcOrphanBytesForRefs(storage, syncDir, refs);
    }
    base.drop(sid);
  } else {
    if (!file) throw new Error(`Cannot accept-remote: chunks/${sid}.json is missing or does not parse`);
    const relink: RelinkList = [];
    if (local) await applyRemote(file, local, mergeFields(local, file, base.get(sid)), storage, embedder, relink);
    else await importNewChunk(file, storage, embedder, relink);
    for (const c of relink) {
      try { await linker.relinkChunk(c.id, c.embedding, undefined, c.layer ?? undefined, c.domain, c.bead); } catch (e) { log('resolveConflict: relink failed', e); }
    }
    const after = (await storage.findChunkBySyncId(sid))!;
    base.setFrom(after);
    if (!sameFileIgnoringUpdatedAt(exportChunk(after) as RawSyncChunk, file)) await write(after);
  }
  base.save();
  removeConflict(syncDir, sid);
  return { sync_id: sid, action, kind, summary: local?.summary ?? file?.summary ?? '' };
}
```

`removeConflict` gets the full id, so its prefix matching cannot remove a neighbour.

- [ ] **Step 4: Remove the old rule.** Delete `detectLifecycleConflict` from `src/sync/merge.ts` and `src/sync/index.ts`; export `importPulled`, `resolveConflict`, `readManifestOrEmpty` from `index.ts`. `grep -rn "detectLifecycleConflict\|LifecycleConflict\|local_lifecycle" src` prints nothing outside `src/cli.ts` (A5 owns it).

- [ ] **Step 5: Run; expected PASS.** `npx tsx scripts/sync-rules-test.ts` (all parts) -> `0 failed`; tsc exit 0, except errors in `src/cli.ts` or `src/daemon.ts` if A5/A4 have not landed (list them in the report; their owners fix them). Then every existing sync test, unchanged:

```bash
for t in sync-gate sync-dataloss links-sync issue-approval step-beads links-related links-anchor; do
  npx tsx scripts/$t-test.ts >/tmp/kg-tr2-$t.out 2>&1; echo "$t exit=$?"; done
```

Expected: seven lines `exit=0`. A failure is fixed in lane engine's source (index: nobody edits those tests).

- [ ] **Step 6: Marker.** `touch /tmp/kg-tr2/B4.done`
