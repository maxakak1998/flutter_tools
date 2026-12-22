/**
 * Local git reads of KG links (links spec 4.1, 9; D12: never a git host). Argument arrays, no shell,
 * a timeout per call. Called by the CLI and the MCP client, never inside a daemon handler (links 7.3).
 * Prints nothing.
 */
import { spawnSync } from 'child_process';
import { gitBin } from '../git-bin.js';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';

export interface GitRun { ok: boolean; stdout: string; stderr: string; timedOut: boolean }

/** Every local ref (links 4.1: `--branches --remotes --tags`). */
export const ALL_REFS = ['--branches', '--remotes', '--tags'];

export function runGit(root: string, args: string[], timeoutMs = 30_000, input?: string): GitRun {
  const r = spawnSync(gitBin(), ['-C', root, '-c', 'core.quotepath=off', ...args], {
    encoding: 'utf-8', input, timeout: Math.max(1, Math.floor(timeoutMs)), maxBuffer: 512 * 1024 * 1024,
  });
  const timedOut = (r.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT';
  return { ok: r.status === 0 && !r.error, stdout: r.stdout ?? '', stderr: r.stderr ?? '', timedOut };
}

/**
 * Time left until `deadline` (epoch ms), at least 1 ms; undefined when there is no deadline (runGit's own default).
 * A helper that takes a deadline calls this before every git call, so one budget covers a whole sequence of calls.
 */
export const timeLeft = (deadline?: number): number | undefined => (deadline ? Math.max(1, deadline - Date.now()) : undefined);
const pastDeadline = (deadline?: number): boolean => !!deadline && Date.now() >= deadline;

/**
 * `runGit` that is not started at all once `deadline` has passed (it answers `timedOut`), else runs with the time left.
 * `timeLeft` alone would start a git with a 1 ms limit, a process spent for nothing (hook-time R-16).
 */
export function runGitBefore(root: string, args: string[], deadline?: number, input?: string): GitRun {
  if (pastDeadline(deadline)) return { ok: false, stdout: '', stderr: '', timedOut: true };
  return runGit(root, args, timeLeft(deadline), input);
}

/**
 * What one hook run asks git about the repository, answered once: `ok` is false when there is no repository (or git timed
 * out); `shallow` and `prefix` (the project folder's path from the repository top, '' or ending in `/`) come from the same
 * `rev-parse`; `missing` holds the `missing` lines of links 9.
 */
export interface RepoAnswer { ok: boolean; shallow: boolean; prefix: string; missing: string[]; /** git failed for a reason other than "not a repository" (the edit hook says `git failed`) */ broke?: boolean }

/** The work-tree, shallow and prefix questions in ONE git program (links 9); a shallow clone adds one call for its oldest date. */
export function repoAnswer(root: string, deadline?: number): RepoAnswer {
  const r = runGitBefore(root, ['rev-parse', '--is-inside-work-tree', '--is-shallow-repository', '--show-prefix'], deadline);
  if (r.timedOut) return { ok: false, shallow: false, prefix: '', missing: ['code: git timed out'] };
  const [inside = '', shallow = '', prefix = ''] = r.stdout.split('\n').map(l => l.trim());
  if (!r.ok || inside !== 'true') return { ok: false, shallow: false, prefix: '', missing: ['code: not a git repository'], broke: !r.ok && !/not a git repository/i.test(r.stderr) };
  return repoAnswerFrom({ inside, shallow, prefix }, root, deadline);
}

/** The answer for the three `rev-parse` lines a caller already holds (the shell hook's listing call); a shallow clone adds the oldest-date call. */
export function repoAnswerFrom(l: { inside: string; shallow: string; prefix: string }, root: string, deadline?: number): RepoAnswer {
  if (l.inside !== 'true') return { ok: false, shallow: false, prefix: '', missing: ['code: not a git repository'] };
  if (l.shallow !== 'true') return { ok: true, shallow: false, prefix: l.prefix, missing: [] };
  const oldest = runGitBefore(root, ['log', ...ALL_REFS, '--format=%cs'], deadline).stdout.trim().split('\n').pop() ?? '';
  return { ok: true, shallow: true, prefix: l.prefix, missing: [`code: history starts at ${oldest} (shallow); git fetch --unshallow`] };
}

/** The `missing` lines of links 9 for git; `ok` is false when there is no repository (or git timed out). */
export function gitState(root: string, deadline?: number): { ok: boolean; missing: string[] } {
  const a = repoAnswer(root, deadline);
  return { ok: a.ok, missing: a.missing };
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The same word-bounded test in JavaScript (case-insensitive, per line). */
export function namesToken(text: string, token: string): boolean {
  return new RegExp(`(^|[^a-z0-9-])${escapeRe(token)}([^a-z0-9-]|$)`, 'im').test(text);
}

export interface CommitInfo {
  sha: string;
  /** Committer date, YYYY-MM-DD. */
  date: string;
  /** Committer time, epoch ms (NaN when unreadable). */
  time: number;
  subject: string;
  /** The whole message (subject included). */
  body: string;
  /** Words of the Refs: trailers. */
  refs: string[];
}

const COMMIT_FORMAT = '%H%x1f%cI%x1f%s%x1f%(trailers:key=Refs,valueonly,separator=%x20)%x1f%B%x1e';

function parseCommits(out: string): CommitInfo[] {
  return out.split('\x1e').map(s => s.replace(/^\n+/, '')).filter(Boolean).map(rec => {
    const [sha = '', iso = '', subject = '', refs = '', body = ''] = rec.split('\x1f');
    return {
      sha: sha.trim(), date: iso.slice(0, 10), time: Date.parse(iso), subject, body,
      refs: refs.split(/[\s,]+/).map(w => w.replace(/[.,;:!?]+$/, '')).filter(Boolean),
    };
  }).filter(c => /^[0-9a-f]{40}$/.test(c.sha));
}

/** Links 4.1 route 1: before `since` a ref anywhere in the message counts; from `since` on only in a Refs: trailer. */
export function commitNamesRef(c: CommitInfo, ref: string, since: string): boolean {
  // A step bead's ref is <epic>/<packet>/<T-id> (decision 6c0e065f): naming a step names its Epic.
  if (c.date >= since) return c.refs.some(w => { const x = w.toLowerCase(); const r = ref.toLowerCase(); return x === r || x.startsWith(`${r}/`); });
  return namesToken(c.body, ref);
}

/**
 * Commits naming any of `refs` (route 1) or `keys` (route 2, anywhere in the message, word-bounded). Git only narrows by
 * plain text (-F -i: a ref inside a longer token also comes back); `commitNamesRef` and `namesToken` decide which count.
 */
export function commitsNaming(root: string, refs: string[], keys: string[], since: string, deadline?: number): { commits: CommitInfo[]; ok: boolean; timedOut: boolean } {
  const tokens = [...refs, ...keys];
  if (!tokens.length) return { commits: [], ok: true, timedOut: false };
  const r = runGitBefore(root, ['log', ...ALL_REFS, '--no-merges', '-F', '-i', ...tokens.map(t => `--grep=${t}`), `--format=${COMMIT_FORMAT}`], deadline);
  if (!r.ok) return { commits: [], ok: false, timedOut: r.timedOut };
  const commits = parseCommits(r.stdout).filter(c => refs.some(ref => commitNamesRef(c, ref, since)) || keys.some(k => namesToken(c.body, k)));
  return { commits, ok: true, timedOut: false };
}

/** Ticket keys of a bead: matches of `pattern` in its title and `source` only (links 4.1, finding 6). */
export function ticketKeys(title: string, source: string, pattern: string): string[] {
  let re: RegExp;
  try { re = new RegExp(pattern, 'g'); } catch { return []; }
  return [...new Set([...`${title}\n${source}`.matchAll(re)].map(m => m[0]))];
}

/** Messages of the given commits, one git program (the commits go in on stdin, not in argv). */
export function readCommits(root: string, shas: string[], deadline?: number): Map<string, CommitInfo> {
  const out = new Map<string, CommitInfo>();
  if (!shas.length) return out;
  const r = runGitBefore(root, ['log', '--no-walk=unsorted', '--stdin', `--format=${COMMIT_FORMAT}`], deadline, `${shas.join('\n')}\n`);
  if (r.ok) for (const c of parseCommits(r.stdout)) out.set(c.sha, c);
  return out;
}

function nameOnlyRecords(out: string): Array<[string, string[]]> {
  return out.split('\x1e').filter(s => s.trim()).map(rec => {
    const [sha, ...files] = rec.split('\n').map(l => l.trim()).filter(Boolean);
    return [sha, files] as [string, string[]];
  });
}

/** Paths each commit changed (a rename by its new path), one git program (the commits go in on stdin). */
export function filesOfCommits(root: string, shas: string[], deadline?: number): Map<string, string[]> {
  const out = new Map<string, string[]>();
  if (!shas.length) return out;
  const r = runGitBefore(root, ['log', '--no-walk=unsorted', '-M', '--name-only', '--stdin', '--format=%x1e%H'], deadline, `${shas.join('\n')}\n`);
  if (r.ok) for (const [sha, files] of nameOnlyRecords(r.stdout)) out.set(sha, files);
  return out;
}

interface SizeCache { tips: string[]; sizes: Record<string, number> }

/**
 * Files changed per non-merge commit of every local ref (links 4.1 "Cost"): one pass over history,
 * cached in `cacheFile` and extended from the ref tips the last pass saw. Its size is N of the weights.
 */
export function commitSizes(root: string, cacheFile: string, status?: { ok: boolean }): Map<string, number> {
  let cache: SizeCache = { tips: [], sizes: {} };
  try { cache = JSON.parse(readFileSync(cacheFile, 'utf-8')) as SizeCache; } catch { /* no cache yet */ }
  if (!cache || !Array.isArray(cache.tips) || typeof cache.sizes !== 'object' || cache.sizes === null) cache = { tips: [], sizes: {} };
  // Tips first: a commit made between the two calls is counted now and listed again next time (harmless).
  const tipsRun = runGit(root, ['for-each-ref', '--format=%(objectname)', 'refs/heads', 'refs/remotes', 'refs/tags']);
  const tips = [...new Set(tipsRun.stdout.split('\n').map(l => l.trim()).filter(Boolean))];
  const full = ['log', ...ALL_REFS, '--no-merges', '--format=%x1e%H', '--name-only'];
  let r = runGit(root, cache.tips.length ? [...full, '--not', ...cache.tips] : full);
  if (!r.ok && cache.tips.length) { cache = { tips: [], sizes: {} }; r = runGit(root, full); } // an old tip is gone
  if (status) status.ok = r.ok;
  if (r.ok) {
    for (const [sha, files] of nameOnlyRecords(r.stdout)) cache.sizes[sha] = files.length;
    cache.tips = tips;
    try { mkdirSync(dirname(cacheFile), { recursive: true }); writeFileSync(cacheFile, JSON.stringify(cache)); } catch { /* a read-only folder only costs speed */ }
  }
  return new Map(Object.entries(cache.sizes));
}

/** Old-side lines a diff removes or changes: `start` and `count` at the parent. */
export interface Hunk { path: string; start: number; count: number }

/** The path of a `---` line: git ends a name with a space by a TAB and quotes a name with a quote, backslash or control character. */
function diffPath(raw: string): string {
  let p = raw.replace(/\t+$/, '');
  if (p.startsWith('"') && p.endsWith('"') && p.length >= 2) {
    const ESC: Record<string, number> = { t: 9, n: 10, r: 13, a: 7, b: 8, f: 12, v: 11 };
    const bytes: number[] = [];
    const body = p.slice(1, -1);
    for (let i = 0; i < body.length; i++) {
      const c = body[i];
      if (c !== '\\') { bytes.push(...Buffer.from(c)); continue; }
      const oct = /^[0-7]{3}/.exec(body.slice(i + 1));
      if (oct) { bytes.push(parseInt(oct[0], 8)); i += 3; continue; }
      const n = body[++i];
      if (n in ESC) bytes.push(ESC[n]); else bytes.push(...Buffer.from(n ?? ''));
    }
    p = Buffer.from(bytes).toString('utf-8');
  }
  return p.replace(/^a\//, '');
}

/** `-U0` hunks that remove or change lines; pure inserts (count 0) and new files are left out. */
export function parseRemovedHunks(diff: string): Hunk[] {
  const out: Hunk[] = [];
  let path: string | null = null;
  for (const line of diff.split('\n')) {
    if (line.startsWith('--- ')) { path = line === '--- /dev/null' ? null : diffPath(line.slice(4)); continue; }
    const m = /^@@ -(\d+)(?:,(\d+))? \+/.exec(line);
    if (m && path) {
      const count = m[2] === undefined ? 1 : Number(m[2]);
      if (count > 0) out.push({ path, start: Number(m[1]), count });
    }
  }
  return out;
}

const DIFF_ARGS = ['-U0', '-M', '--no-color', '--no-ext-diff', '--src-prefix=a/', '--dst-prefix=b/'];

/** Hunks of one commit against its parent; null for a root commit (nothing to blame). */
export function commitHunks(root: string, sha: string): Hunk[] | null {
  if (!runGit(root, ['rev-parse', '--verify', '-q', `${sha}^`]).ok) return null;
  const r = runGit(root, ['show', ...DIFF_ARGS, '--format=', sha]);
  return r.ok ? parseRemovedHunks(r.stdout) : [];
}

/** Hunks of the work tree (committed and uncommitted) against `base` (links 4.1 route 3). */
export function branchHunks(root: string, base: string): Hunk[] {
  const r = runGit(root, ['diff', ...DIFF_ARGS, base]);
  return r.ok ? parseRemovedHunks(r.stdout) : [];
}

/** Files changed in the work tree against `base`. */
export function branchFiles(root: string, base: string): string[] {
  const r = runGit(root, ['diff', '-M', '--name-only', base]);
  return r.ok ? r.stdout.split('\n').map(l => l.trim()).filter(Boolean) : [];
}

/** merge-base of HEAD and `<remote>/<target>` (else the local `<target>`), or null. */
export function mergeBase(root: string, remote: string, target: string): string | null {
  for (const t of [`${remote}/${target}`, target]) {
    const r = runGit(root, ['merge-base', 'HEAD', t]);
    if (r.ok && r.stdout.trim()) return r.stdout.trim();
  }
  return null;
}

export function revList(root: string, range: string): Set<string> {
  const r = runGit(root, ['rev-list', '--no-merges', range]);
  return new Set(r.ok ? r.stdout.split('\n').map(l => l.trim()).filter(Boolean) : []);
}

/**
 * Lines of the hunk at `rev`, counted per commit that wrote them. `-w` ignores whitespace-only
 * changes, `-C` follows lines moved from files changed in the same commit (a split), and an
 * `--ignore-revs-file` lets format sweeps fall through (links 4.1).
 */
export function blameLines(root: string, rev: string, h: Hunk, ignoreRevsFile: string | null, errors?: string[]): Map<string, number> {
  const args = ['blame', '-w', '-C', '--porcelain', ...(ignoreRevsFile ? ['--ignore-revs-file', ignoreRevsFile] : []), '-L', `${h.start},+${h.count}`, rev, '--', h.path];
  const r = runGit(root, args);
  const out = new Map<string, number>();
  if (!r.ok) { errors?.push(r.stderr.trim().split('\n')[0] || (r.timedOut ? 'timed out' : 'git blame failed')); return out; }
  let cur = '';
  for (const line of r.stdout.split('\n')) {
    const m = /^([0-9a-f]{40}) \d+ \d+/.exec(line);
    if (m) { cur = m[1]; continue; }
    if (line.startsWith('\t') && cur && !/^0+$/.test(cur)) out.set(cur, (out.get(cur) ?? 0) + 1);
  }
  return out;
}

export interface PathHistory {
  /** Commits that touched the path, newest first (renames followed for a file). */
  shas: string[];
  /** Commits where --follow saw the file renamed or copied/split (links 4.1 "moved by"); the creating commit is not one; [] for a folder. */
  movedBy: string[];
}

/** `git log --follow` of one file. */
export function followLog(root: string, file: string, deadline?: number): PathHistory {
  const r = runGitBefore(root, ['log', ...ALL_REFS, '--no-merges', '--follow', '-M', '--format=%x1e%H', '--name-status', '--', file], deadline);
  if (!r.ok) return { shas: [], movedBy: [] };
  const recs = r.stdout.split('\x1e').filter(s => s.trim()).map(rec => {
    const [sha = '', first = ''] = rec.split('\n').map(l => l.trim()).filter(Boolean);
    return { sha, status: first.charAt(0) };
  });
  return { shas: recs.map(x => x.sha), movedBy: recs.filter(x => x.status === 'R' || x.status === 'C').map(x => x.sha) };
}

/** A folder by `git log -- <folder>` (no --follow, which takes one file); a file by followLog (links 7.3). */
export function pathLog(root: string, path: string): PathHistory {
  let isDir = false;
  try { isDir = statSync(join(root, path)).isDirectory(); } catch { /* gone from the work tree: a file */ }
  if (!isDir) return followLog(root, path);
  const r = runGit(root, ['log', ...ALL_REFS, '--no-merges', '--format=%H', '--', path]);
  return { shas: r.ok ? r.stdout.split('\n').map(l => l.trim()).filter(Boolean) : [], movedBy: [] };
}

/** `.git-blame-ignore-revs` of the project, when it has one. */
export function ignoreRevsFile(root: string): string | null {
  const f = join(root, '.git-blame-ignore-revs');
  return existsSync(f) ? f : null;
}
