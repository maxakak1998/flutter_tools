/**
 * The beads of one file (consult-push R-1): which beads named the commits that changed it, ranked by how
 * much of each bead's work the file is. Used by `kg links --path` and, with a time budget, by the pre-edit
 * hook. Git runs in the calling process, never in the daemon. Prints nothing.
 */
import { realpathSync } from 'fs';
import { basename, dirname, join, relative, resolve } from 'path';
import type { BeadBrief } from './bead-links.js';
import type { LinksSettings } from './config.js';
import { epicOfStep } from '../tools/step-ref.js';
import { commitNamesRef, commitsNaming, filesOfCommits, followLog, gitState, readCommits, runGitBefore } from './git-history.js';
import { isIgnored } from './related.js';

export interface RankedBead {
  ref: string;
  /** Commits of the bead that changed the file / distinct files (after ignore_paths) its commits changed. */
  score: number;
  /** Committer time of the newest of those commits, epoch ms. */
  newest: number;
  /** Non-sweep commits of the bead that changed the file. */
  commits: number;
  /** Distinct files its non-sweep commits changed, after ignore_paths. */
  files: number;
}

export interface FileRank {
  beads: RankedBead[];
  /** False when no commit changed the file. */
  history: boolean;
  missing: string[];
}

const realish = (p: string): string => {
  try { return realpathSync(p); } catch { /* the file may be gone from the work tree */ }
  try { return join(realpathSync(dirname(p)), basename(p)); } catch { return p; }
};

/** `p` (absolute, or relative to `cwd`) as a path relative to the project `root`, so git can read it from `root`. */
export function relToRoot(root: string, cwd: string, p: string): string {
  return relative(realish(root), realish(resolve(cwd, p))).split('\\').join('/') || '.';
}

/**
 * Beads whose non-sweep commits changed `file` (relative to `root`, the project folder, which may sit in
 * a subfolder of the repository). Best first: score, then the newer commit, then the lower ref; no floor.
 */
export function rankBeadsForFile(i: { root: string; file: string; beads: BeadBrief[]; settings: LinksSettings; deadline?: number }): FileRank {
  const { root, file, settings: s } = i;
  const { deadline } = i; // epoch ms; every git call below gets the time left, and none is started once it has passed (runGitBefore)
  const timedOut = (): boolean => !!deadline && Date.now() >= deadline;
  const res: FileRank = { beads: [], history: false, missing: [] };
  const sortBeads = (): void => { res.beads.sort((a, b) => b.score - a.score || b.newest - a.newest || (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0)); };
  // A timeout keeps the beads found so far (none once the combined calls are made), best first.
  const fail = (): FileRank => { res.missing.push('code: git timed out'); sortBeads(); return res; };

  const st = gitState(root, deadline);
  res.missing.push(...st.missing);
  if (!st.ok) return res;
  // Git lists paths from the repository top; ignore_paths are written from the project folder.
  const pre = runGitBefore(root, ['rev-parse', '--show-prefix'], deadline);
  if (pre.timedOut) return fail(); // a timed-out prefix must not silently turn ignore_paths off
  const prefix = pre.stdout.trim();
  const ignored = (f: string): boolean => isIgnored(f.startsWith(prefix) ? f.slice(prefix.length) : f, s.ignore_paths);

  const hist = followLog(root, file, deadline);
  if (timedOut()) return fail();
  if (!hist.shas.length) return res;
  res.history = true;

  const touching = new Set(hist.shas);
  const info = readCommits(root, hist.shas, deadline);
  if (timedOut()) return fail();
  // A step bead counts for its Epic: one candidate per Epic.
  const epics = [...new Set(i.beads.map(b => epicOfStep(b.ref) ?? b.ref))];
  const candidates = epics.filter(e => [...info.values()].some(c => commitNamesRef(c, e, s.refs_only_since)));

  if (!candidates.length) return res;
  // One commit search for every candidate and one file list for the union of the commits they name (hook-noise R-1): two
  // git processes however many beads, not two per bead. Each commit counts for every candidate whose ref it names.
  const named = commitsNaming(root, candidates, [], s.refs_only_since, deadline);
  if (!named.ok || timedOut()) return fail();
  const filesOf = filesOfCommits(root, named.commits.map(c => c.sha), deadline);
  // A file list cut at the deadline leaves commits out of the map (an empty commit still has its entry): no half ranking.
  if (timedOut() || named.commits.some(c => !filesOf.has(c.sha))) return fail();
  for (const ref of candidates) {
    const distinct = new Set<string>();
    let commits = 0;
    let newest = 0;
    for (const c of named.commits) {
      if (!commitNamesRef(c, ref, s.refs_only_since)) continue;
      const fs = filesOf.get(c.sha) ?? [];
      if (fs.length > s.sweep_files) continue;
      for (const f of fs) if (!ignored(f)) distinct.add(f);
      if (touching.has(c.sha)) { commits++; if (c.time > newest) newest = c.time; }
    }
    if (!commits) continue;
    res.beads.push({ ref, score: commits / Math.max(distinct.size, 1), newest, commits, files: distinct.size });
  }
  sortBeads();
  return res;
}
