#!/usr/bin/env npx tsx
/**
 * kg compact (dogfood 10 item 56, bead knowle-fe7z0tg): the database file gives back the space that chunk rewrites left,
 * with every row kept. Needs `npm run build` (the daemon and the CLI run from dist/). Real kuzu, temp HOME, temp projects,
 * temp daemons with the fake Ollama; nothing reads or writes ~/.knowledge-graph or the owner's daemon. Every database that is
 * compacted is a temp one.
 *   R-8   a project whose database grew by 60 rewrites, with session state, an attachment and a link: `kg compact` (no
 *         registered client) shrinks the file, keeps `knowledge.before-compact`, and a new daemon answers the same
 *   R-9   a registered client: not compacted, exit 1, no mark, the file untouched
 *   R-10  compactDatabase with a counter that reports one row less for the new file keeps the old file (same inode)
 *   R-11  the compaction mark: no daemon starts under a live mark (CLI, MCP client, the daemon itself), a dead mark is
 *         cleaned, a Claude Code server part stays up and answers after the mark goes
 *   E-8 no database file, E-9 a second compaction, E-10 leftovers of an interrupted run, E-13 SurrealDB
 *   small-faults (knowle-jnl3vog): R-7 a database whose old vector index finds nothing; R-2 (c)(d) the number of a live process
 *         and no address file
 * Run: npx tsx scripts/compact-test.ts
 */
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { fileURLToPath } from 'url';
import { startTempDaemon } from './fixtures/pr-daemon.js';
import { startFakeOllama } from './fake-ollama.js';
import { endInput } from './fixtures/child-input.js';
import { createStorage } from '../src/storage/interface.js';
import { KuzuStorage } from '../src/storage/kuzu.js';
import { EMBEDDING_DIMENSIONS } from '../src/types.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const REPO = join(fileURLToPath(import.meta.url), '..', '..');
const CLI = join(REPO, 'dist', 'cli.js');
const root = realpathSync(mkdtempSync(join(tmpdir(), 'kg-compact-')));
process.env.HOME = join(root, 'home');
process.env.TMPDIR = join(root, 'tmp'); // hook and CLI children write their marks folder (claude-kg-hooks-<uid>) under TMPDIR: inside this test's folder
mkdirSync(process.env.TMPDIR, { recursive: true });
process.env.KG_SESSIONS_DIR = join(root, 'sessions');
delete process.env.CLAUDE_PROJECT_DIR;
delete process.env.CLAUDE_CODE_SESSION_ID;
mkdirSync(process.env.HOME, { recursive: true });
const fake = await startFakeOllama();
process.env.OLLAMA_URL = fake.url;   // the CLI children and the daemons they start use the fake embedder

const MARK_LINE = /kg compact is rebuilding the database \(started \d\d:\d\d:\d\d\); call again when it ends/;

function mkProject(name: string): { proj: string; kgDir: string; db: string } {
  const proj = join(root, name);
  const kgDir = join(proj, '.knowledge-graph');
  mkdirSync(join(kgDir, 'sync', 'chunks'), { recursive: true });
  writeFileSync(join(kgDir, 'config.json'), JSON.stringify({ version: 2, project_id: name, project_name: name, created_at: '2026-12-23T00:00:00Z', daemon: { port_range_start: 0, idle_timeout_ms: 600_000 }, overrides: {} }, null, 2) + '\n');
  return { proj, kgDir, db: join(kgDir, 'data', 'knowledge') };
}
function cli(cwd: string, args: string[], extraEnv: Record<string, string> = {}, stdin = ''): Promise<{ code: number | null; out: string }> {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, [CLI, ...args], { cwd, env: { ...process.env, ...extraEnv } });
    let out = '';
    c.stdout.on('data', (d) => { out += d; });
    c.stderr.on('data', (d) => { out += d; });
    c.on('close', (code) => resolve({ code, out }));
    endInput(c, stdin);
  });
}
const size = (p: string): number => (existsSync(p) ? statSync(p).size : 0);
const dead = (): number => { const r = spawnSync(process.execPath, ['-e', '0']); return r.pid ?? 999999; };   // a pid that no longer exists
const SESSION = { CLAUDE_CODE_SESSION_ID: 'compact-test-cli' };   // `kg list` wants a session id; a call without a pid registers no client
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

/** A temp database with a few chunks and no daemon, for the cases that do not need one. */
async function plainDatabase(db: string): Promise<void> {
  const st = await createStorage('kuzu', db);
  try {
    for (let i = 1; i <= 3; i++) {
      const v = new Array(EMBEDDING_DIMENSIONS).fill(0).map((_, k) => (k === i ? 1 : 0));
      await st.createChunk({ id: `c${i}`, sync_id: `s${i}`, content: `chunk ${i}`, summary: `chunk ${i}`, embedding: v, source: '', category: 'fact', domain: 'compact', importance: 'medium', layer: 'core-knowledge', keywords: ['compact'], entities: [], tags: [], version: 1, confidence: 0.5, validation_count: 0, refutation_count: 0, last_validated_at: '', lifecycle: 'active', access_count: 0 } as any);
    }
  } finally { await st.close(); }
}

async function r8(): Promise<void> {
  console.error('\n📋 R-8: a grown database is rebuilt small and nothing is lost');
  const { proj, kgDir, db } = mkProject('r8');
  let d = await startTempDaemon(proj, {}, { client: false });
  const rpc = (m: string, p: Record<string, unknown> = {}) => d.rpc(m, p) as Promise<any>;
  try {
    const a = (await rpc('issue_create', { title: 'Compaction bead A', description: 'first text' })).issue_ref as string;
    const b = (await rpc('issue_create', { title: 'Compaction bead B', description: 'other text' })).issue_ref as string;
    const stored = await rpc('knowledge_store', { content: 'the compaction keeps the vector searchable', metadata: { summary: 'Vector kept', keywords: ['compact'], domain: 'compact', category: 'fact', importance: 'medium' } });
    for (let i = 1; i <= 60; i++) await rpc('issue_update', { issue_ref: a, description: `text rewrite number ${i}` });
    await rpc('issue_relate', { issue_ref: a, other_ref: b, relation: 'related', note: 'compact test', by: 'Kiet' });
    await rpc('state_set_context', { focus: 'compact focus', current_issue: a });
    await rpc('state_task_upsert', { title: 'compact task' });
    const png = join(root, 'shot.png');
    writeFileSync(png, PNG);
    await rpc('attachment_add', { source: png, issue_ref: a });
    const view = async () => JSON.stringify({
      list: await rpc('knowledge_list', { limit: 500 }),
      a: (await rpc('issue_show', { issue_ref: a })).issue,
      related: await rpc('issue_related', { issue_ref: a, with_meaning: false }),
      ctx: await rpc('state_get_context', {}),
      tasks: await rpc('state_task_list', {}),
      att: await rpc('attachment_list', { issue_ref: a }),
    });
    const before = await view();
    await d.stop();
    const oldBytes = size(db);
    const r = await cli(proj, ['compact']);
    assert(r.code === 0, 'R-8: kg compact exits 0', `${r.code}\n${r.out}`);
    assert(/\d+(\.\d+)? MB -> \d+(\.\d+)? MB, backup knowledge\.before-compact \(\d+ tables, every row count equal\)/.test(r.out), 'R-8: it prints the before and after sizes and the backup', r.out);
    assert(size(db) > 0 && size(db) < oldBytes, 'R-8: the database file is smaller', `${oldBytes} -> ${size(db)}`);
    assert(existsSync(`${db}.before-compact`) && size(`${db}.before-compact`) === oldBytes, 'R-8: knowledge.before-compact holds the old file', String(size(`${db}.before-compact`)));
    assert(!existsSync(join(kgDir, 'compact.lock')) && !existsSync(`${db}.compact-new`) && !existsSync(join(kgDir, 'data', 'compact-export')), 'R-8: no mark, no new file, no export folder is left');
    d = await startTempDaemon(proj, {}, { client: true });
    const after = await view();
    assert(after === before, 'R-8: a new daemon answers the same: chunk list, bead, links, session context, task, attachment', `before ${before.length} chars, after ${after.length} chars`);
    const q = await rpc('knowledge_query', { query: 'the compaction keeps the vector searchable' });
    assert(q.chunks?.[0]?.id === stored.id, 'R-8: vector search still returns the stored chunk first', JSON.stringify(q).slice(0, 300));
  } finally { await d.stop(); }
}

async function r9(): Promise<void> {
  console.error('\n📋 R-9: a registered client stops the compaction');
  const { proj, kgDir, db } = mkProject('r9');
  const d = await startTempDaemon(proj, {}, { client: true });
  try {
    await d.rpc('issue_create', { title: 'a bead', description: 'text' });
    const before = `${statSync(db).mtimeMs}:${size(db)}`;
    const r = await cli(proj, ['compact']);
    assert(r.code === 1 && r.out.includes('not compacted: 1 Claude Code session(s) use the daemon'), 'R-9: the not-compacted line and exit 1', `${r.code}\n${r.out}`);
    assert(!existsSync(join(kgDir, 'compact.lock')), 'R-9: no mark is left');
    assert(`${statSync(db).mtimeMs}:${size(db)}` === before, 'R-9: the database file is untouched');
    assert(!!(await fetch(`${d.url}/health`).then((x) => x.json()).catch(() => null)), 'R-9: the daemon is still up');
  } finally { await d.stop(); }
}

async function r10(): Promise<void> {
  console.error('\n📋 R-10: a row count that differs keeps the old file');
  const { kgDir, db } = mkProject('r10');
  await plainDatabase(db);
  const mod = await import('../src/storage/compact.js').catch(() => null);
  if (!mod) { assert(false, 'R-10: src/storage/compact.js exists'); return; }
  const ino = statSync(db).ino;
  const bytes = size(db);
  const res = await mod.compactDatabase(db, { countRows: async (conn: any, which: 'old' | 'new') => {
    const counts = await mod.countTableRows(conn);
    if (which === 'new') counts.Chunk = (counts.Chunk ?? 0) - 1;
    return counts;
  } });
  assert(!res.ok && /^not compacted: Chunk has 3 rows in the old file and 2 in the new file/.test(res.reason ?? ''), 'R-10: the reason names the table and both counts', JSON.stringify(res));
  assert(statSync(db).ino === ino && size(db) > 0, 'R-10: the database path still names the old file (same inode)', `${ino} -> ${statSync(db).ino}`);
  assert(!existsSync(`${db}.compact-new`) && !existsSync(`${db}.compact-new.wal`) && !existsSync(join(kgDir, 'data', 'compact-export')), 'R-10: no new file and no export folder are left');
  const counts = await (async () => {
    const st = await createStorage('kuzu', db);
    try { return (await st.listChunks({}, 100)).length; } finally { await st.close(); }
  })();
  assert(counts === 3 && size(db) > 0 && bytes > 0, 'R-10: the three chunks are all still there', String(counts));
}

async function r11(): Promise<void> {
  console.error('\n📋 R-11: no daemon starts under the compaction mark');
  const { proj, kgDir, db } = mkProject('r11');
  await plainDatabase(db);
  const mark = join(kgDir, 'compact.lock');
  writeFileSync(mark, JSON.stringify({ pid: process.pid, started_at: new Date().toISOString() }));
  const list = await cli(proj, ['list'], SESSION);
  assert(list.code !== 0 && MARK_LINE.test(list.out), 'R-11: kg list fails with the compaction line', `${list.code}\n${list.out}`);
  assert(!existsSync(join(kgDir, 'daemon.port')), 'R-11: no daemon.port appears');
  // BR-8: a hook starts no daemon and says why under the mark (kg context is the hook that asks the daemon)
  const prompt = JSON.stringify({ prompt: 'please explain how the compaction mark works', session_id: 'compact-test-hook' });
  const hook = await cli(proj, ['context'], SESSION, prompt);
  assert(hook.code === 0 && MARK_LINE.test(hook.out) && !existsSync(join(kgDir, 'daemon.port')), 'R-11: the kg context hook prints the compaction line and starts no daemon', `${hook.code}\n${hook.out}`);
  const { ensureDaemon } = await import('../dist/daemon-manager.js');
  const { loadConfig } = await import('../dist/config.js');
  const info: any = { projectId: 'r11', projectName: 'r11', projectDir: proj, workDir: proj, kgDir, dbPath: db, configPath: join(kgDir, 'config.json'), daemonPortFile: join(kgDir, 'daemon.port'), daemonPidFile: join(kgDir, 'daemon.pid'), config: JSON.parse(readFileSync(join(kgDir, 'config.json'), 'utf-8')) };
  let thrown = '';
  try { await ensureDaemon(info, loadConfig()); } catch (e) { thrown = (e as Error).message; }
  assert(MARK_LINE.test(thrown), 'R-11: the MCP client\'s ensureDaemon throws the same line', thrown);
  const direct = spawnSync(process.execPath, [join(REPO, 'dist', 'daemon.js')], { env: { ...process.env, KG_DAEMON_CONFIG: JSON.stringify({ ...loadConfig(), db: { path: db } }), KG_PROJECT_DIR: kgDir, KG_PROJECT_ID: 'r11', KG_IDLE_TIMEOUT_MS: '5000', KG_PORT_RANGE_START: '0' }, encoding: 'utf-8', timeout: 60_000 });
  const log = existsSync(join(kgDir, 'logs', 'daemon.log')) ? readFileSync(join(kgDir, 'logs', 'daemon.log'), 'utf-8') : '';
  assert(direct.status === 1 && (MARK_LINE.test(log) || MARK_LINE.test(`${direct.stdout}${direct.stderr}`)), 'R-11: a daemon started directly exits 1 with the line in its log', `exit ${direct.status}\n${direct.stderr}\n${log.slice(-300)}`);
  assert(!existsSync(join(kgDir, 'daemon.port')), 'R-11: and wrote no daemon.port');

  // E-9: a second kg compact while one runs
  const second = await cli(proj, ['compact']);
  assert(second.code === 1 && MARK_LINE.test(second.out), 'E-9: a second kg compact stops with the compaction line and exit 1', `${second.code}\n${second.out}`);
  assert(existsSync(mark), 'E-9: the first compaction\'s mark is left alone');

  // the Claude Code server part, started under the live mark
  const env = { ...process.env, KG_MCP_RELAY_PROTOCOL: '1', KG_MCP_HOST_PID: String(process.pid), CLAUDE_CODE_SESSION_ID: 'compact-test-session' } as NodeJS.ProcessEnv;
  const part: ChildProcessWithoutNullStreams = spawn(process.execPath, [CLI, 'serve'], { cwd: proj, env, stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = '';
  part.stdout.on('data', (x) => { buf += x.toString(); });
  const msgs = () => buf.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  const send = (o: unknown) => part.stdin.write(`${JSON.stringify(o)}\n`);
  const waitFor = async (cond: () => boolean, ms = 60_000): Promise<boolean> => { const end = Date.now() + ms; while (Date.now() < end) { if (cond()) return true; await sleep(100); } return cond(); };
  let exited = false;
  part.on('exit', () => { exited = true; });
  try {
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 't', version: '0' } } });
    assert(await waitFor(() => msgs().some((m) => m.id === 1)), 'R-11: the server part answers initialize under a live mark', `${buf}`);
    send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'issue_list', arguments: {} } });
    await waitFor(() => msgs().some((m) => m.id === 2));
    const first = JSON.stringify(msgs().find((m) => m.id === 2));
    assert(!exited && MARK_LINE.test(first.replace(/\\"/g, '"')), 'R-11: it stays up; the first tools/call fails with the compaction line', first.slice(0, 400));
    rmSync(mark);
    send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'issue_list', arguments: {} } });
    await waitFor(() => msgs().some((m) => m.id === 3));
    const next = msgs().find((m) => m.id === 3);
    assert(!!next?.result && !next.result.isError, 'R-11: after the mark is removed its next call is answered', JSON.stringify(next).slice(0, 400));
    const compactNow = await cli(proj, ['compact']);
    assert(compactNow.code === 1 && compactNow.out.includes('not compacted: 1 Claude Code session(s)'), 'R-11: the daemon counts that session (a following kg compact refuses)', `${compactNow.code}\n${compactNow.out}`);
  } finally {
    part.kill('SIGTERM');
    await sleep(500);
    await cli(proj, ['stop']);
  }

  // a mark with a dead pid is cleaned and kg list works
  writeFileSync(mark, JSON.stringify({ pid: dead(), started_at: new Date().toISOString() }));
  const ok = await cli(proj, ['list'], SESSION);
  assert(ok.code === 0 && !existsSync(mark), 'R-11: a mark with a dead pid: kg list works and the mark is gone', `${ok.code}\n${ok.out}`);
  const quiet = await cli(proj, ['context'], SESSION, JSON.stringify({ prompt: 'please explain how the compaction mark works', session_id: 'compact-test-hook' }));
  assert(!MARK_LINE.test(quiet.out), 'R-11: with no mark the hook says nothing about a compaction', quiet.out);
  await cli(proj, ['stop']);
}

async function e8e10e13(): Promise<void> {
  console.error('\n📋 E-8, E-10, E-13: no database, leftovers, SurrealDB');
  const none = mkProject('e8');
  const r8 = await cli(none.proj, ['compact']);
  assert(r8.code === 0 && r8.out.includes('nothing to compact: no database file') && !existsSync(join(none.kgDir, 'compact.lock')), 'E-8: no database file: nothing to compact, exit 0, no mark', `${r8.code}\n${r8.out}`);

  const left = mkProject('e10');
  await plainDatabase(left.db);
  mkdirSync(join(left.kgDir, 'data', 'compact-export'), { recursive: true });
  writeFileSync(join(left.kgDir, 'data', 'compact-export', 'junk.parquet'), 'junk');
  writeFileSync(`${left.db}.compact-new`, 'junk from an interrupted run');
  writeFileSync(`${left.db}.compact-new.wal`, 'junk');
  const r10 = await cli(left.proj, ['compact']);
  assert(r10.code === 0 && /MB -> .* MB, backup/.test(r10.out), 'E-10: kg compact succeeds over the leftovers of an interrupted run', `${r10.code}\n${r10.out}`);
  assert(!existsSync(`${left.db}.compact-new`) && !existsSync(`${left.db}.compact-new.wal`) && !existsSync(join(left.kgDir, 'data', 'compact-export')), 'E-10: the leftovers are gone');
  const st = await createStorage('kuzu', left.db);
  try { assert((await st.listChunks({}, 100)).length === 3, 'E-10: the compacted database holds its three chunks'); } finally { await st.close(); }

  const sur = mkProject('e13');
  const r13 = await cli(sur.proj, ['compact', '--storage', 'surreal']);
  assert(r13.code === 1 && r13.out.includes('kg compact supports the kuzu backend only') && !existsSync(join(sur.kgDir, 'compact.lock')), 'E-13: SurrealDB: the kuzu-only line, exit 1, no mark', `${r13.code}\n${r13.out}`);
}

/** A fixed pseudo-random vector for each seed. */
function vec(seed: number): number[] {
  let x = seed * 7919 + 1;
  return Array.from({ length: EMBEDDING_DIMENSIONS }, () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648 - 0.5; });
}

async function r7(): Promise<void> {
  console.error('\n📋 R-7: a database whose old vector index finds nothing');
  const { proj, db } = mkProject('r7dead');
  const open = async (): Promise<any> => { const s = new KuzuStorage(db); await s.initialize(); return s; };
  const ask = async (s: any, emb: number[]): Promise<unknown[]> => s.queryParams("CALL QUERY_VECTOR_INDEX('Chunk', 'chunk_embedding_idx', $emb, 50) RETURN node.id AS id", { emb });
  const notes = async (s: any): Promise<string> => JSON.stringify((await s.query('MATCH (c:Chunk) RETURN c.id AS id, c.content AS content, c.embedding AS e')).sort((a: any, b: any) => a.id.localeCompare(b.id)));
  const found = async (s: any, id: string, emb: number[]): Promise<boolean> => {
    const hits = await s.vectorSearch(emb, 50);
    return hits.length === 3 && hits[0].chunk.id === id;
  };
  const vectors = new Map<string, number[]>();
  let st = await open();
  let before = '';
  let dead = false;
  try {
    await st.query("CALL CREATE_VECTOR_INDEX('Chunk', 'chunk_embedding_idx', 'embedding', metric := 'cosine')");
    for (let i = 0; i < 3; i++) {
      vectors.set(`n${i}`, vec(i));
      await st.createChunk({ id: `n${i}`, sync_id: `sn${i}`, content: `note ${i}`, summary: `note ${i}`, embedding: vec(i), source: '', category: 'fact', domain: 'compact', importance: 'medium', layer: 'core-knowledge', keywords: ['compact'], entities: [], tags: [], version: 1, confidence: 0.5, validation_count: 0, refutation_count: 0, last_validated_at: '', lifecycle: 'active', access_count: 0 });
    }
    for (let u = 0; u < 300 && !dead; u++) {
      const id = `n${u % 3}`;
      vectors.set(id, vec(1000 + u));
      await st.updateChunk(id, { embedding: vec(1000 + u) });
      dead = (await ask(st, vec(1000 + u))).length === 0;
    }
    before = await notes(st);
  } finally { await st.close(); }
  assert(dead, 'R-7: the made database holds a vector index for which QUERY_VECTOR_INDEX returns no row');
  const r = await cli(proj, ['compact']);
  assert(r.code === 0 && r.out.includes('every row count equal'), 'R-7: kg compact exits 0 with every row count equal', `${r.code}\n${r.out}`);
  st = await open();
  try {
    assert(await notes(st) === before, 'R-7: the ids, texts and vectors of the notes are the same before and after');
    const lost: string[] = [];
    for (const [id, emb] of vectors) if (!(await found(st, id, emb))) lost.push(id);
    assert(lost.length === 0, 'R-7: vectorSearch returns each note, the asked one first', lost.join(' '));
    await st.updateChunk('n1', { embedding: vec(5000) });
    assert(await found(st, 'n1', vec(5000)), 'R-7: after one more replaced vector it finds that note first');
  } finally { await st.close(); }
}

/** R-2 (c)(d): the number of a live process in daemon.pid and no daemon.port. */
async function numberWithoutAddress(): Promise<void> {
  console.error('\n📋 R-2: kg compact with a process number and no address file');
  const make = async (name: string) => {
    const p = mkProject(name);
    await plainDatabase(p.db);
    const sleeper = spawn('sleep', ['300'], { stdio: 'ignore' });
    writeFileSync(join(p.kgDir, 'daemon.pid'), String(sleeper.pid));
    return { ...p, sleeper, before: `${statSync(p.db).mtimeMs}:${size(p.db)}` };
  };
  const stays = await make('r2c');
  const ends = await make('r2d');
  const watcher = setInterval(() => { if (existsSync(join(ends.kgDir, 'compact.lock'))) ends.sleeper.kill('SIGKILL'); }, 5);
  try {
    const [c, d] = await Promise.all([cli(stays.proj, ['compact']), cli(ends.proj, ['compact'])]);
    assert(c.code === 1 && c.out.includes('not compacted: the daemon did not stop') && `${statSync(stays.db).mtimeMs}:${size(stays.db)}` === stays.before, 'R-2 (c): a process that outlives the wait: not compacted, exit 1, the database file as it was', `${c.code}\n${c.out}`);
    assert(d.code === 0 && d.out.includes('every row count equal'), 'R-2 (d): a process that ends while the command waits: compacted, exit 0', `${d.code}\n${d.out}`);
  } finally {
    clearInterval(watcher);
    stays.sleeper.kill('SIGKILL');
    ends.sleeper.kill('SIGKILL');
  }
}

try {
  await r7();
  await numberWithoutAddress();
  await r8();
  await r9();
  await r10();
  await r11();
  await e8e10e13();
} catch (e) {
  console.error(`  💥 ${e instanceof Error ? e.stack : e}`);
  failed++;
} finally {
  await fake.close();
  rmSync(root, { recursive: true, force: true });
}
console.error(`\n📊 Results: ${passed} passed, ${failed} failed\n`);
process.exit(failed > 0 ? 1 : 0);
