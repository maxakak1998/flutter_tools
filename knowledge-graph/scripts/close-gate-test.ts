#!/usr/bin/env npx tsx
/**
 * Client side of the close gate (Epic knowle-n53hs7h, T-3.3): before issue_close / issue_update to closed on a
 * non-step bead, the client looks for a packet of the bead on this machine and runs the complete lint.
 *   Part A: closeParams on a lint-clean packet, a broken one, no packet, a step ref.
 *   Part B: a raw daemon RPC with neither the flag nor a reason is refused (needs `npm run build`).
 * Usage: npx tsx scripts/close-gate-test.ts [A|B]
 */
import { join } from 'path';
import { readFileSync, writeFileSync } from 'fs';
import { makeGoodPacket, makePrProject } from './fixtures/pr-fixture.js';
import { gitc } from './fixtures/pr-git.js';
import { startTempDaemon } from './fixtures/pr-daemon.js';
import { closeParams } from '../src/close-gate.js';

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
    assert(m.startsWith(`Cannot close ${g.beadRef}: packet ${g.id} fails the complete lint`) && m.includes('E5'), 'a failing packet refuses the close, a reason does not bypass it', m);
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

const part = process.argv[2]?.toUpperCase();
if (!part || part === 'A') await partA();
if (!part || part === 'B') await partB();
console.error(`\n${failed ? '❌' : '✅'} close-gate-test: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
