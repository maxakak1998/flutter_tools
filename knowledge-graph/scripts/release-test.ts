#!/usr/bin/env npx tsx
/**
 * release-test (release channel EV-3): scripts/release.sh on a scratch clone with a bare remote. dev to main; live to
 * env/dev creating env/live and live-<date>-r1; a second live gets the next number and leaves the first tag alone;
 * a target outside main or env/dev, a backwards move and a sideways move are refused with nothing pushed; "already
 * at" pushes nothing; a dry run changes nothing; a refused tag push leaves the branch where it was.
 * Scratch repositories only (temp folders, a bare remote named origin); no network.
 * Run: npx tsx scripts/release-test.ts
 */
import { spawnSync } from 'child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join, resolve } from 'path';
import { fileURLToPath } from 'url';
import { writeExe } from './fixtures/exe.js';
import { makePrProject } from './fixtures/pr-fixture.js';
import { listApprovals, answerApproval } from '../src/approvals/store.js';

const REAL_PKG = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = realpathSync(mkdtempSync(join(tmpdir(), 'kg-release-')));
// a temp package folder: the script's own folder decides where dist/cli.js is looked for; its dist is the real build
const PKG = join(BASE, 'pkg');
mkdirSync(join(PKG, 'scripts'), { recursive: true });
writeFileSync(join(PKG, 'scripts', 'release.sh'), readFileSync(join(REAL_PKG, 'scripts', 'release.sh'), 'utf-8'));
symlinkSync(join(REAL_PKG, 'dist'), join(PKG, 'dist'));
const SCRIPT = join(PKG, 'scripts', 'release.sh');
// the KG project the approval check reads: release is agent here, so the older cases below run as before
const KGFX = makePrProject({ prefix: 'kg-release-kg-' });
const BARE = join(BASE, 'remote.git'); const WORK = join(BASE, 'work');
const ENV = { ...process.env, KG_RELEASE_PROJECT: '', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } as Record<string, string>;
let passed = 0; let failed = 0;
function assert(c: boolean, name: string, detail?: string): void {
  if (c) { console.error(`  ok   ${name}`); passed++; } else { console.error(`  FAIL ${name}${detail ? ` -- ${detail}` : ''}`); failed++; }
}
function git(cwd: string, ...args: string[]): string {
  const r = spawnSync('git', args, { cwd, encoding: 'utf-8', env: ENV });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}
const remoteRef = (ref: string): string => spawnSync('git', ['--git-dir', BARE, 'rev-parse', '--verify', '-q', ref], { encoding: 'utf-8' }).stdout.trim();
const remoteRefs = (): string => git(BASE, '--git-dir', BARE, 'for-each-ref');
const release = (...args: string[]) => {
  const r = spawnSync('bash', [SCRIPT, ...args], { cwd: WORK, encoding: 'utf-8', env: { ...ENV, ...KGENV } });
  return { code: r.status ?? -1, all: (r.stdout ?? '') + (r.stderr ?? '') };
};
let KGENV: Record<string, string> = {};
let k = 0;
/** A new commit on the work clone's current branch; returns its id. */
function commit(): string { writeFileSync(join(WORK, 'f.txt'), `${++k}\n`); git(WORK, 'add', '-A'); git(WORK, 'commit', '-qm', `c${k}`); return git(WORK, 'rev-parse', 'HEAD'); }
const DAY = new Date().toISOString().slice(0, 10).replace(/-/g, '.');
const tagName = (n: number) => `live-${DAY}-r${n}`;

function main(): void {
  console.error('release test (release channel EV-3)');
  try {
    git(BASE, 'init', '-q', '--bare', BARE);
    mkdirSync(WORK); git(WORK, 'init', '-q', '-b', 'main'); git(WORK, 'remote', 'add', 'origin', BARE);
    const c1 = commit(); git(WORK, 'push', '-q', 'origin', 'main');
    KGENV = { KG_RELEASE_PROJECT: KGFX.root, HOME: KGFX.home, KG_SETTINGS: '', CLAUDE_CODE_SESSION_ID: 'rel-sess' };

    console.error('\n[dev]');
    let r = release('dev');
    assert(r.code === 0 && remoteRef('refs/heads/env/dev') === c1 && r.all.includes('released env/dev'), 'dev creates env/dev at origin/main', r.all);
    r = release('dev');
    const snap = remoteRefs();
    assert(r.code === 0 && r.all.includes('env/dev already at') && remoteRefs() === snap, 'dev again: "already at", nothing pushed', r.all);

    const c2 = commit(); git(WORK, 'push', '-q', 'origin', 'main');
    r = release('dev', '--dry-run');
    assert(r.code === 0 && r.all.includes('would push: git push --atomic origin') && r.all.includes(`${c2}:refs/heads/env/dev`) && remoteRef('refs/heads/env/dev') === c1, 'dry run prints the push it would make and changes nothing', r.all);
    r = release('--dry-run', 'dev');
    assert(r.code === 0 && r.all.includes('dry run: nothing changed'), '--dry-run is accepted before the environment', r.all);
    r = release('dev');
    assert(r.code === 0 && remoteRef('refs/heads/env/dev') === c2 && git(WORK, 'merge-base', '--is-ancestor', c1, c2) === '', 'dev moves env/dev forward to main', r.all);

    console.error('\n[live]');
    r = release('live', '--dry-run');
    assert(r.code === 0 && r.all.includes(`would tag: git tag -a ${tagName(1)}`) && r.all.includes(`refs/tags/${tagName(1)}`) && !remoteRef('refs/heads/env/live') && !remoteRef(`refs/tags/${tagName(1)}`), 'live dry run names the tag and creates nothing (local tag included)', r.all);
    assert(spawnSync('git', ['rev-parse', '-q', '--verify', `refs/tags/${tagName(1)}`], { cwd: WORK }).status !== 0, 'the dry run left no local tag');
    r = release('live');
    assert(r.code === 0 && remoteRef('refs/heads/env/live') === c2, 'live creates env/live at origin/env/dev', r.all);
    assert(remoteRef(`refs/tags/${tagName(1)}`) !== '' && git(BASE, '--git-dir', BARE, 'cat-file', '-t', `refs/tags/${tagName(1)}`) === 'tag' && remoteRef(`refs/tags/${tagName(1)}^{commit}`) === c2, `the annotated tag ${tagName(1)} is on the remote and points at the released commit`);
    const t1 = remoteRef(`refs/tags/${tagName(1)}`);
    r = release('live');
    assert(r.code === 0 && r.all.includes('env/live already at'), 'live again: "already at"', r.all);

    const c3 = commit(); git(WORK, 'push', '-q', 'origin', 'main'); release('dev');
    git(WORK, 'tag', '-a', tagName(4), c1, '-m', 'manual'); git(WORK, 'push', '-q', 'origin', `refs/tags/${tagName(4)}`);   // N is 1 + the highest, not a count
    r = release('live');
    assert(r.code === 0 && remoteRef('refs/heads/env/live') === c3 && remoteRef(`refs/tags/${tagName(5)}^{commit}`) === c3 && !remoteRef(`refs/tags/${tagName(2)}`), 'a second live gets 1 + the highest number of the day (r5 after a manual r4)', r.all);
    assert(remoteRef(`refs/tags/${tagName(1)}`) === t1, 'the first tag is unchanged');

    console.error('\n[refusals push nothing]');
    const c4 = commit(); git(WORK, 'push', '-q', 'origin', 'main');             // in main, not yet in env/dev
    let before = remoteRefs();
    r = release('live', c4);
    assert(r.code !== 0 && r.all.includes('not contained in origin/env/dev') && remoteRefs() === before, 'live <commit not in env/dev> is refused', r.all);
    git(WORK, 'checkout', '-q', '-b', 'side', c1); const s1 = commit(); git(WORK, 'checkout', '-q', 'main');
    git(WORK, 'push', '-q', 'origin', 'side');
    before = remoteRefs();
    r = release('dev', s1);
    assert(r.code !== 0 && r.all.includes('not contained in origin/main') && remoteRefs() === before, 'dev <commit not in main> is refused', r.all);
    r = release('dev', c2);                                                      // env/dev is at c3, c2 is older
    assert(r.code !== 0 && r.all.includes('not a fast-forward') && remoteRefs() === before, 'a backwards move is refused', r.all);
    release('dev');                                                              // env/dev = c4
    git(WORK, 'push', '-q', '-f', 'origin', `${s1}:refs/heads/env/dev`);         // env/dev now on a side line
    before = remoteRefs();
    r = release('dev');
    assert(r.code !== 0 && r.all.includes('not a fast-forward') && remoteRefs() === before, 'a sideways move is refused', r.all);
    git(WORK, 'push', '-q', '-f', 'origin', `${c4}:refs/heads/env/dev`);
    r = release('nope');
    assert(r.code !== 0 && /usage/.test(r.all), 'an unknown environment prints the usage');
    r = release('dev', 'deadbeefdead');
    assert(r.code !== 0 && r.all.includes('not found'), 'an unknown commit is refused');

    console.error('\n[a refused tag push]');
    const hook = join(BARE, 'hooks', 'pre-receive');
    writeExe(hook, '#!/bin/sh\nwhile read old new ref; do case "$ref" in refs/tags/*) echo "tags refused" >&2; exit 1;; esac; done\nexit 0\n');
    const liveBefore = remoteRef('refs/heads/env/live');
    before = remoteRefs();
    r = release('live');
    assert(r.code !== 0 && r.all.includes('env/live was not moved'), 'live fails when the tag push is refused', r.all);
    assert(remoteRef('refs/heads/env/live') === liveBefore && remoteRefs() === before, 'the branch stayed where it was (atomic push)', remoteRefs());
    assert(spawnSync('git', ['tag', '-l', tagName(6)], { cwd: WORK, encoding: 'utf-8' }).stdout.trim() === '', 'the local tag of the failed release was removed');
    rmSync(hook);
    r = release('live');
    assert(r.code === 0 && remoteRef('refs/heads/env/live') === c4 && remoteRef(`refs/tags/${tagName(6)}^{commit}`) === c4, 'after the hook is gone the same release works and reuses the number', r.all);
    console.error('\n[owner approval of a release (E-11)]');
    const local = join(KGFX.kgDir, 'settings.local.json');
    writeFileSync(local, JSON.stringify({ pr: { approvals: { release: 'owner' } } }));
    git(WORK, 'checkout', '-q', 'main');
    const c5 = commit(); git(WORK, 'push', '-q', 'origin', 'main');
    before = remoteRefs();
    r = release('dev');
    assert(r.code === 1 && r.all.includes(`release: the owner approves releases here; no approved request for dev ${c5.slice(0, 7)} | fix: bash scripts/release.sh dev --ask, then kg change wait <id>`) && remoteRefs() === before, 'owner release, no record: refused with the --ask line, nothing pushed', r.all);
    r = release('dev', '--dry-run');
    assert(r.code === 1 && r.all.includes('the owner approves releases here') && remoteRefs() === before, 'a dry run is refused too', r.all);
    r = release('dev', '--ask');
    const rec = listApprovals(KGFX.kgDir).filter(a => a.kind === 'release' && a.status === 'pending');
    assert(r.code === 0 && rec.length === 1 && rec[0].work === `dev:${c5}` && /pending|asked/.test(r.all) && remoteRefs() === before, '--ask writes one pending record and releases nothing', r.all);
    assert((rec[0]?.subject.text ?? '').includes(' c') && (rec[0]?.subject.text ?? '').split('\n').filter(Boolean).length >= 1, 'the record text lists the commits');
    r = release('dev');
    assert(r.code === 1 && remoteRefs() === before, 'pending is not approval');
    answerApproval(KGFX.kgDir, rec[0].id, { status: 'approved', via: 'board' });
    r = release('dev');
    assert(r.code === 0 && remoteRef('refs/heads/env/dev') === c5, 'after the owner approves, the release goes through', r.all);
    const c6 = commit(); git(WORK, 'push', '-q', 'origin', 'main');
    before = remoteRefs();
    r = release('dev');
    assert(r.code === 1 && remoteRefs() === before, 'an approval for another commit does not count', r.all);
    writeFileSync(local, JSON.stringify({ pr: { approvals: { release: 'agent' } } }));
    r = release('dev');
    assert(r.code === 0 && remoteRef('refs/heads/env/dev') === c6, 'release agent: as before, no record needed', r.all);
    commit(); git(WORK, 'push', '-q', 'origin', 'main');                   // something to release, so --ask reaches the question
    for (const [label, approvals] of [['agent', { release: 'agent' }], ['unset', {}]] as const) {
      writeFileSync(local, JSON.stringify({ pr: { approvals } }));
      if (label === 'unset') {                                              // the fixture's shared file says agent: take the line out
        const file = join(KGFX.kgDir, 'settings.json');
        const shared = JSON.parse(readFileSync(file, 'utf-8'));
        delete shared.pr.approvals.release;
        writeFileSync(file, JSON.stringify(shared, null, 2));
      }
      const count = listApprovals(KGFX.kgDir).length;
      before = remoteRefs();
      r = release('dev', '--ask');
      assert(r.code === 0 && r.all.includes('release: the agent decides here; no approval needed') && listApprovals(KGFX.kgDir).length === count && remoteRefs() === before, `--ask with release ${label}: the agent line, no record, nothing released`, r.all);
    }
    unlinkSync(join(PKG, 'dist'));
    git(WORK, 'checkout', '-q', 'main');
    commit(); git(WORK, 'push', '-q', 'origin', 'main');
    before = remoteRefs();
    r = release('dev');
    assert(r.code === 1 && r.all.includes(`release: build the KG first (npm run build in ${PKG})`) && remoteRefs() === before, 'no dist/cli.js: the build line, nothing pushed', r.all);
  } catch (e) { console.error(`  CRASH ${e instanceof Error ? e.stack : e}`); failed++; }
  finally { KGFX.cleanup(); rmSync(BASE, { recursive: true, force: true }); }
  console.error(`\nResults: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}
main();
