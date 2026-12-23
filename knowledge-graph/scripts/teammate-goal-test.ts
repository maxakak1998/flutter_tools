#!/usr/bin/env npx tsx

/**
 * Packet teammate-goal (dogfood items 38 to 42): a teammate sees whose goal it reads, closed-bead goal files are
 * swept at a bead close, a changed lead goal is one pointer line, a pane teammate's notes use only its own anchor,
 * and decision_record reports the anchor and the linked beads apart.
 *
 *   Part A: the BUILT dist/cli.js hooks on a temp project with a temp sessions folder (as scripts/goal-test.ts Part B):
 *           owner lines (R-1, E-3), full ids (R-2), pointer line and ledger (R-4, E-1, E-5), close sweep (R-3, E-4),
 *           guide skill text (R-7).
 *   Part B: a temp dist daemon (as scripts/actor-state-test.ts Part B): teammate anchor (R-5, E-2), decision fields (R-6).
 * Needs `npm run build`. Run: npx tsx scripts/teammate-goal-test.ts
 */

import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, rmSync, realpathSync } from 'fs';
import { tmpdir } from 'os';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { spawnSync } from 'child_process';
import * as gs from '../src/goal-store.js';
import { writeGoal, readGoal, goalHash, goalPlain, epicGoalKeptLine } from '../src/goal-store.js';
import { writeSession } from '../src/session-store.js';
import { startTempDaemon } from './fixtures/pr-daemon.js';
import { makePrProject } from './fixtures/pr-fixture.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const cliJs = join(REPO, 'dist', 'cli.js');
const tmp = (p: string) => realpathSync(mkdtempSync(join(tmpdir(), p)));

function makeProject(): string {
  const dir = tmp('kg-tmgoal-');
  mkdirSync(join(dir, '.knowledge-graph'), { recursive: true });
  writeFileSync(join(dir, '.knowledge-graph', 'config.json'), JSON.stringify({ project_id: 'tmgoal', project_name: 'tmgoal' }), 'utf-8');
  return dir;
}

function run(proj: string, args: string[], stdin: unknown, env: Record<string, string> = {}): { code: number; out: string } {
  const r = spawnSync(process.execPath, [cliJs, ...args], {
    input: typeof stdin === 'string' ? stdin : JSON.stringify(stdin), cwd: proj, encoding: 'utf-8',
    env: { ...process.env, KG_SESSIONS_DIR: join(proj, '.sessions'), CLAUDE_PROJECT_DIR: proj, TMPDIR: join(proj, '.tmp'), KG_PUSH_NO_DEADLINE: '1', KG_GOAL_BEAD_CHECK_MS: '0', ...env },
  });
  return { code: r.status ?? -1, out: r.stdout ?? '' };
}

/** additionalContext of the last hook JSON line on stdout, '' when none. */
function hookText(out: string): string {
  const line = out.trim().split('\n').filter((l) => l.startsWith('{')).pop();
  if (!line) return '';
  try { return JSON.parse(line).hookSpecificOutput?.additionalContext ?? ''; } catch { return ''; }
}

function writeTranscript(path: string, tokens: number): void {
  const usage = { input_tokens: tokens, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 10 };
  writeFileSync(path, [{ type: 'user', message: { role: 'user', content: 'hi' } }, { type: 'assistant', message: { role: 'assistant', content: [], usage } }].map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf-8');
}

function writeSyncBead(kgDir: string, ref: string, status: string): void {
  const dir = join(kgDir, 'sync', 'chunks');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `sync-${ref.replace(/\//g, '_')}.json`), JSON.stringify({
    attachment_refs: [], blocked_by: [], category: 'issue', content: ref, domain: 'tmgoal', entities: [], importance: 'medium',
    issue_priority: 'p2', issue_ref: ref, issue_status: status, keywords: ['goal', 'test'], layer: 'core-knowledge', lifecycle: 'active',
    source: '', summary: ref, sync_id: `sync-${ref}`, tags: [], version: 1, created_at: '2026-12-09T00:00:00.000Z', updated_at: '2026-12-09T00:00:00.000Z',
  }, null, 2), 'utf-8');
}

const envelope = (ok: boolean) => [{ type: 'text', text: JSON.stringify(ok ? { ok: true, data: {} } : { ok: false, error: { code: 'x', message: 'x' } }) }];
const archived = (kgDir: string, sid: string): string[] => {
  try { return readdirSync(join(kgDir, 'state', 'goals', '.archive')).filter((f) => f.startsWith(`${sid}-`)); } catch { return []; }
};

const LEAD = 'LEAD-0123456789-ABCDEF';
const TM = 'TM-0123456789-ABCDEF';

function partA(): void {
  console.error('\n📋 Part A: owner lines, full ids, pointer line, close sweep (built hooks)');
  if (!existsSync(cliJs)) { assert(false, 'dist/cli.js exists (run npm run build)'); return; }
  const proj = makeProject();
  const kgDir = join(proj, '.knowledge-graph');
  const ctl = makeProject(); // the same inputs with no teammate: the lead's text must not move
  const sh = (p: string, args: string[], stdin: unknown, env: Record<string, string> = {}) => run(p, args, stdin, env);
  try {
    for (const p of [proj, ctl]) { sh(p, ['session', 'set', LEAD, 'name=lead'], ''); writeGoal(join(p, '.knowledge-graph'), LEAD, { goal: 'ship the lead feature' }); }
    sh(proj, ['session', 'set', TM, `parent_id=${LEAD}`], '');
    const edit = (sid: string, p = proj) => hookText(sh(p, ['goal', 'pre-edit'], { session_id: sid, tool_input: { file_path: 'lib/x.dart' } }).out);
    const prime = (sid: string, p = proj, tp?: string) => hookText(sh(p, ['prime'], { source: 'startup', session_id: sid, ...(tp ? { transcript_path: tp } : {}) }).out);
    const ctx = (sid: string, p = proj, tp?: string, env: Record<string, string> = {}) => hookText(sh(p, ['context'], { prompt: 'ok', session_id: sid, ...(tp ? { transcript_path: tp } : {}) }, env).out);

    console.error('\n  R-1 / E-3: the owner line');
    const leadOwner = `Goal: the lead's goal (lead session ${LEAD})\n  ship the lead feature`;
    assert(prime(TM).includes(leadOwner), 'prime: a teammate with no goal of its own sees the lead goal labelled with the full lead id', prime(TM).slice(0, 300));
    assert(ctx(TM).includes(leadOwner), 'context: a due prompt prints the same owner line');
    assert(edit(TM).includes("Goal: (lead's) ship the lead feature"), "pre-edit: `(lead's) ` before the goal text", edit(TM));
    const leadPrime = prime(LEAD);
    assert(!leadPrime.includes('lead session') && leadPrime === prime(LEAD, ctl), 'the lead\'s prime is byte-identical to a run with no teammate', leadPrime.slice(0, 200));
    assert(!edit(LEAD).includes("(lead's)") && edit(LEAD) === edit(LEAD, ctl), 'the lead\'s pre-edit is byte-identical to a run with no teammate');
    assert(ctx(LEAD) === ctx(LEAD, ctl) && !ctx(LEAD).includes('lead session'), 'the lead\'s prompt block is byte-identical to a run with no teammate');
    writeGoal(kgDir, TM, { goal: 'build my own part' }, { kind: 'epic', packet: 'p' });
    const own = `Goal: your own goal (teammate session ${TM})\n  build my own part`;
    assert(prime(TM).includes(own), 'prime: a teammate with its own goal sees "your own goal (teammate session <full id>)"', prime(TM).slice(0, 300));
    assert(edit(TM).includes('Goal: (yours) build my own part'), 'pre-edit: `(yours) ` before its own goal', edit(TM));
    writeGoal(kgDir, TM, { goal: 'g'.repeat(400) }, { kind: 'epic', packet: 'p' });
    const long = edit(TM).split('\n').find((l) => l.startsWith('Goal:')) ?? '';
    assert(long.startsWith('Goal: (yours) ') && Buffer.byteLength(long, 'utf-8') <= gs.GOAL_LINE_MAX_BYTES && long.endsWith('…'), 'E-3: a long goal is cut at 160 bytes, the owner word stays', `${Buffer.byteLength(long, 'utf-8')} ${long}`);
    gs.archiveGoal(kgDir, TM, 'test');

    console.error('\n  R-2: the full id in the Epic goal lines');
    assert(gs.goalOwnerWords(TM) === `your own goal (teammate session ${TM})`, 'goalOwnerWords prints the full id', gs.goalOwnerWords(TM));
    const kept = epicGoalKeptLine({ goal: 'x', issue_ref: 'kgt-x', set_at: '', session_id: TM, origin: { kind: 'agent' } } as any, 'kgt-y', TM);
    assert(kept.startsWith(`Goal kept: your own goal (teammate session ${TM}) belongs to bead kgt-x.`), 'epicGoalKeptLine prints the full id', kept);
    assert(typeof (gs as any).goalOwnerLine === 'function' && (gs as any).goalOwnerLine('lead', LEAD) === `the lead's goal (lead session ${LEAD})` && (gs as any).goalOwnerLine('own', TM) === `your own goal (teammate session ${TM})`, 'goalOwnerLine(kind, id) gives both owner lines');

    console.error('\n  R-4 / E-1 / E-5: the pointer line');
    const tp = join(proj, 'tm-transcript.jsonl');
    const REFRESH = { KG_GOAL_REFRESH_TOKENS: '1000' };
    writeTranscript(tp, 1000);
    prime(TM, proj, tp); // ledger: lead goal, key LEAD, 1000 tokens
    writeGoal(kgDir, LEAD, { goal: 'ship the NEW lead feature', done_criteria: 'every test green', rules: 'rule one' });
    writeTranscript(tp, 1500);
    const ptr = ctx(TM, proj, tp, REFRESH);
    assert(ptr.includes(`Goal: the lead's goal changed (lead session ${LEAD}); kg goal get shows it`) && !ptr.includes('Done when') && !ptr.includes('Rules') && !ptr.includes('NEW lead feature') && ptr.trim().split('\n').length === 3, 'a changed lead goal, small growth: one pointer line, no goal text, no Rules', ptr);
    assert(ctx(TM, proj, tp, REFRESH) === '', 'the next prompt with no change prints nothing');
    writeGoal(kgDir, LEAD, { goal: 'ship the THIRD lead feature' });
    writeTranscript(tp, 1999); // the record keeps 1000: 999 < 1000
    assert(ctx(TM, proj, tp, REFRESH).includes("the lead's goal changed"), 'growth just under the refresh amount: pointer again');
    writeGoal(kgDir, LEAD, { goal: 'ship the FOURTH lead feature' });
    writeTranscript(tp, 2000); // counted from the last full showing (1000): 1000 >= 1000
    const grown = ctx(TM, proj, tp, REFRESH);
    assert(grown.includes(`Goal: the lead's goal (lead session ${LEAD})\n  ship the FOURTH lead feature`) && !grown.includes('changed'), 'growth of the refresh amount since the last full showing: the full goal with the owner line', grown);
    writeGoal(kgDir, LEAD, { goal: 'ship the FIFTH lead feature' });
    writeTranscript(tp, 900);
    assert(ctx(TM, proj, tp, REFRESH).includes('ship the FIFTH lead feature'), 'a smaller context: the full goal');
    writeGoal(kgDir, LEAD, { goal: 'ship the SIXTH lead feature' });
    writeTranscript(tp, 950);
    assert(ctx(TM, proj, tp, { ...REFRESH, KG_GOAL_EVERY_TURN: '1' }).includes('ship the SIXTH lead feature'), 'KG_GOAL_EVERY_TURN=1 keeps printing the full goal');
    // the lead's own session and a teammate's own goal change: the full goal as today
    const lp = join(proj, 'lead-transcript.jsonl');
    writeTranscript(lp, 1000);
    prime(LEAD, proj, lp);
    writeGoal(kgDir, LEAD, { goal: 'ship the SEVENTH lead feature' });
    writeTranscript(lp, 1100);
    const leadCtx = ctx(LEAD, proj, lp, REFRESH);
    assert(leadCtx.includes('ship the SEVENTH lead feature') && !leadCtx.includes('changed'), 'the lead\'s own goal change prints the full goal, no pointer', leadCtx);
    writeGoal(kgDir, TM, { goal: 'my first own goal' }, { kind: 'epic', packet: 'p' });
    writeTranscript(tp, 1000);
    prime(TM, proj, tp);
    writeGoal(kgDir, TM, { goal: 'my second own goal' }, { kind: 'epic', packet: 'p' });
    writeTranscript(tp, 1100);
    const ownCtx = ctx(TM, proj, tp, REFRESH);
    assert(ownCtx.includes(`your own goal (teammate session ${TM})`) && ownCtx.includes('my second own goal') && !ownCtx.includes('changed'), 'a teammate\'s own goal change prints the full goal, no pointer', ownCtx);
    // E-1: the own goal ended, the teammate reads the lead's again: the ledger key differs
    gs.archiveGoal(kgDir, TM, 'bead closed');
    writeGoal(kgDir, LEAD, { goal: 'ship the EIGHTH lead feature' });
    writeTranscript(tp, 1200);
    const e1 = ctx(TM, proj, tp, REFRESH);
    assert(e1.includes(`Goal: the lead's goal (lead session ${LEAD})`) && e1.includes('EIGHTH') && !e1.includes('changed'), 'E-1: after its own goal ended, the next due prompt prints the full lead goal with the owner line', e1);
    // E-5: a ledger written by the old code (no key) with another hash: the full goal, not the pointer
    mkdirSync(join(kgDir, 'state', 'goals', '.injected'), { recursive: true });
    writeFileSync(join(kgDir, 'state', 'goals', '.injected', `${TM}.json`), JSON.stringify({ hash: 'oldhash0oldhash0', ctx_tokens: 1000, ts: new Date().toISOString() }), 'utf-8');
    writeTranscript(tp, 1100);
    const e5 = ctx(TM, proj, tp, REFRESH);
    assert(e5.includes('EIGHTH') && !e5.includes('changed'), 'E-5: a ledger record with no key reads as another key: the full goal once', e5);
    assert(JSON.parse(readFileSync(join(kgDir, 'state', 'goals', '.injected', `${TM}.json`), 'utf-8')).key === LEAD, 'the ledger record now carries the goal key');

    console.error('\n  R-3 / E-4: the sweep at a bead close');
    const sweepProj = makeProject();
    const sk = join(sweepProj, '.knowledge-graph');
    try {
      sh(sweepProj, ['session', 'set', LEAD, 'name=lead'], '');
      writeSyncBead(sk, 'kgt-just-closed', 'open'); // the sync file still says open: the closed ref is the hook's fact
      writeSyncBead(sk, 'kgt-sync-closed', 'closed');
      writeSyncBead(sk, 'kgt-open', 'open');
      writeSyncBead(sk, 'kgt-old-closed', 'closed');
      writeSyncBead(sk, 'kgt-epic', 'open');
      writeGoal(sk, 'TM-JUST', { goal: 'a', issue_ref: 'kgt-just-closed' });
      writeGoal(sk, 'TM-SYNC', { goal: 'b', issue_ref: 'kgt-sync-closed' });
      writeGoal(sk, 'TM-OPEN', { goal: 'c', issue_ref: 'kgt-open' });
      writeGoal(sk, 'TM-MISSING', { goal: 'd', issue_ref: 'kgt-not-in-sync' });
      writeGoal(sk, 'TM-NOREF', { goal: 'e' });
      writeGoal(sk, 'TM-EPIC', { goal: 'f', issue_ref: 'kgt-epic' });
      writeGoal(sk, LEAD, { goal: 'lead own old bead', issue_ref: 'kgt-old-closed' });
      writeFileSync(join(sk, 'state', 'goals', 'TM-BROKEN.json'), '{not json', 'utf-8');
      // a step bead of the open Epic closes: the Epic's goal stays
      let r = sh(sweepProj, ['goal', 'on-close'], { session_id: LEAD, tool_input: { issue_ref: 'kgt-epic/pkt/T-1.1' }, tool_response: envelope(true) }, { KG_GOAL_BEAD_CHECK_MS: '0' });
      assert(r.code === 0 && readGoal(sk, 'TM-EPIC')?.goal === 'f', 'closing a step bead leaves a goal of the still open Epic in place', r.out);
      r = sh(sweepProj, ['goal', 'on-close'], { session_id: LEAD, tool_input: { issue_ref: 'kgt-just-closed' }, tool_response: envelope(true) });
      assert(r.code === 0, 'the close hook exits 0 with an unreadable goal file among the others');
      assert(readGoal(sk, 'TM-JUST') === null && archived(sk, 'TM-JUST').length === 1, 'the goal of the closed bead is archived');
      assert(readGoal(sk, 'TM-SYNC') === null && archived(sk, 'TM-SYNC').length === 1, 'a teammate goal of a bead the sync folder says is closed is archived');
      assert(readGoal(sk, LEAD) === null && archived(sk, LEAD).length === 1, 'the closer\'s own goal of another closed bead is archived too');
      assert(readGoal(sk, 'TM-OPEN')?.goal === 'c' && readGoal(sk, 'TM-MISSING')?.goal === 'd' && readGoal(sk, 'TM-NOREF')?.goal === 'e' && readGoal(sk, 'TM-EPIC')?.goal === 'f', 'goals of open beads, of beads missing from the sync folder and with no issue_ref stay');
      const arch = join(sk, 'state', 'goals', '.archive');
      const reason = (existsSync(arch) ? readdirSync(arch) : []).map((f) => JSON.parse(readFileSync(join(arch, f), 'utf-8'))).find((a) => a.session_id === 'TM-SYNC');
      assert(reason?.end_reason === 'bead kgt-sync-closed closed', 'the archive reason names the goal\'s own bead', JSON.stringify(reason));
      assert(r.out.trim() === '' || !r.out.includes('TM-'), 'the sweep prints nothing of its own', r.out);
    } finally { rmSync(sweepProj, { recursive: true, force: true }); }
    // an archive that cannot be written (the same skip as a goal file already gone): the hook still exits 0 and the goal stays
    const stuck = makeProject();
    const stk = join(stuck, '.knowledge-graph');
    try {
      writeSyncBead(stk, 'kgt-s', 'closed');
      writeGoal(stk, 'TM-S', { goal: 's', issue_ref: 'kgt-s' });
      mkdirSync(join(stk, 'state', 'goals'), { recursive: true });
      writeFileSync(join(stk, 'state', 'goals', '.archive'), 'not a folder', 'utf-8');
      const sr = sh(stuck, ['goal', 'on-close'], { session_id: LEAD, tool_input: { issue_ref: 'kgt-s' }, tool_response: envelope(true) });
      assert(sr.code === 0 && readGoal(stk, 'TM-S')?.goal === 's', 'an archive that fails is skipped without an error (the goal file stays)', sr.out);
    } finally { rmSync(stuck, { recursive: true, force: true }); }
    // E-4: the sync folder cannot be read: only the closed bead's goals go
    const noSync = makeProject();
    const nk = join(noSync, '.knowledge-graph');
    try {
      writeGoal(nk, 'TM-X', { goal: 'x', issue_ref: 'kgt-b' });
      writeGoal(nk, 'TM-Y', { goal: 'y', issue_ref: 'kgt-other' });
      sh(noSync, ['goal', 'on-close'], { session_id: LEAD, tool_input: { issue_ref: 'kgt-b' }, tool_response: envelope(true) });
      assert(readGoal(nk, 'TM-X') === null && readGoal(nk, 'TM-Y')?.goal === 'y', 'E-4: with no readable sync folder only the closed bead\'s goals are archived');
    } finally { rmSync(noSync, { recursive: true, force: true }); }

    console.error('\n  R-7: the guide skill');
    const guide = readFileSync(join(REPO, 'skills', 'knowledge-graph-guide', 'SKILL.md'), 'utf-8');
    const line = guide.split('\n').find((l) => l.includes('decision_record') && l.includes('anchored_issue')) ?? '';
    assert(line.includes('linked_issues') && /session'?s anchor/.test(line), 'the guide says decision_record returns the session\'s anchor and linked_issues', line);
  } finally {
    rmSync(proj, { recursive: true, force: true });
    rmSync(ctl, { recursive: true, force: true });
  }
}

async function partB(): Promise<void> {
  console.error('\n📋 Part B: teammate anchor and decision fields (temp daemon)');
  if (!existsSync(cliJs)) { assert(false, 'dist/cli.js exists (run npm run build)'); return; }
  const fx = makePrProject({ prefix: 'kg-tmgoal-d-' });
  const sessions = join(fx.root, '..', 'sessions');
  mkdirSync(sessions, { recursive: true });
  process.env.KG_SESSIONS_DIR = sessions;
  const d = await startTempDaemon(fx.root);
  const call = (method: string, actor: string, params: Record<string, unknown> = {}) =>
    d.rpc(method, { session_id: 'L', root_session_id: 'L', actor_id: actor, client_session_id: actor, ...params }) as Promise<any>;
  const meta = (s: string) => ({ summary: s, keywords: ['tmgoal'], domain: 'tmgoal-test', category: 'fact', importance: 'low' });
  const life = (s: string) => ({ ...meta(s), tags: ['life:gotcha'] });
  const dec = (n: number, extra: Record<string, unknown> = {}) => ({ content: `Teammate goal decision ${n} about settlement windows and odds.`, summary: `tmgoal decision ${n}`, domain: 'tmgoal-test', keywords: ['tmgoal', `n${n}`], work: ['none'], ...extra });
  const NOANCHOR = /No current_issue anchor set/;
  try {
    const mk = async (t: string) => (await d.rpc('issue_create', { title: t }) as { issue_ref: string }).issue_ref;
    const b1 = await mk('Lead feature one'); const b2 = await mk('Work bead two'); const b3 = await mk('Teammate task three');
    writeSession({ id: 'L' });
    writeSession({ id: 'T', parent_id: 'L' });
    await call('state_set_context', 'L', { focus: 'lead work', current_issue: b1 });

    console.error('\n  R-5 / E-2: a pane teammate that never anchored');
    let r = await call('life_store', 'T', { content: 'A teammate learning about settlement windows one.', metadata: life('tm learning 1') });
    const lifeId1: string = r.id;
    assert(!r.anchored_issue && (r.warnings as string[]).some((w) => NOANCHOR.test(w)), 'life_store: anchored_issue null, the no-anchor warning, no link to the lead\'s b1', JSON.stringify([r.anchored_issue, r.warnings]));
    r = await call('knowledge_store', 'T', { content: 'A teammate fact about settlement windows two.', metadata: meta('tm fact 1') });
    const factId1: string = r.id;
    assert(!r.anchored_issue && (r.warnings as string[]).some((w) => NOANCHOR.test(w)), 'knowledge_store: the same', JSON.stringify([r.anchored_issue, r.warnings]));
    r = await call('decision_record', 'T', dec(1));
    const decId1: string = r.id;
    assert(!r.anchored_issue && (r.warnings as string[]).some((w) => NOANCHOR.test(w)), 'decision_record (work none): the same', JSON.stringify([r.anchored_issue, r.warnings]));
    r = await call('decision_record', 'T', dec(2, { agent_id: 'X' }));
    assert(!r.anchored_issue, 'a call with actor T for a subagent inside the teammate joins no bead before T anchors', String(r.anchored_issue));
    const shown1 = await call('issue_show', 'L', { issue_ref: b1, no_packet_reason: 'test' });
    const ids1 = ((shown1.linked ?? []) as Array<{ id: string }>).map((l) => l.id);
    assert(!ids1.includes(r.id) && !ids1.some((id) => id === lifeId1 || id === factId1 || id === decId1), 'no edge from the never-anchored teammate\'s three notes to the lead\'s b1', JSON.stringify(ids1));
    // a subagent of the lead that never anchored still falls back to b1
    r = await call('life_store', 'L/S', { content: 'A lead subagent learning about settlement windows three.', metadata: life('lead sub learning') });
    assert(r.anchored_issue === b1, 'a subagent of the lead that never anchored still joins b1', String(r.anchored_issue));
    // the read kg prime makes for a never-anchored teammate still gets the lead's anchor
    const ctx = await call('state_get_context', 'T', { session_id: 'T', limit: 200 });
    const anchorOf = ((ctx.trail ?? []) as any[]).flatMap((e) => (e.refs ?? []) as string[]).find((x) => x.startsWith('current_issue:'));
    assert(ctx.latest?.focus === 'lead work' && anchorOf === `current_issue:${b1}`, 'state_get_context by the never-anchored teammate still returns the lead\'s anchor (prime keeps the fallback)', JSON.stringify(ctx).slice(0, 300));
    // E-2: a /clear successor of the teammate has a new id and no anchor
    writeSession({ id: 'T2', parent_id: 'L' });
    r = await call('life_store', 'T2', { content: 'A teammate successor learning about settlement windows four.', metadata: life('tm successor learning') });
    assert(!r.anchored_issue && (r.warnings as string[]).some((w) => NOANCHOR.test(w)), 'E-2: the /clear successor has no anchor until it anchors again', JSON.stringify([r.anchored_issue, r.warnings]));
    // after T anchors b3 the notes join b3
    await call('state_set_context', 'T', { focus: 'teammate work', current_issue: b3 });
    r = await call('life_store', 'T', { content: 'A teammate learning about settlement windows five.', metadata: life('tm learning 2') });
    assert(r.anchored_issue === b3, 'after T anchors b3, life_store joins b3', String(r.anchored_issue));
    r = await call('knowledge_store', 'T', { content: 'A teammate fact about settlement windows six.', metadata: meta('tm fact 2') });
    assert(r.anchored_issue === b3, 'after T anchors b3, knowledge_store joins b3', String(r.anchored_issue));
    const shown3 = await call('issue_show', 'L', { issue_ref: b3, no_packet_reason: 'test' });
    assert(((shown3.linked ?? []) as Array<{ id: string }>).some((l) => l.id === r.id), 'the edge check is not vacuous: the anchored note is listed under b3', JSON.stringify(shown3.linked ?? []).slice(0, 200));
    r = await call('decision_record', 'T', dec(3, { agent_id: 'X' }));
    assert(r.anchored_issue === b3, 'a call with actor T for a subagent inside the teammate joins b3 after T anchors', String(r.anchored_issue));

    console.error('\n  R-6: decision_record anchored_issue and linked_issues');
    await call('state_set_context', 'L', { focus: 'lead work', current_issue: b1 });
    r = await call('decision_record', 'L', dec(4, { work: [b2] }));
    assert(r.anchored_issue === b1 && JSON.stringify(r.linked_issues) === JSON.stringify([b2]), 'anchor A, work [B]: anchored_issue A, linked_issues [B]', JSON.stringify([r.anchored_issue, r.linked_issues]));
    r = await call('decision_record', 'L', dec(5, { work: [], open_bead: { title: 'A bead opened by the decision' } }));
    assert(r.anchored_issue === b1 && typeof r.opened_bead === 'string' && JSON.stringify(r.linked_issues) === JSON.stringify([r.opened_bead]), 'open_bead: anchored_issue A, linked_issues and opened_bead name the new bead', JSON.stringify([r.anchored_issue, r.linked_issues, r.opened_bead]));
    r = await call('decision_record', 'L', dec(6));
    assert(r.anchored_issue === b1 && JSON.stringify(r.linked_issues) === JSON.stringify([b1]), 'work none: anchored_issue A, linked_issues [A]', JSON.stringify([r.anchored_issue, r.linked_issues]));
    await call('state_set_context', 'L/N', { focus: 'sub', current_issue: '' });
    r = await call('decision_record', 'L/N', dec(8, { work: [b2] }));
    assert(r.anchored_issue === null && JSON.stringify(r.linked_issues) === JSON.stringify([b2]) && (r.warnings as string[]).some((w) => NOANCHOR.test(w)), 'no anchor, work [B]: anchored_issue null, linked_issues [B], the no-anchor line', JSON.stringify([r.anchored_issue, r.linked_issues, r.warnings]));
  } finally {
    await d.stop();
    fx.cleanup();
  }
}

console.error('=== teammate-goal-test ===');
partA();
await partB();
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
