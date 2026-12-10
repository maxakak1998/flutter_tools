#!/usr/bin/env npx tsx

/**
 * W1 hooks (workflow-tools spec 4.3, 7, 9; rulings WT-4, WT-10). Installs the generated hooks with
 * scripts/setup-hooks.sh into a TEMP project and feeds each script its event JSON. Needs bash + jq.
 * Marker files go to a temp TMPDIR, never the real one. The doctor part (plan task A6) needs `npm run build`.
 */

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { spawnSync } from 'child_process';
import { dirname, join, resolve } from 'path';
import { tmpdir } from 'os';
import { fileURLToPath } from 'url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ok   ${name}`); passed++; }
  else { console.error(`  FAIL ${name}${detail ? ` -- ${detail}` : ''}`); failed++; }
}

/** A temp project (with config.json, so kg_find_dir finds it) and the hooks installed by setup-hooks.sh. */
function installProject(): string {
  const proj = mkdtempSync(join(tmpdir(), 'kg-wf-hooks-'));
  mkdirSync(join(proj, '.knowledge-graph'), { recursive: true });
  writeFileSync(join(proj, '.knowledge-graph', 'config.json'), JSON.stringify({ version: 1, project_id: 'wf-hooks-test', project_name: 'wf-hooks-test' }) + '\n');
  const r = spawnSync('bash', [join(ROOT, 'scripts', 'setup-hooks.sh')], { cwd: proj, encoding: 'utf-8' });
  if (r.status !== 0) throw new Error(`setup-hooks.sh failed: ${(r.stderr || r.stdout).slice(-400)}`);
  return proj;
}

function runHook(proj: string, script: string, payload: unknown, tmp: string): { code: number; out: string; err: string } {
  const r = spawnSync('bash', [join(proj, '.claude', 'hooks', script)], {
    cwd: proj,
    input: typeof payload === 'string' ? payload : JSON.stringify(payload),
    encoding: 'utf-8',
    env: { ...process.env, CLAUDE_PROJECT_DIR: proj, TMPDIR: tmp },
  });
  return { code: r.status ?? -1, out: r.stdout ?? '', err: r.stderr ?? '' };
}

/** additionalContext when stdout is exactly one hook JSON for `event`, else null. */
function contextOf(out: string, event: string): string | null {
  try {
    const o = JSON.parse(out.trim());
    const h = o?.hookSpecificOutput;
    return h?.hookEventName === event && typeof h.additionalContext === 'string' ? h.additionalContext : null;
  } catch {
    return null;
  }
}

function markerDir(tmp: string): string {
  return join(tmp, `claude-kg-hooks-${process.getuid!()}`);
}

// ---------------------------------------------------------------- nudges (F1, WT-4)
function partNudges(proj: string, tmp: string): void {
  console.error('\n[nudges] reach the model through additionalContext; nothing on stderr');
  let r = runHook(proj, 'kg-nudge-plan-capture.sh', {
    session_id: 'N1', hook_event_name: 'PostToolUse', tool_name: 'ExitPlanMode',
    tool_input: { planFilePath: '/tmp/in-input.md' }, tool_response: { plan: '# p', filePath: '/tmp/plan-w1.md' },
  }, tmp);
  let ctx = contextOf(r.out, 'PostToolUse');
  assert(r.code === 0 && r.err === '' && ctx !== null, 'plan nudge: valid PostToolUse JSON, exit 0, no stderr', r.out + r.err);
  assert(!!ctx && ctx.includes('state_save_plan {source_path: "/tmp/plan-w1.md"}'), 'plan nudge: ready state_save_plan call with the plan path');
  assert(!!ctx && ctx.includes('decision_record') && ctx.includes('state_task_upsert') && ctx.includes('goal_set'), 'plan nudge: names decision_record, state_task_upsert (outside a packet), goal_set');
  r = runHook(proj, 'kg-nudge-plan-capture.sh', { session_id: 'N1', hook_event_name: 'PostToolUse', tool_name: 'ExitPlanMode', tool_input: { planFilePath: '/tmp/in-input.md' }, tool_response: {} }, tmp);
  assert((contextOf(r.out, 'PostToolUse') ?? '').includes('source_path: "/tmp/in-input.md"'), 'plan nudge: falls back to tool_input.planFilePath');

  for (const tool of ['Agent', 'Task']) {
    r = runHook(proj, 'kg-nudge-subagent-learning.sh', { session_id: 'N1', hook_event_name: 'PostToolUse', tool_name: tool, tool_response: { status: 'completed', content: [] } }, tmp);
    ctx = contextOf(r.out, 'PostToolUse');
    assert(r.code === 0 && r.err === '' && !!ctx && ctx.includes('life_store {content, metadata:'), `WT-4: PostToolUse ${tool} completed -> lead gets the ready life_store call`, r.out + r.err);
    r = runHook(proj, 'kg-nudge-subagent-learning.sh', { session_id: 'N1', hook_event_name: 'PostToolUse', tool_name: tool, tool_response: { status: 'async_launched', agentId: 'a1' } }, tmp);
    assert(r.code === 0 && r.out === '' && r.err === '', `WT-4: PostToolUse ${tool} async_launched -> silent`);
  }
  r = runHook(proj, 'kg-nudge-subagent-learning.sh', { session_id: 'N1', hook_event_name: 'SubagentStop', agent_id: 'a1', stop_hook_active: false }, tmp);
  ctx = contextOf(r.out, 'SubagentStop');
  assert(r.code === 0 && r.err === '' && !!ctx && ctx.includes('life_store'), 'WT-4: SubagentStop -> the subagent gets the nudge');
  assert(!!ctx && ctx.includes('repeating your full final report unchanged') && !ctx.includes('just end'), 'MED-2: SubagentStop text makes the subagent repeat its full final report, no "just end" invitation', ctx ?? '');
  r = runHook(proj, 'kg-nudge-subagent-learning.sh', { session_id: 'N1', hook_event_name: 'SubagentStop', agent_id: 'a1', stop_hook_active: true }, tmp);
  assert(r.code === 0 && r.out === '' && r.err === '', 'WT-4: SubagentStop with stop_hook_active -> nothing (once only)');
  r = runHook(proj, 'kg-nudge-subagent-learning.sh', 'not json', tmp);
  assert(r.code === 0 && r.out === '' && r.err === '', 'subagent nudge: garbage input -> silent exit 0');
}

// ---------------------------------------------------------------- Stop hook (F2, 11.4)
function partStop(proj: string, tmp: string): void {
  console.error('\n[stop] stop_hook_active guard; stays silent to the model; names state_set_context');
  mkdirSync(markerDir(tmp), { recursive: true });
  writeFileSync(join(markerDir(tmp), 'kg-code-edits-ST1'), 'lib/a\nlib/b\nlib/c\n');
  let r = runHook(proj, 'kg-learning-capture-check.sh', { session_id: 'ST1', hook_event_name: 'Stop', stop_hook_active: true }, tmp);
  assert(r.code === 0 && r.out === '' && r.err === '', 'Stop hook with stop_hook_active:true prints nothing');
  r = runHook(proj, 'kg-learning-capture-check.sh', { session_id: 'ST1', hook_event_name: 'Stop', stop_hook_active: false }, tmp);
  assert(r.code === 0 && r.out === '', 'Stop hook stays silent to the model (no stdout)');
  assert(r.err.includes('state_set_context {focus, next_step}') && !r.err.includes('state_checkpoint'), 'Stop texts name state_set_context, not state_checkpoint', r.err.slice(0, 400));
}

// ---------------------------------------------------------------- consult marker (WT-10)
function partConsult(proj: string, tmp: string): void {
  console.error('\n[consult] the Bash marker is set only by a kg query/list that succeeded');
  const marker = join(markerDir(tmp), 'kg-consulted-C1');
  const bash = (command: string, tool_response: unknown) =>
    runHook(proj, 'kg-mark-consulted-bash.sh', { session_id: 'C1', hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command }, tool_response }, tmp);
  rmSync(marker, { force: true });
  let r = bash("kg query 'goal lifecycle'", { stdout: '\nResults for "goal lifecycle" (3 hits)\n', stderr: '', interrupted: false });
  assert(r.code === 0 && existsSync(marker), 'marker set after a successful kg query');
  rmSync(marker, { force: true });
  bash("kg query 'x' 2>&1 | head -5", { stdout: 'Daemon not running. Start with: kg serve\n', stderr: '', interrupted: false });
  assert(!existsSync(marker), 'no marker when kg query failed (a pipeline hid the exit code)');
  bash("kg query 'x'", 'Exit code 1\nDaemon not running. Start with: kg serve');
  assert(!existsSync(marker), 'no marker for an error-string tool_response');
  bash('ls -la', { stdout: 'Results for "x"', stderr: '' });
  assert(!existsSync(marker), 'no marker for a command that is not kg query/list');
  bash('kg list', { stdout: '\nID  Domain\n\n2 chunk(s)\n', stderr: '' });
  assert(existsSync(marker), 'marker set after a successful kg list');
  rmSync(marker, { force: true });
  bash("kg query 'nothing here'", { stdout: 'No results for "nothing here".\n', stderr: '' });
  assert(existsSync(marker), 'a query with no hits still counts as consulted');
}

// ---------------------------------------------------------------- consult circuit breaker (LOW-4)
function partBreaker(proj: string, tmp: string): void {
  console.error('\n[breaker] a failed Bash kg query/list opens the consult circuit breaker like the MCP failure');
  const breaker = join(markerDir(tmp), 'kg-consult-failed-B1');
  const fail = (tool_name: string, command?: string) =>
    runHook(proj, 'kg-tool-failure.sh', { session_id: 'B1', hook_event_name: 'PostToolUseFailure', tool_name, tool_input: command ? { command } : {}, error: 'Exit code 1\nDaemon not running. Start with: kg serve' }, tmp);
  const edit = () =>
    runHook(proj, 'kg-require-consult-before-edit.sh', { session_id: 'B1', hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: join(proj, 'src', 'a.ts') } }, tmp);
  rmSync(breaker, { force: true });
  assert(edit().code === 2, 'control: with no consult and no breaker the edit is BLOCKED');
  fail('Bash', 'ls -la');
  assert(!existsSync(breaker), 'a failed Bash command that is not kg query/list does not open the breaker');
  let r = fail('Bash', "kg query 'x'");
  assert(existsSync(breaker), 'a failed Bash kg query opens the breaker');
  assert(r.code === 0 && r.out === '', 'the Bash failure branch stays silent (no remediation noise)', r.out);
  assert(edit().code === 0, 'with the breaker open the next edit passes the gate');
  rmSync(breaker, { force: true });
  fail('Bash', 'kg list');
  assert(existsSync(breaker), 'a failed Bash kg list opens the breaker');
  rmSync(breaker, { force: true });
  fail('mcp__knowledge-graph__knowledge_query');
  assert(existsSync(breaker), 'MCP knowledge_query failure still opens the breaker (unchanged)');
}

// ---------------------------------------------------------------- markers keyed by actor (C1, S4)
function partActor(proj: string, tmp: string): void {
  console.error('\n[actor] markers are keyed by session_id plus agent_id: a subagent and its lead never share one');
  const dir = markerDir(tmp);
  mkdirSync(dir, { recursive: true });
  const m = (name: string, key: string) => join(dir, `kg-${name}-${key}`);
  const file = join(proj, 'src', 'a.ts');
  const edit = (pre: boolean, sid: string, aid?: string) =>
    runHook(proj, pre ? 'kg-require-consult-before-edit.sh' : 'kg-clear-consulted-after-edit.sh',
      { session_id: sid, ...(aid ? { agent_id: aid } : {}), hook_event_name: pre ? 'PreToolUse' : 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: file } }, tmp);
  const consult = (sid: string, aid?: string) =>
    runHook(proj, 'kg-mark-consulted.sh', { session_id: sid, ...(aid ? { agent_id: aid } : {}), hook_event_name: 'PostToolUse', tool_name: 'mcp__knowledge-graph__knowledge_query' }, tmp);

  // a) kg_marker_key
  const key = (payload: unknown) => {
    const r = spawnSync('bash', ['-c', '. "$1"; kg_marker_key "$2"', '_', join(proj, '.claude', 'hooks', 'kg-lib.sh'), JSON.stringify(payload)], { encoding: 'utf-8' });
    return { code: r.status ?? -1, out: r.stdout ?? '' };
  };
  let k = key({});
  assert(k.code === 1 && k.out === '', 'a) kg_marker_key {} -> nothing, status 1', JSON.stringify(k));
  k = key({ session_id: 'S' });
  assert(k.code === 0 && k.out === 'S\n', 'a) kg_marker_key {session_id} -> S', JSON.stringify(k));
  k = key({ session_id: 'S', agent_id: 'A' });
  assert(k.code === 0 && k.out === 'S-A\n', 'a) kg_marker_key {session_id, agent_id} -> S-A', JSON.stringify(k));
  k = key({ session_id: 'S', agent_id: null });
  assert(k.out === 'S\n', 'a) a null agent_id (the lead) -> S', JSON.stringify(k));

  // b) replay of 01-consult-marker-replay: the lead consulted, a subagent that never did is blocked
  consult('S');
  assert(existsSync(m('consulted', 'S')) && !existsSync(m('consulted', 'S-A')), 'b) the lead\'s query writes kg-consulted-S only');
  assert(edit(true, 'S', 'A').code === 2, 'b) subagent A edit is BLOCKED although the lead consulted');
  assert(edit(true, 'S').code === 0, 'b) the lead\'s own edit passes');
  // c) A consults: A passes; the lead without its own consult stays blocked
  consult('S', 'A');
  assert(existsSync(m('consulted', 'S-A')), 'c) A\'s query writes kg-consulted-S-A');
  assert(edit(true, 'S', 'A').code === 0, 'c) A\'s edit is allowed after A consulted');
  rmSync(m('consulted', 'S'), { force: true });
  assert(edit(true, 'S').code === 2, 'c) the lead without its own consult is blocked although A consulted');
  // d) A's clear-after-edit removes only A's marker
  consult('S');
  edit(false, 'S', 'A');
  assert(!existsSync(m('consulted', 'S-A')) && existsSync(m('consulted', 'S')), 'd) A\'s clear-after-edit removes kg-consulted-S-A and keeps kg-consulted-S');
  // e) A's failed query opens the breaker for A only
  rmSync(m('consulted', 'S'), { force: true });
  runHook(proj, 'kg-tool-failure.sh', { session_id: 'S', agent_id: 'A', hook_event_name: 'PostToolUseFailure', tool_name: 'mcp__knowledge-graph__knowledge_query', error: 'boom' }, tmp);
  assert(existsSync(m('consult-failed', 'S-A')) && !existsSync(m('consult-failed', 'S')), 'e) A\'s failed query writes kg-consult-failed-S-A only');
  assert(edit(true, 'S', 'A').code === 0 && edit(true, 'S').code === 2, 'e) the breaker lets A through; the lead stays blocked');
  rmSync(m('consult-failed', 'S-A'), { force: true });

  // f) a tracked edit goes to code-edits-S-A; Stop counts none for the lead
  rmSync(m('code-edits', 'S'), { force: true });
  runHook(proj, 'kg-track-code-edits.sh', { session_id: 'S', agent_id: 'A', hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: join(proj, 'lib', 'features', 'x', 'a.dart') } }, tmp);
  assert(existsSync(m('code-edits', 'S-A')) && !existsSync(m('code-edits', 'S')), 'f) A\'s tracked edit lands in kg-code-edits-S-A, not the lead\'s file');
  const stop = runHook(proj, 'kg-learning-capture-check.sh', { session_id: 'S', hook_event_name: 'Stop', stop_hook_active: false }, tmp);
  assert(stop.code === 0 && !/Edited [1-9]/.test(stop.err), 'f) Stop counts 0 edits for the lead', stop.err.slice(0, 200));

  // g) SubagentStop(A) removes only the *-S-A markers
  for (const name of ['consulted', 'consult-failed', 'domains-checked', 'plan-reviewed', 'tool-used', 'code-edits', 'state-used']) {
    writeFileSync(m(name, 'S-A'), 'x\n');
    writeFileSync(m(name, 'S'), 'x\n');
  }
  runHook(proj, 'kg-session-end-cleanup.sh', { session_id: 'S', agent_id: 'A', hook_event_name: 'SubagentStop' }, tmp);
  const names = ['consulted', 'consult-failed', 'domains-checked', 'plan-reviewed', 'tool-used', 'code-edits', 'state-used'];
  assert(names.every((n) => !existsSync(m(n, 'S-A'))) && names.every((n) => existsSync(m(n, 'S'))), 'g) SubagentStop(A) removes the 7 *-S-A markers and none of the lead\'s');
  runHook(proj, 'kg-session-end-cleanup.sh', { session_id: 'S', hook_event_name: 'SubagentStop' }, tmp);
  assert(names.every((n) => existsSync(m(n, 'S'))), 'g) a SubagentStop without agent_id removes nothing');

  // h) SessionEnd(S) removes S and S-*, keeps another session T
  for (const name of names) { writeFileSync(m(name, 'S-B'), 'x\n'); writeFileSync(m(name, 'T'), 'x\n'); writeFileSync(m(name, 'T-A'), 'x\n'); }
  runHook(proj, 'kg-session-end-cleanup.sh', { session_id: 'S', hook_event_name: 'SessionEnd' }, tmp);
  assert(names.every((n) => !existsSync(m(n, 'S')) && !existsSync(m(n, 'S-B'))), 'h) SessionEnd(S) removes kg-*-S and kg-*-S-*');
  assert(names.every((n) => existsSync(m(n, 'T')) && existsSync(m(n, 'T-A'))), 'h) SessionEnd(S) keeps session T');

  // i) SessionStart: resume and startup clear S; compact keeps it
  writeFileSync(m('consulted', 'S'), 'x\n');
  runHook(proj, 'kg-session-end-cleanup.sh', { session_id: 'S', hook_event_name: 'SessionStart', source: 'compact' }, tmp);
  assert(existsSync(m('consulted', 'S')), 'i) SessionStart(compact) keeps the markers');
  runHook(proj, 'kg-session-end-cleanup.sh', { session_id: 'S', hook_event_name: 'SessionStart', source: 'resume' }, tmp);
  assert(!existsSync(m('consulted', 'S')), 'i) SessionStart(resume) clears S');
  writeFileSync(m('consulted', 'S'), 'x\n');
  runHook(proj, 'kg-session-end-cleanup.sh', { session_id: 'S', hook_event_name: 'SessionStart', source: 'startup' }, tmp);
  assert(!existsSync(m('consulted', 'S')), 'i) SessionStart(startup) clears S');

  // fail-open: no session_id -> every marker hook exits 0 and writes nothing
  const before = existsSync(dir) ? readdirSync(dir).length : 0;
  const r = runHook(proj, 'kg-mark-consulted.sh', { hook_event_name: 'PostToolUse' }, tmp);
  assert(r.code === 0 && (existsSync(dir) ? readdirSync(dir).length : 0) === before, 'no session_id: the marker hook exits 0 and writes nothing');
}

// ---------------------------------------------------------------- registrations + removal
const W1_REGS: Array<{ event: string; matcher: string; cmd: string }> = [
  { event: 'PostToolUseFailure', matcher: 'Bash', cmd: '.claude/hooks/kg-tool-failure.sh' },
  { event: 'PostToolUse', matcher: 'mcp__knowledge-graph__goal_clear', cmd: 'kg goal bind' },
  { event: 'PostToolUse', matcher: 'mcp__knowledge-graph__issue_close', cmd: 'kg goal on-close' },
  { event: 'PostToolUse', matcher: 'mcp__knowledge-graph__state_set_context', cmd: 'kg goal on-anchor' },
  { event: 'PostToolUse', matcher: 'Agent', cmd: '.claude/hooks/kg-nudge-subagent-learning.sh' },
  { event: 'PostToolUse', matcher: 'Task', cmd: '.claude/hooks/kg-nudge-subagent-learning.sh' },
  { event: 'SubagentStop', matcher: '', cmd: '.claude/hooks/kg-nudge-subagent-learning.sh' },
  { event: 'PostToolUse', matcher: 'ExitPlanMode', cmd: '.claude/hooks/kg-nudge-plan-capture.sh' },
  // F2 (C1): actor-keyed marker cleanup on three events
  { event: 'SessionEnd', matcher: '', cmd: '.claude/hooks/kg-session-end-cleanup.sh' },
  { event: 'SubagentStop', matcher: '', cmd: '.claude/hooks/kg-session-end-cleanup.sh' },
  { event: 'SessionStart', matcher: '', cmd: '.claude/hooks/kg-session-end-cleanup.sh' },
];

function countReg(settings: any, event: string, matcher: string, cmd: string): number {
  let n = 0;
  for (const entry of settings?.hooks?.[event] ?? []) {
    if ((entry.matcher ?? '') !== matcher) continue;
    for (const h of entry.hooks ?? []) if (h.command === cmd || String(h.command).endsWith(cmd)) n++;
  }
  return n;
}

function partRegistrations(proj: string): void {
  console.error('\n[install] registered once after two runs; remove-hooks removes them');
  const again = spawnSync('bash', [join(ROOT, 'scripts', 'setup-hooks.sh')], { cwd: proj, encoding: 'utf-8' });
  assert(again.status === 0, 'setup-hooks.sh runs a second time');
  const settingsFile = join(proj, '.claude', 'settings.local.json');
  const settings = JSON.parse(readFileSync(settingsFile, 'utf-8'));
  for (const reg of W1_REGS) {
    const n = countReg(settings, reg.event, reg.matcher, reg.cmd);
    assert(n === 1, `registered exactly once: ${reg.cmd} @ ${reg.event}:${reg.matcher || '(all)'}`, `count ${n}`);
  }
  const rm = spawnSync('bash', [join(ROOT, 'scripts', 'remove-hooks.sh')], { cwd: proj, encoding: 'utf-8' });
  assert(rm.status === 0, 'remove-hooks.sh succeeds', (rm.stderr || rm.stdout).slice(-300));
  const after = JSON.parse(readFileSync(settingsFile, 'utf-8'));
  for (const reg of W1_REGS) {
    assert(countReg(after, reg.event, reg.matcher, reg.cmd) === 0, `removed: ${reg.cmd} @ ${reg.event}:${reg.matcher || '(all)'}`);
  }
}

// ---------------------------------------------------------------- doctor (A6)
function partDoctor(): void {
  console.error('\n[doctor] lists the W1 registrations, flags an invisible nudge');
  const cliJs = join(ROOT, 'dist', 'cli.js');
  if (!existsSync(cliJs)) { assert(false, 'dist/cli.js exists (run npm run build)'); return; }
  const proj = installProject();
  try {
    const doctor = () => spawnSync(process.execPath, [cliJs, 'doctor'], {
      cwd: proj, encoding: 'utf-8',
      // A closed port: the Ollama check fails fast and never touches the real server.
      env: { ...process.env, CLAUDE_PROJECT_DIR: proj, OLLAMA_URL: 'http://127.0.0.1:9', KG_SESSIONS_DIR: join(proj, '.sessions') },
    }).stdout ?? '';
    const out = doctor().replace(/\x1b\[[0-9;]*m/g, '');
    const gate = out.match(/Gate hooks: (\d+)\/(\d+) registered/);
    assert(!!gate && gate[1] === gate[2] && Number(gate[2]) >= 17, 'doctor: every gate hook registered, W1 ones included', out.split('\n').filter((l) => l.includes('Gate hooks')).join(' '));
    assert(/Nudges: reach the model/.test(out), 'doctor: installed nudges reach the model');
    writeFileSync(join(proj, '.claude', 'hooks', 'kg-nudge-plan-capture.sh'), '#!/bin/bash\necho "[Session-State] save the plan" >&2\nexit 0\n');
    const out2 = doctor().replace(/\x1b\[[0-9;]*m/g, '');
    assert(out2.includes('nudge invisible: kg-nudge-plan-capture.sh'), 'doctor flags a nudge without additionalContext');
  } finally {
    rmSync(proj, { recursive: true, force: true });
  }
}

function main(): void {
  console.error('W1 workflow hooks test');
  console.error('='.repeat(50));
  if (spawnSync('jq', ['--version']).status !== 0) { assert(false, 'jq is installed (required by the hooks)'); }
  else {
    const proj = installProject();
    const tmp = mkdtempSync(join(tmpdir(), 'kg-wf-markers-'));
    try {
      partNudges(proj, tmp);
      partStop(proj, tmp);
      partConsult(proj, tmp);
      partBreaker(proj, tmp);
      partActor(proj, tmp);
      partRegistrations(proj);
    } catch (e) {
      console.error(`  CRASH ${e instanceof Error ? e.stack : e}`);
      failed++;
    } finally {
      rmSync(proj, { recursive: true, force: true });
      rmSync(tmp, { recursive: true, force: true });
    }
  }
  partDoctor();
  console.error('='.repeat(50));
  console.error(`\nResults: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

main();
