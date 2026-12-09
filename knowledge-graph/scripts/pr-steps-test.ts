#!/usr/bin/env npx tsx
/**
 * Step beads from the CLI (KG decision 6c0e065f, task A5).
 *   Part A: no daemon: the tasks as step specs, the reasons a sync does not run, the CLI exit codes,
 *     kg pr abandon with and without open steps in the sync folder.
 *   Part B: a temp daemon from dist/ (npm run build first) and the fake Ollama: create, hide, list, untick,
 *     abandon, through syncSteps and the CLI.
 * Usage: npx tsx scripts/pr-steps-test.ts [A|B]
 */
import { existsSync, readFileSync, writeFileSync, readdirSync, unlinkSync } from 'fs';
import { join } from 'path';
import { spawnSync } from 'child_process';
import { makeGoodPacket, TSX, CLI, type GoodPacket } from './fixtures/pr-fixture.js';
import { openPacket } from '../src/pr/packet-store.js';
import { fullTemplateCheck } from '../src/pr/lint.js';
import { desiredSteps, syncSteps, abandonPacket } from '../src/pr/steps.js';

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
    writeFileSync(todo(g), `${readFileSync(todo(g), 'utf-8').trimEnd()}\n- [ ] a task line without an id\n`);
    assert((desiredSteps(await opened(g)).why).includes('rejects'), 'a task line the linter rejects: no projection');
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
  const h = await makeGoodPacket({ prefix: 'kg-steps-h-', mode: 'hotfix' });
  try {
    assert((desiredSteps(await opened(h)).why).includes('hotfix'), 'a hotfix packet has no step beads');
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

const only = process.argv[2];
(async () => {
  if (!only || only === 'A') await partA();
  if (!only || only === 'B') await partB();
})().catch(e => { console.error(e); failed++; }).finally(() => {
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
});
