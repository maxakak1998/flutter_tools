/**
 * `kg pr export` (spec 7.8, 8.6): the hand-over folder. Records the change's address, syncs the
 * evidence file, runs the gate, writes one Markdown file per slot and records the hashes in
 * `handed_over`; a ready export also records the hand-over row in the session state (workflow-tools W4).
 * The Epic file's footer names the bead's stored related beads (links L2).
 * Beside the Markdown files it writes `ci/` for a project's own CI gate (sub-project 6, spec 9.5). The folder is
 * `<pr.handover.dir>/<id>` (default `.knowledge-graph/packets`, or under `.knowledge-graph/reports/`), tracked, and
 * shared with the packet mirror (`mirrorPacket`, U5b), which writes the slot files and `packet.json` but never `ci/`. Calls no
 * host: the agent attaches the files itself (D12, D14). Prints nothing.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { join, resolve, sep } from 'path';
import { healthyDaemonUrl, type BeadProject, type BeadRead } from './bead.js';
import { cliSessionId, resolveRoot } from '../session-store.js';
import { briefsFromSync, relatedBeadsLine } from '../links/bead-links.js';
import { RUNS_DIR, syncEvidence } from './evidence.js';
import { fullTemplateCheck } from './lint.js';
import { getSetting } from './settings.js';
import { CI_DIR, firstSymlink, openPacket, OpenError, PACKET_FILE, readPacket, writePacket, type Opened, type PacketJson } from './packet-store.js';
import { packetHash, runGate } from './gate.js';
import { detectHost, hostCommand, remoteUrlOf, secretWarnings, writePrBody } from './pr-body.js';
import type { RolesFile } from './templates.js';

const asList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/** Written into every folder an export fills, so a later export may empty it, and no other folder. */
export const HANDOVER_MARK = '.kg-pr-handover';

export interface ExportOptions {
  root: string; url?: string; out?: string; draft: boolean;
  sessionId?: string; userFile?: string; env?: NodeJS.ProcessEnv; now?: Date;
}
export interface ExportRun { exitCode: number; dir: string; files: string[]; lines: string[]; info: string[] }

/** Spec 8.6: title line, blank, the description as stored, blank, `---`, the footer (this tool's fixed keys). */
export function renderEpicFile(roles: RolesFile, bead: BeadRead, packet: Pick<PacketJson, 'scope' | 'related'>, relatedBeads: string | null = null): string {
  const head = roles.title ? roles.title.line.replace('{name}', bead.title) : bead.title;
  const lines = [head, ''];
  if (bead.description) lines.push(bead.description, '');
  lines.push('---', `Bead: ${bead.ref}`, `Source: ${bead.source || 'none'}`, `Version: ${bead.version}`);
  if (relatedBeads) lines.push(relatedBeads); // links 7.5: stored links only, each marked confirmed or proposed
  if (packet.scope.length) {
    lines.push(`This change delivers: ${packet.scope.join(', ')}`);
    for (const r of packet.related) if (r.carries.length) lines.push(`${r.carries.join(', ')}: ${r.ref} (${r.relation})`);
  }
  return `${lines.join('\n')}\n`;
}

/** Workflow-tools W4 (design 7): the session-state row a ready export leaves. */
export interface HandOverRow { focus: string; next_step: string; refs: string[] }

export function handOverRow(packetId: string, beadRef: string, changeUrl: string): HandOverRow {
  let ref = changeUrl;
  try {
    const u = new URL(changeUrl);
    if (u.username || u.password) { u.username = ''; u.password = ''; ref = u.toString(); }
  } catch { /* not a URL: left as it is */ }
  return { focus: `Handed over ${packetId} for ${beadRef}`, next_step: 'wait for review; then kg pr feedback <file>', refs: ref ? [ref] : [] };
}

/** mech 2: the ready call printed when the row cannot be recorded. */
export function handOverCallLine(row: HandOverRow): string {
  return `next: record the hand-over: state_set_context ${JSON.stringify(row)}`;
}

/** U5b: the tracked folder of a packet when pr.handover.dir is empty (an empty value means this one, it cannot be unset). */
export const DEFAULT_HANDOVER_BASE = '.knowledge-graph/packets';

/**
 * The tracked folder of a packet (spec 16.1, decision 05566306, U5b): `<pr.handover.dir>/<packet id>`, which must
 * lie under `.knowledge-graph/packets/` or `.knowledge-graph/reports/` (both outside the diff hash, so the folder
 * can be committed in the change). The mirror and the export share it.
 */
export function handoverFolder(o: Pick<Opened, 'project' | 'settings' | 'packet'>): { dir: string; error: string } {
  const base = String(getSetting(o.settings, 'pr.handover.dir') ?? '').trim() || DEFAULT_HANDOVER_BASE;
  const dir = resolve(o.project.projectDir, base, o.packet.id);
  const allowed = ['packets', 'reports'].map(n => join(o.project.projectDir, '.knowledge-graph', n));
  if (!allowed.some(a => dir.startsWith(a + sep))) {
    return { dir, error: `export: pr.handover.dir "${base}" is not under .knowledge-graph/packets/ or .knowledge-graph/reports/, so committing the hand-over would change the diff hash | fix: set pr.handover.dir in .knowledge-graph/settings.json to a folder under .knowledge-graph/packets/ or .knowledge-graph/reports/` };
  }
  return { dir, error: '' };
}

/** What a run's command or output tail may hold that must not reach the default branch (ci/runs is committed). */
const SECRET_LIKE = [/(api[_-]?key|token|secret|password|passwd|bearer)\s*[=:]/i, /-----BEGIN/, /=\s*["']?[A-Za-z0-9+/_-]{32,}/];

/** Ids of the run records whose command or tail looks like a secret (spec 16.1); they are warned about, never altered (X3 hashes them). */
export function secretLikeRuns(runsDir: string): string[] {
  if (!existsSync(runsDir)) return [];
  const ids: string[] = [];
  for (const n of readdirSync(runsDir).filter(x => x.endsWith('.json'))) {
    let rec: { id?: string; command?: string; tail?: string } = {};
    try { rec = JSON.parse(readFileSync(join(runsDir, n), 'utf-8')); } catch { continue; }
    const text = `${rec.command ?? ''}\n${rec.tail ?? ''}`;
    if (SECRET_LIKE.some(re => re.test(text))) ids.push(rec.id ?? n.replace(/\.json$/, ''));
  }
  return ids;
}

/** Spec 7.8 step 5: `ci/packet.json`, `ci/runs/<id>.json` per ledger record (no .log), `ci/verdict.json` when Validation is required. Returns what it wrote. */
export function writeCi(o: Pick<Opened, 'dir' | 'settings'>, dir: string): string {
  const ci = join(dir, CI_DIR);
  mkdirSync(join(ci, RUNS_DIR), { recursive: true });
  copyFileSync(join(o.dir, PACKET_FILE), join(ci, PACKET_FILE));
  const runs = join(o.dir, RUNS_DIR);
  const names = existsSync(runs) ? readdirSync(runs).filter(n => n.endsWith('.json')) : [];
  for (const n of names) copyFileSync(join(runs, n), join(ci, RUNS_DIR, n));
  const parts = [PACKET_FILE, `${names.length} run records`];
  const verdict = join(o.dir, 'verdict.json');
  if (getSetting(o.settings, 'pr.gate.require_validation') === true && existsSync(verdict)) {
    copyFileSync(verdict, join(ci, 'verdict.json'));
    parts.push('verdict.json');
  }
  return parts.join(', ');
}

/**
 * mech 1: append the row through a healthy daemon of THIS project (never starts one), keyed by the
 * root of `sessionId` like every MCP call (the row carries no current_issue, so the anchor stays).
 * False when there is no session id, no healthy daemon, or the daemon refused.
 */
export async function recordHandOver(project: BeadProject, sessionId: string, row: HandOverRow): Promise<boolean> {
  if (!sessionId) return false;
  const url = await healthyDaemonUrl(project);
  if (!url) return false;
  let root = sessionId;
  try { root = resolveRoot(sessionId); } catch { /* fail open: the id itself */ }
  try {
    const res = await fetch(`${url}/rpc`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'state_set_context', params: { ...row, session_id: root, client_session_id: sessionId }, id: 1 }),
      signal: AbortSignal.timeout(5000),
    });
    const body = await res.json() as { result?: unknown; error?: unknown };
    return !body.error && !!body.result;
  } catch {
    return false;
  }
}

/** One file per slot into `dir`: the bead's file rendered from the bead, the others copied from the working folder. Returns the file names written. */
export function writeSlotFiles(o: Pick<Opened, 'project' | 'set' | 'modeFiles' | 'dir' | 'packet' | 'model'>, dir: string, info: string[]): string[] {
  const files: string[] = [];
  const bead = o.model?.bead ?? null;
  for (const name of o.modeFiles) {
    const file = `${name}.md`;
    if (name === o.set.set.bead) {
      if (!bead) { info.push(`info: ${file} not written: bead ${o.packet.bead.ref} not found`); continue; }
      writeFileSync(join(dir, file), renderEpicFile(o.set.roles[name], bead, o.packet, relatedBeadsLine(bead.ref, briefsFromSync(o.project.kgDir))));
      files.push(file);
      continue;
    }
    if (!existsSync(join(o.dir, file))) { info.push(`info: ${file} not written: it does not exist`); continue; }
    copyFileSync(join(o.dir, file), join(dir, file));
    files.push(file);
  }
  return files;
}

/**
 * U5b (W5.6): the tracked mirror of the working packet folder, so a teammate or a fresh clone has the packet.
 * Writes only the slot files, `packet.json` and the hand-over mark to `handoverFolder(o)`. No gate; it never changes
 * `handed_over` (S5 in CI compares against the last ready export, M4) and never writes `ci/` (run records with
 * output tails are export-only).
 */
export function mirrorPacket(o: Pick<Opened, 'project' | 'settings' | 'set' | 'modeFiles' | 'dir' | 'packet' | 'model'>, now: Date = new Date()): { dir: string; files: string[]; info: string[] } {
  const info: string[] = [];
  const where = handoverFolder(o);
  if (where.error) return { dir: where.dir, files: [], info: [`info: mirror not written: ${where.error}`] };
  const dir = where.dir;
  if (existsSync(dir) && readdirSync(dir).length > 0 && !existsSync(join(dir, HANDOVER_MARK))) {
    return { dir, files: [], info: [`info: mirror not written: ${dir} is not empty and kg did not write it`] };
  }
  const link = firstSymlink(dir);
  if (link) return { dir, files: [], info: [`info: mirror not written: ${link} is a symlink`] };
  // a tracked copy newer than this working folder (a teammate's later tick) is never overwritten
  try {
    const tracked = readPacket(dir).updated_at;
    if (tracked > o.packet.updated_at) return { dir, files: [], info: [`info: mirror not written: ${dir} holds a newer packet.json (${tracked}) than the working folder (${o.packet.updated_at}) | fix: pull, then run the command again`] };
  } catch { /* no mirror yet, or unreadable: written below */ }
  mkdirSync(dir, { recursive: true });
  const files = writeSlotFiles(o, dir, info);
  copyFileSync(join(o.dir, PACKET_FILE), join(dir, PACKET_FILE));
  files.push(PACKET_FILE);
  writeFileSync(join(dir, HANDOVER_MARK), `${JSON.stringify({ packet: o.packet.id, at: now.toISOString(), mirror: true })}\n`);
  return { dir, files, info };
}

export async function runExport(eo: ExportOptions): Promise<ExportRun> {
  let o: Opened;
  try { o = await openPacket({ root: eo.root, sessionId: eo.sessionId, userFile: eo.userFile, env: eo.env, parse: true, check: fullTemplateCheck }); }
  catch (e) { if (e instanceof OpenError) return { exitCode: e.exitCode, dir: '', files: [], lines: e.lines, info: [] }; throw e; }
  const info: string[] = [...o.notes];
  const where = eo.out ? { dir: eo.out, error: '' } : handoverFolder(o);
  if (where.error) return { exitCode: 2, dir: where.dir, files: [], lines: [where.error], info };
  const dir = where.dir;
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
  const bead = o.model?.bead ?? null;
  const files = writeSlotFiles(o, dir, info);
  const ph = packetHash(o, bead?.contentSha256 ?? null);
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
  // step 5, after step 6 so that ci/packet.json carries handed_over (index deviation 3)
  const ci = writeCi(o, dir);
  const risky = secretLikeRuns(join(dir, CI_DIR, RUNS_DIR));
  if (risky.length) info.push(`warning: ci/runs holds a command or output that looks like a secret (run ${risky.join(', ')}); the folder is committed to the default branch: remove the secret from the command, capture again, export again`);
  writeFileSync(join(dir, HANDOVER_MARK), `${JSON.stringify({ packet: o.packet.id, at, draft: eo.draft })}\n`);
  const lines = [`${eo.draft ? 'draft hand-over' : 'hand-over'} written to ${dir}`, ...files.map(f => `  ${f}`), `  ${CI_DIR}/: ${ci}`];
  if (gate.exitCode !== 0) lines.push(`draft: the gate is not passed (${gate.lines.length} problems); the files hold what exists`, ...gate.lines);
  // U6b: the PR/MR body into the WORKING folder (never the tracked folder) and the one host command to run after the person's ok
  try {
    const remoteUrl = remoteUrlOf(o.project.projectDir, String(getSetting(o.settings, 'pr.remote')));
    const hosts = { github: asList(getSetting(o.settings, 'pr.hosts.github')), gitlab: asList(getSetting(o.settings, 'pr.hosts.gitlab')) };
    const body = writePrBody(o, detectHost(remoteUrl, hosts));
    if (body) {
      info.push(...body.info);
      const cmd = hostCommand({ remoteUrl, hosts, title: o.packet.title, draft: eo.draft, bodyPath: body.path, files: body.files });
      lines.push(`  body: ${body.path}`, ...secretWarnings(body.files), ...cmd.warnings, ...cmd.lines);
    } else info.push('info: no body file in the template set; no PR/MR body or host command');
  } catch (e) { info.push(`info: PR/MR body not written: ${(e as Error).message.split('\n')[0]}`); }
  // workflow-tools W4 (design 7): a ready export records the hand-over in the session state, else prints the call
  if (!eo.draft) {
    const row = handOverRow(o.packet.id, o.packet.bead.ref, o.packet.change.url);
    const sid = eo.sessionId ?? cliSessionId(undefined, eo.env ?? process.env);
    lines.push(await recordHandOver(o.project, sid, row) ? 'recorded the hand-over in the session state (state_set_context)' : handOverCallLine(row));
  }
  return { exitCode: 0, dir, files, lines, info };
}
