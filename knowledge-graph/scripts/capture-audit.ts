#!/usr/bin/env npx tsx
/**
 * Capture audit (bead knowle-7ztnu3i): per closed bead, the decisions, learnings and rules it produced, plus the
 * captures linked to no bead. READ ONLY: it reads the sync folder, the session audit logs and activity.log, and
 * calls only the read methods `issue_show` and `knowledge_list` of an already running daemon (never starts one).
 *
 *   npx tsx scripts/capture-audit.ts --kg <.knowledge-graph folder> --sessions <sessions folder>
 *     --project <project folder> [--project ...] [--since 2026-12-09] [--no-daemon] [--out <file>]
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'fs';
import { basename, join } from 'path';

export interface AuditOptions {
  kg: string;
  sessions: string;
  projects: string[];
  since: string;
}

/** A daemon that answers read methods only. null = no daemon: the local columns read `unknown`. */
export type ReadRpc = (method: 'issue_show' | 'knowledge_list', params: Record<string, unknown>) => Promise<any>;

interface SyncChunk {
  sync_id: string; category: string; issue_ref?: string; issue_status?: string;
  created_at?: string; updated_at?: string; summary?: string; tags?: string[];
}
interface Linked { id: string; category: string; created_at: string; tags: string[]; summary: string }
type Kind = 'decision' | 'learning' | 'rule';

const CAPTURE_TOOLS: Record<string, Kind> = { decision_record: 'decision', life_store: 'learning', knowledge_store: 'rule' };
const READ_METHODS = new Set(['issue_show', 'knowledge_list']);

const epicOf = (ref: string): string => ref.split('/')[0];
const isStep = (ref: string): boolean => ref.includes('/');

export function kindOf(c: { category: string; tags?: string[]; layer?: string }): Kind {
  if (c.layer === 'operational' || (c.tags ?? []).some(t => t.startsWith('life:'))) return 'learning';
  return c.category === 'decision' ? 'decision' : 'rule';
}

function readJsonDir<T>(dir: string): { items: T[]; skipped: number } {
  const items: T[] = [];
  let skipped = 0;
  if (!existsSync(dir)) return { items, skipped };
  for (const name of readdirSync(dir).sort()) {
    if (!name.endsWith('.json')) continue;
    try { items.push(JSON.parse(readFileSync(join(dir, name), 'utf-8'))); } catch { skipped++; }
  }
  return { items, skipped };
}

function readJsonLines(file: string): { lines: any[]; skipped: number } {
  const lines: any[] = [];
  let skipped = 0;
  if (!existsSync(file)) return { lines, skipped };
  for (const l of readFileSync(file, 'utf-8').split('\n')) {
    if (!l.trim()) continue;
    try { lines.push(JSON.parse(l)); } catch { skipped++; }
  }
  return { lines, skipped };
}

const cell = (n: number | null): string => (n === null ? 'unknown' : String(n));

export async function buildReport(opts: AuditOptions, rpc: ReadRpc | null): Promise<string> {
  const { since } = opts;
  // --- Sync folder: beads, captures, edges ---
  const chunks = readJsonDir<SyncChunk>(join(opts.kg, 'sync', 'chunks'));
  const edges = readJsonDir<{ from_sync_id: string; to_sync_id: string }>(join(opts.kg, 'sync', 'edges'));
  const bySync = new Map(chunks.items.filter(c => c.sync_id).map(c => [c.sync_id, c]));
  const beads = chunks.items.filter(c => c.issue_ref);
  const closed = beads
    .filter(b => !isStep(b.issue_ref!) && b.issue_status === 'closed' && (b.updated_at ?? '') >= since)
    .sort((a, b) => (a.updated_at ?? '').localeCompare(b.updated_at ?? ''));

  // Synced decisions per Epic: an edge either way between a bead (or its step) and a decision chunk.
  const syncedDecisions = new Map<string, Set<string>>();
  for (const e of edges.items) {
    for (const [a, b] of [[e.from_sync_id, e.to_sync_id], [e.to_sync_id, e.from_sync_id]]) {
      const bead = bySync.get(a);
      const other = bySync.get(b);
      if (!bead?.issue_ref || !other || other.issue_ref || other.category !== 'decision') continue;
      const epic = epicOf(bead.issue_ref);
      const epicChunk = beads.find(x => x.issue_ref === epic);
      if ((other.created_at ?? '') < (epicChunk?.created_at ?? '')) continue;
      if (!syncedDecisions.has(epic)) syncedDecisions.set(epic, new Set());
      syncedDecisions.get(epic)!.add(other.sync_id);
    }
  }

  // --- Local database through the daemon: linked chunks of every bead (steps fold to their Epic) ---
  const localLinked = new Map<string, Map<string, Linked>>();   // epic -> id -> chunk
  const localUnknown = new Set<string>();                      // epics whose issue_show failed
  const allLinked = new Set<string>();
  const present = new Map<string, { category: string; summary: string; tags: string[]; layer?: string }>();
  if (rpc) {
    for (const b of beads) {
      const epic = epicOf(b.issue_ref!);
      let res: any;
      try { res = await rpc('issue_show', { issue_ref: b.issue_ref }); } catch { localUnknown.add(epic); continue; }
      if (!localLinked.has(epic)) localLinked.set(epic, new Map());
      for (const l of (res?.linked ?? []) as Linked[]) {
        if (l.category === 'issue') continue;
        allLinked.add(l.id);
        localLinked.get(epic)!.set(l.id, l);
      }
    }
    for (const filters of [{}, { layer: 'operational' }]) {
      const res = await rpc('knowledge_list', { filters, limit: 1_000_000 });
      for (const c of res?.chunks ?? []) present.set(c.id, c);
    }
  }

  // --- Audit logs: this project's capture calls since `since` ---
  const projectOf = new Map<string, string>();
  const rootProject = (root: string): string => {
    if (!projectOf.has(root)) {
      let dir = '';
      try { dir = JSON.parse(readFileSync(join(opts.sessions, `${root}.json`), 'utf-8')).project_dir ?? ''; } catch { /* none */ }
      projectOf.set(root, dir);
    }
    return projectOf.get(root)!;
  };
  const ours = (root: string): boolean => {
    const dir = rootProject(root);
    return dir !== '' && opts.projects.some(p => dir === p || dir.startsWith(p.endsWith('/') ? p : `${p}/`));
  };
  const calls: Record<string, number> = { decision_record: 0, life_store: 0, knowledge_store: 0, issue_close: 0 };
  const captures: Array<{ id: string; tool: string; ts: string }> = [];
  let auditSkipped = 0;
  const auditFiles = existsSync(opts.sessions) ? readdirSync(opts.sessions).filter(f => f.endsWith('.audit.jsonl')).sort() : [];
  for (const f of auditFiles) {
    const { lines, skipped } = readJsonLines(join(opts.sessions, f));
    auditSkipped += skipped;
    for (const l of lines) {
      if (l.ok !== true || !(l.tool in calls) || (l.ts ?? '') < since || !ours(l.root_id ?? '')) continue;
      calls[l.tool]++;
      if (l.tool in CAPTURE_TOOLS) for (const id of l.refs ?? []) captures.push({ id, tool: l.tool, ts: l.ts });
    }
  }

  // --- activity.log: turns that ended with edits ---
  let turns = 0;
  let oldTurns = 0; // lines of the removed Stop hook (they hold kg_consulted): their count was the session's edits so far
  const turnSessions = new Set<string>();
  let activitySkipped = 0;
  for (const name of ['activity.log.1', 'activity.log']) {
    const { lines, skipped } = readJsonLines(join(opts.kg, name));
    activitySkipped += skipped;
    for (const l of lines) {
      if (l.event !== 'turn_stop' || !(Number(l.edits) > 0) || (l.ts ?? '') < since) continue;
      if ('kg_consulted' in l) oldTurns++;
      else { turns++; turnSessions.add(l.session); }
    }
  }

  // --- Report ---
  const out: string[] = [];
  out.push('# Capture audit', '');
  out.push(`KG folder: ${basename(join(opts.kg, '..'))}/${basename(opts.kg)}; since ${since}; local database: ${rpc ? 'read through the running daemon' : 'not read (no daemon): local counts are unknown'}.`, '');

  out.push('## 1. Captures per closed bead', '');
  out.push('Beads: not a step, status closed, last updated on or after the start date (sync folder). A capture counts for a bead when an edge joins it to the bead or one of its steps and it was created on or after the bead. Learnings: tag `life:*` or the operational layer; decisions: category decision; rules: any other category. Decisions, learnings, rules and linked earlier come from the local database (`issue_show`); "Decisions in sync" from the synced edges.', '');
  out.push('| Bead | Last update | Title | Decisions | Learnings | Rules | Linked earlier | Decisions in sync |');
  out.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
  const noCapture: string[] = [];
  const totals = { decision: 0, learning: 0, rule: 0, earlier: 0, synced: 0 };
  for (const b of closed) {
    const ref = b.issue_ref!;
    const known = rpc !== null && !localUnknown.has(ref);
    const counts = { decision: 0, learning: 0, rule: 0, earlier: 0 };
    for (const l of localLinked.get(ref)?.values() ?? []) {
      if (l.created_at < (b.created_at ?? '')) counts.earlier++;
      else counts[kindOf(l)]++;
    }
    const synced = syncedDecisions.get(ref)?.size ?? 0;
    const produced = counts.decision + counts.learning + counts.rule;
    if (known) {
      totals.decision += counts.decision; totals.learning += counts.learning; totals.rule += counts.rule; totals.earlier += counts.earlier;
      if (produced === 0) noCapture.push(ref);
    } else if (synced === 0) noCapture.push(`${ref} (synced decisions only; local unknown)`);
    totals.synced += synced;
    const v = (n: number): string => cell(known ? n : null);
    out.push(`| ${ref} | ${(b.updated_at ?? '').slice(0, 10)} | ${(b.summary ?? '').replace(/\|/g, '/').slice(0, 70)} | ${v(counts.decision)} | ${v(counts.learning)} | ${v(counts.rule)} | ${v(counts.earlier)} | ${synced} |`);
  }
  const t = (n: number): string => cell(rpc ? n : null);
  out.push(`| **${closed.length} beads** | | | **${t(totals.decision)}** | **${t(totals.learning)}** | **${t(totals.rule)}** | **${t(totals.earlier)}** | **${totals.synced}** |`, '');

  out.push('## 2. Gaps', '');
  out.push('### Beads with no capture produced', '');
  out.push(noCapture.length ? noCapture.map(r => `- ${r}`).join('\n') : 'None.', '');
  out.push('### Captures linked to no bead', '');
  out.push('Captures: successful `decision_record`, `life_store` and `knowledge_store` audit lines on or after the start date whose root session\'s project folder is the given project. Linked: the id appears among the linked chunks of any bead or step (local database). Not found: the local database does not hold the id (deleted, or written to another database such as a worktree\'s).', '');
  if (!rpc) {
    out.push(`unknown: ${captures.length} captures, no daemon to read the links.`, '');
  } else {
    const orphans = captures.filter(c => !allLinked.has(c.id) && present.has(c.id));
    const missing = captures.filter(c => !present.has(c.id));
    const linkedCount = captures.length - orphans.length - missing.length;
    out.push(`${captures.length} captures: ${linkedCount} linked to a bead, ${orphans.length} linked to no bead, ${missing.length} not found.`, '');
    if (orphans.length) {
      out.push('| Id | Tool | Date | Kind | Summary |', '| --- | --- | --- | --- | --- |');
      for (const o of orphans) {
        const c = present.get(o.id)!;
        out.push(`| ${o.id.slice(0, 8)} | ${o.tool} | ${o.ts.slice(0, 10)} | ${kindOf(c)} | ${(c.summary ?? '').replace(/\|/g, '/').slice(0, 90)} |`);
      }
      out.push('');
    }
    if (missing.length) {
      const byTool = new Map<string, number>();
      for (const m of missing) byTool.set(m.tool, (byTool.get(m.tool) ?? 0) + 1);
      out.push(`Not found by tool: ${[...byTool].map(([k, n]) => `${k} ${n}`).join(', ')}.`, '');
    }
  }

  out.push('## 3. Totals since the start date', '');
  out.push('Source: the audit lines of this project\'s sessions (successful calls) and the `turn_stop` lines of activity.log.', '');
  out.push(`- decision_record: ${calls.decision_record}, life_store: ${calls.life_store}, knowledge_store: ${calls.knowledge_store}, issue_close: ${calls.issue_close}`);
  out.push(`- turns that ended with edits (turn_stop, edits > 0): ${turns} over ${turnSessions.size} sessions`);
  out.push(`- lines written the old way, not turns (they marked every later turn of a session with an edit): ${oldTurns}`);
  out.push(`- skipped (unparseable): chunks ${chunks.skipped}, edges ${edges.skipped}, audit lines ${auditSkipped}, activity lines ${activitySkipped}`, '');
  return out.join('\n');
}

/** The running daemon of the KG folder, read methods only; null when none answers for this project. */
export async function daemonReader(kg: string, sessionId: string): Promise<ReadRpc | null> {
  const portFile = join(kg, 'daemon.port');
  if (!existsSync(portFile)) return null;
  const url = `http://127.0.0.1:${parseInt(readFileSync(portFile, 'utf-8').trim(), 10)}`;
  let projectId = '';
  try { projectId = JSON.parse(readFileSync(join(kg, 'config.json'), 'utf-8')).project_id ?? ''; } catch { /* none */ }
  try {
    const h = await (await fetch(`${url}/health`, { signal: AbortSignal.timeout(2000) })).json() as { status?: string; project_id?: string };
    if (h.status !== 'ok' || (projectId && h.project_id !== projectId)) return null;
  } catch { return null; }
  return async (method, params) => {
    if (!READ_METHODS.has(method)) throw new Error(`capture-audit calls read methods only, not ${method}`);
    const res = await fetch(`${url}/rpc`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: { ...params, client_session_id: sessionId } }),
      signal: AbortSignal.timeout(30_000),
    });
    const body = await res.json() as { result?: unknown; error?: { message?: string } };
    if (body.error) throw new Error(body.error.message ?? 'rpc error');
    return body.result;
  };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const opts: AuditOptions = { kg: '', sessions: '', projects: [], since: '2026-12-09' };
  let out = '';
  let useDaemon = true;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--kg') opts.kg = args[++i];
    else if (a === '--sessions') opts.sessions = args[++i];
    else if (a === '--project') opts.projects.push(args[++i]);
    else if (a === '--since') opts.since = args[++i];
    else if (a === '--out') out = args[++i];
    else if (a === '--no-daemon') useDaemon = false;
    else { process.stderr.write(`unknown argument: ${a}\n`); process.exit(2); }
  }
  if (!opts.kg || !opts.sessions || opts.projects.length === 0) {
    process.stderr.write('usage: capture-audit.ts --kg <dir> --sessions <dir> --project <dir> [--since YYYY-MM-DD] [--no-daemon] [--out <file>]\n');
    process.exit(2);
  }
  const rpc = useDaemon ? await daemonReader(opts.kg, process.env.CLAUDE_CODE_SESSION_ID || 'capture-audit') : null;
  const report = await buildReport(opts, rpc);
  if (out) writeFileSync(out, report); else process.stdout.write(report);
}

if (process.argv[1] && basename(process.argv[1]) === 'capture-audit.ts') {
  main().catch(e => { process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`); process.exit(1); });
}
