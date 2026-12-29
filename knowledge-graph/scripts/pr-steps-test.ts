#!/usr/bin/env npx tsx
/**
 * Step beads from the CLI (KG decision 6c0e065f, task A5).
 *   Part A: no daemon: the tasks as step specs, the reasons a sync does not run, the CLI exit codes,
 *     kg pr abandon with and without open steps in the sync folder.
 *   Part B: a temp daemon from dist/ (npm run build first) and the fake Ollama: create, hide, list, untick,
 *     abandon, through syncSteps and the CLI.
 *   Part D: a tick with no daemon warns, records steps_open, and a step sync clears it.
 * Usage: npx tsx scripts/pr-steps-test.ts [A|B|C|V|M|D]
 */
import { existsSync, readFileSync, writeFileSync, readdirSync, unlinkSync, mkdirSync, utimesSync, rmSync, cpSync, realpathSync } from 'fs';
import { join } from 'path';
import { spawn, spawnSync } from 'child_process';
import { recordPersonPrompt } from '../src/pr/person-prompt.js';
import { makeGoodPacketCopy, withRefs, TSX, CLI, type GoodPacket } from './fixtures/pr-fixture.js';
import { commitAll, gitc } from './fixtures/pr-git.js';
import { openPacket } from '../src/pr/packet-store.js';
import { fullTemplateCheck } from '../src/pr/lint.js';
import { desiredSteps, syncSteps, abandonPacket, stepView, stepLine, blockedWarning, nextReadyStep, readPacketTodo } from '../src/pr/steps.js';
import { hasRule } from './fixtures/rule-id.js';
import { tempDir } from './fixtures/test-cleanup.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const opened = (g: GoodPacket, sessionId = '') => openPacket({ root: g.root, packetId: g.id, sessionId, userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {}, parse: true, check: fullTemplateCheck });
const todo = (g: GoodPacket) => join(g.dir, 'TODO.md');

// Epic knowle-z2lrhvq: dropping a packet needs the person's consent. `asPerson` runs `kg` in session `ps-sess` after the
// person's messages `texts` (sandboxed person records); `texts` empty = the person wrote nothing; `sid` '' = no session id.
const consentBox = tempDir('kg-steps-consent-');
const consentTmp = join(consentBox, 'tmp');
const consentEnv = (sid: string): NodeJS.ProcessEnv => ({ TMPDIR: consentTmp, KG_SESSIONS_DIR: join(consentBox, 'sessions'), CLAUDE_CODE_SESSION_ID: sid });
function asPerson(g: GoodPacket, args: string[], texts: string[], sid = 'ps-sess', at: Date = new Date()): { status: number | null; out: string; errOut: string } {
  for (const t of texts) recordPersonPrompt(sid || 'ps-sess', t, at, { TMPDIR: consentTmp } as NodeJS.ProcessEnv);
  const r = spawnSync(TSX, [CLI, ...args], { cwd: g.root, env: { ...g.env, ...consentEnv(sid) }, encoding: 'utf-8' });
  return { status: r.status, out: r.stdout ?? '', errOut: r.stderr ?? '' };
}

async function partA(): Promise<void> {
  console.error('\n📋 Part A: no daemon (task A5)');
  const g = await makeGoodPacketCopy();
  try {
    const d = desiredSteps(await opened(g));
    assert(d.steps?.map(s => s.tid).join() === 'T-1.1,T-1.2,T-2.1,T-2.2,T-3.1,T-3.2,T-4.1', 'the tasks become step specs in order', JSON.stringify(d));
    assert(d.steps?.map(s => s.phase).join() === '1,1,2,2,3,3,4' && d.steps.every(s => s.done) && d.steps[0].text === 'Define the request type.', 'phase, tick and text');
    const o = await opened(g);
    let r = await syncSteps(o, '');
    assert(!r.synced && r.info.join().includes('no session id'), 'no session id: not synced, said why');
    r = await syncSteps(o, 'session-a');
    assert(!r.synced && r.info.join().includes('no running daemon'), 'no daemon: not synced, never started', r.info.join());
    let c = g.kg(['pr', 'todo', 'sync']);
    assert(c.status === 2 && c.errOut.includes('not synced'), 'kg pr todo sync exits 2 when it could not sync', c.errOut);
    c = g.kg(['pr', 'lint']);
    assert(c.status === 0 && c.errOut.includes('step beads not synced'), 'kg pr lint keeps its exit code and says the steps were not synced', c.errOut);
    c = g.kg(['pr', 'evidence', 'sync']);
    assert(c.status === 0 && c.errOut.includes('step beads not synced'), 'kg pr evidence sync too', c.errOut);
    const good = readFileSync(todo(g), 'utf-8');
    // inside the last phase
    writeFileSync(todo(g), good.replace(/\n## Problems\b/, '\n- [ ] a task line without an id\n## Problems'));
    assert((desiredSteps(await opened(g)).why).includes('rejects'), 'a task line the linter rejects: no projection');
    // below the Problems section (U4b) it is a bad problems item, and the projection is refused all the same
    writeFileSync(todo(g), `${good.trimEnd()}\n- [ ] a task line without an id\n`);
    assert(desiredSteps(await opened(g)).steps === null && desiredSteps(await opened(g)).why.includes('rejects'), 'a task line below Problems: no projection either');
    writeFileSync(todo(g), '# Tasks\n\nNothing yet.\n');
    const empty = desiredSteps(await opened(g));
    assert(empty.steps === null && empty.why === 'no task lines', 'a task file with zero task lines is not projected', JSON.stringify(empty));
    unlinkSync(todo(g));
    assert((desiredSteps(await opened(g)).why).includes('.md is missing'), 'no task file: no projection');
    // a step bead as the daemon exports it (a step ref holds "/", so not through writeBead, which names the file by ref)
    writeFileSync(join(g.kgDir, 'sync', 'chunks', 'step-t11.json'), JSON.stringify({ sync_id: 'step-t11', issue_ref: `${g.beadRef}/${g.id}/T-1.1`, issue_status: 'open', content: 'T-1.1 x', tags: ['pr-step'] }));
    c = asPerson(g, ['pr', 'abandon', '--reason', 'dropped'], [`drop ${g.beadRef}`]);
    assert(c.status === 2 && existsSync(g.dir) && c.out.includes('still open'), 'abandon refuses while a step is open and no daemon can close it', c.out + c.errOut);
    unlinkSync(join(g.kgDir, 'sync', 'chunks', 'step-t11.json'));
  } finally { g.cleanup(); }
  const h = await makeGoodPacketCopy();
  try {
    const c = asPerson(h, ['pr', 'abandon', '--reason', 'not needed'], [`drop ${h.beadRef}`]);
    const moved = join(h.kgDir, 'state', 'pr-abandoned');
    assert(c.status === 0 && !existsSync(h.dir) && readdirSync(moved).length === 1, 'abandon with no open step moves the packet folder', c.out + c.errOut);
    const kept = join(moved, readdirSync(moved)[0], 'abandoned.json');
    assert(JSON.parse(readFileSync(kept, 'utf-8')).reason === 'not needed', 'and records the reason');
  } finally { h.cleanup(); }
}

async function partB(): Promise<void> {
  console.error('\n📋 Part B: a temp daemon (task A5; needs npm run build)');
  const { startTempDaemon } = await import('./fixtures/pr-daemon.js');
  const g = await makeGoodPacketCopy();
  const d = await startTempDaemon(g.root);
  try {
    const sid = d.sessionId;
    let r = await syncSteps(await opened(g, sid), sid);
    assert(r.synced && r.lines.join().includes('7 created'), 'seven steps created', JSON.stringify(r));
    const list = await d.rpc('issue_list', {}) as Array<{ issue_ref: string }>;
    assert(list.map(x => x.issue_ref).join() === g.beadRef, 'issue_list shows only the Epic');
    assert((await d.rpc('issue_list', { include_steps: true, include_closed: true }) as unknown[]).length === 8, 'include_steps shows the seven steps');
    const show = await d.rpc('issue_show', { issue_ref: g.beadRef }) as { steps: Array<{ issue_ref: string; status: string }> };
    assert(show.steps.length === 7 && show.steps.every(s => s.status === 'closed'), 'issue_show lists them; all ticked in the fixture');
    writeFileSync(todo(g), readFileSync(todo(g), 'utf-8').replace('- [x] [T-4.1]', '- [ ] [T-4.1]'));
    r = await syncSteps(await opened(g, sid), sid);
    assert(r.lines.join().includes('1 updated'), 'an untick updates one step', JSON.stringify(r));
    const ready = await d.rpc('issue_ready', { include_steps: true }) as Array<{ issue_ref: string }>;
    assert(ready.some(x => x.issue_ref === `${g.beadRef}/${g.id}/T-4.1`), 'the reopened last step is ready (its phase 3 blockers are closed)');
    const c = await runCli(['pr', 'lint'], g.root, { ...g.env, CLAUDE_CODE_SESSION_ID: sid });
    assert(/step beads of \S+: current/.test(c.stderr ?? ''), 'kg pr lint in a session syncs (nothing left to change)', c.stderr);
    const deadline = Date.now() + 10_000;
    const exported = () => readdirSync(join(g.kgDir, 'sync', 'chunks')).some(f => { try { return JSON.parse(readFileSync(join(g.kgDir, 'sync', 'chunks', f), 'utf-8')).issue_ref === `${g.beadRef}/${g.id}/T-4.1`; } catch { return false; } });
    while (!exported() && Date.now() < deadline) await new Promise(res => setTimeout(res, 250));
    assert(exported(), 'the step reaches the sync folder (the team sees it)');
    const ab = await abandonPacket(await opened(g, sid), { sessionId: sid, reason: 'replaced by another packet' });
    const after = await d.rpc('issue_show', { issue_ref: g.beadRef }) as { steps: Array<{ status: string; dropped: boolean }> };
    assert(ab.exitCode === 0 && !existsSync(g.dir) && after.steps.every(s => s.status === 'closed' && s.dropped), 'abandon drops every step and moves the folder', JSON.stringify(ab));
  } finally { await d.stop(); g.cleanup(); }
}

async function partV(): Promise<void> {
  console.error('\n📋 Part V: stepView (U2, pure over the packet folder)');
  const g = await makeGoodPacketCopy();
  try {
    writeFileSync(todo(g), readFileSync(todo(g), 'utf-8').replace('- [x] [T-1.2]', '- [ ] [T-1.2]').replace('- [x] [T-2.1]', '- [ ] [T-2.1]').replace('Resolve permitted invoices. (R-2, EV-2)', 'Resolve permitted invoices. (R-2, EV-2) (after T-1.1)').replace('- [x] [T-3.2]', '- [ ] [T-3.2]'));
    const t = readPacketTodo(g.kgDir, g.root, g.id)!;
    const ref = (x: string) => `${g.beadRef}/${g.id}/${x}`;
    const v21 = stepView(t, 'T-2.1')!;
    assert(v21.blockers.map(b => `${b.id}:${b.open}`).join() === 'T-1.1:false,T-1.2:true' && v21.serves.join() === 'R-1,E-1,EV-3', 'blockers = the lower phase, each open or ticked', JSON.stringify(v21));
    assert(stepLine(ref('T-2.1'), v21) === `${ref('T-2.1')}: T-2.1 Enforce the 500 maximum. | serves R-1, E-1, EV-3 | blocked by T-1.2 (open)`, 'blocked line', stepLine(ref('T-2.1'), v21));
    assert(blockedWarning(v21) === 'T-2.1 is blocked by T-1.2 (open): finish it or untick it first', 'the warning');
    const v12 = stepView(t, 'T-1.2')!;
    assert(v12.blockers.map(b => b.id).join() === 'T-1.1' && !v12.blockers[0].open && stepLine(ref('T-1.2'), v12).endsWith('| ready') && blockedWarning(v12) === null, '(after T-1.1) is a blocker; ticked blockers leave the step ready');
    const v11 = stepView(t, 'T-1.1')!;
    assert(v11.done && stepLine(ref('T-1.1'), v11) === `${ref('T-1.1')}: T-1.1 Define the request type. | done: anchor the next ready step`, 'a ticked step is done, not ready', stepLine(ref('T-1.1'), v11));
    assert(stepView(t, 'T-9.9') === null, 'an unknown task has no view');
    assert(nextReadyStep(t)?.tid === 'T-1.2', 'the next ready step is the first unticked one whose blockers are ticked');
  } finally { g.cleanup(); }
}

async function partC(): Promise<void> {
  console.error('\n📋 Part C: kg pr tick (no daemon)');
  const lineOf = (g: GoodPacket, tid: string) => readFileSync(todo(g), 'utf-8').split('\n').find(l => l.includes(`[${tid}]`)) ?? '';
  const ticks = (g: GoodPacket) => (JSON.parse(readFileSync(join(g.dir, 'packet.json'), 'utf-8')).ticks ?? {}) as Record<string, { at: string; diff_hash: string; served: Record<string, string> }>;
  const g = await makeGoodPacketCopy();
  try {
    let c = g.kg(['pr', 'tick', 'T-3.2', '--undo']);
    assert(c.status === 0 && c.out.includes('unticked T-3.2') && lineOf(g, 'T-3.2').startsWith('- [ ]') && lineOf(g, 'T-3.1').startsWith('- [x]'), 'tick --undo clears one checkbox and no other', c.out + c.errOut);
    c = g.kg(['pr', 'tick', 'T-3.2']);
    const snap = ticks(g)['T-3.2'];
    assert(c.status === 0 && c.out.includes('ticked T-3.2') && lineOf(g, 'T-3.2').startsWith('- [x]'), 'tick sets the checkbox', c.out + c.errOut);
    assert(!/next: |git add|git commit/.test(c.out + c.errOut), 'knowle-xnzgw4r: a tick prints no git command (the packet is never committed)', c.out + c.errOut);
    g.kg(['pr', 'tick', 'T-3.2']);
    assert(!!snap && /^[0-9a-f]{64}$/.test(snap.served['R-5'] ?? '') && snap.diff_hash.length > 0 && !!snap.at, 'a tick writes the snapshot (at, diff hash, sha256 of each served item)', JSON.stringify(snap));
    g.kg(['pr', 'tick', 'T-3.2', '--undo']);
    assert(!ticks(g)['T-3.2'], '--undo removes the snapshot');
    g.kg(['pr', 'tick', 'T-3.2']);
    c = g.kg(['pr', 'tick', 'T-9.9']);
    assert(c.status === 1 && c.out.includes('no task T-9.9'), 'an unknown task is refused', c.out);
    // W5: T-3.1 is ticked while its blocker T-2.1 is not
    g.kg(['pr', 'tick', 'T-2.1', '--undo']);
    c = g.kg(['pr', 'tick', 'T-3.1']);
    assert(c.status === 1 && hasRule(c.out, 'W5') && c.out.includes('blocker T-2.1'), 'tick refuses when W5 would fire', c.out);
    g.kg(['pr', 'tick', 'T-2.1']);
    // C7: a task that serves no evidence item cannot be ticked
    g.kg(['pr', 'tick', 'T-3.2', '--undo']);
    const todoPath = join(g.dir, 'TODO.md');
    const todoText = readFileSync(todoPath, 'utf-8');
    writeFileSync(todoPath, todoText.replace('Write the audit entry. (R-5, EV-5)', 'Write the audit entry. (R-5)'));
    c = g.kg(['pr', 'tick', 'T-3.2']);
    assert(c.status === 1 && hasRule(c.out, 'C7') && c.out.includes('serves no evidence item') && lineOf(g, 'T-3.2').startsWith('- [ ]'), 'tick refuses a task that serves no evidence item (C7) and leaves the line alone', c.out);
    writeFileSync(todoPath, todoText.replace('- [x] [T-3.2]', '- [ ] [T-3.2]'));
    g.kg(['pr', 'tick', 'T-3.2']);
    // W4: a failing run, then a stale run
    g.kg(['pr', 'tick', 'T-4.1', '--undo']);
    await g.capture(['EV-4'], ['make', 'fail']);
    c = g.kg(['pr', 'tick', 'T-4.1']);
    assert(c.status === 1 && hasRule(c.out, 'W4') && c.out.includes('exited 2') && lineOf(g, 'T-4.1').startsWith('- [ ]'), 'tick refuses when W4 would fire (a failing run) and leaves the line alone', c.out);
  } finally { g.cleanup(); }
  const s = await makeGoodPacketCopy();
  try {
    s.kg(['pr', 'tick', 'T-4.1', '--undo']);
    writeFileSync(join(s.root, 'lib', 'export.dart'), 'void later() {}\n'); commitAll(s.root, withRefs('after the runs', s.beadRef));
    let c = s.kg(['pr', 'tick', 'T-4.1']);
    assert(c.status === 1 && hasRule(c.out, 'W4') && c.out.includes('was captured for diff'), 'tick refuses on a stale run (W4 staleness is checked at tick time)', c.out);
    // a 31-second-old lock is broken; a fresh one blocks
    const lock = join(s.dir, '.tick.lock');
    mkdirSync(lock);
    const old = new Date(Date.now() - 31000);
    utimesSync(lock, old, old);
    c = s.kg(['pr', 'tick', 'T-3.2', '--undo']);
    assert(c.status === 0 && c.errOut.includes('broke a tick lock') && !existsSync(lock), 'a lock older than 30 s is broken, with one stderr line', c.out + c.errOut);
    mkdirSync(lock);
    c = s.kg(['pr', 'tick', 'T-3.2']);
    assert(c.status === 1 && c.out.includes('locked') && existsSync(lock), 'a fresh lock is respected (refused after the wait)', c.out);
  } finally { s.cleanup(); }
  // U6b: an attached file is captured proof for W4, as a passing run is; it goes stale with the diff the same way
  const f = await makeGoodPacketCopy();
  const scratch = realpathSync(tempDir('kg-u6b-tick-'));
  try {
    f.kg(['pr', 'tick', 'T-4.1', '--undo']);
    const runs = join(f.dir, 'runs');
    for (const n of readdirSync(runs).filter(x => x.endsWith('.json'))) {
      if ((JSON.parse(readFileSync(join(runs, n), 'utf-8')).rows as string[]).includes('EV-4')) { unlinkSync(join(runs, n)); rmSync(join(runs, n.replace('.json', '.log')), { force: true }); }
    }
    let c = f.kg(['pr', 'tick', 'T-4.1']);
    assert(c.status === 1 && hasRule(c.out, 'W4') && c.out.includes('serves EV-4, which has no captured proof'), 'U6b: with no proof for EV-4 the tick is refused', c.out);
    const shot = join(scratch, 'flow.png'); writeFileSync(shot, 'png');
    assert(f.kg(['pr', 'evidence', 'attach', '--row', 'EV-2,EV-4,EV-5', '--steps', 'Open the viewer page', shot]).status === 0, 'U6b: attach one file for EV-2, EV-4 and EV-5 (the task serves all three)');
    c = f.kg(['pr', 'tick', 'T-4.1']);
    assert(c.status === 0 && lineOf(f, 'T-4.1').startsWith('- [x]') && !!ticks(f)['T-4.1'], 'U6b: an attached file for the current diff lets the tick through', c.out + c.errOut);
    f.kg(['pr', 'tick', 'T-4.1', '--undo']);
    writeFileSync(join(f.root, 'lib', 'export.dart'), 'void later() {}\n'); commitAll(f.root, withRefs('after the file', f.beadRef));
    c = f.kg(['pr', 'tick', 'T-4.1']);
    assert(c.status === 1 && hasRule(c.out, 'W4') && /file r-[0-9a-f]{8} was captured for diff/.test(c.out), 'U6b: a stale attached file refuses the tick like a stale run', c.out);
    // H1: a new capture after the commit replaces the old one, so the rows are proven again (a re-capture is never byte-identical)
    const shot2 = join(scratch, 'flow2.png'); writeFileSync(shot2, 'a different capture');
    assert(f.kg(['pr', 'evidence', 'attach', '--row', 'EV-2,EV-4,EV-5', '--steps', 'Open the viewer page again', shot2]).status === 0, 'H1: attach a new capture after the commit');
    await f.capture(['EV-1', 'EV-3'], ['make', 'gate', 'TEST=test/export_test.dart']); // the task also serves EV-1, whose run is stale too
    c = f.kg(['pr', 'tick', 'T-4.1']);
    assert(c.status === 0 && lineOf(f, 'T-4.1').startsWith('- [x]'), 'H1: the new capture replaces the stale one and the tick goes through', c.out + c.errOut);
  } finally { rmSync(scratch, { recursive: true, force: true }); f.cleanup(); }
  const k = await makeGoodPacketCopy();
  try {
    k.kg(['pr', 'tick', 'T-1.1', '--undo']); k.kg(['pr', 'tick', 'T-1.2', '--undo']);
    const run = (tid: string) => new Promise<number | null>(res => { const p = spawn(TSX, [CLI, 'pr', 'tick', tid, '--undo'], { cwd: k.root, env: k.env }); p.on('close', res); });
    const both = await Promise.all([run('T-1.1'), run('T-1.2')]); // undo again is a no-op; tick for real below
    const tickRun = (tid: string) => new Promise<number | null>(res => { const p = spawn(TSX, [CLI, 'pr', 'tick', tid], { cwd: k.root, env: k.env }); p.on('close', res); });
    const ticked = await Promise.all([tickRun('T-1.1'), tickRun('T-1.2')]);
    assert(both.every(x => x === 0) && ticked.every(x => x === 0) && lineOf(k, 'T-1.1').startsWith('- [x]') && lineOf(k, 'T-1.2').startsWith('- [x]'), 'two concurrent ticks both land', JSON.stringify({ both, ticked, a: lineOf(k, 'T-1.1'), b: lineOf(k, 'T-1.2') }));
    assert(!!ticks(k)['T-1.1'] && !!ticks(k)['T-1.2'], 'and both snapshots are kept');
  } finally { k.cleanup(); }
}

async function partM(): Promise<void> {
  console.error('\n📋 Part M: no working folder (U5b, M1 of the U1 review)');
  // 1. the working folder is gone: no command restores it, not even from an old tracked folder (knowle-xnzgw4r R-3)
  const g = await makeGoodPacketCopy();
  try {
    const old = join(g.root, '.knowledge-graph', 'packets', g.id);
    cpSync(g.dir, old, { recursive: true });
    gitc(g.root, 'add', '-f', '.knowledge-graph/packets'); // what an older kg left tracked
    rmSync(g.dir, { recursive: true, force: true });
    let c = g.kg(['pr', 'todo', 'sync']);
    assert(!existsSync(g.dir) && c.out.includes('no packet') && !c.errOut.includes('restored'), 'todo sync: no packet, nothing restored from a tracked folder', c.out + c.errOut);
    c = g.kg(['pr', 'tick', 'T-1.1', '--undo']);
    assert(!existsSync(g.dir) && c.out.includes('no packet'), 'tick: no packet, nothing restored', c.out + c.errOut);
    c = g.kg(['pr', 'abandon', '--reason', 'dropped']);
    assert(c.status === 2 && !existsSync(g.dir) && existsSync(old), 'abandon: no packet, the old tracked folder is left alone', c.out + c.errOut);
  } finally { g.cleanup(); }

  // 1b. --epic refuses while a working folder exists, and names --packet
  const x = await makeGoodPacketCopy();
  try {
    const c = asPerson(x, ['pr', 'abandon', '--epic', x.beadRef, '--reason', 'gone'], [`drop ${x.beadRef}`]);
    assert(c.status === 2 && c.out.includes(`kg change abandon --packet ${x.id}`), 'L1: --epic refuses while a working folder exists, and names --packet', c.out + c.errOut);
  } finally { x.cleanup(); }

  // 2. kg pr abandon --epic: neither folder, no daemon
  const h = await makeGoodPacketCopy();
  try {
    rmSync(h.dir, { recursive: true, force: true });
    let c = asPerson(h, ['pr', 'abandon', '--epic', h.beadRef, '--reason', 'gone'], [`drop ${h.beadRef}`]);
    assert(c.status === 1 && c.out.includes('nothing was dropped'), '--epic with no open step: says nothing was dropped, exit 1', c.out + c.errOut);
    writeFileSync(join(h.kgDir, 'sync', 'chunks', 'step-m11.json'), JSON.stringify({ sync_id: 'step-m11', issue_ref: `${h.beadRef}/${h.id}/T-1.1`, issue_status: 'open', content: 'T-1.1 x', tags: ['pr-step'] }));
    c = asPerson(h, ['pr', 'abandon', '--epic', h.beadRef, '--reason', 'gone'], []);
    assert(c.status === 4 && c.out.includes('still open') && c.out.includes(`kg change abandon --epic ${h.beadRef}`), '--epic with open steps and no daemon: exit 4 and names the fix', c.out + c.errOut);
    c = h.kg(['pr', 'abandon', '--epic', h.beadRef, '--packet', h.id, '--reason', 'gone']);
    assert(c.status === 2 && c.errOut.includes('exclude each other'), '--epic and --packet exclude each other', c.errOut);
  } finally { h.cleanup(); }

  // 3. the same through a temp daemon: every open step of the Epic is dropped with no packet folder
  const { startTempDaemon } = await import('./fixtures/pr-daemon.js');
  const k = await makeGoodPacketCopy();
  const d = await startTempDaemon(k.root);
  try {
    const sid = d.sessionId;
    writeFileSync(todo(k), readFileSync(todo(k), 'utf-8').replace('- [x] [T-4.1]', '- [ ] [T-4.1]'));
    await syncSteps(await opened(k, sid), sid);
    const ref = `${k.beadRef}/${k.id}/T-4.1`;
    const deadline = Date.now() + 10_000;
    const exported = () => readdirSync(join(k.kgDir, 'sync', 'chunks')).some(f => { try { const j = JSON.parse(readFileSync(join(k.kgDir, 'sync', 'chunks', f), 'utf-8')); return j.issue_ref === ref && j.issue_status !== 'closed'; } catch { return false; } });
    while (!exported() && Date.now() < deadline) await new Promise(res => setTimeout(res, 250));
    rmSync(k.dir, { recursive: true, force: true });
    recordPersonPrompt(sid, `drop ${k.beadRef}`, new Date(), { TMPDIR: consentTmp } as NodeJS.ProcessEnv);
    const r = await runCli(['pr', 'abandon', '--epic', k.beadRef, '--reason', 'lost the folder'], k.root, { ...k.env, ...consentEnv(sid) });
    const after = await d.rpc('issue_show', { issue_ref: k.beadRef }) as { steps: Array<{ status: string; dropped: boolean }> };
    assert(r.status === 0 && after.steps.length > 0 && after.steps.every(s => s.status === 'closed' && s.dropped), '--epic drops the open steps of the Epic through the daemon, with no packet folder', (r.stdout ?? '') + (r.stderr ?? ''));
    assert(!!(r.stdout ?? '').includes(`abandoned the steps of ${k.beadRef}`), 'and says so');
  } finally { await d.stop(); k.cleanup(); }
}

/**
 * A CLI run that never blocks this process's event loop: while a temp daemon is alive, a spawnSync of several seconds lets the
 * daemon close the idle keep-alive socket (Node server keepAliveTimeout 5 s) and the next fetch reuses it (ECONNRESET).
 */
function runCli(args: string[], cwd: string, env: NodeJS.ProcessEnv): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise(resolve => {
    const child = spawn(TSX, [CLI, ...args], { cwd, env });
    let stdout = ''; let stderr = '';
    child.stdout.on('data', x => { stdout += x; });
    child.stderr.on('data', x => { stderr += x; });
    child.on('close', status => resolve({ status, stdout, stderr }));
  });
}

const ticksOf = (g: GoodPacket): Record<string, { steps_open?: boolean }> => JSON.parse(readFileSync(join(g.dir, 'packet.json'), 'utf-8')).ticks ?? {};

async function partD(): Promise<void> {
  console.error('\n📋 Part D: a tick without a daemon leaves its step bead open, and says so (R-5, E-4, E-5; needs npm run build)');
  const { startTempDaemon } = await import('./fixtures/pr-daemon.js');
  const g = await makeGoodPacketCopy();
  const d = await startTempDaemon(g.root);
  try {
    const sid = d.sessionId;
    const run = (args: string[], session: string) => runCli(args, g.root, { ...g.env, CLAUDE_CODE_SESSION_ID: session });
    await syncSteps(await opened(g, sid), sid); // the seven steps exist and are closed (all ticked in the fixture)
    const untick = () => writeFileSync(todo(g), readFileSync(todo(g), 'utf-8').replace('- [x] [T-4.1]', '- [ ] [T-4.1]'));
    untick();
    await syncSteps(await opened(g, sid), sid); // the daemon reopens the step of T-4.1
    const stepOpen = () => readdirSync(join(g.kgDir, 'sync', 'chunks')).some(f => { try { const j = JSON.parse(readFileSync(join(g.kgDir, 'sync', 'chunks', f), 'utf-8')); return j.issue_ref === `${g.beadRef}/${g.id}/T-4.1` && j.issue_status !== 'closed'; } catch { return false; } });
    const until = Date.now() + 10_000;
    while (!stepOpen() && Date.now() < until) await new Promise(res => setTimeout(res, 250)); // the exporter writes it after its debounce
    assert(stepOpen(), 'setup: the reopened step reaches the sync folder');
    // no session id: nothing can reach the daemon
    let c = await run(['pr', 'tick', 'T-4.1'], '');
    assert(c.status === 0 && (c.stdout ?? '').includes('ticked T-4.1'), 'E-5/BR-3: with no session the tick still ticks and exits 0', (c.stdout ?? '') + (c.stderr ?? ''));
    assert((c.stderr ?? '').includes('warning: T-4.1 is ticked and its step bead stays open') && (c.stderr ?? '').includes('kg change todo sync'), 'R-5: it warns that the step stays open and names kg change todo sync', c.stderr);
    assert(ticksOf(g)['T-4.1']?.steps_open === true, 'R-5: the tick snapshot records steps_open');
    const lintSteps = await lintComplete(g);
    assert(lintSteps.some(l => l.startsWith('W6') && l.includes('T-4.1') && l.includes('kg change todo sync')), 'R-5: lint --complete reports the ticked task whose step stays open (W6)', lintSteps.join('; '));
    // a step sync from a session clears it (E-4)
    c = await run(['pr', 'todo', 'sync'], sid);
    assert(c.status === 0 && ticksOf(g)['T-4.1']?.steps_open !== true, 'E-4: a later successful step sync clears steps_open', (c.stdout ?? '') + (c.stderr ?? ''));
    assert(!(await lintComplete(g)).some(l => l.startsWith('W6')), 'E-4: and W6 stops reporting it');
    // a tick made with the daemon never flags the step
    c = await run(['pr', 'tick', 'T-4.1', '--undo'], sid);
    c = await run(['pr', 'tick', 'T-4.1'], sid);
    assert(c.status === 0 && !(c.stderr ?? '').includes('warning:') && ticksOf(g)['T-4.1']?.steps_open !== true, 'E-4: a tick with a daemon records no open step and prints no warning', (c.stdout ?? '') + (c.stderr ?? ''));
  } finally { await d.stop(); g.cleanup(); }
  await emptiedBox();
}

/** A box emptied in the task file takes its tick back at the next step sync, with or without a daemon (Epic knowle-jypwxik, R-4). */
async function emptiedBox(): Promise<void> {
  const { startTempDaemon } = await import('./fixtures/pr-daemon.js');
  const { readBoard } = await import('../src/board/reader.js');
  const g = await makeGoodPacketCopy();
  let d = await startTempDaemon(g.root);
  let running = true;
  try {
    await syncSteps(await opened(g, d.sessionId), d.sessionId); // seven closed steps
    const closedInSync = (tid: string) => readdirSync(join(g.kgDir, 'sync', 'chunks')).some(f => { try { const j = JSON.parse(readFileSync(join(g.kgDir, 'sync', 'chunks', f), 'utf-8')); return j.issue_ref === `${g.beadRef}/${g.id}/${tid}` && j.issue_status === 'closed'; } catch { return false; } });
    const wait = async (done: () => boolean) => { const end = Date.now() + 10_000; while (!done() && Date.now() < end) await new Promise(res => setTimeout(res, 250)); }; // the exporter writes after its debounce
    await wait(() => closedInSync('T-4.1') && closedInSync('T-3.2'));
    const mark = (tid: string) => writeFileSync(todo(g), readFileSync(todo(g), 'utf-8').replace(`- [ ] [${tid}]`, `- [x] [${tid}]`));
    writeFileSync(todo(g), readFileSync(todo(g), 'utf-8').replace('- [x] [T-2.1]', '- [ ] [T-2.1]'));
    await syncSteps(await opened(g, d.sessionId), d.sessionId);
    await wait(() => !closedInSync('T-2.1'));
    mark('T-2.1');
    await d.stop(); running = false;
    writeFileSync(join(g.home, '.knowledge-graph', 'registry.json'), JSON.stringify({ version: 1, projects: { [g.root]: { name: 'steps', path: g.root, id: 'steps' } } }));
    const board = async (tid: string) => {
      const b = (await readBoard({ home: g.home })).beads.find(x => x.ref === g.beadRef)!;
      return { closed: b.steps.find(x => x.ref.endsWith(`/${tid}`))?.closed, listed: b.steps.filter(x => x.closed).length, k: b.k };
    };
    const tick = { at: new Date().toISOString(), diff_hash: 'x', served: {} };
    const write = (ticks: Record<string, unknown>) => { const f = join(g.dir, 'packet.json'); writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, 'utf-8')), ticks })); };
    const empty = (tid: string) => writeFileSync(todo(g), readFileSync(todo(g), 'utf-8').replace(`- [x] [${tid}]`, `- [ ] [${tid}]`));
    const sync = () => runCli(['pr', 'todo', 'sync'], g.root, { ...g.env, CLAUDE_CODE_SESSION_ID: d.sessionId });
    write({ 'T-3.2': tick, 'T-4.1': tick, 'T-9.9': tick });
    const good = readFileSync(todo(g), 'utf-8');
    empty('T-4.1');
    writeFileSync(todo(g), `${readFileSync(todo(g), 'utf-8').trimEnd()}\n- [ ] a task line without an id\n`);
    await sync();
    assert(Object.keys(ticksOf(g)).sort().join() === 'T-3.2,T-4.1,T-9.9', 'E-4: a line the linter rejects: no entry is removed', JSON.stringify(ticksOf(g)));
    writeFileSync(todo(g), good);
    empty('T-4.1');
    const c = await sync();
    assert(c.status === 2 && c.stderr.includes('not synced') && !ticksOf(g)['T-4.1'], 'E-4: no daemon: the entry of the emptied box is removed and the command ends as before', `${c.status} ${c.stderr} ${JSON.stringify(ticksOf(g))}`);
    assert(JSON.stringify([ticksOf(g)['T-3.2'], ticksOf(g)['T-9.9']]) === JSON.stringify([tick, tick]), 'E-5: the other entries, also one of a task the file no longer holds, are as before', JSON.stringify(ticksOf(g)));
    let b = await board('T-4.1');
    assert(b.closed === true, 'E-4: no daemon: the closed step bead is still shown as done', JSON.stringify(b));
    write({ ...ticksOf(g), 'T-2.1': tick });
    empty('T-2.1');
    await sync();
    b = await board('T-2.1');
    assert(!ticksOf(g)['T-2.1'] && b.closed === false, 'E-4: no daemon: an open step bead is not shown as done once its entry is removed', `${JSON.stringify(ticksOf(g))} ${JSON.stringify(b)}`);
    mark('T-2.1');
    d = await startTempDaemon(g.root); running = true;
    await sync();
    await wait(() => !closedInSync('T-4.1'));
    b = await board('T-4.1');
    assert(b.closed === false && b.listed === 6 && b.k === 6, 'E-6: a second sync with a daemon reopens the step: not in the list as done, not in the count', JSON.stringify(b));
    write({ 'T-3.2': tick, 'T-9.9': tick });
    empty('T-3.2');
    await sync();
    await wait(() => !closedInSync('T-3.2'));
    b = await board('T-3.2');
    assert(Object.keys(ticksOf(g)).join() === 'T-9.9' && b.closed === false && b.listed === 5 && b.k === 5, 'R-4: with a daemon the emptied box removes the entry and the step leaves the list and the count', `${JSON.stringify(ticksOf(g))} ${JSON.stringify(b)}`);
    // a sync that opened the packet before another process ticked the task: that fresh entry is not its to remove
    const stale = await opened(g, d.sessionId); // the box of T-3.2 is empty here
    writeFileSync(todo(g), readFileSync(todo(g), 'utf-8').replace('- [ ] [T-3.2]', '- [x] [T-3.2]'));
    write({ 'T-3.2': { ...tick, at: new Date(Date.now() + 1000).toISOString() }, 'T-9.9': tick });
    await syncSteps(stale, d.sessionId);
    assert(Object.keys(ticksOf(g)).sort().join() === 'T-3.2,T-9.9', 'R-4: a tick made after the sync opened the packet stays', JSON.stringify(ticksOf(g)));
    // a daemon runs and the sync does not reach the step beads
    write({ 'T-1.1': tick });
    empty('T-1.1');
    const n = await runCli(['pr', 'todo', 'sync'], g.root, { ...g.env, CLAUDE_CODE_SESSION_ID: '' });
    assert(n.status === 2 && n.stderr.includes('no session id') && !ticksOf(g)['T-1.1'] && closedInSync('T-1.1'), 'E-7: no session id: the entry is removed, the reason printed, the closed step bead stays closed', `${n.status} ${n.stderr} ${JSON.stringify(ticksOf(g))}`);
    for (const t of ['T-1.1', 'T-4.1']) mark(t);
    await sync();
    await wait(() => closedInSync('T-4.1') && closedInSync('T-3.2')); // an Epic with an open step cannot be closed
    await d.rpc('issue_close', { issue_ref: g.beadRef, no_packet_reason: 'test' });
    write({ 'T-1.2': tick });
    empty('T-1.2');
    const e = await sync();
    assert(e.status === 0 && e.stderr.includes('is closed; its steps are not synced') && !ticksOf(g)['T-1.2'] && closedInSync('T-1.2'), 'E-7: a closed Epic: the entry is removed, the reason printed, the closed step bead stays closed', `${e.status} ${e.stderr} ${JSON.stringify(ticksOf(g))}`);
  } finally { if (running) await d.stop(); g.cleanup(); }
}

/** Part K (Epic knowle-z2lrhvq, R-8): dropping a packet or the steps of an Epic needs the person's drop consent; every case runs `kg change abandon`. */
async function partK(): Promise<void> {
  console.error('\n📋 Part K: abandon needs the person\'s consent (R-8)');
  const { closeParams } = await import('../src/close-gate.js');
  process.env.KG_SESSIONS_DIR = join(consentBox, 'sessions');
  const stepFile = (g: GoodPacket) => join(g.kgDir, 'sync', 'chunks', 'step-k11.json');
  const openStep = (g: GoodPacket) => writeFileSync(stepFile(g), JSON.stringify({ sync_id: 'step-k11', issue_ref: `${g.beadRef}/${g.id}/T-1.1`, issue_status: 'open', content: 'T-1.1 x', tags: ['pr-step'] }));
  const stepOpen = (g: GoodPacket) => JSON.parse(readFileSync(stepFile(g), 'utf-8')).issue_status === 'open';
  const short = (r: string) => r.slice(r.lastIndexOf('-') + 1);
  const ab = ['pr', 'abandon', '--reason', 'dropped'];
  const noConsent = (r: string, closeOnly = false) => `abandon: dropping ${r} needs the person's consent: ${closeOnly ? "the person's newest message naming it is no consent (it asks to close, not to drop)" : "none of the person's last 20 messages (30 minutes) names it"} | fix: end your message to the person with the line 'Drop and close without proof: ${r}?' and run it again after they answer yes; accepted forms: 'drop ${short(r)}' or 'bỏ ${short(r)}' alone (filler words: the, bead, and, và, đi, please), or only yes words (yes, có, ok, đồng ý) as the reply`;
  const noSession = (r: string) => `abandon: dropping ${r} needs the person's consent, but no session id, so no words of the person can be read | fix: run it inside the Claude Code session where the person asked`;
  const now = Date.now();
  const g = await makeGoodPacketCopy();
  try {
    openStep(g);
    let c = asPerson(g, ab, [], 'k-none');
    assert(c.status === 2 && c.out.trim() === noConsent(g.beadRef) && existsSync(g.dir) && stepOpen(g), 'E-12: no words of the person: the consent line, exit 2, the folder and the step stay', c.out + c.errOut);
    c = asPerson(g, ab, [], '');
    assert(c.status === 2 && c.out.trim() === noSession(g.beadRef) && existsSync(g.dir), 'E-16: no session id: the no-session line, exit 2, the folder stays', c.out + c.errOut);
    c = asPerson(g, ab, [`close ${short(g.beadRef)}`], 'k-close');
    assert(c.status === 2 && c.out.trim() === noConsent(g.beadRef, true) && existsSync(g.dir) && stepOpen(g), 'E-12: "close <ref>" only: a close word never allows a drop', c.out + c.errOut);
    c = asPerson(g, ab, [`drop ${short(g.beadRef)}`], 'k-old', new Date(now - 31 * 60_000));
    assert(c.status === 2 && existsSync(g.dir), 'E-31: a drop message 31 minutes old: refused', c.out + c.errOut);
    // E-22: the environment session decides, `--session` cannot point the check at another root
    recordPersonPrompt('k-other', `drop ${short(g.beadRef)}`, new Date(), { TMPDIR: consentTmp } as NodeJS.ProcessEnv);
    c = asPerson(g, [...ab, '--session', 'k-other'], [], 'k-env');
    assert(c.status === 2 && c.out.trim() === noConsent(g.beadRef) && existsSync(g.dir), 'E-22: --session of another root is ignored while the environment names a session', c.out + c.errOut);
    // consent by the question and a yes
    const tp = join(consentBox, 'k.jsonl');
    writeFileSync(tp, `${JSON.stringify({ type: 'assistant', uuid: 'k1', message: { role: 'assistant', content: [{ type: 'text', text: `Drop and close without proof: ${g.beadRef}?` }] } })}\n`);
    recordPersonPrompt('k-yes', 'có', new Date(), { TMPDIR: consentTmp } as NodeJS.ProcessEnv, tp);
    unlinkSync(stepFile(g));
    c = asPerson(g, ab, [], 'k-yes');
    assert(c.status === 0 && !existsSync(g.dir), 'E-26: "có" to the drop question: the abandon runs', c.out + c.errOut);
    // BR-2: the same drop consent covers the close of the bead; 26 minutes after the message, still; 31, not
    const project = g.project();
    const o = (sid: string) => ({ env: { TMPDIR: consentTmp } as NodeJS.ProcessEnv, sessionId: sid, userFile: join(g.home, '.knowledge-graph', 'knowledge.json') });
    const p = await closeParams(project, { issue_ref: g.beadRef, no_packet_reason: 'dropped' }, o('k-yes'));
    assert(typeof p.person_asked_at === 'string', 'after the drop, the close of the same bead needs no new consent');
    recordPersonPrompt('k-26', `drop ${short(g.beadRef)}`, new Date(now - 26 * 60_000), { TMPDIR: consentTmp } as NodeJS.ProcessEnv);
    recordPersonPrompt('k-31', `drop ${short(g.beadRef)}`, new Date(now - 31 * 60_000), { TMPDIR: consentTmp } as NodeJS.ProcessEnv);
    assert(!!(await closeParams(project, { issue_ref: g.beadRef, no_packet_reason: 'x' }, o('k-26'))).person_asked_at, 'E-31: a close 26 minutes after the drop message goes through');
    const m = await closeParams(project, { issue_ref: g.beadRef, no_packet_reason: 'x' }, o('k-31')).then(() => '', e => (e as Error).message);
    assert(m.startsWith(`Cannot close ${g.beadRef} without proof: none of the person's last 20 messages (30 minutes) names it`), 'E-31: 31 minutes after it, the close is refused', m);
  } finally { g.cleanup(); }

  // --epic form: neither folder, one open step
  const h = await makeGoodPacketCopy();
  try {
    rmSync(h.dir, { recursive: true, force: true });
    openStep(h);
    const ep = ['pr', 'abandon', '--epic', short(h.beadRef), '--reason', 'gone'];
    let c = asPerson(h, ep, [`close ${short(h.beadRef)}`], 'k-e1');
    assert(c.status === 2 && c.out.trim() === noConsent(h.beadRef, true) && stepOpen(h), 'E-22: --epic with a short ref: the line names the full ref; the step stays open', c.out + c.errOut);
    c = asPerson(h, ep, [], '');
    assert(c.status === 2 && c.out.trim() === noSession(h.beadRef) && stepOpen(h), 'E-16/E-22: --epic with no session id: the no-session line', c.out + c.errOut);
    c = asPerson(h, ['pr', 'abandon', '--epic', h.beadRef, '--reason', 'gone'], [`drop ${short(h.beadRef)}`], 'k-e2');
    assert(c.status === 4 && c.out.includes('still open'), 'E-22: with drop consent it runs as today (no daemon: exit 4)', c.out + c.errOut);
    unlinkSync(stepFile(h));
    c = asPerson(h, ep, [`drop ${short(h.beadRef)}`], 'k-e3');
    assert(c.status === 1 && c.out.includes('nothing was dropped'), 'E-22: with consent and no open step: today\'s line, exit 1', c.out + c.errOut);
    c = asPerson(h, ep, [], 'k-e4');
    assert(c.status === 2 && c.out.trim() === noConsent(h.beadRef), 'E-22: no consent and no open step: the consent line first', c.out + c.errOut);
  } finally { h.cleanup(); }
}

async function lintComplete(g: GoodPacket): Promise<string[]> {
  const { runLint } = await import('../src/pr/lint.js');
  return (await runLint({ root: g.root, packetId: g.id, complete: true, sessionId: '', userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {} })).lines;
}

const only = process.argv[2];
(async () => {
  if (!only || only === 'A') await partA();
  if (!only || only === 'B') await partB();
  if (!only || only === 'C') await partC();
  if (!only || only === 'V') await partV();
  if (!only || only === 'M') await partM();
  if (!only || only === 'D') await partD();
  if (!only || only === 'K') await partK();
})().catch(e => { console.error(e); failed++; }).finally(() => {
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
});
