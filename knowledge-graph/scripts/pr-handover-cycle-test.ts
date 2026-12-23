#!/usr/bin/env npx tsx
/**
 * Epic knowle-85ve9zk, A1: a ready change goes back to draft together with its next push.
 *   Part A: the parser (`mark-draft` kind, the separator each segment is joined with).
 *   Part B: the hook on a real packet (withdrawal, the unbroken && chain, blocked lines, the S3 line).
 *   Part C: the deadlock run end to end (ready export, one more commit, back to draft with the push, ready export again).
 * Every case reports its own line; a missing kind or field fails its assertion and never stops the file.
 */
import { cpSync, rmSync, existsSync, readFileSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { analyzeCommand, type HookAction } from '../src/pr/hook-commands.js';
import { splitSegments } from '../src/pr/gate-hook.js';
import { hookDecision } from '../src/pr/gate.js';
import { runExport } from '../src/pr/export.js';
import { readPacket, writePacket } from '../src/pr/packet-store.js';
import { diffHash } from '../src/pr/diff-hash.js';
import { makeGoodPacketCopy, withRefs, type GoodPacket } from './fixtures/pr-fixture.js';
import { gitc, commitAll } from './fixtures/pr-git.js';

const KG_WORK = JSON.stringify({ artifacts: { '.claude/skills/kg-work/SKILL.md': 'abc123abc123' } });

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const act = (cmd: string): HookAction | undefined => analyzeCommand(cmd).actions[0];
const show = (cmd: string): string => JSON.stringify(analyzeCommand(cmd));

/** The recorded change address (github.com/acme/app) must belong to the repository: name it as the remote, keep pushing to the scratch one. */
function pointAtHost(g: GoodPacket): void {
  gitc(g.root, 'remote', 'set-url', 'origin', 'https://github.com/acme/app.git');
  gitc(g.root, 'config', 'remote.origin.pushurl', g.repo.origin);
}

function partA(): void {
  console.error('\n📋 Part A: mark-draft recognition (R-1)');
  const md = (c: string, ref: string | null, branch: string | null): void => {
    const a = act(c);
    assert(a?.kind === 'mark-draft' && a.changeRef === ref && a.branch === branch, `${c}: mark-draft, changeRef=${ref}, branch=${branch}`, show(c));
  };
  md('gh pr ready --undo', null, null);
  md('gh pr ready --undo 84', '84', null);
  md("gh pr ready --undo '#84'", '84', null);
  md('gh pr ready 84 --undo', '84', null);
  md('gh pr ready --undo https://github.com/o/r/pull/84', 'https://github.com/o/r/pull/84', null);
  md('gh pr ready --undo fix/x', null, 'fix/x');
  md('glab mr update 84 --draft', '84', null);
  md('glab mr update !84 --draft', '84', null);
  md('glab mr update --draft', null, null);
  md('glab mr update 84 --draft=true', '84', null);
  assert(act('gh pr ready --undo=false 84')?.kind === 'ready', 'gh pr ready --undo=false 84 is a ready action', show('gh pr ready --undo=false 84'));
  assert(analyzeCommand('gh pr ready --undo --help').actions.length === 0, 'gh pr ready --undo --help gives no action', show('gh pr ready --undo --help'));
  assert(analyzeCommand('glab mr update 84 --description-file f').actions.length === 0, 'glab mr update without the draft flag is no action');
  assert(act('glab mr update 84 --ready')?.kind === 'ready', 'glab mr update --ready stays a ready action');
  const seps = splitSegments('a && b || c ; d | e & f\ng').map(s => (s as { sep?: string }).sep);
  assert(JSON.stringify(seps) === JSON.stringify(['', '&&', '||', ';', '|', '&', '']), 'splitSegments gives each segment its joining separator', JSON.stringify(seps));
}

async function partB(): Promise<void> {
  console.error('\n📋 Part B: the hook on a real packet (R-2 to R-5, E-1 to E-4)');
  const g = await makeGoodPacketCopy();
  const deps = { userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {} };
  const decide = (command: string, cwd = g.root) => hookDecision({ command, cwd, sessionId: '' }, deps);
  const ready = (): { at: string; diff_hash: string } => readPacket(g.dir).handed_over.ready;
  const activity = (): string => { try { return readFileSync(join(g.kgDir, 'activity.log'), 'utf-8'); } catch { return ''; } };
  const handOverReady = (): string => {
    const h = diffHash(g.root, 'origin', 'main').hash;
    const p = readPacket(g.dir);
    p.handed_over = { at: '2026-12-09T05:00:00Z', diff_hash: h, packet_hash: 'sha256:x', draft: false, ready: { at: '2026-12-09T05:00:00Z', diff_hash: h, packet_hash: 'sha256:x' } };
    p.change.url = 'https://github.com/acme/app/pull/84';
    writePacket(g.dir, p);
    return h;
  };
  const newCommit = (name: string): void => { writeFileSync(join(g.root, 'lib', `${name}.dart`), `void ${name}() {}\n`); commitAll(g.root, withRefs(name, g.beadRef)); };
  try {
    gitc(g.root, 'push', '-q', '-u', 'origin', g.branch);
    pointAtHost(g);
    const before = handOverReady();
    newCommit('fix_one');

    // R-5: the S3 line carries the draft route
    let r = await decide('git push');
    const s3 = r.lines.find(l => l.startsWith('S3 push:')) ?? '';
    assert(r.code === 2 && / \| fix: kg change evidence run/.test(s3) && s3.includes('; or, when a proof needs the pushed commit (CI): gh pr ready --undo 84 && git push (when the host answers'), 'R-5: the S3 line ends with the draft route for the recorded number', r.lines.join('\n'));
    assert(s3.split('\n').length === 1, 'R-5: the S3 line is one line');
    const p0 = readPacket(g.dir); p0.change.url = 'https://gitlab.example/acme/app/-/merge_requests/9'; writePacket(g.dir, p0);
    r = await decide('git push');
    assert((r.lines.find(l => l.startsWith('S3 push:')) ?? '').includes('glab mr update 9 --draft && git push (when the host answers'), 'R-5: a GitLab address gives the glab form', r.lines.join('\n'));
    p0.change.url = ''; writePacket(g.dir, p0);
    r = await decide('git push');
    assert((r.lines.find(l => l.startsWith('S3 push:')) ?? '').includes('gh pr ready --undo <n> && git push (when the host answers'), 'R-5: no recorded change gives the literal <n>', r.lines.join('\n'));
    p0.change.url = 'https://github.com/acme/app/pull/84'; writePacket(g.dir, p0);

    // R-3: the pushes that stay judged
    for (const c of ['gh pr ready --undo 84 ; git push', 'gh pr ready --undo 84 || git push', 'gh pr ready --undo 84 | git push', 'gh pr ready --undo 84 & git push', 'gh pr ready --undo 84 && (git push)', 'git push && gh pr ready --undo 84', 'true || gh pr ready --undo 84 && git push', 'true | gh pr ready --undo 84 && git push', 'gh pr ready --undo 84 -R other/repo && git push', 'gh pr ready --undo 84\ngit push']) {
      r = await decide(c);
      assert(r.code === 2 && r.lines.some(l => l.startsWith('S3 push:')), `R-3: ${JSON.stringify(c)} is judged by S3`, `${r.code} ${r.lines.join('\n')}`);
      assert(ready().at !== '' && ready().diff_hash === before, `R-4: ${JSON.stringify(c)} left the ready record as it was`);
    }
    // R-2, R-3: the unbroken && chain
    r = await decide('gh pr ready --undo 84 && git push');
    assert(r.code === 0 && r.lines.length === 1 && r.lines[0] === 'kg-pr-gate: bulk-export is back to draft: its ready hand-over is withdrawn', 'R-2: one line and exit 0', `${r.code} ${r.lines.join('\n')}`);
    const w = readPacket(g.dir).handed_over;
    assert(w.ready.at === '' && w.ready.diff_hash === '' && w.ready.packet_hash === '' && w.draft === true && w.at === '2026-12-09T05:00:00Z' && w.diff_hash === before, 'R-2: ready is empty, draft is true, the rest stays', JSON.stringify(w));
    const log = activity().split('\n').filter(l => l.includes('"event":"pr_ready_withdrawn"'));
    assert(log.length === 1 && log[0].includes('bulk-export') && log[0].includes('gh pr ready --undo 84 && git push'.split(' && ')[0]), 'R-2: one pr_ready_withdrawn activity line with the packet id and the command', log.join('\n'));
    r = await decide('gh pr ready --undo 84');
    assert(r.code === 0 && r.lines.length === 0, 'R-4: a packet with no ready record: nothing printed', r.lines.join('\n'));
    const packetBefore = JSON.stringify(readPacket(g.dir).handed_over); const logBefore = activity();
    await decide('gh pr ready --undo 84');
    assert(JSON.stringify(readPacket(g.dir).handed_over) === packetBefore && activity() === logBefore, 'R-4: and nothing changed (packet and activity log as before)');

    // R-2 with no number named, from a subfolder (E-1: the folder the command acts on)
    handOverReady(); newCommit('fix_two');
    r = await decide('gh pr ready --undo && git push', join(g.root, 'lib'));
    assert(r.code === 0 && r.lines.length === 1 && ready().at === '', 'E-1: no change named: the packet of the folder it acts on', `${r.code} ${r.lines.join('\n')} ${ready().at}`);

    // R-4: a blocked line changes nothing
    handOverReady(); newCommit('fix_three');
    r = await decide('gh pr ready --undo 84 && git push && gh pr create --title x');
    assert(readPacket(g.dir).handed_over.ready.at !== '', 'R-4: a line with another blocked action leaves the ready record', `${r.code} ${r.lines.join('\n')}`);
    // R-3: a push of another branch that has its own ready record stays judged
    gitc(g.root, 'branch', 'other');
    r = await decide('gh pr ready --undo 84 && git push origin HEAD:feat/other-branch');
    assert(r.code === 0, 'R-3: a push of a branch with no packet passes as before', `${r.code} ${r.lines.join('\n')}`);

    // R-3: a mark-draft after `;` still frees the push (it runs whatever the earlier command did)
    handOverReady();
    r = await decide('true ; gh pr ready --undo 84 && git push');
    assert(r.code === 0 && ready().at === '', 'R-3: a mark-draft after ; frees the && push', `${r.code} ${r.lines.join('\n')}`);
    // R-3: a push of another branch that has its own ready record stays judged
    handOverReady(); newCommit('fix_four');
    const otherDir = join(dirname(g.dir), 'other');
    cpSync(g.dir, otherDir, { recursive: true });
    const other = readPacket(otherDir); other.id = 'other'; other.branch = 'feat/other'; other.change.url = 'https://github.com/acme/app/pull/85';
    other.handed_over.ready = { at: '2026-12-09T05:00:00Z', diff_hash: 'sha256:stale', packet_hash: 'sha256:x' }; writePacket(otherDir, other);
    r = await decide('gh pr ready --undo 84 && git push origin HEAD:feat/other');
    assert(r.code === 2 && r.lines.some(l => l.startsWith('S3 push: feat/other')), 'R-3: a push of another branch with its own ready record is judged by S3', `${r.code} ${r.lines.join('\n')}`);
    assert(readPacket(g.dir).handed_over.ready.at !== '', 'R-4: and the blocked line left the first packet ready');
    rmSync(otherDir, { recursive: true, force: true });

    // E-3: a mark-draft here and a push into another KG project in one line: nothing is dropped while that project blocks
    const b = await makeGoodPacketCopy();
    try {
      writeFileSync(join(g.kgDir, 'installed.json'), KG_WORK); writeFileSync(join(b.kgDir, 'installed.json'), KG_WORK);
      gitc(b.root, 'push', '-q', '-u', 'origin', b.branch);
      const hb = diffHash(b.root, 'origin', 'main').hash;
      const pb = readPacket(b.dir); pb.handed_over.ready = { at: '2026-12-09T05:00:00Z', diff_hash: hb, packet_hash: 'sha256:x' }; writePacket(b.dir, pb);
      writeFileSync(join(b.root, 'lib', 'b_more.dart'), 'void bm() {}\n'); commitAll(b.root, withRefs('b more', b.beadRef));
      handOverReady();
      r = await decide(`gh pr ready --undo 84 && git -C ${b.root} push`);
      assert(r.code === 2 && r.lines.some(l => l.startsWith('S3 push:')) && ready().at !== '', 'E-3: the other project blocks: this project keeps its ready record', `${r.code} ${r.lines.join('\n')}`);
      const pb2 = readPacket(b.dir); pb2.handed_over.ready.diff_hash = diffHash(b.root, 'origin', 'main').hash; writePacket(b.dir, pb2);
      r = await decide(`gh pr ready --undo 84 && git -C ${b.root} push`);
      assert(r.code === 0 && ready().at === '', 'E-3: nothing blocks: this project drops its ready record', `${r.code} ${r.lines.join('\n')}`);
    } finally { b.cleanup(); }

    // E-4: the bypass records the skip and does not drop the record
    handOverReady();
    r = await decide('KG_PR_GATE_SKIP="test" gh pr ready --undo 84 && git push');
    assert(r.code === 0 && ready().at !== '', 'E-4: KG_PR_GATE_SKIP: bypass recorded, ready record kept', `${r.code} ${r.lines.join('\n')}`);
    const pb = readPacket(g.dir); pb.gate_bypass = []; writePacket(g.dir, pb);

    // E-2: two packets claim the change number
    handOverReady();
    const twinDir = join(dirname(g.dir), 'twin');
    cpSync(g.dir, twinDir, { recursive: true });
    const twin = readPacket(twinDir); twin.id = 'twin'; twin.branch = 'feat/twin'; writePacket(twinDir, twin);
    r = await decide('gh pr ready --undo 84');
    assert(r.code === 0 && ready().at !== '' && r.lines.length === 1 && r.lines[0].startsWith('kg-pr-gate: not gated: change 84 is recorded by packets') && r.lines[0].endsWith('no ready record dropped'), 'E-2: a tie: no withdrawal, no block, one line', `${r.code} ${r.lines.join('\n')}`);
    assert(existsSync(twinDir), 'E-2: fixture twin present');
  } finally { g.cleanup(); }

  // R-4: kg change export --draft after a ready export leaves the ready record
  const h = await makeGoodPacketCopy();
  try {
    gitc(h.root, 'push', '-q', '-u', 'origin', h.branch);
    const hd = { userFile: join(h.home, '.knowledge-graph', 'knowledge.json'), env: {} };
    const a = await runExport({ root: h.root, draft: false, sessionId: '', ...hd });
    // BR-3: an export never writes the ready record; the hook does when it lets a mark-ready through. Here it is written as the hook would.
    assert(readPacket(h.dir).handed_over.ready.at === '', 'BR-3: a ready export leaves handed_over.ready empty');
    const hp = readPacket(h.dir); hp.handed_over.ready = { at: '2026-12-09T05:00:00Z', diff_hash: hp.handed_over.diff_hash, packet_hash: hp.handed_over.packet_hash }; writePacket(h.dir, hp);
    const atReady = readPacket(h.dir).handed_over.ready.at;
    const b = await runExport({ root: h.root, draft: true, sessionId: '', ...hd });
    assert(a.exitCode === 0 && b.exitCode === 0 && atReady !== '' && readPacket(h.dir).handed_over.ready.at === atReady, 'R-4: export --draft keeps handed_over.ready', `${a.exitCode} ${b.exitCode}`);
    writeFileSync(join(h.root, 'lib', 'after_draft.dart'), 'void afterDraft() {}\n'); commitAll(h.root, withRefs('after draft', h.beadRef));
    const blockedPush = await hookDecision({ command: 'git push', cwd: h.root, sessionId: '' }, hd);
    assert(blockedPush.code === 2 && blockedPush.lines.some(l => l.startsWith('S3 push:')), 'R-4: after export --draft a later diff-changing push is still blocked by S3', `${blockedPush.code} ${blockedPush.lines.join('\n')}`);
    const unknown = await hookDecision({ command: 'gh pr ready --undo 999 && git push', cwd: h.root, sessionId: '' }, hd);
    assert(unknown.lines.every(l => !l.includes('back to draft')) && readPacket(h.dir).handed_over.ready.at === atReady, 'R-4: a mark-draft naming a number no packet recorded prints no withdrawal and changes nothing', unknown.lines.join('\n'));
  } finally { h.cleanup(); }
}

async function partC(): Promise<void> {
  console.error('\n📋 Part C: the deadlock run (R-10)');
  const g = await makeGoodPacketCopy();
  const deps = { userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {} };
  const decide = (command: string) => hookDecision({ command, cwd: g.root, sessionId: '' }, deps);
  const reprove = async (x: GoodPacket) => { await x.capture(['EV-1', 'EV-3'], ['make', 'gate', 'TEST=test/export_test.dart']); await x.capture(['EV-2', 'EV-4', 'EV-5'], ['make', 'gate']); await x.resync(); };
  try {
    gitc(g.root, 'push', '-q', '-u', 'origin', g.branch);
    pointAtHost(g);
    const e1 = await runExport({ root: g.root, draft: false, sessionId: '', ...deps });
    assert(e1.exitCode === 0 && readPacket(g.dir).handed_over.draft === false, 'the first ready export passes', `${e1.exitCode} ${e1.lines.join('\n')}`);
    const p = readPacket(g.dir); p.change.url = 'https://github.com/acme/app/pull/84'; writePacket(g.dir, p);
    writeFileSync(join(g.root, 'lib', 'ci-fix.dart'), 'void ciFix() {}\n'); commitAll(g.root, withRefs('ci fix', g.beadRef));
    const r = await decide('gh pr ready --undo 84 && git push');
    assert(r.code === 0, 'the push with the back-to-draft command passes the hook', `${r.code} ${r.lines.join('\n')}`);
    await reprove(g);
    const e2 = await runExport({ root: g.root, draft: false, sessionId: '', ...deps });
    const after = readPacket(g.dir);
    assert(e2.exitCode === 0 && after.handed_over.ready.at === '', 'BR-3: the new ready export passes and leaves the ready record to the hook', `${e2.exitCode} ${e2.lines.join('\n')}`);
    gitc(g.root, 'push', '-q'); // S2: the commits the change shows are pushed before it is marked ready
    const mr = await decide('gh pr ready 84');
    assert(mr.code === 0 && readPacket(g.dir).handed_over.ready.at !== '', 'BR-3: gh pr ready through the hook writes the ready record', `${mr.code} ${mr.lines.join('\n')}`);
    assert((after.gate_bypass ?? []).length === 0, 'no gate skip is recorded in the packet', JSON.stringify(after.gate_bypass));
  } finally { g.cleanup(); }
}

partA();
await partB();
await partC();
console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
