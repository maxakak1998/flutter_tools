#!/usr/bin/env npx tsx
/**
 * OLLAMA_URL reaches a daemon (Epic knowle-p4knd8w, R-7, E-7, dogfood item 24): loadConfig applies the variable on top of
 * knowledge.json, so a daemon started with OLLAMA_URL at a closed port answers a store with an Ollama failure, which the client
 * classifies `ollama_failed`. Without the variable the file's URL is used unchanged. Temp project and HOME, built dist/.
 * Usage: npx tsx scripts/ollama-url-test.ts  (needs npm run build)
 */
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

let passed = 0, failed = 0;
const assert = (ok: boolean, name: string, d?: string) => { if (ok) { console.error(`  ✅ ${name}`); passed++; } else { console.error(`  ❌ ${name}${d ? ` — ${d}` : ''}`); failed++; } };

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'kg-ollama-url-')));
process.env.HOME = tmp;                                  // loadConfig reads ~/.knowledge-graph/knowledge.json
process.env.KG_SESSIONS_DIR = join(tmp, 'sessions');
delete process.env.OLLAMA_URL;
const { loadConfig } = await import('../dist/config.js');
const { ensureDaemon } = await import('../dist/daemon-manager.js');
const { rpcCall, classifyError } = await import('../dist/client.js');

let pidFile = '';
try {
  console.error('\n📋 E-7: no variable, the config file wins');
  mkdirSync(join(tmp, '.knowledge-graph'), { recursive: true });
  writeFileSync(join(tmp, '.knowledge-graph', 'knowledge.json'), JSON.stringify({ ollama: { url: 'http://127.0.0.1:11999' } }));
  assert(loadConfig().ollama.url === 'http://127.0.0.1:11999', 'OLLAMA_URL unset: the knowledge.json URL is used unchanged', loadConfig().ollama.url);

  console.error('\n📋 R-7: the variable wins over the file');
  process.env.OLLAMA_URL = 'http://127.0.0.1:9';
  const config = loadConfig();
  assert(config.ollama.url === 'http://127.0.0.1:9', 'loadConfig applies OLLAMA_URL on top of the file', config.ollama.url);

  const root = join(tmp, 'proj');
  const kgDir = join(root, '.knowledge-graph');
  mkdirSync(kgDir, { recursive: true });
  writeFileSync(join(kgDir, 'config.json'), JSON.stringify({ version: 1, project_id: 'ou', project_name: 'ou' }));
  const project = { projectId: 'ou', projectName: 'ou', projectDir: root, kgDir, dbPath: join(kgDir, 'data', 'knowledge'), configPath: join(kgDir, 'config.json'), daemonPortFile: join(kgDir, 'daemon.port'), daemonPidFile: join(kgDir, 'daemon.pid'), config: { version: 1, created_at: '2026-12-15T00:00:00Z', project_id: 'ou', project_name: 'ou', daemon: { port_range_start: 0, idle_timeout_ms: 60_000 }, overrides: {} } };
  pidFile = project.daemonPidFile;
  const url = await ensureDaemon(project as any, config);
  let err: unknown = null;
  try {
    await rpcCall(url, 'knowledge_store', { client_session_id: 'ou-1', content: 'a rule that needs an embedding', metadata: { summary: 'A rule', keywords: ['ou'], domain: 'ou-test', category: 'fact', importance: 'medium' } });
  } catch (e) { err = e; }
  assert(err !== null && classifyError(err).code === 'ollama_failed', 'R-7: a store against the closed port fails with ollama_failed', String((err as Error)?.message ?? err).slice(0, 200));
} finally {
  if (failed > 0) { try { console.error(`--- daemon.log (tail) ---\n${readFileSync(join(tmp, 'proj', '.knowledge-graph', 'logs', 'daemon.log'), 'utf-8').split('\n').slice(-20).join('\n')}`); } catch { /* no log */ } }
  try { const pid = Number(readFileSync(pidFile, 'utf-8').trim()); if (pid > 0) process.kill(pid, 'SIGTERM'); } catch { /* none */ }
  await new Promise(r => setTimeout(r, 1500));
  rmSync(tmp, { recursive: true, force: true });
}
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
