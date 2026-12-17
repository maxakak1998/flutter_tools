#!/usr/bin/env npx tsx

/**
 * Pure pieces of the hook injections (knowle-qkylt3j): hookBlock order and layout, the goal line cut,
 * namedBeads, staleLine and closeCountLine, readsAsStandingRule. No daemon, no CLI.
 */

import { join } from 'path';
import { mkdtempSync, mkdirSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { hookBlock, cutBytes, cutChars } from '../src/hook-block.js';
import { goalItems, goalLineItem, namedBeads, staleLine, closeCountLine, type GoalRecord } from '../src/goal-store.js';
import { readsAsStandingRule, isSystemMessage } from '../src/pr/person-prompt.js';

let passed = 0;
let failed = 0;
function assert(ok: boolean, name: string, detail?: string): void {
  if (ok) { console.error(`  ✅ ${name}`); passed++; } else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

console.error('\nhookBlock');
const b = hookBlock('start', [['Session', 'abc'], ['Goal', 'g'], ['Check', 'one'], ['Check', 'two\ndeeper'], ['Goal', '']]);
assert(b === '<kg hook="start">\nGoal: g\nCheck: one\n  two\n    deeper\nSession: abc\n</kg>', 'labels in fixed order, first item on the label line, further items as list lines, extra lines two spaces deeper', JSON.stringify(b));
assert(hookBlock('x', []) === '' && hookBlock('x', [['Goal', '  \n ']]) === '', 'E-16: no item gives the empty string');
const safe = hookBlock('x', [['Next', 'see </kg> and <kg hook="y">\nline two']]);
assert(safe.split('\n').filter((l) => l === '</kg>').length === 1 && safe.includes('</ kg>') && safe.includes('< kg'), 'E-29: injected </kg> and <kg are defused, the block ends once', safe);
assert(!/^#/m.test(b) && !b.includes('**'), 'no heading and no bold');
const ap = hookBlock('start', [['Session', 's'], ['Approvals', 'epic 1a2b3c4d pending, no wait'], ['Packet', 'p'], ['Step', 't']]);
assert(ap === '<kg hook="start">\nPacket: p\nApprovals: epic 1a2b3c4d pending, no wait\nStep: t\nSession: s\n</kg>', 'board-approvals: the label Approvals prints after Packet and before Step', JSON.stringify(ap));
const st = hookBlock('stop', [['Approval', 'epic 1a2b3c4d is pending and no wait runs | fix: kg change wait 1a2b3c4d']]);
assert(st === '<kg hook="stop">\nApproval: epic 1a2b3c4d is pending and no wait runs | fix: kg change wait 1a2b3c4d\n</kg>', 'board-approvals: the label Approval makes the stop block', JSON.stringify(st));

console.error('\nCuts');
const vi = 'Hoàn thành mọi bead mở để KG sẵn sàng sản xuất '.repeat(8);
assert(vi.length > 300, 'fixture goal is long');
const cut = cutBytes(vi, 154);
assert(Buffer.byteLength(cut) <= 154 && cut.endsWith('…') && !cut.includes('�'), 'E-17: cutBytes stays within the bytes, ends in …, splits no character', `${Buffer.byteLength(cut)}`);
assert(cutBytes('short', 154) === 'short', 'a short text is untouched');
const rec: GoalRecord = { goal: vi, session_id: 's', set_at: new Date().toISOString() };
const line = hookBlock('edit', [goalLineItem(rec)]).split('\n')[1];
assert(Buffer.byteLength(line) <= 160 && line.startsWith('Goal: ') && line.endsWith('…'), 'E-17: the edit goal line is at most 160 bytes with its label', `${Buffer.byteLength(line)}`);
const multi = hookBlock('edit', [goalLineItem({ ...rec, goal: 'one\ntwo\nthree' })]);
assert(multi.split('\n').filter((l) => l.startsWith('Goal:')).length === 1 && multi.split('\n').length === 3, 'E-42: a goal with line breaks prints exactly one Goal line');
const hit = cutChars('x'.repeat(180), 100);
assert(Array.from(hit).length === 100 && hit.endsWith('…'), 'E-41: a hit summary is cut to 100 characters ending in …');

console.error('\nGoal items');
const items = goalItems({ ...rec, goal: 'G', done_criteria: 'D', non_goals: 'N', rules: 'R1\nR2' }, Date.now());
const gb = hookBlock('start', items);
assert(gb.includes('Goal: G\n  Done when: D\n  Not in scope: N\n  Source: set by agent'), 'goal then done-when, not-in-scope, source as list lines', gb);
assert(/Rules: R1\n {2}R2/.test(gb), 'a multi-line rules text: first line on the label line, the rest as list lines', gb);

console.error('\nnamedBeads and stale');
const kg = mkdtempSync(join(tmpdir(), 'kg-hb-'));
mkdirSync(join(kg, 'sync', 'chunks'), { recursive: true });
const bead = (id: string, ref: string, status: string) => writeFileSync(join(kg, 'sync', 'chunks', `${id}.json`), JSON.stringify({ issue_ref: ref, issue_status: status, summary: ref }));
const refs = ['x8jj4wv', 'cblbeck', '0xlvmyk', 'qkylt3j', 'z2lrhvq', 'mpcaifm', 'zi4muuv', 'uykhm7y'];
refs.forEach((r, i) => bead(`b${i}`, `knowle-${r}`, 'open'));
const umbrella: GoalRecord = { goal: 'Finish every open KG bead: x8jj4wv, cblbeck, 0xlvmyk, knowle-qkylt3j, z2lrhvq, mpcaifm, zi4muuv, and a because version', done_criteria: 'RULES here', session_id: 's', set_at: new Date().toISOString() };
const named = namedBeads(umbrella, kg)!;
assert(named.length === 7 && named.every((n) => !n.closed), 'R-4: full refs and 7-char parts that are beads are named', JSON.stringify(named.map((n) => n.ref)));
assert(!named.some((n) => n.ref.includes('because') || n.ref.includes('version')) && !named.some((n) => n.ref === 'knowle-uykhm7y'), 'E-6: words that are no bead, and beads the goal does not name, are not named');
assert(namedBeads(umbrella, join(kg, 'nowhere')) === null, 'E-7: an unreadable sync folder is unknown (null)');
const now = Date.parse(umbrella.set_at);
const withClosed = (n: number): typeof named => named.map((b, i) => ({ ...b, closed: i < n }));
assert(staleLine(umbrella, withClosed(3), now + 2 * 3_600_000) === null, 'E-32: 3 of 7 closed and 2 hours old: no line');
assert(staleLine(umbrella, withClosed(4), now) === '4 of 7 named beads closed: goal_set to refresh, or goal_clear', 'count form');
const h = (x: number) => now + x * 3_600_000;
assert(staleLine(umbrella, withClosed(0), h(23)) === null, 'E-32: 23 hours gives none');
assert(staleLine(umbrella, withClosed(0), h(24)) === 'goal set 24 hours ago: goal_set to refresh, or goal_clear', 'E-32/E-36: age form at 24 hours, no count');
assert(staleLine(umbrella, withClosed(1), h(26)) === 'goal set 26 hours ago: goal_set to refresh, or goal_clear', 'E-36: one closed and 26 hours old gives the age line only');
assert(staleLine(umbrella, withClosed(0), h(47))!.includes('47 hours') && staleLine(umbrella, withClosed(0), h(48))!.includes('2 days') && staleLine(umbrella, withClosed(0), h(71))!.includes('2 days'), 'E-32: 47 hours, 48 hours (2 days), 71 hours (2 days)');
assert(staleLine(umbrella, withClosed(5), h(26)) === '5 of 7 named beads closed, goal set 26 hours ago: goal_set to refresh, or goal_clear', 'E-9: count and age on one combined line');
assert(staleLine({ ...umbrella, set_at: 'garbage' }, withClosed(5), now) === '5 of 7 named beads closed: goal_set to refresh, or goal_clear', 'E-10: an unparsable set_at skips the time test');
assert(staleLine({ ...umbrella, set_at: 'garbage' }, withClosed(0), h(99)) === null, 'E-10: no age line for an unparsable set_at');
assert(staleLine(umbrella, null, h(25)) === 'goal set 25 hours ago: goal_set to refresh, or goal_clear', 'a goal with unknown beads uses the time test only');
assert(closeCountLine(umbrella, withClosed(1), now) === '1 of 7 named beads closed', 'E-23: the first close prints the bare count');
assert(closeCountLine(umbrella, withClosed(4), now) === '4 of 7 named beads closed: goal_set to refresh, or goal_clear', 'E-34: a count stale by count carries the request');
assert(closeCountLine(umbrella, withClosed(1), h(26)) === '1 of 7 named beads closed, goal set 26 hours ago: goal_set to refresh, or goal_clear', 'E-34: stale by age');

console.error('\nreadsAsStandingRule');
for (const m of ['từ giờ không được retry test', 'From now on always run the full suite', 'must-have test first', 'these are the rules', 'từ nay dùng sonnet', 'từ bây giờ chạy full suite', 'luôn luôn ghi decision', 'bắt buộc có test đỏ trước', 'quy tắc mới: tự approve', 'phải chạy full suite', 'có phải test fail nhưng phải chạy lại', 'do not ever skip a test', 'this is a rule', 'từ giờ'.normalize('NFD') + ' chạy', 'never retry', 'đúng phải không, từ giờ luôn chạy full suite']) {
  assert(readsAsStandingRule(m), `E-13 matches: ${m}`);
}
for (const m of ['phải không?', 'đúng phải không', 'có phải test fail không', 'chạy lại phải ko', 'Should we always retry?', 'the rulers moved nevertheless', '<task-notification>always</task-notification>', '<cross-session-message from="x">từ giờ</cross-session-message>', 'chạy test tiếp đi', 'ok']) {
  assert(!readsAsStandingRule(m), `E-13 no match: ${m}`);
}
assert(isSystemMessage('  <cross-session-message x>') && isSystemMessage('<system-reminder>') && !isSystemMessage('hello <task-notification>'), 'isSystemMessage covers the four tags at the start');

console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
