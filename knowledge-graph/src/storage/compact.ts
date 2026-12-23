/**
 * Give back the space a kuzu database file holds but no longer uses (dogfood 10 item 56, bead knowle-fe7z0tg).
 *
 * Why: kuzu refuses SET on the vector column, so updateChunk deletes and re-creates the row (`src/storage/kuzu.ts`
 * updateChunk, about 173 KB per rewrite) and the file never shrinks. On a copy, 1,187 MB rebuilt to 24.8 MB with every row.
 * The rebuild is EXPORT DATABASE, IMPORT DATABASE into a new file, then one atomic rename. It is slow (the import alone
 * took 53 s on that copy, the daemon's start wait is 15 s), so it runs in `kg compact`, its own process, under a mark
 * file that no daemon start honours while the rebuild runs.
 *
 * This module owns the mark (`compactMarkLine`, `writeCompactMark`), the rebuild (`compactDatabase`) and the two limits
 * the doctor's Database line uses.
 */
import { existsSync, linkSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
// kuzu is a native module: loaded only by compactDatabase, so the mark helpers cost nothing in the CLI and the hooks.
import type { Connection, Database } from 'kuzu';

/**
 * The doctor warns when the file is over BOTH limits. 100 MB: below it the file is cheap whatever its content. 250 KB a chunk:
 * a healthy database holds about 20 KB a chunk (24.8 MB for 1,212 chunks on the measured copy, with sessions, attachments and
 * the vector index), and the grown one held about 1,000 KB a chunk, so 250 KB is far from both.
 */
export const COMPACT_WARN_MIN_BYTES = 100 * 1024 * 1024;
export const COMPACT_WARN_BYTES_PER_CHUNK = 250 * 1024;

const BUFFER_POOL_BYTES = 256 * 1024 * 1024;

/** Thrown by `ensureDaemon` (and the daemon's own start) while a `kg compact` rebuild holds the mark. */
export class CompactionRunningError extends Error {
  constructor(line: string) { super(line); this.name = 'CompactionRunningError'; }
}

export const compactMarkPath = (kgDir: string): string => join(kgDir, 'compact.lock');

const pidAlive = (pid: number): boolean => {
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; }
};
const clock = (iso: string): string => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? iso : d.toTimeString().slice(0, 8); };

/**
 * The line to show when a compaction is running, else null. A mark whose pid is gone (the rebuild was killed) is removed here.
 * A mark that cannot be parsed counts as live: the next write of a person's own mistake is not ours to guess.
 */
export function compactMarkLine(kgDir: string): string | null {
  const path = compactMarkPath(kgDir);
  let text: string;
  try { text = readFileSync(path, 'utf-8'); } catch { return null; }
  let pid = 0; let started = '';
  try { const m = JSON.parse(text); pid = Number(m.pid) || 0; started = String(m.started_at ?? ''); } catch { /* unreadable: live */ }
  if (pid > 0 && !pidAlive(pid)) { rmSync(path, { force: true }); return null; }
  return `kg compact is rebuilding the database (started ${started ? clock(started) : 'just now'}); call again when it ends`;
}

/** Writes the mark with the exclusive flag. Throws CompactionRunningError when a live mark is already there. */
export function writeCompactMark(kgDir: string): void {
  const line = compactMarkLine(kgDir);
  if (line) throw new CompactionRunningError(line);
  try { writeFileSync(compactMarkPath(kgDir), JSON.stringify({ pid: process.pid, started_at: new Date().toISOString() }), { flag: 'wx' }); }
  catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw new CompactionRunningError(compactMarkLine(kgDir) ?? 'kg compact is rebuilding the database; call again when it ends');
    throw e;
  }
}

export const removeCompactMark = (kgDir: string): void => { rmSync(compactMarkPath(kgDir), { force: true }); };

/** The doctor's `Database` check for a file of `bytes` and `chunks` chunk files; the detail text, and whether it warns. */
export function databaseCheck(bytes: number, chunks: number): { status: 'ok' | 'warn'; detail: string } {
  const fmt = (n: number): string => n.toLocaleString('en-US', { maximumFractionDigits: 1 });
  const mb = bytes / 1024 / 1024;
  if (chunks === 0) return { status: 'ok', detail: `${fmt(mb)} MB, no chunk files` };
  const kb = bytes / 1024 / chunks;
  const detail = `${fmt(mb)} MB, ${chunks.toLocaleString('en-US')} chunks (about ${Math.round(kb).toLocaleString('en-US')} KB a chunk)`;
  if (bytes > COMPACT_WARN_MIN_BYTES && bytes / chunks > COMPACT_WARN_BYTES_PER_CHUNK) return { status: 'warn', detail: `${detail}: run kg compact to give back unused space` };
  return { status: 'ok', detail };
}

type Rows = Record<string, unknown>[];
async function rows(conn: Connection, cypher: string): Promise<Rows> {
  const out = await conn.query(cypher);
  const all = Array.isArray(out) ? out : [out];
  try { return await all[all.length - 1].getAll() as Rows; } finally { for (const r of all) r.close(); }
}
async function run(conn: Connection, cypher: string): Promise<void> { await rows(conn, cypher); }

/** The row count of every table: node tables by `MATCH (n:T)`, relationship tables by `MATCH ()-[r:T]->()`. */
export async function countTableRows(conn: Connection): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const t of await rows(conn, 'CALL show_tables() RETURN *')) {
    const name = String(t.name);
    const cypher = t.type === 'REL' ? `MATCH ()-[r:${name}]->() RETURN count(*) AS n` : `MATCH (n:${name}) RETURN count(*) AS n`;
    counts[name] = Number((await rows(conn, cypher))[0]?.n ?? 0);
  }
  return counts;
}

export interface CompactDeps {
  /** The row counter; a test replaces it to make the counts differ. */
  countRows?: (conn: Connection, which: 'old' | 'new') => Promise<Record<string, number>>;
}
export type CompactResult =
  | { ok: true; oldBytes: number; newBytes: number; tables: number; backup: string }
  | { ok: false; reason: string };

async function openWithVector(path: string): Promise<{ db: Database; conn: Connection }> {
  const kuzu = await import('kuzu');
  const db = new kuzu.Database(path, BUFFER_POOL_BYTES);
  await db.init();
  const conn = new kuzu.Connection(db);
  await conn.init();
  try { await run(conn, 'INSTALL vector'); } catch { /* already installed, or offline: LOAD decides */ }
  await run(conn, 'LOAD EXTENSION vector');
  return { db, conn };
}
const closeBoth = async (h: { db: Database; conn: Connection } | null): Promise<void> => {
  if (!h) return;
  try { await h.conn.close(); } catch { /* closing a failed connection */ }
  try { await h.db.close(); } catch { /* closing a failed database */ }
};
const quote = (p: string): string => {
  if (p.includes("'")) throw new Error(`the path contains a quote: ${p}`);
  return `'${p}'`;
};

/** Deletes what an earlier run or this one leaves behind: the new file, its wal and the export folder. */
export function removeCompactLeftovers(dbPath: string): void {
  const dataDir = dirname(dbPath);
  for (const p of [`${dbPath}.compact-new`, `${dbPath}.compact-new.wal`, `${dbPath}.compact-new.shadow`, join(dataDir, 'compact-export')]) rmSync(p, { recursive: true, force: true });
}

/**
 * Rebuilds `dbPath` into a new file and swaps it in. Nothing else may have the file open (the caller stopped the daemon).
 * The old file stays in place until every table's row count matches and no `.wal` is left beside either file; any other
 * outcome deletes the new file and the export folder and returns the reason. On success the old file is kept as
 * `<db>.before-compact` (a hard link: no copy of a large file) and one rename makes the new file the database.
 */
export async function compactDatabase(dbPath: string, deps: CompactDeps = {}): Promise<CompactResult> {
  const count = deps.countRows ?? ((conn: Connection) => countTableRows(conn));
  const exportDir = join(dirname(dbPath), 'compact-export');
  const next = `${dbPath}.compact-new`;
  const fail = (reason: string): CompactResult => { removeCompactLeftovers(dbPath); return { ok: false, reason: reason.startsWith('not compacted') ? reason : `not compacted: ${reason}` }; };
  let handle: { db: Database; conn: Connection } | null = null;
  try {
    removeCompactLeftovers(dbPath);
    const oldBytes = statSync(dbPath).size;
    handle = await openWithVector(dbPath);
    await run(handle.conn, 'CHECKPOINT');
    const before = await count(handle.conn, 'old');
    await run(handle.conn, `EXPORT DATABASE ${quote(exportDir)}`);
    await closeBoth(handle); handle = null;
    if (existsSync(`${dbPath}.wal`)) return fail(`a .wal is left beside the old file after its close`);

    handle = await openWithVector(next);
    await run(handle.conn, `IMPORT DATABASE ${quote(exportDir)}`);
    const after = await count(handle.conn, 'new');
    await run(handle.conn, 'CHECKPOINT');
    await closeBoth(handle); handle = null;
    if (existsSync(`${next}.wal`)) return fail(`a .wal is left beside the new file after its close`);

    for (const table of Object.keys(before)) {
      if (!(table in after)) return fail(`${table} is missing in the new file`);
      if (before[table] !== after[table]) return fail(`${table} has ${before[table]} rows in the old file and ${after[table]} in the new file`);
    }
    const extra = Object.keys(after).filter((t) => !(t in before));
    if (extra.length > 0) return fail(`${extra[0]} exists only in the new file`);

    const backup = `${dbPath}.before-compact`;
    rmSync(backup, { force: true });
    rmSync(`${backup}.wal`, { force: true });
    linkSync(dbPath, backup);
    renameSync(next, dbPath);
    rmSync(exportDir, { recursive: true, force: true });
    return { ok: true, oldBytes, newBytes: statSync(dbPath).size, tables: Object.keys(after).length, backup };
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e));
  } finally {
    await closeBoth(handle);
  }
}
