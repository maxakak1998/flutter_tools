#!/usr/bin/env npx tsx
/**
 * Client side of the close gate (Epic knowle-n53hs7h, T-3.3): before issue_close / issue_update to closed on a
 * non-step bead, the client looks for a packet of the bead on this machine and runs the complete lint.
 *   Part A: closeParams on a lint-clean packet, a broken one, no packet, a step ref.
 *   Part B: a raw daemon RPC with neither the flag nor a reason is refused (needs `npm run build`).
 * Usage: npx tsx scripts/close-gate-test.ts [A|B|C|D|E|F|G|H]
 */
import { join } from 'path';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { makeGoodPacket, makePrProject } from './fixtures/pr-fixture.js';
import { gitc } from './fixtures/pr-git.js';
import { existsSync, realpathSync, rmSync } from 'fs';
import { startTempDaemon } from './fixtures/pr-daemon.js';
import { closeParams } from '../src/close-gate.js';
import { diffHash } from '../src/pr/diff-hash.js';
import { readPacket, writePacket } from '../src/pr/packet-store.js';
import { hasRule } from './fixtures/rule-id.js';
import { personFile, recordPersonPrompt } from '../src/pr/person-prompt.js';
import { briefsFromSync } from '../src/links/bead-links.js';
import { tempDir } from './fixtures/test-cleanup.js';

// Sandboxed person records (Epic knowle-z2lrhvq): a close without proof needs the person's consent, so the cases that
// close with `no_packet_reason` first give session `cg-sess` the person's words.
const sandbox = tempDir('kg-close-gate-sb-');
const consentEnv = { TMPDIR: join(sandbox, 'tmp') } as NodeJS.ProcessEnv;
process.env.KG_SESSIONS_DIR = join(sandbox, 'sessions');
for (const ref of ['upcozm-nopacket', 'upcozm-elsewhere']) recordPersonPrompt('cg-sess', `close ${ref}`, new Date(), consentEnv);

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
    const o = { userFile, env: consentEnv, sessionId: 'cg-sess' };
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
  const wt = join(realpathSync(tempDir('kg-close-wt-')), 'wt');
  try {
    gitc(g.root, 'config', 'user.name', 'Ann Lee');
    const o = { userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: consentEnv, sessionId: 'cg-sess' };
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
      const o = { userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: consentEnv, sessionId: 'cg-sess' };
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
      const o = { userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: consentEnv, sessionId: 'cg-sess' };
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
      const o = { userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: consentEnv, sessionId: 'cg-sess' };
      mergeIntoMain(g);
      const m = await refused(closeParams(g.project(), { issue_ref: g.beadRef }, o));
      assert(hasRule(m, 'X0'), 'R-2: a merged packet never handed over is still refused (X0)', m);
    } finally { g.cleanup(); }
  }
  // E-3: handed over, NOT merged, checked out nowhere -> refused naming the branch
  {
    const g = await makeGoodPacket();
    try {
      const o = { userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: consentEnv, sessionId: 'cg-sess' };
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
      const o = { userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: consentEnv, sessionId: 'cg-sess' };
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
    const o = { userFile: join(fx.home, '.knowledge-graph', 'knowledge.json'), env: consentEnv, sessionId: 'cg-sess' };
    const project = fx.project();
    const setRemote = (url: string): void => { gitc(fx.root, 'remote', 'set-url', 'origin', url); };
    const GL = 'https://gitlab.com/acme/apps/upcoz/-/merge_requests/166';
    const close = (mc: unknown, extra: Record<string, unknown> = {}, tool: 'issue_close' | 'issue_update' = 'issue_close') =>
      closeParams(project, { issue_ref: 'upcozm-elsewhere', ...(tool === 'issue_update' ? { status: 'closed' } : {}), merged_change: mc, ...extra }, o, tool);

    const okc = async (...a: Parameters<typeof close>): Promise<Record<string, unknown>> => { try { return await close(...a); } catch (e) { return { refused: (e as Error).message }; } };
    setRemote('git@github.com:o/kg.git');
    let p = await okc(GL);
    assert(p.merged_change === GL && p.closed_by === 'Ann Lee' && !p.packet_lint_passed && !p.no_packet_reason, 'E-1: a GitLab address, no packet here: sent with the name', JSON.stringify(p));
    p = await close(GL, { issue_ref: 'upcozm-noprompt' });
    assert(p.merged_change === GL && p.closed_by === 'Ann Lee' && !('person_asked_at' in p), 'R-6: a merged_change close with no recorded person prompt needs no consent: the address and closed_by, no person_asked_at', JSON.stringify(p));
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
    const o = { userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: consentEnv, sessionId: 'cg-sess' };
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

/** Part F (Epic knowle-z2lrhvq, R-12): the umbrella close at the client and at the daemon. */
async function partF(): Promise<void> {
  console.error('\n📋 Part F: the umbrella close (R-12, E-36 to E-46)');
  const { dirname } = await import('path');
  const { mkdirSync } = await import('fs');
  const fx = makePrProject({ prefix: 'kg-umbrella-' });
  try {
    gitc(fx.root, 'config', 'user.name', 'Ann Lee');
    const chunks = join(fx.kgDir, 'sync', 'chunks');
    mkdirSync(chunks, { recursive: true });
    const put = (ref: string, status: string, tags: string[] = [], blocked: string[] = [], content = 'T\n\nbody') =>
      writeFileSync(join(chunks, `${ref.replace(/\//g, '_')}.json`), JSON.stringify({ sync_id: `b-${ref}`, category: 'issue', summary: ref, content, tags, issue_ref: ref, issue_status: status, blocked_by: blocked, lifecycle: 'active' }));
    const done = (ref: string) => { put(ref, 'closed'); put(`${ref}/pkt/T-1.1`, 'closed', ['pr-step']); };
    done('knowle-aaaaaaa'); done('knowle-bbbbbbb');
    const U = 'knowle-umbrell';
    put(U, 'open', [], ['knowle-aaaaaaa', 'knowle-bbbbbbb', `${U}/pkt/T-1.1`]);
    put(`${U}/pkt/T-1.1`, 'closed', ['pr-step']);
    const project = fx.project();
    const o = (sessionId: string) => ({ env: consentEnv, sessionId, userFile: join(fx.home, '.knowledge-graph', 'knowledge.json') });
    const noConsent = `Cannot close ${U} without proof: none of the person's last 20 messages (30 minutes) names it | fix: end your message to the person with the line 'Close without proof: ${U}?' and close again after they answer yes; accepted forms: 'close umbrell' or 'đóng umbrell' alone (filler words: the, bead, and, và, đi, please), or only yes words (yes, có, ok, đồng ý) as the reply`;
    const say = (sid: string, text: string, minAgo = 1, more: Record<string, unknown> = {}) => {
      const at = new Date(Date.now() - minAgo * 60_000).toISOString();
      const f = personFile(sid, consentEnv);
      mkdirSync(dirname(f), { recursive: true });
      appendFileSync(f, `${JSON.stringify({ at, words: text, sha256: 'a'.repeat(64), urgent: false, ...more })}\n`);
      return at;
    };

    let m = await refused(closeParams(project, { issue_ref: U }, o('u-none')));
    assert(m === `${noConsent}\ncoverage path not used: no coverage review of ${U} | fix: kg change coverage review --umbrella ${U} --file <table> --commit <sha> --ci <capture>`, 'E-37: all children done and no consent: the no-consent line, then the coverage line (R-9)', m);
    m = await refused(closeParams(project, { issue_ref: U }, o('')));
    assert(m.startsWith(`Cannot close ${U} without proof: no session id`), 'E-41: all children done but no session id: the no-session line', m);
    const at = say('u-yes', 'có', 1, { q: { kind: 'close', words: ['umbrell'], fp: 'a'.repeat(16) }, reply: true });
    let p = await closeParams(project, { issue_ref: U }, o('u-yes'));
    assert(p.person_asked_at === at && JSON.stringify(p.umbrella_children) === JSON.stringify(['knowle-aaaaaaa', 'knowle-bbbbbbb']) && p.closed_by === 'Ann Lee' && !p.no_packet_reason, 'E-36: "có" to the question: the children (not the step ref), the record time and the name go to the daemon', JSON.stringify(p));
    p = await closeParams(project, { issue_ref: U, umbrella_children: ['knowle-fake000'], person_asked_at: '2000-01-01T00:00:00Z' }, o('u-yes'));
    assert(JSON.stringify(p.umbrella_children) === JSON.stringify(['knowle-aaaaaaa', 'knowle-bbbbbbb']) && p.person_asked_at === at, 'the caller cannot pass umbrella_children or person_asked_at');
    say('u-cmd', 'close umbrell', 29);
    p = await closeParams(project, { issue_ref: U }, o('u-cmd'));
    assert(Array.isArray(p.umbrella_children), 'E-46: a command 29 minutes old consents (the exact 30 minute limit is pinned in close-consent-test)');

    // E-39: issue_update that sets blocked_by and closes in one call: the list of the call
    p = await closeParams(project, { issue_ref: U, status: 'closed', blocked_by: ['knowle-bbbbbbb'] }, o('u-yes'), 'issue_update');
    assert(JSON.stringify(p.umbrella_children) === JSON.stringify(['knowle-bbbbbbb']), 'E-39: issue_update with blocked_by: the children are the list of the call', JSON.stringify(p));

    // E-37: a child closed with no_packet_reason, an open child, a missing child
    put('knowle-np00000', 'closed', ['closed-no-packet'], [], 'T\n\nClosed by Ann on 2026-12-16 without a packet: lost');
    put('knowle-open000', 'open');
    for (const [child, why] of [['knowle-np00000', 'closed without a packet (lost)'], ['knowle-open000', 'open'], ['knowle-missing', 'missing (not in the sync folder)']]) {
      put(U, 'open', [], ['knowle-aaaaaaa', child]);
      m = await refused(closeParams(project, { issue_ref: U }, o('')));
      assert(m === `Cannot close ${U} as an umbrella: ${child} is not done (${child}: ${why}) | fix: finish and close ${child} with proof, or close ${U} with no_packet_reason (it then never counts as done)`, `E-37/E-46: ${child} not done: refused naming it, before the session id`, m);
    }
    // E-41: a child closed with merged_change and a child that is a done umbrella
    put('knowle-elsewh', 'closed', ['closed-elsewhere']);
    put('knowle-umbchi', 'closed', ['closed-umbrella', 'umbrella-of:knowle-aaaaaaa']);
    put(U, 'open', [], ['knowle-elsewh', 'knowle-umbchi']);
    p = await closeParams(project, { issue_ref: U }, o('u-yes'));
    assert(Array.isArray(p.umbrella_children) && p.umbrella_children.length === 2, 'E-41: a merged_change child and a done umbrella child count as done');
    // empty list: today's line with the hint
    put(U, 'open', [], [`${U}/pkt/T-1.1`]);
    m = await refused(closeParams(project, { issue_ref: U }, o('u-yes')));
    assert(m.startsWith(`Cannot close ${U}: no packet of it on this machine`) && m.includes('list the beads that did its work in blocked_by (umbrella close)'), 'E-37: no children: today\'s line, with the umbrella hint added', m);
    // with a reason it stays a close without proof, never an umbrella
    put(U, 'open', [], ['knowle-aaaaaaa']);
    p = await closeParams(project, { issue_ref: U, no_packet_reason: 'x' }, o('u-yes'));
    assert(!('umbrella_children' in p) && p.no_packet_reason === 'x', 'E-37: with no_packet_reason: a close without proof, no children sent');
  } finally { fx.cleanup(); }

  // the daemon
  const dx = makePrProject({ prefix: 'kg-umbrella-d-' });
  const d = await startTempDaemon(dx.root);
  try {
    const mk = async (t: string) => (await d.rpc('issue_create', { title: t }) as { issue_ref: string }).issue_ref;
    const [a, b, u1, u2, u3, u4, u5] = [await mk('A'), await mk('B'), await mk('U1'), await mk('U2'), await mk('U3'), await mk('U4'), await mk('U5')];
    // issue_show hides tags: read the bead as the daemon exports it (the export is queued, so wait for the closed chunk)
    const { readdirSync } = await import('fs');
    const chunkDir = join(dx.kgDir, 'sync', 'chunks');
    const view = async (r: string, wantClosed = true) => {
      const text = JSON.stringify(await d.rpc('issue_show', { issue_ref: r }));
      const deadline = Date.now() + 10_000;
      for (;;) {
        for (const f of existsSync(chunkDir) ? readdirSync(chunkDir) : []) {
          const j = JSON.parse(readFileSync(join(chunkDir, f), 'utf-8')) as { issue_ref?: string; issue_status?: string; tags?: string[] };
          if (j.issue_ref === r && (j.issue_status === 'closed') === wantClosed) return `${text} TAGS:${(j.tags ?? []).join(',')}`;
        }
        if (Date.now() > deadline) return `${text} TAGS:(chunk not exported)`;
        await new Promise(res => setTimeout(res, 100));
      }
    };
    const T = '2026-12-16T14:20:05.123Z';
    const r1 = await d.rpc('issue_close', { issue_ref: u1, umbrella_children: [a, b], person_asked_at: T, closed_by: 'Ann Lee' }) as { status: string };
    const v1 = await view(u1);
    assert(r1.status === 'closed' && v1.includes(`as an umbrella (the person asked at ${T}): children done: ${a}, ${b}`) && v1.includes('closed-umbrella') && v1.includes(`umbrella-of:${a}`) && v1.includes(`umbrella-of:${b}`), 'E-36: the daemon writes the umbrella line and the freezing tags', v1.slice(0, 600));
    let m = await refused(d.rpc('issue_close', { issue_ref: u2, umbrella_children: [] }));
    assert(m.includes('no proof its work was done'), 'E-44: an empty child list: today\'s no-proof line', m);
    m = await refused(d.rpc('issue_close', { issue_ref: u2, umbrella_children: ['knowle-nope000'] }));
    assert(m.includes('no proof its work was done'), 'E-44: a child the daemon does not know: today\'s no-proof line', m);
    await d.rpc('issue_close', { issue_ref: u2, umbrella_children: [a], person_asked_at: 'yesterday' });
    assert((await view(u2)).includes(`as an umbrella: children done: ${a}`), 'E-44/E-10: a badly shaped person_asked_at leaves the time part out', (await view(u2)).slice(0, 400));
    await d.rpc('issue_close', { issue_ref: u3, no_packet_reason: 'lost', umbrella_children: [a], person_asked_at: 'yesterday' });
    const v3 = await view(u3);
    assert(v3.includes('without a packet: lost') && v3.includes('closed-no-packet') && !v3.includes('closed-umbrella'), 'E-40/E-10: a reason close with made-up children stays a close without proof; a bad time leaves today\'s line', v3.slice(0, 500));
    await d.rpc('issue_close', { issue_ref: u4, no_packet_reason: 'lost', person_asked_at: T });
    assert((await view(u4)).includes(`without a packet (the person asked at ${T}): lost`), 'R-9: a well-shaped person_asked_at is in the close line');
    // reopen: the umbrella tags go
    await d.rpc('issue_update', { issue_ref: u1, status: 'open' });
    const v1b = await view(u1, false);
    assert(!v1b.includes('closed-umbrella') && !v1b.includes('umbrella-of:'), 'a reopened umbrella loses its tags');
    // E-46: an open step of its own: the open-steps error
    await d.rpc('issue_steps_sync', { epic_ref: u5, packet_id: 'pkt', steps: [{ tid: 'T-1.1', text: 'do T-1.1', phase: 1, done: false }] });
    m = await refused(d.rpc('issue_close', { issue_ref: u5, umbrella_children: [a] }));
    assert(m.includes('step bead(s) still open'), 'E-46: an umbrella with an open step of its own: the open-steps error from the daemon', m.slice(0, 300));
  } finally { await d.stop(); dx.cleanup(); }
}


/** Part F, coverage cases (Epic knowle-quswalr, R-8, R-9, R-11): an umbrella closes with no consent when a current coverage review passed. */
async function partFCoverage(): Promise<void> {
  console.error('\n📋 Part F (coverage): the umbrella close through a coverage review (R-8, R-9, R-11, E-4 to E-7, E-10)');
  const { createHash } = await import('crypto');
  const fx = makePrProject({ prefix: 'kg-umbrella-cov-' });
  const rev = join(fx.kgDir, 'state', 'reviews');
  try {
    gitc(fx.root, 'config', 'user.name', 'Ann Lee');
    const chunks = join(fx.kgDir, 'sync', 'chunks');
    mkdirSync(chunks, { recursive: true });
    const put = (ref: string, status: string, tags: string[] = [], blocked: string[] = [], content = 'T\n\nbody') =>
      writeFileSync(join(chunks, `${ref.replace(/\//g, '_')}.json`), JSON.stringify({ sync_id: `b-${ref}`, category: 'issue', summary: ref, content, tags, issue_ref: ref, issue_status: status, blocked_by: blocked, lifecycle: 'active' }));
    const done = (ref: string) => { put(ref, 'closed'); put(`${ref}/pkt/T-1.1`, 'closed', ['pr-step']); };
    done('knowle-aaaaaaa'); done('knowle-bbbbbbb'); done('knowle-ccccccc');
    const U = 'knowle-umbrell';
    const text = 'T\n\nbody';
    put(U, 'open', [], ['knowle-aaaaaaa', 'knowle-bbbbbbb']);
    const project = fx.project();
    const o = { env: consentEnv, sessionId: 'u-nobody', userFile: join(fx.home, '.knowledge-graph', 'knowledge.json') };
    const hex = (t: string) => createHash('sha256').update(t).digest('hex');
    let n = 0;
    /** A coverage record as raw JSON (no import of the review code): `at` orders records, `over` replaces fields. */
    const record = (status: string, at: string, over: Record<string, unknown> = {}): string => {
      const sha = hex(`record ${++n}`);
      mkdirSync(rev, { recursive: true });
      writeFileSync(join(rev, `coverage-${sha.slice(0, 16)}.json`), JSON.stringify({
        schema: 'kg-review/1', kind: 'coverage', sha256: `sha256:${sha}`, status, model_status: status, findings: [], text: '', error: null, source: `umbrella ${U}`,
        runner: 'claude', launcher: 'claude', model: 'opus', prompt_sha256: '0'.repeat(64), kg_version: 'test', started_at: at, finished_at: at,
        converged: true, coverage: { umbrella: U, children: ['knowle-aaaaaaa', 'knowle-bbbbbbb'], commit: 'a'.repeat(40), ci_sha256: 'b'.repeat(64), bead_sha256: hex(text) }, ...over,
      }));
      return sha.slice(0, 12);
    };
    const reset = () => { rmSync(rev, { recursive: true, force: true }); put(U, 'open', [], ['knowle-aaaaaaa', 'knowle-bbbbbbb']); };
    const fixLine = (extra = '') => `| fix: kg change coverage review --umbrella ${U} --file <table> --commit <sha> --ci <capture>${extra}`;
    const why = async (params: Record<string, unknown> = {}, tool: 'issue_close' | 'issue_update' = 'issue_close') => {
      const m = await refused(closeParams(project, { issue_ref: U, ...params }, o, tool));
      return m.split('\n').find(l => l.startsWith('coverage path not used:')) ?? `(no coverage line) ${m}`;
    };

    // R-8: a passing, current review: no consent asked, the new field goes to the daemon
    const id = record('pass', '2026-12-21T10:00:00.000Z');
    let p = await closeParams(project, { issue_ref: U }, o);
    assert(p.coverage_review === id && JSON.stringify(p.umbrella_children) === JSON.stringify(['knowle-aaaaaaa', 'knowle-bbbbbbb']) && p.closed_by === 'Ann Lee' && !('person_asked_at' in p), 'R-8: a current passing review: coverage_review (12 hex), the children and the name, no consent', JSON.stringify(p));
    p = await closeParams(project, { issue_ref: U, coverage_review: 'ffffffffffff', person_asked_at: '2000-01-01T00:00:00Z' }, o);
    assert(p.coverage_review === id && !('person_asked_at' in p), 'R-8: a coverage_review the caller puts into the call is replaced by the proof\'s own');

    // R-9 and the edge cases: each other case asks for the consent and names why
    rmSync(rev, { recursive: true, force: true });
    let m = await refused(closeParams(project, { issue_ref: U, coverage_review: 'ffffffffffff' }, o));
    assert(m.includes(`coverage path not used: no coverage review of ${U} ${fixLine()}`) && m.startsWith(`Cannot close ${U} without proof:`), 'R-8/R-9: a caller-supplied coverage_review with no record still asks for the consent', m);
    record('pass', '2026-12-21T10:00:00.000Z'); record('fail', '2026-12-21T11:00:00.000Z');
    assert(await why() === `coverage path not used: the newest coverage review of ${U} says fail ${fixLine()}`, 'E-4: a newer failed review after an older pass: the newest decides', await why());
    reset(); record('pass', '2026-12-21T10:00:00.000Z', { converged: false });
    assert(await why() === `coverage path not used: the newest coverage review of ${U} did not converge | fix: kg change coverage review again ${fixLine()}`, 'R-10 (knowle-e7erx1q): a pass that did not converge: no proof, the reason names it', await why());
    reset(); record('pass', '2026-12-21T10:00:00.000Z');
    assert(await why({ status: 'closed', blocked_by: ['knowle-aaaaaaa', 'knowle-bbbbbbb'] }, 'issue_update') === `coverage path not used: the close call sets blocked_by ${fixLine()}`, 'E-5: the call sets blocked_by: the consent is asked', await why({ status: 'closed', blocked_by: ['knowle-aaaaaaa', 'knowle-bbbbbbb'] }, 'issue_update'));
    put(U, 'open', [], ['knowle-aaaaaaa', 'knowle-bbbbbbb'], 'T\n\nbody, edited');
    assert(await why() === `coverage path not used: the umbrella's text changed since the coverage review ${fixLine()}`, "E-6: the umbrella's text was edited after the review", await why());
    put(U, 'open', [], ['knowle-aaaaaaa', 'knowle-bbbbbbb', 'knowle-ccccccc']);
    assert(await why() === `coverage path not used: the coverage review covered 2 children, blocked_by now lists 3 ${fixLine()}`, 'E-7: a child added after the review: both counts named', await why());
    put(U, 'open', [], ['knowle-aaaaaaa', 'knowle-ccccccc']);
    assert((await why()).includes('knowle-aaaaaaa, knowle-bbbbbbb') && (await why()).includes('knowle-aaaaaaa, knowle-ccccccc'), 'E-7: the same count with other children: the refs named', await why());
    reset(); record('error', '2026-12-21T12:00:00.000Z');
    assert(await why() === `coverage path not used: no coverage review of ${U} ${fixLine()}`, 'E-8: an error run is no verdict', await why());
    reset();
    assert(await why() === `coverage path not used: no coverage review of ${U} ${fixLine()}`, 'no record at all: no coverage review');
    m = await refused(closeParams(project, { issue_ref: U }, { ...o, sessionId: '' }));
    assert(m.startsWith(`Cannot close ${U} without proof: no session id`) && m.includes('coverage path not used: no coverage review'), 'no session id: the no-session line carries the coverage line too', m);
    // a child that is not done keeps today's refusal, before any coverage talk
    put('knowle-open000', 'open'); put(U, 'open', [], ['knowle-aaaaaaa', 'knowle-open000']); record('pass', '2026-12-21T10:00:00.000Z');
    m = await refused(closeParams(project, { issue_ref: U }, o));
    assert(m.startsWith(`Cannot close ${U} as an umbrella: knowle-open000 is not done`) && !m.includes('coverage path'), 'a child not done: today\'s refusal', m);
  } finally { fx.cleanup(); }

  // E-10: an umbrella that has its own packet closes through the packet's complete check; the coverage record is not consulted
  const g = await makeGoodPacket();
  try {
    gitc(g.root, 'config', 'user.name', 'Ann Lee');
    const project = g.project();
    const dir = join(project.kgDir, 'state', 'reviews');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `coverage-${'c'.repeat(16)}.json`), JSON.stringify({ schema: 'kg-review/1', kind: 'coverage', sha256: `sha256:${'c'.repeat(64)}`, status: 'pass', source: `umbrella ${g.beadRef}`, finished_at: '2026-12-21T10:00:00.000Z', findings: [], coverage: { umbrella: g.beadRef, children: [], commit: 'a'.repeat(40), ci_sha256: 'b'.repeat(64), bead_sha256: 'c'.repeat(64) } }));
    const p = await closeParams(project, { issue_ref: g.beadRef }, { userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: consentEnv, sessionId: 'cg-sess' });
    assert(p.packet_lint_passed === true && !('coverage_review' in p), 'E-10: a bead with its own packet closes through the packet lint, no coverage_review', JSON.stringify(p));
  } finally { g.cleanup(); }

  // the daemon: the close line, the shape check, and the last child's close leaves the umbrella open (R-11)
  const dx = makePrProject({ prefix: 'kg-umbrella-cov-d-' });
  const d = await startTempDaemon(dx.root);
  try {
    const mk = async (t: string) => (await d.rpc('issue_create', { title: t }) as { issue_ref: string }).issue_ref;
    const [a, b, u1, u2, u3] = [await mk('A'), await mk('B'), await mk('U1'), await mk('U2'), await mk('U3')];
    const { readdirSync } = await import('fs');
    const chunkDir = join(dx.kgDir, 'sync', 'chunks');
    const view = async (r: string, wantClosed = true) => {
      const text = JSON.stringify(await d.rpc('issue_show', { issue_ref: r }));
      const deadline = Date.now() + 10_000;
      for (;;) {
        for (const f of existsSync(chunkDir) ? readdirSync(chunkDir) : []) {
          const j = JSON.parse(readFileSync(join(chunkDir, f), 'utf-8')) as { issue_ref?: string; issue_status?: string; tags?: string[] };
          if (j.issue_ref === r && (j.issue_status === 'closed') === wantClosed) return `${text} TAGS:${(j.tags ?? []).join(',')}`;
        }
        if (Date.now() > deadline) return `${text} TAGS:(chunk not exported)`;
        await new Promise(res => setTimeout(res, 100));
      }
    };
    await d.rpc('issue_close', { issue_ref: u1, umbrella_children: [a, b], coverage_review: '0123456789ab', closed_by: 'Ann Lee' });
    const v1 = await view(u1);
    assert(v1.includes(`as an umbrella (coverage review 0123456789ab passed): children done: ${a}, ${b}`) && v1.includes('closed-umbrella') && v1.includes(`umbrella-of:${a}`) && v1.includes(`umbrella-of:${b}`), 'R-8: the daemon writes the coverage close line and the freezing tags', v1.slice(0, 700));
    await d.rpc('issue_close', { issue_ref: u2, umbrella_children: [a], coverage_review: 'NOT-HEX-12-OK', closed_by: 'Ann Lee' });
    const v2 = await view(u2);
    assert(v2.includes(`as an umbrella: children done: ${a}`) && !v2.includes('coverage review'), 'R-8: a coverage_review not in the shape of 12 lowercase hex characters is left out of the line', v2.slice(0, 500));
    // the last child's close leaves the umbrella open (BR-10): the umbrella lists one child and nothing closes it
    const last = await mk('Last child');
    await d.rpc('issue_update', { issue_ref: u3, blocked_by: [last] });
    await d.rpc('issue_close', { issue_ref: last, no_packet_reason: 'the last child is done elsewhere' });
    const closedLast = await d.rpc('issue_show', { issue_ref: last }) as { issue?: { status?: string }; status?: string };
    const shown = await d.rpc('issue_show', { issue_ref: u3 }) as { issue?: { status?: string }; status?: string };
    assert((closedLast.issue?.status ?? closedLast.status) === 'closed' && (shown.issue?.status ?? shown.status) === 'open', 'R-11: the umbrella is still open after its last child closed', JSON.stringify({ closedLast, shown }).slice(0, 400));
    const schema = readFileSync(new URL('../src/client.ts', import.meta.url), 'utf-8');
    assert(!/coverage_review['"]?\s*:\s*\{\s*type/.test(schema), 'R-8: coverage_review is in no tool schema of the client');
  } finally { await d.stop(); dx.cleanup(); }
}

async function partG(): Promise<void> {
  console.error('\n📋 Part G: a refused close names the broken item files (packet dogfood6b, E-4)');
  const fx = makePrProject({ prefix: 'kg-close-broken-' });
  try {
    gitc(fx.root, 'config', 'user.name', 'Ann Lee');
    const o = { userFile: join(fx.home, '.knowledge-graph', 'knowledge.json'), env: consentEnv, sessionId: 'cg-sess' };
    const project = fx.project();
    const chunks = join(project.kgDir, 'sync', 'chunks');
    mkdirSync(chunks, { recursive: true });
    const bead = (name: string, ref: string, status: string): void => writeFileSync(join(chunks, `${name}.json`), JSON.stringify({ sync_id: name, category: 'issue', summary: ref, content: 'T', tags: [], issue_ref: ref, issue_status: status, lifecycle: 'active' }));
    bead('good-open', 'upcozm-nopacket', 'open');
    bead('good-two', 'upcozm-other', 'open');

    // no broken file: today's refusal; a .DS_Store is not an item file
    const base = await refused(closeParams(project, { issue_ref: 'upcozm-umb' }, o));
    assert(base.includes('no packet of it on this machine') && !base.includes('broken item file'), 'no broken file: today\'s refusal, no note', base);
    writeFileSync(join(chunks, '.DS_Store'), 'x');
    assert(await refused(closeParams(project, { issue_ref: 'upcozm-umb' }, o)) === base, 'only a .DS_Store in sync/chunks: the refusal is byte-equal to today\'s');

    // an unrelated broken file: today's refusal plus the note
    writeFileSync(join(chunks, 'cut-off.json'), '{"sync_id": "cut');
    let m = await refused(closeParams(project, { issue_ref: 'upcozm-umb' }, o));
    const note = 'the sync folder holds 1 broken item file(s): .knowledge-graph/sync/chunks/cut-off.json;';
    assert(m.startsWith(base) && m.includes(`\n${note}`) && m.includes('| fix: restore a good copy from git history'), 'E-4: no packet, an unrelated file broken: today\'s refusal plus the note naming the file', m);

    // the umbrella's own item file is the cut one
    writeFileSync(join(chunks, 'umb-own.json'), '{"issue_ref": "upcozm-umb", "blocked_by": ["upc');
    m = await refused(closeParams(project, { issue_ref: 'upcozm-umb' }, o));
    assert(m.startsWith(base) && m.includes('2 broken item file(s)') && m.includes('sync/chunks/umb-own.json') && m.includes('sync/chunks/cut-off.json'), 'E-4: an umbrella whose own file is cut off: refused, the note names that file', m);

    // a close that does not refuse is untouched: no note
    const p = await closeParams(project, { issue_ref: 'upcozm-nopacket', no_packet_reason: 'the developer left' }, o);
    assert(p.no_packet_reason === 'the developer left' && p.closed_by === 'Ann Lee', 'E-4: a close with a reason and the person\'s consent passes as today with a file broken (the consent check reads the readable bead)', JSON.stringify(p));

    // the related-beads reader: one broken bead file leaves the others as today
    const refs = briefsFromSync(project.kgDir).map(b => b.ref);
    assert(refs.join(',') === 'upcozm-nopacket,upcozm-other', 'E-4: briefsFromSync with broken bead files returns every other bead', refs.join(','));
  } finally { fx.cleanup(); }

  // a packet that passes closes as today although an unrelated file is broken: no note, no error
  const g = await makeGoodPacket();
  try {
    gitc(g.root, 'config', 'user.name', 'Ann Lee');
    const o = { userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: consentEnv, sessionId: 'cg-sess' };
    const project = g.project();
    mkdirSync(join(project.kgDir, 'sync', 'chunks'), { recursive: true });
    writeFileSync(join(project.kgDir, 'sync', 'chunks', 'cut-off.json'), '{"sync_id"');
    const p = await closeParams(project, { issue_ref: g.beadRef }, o);
    assert(p.packet_lint_passed === true && p.packet_id === g.id, 'E-4: a passing packet closes as today while an unrelated file is broken', JSON.stringify(p));
  } finally { g.cleanup(); }
}

/** board-days (bead knowle-cgri6uk): every close of a bead that is not a step bead records its time in the tag `closed-at:<ISO>`. */
async function partH(): Promise<void> {
  console.error('\n📋 Part H: the closed-at tag (board-days R-3, E-7)');
  const fx = makePrProject({ prefix: 'kg-close-gate-' });
  const d = await startTempDaemon(fx.root);
  try {
    const make = async (title: string): Promise<string> => (await d.rpc('issue_create', { title }) as { issue_ref: string }).issue_ref;
    // issue_show hides tags: read the bead as the daemon exports it (the export is queued, so wait for the file of this version)
    const { readdirSync } = await import('fs');
    const chunkDir = join(fx.kgDir, 'sync', 'chunks');
    const stamps = async (ref: string): Promise<string[]> => {
      const { version } = (await d.rpc('issue_show', { issue_ref: ref }) as { issue: { version: number } }).issue;
      const deadline = Date.now() + 10_000;
      for (;;) {
        for (const f of existsSync(chunkDir) ? readdirSync(chunkDir) : []) {
          const j = JSON.parse(readFileSync(join(chunkDir, f), 'utf-8')) as { issue_ref?: string; version?: number; tags?: string[] };
          if (j.issue_ref === ref && j.version === version) return (j.tags ?? []).filter(t => t.startsWith('closed-at:')).map(t => t.slice('closed-at:'.length));
        }
        if (Date.now() > deadline) return [`(version ${version} of ${ref} not exported)`];
        await new Promise(res => setTimeout(res, 100));
      }
    };
    const stamped = (list: string[], from: string): boolean => list.length === 1 && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(list[0]) && list[0] >= from && list[0] <= new Date().toISOString();

    const child = await make('A child');
    const ways: [string, string, Record<string, unknown>][] = [
      ['with a packet', await make('With a packet'), { packet_lint_passed: true, packet_id: 'pk', closed_by: 'Ann' }],
      ['without a packet', await make('Without'), { no_packet_reason: 'typo fix' }],
      ['merged elsewhere', await make('Elsewhere'), { merged_change: 'https://github.com/other/repo/pull/1' }],
      ['as an umbrella', await make('Umbrella'), { umbrella_children: [child] }],
    ];
    for (const [name, ref, args] of ways) {
      const from = new Date().toISOString();
      await d.rpc('issue_close', { issue_ref: ref, ...args });
      const got = await stamps(ref);
      assert(stamped(got, from), `board-days E-7: a close ${name} writes one closed-at tag`, JSON.stringify(got));
    }

    const ref = ways[0][1];
    const first = (await stamps(ref))[0];
    await d.rpc('issue_update', { issue_ref: ref, priority: 'p1' });
    assert(!!first && (await stamps(ref))[0] === first, 'board-days E-7: a later edit keeps the tag', JSON.stringify(await stamps(ref)));
    await d.rpc('issue_update', { issue_ref: ref, status: 'open' });
    assert((await stamps(ref)).length === 0, 'board-days E-7: reopening removes the tag', JSON.stringify(await stamps(ref)));
    const from = new Date().toISOString();
    await d.rpc('issue_update', { issue_ref: ref, status: 'closed', packet_lint_passed: true, packet_id: 'pk', closed_by: 'Ann' });
    const again = await stamps(ref);
    assert(stamped(again, from), 'board-days E-7: closing again (through issue_update) writes the second time only', JSON.stringify(again));

    const epic = await make('Has a step');
    await d.rpc('issue_steps_sync', { epic_ref: epic, packet_id: 'pk-h', steps: [{ tid: 'T-1.1', text: 'do it', phase: 1, done: true }] });
    const step = await stamps(`${epic}/pk-h/T-1.1`);
    assert(step.length === 0, 'board-days E-7: a step bead that closes gets no tag', JSON.stringify(step));
  } finally { await d.stop(); fx.cleanup(); }
}

const part = process.argv[2]?.toUpperCase();
if (!part || part === 'A') await partA();
if (!part || part === 'B') await partB();
if (!part || part === 'C') await partC();
if (!part || part === 'D') await partD();
if (!part || part === 'E') await partE();
if (!part || part === 'F') await partF();
if (!part || part === 'F') await partFCoverage();
if (!part || part === 'G') await partG();
if (!part || part === 'H') await partH();
console.error(`\n${failed ? '❌' : '✅'} close-gate-test: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
