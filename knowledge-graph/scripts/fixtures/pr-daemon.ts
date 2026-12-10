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
      try { await fetch(`${url}/rpc/shutdown`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ force: true }), signal: AbortSignal.timeout(1500) }); } catch { /* gone */ }
      await fake.close();
    },
  };
}
