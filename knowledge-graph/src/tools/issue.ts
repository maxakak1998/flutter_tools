import { doubtField, verdictViews, type VerdictView } from '../verdicts.js';
import { randomBytes } from 'crypto';
import { IStorage, ALL_ITEMS } from '../storage/interface.js';
import { Embedder } from '../engine/embedder.js';
import { Linker } from '../engine/linker.js';
import { ChunkMetadata, Importance, IssueStatus, IssuePriority, StoreResult, StepEmitter, StoredChunk, isArchived, log } from '../types.js';
import { EntityAliasRegistry } from '../entity-registry.js';
import { handleStore } from './store.js';
import { assertDescriptionCap } from '../issue-cap.js';
import { DROPPED_TAG, assertStepWritable, isStepBead, refPrefix } from './step-ref.js';
import { modulesOfTags, parseModuleIds, widenLine, withModuleTags } from '../bead-modules.js';
import type { TextChunk } from '../links/related.js';
import { badMergedChange, parseMergedChange } from '../merged-change.js';
import { PERSON_ASKED_AT_SHAPE } from '../pr/consent.js';
import { loadKnowledgeIndex, knowledgeHits, beadsOfChunk, type KnowledgeHint } from '../links/knowledge.js';
import { BEAD_RELATIONS, flipRelation, formatBeadLink, isProposed, mergeBeadLinks, parseBeadLink, storingRef, type BeadBrief, type BeadRelation } from '../links/bead-links.js';

/**
 * kg beads — issue tracker as first-class graph nodes.
 *
 * Issues are DURABLE Chunks (category 'issue') that ride the existing layer-based
 * git-sync path so a team sees them, just like decisions. Key design points:
 *  - dedup is bypassed (two bugs with similar titles = two issues).
 *  - status/priority/blocked_by live in dedicated Chunk columns synced via SyncChunkFile.
 *  - `issue_ref` is a short, human, SYNC-STABLE id. blocked_by holds issue_refs,
 *    NEVER the internal UUID `Chunk.id` (which is re-minted per machine on import).
 *  - ready-work is an in-memory join over listChunks (no graph traversal available).
 *
 * A large list cap is used everywhere issues are enumerated — the daemon default
 * of 50 would silently truncate a real 200+ issue tracker.
 */

const VALID_STATUS: IssueStatus[] = ['open', 'in_progress', 'blocked', 'closed'];
const VALID_PRIORITY: IssuePriority[] = ['p0', 'p1', 'p2', 'p3'];

/** Priority sort order (p0 first). */
const PRIORITY_ORDER: Record<string, number> = { p0: 0, p1: 1, p2: 2, p3: 3, '': 4 };

/**
 * Generate a short, human, sync-stable issue ref: `<prefix>-<base36(7)>`.
 * 36^7 ≈ 78 billion combinations — collisions are astronomically unlikely even
 * across machines that mint refs independently (addresses the multi-machine
 * collision concern), and a local listChunks scan double-checks within the daemon.
 */
function generateRef(prefix: string): string {
  // 5 random bytes → base36, padded/truncated to 7 chars.
  const n = parseInt(randomBytes(5).toString('hex'), 16);
  const s = n.toString(36).padStart(7, '0').slice(-7);
  return `${prefix}-${s}`;
}

/** List every issue chunk (uncapped by the default-50 limit). */
async function listAllIssues(storage: IStorage): Promise<StoredChunk[]> {
  const chunks = await storage.listChunks({ category: 'issue' }, ALL_ITEMS);
  // A real issue always has an issue_ref. Category-'issue' chunks without one (archive
  // ghosts from the old knowledge_evolve, or findings stored with the wrong category)
  // are not issues: hide them from every issue tool.
  return chunks.filter(c => !!c.issue_ref);
}

// ============================================================
// Auto-link — anchor a freshly written chunk to the session's current issue
// ============================================================

/**
 * If `issueRef` names a real issue, create a RELATES_TO edge from the new chunk
 * to that issue. Called by the daemon after a decision/knowledge/life chunk is
 * stored while the session has a current_issue anchor. No-ops silently if the
 * ref is empty or unknown (the chunk then surfaces via issue_orphans instead).
 * Returns the issue's chunk id if linked, else null. A closed issue is linked only with `linkClosed`, for a bead the
 * caller named in this call (a decision's work bead); the session anchor never passes it.
 */
export async function autoLinkToIssue(
  storage: IStorage,
  newChunkId: string,
  issueRef: string | null,
  linkClosed = false,
): Promise<string | null> {
  if (!issueRef) return null;
  const issue = await findByRef(storage, issueRef);
  if (!issue) return null;
  if (issue.id === newChunkId) return null; // never self-link (e.g. issue_create itself)
  // Don't link into a CLOSED issue: a stale anchor pointing at a finished issue
  // would silently attach fresh work to it. No-op so the chunk surfaces as an
  // orphan instead, and the caller's anchored_issue warning fires.
  if (issue.issue_status === 'closed' && !linkClosed) {
    log('auto-link skipped: issue', issueRef, 'is closed');
    return null;
  }
  try {
    // A recorded fact (this chunk was written while working on this bead), not a similarity:
    // 'false' makes it sync (exportEdge skips auto edges) and survive relinkChunk.
    // Set NOTHING else: RELATES_TO has no description column (storage/kuzu.ts:210), and a
    // failed write here is only logged by the catch below.
    await storage.createRelation(newChunkId, issue.id, 'RELATES_TO', { auto_created: 'false' });
    log('auto-linked chunk', newChunkId, '→ issue', issueRef);
    return issue.id;
  } catch (e) {
    log('auto-link failed:', newChunkId, '→', issueRef, e);
    return null;
  }
}

// ============================================================
// Capture warning (dogfood item 4): a capture that fits another open bead better than the anchored one
// ============================================================

/** The other bead must read this much closer than the anchored one, and at least `floor` close in absolute terms. */
export const BETTER_BEAD_MARGIN = 0.15;

/**
 * Called after a capture linked to the anchored bead `anchorRef`: when the capture's text matches another OPEN bead clearly
 * better, returns one warning naming both beads and the issue_link call; otherwise null. It never links, unlinks or blocks
 * (BR-2), and an error here is only logged: the capture is already stored.
 */
export async function betterBeadWarning(
  storage: IStorage, embedder: Embedder, text: string, chunkId: string, anchorRef: string, floor = 0.55,
): Promise<string | null> {
  try {
    const hits = await storage.vectorSearchUnfiltered(await embedder.embed(text), 50);
    const beads = hits.filter(h => h.chunk.category === 'issue' && !!h.chunk.issue_ref && !isStepBead(h.chunk) && !isArchived(h.chunk));
    const sim = (h: { distance: number }): number => Math.round((1 - h.distance) * 100) / 100;
    const own = beads.find(h => h.chunk.issue_ref === anchorRef);
    const ownSim = own ? sim(own) : 0;
    const other = beads
      .filter(h => h.chunk.issue_ref !== anchorRef && h.chunk.issue_status !== 'closed')
      .sort((a, b) => a.distance - b.distance)[0];
    if (!other || sim(other) < floor || sim(other) - ownSim < BETTER_BEAD_MARGIN) return null;
    return `This capture reads more like open bead ${other.chunk.issue_ref} (${sim(other)}) than the anchored ${anchorRef} (${ownSim}). ` +
      `It stays linked to ${anchorRef}; if it belongs to ${other.chunk.issue_ref}, also call issue_link {issue_ref: "${other.chunk.issue_ref}", chunk_id: "${chunkId}"}.`;
  } catch (e) {
    log('better-bead check failed:', e);
    return null;
  }
}

// ============================================================
// Related beads (links spec 4.3, 7.1, 7.3): meaning hints, never edges
// ============================================================

export interface RelatedBeadHint { ref: string; title: string; status: string; kind: 'meaning'; score: number; evidence: Array<{ summary: string }> }

/** Beads among vector hits at or above `floor`, best first, never `selfId`: hints only, nothing is linked. */
export function beadHintsFromHits(hits: Array<{ chunk: StoredChunk; distance: number }>, selfId: string, floor: number, limit = 5): RelatedBeadHint[] {
  const seen = new Set<string>();
  return hits
    .filter(h => h.chunk.id !== selfId && h.chunk.category === 'issue' && !!h.chunk.issue_ref && !isStepBead(h.chunk) && !isArchived(h.chunk) && 1 - h.distance >= floor)
    .sort((a, b) => a.distance - b.distance)
    .filter(h => (seen.has(h.chunk.issue_ref) ? false : (seen.add(h.chunk.issue_ref), true)))
    .slice(0, limit)
    .map(h => ({
      ref: h.chunk.issue_ref, title: h.chunk.summary, status: h.chunk.issue_status, kind: 'meaning' as const,
      score: Math.round((1 - h.distance) * 100) / 100, evidence: [{ summary: h.chunk.summary }],
    }));
}

export function toBeadBrief(c: StoredChunk): BeadBrief {
  return { ref: c.issue_ref, title: c.summary, status: c.issue_status, source: c.source ?? '', bead_links: c.bead_links ?? [] };
}

// ============================================================
// Backward orphan-gathering — close the reverse direction of the loop
// ============================================================

/** Below this similarity a chunk is too weakly related to surface at all. */
const BACKSCAN_FLOOR = 0.5;
/** Cap on each returned band — keeps the caller's context bounded (cf. issue_orphans limit). */
const BACKSCAN_LIMIT = 20;

export interface BackscanAutoLink {
  id: string;
  summary: string;
  similarity: number;
}
export interface BackscanCandidate {
  id: string;
  summary: string;
  category: string;
  lifecycle: string;
  similarity: number;
  /** True if the chunk is already linked to SOME issue (possibly a different one). */
  already_linked_to_issue: boolean;
}
/** What `issue_create` answers per neighbour (dogfood item 20): the full text stays in issue_show and issue_orphans. */
export interface BriefChunk { id: string; similarity: number; title: string }
export interface BriefBead { ref: string; title: string; status: string; score: number }
/** At most this many entries of each list come back from issue_create; the totals say how many the scan found. */
export const ISSUE_CREATE_BRIEF_LIMIT = 3;
const BRIEF_TITLE_CHARS = 60;
const briefTitle = (t: string): string => { const one = t.replace(/\s+/g, ' ').trim(); return one.length <= BRIEF_TITLE_CHARS ? one : `${one.slice(0, BRIEF_TITLE_CHARS - 1)}…`; };
export const briefChunks = (xs: Array<{ id: string; summary: string; similarity: number }>): BriefChunk[] =>
  xs.slice(0, ISSUE_CREATE_BRIEF_LIMIT).map(x => ({ id: x.id, similarity: x.similarity, title: briefTitle(x.summary) }));
/** Chunks that are already linked need no decision: id and similarity only. */
export const briefLinked = (xs: Array<{ id: string; similarity: number }>): Array<{ id: string; similarity: number }> =>
  xs.slice(0, ISSUE_CREATE_BRIEF_LIMIT).map(x => ({ id: x.id, similarity: x.similarity }));
export const briefBeads = (xs: RelatedBeadHint[]): BriefBead[] =>
  xs.slice(0, ISSUE_CREATE_BRIEF_LIMIT).map(x => ({ ref: x.ref, title: briefTitle(x.title), status: x.status, score: x.score }));

export interface BackscanResult {
  auto_linked: BackscanAutoLink[];
  candidates: BackscanCandidate[];
  related_beads: RelatedBeadHint[];
}

/**
 * Backward orphan-gathering for a freshly-created issue.
 *
 * The forward auto-link (autoLinkToIssue, driven by the session's current_issue
 * anchor) only catches chunks written AFTER the issue exists. This closes the
 * reverse direction for the common "do the work first, file the issue later"
 * flow, where the related chunks already exist and would otherwise orphan.
 *
 * Embeds the issue content (a cache hit — handleStore just embedded the same
 * string), pulls the top-50 vector neighbours, and splits them by similarity:
 *   - sim >= ceil (default config.search.similarityThreshold, 0.82): ensure a
 *     RELATES_TO edge exists between the chunk and the issue, IDEMPOTENTLY.
 *     getRelatedChunks is UNDIRECTED (kuzu.ts uses `-[...]-`), so if linker.autoLink
 *     already created an issue->chunk edge for this hit we detect it and skip;
 *     otherwise we create chunk->issue (matching autoLinkToIssue's direction).
 *     Mixed direction is fine — every issue-gathering read (issue_show/orphans)
 *     is undirected, so a single edge either way counts as "linked".
 *   - [floor, ceil): returned as candidate_orphans for the AI to reason over and
 *     issue_link deliberately.
 *
 * Self, other issue chunks, and operational/entity-index layers are excluded.
 * Both bands are capped BEFORE the per-candidate neighbour lookups, so the number
 * of graph queries is bounded by BACKSCAN_LIMIT (not the 50-hit pool).
 *
 * Wrapped in try/catch like store.ts's proactive surfacing: a scan failure must
 * never fail the issue_create — the issue chunk already exists at this point.
 */
export async function scanBackwardCandidates(
  storage: IStorage,
  embedder: Embedder,
  issueChunkId: string,
  content: string,
  ceil: number,
  meaningFloor = 0.55,
): Promise<BackscanResult> {
  try {
    const embedding = await embedder.embed(content);
    const hits = await storage.vectorSearchUnfiltered(embedding, 50);
    // Links 4.3: other beads are returned as meaning hints (never linked); the loop below still skips them.
    const related_beads = beadHintsFromHits(hits, issueChunkId, meaningFloor);

    // Fetch the issue-id set once, reused for every already_linked_to_issue flag.
    const issues = await listAllIssues(storage);
    const issueIds = new Set(issues.map(i => i.id));

    const autoHits: Array<{ chunk: StoredChunk; sim: number }> = [];
    const borderHits: Array<{ chunk: StoredChunk; sim: number }> = [];
    for (const hit of hits) {
      const c = hit.chunk;
      if (c.id === issueChunkId) continue;                 // never self-link
      if (isArchived(c)) continue;                         // an evolve snapshot is history, not a candidate
      if (c.lifecycle === 'refuted') continue;             // found wrong: never linked and never offered
      if (c.category === 'issue') continue;                // beads are never linked here; they come back as related_beads
      if (c.layer === 'operational' || c.layer === 'entity-index') continue;
      const sim = 1 - hit.distance;
      if (sim >= ceil) autoHits.push({ chunk: c, sim });
      else if (sim >= BACKSCAN_FLOOR) borderHits.push({ chunk: c, sim });
    }

    // Cap each band (highest similarity first) BEFORE the neighbour lookups.
    autoHits.sort((a, b) => b.sim - a.sim);
    borderHits.sort((a, b) => b.sim - a.sim);
    const topAuto = autoHits.slice(0, BACKSCAN_LIMIT);
    const topBorder = borderHits.slice(0, BACKSCAN_LIMIT);

    const auto_linked: BackscanAutoLink[] = [];
    for (const { chunk, sim } of topAuto) {
      const neighbors = await storage.getRelatedChunks(chunk.id, 1);
      if (!neighbors.some(n => n.id === issueChunkId)) {
        await storage.createRelation(chunk.id, issueChunkId, 'RELATES_TO', { auto_created: 'true' });
      }
      auto_linked.push({ id: chunk.id, summary: chunk.summary, similarity: Math.round(sim * 1000) / 1000 });
    }

    const candidates: BackscanCandidate[] = [];
    for (const { chunk, sim } of topBorder) {
      const neighbors = await storage.getRelatedChunks(chunk.id, 1);
      candidates.push({
        id: chunk.id,
        summary: chunk.summary,
        category: chunk.category,
        lifecycle: chunk.lifecycle,
        similarity: Math.round(sim * 1000) / 1000,
        already_linked_to_issue: neighbors.some(n => issueIds.has(n.id)),
      });
    }

    return { auto_linked, candidates, related_beads };
  } catch (e) {
    log('backward scan failed (issue still created):', e);
    return { auto_linked: [], candidates: [], related_beads: [] };
  }
}

/**
 * BR-7 (Epic knowle-n1z37og): the stored text is the title, a blank line and the description, so a description that starts with
 * the title line (alone, or followed by a blank line) shows the title twice and breaks the Epic review hash. Throws the one line.
 */
function refuseCopiedTitle(title: string, description: string): void {
  const lines = description.replace(/\r\n/g, '\n').split('\n');
  const first = lines.findIndex(l => l.trim() !== '');
  if (first === -1 || lines[first].trim() !== title.trim()) return;
  const next = lines[first + 1];
  if (next === undefined || next.trim() === '') throw new Error(`description repeats the title "${title.trim()}" | fix: pass issue_show's description field, without the title`);
}

// ============================================================
// issue_create
// ============================================================

export async function handleIssueCreate(
  storage: IStorage,
  embedder: Embedder,
  linker: Linker,
  args: {
    title: string;
    description?: string;
    priority?: IssuePriority;
    blocked_by?: string[];
    domain?: string;
    keywords?: string[];
    source?: string;
    modules?: string[];
  },
  projectName: string | undefined,
  onStep?: StepEmitter,
  dedupThreshold = 0.88,
  autoLinkCeil = 0.82,
  meaningFloor = 0.55,
): Promise<StoreResult & { issue_ref: string; next_step: string; auto_linked_chunks: Array<{ id: string; similarity: number }>; auto_linked_total: number; candidate_orphans: BriefChunk[]; candidate_total: number; related_beads: BriefBead[]; related_total: number }> {
  const priority = args.priority && VALID_PRIORITY.includes(args.priority) ? args.priority : 'p2';
  const modules = parseModuleIds(args.modules ?? []); // refused before anything is written

  // Mint a collision-free ref (checked against existing issues under the daemon mutex).
  const existing = await listAllIssues(storage);
  const usedRefs = new Set(existing.map(c => c.issue_ref).filter(Boolean));
  const prefix = refPrefix(projectName);
  let ref = generateRef(prefix);
  for (let i = 0; i < 10 && usedRefs.has(ref); i++) ref = generateRef(prefix);
  if (usedRefs.has(ref)) throw new Error('Could not mint a unique issue_ref after 10 attempts');

  // Validate blocked_by refs exist (warn, do not block — a ref may sync in later).
  const warnings: string[] = [];
  const blockedBy = (args.blocked_by ?? []).filter(Boolean);
  for (const b of blockedBy) {
    if (!usedRefs.has(b)) warnings.push(`blocked_by ref "${b}" does not match any known issue yet`);
  }

  // LF only and a trimmed title: a CI job that rebuilds the Epic from its file recomputes this same hash
  const title = args.title.replace(/\r\n/g, '\n').trim();
  const description = args.description?.replace(/\r\n/g, '\n').trim();
  assertDescriptionCap(description);
  if (description) refuseCopiedTitle(title, description);
  const content = description ? `${title}\n\n${description}` : title;

  const metadata: ChunkMetadata = {
    summary: title.slice(0, 200),
    keywords: args.keywords?.length ? args.keywords : deriveKeywords(title),
    domain: args.domain ?? 'issues',
    category: 'issue',
    importance: priorityToImportance(priority),
    ...(args.source?.trim() ? { source: args.source.trim() } : {}),
  };


  const result = await handleStore(
    storage, embedder, linker, content, metadata, onStep,
    dedupThreshold, 0.3, undefined, undefined, undefined,
    true, // skipDedup
    { issue_ref: ref, issue_status: 'open', issue_priority: priority, blocked_by: blockedBy },
  );

  result.warnings.push(...warnings);
  // The store kebab-cases tags (module:m03); a module tag is kept as module:M03, as issue_update writes it.
  if (modules.length) await storage.updateChunk(result.id, { tags: withModuleTags([], modules) });
  log('Created issue:', ref, `(chunk ${result.id})`);

  // Backward orphan-gathering: close the REVERSE direction of the loop. The
  // forward anchor only links chunks written after the issue exists; this pulls
  // in pre-existing related chunks from the "work first, file issue later" flow.
  const backscan = await scanBackwardCandidates(storage, embedder, result.id, content, autoLinkCeil, meaningFloor);

  // Model-visible next-step so a fresh AI is pulled into the closed loop at bug-start:
  // it reports what the backward scan gathered AND nudges anchoring for future captures.
  const next_step =
    `Auto-linked ${backscan.auto_linked.length}. ${backscan.candidates.length} candidate(s) (${ISSUE_CREATE_BRIEF_LIMIT} shown, issue_orphans lists all): issue_link the relevant ones. ` +
    `${backscan.related_beads.length} earlier bead(s) read alike (hints): show the person; for a hotfix propose issue_relate {relation: "fixes"} (kg links confirm). ` +
    `Anchor: state_set_context{current_issue: "${ref}"}.`;
  return {
    ...result,
    issue_ref: ref,
    next_step,
    auto_linked_chunks: briefLinked(backscan.auto_linked),
    auto_linked_total: backscan.auto_linked.length,
    candidate_orphans: briefChunks(backscan.candidates),
    candidate_total: backscan.candidates.length,
    related_beads: briefBeads(backscan.related_beads),
    related_total: backscan.related_beads.length,
  };
}

// ============================================================
// issue_update — status / priority / blocked_by / title / description, with optimistic CAS
// ============================================================

/**
 * What a close of a non-step bead must carry (Epic knowle-n53hs7h): the client's proof that the bead's packet
 * passed the complete lint (`packet_lint_passed`, internal, never in the MCP schema; `packet_id`, `closed_by`
 * name it in the close line), or a `no_packet_reason` (the packet is gone or lives on a machine that cannot be
 * reached). The daemon refuses a close that carries neither.
 */
export interface CloseProof {
  packet_lint_passed?: boolean; packet_id?: string; closed_by?: string; no_packet_reason?: string; merged_change?: string;
  /** Internal, set by the MCP client (never in a tool schema): when the person asked (BR-8) and the umbrella's done children (BR-7). */
  person_asked_at?: string; umbrella_children?: string[];
  /** Internal (Epic knowle-quswalr): the first 12 hex characters of the coverage review that stands in for the person's consent on an umbrella close. */
  coverage_review?: string;
}

/** The shape the daemon accepts as `coverage_review`: 12 lowercase hex characters. */
const COVERAGE_REVIEW_SHAPE = /^[0-9a-f]{12}$/;

export const CLOSED_NO_PACKET_TAG = 'closed-no-packet';
export const CLOSED_ELSEWHERE_TAG = 'closed-elsewhere';
export const CLOSED_UMBRELLA_TAG = 'closed-umbrella';
export const UMBRELLA_OF_PREFIX = 'umbrella-of:';
/** `closed-at:<ISO time>`, on every bead closed (never a step bead): the board's time of closing, which a later edit does not move. */
const CLOSED_AT_PREFIX = 'closed-at:';

export async function handleIssueUpdate(
  storage: IStorage,
  args: {
    issue_ref: string;
    status?: IssueStatus;
    priority?: IssuePriority;
    blocked_by?: string[];
    title?: string;
    description?: string;
    expected_version?: number;
    modules?: string[];
    modules_reason?: string;
  } & CloseProof,
  embedder?: Embedder,
): Promise<{ issue_ref: string; status: string; priority: string; blocked_by: string[]; version: number; modules: string[] }> {
  const issue = await findByRef(storage, args.issue_ref);
  if (!issue) throw new Error(`Issue not found: ${args.issue_ref}`);
  assertStepWritable(issue);

  // Optimistic concurrency: reject if the caller's expected version is stale.
  if (args.expected_version !== undefined && args.expected_version !== issue.version) {
    throw new Error(`Version conflict for ${args.issue_ref}: expected ${args.expected_version}, current ${issue.version}. Re-read and retry.`);
  }

  if (args.status && !VALID_STATUS.includes(args.status)) throw new Error(`Invalid status: ${args.status}`);
  if (args.priority && !VALID_PRIORITY.includes(args.priority)) throw new Error(`Invalid priority: ${args.priority}`);

  const nextStatus = args.status ?? (issue.issue_status as IssueStatus);
  const nextPriority = args.priority ?? (issue.issue_priority as IssuePriority);
  const nextBlockedBy = args.blocked_by !== undefined ? args.blocked_by.filter(Boolean) : issue.blocked_by;

  // An Epic cannot close (issue_close or issue_update) while a step bead (`<ref>/<packet>/<T-id>`) is open.
  if (nextStatus === 'closed' && issue.issue_status !== 'closed' && !isStepBead(issue)) {
    const open = (await listAllIssues(storage)).filter(s => s.issue_ref.startsWith(`${args.issue_ref}/`) && s.issue_status !== 'closed').map(s => s.issue_ref).sort();
    if (open.length) {
      throw new Error(`Cannot close ${args.issue_ref}: ${open.length} step bead(s) still open (${open.join(', ')}) | fix: sync them (kg change todo sync), tick them (kg change tick T-x) or drop the packet (kg change abandon); with no packet folder on this machine: kg change abandon --epic ${args.issue_ref} --reason TEXT`);
    }
  }

  // Closing a non-step bead needs proof its work was done (a passing packet) or a stated reason why there is none.
  const closing = nextStatus === 'closed' && issue.issue_status !== 'closed' && !isStepBead(issue);
  const reason = (args.no_packet_reason ?? '').trim();
  const mergedRaw = typeof args.merged_change === 'string' ? args.merged_change.trim() : '';
  let closeLine = '';
  let closeTags: string[] | undefined;
  const isCloseTag = (t: string): boolean => t === CLOSED_NO_PACKET_TAG || t === CLOSED_ELSEWHERE_TAG || t === CLOSED_UMBRELLA_TAG || t.startsWith(UMBRELLA_OF_PREFIX) || t.startsWith(CLOSED_AT_PREFIX);
  if (closing) {
    // The packet proof decides: an address given next to the flag is ignored (the client drops it on the packet path).
    const merged = !args.packet_lint_passed && mergedRaw ? parseMergedChange(mergedRaw) : null;
    if (!args.packet_lint_passed && mergedRaw && reason) {
      throw new Error(`Cannot close ${args.issue_ref}: both merged_change and no_packet_reason are given | fix: give one: merged_change (the address of the merged change in another repository) or no_packet_reason`);
    }
    if (!args.packet_lint_passed && mergedRaw && !merged) throw new Error(`Cannot close ${args.issue_ref}: ${badMergedChange(mergedRaw)}`);
    // BR-7: an umbrella closes through children the client judged done; the daemon only needs them to be beads it knows.
    let umbrella: string[] = [];
    if (!args.packet_lint_passed && !reason && !merged && Array.isArray(args.umbrella_children) && args.umbrella_children.length > 0) {
      const found = await Promise.all(args.umbrella_children.map(c => (typeof c === 'string' && c ? findByRef(storage, c) : Promise.resolve(null))));
      if (found.every(Boolean)) umbrella = [...new Set(args.umbrella_children)];
    }
    if (!args.packet_lint_passed && !reason && !merged && umbrella.length === 0) {
      throw new Error(`Cannot close ${args.issue_ref}: no proof its work was done | fix: close it on the machine that holds its packet (kg change lint --complete must pass there), or give merged_change (the address of the change merged in another repository), or no_packet_reason (the packet is gone or its machine is out of reach); a bead closed with a reason never counts as done for kg promises`);
    }
    const who = (args.closed_by ?? '').replace(/\s+/g, ' ').trim() || 'unknown';
    const on = new Date().toISOString().slice(0, 10);
    const asked = typeof args.coverage_review === 'string' && COVERAGE_REVIEW_SHAPE.test(args.coverage_review) ? ` (coverage review ${args.coverage_review} passed)`
      : typeof args.person_asked_at === 'string' && PERSON_ASKED_AT_SHAPE.test(args.person_asked_at) ? ` (the person asked at ${args.person_asked_at})` : '';
    closeLine = umbrella.length
      ? `Closed by ${who} on ${on} as an umbrella${asked}: children done: ${umbrella.join(', ')}`
      : args.packet_lint_passed
      ? `Closed by ${who} on ${on}: packet ${(args.packet_id ?? '').replace(/\s+/g, ' ').trim() || 'unknown'} passed the complete lint`
      : merged
        ? `Closed by ${who} on ${on}: work merged in another repository: ${merged.address}`
        : `Closed by ${who} on ${on} without a packet${asked}: ${reason.replace(/\s+/g, ' ')}`;
    closeTags = (issue.tags ?? []).filter(t => !isCloseTag(t));
    if (umbrella.length) closeTags.push(CLOSED_UMBRELLA_TAG, ...umbrella.map(c => `${UMBRELLA_OF_PREFIX}${c}`));
    else if (!args.packet_lint_passed) closeTags.push(merged ? CLOSED_ELSEWHERE_TAG : CLOSED_NO_PACKET_TAG);
    closeTags.push(`${CLOSED_AT_PREFIX}${new Date().toISOString()}`);
  } else if (nextStatus !== 'closed' && (issue.tags ?? []).some(isCloseTag)) {
    closeTags = (issue.tags ?? []).filter(t => !isCloseTag(t)); // reopened: the next close judges itself
  }

  // Modules (Epic knowle-nwzd3t9): `modules` replaces the bead's module set. Adding a module to a bead that already names
  // some is a widening: it needs a reason, which joins the description with the date. Naming the first modules and narrowing need none.
  let moduleSet: string[] | undefined;
  let widened = '';
  if (args.modules !== undefined) {
    moduleSet = parseModuleIds(args.modules);
    const current = modulesOfTags(issue.tags);
    const added = moduleSet.filter(m => !current.includes(m));
    if (current.length > 0 && added.length > 0) {
      const why = (args.modules_reason ?? '').replace(/\s+/g, ' ').trim();
      if (!why) throw new Error(`Cannot widen ${args.issue_ref} from ${current.join(', ')} to ${moduleSet.join(', ')}: modules_reason is missing | fix: pass modules_reason, why the work spans ${added.join(', ')}`);
      widened = widenLine(new Date().toISOString().slice(0, 10), moduleSet, why);
    }
  }

  // Text edit: content is `title` + blank line + `description` (same shape as issue_create).
  // Replaced in place, never archived: the sync file's git history is the history.
  const textUpdates: Partial<StoredChunk> = {};
  if (args.title !== undefined || args.description !== undefined || widened) {
    const sep = issue.content.indexOf('\n\n');
    const oldTitle = sep === -1 ? issue.content : issue.content.slice(0, sep);
    const oldDescription = sep === -1 ? '' : issue.content.slice(sep + 2);
    const title = args.title !== undefined ? args.title.trim() : oldTitle;
    if (!title) throw new Error('title must not be empty');
    const base = args.description !== undefined ? args.description.trim() : oldDescription;
    if (args.description !== undefined) assertDescriptionCap(base);
    // a status-only or priority-only update never gets here (E-6); a rename or a new description is checked against the new and the old title
    if (args.description !== undefined || title !== oldTitle) {
      refuseCopiedTitle(title, base);
      if (title !== oldTitle) refuseCopiedTitle(oldTitle, base);
    }
    const description = widened ? (base ? `${base}\n\n${widened}` : widened) : base;
    const content = description ? `${title}\n\n${description}` : title;
    if (content !== issue.content) {
      if (!embedder) throw new Error('issue_update with title/description requires an embedder');
      textUpdates.content = content;
      textUpdates.summary = title.slice(0, 200);
      textUpdates.embedding = await embedder.embed(content);
    }
  }

  const tagsOut = moduleSet ? withModuleTags(closeTags ?? issue.tags, moduleSet) : closeTags;
  await storage.updateChunk(issue.id, {
    ...textUpdates,
    issue_status: nextStatus,
    issue_priority: nextPriority,
    blocked_by: nextBlockedBy,
    importance: priorityToImportance(nextPriority),
    version: issue.version + 1,
    ...(closeLine ? { content: `${textUpdates.content ?? issue.content}\n\n${closeLine}` } : {}),
    ...(tagsOut ? { tags: tagsOut } : {}),
  });

  log('Updated issue:', args.issue_ref, `status=${nextStatus} priority=${nextPriority}`);
  return { issue_ref: args.issue_ref, status: nextStatus, priority: nextPriority, blocked_by: nextBlockedBy, version: issue.version + 1, modules: modulesOfTags(tagsOut ?? issue.tags) };
}

// ============================================================
// issue_close — dedicated close action (strong semantic verb, split from update)
// ============================================================

/**
 * Close an issue. A distinct tool from issue_update because "close" is a
 * high-frequency, strong-semantic action — the AI should reach for `issue_close`
 * to finish work, not remember to pass status:'closed' to a generic updater.
 * Closing HIDES the issue from default lists but PRESERVES its whole linked graph.
 * Idempotent: closing an already-closed issue is a no-op success.
 */
export async function handleIssueClose(
  storage: IStorage,
  args: { issue_ref: string; expected_version?: number } & CloseProof,
): Promise<{ issue_ref: string; status: string; version: number; already_closed: boolean }> {
  const issue = await findByRef(storage, args.issue_ref);
  if (!issue) throw new Error(`Issue not found: ${args.issue_ref}`);
  assertStepWritable(issue);

  if (issue.issue_status === 'closed') {
    return { issue_ref: args.issue_ref, status: 'closed', version: issue.version, already_closed: true };
  }

  const updated = await handleIssueUpdate(storage, {
    issue_ref: args.issue_ref,
    status: 'closed',
    expected_version: args.expected_version,
    packet_lint_passed: args.packet_lint_passed, packet_id: args.packet_id, closed_by: args.closed_by, no_packet_reason: args.no_packet_reason, merged_change: args.merged_change,
    person_asked_at: args.person_asked_at, coverage_review: args.coverage_review, umbrella_children: args.umbrella_children,
  });
  log('Closed issue:', args.issue_ref);
  return { issue_ref: args.issue_ref, status: updated.status, version: updated.version, already_closed: false };
}

// ============================================================
// issue_list — filter by status/priority, hide closed by default
// ============================================================

export async function handleIssueList(
  storage: IStorage,
  args: { status?: IssueStatus; priority?: IssuePriority; include_closed?: boolean; include_steps?: boolean; module?: string } = {},
): Promise<Array<ReturnType<typeof toIssueSummary>>> {
  let issues = await listAllIssues(storage);
  if (!args.include_steps) issues = issues.filter(i => !isStepBead(i));

  if (args.status) issues = issues.filter(i => i.issue_status === args.status);
  else if (!args.include_closed) issues = issues.filter(i => i.issue_status !== 'closed');

  if (args.priority) issues = issues.filter(i => i.issue_priority === args.priority);
  if (args.module !== undefined) { const [m] = parseModuleIds([args.module]); issues = issues.filter(i => modulesOfTags(i.tags).includes(m)); }

  issues.sort((a, b) => (PRIORITY_ORDER[a.issue_priority] ?? 4) - (PRIORITY_ORDER[b.issue_priority] ?? 4));

  return issues.map(toIssueSummary);
}

// ============================================================
// issue_show — one issue + its linked neighborhood
// ============================================================

type LinkedChunk = { id: string; category: string; summary: string; created_at: string; lifecycle: string; tags: string[]; superseded?: true; doubt?: string };

/** The chunks linked to a bead (never beads: those are `related`, links 7.2). A chunk that another chunk supersedes is marked, never dropped: the bead still records it. Shared by `issue_show` and `issue_briefs`. */
async function linkedChunks(storage: IStorage, issue: StoredChunk): Promise<LinkedChunk[]> {
  const neighbors = await storage.getRelatedChunks(issue.id, 1);
  const superseded = new Set((await storage.getSupersessionEdges(neighbors.map(n => n.id))).map(e => e.older));
  return neighbors
    .filter(n => n.id !== issue.id && n.category !== 'issue')
    .map(n => ({ id: n.id, category: n.category, summary: n.summary, created_at: n.created_at, lifecycle: n.lifecycle, tags: n.tags ?? [], ...(superseded.has(n.id) ? { superseded: true as const } : {}), ...doubtField(n) }));
}

/**
 * issue_briefs (hook-speed R-6): title and linked chunks of several beads for the edit hook, in one request. The bead list is read
 * once, in the order asked; a ref listed twice answers once; an unknown ref is named in `missing`. Not an MCP tool (a daemon request).
 */
export async function handleIssueBriefs(
  storage: IStorage,
  args: { issue_refs: string[] },
): Promise<{ beads: Array<{ issue_ref: string; title: string; linked: LinkedChunk[] }>; missing: string[] }> {
  const byRef = new Map((await listAllIssues(storage)).map(i => [i.issue_ref, i]));
  const beads: Array<{ issue_ref: string; title: string; linked: LinkedChunk[] }> = [];
  const missing: string[] = [];
  for (const ref of new Set(args.issue_refs ?? [])) {
    const issue = byRef.get(ref);
    if (issue) beads.push({ issue_ref: ref, title: issue.summary, linked: await linkedChunks(storage, issue) });
    else missing.push(ref);
  }
  return { beads, missing };
}

export async function handleIssueShow(
  storage: IStorage,
  args: { issue_ref: string },
): Promise<{
  issue: ReturnType<typeof toIssueSummary> & { content: string; description: string; source: string };
  linked: LinkedChunk[];
  attachments: Array<{ sha256: string; caption: string; rel_path: string; filename?: string }>;
  steps: Array<{ issue_ref: string; title: string; status: string; blocked_by: string[]; dropped: boolean }>;
}> {
  const issue = await findByRef(storage, args.issue_ref);
  if (!issue) throw new Error(`Issue not found: ${args.issue_ref}`);

  const linked = await linkedChunks(storage, issue);

  // Parse evidence-image linkage from the issue chunk's attachment_refs, joining
  // the bytes-index row for the real (ext-bearing) filename + rel_path. Bytes are
  // never embedded; this is a pure metadata read (like blocked_by).
  const attachments: Array<{ sha256: string; caption: string; rel_path: string; filename?: string }> = [];
  for (const ref of issue.attachment_refs ?? []) {
    const idx = ref.indexOf('|');
    const sha256 = idx === -1 ? ref : ref.slice(0, idx);
    const caption = idx === -1 ? '' : ref.slice(idx + 1);
    const row = await storage.getAttachment(sha256);
    const disk = row?.filename ? `${sha256}.${extOf(row.filename)}` : sha256;
    attachments.push({
      sha256,
      caption,
      rel_path: `.knowledge-graph/attachments/${disk}`,
      ...(row?.filename ? { filename: row.filename } : {}),
    });
  }

  // Decision 6c0e065f: an Epic lists its step beads (hidden from issue_list / issue_ready by default).
  const steps = isStepBead(issue) ? [] : (await listAllIssues(storage))
    .filter(c => c.issue_ref.startsWith(`${issue.issue_ref}/`))
    .sort((a, b) => a.issue_ref.localeCompare(b.issue_ref, undefined, { numeric: true }))
    .map(c => ({ issue_ref: c.issue_ref, title: c.summary, status: c.issue_status, blocked_by: c.blocked_by, dropped: (c.tags ?? []).includes(DROPPED_TAG) }));

  return {
    issue: issueWithText(issue),
    linked,
    attachments,
    steps,
  };
}

function issueWithText(issue: StoredChunk): ReturnType<typeof toIssueSummary> & { content: string; description: string; source: string } {
  return { ...toIssueSummary(issue), content: issue.content, description: descriptionOf(issue.content), source: issue.source ?? '' };
}

/** `issue_show` with `text_only`: the bead alone, read once. Its links, steps and related beads cost several reads of every bead and an embedding call. */
export async function handleIssueText(storage: IStorage, args: { issue_ref: string }): Promise<{ issue: ReturnType<typeof issueWithText> }> {
  const issue = await findByRef(storage, args.issue_ref);
  if (!issue) throw new Error(`Issue not found: ${args.issue_ref}`);
  return { issue: issueWithText(issue) };
}

/** The text of a bead after its title and the blank line (empty for a title-only bead). */
function descriptionOf(content: string): string {
  const sep = content.indexOf('\n\n');
  return sep === -1 ? '' : content.slice(sep + 2);
}

/** Extract a sanitized extension from an original filename (default png). */
function extOf(filename: string): string {
  const m = /\.([a-z0-9]+)$/i.exec(filename);
  const ext = m ? m[1].toLowerCase() : '';
  return ext === 'jpeg' ? 'jpg' : (ext || 'png');
}

// ============================================================
// issue_ready — issues with no unresolved blockers (like `bd ready`)
// ============================================================

/**
 * Ready-work: open/in_progress issues whose every blocked_by ref resolves to a
 * CLOSED issue (or an unknown ref, treated as not-blocking). Pure in-memory join
 * over listChunks keyed on issue_ref — sync-stable, no graph traversal needed,
 * and uncapped by the default-50 list limit so a 200+ tracker works.
 */
export async function handleIssueReady(
  storage: IStorage,
  args: { priority?: IssuePriority; include_steps?: boolean } = {},
): Promise<Array<{ issue_ref: string; title: string; status: string; priority: string; blocked_by: string[]; version: number; updated_at: string }>> {
  const all = await listAllIssues(storage);

  // Map ref → status for O(1) blocker resolution.
  const statusByRef = new Map<string, string>();
  for (const i of all) statusByRef.set(i.issue_ref, i.issue_status);

  const isBlocking = (ref: string): boolean => {
    const st = statusByRef.get(ref);
    // Unknown ref → not blocking (may sync in later; do not hide ready work on it).
    if (st === undefined) return false;
    return st !== 'closed';
  };

  let ready = all.filter(i =>
    (args.include_steps || !isStepBead(i)) &&
    (i.issue_status === 'open' || i.issue_status === 'in_progress') &&
    !(i.blocked_by ?? []).some(isBlocking)
  );

  if (args.priority) ready = ready.filter(i => i.issue_priority === args.priority);
  ready.sort((a, b) => (PRIORITY_ORDER[a.issue_priority] ?? 4) - (PRIORITY_ORDER[b.issue_priority] ?? 4));
  return ready.map(toIssueSummary);
}

// ============================================================
// issue_stale — open issues untouched for N days (anti-graveyard)
// ============================================================

/**
 * Read-only anti-graveyard report, symmetric to state_prune: open/in_progress
 * issues whose updated_at is older than `days` (default 14). Surfaces backlog
 * that nobody has returned to so it does not silently rot.
 */
export async function handleIssueStale(
  storage: IStorage,
  args: { days?: number; now?: string } = {},
): Promise<Array<{ issue_ref: string; title: string; status: string; priority: string; days_stale: number; updated_at: string }>> {
  const days = args.days ?? 14;
  const nowMs = args.now ? Date.parse(args.now) : Date.now();
  const cutoffMs = nowMs - days * 24 * 60 * 60 * 1000;

  const all = (await listAllIssues(storage)).filter(i => !isStepBead(i));
  const stale = all.filter(i =>
    (i.issue_status === 'open' || i.issue_status === 'in_progress') &&
    Date.parse(i.updated_at) < cutoffMs
  );

  stale.sort((a, b) => (Date.parse(a.updated_at) - Date.parse(b.updated_at))); // oldest first
  return stale.map(i => ({
    issue_ref: i.issue_ref,
    title: i.summary,
    status: i.issue_status,
    priority: i.issue_priority,
    days_stale: Math.floor((nowMs - Date.parse(i.updated_at)) / (24 * 60 * 60 * 1000)),
    updated_at: i.updated_at,
  }));
}

// ============================================================
// issue_link — manually link an issue to a chunk (decision/insight/knowledge)
// ============================================================

export async function handleIssueLink(
  storage: IStorage,
  args: { issue_ref: string; chunk_id: string; relation?: string },
): Promise<{ issue_ref: string; chunk_id: string; relation: string }> {
  const issue = await findByRef(storage, args.issue_ref);
  if (!issue) throw new Error(`Issue not found: ${args.issue_ref}`);
  const target = await storage.getChunk(args.chunk_id);
  if (!target) throw new Error(`Chunk not found: ${args.chunk_id}`);

  const relation = (args.relation ?? 'relates_to').toUpperCase();
  await storage.createRelation(args.chunk_id, issue.id, relation, { auto_created: 'false' });
  log('linked chunk', args.chunk_id, '→ issue', args.issue_ref, `(${relation})`);
  return { issue_ref: args.issue_ref, chunk_id: args.chunk_id, relation };
}

// ============================================================
// issue_relate — a link between two beads (links spec 6.2, 7.3, 8). Daemon method behind the MCP
// tool (by = agent:<session>, set by the client) and `kg links confirm` (by = a person, terminal only).
// ============================================================

export async function handleIssueRelate(
  storage: IStorage,
  args: { issue_ref: string; other_ref: string; relation: string; note?: string; by: string },
): Promise<{ issue_ref: string; other_ref: string; relation: BeadRelation; stored_on: string; id: string; proposed: boolean; element: string }> {
  const relation = args.relation as BeadRelation;
  if (!(BEAD_RELATIONS as readonly string[]).includes(relation)) throw new Error(`relation must be one of ${BEAD_RELATIONS.join(', ')}`);
  const by = (args.by ?? '').trim();
  const note = (args.note ?? '').trim();
  if (!by) throw new Error("issue_relate requires by (a person's name, or agent:<session> set by the MCP client)");
  if ([args.issue_ref, args.other_ref, by].some(s => (s ?? '').includes('|'))) throw new Error('refs and by must not contain "|"');
  if (args.issue_ref === args.other_ref) throw new Error('Cannot link a bead to itself');
  if (relation === 'rejected' && !note) throw new Error('a rejected link requires a note (the reason)');
  const all = await listAllIssues(storage);
  const self = all.find(i => i.issue_ref === args.issue_ref);
  const other = all.find(i => i.issue_ref === args.other_ref);
  if (!self) throw new Error(`Issue not found: ${args.issue_ref}`);
  if (!other) throw new Error(`Issue not found: ${args.other_ref}`);
  assertStepWritable(self);
  assertStepWritable(other);
  const storing = storingRef(args.issue_ref, args.other_ref) === args.issue_ref ? self : other;
  const otherRef = storing === self ? args.other_ref : args.issue_ref;
  const storedRelation = storing === self ? relation : flipRelation(relation);
  const current = (storing.bead_links ?? []).map(parseBeadLink).find(e => e?.other === otherRef) ?? null;
  const proposed = isProposed({ by });
  if (proposed && current && !isProposed(current)) {
    throw new Error(`Cannot record a proposal over a person's link: ${current.by} set ${current.relation} on ${current.at.slice(0, 10)}; only kg links confirm at a terminal changes it`);
  }
  const element = formatBeadLink({ other: otherRef, relation: storedRelation, by, at: new Date().toISOString(), note });
  const next = mergeBeadLinks((storing.bead_links ?? []).filter(r => parseBeadLink(r)?.other !== otherRef), [element]);
  await storage.updateChunk(storing.id, { bead_links: next, version: storing.version + 1 });
  log('Related beads:', args.issue_ref, relation, args.other_ref, `stored on ${storing.issue_ref}`, proposed ? '(proposed)' : `by ${by}`);
  return { issue_ref: args.issue_ref, other_ref: args.other_ref, relation, stored_on: storing.issue_ref, id: storing.id, proposed, element };
}

/**
 * The daemon's part of a related-beads lookup (links 7.3): every bead with its stored links, and the
 * meaning kind for a subject bead. Git (the code kind) runs in the caller, never under the RPC mutex.
 */
export async function handleIssueRelatedBase(
  storage: IStorage,
  embedder: Embedder,
  args: { issue_ref?: string; chunk_id?: string; text?: string; with_meaning?: boolean; meaning_floor: number; hub_chunk_beads?: number; knowledge_floor?: number },
): Promise<{ beads: BeadBrief[]; meaning: RelatedBeadHint[]; knowledge: KnowledgeHint[]; chunk_subject?: { id: string; category: string; summary: string; evidence?: VerdictView[] }; chunks?: TextChunk[]; missing: string[] }> {
  const all = await listAllIssues(storage);
  const missing: string[] = [];
  let meaning: RelatedBeadHint[] = [];
  if (args.issue_ref) {
    const self = all.find(i => i.issue_ref === args.issue_ref);
    if (!self) throw new Error(`Issue not found: ${args.issue_ref}`);
    if (args.with_meaning !== false) {
      try {
        const hits = await storage.vectorSearchUnfiltered(await embedder.embed(self.content), 50);
        meaning = beadHintsFromHits(hits, self.id, args.meaning_floor);
      } catch (e) {
        log('issue_related: meaning kind failed:', e);
        missing.push('meaning: Ollama not reachable');
      }
    }
  }
  let knowledge: KnowledgeHint[] = [];
  let chunks: TextChunk[] | undefined;
  if (args.text) {
    try {
      const hits = await storage.vectorSearchUnfiltered(await embedder.embed(args.text), 50);
      meaning = beadHintsFromHits(hits, '', args.meaning_floor);
      const ix = await loadKnowledgeIndex(storage, all.filter(c => !isArchived(c)));
      chunks = hits
        .filter(h => h.chunk.category !== 'issue' && !isArchived(h.chunk) && h.chunk.lifecycle !== 'refuted' && 1 - h.distance >= args.meaning_floor)
        .sort((a, b) => a.distance - b.distance).slice(0, 5)
        .map(h => ({ id: h.chunk.id, category: h.chunk.category, summary: h.chunk.summary, similarity: Math.round((1 - h.distance) * 100) / 100, beads: beadsOfChunk(ix, h.chunk.id)?.beads ?? [] }));
    } catch (e) {
      log('issue_related: text search failed:', e);
      missing.push('meaning: Ollama not reachable');
    }
  }
  if (args.issue_ref) {
    const ix = await loadKnowledgeIndex(storage, all.filter(c => !isArchived(c)));
    const byRef = new Map(all.map(c => [c.issue_ref, c]));
    knowledge = knowledgeHits(ix, args.issue_ref, { hub: args.hub_chunk_beads ?? 8, floor: args.knowledge_floor ?? 2 })
      .map(h => ({ ref: h.ref, title: byRef.get(h.ref)?.summary ?? '', status: byRef.get(h.ref)?.issue_status ?? 'unknown', kind: 'knowledge' as const, score: h.score, evidence: h.evidence }));
  }
  let chunk_subject: { id: string; category: string; summary: string; evidence?: VerdictView[] } | undefined;
  if (args.chunk_id) {
    const c = await storage.getChunk(args.chunk_id);
    if (!c) throw new Error(`Chunk not found: ${args.chunk_id}`);
    if (c.category === 'issue') throw new Error(`${args.chunk_id} is a bead (${c.issue_ref}): pass it as issue_ref`);
    const ix = await loadKnowledgeIndex(storage, all.filter(x => !isArchived(x)));
    const hit = beadsOfChunk(ix, c.id);
    const evidence = verdictViews(c);
    chunk_subject = { id: c.id.slice(0, 8), category: c.category, summary: c.summary, ...(evidence.length > 0 ? { evidence } : {}) };
    const byRef = new Map(all.map(x => [x.issue_ref, x]));
    const brief = (r: string) => ({ title: byRef.get(r)?.summary ?? '', status: byRef.get(r)?.issue_status ?? 'unknown' });
    const hub = args.hub_chunk_beads ?? 8;
    const floor = args.knowledge_floor ?? 2;
    const linked = hit?.beads ?? [];
    if (!linked.length) missing.push('knowledge: chunk is linked to no bead');
    const w = hit ? Math.round(Math.log(ix.totalBeads / Math.max(linked.length, 1)) * 10) / 10 : 0;
    knowledge = linked.map(r => ({ ref: r, ...brief(r), kind: 'knowledge' as const, score: w, evidence: [hit!.chunk] }));
    for (const r of linked.slice(0, 5)) {
      for (const h of knowledgeHits(ix, r, { hub, floor }).filter(x => !linked.includes(x.ref)).slice(0, 3)) {
        if (!knowledge.some(k => k.ref === h.ref)) knowledge.push({ ref: h.ref, ...brief(h.ref), kind: 'knowledge' as const, score: h.score, evidence: h.evidence, via: r });
      }
    }
  }
  return { beads: all.map(toBeadBrief), meaning, knowledge, ...(chunk_subject ? { chunk_subject } : {}), ...(chunks ? { chunks } : {}), missing };
}

// ============================================================
// issue_orphans — chunks that look issue-worthy but link to no issue
// ============================================================

/**
 * Surface recent decision/insight chunks that have NO edge to any issue — the
 * chunk-side blind spot (a decision written while current_issue was unset).
 * issue_show is issue-centric and cannot see these. Read-only: the AI/user then
 * links them manually via issue_link.
 */
export async function handleIssueOrphans(
  storage: IStorage,
  args: { categories?: string[]; limit?: number; since?: string } = {},
): Promise<Array<{ id: string; category: string; summary: string; created_at: string }>> {
  const categories = args.categories ?? ['decision', 'insight'];
  const limit = args.limit ?? 20;

  // Build the set of issue chunk ids so we can tell if a neighbor is an issue.
  const issues = await listAllIssues(storage);
  const issueIds = new Set(issues.map(i => i.id));

  const orphans: Array<{ id: string; category: string; summary: string; created_at: string }> = [];
  for (const category of categories) {
    const chunks = await storage.listChunks({ category }, ALL_ITEMS);
    for (const c of chunks) {
      if (args.since && c.created_at < args.since) continue;
      if (c.lifecycle === 'refuted') continue;
      const neighbors = await storage.getRelatedChunks(c.id, 1);
      const linksToIssue = neighbors.some(n => issueIds.has(n.id));
      if (!linksToIssue) {
        orphans.push({ id: c.id, category: c.category, summary: c.summary, created_at: c.created_at });
      }
    }
  }

  // Newest first, capped.
  orphans.sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0));
  return orphans.slice(0, limit);
}

// ============================================================
// Helpers
// ============================================================

/** Find an issue chunk by its sync-stable ref. */
export async function findByRef(storage: IStorage, ref: string): Promise<StoredChunk | null> {
  const issues = await listAllIssues(storage);
  return issues.find(i => i.issue_ref === ref) ?? null;
}

function toIssueSummary(c: StoredChunk) {
  return {
    issue_ref: c.issue_ref,
    title: c.summary,
    status: c.issue_status,
    priority: c.issue_priority,
    blocked_by: c.blocked_by,
    version: c.version,
    updated_at: c.updated_at,
    modules: modulesOfTags(c.tags),
  };
}

/** Map issue priority → chunk importance (so existing ranking still applies). */
function priorityToImportance(priority: string): Importance {
  switch (priority) {
    case 'p0': return 'critical';
    case 'p1': return 'high';
    case 'p2': return 'medium';
    default: return 'low';
  }
}

/** Cheap keyword extraction from a title when none supplied (store requires >=1). */
function deriveKeywords(title: string): string[] {
  const words = title.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(w => w.length >= 3);
  const out = [...new Set(words)].slice(0, 6);
  return out.length ? out : ['issue'];
}
