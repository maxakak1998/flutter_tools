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
import { mkdirSync, writeFileSync, realpathSync, readFileSync, readdirSync } from 'fs';
import { createServer } from 'http';
import { join } from 'path';
import dc from 'diagnostics_channel';
import { spawn, spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { startTempDaemon, shutdownAndWait } from './fixtures/pr-daemon.js';
import { commitAll, gitc, makeRepo } from './fixtures/pr-git.js';
import { itemFiles } from './fixtures/sync-files.js';
import { tempDir } from './fixtures/test-cleanup.js';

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
  const proj = join(realpathSync(tempDir(`kg-stop-${name}-`)), 'proj');
  const kgDir = join(proj, '.knowledge-graph');
  mkdirSync(join(kgDir, 'sync', 'chunks'), { recursive: true });
  writeFileSync(join(kgDir, 'config.json'), JSON.stringify({ version: 2, project_id: `stop-test-${name}`, project_name: `stop-test-${name}`, created_at: '2026-12-17T00:00:00Z', daemon: { port_range_start: 0, idle_timeout_ms: idleMs }, overrides: {} }, null, 2) + '\n');
  return { proj, kgDir };
}

async function main(): Promise<void> {
  console.error('🧪 temp daemon stop test (knowle-sjc6cup)');
  const home = join(realpathSync(tempDir('kg-stop-home-')), 'home');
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

  // R-4: shutdownAndWait after the caller was blocked for longer than the daemon's 5 s idle limit (a CLI child in execFileSync):
  // the pooled connection of the last rpc is dead by then, so the POST must not ride it
  const f = makeProject('f');
  const d5 = await startTempDaemon(f.proj);
  await d5.rpc('state_get_context', {});
  await new Promise(r => setTimeout(r, 100)); // the connection of that call goes back to the pool
  const pid5 = pidOf(f.kgDir);
  spawnSync('sleep', ['7']); // the load under test: this process's loop is blocked
  pooledPaths.length = 0;
  let sdError = '';
  try { await shutdownAndWait(d5.url, join(f.kgDir, 'daemon.pid')); } catch (err) { sdError = (err as Error).message.split('\n')[0]; }
  assert(sdError === '' && pid5 > 0 && !isAlive(pid5), 'R-4: shutdownAndWait ends the daemon after its caller was blocked for 7 s', `${sdError} pid ${pid5} alive ${isAlive(pid5)}`);
  assert(!pooledPaths.includes('/rpc/shutdown'), 'R-4: shutdownAndWait sends no shutdown request through the fetch pool', JSON.stringify(pooledPaths));
  if (isAlive(pid5)) process.kill(pid5, 'SIGKILL');
  await d5.stop();

  // E-4: the address the test holds is stale; the daemon that serves the project is the one in daemon.port
  const g = makeProject('g');
  const d6 = await startTempDaemon(g.proj);
  const pid6 = pidOf(g.kgDir);
  let e4Error = '';
  try { await shutdownAndWait('http://127.0.0.1:9', join(g.kgDir, 'daemon.pid')); } catch (err) { e4Error = (err as Error).message.split('\n')[0]; }
  assert(e4Error === '' && pid6 > 0 && !isAlive(pid6), 'E-4: shutdownAndWait stops the daemon on the port of daemon.port, not the stale address', `${e4Error} pid ${pid6} alive ${isAlive(pid6)}`);
  if (isAlive(pid6)) process.kill(pid6, 'SIGKILL');
  await d6.stop();

  // E-3: the process ignores the request (a stub that answers 200 and a live child): the helper throws and names the POST outcome
  const stub = createServer((req, res) => { req.resume(); req.on('end', () => res.end('{}')); });
  await new Promise<void>(r => stub.listen(0, '127.0.0.1', r));
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  const h = makeProject('h');
  writeFileSync(join(h.kgDir, 'daemon.pid'), String(child.pid));
  const stubUrl = `http://127.0.0.1:${(stub.address() as { port: number }).port}`;
  const stopWith = shutdownAndWait as (url: string, pidFile: string, waitMs?: number) => Promise<void>; // the third parameter is new
  let e3Error = '';
  try { await stopWith(stubUrl, join(h.kgDir, 'daemon.pid'), 500); } catch (err) { e3Error = (err as Error).message; }
  assert(/did not exit within .* \(POST: HTTP 200 /.test(e3Error), 'E-3: a process that stays alive: shutdownAndWait throws after waitMs and names the POST outcome', e3Error.split('\n')[0] || 'no error');
  child.kill('SIGKILL');
  stub.closeAllConnections();
  await new Promise<void>(r => stub.close(() => r()));

  // knowle-l0ek4cj: a started test daemon leaves a temporary name whose file is gone in sync/chunks, so a test that opens every name fails
  const repo = makeRepo('kg-stop-temp-name-');
  const chunks = join(repo.root, '.knowledge-graph', 'sync', 'chunks');
  mkdirSync(join(repo.root, '.knowledge-graph'));
  writeFileSync(join(repo.root, '.knowledge-graph', 'config.json'), JSON.stringify({ project_id: 'stop-test-i', project_name: 'stop-test-i' }));
  await (await startTempDaemon(repo.root)).stop();
  const d7 = await startTempDaemon(repo.root); // a second start in the same project
  try {
    writeFileSync(join(chunks, 'a.json'), '{}');
    let openAll = '';
    try { for (const n of readdirSync(chunks)) readFileSync(join(chunks, n)); } catch (err) { openAll = (err as NodeJS.ErrnoException).code ?? ''; }
    assert(openAll === 'ENOENT', 'the temporary name: opening every name of sync/chunks fails with ENOENT', openAll || 'no error');
    assert(itemFiles(chunks).join() === 'a.json', 'itemFiles gives the .json names only', itemFiles(chunks).join());
    commitAll(repo.root, 'chore: all files');
    const tracked = gitc(repo.root, 'ls-files', '.knowledge-graph/sync/chunks');
    assert(tracked === '.knowledge-graph/sync/chunks/a.json', 'git add -A in a scratch project takes the item file and not the temporary name', tracked);
  } finally { await d7.stop(); repo.cleanup(); }

  console.error(`\n📊 Results: ${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
