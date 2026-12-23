/**
 * A temp daemon from the built dist/ for one scratch project, with scripts/fake-ollama.ts as its
 * embedder: the recipe of scripts/goal-test.ts Part C. Needs `npm run build`. Never the real Ollama.
 *
 * The daemon arms its idle stop at start-up and only a registered client (/rpc/connect) clears it; a plain call does not. In a real
 * session the Claude Code connection is that client, so this helper registers the test process the same way, and the daemon stays
 * up while the test runs. `{ client: false }` skips the registration for a test of the idle rule itself (sync-idle-daemon-test).
 */
import { readFileSync } from 'fs';
import { request as httpRequest } from 'http';
import { join } from 'path';
import { startFakeOllama, type FakeOllamaControl } from '../fake-ollama.js';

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
      let pid = 0;
      try { pid = Number(readFileSync(project.daemonPidFile, 'utf-8').trim()); } catch { /* no pid file: nothing to wait for */ }
      // The daemon that serves the project NOW: under load the one started above can idle out (60 s with no client) and a CLI
      // child starts a replacement on another port, whose pid is the one in the pid file (knowle-sjc6cup).
      let target = url;
      try { const port = Number(readFileSync(project.daemonPortFile, 'utf-8').trim()); if (port > 0) target = `http://127.0.0.1:${port}`; } catch { /* no port file: the address from start */ }
      let post = 'no answer';
      const t0 = Date.now();
      try {
        post = `HTTP ${await postFresh(`${target}/rpc/shutdown`, JSON.stringify({ force: true }), 1500)} after ${Date.now() - t0} ms`;
      } catch (e) {
        const err = e as Error & { code?: string };
        post = `failed after ${Date.now() - t0} ms: ${err.name} ${err.message} (${err.code ?? 'no code'})`; // gone, or the evidence below
      }
      // The shutdown RPC only starts the daemon's drain: it still flushes its exporter into the project folder. Return once the
      // process is gone, or a test that removes the folder next races the flush (ENOTEMPTY from rmSync).
      const alive = (): boolean => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; } };
      const deadline = Date.now() + 30_000;
      while (pid > 0 && alive() && Date.now() < deadline) await new Promise(r => setTimeout(r, 50));
      if (pid > 0 && alive()) {
        // Keep the evidence. pr-steps-test Part D failed here in four loaded suite runs on 2026-12-15 (once, then 3 of 3 between
        // 01:20 and 01:59 while other builders ran) and in none of three later suite runs (two under 6 CPU burners); each time the
        // daemon.log had no "shutdown requested" or "shutdown refused" line, so the POST never reached the handler, and the error
        // it got was lost. The POST outcome below is what a next failure needs to name the cause (dogfood item 49).
        let tail = '';
        try { tail = readFileSync(join(kgDir, 'logs', 'daemon.log'), 'utf-8').split('\n').slice(-12).join('\n'); } catch { /* no log */ }
        throw new Error(`the temp daemon (pid ${pid}) did not exit within 30 s of its shutdown RPC (POST: ${post})\n--- daemon.log (tail) ---\n${tail}`);
      }
      await fake.close();
    },
  };
}

/**
 * Stops a daemon that a test started with `ensureDaemon` (no TempDaemon handle) and waits until its process is gone: the shutdown RPC only
 * starts the stop, and a daemon that is still stopping writes into the project folder, so a test that removes the folder before the process
 * is gone finds the folder again (test-load, leftover of governing-rules-test and links-anchor-test).
 */
export async function shutdownAndWait(url: string, pidFile: string): Promise<void> {
  let pid = 0;
  try { pid = Number(readFileSync(pidFile, 'utf-8').trim()); } catch { /* no pid file: nothing to wait for */ }
  try { await fetch(`${url}/rpc/shutdown`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ force: true }), signal: AbortSignal.timeout(1500) }); } catch { /* the daemon may close the socket as it stops */ }
  const alive = (): boolean => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; } };
  const deadline = Date.now() + 30_000;
  while (pid > 0 && alive() && Date.now() < deadline) await new Promise(r => setTimeout(r, 50));
}
