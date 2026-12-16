/**
 * The folder an edit happens in (Epic knowle-rh8cloq). Claude Code keeps CLAUDE_PROJECT_DIR at the folder a session
 * started in, even when the session or a subagent works in a linked worktree under `<repo>/.claude/worktrees/`; the
 * worktree reaches a hook only as the input `cwd` and the edited file's path. So a hook takes the KG from the session
 * folder (`discoverProject`) and the branch, the packet and the repository-relative path from the edit folder: the
 * project folder inside the git checkout that holds the edited file, else the input `cwd`.
 */
import { existsSync, readFileSync, realpathSync, statSync } from 'fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'path';
import type { ProjectInfo } from './project.js';

/** The nearest folder of `p` that exists (a Write may create the file and its folders). */
function nearestExisting(p: string): string | null {
  let d = p;
  for (;;) {
    if (existsSync(d)) return d;
    const parent = dirname(d);
    if (parent === d) return null;
    d = parent;
  }
}

const real = (p: string): string => { try { return realpathSync(p); } catch { return resolve(p); } };

/** The top folder of the checkout that holds `dir`: the first folder up with a `.git` (folder or file). Files only, no git process (the hook has a time budget). */
function checkoutTop(dir: string): string | null {
  let d = resolve(dir);
  for (;;) {
    if (existsSync(join(d, '.git'))) return real(d);
    const parent = dirname(d);
    if (parent === d) return null;
    d = parent;
  }
}

/** The common git folder of the checkout at `top`: its `.git` folder, for a linked worktree (`.git` is a file) the `commondir` of its git folder, and for a main checkout whose `.git` is a file with no `commondir` (a submodule, a separate-git-dir repository) that git folder itself. */
function commonDirOf(top: string): string | null {
  try {
    const dotGit = join(top, '.git');
    if (statSync(dotGit).isDirectory()) return real(dotGit);
    const line = readFileSync(dotGit, 'utf-8').split('\n')[0].trim();
    if (!line.startsWith('gitdir:')) return null;
    const gitDir = resolve(top, line.slice('gitdir:'.length).trim());
    let common = '';
    try { common = readFileSync(join(gitDir, 'commondir'), 'utf-8').split('\n')[0].trim(); } catch { /* no commondir: the git folder is the common folder */ }
    return common ? real(resolve(gitDir, common)) : real(gitDir);
  } catch { return null; }
}

/** `[core]` of a git `config` text holds `bare = true` (any letter case). */
function configIsBare(config: string): boolean {
  let inCore = false;
  for (const raw of config.split('\n')) {
    const line = raw.trim();
    if (line.startsWith('[')) { inCore = /^\[\s*core\s*\]/i.test(line); continue; }
    if (inCore && /^bare\s*=\s*true\s*([#;].*)?$/i.test(line)) return true;
  }
  return false;
}

/**
 * What git's own files say about the checkout that holds `dir` (hook-time R-4 to R-6), with no git process and no time limit:
 *  - `ask`: a layout the files cannot answer (`GIT_DIR` or `GIT_WORK_TREE` in `env`, no `.git` up to the filesystem root, a
 *    `.git` folder whose `config` has `bare = true`, the reftable placeholder `refs/heads/.invalid` in `HEAD`, a `HEAD`
 *    symref outside `refs/heads/`): the caller asks git.
 *  - `files`: `top` is the checkout top; `branch` is the checked-out branch, null for a detached HEAD or anything unreadable
 *    (a missing `.git` file target or `HEAD`, an empty or corrupt `HEAD`): the caller says nothing; `mainTop` is the main
 *    checkout of a linked worktree (the parent of a common git folder named `.git`), null for a checkout that is not a
 *    linked worktree, and 'ask' for a linked worktree whose common git folder has another name (a submodule's, a
 *    separate-git-folder repository's): only then the caller asks git for the main checkout.
 */
export type CheckoutFiles =
  | { kind: 'ask' }
  | { kind: 'files'; top: string; branch: string | null; mainTop: string | null | 'ask' };

export function readCheckoutFiles(dir: string, env: NodeJS.ProcessEnv = process.env): CheckoutFiles {
  if (env.GIT_DIR || env.GIT_WORK_TREE) return { kind: 'ask' };
  const top = checkoutTop(dir);
  if (!top) return { kind: 'ask' };
  const silent: CheckoutFiles = { kind: 'files', top, branch: null, mainTop: null };
  try {
    const dotGit = join(top, '.git');
    let gitDir: string;
    if (statSync(dotGit).isDirectory()) {
      try { if (configIsBare(readFileSync(join(dotGit, 'config'), 'utf-8'))) return { kind: 'ask' }; } catch { /* no config: not bare */ }
      gitDir = dotGit;
    } else {
      const line = readFileSync(dotGit, 'utf-8').split('\n')[0].trim();
      if (!line.startsWith('gitdir:')) return silent;
      gitDir = resolve(top, line.slice('gitdir:'.length).trim());
    }
    const head = readFileSync(join(gitDir, 'HEAD'), 'utf-8').trim();
    let branch: string | null = null;
    if (head.startsWith('ref:')) {
      const ref = head.slice('ref:'.length).trim();
      if (ref === 'refs/heads/.invalid' || !ref.startsWith('refs/heads/')) return { kind: 'ask' };
      branch = ref.slice('refs/heads/'.length) || null;
    } // a commit id (detached HEAD) or any other content: no branch
    let mainTop: string | null | 'ask' = null;
    let commonLine = '';
    try { commonLine = readFileSync(join(gitDir, 'commondir'), 'utf-8').split('\n')[0].trim(); } catch { /* not a linked worktree */ }
    if (commonLine) {
      const common = resolve(gitDir, commonLine);
      mainTop = basename(common) === '.git' ? real(dirname(common)) : 'ask';
    }
    return { kind: 'files', top, branch, mainTop };
  } catch { return silent; }
}

/**
 * `project` with `workDir` moved to the edit folder. Unchanged (the same object) when there is nothing to move: no file
 * and no `cwd`, the edit folder is the checkout `workDir` already names (BR-3), the file is in another repository, the
 * checkout has no copy of the project folder, or a folder cannot be read (BR-2: a hook never breaks on this).
 * Reads files only (no git process), so it adds nothing to the hook's time budget.
 * `filePath` comes back in the form the new `workDir` can be compared with (symlinks resolved), or as given.
 */
export function editFolder(project: ProjectInfo, input: { filePath?: string; cwd?: string }): { project: ProjectInfo; filePath: string } {
  const given = input.filePath ?? '';
  const same = { project, filePath: given };
  try {
    const base = input.cwd && isAbsolute(input.cwd) ? input.cwd : project.workDir;
    const abs = given ? resolve(base, given) : '';
    const start = nearestExisting(abs ? dirname(abs) : base);
    if (!start) return same;
    const top = checkoutTop(start);
    const sessionTop = checkoutTop(project.workDir);
    if (!top || !sessionTop || top === sessionTop) return same;
    const common = commonDirOf(sessionTop);
    if (!common || common !== commonDirOf(top)) return same; // another repository
    const workDir = join(top, relative(sessionTop, real(project.workDir)));
    if (!existsSync(workDir)) return same;
    return { project: { ...project, workDir }, filePath: abs ? join(real(start), relative(start, abs)) : '' };
  } catch { return same; }
}
