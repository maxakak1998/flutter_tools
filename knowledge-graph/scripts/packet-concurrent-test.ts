#!/usr/bin/env npx tsx
/**
 * Two kg commands on one packet keep each other's changes (Epic knowle-2up4i8v). Fixture packets; no model, no daemon.
 *   Part A: every place that writes packet.json changes only its own fields; `evidence run`.
 *   Part B: the packet lock and several processes.
 *   Part C: `evidence sync` and a change made while it asks git.
 *   Part D: no file of src/ but the store writes packet.json.
 * A change made "meanwhile" happens at a fixed point: a hook of the call, the test command, or a stand-in `git`.
 * The new store functions are reached through `import * as store`, so the file runs on the old code and prints failed lines.
 * Usage: npx tsx scripts/packet-concurrent-test.ts [A|B|C|D]
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'fs';
import { execFileSync, spawn, spawnSync, type ChildProcess } from 'child_process';
import { createServer } from 'http';
import type { AddressInfo } from 'net';
import { join, relative } from 'path';
import { fileURLToPath } from 'url';
import { createRequire, syncBuiltinESMExports } from 'module';
import * as store from '../src/pr/packet-store.js';
import type { PacketJson } from '../src/pr/packet-store.js';
import { attachFile, captureRun, recordManual, syncEvidence } from '../src/pr/evidence.js';
import { runExport } from '../src/pr/export.js';
import { runFeedback } from '../src/pr/feedback.js';
import { recordReview } from '../src/pr/review.js';
import { stampSlot } from '../src/pr/stamp.js';
import * as steps from '../src/pr/steps.js';
import { syncSteps, tickTask } from '../src/pr/steps.js';
import { hookDecision } from '../src/pr/gate.js';
import { recordLift } from '../src/newer-build.js';
import { fullTemplateCheck } from '../src/pr/lint.js';
import { rotateIfLarge } from '../src/activity-log.js';
import { readBead } from '../src/pr/bead.js';
import { hasSessionGoal } from '../src/pr/epic-goal.js';
import { recordPersonPrompt } from '../src/pr/person-prompt.js';
import { makeGoodPacketCopy, writeBead, epicDescription, writeCurrentVerdict, withRefs, FIX_TITLE, TSX, CLI, type GoodPacket } from './fixtures/pr-fixture.js';
import { commitAll, gitc } from './fixtures/pr-git.js';
import { answer } from './fixtures/validation-answer.js';
import { writeExe } from './fixtures/exe.js';
import { endInput } from './fixtures/child-input.js';
import { tempDir } from './fixtures/test-cleanup.js';

const SELF = fileURLToPath(import.meta.url);
const REPO = join(SELF, '..', '..');

// ---- child modes of this file (part B) --------------------------------------------------------------------------------
const [mode, ...rest] = process.argv.slice(2);
if (mode === '--many') { // <dir> <name> <count> <go file>
  const [dir, name, count, go] = rest;
  while (!existsSync(go)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
  for (let i = 0; i < Number(count); i++) store.updatePacket(dir, p => { p.feedback_marked.push(`${name}-${i}`); });
  process.exit(0);
}
if (mode === '--one') { // <dir> <mark> [<marker written before the call>]
  const [dir, mark, calling] = rest;
  if (calling) writeFileSync(calling, '');
  store.updatePacket(dir, p => { p.feedback_marked.push(mark); });
  process.exit(0);
}

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
/** One case: a throw is one failed line, never a crash of the file. */
async function section(label: string, fn: () => Promise<void>): Promise<void> {
  try { await fn(); } catch (e) { assert(false, `${label}: the case ran`, (e as Error).message.split('\n')[0]); }
}
async function withPacket(label: string, fn: (g: GoodPacket) => Promise<void>): Promise<void> {
  await section(label, async () => {
    const g = await makeGoodPacketCopy();
    try { await fn(g); } finally { g.cleanup(); }
  });
}

const userFileOf = (g: GoodPacket) => join(g.home, '.knowledge-graph', 'knowledge.json');
const open = (g: GoodPacket, sessionId = '') => store.openPacket({ root: g.root, packetId: g.id, sessionId, userFile: userFileOf(g), env: {}, parse: true, check: fullTemplateCheck });
const packetFile = (dir: string) => join(dir, store.PACKET_FILE);
const read = (dir: string): PacketJson => JSON.parse(readFileSync(packetFile(dir), 'utf-8')) as PacketJson;
/** A write as another command leaves it; not through the store, which the scenario is about. */
function edit(dir: string, change: (p: PacketJson) => void): void {
  const p = read(dir);
  change(p);
  writeFileSync(packetFile(dir), `${JSON.stringify(p, null, 2)}\n`);
}
const OTHER = 'other-command';
const otherChange = (dir: string): void => edit(dir, p => { p.feedback_marked.push(OTHER); });
const keptOther = (dir: string): boolean => read(dir).feedback_marked.includes(OTHER);
const tickOf = (at = '2026-12-01T00:00:00.000Z') => ({ at, diff_hash: '', served: {} });

/** A stand-in `git` (through KG_GIT): the first call whose arguments match `pattern` runs `script`, then the real git answers. */
async function withGitStandIn<T>(pattern: string, script: string, fn: () => T | Promise<T>): Promise<{ result: T; fired: boolean }> {
  const box = tempDir('kg-conc-git-');
  const real = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf-8' }).trim();
  const armed = join(box, 'armed');
  const act = join(box, 'act.cjs');
  writeFileSync(act, script);
  const bin = join(box, 'git');
  writeExe(bin, `#!/bin/sh\ncase " $* " in ${pattern}) if [ -f '${armed}' ]; then rm '${armed}'; '${process.execPath}' '${act}'; fi ;; esac\nexec '${real}' "$@"\n`);
  writeFileSync(armed, '');
  const before = process.env.KG_GIT;
  process.env.KG_GIT = bin;
  try {
    const result = await fn();
    return { result, fired: !existsSync(armed) };
  } finally {
    if (before === undefined) delete process.env.KG_GIT; else process.env.KG_GIT = before;
  }
}
const editScript = (dir: string, body: string): string =>
  `const fs = require('fs'); const f = ${JSON.stringify(packetFile(dir))};\nconst p = JSON.parse(fs.readFileSync(f, 'utf-8'));\n${body}\nfs.writeFileSync(f, JSON.stringify(p, null, 2) + '\\n');\n`;
const otherScript = (dir: string): string => editScript(dir, `p.feedback_marked.push(${JSON.stringify(OTHER)});`);

/** `evidence run` with a test command that does `script`. The command lives in the repository, as a proof command must. */
async function proofRun(g: GoodPacket, script: string) {
  const packet = read(g.dir);
  writeFileSync(join(g.root, 'meanwhile.cjs'), script);
  commitAll(g.root, withRefs('meanwhile', g.beadRef));
  return captureRun({ root: g.root, packetDir: g.dir, packet, remote: 'origin', rows: ['EV-1'], argv: ['node', 'meanwhile.cjs'], tailLines: 5, allowDirty: true });
}
const runRecords = (dir: string): number => existsSync(join(dir, 'runs')) ? readdirSync(join(dir, 'runs')).filter(f => f.endsWith('.json')).length : 0;

// ---- part A -----------------------------------------------------------------------------------------------------------
async function partA(): Promise<void> {
  console.error('\n📋 Part A: each place changes only its own fields');

  await withPacket('E-2 evidence run', async g => {
    edit(g.dir, p => { p.origin_diff_hashes = []; p.ticks = { 'T-1.1': tickOf() }; });
    await proofRun(g, editScript(g.dir, `delete p.ticks['T-1.1']; p.ticks['T-2.1'] = ${JSON.stringify(tickOf())}; p.bead.version = 2;`));
    const p = read(g.dir);
    assert(!!p.ticks?.['T-2.1'], 'E-2: a task ticked while the test command runs stays ticked', JSON.stringify(p.ticks));
    assert(!p.ticks?.['T-1.1'], 'E-2: a tick taken back while the test command runs stays taken back', JSON.stringify(p.ticks));
    assert(p.bead.version === 2, 'E-2: a bead refresh made while the test command runs stays', String(p.bead.version));
    assert(p.origin_diff_hashes.length === 1, 'E-2: and the hash of the run is added', JSON.stringify(p.origin_diff_hashes));
  });

  await withPacket('E-6 rebind during evidence run', async g => {
    edit(g.dir, p => { p.origin_diff_hashes = []; });
    await proofRun(g, editScript(g.dir, `p.branch = 'feat/moved';`));
    const p = read(g.dir);
    assert(p.branch === 'feat/moved' && p.origin_diff_hashes.length === 1, 'E-6: the new branch stays and the hash of the old branch is added', `${p.branch} ${p.origin_diff_hashes.length}`);
  });

  await withPacket('E-3 recordManual and attach (place 2)', async g => {
    edit(g.dir, p => { p.origin_diff_hashes = []; });
    const stale = read(g.dir);
    otherChange(g.dir);
    recordManual({ root: g.root, packetDir: g.dir, packet: stale, remote: 'origin', rows: ['EV-1'], steps: 's', observed: 'o', held: true, by: 'test' });
    assert(keptOther(g.dir) && read(g.dir).origin_diff_hashes.length === 1, 'E-3: a manual check keeps a change made after the packet was read');
  });

  await withPacket('E-3 attach (place 2)', async g => {
    edit(g.dir, p => { p.origin_diff_hashes = []; });
    const source = join(tempDir('kg-conc-att-'), 'run.log');
    writeFileSync(source, 'GET /export 200\n');
    const stale = read(g.dir);
    otherChange(g.dir);
    attachFile({ root: g.root, packetDir: g.dir, packet: stale, remote: 'origin', rows: ['EV-1'], source, steps: 'read the log', by: 'test' });
    assert(keptOther(g.dir) && read(g.dir).origin_diff_hashes.length === 1, 'E-3: an attached file keeps a change made after the packet was read');
  });

  // places 3, 4 and 5: `eo.now` is asked right after the export read the packet and before its first write
  const during = (g: GoodPacket, change: () => void) => ({ toISOString: () => { change(); return new Date().toISOString(); } }) as unknown as Date;
  const exporting = (g: GoodPacket, extra: Record<string, unknown>) => runExport({ root: g.root, draft: true, sessionId: '', userFile: userFileOf(g), env: {}, ...extra });
  const URL = 'https://gitlab.example/g/p/-/merge_requests/7';

  await withPacket('E-3 export --url (place 3)', async g => {
    const r = await exporting(g, { url: URL, now: during(g, () => otherChange(g.dir)) });
    assert(r.exitCode === 0 && read(g.dir).change.url === URL && keptOther(g.dir), 'E-3: export records the address and keeps a change made after it read the packet', r.lines.join(' / '));
  });

  await withPacket('E-3 export --uploads (place 4)', async g => {
    gitc(g.root, 'remote', 'set-url', 'origin', 'git@gitlab.com:o/r.git');
    const answers = join(tempDir('kg-conc-up-'), 'uploads.json');
    writeFileSync(answers, `${JSON.stringify({ url: '/uploads/zz00/unrelated.png' })}\n`);
    const entry = { file_name: 'evidence/other.png', sha256: 'a'.repeat(64), url: '/uploads/aa/other.png', at: '2026-12-01T00:00:00.000Z' };
    const r = await exporting(g, { uploads: answers, now: during(g, () => { otherChange(g.dir); edit(g.dir, p => { p.uploads = [entry]; }); }) });
    assert(r.exitCode === 0 && (read(g.dir).uploads ?? []).some(u => u.file_name === entry.file_name) && keptOther(g.dir), 'E-3: export keeps an upload answer and another change saved after it read the packet', JSON.stringify(read(g.dir).uploads));
  });

  await withPacket('E-3 export hand-over (place 5)', async g => {
    const r = await exporting(g, { now: during(g, () => otherChange(g.dir)) });
    const p = read(g.dir);
    assert(r.exitCode === 0 && p.handed_over.at !== '' && keptOther(g.dir), 'E-3: the hand-over is recorded and a change made after the export read the packet stays', r.lines.join(' / '));
  });

  await withPacket('E-4 ready written during export', async g => {
    const ready = { at: '2026-12-01T00:00:00.000Z', diff_hash: 'sha256:d', packet_hash: 'sha256:p' };
    const r = await exporting(g, { now: during(g, () => edit(g.dir, p => { p.handed_over.ready = ready; })) });
    const h = read(g.dir).handed_over;
    assert(r.exitCode === 0 && JSON.stringify(h.ready) === JSON.stringify(ready) && h.at !== '' && h.diff_hash !== '', 'E-4: handed_over.ready written during the export stays, and the new hand-over is recorded', JSON.stringify(h));
  });

  await withPacket('E-3 stamp (place 6)', async g => {
    const o = await open(g);
    otherChange(g.dir);
    await stampSlot(o, 'OUTPUT', { person: true, sessionId: '', home: g.home });
    assert(!!read(g.dir).provenance.OUTPUT && keptOther(g.dir), 'E-3: a stamp keeps a change made after the packet was read');
  });

  await withPacket('E-3 review (place 7)', async g => {
    edit(g.dir, p => { p.urgent = { words: 'urgent: x', at: new Date().toISOString(), sha256: 'a'.repeat(64) }; });
    const r = await runExport({ root: g.root, draft: false, sessionId: '', userFile: userFileOf(g), env: {} });
    if (r.exitCode !== 0) throw new Error(`export: ${r.lines.join(' / ')}`);
    const env = { TMPDIR: tempDir('kg-conc-person-') } as NodeJS.ProcessEnv;
    recordPersonPrompt('s-review', 'ok', new Date(Date.now() + 1000), env);
    const o = await open(g);
    otherChange(g.dir);
    await recordReview(o, 's-review', 's-review', env);
    assert(!!read(g.dir).review && keptOther(g.dir), 'E-3: the person review keeps a change made after the packet was read');
  });

  await withPacket('E-3 feedback (place 8)', async g => {
    const file = join(tempDir('kg-conc-fb-'), 'returned.md');
    writeFileSync(file, answer({ status: 'FAIL', rows: [['[R-1] requirement R-1', 'FAIL', 'no test']] }));
    const base = { root: g.root, packetId: g.id, file, sessionId: '', userFile: userFileOf(g), env: {} };
    const listed = await runFeedback({ ...base, json: true });
    const key = (JSON.parse(listed.lines[0]) as { findings: { key: string }[] }).findings[0].key;
    const bypass = { at: 'x', kind: 'hook', reason: OTHER, command: 'git push', diff_hash: '' };
    const r = await runFeedback({ ...base, mark: [key], now: () => { edit(g.dir, p => { p.gate_bypass.push(bypass); p.feedback_marked.push(OTHER); }); return new Date(); } });
    const p = read(g.dir);
    assert(r.exitCode === 0 && p.feedback_marked.includes(key) && keptOther(g.dir) && p.gate_bypass.length === 1, 'E-3: feedback adds its mark and keeps the marks and records saved meanwhile', JSON.stringify(p.feedback_marked));
  });

  await withPacket('E-3 rebind (place 9)', async g => {
    gitc(g.root, 'branch', 'feat/renamed');
    const o = await open(g);
    otherChange(g.dir);
    store.rebindPacket({ root: g.root, kgDir: g.kgDir, dir: g.dir, packet: o.packet, branch: 'feat/renamed', remote: 'origin' });
    const p = read(g.dir);
    assert(p.branch === 'feat/renamed' && p.rebinds.length === 1 && keptOther(g.dir), 'E-3: a rebind keeps a change made after the packet was read');
  });

  /** The bead at `version` with one more Epic line, as `bead refresh` reads it. */
  const newBead = async (g: GoodPacket, version: number) => {
    writeBead(g.kgDir, g.beadRef, FIX_TITLE, `${epicDescription(g.set())}\nOne more line.`, version);
    return (await readBead(g.project(), g.beadRef, '')).bead!;
  };
  const refresh = (o: store.Opened, g: GoodPacket, bead: Awaited<ReturnType<typeof newBead>>, sessionId: string) =>
    store.refreshBead({ kgDir: g.kgDir, dir: g.dir, packet: o.packet, bead, set: o.set, modeFiles: o.modeFiles, sessionId });

  await withPacket('E-3 bead refresh (place 10)', async g => {
    const o = await open(g);
    const bead = await newBead(g, 2);
    otherChange(g.dir);
    const r = refresh(o, g, bead, '');
    assert(r.exit === 0 && read(g.dir).bead.version === 2 && keptOther(g.dir), 'E-3: a bead refresh keeps a change made after the packet was read', r.lines.join(' / '));
  });

  await withPacket('E-5 an older version', async g => {
    const o = await open(g);
    const bead = await newBead(g, 2);
    edit(g.dir, p => { p.bead.version = 3; });
    const r = refresh(o, g, bead, 's-e5');
    assert(read(g.dir).bead.version === 3, 'E-5: version 3 on disk stays when a refresh brings version 2', String(read(g.dir).bead.version));
    assert(r.exit === 1 && r.lines.join().includes(`packet ${g.id} is at v3 but bead ${g.beadRef} reads v2`) && !hasSessionGoal(g.kgDir, 's-e5'), 'E-5: the refusal names both versions, exit 1, and no goal is set', `${r.exit} ${r.lines.join(' / ')}`);
  });

  await withPacket('E-3 tick (place 11)', async g => {
    let opens = 0;
    const r = await tickTask(async () => { const o = await open(g); if (++opens === 2) otherChange(g.dir); return o; }, { tid: 'T-4.1', undo: true, sessionId: '' });
    assert(r.exitCode === 0 && keptOther(g.dir), 'E-3: a tick keeps a change made after it read the packet', r.lines.join(' / '));
  });

  await withPacket('E-3 step sync takes a tick back (place 11)', async g => {
    edit(g.dir, p => { p.ticks = { 'T-1.1': tickOf(), 'T-4.1': tickOf() }; });
    const todo = join(g.dir, 'TODO.md');
    writeFileSync(todo, readFileSync(todo, 'utf-8').replace('- [x] [T-4.1]', '- [ ] [T-4.1]'));
    const o = await open(g);
    otherChange(g.dir);
    await syncSteps(o, '');
    const p = read(g.dir);
    assert(!p.ticks?.['T-4.1'] && !!p.ticks?.['T-1.1'] && keptOther(g.dir), 'E-3: a step sync that takes a tick back keeps a change made after the packet was read', JSON.stringify(p.ticks));
  });

  await withPacket('E-3 step sync clears steps_open (place 11)', async g => {
    edit(g.dir, p => { p.ticks = { 'T-1.1': { ...tickOf(), steps_open: true } }; });
    const o = await open(g);
    // a stand-in daemon of this project; it answers the sync after another command saved
    const server = createServer((req, res) => {
      if (req.url === '/health') { res.end(JSON.stringify({ status: 'ok', project_id: o.project.projectId })); return; }
      otherChange(g.dir);
      res.end(JSON.stringify({ result: { created: [], updated: [], skipped: '' } }));
    });
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
    try {
      writeFileSync(join(g.kgDir, 'daemon.port'), String((server.address() as AddressInfo).port));
      const r = await syncSteps(o, 's-steps');
      assert(r.synced && !read(g.dir).ticks?.['T-1.1'].steps_open && keptOther(g.dir), 'E-3: a step sync that clears steps_open keeps a change made after the packet was read', r.info.join());
    } finally { server.close(); }
  });

  await withPacket('E-3 gate withdraw (place 12)', async g => {
    edit(g.dir, p => { p.handed_over = { at: '2026-12-01T00:00:00Z', diff_hash: 'd', packet_hash: 'p', draft: false, ready: { at: '2026-12-01T00:00:00Z', diff_hash: 'd', packet_hash: 'p' } }; p.ticks = { 'T-1.1': tickOf() }; });
    otherChange(g.dir);
    const before = read(g.dir);
    const r = await hookDecision({ command: 'gh pr ready --undo', cwd: g.root, sessionId: '' }, { userFile: userFileOf(g), env: {} });
    const p = read(g.dir);
    const rest = (x: PacketJson) => JSON.stringify({ ...x, updated_at: '', handed_over: { ...x.handed_over, ready: null, draft: null } });
    assert(r.code === 0 && p.handed_over.ready.at === '' && p.handed_over.draft === true && rest(p) === rest(before), 'E-3: a withdrawn ready record changes only handed_over.ready and draft', `${r.code} ${r.lines.join(' / ')}`);
  });

  await withPacket('E-3 gate ready (place 12)', async g => {
    edit(g.dir, p => { p.ticks = { 'T-1.1': tickOf() }; });
    otherChange(g.dir);
    const before = read(g.dir);
    const r = await hookDecision({ command: 'KG_PR_GATE_SKIP="why" gh pr ready', cwd: g.root, sessionId: '' }, { userFile: userFileOf(g), env: {} });
    const p = read(g.dir);
    const rest = (x: PacketJson) => JSON.stringify({ ...x, updated_at: '', gate_bypass: [], handed_over: { ...x.handed_over, ready: null, draft: null } });
    assert(r.code === 0 && p.handed_over.ready.at !== '' && p.handed_over.draft === false && rest(p) === rest(before), 'E-3: a ready record changes only handed_over.ready and draft', `${r.code} ${r.lines.join(' / ')}`);
  });

  await withPacket('E-3 gate skip (place 13)', async g => {
    const { result, fired } = await withGitStandIn('*" diff "*', otherScript(g.dir), () =>
      hookDecision({ command: 'KG_PR_GATE_SKIP="why" git push', cwd: g.root, sessionId: '' }, { userFile: userFileOf(g), env: {} }));
    assert(fired && read(g.dir).gate_bypass.length === 1 && keptOther(g.dir), 'E-3: a recorded skip keeps a change made after the gate read the packet', `fired=${fired} ${result.lines.join(' / ')}`);
  });

  await withPacket('E-3 newer build (place 14)', async g => {
    const { fired } = await withGitStandIn('*', otherScript(g.dir), () =>
      recordLift({ kgDir: g.kgDir, packetDirs: [g.dir], remote: 'origin', command: 'git push', session: '', installed: 'a'.repeat(40), newer: 'b'.repeat(40), ids: 'S3', workDir: g.root }));
    assert(fired && read(g.dir).gate_bypass.length === 1 && keptOther(g.dir), 'E-3: a recorded lift keeps a change made after it read the packet', `fired=${fired}`);
  });

  await withPacket('E-7 an old packet', async g => {
    edit(g.dir, p => { delete p.ticks; delete p.uploads; delete p.bead.items; (p as { mode: string }).mode = 'hotfix'; });
    const keys = () => [...Object.keys(read(g.dir)), ...Object.keys(read(g.dir).bead).map(k => `bead.${k}`)].sort();
    const before = keys();
    const added = () => keys().filter(k => !before.includes(k));
    const t = await tickTask(() => open(g), { tid: 'T-4.1', undo: true, sessionId: '' });
    assert(t.exitCode === 0 && added().every(k => k === 'ticks'), 'E-7: a tick on an old packet works and adds only ticks', `${t.lines.join(' / ')} ${added()}`);
    const o = await open(g);
    const r = refresh(o, g, await newBead(g, 2), '');
    assert(r.exit === 0 && added().every(k => k === 'ticks' || k === 'bead.items'), 'E-7: a refresh of an old packet works and adds only the item hashes', `${r.lines.join(' / ')} ${added()}`);
    const x = await exporting(g, {});
    assert(x.exitCode === 0 && added().every(k => k === 'ticks' || k === 'bead.items'), 'E-7: an export of an old packet works and adds no field', `${x.lines.join(' / ')} ${added()}`);
  });

  await withPacket('E-11 packet.json gone', async g => {
    edit(g.dir, p => { p.origin_diff_hashes = []; });
    const runs = runRecords(g.dir);
    let said = '';
    try { await proofRun(g, `require('fs').unlinkSync(${JSON.stringify(packetFile(g.dir))});`); } catch (e) { said = (e as Error).message; }
    assert(said.includes(packetFile(g.dir)) && !existsSync(packetFile(g.dir)), 'E-11: a removed packet.json is named in the error and is not written again', said || 'no error');
    assert(runRecords(g.dir) === runs + 1, 'E-11: the record of the test run stays');
  });

  await withPacket('E-11 packet.json broken', async g => {
    edit(g.dir, p => { p.origin_diff_hashes = []; });
    let said = '';
    try { await proofRun(g, `require('fs').writeFileSync(${JSON.stringify(packetFile(g.dir))}, '{ half');`); } catch (e) { said = (e as Error).message; }
    assert(said.includes(packetFile(g.dir)) && said.includes('| fix: ') && readFileSync(packetFile(g.dir), 'utf-8') === '{ half', 'E-11: a packet.json that does not parse is named in the error, with what to do, and left as it is', said || 'no error');
  });
}

// ---- part B -----------------------------------------------------------------------------------------------------------
interface Child { status: number | null; signal: NodeJS.Signals | null; out: string }
function start(argv: string[], cwd: string, env: NodeJS.ProcessEnv = process.env, input?: string): Promise<Child> {
  return new Promise(res => {
    const c = spawn(TSX, argv, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    c.stdout.on('data', d => { out += d; });
    c.stderr.on('data', d => { out += d; });
    c.on('close', (status, signal) => res({ status, signal, out }));
    endInput(c, input ?? '');
  });
}
const lockOf = (dir: string) => join(dir, '.packet.lock');
/** A living process that is no kg command: its pid holds a lock until it is killed. */
const holder = (): ChildProcess => spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
const lockedLine = (id: string, pid: number, dir: string) => `packet ${id} is locked by another kg command (process ${pid}) | fix: run the command again; if no kg command runs, delete ${lockOf(dir)}`;
function need(): void {
  if (typeof store.updatePacket !== 'function' || typeof store.withPacketLock !== 'function') throw new Error('the store has no updatePacket and withPacketLock');
}

async function partB(): Promise<void> {
  console.error('\n📋 Part B: the lock and several processes');

  await withPacket('E-8 many processes', async g => {
    need();
    const linked = join(tempDir('kg-conc-wt-'), 'wt');
    gitc(g.root, 'worktree', 'add', '-q', '--detach', linked);
    const go = join(tempDir('kg-conc-go-'), 'go');
    edit(g.dir, p => { p.feedback_marked = []; });
    const all = Array.from({ length: 8 }, (_, n) => start([SELF, '--many', g.dir, `w${n}`, '25', go], n < 2 ? linked : g.root));
    writeFileSync(go, '');
    const done = await Promise.all(all);
    const marks = new Set(read(g.dir).feedback_marked);
    assert(done.every(d => d.status === 0) && marks.size === 200, 'E-8: 8 processes, 25 changes each, two in a linked worktree: all 200 are in the file', `${marks.size} ${done.find(d => d.status !== 0)?.out ?? ''}`);
  });

  await withPacket('E-9 second inside the first', async g => {
    need();
    const calling = join(tempDir('kg-conc-e9-'), 'calling');
    let second: Promise<Child> | undefined;
    store.updatePacket(g.dir, p => {
      second = start([SELF, '--one', g.dir, 'second', calling], g.root);
      while (!existsSync(calling)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
      // the second is at its call now; without a lock it would write inside this pause
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);
      p.feedback_marked.push('first');
    });
    const r = await second!;
    const marks = read(g.dir).feedback_marked;
    assert(r.status === 0 && marks.includes('first') && marks.includes('second'), 'E-9: a second change that starts while the first is inside `change`: both are there', `${marks} ${r.out}`);
  });

  await withPacket('E-10 killed between the temporary file and the rename', async g => {
    need();
    const preload = join(tempDir('kg-conc-kill-'), 'kill.cjs');
    writeFileSync(preload, `const fs = require('fs'); const real = fs.renameSync;\nfs.renameSync = (a, b) => { if (String(b).endsWith('packet.json')) process.kill(process.pid, 'SIGKILL'); return real(a, b); };\nrequire('module').syncBuiltinESMExports();\n`);
    const before = readFileSync(packetFile(g.dir), 'utf-8');
    const killed = await start([SELF, '--one', g.dir, 'killed'], g.root, { ...process.env, NODE_OPTIONS: `--require ${preload}` });
    assert(killed.status !== 0 && readFileSync(packetFile(g.dir), 'utf-8') === before && existsSync(lockOf(g.dir)), 'E-10: after a kill before the rename packet.json is the old one, and the lock of the dead process is left', `${killed.status} ${killed.signal} ${killed.out}`);
    store.updatePacket(g.dir, p => { p.feedback_marked.push('next'); });
    assert(read(g.dir).feedback_marked.includes('next') && !existsSync(lockOf(g.dir)), 'E-10: the next command saves and leaves no lock');
  });

  await withPacket('E-10 locks', async g => {
    need();
    const dead = spawnSync(process.execPath, ['-e', '']).pid!;
    writeFileSync(lockOf(g.dir), `${dead}\n`);
    let from = Date.now();
    store.updatePacket(g.dir, p => { p.feedback_marked.push('after-dead'); });
    assert(Date.now() - from < 10_000 && read(g.dir).feedback_marked.includes('after-dead') && !existsSync(lockOf(g.dir)), 'E-10: the lock of a dead process is taken over at once');

    const released = join(tempDir('kg-conc-rel-'), 'released');
    const ready = `${released}.ready`;
    const c = spawn(process.execPath, ['-e', `const fs=require('fs');fs.writeFileSync(${JSON.stringify(lockOf(g.dir))}, process.pid+'\\n');fs.writeFileSync(${JSON.stringify(ready)},'');setTimeout(()=>{fs.writeFileSync(${JSON.stringify(released)},'');fs.unlinkSync(${JSON.stringify(lockOf(g.dir))})},500)`], { stdio: 'ignore' });
    while (!existsSync(ready)) await new Promise(r => setTimeout(r, 5));
    store.updatePacket(g.dir, p => { p.feedback_marked.push('after-release'); });
    assert(existsSync(released) && read(g.dir).feedback_marked.includes('after-release'), 'E-10: a lock of a living process is waited for until it is released');
    await new Promise(r => c.on('close', r));

    let threw = '';
    try { store.updatePacket(g.dir, () => { throw new Error('from change'); }); } catch (e) { threw = (e as Error).message; }
    assert(threw === 'from change' && !existsSync(lockOf(g.dir)), 'E-10: when `change` throws, the lock is gone', threw);
    const text = readFileSync(packetFile(g.dir), 'utf-8');
    store.updatePacket(g.dir, () => false);
    assert(readFileSync(packetFile(g.dir), 'utf-8') === text && !existsSync(lockOf(g.dir)), 'E-10: when `change` returns false nothing is written');
  });

  // E-10, a lock that stays: every command waits the whole limit, so the four run at the same time
  await section('E-10 a lock that stays', async () => {
    need();
    const h = holder();
    const made: GoodPacket[] = [];
    try {
      const fresh = async () => { const g = await makeGoodPacketCopy(); made.push(g); writeFileSync(lockOf(g.dir), `${h.pid}\n`); return g; };
      const direct = await fresh(), check = await fresh(), run = await fresh(), tick = await fresh(), hook = await fresh(), sync = await fresh();
      const proofFile = () => readFileSync(join(sync.dir, 'EVIDENCE.md'), 'utf-8');
      const proofBefore = proofFile();
      await writeCurrentVerdict(check, {});
      const earlier = (g: GoodPacket) => ['VALIDATION.md', 'verdict.json', store.PACKET_FILE].map(f => readFileSync(join(g.dir, f), 'utf-8')).join('\0');
      const checkBefore = earlier(check);
      const bin = tempDir('kg-conc-claude-');
      writeExe(join(bin, 'claude'), `#!/bin/sh\nexec '${process.execPath}' '${join(REPO, 'scripts', 'fixtures', 'fake-runner.mjs')}' "$@"\n`);
      edit(run.dir, p => { p.origin_diff_hashes = []; });
      const runs = runRecords(run.dir);
      const boxBefore = [readFileSync(join(tick.dir, 'TODO.md'), 'utf-8'), readFileSync(packetFile(tick.dir), 'utf-8')].join('\0');
      const stdin = JSON.stringify({ tool_name: 'Bash', cwd: hook.root, session_id: '', tool_input: { command: 'KG_PR_GATE_SKIP="why" git push' } });
      const directBefore = readFileSync(packetFile(direct.dir), 'utf-8');
      const [c, e, t, k, s] = await Promise.all([
        start([CLI, 'change', 'validate'], check.root, { ...check.env, PATH: `${bin}:${check.env.PATH ?? process.env.PATH}` }),
        start([CLI, 'change', 'evidence', 'run', '--row', 'EV-1', '--', 'make', 'gate'], run.root, run.env),
        start([CLI, 'change', 'tick', 'T-4.1', '--undo'], tick.root, tick.env),
        start([CLI, 'change', 'gate', '--hook'], hook.root, hook.env, stdin),
        start([CLI, 'change', 'evidence', 'sync'], sync.root, sync.env),
        Promise.resolve().then(() => {
          let said = '';
          const from = Date.now();
          try { store.updatePacket(direct.dir, p => { p.feedback_marked.push('never'); }); } catch (x) { said = (x as Error).message; }
          assert(said === lockedLine(direct.id, h.pid!, direct.dir) && Date.now() - from >= 10_000, 'E-10: a lock of a living process that stays: after 10 seconds updatePacket throws the line', said || 'no error');
          assert(readFileSync(packetFile(direct.dir), 'utf-8') === directBefore && readFileSync(lockOf(direct.dir), 'utf-8').trim() === String(h.pid), 'E-10: packet.json is unchanged and the other lock is left');
        }),
      ]).then(x => x as unknown as Child[]);
      assert(c.status !== 0 && c.out.includes('is locked by another kg command') && earlier(check) === checkBefore, 'E-10: a code check ends with the error and leaves the files of the earlier check', `${c.status} ${c.out}`);
      assert(e.status !== 0 && e.out.includes('is locked by another kg command') && runRecords(run.dir) === runs + 1, 'E-10: a test run ends with the error and its record is there', `${e.status} ${e.out}`);
      assert(t.status !== 0 && [readFileSync(join(tick.dir, 'TODO.md'), 'utf-8'), readFileSync(packetFile(tick.dir), 'utf-8')].join('\0') === boxBefore, 'E-10: a tick leaves the box and the entry as they were', `${t.status} ${t.out}`);
      assert(k.status === 0 && k.out.includes('bypassed'), 'E-10: the gate hook goes on', `${k.status} ${k.out}`);
      assert(s.status !== 0 && s.out.includes('is locked by another kg command') && proofFile() === proofBefore, 'E-10: evidence sync ends with the error and leaves EVIDENCE.md as it was', `${s.status} ${s.out}`);
    } finally { h.kill(); for (const g of made) g.cleanup(); }
  });

  await withPacket('E-21 the link call fails', async g => {
    need();
    // as on a disk without hard links: the lock is not there, it cannot be made
    const fs = createRequire(import.meta.url)('fs') as typeof import('fs');
    const real = fs.linkSync;
    fs.linkSync = () => { throw Object.assign(new Error('ENOTSUP: operation not supported on socket, link'), { code: 'ENOTSUP' }); };
    syncBuiltinESMExports();
    try {
      const before = readFileSync(packetFile(g.dir), 'utf-8');
      let said = '';
      const from = Date.now();
      try { store.updatePacket(g.dir, p => { p.feedback_marked.push('never'); }); } catch (e) { said = (e as Error).message; }
      assert(said.startsWith('ENOTSUP') && Date.now() - from < 10_000 && readFileSync(packetFile(g.dir), 'utf-8') === before, 'E-21: an error of the link call ends the command at once with that error, packet.json unchanged', `${Date.now() - from} ${said}`);
      const log = join(tempDir('kg-conc-rot-'), 'activity.log');
      writeFileSync(log, 'over the limit');
      assert(rotateIfLarge(log, 1) === false && existsSync(log), 'E-21: the rotation of the activity log goes on as today');
    } finally { fs.linkSync = real; syncBuiltinESMExports(); }
  });

  // E-23: the step sync after a command's own work fails alone; a box emptied by hand gives it something to save
  await section('E-23 the side step', async () => {
    need();
    const h = holder();
    const made: GoodPacket[] = [];
    // as another command: it takes the lock right after the command's own save gave it back (`after`: the file of that save)
    const preload = join(tempDir('kg-conc-side-'), 'take.cjs');
    writeFileSync(preload, `const fs = require('fs'); const rm = fs.rmSync, write = fs.writeFileSync, rename = fs.renameSync;
let saved = false, taken = false; const after = process.env.KG_TAKE_AFTER;
fs.writeFileSync = (f, ...a) => { if (String(f).endsWith(after)) saved = true; return write(f, ...a); };
fs.rmSync = (f, ...a) => { const r = rm(f, ...a); if (saved && !taken && String(f).endsWith('.packet.lock')) { taken = true; write(f, process.env.KG_TAKE_PID + '\\n'); } return r; };
require('module').syncBuiltinESMExports();\n`);
    try {
      const emptied = async (): Promise<GoodPacket> => {
        const g = await makeGoodPacketCopy();
        made.push(g);
        edit(g.dir, p => { p.ticks = { 'T-4.1': tickOf() }; });
        const todo = join(g.dir, 'TODO.md');
        writeFileSync(todo, readFileSync(todo, 'utf-8').replace('- [x] [T-4.1]', '- [ ] [T-4.1]'));
        return g;
      };
      const late = (g: GoodPacket, after: string): NodeJS.ProcessEnv => ({ ...g.env, NODE_OPTIONS: `--require ${preload}`, KG_TAKE_AFTER: after, KG_TAKE_PID: String(h.pid) });
      const lint = await emptied(), sync = await emptied(), rerun = await emptied(), tick = await emptied();
      writeFileSync(lockOf(lint.dir), `${h.pid}\n`);
      // something for the syncs to write
      for (const g of [sync, rerun]) recordManual({ root: g.root, packetDir: g.dir, packet: read(g.dir), remote: 'origin', rows: ['EV-1'], steps: 's', observed: 'o', held: true, by: 'test' });
      const todo = join(tick.dir, 'TODO.md');
      writeFileSync(todo, readFileSync(todo, 'utf-8').replace('- [x] [T-1.1]', '- [ ] [T-1.1]'));
      const [l, s, r, t] = await Promise.all([
        start([CLI, 'change', 'lint'], lint.root, lint.env),
        start([CLI, 'change', 'evidence', 'sync'], sync.root, late(sync, 'EVIDENCE.md')),
        start([CLI, 'change', 'evidence', 'rerun'], rerun.root, late(rerun, 'EVIDENCE.md')),
        start([CLI, 'change', 'tick', 'T-1.1'], tick.root, late(tick, 'TODO.md')),
      ]);
      const locked = (c: Child) => c.out.split('\n').filter(x => x.includes('is locked by another kg command')).length === 1;
      const kept = (g: GoodPacket) => !!read(g.dir).ticks?.['T-4.1'];
      assert(l.status === 0 && locked(l) && kept(lint), 'E-23: lint keeps its exit code and prints the lock error of its side step on one line', `${l.status} ${l.out}`);
      assert(s.status === 0 && s.out.includes('synced ') && locked(s) && kept(sync), 'E-23: evidence sync keeps its lines and exit code and prints the lock error', `${s.status} ${s.out}`);
      assert(r.status === 0 && locked(r) && kept(rerun), 'E-23: evidence rerun keeps its exit code and prints the lock error', `${r.status} ${r.out}`);
      assert(t.status === 0 && t.out.includes('ticked T-1.1') && locked(t) && !!read(tick.dir).ticks?.['T-1.1'] && kept(tick), 'E-23: tick keeps `ticked T-1.1`, its saved tick and exit 0, and prints the lock error', `${t.status} ${t.out}`);
      rmSync(lockOf(lint.dir));
      const again = await start([CLI, 'change', 'lint'], lint.root, lint.env);
      assert(again.status === 0 && !kept(lint), 'E-23: after the lock is gone the next lint makes the save', again.out);
    } finally { h.kill(); for (const g of made) g.cleanup(); }
  });

  await withPacket('E-23 both saves of the side step fail', async g => {
    edit(g.dir, p => { p.ticks = { 'T-1.1': { ...tickOf(), steps_open: true }, 'T-4.1': tickOf() }; });
    const todo = join(g.dir, 'TODO.md');
    writeFileSync(todo, readFileSync(todo, 'utf-8').replace('- [x] [T-4.1]', '- [ ] [T-4.1]'));
    const o = await open(g);
    const server = createServer((req, res) => {
      res.end(JSON.stringify(req.url === '/health' ? { status: 'ok', project_id: o.project.projectId } : { result: { created: [], updated: [], skipped: '' } }));
    });
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
    const h = holder();
    try {
      writeFileSync(join(g.kgDir, 'daemon.port'), String((server.address() as AddressInfo).port));
      writeFileSync(lockOf(g.dir), `${h.pid}\n`);
      const r = await steps.sideSyncSteps(o, 's-steps');
      const lines = r.info.filter(x => x.includes('is locked by another kg command'));
      assert(r.synced && lines.length === 1, 'E-23: with a held lock and two saves to make, the side step says it on one line', `${r.synced} ${r.info.join(' / ')}`);
    } finally { h.kill(); server.close(); }
  });

  await withPacket('E-23 a broken packet.json in the side step', async g => {
    edit(g.dir, p => { p.ticks = { 'T-4.1': tickOf() }; });
    const todo = join(g.dir, 'TODO.md');
    writeFileSync(todo, readFileSync(todo, 'utf-8').replace('- [x] [T-4.1]', '- [ ] [T-4.1]'));
    const o = await open(g);
    writeFileSync(packetFile(g.dir), '{ half');
    const r = await steps.sideSyncSteps(o, '');
    assert(r.info.some(x => x.includes(packetFile(g.dir)) && x.includes('| fix: ') && !x.includes('\n')) && readFileSync(packetFile(g.dir), 'utf-8') === '{ half', 'E-23: a packet.json that is broken when the side step writes: one line names it, no throw, the file is left', r.info.join(' / '));
    let said = '';
    try { await syncSteps(o, ''); } catch (e) { said = (e as Error).message; }
    assert(said.includes(packetFile(g.dir)), 'E-11: where the step sync is the command itself it ends with the error', said || 'no error');
  });

  await withPacket('E-12 no folder, read-only folder', async g => {
    need();
    const gone = join(g.kgDir, 'state', 'pr', 'nothing');
    const quick = (dir: string): { said: string; ms: number } => {
      const from = Date.now();
      try { store.updatePacket(dir, () => {}); return { said: '', ms: Date.now() - from }; }
      catch (e) { return { said: (e as Error).message, ms: Date.now() - from }; }
    };
    const a = quick(gone);
    assert(a.said !== '' && a.ms < 10_000 && !existsSync(gone), 'E-12: a missing packet folder is an error at once and no folder is made', `${a.ms} ${a.said}`);
    const mode = statSync(g.dir).mode;
    chmodSync(g.dir, 0o500);
    try {
      const b = quick(g.dir);
      assert(b.said !== '' && b.ms < 10_000, 'E-12: a read-only packet folder is an error at once', `${b.ms} ${b.said}`);
    } finally { chmodSync(g.dir, mode); }
  });
}

// ---- part C -----------------------------------------------------------------------------------------------------------
async function partC(): Promise<void> {
  console.error('\n📋 Part C: evidence sync');
  const file = (g: GoodPacket) => join(g.dir, 'EVIDENCE.md');

  await withPacket('R-8 an edit while sync asks git', async g => {
    recordManual({ root: g.root, packetDir: g.dir, packet: read(g.dir), remote: 'origin', rows: ['EV-1'], steps: 's', observed: 'o', held: true, by: 'test' }); // so that the sync has something to write
    const o = await open(g);
    const note = '- note of a person, written while kg asked git';
    const { fired } = await withGitStandIn('*" diff "*', `require('fs').appendFileSync(${JSON.stringify(file(g))}, ${JSON.stringify(`\n${note}\n`)});`, () => syncEvidence(o));
    assert(fired && readFileSync(file(g), 'utf-8').includes(note), 'R-8: a note written into EVIDENCE.md while sync asks git is there after the sync', `fired=${fired}`);
  });

  await withPacket('R-8 a proof recorded while sync asks git', async g => {
    const rec = recordManual({ root: g.root, packetDir: g.dir, packet: read(g.dir), remote: 'origin', rows: ['EV-1'], steps: 'late steps', observed: 'late', held: true, by: 'test' });
    const path = join(g.dir, 'runs', `${rec.id}.json`);
    renameSync(path, `${path}.aside`);
    const o = await open(g);
    const { fired } = await withGitStandIn('*" diff "*', `require('fs').renameSync(${JSON.stringify(`${path}.aside`)}, ${JSON.stringify(path)});`, () => syncEvidence(o));
    assert(fired && readFileSync(file(g), 'utf-8').includes(rec.id), 'R-8: a proof recorded while sync asks git is in the file after the sync', `fired=${fired}`);
  });

  await withPacket('R-8 the address and a skip saved after sync opened the packet', async g => {
    const o = await open(g);
    const address = 'https://gitlab.example/g/p/-/merge_requests/9';
    edit(g.dir, p => {
      p.change = { url: address, opened_at: '2026-12-01T00:00:00.000Z' };
      p.gate_bypass.push({ at: '2026-12-01T00:00:00.000Z', kind: 'hook', reason: 'saved by another command', command: 'git push', diff_hash: '' });
    });
    await syncEvidence(o);
    const text = readFileSync(file(g), 'utf-8');
    assert(text.includes(address), 'R-8: the change line holds the address saved after sync opened the packet');
    assert(text.includes('saved by another command'), 'R-8: the notes hold the gate skip saved after sync opened the packet');
  });

  await withPacket('R-8 the address and a skip saved while sync asks git', async g => {
    const o = await open(g);
    const address = 'https://gitlab.example/g/p/-/merge_requests/11';
    const { fired } = await withGitStandIn('*" diff "*', editScript(g.dir, `p.change = { url: ${JSON.stringify(address)}, opened_at: '2026-12-01T00:00:00.000Z' }; p.gate_bypass.push({ at: '2026-12-01T00:00:00.000Z', kind: 'hook', reason: 'saved during git', command: 'git push', diff_hash: '' });`), () => syncEvidence(o));
    const text = readFileSync(file(g), 'utf-8');
    assert(fired && text.includes(address) && text.includes('saved during git'), 'R-8: an address and a gate skip saved while sync asks git are in the file after the sync', `fired=${fired}`);
  });

  for (const [label, empty] of [['missing', false], ['empty', true]] as const) {
    await withPacket(`E-18 EVIDENCE.md ${label}`, async g => {
      const o = await open(g);
      if (empty) writeFileSync(file(g), ''); else unlinkSync(file(g));
      await syncEvidence(o);
      assert(readFileSync(file(g), 'utf-8').startsWith('# '), `E-18: EVIDENCE.md (${label}) is written from the template`);
    });
  }
}

// ---- part D -----------------------------------------------------------------------------------------------------------
async function partD(): Promise<void> {
  console.error('\n📋 Part D: the sources');
  await section('R-2', async () => {
    const src = join(REPO, 'src');
    const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(join(d, e.name)) : e.name.endsWith('.ts') ? [join(d, e.name)] : []);
    const own = join('pr', 'packet-store.ts');
    const bad = files(src).filter(f => relative(src, f) !== own).filter(f => {
      const text = readFileSync(f, 'utf-8');
      const write = '(writeFileSync|writeFile|renameSync|appendFileSync)';
      const kept = [...text.matchAll(/(?:const|let)\s+(\w+)\s*=[^;\n]*(?:packet\.json|PACKET_FILE)/g)].map(m => m[1]);
      return /\bwritePacket\b/.test(text) || new RegExp(`${write}\\([^;\\n]*(packet\\.json|PACKET_FILE)`).test(text)
        || kept.some(n => new RegExp(`${write}\\(\\s*${n}\\b`).test(text));
    }).map(f => relative(REPO, f));
    assert(bad.length === 0, 'R-2: no file of src/ but the store calls writePacket or writes packet.json', bad.join(', '));
    const blocks = readFileSync(join(src, own), 'utf-8').split(/^(?=(?:export )?(?:async )?function )/m);
    const callers = blocks.filter(b => /(?<!function )\bwritePacket\(/.test(b)).map(b => /function (\w+)/.exec(b)?.[1] ?? '?').sort();
    assert(callers.join() === 'createPacket,updatePacket', 'R-2: in the store only createPacket and updatePacket call writePacket', callers.join());
  });
}

const PARTS: Record<string, () => Promise<void>> = { A: partA, B: partB, C: partC, D: partD };
for (const [name, part] of Object.entries(PARTS)) if (!mode || mode === name) await part();
console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
