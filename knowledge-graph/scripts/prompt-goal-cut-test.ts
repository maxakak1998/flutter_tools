#!/usr/bin/env npx tsx
/**
 * The prompt hook cuts the goal's Done when and Not in scope (Epic knowle-gmk6t27, item bh; R-7, E-6).
 * Spawns the BUILT dist/cli.js (`kg context`, `kg prime`, `kg goal get`) in a temp project; no daemon. Needs `npm run build` first.
 */
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { writeGoal } from '../src/goal-store.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const cliJs = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'dist', 'cli.js');
if (!existsSync(cliJs)) { console.error('dist/cli.js missing: run npm run build first'); process.exit(2); }

const proj = mkdtempSync(join(tmpdir(), 'kg-goal-cut-'));
const kgDir = join(proj, '.knowledge-graph');
mkdirSync(kgDir, { recursive: true });
writeFileSync(join(kgDir, 'config.json'), JSON.stringify({ project_id: 'cut-test', project_name: 'cut-test' }));

function run(args: string[], stdin: string): string {
  const r = spawnSync(process.execPath, [cliJs, ...args], {
    input: stdin, cwd: proj, encoding: 'utf-8',
    env: { ...process.env, KG_SESSIONS_DIR: join(proj, '.sessions'), CLAUDE_PROJECT_DIR: proj, TMPDIR: join(proj, '.tmp'), KG_PUSH_NO_DEADLINE: '1', KG_GOAL_EVERY_TURN: '1' },
  });
  return (r.stdout ?? '') + (r.stderr ?? '');
}
function hookText(out: string): string {
  const line = out.trim().split('\n').filter((l) => l.startsWith('{')).pop();
  if (!line) return out;
  try { return JSON.parse(line).hookSpecificOutput?.additionalContext ?? ''; } catch { return ''; }
}

/** n words, "w1 w2 ...", about 6 characters each. */
const words = (tag: string, n: number): string => Array.from({ length: n }, (_, i) => `${tag}${String(i).padStart(3, '0')}`).join(' ');
const LONG_DONE = words('done', 170);   // ~1,190 characters
const LONG_OUT = words('outx', 170);
const POINTER = '… (full: kg goal get)';

try {
  console.error('\n[case] a goal with 1,200-character Done when and Not in scope');
  writeGoal(kgDir, 'G1', { goal: 'ship the thing', done_criteria: LONG_DONE, non_goals: LONG_OUT, rules: 'keep rules whole' });
  const ctx = hookText(run(['context'], JSON.stringify({ prompt: 'ok', session_id: 'G1' })));
  const doneLine = ctx.split('\n').map(l => l.trim()).find(l => l.startsWith('Done when:')) ?? '';
  const outLine = ctx.split('\n').map(l => l.trim()).find(l => l.startsWith('Not in scope:')) ?? '';
  const body = (line: string, label: string) => line.slice(label.length + 1).replace(/ \(full: kg goal get\)$/, '');
  const cutDone = body(doneLine, 'Done when:');
  assert(doneLine.endsWith(POINTER) && cutDone.length <= 300 && cutDone.length > 250, 'Done when is cut to at most 300 characters and ends with the pointer', `${doneLine.length}: ${doneLine.slice(-60)}`);
  assert(LONG_DONE.startsWith(cutDone.slice(0, -1)) && /^\S+( \S+)*…$/.test(cutDone), 'the cut is a prefix of the text and ends on a whole word', cutDone.slice(-30));
  assert(outLine.endsWith(POINTER) && body(outLine, 'Not in scope:').length <= 300, 'Not in scope is cut the same way', outLine.slice(-40));
  assert(ctx.includes('Goal: ship the thing') && ctx.includes('Rules: keep rules whole') && ctx.includes('Source: '), 'the goal line, Source and Rules are whole');
  assert(ctx.startsWith('<kg hook="prompt">') && ctx.trimEnd().endsWith('</kg>'), 'the block is still a hook block (prompt form)', ctx.slice(0, 40));

  console.error('\n[case] a 250-character Done when is shown whole');
  const short = words('s', 35).slice(0, 250).trimEnd();
  writeGoal(kgDir, 'G2', { goal: 'small', done_criteria: short, non_goals: 'nothing else' });
  const ctx2 = hookText(run(['context'], JSON.stringify({ prompt: 'ok', session_id: 'G2' })));
  assert(ctx2.includes(`Done when: ${short}`) && !ctx2.includes('kg goal get'), 'shown whole, no pointer');

  console.error('\n[case] session start and kg goal get stay full');
  const prime = run(['prime'], JSON.stringify({ session_id: 'G1', source: 'startup' }));
  assert(prime.includes(LONG_DONE) && prime.includes(LONG_OUT) && !prime.includes(POINTER), 'the session start block holds both in full');
  const get = run(['goal', 'get', '--session', 'G1'], '');
  assert(get.includes(LONG_DONE) && get.includes(LONG_OUT), 'kg goal get prints both in full');
} finally { rmSync(proj, { recursive: true, force: true }); }
console.error(`\n${failed ? '❌' : '✅'} prompt-goal-cut-test: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
