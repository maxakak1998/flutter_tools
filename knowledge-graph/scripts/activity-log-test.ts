#!/usr/bin/env npx tsx

/**
 * activity.log rotation + per-turn event test.
 *
 * Part A (source, pure fs): rotateIfLarge/appendActivity — over the cap the log
 * moves to activity.log.1 (replacing the old .1), under the cap nothing moves.
 * Part B (bash): installs the hooks with scripts/setup-hooks.sh into a TEMP project
 * and runs the generated kg-activity-tracker.sh (rotates, same env cap).
 * Part C: the registered PostToolUse and Stop hooks, fired as Claude Code would, give one `turn_stop` line per turn with
 * edits, counting that turn's edits of the main agent only (Epic knowle-jmkfenu, R-4).
 * Requires jq. Never touches a real project.
 */

import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, renameSync } from 'fs';
import { join, dirname } from 'path';
import { tmpdir } from 'os';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { rotateIfLarge, appendActivity } from '../src/activity-log.js';
import { writeExe } from './fixtures/exe.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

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

function lines(path: string): string[] {
  return existsSync(path) ? readFileSync(path, 'utf-8').split('\n').filter(Boolean) : [];
}

function partA(dir: string): void {
  console.error('\n📋 Part A: rotateIfLarge / appendActivity');
  const log = join(dir, 'activity.log');
  writeFileSync(log, 'x'.repeat(50) + '\n');
  assert(rotateIfLarge(log, 100) === false && !existsSync(`${log}.1`), 'under the cap → no rotation');
  assert(rotateIfLarge(join(dir, 'missing.log'), 1) === false, 'missing file → no rotation, no throw');

  writeFileSync(log, 'old-1\n' + 'y'.repeat(200) + '\n');
  process.env.KG_ACTIVITY_LOG_MAX_BYTES = '100';
  appendActivity(log, { event: 'session_start', n: 1 });
  assert(lines(`${log}.1`)[0] === 'old-1', 'over the cap → old content moved to activity.log.1');
  assert(lines(log).length === 1 && JSON.parse(lines(log)[0]).n === 1, 'new entry starts a fresh activity.log');

  writeFileSync(log, 'old-2\n' + 'z'.repeat(200) + '\n');
  appendActivity(log, { event: 'session_start', n: 2 });
  assert(lines(`${log}.1`)[0] === 'old-2', 'second rotation replaces activity.log.1 (keeps ONE previous file)');
  assert(!existsSync(`${log}.2`), 'no activity.log.2 is ever created');
  delete process.env.KG_ACTIVITY_LOG_MAX_BYTES;
}

function partB(): void {
  console.error('\n📋 Part B: generated hook scripts (setup-hooks.sh into a temp project)');
  if (spawnSync('jq', ['--version']).status !== 0) {
    assert(false, 'jq is installed (required by the hooks)');
    return;
  }
  const projectDir = mkdtempSync(join(tmpdir(), 'kg-activity-hooks-'));
  try {
    const kgDir = join(projectDir, '.knowledge-graph');
    mkdirSync(kgDir, { recursive: true });
    // A real project: the hooks find it through kg-lib.sh's kg_find_dir, which needs config.json.
    writeFileSync(join(kgDir, 'config.json'), JSON.stringify({ version: 1, project_id: 'activity-log-test', project_name: 'activity-log-test' }) + '\n');
    const setup = spawnSync('bash', [join(__dirname, 'setup-hooks.sh')], { cwd: projectDir, encoding: 'utf-8' });
    assert(setup.status === 0, 'setup-hooks.sh succeeds in a temp project', (setup.stderr || setup.stdout).slice(-300));
    const hooks = join(projectDir, '.claude', 'hooks');
    const log = join(kgDir, 'activity.log');
    const sid = 'activity-log-test-session';
    const env = { ...process.env, KG_ACTIVITY_LOG_MAX_BYTES: '300', CLAUDE_PROJECT_DIR: projectDir };

    writeFileSync(log, 'legacy-line\n' + 'q'.repeat(400) + '\n');
    const tracker = spawnSync('bash', [join(hooks, 'kg-activity-tracker.sh')], {
      cwd: projectDir,
      env,
      input: JSON.stringify({ session_id: sid, tool_name: 'Grep', tool_input: { pattern: 'foo', path: '.' } }),
      encoding: 'utf-8',
    });
    assert(tracker.status === 0, 'kg-activity-tracker.sh exits 0', tracker.stderr);
    assert(lines(`${log}.1`)[0] === 'legacy-line', 'tracker hook rotated the oversized log to activity.log.1');
    const fresh = lines(log);
    assert(fresh.length === 1 && JSON.parse(fresh[0]).tool === 'Grep', 'tracker hook appended its event to a fresh activity.log', fresh.join(' | '));

    const small = spawnSync('bash', [join(hooks, 'kg-activity-tracker.sh')], {
      cwd: projectDir,
      env,
      input: JSON.stringify({ session_id: sid, tool_name: 'Bash', tool_input: { command: 'ls' } }),
      encoding: 'utf-8',
    });
    assert(small.status === 0 && lines(log).length === 2 && lines(`${log}.1`)[0] === 'legacy-line', 'under the cap the tracker just appends (no rotation)');

  } finally {
    rmSync(projectDir, { recursive: true, force: true });
  }
}

/** A temp project with the local hook set; fire() runs every registration of an event that matches the tool. */
function turnProject() {
  const dir = mkdtempSync(join(tmpdir(), 'kg-turn-'));
  const proj = join(dir, 'proj'); const bin = join(dir, 'bin'); const tmp = join(dir, 'tmp');
  for (const d of [join(proj, '.knowledge-graph'), bin, tmp, join(dir, 'home')]) mkdirSync(d, { recursive: true });
  writeFileSync(join(proj, '.knowledge-graph', 'config.json'), JSON.stringify({ version: 1, project_id: 'turn-test', project_name: 'turn-test' }) + '\n');
  const root = join(__dirname, '..');
  writeExe(join(bin, 'kg'), `#!/bin/sh\nexec "${process.execPath}" --import "${join(root, 'node_modules', 'tsx', 'dist', 'loader.mjs')}" "${join(root, 'src', 'cli.ts')}" "$@"\n`);
  const env = { ...process.env, HOME: join(dir, 'home'), TMPDIR: tmp, CLAUDE_PROJECT_DIR: proj, KG_SESSIONS_DIR: join(dir, 'sessions'), PATH: `${bin}:${process.env.PATH}` };
  const setup = spawnSync('bash', [join(__dirname, 'setup-hooks.sh')], { cwd: proj, env, encoding: 'utf-8' });
  assert(setup.status === 0, 'setup-hooks.sh succeeds in a temp project', (setup.stderr || setup.stdout).slice(-300));
  const settings = JSON.parse(readFileSync(join(proj, '.claude', 'settings.local.json'), 'utf-8'));
  const fire = (event: string, input: Record<string, unknown>): void => {
    const tool = String(input.tool_name ?? '');
    for (const e of settings.hooks[event] ?? []) {
      if (e.matcher && !new RegExp(`^(${e.matcher})$`).test(tool)) continue;
      for (const h of e.hooks) {
        const r = spawnSync('bash', ['-c', h.command], { cwd: proj, env, input: JSON.stringify({ session_id: 'turn-session', hook_event_name: event, ...input }), encoding: 'utf-8' });
        if (r.status !== 0) assert(false, `${event} hook exits 0: ${h.command}`, `${r.status} ${r.stderr}`);
      }
    }
  };
  const log = join(proj, '.knowledge-graph', 'activity.log');
  return {
    dir, log,
    edit: (file: string, agent?: string) => fire('PostToolUse', { tool_name: 'Edit', tool_input: { file_path: join(proj, file) }, ...(agent ? { agent_id: agent } : {}) }),
    stop: (active = false) => fire('Stop', { stop_hook_active: active }),
    turns: (): number[] => [...lines(`${log}.1`), ...lines(log)].map((l) => JSON.parse(l)).filter((l) => l.event === 'turn_stop').map((l) => l.edits),
  };
}

function partC(): void {
  console.error('\n📋 Part C: one turn_stop line per turn with edits, through the registered hooks');
  const p = turnProject();
  try {
    for (const f of ['lib/a.dart', 'lib/b.dart', 'lib/c.dart']) p.edit(f);
    p.stop();
    for (const f of ['lib/d.dart', 'lib/e.dart']) p.edit(f);
    p.stop();
    p.stop();
    assert(p.turns().join() === '3,2', 'E-1: 3 edits, stop, 2 edits, stop, stop without edits -> lines with 3 and 2', p.turns().join() || '(no line)');

    p.edit('lib/a.dart', 'helper-1');
    p.stop();
    assert(p.turns().join() === '3,2', 'E-3: only a helper edited -> no line', p.turns().join());
    assert(lines(p.log).some((l) => JSON.parse(l).agent === 'helper-1'), 'the tracker names the helper on its file lines');

    for (const f of ['x.log', 'deps.lock', '.knowledge-graph/daemon.port', '.knowledge-graph/daemon.pid']) p.edit(f);
    p.stop();
    assert(p.turns().join() === '3,2', 'log, lock and daemon files are not counted', p.turns().join());

    p.edit('lib/a.dart');
    p.stop(true);
    assert(p.turns().join() === '3,2', 'stop_hook_active -> no line', p.turns().join());
    renameSync(p.log, `${p.log}.1`);
    p.edit('lib/b.dart');
    p.stop();
    assert(p.turns().join() === '3,2,2', 'E-2: an edit in activity.log.1 still counts after a rotation in the turn', p.turns().join());
  } finally {
    rmSync(p.dir, { recursive: true, force: true });
  }
}

function main(): void {
  console.error('🧪 activity.log rotation test');
  console.error('═'.repeat(50));
  const dir = mkdtempSync(join(tmpdir(), 'kg-activity-log-'));
  try {
    partA(dir);
    partB();
    partC();
  } catch (e) {
    console.error(`\n💥 FATAL: ${e}`);
    if (e instanceof Error) console.error(e.stack);
    failed++;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.error('═'.repeat(50));
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

main();
