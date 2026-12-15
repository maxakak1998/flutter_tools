/**
 * The folder an edit happens in (Epic knowle-rh8cloq). Claude Code keeps CLAUDE_PROJECT_DIR at the folder a session
 * started in, even when the session or a subagent works in a linked worktree under `<repo>/.claude/worktrees/`; the
 * worktree reaches a hook only as the input `cwd` and the edited file's path. So a hook takes the KG from the session
 * folder (`discoverProject`) and the branch, the packet and the repository-relative path from the edit folder: the
 * project folder inside the git checkout that holds the edited file, else the input `cwd`.
 */
import { existsSync, readFileSync, realpathSync, statSync } from 'fs';
import { dirname, isAbsolute, join, relative, resolve } from 'path';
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

/** The common git folder of the checkout at `top`: its `.git` folder, or for a linked worktree (`.git` is a file) the `commondir` of its git folder. */
function commonDirOf(top: string): string | null {
  try {
    const dotGit = join(top, '.git');
    if (statSync(dotGit).isDirectory()) return real(dotGit);
    const line = readFileSync(dotGit, 'utf-8').split('\n')[0].trim();
    if (!line.startsWith('gitdir:')) return null;
    const gitDir = resolve(top, line.slice('gitdir:'.length).trim());
    const common = readFileSync(join(gitDir, 'commondir'), 'utf-8').split('\n')[0].trim();
    return common ? real(resolve(gitDir, common)) : real(gitDir);
  } catch { return null; }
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
