#!/usr/bin/env npx tsx
/**
 * [knowle-d1pphpc] The settings and config files are saved in one step: a reader that opened a file before a save reads the
 * complete old text. No sleep: the test holds the old file open while kg saves, and for the two writes that only make a new
 * file it runs them in a child process with a slow write (fixtures/slow-write.cjs) and looks beside it. A link, the
 * permissions and write protection are kept; a second file of a killed kg is ignored by git. Temp folders and an own HOME.
 */
import { chmodSync, closeSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { spawn, spawnSync } from 'child_process';
import { createStorage } from '../src/storage/interface.js';
import { setSetting, unsetSetting } from '../src/pr/settings-write.js';
import { setupSettings } from '../src/pr/setup.js';
import { EntityAliasRegistry } from '../src/entity-registry.js';
import { raiseProjectFormat } from '../src/sync/kg-format.js';
import { migrateV1toV2 } from '../src/sync/migrate.js';
import { writeInstalled } from '../src/artifacts.js';
import { ensureGitignoreEntries } from '../src/project.js';

const ROOT = new URL('..', import.meta.url).pathname;
const TSX = join(ROOT, 'node_modules', '.bin', 'tsx');
const CLI = join(ROOT, 'src', 'cli.ts');
const SLOW = join(ROOT, 'scripts', 'fixtures', 'slow-write.cjs');
let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail.slice(0, 500)}` : ''}`); failed++; }
}

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'kg-settings-whole-')));
const home = join(dir, 'home');
mkdirSync(home);
const env = { ...process.env, HOME: home };
const json = (v: unknown): string => `${JSON.stringify(v, null, 2)}\n`;
const read = (p: string): string | null => (existsSync(p) ? readFileSync(p, 'utf-8') : null);
const mode = (p: string): number => statSync(p).mode & 0o777;
const leftovers = (): string[] => readdirSync(dir, { recursive: true }).map(String).filter(n => /(^|\/)\.write-.*\.tmp$/.test(n));
const caught = (f: () => unknown): string => { try { f(); return ''; } catch (e) { return (e as Error).message; } };

/** A project folder whose shared settings file holds `text`. */
let n = 0;
function project(text: string | null = json({ pr: { version: 1 } })): { root: string; shared: string; local: string } {
  const root = join(dir, `p${++n}`);
  mkdirSync(join(root, '.knowledge-graph'), { recursive: true });
  const shared = join(root, '.knowledge-graph', 'settings.json');
  if (text !== null) writeFileSync(shared, text);
  return { root, shared, local: join(root, '.knowledge-graph', 'settings.local.json') };
}
const userFile = join(dir, 'user.json');
const set = (root: string, value: number): unknown => setSetting({ projectRoot: root, userFile, env: {}, layer: 'shared', key: 'pr.evidence.tail_lines' }, value);
const withTail = (v: number): string => json({ pr: { version: 1, evidence: { tail_lines: v } } });

/** Holds `file` (with `old` in it) open, runs `save`, and reads through both the old handle and the path. */
async function heldOpen(file: string, old: string, save: () => unknown, expected: (old: string) => string | null, name: string): Promise<void> {
  writeFileSync(file, old);
  const fd = openSync(file, 'r');
  try {
    await save();
    const held = readFileSync(fd, 'utf-8');
    const fresh = readFileSync(file, 'utf-8');
    const want = expected(old);
    assert(held === old && fresh !== old && (want === null || fresh === want), `R-3 / E-3: ${name}: the open reader gets the old text, a new one the new text`, `held=${JSON.stringify(held.slice(0, 80))} fresh=${JSON.stringify(fresh.slice(0, 80))}`);
  } finally { closeSync(fd); }
}

/** Runs `script` in a child with a slow write of the files in `slowDir`, and returns every text `file` was seen to hold. */
async function watched(script: string, file: string, slowDir: string): Promise<{ code: number | null; seen: string[]; err: string }> {
  const seen = new Set<string>();
  const look = (): void => { try { seen.add(readFileSync(file, 'utf-8')); } catch { /* not there yet */ } };
  const child = spawn(TSX, ['-e', script], { cwd: ROOT, env: { ...env, NODE_OPTIONS: `--require ${SLOW}`, KG_TEST_SLOW_WRITE_DIR: slowDir }, stdio: ['ignore', 'ignore', 'pipe'] });
  let err = '';
  child.stderr.on('data', d => { err += d; });
  const watcher = setInterval(look, 5);
  const code = await new Promise<number | null>(resolve => child.on('close', resolve));
  clearInterval(watcher);
  look();
  return { code, seen: [...seen], err };
}
const whole = (texts: string[]): boolean => texts.length > 0 && texts.every(t => { try { JSON.parse(t); return true; } catch { return false; } });

async function eachWrite(): Promise<void> {
  console.error('\n📋 each of the nine writes (R-3, E-3)');
  const a = project();
  await heldOpen(a.shared, json({ pr: { version: 1 } }), () => set(a.root, 7), () => withTail(7), 'kg settings set');
  await heldOpen(a.shared, withTail(7), () => unsetSetting({ projectRoot: a.root, userFile, env: {}, layer: 'shared', key: 'pr.evidence.tail_lines' }), () => json({ pr: { version: 1 } }), 'kg settings unset');

  const b = project();
  await heldOpen(b.shared, json({ note: 1 }), () => setupSettings(b.root, { userFile }), () => null, 'setup, the shared file');
  const c = project();
  setupSettings(c.root, { userFile });
  await heldOpen(c.local, json({ pr: { validator: { timeout_seconds: 5 } } }), () => setupSettings(c.root, { userFile }), () => null, 'setup, the personal file');

  const reg = join(dir, 'aliases.json');
  await heldOpen(reg, json({ a: 1 }), () => { const r = new EntityAliasRegistry({}, reg); r.addAlias('kg', 'knowledge-graph'); r.save(); }, () => null, 'the entity alias registry');

  const fmt = join(dir, 'format.json');
  await heldOpen(fmt, json({ kg_format: 1, project_id: 'x' }), () => raiseProjectFormat(fmt, 9), () => json({ kg_format: 9, project_id: 'x' }), 'the format raise');

  const storage = await createStorage('kuzu', join(dir, 'data', 'knowledge'));
  try {
    const cfg = join(dir, 'migrate.json');
    await heldOpen(cfg, json({ version: 1 }), () => migrateV1toV2(storage, join(dir, 'msync'), cfg), () => json({ version: 2 }), 'the version bump of the migration');
  } finally { await storage.close(); }

  const d = project();
  const installed = join(d.root, '.knowledge-graph', 'installed.json');
  await heldOpen(installed, json({ artifacts: { a: '1' } }), () => writeInstalled(d.root, { b: '2', a: '1' }), () => json({ artifacts: { a: '1', b: '2' } }), 'the record of installed files');

  const own = join(dir, 'home-default');
  const config = join(own, '.knowledge-graph', 'knowledge.json');
  const first = await watched(`process.env.HOME=${JSON.stringify(own)}; import(${JSON.stringify(join(ROOT, 'src/config.ts'))}).then(m => m.saveDefaultConfig())`, config, join(own, '.knowledge-graph'));
  assert(first.code === 0 && whole(first.seen), 'R-3: the default config is never seen cut while it is made', `${first.code} ${JSON.stringify(first.seen.map(t => t.length))} ${first.err}`);

  const target = join(dir, 'newproject');
  mkdirSync(target);
  const made = join(target, '.knowledge-graph', 'config.json');
  const second = await watched(`import(${JSON.stringify(join(ROOT, 'src/project.ts'))}).then(m => m.initProject(${JSON.stringify(target)}, 'new', true))`, made, join(target, '.knowledge-graph'));
  assert(second.code === 0 && whole(second.seen), 'R-3: the config of a new project is never seen cut while it is made', `${second.code} ${JSON.stringify(second.seen.map(t => t.length))} ${second.err}`);
  assert(leftovers().length === 0, 'R-3: no .write-*.tmp file is left', leftovers().join());
}

/** R-4 and its cases, through the public writers. */
/** The tenth write: `kg remove-hooks` drops the hook keys from installed.json. */
async function removeHooks(): Promise<void> {
  console.error('\n📋 kg remove-hooks saves installed.json the same way (R-3, R-4)');
  const record = json({ artifacts: { '.claude/hooks/kg-run.sh': '1', '.claude/settings.json#hooks': '2', '.claude/rules/knowledge-graph.md': '3' } });
  const kept = json({ artifacts: { '.claude/rules/knowledge-graph.md': '3' } });
  const at = (): { root: string; file: string } => { const p = project(); mkdirSync(join(p.root, '.claude')); return { root: p.root, file: join(p.root, '.knowledge-graph', 'installed.json') }; };
  const run = (root: string) => spawnSync(TSX, [CLI, 'remove-hooks'], { cwd: root, env: { ...env, PWD: root }, encoding: 'utf-8' });

  const held = at();
  let out = '';
  await heldOpen(held.file, record, () => { const r = run(held.root); out = r.stdout; }, () => kept, 'kg remove-hooks');
  assert(out.includes('Dropped the hook and registration keys from .knowledge-graph/installed.json'), 'R-3: remove-hooks prints the same line', out.slice(-300));

  const linked = at();
  const real = join(dir, 'real-installed.json');
  writeFileSync(real, record);
  chmodSync(real, 0o640);
  symlinkSync(real, linked.file);
  let r = run(linked.root);
  assert(r.status === 0 && lstatSync(linked.file).isSymbolicLink() && read(real) === kept && mode(real) === 0o640, 'R-4: remove-hooks: the link and the permissions stay', `${r.status} ${mode(real).toString(8)} ${read(real)}`);

  const locked = at();
  writeFileSync(locked.file, record);
  chmodSync(locked.file, 0o400);
  r = run(locked.root);
  assert(r.status !== 0 && read(locked.file) === record && mode(locked.file) === 0o400 && /installed\.json/.test(r.stderr) && /EACCES|EPERM/.test(r.stderr), 'R-4 / E-19: remove-hooks: a write-protected installed.json is unchanged and the reason is printed', `${r.status} ${r.stderr.slice(-300)}`);
  chmodSync(locked.file, 0o600);
  r = run(locked.root);
  assert(r.status === 0 && read(locked.file) === kept, 'E-23: after the unlock the same command finishes the work', `${r.status} ${read(locked.file)} ${r.stderr.slice(-300)}`);

  for (const odd of ['[]\n', '{ "note": 1 }\n']) {
    const o = at();
    writeFileSync(o.file, odd);
    r = run(o.root);
    assert(r.status === 0 && read(o.file) === odd && /could not update/.test(r.stdout), `remove-hooks: ${odd.trim()} holds no record of artifacts: left as it is, with the warning`, `${r.status} ${read(o.file)}`);
  }

  const broken = at();
  writeFileSync(broken.file, '{ cut');
  r = run(broken.root);
  assert(r.status === 0 && read(broken.file) === '{ cut' && /could not update \.knowledge-graph\/installed\.json/.test(r.stdout + r.stderr), 'remove-hooks: an installed.json that does not parse is left as it is, with the warning', `${r.status} ${read(broken.file)}`);
}

/** The two commands that add the ignore line to a project set up before it. */
function ignoreCommands(): void {
  console.error('\n📋 kg init and kg change setup add the ignore line to an existing project (R-5)');
  for (const command of [['init'], ['change', 'setup']]) {
    const p = project();
    spawnSync('git', ['init', '-q', p.root]);
    writeFileSync(join(p.root, '.knowledge-graph', 'config.json'), json({ project_id: 'x', name: 'x', version: 2 }));
    writeFileSync(join(p.root, '.gitignore'), 'own-line\n');
    const r = spawnSync(TSX, [CLI, ...command], { cwd: p.root, env: { ...env, KG_NO_DAEMON: '1' }, encoding: 'utf-8' });
    const lines = read(join(p.root, '.gitignore'))!.split('\n');
    assert(lines.filter(l => l === '.knowledge-graph/.write-*.tmp').length === 1 && lines.includes('own-line'), `R-5: kg ${command.join(' ')} adds the line once`, `${r.status} ${r.stderr.slice(-300)}`);
  }
}

async function keeps(): Promise<void> {
  console.error('\n📋 a link, the permissions, write protection (R-4, E-4, E-5, E-6, E-17)');
  {
    const p = project(null);
    const real = join(dir, 'real-settings.json');
    writeFileSync(real, json({ pr: { version: 1 } }));
    symlinkSync(real, p.shared);
    set(p.root, 3);
    assert(lstatSync(p.shared).isSymbolicLink() && read(real) === withTail(3), 'R-4: the link stays and the file it leads to gets the text', read(real) ?? '');
  }
  {
    const p = project(null);
    const real = join(dir, 'not-there-yet.json');
    symlinkSync(join('..', '..', 'not-there-yet.json'), p.shared);
    set(p.root, 4);
    assert(lstatSync(p.shared).isSymbolicLink() && readlinkSync(p.shared) === join('..', '..', 'not-there-yet.json') && read(real) !== null, 'E-5: a link to a file that does not exist: the file is made and the link stays', String(read(real)));
  }
  {
    const p = project(null);
    const real = join(dir, 'end-of-chain.json');
    const middle = join(dir, 'middle-link.json');
    symlinkSync(real, middle);
    symlinkSync(middle, p.shared);
    set(p.root, 2);
    assert(lstatSync(p.shared).isSymbolicLink() && lstatSync(middle).isSymbolicLink() && read(real) === json({ pr: { evidence: { tail_lines: 2 } } }), 'E-5: a chain of two links: both stay and the file at its end is made', String(read(real)));
  }
  {
    // `..` after a linked folder leads to the parent of the folder's target, not back beside the link
    const elsewhere = join(dir, 'elsewhere');
    mkdirSync(join(elsewhere, 'sub'), { recursive: true });
    symlinkSync(join(elsewhere, 'sub'), join(dir, 'through'));
    for (const [name, there] of [['there.json', true], ['not-yet.json', false]] as const) {
      const p = project(null);
      const real = join(elsewhere, name);
      if (there) writeFileSync(real, json({ pr: { version: 1 } }));
      symlinkSync(`${join(dir, 'through')}/../${name}`, p.shared);
      set(p.root, 6);
      assert(lstatSync(p.shared).isSymbolicLink() && read(real) !== null && read(real)!.includes('"tail_lines": 6') && !existsSync(join(dir, name)), `E-5: a link with \`..\` after a linked folder (target ${there ? 'there' : 'not there yet'}): the file it leads to gets the text`, String(read(real)));
    }
  }
  const mask = process.umask(0o022);
  try {
    for (const bits of [0o600, 0o664]) {
      const p = project();
      chmodSync(p.shared, bits);
      process.umask(0o077);
      set(p.root, 5);
      process.umask(0o022);
      assert(mode(p.shared) === bits && read(p.shared) === withTail(5), `E-6: a file of ${bits.toString(8)} keeps its bits, whatever the umask`, mode(p.shared).toString(8));
    }
    const p = project(null);
    set(p.root, 6);
    assert(mode(p.shared) === 0o644, 'E-4: a new file gets the permissions a new file gets today', mode(p.shared).toString(8));
  } finally { process.umask(mask); }
  {
    const p = project();
    const folder = join(p.root, '.knowledge-graph');
    const was = mode(folder);
    chmodSync(folder, 0o555);
    const error = caught(() => set(p.root, 8));
    chmodSync(folder, was);
    assert(/EACCES|EPERM/.test(error) && read(p.shared) === json({ pr: { version: 1 } }) && leftovers().length === 0, 'E-17: a write-protected folder: the save fails with the reason, the old text stays', `${error} ${read(p.shared)}`);
  }
  {
    // the rename itself fails: a preload of the child makes it throw
    const p = project();
    const preload = join(dir, 'no-rename.cjs');
    writeFileSync(preload, "const fs = require('fs'); const { syncBuiltinESMExports } = require('module'); fs.renameSync = () => { throw new Error('EXDEV: the rename failed'); }; syncBuiltinESMExports();\n");
    const r = spawnSync(TSX, ['-e', `import(${JSON.stringify(join(ROOT, 'src/pr/settings-write.ts'))}).then(m => m.setSetting({ projectRoot: ${JSON.stringify(p.root)}, userFile: ${JSON.stringify(userFile)}, env: {}, layer: 'shared', key: 'pr.evidence.tail_lines' }, 8)).catch(e => { console.log(e.message); process.exit(7); })`],
      { cwd: ROOT, env: { ...env, NODE_OPTIONS: `--require ${preload}` }, encoding: 'utf-8' });
    assert(r.status === 7 && r.stdout.includes('the rename failed') && read(p.shared) === json({ pr: { version: 1 } }) && leftovers().length === 0, 'E-7: the save fails at the rename: the error reaches the caller, the old text stays, no second file', `${r.status} ${r.stdout} ${r.stderr} ${leftovers().join()}`);
  }
}

function writeProtected(): void {
  console.error('\n📋 a write-protected file (R-4, E-19)');
  const repo = join(dir, 'locked');
  mkdirSync(repo);
  spawnSync('git', ['init', '-q', repo]);
  const kg = (args: string[]) => spawnSync(TSX, [CLI, ...args], { cwd: repo, env, encoding: 'utf-8' });
  const first = kg(['init']);
  const settings = join(repo, '.knowledge-graph', 'settings.json');
  const installed = join(repo, '.knowledge-graph', 'installed.json');
  assert(first.status === 0 && existsSync(settings) && existsSync(installed), 'setup: kg init', first.stderr);
  const before = read(settings);
  chmodSync(settings, 0o444);
  const r = kg(['settings', 'set', 'pr.evidence.tail_lines', '7', '--shared']);
  assert(r.status !== 0 && /EACCES|EPERM/.test(r.stderr) && r.stderr.includes(settings) && read(settings) === before, 'E-19: kg settings set on a write-protected settings.json exits non-zero with the path and the reason, text unchanged', `${r.status} ${r.stderr}`);
  chmodSync(settings, 0o644);
  const old = json({ artifacts: { '.claude/skills/kg-work/SKILL.md': '000000000000' } });
  writeFileSync(installed, old);
  chmodSync(installed, 0o444);
  const again = kg(['init']);
  assert(again.status !== 0 && /EACCES|EPERM/.test(again.stderr) && again.stderr.includes(installed) && read(installed) === old, 'E-19: kg init on a write-protected installed.json that it has to change does the same', `${again.status} ${again.stderr.slice(-400)}`);
  chmodSync(installed, 0o644);
}

function localProtected(): void {
  console.error('\n📋 a write-protected settings.local.json that holds an old setting name (E-27)');
  const repo = join(dir, 'locked-local');
  mkdirSync(repo);
  spawnSync('git', ['init', '-q', repo]);
  const kg = (args: string[]) => spawnSync(TSX, [CLI, ...args], { cwd: repo, env, encoding: 'utf-8' });
  const first = kg(['init']);
  assert(first.status === 0, 'setup: kg init', first.stderr);
  const local = join(repo, '.knowledge-graph', 'settings.local.json');
  const old = json({ pr: { validator: { timeout_seconds: 5 } } });
  writeFileSync(local, old);
  chmodSync(local, 0o444);
  const told = (err: string): boolean => /EACCES|EPERM/.test(err) && err.includes(local);
  const setup = kg(['change', 'setup']);
  assert(setup.status !== 0 && told(setup.stderr) && read(local) === old, 'E-27: kg change setup exits non-zero with the path and the reason, text unchanged', `${setup.status} ${setup.stderr.slice(-400)}`);
  const init = kg(['init']);
  assert(init.status === 0 && /warning: the pr section was not written/.test(init.stderr) && told(init.stderr) && read(local) === old, 'E-27: kg init goes on with a warning that holds the path and the reason, text unchanged', `${init.status} ${init.stderr.slice(-400)}`);
  chmodSync(local, 0o644);
  writeFileSync(local, '{ cut');
  const broken = kg(['change', 'setup']);
  assert(broken.status === 0 && read(local) === '{ cut' && !broken.stderr.includes('settings.local.json') && !/(renamed|removed) [^\n]*settings\.local\.json/.test(broken.stdout), 'E-27: a settings.local.json that does not parse is left as it is, without a message', `${broken.status} ${broken.stdout} ${broken.stderr.slice(-400)}`);
}

function ignored(): void {
  console.error('\n📋 git ignores a second file a killed kg left (R-5, E-8)');
  const repo = join(dir, 'ignore');
  mkdirSync(join(repo, '.knowledge-graph'), { recursive: true });
  spawnSync('git', ['init', '-q', repo]);
  writeFileSync(join(repo, '.gitignore'), 'own-line\n.knowledge-graph/sync/**/.write-*.tmp\n');
  ensureGitignoreEntries(repo);
  ensureGitignoreEntries(repo);
  const text = read(join(repo, '.gitignore')) ?? '';
  assert(text.split('\n').filter(l => l === '.knowledge-graph/.write-*.tmp').length === 1 && text.startsWith('own-line\n'), 'R-5: the line is added once and the other lines stay', text);
  writeFileSync(join(repo, '.knowledge-graph', '.write-123.tmp'), 'x');
  for (const f of ['settings.json', 'config.json', 'installed.json']) writeFileSync(join(repo, '.knowledge-graph', f), '{}');
  const status = spawnSync('git', ['-C', repo, 'status', '--porcelain', '--untracked-files=all'], { encoding: 'utf-8' }).stdout;
  assert(!status.includes('.write-123.tmp'), 'E-8: git status does not list the second file', status);
  assert(['settings.json', 'config.json', 'installed.json'].every(f => status.includes(`.knowledge-graph/${f}`)), 'R-5: settings.json, config.json and installed.json are still tracked', status);
  assert((read(join(ROOT, '.gitignore')) ?? '').split('\n').includes('.knowledge-graph/.write-*.tmp'), 'R-5: this package ignores it too');
}

function docs(): void {
  console.error('\n📋 the docs (R-12)');
  const doc = (p: string): string => read(join(ROOT, p)) ?? '';
  const line = (p: string, start: string): string => doc(p).split('\n').find(l => l.startsWith(start)) ?? '';
  assert(line('docs/cli.md', '| `settings set').includes('modules'), 'R-12: the settings set row of docs/cli.md names the four groups', line('docs/cli.md', '| `settings set'));
  assert(doc('.claude/rules/pr-flow.md').includes('modules.coverage') && doc('.claude/rules/pr-flow.md').includes('markTarget'), 'R-12: pr-flow.md: the settings rows and the mark-draft rule');
  assert(doc('.claude/rules/artifacts-install.md').includes('.knowledge-graph/.write-*.tmp'), 'R-12: artifacts-install.md: the ignore lines');
  assert(doc('.claude/rules/sync.md').includes('writeConfigWhole'), 'R-12: sync.md: whole files');
  assert(doc('docs/key-files.md').includes('writeConfigWhole') && doc('docs/key-files.md').includes('scripts/settings-whole-write-test.ts'), 'R-12: docs/key-files.md');
  assert(doc('docs/testing.md').includes('settings-whole-write-test'), 'R-12: docs/testing.md');
  assert(/depends_on:[\s\S]*to: M06[\s\S]*records:/.test(doc('docs/architect/M10-pr-packet/contract.yaml')), 'R-12: M10 depends on M06');
}

async function main(): Promise<void> {
  try {
    await eachWrite();
    await removeHooks();
  ignoreCommands();
  await keeps();
    writeProtected();
    localProtected();
    ignored();
    docs();
  } finally {
    spawnSync('chmod', ['-R', 'u+w', dir]);
    rmSync(dir, { recursive: true, force: true });
  }
}

main()
  .catch(e => { console.error('❌ crashed:', e); failed++; })
  .finally(() => { console.error(`\n${passed} passed, ${failed} failed`); process.exit(failed ? 1 : 0); });
