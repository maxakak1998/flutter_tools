#!/usr/bin/env npx tsx
/**
 * Close consent (Epic knowle-z2lrhvq): Part A word rules and the two forms, Part B the deciding record, Part C the person
 * record fields and system messages, Part D `kg context` end to end. Sandboxed: TMPDIR, KG_SESSIONS_DIR and the project
 * are temp folders; transcripts are hand-written fixtures.
 */
import { createHash } from 'crypto';
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { spawnSync } from 'child_process';
import { TSX, CLI } from './fixtures/pr-fixture.js';
import * as consent from '../src/pr/consent.js';
import { consentFor, parseQuestion, words, type ConsentRecord } from '../src/pr/consent.js';
import { personDir, personFile, readPersonPrompts, recordPersonPrompt } from '../src/pr/person-prompt.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const NOW = new Date('2026-12-16T12:00:00.000Z');
const ago = (min: number): string => new Date(NOW.getTime() - min * 60_000).toISOString();
const CB = 'knowle-cblbeck';
const Z2 = 'knowle-z2lrhvq';
const X8 = 'knowle-x8jj4wv';
const LIST = [CB, Z2, X8];
const rec = (words_: string, minAgo = 1, more: Partial<ConsentRecord> = {}): ConsentRecord => ({ at: ago(minAgo), words: words_, ...more });
const fp = (n: string): string => createHash('sha256').update(n).digest('hex').slice(0, 16);
const ask = (kind: 'close' | 'drop', w: string[], n = 'X'): Partial<ConsentRecord> => ({ q: { kind, words: w, fp: fp(n) } });
const yes = (text: string, minAgo: number, kind: 'close' | 'drop', w: string[], n = 'X'): ConsentRecord => rec(text, minAgo, { ...ask(kind, w, n), reply: true });
const kindOf = (records: ConsentRecord[], ref = CB, list = LIST): string | null => consentFor(records, ref, list, NOW).kind;

console.error('\n📋 Part A: words and the command form (R-1, R-2)');
{
  assert(words('Đóng cblbeck đi!').join('|') === 'đóng|cblbeck|đi', 'lower case, punctuation split');
  assert(words('don’t').join('|') === "don't" && words('knowle-cblbeck, x8jj4wv').join('|') === 'knowle-cblbeck|x8jj4wv', 'curly apostrophe, hyphen kept inside a word');
  assert(words('đóng cblbeck'.normalize('NFD')).join('|') === 'đóng|cblbeck', 'NFD input is turned to NFC');
  for (const ok of ['close cblbeck and x8jj4wv', 'Close the bead cblbeck', 'đóng cblbeck đi', 'please close knowle-cblbeck']) {
    assert(kindOf([rec(ok)]) === 'close', `command consents: ${ok}`);
  }
  assert(kindOf([rec('close cblbeck and x8jj4wv')], X8) === 'close', 'a command consents to each bead it names');
  assert(kindOf([rec('close cblbeck')], X8) === null, 'a command never consents to a bead it does not name');
  for (const no of ['close cblbeck without x8jj4wv', "close cblbeck's packet", 'please don’t close cblbeck', 'đừng đóng cblbeck', 'close cblbeck?', 'sao lại đóng cblbeck', 'cblbeck', 'close', 'close and drop cblbeck']) {
    assert(kindOf([rec(no)]) === null, `no consent (E-1, E-33): ${no}`);
  }
  assert(kindOf([rec('close already cblbeck')]) === null, 'a word that is no bead name breaks the command (E-2)');
  assert(kindOf([rec('close cblbeck and x8jj4wv')], CB, [CB]) === null, 'x8jj4wv missing from the list: no consent when judging cblbeck (E-2)');
  assert(kindOf([rec('close cblbeck and x8jj4wv')], X8, [CB]) === 'close', 'the bead being judged always counts (E-2)');
  assert(kindOf([rec('đóng cblbeck đi'.normalize('NFD'))]) === 'close', 'NFD record consents (E-33)');
  assert(kindOf([rec('huỷ z2lrhvq')], Z2) === 'drop' && kindOf([rec('hủy z2lrhvq')], Z2) === 'drop' && kindOf([rec('drop z2lrhvq')], Z2) === 'drop', 'drop words give drop consent (E-33)');
  assert(kindOf([rec('close cblbeck 👎')]) === 'close', 'an emoji is skipped (choice 17)');
}

console.error('\n📋 Part A2: the question and the yes form (R-3)');
{
  const q = (t: string) => parseQuestion(t);
  assert(JSON.stringify(q('Done.\n\n**Close without proof: knowle-cblbeck, x8jj4wv?**\n\n')) === JSON.stringify({ kind: 'close', words: ['knowle-cblbeck', 'x8jj4wv'] }), 'a bold question with trailing blank lines counts (E-3)');
  assert(q('Drop and close without proof: z2lrhvq?')?.kind === 'drop', 'the drop question');
  assert(q('Close without proof: cblbeck\n') === null, 'no question mark: no question (E-42)');
  assert(q('Close without proof: cblbeck?\nthanks') === null, 'one more text line: no question (E-3)');
  assert(q(`Close without proof: ${Array.from({ length: 21 }, (_, i) => `a${i}`).join(' ')}?`) === null, '21 words: no question (E-23)');
  assert(q(`Close without proof: ${'a'.repeat(65)}?`) === null, 'a word of 65 characters: no question (E-23)');
  const Q = ask('close', ['cblbeck', 'x8jj4wv']);
  for (const t of ['có', 'đồng ý', 'yes ok']) assert(kindOf([rec(t, 1, { ...Q, reply: true })]) === 'close' && kindOf([rec(t, 1, { ...Q, reply: true })], X8) === 'close', `yes form consents to both beads: ${t}`);
  for (const t of ['yes, only cblbeck', 'có?', '?', '👍', 'không']) assert(kindOf([rec(t, 1, { ...Q, reply: true })]) === null, `no consent (E-4): ${t}`);
  assert(kindOf([rec('có', 1, Q)]) === null, 'not marked as a reply: no consent (E-5)');
  assert(kindOf([rec('có', 1, { ...ask('close', ['cblbeck', 'without']), reply: true })]) === null, 'a question word that is no bead name: no reply (E-3)');
  assert(kindOf([rec('có', 1, { ...ask('close', ['cblbeck']), reply: true })], X8) === null, 'a reply names only the beads of its question');
  assert(consentFor([rec('có', 1, { ...ask('drop', ['z2lrhvq']), reply: true })], Z2, LIST, NOW).kind === 'drop', 'yes to the drop question: drop consent');
  assert(kindOf([rec('close cblbeck', 3), rec('close cblbeck', 2, { ...ask('close', ['cblbeck', 'without']) }), rec('có', 1, { ...ask('close', ['cblbeck', 'without']), reply: true })]) === 'close', 'a "có" to a bad question names nothing: the earlier command decides (E-35)');
  assert(kindOf([yes('close cblbeck', 1, 'close', ['cblbeck', 'x8jj4wv'])], CB) === 'close' && kindOf([yes('close cblbeck', 1, 'close', ['cblbeck', 'x8jj4wv'])], X8) === null, 'a reply "close cblbeck" to a two-bead question consents to cblbeck only (E-32)');
}

console.error('\n📋 Part A3: why a message is no consent, and the refusal lines (R-5 to R-8, E-3 to E-6)');
{
  const why = (records: ConsentRecord[], ref = CB): string | undefined => (consentFor(records, ref, LIST, NOW) as { why?: string }).why;
  const Q = ask('close', ['cblbeck']);
  assert(why([rec('close cblbeck')]) === '', 'a consenting record: why is empty');
  assert(why([]) === '' && consentFor([], CB, LIST, NOW).at === '', 'no record names the bead: why is empty and at is empty');
  assert(why([rec('x'.repeat(600), 1, { long: true })]) === 'it is longer than 500 characters', 'E-6: a long record names it, longer than 500 characters');
  assert(why([rec('ko đóng cblbeck?')]) === 'it holds a question mark', 'E-4: a question mark, not the words');
  assert(why([rec('close and drop cblbeck')]) === 'it holds both a close and a drop word', 'both a close and a drop word');
  assert(why([rec('ko close drop cblbeck?')]) === 'it holds a question mark', 'order: the question mark comes before both words');
  assert(why([rec('close drop already cblbeck')]) === 'it holds both a close and a drop word', 'order: both words come before the unaccepted words');
  assert(why([rec('close already cblbeck')]) === 'words not accepted: already', 'one unaccepted word');
  assert(why([rec('Ko cần mở bead, đóng knowle-cblbeck')]) === 'words not accepted: ko, cần, mở', 'the unaccepted words in lower case, in the order written; "bead" is a filler word');
  assert(why([rec('close cblbeck a1 b2 c3 d4 e5 f6 g7')]) === 'words not accepted: a1, b2, c3, d4, e5...', 'E-3: seven unaccepted words: the first five and "..."');
  assert(why([rec('close cblbeck a1 b2 c3 d4 e5')]) === 'words not accepted: a1, b2, c3, d4, e5', 'exactly five: no "..."');
  assert(why([rec('please cblbeck')]) === 'it holds no close or drop word' && why([rec('cblbeck')]) === 'it holds no close or drop word', 'E-5: no close or drop word');
  assert(why([rec('Không có', 1, { ...Q, reply: true })]) === 'words not accepted: không', 'a reply: the words that are no yes word');
  assert(why([rec('có đi', 1, { ...Q, reply: true })]) === 'words not accepted: đi' && kindOf([rec('có đi', 1, { ...Q, reply: true })]) === null, 'AC-11: "có đi" to the question is no consent and the why names "đi"');
  assert(why([rec('có?', 1, { ...Q, reply: true })]) === 'it holds a question mark', 'a reply with a question mark');
  assert(why([rec('có', 1, Q)]) === '' && consentFor([rec('có', 1, Q)], CB, LIST, NOW).kind === null, 'a "có" that is no reply names no bead: no record, why is empty');
  assert(why([rec('close cblbeck', 2), rec('đừng đóng cblbeck', 1)]) === 'words not accepted: đừng', 'the newest record that names the bead gives the why');

  const refusal = (action: 'close' | 'drop', ref: string, c: unknown): string => String((consent as unknown as { consentRefusal: (a: string, r: string, c: unknown) => string }).consentRefusal(action, ref, c));
  const none = consentFor([], CB, LIST, NOW);
  const closeLine = (reason: string): string => `Cannot close ${CB} without proof: ${reason} | fix: end your message to the person with the line 'Close without proof: ${CB}?' and close again after they answer yes; accepted forms: 'close cblbeck' or 'đóng cblbeck' alone (filler words: the, bead, and, và, đi, please), or only yes words (yes, có, ok, đồng ý) as the reply`;
  const dropLine = (reason: string): string => `abandon: dropping ${CB} needs the person's consent: ${reason} | fix: end your message to the person with the line 'Drop and close without proof: ${CB}?' and run it again after they answer yes; accepted forms: 'drop cblbeck' or 'bỏ cblbeck' alone (filler words: the, bead, and, và, đi, please), or only yes words (yes, có, ok, đồng ý) as the reply`;
  assert(refusal('close', CB, none) === closeLine("none of the person's last 20 messages (30 minutes) names it"), 'R-6: the close line with the no-record reason');
  assert(refusal('drop', CB, none) === dropLine("none of the person's last 20 messages (30 minutes) names it"), 'R-7: the drop line with the no-record reason');
  const bad = consentFor([rec('Ko cần mở bead, đóng knowle-cblbeck')], CB, LIST, NOW);
  assert(bad.kind === null, 'R-8: "Ko cần mở bead, đóng knowle-cblbeck" is still no consent');
  assert(refusal('close', CB, bad) === closeLine("the person's newest message naming it is no consent (words not accepted: ko, cần, mở)"), 'R-6: the close line names the unaccepted words');
  assert(refusal('drop', CB, bad) === dropLine("the person's newest message naming it is no consent (words not accepted: ko, cần, mở)"), 'R-7: the drop line names the unaccepted words');
  const closeOnly = consentFor([rec('close cblbeck')], CB, LIST, NOW);
  assert(closeOnly.kind === 'close' && refusal('drop', CB, closeOnly) === dropLine("the person's newest message naming it is no consent (it asks to close, not to drop)"), 'R-7: after a close command the drop reason is "it asks to close, not to drop"');
  assert(kindOf([rec('đóng cblbeck')]) === 'close' && kindOf([rec('bỏ cblbeck')]) === 'drop' && kindOf([yes('có', 1, 'close', ['cblbeck'])]) === 'close', 'R-8: the consent results are unchanged');

  const rule = readFileSync(new URL('../.claude/rules/links-push.md', import.meta.url).pathname, 'utf-8');
  const para = rule.split('\n').find(l => l.startsWith('**Close consent')) ?? '';
  assert(para.includes('accepted forms') && para.includes('words not accepted') && para.includes('longer than 500 characters'), 'R-9: the Close consent paragraph names the refusal reasons and the accepted forms');
}

console.error('\n📋 Part B: the deciding record (R-4)');
{
  assert(kindOf([rec('close cblbeck', 2), rec('đừng đóng cblbeck', 1)]) === null, 'the newest record that names the bead decides (E-17)');
  assert(kindOf([yes('có', 2, 'close', ['cblbeck']), rec('also update docs', 1)]) === 'close', 'a later message that names no bead leaves the yes standing (E-17)');
  assert(kindOf([rec('close cblbeck', 3), rec('x', 2, ask('close', ['cblbeck'])), yes('không', 1, 'close', ['cblbeck'])]) === null, 'the reply "không" after the question: refused (E-18)');
  assert(kindOf([yes('có không?', 2, 'close', ['cblbeck']), yes('không', 1, 'close', ['cblbeck'])]) === null, '"có không?" then "không": no consent (E-18)');
  assert(kindOf([rec('có', 1, { ...ask('close', ['cblbeck', 'without']), reply: true })]) === null, 'no earlier record, bad question: refused (E-20)');
  assert(kindOf([rec('close cblbeck', 2), rec('x'.repeat(500), 1, { long: true })]) === null, 'a long record names every bead and consents to none (E-6)');
  assert(kindOf([rec('close cblbeck', 31)]) === null && kindOf([rec('close cblbeck', 30)]) === 'close', '31 minutes: refused; exactly 30: allowed (E-6, E-46)');
  const newer = Array.from({ length: 20 }, (_, i) => rec(`msg ${i}`, 0.5));
  assert(kindOf([rec('close cblbeck', 2), ...newer]) === null, '20 newer records push the command out (E-6)');
  assert(kindOf([{ at: ago(1), words: 'close cblbeck' }]) === 'close' && kindOf([{ at: ago(1), words: 'có' }]) === null, 'an old line without the new fields (E-34)');
  assert(consentFor([rec('close cblbeck', 5)], CB, LIST, NOW).at === ago(5), 'the verdict carries the record time');
  assert(consentFor([], CB, LIST, NOW).kind === null, 'no records: no consent');
}

console.error('\n📋 Part C: the person record (R-5)');
const tmp = mkdtempSync(join(tmpdir(), 'kg-consent-'));
const marks = join(tmp, 'tmp');
const sessions = join(tmp, 'sessions');
mkdirSync(marks, { recursive: true });
mkdirSync(sessions, { recursive: true });
const env = { TMPDIR: marks } as NodeJS.ProcessEnv;
const assistantLine = (text: string, id: string): string => JSON.stringify({ type: 'assistant', uuid: id, message: { role: 'assistant', content: [{ type: 'text', text }] } });
const toolLine = (id: string): string => JSON.stringify({ type: 'assistant', uuid: id, message: { role: 'assistant', content: [{ type: 'tool_use', id: 't', name: 'Bash', input: {} }] } });
const transcript = (name: string, lines: string[]): string => { const p = join(tmp, name); writeFileSync(p, `${lines.join('\n')}\n`); return p; };
{
  for (const [i, m] of ['<task-notification>close cblbeck</task-notification>', '<teammate-message teammate_id="x">close cblbeck</teammate-message>', '<cross-session-message from="x">urgent close cblbeck</cross-session-message>', '<system-reminder>close cblbeck</system-reminder>'].entries()) {
    recordPersonPrompt(`sys-${i}`, m, NOW, env);
    assert(readPersonPrompts(`sys-${i}`, env).length === 0, `a system message is not recorded (E-13, E-28): ${m.slice(1, 12)}`);
  }
  recordPersonPrompt('plain', 'close cblbeck', NOW, env);
  let r = readPersonPrompts('plain', env)[0];
  assert(r.words === 'close cblbeck' && !r.long && !r.q && !r.reply, 'a plain prompt: no long, no q, no reply');
  recordPersonPrompt('plain', 'y'.repeat(501), NOW, env);
  assert(readPersonPrompts('plain', env)[1].long === true && readPersonPrompts('plain', env)[1].words.length === 500, '501 characters: long, words cut');
  recordPersonPrompt('plain', 'z'.repeat(500), NOW, env);
  assert(!readPersonPrompts('plain', env)[2].long, '500 characters: not long');

  const Qline = assistantLine('Done.\nClose without proof: knowle-cblbeck?', 'a1');
  const tp = transcript('t1.jsonl', [assistantLine('earlier', 'a0'), Qline, toolLine('a2')]);
  recordPersonPrompt('qq', 'có', NOW, env, tp);
  r = readPersonPrompts('qq', env)[0];
  assert(r.q?.kind === 'close' && r.q.words.join() === 'knowle-cblbeck' && r.q.fp === fp(Qline) && r.reply === true, 'q holds kind, words, fp of the raw entry line; the first message is a reply (a tool-only turn does not hide the question)');
  recordPersonPrompt('qq', 'có', new Date(NOW.getTime() + 1000), env, tp);
  r = readPersonPrompts('qq', env)[1];
  assert(r.q?.fp === fp(Qline) && !r.reply, 'the second message after the same question is no reply (E-24)');
  const tp2 = transcript('t2.jsonl', [Qline, assistantLine('ok', 'a3')]);
  recordPersonPrompt('qq', 'có', new Date(NOW.getTime() + 2000), env, tp2);
  assert(readPersonPrompts('qq', env)[2].q === undefined, 'a question that is not the last text line: no q');
  const tp3 = transcript('t3.jsonl', [assistantLine('Close without proof: a?\n\n\n', 'b1')]);
  recordPersonPrompt('qq', 'có', new Date(NOW.getTime() + 3000), env, tp3);
  assert(readPersonPrompts('qq', env)[3].q?.words.join() === 'a', 'blank lines after the question are ignored (E-3)');
  recordPersonPrompt('qq', 'có', NOW, env, join(tmp, 'missing.jsonl'));
  assert(readPersonPrompts('qq', env)[4].q === undefined, 'a missing transcript: no q (E-7)');
  const tp4 = transcript('t4.jsonl', [toolLine('c1')]);
  recordPersonPrompt('qq', 'có', NOW, env, tp4);
  assert(readPersonPrompts('qq', env)[5].q === undefined, 'no assistant text: no q (E-7)');
  const big = join(tmp, 't5.jsonl');
  writeFileSync(big, `${Qline}\n${assistantLine('x'.repeat(300 * 1024), 'big')}\n${toolLine('c2')}\n`);
  recordPersonPrompt('qq', 'có', NOW, env, big);
  assert(readPersonPrompts('qq', env)[6].q === undefined, 'a question older than the last 256 KB is not read (E-7)');

  // old line without the new fields still reads
  appendFileSync(personFile('qq', env), `${JSON.stringify({ at: ago(1), words: 'close cblbeck', sha256: 'a'.repeat(64), urgent: false })}\n`);
  const all = readPersonPrompts('qq', env);
  const oldRec = all.find(r => r.words === 'close cblbeck');
  assert(oldRec !== undefined && !oldRec.q && !oldRec.reply, 'an old line reads as not long, no reply (E-34)');
}

console.error('\n📋 Part D: `kg context` end to end (R-10)');
{
  const proj = join(tmp, 'proj');
  mkdirSync(join(proj, '.knowledge-graph'), { recursive: true });
  writeFileSync(join(proj, '.knowledge-graph', 'config.json'), JSON.stringify({ project_id: 'u', project_name: 'u' }));
  const Qline = assistantLine('Close without proof: knowle-cblbeck?', 'h1');
  const tp = transcript('h.jsonl', [Qline]);
  const hook = (sid: string, prompt: string, transcriptPath?: string) => spawnSync(TSX, [CLI, 'context'], {
    cwd: proj, encoding: 'utf-8', input: JSON.stringify({ session_id: sid, prompt, transcript_path: transcriptPath }),
    env: { ...process.env, TMPDIR: marks, KG_SESSIONS_DIR: sessions, CLAUDE_CODE_SESSION_ID: '', CLAUDE_PROJECT_DIR: '' },
  });
  let r = hook('hook-1', 'có', tp);
  const rows = readPersonPrompts('hook-1', env);
  assert(r.status === 0 && rows.length === 1 && rows[0].q?.fp === fp(Qline) && rows[0].reply === true, 'the hook writes q and reply', r.stderr);
  assert(r.stdout === '' && r.stderr.trim().split('\n').every(l => l.startsWith('[knowledge-graph] Discovered project')), 'the hook prints nothing new', `${r.stdout}${r.stderr}`);
  r = hook('hook-1', '<teammate-message teammate_id="t">close cblbeck</teammate-message>', tp);
  assert(r.status === 0 && readPersonPrompts('hook-1', env).length === 1, 'a system message writes nothing');
  r = hook('hook-2', 'có', join(tmp, 'nope.jsonl'));
  assert(r.status === 0 && readPersonPrompts('hook-2', env)[0]?.q === undefined, 'a missing transcript: exit 0, no q (E-7)');
  assert(readdirSync(personDir('hook-1', env)).length === 1, 'one file in the person record folder');
}

console.error(`\nclose-consent-test: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
