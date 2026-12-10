/**
 * Read a bead (spec 4.1): through a healthy daemon of THIS project when a session id is
 * known, never starting one; otherwise from `.knowledge-graph/sync/chunks/`, the file
 * whose non-empty issue_ref equals the ref. Sub-project 3 adds the approval: read, approve through the daemon, wait for the sync file.
 */
import { existsSync, readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { sha256Hex } from './diff-hash.js';
import type { ProjectInfo } from '../project.js';

/** The two fields the read path needs; callers pass the full ProjectInfo of discoverProject. */
export type BeadProject = Pick<ProjectInfo, 'kgDir' | 'projectId'>;

export interface BeadApproval { by: string; at: string; content_sha256: string }

export interface BeadRead {
  ref: string;
  title: string;
  description: string;
  /** The stored content: title, a blank line, the description (or the title alone). */
  content: string;
  version: number;
  /** Lower-case hex SHA-256 of `content` (UTF-8). */
  contentSha256: string;
  /** The chunk's `source` (known from the sync file; '' through the daemon). */
  source: string;
  /** The approved mark (spec 8.4) or null; valid only while content_sha256 equals contentSha256. */
  approval: BeadApproval | null;
  via: 'daemon' | 'sync' | 'handover';
}

export interface BeadReadResult { bead: BeadRead | null; info: string[] }

export const SYNC_INFO = 'info: bead read from the sync folder; an edit not yet exported is not seen';

export function splitBeadContent(content: string): { title: string; description: string } {
  const sep = content.indexOf('\n\n');
  return sep === -1 ? { title: content, description: '' } : { title: content.slice(0, sep), description: content.slice(sep + 2) };
}

function parseApproval(raw: unknown): BeadApproval | null {
  let a: unknown = raw;
  if (typeof raw === 'string') { if (!raw) return null; try { a = JSON.parse(raw); } catch { return null; } }
  const o = a as Partial<BeadApproval> | null;
  return o && typeof o.by === 'string' && typeof o.at === 'string' && typeof o.content_sha256 === 'string'
    ? { by: o.by, at: o.at, content_sha256: o.content_sha256 } : null;
}

function make(ref: string, content: string, version: number, source: string, via: 'daemon' | 'sync', approval: unknown): BeadRead {
  const { title, description } = splitBeadContent(content);
  return { ref, title, description, content, version, contentSha256: sha256Hex(content), source, via, approval: parseApproval(approval) };
}

/** Valid only while the approved hash equals the current content's (spec 8.4). */
export function approvalValid(b: BeadRead): boolean {
  return !!b.approval && b.approval.content_sha256 === b.contentSha256;
}

/** The form `kg pr status`, the prime block and `kg pr epic check` show (spec 8.4). */
export function approvalLabel(b: BeadRead): string {
  if (!b.approval) return 'not approved';
  return approvalValid(b) ? `approved by ${b.approval.by} ${b.approval.at.slice(0, 10)}` : 'approval void: edited after approval';
}

export function readBeadFromSync(kgDir: string, ref: string): BeadRead | null {
  const dir = join(kgDir, 'sync', 'chunks');
  if (!existsSync(dir)) return null;
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.json')) continue;
    let f: { issue_ref?: unknown; content?: unknown; version?: unknown; source?: unknown; issue_approval?: unknown };
    try { f = JSON.parse(readFileSync(join(dir, name), 'utf-8')); } catch { continue; }
    if (typeof f.issue_ref === 'string' && f.issue_ref !== '' && f.issue_ref === ref && typeof f.content === 'string') {
      return make(ref, f.content, Number(f.version ?? 0), typeof f.source === 'string' ? f.source : '', 'sync', f.issue_approval);
    }
  }
  return null;
}

/** The URL of a healthy daemon of THIS project, or null. Never starts one. */
export async function healthyDaemonUrl(project: BeadProject): Promise<string | null> {
  const portFile = join(project.kgDir, 'daemon.port');
  if (!existsSync(portFile)) return null;
  const port = parseInt(readFileSync(portFile, 'utf-8').trim(), 10);
  if (!(port > 0)) return null;
  const url = `http://127.0.0.1:${port}`;
  try {
    const health = await (await fetch(`${url}/health`, { signal: AbortSignal.timeout(2000) })).json() as { status?: string; project_id?: string };
    return health.status === 'ok' && health.project_id === project.projectId ? url : null;
  } catch { return null; }
}

/** undefined = no healthy daemon of this project, or a transport / unexpected error: fall back. */
export async function readBeadFromDaemon(project: BeadProject, ref: string, sessionId: string): Promise<BeadRead | null | undefined> {
  const url = await healthyDaemonUrl(project);
  if (!url) return undefined;
  try {
    const res = await fetch(`${url}/rpc`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'issue_show', params: { issue_ref: ref, client_session_id: sessionId }, id: 1 }),
      signal: AbortSignal.timeout(5000),
    });
    const body = await res.json() as { result?: { issue?: { content?: string; version?: number; source?: string; approval?: unknown } }; error?: { message?: string } };
    if (body.error) return /not found/i.test(body.error.message ?? '') ? null : undefined;
    const issue = body.result?.issue;
    if (!issue || typeof issue.content !== 'string') return undefined;
    return make(ref, issue.content, Number(issue.version ?? 0), typeof issue.source === 'string' ? issue.source : '', 'daemon', issue.approval);
  } catch {
    return undefined;
  }
}

/** issue_approve through a healthy daemon (spec 8.4); throws when there is none or the daemon refuses. */
export async function approveBead(project: BeadProject, o: { ref: string; by: string; expectedVersion: number; expectedContentSha256?: string; sessionId: string }): Promise<BeadApproval> {
  const url = await healthyDaemonUrl(project);
  if (!url) throw new Error('no running daemon for this project (kg pr approve never starts one) | fix: open a Claude Code session in this project, or start one with `kg serve-standalone` in another terminal, then run the command again');
  const res = await fetch(`${url}/rpc`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', method: 'issue_approve', params: { issue_ref: o.ref, by: o.by, expected_version: o.expectedVersion, expected_content_sha256: o.expectedContentSha256, client_session_id: o.sessionId }, id: 1 }),
    signal: AbortSignal.timeout(15000),
  });
  const body = await res.json() as { result?: { approval?: unknown }; error?: { message?: string } };
  if (body.error) throw new Error(body.error.message ?? 'issue_approve failed');
  const a = parseApproval(body.result?.approval);
  if (!a) throw new Error('issue_approve returned no approval');
  return a;
}

/** Poll the bead's sync file until it carries an approval of `contentSha256` (spec 4.1: up to 30 s). */
export async function waitForSyncApproval(kgDir: string, ref: string, contentSha256: string, timeoutMs: number, pollMs = 250): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (readBeadFromSync(kgDir, ref)?.approval?.content_sha256 === contentSha256) return true;
    if (Date.now() >= deadline) return false;
    await new Promise(r => setTimeout(r, pollMs));
  }
}

/** `sessionId` defaults to CLAUDE_CODE_SESSION_ID; pass '' to force the sync folder. */
export async function readBead(project: BeadProject, ref: string, sessionId: string | undefined = process.env.CLAUDE_CODE_SESSION_ID): Promise<BeadReadResult> {
  if (sessionId) {
    const viaDaemon = await readBeadFromDaemon(project, ref, sessionId);
    if (viaDaemon !== undefined) return { bead: viaDaemon, info: [] };
  }
  return { bead: readBeadFromSync(project.kgDir, ref), info: [SYNC_INFO] };
}
