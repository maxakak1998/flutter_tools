import { createHash } from 'crypto';
import { existsSync, readFileSync, renameSync, utimesSync, writeFileSync } from 'fs';
import { join } from 'path';
import { ALL_ITEMS, type IStorage } from '../storage/interface.js';
import { log, type StoredChunk } from '../types.js';
import { canonicalSyncFile, extrasJson, parseExtras, stableStringify, type RawSyncChunk } from './format.js';
import { mergeVerdicts } from '../verdicts.js';
import { exportChunk } from './export.js';
import { readConflictIds } from './merge.js';

/**
 * The base map (spec R0, TR-1): for each sync_id, what this DATABASE last agreed with its sync file on,
 * as a hash of the chunk's projection, plus a bead's blocked_by (R1's merge base). Written after every
 * import of the chunk and every export write or R5 no-op. It lives beside the database
 * (`<dbPath>.synced.json`, under the ignored data/ folder): it describes one database, never travels,
 * and goes with `kg reset-db` (index decision 1).
 */

const EXCLUDED_LAYERS = ['operational', 'entity-index'];

/** Fields that merge by their own rule (R1); a difference only in them is never a conflict. */
export const MERGE_FIELDS = ['attachment_refs', 'blocked_by', 'bead_links', 'verdicts'] as const;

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
    verdicts: c.verdicts ?? [],
    sync_extra: extrasJson(file),
  } as StoredChunk;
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
  /** Record a new hash for an entry there is; its blocked_by stays. */
  setHash(syncId: string, h: string): void {
    this.entries[syncId] = { ...this.entries[syncId], h };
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
  for (const c of await storage.listChunks({}, ALL_ITEMS)) {
    if (!c.sync_id || EXCLUDED_LAYERS.includes(c.layer ?? '')) continue;
    base.setFrom(c);
  }
  base.save();
  return base;
}

/** What a build that did not know `verdicts` hashed for a file that held them: the field was an unknown one, so it was hashed. */
function hashWithVerdictsAsExtra(file: RawSyncChunk, verdicts: unknown): string {
  const p = { ...projection(file), verdicts };
  return createHash('sha256').update(stableStringify(p)).digest('hex').slice(0, 16);
}

/**
 * The upgrade (knowle-d129tsb): an older kg kept a `verdicts` it received in sync_extra. Move it into the column, and
 * where this database still agreed with the file as that build counted it, record the new hash, so the next remote
 * change is no conflict. For a chunk edited here since, the file is asked instead: when it is what was agreed (with the
 * held verdicts, whatever verdicts it has now), its hash is recorded, so the import sees one side changed and keeps the
 * edit. A second run finds nothing to move. Last, a listed clash whose file is what was agreed (the older build listed
 * it because it hashed the verdicts) is judged again, see rejudgeListed.
 */
export async function adoptKnownExtras(storage: IStorage, syncDir: string): Promise<void> {
  let base: SyncBase | undefined;
  for (const c of await storage.listChunks({}, ALL_ITEMS)) {
    const extras = parseExtras(c.sync_extra);
    const held = extras.verdicts;
    if (!Array.isArray(held)) continue;
    base ??= await loadSyncBase(storage);
    const baseHash = base.get(c.sync_id)?.h;
    const agreed = baseHash === hashWithVerdictsAsExtra(exportChunk(c) as RawSyncChunk, held);
    delete extras.verdicts;
    await storage.updateChunk(c.id, {
      verdicts: mergeVerdicts(c.verdicts, held as string[], c.content),
      sync_extra: Object.keys(extras).length > 0 ? stableStringify(extras) : '',
    });
    if (agreed) base.setFrom((await storage.getChunk(c.id))!);
    else if (baseHash !== undefined) {
      try {
        const path = join(syncDir, 'chunks', `${c.sync_id}.json`);
        const file = JSON.parse(readFileSync(path, 'utf-8')) as RawSyncChunk;
        if (hashWithVerdictsAsExtra(file, held) === baseHash) base.setHash(c.sync_id, fileHash(file));
      } catch { /* a missing or unreadable file: the mark stays */ }
    }
  }
  base?.save();
  await rejudgeListed(storage, syncDir);
}

/**
 * A listed clash whose sync file still equals the agreed mark has one changed side only: touch the file (content as it
 * is), because the usual import reads only when a file is newer than the last one.
 */
async function rejudgeListed(storage: IStorage, syncDir: string): Promise<void> {
  const listed = readConflictIds(syncDir);
  if (listed.size === 0) return;
  const base = await loadSyncBase(storage);
  for (const syncId of listed) {
    try {
      const path = join(syncDir, 'chunks', `${syncId}.json`);
      if (fileHash(JSON.parse(readFileSync(path, 'utf-8')) as RawSyncChunk) === base.get(syncId)?.h) utimesSync(path, new Date(), new Date());
    } catch { /* no file (a clash about a removal) or an unreadable one: it stays listed */ }
  }
}
