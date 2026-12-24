#!/usr/bin/env npx tsx

/**
 * W1 hooks (workflow-tools spec 4.3, 7, 9; rulings WT-4, WT-10). Installs the generated hooks with
 * scripts/setup-hooks.sh into a TEMP project and feeds each script its event JSON. Needs bash + jq.
 * Marker files go to a temp TMPDIR, never the real one. The doctor part (plan task A6) needs `npm run build`.
 */

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, copyFileSync, symlinkSync } from 'fs';
import { isRetiredHookRegistration } from '../src/artifacts.js';
import { execSync, spawnSync } from 'child_process';
import { dirname, join, resolve } from 'path';
import { tmpdir } from 'os';
import { fileURLToPath } from 'url';
import { installArtifacts, retireHooksInProject } from '../src/artifacts.js';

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

  r = runHook(proj, 'kg-nudge-plan-capture.sh', { session_id: 'N1', hook_event_name: 'PostToolUse', tool_name: 'ExitPlanMode', tool_response: { filePath: '/tmp/p.md' } }, tmp);
  const reminder = contextOf(r.out, 'PostToolUse') ?? '';
  const calls = ['state_save_plan', 'decision_record', 'state_task_upsert', 'goal_set', 'knowledge_store'];
  assert(calls.every((c) => reminder.includes(c)) && reminder.length <= 653, 'R-6: the reminder after a plan holds its five calls within 653 characters', `${reminder.length}: ${reminder}`);
  const extra = reminder.split('\n').find((l) => l.includes('knowledge_store')) ?? '';
  assert(extra.length <= 130 && extra.includes('kg query') && extra.includes('confirmed'), 'R-6: the knowledge_store line: at most 130 characters, only a new rule the user confirmed', extra);
  const settings = JSON.parse(readFileSync(join(proj, '.claude', 'settings.local.json'), 'utf-8'));
  assert(!(settings.hooks.PreToolUse ?? []).some((e: { matcher?: string }) => (e.matcher ?? '').includes('ExitPlanMode')), 'R-6: nothing is registered before leaving planning, so the first try passes');

  for (const tool of ['Agent', 'Task']) {
    r = runHook(proj, 'kg-nudge-subagent-learning.sh', { session_id: 'N1', hook_event_name: 'PostToolUse', tool_name: tool, tool_response: { status: 'completed', content: [] } }, tmp);
    ctx = contextOf(r.out, 'PostToolUse');
    assert(r.code === 0 && r.err === '' && !!ctx && ctx.includes('life_store {content, metadata:'), `WT-4: PostToolUse ${tool} completed -> lead gets the ready life_store call`, r.out + r.err);
    r = runHook(proj, 'kg-nudge-subagent-learning.sh', { session_id: 'N1', hook_event_name: 'PostToolUse', tool_name: tool, tool_response: { status: 'async_launched', agentId: 'a1' } }, tmp);
    assert(r.code === 0 && r.out === '' && r.err === '', `WT-4: PostToolUse ${tool} async_launched -> silent`);
  }
  r = runHook(proj, 'kg-nudge-subagent-learning.sh', { session_id: 'N1', hook_event_name: 'SubagentStart', agent_id: 'a1' }, tmp);
  ctx = contextOf(r.out, 'SubagentStart');
  assert(r.code === 0 && r.err === '' && !!ctx && ctx.length <= 380, 'R-7: SubagentStart -> the helper gets at most 380 characters', `${ctx?.length}: ${ctx}`);
  assert(!!ctx && ctx.includes('life_store {content, metadata:') && ctx.includes('decision_record {content, summary, domain, keywords, work}') && !/repeat|final report/i.test(ctx), 'R-7: it names both calls with their fields and asks for no repeated report', ctx ?? '');
  r = runHook(proj, 'kg-nudge-subagent-learning.sh', { session_id: 'N1', hook_event_name: 'SubagentStop', agent_id: 'a1', stop_hook_active: false }, tmp);
  assert(r.code === 0 && r.out === '' && r.err === '', 'R-7: a SubagentStop input gives no output');
  r = runHook(proj, 'kg-nudge-subagent-learning.sh', 'not json', tmp);
  assert(r.code === 0 && r.out === '' && r.err === '', 'subagent nudge: garbage input -> silent exit 0');
}

// ---------------------------------------------------------------- the consult gate is gone (consult-push R-5)
function partRetired(proj: string, tmp: string): void {
  console.error('\n[retired] no consult gate script is written; a failed Bash command prints nothing');
  for (const name of ['kg-require-consult-before-edit.sh', 'kg-mark-consulted.sh', 'kg-mark-consulted-bash.sh', 'kg-clear-consulted-after-edit.sh']) {
    assert(!existsSync(join(proj, '.claude', 'hooks', name)), `setup-hooks.sh does not write ${name}`);
  }
  const fail = (tool_name: string, command?: string) =>
    runHook(proj, 'kg-tool-failure.sh', { session_id: 'B1', hook_event_name: 'PostToolUseFailure', tool_name, tool_input: command ? { command } : {}, error: 'Exit code 1\nDaemon not running. Start with: kg serve' }, tmp);
  for (const command of ['ls -la', "kg query 'x'", 'kg list']) {
    const r = fail('Bash', command);
    assert(r.code === 0 && r.out === '' && r.err === '', `a failed Bash command (${command}) prints nothing`, r.out + r.err);
  }
  const mcp = fail('mcp__knowledge-graph__knowledge_query');
  assert(mcp.code === 0 && mcp.out.includes('[KG Recovery]'), 'an MCP tool failure still gets the recovery text');
  // server-guards R-13: a server refusal already says what to do; another failed call keeps its advice.
  const failMcp = (error: string) =>
    runHook(proj, 'kg-tool-failure.sh', { session_id: 'B1', hook_event_name: 'PostToolUseFailure', tool_name: 'mcp__knowledge-graph__knowledge_store', tool_input: {}, error }, tmp);
  const envelope = (code: string, message: string) => JSON.stringify({ ok: false, error: { code, message, retryable: false } }, null, 2);
  const refusal = failMcp(envelope('validation', 'BLOCKED: Call knowledge_list first to check existing domains before storing.'));
  assert(refusal.code === 0 && refusal.out === '' && refusal.err === '', 'a server refusal prints nothing', refusal.out + refusal.err);
  const locked = failMcp(envelope('internal', 'the database is locked (BLOCKED by another process)'));
  assert(locked.code === 0 && locked.out.includes('Database may be locked'), 'another failure that names a locked database keeps its advice', locked.out);
  assert(!existsSync(join(markerDir(tmp), 'kg-consult-failed-B1')), 'no consult-failed mark is written');
}

// ---------------------------------------------------------------- markers keyed by actor (C1, S4)
function partActor(proj: string, tmp: string): void {
  console.error('\n[actor] markers are keyed by session_id plus agent_id: a subagent and its lead never share one');
  const dir = markerDir(tmp);
  mkdirSync(dir, { recursive: true });
  const m = (name: string, key: string) => join(dir, `kg-${name}-${key}`);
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

  // g) SubagentStop(A) removes only the *-S-A markers
  for (const name of ['domains-checked', 'pushed', 'shell-pushed', 'modules-seen']) {
    writeFileSync(m(name, 'S-A'), 'x\n');
    writeFileSync(m(name, 'S'), 'x\n');
  }
  runHook(proj, 'kg-session-end-cleanup.sh', { session_id: 'S', agent_id: 'A', hook_event_name: 'SubagentStop' }, tmp);
  const names = ['domains-checked', 'pushed', 'shell-pushed', 'modules-seen'];
  assert(names.every((n) => !existsSync(m(n, 'S-A'))) && names.every((n) => existsSync(m(n, 'S'))), 'g) SubagentStop(A) removes the 4 *-S-A markers and none of the lead\'s');
  runHook(proj, 'kg-session-end-cleanup.sh', { session_id: 'S', hook_event_name: 'SubagentStop' }, tmp);
  assert(names.every((n) => existsSync(m(n, 'S'))), 'g) a SubagentStop without agent_id removes nothing');

  // h) SessionEnd(S) removes S and S-*, keeps another session T
  for (const name of names) { writeFileSync(m(name, 'S-B'), 'x\n'); writeFileSync(m(name, 'T'), 'x\n'); writeFileSync(m(name, 'T-A'), 'x\n'); }
  runHook(proj, 'kg-session-end-cleanup.sh', { session_id: 'S', hook_event_name: 'SessionEnd' }, tmp);
  assert(names.every((n) => !existsSync(m(n, 'S')) && !existsSync(m(n, 'S-B'))), 'h) SessionEnd(S) removes kg-*-S and kg-*-S-*');
  assert(names.every((n) => existsSync(m(n, 'T')) && existsSync(m(n, 'T-A'))), 'h) SessionEnd(S) keeps session T');

  // i) a session start is not the script's job: `kg prime` cleans up there (hook-dead-chain R-16, consult-push-test)
  writeFileSync(m('domains-checked', 'S'), 'x\n');
  for (const source of ['startup', 'resume', 'compact', 'clear']) runHook(proj, 'kg-session-end-cleanup.sh', { session_id: 'S', hook_event_name: 'SessionStart', source }, tmp);
  assert(existsSync(m('domains-checked', 'S')), 'i) SessionStart: the cleanup script removes nothing');

  // fail-open: no session_id -> every marker hook exits 0 and writes nothing
  const before = existsSync(dir) ? readdirSync(dir).length : 0;
  // The mark is written before kg is looked for, so a PATH without kg judges the mark alone.
  const r = spawnSync('bash', [join(proj, '.claude', 'hooks', 'kg-run.sh'), 'hook', 'post-tool'], {
    cwd: proj, encoding: 'utf-8', input: JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'mcp__knowledge-graph__knowledge_list' }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: proj, TMPDIR: tmp, PATH: `${dirname(execSync('command -v jq', { encoding: 'utf-8' }).trim())}:/usr/bin:/bin`, KG_RUN_EXTRA_PATH: '' },
  });
  assert(r.status === 0 && (existsSync(dir) ? readdirSync(dir).length : 0) === before, 'no session_id: the marker hook exits 0 and writes nothing');
}

// ---------------------------------------------------------------- registrations + removal
const W1_REGS: Array<{ event: string; matcher: string; cmd: string }> = [
  { event: 'PostToolUse', matcher: 'mcp__knowledge-graph__.*', cmd: '.claude/hooks/kg-run.sh hook post-tool' },
  { event: 'SubagentStart', matcher: '', cmd: '.claude/hooks/kg-nudge-subagent-learning.sh' },
  { event: 'PostToolUse', matcher: 'Agent|Task', cmd: '.claude/hooks/kg-nudge-subagent-learning.sh' },
  { event: 'PreToolUse', matcher: 'Edit|Write', cmd: 'kg goal pre-edit' },
  { event: 'PostToolUse', matcher: 'ExitPlanMode', cmd: '.claude/hooks/kg-nudge-plan-capture.sh' },
  // F2 (C1): actor-keyed marker cleanup on three events
  { event: 'SessionEnd', matcher: '', cmd: '.claude/hooks/kg-session-end-cleanup.sh' },
  { event: 'SubagentStop', matcher: '', cmd: '.claude/hooks/kg-session-end-cleanup.sh' },
  // the change check, which also leaves the start mark of each Bash call (knowle-qvvk5bf) read by `kg goal post-shell`
  { event: 'PreToolUse', matcher: 'Bash', cmd: '.claude/hooks/kg-pr-gate.sh' },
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
  // hook-dead-chain R-16: session start is one process; an older registration of the cleanup script there is retired
  const cleanupCmd = '.claude/hooks/kg-session-end-cleanup.sh';
  assert(countReg(settings, 'SessionStart', '', cleanupCmd) === 0, 'R-16: no SessionStart registration of the cleanup script');
  settings.hooks.SessionStart.push({ matcher: '', hooks: [{ type: 'command', command: cleanupCmd }] });
  writeFileSync(settingsFile, JSON.stringify(settings));
  spawnSync('bash', [join(ROOT, 'scripts', 'setup-hooks.sh')], { cwd: proj, encoding: 'utf-8' });
  const upgraded = JSON.parse(readFileSync(settingsFile, 'utf-8'));
  assert(countReg(upgraded, 'SessionStart', '', cleanupCmd) === 0, 'R-16: setup-hooks.sh removes the old SessionStart registration');
  assert(countReg(upgraded, 'SessionEnd', '', cleanupCmd) === 1 && countReg(upgraded, 'SubagentStop', '', cleanupCmd) === 1, 'R-16: SessionEnd and SubagentStop keep it');
  assert(isRetiredHookRegistration('SessionStart', '', `"$CLAUDE_PROJECT_DIR"/${cleanupCmd}`) && !isRetiredHookRegistration('SessionEnd', '', cleanupCmd) && !isRetiredHookRegistration('SubagentStop', '', cleanupCmd), 'R-16: kg init retires the SessionStart registration only');
  const rm = spawnSync('bash', [join(ROOT, 'scripts', 'remove-hooks.sh')], { cwd: proj, encoding: 'utf-8' });
  assert(rm.status === 0, 'remove-hooks.sh succeeds', (rm.stderr || rm.stdout).slice(-300));
  const after = JSON.parse(readFileSync(settingsFile, 'utf-8'));
  for (const reg of W1_REGS) {
    assert(countReg(after, reg.event, reg.matcher, reg.cmd) === 0, `removed: ${reg.cmd} @ ${reg.event}:${reg.matcher || '(all)'}`);
  }
}


// ---------------------------------------------------------------- the shell start mark (knowle-qvvk5bf)
function partShellStart(proj: string, tmp: string): void {
  console.error('\n[shell start] kg-pr-gate.sh leaves one mark per call, silent, exit 0 for a command it does not judge');
  const marks = markerDir(tmp);
  const listed = (): string[] => (existsSync(marks) ? readdirSync(marks) : []);
  assert(!existsSync(join(proj, '.claude', 'hooks', 'kg-shell-start.sh')), 'R-13: setup-hooks.sh writes no kg-shell-start.sh');
  let r = runHook(proj, 'kg-pr-gate.sh', { session_id: 'SS1', tool_use_id: 'toolu_abc' }, tmp);
  assert(r.code === 0 && r.out === '' && r.err === '' && listed().includes('kg-shell-start-SS1-toolu_abc'), 'one empty mark kg-shell-start-<session>-<tool_use_id>, no output', JSON.stringify({ r, files: listed() }));
  r = runHook(proj, 'kg-pr-gate.sh', { session_id: 'SS2', tool_use_id: 'a/b"c' }, tmp);
  assert(r.code === 0 && r.out === '' && listed().includes('kg-shell-start-SS2-abc'), 'a slash and a quote are cleaned out of the name', JSON.stringify(listed()));
  const before = listed().length;
  for (const payload of [{ session_id: 'SS3' }, { tool_use_id: 'toolu_x' }, { session_id: 'SS3', tool_use_id: '///' }, 'not json']) {
    r = runHook(proj, 'kg-pr-gate.sh', payload, tmp);
    assert(r.code === 0 && r.out === '' && r.err === '', `no usable id (${typeof payload === 'string' ? payload : JSON.stringify(payload)}): exit 0, silent`);
  }
  assert(listed().length === before, 'and no mark is written for them', JSON.stringify(listed()));
  const emptyBin = join(tmp, 'emptybin');
  mkdirSync(emptyBin, { recursive: true });
  symlinkSync('/bin/cat', join(emptyBin, 'cat'));
  const nj = spawnSync('/bin/bash', [join(proj, '.claude', 'hooks', 'kg-pr-gate.sh')], { cwd: proj, input: JSON.stringify({ session_id: 'SS4', tool_use_id: 'toolu_nojq' }), encoding: 'utf-8', env: { ...process.env, PATH: emptyBin, TMPDIR: tmp } });
  assert(nj.status === 0 && nj.stdout === '' && nj.stderr === '' && !listed().some((n) => n.includes('SS4')), 'no jq on PATH: exit 0, silent, no mark');
}

// ---------------------------------------------------------------- kg init installs it (a project still at kg_format 29)
function partInit(): void {
  console.error('\n[init] kg init on a kg_format 29 project installs and registers kg-pr-gate.sh');
  const cliJs = join(ROOT, 'dist', 'cli.js');
  if (!existsSync(cliJs)) { assert(false, 'dist/cli.js exists (run npm run build)'); return; }
  const proj = mkdtempSync(join(tmpdir(), 'kg-wf-init-'));
  const home = mkdtempSync(join(tmpdir(), 'kg-wf-init-home-'));
  try {
    spawnSync('git', ['init', '-q'], { cwd: proj });
    mkdirSync(join(proj, '.knowledge-graph'), { recursive: true });
    writeFileSync(join(proj, '.knowledge-graph', 'config.json'), JSON.stringify({ version: 1, kg_format: 29, project_id: 'wf-init', project_name: 'wf-init' }) + '\n');
    const r = spawnSync(process.execPath, [cliJs, 'init'], { cwd: proj, encoding: 'utf-8', env: { ...process.env, HOME: home, OLLAMA_URL: 'http://127.0.0.1:9', CLAUDE_PROJECT_DIR: proj } });
    assert(r.status === 0, 'kg init succeeds', (r.stderr + r.stdout).slice(-300));
    assert(existsSync(join(proj, '.claude', 'hooks', 'kg-pr-gate.sh')) && !existsSync(join(proj, '.claude', 'hooks', 'kg-shell-start.sh')), 'the change check is installed, the old start-mark script is not');
    const shared = JSON.parse(readFileSync(join(proj, '.claude', 'settings.json'), 'utf-8'));
    assert(countReg(shared, 'PreToolUse', 'Bash', '.claude/hooks/kg-pr-gate.sh') === 1, 'and registered once under PreToolUse Bash');
  } finally {
    rmSync(proj, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------- merged registrations (hook-dead-chain R-13, R-17)
/** A project of 3865837, shared and --local, ends with one registration for each pair and no start-mark script. */
function partMerged(): void {
  console.error('\n[merged] an older project gets one registration for Agent|Task and Edit|Write, and loses kg-shell-start.sh');
  const old = join(ROOT, 'scripts', 'fixtures', 'hook-sets', 'setup-hooks-3865837.sh');
  const regs = (s: any, event: string, part: string): string[] => (s.hooks?.[event] ?? [])
    .flatMap((e: any) => e.hooks.filter((h: any) => String(h.command).includes(part)).map(() => e.matcher)).sort();
  const check = (proj: string, file: string, label: string): void => {
    const s = JSON.parse(readFileSync(join(proj, '.claude', file), 'utf-8'));
    const got = JSON.stringify([regs(s, 'PreToolUse', 'goal pre-edit'), regs(s, 'PostToolUse', 'kg-nudge-subagent-learning.sh'), regs(s, 'PreToolUse', 'kg-shell-start.sh')]);
    assert(got === JSON.stringify([['Edit|Write'], ['Agent|Task'], []]), `${label}: each merged pair is registered once, no start-mark registration`, got);
    assert(!existsSync(join(proj, '.claude', 'hooks', 'kg-shell-start.sh')), `${label}: the unedited kg-shell-start.sh is deleted`);
  };
  const project = (): string => {
    const proj = mkdtempSync(join(tmpdir(), 'kg-wf-merged-'));
    mkdirSync(join(proj, '.knowledge-graph'), { recursive: true });
    writeFileSync(join(proj, '.knowledge-graph', 'config.json'), JSON.stringify({ version: 1, project_id: 'wf-merged', project_name: 'wf-merged' }) + '\n');
    const r = spawnSync('bash', [old], { cwd: proj, encoding: 'utf-8' });
    assert(r.status === 0 && existsSync(join(proj, '.claude', 'hooks', 'kg-shell-start.sh')), 'setup: the set of 3865837 is installed', r.stderr);
    return proj;
  };

  // --local: `kg setup-hooks --local` runs the script, then retires
  const local = project();
  spawnSync('bash', [join(ROOT, 'scripts', 'setup-hooks.sh')], { cwd: local, encoding: 'utf-8' });
  retireHooksInProject(local);
  check(local, 'settings.local.json', '--local');

  // --local project made shared by `kg init`: the old local registrations are not moved beside the new ones
  const moved = project();
  installArtifacts(moved, { dir: ROOT });
  check(moved, 'settings.json', '--local then kg init');

  // shared: an untouched install of the old set
  const set = mkdtempSync(join(tmpdir(), 'kg-wf-oldset-'));
  mkdirSync(join(set, 'scripts'));
  copyFileSync(old, join(set, 'scripts', 'setup-hooks.sh'));
  writeFileSync(join(set, 'artifacts.json'), JSON.stringify({ artifacts: [{ kind: 'hooks', source: 'scripts/setup-hooks.sh', target: '.claude/hooks/' }] }));
  const shared = mkdtempSync(join(tmpdir(), 'kg-wf-shared-'));
  installArtifacts(shared, { dir: set });
  installArtifacts(shared, { dir: ROOT, only: 'hooks' });
  check(shared, 'settings.json', 'shared');
  for (const d of [local, moved, set, shared]) rmSync(d, { recursive: true, force: true });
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
    assert(!!gate && gate[1] === gate[2] && Number(gate[2]) === 7, 'doctor: every gate hook registered, W1 ones included', out.split('\n').filter((l) => l.includes('Gate hooks')).join(' '));
    assert(/Nudges: reach the model/.test(out), 'doctor: installed nudges reach the model');
    writeFileSync(join(proj, '.claude', 'hooks', 'kg-nudge-plan-capture.sh'), '#!/bin/bash\necho "[Session-State] save the plan" >&2\nexit 0\n');
    const out2 = doctor().replace(/\x1b\[[0-9;]*m/g, '');
    assert(out2.includes('nudge invisible: kg-nudge-plan-capture.sh'), 'doctor flags a nudge without additionalContext');
    // R-13: the merged registration is the expected one
    const localFile = join(proj, '.claude', 'settings.local.json');
    const local = JSON.parse(readFileSync(localFile, 'utf-8'));
    for (const e of local.hooks.PreToolUse) e.hooks = e.hooks.filter((h: { command: string }) => h.command !== 'kg goal pre-edit');
    writeFileSync(localFile, JSON.stringify(local));
    assert(doctor().replace(/\x1b\[[0-9;]*m/g, '').includes('kg goal pre-edit@PreToolUse:Edit|Write'), 'doctor names the missing Edit|Write registration');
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
      partRetired(proj, tmp);
      partActor(proj, tmp);
      partShellStart(proj, tmp);
      partRegistrations(proj);
      partMerged();
    } catch (e) {
      console.error(`  CRASH ${e instanceof Error ? e.stack : e}`);
      failed++;
    } finally {
      rmSync(proj, { recursive: true, force: true });
      rmSync(tmp, { recursive: true, force: true });
    }
  }
  partInit();
  partDoctor();
  console.error('='.repeat(50));
  console.error(`\nResults: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

main();
