#!/usr/bin/env npx tsx
/**
 * kg command line: `pr`, `settings`, `goal` and `session` are dispatched BEFORE the
 * global parseArgs, which reads any positional holding ':' as serve:PORT and exits.
 * Spawns the CLI from SOURCE through the tsx binary inside a temp project. No daemon.
 */
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, statSync, rmSync, realpathSync } from 'fs';
import { createHash } from 'crypto';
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

function kg(args: string[]): { status: number | null; all: string; out: string } {
  const r = spawnSync(TSX, [CLI, ...args], { cwd: proj, env, encoding: 'utf-8' });
  return { status: r.status, all: `${r.stdout ?? ''}${r.stderr ?? ''}`, out: r.stdout ?? '' };
}

/** Path and content hash of every file under the temp project, plus the folder's own entries: what a command changed. */
function snapshot(dir: string = proj): string {
  const rows: string[] = [];
  for (const n of readdirSync(dir).sort()) {
    const f = join(dir, n);
    rows.push(statSync(f).isDirectory() ? `${f}/\n${snapshot(f)}` : `${f} ${createHash('sha256').update(readFileSync(f)).digest('hex')}`);
  }
  return rows.join('\n');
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

  // knowle-gmk6t27 R-6 / E-5: --help on every kg change subcommand prints its usage line, exits 0 and changes nothing
  const SUBS = ['abandon', 'bead', 'diff-hash', 'epic', 'evidence', 'export', 'feedback', 'gate', 'lint', 'list', 'modules', 'new', 'output', 'rebind', 'review', 'setup', 'stamp', 'status', 'templates', 'tick', 'todo', 'validate'];
  const withSub = ['epic check', 'epic review', 'evidence run', 'evidence attach', 'bead write', 'bead refresh', 'todo sync', 'templates show', 'templates init'];
  for (const c of [...SUBS, ...withSub]) {
    const before = snapshot();
    const h = kg(['change', ...c.split(' '), '--help']);
    assert(h.status === 0 && h.out.includes(`usage: kg change ${c.split(' ')[0]}`), `kg change ${c} --help prints its usage on stdout and exits 0`, `status ${h.status}: ${h.all.slice(0, 200)}`);
    assert(snapshot() === before, `kg change ${c} --help changes no file (no packet, no daemon files)`);
  }
  const hn = kg(['change', 'new', 'x', '--bead', 'b-1', '--help']);
  assert(hn.status === 0 && hn.out.includes('usage: kg change new') && !hn.all.includes('unknown flag'), 'kg change new <slug> --bead B --help still prints the usage of new', hn.all.slice(0, 200));
  const after = kg(['change', 'evidence', 'run', '--', 'echo', '--help']);
  assert(!after.out.includes('usage: kg change evidence run') , 'a --help after -- belongs to the command, not to kg', after.all.slice(0, 200));

  const serve = kg(['serve:notaport']);
  assert(serve.all.includes('Invalid port number'), 'serve:PORT parsing is unchanged for other commands', serve.all);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
