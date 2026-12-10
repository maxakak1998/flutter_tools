#!/usr/bin/env npx tsx
/**
 * Team readiness 6 through a real daemon (task V5). Needs `npm run build`.
 * A temp project, a temp daemon from dist/ with the fake Ollama, HOME and KG_SESSIONS_DIR in temp folders.
 * A forced export failure (sync/chunks read-only) shows up in the status file, in the next prompt's hook
 * output and in `kg sync status`; it survives a daemon stop; the next start writes the chunk and clears it.
 */
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, readdirSync, realpathSync, chmodSync } from 'fs';
import { join, dirname } from 'path';
import { tmpdir } from 'os';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { startTempDaemon, type TempDaemon } from './fixtures/pr-daemon.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(fn: () => T | Promise<T>, ok: (v: T) => boolean, ms = 8000): Promise<T> {
  const end = Date.now() + ms;
  let v = await fn();
  while (!ok(v) && Date.now() < end) { await sleep(100); v = await fn(); }
  return v;
}
const readJson = (p: string): any => { try { return JSON.parse(readFileSync(p, 'utf-8')); } catch { return null; } };

async function main(): Promise<void> {
  console.error('🧪 Sync visible daemon test');
  if (process.getuid?.() === 0) {
    console.error('  ⏭️  running as root: chmod cannot force a write failure, skipped');
    console.error('\n📊 Results: 0 passed, 0 failed\n');
    process.exit(0);
  }
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'kg-vis-daemon-')));
  const home = join(root, 'home');
  process.env.HOME = home;
  process.env.KG_SESSIONS_DIR = join(root, 'sessions');
  mkdirSync(home, { recursive: true });
  const cfg = (id: string) => JSON.stringify({ version: 2, project_id: id, project_name: id, kg_format: 1, created_at: '2026-12-10T00:00:00Z', daemon: { port_range_start: 0, idle_timeout_ms: 60000 }, overrides: {} }, null, 2) + '\n';
  const proj = join(root, 'proj');
  const kgDir = join(proj, '.knowledge-graph');
  const syncDir = join(kgDir, 'sync');
  const chunksDir = join(syncDir, 'chunks');
  const statusPath = join(syncDir, '.status.json');
  mkdirSync(chunksDir, { recursive: true });
  writeFileSync(join(kgDir, 'config.json'), cfg('vis-daemon'));
  // The prompt hook, installed in a separate folder and pointed at proj through CLAUDE_PROJECT_DIR.
  const hp = join(root, 'hooks');
  mkdirSync(join(hp, '.knowledge-graph'), { recursive: true });
  writeFileSync(join(hp, '.knowledge-graph', 'config.json'), cfg('vis-hooks'));
  const setup = spawnSync('bash', [join(ROOT, 'scripts', 'setup-hooks.sh')], { cwd: hp, encoding: 'utf-8', env: { ...process.env, HOME: home } });
  assert(setup.status === 0, 'setup-hooks.sh installs the prompt hook', setup.stderr);
  const hookContext = (): string => {
    const r = spawnSync('bash', [join(hp, '.claude', 'hooks', 'kg-sync-conflict-check.sh')], { cwd: proj, input: '{}', encoding: 'utf-8', env: { ...process.env, HOME: home, CLAUDE_PROJECT_DIR: proj } });
    try { return JSON.parse(r.stdout).hookSpecificOutput.additionalContext as string; } catch { return r.stdout ?? ''; }
  };
  const syncStatus = (): string => {
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, OLLAMA_URL: 'http://127.0.0.1:9' };
    delete env.CLAUDE_PROJECT_DIR;
    const r = spawnSync('npx', ['tsx', join(ROOT, 'src', 'cli.ts'), 'sync', 'status'], { cwd: proj, encoding: 'utf-8', env });
    return `${r.stdout ?? ''}${r.stderr ?? ''}`;
  };

  let d: TempDaemon | null = await startTempDaemon(proj);
  try {
    chmodSync(chunksDir, 0o555);
    const stored: any = await d.rpc('knowledge_store', {
      content: 'An export that fails must stay visible until it is written.',
      metadata: { summary: 'export failure check', keywords: ['export', 'failure'], domain: 'test', category: 'fact', importance: 'medium' },
    });
    assert(!!stored?.id, 'knowledge_store answers ok although its export will fail', JSON.stringify(stored).slice(0, 300));
    const st = await until(() => readJson(statusPath), (v) => (v?.export_failed?.length ?? 0) > 0);
    const sid: string = st?.export_failed?.[0]?.sync_id ?? '';
    assert(!!sid && /EACCES|permission/i.test(st?.export_failed?.[0]?.error ?? ''), 'status file: export_failed lists the chunk', JSON.stringify(st));
    const ctx = hookContext();
    assert(ctx.includes('KG sync problem: 1 chunk(s) not exported') && ctx.includes(sid.slice(0, 8)), "the next prompt's hook output shows it", ctx.slice(0, 800));
    const out = syncStatus();
    assert(out.includes('Not exported: 1 chunk(s)') && out.includes(sid.slice(0, 8)), 'kg sync status shows it', out.slice(-1200));

    await d.stop();
    d = null;
    await until(() => existsSync(join(kgDir, 'daemon.port')), (v) => !v);
    assert(readJson(statusPath)?.export_failed?.some((f: any) => f.sync_id === sid), 'the record survives the daemon stop', JSON.stringify(readJson(statusPath)));

    chmodSync(chunksDir, 0o755);
    d = await startTempDaemon(proj);
    const written = await until(() => readdirSync(chunksDir).includes(`${sid}.json`), (v) => v);
    assert(written, 'the next daemon start writes the re-queued chunk');
    const stillThere = await until(() => existsSync(statusPath), (v) => !v);
    assert(!stillThere, 'and the status file is gone', JSON.stringify(readJson(statusPath)));
    assert(!hookContext().includes('KG sync problem'), 'the hook is silent again');
    await d.stop();
    d = null;

    // MED-2: the deferred retry through the real daemon wiring (import before a call) and the real probe.
    // The retry interval is shortened with KG_DEFERRED_RETRY_MS so the test does not wait 30 s.
    const proj2 = join(root, 'proj2');
    const syncDir2 = join(proj2, '.knowledge-graph', 'sync');
    mkdirSync(join(syncDir2, 'chunks'), { recursive: true });
    writeFileSync(join(proj2, '.knowledge-graph', 'config.json'), cfg('vis-daemon-2'));
    const ctl = { failEmbed: true };
    process.env.KG_DEFERRED_RETRY_MS = '300';
    d = await startTempDaemon(proj2, ctl);
    delete process.env.KG_DEFERRED_RETRY_MS;
    const pulled = { ...readJson(join(chunksDir, `${sid}.json`)), sync_id: 'pulled-1', content: 'A pulled chunk that needs an embedding.', summary: 'pulled one' };
    delete pulled.content_hash;
    const { computeContentHash } = await import('../src/sync/format.js');
    pulled.content_hash = computeContentHash(pulled.content);
    writeFileSync(join(syncDir2, 'chunks', 'pulled-1.json'), JSON.stringify(pulled, null, 2) + '\n');
    const poke = async (): Promise<void> => { try { await d!.rpc('knowledge_validate', { id: 'ffffffff-0000-0000-0000-000000000000', action: 'confirm' }); } catch { /* not found: the import before the call is the point */ } };
    await poke();
    const deferred = await until(() => readJson(join(syncDir2, '.status.json')), (v) => (v?.import_deferred?.length ?? 0) > 0, 15000);
    assert(deferred?.import_deferred?.[0]?.sync_id === 'pulled-1', 'daemon: the pulled chunk is deferred while embeds fail', JSON.stringify(deferred));
    ctl.failEmbed = false;
    await sleep(500);
    await poke();
    const stillDeferred = await until(() => existsSync(join(syncDir2, '.status.json')), (v) => !v, 15000);
    const listed: any = await d.rpc('knowledge_list', { limit: 50 });
    assert(!stillDeferred && JSON.stringify(listed).includes('pulled-1'), 'daemon: the next call after the interval retries and imports it', JSON.stringify(listed).slice(0, 400));
  } catch (e) {
    console.error(`  💥 ${e instanceof Error ? e.stack : e}`); failed++;
  } finally {
    try { chmodSync(chunksDir, 0o755); } catch { /* gone */ }
    if (d) await d.stop();
    rmSync(root, { recursive: true, force: true });
  }
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
}
main().catch((e) => { console.error('Fatal error:', e); process.exit(1); });
