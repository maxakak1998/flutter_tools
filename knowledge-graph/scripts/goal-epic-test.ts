#!/usr/bin/env npx tsx
/**
 * Workflow-tools W3 (design 5.2, 9 "goal-epic-test"): the session goal written by the harness from
 * an approved Epic, origin `epic`. Part A: the pure goal-store decision (T1). Part B:
 * src/pr/epic-goal.ts on a sync-folder bead (T2). Part C: `kg pr new` and `kg prime` through the
 * CLI (T3). Part D: `runApprove` against a temp daemon (T3; needs `npm run build`).
 * Temp folders only: never the live KG, never the real ~/.knowledge-graph/sessions/.
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { decideEpicGoal, epicGoalKeptLine, writeGoal, readGoal, takeLastEnding, EPIC_REPLACED_REASON, goalArchiveDir, archiveGoal } from '../src/goal-store.js';
import { spawnSync } from 'child_process';
import { makePrProject, writeBead, epicDescription, FIX_TITLE, BEAD_REF, TSX, CLI, type PrProjectFixture } from './fixtures/pr-fixture.js';
import { runApprove } from '../src/pr/cli.js';
import { readBeadFromSync } from '../src/pr/bead.js';
import { epicGoalInput, applyEpicGoal, NON_GOALS_MAX } from '../src/pr/epic-goal.js';
import { writeSession } from '../src/session-store.js';
import type { TemplateSet } from '../src/pr/templates.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const REPO = new URL('..', import.meta.url).pathname;
const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'kg-goal-epic-')));
// Read at call time by sessionsDir(); set before any root is resolved (and before a temp daemon forks).
process.env.KG_SESSIONS_DIR = join(TMP, 'sessions');
const archived = (kgDir: string) => (existsSync(goalArchiveDir(kgDir)) ? readdirSync(goalArchiveDir(kgDir)) : [])
  .map(f => JSON.parse(readFileSync(join(goalArchiveDir(kgDir), f), 'utf-8')) as { goal: string; end_reason: string });

console.error('\n📋 Part A: decideEpicGoal and the replaced reason (task T1)');
{
  const kg = join(TMP, 'a', '.knowledge-graph');
  const epic = { issue_ref: 'kgt-e1', content_sha256: 'a'.repeat(64) };
  const agentGoal = { goal: 'g', issue_ref: 'kgt-e1', origin: { kind: 'agent' as const }, session_id: 'R', set_at: '' };
  assert(decideEpicGoal(null, epic).action === 'write', 'no goal: write');
  assert(decideEpicGoal(agentGoal, epic).action === 'write', 'an agent goal for the same bead: write (replace)');
  assert(decideEpicGoal({ ...agentGoal, origin: { kind: 'manual' } }, epic).action === 'write', 'a manual goal for the same bead: write (replace)');
  const epicGoal = { ...agentGoal, origin: { kind: 'epic' as const, content_sha256: epic.content_sha256, packet: 'p1' } };
  assert(decideEpicGoal(epicGoal, epic).action === 'same', 'the same approved Epic from kg pr approve (no packet): unchanged');
  assert(decideEpicGoal(epicGoal, { ...epic, packet: 'p1' }).action === 'same', 'the same Epic and the same packet: unchanged');
  assert(decideEpicGoal(epicGoal, { ...epic, packet: 'p2' }).action === 'write', 'another packet of the same Epic: write (its scope)');
  assert(decideEpicGoal(epicGoal, { ...epic, content_sha256: 'b'.repeat(64) }).action === 'write', 'approved again after an edit (new hash): write');
  const otherGoal = { ...agentGoal, issue_ref: 'kgt-other' };
  const other = decideEpicGoal(otherGoal, epic);
  assert(other.action === 'keep' && other.line === epicGoalKeptLine(otherGoal, 'kgt-e1'), 'a goal for another bead: kept (5.4)', JSON.stringify(other));
  assert(other.action === 'keep' && other.line === 'Goal kept: the session goal belongs to bead kgt-other. To make the approved Epic kgt-e1 the goal: goal_clear {reason: "switching to kgt-e1"}, then kg pr new or kg pr approve kgt-e1 again.', 'the kept line names the ready calls', other.action === 'keep' ? other.line : '');
  const noRef = decideEpicGoal({ goal: 'g', session_id: 'R', set_at: '' }, epic);
  assert(noRef.action === 'keep' && noRef.line.startsWith('Goal kept: the session goal is not tied to a bead.'), 'a goal with no bead: kept', JSON.stringify(noRef));

  writeGoal(kg, 'R1', { goal: 'first', issue_ref: 'kgt-e1' });
  writeGoal(kg, 'R1', { goal: 'second', issue_ref: 'kgt-e1' }, { kind: 'epic' }, EPIC_REPLACED_REASON);
  const arch = archived(kg);
  assert(arch.length === 1 && arch[0].goal === 'first' && arch[0].end_reason === EPIC_REPLACED_REASON, 'writeGoal archives the old goal with the given reason', JSON.stringify(arch));
  assert(readGoal(kg, 'R1')?.goal === 'second' && readGoal(kg, 'R1')?.origin?.kind === 'epic', 'the new goal is written with its origin');
  writeGoal(kg, 'R1', { goal: 'third' });
  assert(archived(kg).some(a => a.goal === 'second' && a.end_reason === 'replaced'), 'the default reason stays replaced');
  assert(takeLastEnding(kg, 'R1') === null, 'takeLastEnding never reports a replacement, whatever follows "replaced"');
  archiveGoal(kg, 'R1', 'bead kgt-e1 closed');
  assert(takeLastEnding(kg, 'R1')?.end_reason === 'bead kgt-e1 closed', 'a real ending is still reported');
  writeGoal(kg, 'R5', { goal: 'plan' });
  archiveGoal(kg, 'R5', 'replaced the plan, scope dropped');
  assert(takeLastEnding(kg, 'R5')?.end_reason === 'replaced the plan, scope dropped', 'a goal_clear reason that merely starts with "replaced" is still reported');
}

// <parts-b-c-d>
console.error('\n📋 Part B: the Epic goal text and applyEpicGoal (task T2)');
{
  const fx = makePrProject({ prefix: 'kg-goal-epic-b-' });
  try {
    const set = fx.set();
    writeBead(fx.kgDir, BEAD_REF, FIX_TITLE, epicDescription(set), 3, 'Kiet');
    const bead = readBeadFromSync(fx.kgDir, BEAD_REF)!;
    let r = epicGoalInput(set, bead, []);
    assert(r.input.goal === `${FIX_TITLE} (${BEAD_REF})` && r.input.issue_ref === BEAD_REF, 'goal = the bead title plus (ref); issue_ref = the Epic (6c0e065f)', JSON.stringify(r.input));
    assert(r.input.done_criteria === 'AC-1 A customer can export selected invoices in one go.; AC-2 An export of up to 500 invoices completes and is audited.', 'no scope: every acceptance criterion, id and line, joined with "; "', r.input.done_criteria);
    assert(r.input.non_goals === 'Text for out_of_scope.' && r.info.length === 0, 'non_goals from the keyed section out_of_scope', JSON.stringify(r));
    r = epicGoalInput(set, bead, ['AC-2', 'BR-1']);
    assert(r.input.done_criteria === 'AC-2 An export of up to 500 invoices completes and is audited.', 'a scope: only the scoped criteria', r.input.done_criteria);
    assert(epicGoalInput(set, bead, ['BR-1']).input.done_criteria === undefined, 'a scope of business rules only: no done criteria');
    const long = { ...bead, description: bead.description.replace('Text for out_of_scope.', 'x'.repeat(400)) };
    assert(epicGoalInput(set, long, []).input.non_goals?.length === NON_GOALS_MAX && NON_GOALS_MAX === 300, 'non_goals keeps the first 300 characters');
    const bare: TemplateSet = JSON.parse(JSON.stringify(set));
    const er = bare.roles[bare.set.bead];
    er.sections = (er.sections ?? []).filter(d => d.role !== 'acceptance_criteria' && d.key !== 'out_of_scope');
    r = epicGoalInput(bare, bead, []);
    assert(r.input.done_criteria === undefined && r.input.non_goals === undefined && r.info.length === 2 && r.info.every(l => l.startsWith('info: ')), 'a set without these keys: the title alone, with info lines', JSON.stringify(r));

    const approval = bead.approval!;
    const base = { kgDir: fx.kgDir, bead, approval, set, scope: [] as string[] };
    let lines = applyEpicGoal({ ...base, sessionId: 'W3-R1', by: 'person' });
    let g = readGoal(fx.kgDir, 'W3-R1');
    assert(g?.origin?.kind === 'epic' && g.origin.bead_version === 3 && g.origin.approved_by === 'Kiet' && g.origin.approved_at === approval.at
      && g.origin.content_sha256 === bead.contentSha256 && g.origin.packet === undefined && g.issue_ref === BEAD_REF,
      'no goal: the Epic goal is written with origin epic, version, approver, time and hash', JSON.stringify(g));
    assert(lines.includes(`goal: the session goal is now the approved Epic ${BEAD_REF} v3, approved by Kiet`), 'it says so', lines.join('\n'));
    lines = applyEpicGoal({ ...base, sessionId: 'W3-R1', by: 'person' });
    assert(lines.includes(`goal: unchanged, already the approved Epic ${BEAD_REF}`), 'the same Epic again: unchanged', lines.join('\n'));

    writeGoal(fx.kgDir, 'W3-R2', { goal: 'agent goal', issue_ref: BEAD_REF });
    lines = applyEpicGoal({ ...base, sessionId: 'W3-R2', by: 'agent', packet: 'bulk-export' });
    g = readGoal(fx.kgDir, 'W3-R2');
    assert(g?.origin?.kind === 'epic' && g.origin.packet === 'bulk-export' && lines.some(l => l.endsWith('(replaced "agent goal")')), 'an agent goal for the same bead: replaced, the packet recorded', lines.join('\n'));
    assert(archived(fx.kgDir).some(a => a.goal === 'agent goal' && a.end_reason === EPIC_REPLACED_REASON), 'the old goal is archived as replaced by the approved Epic');

    writeGoal(fx.kgDir, 'W3-R3', { goal: 'other work', issue_ref: 'upcozm-other01' });
    lines = applyEpicGoal({ ...base, sessionId: 'W3-R3', by: 'person' });
    assert(readGoal(fx.kgDir, 'W3-R3')?.goal === 'other work' && lines.some(l => l.startsWith('Goal kept: the session goal belongs to bead upcozm-other01')), 'a goal for another bead: kept, with the line', lines.join('\n'));

    writeSession({ id: 'W3-LEAD' });
    writeSession({ id: 'W3-TM', parent_id: 'W3-LEAD' });
    lines = applyEpicGoal({ ...base, sessionId: 'W3-TM', by: 'agent' });
    assert(readGoal(fx.kgDir, 'W3-LEAD') === null && readGoal(fx.kgDir, 'W3-TM') === null && (lines[0] ?? '').startsWith('info: goal not written: the session goal belongs to the lead session'), 'kg pr new from a teammate session: no goal written (WT-1)', lines.join('\n'));
    applyEpicGoal({ ...base, sessionId: 'W3-TM', by: 'person' });
    assert(readGoal(fx.kgDir, 'W3-LEAD')?.origin?.kind === 'epic' && readGoal(fx.kgDir, 'W3-TM') === null, "kg pr approve naming a teammate's session: the goal goes to its root");

    lines = applyEpicGoal({ ...base, sessionId: 'W3-R4', approval: { ...approval, content_sha256: 'f'.repeat(64) }, by: 'person' });
    assert(readGoal(fx.kgDir, 'W3-R4') === null && (lines[0] ?? '').startsWith('info: goal not written: the approval does not match'), 'an approval of other content: no goal (design 5.2 "valid approval")', lines.join('\n'));
    let thrown = '';
    try { lines = applyEpicGoal({ ...base, sessionId: '///', by: 'person' }); } catch (e) { thrown = String(e); }
    assert(thrown === '' && (lines[0] ?? '').startsWith('info: '), 'a session id of only strippable characters: an info line, no throw', thrown + lines.join('\n'));
    thrown = '';
    try { lines = applyEpicGoal({ ...base, kgDir: join(TMP, 'no', 'such', '\0bad'), sessionId: 'W3-R6', by: 'person' }); } catch (e) { thrown = String(e); }
    assert(thrown === '' && lines.some(l => l.startsWith('info: goal not written: ')), 'a goal write that fails: an info line, no throw', thrown + lines.join('\n'));
    const sparse = applyEpicGoal({ ...base, sessionId: 'W3-R7', scope: ['ZZ-9'], by: 'person' });
    assert(sparse.some(l => l.startsWith('info: scope ZZ-9 matches no acceptance criterion; the goal has no done criteria')), 'a scope matching no acceptance criterion: an info line (LOW-1)', sparse.join('\n'));
    lines = applyEpicGoal({ ...base, sessionId: '', by: 'agent' });
    assert((lines[0] ?? '').startsWith('info: no session id'), 'no session id: one info line, nothing written', lines.join('\n'));
  } finally { fx.cleanup(); }
}
console.error('\n📋 Part C: kg pr new and kg prime through the CLI (task T3)');
{
  const run = (fx: PrProjectFixture, args: string[], sid: string, input?: string) => {
    const r = spawnSync(TSX, [CLI, ...args], { cwd: fx.root, encoding: 'utf-8', input,
      env: { ...fx.env, CLAUDE_CODE_SESSION_ID: sid, TMUX_PANE: '', CLAUDE_CODE_MESSAGING_SOCKET: '' } });
    return { status: r.status, out: r.stdout ?? '', err: r.stderr ?? '' };
  };
  const fx = makePrProject({ prefix: 'kg-goal-epic-c-' });
  try {
    writeBead(fx.kgDir, BEAD_REF, FIX_TITLE, epicDescription(fx.set()), 1, 'Kiet');
    writeBead(fx.kgDir, 'upcozm-free001', 'Free text bead', 'No Epic here.');
    let r = run(fx, ['pr', 'new', 'bulk-export', '--bead', BEAD_REF, '--scope', 'AC-2,BR-1'], 'W3-NEW');
    const g = readGoal(fx.kgDir, 'W3-NEW');
    assert(r.status === 0 && r.out.includes(`goal: the session goal is now the approved Epic ${BEAD_REF} v1, approved by Kiet`), 'kg pr new on an approved bead: exit 0 and the goal line', r.out + r.err);
    assert(g?.origin?.kind === 'epic' && g.origin.packet === 'bulk-export' && g.done_criteria === 'AC-2 An export of up to 500 invoices completes and is audited.', 'the goal carries the packet and its scope', JSON.stringify(g));
    r = run(fx, ['pr', 'new', 'free', '--bead', 'upcozm-free001', '--branch', 'feat/free'], 'W3-FREE');
    assert(r.status === 0 && readGoal(fx.kgDir, 'W3-FREE') === null && r.err.includes('info: no goal written: bead upcozm-free001 has no valid approval (kg pr approve upcozm-free001)'), 'kg pr new on an unapproved bead: no goal, one info line', r.out + r.err);
    const p = run(fx, ['prime'], 'W3-NEW', JSON.stringify({ source: 'startup', session_id: 'W3-NEW' }));
    assert(p.out.includes(`Source: Epic ${BEAD_REF} v1, approved by Kiet 2026-12-09`), "the next prime shows the Epic goal's source line", p.out.slice(0, 3000) + p.err);
  } finally { fx.cleanup(); }
}

console.error('\n📋 Part D: kg pr approve writes the Epic goal (task T3; needs npm run build)');
{
  if (!existsSync(join(REPO, 'dist', 'cli.js'))) assert(false, 'dist/cli.js exists (run npm run build)');
  else {
    const { startTempDaemon } = await import('./fixtures/pr-daemon.js');
    const fx = makePrProject({ prefix: 'kg-goal-epic-d-' });
    const d = await startTempDaemon(fx.root);
    try {
      const userFile = join(fx.home, '.knowledge-graph', 'knowledge.json');
      const desc = epicDescription(fx.set());
      const e1 = (await d.rpc('issue_create', { title: FIX_TITLE, description: desc, source: 'prompt' }) as { issue_ref: string }).issue_ref;
      const e2 = (await d.rpc('issue_create', { title: 'Second epic', description: desc, source: 'prompt' }) as { issue_ref: string }).issue_ref;
      const root = d.sessionId; // no dictionary record: its own root
      writeGoal(fx.kgDir, root, { goal: 'agent goal for e1', issue_ref: e1 });
      const printed: string[] = [];
      const approve = (ref: string) => runApprove({ root: fx.root, ref, by: 'Kiet', sessionId: d.sessionId, waitMs: 20000, userFile, env: {},
        confirm: async () => true, print: (l) => printed.push(l) });
      let code = await approve(e1);
      const g = readGoal(fx.kgDir, root);
      assert(code === 0 && g?.origin?.kind === 'epic' && g.origin.approved_by === 'Kiet' && g.issue_ref === e1
        && (g.done_criteria ?? '').startsWith('AC-1 ') && g.non_goals === 'Text for out_of_scope.',
        "approve replaces the agent goal for the same bead with the Epic goal", `${code} ${JSON.stringify(g)} ${printed.join(' | ')}`);
      assert(archived(fx.kgDir).some(a => a.goal === 'agent goal for e1' && a.end_reason === EPIC_REPLACED_REASON), 'the agent goal is archived as replaced by the approved Epic');
      printed.length = 0;
      code = await approve(e2);
      assert(code === 0 && readGoal(fx.kgDir, root)?.issue_ref === e1 && printed.some(l => l.startsWith(`Goal kept: the session goal belongs to bead ${e1}`)), 'approving another bead keeps the goal and prints the kept line', printed.join(' | '));
      printed.length = 0;
      let weird = -1; let thrownD = '';
      try { weird = await runApprove({ root: fx.root, ref: e2, by: 'Kiet', sessionId: '///', waitMs: 20000, userFile, env: {}, confirm: async () => true, print: (l) => printed.push(l) }); } catch (e) { thrownD = String(e); }
      assert(thrownD === '' && weird === 0 && printed.some(l => l.startsWith('info: ')), 'approve with --session of only strippable characters: the approval still completes, an info line', thrownD + printed.join(' | '));
      archiveGoal(fx.kgDir, root, 'switching');
      printed.length = 0;
      code = await approve(e2);
      assert(code === 0 && printed.some(l => l.startsWith('already approved')) && readGoal(fx.kgDir, root)?.issue_ref === e2, 'approve on an already approved bead writes the goal when the session has none', printed.join(' | '));
    } finally { await d.stop(); fx.cleanup(); }
  }
}
// </parts-b-c-d>

rmSync(TMP, { recursive: true, force: true });
console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
