#!/usr/bin/env npx tsx
/**
 * Close consent, the gate cases (Epic knowle-z2lrhvq, R-6 to R-9): `closeParams` refuses a close without proof unless the
 * person's own words allow it, and `kg change abandon` refuses a drop the same way. This file imports only modules the base
 * commit has and writes person records as raw JSON lines, so it also loads against a build of the base (EV-6: there the
 * close and the abandon with no consent go through, and these assertions fail).
 */
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import { spawnSync } from 'child_process';
import { TSX, CLI, makePrProject, makeGoodPacket, writeBead } from './fixtures/pr-fixture.js';
import { gitc } from './fixtures/pr-git.js';
import { closeParams } from '../src/close-gate.js';
import { personFile } from '../src/pr/person-prompt.js';
import { fillSession } from '../src/session-store.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const refused = async (p: Promise<unknown>): Promise<string> => { try { await p; return ''; } catch (e) { return (e as Error).message; } };

const box = mkdtempSync(join(tmpdir(), 'kg-consent-gate-'));
const marks = join(box, 'tmp');
mkdirSync(marks, { recursive: true });
process.env.KG_SESSIONS_DIR = join(box, 'sessions');
const env = { TMPDIR: marks } as NodeJS.ProcessEnv;
const CB = 'knowle-cblbeck';
const X8 = 'knowle-x8jj4wv';
const Z2 = 'knowle-z2lrhvq';
const short = (r: string): string => r.slice(r.lastIndexOf('-') + 1);
const ago = (min: number): string => new Date(Date.now() - min * 60_000).toISOString();
/** One person record as a raw JSON line (the hook's format), under the root session `sid`. */
function say(sid: string, words: string, minAgo = 1, more: Record<string, unknown> = {}): string {
  mkdirSync(dirname(personFile(sid, env)), { recursive: true });
  const at = ago(minAgo);
  appendFileSync(personFile(sid, env), `${JSON.stringify({ at, words, sha256: 'a'.repeat(64), urgent: false, ...more })}\n`);
  return at;
}
const noConsent = (r: string) => `Cannot close ${r} without proof: none of the person's last 20 messages (30 minutes) names it | fix: end your message to the person with the line 'Close without proof: ${r}?' and close again after they answer yes; accepted forms: 'close ${short(r)}' or 'đóng ${short(r)}' alone (filler words: the, bead, and, và, đi, please), or only yes words (yes, có, ok, đồng ý) as the reply`;
const noSession = (r: string) => `Cannot close ${r} without proof: no session id, so no words of the person can be read | fix: run it inside the Claude Code session where the person asked`;

console.error('\n📋 Part A: closeParams without a packet (R-6, R-7)');
{
  const fx = makePrProject({ prefix: 'kg-consent-gate-' });
  try {
    gitc(fx.root, 'config', 'user.name', 'Ann Lee');
    for (const r of [CB, X8, Z2]) writeBead(fx.kgDir, r, `Bead ${short(r)}`, 'text');
    const project = fx.project();
    const o = (sessionId: string) => ({ env, sessionId, userFile: join(fx.home, '.knowledge-graph', 'knowledge.json') });

    let m = await refused(closeParams(project, { issue_ref: CB, no_packet_reason: 'the developer left' }, o('cg-lead')));
    assert(m === noConsent(CB), 'no words of the person: refused with the exact line, naming the question and the command', m);
    m = await refused(closeParams(project, { issue_ref: CB, no_packet_reason: 'the developer left' }, o('')));
    assert(m === noSession(CB), 'E-43: no session id: the no-session line', m);
    m = await refused(closeParams(project, { issue_ref: CB, no_packet_reason: 'x', merged_change: 'https://github.com/o/r/pull/1' }, o('cg-lead')));
    assert(m.includes('merged_change') && m.includes('no_packet_reason') && m.startsWith(`Cannot close ${CB}: both`), 'E-11: both fields: refused first, as today', m);

    const at = say('cg-lead', 'đóng cblbeck đi', 2);
    let p = await closeParams(project, { issue_ref: CB, no_packet_reason: 'the developer left', person_asked_at: '2000-01-01T00:00:00Z', closed_by: 'Mallory' }, o('cg-lead'));
    assert(p.person_asked_at === at && p.closed_by === 'Ann Lee' && p.no_packet_reason === 'the developer left', 'E-43/E-10: with consent the client sets the record time and the name; the caller\'s values are dropped', JSON.stringify(p));
    m = await refused(closeParams(project, { issue_ref: X8, no_packet_reason: 'x' }, o('cg-lead')));
    assert(m === noConsent(X8), 'the consent names cblbeck only: x8jj4wv is refused', m);
    m = await refused(closeParams(project, { issue_ref: CB, no_packet_reason: 'x' }, o('cg-other')));
    assert(m === noConsent(CB), 'E-14: the words typed in another root do not count', m);

    // E-15, E-21: issue_update
    m = await refused(closeParams(project, { issue_ref: X8, status: 'closed', priority: 'p0', no_packet_reason: 'x' }, o('cg-lead'), 'issue_update'));
    assert(m === noConsent(X8), 'E-15: issue_update to closed with no consent: refused, nothing is passed on', m);
    p = await closeParams(project, { issue_ref: CB, status: 'closed', no_packet_reason: 'x' }, o('cg-lead'), 'issue_update');
    assert(p.person_asked_at === at, 'E-21: issue_update to closed: the line holds the deciding record time', JSON.stringify(p));

    // E-19: yes to a question naming two beads
    say('cg-yes', 'có', 1, { q: { kind: 'close', words: [short(CB), short(X8)], fp: 'f'.repeat(16) }, reply: true });
    for (const r of [CB, X8]) {
      p = await closeParams(project, { issue_ref: r, no_packet_reason: 'x' }, o('cg-yes'));
      assert(typeof p.person_asked_at === 'string', `E-19: "có" to the two-bead question: ${r} goes through`);
    }
    // R-8: a drop consent covers the close
    say('cg-drop', `drop ${short(Z2)}`, 3);
    p = await closeParams(project, { issue_ref: Z2, no_packet_reason: 'x' }, o('cg-drop'));
    assert(typeof p.person_asked_at === 'string', 'a drop consent also covers the close of the same bead');

    // E-27: unknown ref, closed bead
    m = await refused(closeParams(project, { issue_ref: 'knowle-nobody1', no_packet_reason: 'x' }, o('cg-lead')));
    assert(m === noConsent('knowle-nobody1'), 'E-27: an unknown ref with a reason and no consent: the no-consent line', m);
    const closedBead = join(fx.kgDir, 'sync', 'chunks', 'knowle-closed1.json');
    writeBead(fx.kgDir, 'knowle-closed1', 'Done', 'text');
    const j = JSON.parse(readFileSync(join(fx.kgDir, 'sync', 'chunks', 'knowle-closed1.json'), 'utf-8')); j.issue_status = 'closed';
    writeFileSync(closedBead, JSON.stringify(j));
    p = await closeParams(project, { issue_ref: 'knowle-closed1', no_packet_reason: 'x' }, o('cg-lead'));
    assert(!('person_asked_at' in p) && !('closed_by' in p), 'E-27: a bead that is already closed: today\'s no-op, no consent asked');

    // E-29: a pane teammate and a subagent read the lead's root
    say('cg-boss', 'close cblbeck', 2);
    fillSession('cg-boss', {});
    fillSession('cg-pane', { parent_id: 'cg-boss' });
    for (const [who, sid] of [['pane teammate', 'cg-pane'], ['subagent (the lead\'s own id)', 'cg-boss']]) {
      p = await closeParams(project, { issue_ref: CB, no_packet_reason: 'x' }, o(sid));
      assert(typeof p.person_asked_at === 'string', `E-29: ${who} closes cblbeck on the lead's consent`);
    }
    m = await refused(closeParams(project, { issue_ref: CB, no_packet_reason: 'x' }, o('cg-pane-2')));
    assert(m === noConsent(CB), 'a session with no link to the lead has no consent');

    // E-23, E-28: system messages are never records, so nothing counts (the hook skips them; here no record exists)
    m = await refused(closeParams(project, { issue_ref: CB, no_packet_reason: 'x' }, o('cg-sys')));
    assert(m === noConsent(CB), 'E-23/E-28: with no person record (a system message is never recorded) the close is refused', m);

    // R-8, R-6: a message with extra words is still refused, and the line names them
    say('cg-ko', `Ko cần mở bead, đóng ${CB}`, 1);
    m = await refused(closeParams(project, { issue_ref: CB, no_packet_reason: 'x' }, o('cg-ko')));
    assert(m === noConsent(CB).replace(/without proof: [^|]*\|/, "without proof: the person's newest message naming it is no consent (words not accepted: ko, cần, mở) |"), 'R-8: "Ko cần mở bead, đóng <ref>" is refused, and the line names ko, cần, mở', m);

    // schema keys
    const client = readFileSync(join(import.meta.dirname, '..', 'src', 'client.ts'), 'utf-8');
    assert(!/^\s*(person_asked_at|umbrella_children)\s*:/m.test(client), 'the tool schemas list neither person_asked_at nor umbrella_children');
  } finally { fx.cleanup(); }
}

console.error('\n📋 Part B: a packet here (E-9, E-25, E-30, E-45)');
{
  const g = await makeGoodPacket();
  try {
    gitc(g.root, 'config', 'user.name', 'Ann Lee');
    const o = (sessionId: string) => ({ env, sessionId, userFile: join(g.home, '.knowledge-graph', 'knowledge.json') });
    const project = g.project();
    let p = await closeParams(project, { issue_ref: g.beadRef, no_packet_reason: 'ignored' }, o(''));
    assert(p.packet_lint_passed === true && !('person_asked_at' in p), 'E-45/E-30: a packet that passes its check closes with proof, no consent, no session id');
    p = await closeParams(project, { issue_ref: g.beadRef }, o('cg-nobody'));
    assert(p.packet_lint_passed === true, 'E-30: an empty person file: a close with proof goes through');
    const todo = join(g.dir, 'TODO.md');
    const text = readFileSync(todo, 'utf-8');
    writeFileSync(todo, text.replace('- [x] [T-4.1]', '- [ ] [T-4.1]'));
    let m = await refused(closeParams(project, { issue_ref: g.beadRef, no_packet_reason: 'x' }, o('')));
    assert(m.startsWith(`Cannot close ${g.beadRef}: packet ${g.id} fails the complete lint`), 'E-9: a failing packet and no session id: the packet error, not the no-session line', m);
    say('cg-ok', `close ${g.beadRef}`, 1);
    m = await refused(closeParams(project, { issue_ref: g.beadRef, no_packet_reason: 'x' }, o('cg-ok')));
    assert(m.startsWith(`Cannot close ${g.beadRef}: packet ${g.id} fails the complete lint`), 'E-25: consent never overrides a failing packet', m);
    writeFileSync(todo, text);
  } finally { g.cleanup(); }
}

console.error('\n📋 Part C: `kg change abandon` with no consent (R-8, E-12)');
{
  const g = await makeGoodPacket();
  try {
    const run = (args: string[], sid: string) => {
      const r = spawnSync(TSX, [CLI, ...args], { cwd: g.root, env: { ...g.env, TMPDIR: marks, KG_SESSIONS_DIR: process.env.KG_SESSIONS_DIR, CLAUDE_CODE_SESSION_ID: sid }, encoding: 'utf-8' });
      return { status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
    };
    say('cg-close-only', `close ${short(g.beadRef)}`, 1);
    const c = run(['change', 'abandon', '--reason', 'dropped'], 'cg-close-only');
    assert(c.status === 2 && c.out.trim() === `abandon: dropping ${g.beadRef} needs the person's consent: the person's newest message naming it is no consent (it asks to close, not to drop) | fix: end your message to the person with the line 'Drop and close without proof: ${g.beadRef}?' and run it again after they answer yes; accepted forms: 'drop ${short(g.beadRef)}' or 'bỏ ${short(g.beadRef)}' alone (filler words: the, bead, and, và, đi, please), or only yes words (yes, có, ok, đồng ý) as the reply` && existsSync(g.dir), 'E-12: after "close <ref>" only, the abandon is refused (exit 2) and the packet folder stays', c.out);
  } finally { g.cleanup(); }
}

console.error(`\nclose-consent-gate-test: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
