#!/usr/bin/env npx tsx
/**
 * What the coverage check reads in a table row (Epic knowle-e7erx1q, packet close-approve; umbrella items 45 to 48): a moved
 * row to a bead closed without its work, a machine temp path or the `<proof>` placeholder in a proof cell, the EV ids of a
 * fixed row against the packets of the children it names, the close line and the close proof of a review that did not
 * converge, and `kg change coverage new`. A temp project with sync-folder beads and packets, a fake reviewer. No model.
 * The test reaches the new behaviour only through functions and commands that exist on the old code, so a red run loads.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { writeExe } from './fixtures/exe.js';
import { reviewAnswer } from './fixtures/review-answer.js';
import { reviewsDir } from '../src/pr/agent-review.js';
import { makePrProject } from './fixtures/pr-fixture.js';
import { commitAll } from './fixtures/pr-git.js';
import { checkCoverage, coverageCloseProof, parseCoverageTable, runCoverageReview, type Decision } from '../src/pr/coverage.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const HEAD = '| item | verdict | by | proof |\n|---|---|---|---|\n';
const REPO = new URL('..', import.meta.url).pathname;
const FAKE = join(REPO, 'scripts', 'fixtures', 'fake-runner.mjs');
const NODE_BIN = mkdtempSync(join(tmpdir(), 'kg-covrows-node-'));
symlinkSync(process.execPath, join(NODE_BIN, 'node'));

function world() {
  const fx = makePrProject({ prefix: 'kg-covrows-' });
  const chunks = join(fx.kgDir, 'sync', 'chunks');
  mkdirSync(chunks, { recursive: true });
  const put = (ref: string, status: string, tags: string[] = [], blocked: string[] = [], content = 'T\n\nbody'): void =>
    writeFileSync(join(chunks, `${ref.replace(/\//g, '_')}.json`), JSON.stringify({ sync_id: `b-${ref}`, category: 'issue', summary: ref, content, tags, issue_ref: ref, issue_status: status, blocked_by: blocked, lifecycle: 'active' }));
  const done = (ref: string, content = 'T\n\nbody'): void => { put(ref, 'closed', [], [], content); put(`${ref}/pkt/T-1.1`, 'closed', ['pr-step']); };
  const commit = (ref: string): string => {
    writeFileSync(join(fx.root, `${ref}.txt`), ref);
    return commitAll(fx.root, `feat: ${ref}\n\nWhy: x\n\nRefs: ${ref}\nCo-Authored-By: Claude <noreply@anthropic.com>`);
  };
  /** A packet of this machine for `ref`: OUTPUT.md holds the EV ids `inOutput`, EVIDENCE.md the ids `inEvidence`. */
  const packet = (id: string, ref: string, inOutput: number[], inEvidence: number[]): void => {
    const dir = join(fx.kgDir, 'state', 'pr', id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'packet.json'), JSON.stringify({ schema: 'kg-pr-packet/1', id, title: id, mode: 'full', branch: id, bead: { ref, version: 1, content_sha256: 'x', items: {} } }));
    writeFileSync(join(dir, 'OUTPUT.md'), `# Output\n## Evidence Required\n${inOutput.map(n => `- [ ] [EV-${n}] proof ${n}`).join('\n')}\n`);
    writeFileSync(join(dir, 'EVIDENCE.md'), `# Evidence\n${inEvidence.map(n => `| [EV-${n}] | proof ${n} |`).join('\n')}\n`);
  };
  return { fx, put, done, commit, packet, project: fx.project() };
}

async function rows(): Promise<void> {
  console.error('\n📋 R-7 to R-9: the rows of a coverage table');
  const w = world();
  try {
    const U = 'knowle-umbrell';
    const [A, B] = ['knowle-aaaaaaa', 'knowle-bbbbbbb'];
    w.done(A); w.done(B); w.done('knowle-dddddd0');
    w.put('knowle-open000', 'open'); w.put('knowle-nowork0', 'closed');
    w.put(U, 'open', [], [A, B]);
    w.commit(A); const sha = w.commit(B);
    const ci = `suite passed for ${sha.slice(0, 7)}\n`;
    const decisions: Decision[] = [{ id: '5ef3f23f-0000-4000-8000-000000000000', sync_id: 'f8894b08-1111-4222-8333-444444444444', summary: 'a ruling', content: 'text' }];
    const run = (table: string) => checkCoverage({ project: w.project, umbrella: U, table, commit: sha, ci, decisions });
    const base = `${HEAD}| one | fixed | ${A} | #1 |\n| two | fixed | ${B} | #2 |\n`;
    const only = (r: { problems: string[] }, rule: string): string[] => r.problems.filter(p => p.startsWith(rule));

    // R-7, E-6
    assert(run(`${base}| m | moved | knowle-open000 | - |\n`).problems.length === 0, 'E-6: a moved row to an open bead passes');
    assert(run(`${base}| m | moved | knowle-dddddd0 | - |\n`).problems.length === 0, 'E-6: a moved row to a bead closed with proof passes');
    let r = run(`${base}| m | moved | knowle-nowork0 | - |\n`);
    assert(only(r, 'U5').some(p => p.startsWith('U5 row 3: knowle-nowork0 is closed and not done (') && p.endsWith('| fix: name an open bead the work moved to, or make it a ruled row with a decision')), 'R-7, E-6: a moved row to a bead closed without its work: U5', r.problems.join('; '));

    // R-8, E-7
    assert(run(`${base}| m | moved | knowle-open000 | evidence/x.log |\n`).problems.length === 0 && run(base.replace('#1', 'scripts/foo-test.ts')).problems.length === 0, 'E-7: relative paths in a proof cell pass');
    r = run(base.replace('#1', '/private/var/folders/ab/T/x.log'));
    assert(r.problems.includes("U3 row 1: the proof cell names a machine temp path (/private/var/folders/ab/T/x.log) | fix: attach the file to the child's packet (kg change evidence attach) or cite a committed test"), 'R-8, E-7: a temp path in a fixed row: U3', r.problems.join('; '));
    r = run(`${base}| m | moved | knowle-open000 | \`/tmp/y.log\` |\n`);
    assert(r.problems.includes("U5 row 3: the proof cell names a machine temp path (/tmp/y.log) | fix: attach the file to the child's packet (kg change evidence attach) or cite a committed test"), 'R-8, E-7: a temp path in a moved row: U5', r.problems.join('; '));
    r = run(`${base}| m | ruled | - | decision f8894b08 /var/folders/q/z.log |\n`);
    assert(only(r, 'U4 row 3: the proof cell names a machine temp path (/var/folders/q/z.log)').length === 1, 'R-8: a temp path in a ruled row: U4', r.problems.join('; '));
    r = run(base.replace('#2', '<proof>'));
    assert(r.problems.includes('U3 row 2: the proof cell still holds <proof> | fix: replace it with an EV id or a committed test'), 'R-8: the placeholder in a fixed row: U3', r.problems.join('; '));

    // R-9, E-8
    w.packet('pkt-a', A, [1], [2, 3, 4, 5, 6]);
    r = run(`${HEAD}| one | fixed | ${A}, ${B} | EV-3 |\n`);
    assert(only(r, 'U3').length === 0, 'E-8: EV-3 of a named child with a packet passes (EVIDENCE.md is read too)', r.problems.join('; '));
    assert(r.info.filter(l => l.includes('has no packet')).join('|') === `info: row 1: ${B} has no packet on this machine; its EV ids are not checked`, 'E-8: one info line for the child with no packet', r.info.join('; '));
    r = run(`${HEAD}| one | fixed | ${A}, ${B} | EV-1, EV-9 |\n`);
    assert(r.problems.includes(`U3 row 1: EV-9 is no EV row of the packet of ${A} | fix: cite an EV row of that packet`), 'R-9, E-8: EV-9 is no EV row: U3', r.problems.join('; '));
    r = run(`${HEAD}| one | fixed | ${B} | EV-9 |\n`);
    assert(only(r, 'U3').length === 0 && r.info.some(l => l.includes(`${B} has no packet`)), 'R-9: a named child with no packet: only the info line', r.problems.join('; '));
  } finally { w.fx.cleanup(); }
}

async function close(): Promise<void> {
  console.error('\n📋 R-10, E-9: the close line and the close proof need a converged review');
  const w = world();
  try {
    const U = 'knowle-umbrell';
    const [A, B] = ['knowle-aaaaaaa', 'knowle-bbbbbbb'];
    w.done(A); w.done(B);
    w.put(U, 'open', [], [A, B], 'Umbrella title\n\n1. item one\n2. item two');
    w.commit(A); const sha = w.commit(B);
    const ci = `suite passed for ${sha.slice(0, 7)}\n`;
    const table = `${HEAD}| one | fixed | ${A} | #1 |\n| two | fixed | ${B} | #2 |\n`;
    const bin = join(w.fx.repo.tmp, 'bin');
    writeExe(join(bin, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`);
    const answers = join(w.fx.repo.tmp, 'answers.json');
    const env = { PATH: `${bin}:${NODE_BIN}:/usr/bin:/bin`, FAKE_RUNNER_LOG: join(w.fx.repo.tmp, 'fake.log'), FAKE_RUNNER_ANSWERS: answers };
    const review = async (text: string) => {
      writeFileSync(answers, JSON.stringify([text]));
      const check = checkCoverage({ project: w.project, umbrella: U, table, commit: sha, ci, decisions: null });
      return runCoverageReview({ project: w.project, settings: w.fx.settings(), set: w.fx.set(), umbrella: U, table, check, ci, env });
    };
    const file = (): string => join(reviewsDir(w.fx.kgDir), readdirSync(reviewsDir(w.fx.kgDir)).filter(n => n.startsWith('coverage-'))[0]);
    const WHY = `the newest coverage review of ${U} did not converge | fix: kg change coverage review again`;

    let run = await review(reviewAnswer({ issues: ['* [MEDIUM] Row two is thin', '* Expected: a longer proof'] }));
    assert(run.exitCode === 0 && run.record?.converged === false && !run.lines.some(l => l.startsWith('next:')), 'R-10: a pass with an open MEDIUM is not converged: no next: line', run.lines.join('; '));
    assert(coverageCloseProof(w.fx.kgDir, U, [A, B]).why === WHY, 'R-10: its close proof gives the did-not-converge reason', JSON.stringify(coverageCloseProof(w.fx.kgDir, U, [A, B])));

    rmSync(reviewsDir(w.fx.kgDir), { recursive: true, force: true });
    run = await review(reviewAnswer());
    assert(run.exitCode === 0 && run.record?.converged === true && run.lines.some(l => l.startsWith('next: issue_close on')), 'R-10: a converged pass prints the next: line', run.lines.join('; '));
    assert(/^[0-9a-f]{12}$/.test(coverageCloseProof(w.fx.kgDir, U, [A, B]).id12 ?? ''), 'E-9: a passed and converged record gives the proof id');
    const rec = JSON.parse(readFileSync(file(), 'utf-8')) as Record<string, unknown>;
    writeFileSync(file(), JSON.stringify({ ...rec, converged: false }));
    assert(coverageCloseProof(w.fx.kgDir, U, [A, B]).why === WHY, 'E-9: a record that passed with converged false: the reason');
    delete rec.converged;
    writeFileSync(file(), JSON.stringify(rec));
    assert(coverageCloseProof(w.fx.kgDir, U, [A, B]).why === WHY, 'E-9: a record with no converged field: the reason');
  } finally { w.fx.cleanup(); }
}

async function frame(): Promise<void> {
  console.error('\n📋 R-11, E-10, E-11: kg change coverage new');
  const w = world();
  try {
    const U = 'knowle-umbrell';
    const [A, B] = ['knowle-aaaaaaa', 'knowle-bbbbbbb'];
    w.done(A, 'First | child\n\nbody'); w.done(B, 'Second child\n\nbody');
    w.put(U, 'open', [], [B, A], 'Umbrella title\n\n1. item one\n2. item two');
    w.packet('pkt-a', A, [1, 2], []);
    const r = w.fx.kg(['change', 'coverage', 'new', '--umbrella', U]);
    const t = parseCoverageTable(r.out);
    assert(r.status === 0 && r.out.includes('| Item | Verdict | By | Proof |'), 'R-11: the frame is printed with the header and exit 0', r.out + r.errOut);
    assert(t.found && t.rows.length === 2 && t.rows.every(x => x.verdict === 'fixed') && t.rows.map(x => x.by).join() === `${A},${B}`, 'R-11, E-11: one fixed row per child, in the order of childrenOf; a `|` in a title keeps one row', JSON.stringify(t.rows));
    assert(t.rows[0]?.item === 'First / child' && t.rows[0].proof.split(/,\s*/).join() === 'EV-1,EV-2', 'R-11: the title (`|` written as `/`) and the EV ids of the packets here', JSON.stringify(t.rows[0]));
    assert(t.rows[1]?.proof === '<proof>', 'E-10: a child with no packet here gets <proof>', JSON.stringify(t.rows[1]));
    assert(r.out.split('\n').findIndex(l => l.startsWith('note: ')) >= 0 && r.out.includes(`note: ${U} lists numbered items; this frame has one row per child, not per item`) && r.out.indexOf('note: ') < r.out.indexOf('| Item'), 'R-11: the note line comes before the table', r.out);
    const sha = w.commit(A); w.commit(B);
    const c = checkCoverage({ project: w.project, umbrella: U, table: r.out, commit: sha, ci: `${sha.slice(0, 7)}`, decisions: [] });
    assert(c.problems.some(p => p.startsWith('U3 row 2: the proof cell still holds <proof>')), 'E-10: coverage check reports the placeholder under U3 for the child with no packet', c.problems.join('; '));
    w.put('knowle-empty00', 'open', [], [], 'Empty\n\nbody');
    const e = w.fx.kg(['change', 'coverage', 'new', '--umbrella', 'knowle-empty00']);
    assert(e.status === 1 && e.out.includes('U6 knowle-empty00: the umbrella has no child (blocked_by lists no bead) | fix: '), 'R-11: no child: U6, exit 1', e.out + e.errOut);
    const u = w.fx.kg(['change', 'coverage']);
    assert(u.status === 2 && u.errOut.includes('new'), 'R-11: the usage line names new', u.errOut);
    assert(!existsSync(join(w.fx.root, 'coverage.md')), 'R-11: new writes no file');
  } finally { w.fx.cleanup(); }
}

try {
  await rows();
  await close();
  await frame();
} finally {
  rmSync(NODE_BIN, { recursive: true, force: true });
}
console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
