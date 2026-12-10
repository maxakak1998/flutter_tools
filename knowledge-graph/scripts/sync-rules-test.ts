#!/usr/bin/env npx tsx
/**
 * Sync rules (team readiness sub-project 2, lane engine). Source, temp KuzuDB, fake embedder, no Ollama.
 *   A  format helpers, SyncConflict, mergeBlockedBy, readConflictIds        (task B1)
 *   B  projection hashes, chunkFromSyncFile, decide, the base map            (task B2)
 *   C  write helper R4/R5/R9, stable edge files R6, exportAll                (task B3)
 *   D  import R0-R3, merge fields, delete conflicts, R7, resolveConflict     (task B4)
 * Run one part: npx tsx scripts/sync-rules-test.ts B
 */
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, readdirSync, statSync, realpathSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { createStorage, type IStorage } from '../src/storage/interface.js';
import { EMBEDDING_DIMENSIONS } from '../src/types.js';
import * as fmt from '../src/sync/format.js';
import * as merge from '../src/sync/merge.js';
import * as base from '../src/sync/sync-base.js';
import { exportAll, exportChunk, exportChunkToFile, syncEdgeFiles } from '../src/sync/export.js';
import { readStatus } from '../src/sync/status.js';
import { importAll } from '../src/sync/import.js';
import * as importer from '../src/sync/import.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const ZERO = new Array(EMBEDDING_DIMENSIONS).fill(0);
const embedder = { embed: async () => ZERO } as any;
const linker = { relinkChunk: async () => [] } as any;
const only = process.argv[2];

function tmp(prefix: string): string { return realpathSync(mkdtempSync(join(tmpdir(), prefix))); }

async function withDb(prefix: string, fn: (s: IStorage, syncDir: string, root: string) => Promise<void>): Promise<void> {
  const root = tmp(prefix);
  const syncDir = join(root, 'sync');
  mkdirSync(join(syncDir, 'chunks'), { recursive: true });
  const s = await createStorage('kuzu', join(root, 'data', 'knowledge'));
  try { await fn(s, syncDir, root); }
  catch (e) { console.error(`  💥 ${e instanceof Error ? e.stack : e}`); failed++; }
  finally { await s.close(); rmSync(root, { recursive: true, force: true }); }
}

/** A chunk as storage.createChunk takes it; `extra` overrides. Local id = `id`, sync_id = `sync-<id>`. */
function input(id: string, extra: Record<string, unknown> = {}): any {
  return {
    id, sync_id: `sync-${id}`, content: `content of ${id}`, summary: `summary ${id}`,
    embedding: ZERO, source: null, category: 'fact', domain: 'test', importance: 'medium',
    layer: 'core-knowledge', keywords: ['rules'], entities: [], tags: [], version: 1,
    confidence: 0.5, validation_count: 0, refutation_count: 0, last_validated_at: '',
    lifecycle: 'active', access_count: 0, ...extra,
  };
}
function bead(id: string, ref: string, extra: Record<string, unknown> = {}): any {
  return input(id, { category: 'issue', issue_ref: ref, issue_status: 'open', issue_priority: 'p2', blocked_by: [], content: `Title ${ref}\n\nbody`, ...extra });
}

// ---------------------------------------------------------------- Part A (B1)
async function partA(): Promise<void> {
  console.error('\n📋 Part A: format helpers, SyncConflict, mergeBlockedBy, readConflictIds (B1)');
  // A flat object: deep sort gives the exact bytes the old top-level replacer gave.
  const flat = { b: 1, a: ['y', 'x'], c: null, d: 'z' };
  const old = JSON.stringify(flat, Object.keys(flat).sort(), 2);
  assert(fmt.stableStringify(flat) === old, 'stableStringify: same bytes as before for a flat object');
  // A nested object keeps its nested keys (the old replacer dropped them).
  const nested = { z: { b: [2, 1], a: { d: 1, c: 2 } }, a: 1 };
  assert(fmt.stableStringify(nested) === JSON.stringify({ a: 1, z: { a: { c: 2, d: 1 }, b: [2, 1] } }, null, 2), 'stableStringify: nested keys kept and sorted', fmt.stableStringify(nested));

  const raw: any = { sync_id: 's1', content: 'c', summary: 's', x_future: { b: 1, a: 2 }, y_new: 'v' };
  assert(JSON.stringify(Object.keys(fmt.extrasOf(raw)).sort()) === '["x_future","y_new"]', 'extrasOf: only fields this kg does not know');
  assert(fmt.extrasJson(raw) === fmt.stableStringify({ x_future: { a: 2, b: 1 }, y_new: 'v' }), 'extrasJson: stable JSON of the unknown fields');
  assert(fmt.extrasJson({ sync_id: 's1', content: 'c' } as any) === '', 'extrasJson: empty string when there is none');
  assert(fmt.parseExtras('{"x":1}').x === 1 && Object.keys(fmt.parseExtras('not json')).length === 0 && Object.keys(fmt.parseExtras('')).length === 0, 'parseExtras: object, or {} for junk/empty');

  const canon = fmt.canonicalSyncFile(raw);
  assert(canon.layer === 'core-knowledge' && canon.source === '' && canon.lifecycle === 'active' && canon.version === 1
    && Array.isArray(canon.bead_links) && canon.issue_approval === '' && (canon as any).x_future?.a === 2
    && canon.content_hash === fmt.computeContentHash('c'), 'canonicalSyncFile: defaults like storage, hash recomputed, unknown fields kept', JSON.stringify(canon));
  const oldFile: any = { sync_id: 's1', version: 2, content: 'c', summary: 's', domain: 'd', category: 'fact', importance: 'low', layer: null, keywords: [], entities: [], tags: [], lifecycle: 'active', source: null, created_at: 't0', updated_at: 't1' };
  const newFile: any = { ...oldFile, layer: 'core-knowledge', source: '', updated_at: 't2', issue_ref: '', issue_status: '', issue_priority: '', blocked_by: [], attachment_refs: [], issue_approval: '', bead_links: [], content_hash: fmt.computeContentHash('c') };
  assert(fmt.sameFileIgnoringUpdatedAt(oldFile, newFile), 'sameFileIgnoringUpdatedAt: an old-format file equals its defaulted rewrite');
  assert(!fmt.sameFileIgnoringUpdatedAt(oldFile, { ...newFile, version: 3 }), 'sameFileIgnoringUpdatedAt: a version change is a change');

  assert(JSON.stringify(merge.mergeBlockedBy(['q'], ['q', 'p'], [])) === '["p"]', 'mergeBlockedBy: a removal on one side travels, an addition on the other stays');
  assert(JSON.stringify(merge.mergeBlockedBy(['q'], ['q'], ['q', 'r'])) === '["q","r"]', 'mergeBlockedBy: additions on both sides kept');
  assert(JSON.stringify(merge.mergeBlockedBy(undefined, ['a'], ['b', 'a'])) === '["a","b"]', 'mergeBlockedBy: no base -> union (nothing removed)');
  assert(JSON.stringify(merge.mergeBlockedBy(['a', 'b'], ['b'], ['a'])) === '[]', 'mergeBlockedBy: each side removed one -> both gone');

  const dir = tmp('kg-rules-a-');
  try {
    assert(merge.readConflictIds(dir).size === 0, 'readConflictIds: no file -> empty');
    writeFileSync(join(dir, '.conflicts.json'), JSON.stringify([{ sync_id: 'a1', kind: 'edit' }, { sync_id: 'b2', kind: 'delete' }]));
    const ids = merge.readConflictIds(dir);
    assert(ids.has('a1') && ids.has('b2') && ids.size === 2, 'readConflictIds: every sync_id of .conflicts.json');
    writeFileSync(join(dir, '.conflicts.json'), '<<<<<<<');
    assert(merge.readConflictIds(dir).size === 0, 'readConflictIds: unparseable -> empty');
  } finally { rmSync(dir, { recursive: true, force: true }); }

  const c: fmt.SyncConflict = { sync_id: 'abcdef1234', kind: 'edit', summary: 'a rule', fields: ['summary', 'lifecycle'], local_updated: '2026-12-09T01:00:00Z', remote_updated: '2026-12-09T02:00:00Z' };
  const report = merge.formatConflictReport([c]);
  assert(report.includes('edit') && report.includes('summary, lifecycle') && report.includes('kg sync resolve abcdef12 keep-local'), 'formatConflictReport: kind, fields, the resolve commands', report);
}

// ---------------------------------------------------------------- Part B (B2)
async function partB(): Promise<void> {
  console.error('\n📋 Part B: projection hashes, chunkFromSyncFile, decide, the base map (B2)');
  await withDb('kg-rules-b-', async (s, syncDir) => {
    await s.createChunk(input('c1'));
    const c1 = (await s.getChunk('c1'))!;
    const h = base.chunkHash(c1);
    assert(/^[0-9a-f]{16}$/.test(h), 'chunkHash: 16 hex', h);
    await s.updateChunk('c1', { confidence: 0.9, validation_count: 1, last_validated_at: '2026-12-10T00:00:00Z' });
    assert(base.chunkHash((await s.getChunk('c1'))!) === h, 'a knowledge_validate-like change (confidence, updated_at) leaves the hash');
    await s.updateChunk('c1', { version: 7, attachment_refs: [`${'a'.repeat(64)}|x`], bead_links: [], blocked_by: ['kg-q'] });
    assert(base.chunkHash((await s.getChunk('c1'))!) === h, 'version and the merge fields are outside the projection (decision 2)');
    await s.updateChunk('c1', { lifecycle: 'promoted' });
    assert(base.chunkHash((await s.getChunk('c1'))!) !== h, 'lifecycle is inside the projection (R1)');
    await s.updateChunk('c1', { lifecycle: 'active', sync_extra: '{"x_future":1}' });
    assert(base.chunkHash((await s.getChunk('c1'))!) !== h, 'an unknown field is inside the projection (R9)');

    // Round trip: a file imported as a new chunk hashes the same as the chunk it became (index risk 1).
    const files: any[] = [
      { sync_id: 'rt-min', content: 'hand written' },
      { sync_id: 'rt-old', version: 3, content: 'old', summary: 's', domain: 'd', category: 'rule', importance: 'high', layer: null, keywords: ['k'], entities: [], tags: [], lifecycle: 'validated', source: null, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-02T00:00:00Z' },
      { ...(exportChunk(bead('rt-bead', 'kg-rtbead', { blocked_by: ['kg-x'], bead_links: ['kg-zzzzzzz|related|Kiet|2026-12-09T08:00:00.000Z|n'], issue_approval: '{"by":"K"}' })) as any), sync_id: 'rt-bead' },
      { ...(exportChunk(bead('rt-step', 'kg-rtstep/pk/T-1', { tags: ['pr-step'] })) as any), sync_id: 'rt-step' },
      { sync_id: 'rt-extra', content: 'x', summary: 's', x_future: { b: [2, 1], a: 'z' } },
    ];
    for (const f of files) writeFileSync(join(syncDir, 'chunks', `${f.sync_id}.json`), JSON.stringify(f));
    await importAll(syncDir, s, embedder, linker, {} as any);
    for (const f of files) {
      const db = await s.findChunkBySyncId(f.sync_id);
      assert(!!db && base.fileHash(f) === base.chunkHash(db), `round trip keeps the hash: ${f.sync_id}`, db ? JSON.stringify(exportChunk(db)) : 'not imported');
    }
    const ex = (await s.findChunkBySyncId('rt-extra'))!;
    assert(JSON.parse(ex.sync_extra || '{}').x_future?.a === 'z', 'chunkFromSyncFile keeps the unknown field in sync_extra');

    assert(base.decide('a', 'a', 'z') === 'same' && base.decide('a', 'b', 'b') === 'local' && base.decide('a', 'b', 'a') === 'remote'
      && base.decide('a', 'b', 'c') === 'conflict' && base.decide('a', 'b', undefined) === 'conflict', 'decide: same / local / remote / conflict');
    const a = exportChunk(c1) as any;
    assert(JSON.stringify(base.diffFields(a, { ...a, summary: 'x', lifecycle: 'promoted', version: 9, updated_at: 'u', bead_links: ['q'] })) === '["lifecycle","summary"]', 'diffFields: projected fields only, content_hash left out, sorted');
  });

  await withDb('kg-rules-b2-', async (s) => {
    await s.createChunk(input('k1'));
    await s.createChunk(bead('k2', 'kg-kkk', { blocked_by: ['kg-a'] }));
    await s.createChunk(input('k3', { sync_id: '' }));
    await s.createChunk(input('k4', { layer: 'operational' }));
    const path = base.syncBasePath(s);
    assert(path === `${s.dbPath}.synced.json` && !existsSync(path), 'the map lives beside the database (decision 1)');
    const m = await base.loadSyncBase(s);
    assert(existsSync(path), 'loadSyncBase seeds and saves when the file is missing');
    assert(!!m.get('sync-k1') && m.get('sync-k2')?.blocked_by?.[0] === 'kg-a' && !m.get('sync-k1')!.blocked_by, 'seed: every synced chunk, blocked_by for beads only');
    assert(!m.get('') && !m.get('sync-k4'), 'seed skips chunks without sync_id and excluded layers');
    m.drop('sync-k1');
    m.save();
    const again = await base.loadSyncBase(s);
    assert(!again.get('sync-k1') && !!again.get('sync-k2'), 'save + load round trip (no reseed when the file exists)');
    writeFileSync(path, '{not json');
    assert(!!(await base.loadSyncBase(s)).get('sync-k1'), 'an unparseable map is reseeded');
  });
}

// ---------------------------------------------------------------- Part C (B3)
async function partC(): Promise<void> {
  console.error('\n📋 Part C: write helper R4/R5/R9, stable edge files R6, exportAll (B3)');
  await withDb('kg-rules-c-', async (s, syncDir) => {
    await s.createChunk(input('w1', { sync_extra: fmt.stableStringify({ x_future: { b: 1, a: [2, 1] } }) }));
    const file = join(syncDir, 'chunks', 'sync-w1.json');
    const b0 = await base.loadSyncBase(s);
    assert(await exportChunkToFile((await s.getChunk('w1'))!, syncDir, { base: b0 }) === 'written', 'first export: written');
    const disk = JSON.parse(readFileSync(file, 'utf-8'));
    assert(fmt.stableStringify(disk.x_future) === fmt.stableStringify({ a: [2, 1], b: 1 }) && !('sync_extra' in disk), 'exportChunk writes the unknown field back, never a sync_extra key (R9)');
    assert(b0.get('sync-w1')?.h === base.chunkHash((await s.getChunk('w1'))!), 'a write records the base');
    const bytes = readFileSync(file, 'utf-8');
    const mtime = statSync(file).mtimeMs;

    await s.updateChunk('w1', { confidence: 0.9, validation_count: 1 });
    assert(await exportChunkToFile((await s.getChunk('w1'))!, syncDir, { base: b0 }) === 'unchanged', 'R5: a confidence-only change writes nothing');
    assert(readFileSync(file, 'utf-8') === bytes && statSync(file).mtimeMs === mtime, 'R5: file bytes and mtime untouched');

    writeFileSync(file, '<<<<<<< HEAD\n{}\n=======\n{}\n>>>>>>> theirs\n');
    const marker = readFileSync(file, 'utf-8');
    await s.updateChunk('w1', { summary: 'changed' });
    assert(await exportChunkToFile((await s.getChunk('w1'))!, syncDir) === 'refused_marker', 'R4: a file that does not parse is never written over');
    assert(readFileSync(file, 'utf-8') === marker, 'R4: the marker file is byte-identical');

    rmSync(file);
    assert(await exportChunkToFile((await s.getChunk('w1'))!, syncDir, { guard: () => 'this project needs kg format 2, this kg has 1: update kg' }) === 'refused_format', 'R9: the guard refuses');
    assert(!existsSync(file), 'R9: nothing written under a refusal');
  });

  await withDb('kg-rules-c2-', async (s, syncDir) => {
    for (const id of ['e1', 'e2', 'e3', 'e4']) await s.createChunk(input(id));
    await s.createRelation('e1', 'e2', 'DEPENDS_ON');
    await s.createRelation('e2', 'e3', 'DEPENDS_ON');
    const r0 = await exportAll(s, syncDir);
    assert(r0.chunks === 4 && r0.edges === 2, 'exportAll: counts', JSON.stringify(r0));
    const edgesDir = join(syncDir, 'edges');
    const snap = new Map(readdirSync(edgesDir).map((f) => [f, { b: readFileSync(join(edgesDir, f), 'utf-8'), m: statSync(join(edgesDir, f)).mtimeMs }]));
    await new Promise((r) => setTimeout(r, 20));
    await s.createRelation('e3', 'e4', 'DEPENDS_ON');
    const r1 = await syncEdgeFiles(s, syncDir);
    assert(r1.touched.length === 1, 'R6: a new edge writes one file', JSON.stringify(r1));
    assert([...snap].every(([f, v]) => readFileSync(join(edgesDir, f), 'utf-8') === v.b && statSync(join(edgesDir, f)).mtimeMs === v.m), 'R6: every existing edge file untouched (no created_at churn)');

    // A pulled edge file this database does not hold yet (both endpoint files present): kept.
    writeFileSync(join(edgesDir, 'pulled.json'), JSON.stringify({ from_sync_id: 'sync-e4', to_sync_id: 'sync-e1', relation: 'depends_on', created_at: '2026-12-09T00:00:00.000Z' }));
    // An edge whose endpoint chunk file is gone: removed.
    writeFileSync(join(edgesDir, 'dangling.json'), JSON.stringify({ from_sync_id: 'sync-e1', to_sync_id: 'sync-gone', relation: 'depends_on', created_at: '2026-12-09T00:00:00.000Z' }));
    // A wanted edge file holding markers: rewritten.
    const firstWanted = [...snap.keys()][0];
    writeFileSync(join(edgesDir, firstWanted), '<<<<<<< ours');
    const r2 = await syncEdgeFiles(s, syncDir);
    assert(existsSync(join(edgesDir, 'pulled.json')), 'R6: an edge file not in this graph but with both endpoint files is kept');
    assert(!existsSync(join(edgesDir, 'dangling.json')), 'R6: an edge file whose endpoint chunk file is absent is removed');
    assert(JSON.parse(readFileSync(join(edgesDir, firstWanted), 'utf-8')).from_sync_id.startsWith('sync-e'), 'R6: an unparseable wanted edge file is rewritten');
    assert(r2.touched.includes('edges/dangling.json') && r2.touched.includes(`edges/${firstWanted}`), 'syncEdgeFiles reports what it touched', JSON.stringify(r2));

    const before = new Map(readdirSync(join(syncDir, 'chunks')).map((f) => [f, statSync(join(syncDir, 'chunks', f)).mtimeMs]));
    await new Promise((r) => setTimeout(r, 20));
    await exportAll(s, syncDir);
    assert([...before].every(([f, m]) => statSync(join(syncDir, 'chunks', f)).mtimeMs === m), 'exportAll: R5, an unchanged chunk file is not rewritten');

    writeFileSync(join(syncDir, 'chunks', 'sync-e1.json'), '<<<<<<< ours');
    await s.updateChunk('e1', { summary: 'new' });
    const r3 = await exportAll(s, syncDir);
    assert(r3.git_conflict.includes('chunks/sync-e1.json') && readFileSync(join(syncDir, 'chunks', 'sync-e1.json'), 'utf-8') === '<<<<<<< ours', 'exportAll: R4 refusal reported, marker kept', JSON.stringify(r3));
    assert(readStatus(syncDir).git_conflict.includes('chunks/sync-e1.json'), 'exportAll records git_conflict in the status file');
    const r4 = await exportAll(s, syncDir, { guard: () => 'needs format 9' });
    assert(r4.refused === 'needs format 9' && r4.chunks === 0, 'exportAll: R9 refusal, nothing written');
  });

  // Review finding 3: a full export never overwrites a chunk held for a person (.conflicts.json).
  await withDb('kg-rules-c3-', async (s, syncDir) => {
    for (const id of ['h1', 'h2']) await s.createChunk(input(id));
    await exportAll(s, syncDir);
    const theirs = fmt.stableStringify({ ...JSON.parse(readFileSync(join(syncDir, 'chunks', 'sync-h1.json'), 'utf-8')), summary: 'their edit', version: 3 }) + '\n';
    writeFileSync(join(syncDir, 'chunks', 'sync-h1.json'), theirs);
    await s.updateChunk('h1', { summary: 'my edit', version: 2 });
    importer.persistConflicts(syncDir, [{ sync_id: 'sync-h1', kind: 'edit', summary: 'x', fields: ['summary'], local_updated: '', remote_updated: '' } as any]);
    await exportAll(s, syncDir);
    assert(readFileSync(join(syncDir, 'chunks', 'sync-h1.json'), 'utf-8') === theirs, 'exportAll: a chunk held in .conflicts.json is not overwritten (finding 3)');
  });
}

// ---------------------------------------------------------------- Part D (B4)
async function partD(): Promise<void> {
  console.error('\n📋 Part D: import R0-R3, merge fields, delete conflicts, R7, resolveConflict (B4)');
  const fileOf = (syncDir: string, sid: string) => JSON.parse(readFileSync(join(syncDir, 'chunks', `${sid}.json`), 'utf-8'));
  const put = (syncDir: string, f: any) => writeFileSync(join(syncDir, 'chunks', `${f.sync_id}.json`), fmt.stableStringify(f) + '\n');
  const conflicts = (syncDir: string) => existsSync(join(syncDir, '.conflicts.json')) ? JSON.parse(readFileSync(join(syncDir, '.conflicts.json'), 'utf-8')) : [];

  await withDb('kg-rules-d-', async (s, syncDir) => {
    for (const id of ['r1', 'r2', 'r3', 'r4']) await s.createChunk(input(id));
    await s.createChunk(bead('z', 'kg-zzz', { blocked_by: ['kg-q'], attachment_refs: [`${'0'.repeat(64)}|old`] }));
    await exportAll(s, syncDir);
    await importer.importAll(syncDir, s, embedder, linker, {} as any);

    // R1: a teammate's lifecycle change imports, no conflict.
    put(syncDir, { ...fileOf(syncDir, 'sync-r1'), lifecycle: 'promoted', version: 2 });
    let r = await importer.importAll(syncDir, s, embedder, linker, {} as any);
    assert((await s.getChunk('r1'))?.lifecycle === 'promoted' && r.blocked_chunks.length === 0 && conflicts(syncDir).length === 0, 'R1: lifecycle imports like any field', JSON.stringify(r));

    // Decision 3: a local edit not exported yet + an import (another file was pulled) keeps the edit, no conflict.
    await s.updateChunk('r2', { summary: 'local edit', version: 2 });
    put(syncDir, { ...fileOf(syncDir, 'sync-r3'), summary: 'pulled', version: 2 });
    r = await importer.importAll(syncDir, s, embedder, linker, {} as any);
    assert((await s.getChunk('r2'))?.summary === 'local edit' && (await s.getChunk('r3'))?.summary === 'pulled' && r.blocked_chunks.length === 0, 'a file unchanged since the base never reverts a local edit (decision 3)', JSON.stringify(r));

    // R3: both changed the same chunk -> conflict, nothing imported, nothing written. (The import above
    // re-exported the pending local edit, so r2 gets a fresh unexported edit.)
    await s.updateChunk('r2', { summary: 'local edit again', version: 3 });
    put(syncDir, { ...fileOf(syncDir, 'sync-r2'), summary: 'their edit', tags: ['t'], version: 4 });
    const theirs = readFileSync(join(syncDir, 'chunks', 'sync-r2.json'), 'utf-8');
    r = await importer.importAll(syncDir, s, embedder, linker, {} as any);
    const c = conflicts(syncDir).find((x: any) => x.sync_id === 'sync-r2');
    assert(!!c && c.kind === 'edit' && JSON.stringify(c.fields) === '["summary","tags"]' && !!c.local_updated && !!c.detected_at, 'R3: kind edit with the differing fields', JSON.stringify(c));
    assert((await s.getChunk('r2'))?.summary === 'local edit again' && readFileSync(join(syncDir, 'chunks', 'sync-r2.json'), 'utf-8') === theirs, 'R3: neither side overwritten');

    // resolveConflict by an 8-character prefix: accept-remote imports the whole file.
    const res = await importer.resolveConflict(syncDir, s, embedder, linker, 'sync-r2'.slice(0, 8), 'accept-remote');
    const r2db = (await s.getChunk('r2'))!;
    assert(res.kind === 'edit' && r2db.summary === 'their edit' && r2db.tags[0] === 't', 'accept-remote: the whole file, not just the lifecycle', JSON.stringify(res));
    assert(conflicts(syncDir).length === 0, 'the entry is removed');
    r = await importer.importAll(syncDir, s, embedder, linker, {} as any);
    assert(r.blocked_chunks.length === 0 && r.updated_chunks === 0, 'after resolving, the next import is quiet', JSON.stringify(r));

    // keep-local writes the database version (merge fields merged).
    await s.updateChunk('r4', { summary: 'mine', version: 2 });
    put(syncDir, { ...fileOf(syncDir, 'sync-r4'), summary: 'yours', version: 2, attachment_refs: [`${'9'.repeat(64)}|theirs`] });
    await importer.importAll(syncDir, s, embedder, linker, {} as any);
    await importer.resolveConflict(syncDir, s, embedder, linker, 'sync-r4', 'keep-local');
    const kept = fileOf(syncDir, 'sync-r4');
    assert(kept.summary === 'mine' && kept.attachment_refs.some((x: string) => x.startsWith('9999')), "keep-local: the database version, the teammate's attachment kept (R1 merge fields)", JSON.stringify(kept));
    let err = '';
    try { await importer.resolveConflict(syncDir, s, embedder, linker, 'nope', 'keep-local'); } catch (e) { err = (e as Error).message; }
    assert(err.includes('No sync conflict'), 'an unknown id is refused', err);

    // R1 merge fields: only merge fields differ on both sides -> no conflict, merged, re-exported.
    await s.updateChunk('z', { attachment_refs: [`${'0'.repeat(64)}|old`, `${'2'.repeat(64)}|I2`], blocked_by: ['kg-q', 'kg-p'], version: 2 });
    put(syncDir, { ...fileOf(syncDir, 'sync-z'), attachment_refs: [`${'0'.repeat(64)}|old`, `${'1'.repeat(64)}|I1`], blocked_by: [], version: 2 });
    r = await importer.importAll(syncDir, s, embedder, linker, {} as any);
    const z = (await s.getChunk('z'))!;
    assert(r.blocked_chunks.length === 0 && z.attachment_refs.length === 3 && JSON.stringify(z.blocked_by) === '["kg-p"]', 'merge fields: attachments union, blocked_by three-way (Q removed there, P added here)', JSON.stringify({ r, z: [z.attachment_refs, z.blocked_by] }));
    assert(fileOf(syncDir, 'sync-z').attachment_refs.length === 3 && JSON.stringify(fileOf(syncDir, 'sync-z').blocked_by) === '["kg-p"]' && r.reexported_chunks >= 1, 'the merged value is re-exported (R1)');
  });

  await withDb('kg-rules-d2-', async (s, syncDir) => {
    for (const id of ['d1', 'd2', 'd3', 'd4']) await s.createChunk(input(id));
    await exportAll(s, syncDir);
    await importer.importAll(syncDir, s, embedder, linker, {} as any);
    // d1: unchanged, file gone -> deleted (a teammate's delete; also decision 5's `git stash -u` limit).
    rmSync(join(syncDir, 'chunks', 'sync-d1.json'));
    // d2: changed here, file gone -> kept, kind delete.
    await s.updateChunk('d2', { summary: 'changed here' });
    rmSync(join(syncDir, 'chunks', 'sync-d2.json'));
    // d3: pending export (protected) but it has a base and changed: judged, not shielded (decision 4).
    await s.updateChunk('d3', { summary: 'pending edit' });
    rmSync(join(syncDir, 'chunks', 'sync-d3.json'));
    // n1: brand-new local chunk, no file yet, pending: shielded.
    await s.createChunk(input('n1'));
    const r = await importer.importAll(syncDir, s, embedder, linker, {} as any, { protectSyncIds: ['sync-d3', 'sync-n1'] });
    const kinds = Object.fromEntries(conflicts(syncDir).map((x: any) => [x.sync_id, x.kind]));
    assert(!(await s.getChunk('d1')) && r.deleted_chunks === 1, 'an unchanged chunk whose file is gone is deleted', JSON.stringify(r));
    assert(!!(await s.getChunk('d2')) && kinds['sync-d2'] === 'delete', 'R3/TR-4: a changed chunk whose file is gone is kept, kind delete');
    assert(!!(await s.getChunk('d3')) && kinds['sync-d3'] === 'delete', "decision 4: protection does not hide a teammate's delete of a changed chunk");
    assert(!!(await s.getChunk('n1')) && !kinds['sync-n1'], 'a new local chunk without a file is shielded');

    // While a file does not parse the delete pass is skipped; earlier delete entries are carried over.
    writeFileSync(join(syncDir, 'chunks', 'sync-d4.json'), '<<<<<<< ours');
    await importer.importAll(syncDir, s, embedder, linker, {} as any);
    assert(conflicts(syncDir).some((x: any) => x.sync_id === 'sync-d2' && x.kind === 'delete'), 'delete entries survive an import that skipped the delete pass (decision 12)');

    await importer.resolveConflict(syncDir, s, embedder, linker, 'sync-d2', 'keep-local');
    assert(existsSync(join(syncDir, 'chunks', 'sync-d2.json')), 'keep-local on a delete writes the file back');
    await importer.resolveConflict(syncDir, s, embedder, linker, 'sync-d3', 'accept-remote');
    assert(!(await s.getChunk('d3')), 'accept-remote on a delete deletes the chunk');
  });

  // Review finding 4: with the write refused, the base must not record the merged blocked_by as synced.
  await withDb('kg-rules-d4-', async (s, syncDir) => {
    await s.createChunk(bead('z', 'kg-zzz', { blocked_by: ['kg-q'] }));
    await exportAll(s, syncDir);
    await importer.importAll(syncDir, s, embedder, linker, {} as any);
    await s.updateChunk('z', { blocked_by: ['kg-q', 'kg-p'], version: 2 });
    put(syncDir, { ...fileOf(syncDir, 'sync-z'), blocked_by: [], version: 2 });
    await importer.importAll(syncDir, s, embedder, linker, {} as any, { writeGuard: () => 'needs format 9' });
    const entry = (await base.loadSyncBase(s)).get('sync-z');
    assert(JSON.stringify(entry?.blocked_by) === '["kg-q"]', 'a refused re-export leaves the base blocked_by alone (finding 4)', JSON.stringify(entry));
  });

  // Review finding 5: a short or empty prefix never selects a conflict; an exact id or >= 8 chars does.
  await withDb('kg-rules-d5-', async (s, syncDir) => {
    await s.createChunk(input('verylongone'));
    await exportAll(s, syncDir);
    await importer.importAll(syncDir, s, embedder, linker, {} as any);
    await s.updateChunk('verylongone', { summary: 'changed here' });
    rmSync(join(syncDir, 'chunks', 'sync-verylongone.json'));
    await importer.importAll(syncDir, s, embedder, linker, {} as any);
    assert(conflicts(syncDir).length === 1, 'setup: one held delete conflict');
    for (const short of ['', 's', 'sync-v']) {
      let err = '';
      try { await importer.resolveConflict(syncDir, s, embedder, linker, short, 'keep-local'); } catch (e) { err = (e as Error).message; }
      assert(err.includes('No sync conflict'), `resolveConflict refuses the prefix "${short}" (finding 5)`, err);
    }
    const res = await importer.resolveConflict(syncDir, s, embedder, linker, 'sync-ver', 'keep-local');
    assert(res.kind === 'delete' && conflicts(syncDir).length === 0, 'an 8-character prefix still resolves');
  });

  // R7: no manifest means "never imported": importIfNewer imports everything.
  await withDb('kg-rules-d3-', async (s, syncDir, root) => {
    const other = await createStorage('kuzu', join(root, 'other', 'knowledge'));
    try {
      for (const id of ['m1', 'm2']) await other.createChunk(input(id));
      await exportAll(other, syncDir);
    } finally { await other.close(); }
    rmSync(join(syncDir, 'manifest.json'), { force: true });
    assert(importer.readManifestOrEmpty(syncDir).last_import_at === '', 'readManifestOrEmpty: missing -> last_import_at ""');
    const r = await importer.importIfNewer(syncDir, s, embedder, linker, {} as any);
    assert(!!r && r.new_chunks === 2 && existsSync(join(syncDir, 'manifest.json')), 'R7: a fresh clone without a manifest imports everything and writes one', JSON.stringify(r));
    const exp = { flush: async () => {}, pendingChunkIds: () => [] as string[] };
    assert((await importer.importPulled(exp, syncDir, s, embedder, linker, {} as any)) === null, 'importPulled: nothing new -> null, no import');
  });
}

async function main(): Promise<void> {
  console.error('🧪 Sync rules test');
  if (!only || only === 'A') await partA();
  if (!only || only === 'B') await partB();
  if (!only || only === 'C') await partC();
  if (!only || only === 'D') await partD();
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
}
main().catch((e) => { console.error('Fatal error:', e); process.exit(1); });
