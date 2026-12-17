#!/usr/bin/env npx tsx
/**
 * knowle-sjc6cup: the temp daemon fixture stops its daemon with a shutdown POST on a FRESH connection.
 * Cause of the list-total-test flake: the shutdown POST rode an idle keep-alive socket from the shared fetch pool; the
 * daemon's HTTP server had closed it (5 s idle), the test process had not noticed (its loop was blocked in spawnSync while
 * a CLI child ran), so the POST got ECONNRESET and the daemon never shut down. The dead socket cannot be forced without
 * load (see PB-1 of the change), so this test pins the property that removes the cause: after a pooled request exists,
 * stop() makes no request to /rpc/shutdown through the fetch pool, and the daemon process is gone when it returns.
 * Needs `npm run build` (temp daemon from dist/, the fake Ollama, temp HOME and KG_SESSIONS_DIR).
 */
import { mkdtempSync, mkdirSync, writeFileSync, realpathSync, readFileSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import dc from 'diagnostics_channel';
import { startTempDaemon } from './fixtures/pr-daemon.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

async function main(): Promise<void> {
  console.error('🧪 temp daemon stop test (knowle-sjc6cup)');
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'kg-stop-')));
  const home = join(root, 'home');
  process.env.HOME = home;
  process.env.KG_SESSIONS_DIR = join(root, 'sessions');
  mkdirSync(home, { recursive: true });
  const proj = join(root, 'proj');
  const kgDir = join(proj, '.knowledge-graph');
  mkdirSync(join(kgDir, 'sync', 'chunks'), { recursive: true });
  writeFileSync(join(kgDir, 'config.json'), JSON.stringify({ version: 2, project_id: 'stop-test', project_name: 'stop-test', created_at: '2026-12-17T00:00:00Z', daemon: { port_range_start: 0, idle_timeout_ms: 60000 }, overrides: {} }, null, 2) + '\n');

  const pooledPaths: string[] = [];
  dc.subscribe('undici:request:create', (m: unknown) => { pooledPaths.push((m as { request: { path: string } }).request.path); });

  const d = await startTempDaemon(proj);
  let pid = 0;
  try { pid = Number(readFileSync(join(kgDir, 'daemon.pid'), 'utf-8').trim()); } catch { /* checked below */ }
  await d.rpc('state_get_context', {});
  assert(pooledPaths.includes('/rpc'), 'a pooled request to the daemon exists before stop()', JSON.stringify(pooledPaths));
  await d.stop();
  assert(!pooledPaths.includes('/rpc/shutdown'), 'stop() sends the shutdown POST outside the fetch pool', JSON.stringify(pooledPaths));
  let alive = true;
  try { process.kill(pid, 0); } catch { alive = false; }
  assert(pid > 0 && !alive, 'the daemon process is gone when stop() returns', `pid ${pid}`);

  console.error(`\n📊 Results: ${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
