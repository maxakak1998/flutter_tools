#!/usr/bin/env npx tsx
/**
 * `kg doctor` and `kg prime` say when the PR flow is off (Epic knowle-p4knd8w, R-3, E-3, dogfood item 7): one line naming
 * `kg init`, also in a project where kg-work was never recorded; none in a project that adopted the flow.
 * Built CLI, a scratch project with no pr section, temp HOME, Ollama pointed at a closed port. Usage: npx tsx scripts/doctor-flow-line-test.ts
 */
import { mkdirSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import { spawnSync } from 'child_process';
import { tempDir } from './fixtures/test-cleanup.js';

let passed = 0, failed = 0;
const assert = (ok: boolean, name: string, d?: string) => { if (ok) { console.error(`  ✅ ${name}`); passed++; } else { console.error(`  ❌ ${name}${d ? ` — ${d}` : ''}`); failed++; } };

const CLI = new URL('../dist/cli.js', import.meta.url).pathname;
const tmp = realpathSync(tempDir('kg-flow-line-'));
try {
  const proj = join(tmp, 'proj');
  mkdirSync(join(proj, '.knowledge-graph'), { recursive: true });
  writeFileSync(join(proj, '.knowledge-graph', 'config.json'), JSON.stringify({ version: 1, project_id: 'fl', project_name: 'fl' }));
  const env = { ...process.env, HOME: tmp, TMPDIR: tmp, KG_SESSIONS_DIR: join(tmp, 'sessions'), OLLAMA_URL: 'http://127.0.0.1:9', CLAUDE_PROJECT_DIR: proj, CLAUDE_CODE_SESSION_ID: '' };
  const run = (args: string[], input = '') => spawnSync(process.execPath, [CLI, ...args], { cwd: proj, env, input, encoding: 'utf-8', timeout: 60_000 });
  const strip = (t: string) => t.replace(/\x1b\[[0-9;]*m/g, '');

  console.error('\n📋 R-3: a project with no pr section (and kg-work never recorded)');
  const doc = strip(run(['doctor']).stdout ?? '');
  const docLine = doc.split('\n').filter(l => /change flow/.test(l));
  assert(docLine.length === 1 && docLine[0].includes('kg init') && /off/.test(docLine[0]), 'kg doctor prints one PR flow line, saying it is off and naming kg init', JSON.stringify(docLine));
  const pr = run(['prime'], JSON.stringify({ session_id: 'FL1', source: 'startup' }));
  const ctx: string = (() => { try { return JSON.parse(pr.stdout ?? '').hookSpecificOutput.additionalContext; } catch { return ''; } })();
  const primeLines = ctx.split('\n').filter(l => /change flow/.test(l));
  assert(primeLines.length === 1 && primeLines[0].includes('kg init') && /off/.test(primeLines[0]), 'kg prime prints the same one line', JSON.stringify(primeLines) + (pr.stderr ?? '').slice(-200));

  console.error('\n📋 E-3: a project that adopted the flow gets no off line');
  writeFileSync(join(proj, '.knowledge-graph', 'settings.json'), JSON.stringify({ pr: {} }));
  const doc2 = strip(run(['doctor']).stdout ?? '');
  assert(!doc2.split('\n').some(l => /change flow.*\boff\b/.test(l)), 'kg doctor: no off line', doc2.split('\n').filter(l => /change flow/.test(l)).join('|'));
  const pr2 = run(['prime'], JSON.stringify({ session_id: 'FL2', source: 'startup' }));
  assert(!(pr2.stdout ?? '').includes('change flow is off'), 'kg prime: no off line');
} finally { rmSync(tmp, { recursive: true, force: true }); }
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
