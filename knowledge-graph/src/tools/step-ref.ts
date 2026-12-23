/**
 * Step beads (KG decision 6c0e065f, PR sub-project 4 part 0): the TODO items of an Epic's
 * packet, projected one way into hidden beads. Pure: the ref form, the tags, the placeholder
 * embedding and the sync plan. No storage and no I/O, so the CLI (src/pr, src/links) may import it.
 */
import { createHash } from 'crypto';
import { EMBEDDING_DIMENSIONS } from '../types.js';

export const STEP_TAG = 'pr-step';
export const DROPPED_TAG = 'pr-step-dropped';
const PACKET = /^[a-z0-9][a-z0-9._-]*$/;
const TID = /^[A-Z]+-\d+(?:\.\d+)?$/;

export interface StepSpec { tid: string; text: string; phase: number; done: boolean; after?: string[] }
export interface ExistingStep { ref: string; status: string; content: string; blocked_by: string[]; tags: string[] }
export interface StepWrite { ref: string; content: string; status: 'open' | 'closed'; blocked_by: string[]; tags: string[] }
/** `dropped`: the refs of `update` that close because their task left the plan (a tick is not a drop). */
export interface StepPlan { skipped: string; create: StepWrite[]; update: StepWrite[]; dropped: string[]; epicBlockedBy: string[] | null }
export interface EpicView { ref: string; status: string; blocked_by: string[] }

/** Slugify a project name/id into a short ref prefix. */
export function refPrefix(projectName: string | undefined): string {
  const base = (projectName ?? 'kg').toLowerCase().replace(/[^a-z0-9]/g, '');
  return base.slice(0, 6) || 'kg';
}

/** `<epic>/<packet>/<T-id>`: sync-stable; a minted ref (`<prefix>-<base36>`) never holds `/`. */
export function stepRef(epic: string, packet: string, tid: string): string {
  return `${epic}/${packet}/${tid}`;
}

export function parseStepRef(ref: string): { epic: string; packet: string; tid: string } | null {
  const p = ref.split('/');
  return p.length === 3 && p[0] !== '' && PACKET.test(p[1]) && TID.test(p[2]) ? { epic: p[0], packet: p[1], tid: p[2] } : null;
}

export function epicOfStep(ref: string): string | null {
  return parseStepRef(ref)?.epic ?? null;
}

export function isStepBead(c: { tags?: string[] | null }): boolean {
  return (c.tags ?? []).includes(STEP_TAG);
}

/** A live step bead follows TODO.md; only the sync may write it. A dropped step is free. */
export function assertStepWritable(c: { tags?: string[] | null }): void {
  if (isStepBead(c) && !(c.tags ?? []).includes(DROPPED_TAG)) throw new Error('step beads follow TODO.md: edit TODO.md, then kg change todo sync');
}

/** Why a request cannot be acted on, or null. */
export function checkStepRequest(epicRef: string, packet: string, steps: StepSpec[]): string | null {
  if (!epicRef || /[/|\s]/.test(epicRef)) return `epic_ref "${epicRef}" is not a bead ref`;
  if (!PACKET.test(packet)) return `packet_id "${packet}" must be lower-case letters, digits, "-", "." or "_"`;
  for (const s of steps) {
    if (!TID.test(s.tid)) return `step id "${s.tid}" is not an item id like T-1.2`;
    if (!Number.isInteger(s.phase) || s.phase < 0) return `step ${s.tid}: phase must be a whole number`;
    for (const a of s.after ?? []) if (!TID.test(a)) return `step ${s.tid}: after id "${a}" is not an item id like T-1.2`;
  }
  if (new Set(steps.map(s => s.tid)).size !== steps.length) return 'a step id appears twice';
  return null;
}

/** A unit vector from the SHA-256 chain of `seed`: no model call, cosine near 0 to any real embedding. */
export function placeholderEmbedding(seed: string): number[] {
  const v: number[] = [];
  let block = createHash('sha256').update(seed).digest();
  let at = 0;
  while (v.length < EMBEDDING_DIMENSIONS) {
    if (at + 2 > block.length) { block = createHash('sha256').update(block).digest(); at = 0; }
    v.push(block.readUInt16BE(at) / 32767.5 - 1);
    at += 2;
  }
  const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
  return v.map(x => x / n);
}

const same = (a: string[], b: string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * What one sync writes. Steps are created with no precondition on the Epic; existing steps are ticked, reopened and
 * dropped. Phase n is blocked_by the highest phase below n, plus the tasks named by `(after T-x)`. A closed
 * Epic is not synced.
 */
export function planStepSync(epic: EpicView, packet: string, desired: StepSpec[], existing: ExistingStep[]): StepPlan {
  if (epic.status === 'closed') return { skipped: `Epic ${epic.ref} is closed; its steps are not synced`, create: [], update: [], dropped: [], epicBlockedBy: null };
  const phases = [...new Set(desired.map(s => s.phase))].sort((a, b) => a - b);
  const want = new Map<string, StepWrite>();
  for (const s of desired) {
    const prev = phases.filter(p => p < s.phase).pop();
    const byPhase = prev === undefined ? [] : desired.filter(d => d.phase === prev).map(d => stepRef(epic.ref, packet, d.tid));
    const blockers = [...new Set([...byPhase, ...(s.after ?? []).filter(t => desired.some(d => d.tid === t)).map(t => stepRef(epic.ref, packet, t))])];
    const ref = stepRef(epic.ref, packet, s.tid);
    want.set(ref, { ref, content: `${s.tid} ${s.text}`.trim(), status: s.done ? 'closed' : 'open', blocked_by: blockers, tags: [STEP_TAG] });
  }
  const have = new Map(existing.map(e => [e.ref, e]));
  const changed = (e: ExistingStep, w: StepWrite): boolean =>
    e.status !== w.status || e.content !== w.content || !same(e.blocked_by, w.blocked_by) || !same(e.tags, w.tags);
  const create: StepWrite[] = [];
  const update: StepWrite[] = [];
  const dropped: string[] = [];
  for (const w of want.values()) {
    const e = have.get(w.ref);
    if (!e) create.push(w);
    else if (changed(e, w)) update.push(w);
  }
  for (const e of existing) {
    if (want.has(e.ref)) continue;
    const w: StepWrite = { ref: e.ref, content: e.content, status: 'closed', blocked_by: e.blocked_by, tags: [STEP_TAG, DROPPED_TAG] };
    if (changed(e, w)) { update.push(w); dropped.push(w.ref); }
  }
  const prefix = `${epic.ref}/${packet}/`;
  const blockers = [...epic.blocked_by.filter(r => !r.startsWith(prefix)), ...want.keys()];
  return { skipped: '', create, update, dropped, epicBlockedBy: same(blockers, epic.blocked_by) ? null : blockers };
}
