#!/usr/bin/env npx tsx
/**
 * Worktree-shared KG, F7 (EV-6): ~/.knowledge-graph/registry.json is keyed by the resolved project folder and written
 * through a temp file named by pid + rename, under a lock. Concurrent writers (real processes, built dist/project.js),
 * folder keys, an old file keyed by project id, an unparseable file, a folder that no longer exists, a stale lock.
 * Needs `npm run build`. HOME is a temp folder: the real registry is never touched.
 */
import { spawn } from 'child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { pathToFileURL } from 'url';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'kg-registry-')));
const home = join(root, 'home');
const kgHome = join(home, '.knowledge-graph');
const registryPath = join(kgHome, 'registry.json');
mkdirSync(kgHome, { recursive: true });
process.env.HOME = home; // before project.js loads: REGISTRY_PATH is fixed at import
const distProject = join(new URL('..', import.meta.url).pathname, 'dist', 'project.js');
if (!existsSync(distProject)) { console.error('dist/project.js missing: run npm run build'); process.exit(1); }
const mod = await import(pathToFileURL(distProject).href) as typeof import('../src/project.js');

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const read = (): { projects: Record<string, { id?: string; name: string; path: string; last_accessed: string }> } => JSON.parse(readFileSync(registryPath, 'utf-8'));
const folder = (n: string): string => { const d = join(root, 'proj', n); mkdirSync(d, { recursive: true }); return d; };
const reset = (): void => { rmSync(registryPath, { force: true }); rmSync(`${registryPath}.lock`, { force: true }); };

try {
  console.error('\n📋 concurrent writers');
  reset();
  const writers = 12;
  const code = `import(${JSON.stringify(pathToFileURL(distProject).href)}).then(m => { const [w, root] = process.argv.slice(1); for (let i = 0; i < 3; i++) { const d = root + '/proj/w' + w + '-' + i; require('fs').mkdirSync(d, { recursive: true }); m.registerProject('id-w' + w + '-' + i, 'p' + w + i, d); } m.registerProject('id-shared-' + w, 'shared', root + '/proj/shared'); });`;
  mkdirSync(join(root, 'proj', 'shared'), { recursive: true });
  await Promise.all(Array.from({ length: writers }, (_, w) => new Promise<void>((done) => {
    const c = spawn(process.execPath, ['-e', code, String(w), root], { env: { ...process.env, HOME: home }, stdio: 'ignore' });
    c.on('close', () => done());
  })));
  let parsed = true;
  try { read(); } catch { parsed = false; }
  assert(parsed, 'registry.json is parseable after concurrent writers');
  const reg = parsed ? read() : { projects: {} };
  const keys = Object.keys(reg.projects);
  assert(keys.length === writers * 3 + 1, 'one entry per project folder (36 own folders + 1 shared)', `${keys.length} entries`);
  assert(keys.every(k => reg.projects[k].path === k), 'every key is the entry\'s resolved folder');
  assert(readdirSync(kgHome).every(f => f === 'registry.json'), 'no temp file or lock is left behind', readdirSync(kgHome).join(','));

  console.error('\n📋 folder keys, ids, lookup');
  reset();
  const a = folder('a');
  mkdirSync(join(a, '.knowledge-graph'), { recursive: true });
  writeFileSync(join(a, '.knowledge-graph', 'config.json'), JSON.stringify({ project_id: 'id-a', project_name: 'A' }));
  mod.registerProject('id-a', 'A', a);
  mod.registerProject('id-a2', 'A again', a + '/');
  const one = read();
  assert(Object.keys(one.projects).join() === a && one.projects[a].id === 'id-a2', 'the same folder twice is one entry, the latest id wins', JSON.stringify(one));
  mod.registerProject('id-a', 'A', a);
  assert(mod.resolveProjectById('id-a')?.projectDir === a && mod.resolveProjectById('nope') === null, 'resolveProjectById searches the entries by id');
  const before = read().projects[a].last_accessed;
  await new Promise(r => setTimeout(r, 15));
  mod.updateLastAccessed('id-a');
  assert(read().projects[a].last_accessed > before, 'updateLastAccessed finds the entry by id');
  assert(mod.listProjects().some(p => p.id === 'id-a' && p.path === a), 'listProjects returns id and path');

  console.error('\n📋 an old file keyed by project id');
  reset();
  const b = folder('b');
  writeFileSync(registryPath, JSON.stringify({ version: 1, projects: { 'old-id-b': { name: 'B', path: b, registered_at: '2026-01-01T00:00:00Z', last_accessed: '2026-01-02T00:00:00Z' } } }));
  assert(mod.listProjects().some(p => p.id === 'old-id-b' && p.path === b), 'an old entry reads with its key as id');
  mod.registerProject('id-c', 'C', folder('c'));
  const migrated = read();
  assert(migrated.projects[b]?.id === 'old-id-b' && !('old-id-b' in migrated.projects) && Object.keys(migrated.projects).length === 2, 'the next write rewrites the file keyed by folder, ids kept', JSON.stringify(Object.keys(migrated.projects)));

  console.error('\n📋 unparseable file, missing folder, stale lock');
  writeFileSync(registryPath, '{ not json');
  assert(mod.listProjects().length === 0, 'an unparseable file reads as empty');
  const gone = join(root, 'proj', 'gone');
  mod.registerProject('id-gone', 'Gone', gone);
  mod.registerProject('id-d', 'D', folder('d'));
  const rewritten = read();
  assert(Object.keys(rewritten.projects).length === 2 && Object.values(rewritten.projects).some(e => e.id === 'id-gone'), 'it is rewritten whole, and an entry for a folder that does not exist is kept', JSON.stringify(Object.keys(rewritten.projects)));
  writeFileSync(`${registryPath}.lock`, '');
  const old = new Date(Date.now() - 60_000);
  utimesSync(`${registryPath}.lock`, old, old);
  const t0 = Date.now();
  mod.registerProject('id-e', 'E', folder('e'));
  assert(Date.now() - t0 < 3000 && Object.values(read().projects).some(e => e.id === 'id-e') && !existsSync(`${registryPath}.lock`), 'a stale lock file (dead writer) is taken over', `${Date.now() - t0} ms`);
} finally {
  rmSync(root, { recursive: true, force: true });
}
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
