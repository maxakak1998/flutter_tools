#!/usr/bin/env npx tsx
/**
 * kg pr validate in a sealed copy (Epic knowle-um4mc6z). Fixture repositories and a fake `claude`; no model.
 *   Part A: the copy (src/pr/sealed-copy.ts): leave-out names, bytes, modes, links, faults, the clean-tree check.
 * Usage: npx tsx scripts/pr-sealed-validate-test.ts [A]
 */
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join, relative } from 'path';
import { spawnSync } from 'child_process';
import { commitAll, gitc, makeRepo } from './fixtures/pr-git.js';
import { assertCleanTracked, makeSealedCopy, removeSealedCopy, DirtyTreeError, SealedCopyError } from '../src/pr/sealed-copy.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

/** Every file under `dir` as a path relative to it, links and folders included only as the entry they are. */
function walk(dir: string, base = dir): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p, base)); else out.push(relative(base, p));
  }
  return out.sort();
}
const hashObject = (root: string, file: string): string => spawnSync('git', ['-C', root, 'hash-object', '--no-filters', file], { encoding: 'utf-8' }).stdout.trim();
const sealedFolders = (tmp: string): string[] => readdirSync(tmp).filter(n => n.startsWith('kg-validate-'));

async function partA(): Promise<void> {
  console.error('\n📋 Part A: the copy (T-1.1)');
  const priv = realpathSync(mkdtempSync(join(tmpdir(), 'kg-sealed-a-')));
  const prevTmp = process.env.TMPDIR;
  process.env.TMPDIR = priv; // os.tmpdir() reads it on every call: a listing of kg-validate-* is then exact
  const repo = makeRepo('kg-sealed-a-repo-');
  const root = repo.root;
  try {
    const all = Buffer.from(Array.from({ length: 256 }, (_, i) => i));
    const put = (p: string, data: string | Buffer): void => { mkdirSync(join(root, p, '..'), { recursive: true }); writeFileSync(join(root, p), data); };
    put('src/a.ts', 'export const a = 1;\n');
    put('bin/run.sh', '#!/bin/sh\necho hi\n'); chmodSync(join(root, 'bin/run.sh'), 0o755);
    put('data/all-bytes.bin', all);
    put('data/empty.txt', '');
    put('names/with space.txt', 'space');
    put('names/quo"te.txt', 'quote');
    put('names/ünï.txt', 'unicode');
    put('names/new\nline.txt', 'newline');
    put('CLAUDE.md', 'MARKER-TOP-CLAUDE');
    put('CLAUDE.local.md', 'MARKER-LOCAL');
    put('claude.md.bak'.replace('claude.md', 'CLAUDE.md'), 'kept backup');
    put('claude/keep.txt', 'folder named claude is kept');
    put('.claude/settings.json', '{"hooks":"MARKER-HOOK"}');
    put('.mcp.json', '{"MARKER":"mcp"}');
    put('.knowledge-graph/x.json', '{"MARKER":"kg"}');
    put('a/b/CLAUDE.md', 'MARKER-NESTED'); put('a/b/CLAUDE.local.md', 'x'); put('a/b/.claude/settings.json', 'x'); put('a/b/.mcp.json', 'x');
    put('a/b/.knowledge-graph/x.json', 'x'); put('a/b/keep.txt', 'kept nested');
    put('.gitignore', 'ignored.txt\n');
    symlinkSync('/etc/hosts', join(root, 'ln.md'));
    symlinkSync('../outside', join(root, 'src/ln2'));
    symlinkSync('CLAUDE.md', join(root, 'ln-to-claude'));
    gitc(root, 'add', '-A', '-f');
    gitc(root, 'update-index', '--add', '--cacheinfo', `160000,${gitc(root, 'rev-parse', 'HEAD')},sub`);
    gitc(root, 'commit', '-q', '-m', 'fixture');
    mkdirSync(join(root, 'sub')); // an uninitialised submodule is an empty folder
    const head = gitc(root, 'rev-parse', 'HEAD');
    put('ignored.txt', 'ignored'); put('untracked.txt', 'untracked');

    // the filtered list git itself gives (the check applies to the same rule independently of the code under test)
    const listed = spawnSync('git', ['-C', root, 'ls-tree', '-r', '-z', '--full-tree', head], { encoding: 'buffer' }).stdout.toString('utf-8').split('\0').filter(Boolean)
      .map(l => { const t = l.indexOf('\t'); const [mode, , sha] = l.slice(0, t).split(' '); return { mode, sha, path: l.slice(t + 1) }; });
    const OUT = new Set(['.git', '.knowledge-graph', '.claude', '.mcp.json', 'claude.md', 'claude.local.md']);
    const expected = listed.filter(e => e.mode !== '160000' && !e.path.split('/').some(s => OUT.has(s.toLowerCase())));

    const copy = await makeSealedCopy(root, head);
    const names = walk(copy.dir);
    assert(copy.dir.startsWith(join(priv, 'kg-validate-')) && sealedFolders(priv).length === 1, 'the copy is a kg-validate-<random> folder in the temporary folder', copy.dir);
    assert(JSON.stringify(names) === JSON.stringify(expected.map(e => e.path).sort()), 'the copy holds exactly the filtered git ls-tree list (no extra, none missing)', names.join('|'));
    const bad = expected.filter(e => {
      const p = join(copy.dir, e.path);
      return readFileSync(p).compare(spawnSync('git', ['-C', root, 'cat-file', 'blob', e.sha], { encoding: 'buffer', maxBuffer: 1 << 26 }).stdout) !== 0 || hashObject(root, p) !== e.sha;
    });
    assert(bad.length === 0, 'every file equals its committed blob byte for byte and git hash-object gives the blob hash', bad.map(b => b.path).join(','));
    assert(['CLAUDE.md', 'CLAUDE.local.md', '.claude', '.mcp.json', '.knowledge-graph', 'a/b/CLAUDE.md', 'a/b/.claude', 'a/b/.mcp.json', 'a/b/.knowledge-graph', 'a/b/CLAUDE.local.md'].every(p => !existsSync(join(copy.dir, p))), 'CLAUDE.md, CLAUDE.local.md, .claude, .mcp.json and .knowledge-graph are absent at the top and in a/b (E-3)');
    assert(existsSync(join(copy.dir, 'CLAUDE.md.bak')) && existsSync(join(copy.dir, 'claude/keep.txt')) && existsSync(join(copy.dir, 'a/b/keep.txt')), 'CLAUDE.md.bak and a folder named claude/ are kept (E-3)');
    assert(existsSync(join(copy.dir, 'ln-to-claude')), 'a link whose target is a left-out file is itself kept, as a plain file');
    assert(!names.some(n => readFileSync(join(copy.dir, n)).includes('MARKER-')), 'no marker text is in any copied file (R-18)');
    assert(!existsSync(join(copy.dir, 'ignored.txt')) && !existsSync(join(copy.dir, 'untracked.txt')), 'an ignored and an untracked file are absent (E-2)');
    assert(!existsSync(join(copy.dir, 'sub')), 'a submodule entry (160000) is skipped');
    const execMode = lstatSync(join(copy.dir, 'bin/run.sh')).mode & 0o111;
    assert(execMode !== 0 && (lstatSync(join(copy.dir, 'src/a.ts')).mode & 0o111) === 0, 'the executable bit is kept and not added');
    const lnOk = readFileSync(join(copy.dir, 'ln.md'), 'utf-8') === '/etc/hosts' && readFileSync(join(copy.dir, 'src/ln2'), 'utf-8') === '../outside' && readFileSync(join(copy.dir, 'ln-to-claude'), 'utf-8') === 'CLAUDE.md';
    assert(lnOk && names.every(n => !lstatSync(join(copy.dir, n)).isSymbolicLink()), 'a link is a plain file holding exactly its target text, no newline; a link to a left-out file too (E-4)');
    assert(['names/with space.txt', 'names/quo"te.txt', 'names/ünï.txt', 'names/new\nline.txt'].every(n => readFileSync(join(copy.dir, n), 'utf-8') === ({ 'names/with space.txt': 'space', 'names/quo"te.txt': 'quote', 'names/ünï.txt': 'unicode', 'names/new\nline.txt': 'newline' } as Record<string, string>)[n]), 'a name with a space, a quote, non-ASCII letters or a newline is copied under the same name (E-5)');
    assert(readFileSync(join(copy.dir, 'data/all-bytes.bin')).equals(all) && readFileSync(join(copy.dir, 'data/empty.txt')).length === 0, 'a binary file with every byte value and an empty file are byte-equal (E-6)');
    removeSealedCopy(copy.dir);
    assert(!existsSync(copy.dir) && sealedFolders(priv).length === 0, 'removeSealedCopy removes the folder');

    // leave-out names without regard to case: the commit is built with git mktree (a case-insensitive working tree cannot hold both spellings)
    const caseRepo = makeRepo('kg-sealed-a-case-');
    try {
      const blob = (t: string): string => spawnSync('git', ['-C', caseRepo.root, 'hash-object', '-w', '--stdin'], { input: t, encoding: 'utf-8' }).stdout.trim();
      const tree = (lines: string[]): string => spawnSync('git', ['-C', caseRepo.root, 'mktree'], { input: `${lines.join('\n')}\n`, encoding: 'utf-8' }).stdout.trim();
      const keep = blob('kept');
      const mk = (name: string, text: string, ...inner: string[]): string => tree([`100644 blob ${blob(text)}\t${name}`, `100644 blob ${keep}\tkeep.txt`, ...inner]);
      const t = tree([
        `100644 blob ${blob('MARKER-LOWER-CLAUDE')}\tclaude.md`, `100644 blob ${blob('MARKER-UPPER-MCP')}\t.MCP.json`, `100644 blob ${keep}\tok.txt`,
        `040000 tree ${tree([`040000 tree ${mk('x', 'MARKER-UPPER-DIR')}\t.Claude`, `100644 blob ${keep}\tmain.ts`])}\tsrc`,
        `040000 tree ${mk('x', 'MARKER-GIT-DIR')}\t.GIT`, `040000 tree ${mk('x', 'MARKER-KG-DIR')}\t.Knowledge-Graph`,
      ]);
      const cc = spawnSync('git', ['-C', caseRepo.root, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit-tree', t, '-m', 'case'], { encoding: 'utf-8' }).stdout.trim();
      const cs = await makeSealedCopy(caseRepo.root, cc);
      const cn = walk(cs.dir);
      assert(JSON.stringify(cn) === JSON.stringify(['ok.txt', 'src/main.ts']), 'claude.md, src/.Claude/x, .MCP.json, .GIT/x and .Knowledge-Graph/x are all left out whatever their case (R-18)', cn.join('|'));
      assert(!cn.some(n => readFileSync(join(cs.dir, n), 'utf-8').includes('MARKER-')), 'the marker is in no copied file (R-18)');
      removeSealedCopy(cs.dir);
    } finally { caseRepo.cleanup(); }

    // a project in a subfolder: the list is the whole commit
    const sub = await makeSealedCopy(join(root, 'src'), head);
    assert(existsSync(join(sub.dir, 'src/a.ts')) && existsSync(join(sub.dir, 'bin/run.sh')) && existsSync(join(sub.dir, 'data/empty.txt')), 'a project in a subfolder gets the whole commit (E-15)');
    removeSealedCopy(sub.dir);

    // fault injection: the writer throws on the 3rd file, no folder remains
    let n = 0;
    let err: unknown;
    try { await makeSealedCopy(root, head, { write: async (p, d, m) => { if (++n === 3) throw new Error('disk full'); writeFileSync(p, d, { flag: 'wx', mode: m }); } }); } catch (e) { err = e; }
    assert(err instanceof Error && /disk full/.test(err.message) && sealedFolders(priv).length === 0, 'a writer that throws on the 3rd file leaves no kg-validate- folder and rethrows (E-7)', String(err));
    // an EEXIST from the writer is a case-only collision that names both paths
    const colRepo = makeRepo('kg-sealed-a-col-');
    try {
      writeFileSync(join(colRepo.root, 'a.txt'), '1');
      gitc(colRepo.root, 'add', 'a.txt');
      const blob = gitc(colRepo.root, 'hash-object', '-w', join(colRepo.root, 'a.txt'));
      gitc(colRepo.root, 'update-index', '--add', '--cacheinfo', `100644,${blob},A.txt`);
      gitc(colRepo.root, 'commit', '-q', '-m', 'collide');
      const ch = gitc(colRepo.root, 'rev-parse', 'HEAD');
      let err2: unknown;
      try {
        await makeSealedCopy(colRepo.root, ch, { write: async (p, d, m) => {
          if (existsSync(p) || p.toLowerCase().endsWith('a.txt') && existsSync(join(p, '..', 'a.txt'))) { const e = new Error('EEXIST: file already exists') as NodeJS.ErrnoException; e.code = 'EEXIST'; throw e; }
          writeFileSync(p, d, { flag: 'wx', mode: m });
        } });
      } catch (e) { err2 = e; }
      assert(err2 instanceof SealedCopyError && /A\.txt/.test(err2.message) && /a\.txt/.test(err2.message) && sealedFolders(priv).length === 0, 'an EEXIST from the writer is reported with both paths and leaves no folder (E-31)', String(err2));
    } finally { colRepo.cleanup(); }

    // an unwritable temporary folder
    const ro = join(priv, 'ro');
    mkdirSync(ro);
    chmodSync(ro, 0o555);
    process.env.TMPDIR = ro;
    let err3: unknown;
    try { await makeSealedCopy(root, head); } catch (e) { err3 = e; }
    process.env.TMPDIR = priv;
    chmodSync(ro, 0o755);
    assert(err3 instanceof Error && readdirSync(ro).length === 0 && sealedFolders(priv).length === 0, 'a read-only temporary folder: an error, nothing left behind (E-8)', String(err3));

    // the clean-tree check
    const tc = (): string[] => { try { assertCleanTracked(root); return []; } catch (e) { if (e instanceof DirtyTreeError) return e.files; throw e; } };
    assert(tc().length === 0, 'a clean tree (untracked and ignored files present) passes (E-2)');
    put('src/a.ts', 'changed\n'); let f = tc();
    assert(f.length === 1 && f[0] === 'src/a.ts', 'a modified tracked file is named', f.join(','));
    gitc(root, 'add', 'src/a.ts'); f = tc();
    assert(f.length === 1, 'a staged edit counts');
    gitc(root, 'reset', '-q', '--hard');
    rmSync(join(root, 'src/a.ts')); f = tc();
    assert(f.length === 1 && f[0] === 'src/a.ts', 'a deleted tracked file counts (E-1)');
    gitc(root, 'reset', '-q', '--hard');
    gitc(root, 'mv', 'data/empty.txt', 'data/empty2.txt'); f = tc();
    assert(f.length >= 1, 'a staged rename counts (E-1)', f.join(','));
    gitc(root, 'reset', '-q', '--hard');
    put('.knowledge-graph/x.json', 'edited'); put('a/b/.knowledge-graph/x.json', 'edited'); // both tracked (forced add above)
    assert(tc().length === 0, 'an edit of a tracked file inside .knowledge-graph, at the top and nested, does not count (E-20)');
    rmSync(join(root, '.knowledge-graph/x.json')); gitc(root, 'mv', 'a/b/.knowledge-graph/x.json', 'a/b/.knowledge-graph/y.json');
    assert(tc().length === 0, 'a deleted and a renamed tracked file inside .knowledge-graph do not count (E-30)');
    gitc(root, 'reset', '-q', '--hard');
    put('CLAUDE.md', 'edited'); f = tc();
    assert(f.length === 1 && f[0] === 'CLAUDE.md', 'an edit of a tracked CLAUDE.md counts (E-20)', f.join(','));
    gitc(root, 'reset', '-q', '--hard');
    gitc(root, 'mv', 'a/b/.knowledge-graph/x.json', 'a/b/moved-out.json'); f = tc();
    assert(f.length >= 1, 'a staged move out of .knowledge-graph counts (E-29)', f.join(','));
    gitc(root, 'reset', '-q', '--hard');
    gitc(root, 'mv', 'a/b/keep.txt', 'a/b/.knowledge-graph/keep.txt'); f = tc();
    assert(f.length >= 1, 'a staged move into .knowledge-graph counts (E-29)', f.join(','));
    gitc(root, 'reset', '-q', '--hard');
    rmSync(join(root, 'a/b/keep.txt')); put('a/b/.knowledge-graph/keep.txt', 'k'); f = tc();
    assert(f.length === 1 && f[0] === 'a/b/keep.txt', 'an unstaged move in is a deletion outside the folder and counts (E-29)', f.join(','));
    gitc(root, 'reset', '-q', '--hard');
    const many = (): void => { for (let i = 0; i < 12; i++) put(`m/${i}.txt`, `v${i}`); };
    many(); commitAll(root, 'many'); for (let i = 0; i < 12; i++) put(`m/${i}.txt`, `w${i}`);
    let e12: unknown; try { assertCleanTracked(root); } catch (e) { e12 = e; }
    assert(e12 instanceof DirtyTreeError && e12.files.length === 12 && /commit or drop the uncommitted edits first/.test(e12.message) && (e12.message.match(/m\/\d+\.txt/g) ?? []).length === 10, 'the message says "commit or drop the uncommitted edits first" and names at most 10 files', e12 instanceof Error ? e12.message : '');
  } finally {
    chmodSync(join(priv, 'ro'), 0o755);
    if (prevTmp === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = prevTmp;
    repo.cleanup();
    rmSync(priv, { recursive: true, force: true });
  }
}

const only = process.argv[2];
(async () => {
  if (!only || only === 'A') await partA();
})().catch(e => { console.error(e); failed++; }).finally(() => {
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
});
