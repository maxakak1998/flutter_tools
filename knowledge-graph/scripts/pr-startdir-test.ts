#!/usr/bin/env npx tsx
/**
 * `kg pr` commands typed in a shell start from the current folder (Epic knowle-p4knd8w, AC-14, dogfood item 46): CLAUDE_PROJECT_DIR is
 * set by Claude Code for hook processes only, so a shell with it exported (or inherited) must not move `kg pr new` to another checkout.
 * The hook entry `kg pr gate --hook` keeps the input `cwd`, else the variable. Usage: npx tsx scripts/pr-startdir-test.ts
 */
import { mkdtempSync, realpathSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { spawnSync } from 'child_process';
import { makePrProject, TSX, CLI } from './fixtures/pr-fixture.js';
import { startDir } from '../src/pr/cli.js';

let passed = 0, failed = 0;
const assert = (ok: boolean, name: string, d?: string) => { if (ok) { console.error(`  ✅ ${name}`); passed++; } else { console.error(`  ❌ ${name}${d ? ` — ${d}` : ''}`); failed++; } };

const fx = makePrProject({ prefix: 'kg-startdir-' });
const elsewhere = realpathSync(mkdtempSync(join(tmpdir(), 'kg-startdir-else-')));
try {
  console.error('\n📋 AC-14: CLAUDE_PROJECT_DIR set to another folder');
  process.env.CLAUDE_PROJECT_DIR = elsewhere;
  assert(startDir() === process.cwd(), 'startDir() is the current folder, not the variable', startDir());
  const env = { ...fx.env, CLAUDE_PROJECT_DIR: elsewhere };
  const st = spawnSync(TSX, [CLI, 'pr', 'status'], { cwd: fx.root, env, encoding: 'utf-8' });
  assert(!/no \.knowledge-graph\//.test(`${st.stdout}${st.stderr}`) && /branch main has no packet/.test(`${st.stdout}${st.stderr}`), 'kg pr status typed in the project finds it (its own answer: no packet on main) although the variable names another folder', `${st.status}: ${st.stdout}${st.stderr}`.slice(0, 300));
  const hook = spawnSync(TSX, [CLI, 'pr', 'gate', '--hook'], { cwd: elsewhere, env, input: JSON.stringify({ tool_name: 'Bash', cwd: fx.root, tool_input: { command: 'echo hi' } }), encoding: 'utf-8' });
  assert(hook.status === 0, 'the hook entry takes the input cwd (an unrelated command passes)', `${hook.status}: ${hook.stderr}`);
} finally { fx.cleanup(); rmSync(elsewhere, { recursive: true, force: true }); }
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
