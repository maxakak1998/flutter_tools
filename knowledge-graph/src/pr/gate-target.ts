/**
 * Epic knowle-18kyfji: the ONE place that turns a command into what it acts on. The hook used to decide the repository,
 * the branch and the packet from WHERE it ran (`--show-toplevel`, the current branch, a path check); a command that
 * acts on another folder of the same repository (`cd <worktree> && git commit`, `gh pr ready 36` from the main
 * checkout) slipped past. Every gate path now asks this module:
 *   resolveFolder  -> which folder, which repository (by --git-common-dir), which branch is checked out there
 *   lookupChange   -> which packet of THIS repository recorded the change a number or an address names
 * No other file reads `--show-toplevel`, the current branch or a change address to decide what a command acts on.
 */
import { mkdtempSync, realpathSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { isAbsolute, join, resolve } from 'path';
import { git } from './diff-hash.js';
import { currentBranch, listPackets, type PacketEntry } from './packet-store.js';
import type { HookAction } from './hook-commands.js';

/** Absolute path of `git rev-parse <arg>` run in `cwd`, or null. */
export function gitPath(cwd: string, arg: string, timeoutMs?: number): string | null {
  const r = git(cwd, ['rev-parse', arg], timeoutMs);
  if (r.status !== 0 || !r.stdout.trim()) return null;
  // git answers a relative path from the real folder: a `cwd` reached over a link must not be the base
  try { return realpathSync(resolve(realpathSync(cwd), r.stdout.trim())); } catch { return null; }
}

/**
 * A path written after `cd`, read as the shell reads it (`..` takes back the word before it, then links) and as git and the file
 * system do (each link first): true when both are there and mean one folder (knowle-d1pphpc R-14).
 */
export function sameFolder(cwd: string, path: string): boolean {
  try { return realpathSync(resolve(cwd, path)) === realpathSync.native(isAbsolute(path) ? path : `${cwd}/${path}`); } catch { return false; }
}

/** Can kg tell the folder of this command (R-14): its line says so, and each folder it moved through is one folder to the shell and to git. */
export const folderTold = (cwd: string, x: HookAction): boolean => x.told.folder && x.moves.every(d => sameFolder(cwd, d));

/**
 * R-15: a command is judged in the folder and for the repository origin/main reads wherever kg cannot tell its own better
 * reading. A mark-draft only lowers readiness and asks what kg can tell by itself (R-7).
 */
export function asJudged(cwd: string, x: HookAction): HookAction {
  if (x.kind === 'mark-draft') return x;
  return { ...x, dir: folderTold(cwd, x) ? x.dir : x.plain.dir, repo: x.told.repo ? x.repo : x.plain.repo };
}

/** `owner/name` (or a GitLab group path) of a remote URL, a --repo value or a change address's repository part, lower-cased. */
export function repoPath(s: string): string {
  let t = s.trim().replace(/\.git$/, '').replace(/\/+$/, '');
  t = t.replace(/^[a-z][a-z0-9+.-]*:\/\/(?:[^@/]+@)?[^/]+\//i, '');
  t = t.replace(/^[^@\s/]+@[^:]+:/, '');
  const parts = t.split('/');
  if (parts.length > 2 && parts[0].includes('.')) parts.shift();
  return parts.join('/').toLowerCase();
}

export type FolderTarget =
  | { kind: 'ok'; dir: string; toplevel: string; branch: string | null; /** the checkout the hook runs in, not another working folder of the repository */ sameCheckout: boolean }
  | { kind: 'other-repo'; dir: string }
  | { kind: 'unknown'; dir: string };

/**
 * The folder a command acts on (`cd X &&` or `git -C X` when given, else the hook's folder): same repository means the
 * same git common folder, so a linked worktree anywhere on disk is this repository, a nested clone or a submodule is not.
 */
export function resolveFolder(root: string, cwd: string, dir: string | null): FolderTarget {
  const where = dir ? resolve(cwd, dir) : cwd;
  const mine = gitPath(root, '--git-common-dir');
  const theirs = gitPath(where, '--git-common-dir');
  const top = gitPath(where, '--show-toplevel');
  if (!mine || !theirs || !top) return { kind: 'unknown', dir: where };
  if (mine !== theirs) return { kind: 'other-repo', dir: where };
  return { kind: 'ok', dir: where, toplevel: top, branch: currentBranch(where), sameCheckout: top === gitPath(root, '--show-toplevel') };
}

export interface ChangeRef { number: string; /** the repository part of an address; null for a bare number */ repo: string | null }

const CHANGE_PATH = /\/(?:-\/)?(?:pull|pulls|merge_requests)\/(\d+)/;

/** `36`, `#36`, `!36` or an address of a pull / merge request; null when it names no change. */
export function parseChangeRef(ref: string): ChangeRef | null {
  const bare = /^[#!]?(\d+)$/.exec(ref);
  if (bare) return { number: bare[1], repo: null };
  const m = CHANGE_PATH.exec(ref);
  if (!m || !/^https?:\/\//.test(ref)) return null;
  return { number: m[1], repo: repoPath(ref.slice(0, m.index)) };
}

export type ChangeLookup =
  | { kind: 'found'; entry: PacketEntry }
  | { kind: 'none' }
  | { kind: 'tie'; ids: string[] };

const when = (s: string | undefined): number => { const t = Date.parse(s ?? ''); return Number.isNaN(t) ? -Infinity : t; };

/**
 * The packet that recorded change `ref` in this repository (`thisRepo` = the pull-request remote's owner/name, '' when
 * the repository has none: then every recorded address counts as this repository's). Of several packets that recorded
 * the same change the latest record time (`change.opened_at`) counts; no record time counts as oldest; a tie is a tie.
 */
export function lookupChange(kgDir: string, ref: ChangeRef, thisRepo: string): ChangeLookup {
  const want = thisRepo || ref.repo || '';
  const hits = listPackets(kgDir).filter(e => {
    const url = e.packet?.change.url ?? '';
    const m = CHANGE_PATH.exec(url);
    return !!m && m[1] === ref.number && (!want || repoPath(url.slice(0, m.index)) === want);
  });
  if (hits.length === 0) return { kind: 'none' };
  const latest = Math.max(...hits.map(h => when(h.packet?.change.opened_at)));
  const top = hits.filter(h => when(h.packet?.change.opened_at) === latest);
  return top.length === 1 ? { kind: 'found', entry: top[0] } : { kind: 'tie', ids: top.map(h => h.id) };
}

/** The folder where `branch` is checked out, project-folder form (the same sub-path as `root` has in its checkout), or null. */
export function checkoutOf(root: string, branch: string): string | null {
  const list = git(root, ['worktree', 'list', '--porcelain']);
  if (list.status !== 0) return null;
  const prefix = git(root, ['rev-parse', '--show-prefix']).stdout.trim();
  for (const block of list.stdout.split(/\n\n+/)) {
    const path = /^worktree (.+)$/m.exec(block)?.[1];
    if (path && new RegExp(`^branch refs/heads/${branch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm').test(block)) return join(path, prefix);
  }
  return null;
}

/**
 * Runs `fn` in a project folder whose checkout holds the files of `branch`: the folder where it is checked out (the
 * hook's own, or another linked worktree), else a throwaway detached worktree of its tip. The gate reads the diff, the
 * files and the proofs of a change from the checkout, so it must read them from the branch it judges, never from the
 * branch that happens to be checked out where the hook runs. null = the branch does not exist.
 */
export async function withBranchCheckout<T>(root: string, branch: string, fn: (projectDir: string) => Promise<T>): Promise<T | null> {
  const there = checkoutOf(root, branch);
  if (there) return fn(there);
  if (git(root, ['rev-parse', '--verify', '-q', `refs/heads/${branch}^{commit}`]).status !== 0) return null;
  const tmp = mkdtempSync(join(tmpdir(), 'kg-gate-'));
  const wt = join(tmp, 'wt');
  const add = git(root, ['worktree', 'add', '-q', '--detach', wt, `refs/heads/${branch}`]);
  if (add.status !== 0) { rmSync(tmp, { recursive: true, force: true }); return null; }
  try { return await fn(join(wt, git(root, ['rev-parse', '--show-prefix']).stdout.trim())); }
  finally { git(root, ['worktree', 'remove', '--force', wt]); rmSync(tmp, { recursive: true, force: true }); }
}
