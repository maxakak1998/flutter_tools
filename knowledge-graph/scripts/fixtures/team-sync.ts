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
import { DeferredRetry, importAllFlushed, importIfNewer, importPulled, resolveConflict } from '../../src/sync/import.js';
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
  /** The embedder of this machine's "daemon" (T-9 makes B's throw); defaults to the zero embedder. */
  embedder: { embed: (text: string) => Promise<number[]> } = embedder;
  /** The test clock of R8's 30 s retry (T-9 moves it). */
  clock = Date.now();
  private readonly retry = new DeferredRetry(() => this.clock);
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
  flush(): Promise<void> { return this.mutex.runExclusive(() => this.exporter.flush()); }
  resolve(idOrPrefix: string, action: 'keep-local' | 'accept-remote') {
    return this.mutex.runExclusive(() => resolveConflict(this.syncDir, this.storage, this.embedder as any, this.linker, idOrPrefix, action, { writeGuard: this.guard }));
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
    const ev = await handleEvolve(this.storage, this.embedder as any, this.linker, c.id, content, undefined, 'team-sync test');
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
