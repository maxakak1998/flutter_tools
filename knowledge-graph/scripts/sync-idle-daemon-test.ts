#!/usr/bin/env npx tsx
/**
 * TR6 P1: the idle timer must not shut the daemon down while the startup sync import is still running.
 * Needs `npm run build`. A temp project, a temp daemon from dist/ with the fake Ollama, no client connected.
 * The import is stretched with KG_TEST_STARTUP_IMPORT_DELAY_MS (4 s) and the idle timeout is 1.5 s.
 *   during the import: the daemon stays up (health answers, startup_import is not done) past the idle timeout
 *   after the import:  the normal idle rule applies, the daemon idles out
 *   the log never says "Storage is closing"
 */
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, realpathSync, existsSync, readdirSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { startTempDaemon } from './fixtures/pr-daemon.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function health(url: string): Promise<any> {
  try { return await (await fetch(`${url}/health`, { signal: AbortSignal.timeout(1000) })).json(); } catch { return null; }
}

async function main(): Promise<void> {
  console.error('🧪 Sync idle daemon test (TR6 P1)');
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'kg-idle-daemon-')));
  process.env.HOME = join(root, 'home');
  process.env.KG_SESSIONS_DIR = join(root, 'sessions');
  process.env.KG_TEST_STARTUP_IMPORT_DELAY_MS = '4000';
  mkdirSync(process.env.HOME, { recursive: true });
  const proj = join(root, 'proj');
  const kgDir = join(proj, '.knowledge-graph');
  mkdirSync(join(kgDir, 'sync', 'chunks'), { recursive: true });
  writeFileSync(join(kgDir, 'config.json'), JSON.stringify({ version: 2, project_id: 'idle-daemon', project_name: 'idle-daemon', created_at: '2026-12-10T00:00:00Z', daemon: { port_range_start: 0, idle_timeout_ms: 1500 }, overrides: {} }, null, 2) + '\n');

  const t0 = Date.now();
  const d = await startTempDaemon(proj, {}, { client: false });
  try {
    // 2.6 s in: well past the 1.5 s idle timeout, still inside the 4 s import.
    await sleep(Math.max(0, 2600 - (Date.now() - t0)));
    const h = await health(d.url);
    assert(!!h && h.status === 'ok' && h.startup_import !== 'done','during the startup import the daemon is still up after the idle timeout', JSON.stringify(h));

    // The import ends at ~4 s; then the 1.5 s idle rule applies and the daemon exits.
    let gone = false;
    const end = Date.now() + 12000;
    while (Date.now() < end) { if (!(await health(d.url))) { gone = true; break; } await sleep(200); }
    assert(gone, 'after the import the normal idle rule shuts the daemon down');
    assert(Date.now() - t0 >= 4000, 'the shutdown came after the import finished', `${Date.now() - t0} ms`);
  } finally {
    await d.stop();
  }
  const logDir = join(kgDir, 'logs');
  const logs = existsSync(logDir) ? readdirSync(logDir).map((f) => readFileSync(join(logDir, f), 'utf-8')).join('\n') : '';
  assert(logs.length > 0, 'the daemon wrote a log');
  assert(!logs.includes('Storage is closing'), 'the log has no "Storage is closing"');

  console.error(`\n📊 Results: ${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
