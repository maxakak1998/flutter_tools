#!/usr/bin/env npx tsx
/**
 * knowle-sjc6cup: the temp daemon fixture stops its daemon with a shutdown POST on a FRESH connection.
 * Cause of the list-total-test flake: the shutdown POST rode an idle keep-alive socket from the shared fetch pool; the
 * daemon's HTTP server had closed it (5 s idle), the test process had not noticed (its loop was blocked in spawnSync while
 * a CLI child ran), so the POST got ECONNRESET and the daemon never shut down. The dead socket cannot be forced without
 * load (see PB-1 of the change), so this test pins the property that removes the cause: after a pooled request exists,
 * stop() makes no request to /rpc/shutdown through the fetch pool, and the daemon process is gone when it returns.
 * Second cause (E-6): under load the daemon idles out (60 s with no client), a CLI child starts a replacement on another port,
 * and stop() must stop the daemon that serves the project NOW, not the address it captured at start.
 * Needs `npm run build` (temp daemon from dist/, the fake Ollama, temp HOME and KG_SESSIONS_DIR).
 */
import { mkdtempSync, mkdirSync, writeFileSync, realpathSync, readFileSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import dc from 'diagnostics_channel';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { startTempDaemon } from './fixtures/pr-daemon.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const CLI_JS = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'dist', 'cli.js');
const pidOf = (kgDir: string): number => { try { return Number(readFileSync(join(kgDir, 'daemon.pid'), 'utf-8').trim()); } catch { return 0; } };
const isAlive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };

function makeProject(name: string, idleMs = 60000): { proj: string; kgDir: string } {
  const proj = join(realpathSync(mkdtempSync(join(tmpdir(), `kg-stop-${name}-`))), 'proj');
  const kgDir = join(proj, '.knowledge-graph');
  mkdirSync(join(kgDir, 'sync', 'chunks'), { recursive: true });
  writeFileSync(join(kgDir, 'config.json'), JSON.stringify({ version: 2, project_id: `stop-test-${name}`, project_name: `stop-test-${name}`, created_at: '2026-12-17T00:00:00Z', daemon: { port_range_start: 0, idle_timeout_ms: idleMs }, overrides: {} }, null, 2) + '\n');
  return { proj, kgDir };
}

async function main(): Promise<void> {
  console.error('🧪 temp daemon stop test (knowle-sjc6cup)');
  const home = join(realpathSync(mkdtempSync(join(tmpdir(), 'kg-stop-home-'))), 'home');
  process.env.HOME = home;
  process.env.KG_SESSIONS_DIR = join(home, '..', 'sessions');
  mkdirSync(home, { recursive: true });
  const { proj, kgDir } = makeProject('a');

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

  // E-6: the first daemon is gone, a CLI child starts a replacement on another port, stop() stops the replacement
  const b = makeProject('b');
  const d2 = await startTempDaemon(b.proj);
  const pid1 = pidOf(b.kgDir);
  process.kill(pid1, 'SIGTERM');
  for (let i = 0; i < 200 && isAlive(pid1); i++) await new Promise(r => setTimeout(r, 50));
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, OLLAMA_URL: 'http://127.0.0.1:9', NO_COLOR: '1' };
  delete env.CLAUDE_PROJECT_DIR;
  spawnSync(process.execPath, [CLI_JS, 'list', '--session', 'stop-test-b'], { cwd: b.proj, env, encoding: 'utf-8' });
  const pid2 = pidOf(b.kgDir);
  assert(!isAlive(pid1) && pid2 > 0 && pid2 !== pid1 && isAlive(pid2), 'set-up: the first daemon is gone and a CLI child started a replacement', `pid1 ${pid1} pid2 ${pid2}`);
  const t0 = Date.now();
  let stopError = '';
  try { await d2.stop(); } catch (e) { stopError = (e as Error).message.split('\n')[0]; }
  assert(stopError === '', 'stop() stops the replacement daemon and returns', stopError);
  assert(!isAlive(pid2), 'the replacement daemon process is gone', `pid ${pid2}, ${Date.now() - t0} ms`);
  if (isAlive(pid2)) process.kill(pid2, 'SIGKILL');

  // R-2 (F1): the helper registers the test process as the daemon's client, so the idle rule does not stop the daemon under
  // the test; { client: false } keeps the idle rule (sync-idle-daemon-test). Scratch idle limit 3 s, a measurement not a fix.
  const c = makeProject('c', 3000);
  const d3 = await startTempDaemon(c.proj);
  await new Promise(r => setTimeout(r, 5000));
  let rpcError = '';
  try { await d3.rpc('state_get_context', {}); } catch (e) { rpcError = (e as Error).message.split('\n')[0]; }
  assert(rpcError === '', 'a registered test daemon answers an rpc 5 s after start (idle limit 3 s)', rpcError);
  let healthBody = '';
  try { healthBody = await (await fetch(`${d3.url}/health`)).text(); } catch (e) { healthBody = (e as Error).message; }
  assert(/ok/.test(healthBody), '/health answers ok', healthBody);
  let logText = '';
  try { logText = readFileSync(join(c.kgDir, 'logs', 'daemon.log'), 'utf-8'); } catch { /* no log: no idle line */ }
  assert(!/idle for/.test(logText), 'daemon.log has no "idle for" line', logText.split('\n').filter(l => /idle for/.test(l)).join(' | '));
  await d3.stop();

  const e = makeProject('e', 3000);
  const d4 = await startTempDaemon(e.proj, {}, { client: false });
  let gone = false;
  const tEnd = Date.now() + 20_000;
  while (Date.now() < tEnd && !gone) {
    try { await fetch(`${d4.url}/health`, { signal: AbortSignal.timeout(1000) }); await new Promise(r => setTimeout(r, 500)); } catch { gone = true; }
  }
  assert(gone, 'a { client: false } daemon stops answering /health within 20 s (idle limit 3 s)');
  await d4.stop();

  console.error(`\n📊 Results: ${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
