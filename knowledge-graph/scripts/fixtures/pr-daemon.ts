/**
 * A temp daemon from the built dist/ for one scratch project, with scripts/fake-ollama.ts as its
 * embedder: the recipe of scripts/goal-test.ts Part C. Needs `npm run build`. Never the real Ollama.
 *
 * The daemon arms its idle stop at start-up and only a registered client (/rpc/connect) clears it; a plain call does not. In a real
 * session the Claude Code connection is that client, so this helper registers the test process the same way, and the daemon stays
 * up while the test runs. `{ client: false }` skips the registration for a test of the idle rule itself (sync-idle-daemon-test).
 */
import { lstatSync, mkdirSync, readFileSync, symlinkSync } from 'fs';
import { request as httpRequest } from 'http';
import { dirname, join } from 'path';
import { startFakeOllama, type FakeOllamaControl } from '../fake-ollama.js';

/**
 * A save of the daemon has a second file `.write-<pid>.tmp` beside the item file for a moment (src/sync/write-file.ts). This puts a
 * name of that shape in sync/chunks whose file is gone (a link to nothing): a test that reads every name of the folder, not only the
 * item files (`itemFiles`, ./sync-files.ts), gets the ENOENT in each run and not once in a while.
 */
function leaveTempName(kgDir: string): void {
  const chunks = join(kgDir, 'sync', 'chunks');
  mkdirSync(chunks, { recursive: true });
  const name = join(chunks, '.write-1.tmp');
  if (!lstatSync(name, { throwIfNoEntry: false })) symlinkSync('gone', name); // there already after an earlier start in the project
}

export interface TempDaemon { url: string; sessionId: string; rpc(method: string, params: Record<string, unknown>): Promise<unknown>; stop(): Promise<void> }

/**
 * POST on a connection of its own (`agent: false`: opened for this request, closed after it). The shared fetch pool keeps idle
 * keep-alive sockets, the daemon's HTTP server closes them after 5 s, and a test that blocks its own loop in spawnSync (the CLI
 * runs) does not notice: a POST on such a socket gets ECONNRESET/EPIPE before the daemon reads it (knowle-sjc6cup).
 */
function postFresh(target: string, body: string, timeoutMs: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(target, { method: 'POST', agent: false, timeout: timeoutMs, headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode ?? 0));
    });
    req.on('timeout', () => req.destroy(new Error(`no answer within ${timeoutMs} ms`)));
    req.on('error', reject);
    req.end(body);
  });
}

export async function startTempDaemon(projectRoot: string, control: FakeOllamaControl = {}, opts: { client?: boolean } = {}): Promise<TempDaemon> {
  const { ensureDaemon } = await import('../../dist/daemon-manager.js');
  const { loadConfig } = await import('../../dist/config.js');
  const { rpcCall } = await import('../../dist/client.js');
  const kgDir = join(projectRoot, '.knowledge-graph');
  const raw = JSON.parse(readFileSync(join(kgDir, 'config.json'), 'utf-8'));
  // config.json is tracked in the fixture repo: never rewrite it (a dirty tree blocks evidence runs)
  const cfg = { version: 1, created_at: '2026-12-09T00:00:00Z', daemon: { port_range_start: 0, idle_timeout_ms: 60_000 }, overrides: {}, ...raw };
  const project = { projectId: cfg.project_id, projectName: cfg.project_name, projectDir: projectRoot, kgDir, dbPath: join(kgDir, 'data', 'knowledge'), configPath: join(kgDir, 'config.json'), daemonPortFile: join(kgDir, 'daemon.port'), daemonPidFile: join(kgDir, 'daemon.pid'), config: cfg };
  process.env.KG_SESSIONS_DIR ??= join(projectRoot, '..', 'sessions'); // the forked daemon inherits it
  leaveTempName(kgDir);
  const fake = await startFakeOllama(control);
  const config = loadConfig();
  config.ollama.url = fake.url;
  const url = await ensureDaemon(project as any, config);
  const sessionId = 'pr-daemon-test-session';
  if (opts.client !== false) {
    const status = await postFresh(`${url}/rpc/connect`, JSON.stringify({ session_id: sessionId, pid: process.pid }), 30_000);
    if (status !== 200) throw new Error(`the temp daemon refused the client registration: HTTP ${status}`);
  }
  return {
    url, sessionId,
    rpc: (method, params) => rpcCall(url, method, { client_session_id: sessionId, session_id: sessionId, ...params }),
    stop: async () => {
      await shutdownAndWait(url, project.daemonPidFile);
      await fake.close();
    },
  };
}

/**
 * Stops a test's daemon and waits until its process is gone: the shutdown RPC only starts the daemon's drain, which still flushes
 * into the project folder, so a test that removes the folder next would race it (ENOTEMPTY, or the folder is found again).
 * The POST goes on a fresh connection (`postFresh`) to the daemon that serves the project NOW: the port in `daemon.port` beside the
 * pid file, else `url` (under load the daemon can idle out and a CLI child starts a replacement on another port, knowle-sjc6cup).
 * Throws when the process is still alive after `waitMs`.
 */
export async function shutdownAndWait(url: string, pidFile: string, waitMs = 30_000): Promise<void> {
  const kgDir = dirname(pidFile);
  let pid = 0;
  try { pid = Number(readFileSync(pidFile, 'utf-8').trim()); } catch { /* no pid file: nothing to wait for */ }
  let target = url;
  try { const port = Number(readFileSync(join(kgDir, 'daemon.port'), 'utf-8').trim()); if (port > 0) target = `http://127.0.0.1:${port}`; } catch { /* no port file: the given address */ }
  let post = 'no answer';
  const t0 = Date.now();
  try {
    post = `HTTP ${await postFresh(`${target}/rpc/shutdown`, JSON.stringify({ force: true }), 1500)} after ${Date.now() - t0} ms`;
  } catch (e) {
    const err = e as Error & { code?: string };
    post = `failed after ${Date.now() - t0} ms: ${err.name} ${err.message} (${err.code ?? 'no code'})`; // gone, or the evidence below
  }
  const alive = (): boolean => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; } };
  const deadline = Date.now() + waitMs;
  while (pid > 0 && alive() && Date.now() < deadline) await new Promise(r => setTimeout(r, 50));
  if (pid > 0 && alive()) {
    // The POST outcome and the log's tail are what a failure needs to name its cause (dogfood item 49).
    let tail = '';
    try { tail = readFileSync(join(kgDir, 'logs', 'daemon.log'), 'utf-8').split('\n').slice(-12).join('\n'); } catch { /* no log */ }
    throw new Error(`the temp daemon (pid ${pid}) did not exit within ${waitMs / 1000} s of its shutdown RPC (POST: ${post})\n--- daemon.log (tail) ---\n${tail}`);
  }
}
