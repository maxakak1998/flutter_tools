#!/usr/bin/env npx tsx
/**
 * "importing N of M" (bead knowle-jbmt52z), the in-process parts. Source via tsx, temp KuzuDB, fake embedders, no Ollama,
 * no daemon (the daemon side is scripts/import-progress-daemon-test.ts).
 *   A  importingLine, isImportingMessage, startupAnswer, isLongImport (src/import-progress.ts)
 *   B  importAll counts the chunks to compute and reports progress (onProgress); the result is unchanged
 *   C  the client: classifyError, callWithRevive, rpcCall + wrapError give the `importing` envelope
 * Run one part: npx tsx scripts/import-progress-test.ts B
 */
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, realpathSync } from 'fs';
import { createServer } from 'http';
import { join } from 'path';
import { tmpdir } from 'os';
import { createStorage, type IStorage } from '../src/storage/interface.js';
import { EMBEDDING_DIMENSIONS } from '../src/types.js';
import { exportAll } from '../src/sync/export.js';
import { importAll } from '../src/sync/import.js';
import { stableStringify, computeContentHash } from '../src/sync/format.js';
import { STEP_TAG } from '../src/tools/step-ref.js';
import { classifyError, callWithRevive, rpcCall, wrapError, DaemonUnreachableError } from '../src/client.js';
import { importingLine, isImportingMessage, startupAnswer, isLongImport, LONG_IMPORT_MIN_CHUNKS } from '../src/import-progress.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const only = process.argv[2];
const ZERO = new Array(EMBEDDING_DIMENSIONS).fill(0);
const TAIL = 'Every KG tool answers when the import is done; call again then.';

// ---------------------------------------------------------------- Part A
function partA(): void {
  console.error('\n📋 Part A: the line');
  const now = 1_000_000_000_000;
  assert(importingLine({ phase: 'importing', done: 0, total: 3102 }, now) === `KG is importing 0 of 3102 chunks. ${TAIL}`, 'done 0: no time part', importingLine({ phase: 'importing', done: 0, total: 3102 }, now));
  // 412 of 3102 after 120 s: 120 / 412 * 2690 = 783 s = 13.05 min -> 14
  assert(importingLine({ phase: 'importing', done: 412, total: 3102, firstVectorAt: now - 120_000 }, now) === `KG is importing 412 of 3102 chunks (about 14 min left). ${TAIL}`, '412 of 3102 at 120 s: about 14 min left');
  // 40 of 300 after 12 s: 12 / 40 * 260 = 78 s -> 2
  assert(importingLine({ phase: 'importing', done: 40, total: 300, firstVectorAt: now - 12_000 }, now).includes('(about 2 min left)'), '40 of 300 at 12 s: about 2 min left');
  // one of two done after N s leaves N s
  const left = (s: number): string => importingLine({ phase: 'importing', done: 1, total: 2, firstVectorAt: now - s * 1000 }, now);
  assert(left(59).includes('(under 1 min left)'), '59 s left: under 1 min left', left(59));
  assert(left(60).includes('(about 1 min left)'), '60 s left: about 1 min left', left(60));
  assert(left(61).includes('(about 2 min left)'), '61 s left: about 2 min left', left(61));
  const linking = importingLine({ phase: 'linking', done: 300, total: 300 }, now);
  assert(linking === `KG is linking 300 imported chunks, the last step. ${TAIL}`, 'the linking phase has its own line', linking);
  assert(isImportingMessage(linking) && isImportingMessage(left(59)), 'isImportingMessage knows both lines');
  assert(!isImportingMessage('Storage is closing') && !isImportingMessage('The KG is importing'), 'isImportingMessage refuses other text');
  assert(startupAnswer(null, now) === null && startupAnswer(undefined, now) === null, 'startupAnswer: no progress, no answer');
  assert(startupAnswer({ phase: 'importing', done: 3, total: 19 }, now) === null, 'startupAnswer: total 19 is short');
  assert(startupAnswer({ phase: 'importing', done: 0, total: 20 }, now) === `KG is importing 0 of 20 chunks. ${TAIL}`, 'startupAnswer: total 20 answers with the line');
  assert(startupAnswer({ phase: 'linking', done: 30, total: 30 }, now) === `KG is linking 30 imported chunks, the last step. ${TAIL}`, 'startupAnswer: linking answers with the linking line');
  assert(LONG_IMPORT_MIN_CHUNKS === 20 && !isLongImport(19) && isLongImport(20), 'isLongImport: false at 19, true at 20');
}

// ---------------------------------------------------------------- Part B
function input(id: string): any {
  return {
    id, sync_id: `sync-${id}`, content: `content of ${id}`, summary: `summary ${id}`,
    embedding: ZERO, source: null, category: 'fact', domain: 'test', importance: 'medium',
    layer: 'core-knowledge', keywords: ['progress'], entities: [], tags: [], version: 1,
    confidence: 0.5, validation_count: 0, refutation_count: 0, last_validated_at: '',
    lifecycle: 'active', access_count: 0,
  };
}

type Event = { kind: 'progress'; phase: string; done: number; total: number } | { kind: 'embed' } | { kind: 'relink' };

/** 8 chunks exported and imported once; then c1..c3 get new text, 25 new files and one step-bead file arrive. */
async function scenario(withProgress: boolean): Promise<{ events: Event[]; result: unknown }> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'kg-progress-b-')));
  const syncDir = join(root, '.knowledge-graph', 'sync');
  mkdirSync(join(syncDir, 'chunks'), { recursive: true });
  const s: IStorage = await createStorage('kuzu', join(root, '.knowledge-graph', 'data', 'knowledge'));
  const events: Event[] = [];
  try {
    const plainLinker = { relinkChunk: async () => [] } as any;
    const plainEmbedder = { embed: async () => ZERO } as any;
    for (let i = 1; i <= 8; i++) await s.createChunk(input(`c${i}`));
    await exportAll(s, syncDir);
    await importAll(syncDir, s, plainEmbedder, plainLinker, {} as any);
    const path = (id: string) => join(syncDir, 'chunks', `${id}.json`);
    const base = JSON.parse(readFileSync(path('sync-c4'), 'utf-8'));
    for (const id of ['sync-c1', 'sync-c2', 'sync-c3']) {
      const f = JSON.parse(readFileSync(path(id), 'utf-8'));
      const text = `${f.content}, rewritten`;
      writeFileSync(path(id), stableStringify({ ...f, content: text, content_hash: computeContentHash(text), version: f.version + 1 }) + '\n');
    }
    for (let i = 1; i <= 25; i++) {
      const text = `brand new chunk ${i}`;
      writeFileSync(path(`sync-new-${i}`), stableStringify({ ...base, sync_id: `sync-new-${i}`, content: text, content_hash: computeContentHash(text), summary: `new ${i}` }) + '\n');
    }
    const stepText = 'a step bead of a packet';
    writeFileSync(path('sync-step-1'), stableStringify({ ...base, sync_id: 'sync-step-1', content: stepText, content_hash: computeContentHash(stepText), summary: 'step', tags: [STEP_TAG], issue_ref: 'knowle-step.T-1.1' }) + '\n');

    const embedder = { embed: async () => { events.push({ kind: 'embed' }); return ZERO; } } as any;
    const linker = { relinkChunk: async () => { events.push({ kind: 'relink' }); return []; } } as any;
    const opts = withProgress ? { onProgress: (p: { phase: string; done: number; total: number }) => { events.push({ kind: 'progress', phase: p.phase, done: p.done, total: p.total }); } } : {};
    const result = await importAll(syncDir, s, embedder, linker, {} as any, opts as any);
    return { events, result };
  } finally { await s.close(); rmSync(root, { recursive: true, force: true }); }
}

async function partB(): Promise<void> {
  console.error('\n📋 Part B: importAll counts and reports');
  const { events, result } = await scenario(true);
  const progress = events.filter((e): e is Extract<Event, { kind: 'progress' }> => e.kind === 'progress');
  const importing = progress.filter((p) => p.phase === 'importing');
  const linking = progress.filter((p) => p.phase === 'linking');
  assert(importing.length > 0 && importing[0].done === 0 && importing[0].total === 28, 'the first call: done 0 of 28 (25 new + 3 changed; 5 unchanged and the step bead are out)', JSON.stringify(importing[0]));
  assert(importing.every((p) => p.total === 28), 'the total never changes');
  assert(importing.length === 29 && importing.every((p, i) => p.done === i), 'done climbs 0..28, once per counted file', importing.map((p) => p.done).join(','));
  assert(linking.length === 1 && linking[0].total === 28, 'one linking call', JSON.stringify(linking));
  const iLink = events.findIndex((e) => e.kind === 'progress' && e.phase === 'linking');
  const iRelink = events.findIndex((e) => e.kind === 'relink');
  assert(iLink >= 0 && iRelink > iLink, 'the linking call comes before any relink', `linking at ${iLink}, first relink at ${iRelink}`);
  assert(events.filter((e) => e.kind === 'embed').length === 28, 'the embedder ran 28 times: the count is what the importer computes');
  const plain = await scenario(false);
  assert(JSON.stringify(plain.result) === JSON.stringify(result), 'without onProgress the ImportResult is the same', `${JSON.stringify(plain.result)} vs ${JSON.stringify(result)}`);
  assert(plain.events.every((e) => e.kind !== 'progress'), 'without onProgress nothing is reported');
}

// ---------------------------------------------------------------- Part C
async function partC(): Promise<void> {
  console.error('\n📋 Part C: the client envelope');
  const line = importingLine({ phase: 'importing', done: 7, total: 25, firstVectorAt: Date.now() - 7000 }, Date.now());
  const c = classifyError(new Error(line));
  assert(c.code === ('importing' as string) && c.retryable === true, 'classifyError: importing, retryable', JSON.stringify(c));
  assert(c.hint === 'The KG is importing; call again after the time the message names, or in a minute when it names none.', 'the hint is the Epic\'s', c.hint);
  assert(classifyError(new Error(importingLine({ phase: 'linking', done: 9, total: 9 }, 0))).code === ('importing' as string), 'the linking line classifies the same');
  let runs = 0; let revives = 0;
  try { await callWithRevive(async () => { runs++; throw new Error(line); }, async () => { revives++; }); } catch { /* expected */ }
  assert(runs === 1 && revives === 0, 'callWithRevive runs the call once and never revives', `runs=${runs} revives=${revives}`);
  runs = 0; revives = 0;
  await callWithRevive(async () => { runs++; if (runs === 1) throw new DaemonUnreachableError(new Error('x')); return 'ok'; }, async () => { revives++; });
  assert(revives === 1, 'an unreachable daemon still revives');

  let seen = 0;
  const server = createServer((req, res) => {
    seen++;
    req.resume();
    req.on('end', () => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ jsonrpc: '2.0', id: '1', error: { code: -32002, message: line } })); });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as { port: number }).port;
  try {
    let env: unknown = null;
    try { await rpcCall(`http://127.0.0.1:${port}`, 'knowledge_query', {}); } catch (e) { env = wrapError(e); }
    assert(JSON.stringify(env) === JSON.stringify({ ok: false, error: { code: 'importing', message: line, retryable: true, hint: 'The KG is importing; call again after the time the message names, or in a minute when it names none.' } }), 'rpcCall + wrapError: the full envelope', JSON.stringify(env));
    assert(seen === 1, 'the server saw one request (no retry)', `seen=${seen}`);
  } finally { server.closeAllConnections?.(); await new Promise<void>((r) => server.close(() => r())); }
}

async function main(): Promise<void> {
  console.error('🧪 Import progress test (in-process)');
  if (!only || only === 'A') partA();
  if (!only || only === 'B') await partB().catch((e) => { console.error(`  💥 ${e instanceof Error ? e.stack : e}`); failed++; });
  if (!only || only === 'C') await partC().catch((e) => { console.error(`  💥 ${e instanceof Error ? e.stack : e}`); failed++; });
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
