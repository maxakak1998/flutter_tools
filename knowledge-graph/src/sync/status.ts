import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'fs';
import { join } from 'path';
import { spawnSync } from 'child_process';
import { log } from '../types.js';

/**
 * Team readiness section 6: one per-machine file, `.knowledge-graph/sync/.status.json`, that says what
 * sync could not do. Sub-project 2 fills `git_conflict` (R4) and `export_refused` (R9); sub-project 3
 * fills `export_failed`, `import_deferred` and `import_failed` and shows the file in the prompt hook and
 * `kg sync status`. The file exists only while it reports something (index decision 6). It holds ids,
 * file names and messages, never content.
 */
export interface SyncStatus {
  updated_at: string;
  export_failed: Array<{ sync_id: string; error: string; since: string; attempts: number }>;
  git_conflict: string[];
  import_deferred: Array<{ sync_id: string; reason: string }>;
  export_refused: string | null;
  import_failed: string | null;
}

export const STATUS_FILE = '.status.json';

function empty(): SyncStatus {
  return { updated_at: '', export_failed: [], git_conflict: [], import_deferred: [], export_refused: null, import_failed: null };
}

export function readStatus(syncDir: string): SyncStatus {
  const p = join(syncDir, STATUS_FILE);
  if (!existsSync(p)) return empty();
  try {
    return { ...empty(), ...(JSON.parse(readFileSync(p, 'utf-8')) as Partial<SyncStatus>) };
  } catch {
    return empty();
  }
}

function hasProblem(s: SyncStatus): boolean {
  return s.export_failed.length > 0 || s.git_conflict.length > 0 || s.import_deferred.length > 0 || !!s.export_refused || !!s.import_failed;
}

/** Write the whole file, or delete it when nothing is left to report. Never throws. */
export function writeStatus(syncDir: string, s: SyncStatus): void {
  const p = join(syncDir, STATUS_FILE);
  try {
    if (!hasProblem(s)) { if (existsSync(p)) unlinkSync(p); return; }
    writeFileSync(p, JSON.stringify({ ...s, updated_at: new Date().toISOString() }, null, 2) + '\n', 'utf-8');
  } catch (e) {
    log('writeStatus failed:', e);
  }
}

function stillUnparseable(syncDir: string, rel: string): boolean {
  const p = join(syncDir, rel);
  if (!existsSync(p)) return false;
  try { JSON.parse(readFileSync(p, 'utf-8')); return false; } catch { return true; }
}

/**
 * Merge news into the file: `gitConflictAdd` joins the listed files, and every listed file that now
 * parses (or is gone) drops out; `exportRefused`, when the key is present, replaces the refusal.
 */
export function refreshStatus(syncDir: string, patch: { gitConflictAdd?: string[]; exportRefused?: string | null }): SyncStatus {
  const s = readStatus(syncDir);
  const all = new Set([...s.git_conflict, ...(patch.gitConflictAdd ?? [])]);
  s.git_conflict = [...all].filter((rel) => stillUnparseable(syncDir, rel)).sort();
  if ('exportRefused' in patch) s.export_refused = patch.exportRefused ?? null;
  writeStatus(syncDir, s);
  return s;
}

/**
 * Spec R7: where `sync/manifest.json` is still tracked (upcoz-mobile), the line `kg doctor` prints: the
 * owner's one-time `git rm --cached` and, for a teammate whose next pull git refuses because the daemon
 * rewrote the tracked file, the `git checkout --` step (index decision 10). A local git read; null when
 * the file is not tracked, the folder is not a git work tree, or git is missing.
 */
export function manifestTrackedLine(projectDir: string): string | null {
  const rel = '.knowledge-graph/sync/manifest.json';
  const r = spawnSync('git', ['ls-files', '--error-unmatch', rel], { cwd: projectDir, encoding: 'utf-8' });
  if (r.status !== 0) return null;
  return `${rel} is tracked by git, but it is per machine. Project owner, once: git rm --cached ${rel}, keep the line ${rel} in .gitignore, commit. A teammate whose next pull is refused: git checkout -- ${rel}, then pull again.`;
}
