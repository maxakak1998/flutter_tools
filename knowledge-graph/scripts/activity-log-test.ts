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
import { spawn, spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { rotateIfLarge, appendActivity } from '../src/activity-log.js';
import { writeExe } from './fixtures/exe.js';
import { endInput } from './fixtures/child-input.js';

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

    // Claude Code hands a hook the answer of an MCP tool as a list of text blocks
    const fire = (input: Record<string, unknown>) => {
      writeFileSync(log, '');
      const r = spawnSync('bash', [join(hooks, 'kg-activity-tracker.sh')], { cwd: projectDir, env: { ...env, KG_ACTIVITY_LOG_MAX_BYTES: '100000' }, encoding: 'utf-8', input: JSON.stringify({ session_id: sid, ...input }) });
      const { ts: _ts, ...line } = lines(log).length === 1 ? JSON.parse(lines(log)[0]) : {} as Record<string, unknown>;
      for (const [k, v] of Object.entries(line)) if (typeof v === 'string') (line as Record<string, unknown>)[k] = v.trim(); // the hook leaves a space where a line ended
      return { line: JSON.stringify(Object.entries(line).sort()), stderr: r.stderr };
    };
    const kgCalls: Array<[string, Record<string, unknown>, Record<string, unknown>]> = [
      ['knowledge_query', { query: 'a'.repeat(100) + 'b'.repeat(50) }, { query: 'a'.repeat(100) }], // a question is cut at 100 characters
      ['knowledge_store', { content: 'c', metadata: { domain: 'd', category: 'rule', source: 's', summary: 'sum' } }, { domain: 'd', category: 'rule', source: 's', summary: 'sum' }],
      ['life_store', { content: 'c', metadata: { domain: 'd', category: 'insight', source: 's', summary: 'sum' } }, { domain: 'd', category: 'insight', source: 's', summary: 'sum' }],
      ['knowledge_validate', { id: 'i1', action: 'confirm', evidence: 'seen' }, { id: 'i1', action: 'confirm', evidence: 'seen' }],
      ['life_feedback', { id: 'i1', outcome: 'success', context: 'seen' }, { id: 'i1', action: 'success', evidence: 'seen' }],
      ['knowledge_promote', { id: 'i1', reason: 'r' }, { id: 'i1', reason: 'r' }],
      ['knowledge_evolve', { id: 'i1', new_metadata: { domain: 'd', category: 'rule' } }, { id: 'i1', domain: 'd', category: 'rule' }],
      ['knowledge_delete', { id: 'i1', reason: 'r' }, { id: 'i1', reason: 'r' }],
      ['life_draft_skill', { domain: 'd' }, { domain: 'd' }],
      ['knowledge_evolve', { id: 'i1' }, { id: 'i1', domain: '', category: '' }], // no new_metadata: the keys stay
    ];
    for (const [name, input, want] of kgCalls) {
      const tool = `mcp__knowledge-graph__${name}`;
      const { line, stderr } = fire({ tool_name: tool, tool_input: input, tool_response: [{ type: 'text', text: JSON.stringify({ ok: true, data: { id: 'i9' } }) }] });
      assert(stderr === '' && line === JSON.stringify(Object.entries({ session: sid, event: 'tool', tool, ...want }).sort()), `SL ${name === 'knowledge_query' ? 'R-7' : 'new_metadata' in input || name !== 'knowledge_evolve' ? 'R-8' : 'E-8'} ${name}: one line with the fields of the call`, `${line} ${stderr.slice(0, 120)}`);
    }
    // a failed call comes with `error` (PostToolUseFailure) and is logged as one
    const failedTool = 'mcp__knowledge-graph__knowledge_query';
    const failedCall = fire({ tool_name: failedTool, tool_input: { query: 'q' }, error: 'daemon is down' });
    assert(failedCall.line === JSON.stringify(Object.entries({ session: sid, event: 'tool_error', tool: failedTool, error: 'daemon is down' }).sort()), 'SL E-4 a failed call is logged as tool_error with its message', failedCall.line);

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

/** Part D: rotation under a lock (R-12; E-13, E-14, E-23). */
async function partD(): Promise<void> {
  console.error('\n📋 Part D: rotation under a lock (controlled overlap, 20 writers, dead and live locks)');
  const p = turnProject();
  try {
    const proj = join(p.dir, 'proj');
    const tracker = join(proj, '.claude', 'hooks', 'kg-activity-tracker.sh');
    const lock = `${p.log}.lock`;
    const gate = join(p.dir, 'gate');
    mkdirSync(gate);
    // `ln` and `mv` that stop before they act while HOLD_<NAME> is set, until the test writes the .go file.
    for (const tool of ['ln', 'mv']) {
      const hold = '$HOLD_' + tool.toUpperCase();
      writeExe(join(gate, tool), `#!/bin/sh\nif [ -n "${hold}" ]; then : > "${hold}.at"; while [ ! -e "${hold}.go" ]; do sleep 0.02; done; fi\nexec /bin/${tool} "$@"\n`);
    }
    const env = { ...process.env, CLAUDE_PROJECT_DIR: proj, KG_ACTIVITY_LOG_MAX_BYTES: '10000', PATH: `${gate}:${process.env.PATH}` };
    const run = (command: string, extra: Record<string, string> = {}): Promise<number | null> => new Promise((done) => {
      const child = spawn('bash', [tracker], { cwd: proj, env: { ...env, ...extra }, stdio: ['pipe', 'ignore', 'inherit'] });
      child.on('close', done);
      endInput(child, JSON.stringify({ session_id: 's', tool_name: 'Bash', tool_input: { command } }));
    });
    const old = Array.from({ length: 200 }, (_, i) => `old-${i} ${'x'.repeat(60)}`);
    const reset = (): void => {
      for (const f of [`${p.log}.1`, lock, `${lock}.break`]) rmSync(f, { force: true });
      writeFileSync(p.log, old.join('\n') + '\n');
    };
    const missing = (commands: string[]): string => {
      const all = [...lines(`${p.log}.1`), ...lines(p.log)];
      const lostOld = old.filter((l) => !all.includes(l)).length;
      // The tracker's Bash lines end the command with a space (its newline, translated).
      const lostNew = commands.filter((c) => !all.some((l) => String(JSON.parse(l.startsWith('{') ? l : '{}').command).trim() === c));
      return lostOld || lostNew.length ? `${lostOld} old lines lost, new lines lost: ${lostNew.join(' ') || 'none'}` : '';
    };

    // The second writer has checked the size and stops at `tool`; the first one then runs to its end.
    for (const tool of ['mv', 'ln']) {
      reset();
      const hold = join(p.dir, `hold-${tool}`);
      let ended = false;
      const second = run('second', { [`HOLD_${tool.toUpperCase()}`]: hold }).then((c) => { ended = true; return c; });
      while (!existsSync(`${hold}.at`) && !ended) await new Promise((r) => setTimeout(r, 10));
      assert(!ended, `the second writer checked the size and stopped before its ${tool}`);
      const first = await run('first');
      writeFileSync(`${hold}.go`, '');
      const codes = [first, await second];
      assert(codes.join() === '0,0', `both writers exit 0 (stop at ${tool})`, codes.join());
      assert(!missing(['first', 'second']), `controlled overlap (stop at ${tool}): every old and new line is present`, missing(['first', 'second']));
    }

    reset();
    const many = Array.from({ length: 20 }, (_, i) => `writer-${i}`);
    const codes = await Promise.all(many.map((c) => run(c)));
    assert(codes.every((c) => c === 0) && !missing(many), 'E-13: 20 writers over the limit keep the old lines and 20 new ones', missing(many));
    assert(lines(`${p.log}.1`).length >= old.length && !existsSync(lock), 'the log rotated and no lock is left');

    const dead = String(spawnSync('true').pid);
    const rotated = (): boolean => lines(`${p.log}.1`)[0] === old[0];
    for (const [name, content] of [['of a dead process', `${dead}\n`], ['without a process id', '']]) {
      reset();
      writeFileSync(lock, content);
      await run('blocked');
      assert(!rotated() && existsSync(lock) && !missing(['blocked']), `E-14: with a lock ${name} the tracker appends and does not rotate`);
      assert(rotateIfLarge(p.log, 10000) && rotated() && !existsSync(lock), `E-14: rotateIfLarge removes a lock ${name} and rotates`);
    }

    reset();
    writeFileSync(lock, `${process.pid}\n`);
    await run('held');
    process.env.KG_ACTIVITY_LOG_MAX_BYTES = '10000';
    appendActivity(p.log, { command: 'from-kg' });
    delete process.env.KG_ACTIVITY_LOG_MAX_BYTES;
    assert(!rotated() && existsSync(lock) && !missing(['held', 'from-kg']), 'E-23: a live lock is left alone, both writers append and neither rotates');

    reset();
    writeFileSync(lock, `${dead}\n`);
    writeFileSync(`${lock}.break`, `${process.pid}\n`);
    assert(!rotateIfLarge(p.log, 10000) && existsSync(lock), 'a dead lock is left to the live process that is removing it');
    writeFileSync(`${lock}.break`, `${dead}\n`);
    rotateIfLarge(p.log, 10000);
    assert(rotateIfLarge(p.log, 10000) && rotated() && !existsSync(lock) && !existsSync(`${lock}.break`), 'a remover that died is cleared and the log rotates');

    const hooks = JSON.parse(readFileSync(join(proj, '.claude', 'settings.local.json'), 'utf-8')).hooks;
    const regs = (Object.values(hooks).flat() as { hooks: { command: string }[] }[]).flatMap((e) => e.hooks).filter((h) => h.command.includes('kg-activity-tracker.sh'));
    assert(regs.length === 2 && regs.every((h) => !('async' in h)), 'R-11: both tracker registrations run in the foreground', JSON.stringify(regs));
  } finally {
    rmSync(p.dir, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  console.error('🧪 activity.log rotation test');
  console.error('═'.repeat(50));
  const dir = mkdtempSync(join(tmpdir(), 'kg-activity-log-'));
  try {
    partA(dir);
    partB();
    partC();
    await partD();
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
