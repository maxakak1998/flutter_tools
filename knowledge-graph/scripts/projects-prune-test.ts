#!/usr/bin/env npx tsx
/**
 * `kg projects prune` (Epic knowle-1x57bbe, packet board-truth, T-2.1): drops the project-list entries whose folder is
 * gone (not found), keeps everything else, and refuses a list it cannot read. Runs `node dist/cli.js projects prune`
 * with HOME set to a temp folder. Needs the build: `npm run build` first (the suite runners build once).
 * Usage: npx tsx scripts/projects-prune-test.ts
 */
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, realpathSync, statSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { tmpdir } from 'os';
import { fileURLToPath } from 'url';
import { spawn } from 'child_process';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = join(REPO, 'dist', 'cli.js');
let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const eq = (a: unknown, b: unknown, name: string): void => assert(JSON.stringify(a) === JSON.stringify(b), name, `got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);

const roots: string[] = [];
function newHome(): string {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'kg-prune-')));
  roots.push(home);
  mkdirSync(join(home, '.knowledge-graph'), { recursive: true });
  return home;
}
const registryOf = (home: string): string => join(home, '.knowledge-graph', 'registry.json');
function present(home: string, name: string): string {
  const folder = join(home, 'work', name);
  mkdirSync(join(folder, '.knowledge-graph'), { recursive: true });
  return folder;
}
const entry = (name: string, path: string): Record<string, string> => ({ id: `id-${name}`, name, path, registered_at: '2026-12-01T00:00:00.000Z', last_accessed: '2026-12-02T00:00:00.000Z' });
function write(home: string, entries: Record<string, string>[]): void {
  writeFileSync(registryOf(home), JSON.stringify({ version: 1, projects: Object.fromEntries(entries.map(e => [e.path, e])) }, null, 2) + '\n');
}
interface Run { code: number | null; out: string; err: string }
function run(home: string, args: string[]): { done: Promise<Run> } {
  const child = spawn(process.execPath, [CLI, ...args], { cwd: home, env: { ...process.env, HOME: home }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; let err = '';
  child.stdout.on('data', c => { out += c.toString(); });
  child.stderr.on('data', c => { err += c.toString(); });
  return { done: new Promise(res => child.on('close', code => res({ code, out, err }))) };
}
const prune = (home: string, ...more: string[]): Promise<Run> => run(home, ['projects', 'prune', ...more]).done;
const sleep = (ms: number): Promise<void> => new Promise(r => setTimeout(r, ms));

async function main(): Promise<void> {
  console.error('E-10 drops only the not-found entries');
  {
    const home = newHome();
    const gone1 = join(home, 'work', 'gone1'); const gone2 = join(home, 'work', 'gone2');
    const disk = `/Volumes/kg-no-such-disk-${Date.now()}/proj`;
    const a = present(home, 'a'); const b = present(home, 'b');
    const all = [entry('gone1', gone1), entry('a', a), entry('gone2', gone2), entry('disk', disk), entry('b', b)];
    write(home, all);
    const r = await prune(home);
    eq([r.code, r.out], [0, `dropped ${gone1}\ndropped ${gone2}\ndropped 2\n`], 'two dropped lines, then the count, exit 0');
    const after = JSON.parse(readFileSync(registryOf(home), 'utf-8')) as { projects: Record<string, unknown> };
    eq(after.projects, Object.fromEntries([all[1], all[3], all[4]].map(e => [e.path, e])), 'the three other entries are kept with every field unchanged');
    assert(!existsSync(`${registryOf(home)}.lock`), 'no lock file is left behind');
  }

  console.error('E-11 nothing to drop');
  {
    const home = newHome();
    const a = present(home, 'a');
    write(home, [entry('a', a)]);
    const before = readFileSync(registryOf(home), 'utf-8'); const mt = statSync(registryOf(home)).mtimeMs;
    const r = await prune(home);
    eq([r.code, r.out], [0, 'nothing to drop\n'], 'nothing missing: "nothing to drop", exit 0');
    assert(readFileSync(registryOf(home), 'utf-8') === before && statSync(registryOf(home)).mtimeMs === mt, 'nothing is written');
    const home2 = newHome();
    const r2 = await prune(home2);
    eq([r2.code, r2.out], [0, 'nothing to drop\n'], 'no registry.json: "nothing to drop", exit 0');
    assert(!existsSync(registryOf(home2)), 'no registry.json is created');
  }

  console.error('E-12 unreadable list and usage');
  {
    const home = newHome();
    writeFileSync(registryOf(home), '{oops');
    const mt = statSync(registryOf(home)).mtimeMs;
    await sleep(20);
    const r = await prune(home);
    assert(r.code === 1 && r.err.includes(`kg projects prune: ${registryOf(home)}:`) && r.out === '', 'a list that does not parse: stderr names the path and the reason, exit 1', r.err);
    assert(readFileSync(registryOf(home), 'utf-8') === '{oops' && statSync(registryOf(home)).mtimeMs === mt, 'content and modification time unchanged');
    writeFileSync(registryOf(home), JSON.stringify({ version: 1, projects: [] }));
    const r2 = await prune(home);
    assert(r2.code === 1 && r2.err.includes('projects'), '"projects" not an object: exit 1', r2.err);
    for (const args of [['projects'], ['projects', 'list'], ['projects', 'prune', 'extra']]) {
      const u = await run(home, args).done;
      assert(u.code === 2 && /usage: kg projects prune/.test(u.err), `\`kg ${args.join(' ')}\`: usage, exit 2`, u.err);
    }
  }

  console.error('E-18 the lock');
  {
    const home = newHome();
    const gone = join(home, 'work', 'gone'); const a = present(home, 'a'); const fresh = present(home, 'fresh');
    write(home, [entry('gone', gone), entry('a', a)]);
    writeFileSync(`${registryOf(home)}.lock`, '');
    const p = run(home, ['projects', 'prune']);
    await sleep(300);
    write(home, [entry('gone', gone), entry('a', a), entry('fresh', fresh)]);
    rmSync(`${registryOf(home)}.lock`);
    const r = await p.done;
    eq([r.code, r.out], [0, `dropped ${gone}\ndropped 1\n`], 'the prune waited for the lock, then dropped the not-found entry');
    const after = JSON.parse(readFileSync(registryOf(home), 'utf-8')) as { projects: Record<string, unknown> };
    eq(Object.keys(after.projects).sort(), [a, fresh].sort(), 'the entry added while the lock was held is kept');
  }
}

main().catch(e => { console.error(e); failed++; }).finally(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
  console.error(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
});
