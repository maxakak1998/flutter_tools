#!/usr/bin/env npx tsx
/**
 * Workflow-tools W3 (design 5.2, 9 "goal-epic-test"): the session goal written by the harness from
 * the Epic (there is no approval command, KG decision 07a5a90c), origin `epic`. Part A: the pure goal-store decision (T1). Part B:
 * src/pr/epic-goal.ts on a sync-folder bead (T2). Part C: `kg pr new` and `kg prime` through the
 * CLI (T3).
 * Temp folders only: never the live KG, never the real ~/.knowledge-graph/sessions/.
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { decideEpicGoal, epicGoalKeptLine, writeGoal, readGoal, takeLastEnding, EPIC_REPLACED_REASON, goalArchiveDir, archiveGoal, goalKeyFor } from '../src/goal-store.js';
import { spawnSync } from 'child_process';
import { makePrProject, writeBead, epicDescription, FIX_TITLE, BEAD_REF, TSX, CLI, type PrProjectFixture } from './fixtures/pr-fixture.js';
import { readBeadFromSync } from '../src/pr/bead.js';
import { epicGoalInput, applyEpicGoal, endPacketGoals, NON_GOALS_MAX } from '../src/pr/epic-goal.js';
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
  .map(f => JSON.parse(readFileSync(join(goalArchiveDir(kgDir), f), 'utf-8')) as { goal: string; end_reason: string; session_id: string });

console.error('\n📋 Part A: decideEpicGoal and the replaced reason (task T1)');
{
  const kg = join(TMP, 'a', '.knowledge-graph');
  const epic = { issue_ref: 'kgt-e1', content_sha256: 'a'.repeat(64) };
  const agentGoal = { goal: 'g', issue_ref: 'kgt-e1', origin: { kind: 'agent' as const }, session_id: 'R', set_at: '' };
  assert(decideEpicGoal(null, epic).action === 'write', 'no goal: write');
  assert(decideEpicGoal(agentGoal, epic).action === 'write', 'an agent goal for the same bead: write (replace)');
  assert(decideEpicGoal({ ...agentGoal, origin: { kind: 'manual' } }, epic).action === 'write', 'a manual goal for the same bead: write (replace)');
  const epicGoal = { ...agentGoal, origin: { kind: 'epic' as const, content_sha256: epic.content_sha256, packet: 'p1' } };
  assert(decideEpicGoal(epicGoal, epic).action === 'same', 'the same Epic with no packet named: unchanged');
  assert(decideEpicGoal(epicGoal, { ...epic, packet: 'p1' }).action === 'same', 'the same Epic and the same packet: unchanged');
  assert(decideEpicGoal(epicGoal, { ...epic, packet: 'p2' }).action === 'write', 'another packet of the same Epic: write (its scope)');
  assert(decideEpicGoal(epicGoal, { ...epic, content_sha256: 'b'.repeat(64) }).action === 'write', 'the Epic again after an edit (new hash): write');
  const otherGoal = { ...agentGoal, issue_ref: 'kgt-other' };
  const other = decideEpicGoal(otherGoal, epic);
  assert(other.action === 'keep' && other.line === epicGoalKeptLine(otherGoal, 'kgt-e1'), 'a goal for another bead: kept (5.4)', JSON.stringify(other));
  assert(other.action === 'keep' && other.line === 'Goal kept: the session goal belongs to bead kgt-other. To make the Epic kgt-e1 the goal: goal_clear {reason: "switching to kgt-e1"}, then kg change new again.', 'the kept line names the ready calls', other.action === 'keep' ? other.line : '');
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
  writeGoal(kg, 'R6', { goal: 'old epic goal' });
  archiveGoal(kg, 'R6', 'replaced by the approved Epic');
  assert(takeLastEnding(kg, 'R6') === null, 'the old reason `replaced by the approved Epic` still counts as a replacement');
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
    // BR-10: the cut ends on a whole word plus "…", within 300 characters
    const withOos = (t: string) => ({ ...bead, description: bead.description.replace('Text for out_of_scope.', t) });
    const cutOf = (t: string) => epicGoalInput(set, withOos(t), []).input.non_goals;
    const filler = 'aaaa '.repeat(58); // 290 characters
    const wordCut = cutOf(filler + 'bb translating more text');
    assert(wordCut === filler + 'bb…' && (wordCut?.length ?? 0) <= 300, 'E-8: "translating" starts at 293 and ends past 300: cut before it, never "translat"', wordCut);
    assert(cutOf('y'.repeat(400)) === 'y'.repeat(299) + '…', 'E-8: a first word of 400 characters is cut at 299 plus "…"');
    assert(cutOf(filler + 'bb, translating more text') === filler + 'bb…', 'E-8: a "," before the cut is removed: "word…", not "word,…"');
    assert(cutOf(filler + 'bb; translating more text') === filler + 'bb…', 'E-8: a ";" before the cut is removed');
    const exact = filler + 'b'.repeat(10);
    assert(cutOf(exact) === exact && exact.length === 300, 'E-8: text of exactly 300 characters is unchanged');
    const bare: TemplateSet = JSON.parse(JSON.stringify(set));
    const er = bare.roles[bare.set.bead];
    er.sections = (er.sections ?? []).filter(d => d.role !== 'acceptance_criteria' && d.key !== 'out_of_scope');
    r = epicGoalInput(bare, bead, []);
    assert(r.input.done_criteria === undefined && r.input.non_goals === undefined && r.info.length === 2 && r.info.every(l => l.startsWith('info: ')), 'a set without these keys: the title alone, with info lines', JSON.stringify(r));

    const base = { kgDir: fx.kgDir, bead, set, scope: [] as string[] };
    let lines = applyEpicGoal({ ...base, sessionId: 'W3-R1' });
    let g = readGoal(fx.kgDir, 'W3-R1');
    assert(g?.origin?.kind === 'epic' && g.origin.bead_version === 3
      && g.origin.content_sha256 === bead.contentSha256 && g.origin.packet === undefined && g.issue_ref === BEAD_REF,
      'no goal: the Epic goal is written with origin epic, version and hash', JSON.stringify(g));
    assert(lines.includes(`goal: the session goal is now the Epic ${BEAD_REF} v3`), 'it says so', lines.join('\n'));
    lines = applyEpicGoal({ ...base, sessionId: 'W3-R1' });
    assert(lines.includes(`goal: unchanged, already the Epic ${BEAD_REF}`), 'the same Epic again: unchanged', lines.join('\n'));

    writeGoal(fx.kgDir, 'W3-R2', { goal: 'agent goal', issue_ref: BEAD_REF });
    lines = applyEpicGoal({ ...base, sessionId: 'W3-R2', packet: 'bulk-export' });
    g = readGoal(fx.kgDir, 'W3-R2');
    assert(g?.origin?.kind === 'epic' && g.origin.packet === 'bulk-export' && lines.some(l => l.endsWith('(replaced "agent goal")')), 'an agent goal for the same bead: replaced, the packet recorded', lines.join('\n'));
    assert(archived(fx.kgDir).some(a => a.goal === 'agent goal' && a.end_reason === EPIC_REPLACED_REASON), 'the old goal is archived as replaced by the Epic');

    writeGoal(fx.kgDir, 'W3-R3', { goal: 'other work', issue_ref: 'upcozm-other01' });
    lines = applyEpicGoal({ ...base, sessionId: 'W3-R3' });
    assert(readGoal(fx.kgDir, 'W3-R3')?.goal === 'other work' && lines.some(l => l.startsWith('Goal kept: the session goal belongs to bead upcozm-other01')), 'a goal for another bead: kept, with the line', lines.join('\n'));

    writeSession({ id: 'W3-LEAD' });
    writeSession({ id: 'W3-TM', parent_id: 'W3-LEAD' });
    writeGoal(fx.kgDir, 'W3-LEAD', { goal: 'lead goal', issue_ref: 'upcozm-lead01' });
    const leadFile = readFileSync(join(fx.kgDir, 'state', 'goals', 'W3-LEAD.json'), 'utf-8');
    lines = applyEpicGoal({ ...base, sessionId: 'W3-TM', packet: 'tm-pkt' });
    g = readGoal(fx.kgDir, 'W3-TM');
    assert(g?.origin?.kind === 'epic' && g.origin.packet === 'tm-pkt' && g.issue_ref === BEAD_REF && lines.includes(`goal: your own goal (teammate session W3-TM) is now the Epic ${BEAD_REF} v3; the lead's goal is unchanged`), 'BR-4: kg pr new from a teammate session writes the Epic goal under the teammate\'s own id and says it is its own goal (R-6)', lines.join('\n'));
    assert(readFileSync(join(fx.kgDir, 'state', 'goals', 'W3-LEAD.json'), 'utf-8') === leadFile, 'BR-4: the lead\'s goal file is byte for byte unchanged');
    assert(goalKeyFor(fx.kgDir, 'W3-TM', 'W3-LEAD') === 'W3-TM' && goalKeyFor(fx.kgDir, 'W3-LEAD', 'W3-LEAD') === 'W3-LEAD' && goalKeyFor(fx.kgDir, 'W3-NOGOAL', 'W3-LEAD') === 'W3-LEAD', 'goalKeyFor: own goal first, else the root\'s');

    // hook-noise R-6: a teammate's kept line names its own goal; a lead and a session with no dictionary record keep today's text.
    writeSession({ id: 'W3-TM-LONG-ID-0123456789', parent_id: 'W3-LEAD' });
    writeGoal(fx.kgDir, 'W3-TM-LONG-ID-0123456789', { goal: 'teammate other work', issue_ref: 'upcozm-other01' });
    lines = applyEpicGoal({ ...base, sessionId: 'W3-TM-LONG-ID-0123456789' });
    assert(lines.some(l => l.startsWith('Goal kept: your own goal (teammate session W3-TM-LO) belongs to bead upcozm-other01. To make the Epic')), 'R-6: a teammate\'s kept line starts with its own goal and the first 8 characters of its id', lines.join('\n'));
    lines = applyEpicGoal({ ...base, sessionId: 'W3-TM-LONG-ID-0123456789', packet: 'tm-own' }); // same bead family kept again: still the teammate's line
    assert(!lines.some(l => l.includes('the session goal')), 'R-6: no line of a teammate says "the session goal"', lines.join('\n'));
    writeGoal(fx.kgDir, 'W3-LEAD', { goal: 'lead goal', issue_ref: 'upcozm-lead01' });
    lines = applyEpicGoal({ ...base, sessionId: 'W3-LEAD' });
    assert(lines.some(l => l.startsWith('Goal kept: the session goal belongs to bead upcozm-lead01. To make the Epic ')), 'R-6: a lead\'s kept line is today\'s', lines.join('\n'));
    writeSession({ id: 'W3-LEAD3' });
    lines = applyEpicGoal({ ...base, sessionId: 'W3-LEAD3' });
    assert(lines.includes(`goal: the session goal is now the Epic ${BEAD_REF} v3`), 'R-6: a lead\'s write line is today\'s (no "; the lead\'s goal is unchanged")', lines.join('\n'));
    lines = applyEpicGoal({ ...base, sessionId: 'W3-NOREC' });
    assert(lines.includes(`goal: the session goal is now the Epic ${BEAD_REF} v3`), 'R-6: a session with no dictionary record keeps today\'s write line', lines.join('\n'));

    // abandon: a teammate ends only its own goal; the lead ends every goal made for the packet (E-5)
    writeSession({ id: 'W3-LEAD2' });
    writeSession({ id: 'W3-TM2', parent_id: 'W3-LEAD2' });
    applyEpicGoal({ ...base, sessionId: 'W3-LEAD2', packet: 'p2' });
    applyEpicGoal({ ...base, sessionId: 'W3-TM2', packet: 'p2' });
    assert(endPacketGoals(fx.kgDir, 'p2', 'W3-TM2').join() === 'W3-TM2' && readGoal(fx.kgDir, 'W3-LEAD2') !== null && readGoal(fx.kgDir, 'W3-TM2') === null, 'abandon from a teammate ends its own goal only');
    assert(archived(fx.kgDir).some(a => a.session_id === 'W3-TM2' && a.end_reason === 'packet p2 abandoned'), 'the ending is archived with the packet reason');
    applyEpicGoal({ ...base, sessionId: 'W3-TM2', packet: 'p2' });
    assert(endPacketGoals(fx.kgDir, 'p2', 'W3-LEAD2').sort().join() === 'W3-LEAD2,W3-TM2' && readGoal(fx.kgDir, 'W3-TM2') === null, 'abandon from the lead ends the lead\'s goal and the teammate\'s for that packet (E-5)');
    assert(endPacketGoals(fx.kgDir, 'p2', 'W3-LEAD2').length === 0 && readGoal(fx.kgDir, 'W3-LEAD')?.goal === 'lead goal', 'a goal of another packet or origin is left alone');

    let thrown = '';
    try { lines = applyEpicGoal({ ...base, sessionId: '///' }); } catch (e) { thrown = String(e); }
    assert(thrown === '' && (lines[0] ?? '').startsWith('info: '), 'a session id of only strippable characters: an info line, no throw', thrown + lines.join('\n'));
    thrown = '';
    try { lines = applyEpicGoal({ ...base, kgDir: join(TMP, 'no', 'such', '\0bad'), sessionId: 'W3-R6' }); } catch (e) { thrown = String(e); }
    assert(thrown === '' && lines.some(l => l.startsWith('info: goal not written: ')), 'a goal write that fails: an info line, no throw', thrown + lines.join('\n'));
    const sparse = applyEpicGoal({ ...base, sessionId: 'W3-R7', scope: ['ZZ-9'] });
    assert(sparse.some(l => l.startsWith('info: scope ZZ-9 matches no acceptance criterion; the goal has no done criteria')), 'a scope matching no acceptance criterion: an info line (LOW-1)', sparse.join('\n'));
    lines = applyEpicGoal({ ...base, sessionId: '' });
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
    const bead1 = readBeadFromSync(fx.kgDir, BEAD_REF)!;
    let r = run(fx, ['pr', 'new', 'bulk-export', '--bead', BEAD_REF, '--scope', 'AC-2,BR-1', '--branch', 'feat/bulk-export'], 'W3-NEW');
    const g = readGoal(fx.kgDir, 'W3-NEW');
    assert(r.status === 0 && r.out.includes(`goal: the session goal is now the Epic ${BEAD_REF} v1`), 'kg pr new: exit 0 and the goal line', r.out + r.err);
    assert(g?.origin?.kind === 'epic' && g.origin.packet === 'bulk-export' && g.done_criteria === 'AC-2 An export of up to 500 invoices completes and is audited.', 'the goal carries the packet and its scope', JSON.stringify(g));
    r = run(fx, ['pr', 'new', 'free', '--bead', 'upcozm-free001', '--branch', 'feat/free'], 'W3-FREE');
    assert(r.status === 0 && readGoal(fx.kgDir, 'W3-FREE')?.goal === 'Free text bead (upcozm-free001)' && !r.err.includes('approv'), 'kg pr new on any bead writes the goal: there is no approval to wait for', r.out + r.err);
    const p = run(fx, ['prime'], 'W3-NEW', JSON.stringify({ source: 'startup', session_id: 'W3-NEW' }));
    assert(p.out.includes(`Source: Epic ${BEAD_REF} v1 (content ${bead1.contentSha256.slice(0, 8)}), packet bulk-export`), "the next prime shows the Epic goal's source line", p.out.slice(0, 3000) + p.err);
  } finally { fx.cleanup(); }
}
// </parts-b-c-d>

rmSync(TMP, { recursive: true, force: true });
console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
