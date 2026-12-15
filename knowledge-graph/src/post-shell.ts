/**
 * The KG block after a shell edit (Epic knowle-p4knd8w, AC-5, dogfood item 6): `kg goal pre-edit` watches Edit and Write only, so a
 * `sed -i`, a formatter or a generator that rewrites a tracked file got no block. `kg goal post-shell` (PostToolUse on Bash) lists the
 * tracked files that differ from HEAD and runs the same consult-push block for each one, once per agent and file (the pushed record of
 * consult-push dedupes). Non-blocking and silent on every error (BR-4); at most MAX_FILES files per command.
 */
import { statSync } from 'fs';
import { join } from 'path';
import { consultPush } from './consult-push.js';
import { runGit } from './links/git-history.js';
import type { ProjectInfo } from './project.js';

const MAX_FILES = 5;

/** Tracked files with a change against HEAD (modified, added, renamed, copied), newest first, as absolute paths inside `workDir`. */
export function changedTrackedFiles(workDir: string): string[] {
  const r = runGit(workDir, ['status', '--porcelain=v1', '-z', '--untracked-files=no', '--no-renames'], 5000);
  if (!r.ok) return [];
  const top = runGit(workDir, ['rev-parse', '--show-toplevel'], 5000);
  if (!top.ok) return [];
  const files: Array<{ path: string; mtime: number }> = [];
  for (const entry of r.stdout.split('\0')) {
    if (entry.length < 4) continue;
    const [x, y] = [entry[0], entry[1]];
    if (x === 'D' || y === 'D') continue; // a deleted file has no block to show
    const abs = join(top.stdout.trim(), entry.slice(3));
    try { files.push({ path: abs, mtime: statSync(abs).mtimeMs }); } catch { /* gone */ }
  }
  return files.sort((a, b) => b.mtime - a.mtime).map(f => f.path);
}

export async function shellEditBlocks(o: {
  project: ProjectInfo; sessionId: string; agentId?: string; exempt: (path: string) => boolean;
}): Promise<string> {
  try {
    const blocks: string[] = [];
    for (const file of changedTrackedFiles(o.project.workDir).filter(f => !o.exempt(f)).slice(0, MAX_FILES)) {
      const text = await consultPush({ project: o.project, filePath: file, sessionId: o.sessionId, agentId: o.agentId });
      if (text) blocks.push(text);
    }
    return blocks.join('\n\n');
  } catch { return ''; }
}
