/**
 * `kg pr export` (spec 7.8, 8.6): the hand-over folder. Records the change's address, syncs the
 * evidence file, runs the gate, writes one Markdown file per slot and records the hashes in
 * `handed_over`. The `ci/` part is sub-project 6 (spec 16.2). Calls no host: the agent attaches the
 * files itself (D12, D14). Prints nothing.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import { approvalValid, type BeadRead } from './bead.js';
import { syncEvidence } from './evidence.js';
import { fullTemplateCheck } from './lint.js';
import { openPacket, OpenError, writePacket, type Opened, type PacketJson } from './packet-store.js';
import { packetHash, runGate } from './gate.js';
import type { RolesFile } from './templates.js';

export const HANDOVER_DIR = 'handover';
/** Written into every folder an export fills, so a later export may empty it, and no other folder. */
export const HANDOVER_MARK = '.kg-pr-handover';

export interface ExportOptions {
  root: string; url?: string; out?: string; draft: boolean;
  sessionId?: string; userFile?: string; env?: NodeJS.ProcessEnv; now?: Date;
}
export interface ExportRun { exitCode: number; dir: string; files: string[]; lines: string[]; info: string[] }

/** Spec 8.6: title line, blank, the description as stored, blank, `---`, the footer (this tool's fixed keys). */
export function renderEpicFile(roles: RolesFile, bead: BeadRead, packet: Pick<PacketJson, 'scope' | 'related'>): string {
  const head = roles.title ? roles.title.line.replace('{name}', bead.title) : bead.title;
  const a = bead.approval;
  const approved = !a ? 'no' : approvalValid(bead) ? `${a.by} on ${a.at} (content ${a.content_sha256})` : `no (void: edited after ${a.by} approved it)`;
  const lines = [head, ''];
  if (bead.description) lines.push(bead.description, '');
  lines.push('---', `Bead: ${bead.ref}`, `Source: ${bead.source || 'none'}`, `Approved: ${approved}`, `Version: ${bead.version}`);
  if (packet.scope.length) {
    lines.push(`This change delivers: ${packet.scope.join(', ')}`);
    for (const r of packet.related) if (r.carries.length) lines.push(`${r.carries.join(', ')}: ${r.ref} (${r.relation})`);
  }
  return `${lines.join('\n')}\n`;
}

export async function runExport(eo: ExportOptions): Promise<ExportRun> {
  let o: Opened;
  try { o = await openPacket({ root: eo.root, sessionId: eo.sessionId, userFile: eo.userFile, env: eo.env, parse: true, check: fullTemplateCheck }); }
  catch (e) { if (e instanceof OpenError) return { exitCode: e.exitCode, dir: '', files: [], lines: e.lines, info: [] }; throw e; }
  const info: string[] = [...o.notes];
  const dir = eo.out ?? join(o.dir, HANDOVER_DIR);
  if (existsSync(dir) && readdirSync(dir).length > 0 && !existsSync(join(dir, HANDOVER_MARK))) {
    return { exitCode: 2, dir, files: [], lines: [`export: ${dir} is not empty and no export wrote it | fix: pass a new or empty folder to --out`], info };
  }
  const at = (eo.now ?? new Date()).toISOString();
  // 7.8 step 1: record the address first (E6 then accepts only it)
  if (eo.url && eo.url !== o.packet.change.url) { o.packet.change = { url: eo.url, opened_at: at }; writePacket(o.dir, o.packet); }
  // step 2: the computed parts of the evidence file
  try { await syncEvidence(o, eo.sessionId); }
  catch (e) { info.push(`info: evidence sync failed: ${(e as Error).message.split('\n')[0]}`); }
  // step 3: the gate; a violation stops a ready export
  const gate = await runGate({ root: o.project.projectDir, packetId: o.packet.id, sessionId: eo.sessionId, userFile: eo.userFile, env: eo.env });
  info.push(...gate.info);
  if (gate.exitCode === 2 || gate.exitCode === 4 || (gate.exitCode !== 0 && !eo.draft)) return { exitCode: gate.exitCode, dir, files: [], lines: gate.lines, info };
  // the old folder goes only now that the gate let this export through
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  // step 4: one file per slot
  const files: string[] = [];
  const bead = o.model?.bead ?? null;
  for (const name of o.modeFiles) {
    const file = `${name}.md`;
    if (name === o.set.set.bead) {
      if (o.packet.mode !== 'full') continue;
      if (!bead) { info.push(`info: ${file} not written: bead ${o.packet.bead.ref} not found`); continue; }
      writeFileSync(join(dir, file), renderEpicFile(o.set.roles[name], bead, o.packet));
      files.push(file);
      continue;
    }
    if (!existsSync(join(o.dir, file))) { info.push(`info: ${file} not written: it does not exist`); continue; }
    copyFileSync(join(o.dir, file), join(dir, file));
    files.push(file);
  }
  const ph = packetHash(o, o.packet.mode === 'full' ? bead?.contentSha256 ?? null : null);
  const dh = gate.diff?.hash ?? '';
  // the Validation file only when its verdict is current and status equals model_status (7.7)
  const vFile = `${o.set.set.validation_file}.md`;
  const verdictPath = join(o.dir, 'verdict.json');
  if (existsSync(join(o.dir, vFile)) && existsSync(verdictPath)) {
    let v: { diff_hash?: string; packet_hash?: string; mode?: string; status?: string; model_status?: string } = {};
    try { v = JSON.parse(readFileSync(verdictPath, 'utf-8')); } catch { /* unreadable: treated as stale below */ }
    if (v.diff_hash !== dh || v.packet_hash !== ph || v.mode !== o.packet.mode) info.push(`info: ${vFile} not exported: its verdict is stale (kg pr validate)`);
    else if (v.status !== v.model_status) info.push(`info: ${vFile} not exported: status ${v.status} differs from the model's ${v.model_status}`);
    else { copyFileSync(join(o.dir, vFile), join(dir, vFile)); files.push(vFile); }
  }
  // step 6: record the hashes; a draft never touches handed_over.ready (S3 compares against it)
  const ready = eo.draft ? o.packet.handed_over.ready : { at, diff_hash: dh, packet_hash: ph };
  o.packet.handed_over = { at, diff_hash: dh, packet_hash: ph, draft: eo.draft, ready };
  writePacket(o.dir, o.packet);
  writeFileSync(join(dir, HANDOVER_MARK), `${JSON.stringify({ packet: o.packet.id, at, draft: eo.draft })}\n`);
  const lines = [`${eo.draft ? 'draft hand-over' : 'hand-over'} written to ${dir}`, ...files.map(f => `  ${f}`)];
  if (gate.exitCode !== 0) lines.push(`draft: the gate is not passed (${gate.lines.length} problems); the files hold what exists`, ...gate.lines);
  return { exitCode: 0, dir, files, lines, info };
}
