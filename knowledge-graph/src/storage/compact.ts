/**
 * Give back the space a kuzu database file holds but no longer uses (dogfood 10 item 56, bead knowle-fe7z0tg).
 *
 * Why: an old database (one with the vector index) refuses SET on the vector column, so updateChunk deletes and re-creates the row (`src/storage/kuzu.ts`
 * updateChunk, about 173 KB per rewrite) and the file never shrinks. On a copy, 1,187 MB rebuilt to 24.8 MB with every row.
 * The rebuild is EXPORT DATABASE, IMPORT DATABASE into a new file, then a swap. It is slow (the import alone
 * took 53 s on that copy, the daemon's start wait is 15 s), so a person runs it in `kg compact`, its own process, under a
 * mark file that no daemon start honours while the rebuild runs. The store runs the same rebuild by itself after a failed
 * save (`src/storage/kuzu.ts`).
 *
 * This module owns how kg opens a kuzu database (`openDatabase`), the mark of `kg compact` (`compactMarkLine`,
 * `writeCompactMark`), the rebuild (`compactDatabase`), the swap and its mark (`finishSwap`) and the two limits the
 * doctor's Database line uses.
 */
import { spawnSync } from 'child_process';
import { closeSync, existsSync, fsyncSync, linkSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'fs';
import { createHash } from 'crypto';
import { dirname, join } from 'path';
// kuzu is a native module: loaded only by openDatabase, so the mark helpers cost nothing in the CLI and the hooks.
import type { Connection, Database, QueryResult } from 'kuzu';

/**
 * The doctor warns when the file is over BOTH limits. 100 MB: below it the file is cheap whatever its content. 250 KB a chunk:
 * a healthy database holds about 20 KB a chunk (24.8 MB for 1,212 chunks on the measured copy, with sessions, attachments and
 * the vector index of an older kg), and the grown one held about 1,000 KB a chunk, so 250 KB is far from both.
 */
export const COMPACT_WARN_MIN_BYTES = 100 * 1024 * 1024;
export const COMPACT_WARN_BYTES_PER_CHUNK = 250 * 1024;

const DEFAULT_BUFFER_POOL_MB = 1024;

/** Kuzu's default buffer pool is 80% of physical RAM, which a long-lived daemon will happily fill. */
function bufferPoolBytes(): number {
  const mb = parseInt(process.env.KG_KUZU_BUFFER_MB || '', 10);
  return (Number.isFinite(mb) && mb > 0 ? mb : DEFAULT_BUFFER_POOL_MB) * 1024 * 1024;
}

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

/**
 * One query for each pair of node tables a relationship table joins, naming both ends by their keys: it reads the links
 * whose two ends exist. Kuzu's `MATCH ()-[r:T]->() RETURN count(*)` also counts links of deleted nodes.
 */
async function linkQueries(conn: Connection, table: string, extra = ''): Promise<string[]> {
  return (await rows(conn, `CALL show_connection('${table}') RETURN *`)).map((c) =>
    `MATCH (a:${c['source table name']})-[r:${table}]->(b:${c['destination table name']}) RETURN a.${c['source table primary key']}, b.${c['destination table primary key']}${extra}`);
}

/** The row count of every table: a node table's nodes, a relationship table's links between two nodes that exist. */
export async function countTableRows(conn: Connection): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const t of await rows(conn, 'CALL show_tables() RETURN *')) {
    const name = String(t.name);
    if (t.type !== 'REL') { counts[name] = Number((await rows(conn, `MATCH (n:${name}) RETURN count(*) AS n`))[0]?.n ?? 0); continue; }
    counts[name] = 0;
    for (const q of await linkQueries(conn, name)) counts[name] += (await rows(conn, q)).length;
  }
  return counts;
}

export interface CompactDeps {
  /** The row counter; a test replaces it to make the counts differ. */
  countRows?: (conn: Connection, which: 'old' | 'new') => Promise<Record<string, number>>;
  /** Called after each step of the rebuild and of the swap; a test records them, or stops the work at one. */
  step?: (name: string, conn?: Connection) => void | Promise<void>;
}
/** What an answer says of a swap: `tables` is unknown when the mark is the one of an earlier run. */
export interface SwapFacts { oldBytes: number; tables?: number; backup: string }
export type CompactResult =
  /** `afterFailure`: a step behind the swap mark failed, and the swap was finished after it. */
  | { ok: true; oldBytes: number; newBytes: number; tables?: number; backup: string; afterFailure?: string }
  /** `pending`: the swap mark was written, so the new file takes the place as soon as the swap is finished. */
  | { ok: false; reason: string; pending?: SwapFacts };

export interface KuzuHandle { db: Database; conn: Connection }

export async function closeDatabase(h: KuzuHandle | null): Promise<void> {
  if (!h) return;
  try { await h.conn.close(); } catch { /* closing a failed connection */ }
  try { await h.db.close(); } catch { /* closing a failed database */ }
}

/** Thrown when the mark of another process's repair is there: nothing of the database may be touched. */
export class RepairRunningError extends Error {}

const repairMarkPath = (dbPath: string): string => `${dbPath}.repair`;
const temporaryMarkPath = (dbPath: string): string => `${repairMarkPath(dbPath)}.new`;   // the mark while it is written
/** The databases this process is repairing: their mark is its own and stays. */
const repairing = new Set<string>();

let stretching = true;
/** For a process that a hook starts (the commit check among them), which must not wait: no repair stretches a limit in it. */
export function keepPlainLimits(): void { stretching = false; }

/**
 * The limit of a call to the daemon or of the wait for its start, like `AbortSignal.timeout(ms)`, except that no time
 * passes while a repair mark of this database that counts is there: a repair takes as long as it takes. A mark left by a
 * dead process stretches nothing.
 */
export function repairAwareTimeout(dbPath: string, ms: number): AbortSignal {
  const limit = new AbortController();
  let left = ms;
  let last = Date.now();
  const startTimes = new Map<string, string | null>();   // `ps` is asked once for each mark, not on every look
  const repairs = (): boolean => {
    if (!stretching) return false;
    let text: string;
    try { text = readFileSync(repairMarkPath(dbPath), 'utf-8'); } catch { return false; }
    return countingMark(text, (pid) => {
      if (!startTimes.has(text)) startTimes.set(text, startTime(pid));
      return startTimes.get(text)!;
    }) !== null;
  };
  const timer = setInterval(() => {
    const now = Date.now();
    if (!repairs()) left -= now - last;
    last = now;
    if (left > 0) return;
    clearInterval(timer);
    limit.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
  }, 100);
  timer.unref();
  return limit.signal;
}

/** When the process `pid` started, as text that is the same for each caller; null when it can not be asked. */
function startTime(pid: number): string | null {
  const r = spawnSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf-8', env: { ...process.env, TZ: 'UTC', LC_ALL: 'C' } });
  return r.status === 0 && r.stdout.trim() ? r.stdout.trim() : null;
}

/**
 * The process a repair mark names, when the mark counts: another living process whose start time is the one in the mark.
 * When the start time can not be asked, a living number counts. null for any other mark.
 */
function countingMark(text: string, ask: (pid: number) => string | null = startTime): number | null {
  const [number, started] = text.split('\n');
  const pid = Number(number);
  if (!(pid > 0) || pid === process.pid || !pidAlive(pid)) return null;
  const now = ask(pid);
  return now === null || !started || now === started ? pid : null;
}

/**
 * The one question for the repair mark, asked before the database is opened, a swap finished or leftovers removed, and
 * once more after an open: the engine's lock is free while a repair has the file closed. It throws while another living
 * process repairs. A mark that does not count (its process is dead or is another one by now, or an earlier mark of this
 * process) is removed; one that is no readable file or holds no number does not count either.
 */
export function checkRepairMark(dbPath: string): void {
  const path = repairMarkPath(dbPath);
  let text: string;
  try { text = readFileSync(path, 'utf-8'); } catch { return; }
  if (Number(text.split('\n')[0]) === process.pid && repairing.has(dbPath)) return;
  const pid = countingMark(text);
  if (pid !== null) throw new RepairRunningError(`the database is being repaired by another kg process (${pid}); call again when it ends (mark: ${path})`);
  rmSync(path, { force: true });
}

/**
 * Writes the mark of a repair by this process: the file is there in full or not at all. Returns what removes it.
 * Throws when it can not be written.
 */
export function writeRepairMark(dbPath: string): () => void {
  const path = repairMarkPath(dbPath);
  const whole = temporaryMarkPath(dbPath);
  try {
    writeFileSync(whole, `${process.pid}\n${startTime(process.pid) ?? ''}\n`);
    renameSync(whole, path);
  } catch (e) {
    rmSync(whole, { force: true });
    throw e;
  }
  repairing.add(dbPath);
  return () => { repairing.delete(dbPath); rmSync(path, { force: true }); };
}

/**
 * The one way kg opens a kuzu database. Only kg's own `CHECKPOINT` statement saves: a failed one leaves the open
 * `Database` with an emptied column (kuzu 0.11.3), so the engine must not save by itself, neither inside a commit nor
 * in `close()`, or that column reaches the file.
 */
export async function openDatabase(path: string): Promise<KuzuHandle> {
  const kuzu = await import('kuzu');
  const db = new kuzu.Database(path, bufferPoolBytes());
  await db.init();
  const conn = new kuzu.Connection(db);
  const h = { db, conn };
  try {
    await conn.init();
    await run(conn, 'CALL force_checkpoint_on_close=false');
    await run(conn, 'CALL auto_checkpoint=false');
    try { await run(conn, 'INSTALL vector'); } catch { /* already installed, or offline: LOAD decides */ }
    await run(conn, 'LOAD EXTENSION vector');
    // asked again: a repair may have begun between the first question and the open, which took the file's lock
    checkRepairMark(path);
  } catch (e) {
    await closeDatabase(h);
    throw e;
  }
  return h;
}

/** One hash per table over all its rows and columns, in an order that does not depend on the file. */
async function tableContents(conn: Connection): Promise<Record<string, string>> {
  const sha = (s: string): string => createHash('sha256').update(s).digest('hex');
  const contents: Record<string, string> = {};
  for (const t of await rows(conn, 'CALL show_tables() RETURN *')) {
    const name = String(t.name);
    const queries = t.type === 'REL' ? await linkQueries(conn, name, ', r.*') : [`MATCH (n:${name}) RETURN n.*`];
    const hashes: string[] = [];
    for (const q of queries) {
      const result = await conn.query(q) as QueryResult;
      try {
        while (result.hasNext()) hashes.push(sha(JSON.stringify(await result.getNext(), (_k, v) => (typeof v === 'bigint' ? String(v) : v))));
      } finally { result.close(); }
    }
    contents[name] = sha(hashes.sort().join(''));
  }
  return contents;
}

const quote = (p: string): string => {
  if (p.includes("'")) throw new Error(`the path contains a quote: ${p}`);
  return `'${p}'`;
};

/** Flushes a file, or the names in a folder, to the disk. */
function flush(path: string): void {
  const fd = openSync(path, 'r');
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

const newPath = (dbPath: string): string => `${dbPath}.compact-new`;
const swapMarkPath = (dbPath: string): string => `${dbPath}.swap`;
const backupPath = (dbPath: string): string => `${dbPath}.before-compact`;
const attemptPaths = (dbPath: string): string[] => {
  const next = newPath(dbPath);
  return [next, `${next}.wal`, `${next}.shadow`, join(dirname(dbPath), 'compact-export'), temporaryMarkPath(dbPath)];
};

/** What `kg reset-db` removes beside the database and its log, so nothing of it comes back into the new one. */
export const rebuildPaths = (dbPath: string): string[] =>
  [repairMarkPath(dbPath), swapMarkPath(dbPath), ...attemptPaths(dbPath), backupPath(dbPath), `${backupPath(dbPath)}.wal`, `${dbPath}.shadow`];

/**
 * Deletes what an earlier run or this one leaves behind: the new file, its wal and the export folder. Not while the swap
 * mark is there: the new file is then the database.
 */
export function removeCompactLeftovers(dbPath: string): void {
  checkRepairMark(dbPath);
  if (existsSync(swapMarkPath(dbPath))) return;
  for (const p of attemptPaths(dbPath)) rmSync(p, { recursive: true, force: true });
}

/**
 * Finishes a swap that has its mark, with all its steps each time; without the mark it does nothing. Every open of the
 * database calls it first. It throws when a step fails, and the mark stays, so nothing is opened on a half-done swap.
 */
export async function finishSwap(dbPath: string, step: CompactDeps['step'] = () => {}): Promise<void> {
  checkRepairMark(dbPath);
  const mark = swapMarkPath(dbPath);
  if (!existsSync(mark)) return;
  const dir = dirname(dbPath);
  // the old log belongs to the old file: it must be gone, on the disk too, before the new file takes the name
  rmSync(`${dbPath}.wal`, { force: true });
  rmSync(`${dbPath}.shadow`, { force: true });
  await step('removed-log');
  flush(dir);
  await step('flushed-removed-log');
  if (existsSync(newPath(dbPath))) renameSync(newPath(dbPath), dbPath);
  await step('renamed');
  flush(dir);
  await step('flushed-rename');
  rmSync(mark);
  try {
    await step('removed-mark');
    flush(dir);
  } catch (e) {
    writeFileSync(mark, ''); // a mark that may come back after a power cut would delete the log of a later open
    throw e;
  }
  await step('flushed-removed-mark');
  // the swap is done: an export folder that can not be removed now goes with the next rebuild
  try { rmSync(join(dir, 'compact-export'), { recursive: true, force: true }); } catch { /* left behind */ }
}

/**
 * For `kg compact`, after which no open follows: a rebuild that failed behind its swap mark gets its swap finished here,
 * and the answer says so. When that fails too, the answer says that the next open finishes it.
 */
export async function finishPending(result: CompactResult, dbPath: string, step?: CompactDeps['step']): Promise<CompactResult> {
  if (result.ok || !result.pending) return result;
  const first = result.reason.replace(/^not compacted: /, '');
  try { await finishSwap(dbPath, step); }
  catch (e) { return { ok: false, reason: `not compacted yet: the new file is complete and the next open finishes it (${e instanceof Error ? e.message : String(e)})`, pending: result.pending }; }
  return { ok: true, ...result.pending, newBytes: statSync(dbPath).size, afterFailure: first };
}

/**
 * Rebuilds `dbPath` into a new file and swaps it in. Nothing else may have the file open (the caller stopped the daemon,
 * or is the store itself with its connection closed). The old file is only read, with its log. The new file takes its place
 * when every table has the same rows with the same content; any other outcome before the swap mark deletes the attempt
 * and returns the reason. On success the old file and its log are kept as `<db>.before-compact` (hard links: no copy of a
 * large file).
 */
export async function compactDatabase(dbPath: string, deps: CompactDeps = {}): Promise<CompactResult> {
  const count = deps.countRows ?? ((conn: Connection) => countTableRows(conn));
  const step = deps.step ?? (() => {});
  const dir = dirname(dbPath);
  const exportDir = join(dir, 'compact-export');
  const next = newPath(dbPath);
  const backup = backupPath(dbPath);
  let linked = false;
  let marked = false;   // the swap mark was written: from then on the new file counts
  const facts: SwapFacts = { oldBytes: existsSync(dbPath) ? statSync(dbPath).size : 0, backup };
  const fail = (reason: string): CompactResult => {
    // one question: was the mark written, or is one there. Then nothing of the swap is taken away
    const swapping = marked || existsSync(swapMarkPath(dbPath));
    if (!swapping) {
      try {
        removeCompactLeftovers(dbPath);
        if (linked) for (const p of [backup, `${backup}.wal`]) rmSync(p, { force: true });
      } catch (e) {
        // the reason of the refusal is what the person has to know; what is left goes with the next rebuild
        reason = `${reason}; its clean-up failed: ${e instanceof Error ? e.message : String(e)}`;
      }
    }
    return { ok: false, reason: reason.startsWith('not compacted') ? reason : `not compacted: ${reason}`, ...(swapping ? { pending: facts } : {}) };
  };
  checkRepairMark(dbPath);   // outside the try: the clean-up of a refusal removes files
  let handle: KuzuHandle | null = null;
  try {
    marked = existsSync(swapMarkPath(dbPath));   // the mark of an earlier run counts as well, also once its swap removed it
    await finishSwap(dbPath, step);
    marked = false;
    removeCompactLeftovers(dbPath);
    const oldBytes = statSync(dbPath).size;
    handle = await openDatabase(dbPath);
    const before = await count(handle.conn, 'old');
    const contents = await tableContents(handle.conn);
    await run(handle.conn, `EXPORT DATABASE ${quote(exportDir)}`);
    await step('exported', handle.conn);
    await closeDatabase(handle); handle = null;

    handle = await openDatabase(next);
    // each thread of an import holds buffers of its own: with one for each CPU the pool is full whatever the data is
    await run(handle.conn, 'CALL threads=1');
    await run(handle.conn, `IMPORT DATABASE ${quote(exportDir)}`);
    await step('imported', handle.conn);
    await run(handle.conn, 'CHECKPOINT');
    await step('saved', handle.conn);
    // compared after the save: what the save wrote is what takes the old file's place
    const after = await count(handle.conn, 'new');
    const newContents = await tableContents(handle.conn);
    await closeDatabase(handle); handle = null;

    for (const table of Object.keys(before)) {
      if (!(table in after)) return fail(`${table} is missing in the new file`);
      if (before[table] !== after[table]) return fail(`${table} has ${before[table]} rows in the old file and ${after[table]} in the new file`);
      if (contents[table] !== newContents[table]) return fail(`${table} holds other values in the new file than in the old file`);
    }
    const extra = Object.keys(after).filter((t) => !(t in before));
    if (extra.length > 0) return fail(`${extra[0]} exists only in the new file`);
    if (existsSync(`${next}.wal`)) return fail(`a .wal is left beside the new file after its close`);

    await step('closed-new');
    flush(next);
    await step('flushed-new');
    rmSync(backup, { force: true });
    rmSync(`${backup}.wal`, { force: true });
    linked = true;
    linkSync(dbPath, backup);
    if (existsSync(`${dbPath}.wal`)) linkSync(`${dbPath}.wal`, `${backup}.wal`);
    await step('linked-backup');
    flush(dir);
    await step('flushed-backup');
    // from the mark on the new file counts
    facts.oldBytes = oldBytes;
    facts.tables = Object.keys(after).length;
    writeFileSync(swapMarkPath(dbPath), '');
    marked = true;
    await step('wrote-mark');
    flush(swapMarkPath(dbPath));
    flush(dir);
    await step('flushed-mark');
    await finishSwap(dbPath, step);
    return { ok: true, oldBytes, newBytes: statSync(dbPath).size, tables: Object.keys(after).length, backup };
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e));
  } finally {
    await closeDatabase(handle);
  }
}
