#!/usr/bin/env npx tsx
/**
 * Step beads (KG decision 6c0e065f, PR sub-project 4 part 0).
 *   Part A (task A1): ref form, placeholder embedding, the sync plan. Pure.
 *   Part B (task A2): handleIssueStepsSync on a temp KuzuDB (the fake embedder is never called for a step).
 *   Part C (task A3): hidden from issue_list / issue_ready / issue_stale, listed by issue_show, Epic close
 *     is refused while a step is open, meaning hints skip steps.
 *   Part D (task A4): export, then import into a second database: no embedding, no relink for a step.
 * Usage: npx tsx scripts/step-beads-test.ts [A|B|C|D]   (no argument: every part)
 */
import { mkdtempSync, mkdirSync, rmSync, realpathSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { EMBEDDING_DIMENSIONS } from '../src/types.js';
import {
  STEP_TAG, DROPPED_TAG, stepRef, parseStepRef, epicOfStep, isStepBead, placeholderEmbedding, planStepSync, checkStepRequest,
  type StepSpec, type ExistingStep,
} from '../src/tools/step-ref.js';
import { createStorage, type IStorage } from '../src/storage/interface.js';
import { Linker } from '../src/engine/linker.js';
import { handleIssueCreate, findByRef, handleIssueList, handleIssueReady, handleIssueStale, handleIssueShow, handleIssueClose, beadHintsFromHits } from '../src/tools/issue.js';
import { exportAll } from '../src/sync/export.js';
import { importAll } from '../src/sync/import.js';
import { handleIssueStepsSync } from '../src/tools/issue-steps.js';
import { handleIssueUpdate, handleIssueRelate } from '../src/tools/issue.js';
import { handleDelete } from '../src/tools/delete.js';
import { handleBriefing } from '../src/tools/briefing.js';
import { handleList } from '../src/tools/list.js';
import { Retriever } from '../src/engine/retriever.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const cos = (a: number[], b: number[]): number => a.reduce((s, x, i) => s + x * b[i], 0) / (Math.hypot(...a) * Math.hypot(...b));
const S = (tid: string, phase: number, done = false): StepSpec => ({ tid, text: `do ${tid}`, phase, done });
const ZERO = new Array(EMBEDDING_DIMENSIONS).fill(0);
const V = ZERO.map((_, j) => (j === 0 ? 1 : 0));

function partA(): void {
  console.error('\n📋 Part A: ref form, placeholder, plan (task A1)');
  const r = stepRef('kg-epic001', 'bulk-export', 'T-2.1');
  assert(r === 'kg-epic001/bulk-export/T-2.1', 'stepRef form');
  assert(JSON.stringify(parseStepRef(r)) === JSON.stringify({ epic: 'kg-epic001', packet: 'bulk-export', tid: 'T-2.1' }), 'parseStepRef round trip');
  assert(parseStepRef('kg-epic001') === null && parseStepRef('a/B C/T-1') === null && epicOfStep(r) === 'kg-epic001' && epicOfStep('kg-epic001') === null, 'a minted ref is no step ref');
  assert(isStepBead({ tags: [STEP_TAG] }) && !isStepBead({ tags: [] }) && !isStepBead({ tags: null }), 'isStepBead reads the tag');
  const p1 = placeholderEmbedding(r);
  const p2 = placeholderEmbedding(stepRef('kg-epic001', 'bulk-export', 'T-2.2'));
  assert(p1.length === EMBEDDING_DIMENSIONS && Math.abs(Math.hypot(...p1) - 1) < 1e-9, 'placeholder: 1024 dims, unit length');
  assert(JSON.stringify(p1) === JSON.stringify(placeholderEmbedding(r)), 'placeholder is deterministic');
  assert(Math.abs(cos(p1, p2)) < 0.2 && Math.abs(cos(p1, V)) < 0.2, 'placeholders are far from each other and from a real vector', `${cos(p1, p2)} ${cos(p1, V)}`);

  const ref = (t: string) => stepRef('kg-epic001', 'p', t);
  const desired = [S('T-1.1', 1, true), S('T-1.2', 1), S('T-2.1', 2)];
  const E = { ref: 'kg-epic001', status: 'open', blocked_by: ['kg-other01'] };
  let plan = planStepSync(E, 'p', desired, []);
  assert(plan.create.length === 3 && plan.update.length === 0 && plan.skipped === '', 'every step is created, with no approval');
  const t11 = plan.create.find(w => w.ref === ref('T-1.1'))!;
  const t21 = plan.create.find(w => w.ref === ref('T-2.1'))!;
  assert(JSON.stringify(t21.blocked_by) === JSON.stringify([ref('T-1.1'), ref('T-1.2')]) && t11.blocked_by.length === 0, 'phase 2 is blocked by phase 1; phase 1 by nothing');
  assert(t11.status === 'closed' && t21.status === 'open' && t21.content === 'T-2.1 do T-2.1' && t21.tags.join() === STEP_TAG, 'tick = closed, content = T-id and text, tag pr-step');
  assert(JSON.stringify(plan.epicBlockedBy) === JSON.stringify(['kg-other01', ref('T-1.1'), ref('T-1.2'), ref('T-2.1')]), 'the Epic is blocked by its steps; its other blockers are kept');

  const existing: ExistingStep[] = plan.create.map(w => ({ ref: w.ref, status: w.status, content: w.content, blocked_by: w.blocked_by, tags: w.tags }));
  const E2 = { ...E, blocked_by: plan.epicBlockedBy! };
  plan = planStepSync(E2, 'p', desired, existing);
  assert(plan.create.length === 0 && plan.update.length === 0 && plan.epicBlockedBy === null, 'a second sync changes nothing');
  plan = planStepSync(E2, 'p', [S('T-1.1', 1), S('T-1.2', 1), S('T-2.1', 2)], existing);
  assert(plan.update.length === 1 && plan.update[0].ref === ref('T-1.1') && plan.update[0].status === 'open', 'untick reopens');
  plan = planStepSync(E2, 'p', [S('T-1.1', 1, true), S('T-2.1', 2)], existing);
  const drop = plan.update.find(w => w.ref === ref('T-1.2'));
  assert(!!drop && drop.status === 'closed' && drop.tags.includes(DROPPED_TAG), 'a removed id closes as dropped');
  assert(JSON.stringify(plan.update.find(w => w.ref === ref('T-2.1'))?.blocked_by) === JSON.stringify([ref('T-1.1')]), 'the next phase is blocked by what remains');
  assert(!(plan.epicBlockedBy ?? []).includes(ref('T-1.2')), 'a dropped step leaves the Epic blockers');
  assert(JSON.stringify((plan as { dropped?: string[] }).dropped) === JSON.stringify([ref('T-1.2')]), 'E-5: the plan lists the dropped refs apart from update', JSON.stringify((plan as { dropped?: string[] }).dropped));
  plan = planStepSync(E2, 'p', [S('T-1.1', 1, true), S('T-1.2', 1, true), S('T-2.1', 2)], existing);
  assert(JSON.stringify((plan as { dropped?: string[] }).dropped) === '[]' && plan.update.some(w => w.ref === ref('T-1.2')), 'E-5: a ticked task is closed through update and never listed as dropped');
  plan = planStepSync(E2, 'p', [S('T-1.1', 1, true), S('T-2.1', 2)], existing);
  const dropped = existing.map(e => (e.ref === ref('T-1.2') ? { ...e, status: 'closed', tags: [STEP_TAG, DROPPED_TAG] } : e));
  plan = planStepSync(E2, 'p', desired, dropped);
  assert(plan.update.some(w => w.ref === ref('T-1.2') && w.status === 'open' && w.tags.join() === STEP_TAG), 'an id that comes back is reopened, the dropped tag gone');

  plan = planStepSync(E, 'p', [S('T-1.1', 1), S('T-1.2', 1), { ...S('T-2.1', 2), after: ['T-1.1'] }, { ...S('T-1.3', 1), after: ['T-1.2', 'T-1.1'] }], []);
  assert(JSON.stringify(plan.create.find(w => w.ref === ref('T-2.1'))?.blocked_by) === JSON.stringify([ref('T-1.1'), ref('T-1.2'), ref('T-1.3')]), 'after adds nothing twice: the phase blockers, deduped');
  assert(JSON.stringify(plan.create.find(w => w.ref === ref('T-1.3'))?.blocked_by) === JSON.stringify([ref('T-1.2'), ref('T-1.1')]), 'after adds a blocker inside the same phase');
  plan = planStepSync(E, 'p', [S('T-1.1', 1), { ...S('T-1.2', 1), after: ['T-9.9', 'T-1.1'] }], []);
  assert(JSON.stringify(plan.create.find(w => w.ref === ref('T-1.2'))?.blocked_by) === JSON.stringify([ref('T-1.1')]), 'an unknown after id is not stored as a blocker');
  plan = planStepSync({ ...E2, status: 'closed' }, 'p', desired, existing);
  assert(plan.skipped === 'Epic kg-epic001 is closed; its steps are not synced' && plan.update.length === 0 && plan.create.length === 0 && plan.epicBlockedBy === null, 'a closed Epic is not synced');
  plan = planStepSync({ ...E, blocked_by: [stepRef('kg-epic001', 'q', 'T-1.1')] }, 'p', desired, []);
  assert(plan.epicBlockedBy![0] === stepRef('kg-epic001', 'q', 'T-1.1'), "another packet's steps stay among the Epic's blockers");
  assert(checkStepRequest('kg-epic001', 'p', desired) === null, 'a good request passes');
  assert(checkStepRequest('kg-epic001', 'Bad Id', []) !== null && checkStepRequest('a/b', 'p', []) !== null
    && checkStepRequest('kg-epic001', 'p', [{ ...S('T-1.1', 1), after: ['soon'] }]) !== null && checkStepRequest('kg-epic001', 'p', [{ ...S('T-1.1', 1), after: ['T-9.9'] }]) === null
    && checkStepRequest('kg-epic001', 'p', [S('T-1', 1), S('T-1', 1)]) !== null && checkStepRequest('kg-epic001', 'p', [S('task1', 1)]) !== null,
    'checkStepRequest refuses a bad Epic ref, packet id, step id, after id and a duplicate');
}

/** A temp database with an Epic. The embedder records every text. */
async function epicDb(prefix: string): Promise<{ storage: IStorage; root: string; epic: string; calls: string[]; embedder: any }> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  const storage = await createStorage('kuzu', join(root, 'db', 'knowledge'));
  const calls: string[] = [];
  const embedder = { embed: async (t: string) => { calls.push(t); return V; } } as any;
  const e = await handleIssueCreate(storage, embedder, new Linker(storage, embedder), { title: 'Bulk export', description: 'Epic text.' }, 'kgtest', undefined, 0.88, 0.82, 0.55);
  return { storage, root, epic: e.issue_ref, calls, embedder };
}
const DESIRED = [S('T-1.1', 1, true), S('T-1.2', 1), S('T-2.1', 2)];

async function partB(): Promise<void> {
  console.error('\n📋 Part B: handleIssueStepsSync (task A2)');
  const none = await epicDb('kg-steps-b0-');
  try {
    const r = await handleIssueStepsSync(none.storage, { epic_ref: none.epic, packet_id: 'bulk-export', steps: DESIRED });
    assert(r.created.length === 3 && r.skipped === '', 'the steps are created', JSON.stringify(r));
  } finally { await none.storage.close(); rmSync(none.root, { recursive: true, force: true }); }

  const { storage, root, epic, calls } = await epicDb('kg-steps-b-');
  try {
    const before = calls.length;
    const v0 = (await findByRef(storage, epic))!.version;
    let r = await handleIssueStepsSync(storage, { epic_ref: epic, packet_id: 'bulk-export', steps: DESIRED });
    assert(r.created.length === 3 && r.changed_ids.length === 4 && r.epic_blocked_by_changed, 'three steps created, the Epic marked for export', JSON.stringify(r));
    assert(calls.length === before, 'no embedding call for a step');
    const step = (await findByRef(storage, `${epic}/bulk-export/T-2.1`))!;
    assert(step.tags.includes(STEP_TAG) && step.domain === STEP_TAG && step.issue_status === 'open' && step.source === 'todo:bulk-export', 'the step chunk: tag, domain, status, source');
    assert(Math.abs(step.embedding[5] - placeholderEmbedding(step.issue_ref)[5]) < 1e-6, 'its embedding is the placeholder');
    const ep = (await findByRef(storage, epic))!;
    assert(ep.blocked_by.length === 3 && ep.version === v0, "the Epic's blocked_by names its steps; its version is not raised");
    const edges = await storage.getAllEdges();
    assert(edges.every(e => e.from !== step.id && e.to !== step.id), 'no edge touches a step (no auto-link, no backward scan)');
    r = await handleIssueStepsSync(storage, { epic_ref: epic, packet_id: 'bulk-export', steps: DESIRED });
    assert(r.created.length + r.updated.length === 0 && r.changed_ids.length === 0, 'a second sync writes nothing');
    r = await handleIssueStepsSync(storage, { epic_ref: epic, packet_id: 'bulk-export', steps: [S('T-1.1', 1, true), S('T-1.2', 1, true), S('T-2.1', 2)] });
    assert(r.updated.join() === `${epic}/bulk-export/T-1.2` && (await findByRef(storage, r.updated[0]))!.issue_status === 'closed', 'a tick closes its step');
    assert(JSON.stringify((r as { dropped?: string[] }).dropped) === '[]', 'E-5: a tick is not a dropped task in the daemon result', JSON.stringify(r));
    r = await handleIssueStepsSync(storage, { epic_ref: epic, packet_id: 'bulk-export', steps: [S('T-1.1', 1, true), S('T-2.1', 2)] });
    assert(JSON.stringify((r as { dropped?: string[] }).dropped) === JSON.stringify([`${epic}/bulk-export/T-1.2`]) && r.updated.join() === `${epic}/bulk-export/T-2.1`, 'E-5: a task removed from the plan is in the daemon result dropped list', JSON.stringify(r));
    r = await handleIssueStepsSync(storage, { epic_ref: epic, packet_id: 'bulk-export', steps: [S('T-1.1', 1, true), S('T-2.1', 2)] });
    assert(JSON.stringify((r as { dropped?: string[] }).dropped) === '[]', 'E-5: a task already dropped is not named again', JSON.stringify(r));
    let msg = '';
    try { await handleIssueStepsSync(storage, { epic_ref: step.issue_ref, packet_id: 'x', steps: [] }); } catch (e) { msg = (e as Error).message; }
    assert(msg.startsWith('Cannot sync step beads'), 'a step ref is refused as an Epic', msg);
    msg = '';
    try { await handleIssueStepsSync(storage, { epic_ref: 'kgtest-none000', packet_id: 'x', steps: [] }); } catch (e) { msg = (e as Error).message; }
    assert(msg.startsWith('Issue not found'), 'an unknown Epic is not_found', msg);
  } finally { await storage.close(); rmSync(root, { recursive: true, force: true }); }
}

async function partC(): Promise<void> {
  console.error('\n📋 Part C: hidden by default, listed on the Epic, the Epic cannot close while one is open (task A3)');
  const { storage, root, epic } = await epicDb('kg-steps-c-');
  try {
    await handleIssueStepsSync(storage, { epic_ref: epic, packet_id: 'bulk-export', steps: DESIRED });
    const refs = (xs: Array<{ issue_ref: string }>) => xs.map(x => x.issue_ref).sort().join();
    assert(refs(await handleIssueList(storage, {})) === epic, 'issue_list hides steps');
    assert((await handleIssueList(storage, { include_steps: true })).length === 3, 'issue_list include_steps shows the open ones (the ticked T-1.1 is closed)');
    assert(!refs(await handleIssueReady(storage, {})).includes('/'), 'issue_ready hides steps (and the Epic waits for them)');
    assert(refs(await handleIssueReady(storage, { include_steps: true })) === `${epic}/bulk-export/T-1.2`, 'include_steps: only the open step of the first phase is ready');
    assert(!refs(await handleIssueStale(storage, { days: 0, now: '2099-01-01T00:00:00Z' })).includes('/'), 'issue_stale hides steps');
    const show = await handleIssueShow(storage, { issue_ref: epic });
    assert(show.steps.map(s => s.issue_ref).join() === ['T-1.1', 'T-1.2', 'T-2.1'].map(t => `${epic}/bulk-export/${t}`).join()
      && show.steps[0].status === 'closed' && show.steps[0].dropped === false, 'issue_show on the Epic lists its steps in order', JSON.stringify(show.steps));
    const step = (await findByRef(storage, `${epic}/bulk-export/T-1.2`))!;
    assert(beadHintsFromHits([{ chunk: step, distance: 0 }], 'x', 0.5).length === 0, 'a step is never a meaning hint');
    let msg = '';
    try { await handleIssueClose(storage, { issue_ref: epic }); } catch (e) { msg = (e as Error).message; }
    assert(msg.startsWith(`Cannot close ${epic}: 2 step bead(s) still open (${epic}/bulk-export/T-1.2, ${epic}/bulk-export/T-2.1)`) && msg.includes('kg change tick') && msg.includes('kg change abandon'), 'closing the Epic is refused while steps are open, and names them', msg);
    assert((await findByRef(storage, epic))?.issue_status === 'open' && (await findByRef(storage, `${epic}/bulk-export/T-1.2`))?.issue_status === 'open', 'nothing was closed by the refusal');
    let viaUpdate = '';
    try { await handleIssueUpdate(storage, { issue_ref: epic, status: 'closed' }); } catch (e) { viaUpdate = (e as Error).message; }
    assert(viaUpdate.startsWith(`Cannot close ${epic}: 2 step bead(s) still open`) && viaUpdate.includes('kg change todo sync') && (await findByRef(storage, epic))?.issue_status === 'open', 'issue_update {status: closed} is refused the same way, and the fix line names the sync', viaUpdate);
    await handleIssueStepsSync(storage, { epic_ref: epic, packet_id: 'bulk-export', steps: DESIRED.map(d => ({ ...d, done: true })) });
    const closed = await handleIssueClose(storage, { issue_ref: epic, no_packet_reason: 'test' });
    assert(closed.status === 'closed' && !closed.already_closed, 'the Epic closes once every step is ticked', JSON.stringify(closed));
    const again = await handleIssueClose(storage, { issue_ref: epic, no_packet_reason: 'test' });
    assert(again.already_closed, 'closing again is a no-op');
  } finally { await storage.close(); rmSync(root, { recursive: true, force: true }); }
}

async function partD(): Promise<void> {
  console.error('\n📋 Part D: a synced step imports without embedding or relink (task A4)');
  const a = await epicDb('kg-steps-d-');
  const syncDir = join(a.root, 'sync');
  mkdirSync(syncDir, { recursive: true });
  const B = await createStorage('kuzu', join(a.root, 'B', 'knowledge'));
  const seen: string[] = [];
  const embB = { embed: async (t: string) => { seen.push(t); return V; } } as any;
  try {
    await handleIssueStepsSync(a.storage, { epic_ref: a.epic, packet_id: 'bulk-export', steps: DESIRED });
    await exportAll(a.storage, syncDir);
    await importAll(syncDir, B, embB, new Linker(B, embB), {} as any);
    const ref = `${a.epic}/bulk-export/T-1.2`;
    const s = await findByRef(B, ref);
    assert(!!s && s.tags.includes(STEP_TAG), 'the step arrives with its tag');
    assert(!seen.some(t => t.startsWith('T-')), 'no embedding of a step on import', seen.join(' | '));
    assert(!!s && Math.abs(s.embedding[7] - placeholderEmbedding(ref)[7]) < 1e-6, 'its embedding is the placeholder');
    assert((await B.getAllEdges()).every(e => e.from !== s!.id && e.to !== s!.id), 'no relink edge on a step');
    await handleIssueStepsSync(a.storage, { epic_ref: a.epic, packet_id: 'bulk-export', steps: [S('T-1.1', 1, true), S('T-1.2', 1, true), S('T-2.1', 2)] });
    await exportAll(a.storage, syncDir);
    await importAll(syncDir, B, embB, new Linker(B, embB), {} as any);
    assert((await findByRef(B, ref))?.issue_status === 'closed' && !seen.some(t => t.startsWith('T-')), 'a tick arrives, still without embedding');
  } finally { await B.close(); await a.storage.close(); rmSync(a.root, { recursive: true, force: true }); }
}

async function partE(): Promise<void> {
  console.error('\n📋 Part E: a live step bead is write-protected outside TODO.md sync (review MED-2)');
  const { storage, root, epic } = await epicDb('kg-steps-e-');
  const MSG = 'step beads follow TODO.md: edit TODO.md, then kg change todo sync';
  const errOf = async (f: () => Promise<unknown>): Promise<string> => { try { await f(); return ''; } catch (e) { return (e as Error).message; } };
  try {
    await handleIssueStepsSync(storage, { epic_ref: epic, packet_id: 'bulk-export', steps: DESIRED });
    const ref = `${epic}/bulk-export/T-1.2`;
    const step = (await findByRef(storage, ref))!;
    assert((await errOf(() => handleIssueUpdate(storage, { issue_ref: ref, status: 'closed' }))).includes(MSG), 'issue_update refuses a step');
    assert((await errOf(() => handleIssueClose(storage, { issue_ref: ref }))).includes(MSG), 'issue_close refuses a step');
    assert((await errOf(() => handleDelete(storage, step.id))).includes(MSG), 'knowledge_delete refuses a step');
    assert((await errOf(() => handleIssueRelate(storage, { issue_ref: epic, other_ref: ref, relation: 'related', by: 'Kiet' }))).includes(MSG), 'issue_relate refuses a step');
    assert((await findByRef(storage, ref))?.issue_status === 'open', 'the step is untouched');
    const after = await handleIssueStepsSync(storage, { epic_ref: epic, packet_id: 'bulk-export', steps: [S('T-1.1', 1, true), S('T-1.2', 1, true), S('T-2.1', 2)] });
    assert((await findByRef(storage, ref))?.issue_status === 'closed' && after.created.length === 0, 'the sync itself still writes a step');
    await handleIssueStepsSync(storage, { epic_ref: epic, packet_id: 'bulk-export', steps: [S('T-1.1', 1, true), S('T-1.2', 1, true)] });
    const dropped = (await findByRef(storage, `${epic}/bulk-export/T-2.1`))!;
    const dErr = await errOf(() => handleDelete(storage, dropped.id));
    assert(dropped.tags.includes(DROPPED_TAG) && dErr === '', 'a dropped step may be deleted', `${dropped.tags} ${dErr}`);
    await handleIssueStepsSync(storage, { epic_ref: epic, packet_id: 'other', steps: [S('T-1', 1)] });
    let refused = '';
    try { await handleIssueClose(storage, { issue_ref: epic, no_packet_reason: 'test' }); } catch (e) { refused = (e as Error).message; }
    assert(refused.includes(`${epic}/other/T-1`) && (await findByRef(storage, `${epic}/other/T-1`))?.issue_status === 'open', 'the Epic close no longer sweeps a step closed: it is refused');
    await handleIssueStepsSync(storage, { epic_ref: epic, packet_id: 'other', steps: [] });
    assert((await handleIssueClose(storage, { issue_ref: epic, no_packet_reason: 'test' })).status === 'closed', 'after the packet is dropped (abandon) the Epic closes');
  } finally { await storage.close(); rmSync(root, { recursive: true, force: true }); }
}

async function partG(): Promise<void> {
  console.error('\n📋 Part G: a non-step bead closes only with proof or a reason (T-3.2, Epic knowle-n53hs7h)');
  const { storage, root, epic, embedder } = await epicDb('kg-steps-g-');
  const today = new Date().toISOString().slice(0, 10);
  const errOf = async (f: () => Promise<unknown>): Promise<string> => { try { await f(); return ''; } catch (e) { return (e as Error).message; } };
  try {
    await handleIssueStepsSync(storage, { epic_ref: epic, packet_id: 'bulk-export', steps: DESIRED.map(d => ({ ...d, done: true })) });
    for (const [name, fn] of [
      ['issue_close', () => handleIssueClose(storage, { issue_ref: epic })],
      ['issue_update', () => handleIssueUpdate(storage, { issue_ref: epic, status: 'closed' })],
    ] as const) {
      const m = await errOf(fn);
      assert(m.startsWith(`Cannot close ${epic}: no proof`) && m.includes('no_packet_reason') && m.includes('kg change lint --complete'), `${name} with neither the flag nor a reason is refused (E-4)`, m);
    }
    assert((await findByRef(storage, epic))?.issue_status === 'open', 'the refusal changed nothing');
    assert((await errOf(() => handleIssueClose(storage, { issue_ref: epic, no_packet_reason: '   ' }))).includes('no proof'), 'a blank reason counts as none');

    const ok = await handleIssueClose(storage, { issue_ref: epic, packet_lint_passed: true, packet_id: 'bulk-export', closed_by: 'Ann Lee' });
    const b = (await findByRef(storage, epic))!;
    assert(ok.status === 'closed' && b.content.endsWith(`\n\nClosed by Ann Lee on ${today}: packet bulk-export passed the complete lint`) && !b.tags.includes('closed-no-packet'), 'with the flag: the close line names the packet, no closed-no-packet tag', b.content);
    assert((await handleIssueClose(storage, { issue_ref: epic, no_packet_reason: 'x' })).already_closed && (await findByRef(storage, epic))!.content === b.content, 'closing again adds no second line');

    await handleIssueUpdate(storage, { issue_ref: epic, status: 'open' });
    await handleIssueClose(storage, { issue_ref: epic, no_packet_reason: 'the developer left;  machine lost' });
    const c = (await findByRef(storage, epic))!;
    assert(c.content.endsWith(`Closed by unknown on ${today} without a packet: the developer left; machine lost`) && c.tags.includes('closed-no-packet'), 'with a reason: line "without a packet: <reason>" (name unknown) and the closed-no-packet tag', c.content);

    await handleIssueUpdate(storage, { issue_ref: epic, status: 'open' });
    assert(!(await findByRef(storage, epic))!.tags.includes('closed-no-packet'), 'reopening drops the closed-no-packet tag');
    await handleIssueUpdate(storage, { issue_ref: epic, status: 'closed', packet_lint_passed: true, packet_id: 'p2', closed_by: 'Bo' });
    assert(!(await findByRef(storage, epic))!.tags.includes('closed-no-packet') && (await findByRef(storage, epic))!.content.endsWith('packet p2 passed the complete lint'), 'a later proven close is not marked closed-no-packet');

    // an open step still blocks the close, flag or not
    const e2 = (await handleIssueCreate(storage, embedder, new Linker(storage, embedder), { title: 'Second epic' }, 'kgtest', undefined, 0.88, 0.82, 0.55)).issue_ref;
    await handleIssueStepsSync(storage, { epic_ref: e2, packet_id: 'p', steps: [S('T-1', 1)] });
    const m2 = await errOf(() => handleIssueClose(storage, { issue_ref: e2, packet_lint_passed: true, packet_id: 'p', closed_by: 'Ann' }));
    assert(m2.includes('step bead(s) still open'), 'an open step keeps refusing even with the flag', m2);
    // a plain bead with no steps closes with the flag too (the client decides whether a packet exists)
    const e3 = (await handleIssueCreate(storage, embedder, new Linker(storage, embedder), { title: 'Plain' }, 'kgtest', undefined, 0.88, 0.82, 0.55)).issue_ref;
    assert((await handleIssueClose(storage, { issue_ref: e3, no_packet_reason: 'no packet needed for a typo' })).status === 'closed', 'a bead without steps closes with a reason');

    // merged_change (dogfood item 55, T-1.1): work merged in another repository closes with its address
    const mk = async (title: string): Promise<string> => (await handleIssueCreate(storage, embedder, new Linker(storage, embedder), { title }, 'kgtest', undefined, 0.88, 0.82, 0.55)).issue_ref;
    const MR = 'https://gitlab.com/acme/apps/upcoz/-/merge_requests/166';
    const m1 = await mk('Elsewhere');
    const r1 = await errOf(() => handleIssueClose(storage, { issue_ref: m1, closed_by: 'Ann Lee', merged_change: MR } as any));
    const x1 = (await findByRef(storage, m1))!;
    assert(r1 === '' && x1.issue_status === 'closed' && x1.content.endsWith(`\n\nClosed by Ann Lee on ${today}: work merged in another repository: ${MR}`) && x1.tags.includes('closed-elsewhere') && !x1.tags.includes('closed-no-packet'), 'an address close: the line names the address, tag closed-elsewhere, no closed-no-packet', r1 || x1.content);
    await handleIssueUpdate(storage, { issue_ref: m1, status: 'open' });
    assert(!(await findByRef(storage, m1))!.tags.includes('closed-elsewhere'), 'reopening drops closed-elsewhere');
    await handleIssueClose(storage, { issue_ref: m1, closed_by: 'Ann Lee', merged_change: MR } as any);
    await handleIssueUpdate(storage, { issue_ref: m1, status: 'open' });
    await handleIssueClose(storage, { issue_ref: m1, no_packet_reason: 'gone' });
    let t1 = (await findByRef(storage, m1))!.tags;
    assert(t1.includes('closed-no-packet') && !t1.includes('closed-elsewhere'), 'a reason close after an address close: only closed-no-packet');
    await handleIssueUpdate(storage, { issue_ref: m1, status: 'open' });
    await handleIssueClose(storage, { issue_ref: m1, closed_by: 'Ann Lee', merged_change: MR } as any);
    await handleIssueUpdate(storage, { issue_ref: m1, status: 'open' });
    await handleIssueClose(storage, { issue_ref: m1, packet_lint_passed: true, packet_id: 'p9', closed_by: 'Bo' });
    t1 = (await findByRef(storage, m1))!.tags;
    assert(!t1.includes('closed-elsewhere') && !t1.includes('closed-no-packet'), 'a proven close drops both close tags');

    const m2b = await mk('Elsewhere two');
    const f = await errOf(() => handleIssueClose(storage, { issue_ref: m2b, merged_change: 'https://github.com/o/app/issues/3' } as any));
    assert(f.includes('/pull/<n>') && f.includes('/-/merge_requests/<n>') && (await findByRef(storage, m2b))!.issue_status === 'open', 'E-11: a malformed address is refused by the daemon with the two forms, nothing written', f);
    const both = await errOf(() => handleIssueClose(storage, { issue_ref: m2b, merged_change: MR, no_packet_reason: 'x' } as any));
    assert(both.includes('merged_change') && both.includes('no_packet_reason') && (await findByRef(storage, m2b))!.issue_status === 'open', 'both fields: refused naming both, nothing written', both);
    await handleIssueClose(storage, { issue_ref: m2b, closed_by: 'Ann', merged_change: 'https://u:p@github.com/other/app/pull/12/files' } as any);
    assert((await findByRef(storage, m2b))!.content.endsWith('work merged in another repository: https://github.com/other/app/pull/12'), 'the daemon strips the user name, the password and the tail itself');
    const m2c = await mk('Elsewhere three');
    await handleIssueClose(storage, { issue_ref: m2c, packet_lint_passed: true, packet_id: 'p1', closed_by: 'Ann', merged_change: MR } as any);
    const x2c = (await findByRef(storage, m2c))!;
    assert(x2c.content.endsWith('packet p1 passed the complete lint') && !x2c.tags.includes('closed-elsewhere'), 'a direct call with the flag and an address is a packet close: the address is ignored');
    const m2d = await mk('Elsewhere four');
    await handleIssueUpdate(storage, { issue_ref: m2d, status: 'in_progress', merged_change: MR } as any);
    const x2d = (await findByRef(storage, m2d))!;
    assert(x2d.issue_status === 'in_progress' && !x2d.content.includes('merged in another') && !x2d.tags.includes('closed-elsewhere'), 'issue_update that does not close ignores merged_change (E-9)');
    await handleIssueUpdate(storage, { issue_ref: m2d, status: 'closed', closed_by: 'Ann', merged_change: MR } as any);
    assert((await findByRef(storage, m2d))!.content.endsWith(`Closed by Ann on ${today}: work merged in another repository: ${MR}`), 'issue_update to closed gives the same line as issue_close (E-9)');
    const m2e = await mk('Elsewhere five');
    await handleIssueClose(storage, { issue_ref: m2e, closed_by: 'Ann', merged_change: '', no_packet_reason: 'gone' } as any);
    assert((await findByRef(storage, m2e))!.tags.includes('closed-no-packet'), 'an empty merged_change counts as absent: a reason close');
    const m2f = await mk('Elsewhere six');
    await handleIssueStepsSync(storage, { epic_ref: m2f, packet_id: 'p', steps: [S('T-1', 1)] });
    const os = await errOf(() => handleIssueClose(storage, { issue_ref: m2f, closed_by: 'Ann', merged_change: MR } as any));
    assert(os.includes('step bead(s) still open') && (await findByRef(storage, m2f))!.issue_status === 'open', 'an address close still waits for an open step bead', os);
  } finally { await storage.close(); rmSync(root, { recursive: true, force: true }); }
}

async function partF(): Promise<void> {
  console.error('\n📋 Part F: steps never leak into briefing, list, query (review MED-3)');
  const { storage, root, epic, embedder } = await epicDb('kg-steps-f-');
  try {
    await handleIssueStepsSync(storage, { epic_ref: epic, packet_id: 'bulk-export', steps: DESIRED });
    const isStep = (c: { issue_ref?: string; tags?: string[] }): boolean => (c.issue_ref ?? '').includes('/');
    const b = await handleBriefing(storage, undefined, 10, 7);
    const nDomain = b.domains.reduce((n, d) => n + d.chunk_count, 0);
    assert(nDomain === 1 && b.stats.total_chunks === 1 && (b.stats.by_category.issue ?? 0) === 1, 'briefing counts only the Epic', `${nDomain} ${b.stats.total_chunks} ${b.stats.by_category.issue}`);
    const l = await handleList(storage, {}, 50);
    assert(l.chunks.length > 0 && !l.chunks.some(isStep), 'knowledge_list drops steps');
    const li = await handleList(storage, { category: 'issue' }, 50);
    assert(li.chunks.some(isStep), 'category=issue still lists them');
    const r = new Retriever(storage, embedder);
    const q = await r.search('Bulk export do T-1.2');
    assert(q.chunks.length > 0 && !q.chunks.some(c => isStep(c as any)), 'knowledge_query (vector path) drops steps', JSON.stringify(q.chunks.map(c => (c as any).issue_ref)));
    const kwEmb = { embed: async () => { throw new Error('down'); } } as any;
    const q2 = await new Retriever(storage, kwEmb).search('T-1.2');
    assert(!q2.chunks.some(c => isStep(c as any)), 'knowledge_query (keyword-only path) drops steps');
  } finally { await storage.close(); rmSync(root, { recursive: true, force: true }); }
}

// Parts B, C and D are added by tasks A2, A3 and A4 (each an async function called below).

const only = process.argv[2];
async function main(): Promise<void> {
  if (!only || only === 'A') partA();
  // <parts>
  if (!only || only === 'B') await partB();
  if (!only || only === 'C') await partC();
  if (!only || only === 'D') await partD();
  if (!only || only === 'E') await partE();
  if (!only || only === 'F') await partF();
  if (!only || only === 'G') await partG();
}
main().catch(e => { console.error(e); failed++; }).finally(() => {
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
});
