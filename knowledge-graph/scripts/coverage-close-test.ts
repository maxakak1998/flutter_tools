#!/usr/bin/env npx tsx
/**
 * The umbrella close through a reviewed coverage table (Epic knowle-quswalr).
 *   Part A (T-1.1): the table parser and the checks U1 to U8 (no daemon, no reviewer).
 *   Part B (T-2.1): kg change coverage review with the fake claude runner (no model is ever started).
 *   Part C (T-4.1): no coverage source closes a bead; the skill, its copy and the issue_close description name the coverage path first.
 * Usage: npx tsx scripts/coverage-close-test.ts [A|B|C]
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { writeExe } from './fixtures/exe.js';
import { reviewAnswer } from './fixtures/review-answer.js';
import { listRecords, reviewsDir, type ReviewRecord } from '../src/pr/agent-review.js';
import { makePrProject } from './fixtures/pr-fixture.js';
import { gitc, commitAll } from './fixtures/pr-git.js';
import { checkCoverage, parseCoverageTable, runCoverageReview, type Decision } from '../src/pr/coverage.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const HEAD = '| # | item | by | verdict | proof |\n|---|---|---|---|---|\n';

/** A sync folder with an umbrella, children and decisions, and a repository whose commits name the children in Refs trailers. */
function world() {
  const fx = makePrProject({ prefix: 'kg-cov-' });
  const chunks = join(fx.kgDir, 'sync', 'chunks');
  mkdirSync(chunks, { recursive: true });
  const put = (ref: string, status: string, tags: string[] = [], blocked: string[] = [], content = 'T\n\nbody'): void =>
    writeFileSync(join(chunks, `${ref.replace(/\//g, '_')}.json`), JSON.stringify({ sync_id: `b-${ref}`, category: 'issue', summary: ref, content, tags, issue_ref: ref, issue_status: status, blocked_by: blocked, lifecycle: 'active' }));
  const done = (ref: string, content = 'T\n\nbody'): void => { put(ref, 'closed', [], [], content); put(`${ref}/pkt/T-1.1`, 'closed', ['pr-step']); };
  const commit = (ref: string): string => {
    writeFileSync(join(fx.root, `${ref}.txt`), ref);
    return commitAll(fx.root, `feat: ${ref}\n\nWhy: x\n\nRefs: ${ref}\nCo-Authored-By: Claude <noreply@anthropic.com>`);
  };
  return { fx, put, done, commit, project: fx.project() };
}

async function partA(): Promise<void> {
  console.error('\n📋 Part A: the table parser and the checks U1 to U8 (T-1.1)');
  const w = world();
  try {
    const U = 'knowle-umbrell';
    w.done('knowle-aaaaaaa'); w.done('knowle-bbbbbbb'); w.done('knowle-ccccccc');
    w.put('knowle-open000', 'open'); w.done('knowle-other00'); // closed with its work: a moved row may name it (R-7 of knowle-e7erx1q)
    w.put('knowle-elsewh', 'closed', ['closed-elsewhere']);
    w.put(U, 'open', [], ['knowle-aaaaaaa', 'knowle-bbbbbbb']);
    w.commit('knowle-aaaaaaa'); const sha = w.commit('knowle-bbbbbbb');
    const full = gitc(w.fx.root, 'rev-parse', sha);
    const ci = `suite passed for ${sha.slice(0, 7)}\n`;
    const decisions: Decision[] = [{ id: '5ef3f23f-0000-4000-8000-000000000000', sync_id: 'f8894b08-1111-4222-8333-444444444444', summary: 'a ruling', content: 'text' }];
    const run = (table: string, o: { commit?: string; ci?: string | null; decisions?: Decision[] | null; umbrella?: string } = {}) =>
      checkCoverage({ project: w.project, umbrella: o.umbrella ?? U, table, commit: o.commit ?? sha, ci: o.ci === undefined ? ci : o.ci, decisions: o.decisions === undefined ? decisions : o.decisions });
    const good = `${HEAD}| 1 | one | knowle-aaaaaaa | fixed | #1 |\n| 2 | two | bbbbbbb | fixed | #2 |\n`;

    let r = run(good);
    assert(r.problems.length === 0 && r.rows.length === 2 && r.children.join() === 'knowle-aaaaaaa,knowle-bbbbbbb' && r.commit === full, 'a passing table (full and short refs): no problem, two rows, two children, the full commit', JSON.stringify(r.problems));

    // R-1: the table
    r = run('no table here\n');
    assert(r.problems.length === 1 && r.problems[0].startsWith('U1 ') && r.problems[0].includes('| fix: '), 'U1: no table with the cells item, verdict, by and proof', r.problems.join('; '));
    r = run('| Item | Proof | BY | Verdict | extra |\n|---|---|---|---|---|\n| one | #1 | knowle-aaaaaaa | Fixed | x |\n| two | #2 | knowle-bbbbbbb | fixed | y |\n');
    assert(r.problems.length === 0 && r.rows.length === 2, 'the header cells come in any order and case, and other columns are allowed');
    r = run(`${good}| 3 | three | knowle-aaaaaaa | partly | x |\n`);
    assert(r.problems.length === 1 && r.problems[0].startsWith('U2 ') && r.problems[0].includes('split it into a fixed row and a moved row'), 'U2: a verdict that is not fixed, ruled or moved', r.problems.join('; '));
    assert(parseCoverageTable('| a | b |\n|--|--|\n| 1 | 2 |\n\n' + good).rows.length === 2, 'the first table with the four cells is the one read');

    // R-2: fixed rows
    r = run(`${good}| 3 | x | | fixed | - |\n`);
    assert(r.problems.some(p => p.startsWith('U3 ') && p.includes('names no bead')), 'U3: a fixed row naming no bead', r.problems.join('; '));
    r = run(`${good}| 3 | x | knowle-nonesuch | fixed | - |\n`);
    assert(r.problems.some(p => p.startsWith('U3 ') && p.includes('knowle-nonesuch') && p.includes('no known bead')), 'U3: a word that is no bead', r.problems.join('; '));
    r = run(`${good}| 3 | x | knowle-other00 | fixed | - |\n`);
    assert(r.problems.some(p => p.startsWith('U3 ') && p.includes('knowle-other00') && p.includes('add knowle-other00 to blocked_by before the review')), 'U3/E-11: a bead that is not a child: the blocked_by fix', r.problems.join('; '));
    w.put(U, 'open', [], ['knowle-aaaaaaa', 'knowle-bbbbbbb', 'knowle-open000']);
    r = run(`${good}| 3 | x | knowle-open000 | fixed | - |\n`);
    assert(r.problems.some(p => p.startsWith('U3 ') && p.includes('knowle-open000') && p.includes('not done')), 'U3: a child that is not done', r.problems.join('; '));
    const nonU7 = (): string[] => r.problems.filter(p => !p.startsWith('U7 ')); // the open child has no commit either: U7 is a separate check
    assert(nonU7().length === 1 && nonU7()[0].startsWith('U3 row 3: knowle-open000 is not done (') && nonU7()[0].endsWith('| fix: finish and close knowle-open000 with proof, then check again'), 'R-1: an open child named in a fixed row: exactly one problem, the U3 line, no U6 line', r.problems.join('; '));
    r = run(`${good}| 3 | x | knowle-open000 knowle-aaaaaaa | fixed | - |\n`);
    assert(nonU7().length === 1 && nonU7()[0].startsWith('U3 ') && nonU7()[0].includes('knowle-open000'), 'E-2: an open and a done child in one fixed row: one U3 line for the open one, no U6 line', r.problems.join('; '));

    // R-5: children
    w.put(U, 'open', [], []);
    r = run(good);
    assert(r.problems.some(p => p.startsWith('U6 ') && p.includes('no child')), 'U6: an umbrella with no child', r.problems.join('; '));
    w.put(U, 'open', [], ['knowle-aaaaaaa', 'knowle-bbbbbbb', 'knowle-ccccccc']);
    w.commit('knowle-ccccccc');
    r = run(good);
    assert(r.problems.some(p => p.startsWith('U6 ') && p.includes('knowle-ccccccc') && p.includes('name it in a row, or take it out of blocked_by before the review')), 'U6: a child named in no fixed row', r.problems.join('; '));
    r = run(`${good}| 3 | three | knowle-ccccccc | ruled | decision f8894b08 |\n`);
    assert(nonU7().length === 1 && nonU7()[0].startsWith('U6 ') && nonU7()[0].includes('knowle-ccccccc') && nonU7()[0].includes('named in no fixed row'), 'E-1: a child named only in a ruled row still gets U6', r.problems.join('; '));
    w.put(U, 'open', [], ['knowle-aaaaaaa', 'knowle-bbbbbbb']);

    // R-3: ruled rows
    r = run(`${good}| 3 | x | - | ruled | decision f8894b08 |\n`);
    assert(r.problems.length === 0, 'a ruled row naming a decision by its sync id passes');
    r = run(`${good}| 3 | x | - | ruled | decision 5ef3f23f |\n`);
    assert(r.problems.length === 0, 'a ruled row naming a decision by its printed id passes with the service');
    r = run(`${good}| 3 | x | - | ruled | by ruling |\n`);
    assert(r.problems.some(p => p.startsWith('U4 ') && p.includes('decision <id>')), 'U4: a ruled row with no decision id', r.problems.join('; '));
    r = run(`${good}| 3 | x | - | ruled | decision deadbeef |\n`);
    assert(r.problems.some(p => p.startsWith('U4 ') && p.includes('deadbeef')), 'U4: an id that matches no decision', r.problems.join('; '));
    writeFileSync(join(w.fx.kgDir, 'sync', 'chunks', 'decision-f8894b08.json'), JSON.stringify({ sync_id: 'f8894b08-1111-4222-8333-444444444444', category: 'decision', summary: 'a ruling', content: 'text', tags: [], lifecycle: 'active' }));
    r = run(`${good}| 3 | x | - | ruled | decision 5ef3f23f |\n| 4 | y | - | ruled | decision f8894b08 |\n`, { decisions: null });
    assert(r.problems.length === 1 && r.problems[0].startsWith('U4 ') && r.problems[0].includes('5ef3f23f') && r.problems[0].includes('start the KG service (any KG tool call starts it) or write the decision\'s sync id'), 'E-1: service stopped: a printed id gives U4 with the service fix, the sync id passes', r.problems.join('; '));

    // R-4: moved rows
    r = run(`${good}| 3 | x | knowle-other00 | moved | - |\n`);
    assert(r.problems.length === 0, 'a moved row naming an existing bead that is no child passes');
    r = run(`${good}| 3 | x | knowle-nonesuch | moved | - |\n| 4 | y | | moved | - |\n| 5 | z | knowle-aaaaaaa | moved | - |\n`);
    assert(r.problems.filter(p => p.startsWith('U5 ')).length === 3, 'U5: a moved row naming no bead, an unknown bead, or a child', r.problems.join('; '));

    // R-6: the commit, the children's commits, the CI capture
    r = run(good, { commit: 'ffffffffffffffffffffffffffffffffffffffff', ci: 'ok fffffff' });
    assert(r.problems.length === 1 && r.problems[0].startsWith('U7 ') && r.problems[0].includes('fetch it (git fetch), then check again'), 'E-3/U7: a commit that does not resolve here: the fetch fix, nothing else', r.problems.join('; '));
    const early = gitc(w.fx.root, 'rev-parse', `${full}~1`);
    r = run(good, { commit: early, ci: `ok ${early.slice(0, 7)}` });
    assert(r.problems.filter(p => p.startsWith('U7 ')).length === 1 && r.problems.some(p => p.includes('knowle-aaaaaaa') === false && p.includes('knowle-bbbbbbb')), 'U7: a child with no commit naming it in a Refs trailer reachable from the commit', r.problems.join('; '));
    w.put('knowle-aaaaaaa', 'closed', ['closed-elsewhere']); w.put('knowle-aaaaaaa/pkt/T-1.1', 'closed', ['pr-step']);
    r = run(good, { commit: early, ci: `ok ${early.slice(0, 7)}` });
    assert(r.info.length === 1 && r.info[0] === 'info: knowle-aaaaaaa not looked up (closed elsewhere)', 'E-2: a closed-elsewhere child: one info line', r.info.join('; '));
    w.put('knowle-aaaaaaa', 'closed');
    r = run(good, { ci: null });
    assert(r.problems.length === 1 && r.problems[0].startsWith('U8 '), 'U8: no CI capture', r.problems.join('; '));
    assert(r.problems[0].endsWith('| fix: save the CI run output (for example gh run view <id> --exit-status --json databaseId,workflowName,headSha,conclusion) and pass it with --ci'), 'R-4: the U8 hint names the command with databaseId,workflowName,headSha,conclusion', r.problems[0]);
    r = run(good, { ci: '   \n' });
    assert(r.problems.length === 1 && r.problems[0].startsWith('U8 '), 'U8: an empty CI capture', r.problems.join('; '));
    r = run(good, { ci: JSON.stringify({ headSha: full, conclusion: 'success' }) });
    assert(r.problems.length === 0, 'R-4: a capture with the commit and no workflow name gives no U8 problem', r.problems.join('; '));
    r = run(good, { ci: JSON.stringify({ workflowName: 'kg-ci', headSha: '0000000aaaa', conclusion: 'success' }) });
    assert(r.problems.length === 1 && r.problems[0].startsWith('U8 ') && r.problems[0].includes("does not hold the commit's first 7 characters"), "E-5: a capture with a workflow name and not the commit still gives U8", r.problems.join('; '));
    r = run(good, { ci: 'suite passed for 0000000' });
    assert(r.problems.length === 1 && r.problems[0].startsWith('U8 ') && r.problems[0].includes(sha.slice(0, 7)), 'U8: a capture that does not hold the first 7 characters of the commit', r.problems.join('; '));
    r = run(good, { ci: `SUITE ${sha.slice(0, 7).toUpperCase()}` });
    assert(r.problems.length === 0, 'U8: the capture holds the commit in upper case: passes');
  } finally { w.fx.cleanup(); }
}


const REPO = new URL('..', import.meta.url).pathname;
const FAKE = join(REPO, 'scripts', 'fixtures', 'fake-runner.mjs');
const NODE_BIN = mkdtempSync(join(tmpdir(), 'kg-cov-node-'));
symlinkSync(process.execPath, join(NODE_BIN, 'node'));

async function partB(): Promise<void> {
  console.error('\n📋 Part B: kg change coverage review (T-2.1)');
  const w = world();
  try {
    const U = 'knowle-umbrell';
    w.done('knowle-aaaaaaa', 'Fix A\n\nEpic text of A\n\nClosed by Ann on 2026-12-16: packet pa passed the complete lint');
    w.done('knowle-bbbbbbb');
    w.put(U, 'open', [], ['knowle-aaaaaaa', 'knowle-bbbbbbb'], 'Umbrella title\n\n1. item one\n2. item two');
    w.commit('knowle-aaaaaaa'); const sha = w.commit('knowle-bbbbbbb');
    const ci = `suite passed for ${sha.slice(0, 7)}\n`;
    const dec = 'f8894b08-1111-4222-8333-444444444444';
    writeFileSync(join(w.fx.kgDir, 'sync', 'chunks', 'decision-1.json'), JSON.stringify({ sync_id: dec, category: 'decision', summary: 'a ruling', content: 'The ruling text.', tags: [], lifecycle: 'active' }));
    const table = `${HEAD}| 1 | one | knowle-aaaaaaa | fixed | #1 |\n| 2 | two | bbbbbbb | fixed | #2 |\n| 3 | three | - | ruled | decision f8894b08 |\n`;
    const bin = join(w.fx.repo.tmp, 'bin');
    writeExe(join(bin, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`);
    const log = join(w.fx.repo.tmp, 'fake.log');
    const answers = join(w.fx.repo.tmp, 'answers.json');
    const copy = join(w.fx.repo.tmp, 'copy');
    const promptOut = join(w.fx.repo.tmp, 'prompt.txt');
    const env = { PATH: `${bin}:${NODE_BIN}:/usr/bin:/bin`, FAKE_RUNNER_LOG: log, FAKE_RUNNER_ANSWERS: answers, FAKE_RUNNER_COPY_DIR: copy, FAKE_RUNNER_PROMPT_OUT: promptOut };
    const starts = (): number => (existsSync(log) ? readFileSync(log, 'utf-8').split('\n').filter(l => l.includes('"argv"')).length : 0);
    const review = async (t: string, texts: string[], more: { answers?: Record<string, string> } = {}) => {
      writeFileSync(answers, JSON.stringify(texts));
      rmSync(log, { force: true }); rmSync(copy, { recursive: true, force: true });
      const check = checkCoverage({ project: w.project, umbrella: U, table: t, commit: sha, ci, decisions: null });
      return { check, run: await runCoverageReview({ project: w.project, settings: w.fx.settings(), set: w.fx.set(), umbrella: U, table: t, check, ci, answers: more.answers, env }) };
    };
    const records = (): ReviewRecord[] => listRecords(w.fx.kgDir).filter(r => r.kind === 'coverage');

    // the CLI refuses a failing table before any reviewer starts (no claude is on its PATH either way)
    writeFileSync(join(w.fx.repo.tmp, 'bad.md'), `${HEAD}| 1 | one | knowle-aaaaaaa | partly | x |\n`);
    writeFileSync(join(w.fx.repo.tmp, 'ci.txt'), ci);
    let c = w.fx.kg(['change', 'coverage', 'review', '--umbrella', U, '--file', join(w.fx.repo.tmp, 'bad.md'), '--commit', sha, '--ci', join(w.fx.repo.tmp, 'ci.txt')]);
    assert(c.status === 1 && c.out.includes('U2 ') && records().length === 0 && !existsSync(log), 'a table with a problem: exit 1, the U lines, no record, no reviewer started', c.out + c.errOut);
    writeFileSync(join(w.fx.repo.tmp, 'good.md'), table);
    c = w.fx.kg(['change', 'coverage', 'check', '--umbrella', U, '--file', join(w.fx.repo.tmp, 'good.md'), '--commit', sha, '--ci', join(w.fx.repo.tmp, 'ci.txt')]);
    assert(c.status === 0 && c.out.trim() === `ok: coverage of ${U} passes the checks (3 rows, 2 children)`, 'coverage check on a good table: the ok line, exit 0', c.out + c.errOut);
    c = w.fx.kg(['change', 'coverage', 'check', '--umbrella', U]);
    assert(c.status === 2 && c.errOut.includes('usage: kg change coverage check|review'), 'coverage check with no file: the usage line, exit 2', c.errOut);

    // a pass: the folder, the prompt, the record, the next line
    let { run } = await review(table, [reviewAnswer()]);
    assert(run.exitCode === 0 && starts() === 1, 'a pass: exit 0, one start', run.lines.join('; '));
    assert(JSON.stringify(readdirSync(copy).sort()) === '["CHILDREN.md","CI.txt","COVERAGE.md","DECISIONS.md","EPIC.md"]', 'the reviewer folder holds EPIC.md, COVERAGE.md, CI.txt, CHILDREN.md and DECISIONS.md', JSON.stringify(readdirSync(copy)));
    const coverageMd = readFileSync(join(copy, 'COVERAGE.md'), 'utf-8');
    assert(coverageMd.startsWith(HEAD) && coverageMd.includes(`## Integration\nCommit: ${sha}\nCI capture sha256: `), 'COVERAGE.md is the table plus the Integration block with the full commit and the capture hash', coverageMd);
    const children = readFileSync(join(copy, 'CHILDREN.md'), 'utf-8');
    assert(children.includes('knowle-aaaaaaa') && children.includes('Fix A') && children.includes('State: closed') && children.includes('Closed by Ann on 2026-12-16') && children.includes('Epic text of A') && children.includes('knowle-bbbbbbb'), 'CHILDREN.md: ref, title, status, close line and Epic of each child', children);
    const decisionsMd = readFileSync(join(copy, 'DECISIONS.md'), 'utf-8');
    assert(decisionsMd.includes(dec) && decisionsMd.includes('Ruling: a ruling') && decisionsMd.includes('The ruling text.'), 'DECISIONS.md: the ids, summary and text of the decision a ruled row names', decisionsMd);
    assert(readFileSync(join(copy, 'EPIC.md'), 'utf-8').includes('1. item one') && readFileSync(join(copy, 'CI.txt'), 'utf-8').includes(sha.slice(0, 7)), 'EPIC.md is the umbrella text, CI.txt the capture');
    const prompt = readFileSync(promptOut, 'utf-8');
    assert(['rule 1: every numbered item of the umbrella text', "rule 2: each verdict is believable from the child's or the decision's text", 'rule 3: the CI capture (CI.txt) shows a pass for the commit', 'rule 4: you judge no code'].every(x => prompt.includes(`coverage ${x}`)), 'the prompt holds the four coverage rule lines', prompt.slice(0, 600));
    const rec = records()[0];
    assert(records().length === 1 && rec.status === 'pass' && rec.source === `umbrella ${U}` && rec.model === 'opus', 'one coverage record: pass, source umbrella <ref>, model opus');
    assert(JSON.stringify(rec.coverage?.children) === '["knowle-aaaaaaa","knowle-bbbbbbb"]' && rec.coverage?.commit === sha && /^[0-9a-f]{64}$/.test(rec.coverage?.ci_sha256 ?? '') && /^[0-9a-f]{64}$/.test(rec.coverage?.bead_sha256 ?? ''), 'the record binds the children, the full commit, the capture hash and the umbrella text hash', JSON.stringify(rec.coverage));
    assert(existsSync(join(reviewsDir(w.fx.kgDir), `coverage-${rec.sha256.slice(7, 23)}.json`)), 'the record file is coverage-<hash16>.json');
    assert(run.lines.includes(`next: issue_close on ${U} closes it with no consent (coverage review ${rec.sha256.slice(7, 19)})`), 'the next: line names the umbrella and the first 12 hex characters of the record hash', run.lines.join('; '));

    // a fail, then a re-review with an answer
    rmSync(reviewsDir(w.fx.kgDir), { recursive: true, force: true });
    ({ run } = await review(table, [reviewAnswer({ status: 'FAIL', issues: ['* [HIGH] Item two has no row', '* Expected: a row for item two'] })]));
    assert(run.exitCode === 1 && records()[0].status === 'fail' && !run.lines.some(l => l.startsWith('next:')), 'a fail: exit 1, no next: line', run.lines.join('; '));
    const table2 = `${table}| 4 | four | knowle-bbbbbbb | fixed | #4 |\n`;
    ({ run } = await review(table2, [reviewAnswer({ earlier: ["* [P1] FIXED: row 2 covers item two"] })], { answers: { P1: 'row 2 covers item two' } }));
    const files = JSON.parse(readFileSync(log, 'utf-8').split('\n').find(l => l.includes('"argv"')) as string).files as string[];
    assert(files.includes('PREVIOUS_REVIEW.md') && files.includes('CHANGES.md') && readFileSync(join(copy, 'PREVIOUS_REVIEW.md'), 'utf-8').includes('row 2 covers item two'), 'a re-review: the earlier findings and the changes are in the folder, the answer is shown', files.join(','));

    // the umbrella text changes: still a re-review (Epic knowle-7m4qrap), with EPIC_CHANGES.md; the earlier review has no finding to answer
    w.put(U, 'open', [], ['knowle-aaaaaaa', 'knowle-bbbbbbb'], 'Umbrella title\n\n1. item one\n2. item two\n3. item three');
    ({ run } = await review(table, [reviewAnswer()], { answers: { P1: 'x' } }));
    assert(run.exitCode === 2 && starts() === 0 && run.lines.join(' ') === '--answer P1: no such earlier finding | the earlier review has no finding to answer', 'R-2, R-3: --answer P1 after the umbrella text changed: exit 2, no start, no earlier finding to answer', run.lines.join('; '));
    ({ run } = await review(table, [reviewAnswer()]));
    const files2 = JSON.parse(readFileSync(log, 'utf-8').split('\n').find(l => l.includes('"argv"')) as string).files as string[];
    assert(starts() === 1 && files2.includes('EPIC_CHANGES.md') && files2.includes('PREVIOUS_REVIEW.md') && /^Converged: (yes|no) \(earlier review/.test(run.lines[1] ?? ''), 'R-2: the run without answers is a re-review with EPIC_CHANGES.md', run.lines.join('; '));
    w.put(U, 'open', [], ['knowle-aaaaaaa', 'knowle-bbbbbbb'], 'Umbrella title\n\n1. item one\n2. item two');

    // an error run is no verdict
    rmSync(reviewsDir(w.fx.kgDir), { recursive: true, force: true });
    ({ run } = await review(table, ['garbage', 'garbage again']));
    assert(run.exitCode === 4 && records().every(r => r.status === 'error') && !run.lines.some(l => l.startsWith('next:')), 'an error run: exit 4, the record keeps the error, no next: line', run.lines.join('; '));

    // the output reviewer's settings: sonnet is refused
    writeFileSync(join(w.fx.kgDir, 'settings.local.json'), JSON.stringify({ pr: { output_reviewer: { model: 'sonnet' } } }));
    rmSync(log, { force: true });
    ({ run } = await review(table, [reviewAnswer()]));
    assert(run.exitCode === 2 && run.lines[0].includes('pr.output_reviewer.model sonnet') && starts() === 0, 'pr.output_reviewer.model sonnet refuses the coverage review before any start', run.lines.join('; '));
  } finally { w.fx.cleanup(); }
}

/** Part C (T-4.1, R-11, R-12): no coverage source closes a bead; the skill, its copy and the tool description send an umbrella to the coverage path first. */
async function partC(): Promise<void> {
  console.error('\n📋 Part C: no close call, and the three texts (T-4.1, R-11, R-12)');
  const read = (rel: string): string => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf-8');
  const CALL = /method:\s*['"](issue_close|issue_update)['"]/;
  const IMPORT = /from\s+['"][^'"]*(close-gate|tools\/issue)(\.js)?['"]/;
  const coverage = read('src/pr/coverage.ts');
  const cli = read('src/pr/cli.ts');
  const handler = cli.slice(cli.indexOf('async function coverageCommand'), cli.indexOf('type Handler ='));
  assert(handler.length > 200 && !CALL.test(coverage) && !IMPORT.test(coverage) && !CALL.test(handler) && !IMPORT.test(handler), 'R-11: src/pr/coverage.ts and the coverage command call no issue_close or issue_update and import neither close-gate nor tools/issue');
  assert(coverage.includes('next: issue_close on') && !CALL.test(coverage), 'R-11: the next: message string is no call (the pattern looks for a daemon request, not the bare word)');
  assert(CALL.test("body: { method: 'issue_close', params }") && IMPORT.test("import { handleIssueClose } from '../tools/issue.js';"), 'R-11: the pattern does match a request naming the method and an import of tools/issue');

  const before = (text: string, a: string, b: string): boolean => text.includes(a) && text.includes(b) && text.indexOf(a) < text.indexOf(b);
  for (const rel of ['skills/kg-work/SKILL.md', '.claude/skills/kg-work/SKILL.md']) {
    const row = read(rel).split('\n').find(l => l.includes('umbrella bead')) ?? '';
    assert(before(row, 'kg change coverage review', 'Close without proof: <ref>?'), `R-12: ${rel}: the umbrella row names kg change coverage review before the consent line`, row.slice(0, 300));
  }
  const client = read('src/client.ts');
  const desc = client.split('\n').find(l => l.includes("'Close an issue when its work is done.")) ?? '';
  const umb = desc.slice(desc.indexOf('umbrella bead'));
  assert(umb.includes('kg change coverage review') && umb.indexOf('kg change coverage review') < umb.indexOf('consent'), 'R-12: the issue_close description sends an umbrella to kg change coverage review before the consent', umb.slice(0, 300));
  const cons = desc.slice(0, desc.indexOf('umbrella bead'));
  assert(!desc.includes('either of these closes without proof needs') && cons.includes('merged_change gives the address') && cons.includes('this close needs no consent') && /this close needs the person\\?'s own consent/.test(cons) && cons.includes('Close without proof: <ref>?'), 'R-5: the issue_close description: merged_change needs no consent, no_packet_reason needs the person\'s consent', cons.slice(-500));
  const row = read('docs/cli.md').split('\n').find(l => l.includes('change coverage check')) ?? '';
  assert(row.includes('gh run view <id> --exit-status --json databaseId,workflowName,headSha,conclusion'), 'R-4: the docs/cli.md coverage row names the capture command with workflowName', row.slice(0, 400));
}

async function main(): Promise<void> {
  const only = process.argv[2];
  if (!only || only === 'A') await partA();
  if (!only || only === 'B') await partB();
  if (!only || only === 'C') await partC();
  console.error(`\n${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}
main().catch(e => { console.error(e); process.exit(1); });
