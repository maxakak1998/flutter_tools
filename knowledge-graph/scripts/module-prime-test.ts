#!/usr/bin/env npx tsx
/**
 * Module awareness EV-3 (Epic knowle-nwzd3t9, AC-6): `kg prime` shows the modules of the bead the session works on next
 * to the goal. Runs the built CLI on a fixture project (docs folder with two modules, bead files in the sync folder, a
 * goal); no daemon, no Ollama. Needs `npm run build`, git.
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { spawnSync } from 'child_process';
import { tmpdir } from 'os';
import { dirname, join, resolve } from 'path';
import { fileURLToPath } from 'url';
import { makeRepo } from './fixtures/pr-git.js';
import { writeGoal } from '../src/goal-store.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = join(ROOT, 'dist', 'cli.js');
let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const TMP = mkdtempSync(join(tmpdir(), 'kg-module-prime-'));
const HOME = join(TMP, 'home');
mkdirSync(HOME, { recursive: true });

function put(root: string, rel: string, text: string): void {
  mkdirSync(join(root, rel, '..'), { recursive: true });
  writeFileSync(join(root, rel), text);
}
function project(label: string, withDocs: boolean): { root: string; kgDir: string; cleanup: () => void } {
  const repo = makeRepo(`kg-mp-${label}-`);
  put(repo.root, '.knowledge-graph/config.json', JSON.stringify({ project_id: `mp-${label}`, project_name: `mp-${label}` }));
  if (withDocs) {
    put(repo.root, 'docs/arch/arch-kit.yaml', 'title: fixture\n');
    put(repo.root, 'docs/arch/M01-alpha/module.yaml', 'id: M01\nname: "Alpha"\nowns:\n  - "src/a/**"\n');
    put(repo.root, 'docs/arch/M03-shared/module.yaml', 'id: M03\nname: "Shared"\nowns:\n  - "src/shared/**"\n');
  }
  return { root: repo.root, kgDir: join(repo.root, '.knowledge-graph'), cleanup: repo.cleanup };
}
function syncBead(kgDir: string, ref: string, status: string, tags: string[]): void {
  put(kgDir, `sync/chunks/sync-${ref}.json`, JSON.stringify({
    attachment_refs: [], blocked_by: [], category: 'issue', content: ref, domain: 'issues', entities: [], importance: 'medium',
    issue_priority: 'p2', issue_ref: ref, issue_status: status, keywords: ['x', 'y'], layer: 'core-knowledge', lifecycle: 'active',
    source: '', summary: `Bead ${ref}`, sync_id: `sync-${ref}`, tags, version: 1, created_at: '2026-12-16T00:00:00.000Z', updated_at: '2026-12-16T00:00:00.000Z',
  }));
}
/** additionalContext of `kg prime` (SessionStart startup) in the project. */
function prime(root: string, sessionId: string, settings?: object): string {
  const r = spawnSync(process.execPath, [CLI, 'prime'], {
    input: JSON.stringify({ source: 'startup', session_id: sessionId }), cwd: root, encoding: 'utf-8',
    env: {
      ...process.env, HOME, CLAUDE_PROJECT_DIR: root, KG_SESSIONS_DIR: join(TMP, 'sessions'), TMPDIR: join(TMP, 'hook-tmp'),
      TMUX_PANE: '', CLAUDE_CODE_MESSAGING_SOCKET: '', ...(settings ? { KG_SETTINGS: JSON.stringify(settings) } : {}),
    },
  });
  const line = (r.stdout ?? '').trim().split('\n').filter(l => l.startsWith('{')).pop();
  try { return line ? JSON.parse(line).hookSpecificOutput?.additionalContext ?? '' : ''; } catch { return ''; }
}

try {
  if (!existsSync(CLI)) { console.error('dist/cli.js missing: run npm run build first'); process.exit(2); }
  const p = project('a', true);
  try {
    syncBead(p.kgDir, 'knowle-p1', 'open', ['module:M03', 'module:m01', 'pr-step-not']);
    writeGoal(p.kgDir, 'P1', { goal: 'work on p1', issue_ref: 'knowle-p1' });
    const t = prime(p.root, 'P1');
    assert(t.includes('Modules of knowle-p1: M01 Alpha, M03 Shared'), 'AC-6: prime shows the bead\'s modules with their names', t);
    assert(t.indexOf('work on p1') >= 0 && t.indexOf('Modules of knowle-p1') > t.indexOf('work on p1') && t.indexOf('Modules of knowle-p1') - t.indexOf('(Session: P1)') < 40, 'next to the goal block', t);

    syncBead(p.kgDir, 'knowle-p0', 'open', []);
    writeGoal(p.kgDir, 'P0', { goal: 'work on p0', issue_ref: 'knowle-p0' });
    assert(!prime(p.root, 'P0').includes('Modules of'), 'a bead that names no modules adds no line');

    assert(!prime(p.root, 'P1', { modules: { pre_edit: 'off' } }).includes('Modules of'), 'modules.pre_edit off adds no line');
    assert(prime(p.root, 'P1', { modules: { pre_edit: 'card' } }).includes('Modules of knowle-p1: M01 Alpha, M03 Shared'), 'card still shows the modules');

    syncBead(p.kgDir, 'knowle-p2', 'open', ['module:M07']);
    writeGoal(p.kgDir, 'P2', { goal: 'work on p2', issue_ref: 'knowle-p2' });
    assert(/Modules of knowle-p2: M07(\n|$)/.test(prime(p.root, 'P2')), 'an id the map does not hold shows alone');

    assert(!prime(p.root, 'NOGOAL').includes('Modules of'), 'no goal and no anchor: no line');
  } finally { p.cleanup(); }

  const bare = project('b', false);
  try {
    syncBead(bare.kgDir, 'knowle-b1', 'open', ['module:M01']);
    writeGoal(bare.kgDir, 'B1', { goal: 'work on b1', issue_ref: 'knowle-b1' });
    const t = prime(bare.root, 'B1');
    assert(/Modules of knowle-b1: M01(\n|$)/.test(t), 'a project with no module map shows the ids alone', t);
  } finally { bare.cleanup(); }
} finally { rmSync(TMP, { recursive: true, force: true }); }
console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
