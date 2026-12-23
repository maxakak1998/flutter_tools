#!/usr/bin/env npx tsx
/**
 * A teammate's first kg commands (Epic knowle-8fcunma): the five daemon commands start the daemon, `kg change status` with
 * no packet exits 0, `kg doctor` warns about leftover worktree databases, a failed start says why, hooks never start one.
 * Built CLI, temp HOME, scratch git repositories with real linked worktrees, a real daemon (Ollama pointed at a closed port).
 * Every daemon it starts is stopped in `finally`. Usage: npx tsx scripts/newcomer-cli-test.ts
 */
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import { spawnSync } from 'child_process';
import { tempDir } from './fixtures/test-cleanup.js';

let passed = 0, failed = 0;
const assert = (ok: boolean, name: string, d?: string) => { if (ok) { console.error(`  ✅ ${name}`); passed++; } else { console.error(`  ❌ ${name}${d ? ` — ${d}` : ''}`); failed++; } };

const CLI = new URL('../dist/cli.js', import.meta.url).pathname;
const tmp = realpathSync(tempDir('kg-newcomer-'));
const strip = (t: string) => t.replace(/\x1b\[[0-9;]*m/g, '');
const git = (cwd: string, ...a: string[]) => { const r = spawnSync('git', a, { cwd, encoding: 'utf-8' }); if (r.status !== 0) throw new Error(`git ${a.join(' ')}: ${r.stderr}`); return r.stdout; };

/** A repository whose top folder is a KG project; `adopted` writes the pr settings section. */
function makeRepo(name: string, adopted: boolean): string {
  const repo = join(tmp, name);
  mkdirSync(join(repo, '.knowledge-graph'), { recursive: true });
  git(tmp, 'init', '-q', '-b', 'main', repo);
  git(repo, 'config', 'user.email', 't@t.t'); git(repo, 'config', 'user.name', 't');
  writeFileSync(join(repo, '.knowledge-graph', 'config.json'), JSON.stringify({ version: 1, project_id: `p-${name}`, project_name: name, created_at: '2026-01-01T00:00:00Z', daemon: { port_range_start: 0, idle_timeout_ms: 300_000 }, overrides: {} }));
  if (adopted) writeFileSync(join(repo, '.knowledge-graph', 'settings.json'), JSON.stringify({ pr: {} }));
  writeFileSync(join(repo, '.gitignore'), '.knowledge-graph/data/\n.knowledge-graph/daemon.*\n.knowledge-graph/logs/\n.knowledge-graph/cache/\n.knowledge-graph/state/\n');
  git(repo, 'add', '-A'); git(repo, 'commit', '-q', '-m', 'init');
  return repo;
}

const baseEnv = { ...process.env, HOME: tmp, TMPDIR: tmp, KG_SESSIONS_DIR: join(tmp, 'sessions'), OLLAMA_URL: 'http://127.0.0.1:9', CLAUDE_CODE_SESSION_ID: 'NC1' };
const run = (cwd: string, args: string[], input = '') => {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd, env: { ...baseEnv, CLAUDE_PROJECT_DIR: cwd }, input, encoding: 'utf-8', timeout: 60_000 });
  return { code: r.status, out: strip(r.stdout ?? ''), err: strip(r.stderr ?? '') };
};
const portFile = (repo: string) => join(repo, '.knowledge-graph', 'daemon.port');
async function answers(repo: string): Promise<boolean> {
  if (!existsSync(portFile(repo))) return false;
  try { const res = await fetch(`http://127.0.0.1:${readFileSync(portFile(repo), 'utf-8').trim()}/health`, { signal: AbortSignal.timeout(3000) }); return (await res.json() as { status: string }).status === 'ok'; } catch { return false; }
}
const stop = (repo: string) => run(repo, ['stop']);
const repos: string[] = [];

try {
  const main = makeRepo('proj', true); repos.push(main);
  const wt = join(tmp, 'wt-a');
  git(main, 'worktree', 'add', '-q', '-b', 'fix/a', wt, 'main');

  console.error('\n📋 E-1: kg list with no daemon starts it');
  assert(!(await answers(main)), 'no daemon before');
  const l1 = run(main, ['list']);
  assert(l1.code === 0, 'kg list exits 0', `${l1.code} ${l1.err.slice(-300)}`);
  assert(l1.err.split('\n').filter(l => l === 'Starting the KG daemon for proj').length === 1, 'one stderr line "Starting the KG daemon for proj"', l1.err.slice(-300));
  assert(!l1.err.includes('Daemon not running') && await answers(main), 'no "Daemon not running"; the daemon answers /health');
  const l2 = run(main, ['list']);
  assert(l2.code === 0 && l2.out === l1.out && !l2.err.includes('Starting the KG daemon'), 'a second kg list prints the same stdout and starts nothing', JSON.stringify([l1.out, l2.out]));

  console.error('\n📋 E-8: query, sync export, sync import, sync resolve each start it');
  const cmds: string[][] = [['query', 'anything'], ['sync', 'export'], ['sync', 'import'], ['sync', 'resolve', 'none', 'keep-local']];
  for (const c of cmds) {
    stop(main);
    const r = run(main, c);
    assert(!r.out.includes('Daemon not running') && !r.err.includes('Daemon not running') && await answers(main), `kg ${c.join(' ')}: no "Daemon not running", daemon answering`, `${r.code} ${r.err.slice(-300)}`);
  }

  console.error('\n📋 E-2: from a linked worktree, the main checkout\'s daemon is used');
  stop(main);
  const w = run(wt, ['list']);
  assert(w.code === 0 && await answers(main), 'kg list in the worktree exits 0 and the main checkout\'s daemon answers', `${w.code} ${w.err.slice(-300)}`);
  assert(!existsSync(join(wt, '.knowledge-graph', 'data')), 'no .knowledge-graph/data in the worktree');

  console.error('\n📋 E-4: the prompt hook never starts a daemon');
  stop(main);
  const h = run(main, ['context'], JSON.stringify({ session_id: 'NC1', prompt: 'hello world, a long enough prompt for the hook' }));
  assert(h.out.trim() === '' && !(await answers(main)) && !existsSync(portFile(main)), 'kg context prints nothing and leaves no daemon', JSON.stringify(h.out.slice(0, 200)));

  console.error('\n📋 E-3: no KG project: the no-project line, nothing started');
  const bare = join(tmp, 'bare'); mkdirSync(bare);
  for (const c of cmds.concat([['list']])) {
    const r = run(bare, c);
    assert(r.code === 1 && r.err.includes('No .knowledge-graph/ found. Run `kg init` first.') && !existsSync(join(bare, '.knowledge-graph')), `kg ${c.join(' ')} in a folder with no project: exit 1, no-project line`, `${r.code} ${r.err.slice(-200)}`);
  }

  console.error('\n📋 E-9: a failed start says why and exits 1');
  const bad = makeRepo('bad', true); repos.push(bad);
  writeFileSync(join(bad, '.knowledge-graph', 'data'), 'a regular file where the data folder should be');
  const f = run(bad, ['list']);
  assert(f.code === 1 && f.err.includes('Failed to start daemon: the daemon exited') && !f.err.includes('timed out'), 'kg list: "Failed to start daemon:" with the daemon\'s exit as the cause (not a timeout), exit 1', `${f.code} ${f.err.slice(-300)}`);

  console.error('\n📋 E-5: kg change status on a branch with no packet');
  git(main, 'checkout', '-q', '-b', 'fix/newbranch');
  const s = run(main, ['change', 'status']);
  const line = `packet: branch fix/newbranch has no packet | fix: kg change new`;
  assert(s.code === 0 && (s.out + s.err).includes(line), 'exit 0 and the "has no packet ... kg change new" line', `${s.code} ${s.out}${s.err}`);
  const plain = makeRepo('plain', false); repos.push(plain);
  git(plain, 'checkout', '-q', '-b', 'fix/x');
  const s2 = run(plain, ['change', 'status']);
  assert(s2.code === 2, 'a project without a pr section still exits 2', `${s2.code} ${s2.out}${s2.err}`);
  git(main, 'checkout', '-q', 'main');

  console.error('\n📋 E-6 / E-10: kg doctor warns about a leftover worktree database');
  const leftover = (r: { out: string }) => r.out.split('\n').filter(l => /leftover|rm -rf/.test(l));
  const base = run(main, ['doctor']);
  assert(leftover(base).length === 0, 'before the leftover: no such line', leftover(base).join('|'));
  const wtData = join(wt, '.knowledge-graph', 'data');
  mkdirSync(wtData, { recursive: true });
  writeFileSync(join(wtData, 'big.bin'), Buffer.alloc(2 * 1048576));
  const d1 = run(main, ['doctor']);
  const ll = leftover(d1);
  assert(ll.length === 1 && ll[0].includes(wtData) && ll[0].includes('2 MB') && ll[0].includes(`rm -rf '${wtData}'`), 'exactly one warn line with the folder, 2 MB and the rm -rf command', JSON.stringify(ll));
  assert(existsSync(join(wtData, 'big.bin')), 'doctor deleted nothing');
  assert(d1.code === base.code, 'the exit code equals the run without the leftover', `${d1.code} vs ${base.code}`);
  const d2 = run(wt, ['doctor']);
  assert(ll.length === 1 && JSON.stringify(leftover(d2)) === JSON.stringify(ll),'E-10: run from inside the worktree prints the same line', JSON.stringify(leftover(d2)));
  rmSync(wt, { recursive: true, force: true });
  const d3 = run(main, ['doctor']);
  assert(leftover(d3).length === 0, 'worktree folder deleted: no line and no crash', leftover(d3).join('|') + d3.err.slice(-200));
  assert(existsSync(join(main, '.knowledge-graph', 'data')) && leftover(base).length === 0, 'the main checkout\'s own data folder never warns');
} finally {
  for (const r of repos) { try { stop(r); } catch { /* best effort */ } }
  rmSync(tmp, { recursive: true, force: true });
}
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
