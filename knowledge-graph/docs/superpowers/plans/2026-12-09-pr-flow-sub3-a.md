# PR flow sub-project 3, part a: the bead as Epic (approval column, bead tools, B2, B5, epic check, approve)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Index, lanes, file owners, rule index and assumptions: `docs/superpowers/plans/2026-12-09-pr-flow-sub3.md`. Spec: `docs/superpowers/specs/2026-12-09-ai-pr-flow-design.md` (cited "spec N.N"); rule B5: `docs/superpowers/specs/2026-12-09-kg-links-design.md` 6.1 (cited "links 6.1").

## Rules for every task (all three parts)

1. Load the skill `andrej-karpathy-skills:karpathy-guidelines` before writing code (avoid overcomplication, make surgical changes, state assumptions, define verifiable success criteria). Without a Skill tool, Read `~/.claude/plugins/cache/karpathy-skills/andrej-karpathy-skills/1.0.0/skills/karpathy-guidelines/SKILL.md`.
2. Work in `/Users/kiet.phi/Documents/AC_Project/upcoz-mobile/flutter_tools/knowledge-graph` (called REPO). Use absolute paths.
3. Consult gate: a PreToolUse hook blocks Edit/Write until the KG was consulted. Right before each edit cycle run, from REPO, UNPIPED (no `| head`, no `2>&1 |`; the hook reads the plain command): `kg query '<topic of the task>'`, and say in one line what it returned and whether it conflicts with the task.
4. Tests first. Write the test, run it, see it FAIL for the reason the task states, then implement, then see it PASS. Test style: the repo's `scripts/*-test.ts` (an `assert(condition, name, detail)` helper printing to stderr, `process.exit(failed > 0 ? 1 : 0)`), temporary folders from `mkdtempSync` + `realpathSync`, scratch git repositories (`scripts/fixtures/pr-git.ts`), never live data.
5. Type check with `npx tsc --noEmit -p .` (expected: no output, exit 0). It does not touch `dist/`.
6. `npm run build` wipes `dist/`. Run it only where a task says so, and only under the build lock:
   `until mkdir /tmp/kg-build.lock 2>/dev/null; do sleep 5; done; npm run build; rc=$?; rmdir /tmp/kg-build.lock; exit $rc`
7. Shared files take a lock around each edit (take it, re-read the file, edit, release):
   - `src/pr/cli.ts`: `until mkdir /tmp/kg-prcli.lock 2>/dev/null; do sleep 2; done` ... `rmdir /tmp/kg-prcli.lock`. New handlers go inside the `// <pr-commands>` block.
   - `src/cli.ts`: `until mkdir /tmp/kg-maincli.lock 2>/dev/null; do sleep 2; done` ... `rmdir /tmp/kg-maincli.lock`.
8. Lanes coordinate ONLY by marker files, never by messages. A task whose "Depends on" names other tasks starts with a wait such as
   `until [ -f /tmp/kg-sub3/A6.done ] && [ -f /tmp/kg-sub3/A7.done ]; do sleep 30; done` (one test per named task; run it in the foreground, repeat the call if the tool times out), and its last step is `mkdir -p /tmp/kg-sub3 && touch /tmp/kg-sub3/<TASK>.done`. Never edit a file another lane owns (the index lists the owner of every file).
9. Never `console.log` in `src/pr/`. Command output goes through `out()` / `err()` of `src/pr/cli.ts`; other `src/pr` modules return data and never print.
10. PR5 (no template literal in code): no string literal or regular expression in `src/pr/**/*.ts` may contain a template heading, line prefix, column header, status / verdict / severity word, none-text or template file name (`EPIC`, `OUTPUT`, `TODO`, `EVIDENCE`, `VALIDATION_PROMPT`, `VALIDATION`). Read them from the role files and `set.json`. `scripts/pr-no-literal-test.ts` enforces it; write code that passes it from the start. Canonical keys (`pass`, `fail`, `not_proven`, `needs_review`, `requirements`, ...) and the tool's own fixed forms (`Diff hash:`, `Bead:`, `Approved:`, `- Gate bypassed `) are allowed.
11. No commit, no `bash install.sh`, no deploy: the coordinator does those. Never read or write `/Users/kiet.phi/Documents/AC_Project/upcoz-mobile/.knowledge-graph` (the owner's live KG). Tests use temp folders only.
12. Every new `src/pr/*.ts` file must be listed in `docs/architect/M10-pr-packet/module.yaml` `owns` (task C4 writes the planned list early; if you add a file it does not name, add it there).
13. A task is done when its "Done when" line holds; report the exact command output that shows it.
14. Line numbers below are as of commit 1ecf6a2 and drift as tasks land: find each spot by the quoted text, not by the number.

---

### Task A1: The `issue_approval` column (M07: types, interface, KuzuDB, SurrealDB)

Spec 3.2 (M07 row), 8.4. One new chunk column holding `{by, at, content_sha256}` as JSON, `''` when not approved, handled wherever `attachment_refs` is (the most recent column added the same way).

**Files:**
- Modify: `src/types.ts` (interface `StoredChunk`, after `attachment_refs: string[];` about line 111)
- Modify: `src/storage/interface.ts:9` (`createChunk` signature)
- Modify: `src/storage/kuzu.ts` (schema about :178, migration about :207, `createChunk` about :284-340, the re-insert of `updateChunk` about :400, the `SET` clauses about :511, the two vector projections about :790 and :848, `rowToChunk` about :1024, `flatRowToChunk` about :1057)
- Modify: `src/storage/surreal.ts` (field definitions about :117, `createChunk` about :180-245, the update field list about :277, `rowToChunk` about :729)
- Create: `scripts/issue-approval-test.ts`

**Depends on:** nothing. **Parallel:** lane `server` (A1 -> A2 -> A3 -> A4); runs beside every other lane.

- [ ] **Step 1: Write the failing test** `scripts/issue-approval-test.ts`

```ts
#!/usr/bin/env npx tsx
/**
 * The approved mark on a bead (PR spec 8.2, 8.4, 14.4), server side. Temp KuzuDB, fake
 * embedder, no Ollama, no daemon.
 *   Part A (task A1): the issue_approval column round-trips through create, update and the
 *     delete-and-recreate path of a re-embed.
 *   Part B (task A2): the sync file carries it (new, updated, metadata-only import).
 *   Part C (task A3): issue_create source, the 20,000 cap, MAX_EMBED_CHARS.
 *   Part D (task A4): issue_approve, approval in issue_show / issue_list, void after an edit.
 */
import { mkdtempSync, rmSync, realpathSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { createStorage, type IStorage } from '../src/storage/interface.js';
import { EMBEDDING_DIMENSIONS } from '../src/types.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const ZERO = new Array(EMBEDDING_DIMENSIONS).fill(0);
const ONE = ZERO.map((_, i) => (i === 0 ? 1 : 0));
const APPROVAL = JSON.stringify({ by: 'Kiet', at: '2026-12-09T03:10:00Z', content_sha256: 'a'.repeat(64) });

function issueChunk(id: string, extra: Record<string, unknown> = {}) {
  return {
    id, sync_id: `sync-${id}`, content: `Title ${id}\n\nbody ${id}`, summary: `Title ${id}`,
    embedding: ONE, source: 'prompt', category: 'issue', domain: 'issues', importance: 'medium',
    layer: 'core-knowledge', keywords: ['issue'], entities: [], tags: [], version: 1,
    confidence: 0.5, validation_count: 0, refutation_count: 0, last_validated_at: '',
    lifecycle: 'active', access_count: 0,
    issue_ref: `kg-${id}`, issue_status: 'open', issue_priority: 'p2', blocked_by: [],
    ...extra,
  } as any;
}

async function withStorage(prefix: string, fn: (s: IStorage, dir: string) => Promise<void>): Promise<void> {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  const storage = await createStorage('kuzu', join(dir, 'data', 'knowledge'));
  try { await fn(storage, dir); } finally { await storage.close(); rmSync(dir, { recursive: true, force: true }); }
}

async function partA(): Promise<void> {
  console.error('\n📋 Part A: the issue_approval column (task A1)');
  await withStorage('kg-approval-a-', async (s) => {
    await s.createChunk(issueChunk('a1'));
    assert((await s.getChunk('a1'))?.issue_approval === '', 'a new chunk without approval reads as empty string');
    await s.updateChunk('a1', { issue_approval: APPROVAL });
    assert((await s.getChunk('a1'))?.issue_approval === APPROVAL, 'updateChunk SET stores the approval');
    await s.updateChunk('a1', { embedding: ONE.map(x => x * 0.5), content: 'Title a1\n\nedited' });
    assert((await s.getChunk('a1'))?.issue_approval === APPROVAL, 'the delete-and-recreate path of a re-embed keeps the approval');
    await s.createChunk(issueChunk('a2', { issue_approval: APPROVAL }));
    assert((await s.getChunk('a2'))?.issue_approval === APPROVAL, 'createChunk stores a given approval');
    const listed = (await s.listChunks({ category: 'issue' }, 100)).find(c => c.id === 'a2');
    assert(listed?.issue_approval === APPROVAL, 'listChunks maps the column');
    const hit = (await s.vectorSearchUnfiltered(ONE, 5)).find(r => r.chunk.id === 'a2');
    assert(hit?.chunk.issue_approval === APPROVAL, 'vector search maps the column');
  });
}

await partA();
// PART-B
// PART-C
// PART-D
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx tsx scripts/issue-approval-test.ts`
Expected: `❌ a new chunk without approval reads as empty string` (the column does not exist; `issue_approval` is `undefined`), then a Kuzu error on `updateChunk` ("Cannot find property issue_approval") or more ❌ lines.

- [ ] **Step 3: Implement**

`src/types.ts`, after `attachment_refs: string[];` inside `StoredChunk`:

```ts
  // === Approved mark of a bead (PR spec 8.4) ===
  // JSON `{by, at, content_sha256}` written only by the daemon method issue_approve; '' when not
  // approved. Synced like blocked_by. Valid only while content_sha256 equals the SHA-256 of `content`.
  issue_approval: string;
```

`src/storage/interface.ts:9`: add `'issue_approval'` to BOTH the `Omit<...>` list and the `Partial<Pick<...>>` list of `createChunk`, right after `'attachment_refs'`. The line becomes:

```ts
  createChunk(chunk: Omit<StoredChunk, 'created_at' | 'updated_at' | 'issue_ref' | 'issue_status' | 'issue_priority' | 'blocked_by' | 'attachment_refs' | 'issue_approval'> & Partial<Pick<StoredChunk, 'created_at' | 'updated_at' | 'issue_ref' | 'issue_status' | 'issue_priority' | 'blocked_by' | 'attachment_refs' | 'issue_approval'>>): Promise<string>;
```

Make the same two-list change to the `createChunk` signatures in `src/storage/kuzu.ts` (about :284) and `src/storage/surreal.ts` (about :180).

`src/storage/kuzu.ts`:

1. Schema, after `attachment_refs STRING[],`: `        issue_approval STRING DEFAULT '',`
2. Migrations, after `await this.run("ALTER TABLE Chunk ADD attachment_refs STRING[]");`:
   ```ts
       // Migration: approved mark of a bead (PR spec 8.4) — JSON {by, at, content_sha256}, '' = none
       await this.run("ALTER TABLE Chunk ADD issue_approval STRING DEFAULT ''");
   ```
3. `createChunk`: in the `CREATE (c:Chunk {...})` text add `issue_approval: $issue_approval,` after `attachment_refs: $attachment_refs,`, and in the params object add `issue_approval: chunk.issue_approval ?? '',` after `attachment_refs: chunk.attachment_refs ?? [],`.
4. The re-insert inside `updateChunk` (the `await this.createChunk({ id: merged.id, ...` call): add `issue_approval: merged.issue_approval,` after `attachment_refs: merged.attachment_refs,`.
5. The `SET` clauses of `updateChunk`, after the `attachment_refs` block:
   ```ts
         if (updates.issue_approval !== undefined) {
           setClauses.push('c.issue_approval = $issue_approval');
           params.issue_approval = updates.issue_approval;
         }
   ```
6. Both vector projections (the two `node.attachment_refs AS attachment_refs,` lines): add `node.issue_approval AS issue_approval,` right after each.
7. `rowToChunk`, after the `attachment_refs:` line: `      issue_approval: (row['c.issue_approval'] ?? row['related.issue_approval'] ?? '') as string,`
8. `flatRowToChunk`, after the `attachment_refs:` line: `      issue_approval: (row['issue_approval'] ?? '') as string,`

`src/storage/surreal.ts`:

1. After the two `attachment_refs` `DEFINE FIELD` lines:
   ```ts
       // Approved mark of a bead (PR spec 8.4) — JSON {by, at, content_sha256}, '' = none
       await db.query(`DEFINE FIELD IF NOT EXISTS issue_approval ON chunk TYPE string DEFAULT ''`);
   ```
2. `createChunk`: in the `CONTENT {...}` text change the last line `attachment_refs: $attachment_refs` to `attachment_refs: $attachment_refs,` followed by a new line `        issue_approval: $issue_approval`; in the params add `issue_approval: chunk.issue_approval ?? '',` after `attachment_refs: chunk.attachment_refs ?? [],`.
3. The update field list: add `['issue_approval', 'issue_approval'],` after `['attachment_refs', 'attachment_refs'],`.
4. `rowToChunk`, after the `attachment_refs:` line: `      issue_approval: (row.issue_approval ?? '') as string,`

Then run `npx tsc --noEmit -p .`. Every object literal typed `StoredChunk` that tsc now flags gets `issue_approval: ''` (expected: none outside the mappers edited above; `createChunk` callers are covered by the `Omit`).

- [ ] **Step 4: Run the tests and see them pass**

Run: `npx tsx scripts/issue-approval-test.ts` — expected: 6 ✅, `📊 Results: 6 passed, 0 failed`, exit 0.
Run: `npx tsc --noEmit -p .` — expected: no output, exit 0.
Run: `npx tsx scripts/issue-ghost-test.ts` — expected: Part A all ✅ (its helper chunks carry no `issue_approval` and must still load; Part B may report it needs a build or Ollama, which is not this task's concern).

- [ ] **Step 5: Mark done** — `mkdir -p /tmp/kg-sub3 && touch /tmp/kg-sub3/A1.done`

**Done when:** `issue-approval-test.ts` Part A is 6/6, `tsc` is clean, and `issue-ghost-test.ts` Part A is green.

---

### Task A2: The sync file carries `issue_approval` (M06: format, export, three import paths, `hasMetadataChanged`)

Spec 3.2 (M06 row), 8.4, 14.4 ("the approval is in the sync file and survives an import on a second database"). An approval made on another machine leaves the content unchanged, so it arrives by the metadata-only path; without the `hasMetadataChanged` line it is never imported.

**Files:**
- Modify: `src/sync/format.ts` (interface `SyncChunkFile`, after `attachment_refs?: string[];` about line 39)
- Modify: `src/sync/export.ts` (`exportChunk`, after `attachment_refs: chunk.attachment_refs,` about line 55)
- Modify: `src/sync/import.ts` (`importNewChunk` about :504, `importUpdatedChunk` about :578, `importMetadataUpdate` about :615, `hasMetadataChanged` about :625-650)
- Modify: `scripts/issue-approval-test.ts` (replace the line `// PART-B`)

**Depends on:** A1. **Parallel:** lane `server`.

- [ ] **Step 1: Write the failing test.** Add these imports at the top of `scripts/issue-approval-test.ts`:

```ts
import { exportChunkToFile } from '../src/sync/export.js';
import { importAll } from '../src/sync/import.js';
```

and replace the line `// PART-B` with:

```ts
async function partB(): Promise<void> {
  console.error('\n📋 Part B: the sync file carries the approval (task A2)');
  const syncRoot = realpathSync(mkdtempSync(join(tmpdir(), 'kg-approval-b-sync-')));
  const syncDir = join(syncRoot, 'sync');
  const embedder = { embed: async () => ONE, embedBatch: async (t: string[]) => t.map(() => ONE) } as any;
  const linker = { relinkChunk: async () => [], autoLink: async () => [] } as any;
  try {
    // machine A: an approved bead is exported (file name = sync_id, src/sync/export.ts:116-122)
    await withStorage('kg-approval-b-a-', async (a) => {
      await a.createChunk(issueChunk('b1', { issue_approval: APPROVAL }));
      await exportChunkToFile((await a.getChunk('b1'))!, syncDir);
    });
    const file = join(syncDir, 'chunks', 'sync-b1.json');
    const exported = JSON.parse(readFileSync(file, 'utf-8'));
    assert(exported.issue_approval === APPROVAL, 'export writes issue_approval into the sync file');

    await withStorage('kg-approval-b-b-', async (b) => {
      // machine B: a new chunk imports with its approval
      await importAll(syncDir, b, embedder, linker, {} as any);
      assert((await b.findChunkBySyncId('sync-b1'))?.issue_approval === APPROVAL, 'a new chunk imports its approval');

      // an approval made later on machine A (content unchanged) arrives by the metadata-only path
      const later = JSON.stringify({ by: 'Other', at: '2026-12-10T00:00:00Z', content_sha256: 'b'.repeat(64) });
      writeFileSync(file, JSON.stringify({ ...exported, issue_approval: later }, null, 2));
      await importAll(syncDir, b, embedder, linker, {} as any);
      assert((await b.findChunkBySyncId('sync-b1'))?.issue_approval === later, 'a changed approval with unchanged content is imported (hasMetadataChanged)');

      // a content change imports the remote approval too (here: none)
      writeFileSync(file, JSON.stringify({ ...exported, content: 'Title b1\n\nedited remotely', content_hash: '', issue_approval: '' }, null, 2));
      await importAll(syncDir, b, embedder, linker, {} as any);
      const upd = await b.findChunkBySyncId('sync-b1');
      assert(upd?.content === 'Title b1\n\nedited remotely' && upd.issue_approval === '', 'the updated-content path takes the remote approval');
    });
  } finally { rmSync(syncRoot, { recursive: true, force: true }); }
}

await partB();
```

`importAll` without a `manifest.json` logs "treating as initial import" and goes on (`src/sync/import.ts:155-158`), and recomputes `content_hash` from content when the field is empty (CLAUDE.md, "Import gate"), so the third case goes through `importUpdatedChunk`. If the linker stub lacks a method `importAll` calls, add it as `async () => []`.

- [ ] **Step 2: Run it and see it fail**

Run: `npx tsx scripts/issue-approval-test.ts`
Expected: Part A green; Part B `❌ export writes issue_approval into the sync file` (the field is dropped by `exportChunk`), and the import cases fail.

- [ ] **Step 3: Implement**

`src/sync/format.ts`, inside `SyncChunkFile` after `attachment_refs?: string[];`:

```ts
  // Approved mark of a bead (PR spec 8.4): JSON {by, at, content_sha256}, '' = none. MUST be
  // listed here or it is dropped on export, and an approval never reaches the team.
  issue_approval?: string;
```

`src/sync/export.ts`, in `exportChunk` after `attachment_refs: chunk.attachment_refs,`:

```ts
    // Approved mark of a bead — carried like blocked_by (PR spec 8.4).
    issue_approval: chunk.issue_approval,
```

`src/sync/import.ts`:

1. `importNewChunk`, after `attachment_refs: remote.attachment_refs ?? [],`: `    issue_approval: remote.issue_approval ?? '',`
2. `importUpdatedChunk`, after its `attachment_refs: unionAttachmentRefs(localAttachmentRefs, remote.attachment_refs),` line: `    issue_approval: remote.issue_approval ?? '',`
3. `importMetadataUpdate`, after its `attachment_refs: unionAttachmentRefs(...)` line: `    issue_approval: remote.issue_approval ?? '',`
4. `hasMetadataChanged`: add `issue_approval?: string;` to the `local` parameter's type (after `attachment_refs?: string[];`), and after the `blocked_by` comparison line:
   ```ts
     // Approved mark (PR spec 8.4): an approval made elsewhere leaves the content unchanged
     if ((local.issue_approval ?? '') !== (remote.issue_approval ?? '')) return true;
   ```

- [ ] **Step 4: Run the tests and see them pass**

Run: `npx tsx scripts/issue-approval-test.ts` — expected: `📊 Results: 10 passed, 0 failed`.
Run: `npx tsc --noEmit -p .` — expected: clean.
Run: `npx tsx scripts/sync-gate-test.ts && npx tsx scripts/sync-dataloss-test.ts` — expected: both exit 0.

- [ ] **Step 5: Mark done** — `mkdir -p /tmp/kg-sub3 && touch /tmp/kg-sub3/A2.done`

**Done when:** Parts A and B are green (10/10) and both sync tests still pass.

---

### Task A3: `issue_create` takes `source`; the 20,000-character cap; `MAX_EMBED_CHARS`

Spec 8.1, 8.2 (`issue_create` plus `source`), 8.3 (cap 20,000 in the two tool schemas; `embed` and `embedBatch` cut their input to the first 5,000 characters), 3.2 (M01, M04, M05 rows), 14.4 ("a 12,000-character description is stored whole, its sync file round-trips to a second database, the embedder receives exactly the first 5,000 characters (a recording embedder) ...; the tool schemas refuse 20,001 characters").

**Files:**
- Modify: `src/engine/embedder.ts` (one exported constant; `embed` about :71; `embedBatch` about :181)
- Modify: `src/client.ts` (two exported names after the imports; the `issue_create` and `issue_update` schemas about :806 and :824)
- Modify: `src/tools/issue.ts` (`handleIssueCreate` args about :228, its `metadata` about :256)
- Modify: `src/daemon.ts` (`case 'issue_create':` about :742)
- Modify: `scripts/issue-approval-test.ts` (replace `// PART-C`)

**Depends on:** A2 (same test file). **Parallel:** lane `server`.

- [ ] **Step 1: Write the failing test.** Add imports at the top of `scripts/issue-approval-test.ts`:

```ts
import { Embedder, MAX_EMBED_CHARS } from '../src/engine/embedder.js';
import { ISSUE_DESCRIPTION_MAX, issueDescriptionSchema } from '../src/client.js';
import { handleIssueCreate } from '../src/tools/issue.js';
```

and replace `// PART-C` with:

```ts
async function partC(): Promise<void> {
  console.error('\n📋 Part C: source, the 20,000 cap, MAX_EMBED_CHARS (task A3)');
  assert(MAX_EMBED_CHARS === 5000, 'MAX_EMBED_CHARS is 5,000');
  assert(ISSUE_DESCRIPTION_MAX === 20000, 'the bead description cap is 20,000');
  assert(issueDescriptionSchema.safeParse('x'.repeat(20000)).success, 'the schema accepts 20,000 characters');
  assert(!issueDescriptionSchema.safeParse('x'.repeat(20001)).success, 'the schema refuses 20,001 characters');

  // a recording fetch stands in for Ollama (/api/embed, body {model, input}): the embedder must send at most MAX_EMBED_CHARS
  const sent: unknown[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (_url: unknown, init?: { body?: string }) => {
    const body = JSON.parse(String(init?.body ?? '{}'));
    sent.push(body.input);
    const n = Array.isArray(body.input) ? body.input.length : 1;
    return new Response(JSON.stringify({ embeddings: Array.from({ length: n }, () => ONE) }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  try {
    const e = new Embedder('http://127.0.0.1:1', 'bge-m3', 10);
    const long = 'a'.repeat(4990) + 'BOUNDARY' + 'z'.repeat(7002); // 12,000 characters
    await e.embed(long);
    assert(sent[0] === long.slice(0, 5000), 'embed sends exactly the first 5,000 characters', `sent ${String(sent[0]).length}`);
    await e.embedBatch([long + 'x', 'short']);
    const batch = sent[1] as string[];
    assert(Array.isArray(batch) && batch[0] === (long + 'x').slice(0, 5000) && batch[1] === 'short', 'embedBatch cuts each input to 5,000 characters');

    await withStorage('kg-approval-c-', async (s) => {
      const r = await handleIssueCreate(s, e, { relinkChunk: async () => [], autoLink: async () => [] } as any,
        { title: 'Long Epic', description: long, source: 'https://tracker.example/FT-1' }, 'kg');
      const c = await s.getChunk(r.id);
      assert(c?.content === `Long Epic\n\n${long}`, 'a 12,000-character description is stored whole');
      assert(c?.source === 'https://tracker.example/FT-1', 'issue_create stores source');
    });
  } finally { globalThis.fetch = realFetch; }
}

await partC();
```

If `handleIssueCreate` calls a linker method the stub lacks (read `src/tools/store.ts` `handleStore` for `linker.`), add it to the stub as `async () => []`. The round trip of a long description through the sync file is the same code path as Part B (content is a plain JSON string, spec 8.3), so it needs no case of its own.

- [ ] **Step 2: Run it and see it fail**

Run: `npx tsx scripts/issue-approval-test.ts`
Expected: a load error: `MAX_EMBED_CHARS` / `ISSUE_DESCRIPTION_MAX` / `issueDescriptionSchema` are not exported.

- [ ] **Step 3: Implement**

`src/engine/embedder.ts`, above the class:

```ts
/**
 * The longest text sent to Ollama (PR spec 8.3). Every embedding path passes embed or
 * embedBatch (store, the backward scan of issue_create, query, sync re-embed), so one cut
 * here keeps all paths equal. A bead may hold 20,000 characters; it is found by its first 5,000.
 */
export const MAX_EMBED_CHARS = 5000;
```

First statement of `async embed(text: string)`: `    text = text.slice(0, MAX_EMBED_CHARS);`
First statement of `async embedBatch(texts: string[])`: `    texts = texts.map(t => t.slice(0, MAX_EMBED_CHARS));`

`src/client.ts`, after the imports:

```ts
/** A bead's description cap (PR spec 8.3): an Epic of any realistic length; a guard against a pasted document. */
export const ISSUE_DESCRIPTION_MAX = 20000;
export const issueDescriptionSchema = z.string().max(ISSUE_DESCRIPTION_MAX);
```

In the `issue_create` schema replace `description: z.string().max(5000).optional().describe('Full issue detail: repro, root cause, scope'),` with:

```ts
      description: issueDescriptionSchema.optional().describe('Full issue detail: repro, root cause, scope; an Epic in its template shape (up to 20,000 characters)'),
      source: z.string().max(500).optional().describe('Where the issue came from: a ticket address, or "prompt"'),
```

In the `issue_update` schema replace `description: z.string().max(5000).optional().describe('New description (replaces the old one; empty string clears it)'),` with:

```ts
      description: issueDescriptionSchema.optional().describe('New description (replaces the old one; empty string clears it; up to 20,000 characters)'),
```

`src/tools/issue.ts`, `handleIssueCreate`: add `source?: string;` to the `args` type (after `keywords?: string[];`), and in `metadata`, after `importance: priorityToImportance(priority),`:

```ts
    ...(args.source?.trim() ? { source: args.source.trim() } : {}),
```

`src/daemon.ts`, `case 'issue_create':`, in the args object after `keywords: params.keywords,`: `              source: params.source,`

- [ ] **Step 4: Run the tests and see them pass**

Run: `npx tsx scripts/issue-approval-test.ts` — expected: `📊 Results: 18 passed, 0 failed`.
Run: `npx tsc --noEmit -p .` — expected: clean.
Run: `npx tsx scripts/embed-retry-test.ts && npx tsx scripts/envelope-test.ts` — expected: both exit 0.

- [ ] **Step 5: Mark done** — `mkdir -p /tmp/kg-sub3 && touch /tmp/kg-sub3/A3.done`

**Done when:** 18/18, `tsc` clean, the two neighbour tests pass.

---

### Task A4: `issue_approve` (daemon method, not an MCP tool); the approval in `issue_show` and `issue_list`

Spec 8.2 (`issue_show`, `issue_list` return `approval: {by, at, valid}`; `issue_approve` deliberately not an MCP tool), 8.4 (written only by `issue_approve {issue_ref, by, expected_version}`, which stores the time and the SHA-256 of the current content; valid only while that hash equals the current content's), 3.2 (M02: `src/daemon.ts` routes `issue_approve`), 14.4 ("`issue_approve` stores name, time and hash, and `issue_show` reports it valid; an edit of the description makes it report void, with no call that clears it").

`issue_show` also returns the bead's `source`, and the approval carries its `content_sha256`: `src/pr/bead.ts` reads a bead through the daemon (task A5), and the Epic footer of the hand-over (task C1) prints the source and the approved content hash (spec 8.6). An approval does not raise the bead's version: it is not a content change, and a packet records the version it was written against (spec 8.5).

**Files:**
- Modify: `src/tools/issue.ts` (import `createHash`; new `IssueApproval`, `parseApproval`, `approvalView`, `handleIssueApprove`; `toIssueSummary` about :606; `handleIssueShow` about :419)
- Modify: `src/daemon.ts` (import; a new `case 'issue_approve':` after `case 'issue_update':`)
- Modify: `scripts/issue-approval-test.ts` (replace `// PART-D`)

**Depends on:** A3. **Parallel:** lane `server`.

- [ ] **Step 1: Write the failing test.** Replace the import of `handleIssueCreate` in `scripts/issue-approval-test.ts` with:

```ts
import { handleIssueCreate, handleIssueApprove, handleIssueShow, handleIssueList, handleIssueUpdate } from '../src/tools/issue.js';
import { createHash } from 'crypto';
```

and replace `// PART-D` with:

```ts
async function partD(): Promise<void> {
  console.error('\n📋 Part D: issue_approve, approval in issue_show / issue_list (task A4)');
  const embedder = { embed: async () => ONE } as any;
  const linker = { relinkChunk: async () => [], autoLink: async () => [] } as any;
  await withStorage('kg-approval-d-', async (s) => {
    const created = await handleIssueCreate(s, embedder, linker, { title: 'Epic', description: '# Problem\nSlow.', source: 'prompt' }, 'kg');
    const ref = created.issue_ref;
    let show = await handleIssueShow(s, { issue_ref: ref });
    assert(show.issue.approval === null, 'issue_show: approval is null before approval');
    assert(show.issue.source === 'prompt', 'issue_show returns source');

    let err = '';
    try { await handleIssueApprove(s, { issue_ref: ref, by: 'Kiet', expected_version: 99 }); } catch (e) { err = (e as Error).message; }
    assert(/Version conflict/.test(err), 'issue_approve with a stale expected_version is refused', err);
    err = '';
    try { await handleIssueApprove(s, { issue_ref: ref, by: '  ' }); } catch (e) { err = (e as Error).message; }
    assert(/requires by/.test(err), 'issue_approve needs a name', err);

    const before = await s.getChunk(created.id);
    const r = await handleIssueApprove(s, { issue_ref: ref, by: 'Kiet', expected_version: before!.version });
    const sha = createHash('sha256').update(before!.content).digest('hex');
    assert(r.approval.by === 'Kiet' && r.approval.content_sha256 === sha && /^\d{4}-\d\d-\d\dT/.test(r.approval.at), 'issue_approve stores name, time and the content hash');
    assert((await s.getChunk(created.id))!.version === before!.version, 'an approval does not raise the version');
    show = await handleIssueShow(s, { issue_ref: ref });
    assert(show.issue.approval?.valid === true && show.issue.approval.by === 'Kiet' && show.issue.approval.content_sha256 === sha, 'issue_show reports the approval valid');
    const listed = (await handleIssueList(s, {})).find(i => i.issue_ref === ref);
    assert(listed?.approval?.valid === true, 'issue_list returns the approval');

    await handleIssueUpdate(s, { issue_ref: ref, description: '# Problem\nSlow and edited.' }, embedder);
    show = await handleIssueShow(s, { issue_ref: ref });
    assert(show.issue.approval?.valid === false && show.issue.approval.by === 'Kiet', 'an edit of the description voids it, with no call that clears it');

    err = '';
    try { await handleIssueApprove(s, { issue_ref: 'kg-nope', by: 'Kiet' }); } catch (e) { err = (e as Error).message; }
    assert(/not found/i.test(err), 'issue_approve on an unknown ref: not found', err);
  });
  const repo = new URL('..', import.meta.url).pathname;
  assert(!readFileSync(join(repo, 'src', 'client.ts'), 'utf-8').includes("'issue_approve'"), 'issue_approve is not registered as an MCP tool');
  assert(readFileSync(join(repo, 'src', 'daemon.ts'), 'utf-8').includes("case 'issue_approve':"), 'the daemon routes issue_approve');
}

await partD();
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx tsx scripts/issue-approval-test.ts`
Expected: a load error: `handleIssueApprove` is not exported (Parts A-C were green before).

- [ ] **Step 3: Implement**

`src/tools/issue.ts`: add `import { createHash } from 'crypto';` to the imports, then above `findByRef`:

```ts
// ============================================================
// The approved mark of a bead (PR spec 8.4)
// ============================================================

export interface IssueApproval { by: string; at: string; content_sha256: string }

/** The stored JSON, or null when empty or unreadable (an unreadable mark approves nothing). */
export function parseApproval(raw: string | undefined): IssueApproval | null {
  if (!raw) return null;
  try {
    const a = JSON.parse(raw) as Partial<IssueApproval>;
    return typeof a.by === 'string' && typeof a.at === 'string' && typeof a.content_sha256 === 'string'
      ? { by: a.by, at: a.at, content_sha256: a.content_sha256 } : null;
  } catch { return null; }
}

/** Valid only while the approved hash equals the hash of the current content: any edit voids it. */
export function approvalView(c: StoredChunk): (IssueApproval & { valid: boolean }) | null {
  const a = parseApproval(c.issue_approval);
  if (!a) return null;
  return { ...a, valid: a.content_sha256 === createHash('sha256').update(c.content).digest('hex') };
}

/**
 * Daemon method only (never an MCP tool, spec 8.2): reached through `kg pr approve`, which
 * refuses a non-terminal stdin and runs the role check first. Does not raise the version.
 */
export async function handleIssueApprove(
  storage: IStorage,
  args: { issue_ref: string; by: string; expected_version?: number },
): Promise<{ issue_ref: string; id: string; approval: IssueApproval }> {
  const issue = await findByRef(storage, args.issue_ref);
  if (!issue) throw new Error(`Issue not found: ${args.issue_ref}`);
  if (args.expected_version !== undefined && args.expected_version !== issue.version) {
    throw new Error(`Version conflict for ${args.issue_ref}: expected ${args.expected_version}, current ${issue.version}. Re-read and retry.`);
  }
  const by = (args.by ?? '').trim();
  if (!by) throw new Error('issue_approve requires by (the name of the person approving)');
  const approval: IssueApproval = { by, at: new Date().toISOString(), content_sha256: createHash('sha256').update(issue.content).digest('hex') };
  await storage.updateChunk(issue.id, { issue_approval: JSON.stringify(approval) });
  log('Approved issue:', args.issue_ref, `by ${by}`);
  return { issue_ref: args.issue_ref, id: issue.id, approval };
}
```

`toIssueSummary` gains one field, after `updated_at: c.updated_at,`:

```ts
    approval: approvalView(c),
```

`handleIssueShow`: change the return type's `issue:` member to `ReturnType<typeof toIssueSummary> & { content: string; source: string };` and the returned value's `issue` to `{ ...toIssueSummary(issue), content: issue.content, source: issue.source ?? '' }`.

`src/daemon.ts`: add `handleIssueApprove` to the existing import from `./tools/issue.js`, then after the whole `case 'issue_update': { ... }` block:

```ts
        // Approved mark of a bead (PR spec 8.4): daemon method only, never an MCP tool.
        case 'issue_approve': {
          const iaResult = await handleIssueApprove(storage, {
            issue_ref: params.issue_ref,
            by: params.by,
            expected_version: params.expected_version,
          });
          scheduleCacheRegen();
          autoExporter.queueChunkExport(iaResult.id); // the team's copy carries the approval
          result = iaResult;
          break;
        }
```

- [ ] **Step 4: Run the tests and see them pass**

Run: `npx tsx scripts/issue-approval-test.ts` — expected: `📊 Results: 30 passed, 0 failed`.
Run: `npx tsc --noEmit -p .` — expected: clean.
Run: `npx tsx scripts/issue-ghost-test.ts` — expected: Part A green.

- [ ] **Step 5: Mark done** — `mkdir -p /tmp/kg-sub3 && touch /tmp/kg-sub3/A4.done`

**Done when:** all four parts green (30/30), `tsc` clean.

---

### Task A5: `src/pr/bead.ts`: read the approval; approve through the daemon; wait for the sync file

Spec 4.1 (bead read; `kg pr approve` reports success only after the bead's sync file shows the new approval, polling up to 30 s), 8.4. The read path of sub-project 2 stays; `BeadRead` gains `approval`. The approve call is a plain function here; task A9 wires the command.

**Files:**
- Modify: `src/pr/bead.ts`
- Modify: `scripts/pr-bead-test.ts` (insert before the final `console.error(\`\n📊 Results` line)

**Depends on:** nothing. The daemon is faked; the field names are the contract task A4 builds: `issue_show.result.issue.approval = {by, at, content_sha256, valid} | null`, `issue_show.result.issue.source`, method `issue_approve {issue_ref, by, expected_version, client_session_id}` returning `{issue_ref, id, approval}`. **Parallel:** lane `bead` (A5 -> A6 -> A7 -> A8 -> A9).

- [ ] **Step 1: Write the failing test.** In `scripts/pr-bead-test.ts`, extend the import from `../src/pr/bead.js` with `approvalValid, approvalLabel, approveBead, waitForSyncApproval, readBeadFromSync`, make sure `realpathSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync` (fs), `tmpdir` (os), `join` (path), `createHash` (crypto) and `createServer, type Server` (http) are imported, then insert before the final results line:

```ts
// ---------- sub-project 3 (task A5): the approval ----------
{
  const tmp3 = realpathSync(mkdtempSync(join(tmpdir(), 'kg-bead-approval-')));
  const kg3 = join(tmp3, '.knowledge-graph');
  mkdirSync(join(kg3, 'sync', 'chunks'), { recursive: true });
  const project3 = { kgDir: kg3, projectId: 'proj-3' };
  const content = 'Bulk export\n\n# Problem\nSlow.';
  const sha = createHash('sha256').update(content).digest('hex');
  const fileOf = (approval: string) => JSON.stringify({ sync_id: 'b3', issue_ref: 'upcozm-apr0001', content, version: 2, source: 'prompt', issue_approval: approval });
  const f3 = join(kg3, 'sync', 'chunks', 'b3.json');
  let srv: Server | null = null;
  try {
    writeFileSync(f3, fileOf(''));
    let b = (await readBead(project3, 'upcozm-apr0001', '')).bead!;
    assert(b.approval === null && !approvalValid(b) && approvalLabel(b) === 'not approved', 'no approval in the sync file: null, invalid, "not approved"');
    writeFileSync(f3, fileOf(JSON.stringify({ by: 'Kiet', at: '2026-12-09T03:10:00Z', content_sha256: sha })));
    b = (await readBead(project3, 'upcozm-apr0001', '')).bead!;
    assert(approvalValid(b) && approvalLabel(b) === 'approved by Kiet 2026-12-09', 'a matching approval is valid and labelled with name and date');
    writeFileSync(f3, fileOf(JSON.stringify({ by: 'Kiet', at: '2026-12-09T03:10:00Z', content_sha256: '0'.repeat(64) })));
    b = (await readBead(project3, 'upcozm-apr0001', '')).bead!;
    assert(!approvalValid(b) && approvalLabel(b) === 'approval void: edited after approval', 'an approval of other content is void');
    writeFileSync(f3, fileOf('{not json'));
    assert((await readBead(project3, 'upcozm-apr0001', '')).bead!.approval === null, 'an unreadable mark approves nothing');

    // through the daemon: approval and source come from issue_show
    const calls: any[] = [];
    srv = createServer((req, rsp) => {
      if (req.method === 'GET' && req.url === '/health') { rsp.end(JSON.stringify({ status: 'ok', project_id: 'proj-3' })); return; }
      let body = ''; req.on('data', c => { body += c; });
      req.on('end', () => {
        const m = JSON.parse(body); calls.push(m);
        const result = m.method === 'issue_show'
          ? { issue: { issue_ref: 'upcozm-apr0001', version: 5, content, source: 'https://tracker/FT-9', approval: { by: 'Ann', at: '2026-12-10T00:00:00Z', content_sha256: sha, valid: true } } }
          : { issue_ref: 'upcozm-apr0001', id: 'c1', approval: { by: m.params.by, at: '2026-12-10T01:00:00Z', content_sha256: sha } };
        rsp.end(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }));
      });
    });
    await new Promise<void>(r => srv!.listen(0, '127.0.0.1', () => r()));
    const addr = srv.address();
    writeFileSync(join(kg3, 'daemon.port'), String(typeof addr === 'object' && addr ? addr.port : 0));
    b = (await readBead(project3, 'upcozm-apr0001', 'sess-3')).bead!;
    assert(b.via === 'daemon' && b.source === 'https://tracker/FT-9' && b.approval?.by === 'Ann' && approvalValid(b), 'through the daemon: source and approval from issue_show');

    const a = await approveBead(project3, { ref: 'upcozm-apr0001', by: 'Kiet', expectedVersion: 5, sessionId: 'sess-3' });
    const call = calls.find(c => c.method === 'issue_approve');
    assert(a.by === 'Kiet' && call?.params.issue_ref === 'upcozm-apr0001' && call.params.by === 'Kiet' && call.params.expected_version === 5 && call.params.client_session_id === 'sess-3', 'approveBead calls issue_approve with ref, by, expected_version and the session id');
    srv.close(); srv = null;
    rmSync(join(kg3, 'daemon.port'));
    let refused = '';
    try { await approveBead(project3, { ref: 'upcozm-apr0001', by: 'Kiet', expectedVersion: 5, sessionId: 'sess-3' }); } catch (e) { refused = (e as Error).message; }
    assert(/no running daemon/.test(refused), 'approveBead without a healthy daemon refuses and starts none', refused);

    // the sync file is polled until it carries the approval
    writeFileSync(f3, fileOf(''));
    setTimeout(() => writeFileSync(f3, fileOf(JSON.stringify({ by: 'Kiet', at: '2026-12-10T01:00:00Z', content_sha256: sha }))), 300);
    assert(await waitForSyncApproval(kg3, 'upcozm-apr0001', sha, 3000, 50), 'waitForSyncApproval sees the approval once the export lands');
    writeFileSync(f3, fileOf(''));
    const t0 = Date.now();
    assert(!(await waitForSyncApproval(kg3, 'upcozm-apr0001', sha, 300, 50)) && Date.now() - t0 >= 300, 'waitForSyncApproval gives up after its timeout');
  } finally { srv?.close(); rmSync(tmp3, { recursive: true, force: true }); }
}
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx tsx scripts/pr-bead-test.ts`
Expected: a load error: `approvalValid` (and the three others) is not exported by `src/pr/bead.ts`.

- [ ] **Step 3: Implement** in `src/pr/bead.ts`

Replace the header comment's last sentence with `Sub-project 3 adds the approval: read, approve through the daemon, wait for the sync file.` Then:

1. Above `BeadRead`: `export interface BeadApproval { by: string; at: string; content_sha256: string }`; inside `BeadRead`, after `source: string;`:
   ```ts
     /** The approved mark (spec 8.4) or null; valid only while content_sha256 equals contentSha256. */
     approval: BeadApproval | null;
   ```
2. Replace `make` with:
   ```ts
   function parseApproval(raw: unknown): BeadApproval | null {
     let a: unknown = raw;
     if (typeof raw === 'string') { if (!raw) return null; try { a = JSON.parse(raw); } catch { return null; } }
     const o = a as Partial<BeadApproval> | null;
     return o && typeof o.by === 'string' && typeof o.at === 'string' && typeof o.content_sha256 === 'string'
       ? { by: o.by, at: o.at, content_sha256: o.content_sha256 } : null;
   }

   function make(ref: string, content: string, version: number, source: string, via: 'daemon' | 'sync', approval: unknown): BeadRead {
     const { title, description } = splitBeadContent(content);
     return { ref, title, description, content, version, contentSha256: sha256Hex(content), source, via, approval: parseApproval(approval) };
   }

   /** Valid only while the approved hash equals the current content's (spec 8.4). */
   export function approvalValid(b: BeadRead): boolean {
     return !!b.approval && b.approval.content_sha256 === b.contentSha256;
   }

   /** The form `kg pr status`, the prime block and `kg pr epic check` show (spec 8.4). */
   export function approvalLabel(b: BeadRead): string {
     if (!b.approval) return 'not approved';
     return approvalValid(b) ? `approved by ${b.approval.by} ${b.approval.at.slice(0, 10)}` : 'approval void: edited after approval';
   }
   ```
3. `readBeadFromSync`: add `issue_approval?: unknown` to the parsed object's type and pass `f.issue_approval` as the last argument of `make(...)`.
4. Add the health check, the approve call and the poll, and make `readBeadFromDaemon` use the health check:
   ```ts
   /** The URL of a healthy daemon of THIS project, or null. Never starts one. */
   export async function healthyDaemonUrl(project: BeadProject): Promise<string | null> {
     const portFile = join(project.kgDir, 'daemon.port');
     if (!existsSync(portFile)) return null;
     const port = parseInt(readFileSync(portFile, 'utf-8').trim(), 10);
     if (!(port > 0)) return null;
     const url = `http://127.0.0.1:${port}`;
     try {
       const health = await (await fetch(`${url}/health`, { signal: AbortSignal.timeout(2000) })).json() as { status?: string; project_id?: string };
       return health.status === 'ok' && health.project_id === project.projectId ? url : null;
     } catch { return null; }
   }

   /** undefined = no healthy daemon of this project, or a transport / unexpected error: fall back. */
   export async function readBeadFromDaemon(project: BeadProject, ref: string, sessionId: string): Promise<BeadRead | null | undefined> {
     const url = await healthyDaemonUrl(project);
     if (!url) return undefined;
     try {
       const res = await fetch(`${url}/rpc`, {
         method: 'POST', headers: { 'Content-Type': 'application/json' },
         body: JSON.stringify({ jsonrpc: '2.0', method: 'issue_show', params: { issue_ref: ref, client_session_id: sessionId }, id: 1 }),
         signal: AbortSignal.timeout(5000),
       });
       const body = await res.json() as { result?: { issue?: { content?: string; version?: number; source?: string; approval?: unknown } }; error?: { message?: string } };
       if (body.error) return /not found/i.test(body.error.message ?? '') ? null : undefined;
       const issue = body.result?.issue;
       if (!issue || typeof issue.content !== 'string') return undefined;
       return make(ref, issue.content, Number(issue.version ?? 0), typeof issue.source === 'string' ? issue.source : '', 'daemon', issue.approval);
     } catch {
       return undefined;
     }
   }

   /** issue_approve through a healthy daemon (spec 8.4); throws when there is none or the daemon refuses. */
   export async function approveBead(project: BeadProject, o: { ref: string; by: string; expectedVersion: number; sessionId: string }): Promise<BeadApproval> {
     const url = await healthyDaemonUrl(project);
     if (!url) throw new Error('no running daemon for this project (kg pr approve never starts one) | fix: open a Claude Code session in this project, then run the command again');
     const res = await fetch(`${url}/rpc`, {
       method: 'POST', headers: { 'Content-Type': 'application/json' },
       body: JSON.stringify({ jsonrpc: '2.0', method: 'issue_approve', params: { issue_ref: o.ref, by: o.by, expected_version: o.expectedVersion, client_session_id: o.sessionId }, id: 1 }),
       signal: AbortSignal.timeout(15000),
     });
     const body = await res.json() as { result?: { approval?: unknown }; error?: { message?: string } };
     if (body.error) throw new Error(body.error.message ?? 'issue_approve failed');
     const a = parseApproval(body.result?.approval);
     if (!a) throw new Error('issue_approve returned no approval');
     return a;
   }

   /** Poll the bead's sync file until it carries an approval of `contentSha256` (spec 4.1: up to 30 s). */
   export async function waitForSyncApproval(kgDir: string, ref: string, contentSha256: string, timeoutMs: number, pollMs = 250): Promise<boolean> {
     const deadline = Date.now() + timeoutMs;
     for (;;) {
       if (readBeadFromSync(kgDir, ref)?.approval?.content_sha256 === contentSha256) return true;
       if (Date.now() >= deadline) return false;
       await new Promise(r => setTimeout(r, pollMs));
     }
   }
   ```

- [ ] **Step 4: Run the tests and see them pass**

Run: `npx tsx scripts/pr-bead-test.ts` — expected: the old cases ✅ plus 10 new ones, exit 0.
Run: `npx tsc --noEmit -p .` — expected: clean (every caller of `make` is inside `bead.ts`).
Run: `npx tsx scripts/pr-no-literal-test.ts` — expected: exit 0.

- [ ] **Step 5: Mark done** — `mkdir -p /tmp/kg-sub3 && touch /tmp/kg-sub3/A5.done`

**Done when:** `pr-bead-test.ts` green with the new block; `tsc` and the no-literal test pass.

---

### Task A6: Rule B2 (approved, and the approval matches the bead's content); fixture beads are approved

Spec 9.1 (B2: `B2 bead upcozm-a3f9k2x: edited after Kiet approved it on 2026-12-09 | fix: kg pr approve upcozm-a3f9k2x`), 9.4 (`B2 slot 1 bead ...: not approved | fix: kg pr approve ...`), 8.5 (a changed bead lost its approval, so B2 stops the gate), 14.4 ("Two packets on one bead with disjoint scopes, each carrying the other's items, both lint clean. A hotfix packet on a bead with a free description and no approval lints clean (B1 only); a hotfix packet whose bead does not exist is B1").

B2 runs in full mode only (spec 9.1: "B2-B4 in full mode"). The good-packet fixture must carry an approval, or every full-mode test of sub-project 2 gains a B2. The two lint cases that edit the bead's content (C1, C3) re-approve it so they stay "exactly C1 / C3".

**Files:**
- Modify: `src/pr/lint.ts` (`rulesB`; import `approvalValid` from `./bead.js`)
- Modify: `src/pr/status.ts` (`slotStates`: a `bead <ref>` violation belongs to the bead's slot)
- Modify: `scripts/fixtures/pr-fixture.ts` (`writeBead` gains `approvedBy`; new `approvalFor`; `makeGoodPacket` approves its full-mode bead)
- Modify: `scripts/pr-lint-test.ts` (cases C1, C3; two B2 cases)
- Modify: `scripts/pr-change-table-test.ts` (`manualFix` writes an approved bead)
- Modify: `scripts/pr-bead-test.ts` (the 14.4 packet cases)

**Depends on:** A5. **Parallel:** lane `bead`. Lane `bead` owns `scripts/fixtures/pr-fixture.ts`, `src/pr/lint.ts`, `scripts/pr-lint-test.ts` and `scripts/pr-change-table-test.ts` for all of sub-project 3.

- [ ] **Step 1: Write the failing tests**

`scripts/fixtures/pr-fixture.ts`: add `import { sha256Hex } from '../../src/pr/diff-hash.js';` and replace `writeBead` with:

```ts
/** The issue_approval JSON the daemon writes (spec 8.4) for `content`. */
export function approvalFor(content: string, by = 'Kiet'): string {
  return JSON.stringify({ by, at: '2026-12-09T03:10:00Z', content_sha256: sha256Hex(content) });
}

/** A bead as the daemon exports it: `.knowledge-graph/sync/chunks/<ref>.json`; `approvedBy` adds a valid approval. */
export function writeBead(kgDir: string, ref: string, title: string, description: string, version = 1, approvedBy?: string): void {
  mkdirSync(join(kgDir, 'sync', 'chunks'), { recursive: true });
  const content = description.trim() ? `${title}\n\n${description.trim()}` : title;
  writeFileSync(join(kgDir, 'sync', 'chunks', `${ref}.json`), JSON.stringify({
    sync_id: ref, version, content_hash: '', content, summary: title, domain: 'issues', category: 'issue',
    importance: 'medium', layer: 'core-knowledge', keywords: [], entities: [], tags: [], lifecycle: 'active',
    source: 'prompt', created_at: '2026-12-09T00:00:00Z', updated_at: '2026-12-09T00:00:00Z',
    issue_ref: ref, issue_status: 'open', issue_priority: 'p2', blocked_by: [],
    issue_approval: approvedBy ? approvalFor(content, approvedBy) : '',
  }, null, 2));
}
```

In `makeGoodPacket`, change `else writeBead(fx.kgDir, beadRef, FIX_TITLE, epicDescription(set));` to `else writeBead(fx.kgDir, beadRef, FIX_TITLE, epicDescription(set), 1, 'Kiet');`.

`scripts/pr-change-table-test.ts`, in `manualFix`: `writeBead(g.kgDir, g.beadRef, FIX_TITLE, epicDescription(set), 2, 'Kiet');`.

`scripts/pr-lint-test.ts`: add `approvalFor` to the import from `./fixtures/pr-fixture.js`, then:

1. In the `C1` case, after `b.content += '\n- [AC-3] A third criterion nobody serves.';` add `b.issue_approval = approvalFor(b.content);`.
2. In the `C3` case, after its `b.content = b.content.replace(...)` statement add `b.issue_approval = approvalFor(b.content);`.
3. After the `B4` case add:
   ```ts
     { rule: 'B2', mutate: g => { const f = join(g.kgDir, 'sync', 'chunks', `${g.beadRef}.json`); const b = JSON.parse(readFileSync(f, 'utf-8')); b.issue_approval = ''; writeFileSync(f, JSON.stringify(b)); },
       also: r => r.violations[0]?.file === 'bead upcozm-fix0001' && r.violations[0]?.reason === 'not approved' && r.violations[0]?.fix === 'kg pr approve upcozm-fix0001' },
     { rule: 'B2', note: 'edited after approval', mutate: g => { const f = join(g.kgDir, 'sync', 'chunks', `${g.beadRef}.json`); const b = JSON.parse(readFileSync(f, 'utf-8')); b.content = b.content.replace('Text for problem.', 'Text for problem, reworded.'); writeFileSync(f, JSON.stringify(b)); },
       also: r => r.violations[0]?.reason === 'edited after Kiet approved it on 2026-12-09' },
   ```
   The fixture fills every keyed section with the line `Text for <key>.` (see `fixFill` in `scripts/fixtures/pr-fixture.ts`; check with `grep -n "Text for" scripts/fixtures/pr-fixture.ts`). If the problem section's line reads differently, replace the string in the mutation with the real one; the edit must change only prose.

`scripts/pr-bead-test.ts`, before the final results line:

```ts
// ---------- sub-project 3 (task A6): bead rules on real packets (spec 14.4) ----------
{
  const { makeGoodPacket } = await import('./fixtures/pr-fixture.js');
  const { createPacket, readPacket, writePacket, openPacket } = await import('../src/pr/packet-store.js');
  const { runLint } = await import('../src/pr/lint.js');
  const { captureRun, syncEvidence } = await import('../src/pr/evidence.js');
  const { effectiveModes } = await import('../src/pr/templates.js');
  const { getSetting } = await import('../src/pr/settings.js');
  const { gitc, commitAll } = await import('./fixtures/pr-git.js');
  const { cpSync } = await import('fs');
  const S1 = ['AC-1', 'BR-1', 'BR-2'];
  const S2 = ['AC-2', 'BR-3'];
  // packet 1 delivers S1 and says that feat/bulk-later carries S2
  const g = await makeGoodPacket({ scope: S1, related: [{ ref: 'feat/bulk-later', relation: 'follows', carries: S2 }] });
  try {
    const userFile = join(g.home, '.knowledge-graph', 'knowledge.json');
    const lint = (id: string) => runLint({ root: g.root, packetId: id, complete: true, sessionId: '', userFile, env: {} });
    let r = await lint(g.id);
    assert(r.exitCode === 0, 'packet 1 of a bead (scope S1, carries S2) lints clean', r.lines.join('; '));
    // packet 2, on another branch, delivers S2 and says packet 1's branch carries S1
    gitc(g.root, 'checkout', '-q', '-b', 'feat/bulk-later', 'main');
    writeFileSync(join(g.root, 'lib', 'export.dart'), 'void exportInvoices() { /* later part */ }\n');
    commitAll(g.root, `later part\n\nRefs: ${g.beadRef}`);
    const set = g.set();
    const bead = (await readBead(g.project(), g.beadRef, '')).bead!;
    const modeFiles = effectiveModes(set, getSetting(g.settings(), 'pr.gate.modes')).full;
    const p2 = createPacket(g.kgDir, { id: 'bulk-later', mode: 'full', branch: 'feat/bulk-later', target: 'main', bead, scope: S2, set, modeFiles, architectDocs: ['docs/architect'] });
    for (const f of ['OUTPUT.md', 'TODO.md', 'sources.json']) cpSync(join(g.dir, f), join(p2.dir, f));
    const pk = readPacket(p2.dir); pk.related = [{ ref: 'feat/bulk-export', relation: 'related', carries: S1 }]; writePacket(p2.dir, pk);
    const runs: Array<[string[], string[]]> = [[['EV-1', 'EV-3'], ['make', 'gate', 'TEST=test/export_test.dart']], [['EV-2', 'EV-4', 'EV-5'], ['make', 'gate']]];
    for (const [rows, argv] of runs) await captureRun({ root: g.root, packetDir: p2.dir, packet: readPacket(p2.dir), remote: 'origin', rows, argv, allowDirty: false, tailLines: 2 });
    await syncEvidence(await openPacket({ root: g.root, packetId: 'bulk-later', sessionId: '', userFile, env: {}, parse: true }), '');
    r = await lint('bulk-later');
    assert(r.exitCode === 0, 'packet 2 of the same bead (scope S2, carries S1) lints clean', r.lines.join('; '));
  } finally { g.cleanup(); }

  // a hotfix packet: a free description, no approval -> clean (only B1 applies to its bead)
  const h = await makeGoodPacket({ mode: 'hotfix' });
  try {
    const userFile = join(h.home, '.knowledge-graph', 'knowledge.json');
    let r = await runLint({ root: h.root, complete: true, sessionId: '', userFile, env: {} });
    assert(r.exitCode === 0 && !r.violations.some(v => v.rule === 'B2'), 'a hotfix packet on an unapproved free-text bead lints clean', r.lines.join('; '));
    rmSync(join(h.kgDir, 'sync', 'chunks', `${h.beadRef}.json`));
    r = await runLint({ root: h.root, complete: true, sessionId: '', userFile, env: {} });
    assert(r.violations.length === 1 && r.violations[0].rule === 'B1', 'a hotfix packet whose bead does not exist is B1', r.lines.join('; '));
  } finally { h.cleanup(); }
}
```

The packet-2 commit already carries the `Refs:` trailer, so task A7's rule B5 finds nothing here.

- [ ] **Step 2: Run them and see them fail**

Run: `npx tsx scripts/pr-lint-test.ts`
Expected: `❌ B2: exactly B2 — got []` and `❌ B2 (edited after approval): exactly B2 — got []`; every other case ✅.

- [ ] **Step 3: Implement**

`src/pr/lint.ts`: add `import { approvalValid } from './bead.js';`, and in `rulesB` replace the line `  if (o.packet.mode !== 'full') return;` with:

```ts
  if (o.packet.mode !== 'full') return;
  // B2 (spec 9.1, 8.4): approved, and the approval is of the bead's current content
  const b = model.bead;
  const fixB2 = `kg pr approve ${b.ref}`;
  if (!b.approval) ctx.v.push({ rule: 'B2', file: `bead ${b.ref}`, reason: 'not approved', fix: fixB2 });
  else if (!approvalValid(b)) ctx.v.push({ rule: 'B2', file: `bead ${b.ref}`, reason: `edited after ${b.approval.by} approved it on ${b.approval.at.slice(0, 10)}`, fix: fixB2 });
```

`src/pr/status.ts`, in `slotStates`, the `mine` filter becomes:

```ts
    const mine = violations.filter(v => v.file === lbl || (name === bead && ((v.file === 'packet.json' && /^B[134]$/.test(v.rule)) || v.file.startsWith('bead '))));
```

- [ ] **Step 4: Run the tests and see them pass**

Run: `npx tsx scripts/pr-lint-test.ts` — expected: every case ✅, exit 0.
Run: `npx tsx scripts/pr-bead-test.ts` — expected: exit 0, 4 new cases ✅.
Run: `npx tsx scripts/pr-change-table-test.ts && npx tsx scripts/pr-packet-test.ts && npx tsx scripts/pr-evidence-test.ts` — expected: all exit 0.
Run: `npx tsc --noEmit -p .` — expected: clean.

- [ ] **Step 5: Mark done** — `mkdir -p /tmp/kg-sub3 && touch /tmp/kg-sub3/A6.done`

**Done when:** the five PR scripts above exit 0 and `tsc` is clean.

---

### Task A7: Rule B5 (every non-merge commit of the branch names the bead in a `Refs:` trailer); the locked key `pr.gate.require_bead_ref`

Links 6.1 (rule, fix line, key default `true`, locked), links 11 (B5 cases: one commit missing the trailer fails with the fix line; a commit naming the ref only in its body still fails; the `--exec` fix makes it pass; the key set to false skips B5), links 14 decision 2 (blocks by default), spec 5.0 (`gate.require_bead_ref` row), 9.1 (B5 in both modes).

The lint cases live in `scripts/pr-lint-test.ts` (the rule is a lint rule and the gate runs lint; task B4 adds one gate-level case). Every fixture or test commit made on a packet branch now carries the trailer, or it would add a B5 to cases that assert "exactly one rule".

**Files:**
- Modify: `src/pr/config.ts` (`PR_DEFAULTS.gate`, `LOCKED_KEYS`, the header comment)
- Modify: `src/pr/lint.ts` (new `ruleB5`, added to `RULES` after `rulesB`)
- Modify: `scripts/fixtures/pr-fixture.ts` (new `withRefs`; `makeGoodPacket`'s commit carries the trailer)
- Modify: `scripts/pr-lint-test.ts` (two existing commits; three B5 cases; a fix-line block and a switch block)
- Modify: `scripts/pr-change-table-test.ts` (three commits on packet branches)

**Depends on:** A6. **Parallel:** lane `bead`.

- [ ] **Step 1: Write the failing tests**

`scripts/fixtures/pr-fixture.ts`, near `FIX_TITLE`:

```ts
/** A commit message that names the bead in a `Refs:` trailer (links 6.1, rule B5). */
export function withRefs(subject: string, ref: string): string {
  return `${subject}\n\nRefs: ${ref}`;
}
```

In `makeGoodPacket`, move the line `const beadRef = mode === 'hotfix' ? HOTFIX_REF : BEAD_REF;` above the `if (!opts.emptyDiff)` line, and change that line's commit to `commitAll(fx.root, withRefs('feature', beadRef));`.

`scripts/pr-lint-test.ts`: add `withRefs` to the fixture import, `GIT_ENV` to the `./fixtures/pr-git.js` import, and `import { spawnSync } from 'child_process';`. Change both `commitAll(g.root, 'after the runs')` calls (the `E1,E2` case and the later block about line 163) to `commitAll(g.root, withRefs('after the runs', g.beadRef))`. Add, near the other helpers at the top:

```ts
/** Capture every row set of the fixture again and re-sync: after a new commit only the rule under test fires. */
async function reprove(g: GoodPacket): Promise<void> {
  if (g.beadRef.includes('hot')) await g.capture(['H-1'], ['make', 'gate']);
  else { await g.capture(['EV-1', 'EV-3'], ['make', 'gate', 'TEST=test/export_test.dart']); await g.capture(['EV-2', 'EV-4', 'EV-5'], ['make', 'gate']); }
  await g.resync();
}
```

After the two B2 cases add:

```ts
  { rule: 'B5', mutate: async g => { writeFileSync(join(g.root, 'lib', 'extra.dart'), 'void extra() {}\n'); commitAll(g.root, 'no trailer'); await reprove(g); },
    also: r => /^commit [0-9a-f]{7,}$/.test(r.violations[0]?.file ?? '') && r.violations[0]?.reason === 'no Refs: trailer names upcozm-fix0001'
      && (r.violations[0]?.fix ?? '').startsWith('git rebase ') && (r.violations[0]?.fix ?? '').includes('--trailer "Refs: upcozm-fix0001"') },
  { rule: 'B5', note: 'ref in the body only', mutate: async g => { writeFileSync(join(g.root, 'lib', 'extra.dart'), 'void extra() {}\n'); commitAll(g.root, 'body names it\n\nThis is for upcozm-fix0001, honestly.'); await reprove(g); } },
  { rule: 'B5', note: 'hotfix mode too', opts: { mode: 'hotfix' }, mutate: async g => { writeFileSync(join(g.root, 'lib', 'extra.dart'), 'void extra() {}\n'); commitAll(g.root, 'no trailer'); await reprove(g); } },
```

(`HOTFIX_REF` is `upcozm-hot0001`, so `reprove` tells the modes apart by the ref.) After the `for (const c of CASES)` loop add:

```ts
// B5: the fix line of links 6.1 makes it pass; the locked key set to false skips it
{
  const g = await makeGoodPacket();
  try {
    writeFileSync(join(g.root, 'lib', 'extra.dart'), 'void extra() {}\n'); commitAll(g.root, 'no trailer'); await reprove(g);
    let r = await lint(g);
    const fix = (r.violations.find(v => v.rule === 'B5')?.fix ?? '').split(', then a force push')[0];
    const sh = spawnSync('bash', ['-c', fix], { cwd: g.root, env: { ...g.env, ...GIT_ENV, GIT_EDITOR: 'true' }, encoding: 'utf-8' });
    assert(fix.length > 0 && sh.status === 0, 'B5 fix line runs', sh.stderr);
    r = await lint(g);
    assert(r.exitCode === 0, 'after the fix line the packet lints clean (the content, so the diff hash, is unchanged)', r.lines.join('; '));
  } finally { g.cleanup(); }
  const off = await makeGoodPacket({ shared: { gate: { require_validation: false, accepted_status: ['pass'], require_bead_ref: false } } });
  try {
    writeFileSync(join(off.root, 'lib', 'extra.dart'), 'void extra() {}\n'); commitAll(off.root, 'no trailer'); await reprove(off);
    const r = await lint(off);
    assert(r.exitCode === 0, 'pr.gate.require_bead_ref false skips B5', r.lines.join('; '));
  } finally { off.cleanup(); }
}
```

`scripts/pr-change-table-test.ts`: add `withRefs` to the fixture import and change the three commits on packet branches:
`commitAll(b.root, \`template edit: ${name}\`)` -> `commitAll(b.root, withRefs(\`template edit: ${name}\`, b.beadRef))`,
`commitAll(h.root, 'rename an Epic heading')` -> `commitAll(h.root, withRefs('rename an Epic heading', h.beadRef))`,
`commitAll(g.root, 'templates')` -> `commitAll(g.root, withRefs('templates', g.beadRef))`.

- [ ] **Step 2: Run and see them fail**

Run: `npx tsx scripts/pr-lint-test.ts`
Expected: the three B5 cases `❌ ... got []`, and `❌ B5 fix line runs` (no violation, so no fix); the `require_bead_ref false` case passes already; every other case ✅.

- [ ] **Step 3: Implement**

`src/pr/config.ts`: in the header comment replace the line ``* `gate.require_bead_ref` (rule B5) is added by the links design, not here.`` with ``* `gate.require_bead_ref` is rule B5 of the links design (6.1): default true, locked.``; change `gate: { require_validation: false, accepted_status: ['pass'] },` to

```ts
  gate: { require_validation: false, accepted_status: ['pass'], require_bead_ref: true },
```

and append `'pr.gate.require_bead_ref',` to `LOCKED_KEYS`.

`src/pr/lint.ts`, after `rulesB` (`git` and `getSetting` are already imported):

```ts
/** B5 (links 6.1): every non-merge commit in <merge base>..HEAD names the bead in a Refs: trailer. Both modes. */
function ruleB5(ctx: Ctx): void {
  const { o } = ctx;
  if (getSetting(o.settings, 'pr.gate.require_bead_ref') === false) return;
  const ref = o.packet.bead.ref;
  if (!ref || !ctx.diff) return; // B1 and X0 report those
  const r = git(o.project.projectDir, ['log', '--no-merges', '--format=%h%x1f%(trailers:key=Refs,valueonly,separator=%x20)%x1e', `${ctx.diff.range.base}..${ctx.diff.range.head}`]);
  if (r.status !== 0) { ctx.info.push(`info: B5 skipped: git log failed (${r.stderr.trim()})`); return; }
  const fix = `git rebase ${ctx.diff.range.base} --exec 'git log -1 --format="%(trailers:key=Refs,valueonly)" | grep -qw ${ref} || git commit --amend --no-edit --trailer "Refs: ${ref}"', then a force push`;
  for (const rec of r.stdout.split('\x1e')) {
    const [sha, refs = ''] = rec.trim().split('\x1f');
    if (!sha) continue;
    if (!refs.split(/[\s,]+/).includes(ref)) ctx.v.push({ rule: 'B5', file: `commit ${sha}`, reason: `no Refs: trailer names ${ref}`, fix });
  }
}
```

and change the `RULES` line to:

```ts
export const RULES: Array<(ctx: Ctx) => void> = [rulesK2P, rulesI, rulesC, rulesB, ruleB5, rulesG, rulesX, rulesE];
```

- [ ] **Step 4: Run the tests and see them pass**

Run: `npx tsx scripts/pr-lint-test.ts` — expected: exit 0, all B5 cases ✅.
Run: `npx tsx scripts/pr-change-table-test.ts && npx tsx scripts/pr-bead-test.ts && npx tsx scripts/pr-evidence-test.ts && npx tsx scripts/pr-settings-test.ts && npx tsx scripts/pr-packet-test.ts && npx tsx scripts/pr-cli-test.ts` — expected: all exit 0. If `pr-settings-test.ts` compares the written shared file to a literal default object, add `require_bead_ref: true` to that literal (the test, not the default).
Run: `npx tsc --noEmit -p .` — expected: clean.

- [ ] **Step 5: Mark done** — `mkdir -p /tmp/kg-sub3 && touch /tmp/kg-sub3/A7.done`

**Done when:** the seven scripts above exit 0 and `tsc` is clean.

---

### Task A8: `kg pr epic check <ref> | --file F`

Spec 4.1 (command row), 8.3 (the role check of a bead description or of a draft file), 8.1 (the skill runs `kg pr epic check --file <draft>` before `issue_create`), 14.4 ("`kg pr epic check` on a good bead passes without a daemon (sync folder only); a missing section gives P2").

What it checks, settled here (index, "where the spec cannot be built as written" 1): P2, P3 and I1 on the Epic text; for a ref also B1 (the bead exists). B3 and B4 need a packet's scope and do not apply; B2 is an `info:` line with the approval state, because `kg pr approve` runs this check BEFORE there is an approval.

**Files:**
- Modify: `src/pr/lint.ts` (new exported `checkEpic`)
- Modify: `src/pr/cli.ts` (handler `epic` in `// <pr-commands>`; CLI lock)
- Modify: `scripts/pr-bead-test.ts`

**Depends on:** A7 (same files). **Parallel:** lane `bead`.

- [ ] **Step 1: Write the failing test.** Before the final results line of `scripts/pr-bead-test.ts`:

```ts
// ---------- sub-project 3 (task A8): kg pr epic check ----------
{
  const { makePrProject, writeBead, epicDescription, FIX_TITLE } = await import('./fixtures/pr-fixture.js');
  const fx = makePrProject({ prefix: 'kg-epic-check-' });
  try {
    const set = fx.set();
    writeBead(fx.kgDir, 'upcozm-epc0001', FIX_TITLE, epicDescription(set));
    let r = fx.kg(['pr', 'epic', 'check', 'upcozm-epc0001']);
    assert(r.status === 0 && r.out.includes('ok: bead upcozm-epc0001'), 'a good bead passes without a daemon (sync folder only)', r.out + r.errOut);
    assert(r.errOut.includes('info: bead read from the sync folder') && r.errOut.includes('info: B2 bead upcozm-epc0001: not approved'), 'the approval state is an info line, not a violation', r.errOut);

    const first = set.roles[set.set.bead].sections![0].heading;
    const desc = epicDescription(set);
    const afterFirst = desc.slice(desc.indexOf(first) + first.length + 1);
    writeBead(fx.kgDir, 'upcozm-epc0002', FIX_TITLE, afterFirst.slice(afterFirst.indexOf('\n') + 1));
    r = fx.kg(['pr', 'epic', 'check', 'upcozm-epc0002']);
    assert(r.status === 1 && /^P2 bead upcozm-epc0002/m.test(r.out), 'a missing section gives P2', r.out + r.errOut);

    r = fx.kg(['pr', 'epic', 'check', 'upcozm-nope000']);
    assert(r.status === 1 && /^B1 bead upcozm-nope000: not found/m.test(r.out), 'an unknown ref is B1', r.out + r.errOut);

    const draft = join(fx.root, 'draft-epic.md');
    writeFileSync(draft, `${set.roles[set.set.bead].title!.line.replace('{name}', FIX_TITLE)}\n\n${desc}\n`);
    r = fx.kg(['pr', 'epic', 'check', '--file', draft]);
    assert(r.status === 0 && r.out.includes('ok: draft-epic.md'), 'a good draft file passes', r.out + r.errOut);
    const brHeading = set.roles[set.set.bead].sections!.find(s => s.role === 'business_rules')!.heading;
    writeFileSync(draft, readFileSync(draft, 'utf-8').replace(`${brHeading}\n`, `${brHeading}\n- [BR-1] Twice.\n`));
    r = fx.kg(['pr', 'epic', 'check', '--file', draft]);
    assert(r.status === 1 && /^I1 draft-epic\.md:\d+/m.test(r.out), 'a duplicated id in a draft gives I1', r.out + r.errOut);

    r = fx.kg(['pr', 'epic', 'check']);
    assert(r.status === 2, 'no ref and no --file is a usage error');
  } finally { fx.cleanup(); }
}
```

(The P2 bead drops the first section: its heading and the prose line under it.)

- [ ] **Step 2: Run it and see it fail**

Run: `npx tsx scripts/pr-bead-test.ts`
Expected: `❌ a good bead passes without a daemon` with `unknown or not yet available subcommand "epic"` in the detail.

- [ ] **Step 3: Implement**

`src/pr/lint.ts`, exported next to `checkStructure`:

```ts
/**
 * The template-role check of an Epic text (spec 8.3): P2, P3 and I1, every violation labelled
 * `label` (a bead's `bead <ref>`, or a draft file's name). Used by `kg pr epic check` and `kg pr approve`.
 */
export function checkEpic(set: TemplateSet, text: string, label: string): Violation[] {
  const name = set.set.bead;
  const roles = set.roles[name];
  const pf = parseFile(name, text, roles);
  const v = [...checkStructure(pf, roles), ...checkPlaceholders(pf, set.texts[name] ?? ''), ...checkIds([pf], set, () => true)];
  return v.filter(x => x.rule !== 'I2').map(x => ({ ...x, file: label }));
}
```

`src/pr/cli.ts` (take the CLI lock): add `checkEpic, formatViolation` to the `./lint.js` import, `approvalLabel` to the `./bead.js` import, `basename` to the `path` import, `readFileSync` to the `fs` import, and the line `import { epicText } from './render.js';`. Inside `// <pr-commands>`, after `status`:

```ts
  epic: async (args) => {
    const [sub, ...rest] = args;
    if (sub !== 'check') throw new UsageError('usage: kg pr epic check <ref> | --file F');
    const { flags, positional } = parseFlags(rest, { file: 'string' });
    const ref = positional[0];
    if (!ref && typeof flags.file !== 'string') throw new UsageError('usage: kg pr epic check <ref> | --file F');
    const { project, settings } = requireAdopted();
    const active = activeTemplateSet(project.projectDir, getSetting(settings, 'pr.gate.modes'), fullTemplateCheck);
    if (!active.set) { for (const l of active.k1) out(l); return EXIT.TOOL; }
    const set = active.set;
    let text: string;
    let label: string;
    if (typeof flags.file === 'string') {
      const path = resolve(process.cwd(), flags.file);
      if (!existsSync(path)) throw new UsageError(`${flags.file} does not exist`);
      text = readFileSync(path, 'utf-8');
      label = basename(path);
    } else {
      const { bead, info } = await readBead(project, ref);
      for (const l of info) err(l);
      label = `bead ${ref}`;
      if (!bead) { out(`B1 ${label}: not found | fix: create it with issue_create`); return EXIT.NEGATIVE; }
      text = epicText(set.roles[set.set.bead], bead.title, bead.description);
      err(`info: B2 ${label}: ${approvalLabel(bead)}`);
    }
    const v = checkEpic(set, text, label);
    for (const x of v) out(formatViolation(x));
    if (v.length) return EXIT.NEGATIVE;
    out(`ok: ${label} passes the Epic roles of ${set.set.name} v${set.set.version}`);
    return EXIT.OK;
  },
```

- [ ] **Step 4: Run the tests and see them pass**

Run: `npx tsx scripts/pr-bead-test.ts` — expected: exit 0 with the 7 new cases.
Run: `npx tsx scripts/pr-cli-test.ts && npx tsx scripts/pr-no-literal-test.ts && npx tsx scripts/pr-lint-test.ts` — expected: all exit 0.
Run: `npx tsc --noEmit -p .` — expected: clean.

- [ ] **Step 5: Mark done** — `mkdir -p /tmp/kg-sub3 && touch /tmp/kg-sub3/A8.done`

**Done when:** the four scripts exit 0 and `tsc` is clean.

---

### Task A9: `kg pr approve <ref> [--by NAME] [--session ID]`

Spec 4.1 (needs `--session <id>` or `CLAUDE_CODE_SESSION_ID`, never starts a daemon, success only after the sync file shows the approval, polling up to 30 s), 8.4 (refuses a non-terminal stdin, runs the role check first, shows the Epic and asks the person to confirm, then calls the method), 13 (with no daemon, no session id, or not at a terminal: refused, nothing written, exit 2), 14.4 ("`kg pr approve` with stdin not a terminal is refused and writes nothing").

The interactive part runs only at a terminal, so the test drives the same code in-process through an exported `runApprove` with an injected `confirm`, against a real temp daemon (built `dist/`, `scripts/fake-ollama.ts`), and reads the bead's sync file. The poll limit reads `KG_PR_APPROVE_WAIT_MS` (default 30000).

**Files:**
- Modify: `src/pr/cli.ts` (exported `runApprove`; handler `approve`; CLI lock)
- Create: `scripts/fixtures/pr-daemon.ts` (temp daemon helper; the recipe of `scripts/goal-test.ts` Part C)
- Modify: `scripts/pr-bead-test.ts`

**Depends on:** A8 (same files), A4 (the daemon method, for Part B). **Parallel:** lane `bead`.

- [ ] **Step 1: Write the failing test.**

`scripts/fixtures/pr-daemon.ts`:

```ts
/**
 * A temp daemon from the built dist/ for one scratch project, with scripts/fake-ollama.ts as its
 * embedder: the recipe of scripts/goal-test.ts Part C. Needs `npm run build`. Never the real Ollama.
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { startFakeOllama } from '../fake-ollama.js';

export interface TempDaemon { url: string; sessionId: string; rpc(method: string, params: Record<string, unknown>): Promise<unknown>; stop(): Promise<void> }

export async function startTempDaemon(projectRoot: string): Promise<TempDaemon> {
  const { ensureDaemon } = await import('../../dist/daemon-manager.js');
  const { loadConfig } = await import('../../dist/config.js');
  const { rpcCall } = await import('../../dist/client.js');
  const kgDir = join(projectRoot, '.knowledge-graph');
  const raw = JSON.parse(readFileSync(join(kgDir, 'config.json'), 'utf-8'));
  // config.json is tracked in the fixture repo: never rewrite it (a dirty tree blocks evidence runs)
  const cfg = { version: 1, created_at: '2026-12-09T00:00:00Z', daemon: { port_range_start: 0, idle_timeout_ms: 60_000 }, overrides: {}, ...raw };
  const project = { projectId: cfg.project_id, projectName: cfg.project_name, projectDir: projectRoot, kgDir, dbPath: join(kgDir, 'data', 'knowledge'), configPath: join(kgDir, 'config.json'), daemonPortFile: join(kgDir, 'daemon.port'), daemonPidFile: join(kgDir, 'daemon.pid'), config: cfg };
  process.env.KG_SESSIONS_DIR ??= join(projectRoot, '..', 'sessions'); // the forked daemon inherits it
  const fake = await startFakeOllama();
  const config = loadConfig();
  config.ollama.url = fake.url;
  const url = await ensureDaemon(project as any, config);
  const sessionId = 'pr-daemon-test-session';
  return {
    url, sessionId,
    rpc: (method, params) => rpcCall(url, method, { client_session_id: sessionId, session_id: sessionId, ...params }),
    stop: async () => {
      try { await fetch(`${url}/rpc/shutdown`, { method: 'POST', signal: AbortSignal.timeout(1500) }); } catch { /* gone */ }
      await fake.close();
    },
  };
}
```

In `scripts/pr-bead-test.ts`, before the final results line:

```ts
// ---------- sub-project 3 (task A9): kg pr approve ----------
{
  const { makePrProject, writeBead, epicDescription, FIX_TITLE } = await import('./fixtures/pr-fixture.js');
  const fx = makePrProject({ prefix: 'kg-approve-' });
  try {
    writeBead(fx.kgDir, 'upcozm-app0001', FIX_TITLE, epicDescription(fx.set()));
    const before = readFileSync(join(fx.kgDir, 'sync', 'chunks', 'upcozm-app0001.json'), 'utf-8');
    // spawnSync gives the child a pipe, never a terminal
    const r = fx.kg(['pr', 'approve', 'upcozm-app0001', '--by', 'Kiet', '--session', 's-1'], 'y\n');
    assert(r.status === 2 && /needs a terminal/.test(r.errOut), 'stdin not a terminal: refused, exit 2', r.out + r.errOut);
    assert(readFileSync(join(fx.kgDir, 'sync', 'chunks', 'upcozm-app0001.json'), 'utf-8') === before, 'nothing is written');
  } finally { fx.cleanup(); }
}

// Part B (needs `npm run build`): runApprove in-process against a temp daemon with a fake Ollama
{
  const distCli = join(new URL('..', import.meta.url).pathname, 'dist', 'cli.js');
  if (!existsSync(distCli)) assert(false, 'dist/cli.js exists (run npm run build)');
  else {
    const { startTempDaemon } = await import('./fixtures/pr-daemon.js');
    const { runApprove } = await import('../src/pr/cli.js');
    const { makePrProject, epicDescription, FIX_TITLE } = await import('./fixtures/pr-fixture.js');
    const fx = makePrProject({ prefix: 'kg-approve-b-' });
    const d = await startTempDaemon(fx.root);
    try {
      const userFile = join(fx.home, '.knowledge-graph', 'knowledge.json');
      const created = await d.rpc('issue_create', { title: FIX_TITLE, description: epicDescription(fx.set()), source: 'prompt' }) as { issue_ref: string };
      const ref = created.issue_ref;
      const shown: string[] = [];
      let code = await runApprove({ root: fx.root, ref, by: 'Kiet', sessionId: d.sessionId, waitMs: 20000, userFile, env: {}, confirm: async (text) => { shown.push(text); return false; }, print: () => {} });
      assert(code === 1 && (shown[0] ?? '').includes(FIX_TITLE), 'the Epic is shown; "no" approves nothing (exit 1)');
      code = await runApprove({ root: fx.root, ref, by: 'Kiet', sessionId: d.sessionId, waitMs: 20000, userFile, env: {}, confirm: async () => true, print: () => {} });
      assert(code === 0, 'confirmed: exit 0 after the sync file carries the approval');
      assert(readBeadFromSync(fx.kgDir, ref)?.approval?.by === 'Kiet', "the bead's sync file holds the approval");
      const show = await d.rpc('issue_show', { issue_ref: ref }) as { issue: { approval: { valid: boolean } } };
      assert(show.issue.approval.valid === true, 'issue_show reports it valid');
    } finally { await d.stop(); fx.cleanup(); }
  }
}
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx tsx scripts/pr-bead-test.ts`
Expected: `❌ stdin not a terminal: refused, exit 2` (the subcommand `approve` is unknown: exit 2 but no "needs a terminal"), and Part B fails to import `runApprove` (or reports the missing build).

- [ ] **Step 3: Implement** in `src/pr/cli.ts` (take the CLI lock)

Add `approveBead, waitForSyncApproval, approvalValid` to the `./bead.js` import and `import { cliSessionId } from '../session-store.js';`. Above `PR_COMMANDS`:

```ts
export interface ApproveOptions {
  root: string; ref: string; by: string; sessionId: string; waitMs: number;
  userFile?: string; env?: NodeJS.ProcessEnv;
  /** Shows the Epic and returns the person's answer. */
  confirm: (epic: string) => Promise<boolean>;
  print: (line: string) => void;
}

/** `kg pr approve` after the terminal and session checks (spec 4.1, 8.4). Exit 0 approved and exported, 1 refused or export pending, 4 template set broken. */
export async function runApprove(o: ApproveOptions): Promise<number> {
  const project = discoverProject(o.root);
  if (!project) throw new UsageError('no .knowledge-graph/ up to the git top level');
  const settings = loadSettings({ projectRoot: project.projectDir, userFile: o.userFile, env: o.env });
  const active = activeTemplateSet(project.projectDir, getSetting(settings, 'pr.gate.modes'), fullTemplateCheck);
  if (!active.set) { for (const l of active.k1) o.print(l); return EXIT.TOOL; }
  const set = active.set;
  const { bead } = await readBead(project, o.ref, o.sessionId);
  if (!bead || bead.via !== 'daemon') throw new UsageError('no running daemon of this project answered for this bead (kg pr approve never starts one) | fix: open a Claude Code session in this project, then run the command again');
  const text = epicText(set.roles[set.set.bead], bead.title, bead.description);
  const v = checkEpic(set, text, `bead ${o.ref}`);
  if (v.length) { for (const x of v) o.print(formatViolation(x)); o.print('not approved: the Epic fails the role check'); return EXIT.NEGATIVE; }
  if (approvalValid(bead)) { o.print(`already approved by ${bead.approval!.by} ${bead.approval!.at.slice(0, 10)}`); return EXIT.OK; }
  if (!(await o.confirm(text))) { o.print('not approved'); return EXIT.NEGATIVE; }
  const a = await approveBead(project, { ref: o.ref, by: o.by, expectedVersion: bead.version, sessionId: o.sessionId });
  if (await waitForSyncApproval(project.kgDir, o.ref, a.content_sha256, o.waitMs)) {
    o.print(`approved ${o.ref} by ${a.by}; the bead's sync file carries it`);
    return EXIT.OK;
  }
  o.print(`approved ${o.ref} by ${a.by} in the database; the sync export is still pending (check .knowledge-graph/sync/chunks before pushing)`);
  return EXIT.NEGATIVE;
}
```

Inside `// <pr-commands>`, after `epic`:

```ts
  approve: async (args) => {
    const { flags, positional } = parseFlags(args, { by: 'string', session: 'string' });
    const ref = positional[0];
    if (!ref) throw new UsageError('usage: kg pr approve <ref> [--by NAME] [--session ID]');
    if (!process.stdin.isTTY) throw new UsageError('kg pr approve needs a terminal: a person approves an Epic (run it yourself, not through an agent)');
    const sessionId = cliSessionId(typeof flags.session === 'string' ? flags.session : undefined);
    if (!sessionId) throw new UsageError('no session id | fix: pass --session <id> (kg pr status prints the line to copy)');
    const { project } = requireAdopted();
    const by = typeof flags.by === 'string' ? flags.by : git(project.projectDir, ['config', 'user.name']).stdout.trim();
    if (!by) throw new UsageError('no name | fix: pass --by NAME, or set git config user.name');
    const rl = createInterface({ input: process.stdin, output: process.stderr });
    try {
      return await runApprove({
        root: startDir(), ref, by, sessionId, waitMs: Number(process.env.KG_PR_APPROVE_WAIT_MS ?? 30000),
        confirm: async (epic) => { out(epic); return /^y/i.test((await rl.question(`Approve this Epic as ${by}? [y/N] `)).trim()); },
        print: out,
      });
    } finally { rl.close(); }
  },
```

`cliSessionId(explicit?, env = process.env)` (`src/session-store.ts:46`) returns `''` when neither is set. The terminal check comes before the session check, so a piped call is refused as "needs a terminal" whatever else is missing.

- [ ] **Step 4: Run the tests and see them pass**

Build under the build lock (rule 6), then run `npx tsx scripts/pr-bead-test.ts` — expected: exit 0; the non-terminal cases ✅ and Part B's four cases ✅.
Run: `npx tsc --noEmit -p .` and `npx tsx scripts/pr-no-literal-test.ts` — expected: clean / exit 0.

- [ ] **Step 5: Mark done** — `mkdir -p /tmp/kg-sub3 && touch /tmp/kg-sub3/A9.done`

**Done when:** `pr-bead-test.ts` exits 0 with Part B run, `tsc` clean, no-literal test green.

---

## End of part a

Part a delivers the approval column end to end (storage, sync, `issue_approve`, `issue_show` / `issue_list`), `issue_create` with `source`, the 20,000 cap and `MAX_EMBED_CHARS`, the approval in `bead.ts`, rules B2 and B5 with their locked key, `kg pr epic check` and `kg pr approve`. Spec tests 14.4 are covered here, except the read-through-daemon case, which sub-project 2 already holds (`pr-bead-test.ts` Part A), and "a query on words of that first part finds it", which needs real embeddings and is checked in the acceptance run (task C6).
