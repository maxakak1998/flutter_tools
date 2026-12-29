#!/usr/bin/env npx tsx
/**
 * Every JSON file kg writes under sync/ is written whole (Epic knowle-zw1xu56): a reader that opened the file before a save
 * reads the complete old text, a new reader the complete new text. No loop and no sleep: the test holds the old file open and
 * lets kg save. A write into the final file shows the new text through the old handle. Temp KuzuDB, no daemon, no Ollama.
 */
import { closeSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { spawn, spawnSync } from 'child_process';
import { createStorage, type IStorage } from '../src/storage/interface.js';
import { EMBEDDING_DIMENSIONS } from '../src/types.js';
import { exportAll, exportChunkToFile, syncEdgeFiles } from '../src/sync/export.js';
import { exportAttachment } from '../src/sync/attachment-sync.js';
import { recordSelfWrites } from '../src/sync/self-writes.js';
import { createAutoExporter } from '../src/sync/auto-export.js';
import { importAll, persistConflicts, removeConflict } from '../src/sync/import.js';
import { checkForNewerSyncFiles } from '../src/sync/sync-gate.js';
import { computeEdgeHash, type SyncManifest } from '../src/sync/format.js';
import { ensureGitignoreEntries } from '../src/project.js';

const ROOT = new URL('..', import.meta.url).pathname;
let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const ZERO = new Array(EMBEDDING_DIMENSIONS).fill(0);
const embedder = { embed: async () => ZERO } as any;
const linker = { relinkChunk: async () => [] } as any;

async function seed(storage: IStorage, id: string): Promise<void> {
  await storage.createChunk({
    id, sync_id: `sync-${id}`, content: `content of ${id}`, summary: `summary ${id}`, embedding: ZERO, source: null, category: 'fact', domain: 'test',
    importance: 'medium', layer: 'core-knowledge', keywords: ['k'], entities: [], tags: [], version: 1, confidence: 0.5, validation_count: 0,
    refutation_count: 0, last_validated_at: '', lifecycle: 'active', access_count: 0,
  } as any);
}

/** Holds `file` (with `old` in it) open, runs `save`, and reads through both the old handle and the path. */
async function heldOpen(file: string, old: string, save: () => unknown, name: string): Promise<void> {
  writeFileSync(file, old);
  const fd = openSync(file, 'r');
  try {
    await save();
    const held = readFileSync(fd, 'utf-8');
    const fresh = readFileSync(file, 'utf-8');
    let parsed = true;
    try { JSON.parse(fresh); } catch { parsed = false; }
    assert(held === old && fresh !== old && parsed, `R-9: ${name}: the open reader gets the old text, a new one the new text`, `held=${JSON.stringify(held.slice(0, 60))} fresh=${JSON.stringify(fresh.slice(0, 60))}`);
  } finally { closeSync(fd); }
}

const leftovers = (dir: string): string[] => readdirSync(dir, { recursive: true }).map(String).filter(n => /(^|\/)\.write-.*\.tmp$/.test(n));

async function main(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'kg-whole-write-'));
  const syncDir = join(dir, 'sync');
  mkdirSync(join(syncDir, 'chunks'), { recursive: true });
  mkdirSync(join(syncDir, 'edges'), { recursive: true });
  mkdirSync(join(syncDir, 'attachments'), { recursive: true });
  const storage = await createStorage('kuzu', join(dir, 'data', 'knowledge'));
  const manifestPath = join(syncDir, 'manifest.json');
  const manifest = (): SyncManifest => JSON.parse(readFileSync(manifestPath, 'utf-8'));
  const oldManifest = JSON.stringify({ format_version: 1, last_export_at: 'old', last_import_at: '', chunk_count: 0, edge_count: 0 });
  try {
    console.error('\n📋 R-9: each file kind');
    await seed(storage, 'c1'); await seed(storage, 'c2');
    const chunk = (await storage.getChunk('c1'))!;
    await heldOpen(join(syncDir, 'chunks', 'sync-c1.json'), JSON.stringify({ sync_id: 'sync-c1', content: 'old' }) + '\n', () => exportChunkToFile(chunk, syncDir), 'a chunk');
    await storage.createRelation('c1', 'c2', 'relates_to');
    const edgePath = join(syncDir, 'edges', `${computeEdgeHash('sync-c1', 'relates_to', 'sync-c2')}.json`);
    await heldOpen(edgePath, '{ a half written edge', () => syncEdgeFiles(storage, syncDir), 'an edge');
    const sha = 'a'.repeat(64);
    await heldOpen(join(syncDir, 'attachments', `${sha}.json`), '{"old":true}\n', () => exportAttachment({ sha256: sha, filename: 'x.png', mime: 'image/png', size_bytes: 1 } as any, syncDir), 'an attachment');
    await heldOpen(manifestPath, oldManifest, () => exportAll(storage, syncDir), 'the manifest, written by the export');
    await heldOpen(manifestPath, oldManifest, () => recordSelfWrites(syncDir, [], { last_export_at: 'new' }), 'the manifest, written by the self-write ledger');
    await heldOpen(manifestPath, oldManifest, () => importAll(syncDir, storage, embedder, linker, {} as any), 'the manifest, written by the import');
    const conflicts = join(syncDir, '.conflicts.json');
    const entry = (id: string) => ({ sync_id: id, kind: 'edit', fields: [], local_updated: '', remote_updated: '' });
    await heldOpen(conflicts, JSON.stringify([entry('11111111-old')]), () => persistConflicts(syncDir, [entry('22222222-new') as any]), 'the conflict list');
    await heldOpen(conflicts, JSON.stringify([entry('33333333-a'), entry('44444444-b')]), () => removeConflict(syncDir, '33333333-a'), 'the conflict list after a resolve');
    assert(leftovers(syncDir).length === 0, 'R-10 / AC-8: no .write-*.tmp file is left', leftovers(syncDir).join());

    console.error('\n📋 R-10: the import gate still takes kg\'s own saves for its own');
    rmSync(conflicts, { force: true });
    await exportAll(storage, syncDir);
    await importAll(syncDir, storage, embedder, linker, {} as any);
    await storage.updateChunk('c1', { summary: 'summary c1 v2' });
    const auto = createAutoExporter(storage, syncDir); // the daemon's flush keeps last_import_at, as a full export does not
    auto.queueChunkExport('c1');
    await auto.flush();
    auto.destroy();
    const m = manifest();
    assert(checkForNewerSyncFiles(syncDir, m.last_import_at, m.self_writes) === false, 'R-10: our own saves leave the gate closed', JSON.stringify(m.self_writes?.dirs));

    console.error('\n📋 E-13: a save that fails');
    const target = join(syncDir, 'attachments', `${'b'.repeat(64)}.json`);
    mkdirSync(join(target, 'in'), { recursive: true });
    let error = '';
    try { exportAttachment({ sha256: 'b'.repeat(64), filename: 'y', mime: 'm', size_bytes: 1 } as any, syncDir); } catch (e) { error = (e as Error).message; }
    assert(!!error && leftovers(syncDir).length === 0, 'E-13: the error reaches the caller and no .write-*.tmp is left', `${error} ${leftovers(syncDir).join()}`);

    console.error('\n📋 E-14: two programs save the same file');
    const mod = await import('../src/sync/write-file.js' as string).catch(() => null) as { tempPathFor?: (p: string) => string } | null;
    const shared = join(syncDir, 'chunks', 'same.json');
    const script = `import('${join(ROOT, 'src/sync/write-file.ts')}').then(m => { process.stdout.write(m.tempPathFor(${JSON.stringify(shared)})); for (let i = 0; i < 200; i++) m.writeFileWhole(${JSON.stringify(shared)}, JSON.stringify({ i, pad: 'x'.repeat(5000) })); });`;
    const run = (): Promise<{ code: number | null; out: string }> => new Promise(resolve => {
      const c = spawn(join(ROOT, 'node_modules', '.bin', 'tsx'), ['-e', script], { stdio: ['ignore', 'pipe', 'ignore'] });
      let out = ''; c.stdout.on('data', d => { out += d; }); c.on('close', code => resolve({ code, out }));
    });
    const [a, b] = await Promise.all([run(), run()]);
    let parsed = false;
    try { parsed = JSON.parse(readFileSync(shared, 'utf-8')).i === 199; } catch { /* no file or not JSON */ }
    assert(!!mod?.tempPathFor && a.code === 0 && b.code === 0 && a.out !== b.out && /\.write-\d+\.tmp$/.test(a.out) && parsed, 'E-14: the second files have different names and the file at the end parses', `${a.code} ${b.code} ${a.out} ${b.out}`);

    console.error('\n📋 a link under sync/ is replaced, never followed (knowle-d1pphpc R-4)');
    const outside = join(dir, 'outside.json');
    writeFileSync(outside, 'outside');
    const inside = join(syncDir, 'chunks', 'linked.json');
    symlinkSync(outside, inside);
    const whole = await import('../src/sync/write-file.js' as string) as { writeFileWhole: (p: string, d: string) => void };
    whole.writeFileWhole(inside, '{}');
    assert(!lstatSync(inside).isSymbolicLink() && readFileSync(inside, 'utf-8') === '{}' && readFileSync(outside, 'utf-8') === 'outside', 'R-4: writeFileWhole replaces the link and leaves the file it led to');

    console.error('\n📋 R-10: git ignores a second file a crash left');
    const repo = join(dir, 'repo');
    mkdirSync(join(repo, '.knowledge-graph', 'sync', 'chunks'), { recursive: true });
    spawnSync('git', ['init', '-q', repo]);
    ensureGitignoreEntries(repo);
    const stray = '.knowledge-graph/sync/chunks/.write-123.tmp';
    writeFileSync(join(repo, stray), 'x');
    assert(spawnSync('git', ['-C', repo, 'check-ignore', '-q', stray]).status === 0, 'R-10 / AC-8: ignored after ensureGitignoreEntries');
    assert(readFileSync(join(ROOT, '.gitignore'), 'utf-8').includes('.knowledge-graph/sync/**/.write-*.tmp'), 'R-10: this repository ignores it too');

    console.error('\n📋 R-12: the docs');
    const doc = (p: string): string => (existsSync(join(ROOT, p)) ? readFileSync(join(ROOT, p), 'utf-8') : '');
    const flow = doc('.claude/rules/pr-flow.md');
    assert(flow.includes("judged by the main checkout's settings") && flow.includes('--prefix') && flow.includes('--cwd'), 'R-12: pr-flow.md: settings per action and the X4 folder options');
    assert(doc('.claude/rules/sync.md').includes('.write-') && doc('.claude/rules/artifacts-install.md').includes('.write-'), 'R-12: sync.md and artifacts-install.md: whole files and the ignore line');
    assert(doc('.claude/rules/artifacts-install.md').includes('another working copy uses') && (doc('docs/cli.md').split('\n').find(l => l.startsWith('| `doctor`')) ?? '').includes('another working copy uses'), 'R-12: artifacts-install.md and the doctor row of docs/cli.md: the new doctor line');
    assert(doc('docs/testing.md').includes('sync-whole-write-test') && doc('docs/key-files.md').includes('write-file.ts'), 'R-12: testing.md and key-files.md');
    assert(doc('docs/architect/M06-git-sync-and-attachments/module.yaml').includes('src/sync/write-file.ts'), 'R-12: module M06 lists the new file');
  } finally {
    await storage.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

main()
  .catch(e => { console.error('❌ crashed:', e); failed++; })
  .finally(() => { console.error(`\n${passed} passed, ${failed} failed`); process.exit(failed ? 1 : 0); });
