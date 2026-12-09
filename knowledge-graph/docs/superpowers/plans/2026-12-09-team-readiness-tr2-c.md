# Team readiness sub-project 2, part c: architecture docs, the two-machine test, docs sync

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Index, lanes, owners, decisions: `docs/superpowers/plans/2026-12-09-team-readiness-tr2.md`. Rules for every task: part a, "Rules for every task". Spec: `docs/superpowers/specs/2026-12-09-kg-team-readiness-design.md` 8.2.

Lane **proof** (builder b3): C1 -> C2 -> C3. After `A4.done` and `B4.done` exist, this lane owns every file of the plan: a bug the two-machine test finds is fixed here, surgically, test first.

---

### Task C1: architecture docs (M06)

**Files:**
- Modify: `docs/architect/M06-git-sync-and-attachments/module.yaml`
- Create: `docs/architect/M06-git-sync-and-attachments/decisions/D002-sync-decided-by-content.yaml`

**Depends on:** nothing. Runs first so the checker accepts the three new `src/sync/*.ts` files the moment they land (part a rule 11).

- [ ] **Step 1: Run the checker; note today's result.** `node ~/.claude/skills/architect-docs/scripts/archdocs.mjs check 2>&1 | tail -3` (expected: 0 errors at `5a4da13`).
- [ ] **Step 2: Edit `module.yaml`** (docs lock, part a rule 7). `owns` gains, in sorted position: `"src/sync/kg-format.ts"`, `"src/sync/status.ts"`, `"src/sync/sync-base.ts"`. `responsibilities.does`: replace `"Detect lifecycle conflicts and skip those chunks"` with `"Take the file's side unless this database changed the same chunk since the last sync, judged by content; then hold it for a person"`, and add `"Merge attachment refs, blocked-by lists and bead links by their own rules"`, `"Never write over git conflict markers, never rewrite an unchanged file"`, `"Refuse to write into a project whose kg format is newer"`. `build_note`: `"export, import, conflicts, attachments built; team readiness 2: content-decided sync, merge fields, stable edge files, kg_format"`.
- [ ] **Step 3: Create `D002-sync-decided-by-content.yaml`** with D001's keys:

```yaml
id: D002
title: "Changed here since the last sync is decided by content"
status: PROPOSED
date: null
decided_by: null
global_ref: null
context: "Two clones edit one project's knowledge. An update time cannot say which side changed a chunk: a confidence-only change stamps it, and an imported chunk keeps a teammate's clock."
options:
  - {id: A, summary: "Compare updated_at with last_import_at", pros: ["no new file"], cons: ["false conflicts after every validate","a teammate's future date blocks the chunk"]}
  - {id: B, summary: "Per-database map of projection hashes beside the database, three-way decide", pros: ["only real concurrent edits stop","merge fields never conflict","a local edit not yet exported is never reverted"], cons: ["one more file per database","an unchanged exported file removed by git stash -u reads as a teammate's delete"]}
chosen: B
consequences: ["Lifecycle travels like any field","An unchanged exported chunk whose file vanishes is deleted; a changed one is held as a delete conflict","Two databases on one sync folder keep separate maps"]
evidence: ["scripts/sync-rules-test.ts","scripts/team-sync-test.ts"]
supersedes: null
superseded_by: null
```

- [ ] **Step 4: Run the checker; expected 0 errors.** If it complains that an owned file does not exist yet, it is one of the three new files: keep the entry (they land within this sub-project), say so in the report, and run the checker again once `A2.done` and `B2.done` exist.
- [ ] **Step 5: Marker.** `mkdir -p /tmp/kg-tr2 && touch /tmp/kg-tr2/C1.done`

---

### Task C2: the two-machine test (`scripts/team-sync-test.ts`, T-0..T-7, T-10..T-13)

Spec 8.2; index decisions 5, 10. T-8 and T-9 belong to sub-project 3 and are not written here.

**Files:**
- Create: `scripts/fixtures/team-sync.ts`
- Create: `scripts/team-sync-test.ts`

**Depends on:** writing: nothing. Running green (Step 4): `( until for t in A3 B4; do [ -f /tmp/kg-tr2/$t.done ] || exit 1; done; do sleep 30; done )`.

- [ ] **Step 1: Write the fixture `scripts/fixtures/team-sync.ts`.**

```ts
/**
 * Two machines on one bare git remote (team readiness 8.2), each with its own KuzuDB and auto-exporter,
 * wired the way src/daemon.ts wires them: every write runs importPulled first (R2), the exporter's
 * beforeWrite is importIfNewer, both under one mutex per machine, the write guard reads the clone's
 * config.json. The exporter's debounce timer is disabled (its runExclusive drops the timer's flush), so a
 * test flushes explicitly with m.flush() and "before its flush" is exact. Temp folders only; real git.
 */
import { spawnSync } from 'child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { randomUUID } from 'crypto';
import { createStorage, type IStorage } from '../../src/storage/interface.js';
import { EMBEDDING_DIMENSIONS, type StoredChunk } from '../../src/types.js';
import { createAutoExporter, queueEvolveExports, type AutoExporter } from '../../src/sync/auto-export.js';
import { importIfNewer, importPulled, resolveConflict } from '../../src/sync/import.js';
import { writeGuardFor } from '../../src/sync/kg-format.js';
import type { ImportResult } from '../../src/sync/format.js';
import { ensureGitignoreEntries } from '../../src/project.js';
import { AsyncMutex } from '../../src/async-mutex.js';
import { handleEvolve } from '../../src/tools/evolve.js';

export const ZERO = new Array(EMBEDDING_DIMENSIONS).fill(0);
const embedder = { embed: async () => ZERO } as any;
const GIT_ENV = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_TERMINAL_PROMPT: '0', GIT_MERGE_AUTOEDIT: 'no' };

export interface GitResult { code: number; out: string }
export function git(cwd: string, ...args: string[]): GitResult {
  const r = spawnSync('git', args, { cwd, encoding: 'utf-8', env: GIT_ENV });
  return { code: r.status ?? 1, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

export function newTop(prefix: string): { top: string; bare: string } {
  const top = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  const bare = join(top, 'origin.git');
  git(top, 'init', '-q', '--bare', '-b', 'main', bare);
  return { top, bare };
}

export class Machine {
  readonly kgDir: string;
  readonly syncDir: string;
  readonly configPath: string;
  storage!: IStorage;
  exporter!: AutoExporter;
  /** The KG_FORMAT of this machine's "build" (T-12 raises it). */
  format = 1;
  private readonly mutex = new AsyncMutex();
  private readonly linker = { relinkChunk: async () => [] } as any;
  private readonly guard = (): string | null => writeGuardFor(this.configPath, this.format)();

  constructor(readonly name: string, readonly root: string) {
    this.kgDir = join(root, '.knowledge-graph');
    this.syncDir = join(this.kgDir, 'sync');
    this.configPath = join(this.kgDir, 'config.json');
  }

  async open(): Promise<this> {
    mkdirSync(join(this.syncDir, 'chunks'), { recursive: true });
    this.storage = await createStorage('kuzu', join(this.kgDir, 'data', 'knowledge'));
    this.exporter = createAutoExporter(this.storage, this.syncDir, {
      runExclusive: (() => Promise.resolve(undefined)) as any,
      beforeWrite: async (protect) => {
        await importIfNewer(this.syncDir, this.storage, embedder, this.linker, {} as any, { protectSyncIds: protect, writeGuard: this.guard });
      },
      writeGuard: this.guard,
    });
    return this;
  }

  /** The daemon's mutating path: import what was pulled (R2, no cooldown), then run `fn`. */
  write<T>(fn: () => Promise<T>): Promise<T> {
    return this.mutex.runExclusive(async () => {
      await importPulled(this.exporter, this.syncDir, this.storage, embedder, this.linker, {} as any, { writeGuard: this.guard });
      return fn();
    });
  }
  /** The daemon's startup import, or a read past the cooldown. */
  sync(): Promise<ImportResult | null> {
    return this.mutex.runExclusive(() => importPulled(this.exporter, this.syncDir, this.storage, embedder, this.linker, {} as any, { writeGuard: this.guard }));
  }
  flush(): Promise<void> { return this.mutex.runExclusive(() => this.exporter.flush()); }
  resolve(idOrPrefix: string, action: 'keep-local' | 'accept-remote') {
    return this.mutex.runExclusive(() => resolveConflict(this.syncDir, this.storage, embedder, this.linker, idOrPrefix, action, { writeGuard: this.guard }));
  }

  git(...args: string[]): GitResult { return git(this.root, ...args); }
  commit(msg: string): GitResult { this.git('add', '-A'); return this.git('commit', '-q', '-m', msg); }
  push(): GitResult { return this.git('push', '-q', 'origin', 'main'); }
  pull(): GitResult { return this.git('pull', '--no-rebase', '--no-edit', '-q', 'origin', 'main'); }
  porcelain(path = '.'): string[] { return this.git('status', '--porcelain', '--', path).out.split('\n').filter(Boolean); }

  find(sid: string): Promise<StoredChunk | null> { return this.storage.findChunkBySyncId(sid); }
  async byS(sid: string): Promise<StoredChunk> {
    const c = await this.storage.findChunkBySyncId(sid);
    if (!c) throw new Error(`${this.name}: no chunk ${sid}`);
    return c;
  }
  filePath(sid: string): string { return join(this.syncDir, 'chunks', `${sid}.json`); }
  rawFile(sid: string): string | null { return existsSync(this.filePath(sid)) ? readFileSync(this.filePath(sid), 'utf-8') : null; }
  fileOf(sid: string): any | null { const r = this.rawFile(sid); if (r === null) return null; try { return JSON.parse(r); } catch { return null; } }
  conflicts(): any[] { const p = join(this.syncDir, '.conflicts.json'); return existsSync(p) ? JSON.parse(readFileSync(p, 'utf-8')) : []; }
  status(): any | null { const p = join(this.syncDir, '.status.json'); return existsSync(p) ? JSON.parse(readFileSync(p, 'utf-8')) : null; }
  async edges(): Promise<string[]> {
    const out: string[] = [];
    for (const e of await this.storage.getAllEdges()) {
      if (e.auto_created === true || (e.auto_created as unknown) === 'true') continue;
      const a = await this.storage.getChunk(e.from);
      const b = await this.storage.getChunk(e.to);
      out.push(`${String(e.relation).toLowerCase()}:${a?.sync_id}>${b?.sync_id}`);
    }
    return out;
  }

  // Tool effects, addressed by sync_id (local ids differ between machines). Call them inside write().
  async store(input: any): Promise<void> { await this.storage.createChunk(input); this.exporter.queueChunkExport(input.id); }
  /** What issue_update / a metadata edit does: the fields, version + 1, one export. */
  async edit(sid: string, patch: Partial<StoredChunk>): Promise<void> {
    const c = await this.byS(sid);
    await this.storage.updateChunk(c.id, { ...patch, version: c.version + 1 });
    this.exporter.queueChunkExport(c.id);
  }
  /** What knowledge_validate does (src/tools/validate.ts): learning fields only, no version. */
  async validate(sid: string): Promise<void> {
    const c = await this.byS(sid);
    await this.storage.updateChunk(c.id, { confidence: Math.min(1, c.confidence + 0.1), validation_count: c.validation_count + 1, last_validated_at: new Date().toISOString() });
    this.exporter.queueChunkExport(c.id);
  }
  async evolve(sid: string, content: string): Promise<void> {
    const c = await this.byS(sid);
    const ev = await handleEvolve(this.storage, embedder, this.linker, c.id, content, undefined, 'team-sync test');
    queueEvolveExports(this.exporter, ev);
  }
  async link(a: string, b: string): Promise<void> {
    const x = await this.byS(a);
    const y = await this.byS(b);
    await this.storage.createRelation(x.id, y.id, 'DEPENDS_ON');
    this.exporter.queueEdgeRefresh();
  }
  async remove(sid: string): Promise<void> {
    const c = await this.byS(sid);
    await this.storage.deleteChunk(c.id);
    this.exporter.queueChunkRemoval(sid);
  }
  async close(): Promise<void> { this.exporter.destroy(); await this.storage.close(); }
}

function configure(root: string): void {
  git(root, 'config', 'user.email', 't@t');
  git(root, 'config', 'user.name', 't');
  git(root, 'config', 'pull.rebase', 'false');
}

/** The project's first clone: config.json (kg_format 1), kg init's .gitignore lines, pushed to the bare remote. */
export async function firstMachine(top: string, bare: string, name = 'A', opts: { trackManifest?: boolean } = {}): Promise<Machine> {
  const root = join(top, name);
  mkdirSync(join(root, '.knowledge-graph', 'sync', 'chunks'), { recursive: true });
  git(top, 'init', '-q', '-b', 'main', root);
  configure(root);
  writeFileSync(join(root, '.knowledge-graph', 'config.json'), JSON.stringify({ version: 2, project_id: 'team', project_name: 'team', kg_format: 1 }, null, 2) + '\n');
  ensureGitignoreEntries(root);
  if (opts.trackManifest) {
    // The upcoz-mobile case: the manifest is not ignored, so it gets committed.
    const gi = join(root, '.gitignore');
    writeFileSync(gi, readFileSync(gi, 'utf-8').split('\n').filter((l) => !l.includes('sync/manifest.json')).join('\n'));
  }
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'init');
  git(root, 'remote', 'add', 'origin', bare);
  git(root, 'push', '-q', '-u', 'origin', 'main');
  return new Machine(name, root).open();
}

export async function cloneMachine(top: string, bare: string, name: string): Promise<Machine> {
  const root = join(top, name);
  git(top, 'clone', '-q', bare, root);
  configure(root);
  return new Machine(name, root).open();
}

/** A chunk input; sync_id = sid, a fresh local id per machine. */
export function chunkInput(sid: string, extra: Partial<StoredChunk> = {}): any {
  return {
    id: randomUUID(), sync_id: sid, content: `content of ${sid}`, summary: `summary ${sid}`,
    embedding: ZERO, source: null, category: 'fact', domain: 'team', importance: 'medium',
    layer: 'core-knowledge', keywords: ['team'], entities: [], tags: [], version: 1,
    confidence: 0.5, validation_count: 0, refutation_count: 0, last_validated_at: '',
    lifecycle: 'active', access_count: 0, ...extra,
  };
}
export function beadInput(sid: string, ref: string, extra: Partial<StoredChunk> = {}): any {
  return chunkInput(sid, { category: 'issue', issue_ref: ref, issue_status: 'open', issue_priority: 'p2', blocked_by: [], content: `Title ${ref}\n\nbody`, ...extra });
}
```

- [ ] **Step 2: Write `scripts/team-sync-test.ts`.**

```ts
#!/usr/bin/env npx tsx
/**
 * The two-machine test of team readiness 8.2: T-0..T-7 and T-10..T-13 (T-8, T-9 are sub-project 3).
 * Two clones of a temp bare repository, each with its own database; real git commit, push, pull.
 * Run one case: npx tsx scripts/team-sync-test.ts T-6
 */
import { readFileSync, readdirSync, rmSync, statSync, writeFileSync, existsSync } from 'fs';
import { join } from 'path';
import { newTop, firstMachine, cloneMachine, chunkInput, beadInput, type Machine } from './fixtures/team-sync.js';
import { exportChunk } from '../src/sync/export.js';
import { stableStringify, computeContentHash, sameFileIgnoringUpdatedAt } from '../src/sync/format.js';
import { manifestTrackedLine } from '../src/sync/status.js';
import { raiseProjectFormat, initFormatRefusal } from '../src/sync/kg-format.js';
import { ensureGitignoreEntries } from '../src/project.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const only = process.argv[2];
const sorted = (a: string[] = []) => JSON.stringify([...a].sort());
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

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
async function pair(top: string, bare: string, keep: (m: Machine) => Machine, sids: string[], beads: Record<string, string> = {}, extra: Record<string, any> = {}): Promise<[Machine, Machine]> {
  const A = keep(await firstMachine(top, bare, 'A'));
  await A.write(async () => {
    for (const s of sids) await A.store(chunkInput(s, extra[s]));
    for (const [s, ref] of Object.entries(beads)) await A.store(beadInput(s, ref, extra[s]));
  });
  await A.flush();
  A.commit('seed');
  A.push();
  const B = keep(await cloneMachine(top, bare, 'B'));
  await B.sync();
  return [A, B];
}
async function ship(m: Machine, msg: string): Promise<void> { await m.flush(); m.commit(msg); m.push(); }

async function main(): Promise<void> {
  console.error('🧪 Team sync test (two clones, one bare remote)');

  await run('T-0', async (top, bare, keep) => {
    const A = keep(await firstMachine(top, bare, 'A'));
    await A.write(async () => { for (let i = 0; i < 20; i++) await A.store(chunkInput(`s-${i}`)); });
    await A.write(async () => { for (let i = 0; i < 5; i++) await A.link(`s-${i}`, `s-${i + 10}`); });
    await ship(A, 'kg: 20 chunks, 5 edges');
    const B = keep(await cloneMachine(top, bare, 'B'));
    assert(!existsSync(join(B.syncDir, 'manifest.json')), 'T-0a: the clone has no manifest.json (ignored)');
    await B.sync();
    assert((await B.storage.listChunks({}, 1000)).length === 20, 'T-0a: B has all 20 chunks before any write (R7)');
    assert((await B.edges()).filter((e) => e.startsWith('depends_on:')).length === 5, 'T-0a: and all 5 edges', JSON.stringify(await B.edges()));
    assert(B.porcelain().length === 0, 'T-0a: the clone stays clean after its import', B.porcelain().join(' | '));
  });

  await run('T-0b', async (top, bare, keep) => {
    const A = keep(await firstMachine(top, bare, 'A', { trackManifest: true }));
    await A.write(async () => { for (let i = 0; i < 20; i++) await A.store(chunkInput(`s-${i}`)); });
    await ship(A, 'kg with its manifest');
    assert(A.git('ls-files', '.knowledge-graph/sync/manifest.json').out.trim() !== '', 'T-0b: A tracks its manifest (the upcoz-mobile case)');
    const B = keep(await cloneMachine(top, bare, 'B'));
    await sleep(20);
    await B.sync();
    assert((await B.storage.listChunks({}, 1000)).length === 20, "T-0b: a clone with the owner's manifest imports all 20 too");
    assert(B.porcelain().some((l) => l.includes('manifest.json')), "T-0b: the import's rewrite leaves the tracked manifest modified", B.porcelain().join(' | '));
    assert(manifestTrackedLine(B.root) !== null, "T-0b: doctor's line shows on B");
    // The owner's one-time catch-up (R7): untrack, ignore line, commit, push.
    A.git('rm', '-q', '--cached', '.knowledge-graph/sync/manifest.json');
    ensureGitignoreEntries(A.root);
    A.commit('untrack the per-machine manifest');
    A.push();
    let p = B.pull();
    if (p.code !== 0) {
      console.error(`  ℹ️  plain pull refused, as git does for a modified file deleted upstream: ${p.out.split('\n')[0]}`);
      B.git('checkout', '--', '.knowledge-graph/sync/manifest.json');
      p = B.pull();
    }
    assert(p.code === 0 && !p.out.includes('CONFLICT'), 'T-0b: B pulls the catch-up without a conflict (decision 10)', p.out);
    const r = await B.sync();
    assert(existsSync(join(B.syncDir, 'manifest.json')) && B.git('ls-files', '.knowledge-graph/sync/manifest.json').out.trim() === '', "T-0b: B's manifest stays local and untracked");
    assert(B.porcelain().length === 0 && manifestTrackedLine(B.root) === null, 'T-0b: B clean, no doctor line', B.porcelain().join(' | '));
    assert((await B.storage.listChunks({}, 1000)).length === 20 && (!r || r.deleted_chunks === 0), 'T-0b: nothing lost', JSON.stringify(r));
  });

  await run('T-1', async (top, bare, keep) => {
    const A = keep(await firstMachine(top, bare, 'A'));
    const B = keep(await cloneMachine(top, bare, 'B'));
    await A.write(async () => { for (const i of [1, 2, 3]) await A.store(chunkInput(`a-${i}`)); await A.store(beadInput('a-bead', 'kg-abead')); });
    await B.write(async () => { for (const i of [1, 2, 3]) await B.store(chunkInput(`b-${i}`)); await B.store(beadInput('b-bead', 'kg-bbead')); });
    await ship(A, 'A creates');
    await B.flush();
    B.commit('B creates');
    const p = B.pull();
    assert(p.code === 0 && !p.out.includes('CONFLICT'), 'T-1: git merge reports no conflict', p.out);
    B.push();
    A.pull();
    await A.sync();
    await B.sync();
    for (const m of [A, B]) assert((await m.storage.listChunks({}, 100)).length === 8, `T-1: ${m.name} has all 8`);
  });

  await run('T-2', async (top, bare, keep) => {
    const [A, B] = await pair(top, bare, keep, ['x']);
    await A.write(() => A.edit('x', { lifecycle: 'promoted' }));
    await ship(A, 'promote x');
    B.pull();
    await B.sync();
    assert((await B.byS('x')).lifecycle === 'promoted', "T-2: B's x is promoted (R1)");
    assert(B.conflicts().length === 0 && !existsSync(join(B.syncDir, '.conflicts.json')), 'T-2: .conflicts.json absent');
  });

  await run('T-3', async (top, bare, keep) => {
    const [A, B] = await pair(top, bare, keep, ['x']);
    await A.write(() => A.evolve('x', 'A sentence.'));
    await ship(A, 'A evolves x');
    await B.write(() => B.evolve('x', 'B sentence.'));
    await B.flush();
    B.commit('B evolves x');
    const p = B.pull();
    assert(p.code !== 0 && (B.rawFile('x') ?? '').includes('<<<<<<<'), 'T-3: git leaves conflict markers in x', p.out);
    const marker = B.rawFile('x');
    await B.write(() => B.validate('x'));
    await B.flush();
    assert(B.rawFile('x') === marker, "T-3: B's next write of x leaves the marker file byte-identical (R4)");
    assert((B.status()?.git_conflict ?? []).includes('chunks/x.json'), 'T-3: the status file lists it', JSON.stringify(B.status()));
    // A scripted resolution keeping both sentences.
    const theirs = JSON.parse(B.git('show', 'origin/main:.knowledge-graph/sync/chunks/x.json').out);
    const ours: any = exportChunk(await B.byS('x'));
    const content = `${theirs.content} ${ours.content}`;
    writeFileSync(B.filePath('x'), stableStringify({ ...ours, content, content_hash: computeContentHash(content), version: Math.max(ours.version, theirs.version) + 1, updated_at: new Date().toISOString() }) + '\n');
    B.commit('resolve x: keep both sentences');
    await B.sync();
    assert((await B.byS('x')).content === content, "T-3: B's database holds the merged text");
    await B.flush();
    assert(B.status() === null, 'T-3: the status file is gone once the markers are', JSON.stringify(B.status()));
    B.push();
    A.pull();
    await A.sync();
    assert((await A.byS('x')).content === content, "T-3: A's database holds the merged text");
  });

  await run('T-4', async (top, bare, keep) => {
    const [A, B] = await pair(top, bare, keep, ['y', 'y2']);
    await A.write(() => A.remove('y'));
    await ship(A, 'A deletes y');
    await B.write(() => B.edit('y', { summary: 'B edit' }));
    await B.flush();
    B.commit('B edits y');
    let p = B.pull();
    assert(p.code !== 0 && p.out.includes('CONFLICT'), 'T-4: git reports modify/delete', p.out);
    B.git('add', '.knowledge-graph/sync/chunks/y.json');
    B.commit('keep y');
    await B.sync();
    assert((await B.find('y'))?.summary === 'B edit' && B.conflicts().length === 0, "T-4: resolved with git add, B keeps B's y");
    B.push();
    A.pull();
    await A.sync();
    assert((await A.find('y'))?.summary === 'B edit', "T-4: A gets B's y back");
    // The same, resolved with git rm: the person chose the delete.
    await A.write(() => A.remove('y2'));
    await ship(A, 'A deletes y2');
    await B.write(() => B.edit('y2', { summary: 'B edit 2' }));
    await B.flush();
    B.commit('B edits y2');
    p = B.pull();
    assert(p.code !== 0 && p.out.includes('CONFLICT'), 'T-4: git reports modify/delete again', p.out);
    B.git('rm', '-q', '.knowledge-graph/sync/chunks/y2.json');
    B.commit('drop y2');
    await B.sync();
    B.push();
    A.pull();
    await A.sync();
    assert(!(await B.find('y2')) && !(await A.find('y2')) && A.conflicts().length === 0 && B.conflicts().length === 0, 'T-4: resolved with git rm, neither has y2');
  });

  await run('T-5', async (top, bare, keep) => {
    const [A, B] = await pair(top, bare, keep, [], { z: 'kg-zzzz' });
    await A.write(() => A.edit('z', { issue_status: 'in_progress' }));
    await ship(A, 'A starts z');
    B.pull();
    await B.write(() => B.edit('z', { issue_priority: 'p0' }));   // at once: R2 imports A's status first
    await B.flush();
    const z = await B.byS('z');
    assert(z.issue_status === 'in_progress' && z.issue_priority === 'p0', "T-5: B's z has A's status and B's priority (R2)", JSON.stringify([z.issue_status, z.issue_priority]));
    assert(sameFileIgnoringUpdatedAt(B.fileOf('z'), exportChunk(z) as any), "T-5: B's file equals B's database");
    assert(B.conflicts().length === 0, 'T-5: no conflict');
  });

  await run('T-6', async (top, bare, keep) => {
    const [A, B] = await pair(top, bare, keep, [], { z1: 'kg-z1z1', z2: 'kg-z2z2' });
    await A.write(() => A.edit('z1', { issue_status: 'in_progress' }));
    await A.write(() => A.edit('z2', { issue_status: 'in_progress' }));
    await ship(A, 'A starts z1, z2');
    await B.write(() => B.edit('z1', { issue_priority: 'p0' }));
    await B.write(() => B.edit('z2', { issue_priority: 'p0' }));
    const p = B.pull();   // lands inside B's debounce: B has not written z1, z2 yet
    assert(p.code === 0, 'T-6: the pull lands before the flush', p.out);
    await B.flush();
    const cs = B.conflicts();
    const c1 = cs.find((c: any) => c.sync_id === 'z1');
    assert(cs.length === 2 && c1?.kind === 'edit' && c1.fields.includes('issue_status') && c1.fields.includes('issue_priority'), 'T-6: two kind edit entries naming both fields (R3)', JSON.stringify(cs));
    assert(B.fileOf('z1').issue_status === 'in_progress' && B.fileOf('z1').issue_priority === 'p2', "T-6: A's file is not written over");
    assert((await B.byS('z1')).issue_priority === 'p0' && (await B.byS('z1')).issue_status === 'open', "T-6: B's database keeps B's change");
    await B.resolve('z1', 'accept-remote');
    const z1 = await B.byS('z1');
    assert(z1.issue_status === 'in_progress' && z1.issue_priority === 'p2', "T-6: accept-remote gives A's version");
    await B.resolve('z2', 'keep-local');
    assert(B.fileOf('z2').issue_priority === 'p0' && B.fileOf('z2').issue_status === 'open', "T-6: keep-local gives B's version in the file");
    assert(B.conflicts().length === 0, 'T-6: no entry left');
    await B.flush();
    assert(B.fileOf('z1').issue_status === 'in_progress' && B.fileOf('z2').issue_priority === 'p0', 'T-6: the held exports resume without undoing either choice');
  });

  await run('T-7', async (top, bare, keep) => {
    const [A, B] = await pair(top, bare, keep, ['e1', 'e2', 'e3', 'e4', 'e5', 'e6']);
    await A.write(() => A.link('e1', 'e2'));
    await A.write(() => A.evolve('e3', 'A evolves e3'));
    await B.write(() => B.link('e4', 'e5'));
    await B.write(() => B.evolve('e6', 'B evolves e6'));
    await ship(A, 'A links and evolves');
    await B.flush();
    B.commit('B links and evolves');
    const p = B.pull();
    assert(p.code === 0 && !p.out.includes('CONFLICT'), 'T-7: git merge reports no conflict under sync/edges (R6)', p.out);
    await B.sync();
    B.push();
    A.pull();
    await A.sync();
    for (const m of [A, B]) {
      const e = await m.edges();
      assert(e.includes('depends_on:e1>e2') && e.includes('depends_on:e4>e5'), `T-7: ${m.name} has both edges`, JSON.stringify(e));
    }
    const edgesDir = join(A.syncDir, 'edges');
    const snap = new Map(readdirSync(edgesDir).map((f) => [f, { b: readFileSync(join(edgesDir, f), 'utf-8'), m: statSync(join(edgesDir, f)).mtimeMs }]));
    await sleep(20);
    await A.write(() => A.validate('e1'));
    await A.flush();
    assert(A.porcelain().length === 0, 'T-7: A validating a chunk changes no file (R5)', A.porcelain().join(' | '));
    await A.write(() => A.link('e2', 'e5'));
    await A.flush();
    const st = A.porcelain('.knowledge-graph/sync');
    assert(st.length === 1 && st[0].startsWith('??') && st[0].includes('/edges/'), 'T-7: a new link adds exactly one edge file', st.join(' | '));
    assert([...snap].every(([f, v]) => readFileSync(join(edgesDir, f), 'utf-8') === v.b && statSync(join(edgesDir, f)).mtimeMs === v.m), 'T-7: every other edge file untouched');
  });

  await run('T-10', async (top, bare, keep) => {
    const [A, B] = await pair(top, bare, keep, ['x', 'm']);
    await A.write(() => A.remove('x'));
    await ship(A, 'A deletes x');
    await B.write(() => B.evolve('x', 'B evolved x'));
    await B.write(() => B.store(chunkInput('n')));
    const p = B.pull();   // before B's flush
    assert(p.code === 0 && B.fileOf('x') === null, "T-10: the pull removes x's file", p.out);
    await B.flush();
    assert(!!(await B.find('x')) && B.conflicts().find((c: any) => c.sync_id === 'x')?.kind === 'delete', 'T-10: B keeps x with a kind delete entry (R3)', JSON.stringify(B.conflicts()));
    assert(B.fileOf('x') === null, "T-10: x's held export did not bring its file back");
    assert(!!(await B.find('n')) && B.fileOf('n') !== null, 'T-10: B keeps the new chunk n and writes it');
    // n changes after its export, that export never happens (a restart lost the queue), and its file vanishes.
    const n = await B.byS('n');
    await B.storage.updateChunk(n.id, { summary: 'changed after its export' });
    rmSync(B.filePath('n'));
    await B.sync();
    assert(!!(await B.find('n')) && B.conflicts().find((c: any) => c.sync_id === 'n')?.kind === 'delete', 'T-10: n kept, kind delete (index decision 5)');
    // Decision 5's limit, pinned: m exported and unchanged since; its file vanishes -> read as a teammate's delete.
    rmSync(B.filePath('m'));
    await B.sync();
    assert(!(await B.find('m')), 'T-10: an unchanged exported chunk whose file vanishes is deleted (documented limit)');
    await B.resolve('x', 'keep-local');
    assert(B.fileOf('x')?.content === 'B evolved x', "T-10: keep-local writes x's file back");
    await B.resolve('n', 'accept-remote');
    assert(!(await B.find('n')) && B.conflicts().length === 0, 'T-10: accept-remote deletes n');
  });

  await run('T-11', async (top, bare, keep) => {
    const BASE = `${'0'.repeat(64)}|base`;
    const I1 = `${'1'.repeat(64)}|I1`;
    const I2 = `${'2'.repeat(64)}|I2`;
    const [A, B] = await pair(top, bare, keep, [], { z: 'kg-zzzz' }, { z: { blocked_by: ['kg-q'], attachment_refs: [BASE] } });
    await A.write(() => A.edit('z', { attachment_refs: [BASE, I1], blocked_by: [] }));
    await ship(A, 'A attaches I1, removes Q');
    await B.write(() => B.edit('z', { attachment_refs: [BASE, I2], blocked_by: ['kg-q', 'kg-p'] }));
    const p = B.pull();   // before B's flush
    assert(p.code === 0, 'T-11: the pull lands before the flush', p.out);
    await B.flush();
    const z = await B.byS('z');
    assert(B.conflicts().length === 0, 'T-11: no conflict entry (merge fields only)', JSON.stringify(B.conflicts()));
    assert(sorted(z.attachment_refs) === sorted([BASE, I1, I2]) && sorted(z.blocked_by) === sorted(['kg-p']), "T-11: B's z has I1, I2 and P, not Q (R1)", JSON.stringify([z.attachment_refs, z.blocked_by]));
    assert(sorted(B.fileOf('z').attachment_refs) === sorted([BASE, I1, I2]) && sorted(B.fileOf('z').blocked_by) === sorted(['kg-p']), "T-11: B's file is re-exported with the merge");
    B.commit('B merges z');
    B.push();
    A.pull();
    await A.sync();
    const za = await A.byS('z');
    assert(sorted(za.attachment_refs) === sorted(z.attachment_refs) && sorted(za.blocked_by) === sorted(z.blocked_by), "T-11: after A pulls, A's database equals B's", JSON.stringify([za.attachment_refs, za.blocked_by]));
  });

  await run('T-12', async (top, bare, keep) => {
    const [A, B] = await pair(top, bare, keep, ['f', 'y']);
    // A runs a newer build: format 2, and its exporter wrote a field B's build does not know.
    A.format = 2;
    raiseProjectFormat(A.configPath, 2);
    const f = A.fileOf('f');
    const X = { b: [2, 1], a: 'z' };
    writeFileSync(A.filePath('f'), stableStringify({ ...f, x_future: X, version: f.version + 1, updated_at: new Date().toISOString() }) + '\n');
    A.commit('a newer build writes x_future');
    A.push();
    B.pull();
    await B.sync();
    assert(JSON.parse((await B.byS('f')).sync_extra || '{}').x_future?.a === 'z', 'T-12: B imports f and keeps x_future in sync_extra');
    const yBefore = B.rawFile('y');
    await B.write(() => B.edit('y', { summary: 'B edit on an old build' }));
    await B.flush();
    assert(B.rawFile('y') === yBefore, 'T-12: B writes no file (R9)');
    assert(B.status()?.export_refused === 'this project needs kg format 2, this kg has 1: update kg', 'T-12: the status file holds export_refused', JSON.stringify(B.status()));
    assert(initFormatRefusal(B.root, 1)?.includes('needs kg format 2') === true, "T-12: B's kg init refuses");
    B.format = 2;   // B updates kg
    await B.flush();
    assert(B.fileOf('y')?.summary === 'B edit on an old build' && B.status() === null, 'T-12: with B updated the held edit is written, the status file gone');
    await B.write(() => B.edit('f', { lifecycle: 'promoted' }));
    await B.flush();
    const bf = B.fileOf('f');
    assert(stableStringify(bf.x_future) === stableStringify(X) && bf.lifecycle === 'promoted' && !('sync_extra' in bf), "T-12: B's re-export keeps x_future byte-equal (R9)", JSON.stringify(bf));
    B.commit('B promotes f');
    B.push();
    A.pull();
    await A.sync();
    assert(JSON.parse((await A.byS('f')).sync_extra || '{}').x_future?.a === 'z', 'T-12: A imports it back with x_future');
  });

  await run('T-13', async (top, bare, keep) => {
    const [A, B] = await pair(top, bare, keep, ['x']);
    const xBefore = B.rawFile('x');
    const mBefore = statSync(B.filePath('x')).mtimeMs;
    await sleep(20);
    await B.write(() => B.validate('x'));
    await B.flush();
    assert(B.rawFile('x') === xBefore && statSync(B.filePath('x')).mtimeMs === mBefore && B.porcelain().length === 0, 'T-13: B validating x changes no file (R5)');
    await A.write(() => A.store(chunkInput('f', { updated_at: '2099-01-01T00:00:00.000Z' })));
    await ship(A, 'a teammate clock in 2099');
    B.pull();
    await B.sync();
    assert((await B.byS('f')).updated_at.startsWith('2099'), "T-13: B's f carries the teammate's 2099 updated_at");
    await A.write(() => A.edit('x', { summary: 'A summary of x' }));
    await A.write(() => A.edit('f', { summary: 'A summary of f' }));
    await ship(A, 'A edits x and f');
    B.pull();
    await B.sync();
    assert((await B.byS('x')).summary === 'A summary of x' && (await B.byS('f')).summary === 'A summary of f', "T-13: B's x and f have A's summaries (R0)");
    assert(!existsSync(join(B.syncDir, '.conflicts.json')), 'T-13: .conflicts.json absent');
  });

  console.error(`\n📊 Results: ${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
}
main().catch((e) => { console.error('Fatal error:', e); process.exit(1); });
```

- [ ] **Step 3: Run before the engine lands; expected FAIL.** `npx tsx scripts/team-sync-test.ts` with `B4.done` absent: it fails at load time (`importPulled`, `resolveConflict`, `writeGuardFor` missing) or, once those exist, at T-2 (lifecycle blocked), T-5 (priority lost), T-7 (edge files conflict). Record the first failing lines in the report: the "red" of this cycle.
- [ ] **Step 4: Wait, then run green.** `( until for t in A3 B4; do [ -f /tmp/kg-tr2/$t.done ] || exit 1; done; do sleep 30; done )`, then `npx tsx scripts/team-sync-test.ts` -> `0 failed`. For a failing case run it alone (`npx tsx scripts/team-sync-test.ts T-6`), read its detail and decide, against spec 8.2 and the index decisions, whether the test or the code is wrong:
  - test wrong (a fixture effect that does not match what the tool does, a git step the scenario does not describe): fix the test;
  - code wrong: wait until `A4.done` exists too (from then on this lane owns every file), add the smallest failing assertion to `scripts/sync-rules-test.ts` or `scripts/sync-base-test.ts` first, fix the source, rerun both.
  Never weaken an assertion that states a spec rule.
- [ ] **Step 5: Marker.** `touch /tmp/kg-tr2/C2.done`

---

### Task C3: docs sync and the final run

**Files:** `CLAUDE.md`, `docs/*.md` (through the `sync-docs` skill), `docs/superpowers/specs/2026-12-09-kg-team-readiness-design.md` (one amendment paragraph, one 11.1 bullet).

**Depends on:** `( until for t in A4 A5 C2; do [ -f /tmp/kg-tr2/$t.done ] || exit 1; done; do sleep 30; done )`.

- [ ] **Step 1: Load the `sync-docs` skill** and follow it for these changes (docs lock, part a rule 7): the base map (`<dbPath>.synced.json`, `src/sync/sync-base.ts`) and the three-way import; lifecycle imported; `.conflicts.json` entries with `kind` / `fields`; `kg sync resolve` by prefix through `resolveConflict`; merge fields (`attachment_refs` union, `blocked_by` three-way, `bead_links` latest-wins, re-export of a merged value); R2 (`MUTATING_METHODS` in `src/daemon.ts`, an import before every write, no cooldown); R4/R5 (`exportChunkToFile` outcomes); R6 (`syncEdgeFiles`: edge files written once, removed only with an endpoint's chunk file); R7 (a missing manifest means never imported; `importPulled`); R9 (`kg_format`, `KG_FORMAT` in `src/version.ts`, `src/sync/kg-format.ts`, the write guard, the `kg init` refusal, the `sync_extra` column in `docs/storage.md` and in `CLAUDE.md`'s schema notes); the status file (`src/sync/status.ts`, `.knowledge-graph/sync/.status.json`: `git_conflict` and `export_refused` now, the rest in sub-project 3); doctor's tracked-manifest line; the new tests (`scripts/sync-rules-test.ts`, `scripts/sync-base-test.ts`, `scripts/sync-daemon-test.ts`, `scripts/team-sync-test.ts`) in `CLAUDE.md`'s Testing list and Key Files table; the `ensureGitignoreEntries` list (`sync/.status.json`). In `CLAUDE.md`'s daemon section, the import-gate sentence also says that mutating calls run it with no cooldown.
- [ ] **Step 2: Amend the spec** (docs lock): at the end of spec 5.2 add a paragraph `**Amended by the sub-project 2 plan (docs/superpowers/plans/2026-12-09-team-readiness-tr2.md, decisions 1-5 and 13).**` with one sentence per decision: the map lives beside the database; `version` is outside the projection; the decision is three-way; protection covers only never-synced chunks; an exported, unchanged chunk whose file vanishes is deleted; R5 compares canonical forms. Add to 11.1 the bullet: "`git stash -u` or `git clean` of an exported, unchanged chunk file reads as a teammate's delete; the file returns with `git stash pop` and the next import re-creates the chunk, without its local learning fields."
- [ ] **Step 3: Final targeted run** (no full suite; the lead runs `/tmp/kg-suite.sh`):

```bash
npx tsc --noEmit -p . ; echo "tsc exit=$?"
for t in sync-rules sync-base team-sync sync-gate sync-dataloss links-sync issue-approval step-beads links-related links-anchor init-gitignore project-root; do
  npx tsx scripts/$t-test.ts >/tmp/kg-tr2-$t.out 2>&1; echo "$t exit=$?"; done
until mkdir /tmp/kg-build.lock 2>/dev/null; do sleep 5; done; npm run build >/tmp/kg-tr2-build.out 2>&1; rc=$?; rmdir /tmp/kg-build.lock; echo "build exit=$rc"
for t in sync-daemon daemon-integration build-artifact workflow-hooks; do
  npx tsx scripts/$t-test.ts >/tmp/kg-tr2-$t.out 2>&1; echo "$t exit=$?"; done
node ~/.claude/skills/architect-docs/scripts/archdocs.mjs check 2>&1 | tail -1
```

Expected: every line `exit=0`, the checker with 0 errors. Report the exact output.
- [ ] **Step 4: Marker.** `touch /tmp/kg-tr2/C3.done`

## Self-review findings of part c (fixed inline)

1. T-0b: git refuses a pull that deletes a file the clone modified; the spec's "pulls without a conflict" holds only with `git checkout --` first (index decision 10). The test prints which path it took and asserts the end state.
2. T-10: spec T-10 keeps N after its flush wrote N's file, which the spec's own base rule does not allow; the test builds N as "changed after its export" and pins the documented limit with a separate chunk `m` (index decision 5).
3. The fixture drops the exporter's debounce timer instead of racing it, so "before its flush" (T-6, T-10, T-11) is exact; `importPulled` inside `write()` still flushes before an import, as the daemon does.
4. `git pull` without `--no-edit` would open an editor for a merge commit: the fixture passes `--no-edit` and `GIT_MERGE_AUTOEDIT=no`.
