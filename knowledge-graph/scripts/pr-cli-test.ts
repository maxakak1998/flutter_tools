#!/usr/bin/env npx tsx
/**
 * kg command line: `pr`, `settings`, `goal` and `session` are dispatched BEFORE the
 * global parseArgs, which reads any positional holding ':' as serve:PORT and exits.
 * Spawns the CLI from SOURCE through the tsx binary inside a temp project. No daemon.
 */
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, realpathSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { spawnSync } from 'child_process';

const REPO = new URL('..', import.meta.url).pathname;
const TSX = join(REPO, 'node_modules', '.bin', 'tsx');
const CLI = join(REPO, 'src', 'cli.ts');

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'kg-pr-cli-')));
const proj = join(tmp, 'proj');
const home = join(tmp, 'home');
mkdirSync(join(proj, '.knowledge-graph'), { recursive: true });
mkdirSync(home, { recursive: true });
writeFileSync(join(proj, '.knowledge-graph', 'config.json'), JSON.stringify({
  version: 1, project_id: 'cli-test', project_name: 'proj', created_at: '2026-12-09T00:00:00Z',
  daemon: { port_range_start: 0, idle_timeout_ms: 300000 }, overrides: {},
}));
const env = { ...process.env, HOME: home, KG_SESSIONS_DIR: join(tmp, 'sessions'), CLAUDE_CODE_SESSION_ID: 'cli-test-session', CLAUDE_PROJECT_DIR: '' };

function kg(args: string[]): { status: number | null; all: string } {
  const r = spawnSync(TSX, [CLI, ...args], { cwd: proj, env, encoding: 'utf-8' });
  return { status: r.status, all: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

try {
  const goal = kg(['goal', 'get', 'fix a:b']);
  assert(!goal.all.includes('Invalid port number'), 'kg goal get "fix a:b" is not read as serve:PORT', goal.all);
  assert(goal.status === 0, 'kg goal get exits 0', `status ${goal.status}: ${goal.all}`);

  const exp = kg(['pr', 'export', '--url', 'https://host/x/-/merge_requests/1']);
  assert(!exp.all.includes('Invalid port number'), 'kg pr export --url https://... is not read as serve:PORT', exp.all);
  assert(exp.status === 2, 'kg pr export in a project that has not adopted the flow exits 2', `status ${exp.status}`);

  const set = kg(['settings', 'set', 'pr.runners.x', '{"a":1}']);
  assert(!set.all.includes('Invalid port number'), 'kg settings set k {"a":1} is not read as serve:PORT', set.all);
  assert(set.status === 0 && readFileSync(join(proj, '.knowledge-graph', 'settings.local.json'), 'utf-8').includes('"a": 1'), 'kg settings set writes the JSON value to the local layer of the temp project', `status ${set.status}: ${set.all}`);

  const bare = kg(['pr']);
  assert(bare.status === 2 && bare.all.includes('kg change'), 'bare kg change prints usage and exits 2', bare.all);
  const help = kg(['pr', '--help']);
  assert(help.status === 0 && help.all.includes('kg change'), 'kg change --help prints usage and exits 0', help.all);

  for (const c of ['goal', 'session']) for (const fl of ['-h', '--help']) {
    const hh = kg([c, fl]);
    assert(hh.status === 0 && hh.all.includes('Semantic knowledge base MCP server'), `kg ${c} ${fl} prints the global help and exits 0 (LOW-7)`, `status ${hh.status}: ${hh.all.slice(0, 200)}`);
  }

  for (const c of ['lint', 'gate']) {
    const pd = kg(['pr', c, '--packet-dir', 'x']);
    assert(pd.status === 2 && /unknown/i.test(pd.all), `kg pr ${c} --packet-dir x exits 2 as an unknown option (knowle-xnzgw4r)`, `status ${pd.status}: ${pd.all}`);
  }

  const serve = kg(['serve:notaport']);
  assert(serve.all.includes('Invalid port number'), 'serve:PORT parsing is unchanged for other commands', serve.all);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
