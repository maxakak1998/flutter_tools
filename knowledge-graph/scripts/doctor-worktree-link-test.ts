#!/usr/bin/env npx tsx
/**
 * `kg doctor` and worktrees that reach a database through a link (Epic knowle-jfhfo4o): a delete command only for an
 * unused database inside the worktree itself. Built CLI, temp HOME, scratch repositories with real linked worktrees,
 * no daemon; a fake Ollama, so a healthy doctor exits 0. A printed command is never run in a shell: its path is checked to lie in the temp folder, then removed here.
 * Usage: npx tsx scripts/doctor-worktree-link-test.ts
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'fs';
import { join, sep } from 'path';
import { spawn, spawnSync } from 'child_process';
import { tempDir, track } from './fixtures/test-cleanup.js';
import { startFakeOllama } from './fake-ollama.js';

let passed = 0, failed = 0;
const assert = (ok: boolean, name: string, d?: string) => { if (ok) { console.error(`  ✅ ${name}`); passed++; } else { console.error(`  ❌ ${name}${d ? ` — ${d}` : ''}`); failed++; } };

const CLI = new URL('../dist/cli.js', import.meta.url).pathname;
const tmp = realpathSync(tempDir('kg-doctor-link-'));
const strip = (t: string) => t.replace(/\x1b\[[0-9;]*m/g, '');
const git = (cwd: string, ...a: string[]) => { const r = spawnSync('git', a, { cwd, encoding: 'utf-8' }); if (r.status !== 0) throw new Error(`git ${a.join(' ')}: ${r.stderr}`); return r.stdout; };

const ollama = await startFakeOllama();
const env: NodeJS.ProcessEnv = { ...process.env, HOME: tmp, TMPDIR: tmp, KG_SESSIONS_DIR: join(tmp, 'sessions'), OLLAMA_URL: ollama.url };
delete env.CLAUDE_PROJECT_DIR;
/** Asynchronous: the fake Ollama answers from this process. */
const run = (cwd: string, ...args: string[]) => new Promise<{ code: number | null; out: string; err: string }>((resolve) => {
  const child = track(spawn(process.execPath, [CLI, ...args], { cwd, env, timeout: 60_000 }));
  let out = '', err = '';
  child.stdout.on('data', (c) => { out += c; });
  child.stderr.on('data', (c) => { err += c; });
  child.on('close', (code) => resolve({ code, out: strip(out), err: strip(err) }));
});
const dbLines = (out: string) => out.split('\n').filter(l => /database (folder )?in a worktree|rm -rf/.test(l));

/** A repository whose kg folder is kept out of git, so a new worktree has none. */
function makeRepo(name: string): string {
  const repo = join(tmp, name, 'main');
  mkdirSync(repo, { recursive: true });
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.email', 't@t.t'); git(repo, 'config', 'user.name', 't');
  writeFileSync(join(repo, '.gitignore'), '.knowledge-graph/\n');
  mkdirSync(join(repo, 'sub'));
  writeFileSync(join(repo, 'sub', 'file.txt'), 'x\n');
  git(repo, 'add', '-A'); git(repo, 'commit', '-q', '-m', 'init');
  return repo;
}
function addWorktree(repo: string, name: string): string {
  const wt = join(repo, '..', name);
  git(repo, 'worktree', 'add', '-q', '-b', `fix/${name}`, wt, 'main');
  return realpathSync(wt);
}
const config = (dir: string, name: string) => {
  mkdirSync(join(dir, '.knowledge-graph'), { recursive: true });
  writeFileSync(join(dir, '.knowledge-graph', 'config.json'), JSON.stringify({ version: 1, project_id: `p-${name}`, project_name: name, created_at: '2026-01-01T00:00:00Z', daemon: { port_range_start: 0, idle_timeout_ms: 300_000 }, overrides: {} }));
};
/** A folder with a 2 MB file, standing in for a database. */
const database = (dir: string) => { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'big.bin'), Buffer.alloc(2 * 1048576)); };
const project = (dir: string, name: string) => { config(dir, name); database(join(dir, '.knowledge-graph', 'data')); };
const data = (dir: string) => join(dir, '.knowledge-graph', 'data');

const linked = (at: string, real: string) => `linked database folder in a worktree: ${at} leads to ${real} (2 MB) | fix: check who uses that folder before you remove anything; another project may use it (kg deletes nothing)`;
const leftover = (real: string) => `leftover database in a worktree: ${real} (2 MB) | fix: rm -rf '${real}' (the project uses the main checkout's database; kg deletes nothing)`;

/** Runs doctor in `cwd`: the database lines must be exactly `want` (each a substring of one line). */
async function check(cwd: string, want: string[], name: string): Promise<number | null> {
  const r = await run(cwd, 'doctor');
  const got = dbLines(r.out);
  assert(got.length === want.length && want.every((w, i) => got[i].includes(w)) && r.out.includes('DB path'), name, `got ${JSON.stringify(got)} ${r.err.slice(-300)}`);
  return r.code;
}

try {
  console.error('\n📋 E-1: the worktree kg folder is a link to the main one');
  const r1 = makeRepo('e1'); project(r1, 'e1');
  const w1 = addWorktree(r1, 'wt');
  symlinkSync(join(r1, '.knowledge-graph'), join(w1, '.knowledge-graph'));
  await check(r1, [], 'E-1: no line');
  await check(w1, [], 'E-9: from inside the E-1 worktree, no line');

  console.error('\n📋 E-2: only the worktree data folder is a link to the main one');
  const r2 = makeRepo('e2'); project(r2, 'e2');
  const w2 = addWorktree(r2, 'wt');
  mkdirSync(join(w2, '.knowledge-graph'));
  symlinkSync(data(r2), data(w2));
  await check(r2, [], 'E-2: no line');

  console.error('\n📋 E-3: the main data folder is a link to the worktree data folder');
  const r3 = makeRepo('e3'); config(r3, 'e3');
  const w3 = addWorktree(r3, 'wt');
  database(data(w3));
  symlinkSync(data(w3), data(r3));
  await check(r3, [], 'E-3: no line');

  console.error('\n📋 E-4: the worktree kg folder links to an archive with its own config.json');
  const r4 = makeRepo('e4'); project(r4, 'e4');
  const w4 = addWorktree(r4, 'wt');
  const archive = join(tmp, 'e4', 'archive'); project(archive, 'archive');
  symlinkSync(join(archive, '.knowledge-graph'), join(w4, '.knowledge-graph'));
  await check(r4, [linked(data(w4), data(archive))], 'E-4: the linked line, no rm');
  await check(w4, [linked(data(w4), data(archive))], 'E-9: the same line from inside the E-4 worktree');

  console.error('\n📋 E-5: the worktree data folder links to another folder');
  const r5 = makeRepo('e5'); project(r5, 'e5');
  const w5 = addWorktree(r5, 'wt');
  const other5 = join(tmp, 'e5', 'other'); database(other5);
  mkdirSync(join(w5, '.knowledge-graph'));
  symlinkSync(other5, data(w5));
  await check(r5, [linked(data(w5), other5)], 'E-5: the linked line');

  console.error('\n📋 E-6: no project in the main checkout, two worktrees each with their own');
  const r6 = makeRepo('e6');
  const w6a = addWorktree(r6, 'wt-a'); project(w6a, 'a');
  const w6b = addWorktree(r6, 'wt-b'); project(w6b, 'b');
  await check(w6a, [], 'E-6: no line about the other worktree (from a)');
  await check(w6b, [], 'E-6: no line about the other worktree (from b)');

  console.error('\n📋 E-7: the worktree config.json is not valid JSON');
  const r7 = makeRepo('e7'); project(r7, 'e7');
  const w7 = addWorktree(r7, 'wt'); database(data(w7));
  writeFileSync(join(w7, '.knowledge-graph', 'config.json'), '{ not json');
  await check(r7, [], 'E-7: no line');

  console.error('\n📋 E-8: a data folder and no config.json is a leftover; exit code and files');
  const r8 = makeRepo('e8'); project(r8, 'e8');
  const w8 = addWorktree(r8, 'wt');
  const base = await check(r8, [], 'before the leftover: no line');
  database(data(w8));
  const code = await check(r8, [leftover(data(w8))], 'E-8: the leftover line');
  assert(base === 0 && code === 0, 'exit code is 0 without and with the leftover line', `${code} vs ${base}`);
  assert(existsSync(join(data(w8), 'big.bin')) && existsSync(join(data(r8), 'big.bin')), 'doctor deleted nothing');
  // Doctor finds a project from inside a worktree only when the worktree has its own config.json (an older kg's worktree).
  config(w8, 'e8');
  await check(w8, [leftover(data(w8))], 'E-9: the same line from inside the leftover worktree');
  const printed = dbLines((await run(r8, 'doctor')).out)[0]?.match(/fix: rm -rf '([^']+)'/)?.[1] ?? '';
  const safe = printed.startsWith(tmp + sep) && existsSync(printed) && realpathSync(printed) === printed;
  assert(safe, 'the printed path lies in the temp folder and is its own real path', printed);
  if (safe) rmSync(printed, { recursive: true, force: true });
  assert(safe && !existsSync(data(w8)) && existsSync(join(data(r8), 'big.bin')), 'deleting that path leaves the main database file');

  console.error('\n📋 exit code with a linked line, and nothing deleted');
  unlinkSync(join(w4, '.knowledge-graph'));
  const base4 = (await run(r4, 'doctor')).code;
  symlinkSync(join(archive, '.knowledge-graph'), join(w4, '.knowledge-graph'));
  const linkedCode = (await run(r4, 'doctor')).code;
  assert(base4 === 0 && linkedCode === 0, 'exit code is 0 without and with the linked line', `${linkedCode} vs ${base4}`);
  assert(existsSync(join(data(archive), 'big.bin')) && existsSync(join(data(r4), 'big.bin')), 'doctor deleted nothing behind the link');

  console.error('\n📋 E-10: the project in a subfolder that one worktree links elsewhere');
  const r10 = makeRepo('e10'); project(join(r10, 'sub'), 'e10');
  const w10 = addWorktree(r10, 'wt');
  const away = join(tmp, 'e10', 'away'); database(data(away));
  rmSync(join(w10, 'sub'), { recursive: true });
  symlinkSync(away, join(w10, 'sub'));
  await check(join(r10, 'sub'), [linked(data(join(w10, 'sub')), data(away))], 'E-10: the linked line');

  console.error('\n📋 E-11: the checked project is in a worktree, a second one links to it');
  const r11 = makeRepo('e11');
  const w11a = addWorktree(r11, 'wt-a'); project(w11a, 'a');
  const w11b = addWorktree(r11, 'wt-b');
  symlinkSync(join(w11a, '.knowledge-graph'), join(w11b, '.knowledge-graph'));
  await check(w11a, [], 'E-11: no line about the second worktree');

  console.error('\n📋 E-12: another project whose data folder is a link');
  const r12 = makeRepo('e12');
  const w12a = addWorktree(r12, 'wt-a'); project(w12a, 'a');
  const w12b = addWorktree(r12, 'wt-b'); config(w12b, 'b');
  const other12 = join(tmp, 'e12', 'other'); database(other12);
  symlinkSync(other12, data(w12b));
  await check(w12a, [], 'E-12: no line');

  console.error('\n📋 the main checkout is not a worktree: its database gets no line');
  const r13 = makeRepo('r13'); database(data(r13));
  const w13 = addWorktree(r13, 'wt'); project(w13, 'a');
  await check(w13, [], 'the main checkout has data and no config.json, the project is in a worktree: no line');

  console.error('\n📋 flow-faults E-15: no project in the main copy, C\'s data folder is a link to B\'s leftover one');
  const shared = (real: string, from: string) => `database folder in a worktree that another working copy uses: ${real} (2 MB), reached from ${from} | fix: check who uses that folder before you remove anything (kg deletes nothing)`;
  const r15 = makeRepo('e15');
  const w15a = addWorktree(r15, 'wt-a'); project(w15a, 'a');
  const w15b = addWorktree(r15, 'wt-b'); database(data(w15b));
  const w15c = addWorktree(r15, 'wt-c'); mkdirSync(join(w15c, '.knowledge-graph')); symlinkSync(data(w15b), data(w15c));
  await check(w15a, [shared(data(w15b), data(w15c)), linked(data(w15c), data(w15b))], 'E-15: the new line names C, no delete command');

  console.error('\n📋 flow-faults E-16: C\'s link leads inside B\'s data folder');
  const r16 = makeRepo('e16');
  const w16a = addWorktree(r16, 'wt-a'); project(w16a, 'a');
  const w16b = addWorktree(r16, 'wt-b'); database(data(w16b)); database(join(data(w16b), 'inner'));
  const w16c = addWorktree(r16, 'wt-c'); mkdirSync(join(w16c, '.knowledge-graph')); symlinkSync(join(data(w16b), 'inner'), data(w16c));
  const r16out = await run(w16a, 'doctor');
  const got16 = dbLines(r16out.out);
  assert(got16.length === 2 && got16[0].includes(`database folder in a worktree that another working copy uses: ${data(w16b)} (`) && got16[0].includes(`reached from ${data(w16c)}`) && !r16out.out.includes('rm -rf'), 'E-16: the new line, no delete command', JSON.stringify(got16));

  console.error('\n📋 flow-faults E-17: the main copy holds the project');
  const r17 = makeRepo('e17'); project(r17, 'e17');
  const w17b = addWorktree(r17, 'wt-b'); database(data(w17b));
  const w17c = addWorktree(r17, 'wt-c'); mkdirSync(join(w17c, '.knowledge-graph')); symlinkSync(data(w17b), data(w17c));
  await check(r17, [shared(data(w17b), data(w17c)), linked(data(w17c), data(w17b))], 'E-17: the new line for B, the linked line for C, no delete command');

  console.error('\n📋 flow-faults E-18: the main copy\'s own data folder is a link to B\'s');
  const r18 = makeRepo('e18'); mkdirSync(join(r18, '.knowledge-graph'));
  const w18a = addWorktree(r18, 'wt-a'); project(w18a, 'a');
  const w18b = addWorktree(r18, 'wt-b'); database(data(w18b));
  symlinkSync(data(w18b), data(r18));
  await check(w18a, [shared(data(w18b), data(r18))], 'E-18: the new line names the main copy');

  console.error('\n📋 R-5: the no-project line and the supported way');
  const bare = join(tmp, 'bare'); mkdirSync(bare);
  const noProject = 'no project here — run kg init in the project root; in a linked git worktree do not run kg init: make a real .knowledge-graph folder at the same place as in the main checkout and copy config.json, and settings.json when there is one, from the main checkout\'s .knowledge-graph into it';
  const b = await run(bare, 'doctor');
  assert(b.out.includes(noProject), 'the no-project line', b.out.split('\n').filter(l => l.includes('no project')).join('|'));
  const r9 = makeRepo('r5'); project(r9, 'r5');
  writeFileSync(join(r9, '.knowledge-graph', 'settings.json'), JSON.stringify({ modules: { pre_edit: 'off' } }));
  const w9 = addWorktree(r9, 'wt');
  assert(!existsSync(join(w9, '.knowledge-graph')), 'a new worktree has no kg folder');
  mkdirSync(join(w9, '.knowledge-graph'));
  for (const f of ['config.json', 'settings.json']) copyFileSync(join(r9, '.knowledge-graph', f), join(w9, '.knowledge-graph', f));
  const d9 = await run(w9, 'doctor');
  assert(d9.out.includes(join(data(r9), 'knowledge')), 'doctor in the worktree uses the main checkout database', d9.out);
  const s9 = await run(w9, 'settings', 'show', '--json');
  const set = s9.code === 0 ? (JSON.parse(s9.out).settings as { key: string; value: unknown; layer: string }[]).find(s => s.key === 'modules.pre_edit') : undefined;
  assert(set?.value === 'off' && set.layer === 'shared', 'the shared setting is read from the copy', `${s9.code} ${JSON.stringify(set)} ${s9.err.slice(-200)}`);
  assert(git(w9, 'status', '--porcelain') === '' && readdirSync(join(w9, '.knowledge-graph')).sort().join() === 'config.json,settings.json', 'git lists nothing and the folder holds only the two copies', readdirSync(join(w9, '.knowledge-graph')).join());

  console.error('\n📋 R-7: the docs');
  const doc = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf-8');
  const row = doc('docs/cli.md').split('\n').find(l => l.startsWith('| `doctor`')) ?? '';
  assert(['linked database folder in a worktree', 'leftover database in a worktree', 'do not run kg init'].every(t => row.includes(t)), 'docs/cli.md doctor row: both lines and the no-project text');
  const rule = doc('.claude/rules/artifacts-install.md');
  assert(rule.includes('kept out of git') && /copy `config\.json`/.test(rule), 'artifacts-install.md names the supported way');
  assert(['docs/testing.md', 'docs/key-files.md'].every(p => doc(p).includes('doctor-worktree-link-test')), 'testing.md and key-files.md name this test');
} finally {
  await ollama.close();
  rmSync(tmp, { recursive: true, force: true });
}
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
