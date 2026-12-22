#!/usr/bin/env npx tsx
/**
 * The settings line of kg change status and kg doctor in a linked worktree (Epic knowle-gmk6t27, item ay; R-4, E-4).
 * A temp git repository with a linked worktree; status runs in-process (runPrCli), doctor as a child process of dist/cli.js
 * (async spawn, so the event loop is never blocked). Needs `npm run build` first.
 */
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync, existsSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { spawn, spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { runPrCli } from '../src/pr/cli.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const CLI = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'dist', 'cli.js');
const git = (cwd: string, ...a: string[]) => { const r = spawnSync('git', a, { cwd, encoding: 'utf-8' }); if (r.status !== 0) throw new Error(`git ${a.join(' ')}: ${r.stderr}`); };

interface Layout { main: string; wt: string }
/** mainSettings / wtSettings: the text of .knowledge-graph/settings.json in each checkout, or null for none. */
function layout(mainSettings: string | null, wtSettings: string | null): Layout {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'kg-settings-line-')));
  const main = join(root, 'main');
  mkdirSync(join(main, '.knowledge-graph'), { recursive: true });
  git(main, 'init', '-q', '-b', 'main');
  git(main, 'config', 'user.email', 't@t'); git(main, 'config', 'user.name', 't');
  writeFileSync(join(main, '.knowledge-graph', 'config.json'), JSON.stringify({ project_id: 'p1', project_name: 'p', kg_format: 1 }));
  writeFileSync(join(main, '.gitignore'), '.knowledge-graph/settings.json\n.knowledge-graph/data/\n');
  git(main, 'add', '-A'); git(main, 'commit', '-q', '-m', 'init');
  const wt = join(root, 'wt');
  git(main, 'worktree', 'add', '-q', '-b', 'fix/x', wt);
  if (mainSettings !== null) writeFileSync(join(main, '.knowledge-graph', 'settings.json'), mainSettings);
  if (wtSettings !== null) writeFileSync(join(wt, '.knowledge-graph', 'settings.json'), wtSettings);
  return { main, wt };
}
const dispose = (l: Layout) => rmSync(join(l.main, '..'), { recursive: true, force: true });

async function statusOut(cwd: string): Promise<string> {
  const old = process.cwd();
  const w = process.stdout.write.bind(process.stdout), e = process.stderr.write.bind(process.stderr);
  let buf = '';
  process.chdir(cwd);
  delete process.env.CLAUDE_PROJECT_DIR;
  (process.stdout.write as unknown) = (s: string) => { buf += s; return true; };
  (process.stderr.write as unknown) = () => true;
  try { await runPrCli(['change', 'status']); } finally { process.stdout.write = w; process.stderr.write = e; process.chdir(old); }
  return buf;
}
function doctorOut(cwd: string): Promise<string> {
  return new Promise((resolve) => {
    const env = { ...process.env }; delete env.CLAUDE_PROJECT_DIR;
    const p = spawn('node', [CLI, 'doctor'], { cwd, env });
    let buf = '';
    p.stdout.on('data', (d) => { buf += d; });
    p.stderr.on('data', (d) => { buf += d; });
    p.on('close', () => resolve(buf.replace(/\x1b\[[0-9;]*m/g, '')));
  });
}
const lineOf = (out: string): string[] => out.split('\n').filter(l => /settings: |Settings file/.test(l) && /settings\.json|defaults/.test(l));

const l0 = (m: string): string => join(m, '..', 'wt');
const SAME = '{"pr":{"version":1}}\n';
const OTHER = '{"pr":{"version":1,"target_branch":"develop"}}\n';

async function check(name: string, mainS: string | null, wtS: string | null, expect: (main: string, lines: string[]) => boolean, noLine = false, cwdOf: (l: Layout) => string = l => l.wt): Promise<void> {
  console.error(`\n[case] ${name}`);
  const l = layout(mainS, wtS);
  try {
    for (const [cmd, run] of [['status', statusOut], ['doctor', doctorOut]] as const) {
      const out = await run(cwdOf(l));
      const lines = lineOf(out);
      if (noLine) assert(lines.length === 0, `${cmd}: no settings line`, lines.join(' | '));
      else assert(lines.length === 1 && expect(l.main, lines), `${cmd}: one settings line`, lines.join(' | ') || out.slice(0, 300));
    }
  } finally { dispose(l); }
}

if (!existsSync(CLI)) { console.error(`dist/cli.js missing: run npm run build first`); process.exit(2); }
const LOCAL = (m: string) => `local from ${join(m, '.knowledge-graph', 'settings.local.json')}`;
const GONE = "this worktree's copy is not read";
await check('worktree with its own settings file (equal to main): nothing to say', SAME, SAME, () => true, true);
await check('both settings files missing: nothing to say', null, null, () => true, true);
await check('only the worktree has a settings file', null, SAME, (m, ls) => ls[0].includes(`shared from ${join(l0(m), '.knowledge-graph', 'settings.json')}`) && ls[0].includes(LOCAL(m)) && !ls[0].includes(GONE));
await check('the two files differ only in spaces (E-8)', SAME, SAME.replace('{', '{ '), (m, ls) => ls[0].includes(`shared from ${join(l0(m), '.knowledge-graph', 'settings.json')}`) && ls[0].includes(LOCAL(m)));
await check('worktree with a differing settings file', SAME, OTHER, (m, ls) => ls[0].includes(`shared from ${join(l0(m), '.knowledge-graph', 'settings.json')}`) && ls[0].includes(LOCAL(m)) && !ls[0].includes(GONE));
await check('main has a settings file, the worktree has none', SAME, null, (m, ls) => ls[0].includes(`no shared file in ${join(l0(m), '.knowledge-graph')} (defaults used)`) && ls[0].includes(LOCAL(m)));
await check('the main checkout with a settings file prints nothing new', SAME, null, () => true, true, l => l.main);
await check('the main checkout without one prints nothing new', null, null, () => true, true, l => l.main);
console.error(`\n${failed ? '❌' : '✅'} settings-source-line-test: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
