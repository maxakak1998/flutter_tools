#!/usr/bin/env npx tsx
/**
 * Hooks with `kg` on PATH but no `node` (Epic knowle-p4knd8w, R-13, E-8, dogfood item 44): a GUI-launched Claude can have a PATH
 * where the `kg` launcher (`#!/usr/bin/env node`) is found and node is not. Every installed hook must still exit 0 with at most one
 * line, naming node. Generated hooks from scripts/setup-hooks.sh into a temp project, a stand-in `kg` with the same shebang,
 * a PATH of that folder plus /usr/bin:/bin (no node there). Usage: npx tsx scripts/hook-no-node-test.ts
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { spawnSync } from 'child_process';
import { writeExe } from './fixtures/exe.js';

let passed = 0, failed = 0;
const assert = (ok: boolean, name: string, d?: string) => { if (ok) { console.error(`  ✅ ${name}`); passed++; } else { console.error(`  ❌ ${name}${d ? ` — ${d}` : ''}`); failed++; } };

const SETUP = new URL('./setup-hooks.sh', import.meta.url).pathname;
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'kg-no-node-')));
try {
  if (spawnSync('jq', ['--version']).status !== 0) { assert(false, 'jq is installed (required by setup-hooks.sh)'); process.exit(1); }
  const proj = join(tmp, 'proj');
  mkdirSync(join(proj, '.knowledge-graph'), { recursive: true });
  writeFileSync(join(proj, '.knowledge-graph', 'config.json'), JSON.stringify({ version: 1, project_id: 'nn', project_name: 'nn' }));
  const inst = spawnSync('bash', [SETUP], { cwd: proj, encoding: 'utf-8' });
  assert(inst.status === 0, 'setup-hooks.sh installs the hooks into a temp project', (inst.stderr || inst.stdout).slice(-200));
  const hooksDir = join(proj, '.claude', 'hooks');
  const bin = join(tmp, 'bin');
  writeExe(join(bin, 'kg'), '#!/usr/bin/env node\nconsole.log("real kg")\n');
  const jq = spawnSync('sh', ['-c', 'command -v jq'], { encoding: 'utf-8' }).stdout.trim();
  mkdirSync(join(tmp, 'tools'));
  spawnSync('ln', ['-s', jq, join(tmp, 'tools', 'jq')]);
  const env = { PATH: `${bin}:${join(tmp, 'tools')}:/usr/bin:/bin`, HOME: tmp, CLAUDE_PROJECT_DIR: proj, KG_RUN_EXTRA_PATH: '', TMPDIR: tmp };
  assert(spawnSync('sh', ['-c', 'command -v node'], { env, encoding: 'utf-8' }).stdout.trim() === '', 'setup: node is not on the test PATH');
  assert(spawnSync('sh', ['-c', 'kg'], { env, encoding: 'utf-8' }).status === 127, 'setup: kg on this PATH fails with 127, as in the report');

  console.error('\n📋 R-13: every hook that runs kg');
  const run = (script: string, args: string[], input: string) => spawnSync('bash', [join(hooksDir, script), ...args], { cwd: proj, env, input, encoding: 'utf-8', timeout: 30_000 });
  const lines = (r: { stdout: string | null; stderr: string | null }) => `${r.stdout ?? ''}${r.stderr ?? ''}`.split('\n').filter(Boolean);
  const gateInput = JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git push origin main' }, cwd: proj });
  const cases: Array<[string, string, string[], string]> = [
    ['kg-run.sh prime', 'kg-run.sh', ['prime'], JSON.stringify({ session_id: 'NN1', source: 'startup' })],
    ['kg-run.sh goal pre-edit', 'kg-run.sh', ['goal', 'pre-edit'], JSON.stringify({ session_id: 'NN1', tool_name: 'Edit', tool_input: { file_path: join(proj, 'a.ts') } })],
    ['kg-run.sh hook post-tool', 'kg-run.sh', ['hook', 'post-tool'], JSON.stringify({ session_id: 'NN1', tool_name: 'mcp__knowledge-graph__knowledge_list', tool_input: {} })],
    ['kg-run.sh context', 'kg-run.sh', ['context'], JSON.stringify({ session_id: 'NN1', prompt: 'hello' })],
    ['kg-pr-gate.sh', 'kg-pr-gate.sh', [], gateInput],
  ];
  for (const [name, script, args, input] of cases) {
    const r = run(script, args, input);
    const l = lines(r);
    assert(r.status === 0 && l.length <= 1 && (l.length === 0 || /node/i.test(l[0])), `${name}: exit 0, at most one line, naming node`, `exit ${r.status}: ${JSON.stringify(l)}`);
    // the line must be the hook's own: env's wording differs between macOS and GNU (GNU adds a second hint line), so a hook must never relay it
    assert(!l.some(x => /^env:/.test(x)), `${name}: never relays env's own output`, JSON.stringify(l));
  }
  const prime = run('kg-run.sh', ['prime'], JSON.stringify({ session_id: 'NN1', source: 'startup' }));
  assert(/node/i.test(prime.stdout ?? ''), 'kg-run.sh prime says so on stdout (the one line the session sees)', JSON.stringify(prime.stdout));

  console.error('\n📋 R-13: every other installed hook script (none runs kg)');
  const others = readdirSync(hooksDir).filter(f => /^kg-.*\.sh$/.test(f) && !['kg-lib.sh', 'kg-run.sh', 'kg-pr-gate.sh'].includes(f));
  const bad: string[] = [];
  for (const f of others) {
    const r = spawnSync('bash', [join(hooksDir, f)], { cwd: proj, env, input: '{}', encoding: 'utf-8', timeout: 30_000 });
    // these scripts print their own hints for an empty input; what matters is that none of them runs kg (no `env: node` error) and none crashes
    if (r.status !== 0 && r.status !== 2) bad.push(`${f}: exit ${r.status}`);
    else if (lines(r).some(l => /env: node|node: No such/i.test(l))) bad.push(`${f}: ${lines(r).find(l => /node/i.test(l))}`);
  }
  assert(bad.length === 0, `the other ${others.length} hook scripts exit cleanly and none runs kg`, bad.join(' | '));

  console.error('\n📋 E-8: with node on PATH the wrapper behaves as before');
  const nodeDir = join(tmp, 'nodebin');
  mkdirSync(nodeDir);
  spawnSync('ln', ['-s', process.execPath, join(nodeDir, 'node')]);
  const withNode = spawnSync('bash', [join(hooksDir, 'kg-run.sh'), 'prime'], { cwd: proj, env: { ...env, PATH: `${nodeDir}:${env.PATH}` }, input: '{}', encoding: 'utf-8' });
  assert(withNode.status === 0 && (withNode.stdout ?? '').includes('real kg'), 'node present: kg runs', JSON.stringify(withNode));
} finally { rmSync(tmp, { recursive: true, force: true }); }
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
