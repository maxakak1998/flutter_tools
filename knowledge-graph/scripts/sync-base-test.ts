#!/usr/bin/env npx tsx
/**
 * Sync plumbing (team readiness sub-project 2, lane store). Source, temp folders, fake embedder, no Ollama.
 *   A  the sync_extra column, IStorage.dbPath                                (task A1)
 *   B  status file, kg_format, manifestTrackedLine                           (task A2)
 *   C  the auto-exporter under R3/R4/R5/R6/R9                                (task A3)
 *   E  kg init refusal, doctor line, the conflict hook text                  (task A5)
 * Run one part: npx tsx scripts/sync-base-test.ts B
 */
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, readdirSync, statSync, realpathSync } from 'fs';
import { join, dirname } from 'path';
import { tmpdir } from 'os';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { createStorage, type IStorage } from '../src/storage/interface.js';
import { EMBEDDING_DIMENSIONS } from '../src/types.js';
import * as status from '../src/sync/status.js';
import * as kgf from '../src/sync/kg-format.js';
import { KG_FORMAT } from '../src/version.js';
import { createAutoExporter } from '../src/sync/auto-export.js';
import { exportAll } from '../src/sync/export.js';
import { importAll, importIfNewer } from '../src/sync/import.js';
import { ensureGitignoreEntries } from '../src/project.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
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
const tmp = (p: string) => realpathSync(mkdtempSync(join(tmpdir(), p)));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function input(id: string, extra: Record<string, unknown> = {}): any {
  return {
    id, sync_id: `sync-${id}`, content: `content of ${id}`, summary: `summary ${id}`,
    embedding: ZERO, source: null, category: 'fact', domain: 'test', importance: 'medium',
    layer: 'core-knowledge', keywords: ['base'], entities: [], tags: [], version: 1,
    confidence: 0.5, validation_count: 0, refutation_count: 0, last_validated_at: '',
    lifecycle: 'active', access_count: 0, ...extra,
  };
}

async function withDb(prefix: string, fn: (s: IStorage, syncDir: string, root: string) => Promise<void>): Promise<void> {
  const root = tmp(prefix);
  const syncDir = join(root, '.knowledge-graph', 'sync');
  mkdirSync(join(syncDir, 'chunks'), { recursive: true });
  const s = await createStorage('kuzu', join(root, '.knowledge-graph', 'data', 'knowledge'));
  try { await fn(s, syncDir, root); }
  catch (e) { console.error(`  💥 ${e instanceof Error ? e.stack : e}`); failed++; }
  finally { await s.close(); rmSync(root, { recursive: true, force: true }); }
}

// ---------------------------------------------------------------- Part A (A1)
async function partA(): Promise<void> {
  console.error('\n📋 Part A: the sync_extra column, IStorage.dbPath (A1)');
  await withDb('kg-base-a-', async (s, _syncDir, root) => {
    assert(s.dbPath === join(root, '.knowledge-graph', 'data', 'knowledge'), 'IStorage.dbPath is the path the storage was opened at', s.dbPath);
    const extra = '{"x_future":{"a":1}}';
    await s.createChunk(input('x1', { sync_extra: extra }));
    await s.createChunk(input('x2'));
    assert((await s.getChunk('x1'))?.sync_extra === extra, 'createChunk + getChunk keep sync_extra');
    assert((await s.getChunk('x2'))?.sync_extra === '', 'a chunk created without it reads ""');
    assert((await s.findChunkBySyncId('sync-x1'))?.sync_extra === extra, 'findChunkBySyncId returns it');
    assert((await s.listChunks({}, 10)).find((c) => c.id === 'x1')?.sync_extra === extra, 'listChunks returns it');
    await s.updateChunk('x1', { summary: 'set path' });
    assert((await s.getChunk('x1'))?.sync_extra === extra, 'updateChunk (SET path) keeps it');
    await s.updateChunk('x1', { embedding: ZERO, content: 'new content' });
    assert((await s.getChunk('x1'))?.sync_extra === extra, 'updateChunk (embedding path: delete + re-create) keeps it');
    await s.updateChunk('x1', { sync_extra: '' });
    assert((await s.getChunk('x1'))?.sync_extra === '', 'updateChunk can clear it');
  });
}

// ---------------------------------------------------------------- Part B (A2)
async function partB(): Promise<void> {
  console.error('\n📋 Part B: status file, kg_format, manifestTrackedLine (A2)');
  const dir = tmp('kg-base-b-');
  try {
    const syncDir = join(dir, 'sync');
    mkdirSync(join(syncDir, 'chunks'), { recursive: true });
    // LOW-4: the status file's temp file (write + rename) is per-machine too.
    const gi = join(dir, 'giproj');
    mkdirSync(join(gi, '.git'), { recursive: true });
    ensureGitignoreEntries(gi);
    assert(readFileSync(join(gi, '.gitignore'), 'utf-8').split('\n').includes('.knowledge-graph/sync/.status.json.tmp'), 'ensureGitignoreEntries lists sync/.status.json.tmp');
    const sp = join(syncDir, '.status.json');
    let s = status.readStatus(syncDir);
    assert(s.git_conflict.length === 0 && s.export_refused === null && Array.isArray(s.export_failed) && Array.isArray(s.import_deferred) && s.import_failed === null, 'readStatus: the empty shape of spec 6 when the file is missing');

    writeFileSync(join(syncDir, 'chunks', 'a.json'), '<<<<<<< ours');
    writeFileSync(join(syncDir, 'chunks', 'b.json'), '{"ok":1}');
    s = status.refreshStatus(syncDir, { gitConflictAdd: ['chunks/a.json', 'chunks/b.json', 'chunks/gone.json'] });
    assert(JSON.stringify(s.git_conflict) === '["chunks/a.json"]' && existsSync(sp), 'refreshStatus keeps only listed files that exist and do not parse');
    const onDisk = JSON.parse(readFileSync(sp, 'utf-8'));
    assert(!!onDisk.updated_at && 'export_failed' in onDisk && 'import_deferred' in onDisk && 'import_failed' in onDisk, 'the file has every key of spec 6', JSON.stringify(onDisk));

    s = status.refreshStatus(syncDir, { exportRefused: 'this project needs kg format 2, this kg has 1: update kg' });
    assert(s.export_refused?.includes('needs kg format 2') === true && s.git_conflict.length === 1, 'exportRefused set, git_conflict kept');
    writeFileSync(join(syncDir, 'chunks', 'a.json'), '{"fixed":true}');
    s = status.refreshStatus(syncDir, { exportRefused: null });
    assert(s.git_conflict.length === 0 && s.export_refused === null && !existsSync(sp), 'nothing to report -> the file is deleted (decision 6)');
    s = status.refreshStatus(syncDir, {});
    assert(!existsSync(sp), 'an empty refresh writes no file');

    // kg_format
    const cfg = join(dir, 'config.json');
    writeFileSync(cfg, JSON.stringify({ version: 2, project_id: 'p', project_name: 'p' }, null, 2) + '\n');
    assert(KG_FORMAT >= 7 && kgf.readProjectFormat(cfg) === 0, 'KG_FORMAT is at least 7; a config without kg_format reads as 0');
    assert(kgf.readProjectFormat(join(dir, 'missing.json')) === 0, 'a missing config reads as 0');
    assert(kgf.raiseProjectFormat(cfg, 1) === true && JSON.parse(readFileSync(cfg, 'utf-8')).kg_format === 1 && JSON.parse(readFileSync(cfg, 'utf-8')).project_id === 'p', 'raiseProjectFormat writes kg_format and keeps the other keys');
    const m0 = statSync(cfg).mtimeMs;
    await sleep(20);
    assert(kgf.raiseProjectFormat(cfg, 1) === false && statSync(cfg).mtimeMs === m0, 'equal format: no write');
    writeFileSync(cfg, JSON.stringify({ version: 2, kg_format: 3 }));
    assert(kgf.raiseProjectFormat(cfg, 1) === false && kgf.readProjectFormat(cfg) === 3, 'a newer project is never lowered');
    assert(kgf.formatRefusal(3, 1) === 'this project needs kg format 3, this kg has 1: update kg' && kgf.formatRefusal(1, 1) === null && kgf.formatRefusal(0, 1) === null, 'formatRefusal: text only when the project is newer');
    assert(kgf.writeGuardFor(cfg, 1)() !== null && kgf.writeGuardFor(cfg, 3)() === null, 'writeGuardFor reads the config at each call');
    mkdirSync(join(dir, 'proj', '.knowledge-graph'), { recursive: true });
    writeFileSync(join(dir, 'proj', '.knowledge-graph', 'config.json'), JSON.stringify({ kg_format: 5 }));
    assert(kgf.initFormatRefusal(join(dir, 'proj'), 1)?.includes('needs kg format 5') === true && kgf.initFormatRefusal(join(dir, 'none'), 1) === null, 'initFormatRefusal: refuses an existing newer project only');

    // manifestTrackedLine
    const repo = join(dir, 'repo');
    mkdirSync(join(repo, '.knowledge-graph', 'sync'), { recursive: true });
    spawnSync('git', ['init', '-q'], { cwd: repo });
    writeFileSync(join(repo, '.knowledge-graph', 'sync', 'manifest.json'), '{}');
    assert(status.manifestTrackedLine(repo) === null, 'untracked manifest: no line');
    spawnSync('git', ['add', '.knowledge-graph/sync/manifest.json'], { cwd: repo });
    const line = status.manifestTrackedLine(repo) ?? '';
    assert(line.includes('git rm --cached .knowledge-graph/sync/manifest.json') && line.includes('git checkout -- .knowledge-graph/sync/manifest.json'), 'tracked manifest: the owner step and the teammate step (decision 10)', line);
    assert(status.manifestTrackedLine(join(dir, 'proj')) === null, 'not a git work tree: no line');
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

// ---------------------------------------------------------------- Part E (A5)
function cli(args: string[], cwd: string, home: string): { code: number; out: string } {
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, KG_SESSIONS_DIR: join(home, 'sessions'), OLLAMA_URL: 'http://127.0.0.1:9' };
  delete env.CLAUDE_PROJECT_DIR; // the CLI starts its project walk at $CLAUDE_PROJECT_DIR when set; here it must start at cwd
  const r = spawnSync('npx', ['tsx', join(ROOT, 'src', 'cli.ts'), ...args], { cwd, encoding: 'utf-8', env });
  return { code: r.status ?? 1, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

async function partE(): Promise<void> {
  console.error('\n📋 Part E: kg init refusal, doctor line, the conflict hook text (A5)');
  const dir = tmp('kg-base-e-');
  const home = join(dir, 'home');
  mkdirSync(home, { recursive: true });
  try {
    // kg init writes kg_format; an existing newer project is refused (R9).
    const fresh = join(dir, 'fresh');
    mkdirSync(fresh);
    let r = cli(['init'], fresh, home);
    assert(r.code === 0 && JSON.parse(readFileSync(join(fresh, '.knowledge-graph', 'config.json'), 'utf-8')).kg_format === KG_FORMAT, 'kg init writes kg_format', r.out);
    const newer = join(dir, 'newer');
    mkdirSync(join(newer, '.knowledge-graph'), { recursive: true });
    writeFileSync(join(newer, '.knowledge-graph', 'config.json'), JSON.stringify({ version: 2, project_id: 'n', project_name: 'n', kg_format: 99 }));
    r = cli(['init'], newer, home);
    assert(r.code === 1 && r.out.includes(`this project needs kg format 99, this kg has ${KG_FORMAT}: update kg`), 'kg init refuses a newer project (R9)', r.out);
    // Gate D G1: the catch-up kg init raises an older project's kg_format, so an older kg cannot put its artifacts back.
    const older = join(dir, 'older');
    mkdirSync(older);
    cli(['init'], older, home);
    const olderCfg = join(older, '.knowledge-graph', 'config.json');
    writeFileSync(olderCfg, JSON.stringify({ ...JSON.parse(readFileSync(olderCfg, 'utf-8')), kg_format: 2 }));
    r = cli(['init'], older, home);
    assert(r.code === 0 && JSON.parse(readFileSync(olderCfg, 'utf-8')).kg_format === KG_FORMAT && r.out.includes(`raised kg_format to ${KG_FORMAT}`), 'the catch-up kg init raises an older kg_format and says so', r.out);

    // kg doctor prints the tracked-manifest line (R7).
    const repo = join(dir, 'repo');
    mkdirSync(repo);
    spawnSync('git', ['init', '-q'], { cwd: repo });
    cli(['init'], repo, home);
    spawnSync('git', ['add', '-f', '.knowledge-graph/sync/manifest.json'], { cwd: repo });
    r = cli(['doctor'], repo, home);
    assert(r.out.includes('git rm --cached .knowledge-graph/sync/manifest.json'), 'kg doctor prints the tracked-manifest line', r.out.slice(-1500));
    spawnSync('git', ['rm', '-q', '--cached', '.knowledge-graph/sync/manifest.json'], { cwd: repo });
    r = cli(['doctor'], repo, home);
    assert(!r.out.includes('git rm --cached .knowledge-graph/sync/manifest.json'), 'no line once it is untracked');

    // The conflict hook prints kind and fields (R3), never the old lifecycle keys.
    const hp = join(dir, 'hookproj');
    mkdirSync(join(hp, '.knowledge-graph', 'sync'), { recursive: true });
    writeFileSync(join(hp, '.knowledge-graph', 'config.json'), JSON.stringify({ project_id: 'h', project_name: 'h' }));
    const setup = spawnSync('bash', [join(ROOT, 'scripts', 'setup-hooks.sh')], { cwd: hp, encoding: 'utf-8', env: { ...process.env, HOME: home } });
    assert(setup.status === 0, 'setup-hooks.sh installs into a temp project', setup.stderr);
    writeFileSync(join(hp, '.knowledge-graph', 'sync', '.conflicts.json'), JSON.stringify([
      { sync_id: 'abcdef1234567', kind: 'edit', summary: 'rule one', fields: ['summary', 'lifecycle'], local_updated: '2026-12-09T01:00:00Z', remote_updated: '2026-12-09T02:00:00Z', detected_at: '2026-12-09T03:00:00Z' },
      { sync_id: '9876543210ab', kind: 'delete', summary: 'rule two', fields: [], local_updated: '2026-12-09T01:00:00Z', remote_updated: '', detected_at: '2026-12-09T03:00:00Z' },
    ]));
    const hook = spawnSync('bash', [join(hp, '.claude', 'hooks', 'kg-sync-conflict-check.sh')], { cwd: hp, input: '{}', encoding: 'utf-8', env: { ...process.env, HOME: home, CLAUDE_PROJECT_DIR: hp } });
    const text = `${hook.stdout}${hook.stderr}`;
    assert(text.includes('SYNC CONFLICTS DETECTED') && text.includes('edit') && text.includes('summary, lifecycle') && text.includes('delete') && text.includes('kg sync resolve abcdef12 keep-local'), 'hook: kind, fields and the resolve commands', text.slice(0, 1500));
    assert(!text.includes('null') && !text.includes('lifecycle states between local DB'), 'hook: no old lifecycle wording, no null', text.slice(0, 1500));
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

// ---------------------------------------------------------------- Part C (A3)
async function partC(): Promise<void> {
  console.error('\n📋 Part C: the auto-exporter under R3/R4/R5/R6/R9 (A3)');
  await withDb('kg-base-c-', async (s, syncDir) => {
    for (const id of ['c1', 'c2', 'c3']) await s.createChunk(input(id));
    await s.createRelation('c1', 'c2', 'DEPENDS_ON');
    await exportAll(s, syncDir);
    await importAll(syncDir, s, embedder, linker, {} as any);
    const file = (id: string) => join(syncDir, 'chunks', `sync-${id}.json`);
    let refusal: string | null = null;
    const exporter = createAutoExporter(s, syncDir, {
      beforeWrite: (protect) => importIfNewer(syncDir, s, embedder, linker, {} as any, { protectSyncIds: protect }).then(() => undefined),
      writeGuard: () => refusal,
    });
    try {
      // R5: a confidence-only change queues an export that writes nothing.
      const m1 = statSync(file('c1')).mtimeMs;
      await sleep(20);
      await s.updateChunk('c1', { confidence: 0.9, validation_count: 1 });
      exporter.queueChunkExport('c1');
      await exporter.flush();
      assert(statSync(file('c1')).mtimeMs === m1, 'R5: knowledge_validate touches no file');

      // R9: under a refusal nothing is written (not even a removal) and the work stays queued.
      refusal = 'this project needs kg format 2, this kg has 1: update kg';
      await s.updateChunk('c2', { summary: 'refused edit', version: 2 });
      exporter.queueChunkExport('c2');
      exporter.queueChunkRemoval('sync-c3');
      await exporter.flush();
      const st = JSON.parse(readFileSync(join(syncDir, '.status.json'), 'utf-8'));
      assert(JSON.parse(readFileSync(file('c2'), 'utf-8')).summary === 'summary c2' && existsSync(file('c3')), 'R9: no write, no removal', JSON.stringify(st));
      assert(st.export_refused === refusal && exporter.pendingChunkIds().includes('c2'), 'R9: status export_refused, the chunk still pending');
      refusal = null;
      await exporter.flush();
      assert(JSON.parse(readFileSync(file('c2'), 'utf-8')).summary === 'refused edit' && !existsSync(file('c3')) && !existsSync(join(syncDir, '.status.json')), 'R9 lifted: the queued work is written, the status file cleared');

      // R3: a chunk listed in .conflicts.json is held, not written.
      writeFileSync(join(syncDir, '.conflicts.json'), JSON.stringify([{ sync_id: 'sync-c1', kind: 'edit', summary: 's', fields: ['summary'], local_updated: '', remote_updated: '', detected_at: '' }]));
      await s.updateChunk('c1', { summary: 'held', version: 2 });
      exporter.queueChunkExport('c1');
      await exporter.flush();
      assert(JSON.parse(readFileSync(file('c1'), 'utf-8')).summary === 'summary c1' && exporter.pendingChunkIds().includes('c1'), 'R3: held while the entry exists, still pending');
      rmSync(join(syncDir, '.conflicts.json'));
      await exporter.flush();
      assert(JSON.parse(readFileSync(file('c1'), 'utf-8')).summary === 'held' && !exporter.pendingChunkIds().includes('c1'), 'R3: written once the entry is gone');

      // R4: a marker file is never written over; the chunk stays pending and git_conflict lists it.
      writeFileSync(file('c2'), '<<<<<<< ours\n{}\n=======\n{}\n>>>>>>> theirs\n');
      const marker = readFileSync(file('c2'), 'utf-8');
      await s.updateChunk('c2', { summary: 'after markers', version: 3 });
      exporter.queueChunkExport('c2');
      await exporter.flush();
      assert(readFileSync(file('c2'), 'utf-8') === marker && exporter.pendingChunkIds().includes('c2'), 'R4: marker file byte-identical, chunk pending');
      assert(JSON.parse(readFileSync(join(syncDir, '.status.json'), 'utf-8')).git_conflict.includes('chunks/sync-c2.json'), 'R4: git_conflict in the status file');

      // R6: an edge refresh writes only the new edge file.
      const edgesDir = join(syncDir, 'edges');
      const before = new Map(readdirSync(edgesDir).map((f) => [f, statSync(join(edgesDir, f)).mtimeMs]));
      await sleep(20);
      await s.createRelation('c2', 'c1', 'DEPENDS_ON');
      exporter.queueEdgeRefresh();
      await exporter.flush();
      const after = readdirSync(edgesDir);
      assert(after.length === before.size + 1 && [...before].every(([f, m]) => statSync(join(edgesDir, f)).mtimeMs === m), 'R6: one new edge file, the others untouched');
    } finally { exporter.destroy(); }
  });
}

async function main(): Promise<void> {
  console.error('🧪 Sync base test');
  if (!only || only === 'A') await partA();
  if (!only || only === 'B') await partB();
  if (!only || only === 'E') await partE();
  if (!only || only === 'C') await partC();
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
}
main().catch((e) => { console.error('Fatal error:', e); process.exit(1); });
