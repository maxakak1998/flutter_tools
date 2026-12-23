#!/usr/bin/env npx tsx
/**
 * A review picks up where the last one stopped (Epic knowle-7m4qrap, decision b05b8a1b):
 *   Part A: `kg change epic review` runs the Epic check first and refuses with exit 2 before any runner (E-1 to E-3).
 *   Part B: one Epic keeps one review history across a file and a bead; the title line is not a changed line (E-4 to E-8).
 *   Part C: an Epic or umbrella edit keeps an output or coverage review a re-review; the round; the gate line (E-9 to E-13).
 *   Part D: the docs name the rules (E-14).
 * No model is ever started (scripts/fixtures/fake-runner.mjs).
 * Usage: npx tsx scripts/review-cascade-test.ts [A|B|C|D]
 */
import { writeExe } from './fixtures/exe.js';
import { spawnSync } from 'child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { TSX, CLI, makeGoodPacketCopy, writeBead, epicDescription, FIX_TITLE, type GoodPacket } from './fixtures/pr-fixture.js';
import { reviewAnswer } from './fixtures/review-answer.js';
import { runReview, staleReviewLine, readRecord, textHash, normalizeText, reviewsDir, writeRecord, type ReviewKind, type ReviewRecord, type ReviewRun } from '../src/pr/agent-review.js';
import { hasRule } from './fixtures/rule-id.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const REPO = new URL('..', import.meta.url).pathname;
const FAKE = join(REPO, 'scripts', 'fixtures', 'fake-runner.mjs');
const NODE_BIN = mkdtempSync(join(tmpdir(), 'kg-casc-node-'));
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
const D = 'Delta rule: every export is written to the audit log.';
const E = 'Epsilon rule: audit entries are kept for a year.';
const NAMES = ['EPIC.md', 'EPIC_CHANGES.md', 'OUTPUT.md', 'COVERAGE.md', 'PREVIOUS_REVIEW.md', 'CHANGES.md'];

interface Harness {
  run(kind: ReviewKind, texts: string[], o: { text: string; epic?: string; source: string; answers?: Record<string, string> }): Promise<ReviewRun>;
  files(): Record<string, string>;
  prompt(): string;
  startFiles(): string[];
}
function harness(g: GoodPacket): Harness {
  const log = join(g.repo.tmp, 'fake.log');
  const answers = join(g.repo.tmp, 'answers.json');
  const copy = join(g.repo.tmp, 'copy');
  const promptOut = join(g.repo.tmp, 'prompt.txt');
  const P = fakeClaudePath(g);
  return {
    async run(kind, texts, o) {
      writeFileSync(answers, JSON.stringify(texts));
      rmSync(log, { force: true }); rmSync(copy, { recursive: true, force: true }); rmSync(promptOut, { force: true });
      return runReview({
        kgDir: g.kgDir, settings: g.settings(), set: g.set(), kind, text: o.text, epic: o.epic ?? o.text, source: o.source, answers: o.answers,
        env: { PATH: P, FAKE_RUNNER_LOG: log, FAKE_RUNNER_ANSWERS: answers, FAKE_RUNNER_COPY_DIR: copy, FAKE_RUNNER_PROMPT_OUT: promptOut },
      } as Parameters<typeof runReview>[0]);
    },
    files() {
      const out: Record<string, string> = {};
      if (!existsSync(copy)) return out;
      for (const n of NAMES) if (existsSync(join(copy, n))) out[n] = readFileSync(join(copy, n), 'utf-8');
      return out;
    },
    prompt: () => (existsSync(promptOut) ? readFileSync(promptOut, 'utf-8') : ''),
    startFiles() {
      const l = existsSync(log) ? readFileSync(log, 'utf-8').split('\n').filter(x => x.includes('"argv"')) : [];
      return l.length ? (JSON.parse(l[0]) as { files: string[] }).files : [];
    },
  };
}
type Rec = ReviewRecord & { round?: number; reviewed_epic_text?: string; first_review_reason?: string | null; findings: Array<ReviewRecord['findings'][number] & { counted?: boolean }> };
const rec = (g: GoodPacket, kind: ReviewKind, text: string): Rec | null => readRecord(g.kgDir, kind, text) as Rec | null;
const countRecords = (g: GoodPacket): number => (existsSync(reviewsDir(g.kgDir)) ? readdirSync(reviewsDir(g.kgDir)).filter(n => n.endsWith('.json')).length : 0);

async function partA(): Promise<void> {
  console.error('\n📋 Part A: the Epic check runs first (R-1, E-1 to E-3)');
  const g = await makeGoodPacketCopy({ prefix: 'kg-casc-a-' });
  const log = join(g.repo.tmp, 'fake.log');
  const answers = join(g.repo.tmp, 'answers.json');
  const P = fakeClaudePath(g);
  const cli = (args: string[]) => {
    writeFileSync(answers, JSON.stringify([reviewAnswer()]));
    rmSync(log, { force: true });
    const r = spawnSync(TSX, [CLI, ...args], { cwd: g.root, encoding: 'utf-8', env: { ...g.env, PATH: P, FAKE_RUNNER_LOG: log, FAKE_RUNNER_ANSWERS: answers } });
    return { status: r.status, out: r.stdout ?? '', errOut: r.stderr ?? '' };
  };
  const startsN = (): number => (existsSync(log) ? readFileSync(log, 'utf-8').split('\n').filter(l => l.includes('"argv"')).length : 0);
  try {
    const body = epicDescription(g.set());
    const bare = join(g.repo.tmp, 'bare.md');
    writeFileSync(bare, `${FIX_TITLE}\n\n${body}`);
    const before = countRecords(g);
    let r = cli(['change', 'epic', 'review', '--file', bare]);
    const all = r.out + r.errOut;
    assert(r.status === 2 && hasRule(all, 'P2') && /the Epic check reports \d+ fault\(s\), so no review was started \| fix: .*kg change epic check --file .*bare\.md.*kg change epic review --file .*bare\.md/.test(all), 'E-1: a bare first line: the P2 line, the refusal line, exit 2', `${r.status} ${all}`);
    assert(startsN() === 0 && countRecords(g) === before, 'E-1: no runner call and no new record', `${startsN()} starts, ${countRecords(g)} records`);

    writeBead(g.kgDir, 'knowle-casc001', 'Plan', '# Problem\nUp to 500 invoices fail.\n', 1, undefined, false);
    r = cli(['change', 'epic', 'review', 'knowle-casc001']);
    const all2 = r.out + r.errOut;
    assert(r.status === 2 && hasRule(all2, 'P6') && /so no review was started \| fix: .*kg change epic check knowle-casc001.*kg change epic review knowle-casc001/.test(all2), 'E-2: a bead with a number and no source: the P6 line, the refusal line, exit 2', `${r.status} ${all2}`);
    assert(startsN() === 0 && countRecords(g) === before, 'E-2: no runner call and no new record', `${startsN()} starts`);

    const good = join(g.repo.tmp, 'good.md');
    writeFileSync(good, `# ${FIX_TITLE}\n\n${body}`);
    const beforeGood = countRecords(g);
    r = cli(['change', 'epic', 'review', '--file', good]);
    assert(r.status === 0 && startsN() === 1 && countRecords(g) === beforeGood + 1 && r.out.includes('Epic review pass'), 'E-3: a text the check accepts: the runner starts and a record is written, as today', `${r.status} ${r.out}${r.errOut}`);
  } finally { g.cleanup(); }
}

async function partB(): Promise<void> {
  console.error('\n📋 Part B: one Epic, one history (R-2, R-3, R-7, E-4 to E-8)');
  const g = await makeGoodPacketCopy({ prefix: 'kg-casc-b-' });
  const h = harness(g);
  try {
    // E-4: a file, then the bead with another mark on the title line and one edited line
    const file1 = `# Hooks push each file once\n${A}\n${B}\n${C}`;
    await h.run('epic', [reviewAnswer({ issues: finding('MEDIUM', 'First medium', B) })], { text: file1, source: 't.md' });
    const bead1 = `EPIC: Hooks push each file once\n${A}\n${B2}\n${C}`;
    let r = await h.run('epic', [reviewAnswer({ earlier: ['* [P1] OPEN: still'] })], { text: bead1, source: 'bead knowle-x1' });
    const f4 = h.files();
    assert('PREVIOUS_REVIEW.md' in f4 && (f4['PREVIOUS_REVIEW.md'] ?? '').includes('First medium') && hasRule(f4['PREVIOUS_REVIEW.md'] ?? '', 'P1'), 'E-4: the bead review is a re-review: PREVIOUS_REVIEW.md lists the file review\'s MEDIUM as P1', JSON.stringify(f4));
    const chg = f4['CHANGES.md'] ?? '';
    assert(chg.includes(B2) && !chg.includes('Hooks push each file once'), 'E-3, E-4: CHANGES.md lists the edited line and not the title line', chg);
    assert(/^Epic review \w+, round 2 of 4: runner/.test(r.lines[0] ?? '') && rec(g, 'epic', bead1)?.round === 2, 'E-4: round 2, printed and stored', `${r.lines[0]} ${rec(g, 'epic', bead1)?.round}`);

    // E-5: the reverse order, a bead first and then a file with the same title words
    const bead2 = `EPIC: Export audit stays on\n${A}\n${B}`;
    await h.run('epic', [reviewAnswer({ issues: finding('MEDIUM', 'Bead medium', B) })], { text: bead2, source: 'bead knowle-x2' });
    await h.run('epic', [reviewAnswer({ earlier: ['* [P1] OPEN: still'] })], { text: `# Export audit stays on\n${A}\n${B2}`, source: 'u.md' });
    assert('PREVIOUS_REVIEW.md' in h.files() && (h.files()['PREVIOUS_REVIEW.md'] ?? '').includes('Bead medium') && (h.files()['CHANGES.md'] ?? '').includes(B2), 'E-5: a file with the bead\'s title words is a re-review of the bead\'s record', JSON.stringify(h.files()));

    // E-6: a.md, then b.md (same title, later), then a.md again: the newer record is the earlier one
    const a1 = `# Newest record wins\n${A}\n${B}\n${C}`;
    const b1 = `${a1}\n${D}`;
    const a2 = `${b1}\n${E}`;
    await h.run('epic', [reviewAnswer()], { text: a1, source: 'a.md' });
    await h.run('epic', [reviewAnswer()], { text: b1, source: 'b.md' });
    await h.run('epic', [reviewAnswer()], { text: a2, source: 'a.md' });
    const c6 = h.files()['CHANGES.md'] ?? '';
    assert(c6.includes(E) && !c6.includes(D), 'E-6: the run reads b.md\'s newer record: CHANGES.md lists only the line added since it', c6);

    // E-7: a new source with a title no record has is a first review
    r = await h.run('epic', [reviewAnswer({ issues: finding('MEDIUM', 'x', A) })], { text: `# A title nobody used\n${A}`, source: 'new.md' });
    assert(/^Converged: no \(first review: no earlier review of this source/.test(r.lines[1] ?? '') && h.startFiles().join() === 'EPIC.md', 'E-7: a new source with new title words: a first review, today\'s reason', r.lines.join('; '));

    // E-8: the same source after a title change is a re-review whose CHANGES.md lists the title line
    await h.run('epic', [reviewAnswer()], { text: `# Old words\n${A}\n${B}`, source: 'rename.md' });
    await h.run('epic', [reviewAnswer()], { text: `# New words\n${A}\n${B}`, source: 'rename.md' });
    assert('PREVIOUS_REVIEW.md' in h.files() && (h.files()['CHANGES.md'] ?? '').includes('New words'), 'E-8: the same source with a changed title: a re-review, CHANGES.md lists the title line', JSON.stringify(h.files()));

    // E-12 (part): a record written before this change has no round: the re-review is round 2
    const old: ReviewRecord = { schema: 'kg-review/1', kind: 'epic', sha256: textHash('# Old round words\nline one here'), status: 'pass', model_status: 'pass', findings: [], text: '', error: null, source: 'oldround.md', runner: 'claude', launcher: 'claude', model: 'opus', prompt_sha256: '0'.repeat(64), kg_version: 'test', started_at: '2026-01-01T00:00:00.000Z', finished_at: '2026-01-01T00:00:00.000Z', reviewed_text: '# Old round words\nline one here' } as ReviewRecord;
    writeRecord(g.kgDir, old);
    const t = '# Old round words\nline one here\nline two here';
    r = await h.run('epic', [reviewAnswer()], { text: t, source: 'oldround.md' });
    assert(/, round 2 of 4: runner/.test(r.lines[0] ?? '') && rec(g, 'epic', t)?.round === 2, 'E-12: a re-review of an old record without round stores and prints round 2', `${r.lines[0]} ${rec(g, 'epic', t)?.round}`);

    // E-12: three reviews of one history
    const h1 = '# Rounds are counted\nline one here';
    r = await h.run('epic', [reviewAnswer()], { text: h1, source: 'rounds.md' });
    const l1 = r.lines[0] ?? '';
    const h2 = `${h1}\nline two here`;
    r = await h.run('epic', [reviewAnswer()], { text: h2, source: 'bead knowle-x3' });
    const l2 = r.lines[0] ?? '';
    const h3 = `${h2}\nline three here`;
    r = await h.run('epic', [reviewAnswer()], { text: h3, source: 'rounds.md' });
    const l3 = r.lines[0] ?? '';
    assert(/, round 1 of 4: runner/.test(l1) && /, round 2 of 4: runner/.test(l2) && /, round 3 of 4: runner/.test(l3) && [h1, h2, h3].map(x => rec(g, 'epic', x)?.round).join() === '1,2,3', 'E-12: three reviews of one history print and store round 1, 2, 3', `${l1} | ${l2} | ${l3}`);
  } finally { g.cleanup(); }
}

async function partC(): Promise<void> {
  console.error('\n📋 Part C: an Epic edit keeps the output and coverage review going (R-4 to R-8, E-9 to E-13)');
  const g = await makeGoodPacketCopy({ prefix: 'kg-casc-c-' });
  const h = harness(g);
  try {
    const epic1 = `EPIC: Output reviews continue\n${A}\n${B}`;
    const out1 = `Output text one.\n${C}\n${D}`;
    const out2 = `${out1}\nOutput line two is long enough.`;
    const out3 = `${out2}\nOutput line three is long enough.`;
    await h.run('output', [reviewAnswer({ issues: finding('MEDIUM', 'Output one', D) })], { text: out1, epic: epic1, source: 'OUT.md' });
    assert(rec(g, 'output', out1)?.reviewed_epic_text === normalizeText(epic1), 'R-4: an output record stores the Epic text it read', String(rec(g, 'output', out1)?.reviewed_epic_text));
    await h.run('output', [reviewAnswer({ earlier: ['* [P1] OPEN: still'] })], { text: out2, epic: epic1, source: 'OUT.md', answers: { P1: 'because' } });

    // E-9: the Epic gains a line
    const epic2 = `${epic1}\n${E}`;
    const r = await h.run('output', [reviewAnswer({ earlier: ['* [P1] OPEN: still'], issues: [...finding('MEDIUM', 'Quotes the new Epic line', E), ...finding('MEDIUM', 'Quotes unchanged output', C)] })], { text: out3, epic: epic2, source: 'OUT.md' });
    const f9 = h.files();
    assert('PREVIOUS_REVIEW.md' in f9 && 'EPIC_CHANGES.md' in f9 && !/first review/.test(r.lines[1] ?? ''), 'E-9: the next output review is a re-review with EPIC_CHANGES.md', `${r.lines[1]} ${Object.keys(f9)}`);
    assert((f9['EPIC_CHANGES.md'] ?? '').includes(E) && !(f9['EPIC_CHANGES.md'] ?? '').includes(A), 'E-9: EPIC_CHANGES.md lists the new Epic line only', f9['EPIC_CHANGES.md']);
    assert(h.startFiles().includes('EPIC_CHANGES.md') && /EPIC_CHANGES\.md lists its changed and removed lines/.test(h.prompt()) && /the Epic changed since the earlier review/.test(h.prompt()) && /OUTPUT\.md/.test(h.prompt().split('\n').find(l => l.includes('EPIC_CHANGES.md lists')) ?? ''), 'E-9: the prompt\'s facts hold the EPIC_CHANGES.md line', h.prompt().slice(0, 900));
    const p = rec(g, 'output', out3);
    assert(!!p && p.findings.find(f => f.title === 'Quotes the new Epic line')?.counted === true && p.findings.find(f => f.title === 'Quotes unchanged output')?.counted === false, 'E-9: a new MEDIUM quoting the new Epic line counts, one quoting only unchanged output does not', JSON.stringify(p?.findings.map(f => [f.title, f.counted])));
    assert(p?.findings.find(f => f.carried)?.answer === 'because', 'E-9: the earlier finding keeps its answer', JSON.stringify(p?.findings));

    // E-10: a record in the old shape (no reviewed_epic_text) and an edited Epic: a first review with today's reason
    const oldOut = `Old output text.\n${C}`;
    writeRecord(g.kgDir, { schema: 'kg-review/1', kind: 'output', sha256: textHash(oldOut), status: 'pass', model_status: 'pass', findings: [], text: '', error: null, source: 'OLD.md', runner: 'claude', launcher: 'claude', model: 'opus', prompt_sha256: '0'.repeat(64), kg_version: 'test', started_at: '2026-01-01T00:00:00.000Z', finished_at: '2026-01-01T00:00:00.000Z', reviewed_text: normalizeText(oldOut), epic_sha256: textHash(epic1), earlier: null, answers: {}, converged: true, first_review_reason: 'x' } as ReviewRecord);
    const r10 = await h.run('output', [reviewAnswer()], { text: `${oldOut}\nMore.`, epic: epic2, source: 'OLD.md' });
    assert(/^Converged: (yes|no) \(first review: the Epic changed since the earlier output review/.test(r10.lines[1] ?? '') && !('EPIC_CHANGES.md' in h.files()), 'E-10: an old-shape record and an edited Epic: a first review with today\'s reason', r10.lines[1]);

    // E-11: a coverage review and an umbrella edit
    const umb1 = `Umbrella text.\n- 1. ${A}\n- 2. ${B}`;
    const table1 = '| item | verdict |\n| 1 | done |\n| 2 | done |';
    await h.run('coverage', [reviewAnswer()], { text: table1, epic: umb1, source: 'umbrella knowle-u1' });
    const umb2 = `${umb1}\n- 3. ${C}`;
    await h.run('coverage', [reviewAnswer({ earlier: ['* [P1] FIXED: ok'] })], { text: `${table1}\n| 3 | done |`, epic: umb2, source: 'umbrella knowle-u1' });
    const fact = h.prompt().split('\n').find(l => l.includes('EPIC_CHANGES.md lists')) ?? '';
    assert('PREVIOUS_REVIEW.md' in h.files() && 'EPIC_CHANGES.md' in h.files() && (h.files()['EPIC_CHANGES.md'] ?? '').includes(C) && fact.includes('umbrella text') && fact.includes('COVERAGE.md'), 'E-11: a coverage review after an umbrella edit: a re-review, EPIC_CHANGES.md and the facts line name the umbrella text and COVERAGE.md', `${Object.keys(h.files())} ${fact}`);

    // E-13: the commit gate line names the Epic's counts
    const set = g.set();
    const line = staleReviewLine(g.kgDir, set, 'output', 'OUT.md', out3, `${epic2}\nAnother Epic line.`, 'kg change output review');
    assert(line.includes('0 changed, 0 removed line; the Epic: 1 changed, 0 removed line'), 'E-13: an unchanged output contract whose Epic gained a line: the line names the Epic counts', line);
  } finally { g.cleanup(); }
}

function partD(): void {
  console.error('\n📋 Part D: the docs (R-9, E-14)');
  const read = (p: string): string => (existsSync(join(REPO, p)) ? readFileSync(join(REPO, p), 'utf-8') : '');
  const flow = read('.claude/rules/pr-flow.md');
  for (const ph of ['runs the Epic check first', 'same source or the same title words', 'the title line is not a changed line', 'reviewed_epic_text', 'EPIC_CHANGES.md', 'round <n>', 'b05b8a1b']) assert(flow.includes(ph), `E-14: .claude/rules/pr-flow.md holds "${ph}"`);
  const cli = read('docs/cli.md');
  for (const ph of ['runs the Epic check first', 'round <n>']) assert(cli.includes(ph), `E-14: docs/cli.md holds "${ph}"`);
  for (const f of ['docs/key-files.md', 'docs/testing.md']) assert(read(f).includes('scripts/review-cascade-test.ts'), `${f} lists scripts/review-cascade-test.ts`);
}

const only = process.argv[2];
(async () => {
  if (!only || only === 'A') await partA();
  if (!only || only === 'B') await partB();
  if (!only || only === 'C') await partC();
  if (!only || only === 'D') partD();
})().catch(e => { console.error(e); failed++; }).finally(() => {
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
  rmSync(NODE_BIN, { recursive: true, force: true });
  process.exit(failed > 0 ? 1 : 0);
});
