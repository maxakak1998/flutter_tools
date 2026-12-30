/**
 * `kg pr export` (spec 7.8, 8.6): records the change's address, syncs the evidence file, runs the gate, records the
 * hashes in `handed_over`, writes the PR/MR body into the packet's local state and prints the host command; a ready
 * export also records the hand-over row in the session state (workflow-tools W4). A packet stays on the developer's
 * machine (knowle-xnzgw4r): nothing is written outside `state/pr/<id>/`. Calls no host: the agent attaches the files
 * itself (D12, D14). Prints nothing.
 */
import { healthyDaemonUrl, type BeadProject, type BeadRead } from './bead.js';
import { withGitCache } from '../git-cache.js';
import { actorBase, cliSessionId, resolveRoot } from '../session-store.js';
import { syncEvidence } from './evidence.js';
import { fullTemplateCheck } from './lint.js';
import { getSetting } from './settings.js';
import { ensureAccountFile, openPacket, OpenError, updatePacket, type Opened, type PacketJson } from './packet-store.js';
import { changeCommits } from './diff-hash.js';
import { packetHash, runGate } from './gate.js';
import { reviewLine } from './status.js';
import { parseChangeRef } from './gate-target.js';
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { accountHash, bodyFiles, detectHost, hostCommand, remoteUrlOf, secretWarnings, shq, writePrBody } from './pr-body.js';
import { loadLedger } from './evidence.js';
import { linkedFiles, matchAnswers, needUpload, parseAnswers } from './uploads.js';
import { briefsFromSync, relatedBeadsLine } from '../links/bead-links.js';
import type { RolesFile } from './templates.js';
import { daemonLimit } from '../links/daemon-limit.js';

const asList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

export interface ExportOptions {
  root: string; url?: string; draft: boolean;
  /** A file of the host's upload answers (`glab api .../uploads`), read back into packet.json. */
  uploads?: string;
  sessionId?: string; userFile?: string; env?: NodeJS.ProcessEnv; now?: Date;
}
export interface ExportRun { exitCode: number; lines: string[]; info: string[] }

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

/** A change address without the userinfo of a URL (credentials never leave in a printed command or a row); a non-URL is left as it is. */
export function stripCredentials(changeUrl: string): string {
  try {
    const u = new URL(changeUrl);
    if (u.username || u.password) { u.username = ''; u.password = ''; return u.toString(); }
  } catch { /* not a URL: left as it is */ }
  return changeUrl;
}

export function handOverRow(packetId: string, beadRef: string, changeUrl: string): HandOverRow {
  const ref = stripCredentials(changeUrl);
  return { focus: `Handed over ${packetId} for ${beadRef}`, next_step: 'wait for review; then kg change feedback <file>', refs: ref ? [ref] : [] };
}

/** mech 2: the ready call printed when the row cannot be recorded. */
export function handOverCallLine(row: HandOverRow): string {
  return `next: record the hand-over: state_set_context ${JSON.stringify(row)}`;
}

/**
 * mech 1: append the row through a healthy daemon of THIS project (never starts one), keyed by the
 * root of `sessionId` like every MCP call, under the actor of the session (a teammate's own trail, a lead's root; the row carries
 * no current_issue, so the anchor stays).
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
      body: JSON.stringify({ jsonrpc: '2.0', method: 'state_set_context', params: { ...row, session_id: root, actor_id: actorBase(sessionId), client_session_id: sessionId }, id: 1 }),
      signal: daemonLimit(project, 5000),
    });
    const body = await res.json() as { result?: unknown; error?: unknown };
    return !body.error && !!body.result;
  } catch {
    return false;
  }
}

export function runExport(eo: ExportOptions): Promise<ExportRun> {
  return withGitCache(() => runExportRun(eo));
}

async function runExportRun(eo: ExportOptions): Promise<ExportRun> {
  let o: Opened;
  try { o = await openPacket({ root: eo.root, sessionId: eo.sessionId, userFile: eo.userFile, env: eo.env, parse: true, check: fullTemplateCheck }); }
  catch (e) { if (e instanceof OpenError) return { exitCode: e.exitCode, lines: e.lines, info: e.notes }; throw e; }
  const info: string[] = [...o.notes];
  const at = (eo.now ?? new Date()).toISOString();
  // the answers file is read first: a bad answer stops the export before anything is written
  let answers: string[] | null = null;
  if (eo.uploads) {
    if (!existsSync(eo.uploads)) return { exitCode: 1, lines: [`uploads: ${eo.uploads} not found`], info };
    const parsed = parseAnswers(readFileSync(eo.uploads, 'utf-8'));
    if (parsed.fault) return { exitCode: 1, lines: [`uploads: answer ${parsed.fault.n} (line ${parsed.fault.line}): ${parsed.fault.what} | fix: remove this answer from the file and run its upload command again`], info };
    answers = parsed.urls;
  }
  // 7.8 step 1: record the address first (E6 then accepts only it)
  if (eo.url && eo.url !== o.packet.change.url) { const url = eo.url; o.packet = updatePacket(o.dir, p => { p.change = { url, opened_at: at }; }); }
  // a packet made before the account file existed gets it now (the gate below then reports it as unfilled)
  if (ensureAccountFile(o)) info.push(`info: ${o.set.set.account}.md did not exist and was written from the template`);
  // step 2: the computed parts of the evidence file
  try { await syncEvidence(o, eo.sessionId); }
  catch (e) { info.push(`info: evidence sync failed: ${(e as Error).message.split('\n')[0]}`); }
  // the answers of the upload commands: kept in packet.json with the hash of the file they were made for (GitLab only)
  if (answers) {
    if (hostKindOf(o) === 'glab') {
      const m = matchAnswers(answers, linkedFiles(bodyFiles(o, loadLedger(o.dir).records)), at);
      info.push(...m.info);
      const names = new Set(m.records.map(r => r.file_name));
      o.packet = updatePacket(o.dir, p => { p.uploads = [...(p.uploads ?? []).filter(u => !names.has(u.file_name)), ...m.records]; });
    } else info.push('info: uploads: the remote is not a known GitLab host; the answers are not read');
  }
  // step 3: the gate; a violation stops a ready export
  const gate = await runGate({ root: o.project.workDir, packetId: o.packet.id, sessionId: eo.sessionId, userFile: eo.userFile, env: eo.env, skipReview: true }); // the urgent review comes after the hand-over
  info.push(...gate.info);
  if (gate.exitCode === 2 || gate.exitCode === 4 || (gate.exitCode !== 0 && !eo.draft)) return { exitCode: gate.exitCode, lines: gate.lines, info };
  const bead = o.model?.bead ?? null;
  const ph = packetHash(o, bead?.contentSha256 ?? null);
  const dh = gate.diff?.hash ?? '';
  // step 6: record the hashes; no export touches handed_over.ready (S3 compares against it): the gate hook writes it when it lets a mark-ready through
  o.packet = updatePacket(o.dir, p => { p.handed_over = { head: gate.diff ? changeCommits(gate.diff).head : '', at, diff_hash: dh, packet_hash: ph, account_hash: p.handed_over.account_hash, draft: eo.draft, ready: p.handed_over.ready }; });
  const lines = [`${eo.draft ? 'draft hand-over' : 'hand-over'} recorded for ${o.packet.id}`];
  const rl = reviewLine(o.packet);
  if (rl) lines.push(rl);
  if (gate.exitCode !== 0) lines.push(`draft: the gate is not passed (${gate.lines.length} problems)`, ...gate.lines);
  // U6b: the PR/MR body into the packet's local state and the one host command to run after the person's ok
  try {
    const remoteUrl = remoteUrlOf(o.project.workDir, String(getSetting(o.settings, 'pr.remote')));
    const hosts = { github: asList(getSetting(o.settings, 'pr.hosts.github')), gitlab: asList(getSetting(o.settings, 'pr.hosts.gitlab')) };
    const epic = bead ? renderEpicFile(o.set.roles[o.set.set.bead], bead, o.packet, relatedBeadsLine(bead.ref, briefsFromSync(o.project.kgDir))) : null;
    const account = accountHash(o); // read before the body: an edit in between leaves the older hash, so it is seen
    const body = writePrBody(o, detectHost(remoteUrl, hosts), epic);
    if (body) {
      if (account) o.packet = updatePacket(o.dir, p => { p.handed_over.account_hash = account; });
      info.push(...body.info);
      // item 58, F15: the outputs were already cut to fit; a body still over the limit is a warning, never a refusal (GitHub's real limit is not 65536 for every path); the command is always printed
      const sizeWarning = body.limit !== undefined && body.chars > body.limit ? [`warning: body: ${body.chars} characters, over ${body.limit}; largest part: ${body.largest.label} (${body.largest.chars} characters)`] : [];
      const cmd = hostCommand({ remoteUrl, hosts, title: o.packet.title, draft: eo.draft, bodyPath: body.path, files: body.files, copies: body.copies, changeUrl: stripCredentials(o.packet.change.url) || undefined });
      const cutLine = body.cuts.length ? [`  body: cut to fit ${body.limit} characters: ${body.cuts.join(', ')}`] : [];
      const footerLine = body.footer ? ['  footer: written from pr.body_footer; do not add it again'] : [];
      lines.push(`  body: ${body.path}`, ...footerLine, ...cutLine, ...sizeWarning, ...secretWarnings(body.files), ...cmd.warnings, ...uploadLines(o, body.files, hostKindOf(o)), ...cmd.lines);
      // Epic knowle-18kyfji BR-4: an urgent change is marked ready only after the person's review, which the gate then checks
      if (!eo.draft && o.packet.urgent && !o.packet.review) lines.push(...markReadyLines(detectHost(remoteUrl, hosts), o.packet.change.url));
    } else info.push('info: no body file in the template set; no PR/MR body or host command');
  } catch (e) { info.push(`info: PR/MR body not written: ${(e as Error).message.split('\n')[0]}`); }
  // workflow-tools W4 (design 7): a ready export records the hand-over in the session state, else prints the call
  if (!eo.draft) {
    const row = handOverRow(o.packet.id, o.packet.bead.ref, o.packet.change.url);
    const sid = eo.sessionId ?? cliSessionId(undefined, eo.env ?? process.env);
    lines.push(await recordHandOver(o.project, sid, row) ? 'recorded the hand-over in the session state (state_set_context)' : handOverCallLine(row));
  }
  return { exitCode: 0, lines, info };
}

function hostKindOf(o: Opened): 'gh' | 'glab' | 'both' {
  const remoteUrl = remoteUrlOf(o.project.workDir, String(getSetting(o.settings, 'pr.remote')));
  return detectHost(remoteUrl, { github: asList(getSetting(o.settings, 'pr.hosts.github')), gitlab: asList(getSetting(o.settings, 'pr.hosts.gitlab')) });
}

/**
 * On a known GitLab host a linked proof file opens only through the host's upload link: the count warning, one upload command per file
 * without a kept answer for its current content, and the read-back command. Nothing is printed when every link is kept.
 */
function uploadLines(o: Opened, files: Parameters<typeof needUpload>[0], kind: 'gh' | 'glab' | 'both'): string[] {
  const need = kind === 'glab' ? needUpload(files, o.packet.uploads) : [];
  if (!need.length) return [];
  const file = join(o.dir, 'uploads.json');
  const url = stripCredentials(o.packet.change.url);
  return [
    `warning: ${need.length} evidence files are linked by a link that does not open on GitLab yet; upload them, then read the answers back`,
    ...need.map(f => `next: glab api projects/:fullpath/uploads --form ${shq(`file=@${f.abs}`)} >> ${shq(file)}`),
    `next: kg change export --uploads ${shq(file)}${url ? ` --url ${shq(url)}` : ''}`,
  ];
}

/** The mark-ready command of an urgent packet, printed with the note that it runs only after the person's review. */
function markReadyLines(kind: 'gh' | 'glab' | 'both', changeUrl: string): string[] {
  const n = parseChangeRef(changeUrl)?.number ?? '<number>';
  const note = "mark ready after the person's review (kg change review --person), never before";
  const gh = `gh pr ready ${n}`; const glab = `glab mr update ${n} --ready`;
  return kind === 'gh' ? [`next: ${note}: ${gh}`] : kind === 'glab' ? [`next: ${note}: ${glab}`] : [`next (GitHub): ${note}: ${gh}`, `next (GitLab): ${note}: ${glab}`];
}
