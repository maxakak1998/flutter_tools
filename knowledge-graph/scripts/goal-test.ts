#!/usr/bin/env npx tsx

/**
 * Goal test — per-session anti-drift north star.
 *
 * Part A (pure): goal-store read/write/delete/list/format/normalize + session
 *   isolation. Runs against SOURCE via tsx, no daemon, no Ollama.
 * Part B (integration): spawns the BUILT `dist/cli.js` goal hooks + injectors
 *   with synthetic hook stdin (no daemon) and asserts the file/injection
 *   behavior — the exact plumbing Claude Code drives:
 *     - `kg goal bind`      (PostToolUse) writes goals/<session>.json
 *     - `kg goal pre-edit`  (PreToolUse Edit/Write) injects goal + anti-drift
 *     - `kg context`        (UserPromptSubmit) injects the goal when the injection
 *                           ledger says so (first time, goal changed, context
 *                           shrank / grew >= refresh, size unknown)
 *     - `kg prime` clear    keeps the root's goal (goals follow the /clear chain)
 *   Run `npm run build` first (Part B runs against dist/).
 */

import { isAbsolute, join, relative } from 'path';
import { fileURLToPath } from 'url';
import { makeDaemonCaller } from './fixtures/daemon-call-diag.js';
import { tempDir } from './fixtures/test-cleanup.js';
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  existsSync,
  rmSync,
  readdirSync,
  readFileSync,
  utimesSync,
  realpathSync,
  chmodSync,
  appendFileSync,
} from 'fs';
import { randomUUID } from 'crypto';
import { execFileSync, spawnSync } from 'child_process';
import { startFakeOllama } from './fake-ollama.js';
import { hookBlock } from '../src/hook-block.js';
import { readPersonPrompts, PERSON_RULE_LINE, PERSON_RULE_LINE_NO_GOAL } from '../src/pr/person-prompt.js';
import {
  normalizeGoalInput,
  writeGoal,
  readGoal,
  archiveGoal,
  takeLastEnding,
  goalSourceLine,
  goalAgeText,
  noGoalOffer,
  goalItems,
  goalPlain,
  goalMismatchLine,
  originForCliSet,
  readBeadsFromSync,
  endGoalIfBeadGone,
  beadCheckDue,
  GOAL_NOT_CHANGED_LINE,
  GOAL_NOT_CHANGED_CHECK,
  listGoalSessions,
  goalFilePath,
  shouldInjectGoal,
  lastContextTokens,
  decideEpicGoal,
  type GoalRecord,
} from '../src/goal-store.js';
import { handleGoalSet, handleGoalClear } from '../src/tools/goal.js';
import { PUSH_BUDGET_MS } from '../src/consult-push.js';
import { gitBin } from '../src/git-bin.js';
import { writeExe } from './fixtures/exe.js';
import { HOOK_KILL_MS, clockLine, judgeClock, preloadEnv, readClock, readTimeline, timelineEnv, type TimelineEvent } from './fixtures/hook-clock.js';

let passed = 0;
let failed = 0;

function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) {
    console.error(`  ✅ ${name}`);
    passed++;
  } else {
    console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`);
    failed++;
  }
}

const repoRoot = join(fileURLToPath(import.meta.url), '..', '..');
const cliJs = join(repoRoot, 'dist', 'cli.js');

function makeTempKgDir(): string {
  // A bare kgDir for Part A (goal-store operates on a kgDir directly).
  const base = tempDir('kg-goal-store-');
  return join(base, '.knowledge-graph');
}

function makeTempProject(): string {
  // A full project dir with .knowledge-graph/config.json for Part B (the CLI
  // discovers the project from cwd, exactly like the real hooks).
  const dir = tempDir('kg-goal-proj-');
  mkdirSync(join(dir, '.knowledge-graph'), { recursive: true });
  writeFileSync(
    join(dir, '.knowledge-graph', 'config.json'),
    JSON.stringify({ project_id: 'goal-test', project_name: 'goal-test' }),
    'utf-8',
  );
  return dir;
}

/** Write one bead's sync file the way the exporter does (pretty JSON, issue_ref + issue_status + summary). */
function writeSyncBead(kgDir: string, ref: string, status: string, title: string): void {
  const dir = join(kgDir, 'sync', 'chunks');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `sync-${ref.replace(/\//g, '_')}.json`), JSON.stringify({
    attachment_refs: [], blocked_by: [], category: 'issue', content: title, domain: 'goal-test',
    entities: [], importance: 'medium', issue_priority: 'p2', issue_ref: ref, issue_status: status,
    keywords: ['goal', 'test'], layer: 'core-knowledge', lifecycle: 'active', source: '', summary: title,
    sync_id: `sync-${ref}`, tags: [], version: 1,
    created_at: '2026-12-09T00:00:00.000Z', updated_at: '2026-12-09T00:00:00.000Z',
  }, null, 2), 'utf-8');
}

/** Files under <kgDir>/state/goals/.archive for one session (sorted). */
function archivesOf(kgDir: string, sid: string): string[] {
  try { return readdirSync(join(kgDir, 'state', 'goals', '.archive')).filter((f) => f.startsWith(`${sid}-`)).sort(); }
  catch { return []; }
}

/** Run a cli.js hook command with JSON on stdin; return stdout. Never throws on exit 0. */
function runCli(args: string[], stdin: string, cwd: string, env: Record<string, string> = {}): string {
  return execFileSync(process.execPath, [cliJs, ...args], {
    input: stdin,
    cwd,
    encoding: 'utf-8',
    // Never touch the real ~/.knowledge-graph/sessions/ (prime/clear registers sessions).
    // TMPDIR inside the test's own folder: the hook's marks folder (claude-kg-hooks-<uid>) is then removed with it, never left in the machine's temp folder
    env: { ...process.env, KG_SESSIONS_DIR: join(cwd, '.sessions'), TMPDIR: join(cwd, '.tmp'), ...env },
  });
}

/** Write a one-request transcript whose last request carried the given token counts. */
/** Like runCli but never throws: { code, out, err }. */
function runCliRaw(args: string[], stdin: string, cwd: string, env: Record<string, string> = {}): { code: number; out: string; err: string } {
  const r = spawnSync(process.execPath, [cliJs, ...args], {
    input: stdin, cwd, encoding: 'utf-8',
    // KG_PUSH_NO_DEADLINE: the cases through runCliRaw judge content, not the 2000 ms promise: no deadline (Part N2's noteRun keeps the real budget)
    env: { ...process.env, KG_SESSIONS_DIR: join(cwd, '.sessions'), CLAUDE_PROJECT_DIR: cwd, TMPDIR: join(cwd, '.tmp'), KG_PUSH_NO_DEADLINE: '1', ...env },
  });
  return { code: r.status ?? -1, out: r.stdout ?? '', err: r.stderr ?? '' };
}

/** The block a hook prints: opening line, the given lines, closing line. */
function blk(name: string, ...lines: string[]): string {
  return [`<kg hook="${name}">`, ...lines, '</kg>'].join('\n');
}

/** additionalContext of the last hook JSON line on stdout, '' when none. */
function hookText(out: string): string {
  const line = out.trim().split('\n').filter((l) => l.startsWith('{')).pop();
  if (!line) return '';
  try { return JSON.parse(line).hookSpecificOutput?.additionalContext ?? ''; } catch { return ''; }
}

/**
 * hookText without the `KG push:` lines. Those cases judge the step line or the no-packet nudge, not the KG block: whether
 * a relative path counts as inside the project (the push block is added only then) depends on the machine (a macOS temp
 * dir is a symlink, so a relative path resolved against the cwd lands outside the project there), and a PATH without git
 * gives `KG push: git failed` only where git is really absent from the default path too.
 */
function ownText(out: string): string {
  const keep: string[] = [];
  let inPush = false;
  for (const l of hookText(out).split('\n')) {
    if (l.startsWith('Push:')) { inPush = true; continue; }
    if (inPush && l.startsWith('  ')) continue;
    inPush = false;
    keep.push(l);
  }
  return keep.length <= 2 ? '' : keep.join('\n');
}

/** An MCP tool_response holding the KG envelope, as Claude Code passes it to PostToolUse. */
function envelope(ok: boolean, data: unknown = null): unknown {
  return [{ type: 'text', text: JSON.stringify(ok ? { ok: true, data } : { ok: false, error: { code: 'not_found', message: 'x' } }) }];
}

function writeTranscript(path: string, input: number, cacheRead: number, cacheWrite: number): void {
  const usage = { input_tokens: input, cache_read_input_tokens: cacheRead, cache_creation_input_tokens: cacheWrite, output_tokens: 10 };
  const rows = [
    { type: 'user', message: { role: 'user', content: 'hi' } },
    { type: 'assistant', message: { role: 'assistant', content: [], usage } },
  ];
  writeFileSync(path, rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf-8');
}

// ============================================================
// Part A — pure goal-store
// ============================================================
function partA(): void {
  console.error('\nPart A — goal-store (pure)');
  const kgDir = makeTempKgDir();

  // normalize: trim + require non-empty + cap
  const norm = normalizeGoalInput({ goal: '  ship csv export  ', done_criteria: ' streaming ' });
  assert(norm.goal === 'ship csv export', 'normalize trims goal');
  assert(norm.done_criteria === 'streaming', 'normalize trims done_criteria');
  assert(normalizeGoalInput({ goal: 'x'.repeat(500) }).goal.length === 500, 'normalize does NOT cap goal length (no limit)');
  let threw = false;
  try { normalizeGoalInput({ goal: '   ' }); } catch { threw = true; }
  assert(threw, 'normalize throws on empty goal');

  // write + read round-trip
  const rec = writeGoal(kgDir, 'S1', { goal: 'goal one', done_criteria: 'tests pass', non_goals: 'no UI' });
  assert(existsSync(goalFilePath(kgDir, 'S1')), 'writeGoal creates the file');
  const read = readGoal(kgDir, 'S1');
  assert(read?.goal === 'goal one', 'readGoal returns the goal');
  assert(read?.done_criteria === 'tests pass' && read?.non_goals === 'no UI', 'readGoal returns optional fields');
  assert(read?.session_id === 'S1' && !!read?.set_at, 'readGoal returns session_id + set_at');
  assert(rec.session_id === 'S1', 'writeGoal returns the record');

  // overwrite — latest wins
  writeGoal(kgDir, 'S1', { goal: 'goal one v2' });
  assert(readGoal(kgDir, 'S1')?.goal === 'goal one v2', 'writeGoal overwrites (latest wins)');
  assert(readGoal(kgDir, 'S1')?.done_criteria === undefined, 'overwrite drops old optional fields');

  // isolation between two sessions
  writeGoal(kgDir, 'S2', { goal: 'goal two' });
  assert(readGoal(kgDir, 'S1')?.goal === 'goal one v2', 'S1 unaffected by S2 write');
  assert(readGoal(kgDir, 'S2')?.goal === 'goal two', 'S2 has its own goal');
  assert(listGoalSessions(kgDir).sort().join(',') === 'S1,S2', 'listGoalSessions lists both');

  // missing / malformed
  assert(readGoal(kgDir, 'S3') === null, 'readGoal returns null for missing session');
  writeFileSync(goalFilePath(kgDir, 'S4'), 'not json', 'utf-8');
  assert(readGoal(kgDir, 'S4') === null, 'readGoal returns null for malformed file');

  // path-traversal defense
  assert(readGoal(kgDir, '../../etc/passwd') === null, 'readGoal sanitizes session id');

  // archive (spec 5.3: a goal never just disappears)
  const ended = archiveGoal(kgDir, 'S1', 'done');
  assert(ended?.end_reason === 'done' && !!ended?.ended_at, 'archiveGoal returns the record with end_reason + ended_at');
  assert(readGoal(kgDir, 'S1') === null, 'an archived goal reads back null');
  assert(archivesOf(kgDir, 'S1').length >= 1, 'archiveGoal writes .archive/S1-<time>.json');
  assert(archiveGoal(kgDir, 'S1', 'again') === null, 'archiveGoal on a missing goal returns null');

  // format block
  const block = hookBlock('goal', goalItems({ goal: 'do X', done_criteria: 'green', non_goals: 'not Y', rules: 'be kind', session_id: 'S', set_at: 't' }));
  assert(block.includes('Goal: do X') && block.includes('Done when: green') && block.includes('Not in scope: not Y') && block.includes('Rules: be kind'), 'goalItems render all fields');
  assert(!block.includes('CHECK BEFORE PROCEEDING') && !block.includes('SESSION GOAL'), 'no anti-drift warning and no old heading');

  // injection decision (pure)
  const prev = { hash: 'h1', ctx_tokens: 50_000, ts: 't' };
  assert(shouldInjectGoal(null, 'h1', 50_000) === true, 'shouldInjectGoal: no ledger entry → inject');
  assert(shouldInjectGoal(prev, 'h2', 50_000) === true, 'shouldInjectGoal: goal changed → inject');
  assert(shouldInjectGoal(prev, 'h1', null) === true, 'shouldInjectGoal: size unknown → inject (fail-open)');
  assert(shouldInjectGoal(prev, 'h1', 40_000) === true, 'shouldInjectGoal: context shrank → inject');
  assert(shouldInjectGoal(prev, 'h1', 149_999) === false, 'shouldInjectGoal: grew < 100k → skip');
  assert(shouldInjectGoal(prev, 'h1', 150_000) === true, 'shouldInjectGoal: grew >= 100k → inject');
  assert(shouldInjectGoal(prev, 'h1', 60_000, 10_000) === true, 'shouldInjectGoal: custom refresh threshold');

  // context size from a transcript
  const tr = join(kgDir, '..', 't.jsonl');
  assert(lastContextTokens(undefined) === null, 'lastContextTokens: no path → null');
  assert(lastContextTokens(tr) === 0, 'lastContextTokens: missing file → 0 (fresh session)');
  writeTranscript(tr, 1000, 20_000, 300);
  assert(lastContextTokens(tr) === 21_300, 'lastContextTokens: sums input + cache read + cache write of the last request');

  // ---- W1: origin (WT-2), issue_ref, replace archives, last ending, lines, sync read, throttle ----
  writeFileSync(goalFilePath(kgDir, 'OLD'), JSON.stringify({ goal: 'legacy', session_id: 'OLD', set_at: 't' }), 'utf-8');
  assert(readGoal(kgDir, 'OLD')?.origin?.kind === 'agent', 'WT-2: a goal file without origin reads as origin agent');
  const w = writeGoal(kgDir, 'W1', { goal: 'g1', issue_ref: ' kgt-1 ' });
  assert(w.origin?.kind === 'agent' && w.issue_ref === 'kgt-1', 'writeGoal defaults origin agent and trims issue_ref');
  assert(writeGoal(kgDir, 'W2', { goal: 'g' }, { kind: 'manual' }).origin?.kind === 'manual', 'writeGoal keeps the origin it is given');
  writeGoal(kgDir, 'W1', { goal: 'g1 v2' });
  const w1Arch = archivesOf(kgDir, 'W1').map((f) => JSON.parse(readFileSync(join(kgDir, 'state', 'goals', '.archive', f), 'utf-8')));
  assert(w1Arch.some((a) => a.goal === 'g1' && a.end_reason === 'replaced'), 'a new goal archives the old one as replaced');
  let threw2 = false;
  try { writeGoal(kgDir, 'W1', { goal: '  ' }); } catch { threw2 = true; }
  assert(threw2 && readGoal(kgDir, 'W1')?.goal === 'g1 v2', 'an invalid goal neither writes nor archives the current one');
  assert(takeLastEnding(kgDir, 'W1') === null, "takeLastEnding ignores 'replaced'");
  archiveGoal(kgDir, 'W1', 'bead kgt-1 closed');
  assert(takeLastEnding(kgDir, 'W1')?.end_reason === 'bead kgt-1 closed', 'takeLastEnding returns the newest ending');
  assert(takeLastEnding(kgDir, 'W1') === null, 'takeLastEnding says an ending only once');

  // source line comes from origin, never from the goal text
  const base = { goal: 'Source: typed at a terminal (kg goal set)', session_id: 'S', set_at: '2026-12-06T00:00:00.000Z' };
  assert(hookBlock('goal', goalItems(base)).includes('Source: set by agent, unverified (goal_set)'), 'WT-2: no origin renders "set by agent, unverified"');
  assert(goalSourceLine({ ...base, origin: { kind: 'manual' } }) === 'Source: typed at a terminal (kg goal set)', 'manual source line');
  assert(goalSourceLine({ ...base, issue_ref: 'upcozm-a3f9k2x', origin: { kind: 'epic', bead_version: 4, content_sha256: '1a2b3c4d5e6f', packet: 'fix-1' } })
    === 'Source: Epic upcozm-a3f9k2x v4 (content 1a2b3c4d), packet fix-1', 'epic source line');
  assert(goalSourceLine({ ...base, issue_ref: 'upcozm-a3f9k2x', origin: { kind: 'epic', bead_version: 4, approved_by: 'Kiet', approved_at: '2026-12-09T03:10:00Z', content_sha256: '1a2b3c4d5e6f' } as any })
    === 'Source: Epic upcozm-a3f9k2x v4 (content 1a2b3c4d)', 'an old goal file with approved_by/approved_at still parses; the fields are ignored');
  const now = Date.parse('2026-12-09T00:00:00.000Z');
  assert(hookBlock('goal', goalItems(base, now)).includes('Source: set by agent, unverified (goal_set); set 3 days ago'), 'the age follows the source line when now is given');
  assert(!hookBlock('goal', goalItems(base)).includes(' ago'), 'no age without now (keeps the kg context hash stable)');
  assert(goalAgeText('2026-12-09T00:00:00.000Z', now + 30_000) === 'set just now', 'age: under a minute');
  assert(goalAgeText('2026-12-09T00:00:00.000Z', now + 5 * 60_000) === 'set 5 minutes ago', 'age: minutes');
  assert(goalAgeText('2026-12-09T00:00:00.000Z', now + 60 * 60_000) === 'set 1 hour ago', 'age: one hour');

  // the lines the hooks print
  assert(noGoalOffer('kgt-a', 'Deliver "x"') === 'no session goal\nOne bead: goal_set {goal: "Deliver \\"x\\" (kgt-a)", issue_ref: "kgt-a"}\nSeveral beads: goal_set {goal, rules} without issue_ref', 'no-goal offer: two kinds of goal, title JSON-quoted');
  assert(noGoalOffer('kgt-a').includes('goal: "<title of kgt-a> (kgt-a)"') && noGoalOffer() === 'no session goal: goal_set {goal, rules}', 'no-goal offer without a title or a bead');
  assert(goalMismatchLine('kgt-x', 'kgt-y') === 'the goal belongs to bead kgt-x, you anchored kgt-y: goal_clear, or goal_set for kgt-y', 'mismatch line (anchor hook)');
  assert(goalMismatchLine('kgt-x', 'kgt-y', 'prime').includes('state_set_context {current_issue: "kgt-x"}'), 'mismatch line (prime) names the restore call');
  assert(GOAL_NOT_CHANGED_LINE === 'Goal not changed: the session goal belongs to the lead session; ask the lead to call goal_set or goal_clear.', 'refusal line text');
  assert(originForCliSet(true).kind === 'manual' && originForCliSet(false).kind === 'agent' && originForCliSet(undefined).kind === 'agent', 'WT-2: manual only with a TTY on stdin');

  // bead status from the sync folder (no daemon)
  assert(readBeadsFromSync(kgDir, ['kgt-1']) === null, 'no sync/chunks folder -> null (status unknown)');
  writeSyncBead(kgDir, 'kgt-open', 'open', 'Open bead');
  writeSyncBead(kgDir, 'kgt-shut', 'closed', 'Shut bead');
  writeFileSync(join(kgDir, 'sync', 'chunks', 'other.json'), JSON.stringify({ content: 'mentions kgt-gone in text only', summary: 'x' }), 'utf-8');
  const beads = readBeadsFromSync(kgDir, ['kgt-open', 'kgt-shut', 'kgt-gone']);
  assert(beads?.get('kgt-open')?.status === 'open' && beads?.get('kgt-open')?.title === 'Open bead', 'reads status + title by issue_ref');
  assert(beads?.get('kgt-shut')?.status === 'closed', 'reads a closed bead');
  assert(beads !== null && !beads.has('kgt-gone'), 'a ref named only in text is not a bead (absent)');
  writeFileSync(join(kgDir, 'sync', 'chunks', 'dup.json'), JSON.stringify({ issue_ref: 'kgt-shut', issue_status: 'open', summary: 'Shut bead' }), 'utf-8');
  assert(readBeadsFromSync(kgDir, ['kgt-shut'])?.get('kgt-shut')?.status === 'open', 'two files for one ref: closed only if every copy is closed');
  writeFileSync(join(kgDir, 'sync', 'chunks', 'broken.json'), '<<<<<<< kgt-open', 'utf-8');
  assert(readBeadsFromSync(kgDir, ['kgt-open']) === null, 'an unparseable file naming the ref -> null (never treat unreadable as gone)');
  rmSync(join(kgDir, 'sync', 'chunks', 'broken.json'));
  rmSync(join(kgDir, 'sync', 'chunks', 'dup.json'));

  writeGoal(kgDir, 'E1', { goal: 'e1', issue_ref: 'kgt-open' });
  assert(endGoalIfBeadGone(kgDir, 'E1', readGoal(kgDir, 'E1')!) === null && readGoal(kgDir, 'E1') !== null, 'open bead: goal kept');
  writeGoal(kgDir, 'E2', { goal: 'e2', issue_ref: 'kgt-shut' });
  const e2 = endGoalIfBeadGone(kgDir, 'E2', readGoal(kgDir, 'E2')!);
  assert(e2?.reason === 'bead kgt-shut closed' && e2?.line === 'Goal ended: kgt-shut is closed (seen in the sync folder).' && readGoal(kgDir, 'E2') === null, 'closed bead: goal archived with the line');
  writeGoal(kgDir, 'E3', { goal: 'e3', issue_ref: 'kgt-gone' });
  // LOW-3: a bead file may not be exported yet; a goal under 60 s old keeps an absent bead
  assert(endGoalIfBeadGone(kgDir, 'E3', readGoal(kgDir, 'E3')!) === null && readGoal(kgDir, 'E3') !== null, 'LOW-3: absent bead + goal set just now: goal kept (export may lag)');
  const e3Later = Date.parse(readGoal(kgDir, 'E3')!.set_at) + 120_000;
  assert(endGoalIfBeadGone(kgDir, 'E3', readGoal(kgDir, 'E3')!, undefined, e3Later)?.reason === 'bead kgt-gone not found', 'absent bead: goal archived (bead not found) once the goal is over 60 s old');
  writeGoal(kgDir, 'E4', { goal: 'e4', issue_ref: 'kgt-shut' });
  assert(endGoalIfBeadGone(kgDir, 'E4', readGoal(kgDir, 'E4')!, null) === null && readGoal(kgDir, 'E4') !== null, 'status unknown (null map): goal kept');

  // WT-6 throttle with an injected clock
  assert(beadCheckDue(null, now, 600_000) === true, 'never checked -> due');
  assert(beadCheckDue(now - 599_999, now, 600_000) === false, 'checked under 10 minutes ago -> not due');
  assert(beadCheckDue(now - 600_000, now, 600_000) === true, 'checked 10 minutes ago -> due');

  // goal tools (validate-and-echo; the bind hook writes)
  assert(handleGoalSet({ goal: ' g ', issue_ref: ' kgt-9 ' }).goal.issue_ref === 'kgt-9', 'goal_set echoes issue_ref');
  assert(!/after the user confirms|propose\+confirm/i.test(handleGoalSet({ goal: 'g' }).note), 'WT-2: goal_set note no longer asks for user confirmation');
  assert(handleGoalClear({ reason: ' done ' }).reason === 'done', 'goal_clear trims the reason');
  let threw3 = false;
  try { handleGoalClear({ reason: '  ' }); } catch { threw3 = true; }
  assert(threw3, 'goal_clear needs a reason');

  rmSync(join(kgDir, '..'), { recursive: true, force: true });
}

// ============================================================
// Part B — CLI hooks + injectors (integration, no daemon)
// ============================================================
function partB(): void {
  console.error('\nPart B — CLI hooks + injectors (integration)');
  if (!existsSync(cliJs)) {
    console.error(`  ⚠️  ${cliJs} missing — run \`npm run build\` first. Skipping Part B.`);
    return;
  }
  const proj = makeTempProject();
  const kgDir = join(proj, '.knowledge-graph');

  // 1. goal bind writes the file keyed by the stdin session_id (SET bridge)
  runCli(['goal', 'bind'], JSON.stringify({ session_id: 'S1', tool_input: { goal: 'ship csv export', done_criteria: 'green tests' } }), proj);
  assert(readGoal(kgDir, 'S1')?.goal === 'ship csv export', 'goal bind writes goals/S1.json');

  // 2. goal bind overwrites (latest wins)
  runCli(['goal', 'bind'], JSON.stringify({ session_id: 'S1', tool_input: { goal: 'ship csv export v2' } }), proj);
  assert(readGoal(kgDir, 'S1')?.goal === 'ship csv export v2', 'goal bind overwrites');

  // 3. isolation — a second session's bind does not touch S1
  runCli(['goal', 'bind'], JSON.stringify({ session_id: 'S2', tool_input: { goal: 'other work' } }), proj);
  assert(readGoal(kgDir, 'S1')?.goal === 'ship csv export v2' && readGoal(kgDir, 'S2')?.goal === 'other work', 'goal bind isolates sessions');

  // 4. context injects the goal every turn (trivial prompt → no daemon needed)
  const ctxOut = runCli(['context'], JSON.stringify({ prompt: 'ok', session_id: 'S1' }), proj);
  assert(ctxOut.includes('ship csv export v2') && ctxOut.includes('Goal: '), 'kg context injects the session goal');
  assert(!ctxOut.includes('other work'), 'kg context does not leak another session’s goal');

  // 5. pre-edit injects goal + anti-drift for a normal file
  const preOut = runCli(['goal', 'pre-edit'], JSON.stringify({ session_id: 'S1', tool_input: { file_path: 'lib/x.dart' } }), proj);
  assert(preOut.includes('ship csv export v2') && preOut.includes('Goal: ') && !preOut.includes('CHECK BEFORE PROCEEDING'), 'kg goal pre-edit injects the one goal line, no anti-drift warning');
  assert(preOut.replace(/\s/g, '').includes('"hookEventName":"PreToolUse"'), 'pre-edit emits a PreToolUse hook payload');

  // 6. pre-edit is silent for exempt (generated) files
  const preExempt = runCli(['goal', 'pre-edit'], JSON.stringify({ session_id: 'S1', tool_input: { file_path: 'lib/x.g.dart' } }), proj);
  assert(preExempt.trim() === '', 'kg goal pre-edit is silent for exempt paths');

  // 7. pre-edit is silent when the session has no goal (item 4: goal is optional)
  const preNoGoal = runCli(['goal', 'pre-edit'], JSON.stringify({ session_id: 'S-none', tool_input: { file_path: 'lib/x.dart' } }), proj);
  assert(preNoGoal.trim() === '', 'kg goal pre-edit is silent when no goal set', preNoGoal.slice(0, 400));

  // 8. context is silent when no goal + trivial prompt (nothing to inject)
  const ctxNone = runCli(['context'], JSON.stringify({ prompt: 'ok', session_id: 'S-none' }), proj);
  assert(ctxNone.trim() === '', 'kg context is silent when no goal + trivial prompt');

  // 9. prime clear must NOT delete the goal: goals are keyed by the root and shared
  // with teammates, and /clear chains to the same root.
  const goalBeforeClear = readGoal(kgDir, 'S1')?.goal;
  runCli(['prime'], JSON.stringify({ source: 'clear', session_id: 'S1' }), proj);
  assert(goalBeforeClear !== undefined && readGoal(kgDir, 'S1')?.goal === goalBeforeClear, 'kg prime source=clear keeps the goal');
  assert(readGoal(kgDir, 'S2')?.goal === 'other work', 'prime clear leaves other sessions untouched');

  // 10. injection ledger: kg context re-injects only when needed
  const tr = join(proj, 's3.jsonl');
  const ctx3 = (env: Record<string, string> = {}) =>
    runCli(['context'], JSON.stringify({ prompt: 'ok', session_id: 'S3', transcript_path: tr }), proj, env);
  runCli(['goal', 'bind'], JSON.stringify({ session_id: 'S3', tool_input: { goal: 'ledger goal' } }), proj);
  writeTranscript(tr, 0, 40_000, 0);
  assert(ctx3().includes('ledger goal'), 'context: first prompt injects the goal');
  assert(ctx3().trim() === '', 'context: same context, unchanged goal → no re-injection');
  writeTranscript(tr, 0, 120_000, 0);
  assert(ctx3().trim() === '', 'context: grew 80k (< 100k) → no re-injection');
  writeTranscript(tr, 0, 140_000, 0);
  assert(ctx3().includes('ledger goal'), 'context: grew 100k → re-injects');
  assert(ctx3({ KG_GOAL_EVERY_TURN: '1' }).includes('ledger goal'), 'context: KG_GOAL_EVERY_TURN=1 → injects every prompt');
  runCli(['goal', 'bind'], JSON.stringify({ session_id: 'S3', tool_input: { goal: 'ledger goal v2' } }), proj);
  assert(ctx3().includes('ledger goal v2'), 'context: goal changed → re-injects');
  writeTranscript(tr, 0, 30_000, 0);
  assert(ctx3().includes('ledger goal v2'), 'context: context shrank (compact/clear) → re-injects');
  assert(ctx3({ KG_GOAL_REFRESH_TOKENS: '1' }).trim() === '', 'context: KG_GOAL_REFRESH_TOKENS respected (0 growth < 1)');
  writeTranscript(tr, 0, 30_001, 0);
  assert(ctx3({ KG_GOAL_REFRESH_TOKENS: '1' }).includes('ledger goal v2'), 'context: KG_GOAL_REFRESH_TOKENS respected (1 growth >= 1)');

  // 11. no transcript_path → fail-open: injects on every prompt (old behavior)
  const ctxNoTr = () => runCli(['context'], JSON.stringify({ prompt: 'ok', session_id: 'S3' }), proj);
  assert(ctxNoTr().includes('ledger goal v2') && ctxNoTr().includes('ledger goal v2'), 'context: no transcript_path → injects every prompt');

  // 12. prime injects the goal and records it, so the first prompt does not repeat it
  const tr4 = join(proj, 's4-not-yet-written.jsonl');
  runCli(['goal', 'bind'], JSON.stringify({ session_id: 'S4', tool_input: { goal: 'prime goal' } }), proj);
  const primeOut = runCli(['prime'], JSON.stringify({ source: 'clear', session_id: 'S4', transcript_path: tr4 }), proj,
    { TMUX_PANE: '', CLAUDE_CODE_MESSAGING_SOCKET: '' }); // no /clear chaining: S4 keeps its own root
  assert(primeOut.includes('prime goal'), 'prime: injects the goal');
  const afterPrime = runCli(['context'], JSON.stringify({ prompt: 'ok', session_id: 'S4', transcript_path: tr4 }), proj);
  assert(afterPrime.trim() === '', 'context: first prompt after prime does not repeat the goal');

  // 13. the ledger is per session id: a second session with the same goal still gets it
  const tr5 = join(proj, 's5.jsonl');
  writeTranscript(tr5, 0, 40_000, 0);
  runCli(['goal', 'bind'], JSON.stringify({ session_id: 'S5', tool_input: { goal: 'ledger goal v2' } }), proj);
  assert(runCli(['context'], JSON.stringify({ prompt: 'ok', session_id: 'S5', transcript_path: tr5 }), proj).includes('ledger goal v2'),
    'context: ledger is per session (another session with the same goal still gets it)');
  assert(listGoalSessions(kgDir).every((s) => !s.startsWith('.')), 'listGoalSessions ignores the .injected ledger dir');

  rmSync(proj, { recursive: true, force: true });
}

console.error('=== goal-test ===');
// ============================================================
// Part W — W1 goal lifecycle through the built CLI (no daemon)
// ============================================================
function partW(): void {
  console.error('\nPart W — W1 goal lifecycle hooks (integration, no daemon)');
  if (!existsSync(cliJs)) { assert(false, 'dist/cli.js exists (run npm run build)'); return; }
  const proj = makeTempProject();
  const kgDir = join(proj, '.knowledge-graph');
  const bind = (payload: Record<string, unknown>) => runCliRaw(['goal', 'bind'], JSON.stringify(payload), proj);

  // WT-2: bind writes origin agent, ignores an origin in the input, keeps issue_ref
  bind({ session_id: 'R1', tool_name: 'mcp__knowledge-graph__goal_set', tool_input: { goal: 'root goal', issue_ref: 'kgt-r1', origin: { kind: 'manual' } } });
  assert(readGoal(kgDir, 'R1')?.origin?.kind === 'agent', 'WT-2: bind writes origin agent even when tool_input carries an origin');
  assert(readGoal(kgDir, 'R1')?.issue_ref === 'kgt-r1', 'bind stores issue_ref');

  // WT-1: a subagent (agent_id) is refused, the goal file is unchanged, the line reaches the model
  const sub = bind({ session_id: 'R1', agent_id: 'agent-7', tool_name: 'mcp__knowledge-graph__goal_set', tool_input: { goal: 'subagent goal' } });
  assert(readGoal(kgDir, 'R1')?.goal === 'root goal', 'WT-1: bind with agent_id does not change the goal');
  assert(hookText(sub.out) === blk('goal', `Check: ${GOAL_NOT_CHANGED_CHECK}`) && sub.out.includes('"hookEventName":"PostToolUse"'), 'WT-1: the refusal is PostToolUse additionalContext naming the lead');
  const subClear = bind({ session_id: 'R1', agent_id: 'agent-7', tool_name: 'mcp__knowledge-graph__goal_clear', tool_input: { reason: 'done' } });
  assert(readGoal(kgDir, 'R1')?.goal === 'root goal' && hookText(subClear.out) === blk('goal', `Check: ${GOAL_NOT_CHANGED_CHECK}`), 'WT-1: goal_clear with agent_id is refused');

  // WT-1: a pane teammate (dictionary parent_id) is refused too
  runCliRaw(['session', 'set', 'T1', 'parent_id=R1'], '', proj);
  const tm = bind({ session_id: 'T1', tool_name: 'mcp__knowledge-graph__goal_set', tool_input: { goal: 'teammate goal' } });
  assert(readGoal(kgDir, 'R1')?.goal === 'root goal' && hookText(tm.out) === blk('goal', `Check: ${GOAL_NOT_CHANGED_CHECK}`), 'WT-1: bind from a parent_id session is refused');
  bind({ session_id: 'T1', tool_name: 'mcp__knowledge-graph__goal_clear', tool_input: { reason: 'x' } });
  assert(readGoal(kgDir, 'R1')?.goal === 'root goal', 'WT-1: goal_clear from a parent_id session is refused');

  // goal_clear from the root archives with the reason
  bind({ session_id: 'R1', tool_name: 'mcp__knowledge-graph__goal_clear', tool_input: { reason: 'done' } });
  assert(readGoal(kgDir, 'R1') === null, 'goal_clear through bind (root) ends the goal');
  const r1Arch = archivesOf(kgDir, 'R1').map((f) => JSON.parse(readFileSync(join(kgDir, 'state', 'goals', '.archive', f), 'utf-8')));
  assert(r1Arch.some((a) => a.end_reason === 'done' && a.goal === 'root goal'), 'goal_clear archives with its reason');

  // WT-2: kg goal set — a pipe (an agent's Bash) writes agent; a terminal writes manual
  runCliRaw(['goal', 'set', '--session', 'C1', 'piped goal'], '', proj);
  assert(readGoal(kgDir, 'C1')?.origin?.kind === 'agent', 'WT-2: kg goal set without a TTY writes origin agent');
  if (process.platform === 'darwin') {
    // `script` gives the child a pseudo-terminal on stdin (macOS syntax). An agent can do the same:
    // the label stops mistakes, not cheats (spec 5.1).
    spawnSync('/bin/sh', ['-c', 'echo | script -q /dev/null "$@" >/dev/null', 'sh', process.execPath, cliJs, 'goal', 'set', '--session', 'M1', 'typed goal'], {
      cwd: proj, encoding: 'utf-8', env: { ...process.env, KG_SESSIONS_DIR: join(proj, '.sessions'), CLAUDE_PROJECT_DIR: proj },
    });
    assert(readGoal(kgDir, 'M1')?.origin?.kind === 'manual', 'WT-2: kg goal set with a TTY on stdin writes origin manual');
  } else {
    console.error('  (skipped: the TTY case uses macOS `script` syntax)');
  }
  const teamSet = runCliRaw(['goal', 'set', '--session', 'T1', 'teammate goal'], '', proj);
  assert(teamSet.code === 1 && readGoal(kgDir, 'R1') === null, 'kg goal set from a teammate session exits 1 and writes nothing');

  // kg goal clear archives (with --reason)
  runCliRaw(['goal', 'clear', '--session', 'C1', '--reason', 'objective changed'], '', proj);
  assert(readGoal(kgDir, 'C1') === null && archivesOf(kgDir, 'C1').length === 1, 'kg goal clear archives instead of deleting');

  // ---- on-close (spec 5.3, WT-5) ----
  const onClose = (payload: Record<string, unknown>) => runCliRaw(['goal', 'on-close'], JSON.stringify(payload), proj);
  const setRoot = (sid: string, ti: Record<string, unknown>) => bind({ session_id: sid, tool_name: 'mcp__knowledge-graph__goal_set', tool_input: ti });
  setRoot('K1', { goal: 'close me', issue_ref: 'kgt-k1' });
  let r = onClose({ session_id: 'K1', tool_input: { issue_ref: 'kgt-k1' }, tool_response: envelope(false) });
  assert(r.code === 0 && r.out.trim() === '' && readGoal(kgDir, 'K1') !== null, 'WT-5: on-close with ok:false does nothing, exit 0');
  r = onClose({ session_id: 'K1', tool_input: { issue_ref: 'kgt-k1' }, tool_response: 'not an envelope' });
  assert(r.code === 0 && r.out.trim() === '' && readGoal(kgDir, 'K1') !== null, 'WT-5: on-close with an unparsable response does nothing');
  r = onClose({ session_id: 'K1', tool_input: { issue_ref: 'kgt-other' }, tool_response: envelope(true, { issue_ref: 'kgt-other' }) });
  assert(readGoal(kgDir, 'K1') !== null && r.out.trim() === '', 'on-close of another bead keeps the goal');
  r = onClose({ session_id: 'K1', agent_id: 'agent-3', tool_input: { issue_ref: 'kgt-k1' }, tool_response: envelope(true, { issue_ref: 'kgt-k1' }) });
  assert(readGoal(kgDir, 'K1') === null, "on-close ok:true of the goal's bead archives it (a subagent's close counts)");
  assert(hookText(r.out) === blk('close', 'Check: goal ended: kgt-k1 closed'), 'on-close prints the Goal ended line as additionalContext');
  setRoot('K2', { goal: 'no bead goal' });
  r = onClose({ session_id: 'K2', tool_input: { issue_ref: 'kgt-k2' }, tool_response: envelope(true, { issue_ref: 'kgt-k2', anchor_cleared: true }) });
  assert(readGoal(kgDir, 'K2') !== null && hookText(r.out) === '', 'goal without issue_ref naming no bead + anchored bead closed: goal kept, no line');

  // ---- on-anchor (spec 5.2, 5.3, WT-1, WT-5, WT-11) ----
  const onAnchor = (payload: Record<string, unknown>) => runCliRaw(['goal', 'on-anchor'], JSON.stringify(payload), proj);
  writeSyncBead(kgDir, 'kgt-a1', 'open', 'Deliver racing deeplink');
  r = onAnchor({ session_id: 'A1', tool_input: { focus: 'f', current_issue: 'kgt-a1' }, tool_response: envelope(true, {}) });
  assert(hookText(r.out) === blk('anchor', 'Check: no session goal', '  One bead: goal_set {goal: "Deliver racing deeplink (kgt-a1)", issue_ref: "kgt-a1"}', '  Several beads: goal_set {goal, rules} without issue_ref'), 'WT-11: anchoring without a goal prints the ready goal_set call with the bead title');
  r = onAnchor({ session_id: 'A1', tool_input: { focus: 'f', current_issue: 'kgt-a1' }, tool_response: envelope(false) });
  assert(r.out.trim() === '', 'WT-5: on-anchor with ok:false prints nothing');
  r = onAnchor({ session_id: 'A1', tool_input: { focus: 'f', current_issue: '' }, tool_response: envelope(true, {}) });
  assert(r.out.trim() === '', 'clearing the anchor prints nothing');
  setRoot('A2', { goal: 'goal of x', issue_ref: 'kgt-x' });
  r = onAnchor({ session_id: 'A2', tool_input: { focus: 'f', current_issue: 'kgt-a1' }, tool_response: envelope(true, {}) });
  assert(hookText(r.out) === blk('anchor', 'Check: the goal belongs to bead kgt-x, you anchored kgt-a1: goal_clear, or goal_set for kgt-a1'), 'WT-1: re-anchoring prints the mismatch line');
  assert(readGoal(kgDir, 'A2')?.goal === 'goal of x', 'WT-1: re-anchoring never archives the goal');
  r = onAnchor({ session_id: 'A2', agent_id: 'agent-5', tool_input: { focus: 'f', current_issue: 'kgt-a1' }, tool_response: envelope(true, {}) });
  assert(r.out.trim() === '' && readGoal(kgDir, 'A2')?.goal === 'goal of x', 'WT-1: a subagent anchor prints nothing and changes no goal');
  r = onAnchor({ session_id: 'A3', agent_id: 'agent-5', tool_input: { focus: 'f', current_issue: 'kgt-a1' }, tool_response: envelope(true, {}) });
  assert(r.out.trim() === '', 'WT-1: a subagent anchor without a goal gets no goal_set line either');
  // F3 (C2): the kg-tag-actor.sh hook also puts agent_id into tool_input (updatedInput); the anchor of such a call still touches no goal
  r = onAnchor({ session_id: 'A2', agent_id: 'agent-5', tool_input: { focus: 'f', current_issue: 'kgt-a1', agent_id: 'agent-5' }, tool_response: envelope(true, {}) });
  assert(r.out.trim() === '' && readGoal(kgDir, 'A2')?.goal === 'goal of x', 'F3: a subagent anchor with the tagged tool_input changes no goal and prints no mismatch');
  assert(!goalMismatchLine('kgt-x', 'kgt-y', 'prime').includes('may have moved'), 'F3: the prime mismatch line no longer blames a shared anchor');

  // ---- HIGH-1: a teammate's /clear successor is still a teammate; the lead's successor is the lead ----
  const sockEnv = (n: number) => ({ CLAUDE_CODE_MESSAGING_SOCKET: `/tmp/cc-socks/${n}.sock`, TMUX_PANE: '' });
  const primeAs = (sid: string, source: string, n: number) => runCliRaw(['prime'], JSON.stringify({ source, session_id: sid, transcript_path: `/tmp/projects/${sid}.jsonl` }), proj, sockEnv(n));
  setRoot('LD1', { goal: 'lead goal' });
  runCliRaw(['session', 'set', 'LD1', 'name=lead'], '', proj);
  primeAs('TM0', 'startup', 9001);
  runCliRaw(['session', 'set', 'TM0', 'parent_id=LD1'], '', proj);
  primeAs('TM2', 'clear', 9001);
  const tmBind = bind({ session_id: 'TM2', tool_name: 'mcp__knowledge-graph__goal_set', tool_input: { goal: 'teammate overwrite' } });
  assert(readGoal(kgDir, 'LD1')?.goal === 'lead goal' && hookText(tmBind.out) === blk('goal', `Check: ${GOAL_NOT_CHANGED_CHECK}`), 'HIGH-1: bind from a teammate /clear successor is refused');
  bind({ session_id: 'TM2', tool_name: 'mcp__knowledge-graph__goal_clear', tool_input: { reason: 'x' } });
  assert(readGoal(kgDir, 'LD1')?.goal === 'lead goal', 'HIGH-1: goal_clear from a teammate /clear successor is refused');
  const tmSet = runCliRaw(['goal', 'set', '--session', 'TM2', 'overwrite'], '', proj);
  assert(tmSet.code === 1 && readGoal(kgDir, 'LD1')?.goal === 'lead goal', 'HIGH-1: kg goal set from a teammate /clear successor exits 1');
  primeAs('LD0', 'startup', 9002);
  primeAs('LD2', 'clear', 9002);
  bind({ session_id: 'LD2', tool_name: 'mcp__knowledge-graph__goal_set', tool_input: { goal: 'lead after clear' } });
  assert(readGoal(kgDir, 'LD0')?.goal === 'lead after clear', "the lead's own /clear successor may still set the goal (root unchanged)");

  // ---- pre-edit re-check from the sync folder, at most once per interval (WT-6) ----
  const preEdit = (sid: string, env: Record<string, string> = {}) =>
    runCliRaw(['goal', 'pre-edit'], JSON.stringify({ session_id: sid, tool_input: { file_path: 'lib/x.dart' } }), proj, env);
  writeSyncBead(kgDir, 'kgt-pe', 'open', 'Pre-edit bead');
  setRoot('P1', { goal: 'pre-edit goal', issue_ref: 'kgt-pe' });
  r = preEdit('P1');
  assert(hookText(r.out).includes('Goal: pre-edit goal') && !hookText(r.out).includes('Source:'), 'pre-edit shows the goal as one line, without source and age');
  writeSyncBead(kgDir, 'kgt-pe', 'closed', 'Pre-edit bead');
  r = preEdit('P1');
  assert(readGoal(kgDir, 'P1') !== null && hookText(r.out).includes('pre-edit goal'), 'WT-6: within 10 minutes pre-edit does not re-read the sync folder');
  r = preEdit('P1', { KG_GOAL_BEAD_CHECK_MS: '0' });
  assert(readGoal(kgDir, 'P1') === null, 'WT-6: a due re-check finds the bead closed and archives the goal');
  assert(hookText(r.out) === '', 'WT-6: pre-edit ends the goal and prints nothing (the next start reports it)');

  // ---- prime, daemon stopped: stale goal archived, Last goal ended once, new no-goal hint ----
  const primeOut = (sid: string) => hookText(runCliRaw(['prime'], JSON.stringify({ source: 'startup', session_id: sid }), proj,
    { TMUX_PANE: '', CLAUDE_CODE_MESSAGING_SOCKET: '' }).out);
  writeSyncBead(kgDir, 'kgt-pr', 'closed', 'Prime bead');
  setRoot('Q1', { goal: 'prime goal', issue_ref: 'kgt-pr' });
  const p1 = primeOut('Q1');
  assert(readGoal(kgDir, 'Q1') === null && p1.includes('  goal ended: kgt-pr closed'), 'prime (no daemon) archives a goal whose bead is closed and says so');
  assert(!primeOut('Q1').includes('Last goal ended'), 'prime says the last ending only once');
  const p0 = primeOut('Q2');
  assert(p0.includes('Check: no session goal: goal_set {goal, rules}'), 'WT-2: the unanchored no-goal hint no longer asks for user confirmation');

  rmSync(proj, { recursive: true, force: true });
}

// ============================================================
// Part C — prime with an anchor (temp dist daemon + fake Ollama; never the real Ollama)
// ============================================================
async function partC(): Promise<void> {
  console.error('\nPart C — prime with an anchor (temp daemon)');
  if (!existsSync(cliJs)) { assert(false, 'dist/cli.js exists (run npm run build)'); return; }
  const { ensureDaemon } = await import('../dist/daemon-manager.js');
  const { loadConfig } = await import('../dist/config.js');
  const proj = tempDir('kg-goal-prime-');
  const kgDir = join(proj, '.knowledge-graph');
  mkdirSync(join(kgDir, 'data'), { recursive: true });
  const cfg = { version: 1, project_id: randomUUID(), project_name: 'goal-test-c', created_at: new Date().toISOString(), daemon: { port_range_start: 0, idle_timeout_ms: 60_000 }, overrides: {} };
  writeFileSync(join(kgDir, 'config.json'), JSON.stringify(cfg, null, 2) + '\n');
  const project = { projectId: cfg.project_id, projectName: cfg.project_name, projectDir: proj, kgDir, dbPath: join(kgDir, 'data', 'knowledge'), configPath: join(kgDir, 'config.json'), daemonPortFile: join(kgDir, 'daemon.port'), daemonPidFile: join(kgDir, 'daemon.pid'), config: cfg };
  process.env.KG_SESSIONS_DIR = join(proj, '.sessions'); // the forked daemon inherits it
  writeSyncBead(kgDir, 'kgt-c1', 'open', 'Deliver deeplink');
  writeSyncBead(kgDir, 'kgt-c2', 'open', 'Other bead');
  const fake = await startFakeOllama();
  let url: string | null = null;
  try {
    const config = loadConfig();
    config.ollama.url = fake.url;
    url = await ensureDaemon(project as any, config);
    const call = makeDaemonCaller({ url, pidFile: project.daemonPidFile, logFile: join(kgDir, 'logs', 'daemon.log'), print: l => console.error(`  ${l}`) });
    await call('state_set_context', { client_session_id: 'C1', session_id: 'C1', focus: 'c1', current_issue: 'kgt-c1' });
    await call('state_set_context', { client_session_id: 'C2', session_id: 'C2', focus: 'c2', current_issue: 'kgt-c1' });
    runCliRaw(['goal', 'bind'], JSON.stringify({ session_id: 'C2', tool_name: 'mcp__knowledge-graph__goal_set', tool_input: { goal: 'goal of c2', issue_ref: 'kgt-c2' } }), proj);
    const prime = (sid: string) => hookText(runCliRaw(['prime'], JSON.stringify({ source: 'compact', session_id: sid }), proj).out);
    const p1 = prime('C1');
    assert(p1.includes('Check: no session goal') && p1.includes('One bead: goal_set {goal: "Deliver deeplink (kgt-c1)", issue_ref: "kgt-c1"}'), 'WT-11: prime, anchored with no goal, prints the two-line goal_set offer', p1.slice(0, 600));
    assert(!p1.includes('no goal set; if this session'), 'the goal_set call replaces the generic hint');
    // U2: a step anchor under the epic goal: no mismatch; the step line comes from the packet's TODO.md
    writeSyncBead(kgDir, 'kgt-c1/p1/T-1.2', 'open', 'T-1.2 Second.');
    writePacketTodo(kgDir, 'p1');
    await call('state_set_context', { client_session_id: 'C3', session_id: 'C3', focus: 'c3', current_issue: 'kgt-c1/p1/T-1.2' });
    runCliRaw(['goal', 'bind'], JSON.stringify({ session_id: 'C3', tool_name: 'mcp__knowledge-graph__goal_set', tool_input: { goal: 'goal of c1', issue_ref: 'kgt-c1' } }), proj);
    const p3 = prime('C3');
    assert(!p3.includes('the goal belongs to bead') && p3.includes('Step: kgt-c1/p1/T-1.2: T-1.2 Second. | serves R-2 | ready'), 'U2: prime, anchored on a step of the goal epic: no mismatch line, the step line', p3.slice(0, 900));
    await call('state_set_context', { client_session_id: 'C4', session_id: 'C4', focus: 'c4', current_issue: 'kgt-c1/p1/T-1.2' });
    const p4 = prime('C4');
    assert(p4.includes('One bead: goal_set {goal: "Deliver deeplink (kgt-c1)", issue_ref: "kgt-c1"}') && !p4.includes('goal_set {goal: "T-1.2'), 'M2: prime, a step anchor and no goal: the goal_set call names the epic with its title', p4.slice(0, 700));
    const p2 = prime('C2');
    assert(p2.includes('the goal belongs to bead kgt-c2, this session is anchored on kgt-c1'), 'prime prints the mismatch line (prime wording, plan D2)', p2.slice(0, 600));
    assert(readGoal(kgDir, 'C2')?.goal === 'goal of c2', 'prime keeps a goal whose bead is open');
  } finally {
    if (url) { try { await fetch(`${url}/rpc/shutdown`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ force: true }), signal: AbortSignal.timeout(1500) }); } catch { /* ignore */ } }
    await fake.close();
    rmSync(proj, { recursive: true, force: true });
  }
}

const STEP_TODO = [
  '# TODO: x', '## Phase 1: A', 'Goal: g', '- [x] [T-1.1] First. (R-1)', '- [ ] [T-1.2] Second. (R-2)', '**Definition of Done:** d',
  '## Phase 2: B', 'Goal: g', '- [ ] [T-2.1] Third. (R-1, EV-2)', '**Definition of Done:** d', '',
].join('\n');
function writePacketTodo(kgDir: string, packet: string): void {
  mkdirSync(join(kgDir, 'state', 'pr', packet), { recursive: true });
  writeFileSync(join(kgDir, 'state', 'pr', packet, 'TODO.md'), STEP_TODO);
}

/** U2: step lines (pre-edit, on-anchor), the local anchor marker per actor, the epic fold. No daemon. */
function partS(): void {
  console.error('\nPart S: U2 steps visible (no daemon)');
  if (!existsSync(cliJs)) { assert(false, 'dist/cli.js exists (run npm run build)'); return; }
  const proj = makeTempProject();
  const kgDir = join(proj, '.knowledge-graph');
  writePacketTodo(kgDir, 'p1');
  const onAnchor = (payload: Record<string, unknown>) => runCliRaw(['goal', 'on-anchor'], JSON.stringify(payload), proj);
  const marker = (name: string) => join(kgDir, 'state', 'steps', `${name}.json`);
  const T21 = 'kgt-e1/p1/T-2.1';
  const T12 = 'kgt-e1/p1/T-1.2';
  writeGoal(kgDir, 'S1', { goal: 'epic goal', issue_ref: 'kgt-e1' }, { kind: 'agent' });

  let r = onAnchor({ session_id: 'S1', tool_input: { focus: 'f', current_issue: T21 }, tool_response: envelope(true, {}) });
  assert(existsSync(marker('S1')) && JSON.parse(readFileSync(marker('S1'), 'utf-8')).ref === T21, 'on-anchor writes the step marker for the session');
  assert(ownText(r.out) === blk('anchor', 'Step: T-2.1 is blocked by T-1.2 (open): finish it or untick it first'), 'anchoring a blocked step warns (never refuses), and a step under the epic goal is no mismatch', ownText(r.out));
  r = onAnchor({ session_id: 'S1', tool_input: { focus: 'f', current_issue: T12 }, tool_response: envelope(true, {}) });
  assert(r.out.trim() === '' && JSON.parse(readFileSync(marker('S1'), 'utf-8')).ref === T12, 'a ready step: no warning, marker replaced');
  onAnchor({ session_id: 'S1', agent_id: 'ag1', tool_input: { focus: 'f', current_issue: T21 }, tool_response: envelope(true, {}) });
  assert(existsSync(marker('S1-ag1')) && existsSync(marker('S1')), 'a subagent gets its own marker, the lead keeps its');
  onAnchor({ session_id: 'S1', tool_input: { focus: 'only focus' }, tool_response: envelope(true, {}) });
  assert(existsSync(marker('S1')), 'a call that sets no current_issue leaves the marker alone');
  onAnchor({ session_id: 'S1', tool_input: { focus: 'f', current_issue: 'kgt-e1' }, tool_response: envelope(true, {}) });
  assert(!existsSync(marker('S1')) && existsSync(marker('S1-ag1')), 'a non-step anchor deletes only that actor\'s marker');
  onAnchor({ session_id: 'S1', tool_input: { focus: 'f', current_issue: T12 }, tool_response: envelope(true, {}) });
  onAnchor({ session_id: 'S1', tool_input: { focus: 'f', current_issue: T21 }, tool_response: envelope(false) });
  assert(JSON.parse(readFileSync(marker('S1'), 'utf-8')).ref === T12, 'ok:false writes nothing: the marker still names the earlier step');
  // M2: with no goal a step anchor proposes the goal for its EPIC, titled from the sync folder, never the step
  writeSyncBead(kgDir, 'kgt-e1', 'open', 'Epic one');
  r = onAnchor({ session_id: 'S5', tool_input: { focus: 'f', current_issue: T12 }, tool_response: envelope(true, {}) });
  assert(ownText(r.out) === blk('anchor', 'Check: no session goal', '  One bead: goal_set {goal: "Epic one (kgt-e1)", issue_ref: "kgt-e1"}', '  Several beads: goal_set {goal, rules} without issue_ref'), 'M2: anchoring a step with no goal prints the goal_set call for the epic', ownText(r.out));

  // L1: markers older than 7 days go at the next anchor, a fresh one stays
  const oldM = marker('old-session');
  writeFileSync(oldM, '{"ref":"x/y/T-1.1"}');
  const eightDays = new Date(Date.now() - 8 * 24 * 3600 * 1000);
  utimesSync(oldM, eightDays, eightDays);
  onAnchor({ session_id: 'S1', tool_input: { focus: 'f', current_issue: T12 }, tool_response: envelope(true, {}) });
  assert(!existsSync(oldM) && existsSync(marker('S1')), 'L1: an 8-day-old marker is removed at the next anchor, a fresh one is kept');

  // pre-edit: the step line, with and without a goal, with no git on PATH
  const nogit = tempDir('kg-nogit-');
  const pre = (sid: string, extra: Record<string, unknown> = {}) => runCliRaw(['goal', 'pre-edit'], JSON.stringify({ session_id: sid, tool_input: { file_path: 'lib/x.dart' }, ...extra }), proj, { PATH: nogit });
  onAnchor({ session_id: 'S1', tool_input: { focus: 'f', current_issue: T12 }, tool_response: envelope(true, {}) });
  let t = ownText(pre('S1').out);
  assert(t.includes('epic goal') && t.includes(`Step: ${T12}: T-1.2 Second. | serves R-2 | ready`), 'pre-edit prints the goal and the step line (PATH has no git)', t);
  onAnchor({ session_id: 'S2', tool_input: { focus: 'f', current_issue: T21 }, tool_response: envelope(true, {}) });
  t = ownText(pre('S2').out);
  assert(t === blk('edit', `Step: ${T21}: T-2.1 Third. | serves R-1, EV-2 | blocked by T-1.2 (open)`), 'with no goal the step line is printed alone; a blocked step says by what', t);
  assert(ownText(pre('S2', { agent_id: 'ag9' }).out).includes(`Step: ${T21}`), "L2: a subagent with no marker of its own falls back to the session's");
  runCliRaw(['session', 'set', 'S2', 'name=s2'], '', proj);
  runCliRaw(['session', 'set', 'S3', 'continues_id=S2'], '', proj);
  assert(ownText(pre('S3').out).includes(`Step: ${T21}`), "L2: a /clear successor falls back to the dictionary root's marker");
  assert(ownText(pre('S9').out) === '', 'a session with no marker anywhere: no line');
  // M1: a ticked step is "done", not "ready"
  onAnchor({ session_id: 'S4', tool_input: { focus: 'f', current_issue: 'kgt-e1/p1/T-1.1' }, tool_response: envelope(true, {}) });
  t = ownText(pre('S4').out);
  assert(t === blk('edit', 'Step: kgt-e1/p1/T-1.1: T-1.1 First. | done: anchor the next ready step'), 'M1: a ticked step says done', t);
  rmSync(join(kgDir, 'state', 'pr', 'p1', 'TODO.md'));
  assert(ownText(pre('S2').out) === '', 'no TODO.md on this machine: silent, never an error');
  rmSync(nogit, { recursive: true, force: true });

  // L3: the close that clears the anchor clears the marker
  runCliRaw(['goal', 'on-close'], JSON.stringify({ session_id: 'S4', tool_input: { issue_ref: 'kgt-e1/p1/T-1.1' }, tool_response: envelope(true, { already_closed: false, anchor_cleared: true }) }), proj);
  assert(!existsSync(marker('S4')), 'L3: on-close with anchor_cleared deletes the actor\'s marker');
  // on-close stays exact: closing a step is not closing the epic
  writePacketTodo(kgDir, 'p1');
  const close = runCliRaw(['goal', 'on-close'], JSON.stringify({ session_id: 'S1', tool_input: { issue_ref: T12 }, tool_response: envelope(true, { already_closed: false }) }), proj);
  assert(close.out.trim() === '' && readGoal(kgDir, 'S1')?.goal === 'epic goal', 'on-close of a step does not end the epic goal');

  // decideEpicGoal folds a step ref to its epic
  const cur = { ...(readGoal(kgDir, 'S1') as GoalRecord), issue_ref: T12 };
  assert(decideEpicGoal(cur, { issue_ref: 'kgt-e1', content_sha256: 'x' }).action === 'write', 'decideEpicGoal: a goal on a step of the epic is the same bead family (write, not keep)');
  assert(decideEpicGoal(cur, { issue_ref: 'kgt-e2', content_sha256: 'x' }).action === 'keep', 'decideEpicGoal: another epic is still kept');
  rmSync(proj, { recursive: true, force: true });
}

/** D5: the "no packet" nudge of pre-edit (flow required, branch without a packet or on the target branch). No daemon. */
function partN(): void {
  console.error('\nPart N: D5 no-packet nudge (no daemon)');
  if (!existsSync(cliJs)) { assert(false, 'dist/cli.js exists (run npm run build)'); return; }
  const proj = makeTempProject();
  const kgDir = join(proj, '.knowledge-graph');
  const sh = (...a: string[]) => spawnSync('git', ['-C', proj, ...a], { encoding: 'utf-8' });
  sh('init', '-q', '-b', 'main');
  sh('add', '-f', '.knowledge-graph/config.json'); // tracked, so a linked worktree has its own project folder
  sh('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
  const preRaw = (file: string, sid = 'N1') => hookText(runCliRaw(['goal', 'pre-edit'], JSON.stringify({ session_id: sid, tool_input: { file_path: file } }), proj).out);
  const pre =(file: string, sid = 'N1') => ownText(runCliRaw(['goal', 'pre-edit'], JSON.stringify({ session_id: sid, tool_input: { file_path: file } }), proj).out);
  const nudge = (b: string) => blk('edit', `Packet: No packet on ${b}: a work request goes through kg-work first (branch, bead, the person reviews the Epic and output contract) before any code edit.`);
  assert(pre('lib/x.dart') === '', 'D5: flow not required (no kg-work record): silent');
  writeFileSync(join(kgDir, 'installed.json'), JSON.stringify({ artifacts: { '.claude/skills/kg-work/SKILL.md': 'abc123abc123' } }));
  assert(pre('lib/x.dart') === nudge('main'), 'D5: required, on the target branch, no packet: the nudge', pre('lib/x.dart'));
  // the same nudge; an absolute path inside the project also gets the one-time `KG push:` line (no daemon here)
  const abs = preRaw(join(proj, 'lib/x.dart'), 'N-abs');
  assert(abs === blk('edit', `Packet: No packet on main: a work request goes through kg-work first (branch, bead, the person reviews the Epic and output contract) before any code edit.`, 'Push: lib/x.dart', '  no KG daemon running'), 'D5: an absolute path inside the project is judged the same', abs);
  assert(pre(join(kgDir, 'notes.md')) === '' && pre(join(proj, '.claude/skills/kg-work/SKILL.md')) === '', 'D5: a KG-owned file: silent');
  sh('checkout', '-q', '-b', 'feat/x');
  assert(pre('lib/x.dart') === nudge('feat/x'), 'D5: a feature branch with no packet: the nudge');
  const pdir = join(kgDir, 'state', 'pr', 'px');
  mkdirSync(pdir, { recursive: true });
  const packet = { schema: 'kg-pr-packet/1', id: 'px', branch: 'feat/x', target: 'main' };
  writeFileSync(join(pdir, 'packet.json'), JSON.stringify(packet));
  assert(pre('lib/x.dart') === '', 'D5: a packet on the branch: silent');
  sh('checkout', '-q', 'main');
  writeFileSync(join(pdir, 'packet.json'), JSON.stringify({ ...packet, branch: 'main' }));
  assert(pre('lib/x.dart') === nudge('main'), 'D5: an old packet bound to the target branch itself: the nudge');
  rmSync(pdir, { recursive: true, force: true });
  writeGoal(kgDir, 'N2', { goal: 'some goal' }, { kind: 'agent' });
  const both = pre('lib/x.dart', 'N2');
  assert(both.includes('Goal: some goal') && both.includes('Packet: No packet on main'), 'D5: with a goal the block holds the goal line and the nudge', both);
  // review: a packet with its own target (not the setting), only an old tracked folder, outside file, linked worktree, detached HEAD
  sh('checkout', '-q', '-b', 'feat/own');
  mkdirSync(pdir, { recursive: true });
  writeFileSync(join(pdir, 'packet.json'), JSON.stringify({ ...packet, branch: 'feat/own', target: 'feat/own' }));
  assert(pre('lib/x.dart') === nudge('feat/own'), 'D5: a packet whose target is its own branch: the nudge');
  rmSync(pdir, { recursive: true, force: true });
  const mir = join(kgDir, 'packets', 'pm');
  mkdirSync(mir, { recursive: true });
  writeFileSync(join(mir, 'packet.json'), JSON.stringify({ ...packet, id: 'pm', branch: 'feat/own', target: 'main' }));
  sh('add', '-f', '.knowledge-graph/packets');
  assert(pre('lib/x.dart') === nudge('feat/own'), 'D5: an old tracked folder holds the packet: it does not count (knowle-xnzgw4r), the nudge');
  assert(pre('/tmp/elsewhere/y.dart') === '', 'D5: a file outside the project: silent');
  const wtd = join(proj, '..', 'kg-goal-wt-' + randomUUID().slice(0, 8));
  sh('worktree', 'add', '-q', '-b', 'feat/wt', wtd);
  rmSync(mir, { recursive: true, force: true }); sh('rm', '-rq', '--cached', '.knowledge-graph/packets');
  const preWt = (file: string) => ownText(runCliRaw(['goal', 'pre-edit'], JSON.stringify({ session_id: 'N1', tool_input: { file_path: file } }), wtd, { CLAUDE_PROJECT_DIR: wtd }).out);
  if (existsSync(join(wtd, '.knowledge-graph', 'config.json'))) {
    writeFileSync(join(wtd, '.knowledge-graph', 'installed.json'), JSON.stringify({ artifacts: { '.claude/skills/kg-work/SKILL.md': 'abc123abc123' } }));
    assert(preWt('lib/x.dart') === nudge('feat/wt'), 'D5: a linked worktree with no packet anywhere: the nudge');
    mkdirSync(pdir, { recursive: true });
    writeFileSync(join(pdir, 'packet.json'), JSON.stringify({ ...packet, branch: 'feat/wt', target: 'main' }));
    assert(preWt('lib/x.dart') === '', "D5: the main worktree's packet of the branch counts in a linked worktree: silent");
    rmSync(pdir, { recursive: true, force: true });
  } else assert(false, 'D5: the temp project tracks .knowledge-graph/config.json (needed for a worktree test)');
  sh('worktree', 'remove', '--force', wtd);
  sh('checkout', '-q', '--detach');
  assert(pre('lib/x.dart') === '', 'D5: detached HEAD: silent');
  const nogit = tempDir('kg-nogit-');
  const r = runCliRaw(['goal', 'pre-edit'], JSON.stringify({ session_id: 'N1', tool_input: { file_path: 'lib/x.dart' } }), proj, { PATH: nogit });
  assert(ownText(r.out) === '' && r.code === 0, 'D5: no git on PATH: silent, exit 0', r.out + r.err);
  rmSync(nogit, { recursive: true, force: true });
  rmSync(proj, { recursive: true, force: true });
}

// ---------------------------------------------------------------- Part N2: the no-packet note reads git's own files
// hook-time R-3 to R-6, R-11. Real repositories in temp folders; the git wrappers on PATH log their arguments FIRST and then
// run the real git (the slow one after a 700 ms sleep, which is more than the note's 500 ms git limit): a note that asked git
// would time out and say nothing, so a note that appears (or stays silent for a packet) was read from the files.

// An absolute path to the real binary, never the plain name `git` (a wrapper that execs `git` finds itself first on PATH and loops: Linux CI,
// where gitBin() answers `git`). On macOS gitBin() skips the /usr/bin/git Xcode shim, whose start-up a loaded machine stretches past the note's 500 ms limit.
const REAL_GIT = isAbsolute(gitBin()) ? gitBin() : spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf-8' }).stdout.trim();
const NOTE = (b: string): string => blk('edit', `Packet: No packet on ${b}: a work request goes through kg-work first (branch, bead, the person reviews the Epic and output contract) before any code edit.`);

function gitIn(cwd: string, ...a: string[]): string {
  const r = spawnSync(REAL_GIT, ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'protocol.file.allow=always', ...a], { encoding: 'utf-8' });
  if (r.status !== 0) throw new Error(`git ${a.join(' ')} in ${cwd}: ${r.stderr}`);
  return r.stdout;
}
function writeKg(d: string): void {
  mkdirSync(join(d, '.knowledge-graph'), { recursive: true });
  writeFileSync(join(d, '.knowledge-graph', 'config.json'), JSON.stringify({ project_id: 'goal-test', project_name: 'goal-test' }));
}
const adopt = (d: string): void => writeFileSync(join(d, '.knowledge-graph', 'installed.json'), JSON.stringify({ artifacts: { '.claude/skills/kg-work/SKILL.md': 'abc123abc123' } }));
function putPacket(d: string, branch: string, id = 'pp'): void {
  const dir = join(d, '.knowledge-graph', 'state', 'pr', id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'packet.json'), JSON.stringify({ schema: 'kg-pr-packet/1', id, branch, target: 'main' }));
}
/** A repository whose first commit tracks `.knowledge-graph/config.json` (a linked worktree then has its own project folder). */
function newRepo(root: string, name: string, branch = 'feat/x', initArgs: string[] = []): string {
  const d = join(root, name);
  mkdirSync(d, { recursive: true });
  const r = spawnSync(REAL_GIT, ['init', '-q', '-b', 'main', ...initArgs, d], { encoding: 'utf-8' });
  if (r.status !== 0) throw new Error(`git init: ${r.stderr}`);
  writeKg(d);
  gitIn(d, 'add', '-f', '.knowledge-graph/config.json');
  gitIn(d, 'commit', '-q', '-m', 'init');
  if (branch !== 'main') gitIn(d, 'checkout', '-q', '-b', branch);
  return realpathSync(d);
}
interface Wrap { path: string; log: string }
function wrapper(root: string, name: string, sleepSec: string | null): Wrap {
  const dir = join(root, `bin-${name}`);
  const log = join(root, `${name}.log`);
  writeExe(join(dir, 'git'), `#!/bin/sh\necho "$*" >> "${log}"\n${sleepSec ? `sleep ${sleepSec}\n` : ''}exec ${REAL_GIT} "$@"\n`);
  writeFileSync(log, ''); // the warm-up run of writeExe logged one line
  return { path: `${dir}:${process.env.PATH}`, log };
}
const logLines = (w: Wrap): string[] => readFileSync(w.log, 'utf-8').split('\n').filter(Boolean);
const count = (w: Wrap, s: string): number => logLines(w).filter(l => l.includes(s)).length;
const reset = (w: Wrap): void => writeFileSync(w.log, '');
let noteSeq = 0;
interface NoteRun { text: string; code: number; verdict: string | null; clockMs: number; err: string; spawnedAt: number; delayMs: number; timeline: TimelineEvent[] }
/**
 * One `kg goal pre-edit` of `lib/x.dart` in project folder `dir`; with `delayMs` it loads the clock preload (the verdict judges it) and the
 * timeline preload. `startUpMs` adds a slow Node start-up (scripts/fixtures/slow-start.cjs) before any KG code loads.
 */
function noteRun(dir: string, o: { wrap?: Wrap; path?: string; env?: Record<string, string>; delayMs?: number; startUpMs?: number; root: string }): NoteRun {
  const seq = noteSeq++;
  const clockFile = join(o.root, `clock-${seq}.json`);
  const timelineFile = join(o.root, `timeline-${seq}.log`);
  const base: NodeJS.ProcessEnv = { ...process.env, KG_SESSIONS_DIR: join(dir, '.sessions'), CLAUDE_PROJECT_DIR: dir, TMPDIR: join(dir, '.tmp'), ...(o.wrap ? { PATH: o.wrap.path } : {}), ...(o.path !== undefined ? { PATH: o.path } : {}), ...(o.env ?? {}) };
  if (o.startUpMs) {
    const marker = join(o.root, `start-${seq}.marker`);
    writeFileSync(marker, '');
    base.KG_SLOW_START_MS = String(o.startUpMs); base.KG_SLOW_START_MATCH = 'pre-edit'; base.KG_SLOW_START_MARKER = marker;
    base.NODE_OPTIONS = [base.NODE_OPTIONS, `--require "${join(repoRoot, 'scripts', 'fixtures', 'slow-start.cjs')}"`].filter(Boolean).join(' ');
  }
  const env = o.delayMs === undefined ? base : timelineEnv(timelineFile, preloadEnv(clockFile, o.delayMs, base));
  const spawnedAt = Date.now();
  const r = spawnSync(process.execPath, [cliJs, 'goal', 'pre-edit'], {
    input: JSON.stringify({ session_id: `N2-${noteSeq}`, tool_input: { file_path: 'lib/x.dart' } }), cwd: dir, encoding: 'utf-8', env, timeout: HOOK_KILL_MS, killSignal: 'SIGKILL',
  });
  const killed = r.signal === 'SIGKILL';
  return {
    text: ownText(r.stdout ?? ''), code: r.status ?? -1, err: r.stderr ?? '',
    verdict: o.delayMs === undefined ? null : judgeClock({ killed, clockFile, pid: r.pid }),
    clockMs: readClock(clockFile)?.clockMs ?? Infinity,
    spawnedAt, delayMs: o.delayMs ?? 0, timeline: readTimeline(timelineFile),
  };
}

/** Each git spawn of a timeline (first word `git`); `ms` is null when it never ended (the hook was killed). */
function gitSpawns(tl: TimelineEvent[]): { ms: number | null }[] {
  const open: { w: string; at: number; ms: number | null }[] = [];
  for (const e of tl) {
    if (e.kind !== 'spawn') continue;
    const m = /^(start|end) (.*)$/.exec(e.rest);
    if (!m || !m[2].startsWith('git ')) continue;
    if (m[1] === 'start') open.push({ w: m[2], at: e.at, ms: null });
    else { const o = open.find(x => x.w === m[2] && x.ms === null); if (o) o.ms = e.at - o.at; }
  }
  return open.map(o => ({ ms: o.ms }));
}
/**
 * E-21's judge (R-3, R-18): the failed conditions of one run, [] for a good run; a failure list also ends with `clockLine()`.
 * `gone`: the budget was gone before the note: each log line is a `symbolic-ref` or `--git-common-dir` call, at most one of each, the
 * timeline holds one git spawn per log line, and each lasted at least 500 ms (the note's own cut, not the 1 ms the budget left).
 * `left`: at most one of each call. Both: the run ended by itself, and no git spawn lasted 5,000 ms or more (the hook did not wait for git).
 */
function judgeE21(r: NoteRun, w: Wrap, budget: 'gone' | 'left'): string[] {
  const lines = logLines(w);
  const out: string[] = [];
  if (r.verdict !== null) out.push(`the hook did not exit by itself: ${r.verdict}`);
  const sym = lines.filter(l => l.includes('symbolic-ref')).length;
  const common = lines.filter(l => l.includes('--git-common-dir')).length;
  if (sym > 1 || common > 1) out.push(`more than one call of a kind: ${lines.join(' | ')}`);
  const spawns = gitSpawns(r.timeline);
  if (budget === 'gone') {
    if (lines.some(l => !l.includes('symbolic-ref') && !l.includes('--git-common-dir')) || sym < 1) out.push(`the log holds a call that is not the note's, or no \`symbolic-ref\`: ${lines.join(' | ')}`);
    if (spawns.length !== lines.length) out.push(`${spawns.length} git spawns in the timeline for ${lines.length} log lines`);
    const quick = spawns.filter(x => x.ms !== null && x.ms < 500);
    if (quick.length) out.push(`a git spawn lasted under 500 ms (${quick.map(x => Math.round(x.ms!)).join(', ')}): the call was cut by the budget`);
  }
  const waited = spawns.filter(x => x.ms === null || x.ms >= 5000);
  if (waited.length) out.push(`a git spawn lasted 5000 ms or more (${waited.map(x => (x.ms === null ? 'never ended' : Math.round(x.ms))).join(', ')}): the hook waited for git`);
  if (out.length) out.push(clockLine(r));
  return out;
}

function partNLayouts(): void {
  console.error('\nPart N2: the no-packet note reads git\'s files (slow git: 700 ms, the note\'s limit is 500 ms)');
  if (!existsSync(cliJs)) { assert(false, 'dist/cli.js exists (run npm run build)'); return; }
  const root = realpathSync(tempDir('kg-note-'));
  const slow = wrapper(root, 'slow', '0.7');
  const fast = wrapper(root, 'fast', null);
  try {
    // (1) file-read layouts, slow git
    // E-6: a main checkout (also with no git on PATH at all)
    const m = newRepo(root, 'main-co');
    adopt(m);
    let r = noteRun(m, { wrap: slow, root });
    assert(r.code === 0 && r.text === NOTE('feat/x'), 'E-6: a main checkout without a packet: the note names the branch', r.text);
    assert(count(slow, 'symbolic-ref') === 0 && count(slow, '--git-common-dir') === 0, 'E-6: no `symbolic-ref` and no `--git-common-dir` in the git log', logLines(slow).join(' | '));
    const nogit = mkdtempSync(join(root, 'nogit-'));
    r = noteRun(m, { path: nogit, root });
    assert(r.code === 0 && r.text === NOTE('feat/x'), 'E-6: with no git on PATH the note still names the branch, exit 0', `${r.code} ${r.text} ${r.err.slice(-200)}`);
    putPacket(m, 'feat/x');
    r = noteRun(m, { wrap: slow, root });
    assert(r.code === 0 && r.text === '', 'E-6: a packet on the branch in the project folder: silent', r.text);

    // E-7 / E-8: a linked worktree as git makes it (absolute gitdir, relative commondir), then with a relative gitdir
    const wm = newRepo(root, 'wt-main');
    const w = join(root, 'wt-linked');
    gitIn(wm, 'worktree', 'add', '-q', '-b', 'feat/wt', w);
    adopt(wm); // a linked worktree uses the main checkout's KG folder: the flow is adopted there
    for (const rel of [false, true]) {
      const id = rel ? 'E-8' : 'E-7';
      if (rel) {
        const gitdir = readFileSync(join(w, '.git'), 'utf-8').replace(/^gitdir:\s*/, '').trim();
        writeFileSync(join(w, '.git'), `gitdir: ${relative(realpathSync(w), gitdir)}\n`);
      }
      rmSync(join(wm, '.knowledge-graph', 'state'), { recursive: true, force: true });
      reset(slow);
      r = noteRun(w, { wrap: slow, root });
      assert(r.code === 0 && r.text === NOTE('feat/wt'), `${id}: a linked worktree, no packet anywhere: the note names the worktree's branch`, r.text);
      putPacket(wm, 'feat/wt');
      r = noteRun(w, { wrap: slow, root });
      assert(r.code === 0 && r.text === '', `${id}: a packet for the branch in the main checkout's KG folder: silent`, r.text);
      assert(count(slow, 'symbolic-ref') === 0 && count(slow, '--git-common-dir') === 0, `${id}: no \`symbolic-ref\` and no \`--git-common-dir\` in the git log`, logLines(slow).join(' | '));
    }

    // E-9: the KG project inside a submodule checkout
    const src = newRepo(root, 'sm-src', 'main');
    const sup = newRepo(root, 'sm-super', 'main');
    gitIn(sup, 'submodule', 'add', '-q', src, 'sub');
    gitIn(sup, 'commit', '-q', '-m', 'add sub');
    const sm = join(sup, 'sub');
    gitIn(sm, 'checkout', '-q', '-b', 'feat/sm');
    adopt(sm);
    reset(slow);
    r = noteRun(sm, { wrap: slow, root });
    assert(r.code === 0 && r.text === NOTE('feat/sm'), 'E-9: a submodule checkout without a packet: the note names its branch', r.text);
    putPacket(sm, 'feat/sm');
    r = noteRun(sm, { wrap: slow, root });
    assert(r.code === 0 && r.text === '' && count(slow, 'symbolic-ref') === 0, 'E-9: a packet on the submodule branch: silent; no `symbolic-ref` in the log', `${r.text} | ${logLines(slow).join(' | ')}`);

    // E-11: a repository with a separate git folder
    const sepGit = join(root, 'sep.gitdir');
    const sep = newRepo(root, 'sep-co', 'feat/x', ['--separate-git-dir', sepGit]);
    adopt(sep);
    reset(slow);
    r = noteRun(sep, { wrap: slow, root });
    assert(r.code === 0 && r.text === NOTE('feat/x'), 'E-11: a separate git folder, no packet: the note appears', r.text);
    putPacket(sep, 'feat/x');
    r = noteRun(sep, { wrap: slow, root });
    assert(r.code === 0 && r.text === '' && count(slow, 'symbolic-ref') === 0, 'E-11: a packet on the branch: silent; no `symbolic-ref` in the log', `${r.text} | ${logLines(slow).join(' | ')}`);

    // (3) E-10: linked worktrees whose common git folder is not named `.git`: branch from files, main checkout asked once
    for (const [label, main, branch] of [['a submodule', sm, 'feat/smw'], ['a separate-git-folder repository', sep, 'feat/sgw']] as const) {
      const wt = join(root, `wt-of-${branch.replace('/', '-')}`);
      gitIn(main, 'worktree', 'add', '-q', '-b', branch, wt);
      adopt(wt);
      reset(slow);
      r = noteRun(wt, { wrap: slow, root });
      assert(r.code === 0 && r.text === NOTE(branch), `E-10: a worktree of ${label}, no packet: the note names its branch (read from files)`, r.text);
      assert(count(slow, 'symbolic-ref') === 0 && count(slow, '--git-common-dir') === 1, `E-10: the main checkout is asked once (one \`--git-common-dir\` line) for ${label}`, logLines(slow).join(' | '));
    }

    // (2) E-13..E-17: layouts the files cannot answer: the note asks git, fast git
    // E-13..E-17 judge what the note says when git answers, not the note's 500 ms limit (E-18 and E-21 judge the limit): the test-only switch lifts it
    const NOLIMIT = { KG_PUSH_NO_DEADLINE: '1' };
    const asks = (id: string, what: string): void => assert(count(fast, 'symbolic-ref') >= 1, `${id}: ${what}: the note asked git (\`symbolic-ref\` in the log)`, logLines(fast).join(' | '));
    const gv = /git version (\d+)\.(\d+)/.exec(spawnSync(REAL_GIT, ['--version'], { encoding: 'utf-8' }).stdout);
    const gitOk = !!gv && (Number(gv[1]) > 2 || (Number(gv[1]) === 2 && Number(gv[2]) >= 45));
    console.error(`  git version ${spawnSync(REAL_GIT, ['--version'], { encoding: 'utf-8' }).stdout.trim()}`);
    assert(gitOk, 'E-13: git 2.45 or later (reftable)', spawnSync(REAL_GIT, ['--version'], { encoding: 'utf-8' }).stdout.trim());
    if (gitOk) {
      const rt = newRepo(root, 'reftable', 'main', ['--ref-format=reftable']);
      adopt(rt);
      reset(fast);
      r = noteRun(rt, { wrap: fast, root, env: NOLIMIT });
      asks('E-13', 'a reftable repository');
      assert(r.code === 0 && r.text === NOTE('main'), 'E-13: and it names the branch', r.text);
    }
    const rr = newRepo(root, 'remotes-head');
    adopt(rr);
    writeFileSync(join(rr, '.git', 'HEAD'), 'ref: refs/remotes/origin/x\n');
    reset(fast);
    r = noteRun(rr, { wrap: fast, root, env: NOLIMIT });
    asks('E-14', 'a HEAD outside refs/heads/');
    assert(r.code === 0 && r.text === NOTE('origin/x'), 'E-14: git answers `origin/x`, the note names it', r.text);
    const ge = newRepo(root, 'git-env');
    adopt(ge);
    reset(fast);
    r = noteRun(ge, { wrap: fast, root, env: { ...NOLIMIT, GIT_DIR: join(ge, '.git'), GIT_WORK_TREE: ge } });
    asks('E-15', 'GIT_DIR and GIT_WORK_TREE set');
    assert(r.code === 0 && r.text === NOTE('feat/x'), 'E-15: and the note appears on a branch with no packet', r.text);
    const nog = realpathSync(mkdtempSync(join(root, 'no-git-above-')));
    writeKg(nog);
    adopt(nog);
    reset(fast);
    r = noteRun(nog, { wrap: fast, root, env: NOLIMIT });
    asks('E-16', 'no `.git` above the project folder');
    assert(r.code === 0 && r.text === '', 'E-16: git finds no repository: the note says nothing, exit 0', r.text);
    const bare = newRepo(root, 'bare-flag');
    adopt(bare);
    appendFileSync(join(bare, '.git', 'config'), '[core]\n\tbare = true\n');
    reset(fast);
    r = noteRun(bare, { wrap: fast, root, env: NOLIMIT });
    asks('E-17', 'a `.git` folder with `bare = true`');

    // E-18: the note keeps its 500 ms limit for users: a git that answers after 700 ms (GIT_DIR layout) leaves the note silent, exit 0.
    // Only the exact value `1` lifts the limit (E-6 of the Epic): unset (empty here, the process may carry the switch) and `0` give the same result.
    const gitEnv = { GIT_DIR: join(ge, '.git'), GIT_WORK_TREE: ge };
    for (const sw of ['', '0']) {
      reset(slow);
      r = noteRun(ge, { wrap: slow, root, env: { ...gitEnv, KG_PUSH_NO_DEADLINE: sw } });
      assert(r.code === 0 && r.text === '' && count(slow, 'symbolic-ref') >= 1, `E-18: a git that answers after 700 ms, switch ${sw === '' ? 'unset' : `=${sw}`}: the note asked git, was cut at 500 ms and says nothing, exit 0`, `${r.code} ${r.text} | ${logLines(slow).join(' | ')}`);
    }

    // E-12: layouts that say nothing, no git process needed
    const det = newRepo(root, 'detached');
    adopt(det);
    gitIn(det, 'checkout', '-q', '--detach');
    r = noteRun(det, { wrap: slow, root });
    assert(r.code === 0 && r.text === '', 'E-12: a detached HEAD: silent', r.text);
    const gone = realpathSync(mkdtempSync(join(root, 'gitdir-gone-')));
    writeKg(gone);
    adopt(gone);
    writeFileSync(join(gone, '.git'), `gitdir: ${join(root, 'nowhere')}\n`);
    r = noteRun(gone, { wrap: slow, root });
    assert(r.code === 0 && r.text === '', 'E-12: a `.git` file whose gitdir is missing: silent, exit 0', `${r.code} ${r.text}`);
    for (const [label, head] of [['an empty HEAD', ''], ['a HEAD holding garbage', 'garbage\n']] as const) {
      const d = newRepo(root, `head-${label.split(' ')[1]}`);
      adopt(d);
      writeFileSync(join(d, '.git', 'HEAD'), head);
      r = noteRun(d, { wrap: slow, root });
      assert(r.code === 0 && r.text === '', `E-12: ${label}: silent, exit 0`, `${r.code} ${r.text}`);
    }
    assert(process.getuid?.() !== 0, 'E-12: the test does not run as root (a mode-000 HEAD would be readable)');
    const nr = newRepo(root, 'head-unreadable');
    adopt(nr);
    chmodSync(join(nr, '.git', 'HEAD'), 0o000);
    r = noteRun(nr, { wrap: slow, root });
    chmodSync(join(nr, '.git', 'HEAD'), 0o644);
    assert(r.code === 0 && r.text === '', 'E-12: a HEAD with no read permission: silent, exit 0', `${r.code} ${r.text}`);

    // E-21 (R-3): the note's calls are not cut by the budget that is nearly gone, and are limited to two.
    // The budget is gone before the note (2100 ms start delay > 2000 ms) and git hangs for 5 s. A note call cut by the budget would get
    // timeLeft = 1 ms and end at once; a call that keeps NUDGE_GIT_MS (500 ms) waits for it. The promise is judged from the hook's timeline
    // (what the note's git calls did), never from the hook clock: the clock also counts Node's start-up, which a loaded machine stretches.
    const hang = wrapper(root, 'hang5', '5');
    const gl = newRepo(root, 'limits');
    adopt(gl);
    const askEnv = { GIT_DIR: join(gl, '.git'), GIT_WORK_TREE: gl };
    r = noteRun(gl, { wrap: hang, root, env: askEnv, delayMs: 2100 });
    let bad = judgeE21(r, hang, 'gone');
    assert(bad.length === 0, 'E-21: budget gone, git hangs 5 s: the note\'s one or two calls each waited their 500 ms and were cut there (not by the budget, not waiting for git)', bad.join(' ; '));
    // R-4: the same run on a machine whose Node needs 1,500 ms more to start passes the same checks (a slow start-up is not a wait for git)
    reset(hang);
    r = noteRun(gl, { wrap: hang, root, env: askEnv, delayMs: 2100, startUpMs: 1500 });
    bad = judgeE21(r, hang, 'gone');
    assert(bad.length === 0 && r.clockMs > PUSH_BUDGET_MS + 1500, 'E-21 long start-up: a hook clock above the old ceiling still passes (start-up is not a wait)', `${bad.join(' ; ')} ${clockLine(r)}`);
    // the same git, budget not yet gone (600 ms delay): at most two note calls, each cut at 500 ms
    reset(hang);
    r = noteRun(gl, { wrap: hang, root, env: askEnv, delayMs: 600 });
    bad = judgeE21(r, hang, 'left');
    assert(bad.length === 0, 'E-21: a git that sleeps 5 s: at most two note calls, each cut at 500 ms', bad.join(' ; '));
    // R-18 control: with the switch the note's limit is 30 s, so the hook waits for git's 5 s sleep: the judge must see it and its text must say where the time went
    reset(hang);
    r = noteRun(gl, { wrap: hang, root, env: { ...askEnv, KG_PUSH_NO_DEADLINE: '1' }, delayMs: 2100 });
    bad = judgeE21(r, hang, 'gone');
    assert(bad.some(x => x.includes('5000 ms or more')) && bad.join(' ; ').includes('hook clock') && bad.join(' ; ').includes('timeline:'), 'E-21 control: a hook that waits for a 5 s git fails the judge, and the text holds `hook clock` and `timeline:`', bad.join(' ; '));
  } finally {
    try { chmodSync(join(root, 'head-unreadable', '.git', 'HEAD'), 0o644); } catch { /* not created */ }
    rmSync(root, { recursive: true, force: true });
  }
}

function partT(): void {
  console.error('\nPart T — BR-4: a teammate reads its own goal first, then its root\'s; the lead\'s goal file is never touched');
  if (!existsSync(cliJs)) { assert(false, 'dist/cli.js exists (run npm run build)'); return; }
  const proj = makeTempProject();
  const kgDir = join(proj, '.knowledge-graph');
  const raw = (args: string[], stdin: string) => runCliRaw(args, stdin, proj, { KG_GOAL_BEAD_CHECK_MS: '0' });
  raw(['session', 'set', 'LD-T1', 'name=lead'], '');
  raw(['session', 'set', 'TM-T1', 'parent_id=LD-T1'], '');
  writeSyncBead(kgDir, 'kgt-lead', 'open', 'Lead bead');
  writeSyncBead(kgDir, 'kgt-tm', 'open', 'Teammate bead');
  writeGoal(kgDir, 'LD-T1', { goal: 'lead goal', issue_ref: 'kgt-lead' });
  const tmGoal = writeGoal(kgDir, 'TM-T1', { goal: 'teammate goal', issue_ref: 'kgt-tm' }, { kind: 'epic', packet: 'tm-pkt' });
  assert(tmGoal.goal === 'teammate goal', 'fixture: the teammate has its own goal file next to the lead\'s');
  const leadBefore = readFileSync(join(kgDir, 'state', 'goals', 'LD-T1.json'), 'utf-8');

  const prime = raw(['prime'], JSON.stringify({ source: 'startup', session_id: 'TM-T1' }));
  assert(prime.out.includes('teammate goal') && !prime.out.includes('lead goal'), 'kg prime shows the teammate\'s own goal, not the lead\'s', prime.out.slice(0, 300));
  const ctx = raw(['context'], JSON.stringify({ prompt: 'ok', session_id: 'TM-T1' }));
  assert(ctx.out.includes('teammate goal') && !ctx.out.includes('lead goal'), 'kg context injects the teammate\'s own goal');
  const pre = raw(['goal', 'pre-edit'], JSON.stringify({ session_id: 'TM-T1', tool_input: { file_path: 'lib/x.dart' } }));
  assert(hookText(pre.out).includes('teammate goal') && !hookText(pre.out).includes('lead goal'), 'kg goal pre-edit shows the teammate\'s own goal');
  const leadPre = raw(['goal', 'pre-edit'], JSON.stringify({ session_id: 'LD-T1', tool_input: { file_path: 'lib/x.dart' } }));
  assert(hookText(leadPre.out).includes('lead goal') && !hookText(leadPre.out).includes('teammate goal'), 'the lead still reads its own goal');

  // a teammate with no goal of its own reads the lead's, as before (E-5)
  raw(['session', 'set', 'TM-T2', 'parent_id=LD-T1'], '');
  const noOwn = raw(['goal', 'pre-edit'], JSON.stringify({ session_id: 'TM-T2', tool_input: { file_path: 'lib/x.dart' } }));
  assert(hookText(noOwn.out).includes('lead goal'), 'E-5: a teammate with no goal of its own reads the lead\'s', noOwn.out + noOwn.err);
  // and its goal_set is still refused
  const refused = raw(['goal', 'bind'], JSON.stringify({ session_id: 'TM-T2', tool_name: 'mcp__knowledge-graph__goal_set', tool_input: { goal: 'nope' } }));
  assert(hookText(refused.out) === blk('goal', `Check: ${GOAL_NOT_CHANGED_CHECK}`) && readGoal(kgDir, 'TM-T2') === null && readGoal(kgDir, 'LD-T1')?.goal === 'lead goal', 'E-5: a teammate\'s goal_set is still refused');

  // stale check: the teammate's bead closes -> its own goal ends, the lead's stays
  writeSyncBead(kgDir, 'kgt-tm', 'closed', 'Teammate bead');
  const stale = raw(['goal', 'pre-edit'], JSON.stringify({ session_id: 'TM-T1', tool_input: { file_path: 'lib/x.dart' } }), );
  void stale;
  assert(readGoal(kgDir, 'TM-T1') === null && archivesOf(kgDir, 'TM-T1').length === 1 && readGoal(kgDir, 'LD-T1')?.goal === 'lead goal', 'the stale check ends the teammate\'s own goal on its bead\'s close, not the lead\'s', stale.out);
  writeSyncBead(kgDir, 'kgt-tm', 'open', 'Teammate bead');

  // on-close of the teammate's bead
  writeGoal(kgDir, 'TM-T1', { goal: 'teammate goal 2', issue_ref: 'kgt-tm' }, { kind: 'epic', packet: 'tm-pkt' });
  raw(['goal', 'on-close'], JSON.stringify({ session_id: 'TM-T1', tool_input: { issue_ref: 'kgt-tm' }, tool_response: envelope(true, {}) }));
  assert(readGoal(kgDir, 'TM-T1') === null && readGoal(kgDir, 'LD-T1')?.goal === 'lead goal', 'on-close of the teammate\'s bead ends its own goal, the lead\'s stays');
  assert(readFileSync(join(kgDir, 'state', 'goals', 'LD-T1.json'), 'utf-8') === leadBefore, 'the lead\'s goal file is byte for byte unchanged');
}


// ============================================================
// Part H — hook injections (knowle-qkylt3j): rules, named beads, stale, close count, drift, person rule, one goal line
// ============================================================
function partH(): void {
  console.error('\nPart H — rules, named beads, stale goal, drift, person rule');
  const proj = makeTempProject();
  const kgDir = join(proj, '.knowledge-graph');
  const tmpEnv = { TMPDIR: join(proj, '.tmp') };
  const raw = (args: string[], payload: Record<string, unknown>, env: Record<string, string> = {}) => runCliRaw(args, JSON.stringify(payload), proj, { ...tmpEnv, ...env });
  const bind = (sid: string, ti: Record<string, unknown>, extra: Record<string, unknown> = {}) => raw(['goal', 'bind'], { session_id: sid, tool_name: 'mcp__knowledge-graph__goal_set', tool_input: ti, ...extra });
  const clear = (sid: string, extra: Record<string, unknown> = {}) => raw(['goal', 'bind'], { session_id: sid, tool_name: 'mcp__knowledge-graph__goal_clear', tool_input: { reason: 'done' }, ...extra });
  const close = (sid: string, ref: string, extra: Record<string, unknown> = {}) => raw(['goal', 'on-close'], { session_id: sid, tool_input: { issue_ref: ref }, tool_response: envelope(true, {}), ...extra });
  const anchor = (sid: string, ref: string, extra: Record<string, unknown> = {}) => raw(['goal', 'on-anchor'], { session_id: sid, tool_input: { current_issue: ref }, tool_response: envelope(true, {}), ...extra });
  const edit = (sid: string) => raw(['goal', 'pre-edit'], { session_id: sid, tool_input: { file_path: 'lib/x.dart' } });
  const start = (sid: string, source = 'startup') => hookText(raw(['prime'], { source, session_id: sid, transcript_path: `/tmp/projects/${sid}.jsonl` }, { CLAUDE_CODE_MESSAGING_SOCKET: '', TMUX_PANE: '' }).out);
  const setAt = (sid: string, iso: string) => { const f = join(kgDir, 'state', 'goals', `${sid}.json`); const g = JSON.parse(readFileSync(f, 'utf-8')); g.set_at = iso; writeFileSync(f, JSON.stringify(g)); };

  // E-11 + E-47: rules carry, clear, and where they show
  bind('H1', { goal: 'goal one', rules: 'Root cause only' });
  assert(readGoal(kgDir, 'H1')?.rules === 'Root cause only', 'R-7: bind stores the rules');
  bind('H1', { goal: 'goal two' });
  assert(readGoal(kgDir, 'H1')?.rules === 'Root cause only' && readGoal(kgDir, 'H1')?.goal === 'goal two', 'E-11: a goal_set without rules keeps them');
  const sh = start('H1');
  assert(sh.includes('Rules: Root cause only') && sh.startsWith('<kg hook="start">'), 'E-47: the start shows the rules', sh);
  assert(!hookText(edit('H1').out).includes('Rules'), 'E-47: the edit hook shows no rules');
  const cl = clear('H1');
  assert(hookText(cl.out) === blk('goal', 'Check: goal cleared. Its rules: Root cause only') && readGoal(kgDir, 'H1') === null, 'E-22: the lead\'s goal_clear of a goal with rules prints the cleared line');
  bind('H1', { goal: 'goal three', rules: '' });   // daemon-tools R-5: without `rules: ""` the ended goal's rules would carry over
  assert(hookText(clear('H1').out) === '', 'E-22: no rules, no line');
  bind('H1', { goal: 'g', rules: 'r' });
  bind('H1', { goal: 'g2', rules: '' });
  assert(readGoal(kgDir, 'H1')?.rules === undefined, 'E-11: empty rules clear them');
  clear('H1');

  // E-27: a teammate's or subagent's goal_set leaves the file and set_at alone
  bind('HL', { goal: 'lead goal' });
  const before = readFileSync(join(kgDir, 'state', 'goals', 'HL.json'), 'utf-8');
  raw(['session', 'set', 'HT', 'parent_id=HL'], {});
  const tm = bind('HT', { goal: 'teammate goal' });
  const ag = bind('HL', { goal: 'x' }, { agent_id: 'ag1' });
  assert(hookText(tm.out) === blk('goal', `Check: ${GOAL_NOT_CHANGED_CHECK}`) && hookText(ag.out) === hookText(tm.out) && readFileSync(join(kgDir, 'state', 'goals', 'HL.json'), 'utf-8') === before, 'E-27: refused, file and set_at unchanged, the Check line printed');
  assert(hookText(bind('HL', { goal: 'lead goal' }).out) === '', 'E-27: the lead\'s goal_set prints nothing');
  clear('HL');

  // umbrella goal naming eight beads
  const refs = Array.from({ length: 8 }, (_, i) => `kgt-h00000${i + 1}`);
  refs.forEach((r) => writeSyncBead(kgDir, r, 'open', `Bead ${r}`));
  writeSyncBead(kgDir, 'kgt-hother', 'open', 'Other bead');
  bind('HU', { goal: `Finish ${refs.map((r) => r.slice(4)).join(' ')} and a because version` });
  const bare = (sid: string) => hookText(raw(['prime'], { source: 'startup', session_id: sid }, { CLAUDE_CODE_MESSAGING_SOCKET: '', TMUX_PANE: '' }).out);
  assert(!bare('HU').includes('named beads closed'), 'E-8/E-32: fresh goal, none closed: no stale line');
  // E-23, E-45: the first close prints the bare count; the goal file stays
  assert(hookText(close('HU', refs[0]).out) === blk('close', 'Check: 1 of 8 named beads closed') && readGoal(kgDir, 'HU') !== null, 'E-23/E-45: the first close counts itself although the sync folder still shows it open');
  // E-34: four closed in the sync folder, the fifth closes now
  refs.slice(0, 4).forEach((r) => writeSyncBead(kgDir, r, 'closed', `Bead ${r}`));
  assert(hookText(close('HU', refs[4]).out) === blk('close', 'Check: 5 of 8 named beads closed: goal_set to refresh, or goal_clear'), 'E-34: the fifth close of eight asks for a refresh');
  assert(hookText(close('HU', 'kgt-hother').out) === '' && readGoal(kgDir, 'HU') !== null, 'E-43: a bead the goal does not name: no line, the goal stays');
  raw(['session', 'set', 'HT2', 'parent_id=HU'], {});
  assert(hookText(close('HT2', refs[5]).out) === '' && hookText(close('HU', refs[5], { agent_id: 'ag1' }).out) === '', 'E-26: a teammate\'s or subagent\'s close prints no count or stale line');
  // the lead's full copies carry the stale line, a teammate's do not (E-31)
  assert(bare('HU').includes('Check: 4 of 8 named beads closed') === false && bare('HU').includes('5 of 8') === false, 'sync shows 4 of 8 closed: not above half, no stale line at the start');
  writeSyncBead(kgDir, refs[4], 'closed', 'x');
  assert(bare('HU').includes('Check: 5 of 8 named beads closed: goal_set to refresh, or goal_clear'), 'R-6: the lead\'s start carries the count stale line');
  assert(!bare('HT2').includes('named beads closed'), 'E-31: a teammate\'s full copy carries no stale line');
  // E-3 drift: anchor a bead the umbrella goal does not name, and a named one
  assert(hookText(anchor('HU', 'kgt-hother').out) === blk('anchor', 'Check: the goal does not name kgt-hother: goal_set to add it, or go on'), 'R-5: the anchor of an unnamed bead prints the drift line');
  assert(hookText(anchor('HU', refs[6]).out) === '' && hookText(anchor('HT2', 'kgt-hother').out) === '' && hookText(anchor('HU', 'kgt-hother', { agent_id: 'ag1' }).out) === '', 'R-5/E-43: a named bead, a teammate and a subagent get nothing');
  // E-5, E-33: no goal -> the two-line offer for the lead only
  clear('HU');
  assert(hookText(anchor('HU', 'kgt-hother').out).includes('Several beads: goal_set {goal, rules} without issue_ref'), 'R-3: the lead with no goal gets the two-line offer');
  assert(hookText(anchor('HT2', 'kgt-hother').out) === '' && hookText(anchor('HU', 'kgt-hother', { agent_id: 'ag1' }).out) === '', 'E-5: a teammate and a subagent get no goal line');
  // E-7: no sync folder -> no drift, no count, the goal stays
  const proj2 = makeTempProject();
  const kg2 = join(proj2, '.knowledge-graph');
  writeGoal(kg2, 'HN', { goal: 'Finish abcdefg and hijklmn' });
  const r2 = runCliRaw(['goal', 'on-anchor'], JSON.stringify({ session_id: 'HN', tool_input: { current_issue: 'kgt-zzz' }, tool_response: envelope(true, {}) }), proj2, tmpEnv);
  assert(r2.code === 0 && hookText(r2.out) === '' && readGoal(kg2, 'HN') !== null, 'E-7: an empty sync folder: no drift line, the goal stays');

  // E-36/E-8: 26 hours old, one closed: exactly the age line; a goal naming no bead: age line only
  bind('HA', { goal: `Finish ${refs.slice(0, 4).map((r) => r.slice(4)).join(' ')}` });
  refs.slice(0, 4).forEach((r, i) => writeSyncBead(kgDir, r, i === 0 ? 'closed' : 'open', `Bead ${r}`));
  setAt('HA', new Date(Date.now() - 26 * 3_600_000).toISOString());
  assert(bare('HA').includes('Check: goal set 26 hours ago: goal_set to refresh, or goal_clear'), 'E-36: one of four closed, 26 hours old: exactly the age line');
  bind('HB', { goal: 'no bead named here' });
  setAt('HB', new Date(Date.now() - 25 * 3_600_000).toISOString());
  assert(bare('HB').includes('Check: goal set 25 hours ago: goal_set to refresh, or goal_clear') && hookText(anchor('HB', 'kgt-hother').out) === '', 'E-8: a goal naming no bead, 25 hours old: the age line, anchoring prints nothing');
  // a goal_set restarts the clock (BR-4)
  bind('HB', { goal: 'no bead named here' });
  assert(!bare('HB').includes('hours ago'), 'E-11: a lead write restarts the clock');

  // prompt hook: rule line, person record, hits skipped, nothing to say
  const tr = join(proj, 'tr-h.jsonl');
  writeTranscript(tr, 1000, 0, 0);
  const prompt = (sid: string, text: string, extra: Record<string, unknown> = {}) => raw(['context'], { prompt: text, session_id: sid, transcript_path: tr, ...extra });
  bind('HP', { goal: 'prompt goal' });
  const p1 = prompt('HP', 'từ giờ không được retry test');
  assert(hookText(p1.out).startsWith('<kg hook="prompt">') && hookText(p1.out).includes('Goal: prompt goal') && hookText(p1.out).includes(`Check: ${PERSON_RULE_LINE}`), 'R-8: the due goal and the rule line');
  assert(readPersonPrompts('HP', tmpEnv).some((r) => r.words === 'từ giờ không được retry test'), 'R-8: the person record holds the words, written first');
  assert(prompt('HP', 'ok').out === '', 'E-16: nothing to say: no output at all');
  assert(hookText(prompt('HP', 'never retry').out) === blk('prompt', `Check: ${PERSON_RULE_LINE}`), 'E-28: a short rule message still gets the rule line');
  const sys = '<cross-session-message from="x">từ giờ luôn chạy full suite</cross-session-message>';
  const p3 = prompt('HP', sys);
  assert(p3.out === '' && !readPersonPrompts('HP', tmpEnv).some((r) => r.words === sys), 'E-14: a cross-session message: no rule line, no hits, and no person record (knowle-z2lrhvq: it is never the person)');
  raw(['session', 'set', 'HPT', 'parent_id=HP'], {});
  assert(prompt('HPT', 'từ giờ luôn chạy full suite').out.includes('Check:') === false, 'E-15: a teammate gets no rule line');
  assert(hookText(prompt('HP', 'phải không?').out) === '', 'E-13: a question never matches');
  clear('HP');
  assert(hookText(prompt('HP', 'rule: always test first').out) === blk('prompt', `Check: ${PERSON_RULE_LINE_NO_GOAL}`), 'E-24: no goal gives the no-goal form');
  // E-38: daemon down / broken input
  assert(prompt('HP', 'chạy test tiếp đi nhé').code === 0 && raw(['context'], {}).code !== 99, 'E-38: no daemon: exits 0');

  // edit hook: one goal line, same on a second edit, no warning (E-21, E-42, E-17)
  bind('HE', { goal: 'Hoàn thành mọi bead mở để KG sẵn sàng sản xuất. '.repeat(8) + '\nline two' });
  const e1 = hookText(edit('HE').out);
  const e2 = hookText(edit('HE').out);
  const gl = e1.split('\n').filter((l) => l.startsWith('Goal:'));
  assert(gl.length === 1 && Buffer.byteLength(gl[0]) <= 160 && gl[0].endsWith('…') && e1 === e2 && !e1.includes('CHECK BEFORE PROCEEDING'), 'E-17/E-21/E-42: one goal line of at most 160 bytes, the same on the next edit, no warning', e1);
  assert(!/^#|\*\*/m.test(e1 + sh), 'R-9: no heading or bold in the hook output');
}

/** Part R (packet daemon-tools, item 27): standing rules survive the end of a goal. */
function partR(): void {
  console.error('\nPart R — rules after an ended goal (daemon-tools R-5)');
  const kgDir = makeTempKgDir();
  writeGoal(kgDir, 'S', { goal: 'g1', rules: 'root cause only' });
  archiveGoal(kgDir, 'S', 'cleared');
  assert(writeGoal(kgDir, 'S', { goal: 'g2' }).rules === 'root cause only', 'R-5: after goal_clear, a goal with no rules takes the rules of the ended goal');
  archiveGoal(kgDir, 'S', 'knowle-abc1234 closed');
  assert(writeGoal(kgDir, 'S', { goal: 'g3' }).rules === 'root cause only', 'R-5: the same after a bead close');
  archiveGoal(kgDir, 'S', 'cleared');
  const none = writeGoal(kgDir, 'S', { goal: 'g4', rules: '' });
  assert(none.rules === undefined, 'E-4: rules "" after an ended goal give no rules');
  archiveGoal(kgDir, 'S', 'cleared');
  assert(writeGoal(kgDir, 'S', { goal: 'g5' }).rules === undefined, 'R-5: an archive without rules gives none (the newest archive decides)');
  archiveGoal(kgDir, 'S', 'cleared');
  writeGoal(kgDir, 'S', { goal: 'g6', rules: 'newest rules' });
  archiveGoal(kgDir, 'S', 'cleared');
  assert(writeGoal(kgDir, 'S', { goal: 'g7' }).rules === 'newest rules', 'R-5: with several archives the newest one decides');
  assert(writeGoal(kgDir, 'T', { goal: 'other session' }).rules === undefined, 'E-5: another session\'s ended goal gives no rules');
  writeGoal(kgDir, 'U', { goal: 'live', rules: 'live rules' });
  assert(writeGoal(kgDir, 'U', { goal: 'live2' }).rules === 'live rules', 'R-5: a live goal being replaced passes its rules on as today');
}

async function main(): Promise<void> {
  partA();
  partB();
  partW();
  partT();
  partS();
  partN();
  partNLayouts();
  partH();
  partR();
  await partC();
  console.error(`\n${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}
main().catch((e) => { console.error('Fatal error:', e); process.exit(1); });
