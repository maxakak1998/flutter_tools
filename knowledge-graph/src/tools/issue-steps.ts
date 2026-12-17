/**
 * The daemon method issue_steps_sync (KG decision 6c0e065f): writes the step beads of one packet of an
 * Epic as planned by planStepSync. Daemon method only, never an MCP tool: `kg pr todo sync` calls it.
 * No embedding call (placeholder vector), no dedup, no backward scan, no auto-link.
 */
import { randomUUID } from 'crypto';
import type { IStorage } from '../storage/interface.js';
import { log, type StoredChunk } from '../types.js';
import { ISSUE_LIST_CAP } from './issue.js';
import { STEP_TAG, checkStepRequest, isStepBead, placeholderEmbedding, planStepSync, type StepSpec } from './step-ref.js';

export interface StepsSyncResult {
  epic_ref: string;
  packet_id: string;
  /** Why something was not written ('' when everything was). */
  skipped: string;
  created: string[];
  /** Steps changed for any reason but a removed task. */
  updated: string[];
  /** Steps closed because their task left the task file (a tick is an update, not a drop). */
  dropped: string[];
  epic_blocked_by_changed: boolean;
  /** Chunk ids whose sync files must be rewritten: the steps written, and the Epic when its blockers changed. */
  changed_ids: string[];
}

export async function handleIssueStepsSync(storage: IStorage, args: { epic_ref: string; packet_id: string; steps: StepSpec[] }): Promise<StepsSyncResult> {
  const steps = Array.isArray(args.steps) ? args.steps : [];
  const bad = checkStepRequest(args.epic_ref ?? '', args.packet_id ?? '', steps);
  if (bad) throw new Error(`Cannot sync step beads: ${bad}`);
  const all = (await storage.listChunks({ category: 'issue' }, ISSUE_LIST_CAP)).filter(c => !!c.issue_ref);
  const epic = all.find(c => c.issue_ref === args.epic_ref);
  if (!epic) throw new Error(`Issue not found: ${args.epic_ref}`);
  if (isStepBead(epic)) throw new Error(`Cannot sync step beads: ${args.epic_ref} is a step bead, not an Epic`);
  const prefix = `${args.epic_ref}/${args.packet_id}/`;
  const existing = all.filter(c => c.issue_ref.startsWith(prefix));
  const plan = planStepSync(
    { ref: epic.issue_ref, status: epic.issue_status, blocked_by: epic.blocked_by ?? [] },
    args.packet_id, steps,
    existing.map(c => ({ ref: c.issue_ref, status: c.issue_status, content: c.content, blocked_by: c.blocked_by ?? [], tags: c.tags ?? [] })),
  );
  const res: StepsSyncResult = { epic_ref: args.epic_ref, packet_id: args.packet_id, skipped: plan.skipped, created: [], updated: [], dropped: [], epic_blocked_by_changed: false, changed_ids: [] };
  for (const w of plan.create) {
    const id = randomUUID();
    await storage.createChunk({
      id, sync_id: randomUUID(), content: w.content, summary: w.content.slice(0, 200), embedding: placeholderEmbedding(w.ref),
      source: `todo:${args.packet_id}`, category: 'issue', domain: STEP_TAG, importance: epic.importance, layer: 'core-knowledge',
      keywords: [STEP_TAG], entities: [], tags: w.tags, version: 1, confidence: 0.5, validation_count: 0, refutation_count: 0,
      last_validated_at: '', lifecycle: 'active', access_count: 0,
      issue_ref: w.ref, issue_status: w.status, issue_priority: epic.issue_priority || 'p2', blocked_by: w.blocked_by,
    });
    res.created.push(w.ref);
    res.changed_ids.push(id);
  }
  for (const w of plan.update) {
    const c = existing.find(e => e.issue_ref === w.ref) as StoredChunk;
    // No embedding in the update: the placeholder is keyed by the ref, which never changes (SET path, no re-insert).
    await storage.updateChunk(c.id, { content: w.content, summary: w.content.slice(0, 200), issue_status: w.status, blocked_by: w.blocked_by, tags: w.tags, version: c.version + 1 });
    (plan.dropped.includes(w.ref) ? res.dropped : res.updated).push(w.ref);
    res.changed_ids.push(c.id);
  }
  if (plan.epicBlockedBy) {
    // Derived data: the Epic's version is not raised (a packet compares it).
    await storage.updateChunk(epic.id, { blocked_by: plan.epicBlockedBy });
    res.epic_blocked_by_changed = true;
    res.changed_ids.push(epic.id);
  }
  log('Step beads:', args.epic_ref, args.packet_id, `${res.created.length} created, ${res.updated.length} updated, ${res.dropped.length} dropped`);
  return res;
}
