/**
 * A temp daemon from the built dist/ for one scratch project, with scripts/fake-ollama.ts as its
 * embedder: the recipe of scripts/goal-test.ts Part C. Needs `npm run build`. Never the real Ollama.
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { startFakeOllama, type FakeOllamaControl } from '../fake-ollama.js';

export interface TempDaemon { url: string; sessionId: string; rpc(method: string, params: Record<string, unknown>): Promise<unknown>; stop(): Promise<void> }

export async function startTempDaemon(projectRoot: string, control: FakeOllamaControl = {}): Promise<TempDaemon> {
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
  return {
    url, sessionId,
    rpc: (method, params) => rpcCall(url, method, { client_session_id: sessionId, session_id: sessionId, ...params }),
    stop: async () => {
      let pid = 0;
      try { pid = Number(readFileSync(project.daemonPidFile, 'utf-8').trim()); } catch { /* no pid file: nothing to wait for */ }
      try { await fetch(`${url}/rpc/shutdown`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ force: true }), signal: AbortSignal.timeout(1500) }); } catch { /* gone */ }
      // The shutdown RPC only starts the daemon's drain: it still flushes its exporter into the project folder. Return once the
      // process is gone, or a test that removes the folder next races the flush (ENOTEMPTY from rmSync).
      const alive = (): boolean => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; } };
      const deadline = Date.now() + 30_000;
      while (pid > 0 && alive() && Date.now() < deadline) await new Promise(r => setTimeout(r, 50));
      if (pid > 0 && alive()) {
        // Keep the evidence: seen once in a loaded suite run (pr-steps-test, 2026-12-15) with no log left to say whether the daemon
        // never got the shutdown (the 1.5 s POST timeout above) or got it and stayed in its drain or storage close.
        let tail = '';
        try { tail = readFileSync(join(kgDir, 'logs', 'daemon.log'), 'utf-8').split('\n').slice(-12).join('\n'); } catch { /* no log */ }
        throw new Error(`the temp daemon (pid ${pid}) did not exit within 30 s of its shutdown RPC\n--- daemon.log (tail) ---\n${tail}`);
      }
      await fake.close();
    },
  };
}
