#!/usr/bin/env npx tsx
/**
 * A plain chat reply settles an approval record (Epic knowle-d0n51rt, packet ask-every-stop): the question line
 * `Approve <point> <id>?`, the prompt hook's reply mark, `kg change approve|reject` on a reply, the close and drop consent
 * guard, the board row and the `ask` next line. A temp project, a fake HOME, hand-written transcripts. No daemon.
 * The test reaches the new behaviour only through functions and commands that exist on the old code, so a red run loads.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import { spawnSync } from 'child_process';
import { TSX, CLI, makePrProject, writeBead } from './fixtures/pr-fixture.js';
import { consentFor, parseQuestion, type ConsentRecord } from '../src/pr/consent.js';
import { readPersonPrompts, recordPersonPrompt } from '../src/pr/person-prompt.js';
import { createApproval, readApproval } from '../src/approvals/store.js';
import { readBoard } from '../src/board/reader.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const fx = makePrProject({ prefix: 'kg-approvals-chat-', shared: { approvals: { epic: 'owner', output: 'owner', handover: 'owner', release: 'owner' } } });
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
/** A pending record of `kind`, asked by session `sess`; the second argument names the question line the agent ends with. */
function record(kind: 'epic' | 'output' | 'handover', sess: string): string {
  return createApproval(fx.kgDir, { kind, work: `w-${++n}`, subject: { hash: `sha256:${String(n).padStart(64, '0')}`, text: 'subject' }, askedBy: sess }).id;
}
/** A transcript whose last assistant text is `text`. */
function transcript(name: string, text: string): string {
  const p = join(marks, `${name}.jsonl`);
  writeFileSync(p, `${JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } })}\n`);
  return p;
}
let tick = 0;
const say = (sess: string, words: string, tr?: string): void => recordPersonPrompt(sess, words, new Date(Date.now() + 5000 + (++tick) * 10), KGENV, tr);

/** Ask a record, end the agent message with its question line, and let the person reply `reply`. */
function replied(kind: 'epic' | 'output' | 'handover', reply: string, line?: (id: string) => string): { sess: string; id: string } {
  const sess = `chat-${++n}`;
  const id = record(kind, sess);
  say(sess, reply, transcript(sess, `Here is the ${kind}.\n${line ? line(id) : `Approve ${kind} ${id}?`}`));
  return { sess, id };
}

try {
  console.error('\n📋 R-1: parseQuestion reads the approval line');
  {
    const k = (t: string): string => JSON.stringify(parseQuestion(t));
    assert(k('Text.\nApprove epic 3f9a1c2e?') === '{"kind":"approve","words":["epic","3f9a1c2e"]}', 'plain line');
    assert(k('x\n**Approve Output 7C1D9E20?**') === '{"kind":"approve","words":["output","7c1d9e20"]}', 'bold, upper case id');
    assert(k('x\n`approve handover 0a1b2c3d?`') === '{"kind":"approve","words":["handover","0a1b2c3d"]}', 'backticks');
    assert(k('Approve release 3f9a1c2e?') === '{"kind":"approve","words":["release","3f9a1c2e"]}', 'point release: yes (decision 49955b72)');
    assert(k('Approve deploy 3f9a1c2e?') === 'null', 'an unknown point: no');
    assert(k('Approve epic 3f9a1c2?') === 'null', 'id of 7 characters: no');
    assert(k('Approve epic 3f9a1c2e? thanks') === 'null', 'text after the question mark: no');
    assert(k('Approve epic 3f9a1c2e') === 'null', 'no question mark: no');
    assert(k('Close without proof: knowle-abc?') === '{"kind":"close","words":["knowle-abc"]}', 'the close form still works');
  }

  console.error('\n📋 R-2: the prompt hook saves the approval question and marks the first reply');
  {
    const sess = 'hook-1';
    const tr = transcript('hook-1', 'Done.\nApprove epic 3f9a1c2e?');
    say(sess, 'ok', tr);
    say(sess, 'ok again', tr);
    const recs = readPersonPrompts(sess, KGENV);
    assert(recs.length === 2 && recs[0].q?.kind === 'approve' && recs[0].reply === true, 'first message: q.kind approve and reply', JSON.stringify(recs));
    assert(recs[1].q?.kind === 'approve' && !recs[1].reply && recs[1].q.words.join(' ') === 'epic 3f9a1c2e', 'second message: the q, no reply', JSON.stringify(recs));
  }

  console.error('\n📋 R-3: a yes reply approves, the reject is refused first');
  for (const word of ['ok', 'OK.', 'duyệt đi!']) {
    const { sess, id } = replied('epic', word);
    let r = kg(sess, ['change', 'reject', id, '--reason', 'x']);
    assert(r.status === 1 && readApproval(fx.kgDir, id)?.status === 'pending', `"${word}": reject exits 1 and the record stays pending`, r.text);
    r = kg(sess, ['change', 'approve', id]);
    const rec = readApproval(fx.kgDir, id);
    assert(r.status === 0 && r.text.includes(`approved ${id} (terminal)`) && rec?.status === 'approved' && rec.via === 'terminal', `"${word}": approve exits 0, approved via terminal`, r.text);
  }

  console.error('\n📋 R-4: a no word rejects, anything else settles nothing');
  for (const word of ['không, sửa mục 3', 'không được', "don't"]) {
    const { sess, id } = replied('output', word);
    let r = kg(sess, ['change', 'approve', id]);
    assert(r.status === 1 && readApproval(fx.kgDir, id)?.status === 'pending', `"${word}": approve exits 1`, r.text);
    r = kg(sess, ['change', 'reject', id, '--reason', 'sửa mục 3']);
    assert(r.status === 0 && readApproval(fx.kgDir, id)?.status === 'rejected', `"${word}": reject exits 0`, r.text);
  }
  for (const word of ['ok nhưng sửa mục 3', '👍', 'đi', 'ok?']) {
    const { sess, id } = replied('handover', word);
    const a = kg(sess, ['change', 'approve', id]);
    const j = kg(sess, ['change', 'reject', id, '--reason', 'x']);
    assert(a.status === 1 && j.status === 1 && readApproval(fx.kgDir, id)?.status === 'pending', `"${word}": both exit 1, record pending`, a.text + j.text);
    assert(a.text.includes(`end your message with the line "Approve handover ${id}?"`) && a.text.includes('fix: show the person the question'), `"${word}": the refusal names the question line`, a.text);
  }
  {
    const sess = 'chat-wait';
    const id = record('epic', sess);
    const tr = transcript('chat-wait', `Look.\nApprove epic ${id}?`);
    say(sess, 'wait', tr);
    say(sess, 'ok', tr);
    const a = kg(sess, ['change', 'approve', id]);
    assert(a.status === 1 && readApproval(fx.kgDir, id)?.status === 'pending', 'a second "ok" after a first reply "wait" settles nothing (only the first reply counts)', a.text);
  }

  console.error('\n📋 R-5, E-1, E-2, E-3: a reply counts for the record and point its question names');
  {
    const other = replied('epic', 'ok', () => 'Approve epic 0badf00d?');
    assert(kg(other.sess, ['change', 'approve', other.id]).status === 1, 'a reply to another id settles nothing');
    const wrongPoint = replied('epic', 'ok', id => `Approve output ${id}?`);
    assert(kg(wrongPoint.sess, ['change', 'approve', wrongPoint.id]).status === 1 && kg(wrongPoint.sess, ['change', 'reject', wrongPoint.id, '--reason', 'x']).status === 1, 'a reply to another point settles nothing (approve and reject)');
    const sess = 'chat-two';
    const a = record('epic', sess);
    const b = record('output', sess);
    say(sess, 'ok', transcript('chat-two', `Output.\nApprove output ${b}?`));
    assert(kg(sess, ['change', 'approve', a]).status === 1 && readApproval(fx.kgDir, a)?.status === 'pending', 'E-1: two pending records: the reply does not settle the epic one');
    assert(kg(sess, ['change', 'approve', b]).status === 0, 'E-1: it settles the output one');
    const tail = replied('epic', 'ok', id => `Approve epic ${id}?\nthanks`);
    const r = kg(tail.sess, ['change', 'approve', tail.id]);
    assert(r.status === 1 && r.text.includes(`Approve epic ${tail.id}?`), 'E-3: another line after the question: nothing settled, the refusal names the line', r.text);
  }

  console.error('\n📋 R-6, E-4, E-5: a message naming the id counts as before');
  {
    const sess = 'chat-named';
    let id = record('epic', sess);
    say(sess, `approve ${id}`);
    assert(kg(sess, ['change', 'approve', id]).status === 0, '"approve <id>" typed later approves');
    id = record('epic', sess);
    say(sess, `approve ${id}?`);
    assert(kg(sess, ['change', 'approve', id]).status === 1, '"approve <id>?" is refused');
    id = record('epic', sess);
    say(sess, `ok ${id}`, transcript('chat-named', `Look.\nApprove epic ${id}?`));
    assert(kg(sess, ['change', 'approve', id]).status === 0, 'E-4: "ok <id>" that is also a reply approves by the named rule');
    id = record('epic', sess);
    say(sess, `không ${id}`, transcript('chat-named', `Look.\nApprove epic ${id}?`));
    assert(kg(sess, ['change', 'reject', id, '--reason', 'x']).status === 0, 'E-4: "không <id>" rejects');
    const done = kg(sess, ['change', 'approve', id]);
    assert(done.status === 1 && done.text.includes('already answered: rejected via terminal'), 'E-5: a second answer says already answered', done.text);
  }

  console.error('\n📋 R-7, E-6: an approval reply is never close or drop consent');
  {
    const NOW = new Date();
    const id = '3f9a1c2e';
    const ok: ConsentRecord = { at: NOW.toISOString(), words: 'ok', reply: true, q: { kind: 'approve' as never, words: ['epic', id], fp: 'f' } };
    assert(consentFor([ok], id, [id, 'epic'], NOW).kind === null, 'the reply "ok" to an approval question: no consent, whatever beads exist');
    assert(consentFor([ok], 'knowle-abc', ['knowle-abc', id, 'epic'], NOW).kind === null, 'and none for a bead either');
    const close: ConsentRecord = { at: NOW.toISOString(), words: 'ok', reply: true, q: { kind: 'close', words: ['knowle-abc'], fp: 'g' } };
    assert(consentFor([close], 'knowle-abc', ['knowle-abc'], NOW).kind === 'close', 'E-6: a reply to a close question still consents');
    const { sess, id: rid } = replied('epic', 'ok', () => 'Close without proof: knowle-abc?');
    assert(kg(sess, ['change', 'approve', rid]).status === 1, 'a reply "ok" to a close question settles no approval record');
  }

  console.error('\n📋 R-8, R-9: ask writes a record the board lists; the next line names the question');
  {
    writeBead(fx.kgDir, 'knowle-chat1', 'Chat approval', 'Body of the epic.');
    const sess = 'chat-board';
    const r = kg(sess, ['change', 'ask', 'epic', '--bead', 'knowle-chat1']);
    const id = /^asked ([0-9a-f]{8}): epic for knowle-chat1 \| next: (.*)$/m.exec(r.text);
    assert(!!id && id[2].startsWith(`start kg change wait ${id[1]} as a background command, end your message with the line "Approve epic ${id[1]}?", then end the turn | accepted replies: `), 'R-9: the epic ask prints the next line with the question', r.text);
    const rid = id?.[1] ?? '';
    const home = mkdtempSync(join(marks, 'home-'));
    mkdirSync(join(home, '.knowledge-graph'), { recursive: true });
    writeFileSync(join(home, '.knowledge-graph', 'registry.json'), JSON.stringify({ version: 1, projects: { [fx.root]: { name: 'fx', path: fx.root, id: 'p-fx' } } }));
    let d = await readBoard({ home, now: new Date() });
    const row = d.waiting.find(x => x.kind === 'approval' && x.id === rid);
    assert(!!row && row.label === 'Approve epic' && row.ref === 'knowle-chat1', 'R-8: the board lists the record (a project with the four points owner)', JSON.stringify(d.waiting));
    say(sess, 'ok', transcript('chat-board', `Epic.\nApprove epic ${rid}?`));
    const a = kg(sess, ['change', 'approve', rid]);
    d = await readBoard({ home, now: new Date() });
    assert(a.status === 0 && !d.waiting.some(x => x.kind === 'approval' && x.id === rid), 'R-8: after the chat approve the row is gone', a.text);
    const rel = kg(sess, ['change', 'ask', 'release', '--subject', `dev:${'a'.repeat(40)}`]);
    assert(/^asked [0-9a-f]{8}: release for dev:a{40} \| next: start kg change wait [0-9a-f]{8} as a background command, end your message with the line "Approve release [0-9a-f]{8}\?", then end the turn \| accepted replies: /m.test(rel.text), 'R-9: the release line names its question line (decision 49955b72)', rel.text);
  }
} finally {
  fx.cleanup();
  rmSync(marks, { recursive: true, force: true });
}
console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
