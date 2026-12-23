#!/usr/bin/env npx tsx
/**
 * The built-once sample packet (fixtures/pr-fixture.ts makeGoodPacketCopy): a copy behaves like a fresh build and shares
 * nothing with the golden copy or another copy; options never share a golden copy; golden copies go away when the process ends.
 */
import { readdirSync, readFileSync, writeFileSync, existsSync, unlinkSync, statSync, mkdirSync } from 'fs';
import { join } from 'path';
import { createHash } from 'crypto';
import { spawn, spawnSync } from 'child_process';
import { makeGoodPacketCopy, goldenTmpFor, clearLedger, TSX, type GoodPacket } from './fixtures/pr-fixture.js';
import { gitc, commitAll } from './fixtures/pr-git.js';
import { assert, lint, ids, finish } from './fixtures/pr-lint-helpers.js';

/** Every file of a folder (paths relative, the folder's own path replaced by <T>) with its content hash. */
function snapshot(tmp: string): string {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = join(dir, e.name);
      if (e.isDirectory()) { out.push(`d ${p.slice(tmp.length)}`); walk(p); continue; }
      const text = readFileSync(p).toString('latin1').split(tmp).join('<T>');
      out.push(`f ${p.slice(tmp.length)} ${createHash('sha256').update(text).digest('hex')}`);
    }
  };
  walk(tmp);
  return out.join('\n');
}
/** Files outside git objects whose bytes still name `needle`. */
function mentions(tmp: string, needle: string): string[] {
  const hit: string[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== 'objects') walk(p); continue; }
      if (readFileSync(p).toString('latin1').includes(needle)) hit.push(p);
    }
  };
  walk(tmp);
  return hit;
}
const refs = (dir: string) => gitc(dir, 'for-each-ref', '--format=%(refname) %(objectname)');

const keep: GoodPacket[] = [];
try {
  console.error('\n=== A copy is a fresh build ===');
  const gold = await goldenTmpFor();
  const a = await makeGoodPacketCopy(); keep.push(a);
  const b = await makeGoodPacketCopy(); keep.push(b);
  assert(a.id === 'bulk-export' && a.branch === 'feat/bulk-export' && a.target === 'main' && a.beadRef === 'upcozm-fix0001', 'copy has the GoodPacket fields');
  assert(a.repo.tmp !== b.repo.tmp && a.repo.tmp !== gold && b.repo.tmp !== gold, 'every copy has its own folder');
  assert(a.dir === join(a.kgDir, 'state', 'pr', 'bulk-export') && a.root === join(a.repo.tmp, 'work') && a.home === join(a.repo.tmp, 'home'), 'dir, root and home point into the copy');
  assert(a.env.HOME === a.home && a.repo.origin === join(a.repo.tmp, 'origin.git'), 'env HOME and origin point into the copy');
  assert(gitc(a.root, 'remote', 'get-url', 'origin') === a.repo.origin, 'the git remote URL points at the copy\'s own origin');
  assert(gitc(a.root, 'rev-parse', '--abbrev-ref', 'HEAD') === 'feat/bulk-export' && gitc(a.root, 'status', '--porcelain') === gitc(gold + '/work', 'status', '--porcelain'), 'copy is on the feature branch with the golden copy\'s git status');
  assert(mentions(a.repo.tmp, gold).length === 0 && mentions(b.repo.tmp, gold).length === 0, 'no file of a copy names the golden folder', mentions(a.repo.tmp, gold).join(','));
  assert(mentions(b.repo.tmp, a.repo.tmp).length === 0, 'no file of a copy names another copy');
  const r0 = await lint(a);
  assert(r0.exitCode === 0 && r0.violations.length === 0, 'a copy lints clean with --complete', ids(r0));
  const kgOut = a.kg(['pr', 'status']);
  assert(kgOut.status === 0, 'the kg CLI runs in a copy', kgOut.errOut.slice(0, 200));

  console.error('\n=== A check that breaks its copy leaves the golden copy and later copies unchanged ===');
  const before = snapshot(gold);
  const goldRefs = refs(gold + '/work'); const goldOrigin = refs(gold + '/origin.git');
  const cleanSnap = snapshot(b.repo.tmp);
  assert(cleanSnap === before, 'a fresh copy is byte-identical to the golden copy (paths aside)');
  unlinkSync(join(a.dir, 'TODO.md'));
  writeFileSync(join(a.dir, 'sources.json'), '{}');
  writeFileSync(join(a.root, 'lib', 'new.dart'), 'void n() {}\n');
  const sha = commitAll(a.root, 'break it\n\nRefs: upcozm-fix0001');
  gitc(a.root, 'push', '-q', 'origin', 'feat/bulk-export');
  gitc(a.root, 'branch', 'extra');
  await a.capture(['EV-1'], ['make', 'gate']);
  writeFileSync(join(a.kgDir, 'sync', 'chunks', 'junk.json'), '{}');
  const rBroken = await lint(a);
  assert(rBroken.violations.length > 0, 'the broken copy fails lint', ids(rBroken));
  assert(snapshot(gold) === before && refs(gold + '/work') === goldRefs && refs(gold + '/origin.git') === goldOrigin, 'golden copy: files, git history and origin unchanged');
  assert(refs(b.repo.tmp + '/origin.git') === goldOrigin && !refs(b.repo.tmp + '/origin.git').includes(sha), 'an earlier copy\'s origin did not receive the push');
  assert(snapshot(b.repo.tmp) === cleanSnap, 'an earlier copy is unchanged');
  const c = await makeGoodPacketCopy(); keep.push(c);
  assert(snapshot(c.repo.tmp) === before, 'a copy taken after the break is byte-identical to the golden copy');
  const rClean = await lint(c);
  assert(rClean.exitCode === 0 && rClean.violations.length === 0, 'a check expecting an unchanged packet passes after one that broke its copy', ids(rClean));
  assert(!existsSync(join(c.dir, 'junk')) && !existsSync(join(c.kgDir, 'sync', 'chunks', 'junk.json')) && existsSync(join(c.dir, 'TODO.md')), 'the break is not in the next copy');

  console.error('\n=== cleanup removes only its own copy ===');
  b.cleanup();
  assert(!existsSync(b.repo.tmp) && existsSync(a.repo.tmp) && existsSync(gold), 'cleanup of one copy keeps the others and the golden copy');

  console.error('\n=== Options never reuse a golden copy built with other options ===');
  const gDefault = await goldenTmpFor();
  assert(await goldenTmpFor({}) === gDefault, 'same options (also written another way) reuse one golden copy');
  const gEmpty = await goldenTmpFor({ emptyDiff: true });
  const gScope = await goldenTmpFor({ scope: ['AC-1', 'BR-1'] });
  const gPrefix = await goldenTmpFor({ prefix: 'kg-fxc-p-' });
  const gEdit1 = await goldenTmpFor({ editTemplates: () => {} });
  const gEdit2 = await goldenTmpFor({ editTemplates: d => void d });
  assert(new Set([gDefault, gEmpty, gScope, gPrefix, gEdit1, gEdit2]).size === 6, 'emptyDiff, scope, prefix and two different editTemplates each get their own golden copy');
  const e = await makeGoodPacketCopy({ emptyDiff: true }); keep.push(e);
  const s = await makeGoodPacketCopy({ scope: ['AC-1', 'BR-1'] }); keep.push(s);
  assert(gitc(e.root, 'rev-list', '--count', 'origin/main..HEAD') === '0', 'emptyDiff copy has no commit beyond main');
  assert(gitc(a.root, 'rev-list', '--count', 'origin/main..HEAD') !== '0', 'default copy has the feature commit');
  const scopeOf = (g: GoodPacket) => JSON.stringify(JSON.parse(readFileSync(join(g.dir, 'packet.json'), 'utf-8')).scope);
  assert(scopeOf(s) === '["AC-1","BR-1"]' && scopeOf(c) === '[]', 'scope copy has its scope, default copy has none', `${scopeOf(s)} ${scopeOf(c)}`);
  const pre = await makeGoodPacketCopy({ prefix: 'kg-fxc-p-' }); keep.push(pre);
  assert(pre.repo.tmp.includes('kg-fxc-p-'), 'the prefix option names the copy\'s folder');

  console.error('\n=== clearLedger: a packet whose proof rows show no run ===');
  const cl = await makeGoodPacketCopy(); keep.push(cl);
  const proofRows = (g: GoodPacket): string[] => readFileSync(join(g.dir, 'EVIDENCE.md'), 'utf-8').split('\n').filter(l => /^\| \[EV-\d+\]/.test(l));
  assert(readdirSync(join(cl.dir, 'runs')).length > 0 && proofRows(cl).every(l => !l.includes('NOT_PROVEN')), 'a fresh copy holds runs and every proof row is proven');
  await clearLedger(cl);
  assert(readdirSync(join(cl.dir, 'runs')).length === 0, 'clearLedger empties the runs folder');
  assert(proofRows(cl).length === 5 && proofRows(cl).every(l => l.includes('NOT_PROVEN')), 'and every proof row shows no run (NOT_PROVEN)', proofRows(cl).join(' / '));
  const tk = cl.kg(['change', 'tick', 'T-1.1']);
  const tkOut = tk.out + tk.errOut;
  assert(tk.status === 1 && /T-1\.1: serves EV-1, which has no captured proof/.test(tkOut) && /^tick: T-1\.1 not ticked$/m.test(tkOut) && tkOut.indexOf('serves EV-1') < tkOut.indexOf('tick: T-1.1 not ticked'), 'kg change tick T-1.1 exits 1: a violation line naming EV-1, then `tick: T-1.1 not ticked`', `${tk.status} ${tkOut}`);

  console.error('\n=== Golden copies go away with their process; two processes never share one ===');
  const run = (mode: string) => new Promise<{ code: number | null; out: string }>(res => {
    const p = spawn(TSX, [join(import.meta.dirname, 'fixtures', 'pr-fixture-copy-child.ts'), mode], { encoding: 'utf-8' } as any);
    let out = ''; p.stdout.on('data', d => out += d); p.stderr.on('data', () => {});
    p.on('close', code => res({ code, out }));
  });
  const [ok, boom, quit] = await Promise.all([run('ok'), run('throw'), run('exit1')]);
  const gold1 = (o: { out: string }) => /^GOLDEN (.+)$/m.exec(o.out)?.[1] ?? '';
  const copy1 = (o: { out: string }) => /^COPY (.+)$/m.exec(o.out)?.[1] ?? '';
  assert(ok.code === 0 && boom.code !== 0 && quit.code === 1, 'children ended as told', `${ok.code} ${boom.code} ${quit.code}`);
  assert(new Set([gold1(ok), gold1(boom), gold1(quit)]).size === 3 && [ok, boom, quit].every(o => gold1(o) !== ''), 'three simultaneous processes use three golden folders');
  assert([ok, boom, quit].every(o => !existsSync(gold1(o))), 'golden folder is removed after a normal end, a throw and process.exit(1)');
  assert([ok, boom, quit].every(o => existsSync(copy1(o))), 'a copy not cleaned up by its check is left to the check (only golden copies are removed)');
  for (const o of [ok, boom, quit]) spawnSync('rm', ['-rf', copy1(o)]);
} finally {
  for (const g of keep) g.cleanup();
}
finish();
