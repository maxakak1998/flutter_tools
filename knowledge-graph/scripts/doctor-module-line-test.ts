#!/usr/bin/env npx tsx
/**
 * `kg doctor` says whether the project has a module map (Epic knowle-8py7a86, R-8, AC-6): a warn `Module map` check with
 * the start text when there is none, an ok check with the module count, the folders and the coverage state when there is
 * one. Built CLI, scratch projects, temp HOME, Ollama pointed at a closed port. Usage: npx tsx scripts/doctor-module-line-test.ts
 */
import { mkdirSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { spawnSync } from 'child_process';
import { tempDir } from './fixtures/test-cleanup.js';

let passed = 0, failed = 0;
const assert = (ok: boolean, name: string, d?: string) => { if (ok) { console.error(`  ✅ ${name}`); passed++; } else { console.error(`  ❌ ${name}${d ? ` — ${d}` : ''}`); failed++; } };

const CLI = new URL('../dist/cli.js', import.meta.url).pathname;
const tmp = realpathSync(tempDir('kg-module-line-'));
const put = (root: string, rel: string, text: string) => { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), text); };
const strip = (t: string) => t.replace(/\x1b\[[0-9;]*m/g, '');
function doctor(proj: string): string[] {
  const env = { ...process.env, HOME: tmp, TMPDIR: tmp, KG_SESSIONS_DIR: join(tmp, 'sessions'), OLLAMA_URL: 'http://127.0.0.1:9', CLAUDE_PROJECT_DIR: proj, CLAUDE_CODE_SESSION_ID: '' };
  const r = spawnSync(process.execPath, [CLI, 'doctor'], { cwd: proj, env, encoding: 'utf-8', timeout: 60_000 });
  return strip(r.stdout ?? '').split('\n').filter(l => /Module map/.test(l));
}
function project(name: string): string {
  const proj = join(tmp, name);
  put(proj, '.knowledge-graph/config.json', JSON.stringify({ version: 1, project_id: name, project_name: name }));
  return proj;
}
try {
  console.error('\n📋 R-8: no map');
  const bare = project('bare');
  const a = doctor(bare);
  assert(a.length === 1 && a[0].includes('none | start one with the architect-docs skill (docs/<map>/arch-kit.yaml with check.ownership, one M<nn>-<name>/module.yaml with owns per module), then set modules.coverage on in .knowledge-graph/settings.json'), 'one Module map line with the start text', JSON.stringify(a));
  assert(/^\s*!/.test(a[0] ?? ''), 'it is a warning (the ! mark)', JSON.stringify(a));

  console.error('\n📋 R-8: a map, coverage off and on');
  const mapped = project('mapped');
  put(mapped, 'docs/arch/arch-kit.yaml', 'title: x\ncheck:\n  ownership: {include: ["src/**"], exclude: []}\n');
  put(mapped, 'docs/arch/M01-a/module.yaml', 'id: M01\nname: "A"\nowns:\n  - "src/a/**"\n');
  put(mapped, 'docs/arch/M02-b/module.yaml', 'id: M02\nname: "B"\nowns:\n  - "src/b/**"\n');
  const b = doctor(mapped);
  assert(b.length === 1 && b[0].includes('2 modules in docs/arch, coverage off') && /^\s*\S*\s*Module map/.test(b[0]) && !/^\s*!/.test(b[0]), 'ok line with count, folders and coverage off', JSON.stringify(b));
  put(mapped, '.knowledge-graph/settings.json', JSON.stringify({ pr: {}, modules: { coverage: 'on' } }));
  const c = doctor(mapped);
  assert(c.length === 1 && c[0].includes('2 modules in docs/arch, coverage on'), 'coverage on shows', JSON.stringify(c));
} finally { rmSync(tmp, { recursive: true, force: true }); }
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
