import { IStorage } from '../storage/interface.js';
import { Embedder } from '../engine/embedder.js';
import { Linker } from '../engine/linker.js';
import { IssuePriority, StoreResult, log } from '../types.js';
import { autoLinkToIssue, betterBeadWarning, findByRef, handleIssueCreate } from './issue.js';
import { parseStepRef } from './step-ref.js';

/**
 * The work field of a decision (Epic knowle-n53hs7h): which bead(s) will do the work the decision promises,
 * or `none` when it promises no work. Stored as tags on the decision chunk (`work:<ref>`, `work:none`), so it
 * travels in the decision's sync file with no schema or sync format change.
 */

export const WORK_TAG_PREFIX = 'work:';
export const WORK_NONE = 'none';
export const WORK_FORMS_HINT = 'work: ["<bead ref>", ...] names the bead(s) that will do the work the decision promises; work: ["none"] says it promises no work';

export interface OpenBead { title: string; description?: string; priority?: IssuePriority }

/** The work refs of a decision's tags, in tag order (`['none']` for work:none, `[]` when it has no work tag). */
export function workOf(tags: readonly string[] | null | undefined): string[] {
  return (tags ?? []).filter(t => t.startsWith(WORK_TAG_PREFIX)).map(t => t.slice(WORK_TAG_PREFIX.length));
}

/** Tags of `old` with its work tags replaced by those for `refs`. */
export function withWorkTags(old: readonly string[] | null | undefined, refs: readonly string[]): string[] {
  return [...(old ?? []).filter(t => !t.startsWith(WORK_TAG_PREFIX)), ...refs.map(r => `${WORK_TAG_PREFIX}${r}`)];
}

/** Shape check only (no storage): the list is non-empty, `none` stands alone, no duplicates. Returns the refs. */
function checkWorkShape(work: unknown, allowEmpty: boolean): string[] {
  if (work === undefined || work === null || !Array.isArray(work) || (work.length === 0 && !allowEmpty)) {
    throw new Error(`decision work field missing or empty | fix: ${WORK_FORMS_HINT}`);
  }
  const refs = [...new Set(work.map(w => String(w).trim()).filter(Boolean))];
  if (refs.length === 0 && !allowEmpty) throw new Error(`decision work field is empty | fix: ${WORK_FORMS_HINT}`);
  if (refs.includes(WORK_NONE) && refs.length > 1) {
    throw new Error(`"none" must stand alone in work; it cannot be mixed with bead refs | fix: ${WORK_FORMS_HINT}`);
  }
  return refs;
}

/** Every ref must be an existing bead and not a step bead. Throws on the first problem; writes nothing. */
async function checkWorkRefs(storage: IStorage, refs: string[]): Promise<void> {
  for (const ref of refs) {
    if (ref === WORK_NONE) continue;
    if (parseStepRef(ref) || ref.includes('/')) {
      throw new Error(`work ref "${ref}" is a step bead; name the Epic bead that holds it | fix: ${WORK_FORMS_HINT}`);
    }
    if (!(await findByRef(storage, ref))) {
      throw new Error(`work ref "${ref}" is not a known bead | fix: create the bead first (or pass open_bead), or use ${WORK_FORMS_HINT}`);
    }
  }
}

/** Validate a work list for an existing decision (decision_set_work): shape plus refs. */
export async function validateWork(storage: IStorage, work: unknown): Promise<string[]> {
  const refs = checkWorkShape(work, false);
  await checkWorkRefs(storage, refs);
  return refs;
}

/**
 * decision_record's work handling. Validates first (nothing is written on a refusal), creates the optional
 * bead, then runs `record` with the work tags. A bead created before a failing write is kept and named in
 * the error (it is real work already visible to the team).
 */
export async function recordDecisionWithWork(
  storage: IStorage,
  embedder: Embedder,
  linker: Linker,
  args: { work?: string[]; open_bead?: OpenBead },
  projectName: string | undefined,
  record: (workTags: string[]) => Promise<StoreResult>,
  thresholds: { dedup?: number; autoLinkCeil?: number; meaningFloor?: number } = {},
): Promise<StoreResult & { opened_bead?: string; linked_issues?: string[] }> {
  const open = args.open_bead;
  const refs = open && (args.work === undefined || args.work.length === 0) ? [] : checkWorkShape(args.work, false);
  if (open && refs.includes(WORK_NONE)) {
    throw new Error(`open_bead promises work, so work cannot be "none" | fix: drop "none", or drop open_bead`);
  }
  await checkWorkRefs(storage, refs);

  let opened: string | undefined;
  if (open) {
    const created = await handleIssueCreate(
      storage, embedder, linker, { title: open.title, description: open.description, priority: open.priority }, projectName,
      undefined, thresholds.dedup ?? 0.88, thresholds.autoLinkCeil ?? 0.82, thresholds.meaningFloor ?? 0.55,
    );
    opened = created.issue_ref;
    refs.push(opened);
    log('decision_record opened bead', opened);
  }
  try {
    const result = await record(refs.map(r => `${WORK_TAG_PREFIX}${r}`));
    return opened ? { ...result, opened_bead: opened } : result;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new Error(opened ? `${msg} (the bead ${opened} was created before the failure and is kept)` : msg);
  }
}

/** decision_set_work: replace the work tags of an existing decision in place (no archive version). */
export async function handleDecisionSetWork(
  storage: IStorage,
  args: { id: string; work: string[] },
): Promise<{ id: string; work: string[]; version: number }> {
  // `kg promises` lists sync ids (stable across machines); chunk ids are re-minted per machine on import.
  const chunk = (await storage.getChunk(args.id)) ?? (await storage.findChunkBySyncId(args.id));
  if (!chunk) throw new Error(`Chunk not found: ${args.id}`);
  if (chunk.category !== 'decision') throw new Error(`Chunk ${args.id} is not a decision (category ${chunk.category})`);
  const refs = await validateWork(storage, args.work);
  const version = chunk.version + 1;
  await storage.updateChunk(chunk.id, { tags: withWorkTags(chunk.tags, refs), version });
  log('decision_set_work:', chunk.id, refs.join(','));
  return { id: chunk.id, work: refs, version };
}

/** Said when `work` named beads but the session has no anchor: later notes of the session join no bead. */
const NO_ANCHOR_AFTER_WORK = 'No current_issue anchor set: knowledge_store and life_store calls made now join no bead until state_set_context{current_issue: <ref>}.';

/**
 * Where a just-recorded decision is linked (closed loop). Each work bead is linked (a recorded fact, so the edge
 * syncs), open or closed; a closed one adds a warning, as does a ref that could not be linked. The session anchor takes over only when the work
 * field is `none`. The orphan warning appears only when nothing was linked. With work beads and no anchor, one more
 * line says so. `anchored_issue` is the session's anchor (null with none), and `linked_issues` the beads the decision
 * joined: the work beads linked, or, for `work: ["none"]`, the anchor when its link was made.
 */
export async function linkDecisionToBeads(
  storage: IStorage,
  embedder: Embedder,
  d: { id: string; content: string },
  work: readonly string[],
  anchor: string | null,
  meaningFloor: number,
  noAnchorWarning: string,
): Promise<{ anchored_issue: string | null; linked_issues: string[]; warnings: string[]; linked: boolean }> {
  const refs = [...new Set(work.map(w => w.trim()).filter(r => r && r !== WORK_NONE))];
  const warnings: string[] = [];
  const linkedRefs: string[] = [];
  for (const ref of refs) {
    const bead = await findByRef(storage, ref);
    if (!bead) { warnings.push(`work bead ${ref} does not exist; the decision is not linked to it`); continue; }
    if (await autoLinkToIssue(storage, d.id, ref, true)) {
      linkedRefs.push(ref);
      if (bead.issue_status === 'closed') warnings.push(`work bead ${ref} is closed; the decision is linked to it`);
    } else warnings.push(`work bead ${ref} is not linkable; the decision is not linked to it`);
  }
  if (refs.length > 0) {
    if (linkedRefs.length === 0) warnings.push(`this decision is not linked to any issue (orphan): none of its work beads could be linked`);
    if (!anchor) warnings.push(NO_ANCHOR_AFTER_WORK);
    return { anchored_issue: anchor, linked_issues: linkedRefs, warnings, linked: linkedRefs.length > 0 };
  }
  const linkedId = await autoLinkToIssue(storage, d.id, anchor);
  if (linkedId) {
    const better = await betterBeadWarning(storage, embedder, d.content, d.id, anchor!, meaningFloor);
    return { anchored_issue: anchor, linked_issues: [anchor!], warnings: better ? [better] : [], linked: true };
  }
  return {
    anchored_issue: anchor,
    linked_issues: [],
    warnings: [anchor ? `current_issue "${anchor}" did not resolve to a known issue — this decision is not linked to any issue (orphan).` : noAnchorWarning],
    linked: false,
  };
}
