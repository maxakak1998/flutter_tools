#!/usr/bin/env npx tsx

/**
 * One-time, optional backfill of lost current_issue anchor edges
 * (spec docs/superpowers/specs/2026-12-09-kg-links-design.md 6.4, owner decision 1 of section 14).
 *
 *   npx tsx scripts/backfill-bead-edges.ts --db <database file> [--out <file.tsv>]
 *       Dry run (the only mode a builder runs). The script copies --db (and <db>.wal if present) into a fresh
 *       temp folder, opens ONLY that copy, writes the candidate list and removes the copy. It never opens
 *       the path you give. A path inside a .knowledge-graph folder (any case) is refused first.
 *   npx tsx scripts/backfill-bead-edges.ts --apply <file.tsv> [--project <dir>]
 *       OWNER ONLY. Re-creates every line kept in the file as a manual RELATES_TO edge through the
 *       project's daemon (knowledge_link), which exports the edge file. Needs `npm run build` (dist/).
 *
 * Listed: RELATES_TO edges with auto_created 'true' from a non-bead chunk to a bead whose chunk was
 * created while the bead was open (chunk.created_at >= bead.created_at and, for a closed bead,
 * chunk.created_at <= bead.updated_at). Never listed: bead-to-bead edges, chunks of the operational or
 * entity-index layer (never exported), pairs that already have a manual edge. A vector link made when a
 * later chunk was stored looks exactly like an anchor edge: the owner's review is that filter.
 */

import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join, resolve, sep } from 'path';
import { fileURLToPath } from 'url';
import type { IStorage } from '../src/storage/interface.js';
import type { StoredChunk } from '../src/types.js';

const EXCLUDED_LAYERS = ['operational', 'entity-index'];
const DEFAULT_OUT = '/tmp/kg-backfill/candidates.tsv';

export interface BackfillCandidate {
  chunkId: string;
  beadId: string;
  beadRef: string;
  beadStatus: string;
  chunkCreatedAt: string;
  beadCreatedAt: string;
  beadUpdatedAt: string;
  chunkCategory: string;
  chunkSummary: string;
}

export async function listBackfillCandidates(storage: IStorage): Promise<BackfillCandidate[]> {
  const beads = new Map<string, StoredChunk>();
  for (const c of await storage.listChunks({ category: 'issue' }, 100000)) {
    if (c.issue_ref) beads.set(c.id, c);
  }
  const allEdges = await storage.getAllEdges();
  const edges = allEdges.filter((e) => e.relation === 'relates_to');
  const manualPairs = new Set<string>(); // a manual edge of ANY relation, either direction, excludes the pair
  for (const e of allEdges) {
    if (e.auto_created !== true) {
      manualPairs.add(`${e.from}>${e.to}`);
      manualPairs.add(`${e.to}>${e.from}`);
    }
  }
  const seen = new Set<string>();
  const out: BackfillCandidate[] = [];
  for (const e of edges) {
    if (e.auto_created !== true) continue;
    const bead = beads.get(e.to);
    if (!bead || beads.has(e.from)) continue; // only chunk -> bead, never bead -> bead
    const key = `${e.from}>${e.to}`;
    if (seen.has(key) || manualPairs.has(key)) continue;
    seen.add(key);
    const chunk = await storage.getChunk(e.from);
    if (!chunk || EXCLUDED_LAYERS.includes(chunk.layer ?? '')) continue;
    if (chunk.created_at < bead.created_at) continue;
    if (bead.issue_status === 'closed' && chunk.created_at > bead.updated_at) continue;
    out.push({
      chunkId: chunk.id,
      beadId: bead.id,
      beadRef: bead.issue_ref,
      beadStatus: bead.issue_status,
      chunkCreatedAt: chunk.created_at,
      beadCreatedAt: bead.created_at,
      beadUpdatedAt: bead.updated_at,
      chunkCategory: chunk.category,
      chunkSummary: chunk.summary,
    });
  }
  return out.sort((a, b) => a.beadRef.localeCompare(b.beadRef) || a.chunkCreatedAt.localeCompare(b.chunkCreatedAt));
}

export function toTsv(rows: BackfillCandidate[]): string {
  const clean = (s: string) => s.replace(/[\t\r\n]+/g, ' ');
  const head = '# chunk_id\tbead_id\tbead_ref\tbead_status\tchunk_created_at\tbead_window\tchunk_category\tchunk_summary';
  const lines = rows.map((r) => [
    r.chunkId, r.beadId, r.beadRef, r.beadStatus, r.chunkCreatedAt,
    `${r.beadCreatedAt}..${r.beadStatus === 'closed' ? r.beadUpdatedAt : 'open'}`,
    r.chunkCategory, clean(r.chunkSummary),
  ].join('\t'));
  return [head, ...lines].join('\n') + '\n';
}

/** Lines the owner kept: `chunk_id<TAB>bead_id<TAB>...`; `#` comments and blank lines are skipped. */
export function parseKeptEdges(text: string): Array<{ chunkId: string; beadId: string }> {
  const out: Array<{ chunkId: string; beadId: string }> = [];
  text.split('\n').forEach((line, i) => {
    if (!line.trim() || line.startsWith('#')) return;
    const cols = line.split('\t');
    if (cols.length < 3 || !cols[0] || !cols[1]) {
      throw new Error(`line ${i + 1}: expected chunk_id<TAB>bead_id<TAB>bead_ref..., got "${line.slice(0, 80)}"`);
    }
    out.push({ chunkId: cols[0], beadId: cols[1] });
  });
  return out;
}

/** Case-insensitive: macOS and Windows volumes are, and a typed path keeps the typed case. */
export function isInsideKgDir(p: string): boolean {
  return resolve(p).toLowerCase().split(sep).includes('.knowledge-graph');
}

async function dryRun(dbPath: string, outPath: string): Promise<void> {
  // .native asks the OS for the on-disk case; it throws ENOENT on a missing path: never create an empty database.
  const real = realpathSync.native(dbPath);
  if (isInsideKgDir(real)) {
    console.error(`Refusing ${dbPath}: it is inside a .knowledge-graph folder. Pass a copy of the database file instead.`);
    process.exit(2);
  }
  // The guard above is only a first refusal (a hardlink has another path but the same inode). The real safety:
  // the script copies the file (and its .wal) into a fresh temp folder and opens ONLY that copy, so the path
  // the user gave is never opened (Kuzu runs migrations and a checkpoint on open/close).
  const tmp = mkdtempSync(join(tmpdir(), 'kg-backfill-'));
  try {
    const copy = join(tmp, 'knowledge');
    copyFileSync(real, copy);
    if (existsSync(`${real}.wal`)) copyFileSync(`${real}.wal`, `${copy}.wal`);
    const { createStorage } = await import('../src/storage/interface.js');
    const storage = await createStorage('kuzu', copy);
    let rows: BackfillCandidate[];
    try {
      rows = await listBackfillCandidates(storage);
    } finally {
      await storage.close();
    }
    writeCandidates(rows, outPath);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

function writeCandidates(rows: BackfillCandidate[], outPath: string): void {
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, toTsv(rows));
  const beadCount = new Set(rows.map((r) => r.beadRef)).size;
  console.log(`${rows.length} candidate edge(s) over ${beadCount} bead(s) written to ${outPath} (dry run: only the copy was opened)`);
}

async function apply(listPath: string, projectDir: string): Promise<void> {
  const kept = parseKeptEdges(readFileSync(listPath, 'utf-8'));
  if (kept.length === 0) { console.error(`No edges in ${listPath}: nothing to apply.`); process.exit(2); }
  const { ensureDaemon } = await import('../dist/daemon-manager.js');
  const { discoverProject } = await import('../dist/project.js');
  const { loadConfig } = await import('../dist/config.js');
  const { rpcCall } = await import('../dist/client.js');
  const project = discoverProject(projectDir);
  if (!project) { console.error(`No .knowledge-graph/ in ${projectDir}`); process.exit(1); }
  const url = await ensureDaemon(project, loadConfig());
  let linked = 0;
  let failedCount = 0;
  for (const k of kept) {
    try {
      await rpcCall(url, 'knowledge_link', {
        client_session_id: 'backfill-bead-edges', source_id: k.chunkId, target_id: k.beadId, relation: 'relates_to',
      });
      linked++;
      console.log(`LINKED ${k.chunkId} -> ${k.beadId}`);
    } catch (e) {
      failedCount++;
      console.log(`FAILED ${k.chunkId} -> ${k.beadId}: ${e instanceof Error ? e.message : e}`);
    }
  }
  console.log(`applied: ${linked}, failed: ${failedCount}`);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const val = (flag: string) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
  const applyPath = val('--apply');
  const db = val('--db');
  if (applyPath && db) { console.error('Pick one of --db (dry run) / --apply'); process.exit(2); }
  if (applyPath) return apply(applyPath, val('--project') ?? process.cwd());
  if (!db) {
    console.error('Usage: npx tsx scripts/backfill-bead-edges.ts --db <database file; the script works on its own temp copy> [--out <file.tsv>]');
    console.error('       npx tsx scripts/backfill-bead-edges.ts --apply <file.tsv> [--project <dir>]   (owner only)');
    process.exit(2);
  }
  return dryRun(db, val('--out') ?? DEFAULT_OUT);
}

// Run only when executed, not when imported by scripts/links-anchor-test.ts.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(() => process.exit(0), (e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
}
