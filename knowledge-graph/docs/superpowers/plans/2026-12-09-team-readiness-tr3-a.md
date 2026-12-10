# Team readiness sub-project 3, part a: status helpers, the exporter, hook and CLI lines, daemon wiring

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Index, lanes, owners, decisions, risks: `docs/superpowers/plans/2026-12-09-team-readiness-tr3.md`. Spec: `docs/superpowers/specs/2026-12-09-kg-team-readiness-design.md` (cited "spec N.N"); the round-1 rulings (`2026-12-09-kg-team-readiness-review-round1.md`) win over it.

## Rules for every task (both parts)

1. Load the skill `andrej-karpathy-skills:karpathy-guidelines` before writing code (avoid overcomplication, make surgical changes, state assumptions, define verifiable success criteria). Without a Skill tool, Read `~/.claude/plugins/cache/karpathy-skills/andrej-karpathy-skills/1.0.0/skills/karpathy-guidelines/SKILL.md`.
2. Work in `/Users/kiet.phi/Documents/AC_Project/upcoz-mobile/flutter_tools/knowledge-graph` (called REPO). Use absolute paths.
3. Consult gate: a PreToolUse hook blocks Edit/Write until the KG was consulted. Right before each edit cycle run, from REPO, UNPIPED (no `| head`, no `2>&1 |`): `kg query "<topic of the task>"`, and say in one line what it returned and whether it conflicts with the task. The gate expires; run it again when an edit is blocked.
4. Tests first. Write the test, run it, see it FAIL for the reason the task states, then implement, then see it PASS. Test style: the repo's `scripts/*-test.ts` (an `assert(condition, name, detail)` helper printing to stderr, `console.error('\n📊 Results: ...')`, `process.exit(failed > 0 ? 1 : 0)`), temporary folders from `mkdtempSync` + `realpathSync`, never live data.
5. Type check with `npx tsc --noEmit -p .` (expected: no output, exit 0). While another lane's task is still open, errors in files that lane owns are allowed; name them in your report.
6. `npm run build` wipes `dist/`. Run it only where a task says so, under the build lock:
   `until mkdir /tmp/kg-build.lock 2>/dev/null; do sleep 5; done; npm run build; rc=$?; rmdir /tmp/kg-build.lock; echo build rc=$rc`
7. `CLAUDE.md`, `docs/*.md`, `docs/architect/**`, `docs/superpowers/specs/*.md` take a lock around each edit: `until mkdir /tmp/kg-docs.lock 2>/dev/null; do sleep 5; done` ... `rmdir /tmp/kg-docs.lock`.
8. Lanes coordinate ONLY by marker files, never by messages. A task that waits starts with a foreground loop that has no `exit` inside, for example `until [ -f /tmp/kg-tr3/V1.done ]; do sleep 30; done`; several: `until [ -f /tmp/kg-tr3/V2.done ] && [ -f /tmp/kg-tr3/V3.done ]; do sleep 30; done` (repeat the call if the tool times out; macOS has no `timeout` command). A task's last step is `mkdir -p /tmp/kg-tr3 && touch /tmp/kg-tr3/<TASK>.done`, only after its done check passed. Never edit a file another lane owns (the index lists the owner of every file).
9. Never `console.log` in `src/` outside the CLI's own output functions (it corrupts the MCP stdio); use `log()` from `src/types.ts`.
10. No commit, no `git push`, no `bash install.sh`, no deploy: the lead does those. Never read or write anything of `/Users/kiet.phi/Documents/AC_Project/upcoz-mobile` outside REPO (in particular its live `.knowledge-graph/`). Tests never touch `~/.knowledge-graph`: a test that runs the CLI, a hook or a daemon sets `HOME` and `KG_SESSIONS_DIR` to temporary folders; no test starts a real `claude` or `ccs`; embeddings come from a fake (`{ embed: async () => ZERO }`) or `scripts/fake-ollama.ts`.
11. No new `src/**/*.ts` file is created by this plan (every file it touches is already in an architecture module's `owns` list).
12. Pre-TR3 tests are not edited. If one fails after your change, fix your source.
13. A task is done when its "Done when" line in the index holds; report the exact command output that shows it.
14. Line numbers are as of commit `3bc65f2` and drift as tasks land: find each spot by the quoted text.
15. A test that forces a write failure with `chmod` first checks `process.getuid?.() === 0` and, as root, prints one skip line instead (chmod does not stop root), and it restores the mode in a `finally`.

Lane **export** (builder b1): V1 -> V2 -> V4 -> V5. Test files of the lane: `scripts/sync-visible-test.ts` (new; parts A, B, D selectable by argument) and, for V5, `scripts/sync-visible-daemon-test.ts` (new).

---

### Task V1: status helpers

Spec 6 (the shape, "rewritten ... after each flush and each import"); index decisions 6, 12.

**Files:**
- Modify: `src/sync/status.ts`
- Create: `scripts/sync-visible-test.ts` (header, helpers, Part A, `main`)

**Depends on:** nothing.

- [ ] **Step 1: Write the test file with Part A**

Create `scripts/sync-visible-test.ts`. The import header already holds what Parts B and D need (V2 and V4 only add their part function and one `main` line):

```ts
#!/usr/bin/env npx tsx
/**
 * Sync problems are visible (team readiness sub-project 3, lane export). Source, temp folders, fake embedder, no Ollama.
 *   A  status helpers: refreshStatus keys, deferredIds, formatStatusLines, atomic write   (task V1)
 *   B  the exporter keeps a failed chunk queued, the shutdown record, the deferred hold  (task V2)
 *   D  the prompt hook's "KG sync problem" lines and kg sync status                      (task V4)
 * Run one part: npx tsx scripts/sync-visible-test.ts B
 */
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, readdirSync, realpathSync, chmodSync } from 'fs';
import { join, dirname } from 'path';
import { tmpdir } from 'os';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { createStorage, type IStorage } from '../src/storage/interface.js';
import { EMBEDDING_DIMENSIONS } from '../src/types.js';
import * as status from '../src/sync/status.js';
import * as autoExport from '../src/sync/auto-export.js';
import { createAutoExporter } from '../src/sync/auto-export.js';
import { exportAll } from '../src/sync/export.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const ZERO = new Array(EMBEDDING_DIMENSIONS).fill(0);
const only = process.argv[2];
const tmp = (p: string) => realpathSync(mkdtempSync(join(tmpdir(), p)));
const isRoot = () => process.getuid?.() === 0;

function input(id: string, extra: Record<string, unknown> = {}): any {
  return {
    id, sync_id: `sync-${id}`, content: `content of ${id}`, summary: `summary ${id}`,
    embedding: ZERO, source: null, category: 'fact', domain: 'test', importance: 'medium',
    layer: 'core-knowledge', keywords: ['visible'], entities: [], tags: [], version: 1,
    confidence: 0.5, validation_count: 0, refutation_count: 0, last_validated_at: '',
    lifecycle: 'active', access_count: 0, ...extra,
  };
}

async function withDb(prefix: string, fn: (s: IStorage, syncDir: string, root: string) => Promise<void>): Promise<void> {
  const root = tmp(prefix);
  const syncDir = join(root, '.knowledge-graph', 'sync');
  mkdirSync(join(syncDir, 'chunks'), { recursive: true });
  const s = await createStorage('kuzu', join(root, '.knowledge-graph', 'data', 'knowledge'));
  try { await fn(s, syncDir, root); }
  catch (e) { console.error(`  💥 ${e instanceof Error ? e.stack : e}`); failed++; }
  finally { await s.close(); rmSync(root, { recursive: true, force: true }); }
}

// ---------------------------------------------------------------- Part A (V1)
async function partA(): Promise<void> {
  console.error('\n📋 Part A: status helpers (V1)');
  const dir = tmp('kg-vis-a-');
  try {
    const sync = join(dir, 'sync');
    mkdirSync(sync, { recursive: true });
    let s = status.refreshStatus(sync, { exportFailed: [
      { sync_id: 'bbbbbbbb-2', error: 'EACCES: permission denied', since: '2026-12-10T01:00:00.000Z', attempts: 2 },
      { sync_id: 'aaaaaaaa-1', error: 'ENOSPC', since: '2026-12-10T00:00:00.000Z', attempts: 1 },
    ] });
    assert(s.export_failed.map((f) => f.sync_id).join(',') === 'aaaaaaaa-1,bbbbbbbb-2', 'exportFailed replaces the list, sorted by sync_id');
    s = status.refreshStatus(sync, { importDeferred: [{ sync_id: 'cccccccc-3', reason: 'ollama_failed' }], importFailed: 'boom' });
    assert(s.export_failed.length === 2 && s.import_deferred.length === 1 && s.import_failed === 'boom', 'a patch keeps the fields it does not name');
    assert([...status.deferredIds(sync)].join(',') === 'cccccccc-3', 'deferredIds lists the deferred sync_ids');
    const lines = status.formatStatusLines(status.readStatus(sync));
    assert(lines[0] === 'Not exported: 2 chunk(s); the database keeps them and the next KG write retries', 'line: not exported', lines[0]);
    assert(lines[1] === '  aaaaaaaa  ENOSPC  (1 attempt(s) since 2026-12-10T00:00:00.000Z)', 'line: one failure', lines[1]);
    assert(lines.includes('Not imported yet: 1 pulled chunk(s); embedding failed (is Ollama running?); retried every 30 s while the KG daemon runs') && lines.includes('  cccccccc  ollama_failed'), 'lines: deferred', lines.join(' | '));
    assert(lines.includes('Import failed: boom'), 'line: import failed');
    status.refreshStatus(sync, { gitConflictAdd: [] });
    assert(status.readStatus(sync).import_failed === 'boom', 'a patch without importFailed keeps it');
    status.refreshStatus(sync, { exportFailed: [], importDeferred: [], importFailed: null });
    assert(!existsSync(join(sync, '.status.json')), 'the file is deleted once nothing is left to report');
    assert(status.formatStatusLines(status.readStatus(sync)).length === 0, 'no lines without a file');
    status.refreshStatus(sync, { importFailed: 'again' });
    assert(!readdirSync(sync).some((f) => f.endsWith('.tmp')), 'no temp file left behind (atomic write)');
    assert(status.readStatus(sync).import_failed === 'again', 'the atomic write is readable');
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

async function main(): Promise<void> {
  console.error('🧪 Sync visible test');
  if (!only || only === 'A') await partA();
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
}
main().catch((e) => { console.error('Fatal error:', e); process.exit(1); });
```

- [ ] **Step 2: Run it, see it fail**

Run: `npx tsx scripts/sync-visible-test.ts A`
Expected: FAIL (`status.deferredIds is not a function` or `formatStatusLines is not a function`).

- [ ] **Step 3: Implement in `src/sync/status.ts`**

Add `renameSync` to the `fs` import. Add the two entry types after `SyncStatus`:

```ts
export type ExportFailure = SyncStatus['export_failed'][number];
export type ImportDeferral = SyncStatus['import_deferred'][number];
```

Replace `writeStatus` (decision 12: atomic, because the hook and `kg sync status` read without the daemon's mutex):

```ts
/** Write the whole file (temp file + rename), or delete it when nothing is left to report. Never throws. */
export function writeStatus(syncDir: string, s: SyncStatus): void {
  const p = join(syncDir, STATUS_FILE);
  try {
    if (!hasProblem(s)) { if (existsSync(p)) unlinkSync(p); return; }
    const tmp = `${p}.tmp`;
    writeFileSync(tmp, JSON.stringify({ ...s, updated_at: new Date().toISOString() }, null, 2) + '\n', 'utf-8');
    renameSync(tmp, p);
  } catch (e) {
    log('writeStatus failed:', e);
  }
}
```

Replace `refreshStatus` (each writer replaces only the fields it owns: the exporter `export_failed`, the importer `import_deferred` and `import_failed`):

```ts
/**
 * Merge news into the file: `gitConflictAdd` joins the listed files, and every listed file that now
 * parses (or is gone) drops out; each other key, when present, replaces its field (`exportFailed` and
 * `importDeferred` sorted by sync_id). A field whose key is absent is kept.
 */
export function refreshStatus(syncDir: string, patch: {
  gitConflictAdd?: string[];
  exportRefused?: string | null;
  exportFailed?: ExportFailure[];
  importDeferred?: ImportDeferral[];
  importFailed?: string | null;
}): SyncStatus {
  const s = readStatus(syncDir);
  const all = new Set([...s.git_conflict, ...(patch.gitConflictAdd ?? [])]);
  s.git_conflict = [...all].filter((rel) => stillUnparseable(syncDir, rel)).sort();
  if ('exportRefused' in patch) s.export_refused = patch.exportRefused ?? null;
  if (patch.exportFailed) s.export_failed = [...patch.exportFailed].sort((a, b) => a.sync_id.localeCompare(b.sync_id));
  if (patch.importDeferred) s.import_deferred = [...patch.importDeferred].sort((a, b) => a.sync_id.localeCompare(b.sync_id));
  if ('importFailed' in patch) s.import_failed = patch.importFailed ?? null;
  writeStatus(syncDir, s);
  return s;
}
```

Add after `refreshStatus`:

```ts
/** R8: sync_ids an import deferred (embedding failed). Held from every export while listed. */
export function deferredIds(syncDir: string): Set<string> {
  return new Set(readStatus(syncDir).import_deferred.map((d) => d.sync_id));
}

/** The `kg sync status` lines for what sync could not do; [] when there is nothing. */
export function formatStatusLines(s: SyncStatus): string[] {
  const out: string[] = [];
  if (s.export_failed.length > 0) {
    out.push(`Not exported: ${s.export_failed.length} chunk(s); the database keeps them and the next KG write retries`);
    for (const f of s.export_failed) out.push(`  ${f.sync_id.slice(0, 8)}  ${f.error}  (${f.attempts} attempt(s) since ${f.since})`);
  }
  if (s.import_deferred.length > 0) {
    out.push(`Not imported yet: ${s.import_deferred.length} pulled chunk(s); embedding failed (is Ollama running?); retried every 30 s while the KG daemon runs`);
    for (const d of s.import_deferred) out.push(`  ${d.sync_id.slice(0, 8)}  ${d.reason}`);
  }
  if (s.git_conflict.length > 0) {
    out.push(`Git conflict markers: ${s.git_conflict.length} file(s); resolve them in git and commit`);
    for (const f of s.git_conflict) out.push(`  ${f}`);
  }
  if (s.export_refused) out.push(`Export refused: ${s.export_refused}`);
  if (s.import_failed) out.push(`Import failed: ${s.import_failed}`);
  return out;
}
```

Update the file's top comment: "Sub-project 2 fills `git_conflict` (R4) and `export_refused` (R9); sub-project 3 fills `export_failed` (the auto-exporter), `import_deferred` and `import_failed` (the importer), and the prompt hook and `kg sync status` show it."

- [ ] **Step 4: Run it, see it pass**

Run: `npx tsx scripts/sync-visible-test.ts A` → `0 failed`. Run: `npx tsc --noEmit -p .` → exit 0. Run: `npx tsx scripts/sync-base-test.ts B` → exit 0 (TR2's status tests, unchanged).

- [ ] **Step 5: Marker**

`mkdir -p /tmp/kg-tr3 && touch /tmp/kg-tr3/V1.done`

---

### Task V2: the exporter keeps a failed chunk queued and reports it

Spec 6 bullet 1 ("re-queues a failed chunk ... A flush that failed before writing stays queued too. At shutdown, a non-empty queue is written to the status file before `destroy`; the next daemon start re-queues those chunks"), spec R8 ("not exported while deferred"); index decisions 3, 4; claim 2 (no protection change needed).

**Files:**
- Modify: `src/sync/auto-export.ts`
- Modify: `src/sync/export.ts` (`exportAll`: the held set)
- Modify: `scripts/sync-visible-test.ts` (Part B + one `main` line)

**Depends on:** V1 (same lane).

- [ ] **Step 1: Add Part B to the test**

Add before `main` in `scripts/sync-visible-test.ts`:

```ts
// ---------------------------------------------------------------- Part B (V2)
async function partB(): Promise<void> {
  console.error('\n📋 Part B: the exporter keeps a failed chunk queued, the shutdown record, the deferred hold (V2)');
  if (isRoot()) { console.error('  ⏭️  running as root: chmod cannot force a write failure, Part B skipped'); return; }
  await withDb('kg-vis-b-', async (s, syncDir) => {
    const chunks = join(syncDir, 'chunks');
    for (const id of ['b1', 'b2', 'b3']) await s.createChunk(input(id));
    const file = (id: string) => join(chunks, `sync-${id}.json`);
    const ex = createAutoExporter(s, syncDir);
    try {
      chmodSync(chunks, 0o555);
      try {
        ex.queueChunkExport('b1');
        await ex.flush();
        let st = status.readStatus(syncDir);
        assert(!existsSync(file('b1')) && ex.pendingChunkIds().includes('b1'), 'a write that throws stays queued');
        const f1 = st.export_failed[0];
        assert(st.export_failed.length === 1 && f1.sync_id === 'sync-b1' && f1.attempts === 1 && /EACCES|permission/i.test(f1.error), 'export_failed lists it', JSON.stringify(st));
        await ex.flush();
        st = status.readStatus(syncDir);
        assert(st.export_failed[0]?.attempts === 2 && st.export_failed[0]?.since === f1.since, 'the next flush retries: attempts 2, since kept', JSON.stringify(st));
      } finally { chmodSync(chunks, 0o755); }
      await ex.flush();
      assert(existsSync(file('b1')) && !ex.pendingChunkIds().includes('b1') && !existsSync(join(syncDir, '.status.json')), 'after the fix: written, unqueued, status file gone');

      // R8: a deferred chunk is never exported while listed, neither by the exporter nor by exportAll.
      status.refreshStatus(syncDir, { importDeferred: [{ sync_id: 'sync-b2', reason: 'ollama_failed' }] });
      ex.queueChunkExport('b2');
      await ex.flush();
      assert(!existsSync(file('b2')) && ex.pendingChunkIds().includes('b2'), 'the exporter holds a deferred chunk');
      await exportAll(s, syncDir);
      assert(!existsSync(file('b2')) && existsSync(file('b3')), 'exportAll skips a deferred chunk and writes the rest');
      status.refreshStatus(syncDir, { importDeferred: [] });
      await ex.flush();
      assert(existsSync(file('b2')), 'written once it is no longer deferred');
    } finally { ex.destroy(); }

    // Shutdown: what is still queued goes to the status file; the next exporter re-queues it.
    await s.updateChunk('b3', { summary: 'b3 changed' });
    const refusing = createAutoExporter(s, syncDir, { writeGuard: () => 'refused for the test' });
    refusing.queueChunkExport('b3');
    await autoExport.drainAndFlush(refusing, (fn) => fn(), 1000);
    let st = status.readStatus(syncDir);
    const e3 = st.export_failed.find((f) => f.sync_id === 'sync-b3');
    assert(!!e3 && e3.attempts === 0 && e3.error === 'not written before the daemon stopped', 'drainAndFlush records the still-queued chunk', JSON.stringify(st));
    const next = createAutoExporter(s, syncDir);
    try {
      assert((await next.requeueFailed()) === 1 && next.pendingChunkIds().includes('b3'), 'requeueFailed queues it again');
      await next.flush();
      assert(JSON.parse(readFileSync(file('b3'), 'utf-8')).summary === 'b3 changed', 'the re-queued chunk is written');
      st = status.readStatus(syncDir);
      assert(st.export_failed.length === 0 && st.export_refused === null, 'and leaves export_failed', JSON.stringify(st));
    } finally { next.destroy(); }

    // A held chunk (conflict) is not recorded at shutdown: kg sync resolve writes it (decision 4).
    writeFileSync(join(syncDir, '.conflicts.json'), JSON.stringify([{ sync_id: 'sync-b2', kind: 'edit', summary: 'b2', fields: ['summary'], local_updated: '', remote_updated: '', detected_at: '' }]));
    const held = createAutoExporter(s, syncDir);
    held.queueChunkExport('b2');
    await autoExport.drainAndFlush(held, (fn) => fn(), 1000);
    assert(!status.readStatus(syncDir).export_failed.some((f) => f.sync_id === 'sync-b2'), 'a chunk held by .conflicts.json is not recorded at shutdown');
  });
}
```

Add to `main`, after the Part A line: `if (!only || only === 'B') await partB();`

- [ ] **Step 2: Run it, see it fail**

Run: `npx tsx scripts/sync-visible-test.ts B`
Expected: FAIL at "a write that throws stays queued" (today the chunk is dropped from the queue) and `next.requeueFailed is not a function`.

- [ ] **Step 3: Implement in `src/sync/auto-export.ts`**

Imports: change `import { refreshStatus } from './status.js';` to `import { refreshStatus, readStatus, deferredIds, type ExportFailure } from './status.js';`.

Interface `AutoExporter`, after `pendingChunkIds(): string[];`:

```ts
  /** Spec 6: queue again the chunks the status file lists as not exported (a previous daemon's). Returns how many. */
  requeueFailed(): Promise<number>;
  /** Spec 6: record every chunk still queued (except held ones) in the status file's export_failed. Called before destroy. */
  persistPending(): Promise<void>;
```

Inside `createAutoExporter`, after `let destroyed = false;`:

```ts
  // Spec 6 export_failed: sync_id -> entry + local id. A chunk whose write throws stays queued and is retried
  // by the next flush; no timer, a permanent EACCES would spin (index decision 3).
  const failures = new Map<string, { chunkId: string; entry: ExportFailure }>();
  function noteFailure(sid: string, chunkId: string, error: string): void {
    const prev = failures.get(sid)?.entry;
    failures.set(sid, { chunkId, entry: { sync_id: sid, error, since: prev?.since ?? new Date().toISOString(), attempts: (prev?.attempts ?? 0) + 1 } });
  }
  const failureList = (): ExportFailure[] => [...failures.values()].map((f) => f.entry);
  /** R3 conflicts and R8 deferrals: a person or the retry decides first; never written over. */
  const heldIds = (): Set<string> => new Set([...readConflictIds(syncDir), ...deferredIds(syncDir)]);
```

In `runFlush`, replace `const held = readConflictIds(syncDir);   // R3: chunks a person must resolve first` with:

```ts
    const held = heldIds();
```

Replace the whole step-3 loop (from `// 3. Export pending chunks` down to the closing brace of its `for`) with:

```ts
    // 3. Export pending chunks
    for (const chunkId of chunkIds) {
      let sid = '';
      try {
        const chunk = await storage.getChunk(chunkId);
        if (!chunk) {
          log(`AutoExporter: chunk ${chunkId} not found, skipping export`);
          for (const [s, f] of failures) if (f.chunkId === chunkId) failures.delete(s);
          continue;
        }
        // Skip excluded layers
        if (EXCLUDED_LAYERS.includes(chunk.layer ?? '')) continue;
        // Skip chunks without sync_id
        if (!chunk.sync_id) {
          log(`AutoExporter: chunk ${chunkId} has no sync_id, skipping export`);
          continue;
        }
        sid = chunk.sync_id;
        if (held.has(sid)) { pendingExports.add(chunkId); continue; }
        const out = await exportChunkToFile(chunk, syncDir, { base });
        if (out === 'written') { touched.push(chunkRelPath(sid)); exportedCount++; failures.delete(sid); }
        else if (out === 'unchanged') failures.delete(sid);
        else if (out === 'refused_marker') { pendingExports.add(chunkId); markers.push(chunkRelPath(sid)); }
      } catch (e) {
        // Spec 6: never dropped; kept queued (and so protected from the import's delete pass) and reported.
        log(`AutoExporter: failed to export chunk ${chunkId}, kept queued:`, e);
        pendingExports.add(chunkId);
        if (sid) noteFailure(sid, chunkId, e instanceof Error ? e.message : String(e));
      }
    }
```

Replace `refreshStatus(syncDir, { gitConflictAdd: markers, exportRefused: null });` (end of `runFlush`) with:

```ts
    refreshStatus(syncDir, { gitConflictAdd: markers, exportRefused: null, exportFailed: failureList() });
```

In the returned object, after `pendingChunkIds()`:

```ts
    async requeueFailed(): Promise<number> {
      let n = 0;
      for (const f of readStatus(syncDir).export_failed) {
        const c = await storage.findChunkBySyncId(f.sync_id);
        if (!c) continue;   // deleted since: nothing left to export
        failures.set(f.sync_id, { chunkId: c.id, entry: f });
        pendingExports.add(c.id);
        n++;
      }
      refreshStatus(syncDir, { exportFailed: failureList() });
      if (n > 0) scheduleFlush();
      return n;
    },

    async persistPending(): Promise<void> {
      const held = heldIds();
      const recorded = new Set([...failures.values()].map((f) => f.chunkId));
      for (const id of pendingExports) {
        if (recorded.has(id)) continue;
        const c = await storage.getChunk(id);
        if (!c?.sync_id || held.has(c.sync_id)) continue;   // index decision 4
        failures.set(c.sync_id, { chunkId: id, entry: { sync_id: c.sync_id, error: 'not written before the daemon stopped', since: new Date().toISOString(), attempts: 0 } });
      }
      refreshStatus(syncDir, { exportFailed: failureList() });
    },
```

In `destroy()`, add `failures.clear();` after `pendingExports.clear();`.

In `drainAndFlush`, between the `try { await Promise.race(...) } catch {...}` block and `exporter.destroy();`:

```ts
  // Spec 6: what is still queued (a refused or failed write) is recorded, so the loss is visible and the
  // next daemon start queues it again (requeueFailed).
  try {
    await exporter.persistPending();
  } catch (e) {
    log('drainAndFlush: recording the queue failed:', e);
  }
```

- [ ] **Step 4: Implement in `src/sync/export.ts` (`exportAll`)**

Change the status import to also take `deferredIds` (the file already imports `refreshStatus` from `./status.js`). Replace:

```ts
  const held = readConflictIds(syncDir);   // R3: a chunk held for a person is never overwritten
```

with:

```ts
  // R3: a chunk held for a person, R8: a chunk whose pulled file is not imported yet; never overwritten
  const held = new Set([...readConflictIds(syncDir), ...deferredIds(syncDir)]);
```

- [ ] **Step 5: Run, see it pass**

Run: `npx tsx scripts/sync-visible-test.ts B` → `0 failed`. Run: `npx tsc --noEmit -p .` → exit 0 (errors only in V3's files are allowed while V3 is open; name them). Run: `npx tsx scripts/sync-base-test.ts`, `npx tsx scripts/sync-dataloss-test.ts`, `npx tsx scripts/sync-gate-test.ts` → each exit 0.

- [ ] **Step 6: Marker**

`touch /tmp/kg-tr3/V2.done`

---

### Task V4: the hook's "KG sync problem" lines, `kg sync status`, `kg sync import`

Spec 6 bullet 2 ("Shown in two places: the `UserPromptSubmit` hook `kg-sync-conflict-check.sh` (one more file read, no daemon call; worded 'KG sync problem: ...', not 'resolve before proceeding' ...) and `kg sync status`"); ruling TR-7; index decisions 6, 7.

**Files:**
- Modify: `scripts/setup-hooks.sh` (the `kg-sync-conflict-check.sh` heredoc only)
- Modify: `src/cli.ts` (`runSyncStatus`, `runSyncImport`)
- Modify: `scripts/sync-visible-test.ts` (Part D + one `main` line)

**Depends on:** V1 (same lane).

- [ ] **Step 1: Add Part D to the test**

Add before `main`:

```ts
// ---------------------------------------------------------------- Part D (V4)
function cli(args: string[], cwd: string, home: string): { code: number; out: string } {
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, KG_SESSIONS_DIR: join(home, 'sessions'), OLLAMA_URL: 'http://127.0.0.1:9' };
  delete env.CLAUDE_PROJECT_DIR; // the CLI starts its project walk at $CLAUDE_PROJECT_DIR when set; here it must start at cwd
  const r = spawnSync('npx', ['tsx', join(ROOT, 'src', 'cli.ts'), ...args], { cwd, encoding: 'utf-8', env });
  return { code: r.status ?? 1, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

async function partD(): Promise<void> {
  console.error('\n📋 Part D: the prompt hook lines and kg sync status (V4)');
  const dir = tmp('kg-vis-d-');
  const home = join(dir, 'home');
  mkdirSync(home, { recursive: true });
  try {
    const hp = join(dir, 'proj');
    const syncDir = join(hp, '.knowledge-graph', 'sync');
    mkdirSync(join(syncDir, 'chunks'), { recursive: true });
    writeFileSync(join(hp, '.knowledge-graph', 'config.json'), JSON.stringify({ version: 2, project_id: 'v', project_name: 'v', kg_format: 1 }));
    const setup = spawnSync('bash', [join(ROOT, 'scripts', 'setup-hooks.sh')], { cwd: hp, encoding: 'utf-8', env: { ...process.env, HOME: home } });
    assert(setup.status === 0, 'setup-hooks.sh installs into a temp project', setup.stderr);
    const hook = (): { code: number; out: string } => {
      const r = spawnSync('bash', [join(hp, '.claude', 'hooks', 'kg-sync-conflict-check.sh')], { cwd: hp, input: '{}', encoding: 'utf-8', env: { ...process.env, HOME: home, CLAUDE_PROJECT_DIR: hp } });
      return { code: r.status ?? 1, out: r.stdout ?? '' };
    };
    const contextOf = (out: string): string => { try { return JSON.parse(out).hookSpecificOutput.additionalContext as string; } catch { return ''; } };

    let h = hook();
    assert(h.code === 0 && h.out.trim() === '', 'no status file, no conflicts: the hook prints nothing', h.out);
    let r = cli(['sync', 'status'], hp, home);
    assert(r.code === 0 && r.out.includes('Problems:       none'), 'kg sync status: Problems none', r.out);

    status.refreshStatus(syncDir, {
      exportFailed: [{ sync_id: 'aaaaaaaa-1111', error: "EACCES: permission denied, open 'x.json'", since: '2026-12-10T01:00:00.000Z', attempts: 3 }],
      importDeferred: [{ sync_id: 'bbbbbbbb-2222', reason: 'ollama_failed' }],
      exportRefused: 'this project needs kg format 9, this kg has 1: update kg',
      importFailed: 'boom',
    });
    h = hook();
    let ctx = contextOf(h.out);
    assert(h.code === 0 && ctx.includes('KG sync problem: 1 chunk(s) not exported') && ctx.includes('aaaaaaaa') && ctx.includes('3 attempt(s)'), 'hook: export_failed line', ctx || h.out);
    assert(ctx.includes('KG sync problem: 1 pulled chunk(s) not imported yet') && ctx.includes('bbbbbbbb (ollama_failed)'), 'hook: import_deferred line', ctx);
    assert(ctx.includes('KG sync problem: export refused: this project needs kg format 9') && ctx.includes('KG sync problem: import failed: boom'), 'hook: export_refused and import_failed lines', ctx);
    assert(!ctx.includes('RESOLVE BEFORE PROCEEDING'), 'hook: status problems alone do not block', ctx);

    writeFileSync(join(syncDir, '.conflicts.json'), JSON.stringify([{ sync_id: 'cccccccc3333', kind: 'edit', summary: 'rule', fields: ['summary'], local_updated: '2026-12-09T01:00:00Z', remote_updated: '2026-12-09T02:00:00Z', detected_at: '2026-12-09T03:00:00Z' }]));
    ctx = contextOf(hook().out);
    assert(ctx.includes('SYNC CONFLICTS DETECTED') && ctx.includes('kg sync resolve cccccccc keep-local') && ctx.includes('KG sync problem: 1 chunk(s) not exported'), 'hook: conflicts and status problems together', ctx);

    r = cli(['sync', 'status'], hp, home);
    assert(r.out.includes('Not exported: 1 chunk(s)') && r.out.includes('aaaaaaaa') && r.out.includes('Not imported yet: 1 pulled chunk(s)') && r.out.includes('Export refused:') && r.out.includes('Import failed: boom'), 'kg sync status lists every problem', r.out);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
```

Add to `main`: `if (!only || only === 'D') await partD();`

- [ ] **Step 2: Run it, see it fail**

Run: `npx tsx scripts/sync-visible-test.ts D`
Expected: FAIL at "kg sync status: Problems none" and the hook lines (the hook exits silently without conflicts).

- [ ] **Step 3: The hook (`scripts/setup-hooks.sh`, inside the `kg-sync-conflict-check.sh` heredoc)**

Insert after the block that ends with the `LIFECYCLE_CONTEXT="KG SYNC CONFLICTS ...` assignment and its three closing `fi` lines (right before `# 4. Combine context`):

```bash
# 3b. What sync could not do (.status.json, team readiness 6): reported, never blocking.
#     git_conflict is not repeated here: step 2 already shows every file with markers.
STATUS_FILE="$SYNC_DIR/.status.json"
STATUS_CONTEXT=""
if [ -f "$STATUS_FILE" ]; then
  STATUS_CONTEXT=$(jq -r '
    def sid: (.sync_id // "")[:8];
    [
      (if ((.export_failed // []) | length) > 0 then
        "KG sync problem: \(.export_failed | length) chunk(s) not exported to the sync folder; the database keeps them and the next KG write retries.\n"
        + ([.export_failed[] | "  - \(sid) \(.error // "") (\(.attempts // 0) attempt(s))"] | join("\n"))
        + "\n  Fix the cause (disk space, permissions of .knowledge-graph/sync/chunks). Details: kg sync status"
       else empty end),
      (if ((.import_deferred // []) | length) > 0 then
        "KG sync problem: \(.import_deferred | length) pulled chunk(s) not imported yet: embedding failed (is Ollama running? ollama serve). Retried every 30 s while the KG daemon runs.\n"
        + ([.import_deferred[] | "  - \(sid) (\(.reason // ""))"] | join("\n"))
       else empty end),
      (if (.export_refused // null) then "KG sync problem: export refused: \(.export_refused)" else empty end),
      (if (.import_failed // null) then "KG sync problem: import failed: \(.import_failed). Details: kg sync status" else empty end)
    ] | join("\n")' "$STATUS_FILE" 2>/dev/null)
  [ -n "$STATUS_CONTEXT" ] && STATUS_CONTEXT="${STATUS_CONTEXT}\nTell the user about this KG sync problem; it does not block other work."
fi
```

In `# 4. Combine context`, add `FULL_CONTEXT=""` on the line right after the comment, and replace the final branch

```bash
else
  # No conflicts found — exit silently
  exit 0
fi
```

with

```bash
fi
if [ -n "$STATUS_CONTEXT" ]; then
  if [ -n "$FULL_CONTEXT" ]; then FULL_CONTEXT="${FULL_CONTEXT}\n\n${STATUS_CONTEXT}"; else FULL_CONTEXT="$STATUS_CONTEXT"; fi
fi
# Nothing to report — exit silently
[ -z "$FULL_CONTEXT" ] && exit 0
```

Leave the three existing conflict branches and step 5 as they are.

- [ ] **Step 4: `kg sync status` and `kg sync import` (`src/cli.ts`)**

Extend the existing import `import { manifestTrackedLine } from './sync/status.js';` to `import { manifestTrackedLine, readStatus, formatStatusLines } from './sync/status.js';`.

In `runSyncStatus`, right before its final `console.log('');`:

```ts
  // Team readiness 6: what sync could not do (sync/.status.json, written by the daemon; no daemon call here)
  const problems = formatStatusLines(readStatus(syncDir));
  if (problems.length === 0) {
    console.log(`  Problems:       none`);
  } else {
    console.log(`\n  ${bold}Problems${reset}`);
    for (const line of problems) console.log(`  ${line}`);
  }
```

In `runSyncImport`, add `deferred?: string[];` to the `result?` type after `relinked_chunks: number;`, and after `console.log(\`  Relinked:       ${r.relinked_chunks}\`);`:

```ts
    if ((r.deferred?.length ?? 0) > 0) {
      console.log(`  ${yellow}Deferred:       ${r.deferred!.length} (embedding failed; retried every 30 s while the KG daemon runs)${reset}`);
    }
```

- [ ] **Step 5: Run, see it pass**

Run: `npx tsx scripts/sync-visible-test.ts D` → `0 failed`. Run: `npx tsx scripts/sync-base-test.ts E` → exit 0 (TR2's conflict-hook text, unchanged). Run: `npx tsc --noEmit -p .` → exit 0 (V3's files excepted while V3 is open).

- [ ] **Step 6: Marker**

`touch /tmp/kg-tr3/V4.done`

---

### Task V5: the daemon wiring and the end-to-end proof

Spec 6 ("the next daemon start re-queues those chunks"), R8 ("retried at most once per 30 s (today's cooldown, kept for mutating calls too)"), 9 item 3's done criterion; index decisions 2, 13.

**Files:**
- Modify: `src/daemon.ts`
- Create: `scripts/sync-visible-daemon-test.ts`

**Depends on:** V2, V4 (same lane), V3 (`DeferredRetry`, `ImportResult.deferred`). Step 1 may be written before the wait.

- [ ] **Step 1: Write the daemon test**

Create `scripts/sync-visible-daemon-test.ts`:

```ts
#!/usr/bin/env npx tsx
/**
 * Team readiness 6 through a real daemon (task V5). Needs `npm run build`.
 * A temp project, a temp daemon from dist/ with the fake Ollama, HOME and KG_SESSIONS_DIR in temp folders.
 * A forced export failure (sync/chunks read-only) shows up in the status file, in the next prompt's hook
 * output and in `kg sync status`; it survives a daemon stop; the next start writes the chunk and clears it.
 */
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, readdirSync, realpathSync, chmodSync } from 'fs';
import { join, dirname } from 'path';
import { tmpdir } from 'os';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { startTempDaemon, type TempDaemon } from './fixtures/pr-daemon.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(fn: () => T | Promise<T>, ok: (v: T) => boolean, ms = 8000): Promise<T> {
  const end = Date.now() + ms;
  let v = await fn();
  while (!ok(v) && Date.now() < end) { await sleep(100); v = await fn(); }
  return v;
}
const readJson = (p: string): any => { try { return JSON.parse(readFileSync(p, 'utf-8')); } catch { return null; } };

async function main(): Promise<void> {
  console.error('🧪 Sync visible daemon test');
  if (process.getuid?.() === 0) {
    console.error('  ⏭️  running as root: chmod cannot force a write failure, skipped');
    console.error('\n📊 Results: 0 passed, 0 failed\n');
    process.exit(0);
  }
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'kg-vis-daemon-')));
  const home = join(root, 'home');
  process.env.HOME = home;
  process.env.KG_SESSIONS_DIR = join(root, 'sessions');
  mkdirSync(home, { recursive: true });
  const cfg = (id: string) => JSON.stringify({ version: 2, project_id: id, project_name: id, kg_format: 1, created_at: '2026-12-10T00:00:00Z', daemon: { port_range_start: 0, idle_timeout_ms: 60000 }, overrides: {} }, null, 2) + '\n';
  const proj = join(root, 'proj');
  const kgDir = join(proj, '.knowledge-graph');
  const syncDir = join(kgDir, 'sync');
  const chunksDir = join(syncDir, 'chunks');
  const statusPath = join(syncDir, '.status.json');
  mkdirSync(chunksDir, { recursive: true });
  writeFileSync(join(kgDir, 'config.json'), cfg('vis-daemon'));
  // The prompt hook, installed in a separate folder and pointed at proj through CLAUDE_PROJECT_DIR.
  const hp = join(root, 'hooks');
  mkdirSync(join(hp, '.knowledge-graph'), { recursive: true });
  writeFileSync(join(hp, '.knowledge-graph', 'config.json'), cfg('vis-hooks'));
  const setup = spawnSync('bash', [join(ROOT, 'scripts', 'setup-hooks.sh')], { cwd: hp, encoding: 'utf-8', env: { ...process.env, HOME: home } });
  assert(setup.status === 0, 'setup-hooks.sh installs the prompt hook', setup.stderr);
  const hookContext = (): string => {
    const r = spawnSync('bash', [join(hp, '.claude', 'hooks', 'kg-sync-conflict-check.sh')], { cwd: proj, input: '{}', encoding: 'utf-8', env: { ...process.env, HOME: home, CLAUDE_PROJECT_DIR: proj } });
    try { return JSON.parse(r.stdout).hookSpecificOutput.additionalContext as string; } catch { return r.stdout ?? ''; }
  };
  const syncStatus = (): string => {
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, OLLAMA_URL: 'http://127.0.0.1:9' };
    delete env.CLAUDE_PROJECT_DIR;
    const r = spawnSync('npx', ['tsx', join(ROOT, 'src', 'cli.ts'), 'sync', 'status'], { cwd: proj, encoding: 'utf-8', env });
    return `${r.stdout ?? ''}${r.stderr ?? ''}`;
  };

  let d: TempDaemon | null = await startTempDaemon(proj);
  try {
    chmodSync(chunksDir, 0o555);
    const stored: any = await d.rpc('knowledge_store', {
      content: 'An export that fails must stay visible until it is written.',
      metadata: { summary: 'export failure check', keywords: ['export', 'failure'], domain: 'test', category: 'fact', importance: 'medium' },
    });
    assert(!!stored?.id, 'knowledge_store answers ok although its export will fail', JSON.stringify(stored).slice(0, 300));
    const st = await until(() => readJson(statusPath), (v) => (v?.export_failed?.length ?? 0) > 0);
    const sid: string = st?.export_failed?.[0]?.sync_id ?? '';
    assert(!!sid && /EACCES|permission/i.test(st?.export_failed?.[0]?.error ?? ''), 'status file: export_failed lists the chunk', JSON.stringify(st));
    const ctx = hookContext();
    assert(ctx.includes('KG sync problem: 1 chunk(s) not exported') && ctx.includes(sid.slice(0, 8)), "the next prompt's hook output shows it", ctx.slice(0, 800));
    const out = syncStatus();
    assert(out.includes('Not exported: 1 chunk(s)') && out.includes(sid.slice(0, 8)), 'kg sync status shows it', out.slice(-1200));

    await d.stop();
    d = null;
    await until(() => existsSync(join(kgDir, 'daemon.port')), (v) => !v);
    assert(readJson(statusPath)?.export_failed?.some((f: any) => f.sync_id === sid), 'the record survives the daemon stop', JSON.stringify(readJson(statusPath)));

    chmodSync(chunksDir, 0o755);
    d = await startTempDaemon(proj);
    const written = await until(() => readdirSync(chunksDir).includes(`${sid}.json`), (v) => v);
    assert(written, 'the next daemon start writes the re-queued chunk');
    const stillThere = await until(() => existsSync(statusPath), (v) => !v);
    assert(!stillThere, 'and the status file is gone', JSON.stringify(readJson(statusPath)));
    assert(!hookContext().includes('KG sync problem'), 'the hook is silent again');
  } catch (e) {
    console.error(`  💥 ${e instanceof Error ? e.stack : e}`); failed++;
  } finally {
    try { chmodSync(chunksDir, 0o755); } catch { /* gone */ }
    if (d) await d.stop();
    rmSync(root, { recursive: true, force: true });
  }
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
}
main().catch((e) => { console.error('Fatal error:', e); process.exit(1); });
```

If `knowledge_store` answers with another shape (check `handleStore`'s return in `src/tools/store.ts`), adapt only that assertion's field name.

- [ ] **Step 2: Wait for V3, build, run, see it fail**

`until [ -f /tmp/kg-tr3/V3.done ]; do sleep 30; done`, then the locked build (rule 6), then `npx tsx scripts/sync-visible-daemon-test.ts`.
Expected: FAIL at "the next daemon start writes the re-queued chunk" (no `requeueFailed` call at start yet). The earlier assertions already pass after V2 and V4 (the exporter reports the failure, the hook and CLI read the file).

- [ ] **Step 3: Implement in `src/daemon.ts`**

Import: change `import { importAllFlushed, importIfNewer, importPulled, resolveConflict } from './sync/import.js';` to `import { DeferredRetry, importAllFlushed, importIfNewer, importPulled, resolveConflict } from './sync/import.js';`.

Right before `// 3. Create auto-exporter for mutation-driven sync`, add:

```ts
  // R8: chunks an import deferred (embedding failed) are retried at most once per 30 s, for reads and writes
  // alike; an import that deferred counts as an attempt (index decision 2).
  const deferredRetry = new DeferredRetry();
  async function retryDeferredIfDue(where: string): Promise<void> {
    try {
      const r = await deferredRetry.runIfDue(syncDir, storage, embedder, linker, { writeGuard });
      if (r) fileLogger.info('sync', `${where}: deferred retry: ${r.new_chunks} new, ${r.updated_chunks} updated, ${r.deferred.length} still deferred`);
    } catch (e) {
      log('Sync deferred retry failed (non-fatal):', e);
    }
  }
```

In the `beforeWrite` callback, after `const r = await importIfNewer(...)`, add `deferredRetry.noteImport(r);`.

Right after the `createAutoExporter(...)` statement (after its closing `});`), add:

```ts
  // Spec 6: chunks a previous daemon could not export are still in the database; queue them again.
  try {
    const n = await autoExporter.requeueFailed();
    if (n > 0) fileLogger.warn('sync', `Re-queued ${n} chunk(s) a previous run could not export`);
  } catch (e) {
    log('Sync re-queue of failed exports failed (non-fatal):', e);
  }
```

In `runStartupDeltaImport`, after `const importResult = await importPulled(...)`, add `deferredRetry.noteImport(importResult);`.

In the startup block `void rpcMutex.runExclusive(async () => { ... await runStartupDeltaImport(); ...`, add `await retryDeferredIfDue('startup');` right after `await runStartupDeltaImport();` (inside the `try`).

In `autoImportIfStale`, inside `syncImportInFlight = (async () => { try { ... } ...`, the body today is: the `importPulled` call, `if (!importResult) return;`, a `log(...)`, a `fileLogger.info(...)` and the `blocked_chunks` warning `if`. Change it so the retry runs whether or not an import ran: right after the `importPulled` line add `deferredRetry.noteImport(importResult);`; replace `if (!importResult) return;` with `if (importResult) {` and close that brace after the `blocked_chunks` warning `if` (the `log`, `fileLogger.info` and warning lines stay exactly as they are, now inside the new block); after the closing brace add `await retryDeferredIfDue('auto-import');`.

In `case 'sync_import':`, after `const importResult = await importAllFlushed(...)`, add `deferredRetry.noteImport(importResult);`.

The shutdown path needs no change: `drainAndFlush` (V2) records the queue.

- [ ] **Step 4: Build and run, see it pass**

Locked build (rule 6), then:
`npx tsx scripts/sync-visible-daemon-test.ts` → `0 failed`.
`npx tsx scripts/sync-daemon-test.ts` → exit 0. `npx tsx scripts/daemon-integration-test.ts` → exit 0. `npx tsc --noEmit -p .` → exit 0.

- [ ] **Step 5: Marker**

`touch /tmp/kg-tr3/V5.done`
