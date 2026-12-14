#!/usr/bin/env npx tsx
/**
 * Step beads from the CLI (KG decision 6c0e065f, task A5).
 *   Part A: no daemon: the tasks as step specs, the reasons a sync does not run, the CLI exit codes,
 *     kg pr abandon with and without open steps in the sync folder.
 *   Part B: a temp daemon from dist/ (npm run build first) and the fake Ollama: create, hide, list, untick,
 *     abandon, through syncSteps and the CLI.
 * Usage: npx tsx scripts/pr-steps-test.ts [A|B]
 */
import { existsSync, readFileSync, writeFileSync, readdirSync, unlinkSync, mkdirSync, utimesSync, rmSync, symlinkSync, lstatSync, mkdtempSync, realpathSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { spawn, spawnSync } from 'child_process';
import { makeGoodPacket, withRefs, TSX, CLI, type GoodPacket } from './fixtures/pr-fixture.js';
import { commitAll, gitc } from './fixtures/pr-git.js';
import { openPacket } from '../src/pr/packet-store.js';
import { fullTemplateCheck } from '../src/pr/lint.js';
import { desiredSteps, syncSteps, abandonPacket, stepView, stepLine, blockedWarning, nextReadyStep, readPacketTodo } from '../src/pr/steps.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const opened = (g: GoodPacket, sessionId = '') => openPacket({ root: g.root, packetId: g.id, sessionId, userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {}, parse: true, check: fullTemplateCheck });
const todo = (g: GoodPacket) => join(g.dir, 'TODO.md');

async function partA(): Promise<void> {
  console.error('\n📋 Part A: no daemon (task A5)');
  const g = await makeGoodPacket({ prefix: 'kg-steps-a-' });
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
    c = g.kg(['pr', 'abandon', '--reason', 'dropped']);
    assert(c.status === 2 && existsSync(g.dir) && c.out.includes('still open'), 'abandon refuses while a step is open and no daemon can close it', c.out + c.errOut);
    unlinkSync(join(g.kgDir, 'sync', 'chunks', 'step-t11.json'));
  } finally { g.cleanup(); }
  const h = await makeGoodPacket({ prefix: 'kg-steps-h-' });
  try {
    const c = h.kg(['pr', 'abandon', '--reason', 'not needed']);
    const moved = join(h.kgDir, 'state', 'pr-abandoned');
    assert(c.status === 0 && !existsSync(h.dir) && readdirSync(moved).length === 1, 'abandon with no open step moves the packet folder', c.out + c.errOut);
    const kept = join(moved, readdirSync(moved)[0], 'abandoned.json');
    assert(JSON.parse(readFileSync(kept, 'utf-8')).reason === 'not needed', 'and records the reason');
  } finally { h.cleanup(); }
}

async function partB(): Promise<void> {
  console.error('\n📋 Part B: a temp daemon (task A5; needs npm run build)');
  const { startTempDaemon } = await import('./fixtures/pr-daemon.js');
  const g = await makeGoodPacket({ prefix: 'kg-steps-b-' });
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
    const c = spawnSync(TSX, [CLI, 'pr', 'lint'], { cwd: g.root, env: { ...g.env, CLAUDE_CODE_SESSION_ID: sid }, encoding: 'utf-8' });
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
  const g = await makeGoodPacket({ prefix: 'kg-view-' });
  try {
    writeFileSync(todo(g), readFileSync(todo(g), 'utf-8').replace('- [x] [T-1.2]', '- [ ] [T-1.2]').replace('- [x] [T-2.1]', '- [ ] [T-2.1]').replace('Resolve permitted invoices. (R-2)', 'Resolve permitted invoices. (R-2) (after T-1.1)').replace('- [x] [T-3.2]', '- [ ] [T-3.2]'));
    const t = readPacketTodo(g.kgDir, g.root, g.id)!;
    const ref = (x: string) => `${g.beadRef}/${g.id}/${x}`;
    const v21 = stepView(t, 'T-2.1')!;
    assert(v21.blockers.map(b => `${b.id}:${b.open}`).join() === 'T-1.1:false,T-1.2:true' && v21.serves.join() === 'R-1,E-1', 'blockers = the lower phase, each open or ticked', JSON.stringify(v21));
    assert(stepLine(ref('T-2.1'), v21) === `Step ${ref('T-2.1')}: T-2.1 Enforce the 500 maximum. | serves R-1, E-1 | blocked by T-1.2 (open)`, 'blocked line', stepLine(ref('T-2.1'), v21));
    assert(blockedWarning(v21) === 'T-2.1 is blocked by T-1.2 (open): finish it or untick it first', 'the warning');
    const v12 = stepView(t, 'T-1.2')!;
    assert(v12.blockers.map(b => b.id).join() === 'T-1.1' && !v12.blockers[0].open && stepLine(ref('T-1.2'), v12).endsWith('| ready') && blockedWarning(v12) === null, '(after T-1.1) is a blocker; ticked blockers leave the step ready');
    const v11 = stepView(t, 'T-1.1')!;
    assert(v11.done && stepLine(ref('T-1.1'), v11) === `Step ${ref('T-1.1')}: T-1.1 Define the request type. | done: anchor the next ready step`, 'a ticked step is done, not ready', stepLine(ref('T-1.1'), v11));
    assert(stepView(t, 'T-9.9') === null, 'an unknown task has no view');
    assert(nextReadyStep(t)?.tid === 'T-1.2', 'the next ready step is the first unticked one whose blockers are ticked');
  } finally { g.cleanup(); }
}

async function partC(): Promise<void> {
  console.error('\n📋 Part C: kg pr tick (no daemon)');
  const lineOf = (g: GoodPacket, tid: string) => readFileSync(todo(g), 'utf-8').split('\n').find(l => l.includes(`[${tid}]`)) ?? '';
  const ticks = (g: GoodPacket) => (JSON.parse(readFileSync(join(g.dir, 'packet.json'), 'utf-8')).ticks ?? {}) as Record<string, { at: string; diff_hash: string; served: Record<string, string> }>;
  const g = await makeGoodPacket({ prefix: 'kg-tick-' });
  try {
    let c = g.kg(['pr', 'tick', 'T-3.2', '--undo']);
    assert(c.status === 0 && c.out.includes('unticked T-3.2') && lineOf(g, 'T-3.2').startsWith('- [ ]') && lineOf(g, 'T-3.1').startsWith('- [x]'), 'tick --undo clears one checkbox and no other', c.out + c.errOut);
    c = g.kg(['pr', 'tick', 'T-3.2']);
    const snap = ticks(g)['T-3.2'];
    assert(c.status === 0 && c.out.includes('ticked T-3.2') && lineOf(g, 'T-3.2').startsWith('- [x]'), 'tick sets the checkbox', c.out + c.errOut);
    const nextLine = c.out.split('\n').find(l => l.startsWith('next: ')) ?? '';
    assert(/^next: git add '?\.knowledge-graph\/packets\/[^' ]+'? && git commit -m 'T-3\.2 done: [^']+' -m 'Refs: upcozm-[a-z0-9]+'$/.test(nextLine), 'U6: a tick prints one commit line for the packet mirror ("T-x done: text") with the Epic ref', c.out);
    assert(!g.kg(['pr', 'tick', 'T-3.2', '--undo']).out.includes('next:'), 'U5c: --undo prints no commit line');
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
    assert(c.status === 1 && c.out.includes('W5') && c.out.includes('blocker T-2.1'), 'tick refuses when W5 would fire', c.out);
    g.kg(['pr', 'tick', 'T-2.1']);
    // W4: a failing run, then a stale run
    g.kg(['pr', 'tick', 'T-4.1', '--undo']);
    await g.capture(['EV-4'], ['make', 'fail']);
    c = g.kg(['pr', 'tick', 'T-4.1']);
    assert(c.status === 1 && c.out.includes('W4') && c.out.includes('exited 2') && lineOf(g, 'T-4.1').startsWith('- [ ]'), 'tick refuses when W4 would fire (a failing run) and leaves the line alone', c.out);
  } finally { g.cleanup(); }
  const s = await makeGoodPacket({ prefix: 'kg-tick-s-' });
  try {
    s.kg(['pr', 'tick', 'T-4.1', '--undo']);
    writeFileSync(join(s.root, 'lib', 'export.dart'), 'void later() {}\n'); commitAll(s.root, withRefs('after the runs', s.beadRef));
    let c = s.kg(['pr', 'tick', 'T-4.1']);
    assert(c.status === 1 && c.out.includes('W4') && c.out.includes('was captured for diff'), 'tick refuses on a stale run (W4 staleness is checked at tick time)', c.out);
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
  const f = await makeGoodPacket({ prefix: 'kg-tick-f-' });
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'kg-u6b-tick-')));
  try {
    f.kg(['pr', 'tick', 'T-4.1', '--undo']);
    const runs = join(f.dir, 'runs');
    for (const n of readdirSync(runs).filter(x => x.endsWith('.json'))) {
      if ((JSON.parse(readFileSync(join(runs, n), 'utf-8')).rows as string[]).includes('EV-4')) { unlinkSync(join(runs, n)); rmSync(join(runs, n.replace('.json', '.log')), { force: true }); }
    }
    let c = f.kg(['pr', 'tick', 'T-4.1']);
    assert(c.status === 1 && c.out.includes('W4') && c.out.includes('serves EV-4, which has no captured proof'), 'U6b: with no proof for EV-4 the tick is refused', c.out);
    const shot = join(scratch, 'flow.png'); writeFileSync(shot, 'png');
    assert(f.kg(['pr', 'evidence', 'attach', '--row', 'EV-2,EV-4,EV-5', '--steps', 'Open the viewer page', shot]).status === 0, 'U6b: attach one file for EV-2, EV-4 and EV-5 (the task serves all three)');
    c = f.kg(['pr', 'tick', 'T-4.1']);
    assert(c.status === 0 && lineOf(f, 'T-4.1').startsWith('- [x]') && !!ticks(f)['T-4.1'], 'U6b: an attached file for the current diff lets the tick through', c.out + c.errOut);
    f.kg(['pr', 'tick', 'T-4.1', '--undo']);
    writeFileSync(join(f.root, 'lib', 'export.dart'), 'void later() {}\n'); commitAll(f.root, withRefs('after the file', f.beadRef));
    c = f.kg(['pr', 'tick', 'T-4.1']);
    assert(c.status === 1 && c.out.includes('W4') && /file r-[0-9a-f]{8} was captured for diff/.test(c.out), 'U6b: a stale attached file refuses the tick like a stale run', c.out);
    // H1: a new capture after the commit replaces the old one, so the rows are proven again (a re-capture is never byte-identical)
    const shot2 = join(scratch, 'flow2.png'); writeFileSync(shot2, 'a different capture');
    assert(f.kg(['pr', 'evidence', 'attach', '--row', 'EV-2,EV-4,EV-5', '--steps', 'Open the viewer page again', shot2]).status === 0, 'H1: attach a new capture after the commit');
    await f.capture(['EV-1', 'EV-3'], ['make', 'gate', 'TEST=test/export_test.dart']); // the task also serves EV-1, whose run is stale too
    c = f.kg(['pr', 'tick', 'T-4.1']);
    assert(c.status === 0 && lineOf(f, 'T-4.1').startsWith('- [x]'), 'H1: the new capture replaces the stale one and the tick goes through', c.out + c.errOut);
  } finally { rmSync(scratch, { recursive: true, force: true }); f.cleanup(); }
  const k = await makeGoodPacket({ prefix: 'kg-tick-c-' });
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
  // 1. the working folder is gone but the tracked mirror exists: todo sync, tick and abandon restore it first
  const g = await makeGoodPacket({ prefix: 'kg-steps-m-' });
  try {
    assert(g.kg(['pr', 'evidence', 'sync']).status === 0, 'setup: a command mirrors the packet');
    const mirror = join(g.root, '.knowledge-graph', 'packets', g.id);
    const original = readFileSync(join(g.dir, 'packet.json'), 'utf-8');
    let c = g.kg(['pr', 'todo', 'sync']);
    assert(!c.errOut.includes('restored'), 'with the working folder present nothing is restored', c.errOut);
    rmSync(g.dir, { recursive: true, force: true });
    c = g.kg(['pr', 'todo', 'sync']);
    assert(!existsSync(g.dir) && c.out.includes('no packet'), 'an untracked mirror does not count (it may be forged)', c.out + c.errOut);
    gitc(g.root, 'add', '-f', '.knowledge-graph/packets');
    c = g.kg(['pr', 'todo', 'sync']);
    assert(existsSync(join(g.dir, 'TODO.md')) && c.errOut.includes(`info: restored state/pr/${g.id}/ from the tracked mirror .knowledge-graph/packets/${g.id}/`), 'todo sync restores the working folder from the tracked mirror, with one info line', c.out + c.errOut);
    assert(JSON.parse(readFileSync(join(g.dir, 'packet.json'), 'utf-8')).id === g.id && JSON.parse(original).id === g.id && !existsSync(join(g.dir, 'ci')), 'the restored packet.json is the mirror copy, without ci/');
    rmSync(g.dir, { recursive: true, force: true });
    c = g.kg(['pr', 'tick', 'T-1.1', '--undo']);
    assert(existsSync(join(g.dir, 'TODO.md')) && c.errOut.includes('restored'), 'tick restores it too', c.out + c.errOut);
    rmSync(g.dir, { recursive: true, force: true });
    c = g.kg(['pr', 'abandon', '--reason', 'dropped']);
    assert(c.status === 0 && !existsSync(g.dir) && !existsSync(mirror) && c.out.includes('removed the tracked copy'), 'abandon restores, moves the folder and removes the mirror so it does not come back', c.out + c.errOut);
    assert(g.kg(['pr', 'todo', 'sync']).out.includes('no packet'), 'after abandon no command brings the packet back');
  } finally { g.cleanup(); }

  // 1b. export + newer mirror in one folder, run records, symlinks, newer tracked copy, --epic refusal
  const x = await makeGoodPacket({ prefix: 'kg-steps-mx-' });
  try {
    const folder = join(x.root, '.knowledge-graph', 'packets', x.id);
    const e = x.kg(['pr', 'export', '--url', 'https://gitlab.example/g/p/-/merge_requests/7']);
    assert(e.status === 0 && existsSync(join(folder, 'ci', 'packet.json')), 'setup: an export wrote ci/', e.out + e.errOut);
    const tk = x.kg(['pr', 'tick', 'T-4.1', '--undo']);
    const mirrored = JSON.parse(readFileSync(join(folder, 'packet.json'), 'utf-8'));
    const exported = JSON.parse(readFileSync(join(folder, 'ci', 'packet.json'), 'utf-8'));
    assert(tk.status === 0 && mirrored.updated_at > exported.updated_at && mirrored.ticks && !exported.ticks?.['T-4.1'] || mirrored.updated_at > exported.updated_at, 'setup: the mirror is newer than the export in the same folder', tk.out + tk.errOut);
    gitc(x.root, 'add', '-f', '.knowledge-graph/packets');
    let c = x.kg(['pr', 'abandon', '--epic', x.beadRef, '--reason', 'gone']);
    assert(c.status === 2 && c.out.includes(`kg pr abandon --packet ${x.id}`), 'L1: --epic refuses while a working folder or a tracked copy exists, and names --packet', c.out + c.errOut);
    rmSync(x.dir, { recursive: true, force: true });
    c = x.kg(['pr', 'abandon', '--epic', x.beadRef, '--reason', 'gone']);
    assert(c.status === 2 && c.out.includes(`--packet ${x.id}`), 'L1: --epic refuses on a tracked copy alone', c.out + c.errOut);
    c = x.kg(['pr', 'todo', 'sync']);
    assert(JSON.parse(readFileSync(join(x.dir, 'packet.json'), 'utf-8')).updated_at === mirrored.updated_at, 'H1: restore takes <id>/packet.json, not the older ci/packet.json', c.errOut);
    assert(existsSync(join(x.dir, 'runs')) && readdirSync(join(x.dir, 'runs')).some(n => n.endsWith('.json')), 'M2: the run records come back into runs/', readdirSync(x.dir).join(','));
    assert(!existsSync(join(x.dir, 'EPIC.md')) && !existsSync(join(x.dir, 'VALIDATION.md')), 'L4: no EPIC.md or Validation file in state/pr', readdirSync(x.dir).join(','));
    // M3: a symlink in the folder stops the mirror; restore skips it
    rmSync(x.dir, { recursive: true, force: true });
    rmSync(join(folder, 'TODO.md')); symlinkSync('/etc/hosts', join(folder, 'TODO.md'));
    x.kg(['pr', 'todo', 'sync']);
    assert(existsSync(join(x.dir, 'packet.json')) && !existsSync(join(x.dir, 'TODO.md')), 'M3: restore skips a symlinked slot file', readdirSync(x.dir).join(','));
    c = x.kg(['pr', 'evidence', 'sync']);
    assert(c.errOut.includes('is a symlink') && lstatSync(join(folder, 'TODO.md')).isSymbolicLink(), 'M3: the mirror refuses a folder holding a symlink', c.errOut);
    rmSync(join(folder, 'TODO.md'));
    // M1: a tracked packet.json newer than the working one is never overwritten
    const future = { ...JSON.parse(readFileSync(join(folder, 'packet.json'), 'utf-8')), updated_at: '2999-01-01T00:00:00.000Z' };
    writeFileSync(join(folder, 'packet.json'), `${JSON.stringify(future, null, 2)}\n`);
    c = x.kg(['pr', 'evidence', 'sync']);
    assert(c.errOut.includes('holds a newer packet.json') && JSON.parse(readFileSync(join(folder, 'packet.json'), 'utf-8')).updated_at === future.updated_at, 'M1: a newer tracked copy is kept, with one info line', c.errOut);
    // L5: abandon removes the copy under the other base too
    const other = join(x.root, '.knowledge-graph', 'reports', x.id);
    mkdirSync(other, { recursive: true }); writeFileSync(join(other, '.kg-pr-handover'), '{}\n');
    c = x.kg(['pr', 'abandon', '--reason', 'done']);
    assert(c.status === 0 && !existsSync(folder) && !existsSync(other), 'L5: abandon removes the copies under packets/ and reports/', c.out + c.errOut);
  } finally { x.cleanup(); }

  // 2. kg pr abandon --epic: neither folder, no daemon
  const h = await makeGoodPacket({ prefix: 'kg-steps-m2-' });
  try {
    rmSync(h.dir, { recursive: true, force: true });
    let c = h.kg(['pr', 'abandon', '--epic', h.beadRef, '--reason', 'gone']);
    assert(c.status === 1 && c.out.includes('nothing was dropped'), '--epic with no open step: says nothing was dropped, exit 1', c.out + c.errOut);
    writeFileSync(join(h.kgDir, 'sync', 'chunks', 'step-m11.json'), JSON.stringify({ sync_id: 'step-m11', issue_ref: `${h.beadRef}/${h.id}/T-1.1`, issue_status: 'open', content: 'T-1.1 x', tags: ['pr-step'] }));
    c = h.kg(['pr', 'abandon', '--epic', h.beadRef, '--reason', 'gone']);
    assert(c.status === 4 && c.out.includes('still open') && c.out.includes(`kg pr abandon --epic ${h.beadRef}`), '--epic with open steps and no daemon: exit 4 and names the fix', c.out + c.errOut);
    c = h.kg(['pr', 'abandon', '--epic', h.beadRef, '--packet', h.id, '--reason', 'gone']);
    assert(c.status === 2 && c.errOut.includes('exclude each other'), '--epic and --packet exclude each other', c.errOut);
  } finally { h.cleanup(); }

  // 3. the same through a temp daemon: every open step of the Epic is dropped with no packet folder
  const { startTempDaemon } = await import('./fixtures/pr-daemon.js');
  const k = await makeGoodPacket({ prefix: 'kg-steps-m3-' });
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
    const r = spawnSync(TSX, [CLI, 'pr', 'abandon', '--epic', k.beadRef, '--reason', 'lost the folder'], { cwd: k.root, env: { ...k.env, CLAUDE_CODE_SESSION_ID: sid }, encoding: 'utf-8' });
    const after = await d.rpc('issue_show', { issue_ref: k.beadRef }) as { steps: Array<{ status: string; dropped: boolean }> };
    assert(r.status === 0 && after.steps.length > 0 && after.steps.every(s => s.status === 'closed' && s.dropped), '--epic drops the open steps of the Epic through the daemon, with no packet folder', (r.stdout ?? '') + (r.stderr ?? ''));
    assert(!!(r.stdout ?? '').includes(`abandoned the steps of ${k.beadRef}`), 'and says so');
  } finally { await d.stop(); k.cleanup(); }
}

const only = process.argv[2];
(async () => {
  if (!only || only === 'A') await partA();
  if (!only || only === 'B') await partB();
  if (!only || only === 'C') await partC();
  if (!only || only === 'V') await partV();
  if (!only || only === 'M') await partM();
})().catch(e => { console.error(e); failed++; }).finally(() => {
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
});
