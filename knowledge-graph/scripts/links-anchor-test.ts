#!/usr/bin/env npx tsx

/**
 * KG links L1 (spec docs/superpowers/specs/2026-12-09-kg-links-design.md 6.3, 6.4, 11).
 * Source, temp KuzuDB, fake embeddings, no Ollama, no daemon.
 *
 *  1. autoLinkToIssue writes chunk -> bead RELATES_TO with auto_created 'false', the write succeeds,
 *     the edge is exported, and a second machine imports it
 *  2. knowledge_evolve of the chunk keeps the anchor edge (relink removes only auto edges)
 *  3. a closed bead gets no anchor edge (unchanged behaviour)
 */

import { copyFileSync, existsSync, linkSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'fs';
import { createHash, randomUUID } from 'crypto';
import { spawnSync } from 'child_process';
import { dirname, join, resolve } from 'path';
import { fileURLToPath } from 'url';
import { tmpdir } from 'os';
import { createStorage, type IStorage } from '../src/storage/interface.js';
import { EMBEDDING_DIMENSIONS, type GraphEdge } from '../src/types.js';
import { exportAll } from '../src/sync/export.js';
import * as importer from '../src/sync/import.js';
import { handleEvolve } from '../src/tools/evolve.js';
import { autoLinkToIssue } from '../src/tools/issue.js';
import { Linker } from '../src/engine/linker.js';
import { listBackfillCandidates, isInsideKgDir, parseKeptEdges } from './backfill-bead-edges.js';
import { startFakeOllama } from './fake-ollama.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = join(ROOT, 'scripts', 'backfill-bead-edges.ts');
let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ok   ${name}`); passed++; }
  else { console.error(`  FAIL ${name}${detail ? ` -- ${detail}` : ''}`); failed++; }
}

const ZERO = new Array(EMBEDDING_DIMENSIONS).fill(0);
const embedder = { embed: async () => ZERO } as any;
/** The REAL relinkChunk (deleteAutoRelations, then autoLink) with autoLink stubbed: no vectors needed. */
function makeLinker(storage: IStorage): Linker {
  const linker = new Linker(storage, embedder);
  (linker as any).autoLink = async () => [];
  return linker;
}

async function seedChunk(storage: IStorage, id: string, extra: Record<string, unknown> = {}): Promise<void> {
  await storage.createChunk({
    id, sync_id: `sync-${id}`, content: `content of ${id}`, summary: `summary ${id}`,
    embedding: ZERO, source: null, category: 'fact', domain: 'test', importance: 'medium',
    layer: 'core-knowledge', keywords: ['links'], entities: [], tags: [], version: 1,
    confidence: 0.5, validation_count: 0, refutation_count: 0, last_validated_at: '',
    lifecycle: 'active', access_count: 0, ...extra,
  } as any);
}

async function seedBead(storage: IStorage, id: string, ref: string, status: string, extra: Record<string, unknown> = {}): Promise<void> {
  await seedChunk(storage, id, {
    category: 'issue', issue_ref: ref, issue_status: status, issue_priority: 'medium', blocked_by: [], ...extra,
  });
}

async function relatesTo(storage: IStorage, from: string, to: string): Promise<GraphEdge[]> {
  return (await storage.getAllEdges()).filter((e) => e.from === from && e.to === to && e.relation === 'relates_to');
}

function edgeFiles(syncDir: string): Array<Record<string, string>> {
  const dir = join(syncDir, 'edges');
  return readdirSync(dir).map((f) => JSON.parse(readFileSync(join(dir, f), 'utf-8')));
}

async function withEnv(name: string, fn: (storage: IStorage, syncDir: string) => Promise<void>): Promise<void> {
  console.error(`\n[case] ${name}`);
  const dir = mkdtempSync(join(tmpdir(), 'kg-links-anchor-'));
  const syncDir = join(dir, 'sync');
  mkdirSync(syncDir, { recursive: true });
  const storage = await createStorage('kuzu', join(dir, 'data', 'knowledge'));
  try {
    await fn(storage, syncDir);
  } catch (e) {
    console.error(`  CRASH ${name}: ${e instanceof Error ? e.stack : e}`);
    failed++;
  } finally {
    await storage.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

const REF = 'kgt-aaaaaaa';

// ---------------------------------------------------------------- 1
async function anchorEdgeSyncs(storage: IStorage, syncDir: string): Promise<void> {
  await seedBead(storage, 'b1', REF, 'open');
  await seedChunk(storage, 'c1');

  const linked = await autoLinkToIssue(storage, 'c1', REF);
  assert(linked === 'b1', 'autoLinkToIssue returns the bead id (the write did not fail)', String(linked));
  const e = await relatesTo(storage, 'c1', 'b1');
  assert(e.length === 1, 'exactly one RELATES_TO edge chunk -> bead', `got ${e.length}`);
  assert(e.length === 1 && e[0].auto_created === false, 'the anchor edge is NOT auto-created', JSON.stringify(e));

  await exportAll(storage, syncDir);
  const files = edgeFiles(syncDir);
  assert(
    files.some((f) => f.from_sync_id === 'sync-c1' && f.to_sync_id === 'sync-b1' && f.relation === 'relates_to'),
    'the anchor edge has a sync file', JSON.stringify(files),
  );

  // A teammate's machine imports the sync folder into an empty database.
  const dirB = mkdtempSync(join(tmpdir(), 'kg-links-anchor-b-'));
  const storageB = await createStorage('kuzu', join(dirB, 'data', 'knowledge'));
  try {
    await importer.importAll(syncDir, storageB, embedder, makeLinker(storageB), {} as any);
    const b1 = await storageB.findChunkBySyncId('sync-b1');
    const c1 = await storageB.findChunkBySyncId('sync-c1');
    const eB = b1 && c1 ? await relatesTo(storageB, c1.id, b1.id) : [];
    assert(eB.length === 1 && eB[0].auto_created === false, 'a second machine imports the anchor edge as a manual edge', JSON.stringify(eB));
  } finally {
    await storageB.close();
    rmSync(dirB, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------- 2
async function anchorEdgeSurvivesEvolve(storage: IStorage): Promise<void> {
  await seedBead(storage, 'b1', REF, 'open');
  await seedChunk(storage, 'c1');
  await seedChunk(storage, 'c2');
  await autoLinkToIssue(storage, 'c1', REF);
  // Control: a similarity link, which relink MUST remove (proves relink really ran).
  await storage.createRelation('c1', 'c2', 'RELATES_TO', { auto_created: 'true' });

  await handleEvolve(storage, embedder, makeLinker(storage), 'c1', 'evolved content of c1', undefined, 'links-anchor-test');

  assert((await relatesTo(storage, 'c1', 'c2')).length === 0, 'control: evolve removed the auto-created similarity edge');
  assert((await relatesTo(storage, 'c1', 'b1')).length === 1, 'evolve keeps the anchor edge');
}

// ---------------------------------------------------------------- 3
async function closedBeadGetsNoEdge(storage: IStorage): Promise<void> {
  await seedBead(storage, 'b1', REF, 'closed');
  await seedChunk(storage, 'c1');
  const linked = await autoLinkToIssue(storage, 'c1', REF);
  assert(linked === null && (await relatesTo(storage, 'c1', 'b1')).length === 0, 'a closed bead gets no anchor edge');
}

// ---------------------------------------------------------------- 4
async function backfillSelection(storage: IStorage): Promise<void> {
  const T = (d: string) => `2026-${d}T00:00:00.000Z`;
  // Open bead B (created 10-01), closed bead C (created 10-01, last write 10-10), open bead D (10-05).
  await seedBead(storage, 'B', 'kgt-bbbbbbb', 'open', { created_at: T('10-01'), updated_at: T('10-01') });
  await seedBead(storage, 'C', 'kgt-ccccccc', 'closed', { created_at: T('10-01'), updated_at: T('10-10') });
  await seedBead(storage, 'D', 'kgt-ddddddd', 'open', { created_at: T('10-05'), updated_at: T('10-05') });
  const at = (d: string) => ({ created_at: T(d), updated_at: T(d) });
  await seedChunk(storage, 'old', at('09-01'));          // older than B: a store-time / backward-scan link
  await seedChunk(storage, 'during', at('10-05'));       // written while B was open: LISTED
  await seedChunk(storage, 'inwin', at('10-05'));        // written while C was open: LISTED
  await seedChunk(storage, 'afterclose', at('10-20'));   // written after C's last write
  await seedChunk(storage, 'reverse', at('10-05'));      // bead -> chunk direction
  await seedChunk(storage, 'manual', at('10-05'));       // already a manual edge only
  await seedChunk(storage, 'dual', at('10-05'));         // auto edge + manual edge on the same pair
  await seedChunk(storage, 'oplayer', { ...at('10-05'), layer: 'operational' });
  const auto = { auto_created: 'true' };
  await storage.createRelation('old', 'B', 'RELATES_TO', auto);
  await storage.createRelation('during', 'B', 'RELATES_TO', auto);
  await storage.createRelation('inwin', 'C', 'RELATES_TO', auto);
  await storage.createRelation('afterclose', 'C', 'RELATES_TO', auto);
  await storage.createRelation('B', 'reverse', 'RELATES_TO', auto);
  await storage.createRelation('D', 'B', 'RELATES_TO', auto);   // bead-to-bead
  await storage.createRelation('manual', 'B', 'RELATES_TO', { auto_created: 'false' });
  await storage.createRelation('dual', 'B', 'RELATES_TO', auto);
  await storage.createRelation('dual', 'B', 'RELATES_TO', { auto_created: 'false' });
  await storage.createRelation('oplayer', 'B', 'RELATES_TO', auto);

  const rows = await listBackfillCandidates(storage);
  const got = rows.map((r) => `${r.chunkId}>${r.beadId}`).sort();
  assert(JSON.stringify(got) === JSON.stringify(['during>B', 'inwin>C']),
    'dry run lists only chunk -> bead auto edges written while the bead was open', JSON.stringify(got));
  const during = rows.find((r) => r.chunkId === 'during');
  assert(during?.beadRef === 'kgt-bbbbbbb' && during?.beadStatus === 'open', 'a row carries the bead ref and status', JSON.stringify(during));
}

// ---------------------------------------------------------------- 5
async function backfillGuards(): Promise<void> {
  assert(isInsideKgDir('/x/proj/.knowledge-graph/data/knowledge'), 'guard: a path inside .knowledge-graph is refused');
  assert(!isInsideKgDir('/tmp/kg-backfill/db/knowledge'), 'guard: a copy outside .knowledge-graph is accepted');
  const kept = parseKeptEdges('# chunk_id\tbead_id\tbead_ref\n\nc1\tb1\tkgt-1\topen\tx\ty\tfact\tsummary\n');
  assert(JSON.stringify(kept) === JSON.stringify([{ chunkId: 'c1', beadId: 'b1' }]), 'parser: comments and blank lines skipped', JSON.stringify(kept));
  let threw = false;
  try { parseKeptEdges('c1 b1 no-tabs\n'); } catch { threw = true; }
  assert(threw, 'parser: a malformed line is an error, not a silent skip');
}

// ---------------------------------------------------------------- 6
async function backfillAnyManualRelation(storage: IStorage): Promise<void> {
  const T = '2026-10-05T00:00:00.000Z';
  await seedBead(storage, 'B', 'kgt-bbbbbbb', 'open', { created_at: '2026-10-01T00:00:00.000Z', updated_at: '2026-10-01T00:00:00.000Z' });
  for (const id of ['plain', 'depends', 'reverse']) await seedChunk(storage, id, { created_at: T, updated_at: T });
  const auto = { auto_created: 'true' };
  for (const id of ['plain', 'depends', 'reverse']) await storage.createRelation(id, 'B', 'RELATES_TO', auto);
  await storage.createRelation('depends', 'B', 'DEPENDS_ON', { auto_created: 'false' }); // manual, other relation
  await storage.createRelation('B', 'reverse', 'REQUIRES', { auto_created: 'false' });   // manual, other relation, reverse
  const got = (await listBackfillCandidates(storage)).map((r) => r.chunkId).sort();
  assert(JSON.stringify(got) === JSON.stringify(['plain']),
    'a pair already linked manually with ANY relation is not listed', JSON.stringify(got));
}

// ---------------------------------------------------------------- 7
async function backfillWindowBoundaries(storage: IStorage): Promise<void> {
  const START = '2026-10-01T00:00:00.000Z';
  const END = '2026-10-10T00:00:00.000Z';
  const plus = (iso: string, ms: number) => new Date(Date.parse(iso) + ms).toISOString();
  await seedBead(storage, 'C', 'kgt-ccccccc', 'closed', { created_at: START, updated_at: END });
  const cases: Record<string, string> = {
    atStart: START, atEnd: END, beforeStart: plus(START, -1), afterEnd: plus(END, 1),
  };
  for (const [id, at] of Object.entries(cases)) {
    await seedChunk(storage, id, { created_at: at, updated_at: at });
    await storage.createRelation(id, 'C', 'RELATES_TO', { auto_created: 'true' });
  }
  const got = (await listBackfillCandidates(storage)).map((r) => r.chunkId).sort();
  assert(JSON.stringify(got) === JSON.stringify(['atEnd', 'atStart']),
    'window is inclusive: listed at the bead start and end, not 1 ms before the start or 1 ms after the end', JSON.stringify(got));
}

// ---------------------------------------------------------------- 8
function sha256(p: string): string { return createHash('sha256').update(readFileSync(p)).digest('hex'); }

function runDryRun(db: string, out: string): { status: number | null; stderr: string; stdout: string } {
  const r = spawnSync('npx', ['tsx', SCRIPT, '--db', db, '--out', out], { encoding: 'utf-8', cwd: ROOT });
  return { status: r.status, stderr: r.stderr, stdout: r.stdout };
}

async function backfillCliSafety(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'kg-links-cli-'));
  try {
    // Fixture database: the same shape as case 4 (one listed edge), closed cleanly.
    const fixture = join(dir, 'fixture', 'knowledge');
    const s = await createStorage('kuzu', fixture);
    const T = '2026-10-05T00:00:00.000Z';
    await seedBead(s, 'B', 'kgt-bbbbbbb', 'open', { created_at: '2026-10-01T00:00:00.000Z', updated_at: '2026-10-01T00:00:00.000Z' });
    await seedChunk(s, 'during', { created_at: T, updated_at: T });
    await seedChunk(s, 'old', { created_at: '2026-09-01T00:00:00.000Z', updated_at: '2026-09-01T00:00:00.000Z' });
    await s.createRelation('during', 'B', 'RELATES_TO', { auto_created: 'true' });
    await s.createRelation('old', 'B', 'RELATES_TO', { auto_created: 'true' });
    await s.close();

    // (1) a hardlink to the source: a dry run must leave the source bytes and mtime unchanged.
    const link = join(dir, 'link', 'knowledge');
    mkdirSync(dirname(link), { recursive: true });
    linkSync(fixture, link);
    const before = { sha: sha256(fixture), mtime: statSync(fixture).mtimeMs };
    const out1 = join(dir, 'out1.tsv');
    const r1 = runDryRun(link, out1);
    assert(r1.status === 0, 'dry run via a hardlink exits 0', `${r1.status} ${r1.stderr.slice(0, 300)}`);
    assert(sha256(fixture) === before.sha && statSync(fixture).mtimeMs === before.mtime,
      'dry run leaves the source file unchanged (sha256 and mtime)');

    // (3) the list is the same as the in-process list on this fixture.
    const rows = existsSync(out1) ? readFileSync(out1, 'utf-8').split('\n').filter((l) => l && !l.startsWith('#')) : [];
    assert(rows.length === 1 && rows[0].startsWith('during\tB\tkgt-bbbbbbb\topen'),
      'dry run still lists exactly the expected edge', JSON.stringify(rows));

    // (2) a .knowledge-graph segment typed in another case is refused (macOS is case-insensitive).
    const kgDir = join(dir, 'proj', '.knowledge-graph', 'data');
    mkdirSync(kgDir, { recursive: true });
    copyFileSync(fixture, join(kgDir, 'knowledge'));
    const typed = join(dir, 'proj', '.Knowledge-Graph', 'data', 'knowledge');
    // Only a case-insensitive volume resolves the typed path to the real file; on a case-sensitive one (Linux) it is a missing
    // path, which the script rejects as ENOENT before the guard, so only the segment match below applies there.
    if (existsSync(typed)) {
      const r2 = runDryRun(typed, join(dir, 'out2.tsv'));
      assert(r2.status === 2 && /Refusing/.test(r2.stderr), 'a path with .Knowledge-Graph typed in another case is refused', `${r2.status} ${r2.stderr.slice(0, 300)}`);
    }
    assert(isInsideKgDir('/x/proj/.Knowledge-Graph/data/knowledge'), 'guard: the segment match ignores case');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------- 9 (W1): through a temp dist daemon + fake Ollama
async function daemonW1(): Promise<void> {
  console.error('\n[case] 9: W1 daemon routes (dist daemon, fake Ollama)');
  if (!existsSync(join(ROOT, 'dist', 'daemon.js'))) { assert(false, 'dist/ is built (npm run build under the lock)'); return; }
  const { ensureDaemon } = await import('../dist/daemon-manager.js');
  const { loadConfig } = await import('../dist/config.js');
  const { rpcCall } = await import('../dist/client.js');
  const projectDir = mkdtempSync(join(tmpdir(), 'kg-links-w1-'));
  const kgDir = join(projectDir, '.knowledge-graph');
  mkdirSync(join(kgDir, 'data'), { recursive: true });
  const cfg = { version: 1, project_id: randomUUID(), project_name: 'kgw1', created_at: new Date().toISOString(), daemon: { port_range_start: 0, idle_timeout_ms: 60_000 }, overrides: {} };
  writeFileSync(join(kgDir, 'config.json'), JSON.stringify(cfg, null, 2) + '\n');
  const project = { projectId: cfg.project_id, projectName: cfg.project_name, projectDir, kgDir, dbPath: join(kgDir, 'data', 'knowledge'), configPath: join(kgDir, 'config.json'), daemonPortFile: join(kgDir, 'daemon.port'), daemonPidFile: join(kgDir, 'daemon.pid'), config: cfg };
  process.env.KG_SESSIONS_DIR = join(projectDir, '.sessions'); // the forked daemon inherits it
  const fake = await startFakeOllama();
  let url: string | null = null;
  try {
    const config = loadConfig();
    config.ollama.url = fake.url; // never the real Ollama
    url = await ensureDaemon(project as any, config);
    const call = (method: string, params: Record<string, unknown>) =>
      rpcCall(url!, method, { client_session_id: 'S1', session_id: 'S1', ...params }) as Promise<any>;

    const bead = await call('issue_create', { title: 'W1 anchor bead', description: 'bead for links-anchor-test case 9' });
    const ref: string = bead.issue_ref;
    await call('state_set_context', { focus: 'w1 case 9', current_issue: ref });
    const life = await call('life_store', { content: 'Gotcha: the fake Ollama answers every embed call in tests.', metadata: { summary: 'fake Ollama gotcha', keywords: ['gotcha', 'ollama'], domain: 'links-test', category: 'fact', importance: 'medium', tags: ['life:gotcha'] } });
    assert(life.anchored_issue === ref, 'WT-10: life_store while anchored reports anchored_issue', JSON.stringify(life).slice(0, 300));
    const rule = await call('knowledge_store', { content: 'Rule: a bead closes only when its last packet is done.', metadata: { summary: 'bead close rule', keywords: ['bead', 'close'], domain: 'links-test', category: 'rule', importance: 'medium' } });
    const shown = await call('issue_show', { issue_ref: ref, no_packet_reason: 'test' });
    const linkedIds: string[] = (shown.linked ?? []).map((l: { id: string }) => l.id);
    assert(linkedIds.includes(life.id), 'WT-10: life_store while anchored creates the anchor edge to the bead, as decision_record does');
    assert(linkedIds.includes(rule.id), 'control: knowledge_store while anchored is linked too');

    // daemon-tools R-3: a work-linked decision from a session with no anchor says so; from the anchored session it does not.
    const NO_ANCHOR_LINE = 'No current_issue anchor set: knowledge_store and life_store calls made now join no bead until state_set_context{current_issue: <ref>}.';
    const wb: string = (await call('issue_create', { title: 'daemon-tools work bead', description: 'work bead of the no-anchor line case' })).issue_ref;
    const dec = (session: string, summary: string) => call('decision_record', { client_session_id: session, session_id: session, content: `Decision text for ${summary}.`, summary, domain: 'links-test', keywords: ['links'], work: [wb] });
    const decNoAnchor = await dec('S2', 'daemon-tools no anchor');
    assert(decNoAnchor.anchored_issue === null && JSON.stringify(decNoAnchor.linked_issues) === JSON.stringify([wb]) && (decNoAnchor.warnings ?? []).includes(NO_ANCHOR_LINE), 'daemon-tools R-3: decision_record with work from a session with no anchor returns no anchor, the work bead in linked_issues and the no-anchor line', JSON.stringify(decNoAnchor).slice(0, 400));
    const decAnchored = await dec('S1', 'daemon-tools anchored');
    assert(decAnchored.anchored_issue === ref && JSON.stringify(decAnchored.linked_issues) === JSON.stringify([wb]) && !(decAnchored.warnings ?? []).includes(NO_ANCHOR_LINE), 'daemon-tools R-3: from the anchored session S1 there is no such line', JSON.stringify(decAnchored).slice(0, 400));

    const gs = await call('goal_set', { goal: 'g', issue_ref: ref });
    assert(gs.goal?.issue_ref === ref, 'daemon goal_set passes issue_ref through');
    const gc = await call('goal_clear', { reason: ' done ' });
    assert(gc.ok === true && gc.reason === 'done', 'daemon routes goal_clear (validate-and-echo)');

    const closed = await call('issue_close', { issue_ref: ref, no_packet_reason: 'test' });
    assert(closed.anchor_cleared === true, 'issue_close reports anchor_cleared when it cleared the anchor');
    const want = `knowledge_validate {id: "${rule.id}", action: "confirm", evidence: "held in ${ref}"}`;
    assert(typeof closed.next_step === 'string' && closed.next_step.includes(want), 'issue_close next_step names each linked rule with its ready confirm call', String(closed.next_step));
    assert(!String(closed.next_step).includes(life.id), 'next_step leaves out operational (life) chunks');
    assert(closed.capture?.learnings === 1 && closed.capture?.rules === 1 && closed.capture?.decisions === 0 && closed.capture_line === `Captured by ${ref}: 0 decisions, 1 learnings, 1 rules.`, 'issue_close returns the capture count and its line (life chunk = learning, rule = rule)', JSON.stringify([closed.capture, closed.capture_line]));
    const again = await call('issue_close', { issue_ref: ref });
    assert(again.already_closed === true && again.anchor_cleared === false && again.next_step === undefined, 'a second close: no anchor change, no next_step');
    assert(again.capture === undefined && again.capture_line === undefined, 'a second close returns no capture count');
    const bare = await call('issue_create', { title: 'W1 bare bead', description: 'bead with no capture' });
    const bareClosed = await call('issue_close', { issue_ref: bare.issue_ref, no_packet_reason: 'test' });
    assert(bareClosed.capture?.decisions === 0 && String(bareClosed.capture_line).includes(`life_store {content: "<what ${bare.issue_ref} taught>"`), 'a bead with nothing captured gets the zero line with a ready life_store call', String(bareClosed.capture_line));
  } finally {
    if (url) { try { await fetch(`${url}/rpc/shutdown`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ force: true }), signal: AbortSignal.timeout(1500) }); } catch { /* ignore */ } }
    await fake.close();
    rmSync(projectDir, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  console.error('KG links L1: anchor edge test');
  console.error('='.repeat(50));
  await withEnv('1: anchor edge is manual, exported, imported', anchorEdgeSyncs);
  await withEnv('2: anchor edge survives knowledge_evolve', anchorEdgeSurvivesEvolve);
  await withEnv('3: closed bead gets no anchor edge', closedBeadGetsNoEdge);
  await withEnv('4: backfill dry run selects only anchor-like edges', backfillSelection);
  console.error('\n[case] 5: backfill guards and parser');
  await backfillGuards();
  await withEnv('6: a manual edge of any relation excludes the pair', backfillAnyManualRelation);
  await withEnv('7: backfill window boundaries', backfillWindowBoundaries);
  console.error('\n[case] 8: backfill CLI never opens the given path');
  await backfillCliSafety();
  await daemonW1();
  console.error('='.repeat(50));
  console.error(`\nResults: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}
main().catch((e) => { console.error('Fatal error:', e); process.exit(1); });
