#!/usr/bin/env npx tsx
/**
 * Sync problems are visible (team readiness sub-project 3, lane export). Source, temp folders, fake embedder, no Ollama.
 *   A  status helpers: refreshStatus keys, deferredIds, formatStatusLines, atomic write   (task V1)
 *   B  the exporter keeps a failed chunk queued, the shutdown record, the deferred hold  (task V2)
 *   D  the "KG sync problem" lines of `kg context` (no daemon) and kg sync status        (task V4)
 * Run one part: npx tsx scripts/sync-visible-test.ts B
 */
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, readdirSync, realpathSync, chmodSync } from 'fs';
import { join, dirname } from 'path';
import { tmpdir } from 'os';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { createStorage, type IStorage } from '../src/storage/interface.js';
import { EMBEDDING_DIMENSIONS } from '../src/types.js';
import * as status from '../src/sync/status.js';
import * as autoExport from '../src/sync/auto-export.js';
import { createAutoExporter } from '../src/sync/auto-export.js';
import { exportAll } from '../src/sync/export.js';
import { importAll } from '../src/sync/import.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const ZERO = new Array(EMBEDDING_DIMENSIONS).fill(0);
const only = process.argv[2];
const tmp = (p: string) => realpathSync(mkdtempSync(join(tmpdir(), p)));
const isRoot = () => process.getuid?.() === 0;

function input(id: string, extra: Record<string, unknown> = {}): any {
  return {
    id, sync_id: `sync-${id}`, content: `content of ${id}`, summary: `summary ${id}`,
    embedding: ZERO, source: null, category: 'fact', domain: 'test', importance: 'medium',
    layer: 'core-knowledge', keywords: ['visible'], entities: [], tags: [], version: 1,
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

// ---------------------------------------------------------------- Part A (V1)
async function partA(): Promise<void> {
  console.error('\n📋 Part A: status helpers (V1)');
  const dir = tmp('kg-vis-a-');
  try {
    const sync = join(dir, 'sync');
    mkdirSync(sync, { recursive: true });
    let s = status.refreshStatus(sync, { exportFailed: [
      { sync_id: 'bbbbbbbb-2', error: 'EACCES: permission denied', since: '2026-12-10T01:00:00.000Z', attempts: 2 },
      { sync_id: 'aaaaaaaa-1', error: 'ENOSPC', since: '2026-12-10T00:00:00.000Z', attempts: 1 },
    ] });
    assert(s.export_failed.map((f) => f.sync_id).join(',') === 'aaaaaaaa-1,bbbbbbbb-2', 'exportFailed replaces the list, sorted by sync_id');
    s = status.refreshStatus(sync, { importDeferred: [{ sync_id: 'cccccccc-3', reason: 'ollama_failed' }], importFailed: 'boom' });
    assert(s.export_failed.length === 2 && s.import_deferred.length === 1 && s.import_failed === 'boom', 'a patch keeps the fields it does not name');
    assert([...status.deferredIds(sync)].join(',') === 'cccccccc-3', 'deferredIds lists the deferred sync_ids');
    const lines = status.formatStatusLines(status.readStatus(sync));
    assert(lines[0] === 'Not exported: 2 chunk(s); the database keeps them and the next KG write retries', 'line: not exported', lines[0]);
    assert(lines[1] === '  aaaaaaaa  ENOSPC  (1 attempt(s) since 2026-12-10T00:00:00.000Z)', 'line: one failure', lines[1]);
    assert(lines.includes('Not imported yet: 1 pulled chunk(s); embedding failed (is Ollama running?); retried at the next KG call, at most every 30 s') && lines.includes('  cccccccc  ollama_failed'), 'lines: deferred', lines.join(' | '));
    assert(lines.includes('Import failed: boom'), 'line: import failed');
    status.refreshStatus(sync, { gitConflictAdd: [] });
    assert(status.readStatus(sync).import_failed === 'boom', 'a patch without importFailed keeps it');
    status.refreshStatus(sync, { exportFailed: [], importDeferred: [], importFailed: null });
    assert(!existsSync(join(sync, '.status.json')), 'the file is deleted once nothing is left to report');
    assert(status.formatStatusLines(status.readStatus(sync)).length === 0, 'no lines without a file');
    status.refreshStatus(sync, { importFailed: 'again' });
    assert(!readdirSync(sync).some((f) => f.endsWith('.tmp')), 'no temp file left behind (atomic write)');
    assert(status.readStatus(sync).import_failed === 'again', 'the atomic write is readable');

    // TR6 P5: git_conflict is judged when read: a listed file with no markers left drops out at once.
    mkdirSync(join(sync, 'chunks'), { recursive: true });
    const cf = join(sync, 'chunks', 'conf-1.json');
    writeFileSync(cf, '<<<<<<< HEAD\n{"a":1}\n=======\n{"a":2}\n>>>>>>> theirs\n');
    status.refreshStatus(sync, { gitConflictAdd: ['chunks/conf-1.json'] });
    assert(status.readStatus(sync).git_conflict.join(',') === 'chunks/conf-1.json', 'P5: a file with markers is listed');
    writeFileSync(cf, '{"a":2}\n');   // the person resolved the markers; no import has run
    assert(status.readStatus(sync).git_conflict.length === 0, 'P5: after the markers are resolved readStatus drops the file without an import');
    assert(!status.formatStatusLines(status.readStatus(sync)).some((l) => l.startsWith('Unreadable sync files')), 'P5: kg sync status prints no unreadable-files line');

    // One rule for write and read: a listed file that exists and does not parse is listed, with or without conflict lines (R-8, R-9).
    const bf = join(sync, 'chunks', 'broken-1.json');
    writeFileSync(bf, '{"a":');   // cut off, no conflict lines
    status.refreshStatus(sync, { gitConflictAdd: ['chunks/broken-1.json'] });
    assert(status.readStatus(sync).git_conflict.join(',') === 'chunks/broken-1.json', 'R-8: a broken file without conflict lines is listed on read', JSON.stringify(status.readStatus(sync).git_conflict));
    const brokenLines = status.formatStatusLines(status.readStatus(sync));
    assert(brokenLines[0] === 'Unreadable sync files: 1 file(s) (git conflict lines or broken JSON); fix them in git and commit' && brokenLines[1] === '  chunks/broken-1.json', 'R-9: the heading names both causes, then one indented line per file', brokenLines.join(' | '));
    writeFileSync(bf, '{"a":1}\n');   // parses again
    assert(status.readStatus(sync).git_conflict.length === 0, 'R-8: a file that parses again drops out on read');
    writeFileSync(bf, '{"a":');
    status.refreshStatus(sync, { gitConflictAdd: ['chunks/broken-1.json'] });
    rmSync(bf);
    assert(status.readStatus(sync).git_conflict.length === 0, 'E-3: a listed file that was deleted is not listed');
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

// ---------------------------------------------------------------- Part B (V2)
async function partB(): Promise<void> {
  console.error('\n📋 Part B: the exporter keeps a failed chunk queued, the shutdown record, the deferred hold (V2)');
  if (isRoot()) { console.error('  ⏭️  running as root: chmod cannot force a write failure, Part B skipped'); return; }
  await withDb('kg-vis-b-', async (s, syncDir) => {
    const chunks = join(syncDir, 'chunks');
    for (const id of ['b1', 'b2', 'b3']) await s.createChunk(input(id));
    const file = (id: string) => join(chunks, `sync-${id}.json`);
    const ex = createAutoExporter(s, syncDir);
    try {
      chmodSync(chunks, 0o555);
      try {
        ex.queueChunkExport('b1');
        await ex.flush();
        let st = status.readStatus(syncDir);
        assert(!existsSync(file('b1')) && ex.pendingChunkIds().includes('b1'), 'a write that throws stays queued');
        const f1 = st.export_failed[0];
        assert(st.export_failed.length === 1 && f1.sync_id === 'sync-b1' && f1.attempts === 1 && /EACCES|permission/i.test(f1.error), 'export_failed lists it', JSON.stringify(st));
        await ex.flush();
        st = status.readStatus(syncDir);
        assert(st.export_failed[0]?.attempts === 2 && st.export_failed[0]?.since === f1.since, 'the next flush retries: attempts 2, since kept', JSON.stringify(st));
      } finally { chmodSync(chunks, 0o755); }
      await ex.flush();
      assert(existsSync(file('b1')) && !ex.pendingChunkIds().includes('b1') && !existsSync(join(syncDir, '.status.json')), 'after the fix: written, unqueued, status file gone');

      // R8: a deferred chunk is never exported while listed, neither by the exporter nor by exportAll.
      status.refreshStatus(syncDir, { importDeferred: [{ sync_id: 'sync-b2', reason: 'ollama_failed' }] });
      ex.queueChunkExport('b2');
      await ex.flush();
      assert(!existsSync(file('b2')) && ex.pendingChunkIds().includes('b2'), 'the exporter holds a deferred chunk');
      await exportAll(s, syncDir);
      assert(!existsSync(file('b2')) && existsSync(file('b3')), 'exportAll skips a deferred chunk and writes the rest');
      status.refreshStatus(syncDir, { importDeferred: [] });
      await ex.flush();
      assert(existsSync(file('b2')), 'written once it is no longer deferred');
    } finally { ex.destroy(); }

    // Shutdown: what is still queued goes to the status file; the next exporter re-queues it.
    await s.updateChunk('b3', { summary: 'b3 changed' });
    const refusing = createAutoExporter(s, syncDir, { writeGuard: () => 'refused for the test' });
    refusing.queueChunkExport('b3');
    await autoExport.drainAndFlush(refusing, (fn) => fn(), 1000);
    let st = status.readStatus(syncDir);
    const e3 = st.export_failed.find((f) => f.sync_id === 'sync-b3');
    assert(!!e3 && e3.attempts === 0 && e3.error === 'not written before the daemon stopped', 'drainAndFlush records the still-queued chunk', JSON.stringify(st));
    const next = createAutoExporter(s, syncDir);
    try {
      assert((await next.requeueFailed()) === 1 && next.pendingChunkIds().includes('b3'), 'requeueFailed queues it again');
      await next.flush();
      assert(JSON.parse(readFileSync(file('b3'), 'utf-8')).summary === 'b3 changed', 'the re-queued chunk is written');
      st = status.readStatus(syncDir);
      assert(st.export_failed.length === 0 && st.export_refused === null, 'and leaves export_failed', JSON.stringify(st));
    } finally { next.destroy(); }

    // A held chunk (conflict) is not recorded at shutdown: kg sync resolve writes it (decision 4).
    writeFileSync(join(syncDir, '.conflicts.json'), JSON.stringify([{ sync_id: 'sync-b2', kind: 'edit', summary: 'b2', fields: ['summary'], local_updated: '', remote_updated: '', detected_at: '' }]));
    const held = createAutoExporter(s, syncDir);
    held.queueChunkExport('b2');
    await autoExport.drainAndFlush(held, (fn) => fn(), 1000);
    assert(!status.readStatus(syncDir).export_failed.some((f) => f.sync_id === 'sync-b2'), 'a chunk held by .conflicts.json is not recorded at shutdown');
  });
}

// ---------------------------------------------------------------- Part D (V4)
function cli(args: string[], cwd: string, home: string, input?: string): { code: number; out: string; stdout: string } {
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, TMPDIR: home, KG_SESSIONS_DIR: join(home, 'sessions'), OLLAMA_URL: 'http://127.0.0.1:9' };
  delete env.CLAUDE_PROJECT_DIR; // the CLI starts its project walk at $CLAUDE_PROJECT_DIR when set; here it must start at cwd
  const r = spawnSync('npx', ['tsx', join(ROOT, 'src', 'cli.ts'), ...args], { cwd, encoding: 'utf-8', env, input });
  return { code: r.status ?? 1, out: `${r.stdout ?? ''}${r.stderr ?? ''}`, stdout: r.stdout ?? '' };
}

async function partD(): Promise<void> {
  console.error('\n📋 Part D: the kg context lines and kg sync status (V4)');
  const dir = tmp('kg-vis-d-');
  const home = join(dir, 'home');
  mkdirSync(home, { recursive: true });
  try {
    const hp = join(dir, 'proj');
    const syncDir = join(hp, '.knowledge-graph', 'sync');
    mkdirSync(join(syncDir, 'chunks'), { recursive: true });
    writeFileSync(join(hp, '.knowledge-graph', 'config.json'), JSON.stringify({ version: 2, project_id: 'v', project_name: 'v', kg_format: 1 }));
    const hook = (prompt = ''): { code: number; out: string } => {
      const r = cli(['context'], hp, home, JSON.stringify({ session_id: 'vis-d', prompt }));
      return { code: r.code, out: r.stdout };
    };
    const contextOf = (out: string): string => { try { return JSON.parse(out).hookSpecificOutput.additionalContext as string; } catch { return ''; } };

    let h = hook();
    assert(h.code === 0 && h.out.trim() === '', 'no status file, no conflicts: kg context prints nothing', h.out);
    let r = cli(['sync', 'status'], hp, home);
    assert(r.code === 0 && r.out.includes('Problems:       none'), 'kg sync status: Problems none', r.out);

    status.refreshStatus(syncDir, {
      exportFailed: [{ sync_id: 'aaaaaaaa-1111', error: "EACCES: permission denied, open 'x.json'", since: '2026-12-10T01:00:00.000Z', attempts: 3 }],
      importDeferred: [{ sync_id: 'bbbbbbbb-2222', reason: 'ollama_failed' }],
      exportRefused: 'this project needs kg format 9, this kg has 1: update kg',
      importFailed: 'boom',
    });
    h = hook();
    let ctx = contextOf(h.out);
    assert(h.code === 0 && ctx.includes('KG sync problem: 1 chunk(s) not exported') && ctx.includes('aaaaaaaa') && ctx.includes('3 attempt(s)'), 'hook: export_failed line', ctx || h.out);
    assert(ctx.includes('KG sync problem: 1 pulled chunk(s) not imported yet') && ctx.includes('bbbbbbbb (ollama_failed)'), 'hook: import_deferred line', ctx);
    assert(ctx.includes('KG sync problem: export refused: this project needs kg format 9') && ctx.includes('KG sync problem: import failed: boom'), 'hook: export_refused and import_failed lines', ctx);
    assert(!ctx.includes('RESOLVE BEFORE PROCEEDING'), 'hook: status problems alone do not block', ctx);

    writeFileSync(join(syncDir, '.conflicts.json'), JSON.stringify([{ sync_id: 'cccccccc3333', kind: 'edit', summary: 'rule', fields: ['summary'], local_updated: '2026-12-09T01:00:00Z', remote_updated: '2026-12-09T02:00:00Z', detected_at: '2026-12-09T03:00:00Z' }]));
    ctx = contextOf(hook().out);
    assert(ctx.includes('SYNC CONFLICTS DETECTED') && ctx.includes('kg sync resolve cccccccc keep-local') && ctx.includes('KG sync problem: 1 chunk(s) not exported'), 'hook: conflicts and status problems together', ctx);

    // EV-9: no daemon, one JSON answer, the conflict text first and then the block (a standing rule gives a Check line).
    h = hook('from now on always write the failing test first');
    ctx = contextOf(h.out);
    assert(h.out.trim().split('\n').length === 1 && ctx.startsWith('SYNC CONFLICTS DETECTED') && ctx.indexOf('<kg hook="prompt">') > ctx.indexOf('KG sync problem') && ctx.endsWith('</kg>'), 'EV-9: conflict text first, then the block, one JSON answer', ctx || h.out);

    // E-17: a git conflict, a held chunk and a failed export at the same time: all three, conflict first.
    mkdirSync(join(syncDir, 'edges'), { recursive: true });
    writeFileSync(join(syncDir, 'chunks', 'marked.json'), '<<<<<<< HEAD\n{}\n=======\n{}\n>>>>>>> other\n');
    ctx = contextOf(hook().out);
    const at = ['GIT MERGE CONFLICTS in knowledge-graph sync files (1 file(s)):\n  - marked.json\n\n', 'KG SYNC CONFLICTS (1 chunk(s) held back', 'KG sync problem: 1 chunk(s) not exported'].map((t) => ctx.indexOf(t));
    assert(at[0] >= 0 && at[0] < at[1] && at[1] < at[2], 'E-17: all three texts, git conflict first', `${at} ${ctx}`);
    assert(!ctx.includes('\\n'), 'real line breaks, no literal backslash-n', ctx);
    rmSync(join(syncDir, 'chunks', 'marked.json'));

    // R-15: a failure after the notice keeps it. The mark of a dead `kg compact` cannot be removed from a read-only folder.
    const kgDir = join(hp, '.knowledge-graph');
    writeFileSync(join(kgDir, 'compact.lock'), JSON.stringify({ pid: 2 ** 30, started_at: '2026-12-01T00:00:00.000Z' }));
    chmodSync(kgDir, 0o500);
    try {
      h = hook('why does the export of the sync folder fail on this machine');
      ctx = contextOf(h.out);
      assert(h.code === 0 && ctx.startsWith('SYNC CONFLICTS DETECTED') && existsSync(join(kgDir, 'compact.lock')), 'a failure after the notice: the answer still carries the notice', `${h.code} ${h.out}`);
    } finally { chmodSync(kgDir, 0o700); rmSync(join(kgDir, 'compact.lock'), { force: true }); }

    r = cli(['sync', 'status'], hp, home);
    assert(r.out.includes('Not exported: 1 chunk(s)') && r.out.includes('aaaaaaaa') && r.out.includes('Not imported yet: 1 pulled chunk(s)') && r.out.includes('Export refused:') && r.out.includes('Import failed: boom'), 'kg sync status lists every problem', r.out);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

// ---------------------------------------------------------------- Part E (packet dogfood6b, E-5)
async function partE(): Promise<void> {
  console.error('\n📋 Part E: an import names a broken link file (E-5)');
  await withDb('kg-vis-e-', async (s, syncDir) => {
    await s.createChunk(input('a'));
    await s.createChunk(input('b'));
    await exportAll(s, syncDir);
    mkdirSync(join(syncDir, 'edges'), { recursive: true });
    writeFileSync(join(syncDir, 'edges', 'good-edge.json'), JSON.stringify({ from_sync_id: 'sync-a', relation: 'relates_to', to_sync_id: 'sync-b' }));
    writeFileSync(join(syncDir, 'edges', 'cut-edge.json'), '{"from_sync_id": "sync-a", "rel');
    writeFileSync(join(syncDir, 'edges', 'marker-edge.json'), '<<<<<<< HEAD\n{"from_sync_id": "x"}\n=======\n{"from_sync_id": "y"}\n>>>>>>> branch\n');
    writeFileSync(join(syncDir, 'edges', '.DS_Store'), 'x');
    const r = await importAll(syncDir, s, { embed: async () => ZERO } as any, { relinkChunk: async () => [] } as any, {} as any);
    const statusPath = join(syncDir, '.status.json');
    const raw = (existsSync(statusPath) ? JSON.parse(readFileSync(statusPath, 'utf-8')) : { git_conflict: [] }) as { git_conflict: string[] };
    assert(raw.git_conflict.includes('edges/cut-edge.json'), 'the cut-off edge file is in the conflict list', JSON.stringify(raw.git_conflict));
    assert(status.readStatus(syncDir).git_conflict.includes('edges/marker-edge.json'), 'an edge file with merge markers shows in kg sync status', JSON.stringify(status.readStatus(syncDir).git_conflict));
    assert(status.readStatus(syncDir).git_conflict.includes('edges/cut-edge.json'), 'the cut-off edge file shows in kg sync status through readStatus', JSON.stringify(status.readStatus(syncDir).git_conflict));
    const heading = status.formatStatusLines(status.readStatus(syncDir))[0];
    assert(heading === 'Unreadable sync files: 2 file(s) (git conflict lines or broken JSON); fix them in git and commit', 'kg sync status names both the cut-off and the marker file under one heading', heading);
    assert(!raw.git_conflict.some((f) => f.includes('DS_Store')) && !raw.git_conflict.includes('edges/good-edge.json'), 'a .DS_Store and the good edge are not in the conflict list', JSON.stringify(raw.git_conflict));
    assert(r.new_edges === 1, 'the good edge is imported as today', String(r.new_edges));
  });
}

async function main(): Promise<void> {
  console.error('🧪 Sync visible test');
  if (!only || only === 'A') await partA();
  if (!only || only === 'B') await partB();
  if (!only || only === 'D') await partD();
  if (!only || only === 'E') await partE();
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
}
main().catch((e) => { console.error('Fatal error:', e); process.exit(1); });
