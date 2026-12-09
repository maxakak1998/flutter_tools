#!/usr/bin/env npx tsx
/**
 * The two-machine test of team readiness 8.2: T-0..T-7 and T-10..T-13 (T-8, T-9 are sub-project 3).
 * Two clones of a temp bare repository, each with its own database; real git commit, push, pull.
 * Run one case: npx tsx scripts/team-sync-test.ts T-6
 */
import { readFileSync, readdirSync, rmSync, statSync, writeFileSync, existsSync } from 'fs';
import { join } from 'path';
import { newTop, firstMachine, cloneMachine, chunkInput, beadInput, type Machine } from './fixtures/team-sync.js';
import { exportChunk } from '../src/sync/export.js';
import { stableStringify, computeContentHash, sameFileIgnoringUpdatedAt } from '../src/sync/format.js';
import { manifestTrackedLine } from '../src/sync/status.js';
import { raiseProjectFormat, initFormatRefusal } from '../src/sync/kg-format.js';
import { ensureGitignoreEntries } from '../src/project.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const only = process.argv[2];
const sorted = (a: string[] = []) => JSON.stringify([...a].sort());
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function run(name: string, fn: (top: string, bare: string, keep: (m: Machine) => Machine) => Promise<void>): Promise<void> {
  if (only && only !== name) return;
  console.error(`\n📋 ${name}`);
  const { top, bare } = newTop(`kg-team-${name}-`);
  const machines: Machine[] = [];
  try { await fn(top, bare, (m) => { machines.push(m); return m; }); }
  catch (e) { console.error(`  💥 ${name}: ${e instanceof Error ? e.stack : e}`); failed++; }
  finally {
    for (const m of machines) { try { await m.close(); } catch { /* ignore */ } }
    rmSync(top, { recursive: true, force: true });
  }
}

/** A and B with chunks `sids` and beads (`sid -> ref`) created on A, pushed, imported by B. */
async function pair(top: string, bare: string, keep: (m: Machine) => Machine, sids: string[], beads: Record<string, string> = {}, extra: Record<string, any> = {}): Promise<[Machine, Machine]> {
  const A = keep(await firstMachine(top, bare, 'A'));
  await A.write(async () => {
    for (const s of sids) await A.store(chunkInput(s, extra[s]));
    for (const [s, ref] of Object.entries(beads)) await A.store(beadInput(s, ref, extra[s]));
  });
  await A.flush();
  A.commit('seed');
  A.push();
  const B = keep(await cloneMachine(top, bare, 'B'));
  await B.sync();
  return [A, B];
}
async function ship(m: Machine, msg: string): Promise<void> { await m.flush(); m.commit(msg); m.push(); }

async function main(): Promise<void> {
  console.error('🧪 Team sync test (two clones, one bare remote)');

  await run('T-0', async (top, bare, keep) => {
    const A = keep(await firstMachine(top, bare, 'A'));
    await A.write(async () => { for (let i = 0; i < 20; i++) await A.store(chunkInput(`s-${i}`)); });
    await A.write(async () => { for (let i = 0; i < 5; i++) await A.link(`s-${i}`, `s-${i + 10}`); });
    await ship(A, 'kg: 20 chunks, 5 edges');
    const B = keep(await cloneMachine(top, bare, 'B'));
    assert(!existsSync(join(B.syncDir, 'manifest.json')), 'T-0a: the clone has no manifest.json (ignored)');
    await B.sync();
    assert((await B.storage.listChunks({}, 1000)).length === 20, 'T-0a: B has all 20 chunks before any write (R7)');
    assert((await B.edges()).filter((e) => e.startsWith('depends_on:')).length === 5, 'T-0a: and all 5 edges', JSON.stringify(await B.edges()));
    assert(B.porcelain().length === 0, 'T-0a: the clone stays clean after its import', B.porcelain().join(' | '));
  });

  await run('T-0b', async (top, bare, keep) => {
    const A = keep(await firstMachine(top, bare, 'A', { trackManifest: true }));
    await A.write(async () => { for (let i = 0; i < 20; i++) await A.store(chunkInput(`s-${i}`)); });
    await ship(A, 'kg with its manifest');
    assert(A.git('ls-files', '.knowledge-graph/sync/manifest.json').out.trim() !== '', 'T-0b: A tracks its manifest (the upcoz-mobile case)');
    const B = keep(await cloneMachine(top, bare, 'B'));
    await sleep(20);
    await B.sync();
    assert((await B.storage.listChunks({}, 1000)).length === 20, "T-0b: a clone with the owner's manifest imports all 20 too");
    assert(B.porcelain().some((l) => l.includes('manifest.json')), "T-0b: the import's rewrite leaves the tracked manifest modified", B.porcelain().join(' | '));
    assert(manifestTrackedLine(B.root) !== null, "T-0b: doctor's line shows on B");
    // The owner's one-time catch-up (R7): untrack, ignore line, commit, push.
    A.git('rm', '-q', '--cached', '.knowledge-graph/sync/manifest.json');
    ensureGitignoreEntries(A.root);
    A.commit('untrack the per-machine manifest');
    A.push();
    let p = B.pull();
    if (p.code !== 0) {
      console.error(`  ℹ️  plain pull refused, as git does for a modified file deleted upstream: ${p.out.split('\n')[0]}`);
      B.git('checkout', '--', '.knowledge-graph/sync/manifest.json');
      p = B.pull();
    }
    assert(p.code === 0 && !p.out.includes('CONFLICT'), 'T-0b: B pulls the catch-up without a conflict (decision 10)', p.out);
    const r = await B.sync();
    assert(existsSync(join(B.syncDir, 'manifest.json')) && B.git('ls-files', '.knowledge-graph/sync/manifest.json').out.trim() === '', "T-0b: B's manifest stays local and untracked");
    assert(B.porcelain().length === 0 && manifestTrackedLine(B.root) === null, 'T-0b: B clean, no doctor line', B.porcelain().join(' | '));
    assert((await B.storage.listChunks({}, 1000)).length === 20 && (!r || r.deleted_chunks === 0), 'T-0b: nothing lost', JSON.stringify(r));
  });

  await run('T-1', async (top, bare, keep) => {
    const A = keep(await firstMachine(top, bare, 'A'));
    const B = keep(await cloneMachine(top, bare, 'B'));
    await A.write(async () => { for (const i of [1, 2, 3]) await A.store(chunkInput(`a-${i}`)); await A.store(beadInput('a-bead', 'kg-abead')); });
    await B.write(async () => { for (const i of [1, 2, 3]) await B.store(chunkInput(`b-${i}`)); await B.store(beadInput('b-bead', 'kg-bbead')); });
    await ship(A, 'A creates');
    await B.flush();
    B.commit('B creates');
    const p = B.pull();
    assert(p.code === 0 && !p.out.includes('CONFLICT'), 'T-1: git merge reports no conflict', p.out);
    B.push();
    A.pull();
    await A.sync();
    await B.sync();
    for (const m of [A, B]) assert((await m.storage.listChunks({}, 100)).length === 8, `T-1: ${m.name} has all 8`);
  });

  await run('T-2', async (top, bare, keep) => {
    const [A, B] = await pair(top, bare, keep, ['x']);
    await A.write(() => A.edit('x', { lifecycle: 'promoted' }));
    await ship(A, 'promote x');
    B.pull();
    await B.sync();
    assert((await B.byS('x')).lifecycle === 'promoted', "T-2: B's x is promoted (R1)");
    assert(B.conflicts().length === 0 && !existsSync(join(B.syncDir, '.conflicts.json')), 'T-2: .conflicts.json absent');
  });

  await run('T-3', async (top, bare, keep) => {
    const [A, B] = await pair(top, bare, keep, ['x']);
    await A.write(() => A.evolve('x', 'A sentence.'));
    await ship(A, 'A evolves x');
    await B.write(() => B.evolve('x', 'B sentence.'));
    await B.flush();
    B.commit('B evolves x');
    const p = B.pull();
    assert(p.code !== 0 && (B.rawFile('x') ?? '').includes('<<<<<<<'), 'T-3: git leaves conflict markers in x', p.out);
    const marker = B.rawFile('x');
    await B.write(() => B.validate('x'));
    await B.flush();
    assert(B.rawFile('x') === marker, "T-3: B's next write of x leaves the marker file byte-identical (R4)");
    assert((B.status()?.git_conflict ?? []).includes('chunks/x.json'), 'T-3: the status file lists it', JSON.stringify(B.status()));
    // A scripted resolution keeping both sentences.
    const theirs = JSON.parse(B.git('show', 'origin/main:.knowledge-graph/sync/chunks/x.json').out);
    const ours: any = exportChunk(await B.byS('x'));
    const content = `${theirs.content} ${ours.content}`;
    writeFileSync(B.filePath('x'), stableStringify({ ...ours, content, content_hash: computeContentHash(content), version: Math.max(ours.version, theirs.version) + 1, updated_at: new Date().toISOString() }) + '\n');
    B.commit('resolve x: keep both sentences');
    await B.sync();
    assert((await B.byS('x')).content === content, "T-3: B's database holds the merged text");
    await B.flush();
    assert(B.status() === null, 'T-3: the status file is gone once the markers are', JSON.stringify(B.status()));
    B.push();
    A.pull();
    await A.sync();
    assert((await A.byS('x')).content === content, "T-3: A's database holds the merged text");
  });

  await run('T-4', async (top, bare, keep) => {
    const [A, B] = await pair(top, bare, keep, ['y', 'y2']);
    await A.write(() => A.remove('y'));
    await ship(A, 'A deletes y');
    await B.write(() => B.edit('y', { summary: 'B edit' }));
    await B.flush();
    B.commit('B edits y');
    let p = B.pull();
    assert(p.code !== 0 && p.out.includes('CONFLICT'), 'T-4: git reports modify/delete', p.out);
    B.git('add', '.knowledge-graph/sync/chunks/y.json');
    B.commit('keep y');
    await B.sync();
    assert((await B.find('y'))?.summary === 'B edit' && B.conflicts().length === 0, "T-4: resolved with git add, B keeps B's y");
    B.push();
    A.pull();
    await A.sync();
    assert((await A.find('y'))?.summary === 'B edit', "T-4: A gets B's y back");
    // The same, resolved with git rm: the person chose the delete.
    await A.write(() => A.remove('y2'));
    await ship(A, 'A deletes y2');
    await B.write(() => B.edit('y2', { summary: 'B edit 2' }));
    await B.flush();
    B.commit('B edits y2');
    p = B.pull();
    assert(p.code !== 0 && p.out.includes('CONFLICT'), 'T-4: git reports modify/delete again', p.out);
    B.git('rm', '-q', '.knowledge-graph/sync/chunks/y2.json');
    B.commit('drop y2');
    await B.sync();
    B.push();
    A.pull();
    await A.sync();
    assert(!(await B.find('y2')) && !(await A.find('y2')) && A.conflicts().length === 0 && B.conflicts().length === 0, 'T-4: resolved with git rm, neither has y2');
  });

  await run('T-5', async (top, bare, keep) => {
    const [A, B] = await pair(top, bare, keep, [], { z: 'kg-zzzz' });
    await A.write(() => A.edit('z', { issue_status: 'in_progress' }));
    await ship(A, 'A starts z');
    B.pull();
    await B.write(() => B.edit('z', { issue_priority: 'p0' }));   // at once: R2 imports A's status first
    await B.flush();
    const z = await B.byS('z');
    assert(z.issue_status === 'in_progress' && z.issue_priority === 'p0', "T-5: B's z has A's status and B's priority (R2)", JSON.stringify([z.issue_status, z.issue_priority]));
    assert(sameFileIgnoringUpdatedAt(B.fileOf('z'), exportChunk(z) as any), "T-5: B's file equals B's database");
    assert(B.conflicts().length === 0, 'T-5: no conflict');
  });

  await run('T-6', async (top, bare, keep) => {
    const [A, B] = await pair(top, bare, keep, [], { z1: 'kg-z1z1', z2: 'kg-z2z2' });
    await A.write(() => A.edit('z1', { issue_status: 'in_progress' }));
    await A.write(() => A.edit('z2', { issue_status: 'in_progress' }));
    await ship(A, 'A starts z1, z2');
    await B.write(() => B.edit('z1', { issue_priority: 'p0' }));
    await B.write(() => B.edit('z2', { issue_priority: 'p0' }));
    const p = B.pull();   // lands inside B's debounce: B has not written z1, z2 yet
    assert(p.code === 0, 'T-6: the pull lands before the flush', p.out);
    await B.flush();
    const cs = B.conflicts();
    const c1 = cs.find((c: any) => c.sync_id === 'z1');
    assert(cs.length === 2 && c1?.kind === 'edit' && c1.fields.includes('issue_status') && c1.fields.includes('issue_priority'), 'T-6: two kind edit entries naming both fields (R3)', JSON.stringify(cs));
    assert(B.fileOf('z1').issue_status === 'in_progress' && B.fileOf('z1').issue_priority === 'p2', "T-6: A's file is not written over");
    assert((await B.byS('z1')).issue_priority === 'p0' && (await B.byS('z1')).issue_status === 'open', "T-6: B's database keeps B's change");
    await B.resolve('z1', 'accept-remote');
    const z1 = await B.byS('z1');
    assert(z1.issue_status === 'in_progress' && z1.issue_priority === 'p2', "T-6: accept-remote gives A's version");
    await B.resolve('z2', 'keep-local');
    assert(B.fileOf('z2').issue_priority === 'p0' && B.fileOf('z2').issue_status === 'open', "T-6: keep-local gives B's version in the file");
    assert(B.conflicts().length === 0, 'T-6: no entry left');
    await B.flush();
    assert(B.fileOf('z1').issue_status === 'in_progress' && B.fileOf('z2').issue_priority === 'p0', 'T-6: the held exports resume without undoing either choice');
  });

  await run('T-7', async (top, bare, keep) => {
    const [A, B] = await pair(top, bare, keep, ['e1', 'e2', 'e3', 'e4', 'e5', 'e6']);
    await A.write(() => A.link('e1', 'e2'));
    await A.write(() => A.evolve('e3', 'A evolves e3'));
    await B.write(() => B.link('e4', 'e5'));
    await B.write(() => B.evolve('e6', 'B evolves e6'));
    await ship(A, 'A links and evolves');
    await B.flush();
    B.commit('B links and evolves');
    const p = B.pull();
    assert(p.code === 0 && !p.out.includes('CONFLICT'), 'T-7: git merge reports no conflict under sync/edges (R6)', p.out);
    await B.sync();
    B.push();
    A.pull();
    await A.sync();
    for (const m of [A, B]) {
      const e = await m.edges();
      assert(e.includes('depends_on:e1>e2') && e.includes('depends_on:e4>e5'), `T-7: ${m.name} has both edges`, JSON.stringify(e));
    }
    const edgesDir = join(A.syncDir, 'edges');
    const snap = new Map(readdirSync(edgesDir).map((f) => [f, { b: readFileSync(join(edgesDir, f), 'utf-8'), m: statSync(join(edgesDir, f)).mtimeMs }]));
    await sleep(20);
    await A.write(() => A.validate('e1'));
    await A.flush();
    assert(A.porcelain().length === 0, 'T-7: A validating a chunk changes no file (R5)', A.porcelain().join(' | '));
    await A.write(() => A.link('e2', 'e5'));
    await A.flush();
    const st = A.porcelain('.knowledge-graph/sync');
    assert(st.length === 1 && st[0].startsWith('??') && st[0].includes('/edges/'), 'T-7: a new link adds exactly one edge file', st.join(' | '));
    assert([...snap].every(([f, v]) => readFileSync(join(edgesDir, f), 'utf-8') === v.b && statSync(join(edgesDir, f)).mtimeMs === v.m), 'T-7: every other edge file untouched');
  });

  await run('T-10', async (top, bare, keep) => {
    const [A, B] = await pair(top, bare, keep, ['x', 'm']);
    await A.write(() => A.remove('x'));
    await ship(A, 'A deletes x');
    await B.write(() => B.evolve('x', 'B evolved x'));
    await B.write(() => B.store(chunkInput('n')));
    const p = B.pull();   // before B's flush
    assert(p.code === 0 && B.fileOf('x') === null, "T-10: the pull removes x's file", p.out);
    await B.flush();
    assert(!!(await B.find('x')) && B.conflicts().find((c: any) => c.sync_id === 'x')?.kind === 'delete', 'T-10: B keeps x with a kind delete entry (R3)', JSON.stringify(B.conflicts()));
    assert(B.fileOf('x') === null, "T-10: x's held export did not bring its file back");
    assert(!!(await B.find('n')) && B.fileOf('n') !== null, 'T-10: B keeps the new chunk n and writes it');
    // n changes after its export, that export never happens (a restart lost the queue), and its file vanishes.
    const n = await B.byS('n');
    await B.storage.updateChunk(n.id, { summary: 'changed after its export' });
    rmSync(B.filePath('n'));
    await B.sync();
    assert(!!(await B.find('n')) && B.conflicts().find((c: any) => c.sync_id === 'n')?.kind === 'delete', 'T-10: n kept, kind delete (index decision 5)');
    // Decision 5's limit, pinned: m exported and unchanged since; its file vanishes -> read as a teammate's delete.
    rmSync(B.filePath('m'));
    await B.sync();
    assert(!(await B.find('m')), 'T-10: an unchanged exported chunk whose file vanishes is deleted (documented limit)');
    await B.resolve('x', 'keep-local');
    assert(B.fileOf('x')?.content === 'B evolved x', "T-10: keep-local writes x's file back");
    await B.resolve('n', 'accept-remote');
    assert(!(await B.find('n')) && B.conflicts().length === 0, 'T-10: accept-remote deletes n');
  });

  await run('T-11', async (top, bare, keep) => {
    const BASE = `${'0'.repeat(64)}|base`;
    const I1 = `${'1'.repeat(64)}|I1`;
    const I2 = `${'2'.repeat(64)}|I2`;
    const [A, B] = await pair(top, bare, keep, [], { z: 'kg-zzzz' }, { z: { blocked_by: ['kg-q'], attachment_refs: [BASE] } });
    await A.write(() => A.edit('z', { attachment_refs: [BASE, I1], blocked_by: [] }));
    await ship(A, 'A attaches I1, removes Q');
    await B.write(() => B.edit('z', { attachment_refs: [BASE, I2], blocked_by: ['kg-q', 'kg-p'] }));
    const p = B.pull();   // before B's flush
    assert(p.code === 0, 'T-11: the pull lands before the flush', p.out);
    await B.flush();
    const z = await B.byS('z');
    assert(B.conflicts().length === 0, 'T-11: no conflict entry (merge fields only)', JSON.stringify(B.conflicts()));
    assert(sorted(z.attachment_refs) === sorted([BASE, I1, I2]) && sorted(z.blocked_by) === sorted(['kg-p']), "T-11: B's z has I1, I2 and P, not Q (R1)", JSON.stringify([z.attachment_refs, z.blocked_by]));
    assert(sorted(B.fileOf('z').attachment_refs) === sorted([BASE, I1, I2]) && sorted(B.fileOf('z').blocked_by) === sorted(['kg-p']), "T-11: B's file is re-exported with the merge");
    B.commit('B merges z');
    B.push();
    A.pull();
    await A.sync();
    const za = await A.byS('z');
    assert(sorted(za.attachment_refs) === sorted(z.attachment_refs) && sorted(za.blocked_by) === sorted(z.blocked_by), "T-11: after A pulls, A's database equals B's", JSON.stringify([za.attachment_refs, za.blocked_by]));
    // Review finding 1: merge-field order must not ping-pong; A's round and B's next round leave no file change.
    await A.flush();
    assert(A.porcelain('.knowledge-graph/sync/chunks').length === 0, 'T-11: A rewrites no chunk file after pulling the merge (order is not content)', JSON.stringify(A.porcelain('.knowledge-graph/sync/chunks')));
    A.commit('noop'); A.push();
    B.pull(); await B.sync(); await B.flush();
    assert(B.porcelain('.knowledge-graph/sync/chunks').length === 0, "T-11: B's next round changes nothing either", JSON.stringify(B.porcelain('.knowledge-graph/sync/chunks')));
  });

  await run('T-12', async (top, bare, keep) => {
    const [A, B] = await pair(top, bare, keep, ['f', 'y']);
    // A runs a newer build: format 2, and its exporter wrote a field B's build does not know.
    A.format = 2;
    raiseProjectFormat(A.configPath, 2);
    const f = A.fileOf('f');
    const X = { b: [2, 1], a: 'z' };
    writeFileSync(A.filePath('f'), stableStringify({ ...f, x_future: X, version: f.version + 1, updated_at: new Date().toISOString() }) + '\n');
    A.commit('a newer build writes x_future');
    A.push();
    B.pull();
    await B.sync();
    assert(JSON.parse((await B.byS('f')).sync_extra || '{}').x_future?.a === 'z', 'T-12: B imports f and keeps x_future in sync_extra');
    const yBefore = B.rawFile('y');
    await B.write(() => B.edit('y', { summary: 'B edit on an old build' }));
    await B.flush();
    assert(B.rawFile('y') === yBefore, 'T-12: B writes no file (R9)');
    assert(B.status()?.export_refused === 'this project needs kg format 2, this kg has 1: update kg', 'T-12: the status file holds export_refused', JSON.stringify(B.status()));
    assert(initFormatRefusal(B.root, 1)?.includes('needs kg format 2') === true, "T-12: B's kg init refuses");
    B.format = 2;   // B updates kg
    await B.flush();
    assert(B.fileOf('y')?.summary === 'B edit on an old build' && B.status() === null, 'T-12: with B updated the held edit is written, the status file gone');
    await B.write(() => B.edit('f', { lifecycle: 'promoted' }));
    await B.flush();
    const bf = B.fileOf('f');
    assert(stableStringify(bf.x_future) === stableStringify(X) && bf.lifecycle === 'promoted' && !('sync_extra' in bf), "T-12: B's re-export keeps x_future byte-equal (R9)", JSON.stringify(bf));
    B.commit('B promotes f');
    B.push();
    A.pull();
    await A.sync();
    assert(JSON.parse((await A.byS('f')).sync_extra || '{}').x_future?.a === 'z', 'T-12: A imports it back with x_future');
  });

  await run('T-13', async (top, bare, keep) => {
    const [A, B] = await pair(top, bare, keep, ['x']);
    const xBefore = B.rawFile('x');
    const mBefore = statSync(B.filePath('x')).mtimeMs;
    await sleep(20);
    await B.write(() => B.validate('x'));
    await B.flush();
    assert(B.rawFile('x') === xBefore && statSync(B.filePath('x')).mtimeMs === mBefore && B.porcelain().length === 0, 'T-13: B validating x changes no file (R5)');
    await A.write(() => A.store(chunkInput('f', { updated_at: '2099-01-01T00:00:00.000Z' })));
    await ship(A, 'a teammate clock in 2099');
    B.pull();
    await B.sync();
    assert((await B.byS('f')).updated_at.startsWith('2099'), "T-13: B's f carries the teammate's 2099 updated_at");
    await A.write(() => A.edit('x', { summary: 'A summary of x' }));
    await A.write(() => A.edit('f', { summary: 'A summary of f' }));
    await ship(A, 'A edits x and f');
    B.pull();
    await B.sync();
    assert((await B.byS('x')).summary === 'A summary of x' && (await B.byS('f')).summary === 'A summary of f', "T-13: B's x and f have A's summaries (R0)");
    assert(!existsSync(join(B.syncDir, '.conflicts.json')), 'T-13: .conflicts.json absent');
  });

  // Review finding 2: a local edit whose pending export was lost is exported by the next import round.
  await run('T-14', async (top, bare, keep) => {
    const [A, B] = await pair(top, bare, keep, ['x', 'y']);
    A.exporter.destroy();   // the daemon died inside the debounce: the queued export is gone
    await A.write(() => A.edit('y', { summary: 'edit whose export was lost' }));
    await A.flush();
    assert(A.fileOf('y')?.summary !== 'edit whose export was lost', 'T-14: setup, the edit never reached the file');
    await B.write(() => B.edit('x', { summary: 'B edits x' }));
    await ship(B, 'B edits x');
    A.pull();
    await A.sync();
    assert(A.fileOf('y')?.summary === 'edit whose export was lost', 'T-14: the next import re-exports the lost local edit', JSON.stringify(A.fileOf('y')?.summary));
    assert(A.fileOf('x')?.summary === 'B edits x', "T-14: B's file is untouched");
  });

  console.error(`\n📊 Results: ${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
}
main().catch((e) => { console.error('Fatal error:', e); process.exit(1); });
