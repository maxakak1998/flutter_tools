/**
 * The sync conflict and sync problem text that `kg context` puts in front of its block (hook-dead-chain R-15).
 * Files only, no daemon: git conflict markers in the sync files, the chunks held in `.conflicts.json`, and
 * what `.status.json` says sync could not do. '' when there is nothing to report.
 */
import { spawnSync } from 'child_process';
import { existsSync, readFileSync } from 'fs';
import { basename, join } from 'path';
import { readStatus } from './status.js';

export function syncConflictText(syncDir: string): string {
  if (!existsSync(syncDir)) return '';
  const git = gitConflictText(syncDir);
  const held = heldConflictText(syncDir);
  let text = '';
  if (git || held) {
    const what = git && held ? 'ALL sync conflicts' : git ? 'these git merge conflicts' : 'these sync conflicts';
    text = `SYNC CONFLICTS DETECTED — RESOLVE BEFORE PROCEEDING\n\n${[git, held].filter(Boolean).join('\n')}\nHelp the user resolve ${what} before doing any other work.`;
  }
  return [text, statusText(syncDir)].filter(Boolean).join('\n\n');
}

function gitConflictText(syncDir: string): string {
  if (!existsSync(join(syncDir, 'chunks')) && !existsSync(join(syncDir, 'edges'))) return '';
  const r = spawnSync('grep', ['-rl', '<<<<<<<', `${syncDir}/chunks/`, `${syncDir}/edges/`], { encoding: 'utf-8', maxBuffer: 16 * 1024 * 1024 });
  const files = (r.stdout ?? '').split('\n').filter(Boolean);
  if (files.length === 0) return '';
  const list = files.slice(0, 10).map((f) => `  - ${basename(f)}`).join('\n');
  return `GIT MERGE CONFLICTS in knowledge-graph sync files (${files.length} file(s)):\n${list}\n\nThese files have unresolved git merge conflict markers (<<<<<<< / ======= / >>>>>>>).\nRead each conflicting file, show the user both versions, and ask which to keep.\nAfter resolving, the user should stage and commit the fixed files.\n`;
}

interface HeldConflict {
  sync_id?: string; kind?: string; fields?: string[]; summary?: string; local_updated?: string; remote_updated?: string;
}

function heldConflictText(syncDir: string): string {
  let held: unknown;
  try { held = JSON.parse(readFileSync(join(syncDir, '.conflicts.json'), 'utf-8')); } catch { return ''; }
  if (!Array.isArray(held) || held.length === 0) return '';
  const details = (held as HeldConflict[]).map((c) => {
    const id = (c.sync_id ?? '').slice(0, 8);
    const fields = c.fields?.length ? `: ${c.fields.join(', ')}` : '';
    return `  - ${id} (${c.kind ?? 'edit'}${fields}) ${c.summary}\n    local updated: ${(c.local_updated ?? '').slice(0, 10)}  remote updated: ${c.remote_updated ? c.remote_updated.slice(0, 10) : '-'}\n    Resolve: kg sync resolve ${id} keep-local  OR  kg sync resolve ${id} accept-remote`;
  }).join('\n');
  return `KG SYNC CONFLICTS (${held.length} chunk(s) held back from sync import):\n${details}\n\nedit: this machine and the pulled file both changed the chunk since the last sync (the fields listed differ).\ndelete: the chunk's file is gone but the chunk changed here since the last sync.\nThe user must choose which version to keep for each one. Run the kg sync resolve commands shown above.\n`;
}

/** Reported, never blocking. git_conflict is not repeated here: gitConflictText shows every file with markers. */
function statusText(syncDir: string): string {
  const s = readStatus(syncDir);
  const sid = (id: string | undefined) => (id ?? '').slice(0, 8);
  const out: string[] = [];
  if (s.export_failed.length > 0) {
    out.push(`KG sync problem: ${s.export_failed.length} chunk(s) not exported to the sync folder; the database keeps them and the next KG write retries.\n`
      + s.export_failed.map((f) => `  - ${sid(f.sync_id)} ${f.error ?? ''} (${f.attempts ?? 0} attempt(s))`).join('\n')
      + '\n  Fix the cause (disk space, permissions of .knowledge-graph/sync/chunks). Details: kg sync status');
  }
  if (s.import_deferred.length > 0) {
    out.push(`KG sync problem: ${s.import_deferred.length} pulled chunk(s) not imported yet: embedding failed (is Ollama running? ollama serve). Retried at the next KG call, at most every 30 s.\n`
      + s.import_deferred.map((d) => `  - ${sid(d.sync_id)} (${d.reason ?? ''})`).join('\n'));
  }
  if (s.export_refused) out.push(`KG sync problem: export refused: ${s.export_refused}`);
  if (s.import_failed) out.push(`KG sync problem: import failed: ${s.import_failed}. Details: kg sync status`);
  return out.length > 0 ? `${out.join('\n')}\nTell the user about this KG sync problem; it does not block other work.` : '';
}
