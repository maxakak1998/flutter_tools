#!/usr/bin/env npx tsx
/**
 * `kg hook post-tool`, the one PostToolUse registration for the KG tools (hook-dead-chain R-8, R-9, E-5, E-6, E-7, E-18, EV-5):
 * stdout and the files written equal those of the four old subcommands (session audit, goal bind, goal on-close,
 * goal on-anchor); each job is caught on its own; kg-run.sh leaves the "knowledge_list ran" mark before it looks for kg or node.
 * The old side is the same input run through the old subcommands in a twin project. Usage: npx tsx scripts/hook-post-tool-test.ts
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'fs';
import { join, relative } from 'path';
import { fileURLToPath } from 'url';
import { spawnSync } from 'child_process';
import { tempDir } from './fixtures/test-cleanup.js';
import { writeExe } from './fixtures/exe.js';

let passed = 0, failed = 0;
const assert = (ok: boolean, name: string, d?: string) => { if (ok) { console.error(`  ✅ ${name}`); passed++; } else { console.error(`  ❌ ${name}${d ? ` — ${d}` : ''}`); failed++; } };

const cliJs = join(fileURLToPath(import.meta.url), '..', '..', 'dist', 'cli.js');
const SETUP = fileURLToPath(new URL('./setup-hooks.sh', import.meta.url));
const tool = (n: string) => `mcp__knowledge-graph__${n}`;
const ok = (data: unknown = {}) => [{ type: 'text', text: JSON.stringify({ ok: true, data }) }];

interface Proj { root: string; goals: string; sessions: string; tmp: string }
function project(): Proj {
  const root = tempDir('kg-post-tool-');
  const goals = join(root, '.knowledge-graph', 'state', 'goals');
  mkdirSync(goals, { recursive: true });
  writeFileSync(join(root, '.knowledge-graph', 'config.json'), JSON.stringify({ version: 1, project_id: 'pt', project_name: 'pt' }));
  mkdirSync(join(root, '.knowledge-graph', 'sync', 'chunks'), { recursive: true });
  return { root, goals, sessions: join(root, '.sessions'), tmp: join(root, '.tmp') };
}

function run(p: Proj, args: string[], payload: Record<string, unknown>) {
  const r = spawnSync(process.execPath, [cliJs, ...args], {
    input: JSON.stringify(payload), cwd: p.root, encoding: 'utf-8',
    env: { ...process.env, KG_SESSIONS_DIR: p.sessions, CLAUDE_PROJECT_DIR: p.root, TMPDIR: p.tmp, CLAUDE_CODE_MESSAGING_SOCKET: '', TMUX_PANE: '' },
  });
  return { code: r.status ?? -1, out: r.stdout ?? '', err: r.stderr ?? '' };
}

/** Every file the hooks write (goals, audit lines, step markers), with clock values and the twin's own folder blanked. */
function written(p: Proj): string {
  const out: string[] = [];
  const walk = (dir: string): void => {
    if (!existsSync(dir)) return;
    for (const n of readdirSync(dir).sort()) {
      const f = join(dir, n);
      if (statSync(f).isDirectory()) walk(f);
      else out.push(`${relative(p.root, f).replace(/\d{4}-\d\d-\d\dT[\d-]+Z/, 'T')}\n${readFileSync(f, 'utf-8').replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, 'T').split(p.root).join('ROOT')}`);
    }
  };
  walk(join(p.root, '.knowledge-graph'));
  walk(p.sessions);
  return out.join('\n');
}

/** The old registrations of one tool call. */
function oldSubcommands(name: string): string[][] {
  const goal: Record<string, string> = { goal_set: 'bind', goal_clear: 'bind', issue_close: 'on-close', state_set_context: 'on-anchor' };
  return [...(goal[name] ? [['goal', goal[name]]] : []), ['session', 'audit']];
}

function both(oldP: Proj, newP: Proj, name: string, input: Record<string, unknown>, label: string, extra: Record<string, unknown> = {}): string {
  const payload = { session_id: 'PT1', tool_name: tool(name), tool_input: input, tool_response: ok(), ...extra };
  const olds = oldSubcommands(name).map((a) => run(oldP, a, payload));
  const neu = run(newP, ['hook', 'post-tool'], payload);
  const oldOut = olds.map((r) => r.out).join('');
  assert(neu.code === 0 && olds.every((r) => r.code === 0) && neu.out === oldOut, `${label}: exit 0, stdout equals the old subcommands`, `new ${neu.code} ${JSON.stringify(neu.out)} ${neu.err.slice(0, 200)} | old ${JSON.stringify(oldOut)}`);
  const a = written(oldP), b = written(newP);
  assert(a === b, `${label}: the files written equal the old ones`, `\nOLD ${a.slice(-600)}\nNEW ${b.slice(-600)}`);
  return neu.out;
}

console.error('\n📋 R-8: stdout and files equal the old subcommands');
{
  const a = project(), b = project();
  both(a, b, 'goal_set', { goal: 'ship it', rules: 'Root cause only', issue_ref: 'kgt-aaaaaaa' }, 'goal_set');
  assert(existsSync(join(b.goals, 'PT1.json')), 'goal_set: the goal file is there');
  const anchor = both(a, b, 'state_set_context', { current_issue: 'kgt-bbbbbbb' }, 'state_set_context (other bead)');
  assert(anchor.includes('additionalContext'), 'state_set_context (other bead): there is text to compare', anchor);
  both(a, b, 'knowledge_query', { query: 'anything' }, 'knowledge_query');
  const close = both(a, b, 'issue_close', { issue_ref: 'kgt-aaaaaaa' }, "issue_close (the goal's bead)");
  assert(close.includes('kgt-aaaaaaa closed'), 'issue_close: the goal ended', close);
  both(a, b, 'goal_set', { goal: 'again', rules: 'r' }, 'goal_set again');
  const cleared = both(a, b, 'goal_clear', { reason: 'done' }, 'goal_clear');
  assert(cleared.includes('goal cleared'), 'goal_clear: there is text to compare', cleared);
}

console.error('\n📋 E-6: a helper calls goal_set');
{
  const a = project(), b = project();
  both(a, b, 'goal_set', { goal: 'lead goal' }, 'lead');
  const out = both(a, b, 'goal_set', { goal: 'helper goal' }, 'helper', { agent_id: 'ag1' });
  assert(out.split('goal not changed').length === 2, 'the "goal not changed" text appears once', out);
  assert(readFileSync(join(b.goals, 'PT1.json'), 'utf-8').includes('lead goal'), 'and the goal stays');
}

console.error('\n📋 E-5: the goal file cannot be written');
{
  const p = project();
  const goalsMode = statSync(p.goals).mode;
  chmodSync(p.goals, 0o500);
  try {
    const r = run(p, ['hook', 'post-tool'], { session_id: 'PT5', tool_name: tool('goal_set'), tool_input: { goal: 'g' }, tool_response: ok() });
    assert(r.code === 0 && r.out === '', 'exit 0, nothing printed', `${r.code} ${r.out} ${r.err.slice(0, 200)}`);
    assert(readdirSync(p.goals).length === 0, 'setup: no goal file could be written');
    const audit = join(p.sessions, 'PT5.audit.jsonl');
    assert(existsSync(audit) && readFileSync(audit, 'utf-8').includes('"tool":"goal_set"'), "the call is still in the session's audit file");
  } finally { chmodSync(p.goals, goalsMode); }
}

console.error('\n📋 R-9, E-7: kg-run.sh leaves the topics mark before it looks for kg and node');
{
  const p = project();
  const inst = spawnSync('bash', [SETUP], { cwd: p.root, encoding: 'utf-8' });
  assert(inst.status === 0, 'setup-hooks.sh installs the hooks', (inst.stderr || inst.stdout).slice(-200));
  const hooks = join(p.root, '.claude', 'hooks');
  const settings = JSON.parse(readFileSync(join(p.root, '.claude', 'settings.local.json'), 'utf-8'));
  const post: string[] = (settings.hooks.PostToolUse as any[]).filter((e) => e.matcher === 'mcp__knowledge-graph__.*').flatMap((e) => e.hooks.map((h: any) => h.command));
  assert(post.length === 1 && post[0] === '"$CLAUDE_PROJECT_DIR"/.claude/hooks/kg-run.sh hook post-tool', 'one registration for mcp__knowledge-graph__.*, through kg-run.sh also in the local form', JSON.stringify(post));
  const all = JSON.stringify(settings);
  for (const gone of ['kg session audit', 'kg goal bind', 'kg goal on-close', 'kg goal on-anchor', 'kg-mark-domains-checked']) assert(!all.includes(gone), `not registered: ${gone}`);
  assert(!existsSync(join(hooks, 'kg-mark-domains-checked.sh')), 'kg-mark-domains-checked.sh is not written');

  const jq = spawnSync('sh', ['-c', 'command -v jq'], { encoding: 'utf-8' }).stdout.trim();
  const tools = join(p.root, 'tools');
  mkdirSync(tools);
  spawnSync('ln', ['-s', jq, join(tools, 'jq')]);
  const kgNoNode = join(p.root, 'bin-nonode');
  writeExe(join(kgNoNode, 'kg'), '#!/usr/bin/env node\n');
  const kgOld = join(p.root, 'bin-old');
  writeExe(join(kgOld, 'kg'), '#!/bin/sh\ncat >/dev/null\necho "Unknown command: $1" >&2\nexit 1\n');

  const markDir = join(p.tmp, `claude-kg-hooks-${process.getuid!()}`);
  mkdirSync(p.tmp, { recursive: true });
  const store = () => spawnSync('bash', [join(hooks, 'kg-tool-guard.sh')], { input: JSON.stringify({ session_id: 'PT7', tool_name: tool('knowledge_store'), tool_input: { metadata: { category: 'fact' } } }), encoding: 'utf-8', env: { ...process.env, TMPDIR: p.tmp } }).status;
  const cases: Array<[string, string]> = [['no kg on PATH', ''], ['kg on PATH, node not', `${kgNoNode}:`], ['an older kg', `${kgOld}:`]];
  for (const [label, bin] of cases) {
    const call = (name: string, extra: Record<string, unknown> = {}) => spawnSync('bash', [join(hooks, 'kg-run.sh'), 'hook', 'post-tool'], {
      input: JSON.stringify({ session_id: 'PT7', tool_name: tool(name), tool_input: {}, tool_response: ok(), ...extra }), cwd: p.root, encoding: 'utf-8',
      env: { PATH: `${bin}${tools}:/usr/bin:/bin`, HOME: p.root, TMPDIR: p.tmp, KG_RUN_EXTRA_PATH: '' },
    });
    rmSync(markDir, { recursive: true, force: true });
    call('knowledge_query');
    assert(!existsSync(join(markDir, 'kg-domains-checked-PT7')), `${label}: another KG tool leaves no mark`);
    assert(store() === 2, `${label}: a store is refused before knowledge_list`);
    call('knowledge_list');
    assert(existsSync(join(markDir, 'kg-domains-checked-PT7')) && store() === 0, `${label}: after knowledge_list a store is not refused`);
    rmSync(markDir, { recursive: true, force: true });
    call('knowledge_list', { agent_id: 'ag1' });
    assert(existsSync(join(markDir, 'kg-domains-checked-PT7-ag1')) && store() === 2, `${label}: a helper's mark is its own, the lead stays refused (E-8)`);
  }

  console.error('\n📋 kg-run.sh hands the whole input on to kg');
  const echo = join(p.root, 'bin-echo');
  writeExe(join(echo, 'kg'), '#!/bin/sh\necho "ARGS:$*"\nprintf "STDIN:"; cat\nexit 3\n');
  const input = JSON.stringify({ session_id: 'PT8', tool_name: tool('knowledge_list'), tool_input: { q: 'a "b" \\ $c' } });
  const r = spawnSync('bash', [join(hooks, 'kg-run.sh'), 'hook', 'post-tool'], { input, cwd: p.root, encoding: 'utf-8', env: { PATH: `${echo}:${tools}:/usr/bin:/bin`, HOME: p.root, TMPDIR: p.tmp, KG_RUN_EXTRA_PATH: '' } });
  assert(r.status === 3 && r.stdout === `ARGS:hook post-tool\nSTDIN:${input}`, 'args, stdin and exit code pass through', `${r.status} ${r.stdout}`);
}

console.error('\n📋 E-18: the old subcommands, as an old project still registers them: no duplicate goal or audit line');
{
  const p = project();
  const payload = { session_id: 'PT9', tool_name: tool('goal_set'), tool_input: { goal: 'old project' }, tool_response: ok() };
  for (const a of oldSubcommands('goal_set')) assert(run(p, a, payload).code === 0, `kg ${a.join(' ')} exits 0`);
  assert(readdirSync(p.goals).filter((f) => f.startsWith('PT9')).length === 1, 'one goal file');
  assert(readFileSync(join(p.sessions, 'PT9.audit.jsonl'), 'utf-8').trim().split('\n').length === 1, 'one audit line');
}

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
