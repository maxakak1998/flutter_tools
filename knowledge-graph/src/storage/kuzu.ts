import type { Connection, PreparedStatement, QueryResult } from 'kuzu';
import { AsyncLocalStorage } from 'async_hooks';
import { existsSync, mkdirSync, statSync } from 'fs';
import { dirname } from 'path';
import { StoredChunk, GraphEdge, QueryFilters, ListFilters, SessionStateRow, SessionStateFilters, AttachmentRow, AttachmentFilters, EMBEDDING_DIMENSIONS, matchesFilters, log, logError } from '../types.js';
import { IStorage } from './interface.js';
import { CompactDeps, CompactResult, KuzuHandle, RepairRunningError, closeDatabase, compactDatabase, finishSwap, openDatabase, writeRepairMark } from './compact.js';

const STMT_CACHE_MAX = 256;
const CHECKPOINT_EVERY_WRITES = 100;
const CLOSE_DRAIN_TIMEOUT_MS = 10_000;
const WRITE_CYPHER = /\b(CREATE|SET|DELETE|MERGE|COPY)\b/;

// Connection.query/execute resolve to an array when the cypher holds several statements.
type QueryOutput = QueryResult | QueryResult[];

/**
 * QueryResult owns native memory that V8 cannot see, so GC rarely runs to free it.
 * Every result must be closed explicitly, or a long-lived daemon grows without bound.
 */
function closeResults(out: QueryOutput): void {
  for (const r of Array.isArray(out) ? out : [out]) r.close();
}

async function readAndClose(out: QueryOutput): Promise<Record<string, unknown>[]> {
  try {
    const last = Array.isArray(out) ? out[out.length - 1] : out;
    return await last.getAll();
  } finally {
    closeResults(out);
  }
}

/** The database did not open again after a failed save. A caller that answers empty on an error passes this one on. */
class NotOpenError extends Error {}

/** No `catch` of the store hides these two from its caller. */
function passOn(e: unknown): void {
  if (e instanceof NotOpenError || e instanceof RepairRunningError) throw e;
}

interface SavedRelation {
  relType: string;
  direction: 'outgoing' | 'incoming';
  otherId: string;
  props?: Record<string, string>;
}

/** A bound list that is a full embedding: a list of EMBEDDING_DIMENSIONS numbers. */
const isEmbedding = (v: unknown): v is number[] => Array.isArray(v) && v.length === EMBEDDING_DIMENSIONS && v.every(x => typeof x === 'number');

/**
 * The kuzu binding types a JS number list by its FIRST element (an integer-valued number is INT64, any other DOUBLE) and then
 * reinterprets the bits of every later element as that type: `[0.5, 1, 0, 0]` is stored as `[0.5, 5e-324, 0, 0]` and `[1, 0.5]` as
 * `[1, 4.6e18]` (proven 2026-12-15, dogfood item 27). A vector in which some components are integral and others not was therefore
 * stored as garbage, and a search among such vectors ordered ties arbitrarily (the CI failure of governing-rules-test Part B:
 * rules at 90 degrees are `[6e-17, 1, 0, ...]`). Real embeddings have no exact integers but the first component or the query could,
 * so every integral component is moved by one unit of double precision, which keeps the whole list DOUBLE. The change is far below the float32 the index keeps.
 */
export function asDoubleList(v: number[]): number[] {
  return v.map(x => (Number.isInteger(x) ? (x === 0 ? Number.MIN_VALUE : x + Math.sign(x) * Math.abs(x) * Number.EPSILON) : x));
}

export class KuzuStorage implements IStorage {
  private handle: KuzuHandle | null = null;
  private conn: Connection | null = null;
  private stmtCache = new Map<string, PreparedStatement>();
  private writesSinceCheckpoint = 0;
  /** A save, the repair after a failed one, a new open or a transaction: other statements wait for it. */
  private gate: Promise<void> | null = null;
  /** The open after a failed save threw: the next statement tries again. */
  private broken = false;
  /** Set for the statements of the running transaction: they do not wait at its own gate. */
  private readonly inTransaction = new AsyncLocalStorage<true>();
  private inflight = 0;
  private closing = false;
  readonly dbPath: string;

  constructor(dbPath: string, private readonly opts: { drainTimeoutMs?: number; deps?: CompactDeps } = {}) {
    this.dbPath = dbPath;
  }

  async initialize(): Promise<void> {
    // Create parent directory (KuzuDB manages the DB directory itself)
    const parentDir = dirname(this.dbPath);
    mkdirSync(parentDir, { recursive: true });
    await this.open();
    // A log that is here at the start may belong to a save that failed in close(), which no rebuild followed: the first
    // change saves, and a failure there is repaired. Not in open(): a repair uses that one.
    const wal = `${this.dbPath}.wal`;
    if (existsSync(wal) && statSync(wal).size > 0) this.writesSinceCheckpoint = CHECKPOINT_EVERY_WRITES - 1;

    await this.createSchema();
    await this.createIndices();
    log('KuzuStorage initialized at', this.dbPath);
  }

  private async open(): Promise<void> {
    await finishSwap(this.dbPath, this.opts.deps?.step);
    await this.opts.deps?.step?.('open');
    this.handle = await openDatabase(this.dbPath);
    this.conn = this.handle.conn;
  }

  private async closeHandle(): Promise<void> {
    this.stmtCache.clear();
    const handle = this.handle;
    this.handle = null;
    this.conn = null;
    await closeDatabase(handle);
  }

  /**
   * Every native call goes through here. Closing the Database while a query is still
   * running on the libuv pool segfaults inside TransactionManager, so close() refuses
   * new work and waits for this counter to drain. A save runs alone: while `gate` is
   * set no statement starts.
   */
  private async guarded<T>(fn: (conn: Connection) => Promise<T>): Promise<T> {
    // no await between the last check and the count: a save must not start in between
    while (!this.inTransaction.getStore() && !this.free()) await this.turn();
    this.inflight++;
    try {
      return await fn(this.conn!);
    } finally {
      this.inflight--;
    }
  }

  /** A statement may start: no gate, not closing, the database open. */
  private free(): boolean {
    return !this.gate && !this.closing && this.conn !== null;
  }

  /** Waits for what keeps a statement from starting, or throws; the caller then looks again. */
  private async turn(): Promise<void> {
    if (this.gate) return this.gate;
    if (this.closing) throw new Error('Storage is closing');
    if (!this.broken) throw new Error('Connection not initialized');
    return this.alone(() => this.reopen());
  }

  /**
   * Runs the statements of `job` in one transaction, alone like a save: all of them take effect or none does, also when
   * the process dies between two of them. A save that comes due meanwhile starts after the end.
   */
  private async transaction(job: () => Promise<void>): Promise<void> {
    while (!this.free()) await this.turn();
    let failed: { error: unknown } | undefined;
    await this.alone(async () => {
      // a statement that still runs on this connection would be part of the transaction: it ends first
      while (!(await this.drain())) log(`KuzuStorage: a transaction waits for ${this.inflight} running queries`);
      const statement = async (cypher: string): Promise<void> => closeResults(await this.conn!.query(cypher));
      try {
        await statement('BEGIN TRANSACTION');
        await this.inTransaction.run(true, job);
        await statement('COMMIT');
      } catch (error) {
        failed = { error };
        try { await statement('ROLLBACK'); }
        catch {
          // the engine gave the transaction up, or can not end it: a new open holds only what was committed
          await this.closeHandle();
          await this.reopen();
        }
      }
    });
    this.saveWhenDue();
    if (failed) throw failed.error;
  }

  /** Runs `job` with the gate closed; the statements that wait get its error. */
  private alone(job: () => Promise<void>): Promise<void> {
    const done = job().finally(() => { this.gate = null; });
    this.gate = done;
    return done;
  }

  /** Waits until no statement runs; false when some still do after the wait. */
  private async drain(): Promise<boolean> {
    const deadline = Date.now() + (this.opts.drainTimeoutMs ?? CLOSE_DRAIN_TIMEOUT_MS);
    while (this.inflight > 0 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 25));
    }
    return this.inflight === 0;
  }

  private async save(): Promise<void> {
    this.writesSinceCheckpoint = 0;
    if (!(await this.drain()) || !this.conn) return;   // left out: the next one comes after as many changes again
    try {
      closeResults(await this.conn.query('CHECKPOINT'));
    } catch (e: unknown) {
      logError('KuzuStorage: checkpoint failed:', e instanceof Error ? e.message : String(e));
      await this.repair();
    }
  }

  /**
   * After a failed save the open Database holds an emptied column, and nothing more is asked of it: it is closed
   * (no save, see openDatabase), the file is rebuilt from what the disk holds, and opened again.
   */
  private async repair(): Promise<void> {
    const reason = (e: unknown): string => (e instanceof Error ? e.message : String(e));
    const notRebuilt = (why: string): void => logError(`KuzuStorage: database not rebuilt: ${why.replace(/^not compacted: /, '')}`);
    // written while this process still holds the file's lock; without it no rebuild, another process could open the file
    let release = (): void => {};
    let marked = true;
    try { release = writeRepairMark(this.dbPath); }
    catch (e: unknown) { marked = false; notRebuilt(reason(e)); }
    try {
      await this.closeHandle();
      const mb = (n: number): string => (n / 1048576).toFixed(1);
      const rebuilt = (from: number, to: number): string => `KuzuStorage: database rebuilt after a failed checkpoint: ${mb(from)} MB -> ${mb(to)} MB`;
      /** A rebuild that failed behind its swap mark: the open below finishes the swap. */
      let swap: { oldBytes: number; reason: string } | null = null;
      if (marked) {
        // also a rebuild whose own clean-up throws is followed by the open
        const res = await compactDatabase(this.dbPath, this.opts.deps).catch((e: unknown): CompactResult => ({ ok: false, reason: reason(e) }));
        if (res.ok) logError(rebuilt(res.oldBytes, res.newBytes));
        else if (res.pending) swap = { oldBytes: res.pending.oldBytes, reason: res.reason.replace(/^not compacted: /, '') };
        else notRebuilt(res.reason);
      }
      try {
        await this.reopen();
      } catch (e: unknown) {
        if (swap) notRebuilt(`the swap is not finished, the next open finishes it: ${swap.reason}`);
        throw e;
      }
      if (swap) logError(`${rebuilt(swap.oldBytes, statSync(this.dbPath).size)} (a step after the swap mark failed, the open finished the swap: ${swap.reason})`);
    } finally {
      release();
    }
  }

  private async reopen(): Promise<void> {
    try {
      await this.open();
      this.broken = false;
    } catch (e: unknown) {
      this.broken = true;
      throw new NotOpenError(`the database could not be opened again after a failed save: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  private async run(cypher: string): Promise<void> {
    try {
      await this.guarded(async (conn) => closeResults(await conn.query(cypher)));
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      // Ignore "already exists" errors for idempotent schema creation
      if (msg.includes('already exists') || msg.includes('already has property')) return;
      throw e;
    }
  }

  private async query(cypher: string): Promise<Record<string, unknown>[]> {
    const rows = await this.guarded(async (conn) => readAndClose(await conn.query(cypher)));
    this.noteWrite(cypher);
    return rows;
  }

  private async queryParams(
    cypher: string,
    params: Record<string, unknown>,
  ): Promise<Record<string, unknown>[]> {
    const bound = Object.fromEntries(Object.entries(params).map(([k, v]) => [k, isEmbedding(v) ? asDoubleList(v) : v]));
    const rows = await this.guarded(async (conn) => {
      const stmt = await this.prepared(conn, cypher);
      return readAndClose(await conn.execute(stmt, bound));
    });
    this.noteWrite(cypher);
    return rows;
  }

  /**
   * Each committed write transaction keeps ~40 KB of native memory until the next
   * checkpoint, and the engine saves only when kg says so (openDatabase), so a
   * long-lived daemon grows by tens of GB without this. Checkpoint explicitly every N writes.
   */
  private noteWrite(cypher: string): void {
    if (!WRITE_CYPHER.test(cypher)) return;
    this.writesSinceCheckpoint++;
    this.saveWhenDue();
  }

  private saveWhenDue(): void {
    if (this.writesSinceCheckpoint < CHECKPOINT_EVERY_WRITES || this.gate || this.closing) return;
    // a failed open is reported to the statements that wait; the call that set the save off has its answer already
    this.alone(() => this.save()).catch((e: unknown) => logError('KuzuStorage:', e instanceof Error ? e.message : String(e)));
  }

  /** Prepare once per distinct cypher string; LRU-bounded so interpolated queries cannot grow it forever. */
  private async prepared(conn: Connection, cypher: string): Promise<PreparedStatement> {
    const hit = this.stmtCache.get(cypher);
    if (hit) {
      this.stmtCache.delete(cypher);
      this.stmtCache.set(cypher, hit);
      return hit;
    }
    const stmt = await conn.prepare(cypher);
    if (!stmt.isSuccess()) {
      throw new Error(`Prepare failed: ${stmt.getErrorMessage()}`);
    }
    this.stmtCache.set(cypher, stmt);
    if (this.stmtCache.size > STMT_CACHE_MAX) {
      this.stmtCache.delete(this.stmtCache.keys().next().value!);
    }
    return stmt;
  }

  private async createSchema(): Promise<void> {
    // Node tables
    await this.run(`
      CREATE NODE TABLE Chunk (
        id STRING,
        sync_id STRING DEFAULT '',
        content STRING,
        summary STRING,
        embedding DOUBLE[${EMBEDDING_DIMENSIONS}],
        source STRING,
        category STRING,
        domain STRING,
        importance STRING,
        layer STRING DEFAULT 'core-knowledge',
        keywords STRING[],
        entities STRING[],
        tags STRING[],
        issue_ref STRING DEFAULT '',
        issue_status STRING DEFAULT '',
        issue_priority STRING DEFAULT '',
        blocked_by STRING[],
        attachment_refs STRING[],
        issue_approval STRING DEFAULT '',
        bead_links STRING[],
        verdicts STRING[],
        sync_extra STRING DEFAULT '',
        created_at STRING,
        updated_at STRING,
        version INT64,
        PRIMARY KEY (id)
      )
    `);

    // Migration: add layer column to existing Chunk tables that lack it
    await this.run("ALTER TABLE Chunk ADD layer STRING DEFAULT 'core-knowledge'");

    // Migration: add sync_id for team sync support
    await this.run("ALTER TABLE Chunk ADD sync_id STRING DEFAULT ''");

    // Migration: add new fields for confidence/lifecycle tracking
    await this.run("ALTER TABLE Chunk ADD confidence DOUBLE DEFAULT 0.5");
    await this.run("ALTER TABLE Chunk ADD validation_count INT64 DEFAULT 0");
    await this.run("ALTER TABLE Chunk ADD refutation_count INT64 DEFAULT 0");
    await this.run("ALTER TABLE Chunk ADD last_validated_at STRING DEFAULT ''");
    await this.run("ALTER TABLE Chunk ADD lifecycle STRING DEFAULT 'active'");
    await this.run("ALTER TABLE Chunk ADD access_count INT64 DEFAULT 0");

    // Migration: kg beads (issue) fields — empty defaults for non-issue chunks
    await this.run("ALTER TABLE Chunk ADD issue_ref STRING DEFAULT ''");
    await this.run("ALTER TABLE Chunk ADD issue_status STRING DEFAULT ''");
    await this.run("ALTER TABLE Chunk ADD issue_priority STRING DEFAULT ''");
    await this.run("ALTER TABLE Chunk ADD blocked_by STRING[]");

    // Migration: attachment linkage — "<sha256>|<caption>" refs live on the chunk
    await this.run("ALTER TABLE Chunk ADD attachment_refs STRING[]");
    // Migration: approved mark of a bead (PR spec 8.4) — JSON {by, at, content_sha256}, '' = none
    await this.run("ALTER TABLE Chunk ADD issue_approval STRING DEFAULT ''");
    // Migration: links between beads (links spec 6.2) — "<other>|<relation>|<by>|<at>|<note>"
    await this.run("ALTER TABLE Chunk ADD bead_links STRING[]");
    // Migration: verdicts with their evidence (knowle-d129tsb)
    await this.run("ALTER TABLE Chunk ADD verdicts STRING[]");
    // Migration: unknown sync fields (team readiness R9) — JSON, '' = none
    await this.run("ALTER TABLE Chunk ADD sync_extra STRING DEFAULT ''");

    // Chunk → Chunk relationships
    await this.run('CREATE REL TABLE RELATES_TO (FROM Chunk TO Chunk, auto_created STRING)');
    await this.run('CREATE REL TABLE DEPENDS_ON (FROM Chunk TO Chunk)');

    // Migration: add auto_created column to existing RELATES_TO tables that lack it
    await this.run("ALTER TABLE RELATES_TO ADD auto_created STRING DEFAULT 'false'");
    await this.run('CREATE REL TABLE CONTRADICTS (FROM Chunk TO Chunk)');
    await this.run('CREATE REL TABLE SUPERSEDES (FROM Chunk TO Chunk, reason STRING)');

    // New semantic relationship types
    await this.run('CREATE REL TABLE TRIGGERS (FROM Chunk TO Chunk, description STRING, auto_created STRING)');
    await this.run('CREATE REL TABLE REQUIRES (FROM Chunk TO Chunk, description STRING, auto_created STRING)');
    await this.run('CREATE REL TABLE PRODUCES (FROM Chunk TO Chunk, description STRING, auto_created STRING)');
    await this.run('CREATE REL TABLE IS_PART_OF (FROM Chunk TO Chunk, description STRING, auto_created STRING)');
    await this.run('CREATE REL TABLE CONSTRAINS (FROM Chunk TO Chunk, description STRING, auto_created STRING)');
    await this.run('CREATE REL TABLE PRECEDES (FROM Chunk TO Chunk, description STRING, auto_created STRING)');

    await this.run('CREATE REL TABLE TRANSITIONS_TO (FROM Chunk TO Chunk, description STRING, auto_created STRING)');
    await this.run('CREATE REL TABLE GOVERNED_BY (FROM Chunk TO Chunk, description STRING, auto_created STRING)');

    // Migration: add auto_created to DEPENDS_ON and CONTRADICTS for consistency
    await this.run("ALTER TABLE DEPENDS_ON ADD auto_created STRING DEFAULT 'false'");
    await this.run("ALTER TABLE CONTRADICTS ADD auto_created STRING DEFAULT 'false'");

    // SessionState node table — volatile working-state. NO embedding, NO vector index,
    // so updates use cheap in-place SET (avoids the delete+recreate workaround Chunk needs).
    await this.run(`
      CREATE NODE TABLE SessionState (
        id STRING,
        session_id STRING DEFAULT '',
        project_id STRING DEFAULT '',
        artifact_type STRING,
        status STRING DEFAULT '',
        title STRING DEFAULT '',
        body STRING DEFAULT '',
        refs STRING[],
        version INT64 DEFAULT 1,
        pinned BOOLEAN DEFAULT false,
        active BOOLEAN DEFAULT true,
        created_at STRING,
        updated_at STRING,
        last_touched_at STRING DEFAULT '',
        PRIMARY KEY (id)
      )
    `);
    // F3 (C2): rows are keyed by ACTOR in session_id; root_id keeps the owning root session.
    // Migration for tables created before F3 (also runs on a fresh table: "already has property" is ignored).
    await this.run("ALTER TABLE SessionState ADD root_id STRING DEFAULT ''");

    // Attachment node table — content-addressed bytes index for image evidence.
    // NO embedding, NO vector index (mirrors SessionState). Keyed by sha256.
    // Holds only immutable byte metadata; chunk linkage lives on Chunk.attachment_refs.
    await this.run(`
      CREATE NODE TABLE Attachment (
        sha256 STRING,
        filename STRING DEFAULT '',
        mime STRING DEFAULT '',
        size_bytes INT64 DEFAULT 0,
        created_at STRING,
        updated_at STRING,
        PRIMARY KEY (sha256)
      )
    `);

  }

  private async createIndices(): Promise<void> {
    try {
      await this.run(
        "CALL CREATE_VECTOR_INDEX('Chunk', 'chunk_embedding_idx', 'embedding', metric := 'cosine')",
      );
    } catch (e) {
      passOn(e);
      // Index may already exist
    }
  }

  // === Chunk CRUD ===

  async createChunk(chunk: Omit<StoredChunk, 'created_at' | 'updated_at' | 'issue_ref' | 'issue_status' | 'issue_priority' | 'blocked_by' | 'attachment_refs' | 'issue_approval' | 'bead_links' | 'verdicts'> & Partial<Pick<StoredChunk, 'created_at' | 'updated_at' | 'issue_ref' | 'issue_status' | 'issue_priority' | 'blocked_by' | 'attachment_refs' | 'issue_approval' | 'bead_links' | 'verdicts'>>): Promise<string> {
    const now = new Date().toISOString();
    const createdAt = chunk.created_at ?? now;
    const updatedAt = chunk.updated_at ?? now;
    await this.queryParams(
      `CREATE (c:Chunk {
        id: $id,
        sync_id: $sync_id,
        content: $content,
        summary: $summary,
        embedding: cast($embedding, 'DOUBLE[${EMBEDDING_DIMENSIONS}]'),
        source: $source,
        category: $category,
        domain: $domain,
        importance: $importance,
        layer: $layer,
        keywords: $keywords,
        entities: $entities,
        tags: $tags,
        issue_ref: $issue_ref,
        issue_status: $issue_status,
        issue_priority: $issue_priority,
        blocked_by: $blocked_by,
        attachment_refs: $attachment_refs,
        issue_approval: $issue_approval,
        bead_links: $bead_links,
        verdicts: $verdicts,
        sync_extra: $sync_extra,
        created_at: $created_at,
        updated_at: $updated_at,
        version: $version,
        confidence: $confidence,
        validation_count: $validation_count,
        refutation_count: $refutation_count,
        last_validated_at: $last_validated_at,
        lifecycle: $lifecycle,
        access_count: $access_count
      })`,
      {
        id: chunk.id,
        sync_id: chunk.sync_id ?? '',
        content: chunk.content,
        summary: chunk.summary,
        embedding: chunk.embedding,
        source: chunk.source ?? '',
        category: chunk.category,
        domain: chunk.domain,
        importance: chunk.importance,
        layer: chunk.layer ?? 'core-knowledge',
        keywords: chunk.keywords,
        entities: chunk.entities,
        tags: chunk.tags,
        issue_ref: chunk.issue_ref ?? '',
        issue_status: chunk.issue_status ?? '',
        issue_priority: chunk.issue_priority ?? '',
        blocked_by: chunk.blocked_by ?? [],
        attachment_refs: chunk.attachment_refs ?? [],
        issue_approval: chunk.issue_approval ?? '',
        bead_links: chunk.bead_links ?? [],
        verdicts: chunk.verdicts ?? [],
        sync_extra: chunk.sync_extra ?? '',
        created_at: createdAt,
        updated_at: updatedAt,
        version: chunk.version,
        confidence: chunk.confidence ?? 0.5,
        validation_count: chunk.validation_count ?? 0,
        refutation_count: chunk.refutation_count ?? 0,
        last_validated_at: chunk.last_validated_at ?? '',
        lifecycle: chunk.lifecycle ?? 'active',
        access_count: chunk.access_count ?? 0,
      },
    );
    return chunk.id;
  }

  async getChunk(id: string): Promise<StoredChunk | null> {
    const rows = await this.queryParams(
      'MATCH (c:Chunk) WHERE c.id = $id RETURN c.*',
      { id },
    );
    if (rows.length === 0) return null;
    return this.rowToChunk(rows[0]);
  }

  async updateChunk(id: string, updates: Partial<StoredChunk>): Promise<void> {
    const hasEmbeddingUpdate = updates.embedding !== undefined;

    if (hasEmbeddingUpdate) {
      // the note is removed and stored again in several statements
      await this.transaction(() => this.replaceChunk(id, updates));
    } else {
      // No embedding update — safe to use SET directly
      const setClauses: string[] = ['c.updated_at = $updated_at'];
      const params: Record<string, unknown> = {
        id,
        updated_at: new Date().toISOString(),
      };

      if (updates.sync_id !== undefined) {
        setClauses.push('c.sync_id = $sync_id');
        params.sync_id = updates.sync_id;
      }
      if (updates.content !== undefined) {
        setClauses.push('c.content = $content');
        params.content = updates.content;
      }
      if (updates.summary !== undefined) {
        setClauses.push('c.summary = $summary');
        params.summary = updates.summary;
      }
      if (updates.source !== undefined) {
        setClauses.push('c.source = $source');
        params.source = updates.source;
      }
      if (updates.category !== undefined) {
        setClauses.push('c.category = $category');
        params.category = updates.category;
      }
      if (updates.domain !== undefined) {
        setClauses.push('c.domain = $domain');
        params.domain = updates.domain;
      }
      if (updates.importance !== undefined) {
        setClauses.push('c.importance = $importance');
        params.importance = updates.importance;
      }
      if (updates.layer !== undefined) {
        setClauses.push('c.layer = $layer');
        params.layer = updates.layer;
      }
      if (updates.keywords !== undefined) {
        setClauses.push('c.keywords = $keywords');
        params.keywords = updates.keywords;
      }
      if (updates.entities !== undefined) {
        setClauses.push('c.entities = $entities');
        params.entities = updates.entities;
      }
      if (updates.tags !== undefined) {
        setClauses.push('c.tags = $tags');
        params.tags = updates.tags;
      }
      if (updates.version !== undefined) {
        setClauses.push('c.version = $version');
        params.version = updates.version;
      }
      if (updates.confidence !== undefined) {
        setClauses.push('c.confidence = $confidence');
        params.confidence = updates.confidence;
      }
      if (updates.validation_count !== undefined) {
        setClauses.push('c.validation_count = $validation_count');
        params.validation_count = updates.validation_count;
      }
      if (updates.refutation_count !== undefined) {
        setClauses.push('c.refutation_count = $refutation_count');
        params.refutation_count = updates.refutation_count;
      }
      if (updates.last_validated_at !== undefined) {
        setClauses.push('c.last_validated_at = $last_validated_at');
        params.last_validated_at = updates.last_validated_at;
      }
      if (updates.lifecycle !== undefined) {
        setClauses.push('c.lifecycle = $lifecycle');
        params.lifecycle = updates.lifecycle;
      }
      if (updates.access_count !== undefined) {
        setClauses.push('c.access_count = $access_count');
        params.access_count = updates.access_count;
      }
      if (updates.issue_ref !== undefined) {
        setClauses.push('c.issue_ref = $issue_ref');
        params.issue_ref = updates.issue_ref;
      }
      if (updates.issue_status !== undefined) {
        setClauses.push('c.issue_status = $issue_status');
        params.issue_status = updates.issue_status;
      }
      if (updates.issue_priority !== undefined) {
        setClauses.push('c.issue_priority = $issue_priority');
        params.issue_priority = updates.issue_priority;
      }
      if (updates.blocked_by !== undefined) {
        setClauses.push('c.blocked_by = $blocked_by');
        params.blocked_by = updates.blocked_by;
      }
      if (updates.attachment_refs !== undefined) {
        setClauses.push('c.attachment_refs = $attachment_refs');
        params.attachment_refs = updates.attachment_refs;
      }
      if (updates.issue_approval !== undefined) {
        setClauses.push('c.issue_approval = $issue_approval');
        params.issue_approval = updates.issue_approval;
      }
      if (updates.bead_links !== undefined) {
        setClauses.push('c.bead_links = $bead_links');
        params.bead_links = updates.bead_links;
      }
      if (updates.verdicts !== undefined) {
        setClauses.push('c.verdicts = $verdicts');
        params.verdicts = updates.verdicts;
      }
      if (updates.sync_extra !== undefined) {
        setClauses.push('c.sync_extra = $sync_extra');
        params.sync_extra = updates.sync_extra;
      }
      await this.queryParams(
        `MATCH (c:Chunk) WHERE c.id = $id SET ${setClauses.join(', ')}`,
        params,
      );
    }
  }

  private async replaceChunk(id: string, updates: Partial<StoredChunk>): Promise<void> {
    // KuzuDB does not allow SET on vector-indexed columns.
    // Workaround: save relations, delete node, re-insert, restore relations.
    const existing = await this.getChunk(id);
    if (!existing) throw new Error(`Chunk not found: ${id}`);

    const merged: StoredChunk = {
      ...existing,
      ...updates,
      id, // preserve original ID
      updated_at: new Date().toISOString(),
    };

    // Save all relationships before deleting the node
    const savedRelations = await this.saveChunkRelations(id);

    // Delete the old node (DETACH removes relationships too)
    await this.deleteChunk(id);

    // Re-insert with merged data
    await this.createChunk({
      id: merged.id,
      sync_id: merged.sync_id,
      content: merged.content,
      summary: merged.summary,
      embedding: merged.embedding,
      source: merged.source,
      category: merged.category,
      domain: merged.domain,
      importance: merged.importance,
      layer: merged.layer,
      keywords: merged.keywords,
      entities: merged.entities,
      tags: merged.tags,
      issue_ref: merged.issue_ref,
      issue_status: merged.issue_status,
      issue_priority: merged.issue_priority,
      blocked_by: merged.blocked_by,
      attachment_refs: merged.attachment_refs,
      issue_approval: merged.issue_approval,
      bead_links: merged.bead_links,
      verdicts: merged.verdicts,
      sync_extra: merged.sync_extra,
      created_at: existing.created_at,
      updated_at: merged.updated_at,
      version: merged.version,
      confidence: merged.confidence,
      validation_count: merged.validation_count,
      refutation_count: merged.refutation_count,
      last_validated_at: merged.last_validated_at,
      lifecycle: merged.lifecycle,
      access_count: merged.access_count,
    });

    // Restore saved relationships
    await this.restoreChunkRelations(id, savedRelations);
  }

  async deleteChunk(id: string): Promise<void> {
    await this.queryParams(
      'MATCH (c:Chunk) WHERE c.id = $id DETACH DELETE c',
      { id },
    );
  }

  async listChunks(filters: ListFilters, limit = 50): Promise<StoredChunk[]> {
    const conditions: string[] = [];
    const params: Record<string, unknown> = { limit };

    if (filters.domain) {
      conditions.push('(c.domain = $domain OR c.domain STARTS WITH $domainPrefix)');
      params.domain = filters.domain;
      params.domainPrefix = filters.domain + '.';
    }
    if (filters.category) {
      conditions.push('c.category = $category');
      params.category = filters.category;
    }
    if (filters.importance) {
      conditions.push('c.importance = $importance');
      params.importance = filters.importance;
    }
    if (filters.layer) {
      conditions.push('c.layer = $layer');
      params.layer = filters.layer;
    }
    if (filters.source) {
      conditions.push('c.source = $source');
      params.source = filters.source;
    }
    if (filters.min_confidence !== undefined) {
      conditions.push('c.confidence >= $min_confidence');
      params.min_confidence = filters.min_confidence;
    }
    if (filters.lifecycle) {
      conditions.push('c.lifecycle = $lifecycle');
      params.lifecycle = filters.lifecycle;
    }
    if (filters.since) {
      conditions.push('c.updated_at >= $since');
      params.since = filters.since;
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    let rows = await this.queryParams(
      `MATCH (c:Chunk) ${where} RETURN c.* LIMIT $limit`,
      params,
    );

    // Post-filter by tags (KuzuDB lacks parameterized array-contains in WHERE)
    if (filters.tags && filters.tags.length > 0) {
      const filterTags = filters.tags;
      const chunks = rows.map((r) => this.rowToChunk(r));
      return chunks.filter((c) => filterTags.some((t) => c.tags.includes(t)));
    }
    return rows.map((r) => this.rowToChunk(r));
  }

  // === Sync ===

  async findChunkBySyncId(syncId: string): Promise<StoredChunk | null> {
    const rows = await this.queryParams(
      'MATCH (c:Chunk) WHERE c.sync_id = $syncId RETURN c.*',
      { syncId },
    );
    if (rows.length === 0) return null;
    return this.rowToChunk(rows[0]);
  }

  async findChunkIdsByPrefix(prefix: string, limit: number): Promise<string[]> {
    const rows = await this.queryParams(
      `MATCH (c:Chunk) WHERE starts_with(c.id, $prefix) RETURN c.id AS id ORDER BY c.id LIMIT ${Math.max(1, Math.floor(limit))}`,
      { prefix },
    );
    return rows.map((r) => r.id as string);
  }

  // === Relationships ===

  async createRelation(
    fromId: string,
    toId: string,
    relType: string,
    props?: Record<string, string>,
  ): Promise<void> {
    const entries = props ? Object.entries(props) : [];
    const params: Record<string, unknown> = { fromId, toId };

    let propsClause = '';
    if (entries.length > 0) {
      const propParts = entries.map(([k, v], i) => {
        params[`prop_${i}`] = v;
        return `${k}: $prop_${i}`;
      });
      propsClause = ` {${propParts.join(', ')}}`;
    }

    await this.queryParams(
      `MATCH (a:Chunk), (b:Chunk)
       WHERE a.id = $fromId AND b.id = $toId
       CREATE (a)-[:${relType}${propsClause}]->(b)`,
      params,
    );
  }

  private async deleteRelationsForNode(nodeId: string, table: string): Promise<void> {
    // Delete all outgoing and incoming relationships
    await this.queryParams(
      `MATCH (n:${table})-[r]->() WHERE n.id = $id DELETE r`,
      { id: nodeId },
    );
    await this.queryParams(
      `MATCH ()-[r]->(n:${table}) WHERE n.id = $id DELETE r`,
      { id: nodeId },
    );
  }

  /** Delete only auto-created RELATES_TO edges for a chunk (both directions). */
  async deleteAutoRelations(chunkId: string): Promise<void> {
    try {
      await this.queryParams(
        `MATCH (c:Chunk)-[r:RELATES_TO]->(t:Chunk)
         WHERE c.id = $id AND r.auto_created = 'true'
         DELETE r`,
        { id: chunkId },
      );
    } catch (e) {
      passOn(e);
      log('deleteAutoRelations outgoing failed:', e);
    }
    try {
      await this.queryParams(
        `MATCH (s:Chunk)-[r:RELATES_TO]->(c:Chunk)
         WHERE c.id = $id AND r.auto_created = 'true'
         DELETE r`,
        { id: chunkId },
      );
    } catch (e) {
      passOn(e);
      log('deleteAutoRelations incoming failed:', e);
    }
  }

  /**
   * Save all Chunk relations before a DETACH DELETE.
   * Returns a list of saved edges that can be restored after re-creating the node.
   */
  private async saveChunkRelations(chunkId: string): Promise<SavedRelation[]> {
    const saved: SavedRelation[] = [];

    // Chunk → Chunk (outgoing)
    const chunkRelTypes = [
      { type: 'RELATES_TO', propCols: ['r.auto_created AS auto_created'] },
      { type: 'DEPENDS_ON', propCols: ['r.auto_created AS auto_created'] },
      { type: 'CONTRADICTS', propCols: ['r.auto_created AS auto_created'] },
      { type: 'SUPERSEDES', propCols: ['r.reason AS reason'] },
      { type: 'TRIGGERS', propCols: ['r.description AS description', 'r.auto_created AS auto_created'] },
      { type: 'REQUIRES', propCols: ['r.description AS description', 'r.auto_created AS auto_created'] },
      { type: 'PRODUCES', propCols: ['r.description AS description', 'r.auto_created AS auto_created'] },
      { type: 'IS_PART_OF', propCols: ['r.description AS description', 'r.auto_created AS auto_created'] },
      { type: 'CONSTRAINS', propCols: ['r.description AS description', 'r.auto_created AS auto_created'] },
      { type: 'PRECEDES', propCols: ['r.description AS description', 'r.auto_created AS auto_created'] },
      { type: 'TRANSITIONS_TO', propCols: ['r.description AS description', 'r.auto_created AS auto_created'] },
      { type: 'GOVERNED_BY', propCols: ['r.description AS description', 'r.auto_created AS auto_created'] },
    ];

    for (const { type, propCols } of chunkRelTypes) {
      const returnCols = ['t.id AS target_id', ...propCols].join(', ');
      const rows = await this.queryParams(
        `MATCH (c:Chunk)-[r:${type}]->(t:Chunk) WHERE c.id = $id RETURN ${returnCols}`,
        { id: chunkId },
      );
      for (const row of rows) {
        const props: Record<string, string> = {};
        if (row['auto_created']) {
          props['auto_created'] = row['auto_created'] as string;
        }
        if (row['reason']) {
          props['reason'] = row['reason'] as string;
        }
        if (row['description']) {
          props['description'] = row['description'] as string;
        }
        saved.push({
          relType: type,
          direction: 'outgoing',
          otherId: row['target_id'] as string,
          props: Object.keys(props).length > 0 ? props : undefined,
        });
      }
    }

    // Chunk → Chunk (incoming)
    for (const { type, propCols } of chunkRelTypes) {
      const returnCols = ['s.id AS source_id', ...propCols].join(', ');
      const rows = await this.queryParams(
        `MATCH (s:Chunk)-[r:${type}]->(c:Chunk) WHERE c.id = $id RETURN ${returnCols}`,
        { id: chunkId },
      );
      for (const row of rows) {
        const props: Record<string, string> = {};
        if (row['auto_created']) {
          props['auto_created'] = row['auto_created'] as string;
        }
        if (row['reason']) {
          props['reason'] = row['reason'] as string;
        }
        if (row['description']) {
          props['description'] = row['description'] as string;
        }
        saved.push({
          relType: type,
          direction: 'incoming',
          otherId: row['source_id'] as string,
          props: Object.keys(props).length > 0 ? props : undefined,
        });
      }
    }

    return saved;
  }

  /** Restore previously saved relations after re-creating a chunk node. */
  private async restoreChunkRelations(chunkId: string, relations: SavedRelation[]): Promise<void> {
    for (const rel of relations) {
      if (rel.direction === 'outgoing') {
        await this.createRelation(chunkId, rel.otherId, rel.relType, rel.props);
      } else {
        await this.createRelation(rel.otherId, chunkId, rel.relType, rel.props);
      }
    }
  }

  // === Search ===

  async vectorSearch(
    embedding: number[],
    k: number,
    filters?: QueryFilters,
  ): Promise<Array<{ chunk: StoredChunk; distance: number }>> {
    // Vector search returns node and distance
    // Note: QUERY_VECTOR_INDEX doesn't support cast() in parameterized form,
    // so we pass the embedding directly as a $emb parameter.
    const rows = await this.queryParams(
      `CALL QUERY_VECTOR_INDEX('Chunk', 'chunk_embedding_idx', $emb, $k)
       RETURN node.id AS id, node.sync_id AS sync_id, node.content AS content, node.summary AS summary,
              node.source AS source, node.category AS category,
              node.domain AS domain, node.importance AS importance, node.layer AS layer,
              node.keywords AS keywords,
              node.entities AS entities, node.tags AS tags, node.created_at AS created_at,
              node.updated_at AS updated_at, node.version AS version,
              node.confidence AS confidence, node.validation_count AS validation_count,
              node.refutation_count AS refutation_count, node.last_validated_at AS last_validated_at,
              node.lifecycle AS lifecycle, node.access_count AS access_count,
              node.issue_ref AS issue_ref, node.issue_status AS issue_status,
              node.issue_priority AS issue_priority, node.blocked_by AS blocked_by,
              node.attachment_refs AS attachment_refs,
              node.issue_approval AS issue_approval,
              node.bead_links AS bead_links,
              node.verdicts AS verdicts,
              node.sync_extra AS sync_extra,
              distance
       ORDER BY distance`,
      { emb: embedding, k },
    );

    const results = rows.map((r) => ({
      chunk: this.flatRowToChunk(r),
      distance: r.distance as number,
    }));

    return results.filter((r) => matchesFilters(r.chunk, filters));
  }

  /** Raw vector search with no metadata filters — used for dedup checks. */
  async vectorSearchUnfiltered(
    embedding: number[],
    k: number,
  ): Promise<Array<{ chunk: StoredChunk; distance: number }>> {
    const rows = await this.queryParams(
      `CALL QUERY_VECTOR_INDEX('Chunk', 'chunk_embedding_idx', $emb, $k)
       RETURN node.id AS id, node.sync_id AS sync_id, node.content AS content, node.summary AS summary,
              node.source AS source, node.category AS category,
              node.domain AS domain, node.importance AS importance, node.layer AS layer,
              node.keywords AS keywords,
              node.entities AS entities, node.tags AS tags, node.created_at AS created_at,
              node.updated_at AS updated_at, node.version AS version,
              node.confidence AS confidence, node.validation_count AS validation_count,
              node.refutation_count AS refutation_count, node.last_validated_at AS last_validated_at,
              node.lifecycle AS lifecycle, node.access_count AS access_count,
              node.issue_ref AS issue_ref, node.issue_status AS issue_status,
              node.issue_priority AS issue_priority, node.blocked_by AS blocked_by,
              node.attachment_refs AS attachment_refs,
              node.issue_approval AS issue_approval,
              node.bead_links AS bead_links,
              node.verdicts AS verdicts,
              node.sync_extra AS sync_extra,
              distance
       ORDER BY distance`,
      { emb: embedding, k },
    );

    return rows.map((r) => ({
      chunk: this.flatRowToChunk(r),
      distance: r.distance as number,
    }));
  }

  async getRelatedChunks(chunkId: string, depth = 2): Promise<StoredChunk[]> {
    const rows = await this.queryParams(
      `MATCH (c:Chunk {id: $id})-[r:RELATES_TO|DEPENDS_ON|CONTRADICTS|SUPERSEDES|TRIGGERS|REQUIRES|PRODUCES|IS_PART_OF|CONSTRAINS|PRECEDES|TRANSITIONS_TO|GOVERNED_BY*1..${depth}]-(related:Chunk)
       RETURN DISTINCT related.*`,
      { id: chunkId },
    );
    return rows.map((r) => this.rowToChunk(r));
  }

  async getGoverningNeighbors(chunkId: string): Promise<StoredChunk[]> {
    const rows = await this.queryParams(
      `MATCH (c:Chunk {id: $id})-[r:CONSTRAINS|GOVERNED_BY]-(related:Chunk)
       RETURN DISTINCT related.*`,
      { id: chunkId },
    );
    return rows.map((r) => this.rowToChunk(r));
  }

  async getSupersessionEdges(ids: string[]): Promise<Array<{ newer: string; older: string; older_tags: string[] }>> {
    if (ids.length === 0) return [];
    const rows = await this.queryParams(
      `MATCH (a:Chunk)-[:SUPERSEDES]->(b:Chunk)
       WHERE a.id IN $ids OR b.id IN $ids
       RETURN a.id AS newer, b.id AS older, b.tags AS older_tags`,
      { ids },
    );
    return rows.map((r) => ({ newer: r.newer as string, older: r.older as string, older_tags: (r.older_tags as string[] | null) ?? [] }));
  }

  async findChunksByDomain(domain: string): Promise<StoredChunk[]> {
    const rows = await this.queryParams(
      'MATCH (c:Chunk) WHERE c.domain = $domain RETURN c.*',
      { domain },
    );
    return rows.map((r) => this.rowToChunk(r));
  }

  async findChunksByKeyword(keyword: string): Promise<StoredChunk[]> {
    const lowerKeyword = keyword.toLowerCase();
    const rows = await this.queryParams(
      `MATCH (c:Chunk)
       WHERE c.content CONTAINS $keyword OR c.summary CONTAINS $keyword
       RETURN c.*`,
      { keyword: lowerKeyword },
    );
    return rows.map((r) => this.rowToChunk(r));
  }

  // === Dashboard / Stats ===

  async getAllEdges(): Promise<GraphEdge[]> {
    const edges: GraphEdge[] = [];

    // Chunk → Chunk relationships
    const chunkRelTypes = [
      { type: 'RELATES_TO', hasAutoProp: true },
      { type: 'DEPENDS_ON', hasAutoProp: true },
      { type: 'CONTRADICTS', hasAutoProp: true },
      { type: 'SUPERSEDES', hasAutoProp: false },
      { type: 'TRIGGERS', hasAutoProp: true },
      { type: 'REQUIRES', hasAutoProp: true },
      { type: 'PRODUCES', hasAutoProp: true },
      { type: 'IS_PART_OF', hasAutoProp: true },
      { type: 'CONSTRAINS', hasAutoProp: true },
      { type: 'PRECEDES', hasAutoProp: true },
      { type: 'TRANSITIONS_TO', hasAutoProp: true },
      { type: 'GOVERNED_BY', hasAutoProp: true },
    ];

    for (const { type, hasAutoProp } of chunkRelTypes) {
      try {
        const returnCols = hasAutoProp
          ? 'a.id AS from_id, b.id AS to_id, r.auto_created AS auto_created'
          : 'a.id AS from_id, b.id AS to_id';
        const rows = await this.query(
          `MATCH (a:Chunk)-[r:${type}]->(b:Chunk) RETURN ${returnCols}`
        );
        for (const row of rows) {
          edges.push({
            from: row['from_id'] as string,
            to: row['to_id'] as string,
            relation: type.toLowerCase(),
            from_table: 'Chunk',
            to_table: 'Chunk',
            auto_created: hasAutoProp ? (row['auto_created'] as string) === 'true' : undefined,
          });
        }
      } catch (e) {
        passOn(e);
        // Table may not have edges yet
      }
    }

    return edges;
  }

  async getStats(): Promise<{ total_chunks: number; total_edges: number; by_domain: Record<string, number>; by_category: Record<string, number>; by_importance: Record<string, number> }> {
    const [chunkCount] = await this.query('MATCH (c:Chunk) RETURN count(c) AS cnt');

    // Count all edges across all Chunk→Chunk relationship types
    let totalEdges = 0;
    const relTypes = ['RELATES_TO', 'DEPENDS_ON', 'CONTRADICTS', 'SUPERSEDES', 'TRIGGERS', 'REQUIRES', 'PRODUCES', 'IS_PART_OF', 'CONSTRAINS', 'PRECEDES', 'TRANSITIONS_TO', 'GOVERNED_BY'];
    for (const type of relTypes) {
      try {
        const [row] = await this.query(`MATCH (a:Chunk)-[r:${type}]->(b:Chunk) RETURN count(r) AS cnt`);
        totalEdges += Number(row?.['cnt'] ?? 0);
      } catch (e) {
        passOn(e);
        // Table may be empty
      }
    }

    // Group-by queries
    const domainRows = await this.query('MATCH (c:Chunk) RETURN c.domain AS domain, count(c) AS cnt');
    const categoryRows = await this.query('MATCH (c:Chunk) RETURN c.category AS category, count(c) AS cnt');
    const importanceRows = await this.query('MATCH (c:Chunk) RETURN c.importance AS importance, count(c) AS cnt');

    const toRecord = (rows: Record<string, unknown>[], keyCol: string): Record<string, number> => {
      const result: Record<string, number> = {};
      for (const row of rows) {
        const key = (row[keyCol] as string) || 'unknown';
        result[key] = Number(row['cnt'] ?? 0);
      }
      return result;
    };

    return {
      total_chunks: Number(chunkCount?.['cnt'] ?? 0),
      total_edges: totalEdges,
      by_domain: toRecord(domainRows, 'domain'),
      by_category: toRecord(categoryRows, 'category'),
      by_importance: toRecord(importanceRows, 'importance'),
    };
  }

  // === Utility ===

  async close(): Promise<void> {
    this.closing = true;
    // a save or a repair ends first; its error went to the statements that waited for it
    while (this.gate) await this.gate.catch(() => {});
    const idle = await this.drain();
    if (!idle) log(`KuzuStorage: closing with ${this.inflight} queries still running`);
    if (idle && this.conn) {
      // the engine saves nothing in close(); a save that fails here leaves the file and its log for the next open
      try { closeResults(await this.conn.query('CHECKPOINT')); }
      catch (e: unknown) { logError('KuzuStorage: checkpoint failed:', e instanceof Error ? e.message : String(e)); }
    }
    this.broken = false;
    await this.closeHandle();
    log('KuzuStorage closed');
  }

  // === Row mapping helpers ===

  /** Map a row from `RETURN c.*` (c.id, c.content, ...) to StoredChunk */
  private rowToChunk(row: Record<string, unknown>): StoredChunk {
    return {
      id: (row['c.id'] ?? row['related.id'] ?? '') as string,
      sync_id: (row['c.sync_id'] ?? row['related.sync_id'] ?? '') as string,
      content: (row['c.content'] ?? row['related.content'] ?? '') as string,
      summary: (row['c.summary'] ?? row['related.summary'] ?? '') as string,
      embedding: (row['c.embedding'] ?? row['related.embedding'] ?? []) as number[],
      source: (row['c.source'] ?? row['related.source'] ?? null) as string | null,
      category: (row['c.category'] ?? row['related.category'] ?? '') as string,
      domain: (row['c.domain'] ?? row['related.domain'] ?? '') as string,
      importance: (row['c.importance'] ?? row['related.importance'] ?? '') as string,
      layer: (row['c.layer'] ?? row['related.layer'] ?? null) as string | null,
      keywords: (row['c.keywords'] ?? row['related.keywords'] ?? []) as string[],
      entities: (row['c.entities'] ?? row['related.entities'] ?? []) as string[],
      tags: (row['c.tags'] ?? row['related.tags'] ?? []) as string[],
      created_at: (row['c.created_at'] ?? row['related.created_at'] ?? '') as string,
      updated_at: (row['c.updated_at'] ?? row['related.updated_at'] ?? '') as string,
      version: Number(row['c.version'] ?? row['related.version'] ?? 0),
      confidence: Number(row['c.confidence'] ?? row['related.confidence'] ?? 0.5),
      validation_count: Number(row['c.validation_count'] ?? row['related.validation_count'] ?? 0),
      refutation_count: Number(row['c.refutation_count'] ?? row['related.refutation_count'] ?? 0),
      last_validated_at: (row['c.last_validated_at'] ?? row['related.last_validated_at'] ?? '') as string,
      lifecycle: (row['c.lifecycle'] ?? row['related.lifecycle'] ?? 'active') as string,
      access_count: Number(row['c.access_count'] ?? row['related.access_count'] ?? 0),
      issue_ref: (row['c.issue_ref'] ?? row['related.issue_ref'] ?? '') as string,
      issue_status: (row['c.issue_status'] ?? row['related.issue_status'] ?? '') as string,
      issue_priority: (row['c.issue_priority'] ?? row['related.issue_priority'] ?? '') as string,
      blocked_by: (row['c.blocked_by'] ?? row['related.blocked_by'] ?? []) as string[],
      attachment_refs: (row['c.attachment_refs'] ?? row['related.attachment_refs'] ?? []) as string[],
      issue_approval: (row['c.issue_approval'] ?? row['related.issue_approval'] ?? '') as string,
      bead_links: (row['c.bead_links'] ?? row['related.bead_links'] ?? []) as string[],
      verdicts: (row['c.verdicts'] ?? row['related.verdicts'] ?? []) as string[],
      sync_extra: (row['c.sync_extra'] ?? row['related.sync_extra'] ?? '') as string,
    };
  }

  /** Map a row from flat column aliases (id, content, ...) to StoredChunk — for vector search */
  private flatRowToChunk(row: Record<string, unknown>): StoredChunk {
    return {
      id: (row['id'] ?? '') as string,
      sync_id: (row['sync_id'] ?? '') as string,
      content: (row['content'] ?? '') as string,
      summary: (row['summary'] ?? '') as string,
      embedding: (row['embedding'] ?? []) as number[],
      source: (row['source'] ?? null) as string | null,
      category: (row['category'] ?? '') as string,
      domain: (row['domain'] ?? '') as string,
      importance: (row['importance'] ?? '') as string,
      layer: (row['layer'] ?? null) as string | null,
      keywords: (row['keywords'] ?? []) as string[],
      entities: (row['entities'] ?? []) as string[],
      tags: (row['tags'] ?? []) as string[],
      created_at: (row['created_at'] ?? '') as string,
      updated_at: (row['updated_at'] ?? '') as string,
      version: Number(row['version'] ?? 0),
      confidence: Number(row['confidence'] ?? 0.5),
      validation_count: Number(row['validation_count'] ?? 0),
      refutation_count: Number(row['refutation_count'] ?? 0),
      last_validated_at: (row['last_validated_at'] ?? '') as string,
      lifecycle: (row['lifecycle'] ?? 'active') as string,
      access_count: Number(row['access_count'] ?? 0),
      issue_ref: (row['issue_ref'] ?? '') as string,
      issue_status: (row['issue_status'] ?? '') as string,
      issue_priority: (row['issue_priority'] ?? '') as string,
      blocked_by: (row['blocked_by'] ?? []) as string[],
      attachment_refs: (row['attachment_refs'] ?? []) as string[],
      issue_approval: (row['issue_approval'] ?? '') as string,
      bead_links: (row['bead_links'] ?? []) as string[],
      verdicts: (row['verdicts'] ?? []) as string[],
      sync_extra: (row['sync_extra'] ?? '') as string,
    };
  }

  // === Access tracking ===

  async incrementAccessCount(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    // One transaction for the whole batch: per-transaction overhead, not per-row, is what accumulates.
    await this.queryParams(
      'UNWIND $ids AS cid MATCH (c:Chunk) WHERE c.id = cid SET c.access_count = c.access_count + 1',
      { ids },
    );
  }

  // === SessionState CRUD (volatile working-state — no embedding, cheap in-place SET) ===

  async createSessionState(
    row: Omit<SessionStateRow, 'created_at' | 'updated_at'> & Partial<Pick<SessionStateRow, 'created_at' | 'updated_at'>>,
  ): Promise<string> {
    const now = new Date().toISOString();
    const createdAt = row.created_at ?? now;
    const updatedAt = row.updated_at ?? now;
    await this.queryParams(
      `CREATE (s:SessionState {
        id: $id,
        session_id: $session_id,
        project_id: $project_id,
        artifact_type: $artifact_type,
        status: $status,
        title: $title,
        body: $body,
        refs: $refs,
        version: $version,
        pinned: $pinned,
        active: $active,
        created_at: $created_at,
        updated_at: $updated_at,
        last_touched_at: $last_touched_at,
        root_id: $root_id
      })`,
      {
        id: row.id,
        session_id: row.session_id ?? '',
        root_id: row.root_id ?? '',
        project_id: row.project_id ?? '',
        artifact_type: row.artifact_type,
        status: row.status ?? '',
        title: row.title ?? '',
        body: row.body ?? '',
        refs: row.refs ?? [],
        version: row.version ?? 1,
        pinned: row.pinned ?? false,
        active: row.active ?? true,
        created_at: createdAt,
        updated_at: updatedAt,
        last_touched_at: row.last_touched_at ?? updatedAt,
      },
    );
    return row.id;
  }

  async getSessionState(id: string): Promise<SessionStateRow | null> {
    const rows = await this.queryParams(
      'MATCH (s:SessionState) WHERE s.id = $id RETURN s.*',
      { id },
    );
    if (rows.length === 0) return null;
    return this.rowToSessionState(rows[0]);
  }

  async updateSessionState(id: string, updates: Partial<SessionStateRow>): Promise<void> {
    // No vector-indexed column — safe to use SET directly (the cheap path).
    const setClauses: string[] = ['s.updated_at = $updated_at'];
    const params: Record<string, unknown> = {
      id,
      updated_at: new Date().toISOString(),
    };

    if (updates.session_id !== undefined) {
      setClauses.push('s.session_id = $session_id');
      params.session_id = updates.session_id;
    }
    if (updates.project_id !== undefined) {
      setClauses.push('s.project_id = $project_id');
      params.project_id = updates.project_id;
    }
    if (updates.artifact_type !== undefined) {
      setClauses.push('s.artifact_type = $artifact_type');
      params.artifact_type = updates.artifact_type;
    }
    if (updates.status !== undefined) {
      setClauses.push('s.status = $status');
      params.status = updates.status;
    }
    if (updates.title !== undefined) {
      setClauses.push('s.title = $title');
      params.title = updates.title;
    }
    if (updates.body !== undefined) {
      setClauses.push('s.body = $body');
      params.body = updates.body;
    }
    if (updates.refs !== undefined) {
      setClauses.push('s.refs = $refs');
      params.refs = updates.refs;
    }
    if (updates.version !== undefined) {
      // version is caller-controlled: it doubles as the plan-version number (M4)
      // and the CAS counter (M9, via casUpdateSessionState). NOT auto-incremented
      // here — a plain update preserves the existing version. CAS soundness
      // therefore requires all writers on a contended row to use expected_version.
      setClauses.push('s.version = $version');
      params.version = updates.version;
    }
    if (updates.pinned !== undefined) {
      setClauses.push('s.pinned = $pinned');
      params.pinned = updates.pinned;
    }
    if (updates.active !== undefined) {
      setClauses.push('s.active = $active');
      params.active = updates.active;
    }
    if (updates.last_touched_at !== undefined) {
      setClauses.push('s.last_touched_at = $last_touched_at');
      params.last_touched_at = updates.last_touched_at;
    }
    await this.queryParams(
      `MATCH (s:SessionState) WHERE s.id = $id SET ${setClauses.join(', ')}`,
      params,
    );
  }

  async listSessionState(filters: SessionStateFilters): Promise<SessionStateRow[]> {
    const conditions: string[] = [];
    const params: Record<string, unknown> = {};

    if (filters.session_id !== undefined) {
      conditions.push('s.session_id = $session_id');
      params.session_id = filters.session_id;
    }
    if (filters.project_id !== undefined) {
      conditions.push('s.project_id = $project_id');
      params.project_id = filters.project_id;
    }
    if (filters.artifact_type !== undefined) {
      conditions.push('s.artifact_type = $artifact_type');
      params.artifact_type = filters.artifact_type;
    }
    if (filters.status !== undefined) {
      conditions.push('s.status = $status');
      params.status = filters.status;
    }
    if (filters.active !== undefined) {
      conditions.push('s.active = $active');
      params.active = filters.active;
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = await this.queryParams(
      `MATCH (s:SessionState) ${where} RETURN s.*`,
      params,
    );
    return rows.map((r) => this.rowToSessionState(r));
  }

  async deleteSessionState(id: string): Promise<void> {
    await this.queryParams(
      'MATCH (s:SessionState) WHERE s.id = $id DETACH DELETE s',
      { id },
    );
  }

  /** Map a row from `RETURN s.*` (s.id, s.session_id, ...) to SessionStateRow */
  private rowToSessionState(row: Record<string, unknown>): SessionStateRow {
    return {
      id: (row['s.id'] ?? '') as string,
      session_id: (row['s.session_id'] ?? '') as string,
      root_id: (row['s.root_id'] ?? '') as string,
      project_id: (row['s.project_id'] ?? '') as string,
      artifact_type: (row['s.artifact_type'] ?? '') as string,
      status: (row['s.status'] ?? '') as string,
      title: (row['s.title'] ?? '') as string,
      body: (row['s.body'] ?? '') as string,
      refs: (row['s.refs'] ?? []) as string[],
      version: Number(row['s.version'] ?? 1),
      pinned: Boolean(row['s.pinned'] ?? false),
      active: Boolean(row['s.active'] ?? true),
      created_at: (row['s.created_at'] ?? '') as string,
      updated_at: (row['s.updated_at'] ?? '') as string,
      last_touched_at: (row['s.last_touched_at'] ?? '') as string,
    };
  }

  // === Attachment CRUD (content-addressed bytes index — no embedding, no vector index) ===

  async createAttachment(
    row: Omit<AttachmentRow, 'created_at' | 'updated_at'> & Partial<Pick<AttachmentRow, 'created_at' | 'updated_at'>>,
  ): Promise<string> {
    const now = new Date().toISOString();
    const createdAt = row.created_at ?? now;
    const updatedAt = row.updated_at ?? now;
    await this.queryParams(
      `CREATE (a:Attachment {
        sha256: $sha256,
        filename: $filename,
        mime: $mime,
        size_bytes: $size_bytes,
        created_at: $created_at,
        updated_at: $updated_at
      })`,
      {
        sha256: row.sha256,
        filename: row.filename ?? '',
        mime: row.mime ?? '',
        size_bytes: row.size_bytes ?? 0,
        created_at: createdAt,
        updated_at: updatedAt,
      },
    );
    return row.sha256;
  }

  async getAttachment(sha256: string): Promise<AttachmentRow | null> {
    const rows = await this.queryParams(
      'MATCH (a:Attachment) WHERE a.sha256 = $sha256 RETURN a.*',
      { sha256 },
    );
    if (rows.length === 0) return null;
    return this.rowToAttachment(rows[0]);
  }

  async listAttachments(filters: AttachmentFilters): Promise<AttachmentRow[]> {
    const conditions: string[] = [];
    const params: Record<string, unknown> = {};
    if (filters.sha256 !== undefined) {
      conditions.push('a.sha256 = $sha256');
      params.sha256 = filters.sha256;
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = await this.queryParams(
      `MATCH (a:Attachment) ${where} RETURN a.*`,
      params,
    );
    return rows.map((r) => this.rowToAttachment(r));
  }

  async deleteAttachment(sha256: string): Promise<void> {
    await this.queryParams(
      'MATCH (a:Attachment) WHERE a.sha256 = $sha256 DELETE a',
      { sha256 },
    );
  }

  /** Count how many chunks reference this sha256 via their attachment_refs ("<sha>|<caption>"). */
  async countAttachmentRefs(sha256: string): Promise<number> {
    // Kuzu does not support parameters inside an any(... WHERE ...) predicate, so we
    // fetch non-empty ref arrays and match in JS: exact sha or "<sha>|<caption>" prefix.
    const rows = await this.queryParams(
      `MATCH (c:Chunk)
       WHERE size(c.attachment_refs) > 0
       RETURN c.attachment_refs AS refs`,
      {},
    );
    const prefix = sha256 + '|';
    let count = 0;
    for (const row of rows) {
      const refs = (row['refs'] ?? []) as string[];
      if (refs.some((r) => r === sha256 || r.startsWith(prefix))) count++;
    }
    return count;
  }

  /** Map a row from `RETURN a.*` (a.sha256, a.filename, ...) to AttachmentRow */
  private rowToAttachment(row: Record<string, unknown>): AttachmentRow {
    return {
      sha256: (row['a.sha256'] ?? '') as string,
      filename: (row['a.filename'] ?? '') as string,
      mime: (row['a.mime'] ?? '') as string,
      size_bytes: Number(row['a.size_bytes'] ?? 0),
      created_at: (row['a.created_at'] ?? '') as string,
      updated_at: (row['a.updated_at'] ?? '') as string,
    };
  }
}
