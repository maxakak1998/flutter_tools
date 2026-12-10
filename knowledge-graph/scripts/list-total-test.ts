#!/usr/bin/env npx tsx
/**
 * TR6 P4: `kg list` says how many chunks exist when it cuts the list. Needs `npm run build` (temp daemon from dist/,
 * the fake Ollama, temp HOME and KG_SESSIONS_DIR). Three chunks are stored; the CLI runs from source via tsx.
 *   --limit 2   -> two rows and "showing 2 of 3; --limit N to see more"
 *   no flag     -> all three rows, no "showing" line (default limit 50 is not reached)
 */
import { mkdtempSync, mkdirSync, writeFileSync, realpathSync } from 'fs';
import { join, dirname } from 'path';
import { tmpdir } from 'os';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { startTempDaemon } from './fixtures/pr-daemon.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

async function main(): Promise<void> {
  console.error('🧪 kg list total test (TR6 P4)');
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'kg-list-total-')));
  const home = join(root, 'home');
  process.env.HOME = home;
  process.env.KG_SESSIONS_DIR = join(root, 'sessions');
  mkdirSync(home, { recursive: true });
  const proj = join(root, 'proj');
  const kgDir = join(proj, '.knowledge-graph');
  mkdirSync(join(kgDir, 'sync', 'chunks'), { recursive: true });
  writeFileSync(join(kgDir, 'config.json'), JSON.stringify({ version: 2, project_id: 'list-total', project_name: 'list-total', created_at: '2026-12-10T00:00:00Z', daemon: { port_range_start: 0, idle_timeout_ms: 60000 }, overrides: {} }, null, 2) + '\n');

  const d = await startTempDaemon(proj);
  try {
    for (const n of ['alpha', 'bravo', 'charlie']) {
      await d.rpc('knowledge_store', { content: `Chunk ${n} holds a distinct statement about ${n}.`, metadata: { summary: `summary ${n}`, keywords: [n, 'list'], domain: 'test', category: 'fact', importance: 'medium' } });
    }
    const run = (...args: string[]): string => {
      const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, OLLAMA_URL: 'http://127.0.0.1:9', NO_COLOR: '1' };
      delete env.CLAUDE_PROJECT_DIR;
      const r = spawnSync('npx', ['tsx', join(ROOT, 'src', 'cli.ts'), 'list', '--session', 'list-total-session', ...args], { cwd: proj, encoding: 'utf-8', env });
      return `${r.stdout ?? ''}${r.stderr ?? ''}`;
    };
    const rows = (out: string) => (out.match(/summary (alpha|bravo|charlie)/g) ?? []).length;

    const cut = run('--limit', '2');
    assert(rows(cut) === 2, '--limit 2 prints two rows', cut);
    assert(/showing 2 of 3; --limit N to see more/.test(cut), 'a cut list says "showing 2 of 3; --limit N to see more"', cut);

    const all = run();
    assert(rows(all) === 3, 'no flag prints all three rows', all);
    assert(!/showing \d+ of/.test(all), 'an uncut list has no "showing" line', all);
  } finally {
    await d.stop();
  }
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
