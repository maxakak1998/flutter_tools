import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'fs';
import { gitBin } from '../git-bin.js';
import { join } from 'path';
import { spawnSync } from 'child_process';
import { log } from '../types.js';

/**
 * Team readiness section 6: one per-machine file, `.knowledge-graph/sync/.status.json`, that says what
 * sync could not do. Sub-project 2 fills `git_conflict` (R4) and `export_refused` (R9); sub-project 3
 * fills `export_failed` (the auto-exporter), `import_deferred` and `import_failed` (the importer), and the
 * prompt hook and `kg sync status` show it. The file exists only while it reports something (index decision 6). It holds ids,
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
export type ExportFailure = SyncStatus['export_failed'][number];
export type ImportDeferral = SyncStatus['import_deferred'][number];

export const STATUS_FILE = '.status.json';

function empty(): SyncStatus {
  return { updated_at: '', export_failed: [], git_conflict: [], import_deferred: [], export_refused: null, import_failed: null };
}

function hasConflictMarkers(syncDir: string, rel: string): boolean {
  const p = join(syncDir, rel);
  if (!existsSync(p)) return false;
  try { return /^<{7}( |$)/m.test(readFileSync(p, 'utf-8')); } catch { return true; }
}

export function readStatus(syncDir: string): SyncStatus {
  const p = join(syncDir, STATUS_FILE);
  if (!existsSync(p)) return empty();
  try {
    const s = { ...empty(), ...(JSON.parse(readFileSync(p, 'utf-8')) as Partial<SyncStatus>) };
    // TR6 P5: judged on read, so a conflict a person resolved stops showing without waiting for an import.
    s.git_conflict = s.git_conflict.filter((rel) => hasConflictMarkers(syncDir, rel));
    return s;
  } catch {
    return empty();
  }
}

function hasProblem(s: SyncStatus): boolean {
  return s.export_failed.length > 0 || s.git_conflict.length > 0 || s.import_deferred.length > 0 || !!s.export_refused || !!s.import_failed;
}

/** Write the whole file (temp file + rename), or delete it when nothing is left to report. Never throws. */
export function writeStatus(syncDir: string, s: SyncStatus): void {
  const p = join(syncDir, STATUS_FILE);
  try {
    if (!hasProblem(s)) { if (existsSync(p)) unlinkSync(p); return; }
    const tmp = `${p}.tmp`;
    writeFileSync(tmp, JSON.stringify({ ...s, updated_at: new Date().toISOString() }, null, 2) + '\n', 'utf-8');
    renameSync(tmp, p);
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
 * parses (or is gone) drops out; each other key, when present, replaces its field (`exportFailed` and
 * `importDeferred` sorted by sync_id). A field whose key is absent is kept.
 */
export function refreshStatus(syncDir: string, patch: {
  gitConflictAdd?: string[];
  exportRefused?: string | null;
  exportFailed?: ExportFailure[];
  importDeferred?: ImportDeferral[];
  importFailed?: string | null;
}): SyncStatus {
  const s = readStatus(syncDir);
  const all = new Set([...s.git_conflict, ...(patch.gitConflictAdd ?? [])]);
  s.git_conflict = [...all].filter((rel) => stillUnparseable(syncDir, rel)).sort();
  if ('exportRefused' in patch) s.export_refused = patch.exportRefused ?? null;
  if (patch.exportFailed) s.export_failed = [...patch.exportFailed].sort((a, b) => a.sync_id.localeCompare(b.sync_id));
  if (patch.importDeferred) s.import_deferred = [...patch.importDeferred].sort((a, b) => a.sync_id.localeCompare(b.sync_id));
  if ('importFailed' in patch) s.import_failed = patch.importFailed ?? null;
  writeStatus(syncDir, s);
  return s;
}

/** R8: sync_ids an import deferred (embedding failed). Held from every export while listed. */
export function deferredIds(syncDir: string): Set<string> {
  return new Set(readStatus(syncDir).import_deferred.map((d) => d.sync_id));
}

/** The `kg sync status` lines for what sync could not do; [] when there is nothing. */
export function formatStatusLines(s: SyncStatus): string[] {
  const out: string[] = [];
  if (s.export_failed.length > 0) {
    out.push(`Not exported: ${s.export_failed.length} chunk(s); the database keeps them and the next KG write retries`);
    for (const f of s.export_failed) out.push(`  ${f.sync_id.slice(0, 8)}  ${f.error}  (${f.attempts} attempt(s) since ${f.since})`);
  }
  if (s.import_deferred.length > 0) {
    out.push(`Not imported yet: ${s.import_deferred.length} pulled chunk(s); embedding failed (is Ollama running?); retried at the next KG call, at most every 30 s`);
    for (const d of s.import_deferred) out.push(`  ${d.sync_id.slice(0, 8)}  ${d.reason}`);
  }
  if (s.git_conflict.length > 0) {
    out.push(`Git conflict markers: ${s.git_conflict.length} file(s); resolve them in git and commit`);
    for (const f of s.git_conflict) out.push(`  ${f}`);
  }
  if (s.export_refused) out.push(`Export refused: ${s.export_refused}`);
  if (s.import_failed) out.push(`Import failed: ${s.import_failed}`);
  return out;
}

/**
 * The chunks the import held for a person (`sync/.conflicts.json`, spec R3) as `kg sync status` lines, each
 * with the ready `kg sync resolve` command (the prompt hook prints the same facts); [] when none.
 */
export function formatConflictLines(syncDir: string): string[] {
  const p = join(syncDir, '.conflicts.json');
  if (!existsSync(p)) return [];
  let arr: unknown;
  try { arr = JSON.parse(readFileSync(p, 'utf-8')); } catch { return []; }
  if (!Array.isArray(arr) || arr.length === 0) return [];
  const out = [`Held conflicts: ${arr.length} chunk(s) not imported until a person chooses a side`];
  for (const c of arr as Array<{ sync_id?: string; kind?: string; fields?: string[] }>) {
    const id = String(c.sync_id ?? '').slice(0, 8);
    const fields = c.fields && c.fields.length > 0 ? `: ${c.fields.join(', ')}` : '';
    out.push(`  ${id}  (${c.kind ?? 'edit'}${fields})  kg sync resolve ${id} keep-local  OR  kg sync resolve ${id} accept-remote`);
  }
  return out;
}

/**
 * Spec R7: where `sync/manifest.json` is still tracked (upcoz-mobile), the line `kg doctor` prints: the
 * owner's one-time `git rm --cached` and, for a teammate whose next pull git refuses because the daemon
 * rewrote the tracked file, the `git checkout --` step (index decision 10). A local git read; null when
 * the file is not tracked, the folder is not a git work tree, or git is missing.
 */
export function manifestTrackedLine(projectDir: string): string | null {
  const rel = '.knowledge-graph/sync/manifest.json';
  const r = spawnSync(gitBin(), ['ls-files', '--error-unmatch', rel], { cwd: projectDir, encoding: 'utf-8' });
  if (r.status !== 0) return null;
  return `${rel} is tracked by git, but it is per machine. Project owner, once: git rm --cached ${rel}, keep the line ${rel} in .gitignore, commit. A teammate whose next pull is refused: git checkout -- ${rel}, then pull again.`;
}
