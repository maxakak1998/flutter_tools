/**
 * Captured evidence (spec 7.4, 9.2): the run ledger `runs/<id>.json` + `.log`, manual
 * checks, hotfix claims. Part 2 (task C4) adds statuses and the evidence-file sync.
 * Prints nothing: the caller passes `onOutput` to tee a run to the terminal.
 */
import { spawn } from 'child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { canonicalJson, diffHash, isDirty, sha256Hex } from './diff-hash.js';
import { getRuntimeVersion } from '../version.js';
import { writePacket, type PacketJson } from './packet-store.js';

export interface RunRecord {
  schema: 'kg-pr-run/1';
  id: string;
  kind: 'run' | 'manual';
  rows: string[];
  command?: string;
  steps?: string;
  observed?: string;
  by?: string;
  exit_code: number;
  started_at: string;
  duration_ms: number;
  output_sha256?: string;
  output_bytes?: number;
  tail?: string;
  diff_hash: string;
  head_sha: string;
  dirty: boolean;
  kg_version: string;
}

export const RUNS_DIR = 'runs';

export function recordId(rec: Partial<RunRecord> | Record<string, unknown>): string {
  const { id: _drop, ...rest } = rec as Record<string, unknown>;
  void _drop;
  return `r-${sha256Hex(canonicalJson(rest)).slice(0, 8)}`;
}

export interface Ledger { records: RunRecord[]; bad: { file: string; reason: string }[] }

export function loadLedger(packetDir: string): Ledger {
  const dir = join(packetDir, RUNS_DIR);
  const records: RunRecord[] = [];
  const bad: { file: string; reason: string }[] = [];
  if (!existsSync(dir)) return { records, bad };
  for (const name of readdirSync(dir).filter(n => n.endsWith('.json')).sort()) {
    const file = `${RUNS_DIR}/${name}`;
    let rec: RunRecord;
    try { rec = JSON.parse(readFileSync(join(dir, name), 'utf-8')) as RunRecord; }
    catch (e) { bad.push({ file, reason: `does not parse: ${(e as Error).message}` }); continue; }
    if (recordId(rec) !== rec.id || name !== `${rec.id}.json`) { bad.push({ file, reason: 'the record does not match its id (edited after capture)' }); continue; }
    records.push(rec);
  }
  records.sort((a, b) => (a.started_at === b.started_at ? a.id.localeCompare(b.id) : a.started_at.localeCompare(b.started_at)));
  return { records, bad };
}

export function quoteArg(a: string): string {
  return /^[A-Za-z0-9_/.=:,+@%-]+$/.test(a) ? a : JSON.stringify(a);
}

export class DirtyTreeError extends Error {}

export interface CaptureOptions {
  root: string; packetDir: string; packet: PacketJson; remote: string;
  rows: string[]; argv: string[]; allowDirty: boolean; tailLines: number;
  onOutput?: (chunk: Buffer, stream: 'out' | 'err') => void;
}

function saveRecord(packetDir: string, rec: Omit<RunRecord, 'id'>, output?: Buffer): RunRecord {
  const full = { ...rec, id: recordId(rec) } as RunRecord;
  mkdirSync(join(packetDir, RUNS_DIR), { recursive: true });
  writeFileSync(join(packetDir, RUNS_DIR, `${full.id}.json`), `${JSON.stringify(full, null, 2)}\n`);
  if (output) writeFileSync(join(packetDir, RUNS_DIR, `${full.id}.log`), output);
  return full;
}

function noteOriginHash(packetDir: string, packet: PacketJson, hash: string): void {
  if (packet.branch === packet.origin_branch && !packet.origin_diff_hashes.includes(hash)) {
    packet.origin_diff_hashes.push(hash);
    writePacket(packetDir, packet);
  }
}

export async function captureRun(o: CaptureOptions): Promise<{ record: RunRecord; exitCode: number }> {
  if (o.argv.length === 0) throw new Error('no command after --');
  const dirty = isDirty(o.root);
  if (dirty && !o.allowDirty) throw new DirtyTreeError('the working tree has changes outside the KG data folders; commit them, or pass --allow-dirty (such a run never proves a row)');
  const d = diffHash(o.root, o.remote, o.packet.target);
  const started = new Date();
  const chunks: Buffer[] = [];
  const exitCode = await new Promise<number>((resolveExit) => {
    const child = spawn(o.argv[0], o.argv.slice(1), { cwd: o.root, stdio: ['inherit', 'pipe', 'pipe'] });
    child.stdout.on('data', (c: Buffer) => { chunks.push(c); o.onOutput?.(c, 'out'); });
    child.stderr.on('data', (c: Buffer) => { chunks.push(c); o.onOutput?.(c, 'err'); });
    child.on('error', (e) => { const b = Buffer.from(`${e.message}\n`); chunks.push(b); o.onOutput?.(b, 'err'); resolveExit(127); });
    child.on('close', (code, signal) => resolveExit(code ?? (signal ? 128 : 1)));
  });
  const output = Buffer.concat(chunks);
  const lines = output.toString('utf-8').replace(/\n$/, '').split('\n');
  const tail = o.tailLines > 0 && output.length > 0 ? lines.slice(-o.tailLines).join('\n') : '';
  const record = saveRecord(o.packetDir, {
    schema: 'kg-pr-run/1', kind: 'run', rows: o.rows, command: o.argv.map(quoteArg).join(' '),
    exit_code: exitCode, started_at: started.toISOString(), duration_ms: Math.round(Date.now() - started.getTime()),
    output_sha256: sha256Hex(output), output_bytes: output.length, tail,
    diff_hash: d.hash, head_sha: d.range.head, dirty, kg_version: getRuntimeVersion(),
  }, output);
  noteOriginHash(o.packetDir, o.packet, d.hash);
  return { record, exitCode };
}

export function recordManual(o: { root: string; packetDir: string; packet: PacketJson; remote: string; rows: string[]; steps: string; observed: string; held: boolean; by: string }): RunRecord {
  const d = diffHash(o.root, o.remote, o.packet.target);
  const record = saveRecord(o.packetDir, {
    schema: 'kg-pr-run/1', kind: 'manual', rows: o.rows, steps: o.steps, observed: o.observed, by: o.by,
    exit_code: o.held ? 0 : 1, started_at: new Date().toISOString(), duration_ms: 0,
    diff_hash: d.hash, head_sha: d.range.head, dirty: isDirty(o.root), kg_version: getRuntimeVersion(),
  });
  noteOriginHash(o.packetDir, o.packet, d.hash);
  return record;
}

/** Next `<prefix>-n` claim (spec 12.2); the prefix is the evidence table's `claim_id_prefix`. */
export function addClaim(packetDir: string, packet: PacketJson, text: string, prefix: string): string {
  const max = packet.claims.reduce((m, c) => Math.max(m, Number(c.id.split('-')[1]) || 0), 0);
  const id = `${prefix}-${max + 1}`;
  packet.claims.push({ id, text });
  writePacket(packetDir, packet);
  return id;
}

import { existsSync as exists2 } from 'fs';
import { parseFile, type Item, type ParsedFile, type ParsedSection } from './roles-parse.js';
import { renderSkeleton, tableRow } from './render.js';
import { getSetting } from './settings.js';
import { loadPacketModel, type Opened, type PacketModel } from './packet-store.js';
import type { TableDecl, RoleSection } from './templates.js';

export type RowStatus = 'pass' | 'fail' | 'not_proven';
export interface ExpectedRow { id: string; text: string; derived: boolean; evIds: string[]; proofs: RunRecord[]; status: RowStatus; evidence: string }

export const BYPASS_PREFIX = '- Gate bypassed ';
export const DIFF_LINE = /^Diff hash: (sha256:[0-9a-f]{64}) /;

/** The latest record per command (manual: per steps) whose rows name `id`. */
export function latestProofs(id: string, records: RunRecord[]): RunRecord[] {
  const byKey = new Map<string, RunRecord>();
  for (const r of records) {
    if (!r.rows.includes(id)) continue;
    byKey.set(r.kind === 'run' ? `run:${r.command}` : `manual:${r.steps}`, r); // records are oldest first
  }
  return [...byKey.values()];
}

export function directStatus(proofs: RunRecord[], hash: string): RowStatus {
  if (proofs.some(p => p.diff_hash === hash && p.exit_code !== 0)) return 'fail';
  if (proofs.length > 0 && proofs.every(p => p.exit_code === 0 && !p.dirty && p.diff_hash === hash)) return 'pass';
  return 'not_proven';
}

/** EV items serving requirement `rid` directly or through one of its edge cases. */
export function evidenceFor(rid: string, model: PacketModel): Item[] {
  const edges = (model.byRole.edge_cases ?? []).filter(e => e.refs.includes(rid)).map(e => e.id);
  return (model.byRole.evidence_required ?? []).filter(ev => ev.refs.includes(rid) || ev.refs.some(r => edges.includes(r)));
}

function proofCell(p: RunRecord): string {
  return p.kind === 'run' ? `run:${p.id} ${p.command}, exit ${p.exit_code}` : `manual:${p.id} ${p.by}, exit ${p.exit_code}`;
}

export function evidenceTable(o: Pick<Opened, 'set'>, model: PacketModel): TableDecl | null {
  if (!model.evidenceName) return null;
  return (o.set.roles[model.evidenceName].sections ?? []).find(s => s.table)?.table ?? null;
}

export function computeRows(o: Pick<Opened, 'set' | 'packet'>, model: PacketModel, records: RunRecord[], hash: string): ExpectedRow[] {
  const table = evidenceTable(o, model);
  if (!table) return [];
  const present = (table.rows_for ?? []).filter(role => (model.byRole[role] ?? []).length > 0);
  const direct = (id: string, text: string): ExpectedRow => {
    const proofs = latestProofs(id, records);
    return { id, text, derived: false, evIds: [], proofs, status: directStatus(proofs, hash), evidence: proofs.map(proofCell).join('; ') };
  };
  if (present.length === 0) return o.packet.claims.map(c => direct(c.id, c.text));
  const rows: ExpectedRow[] = [];
  for (const role of table.rows_for ?? []) {
    for (const it of model.byRole[role] ?? []) {
      if (role !== 'requirements') { rows.push(direct(it.id, it.text)); continue; }
      const evs = evidenceFor(it.id, model);
      const st = evs.map(ev => directStatus(latestProofs(ev.id, records), hash));
      const status: RowStatus = st.includes('fail') ? 'fail' : st.length > 0 && st.every(s => s === 'pass') ? 'pass' : 'not_proven';
      rows.push({ id: it.id, text: it.text, derived: true, evIds: evs.map(e => e.id), proofs: evs.flatMap(ev => latestProofs(ev.id, records)), status, evidence: evs.map(e => e.id).join(', ') });
    }
  }
  return rows;
}

export function rowCells(table: TableDecl, row: ExpectedRow, textCells: Record<string, string> = {}): string[] {
  return table.columns.map(c => c.role === 'requirement' ? `[${row.id}] ${row.text}`
    : c.role === 'evidence' ? row.evidence
    : c.role === 'status' ? table.status_words[row.status]
    : textCells[c.header] ?? '');
}

export function renderTestResultBody(o: { hash: string; targetRef: string; base: string; head: string; mode: string; beadRef: string; records: RunRecord[] }): string[] {
  const lines = [`Diff hash: ${o.hash} (base ${o.targetRef} ${o.base}, head ${o.head})`];
  if (o.mode === 'hotfix') lines.push(`Bead: ${o.beadRef}`);
  for (const r of o.records) {
    if (r.kind === 'run') {
      lines.push(`- run:${r.id} exit ${r.exit_code} at ${r.started_at}: ${r.command}`);
      for (const t of (r.tail ?? '').split('\n').filter(x => x.length > 0)) lines.push(`    ${t}`);
    } else {
      lines.push(`- manual:${r.id} exit ${r.exit_code} at ${r.started_at} by ${r.by}`);
      lines.push(`    steps: ${r.steps}`);
      lines.push(`    seen: ${r.observed}`);
    }
  }
  return lines;
}

export function renderRelated(packet: { related: { ref: string; relation: string }[] }): string {
  return packet.related.length ? packet.related.map(r => `${r.ref} (${r.relation})`).join(', ') : 'none';
}

export function bypassLines(packet: { gate_bypass: { at: string; reason: string; command: string }[] }): string[] {
  return packet.gate_bypass.map(b => `${BYPASS_PREFIX}${b.at}: ${b.reason} (${b.command})`);
}

export function sectionOf(pf: ParsedFile, role: string): ParsedSection | undefined {
  return pf.sections.find(s => s.decl.role === role);
}

function trimEndBlank(lines: string[]): string[] {
  const c = [...lines];
  while (c.length && c[c.length - 1].trim() === '') c.pop();
  return c;
}

/** Rewrite the computed parts of the evidence file (spec 9.2) and nothing else. */
export async function syncEvidence(o: Opened, sessionId?: string): Promise<{ path: string; changed: boolean }> {
  const model = o.model ?? await loadPacketModel(o, sessionId);
  const name = model.evidenceName;
  if (!name) throw new Error('no file of this mode declares evidence_table');
  const roles = o.set.roles[name];
  const table = evidenceTable(o, model) as TableDecl;
  const path = join(o.dir, `${name}.md`);
  if (!exists2(path) || readFileSync(path, 'utf-8').trim() === '') writeFileSync(path, renderSkeleton(roles, o.packet.title));
  const before = readFileSync(path, 'utf-8');
  const pf = parseFile(name, before, roles);
  const lines = before.replace(/\r\n/g, '\n').split('\n');
  const d = diffHash(o.project.projectDir, String(getSetting(o.settings, 'pr.remote')), o.packet.target);
  const records = loadLedger(o.dir).records;
  const rows = computeRows(o, model, records, d.hash);
  const edits: { start: number; end: number; lines: string[] }[] = [];

  const partValue: Record<string, string> = { change_ref: o.packet.change.url || o.packet.branch, commit_ref: d.range.head, related: renderRelated(o.packet) };
  for (const p of pf.parts) if (p.role in partValue) edits.push({ start: p.line, end: p.line, lines: [`${p.prefix} ${partValue[p.role]}`] });

  const pt = pf.tables[0];
  if (pt) {
    const textCells = new Map<string, Record<string, string>>();
    for (const r of pt.rows) if (r.id) {
      const keep: Record<string, string> = {};
      table.columns.forEach((c, i) => { if (c.role === 'text') keep[c.header] = r.cells[pt.headers.indexOf(c.header) === -1 ? i : pt.headers.indexOf(c.header)] ?? ''; });
      textCells.set(r.id, keep);
    }
    const start = (pt.separatorLine ?? pt.headerLine) + 1;
    edits.push({ start, end: pt.rows.length ? pt.endLine : start - 1, lines: rows.map(r => tableRow(rowCells(table, r, textCells.get(r.id)))) });
  }

  const tr = sectionOf(pf, 'test_result');
  if (tr) edits.push({ start: tr.headingLine + 1, end: tr.headingLine + tr.body.length, lines: renderTestResultBody({ hash: d.hash, targetRef: d.range.targetRef, base: d.range.base, head: d.range.head, mode: o.packet.mode, beadRef: o.packet.bead.ref, records }) });

  const notes = sectionOf(pf, 'notes');
  if (notes) {
    const kept = trimEndBlank(notes.body.filter(b => !b.text.startsWith(BYPASS_PREFIX)).map(b => b.text));
    edits.push({ start: notes.headingLine + 1, end: notes.headingLine + notes.body.length, lines: [...kept, ...bypassLines(o.packet)] });
  }

  for (const e of edits.sort((a, b) => b.start - a.start)) lines.splice(e.start - 1, e.end - e.start + 1, ...e.lines);
  let after = lines.join('\n');
  if (!after.endsWith('\n')) after += '\n';
  if (after !== before) writeFileSync(path, after);
  return { path, changed: after !== before };
}
