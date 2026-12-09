# Team readiness sub-project 2, part a: storage column, status and format, CLI and hook, auto-exporter, daemon

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Index, lanes, owners, decisions, risks: `docs/superpowers/plans/2026-12-09-team-readiness-tr2.md`. Spec: `docs/superpowers/specs/2026-12-09-kg-team-readiness-design.md` (cited "spec N.N"); the round-1 rulings (`2026-12-09-kg-team-readiness-review-round1.md`) win over it.

## Rules for every task (all three parts)

1. Load the skill `andrej-karpathy-skills:karpathy-guidelines` before writing code (avoid overcomplication, make surgical changes, state assumptions, define verifiable success criteria). Without a Skill tool, Read `~/.claude/plugins/cache/karpathy-skills/andrej-karpathy-skills/1.0.0/skills/karpathy-guidelines/SKILL.md`.
2. Work in `/Users/kiet.phi/Documents/AC_Project/upcoz-mobile/flutter_tools/knowledge-graph` (called REPO). Use absolute paths.
3. Consult gate: a PreToolUse hook blocks Edit/Write until the KG was consulted. Right before each edit cycle run, from REPO, UNPIPED (no `| head`, no `2>&1 |`): `kg query "<topic of the task>"`, and say in one line what it returned and whether it conflicts with the task. The gate expires; run it again when an edit is blocked.
4. Tests first. Write the test, run it, see it FAIL for the reason the task states, then implement, then see it PASS. Test style: the repo's `scripts/*-test.ts` (an `assert(condition, name, detail)` helper printing to stderr, `console.error('\n📊 Results: ...')`, `process.exit(failed > 0 ? 1 : 0)`), temporary folders from `mkdtempSync` + `realpathSync`, never live data.
5. Type check with `npx tsc --noEmit -p .` (expected: no output, exit 0). While another lane's task is still open, errors in files that lane owns are allowed; name them in your report.
6. `npm run build` wipes `dist/`. Run it only where a task says so, under the build lock:
   `until mkdir /tmp/kg-build.lock 2>/dev/null; do sleep 5; done; npm run build; rc=$?; rmdir /tmp/kg-build.lock; exit $rc`
7. `CLAUDE.md`, `docs/*.md`, `docs/architect/**`, `docs/superpowers/specs/*.md` take a lock around each edit: `until mkdir /tmp/kg-docs.lock 2>/dev/null; do sleep 2; done` ... `rmdir /tmp/kg-docs.lock`.
8. Lanes coordinate ONLY by marker files, never by messages. A task whose "Depends on" names other tasks starts with a wait in a subshell, for example `( until [ -f /tmp/kg-tr2/A1.done ]; do sleep 30; done )` (foreground; repeat the call if the tool times out; macOS has no `timeout` command). Waiting on several: `( until for t in A3 B4; do [ -f /tmp/kg-tr2/$t.done ] || exit 1; done; do sleep 30; done )`. A task's last step is `mkdir -p /tmp/kg-tr2 && touch /tmp/kg-tr2/<TASK>.done`. Never edit a file another lane owns (the index lists the owner of every file).
9. Never `console.log` in `src/` outside the CLI's own output functions (it corrupts the MCP stdio); use `log()` from `src/types.ts`.
10. No commit, no `git push`, no `bash install.sh`, no deploy: the lead does those. Never read or write anything of `/Users/kiet.phi/Documents/AC_Project/upcoz-mobile` outside REPO (in particular its live `.knowledge-graph/`). Tests never touch `~/.knowledge-graph`: a test that runs the CLI or a daemon sets `HOME` and `KG_SESSIONS_DIR` to temporary folders; no test starts a real `claude` or `ccs`; embeddings come from a fake (`{ embed: async () => ZERO }`) or `scripts/fake-ollama.ts`.
11. Every new `src/**/*.ts` file is in the `owns` list of its architecture module (task C1 writes `src/sync/sync-base.ts`, `src/sync/status.ts`, `src/sync/kg-format.ts` into M06 first).
12. Existing tests are not edited. If one fails after your change, fix your source.
13. A task is done when its "Done when" line in the index holds; report the exact command output that shows it.
14. Line numbers are as of commit `5a4da13` and drift as tasks land: find each spot by the quoted text.

Lane **store** (builder b1): A1 -> A2 -> A5 -> A3 -> A4. Test file of the lane: `scripts/sync-base-test.ts` (new; parts A, B, C, E selectable by argument) and, for A4, `scripts/sync-daemon-test.ts` (new).

---

### Task A1: the `sync_extra` column and a public `dbPath`

Spec R9 ("a new chunk column `sync_extra` (JSON; `kuzu.ts` and `surreal.ts` as links 6.2 does for `bead_links`)"); index decision 1 (`IStorage.dbPath`).

**Files:**
- Modify: `src/types.ts` (`StoredChunk.sync_extra?: string`)
- Modify: `src/storage/interface.ts` (`readonly dbPath: string` on `IStorage`)
- Modify: `src/storage/kuzu.ts` (`dbPath` public; schema, migration, `createChunk`, both `updateChunk` paths, `rowToChunk`, `flatRowToChunk`, the two vector-search column lists)
- Modify: `src/storage/surreal.ts` (`dbPath` public; field definition, `createChunk`, the update field map, the row mapping)
- Create: `scripts/sync-base-test.ts` (Part A)

**Depends on:** nothing.

- [ ] **Step 1: Create the test file with Part A.** `scripts/sync-base-test.ts`:

```ts
#!/usr/bin/env npx tsx
/**
 * Sync plumbing (team readiness sub-project 2, lane store). Source, temp folders, fake embedder, no Ollama.
 *   A  the sync_extra column, IStorage.dbPath                                (task A1)
 *   B  status file, kg_format, manifestTrackedLine                           (task A2)
 *   C  the auto-exporter under R3/R4/R5/R6/R9                                (task A3)
 *   E  kg init refusal, doctor line, the conflict hook text                  (task A5)
 * Run one part: npx tsx scripts/sync-base-test.ts B
 */
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, readdirSync, statSync, realpathSync } from 'fs';
import { join, dirname } from 'path';
import { tmpdir } from 'os';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { createStorage, type IStorage } from '../src/storage/interface.js';
import { EMBEDDING_DIMENSIONS } from '../src/types.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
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
const tmp = (p: string) => realpathSync(mkdtempSync(join(tmpdir(), p)));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function input(id: string, extra: Record<string, unknown> = {}): any {
  return {
    id, sync_id: `sync-${id}`, content: `content of ${id}`, summary: `summary ${id}`,
    embedding: ZERO, source: null, category: 'fact', domain: 'test', importance: 'medium',
    layer: 'core-knowledge', keywords: ['base'], entities: [], tags: [], version: 1,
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

// ---------------------------------------------------------------- Part A (A1)
async function partA(): Promise<void> {
  console.error('\n📋 Part A: the sync_extra column, IStorage.dbPath (A1)');
  await withDb('kg-base-a-', async (s, _syncDir, root) => {
    assert(s.dbPath === join(root, '.knowledge-graph', 'data', 'knowledge'), 'IStorage.dbPath is the path the storage was opened at', s.dbPath);
    const extra = '{"x_future":{"a":1}}';
    await s.createChunk(input('x1', { sync_extra: extra }));
    await s.createChunk(input('x2'));
    assert((await s.getChunk('x1'))?.sync_extra === extra, 'createChunk + getChunk keep sync_extra');
    assert((await s.getChunk('x2'))?.sync_extra === '', 'a chunk created without it reads ""');
    assert((await s.findChunkBySyncId('sync-x1'))?.sync_extra === extra, 'findChunkBySyncId returns it');
    assert((await s.listChunks({}, 10)).find((c) => c.id === 'x1')?.sync_extra === extra, 'listChunks returns it');
    await s.updateChunk('x1', { summary: 'set path' });
    assert((await s.getChunk('x1'))?.sync_extra === extra, 'updateChunk (SET path) keeps it');
    await s.updateChunk('x1', { embedding: ZERO, content: 'new content' });
    assert((await s.getChunk('x1'))?.sync_extra === extra, 'updateChunk (embedding path: delete + re-create) keeps it');
    await s.updateChunk('x1', { sync_extra: '' });
    assert((await s.getChunk('x1'))?.sync_extra === '', 'updateChunk can clear it');
  });
}

async function main(): Promise<void> {
  console.error('🧪 Sync base test');
  if (!only || only === 'A') await partA();
  // A2, A3, A5 add their parts here.
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
}
main().catch((e) => { console.error('Fatal error:', e); process.exit(1); });
```

(Unused imports at this point are used by later parts; tsx does not fail on them.)

- [ ] **Step 2: Run; expected FAIL** — `npx tsx scripts/sync-base-test.ts A`: the `dbPath` assertion fails (`undefined`), and `sync_extra` reads `undefined`.

- [ ] **Step 3: Implement.**
  - `src/types.ts`, in `StoredChunk` after `bead_links`:
    ```ts
      // === Unknown sync fields (team readiness R9) ===
      // JSON object of the fields a newer kg wrote into this chunk's sync file, '' when none. Kept so an
      // import + export round trip never drops a field this build does not know. Never written as a key.
      sync_extra?: string;
    ```
  - `src/storage/interface.ts`: first member of `IStorage`: `/** Where the database lives; the sync base map sits beside it (<dbPath>.synced.json). */ readonly dbPath: string;`
  - `src/storage/kuzu.ts`: `private dbPath: string;` -> `readonly dbPath: string;`. In `CREATE NODE TABLE Chunk` add `sync_extra STRING DEFAULT '',` after `bead_links STRING[],`. After the `bead_links` migration add `await this.run("ALTER TABLE Chunk ADD sync_extra STRING DEFAULT ''");` with the comment `// Migration: unknown sync fields (team readiness R9) — JSON, '' = none`. In `createChunk`: `sync_extra: $sync_extra,` in the CREATE map and `sync_extra: chunk.sync_extra ?? '',` in the params. In `updateChunk`'s embedding path: `sync_extra: merged.sync_extra,` in the re-create call. In its SET path, after the `bead_links` clause:
    ```ts
      if (updates.sync_extra !== undefined) {
        setClauses.push('c.sync_extra = $sync_extra');
        params.sync_extra = updates.sync_extra;
      }
    ```
    In both vector-search queries add `node.sync_extra AS sync_extra,` after `node.bead_links AS bead_links,`. `rowToChunk`: `sync_extra: (row['c.sync_extra'] ?? row['related.sync_extra'] ?? '') as string,`; `flatRowToChunk`: `sync_extra: (row['sync_extra'] ?? '') as string,`.
  - `src/storage/surreal.ts`: `private dbPath` -> `readonly dbPath`. After the `bead_links` field definitions: ``await db.query(`DEFINE FIELD IF NOT EXISTS sync_extra ON chunk TYPE string DEFAULT ''`);``. In `createChunk`: `sync_extra: $sync_extra` in the CONTENT and `sync_extra: chunk.sync_extra ?? ''` in the params. In the update field map add `['sync_extra', 'sync_extra'],`. In the row mapping: `sync_extra: (row.sync_extra ?? '') as string,`.
  - Any other class that `implements IStorage`: `grep -rn "implements IStorage" src scripts` lists only the two above (checked at `5a4da13`).

- [ ] **Step 4: Run; expected PASS.** `npx tsx scripts/sync-base-test.ts A` -> `0 failed`; `npx tsc --noEmit -p .` exit 0; `npx tsx scripts/sync-dataloss-test.ts` exit 0 (the migration runs on every open).

- [ ] **Step 5: Marker.** `mkdir -p /tmp/kg-tr2 && touch /tmp/kg-tr2/A1.done`

---

### Task A2: the status file, `kg_format`, `KG_FORMAT`, the tracked-manifest line

Spec 6 (the status-file shape), R4 (`git_conflict`), R7 (doctor's line), R9 (`kg_format`, `KG_FORMAT`); index decisions 6, 7, 10.

**Files:**
- Create: `src/sync/status.ts`, `src/sync/kg-format.ts`
- Modify: `src/version.ts` (`KG_FORMAT`)
- Modify: `src/project.ts` (`ProjectConfig.kg_format?`, `initProject` writes it, `ensureGitignoreEntries` adds `.knowledge-graph/sync/.status.json`)
- Test: `scripts/sync-base-test.ts` (Part B)

**Depends on:** A1 (same lane).

- [ ] **Step 1: Write the failing test.** Add to `scripts/sync-base-test.ts`: `import * as status from '../src/sync/status.js'; import * as kgf from '../src/sync/kg-format.js'; import { KG_FORMAT } from '../src/version.js';` and:

```ts
// ---------------------------------------------------------------- Part B (A2)
async function partB(): Promise<void> {
  console.error('\n📋 Part B: status file, kg_format, manifestTrackedLine (A2)');
  const dir = tmp('kg-base-b-');
  try {
    const syncDir = join(dir, 'sync');
    mkdirSync(join(syncDir, 'chunks'), { recursive: true });
    const sp = join(syncDir, '.status.json');
    let s = status.readStatus(syncDir);
    assert(s.git_conflict.length === 0 && s.export_refused === null && Array.isArray(s.export_failed) && Array.isArray(s.import_deferred) && s.import_failed === null, 'readStatus: the empty shape of spec 6 when the file is missing');

    writeFileSync(join(syncDir, 'chunks', 'a.json'), '<<<<<<< ours');
    writeFileSync(join(syncDir, 'chunks', 'b.json'), '{"ok":1}');
    s = status.refreshStatus(syncDir, { gitConflictAdd: ['chunks/a.json', 'chunks/b.json', 'chunks/gone.json'] });
    assert(JSON.stringify(s.git_conflict) === '["chunks/a.json"]' && existsSync(sp), 'refreshStatus keeps only listed files that exist and do not parse');
    const onDisk = JSON.parse(readFileSync(sp, 'utf-8'));
    assert(!!onDisk.updated_at && 'export_failed' in onDisk && 'import_deferred' in onDisk && 'import_failed' in onDisk, 'the file has every key of spec 6', JSON.stringify(onDisk));

    s = status.refreshStatus(syncDir, { exportRefused: 'this project needs kg format 2, this kg has 1: update kg' });
    assert(s.export_refused?.includes('needs kg format 2') === true && s.git_conflict.length === 1, 'exportRefused set, git_conflict kept');
    writeFileSync(join(syncDir, 'chunks', 'a.json'), '{"fixed":true}');
    s = status.refreshStatus(syncDir, { exportRefused: null });
    assert(s.git_conflict.length === 0 && s.export_refused === null && !existsSync(sp), 'nothing to report -> the file is deleted (decision 6)');
    s = status.refreshStatus(syncDir, {});
    assert(!existsSync(sp), 'an empty refresh writes no file');

    // kg_format
    const cfg = join(dir, 'config.json');
    writeFileSync(cfg, JSON.stringify({ version: 2, project_id: 'p', project_name: 'p' }, null, 2) + '\n');
    assert(KG_FORMAT === 1 && kgf.readProjectFormat(cfg) === 0, 'KG_FORMAT is 1; a config without kg_format reads as 0');
    assert(kgf.readProjectFormat(join(dir, 'missing.json')) === 0, 'a missing config reads as 0');
    assert(kgf.raiseProjectFormat(cfg, 1) === true && JSON.parse(readFileSync(cfg, 'utf-8')).kg_format === 1 && JSON.parse(readFileSync(cfg, 'utf-8')).project_id === 'p', 'raiseProjectFormat writes kg_format and keeps the other keys');
    const m0 = statSync(cfg).mtimeMs;
    await sleep(20);
    assert(kgf.raiseProjectFormat(cfg, 1) === false && statSync(cfg).mtimeMs === m0, 'equal format: no write');
    writeFileSync(cfg, JSON.stringify({ version: 2, kg_format: 3 }));
    assert(kgf.raiseProjectFormat(cfg, 1) === false && kgf.readProjectFormat(cfg) === 3, 'a newer project is never lowered');
    assert(kgf.formatRefusal(3, 1) === 'this project needs kg format 3, this kg has 1: update kg' && kgf.formatRefusal(1, 1) === null && kgf.formatRefusal(0, 1) === null, 'formatRefusal: text only when the project is newer');
    assert(kgf.writeGuardFor(cfg, 1)() !== null && kgf.writeGuardFor(cfg, 3)() === null, 'writeGuardFor reads the config at each call');
    mkdirSync(join(dir, 'proj', '.knowledge-graph'), { recursive: true });
    writeFileSync(join(dir, 'proj', '.knowledge-graph', 'config.json'), JSON.stringify({ kg_format: 5 }));
    assert(kgf.initFormatRefusal(join(dir, 'proj'), 1)?.includes('needs kg format 5') === true && kgf.initFormatRefusal(join(dir, 'none'), 1) === null, 'initFormatRefusal: refuses an existing newer project only');

    // manifestTrackedLine
    const repo = join(dir, 'repo');
    mkdirSync(join(repo, '.knowledge-graph', 'sync'), { recursive: true });
    spawnSync('git', ['init', '-q'], { cwd: repo });
    writeFileSync(join(repo, '.knowledge-graph', 'sync', 'manifest.json'), '{}');
    assert(status.manifestTrackedLine(repo) === null, 'untracked manifest: no line');
    spawnSync('git', ['add', '.knowledge-graph/sync/manifest.json'], { cwd: repo });
    const line = status.manifestTrackedLine(repo) ?? '';
    assert(line.includes('git rm --cached .knowledge-graph/sync/manifest.json') && line.includes('git checkout -- .knowledge-graph/sync/manifest.json'), 'tracked manifest: the owner step and the teammate step (decision 10)', line);
    assert(status.manifestTrackedLine(join(dir, 'proj')) === null, 'not a git work tree: no line');
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
```

and `if (!only || only === 'B') await partB();`.

- [ ] **Step 2: Run; expected FAIL** — `npx tsx scripts/sync-base-test.ts B`: `Cannot find module '../src/sync/status.js'`.

- [ ] **Step 3: Implement `src/version.ts`.** Append:

```ts
/**
 * Team readiness R9: the sync format this build reads and writes. Raise it with every change that adds a
 * synced field or changes a shipped artifact. A project's `.knowledge-graph/config.json` carries
 * `kg_format` (the daemon raises it to this value at start); a kg whose KG_FORMAT is lower still imports
 * but never exports into that project, and its `kg init` refuses.
 */
export const KG_FORMAT = 1;
```

- [ ] **Step 4: Implement `src/sync/kg-format.ts`.**

```ts
import { existsSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { KG_FORMAT } from '../version.js';

/** The project's kg_format from config.json; missing file, field or a broken file -> 0. */
export function readProjectFormat(configPath: string): number {
  try {
    const v = JSON.parse(readFileSync(configPath, 'utf-8')).kg_format;
    return typeof v === 'number' && Number.isFinite(v) ? v : 0;
  } catch {
    return 0;
  }
}

/** Raise the project's kg_format to `own` when it is lower (keeps every other key). Returns true when it wrote. */
export function raiseProjectFormat(configPath: string, own: number = KG_FORMAT): boolean {
  if (!existsSync(configPath)) return false;
  let cfg: Record<string, unknown>;
  try { cfg = JSON.parse(readFileSync(configPath, 'utf-8')); } catch { return false; }
  const cur = typeof cfg.kg_format === 'number' ? cfg.kg_format : 0;
  if (cur >= own) return false;
  cfg.kg_format = own;
  writeFileSync(configPath, JSON.stringify(cfg, null, 2) + '\n', 'utf-8');
  return true;
}

/** The refusal text when the project is newer than this kg, else null. */
export function formatRefusal(projectFormat: number, own: number = KG_FORMAT): string | null {
  return projectFormat > own ? `this project needs kg format ${projectFormat}, this kg has ${own}: update kg` : null;
}

/** A write guard for the exporter: reads config.json at every call, so a pulled raise is seen mid-session. */
export function writeGuardFor(configPath: string, own: number = KG_FORMAT): () => string | null {
  return () => formatRefusal(readProjectFormat(configPath), own);
}

/** `kg init` in a folder whose existing project is newer than this kg: the refusal text, else null. */
export function initFormatRefusal(targetDir: string, own: number = KG_FORMAT): string | null {
  const cfg = join(targetDir, '.knowledge-graph', 'config.json');
  return existsSync(cfg) ? formatRefusal(readProjectFormat(cfg), own) : null;
}
```

- [ ] **Step 5: Implement `src/sync/status.ts`.**

```ts
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'fs';
import { join } from 'path';
import { spawnSync } from 'child_process';
import { log } from '../types.js';

/**
 * Team readiness section 6: one per-machine file, `.knowledge-graph/sync/.status.json`, that says what
 * sync could not do. Sub-project 2 fills `git_conflict` (R4) and `export_refused` (R9); sub-project 3
 * fills `export_failed`, `import_deferred` and `import_failed` and shows the file in the prompt hook and
 * `kg sync status`. The file exists only while it reports something (index decision 6). It holds ids,
 * file names and messages, never content.
 */
export interface SyncStatus {
  updated_at: string;
  export_failed: Array<{ sync_id: string; error: string; since: string; attempts: number }>;
  git_conflict: string[];
  import_deferred: Array<{ sync_id: string; reason: string }>;
  export_refused: string | null;
  import_failed: string | null;
}

export const STATUS_FILE = '.status.json';

function empty(): SyncStatus {
  return { updated_at: '', export_failed: [], git_conflict: [], import_deferred: [], export_refused: null, import_failed: null };
}

export function readStatus(syncDir: string): SyncStatus {
  const p = join(syncDir, STATUS_FILE);
  if (!existsSync(p)) return empty();
  try {
    return { ...empty(), ...(JSON.parse(readFileSync(p, 'utf-8')) as Partial<SyncStatus>) };
  } catch {
    return empty();
  }
}

function hasProblem(s: SyncStatus): boolean {
  return s.export_failed.length > 0 || s.git_conflict.length > 0 || s.import_deferred.length > 0 || !!s.export_refused || !!s.import_failed;
}

/** Write the whole file, or delete it when nothing is left to report. Never throws. */
export function writeStatus(syncDir: string, s: SyncStatus): void {
  const p = join(syncDir, STATUS_FILE);
  try {
    if (!hasProblem(s)) { if (existsSync(p)) unlinkSync(p); return; }
    writeFileSync(p, JSON.stringify({ ...s, updated_at: new Date().toISOString() }, null, 2) + '\n', 'utf-8');
  } catch (e) {
    log('writeStatus failed:', e);
  }
}

function stillUnparseable(syncDir: string, rel: string): boolean {
  const p = join(syncDir, rel);
  if (!existsSync(p)) return false;
  try { JSON.parse(readFileSync(p, 'utf-8')); return false; } catch { return true; }
}

/**
 * Merge news into the file: `gitConflictAdd` joins the listed files, and every listed file that now
 * parses (or is gone) drops out; `exportRefused`, when the key is present, replaces the refusal.
 */
export function refreshStatus(syncDir: string, patch: { gitConflictAdd?: string[]; exportRefused?: string | null }): SyncStatus {
  const s = readStatus(syncDir);
  const all = new Set([...s.git_conflict, ...(patch.gitConflictAdd ?? [])]);
  s.git_conflict = [...all].filter((rel) => stillUnparseable(syncDir, rel)).sort();
  if ('exportRefused' in patch) s.export_refused = patch.exportRefused ?? null;
  writeStatus(syncDir, s);
  return s;
}

/**
 * Spec R7: where `sync/manifest.json` is still tracked (upcoz-mobile), the line `kg doctor` prints: the
 * owner's one-time `git rm --cached` and, for a teammate whose next pull git refuses because the daemon
 * rewrote the tracked file, the `git checkout --` step (index decision 10). A local git read; null when
 * the file is not tracked, the folder is not a git work tree, or git is missing.
 */
export function manifestTrackedLine(projectDir: string): string | null {
  const rel = '.knowledge-graph/sync/manifest.json';
  const r = spawnSync('git', ['ls-files', '--error-unmatch', rel], { cwd: projectDir, encoding: 'utf-8' });
  if (r.status !== 0) return null;
  return `${rel} is tracked by git, but it is per machine. Project owner, once: git rm --cached ${rel}, keep the line ${rel} in .gitignore, commit. A teammate whose next pull is refused: git checkout -- ${rel}, then pull again.`;
}
```

- [ ] **Step 6: `src/project.ts`.** `ProjectConfig` gets `kg_format?: number; // team readiness R9 (KG_FORMAT of the kg that created or last raised it)`. `initProject` writes `kg_format: KG_FORMAT,` after `version: 1,` (import `KG_FORMAT` from `./version.js`). `ensureGitignoreEntries`' list gets `'.knowledge-graph/sync/.status.json',` after the `.conflicts.json` line, and its doc comment one clause: `sync/.status.json (local sync problems, team readiness section 6)`. The base map needs no line: it is under `data/` (index decision 1).

- [ ] **Step 7: Run; expected PASS.** `npx tsx scripts/sync-base-test.ts B` -> `0 failed`; Part A still passes; tsc exit 0; `npx tsx scripts/init-gitignore-test.ts` and `npx tsx scripts/project-root-test.ts A` exit 0 (if `init-gitignore-test` compares the exact list, that comparison must include the new line: it is an existing test, so stop and report the failing line instead of editing it; the lead decides).

- [ ] **Step 8: Marker.** `touch /tmp/kg-tr2/A2.done`

---

### Task A5: `kg init` refusal, doctor's tracked-manifest line, `kg sync import|resolve` output, `kg reset-db`, the conflict hook text

Spec R3 ("its jq line prints `kind` and `fields` instead of the two lifecycles"), R7 (doctor line), R9 ("its `kg init` refuses"); index decisions 1, 10, 11.

**Files:**
- Modify: `src/cli.ts` (`runInit`, `runDoctor`, `runSyncImport`, `runSyncResolve`, `runResetDb`)
- Modify: `scripts/setup-hooks.sh` (the `kg-sync-conflict-check.sh` heredoc only)
- Test: `scripts/sync-base-test.ts` (Part E)

**Depends on:** A2 (same lane); B1 (`( until [ -f /tmp/kg-tr2/B1.done ]; do sleep 30; done )`: the loose `formatConflictReport`).

- [ ] **Step 1: Write the failing test.** Add to `scripts/sync-base-test.ts`:

```ts
// ---------------------------------------------------------------- Part E (A5)
function cli(args: string[], cwd: string, home: string): { code: number; out: string } {
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, KG_SESSIONS_DIR: join(home, 'sessions'), OLLAMA_URL: 'http://127.0.0.1:9' };
  delete env.CLAUDE_PROJECT_DIR; // the CLI starts its project walk at $CLAUDE_PROJECT_DIR when set; here it must start at cwd
  const r = spawnSync('npx', ['tsx', join(ROOT, 'src', 'cli.ts'), ...args], { cwd, encoding: 'utf-8', env });
  return { code: r.status ?? 1, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

async function partE(): Promise<void> {
  console.error('\n📋 Part E: kg init refusal, doctor line, the conflict hook text (A5)');
  const dir = tmp('kg-base-e-');
  const home = join(dir, 'home');
  mkdirSync(home, { recursive: true });
  try {
    // kg init writes kg_format; an existing newer project is refused (R9).
    const fresh = join(dir, 'fresh');
    mkdirSync(fresh);
    let r = cli(['init'], fresh, home);
    assert(r.code === 0 && JSON.parse(readFileSync(join(fresh, '.knowledge-graph', 'config.json'), 'utf-8')).kg_format === 1, 'kg init writes kg_format', r.out);
    const newer = join(dir, 'newer');
    mkdirSync(join(newer, '.knowledge-graph'), { recursive: true });
    writeFileSync(join(newer, '.knowledge-graph', 'config.json'), JSON.stringify({ version: 2, project_id: 'n', project_name: 'n', kg_format: 99 }));
    r = cli(['init'], newer, home);
    assert(r.code === 1 && r.out.includes('this project needs kg format 99, this kg has 1: update kg'), 'kg init refuses a newer project (R9)', r.out);

    // kg doctor prints the tracked-manifest line (R7).
    const repo = join(dir, 'repo');
    mkdirSync(repo);
    spawnSync('git', ['init', '-q'], { cwd: repo });
    cli(['init'], repo, home);
    spawnSync('git', ['add', '-f', '.knowledge-graph/sync/manifest.json'], { cwd: repo });
    r = cli(['doctor'], repo, home);
    assert(r.out.includes('git rm --cached .knowledge-graph/sync/manifest.json'), 'kg doctor prints the tracked-manifest line', r.out.slice(-1500));
    spawnSync('git', ['rm', '-q', '--cached', '.knowledge-graph/sync/manifest.json'], { cwd: repo });
    r = cli(['doctor'], repo, home);
    assert(!r.out.includes('git rm --cached .knowledge-graph/sync/manifest.json'), 'no line once it is untracked');

    // The conflict hook prints kind and fields (R3), never the old lifecycle keys.
    const hp = join(dir, 'hookproj');
    mkdirSync(join(hp, '.knowledge-graph', 'sync'), { recursive: true });
    writeFileSync(join(hp, '.knowledge-graph', 'config.json'), JSON.stringify({ project_id: 'h', project_name: 'h' }));
    const setup = spawnSync('bash', [join(ROOT, 'scripts', 'setup-hooks.sh')], { cwd: hp, encoding: 'utf-8', env: { ...process.env, HOME: home } });
    assert(setup.status === 0, 'setup-hooks.sh installs into a temp project', setup.stderr);
    writeFileSync(join(hp, '.knowledge-graph', 'sync', '.conflicts.json'), JSON.stringify([
      { sync_id: 'abcdef1234567', kind: 'edit', summary: 'rule one', fields: ['summary', 'lifecycle'], local_updated: '2026-12-09T01:00:00Z', remote_updated: '2026-12-09T02:00:00Z', detected_at: '2026-12-09T03:00:00Z' },
      { sync_id: '9876543210ab', kind: 'delete', summary: 'rule two', fields: [], local_updated: '2026-12-09T01:00:00Z', remote_updated: '', detected_at: '2026-12-09T03:00:00Z' },
    ]));
    const hook = spawnSync('bash', [join(hp, '.claude', 'hooks', 'kg-sync-conflict-check.sh')], { cwd: hp, input: '{}', encoding: 'utf-8', env: { ...process.env, HOME: home, CLAUDE_PROJECT_DIR: hp } });
    const text = `${hook.stdout}${hook.stderr}`;
    assert(text.includes('SYNC CONFLICTS DETECTED') && text.includes('edit') && text.includes('summary, lifecycle') && text.includes('delete') && text.includes('kg sync resolve abcdef12 keep-local'), 'hook: kind, fields and the resolve commands', text.slice(0, 1500));
    assert(!text.includes('null') && !text.includes('lifecycle states between local DB'), 'hook: no old lifecycle wording, no null', text.slice(0, 1500));
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
```

and `if (!only || only === 'E') await partE();`. Before running, read `scripts/workflow-hooks-test.ts` (how it installs hooks into a temp project and feeds a hook its stdin) and match its environment if this part's hook call differs.

- [ ] **Step 2: Run; expected FAIL** — `npx tsx scripts/sync-base-test.ts E`: `kg_format` is missing from the new config, the newer project prints "Already initialized" instead of the refusal, doctor prints no line, the hook prints `local: null`.

- [ ] **Step 3: Implement in `src/cli.ts`.**
  - `runInit`, before `initProject(...)`: `const refusal = initFormatRefusal(targetDir); if (refusal) { console.error(`Error: ${refusal}`); process.exit(1); }` (import `initFormatRefusal` from `./sync/kg-format.js`). This check comes before "Already initialized" so an older kg says why.
  - `runDoctor`: where the project is known (after the database check), `const tracked = manifestTrackedLine(project.projectDir); if (tracked) console.log(`  ${yellow}⚠${reset} Sync: ${tracked}`);` (import from `./sync/status.js`; use doctor's existing colour constants and warning style; read the function first and put the line in its sync/database section). Counted as a warning if doctor counts warnings.
  - `runSyncImport`: the inline result type's `blocked_chunks` element becomes `{ sync_id: string; summary: string; kind: string; fields: string[]; local_updated: string; remote_updated: string }`; the summary line says `Held back:` instead of `Blocked:`; `formatConflictReport(r.blocked_chunks)` stays.
  - `runSyncResolve`: on success print `Resolved <sync_id> (<kind>): <action>` from the result `{ sync_id, action, kind, summary }` (A4 makes the daemon return it); keep the error path.
  - `runResetDb`: after removing `dbPath` and its `.wal`, also remove `${dbPath}.synced.json` when present (the base map belongs to the database, index decision 1).
- [ ] **Step 4: Implement in `scripts/setup-hooks.sh`** (the `kg-sync-conflict-check.sh` heredoc, section "3. Check for lifecycle conflicts"): rename the comment to `# 3. Check for sync conflicts (.conflicts.json): both sides changed a chunk, or its file is gone`; replace the `jq` line with

```bash
      CONFLICT_DETAILS=$(jq -r '.[] | "  - \(.sync_id[:8]) (\(.kind // "edit")\(if ((.fields // []) | length) > 0 then ": " + ((.fields // []) | join(", ")) else "" end)) \(.summary)\n    local updated: \((.local_updated // "")[:10])  remote updated: \(if (.remote_updated // "") == "" then "-" else (.remote_updated[:10]) end)\n    Resolve: kg sync resolve \(.sync_id[:8]) keep-local  OR  kg sync resolve \(.sync_id[:8]) accept-remote"' "$CONFLICTS_FILE" 2>/dev/null)
```

  and the paragraph that follows with

```bash
      LIFECYCLE_CONTEXT="KG SYNC CONFLICTS ($CONFLICT_COUNT chunk(s) held back from sync import):\n$CONFLICT_DETAILS\n\nedit: this machine and the pulled file both changed the chunk since the last sync (the fields listed differ).\ndelete: the chunk's file is gone but the chunk changed here since the last sync.\nThe user must choose which version to keep for each one. Run the kg sync resolve commands shown above.\n"
```

  Keep the variable name `LIFECYCLE_CONTEXT` (three later lines use it) and every `SYNC CONFLICTS DETECTED — RESOLVE BEFORE PROCEEDING` line as they are (spec R3: "the hook text keeps its wording"). In the third `FULL_CONTEXT` line change "these lifecycle conflicts" to "these sync conflicts".

- [ ] **Step 5: Run; expected PASS.** `npx tsx scripts/sync-base-test.ts E` -> `0 failed`; parts A, B pass; tsc exit 0 except `src/daemon.ts` errors if A4 has not landed; `npx tsx scripts/workflow-hooks-test.ts` exit 0 (needs `npm run build` first, under the build lock; it counts hook registrations, which this task does not change).

- [ ] **Step 6: Marker.** `touch /tmp/kg-tr2/A5.done`

---

### Task A3: the auto-exporter under R3, R4, R5, R6, R9

Spec R3 ("the pending export of such a chunk stays queued and is skipped while the entry exists"), R4, R5, R6, R9 ("a kg with a lower `KG_FORMAT` still imports but never exports"); index decisions 4, 6.

**Files:**
- Modify: `src/sync/auto-export.ts`
- Test: `scripts/sync-base-test.ts` (Part C)

**Depends on:** A5 (same lane); B3 (`( until [ -f /tmp/kg-tr2/B3.done ]; do sleep 30; done )`: `exportChunkToFile` outcomes, `syncEdgeFiles`, `loadSyncBase`, `readConflictIds`). B4 runs beside it.

- [ ] **Step 1: Write the failing test.** Add `import { createAutoExporter } from '../src/sync/auto-export.js'; import { exportAll } from '../src/sync/export.js'; import { importAll, importIfNewer } from '../src/sync/import.js';` and:

```ts
// ---------------------------------------------------------------- Part C (A3)
async function partC(): Promise<void> {
  console.error('\n📋 Part C: the auto-exporter under R3/R4/R5/R6/R9 (A3)');
  await withDb('kg-base-c-', async (s, syncDir) => {
    for (const id of ['c1', 'c2', 'c3']) await s.createChunk(input(id));
    await s.createRelation('c1', 'c2', 'DEPENDS_ON');
    await exportAll(s, syncDir);
    await importAll(syncDir, s, embedder, linker, {} as any);
    const file = (id: string) => join(syncDir, 'chunks', `sync-${id}.json`);
    let refusal: string | null = null;
    const exporter = createAutoExporter(s, syncDir, {
      beforeWrite: (protect) => importIfNewer(syncDir, s, embedder, linker, {} as any, { protectSyncIds: protect }).then(() => undefined),
      writeGuard: () => refusal,
    });
    try {
      // R5: a confidence-only change queues an export that writes nothing.
      const m1 = statSync(file('c1')).mtimeMs;
      await sleep(20);
      await s.updateChunk('c1', { confidence: 0.9, validation_count: 1 });
      exporter.queueChunkExport('c1');
      await exporter.flush();
      assert(statSync(file('c1')).mtimeMs === m1, 'R5: knowledge_validate touches no file');

      // R9: under a refusal nothing is written (not even a removal) and the work stays queued.
      refusal = 'this project needs kg format 2, this kg has 1: update kg';
      await s.updateChunk('c2', { summary: 'refused edit', version: 2 });
      exporter.queueChunkExport('c2');
      exporter.queueChunkRemoval('sync-c3');
      await exporter.flush();
      const st = JSON.parse(readFileSync(join(syncDir, '.status.json'), 'utf-8'));
      assert(JSON.parse(readFileSync(file('c2'), 'utf-8')).summary === 'summary c2' && existsSync(file('c3')), 'R9: no write, no removal', JSON.stringify(st));
      assert(st.export_refused === refusal && exporter.pendingChunkIds().includes('c2'), 'R9: status export_refused, the chunk still pending');
      refusal = null;
      await exporter.flush();
      assert(JSON.parse(readFileSync(file('c2'), 'utf-8')).summary === 'refused edit' && !existsSync(file('c3')) && !existsSync(join(syncDir, '.status.json')), 'R9 lifted: the queued work is written, the status file cleared');

      // R3: a chunk listed in .conflicts.json is held, not written.
      writeFileSync(join(syncDir, '.conflicts.json'), JSON.stringify([{ sync_id: 'sync-c1', kind: 'edit', summary: 's', fields: ['summary'], local_updated: '', remote_updated: '', detected_at: '' }]));
      await s.updateChunk('c1', { summary: 'held', version: 2 });
      exporter.queueChunkExport('c1');
      await exporter.flush();
      assert(JSON.parse(readFileSync(file('c1'), 'utf-8')).summary === 'summary c1' && exporter.pendingChunkIds().includes('c1'), 'R3: held while the entry exists, still pending');
      rmSync(join(syncDir, '.conflicts.json'));
      await exporter.flush();
      assert(JSON.parse(readFileSync(file('c1'), 'utf-8')).summary === 'held' && !exporter.pendingChunkIds().includes('c1'), 'R3: written once the entry is gone');

      // R4: a marker file is never written over; the chunk stays pending and git_conflict lists it.
      writeFileSync(file('c2'), '<<<<<<< ours\n{}\n=======\n{}\n>>>>>>> theirs\n');
      const marker = readFileSync(file('c2'), 'utf-8');
      await s.updateChunk('c2', { summary: 'after markers', version: 3 });
      exporter.queueChunkExport('c2');
      await exporter.flush();
      assert(readFileSync(file('c2'), 'utf-8') === marker && exporter.pendingChunkIds().includes('c2'), 'R4: marker file byte-identical, chunk pending');
      assert(JSON.parse(readFileSync(join(syncDir, '.status.json'), 'utf-8')).git_conflict.includes('chunks/sync-c2.json'), 'R4: git_conflict in the status file');

      // R6: an edge refresh writes only the new edge file.
      const edgesDir = join(syncDir, 'edges');
      const before = new Map(readdirSync(edgesDir).map((f) => [f, statSync(join(edgesDir, f)).mtimeMs]));
      await sleep(20);
      await s.createRelation('c2', 'c1', 'DEPENDS_ON');
      exporter.queueEdgeRefresh();
      await exporter.flush();
      const after = readdirSync(edgesDir);
      assert(after.length === before.size + 1 && [...before].every(([f, m]) => statSync(join(edgesDir, f)).mtimeMs === m), 'R6: one new edge file, the others untouched');
    } finally { exporter.destroy(); }
  });
}
```

and `if (!only || only === 'C') await partC();`.

- [ ] **Step 2: Run; expected FAIL** — `npx tsx scripts/sync-base-test.ts C`: `exporter.pendingChunkIds is not a function`, and the R9 step writes `c2`.

- [ ] **Step 3: Implement in `src/sync/auto-export.ts`.**
  - Imports: `exportChunkToFile, removeChunkFile, syncEdgeFiles` from `./export.js` (drop `exportEdge`, `computeEdgeHash`, `stableStringify`, `writeFileSync`, `readdirSync`, `unlinkSync` if unused after the change); `loadSyncBase` from `./sync-base.js`; `readConflictIds` from `./merge.js`; `refreshStatus` from `./status.js`.
  - `AutoExporter` gains `/** Local chunk ids still queued (a write refused or held). */ pendingChunkIds(): string[];` implemented as `return [...pendingExports];`.
  - `AutoExporterOptions` gains `/** R9: returns a refusal while this kg is older than the project; nothing is written then. */ writeGuard?: () => string | null;`
  - In `runFlush`, right after the "Nothing to do" return:

```ts
    // R9: an older kg never writes into a newer project, not even a removal. Everything stays queued.
    const refusal = opts.writeGuard?.() ?? null;
    if (refusal) {
      for (const id of chunkIds) pendingExports.add(id);
      for (const sid of removalSyncIds) pendingRemovals.add(sid);
      for (const sha of attachExports) pendingAttachExports.add(sha);
      for (const sha of attachRemovals) pendingAttachRemovals.add(sha);
      if (doEdgeRefresh) edgeRefreshNeeded = true;
      refreshStatus(syncDir, { exportRefused: refusal });
      log(`AutoExporter: export refused — ${refusal}`);
      return;
    }
```

    (no `scheduleFlush()` here: the next queue call or flush retries; a timer would spin.)
  - Step 1 (removals) and step 2 (`beforeWrite`) stay as they are. Then, before exporting chunks:

```ts
    // The base map is read AFTER the pre-write import, which saved its own changes to it.
    const base = await loadSyncBase(storage);
    for (const sid of removalSyncIds) base.drop(sid);
    const held = readConflictIds(syncDir);   // R3: chunks a person must resolve first
    const markers: string[] = [];
```

  - The chunk loop: after the existing `chunk` / layer / `sync_id` checks,

```ts
        if (held.has(chunk.sync_id)) { pendingExports.add(chunkId); continue; }
        const out = await exportChunkToFile(chunk, syncDir, { base });
        if (out === 'written') { touched.push(chunkRelPath(chunk.sync_id)); exportedCount++; }
        else if (out === 'refused_marker') { pendingExports.add(chunkId); markers.push(chunkRelPath(chunk.sync_id)); }
```

  - The edge refresh block becomes:

```ts
    if (doEdgeRefresh) {
      try {
        const r = await syncEdgeFiles(storage, syncDir);   // R6: only missing files written, dangling ones removed
        touched.push(...r.touched);
        log(`AutoExporter: edge files in sync (${r.wanted} wanted, ${r.touched.length} touched)`);
      } catch (e) {
        log('AutoExporter: edge refresh failed:', e);
      }
    }
```

  - After the attachment loops and before `updateManifest`: `base.save();`. After `updateManifest`: `refreshStatus(syncDir, { gitConflictAdd: markers, exportRefused: null });`.
  - Re-adding a held or refused chunk id inside `runFlush` never calls `scheduleFlush()`.

- [ ] **Step 4: Run; expected PASS.** `npx tsx scripts/sync-base-test.ts C` -> `0 failed`; parts A, B, E pass; tsc exit 0 (except `src/daemon.ts` until A4); `npx tsx scripts/sync-dataloss-test.ts` and `npx tsx scripts/sync-gate-test.ts` exit 0.

- [ ] **Step 5: Marker.** `touch /tmp/kg-tr2/A3.done`

---

### Task A4: the daemon: R2, R7, the format raise and guard, `kg sync resolve`

Spec R2, R7, R9 ("the daemon raises the project's value to its own at start"), R3 (`kg sync resolve`); index decisions 7, 9, 11; risk 2.

**Files:**
- Modify: `src/daemon.ts`
- Create: `scripts/sync-daemon-test.ts`

**Depends on:** A3 (same lane); B4 (`( until [ -f /tmp/kg-tr2/B4.done ]; do sleep 30; done )`: `importPulled`, `resolveConflict`, `ImportOptions.writeGuard`).

- [ ] **Step 1: Write the failing test.** `scripts/sync-daemon-test.ts` (runs against `dist/`, with `scripts/fake-ollama.ts` through `scripts/fixtures/pr-daemon.ts`):

```ts
#!/usr/bin/env npx tsx
/**
 * The daemon's sync wiring (team readiness sub-project 2, task A4). Needs `npm run build`.
 * A temp project, a temp daemon from dist/ with the fake Ollama, KG_SESSIONS_DIR and HOME in temp folders.
 *   R9 the daemon raises kg_format at start; a newer project refuses every write
 *   R7 a fresh folder without manifest.json imports its sync files at start
 *   R2 a mutating call imports a pulled file first (an issue_update right after a pull keeps both changes)
 *   R3 sync_resolve answers through resolveConflict
 */
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, readdirSync, realpathSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { startTempDaemon } from './fixtures/pr-daemon.js';
import { stableStringify, computeContentHash } from '../src/sync/format.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(fn: () => T | Promise<T>, ok: (v: T) => boolean, ms = 6000): Promise<T> {
  const end = Date.now() + ms;
  let v = await fn();
  while (!ok(v) && Date.now() < end) { await sleep(100); v = await fn(); }
  return v;
}

async function main(): Promise<void> {
  console.error('🧪 Sync daemon test');
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'kg-sync-daemon-')));
  process.env.HOME = join(root, 'home');
  process.env.KG_SESSIONS_DIR = join(root, 'sessions');
  mkdirSync(process.env.HOME, { recursive: true });
  const proj = join(root, 'proj');
  const kgDir = join(proj, '.knowledge-graph');
  const syncDir = join(kgDir, 'sync');
  mkdirSync(join(syncDir, 'chunks'), { recursive: true });
  const cfgPath = join(kgDir, 'config.json');
  writeFileSync(cfgPath, JSON.stringify({ version: 2, project_id: 'sync-daemon', project_name: 'sync-daemon', created_at: '2026-12-10T00:00:00Z', daemon: { port_range_start: 0, idle_timeout_ms: 60000 }, overrides: {} }, null, 2) + '\n');
  // A teammate's chunk, already in the sync folder of a fresh clone: no manifest.json (R7).
  const pre = { sync_id: 'pre-1', version: 1, content: 'pre-existing knowledge', content_hash: computeContentHash('pre-existing knowledge'), summary: 'pre-existing', domain: 'test', category: 'fact', importance: 'medium', layer: 'core-knowledge', keywords: ['pre'], entities: [], tags: [], lifecycle: 'active', source: '', created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-01T00:00:00.000Z' };
  writeFileSync(join(syncDir, 'chunks', 'pre-1.json'), stableStringify(pre) + '\n');

  const d = await startTempDaemon(proj);
  try {
    assert(JSON.parse(readFileSync(cfgPath, 'utf-8')).kg_format === 1, 'R9: the daemon raised kg_format to 1 at start');
    const list = await until(() => d.rpc('knowledge_list', {}) as Promise<any>, (v) => JSON.stringify(v).includes('pre-existing'));
    assert(JSON.stringify(list).includes('pre-existing'), 'R7: a sync folder without manifest.json is imported at start');

    const created: any = await d.rpc('issue_create', { title: 'Daemon R2 bead', description: 'r2 check', priority: 'p2' });
    const ref: string = created.issue_ref;
    const fileOfRef = () => readdirSync(join(syncDir, 'chunks')).map((f) => join(syncDir, 'chunks', f)).find((p) => { try { return JSON.parse(readFileSync(p, 'utf-8')).issue_ref === ref; } catch { return false; } });
    const path = await until(fileOfRef, (p) => !!p);
    assert(!!path, 'issue_create exported its file', ref);

    // A teammate's pull changes the status in the file.
    const f = JSON.parse(readFileSync(path!, 'utf-8'));
    writeFileSync(path!, stableStringify({ ...f, issue_status: 'in_progress', version: f.version + 1, updated_at: new Date().toISOString() }) + '\n');
    await d.rpc('issue_update', { issue_ref: ref, priority: 'p0' });
    const shown: any = await d.rpc('issue_show', { issue_ref: ref });
    const issue = shown.issue ?? shown;
    assert(issue.status === 'in_progress' && issue.priority === 'p0', 'R2: the pulled status and the local priority both survive', JSON.stringify(issue).slice(0, 400));
    const onDisk = await until(() => JSON.parse(readFileSync(path!, 'utf-8')), (v: any) => v.issue_priority === 'p0');
    assert(onDisk.issue_status === 'in_progress' && onDisk.issue_priority === 'p0', 'R2: the file carries both');

    // R9: a newer project (a teammate raised kg_format) refuses every write.
    writeFileSync(cfgPath, JSON.stringify({ ...JSON.parse(readFileSync(cfgPath, 'utf-8')), kg_format: 99 }, null, 2) + '\n');
    await d.rpc('issue_update', { issue_ref: ref, priority: 'p1' });
    const st: any = await until(() => existsSync(join(syncDir, '.status.json')) ? JSON.parse(readFileSync(join(syncDir, '.status.json'), 'utf-8')) : null, (v) => !!v);
    assert(st?.export_refused === 'this project needs kg format 99, this kg has 1: update kg', 'R9: status export_refused', JSON.stringify(st));
    assert(JSON.parse(readFileSync(path!, 'utf-8')).issue_priority === 'p0', 'R9: the file is not written');
    writeFileSync(cfgPath, JSON.stringify({ ...JSON.parse(readFileSync(cfgPath, 'utf-8')), kg_format: 1 }, null, 2) + '\n');
    await d.rpc('issue_update', { issue_ref: ref, priority: 'p3' });
    const back = await until(() => JSON.parse(readFileSync(path!, 'utf-8')), (v: any) => v.issue_priority === 'p3');
    assert(back.issue_priority === 'p3' && !existsSync(join(syncDir, '.status.json')), 'R9 lifted: written again, status cleared');

    let err = '';
    try { await d.rpc('sync_resolve', { sync_id: 'zzzzzzzz', action: 'keep-local' }); } catch (e) { err = (e as Error).message; }
    assert(err.includes('No sync conflict'), 'sync_resolve goes through resolveConflict', err);
  } catch (e) {
    console.error(`  💥 ${e instanceof Error ? e.stack : e}`); failed++;
  } finally {
    await d.stop();
    rmSync(root, { recursive: true, force: true });
  }
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
}
main().catch((e) => { console.error('Fatal error:', e); process.exit(1); });
```

Before running, read `scripts/fixtures/pr-daemon.ts` (how `rpc` surfaces a JSON-RPC error: if it returns `{error}` instead of throwing, adapt the `sync_resolve` assertion to read it), the `issue_create` / `issue_show` handlers in `src/tools/issue.ts` (exact result shapes; adapt the two property reads, not the expectations), and `src/client.ts` `rpcCall`.

- [ ] **Step 2: Build and run; expected FAIL.** `until mkdir /tmp/kg-build.lock 2>/dev/null; do sleep 5; done; npm run build; rc=$?; rmdir /tmp/kg-build.lock` then `npx tsx scripts/sync-daemon-test.ts`: `kg_format` is missing, the R7 import never runs (no manifest), and R2 shows priority `p2` (today the pre-export import overwrites the local edit with the pulled file).

- [ ] **Step 3: Implement in `src/daemon.ts`.**
  - Imports: `importAllFlushed, importIfNewer, importPulled, resolveConflict` from `./sync/import.js` (drop `removeConflict` if unused); `raiseProjectFormat, writeGuardFor` from `./sync/kg-format.js`; `KG_FORMAT` from `./version.js`; `exportAll` statically from `./sync/export.js` if you replace the dynamic import. Remove imports your change leaves unused (`checkForNewerSyncFiles`, `SyncManifest`, `recordSelfWrites`, `chunkRelPath`, ...): `npx tsc --noEmit` with `noUnusedLocals` off will not tell you, so grep each.
  - Right after `const projectConfigPath = join(kgDir, 'config.json');`:

```ts
  // Team readiness R9: raise the project's kg_format to this build's (one line in the committed config,
  // carried by the next KG commit); an older kg then refuses to write here instead of dropping fields.
  try {
    if (raiseProjectFormat(projectConfigPath, KG_FORMAT)) fileLogger.info('sync', `kg_format raised to ${KG_FORMAT}`);
  } catch (e) {
    log('kg_format raise failed (non-fatal):', e);
  }
  const writeGuard = writeGuardFor(projectConfigPath, KG_FORMAT);
```

  - `runStartupDeltaImport` body becomes:

```ts
    try {
      const t0 = Date.now();
      // R7: a missing manifest means "never imported" (a fresh clone imports everything).
      const importResult = await importPulled(autoExporter, syncDir, storage, embedder, linker, config, { writeGuard });
      if (!importResult) { log('Sync: no newer sync files detected, skipping import'); return; }
      // ... today's two log lines and the conflict report, unchanged ...
    } catch (e) {
      log('Sync delta import failed (non-fatal):', e);
    }
```

  - `createAutoExporter(...)` options: add `writeGuard,` and pass `{ protectSyncIds, writeGuard }` to `importIfNewer` in `beforeWrite`.
  - `autoImportIfStale` takes `force = false`; the cooldown check becomes `if (!force && now - lastSyncCheckMs < SYNC_CHECK_COOLDOWN_MS) return;`; the manifest read and gate check inside are replaced by `importPulled(... , { writeGuard })` (it returns null when there is nothing to import; log only when it returned a result).
  - Before `dispatchRpc`:

```ts
  /**
   * Team readiness R2: every call that writes knowledge imports pulled files first, with no cooldown, so
   * a change is never made on a stale copy and then overwritten by the pre-export import. Reads keep the
   * 30 s cooldown for knowledge_* (decision 9 adds the four methods built after the spec).
   */
  const MUTATING_METHODS = new Set([
    'knowledge_store', 'knowledge_evolve', 'knowledge_delete', 'knowledge_validate', 'knowledge_promote', 'knowledge_link',
    'decision_record',
    'issue_create', 'issue_update', 'issue_close', 'issue_link', 'issue_approve', 'issue_steps_sync', 'issue_relate',
    'attachment_add', 'attachment_remove', 'attachment_gc',
  ]);
```

    and in `dispatchRpc` replace the `knowledge_` block with:

```ts
    if (MUTATING_METHODS.has(method)) {
      await autoImportIfStale(true);
    } else if (method.startsWith('knowledge_')) {
      await autoImportIfStale();
    }
```

  - `sync_import`: `importAllFlushed(autoExporter, syncDir, storage, embedder, linker, config, { writeGuard })`.
  - `sync_export` (not dry run): `const counts = await exportAll(storage, syncDir, { guard: writeGuard }); if (counts.refused) throw new Error(counts.refused); result = { chunks: counts.chunks, edges: counts.edges, dry_run: false, git_conflict: counts.git_conflict };`
  - `sync_resolve`: keep the two parameter checks; replace the rest of the case with `result = await resolveConflict(syncDir, storage, embedder, linker, resolveSyncId, resolveAction as 'keep-local' | 'accept-remote', { writeGuard });`.
- [ ] **Step 4: Build and run; expected PASS.** Build under the lock, then `npx tsx scripts/sync-daemon-test.ts` -> `0 failed`; `npx tsx scripts/daemon-integration-test.ts` exit 0; tsc exit 0 with no errors anywhere.
- [ ] **Step 5: Risk 2 check.** Run the daemon-starting tests that write their own `config.json`: `for t in goal links-anchor chunk-id self-heal session pr-gate pr-hook pr-export pr-validate; do npx tsx scripts/$t-test.ts >/tmp/kg-tr2-$t.out 2>&1; echo "$t exit=$?"; done`. A failure that reads like "working tree is dirty" / "config.json modified" means a fixture config lacks `kg_format`: report the file and line; do not edit the test (rule 12); the lead decides between adding `kg_format: 1` to that fixture and another fix.
- [ ] **Step 6: Marker.** `touch /tmp/kg-tr2/A4.done`
