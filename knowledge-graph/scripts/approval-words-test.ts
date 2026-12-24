#!/usr/bin/env npx tsx
/**
 * The owner's approval words (Epic knowle-e7erx1q, packet close-approve; umbrella items 43 and 44): "duyet" counts as an
 * approve word, a release question line takes a plain reply, `kg change ask` names the accepted replies, a refusal names the
 * line the owner answered, and the start block lists pending records with or without an active packet.
 * A temp project, a fake HOME, hand-written transcripts. No daemon. The test reaches the new behaviour only through
 * functions and commands that exist on the old code, so a red run loads.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import { spawnSync } from 'child_process';
import { TSX, CLI, makePrProject, writeBead } from './fixtures/pr-fixture.js';
import { consentFor, parseQuestion, type ConsentRecord } from '../src/pr/consent.js';
import { readPersonPrompts, recordPersonPrompt } from '../src/pr/person-prompt.js';
import { answersWith, replyAnswer } from '../src/approvals/words.js';
import { createApproval, readApproval, answerApproval } from '../src/approvals/store.js';
import { approvalsLine } from '../src/approvals/hooks.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const fx = makePrProject({ prefix: 'kg-approval-words-', shared: { approvals: { epic: 'owner', output: 'owner', handover: 'owner', release: 'owner' } } });
const marks = mkdtempSync('/tmp/kgm-');
const sessions = join(fx.repo.tmp, 'sessions');
mkdirSync(sessions, { recursive: true });
const env: NodeJS.ProcessEnv = { ...fx.env, TMPDIR: marks, KG_SESSIONS_DIR: sessions, KG_PUSH_NO_DEADLINE: '1' };
const KGENV = { TMPDIR: marks } as NodeJS.ProcessEnv;

function kg(sess: string, args: string[]): { status: number | null; text: string } {
  const r = spawnSync(TSX, [CLI, ...args], { cwd: fx.root, env: { ...env, CLAUDE_CODE_SESSION_ID: sess }, encoding: 'utf-8' });
  return { status: r.status, text: (r.stdout ?? '') + (r.stderr ?? '') };
}

let n = 0;
type Point = 'epic' | 'output' | 'handover' | 'release';
function record(kind: Point, sess: string): string {
  return createApproval(fx.kgDir, { kind, work: kind === 'release' ? `c${++n}:${'a'.repeat(40)}` : `w-${++n}`, subject: { hash: `sha256:${String(n).padStart(64, '0')}`, text: 'subject' }, askedBy: sess }).id;
}
function transcript(name: string, text: string): string {
  const p = join(marks, `${name}.jsonl`);
  writeFileSync(p, `${JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } })}\n`);
  return p;
}
let tick = 0;
const say = (sess: string, words: string, tr?: string): void => recordPersonPrompt(sess, words, new Date(Date.now() + 5000 + (++tick) * 10), KGENV, tr);

try {
  console.error('\n📋 R-1, E-1, E-2: "duyet" approves where the Epic says, and nowhere else');
  {
    const id = '3f9a1c2e';
    assert(answersWith(`duyet ${id}`, id, 'approve'), 'R-1: "duyet <id>" approves');
    assert(replyAnswer('duyet') === 'approve', 'R-1: the plain reply "duyet" approves');
    assert(replyAnswer('Duyet đi!') === 'approve', 'R-1: "Duyet đi!" approves');
    assert(!answersWith(`không duyet ${id}`, id, 'approve'), 'E-2: "không duyet <id>" does not approve');
    assert(!answersWith(`duyet ${id}?`, id, 'approve'), 'E-2: "duyet <id>?" does not approve');
    assert(!answersWith(`đóng ${id}`, id, 'approve'), 'E-1: "đóng <id>" does not approve');
    const NOW = new Date();
    const mk = (words: string): ConsentRecord => ({ at: NOW.toISOString(), words, reply: true, q: { kind: 'close', words: ['knowle-abc'], fp: 'f' } });
    assert(consentFor([mk('duyet')], 'knowle-abc', ['knowle-abc'], NOW).kind === null, 'E-1: "duyet" as the reply to a close question: no consent');
    assert(consentFor([mk('duyệt')], 'knowle-abc', ['knowle-abc'], NOW).kind === null, 'E-1: "duyệt" as the reply to a close question: no consent');
    const s = 'w-close';
    const rid = record('epic', s);
    say(s, `đóng ${rid}`);
    assert(kg(s, ['change', 'approve', rid]).status === 1 && readApproval(fx.kgDir, rid)?.status === 'pending', 'E-1: "đóng <id>" settles no approval record');
    const d = record('epic', s);
    say(s, `duyet ${d}`);
    assert(kg(s, ['change', 'approve', d]).status === 0, 'R-1: "duyet <id>" typed later approves the record');
  }

  console.error('\n📋 R-2, E-3: a release question line takes a plain reply');
  {
    assert(JSON.stringify(parseQuestion('Done.\nApprove release bd9fc945?')) === '{"kind":"approve","words":["release","bd9fc945"]}', 'R-2: parseQuestion reads "Approve release <id>?"');
    const s = 'w-rel';
    const a = record('release', s);
    const b = record('release', s);
    say(s, 'Approve', transcript(s, `Release 2 is on env/dev.\nApprove release ${a}?`));
    const bad = kg(s, ['change', 'approve', b]);
    assert(bad.status === 1 && readApproval(fx.kgDir, b)?.status === 'pending', 'E-3: the reply to release A does not approve release B', bad.text);
    const ok = kg(s, ['change', 'approve', a]);
    assert(ok.status === 0 && readApproval(fx.kgDir, a)?.status === 'approved', 'R-2: the reply "Approve" approves release A', ok.text);
    const s2 = 'w-rel2';
    const c = record('release', s2);
    const tr = transcript(s2, `Release 3.\nApprove release ${c}?`);
    say(s2, 'wait', tr);
    say(s2, 'Approve', tr);
    const second = kg(s2, ['change', 'approve', c]);
    assert(second.status === 1 && second.text.includes(`answered "Approve release ${c}?" but its words settle nothing`), 'E-3: a second message after the same line counts as no reply, and the refusal does not quote the line against itself', second.text);
  }

  console.error('\n📋 pr-frictions R-8: the small words merge, it, looks, fine');
  {
    assert(replyAnswer('ok, merge it') === 'approve', 'R-8: "ok, merge it" is a yes');
    assert(replyAnswer('looks fine') === null && replyAnswer('merge it') === null, 'R-8: "looks fine" and "merge it" alone settle nothing', `${replyAnswer('looks fine')} ${replyAnswer('merge it')}`);
    assert(replyAnswer('không merge') === 'reject', 'R-8: "không merge" rejects');
    const reply = (words: string): { status: number | null; after: string | undefined; text: string } => {
      const sess = `w-merge-${++n}`;
      const id = record('release', sess);
      say(sess, words, transcript(sess, `Done.\nApprove release ${id}?`));
      const r = kg(sess, ['change', 'approve', id]);
      return { status: r.status, after: readApproval(fx.kgDir, id)?.status, text: r.text };
    };
    const yes = reply('ok, merge it');
    assert(yes.status === 0 && yes.after === 'approved', 'R-8: the reply "ok, merge it" approves its record', yes.text);
    for (const w of ['looks fine', 'merge it']) {
      const x = reply(w);
      assert(x.status === 1 && x.after === 'pending', `R-8: the reply "${w}" settles nothing`, x.text);
    }
  }

  console.error('\n📋 R-3: ask names the question line and the accepted replies, for every point');
  {
    writeBead(fx.kgDir, 'knowle-words1', 'Words approval', 'Body of the epic.');
    const tail = (id: string, point: string): string => `start kg change wait ${id} as a background command, end your message with the line "Approve ${point} ${id}?", then end the turn | accepted replies: a first reply to that line holding only yes words (ok, yes, approve, duyệt, duyet), or "approve ${id}" / "duyệt ${id}" / "duyet ${id}" at any time; "reject ${id}" rejects`;
    const e = kg('w-ask', ['change', 'ask', 'epic', '--bead', 'knowle-words1']);
    const em = /^asked ([0-9a-f]{8}): epic for knowle-words1 \| next: (.*)$/m.exec(e.text);
    assert(!!em && em[2] === tail(em[1], 'epic'), 'R-3: the epic ask line', e.text);
    const sha = 'a'.repeat(40);
    const r = kg('w-ask', ['change', 'ask', 'release', '--subject', `dev:${sha}`]);
    const rm = /^asked ([0-9a-f]{8}): release for dev:a{40} \| next: (.*)$/m.exec(r.text);
    assert(!!rm && rm[2] === tail(rm[1], 'release'), 'R-3: the release ask line', r.text);
  }

  console.error('\n📋 R-4: the prompt hook saves the last line of the agent text');
  {
    const s = 'w-last';
    say(s, 'ok', transcript('w-last-a', 'Working.\nRelease 2 is ready on env/dev.'));
    say(s, 'ok', transcript('w-last-b', `Long.\n${'x'.repeat(300)}`));
    say(s, 'ok');
    const recs = readPersonPrompts(s, KGENV);
    assert(recs[0]?.last === 'Release 2 is ready on env/dev.', 'R-4: a status line is saved, question or not', JSON.stringify(recs[0]));
    assert(recs[1]?.last === 'x'.repeat(160), 'R-4: a long line is cut at 160 characters', String(recs[1]?.last?.length));
    assert(recs[2] !== undefined && recs[2].last === undefined, 'R-4: no transcript, no last', JSON.stringify(recs[2]));
  }

  console.error('\n📋 R-5, E-4: a refusal names the line the owner answered');
  {
    const s = 'w-ref';
    const none = record('epic', s);
    const r0 = kg(s, ['change', 'approve', none]);
    assert(r0.status === 1 && r0.text.includes(`approve: the person wrote nothing after the ask of ${none} | fix: show the person the question, end your message with the line "Approve epic ${none}?", then run it again after they answer`), 'R-5: no message after the ask', r0.text);
    const r0b = kg(s, ['change', 'reject', none, '--reason', 'x']);
    assert(r0b.text.includes(`reject: the person wrote nothing after the ask of ${none}`), 'R-5: the same for reject', r0b.text);
    const e4 = record('release', s);
    say(s, 'Approve', transcript('w-ref-a', 'Release 2 is ready on env/dev.'));
    const r1 = kg(s, ['change', 'approve', e4]);
    assert(r1.status === 1 && r1.text.includes('answered a message ending "Release 2 is ready on env/dev.", not "Approve release ' + e4 + '?"') && readApproval(fx.kgDir, e4)?.status === 'pending', 'E-4: "Approve" after a status message is refused and the line is quoted', r1.text);
    const e5 = record('handover', s);
    say(s, 'ok', transcript('w-ref-b', 'Look.\nApprove handover 0badf00d?'));
    const r2 = kg(s, ['change', 'approve', e5]);
    assert(r2.status === 1 && r2.text.includes('answered a message ending "Approve handover 0badf00d?", not "Approve handover ' + e5 + '?"'), 'R-5: the owner answered another record\'s question line', r2.text);
    const e6 = record('output', s);
    say(s, 'maybe', transcript('w-ref-c', `Look.\nApprove output ${e6}?`));
    const r3 = kg(s, ['change', 'approve', e6]);
    assert(r3.status === 1 && r3.text.includes(`answered "Approve output ${e6}?" but its words settle nothing`), 'R-5: the owner answered this question line but the words settle nothing', r3.text);
    const e7 = record('output', s);
    say(s, 'ok', join(marks, 'missing.jsonl'));
    const r4 = kg(s, ['change', 'approve', e7]);
    assert(r4.status === 1 && r4.text.includes('answered a message ending "(a message the KG could not read)"'), 'R-5: a record with no saved line', r4.text);
  }

  console.error('\n📋 R-6, E-5: the Approvals line lists pending records with or without an active packet');
  {
    const days = (d: number): Date => new Date(Date.now() - d * 24 * 3600 * 1000);
    const fresh = (): string => { const d = mkdtempSync(join(marks, 'kgd-')); return d; };
    // four fresh pending + one stale + one pending asked 8 days ago
    let dir = fresh();
    const mk = (kind: Point, work: string, at = new Date(), packet = ''): string => createApproval(dir, { kind, work, subject: { hash: `sha256:${work}` }, packet, askedBy: 's' }, at).id;
    const ids = [mk('epic', 'a'), mk('output', 'b'), mk('handover', 'c'), mk('release', 'dev:d')];
    mk('epic', 'old', days(1));
    answerApproval(dir, mk('epic', 'old', new Date()), { status: 'rejected', via: 'board', reason: 'x' }); // the first becomes stale, the second is answered
    mk('output', 'ancient', days(8));
    let line = approvalsLine(dir, '', '', new Date(), () => false) ?? '';
    assert(ids.every(id => line.includes(id)) && !line.includes('and ') && line.includes('release') , 'E-5: four fresh pending records, no "and N more"', line);
    assert(ids.every((id, i) => line.includes(`${['epic', 'output', 'handover', 'release'][i]} ${id} pending, no wait, question "Approve ${['epic', 'output', 'handover', 'release'][i]} ${id}?"`)), 'R-6: each pending entry carries its own question line', line);
    assert(line.includes(`release ${ids[3]} pending, no wait, question "Approve release ${ids[3]}?"`), 'R-6: the release entry is complete', line);
    dir = fresh();
    const six = [mk('epic', 'a'), mk('epic', 'b'), mk('output', 'c'), mk('output', 'd'), mk('handover', 'e'), mk('release', 'dev:f')];
    line = approvalsLine(dir, '', '', new Date(), () => false) ?? '';
    assert(line.includes('and 2 more') && six.filter(id => line.includes(id)).length === 4, 'E-5: six fresh pending records: 4 shown and "and 2 more"', line);
    dir = fresh();
    const mine = mk('output', 'mine', days(2), 'pk-1');
    const other = mk('epic', 'other', new Date());
    line = approvalsLine(dir, 'pk-1', '', new Date(), () => false) ?? '';
    assert(line.includes(mine) && line.includes(other) && line.indexOf(mine) < line.indexOf(other), 'R-6: the active packet\'s records come first, then the project\'s others', line);
    answerApproval(dir, other, { status: 'approved', via: 'board' });
    line = approvalsLine(dir, 'pk-1', '', new Date(), () => false) ?? '';
    assert(line.includes(mine) && !line.includes(`${other} `) , 'R-6: an answered record of another packet is not listed', line);
  }
} finally {
  fx.cleanup();
  rmSync(marks, { recursive: true, force: true });
}
console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
