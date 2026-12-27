#!/usr/bin/env npx tsx
/**
 * Sealed reviews converge (Epic knowle-t9aqmft): a re-review gets PREVIOUS_REVIEW.md and CHANGES.md, judges each P-number,
 * counts a new MEDIUM or LOW finding only on a changed line, prints one Converged line and keeps the gate unchanged.
 *   Part A: the pure rules of src/pr/review-converge.ts (changed lines, quoted passages, placement).
 *   Part B: runReview sequences with the fake runner (first review, re-review, third run, answers, first-review cases, error runs).
 *   Part C: `--answer` through the commands (usage errors before any start).
 *   Part D: old-shape and new-shape records against `kg change new`, the commit gate and rule V5.
 *   Part E: text checks of the docs, the skills and the shipped prompt.
 * No model is ever started (scripts/fixtures/fake-runner.mjs).
 * Usage: npx tsx scripts/pr-review-converge-test.ts [A|B|C|D|E]
 */
import { writeExe } from './fixtures/exe.js';
import { spawnSync } from 'child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { TSX, CLI, makePrProject, makeGoodPacketCopy, writeBead, writeCurrentVerdict, epicOf, shippedEpicBody, type GoodPacket } from './fixtures/pr-fixture.js';
import { reviewAnswer } from './fixtures/review-answer.js';
import { runReview, readRecord, textHash, normalizeText, reviewsDir, writeRecord, type ReviewKind, type ReviewRecord, type ReviewRun } from '../src/pr/agent-review.js';
import { readBead } from '../src/pr/bead.js';
import { readPacket, writePacket } from '../src/pr/packet-store.js';
import { hookDecision, runGate } from '../src/pr/gate.js';
import { gitc } from './fixtures/pr-git.js';
import type { TemplateSet } from '../src/pr/templates.js';
import { hasRule, lacksRule } from './fixtures/rule-id.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const REPO = new URL('..', import.meta.url).pathname;
const FAKE = join(REPO, 'scripts', 'fixtures', 'fake-runner.mjs');
const NODE_BIN = mkdtempSync(join(tmpdir(), 'kg-conv-node-'));
symlinkSync(process.execPath, join(NODE_BIN, 'node'));
const NODE_PATH = `${NODE_BIN}:/usr/bin:/bin`;
const userFileOf = (g: GoodPacket) => join(g.home, '.knowledge-graph', 'knowledge.json');
function fakeClaudePath(g: GoodPacket): string {
  const bin = join(g.repo.tmp, 'bin');
  writeExe(join(bin, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`);
  return `${bin}:${NODE_PATH}`;
}

// the pure module is loaded on demand: before it exists every case of it fails by itself instead of the whole file
interface Changes { changed: { line: number; text: string }[]; removed: string[] }
interface Conv {
  diffLines(oldText: string, newText: string): Changes;
  quotedPassages(evidence: string): string[];
  countsAsNew(f: { severity: string; evidence: string }, newText: string, ch: Changes): boolean;
  convergence(i: { status: string; firstReason: string | null; judgements: Array<{ id: string; verdict: string; reason: string }>; newFindings: Array<{ severity: string; counted: boolean }>; changedLines: number; nextIds: string[]; rerun: string; mediumWord: string }): { converged: boolean; line: string };
}
const conv: Conv | null = await import('../src/pr/review-converge.js').then(m => m as unknown as Conv, () => null);

const finding = (sev: string, title: string, quote?: string): string[] => [`* [${sev}] ${title}`, ...(quote !== undefined ? [`* Evidence: "${quote}"`] : []), '* Expected: say it better'];

async function partA(): Promise<void> {
  console.error('\n📋 Part A: the pure rules (T-2.1)');
  if (!conv) { assert(false, 'src/pr/review-converge.ts exists'); return; }
  const oldT = 'Alpha rule: keep every record.\nBeta rule: one file at a time.\n\nGamma rule: delete after one day.';
  const newT = '  Alpha rule: keep every record.  \nBeta rule: many files at a time.\nGamma rule: delete after one day.\nDelta rule: log every export.';
  const ch = conv.diffLines(oldT, newT);
  assert(JSON.stringify(ch.changed) === JSON.stringify([{ line: 2, text: 'Beta rule: many files at a time.' }, { line: 4, text: 'Delta rule: log every export.' }]), 'changed lines: trimmed compare, 1-based numbers in the new text, blank lines skipped', JSON.stringify(ch.changed));
  assert(JSON.stringify(ch.removed) === JSON.stringify(['Beta rule: one file at a time.']), 'removed lines: an earlier line that no new line equals', JSON.stringify(ch.removed));
  assert(conv.diffLines('foo bar', 'foo').changed.length === 1, 'a line that is only part of a longer earlier line is changed');
  assert(conv.diffLines('a one\nb two', 'b two\na one').changed.length === 0, 'a moved line is unchanged');
  assert(conv.diffLines('x\r\ny\r\n', 'x\ny').changed.length === 0 && conv.diffLines('x', 'x').removed.length === 0, 'no lines changed on equal text, CRLF aside');

  const q = conv.quotedPassages;
  assert(JSON.stringify(q('see "one two  three" and “curly text here” done')) === JSON.stringify(['one two three', 'curly text here']), 'passages: straight and curly marks, whitespace collapsed', JSON.stringify(q('see "one two  three" and “curly text here” done')));
  assert(JSON.stringify(q('"first passage here" and "unpaired tail words')) === JSON.stringify(['first passage here']), 'E-10: an unpaired last mark is ignored', JSON.stringify(q('"first passage here" and "unpaired tail words')));
  assert(q('no marks at all').length === 0, 'no quote, no passage');
  const nested = q('"outer "inner passage text" outer end"');
  assert(nested.length === 2 && nested[0] === 'outer' && nested[1] === 'outer end', 'E-10: nested quotes pair left to right', JSON.stringify(nested));

  const text = 'First line stays as it was written.\nSecond line was rewritten today.\nThird line stays as it was written too.';
  const c2 = conv.diffLines('First line stays as it was written.\nSecond line was the old one.\nThird line stays as it was written too.', text);
  const med = (evidence: string) => conv.countsAsNew({ severity: 'medium', evidence }, text, c2);
  assert(!med('"First line stays as it was written."'), 'a MEDIUM quoting only an unchanged line is not counted');
  assert(!med('“First line stays as it was written.”'), 'a MEDIUM quoting unchanged text in curly quotes is not counted');
  assert(!conv.countsAsNew({ severity: 'low', evidence: '"Third line stays as it was written too."' }, text, c2), 'a LOW quoting only unchanged text is not counted');
  assert(med('"Second line was rewritten today."'), 'a MEDIUM quoting a changed line counts');
  assert(med('"stays as it was written" and "Second line was rewritten"'), 'one passage on a changed line is enough to count');
  assert(!med('"line stays as it was"'), 'a passage that occurs in two unchanged lines and in no changed line is not counted');
  const dup = 'Same words appear here twice.\nSame words appear here twice. Plus a few new ones.';
  const c3 = conv.diffLines('Same words appear here twice.\nold line', dup);
  assert(conv.countsAsNew({ severity: 'medium', evidence: '"Same words appear here twice"' }, dup, c3), 'E-6: a passage that occurs in an unchanged and in a changed line counts');
  const removedOnly = conv.diffLines('The removed sentence was here.\nkept line number two', 'kept line number two');
  assert(conv.countsAsNew({ severity: 'medium', evidence: '"The removed sentence was here."' }, 'kept line number two', removedOnly), 'E-7: a passage found only in a removed line counts');
  assert(med('"a paraphrase that is nowhere"'), 'E-8: a passage found nowhere counts');
  assert(med('no quote at all, just words'), 'E-8: no quote at all counts');
  assert(med('"First line"'), 'E-9: a passage shorter than 12 characters is no quote: counts');
  assert(!med('"First line" and "First line stays as it was written."'), 'E-9: a short passage beside a placeable one is ignored');
  assert(conv.countsAsNew({ severity: 'high', evidence: '"First line stays as it was written."' }, text, c2) && conv.countsAsNew({ severity: 'blocker', evidence: '"First line stays as it was written."' }, text, c2), 'a HIGH or BLOCKER always counts');

  // E-8 (R-5): the Converged line that asks for an answer shows the answer form
  const cv = (nextIds: string[]) => conv.convergence({ status: 'pass', firstReason: null, judgements: nextIds.map(id => ({ id, verdict: 'open', reason: '' })), newFindings: [], changedLines: 1, nextIds, rerun: 'kg change output review', mediumWord: 'medium' }).line;
  assert(cv(['P1']).endsWith('| next: fix or answer P1 (--answer P1=TEXT), then kg change output review'), 'E-8: one number: the answer form follows it', cv(['P1']));
  assert(cv(['P1', 'P2', 'P3']).endsWith('| next: fix or answer P1, P2 and P3 (--answer P1=TEXT), then kg change output review'), 'E-8: three numbers: the form names the first', cv(['P1', 'P2', 'P3']));
}

interface Harness {
  run(kind: ReviewKind, texts: string[], o: { text: string; epic?: string; source: string; answers?: Record<string, string>; set?: TemplateSet; env?: Record<string, string> }): Promise<ReviewRun>;
  files(): Record<string, string>;
  starts(): number;
  startFiles(): string[];
}

function harness(g: GoodPacket): Harness {
  const log = join(g.repo.tmp, 'fake.log');
  const answers = join(g.repo.tmp, 'answers.json');
  const copy = join(g.repo.tmp, 'copy');
  const P = fakeClaudePath(g);
  const starts = (): number => (existsSync(log) ? readFileSync(log, 'utf-8').split('\n').filter(l => l.includes('"argv"')).length : 0);
  return {
    async run(kind, texts, o) {
      writeFileSync(answers, JSON.stringify(texts));
      rmSync(log, { force: true });
      rmSync(copy, { recursive: true, force: true });
      return runReview({
        kgDir: g.kgDir, settings: g.settings(), set: o.set ?? g.set(), kind, text: o.text, epic: o.epic ?? o.text, source: o.source,
        answers: o.answers, env: { PATH: P, FAKE_RUNNER_LOG: log, FAKE_RUNNER_ANSWERS: answers, FAKE_RUNNER_COPY_DIR: copy, ...(o.env ?? {}) },
      } as Parameters<typeof runReview>[0]);
    },
    files() {
      const out: Record<string, string> = {};
      if (!existsSync(copy)) return out;
      for (const n of ['EPIC.md', 'EPIC_CHANGES.md', 'OUTPUT.md', 'PREVIOUS_REVIEW.md', 'CHANGES.md']) if (existsSync(join(copy, n))) out[n] = readFileSync(join(copy, n), 'utf-8');
      return out;
    },
    starts,
    startFiles() {
      const l = existsSync(log) ? readFileSync(log, 'utf-8').split('\n').filter(x => x.includes('"argv"')) : [];
      return l.length ? (JSON.parse(l[0]) as { files: string[] }).files : [];
    },
  };
}

const A = 'Alpha rule: the system keeps every record for ninety days.';
const B = 'Beta rule: a user may export one file at a time.';
const B2 = 'Beta rule: a user may export many files at a time.';
const C = 'Gamma rule: the export file is deleted after one day.';
const D = 'Delta rule: every export is written to the audit log.';
const E = 'Epsilon rule: audit entries are kept for a year.';
const recOf = (g: GoodPacket, kind: ReviewKind, text: string): ReviewRecord | null => readRecord(g.kgDir, kind, text);
type Rec = ReviewRecord & { reviewed_text?: string; epic_sha256?: string; converged?: boolean; first_review_reason?: string | null; answers?: Record<string, string>; earlier?: { sha256: string; finished_at: string; changed_lines?: number; removed_lines?: number; judgements: { id: string; verdict: string; reason: string }[] } | null; findings: Array<ReviewRecord['findings'][number] & { counted?: boolean; carried?: boolean }> };
const rec = (g: GoodPacket, kind: ReviewKind, text: string): Rec | null => recOf(g, kind, text) as Rec | null;

async function partB(): Promise<void> {
  console.error('\n📋 Part B: first review, re-review and third run (T-2.3)');
  const g = await makeGoodPacketCopy({ prefix: 'kg-conv-b-' });
  const h = harness(g);
  try {
    // run 1: a first review of a source with no record (E-22)
    const t1 = [A, B, C].join('\n');
    let r = await h.run('epic', [reviewAnswer({ issues: [...finding('MEDIUM', 'First medium', B), ...finding('MEDIUM', 'Second medium', C), ...finding('LOW', 'A low one', A)] })], { text: t1, source: 'a.md' });
    assert(r.exitCode === 0 && /^Converged: no \(first review: no earlier review of this source/.test(r.lines[1] ?? ''), 'E-22: a first review of a new source with a MEDIUM finding: Converged: no, the case named, right after the first line', r.lines.join('; '));
    assert(r.lines.some(l => l.includes('P1 [medium] First medium')) && r.lines.some(l => l.includes('P2 [medium] Second medium')) && r.lines.some(l => /^\s*\[low\] A low one/.test(l)), 'AC-14: the findings the next run lists start with their P-number; a LOW has none', r.lines.join('; '));
    let x = rec(g, 'epic', t1);
    assert(!!x && x.findings.every(f => f.counted === true) && x.converged === false && x.reviewed_text === normalizeText(t1) && x.earlier === null && typeof x.first_review_reason === 'string', 'R-9: a first review stores the text, counted findings, converged and the reason', JSON.stringify(x?.findings));
    assert(JSON.stringify(h.startFiles()) === '["EPIC.md"]', 'a first review folder holds EPIC.md only', JSON.stringify(h.startFiles()));

    // run 2: a re-review (R-2, R-3, R-6, R-7, R-8)
    const t2 = [A, B2, C, D].join('\n');
    r = await h.run('epic', [reviewAnswer({
      earlier: ['* [P1] FIXED: beta was rewritten', '* [P2] OPEN: gamma is still wrong'],
      issues: [...finding('MEDIUM', 'Third medium', D), ...finding('MEDIUM', 'Fourth medium', A), ...finding('LOW', 'Fifth low', B2)],
    })], { text: t2, source: 'a.md', answers: { P2: 'gamma is intended' } });
    const f2 = h.files();
    assert(JSON.stringify(h.startFiles()) === '["CHANGES.md","EPIC.md","PREVIOUS_REVIEW.md"]', 'R-2, R-3: a re-review folder holds PREVIOUS_REVIEW.md and CHANGES.md', JSON.stringify(h.startFiles()));
    const prev = f2['PREVIOUS_REVIEW.md'] ?? '';
    assert(hasRule(prev, 'P1') && prev.includes('First medium') && hasRule(prev, 'P2') && prev.includes('Second medium') && !prev.includes('A low one') && prev.includes('gamma is intended'), 'R-2: the P-numbers of the earlier MEDIUM findings with the answer; no LOW', prev);
    const chg = f2['CHANGES.md'] ?? '';
    assert(/2/.test(chg) && chg.includes(B2) && chg.includes(D) && chg.includes(B) && chg.indexOf(B2) < chg.indexOf(B), 'R-3: the changed lines with their numbers, then the removed line', chg);
    assert(r.exitCode === 0 && /^Converged: no \(earlier review: 1 fixed, 1 open;/.test(r.lines[1] ?? '') && /next: .*P2 and P3/.test(r.lines[1] ?? ''), 'R-7, R-8: Converged: no with the counts and the next step (P1 was fixed; P2 and P3 keep their numbers)', r.lines[1]);
    assert(r.lines.some(l => l.includes('P2 [medium, still open] Second medium')) && r.lines.some(l => l.includes('P3 [medium] Third medium')) && r.lines.some(l => l.includes('[medium, outside the changes, not counted] Fourth medium') && !/\bP\d/.test(l)), 'BR-8: carried, counted and not-counted findings are printed with their marks', r.lines.join('; '));
    x = rec(g, 'epic', t2);
    assert(!!x && x.findings.map(f => f.title).join('|') === 'Second medium|Third medium|Fourth medium|Fifth low' && x.findings[0].carried === true && x.findings[1].counted === true && x.findings[2].counted === false && x.converged === false, 'R-9, BR-13: stored: the carried finding first, then the new ones with their marks', JSON.stringify(x?.findings.map(f => [f.title, f.carried, f.counted])));
    assert(JSON.stringify(x?.answers) === '{"P2":"gamma is intended"}' && x?.earlier?.judgements.map(j => `${j.id}:${j.verdict}`).join() === 'P1:fixed,P2:open' && x.first_review_reason === null, 'R-9: the answer, the judgements and no first-review reason are kept', JSON.stringify(x?.earlier));

    assert(x?.earlier?.changed_lines === 2 && x.earlier.removed_lines === 1, 'R-5: a re-review stores earlier.changed_lines and earlier.removed_lines (two lines changed, one removed)', JSON.stringify(x?.earlier));

    // run 3: P2 = the carried one, P3 = the counted one (they keep their numbers, P1 was fixed), nothing else (E-17); all fixed: converged (AC-2)
    const t3 = [A, B2, C, D, E].join('\n');
    r = await h.run('epic', [reviewAnswer({ earlier: ['P2 FIXED', '- [P3] WITHDRAWN: the term is defined'] })], { text: t3, source: 'a.md', answers: { P2: 'gamma changed its reason' } }); // a changed answer: the answered dispute is listed again (item 9)
    const prev3 = h.files()['PREVIOUS_REVIEW.md'] ?? '';
    assert(prev3.indexOf('Second medium') > -1 && prev3.indexOf('Second medium') < prev3.indexOf('Third medium') && !prev3.includes('Fourth medium') && !prev3.includes('Fifth low') && hasRule(prev3, 'P2') && hasRule(prev3, 'P3') && lacksRule(prev3, 'P1') && lacksRule(prev3, 'P4'), 'E-17: run 3 lists the carried finding as P2, the counted one as P3 (their numbers from run 2), and nothing else', prev3);
    assert(r.exitCode === 0 && /^Converged: yes \(earlier review: 1 fixed, 1 withdrawn;/.test(r.lines[1] ?? '') && rec(g, 'epic', t3)?.converged === true, 'AC-2: every P-number fixed or withdrawn: Converged: yes, the record says so', r.lines[1]);
    assert(rec(g, 'epic', t3)?.findings.length === 0, 'nothing carried when everything is fixed or withdrawn');
    assert(rec(g, 'epic', t3)?.earlier?.changed_lines === 1 && rec(g, 'epic', t3)?.earlier?.removed_lines === 0, 'R-5: run 3 stores one changed and no removed line', JSON.stringify(rec(g, 'epic', t3)?.earlier));

    // E-12, E-4: an unchanged re-run
    r = await h.run('epic', [reviewAnswer({ issues: finding('MEDIUM', 'Quotes the text', E) })], { text: t3, source: 'a.md' });
    const f4 = h.files();
    assert((f4['CHANGES.md'] ?? '').includes('No lines changed.') && (f4['PREVIOUS_REVIEW.md'] ?? '').includes('None.'), 'E-12, E-4: unchanged text: CHANGES.md says no lines changed, PREVIOUS_REVIEW.md says None.', JSON.stringify(f4));
    assert(rec(g, 'epic', t3)?.earlier?.changed_lines === 0 && rec(g, 'epic', t3)?.earlier?.removed_lines === 0, 'E-2: a re-review with no changed line stores 0 and 0, not absent fields', JSON.stringify(rec(g, 'epic', t3)?.earlier));
    assert(r.exitCode === 0 && /^Converged: yes/.test(r.lines[1] ?? '') && r.lines.some(l => l.includes('outside the changes, not counted')), 'E-12: a MEDIUM quoting the unchanged text is not counted; E-4: Converged: yes with nothing to judge', r.lines.join('; '));
    r = await h.run('epic', [reviewAnswer({ issues: finding('MEDIUM', 'Quotes nothing') })], { text: t3, source: 'a.md' });
    assert(/^Converged: no/.test(r.lines[1] ?? ''), 'E-12: a MEDIUM that quotes nothing counts', r.lines[1]);
    r = await h.run('epic', [reviewAnswer({ issues: finding('HIGH', 'Really wrong', E) })], { text: t3, source: 'a.md' });
    assert(r.exitCode === 1 && r.record?.status === 'fail' && /^Converged: no/.test(r.lines[1] ?? ''), 'E-12, AC-4: a new HIGH on unchanged text fails', r.lines.join('; '));
  } finally { g.cleanup(); }
}

async function partB3(): Promise<void> {
  console.error('\n📋 Part B3: an answer stays with its finding; an unchanged dispute is not asked again (item 9)');
  const g = await makeGoodPacketCopy({ prefix: 'kg-conv-b3-' });
  const h = harness(g);
  try {
    const t1 = [A, B, C].join('\n');
    const t2 = [A, B, C, D].join('\n');
    // E-1: answered once, kept open with it; run 3 without --answer does not ask again, the record still holds the answer
    await h.run('epic', [reviewAnswer({ issues: finding('MEDIUM', 'First medium', B) })], { text: t1, source: 'd.md' });
    await h.run('epic', [reviewAnswer({ earlier: ['* [P1] OPEN: still not clear'] })], { text: t2, source: 'd.md', answers: { P1: 'because' } });
    assert(rec(g, 'epic', t2)?.findings[0]?.answer === 'because', 'E-1: run 2 keeps the answer on the finding', JSON.stringify(rec(g, 'epic', t2)?.findings));
    const t3 = [A, B, C, D, E].join('\n');
    const r3 = await h.run('epic', [reviewAnswer()], { text: t3, source: 'd.md' });
    assert(!(h.files()['PREVIOUS_REVIEW.md'] ?? '').includes('First medium'), 'E-1: run 3 does not list the unchanged dispute for the reviewer', h.files()['PREVIOUS_REVIEW.md']);
    assert(rec(g, 'epic', t3)?.findings[0]?.answer === 'because' && /disputed, not asked again/.test(r3.lines.join('\n')) && /^Converged: no/.test(r3.lines[1] ?? ''), 'E-1: the answer is still in the record, the line says disputed, Converged stays no', r3.lines.join('; '));

    // E-3: the quoted line is edited in run 3, no --answer: the reviewer is asked again, with the run 2 answer
    await h.run('epic', [reviewAnswer({ issues: finding('MEDIUM', 'Second medium', C) })], { text: t1, source: 'e.md' });
    await h.run('epic', [reviewAnswer({ earlier: ['* [P1] OPEN: still not clear'] })], { text: t2, source: 'e.md', answers: { P1: 'because' } });
    await h.run('epic', [reviewAnswer({ earlier: ['* [P1] OPEN: the edit did not help'] })], { text: [A, B, 'Gamma rule: the export file is deleted after two days.', D].join('\n'), source: 'e.md' });
    const prev = h.files()['PREVIOUS_REVIEW.md'] ?? '';
    assert(prev.includes('Second medium') && prev.includes("Author's answer: because"), 'E-3: an edited quoted line: the finding is listed again with the earlier answer', prev);

    const t3b = [A, B, C, D, E].join('\n');
    const dispute = async (src: string, sev: string, quote?: string): Promise<void> => {
      await h.run('epic', [reviewAnswer({ issues: finding(sev, 'Disputed one', quote ?? B) })], { text: t1, source: src });
      await h.run('epic', [reviewAnswer({ earlier: ['* [P1] OPEN: still not clear'] })], { text: t2, source: src, answers: { P1: 'because' } });
    };
    // knowle-5grc3ck: a finding with two evidence lines is judged by both quotes (R-4, R-5, R-7)
    const twoQuotes = (title: string, first: string, second: string): string[] => [`* [MEDIUM] ${title}`, `* Evidence: "${first}"`, `* Evidence: "${second}"`, '* Expected: say it better'];
    await h.run('epic', [reviewAnswer()], { text: t1, source: 'two.md' });
    const r2q = await h.run('epic', [reviewAnswer({ issues: twoQuotes('Two places', B2, A) })], { text: [A, B2, C].join('\n'), source: 'two.md' });
    assert(r2q.record?.findings[0]?.counted === true && /^Converged: no/.test(r2q.lines[1] ?? ''), 'R-4: a new MEDIUM whose first quote is a changed line counts, also when its second quote is unchanged', r2q.lines.join('; '));
    await h.run('epic', [reviewAnswer({ issues: twoQuotes('Two disputed places', C, B) })], { text: t1, source: 'two-b.md' });
    await h.run('epic', [reviewAnswer({ earlier: ['* [P1] OPEN: still not clear'] })], { text: t2, source: 'two-b.md', answers: { P1: 'because' } });
    await h.run('epic', [reviewAnswer({ earlier: ['* [P1] OPEN: still not clear'] })], { text: [A, B, 'Gamma rule: the export file is deleted after two days.', D].join('\n'), source: 'two-b.md' });
    const p2q = h.files()['PREVIOUS_REVIEW.md'] ?? '';
    assert(p2q.includes('Two disputed places') && p2q.includes(C) && p2q.includes(B), 'R-5: a dispute whose first quoted line was edited is asked again, with both quotes', p2q);
    await h.run('epic', [reviewAnswer({ issues: finding('MEDIUM', 'Disputed place', B) })], { text: t1, source: 'two-c.md' });
    await h.run('epic', [reviewAnswer({ earlier: ['* [P1] OPEN: still not clear'] })], { text: t2, source: 'two-c.md', answers: { P1: 'because' } });
    const r2r = await h.run('epic', [reviewAnswer({ issues: twoQuotes('Same place and a new one', B, E) })], { text: [A, B, C, D, E].join('\n'), source: 'two-c.md' });
    assert(r2r.lines.some(l => l.includes('[medium, repeats P1, not counted] Same place and a new one')) && /^Converged: no/.test(r2r.lines[1] ?? ''), 'R-7: a new MEDIUM that quotes a dispute first and a changed line second is a repeat of the dispute', r2r.lines.join('; '));
    // E-2: open without an answer is not a dispute
    await h.run('epic', [reviewAnswer({ issues: finding('MEDIUM', 'Unanswered one', B) })], { text: t1, source: 'f.md' });
    await h.run('epic', [reviewAnswer({ earlier: ['* [P1] OPEN: no word from the author'] })], { text: t2, source: 'f.md' });
    await h.run('epic', [reviewAnswer()], { text: t3b, source: 'f.md' });
    assert((h.files()['PREVIOUS_REVIEW.md'] ?? '').includes('Unanswered one'), 'E-2: an unanswered open finding is listed again, it is no dispute', h.files()['PREVIOUS_REVIEW.md']);
    // E-4: a new answer replaces the old one
    await dispute('g.md', 'MEDIUM');
    await h.run('epic', [reviewAnswer({ earlier: ['* [P1] FIXED: ok'] })], { text: t3b, source: 'g.md', answers: { P1: 'other' } });
    const pg = h.files()['PREVIOUS_REVIEW.md'] ?? '';
    assert(pg.includes("Author's answer: other") && !pg.includes('because'), 'E-4: a new --answer replaces the kept one and the dispute is listed', pg);
    // E-5: a short quote, or a passage found nowhere: listed again
    await dispute('i.md', 'MEDIUM', 'short');
    await h.run('epic', [reviewAnswer()], { text: t3b, source: 'i.md' });
    assert((h.files()['PREVIOUS_REVIEW.md'] ?? '').includes('Disputed one'), 'E-5: a dispute with only a short passage is listed again', h.files()['PREVIOUS_REVIEW.md']);
    await dispute('j.md', 'MEDIUM', 'a passage that is nowhere in it');
    await h.run('epic', [reviewAnswer()], { text: t3b, source: 'j.md' });
    assert((h.files()['PREVIOUS_REVIEW.md'] ?? '').includes('Disputed one'), 'E-5: a dispute whose passage is found nowhere is listed again', h.files()['PREVIOUS_REVIEW.md']);
    // E-6: the Epic changes: a first review, nothing carried
    const out1 = [A, B].join('\n');
    await h.run('output', [reviewAnswer({ issues: finding('MEDIUM', 'Output one', B) })], { text: out1, epic: t1, source: 'OUT.md' });
    await h.run('output', [reviewAnswer({ earlier: ['* [P1] OPEN: still'] })], { text: `${out1}\n${D}`, epic: t1, source: 'OUT.md', answers: { P1: 'because' } });
    const r6 = await h.run('output', [reviewAnswer()], { text: `${out1}\n${D}\n${E}`, epic: t2, source: 'OUT.md' });
    assert('PREVIOUS_REVIEW.md' in h.files() && 'EPIC_CHANGES.md' in h.files() && !/first review/.test(r6.lines[1] ?? ''), 'E-6: the Epic changed: still a re-review (Epic knowle-7m4qrap), with EPIC_CHANGES.md', r6.lines.join('; '));
    assert(r6.record?.first_review_reason === null && r6.record?.findings[0]?.answer === 'because', 'E-3: an output review after its Epic changed carries the earlier finding with its answer', JSON.stringify(r6.record?.findings));
    // E-7: a HIGH dispute skipped still fails the review
    await dispute('k.md', 'HIGH');
    const r7 = await h.run('epic', [reviewAnswer()], { text: t3b, source: 'k.md' });
    assert(r7.exitCode === 1 && r7.record?.status === 'fail' && r7.lines.some(l => l.includes('P1 [high, disputed, not asked again] Disputed one | answer: because')), 'E-7: a skipped HIGH dispute: status fail, exit 1, printed as disputed', r7.lines.join('; '));
    // E-12: a new HIGH quoting the same passage of a skipped HIGH dispute is a repeat: still fails, takes no P-number
    await dispute('l.md', 'HIGH');
    const r12 = await h.run('epic', [reviewAnswer({ issues: finding('HIGH', 'Same thing again', B) })], { text: t3b, source: 'l.md' });
    assert(r12.exitCode === 1 && r12.lines.some(l => l.includes('[high, repeats P1, not counted] Same thing again')) && r12.record?.findings.find(f => f.title === 'Same thing again')?.counted === false, 'E-12: the repeat is printed as a repeat of P1 and not counted; the review still fails', r12.lines.join('; '));
    await h.run('epic', [reviewAnswer()], { text: `${t3b}\n${A} again`, source: 'l.md', answers: { P1: 'new reason' } });
    const p12 = h.files()['PREVIOUS_REVIEW.md'] ?? '';
    assert(hasRule(p12, 'P1') && lacksRule(p12, 'P2'), 'E-12: the next run lists the dispute only: the repeat took no P-number', p12);
    // PB-1: a HIGH quoting a MEDIUM dispute is a new finding: it counts and is listed next run
    await dispute('m.md', 'MEDIUM');
    const r13 = await h.run('epic', [reviewAnswer({ issues: finding('HIGH', 'Worse than thought', B) })], { text: t3b, source: 'm.md' });
    assert(!r13.lines.some(l => l.includes('repeats')) && r13.record?.findings.find(f => f.title === 'Worse than thought')?.counted === true, 'PB-1: a more severe finding on a skipped dispute counts as new', r13.lines.join('; '));
    await h.run('epic', [reviewAnswer()], { text: `${t3b}\n${A} again`, source: 'm.md' });
    assert((h.files()['PREVIOUS_REVIEW.md'] ?? '').includes('Worse than thought'), 'PB-1: the next run lists the HIGH', h.files()['PREVIOUS_REVIEW.md']);
  } finally { g.cleanup(); }
}

async function partB2(): Promise<void> {
  console.error('\n📋 Part B2: judgements, first-review cases and error runs (T-2.3)');
  const g = await makeGoodPacketCopy({ prefix: 'kg-conv-b2-' });
  const h = harness(g);
  try {
    // E-5: no section, a skipped P-number and P2 DONE count as OPEN; an unanswered earlier HIGH fails
    const t1 = [A, B, C].join('\n');
    await h.run('epic', [reviewAnswer({ status: 'FAIL', issues: [...finding('HIGH', 'Serious one', A), ...finding('MEDIUM', 'Middle one', B), ...finding('MEDIUM', 'Other one', C)] })], { text: t1, source: 'five.md' });
    const t2 = `${t1}\n${D}`;
    let r = await h.run('epic', [reviewAnswer()], { text: t2, source: 'five.md' });
    assert(r.exitCode === 1 && r.record?.status === 'fail' && /^Converged: no/.test(r.lines[1] ?? '') && /3 open/.test(r.lines[1] ?? ''), 'E-5, AC-3: no earlier section: every number is OPEN, the unanswered HIGH fails', r.lines.join('; '));
    const t3 = `${t2}\n${E}`;
    r = await h.run('epic', [reviewAnswer({ earlier: ['* [P1] FIXED: ok', '* [P2] DONE: all good'] })], { text: t3, source: 'five.md' });
    assert(/2 open/.test(r.lines[1] ?? '') && /1 fixed/.test(r.lines[1] ?? ''), 'E-5: "P2 DONE" counts as OPEN and a skipped P3 counts as OPEN', r.lines[1]);
    assert(r.record?.status === 'pass', 'the earlier HIGH P1 was fixed: pass although MEDIUM numbers are open (BR-4 holds for BLOCKER and HIGH only)', r.record?.status);

    // needs_review with every P-number FIXED prints Converged: no and is still the earlier record next run
    const t4 = [A, B].join('\n');
    await h.run('epic', [reviewAnswer({ issues: finding('MEDIUM', 'Only one', B) })], { text: t4, source: 'nr.md' });
    const t5 = [A, B2].join('\n');
    r = await h.run('epic', [reviewAnswer({ status: 'NEEDS_REVIEW', earlier: ['P1 FIXED'] })], { text: t5, source: 'nr.md' });
    assert(r.exitCode === 3 && /^Converged: no/.test(r.lines[1] ?? ''), 'a re-review ending needs_review with every P-number FIXED: Converged: no', r.lines.join('; '));
    await h.run('epic', [reviewAnswer()], { text: `${t5}\n${C}`, source: 'nr.md' });
    assert(!!h.files()['CHANGES.md'] && h.files()['CHANGES.md'].includes(C), 'a needs_review record is still the earlier record of the next run');

    // E-1: an old record without stored text
    const old: ReviewRecord = { schema: 'kg-review/1', kind: 'epic', sha256: textHash('old text'), status: 'pass', model_status: 'pass', findings: [{ severity: 'medium', title: 'Old finding', evidence: '', expected: '', actual: '' }], text: '', error: null, source: 'old.md', runner: 'claude', launcher: 'claude', model: 'opus', prompt_sha256: '0'.repeat(64), kg_version: 'test', started_at: '2026-01-01T00:00:00.000Z', finished_at: '2026-01-01T00:00:00.000Z' };
    writeRecord(g.kgDir, old);
    r = await h.run('epic', [reviewAnswer({ issues: finding('MEDIUM', 'New finding', A) })], { text: t1, source: 'old.md' });
    assert(/^Converged: no \(first review: the earlier record has no stored text/.test(r.lines[1] ?? '') && JSON.stringify(h.startFiles()) === '["EPIC.md"]', 'E-1: an old record has no stored text: a first review that names the case', r.lines[1]);

    // E-21: a first review with only LOW findings
    r = await h.run('epic', [reviewAnswer({ issues: finding('LOW', 'Just a nit', A) })], { text: [A, D].join('\n'), source: 'low.md' });
    assert(r.lines[1] === 'Converged: yes (first review: no finding at MEDIUM or above)', 'E-21: a first review with only LOW findings: Converged: yes', r.lines[1]);

    // E-2: an output review after the Epic was edited
    const epic1 = `Epic text one.\n${A}\n${B}`;
    const out1 = `Output text one.\n${C}\n${D}`;
    r = await h.run('output', [reviewAnswer({ issues: finding('MEDIUM', 'Only in the Epic', B) })], { text: out1, epic: epic1, source: 'OUTPUT.md' });
    assert(rec(g, 'output', out1)?.epic_sha256 === textHash(epic1) && rec(g, 'output', out1)?.findings[0]?.counted === true, 'E-18: a first output review stores the Epic hash and a MEDIUM quoting only Epic text as counted', JSON.stringify(rec(g, 'output', out1)?.findings));
    const out2 = `${out1}\n${E}`;
    r = await h.run('output', [reviewAnswer()], { text: out2, epic: `${epic1}\nEdited.`, source: 'OUTPUT.md' });
    assert(/^Converged: (yes|no) \(earlier review/.test(r.lines[1] ?? '') && JSON.stringify(h.startFiles()) === '["CHANGES.md","EPIC.md","EPIC_CHANGES.md","OUTPUT.md","PREVIOUS_REVIEW.md"]', 'E-2: the Epic changed between two output reviews: a re-review with EPIC_CHANGES.md (Epic knowle-7m4qrap)', `${r.lines[1]} ${JSON.stringify(h.startFiles())}`);
    r = await h.run('output', [reviewAnswer({ earlier: ['P1 FIXED'] })], { text: `${out2}\nMore output.`, epic: `${epic1}\nEdited.`, source: 'OUTPUT.md' });
    assert(h.startFiles().includes('PREVIOUS_REVIEW.md') && /^Converged: yes/.test(r.lines[1] ?? ''), 'the same Epic as the earlier output review: a re-review');
    // E-11: a MEDIUM that quotes only Epic text counts, found nowhere in OUTPUT.md
    r = await h.run('output', [reviewAnswer({ issues: finding('MEDIUM', 'Epic quote', 'Epic text one.') })], { text: `${out2}\nMore output.\nAnd more.`, epic: `${epic1}\nEdited.`, source: 'OUTPUT.md' });
    assert(/^Converged: no/.test(r.lines[1] ?? ''), 'E-11: a MEDIUM quoting only Epic text counts in an output re-review', r.lines[1]);

    // E-3: a project template copy whose roles lack the earlier section
    const set = g.set();
    const name = set.set.step_prompts.review;
    const noEarlier = { ...set, roles: { ...set.roles, [name]: { ...set.roles[name], output: { ...set.roles[name].output!, earlier: undefined } } } } as TemplateSet;
    await h.run('epic', [reviewAnswer({ issues: finding('MEDIUM', 'x', A) })], { text: t1, source: 'tpl.md' });
    r = await h.run('epic', [reviewAnswer()], { text: `${t1}\n${D}`, source: 'tpl.md', set: noEarlier });
    assert(/first review: .*template/.test(r.lines[1] ?? '') && JSON.stringify(h.startFiles()) === '["EPIC.md"]', 'E-3: a template copy without the earlier declaration: a first review that names the template', r.lines[1]);
    // E-20: roles declare earlier, the prompt says nothing about it: still a re-review, unanswered numbers are OPEN, an earlier HIGH fails
    await h.run('epic', [reviewAnswer({ status: 'FAIL', issues: finding('HIGH', 'Serious', A) })], { text: t1, source: 'old-prompt.md' });
    const oldPrompt = { ...set, texts: { ...set.texts, [name]: 'You review.\n### Review Result\nStatus: PASS\n' } } as TemplateSet;
    r = await h.run('epic', [reviewAnswer()], { text: `${t1}\n${D}`, source: 'old-prompt.md', set: oldPrompt });
    assert(h.startFiles().includes('PREVIOUS_REVIEW.md') && r.exitCode === 1 && r.record?.status === 'fail', 'E-20: a prompt without earlier findings text: still a re-review, the unanswered HIGH fails', r.lines.join('; '));

    // E-13: answers: an unknown number names the existing ones; no runner start
    await h.run('epic', [reviewAnswer({ issues: [...finding('MEDIUM', 'm1', A), ...finding('MEDIUM', 'm2', B), ...finding('MEDIUM', 'm3', C)] })], { text: t1, source: 'ans.md' });
    r = await h.run('epic', [reviewAnswer()], { text: `${t1}\n${D}`, source: 'ans.md', answers: { P9: 'x' } });
    assert(r.exitCode === 2 && h.starts() === 0 && ['P1', 'P2', 'P3'].every(p => r.lines.join(' ').includes(p)), 'E-13: --answer P9 with P1 to P3: exit 2, no start, the message names the existing numbers', r.lines.join('; '));
    r = await h.run('epic', [reviewAnswer()], { text: [A, E].join('\n'), source: 'fresh.md', answers: { P1: 'x' } });
    assert(r.exitCode === 2 && h.starts() === 0 && /no earlier review/.test(r.lines.join(' ')), 'E-13: an answer on a first review: exit 2, no start, says there is no earlier review', r.lines.join('; '));
    const FIX = ' | fix: run the same command without --answer (a first review lists its findings anew)';
    assert(r.lines.join(' ').endsWith(FIX), 'R-3: an answer on a first Epic review: the line ends with the fix', r.lines.join('; '));
    r = await h.run('output', [reviewAnswer()], { text: [A, E].join('\n'), epic: t1, source: 'fresh-out.md', answers: { P1: 'x' } });
    assert(r.exitCode === 2 && h.starts() === 0 && r.lines.join(' ').endsWith(FIX), 'R-3: an answer on a first output review: the line ends with the fix', r.lines.join('; '));
    r = await h.run('epic', [reviewAnswer()], { text: `${t1}\n${D}`, source: 'ans.md', answers: { P9: 'x' } });
    assert(r.exitCode === 2 && !r.lines.join(' ').includes('| fix:') && /no such earlier finding \| the numbers are/.test(r.lines.join(' ')), 'E-4: an unknown number keeps its line, with no fix suffix', r.lines.join('; '));

    // E-14: a timeout keeps a verdict record; on a text with no record it writes an error record
    const keep = [A, C, D].join('\n');
    await h.run('epic', [reviewAnswer({ issues: finding('MEDIUM', 'Kept', C) })], { text: keep, source: 'k.md' });
    const path = join(reviewsDir(g.kgDir), `epic-${textHash(keep).replace('sha256:', '').slice(0, 16)}.json`);
    const before = readFileSync(path, 'utf-8');
    r = await h.run('epic', [reviewAnswer()], { text: keep, source: 'k.md', env: { FAKE_RUNNER_EXIT: '3' } });
    assert(r.exitCode === 4 && readFileSync(path, 'utf-8') === before, 'E-14, AC-13: an error run leaves the verdict record byte-identical', r.lines.join('; '));
    r = await h.run('epic', [reviewAnswer({ earlier: ['P1 FIXED'] })], { text: `${keep}\n${E}`, source: 'k.md' });
    assert(/^Converged: yes/.test(r.lines[1] ?? '') && (h.files()['PREVIOUS_REVIEW.md'] ?? '').includes('Kept'), 'E-14: the next run uses the kept pass record as earlier', r.lines.join('; '));
    const fresh = `${keep}\nAn entirely new line for a new record.`;
    r = await h.run('epic', [reviewAnswer()], { text: fresh, source: 'n.md', env: { FAKE_RUNNER_EXIT: '3' } });
    assert(r.exitCode === 4 && rec(g, 'epic', fresh)?.status === 'error', 'E-14: an error run on a text with no record writes an error record');
    // E-15: two Epics from files of the same name: the second sees the first
    await h.run('epic', [reviewAnswer({ issues: finding('MEDIUM', 'Same name', A) })], { text: 'Totally different one.\nSecond line here.', source: 'same.md' });
    r = await h.run('epic', [reviewAnswer()], { text: 'Another unrelated Epic.\nWith other lines.', source: 'same.md' });
    assert(r.exitCode === 0 && (h.files()['CHANGES.md'] ?? '').includes('Another unrelated Epic.') && (h.files()['PREVIOUS_REVIEW.md'] ?? '').includes('Same name'), 'E-15: the same file name: the second sees the first and still runs');
  } finally { g.cleanup(); }
}

async function partC(): Promise<void> {
  console.error('\n📋 Part C: --answer through the commands (T-2.3)');
  const g = await makeGoodPacketCopy({ prefix: 'kg-conv-c-' });
  const log = join(g.repo.tmp, 'fake.log');
  const answers = join(g.repo.tmp, 'answers.json');
  const copy = join(g.repo.tmp, 'copy');
  const P = fakeClaudePath(g);
  const cli = (args: string[], texts: string[] = [reviewAnswer()]) => {
    writeFileSync(answers, JSON.stringify(texts));
    rmSync(log, { force: true });
    const r = spawnSync(TSX, [CLI, ...args], { cwd: g.root, encoding: 'utf-8', env: { ...g.env, PATH: P, FAKE_RUNNER_LOG: log, FAKE_RUNNER_ANSWERS: answers, FAKE_RUNNER_COPY_DIR: copy } });
    return { status: r.status, out: r.stdout ?? '', errOut: r.stderr ?? '' };
  };
  const startsN = () => (existsSync(log) ? readFileSync(log, 'utf-8').split('\n').filter(l => l.includes('"argv"')).length : 0);
  try {
    // the review runs the Epic check first (Epic knowle-7m4qrap): the files hold an Epic the check accepts
    const base = `# Bulk invoice export\n\n${shippedEpicBody()}`;
    const edited = `${base}\n\nOne more plain line for the second run.`;
    const file = join(g.repo.tmp, 'e13.md');
    writeFileSync(file, base);
    let r = cli(['pr', 'epic', 'review', '--file', file], [reviewAnswer({ issues: [...finding('MEDIUM', 'm1', A), ...finding('MEDIUM', 'm2', B), ...finding('MEDIUM', 'm3', C)] })]);
    assert(r.status === 0 && r.out.includes('Converged: no (first review') && r.out.includes('P3 [medium] m3'), 'the command prints the Converged line and the P-numbers', r.out + r.errOut);
    writeFileSync(file, edited);
    r = cli(['pr', 'epic', 'review', '--file', file, '--answer', 'P2=a', '--answer', 'P2=b']);
    assert(r.status === 2 && startsN() === 0 && hasRule(r.errOut, 'P2'), 'E-13: the same P-number twice: exit 2, no start', r.errOut);
    r = cli(['pr', 'epic', 'review', '--file', file, '--answer', 'P2=']);
    assert(r.status === 2 && startsN() === 0, 'E-13: an empty answer text: exit 2, no start', r.errOut);
    r = cli(['pr', 'epic', 'review', '--file', file, '--answer', 'P9=x']);
    assert(r.status === 2 && startsN() === 0 && hasRule(r.out + r.errOut, 'P1') && hasRule(r.out + r.errOut, 'P3'), 'E-13: P9 with P1 to P3: exit 2, no start, names the existing numbers', r.out + r.errOut);
    r = cli(['pr', 'epic', 'review', '--file', file, '--answer', 'P1=because', '--answer', 'P3=other'], [reviewAnswer({ earlier: ['P1 FIXED', 'P2 FIXED', 'P3 FIXED'] })]);
    assert(r.status === 0 && startsN() === 1 && /Converged: yes/.test(r.out) && readFileSync(join(copy, 'PREVIOUS_REVIEW.md'), 'utf-8').includes('because'), 'two repeated --answer options reach PREVIOUS_REVIEW.md (R-8)', r.out + r.errOut);
    const other = join(g.repo.tmp, 'first.md');
    writeFileSync(other, `# A brand new plan\n\n${shippedEpicBody()}`);
    r = cli(['pr', 'epic', 'review', '--file', other, '--answer', 'P1=x']);
    assert(r.status === 2 && startsN() === 0 && /no earlier review/.test(r.out + r.errOut), 'E-13: an answer on a first review: exit 2, no start', r.out + r.errOut);
    r = cli(['pr', 'output', 'review', '--file', other, '--epic-file', other, '--answer', 'P1=x']);
    assert(r.status === 2 && startsN() === 0, 'the output review accepts the same option and refuses it the same way', r.out + r.errOut);
  } finally { g.cleanup(); }
}

const newShape = (kind: ReviewKind, text: string, status: ReviewRecord['status'], epic?: string): ReviewRecord => {
  const now = new Date().toISOString();
  return { schema: 'kg-review/1', kind, sha256: textHash(text), status, model_status: status, findings: [{ severity: 'medium', title: 't', evidence: '"x"', expected: 'y', actual: '', counted: false, carried: false } as ReviewRecord['findings'][number]],
    text: 'x\n', error: null, source: 'fixture', runner: 'claude', launcher: 'claude', model: 'opus', prompt_sha256: '0'.repeat(64), kg_version: 'test', started_at: now, finished_at: now,
    ...({ reviewed_text: normalizeText(text), ...(epic ? { epic_sha256: textHash(epic) } : {}), earlier: null, answers: {}, converged: false, first_review_reason: null } as object) } as ReviewRecord;
};

async function partD(): Promise<void> {
  console.error('\n📋 Part D: the gate and rule V5 are unchanged (T-2.3)');
  // kg change new
  const fx = makePrProject({ prefix: 'kg-conv-d-' });
  try {
    gitc(fx.root, 'checkout', '-q', '-b', 'feat/conv');
    const set = fx.set();
    const ref = 'upcozm-conv001';
    const cli = (args: string[]) => { const r = spawnSync(TSX, [CLI, ...args], { cwd: fx.root, encoding: 'utf-8', env: fx.env }); return { status: r.status, out: r.stdout ?? '', errOut: r.stderr ?? '' }; };
    writeBead(fx.kgDir, ref, 'Conv', 'The description of the Epic.', 1, undefined, false);
    const text = epicOf(set, 'Conv', 'The description of the Epic.');
    const old = newShape('epic', text, 'pass');
    const oldShape: Record<string, unknown> = { ...old };
    for (const k of ['reviewed_text', 'earlier', 'answers', 'converged', 'first_review_reason']) delete oldShape[k];
    oldShape.findings = [{ severity: 'medium', title: 't', evidence: '', expected: '', actual: '' }];
    writeRecord(fx.kgDir, oldShape as unknown as ReviewRecord);
    let r = cli(['pr', 'new', 'conv-a', '--bead', ref]);
    assert(r.status === 0, 'E-16: an old-shape record still opens a packet', r.out + r.errOut);
    rmSync(reviewsDir(fx.kgDir), { recursive: true, force: true });
    gitc(fx.root, 'checkout', '-q', '-b', 'feat/conv2');
    writeRecord(fx.kgDir, newShape('epic', text, 'pass'));
    r = cli(['pr', 'new', 'conv-b', '--bead', ref]);
    assert(r.status === 0, 'E-19: a new-shape pass record with converged false opens a packet', r.out + r.errOut);
    rmSync(reviewsDir(fx.kgDir), { recursive: true, force: true });
    gitc(fx.root, 'checkout', '-q', '-b', 'feat/conv3');
    writeRecord(fx.kgDir, newShape('epic', text, 'fail'));
    r = cli(['pr', 'new', 'conv-c', '--bead', ref]);
    assert(r.status === 0, 'E-19: a new-shape fail record is accepted by kg change new exactly as an old-shape fail record is today', r.out + r.errOut);
  } finally { fx.cleanup(); }

  const g = await makeGoodPacketCopy({ prefix: 'kg-conv-dg-' });
  try {
    const userFile = userFileOf(g);
    const decide = (command: string) => hookDecision({ command, cwd: g.root, sessionId: '' }, { userFile, env: {} });
    writeFileSync(join(g.kgDir, 'installed.json'), JSON.stringify({ artifacts: { '.claude/skills/kg-work/SKILL.md': 'abc123abc123' } }));
    const set = g.set();
    const bead = (await readBead(g.project(), g.beadRef, '')).bead;
    if (!bead) throw new Error('fixture bead missing');
    const epic = epicOf(set, bead.title, bead.description);
    const output = readFileSync(join(g.dir, 'OUTPUT.md'), 'utf-8');
    mkdirSync(join(g.root, 'lib'), { recursive: true });
    writeFileSync(join(g.root, 'lib', 'reviewed.dart'), 'void reviewed() {}\n');
    gitc(g.root, 'add', 'lib/reviewed.dart');
    const both = (status: ReviewRecord['status']) => { rmSync(reviewsDir(g.kgDir), { recursive: true, force: true }); writeRecord(g.kgDir, newShape('epic', epic, status)); writeRecord(g.kgDir, newShape('output', output, status, epic)); };
    both('pass');
    let d = await decide('git commit -m fix');
    assert(d.code === 0 && d.lines.length === 0, 'E-19: the commit gate accepts new-shape pass records with converged false', d.lines.join('\n'));
    both('fail');
    d = await decide('git commit -m fix');
    assert(d.code === 0, 'E-19: the commit gate treats a new-shape fail record as it treats an old one today (a verdict was reached)', d.lines.join('\n'));
    // V5
    const gate = async () => runGate({ root: g.root, sessionId: '', userFile, env: {} });
    const rules = (x: { violations: { rule: string }[] }) => x.violations.map(v => v.rule).filter(v => /^V\d$/.test(v)).sort().join(',');
    const q = readPacket(g.dir); q.review_mode = 'agent'; q.author_model = 'sonnet'; writePacket(g.dir, q);
    await writeCurrentVerdict(g, { model: 'opus' });
    both('pass');
    let x = await gate();
    assert(rules(x) === '' && x.exitCode === 0, 'E-19: rule V5 accepts new-shape pass records with converged false', x.lines.join('; '));
    both('fail');
    x = await gate();
    assert(rules(x) === 'V5,V5', 'E-19: rule V5 refuses new-shape fail records, as it refuses old ones', x.lines.join('; '));
  } finally { g.cleanup(); }
}

function partE(): void {
  console.error('\n📋 Part E: the docs, the skills and the shipped prompt (T-2.4)');
  const read = (p: string): string => (existsSync(join(REPO, p)) ? readFileSync(join(REPO, p), 'utf-8') : '');
  const flow = read('.claude/rules/pr-flow.md');
  const skill = read('skills/kg-work/SKILL.md');
  const installed = read('.claude/skills/kg-work/SKILL.md');
  const prompt = read('assets/pr/templates/REVIEW_PROMPT.md');
  const roles = read('assets/pr/templates/REVIEW_PROMPT.roles.json');
  const stop = (t: string) => /until it prints `?Converged: yes`?/.test(t) && /always fix a blocker or high/i.test(t);
  assert(stop(flow) && /Converged: no/.test(flow), 'pr-flow.md: the stop rule and the meaning of the Converged line (R-12, AC-10)');
  assert(flow.split('\n').some(l => l.startsWith('- Convergence') && l.includes('changed_lines') && l.includes('removed_lines')), 'R-6: the pr-flow.md convergence line names earlier.changed_lines and removed_lines');
  assert(stop(skill) && stop(installed), 'both kg-work skill copies: the stop rule (R-12, AC-10)');
  const block4 = (t: string) => t.split('\n').filter(l => l.startsWith('4. **Plan**')).join('\n');
  assert(block4(skill) !== '' && block4(skill) === block4(installed), 'the installed kg-work copy holds the same block 4 as the shipped source (R-12)');
  assert(/straight double quotes/.test(prompt) && /removed line/.test(prompt) && /P-number/.test(prompt) && prompt.includes('### Earlier Findings') && /FIXED/.test(prompt), 'the shipped prompt: the three asks and the earlier-findings answer form (R-4, AC-15)');
  assert(roles.includes('### Earlier Findings') && roles.includes('"earlier"'), 'the roles file declares the earlier section (R-4)');
  for (const f of ['docs/cli.md', 'docs/key-files.md', 'docs/testing.md']) {
    const t = read(f);
    assert(t.includes('--answer') && t.includes('src/pr/review-converge.ts') && t.includes('scripts/pr-review-converge-test.ts'), `${f} names --answer, src/pr/review-converge.ts and the new test (R-12)`);
  }
}

const only = process.argv[2];
(async () => {
  if (!only || only === 'A') await partA();
  if (!only || only === 'B') { await partB(); await partB3(); await partB2(); }
  if (!only || only === 'C') await partC();
  if (!only || only === 'D') await partD();
  if (!only || only === 'E') partE();
})().catch(e => { console.error(e); failed++; }).finally(() => {
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
  rmSync(NODE_BIN, { recursive: true, force: true });
  process.exit(failed > 0 ? 1 : 0);
});
