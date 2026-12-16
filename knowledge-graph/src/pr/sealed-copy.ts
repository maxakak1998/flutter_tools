/**
 * The sealed copy of `kg pr validate` (Epic knowle-um4mc6z): the files of ONE commit, written from git's own object
 * store into a new `kg-validate-<random>` folder in the system's temporary folder. The developer's folder is never
 * read, so an ignored or untracked file cannot reach the validator, and each file is byte for byte the committed blob.
 * Also the clean-tree check that runs before any copy. Prints nothing.
 */
import { spawn, spawnSync } from 'child_process';
import { createHash } from 'crypto';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import { gitBin } from '../git-bin.js';

/** Path segments (a folder or a file name) the copy leaves out at every depth, compared without regard to case. */
export const LEAVE_OUT = ['.git', '.knowledge-graph', '.claude', '.mcp.json', 'CLAUDE.md', 'CLAUDE.local.md'];
const LEAVE_OUT_LOWER = new Set(LEAVE_OUT.map(s => s.toLowerCase()));

export const isLeftOut = (path: string): boolean => path.split('/').some(s => LEAVE_OUT_LOWER.has(s.toLowerCase()));

/** A setup failure of the copy; the message is what the command prints after "could not write the sealed copy: ". */
export class SealedCopyError extends Error {}

/** A stop signal reached the command while the copy was being written. */
export class InterruptedError extends Error { constructor() { super('interrupted'); } }

/** Tracked files with an uncommitted edit; the message is the one line the command prints. */
export class DirtyTreeError extends Error {
  constructor(public files: string[]) {
    super(`commit or drop the uncommitted edits first: ${files.slice(0, 10).join(', ')}${files.length > 10 ? `, and ${files.length - 10} more` : ''}`);
  }
}

function gitRun(root: string, args: string[]): { status: number; stdout: Buffer; stderr: string } {
  const r = spawnSync(gitBin(), ['-C', root, ...args], { maxBuffer: 1 << 30 });
  return { status: r.status ?? 1, stdout: r.stdout ?? Buffer.alloc(0), stderr: (r.stderr ?? Buffer.alloc(0)).toString('utf-8').trim() };
}

/** The top of the repository `root` lives in; a SealedCopyError when it is not inside one. */
export function repoTop(root: string): string {
  const r = gitRun(root, ['rev-parse', '--show-toplevel']);
  if (r.status !== 0) throw new SealedCopyError(`${root} is not inside a git repository`);
  return r.stdout.toString('utf-8').trim();
}

/** The commit `HEAD` names, read fresh from git; a SealedCopyError for an unborn branch or a folder outside a repository. */
export function readHead(root: string): string {
  const top = repoTop(root);
  const r = gitRun(top, ['rev-parse', '--verify', '-q', 'HEAD^{commit}']);
  if (r.status !== 0) throw new SealedCopyError('the repository has no commit yet | fix: commit the change first');
  return r.stdout.toString('utf-8').trim();
}

/**
 * Throws DirtyTreeError when any tracked file of the whole repository has an uncommitted edit (modified, staged,
 * deleted or renamed). Untracked files do not count, and neither does any path inside a `.knowledge-graph` folder at
 * any depth: the KG rewrites its tracked sync files all the time and the copy leaves that folder out.
 */
export function assertCleanTracked(root: string): void {
  const top = repoTop(root);
  const r = gitRun(top, ['status', '--porcelain', '-z', '--untracked-files=no', '--', '.', ':(exclude,glob)**/.knowledge-graph/**']);
  if (r.status !== 0) throw new SealedCopyError(`git status failed: ${r.stderr}`);
  const tokens = r.stdout.toString('utf-8').split('\0').filter(Boolean);
  const files: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const code = tokens[i].slice(0, 2);
    files.push(tokens[i].slice(3));
    if (code.includes('R') || code.includes('C')) files.push(tokens[++i]); // `XY new\0old`: the old name follows
  }
  if (files.length) throw new DirtyTreeError([...new Set(files)]);
}

export interface TreeEntry { mode: string; sha: string; path: string }

/** The commit's whole tree from the repository top (`-r -z --full-tree`); submodule entries (160000) are not in it. */
export function listTree(root: string, commit: string): TreeEntry[] {
  const r = gitRun(root, ['ls-tree', '-r', '-z', '--full-tree', commit]);
  if (r.status !== 0) throw new SealedCopyError(`git ls-tree ${commit} failed: ${r.stderr}`);
  return r.stdout.toString('utf-8').split('\0').filter(Boolean).map(l => {
    const tab = l.indexOf('\t');
    const [mode, , sha] = l.slice(0, tab).split(' ');
    return { mode, sha, path: l.slice(tab + 1) };
  }).filter(e => e.mode !== '160000');
}

/** The bytes of `shas`, in order, from one `git cat-file --batch`; one buffer at a time so a large tree is never held whole. */
async function* blobs(root: string, shas: string[]): AsyncGenerator<Buffer> {
  const child = spawn(gitBin(), ['-C', root, 'cat-file', '--batch'], { stdio: ['pipe', 'pipe', 'pipe'] });
  let errText = '';
  child.stderr.on('data', (c: Buffer) => { errText += c.toString('utf-8'); });
  child.stdin.on('error', () => { /* the reader below reports a failed git */ });
  child.stdin.end(`${shas.join('\n')}\n`);
  let buf = Buffer.alloc(0);
  const it = child.stdout[Symbol.asyncIterator]() as AsyncIterator<Buffer>;
  const fill = async (n: number): Promise<void> => {
    while (buf.length < n) {
      const { value, done } = await it.next();
      if (done) throw new SealedCopyError(`git cat-file ended early: ${errText.trim() || 'no output'}`);
      buf = Buffer.concat([buf, value]);
    }
  };
  try {
    for (const sha of shas) {
      let nl: number;
      while ((nl = buf.indexOf(0x0a)) < 0) await fill(buf.length + 1);
      const head = buf.subarray(0, nl).toString('utf-8');
      const m = /^[0-9a-f]+ blob (\d+)$/.exec(head);
      if (!m) throw new SealedCopyError(`git cat-file gave "${head}" for ${sha}`);
      const size = Number(m[1]);
      await fill(nl + 1 + size + 1);
      yield buf.subarray(nl + 1, nl + 1 + size);
      buf = buf.subarray(nl + 1 + size + 1);
    }
  } finally {
    child.stdout.destroy();
    child.kill();
  }
}

/** The name git gives a blob: hash of `blob <size>\0<bytes>`, SHA-1, or SHA-256 for a repository of that format. */
function blobHash(data: Buffer, hexLength: number): string {
  return createHash(hexLength === 64 ? 'sha256' : 'sha1').update(`blob ${data.length}\0`).update(data).digest('hex');
}

/** `wx`: an exclusive create, so on a case-insensitive file system a second path that differs only in case fails with EEXIST. */
const defaultWrite = async (path: string, data: Buffer, mode: number): Promise<void> => { writeFileSync(path, data, { flag: 'wx', mode }); };

export interface SealedCopyOptions {
  /** Test seam (fault injection); not reachable from the command line or the environment (R-25). */
  write?: (path: string, data: Buffer, mode: number) => Promise<void> | void;
  /** Test seam (delay): called with each committed path before it is written. */
  beforeFile?: (path: string) => Promise<void> | void;
  /** A signal handler's flag: checked between files; a partial copy is removed and InterruptedError thrown. */
  signal?: AbortSignal;
}
export interface SealedCopy { dir: string; files: string[] }

/**
 * Write the whole tree of `commit` (minus the leave-out names) into a new folder. A symbolic link (120000) becomes a
 * plain file holding its target text; the executable bit is kept. Control goes back to the event loop between files,
 * and any error removes the folder and rethrows.
 */
export async function makeSealedCopy(root: string, commit: string, o: SealedCopyOptions = {}): Promise<SealedCopy> {
  const top = repoTop(root);
  const entries = listTree(top, commit).filter(e => !isLeftOut(e.path));
  const dir = mkdtempSync(join(tmpdir(), 'kg-validate-'));
  const write = o.write ?? defaultWrite;
  const written = new Map<string, string>(); // lower-case path -> path, to name both sides of a case-only collision
  const files: string[] = [];
  try {
    let i = 0;
    for await (const data of blobs(top, entries.map(e => e.sha))) {
      const e = entries[i++];
      await new Promise<void>(r => setImmediate(r)); // control goes back to the event loop, so a signal handler can run
      if (o.signal?.aborted) throw new InterruptedError();
      if (o.beforeFile) await o.beforeFile(e.path);
      const target = join(dir, e.path);
      mkdirSync(dirname(target), { recursive: true });
      try { await write(target, data, e.mode === '100755' ? 0o755 : 0o644); }
      catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'EEXIST') throw new SealedCopyError(`two tracked paths differ only in case: ${written.get(e.path.toLowerCase()) ?? '(an earlier path)'} and ${e.path}`);
        throw err;
      }
      if (e.mode === '100755') chmodSync(target, 0o755);
      written.set(e.path.toLowerCase(), e.path);
      files.push(e.path);
      if (blobHash(readFileSync(target), e.sha.length) !== e.sha) throw new SealedCopyError(`${e.path} does not match its committed blob`);
    }
    return { dir, files };
  } catch (err) {
    rmSync(dir, { recursive: true, force: true });
    throw err;
  }
}

export function removeSealedCopy(dir: string): void { rmSync(dir, { recursive: true, force: true }); }
