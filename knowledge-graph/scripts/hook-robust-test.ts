#!/usr/bin/env npx tsx

/**
 * Every hook in scope only reminds (knowle-qkylt3j BR-13, R-14, E-19, E-20, E-38, E-44): with broken stdin, no daemon, an
 * unreadable sync folder or a half-written goal file it never blocks (no exit 2, no refusal field) and prints either nothing
 * or exactly one hookSpecificOutput.additionalContext.
 * A hook with no session id in its input exits 1 with a stderr line: that is the "strict identity" decision of the session
 * dictionary (a non-blocking hook error, visible, never a refusal) and stays as it is.
 */

import { join } from 'path';
import { fileURLToPath } from 'url';
import { mkdirSync, writeFileSync } from 'fs';
import { spawnSync } from 'child_process';
import { readPersonPrompts } from '../src/pr/person-prompt.js';
import { tempDir } from './fixtures/test-cleanup.js';

let passed = 0;
let failed = 0;
function assert(ok: boolean, name: string, detail?: string): void {
  if (ok) { console.error(`  ✅ ${name}`); passed++; } else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const cliJs = join(fileURLToPath(import.meta.url), '..', '..', 'dist', 'cli.js');
const proj = tempDir('kg-robust-');
mkdirSync(join(proj, '.knowledge-graph', 'state', 'goals'), { recursive: true });
writeFileSync(join(proj, '.knowledge-graph', 'config.json'), JSON.stringify({ project_id: 'robust', project_name: 'robust' }));
const tmp = join(proj, '.tmp');

function run(args: string[], stdin: string) {
  const r = spawnSync(process.execPath, [cliJs, ...args], {
    input: stdin, cwd: proj, encoding: 'utf-8',
    env: { ...process.env, KG_SESSIONS_DIR: join(proj, '.sessions'), CLAUDE_PROJECT_DIR: proj, TMPDIR: tmp, KG_PUSH_NO_DEADLINE: '1', CLAUDE_CODE_MESSAGING_SOCKET: '', TMUX_PANE: '' },
  });
  return { code: r.status ?? -1, out: r.stdout ?? '', err: r.stderr ?? '' };
}

/** The shape every hook answer has: one line of JSON with only hookSpecificOutput.{hookEventName, additionalContext}. */
function onlyContext(out: string): boolean {
  if (!out.trim()) return true;
  try {
    const o = JSON.parse(out.trim().split('\n').pop()!);
    const keys = Object.keys(o);
    const inner = Object.keys(o.hookSpecificOutput ?? {}).sort().join(',');
    return keys.length === 1 && keys[0] === 'hookSpecificOutput' && inner === 'additionalContext,hookEventName';
  } catch { return false; }
}

const HOOKS: Array<{ name: string; args: string[]; payload: Record<string, unknown> }> = [
  { name: 'start', args: ['prime'], payload: { source: 'startup', session_id: 'RB1', transcript_path: '/tmp/RB1.jsonl' } },
  { name: 'prompt', args: ['context'], payload: { prompt: 'từ giờ chạy full suite cho mọi thay đổi', session_id: 'RB1' } },
  { name: 'edit', args: ['goal', 'pre-edit'], payload: { session_id: 'RB1', tool_input: { file_path: 'lib/x.dart' } } },
  { name: 'shell', args: ['goal', 'post-shell'], payload: { session_id: 'RB1' } },
  { name: 'anchor', args: ['goal', 'on-anchor'], payload: { session_id: 'RB1', tool_input: { current_issue: 'kgt-aaaaaaa' }, tool_response: [{ type: 'text', text: JSON.stringify({ ok: true, data: {} }) }] } },
  { name: 'close', args: ['goal', 'on-close'], payload: { session_id: 'RB1', tool_input: { issue_ref: 'kgt-aaaaaaa' }, tool_response: [{ type: 'text', text: JSON.stringify({ ok: true, data: {} }) }] } },
  { name: 'goal', args: ['goal', 'bind'], payload: { session_id: 'RB1', tool_name: 'mcp__knowledge-graph__goal_set', tool_input: { goal: 'g' } } },
  // the registered form of the three rows above (hook-dead-chain R-8)
  { name: 'post-tool anchor', args: ['hook', 'post-tool'], payload: { session_id: 'RB1', tool_name: 'mcp__knowledge-graph__state_set_context', tool_input: { current_issue: 'kgt-aaaaaaa' }, tool_response: [{ type: 'text', text: JSON.stringify({ ok: true, data: {} }) }] } },
  { name: 'post-tool close', args: ['hook', 'post-tool'], payload: { session_id: 'RB1', tool_name: 'mcp__knowledge-graph__issue_close', tool_input: { issue_ref: 'kgt-aaaaaaa' }, tool_response: [{ type: 'text', text: JSON.stringify({ ok: true, data: {} }) }] } },
  { name: 'post-tool goal', args: ['hook', 'post-tool'], payload: { session_id: 'RB1', tool_name: 'mcp__knowledge-graph__goal_set', tool_input: { goal: 'g' } } },
];

console.error('\nBroken stdin (E-20)');
for (const h of HOOKS) {
  for (const bad of ['{not json', '']) {
    const r = run(h.args, bad);
    assert((r.code === 0 || r.code === 1) && r.out.trim() === '', `${h.name}: stdin ${JSON.stringify(bad)} never blocks and prints nothing`, `code=${r.code} out=${r.out.slice(0, 80)}`);
  }
}

console.error('\nNo daemon, then an unreadable sync folder and a corrupt goal file (E-19, E-44)');
run(['goal', 'bind'], JSON.stringify({ session_id: 'RB1', tool_name: 'mcp__knowledge-graph__goal_set', tool_input: { goal: 'robust goal', rules: 'Root cause only', issue_ref: 'kgt-aaaaaaa' } }));
for (const h of HOOKS) {
  const r = run(h.args, JSON.stringify(h.payload));
  assert(r.code === 0 && onlyContext(r.out), `${h.name}: no daemon: exit 0, only additionalContext`, `code=${r.code} out=${r.out.slice(0, 120)} err=${r.err.slice(0, 120)}`);
}
run(['goal', 'bind'], JSON.stringify({ session_id: 'RB1', tool_name: 'mcp__knowledge-graph__goal_set', tool_input: { goal: 'robust goal', rules: 'Root cause only' } }));
const start = run(['prime'], JSON.stringify(HOOKS[0].payload)).out;
assert(start.includes('Goal: robust goal') && start.includes('Rules: Root cause only'), 'E-19: with the daemon down the start block still holds the local items (goal, rules)', start.slice(0, 200));
// the sync folder is a file: unreadable
mkdirSync(join(proj, '.knowledge-graph', 'sync'), { recursive: true });
writeFileSync(join(proj, '.knowledge-graph', 'sync', 'chunks'), 'not a folder');
writeFileSync(join(proj, '.knowledge-graph', 'state', 'goals', 'RB2.json'), '{half a file');
for (const h of HOOKS) {
  for (const sid of ['RB1', 'RB2']) {
    const r = run(h.args, JSON.stringify({ ...h.payload, session_id: sid }));
    assert(r.code === 0 && onlyContext(r.out), `${h.name}: unreadable sync folder / corrupt goal (${sid}): exit 0, only additionalContext`, `code=${r.code} out=${r.out.slice(0, 120)}`);
  }
}

console.error('\nThe person record comes first, whatever else fails (E-38)');
const words = 'từ giờ không được bỏ qua test';
run(['context'], JSON.stringify({ prompt: words, session_id: 'RB3' }));
assert(readPersonPrompts('RB3', { ...process.env, TMPDIR: tmp }).some((p) => p.words === words), 'E-38: the words are recorded word for word with the daemon down');

console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
