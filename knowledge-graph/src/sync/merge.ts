import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
// ============================================================
// Display confidence mapping
// ============================================================

/**
 * Map a lifecycle state to a display confidence value.
 * Used for UI presentation when no actual confidence is available.
 */
export function deriveDisplayConfidence(lifecycle: string): number {
  switch (lifecycle) {
    case 'hypothesis': return 0.3;
    case 'active': return 0.5;
    case 'validated': return 0.8;
    case 'promoted': return 0.9;
    case 'canonical': return 0.95;
    case 'refuted': return 0.05;
    default: return 0.5;
  }
}

// ============================================================
// blocked_by merge, conflict ids
// ============================================================

/**
 * Three-way merge of a bead's blocked_by (spec R1, O15): a ref added on either side since the last sync is
 * kept, a ref removed on either side is dropped. No base (never synced) -> union, so nothing is removed.
 * Order: local first, then remote-only refs.
 */
export function mergeBlockedBy(base: string[] | undefined, local: string[] = [], remote: string[] = []): string[] {
  const L = new Set(local);
  const R = new Set(remote);
  const B = base ? new Set(base) : null;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const ref of [...local, ...remote]) {
    if (seen.has(ref)) continue;
    seen.add(ref);
    if (B && B.has(ref) && (!L.has(ref) || !R.has(ref))) continue;
    out.push(ref);
  }
  return out;
}

/** sync_ids listed in .conflicts.json; missing or unparseable file -> empty set. */
export function readConflictIds(syncDir: string): Set<string> {
  const path = join(syncDir, '.conflicts.json');
  if (!existsSync(path)) return new Set();
  try {
    const arr = JSON.parse(readFileSync(path, 'utf-8')) as Array<{ sync_id?: unknown }>;
    return new Set(arr.map((c) => c.sync_id).filter((s): s is string => typeof s === 'string'));
  } catch {
    return new Set();
  }
}

// ============================================================
// Conflict report formatting
// ============================================================

/** Loose on purpose: `src/cli.ts` passes its own JSON type until A5. */
export interface ConflictLike {
  sync_id: string;
  summary: string;
  kind?: string;
  fields?: string[];
  local_updated?: string;
  remote_updated?: string;
}

/**
 * Format a box-styled conflict report for terminal display.
 * This report is unsuppressible — a conflict must be resolved by a human.
 */
export function formatConflictReport(conflicts: ConflictLike[]): string {
  if (conflicts.length === 0) return '';

  const lines: string[] = [];
  const width = 55;
  const hr = '─'.repeat(width);
  const row = (s: string): string => `│ ${s.padEnd(width - 1)}│`;

  lines.push(`┌${hr}┐`);
  lines.push(row('SYNC CONFLICT — requires human resolution'));
  lines.push(`├${hr}┤`);

  for (let i = 0; i < conflicts.length; i++) {
    const c = conflicts[i];
    const truncSummary = c.summary.length > 30
      ? c.summary.slice(0, 27) + '...'
      : c.summary;
    const shortId = c.sync_id.length > 8
      ? c.sync_id.slice(0, 8)
      : c.sync_id;

    const localDate = (c.local_updated ?? '').slice(0, 10) || '-';
    const remoteDate = (c.remote_updated ?? '').slice(0, 10) || '-';
    const fields = c.fields && c.fields.length > 0 ? ` (${c.fields.join(', ')})` : '';

    lines.push(row(`chunk ${shortId} "${truncSummary}"`));
    lines.push(row(`  kind:   ${c.kind ?? 'edit'}${fields}`));
    lines.push(row(`  local:  ${localDate}   remote: ${remoteDate}`));
    lines.push(row(''));
    lines.push(row(`→ kg sync resolve ${shortId} keep-local`));
    lines.push(row(`→ kg sync resolve ${shortId} accept-remote`));

    if (i < conflicts.length - 1) {
      lines.push(row(''));
    }
  }

  lines.push(`└${hr}┘`);

  return lines.join('\n');
}
