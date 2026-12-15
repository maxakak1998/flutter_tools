#!/usr/bin/env npx tsx

/**
 * Daemon lifecycle integration test.
 *
 * IMPORTANT: This test runs against built dist/ files because daemon-manager
 * forks daemon.js directly.
 */

import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync, readFileSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { randomUUID } from 'crypto';
import { spawn, spawnSync } from 'child_process';
import { ensureDaemon } from '../dist/daemon-manager.js';
import { loadConfig } from '../dist/config.js';
import { rpcCall, DaemonUnreachableError } from '../dist/client.js';
import { DAEMON_SHUTTING_DOWN_MESSAGE } from '../dist/types.js';

interface ProjectConfig {
  version: number;
  project_id: string;
  project_name: string;
  created_at: string;
  daemon: {
    port_range_start: number;
    idle_timeout_ms: number;
  };
  overrides: Record<string, unknown>;
}

interface ProjectInfo {
  projectId: string;
  projectName: string;
  projectDir: string;
  kgDir: string;
  dbPath: string;
  configPath: string;
  daemonPortFile: string;
  daemonPidFile: string;
  config: ProjectConfig;
}

interface HealthResponse {
  status: string;
  project_id: string;
  clients: number;
  uptime_ms: number;
  startup_import?: string;
}

// Raw JSON-RPC POST (no client-side mapping) → { result } | { error }.
async function rawRpc(baseUrl: string, method: string, params: Record<string, unknown> = {}): Promise<any> {
  const res = await fetch(`${baseUrl}/rpc`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', method, params: { client_session_id: 'daemon-it', ...params }, id: 1 }),
  });
  return res.json();
}

async function connectAs(baseUrl: string, sessionId: string, pid?: number): Promise<any> {
  const res = await fetch(`${baseUrl}/rpc/connect`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ session_id: sessionId, ...(pid ? { pid } : {}) }),
  });
  return res.json();
}

let passed = 0;
let failed = 0;

function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) {
    console.error(`  ✅ ${name}`);
    passed++;
  } else {
    console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`);
    failed++;
  }
}

function createTestProject(): ProjectInfo {
  const projectDir = mkdtempSync(join(tmpdir(), 'kg-daemon-test-'));
  const kgDir = join(projectDir, '.knowledge-graph');
  mkdirSync(join(kgDir, 'data'), { recursive: true });

  const config: ProjectConfig = {
    version: 1,
    project_id: randomUUID(),
    project_name: 'daemon-integration-test',
    created_at: new Date().toISOString(),
    daemon: {
      port_range_start: 0,
      idle_timeout_ms: 60_000,
    },
    overrides: {},
  };

  const configPath = join(kgDir, 'config.json');
  writeFileSync(configPath, JSON.stringify(config, null, 2) + '\n');

  return {
    projectId: config.project_id,
    projectName: config.project_name,
    projectDir,
    kgDir,
    dbPath: join(kgDir, 'data', 'knowledge'),
    configPath,
    daemonPortFile: join(kgDir, 'daemon.port'),
    daemonPidFile: join(kgDir, 'daemon.pid'),
    config,
  };
}

async function getHealth(baseUrl: string): Promise<HealthResponse | null> {
  try {
    const res = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(1_500) });
    if (!res.ok) return null;
    return await res.json() as HealthResponse;
  } catch {
    return null;
  }
}

async function postJson(baseUrl: string, path: string): Promise<{ status: number; body: any }> {
  const res = await fetch(`${baseUrl}${path}`, { method: 'POST' });
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  return { status: res.status, body };
}

async function waitFor(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs: number,
  intervalMs = 100,
): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await predicate()) return true;
    await new Promise(resolve => setTimeout(resolve, intervalMs));
  }
  return false;
}

/**
 * The daemon stops answering /health when it closes its HTTP server, but it removes daemon.port and daemon.pid only after its storage
 * is closed, just before it exits (dogfood item 40, proven: under load a check right after `health === null` saw the files, and a stale
 * pid file written next was deleted by the dying daemon). A test that asserts on those files waits for the PROCESS to be gone.
 */
async function waitPidGone(pid: number, timeoutMs = 30_000): Promise<boolean> {
  const alive = (): boolean => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; } };
  return waitFor(() => !alive(), timeoutMs, 50);
}
const readPid = (file: string): number => { try { return Number.parseInt(readFileSync(file, 'utf-8').trim(), 10) || 0; } catch { return 0; } };

async function shutdownDaemon(baseUrl: string | null, pidFile?: string): Promise<void> {
  if (!baseUrl) return;
  const pid = pidFile ? readPid(pidFile) : 0;

  try {
    await fetch(`${baseUrl}/rpc/shutdown`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ force: true }), signal: AbortSignal.timeout(1_500) });
  } catch {
    // Ignore shutdown races.
  }

  await waitFor(async () => (await getHealth(baseUrl)) === null, 10_000);
  if (pid > 0) await waitPidGone(pid);
}

async function main() {
  console.error('🧪 Daemon Integration Test');
  console.error('═'.repeat(50));

  const project = createTestProject();
  const config = loadConfig();
  let daemonUrl: string | null = null;

  try {
    console.error('\n📋 Test 1: startup + health');
    daemonUrl = await ensureDaemon(project as any, config);
    assert(daemonUrl.startsWith('http://127.0.0.1:'), 'Daemon starts on localhost URL', daemonUrl);
    assert(existsSync(project.daemonPortFile), 'daemon.port file created');
    assert(existsSync(project.daemonPidFile), 'daemon.pid file created');

    const health = await getHealth(daemonUrl);
    assert(health?.status === 'ok', 'Health endpoint reports ok', `got: ${health?.status}`);
    assert(health?.project_id === project.projectId, 'Health endpoint returns matching project ID', `got: ${health?.project_id}`);
    assert(health?.clients === 0, 'Daemon starts with zero clients', `got: ${health?.clients}`);
    assert(typeof health?.uptime_ms === 'number' && health.uptime_ms >= 0, 'Health endpoint returns uptime', `got: ${health?.uptime_ms}`);

    console.error('\n📋 Test 2: connect/disconnect');
    const connectResult = await postJson(daemonUrl, '/rpc/connect');
    assert(connectResult.status === 200, 'Connect endpoint returns 200', `got: ${connectResult.status}`);
    assert(connectResult.body?.ok === true, 'Connect endpoint returns ok=true');
    assert(connectResult.body?.clients === 1, 'Connect increments client count to 1', `got: ${connectResult.body?.clients}`);

    const healthAfterConnect = await getHealth(daemonUrl);
    assert(healthAfterConnect?.clients === 1, 'Health reflects connected client', `got: ${healthAfterConnect?.clients}`);

    const disconnectResult = await postJson(daemonUrl, '/rpc/disconnect');
    assert(disconnectResult.status === 200, 'Disconnect endpoint returns 200', `got: ${disconnectResult.status}`);
    assert(disconnectResult.body?.ok === true, 'Disconnect endpoint returns ok=true');
    assert(disconnectResult.body?.clients === 0, 'Disconnect decrements client count to 0', `got: ${disconnectResult.body?.clients}`);

    const healthAfterDisconnect = await getHealth(daemonUrl);
    assert(healthAfterDisconnect?.clients === 0, 'Health reflects zero connected clients', `got: ${healthAfterDisconnect?.clients}`);

    console.error('\n📋 Test 3: shutdown');
    const daemonPid = readPid(project.daemonPidFile);
    const shutdownResult = await postJson(daemonUrl, '/rpc/shutdown');
    assert(shutdownResult.status === 200, 'Shutdown endpoint returns 200', `got: ${shutdownResult.status}`);
    assert(shutdownResult.body?.ok === true, 'Shutdown endpoint returns ok=true');

    const stopped = await waitFor(async () => (await getHealth(daemonUrl!)) === null, 10_000);
    assert(stopped, 'Daemon stops after shutdown request');
    assert(daemonPid > 0 && await waitPidGone(daemonPid), 'the daemon process exits', `pid ${daemonPid}`);
    assert(!existsSync(project.daemonPortFile), 'daemon.port removed after shutdown');
    assert(!existsSync(project.daemonPidFile), 'daemon.pid removed after shutdown');
    daemonUrl = null;

    console.error('\n📋 Test 4: stale PID cleanup');
    const stalePid = '999999';
    writeFileSync(project.daemonPidFile, stalePid);
    assert(existsSync(project.daemonPidFile), 'Stale PID file prepared for cleanup');

    daemonUrl = await ensureDaemon(project as any, config);
    const restartedHealth = await getHealth(daemonUrl);
    assert(restartedHealth?.status === 'ok', 'Daemon restarts when stale PID file exists', `got: ${restartedHealth?.status}`);

    const rewrittenPid = readFileSync(project.daemonPidFile, 'utf-8').trim();
    assert(rewrittenPid !== stalePid, 'Stale PID file was replaced', `got: ${rewrittenPid}`);
    assert(Number.parseInt(rewrittenPid, 10) > 0, 'Rewritten PID file contains a valid PID', `got: ${rewrittenPid}`);
    await shutdownDaemon(daemonUrl, project.daemonPidFile);
    daemonUrl = null;

    // The forked daemon inherits process.env. The delay stretches the startup-import
    // mutex slot (production: importAll over ~3000 sync files took 48-127s).
    const IMPORT_DELAY_MS = 5_000;
    process.env.KG_TEST_STARTUP_IMPORT_DELAY_MS = String(IMPORT_DELAY_MS);
    process.env.KG_SESSION_REAP_MS = '300';

    console.error('\n📋 Test 5: startup import does not block listen; RPCs queue behind it');
    let t0 = Date.now();
    daemonUrl = await ensureDaemon(project as any, config);
    const spawnMs = Date.now() - t0;
    assert(spawnMs < IMPORT_DELAY_MS, 'ensureDaemon returns before the startup import finishes', `took ${spawnMs}ms`);
    const hImporting = await getHealth(daemonUrl);
    assert(hImporting?.status === 'ok' && hImporting?.startup_import === 'running', 'Health is ok and reports startup_import=running', JSON.stringify(hImporting));
    t0 = Date.now();
    const queued = await rawRpc(daemonUrl, 'state_sessions');
    const queuedMs = Date.now() - t0;
    assert(queued.result !== undefined && !queued.error, 'RPC sent during import succeeds', JSON.stringify(queued).slice(0, 120));
    assert(queuedMs >= IMPORT_DELAY_MS - spawnMs - 1_500, 'RPC waited for the import (mutex-serialized, no overlap)', `waited ${queuedMs}ms`);
    const hDone = await getHealth(daemonUrl);
    assert(hDone?.startup_import === 'done', 'Health reports startup_import=done afterwards', `got: ${hDone?.startup_import}`);

    console.error('\n📋 Test 6: client count — re-connect does not double count; dead pids are reaped');
    const live = randomUUID();
    await connectAs(daemonUrl, live, process.pid);
    const again = await connectAs(daemonUrl, live, process.pid);
    assert(again.clients === 1, 'Re-connect of the same session keeps clients=1 (revive path)', `got: ${again.clients}`);
    const deadChild = spawnSync(process.execPath, ['-e', '0']);
    const deadPid = deadChild.pid!;
    const withDead = await connectAs(daemonUrl, randomUUID(), deadPid);
    assert(withDead.clients === 2, 'Session with a dead pid is counted at first', `got: ${withDead.clients}`);
    const reaped = await waitFor(async () => (await getHealth(daemonUrl!))?.clients === 1, 5_000);
    assert(reaped, 'Session whose pid is gone is reaped (clients back to 1)', `clients=${(await getHealth(daemonUrl))?.clients}`);
    await shutdownDaemon(daemonUrl, project.daemonPidFile);
    daemonUrl = null;

    console.error('\n📋 Test 7: shutdown with RPCs in flight → fast refusal, no "Storage is closing"');
    daemonUrl = await ensureDaemon(project as any, config);
    const dyingUrl = daemonUrl;
    const dyingPid = readFileSync(project.daemonPidFile, 'utf-8').trim();
    const inFlight = rawRpc(dyingUrl, 'state_sessions'); // queued behind the delayed import
    await postJson(dyingUrl, '/rpc/shutdown');
    await new Promise((r) => setTimeout(r, 400));
    const hDying = await getHealth(dyingUrl);
    assert(hDying?.status === 'shutting_down', 'Health reports shutting_down while draining', `got: ${hDying?.status}`);
    let refusal: unknown = null;
    try {
      await rpcCall(dyingUrl, 'state_sessions', { client_session_id: 'daemon-it' });
    } catch (e) {
      refusal = e;
    }
    assert(refusal instanceof DaemonUnreachableError, 'New RPC is refused and the client maps it to DaemonUnreachableError (→ revive)', String(refusal));
    // ensureDaemon must not adopt the dying daemon: it waits for exit, then spawns.
    const reviveP = ensureDaemon(project as any, config);
    const queuedResult = await inFlight;
    assert(queuedResult.error?.message === DAEMON_SHUTTING_DOWN_MESSAGE, 'RPC queued at shutdown fails fast with the shutting-down message', JSON.stringify(queuedResult).slice(0, 160));
    daemonUrl = await reviveP;
    const newPid = readFileSync(project.daemonPidFile, 'utf-8').trim();
    const hNew = await getHealth(daemonUrl);
    assert(hNew?.status === 'ok' && newPid !== dyingPid, 'ensureDaemon during shutdown returns a FRESH daemon', `pid ${dyingPid} -> ${newPid}, status=${hNew?.status}`);
    const logText = readFileSync(join(project.kgDir, 'logs', 'daemon.log'), 'utf-8');
    assert(!logText.includes('Storage is closing'), 'No "Storage is closing" failure in daemon.log');

    console.error('\n📋 Test 8: shutdown is refused while other clients are registered (F1)');
    const sidA = randomUUID();
    const sidB = randomUUID();
    await connectAs(daemonUrl, sidA, process.pid);
    await connectAs(daemonUrl, sidB, process.pid);
    const refused = await postJson(daemonUrl, '/rpc/shutdown');
    assert(refused.status === 409, 'Plain /rpc/shutdown with 2 clients returns 409', `got: ${refused.status}`);
    assert(refused.body?.ok === false && refused.body?.clients === 2, '409 body names the client count', JSON.stringify(refused.body));
    await new Promise((r) => setTimeout(r, 400));
    const hStill = await getHealth(daemonUrl);
    assert(hStill?.status === 'ok' && hStill?.clients === 2, 'Daemon is still ok with both clients after the refusal', JSON.stringify(hStill));

    console.error('\n📋 Test 9: a real client receiving SIGINT disconnects and leaves the daemon running (F1)');
    const sessionsDir = mkdtempSync(join(tmpdir(), 'kg-sigint-sessions-'));
    const childEnv = {
      ...process.env,
      CLAUDE_CODE_SESSION_ID: randomUUID(),
      KG_SESSIONS_DIR: sessionsDir,
    } as NodeJS.ProcessEnv;
    const child = spawn(process.execPath, [join(process.cwd(), 'dist', 'cli.js'), 'serve'], {
      cwd: project.projectDir,
      env: childEnv,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let exitCode: number | null | undefined;
    child.on('exit', (code) => { exitCode = code; });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 't', version: '0' } } }) + '\n');
    const joined = await waitFor(async () => (await getHealth(daemonUrl!))?.clients === 3, 20_000);
    assert(joined, 'Real client registers with the daemon (clients=3)', `clients=${(await getHealth(daemonUrl))?.clients}`);
    child.kill('SIGINT');
    const exited = await waitFor(() => exitCode !== undefined, 10_000);
    assert(exited && exitCode === 0, 'Client exits 0 on SIGINT', `exit=${exitCode}`);
    const left = await waitFor(async () => (await getHealth(daemonUrl!))?.clients === 2, 5_000);
    const hAfterSigint = await getHealth(daemonUrl);
    assert(left && hAfterSigint?.status === 'ok', 'Daemon survives the SIGINT with the other 2 clients still registered', JSON.stringify(hAfterSigint));
    rmSync(sessionsDir, { recursive: true, force: true });

    console.error('\n📋 Test 9b: a client that only sends calls is counted after a daemon restart (F6)');
    const before = (await getHealth(daemonUrl))?.clients ?? -1;
    const quiet = randomUUID();
    const first = await rawRpc(daemonUrl, 'state_sessions', { client_session_id: quiet, client_pid: process.pid });
    assert(!first.error && (await getHealth(daemonUrl))?.clients === before + 1, 'A call with client_session_id and client_pid from an untracked session registers it (clients +1)', JSON.stringify(first).slice(0, 160));
    await rawRpc(daemonUrl, 'state_sessions', { client_session_id: quiet, client_pid: process.pid });
    assert((await getHealth(daemonUrl))?.clients === before + 1, 'A second call for a tracked session only updates lastSeen (clients unchanged)');
    await rawRpc(daemonUrl, 'state_sessions', { client_session_id: randomUUID() });
    assert((await getHealth(daemonUrl))?.clients === before + 1, 'A call without a pid (CLI, hooks) registers nothing');
    const dead = spawnSync(process.execPath, ['-e', 'process.exit(0)']);
    await rawRpc(daemonUrl, 'state_sessions', { client_session_id: randomUUID(), client_pid: dead.pid });
    assert((await getHealth(daemonUrl))?.clients === before + 1, 'A call carrying the pid of a process that is gone registers nothing');

    console.error('\n📋 Test 10: force shutdown overrides the refusal (kg stop)');
    const forced = await fetch(`${daemonUrl}/rpc/shutdown`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ force: true }),
    });
    assert(forced.status === 200, 'Forced /rpc/shutdown returns 200 with clients registered', `got: ${forced.status}`);
    const forcedStopped = await waitFor(async () => (await getHealth(daemonUrl!)) === null, 10_000);
    assert(forcedStopped, 'Daemon exits after a forced shutdown');
    daemonUrl = null;
  } catch (e) {
    console.error(`\n💥 FATAL: ${e}`);
    if (e instanceof Error) console.error(e.stack);
    failed++;
  } finally {
    delete process.env.KG_TEST_STARTUP_IMPORT_DELAY_MS;
    delete process.env.KG_SESSION_REAP_MS;
    await shutdownDaemon(daemonUrl, project.daemonPidFile);
    try {
      rmSync(project.projectDir, { recursive: true, force: true });
    } catch {
      // Ignore temp dir cleanup errors.
    }
  }

  console.error('═'.repeat(50));
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed\n`);

  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((e) => {
  console.error('Fatal error:', e);
  process.exit(1);
});
