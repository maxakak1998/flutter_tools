#!/usr/bin/env npx tsx
/**
 * Client side of the close gate (Epic knowle-n53hs7h, T-3.3): before issue_close / issue_update to closed on a
 * non-step bead, the client looks for a packet of the bead on this machine and runs the complete lint.
 *   Part A: closeParams on a lint-clean packet, a broken one, no packet, a step ref.
 *   Part B: a raw daemon RPC with neither the flag nor a reason is refused (needs `npm run build`).
 * Usage: npx tsx scripts/close-gate-test.ts [A|B|C|D|E]
 */
import { join } from 'path';
import { readFileSync, writeFileSync } from 'fs';
import { makeGoodPacket, makePrProject } from './fixtures/pr-fixture.js';
import { gitc } from './fixtures/pr-git.js';
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { startTempDaemon } from './fixtures/pr-daemon.js';
import { closeParams } from '../src/close-gate.js';
import { diffHash } from '../src/pr/diff-hash.js';
import { readPacket, writePacket } from '../src/pr/packet-store.js';
import { hasRule } from './fixtures/rule-id.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const refused = async (p: Promise<unknown>): Promise<string> => { try { await p; return ''; } catch (e) { return (e as Error).message; } };

async function partA(): Promise<void> {
  console.error('\n📋 Part A: closeParams (T-3.3)');
  const g = await makeGoodPacket();
  try {
    gitc(g.root, 'config', 'user.name', 'Ann Lee');
    const userFile = join(g.home, '.knowledge-graph', 'knowledge.json');
    const o = { userFile, env: {} as NodeJS.ProcessEnv };
    const project = g.project();

    let p = await closeParams(project, { issue_ref: g.beadRef }, o);
    assert(p.packet_lint_passed === true && p.packet_id === g.id && p.closed_by === 'Ann Lee' && !('no_packet_reason' in p), 'a lint-clean packet: the flag, its id and the git user name are sent', JSON.stringify(p));
    p = await closeParams(project, { issue_ref: g.beadRef, no_packet_reason: 'ignored when a packet passes', packet_lint_passed: false, closed_by: 'Mallory', packet_id: 'fake' }, o);
    assert(p.packet_lint_passed === true && p.closed_by === 'Ann Lee' && p.packet_id === g.id, 'internal fields given by the caller are overwritten, never trusted');

    const todo = join(g.dir, 'TODO.md');
    const text = readFileSync(todo, 'utf-8');
    writeFileSync(todo, text.replace('- [x] [T-4.1]', '- [ ] [T-4.1]'));
    const m = await refused(closeParams(project, { issue_ref: g.beadRef, no_packet_reason: 'trying to skip' }, o));
    assert(m.startsWith(`Cannot close ${g.beadRef}: packet ${g.id} fails the complete lint`) && hasRule(m, 'E5'), 'a failing packet refuses the close, a reason does not bypass it', m);
    writeFileSync(todo, text);

    const other = await refused(closeParams(project, { issue_ref: 'upcozm-nopacket' }, o));
    assert(other.includes('no packet') && other.includes('no_packet_reason') && other.includes('machine'), 'E-4: no packet here, no reason: refused, naming the machine and the reason', other);
    p = await closeParams(project, { issue_ref: 'upcozm-nopacket', no_packet_reason: 'the developer left' }, o);
    assert(p.no_packet_reason === 'the developer left' && p.closed_by === 'Ann Lee' && !p.packet_lint_passed, 'no packet here, a reason: it is sent with the name');
    p = await closeParams(project, { issue_ref: 'upcozm-a/pkt/T-1.1' }, o);
    assert(!('packet_lint_passed' in p) && !('closed_by' in p), 'a step ref passes through untouched (the daemon refuses it)');
    p = await closeParams(project, { issue_ref: g.beadRef, status: 'open' }, o, 'issue_update');
    assert(!('packet_lint_passed' in p), 'issue_update to a status other than closed is not gated');
  } finally { g.cleanup(); }
}

async function partB(): Promise<void> {
  console.error('\n📋 Part B: a raw daemon RPC (E-4)');
  const fx = makePrProject({ prefix: 'kg-close-gate-' });
  const d = await startTempDaemon(fx.root);
  try {
    const ref = (await d.rpc('issue_create', { title: 'Close me' }) as { issue_ref: string }).issue_ref;
    const m = await refused(d.rpc('issue_close', { issue_ref: ref }));
    assert(m.includes('no proof') && m.includes('no_packet_reason'), 'issue_close over raw RPC with neither the flag nor a reason is refused', m);
    const r = await d.rpc('issue_close', { issue_ref: ref, no_packet_reason: 'typo fix, no packet' }) as { status: string };
    assert(r.status === 'closed', 'with a reason it closes');
    const shown = await d.rpc('issue_show', { issue_ref: ref }) as { content?: string; tags?: string[] };
    assert(JSON.stringify(shown).includes('without a packet: typo fix, no packet'), 'the bead text carries the close line', JSON.stringify(shown).slice(0, 300));
  } finally { await d.stop(); fx.cleanup(); }
}

async function partC(): Promise<void> {
  console.error('\n📋 Part C: the close gate lints where the packet branch is checked out (R-10, BR-6, E-8)');
  const g = await makeGoodPacket();
  const wt = join(realpathSync(mkdtempSync(join(tmpdir(), 'kg-close-wt-'))), 'wt');
  try {
    gitc(g.root, 'config', 'user.name', 'Ann Lee');
    const o = { userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {} as NodeJS.ProcessEnv };
    // the MCP client's checkout is main; the packet branch lives in a linked worktree
    gitc(g.root, 'checkout', '-q', 'main');
    gitc(g.root, 'worktree', 'add', '-q', wt, g.branch);
    const project = g.project();
    const viaMain = await closeParams(project, { issue_ref: g.beadRef }, o);
    assert(viaMain.packet_lint_passed === true && viaMain.packet_id === g.id && viaMain.closed_by === 'Ann Lee', 'R-10: from main, the packet passes in the worktree that has its branch (main has an empty change)', JSON.stringify(viaMain));
    // a failure in the worktree is still a failure: the worktree's change is what is judged
    const todo = join(g.dir, 'TODO.md');
    const text = readFileSync(todo, 'utf-8');
    writeFileSync(todo, text.replace('- [x] [T-4.1]', '- [ ] [T-4.1]'));
    const bad = await refused(closeParams(project, { issue_ref: g.beadRef }, o));
    assert(bad.startsWith(`Cannot close ${g.beadRef}: packet ${g.id} fails the complete lint`) && !hasRule(bad, 'X0'), 'R-10: a packet failing in its worktree refuses the close, and not for main\'s empty change', bad);
    writeFileSync(todo, text);
    // the branch is checked out nowhere
    gitc(g.root, 'worktree', 'remove', '--force', wt);
    const none = await refused(closeParams(project, { issue_ref: g.beadRef, no_packet_reason: 'does not bypass' }, o));
    assert(none.includes(`Cannot close ${g.beadRef}`) && none.includes(g.branch) && none.includes('checked out') && !hasRule(none, 'X0'), 'E-8: with the branch checked out nowhere the close is refused naming the branch, never judged on main', none);
    // the current checkout is on the branch: it is the folder (the older behaviour)
    gitc(g.root, 'checkout', '-q', g.branch);
    const here = await closeParams(project, { issue_ref: g.beadRef }, o);
    assert(here.packet_lint_passed === true, 'R-10: the current checkout on the packet branch is linted as before');
  } finally {
    try { gitc(g.root, 'worktree', 'remove', '--force', wt); } catch { /* already gone */ }
    if (existsSync(join(wt, '..'))) rmSync(join(wt, '..'), { recursive: true, force: true });
    g.cleanup();
  }
}

async function partD(): Promise<void> {
  console.error('\n📋 Part D: a bead closes after its merge (R-1, R-2, E-1, E-2, E-3)');
  const handOver = (g: Awaited<ReturnType<typeof makeGoodPacket>>, hash: string): void => {
    const p = readPacket(g.dir);
    p.handed_over = { head: gitc(g.root, 'rev-parse', g.branch).trim(), at: '2026-12-16T00:00:00Z', diff_hash: hash, packet_hash: 'sha256:x', draft: false, ready: { at: '', diff_hash: '', packet_hash: '' } };
    writePacket(g.dir, p);
  };
  const mergeIntoMain = (g: Awaited<ReturnType<typeof makeGoodPacket>>): void => {
    gitc(g.root, 'checkout', '-q', 'main');
    gitc(g.root, 'merge', '-q', '--no-ff', '-m', 'Merge pull request', g.branch);
  };
  // R-1: handed over at H, merged, closed from main (the branch is checked out nowhere)
  {
    const g = await makeGoodPacket();
    try {
      gitc(g.root, 'config', 'user.name', 'Ann Lee');
      const o = { userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {} as NodeJS.ProcessEnv };
      const handed = diffHash(g.root, 'origin', 'main').hash;
      handOver(g, handed);
      mergeIntoMain(g);
      const p = await closeParams(g.project(), { issue_ref: g.beadRef }, o);
      assert(p.packet_lint_passed === true && p.packet_id === g.id, 'R-1: a handed-over packet whose branch is merged closes from main', JSON.stringify(p));
      // E-2: the hand-over records another change than the proofs were captured for
      handOver(g, 'sha256:' + 'ab'.repeat(32));
      const m = await refused(closeParams(g.project(), { issue_ref: g.beadRef }, o));
      assert(hasRule(m, 'E2') && !hasRule(m, 'X0'), 'E-2: proofs for another change than the handed-over one still fail E2', m);
    } finally { g.cleanup(); }
  }
  // R-1: the branch is deleted after the merge (auto-delete, git branch -d): merged is judged from the handed-over commit
  {
    const g = await makeGoodPacket();
    try {
      gitc(g.root, 'config', 'user.name', 'Ann Lee');
      const o = { userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {} as NodeJS.ProcessEnv };
      handOver(g, diffHash(g.root, 'origin', 'main').hash);
      mergeIntoMain(g);
      gitc(g.root, 'branch', '-d', g.branch);
      const p = await closeParams(g.project(), { issue_ref: g.beadRef }, o);
      assert(p.packet_lint_passed === true && p.packet_id === g.id, 'R-1: the branch deleted after the merge still closes (judged from the handed-over commit)', JSON.stringify(p));
    } finally { g.cleanup(); }
  }
  // R-2: never handed over -> X0 and E2 as today
  {
    const g = await makeGoodPacket();
    try {
      const o = { userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {} as NodeJS.ProcessEnv };
      mergeIntoMain(g);
      const m = await refused(closeParams(g.project(), { issue_ref: g.beadRef }, o));
      assert(hasRule(m, 'X0'), 'R-2: a merged packet never handed over is still refused (X0)', m);
    } finally { g.cleanup(); }
  }
  // E-3: handed over, NOT merged, checked out nowhere -> refused naming the branch
  {
    const g = await makeGoodPacket();
    try {
      const o = { userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {} as NodeJS.ProcessEnv };
      handOver(g, diffHash(g.root, 'origin', 'main').hash);
      gitc(g.root, 'checkout', '-q', 'main');
      const m = await refused(closeParams(g.project(), { issue_ref: g.beadRef }, o));
      assert(m.includes(g.branch) && m.includes('checked out') && !hasRule(m, 'X0'), 'E-3: an unmerged branch checked out nowhere is refused naming the branch', m);
    } finally { g.cleanup(); }
  }
  // E-1: a squash-merged branch is not an ancestor of main: judged as before, in the folder that has the branch
  {
    const g = await makeGoodPacket();
    try {
      gitc(g.root, 'config', 'user.name', 'Ann Lee');
      const o = { userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {} as NodeJS.ProcessEnv };
      handOver(g, diffHash(g.root, 'origin', 'main').hash);
      gitc(g.root, 'checkout', '-q', 'main');
      gitc(g.root, 'merge', '-q', '--squash', g.branch);
      gitc(g.root, 'commit', '-q', '-m', 'squash');
      gitc(g.root, 'checkout', '-q', g.branch);
      const p = await closeParams(g.project(), { issue_ref: g.beadRef }, o);
      assert(p.packet_lint_passed === true, 'E-1: a squash-merged branch still checked out is judged in its folder as before', JSON.stringify(p));
    } finally { g.cleanup(); }
  }
}

async function partE(): Promise<void> {
  console.error('\n📋 Part E: merged_change, the address of work merged in another repository (T-1.1, E-1..E-9)');
  const fx = makePrProject({ prefix: 'kg-close-mc-' });
  try {
    gitc(fx.root, 'config', 'user.name', 'Ann Lee');
    const o = { userFile: join(fx.home, '.knowledge-graph', 'knowledge.json'), env: {} as NodeJS.ProcessEnv };
    const project = fx.project();
    const setRemote = (url: string): void => { gitc(fx.root, 'remote', 'set-url', 'origin', url); };
    const GL = 'https://gitlab.com/acme/apps/upcoz/-/merge_requests/166';
    const close = (mc: unknown, extra: Record<string, unknown> = {}, tool: 'issue_close' | 'issue_update' = 'issue_close') =>
      closeParams(project, { issue_ref: 'upcozm-elsewhere', ...(tool === 'issue_update' ? { status: 'closed' } : {}), merged_change: mc, ...extra }, o, tool);

    const okc = async (...a: Parameters<typeof close>): Promise<Record<string, unknown>> => { try { return await close(...a); } catch (e) { return { refused: (e as Error).message }; } };
    setRemote('git@github.com:o/kg.git');
    let p = await okc(GL);
    assert(p.merged_change === GL && p.closed_by === 'Ann Lee' && !p.packet_lint_passed && !p.no_packet_reason, 'E-1: a GitLab address, no packet here: sent with the name', JSON.stringify(p));
    p = await okc('https://github.com/other/app/pull/7');
    assert(p.merged_change === 'https://github.com/other/app/pull/7', 'E-2: a GitHub address of another repository is sent', JSON.stringify(p));

    for (const [raw, want] of [
      ['https://github.com/other/app/pull/12/files', 'https://github.com/other/app/pull/12'],
      ['https://github.com/other/app/pull/12/', 'https://github.com/other/app/pull/12'],
      ['https://github.com/other/app/pull/12?x=1', 'https://github.com/other/app/pull/12'],
      ['https://github.com/other/app/pull/12#c', 'https://github.com/other/app/pull/12'],
      ['https://u:p@github.com/other/app/pull/12', 'https://github.com/other/app/pull/12'],
      ['http://github.com/other/app/pull/12', 'http://github.com/other/app/pull/12'],
      [`${GL}/diffs`, GL],
    ] as const) {
      p = await okc(raw);
      assert(p.merged_change === want, `E-3: ${raw} is stored as ${want}`, JSON.stringify(p));
    }
    for (const bad of ['https://github.com/other/app/issues/12', 'https://github.com/other/app/commit/abc', 'https://github.com/other/pull/12', 'https://github.com/other/app/pull/abc', '12', 'not a url', 'https://github.com/a/b/c/pull/12']) {
      const m = await refused(close(bad));
      assert(m.includes('/pull/<n>') && m.includes('/-/merge_requests/<n>') , `E-4: ${bad} is refused with the two forms`, m);
    }

    setRemote('git@github.com:Acme/KG.git');
    let m = await refused(close('https://github.com/acme/kg/pull/12'));
    assert(m.includes("this repository's") && m.includes('kg change new') && m.includes('complete'), "E-5: an address of this repository (SSH remote, other case) is refused naming kg pr new and the complete check", m);
    setRemote('https://github.com/Acme/KG.git/');
    m = await refused(close('https://github.com/acme/kg/pull/12'));
    assert(m.includes("this repository's"), 'E-5: the same with an HTTPS remote ending in .git and a slash', m);
    setRemote('git@gitlab.com:Acme/Apps/Upcoz.git');
    m = await refused(close(GL));
    assert(m.includes("this repository's"), 'E-5: a GitLab remote refuses the address of its own merge request (group path)', m);

    gitc(fx.root, 'remote', 'remove', 'origin');
    p = await okc('https://github.com/acme/kg/pull/12');
    assert(p.merged_change === 'https://github.com/acme/kg/pull/12', 'E-6: no remote at all: the check is skipped', JSON.stringify(p));
    gitc(fx.root, 'remote', 'add', 'origin', 'git@github.com:Acme/KG.git');
    const sharedPath = join(fx.kgDir, 'settings.json');
    const sharedText = readFileSync(sharedPath, 'utf-8');
    const sharedObj = JSON.parse(sharedText);
    sharedObj.pr.remote = 'upstream';
    writeFileSync(sharedPath, JSON.stringify(sharedObj));
    p = await okc('https://github.com/acme/kg/pull/12');
    assert(p.merged_change === 'https://github.com/acme/kg/pull/12', 'E-6: pr.remote names a remote that does not exist: the check is skipped', JSON.stringify(p));
    writeFileSync(sharedPath, sharedText);

    setRemote('git@github.com:o/kg.git');
    m = await refused(close(GL, { no_packet_reason: 'the developer left' }));
    assert(m.includes('merged_change') && m.includes('no_packet_reason'), 'E-7: both fields: refused naming both', m);
    p = await okc(GL, { no_packet_reason: '   ' });
    assert(p.merged_change === GL, 'an empty reason counts as absent: the address close goes on', JSON.stringify(p));
    p = await okc('  ', { no_packet_reason: 'the developer left' });
    assert(p.no_packet_reason === 'the developer left' && !p.merged_change, 'a blank merged_change counts as absent: a reason close', JSON.stringify(p));

    p = await okc(GL, {}, 'issue_update');
    assert(p.merged_change === GL && p.closed_by === 'Ann Lee', 'E-9: issue_update to closed carries the address like issue_close', JSON.stringify(p));
    p = await closeParams(project, { issue_ref: 'upcozm-elsewhere', status: 'in_progress', merged_change: GL }, o, 'issue_update');
    assert(!('closed_by' in p) && !('packet_lint_passed' in p), 'E-9: issue_update that does not close is not gated');
  } finally { fx.cleanup(); }

  // E-8: a packet of the bead here decides, the address is dropped
  const g = await makeGoodPacket();
  try {
    gitc(g.root, 'config', 'user.name', 'Ann Lee');
    const o = { userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {} as NodeJS.ProcessEnv };
    const project = g.project();
    const GH = 'https://github.com/other/app/pull/7';
    for (const mc of [GH, 'https://github.com/other/app/issues/12', 'https://github.com/acme/own/pull/1']) {
      const p = await closeParams(project, { issue_ref: g.beadRef, merged_change: mc }, o);
      assert(p.packet_lint_passed === true && p.packet_id === g.id && !('merged_change' in p), `E-8: a passing packet here and ${mc}: a packet close, the address dropped`, JSON.stringify(p));
    }
    let m = await refused(closeParams(project, { issue_ref: g.beadRef, merged_change: GH, no_packet_reason: 'x' }, o));
    assert(m.includes('merged_change') && m.includes('no_packet_reason'), 'both fields, packet here passing: refused first (BR-4 narrowing)', m);
    const todo = join(g.dir, 'TODO.md');
    const text = readFileSync(todo, 'utf-8');
    writeFileSync(todo, text.replace('- [x] [T-4.1]', '- [ ] [T-4.1]'));
    m = await refused(closeParams(project, { issue_ref: g.beadRef, merged_change: GH }, o));
    assert(m.startsWith(`Cannot close ${g.beadRef}: packet ${g.id} fails the complete lint`), 'E-8: a failing packet plus a valid address: refused with the lint line', m);
    writeFileSync(todo, text);
  } finally { g.cleanup(); }
}

const part = process.argv[2]?.toUpperCase();
if (!part || part === 'A') await partA();
if (!part || part === 'B') await partB();
if (!part || part === 'C') await partC();
if (!part || part === 'D') await partD();
if (!part || part === 'E') await partE();
console.error(`\n${failed ? '❌' : '✅'} close-gate-test: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
