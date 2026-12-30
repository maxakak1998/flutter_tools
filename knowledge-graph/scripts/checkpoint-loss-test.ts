#!/usr/bin/env npx tsx
/**
 * A failed save of the Kuzu database loses no text and kg repairs the database by itself (bead knowle-t4zyibo). Real kuzu, temp
 * folders; a save is made to fail with a small memory pool (KG_KUZU_BUFFER_MB) and real data. Part C's daemon needs `npm run build`.
 *   A  the lost texts and the repair          R-1, R-4, E-1
 *   B  the engine settings and the close      R-2, E-2, E-11
 *   C  waiting statements                     R-3, R-11, E-3, E-4, E-5, E-12, E-13, E-15
 *   D  a differing or failing rebuild         R-5, E-6, E-21, E-23
 *   E  killed at each step                    R-6, E-7, E-22, E-24
 *   F  kg compact and kg reset-db             R-7, E-8, E-9, E-14
 *   G  the shared file                        R-8, E-10
 *   H  the open that fails                    R-9
 *   I  the docs                               R-10
 *   J  one process at a time                  R-12, E-16, E-17, E-18, E-19, E-20
 *   K  a command during a repair              R-3, E-27, E-31
 *   L  a command that starts the daemon       R-3, E-28, E-31
 *   M  prime and the hooks during a repair    R-3, E-30
 *   N  links, the bead and the commit check   R-3, E-32
 * Run: npx tsx scripts/checkpoint-loss-test.ts            (every part, 3 at a time)
 *      npx tsx scripts/checkpoint-loss-test.ts A C        (these parts)
 */
import { spawn, spawnSync } from 'child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { tmpdir } from 'os';
import { fileURLToPath } from 'url';
import { endInput } from './fixtures/child-input.js';
import { KuzuStorage } from '../src/storage/kuzu.js';
import { EMBEDDING_DIMENSIONS } from '../src/types.js';

const SELF = fileURLToPath(import.meta.url);
const REPO = join(dirname(SELF), '..');
const PARTS = ['K', 'L', 'M', 'N', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'];
const POOL_MB = 64;
const NOTES = 200;
const TEXT = 10_000;

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  process.stderr.write(condition ? `  ✅ ${name}\n` : `  ❌ ${name}${detail ? ` — ${detail.slice(0, 500)}` : ''}\n`);
  if (condition) passed++; else failed++;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

// The store's log lines (log() writes them to console.error).
const logs: string[] = [];
console.error = (...a: unknown[]) => { logs.push(a.map(String).join(' ')); };
const logged = (text: string, from = 0): boolean => logs.slice(from).some((l) => l.includes(text));
const FAILED = 'KuzuStorage: checkpoint failed:';
const REBUILT = 'KuzuStorage: database rebuilt after a failed checkpoint:';
const REFUSED = 'KuzuStorage: database not rebuilt:';

// New in this change, so loaded at run time: on the old code a part ends with failed lines, not a crash.
const compactMod = (): Promise<any> => import('../src/storage/compact.js');
type Step = (name: string, conn?: any) => void | Promise<void>;
const Store = KuzuStorage as unknown as new (p: string, opts?: { drainTimeoutMs?: number; deps?: { step?: Step } }) => any;

// a child that is killed on purpose works on the database it is given: a folder of its own would stay behind
const root = /^(killed-|second$)/.test(process.argv[2] ?? '') ? '' : realpathSync(mkdtempSync(join(tmpdir(), 'kg-ckpt-')));
let folders = 0;
const dbIn = (name = 'db'): string => { const d = join(root, `${name}-${folders++}`, 'data'); mkdirSync(d, { recursive: true }); return join(d, 'knowledge'); };
const size = (p: string): number => (existsSync(p) ? statSync(p).size : -1);
const SIDE = ['', '.wal'];
/** The database file and its log as they are on the disk now, in a folder of their own (what a killed process leaves). */
function copyDb(from: string, to = dbIn('copy')): string {
  for (const s of SIDE) if (existsSync(from + s)) copyFileSync(from + s, to + s);
  return to;
}

/** Waits until no statement and no save of this store runs: a save cuts the log short, and a copy of a shrinking file never ends on macOS. */
async function idle(s: any): Promise<void> { while (s.inflight > 0 || s.gate || s.checkpointing) await sleep(20); }
const vec = (i: number): number[] => Array.from({ length: EMBEDDING_DIMENSIONS }, (_, k) => Math.sin(i * 31 + k) + 0.01);
const text = (i: number, v: number, len = TEXT): string => `${i}:${v} ` + String.fromCharCode(97 + (i % 26)).repeat(len);
const note = (id: string, content: string, i: number): any => ({
  id, sync_id: `s-${id}`, content, summary: `summary ${id}`, embedding: vec(i), source: '', category: 'fact', domain: 'd', importance: 'medium',
  layer: 'core-knowledge', keywords: [], entities: [], tags: [], version: 1, confidence: 0.5, validation_count: 0, refutation_count: 0,
  last_validated_at: '', lifecycle: 'active', access_count: 0,
});

async function seed(s: any, want: Map<string, string>, n = NOTES, len = TEXT): Promise<void> {
  for (let i = 0; i < n; i++) { await s.createChunk(note(`c${i}`, text(i, 0, len), i)); want.set(`c${i}`, text(i, 0, len)); }
}
/** The texts that differ from `want`; '' when each of them is there. */
async function wrong(s: any, want: Map<string, string>): Promise<string> {
  const got = new Map<string, string>((await s.listChunks({}, 100_000)).map((c: any) => [c.id, c.content]));
  let empty = 0, other = 0;
  for (const [id, t] of want) if (got.get(id) !== t) { if (got.get(id) === '') empty++; else other++; }
  return empty + other + Math.max(0, got.size - want.size) === 0 ? '' : `emptied ${empty}, other ${other}, notes ${got.size} of ${want.size}`;
}
/** One text changed again and again until a save fails. Returns false when none failed. */
async function failASave(s: any, want: Map<string, string>, max = 3000): Promise<boolean> {
  const from = logs.length;
  for (let w = 1; w <= max; w++) {
    const t = text(0, w);
    await s.updateChunk('c0', { content: t });
    want.set('c0', t);
    await idle(s);   // a save, and the repair after a failed one, ends before the next change
    if (logged(FAILED, from)) return true;
  }
  return false;
}
async function changes(s: any, want: Map<string, string>, n: number, v: number): Promise<void> {
  for (let i = 0; i < n; i++) { const t = text(1, v + i); await s.updateChunk('c1', { content: t }); want.set('c1', t); }
}
const setting = async (conn: any, name: string): Promise<string> => {
  const r = await conn.query(`CALL current_setting('${name}') RETURN *`);
  try { return String(Object.values((await r.getAll())[0])[0]); } finally { r.close(); }
};
const settingsOff = async (conn: any): Promise<string> => `${await setting(conn, 'force_checkpoint_on_close')}/${await setting(conn, 'auto_checkpoint')}`;
const run = async (conn: any, q: string): Promise<void> => { const r = await conn.query(q); for (const x of Array.isArray(r) ? r : [r]) x.close(); };

/** A database grown until a save fails, its file and log as they are then; the rebuild is refused so the file stays grown. */
async function grownDatabase(): Promise<{ db: string; want: Map<string, string>; failed: boolean }> {
  process.env.KG_KUZU_BUFFER_MB = String(POOL_MB);
  const s = new Store(dbIn('grown'), { deps: { step: (n: string) => { if (n === 'exported') throw new Error('keep the grown file'); } } });
  await s.initialize();
  const want = new Map<string, string>();
  await seed(s, want);
  const failed = await failASave(s, want);
  const db = copyDb(s.dbPath);
  s.writesSinceCheckpoint = -1e9;
  await s.close();
  return { db, want, failed };
}

async function storedVector(s: any, id: string, v: number): Promise<boolean> {
  const c = await s.getChunk(id);
  const want = vec(v);
  return c?.embedding.length === want.length && c.embedding.every((x: number, i: number) => Math.abs(x - want[i]) < 1e-9);
}

// ------------------------------------------------------------------ A
async function partA(): Promise<void> {
  process.env.KG_KUZU_BUFFER_MB = String(POOL_MB);
  const db = dbIn('a');
  let grown = 0;
  let before: string[] = [];
  let unsaved = false;
  const want = new Map<string, string>();
  const s = new Store(db, { deps: { step: (name: string) => { if (name === 'exported') grown = size(db); } } });
  await s.initialize();
  await seed(s, want);
  const first10 = async (): Promise<string[]> => (await s.vectorSearchUnfiltered(vec(7), 10)).map((r: any) => r.chunk.id);
  before = await first10();
  // E-1: notes and a link that no save has moved into the file yet, made just before the failing save
  s.writesSinceCheckpoint = 0;
  await s.createChunk(note('late1', 'a late note', 901)); want.set('late1', 'a late note');
  await s.createChunk(note('late2', 'another late note', 902)); want.set('late2', 'another late note');
  await s.createRelation('late1', 'late2', 'DEPENDS_ON');
  unsaved = size(`${db}.wal`) > 0;
  const from = logs.length;
  assert(await failASave(s, want), 'R-1: a save fails with a pool of 64 MB');
  let w = await wrong(s, want);
  assert(!w, 'R-1: every text is right just after the failed save', w);
  const edges = await s.getAllEdges();
  assert(logged(REBUILT, from) && unsaved && edges.some((e: any) => e.from === 'late1' && e.to === 'late2') && !w, 'E-1: the notes and the link that no save had moved are there after the repair', JSON.stringify(edges));
  assert(logged(REBUILT, from), 'R-4: the log line of the rebuild is there', logs.slice(-3).join(' | '));
  assert(grown > 0 && size(db) < grown, 'R-4: the file is rebuilt with no command given and is smaller than before', `${grown} -> ${size(db)}`);
  const after = await first10();
  assert(logged(REBUILT, from) && JSON.stringify(after) === JSON.stringify(before), 'R-4: the vector search gives the same first ten notes', `${before} | ${after}`);
  const backup = `${db}.before-compact`;
  let opened = 'no backup';
  if (existsSync(backup) && existsSync(`${backup}.wal`)) {
    const b = new Store(copyDb(backup));
    try { await b.initialize(); opened = await wrong(b, want); await b.close(); } catch (e) { opened = msg(e); }
  }
  assert(opened === '', 'R-4: the backup and its log open as a complete database', opened);
  const mark = logs.length;
  s.writesSinceCheckpoint = 99;
  await changes(s, want, 1, 1);
  await s.getChunk('c1');
  assert(logged(REBUILT, from) && !logged(FAILED, mark) && s.writesSinceCheckpoint === 0, 'R-4: the next save works', logs.slice(mark).join(' | '));
  await changes(s, want, 200, 10);
  w = await wrong(s, want);
  assert(!w, 'R-1: every text is right after 200 more changes', w);
  await s.close();
  const again = new Store(db);
  await again.initialize();
  w = await wrong(again, want);
  assert(!w, 'R-1: every text is right after close() and a new open', w);
  await again.close();
}

// ------------------------------------------------------------------ B
async function partB(): Promise<void> {
  // E-11: a brand new database
  const fresh = dbIn('b-new');
  const n = new Store(fresh);
  await n.initialize();
  assert((await settingsOff(n.conn)) === 'False/False', 'R-2: both engine settings are off in a database the store opens', await settingsOff(n.conn));
  n.writesSinceCheckpoint = 99;
  await n.createChunk(note('c0', 'first', 0));
  await n.getChunk('c0');
  assert(!logged(FAILED) && size(`${fresh}.wal`) <= 0 && (await n.vectorSearchUnfiltered(vec(0), 1)).length === 1, 'E-11: a new database gets its tables, and the first save works', `wal ${size(`${fresh}.wal`)}`);
  await n.close();

  // E-2: a log over the engine's own limit of 16 MB
  const big = dbIn('b-big');
  const s = new Store(big);
  await s.initialize();
  const want = new Map<string, string>();
  await seed(s, want, 20);
  s.writesSinceCheckpoint = -1e9;   // no save of kg in this part
  for (let i = 0; i < 1900; i++) { const t = text(0, i); await s.updateChunk('c0', { content: t }); want.set('c0', t); }
  await idle(s);
  const copy = copyDb(big);
  const sizes = () => `${size(copy)}/${size(`${copy}.wal`)}`;
  const atStart = sizes();
  const o = new Store(copy);
  await o.initialize();
  const w = await wrong(o, want);
  // no save of the engine: the file and the log are as they were, apart from the statements of the open itself
  assert(size(`${copy}.wal`) >= 16 * 1024 * 1024 && size(copy) === Number(atStart.split('/')[0]) && !w, 'E-2: a log over 16 MB is opened with no save of the engine and every change is there', `${atStart} -> ${sizes()} ${w}`);
  o.writesSinceCheckpoint = -1e9;
  await o.close();
  await s.close();

  // R-2: the save in close() fails
  process.env.KG_KUZU_BUFFER_MB = String(POOL_MB);
  const db = dbIn('b-close');
  const f = new Store(db);
  await f.initialize();
  const texts = new Map<string, string>();
  await seed(f, texts);
  await idle(f);
  f.writesSinceCheckpoint = 0;
  // grow the file with saves that work, then stop before the save that would fail: the rebuild is refused, so the file stays grown
  const g = new Store(copyDb(db, dbIn('b-probe')));
  await g.initialize();
  g.writesSinceCheckpoint = 0;   // the copy has a log, so it would save at its first change; f does not
  const probe = new Map(texts);
  await failASave(g, probe);
  await g.close();
  let failAt = 0;
  for (const [, t] of probe) if (t.startsWith('0:')) failAt = Number(t.slice(2, t.indexOf(' ')));
  for (let i = 1; i <= failAt - 100; i++) { const t = text(0, i); await f.updateChunk('c0', { content: t }); texts.set('c0', t); }
  await f.getChunk('c1');
  f.writesSinceCheckpoint = -1e9;
  for (let i = failAt - 99; i <= failAt; i++) { const t = text(0, i); await f.updateChunk('c0', { content: t }); texts.set('c0', t); }
  const from = logs.length;
  await f.close();
  assert(logged(FAILED, from), 'R-2: the save in close() fails and is logged', logs.slice(from).join(' | '));
  const h = new Store(db);
  await h.initialize();
  const lost = await wrong(h, texts);
  assert(logged(FAILED, from) && !lost, 'R-2: after a failed save in close() the next open shows every change', lost);
  h.writesSinceCheckpoint = -1e9;
  await h.close();
  await firstChangeSaves(db, texts);

  // R-2: the database opened after a failed save has the settings too
  let rebuilt = 'no rebuild';
  const k = new Store(db, { deps: { step: async (name: string, conn?: any) => { if (name === 'imported') rebuilt = await settingsOff(conn); } } });
  await k.initialize();
  k.writesSinceCheckpoint = 99;
  await changes(k, texts, 1, 1);
  await k.getChunk('c1');   // waits for the save and the repair: the connection is read directly below
  const after = await settingsOff(k.conn);
  assert(rebuilt === 'False/False', 'R-2: both settings are off in a database the rebuild opens', rebuilt);
  assert(logged(REBUILT, from) && after === 'False/False', 'R-2: both settings are off in the database opened after a failed save', after);
  await k.close();
}

/** R-2, E-25, E-26: a log that is there at the start makes the first change start a save. `db` fails its save and has a log. */
async function firstChangeSaves(db: string, texts: Map<string, string>): Promise<void> {
  const next = new Store(copyDb(db));
  const want = new Map(texts);
  let from = logs.length;
  await next.initialize();
  await changes(next, want, 1, 5000);
  await next.getChunk('c1');
  let w = await wrong(next, want);
  assert(logged(FAILED, from) && logged(REBUILT, from) && !w, 'R-2: after a failed save in close() the first change of the next start saves, the database is rebuilt and every note and the change are there', `${w} ${logs.slice(from).join(' | ')}`);
  from = logs.length;
  next.writesSinceCheckpoint = 99;
  await changes(next, want, 1, 5001);
  await next.getChunk('c1');
  assert(!logged(FAILED, from) && size(`${next.dbPath}.wal`) <= 0, 'R-2: the next save after that rebuild works', `${size(`${next.dbPath}.wal`)} ${logs.slice(from).join(' | ')}`);
  await next.close();

  // E-26: the rebuild after that first change is refused
  const refused = new Store(copyDb(db), { deps: { step: (n: string) => { if (n === 'exported') throw new Error('refused here'); } } });
  const kept = new Map(texts);
  from = logs.length;
  await refused.initialize();
  await changes(refused, kept, 1, 6000);
  await refused.getChunk('c1');
  w = await wrong(refused, kept);
  const first = logged(FAILED, from) && logged(REFUSED, from);
  assert(first && !w && size(`${refused.dbPath}.wal`) > 0, 'E-26: a refused rebuild after the first change: the old file and its log are in use and every note is there', `${w} ${logs.slice(from).join(' | ')}`);
  const mark = logs.length;
  await changes(refused, kept, 98, 6100);
  await refused.getChunk('c1');
  assert(first && !logged(FAILED, mark) && !logged(REFUSED, mark), 'E-26: no save is tried in this run before 100 more changes', logs.slice(mark).join(' | '));
  refused.writesSinceCheckpoint = -1e9;
  await refused.close();

  // E-25: the log of a killed process, on a file that a save does fit
  const small = await withLog();
  const bytes = (p: string): string => `${size(p)}/${size(`${p}.wal`)}`;
  // no save: the file is as long as it was and the log is still there (an open adds a few bytes to it)
  const a = new Store(copyDb(small.db));
  const main = size(a.dbPath), log0 = size(`${a.dbPath}.wal`);
  from = logs.length;
  await a.initialize();
  await a.getChunk('c1');
  const unchanged = log0 > 0 && size(a.dbPath) === main && size(`${a.dbPath}.wal`) >= log0;
  await a.updateChunk('c1', { summary: 'the first change' });
  await a.getChunk('c1');
  assert(unchanged && size(`${a.dbPath}.wal`) <= 0 && !logged(FAILED, from), 'E-25: the log of a killed process: the open changes nothing, the first change starts a save that works and empties the log', `open ${unchanged}, after ${bytes(a.dbPath)}`);
  await a.close();
  const b = new Store(copyDb(small.db));
  const before = bytes(b.dbPath);
  const mainB = size(b.dbPath), logB = size(`${b.dbPath}.wal`);
  await b.initialize();
  await b.getChunk('c1');
  await b.listChunks({}, 100);
  assert(logB > 0 && size(b.dbPath) === mainB && size(`${b.dbPath}.wal`) >= logB, 'E-25: a start with a log and no change: no save before close()', `${before} -> ${bytes(b.dbPath)}`);
  await b.close();
  const c = new Store(b.dbPath);
  const logless = size(`${b.dbPath}.wal`) <= 0;
  await c.initialize();
  for (let i = 0; i < 5; i++) await c.updateChunk('c1', { summary: `change ${i}` });
  await idle(c);
  assert(logless && size(`${c.dbPath}.wal`) > 0, 'E-25: a start without a log: no save before 100 changes', `logless ${logless}, ${bytes(c.dbPath)}`);
  await c.close();
}

// ------------------------------------------------------------------ C
/** 200 notes on a store whose next save is made to run by `save()`, with `during` called inside the rebuild of a failed one. */
async function partC(): Promise<void> {
  process.env.KG_KUZU_BUFFER_MB = String(POOL_MB);
  const db = dbIn('c');
  let during: () => Promise<void> = async () => {};
  const s = new Store(db, { deps: { step: async (name: string) => { if (name === 'exported') await during(); } } });
  await s.initialize();
  const want = new Map<string, string>();
  await seed(s, want);
  await s.createRelation('c0', 'c3', 'DEPENDS_ON');

  // R-3: 20 calls that arrive while the repair runs
  let calls: Promise<string>[] = [];
  let answeredInside = -1;
  during = async () => {
    let answered = 0;
    calls = Array.from({ length: 20 }, (_, i) => (async () => {
      if (i % 2 === 0) { const c = await s.getChunk(`c${i + 2}`); answered++; return c.content === text(i + 2, 0) ? '' : `read ${i} wrong`; }
      await s.updateChunk(`c${i + 2}`, { summary: `during ${i}` }); answered++; return '';
    })().catch((e) => msg(e)));
    await sleep(300);
    answeredInside = answered;
    during = async () => {};
  };
  await failASave(s, want);
  const answers = await Promise.all(calls);
  const written = await Promise.all(Array.from({ length: 10 }, (_, k) => s.getChunk(`c${2 * k + 3}`)));
  assert(answeredInside === 0 && answers.length === 20 && answers.every((a) => a === '') && written.every((c: any, k: number) => c.summary === `during ${2 * k + 1}`),
    'R-3: 20 reads and writes that arrive during the repair wait and give the right answer', `inside ${answeredInside}, ${answers.filter(Boolean).join(';')}`);

  // R-3: outside a save, statements run as today (side by side)
  let most = 0;
  const reads = Array.from({ length: 5 }, () => s.getChunk('c5'));
  most = s.inflight;
  await Promise.all(reads);
  assert(most === 5, 'R-3: outside a save, statements run as today', String(most));

  // E-5: a statement that throws for its own reason
  const from = logs.length;
  let thrown = '';
  try { await s.createChunk(note('c5', 'twice', 5)); } catch (e) { thrown = msg(e); }
  assert(!!thrown && !logged(FAILED, from) && !logged(REBUILT, from), 'E-5: a statement that throws reaches its caller and starts no repair', thrown);

  // E-4: a save between two statements of an updateChunk with a new vector
  s.writesSinceCheckpoint = 99;
  const t = text(0, 7777);
  await s.updateChunk('c0', { content: t, embedding: vec(1234) });
  want.set('c0', t);
  const c0 = await s.getChunk('c0');
  const linked = (await s.getAllEdges()).some((e: any) => e.from === 'c0' && e.to === 'c3');
  assert(s.writesSinceCheckpoint === 0 && c0?.content === t && (await storedVector(s, 'c0', 1234)) && linked, 'E-4: a save due inside an updateChunk starts after it; the note, its links and its text are complete', `${s.writesSinceCheckpoint} ${c0?.content.slice(0, 12)} linked ${linked}`);

  // E-3: close() while a repair runs
  let closing: Promise<void> | null = null;
  let late: Promise<string> | null = null;
  let closedInside = false;
  let rebuilding = false;
  during = async () => {
    during = async () => {};
    rebuilding = true;
    late = s.getChunk('c3').then(() => 'answered', (e: unknown) => msg(e));
    closing = s.close();
    void closing!.then(() => { closedInside = rebuilding; });
    await sleep(300);
    rebuilding = false;
  };
  const before = logs.length;
  try { await failASave(s, want); } catch { /* the loop's next statement meets the closing store */ }
  await closing;
  assert(!!closing && !closedInside && logged(REBUILT, before), 'E-3: close() waits for the end of the repair', `closing ${!!closing}, inside ${closedInside}`);
  assert(late !== null && (await late) === 'Storage is closing', 'E-3: a statement that still waits then gets Storage is closing', String(late && await late));

  // E-12: a statement longer than the wait
  delete process.env.KG_KUZU_BUFFER_MB;
  await savedWhileCalled();
  const slow = new Store(dbIn('c-slow'), { drainTimeoutMs: 100 });
  await slow.initialize();
  await seed(slow, new Map(), 5, 20);
  slow.writesSinceCheckpoint = 99;
  let release!: () => void;
  const held = new Promise<void>((r) => { release = r; });
  const long = slow.guarded(async (conn: any) => { await held; await run(conn, 'MATCH (c:Chunk) RETURN c.id'); return 'ended right'; });
  const wal = () => size(`${slow.dbPath}.wal`);
  await slow.updateChunk('c0', { summary: 'the hundredth change' });
  const t0 = Date.now();
  let waited = '';
  try { await slow.getChunk('c1'); } catch (e) { waited = msg(e); }
  const ms = Date.now() - t0;
  const unsaved = wal() > 0;
  release();
  const ended = await long;
  assert(!waited && ms >= 80 && ms < 5000 && unsaved && ended === 'ended right', 'E-12: no save starts, the waiting statements go on without an error, the long one ends right', `${waited} ${ms} ms, wal ${wal()}, ${ended}`);
  slow.writesSinceCheckpoint = 99;
  await slow.updateChunk('c0', { summary: 'another hundred' });
  await slow.getChunk('c1');
  assert(unsaved && wal() <= 0, 'E-12: the save after 100 more changes works', `wal ${wal()}`);
  // E-15: an updateChunk with a new vector while a statement runs longer than the wait of a save
  let free!: () => void;
  const busy = new Promise<void>((r) => { free = r; });
  let ran = false;
  const longer = slow.guarded(async (conn: any) => { await busy; await run(conn, 'MATCH (c:Chunk) RETURN c.id'); ran = true; });
  let failure = '';
  let updated = false;
  const update = slow.updateChunk('c1', { content: 'after the long one', embedding: vec(55) }).then(() => { updated = true; }, (e: unknown) => { failure = msg(e); });
  await sleep(500);   // five waits of this store
  const early = updated;
  free();
  await Promise.all([longer, update]);
  const c1 = await slow.getChunk('c1');
  assert(!early && ran && !failure && c1?.content === 'after the long one' && (await storedVector(slow, 'c1', 55)), 'E-15: the update waits for the end of the long statement and then works, the note complete', `early ${early} ${failure} ${c1?.content}`);
  await slow.close();

  await e13();
  await r11();
}

/** R-11: an updateChunk with a new vector is all or nothing, and nobody sees its middle. */
async function r11(): Promise<void> {
  delete process.env.KG_KUZU_BUFFER_MB;
  const db = dbIn('c-r11');
  let s = new Store(db);
  await s.initialize();
  await seed(s, new Map(), 60, 20);   // far more notes than are ever replaced
  await s.createRelation('c1', 'c2', 'DEPENDS_ON');
  const state = async (st: any, content: string, v: number): Promise<string> => {
    const c = await st.getChunk('c1');
    const linked = (await st.getAllEdges()).some((e: any) => e.from === 'c1' && e.to === 'c2');
    const found = (await st.vectorSearchUnfiltered(vec(v), 1))[0]?.chunk.id;
    return c?.content === content && linked && found === 'c1' ? '' : `content ${c?.content?.slice(0, 8)}, linked ${linked}, search ${found}`;
  };
  const old = text(1, 0, 20);
  // After an update that worked, the STORED vector is read, not a search result.
  const stored = (id: string, v: number): Promise<boolean> => storedVector(s, id, v);
  // the note is out for 300 ms; other statements arrive in that time
  const during = async (update: Record<string, unknown>): Promise<{ thrown: string; seen: any; other: string }> => {
    const create = s.createChunk.bind(s);
    s.createChunk = async (c: any) => { s.createChunk = create; await sleep(300); return create(c); };
    let thrown = '';
    const done = s.updateChunk('c1', update).catch((e: unknown) => { thrown = msg(e); });
    await sleep(100);
    const read = s.getChunk('c1');
    const write = s.updateChunk('c3', { summary: 'meanwhile' }).then(() => '', (e: unknown) => msg(e));
    await done;
    s.createChunk = create;
    return { thrown, seen: await read, other: await write };
  };

  // the second half throws: the engine refuses a vector of the wrong length when the note is stored again
  const bad = await during({ content: 'never stored', embedding: [1, 2, 3] });
  let now = await state(s, old, 1);
  assert(!!bad.thrown && !now, 'R-11: when the second half throws, the note has its old text, vector and links', `${bad.thrown.slice(0, 80)} ${now}`);
  assert(!!bad.thrown && (await stored('c1', 1)), 'R-11: after the rollback the stored vector is the old one');
  assert(!!bad.thrown && bad.seen?.content === old && bad.other === '' && (await s.getChunk('c3')).summary === 'meanwhile', 'R-11: statements that arrive meanwhile wait and give the right answer', `${bad.seen?.content?.slice(0, 8)} ${bad.other}`);
  await s.close();
  s = new Store(db);
  await s.initialize();
  now = await state(s, old, 1);
  assert(!!bad.thrown && !now, 'R-11: and also after a new open', now);

  await s.close();
  const child = spawnSync(process.execPath, ['--import', import.meta.resolve('tsx'), SELF, 'killed-update', db], { encoding: 'utf-8', timeout: 120_000 });
  s = new Store(db);
  await s.initialize();
  now = await state(s, old, 1);
  assert(child.signal === 'SIGKILL' && !now, 'R-11: a process killed in the middle leaves the note with its old text, vector and links', `${child.signal ?? child.status} ${now}`);
  assert(child.signal === 'SIGKILL' && (await stored('c1', 1)), 'R-11: after the kill the stored vector is the old one');

  const good = await during({ content: 'the new text', embedding: vec(77) });
  const whole = (await s.getChunk('c1'))?.content === 'the new text' && (await stored('c1', 77)) && (await s.getAllEdges()).some((e: any) => e.from === 'c1' && e.to === 'c2');
  assert(!good.thrown && whole && good.seen?.content === 'the new text', 'R-11: an update that works is seen whole by a statement that waited for it', `${good.thrown} ${whole} ${good.seen?.content?.slice(0, 8)}`);
  const together = await Promise.all([0, 2, 3, 4].map((i) => s.updateChunk(`c${i}`, { embedding: vec(100 + i) }).then(() => '', (e: unknown) => msg(e))));
  const found = await Promise.all([0, 2, 3, 4].map((i) => stored(`c${i}`, 100 + i)));
  assert(together.every((t) => t === '') && found.every(Boolean), 'R-11: updates of several notes at the same time run one after the other, each whole', `${together.join(';')} ${found}`);
  await s.close();
}

/** The child of R-11: die after the note is taken out and before it is stored again. */
async function killedUpdate(db: string): Promise<void> {
  const s = new Store(db);
  await s.initialize();
  s.createChunk = async () => { process.kill(process.pid, 'SIGKILL'); await sleep(10_000); };
  await s.updateChunk('c1', { content: 'never stored', embedding: vec(9) });
}

/** R-3: 20 calls that arrive while a save that succeeds runs. */
async function savedWhileCalled(): Promise<void> {
  const s = new Store(dbIn('c-save'));
  await s.initialize();
  await seed(s, new Map(), 40);
  const from = logs.length;
  s.writesSinceCheckpoint = 99;
  await s.updateChunk('c0', { summary: 'the hundredth change' });
  const saving = !!s.gate;
  const calls = Array.from({ length: 20 }, (_, i) => (async () => {
    if (i % 2 === 0) return (await s.getChunk(`c${i}`)).content === text(i, 0) ? '' : `read ${i} wrong`;
    await s.updateChunk(`c${i}`, { summary: `during ${i}` }); return '';
  })().catch((e) => msg(e)));
  const waiting = s.inflight === 0;
  const answers = await Promise.all(calls);
  const written = (await s.getChunk('c19')).summary === 'during 19';
  assert(saving && waiting && answers.every((a) => a === '') && written && !logged(FAILED, from) && s.writesSinceCheckpoint === 10, 'R-3: 20 reads and writes that arrive during a save that succeeds wait and give the right answer', `saving ${saving}, waiting ${waiting}, ${answers.filter(Boolean).join(';')}, ${s.writesSinceCheckpoint}`);
  await s.close();
}

/** E-13: a caller that breaks its connection while its change waits for the repair of the daemon's database. */
async function e13(): Promise<void> {
  if (!existsSync(join(REPO, 'dist', 'daemon.js'))) { assert(false, 'E-13: dist/ is built (npm run build)'); return; }
  const proj = join(root, 'e13');
  const kgDir = join(proj, '.knowledge-graph');
  mkdirSync(join(kgDir, 'sync', 'chunks'), { recursive: true });
  writeFileSync(join(kgDir, 'config.json'), JSON.stringify({ version: 2, project_id: 'e13', project_name: 'e13', created_at: '2026-12-29T00:00:00Z', daemon: { port_range_start: 0, idle_timeout_ms: 600_000 }, overrides: {} }) + '\n');
  process.env.HOME = join(root, 'home');
  process.env.KG_SESSIONS_DIR = join(root, 'sessions');
  delete process.env.CLAUDE_PROJECT_DIR;
  mkdirSync(process.env.HOME, { recursive: true });
  // the database, before the daemon opens it: one on which the daemon's first save fails
  const grown = await grownDatabase();
  mkdirSync(join(kgDir, 'data'), { recursive: true });
  copyDb(grown.db, join(kgDir, 'data', 'knowledge'));
  const { startTempDaemon } = await import('./fixtures/pr-daemon.js');
  const d = await startTempDaemon(proj, {}, { client: true });
  const logFile = join(kgDir, 'logs', 'daemon.log');
  const daemonLog = (): string => (existsSync(logFile) ? readFileSync(logFile, 'utf-8') : '');
  try {
    const ref = ((await d.rpc('issue_create', { title: 'E13 bead', description: 'start' })) as any).issue_ref as string;
    // kg saves after 100 changes, and each rewrite of a bead is several of them
    let v = 0;
    while (v < 200 && !daemonLog().includes('checkpoint failed')) { v++; await d.rpc('issue_update', { issue_ref: ref, description: text(0, v) }); }
    const abort = new AbortController();
    const broken = fetch(`${d.url}/rpc`, { method: 'POST', signal: abort.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'issue_update', params: { client_session_id: d.sessionId, session_id: d.sessionId, issue_ref: ref, description: 'the change of the caller that left' } }) }).then(() => 'answered', () => 'broken');
    const others = Array.from({ length: 5 }, () => d.rpc('issue_show', { issue_ref: ref }).then((r: any) => String(r.issue.description), (e: unknown) => `error ${msg(e)}`));
    await sleep(50);
    abort.abort();
    await broken;
    const seen = await Promise.all(others);
    const last = String(((await d.rpc('issue_show', { issue_ref: ref })) as any).issue.description);
    const full = [text(0, v), 'the change of the caller that left'];
    assert(daemonLog().includes('database rebuilt after a failed checkpoint'), 'E-13: the daemon repairs its database', daemonLog().slice(-300));
    assert(daemonLog().includes('database rebuilt') && seen.every((x) => full.includes(x)), 'E-13: the other callers are answered', seen.map((x) => x.slice(0, 20)).join(';'));
    assert(daemonLog().includes('database rebuilt') && full.includes(last), 'E-13: the change of the caller that left is there in full or not at all', last.slice(0, 60));
  } finally { await d.stop(); }
}

// ------------------------------------------------------------------ D
async function partD(): Promise<void> {
  process.env.KG_KUZU_BUFFER_MB = String(POOL_MB);
  const cases: Array<[string, Step, RegExp]> = [
    ['one row less', async (name, conn) => { if (name === 'imported') await run(conn, "MATCH (c:Chunk {id:'c9'}) DETACH DELETE c"); }, /Chunk/],
    ['one value of one row', async (name, conn) => { if (name === 'imported') await run(conn, "MATCH (c:Chunk {id:'c9'}) SET c.summary = 'other'"); }, /Chunk/],
    ['one value of one row after the save', async (name, conn) => { if (name === 'saved') await run(conn, "MATCH (c:Chunk {id:'c9'}) SET c.summary = 'other'"); }, /Chunk holds other values/],
    ['a step before the mark throws', (name) => { if (name === 'flushed-backup') throw new Error('disk is full'); }, /disk is full/],
  ];
  for (const [what, hook, reason] of cases) {
    const db = dbIn('d');
    let act = true;
    const s = new Store(db, { deps: { step: async (name: string, conn?: any) => { if (act) await hook(name, conn); } } });
    await s.initialize();
    const want = new Map<string, string>();
    await seed(s, want);
    // E-6: a note with an empty text
    await s.createChunk(note('empty', '', 903)); want.set('empty', '');
    const from = logs.length;
    await failASave(s, want);
    const line = logs.slice(from).find((l) => l.includes(REFUSED)) ?? '';
    assert(reason.test(line), `R-5: ${what}: the log line gives the reason`, line || logs.slice(-2).join(' | '));
    const left = readdirSync(dirname(db)).filter((f) => !['knowledge', 'knowledge.wal', 'knowledge.shadow'].includes(f));
    assert(!!line && left.length === 0, `R-5: ${what}: no part of the attempt is left on the disk`, left.join(', '));
    let w = await wrong(s, want);
    assert(!!line && !w, `R-5: ${what}: the old file with its log is in use again with every note`, w);
    const mark = logs.length;
    await changes(s, want, 98, 100);
    await s.getChunk('c1');
    assert(!!line && !logged(FAILED, mark) && !logged(REFUSED, mark), `R-5: ${what}: no save and no repair before 100 more changes`, logs.slice(mark).join(' | '));
    act = false;
    await changes(s, want, 3, 300);
    await s.getChunk('c1');
    w = await wrong(s, want);
    assert(!!line && logged(FAILED, mark) && logged(REBUILT, mark) && !w, `R-5: ${what}: the next failed save tries again`, logs.slice(mark).join(' | ') + w);
    assert(!!line && logged(REBUILT, mark) && (await s.getChunk('empty'))?.content === '', 'E-6: a note with an empty text is copied as it is and is no difference');
    await s.close();
  }
  await cleaningThrows();
  await failedAtStart();
  await levelError();
}

/** E-23: with logging.level `error` the daemon's log file still holds each line about a save, a rebuild and an empty text. */
async function levelError(): Promise<void> {
  const { FileLogger, LogLevel } = await import('../src/logger.js');
  const { setFileLogger } = await import('../src/types.js');
  const { exportChunkToFile } = await import('../src/sync/export.js');
  const dir = join(root, 'd-level');
  const file = new FileLogger(dir, { minLevel: LogLevel.error });
  file.init();
  setFileLogger(file);
  try {
    let refuse = true;
    const s = new Store(dbIn('d-level'), { deps: { step: (name: string) => { if (name === 'exported' && refuse) throw new Error('refused here'); } } });
    await s.initialize();
    const want = new Map<string, string>();
    await seed(s, want);
    await failASave(s, want);
    await s.getChunk('c1');
    refuse = false;
    await changes(s, want, 101, 100);
    await s.getChunk('c1');
    await s.close();
    const full = { ...note('n1', 'the text of the note', 1), created_at: 'a', updated_at: 'a' };
    await exportChunkToFile(full, join(dir, 'sync'));
    await exportChunkToFile({ ...full, content: '' }, join(dir, 'sync'));
  } finally { setFileLogger(null); }
  const written = existsSync(join(dir, 'daemon.log')) ? readFileSync(join(dir, 'daemon.log'), 'utf-8') : '';
  for (const [what, line] of [['the failed save', FAILED], ['the refused rebuild', REFUSED], ['the rebuild', REBUILT], ['an empty text', 'has an empty text']]) {
    assert(written.includes(line), `E-23: logging.level error: the line for ${what} is in the daemon's log file`, written.slice(-300));
  }
}

/** E-21: the daemon's startup purge deletes more than 100 learnings, so its save fails before the daemon answers a call. */
async function failedAtStart(): Promise<void> {
  if (!existsSync(join(REPO, 'dist', 'daemon.js'))) { assert(false, 'E-21: dist/ is built (npm run build)'); return; }
  const { proj, db } = project('d-start');
  process.env.HOME = join(root, 'home');
  process.env.KG_SESSIONS_DIR = join(root, 'sessions');
  delete process.env.CLAUDE_PROJECT_DIR;
  mkdirSync(process.env.HOME, { recursive: true });
  const grown = await grownDatabase();
  const s = new Store(copyDb(grown.db));
  await s.initialize();
  s.writesSinceCheckpoint = -1e9;
  for (let i = 0; i < 110; i++) await s.createChunk({ ...note(`old${i}`, `old learning ${i}`, 1000 + i), layer: 'operational', lifecycle: 'refuted', last_validated_at: '2020-01-01T00:00:00Z' });
  await idle(s);
  copyDb(s.dbPath, db);
  s.writesSinceCheckpoint = -1e9;
  await s.close();
  const { startTempDaemon } = await import('./fixtures/pr-daemon.js');
  const d = await startTempDaemon(proj, {}, { client: true });
  try {
    const daemonLog = readFileSync(join(proj, '.knowledge-graph', 'logs', 'daemon.log'), 'utf-8');
    assert(daemonLog.includes('checkpoint failed') && daemonLog.includes('database rebuilt after a failed checkpoint'), 'E-21: a save that fails while the daemon starts leaves the lines for the failed save and the rebuild in the daemon log', daemonLog.slice(-400));
  } finally { await d.stop(); }
}

/** R-5: the rebuild is refused and its own cleaning throws: a folder of the attempt that cannot be emptied. */
async function cleaningThrows(): Promise<void> {
  const db = dbIn('d-clean');
  const stuck = `${db}.compact-new.shadow`;
  let act = true;
  let mode = 0;
  const s = new Store(db, { deps: { step: (name: string) => {
    if (name !== 'imported' || !act) return;
    mkdirSync(stuck); writeFileSync(join(stuck, 'file'), 'x'); mode = statSync(stuck).mode; chmodSync(stuck, 0o500);
    throw new Error('refused here');
  } } });
  await s.initialize();
  const want = new Map<string, string>();
  await seed(s, want);
  const from = logs.length;
  await failASave(s, want);
  let w = '';
  try { w = await wrong(s, want); } catch (e) { w = msg(e); }
  const line = logs.slice(from).find((l) => l.includes(REFUSED)) ?? '';
  assert(/refused here; its clean-up failed: \S/.test(line), 'R-5: the log line gives both reasons, of the refusal and of the cleaning that throws', line);
  assert(logged(REFUSED, from) && existsSync(stuck) && !w, 'R-5: when the cleaning of a refused attempt throws as well, the old file is in use again with every note', `${w} ${logs.slice(from).join(' | ')}`);
  act = false;
  chmodSync(stuck, mode);
  const mod = await compactMod();
  await s.close();
  const res = await mod.compactDatabase(db);
  const left = readdirSync(dirname(db)).filter((f) => /compact-new|compact-export|\.swap/.test(f));
  assert(res.ok && left.length === 0, 'R-5: what is left of the attempt goes with the next rebuild', `${JSON.stringify(res)} ${left}`);
}

// ------------------------------------------------------------------ E
/** A database with saved notes, and changes and a link that only its log holds; returned as the two files a killed process leaves. */
async function withLog(): Promise<{ db: string; view: string }> {
  const db = dbIn('tmpl');
  const s = new Store(db);
  await s.initialize();
  const want = new Map<string, string>();
  await seed(s, want, 12, 200);
  await s.close();
  const t = new Store(db);
  await t.initialize();
  t.writesSinceCheckpoint = -1e9;
  await t.updateChunk('c1', { content: 'changed, only in the log' });
  await t.createChunk(note('new', 'new, only in the log', 500));
  await t.createRelation('new', 'c1', 'DEPENDS_ON');
  const view = await viewOf(t);
  await idle(t);
  const copy = copyDb(db);
  await t.close();
  return { db: copy, view };
}
async function viewOf(s: any): Promise<string> {
  const notes = (await s.listChunks({}, 1000)).map((c: any) => [c.id, c.content, c.summary]).sort();
  const edges = (await s.getAllEdges()).map((e: any) => `${e.from}>${e.to}:${e.relation}`).sort();
  return JSON.stringify([notes, edges]);
}
const ORDER = ['closed-new', 'flushed-new', 'linked-backup', 'flushed-backup', 'wrote-mark', 'flushed-mark', 'removed-log', 'flushed-removed-log', 'renamed', 'flushed-rename', 'removed-mark', 'flushed-removed-mark', 'open'];
const attemptFiles = (db: string): string[] => readdirSync(dirname(db)).filter((f) => /compact-new|compact-export|\.swap/.test(f));

async function opened(db: string, step?: Step): Promise<string> {
  const s = new Store(db, step ? { deps: { step } } : {});
  try { await s.initialize(); } catch (e) { return `open failed: ${msg(e)}`; }
  try { return await viewOf(s); } finally { await s.close(); }
}

async function partE(): Promise<void> {
  const mod = await compactMod();
  const tmpl = await withLog();
  // the steps up to the open, through a repair inside the store
  process.env.KG_KUZU_BUFFER_MB = String(POOL_MB);
  const seen: string[] = [];
  const r = new Store(dbIn('e-order'), { deps: { step: (n: string) => { seen.push(n); } } });
  await r.initialize();
  const want = new Map<string, string>();
  await seed(r, want);
  seen.length = 0;
  await failASave(r, want);
  await r.getChunk('c1');
  const order = seen.filter((n) => n !== 'exported' && n !== 'imported' && n !== 'saved');
  assert(JSON.stringify(order) === JSON.stringify(ORDER), 'R-6: the steps, the flushes included, run in the order of the contract, up to the open', order.join(' '));
  await r.close();
  delete process.env.KG_KUZU_BUFFER_MB;

  for (const step of ['exported', 'imported', 'saved', ...ORDER.slice(0, -1)]) {
    const db = copyDb(tmpl.db);
    const child = spawnSync(process.execPath, ['--import', import.meta.resolve('tsx'), SELF, 'killed-at', step, db], { encoding: 'utf-8', timeout: 120_000 });
    const view = await opened(db);
    assert(child.signal === 'SIGKILL' && view === tmpl.view, `R-6: killed at ${step}: the next open shows every note and every change of the old log`, `${child.signal ?? child.status} ${child.stderr.slice(-200)} ${view === tmpl.view ? '' : view.slice(0, 200)}`);
    const again = await mod.compactDatabase(db);
    assert(child.signal === 'SIGKILL' && again.ok && attemptFiles(db).length === 0 && (await opened(db)) === tmpl.view, `R-6: killed at ${step}: the leftovers go with the next rebuild`, `${JSON.stringify(again)} ${attemptFiles(db)}`);
  }

  // a step after the mark that throws
  const db = copyDb(tmpl.db);
  const res = await mod.compactDatabase(db, { step: (n: string) => { if (n === 'removed-log') throw new Error('flush refused'); } });
  assert(!res.ok && existsSync(`${db}.swap`), 'R-6: a step after the mark that throws leaves the mark', JSON.stringify(res));
  const blocked = await opened(db, (n) => { if (n === 'renamed') throw new Error('still refused'); });
  assert(/^open failed: .*still refused/.test(blocked), 'R-6: the open that cannot finish the swap throws and opens nothing', blocked.slice(0, 200));
  const steps: string[] = [];
  const view = await opened(db, (n) => { steps.push(n); });
  assert(view === tmpl.view && !existsSync(`${db}.swap`) && JSON.stringify(steps) === JSON.stringify(ORDER.slice(6)), 'R-6: each open finishes the swap first, with all its steps', `${steps.join(' ')} ${view === tmpl.view}`);

  // E-22: a throw right after the swap mark was removed
  const late = copyDb(tmpl.db);
  const cut = await mod.compactDatabase(late, { step: (n: string) => { if (n === 'removed-mark') throw new Error('stopped'); } });
  const back = !cut.ok && existsSync(`${late}.swap`);
  const done: string[] = [];
  const shown = await opened(late, (n) => { done.push(n); });
  assert(back && shown === tmpl.view && !existsSync(`${late}.swap`) && JSON.stringify(done) === JSON.stringify(ORDER.slice(6)), 'E-22: a throw right after the swap mark was removed puts the mark back, and the next open finishes the swap and shows every note', `${JSON.stringify(cut)} back ${back} ${done.join(' ')} ${shown === tmpl.view}`);

  // E-24: the export folder can not be removed after the swap is finished
  const stuck = copyDb(tmpl.db);
  const exported = join(dirname(stuck), 'compact-export');
  let mode = 0;
  const kept = await mod.compactDatabase(stuck, { step: (n: string) => { if (n === 'flushed-removed-mark') { mode = statSync(exported).mode; chmodSync(exported, 0o500); } } });
  const backups = existsSync(`${stuck}.before-compact`) && existsSync(`${stuck}.before-compact.wal`);
  if (mode) chmodSync(exported, mode);
  assert(!!mode && kept.ok && backups && (await opened(stuck)) === tmpl.view, 'E-24: an export folder that can not be removed after the swap: the rebuild counts as done and the backup with its log stays', `${JSON.stringify(kept)} backups ${backups}`);

  // E-29: a step after the swap mark throws once, and the open that follows finishes the swap
  process.env.KG_KUZU_BUFFER_MB = String(POOL_MB);
  let once = true;
  const late29 = new Store(dbIn('e-29'), { deps: { step: (n: string) => { if (n === 'removed-log' && once) { once = false; throw new Error('flush refused'); } } } });
  await late29.initialize();
  const texts29 = new Map<string, string>();
  await seed(late29, texts29);
  const at = logs.length;
  await failASave(late29, texts29);
  await late29.getChunk('c1');
  const said = logs.slice(at).join(' | ');
  const line = logs.slice(at).find((l) => l.includes(REBUILT)) ?? '';
  assert(!once && /database rebuilt after a failed checkpoint: [\d.]+ MB -> [\d.]+ MB.*flush refused/.test(line) && !logged(REFUSED, at) && !(await wrong(late29, texts29)) && !existsSync(`${late29.dbPath}.swap`), 'E-29: a step after the swap mark throws and the open finishes the swap: the log has the line of the rebuild with the reason of the step', said.slice(-500));
  await late29.close();
  delete process.env.KG_KUZU_BUFFER_MB;
  // the one function kg compact and the store share
  const d29 = copyDb(tmpl.db);
  let first = true;
  const step29 = (n: string) => { if (n === 'removed-log' && first) { first = false; throw new Error('flush refused'); } };
  const raw = await mod.compactDatabase(d29, { step: step29 });
  const settled = await (mod.finishPending?.(raw, d29, step29) ?? raw);
  assert(!raw.ok && settled.ok && /flush refused/.test(settled.afterFailure ?? '') && !existsSync(`${d29}.swap`) && (await opened(d29)) === tmpl.view, 'E-29: kg compact takes the same answer: the swap is finished and the new file counts', JSON.stringify(settled));
  const e29 = copyDb(tmpl.db);
  const always = (n: string) => { if (n === 'removed-log') throw new Error('flush refused'); };
  const left29 = await mod.compactDatabase(e29, { step: always });
  const stays = await (mod.finishPending?.(left29, e29, always) ?? left29);
  assert(!stays.ok && /the next open finishes it.*flush refused/.test(stays.reason) && existsSync(`${e29}.swap`) && (await opened(e29)) === tmpl.view, 'E-29: a swap that kg compact cannot finish: it says that the next open finishes it, with the reason', JSON.stringify(stays));

  await throwsAfterMark(mod, tmpl);

  // E-7: the mark is there and the new file is not
  for (const withOldLog of [false, true]) {
    const d = copyDb(tmpl.db);
    const c = await mod.compactDatabase(d, { step: (n: string) => { if (n === 'flushed-rename') throw new Error('stopped'); } });
    const had = !c.ok && existsSync(`${d}.swap`) && !existsSync(`${d}.compact-new`);
    // only beside the new file: an old log on the old file of a rebuild that never swapped is another case
    if (had && withOldLog) copyFileSync(`${tmpl.db}.wal`, `${d}.wal`);
    const v = await opened(d);
    assert(had && v === tmpl.view && !existsSync(`${d}.swap`), `E-7: mark without a new file, ${withOldLog ? 'the old log still beside it' : 'without the old log'}: the open removes log and mark and uses the database`, v.slice(0, 200));
  }
}

/** E-29: one throw at each step from the writing of the mark on, and `kg compact` on the mark of an earlier run. */
async function throwsAfterMark(mod: any, tmpl: { db: string; view: string }): Promise<void> {
  const steps = ORDER.slice(ORDER.indexOf('wrote-mark'), ORDER.indexOf('open'));
  const once = (at: string): Step => { let done = false; return (n: string) => { if (n === at && !done) { done = true; throw new Error(`refused at ${at}`); } }; };
  const clean = (db: string): boolean => existsSync(`${db}.before-compact`) && !existsSync(`${db}.swap`);
  process.env.KG_KUZU_BUFFER_MB = String(POOL_MB);
  const grown = await grownDatabase();
  for (const at of steps) {
    const s = new Store(copyDb(grown.db), { deps: { step: once(at) } });
    await s.initialize();
    const want = new Map(grown.want);
    const from = logs.length;
    s.writesSinceCheckpoint = 99;
    await changes(s, want, 1, 1);
    await s.getChunk('c1');
    const line = logs.slice(from).find((l) => l.includes(REBUILT)) ?? '';
    const w = await wrong(s, want);
    assert(line.includes(`refused at ${at}`) && !logged(REFUSED, from) && !w && clean(s.dbPath), `E-29: a throw at ${at} in the store: the rebuild is logged with the reason, never as not rebuilt, the texts are right and the backup is there`, `${w} backup ${existsSync(`${s.dbPath}.before-compact`)} ${logs.slice(from).join(' | ').slice(-300)}`);
    await s.close();
  }
  delete process.env.KG_KUZU_BUFFER_MB;
  // the path of kg compact: the rebuild, then the swap finished
  const compacted = async (db: string, step: Step): Promise<any> => {
    const res = await mod.compactDatabase(db, { step });
    return (await mod.finishPending?.(res, db, step)) ?? res;
  };
  for (const at of steps) {
    const db = copyDb(tmpl.db);
    const res = await compacted(db, once(at));
    assert(res.ok && (res.afterFailure ?? '').includes(`refused at ${at}`) && clean(db) && (await opened(db)) === tmpl.view, `E-29: a throw at ${at} under kg compact: the swap is finished, the answer is a success and the backup is there`, JSON.stringify(res));
  }
  // the mark of an earlier run, whose swap the first try of this one cannot finish
  const earlier = async (): Promise<string> => {
    const db = copyDb(tmpl.db);
    await mod.compactDatabase(db, { step: (n: string) => { if (n === 'flushed-mark') throw new Error('stopped'); } });
    return db;
  };
  for (const at of steps.slice(steps.indexOf('removed-log'))) {
    const one = await earlier();
    const res = await compacted(one, once(at));
    assert(res.ok && res.tables === undefined && clean(one) && (await opened(one)) === tmpl.view, `E-29: kg compact on an earlier mark whose first try fails at ${at}: the second finishes the swap, with no table count`, JSON.stringify(res));
  }
  const two = await earlier();
  const still = await compacted(two, (n: string) => { if (n === 'removed-log') throw new Error('flush refused'); });
  assert(!still.ok && /the next open finishes it.*flush refused/.test(still.reason) && existsSync(`${two}.swap`) && (await opened(two)) === tmpl.view, 'E-29: kg compact on an earlier mark whose second try fails too says that the next open finishes it', JSON.stringify(still));
}

/** The child of part E: rebuild `db` and die at `step`, as a crash or a power cut would end it. */
async function killedAt(step: string, db: string): Promise<void> {
  const mod = await compactMod();
  const res = await mod.compactDatabase(db, { step: (n: string) => { if (n === step) process.kill(process.pid, 'SIGKILL'); } });
  process.stderr.write(`not killed: ${JSON.stringify(res)}\n`);
}

// ------------------------------------------------------------------ F
const CLI = join(REPO, 'src', 'cli.ts');
function cli(cwd: string, args: string[]): Promise<{ code: number | null; out: string }> {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, ['--import', import.meta.resolve('tsx'), CLI, ...args], { cwd, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    c.stdout.on('data', (d) => { out += d; });
    c.stderr.on('data', (d) => { out += d; });
    c.on('close', (code) => resolve({ code, out }));
  });
}
function project(name: string): { proj: string; db: string } {
  const proj = join(root, name);
  mkdirSync(join(proj, '.knowledge-graph', 'data'), { recursive: true });
  writeFileSync(join(proj, '.knowledge-graph', 'config.json'), JSON.stringify({ version: 2, project_id: name, project_name: name, created_at: '2026-12-29T00:00:00Z', daemon: { port_range_start: 0, idle_timeout_ms: 600_000 }, overrides: {} }) + '\n');
  return { proj, db: join(proj, '.knowledge-graph', 'data', 'knowledge') };
}

async function partF(): Promise<void> {
  process.env.HOME = join(root, 'home');
  process.env.KG_SESSIONS_DIR = join(root, 'sessions');
  delete process.env.CLAUDE_PROJECT_DIR;
  mkdirSync(process.env.HOME, { recursive: true });
  // a database on which a save fails: grown, with changes that only the log holds
  const { db: src, want, failed: fails } = await grownDatabase();
  assert(fails, 'R-7: the database of this part is one on which a save fails');
  const { proj, db } = project('f');
  copyDb(src, db);
  const bytes = readFileSync(db);
  const r = await cli(proj, ['compact']);
  assert(r.code === 0 && /MB -> .* MB, backup knowledge\.before-compact \(\d+ tables, every row count equal\)/.test(r.out), 'R-7: kg compact cleans it with the pool of the store, with today\'s output', `${r.code} ${r.out}`);
  assert(size(db) > 0 && size(db) < bytes.length, 'R-7: the file is smaller', `${bytes.length} -> ${size(db)}`);
  assert(existsSync(`${db}.before-compact.wal`) && readFileSync(`${db}.before-compact`).equals(bytes), 'R-7: no save is made on the old file: the backup is that file and its log', String(size(`${db}.before-compact.wal`)));
  const o = new Store(db);
  await o.initialize();
  const w = await wrong(o, want);
  assert(!w, 'R-7: every text is there', w);
  await o.close();

  // R-7: a step in it fails
  const p2 = project('f-fail');
  copyDb(src, p2.db);
  const mod = await compactMod();
  const res = await mod.compactDatabase(p2.db, { step: (n: string) => { if (n === 'closed-new') throw new Error('refused here'); } });
  const k = new Store(p2.db);
  await k.initialize();
  const lost = await wrong(k, want);
  k.writesSinceCheckpoint = -1e9;
  await k.close();
  assert(!res.ok && /^not compacted: refused here/.test(res.reason) && !lost && attemptFiles(p2.db).length === 0, 'R-7: when a step fails, the old database keeps every text', `${JSON.stringify(res)} ${lost}`);
  delete process.env.KG_KUZU_BUFFER_MB;

  // E-9: a database without a log
  const p3 = project('f-plain');
  const q = new Store(p3.db);
  await q.initialize();
  await seed(q, new Map(), 3, 20);
  await q.close();
  const r3 = await cli(p3.proj, ['compact']);
  assert(r3.code === 0 && /MB -> .* MB, backup/.test(r3.out) && size(`${p3.db}.wal`) <= 0, 'E-9: a database without a log file is compacted as today', `${r3.code} ${r3.out}`);
  // E-8: reset-db with a mark, a new file and a backup log left
  for (const f of ['.swap', '.compact-new', '.compact-new.wal', '.before-compact', '.before-compact.wal']) writeFileSync(p3.db + f, 'left');
  const r4 = await cli(p3.proj, ['reset-db']);
  const left = readdirSync(dirname(p3.db));
  assert(r4.code === 0 && left.length === 0, 'E-8: kg reset-db leaves no mark, new file or backup log', `${r4.code} ${left.join(', ')}`);
  // E-8: killed after each removal, a swap under way and changes that only the old log holds
  const mod8 = await compactMod();
  const tmpl8 = await withLog();
  for (const [what, gone] of [['the swap mark', '.swap'], ['the new file', '.compact-new'], ['the log', '.wal'], ['the database', '']]) {
    const p8 = project(`f-kill${gone.replace('.', '-')}`);
    copyDb(tmpl8.db, p8.db);
    await mod8.compactDatabase(p8.db, { step: (n: string) => { if (n === 'flushed-mark') throw new Error('stopped'); } });
    const ready = ['.swap', '.compact-new', '.wal'].every((x) => existsSync(p8.db + x));
    const killed = spawnSync(process.execPath, ['--require', join(REPO, 'scripts', 'fixtures', 'kill-after-remove.cjs'), '--import', import.meta.resolve('tsx'), CLI, 'reset-db'], { cwd: p8.proj, encoding: 'utf-8', timeout: 120_000, env: { ...process.env, KG_TEST_KILL_AFTER_REMOVE: p8.db + gone } });
    const newDatabase = !existsSync(p8.db);
    const oldLog = existsSync(`${p8.db}.wal`);
    const after8 = new Store(p8.db);
    let back = -1;
    let failure = '';
    try { await after8.initialize(); back = (await after8.listChunks({}, 100)).length; await after8.close(); }
    catch (e) { failure = msg(e); }
    assert(ready && killed.signal === 'SIGKILL' && (newDatabase ? back === 0 && !oldLog : back >= 12), `E-8: kg reset-db killed after it removed ${what}: the old notes or none, and no old log in a new database`, `ready ${ready}, ${killed.signal ?? killed.status}, new ${newDatabase}, old log ${oldLog}, ${back} notes ${failure}`);
  }
  const n = new Store(p3.db);
  await n.initialize();
  assert(left.length === 0 && (await n.listChunks({}, 10)).length === 0, 'E-8: none of them comes back into the new database');
  await n.close();
  await e14();
}

/** E-14: links of a deleted note that the engine's counter still counts: a few links, a delete, and the log read again. */
async function e14(): Promise<void> {
  delete process.env.KG_KUZU_BUFFER_MB;
  const db = dbIn('f-e14');
  const s = new Store(db);
  await s.initialize();
  const add = (i: number) => s.createChunk(note(`c${i}`, `text ${i}`, i));
  const link = (a: number, b: number) => s.createRelation(`c${a}`, `c${b}`, 'RELATES_TO', { auto_created: 'false' });
  for (const i of [0, 1, 2, 4]) await add(i);
  for (const [a, b] of [[1, 2], [4, 1], [0, 4], [4, 0]]) await link(a, b);
  await add(8);
  await link(8, 2);
  await s.deleteChunk('c2');
  await idle(s);
  const probe = copyDb(db);
  const src = copyDb(db);
  await s.close();
  const links = async (file: string): Promise<{ counter: number; read: string }> => {
    const st = new Store(file);
    await st.initialize();
    const counter = Number((await st.query('MATCH ()-[r:RELATES_TO]->() RETURN count(*) AS n'))[0].n);
    const read: string[] = [];
    for (const i of [0, 1, 4, 8]) {
      for (const r of await st.query(`MATCH (a:Chunk {id:'c${i}'})-[r:RELATES_TO]->(b:Chunk) RETURN b.id AS id`)) read.push(`from c${i} to ${r.id}`);
      for (const r of await st.query(`MATCH (b:Chunk {id:'c${i}'})<-[r:RELATES_TO]-(a:Chunk) RETURN a.id AS id`)) read.push(`into c${i} from ${r.id}`);
    }
    await st.close();
    return { counter, read: read.sort().join(', ') };
  };
  const before = await links(probe);
  const readable = before.read.split(', ').length / 2;
  assert(before.counter > readable, 'E-14: the database of this case has a counter above the links that can be read', `${before.counter} against ${readable}`);
  const mod = await compactMod();
  const res = await mod.compactDatabase(src);
  const after = await links(src);
  assert(res.ok, 'E-14: the rebuild takes place', JSON.stringify(res));
  assert(res.ok && after.read === before.read, 'E-14: each link that could be read is there, read from either of its notes', `${before.read} | ${after.read}`);
}

// ------------------------------------------------------------------ G
async function partG(): Promise<void> {
  const { exportChunkToFile } = await import('../src/sync/export.js');
  const syncDir = join(root, 'g-sync');
  const file = join(syncDir, 'chunks', 's-n1.json');
  const full = { ...note('n1', 'the text of the note', 1), created_at: 'a', updated_at: 'a' };
  await exportChunkToFile(full, syncDir);
  const bytes = readFileSync(file, 'utf-8');
  let set = 0;
  const base = { setFrom: () => { set++; } } as any;
  const from = logs.length;
  const out = await exportChunkToFile({ ...full, content: '', summary: 'changed' }, syncDir, { base });
  assert(readFileSync(file, 'utf-8') === bytes, 'R-8: an empty text writes nothing: the shared file stays as it is');
  assert(set === 0, 'R-8: the sync base stays as it is', String(set));
  assert(logs.slice(from).filter((l) => l.includes('n1') && /empty/.test(l)).length === 1, 'R-8: one line is logged with the id of the note', logs.slice(from).join(' | '));
  assert(out !== 'written', 'R-8: the caller is told that nothing was written', out);
  // the auto-exporter does not queue the note again for that
  const { createAutoExporter } = await import('../src/sync/auto-export.js');
  const s = new Store(dbIn('g'));
  await s.initialize();
  await s.createChunk(note('n1', '', 1));
  const auto = createAutoExporter(s, syncDir) as any;
  const mark = logs.length;
  auto.queueChunkExport('n1');
  await auto.flush();
  const first = logs.slice(mark).filter((l) => /empty/.test(l)).length;
  await auto.flush();
  const second = logs.slice(mark).filter((l) => /empty/.test(l)).length;
  assert(first === 1 && second === 1 && auto.pendingChunkIds().length === 0 && readFileSync(file, 'utf-8') === bytes, 'R-8: the note is not queued again and the auto-exporter takes the answer without an error', `${first} ${second} ${logs.slice(mark).join(' | ')}`);
  auto.destroy();
  const { exportAll } = await import('../src/sync/export.js');
  let error = '';
  try { await exportAll(s, syncDir); } catch (e) { error = msg(e); }
  assert(!error && readFileSync(file, 'utf-8') === bytes, 'R-8: kg\'s full export takes the answer without an error and leaves the file', error);
  await s.close();
  await importCallers();
  // E-10
  const empty = { ...note('n2', '', 2), created_at: 'a', updated_at: 'a' };
  assert((await exportChunkToFile(empty, syncDir)) === 'written', 'E-10: an empty text and no shared file is written as today');
  assert((await exportChunkToFile({ ...empty, summary: 'other' }, syncDir)) === 'written', 'E-10: an empty text over a shared file with an empty text is written as today');
}

/** R-8: the two callers of the import take the refusal of an empty text: the re-export of a merge, and `kg sync resolve`. */
async function importCallers(): Promise<void> {
  const { exportChunkToFile } = await import('../src/sync/export.js');
  const { loadSyncBase } = await import('../src/sync/sync-base.js');
  const { importAll, resolveConflict } = await import('../src/sync/import.js');
  const syncDir = join(root, 'g-import');
  const embedder = { embed: async () => vec(1) } as any;
  const linker = { relinkChunk: async () => [] } as any;
  const s = new Store(dbIn('g-import'));
  await s.initialize();
  await s.createChunk(note('n1', 'the text of the note', 1));
  const base = await loadSyncBase(s);
  await exportChunkToFile(await s.getChunk('n1'), syncDir, { base });
  base.save();
  const file = join(syncDir, 'chunks', 's-n1.json');
  await s.updateChunk('n1', { content: '' });
  let bytes = readFileSync(file, 'utf-8');
  let from = logs.length;
  let error = '';
  let result: any;
  try { result = await importAll(syncDir, s, embedder, linker, {} as any); } catch (e) { error = msg(e); }
  assert(!error && result?.reexported_chunks === 0 && logged('has an empty text', from) && readFileSync(file, 'utf-8') === bytes, 'R-8: the re-export of an import takes the answer without an error and leaves the file', `${error} ${JSON.stringify(result)} ${logs.slice(from).join(' | ')}`);
  writeFileSync(file, JSON.stringify({ ...JSON.parse(bytes), content: 'another text', version: 2 }));
  bytes = readFileSync(file, 'utf-8');
  await importAll(syncDir, s, embedder, linker, {} as any);
  from = logs.length;
  try { await resolveConflict(syncDir, s, embedder, linker, 's-n1', 'keep-local'); } catch (e) { error = msg(e); }
  assert(!error && logged('has an empty text', from) && readFileSync(file, 'utf-8') === bytes, 'R-8: kg sync resolve keep-local takes the answer without an error and leaves the file', `${error} ${logs.slice(from).join(' | ')}`);
  await s.close();
}

// ------------------------------------------------------------------ H
async function partH(): Promise<void> {
  process.env.KG_KUZU_BUFFER_MB = String(POOL_MB);
  const { isDaemonGoneMessage } = await import('../src/client.js');
  const db = dbIn('h');
  let cause = true;
  let waiting: Promise<string>[] = [];
  let s: any;
  const files = () => SIDE.map((x) => (existsSync(db + x) ? readFileSync(db + x).length + ':' + statSync(db + x).mtimeMs : 'none')).join(' ');
  let atFailure = '';
  s = new Store(db, { deps: { step: (n: string) => {
    if (n !== 'open' || !cause) return;
    if (waiting.length === 0) waiting = [s.getChunk('c2'), s.getAllEdges(), s.getStats(), s.updateChunk('c3', { embedding: vec(3) }), s.deleteAutoRelations('c3')].map((p) => p.then(() => 'answered', (e: unknown) => msg(e)));
    atFailure = files();
    throw new Error('no memory for the database');
  } } });
  cause = false;
  await s.initialize();
  const want = new Map<string, string>();
  await seed(s, want);
  cause = true;
  s.writesSinceCheckpoint = 0;
  let callError = '';
  let w = 0;
  const from = logs.length;
  // the change that sets off the failing save keeps its normal answer
  while (w < 3000 && !logged(FAILED, from)) {
    const t = text(0, ++w);
    try { await s.updateChunk('c0', { content: t }); want.set('c0', t); } catch (e) { callError = msg(e); break; }
    while (s.gate) await s.gate.catch(() => {});   // the save this change set off has ended before the next change is sent
  }
  for (let i = 0; i < 100 && waiting.length === 0; i++) await sleep(100);
  const answers = await Promise.all(waiting);
  assert(answers.length === 5 && answers.every((a) => a.includes('no memory for the database') && !isDaemonGoneMessage(a)), 'R-9: each waiting statement ends with an error that holds the reason', answers.join(' ; ') || logs.slice(-2).join(' | '));
  assert(answers.length === 5 && !callError, 'R-9: the call whose change set off the save has its normal answer', callError);
  assert(answers.length === 5 && files() === atFailure, 'R-9: nothing on the disk is changed', `${atFailure} -> ${files()}`);
  let again = '';
  try { await s.getChunk('c1'); } catch (e) { again = msg(e); }
  assert(again.includes('no memory for the database'), 'R-9: the next statement tries to open again and gets the reason while the cause is there', again);
  cause = false;
  let lost = 'no answer';
  try { lost = await wrong(s, want); } catch (e) { lost = msg(e); }
  assert(answers.length === 5 && !lost, 'R-9: once the cause is gone a later call works and the change is there', lost);
  await s.close();
  await secondDeleteOnly();
  await firstDeleteOnly();
  await statsError();
}

/** R-9: only the second delete of `deleteAutoRelations` meets the failed open: the first one sets off the save. */
async function secondDeleteOnly(): Promise<void> {
  const grown = await grownDatabase();
  let cause = false;
  const s = new Store(copyDb(grown.db), { deps: { step: (n: string) => { if (n === 'open' && cause) throw new Error('no memory for the database'); } } });
  await s.initialize();
  cause = true;
  s.writesSinceCheckpoint = 99;
  const from = logs.length;
  const answer: string = await s.deleteAutoRelations('c3').then(() => 'answered', (e: unknown) => msg(e));
  assert(logged(FAILED, from) && answer.includes('no memory for the database') && !logged('deleteAutoRelations outgoing failed', from), 'R-9: deleteAutoRelations passes the failed open on also when only its second delete meets it', `${answer} ${logs.slice(from).join(' | ')}`);
  cause = false;
  await s.getChunk('c3');
  s.writesSinceCheckpoint = -1e9;
  await s.close();
}

/** R-9: only the first delete of `deleteAutoRelations` meets the failed open: it waits for the save, and the next open works. */
async function firstDeleteOnly(): Promise<void> {
  const grown = await grownDatabase();
  let cause = false;
  let call: Promise<string> | null = null;
  const s = new Store(copyDb(grown.db), { deps: { step: (n: string) => {
    if (n !== 'open' || !cause) return;
    cause = false;   // the next open works: the second delete would answer
    call = s.deleteAutoRelations('c3').then(() => 'answered', (e: unknown) => msg(e));
    throw new Error('no memory for the database');
  } } });
  await s.initialize();
  cause = true;
  const from = logs.length;
  s.writesSinceCheckpoint = 99;
  await s.updateChunk('c1', { summary: 'sets off the save' });
  for (let i = 0; i < 600 && !call; i++) await sleep(100);
  const answer = call ? await call : 'not called';
  assert(logged(FAILED, from) && answer.includes('no memory for the database'), 'R-9: deleteAutoRelations passes the failed open on when only its first delete meets it', `${answer} ${logs.slice(from).join(' | ')}`);
  await s.getChunk('c3');
  s.writesSinceCheckpoint = -1e9;
  await s.close();
}

/** R-9: a count of one link table in `getStats` meets the failed open: the error is passed on, not read as an empty table. */
async function statsError(): Promise<void> {
  const grown = await grownDatabase();
  let cause = false;
  const s = new Store(copyDb(grown.db), { deps: { step: (n: string) => { if (n === 'open' && cause) { cause = false; throw new Error('no memory for the database'); } } } });
  await s.initialize();
  cause = true;
  const real = s.query.bind(s);
  let queries = 0;
  s.query = async (...a: unknown[]) => {
    const rows = await real(...a);
    if (++queries === 1) { s.writesSinceCheckpoint = 99; await s.updateChunk('c1', { summary: 'sets off the save' }); }   // the save runs when the next query comes
    return rows;
  };
  const answer: string = await s.getStats().then(() => 'answered', (e: unknown) => msg(e));
  assert(answer.includes('no memory for the database'), 'R-9: getStats passes the failed open on when a count of a link table meets it', `${answer} after ${queries} queries`);
  s.query = real;
  await s.getChunk('c3');
  s.writesSinceCheckpoint = -1e9;
  await s.close();
}

// ------------------------------------------------------------------ I
async function partI(): Promise<void> {
  const doc = (f: string) => readFileSync(join(REPO, f), 'utf-8');
  const storage = doc('docs/storage.md');
  assert(/checkpoint/i.test(storage) && /\.swap/.test(storage) && /force_checkpoint_on_close/.test(storage), 'R-10: docs/storage.md has a part on saves, the repair and the swap mark');
  assert(/\.repair/.test(storage), 'R-10: docs/storage.md names the repair mark');
  const row = doc('docs/cli.md').split('\n').filter((l) => l.startsWith('|') && /`(kg )?compact/.test(l)).join(' ');
  assert(/\.before-compact\.wal|backup and its log|\.swap/.test(row), 'R-10: the compact row of docs/cli.md fits the code', row.slice(0, 200));
  assert(/checkpoint-loss-test/.test(doc('docs/testing.md')), 'R-10: docs/testing.md names this test');
  assert(/openDatabase/.test(doc('docs/key-files.md')), 'R-10: docs/key-files.md names the one open function');
}

// ------------------------------------------------------------------ J
const LINE = /the database is being repaired by another kg process \((\d+)\); call again when it ends \(mark: (.+)\)/;
/** Every file of the data folder with its size and time of change. */
const snapshot = (db: string): string => readdirSync(dirname(db)).sort().map((f) => { const st = statSync(join(dirname(db), f)); return `${f}:${st.size}:${st.mtimeMs}`; }).join(' ');
function child(args: string[], env: Record<string, string> = {}, cwd = REPO): Promise<{ code: number | null; signal: NodeJS.Signals | null; out: string }> {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, ['--import', import.meta.resolve('tsx'), ...args], { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    c.stdout.on('data', (d) => { out += d; });
    c.stderr.on('data', (d) => { out += d; });
    c.on('close', (code, signal) => resolve({ code, signal, out }));
  });
}
/** A process that lives until it is killed. */
const sleeper = () => spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
const started = (pid: number): string => spawnSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf-8', env: { ...process.env, TZ: 'UTC', LC_ALL: 'C' } }).stdout.trim();

async function partJ(): Promise<void> {
  process.env.HOME = join(root, 'home');
  process.env.KG_SESSIONS_DIR = join(root, 'sessions');
  delete process.env.CLAUDE_PROJECT_DIR;
  mkdirSync(process.env.HOME, { recursive: true });
  const grown = await grownDatabase();

  // R-12: a second process while the repair runs
  process.env.KG_KUZU_BUFFER_MB = String(POOL_MB);
  const { proj, db } = project('j');
  copyDb(grown.db, db);
  const want = new Map(grown.want);
  const seconds: Array<[string, { code: number | null; out: string }, boolean]> = [];
  let marked = false;
  const s = new Store(db, { deps: { step: async (name: string) => {
    if (name !== 'exported' || seconds.length) return;
    marked = existsSync(`${db}.repair`);
    for (const [what, run2] of [
      ['opens the store', () => child([SELF, 'second', db])],
      ['with another TZ and LC_ALL opens the store', () => child([SELF, 'second', db], { TZ: 'Asia/Tokyo', LC_ALL: 'vi_VN.UTF-8' })],
      ['runs kg compact', () => child([CLI, 'compact'], {}, proj)],
      ['runs kg reset-db', () => child([CLI, 'reset-db'], {}, proj)],
    ] as const) {
      const before = snapshot(db);
      const r = await run2();
      seconds.push([what, r, snapshot(db) === before]);
    }
  } } });
  await s.initialize();
  const from = logs.length;
  s.writesSinceCheckpoint = 99;
  await changes(s, want, 1, 1);
  await s.getChunk('c1');
  for (const [what, r, same] of seconds) {
    const line = LINE.exec(r.out);
    assert(!!line && Number(line[1]) === process.pid && r.code !== 0 && same, `${what.includes('TZ') ? 'E-18' : 'R-12'}: a second process that ${what} during the repair ends with the line of the mark and changes no file`, `code ${r.code}, same ${same}, ${r.out.slice(-300)}`);
  }
  const w = await wrong(s, want);
  assert(marked && seconds.length === 4 && logged(REBUILT, from) && !w && !existsSync(`${db}.repair`), 'R-12: the first process ends its repair with every note and removes the mark', `marked ${marked} ${w} ${logs.slice(from).join(' | ')}`);
  await s.close();
  const after = await child([SELF, 'second', db]);
  assert(marked && after.code === 0 && after.out.includes('notes 200'), 'R-12: after the repair the second process opens the database and finds every note', after.out.slice(-200));

  // R-12: the repairing process is killed in the middle
  const k = project('j-killed');
  copyDb(grown.db, k.db);
  const killed = await child([SELF, 'killed-repair', k.db], { KG_KUZU_BUFFER_MB: String(POOL_MB) });
  const left = existsSync(`${k.db}.repair`);
  const next = await child([SELF, 'second', k.db]);
  assert(killed.signal === 'SIGKILL' && left && next.code === 0 && next.out.includes('notes 200') && !existsSync(`${k.db}.repair`), 'R-12: after the first process was killed in the middle, the second one opens the database and finds every note', `${killed.signal} left ${left} ${next.out.slice(-200)}`);
  delete process.env.KG_KUZU_BUFFER_MB;

  // E-18: the number of a dead process's mark belongs to another living process now
  const other = sleeper();
  const e18 = dbIn('j-e18');
  const one = new Store(e18);
  await one.initialize();
  await seed(one, new Map(), 3, 20);
  await one.close();
  writeFileSync(`${e18}.repair`, `${other.pid}\nMon Jan  1 00:00:00 2001\n`);
  const reused = await child([SELF, 'second', e18]);
  assert(reused.code === 0 && reused.out.includes('notes 3') && !existsSync(`${e18}.repair`), 'E-18: a mark whose number now belongs to another process does not count, and the database opens', reused.out.slice(-300));

  // E-16: the mark appears between the question for it and the open
  const e16 = new Store(e18, { deps: { step: (name: string) => { if (name === 'open') writeFileSync(`${e18}.repair`, `${other.pid}\n${started(other.pid!)}\n`); } } });
  let thrown = '';
  const file = () => `${size(e18)}:${statSync(e18).mtimeMs}`;
  const untouched = file();
  try { await e16.initialize(); } catch (e) { thrown = msg(e); }
  assert(LINE.test(thrown) && !e16.conn && file() === untouched, 'E-16: the question after the open finds the mark: the database is closed again without a save and the line is thrown', thrown);
  other.kill('SIGKILL');
  rmSync(`${e18}.repair`, { force: true });

  // E-19: the mark cannot be written
  process.env.KG_KUZU_BUFFER_MB = String(POOL_MB);
  const e19 = copyDb(grown.db, dbIn('j-e19'));
  mkdirSync(`${e19}.repair`);
  const texts = new Map(grown.want);
  const m = new Store(e19);
  await m.initialize();
  const mark = logs.length;
  m.writesSinceCheckpoint = 99;
  await changes(m, texts, 1, 1);
  await changes(m, texts, 1, 2);
  const lost = await wrong(m, texts);
  const refused = logs.slice(mark).find((l) => l.includes(REFUSED)) ?? '';
  assert(/\.repair|EISDIR|directory/.test(refused) && !logged(REBUILT, mark) && !lost, 'E-19: a mark that cannot be written: no rebuild, the open works, every note is there, the log has the reason, the next change is stored', `${refused} ${lost}`);
  m.writesSinceCheckpoint = -1e9;
  await m.close();
  delete process.env.KG_KUZU_BUFFER_MB;

  await resetBehindDaemon();
  await compactWaits();
  await temporaryMark();
  await e17(grown);
}

/** R-12: the daemon goes on working after kg reset-db stopped it, and a repair begins then. */
async function resetBehindDaemon(): Promise<void> {
  const { proj, db } = project('j-reset');
  const one = new Store(db);
  await one.initialize();
  await seed(one, new Map(), 3, 20);
  await one.close();
  const other = sleeper();
  // a stand-in for the daemon: 1.5 s after its shutdown the mark of a repair is there, then it ends
  // kg reset-db signals only a `daemon.js` that was started before daemon.pid was written: the command ends with the script's name
  const script = join(proj, 'daemon.js');
  writeFileSync(script, `const fs = require('fs'); process.on('SIGTERM', () => setTimeout(() => { fs.writeFileSync(${JSON.stringify(`${db}.repair`)}, ${JSON.stringify(`${other.pid}\n${started(other.pid!)}\n`)}); process.exit(0); }, 1500)); setInterval(() => {}, 1000); process.stdout.write('up')`);
  const daemon = spawn(process.execPath, [script], { stdio: ['ignore', 'pipe', 'ignore'] });
  await new Promise((r) => daemon.stdout!.once('data', r));
  writeFileSync(join(proj, '.knowledge-graph', 'daemon.pid'), String(daemon.pid));
  const file = () => `${size(db)}:${existsSync(db) ? statSync(db).mtimeMs : 0}`;
  const before = file();
  const r = await child([CLI, 'reset-db'], {}, proj);
  assert(LINE.test(r.out) && r.code !== 0 && file() === before, 'E-20: kg reset-db waits for the daemon to end and asks again before it removes anything', `code ${r.code} ${before} -> ${file()} ${r.out.slice(-300)}`);
  daemon.kill('SIGKILL');
  other.kill('SIGKILL');

  // E-20: the daemon is still there when the 15 seconds end
  rmSync(`${db}.repair`, { force: true });
  writeFileSync(script, `process.on('SIGTERM', () => {}); setInterval(() => {}, 1000); process.stdout.write('up')`);
  const stays = spawn(process.execPath, [script], { stdio: ['ignore', 'pipe', 'ignore'] });
  await new Promise((r) => stays.stdout!.once('data', r));
  writeFileSync(join(proj, '.knowledge-graph', 'daemon.pid'), String(stays.pid));
  const kept = snapshot(db);
  const s = await child([CLI, 'reset-db'], {}, proj);
  assert(s.out.includes('not removed: the daemon did not stop') && s.code === 1 && snapshot(db) === kept, 'E-20: kg reset-db removes nothing and ends with code 1 when the daemon is still alive after 15 s', `code ${s.code} ${s.out.slice(-300)}`);
  stays.kill('SIGKILL');
}

/** R-12: kg compact waits for the daemon's process, not for its pid file. */
async function compactWaits(): Promise<void> {
  const { proj, db } = project('j-compact');
  const one = new Store(db);
  await one.initialize();
  await seed(one, new Map(), 3, 20);
  await one.close();
  // a stand-in for a daemon that removed its pid file and goes on
  const stays = spawn(process.execPath, ['-e', `const fs = require('fs'); setTimeout(() => fs.rmSync(process.argv[1], { force: true }), 3000); setInterval(() => {}, 1000); process.stdout.write('up')`, join(proj, '.knowledge-graph', 'daemon.pid')], { stdio: ['ignore', 'pipe', 'ignore'] });
  await new Promise((r) => stays.stdout!.once('data', r));
  writeFileSync(join(proj, '.knowledge-graph', 'daemon.pid'), String(stays.pid));
  const kept = snapshot(db);
  const r = await child([CLI, 'compact'], {}, proj);
  assert(r.out.includes('not compacted: the daemon did not stop') && r.code !== 0 && snapshot(db) === kept, 'R-12: kg compact waits for the end of the daemon process, also when its pid file is gone', `code ${r.code} ${r.out.slice(-300)}`);
  stays.kill('SIGKILL');
}

/** R-12: the temporary file of the repair mark, left by a killed process, goes with a rebuild and with kg reset-db. */
async function temporaryMark(): Promise<void> {
  const mod = await compactMod();
  const db = dbIn('j-new');
  const s = new Store(db);
  await s.initialize();
  await seed(s, new Map(), 3, 20);
  await s.close();
  writeFileSync(`${db}.repair.new`, '1\n');
  const res = await mod.compactDatabase(db);
  assert(res.ok && !existsSync(`${db}.repair.new`) && mod.rebuildPaths(db).includes(`${db}.repair.new`), 'R-12: a temporary repair mark left behind goes with the next rebuild, and kg reset-db removes it', JSON.stringify(res));
}

/** E-17: a shutdown during a repair of the real daemon, its files removed, a new command at once. */
async function e17(grown: { db: string; want: Map<string, string> }): Promise<void> {
  if (!existsSync(join(REPO, 'dist', 'daemon.js'))) { assert(false, 'E-17: dist/ is built (npm run build)'); return; }
  const { proj, db } = project('j-e17');
  copyDb(grown.db, db);
  const kgDir = join(proj, '.knowledge-graph');
  process.env.KG_KUZU_BUFFER_MB = String(POOL_MB);
  const { startTempDaemon } = await import('./fixtures/pr-daemon.js');
  const d = await startTempDaemon(proj, {}, { client: true });
  const pid = Number(readFileSync(join(kgDir, 'daemon.pid'), 'utf-8').trim());
  const logFile = join(kgDir, 'logs', 'daemon.log');
  const list = () => new Promise<{ code: number | null; out: string }>((resolve) => {
    const c = spawn(process.execPath, [join(REPO, 'dist', 'cli.js'), 'list', '--limit', '1000'], { cwd: proj, env: { ...process.env, CLAUDE_CODE_SESSION_ID: 'ckpt-test-cli' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    c.stdout.on('data', (x) => { out += x; });
    c.stderr.on('data', (x) => { out += x; });
    c.on('close', (code) => resolve({ code, out }));
  });
  // the daemon is held still as soon as its repair has written the mark, so what follows happens during the repair
  let held = false;
  const watch = setInterval(() => { if (!held && existsSync(`${db}.repair`)) { process.kill(pid, 'SIGSTOP'); held = true; } }, 2);
  try {
    // the daemon's first change starts the save: the call is not waited for, the daemon is held inside it
    d.rpc('issue_create', { title: 'E17 bead', description: 'start' }).catch(() => undefined);
    for (let i = 0; i < 6000 && !held; i++) await sleep(5);
    clearInterval(watch);
    process.kill(pid, 'SIGTERM');   // the shutdown: it arrives when the process goes on
    for (const f of ['daemon.port', 'daemon.pid']) rmSync(join(kgDir, f), { force: true });
    const during = await list();
    const daemonLog = readFileSync(logFile, 'utf-8');
    assert(held && LINE.test(daemonLog), 'E-17: a new daemon started during the repair ends with the line of the mark in its log', `held ${held} ${daemonLog.slice(-300)}`);
    assert(held && during.code !== 0 && /exited .* before it was ready/.test(during.out) && /kg logs/.test(during.out), 'E-17: the command says that the daemon ended before it was ready, points to the log and fails', `${during.code} ${during.out.slice(-300)}`);
    process.kill(pid, 'SIGCONT');
    for (let i = 0; i < 1200; i++) { try { process.kill(pid, 0); } catch { break; } await sleep(50); }
    const later = await list();
    const shown = new Set(later.out.match(/summary c\d+\b/g) ?? []).size;
    assert(held && later.code === 0 && shown === 200, 'E-17: after the repair the same command shows every note', `${later.code}, ${shown} notes, ${later.out.slice(-200)}`);
  } finally {
    clearInterval(watch);
    try { process.kill(pid, 'SIGCONT'); } catch { /* gone */ }
    await new Promise<void>((r) => { const c = spawn(process.execPath, [join(REPO, 'dist', 'cli.js'), 'stop'], { cwd: proj, env: process.env, stdio: 'ignore' }); c.on('close', () => r()); });
    await d.stop().catch(() => {});
  }
}

/** The second process of part J: open the store and say how many notes it has. */
async function second(db: string): Promise<void> {
  const s = new Store(db);
  try { await s.initialize(); } catch (e) { process.stdout.write(`${msg(e)}\n`); process.exit(2); }
  process.stdout.write(`notes ${(await s.listChunks({}, 1000)).length}\n`);
  await s.close();
}

/** A repairing process that is killed in the middle of the rebuild. */
async function killedRepair(db: string): Promise<void> {
  const s = new Store(db, { deps: { step: (name: string) => { if (name === 'imported') process.kill(process.pid, 'SIGKILL'); } } });
  await s.initialize();
  s.writesSinceCheckpoint = 99;
  await s.updateChunk('c1', { summary: 'sets off the save' });
  await s.getChunk('c1');
}

// ------------------------------------------------------------------ K, L
const DIST_CLI = join(REPO, 'dist', 'cli.js');
function kgEnv(): void {
  process.env.HOME = join(root, 'home');
  process.env.KG_SESSIONS_DIR = join(root, 'sessions');
  delete process.env.CLAUDE_PROJECT_DIR;
  mkdirSync(process.env.HOME, { recursive: true });
  // hook processes make their marks folder in TMPDIR: inside this test's folder, which is removed at the end
  process.env.TMPDIR = join(root, 'tmp');
  mkdirSync(process.env.TMPDIR, { recursive: true });
}
/** The built `kg` in `cwd`, as a person runs it: its output, exit code and time. */
function kg(cwd: string, args: string[], input = ''): { pid: number; done: Promise<{ code: number | null; out: string; ms: number }> } {
  const t0 = Date.now();
  const c = spawn(process.execPath, [DIST_CLI, ...args], { cwd, env: { ...process.env, CLAUDE_CODE_SESSION_ID: 'ckpt-test-cli' }, stdio: ['pipe', 'pipe', 'pipe'], timeout: 60_000 });
  endInput(c, input);
  let out = '';
  c.stdout.on('data', (x) => { out += x; });
  c.stderr.on('data', (x) => { out += x; });
  return { pid: c.pid!, done: new Promise((resolve) => c.on('close', (code) => resolve({ code, out, ms: Date.now() - t0 }))) };
}
const shownNotes = (out: string): number => new Set(out.match(/summary c\d+\b/g) ?? []).size;
/** Stops the process that repairs `db` as soon as its mark is there and lets it go on after `ms`. */
function holdRepair(db: string, ms: number): { held: () => boolean; pid: () => number; off: () => void } {
  let pid = 0;
  let go: NodeJS.Timeout | undefined;
  const watch = setInterval(() => {
    if (pid || !existsSync(`${db}.repair`)) return;
    pid = Number(readFileSync(`${db}.repair`, 'utf-8').split('\n')[0]);
    process.kill(pid, 'SIGSTOP');
    go = setTimeout(() => process.kill(pid, 'SIGCONT'), ms);
  }, 2);
  return { held: () => pid > 0, pid: () => pid, off: () => { clearInterval(watch); clearTimeout(go); if (pid) try { process.kill(pid, 'SIGCONT'); } catch { /* gone */ } } };
}

/** E-27: kg list during a repair held for 12 s; and with a daemon that does not answer and no mark. */
async function partK(): Promise<void> {
  if (!existsSync(DIST_CLI)) { assert(false, 'E-27: dist/ is built (npm run build)'); return; }
  kgEnv();
  const grown = await grownDatabase();
  const { proj, db } = project('k');
  // a bead the database holds already, so that kg issue show has one to ask for during the repair
  const seeded = new Store(copyDb(grown.db));
  await seeded.initialize();
  seeded.writesSinceCheckpoint = -1e9;
  await seeded.createChunk({ ...note('bead', 'E27 bead held\n\nstart', 900), category: 'issue', issue_ref: 'k-e27bead', issue_status: 'open', issue_priority: 'p2' });
  await idle(seeded);
  copyDb(seeded.dbPath, db);
  await seeded.close();
  const { startTempDaemon } = await import('./fixtures/pr-daemon.js');
  const d = await startTempDaemon(proj, {}, { client: true });
  const hold = holdRepair(db, 12_000);
  try {
    d.rpc('issue_create', { title: 'E27 bead', description: 'start' }).catch(() => undefined);   // the first change: the save fails
    for (let i = 0; i < 6000 && !hold.held(); i++) await sleep(5);
    const [r, shown, found] = await Promise.all([kg(proj, ['list', '--limit', '1000']).done, kg(proj, ['issue', 'show', 'k-e27bead']).done, kg(proj, ['query', 'summary c7']).done]);
    for (const [what, x] of [['kg issue show', shown], ['kg query', found]] as const) {
      assert(hold.held() && x.code === 0 && x.ms > 10_000 && /E27 bead|summary bead|summary c\d/.test(x.out), `R-3: ${what} during a repair held for 12 s prints its answer and exits 0`, `code ${x.code}, ${x.ms} ms, ${x.out.slice(-300)}`);
    }
    assert(hold.held() && r.code === 0 && shownNotes(r.out) === 200 && r.ms > 5_000, 'E-27: kg list during a repair held for 12 s prints the notes and exits 0', `held ${hold.held()}, code ${r.code}, ${r.ms} ms, ${shownNotes(r.out)} notes, ${r.out.slice(-300)}`);
  } finally { hold.off(); await kg(proj, ['stop']).done; await d.stop().catch(() => {}); }

  // a stand-in daemon: it answers /health and nothing else
  const { createServer } = await import('http');
  const hung = project('k-hung');
  const server = createServer((req, res) => { if (req.url === '/health') res.end(JSON.stringify({ status: 'ok', project_id: 'k-hung' })); });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  writeFileSync(join(hung.proj, '.knowledge-graph', 'daemon.port'), String((server.address() as { port: number }).port));
  // R-6 (knowle-jnl3vog): kg issue show and kg query have a limit of their own, 10 s
  const limits = async (mark: string): Promise<void> => {
    const [shown, found] = await Promise.all([kg(hung.proj, ['issue', 'show', 'k-e27bead']).done, kg(hung.proj, ['query', 'summary c7']).done]);
    for (const [what, x] of [['kg issue show', shown], ['kg query', found]] as const) {
      assert(x.code === 1 && x.out.includes('timeout') && x.ms >= 9_900 && x.ms < 17_000, `R-6: ${what} on a daemon that does not answer, ${mark}: ends with a timeout after its 10 s`, `code ${x.code}, ${x.ms} ms, ${x.out.slice(-300)}`);
    }
  };
  const [r] = await Promise.all([kg(hung.proj, ['list']).done, limits('no repair mark')]);
  assert(r.code === 1 && /Failed to connect to daemon: .*timeout/i.test(r.out) && r.ms >= 4900 && r.ms < 12_000, 'E-27: a daemon that does not answer and no repair mark: kg list ends after its 5 s with the error of today', `code ${r.code}, ${r.ms} ms, ${r.out.slice(-200)}`);
  // E-31: a mark of a dead process does not stop the count
  mkdirSync(dirname(hung.db), { recursive: true });
  writeFileSync(`${hung.db}.repair`, `999999\nMon Jan  1 00:00:00 2001\n`);
  const [dead] = await Promise.all([kg(hung.proj, ['list']).done, limits('the mark of a dead process')]);
  assert(dead.code === 1 && /Failed to connect to daemon: .*timeout/i.test(dead.out) && dead.ms < 20_000, 'E-31: with the mark of a dead process and a daemon that hangs, kg list ends after its 5 s', `code ${dead.code}, ${dead.ms} ms, ${dead.out.slice(-200)}`);
  server.closeAllConnections();
  server.close();
}

/** E-28: kg list starts the daemon, whose start runs into a repair held for 17 s; and a start that hangs without a mark. */
async function partL(): Promise<void> {
  if (!existsSync(DIST_CLI)) { assert(false, 'E-28: dist/ is built (npm run build)'); return; }
  kgEnv();
  const grown = await grownDatabase();
  const { proj, db } = project('l');
  // an expired refuted learning: the purge of the start deletes it, which is the first change
  const s = new Store(copyDb(grown.db));
  await s.initialize();
  s.writesSinceCheckpoint = -1e9;
  await s.createChunk({ ...note('old0', 'old learning', 1000), layer: 'operational', lifecycle: 'refuted', last_validated_at: '2020-01-01T00:00:00Z' });
  await idle(s);
  copyDb(s.dbPath, db);
  s.writesSinceCheckpoint = -1e9;
  await s.close();
  const hold = holdRepair(db, 17_000);
  try {
    const r = await kg(proj, ['list', '--limit', '1000']).done;
    assert(hold.held() && r.code === 0 && shownNotes(r.out) === 200 && r.ms >= 16_000, 'E-28: a start whose repair is held for 17 s: kg list prints the notes and exits 0', `held ${hold.held()}, code ${r.code}, ${r.ms} ms, ${shownNotes(r.out)} notes, ${r.out.slice(-300)}`);
  } finally { hold.off(); await kg(proj, ['stop']).done; }

  await hungStart('l-hung', 'E-28: a daemon that hangs without a repair mark: Daemon startup timed out after 15s, as today', () => {});
  const other = sleeper();
  await hungStart('l-stale', 'E-31: with the mark of a process that is no longer the one that wrote it, the start of a hung daemon ends after its 15 s', (db) => writeFileSync(`${db}.repair`, `${other.pid}\nMon Jan  1 00:00:00 2001\n`));
  other.kill('SIGKILL');
}

/** kg list starts a daemon that is stopped before it does anything. */
async function hungStart(name: string, what: string, mark: (db: string) => void): Promise<void> {
  const hung = project(name);
  mark(hung.db);
  const start = kg(hung.proj, ['list']);
  let daemon = 0;
  for (let i = 0; i < 2000 && !daemon; i++) {
    // the daemon is the child that runs daemon.js: ps and git are children of kg too
    const found = spawnSync('pgrep', ['-P', String(start.pid), '-f', 'daemon.js'], { encoding: 'utf-8' }).stdout.trim().split('\n')[0];
    daemon = Number(found) || 0;
    if (!daemon) await sleep(5);
  }
  if (daemon) process.kill(daemon, 'SIGSTOP');
  const r = await start.done;
  assert(daemon > 0 && r.code === 1 && r.out.includes('Daemon startup timed out after 15s'), what, `daemon ${daemon}, code ${r.code}, ${r.ms} ms, ${r.out.slice(-200)}`);
  if (daemon) try { process.kill(daemon, 'SIGKILL'); } catch { /* gone */ }
}

/** E-30: kg prime and the hooks keep their own limits during a repair, without the lines that need the daemon. */
async function partM(): Promise<void> {
  if (!existsSync(DIST_CLI)) { assert(false, 'E-30: dist/ is built (npm run build)'); return; }
  kgEnv();
  const grown = await grownDatabase();
  const { proj, db } = project('m');
  // the before-edit hook has one budget for git and the daemon: large here, so a loaded machine's git does not use it up
  process.env.KG_PUSH_BUDGET_MS = '8000';
  mkdirSync(join(proj, 'lib'), { recursive: true });
  writeFileSync(join(proj, 'lib', 'a.ts'), 'export const a = 1;\n');
  for (const args of [['init', '-q'], ['add', 'lib'], ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'a']]) spawnSync('git', args, { cwd: proj });
  copyDb(grown.db, db);
  const { startTempDaemon } = await import('./fixtures/pr-daemon.js');
  const d = await startTempDaemon(proj, {}, { client: true });
  const prime = (session: string) => kg(proj, ['prime'], JSON.stringify({ session_id: session, source: 'startup' })).done;
  const edit = (session: string) => kg(proj, ['goal', 'pre-edit'], JSON.stringify({ session_id: session, tool_name: 'Edit', cwd: proj, tool_input: { file_path: join(proj, 'lib', 'a.ts') } })).done;
  const hold = holdRepair(db, 600_000);
  try {
    d.rpc('issue_create', { title: 'E30 bead', description: 'start' }).catch(() => undefined);   // the first change: the save fails
    for (let i = 0; i < 6000 && !hold.held(); i++) await sleep(5);
    const [p1, e1] = [await prime('e30-during'), await edit('e30-during')];
    assert(hold.held() && p1.code === 0 && p1.ms < 30_000 && !p1.out.includes('Knowledge:'), 'E-30: kg prime during a held repair exits 0 within its limits, without the lines of the daemon', `code ${p1.code}, ${p1.ms} ms, ${p1.out.slice(-300)}`);
    assert(hold.held() && e1.code === 0 && e1.ms < 30_000 && e1.out.includes('lookup timed out'), 'E-30: the before-edit hook during a held repair exits 0 within its limit, without the lookup', `code ${e1.code}, ${e1.ms} ms, ${e1.out.slice(-300)}`);
    hold.off();
    await d.rpc('issue_list', {});   // answered once the repair has ended
    const [p2, e2] = [await prime('e30-after'), await edit('e30-after')];
    assert(p2.code === 0 && p2.out.includes('Knowledge:') && e2.code === 0 && !/timed out|no KG daemon|daemon failed/.test(e2.out), 'E-30: after the repair the lines are there', `${p2.out.slice(-300)} | ${e2.out.slice(-300)}`);
  } finally { hold.off(); await kg(proj, ['stop']).done; await d.stop().catch(() => {}); }
}

/** E-32: a daemon held 17 s by a repair, and a bead whose text there is newer than its copy in the shared folder. */
async function partN(): Promise<void> {
  if (!existsSync(DIST_CLI)) { assert(false, 'E-32: dist/ is built (npm run build)'); return; }
  const { makeGoodPacket } = await import('./fixtures/pr-fixture.js');
  const { readBeadFromSync, readBeadFromDaemon } = await import('../src/pr/bead.js');
  const { briefsFromSync } = await import('../src/links/bead-links.js');
  const g = await makeGoodPacket({ prefix: 'kg-ckpt-n-' });
  const project = g.project();
  mkdirSync(join(dirname(g.root), 'tmp'), { recursive: true });   // the marks of its hook processes go with the fixture
  // a handed-over packet with a commit not pushed yet, and a staged file: both checks judge, so both read the bead
  const { gitc } = await import('./fixtures/pr-git.js');
  const { commitAll } = await import('./fixtures/pr-git.js');
  const { withRefs } = await import('./fixtures/pr-fixture.js');
  const { readPacket, writePacket } = await import('../src/pr/packet-store.js');
  const { diffHash } = await import('../src/pr/diff-hash.js');
  gitc(g.root, 'push', '-q', '-u', 'origin', g.branch);
  const handed = diffHash(g.root, 'origin', 'main').hash;
  const packet = readPacket(g.dir);
  packet.handed_over = { at: '2026-12-29T00:00:00Z', diff_hash: handed, packet_hash: 'sha256:x', draft: false, ready: { at: '2026-12-29T00:00:00Z', diff_hash: handed, packet_hash: 'sha256:x' } };
  writePacket(g.dir, packet);
  writeFileSync(join(g.root, 'lib', 'more.dart'), 'void more() {}\n');
  commitAll(g.root, withRefs('more', g.beadRef));
  writeFileSync(join(g.root, 'lib', 'staged.dart'), 'void staged() {}\n');
  gitc(g.root, 'add', 'lib/staged.dart');
  const shared = readBeadFromSync(g.kgDir, g.beadRef)!;
  const newer = `${shared.description}\n\nA line the database holds and the shared folder does not.`;
  const content = shared.title ? `${shared.title}\n\n${newer}` : newer;
  // a stand-in daemon: /health at once, each call only when the repair has ended, as the real one during a repair
  let released = Promise.resolve();
  const { createServer } = await import('http');
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (x) => { body += x; });
    req.on('end', () => {
      if (req.url === '/health') { res.end(JSON.stringify({ status: 'ok', project_id: project.projectId })); return; }
      const { method } = JSON.parse(body);
      const result = method === 'issue_show' ? { issue: { content, version: shared.version + 1, source: shared.source, modules: [] } }
        : method === 'issue_related' ? { beads: briefsFromSync(project.kgDir), meaning: [], current_issue: null, missing: [] } : {};
      void released.then(() => res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result })));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = join(g.kgDir, 'daemon.port');
  writeFileSync(port, String((server.address() as { port: number }).port));
  const mark = `${project.dbPath}.repair`;
  mkdirSync(dirname(mark), { recursive: true });
  const other = sleeper();
  const hold = (): void => {
    writeFileSync(mark, `${other.pid}\n${started(other.pid!)}\n`);
    released = sleep(17_000).then(() => { rmSync(mark, { force: true }); });
  };
  let asked = 0;   // calls for a bead that reach the daemon
  server.prependListener('request', (rq) => { let b = ''; rq.on('data', (x) => { b += x; }); rq.on('end', () => { if (b.includes('"issue_show"')) asked++; }); });
  /** A repair that ends only when the test says so: what waits for it never answers. */
  const holdOpen = (): (() => void) => {
    writeFileSync(mark, `${other.pid}\n${started(other.pid!)}\n`);
    let end = (): void => {};
    released = new Promise((r) => { end = () => { rmSync(mark, { force: true }); r(); }; });
    return end;
  };
  const run = (args: string[], input = ''): Promise<{ code: number | null; out: string; ms: number }> => {
    const t0 = Date.now();
    const c = spawn(process.execPath, [DIST_CLI, ...args], { cwd: g.root, env: { ...g.env, TMPDIR: join(dirname(g.root), 'tmp'), CLAUDE_CODE_SESSION_ID: 'ckpt-test-n' }, stdio: ['pipe', 'pipe', 'pipe'], timeout: 90_000 });
    endInput(c, input);
    let out = '';
    c.stdout.on('data', (x) => { out += x; });
    c.stderr.on('data', (x) => { out += x; });
    return new Promise((resolve) => c.on('close', (code) => resolve({ code, out, ms: Date.now() - t0 })));
  };
  const check = (command: string) => run(['pr', 'gate', '--hook'], JSON.stringify({ tool_name: 'Bash', cwd: g.root, session_id: 'ckpt-test-n', tool_input: { command } }));
  try {
    hold();
    const [links, commit] = await Promise.all([run(['links', g.beadRef]), check('git commit -m x')]);
    assert(links.code === 0 && !links.out.includes('daemon not running') && links.ms >= 15_000, 'E-32: kg links during a repair held for 17 s prints its answer and exits 0', `code ${links.code}, ${links.ms} ms, ${links.out.slice(-300)}`);
    assert(commit.code !== null && commit.ms < 10_000, 'E-32: the check of a git commit during the repair ends within its limit', `code ${commit.code}, ${commit.ms} ms, ${commit.out.slice(-200)}`);
    await released;
    let end = holdOpen();
    const push = await check('git push -o merge_request.create');
    assert(asked >= 1 && push.code !== null && existsSync(mark) && !push.out.includes('not gated'), 'E-32: the commit check of a git push during a repair answers without waiting for its end, with the shared copy', `asked ${asked}, code ${push.code}, ${push.ms} ms, ${push.out.slice(-300)}`);
    end();

    // E-30 with a packet on the branch: kg prime reads the bead too, and keeps its own limits
    end = holdOpen();
    const prime = await run(['prime'], JSON.stringify({ session_id: 'ckpt-test-n', source: 'startup' }));
    const still = existsSync(mark);
    end();
    assert(prime.code === 0 && still && prime.out.includes('Packet:'), 'E-30: kg prime on a branch with a packet, during a repair, ends within its limits with the bead from the shared folder', `code ${prime.code}, ${prime.ms} ms, open ${still}, ${prime.out.slice(-300)}`);

    hold();
    const refresh = await run(['change', 'bead', 'refresh']);
    await released;
    const now = await readBeadFromDaemon(project, g.beadRef, 'ckpt-test-n');
    assert(!!now && now.contentSha256 !== shared.contentSha256 && readFileSync(join(g.dir, 'packet.json'), 'utf-8').includes(now.contentSha256) && refresh.ms >= 15_000, 'E-32: kg change bead refresh during the repair takes the newer text', `code ${refresh.code}, ${refresh.ms} ms, ${refresh.out.slice(-300)}`);

    // a bead with no copy in the shared folder: the commit check says what it says with no daemon
    for (const f of readdirSync(join(g.kgDir, 'sync', 'chunks'))) {
      const file = join(g.kgDir, 'sync', 'chunks', f);
      if (readFileSync(file, 'utf-8').includes(g.beadRef)) rmSync(file);
    }
    rmSync(port);
    const without = await check('git push -o merge_request.create');
    writeFileSync(port, String((server.address() as { port: number }).port));
    end = holdOpen();
    const during = await check('git push -o merge_request.create');
    const open = existsSync(mark);
    end();
    assert(open && during.code === without.code && during.out === without.out, 'E-32: for a bead with no shared copy the commit check gives the lines and the exit code it gives with no daemon', `open ${open}, ${during.code}/${without.code}, ${during.ms} ms, DIFF ${diffLines(without.out, during.out)}`);
  } finally {
    other.kill('SIGKILL');
    server.closeAllConnections();
    server.close();
    g.cleanup();
  }
}

const diffLines = (a: string, b: string): string => {
  const x = a.split('\n'), y = b.split('\n');
  return `only without: ${x.filter((l) => !y.includes(l)).join(' / ').slice(0, 200)} ; only during: ${y.filter((l) => !x.includes(l)).join(' / ').slice(0, 200)}`;
};

const BY_NAME: Record<string, () => Promise<void>> = { K: partK, L: partL, M: partM, N: partN, A: partA, B: partB, C: partC, D: partD, E: partE, F: partF, G: partG, H: partH, I: partI, J: partJ };

/** Runs each part in a process of its own, 3 at a time. */
async function all(parts: string[]): Promise<number> {
  const queue = [...parts];
  let bad = 0;
  const one = (part: string) => new Promise<void>((resolve) => {
    const c = spawn(process.execPath, ['--import', import.meta.resolve('tsx'), SELF, part], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    c.stdout.on('data', (d) => { out += d; });
    c.stderr.on('data', (d) => { out += d; });
    c.on('close', (code) => { process.stderr.write(out); if (code !== 0) { bad++; process.stderr.write(`  part ${part} ended with ${code}\n`); } resolve(); });
  });
  await Promise.all(Array.from({ length: 3 }, async () => { while (queue.length) await one(queue.shift()!); }));
  return bad;
}

const args = process.argv.slice(2);
let code = 0;
if (args[0] === 'killed-at') await killedAt(args[1], args[2]);
else if (args[0] === 'killed-update') await killedUpdate(args[1]);
else if (args[0] === 'killed-repair') await killedRepair(args[1]);
else if (args[0] === 'second') await second(args[1]);
else if (args.length === 1 && BY_NAME[args[0]]) {
  process.stderr.write(`\n📋 Part ${args[0]}\n`);
  try { await BY_NAME[args[0]](); }
  catch (e) { assert(false, `Part ${args[0]} ran to its end`, e instanceof Error ? e.stack : String(e)); }
  process.stderr.write(`📊 Part ${args[0]}: ${passed} passed, ${failed} failed\n`);
  code = failed > 0 ? 1 : 0;
} else {
  const t0 = Date.now();
  const bad = await all(args.length ? args : PARTS);
  process.stderr.write(`\n📊 ${bad} part(s) failed, ${Math.round((Date.now() - t0) / 1000)} s\n`);
  code = bad > 0 ? 1 : 0;
}
if (root) rmSync(root, { recursive: true, force: true });
process.exit(code);
