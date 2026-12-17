#!/usr/bin/env npx tsx
/**
 * Worktree-shared KG (Epic knowle-ftsge71, EV-2): a linked git worktree uses the main checkout's KG.
 * A temp repository with a real `git worktree add`, a temp daemon in the main checkout (fake Ollama), temp HOME.
 * Checks: commands, `kg serve` and the generated hook helper reach the main project with no second daemon;
 * a packet is read in the main checkout from the worktree (gate, todo sync, tick, evidence run on the worktree
 * branch); the worktree's git status lists no .knowledge-graph path; kg init / setup-hooks / setup-skills are
 * refused; a newer main kg_format refuses every command. Needs `npm run build` (the daemon runs from dist/).
 */
import { spawn } from 'child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'fs';
import { join } from 'path';
import { createHash } from 'crypto';
import { makeGoodPacket, withRefs, fakeReview, epicOf, TSX, CLI, type GoodPacket } from './fixtures/pr-fixture.js';
import { gitc, commitAll } from './fixtures/pr-git.js';
import { startTempDaemon } from './fixtures/pr-daemon.js';
import { loadLedger } from '../src/pr/evidence.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

interface Watched { exit: Promise<{ code: number | null; signal: string | null; out: string }> }
const watch = (proc: ReturnType<typeof spawn>): Watched => {
  let out = '';
  proc.stdout?.on('data', (c: Buffer) => { out += c.toString(); });
  proc.stderr?.on('data', (c: Buffer) => { out += c.toString(); });
  return { exit: new Promise(res => proc.on('close', (code, signal) => res({ code, signal, out }))) };
};
/**
 * A wait for an event (timed-tests-2 R-7): it ends on the condition or on the end of the process that should cause it, never on a
 * fixed time. It prints what it waits for first, so a run stopped here ends with that line; once the process has exited it checks
 * the condition one more time and then fails with the exit code and the last 20 lines of the process's output.
 */
const waitFor = async (cond: () => boolean, what: string, child: Watched): Promise<void> => {
  console.error(`    waiting for ${what}`);
  const state: { ended: { code: number | null; signal: string | null; out: string } | null } = { ended: null };
  void child.exit.then(e => { state.ended = e; });
  while (!cond()) {
    if (state.ended) {
      if (cond()) return;
      const e = state.ended;
      throw new Error(`the process exited before ${what}: exit ${e.code}${e.signal ? ` (${e.signal})` : ''}\n${e.out.split('\n').slice(-20).join('\n')}`);
    }
    await sleep(20);
  }
};

const g: GoodPacket = await makeGoodPacket();
const sessions = join(g.repo.tmp, 'sessions');
mkdirSync(sessions, { recursive: true });
process.env.KG_SESSIONS_DIR = sessions;
const env: NodeJS.ProcessEnv = { ...g.env, KG_SESSIONS_DIR: sessions, CLAUDE_CODE_SESSION_ID: 'wt-e2e-session' };
// Async, not spawnSync (dogfood item 36, proven cause): a step that blocks the event loop for more than 5 s keeps this process from
// seeing the daemon close its idle keep-alive socket, and the next fetch then reuses the dead pooled socket (ECONNRESET).
const run = (cmd: string, args: string[], cwd: string, runEnv: NodeJS.ProcessEnv) => new Promise<{ status: number | null; out: string; err: string }>(resolveRun => {
  const c = spawn(cmd, args, { cwd, env: runEnv, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; let err = '';
  c.stdout.on('data', x => { out += x; }); c.stderr.on('data', x => { err += x; });
  c.on('close', status => resolveRun({ status, out, err }));
});
const kg = (cwd: string, args: string[]) => run(TSX, [CLI, ...args], cwd, env);

// The main checkout goes back to main; the worktree takes the packet's branch (a branch is checked out once).
gitc(g.root, 'checkout', '-q', 'main');
const wt = join(g.repo.tmp, 'wt');
gitc(g.root, 'worktree', 'add', '-q', wt, g.branch);
const daemon = await startTempDaemon(g.root);
// A registered client keeps the temporary daemon from its 60 s idle shutdown for as long as this process lives (the same call as
// consult-push-test); if this process dies the daemon drops the client at its next check and the idle rule applies again.
// Without it any step that takes over 60 s (a slow machine) ends with "connection refused" from the daemon.
await fetch(`${daemon.url}/rpc/connect`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ session_id: daemon.sessionId, pid: process.pid }) });
console.error(`client pid ${process.pid}`);
const daemonPid = Number(readFileSync(join(g.kgDir, 'daemon.pid'), 'utf-8').trim());
console.error(`daemon pid ${daemonPid}, log ${join(g.kgDir, 'logs', 'daemon.log')}`); // what a run killed from outside needs to find the daemon's reaper and idle lines
const rpc = (method: string, params: Record<string, unknown>): Promise<unknown> => daemon.rpc(method, params);
try {
  const mainPort = readFileSync(join(g.kgDir, 'daemon.port'), 'utf-8').trim();
  console.error('\n📋 one project, one daemon');
  assert(existsSync(join(wt, '.knowledge-graph', 'config.json')), 'fixture: the worktree carries its own tracked config.json');

  const sync = await kg(wt, ['pr', 'todo', 'sync', '--packet', g.id]);
  assert(sync.status === 0, 'kg pr todo sync in the worktree reaches the main daemon and the main packet', sync.out + sync.err);
  const shown = await rpc('issue_show', { issue_ref: g.beadRef }) as { steps?: unknown[] };
  assert(Array.isArray(shown.steps) && shown.steps.length > 0, 'the main daemon holds the step beads made from the worktree', JSON.stringify(shown).slice(0, 200));

  // E-12: a serve process that exits without writing its record ends the wait at once and the failure carries its output
  {
    const gone = watch(spawn(process.execPath, ['-e', 'console.error("serve gone"); process.exit(4)'], { stdio: ['ignore', 'pipe', 'pipe'] }));
    let msg = '';
    try { await waitFor(() => existsSync(join(sessions, 'never-written.json')), 'the serve record', gone); } catch (e) { msg = (e as Error).message; }
    assert(msg.includes('exited before the serve record: exit 4') && msg.includes('serve gone'), 'a wait whose process exits without the record fails at once with its exit code and output (E-12)', msg);
  }
  const child = spawn(process.execPath, [new URL('../dist/cli.js', import.meta.url).pathname, 'serve'], {
    cwd: wt, env: { ...env, PWD: wt, CLAUDE_CODE_SESSION_ID: 'wt-serve-session' }, stdio: ['pipe', 'pipe', 'pipe'],
  });
  try {
    const rec = join(sessions, 'wt-serve-session.json');
    let waitError = '';
    try { await waitFor(() => existsSync(rec), 'the serve record', watch(child)); } catch (e) { waitError = (e as Error).message; }
    const pd = existsSync(rec) ? JSON.parse(readFileSync(rec, 'utf-8')).project_dir : '';
    assert(pd === g.root, 'kg serve started in the worktree runs on the main checkout project', waitError || `project_dir ${pd}`);
  } finally { child.kill('SIGTERM'); }
  assert(readFileSync(join(g.kgDir, 'daemon.port'), 'utf-8').trim() === mainPort, 'still one daemon: the main daemon.port is unchanged');

  // the hook helper
  const gen = join(g.repo.tmp, 'gen');
  mkdirSync(gen, { recursive: true });
  await run('bash', [new URL('./setup-hooks.sh', import.meta.url).pathname], gen, { ...env, PWD: gen });
  const found = await run('bash', ['-c', '. "$1"; kg_find_dir', 'x', join(gen, '.claude', 'hooks', 'kg-lib.sh')], wt, { ...env, PWD: wt, CLAUDE_PROJECT_DIR: wt });
  assert(found.out.trim() === g.root, 'kg_find_dir from the worktree prints the main checkout project', found.out + found.err);

  console.error('\n📋 a packet seen from both checkouts');
  const gateRun = await kg(wt, ['pr', 'gate']);
  assert(gateRun.status === 0, 'kg pr gate in the worktree finds the packet of the worktree branch and passes (lint, diff hash on the worktree)', gateRun.out + gateRun.err);
  const tick = await kg(wt, ['pr', 'tick', 'T-1.1', '--packet', g.id]);
  assert(tick.status === 0 && /ticked T-1\.1/.test(tick.out), 'kg pr tick in the worktree', tick.out + tick.err);
  assert(/\[x\]\s*\[T-1\.1\]/.test(readFileSync(join(g.dir, 'TODO.md'), 'utf-8')), 'the tick is in the main checkout packet at once');
  assert(!existsSync(join(wt, '.knowledge-graph', 'state')), 'the worktree holds no packet or state folder');

  writeFileSync(join(wt, 'lib', 'wtonly.dart'), 'void wtOnly() {}\n');
  commitAll(wt, withRefs('worktree only', g.beadRef));
  const ev = await kg(wt, ['pr', 'evidence', 'run', '--row', 'EV-1', '--', 'make', 'gate', 'TEST=test/export_test.dart']);
  const last = loadLedger(g.dir).records.at(-1);
  const wtHead = gitc(wt, 'rev-parse', 'HEAD');
  assert(ev.status === 0 && last?.head_sha === wtHead && wtHead !== gitc(g.root, 'rev-parse', 'HEAD'), 'kg pr evidence run in the worktree records the worktree head, in the main checkout ledger', ev.out + ev.err + JSON.stringify(last));

  // R-2: a bead made through the main daemon and never committed opens as a packet in a worktree.
  const wt2 = join(g.repo.tmp, 'wt2');
  gitc(g.root, 'worktree', 'add', '-q', '-b', 'feat/wt-new', wt2, 'main');
  const created = await rpc('issue_create', { title: 'A bead made in the main checkout', description: 'Not committed anywhere.', priority: 'p2' }) as { ref?: string; issue_ref?: string };
  const newRef = String(created.issue_ref ?? created.ref ?? '');
  fakeReview(g.kgDir, 'epic', epicOf(g.set(), 'A bead made in the main checkout', 'Not committed anywhere.')); // the Epic counts as reviewed (Epic knowle-mpwa6d9 BR-4); this test is about the worktree
  const made = await kg(wt2, ['pr', 'new', 'wt-new', '--bead', newRef]);
  assert(newRef !== '' && made.status === 0 && existsSync(join(g.kgDir, 'state', 'pr', 'wt-new', 'packet.json')), 'kg pr new in a worktree opens a packet for a bead only the main KG holds, in the main checkout', `${newRef} ${made.out}${made.err}`);
  assert(JSON.parse(readFileSync(join(g.kgDir, 'state', 'pr', 'wt-new', 'packet.json'), 'utf-8')).branch === 'feat/wt-new', 'the packet is bound to the worktree branch, not the main checkout branch');
  assert(!existsSync(join(wt2, '.knowledge-graph', 'state')) && !gitc(wt2, 'status', '--porcelain').includes('.knowledge-graph'), 'the second worktree stays clean');

  console.error('\n📋 nothing is written into the worktree');
  const porcelain = gitc(wt, 'status', '--porcelain');
  assert(!porcelain.includes('.knowledge-graph'), 'git status --porcelain in the worktree lists no .knowledge-graph path', porcelain);
  const stray = ['daemon.port', 'daemon.pid', 'data', 'activity.log', 'cache', 'logs', 'sync/manifest.json'].filter(f => existsSync(join(wt, '.knowledge-graph', f)));
  assert(stray.length === 0, 'the worktree has no daemon files, database, activity log or manifest', stray.join(','));
  // Item 8 (Epic knowle-99jqzd4): kg init and kg setup-hooks --local stay refused; setup-hooks and setup-skills install into the worktree.
  for (const args of [['init'], ['setup-hooks', '--local']]) {
    const r = await kg(wt, args);
    assert(r.status === 1 && r.err.includes(g.root) && r.err.includes('which holds the project | fix: run it there'), `E-12: kg ${args.join(' ')} in the worktree is refused and names the main checkout`, r.out + r.err);
  }
  assert(!existsSync(join(wt, '.claude')), 'the refused commands wrote no .claude folder');
  const hashTree = (dir: string): string => { const out: string[] = []; const walk = (d: string) => { if (!existsSync(d)) return; for (const n of readdirSync(d).sort()) { const f = join(d, n); statSync(f).isDirectory() ? walk(f) : out.push(`${f}:${createHash('sha256').update(readFileSync(f)).digest('hex')}`); } }; walk(dir); return out.join('\n'); };
  const mainClaudeBefore = hashTree(join(g.root, '.claude'));
  const hooks = await kg(wt, ['setup-hooks']);
  assert(hooks.status === 0, 'E-11: kg setup-hooks in the worktree exits 0', hooks.out + hooks.err);
  assert(existsSync(join(wt, '.claude', 'hooks', 'kg-pr-gate.sh')), 'E-11: the gate hook is installed in the worktree');
  const wtSettings = existsSync(join(wt, '.claude', 'settings.json')) ? readFileSync(join(wt, '.claude', 'settings.json'), 'utf-8') : '';
  assert(wtSettings.includes('kg-pr-gate.sh'), 'E-11: the worktree .claude/settings.json holds the KG hook entries', wtSettings.slice(0, 200));
  const skills = await kg(wt, ['setup-skills']);
  assert(skills.status === 0 && existsSync(join(wt, '.claude', 'skills', 'kg-work', 'SKILL.md')), 'E-11: kg setup-skills in the worktree exits 0 and installs a skill', skills.out + skills.err);
  assert(hashTree(join(g.root, '.claude')) === mainClaudeBefore, 'E-11: every file under the main checkout .claude keeps its hash');
  console.error('\n📋 a newer main kg_format refuses the worktree');
  const cfgPath = join(g.kgDir, 'config.json');
  const cfg = JSON.parse(readFileSync(cfgPath, 'utf-8'));
  writeFileSync(cfgPath, JSON.stringify({ ...cfg, kg_format: 99 }));
  const refused = await kg(wt, ['pr', 'status']);
  assert(refused.status === 1 && refused.err.includes(`main checkout ${g.root} holds kg_format 99`) && refused.err.includes('fix: re-run the installer'), 'every command in the worktree is refused with the fix line', refused.out + refused.err);
  const main = await kg(g.root, ['pr', 'status']);
  assert(!main.err.includes('holds kg_format'), 'the main checkout itself is not refused by this rule');
  writeFileSync(cfgPath, JSON.stringify(cfg));
} finally {
  await daemon.stop();
  // stop() returns once the daemon process is gone: a lookup right after it finds nothing, on a pass, a failed check and a thrown error alike
  let daemonAlive = true;
  try { process.kill(daemonPid, 0); } catch (e) { daemonAlive = (e as NodeJS.ErrnoException).code === 'EPERM'; }
  assert(!daemonAlive, `the temporary daemon (pid ${daemonPid}) is gone after stop()`);
  g.cleanup();
}
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
