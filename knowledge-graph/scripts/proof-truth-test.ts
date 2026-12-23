#!/usr/bin/env npx tsx
/**
 * Proof truth (Epic knowle-frcnol9, packet proof-truth): a CI proof follows today's head (R-1), the behind-target info line (R-2),
 * the validator's facts about an attached file (R-3), E4 for a requirement and E7 for a CI row (R-4, R-5), the validate stop (R-5)
 * and the docs (R-8). The red cases fail on the rule they check before the fix; the cases marked "both" pass on both codes.
 * A stand-in `gh` first on PATH prints a chosen `headSha`; the fake runner of the validate tests stands in for the model.
 * Needs `npm run build`. Usage: npx tsx scripts/proof-truth-test.ts
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { makeGoodPacketCopy, withRefs, type GoodPacket } from './fixtures/pr-fixture.js';
import { gitc } from './fixtures/pr-git.js';
import { writeExe } from './fixtures/exe.js';
import { answer } from './fixtures/validation-answer.js';
import { attachFile, loadLedger, proofState, recordId, type RunRecord } from '../src/pr/evidence.js';
import { readPacket, writePacket } from '../src/pr/packet-store.js';
import { runValidate } from '../src/pr/validate.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FAKE = join(ROOT, 'scripts', 'fixtures', 'fake-runner.mjs');
const CI = ['gh', 'run', 'view', '123', '--exit-status', '--json', 'headSha,conclusion'];
const CI_TEXT = 'A captured run of gh run view for the kg-ci suite';
const text = (r: { out: string; errOut: string }) => `${r.out}\n${r.errOut}`;
const head = (g: GoodPacket) => gitc(g.root, 'rev-parse', 'HEAD').trim();
const userFileOf = (g: GoodPacket) => join(g.home, '.knowledge-graph', 'knowledge.json');
const lint = (g: GoodPacket, ...more: string[]) => g.kg(['change', 'lint', '--complete', '--packet', g.id, ...more]);
const lineOf = (s: string, id: string) => s.split('\n').filter(l => l.includes(id));

/** A packet whose PATH starts with a stand-in `gh` printing `GH_SHA`; EV-2 and EV-5 are made CI rows by their text. */
async function ciPacket(prefix: string): Promise<GoodPacket> {
  const g = await makeGoodPacketCopy({ prefix });
  const bin = join(g.repo.tmp, 'bin');
  mkdirSync(bin, { recursive: true });
  writeExe(join(bin, 'gh'), '#!/bin/sh\n[ -n "$GH_CALLS" ] && echo "$@" >> "$GH_CALLS"\nif [ -n "$GH_NOSHA" ]; then echo \'{"conclusion":"success"}\'; else echo "{\\"conclusion\\":\\"success\\",\\"headSha\\":\\"$GH_SHA\\"}"; fi\n');
  g.env.PATH = `${bin}:${process.env.PATH}`;
  g.env.GH_CALLS = join(g.repo.tmp, 'gh-calls.txt');
  g.env.GH_SHA = head(g);
  return g;
}
const ghCalls = (g: GoodPacket) => (existsSync(g.env.GH_CALLS as string) ? readFileSync(g.env.GH_CALLS as string, 'utf-8') : '');
const outputPath = (g: GoodPacket) => join(g.dir, 'OUTPUT.md');
const todoPath = (g: GoodPacket) => join(g.dir, 'TODO.md');
function edit(path: string, from: string | RegExp, to: string): void {
  const s = readFileSync(path, 'utf-8');
  const n = s.replace(from, to);
  if (n === s) throw new Error(`no match for ${String(from)} in ${path}`);
  writeFileSync(path, n);
}
const retireAll = (g: GoodPacket, row: string) => {
  for (const r of loadLedger(g.dir).records.filter(x => x.rows.includes(row))) g.kg(['change', 'evidence', 'retire', r.id, '--reason', 'proof-truth test', '--packet', g.id]);
};
const captureCi = (g: GoodPacket, row: string) => g.kg(['change', 'evidence', 'run', '--row', row, '--packet', g.id, '--', ...CI]);
/** Move the target by one commit in another file and rebase the branch onto it: the diff hash stays, the head changes. */
function moveTarget(g: GoodPacket, rebase: boolean): void {
  gitc(g.root, 'checkout', '-q', 'main');
  writeFileSync(join(g.root, 'other.txt'), 'a commit of another change\n');
  gitc(g.root, 'add', 'other.txt'); // only this file: the bead and the packet are untracked files of the work tree
  gitc(g.root, 'commit', '-q', '-m', 'other change');
  gitc(g.root, 'push', '-q', 'origin', 'main');
  gitc(g.root, 'checkout', '-q', g.branch);
  if (rebase) gitc(g.root, 'rebase', '-q', 'main');
}
async function resync(g: GoodPacket): Promise<void> { await g.resync(); }

console.error('\n== R-1: a CI proof follows today\'s head ==');
{
  const g = await ciPacket('kg-pt-ci-');
  try {
    edit(outputPath(g), /(\[EV-2\]) Authorization test/, `$1 ${CI_TEXT}`);
    const h1 = head(g);
    const cap = captureCi(g, 'EV-2');
    const rec = loadLedger(g.dir).records.find(x => x.command === CI.join(' ')) as (RunRecord & { ci_head_sha?: string }) | undefined;
    assert(!!rec && rec.ci_head_sha === h1, 'setup: the CI proof holds the commit it tested', `${text(cap)} ${JSON.stringify(rec)}`);
    await resync(g);
    const before = lint(g);
    assert(!lineOf(text(before), 'tested').length, 'E-2: no rebase: no E2 about a tested commit (both)', text(before));
    moveTarget(g, true);
    const h2 = head(g);
    await resync(g);
    const after = lint(g);
    const want = `CI run 123 tested ${h1.slice(0, 7)}; the head is now ${h2.slice(0, 7)}`;
    assert(h1 !== h2 && after.out.split('\n').some(l => l.includes('E2') && l.includes('EV-2') && l.includes(want)), 'E-1: after the rebase E2 names the CI row with both commits', text(after));
    assert(!after.out.split('\n').some(l => l.includes('E2') && /EV-[1345]\b/.test(l)), 'E-19: a local run for another row stays current after the rebase (both)', text(after));
    const rr = g.kg(['change', 'evidence', 'rerun', '--packet', g.id]);
    assert(text(rr).includes(`EV-2 CI run: needs a CI run of ${h2.slice(0, 7)} (push it first if it is not pushed), then kg change evidence run --row EV-2 -- gh run view <run id> --exit-status --json headSha,conclusion`) && rr.status === 0 && ghCalls(g).split('\n').filter(Boolean).length === 1, 'E-1: rerun prints its CI line for the row and exits 0, gh is not called again', `${rr.status} ${text(rr)} ${ghCalls(g)}`);
    // E-4: an old-code run keeps counting at a later head (unit call: the record is made at an earlier head)
    const old = { schema: 'kg-pr-run/1', kind: 'run', rows: ['EV-3'], command: 'make fail', exit_code: 1, old_code: true, diff_hash: 'sha256:' + 'a'.repeat(64), head_sha: h1, dirty: false, started_at: '2026-12-23T10:00:00.000Z', duration_ms: 1, output_sha256: 'e'.repeat(64), output_bytes: 1, tail: 'x', kg_version: 't' } as unknown as RunRecord;
    old.id = recordId(old as unknown as Record<string, unknown>);
    assert(proofState(old, 'sha256:' + 'b'.repeat(64), h2).state === 'ok', 'E-4: an old-code proof still counts at a later head (both)');
  } finally { g.cleanup(); }
  const n = await ciPacket('kg-pt-nosha-');
  try {
    edit(outputPath(n), /(\[EV-2\]) Authorization test/, `$1 ${CI_TEXT}`);
    n.env.GH_NOSHA = '1';
    captureCi(n, 'EV-2');
    await resync(n);
    moveTarget(n, true);
    await resync(n);
    const r = lint(n);
    assert(!lineOf(text(r), 'tested').length, 'E-3: a CI capture with no headSha is judged by the diff hash only (both)', text(r));
  } finally { n.cleanup(); }
}

console.error('\n== R-1: a merged, handed-over packet keeps its CI proof current ==');
{
  const g = await ciPacket('kg-pt-merged-');
  try {
    edit(outputPath(g), /(\[EV-2\]) Authorization test/, `$1 ${CI_TEXT}`);
    const h1 = head(g);
    captureCi(g, 'EV-2');
    await resync(g);
    const p = readPacket(g.dir);
    p.handed_over = { head: h1, at: '2026-12-23T00:00:00Z', diff_hash: loadLedger(g.dir).records[0].diff_hash, packet_hash: 'sha256:x', draft: false, ready: { at: '', diff_hash: '', packet_hash: '' } };
    writePacket(g.dir, p);
    gitc(g.root, 'checkout', '-q', 'main');
    gitc(g.root, 'merge', '-q', '--no-ff', '-m', 'Merge pull request', g.branch);
    const onMain = lint(g);
    assert(head(g) !== h1 && !lineOf(text(onMain), 'tested').length, 'E-20: on main after a merge commit, E2 does not name the CI row', text(onMain));
    const rr = g.kg(['change', 'evidence', 'rerun', '--packet', g.id]);
    assert(!text(rr).includes('CI run: needs'), 'E-20: rerun on main prints no CI line (both)', text(rr));
  } finally { g.cleanup(); }
}

console.error('\n== R-2: the behind-target line ==');
{
  const g = await ciPacket('kg-pt-behind-');
  try {
    const first = lint(g);
    assert(!text(first).includes('the head does not hold'), 'E-6: the head holds every commit of the target: no line (both)', text(first));
    moveTarget(g, false);
    const second = lint(g);
    assert(text(second).includes('origin/main holds 1 commit(s) the head does not hold') && text(second).includes('rebase on origin/main'), 'E-5: the target gained a commit: the info line names 1 commit', text(second));
    assert(first.status === second.status, 'E-5: the exit code is the same with and without the line', `${first.status} ${second.status}`);
  } finally { g.cleanup(); }
}

console.error('\n== R-3: the validator is told the truth about an attached file ==');
{
  const g = await ciPacket('kg-pt-attach-');
  try {
    const shot = join(g.repo.tmp, 'shot.txt');
    writeFileSync(shot, 'a capture\n');
    attachFile({ root: g.root, packetDir: g.dir, packet: readPacket(g.dir), remote: 'origin', rows: ['EV-5'], source: shot, steps: 'Open the page', by: 'Kiet' });
    const file = join(g.repo.tmp, 'prompt.md');
    const r = await runValidate({ root: g.root, printPrompt: file, sessionId: '', userFile: userFileOf(g), env: {} });
    const p = existsSync(file) ? readFileSync(file, 'utf-8') : '';
    const fileLine = p.split('\n').find(l => l.includes('attached file evidence/') && l.includes('-shot.txt')) ?? '';
    const runLine = p.split('\n').find(l => l.includes('`make gate`')) ?? '';
    assert(r.exitCode === 0 && fileLine !== '' && fileLine.includes('kg did not read its content') && !/ exit \d/.test(fileLine), 'E-7: the file line has no exit code and says kg did not read its content', fileLine);
    assert(/ exit 0,/.test(runLine), 'E-7: a run line keeps its exit code (both)', runLine);
    assert(p.includes('A row proven by an attached file is PASS in EVIDENCE.md because a current file is attached; kg does not read it.'), 'E-7: the answer form holds the attached-file line');
  } finally { g.cleanup(); }
}

console.error('\n== R-4: E4 for a requirement ==');
{
  /** R-4 is proven by EV-1 (a pass) and EV-4 (made not proven); T-1.1 is ticked and names R-4 and EV-1. */
  const setup = async (name: string): Promise<GoodPacket> => {
    const g = await ciPacket(name);
    retireAll(g, 'EV-4');
    await g.capture(['EV-2', 'EV-5'], ['make', 'gate']);
    edit(todoPath(g), /(\[T-1\.1\][^\n]*?)\(R-3, EV-1\)/, '$1(R-3, R-4, EV-1)');
    await resync(g);
    return g;
  };
  const e4 = (g: GoodPacket) => g.kg(['change', 'lint', '--packet', g.id]).out.split('\n').filter(l => l.includes('E4') && l.includes('T-1.1'));
  const unticked = (g: GoodPacket, id: string) => edit(todoPath(g), new RegExp(`- \\[x\\] (\\[${id.replace('.', '\\.')}\\])`), '- [ ] $1');
  const g1 = await setup('kg-pt-e4a-');
  try {
    unticked(g1, 'T-3.1'); // T-3.1 serves EV-4 and comes after T-1.1
    const l = e4(g1);
    assert(l.length === 0, 'E-8: EV-4 is served by an unticked task listed after T-1.1: no E4', l.join('\n'));
  } finally { g1.cleanup(); }
  const g2 = await setup('kg-pt-e4b-');
  try {
    edit(todoPath(g2), /(\[T-1\.2\][^\n]*?)\(R-2, EV-2\)/, '$1(R-2, EV-2, EV-4)'); // an earlier task serves EV-4
    unticked(g2, 'T-1.2');
    unticked(g2, 'T-3.1');
    // T-1.2 sits after T-1.1, so move the ticked reference to T-2.1 (after T-1.2): T-2.1 names R-4 and EV-3
    edit(todoPath(g2), /(\[T-1\.1\][^\n]*?)\(R-3, R-4, EV-1\)/, '$1(R-3, EV-1)');
    edit(todoPath(g2), /(\[T-2\.1\][^\n]*?)\(R-1, E-1, EV-3\)/, '$1(R-1, R-4, E-1, EV-3)');
    await resync(g2);
    const l = g2.kg(['change', 'lint', '--packet', g2.id]).out.split('\n').filter(x => x.includes('E4') && x.includes('T-2.1'));
    assert(l.length === 0, 'E-8: EV-4 is served by an unticked task listed before the ticked one: no E4', l.join('\n'));
  } finally { g2.cleanup(); }
  const g3 = await setup('kg-pt-e4c-');
  try {
    edit(todoPath(g3), /(\[T-3\.1\][^\n]*?)\(R-4, E-3, EV-4\)/, '$1(R-4, E-3)'); // no task serves EV-4 now
    await resync(g3);
    const l = e4(g3);
    assert(l.length === 1, 'E-9: EV-4 is served by no task: E4 reports T-1.1 (both)', l.join('\n'));
    assert(l.join('\n').includes('ticked, but R-4 waits for EV-4 and no open task serves it'), 'E-17: the reason names the requirement and the row', l.join('\n'));
    unticked(g3, 'T-3.1');
    edit(todoPath(g3), /- \[ \] (\[T-3\.1\][^\n]*?)\(R-4, E-3\)/, '- [x] $1(R-4, E-3, EV-4)');
    const l2 = e4(g3);
    assert(l2.length === 1, 'E-9: EV-4 is served only by a ticked task: E4 reports T-1.1 (both)', l2.join('\n'));
  } finally { g3.cleanup(); }
}

console.error('\n== R-5: a CI row waits for the pushed head ==');
{
  const make = async (name: string, ci: boolean): Promise<GoodPacket> => {
    const g = await ciPacket(name);
    if (ci) edit(outputPath(g), /(\[EV-5\]) Audit log test/, `$1 ${CI_TEXT}`);
    retireAll(g, 'EV-5');
    await g.capture(['EV-2', 'EV-4'], ['make', 'gate']);
    await resync(g);
    return g;
  };
  const g = await make('kg-pt-wait-', true);
  const log = join(g.repo.tmp, 'fake.log');
  const answers = join(g.repo.tmp, 'answers.json');
  const claudeBin = join(g.repo.tmp, 'claudebin');
  writeExe(join(claudeBin, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`);
  const nodeBin = mkdtempSync(join(tmpdir(), 'kg-pt-node-'));
  symlinkSync(process.execPath, join(nodeBin, 'node'));
  const validate = (printPrompt?: string) => {
    writeFileSync(answers, JSON.stringify([answer()]));
    rmSync(log, { force: true });
    return runValidate({ root: g.root, printPrompt, sessionId: '', userFile: userFileOf(g), env: { PATH: `${claudeBin}:${nodeBin}:/usr/bin:/bin`, FAKE_RUNNER_LOG: log, FAKE_RUNNER_ANSWERS: answers } });
  };
  const starts = () => (existsSync(log) ? readFileSync(log, 'utf-8').split('\n').filter(l => l.includes('"argv"')).length : 0);
  try {
    const l = lint(g);
    assert(l.status === 1 && l.out.split('\n').some(x => x.includes('E7') && x.includes('EV-5') && x.includes('waits for the pushed head') && x.includes('gh run view <run id> --exit-status --json headSha,conclusion')), 'E-10: E7 says the CI row waits for the pushed head, with the gh fix; exit 1', text(l));
    const v = await validate();
    assert(v.exitCode === 2 && v.lines.some(x => x.includes('EV-5 waits for the pushed head')) && starts() === 0 && !existsSync(join(g.dir, 'verdict.json')), 'E-11: validate exits 2 before the runner, no verdict', `${v.exitCode} ${v.lines.join('; ')} starts=${starts()}`);
    const file = join(g.repo.tmp, 'prompt.md');
    const pp = await validate(file);
    assert(pp.exitCode === 0 && existsSync(file) && starts() === 0, 'E-18: --print-prompt still writes the prompt and starts no runner (both)', pp.lines.join('; '));
  } finally { g.cleanup(); rmSync(nodeBin, { recursive: true, force: true }); }
  const p = await make('kg-pt-plain-', false);
  try {
    const l = lint(p);
    assert(l.out.split('\n').some(x => x.includes('E7') && x.includes('EV-5') && x.includes('not proven, and the notes do not say why')), 'E-13: a row without gh run view keeps the old E7 reason (both)', text(l));
  } finally { p.cleanup(); }
  // E-12: validate after E-1's rebase: the CI proof is out of date
  const r = await ciPacket('kg-pt-rebase-');
  const rlog = join(r.repo.tmp, 'fake.log');
  const rbin = join(r.repo.tmp, 'claudebin');
  writeExe(join(rbin, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`);
  const nbin = mkdtempSync(join(tmpdir(), 'kg-pt-node-'));
  symlinkSync(process.execPath, join(nbin, 'node'));
  try {
    edit(outputPath(r), /(\[EV-2\]) Authorization test/, `$1 ${CI_TEXT}`);
    const h1 = head(r);
    captureCi(r, 'EV-2');
    moveTarget(r, true);
    const h2 = head(r);
    await resync(r);
    writeFileSync(join(r.repo.tmp, 'answers.json'), JSON.stringify([answer()]));
    const v = await runValidate({ root: r.root, sessionId: '', userFile: userFileOf(r), env: { PATH: `${rbin}:${nbin}:/usr/bin:/bin`, FAKE_RUNNER_LOG: rlog, FAKE_RUNNER_ANSWERS: join(r.repo.tmp, 'answers.json') } });
    assert(v.exitCode === 2 && v.lines.some(x => x.includes(`CI run 123 tested ${h1.slice(0, 7)}; the head is now ${h2.slice(0, 7)}`)) && !existsSync(rlog) && !existsSync(join(r.dir, 'verdict.json')), 'E-12: validate after the rebase exits 2 with the tested/head line, no runner call', `${v.exitCode} ${v.lines.join('; ')}`);
  } finally { r.cleanup(); rmSync(nbin, { recursive: true, force: true }); }
}

console.error('\n== R-8: the docs hold the phrases ==');
{
  const read = (f: string) => readFileSync(join(ROOT, 'docs', f), 'utf-8');
  const testing = read('testing.md'); const cli = read('cli.md'); const keys = read('key-files.md');
  const missing = [
    ...['an old-code tree builds its own dist', 'scripts/proof-truth-test.ts', 'scripts/dist-copy-test.ts'].filter(s => !testing.includes(s)).map(s => `testing.md: ${s}`),
    ...['waits for the pushed head', 'holds <n> commit(s) the head does not hold'].filter(s => !cli.includes(s)).map(s => `cli.md: ${s}`),
    ...['scripts/proof-truth-test.ts', 'scripts/dist-copy-test.ts', 'scripts/fixtures/dist-copy.ts'].filter(s => !keys.includes(s)).map(s => `key-files.md: ${s}`),
  ];
  assert(missing.length === 0, 'E-14: the docs name the new files, steps and lines', missing.join(' | '));
}

void withRefs;
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
