#!/usr/bin/env npx tsx
/**
 * install-source-test (release channel EV-2): src/install-source.ts and its use in `kg doctor`.
 * A: the record reader and the `Installed from:` line for every form (fixed records, no git).
 * B: the update check against a temp bare repository (up to date, outdated, a tag install not checked, a missing
 *    branch, an unreachable repository) and a repository that hangs (a fake `git` that sleeps) answered within 3.5 s.
 * C: the built CLI (`node dist/cli.js doctor`, needs `npm run build`) prints the lines and, when nothing else fails,
 *    still ends with `All checks passed!`; if doctor fails on this machine for an unrelated reason the test only
 *    asserts that none of the failures is one of these lines.
 * Run: npx tsx scripts/install-source-test.ts [A|B|C]
 */
import { spawnSync } from 'child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join, resolve } from 'path';
import { fileURLToPath } from 'url';
import { checkUpdate, formatInstalledFrom, readInstallSource, type InstallSource } from '../src/install-source.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = realpathSync(mkdtempSync(join(tmpdir(), 'kg-install-source-')));
let passed = 0; let failed = 0;
function assert(c: boolean, name: string, detail?: string): void {
  if (c) { console.error(`  ok   ${name}`); passed++; } else { console.error(`  FAIL ${name}${detail ? ` -- ${detail}` : ''}`); failed++; }
}
function git(cwd: string, ...args: string[]): string {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf-8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}
const strip = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, '');
const record = (name: string, body: unknown): string => { const p = join(BASE, name); writeFileSync(p, typeof body === 'string' ? body : JSON.stringify(body)); return p; };

const C1 = '1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const remote = (kind: 'branch' | 'tag' | 'commit', ref: string, commit: string, repo = 'https://example.test/kg.git'): InstallSource => ({ form: 'remote', repo, ref, kind, commit });

function partA(): void {
  console.error('\n[Part A] the record and the Installed from: line');
  const f = (s: InstallSource | null) => formatInstalledFrom(s);
  let l = f(remote('branch', 'env/live', C1));
  assert(l.status === 'ok' && l.name === 'Installed from' && l.detail === 'env/live @ 1111111 (https://example.test/kg.git)', 'a remote branch: <ref> @ <short> (<repo>), ok', JSON.stringify(l));
  l = f(remote('tag', 'live-2026.12.15-r1', C1));
  assert(l.status === 'ok' && l.detail === 'live-2026.12.15-r1 @ 1111111 (https://example.test/kg.git)', 'a remote tag is shown like a branch', l.detail);
  l = f(remote('commit', C1, C1));
  assert(l.status === 'ok' && l.detail === 'commit 1111111 (https://example.test/kg.git)', 'a remote commit: commit <short> (<repo>)', l.detail);
  l = f({ form: 'local', folder: '/src/kg', commit: C1, dirty: false });
  assert(l.status === 'warn' && l.detail === 'local folder /src/kg @ 1111111 (not a release)', 'a local folder: warning, not a release', JSON.stringify(l));
  l = f({ form: 'local', folder: '/src/kg', commit: C1, dirty: true });
  assert(l.status === 'warn' && l.detail === 'local folder /src/kg @ 1111111, uncommitted changes (not a release)', 'a dirty local folder says so', l.detail);
  l = f(null);
  assert(l.status === 'warn' && l.detail === 'unknown: installed before the release channel or not by install.sh', 'no record: the unknown warning', JSON.stringify(l));

  const good = remote('branch', 'env/live', C1);
  assert(JSON.stringify(readInstallSource(record('ok.json', { ...good, installed_at: 'x' }))) === JSON.stringify({ ...good, installed_at: 'x' }), 'a valid remote record is read');
  assert(readInstallSource(record('loc.json', { form: 'local', folder: '/a', commit: '', dirty: false }))?.form === 'local', 'a valid local record is read (empty commit allowed)');
  assert(readInstallSource(join(BASE, 'absent.json')) === null, 'a missing file reads as null');
  assert(readInstallSource(record('bad1.json', 'not json')) === null, 'junk reads as null');
  assert(readInstallSource(record('bad2.json', { form: 'remote', repo: 'r' })) === null, 'a remote record without ref/kind/commit reads as null');
  assert(readInstallSource(record('bad3.json', { form: 'zip' })) === null, 'an unknown form reads as null');
}

async function partB(): Promise<void> {
  console.error('\n[Part B] the update check');
  const bare = join(BASE, 'remote.git'); const work = join(BASE, 'work');
  mkdirSync(work, { recursive: true });
  git(work, 'init', '-q', '-b', 'main');
  writeFileSync(join(work, 'a'), '1'); git(work, 'add', '-A'); git(work, 'commit', '-qm', 'one');
  const c1 = git(work, 'rev-parse', 'HEAD');
  git(BASE, 'clone', '-q', '--bare', work, bare);
  git(work, 'push', '-q', bare, 'HEAD:refs/heads/env/live');
  git(work, 'tag', 'rel-1'); git(work, 'push', '-q', bare, 'refs/tags/rel-1');
  const repo = `file://${bare}`;

  assert(await checkUpdate(remote('branch', 'env/live', c1, repo)) === null, 'up to date: no line');
  writeFileSync(join(work, 'a'), '2'); git(work, 'commit', '-qam', 'two');
  const c2 = git(work, 'rev-parse', 'HEAD');
  git(work, 'push', '-q', bare, 'HEAD:refs/heads/env/live');
  const u = await checkUpdate(remote('branch', 'env/live', c1, repo));
  assert(!!u && u.status === 'warn' && u.name === 'Update available' && u.detail === `env/live is at ${c2.slice(0, 7)}, installed ${c1.slice(0, 7)} | fix: re-run the installer`, 'outdated: the Update available warning with both short commits', JSON.stringify(u));
  assert(await checkUpdate(remote('tag', 'rel-1', c1, repo)) === null, 'a tag install is not checked');
  assert(await checkUpdate(remote('commit', c1, c1, repo)) === null, 'a commit install is not checked');
  assert(await checkUpdate({ form: 'local', folder: '/x', commit: c1, dirty: false }) === null, 'a local install is not checked');
  assert(await checkUpdate(null) === null, 'no record: not checked');
  assert(await checkUpdate(remote('branch', 'gone', c1, repo)) === null, 'a branch that is gone from the repository: silent');
  assert(await checkUpdate(remote('branch', 'env/live', c1, `file://${join(BASE, 'no-such.git')}`)) === null, 'an unreachable repository: silent');

  // A repository that hangs: a fake git that sleeps. Warm it once first (the first exec of a fresh executable can be slow on this Mac).
  const fake = join(BASE, 'fakegit'); mkdirSync(fake);
  writeFileSync(join(fake, 'git'), '#!/bin/sh\nif [ "$1" = --version ]; then echo fake; exit 0; fi\nexec sleep 30\n');
  chmodSync(join(fake, 'git'), 0o755);
  spawnSync(join(fake, 'git'), ['--version']);
  const oldPath = process.env.PATH;
  process.env.PATH = `${fake}:${oldPath}`;
  const t0 = Date.now();
  const h = await checkUpdate(remote('branch', 'env/live', c1, repo));
  const ms = Date.now() - t0;
  process.env.PATH = oldPath;
  assert(h === null && ms < 3500, 'a repository that hangs is answered within 3.5 s with no line', `${ms} ms, ${JSON.stringify(h)}`);
}

function partC(): void {
  console.error('\n[Part C] kg doctor');
  const cli = join(ROOT, 'dist', 'cli.js');
  if (!existsSync(cli)) { assert(false, 'dist/cli.js exists (run npm run build first)'); return; }
  const bare = join(BASE, 'remote.git');
  const c1 = git(BASE, '--git-dir', bare, 'rev-parse', 'refs/heads/env/live~1');   // one behind env/live (partB made two commits)
  const cwd = join(BASE, 'cwd'); mkdirSync(cwd, { recursive: true });
  const env = { ...process.env, HOME: join(BASE, 'home'), KG_SESSIONS_DIR: join(BASE, 'sessions') } as Record<string, string>;
  for (const k of Object.keys(env)) if (/^(CLAUDE|KG_INSTALL)/.test(k)) delete env[k];
  mkdirSync(env.HOME, { recursive: true });
  const doctor = (file: string) => {
    const r = spawnSync('node', [cli, 'doctor'], { cwd, env: { ...env, KG_INSTALL_SOURCE_FILE: file }, encoding: 'utf-8', timeout: 60_000 });
    return { code: r.status ?? -1, out: strip((r.stdout ?? '') + (r.stderr ?? '')) };
  };
  const finish = (name: string, r: { code: number; out: string }) => {
    if (r.code === 0) assert(r.out.trimEnd().endsWith('All checks passed!'), `${name}: doctor still ends with All checks passed!`, r.out.slice(-400));
    else assert(!/✗ (Installed from|Update available)/.test(r.out), `${name}: doctor failed on this machine for another reason; none of the failures is one of the release-channel lines`, r.out.slice(-600));
  };

  const repo = `file://${bare}`;
  let r = doctor(record('c-outdated.json', remote('branch', 'env/live', c1, repo)));
  assert(/! Installed\ from:|✓ Installed from:/.test(r.out) && r.out.includes(`Installed from: env/live @ ${c1.slice(0, 7)} (${repo})`), 'outdated record: the Installed from line', r.out.slice(-700));
  assert(/! Update available: env\/live is at [0-9a-f]{7}, installed [0-9a-f]{7} \| fix: re-run the installer/.test(r.out), 'outdated record: the Update available warning', r.out.slice(-700));
  finish('outdated', r);

  const latest = git(BASE, '--git-dir', bare, 'rev-parse', 'refs/heads/env/live');
  r = doctor(record('c-current.json', remote('branch', 'env/live', latest, repo)));
  assert(r.out.includes('Installed from: env/live @') && !r.out.includes('Update available'), 'up-to-date record: the line, no update warning', r.out.slice(-700));
  finish('up to date', r);

  r = doctor(record('c-unreachable.json', remote('branch', 'env/live', c1, `file://${join(BASE, 'no-such.git')}`)));
  assert(r.out.includes('Installed from: env/live @') && !r.out.includes('Update available'), 'unreachable repository: the line, nothing about an update', r.out.slice(-700));
  finish('unreachable', r);

  r = doctor(join(BASE, 'no-record.json'));
  assert(r.out.includes('! Installed from: unknown: installed before the release channel or not by install.sh'), 'no record: the unknown warning', r.out.slice(-700));
  finish('no record', r);

  r = doctor(record('c-local.json', { form: 'local', folder: '/src/kg', commit: c1, dirty: true }));
  assert(r.out.includes(`! Installed from: local folder /src/kg @ ${c1.slice(0, 7)}, uncommitted changes (not a release)`), 'local record: the not-a-release warning', r.out.slice(-700));
  finish('local', r);
}

async function main(): Promise<void> {
  const which = process.argv[2];
  const want = (p: string) => !which || which === p;
  console.error('install-source test (release channel EV-2)');
  try {
    if (want('A')) partA();
    if (want('B') || want('C')) await partB();
    if (want('C')) partC();
  } catch (e) { console.error(`  CRASH ${e instanceof Error ? e.stack : e}`); failed++; }
  finally { rmSync(BASE, { recursive: true, force: true }); }
  console.error(`\nResults: ${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
}
main();
