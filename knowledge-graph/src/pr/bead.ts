/**
 * Read a bead (spec 4.1): through a healthy daemon of THIS project when a session id is
 * known, never starting one; otherwise from `.knowledge-graph/sync/chunks/`, the file
 * whose non-empty issue_ref equals the ref.
 */
import { existsSync, readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { sha256Hex } from './diff-hash.js';
import { modulesOfTags } from '../bead-modules.js';
import { daemonLimit } from '../links/daemon-limit.js';
import type { ProjectInfo } from '../project.js';

/** The two fields the read path needs; callers pass the full ProjectInfo of discoverProject. */
export type BeadProject = Pick<ProjectInfo, 'kgDir' | 'projectId'>;

export interface BeadRead {
  ref: string;
  title: string;
  description: string;
  /** The stored content without its trailing close notes (`withoutCloseNotes`): title, a blank line, the description (or the title alone). */
  content: string;
  version: number;
  /** Lower-case hex SHA-256 of `content` (UTF-8): a close never changes it. */
  contentSha256: string;
  /** The chunk's `source` (known from the sync file; '' through the daemon). */
  source: string;
  /** The module ids the bead names (tags `module:<ID>`), upper case, in number order; [] when it names none. */
  modules: string[];
  via: 'daemon' | 'sync';
}

export interface BeadReadResult { bead: BeadRead | null; info: string[] }

export const SYNC_INFO = 'info: bead read from the sync folder; an edit not yet exported is not seen';

export function splitBeadContent(content: string): { title: string; description: string } {
  const sep = content.indexOf('\n\n');
  return sep === -1 ? { title: content, description: '' } : { title: content.slice(0, sep), description: content.slice(sep + 2) };
}

/**
 * `issue_close` appends one line to the bead text (`handleIssueUpdate` in src/tools/issue.ts). This is its shape in full, the
 * six endings it writes: a looser "Closed by ..." prefix would also cut an author's own paragraph (Epic knowle-zgymje5).
 */
const CLOSE_NOTE_AT_END = new RegExp(String.raw`\n\nClosed by [^\n]+? on \d{4}-\d{2}-\d{2}(?:`
  + String.raw`: packet [^\n]+ passed the complete lint`
  + String.raw`|: work merged in another repository: \S+`
  + String.raw`| without a packet(?: \(the person asked at [^)\n]+\))?: [^\n]*`
  + String.raw`| as an umbrella(?: \((?:the person asked at [^)\n]+|coverage review [0-9a-f]{12} passed)\))?: children done: [^\n]+`
  + String.raw`)$`);

/** The text without the close notes at its end (closed, reopened, closed again leaves several); everything before the first one, byte for byte. */
export function withoutCloseNotes(content: string): string {
  let text = content;
  for (let m = CLOSE_NOTE_AT_END.exec(text); m; m = CLOSE_NOTE_AT_END.exec(text)) text = text.slice(0, m.index);
  return text;
}

function make(ref: string, stored: string, version: number, source: string, via: 'daemon' | 'sync', modules: string[]): BeadRead {
  const content = withoutCloseNotes(stored);
  const { title, description } = splitBeadContent(content);
  return { ref, title, description, content, version, contentSha256: sha256Hex(content), source, modules, via };
}

export function readBeadFromSync(kgDir: string, ref: string): BeadRead | null {
  const dir = join(kgDir, 'sync', 'chunks');
  if (!existsSync(dir)) return null;
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.json')) continue;
    let f: { issue_ref?: unknown; content?: unknown; version?: unknown; source?: unknown; tags?: unknown };
    try { f = JSON.parse(readFileSync(join(dir, name), 'utf-8')); } catch { continue; }
    if (typeof f.issue_ref === 'string' && f.issue_ref !== '' && f.issue_ref === ref && typeof f.content === 'string') {
      return make(ref, f.content, Number(f.version ?? 0), typeof f.source === 'string' ? f.source : '', 'sync', modulesOfTags(Array.isArray(f.tags) ? f.tags.map(String) : []));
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
    const health = await (await fetch(`${url}/health`, { signal: daemonLimit(project, 2000) })).json() as { status?: string; project_id?: string };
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
      body: JSON.stringify({ jsonrpc: '2.0', method: 'issue_show', params: { issue_ref: ref, text_only: true, client_session_id: sessionId }, id: 1 }),
      signal: daemonLimit(project, 5000),
    });
    const body = await res.json() as { result?: { issue?: { content?: string; version?: number; source?: string; modules?: unknown } }; error?: { message?: string } };
    if (body.error) return /not found/i.test(body.error.message ?? '') ? null : undefined;
    const issue = body.result?.issue;
    if (!issue || typeof issue.content !== 'string') return undefined;
    return make(ref, issue.content, Number(issue.version ?? 0), typeof issue.source === 'string' ? issue.source : '', 'daemon', Array.isArray(issue.modules) ? issue.modules.map(String) : []);
  } catch {
    return undefined;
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
