#!/usr/bin/env npx tsx
/**
 * kg pr validate in a sealed copy (Epic knowle-um4mc6z). Fixture repositories and a fake `claude`; no model.
 *   Part A: the copy (src/pr/sealed-copy.ts): leave-out names, bytes, modes, links, faults, the clean-tree check.
 *   Part B: the command: where the runner works, the clean-tree stop, the allow-list of start commands, setup refusals.
 *   Part C: endings and faults: the copy is removed after every ending, a failed copy writes no verdict.
 *   Part D: signals and concurrent runs, with a real child process.
 *   Part E: the docs phrases and the seam grep.
 *   Part F (evidence-flow): the proof logs and attached files in the copy, and their lines in the question.
 * Usage: npx tsx scripts/pr-sealed-validate-test.ts [A|B|C|D|E|F]
 */
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { basename, join, relative } from 'path';
import { createHash } from 'crypto';
import { pathToFileURL } from 'url';
import { spawn, spawnSync } from 'child_process';
import { commitAll, gitc, makeRepo } from './fixtures/pr-git.js';
import { assertCleanTracked, makeSealedCopy, removeSealedCopy, DirtyTreeError, SealedCopyError } from '../src/pr/sealed-copy.js';
import { makeGoodPacketCopy, CLI, type GoodPacket } from './fixtures/pr-fixture.js';
import { runValidate, type ValidateRun } from '../src/pr/validate.js';
import { runGate } from '../src/pr/gate.js';
import { diffHash } from '../src/pr/diff-hash.js';
import { answer, ALL_ROWS } from './fixtures/validation-answer.js';
import { writeExe } from './fixtures/exe.js';
import { attachFile, loadLedger, retireRecord, type RunRecord } from '../src/pr/evidence.js';
import { readPacket } from '../src/pr/packet-store.js';
import { tempDir } from './fixtures/test-cleanup.js';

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

const REPO = new URL('..', import.meta.url).pathname;
const FAKE = join(REPO, 'scripts', 'fixtures', 'fake-runner.mjs');
// A PATH holding only node (a symlink in a temp folder): the node folder itself may hold a real claude or ccs, which a test must never start.
const NODE_BIN = tempDir('kg-sealed-node-');
symlinkSync(process.execPath, join(NODE_BIN, 'node'));
const NODE_PATH = `${NODE_BIN}:/usr/bin:/bin`;
const SEALED_ARGV = ['-p', '--model', 'opus', '--output-format', 'text', '--permission-mode', 'dontAsk', '--tools', 'Read,Grep,Glob', '--strict-mcp-config',
  '--mcp-config', '{"mcpServers":{}}', '--setting-sources', '', '--disable-slash-commands', '--no-session-persistence', '--max-budget-usd', '5'];

interface Setup {
  g: GoodPacket; bin: string; log: string; userFile: string; vpath: string;
  run(texts?: string[], extra?: Record<string, string>, opts?: Record<string, unknown>): Promise<ValidateRun>;
  starts(): Array<{ argv: string[]; cwd: string; files: string[]; pid: number; prompt_bytes: number }>;
  folders(): string[];
  verdict(): Record<string, any>;
  hasVerdict(): boolean;
}

/** A good packet on a committed clean tree, a fake `claude` first on PATH, and TMPDIR pointing at a private folder (set by the caller). */
async function setup(prefix: string, shared: Record<string, unknown> = { code_validator: { timeout_seconds: 120 } }): Promise<Setup> {
  const g = await makeGoodPacketCopy({ prefix, shared });
  const bin = join(g.repo.tmp, 'bin');
  // Test-only runner delay (timed-tests-2 R-5): the KG starts the runner with a sealed set of settings, so the delay can only
  // live in the fake itself. scripts/fixtures/slow-machine.sh --runner-delay sets it.
  const delayMs = Number(process.env.KG_TEST_RUNNER_DELAY_MS) || 0;
  writeExe(join(bin, 'claude'), `#!/bin/sh\n${delayMs > 0 ? `sleep ${delayMs / 1000}\n` : ''}exec "${process.execPath}" "${FAKE}" "$@"\n`);
  const log = join(g.repo.tmp, 'fake.log');
  const answers = join(g.repo.tmp, 'answers.json');
  const userFile = join(g.home, '.knowledge-graph', 'knowledge.json');
  const vpath = join(g.dir, 'verdict.json');
  const s: Setup = {
    g, bin, log, userFile, vpath,
    run: async (texts = [answer()], extra = {}, opts = {}) => {
      writeFileSync(answers, JSON.stringify(texts));
      rmSync(log, { force: true });
      return runValidate({ root: g.root, sessionId: '', userFile, env: { PATH: `${bin}:${NODE_PATH}`, FAKE_RUNNER_LOG: log, FAKE_RUNNER_ANSWERS: answers, ...extra }, ...opts } as Parameters<typeof runValidate>[0]);
    },
    starts: () => (existsSync(log) ? readFileSync(log, 'utf-8').split('\n').filter(l => l.includes('"argv"')).map(l => JSON.parse(l)) : []),
    folders: () => readdirSync(process.env.TMPDIR as string).filter(n => n.startsWith('kg-validate-')),
    verdict: () => JSON.parse(readFileSync(vpath, 'utf-8')),
    hasVerdict: () => existsSync(vpath),
  };
  return s;
}
const edit = (g: GoodPacket, p: string, text = `${Math.random()}\n`): void => { mkdirSync(join(g.root, p, '..'), { recursive: true }); writeFileSync(join(g.root, p), text); };

async function partA(): Promise<void> {
  console.error('\n📋 Part A: the copy (T-1.1)');
  const priv = realpathSync(tempDir('kg-sealed-a-'));
  const prevTmp = process.env.TMPDIR;
  process.env.TMPDIR = priv; // os.tmpdir() reads it on every call: a listing of kg-validate-* is then exact
  const repo = makeRepo('kg-sealed-a-repo-');
  const root = repo.root;
  try {
    const all = Buffer.from(Array.from({ length: 256 }, (_, i) => i));
    const put = (p: string, data: string | Buffer): void => { mkdirSync(join(root, p, '..'), { recursive: true }); writeFileSync(join(root, p), data); };
    put('src/a.ts', 'export const a = 1;\n');
    mkdirSync(join(root, 'bin'), { recursive: true }); writeExe(join(root, 'bin/run.sh'), '#!/bin/sh\necho hi\n');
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
        // the writer simulates the file system of a case-insensitive machine: a second path with the same lower-cased name is an EEXIST (the same on every OS)
        const seen = new Set<string>();
        await makeSealedCopy(colRepo.root, ch, { write: async (p, d, m) => {
          if (seen.has(p.toLowerCase())) { const e = new Error('EEXIST: file already exists') as NodeJS.ErrnoException; e.code = 'EEXIST'; throw e; }
          seen.add(p.toLowerCase());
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

async function partB(): Promise<void> {
  console.error('\n📋 Part B: the command (T-3.1)');
  const priv = realpathSync(tempDir('kg-sealed-b-'));
  const prevTmp = process.env.TMPDIR;
  process.env.TMPDIR = priv;
  const x = await setup('kg-sealed-b-');
  const { g } = x;
  try {
    // R-1: the runner's working folder is the copy; the packet files stay in the packet folder
    let r = await x.run();
    let st = x.starts();
    assert(r.exitCode === 0 && st.length === 1 && st[0].cwd.startsWith(join(priv, 'kg-validate-')) && st[0].cwd !== g.root, 'the runner works in a kg-validate-* folder of the temporary folder, not the project folder (R-1)', `${r.lines.join('; ')} ${st[0]?.cwd}`);
    assert(!st[0].files.includes('EPIC.md') && st[0].files.includes('lib') && st[0].files.includes('Makefile'), 'the copy holds the committed files and no packet file at its top (R-1; the proof files sit under .knowledge-graph/packet, part F)', st[0].files.join(','));
    assert(x.folders().length === 0 && x.hasVerdict() && existsSync(join(g.dir, 'VALIDATION.md')), 'the copy is gone after the run; verdict.json and VALIDATION.md are in the packet folder (R-1, R-9)');
    assert(JSON.stringify(st[0].argv) === JSON.stringify(SEALED_ARGV), 'the program got exactly the built-in sealed argument list (R-17)', JSON.stringify(st[0].argv));
    const sha = gitc(g.root, 'rev-parse', 'HEAD');
    assert(x.verdict().diff_hash === diffHash(g.root, 'origin', 'main', { head: sha }).hash, 'the fingerprint in verdict.json comes from HEAD (R-16)');

    // --print-prompt: no copy, no start, and it works on a dirty tree
    edit(g, 'lib/export.dart');
    let made = 0;
    const pf = join(g.repo.tmp, 'prompt.md');
    rmSync(x.log, { force: true });
    r = await runValidate({ root: g.root, sessionId: '', userFile: x.userFile, env: { PATH: `${x.bin}:${NODE_PATH}` }, printPrompt: pf, copyHooks: { beforeFile: () => { made++; } } });
    assert(r.exitCode === 0 && existsSync(pf) && made === 0 && x.folders().length === 0, '--print-prompt makes no copy and starts no run, even on a dirty tree (AC-1)', r.lines.join('; '));
    gitc(g.root, 'checkout', '--', 'lib/export.dart');

    // the question reaches the program on stdin in full
    const out = join(g.repo.tmp, 'prompt-seen.md');
    rmSync(pf);
    await runValidate({ root: g.root, sessionId: '', userFile: x.userFile, env: { PATH: `${x.bin}:${NODE_PATH}` }, printPrompt: pf });
    r = await x.run([answer()], { FAKE_RUNNER_PROMPT_OUT: out });
    // --print-prompt starts no first run, so it says where the list would stand; here every requirement has `none` and the run holds no list
    const shown = readFileSync(pf, 'utf-8').replace('effects to judge: made by a first run, not shown here\n\n', '');
    assert(r.exitCode === 0 && readFileSync(out, 'utf-8') === shown, 'the whole question reaches the runner on stdin, as --print-prompt shows it (R-17)');

    // the clean-tree stop: modified, staged, deleted, renamed; an untracked file passes
    const stops = async (name: string, files: RegExp): Promise<void> => {
      const before = readFileSync(x.vpath, 'utf-8');
      r = await x.run();
      assert(r.exitCode === 2 && files.test(r.lines.join(' ')) && /commit or drop the uncommitted edits first/.test(r.lines.join(' ')) && x.starts().length === 0 && x.folders().length === 0 && readFileSync(x.vpath, 'utf-8') === before, name, r.lines.join('; '));
      gitc(g.root, 'reset', '-q', '--hard');
    };
    edit(g, 'lib/export.dart'); await stops('a modified tracked file stops the run: exit 2, named, no copy, no start, the old verdict untouched (E-1, E-14)', /lib\/export\.dart/);
    edit(g, 'lib/export.dart'); gitc(g.root, 'add', 'lib/export.dart'); await stops('a staged edit stops it (E-1)', /lib\/export\.dart/);
    rmSync(join(g.root, 'lib/export.dart')); await stops('a deleted tracked file stops it (E-1)', /lib\/export\.dart/);
    gitc(g.root, 'mv', 'lib/export.dart', 'lib/export2.dart'); await stops('a renamed tracked file stops it (E-1)', /export/);
    edit(g, 'untracked-new.txt'); edit(g, 'ignored.log');
    r = await x.run();
    assert(r.exitCode === 0 && !x.starts()[0].files.includes('untracked-new.txt'), 'an untracked file does not stop the run and is not in the copy (E-2)', r.lines.join('; '));
    rmSync(join(g.root, 'untracked-new.txt')); rmSync(join(g.root, 'ignored.log'));

    // edits inside .knowledge-graph do not stop it; an edit of CLAUDE.md does (E-20, R-19, E-30, E-29)
    edit(g, 'pkg/.knowledge-graph/y.json', '{}\n'); edit(g, 'pkg/.knowledge-graph/z.json', '{}\n'); edit(g, 'CLAUDE.md', 'claude\n'); edit(g, '.claude/x', 'x\n');
    gitc(g.root, 'add', '-A', '-f'); gitc(g.root, 'commit', '-q', '-m', 'more tracked files');
    edit(g, '.knowledge-graph/config.json', '{"project_id":"fixture","project_name":"fixture","x":1}\n'); edit(g, 'pkg/.knowledge-graph/y.json', '{"edited":true}\n');
    r = await x.run();
    assert(r.exitCode === 0, 'an uncommitted edit of a tracked file inside .knowledge-graph, at the top and nested, does not stop the run (E-20, R-19)', r.lines.join('; '));
    gitc(g.root, 'checkout', '--', '.knowledge-graph/config.json', 'pkg/.knowledge-graph/y.json');
    rmSync(join(g.root, 'pkg/.knowledge-graph/y.json')); gitc(g.root, 'mv', 'pkg/.knowledge-graph/z.json', 'pkg/.knowledge-graph/z2.json');
    r = await x.run();
    assert(r.exitCode === 0, 'a deleted and a renamed tracked file inside .knowledge-graph do not stop it (E-30)', r.lines.join('; '));
    gitc(g.root, 'reset', '-q', '--hard');
    edit(g, 'CLAUDE.md', 'edited\n'); await stops('an uncommitted edit of a tracked CLAUDE.md stops it (E-20)', /CLAUDE\.md/);
    edit(g, '.claude/x', 'edited\n'); await stops('an uncommitted edit of a tracked .claude/x stops it (E-20)', /\.claude\/x/);
    gitc(g.root, 'mv', 'pkg/.knowledge-graph/z.json', 'pkg/moved-out.json'); await stops('a staged move out of .knowledge-graph stops it (E-29)', /moved-out|z\.json/);
    gitc(g.root, 'mv', 'lib/export.dart', 'pkg/.knowledge-graph/export.dart'); await stops('a staged move into .knowledge-graph stops it (E-29)', /export\.dart/);
    renameSync(join(g.root, 'pkg/.knowledge-graph/z.json'), join(g.root, 'pkg/out.json'));
    r = await x.run();
    assert(r.exitCode === 0, 'an unstaged move out of .knowledge-graph is a deletion inside it plus an untracked file: the run starts (E-29)', r.lines.join('; '));
    gitc(g.root, 'reset', '-q', '--hard'); rmSync(join(g.root, 'pkg/out.json'), { force: true });
    renameSync(join(g.root, 'lib/export.dart'), join(g.root, 'pkg/.knowledge-graph/export.dart'));
    await stops('an unstaged move into .knowledge-graph is a deletion outside it: it stops (E-29)', /export\.dart/);
    rmSync(join(g.root, 'pkg/.knowledge-graph/export.dart'), { force: true });

    // E-17: a second run right after a first one that wrote verdict.json
    r = await x.run(); const r2 = await x.run();
    assert(r.exitCode === 0 && r2.exitCode === 0, 'a second validate right after a first starts normally: the packet folder is ignored by git (E-17)');

    // E-19: a commit made during the run; the fingerprint stays that of the HEAD read at the start
    const head0 = gitc(g.root, 'rev-parse', 'HEAD');
    const fp0 = diffHash(g.root, 'origin', 'main', { head: head0 }).hash;
    let done = false;
    r = await x.run([answer()], {}, { copyHooks: { beforeFile: () => { if (done) return; done = true; edit(g, 'lib/export.dart', 'void exportInvoices() { /* changed during the run */ }\n'); gitc(g.root, 'commit', '-q', '-am', 'during the run'); } } });
    const fp1 = diffHash(g.root, 'origin', 'main').hash;
    assert(r.exitCode === 0 && x.verdict().diff_hash === fp0 && fp0 !== fp1, 'a commit made during the run does not change the fingerprint: it is bound to the HEAD read at the start (E-19, R-16)', `${x.verdict().diff_hash} ${fp0} ${fp1}`);
    assert(/stale/.test(g.kg(['pr', 'status']).out), 'the gate side sees the verdict as not current (E-19)');
    gitc(g.root, 'reset', '-q', '--hard', head0);

    // E-26: the program fails to start after the copy exists: an error verdict as today, and the copy is gone
    const oldClaude = readFileSync(join(x.bin, 'claude'), 'utf-8');
    r = await x.run([answer()], {}, { copyHooks: { beforeFile: () => { writeExe(join(x.bin, 'claude'), '#!/nonexistent/interpreter\n'); } } });
    assert(r.exitCode === 4 && x.verdict().status === 'error' && x.verdict().error.code === 'runner_failed' && x.folders().length === 0, 'a program that cannot be started after the copy exists: an error verdict as today, and the folder is removed (E-26)', `${r.exitCode} ${r.lines.join('; ')}`);
    writeExe(join(x.bin, 'claude'), oldClaude);
    const vOld = readFileSync(x.vpath, 'utf-8');
    r = await x.run([answer()], {}, { copyHooks: { beforeFile: () => { rmSync(join(x.bin, 'claude')); } } });
    assert(r.exitCode === 2 && readFileSync(x.vpath, 'utf-8') === vOld && x.folders().length === 0, 'a program that vanished after the copy exists is a setup error (RunnerError): exit 2, no new verdict, the folder removed (E-26)', r.lines.join('; '));
    writeExe(join(x.bin, 'claude'), oldClaude);

    // E-13: no claude on PATH: before any copy
    r = await x.run([answer()], { PATH: NODE_PATH });
    assert(r.exitCode === 2 && x.starts().length === 0 && x.folders().length === 0 && readFileSync(x.vpath, 'utf-8') === vOld, 'claude is not on PATH: exit 2 before any copy, no folder (E-13)', r.lines.join('; '));

    // R-17 / E-21 / E-27: the allow-list
    r = await x.run([answer()], {}, { runner: 'codex' });
    assert(r.exitCode === 2 && /needs the built-in claude runner/.test(r.lines[0]) && x.starts().length === 0 && x.folders().length === 0 && readFileSync(x.vpath, 'utf-8') === vOld, '--runner codex is refused before any copy with one line (E-21)', r.lines.join('; '));
    const layers: Array<{ name: string; file: string; shared?: boolean }> = [
      { name: 'shared', file: join(g.kgDir, 'settings.json'), shared: true }, { name: 'local', file: join(g.kgDir, 'settings.local.json') }, { name: 'user', file: x.userFile },
    ];
    const ITEMS: Array<[string, unknown]> = [
      ['args', ['--resume', 'x']], ['args', ['--continue']], ['args', ['--system-prompt-file', 'f']], ['args', ['--agents', '{}']], ['args', ['--allowed-tools', 'Bash']],
      ['args', ['--setting-sources=user']], ['args', ['--mcp-config', '{}']], ['args', ['--settings', 'f.json']], ['args', ['--add-dir', '/']], ['args', ['--dangerously-skip-permissions']],
      ['args', []], ['review_args', ['--resume', 'x']], ['review_args', []], ['command', ['/tmp/wrapper']], ['credential_env', 'SOME_VAR'], ['env', { A: 'b' }], ['prompt', 'file'], ['result', 'file'], ['agent', 'codex'],
    ];
    for (const L of layers) {
      const saved = existsSync(L.file) ? readFileSync(L.file, 'utf-8') : null;
      const base = saved ? JSON.parse(saved) : {};
      const bad: string[] = [];
      const withPr = (claude: Record<string, unknown>) => ({ ...base, pr: { ...(base.pr ?? {}), runners: { claude } } });
      for (const [k, v] of ITEMS) {
        writeFileSync(L.file, JSON.stringify(withPr({ [k]: v })));
        r = await x.run();
        if (!(r.exitCode === 2 && r.lines[0].includes(`runners.claude.${k}`) && x.starts().length === 0 && x.folders().length === 0 && readFileSync(x.vpath, 'utf-8') === vOld)) bad.push(`${k}=${JSON.stringify(v)}: ${r.exitCode} ${r.lines[0]}`);
      }
      writeFileSync(L.file, JSON.stringify({ ...base, agents: { launchers: { claude: ['ccs', 'claude'] } } }));
      r = await x.run();
      if (!(r.exitCode === 2 && /agents\.launchers/.test(r.lines[0]) && x.starts().length === 0)) bad.push(`launcher: ${r.exitCode} ${r.lines[0]}`);
      if (saved === null) rmSync(L.file, { force: true }); else writeFileSync(L.file, saved);
      assert(bad.length === 0, `${L.name} settings: every configured start command, program, environment, prompt mode or other agent is refused with exit 2 before any copy, naming the key (E-27)`, bad.join(' || '));
    }
    // a configured model (and a spend cap) is the only change in the fixed command
    writeFileSync(join(g.kgDir, 'settings.local.json'), JSON.stringify({ pr: { code_validator: { model: 'sonnet' }, runners: { claude: { budget_usd: 2 } } } }));
    r = await x.run();
    const want = [...SEALED_ARGV]; want[want.indexOf('opus')] = 'sonnet'; want[want.length - 1] = '2';
    assert(r.exitCode === 0 && JSON.stringify(x.starts()[0]?.argv) === JSON.stringify(want) && x.verdict().model === 'sonnet', 'a configured model and budget go into the fixed command and nothing else changes (AC-18)', JSON.stringify(x.starts()[0]?.argv));
    // Epic knowle-8n6fcpe: the validator's model is its own block. An empty or non-text model is refused before the copy (E-5); a model Claude does not know is a runner_failed verdict
    const vKept = readFileSync(x.vpath, 'utf-8');
    for (const [v, shownAs] of [['', '""'], [5, '5']] as Array<[unknown, string]>) {
      writeFileSync(join(g.kgDir, 'settings.local.json'), JSON.stringify({ pr: { code_validator: { model: v } } }));
      r = await x.run();
      assert(r.exitCode === 2 && r.lines[0] === `pr.code_validator.model must be a model name, not ${shownAs} (local settings) | fix: kg settings set pr.code_validator.model '"opus"' --local` && x.starts().length === 0 && x.folders().length === 0 && readFileSync(x.vpath, 'utf-8') === vKept, `E-5: a local validator model ${shownAs} is refused before any copy`, r.lines.join('; '));
      rmSync(join(g.kgDir, 'settings.local.json'));
      r = await x.run([answer()], { KG_SETTINGS: JSON.stringify({ pr: { code_validator: { model: v } } }) });
      assert(r.exitCode === 2 && r.lines[0] === `pr.code_validator.model must be a model name, not ${shownAs} (env settings) | fix: remove it from KG_SETTINGS` && x.starts().length === 0 && x.folders().length === 0, `E-5: a KG_SETTINGS validator model ${shownAs} is refused with its own fix`, r.lines.join('; '));
    }
    writeFileSync(join(g.kgDir, 'settings.local.json'), JSON.stringify({ pr: { code_validator: { model: 'claude-no-such-model' } } }));
    r = await x.run([''], { FAKE_RUNNER_EXIT: '1', FAKE_RUNNER_STDERR: 'unrecognized model claude-no-such-model' });
    assert(r.exitCode === 4 && x.verdict().error.code === 'runner_failed' && x.verdict().error.message.includes('unrecognized model claude-no-such-model') && x.verdict().model === 'claude-no-such-model', 'E-5: a model Claude does not know: a runner_failed verdict with its error line, the verdict names the model', r.lines.join('; '));
    // E-6: the old runners.claude.model still picks the validator's model, through the rename
    writeFileSync(join(g.kgDir, 'settings.local.json'), JSON.stringify({ pr: { runners: { claude: { model: 'sonnet' } } } }));
    r = await x.run();
    assert(r.exitCode === 0 && x.verdict().model === 'sonnet' && x.starts()[0]?.argv.includes('sonnet'), 'E-6: an old runners.claude.model "sonnet" starts the validation with --model sonnet', r.lines.join('; '));
    rmSync(join(g.kgDir, 'settings.local.json'));
  } finally {
    g.cleanup();
    if (prevTmp === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = prevTmp;
    rmSync(priv, { recursive: true, force: true });
  }
}

/** The cases of part B that rebuild the repository: a case-only collision, no commit, no repository, a project in a subfolder. */
async function partBRepos(): Promise<void> {
  console.error('\n📋 Part B (repositories): collision, unborn branch, outside a repository, subfolder project');
  const priv = realpathSync(tempDir('kg-sealed-b2tmp-'));
  const prevTmp = process.env.TMPDIR;
  process.env.TMPDIR = priv;
  try { await partBReposIn(); } finally { if (prevTmp === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = prevTmp; rmSync(priv, { recursive: true, force: true }); }
}
async function partBReposIn(): Promise<void> {
  // E-31 / R-22: two tracked paths that differ only in case
  let x = await setup('kg-sealed-b2-');
  try {
    const { g } = x;
    const probe = join(g.repo.tmp, 'Case.probe');
    writeFileSync(probe, 'x');
    const insensitive = existsSync(join(g.repo.tmp, 'case.probe'));
    rmSync(probe);
    const blob = (t: string): string => spawnSync('git', ['-C', g.root, 'hash-object', '-w', '--stdin'], { input: t, encoding: 'utf-8' }).stdout.trim();
    // the HEAD tree plus Foo.ts and foo.ts, built through a temporary index (a case-insensitive work tree cannot hold both)
    const idx = join(g.repo.tmp, 'tmp-index');
    const env = { ...process.env, GIT_INDEX_FILE: idx };
    spawnSync('git', ['-C', g.root, 'read-tree', 'HEAD'], { env });
    spawnSync('git', ['-C', g.root, 'update-index', '--add', '--cacheinfo', `100644,${blob('upper\n')},Foo.ts`], { env });
    spawnSync('git', ['-C', g.root, 'update-index', '--add', '--cacheinfo', `100644,${blob('lower\n')},foo.ts`], { env });
    const t = spawnSync('git', ['-C', g.root, 'write-tree'], { env, encoding: 'utf-8' }).stdout.trim();
    const c = spawnSync('git', ['-C', g.root, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit-tree', t, '-p', 'HEAD', '-m', 'collide'], { encoding: 'utf-8' }).stdout.trim();
    gitc(g.root, 'update-ref', 'HEAD', c);
    gitc(g.root, 'read-tree', c); // the index now holds both; the work tree is updated by hand below
    writeFileSync(join(g.root, 'Foo.ts'), 'upper\n');
    if (!insensitive) writeFileSync(join(g.root, 'foo.ts'), 'lower\n'); else gitc(g.root, 'update-index', '--skip-worktree', 'foo.ts');
    const old = x.hasVerdict() ? readFileSync(x.vpath, 'utf-8') : '';
    const r = await x.run();
    if (insensitive) {
      assert(r.exitCode === 2 && /Foo\.ts/.test(r.lines.join(' ')) && /foo\.ts/.test(r.lines.join(' ')) && x.folders().length === 0 && x.starts().length === 0 && (x.hasVerdict() ? readFileSync(x.vpath, 'utf-8') : '') === old, 'case-insensitive file system: two paths differing only in case stop the run, exit 2, both named, no folder, no verdict (E-31, R-22)', r.lines.join('; '));
    } else {
      const files = x.starts()[0]?.files ?? [];
      assert(r.exitCode === 0 && files.includes('Foo.ts') && files.includes('foo.ts'), 'case-sensitive file system: both files are copied and nothing is refused (R-22)', `${r.exitCode} ${r.lines.join('; ')} ${files.join(',')}`);
    }
  } finally { x.g.cleanup(); }

  // E-22: no commit yet, and a folder outside a repository
  x = await setup('kg-sealed-b3-');
  try {
    const { g } = x;
    gitc(g.root, 'checkout', '-q', '--orphan', 'unborn');
    gitc(g.root, 'rm', '-r', '-q', '--cached', '.');
    const r = await x.run([answer()], {}, { packetId: g.id });
    assert(r.exitCode === 2 && /no commit yet/.test(r.lines.join(' ')) && x.starts().length === 0 && x.folders().length === 0, 'a repository with no commit yet: exit 2 before any copy with a message (E-22)', r.lines.join('; '));
  } finally { x.g.cleanup(); }
  x = await setup('kg-sealed-b4-');
  try {
    const { g } = x;
    rmSync(join(g.root, '.git'), { recursive: true, force: true });
    const r = await x.run();
    assert(r.exitCode === 2 && x.starts().length === 0 && x.folders().length === 0, 'a project folder outside a git repository: exit 2 before any copy (E-22)', r.lines.join('; '));
  } finally { x.g.cleanup(); }

  // E-15: the project is a subfolder of the repository; the copy and the check cover the whole repository
  x = await setup('kg-sealed-b5-');
  try {
    const { g } = x;
    mkdirSync(join(g.root, 'proj'));
    for (const n of readdirSync(g.root)) if (n !== '.git' && n !== 'proj') renameSync(join(g.root, n), join(g.root, 'proj', n));
    writeFileSync(join(g.root, 'outside.txt'), 'at the repository top\n');
    gitc(g.root, 'add', '-A');
    gitc(g.root, 'commit', '-q', '-m', 'move the project into proj/');
    const sub = join(g.root, 'proj');
    const run = (extra: Record<string, string> = {}) => runValidate({ root: sub, packetId: g.id, sessionId: '', userFile: x.userFile, env: { PATH: `${x.bin}:${NODE_PATH}`, FAKE_RUNNER_LOG: x.log, FAKE_RUNNER_ANSWERS: join(g.repo.tmp, 'answers.json'), ...extra } });
    writeFileSync(join(g.repo.tmp, 'answers.json'), JSON.stringify([answer()]));
    let r = await run();
    const st = x.starts()[0];
    assert(r.exitCode === 0 && !!st && st.files.includes('outside.txt') && st.files.includes('proj') && !st.files.includes('lib'), 'a project in a subfolder: the copy is the whole repository, the run works at its top (E-15)', `${r.exitCode} ${r.lines.join('; ')} ${st?.files.join(',')}`);
    writeFileSync(join(g.root, 'outside.txt'), 'edited\n');
    r = await run();
    assert(r.exitCode === 2 && /outside\.txt/.test(r.lines.join(' ')), 'an uncommitted edit outside the project subfolder stops the run (E-15)', r.lines.join('; '));
  } finally { x.g.cleanup(); }
}

async function partC(): Promise<void> {
  console.error('\n📋 Part C: endings and faults (T-3.1)');
  const priv = realpathSync(tempDir('kg-sealed-c-'));
  const prevTmp = process.env.TMPDIR;
  process.env.TMPDIR = priv;
  const x = await setup('kg-sealed-c-');
  const { g } = x;
  const gateIssues = async (): Promise<string[]> => {
    writeFileSync(join(g.kgDir, 'settings.local.json'), JSON.stringify({ pr: { code_validator: { required: true } } }));
    const gate = await runGate({ root: g.root, sessionId: '', userFile: x.userFile, env: {} });
    rmSync(join(g.kgDir, 'settings.local.json'));
    return gate.violations.filter(v => /^V[123]$/.test(v.rule)).map(v => v.rule);
  };
  try {
    // the copy is removed after pass, fail, timeout, runner failure and a malformed answer; the verdicts are as before
    let r = await x.run();
    assert(r.exitCode === 0 && x.verdict().status === 'pass' && x.folders().length === 0, 'pass: the verdict is written and the copy is gone (R-9)', r.lines.join('; '));
    assert((await gateIssues()).length === 0, 'the gate accepts the verdict a pass writes on a clean committed tree (V1-V3)');
    r = await x.run([answer({ rows: [...ALL_ROWS.slice(0, 4), ['[R-5] requirement R-5', 'FAIL', 'no test']] })]);
    assert(r.exitCode === 1 && x.verdict().status === 'fail' && x.folders().length === 0, 'fail: the verdict is written and the copy is gone (R-9)');
    assert((await gateIssues()).includes('V3'), 'the gate refuses the verdict a fail writes (V3)');
    edit(g, '.knowledge-graph/config.json', '{"project_id":"fixture","project_name":"fixture","edited":true}\n');
    r = await x.run();
    assert(r.exitCode === 0 && (await gateIssues()).length === 0, 'a pass written while a tracked .knowledge-graph file has an uncommitted edit is accepted by the gate (R-19)', r.lines.join('; '));
    gitc(g.root, 'checkout', '--', '.knowledge-graph/config.json');
    r = await x.run([''], { FAKE_RUNNER_EXIT: '3', FAKE_RUNNER_STDERR: 'boom' });
    assert(r.exitCode === 4 && x.verdict().status === 'error' && x.verdict().error.code === 'runner_failed' && x.folders().length === 0, 'runner failure (exit 3): an error verdict as today and the copy is gone (E-24, R-9)', r.lines.join('; '));
    r = await x.run(['garbage', 'garbage again']);
    const st = x.starts();
    assert(r.exitCode === 4 && x.verdict().error.code === 'malformed_output' && st.length === 2 && st[0].cwd === st[1].cwd && x.folders().length === 0, 'a malformed answer twice: both starts use the same one copy, removed once at the end, an error verdict as today (E-12)', st.map(s2 => s2.cwd).join(' | '));
    // timeout: the group is stopped and has exited before the folder is removed (the fake runner ignores SIGTERM and logs the folder every tick)
    // The limit is 2 s plus a baseline measured here, not a number of seconds: one ordinary run (the same settings, the runner delay
    // included, an answer at once) holds the copy and check work and the runner's start, so a slow machine only makes the limit longer.
    const b0 = Date.now();
    await x.run();
    const baselineMs = Date.now() - b0;
    const limitMs = 2000 + baselineMs;
    const runnerDelayMs = Number(process.env.KG_TEST_RUNNER_DELAY_MS) || 0;
    assert(baselineMs >= runnerDelayMs, 'the fake runner waited its runner delay before it answered (a lower bound: the delay was really applied)', `${baselineMs} ms for a delay of ${runnerDelayMs} ms`);
    console.error(`  timeout case: runner delay ${runnerDelayMs} ms, baseline ${baselineMs} ms, limit ${limitMs} ms`);
    writeFileSync(join(g.kgDir, 'settings.local.json'), JSON.stringify({ pr: { code_validator: { timeout_seconds: limitMs / 1000 } } }));
    const t0 = Date.now();
    r = await x.run([answer()], { FAKE_RUNNER_IGNORE_TERM: '1' });
    rmSync(join(g.kgDir, 'settings.local.json'));
    const ticks = readFileSync(x.log, 'utf-8').split('\n').filter(l => l.includes('"tick"')).map(l => JSON.parse(l));
    const pid = x.starts()[0]?.pid;
    let alive = true; try { process.kill(pid, 0); } catch { alive = false; }
    assert(r.exitCode === 4 && x.verdict().error.code === 'runner_timeout' && ticks.length > 0 && ticks.every(t => t.folder_exists === true) && !alive && x.folders().length === 0 && Date.now() - t0 >= limitMs + 4500, 'timeout: runner_timeout as before; the folder existed at every tick of a runner that ignored SIGTERM; its pid is gone before the folder is removed (E-11)', `${r.exitCode} ticks=${ticks.length} alive=${alive} ${Date.now() - t0}ms`);

    // a copy that cannot be written: exit 2, the system's reason, Claude not started, no verdict, no folder
    const vBefore = readFileSync(x.vpath, 'utf-8');
    let n = 0;
    r = await x.run([answer()], {}, { copyHooks: { beforeFile: () => { if (++n === 3) throw new Error('ENOSPC: no space left on device'); } } });
    assert(r.exitCode === 2 && r.lines[0] === 'could not write the sealed copy: ENOSPC: no space left on device' && x.starts().length === 0 && x.folders().length === 0 && readFileSync(x.vpath, 'utf-8') === vBefore, 'a fault on the 3rd file: exit 2 with "could not write the sealed copy: <error>", no start, no folder, the old verdict untouched (E-7, R-11)', r.lines.join('; '));
    const ro = join(priv, 'ro');
    mkdirSync(ro);
    chmodSync(ro, 0o555);
    process.env.TMPDIR = ro;
    r = await x.run();
    process.env.TMPDIR = priv;
    chmodSync(ro, 0o755);
    assert(r.exitCode === 2 && /^could not write the sealed copy: /.test(r.lines[0]) && x.starts().length === 0 && readdirSync(ro).length === 0 && readFileSync(x.vpath, 'utf-8') === vBefore, 'a read-only TMPDIR: exit 2 before Claude starts, no folder, no verdict (E-8)', r.lines.join('; '));

    // E-14: after a stop the old verdict is the old file, and the gate still fails it as not current
    await x.run(); // a pass: verdict.json and VALIDATION.md for the current commit
    const vPass = readFileSync(x.vpath, 'utf-8');
    edit(g, 'lib/export.dart', 'void exportInvoices() { /* v2 */ }\n');
    gitc(g.root, 'commit', '-q', '-am', 'a later change');
    r = await x.run([answer()], {}, { copyHooks: { beforeFile: () => { throw new Error('stop'); } } });
    assert(r.exitCode === 2 && readFileSync(x.vpath, 'utf-8') === vPass, 'a setup stop leaves the old verdict.json as it was (E-14)');
    assert((await gateIssues()).includes('V2'), 'the gate fails that old verdict as not current (V2) (E-14)');
  } finally {
    // the read-only folder exists only when the part got that far: a missing one must not replace the error that stopped it
    if (existsSync(join(priv, 'ro'))) chmodSync(join(priv, 'ro'), 0o755);
    g.cleanup();
    if (prevTmp === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = prevTmp;
    rmSync(priv, { recursive: true, force: true });
  }
}

interface Child { proc: ReturnType<typeof spawn>; exit: Promise<{ code: number | null; signal: string | null; out: string }> }

async function partD(): Promise<void> {
  console.error('\n📋 Part D: signals and concurrency (T-3.2)');
  const priv = realpathSync(tempDir('kg-sealed-d-'));
  const prevTmp = process.env.TMPDIR;
  process.env.TMPDIR = priv;
  const x = await setup('kg-sealed-d-');
  const { g } = x;
  const sleep = (ms: number): Promise<void> => new Promise(r => setTimeout(r, ms));
  // A wait ends on its condition or on the end of a process that should cause it, never on a fixed time (timed-tests-2 R-4):
  // it prints what it waits for first, so a run stopped here ends with that line; once a child has exited it checks the
  // condition one more time (the awaited line may have been written just before the exit) and then fails with the child's output.
  const until = async (f: () => boolean, what: string, ...kids: Child[]): Promise<void> => {
    console.error(`    waiting for ${what}`);
    const ended: Array<{ code: number | null; signal: string | null; out: string }> = [];
    for (const k of kids) void k.exit.then(e => { ended.push(e); });
    while (!f()) {
      if (ended.length > 0) {
        if (f()) return;
        const e = ended[0];
        throw new Error(`kg exited before ${what}: exit ${e.code}${e.signal ? ` (${e.signal})` : ''}\n${e.out.split('\n').slice(-20).join('\n')}`);
      }
      await sleep(20);
    }
  };
  const watch = (proc: ReturnType<typeof spawn>): Child => {
    let out = '';
    proc.stdout?.on('data', (c: Buffer) => { out += c.toString(); });
    proc.stderr?.on('data', (c: Buffer) => { out += c.toString(); });
    return { proc, exit: new Promise(res => proc.on('close', (code, signal) => res({ code, signal, out }))) };
  };
  const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };
  const start = (extra: Record<string, string>, o: { harness?: boolean } = {}): Child => {
    const env = { ...g.env, PATH: `${x.bin}:${NODE_PATH}`, TMPDIR: priv, FAKE_RUNNER_ANSWERS: join(g.repo.tmp, 'answers.json'), ...(o.harness ? { HARNESS_ROOT: g.root, HARNESS_USER_FILE: x.userFile } : {}), ...extra };
    // node itself, not the tsx wrapper: a signal must reach kg directly, and the exit code seen is kg's own
    const proc = spawn(process.execPath, ['--import', pathToFileURL(join(REPO, 'node_modules', 'tsx', 'dist', 'esm', 'index.mjs')).href, ...(o.harness ? [join(REPO, 'scripts', 'fixtures', 'validate-harness.ts')] : [CLI, 'pr', 'validate'])], { cwd: g.root, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    return watch(proc);
  };
  const logLines = (log: string): Array<Record<string, any>> => (existsSync(log) ? readFileSync(log, 'utf-8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : []);
  const folders = (): string[] => readdirSync(priv).filter(n => n.startsWith('kg-validate-'));
  try {
    // E-6: the process exits before the awaited line: one more check, then a failure at once that names the exit and carries its output
    {
      const c = watch(spawn(process.execPath, ['-e', 'console.log("last words"); process.exit(3)'], { stdio: ['ignore', 'pipe', 'pipe'] }));
      let msg = '';
      try { await until(() => false, 'a line that never comes', c); } catch (e) { msg = (e as Error).message; }
      assert(msg.startsWith('kg exited before a line that never comes: exit 3') && msg.includes('last words'), 'a wait whose process exits first fails at once with its exit code and output (E-6)', msg);
    }
    // E-7: the awaited line and the exit both come before a poll: the wait succeeds
    {
      const mark = join(g.repo.tmp, 'e7.log');
      const c = watch(spawn(process.execPath, ['-e', `require('fs').writeFileSync(${JSON.stringify(mark)}, 'x')`], { stdio: ['ignore', 'pipe', 'pipe'] }));
      await c.exit;
      let ok = true;
      try { await until(() => existsSync(mark), 'a line written just before the exit', c); } catch { ok = false; }
      assert(ok, 'a wait whose line and exit both came before the poll succeeds (E-7)');
    }
    writeFileSync(join(g.repo.tmp, 'answers.json'), JSON.stringify([answer()]));
    let r = await x.run();
    assert(r.exitCode === 0, 'setup: a first validation wrote a verdict');
    const old = readFileSync(x.vpath, 'utf-8');
    const oldV = readFileSync(join(g.dir, 'VALIDATION.md'), 'utf-8');
    const unchanged = (): boolean => readFileSync(x.vpath, 'utf-8') === old && readFileSync(join(g.dir, 'VALIDATION.md'), 'utf-8') === oldV;

    // E-9 and the SIGHUP twin: a signal while the runner is held: its pid is gone before the folder is, exit 130, no verdict
    for (const sig of ['SIGINT', 'SIGHUP'] as const) {
      const log = join(g.repo.tmp, `d-${sig}.log`);
      const gate = join(g.repo.tmp, `gate-${sig}`);
      rmSync(log, { force: true });
      const c = start({ FAKE_RUNNER_LOG: log, FAKE_RUNNER_GATE: gate });
      await until(() => logLines(log).some(l => 'pid' in l), 'the runner to start', c);
      const pid = logLines(log)[0].pid as number;
      const folder = logLines(log)[0].cwd as string;
      assert(existsSync(folder) && folders().length === 1, `${sig}: the copy exists while the runner is held`);
      process.kill(c.proc.pid as number, sig);
      let wrong = 0;
      let samples = 0;
      const done = { v: false };
      void c.exit.then(() => { done.v = true; });
      while (!done.v) { samples++; if (!existsSync(folder) && alive(pid)) wrong++; await sleep(5); }
      const e = await c.exit;
      assert(e.code === 130 && /interrupted/.test(e.out) && !alive(pid) && !existsSync(folder) && folders().length === 0 && unchanged(), `${sig}: exit 130, one "interrupted" line, the runner's pid and the folder gone, the old verdict untouched (E-9)`, `${e.code} ${e.signal} ${e.out.slice(-300)}`);
      assert(wrong === 0, `${sig}: the runner was never alive after its folder was removed (${samples} samples)`);
    }

    // E-18 and E-28: SIGINT to the whole foreground group; the runner (own group) ignores SIGTERM and logs its folder at every tick
    {
      const log = join(g.repo.tmp, 'd-term.log');
      rmSync(log, { force: true });
      const c = start({ FAKE_RUNNER_LOG: log, FAKE_RUNNER_IGNORE_TERM: '1' });
      await until(() => logLines(log).filter(l => 'tick' in l).length >= 2, 'two ticks', c);
      const pid = logLines(log)[0].pid as number;
      const pgidOf = (p: number): number => Number(spawnSync('ps', ['-o', 'pgid=', '-p', String(p)], { encoding: 'utf-8' }).stdout.trim());
      assert(pgidOf(pid) === pid && pgidOf(pid) !== (c.proc.pid as number), "the runner leads its own process group, different from kg's (E-28)", `${pgidOf(pid)} ${pid} ${c.proc.pid}`);
      const t0 = Date.now();
      process.kill(-(c.proc.pid as number), 'SIGINT');
      await sleep(1500);
      assert(alive(pid) && existsSync(logLines(log)[0].cwd), 'a runner that ignores SIGTERM is still alive and its folder still exists 1.5 s after the signal (E-18)');
      const e = await c.exit;
      const ticks = logLines(log).filter(l => 'tick' in l);
      assert(e.code === 130 && !alive(pid) && folders().length === 0 && Date.now() - t0 >= 4500 && ticks.every(t => t.folder_exists === true) && unchanged(), 'SIGKILL lands about 5 s later; the folder existed at every tick; the pid is gone before the folder; exit 130, no verdict, no error verdict (E-18, E-28)', `${e.code} ${Date.now() - t0}ms ${e.out.slice(-200)}`);
    }

    // E-10: SIGTERM during a slowed copy removes the partial folder; the runner never starts
    {
      const log = join(g.repo.tmp, 'd-copy.log');
      rmSync(log, { force: true });
      const c = start({ FAKE_RUNNER_LOG: log, HARNESS_COPY_DELAY_MS: '150' }, { harness: true });
      await until(() => folders().length === 1 && readdirSync(join(priv, folders()[0])).length > 0, 'the copy to begin', c);
      process.kill(c.proc.pid as number, 'SIGTERM');
      const e = await c.exit;
      assert(e.code === 130 && /interrupted/.test(e.out) && folders().length === 0 && logLines(log).length === 0 && unchanged(), 'SIGTERM during the copy: the partial folder is removed, the runner never starts, exit 130 (E-10)', `${e.code} ${e.out.slice(-300)}`);
    }

    // E-32: SIGINT arrives right after the runner returned its answer: no verdict is written
    {
      const log = join(g.repo.tmp, 'd-late.log');
      rmSync(log, { force: true });
      const c = start({ FAKE_RUNNER_LOG: log, FAKE_RUNNER_SIGNAL_PARENT: 'SIGINT' });
      const e = await c.exit;
      assert(e.code === 130 && folders().length === 0 && unchanged(), 'a SIGINT right after the answer: no verdict is written, the folder is gone, exit 130 (E-32)', `${e.code} ${e.out.slice(-300)}`);
    }

    // R-13 / E-16: two runs at once hold two folders and each removes its own; a leftover folder of another run is untouched
    {
      mkdirSync(join(priv, 'kg-validate-old'));
      writeFileSync(join(priv, 'kg-validate-old', 'keep.txt'), 'leftover');
      const logs = [join(g.repo.tmp, 'd-p1.log'), join(g.repo.tmp, 'd-p2.log')];
      const gates = [join(g.repo.tmp, 'gate-p1'), join(g.repo.tmp, 'gate-p2')];
      for (const f of [...logs, ...gates]) rmSync(f, { force: true });
      const cs = [0, 1].map(i => start({ FAKE_RUNNER_LOG: logs[i], FAKE_RUNNER_GATE: gates[i] }));
      await until(() => logLines(logs[0]).some(l => 'pid' in l) && logLines(logs[1]).some(l => 'pid' in l), 'both runners to start', ...cs);
      const [f1, f2] = [logLines(logs[0])[0].cwd as string, logLines(logs[1])[0].cwd as string];
      assert(f1 !== f2 && existsSync(f1) && existsSync(f2) && folders().length === 3, 'two validations at once hold two different folders (R-13)', `${f1} ${f2}`);
      writeFileSync(gates[0], '');
      const e1 = await cs[0].exit;
      assert(e1.code === 0 && !existsSync(f1) && existsSync(f2), 'after the first ends, its folder is gone and the second one still exists (R-13)', `${e1.code} ${e1.out.slice(-200)}`);
      writeFileSync(gates[1], '');
      const e2 = await cs[1].exit;
      assert(e2.code === 0 && !existsSync(f2) && folders().join() === 'kg-validate-old' && readFileSync(join(priv, 'kg-validate-old', 'keep.txt'), 'utf-8') === 'leftover', 'then both are gone and the leftover kg-validate-old of another run is untouched (R-13, E-16)', `${e2.code} ${e2.out.slice(-200)}`);
    }
  } finally {
    g.cleanup();
    if (prevTmp === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = prevTmp;
    rmSync(priv, { recursive: true, force: true });
  }
}

/** Part F (evidence-flow): the proof logs and attached files reach the working folder of the runner, checked by hash. */
async function partF(): Promise<void> {
  console.error('\n📋 Part F: the proof files in the copy (evidence-flow)');
  const priv = realpathSync(tempDir('kg-sealed-f-'));
  const prevTmp = process.env.TMPDIR;
  process.env.TMPDIR = priv;
  const x = await setup('kg-sealed-f-');
  const { g } = x;
  const sha = (p: string): string => createHash('sha256').update(readFileSync(p)).digest('hex');
  const packetOf = (): string => join(g.repo.tmp, `packet-seen-${Math.random().toString(36).slice(2)}`);
  const attach = (name: string, bytes: Buffer, steps: string): RunRecord => {
    const dir = mkdtempSync(join(g.repo.tmp, 'src-'));
    writeFileSync(join(dir, name), bytes);
    return attachFile({ root: g.root, packetDir: g.dir, packet: readPacket(g.dir), remote: 'origin', rows: ['EV-2'], source: join(dir, name), steps, by: 'Kiet' });
  };
  try {
    // E-1: a red run and a green run of the same command; E-5: two screen.png with different bytes; the first is binary
    await g.capture(['EV-1'], ['false'], true);
    await g.capture(['EV-1'], ['true'], true);
    const pngA = attach('screen.png', Buffer.from(Array.from({ length: 256 }, (_, i) => i)), 'Open page A');
    const pngB = attach('screen.png', Buffer.from('second screen, other bytes'), 'Open page B');
    const retired = loadLedger(g.dir).records.find(r => r.kind === 'run')!;
    retireRecord(g.dir, retired.id, 'ran on the old tree', 'Kiet');
    const live = loadLedger(g.dir).records;
    const runs = live.filter(r => r.kind === 'run');
    let out = packetOf(); let promptOut = `${out}.md`;
    let r = await x.run([answer()], { FAKE_RUNNER_PACKET_OUT: out, FAKE_RUNNER_PROMPT_OUT: promptOut });
    let prompt = existsSync(promptOut) ? readFileSync(promptOut, 'utf-8') : '';
    assert(r.exitCode === 0 && existsSync(join(out, 'runs')), 'R-1: the runner finds .knowledge-graph/packet/runs in its working folder', r.lines.join('; '));
    const copiedLogs = existsSync(join(out, 'runs')) ? readdirSync(join(out, 'runs')).sort() : [];
    assert(JSON.stringify(copiedLogs) === JSON.stringify(runs.map(x2 => `${x2.id}.log`).sort()), 'R-1, E-2: every live run log is copied under its own name; the retired run is not', copiedLogs.join(','));
    assert(runs.every(x2 => existsSync(join(out, 'runs', `${x2.id}.log`)) && sha(join(out, 'runs', `${x2.id}.log`)) === x2.output_sha256), 'R-1: each copied log has the sha256 of its record (E-1: the red run and the green run both)');
    assert(!prompt.split('\n').some(l => l.startsWith(`  - ${retired.id} `)), 'E-2: a retired run has no line in the question');
    assert(JSON.stringify(readdirSync(out).sort()) === JSON.stringify(['evidence', 'runs']), 'R-1: the packet folder of the copy holds only runs and evidence', readdirSync(out).join(','));
    const evNames = existsSync(join(out, 'evidence')) ? readdirSync(join(out, 'evidence')).sort() : [];
    assert(evNames.length === 2 && pngA.file_name !== pngB.file_name && [pngA, pngB].every(p => sha(join(out, p.file_name!)) === p.file_sha256), 'R-1, E-5: two screen.png files with different bytes are two copies, byte for byte, binary included', evNames.join(','));
    for (const rec of runs) assert(prompt.split('\n').some(l => l.startsWith(`  - ${rec.id} `) && l.endsWith(`, log: .knowledge-graph/packet/runs/${rec.id}.log`)), `R-2: the question names the copy of run ${rec.id}`);
    for (const rec of [pngA, pngB]) assert(prompt.split('\n').some(l => l.startsWith(`  - ${rec.id} `) && l.endsWith(`, file: .knowledge-graph/packet/${rec.file_name}`)), `R-2: the question names the copy of ${rec.file_name}`);
    assert(x.folders().length === 0, 'the copy, proof files included, is removed after the run');

    // E-3: a file edited by hand after it was attached; E-4: a log deleted; the validation still runs on
    const gone = runs[0];
    rmSync(join(g.dir, 'runs', `${gone.id}.log`));
    writeFileSync(join(g.dir, pngB.file_name!), 'edited by hand');
    out = packetOf(); promptOut = `${out}.md`;
    r = await x.run([answer()], { FAKE_RUNNER_PACKET_OUT: out, FAKE_RUNNER_PROMPT_OUT: promptOut });
    prompt = readFileSync(promptOut, 'utf-8');
    assert(r.exitCode === 0 && x.hasVerdict(), 'R-4, E-4: a missing log does not stop the validation; the verdict is written', r.lines.join('; '));
    assert(!existsSync(join(out, 'runs', `${gone.id}.log`)) && prompt.split('\n').some(l => l.startsWith(`  - ${gone.id} `) && l.endsWith(', not copied: missing')), 'R-4, E-4: the missing log has no copy and its line ends not copied: missing');
    assert(!existsSync(join(out, pngB.file_name!)) && prompt.split('\n').some(l => l.startsWith(`  - ${pngB.id} `) && l.endsWith(', not copied: changed after it was recorded')), 'R-3, E-3: the edited file has no copy and its line ends not copied: changed after it was recorded');
    assert(existsSync(join(out, pngA.file_name!)), 'R-1: the untouched file is still copied');

    // E-6: a file that changes while the copy step runs
    writeFileSync(join(g.dir, pngB.file_name!), Buffer.from('second screen, other bytes')); // restore: its hash matches the record again
    out = packetOf(); promptOut = `${out}.md`;
    r = await x.run([answer()], { FAKE_RUNNER_PACKET_OUT: out, FAKE_RUNNER_PROMPT_OUT: promptOut }, { copyHooks: { beforeFile: (p: string) => { if (p.endsWith(basename(pngA.file_name!))) writeFileSync(join(g.dir, pngA.file_name!), 'changed during the copy'); } } });
    prompt = readFileSync(promptOut, 'utf-8');
    assert(r.exitCode === 0 && !existsSync(join(out, pngA.file_name!)) && prompt.split('\n').some(l => l.startsWith(`  - ${pngA.id} `) && l.endsWith(', not copied: changed after it was recorded')), 'R-3, E-6: a file changed during the copy step has its copy removed and its line says changed after it was recorded', r.lines.join('; '));
    assert(existsSync(join(out, pngB.file_name!)), 'R-1: the file restored to its recorded bytes is copied');
  } finally { process.env.TMPDIR = prevTmp === undefined ? '' : prevTmp; if (prevTmp === undefined) delete process.env.TMPDIR; g.cleanup(); rmSync(priv, { recursive: true, force: true }); }
}

function partE(): void {
  console.error('\n📋 Part E: the docs and the test seams (T-5.1)');
  const rule = readFileSync(join(REPO, '.claude', 'rules', 'pr-flow.md'), 'utf-8');
  for (const phrase of ['sealed copy', 'commit or drop the uncommitted edits first', 'kg-validate-', '--setting-sources', 'exit 2', '130', 'CLAUDE_CODE_DISABLE_AUTO_MEMORY']) {
    assert(rule.includes(phrase), `.claude/rules/pr-flow.md holds "${phrase}" (R-15)`);
  }
  // R-25: the seams are reachable from code only
  const dir = join(REPO, 'src');
  const files: string[] = [];
  const walkSrc = (d: string): void => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) walkSrc(p); else if (e.name.endsWith('.ts')) files.push(p); } };
  walkSrc(dir);
  const seam = /copyHooks|beforeFile|\bwrite\s*:/;
  const outside = files.filter(f => !/src\/pr\/(validate|sealed-copy)\.ts$/.test(f) && seam.test(readFileSync(f, 'utf-8')) && /copyHooks|beforeFile/.test(readFileSync(f, 'utf-8')));
  assert(outside.length === 0, 'copyHooks and beforeFile appear in no file of src/ except validate.ts and sealed-copy.ts (R-25)', outside.join(', '));
  const wired = ['validate.ts', 'sealed-copy.ts'].flatMap(n => readFileSync(join(dir, 'pr', n), 'utf-8').split('\n').filter(l => /copyHooks|beforeFile|\bwrite\s*:/.test(l) && /process\.env|parseFlags|getSetting|argv/.test(l)));
  assert(wired.length === 0, 'no line of validate.ts or sealed-copy.ts that names a seam also reads the environment, the command line or a setting (R-25)', wired.join(' | '));
  const cli = readFileSync(join(dir, 'pr', 'cli.ts'), 'utf-8');
  assert(!/copyHooks|beforeFile/.test(cli), 'the command-line parser does not mention a seam (R-25)');
}

console.error(`test pid ${process.pid}`); // the process a run stopped during a wait is killed by (timed-tests-2 EV-16)
const only = process.argv[2];
(async () => {
  if (!only || only === 'A') await partA();
  if (!only || only === 'B') { await partB(); await partBRepos(); }
  if (!only || only === 'C') await partC();
  if (!only || only === 'D') await partD();
  if (!only || only === 'E') partE();
  if (!only || only === 'F') await partF();
})().catch(e => { console.error(e); failed++; }).finally(() => {
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
});
