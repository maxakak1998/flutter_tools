#!/usr/bin/env npx tsx
/**
 * A review can end with a recorded ruling, counts its rounds against the cap, keeps one number per finding and names the
 * build that made it (packet review-rulings, bead knowle-3efwtik, decision 2b577b09). Cases E-1 to E-18 of its OUTPUT.md:
 *   E-1 to E-4   one P-number per finding for its whole history (old records numbered by position)
 *   E-5 to E-10  rulings: `--rule P<n>=<decision id>`, refusals, a changed passage, a replaced ruling, repeats of a ruled finding
 *   E-11, E-12   `round <n> of <cap>` and the `next:` text
 *   E-13         `kg_commit` in the record
 *   E-14         the command line
 *   E-15, E-17   the review prompt and the docs
 *   E-16         an earlier record with no round counts as round 1
 * No model is ever started (scripts/fixtures/fake-runner.mjs). New exports are reached through a namespace import and option
 * objects, so on the code before this change a missing export or an ignored option fails only the cases that use it.
 * Usage: npx tsx scripts/review-rulings-test.ts
 */
import { writeExe } from './fixtures/exe.js';
import { spawnSync } from 'child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { TSX, CLI, makeGoodPacketCopy, epicDescription, FIX_TITLE, type GoodPacket } from './fixtures/pr-fixture.js';
import { reviewAnswer } from './fixtures/review-answer.js';
import * as AR from '../src/pr/agent-review.js';
import type { ReviewKind, ReviewRecord, ReviewRun } from '../src/pr/agent-review.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const REPO = new URL('..', import.meta.url).pathname;
const FAKE = join(REPO, 'scripts', 'fixtures', 'fake-runner.mjs');
const NODE_BIN = mkdtempSync(join(tmpdir(), 'kg-rul-node-'));
symlinkSync(process.execPath, join(NODE_BIN, 'node'));
const NODE_PATH = `${NODE_BIN}:/usr/bin:/bin`;
function fakeClaudePath(g: GoodPacket): string {
  const bin = join(g.repo.tmp, 'bin');
  writeExe(join(bin, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`);
  return `${bin}:${NODE_PATH}`;
}
const finding = (sev: string, title: string, quote?: string): string[] => [`* [${sev}] ${title}`, ...(quote !== undefined ? [`* Evidence: "${quote}"`] : []), '* Expected: say it better'];
const A = 'Alpha rule: the system keeps every record for ninety days.';
const B = 'Beta rule: a user may export one file at a time.';
const B2 = 'Beta rule: a user may export many files at a time.';
const C = 'Gamma rule: the export file is deleted after one day.';
const C2 = 'Gamma rule: the export file is deleted after two days.';
const epicOf = (tag: string, lines: string[] = [A, B, C]): string => `# Rulings ${tag} export audit\n${lines.join('\n')}`;

interface Decision { id?: string; sync_id: string }
const D1: Decision = { id: 'dd11aa22', sync_id: 'abcdef12-0000-4000-8000-000000000001' };
const D2: Decision = { id: 'dd22bb33', sync_id: 'bbbb2222-0000-4000-8000-000000000002' };
const X1: Decision = { sync_id: 'cccc3333-0000-4000-8000-00000000000a' };
const X2: Decision = { sync_id: 'cccc3333-0000-4000-8000-00000000000b' };
const DECISIONS = [D1, D2, X1, X2];

interface RunO { text: string; epic?: string; source: string; answers?: Record<string, string>; rulings?: Record<string, string>; decisions?: Decision[]; pkgDir?: string }
interface Harness {
  run(kind: ReviewKind, texts: string[], o: RunO): Promise<ReviewRun>;
  files(): Record<string, string>;
  starts(): number;
}
function harness(g: GoodPacket): Harness {
  const log = join(g.repo.tmp, 'fake.log');
  const answers = join(g.repo.tmp, 'answers.json');
  const copy = join(g.repo.tmp, 'copy');
  const P = fakeClaudePath(g);
  return {
    async run(kind, texts, o) {
      writeFileSync(answers, JSON.stringify(texts));
      rmSync(log, { force: true }); rmSync(copy, { recursive: true, force: true });
      return AR.runReview({
        kgDir: g.kgDir, settings: g.settings(), set: g.set(), kind, text: o.text, epic: o.epic ?? o.text, source: o.source, answers: o.answers,
        rulings: o.rulings, decisions: o.decisions, pkgDir: o.pkgDir,
        env: { PATH: P, FAKE_RUNNER_LOG: log, FAKE_RUNNER_ANSWERS: answers, FAKE_RUNNER_COPY_DIR: copy },
      } as never);
    },
    files() {
      const out: Record<string, string> = {};
      if (!existsSync(copy)) return out;
      for (const n of readdirSync(copy)) out[n] = readFileSync(join(copy, n), 'utf-8');
      return out;
    },
    starts: () => (existsSync(log) ? readFileSync(log, 'utf-8').split('\n').filter(x => x.includes('"argv"')).length : 0),
  };
}
type Fnd = ReviewRecord['findings'][number] & { id?: string; ruled?: string };
type Rec = Omit<ReviewRecord, 'findings'> & { findings: Fnd[]; last_id?: number; rulings?: Record<string, string>; max_rounds?: number; kg_commit?: string };
const rec = (g: GoodPacket, kind: ReviewKind, text: string): Rec | null => AR.readRecord(g.kgDir, kind, text) as Rec | null;
const countRecords = (g: GoodPacket): number => (existsSync(AR.reviewsDir(g.kgDir)) ? readdirSync(AR.reviewsDir(g.kgDir)).filter(n => n.endsWith('.json')).length : 0);
const ids = (r: Rec | null): string[] => (r?.earlier?.judgements ?? []).map(j => j.id);
const headings = (t: string | undefined): string[] => [...(t ?? '').matchAll(/^## (P\d+)\b/gm)].map(m => m[1]);

/** A record in the shape written before this change: no ids, no last_id, and no round unless given. */
function oldRecord(g: GoodPacket, text: string, source: string, findings: Array<{ title: string; quote: string }>, round?: number): void {
  const now = new Date().toISOString();
  AR.writeRecord(g.kgDir, {
    schema: 'kg-review/1', kind: 'epic', sha256: AR.textHash(text), status: 'pass', model_status: 'pass',
    findings: findings.map(f => ({ severity: 'medium', title: f.title, evidence: `"${f.quote}"`, expected: 'say it better', actual: '-', counted: true })),
    text: '', error: null, source, runner: 'claude', launcher: 'claude', model: 'opus', prompt_sha256: 'x', kg_version: '1.0.0', started_at: now, finished_at: now,
    reviewed_text: AR.normalizeText(text), ...(round ? { round } : {}),
  } as ReviewRecord);
}

/** `n` runs of one source: a first review with `first`, then n-1 re-reviews of the same text that keep `again` open (the last with `lastAnswers`). */
async function rounds(h: Harness, kind: ReviewKind, o: RunO, n: number, first: string[], again: string[], lastAnswers?: Record<string, string>): Promise<ReviewRun> {
  let r!: ReviewRun;
  for (let i = 1; i <= n; i++) r = await h.run(kind, [i === 1 ? reviewAnswer({ issues: first }) : reviewAnswer({ earlier: again })], { ...o, answers: i === n ? lastAnswers : undefined });
  return r;
}
const OPEN1 = ['* [P1] OPEN: still'];
const RULE_ID = 'abcdef12';

/** An Epic at the cap: a MEDIUM P1 open since round 1, answered "because" in round 4 (the earlier review of the next run is round 4 of 4). */
async function ruledBase(h: Harness, tag: string): Promise<{ o: RunO }> {
  const o: RunO = { text: epicOf(tag), source: `file-${tag}.md` };
  await rounds(h, 'epic', o, 4, finding('MEDIUM', 'Med one', B), OPEN1, { P1: 'because' });
  return { o };
}
/** The state after E-5: the ruling run itself (round 5). */
async function ruledState(h: Harness, tag: string): Promise<{ o: RunO; r: ReviewRun }> {
  const { o } = await ruledBase(h, tag);
  const r = await h.run('epic', [reviewAnswer()], { ...o, rulings: { P1: RULE_ID }, decisions: DECISIONS });
  return { o, r };
}

async function stable(g: GoodPacket, h: Harness): Promise<void> {
  console.error('\n📋 E-1 to E-4: one P-number per finding for its whole history');
  // E-1
  const t0 = epicOf('E1'); const t1 = epicOf('E1', [A, B, C2]);
  await h.run('epic', [reviewAnswer({ issues: [...finding('HIGH', 'High one', A), ...finding('MEDIUM', 'Med two', B)] })], { text: t0, source: 'e1.md' });
  await h.run('epic', [reviewAnswer({ earlier: ['* [P1] FIXED: ok', '* [P2] OPEN: still'], issues: finding('MEDIUM', 'Med three', C2) })], { text: t1, source: 'e1.md' });
  const before = countRecords(g);
  let r = await h.run('epic', [reviewAnswer()], { text: t1, source: 'e1.md', answers: { P1: 'x' } });
  assert(r.exitCode === 2 && /the numbers are P2, P3/.test(r.lines.join('\n')), 'E-1: round 3 refuses --answer P1 and names the numbers P2, P3', `${r.exitCode} ${r.lines.join(' / ')}`);
  assert(countRecords(g) === before, 'E-1: the refusal writes no record');
  r = await h.run('epic', [reviewAnswer({ earlier: ['* [P2] OPEN: still', '* [P3] OPEN: still'] })], { text: t1, source: 'e1.md' });
  const prev = h.files()['PREVIOUS_REVIEW.md'];
  assert(JSON.stringify(headings(prev)) === '["P2","P3"]', 'E-1: round 3 lists ## P2 and ## P3 and no ## P1', JSON.stringify(headings(prev)));
  assert(JSON.stringify(ids(rec(g, 'epic', t1))) === '["P2","P3"]', 'E-1: the round-3 judgement ids are P2 and P3', JSON.stringify(ids(rec(g, 'epic', t1))));

  // E-2: an old record is numbered by position and --answer P2 is accepted (passes on both codes)
  const t2 = epicOf('E2');
  oldRecord(g, t2, 'e2.md', [{ title: 'Old one', quote: A }, { title: 'Old two', quote: B }]);
  r = await h.run('epic', [reviewAnswer({ earlier: ['* [P1] OPEN: still', '* [P2] OPEN: still'] })], { text: t2, source: 'e2.md', answers: { P2: 'x' } });
  const p2 = h.files()['PREVIOUS_REVIEW.md'] ?? '';
  assert(r.exitCode !== 2 && JSON.stringify(headings(p2)) === '["P1","P2"]' && /Author's answer: x/.test(p2), 'E-2: an old record is numbered P1, P2 by position and --answer P2 is accepted', `${r.exitCode} ${p2}`);

  // E-3: the ids are stored; after P1 is fixed P2 and P3 keep their numbers
  const t3 = epicOf('E3'); const t3b = epicOf('E3', [A, B, C2]);
  oldRecord(g, t3, 'e3.md', [{ title: 'Old one', quote: A }, { title: 'Old two', quote: B }]);
  await h.run('epic', [reviewAnswer({ earlier: ['* [P1] OPEN: still', '* [P2] OPEN: still'], issues: finding('MEDIUM', 'New three', C2) })], { text: t3b, source: 'e3.md' });
  const r3 = rec(g, 'epic', t3b);
  assert(JSON.stringify(r3?.findings.map(f => f.id)) === '["P1","P2","P3"]' && r3?.last_id === 3, 'E-3: ids P1, P2 on the carried findings, P3 on the new one, last_id 3', JSON.stringify({ ids: r3?.findings.map(f => f.id), last: r3?.last_id }));
  await h.run('epic', [reviewAnswer({ earlier: ['* [P1] FIXED: ok', '* [P2] OPEN: still', '* [P3] OPEN: still'] })], { text: t3b, source: 'e3.md' });
  await h.run('epic', [reviewAnswer({ earlier: ['* [P2] OPEN: still', '* [P3] OPEN: still'] })], { text: t3b, source: 'e3.md' });
  const r3c = rec(g, 'epic', t3b);
  assert(JSON.stringify(headings(h.files()['PREVIOUS_REVIEW.md'])) === '["P2","P3"]' && JSON.stringify(r3c?.findings.map(f => f.id)) === '["P2","P3"]' && r3c?.last_id === 3, 'E-3: after P1 is fixed P2 and P3 keep their numbers and last_id stays 3', JSON.stringify({ h: headings(h.files()['PREVIOUS_REVIEW.md']), ids: r3c?.findings.map(f => f.id), last: r3c?.last_id }));

  // E-4: a LOW finding and a new MEDIUM outside the changes get no id and do not move last_id
  const t4 = epicOf('E4');
  await h.run('epic', [reviewAnswer({ issues: finding('MEDIUM', 'Med one', A) })], { text: t4, source: 'e4.md' });
  await h.run('epic', [reviewAnswer({ earlier: OPEN1, issues: [...finding('LOW', 'Low one'), ...finding('MEDIUM', 'Outside', B)] })], { text: t4, source: 'e4.md' });
  const r4 = rec(g, 'epic', t4);
  const un = (r4?.findings ?? []).filter(f => !f.carried);
  assert(r4?.last_id === 1 && un.length === 2 && un.every(f => f.id === undefined), 'E-4: the LOW and the not-counted MEDIUM have no id, last_id stays 1', JSON.stringify({ last: r4?.last_id, ids: r4?.findings.map(f => f.id) }));
}

async function rulings(g: GoodPacket, h: Harness): Promise<void> {
  console.error('\n📋 E-5 to E-10, E-16, E-18: rulings');
  // E-5
  const { o: o5, r } = await ruledState(h, 'E5');
  const rc = rec(g, 'epic', o5.text);
  const p = h.files()['PREVIOUS_REVIEW.md'] ?? '';
  const j = rc?.earlier?.judgements[0];
  assert(!/## P1/.test(p), 'E-5: PREVIOUS_REVIEW.md has no ## P1', p);
  assert(j?.id === 'P1' && j?.verdict === ('ruled' as never) && j?.reason === `ruled by decision ${RULE_ID}`, 'E-5: the judgement is ruled with its reason', JSON.stringify(j));
  const f = rc?.findings.find(x => x.id === 'P1');
  assert(f?.ruled === D1.sync_id && f?.answer === 'because' && f?.title === 'Med one' && rc?.rulings?.P1 === D1.sync_id, 'E-5: the carried P1 holds ruled, its earlier answer and its text; the record holds rulings', JSON.stringify({ f, rulings: rc?.rulings }));
  assert(r.lines.some(l => l.includes(`P1 [medium, ruled by decision ${RULE_ID}]`)), 'E-5: the printed mark', r.lines.join(' / '));
  assert(/round 5, past the cap of 4:/.test(r.lines[0] ?? ''), 'E-5: round 5, past the cap of 4', r.lines[0]);
  assert(/Converged: yes/.test(r.lines[1] ?? '') && /1 ruled/.test(r.lines[1] ?? '') && rc?.converged === true, 'E-5: Converged: yes naming 1 ruled, and the record converged is true', `${r.lines[1]} ${rc?.converged}`);

  // E-6: every refusal exits 2, starts no runner and writes no record
  const refuse = async (name: string, kind: ReviewKind, o: RunO, re: RegExp): Promise<void> => {
    const n = countRecords(g);
    const x = await h.run(kind, [reviewAnswer()], o);
    assert(x.exitCode === 2 && re.test(x.lines.join('\n')) && h.starts() === 0 && countRecords(g) === n && x.record === null, `E-6: ${name}`, `${x.exitCode} starts=${h.starts()} ${x.lines.join(' / ')}`);
  };
  const six: RunO = { text: epicOf('E6a'), source: 'e6a.md' };
  await rounds(h, 'epic', six, 4, [...finding('HIGH', 'High one', A), ...finding('MEDIUM', 'Med two', B)], ['* [P1] OPEN: still', '* [P2] OPEN: still']);
  await refuse('a HIGH finding', 'epic', { ...six, rulings: { P1: RULE_ID }, decisions: DECISIONS }, /--rule P1: a ruling takes only a MEDIUM finding; P1 is HIGH \| fix: /);
  await refuse('an id of 7 characters', 'epic', { ...six, rulings: { P2: 'abcdef1' }, decisions: DECISIONS }, /--rule P2=abcdef1: a decision id has at least 8 characters \| fix: /);
  await refuse('an unknown decision', 'epic', { ...six, rulings: { P2: 'deadbeef' }, decisions: DECISIONS }, /--rule P2=deadbeef: no decision with this id is known \| fix: /);
  await refuse('an id of two decisions', 'epic', { ...six, rulings: { P2: 'cccc3333' }, decisions: DECISIONS }, /--rule P2=cccc3333: 2 decisions start with this id \| fix: /);
  await refuse('an answer and a ruling for one number', 'epic', { ...six, rulings: { P2: RULE_ID }, answers: { P2: 'x' }, decisions: DECISIONS }, /--rule P2 and --answer P2: a finding takes an answer or a ruling, not both \| fix: /);
  await refuse('an unknown P-number', 'epic', { ...six, rulings: { P9: RULE_ID }, decisions: DECISIONS }, /--rule P9: no such earlier finding/);
  const three: RunO = { text: epicOf('E6b'), source: 'e6b.md' };
  await rounds(h, 'epic', three, 3, finding('MEDIUM', 'Med one', B), OPEN1);
  await refuse('an Epic history at round 3 of 4', 'epic', { ...three, rulings: { P1: RULE_ID }, decisions: DECISIONS }, /--rule P1: rulings start after round 4 of the Epic review; the earlier review was round 3 \| fix: /);
  const out2: RunO = { text: `# Output E6c rules\n${A}\n${B}`, epic: epicOf('E6c'), source: 'OUT-E6c.md' };
  await rounds(h, 'output', out2, 2, finding('MEDIUM', 'Med one', B), OPEN1);
  await refuse('an output history at round 2 of 3', 'output', { ...out2, rulings: { P1: RULE_ID }, decisions: DECISIONS }, /--rule P1: rulings start after round 3 of the output contract review; the earlier review was round 2 \| fix: /);
  await refuse('a first review', 'epic', { text: epicOf('E6d'), source: 'e6d.md', rulings: { P1: RULE_ID }, decisions: DECISIONS }, /no earlier review/);

  // E-16: an earlier record without a round counts as round 1
  const t16 = epicOf('E16');
  oldRecord(g, t16, 'e16.md', [{ title: 'Old one', quote: B }]);
  await refuse('E-16: an earlier record without round is round 1', 'epic', { text: t16, source: 'e16.md', rulings: { P1: RULE_ID }, decisions: DECISIONS }, /the earlier review was round 1/);

  // E-7: the round after E-5, quoted lines unchanged: still ruled, no --rule given
  const s7 = await ruledState(h, 'E7');
  const r7 = await h.run('epic', [reviewAnswer()], s7.o);
  assert(!/## P1/.test(h.files()['PREVIOUS_REVIEW.md'] ?? '') && r7.lines.some(l => l.includes(`P1 [medium, ruled by decision ${RULE_ID}]`)) && /Converged: yes/.test(r7.lines[1] ?? ''), 'E-7: with the quoted lines unchanged P1 stays ruled and the review converges', r7.lines.join(' / '));

  // E-8: the line P1 quotes is rewritten: the ruling is shown as the answer and the reviewer judges it
  const s8 = await ruledState(h, 'E8');
  const t8 = epicOf('E8', [A, B2, C]);
  const r8 = await h.run('epic', [reviewAnswer({ earlier: OPEN1 })], { text: t8, source: s8.o.source });
  const p8 = h.files()['PREVIOUS_REVIEW.md'] ?? '';
  const f8 = rec(g, 'epic', t8)?.findings.find(x => x.id === 'P1');
  assert(p8.includes(`## P1`) && p8.includes(`Author's answer: Ruled by decision ${RULE_ID}; earlier answer: because`), 'E-8: the changed passage lists P1 with the ruling as its answer', p8);
  assert(f8 !== undefined && f8.ruled === undefined && /Converged: no/.test(r8.lines[1] ?? ''), 'E-8: P1 is carried open without ruled and Converged says no', `${JSON.stringify(f8)} ${r8.lines[1]}`);

  // knowle-5grc3ck: a ruled finding with two evidence lines; only the first quoted line is rewritten
  const o2: RunO = { text: epicOf('two'), source: 'file-two.md' };
  await rounds(h, 'epic', o2, 4, ['* [MEDIUM] Med one', `* Evidence: "${B}"`, `* Evidence: "${A}"`, '* Expected: say it better'], OPEN1, { P1: 'because' });
  await h.run('epic', [reviewAnswer()], { ...o2, rulings: { P1: RULE_ID }, decisions: DECISIONS });
  const r2 = await h.run('epic', [reviewAnswer({ earlier: OPEN1 })], { text: epicOf('two', [A, B2, C]), source: o2.source });
  assert((h.files()['PREVIOUS_REVIEW.md'] ?? '').includes('## P1') && /Converged: no/.test(r2.lines[1] ?? ''), 'R-6: a ruling on a finding with two quotes ends when only the first quoted line is rewritten', r2.lines.join(' / '));

  // E-18: a new --rule replaces the decision; a new --answer lifts the ruling
  const s18a = await ruledState(h, 'E18a');
  await h.run('epic', [reviewAnswer()], { ...s18a.o, rulings: { P1: 'bbbb2222' }, decisions: DECISIONS });
  const f18a = rec(g, 'epic', s18a.o.text)?.findings.find(x => x.id === 'P1');
  assert(f18a?.ruled === D2.sync_id && !/## P1/.test(h.files()['PREVIOUS_REVIEW.md'] ?? ''), 'E-18: --rule with another decision replaces the ruling and P1 stays left out', JSON.stringify(f18a));
  const s18b = await ruledState(h, 'E18b');
  await h.run('epic', [reviewAnswer({ earlier: OPEN1 })], { ...s18b.o, answers: { P1: 'x' } });
  const p18 = h.files()['PREVIOUS_REVIEW.md'] ?? '';
  const f18b = rec(g, 'epic', s18b.o.text)?.findings.find(x => x.id === 'P1');
  assert(p18.includes(`Author's answer: x (earlier ruled by decision ${RULE_ID})`) && f18b !== undefined && f18b.ruled === undefined, 'E-18: --answer lists P1 with the new answer and the earlier ruling, and the record loses ruled', `${p18} ${JSON.stringify(f18b)}`);

  // E-10: a new finding quoting the ruled passage
  const s10a = await ruledState(h, 'E10a');
  const r10a = await h.run('epic', [reviewAnswer({ issues: finding('MEDIUM', 'Same again', B) })], s10a.o);
  assert(r10a.lines.some(l => l.includes('repeats P1, not counted')) && /Converged: yes/.test(r10a.lines[1] ?? ''), 'E-10: a new MEDIUM quoting the ruled passage is not counted and the review converges', r10a.lines.join(' / '));
  const s10b = await ruledState(h, 'E10b');
  const r10b = await h.run('epic', [reviewAnswer({ issues: finding('HIGH', 'Worse', B) })], s10b.o);
  assert(!r10b.lines.some(l => l.includes('repeats P1')) && /Converged: no/.test(r10b.lines[1] ?? ''), 'E-10: a new HIGH quoting the same passage counts', r10b.lines.join(' / '));

  // E-9: a dispute with no ruling is still a dispute (passes on both codes)
  const t9 = epicOf('E9');
  await h.run('epic', [reviewAnswer({ issues: finding('MEDIUM', 'Med one', B) })], { text: t9, source: 'e9.md' });
  await h.run('epic', [reviewAnswer({ earlier: OPEN1 })], { text: t9, source: 'e9.md', answers: { P1: 'because' } });
  const r9 = await h.run('epic', [reviewAnswer()], { text: t9, source: 'e9.md' });
  assert(r9.lines.some(l => l.includes('P1 [medium, disputed, not asked again]')) && /Converged: no/.test(r9.lines[1] ?? '') && !/## P1/.test(h.files()['PREVIOUS_REVIEW.md'] ?? ''), 'E-9: a dispute with no ruling stays disputed, not asked again, and does not converge', r9.lines.join(' / '));
}

async function headLines(g: GoodPacket, h: Harness): Promise<void> {
  console.error('\n📋 E-11, E-12: round of cap and the next: text');
  const settings = join(g.kgDir, 'settings.local.json');
  const head = async (kind: ReviewKind, tag: string, conf: Record<string, unknown> | null): Promise<string> => {
    if (conf) writeFileSync(settings, JSON.stringify({ pr: conf })); else rmSync(settings, { force: true });
    const o: RunO = kind === 'epic' ? { text: epicOf(tag), source: `${tag}.md` } : { text: `# ${tag} rules\n${A}`, epic: epicOf(tag), source: kind === 'coverage' ? `umbrella ${tag}` : `${tag}.md` };
    return (await h.run(kind, [reviewAnswer()], o)).lines[0] ?? '';
  };
  const hl = [
    await head('epic', 'E11a', null), await head('epic', 'E11b', { epic_reviewer: { max_rounds: 6 } }), await head('output', 'E11c', null),
    await head('coverage', 'E11d', { output_reviewer: { max_rounds: 5 } }), await head('epic', 'E11e', { epic_reviewer: { max_rounds: 0 } }), await head('epic', 'E11f', { epic_reviewer: { max_rounds: 'many' } }),
  ];
  assert(/round 1 of 4:/.test(hl[0]) && /round 1 of 6:/.test(hl[1]) && /round 1 of 3:/.test(hl[2]) && /round 1 of 5:/.test(hl[3]) && /round 1 of 4:/.test(hl[4]) && /round 1 of 4:/.test(hl[5]), 'E-11: round 1 of 4 / 6 / 3 / 5 and the default for 0 and for a text value', hl.join(' || '));
  rmSync(settings, { force: true });
  const r11 = rec(g, 'epic', epicOf('E11b'));
  assert(r11?.max_rounds === 4 || r11?.max_rounds === 6, 'E-11: the record stores max_rounds', String(r11?.max_rounds));

  // E-12
  const nextOf = (r: ReviewRun): string => r.lines[1] ?? '';
  const a: RunO = { text: epicOf('E12a'), source: 'e12a.md' };
  await rounds(h, 'epic', a, 3, finding('MEDIUM', 'Med one', B), OPEN1);
  const at4 = await h.run('epic', [reviewAnswer({ earlier: OPEN1 })], a);
  assert(/round 4 of 4/.test(at4.lines[0] ?? '') && /--rule P1=<decision id>/.test(nextOf(at4)), 'E-12: at round 4 of 4 with a MEDIUM open next: names --rule P1=<decision id>', at4.lines.join(' / '));
  const b: RunO = { text: epicOf('E12b'), source: 'e12b.md' };
  await rounds(h, 'epic', b, 2, finding('MEDIUM', 'Med one', B), OPEN1);
  const at3 = await h.run('epic', [reviewAnswer({ earlier: OPEN1 })], b);
  assert(/round 3 of 4/.test(at3.lines[0] ?? '') && !/--rule/.test(nextOf(at3)) && /next: fix or answer P1/.test(nextOf(at3)), 'E-12: at round 3 of 4 next: does not name --rule', at3.lines.join(' / '));
  const c: RunO = { text: epicOf('E12c'), source: 'e12c.md' };
  await rounds(h, 'epic', c, 3, finding('HIGH', 'High one', B), OPEN1);
  const hi = await h.run('epic', [reviewAnswer({ earlier: OPEN1 })], c);
  assert(/round 4 of 4/.test(hi.lines[0] ?? '') && !/--rule/.test(nextOf(hi)) && /next: fix or answer P1/.test(nextOf(hi)), 'E-12: at round 4 of 4 with only a HIGH open next: does not name --rule', hi.lines.join(' / '));
}

async function pastCap(g: GoodPacket, h: Harness): Promise<void> {
  console.error('\n📋 R-1, R-2, E-7: the words past the cap, and a review above the cap still runs');
  const settings = join(g.kgDir, 'settings.local.json');
  /** The first line of each of `n` rounds of one source. */
  const heads = async (kind: ReviewKind, tag: string, n: number): Promise<ReviewRun[]> => {
    const o: RunO = kind === 'epic' ? { text: epicOf(tag), source: `${tag}.md` } : { text: `# ${tag} rules\n${A}\n${B}`, epic: epicOf(tag), source: `${tag}.md` };
    const out: ReviewRun[] = [];
    for (let i = 1; i <= n; i++) out.push(await h.run(kind, [i === 1 ? reviewAnswer({ issues: finding('MEDIUM', 'Med one', B) }) : reviewAnswer({ earlier: OPEN1 })], o));
    return out;
  };
  rmSync(settings, { force: true });
  const e = (await heads('epic', 'R1a', 5)).map(r => r.lines[0] ?? '');
  assert([1, 2, 3, 4].every(n => e[n - 1].includes(`, round ${n} of 4:`)), 'R-1: rounds 1 to 4 of an Epic review print "round <n> of 4"', e.join(' || '));
  assert(e[4].includes(', round 5, past the cap of 4:'), 'R-1: round 5 prints "round 5, past the cap of 4"', e[4]);
  const o = (await heads('output', 'R1b', 4)).map(r => r.lines[0] ?? '');
  assert(o[3].includes(', round 4, past the cap of 3:'), 'R-1: round 4 of an output review prints "round 4, past the cap of 3"', o[3]);
  writeFileSync(settings, JSON.stringify({ pr: { epic_reviewer: { max_rounds: 1 } } }));
  const one = await heads('epic', 'R1c', 2);
  assert((one[0].lines[0] ?? '').includes(', round 1 of 1:') && (one[1].lines[0] ?? '').includes(', round 2, past the cap of 1:'), 'E-7: with the cap 1, "round 1 of 1" then "round 2, past the cap of 1"', one.map(r => r.lines[0]).join(' || '));
  assert(one[1].exitCode !== 2 && rec(g, 'epic', epicOf('R1c'))?.round === 2, 'R-2: a review above the cap runs and writes its record', `${one[1].exitCode} ${rec(g, 'epic', epicOf('R1c'))?.round}`);
  rmSync(settings, { force: true });
}

function buildCommit(g: GoodPacket, h: Harness): Promise<void> {
  console.error('\n📋 E-13: kg_commit');
  const tmp = mkdtempSync(join(tmpdir(), 'kg-rul-pkg-'));
  const pkg = (name: string, files: Record<string, unknown>): string => {
    const d = join(tmp, name); mkdirSync(join(d, 'dist'), { recursive: true });
    for (const [n, v] of Object.entries(files)) writeFileSync(join(d, n), JSON.stringify(v));
    return d;
  };
  const stamp = (clean: boolean): unknown => ({ schema: 'kg-build-stamp/1', commit: 'c'.repeat(40), inputs_clean: clean, dist_sha256: 'x' });
  const rbc = (d: string): unknown => (AR as unknown as { reviewBuildCommit?: (d: string) => string }).reviewBuildCommit?.(d);
  const installed = pkg('installed', { '.install-source.json': { form: 'remote', repo: 'r', ref: 'main', kind: 'branch', commit: 'a'.repeat(40) } });
  const dirty = pkg('dirty', { '.install-source.json': { form: 'local', folder: '/x', commit: 'b'.repeat(40), dirty: true } });
  const stamped = pkg('stamped', { 'dist/build-stamp.json': stamp(true) });
  const unclean = pkg('unclean', { 'dist/build-stamp.json': stamp(false) });
  const home = join(tmp, 'home'); mkdirSync(join(home, '.knowledge-graph', 'src'), { recursive: true });
  writeFileSync(join(home, '.knowledge-graph', 'src', '.install-source.json'), JSON.stringify({ form: 'remote', repo: 'r', ref: 'main', kind: 'branch', commit: 'd'.repeat(40) }));
  const oldHome = process.env.HOME; process.env.HOME = home;
  let got: unknown[];
  try { got = [rbc(installed), rbc(dirty), rbc(stamped), rbc(unclean)]; } finally { process.env.HOME = oldHome; }
  assert(got[0] === 'a'.repeat(40) && got[1] === '' && got[2] === 'c'.repeat(40) && got[3] === '', 'E-13: install record commit; dirty local install ""; clean stamp commit; unclean stamp "" even with another kg in HOME', JSON.stringify(got));
  return (async () => {
    await h.run('epic', [reviewAnswer()], { text: epicOf('E13'), source: 'e13.md', pkgDir: installed });
    assert(rec(g, 'epic', epicOf('E13'))?.kg_commit === 'a'.repeat(40), 'E-13: runReview stores kg_commit from the folder it was given', String(rec(g, 'epic', epicOf('E13'))?.kg_commit));
    rmSync(tmp, { recursive: true, force: true });
  })();
}

async function cli(g: GoodPacket): Promise<void> {
  console.error('\n📋 E-14: the command line');
  const log = join(g.repo.tmp, 'cli.log');
  const answers = join(g.repo.tmp, 'cli-answers.json');
  const P = fakeClaudePath(g);
  const run = (texts: string[], args: string[]): { status: number | null; all: string } => {
    writeFileSync(answers, JSON.stringify(texts)); rmSync(log, { force: true });
    const r = spawnSync(TSX, [CLI, ...args], { cwd: g.root, encoding: 'utf-8', env: { ...g.env, PATH: P, FAKE_RUNNER_LOG: log, FAKE_RUNNER_ANSWERS: answers } });
    return { status: r.status, all: `${r.stdout ?? ''}${r.stderr ?? ''}` };
  };
  const starts = (): number => (existsSync(log) ? readFileSync(log, 'utf-8').split('\n').filter(l => l.includes('"argv"')).length : 0);
  writeFileSync(join(g.kgDir, 'settings.local.json'), JSON.stringify({ pr: { epic_reviewer: { max_rounds: 1 } } }));
  mkdirSync(join(g.kgDir, 'sync', 'chunks'), { recursive: true });
  writeFileSync(join(g.kgDir, 'sync', 'chunks', 'rul-decision.json'), JSON.stringify({ category: 'decision', sync_id: D1.sync_id, summary: 'ruled', content: 'We keep this wording.' }));
  const body = epicDescription(g.set());
  const quote = body.split('\n').map(l => l.trim()).find(l => l.length > 30 && !l.includes('"')) ?? '';
  const file = join(g.repo.tmp, 'rul-epic.md');
  writeFileSync(file, `# ${FIX_TITLE}\n\n${body}`);
  let r = run([reviewAnswer({ issues: finding('MEDIUM', 'cli med', quote) })], ['change', 'epic', 'review', '--file', file]);
  assert(r.status === 0 && /P1 \[medium\]/.test(r.all), 'E-14: the first review lists a MEDIUM as P1', `${r.status} ${r.all}`);
  r = run([reviewAnswer()], ['change', 'epic', 'review', '--file', file, '--rule', `P1=${RULE_ID}`]);
  assert(r.status === 0 && starts() === 1 && r.all.includes(`P1 [medium, ruled by decision ${RULE_ID}]`), 'E-14: --rule with the decision only in the sync folder reaches the runner and rules P1', `${r.status} starts=${starts()} ${r.all}`);
  r = run([reviewAnswer()], ['change', 'epic', 'review', '--file', file, '--rule', 'P1']);
  assert(r.status === 2 && starts() === 0, 'E-14: --rule P1 with no = is a usage error (exit 2)', `${r.status} ${r.all}`);
  r = run([reviewAnswer()], ['change', 'output', 'review', '--rule', 'P1']);
  assert(r.status === 2, 'E-14: output review takes --rule (a bad one is a usage error)', `${r.status} ${r.all}`);
  r = run([reviewAnswer()], ['change', 'coverage', 'review', '--rule', `P1=${RULE_ID}`]);
  assert(r.status === 2 && r.all.includes('--rule P<n>=<decision id>'), 'E-14: coverage review names --rule in its usage', r.all);
  rmSync(join(g.kgDir, 'settings.local.json'), { force: true });
}

function texts(): void {
  console.error('\n📋 E-15, E-17: the review prompt and the docs');
  const prompt = readFileSync(join(REPO, 'assets', 'pr', 'templates', 'REVIEW_PROMPT.md'), 'utf-8');
  const s1 = 'Two id families in the text that can be mistaken for each other, such as M1 to M6 next to M01 to M11, are a MEDIUM finding: ask for labels that differ at a glance.';
  const s2 = 'When the text states a word or naming rule (for example, a word a test refuses), your Expected line follows that rule and does not ask for that word.';
  const rule4 = prompt.split('\n').find(l => l.startsWith('4. ')) ?? '';
  const numbers = prompt.split('\n').flatMap(l => (/^(\d+)\. /.exec(l) ? [Number((/^(\d+)\. /.exec(l) as RegExpExecArray)[1])] : []));
  assert(rule4.includes(s1) && rule4.includes(s2) && JSON.stringify(numbers) === '[1,2,3,4,5,6,7,8]', 'E-15: both sentences sit in rule 4 and the rules stay numbered 1 to 8', `${rule4.slice(-300)} ${numbers}`);
  const read = (...p: string[]): string => readFileSync(join(REPO, ...p), 'utf-8');
  const flow = read('.claude', 'rules', 'pr-flow.md');
  const cliDoc = read('docs', 'cli.md').split('\n')[2] ?? '';
  const phrases = ['--rule P<n>=<decision id>', 'ruled by decision', 'max_rounds', 'round <n> of <cap>', 'one P-number for its whole review history', 'kg_commit', '2b577b09'];
  const missing = phrases.filter(p => !flow.includes(p));
  assert(missing.length === 0, 'E-17: pr-flow.md holds the phrases of the Review rulings bullet', missing.join(', '));
  assert(cliDoc.includes('--rule P<n>=<decision id>') && cliDoc.includes('round <n> of <cap>'), 'E-17: docs/cli.md line 3 names --rule and round <n> of <cap>', cliDoc.slice(0, 200));
  assert(read('docs', 'key-files.md').includes('scripts/review-rulings-test.ts') && read('docs', 'testing.md').includes('scripts/review-rulings-test.ts'), 'E-17: key-files.md and testing.md name this test');
}

async function main(): Promise<void> {
  const g = await makeGoodPacketCopy({ prefix: 'kg-rul-' });
  const h = harness(g);
  const guard = async (name: string, f: () => Promise<void> | void): Promise<void> => {
    try { await f(); } catch (e) { assert(false, `${name} threw`, e instanceof Error ? e.message : String(e)); }
  };
  try {
    await guard('E-1 to E-4', () => stable(g, h));
    await guard('E-5 to E-10', () => rulings(g, h));
    await guard('E-11, E-12', () => headLines(g, h));
    await guard('R-1, R-2, E-7', () => pastCap(g, h));
    await guard('E-13', () => buildCommit(g, h));
    await guard('E-14', () => cli(g));
    await guard('E-15, E-17', texts);
  } finally { g.cleanup(); rmSync(NODE_BIN, { recursive: true, force: true }); }
  console.error(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
void main();
