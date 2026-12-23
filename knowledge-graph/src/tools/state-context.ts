import { randomUUID } from 'crypto';
import { IStorage } from '../storage/interface.js';
import { SessionStateRow, log } from '../types.js';

// === Result types ===

export interface StateSetContextResult {
  id: string;
  session_id: string;
  focus: string;
  next_step: string | null;
  refs: string[];
  created_at: string;
}

export interface StateContextEntry {
  id: string;
  focus: string;
  next_step: string | null;
  note: string | null;
  refs: string[];
  created_at: string;
}

export interface StateGetContextResult {
  session_id: string | null;
  latest: StateContextEntry | null;
  trail: StateContextEntry[];
  total: number;
}

const ARTIFACT_TYPE = 'active_context';

/** Prefix marking a current-issue anchor inside an active_context row's refs. */
const CURRENT_ISSUE_PREFIX = 'current_issue:';

/**
 * Read the issue_ref this session is currently anchored to, if any.
 * Scans active_context rows newest-first for a `current_issue:<ref>` marker.
 * Returns null if the session never set one (→ chunks written now are NOT
 * auto-linked, and surface via issue_orphans instead).
 */
export async function getCurrentIssue(
  storage: IStorage,
  sessionId: string,
  projectId: string,
): Promise<string | null> {
  const rows = await storage.listSessionState({
    project_id: projectId,
    artifact_type: ARTIFACT_TYPE,
    active: true,
    session_id: sessionId,
  });
  const sorted = rows.sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0));
  return currentIssueFromRows(sorted);
}

/**
 * The anchor named by the newest `current_issue:<ref>` marker in rows given NEWEST FIRST.
 * An explicit empty marker clears the anchor. Pure: shared by getCurrentIssue and `kg prime`.
 */
export function currentIssueFromRows(rowsNewestFirst: Array<{ refs?: string[] | null }>): string | null {
  return currentIssueMarker(rowsNewestFirst) ?? null;
}

/**
 * Three states for rows NEWEST FIRST: a ref (anchored), null (an explicit empty marker: cleared),
 * undefined (no marker at all). F3 needs the difference: an actor that cleared its anchor must not
 * fall back to its root's.
 */
export function currentIssueMarker(rowsNewestFirst: Array<{ refs?: string[] | null }>): string | null | undefined {
  for (const row of rowsNewestFirst) {
    const marker = (row.refs ?? []).find(r => r.startsWith(CURRENT_ISSUE_PREFIX));
    if (marker) {
      const ref = marker.slice(CURRENT_ISSUE_PREFIX.length).trim();
      return ref || null;
    }
  }
  return undefined;
}

/**
 * F3 (C2): the anchor an ACTOR sees. Its own marker wins (a ref, or an explicit clear); with no marker
 * a subagent or teammate falls back to its root's (today's behaviour for callers that never anchor).
 * `rootFallback: false` (a pane teammate's note links, item 42) reports no anchor instead of the lead's.
 * `owner` is the actor whose marker produced `ref`, so issue_close clears the right trail.
 */
export async function resolveAnchor(
  storage: IStorage,
  actor: string,
  root: string,
  projectId: string,
  opts: { rootFallback?: boolean } = {},
): Promise<{ ref: string | null; owner: string }> {
  const read = async (sid: string) => {
    const rows = await storage.listSessionState({
      project_id: projectId, artifact_type: ARTIFACT_TYPE, active: true, session_id: sid,
    });
    rows.sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0));
    return currentIssueMarker(rows);
  };
  const own = await read(actor);
  if (own !== undefined) return { ref: own, owner: actor };
  if (actor === root || !root || opts.rootFallback === false) return { ref: null, owner: actor };
  return { ref: (await read(root)) ?? null, owner: root };
}

/** Parse the JSON body of an active_context row into next_step + note (tolerant of malformed bodies). */
function parseContextBody(body: string): { next_step: string | null; note: string | null } {
  if (!body) return { next_step: null, note: null };
  try {
    const parsed = JSON.parse(body) as { next_step?: string | null; note?: string | null };
    return {
      next_step: parsed.next_step ?? null,
      note: parsed.note ?? null,
    };
  } catch {
    return { next_step: null, note: null };
  }
}

/** Map a stored SessionStateRow to a context entry for read-back. */
function rowToEntry(row: SessionStateRow): StateContextEntry {
  const { next_step, note } = parseContextBody(row.body);
  return {
    id: row.id,
    focus: row.title,
    next_step,
    note,
    refs: row.refs ?? [],
    created_at: row.created_at,
  };
}

/**
 * state_set_context handler.
 *
 * APPENDS a new active_context SessionState row on every call — never updates a
 * previous row — so the session keeps a full trail of what the AI worked on.
 */
export async function handleStateSetContext(
  storage: IStorage,
  sessionId: string,
  projectId: string,
  focus: string,
  nextStep?: string,
  refs?: string[],
  note?: string,
  currentIssue?: string,
  rootId?: string,
): Promise<StateSetContextResult> {
  const now = new Date().toISOString();
  const id = randomUUID();
  const normalizedNextStep = nextStep?.trim() || null;
  const normalizedNote = note?.trim() || null;
  const normalizedRefs = [...(refs ?? [])];
  // Anchor this session to an issue so chunks written now auto-link back to it.
  // Pass an empty string to explicitly clear the anchor.
  if (currentIssue !== undefined) {
    normalizedRefs.push(`${CURRENT_ISSUE_PREFIX}${currentIssue.trim()}`);
  }

  await storage.createSessionState({
    id,
    session_id: sessionId,
    root_id: rootId || sessionId,
    project_id: projectId,
    artifact_type: ARTIFACT_TYPE,
    status: 'current',
    title: focus,
    body: JSON.stringify({ next_step: normalizedNextStep, note: normalizedNote }),
    refs: normalizedRefs,
    version: 1,
    pinned: false,
    active: true,
    created_at: now,
    updated_at: now,
    last_touched_at: now,
  });

  log('state_set_context: appended active_context row', id, 'session', sessionId);

  return {
    id,
    session_id: sessionId,
    focus,
    next_step: normalizedNextStep,
    refs: normalizedRefs,
    created_at: now,
  };
}

/**
 * state_get_context handler.
 *
 * Lists active_context rows for a session (defaults to the caller's session;
 * when session_id is explicitly empty/omitted, spans all sessions of the
 * project), newest first, and returns the latest focus plus a recent trail.
 */
export async function handleStateGetContext(
  storage: IStorage,
  callerSessionId: string,
  projectId: string,
  requestedSessionId?: string,
  limit = 10,
  since?: string,
  rootId?: string,
): Promise<StateGetContextResult> {
  // Default to the caller's session; an explicit empty string means "all sessions".
  const targetSessionId = requestedSessionId !== undefined ? requestedSessionId : callerSessionId;
  const scopeAllSessions = targetSessionId === '';

  const list = (sid: string) => storage.listSessionState({
    project_id: projectId,
    artifact_type: ARTIFACT_TYPE,
    active: true, // compacted/evicted rows are out of the live stream
    ...(sid ? { session_id: sid } : {}),
  });
  let rows = await list(scopeAllSessions ? '' : targetSessionId);
  // F3: an actor with no trail of its own (a fresh subagent) reads its root's.
  if (rows.length === 0 && !scopeAllSessions && rootId && rootId !== targetSessionId) rows = await list(rootId);

  // Newest first (created_at is ISO-8601 — lexicographic order matches chronological).
  let sorted = rows.sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0));

  if (since) {
    sorted = sorted.filter((r) => r.created_at >= since);
  }

  const safeLimit = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 10;
  const trailRows = sorted.slice(0, safeLimit);
  const trail = trailRows.map(rowToEntry);

  return {
    session_id: scopeAllSessions ? null : targetSessionId,
    latest: trail.length > 0 ? trail[0] : null,
    trail,
    total: sorted.length,
  };
}
