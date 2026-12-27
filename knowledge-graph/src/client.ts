/**
 * MCP client — thin stdio-to-HTTP proxy.
 * Speaks MCP protocol to Claude Code via stdio, forwards tool calls to daemon via HTTP.
 */

import { openPromises, brokenItemFiles, brokenFileWarning } from './promises.js';
import { ISSUE_DESCRIPTION_MAX, descriptionCapLine } from './issue-cap.js';
import { closeParams } from './close-gate.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { makeRpcRequest } from './rpc.js';
import { log, DAEMON_SHUTTING_DOWN_MESSAGE, DAEMON_STARTUP_TIMEOUT_MESSAGE } from './types.js';
import { getRuntimeVersion } from './version.js';
import { createStaleNotice, relayProtocolLine, staleCloseRefusal, withNotice } from './stale-client.js';
import { ensureDaemon } from './daemon-manager.js';
import { discoverProject, type ProjectInfo } from './project.js';
import type { KnowledgeConfig } from './config.js';
import type { QueryResult, QueryChunk } from './types.js';
import {
  fillSession,
  updateSession,
  listSessions,
  readSession,
  resolveRoot,
  actorBase,
  touchLastSeen,
  detectTeammate,
  readProcessArgv,
  MISSING_SESSION_ID_MESSAGE,
} from './session-store.js';
import { readFileSync, existsSync } from 'fs';
import { join } from 'path';
import { computeRelated, beadFiles, type RelatedBase, type RelatedLink } from './links/related.js';
import { mergeCode } from './links/show-related.js';
import { cacheable, writeLinksCache } from './links/cache.js';
import { beadEvidence } from './pr/evidence-view.js';
import { linksSettings } from './links/config.js';
import { projectSettingsRoots } from './pr/settings.js';
import { isImportingMessage } from './import-progress.js';

export { ISSUE_DESCRIPTION_MAX };
export const issueDescriptionSchema = z.string().refine(s => s.length <= ISSUE_DESCRIPTION_MAX, s => ({ message: descriptionCapLine(s.length) }));

// ============================================================
// RPC call to daemon
// ============================================================

/**
 * Marker error for a failed HTTP hop to the daemon (daemon dead / port closed /
 * connection refused). Distinct from a well-formed JSON-RPC error, which is a
 * real caller-side failure (e.g. validation) and must NOT trigger a daemon revive.
 */
export class DaemonUnreachableError extends Error {
  constructor(public readonly cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause));
    this.name = 'DaemonUnreachableError';
  }
}

export async function rpcCall(daemonUrl: string, method: string, params: unknown): Promise<unknown> {
  const req = makeRpcRequest(method, params);
  let res: Response;
  try {
    res = await fetch(`${daemonUrl}/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req),
    });
  } catch (e) {
    // fetch() rejects (ECONNREFUSED / "fetch failed") only when the transport
    // itself failed — the daemon is unreachable. Surface as a revive signal.
    throw new DaemonUnreachableError(e);
  }
  const json = await res.json() as { result?: unknown; error?: { message: string } };
  if (json.error) {
    // A daemon that is exiting answers with a well-formed JSON-RPC error, but the
    // failure is about the daemon process, not the call: revive + retry like a
    // dead socket. "Storage is closing" covers an older daemon without the fast
    // shutdown refusal.
    if (isDaemonGoneMessage(json.error.message)) throw new DaemonUnreachableError(new Error(json.error.message));
    throw new Error(json.error.message);
  }
  return json.result;
}

const DAEMON_GONE_RE = new RegExp(
  `${DAEMON_SHUTTING_DOWN_MESSAGE}|${DAEMON_STARTUP_TIMEOUT_MESSAGE}|storage is closing`,
  'i',
);

/** True for messages that mean "the daemon process is (going) away", not a caller error. */
export function isDaemonGoneMessage(message: string): boolean {
  return DAEMON_GONE_RE.test(message);
}

/**
 * Single self-heal retry around an RPC. If `call` throws DaemonUnreachableError,
 * run `revive` once and retry; anything else (a real JSON-RPC error) propagates
 * immediately. Extracted as a pure, injectable function so it is testable without
 * a live stdio transport.
 */
export async function callWithRevive(
  call: () => Promise<unknown>,
  revive: () => Promise<void>,
): Promise<unknown> {
  try {
    return await call();
  } catch (e) {
    if (!(e instanceof DaemonUnreachableError)) throw e;
    try {
      await revive();
    } catch (reviveErr) {
      // A failed revive (e.g. "Daemon startup timed out") is still a transport
      // failure — keep it daemon_unreachable/retryable instead of `internal`.
      throw reviveErr instanceof DaemonUnreachableError ? reviveErr : new DaemonUnreachableError(reviveErr);
    }
    return call();
  }
}

// ============================================================
// Unified response envelope
// ============================================================
//
// Every tool response is wrapped at the proxyTool chokepoint so the MCP consumer
// (Claude) reads ONE shape and can classify failures without string-matching:
//   success → { ok: true,  data }
//   error   → { ok: false, error: { code, message, retryable, hint } }
//
// The envelope lives ONLY inside the MCP `text` content — the daemon `/rpc`
// contract and all 27 handlers are untouched. Do NOT register an outputSchema
// for these tools: an outputSchema forces `structuredContent` onto every success
// path and would break the text-only envelope.
//
// IMPORTANT boundary: Zod validates tool params BEFORE this callback runs, so a
// bad-type argument produces an SDK error that never reaches wrapError — its text
// will NOT parse as `{ok:false}`. Consumers must treat an `isError:true` whose
// text is not a `{ok:...}` envelope as a validation failure (fix the params).

export type ErrorCode =
  | 'daemon_unreachable'
  | 'importing'
  | 'version_conflict'
  | 'ollama_failed'
  | 'not_found'
  | 'validation'
  | 'internal';

export interface EnvelopeError {
  code: ErrorCode;
  message: string;
  retryable: boolean;
  hint: string;
}

const HINTS: Record<ErrorCode, string> = {
  daemon_unreachable:
    'Daemon was unreachable; auto-restart already retried once. Try the call again.',
  importing: 'The KG is importing; call again after the time the message names, or in a minute when it names none.',
  version_conflict:
    'Re-read (issue_show/issue_list) for the current version, then retry.',
  ollama_failed: 'Embedding backend (Ollama) failed; retry shortly.',
  not_found:
    'Target id/ref does not exist — check with issue_list/knowledge_list.',
  validation:
    'Caller-fixable: fix the arguments/preconditions and call again.',
  internal: 'Unexpected internal error; do not blindly retry.',
};

const RETRYABLE: Record<ErrorCode, boolean> = {
  daemon_unreachable: true,
  importing: true,
  version_conflict: true,
  ollama_failed: true,
  not_found: false,
  validation: false,
  internal: false,
};

/**
 * Classify a thrown error into a stable code + retryable + hint.
 *
 * ORDER MATTERS — the first matching branch wins. Two ordering rules were found
 * by adversarial review against the REAL handler messages:
 *  - ollama MUST be checked before not_found: embedder throws
 *    "Model bge-m3 not found. Run: ollama pull" which would otherwise be
 *    mis-tagged not_found (no-retry) instead of ollama_failed (retryable).
 *  - the validation regex uses `require` (matches require/requires/required) plus
 *    the precondition verbs handlers actually emit (Cannot promote/delete/link,
 *    "does not exist" is claimed by not_found, "across layers", "not an
 *    operational"), because the old `/required/` missed ~10 caller-fixable errors.
 */
export function classifyError(e: unknown): EnvelopeError {
  const message = e instanceof Error ? e.message : String(e);
  const code = classifyCode(e, message);
  return { code, message, retryable: RETRYABLE[code], hint: HINTS[code] };
}

function classifyCode(e: unknown, message: string): ErrorCode {
  // A rule refusal (tools/guards.ts) is caller-fixable whatever it quotes: a source such as `observed:embedding notes`
  // must not read as an Ollama fault.
  if (message.startsWith('BLOCKED: ')) return 'validation';
  if (e instanceof DaemonUnreachableError) return 'daemon_unreachable';
  // Backstop for the same failures arriving as plain errors (startup timeout thrown
  // by ensureDaemon, a shutting-down daemon's JSON-RPC error).
  if (isDaemonGoneMessage(message)) return 'daemon_unreachable';
  // A long startup import answers every call with its line (src/import-progress.ts); the call is never retried here.
  if (isImportingMessage(message)) return 'importing';
  if (/version conflict/i.test(message)) return 'version_conflict';
  // Strict session identity (client: env missing; daemon: RPC without client_session_id).
  if (/no claude code session id|client_session_id is required/i.test(message)) return 'validation';
  if (/ollama|embed|ollama pull|model .* not found/i.test(message)) return 'ollama_failed';
  // Attachment source errors are caller-fixable (bad path / oversize file), not
  // missing graph targets — classify validation even though "invalid source:
  // <path> (not found)" carries the "not found" substring the next branch claims.
  if (/invalid source|too large|exceeds/i.test(message)) return 'validation';
  if (/not found|does not exist/i.test(message)) return 'not_found';
  if (/invalid|must be|require|needs?|not enough|already|too_big|too large|exceeds|ambiguous|cannot (promote|delete|link|record|close)|without a reason|not an operational|across layers/i.test(message)) return 'validation';
  return 'internal';
}

/** Wrap a successful tool result. Coalesces undefined → null so ok:true ALWAYS carries a `data` key. */
export function wrapSuccess(data: unknown): { ok: true; data: unknown } {
  return { ok: true, data: data ?? null };
}

/** Wrap a thrown error into the failure envelope. */
export function wrapError(e: unknown): { ok: false; error: EnvelopeError } {
  return { ok: false, error: classifyError(e) };
}

/** Claude Code moves an answer of more than 50,000 characters to a file; the last 1,000 are for the notice lines added after it. */
const SESSION_ANSWER_MAX = 49_000;
/** Holds the whole "In short" of 115 of the 121 Epics that had one on 2026-12-27. */
const BEAD_TEXT_MAX = 700;

/** A bead with the start of its text, without the title line (`metadata.summary` has it); any other chunk as it is. */
function shortBead(c: QueryChunk): QueryChunk {
  if (!c.issue_ref) return c;
  const sep = c.content.indexOf('\n\n');
  const text = sep === -1 ? '' : c.content.slice(sep + 2);
  if (text.length <= BEAD_TEXT_MAX) return { ...c, content: text };
  return { ...c, content: `${text.slice(0, BEAD_TEXT_MAX)}… [${BEAD_TEXT_MAX} of ${text.length} characters, the rest: issue_show ${c.issue_ref}]` };
}

/**
 * The knowledge_query answer for a session, which reads it inline only up to a size: beads are short, and when the
 * chunks still do not fit, the lowest-ranked ones are left out and counted. The daemon's own answer (hooks, `kg query`) stays whole.
 */
export function sessionAnswer(result: QueryResult): QueryResult & { left_out?: number } {
  const size = (v: unknown): number => JSON.stringify(v).length;
  let room = SESSION_ANSWER_MAX - size({ ok: true, data: { ...result, chunks: [], left_out: result.chunks.length } });
  const chunks: QueryChunk[] = [];
  for (const c of result.chunks.map(shortBead)) {
    room -= size(c) + 1;
    if (room < 0) break;
    chunks.push(c);
  }
  const leftOut = result.chunks.length - chunks.length;
  return { ...result, chunks, ...(leftOut > 0 ? { left_out: leftOut } : {}) };
}

/** Links L2 (spec 7.3, 8): RPC params of issue_relate over MCP. `by` is always agent:<this session>, never the caller's. */
export function issueRelateRpcParams(
  p: { issue_ref: string; other_ref: string; relation: string; note?: string },
  sessionId: string,
  rootSessionId: string,
): Record<string, unknown> {
  return {
    issue_ref: p.issue_ref, other_ref: p.other_ref, relation: p.relation, note: p.note ?? '',
    by: `agent:${sessionId}`, session_id: rootSessionId, client_session_id: sessionId,
  };
}

/** `issue_related` takes exactly one subject (links 7.3); a text must not be blank. */
export function assertOneSubject(p: { issue_ref?: string; paths?: string[]; text?: string; chunk_id?: string }): void {
  if (Number(!!p.issue_ref) + Number(!!p.paths?.length) + Number(p.text !== undefined) + Number(!!p.chunk_id) !== 1) {
    throw new Error('issue_related requires exactly one subject: issue_ref, paths, text or chunk_id');
  }
  if (p.text !== undefined && !p.text.trim()) throw new Error('text is empty');
}

/** Workflow-tools 6.2 (W2): issue_show's answer plus the bead's files from local git (never in the daemon). */
export function withBeadFiles(base: Record<string, unknown>, projectRoot: string, ref: string): Record<string, unknown> {
  const project = discoverProject(projectRoot, true); // the folder may be a linked worktree: its settings are the main checkout's
  const f = beadFiles(projectRoot, ref, linksSettings(project ? projectSettingsRoots(project) : projectRoot));
  return { ...base, files: f.files, ...(f.missing.length ? { missing: f.missing } : {}) };
}

/** U6b: issue_show's answer plus the evidence files of the bead's packet(s) on this machine; no `evidence` key when there is no packet. */
export function withBeadEvidence(base: Record<string, unknown>, kgDir: string, ref: string): Record<string, unknown> {
  const e = beadEvidence(kgDir, ref);
  return e.length ? { ...base, evidence: e } : base;
}

// ============================================================
// Tool schemas (Zod validation before forwarding to daemon)
// ============================================================

const categoryEnum = z.enum(['fact', 'rule', 'insight', 'question', 'workflow', 'decision', 'issue']);
const issueStatusEnum = z.enum(['open', 'in_progress', 'blocked', 'closed']);
const issuePriorityEnum = z.enum(['p0', 'p1', 'p2', 'p3']);
const importanceEnum = z.enum(['critical', 'high', 'medium', 'low']);
const NO_PACKET_REASON = z.string().min(1).describe('Why this bead closes with no packet proof on this machine (the developer left, the machine is lost, no packet was ever needed). Stored in the bead text and tag closed-no-packet; such a bead never counts as done. Needs the person\'s consent in this session: end your message to the person with the line "Close without proof: <ref>?" and close after they answer yes (or after they write "close <short ref>").');
const MERGED_CHANGE = z.string().min(1).describe('The address of the change that merged this bead\'s work in ANOTHER repository, for a bead with no packet on this machine: http(s)://<host>/<owner>/<name>/pull/<n> or http(s)://<host>/<group>/.../<name>/-/merge_requests/<n> (anything after the number is dropped, a user name and password are removed). Stored in the bead text and tag closed-elsewhere; such a bead counts as done for kg promises. Refused with no_packet_reason, for an address of this repository (that work needs a packet) and when a packet of the bead is on this machine (the packet decides). Ignored by issue_update unless it closes the bead.');
const lifecycleEnum = z.enum(['hypothesis', 'validated', 'promoted', 'canonical', 'refuted', 'active']);
const relationEnum = z.enum(['relates_to', 'depends_on', 'contradicts', 'supersedes', 'triggers', 'requires', 'produces', 'is_part_of', 'constrains', 'precedes', 'transitions_to', 'governed_by']);
const suggestedRelationEnum = z.enum(['relates_to', 'depends_on', 'contradicts', 'triggers', 'requires', 'produces', 'is_part_of', 'constrains', 'precedes', 'transitions_to', 'governed_by']);

const entitySchema = z.union([
  z.string().min(2),
  z.object({ name: z.string().min(2), alias: z.string().min(1).optional() }),
]);

const storeRelationSchema = z.object({
  from_entity: z.string().min(2),
  to_entity: z.string().min(2),
  relation: suggestedRelationEnum,
});

// Hard limits are spelled out in .describe() because zod rejects the call before the
// daemon ever sees it — the description is the only hint a caller gets up front.
const SUMMARY_DESCRIBE = 'REQUIRED. One sentence, 1-200 characters (hard limit: >200 is rejected).';
const KEYWORDS_DESCRIBE = 'REQUIRED. 1-15 search terms, each at least 2 characters.';
const DOMAIN_DESCRIBE = 'REQUIRED. Topic area, max 50 characters (normalized to kebab-case). Reuse an existing domain from knowledge_list.';
const CATEGORY_DESCRIBE = 'REQUIRED. Exactly one of: fact | rule | insight | question | workflow | decision | issue.';
const IMPORTANCE_DESCRIBE = 'REQUIRED. Exactly one of: critical | high | medium | low.';
// Chunk ids: the daemon resolves a unique prefix (>= 8 hex chars, e.g. the 8-char
// short id shown in listings) to the full id; an ambiguous prefix is a validation error.
const CHUNK_ID_DESCRIBE = 'Chunk id: the full UUID, or a unique prefix of at least 8 hex characters.';

const metadataSchema = z.object({
  summary: z.string().min(1).max(200).describe(SUMMARY_DESCRIBE),
  keywords: z.array(z.string().min(2)).min(1).max(15).describe(KEYWORDS_DESCRIBE),
  domain: z.string().max(50).describe(DOMAIN_DESCRIBE),
  category: categoryEnum.describe(CATEGORY_DESCRIBE),
  importance: importanceEnum.describe(IMPORTANCE_DESCRIBE),
  layer: z.string().optional(),
  entities: z.array(entitySchema).max(4).optional(),
  relations: z.array(storeRelationSchema).max(4).optional(),
  suggested_relations: z.array(z.object({
    concept: z.string(),
    relation: suggestedRelationEnum,
  })).optional(),
  tags: z.array(z.string()).optional(),
  source: z.string().optional(),
});


/**
 * Current git branch of `dir` by reading .git/HEAD (no subprocess; handles worktrees
 * where `.git` is a `gitdir:` pointer file). '' on any problem — detection is best-effort.
 */
function currentGitBranch(dir: string): string {
  try {
    let gitPath = join(dir, '.git');
    if (!existsSync(gitPath)) return '';
    const head = (p: string) => readFileSync(join(p, 'HEAD'), 'utf-8').trim();
    let raw: string;
    try {
      raw = head(gitPath);
    } catch {
      const ptr = /^gitdir:\s*(.+)$/m.exec(readFileSync(gitPath, 'utf-8'));
      if (!ptr) return '';
      raw = head(ptr[1].trim());
    }
    const m = /^ref:\s*refs\/heads\/(.+)$/.exec(raw);
    return m ? m[1] : '';
  } catch {
    return '';
  }
}

// F3 (C2): tools that act per ACTOR (anchor / focus trail). Keep in step with tag_actor in the generated
// PreToolUse hook kg-tool-guard.sh (scripts/setup-hooks.sh): the hook adds `agent_id` for a subagent and strips a
// forged one; only these tools honour it.
export const ACTOR_TOOLS = new Set([
  'state_set_context', 'state_get_context', 'state_checkpoint', 'knowledge_store', 'life_store',
  'decision_record', 'issue_close', 'issue_related', 'state_projection',
]);
const AGENT_ID_SCHEMA = z.string().optional().describe('Set by the KG hook for a subagent; never pass it');

// ============================================================
// Client main
// ============================================================

export async function clientMain(
  initialDaemonUrl: string,
  project: ProjectInfo,
  config: KnowledgeConfig,
  relay: { protocol: number | null; hostPid: number | null } = { protocol: null, hostPid: null },
): Promise<void> {
  const projectId = project.projectId;
  // Mutable so a self-heal can repoint every subsequent RPC at a freshly
  // respawned daemon (new port) without restarting the client.
  let daemonUrl = initialDaemonUrl;

  // Session identity = the Claude Code session id (env, verified present in MCP
  // processes), so the machine-wide dictionary and hooks agree on the same id.
  // STRICT: there is no fallback id. If the env var is missing the server still
  // starts (so the failure is visible per call instead of a dead MCP) but EVERY
  // tool call returns a `validation` error. In-process subagents share this
  // process, so they share this id; pane teammates link to their lead via the
  // dictionary (`parent_id`).
  const sessionId = (process.env.CLAUDE_CODE_SESSION_ID || '').trim();
  if (!sessionId) {
    log('ERROR: ' + MISSING_SESSION_ID_MESSAGE + ' — all tool calls will fail until the MCP is restarted with it set');
  }
  const requireSession = (): void => {
    if (!sessionId) throw new Error(MISSING_SESSION_ID_MESSAGE);
  };

  // Register this session in the dictionary (fill-empty-only, fail-open). Detection
  // never overwrites a value already present, so manual `kg session set` edits stick.
  if (sessionId) try {
    // Teammate iff our parent Claude process was launched with --agent-id <name>@<team>.
    const mate = detectTeammate(readProcessArgv(relay.hostPid ?? process.ppid));
    const lead = mate?.lead ?? '';
    fillSession(sessionId, {
      started_at: new Date().toISOString(),
      status: 'active',
      project_dir: project.projectDir, // the folder that holds .knowledge-graph/, wherever the session started
      branch: currentGitBranch(project.workDir),
      parent_id: lead && lead !== sessionId ? lead : '',
      agent_id: mate?.agent_id ?? '',
    });
  } catch (e) {
    log('session-dictionary: register failed (non-fatal):', e);
  }

  // Root (parent) session this process's calls are attributed to. Re-resolved per
  // call so a `kg session set` re-parent takes effect without a restart. Fail-open.
  function currentRoot(): string {
    try {
      touchLastSeen(sessionId);
      return resolveRoot(sessionId);
    } catch {
      return sessionId;
    }
  }

  // F3 (C2): the key this caller's anchor and focus trail live under: the actor base (own id for a pane
  // teammate, else the root) plus `/agent_id` for an in-process subagent. The lead's actor equals its root.
  function currentActor(agentId?: string): string {
    let base = sessionId;
    let isTeammate = false;
    try {
      base = actorBase(sessionId);
      isTeammate = base !== resolveRoot(sessionId);
    } catch {
      /* fail open to the own id */
    }
    // A pane teammate is its own actor; an agent_id on its call is ignored (the board would misclassify T/<agent>).
    return agentId && !isTeammate ? `${base}/${agentId}` : base;
  }

  // Register (or re-register) this session with the daemon. Called at startup and
  // again after every revive — without re-connecting, the freshly respawned daemon
  // would count clients=0 and idle-shut-down in ~5min even while we're working.
  async function connectSession(): Promise<void> {
    await fetch(`${daemonUrl}/rpc/connect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // pid lets the daemon reap this session if we die without /rpc/disconnect.
      body: JSON.stringify({ session_id: sessionId, pid: process.pid }),
    }).catch(() => {});
  }

  // Respawn/rediscover the daemon and re-register. ensureDaemon() already handles
  // health-check → cleanup stale files → fork a new daemon, returning a live URL.
  async function reviveDaemon(): Promise<void> {
    log('Daemon unreachable — reviving via ensureDaemon()');
    daemonUrl = await ensureDaemon(project, config);
    await connectSession();
    log(`Daemon revived at ${daemonUrl}`);
  }

  // RPC wrapper with single self-heal retry (delegates to the pure helper). Note
  // the `daemonUrl` closure is re-read on retry, so the second attempt targets the
  // freshly revived daemon.
  // F6: every proxied call carries this process's pid, so a daemon that restarted (or never saw /rpc/connect) registers the
  // session from its next call and does not idle out under a client that only sends calls. The CLI and hooks do not send it.
  const callRpc = (method: string, params: unknown) =>
    callWithRevive(() => rpcCall(daemonUrl, method, { ...(params as Record<string, unknown>), client_pid: process.pid }), reviveDaemon);

  // Installed BEFORE the first /rpc/connect (dogfood item 40, proven: a SIGINT right after the daemon counted this client hit the
  // default action and killed it with exit null; the daemon registers us at connect, so the handler must already be there).
  // Claude Code exiting: disconnect, preserve daemon for other sessions. Claude Code
  // stops stdio MCP servers with SIGINT on every normal exit, so SIGINT must NOT kill
  // the shared daemon (it used to, taking down every other session); it takes the same
  // path as SIGTERM. Claude Code can also just close our stdin, so stdin end/close and
  // SIGHUP take the same path. `kg stop` is the explicit daemon kill. SIGKILL cannot be
  // caught — the daemon's pid reaper covers that.
  let leaving = false;
  async function disconnectAndExit(): Promise<void> {
    if (leaving) return;
    leaving = true;
    try {
      await fetch(`${daemonUrl}/rpc/disconnect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session_id: sessionId }),
        signal: AbortSignal.timeout(2000),
      }).catch(() => {});
      await server.close();
    } catch { /* ignore */ }
    process.exit(0);
  }
  process.on('SIGINT', disconnectAndExit);
  process.on('SIGTERM', disconnectAndExit);
  process.on('SIGHUP', disconnectAndExit);
  process.stdin.on('end', disconnectAndExit);
  process.stdin.on('close', disconnectAndExit);
  await connectSession();

  const server = new McpServer({ name: 'knowledge-graph', version: getRuntimeVersion() });
  // Knowle-jaeb8hr: a client older than the installed kg says so, once per installed build, after the result.
  const stale = createStaleNotice();
  // Knowle-sihi315: a stale client refuses a close before the close check runs (the call fails through the error envelope).
  const refuseStaleClose = (tool: string, params: Record<string, unknown>): Record<string, unknown> => {
    const line = staleCloseRefusal(stale.builds(), tool, params);
    if (line) throw new Error(line);
    return params;
  };
  // Knowle-8w8nntq: a relay older than this server part cannot restart it for the next install: say so once per server part.
  let relayLine = relayProtocolLine(relay.protocol);
  const noticed = <R extends { content: Array<{ type: 'text'; text: string }> }>(r: R): R => {
    const lines = [stale.next(), relayLine].filter((l): l is string => !!l);
    relayLine = null;
    return withNotice(r, lines.length ? lines.join('\n') : null);
  };

  // Server rule BR-1: a store needs a successful knowledge_list in this session part (src/tools/guards.ts). A restart forgets.
  let topicsListed = false;

  // Helper: proxy tool call to daemon
  function proxyTool(
    name: string,
    description: string,
    schema: Record<string, z.ZodTypeAny>,
    methodName: string,
    prepare?: (params: Record<string, unknown>) => Promise<Record<string, unknown>>,
    /** The session's form of the result; it is sent without indentation. */
    forSession?: (result: any) => unknown,
  ) {
    const actorTool = ACTOR_TOOLS.has(name);
    server.tool(name, description, actorTool ? { ...schema, agent_id: AGENT_ID_SCHEMA } : schema, async (rawParams) => {
      try {
        requireSession(); // strict: no session id => validation error, never a silent fallback
        // F3: agent_id is trusted only on the tools the kg-tool-guard.sh hook tags (it strips a forged one).
        const { agent_id: agentId, ...rawRest } = rawParams as Record<string, unknown> & { agent_id?: string };
        const params = prepare ? await prepare(rawRest) : rawRest;
        const actor = currentActor(actorTool ? agentId : undefined);
        // Thread session identity into every RPC as an extra field the daemon
        // can read. Does not alter the existing tool param shape. A caller-supplied
        // session_id wins (e.g. state_get_context/state_get_plan reading another
        // session, or '' to span all project sessions); otherwise use the minted id.
        // The minted/env id is resolved to its ROOT session so subagents,
        // teammates and /clear chains all write under one id. `client_session_id`
        // keeps the real process id for daemon liveness tracking.
        const callerSessionId = (params as { session_id?: string }).session_id;
        const root = currentRoot();
        const result = await callRpc(methodName, {
          ...params,
          // state_get_context reads the ACTOR's own trail by default (the daemon falls back to the root's).
          session_id: callerSessionId ?? (name === 'state_get_context' ? actor : root),
          root_session_id: root,
          actor_id: actor,
          client_session_id: sessionId,
          // Set after the caller's fields, so a caller cannot set it.
          ...(name === 'knowledge_store' ? { topics_listed: topicsListed } : {}),
        });
        if (name === 'knowledge_list') topicsListed = true;
        // Success envelope: { ok:true, data }. See "Unified response envelope".
        const text = forSession ? JSON.stringify(wrapSuccess(forSession(result))) : JSON.stringify(wrapSuccess(result), null, 2);
        return noticed({ content: [{ type: 'text' as const, text }] });
      } catch (e) {
        // Error envelope: { ok:false, error:{code,message,retryable,hint} }.
        // isError:true stays (MCP standard) — the {ok:false} lives inside text.
        return noticed({
          content: [{ type: 'text' as const, text: JSON.stringify(wrapError(e), null, 2) }],
          isError: true,
        });
      }
    });
  }

  // Tools answered in this process from daemon data plus local git (links 7.3: git never runs under the
  // daemon's RPC mutex). Same envelope as proxyTool.
  function clientTool(
    name: string,
    description: string,
    schema: Record<string, z.ZodTypeAny>,
    handler: (params: any) => Promise<unknown>,
    /** Lines added after the result, one text block each; the result block itself is unchanged. */
    extraBlocks?: () => string[],
  ) {
    server.tool(name, description, ACTOR_TOOLS.has(name) ? { ...schema, agent_id: AGENT_ID_SCHEMA } : schema, async (params) => {
      try {
        requireSession();
        const content = [{ type: 'text' as const, text: JSON.stringify(wrapSuccess(await handler(params)), null, 2) }];
        for (const t of extraBlocks?.() ?? []) content.push({ type: 'text' as const, text: t });
        return noticed({ content });
      } catch (e) {
        return noticed({ content: [{ type: 'text' as const, text: JSON.stringify(wrapError(e), null, 2) }], isError: true });
      }
    });
  }

  // ============================================================
  // Register all tools (proxy to daemon)
  // ============================================================

  proxyTool(
    'knowledge_query',
    'Search knowledge base using semantic + graph retrieval. Archived versions (left by knowledge_evolve) are never returned. Result: { chunks, total, governing_rules }. governing_rules (max 3, outside filters.limit) are rule/decision chunks linked CONSTRAINS or GOVERNED_BY to a returned chunk and not already returned: read them before acting on the chunks. A bead (category issue) comes with issue_ref, status and the start of its text; issue_show gives the rest. left_out, when present: how many lower-ranked results did not fit; narrow the query or the filters to see them.',
    {
      query: z.string().describe('Natural language search query'),
      filters: z.object({
        domain: z.string().optional(),
        category: categoryEnum.optional(),
        importance: importanceEnum.optional(),
        tags: z.array(z.string()).optional(),
        layer: z.string().optional(),
        min_confidence: z.number().min(0).max(1).optional(),
        lifecycle: lifecycleEnum.optional(),
        since: z.string().optional(),
        limit: z.number().int().positive().optional().describe('Max results to return (default 25). Full network neighborhood is scored, then the top-N by relevance are returned.'),
      }).optional(),
    },
    'knowledge_query',
    undefined,
    sessionAnswer,
  );

  proxyTool(
    'knowledge_store',
    'Store a business logic insight as a knowledge chunk. Content should be natural language describing domain rules, business constraints, workflow rationale, or cross-feature relationships — NOT code patterns, class names, or technical implementation details. Ask the user to confirm uncertain inferences before storing. ENTITY RULES: Max 4 entities per chunk. If 2+ entities, MUST include relations[] describing how they interact. Use EntityObject {name, alias} format for entities with abbreviations.',
    {
      content: z.string().min(1).max(5000).describe('Natural-language content, 1-5000 characters.'),
      metadata: metadataSchema.describe('REQUIRED object: { summary (<=200 chars), keywords (1-15), domain (<=50 chars), category (enum), importance (enum) } plus optional fields.'),
    },
    'knowledge_store',
  );

  proxyTool(
    'knowledge_link',
    'Create a relationship between two knowledge chunks. supersedes goes from the newer note (source) to the older one (target), needs a reason, and takes the older one out of search.',
    {
      source_id: z.string().describe(CHUNK_ID_DESCRIBE),
      target_id: z.string().describe(CHUNK_ID_DESCRIBE),
      relation: relationEnum,
      reason: z.string().optional().describe('Only for supersedes, and then required: what changed.'),
    },
    'knowledge_link',
  );

  proxyTool(
    'knowledge_list',
    'Browse knowledge chunks by filters.',
    {
      filters: z.object({
        domain: z.string().optional(),
        category: categoryEnum.optional(),
        importance: importanceEnum.optional(),
        tags: z.array(z.string()).optional(),
        source: z.string().optional(),
        layer: z.string().optional(),
        min_confidence: z.number().min(0).max(1).optional(),
        lifecycle: lifecycleEnum.optional(),
        since: z.string().optional(),
      }).optional(),
      limit: z.number().optional(),
    },
    'knowledge_list',
  );

  proxyTool(
    'knowledge_delete',
    'Delete a knowledge chunk and all its relationships. Validated/promoted/canonical chunks require a reason.',
    { id: z.string().describe(CHUNK_ID_DESCRIBE), reason: z.string().optional() },
    'knowledge_delete',
  );

  proxyTool(
    'knowledge_evolve',
    'Update a knowledge chunk: re-embed, version bump, re-link. Refuses beads (chunks with an issue_ref): edit those with issue_update.',
    {
      id: z.string().describe(CHUNK_ID_DESCRIBE),
      new_content: z.string().min(1).max(5000),
      new_metadata: z.object({
        summary: z.string().min(1).max(200).optional().describe('1-200 characters (hard limit).'),
        keywords: z.array(z.string().min(2)).min(1).max(15).optional(),
        domain: z.string().max(50).optional(),
        category: categoryEnum.optional(),
        importance: importanceEnum.optional(),
        layer: z.string().optional(),
        entities: z.array(entitySchema).max(4).optional(),
        relations: z.array(storeRelationSchema).max(4).optional(),
        suggested_relations: z.array(z.object({
          concept: z.string(),
          relation: suggestedRelationEnum,
        })).optional(),
        tags: z.array(z.string()).optional(),
      }).optional(),
      reason: z.string(),
    },
    'knowledge_evolve',
  );

  proxyTool(
    'knowledge_validate',
    'Confirm or refute a knowledge chunk. A refute needs evidence_kind and evidence: reality or owner hides the chunk, reasoning only marks it in doubt (then ask the owner). See CLAUDE.md Validation Policy.',
    {
      id: z.string().describe(CHUNK_ID_DESCRIBE),
      action: z.enum(['confirm', 'refute']),
      evidence_kind: z.enum(['reality', 'owner', 'reasoning']).optional().describe('How you know: reality (checked code, test or run), owner (the owner said so), reasoning (you only think so; refute only)'),
      evidence: z.string().optional(),
      context: z.string().optional(),
    },
    'knowledge_validate',
  );

  proxyTool(
    'knowledge_promote',
    'Promote a knowledge chunk to higher status. Caller should verify golden evidence sources. See CLAUDE.md Validation Policy.',
    {
      id: z.string().describe(CHUNK_ID_DESCRIBE),
      new_category: categoryEnum.optional(),
      new_importance: importanceEnum.optional(),
      reason: z.string(),
    },
    'knowledge_promote',
  );

  proxyTool(
    'knowledge_briefing',
    'Generate a domain overview briefing from the knowledge graph: domain summaries, stats, open questions, recent changes, stale knowledge. Use at session start for context.',
    {
      top_domains: z.number().optional().describe('Max domains to include'),
      recent_days: z.number().optional().describe('Days to look back for recent changes'),
    },
    'knowledge_briefing',
  );

  proxyTool(
    'knowledge_export',
    'Export knowledge graph as formatted markdown or JSON, grouped by domain/category/lifecycle.',
    {
      group_by: z.enum(['domain', 'category', 'lifecycle']).default('domain'),
      min_lifecycle: z.enum(['refuted', 'hypothesis', 'active', 'validated', 'promoted', 'canonical']).optional(),
      format: z.enum(['markdown', 'json']).default('markdown'),
      include_content: z.boolean().default(true),
    },
    'knowledge_export',
  );

  proxyTool(
    'knowledge_ingest',
    'Chunk raw text into knowledge candidates. Does NOT auto-store — returns candidates for review. Claude must interview the user before storing each candidate.',
    {
      content: z.string().min(1).max(50000).describe('Raw text to chunk and analyze'),
      source: z.string().optional().describe('Origin of the text'),
      domain_hint: z.string().max(50).optional().describe('Suggested domain'),
    },
    'knowledge_ingest',
  );

  // ============================================================
  // Life Knowledge tools (operational layer)
  // ============================================================

  const lifeMetadataSchema = z.object({
    summary: z.string().min(1).max(200).describe(SUMMARY_DESCRIBE),
    keywords: z.array(z.string().min(2)).min(1).max(15).describe(KEYWORDS_DESCRIBE),
    domain: z.string().max(50).describe(DOMAIN_DESCRIBE),
    category: z.enum(['fact', 'rule', 'insight', 'workflow']).describe('REQUIRED. Exactly one of: fact | rule | insight | workflow.'),
    importance: importanceEnum.describe(IMPORTANCE_DESCRIBE),
    tags: z.array(z.string()).optional(),
    entities: z.array(z.string().min(2)).optional(),
    source: z.string().optional(),
  });

  proxyTool(
    'life_store',
    'Store an operational learning (coding gotcha, pattern, workaround). NOT for domain/business knowledge — use knowledge_store for that. Requires at least one life:* tag.',
    { content: z.string().min(1).max(5000), metadata: lifeMetadataSchema },
    'life_store',
  );

  proxyTool(
    'life_feedback',
    'Report success or failure after applying an operational learning. Adjusts score: +1 for success, -1 for failure. Score 0 = hidden, score 10 = skill-eligible.',
    { id: z.string().describe(CHUNK_ID_DESCRIBE), outcome: z.enum(['success', 'failure']), context: z.string().optional() },
    'life_feedback',
  );

  proxyTool(
    'life_draft_skill',
    'Generate a draft Claude skill from high-score operational learnings in a domain. Does NOT auto-install — returns draft content for review.',
    { domain: z.string(), target_skill_path: z.string().optional(), force: z.boolean().optional() },
    'life_draft_skill',
  );

  // ============================================================
  // Decision record tool (durable architectural/design decisions)
  // ============================================================

  proxyTool(
    'decision_record',
    'Record an architectural/design decision with rationale and what it supersedes. Every decision must say which bead will do the work it promises (work: ["<bead ref>"]) or that it promises none (work: ["none"]); a call without it is refused. Stored as durable, queryable knowledge (semantic search + supersede lineage), NOT subject to dedup so near-identical iterative decisions each persist.',
    {
      content: z.string().min(1).max(5000).describe('Natural-language description of the decision and its rationale'),
      summary: z.string().min(1).max(200).describe('One-sentence description of the decision'),
      domain: z.string().max(50).describe('Topic area for the decision'),
      keywords: z.array(z.string().min(2)).min(1).max(15).describe('Search terms'),
      importance: importanceEnum.optional().describe('Priority signal (defaults to high)'),
      supersedes_id: z.string().optional().describe('Chunk id of the decision this one replaces (full UUID or unique >= 8-hex-char prefix)'),
      rationale: z.string().optional().describe('Reason for superseding the prior decision (used on the SUPERSEDES edge)'),
      work: z.array(z.string()).optional().describe('REQUIRED unless open_bead is given. The bead ref(s) that will do the work this decision promises, e.g. ["upcozm-a3f9k2x"], or ["none"] when it promises no work. "none" stands alone; step refs are refused; the KG lists decisions whose beads are not done (kg promises).'),
      open_bead: z.object({
        title: z.string().min(1),
        description: z.string().optional(),
        priority: issuePriorityEnum.optional(),
      }).optional().describe('Create the bead that will do the promised work in the same call; its ref joins work and is returned as opened_bead'),
    },
    'decision_record',
  );

  // ============================================================
  // Goal tool (per-session anti-drift north star)
  // ============================================================

  proxyTool(
    'goal_set',
    "Set THIS session's goal: a short north star injected at session start, periodically, before file edits and after compaction, so you do not drift. It is stored as \"set by agent, unverified\". Pass issue_ref when the goal serves a bead: the goal then ends by itself when that bead closes. End a finished goal with goal_clear. Only the lead (root) session sets it: a subagent's or teammate's call is refused, the goal belongs to the lead. Latest call wins. When anchoring a bead prints a ready goal_set call, make it.",
    {
      goal: z.string().min(1).describe('The session objective — one short, outcome-focused sentence (the north star). No hard length cap, but keep it short — it is re-injected periodically.'),
      done_criteria: z.string().optional().describe('How you will know the goal is achieved (optional)'),
      non_goals: z.string().optional().describe('Explicitly out-of-scope, to fight scope drift (optional)'),
      rules: z.string().optional().describe("The person's standing rules, one text shown on the Rules line of every full goal copy. Omit it to keep the rules of the session's last goal, also after that goal ended; an empty text clears them."),
      issue_ref: z.string().optional().describe('The bead this goal serves (e.g. upcozm-a3f9k2x); closing that bead ends the goal'),
    },
    'goal_set',
  );

  proxyTool(
    'goal_clear',
    "End THIS session's goal when it is done or no longer applies; it is archived with your reason and no longer injected. A goal with issue_ref also ends by itself when its bead closes. Only the lead (root) session clears it: a subagent's or teammate's call is refused.",
    {
      reason: z.string().min(1).describe('Why the goal ends, e.g. "done" or "objective changed"'),
    },
    'goal_clear',
  );

  // ============================================================
  // Session state tools (active_context — append-only working focus)
  // ============================================================

  proxyTool(
    'state_set_context',
    'Record what you are currently working on: focus, the file/feature being touched, the immediate next step. Call when you start or pivot a task so a future session can resume. Pass current_issue with an issue_ref to anchor this session to a kg beads issue — decisions/insights/knowledge you write afterward will auto-link back to that issue (the closed loop). Pass an empty string to clear the anchor.',
    {
      focus: z.string().min(1).describe('What you are currently working on (short focus statement)'),
      next_step: z.string().optional().describe('The immediate next step to take'),
      refs: z.array(z.string()).optional().describe('Files/features being touched'),
      note: z.string().optional().describe('Optional extra context'),
      current_issue: z.string().optional().describe('issue_ref to anchor this session to (chunks written afterward auto-link to it); empty string clears it'),
    },
    'state_set_context',
  );

  proxyTool(
    'state_get_context',
    "READ one session's focus trail (not tasks/plans/decisions). Returns latest focus + recent actions + next step for a single session. Use when you only need 'what was THIS session doing?'. For a full cross-session catch-up, use state_resume instead.",
    {
      session_id: z.string().optional().describe("Session to read (defaults to your own; empty string spans all sessions of the project)"),
      limit: z.number().int().positive().optional().describe('Max trail entries to return (default 10)'),
      since: z.string().optional().describe('ISO timestamp — only return entries at or after this time'),
    },
    'state_get_context',
  );

  // ============================================================
  // Plan snapshot tools (immutable, versioned plan clones)
  // ============================================================

  proxyTool(
    'state_save_plan',
    'Save a snapshot of a plan document you just wrote. Clones the file into local state storage, versioned and immutable — version 1 is the original plan.',
    {
      source_path: z.string().min(1).describe('Absolute path to the .md plan file to clone'),
      title: z.string().optional().describe('Plan title (defaults to the source filename); versions are grouped by title'),
      ts: z.string().optional().describe('Optional timestamp for the clone filename (defaults to now)'),
    },
    'state_save_plan',
  );

  proxyTool(
    'state_get_plan',
    'Retrieve a saved plan: the active version by default, or a specific version (version 1 = original). Returns the cloned file path + metadata.',
    {
      title: z.string().optional().describe('Plan title to retrieve (defaults to the most recently saved plan)'),
      version: z.number().int().positive().optional().describe('Specific version to retrieve (1 = original); omit for the active/latest version'),
      session_id: z.string().optional().describe("Project-scoped by default so a fresh session can read the original/current plan; pass another session's id to narrow to only that session's plans"),
    },
    'state_get_plan',
  );

  // ============================================================
  // Task ledger tools (progress tracking — status + blocked_by)
  // ============================================================

  proxyTool(
    'state_task_upsert',
    "Create or update a task/subtask with a status (pending/in_progress/blocked/done/deferred) and optional blocked_by references. Use to track what is done, left, or blocked across sessions. Set status='deferred' for someday/maybe work you are intentionally NOT doing now — deferred tasks are prime candidates for orphaning, so they surface in state_prune and resume nudges.",
    {
      task_id: z.string().optional().describe('Task id to update in place; omit to create a new task'),
      title: z.string().min(1).describe('Task title'),
      status: z.enum(['pending', 'in_progress', 'blocked', 'done', 'deferred']).describe("Task status. 'deferred' = someday/maybe (intentionally parked)."),
      blocked_by: z.array(z.string()).optional().describe('Task ids this task is blocked by'),
      note: z.string().optional().describe('Optional free-text note'),
      expected_version: z.number().int().positive().optional().describe('Optimistic concurrency: the version you last read. When provided on an update, the write only succeeds if the task is still at this version; otherwise it fails with a conflict instead of clobbering a concurrent update.'),
    },
    'state_task_upsert',
  );

  proxyTool(
    'state_task_list',
    "List tasks filtered by status/session. Answers 'what is the current status?' — what is done, in progress, blocked, pending, or deferred.",
    {
      session_id: z.string().optional().describe('Session to list (defaults to all sessions of the project)'),
      status: z.enum(['pending', 'in_progress', 'blocked', 'done', 'deferred']).optional().describe('Filter by status'),
    },
    'state_task_list',
  );

  // ============================================================
  // Resume + checkpoint tools (fold current state into a resume packet)
  // ============================================================

  proxyTool(
    'state_checkpoint',
    "WRITE-a-snapshot at a boundary. Folds THIS session's current context + active plan + open tasks + recent decisions into one packet. Call before a long pause or before compaction to bookmark where you are. To READ back at the start of a new session, use state_resume (project-scoped) — do not use checkpoint to read.",
    {},
    'state_checkpoint',
  );

  proxyTool(
    'state_resume',
    "THE 'catch me up' TOOL — start here at the beginning of any session. READ the full project-wide briefing: last active context, active plan, open/blocked tasks, orphaned intentions, recent decisions. Project-scoped, so it works on a brand-new session with no prior history. Prefer this over state_get_context (single-session) and state_checkpoint (write).",
    {
      since_days: z.number().int().positive().optional().describe('Only surface state touched within the last N days (default: all time)'),
    },
    'state_resume',
  );

  proxyTool(
    'state_sessions',
    'List the currently-connected sessions for this project (id, connected time, last activity). Use to see what other sessions are live.',
    {},
    'state_sessions',
  );

  proxyTool(
    'state_projection',
    'View a merged, cross-session focus/task board across all live sessions of this project — what every concurrent session is currently working on.',
    {
      project_id: z.string().optional().describe('Project to view (defaults to the current project)'),
    },
    'state_projection',
  );

  // ============================================================
  // Anti-orphaning GC (surface / evict forgotten intentions)
  // ============================================================

  proxyTool(
    'state_prune',
    "READ-ONLY. Report orphaned tasks/intentions not touched in N days (things created 'to do later' that nobody returned to). Answers 'what did I mean to do but forgot?'. Does NOT modify anything — to clear them, call state_evict_orphans separately.",
    {
      project_id: z.string().optional().describe('Project to inspect (defaults to the current project)'),
      older_than_days: z.number().int().positive().optional().describe('Age cutoff — rows not touched in this many days are orphaned (default 7)'),
    },
    'state_prune',
  );

  proxyTool(
    'state_evict_orphans',
    'DESTRUCTIVE (soft). Soft-evict (active=false) the orphaned tasks/intentions that state_prune surfaces, dropping them out of the working ledger. Pinned rows and plans are never touched. Call state_prune first to review, then this to clear.',
    {
      project_id: z.string().optional().describe('Project to evict from (defaults to the current project)'),
      older_than_days: z.number().int().positive().optional().describe('Age cutoff — rows not touched in this many days are evicted (default 7)'),
    },
    'state_evict_orphans',
  );

  proxyTool(
    'state_compact',
    'Fold old active-context events into a summary snapshot to keep the working-memory stream bounded. Pinned rows, plans, tasks, and the newest N events are never compacted.',
    {
      project_id: z.string().optional().describe('Project to compact (defaults to the current project)'),
      keep_recent: z.number().int().positive().optional().describe('Newest N active-context/event rows per session to always keep verbatim (default 50)'),
    },
    'state_compact',
  );

  // ============================================================
  // kg beads — issue tracker (first-class graph nodes)
  // ============================================================

  proxyTool(
    'issue_create',
    "Create a durable, team-synced issue/bug/ticket as a first-class graph node (kg beads). Use for actionable work that must be DONE and tracked — NOT for 'what am I doing now' (that's state_set_context) or a design rationale (that's decision_record). Returns a short issue_ref (e.g. 'upcoz-a3f9') to cite in commits/PRs. On creation it backward-scans pre-existing chunks: it auto-links high-similarity orphans (returned as auto_linked_chunks) and returns candidate_orphans (borderline matches) — review those and issue_link the relevant ones, so 'work first, file issue later' chunks are gathered instead of orphaned. It also returns related_beads: earlier beads whose text reads alike (hints only); for a hotfix, show them and ask the person which one it fixes, propose it with issue_relate {relation: 'fixes'}, and the person confirms with kg links confirm. Per project policy, create issues on user request/confirmation, not speculatively.",
    {
      title: z.string().min(1).max(200).describe('Short issue title (becomes the summary)'),
      description: issueDescriptionSchema.optional().describe('Full issue detail: repro, root cause, scope; an Epic in its template shape (up to 30,000 characters)'),
      source: z.string().max(500).optional().describe('Where the issue came from: a ticket address, or "prompt"'),
      priority: issuePriorityEnum.optional().describe('p0 (highest) .. p3. Default p2'),
      blocked_by: z.array(z.string()).optional().describe('issue_ref values (short IDs, NOT UUIDs) this issue is blocked by'),
      domain: z.string().max(50).optional().describe('Topic area (default "issues")'),
      keywords: z.array(z.string().min(2)).max(15).optional().describe('Search terms (auto-derived from title if omitted)'),
      modules: z.array(z.string()).optional().describe('Architecture module ids this work touches, e.g. ["M03"] (stored as tags module:M03; before an edit the KG warns when a file is in a module the bead does not name)'),
    },
    'issue_create',
  );

  proxyTool(
    'issue_update',
    "Change an existing issue's priority (p0-p3), status (open/in_progress/blocked), blocked_by list, title or description (a description that repeats the title is refused: pass issue_show's description field). Title/description edits replace the text in place (re-embedded, version raised, no archive chunk); this is the ONLY way to edit an issue's text because knowledge_evolve refuses beads. blocked_by must contain issue_refs (short IDs like 'upcozm-a3f9'), NEVER chunk UUIDs — refs stay stable across team sync. To CLOSE a done issue, use issue_close instead. Pass expected_version (from issue_show/issue_list) for optimistic concurrency — the write is rejected if someone else changed the issue first.",
    {
      issue_ref: z.string().describe('The short issue ref to update'),
      status: issueStatusEnum.optional().describe('New status (use issue_close to close)'),
      priority: issuePriorityEnum.optional().describe('New priority'),
      blocked_by: z.array(z.string()).optional().describe('Replace the blocked_by list (issue_refs)'),
      title: z.string().min(1).max(200).optional().describe('New title (replaces the old one; the description is kept)'),
      description: issueDescriptionSchema.optional().describe('New description (replaces the old one; empty string clears it; up to 20,000 characters)'),
      expected_version: z.number().int().optional().describe('Optimistic CAS — reject if the current version differs'),
      modules: z.array(z.string()).optional().describe('Replace the bead\'s architecture module ids, e.g. ["M03","M07"]. Adding a module to a bead that already names some needs modules_reason'),
      modules_reason: z.string().max(500).optional().describe('Why the work spans the added module; added to the description with the date. Required when widening, ignored otherwise'),
      no_packet_reason: NO_PACKET_REASON.optional(),
      merged_change: MERGED_CHANGE.optional(),
    },
    'issue_update',
    (p) => closeParams(project, refuseStaleClose('issue_update', p), { sessionId }, 'issue_update'),
  );

  proxyTool(
    'issue_close',
    'Close an issue when its work is done. Hides it from default lists but PRESERVES its whole linked knowledge graph (decisions/insights stay queryable). Idempotent — closing an already-closed issue is a no-op. Reach for this to finish work instead of issue_update with status:closed. A bead closes only with proof its work was done: when a packet of it is on this machine its complete lint (kg change lint --complete) must pass; with no packet here the close is refused unless merged_change gives the address of the change that merged the work in another repository (the merged change is the proof: this close needs no consent, and counts as done for kg promises) or no_packet_reason says why (the developer left, the machine is lost; such a bead is never counted as done by kg promises; this close needs the person\'s own consent: the line "Close without proof: <ref>?", then their yes), while an umbrella bead with no packet closes through the done beads in its blocked_by: first run kg change coverage review (a reviewed coverage table; a current passing review closes it with no consent), and only when that path does not apply (the refusal says why) with the person\'s consent. Step beads are never closed here: tick the task (kg change tick).',
    {
      issue_ref: z.string().describe('The short issue ref to close'),
      expected_version: z.number().int().optional().describe('Optimistic CAS — reject if the current version differs'),
      no_packet_reason: NO_PACKET_REASON.optional(),
      merged_change: MERGED_CHANGE.optional(),
    },
    'issue_close',
    (p) => closeParams(project, refuseStaleClose('issue_close', p), { sessionId }, 'issue_close'),
  );

  proxyTool(
    'issue_list',
    "List issues (each: issue_ref, title, status, priority, blocked_by, version, updated_at), sorted by priority (p0 first). Closed issues are hidden unless include_closed is true. Answers 'what issues are open / what's the backlog'. For only the unblocked ones, use issue_ready instead. Step beads are hidden unless include_steps is true; issue_show on the Epic lists them.",
    {
      status: issueStatusEnum.optional().describe('Filter to one status'),
      priority: issuePriorityEnum.optional().describe('Filter to one priority'),
      include_closed: z.boolean().optional().describe('Include closed issues (default false)'),
      include_steps: z.boolean().optional().describe('Also list step beads (tag pr-step: the TODO items of an Epic packet, written by kg change todo sync); default false'),
      module: z.string().optional().describe('Only beads that name this architecture module id (e.g. "M03")'),
    },
    'issue_list',
  );

  // issue_show {with_code}: the code kind (local git, never the daemon) merged into the daemon's `related`.
  async function withRelatedCode(shown: Record<string, unknown>, ref: string): Promise<Record<string, unknown>> {
    const base = await callRpc('issue_related', { issue_ref: ref, with_meaning: false, session_id: currentRoot(), client_session_id: sessionId }) as RelatedBase;
    const code = computeRelated({ subject: { issue_ref: ref }, base, root: project.workDir, kgDir: project.kgDir, settings: linksSettings(projectSettingsRoots(project)), kinds: ['code'] });
    const m = mergeCode((shown.related as RelatedLink[] | undefined) ?? [], code);
    const missing = [...((shown.related_missing as string[] | undefined) ?? []), ...m.missing];
    return { ...shown, related: m.related, ...(missing.length ? { related_missing: missing } : {}) };
  }

  // W2 (workflow-tools 6.2): issue_show adds the bead's files, derived here from local git (links 7.3).
  clientTool(
    'issue_show',
    "Show one issue (title, whole description, status, priority, blocked_by) plus its linked neighborhood (`issue.description` is the text after the title, to pass back to issue_update): the decisions, insights, and knowledge chunks connected to it by graph edges (auto-linked while working, or attached via issue_link). This is the closed-loop payoff — 'what do we know about this bug, what did we decide, what was learned, even after it's closed'. Also returns files: the files of the commits whose Refs: trailer names the bead, each with its commit count (nothing is stored; outside a git repository files is empty and missing says why). `linked` holds chunks only; `related` lists the beads related to this one, each with its kind (edge, confirmed, knowledge, meaning, and code only with with_code) and evidence.",
    {
      issue_ref: z.string().describe("The issue to show (short ref, e.g. 'upcozm-a3f9')"),
      with_code: z.boolean().optional().describe('Also run the code kind of related beads (local git, 1-2 s); default off'),
    },
    async (p: { issue_ref: string; with_code?: boolean }) => {
      const base = await callRpc('issue_show', { issue_ref: p.issue_ref, session_id: currentRoot(), client_session_id: sessionId }) as Record<string, unknown>;
      const withCode = p.with_code ? await withRelatedCode(base, p.issue_ref) : base;
      // the daemon's `title` is cut at 200 characters: the session gets the whole one, so title, blank line and description are the stored text
      const { content, ...rest } = base.issue as Record<string, unknown> & { content: string };
      const issue = { ...rest, title: content.split('\n\n', 1)[0] };
      return withBeadEvidence(withBeadFiles({ ...withCode, issue }, project.workDir, p.issue_ref), project.kgDir, p.issue_ref);
    },
  );

  proxyTool(
    'issue_link',
    "Manually attach an existing knowledge chunk (decision/insight/fact/knowledge) to an issue by creating a graph edge, so issue_show surfaces it. Use when auto-link missed it: a chunk written while the session had no current_issue anchor (find these via issue_orphans), or an older chunk from before the issue existed. The chunk_id is a Chunk UUID from issue_orphans results or knowledge_query results (NOT an issue_ref). Default relation is relates_to.",
    {
      issue_ref: z.string().describe("The issue to attach to (short ref, e.g. 'upcozm-a3f9')"),
      chunk_id: z.string().describe('Chunk UUID to attach — copy the "id" field from issue_orphans or knowledge_query results (a unique >= 8-hex-char prefix also works)'),
      relation: relationEnum.optional().describe('Edge type (default relates_to; e.g. depends_on, contradicts)'),
    },
    'issue_link',
  );

  // Links L2 (spec 7.3): related beads. The daemon answers the stored and meaning kinds; the code kind
  // (git) is computed here.
  // Decisions whose promised work is not done (Epic knowle-n53hs7h): read from the sync folder, no daemon call.
  clientTool(
    'decision_promises',
    'List the open promises: active decisions (not superseded, refuted or archived) that carry no work field, or whose named beads are none of them done. Each entry has the decision id, date, summary and the reason it is open. Reads the sync folder only. One more text block per item file that does not parse names it (a decision in it is not read). Fix an entry by giving the decision its work (kg promises set <id> <bead ref>... | none) or by finishing the bead.',
    {},
    async () => openPromises(project.kgDir),
    () => brokenItemFiles(project.kgDir).map(brokenFileWarning),
  );

  clientTool(
    'issue_related',
    "Which beads relate to a bead, a file or folder, a piece of text (an error message, a log line, a user's words) or a chunk (a decision or learning), and why (read only). Kinds: confirmed (a link a person confirmed with kg links confirm, or one an agent proposed with issue_relate, marked proposed), code (local git: blame of the lines the bead's commits changed, then rarity-weighted file history; for a text, the commits whose change contains the text or its translation key; a bead's commits are found by their Refs: <bead> trailer), knowledge (beads linked to the same decisions or learnings, scored; shared chunks as evidence), meaning (beads whose text reads alike: a hint only). A text also lists chunks found by search; a chunk lists the beads linked to it and their relatives. Every kind but a person's confirmed link is a suggestion: show the evidence to the person. A pair a person rejected is hidden and counted. Exactly one subject: issue_ref, paths, text or chunk_id (an 8+ char prefix works). 'missing' says what could not be checked.",
    {
      issue_ref: z.string().optional().describe("The bead to start from (short ref, e.g. 'upcozm-a3f9k2x')"),
      paths: z.array(z.string()).optional().describe('Files or folders, relative to the project root, to start from instead'),
      text: z.string().optional().describe('An error message, log line or a user\'s words to start from instead'),
      chunk_id: z.string().optional().describe('A chunk (decision, rule, learning) to start from instead; an 8+ char prefix works'),
      kinds: z.array(z.enum(['confirmed', 'code', 'knowledge', 'meaning'])).optional().describe('Kinds to compute (default: all that fit the subject)'),
      limit: z.number().int().positive().optional().describe('Beads shown (default 5)'),
      all: z.boolean().optional().describe('Also list the pairs a person rejected, with the reason'),
    },
    async (p: { issue_ref?: string; paths?: string[]; text?: string; chunk_id?: string; kinds?: Array<'confirmed' | 'code' | 'knowledge' | 'meaning'>; limit?: number; all?: boolean; agent_id?: string }) => {
      assertOneSubject(p);
      const base = await callRpc('issue_related', {
        issue_ref: p.issue_ref ?? '',
        text: p.text ?? '',
        chunk_id: p.chunk_id ?? '',
        with_meaning: !p.kinds || p.kinds.includes('meaning'),
        actor_id: currentActor(p.agent_id),
        session_id: currentRoot(),
        client_session_id: sessionId,
      }) as RelatedBase;
      const result = computeRelated({
        subject: p.issue_ref ? { issue_ref: p.issue_ref } : p.text !== undefined ? { text: p.text } : p.chunk_id ? { chunk_id: p.chunk_id } : { paths: p.paths },
        base, root: project.workDir, kgDir: project.kgDir, settings: linksSettings(projectSettingsRoots(project)),
        kinds: p.kinds, limit: p.limit, all: p.all,
      });
      if (p.issue_ref && cacheable({ kinds: p.kinds, limit: p.limit, all: p.all })) writeLinksCache(project.kgDir, p.issue_ref, result);
      return result;
    },
  );

  // Links L2 (spec 7.3, 8): an agent PROPOSES a link; only `kg links confirm` at a terminal records a person's.
  clientTool(
    'issue_relate',
    "PROPOSE a link between two beads: relation fixes (issue_ref repairs a defect in other_ref's work, e.g. a hotfix and the feature it fixes), fixed_by (the reverse), related, or rejected (needs a note: why they are not related). Stored as proposed by this agent (agent:<session>), never as a person's confirmation; it never hides a pair and cannot replace a link a person set. Show issue_related's evidence first, then ask the person to confirm at a terminal: kg links confirm <issue_ref> <other_ref> --relation <relation>.",
    {
      issue_ref: z.string().describe('The bead the relation is about (short ref)'),
      other_ref: z.string().describe('The other bead (short ref)'),
      relation: z.enum(['fixes', 'fixed_by', 'related', 'rejected']).describe('fixes: issue_ref fixes other_ref; fixed_by: other_ref fixes issue_ref'),
      note: z.string().max(500).optional().describe('The evidence or the reason (required for rejected)'),
    },
    async (p: { issue_ref: string; other_ref: string; relation: string; note?: string }) =>
      callRpc('issue_relate', issueRelateRpcParams(p, sessionId, currentRoot())),
  );

  proxyTool(
    'issue_orphans',
    "Surface recent decision/insight chunks NOT linked to any issue — the chunk-side blind spot when current_issue was unset while writing them. Read-only; use issue_link to attach the ones that belong to an issue. Answers 'what knowledge did I capture that isn't tied to a ticket'.",
    {
      categories: z.array(z.string()).optional().describe('Chunk categories to scan (default: decision, insight)'),
      limit: z.number().int().positive().optional().describe('Max orphans to return (default 20)'),
      since: z.string().optional().describe('Only consider chunks created at/after this ISO timestamp'),
    },
    'issue_orphans',
  );

  proxyTool(
    'issue_ready',
    "List ready-to-work issues: open/in_progress issues whose every blocker is closed (like `bd ready`). Priority-sorted (p0 first). Answers 'what can I pick up next that isn't blocked'.",
    {
      priority: issuePriorityEnum.optional().describe('Filter to one priority'),
      include_steps: z.boolean().optional().describe('Also list step beads (tag pr-step: the TODO items of an Epic packet, written by kg change todo sync); default false'),
    },
    'issue_ready',
  );

  proxyTool(
    'issue_stale',
    "Read-only anti-graveyard report: open/in_progress issues untouched for N days (default 14), oldest first. Symmetric to state_prune for session memory. Answers 'what backlog have we forgotten'.",
    {
      days: z.number().int().positive().optional().describe('Staleness threshold in days (default 14)'),
    },
    'issue_stale',
  );

  // ============================================================
  // Attachment tools — content-addressed image evidence
  // ============================================================

  const attachTargetSchema = {
    chunk_id: z.string().optional().describe('Target chunk UUID or unique >= 8-hex-char prefix (mutually exclusive with issue_ref)'),
    issue_ref: z.string().optional().describe("Target issue ref, e.g. 'upcozm-a3f9' (mutually exclusive with chunk_id)"),
  };

  proxyTool(
    'attachment_add',
    "Attach an evidence IMAGE (screenshot/photo/pdf) to an existing chunk or issue. The KG COPIES the file's bytes into itself (content-addressed by sha256), so the original can be deleted and the team gets it via git. Use for VISUAL proof of something already captured as a chunk/issue (e.g. 6 dialog screenshots proving a bug) — the image never stands alone, it always attaches to a chunk/issue. Caption is display-only (NOT searched). Returns rel_path you can then Read to view the image.",
    {
      source: z.string().min(1).describe('Absolute/relative path to a local image or pdf file to copy into the KG'),
      ...attachTargetSchema,
      caption: z.string().max(500).optional().describe('Display-only caption (NOT indexed for search)'),
    },
    'attachment_add',
  );

  proxyTool(
    'attachment_list',
    "List the evidence images attached to a chunk or issue: each with sha256, rel_path (Read it to view), filename, caption, mime, size. Answers 'what screenshots are on this issue/decision'. Missing bytes are skipped with a warning.",
    {
      ...attachTargetSchema,
    },
    'attachment_list',
  );

  proxyTool(
    'attachment_remove',
    'Detach an image (by sha256) from a chunk or issue. When no chunk references the image anymore, its bytes-index row and on-disk bytes are garbage-collected. Other chunks that still reference the same image keep it.',
    {
      sha256: z.string().min(1).describe('The content hash of the attachment to remove (from attachment_list)'),
      ...attachTargetSchema,
    },
    'attachment_remove',
  );

  proxyTool(
    'attachment_gc',
    "Report (and optionally evict) orphaned attachments: index rows referenced by zero chunks, and on-disk bytes files with no index row. Read-only by default (parity with issue_orphans/state_prune) — pass evict:true to actually delete.",
    {
      evict: z.boolean().optional().describe('Actually delete the orphans (default false = report only)'),
    },
    'attachment_gc',
  );

  // ============================================================
  // Session dictionary tools (machine-wide, handled CLIENT-SIDE — the data lives in
  // ~/.knowledge-graph/sessions/, not in the per-project daemon DB)
  // ============================================================

  function localTool(
    name: string,
    description: string,
    schema: Record<string, z.ZodTypeAny>,
    handler: (params: any) => unknown,
  ) {
    server.tool(name, description, schema, async (params) => {
      try {
        requireSession();
        return noticed({ content: [{ type: 'text' as const, text: JSON.stringify(wrapSuccess(handler(params)), null, 2) }] });
      } catch (e) {
        return noticed({ content: [{ type: 'text' as const, text: JSON.stringify(wrapError(e), null, 2) }], isError: true });
      }
    });
  }

  localTool(
    'session_list',
    'List sessions in the machine-wide session dictionary (all projects), newest first, each with its computed root_id. Pass id to read one session. Archived sessions are hidden unless include_archived is true. `this_session` / `this_root` identify the caller.',
    {
      id: z.string().optional().describe('Return only this session'),
      include_archived: z.boolean().optional().describe("Include sessions with status 'archived' (default false)"),
    },
    (p: { id?: string; include_archived?: boolean }) => {
      const withRoot = (r: Record<string, unknown> & { id: string }) => ({ ...r, root_id: resolveRoot(r.id) });
      const rows = p.id
        ? [readSession(p.id)].filter((r): r is NonNullable<typeof r> => r !== null)
        : listSessions().filter((r) => p.include_archived || r.status !== 'archived');
      return { this_session: sessionId, this_root: currentRoot(), sessions: rows.map(withRoot) };
    },
  );

  localTool(
    'session_update',
    'Edit a session dictionary entry. fields are merged over the existing record (arbitrary keys allowed; unknown fields are preserved; null deletes a field). Typical fields: name, parent_id, continues_id, note, status (active|archived). A link that creates a cycle is allowed and returns a warning. Use to adopt a session under a parent (set parent_id).',
    {
      id: z.string().min(1).describe('Session id to edit (created if missing)'),
      fields: z.record(z.string(), z.unknown()).describe('Fields to set; null deletes'),
    },
    (p: { id: string; fields: Record<string, unknown> }) => {
      const { record, warning } = updateSession(p.id, p.fields);
      return { session: { ...record, root_id: resolveRoot(record.id) }, ...(warning ? { warning } : {}) };
    },
  );

  // ============================================================
  // Connect to stdio transport
  // ============================================================

  const transport = new StdioServerTransport();
  await server.connect(transport);
  log(`MCP client connected (project: ${projectId}, daemon: ${daemonUrl})`);

}

/** The stderr line of `kg serve` when no project is found (spec 7.2 item 3, TR-8): the person's terminal, so it names the fix. */
export function noProjectLine(folder: string): string {
  return `knowledge-graph: no KG project in ${folder}; run kg init there to create one`;
}

/** The MCP instructions in the same case: they enter the model's context in every non-KG repository, so no kg init invitation. */
export function noProjectInstructions(folder: string): string {
  return `knowledge-graph: no KG project in ${folder}; KG tools are off here.`;
}

/**
 * `kg serve` in a folder with no KG project. install.sh registers the server at user scope, so Claude Code starts it in
 * every repository; instead of exiting (a bare "Connection closed") it answers the MCP handshake with zero tools and the
 * neutral instructions line, and lives until the client closes stdin. No daemon, no files.
 * McpServer answers tools/list only once a tool is registered, so the tools capability and an empty list are set here.
 */
export async function serveNoProject(folder: string): Promise<void> {
  log(noProjectLine(folder));
  const server = new McpServer({ name: 'knowledge-graph', version: getRuntimeVersion() }, { capabilities: { tools: {} }, instructions: noProjectInstructions(folder) });
  server.server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [] }));
  process.stdin.on('end', () => process.exit(0));
  await server.connect(new StdioServerTransport());
}
