#!/usr/bin/env npx tsx
/**
 * Epic knowle-5rcv8aq: after a merge, a handed-over packet is judged by the merged commits, read from git. Real merges in scratch
 * repositories, the fake runner, the functions called in this process. The ids in the names are those of the output contract.
 *   Part A: the story of the bead, and the code check from each folder (E-1 to E-3).
 *   Part B: own commits after the hand-over (E-4, E-5, E-15, E-20, E-21, E-25, E-26).
 *   Part C: where git cannot tell (E-6 to E-9, E-16, E-19, E-28).
 *   Part D: squash, rebase, rewritten branch, what is not merged (E-11, E-12, E-29).
 *   Part E: a code check with nothing to read (E-10, E-18).
 *   Part F: the docs (R-9).
 *   Part G: a branch that came in inside another branch, or started from this one (E-17, E-22 to E-24).
 *   Part H: CI proofs and the module rules (E-13, E-14, E-27, E-30, E-34).
 *   Part I: a branch continued in another copy that pulled the hand-over in, CI proofs in the main folder, another branch's folder (E-35 to E-38, E-40, E-41).
 *   Part J: helper branches, two lines from the hand-over, the sealed copy, a folded trailer, a change with no difference, a CI proof by hand (E-39, E-42, E-43, E-45 to E-48).
 *   Part L: the files the packet cites and the ordinary proofs, from any folder (E-49, E-50).
 *   Part M: the module rules, the tip on another line, the name of the target, a tag, a rewritten branch with --base, an uncommitted edit, a sub-folder (E-51 to E-57).
 *   Part N: `evidence rerun` in a folder that cannot prove a merged change (knowle-h0coq7c, ids of its own contract).
 *   Part K: a fixed number of histories made at random from a fixed seed (E-44).
 * Usage: npx tsx scripts/pr-merged-change-test.ts [A|B|C|D|E|F|G|H|I|J|K|L|M|N][n]  (a letter runs all its parts, B2 one part)
 */
import { spawnSync } from 'child_process';
import { createHash } from 'crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { delimiter, join } from 'path';
import { fileURLToPath } from 'url';
import { copyGoodPacket, epicDescription, fakeReviews, FIX_TITLE, makeGoodPacketCopy, withRefs, writeBead, type GoodPacket, type GoodOptions } from './fixtures/pr-fixture.js';
import { commitAll, gitc, GIT_ENV } from './fixtures/pr-git.js';
import { answer } from './fixtures/validation-answer.js';
import { early } from './fixtures/early-read-run.js';
import { writeExe } from './fixtures/exe.js';
import { runGate, packetHash } from '../src/pr/gate.js';
import { runExport } from '../src/pr/export.js';
import { runValidate } from '../src/pr/validate.js';
import { fullTemplateCheck, lintOpened, runLint } from '../src/pr/lint.js';
import { rerunEvidence } from '../src/pr/rerun.js';
import { validatorStart } from '../src/pr/commands/checks.js';
import { openPacket, readPacket, refreshBead } from '../src/pr/packet-store.js';
import { readBead } from '../src/pr/bead.js';
import { attachFile, captureRun, recordManual } from '../src/pr/evidence.js';
import { diffHash, packetDiffHash, proofHead } from '../src/pr/diff-hash.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const REPO = fileURLToPath(new URL('..', import.meta.url));
const FAKE = join(REPO, 'scripts/fixtures/fake-runner.mjs');
const OPTS: GoodOptions = { shared: { code_validator: { required: true, timeout_seconds: 60 } } };

/** What `packetDiffHash` says about the merge; read loosely, so this file also loads on code that has no such property. */
type Merged = { base?: string; head?: string; tip?: string; why?: string };

interface Gate { rules: string; start: boolean; why: string }
interface Check { exit: number; runs: number; text: string }
interface Scene {
  g: GoodPacket;
  /** The handed-over commit, the hand-over's hash and the commit it started from. */
  head: string; hash: string; start: string;
  /** EVIDENCE.md and verdict.json as they were at the hand-over. */
  evidence: string; verdict: string;
  env: NodeJS.ProcessEnv;
  gate(root?: string): Promise<Gate>;
  check(root?: string, extra?: Record<string, unknown>): Promise<Check>;
  judged(root?: string): { hash: string; short: string; merged: Merged | undefined };
  prove(): Promise<void>;
  handOver(): Promise<{ exit: number; lines: string }>;
  text(name: string): string;
  edit(): void;
  commit(file: string, ref?: string): string;
  onMain(file: string, content: string, ref?: string): string;
  back(): void;
  /** Merges `branch` (the packet's) into main with a merge commit and pushes it. */
  merge(branch?: string): string;
  /** A second folder of the repository, on no branch, at `at`. */
  folder(at: string, name?: string): string;
}

const fn = (head: string, extra: string): string => `${head}\n  a();\n  a2();\n  a3();\n  a4();\n  a5();\n${extra}}\n`;
const CTX = 'lib/ctx.dart';
const SEEN = 'seen-ctx.dart';
const FEATURE = fn('void one() {', '  feature();\n');
const RENAMED = fn('void one(int renamed) {', '  feature();\n');

interface SceneOptions {
  /** Runs before the proofs, the code check and the hand-over, on the packet's branch. */
  before?: (g: GoodPacket) => void | Promise<void>;
  /** Runs after the hand-over and before the records are read. */
  after?: (g: GoodPacket) => void;
}

/** The helpers of a case around one packet: the fake runner lies in the packet's own temporary folder. */
function around(g: GoodPacket): Scene {
  const userFile = join(g.home, '.knowledge-graph', 'knowledge.json');
  const bin = join(g.repo.tmp, 'bin');
  const log = join(g.repo.tmp, 'fake.log');
  const answers = join(g.repo.tmp, 'answers.json');
  writeExe(join(bin, 'claude'), `#!/bin/sh\n[ "$1" = --version ] && exit 0\n[ -f ${CTX} ] && cp ${CTX} "${join(g.repo.tmp, SEEN)}"\nexec "${process.execPath}" "${FAKE}" "$@"\n`);
  writeFileSync(answers, JSON.stringify([answer()]));
  const env: NodeJS.ProcessEnv = { ...g.env, PATH: `${bin}${delimiter}${g.env.PATH}`, FAKE_RUNNER_LOG: log, FAKE_RUNNER_ANSWERS: answers };
  const runs = (): number => (existsSync(log) ? readFileSync(log, 'utf-8').split('\n').filter(l => l.includes('"argv"')).length : 0);
  const opts = (root: string) => ({ root, packetId: g.id, sessionId: '', userFile, env });
  const s: Scene = {
    g, env, head: '', hash: '', start: '', evidence: '', verdict: '',
    async gate(root = g.root) {
      const r = await runGate(opts(root));
      const v = await validatorStart(r, '').catch(e => ({ start: false, why: `THROWS ${(e as Error).message}` }));
      return { rules: [...new Set(r.violations.map(x => x.rule))].sort().join('+') || 'pass', start: v.start, why: v.why ?? '' };
    },
    async check(root = g.root, extra = {}) {
      const n = runs();
      const r = await runValidate({ ...opts(root), ...extra });
      return { exit: r.exitCode, runs: runs() - n, text: r.lines.join('\n') };
    },
    judged(root = g.root) {
      const d = packetDiffHash(root, 'origin', readPacket(g.dir));
      return { hash: d.hash, short: d.short, merged: (d as unknown as { merged?: Merged }).merged };
    },
    async prove() {
      await g.capture(['EV-1', 'EV-3'], ['make', 'gate', 'TEST=test/export_test.dart']);
      await g.capture(['EV-2', 'EV-4', 'EV-5'], ['make', 'gate']);
      await g.resync();
    },
    async handOver() {
      const r = await runExport({ root: g.root, sessionId: '', userFile, env, draft: false } as Parameters<typeof runExport>[0]);
      return { exit: r.exitCode, lines: r.lines.join('\n') };
    },
    text: name => readFileSync(join(g.dir, name), 'utf-8'),
    edit: () => { const f = join(g.dir, 'TODO.md'); writeFileSync(f, `${readFileSync(f, 'utf-8')}\n<!-- note -->\n`); },
    commit(file, ref = g.beadRef) {
      writeFileSync(join(g.root, file), `void f() {} // ${file}\n`);
      return commitAll(g.root, withRefs(file, ref));
    },
    onMain(file, content, ref) {
      const at = gitc(g.root, 'symbolic-ref', '--short', 'HEAD');
      gitc(g.root, 'checkout', '-q', 'main');
      writeFileSync(join(g.root, file), content);
      const sha = commitAll(g.root, ref ? withRefs(`main ${file}`, ref) : `main ${file}`);
      gitc(g.root, 'push', '-q', 'origin', 'main');
      gitc(g.root, 'checkout', '-q', at);
      return sha;
    },
    back: () => { gitc(g.root, 'checkout', '-q', g.branch); },
    merge(branch = g.branch) {
      gitc(g.root, 'checkout', '-q', 'main');
      gitc(g.root, 'merge', '-q', '--no-ff', '-m', `PR ${branch}`, branch);
      gitc(g.root, 'push', '-q', 'origin', 'main');
      return gitc(g.root, 'rev-parse', 'HEAD');
    },
    folder(at, name = 'wt') {
      const dir = join(g.repo.tmp, name);
      gitc(g.root, 'worktree', 'add', '-q', '--detach', dir, at);
      return dir;
    },
  };
  return s;
}

/** A packet whose change adds a line inside `one()`, proven, checked and handed over, on its branch. */
async function handedOver(o: SceneOptions): Promise<GoodPacket> {
  const g = await makeGoodPacketCopy(OPTS);
  const s = around(g);
  // the line the change is added to is on main first, so the diff of the change holds the added line alone
  s.onMain(CTX, fn('void one() {', ''));
  gitc(g.root, 'merge', '-q', '--no-edit', 'main');
  await o.before?.(g);
  writeFileSync(join(g.root, CTX), FEATURE);
  commitAll(g.root, withRefs('ctx feature', g.beadRef));
  await s.prove();
  const first = await s.check();
  if (first.exit !== 0) throw new Error(`fixture: the first code check did not pass: ${first.text}`);
  const out = await s.handOver();
  if (out.exit !== 0) throw new Error(`fixture: the hand-over failed: ${out.lines}`);
  o.after?.(g);
  return g;
}

/** The hand-over with no hook is made once in a process and copied for each case. */
let plain: GoodPacket | undefined;
process.on('exit', () => plain?.cleanup()); // an exit handler runs synchronous code only

async function scene(o: SceneOptions = {}): Promise<Scene> {
  let g: GoodPacket;
  if (o.before || o.after) g = await handedOver(o);
  else {
    plain ??= await handedOver(o);
    g = copyGoodPacket(plain);
  }
  const s = around(g);
  const handed = readPacket(g.dir).handed_over;
  s.head = handed.head ?? '';
  s.hash = handed.diff_hash ?? '';
  s.start = diffHash(g.root, 'origin', 'main', { head: s.head }).range.base;
  s.evidence = s.text('EVIDENCE.md');
  s.verdict = s.text('verdict.json');
  return s;
}

/** One case with its own packet; an exception is a failed line of the case, so the other cases still run. */
async function withScene(ids: string, body: (s: Scene) => Promise<void>, o: SceneOptions = {}): Promise<void> {
  let s: Scene | undefined;
  try { s = await scene(o); await body(s); }
  catch (e) { assert(false, `${ids}: the case ran to its end`, (e as Error).stack?.split('\n').slice(0, 4).join(' | ')); }
  finally { s?.g.cleanup(); }
}

const show = (x: unknown): string => JSON.stringify(x);
const RESULT_LOST = 'E1+E2+W4+V2'.split('+').sort().join('+'); // no proof and no verdict is for this change
const hasAll = (rules: string, ...want: string[]): boolean => want.every(r => rules.split('+').includes(r));
/** The proof file's line that names the change, and its line that names the commit. */
const diffLine = (text: string): string => /^Diff hash: .*$/m.exec(text)?.[0] ?? '';

/** The merged packet as it is passes; after an edit the code check starts in `root`, reads the merged commits, and its pass makes it pass. */
async function editCheckPass(s: Scene, ids: string, where: string, root = s.g.root): Promise<void> {
  s.edit();
  const before = await s.gate(root);
  assert(before.rules === 'V2' && before.start, `${ids}: ${where}: after an edit the packet check asks for the code check and starts it`, show(before));
  const c = await s.check(root);
  assert(c.exit === 0 && c.runs > 0, `${ids}: ${where}: the code check runs and passes`, show(c));
  const verdict = JSON.parse(s.text('verdict.json')) as { diff_hash: string };
  assert(verdict.diff_hash === s.judged(root).hash, `${ids}: ${where}: its result is for the judged change`, `${verdict.diff_hash} ${show(s.judged(root))}`);
  const after = await s.gate(root);
  assert(after.rules === 'pass', `${ids}: ${where}: the packet check passes`, show(after));
}

/** git cannot tell: the edited packet gets no code check, which says why, and the check by hand names the way. */
async function noStart(s: Scene, ids: string, why: RegExp, root = s.g.root): Promise<void> {
  s.edit();
  const g = await s.gate(root);
  const reason = s.judged(root).merged?.why ?? '';
  assert(g.rules === 'V2' && !g.start && why.test(reason) && g.why.includes(reason), `${ids}, R-3, R-6: after an edit no code check starts, and the reason is said`, `${show(g)} ${reason}`);
  const before = s.text('verdict.json');
  const c = await s.check(root);
  assert(c.exit === 2 && c.runs === 0 && s.text('verdict.json') === before && c.text.includes(reason) && c.text.includes('--base') && c.text.includes(s.head.slice(0, 7)) && c.text.includes(s.judged(root).short),
    `${ids}, R-5: the code check starts no run, keeps the result and names the way by hand`, show(c));
}

/** The way by hand: a folder at the handed-over commit and `--base`. */
async function byHand(s: Scene, ids: string, base = s.start): Promise<void> {
  const c = await s.check(s.folder(s.head, `by-hand-${ids.split(',')[0]}`), { base });
  assert(c.exit === 0 && c.runs > 0, `${ids}, R-5: the way by hand runs and passes`, show(c));
  const g = await s.gate();
  assert(g.rules === 'pass', `${ids}: the packet check accepts its result`, show(g));
}

// ---------------------------------------------------------------- A

async function partA1(): Promise<void> {
  console.error('\nPart A1: the story of the bead');
  await withScene('E-1', async s => {
    s.onMain(CTX, fn('void one(int renamed) {', ''));
    gitc(s.g.root, 'merge', '-q', '--no-edit', 'main');
    const refused = await s.gate();
    assert(refused.rules !== 'pass', 'E-1: before the merge the packet check refuses', show(refused));
    const failedOut = await s.handOver();
    assert(failedOut.exit !== 0, 'E-1: the export fails', failedOut.lines);
    s.merge();
    s.back();
    await s.g.resync();
    const now = s.text('EVIDENCE.md');
    assert(now === s.evidence, 'E-1, R-2, R-4: after the sync the proof file is the one of the hand-over, byte for byte', `${diffLine(now)} / ${diffLine(s.evidence)}`);
    const m = s.judged().merged;
    assert(m?.head === s.head && m?.base === s.start && s.judged().hash === s.hash, 'R-1: the answer names the commits of the hand-over', `${show(m)} ${s.head} ${s.start}`);
    const c = await s.gate();
    assert(c.rules === 'pass' && !c.start, 'E-1, R-2, R-4: the packet check passes with no code check', show(c));
    s.onMain('lib/late.dart', 'void late() {}\n');
    const moved = await s.gate();
    assert(moved.rules === 'pass' && s.judged().merged?.head === s.head, 'E-2, R-1: the target moved on: the same answers', show(moved));
    await editCheckPass(s, 'E-2, E-3, R-5, R-6', 'on the branch, the target moved on');
    const q = join(s.g.repo.tmp, 'q.txt');
    await s.check(s.g.root, { printPrompt: q });
    assert(existsSync(q) && readFileSync(q, 'utf-8').includes(`  - ${CTX} (+1 -0)`), 'R-5: the question of the code check names the merged file', existsSync(q) ? '' : 'no question');
  });
}

async function partA2(): Promise<void> {
  await withScene('E-3', async s => {
    s.merge();
    const answers = join(s.g.repo.tmp, 'answers.json');
    const verdict = s.text('verdict.json');
    writeFileSync(answers, JSON.stringify([early()]));
    const read = await s.check(s.g.root, { early: true });
    assert(read.exit === 0 && read.runs === 1 && read.text.includes(`early read of ${s.head.slice(0, 7)}: nothing found`) && s.text('verdict.json') === verdict, 'a change merged with a merge commit: the early read reads the merged commits, as the check does', read.text);
    writeFileSync(answers, JSON.stringify([answer()]));
    await editCheckPass(s, 'E-3, R-5, R-6', 'in the main folder');
    gitc(s.g.root, 'branch', '-D', s.g.branch);
    await editCheckPass(s, 'E-3, R-5, R-6', 'after the branch was deleted');
  });
}

async function partA3(): Promise<void> {
  await withScene('E-3', async s => {
    s.merge();
    gitc(s.g.root, 'checkout', '-q', '-b', 'feat/unrelated');
    writeFileSync(join(s.g.root, 'lib/u.dart'), 'void u() {}\n');
    commitAll(s.g.root, 'unrelated');
    await editCheckPass(s, 'E-3, R-5, R-6', 'on another branch with its own commits');
  });
}

async function partA4(): Promise<void> {
  await withScene('E-3', async s => {
    s.merge();
    gitc(s.g.root, 'checkout', '-q', '--detach', 'main');
    writeFileSync(join(s.g.root, 'lib/zz.dart'), 'z\n');
    commitAll(s.g.root, 'unrelated, on no branch, on the merged target');
    await editCheckPass(s, 'E-3, R-5, R-6', 'on no branch, on a commit that stands on the merged target');
    gitc(s.g.root, 'checkout', '-q', '--detach', `${s.head}~1`);
    await editCheckPass(s, 'E-3, R-5, R-6', 'on no branch, on an older commit that is already in the target');
  });
}

// ---------------------------------------------------------------- B

async function partB1(): Promise<void> {
  console.error('\nPart B: own commits after the hand-over');
  await withScene('E-4', async s => {
    s.commit('lib/own.dart');
    await s.prove();
    assert((await s.check()).exit === 0, 'E-4: the own commit is checked');
    const last = gitc(s.g.root, 'rev-parse', 'HEAD');
    s.merge();
    const c = await s.gate();
    assert(c.rules === 'pass', 'E-4, R-1: proven and checked own commits pass after the merge', show(c));
    const m = s.judged().merged;
    assert(m?.head === last && m?.tip === last && m?.base === s.start, 'R-1: the answer names the start and the tip', `${show(m)} ${last}`);
    s.back();
    await s.g.resync();
    assert(diffLine(s.text('EVIDENCE.md')).includes(`head ${last.slice(0, 7)}`), 'R-4: the proof file names the merged commits', diffLine(s.text('EVIDENCE.md')));
    const out = await s.handOver();
    assert(out.exit === 0 && readPacket(s.g.dir).handed_over.head === last, 'R-4: an export after the merge stores the end commit it names', `${out.lines} ${readPacket(s.g.dir).handed_over.head} ${last}`);
  });
  await withScene('E-4', async s => {
    const own = s.commit('lib/own.dart');
    const before = await s.gate();
    s.merge();
    const after = await s.gate();
    assert(before.rules === RESULT_LOST && after.rules === before.rules, 'E-4, R-1: unproven own commits fail the same rules before and after the merge', `${show(before)} ${show(after)}`);
    assert(s.judged().merged?.head === own, 'R-1: the diff to the own commit counts', show(s.judged().merged));
  });
}

async function partB2(): Promise<void> {
  await withScene('E-5', async s => {
    s.commit('lib/own.dart');
    await s.prove();
    s.merge();
    const c = await s.gate();
    assert(c.rules === 'V2' && c.start, 'E-5, R-1, R-6: proven but not checked: rule V2 alone, and the code check starts', show(c));
    const r = await s.check();
    assert(r.exit === 0 && r.runs > 0 && (await s.gate()).rules === 'pass', 'E-5, R-5: it reads the merged commits and its pass is accepted', show(r));
  });
  await withScene('E-15', async s => {
    const own = s.commit('lib/own.dart');
    gitc(s.g.root, 'checkout', '-q', '-b', 'fix/other');
    s.commit('lib/other.dart', 'upcozm-other01');
    s.back();
    gitc(s.g.root, 'merge', '-q', '--no-ff', '-m', 'PR other', 'fix/other');
    const tip = gitc(s.g.root, 'rev-parse', 'HEAD');
    s.merge();
    const c = await s.gate();
    assert(s.judged().merged?.head === tip && hasAll(c.rules, 'E2', 'V2'), `E-15, R-1: own commit ${own.slice(0, 7)} and another packet: the diff to the tip counts, the old proofs do not`, `${show(s.judged().merged)} ${show(c)}`);
  });
}

async function partB3(): Promise<void> {
  await withScene('E-20', async s => {
    s.merge();
    s.back();
    const second = s.commit('lib/second.dart');
    const open = await s.gate();
    assert(open.rules === RESULT_LOST, 'E-12: a new commit on a merged branch is measured as today', show(open));
    s.merge();
    const c = await s.gate();
    assert(s.judged().merged?.head === s.head && c.rules === 'pass', 'E-20, R-1: merged again with no new hand-over: the first merge counts', `${show(s.judged().merged)} ${show(c)}`);
    gitc(s.g.root, 'reset', '-q', '--hard', 'HEAD~1'); // main back to the first merge, so the second commit is handed over before its merge
    gitc(s.g.root, 'push', '-q', '-f', 'origin', 'main');
    s.back();
    await s.prove();
    assert((await s.check()).exit === 0, 'E-20: the second commit is checked');
    const out = await s.handOver();
    assert(out.exit === 0, 'E-20: it is handed over', out.lines);
    s.merge();
    const after = await s.gate();
    assert(s.judged().merged?.head === second && after.rules === 'pass', 'E-20, R-1: a new hand-over before the second merge: the second one counts', `${show(s.judged().merged)} ${show(after)}`);
  });
}

async function partB4(): Promise<void> {
  await withScene('E-25', async s => {
    s.commit('lib/foreign.dart', 'upcozm-other01');
    const own = s.commit('lib/own.dart');
    const before = await s.gate();
    s.merge();
    const after = await s.gate();
    assert(hasAll(before.rules, 'B5', 'V2'), 'E-25: refused before the merge', show(before));
    assert(s.judged().merged?.head === own && hasAll(after.rules, 'E2', 'V2'), 'E-25, R-1: the diff to the own commit counts: refused after the merge', `${show(s.judged().merged)} ${show(after)}`);
  });
  // the Refs: line is read as rule B5 reads it: ending punctuation is no part of the ref, and words that are no bead ref name no bead
  for (const [what, value] of [['ends in a full stop', 'upcozm-fix0001.'], ['names no bead', '#149']]) {
    await withScene('E-33', async s => {
      const own = s.commit('lib/own.dart', value);
      s.merge();
      const c = await s.gate();
      assert(s.judged().merged?.head === own && hasAll(c.rules, 'E2', 'V2'), `E-33, R-1: an unchecked own commit whose Refs: line ${what} counts`, `${show(s.judged().merged)} ${show(c)}`);
    });
  }
  await withScene('E-26', async s => {
    s.commit('lib/foreign.dart', 'upcozm-other01');
    const before = await s.gate();
    s.merge();
    const after = await s.gate();
    assert(hasAll(before.rules, 'B5'), 'E-26: rule B5 refuses it before the merge', show(before));
    assert(after.rules === 'pass', 'E-26, R-3: it passes after the merge', show(after));
  });
}

// ---------------------------------------------------------------- C

const targetMerge = (s: Scene, resolve?: string): void => {
  s.onMain('lib/late.dart', 'void late() {}\n');
  gitc(s.g.root, 'merge', '-q', '--no-edit', 'main');
  if (resolve !== undefined) {
    writeFileSync(join(s.g.root, CTX), resolve);
    gitc(s.g.root, 'add', '-A');
    gitc(s.g.root, 'commit', '-q', '--amend', '--no-edit');
  }
};
const EDITED_BY_HAND = fn('void one() {', '  other();\n');

/**
 * The hand-over is measured from an older commit of the target than the one the branch started from, so the commits of the merge
 * give another hash than the exported one (E-16, E-19): `main` and `origin/main` stand there while the proofs, the check and the
 * export are made, and go back after.
 */
function olderStart(): { o: SceneOptions; old: () => string } {
  let old = '';
  let tip = '';
  const point = (g: GoodPacket, sha: string): void => {
    for (const ref of ['refs/heads/main', 'refs/remotes/origin/main']) gitc(g.root, 'update-ref', ref, sha);
  };
  return {
    old: () => old,
    o: {
      before: g => {
        old = gitc(g.root, 'rev-parse', 'main');
        gitc(g.root, 'checkout', '-q', 'main');
        writeFileSync(join(g.root, 'lib/between.dart'), 'void between() {}\n');
        tip = commitAll(g.root, withRefs('between', g.beadRef));
        gitc(g.root, 'push', '-q', 'origin', 'main');
        gitc(g.root, 'checkout', '-q', g.branch);
        gitc(g.root, 'merge', '-q', '--no-edit', 'main');
        point(g, old);
      },
      after: g => point(g, tip),
    },
  };
}

async function partC1(): Promise<void> {
  console.error('\nPart C: where git cannot tell');
  await withScene('E-6', async s => {
    targetMerge(s, EDITED_BY_HAND);
    s.merge();
    const c = await s.gate();
    assert(c.rules === 'pass' && s.judged().hash === s.hash && /brought in other lines/.test(s.judged().merged?.why ?? ''), 'E-6, R-3: a merge edited by hand: the exported hash counts and the unedited packet passes', `${show(c)} ${show(s.judged())}`);
    await noStart(s, 'E-6', /brought in other lines/);
    await byHand(s, 'E-6');
  });
}

async function partC2(): Promise<void> {
  await withScene('E-7', async s => {
    gitc(s.g.root, 'checkout', '-q', '-b', 'fix/other');
    s.commit('lib/other.dart', 'upcozm-other01');
    s.back();
    gitc(s.g.root, 'merge', '-q', '--no-ff', '-m', 'PR other', 'fix/other');
    s.merge();
    const c = await s.gate();
    assert(c.rules === 'pass' && /brought in other lines/.test(s.judged().merged?.why ?? ''), 'E-7, R-3: a stacked packet after the hand-over: the first packet passes with its own proofs', `${show(c)} ${show(s.judged())}`);
  });
  await withScene('E-8', async s => {
    gitc(s.g.root, 'checkout', '-q', 'main');
    gitc(s.g.root, 'merge', '-q', '--ff-only', s.g.branch);
    gitc(s.g.root, 'push', '-q', 'origin', 'main');
    const c = await s.gate();
    assert(c.rules === 'pass' && s.judged().hash === s.hash && /no merge commit/.test(s.judged().merged?.why ?? ''), 'E-8, R-3: fast-forward: the exported hash counts and the unedited packet passes', `${show(c)} ${show(s.judged())}`);
    await noStart(s, 'E-8', /no merge commit/);
    await byHand(s, 'E-9');
  });
}

async function partC3(): Promise<void> {
  const older = olderStart();
  await withScene('E-16', async s => {
    s.merge();
    const c = await s.gate();
    assert(c.rules === 'pass' && /handed over/.test(s.judged().merged?.why ?? ''), 'E-16, R-3: the handed-over commit gives another hash: the unedited packet passes', `${show(c)} ${show(s.judged())}`);
    await noStart(s, 'E-16, E-19', /handed over/);
    const before = s.text('verdict.json');
    const wrong = await s.check(s.folder(s.head, 'wrong'), { base: `${s.head}~1` });
    assert(wrong.exit === 2 && wrong.runs === 0 && s.text('verdict.json') === before && wrong.text.includes('--base') && wrong.text.includes('owner\'s consent'),
      'E-16, R-5: a start commit that gives another hash: no run, the result stays, both ways out are named', show(wrong));
    await byHand(s, 'E-19', older.old());
  }, older.o);
}

async function partC4(): Promise<void> {
  const own = olderStart();
  await withScene('E-21', async s => {
    const sha = s.commit('lib/own.dart');
    s.merge();
    const c = await s.gate();
    assert(s.judged().merged?.head === sha && hasAll(c.rules, 'E2', 'V2'), 'E-21, R-1: own commits and another hash of the handed-over commit: the diff to the tip counts', `${show(s.judged().merged)} ${show(c)}`);
  }, own.o);
  await withScene('E-28', async s => {
    targetMerge(s, EDITED_BY_HAND);
    await s.prove();
    assert((await s.check()).exit === 0, 'E-28: the merge edited by hand is checked');
    const before = await s.gate();
    s.merge();
    const after = await s.gate();
    assert(before.rules === 'pass' && after.rules !== 'pass' && !after.start, 'E-28, R-3: proven again with no new hand-over: passes before the merge, refused after it', `${show(before)} ${show(after)}`);
  });
}

// ---------------------------------------------------------------- D

function squash(s: Scene): void {
  gitc(s.g.root, 'checkout', '-q', 'main');
  gitc(s.g.root, 'merge', '-q', '--squash', s.g.branch);
  gitc(s.g.root, 'commit', '-q', '-m', 'squash');
  gitc(s.g.root, 'push', '-q', 'origin', 'main');
}
/** A merge by rebase, as a host does it: the commits are written again on the target; the packet's branch stays. */
function rebaseMerge(s: Scene): void {
  s.onMain('lib/later.dart', 'void later() {}\n');
  gitc(s.g.root, 'checkout', '-q', '-b', 'tmp-rebase', s.g.branch);
  gitc(s.g.root, 'rebase', '-q', 'main');
  gitc(s.g.root, 'checkout', '-q', 'main');
  gitc(s.g.root, 'merge', '-q', '--ff-only', 'tmp-rebase');
  gitc(s.g.root, 'push', '-q', 'origin', 'main');
}

async function notMerged(s: Scene, how: string): Promise<void> {
  s.back();
  const c = await s.gate();
  assert(c.rules === 'pass' && s.judged().merged === undefined, `E-11, R-8: ${how}: on the branch the packet check passes, measured as today`, `${show(c)} ${show(s.judged().merged)}`);
  await editCheckPass(s, 'E-11, R-8', `${how}, on the branch`);
}

async function partD1(): Promise<void> {
  console.error('\nPart D: squash, rebase and a rewritten branch');
  await withScene('E-11', async s => { squash(s); await notMerged(s, 'squash'); });
  await withScene('E-11', async s => { rebaseMerge(s); await notMerged(s, 'merge by rebase'); });
  await withScene('E-11', async s => {
    targetMerge(s);
    squash(s);
    await notMerged(s, 'squash after a merge of the target');
  });
  await withScene('E-11', async s => {
    targetMerge(s);
    rebaseMerge(s);
    await notMerged(s, 'merge by rebase after a merge of the target');
  });
}

async function partD2(): Promise<void> {
  await withScene('E-11', async s => {
    s.commit('lib/extra.dart');
    const open = await s.gate();
    assert(open.rules === RESULT_LOST, 'E-11: a commit not proven is refused before any merge', show(open));
    squash(s);
    s.back();
    const after = await s.gate();
    assert(after.rules === open.rules, 'E-11, R-8: and on the branch after a squash', show(after));
  });
  await withScene('E-11', async s => {
    s.commit('lib/extra.dart');
    await s.prove();
    const open = await s.gate();
    rebaseMerge(s);
    s.back();
    const after = await s.gate();
    assert(open.rules === 'V2' && after.rules === 'V2', 'E-11, R-8: a commit not checked is refused before the merge and after a merge by rebase', `${show(open)} ${show(after)}`);
  });
  await withScene('E-12', async s => {
    s.merge();
    s.back();
    s.commit('lib/new.dart');
    const c = await s.gate();
    assert(c.rules === RESULT_LOST && s.judged().merged === undefined, 'E-12, R-8: a new commit on a merged branch: measured as today, the proofs do not count for it', `${show(c)} ${show(s.judged().merged)}`);
  });
}

async function partD3(): Promise<void> {
  for (const how of ['amended', 'rebased']) {
    await withScene('E-29', async s => {
      if (how === 'amended') {
        writeFileSync(join(s.g.root, CTX), fn('void one() {', '  feature2();\n'));
        gitc(s.g.root, 'add', '-A');
        gitc(s.g.root, 'commit', '-q', '--amend', '--no-edit');
        await s.prove();
        assert((await s.check()).exit === 0 && (await s.gate()).rules === 'pass', 'E-29: the amended branch is proven, checked and passes before the merge');
      } else {
        s.onMain('lib/late.dart', 'void late() {}\n');
        gitc(s.g.root, 'rebase', '-q', 'main');
      }
      s.merge();
      const main = await s.gate();
      const inMain = await s.check();
      s.back();
      const branch = await s.gate();
      const onBranch = await s.check();
      assert(main.rules !== 'pass' && !main.start && branch.rules !== 'pass' && !branch.start, `E-29, R-8: ${how}, then merged: the packet check refuses in main and on the branch, and starts no code check`, `${show(main)} ${show(branch)}`);
      assert([inMain, onBranch].every(c => c.exit === 2 && c.runs === 0 && c.text.includes('rewritten') && c.text.includes('owner\'s consent')), `E-29, R-5: ${how}: the code check starts no run and names the owner's consent`, `${show(inMain)} ${show(onBranch)}`);
    });
  }
}

// ---------------------------------------------------------------- E

const RESULT_FILES = ['verdict.json', 'verdicts.jsonl', 'VALIDATION.md'];

async function partE1(): Promise<void> {
  console.error('\nPart E: a code check with nothing to read');
  await withScene('E-10', async s => {
    squash(s);
    const files = RESULT_FILES.map(f => s.text(f));
    const same = (): boolean => RESULT_FILES.every((f, i) => s.text(f) === files[i]);
    const c = await s.check();
    assert(c.exit === 2 && c.runs === 0 && same(), 'E-10, R-5: after a squash the code check in main starts no run and writes no file', show(c));
    assert(c.text.includes('holds no change') && c.text.includes(s.g.branch) && !c.text.includes('git branch'), 'E-10, R-5: it names the branch to check out', c.text);
    const base = await s.check(s.g.root, { base: 'HEAD' });
    assert(base.exit === 2 && base.runs === 0 && same(), 'E-10, R-5: the same with --base HEAD', show(base));
    const q = join(s.g.repo.tmp, 'q.txt');
    const prompt = await s.check(s.g.root, { printPrompt: q });
    assert(prompt.exit === 2 && !existsSync(q), 'R-5: --print-prompt does the same', show(prompt));
    gitc(s.g.root, 'branch', '-D', s.g.branch);
    const gone = await s.check();
    assert(gone.exit === 2 && gone.runs === 0 && gone.text.includes(`git branch ${s.g.branch} ${s.head}`) && gone.text.includes('as it was handed over'),
      'E-18, R-5: the branch deleted: the command that makes it again is named, and how the change is judged there', gone.text);
  });
  await withScene('E-18', async s => {
    writeFileSync(join(s.g.root, CTX), fn('void one() {', '  feature2();\n'));
    gitc(s.g.root, 'add', '-A');
    gitc(s.g.root, 'commit', '-q', '--amend', '--no-edit');
    s.merge();
    gitc(s.g.root, 'branch', '-D', s.g.branch);
    const c = await s.check();
    assert(c.exit === 2 && c.runs === 0 && c.text.includes(`git branch ${s.g.branch} ${s.head}`) && c.text.includes('as it was handed over'), 'E-18, R-5: rewritten, merged and deleted: the same message', c.text);
  });
}

// ---------------------------------------------------------------- F

async function partF1(): Promise<void> {
  console.error('\nPart F: the docs');
  const lines = (file: string): string[] => readFileSync(join(REPO, file), 'utf-8').split('\n');
  const one = (file: string, find: RegExp, ...want: RegExp[]): void => {
    const hit = lines(file).filter(l => find.test(l));
    assert(hit.some(l => want.every(w => w.test(l))), `R-9: ${file}: the line "${find.source}" says ${want.map(w => w.source).join(' and ')}`, hit.map(l => l.slice(0, 120)).join(' / ') || 'no such line');
  };
  one('.claude/rules/pr-flow.md', /Diff hash of the change/, /merged commits/, /no merge commit/);
  one('.claude/rules/pr-flow.md', /CI proof/i, /last merged commit/);
  one('docs/cli.md', /Proof truth/, /merged commits/);
  one('docs/cli.md', /kg change validate/, /merged commits/);
  one('docs/key-files.md', /src\/pr\/diff-hash\.ts/, /merged commits/);
  one('docs/key-files.md', /pr-merged-change-test/, /merge/);
  one('docs/testing.md', /pr-merged-change-test/, /\[A\|B\|C\|D\|E\|F\|G\|H\|I\|J\|K\|L\|M\]/);
}

// ---------------------------------------------------------------- G

/** The packet's branch is merged into a branch of another work item, and that branch into main. */
function throughOther(s: Scene): void {
  gitc(s.g.root, 'checkout', '-q', 'feat/other');
  gitc(s.g.root, 'merge', '-q', '--no-ff', '-m', 'PR a', s.g.branch);
  s.merge('feat/other');
}
function otherBranch(s: Scene, at = 'main'): void {
  gitc(s.g.root, 'checkout', '-q', '-b', 'feat/other', at);
  writeFileSync(join(s.g.root, 'lib/o.dart'), 'void o() {}\n');
  commitAll(s.g.root, 'other');
  s.back();
}

async function partG1(): Promise<void> {
  console.error('\nPart G: a branch inside a branch');
  await withScene('E-17', async s => {
    otherBranch(s);
    throughOther(s);
    const c = await s.gate();
    assert(c.rules === 'pass' && s.judged().hash === s.hash && /brought in other lines/.test(s.judged().merged?.why ?? ''), 'E-17, R-3: no own commit: the exported hash counts', `${show(c)} ${show(s.judged())}`);
    await noStart(s, 'E-17', /brought in other lines/);
  });
  await withScene('E-22', async s => {
    const own = s.commit('lib/n.dart');
    otherBranch(s);
    throughOther(s);
    const c = await s.gate();
    assert(s.judged().merged?.head === own && hasAll(c.rules, 'E2', 'V2'), 'E-22, R-1: an own commit: the diff of this branch with it counts, refused', `${show(s.judged().merged)} ${show(c)}`);
    await s.prove();
    assert((await s.check()).exit === 0 && (await s.gate()).rules === 'pass', 'E-22: proven and checked after the merge, it passes');
  });
  await withScene('E-23', async s => {
    s.onMain('lib/m1.dart', 'void m1() {}\n');
    otherBranch(s);
    s.onMain('lib/m2.dart', 'void m2() {}\n');
    gitc(s.g.root, 'merge', '-q', '--no-edit', 'main');
    s.commit('lib/n.dart');
    await s.prove();
    assert((await s.check()).exit === 0 && (await s.gate()).rules === 'pass', 'E-23: the own commit passes before the merge');
    throughOther(s);
    const c = await s.gate();
    assert(c.rules === 'pass', 'E-23, R-1: it passes after the merge: the start is measured against the target before the last merge', `${show(c)} ${show(s.judged())}`);
  });
}

async function partG2(): Promise<void> {
  const child = (s: Scene): void => {
    gitc(s.g.root, 'checkout', '-q', '-b', 'feat/child');
    s.commit('lib/c.dart', 'upcozm-child01');
    s.merge('feat/child');
  };
  await withScene('E-24', async s => {
    child(s);
    const c = await s.gate();
    assert(c.rules === 'pass' && s.judged().hash === s.hash && /brought in other lines/.test(s.judged().merged?.why ?? ''), 'E-24, R-3: a child branch: its commits are not own commits, the exported hash counts', `${show(c)} ${show(s.judged())}`);
    await noStart(s, 'E-24', /brought in other lines/);
  });
  await withScene('E-24', async s => {
    const own = s.commit('lib/n.dart');
    child(s);
    const c = await s.gate();
    assert(s.judged().merged?.head === own && hasAll(c.rules, 'E2', 'V2'), 'E-24, R-1: with an own commit the diff up to it counts', `${show(s.judged().merged)} ${show(c)}`);
    await s.prove();
    const proven = await s.gate();
    assert(proven.rules === 'V2' && proven.start, 'E-24, R-6: and the code check can start', show(proven));
  });
}

/** A branch of this repository takes `branch` in with a merge commit; the packet's branch is checked out after it. */
function into(s: Scene, other: string, branch: string): void {
  gitc(s.g.root, 'checkout', '-q', other);
  gitc(s.g.root, 'merge', '-q', '--no-ff', '-m', `${branch} into ${other}`, branch);
  s.back();
}

/** The merged packet is judged up to its unchecked own commit `own`, and refused. */
async function refused(s: Scene, ids: string, what: string, own: string): Promise<void> {
  const c = await s.gate();
  assert(s.judged().merged?.head === own && hasAll(c.rules, 'E2', 'V2'), `${ids}, R-1: ${what}: the own commit counts and the packet is refused`, `${show(s.judged().merged)} ${show(c)}`);
}

async function partG3(): Promise<void> {
  // the branch came into another one twice, with an own commit between; that one reaches the target directly or inside a third one
  for (const third of [false, true]) {
    await withScene('E-31', async s => {
      otherBranch(s);
      into(s, 'feat/other', s.g.branch);
      const own = s.commit('lib/n.dart');
      into(s, 'feat/other', s.g.branch);
      if (third) {
        gitc(s.g.root, 'checkout', '-q', '-b', 'feat/third', 'main');
        into(s, 'feat/third', 'feat/other');
      }
      s.merge(third ? 'feat/third' : 'feat/other');
      await refused(s, 'E-31', third ? 'merged twice, inside a third branch' : 'merged twice into another branch', own);
    });
  }
  await withScene('E-31', async s => {
    otherBranch(s);
    into(s, 'feat/other', s.g.branch);
    s.commit('lib/n.dart');
    await s.prove();
    assert((await s.check()).exit === 0, 'E-31: the own commit is checked');
    into(s, 'feat/other', s.g.branch);
    s.merge('feat/other');
    const c = await s.gate();
    assert(c.rules === 'pass', 'E-31, R-1: proven and checked, the packet passes', `${show(s.judged().merged)} ${show(c)}`);
  });
}

async function partG4(): Promise<void> {
  /** A branch with its own bead, started at the handed-over commit. */
  const second = (s: Scene): void => {
    gitc(s.g.root, 'checkout', '-q', '-b', 'fix/second', s.head);
    s.commit('lib/s.dart', 'upcozm-other01');
    s.back();
  };
  await withScene('E-32', async s => {
    second(s);
    otherBranch(s);
    const own = s.commit('lib/n.dart');
    into(s, 'feat/other', s.g.branch);
    into(s, 'feat/other', 'fix/second');
    s.merge('feat/other');
    await refused(s, 'E-32', 'a second branch from the handed-over commit came in later', own);
  });
  await withScene('E-32', async s => {
    second(s);
    const own = s.commit('lib/n.dart');
    into(s, 'fix/second', s.g.branch);
    s.merge('fix/second');
    await refused(s, 'E-32', 'the second branch holds this one and is merged into the target', own);
  });
}

// ---------------------------------------------------------------- H

/** A CI proof of EV-2, taken by a fake `gh` that says the run tested `sha` and passed. */
async function ciProof(s: Scene, sha: string): Promise<void> {
  const bin = join(s.g.repo.tmp, 'bin');
  writeExe(join(bin, 'gh'), `#!/bin/sh\necho '{"headSha":"${sha}","conclusion":"success"}'\n`);
  const path = process.env.PATH;
  process.env.PATH = `${bin}${delimiter}${path}`;
  try { await s.g.capture(['EV-2'], ['gh', 'run', 'view', '123', '--exit-status', '--json', 'headSha,conclusion']); }
  finally { process.env.PATH = path; }
  await s.g.resync();
}
async function rerun(s: Scene): Promise<string> {
  const o = await openPacket({ root: s.g.root, packetId: s.g.id, sessionId: '', userFile: join(s.g.home, '.knowledge-graph', 'knowledge.json'), env: {}, parse: true, check: fullTemplateCheck });
  return (await rerunEvidence(o)).lines.join('\n');
}
const lintOf = (s: Scene) => runLint({ root: s.g.root, packetId: s.g.id, complete: true, sessionId: '', userFile: join(s.g.home, '.knowledge-graph', 'knowledge.json'), env: {} });

async function partH1(): Promise<void> {
  console.error('\nPart H: CI proofs and the module rules');
  for (const tested of ['tip', 'handed-over commit']) {
    await withScene('E-13', async s => {
      const own = s.commit('lib/own.dart');
      await s.prove();
      await ciProof(s, tested === 'tip' ? own : s.head);
      s.merge();
      const c = await s.gate();
      const again = await rerun(s);
      if (tested === 'tip') {
        assert(c.rules === 'V2', 'E-13, R-7: a CI proof that tested the tip counts', show(c));
        assert(!again.includes('CI run:'), 'E-13, R-7: rerun asks for no new CI run', again);
      } else {
        const p = readPacket(s.g.dir);
        const asked = proofHead(s.g.root, p, packetDiffHash(s.g.root, 'origin', p), s.head);
        assert(asked === own, 'E-13, R-7: the lint asks for a CI run of the tip, not of the handed-over commit', `${asked} ${own}`);
        assert(hasAll(c.rules, 'E3', 'E7'), 'E-13, R-7: a CI proof that tested the handed-over commit does not count', show(c));
        assert(again.includes(`needs a CI run of ${own.slice(0, 7)}`), 'E-13, E-34, R-7: rerun asks for a CI run of the commit that counts', again);
      }
    });
  }
}

async function partH3(): Promise<void> {
  await withScene('E-34', async s => {
    s.commit('lib/own.dart');
    await s.prove();
    const own = gitc(s.g.root, 'rev-parse', 'HEAD');
    s.merge();
    await ciProof(s, own); // the main folder stands on the merge commit, not on the commit the CI run tested
    const c = await s.gate();
    const again = await rerun(s);
    assert(c.rules === 'V2' && !again.includes('CI run:'), 'E-34, R-7: a CI proof of the tip recorded in the main folder after the merge counts', `${show(c)} ${again}`);
  });
  await withScene('E-8', async s => {
    await ciProof(s, s.head);
    assert((await s.check()).exit === 0, 'E-8: the change is checked with a CI proof of the handed-over commit');
    gitc(s.g.root, 'checkout', '-q', 'main');
    gitc(s.g.root, 'merge', '-q', '--ff-only', s.g.branch);
    gitc(s.g.root, 'push', '-q', 'origin', 'main');
    s.commit('lib/later.dart', 'upcozm-other01'); // the folder stands past the handed-over commit
    const c = await s.gate();
    assert(c.rules === 'pass' && /no merge commit/.test(s.judged().merged?.why ?? ''), 'E-8, R-7: where git cannot name the commits, the CI proof of the handed-over commit counts', `${show(c)} ${show(s.judged())}`);
    assert(!(await rerun(s)).includes('CI run:'), 'E-8, R-7: rerun asks for no new CI run');
  });
  await withScene('E-14', async s => {
    s.commit('lib/own.dart');
    s.merge();
    const l = await lintOf(s);
    assert(!l.violations.some(v => /^J\d$/.test(v.rule)) && l.info.includes('info: J rules skipped: the change is merged') && s.judged().hash !== s.hash,
      'E-14, R-7: modules.impact on, own commits after the hand-over: no J fault after the merge', `${l.violations.map(v => v.rule).join(',')} ${l.info.join(' / ')}`);
  }, {
    before: g => {
      const file = join(g.root, '.knowledge-graph', 'settings.json');
      const st = JSON.parse(readFileSync(file, 'utf-8')) as { modules?: Record<string, unknown> };
      st.modules = { ...(st.modules ?? {}), impact: 'on' };
      writeFileSync(file, JSON.stringify(st, null, 2));
      writeFileSync(join(g.dir, 'modules.md'), '# Module impact\n\n| Module | Verdict | Reason |\n| --- | --- | --- |\n| M01 Export | unchanged | the limits and the contract of the module stay as they are |\n');
    },
  });
}

// EV-2 waits for a CI run, as a real packet's row does: the code check reads the CI proofs of such rows before it starts
const ciRow: SceneOptions = {
  before: g => {
    const file = join(g.dir, 'OUTPUT.md');
    writeFileSync(file, readFileSync(file, 'utf-8').replace('Authorization test', 'Authorization test on CI: `gh run view`'));
    fakeReviews(g, g.set(), { title: FIX_TITLE, description: epicDescription(g.set()) });
  },
};

async function partH2(): Promise<void> {
  await withScene('E-27', async s => {
    targetMerge(s);
    const merge = gitc(s.g.root, 'rev-parse', 'HEAD');
    await ciProof(s, merge);
    assert((await s.check()).exit === 0, 'E-27: the change is checked with the CI proof');
    const before = await s.gate();
    s.merge();
    const after = await s.gate();
    assert(before.rules === 'pass' && after.rules === 'pass', 'E-27, R-7: the CI proof tested the merge of the target: passes before and after the merge', `${show(before)} ${show(after)}`);
    assert(!(await rerun(s)).includes('CI run:'), 'E-27, R-7: rerun asks for no new CI run');
    await editCheckPass(s, 'E-27, R-5, R-7', 'with the CI proof on the merge of the target');
  }, ciRow);
  await withScene('E-30', async s => {
    s.onMain(CTX, fn('void one(int renamed) {', ''));
    gitc(s.g.root, 'merge', '-q', '--no-edit', 'main');
    assert(readFileSync(join(s.g.root, CTX), 'utf-8') === RENAMED, 'E-30: the merge moved the text of the hunk mark only');
    await s.prove();
    await ciProof(s, gitc(s.g.root, 'rev-parse', 'HEAD'));
    assert((await s.check()).exit === 0, 'E-30: proven and checked again, no new hand-over');
    const before = await s.gate();
    s.merge();
    const after = await s.gate();
    assert(before.rules === 'pass' && hasAll(after.rules, 'E2', 'V2'), 'E-30, R-1, R-2: passes before the merge and refuses after it, the CI proof of that merge too', `${show(before)} ${show(after)}`);
    assert(s.judged().merged?.head === s.head, 'E-30, R-2: the hand-over counts', show(s.judged().merged));
    gitc(s.g.root, 'checkout', '-q', '--detach', s.head);
    await s.prove();
    await ciProof(s, s.head);
    const c = await s.check();
    const there = await s.gate();
    assert(c.exit === 0 && there.rules === 'pass', 'E-30, R-7: proven and checked again at the handed-over commit, it passes', `${show(c)} ${show(there)}`);
  });
}

// ---------------------------------------------------------------- I

/** A commit without a `Refs:` line. */
function unnamed(s: Scene, file: string): string {
  writeFileSync(join(s.g.root, file), `void f() {} // ${file}\n`);
  return commitAll(s.g.root, file);
}

/**
 * The packet's branch continued in another copy of the repository: a commit X on the parent of the handed-over commit, then the
 * pull that makes the merge M with the parents X and H. The folder stands on the copy, at M.
 */
function pulled(s: Scene, x: 'named' | 'unnamed'): string {
  gitc(s.g.root, 'checkout', '-q', '-b', 'copy', `${s.head}~1`);
  if (x === 'named') s.commit('lib/x.dart'); else unnamed(s, 'lib/x.dart');
  gitc(s.g.root, 'merge', '-q', '--no-ff', '-m', 'Merge the remote branch', s.head);
  return gitc(s.g.root, 'rev-parse', 'HEAD');
}
/** The copy is pushed to the packet's branch, which is checked out. */
function push(s: Scene): void {
  s.back();
  gitc(s.g.root, 'merge', '-q', '--ff-only', 'copy');
}

/** Proofs and the code check at the branch's head; then merged into the target: it passes. */
async function provenPasses(s: Scene, ids: string, what: string, end: string): Promise<void> {
  await s.prove();
  assert((await s.check()).exit === 0, `${ids}: ${what}: checked at the branch's head`);
  s.merge();
  const c = await s.gate();
  assert(c.rules === 'pass' && s.judged().merged?.head === end, `${ids}, R-1: ${what}: proven and checked, it passes after the merge`, `${show(s.judged().merged)} ${show(c)}`);
}

async function partI1(): Promise<void> {
  await withScene('E-35', async s => {
    pulled(s, 'unnamed');
    const c = s.commit('lib/c.dart');
    push(s);
    s.merge();
    await refused(s, 'E-35', 'pulled, then an unchecked own commit', c);
  });
  await withScene('E-35', async s => {
    pulled(s, 'unnamed');
    const c = s.commit('lib/c.dart');
    push(s);
    await provenPasses(s, 'E-35', 'pulled, then an own commit', c);
  });
}

async function partI2(): Promise<void> {
  await withScene('E-35', async s => {
    const m = pulled(s, 'named');
    push(s);
    s.merge();
    await refused(s, 'E-35', 'no commit after the pull, the commit before it names this bead', m);
  });
  await withScene('E-35', async s => {
    const m = pulled(s, 'named');
    push(s);
    await provenPasses(s, 'E-35', 'no commit after the pull', m);
  });
}

async function partI3(): Promise<void> {
  await withScene('E-35', async s => {
    pulled(s, 'unnamed');
    s.commit('lib/c.dart');
    push(s);
    await s.prove();
    assert((await s.check()).exit === 0, 'E-35: the own commit after the pull is checked');
    const d = unnamed(s, 'lib/d.dart');
    s.merge();
    await refused(s, 'E-35', 'an unchecked commit without a name after the checked one', d);
  });
  await withScene('E-35', async s => {
    const m = pulled(s, 'named');
    s.commit('lib/y.dart', 'upcozm-other01');
    push(s);
    s.merge();
    await refused(s, 'E-35', 'a commit of another bead stands on the pull', m);
  });
  await withScene('E-35', async s => {
    pulled(s, 'unnamed');
    unnamed(s, 'lib/c.dart');
    push(s);
    s.merge();
    const c = await s.gate();
    assert(c.rules === 'pass' && s.judged().hash === s.hash && /brought in other lines/.test(s.judged().merged?.why ?? ''), 'E-35, R-3: no commit names a bead: the exported hash counts', `${show(c)} ${show(s.judged())}`);
  });
}

async function partI4(): Promise<void> {
  await withScene('E-36', async s => {
    s.commit('lib/own.dart');
    await s.prove();
    const own = gitc(s.g.root, 'rev-parse', 'HEAD');
    s.merge(); // the main folder stands on the merge commit, not on a commit a CI run tested
    await ciProof(s, s.head);
    const old = await s.gate();
    assert(hasAll(old.rules, 'E3', 'E7') && (await rerun(s)).includes(`needs a CI run of ${own.slice(0, 7)}`), 'E-36, R-7: a CI proof of the handed-over commit does not count when an own commit followed', show(old));
    await ciProof(s, own);
    const c = await s.gate();
    const again = await rerun(s);
    assert(c.rules === 'V2' && !again.includes('EV-2'), 'E-36, R-7: a CI proof of the end commit recorded in the main folder counts, and rerun lists nothing for its row', `${show(c)} ${again}`);
  });
  await withScene('E-37', async s => {
    gitc(s.g.root, 'checkout', '-q', '-b', 'feat/unrelated', 'main');
    unnamed(s, 'lib/u.dart');
    const files = RESULT_FILES.map(f => s.text(f));
    const same = (): boolean => RESULT_FILES.every((f, i) => s.text(f) === files[i]);
    for (const [how, extra] of [['', {}], [' with --base', { base: 'main' }]] as Array<[string, Record<string, unknown>]>) {
      const c = await s.check(s.g.root, extra);
      assert(c.exit === 2 && c.runs === 0 && same() && c.text.includes(s.g.branch), `E-37, R-5: not merged, another branch's folder${how}: no run, the results stay, the packet's branch is named`, show(c));
    }
    gitc(s.g.root, 'branch', '-D', s.g.branch);
    const gone = await s.check();
    assert(gone.exit === 2 && gone.runs === 0 && same() && gone.text.includes(`git branch ${s.g.branch} ${s.head}`), 'E-37, R-5: the branch deleted: the command that makes it again is named', show(gone));
  });
  await withScene('E-38', async s => {
    gitc(s.g.root, 'checkout', '-q', '-b', 'fix/other', `${s.head}~2`);
    s.commit('lib/o.dart', 'upcozm-other01');
    gitc(s.g.root, 'merge', '-q', '--no-ff', '-m', 'take the branch in', s.head);
    s.merge('fix/other');
    const c = await s.gate();
    assert(c.rules === 'pass' && s.judged().hash === s.hash && /brought in other lines/.test(s.judged().merged?.why ?? ''), 'E-38, R-3: an earlier commit of the hand-over is no own commit: the exported hash counts', `${show(c)} ${show(s.judged())}`);
  });
}

async function partI5(): Promise<void> {
  await withScene('E-41', async s => {
    writeFileSync(join(s.g.root, CTX), fn('void one() {', '  feature2();\n'));
    gitc(s.g.root, 'add', '-A');
    gitc(s.g.root, 'commit', '-q', '--amend', '--no-edit');
    s.merge();
    gitc(s.g.root, 'checkout', '-q', '-b', 'feat/third', 'main');
    unnamed(s, 'lib/u.dart');
    const c = await s.check();
    assert(c.exit === 2 && c.runs === 0 && c.text.includes(s.g.branch) && c.text.includes('feat/third') && c.text.includes('rewritten') && c.text.includes('owner\'s consent'),
      'E-41, R-5: rewritten and merged, a third branch checked out: both branches and the owner\'s consent are named', show(c));
  });
}

async function partI6(): Promise<void> {
  await withScene('E-40', async s => {
    s.commit('lib/own.dart');
    await s.prove();
    const own = gitc(s.g.root, 'rev-parse', 'HEAD');
    await ciProof(s, own);
    s.merge();
    const c = await s.check(s.folder(own, 'end'), { base: s.start });
    assert(c.exit === 0 && c.runs > 0, 'E-40, R-5, R-7: with --base the code check counts the CI proof of the end commit, as the packet check does', show(c));
  }, ciRow);
}

// ---------------------------------------------------------------- J

/** A helper branch from `from` with one commit, merged into the packet's branch; the merge commit is returned. */
function helper(s: Scene, from: string, x: 'named' | 'unnamed'): string {
  gitc(s.g.root, 'checkout', '-q', '-b', 'helper', from);
  if (x === 'named') s.commit('lib/h.dart'); else unnamed(s, 'lib/h.dart');
  s.back();
  gitc(s.g.root, 'merge', '-q', '--no-ff', '-m', 'take the helper branch in', 'helper');
  return gitc(s.g.root, 'rev-parse', 'HEAD');
}

async function partJ1(): Promise<void> {
  console.error('\nPart J: helper branches, several lines, the sealed copy');
  await withScene('E-39', async s => {
    const m = helper(s, `${s.head}~1`, 'named');
    s.merge();
    await refused(s, 'E-39', 'a helper from before the hand-over whose commit names this bead', m);
  });
  await withScene('E-39', async s => {
    const m = helper(s, `${s.head}~1`, 'named');
    await provenPasses(s, 'E-39', 'a helper from before the hand-over', m);
  });
  await withScene('E-39', async s => {
    helper(s, `${s.head}~1`, 'unnamed');
    s.merge();
    const c = await s.gate();
    assert(c.rules === 'pass' && s.judged().hash === s.hash && /brought in other lines/.test(s.judged().merged?.why ?? ''), 'E-39, R-3: its commit names no bead: the exported hash counts and the unedited packet passes', `${show(c)} ${show(s.judged())}`);
    await noStart(s, 'E-39', /brought in other lines/);
  });
}

async function partJ2(): Promise<void> {
  await withScene('E-39', async s => {
    helper(s, s.head, 'unnamed');
    const own = gitc(s.g.root, 'rev-parse', 'helper');
    s.merge();
    await refused(s, 'E-39', 'a helper from the handed-over commit, its commit names no bead', own);
  });
  await withScene('E-39', async s => {
    helper(s, s.head, 'unnamed');
    await provenPasses(s, 'E-39', 'a helper from the handed-over commit', gitc(s.g.root, 'rev-parse', 'helper'));
  });
  await withScene('E-45', async s => {
    unnamed(s, 'lib/o.dart');
    gitc(s.g.root, 'checkout', '-q', '-b', 'helper', s.head);
    unnamed(s, 'lib/h.dart');
    s.back();
    gitc(s.g.root, 'merge', '-q', '--no-ff', '-m', 'take the helper branch in', 'helper');
    const m = gitc(s.g.root, 'rev-parse', 'HEAD');
    s.merge();
    await refused(s, 'E-45', 'two lines from the hand-over, no commit names a bead', m);
  });
}

async function partJ3(): Promise<void> {
  await withScene('E-43', async s => {
    const own = s.commit('lib/own.dart');
    await s.prove();
    assert((await s.check()).exit === 0, 'E-43: the first own commit is checked');
    gitc(s.g.root, 'checkout', '-q', '-b', 'copy', `${s.head}~1`);
    unnamed(s, 'lib/x.dart');
    gitc(s.g.root, 'merge', '-q', '--no-ff', '-m', 'Merge the remote branch', own);
    const c = s.commit('lib/c.dart');
    push(s);
    s.merge();
    await refused(s, 'E-43', 'another copy pulled the own commit in and added one', c);
  });
  await withScene('E-42', async s => {
    s.merge();
    writeFileSync(join(s.g.root, CTX), RENAMED);
    commitAll(s.g.root, 'later text of the file');
    s.edit();
    const c = await s.check();
    const seen = join(s.g.repo.tmp, SEEN);
    const text = existsSync(seen) ? readFileSync(seen, 'utf-8') : '';
    assert(c.exit === 0 && c.runs > 0 && text === FEATURE, 'E-42, R-5: in the main folder the sealed copy holds the text of the end commit, not the later one', `${show(c)} ${show(text)}`);
  });
}

async function partJ4(): Promise<void> {
  /** A commit after the hand-over whose `Refs:` value goes on over a second line. */
  const folded = (s: Scene, first: string, second: string): string => {
    writeFileSync(join(s.g.root, 'lib/f.dart'), 'void f() {}\n');
    return commitAll(s.g.root, `folded trailer\n\nRefs: ${first},\n ${second}`);
  };
  const judged = (s: Scene): string => {
    try { return show(s.judged()); } catch (e) { return `THROWS ${(e as Error).message.split('\n')[0]}`; }
  };
  await withScene('E-46', async s => {
    const own = folded(s, s.g.beadRef, 'and more');
    s.merge();
    assert(judged(s).includes(`"head":"${own}"`), 'E-46, R-1: a folded Refs: value that names this bead: an answer, and the commit is own', `${judged(s)} ${own}`);
    const c = await s.gate();
    assert(hasAll(c.rules, 'E2', 'V2'), 'E-46, R-1: the own commit is refused until it is proven and checked', show(c));
  });
  await withScene('E-46', async s => {
    folded(s, 'upcozm-other01', 'upcozm-other02');
    s.merge();
    const answer = judged(s);
    assert(answer.includes(`"hash":"${s.hash}"`) && /brought in other lines/.test(answer), 'E-46, R-1: a folded Refs: value that names only other beads: an answer, and the commit is not own', answer);
  });
}

async function partJ5(): Promise<void> {
  await withScene('E-47', async s => {
    // an own commit takes the change back: every file goes back to the text it started from
    for (const [how, file] of gitc(s.g.root, 'diff', '--name-status', '--no-renames', s.start, s.head).split('\n').map(l => l.split('\t'))) {
      if (how === 'A') gitc(s.g.root, 'rm', '-q', file);
      else gitc(s.g.root, 'checkout', '-q', s.start, '--', file);
    }
    commitAll(s.g.root, withRefs('take the change out again', s.g.beadRef));
    const before = await s.gate();
    s.merge();
    const files = RESULT_FILES.map(f => s.text(f));
    const same = (): boolean => RESULT_FILES.every((f, i) => s.text(f) === files[i]);
    const after = await s.gate();
    assert(hasAll(before.rules, 'X0') && hasAll(after.rules, 'X0') && !after.start && same(), 'E-47, R-1, R-6: rule X0 refuses before and after the merge, and no code check starts', `${show(before)} ${show(after)}`);
    const q = join(s.g.repo.tmp, 'q.txt');
    for (const [how, extra] of [['', {}], [' with --print-prompt', { printPrompt: q }], [' with --base', { base: s.start }]] as Array<[string, Record<string, unknown>]>) {
      const c = await s.check(s.g.root, extra);
      assert(c.exit === 2 && c.runs === 0 && same() && !existsSync(q) && c.text.includes('hold no change') && c.text.includes('owner\'s consent'),
        `E-47, R-5: no difference${how}: no run, no file written, the owner's consent is named`, show(c));
    }
  });
}

async function partJ6(): Promise<void> {
  await withScene('E-48', async s => {
    await ciProof(s, s.head);
    gitc(s.g.root, 'checkout', '-q', 'main');
    gitc(s.g.root, 'merge', '-q', '--ff-only', s.g.branch);
    mkdirSync(join(s.g.root, '.knowledge-graph/sync'), { recursive: true });
    writeFileSync(join(s.g.root, '.knowledge-graph/sync/later.json'), '{}\n');
    gitc(s.g.root, 'add', '-f', '.knowledge-graph/sync/later.json');
    gitc(s.g.root, 'commit', '-q', '-m', 'later: KG data only');
    gitc(s.g.root, 'push', '-q', 'origin', 'main');
    const later = gitc(s.g.root, 'rev-parse', 'HEAD');
    s.edit();
    const c = await s.check(s.folder(later, 'later'), { base: s.start });
    assert(c.exit === 0 && c.runs > 0, 'E-48, R-7: by hand with --base on a later commit, the CI proof of the handed-over commit counts and the check starts', show(c));
  }, ciRow);
}

// ---------------------------------------------------------------- L

const GONE = 'lib/gone.dart';
/** Architecture files that `sources.json` names (G2): one the change adds, with its folder, one it deletes, one git does not track. */
const ARCH = 'docs/architect/M01-export';

function nameSource(g: GoodPacket, ...paths: string[]): void {
  const file = join(g.dir, 'sources.json');
  const sources = JSON.parse(readFileSync(file, 'utf-8')) as Record<string, unknown[]>;
  sources['E-2'].push(...paths.map(path => ({ kind: 'arch', path, anchor: 'lifecycle' })));
  writeFileSync(file, JSON.stringify(sources, null, 2));
}

/** The change adds `lib/new.dart` and a make target and deletes `lib/gone.dart`; the output contract cites the new file, the Epic a line of the deleted one; the sources name architecture files. */
const citing: SceneOptions = {
  before: async g => {
    const s = around(g);
    s.onMain(GONE, 'void a() {}\nvoid b() {}\n');
    s.onMain(`${ARCH}/old.yaml`, 'module: M01\n');
    gitc(g.root, 'merge', '-q', '--no-edit', 'main');
    gitc(g.root, 'rm', '-q', GONE, `${ARCH}/old.yaml`);
    mkdirSync(join(g.root, ARCH, 'added'));
    writeFileSync(join(g.root, ARCH, 'added', 'notes.yaml'), 'module: M01\n');
    nameSource(g, `${ARCH}/added/notes.yaml`, `${ARCH}/added`);
    writeFileSync(join(g.root, 'lib/new.dart'), 'void added() {}\n');
    writeFileSync(join(g.root, 'Makefile'), `${readFileSync(join(g.root, 'Makefile'), 'utf-8')}newcheck:\n\t@echo new\n`);
    commitAll(g.root, withRefs('add new, delete gone', g.beadRef));
    const description = `${epicDescription(g.set())}\n\nThe old helper is read today (source: file:${GONE}:2).`;
    writeBead(g.kgDir, g.beadRef, FIX_TITLE, description, 1, 'Kiet');
    const bead = (await readBead(g.project(), g.beadRef, '')).bead!;
    const o = await openPacket({ root: g.root, packetId: g.id, sessionId: '', userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {}, parse: true, check: fullTemplateCheck });
    refreshBead({ packet: readPacket(g.dir), dir: g.dir, kgDir: g.kgDir, sessionId: '', set: o.set, bead, modeFiles: o.modeFiles } as Parameters<typeof refreshBead>[0]);
    const file = join(g.dir, 'OUTPUT.md');
    writeFileSync(file, readFileSync(file, 'utf-8').replace('Authorization test', 'Authorization test of file:lib/new.dart:1'));
    fakeReviews(g, g.set(), { title: FIX_TITLE, description });
  },
};

async function partL1(): Promise<void> {
  console.error('\nPart L: what is read and what counts after the merge, in any folder');
  await withScene('E-49', async s => {
    await s.g.capture(['EV-2'], ['make', 'newcheck']);
    await s.g.resync();
    // a file that comes with a later merge of the target, cited after it
    s.onMain('lib/late.dart', 'void late() {}\n');
    gitc(s.g.root, 'merge', '-q', '--no-edit', 'main');
    const todo = join(s.g.dir, 'TODO.md');
    writeFileSync(todo, `${readFileSync(todo, 'utf-8')}\nSee file:lib/late.dart:1\n`);
    s.merge();
    writeFileSync(join(s.g.root, ARCH, 'local.yaml'), 'module: M01\n'); // in no commit
    nameSource(s.g, `${ARCH}/local.yaml`);
    const folders: Array<[string, () => void]> = [
      ['the main folder, pulled', () => {}],
      ['the main folder, fetched and not pulled', () => { gitc(s.g.root, 'reset', '-q', '--hard', 'HEAD^1'); }],
      ['a branch older than the merge', () => { gitc(s.g.root, 'checkout', '-q', '-b', 'feat/older', s.start); }],
    ];
    for (const [where, go] of folders) {
      go();
      s.edit();
      const c = await s.gate();
      assert(!['X1', 'X2', 'X4', 'G2'].some(r => hasAll(c.rules, r)) && c.rules === 'V2' && c.start, `E-49, R-6, R-10: ${where}: no X1, X2, X4 or G2, and the code check starts`, show(c));
      const r = await s.check();
      const after = await s.gate();
      assert(r.exit === 0 && r.runs > 0 && after.rules === 'pass', `E-49, R-6, R-10: ${where}: the code check runs and the packet check passes`, `${show(r)} ${show(after)}`);
      const named = s.text('sources.json');
      nameSource(s.g, `${ARCH}/old.yaml`);
      const gone = await s.gate();
      assert(hasAll(gone.rules, 'G2'), `E-49, R-10: ${where}: a named file that the change deletes gives G2`, show(gone));
      writeFileSync(join(s.g.dir, 'sources.json'), named);
    }
  }, citing);
}

/** Records a test run, a manual proof and an attached file in a folder, and says whether all or none of them are for the judged change. */
function ordinaryProofs(s: Scene) {
  const source = join(s.g.repo.tmp, 'seen.txt');
  writeFileSync(source, 'the export holds 500 rows\n');
  const record = async (root: string): Promise<boolean[]> => {
    const at = { root, packetDir: s.g.dir, packet: readPacket(s.g.dir), remote: 'origin', rows: ['EV-2'] };
    const run = (await captureRun({ ...at, argv: ['make', 'gate'], allowDirty: false, tailLines: 5 })).record;
    const manual = recordManual({ ...at, steps: 'open the export', observed: '500 rows', held: true, by: 'Kiet' });
    const file = attachFile({ ...at, steps: 'open the export', source, by: 'Kiet' });
    const judged = s.judged(root).hash;
    return [run, manual, file].map(r => r.diff_hash === judged);
  };
  return {
    async none(where: string, root: string): Promise<void> {
      const counts = await record(root);
      assert(counts.every(c => !c), `E-50, R-11: ${where}: none of the run, the manual proof and the file counts`, show(counts));
    },
    async all(where: string, root: string): Promise<void> {
      const counts = await record(root);
      assert(counts.every(c => c), `E-50, R-11: ${where}: the run, the manual proof and the file count`, show(counts));
    },
  };
}

/** A branch from `at`, a commit of the target without the change, with every file of the change picked onto it and nothing else. */
function pickOnto(s: Scene, at: string): void {
  gitc(s.g.root, 'checkout', '-q', '-b', 'feat/picked', at);
  for (const [how, file] of gitc(s.g.root, 'diff', '--name-status', '--no-renames', s.start, s.head).split('\n').map(l => l.split('\t'))) {
    if (how === 'D') gitc(s.g.root, 'rm', '-q', file);
    else gitc(s.g.root, 'checkout', '-q', s.head, '--', file);
  }
  commitAll(s.g.root, 'the change, picked');
}

/** A branch with its own commit, from the target as it stands. */
function unrelated(s: Scene): void {
  gitc(s.g.root, 'checkout', '-q', '-b', 'feat/unrelated', 'main');
  unnamed(s, 'lib/u.dart');
}

async function partL2(): Promise<void> {
  await withScene('E-50', async s => {
    const other = s.onMain('lib/late.dart', 'void late() {}\n');
    s.merge();
    const proofs = ordinaryProofs(s);
    unrelated(s);
    await proofs.none('a branch with its own commits', s.g.root);
    gitc(s.g.root, 'checkout', '-q', 'main');
    gitc(s.g.root, 'reset', '-q', '--hard', 'origin/main^1');
    await proofs.none('the main folder, not pulled', s.g.root);
    gitc(s.g.root, 'reset', '-q', '--hard', 'origin/main');
    await proofs.all('the main folder, pulled', s.g.root);
    await proofs.all('a checkout of the end commit', s.folder(s.head, 'end'));
    pickOnto(s, other);
    await proofs.all('the change picked onto another commit of the target', s.g.root);
  });
}

async function partL3(): Promise<void> {
  // E-8: a fast-forward shows no merged commits, so the handed-over commit stands for the end of the change
  await withScene('E-50', async s => {
    // the target moved and was merged into the branch, so the target has a commit without the change to pick it onto
    const other = s.onMain('lib/late.dart', 'void late() {}\n');
    gitc(s.g.root, 'merge', '-q', '--no-edit', 'main');
    gitc(s.g.root, 'checkout', '-q', 'main');
    const old = gitc(s.g.root, 'rev-parse', 'HEAD');
    gitc(s.g.root, 'merge', '-q', '--ff-only', s.g.branch);
    gitc(s.g.root, 'push', '-q', 'origin', 'main');
    assert(/no merge commit/.test(s.judged().merged?.why ?? ''), 'E-50, E-8: the fast-forward gives a reason', show(s.judged()));
    const proofs = ordinaryProofs(s);
    await proofs.all('fast-forward, the main folder, pulled', s.g.root);
    await proofs.all('fast-forward, a checkout of the handed-over commit', s.folder(s.head, 'handed'));
    gitc(s.g.root, 'reset', '-q', '--hard', old);
    await proofs.none('fast-forward, the main folder, not pulled', s.g.root);
    gitc(s.g.root, 'reset', '-q', '--hard', 'origin/main');
    unrelated(s);
    await proofs.none('fast-forward, a branch with its own commits', s.g.root);
    pickOnto(s, other);
    await proofs.all('fast-forward, the change picked onto another commit of the target', s.g.root);
  });
}

// ---------------------------------------------------------------- M

/** The module rules on owners and on the import graph are on; the change brings the graph and the owners' file. */
const graphed: SceneOptions = {
  before: g => {
    const s = around(g);
    const settings = JSON.parse(readFileSync(join(g.kgDir, 'settings.json'), 'utf-8')) as Record<string, unknown>;
    settings.modules = { coverage: 'on', import_graph: { path: 'graph.json', command: 'make graph' } };
    s.onMain('.knowledge-graph/settings.json', JSON.stringify(settings, null, 2));
    gitc(g.root, 'merge', '-q', '--no-edit', 'main');
    const code = readFileSync(join(g.root, 'lib/export.dart'));
    writeFileSync(join(g.root, 'graph.json'), JSON.stringify({ version: 1, include: ['lib/export.dart'], files: { 'lib/export.dart': { sha256: createHash('sha256').update(code).digest('hex'), imports: [] } } }));
    // the owners' file lists sources the change does not touch, so no module has to be named on the bead
    writeFileSync(join(g.root, 'docs/architect/arch-kit.yaml'), 'title: fixture\ncheck:\n  ownership: {include: ["owned/**"]}\n');
    commitAll(g.root, withRefs('graph and owners', g.beadRef));
  },
};

const SKIPPED = ['info: O rules skipped: the change is merged', 'info: D rules skipped: the change is merged'];

async function partM1(): Promise<void> {
  console.error('\nPart M: the module rules after a merge, the tip, the name of the target, a tag');
  await withScene('E-51', async s => {
    const graph = readFileSync(join(s.g.root, 'graph.json'), 'utf-8');
    const kit = readFileSync(join(s.g.root, 'docs/architect/arch-kit.yaml'), 'utf-8');
    writeFileSync(join(s.g.root, 'graph.json'), '{}');
    writeFileSync(join(s.g.root, 'docs/architect/arch-kit.yaml'), 'title: fixture\n');
    const open = await s.gate();
    assert(hasAll(open.rules, 'D3', 'O0'), 'E-51, R-7: not merged, the D and O faults show as today', show(open));
    writeFileSync(join(s.g.root, 'graph.json'), graph);
    writeFileSync(join(s.g.root, 'docs/architect/arch-kit.yaml'), kit);
    s.merge();
    const folders: Array<[string, () => void]> = [
      ['the main folder, pulled', () => {}],
      ['a branch whose import graph is out of date', () => {
        gitc(s.g.root, 'checkout', '-q', '-b', 'feat/stale', 'main');
        writeFileSync(join(s.g.root, 'lib/export.dart'), 'void exportInvoices() {} // later\n');
        commitAll(s.g.root, 'later');
      }],
      ['a branch older than the graph and the owners file', () => { gitc(s.g.root, 'checkout', '-q', '-b', 'feat/older', s.start); }],
    ];
    for (const [where, go] of folders) {
      go();
      s.edit();
      const c = await s.gate();
      const info = (await lintOf(s)).info;
      assert(c.rules === 'V2' && c.start && SKIPPED.every(l => info.filter(x => x === l).length === 1), `E-51, R-6, R-7: ${where}: no D and no O fault, one line for each group, and the code check starts`, `${show(c)} ${show(info)}`);
      const r = await s.check();
      const after = await s.gate();
      assert(r.exit === 0 && r.runs > 0 && after.rules === 'pass', `E-51, R-6, R-7: ${where}: the code check runs and the packet check passes`, `${show(r)} ${show(after)}`);
    }
  }, graphed);
}

async function partM2(): Promise<void> {
  /** A folder with these faults: neither the graph nor the owners' file of the change. */
  const stale = (s: Scene): void => { gitc(s.g.root, 'checkout', '-q', '-b', 'feat/older', s.start); };
  await withScene('E-51', async s => {
    gitc(s.g.root, 'checkout', '-q', '-b', 'fix/other');
    s.commit('lib/other.dart', 'upcozm-other01');
    s.back();
    gitc(s.g.root, 'merge', '-q', '--no-ff', '-m', 'PR other', 'fix/other');
    s.merge();
    stale(s);
    const c = await s.gate();
    assert(c.rules === 'pass' && /brought in other lines/.test(s.judged().merged?.why ?? ''), 'E-51, R-7: the unedited packet of E-7 passes in such a folder', `${show(c)} ${show(s.judged())}`);
  }, graphed);
  await withScene('E-51', async s => {
    gitc(s.g.root, 'checkout', '-q', 'main');
    gitc(s.g.root, 'merge', '-q', '--ff-only', s.g.branch);
    gitc(s.g.root, 'push', '-q', 'origin', 'main');
    stale(s);
    const c = await s.gate();
    assert(c.rules === 'pass' && /no merge commit/.test(s.judged().merged?.why ?? ''), 'E-51, R-7: the unedited packet of E-8 passes in such a folder', `${show(c)} ${show(s.judged())}`);
  }, graphed);
}

async function partM3(): Promise<void> {
  await withScene('E-52', async s => {
    const own = s.commit('lib/own.dart');
    s.onMain(CTX, fn('void one(int renamed) {', ''));
    gitc(s.g.root, 'merge', '-q', '--no-edit', 'main');
    const merge = gitc(s.g.root, 'rev-parse', 'HEAD');
    await s.prove();
    assert((await s.check()).exit === 0, 'E-52: checked at the merge of the target');
    const before = await s.gate();
    gitc(s.g.root, 'checkout', '-q', '-b', 'fix/other', own);
    s.commit('lib/b.dart', 'upcozm-other01');
    gitc(s.g.root, 'merge', '-q', '--no-ff', '-m', 'take the branch in', merge);
    s.merge('fix/other');
    const after = await s.gate();
    assert(s.judged().merged?.tip === merge && before.rules === 'pass' && after.rules === 'pass', 'E-52, R-1: the tip is the merge of the target, on whichever line: passes before and after', `${show(s.judged().merged)} ${merge} ${show(before)} ${show(after)}`);
  });
  await withScene('E-53', async s => {
    s.onMain(CTX, fn('void one(int renamed) {', ''));
    gitc(s.g.root, 'merge', '-q', '--no-edit', 'main');
    await s.handOver(); // refused; it writes the proof file
    s.merge();
    writeFileSync(join(s.g.root, 'lib/local.dart'), 'void local() {}\n');
    commitAll(s.g.root, 'not pushed');
    s.back();
    await s.g.resync();
    const now = s.text('EVIDENCE.md');
    assert(now === s.evidence, 'E-53, R-4: with an unpushed commit on the local target the proof file is the one of the hand-over', `${diffLine(now)} / ${diffLine(s.evidence)}`);
  });
}

async function partM4(): Promise<void> {
  await withScene('E-54', async s => {
    s.merge();
    s.back();
    s.commit('lib/new.dart');
    const without = await s.gate();
    const hash = s.judged().hash;
    gitc(s.g.root, 'tag', s.g.branch, 'main');
    const tagged = await s.gate();
    assert(show(tagged) === show(without) && s.judged().hash === hash && hasAll(tagged.rules, 'E2'), 'E-54, R-8: a tag with the name of the branch changes nothing', `${show(without)} ${show(tagged)} ${hash} ${show(s.judged())}`);
  });
}

async function partM5(): Promise<void> {
  await withScene('E-55', async s => {
    // the first case of E-29: the last commit was changed after the hand-over, and the branch merged with a merge commit
    writeFileSync(join(s.g.root, CTX), fn('void one() {', '  feature2();\n'));
    gitc(s.g.root, 'add', '-A');
    gitc(s.g.root, 'commit', '-q', '--amend', '--no-edit');
    const last = gitc(s.g.root, 'rev-parse', 'HEAD');
    s.merge();
    s.back();
    const verdict = s.text('verdict.json');
    for (const [where, root] of [['on the branch', s.g.root], ['in a folder with no branch on its last commit', s.folder(last, 'last')]]) {
      const c = await s.check(root, { base: s.start });
      assert(c.exit === 2 && c.runs === 0 && s.text('verdict.json') === verdict && c.text.includes('rewritten') && c.text.includes('owner\'s consent'),
        `E-55, R-5: rewritten and merged, --base ${where}: no run, the result stays, the owner's consent is named`, show(c));
    }
    const old = s.folder(s.head, 'old');
    for (const [how, extra] of [['with --base', { base: s.start }], ['without --base', {}]] as Array<[string, Record<string, unknown>]>) {
      const c = await s.check(old, extra);
      assert(c.exit === 0 && c.runs > 0, `E-55, R-5: in a folder with no branch on the old handed-over commit, ${how}: the check runs`, show(c));
    }
  });
}

async function partM6(): Promise<void> {
  const uncommitted = (s: Scene): void => { writeFileSync(join(s.g.root, 'lib/export.dart'), 'void exportInvoices() {} // not committed\n'); };
  await withScene('E-56', async s => {
    uncommitted(s);
    const c = await s.check();
    assert(c.exit === 2 && c.runs === 0 && c.text.includes('lib/export.dart'), 'E-56, R-6: not merged, the check asks for a clean folder as today', show(c));
    gitc(s.g.root, 'checkout', '-q', '--', 'lib/export.dart');
    s.merge();
    uncommitted(s);
    await editCheckPass(s, 'E-56, R-6', 'in a main folder with an uncommitted edit');
  });
  await withScene('E-57', async s => {
    // a project in the sub-folder p/ of its repository: the change deletes p/docs/arch.md, and the top holds docs/arch.md
    const top = realpathSync(mkdtempSync(join(tmpdir(), 'kg-sub-')));
    try {
      gitc(top, 'init', '-q');
      for (const dir of ['docs', 'p/docs']) mkdirSync(join(top, dir), { recursive: true });
      writeFileSync(join(top, 'docs/arch.md'), 'the top\n');
      writeFileSync(join(top, 'p/docs/arch.md'), 'the project\n');
      const base = commitAll(top, 'base');
      gitc(top, 'rm', '-q', 'p/docs/arch.md');
      mkdirSync(join(top, 'p/docs'), { recursive: true });
      writeFileSync(join(top, 'p/docs/new.md'), 'added\n');
      const tip = commitAll(top, 'the change');
      gitc(top, 'checkout', '-q', '--detach', base); // a folder older than the change still holds the deleted file
      const file = join(s.g.dir, 'sources.json');
      writeFileSync(file, JSON.stringify({ 'E-2': ['docs/arch.md', 'docs/new.md'].map(path => ({ kind: 'arch', path, anchor: 'lifecycle' })) }));
      const o = await openPacket({ root: s.g.root, packetId: s.g.id, sessionId: '', userFile: join(s.g.home, '.knowledge-graph', 'knowledge.json'), env: {}, parse: true, check: fullTemplateCheck });
      const sub = { ...o, project: { ...o.project, projectDir: join(top, 'p'), workDir: join(top, 'p') } };
      const merged = { base, head: tip, tip, read: { base, head: tip } };
      const diff = { hash: s.hash, short: s.hash.slice(7, 19), empty: false, range: { targetRef: tip, base, head: base }, merged };
      const g2 = lintOpened(sub, false, diff as unknown as Parameters<typeof lintOpened>[2]).violations.filter(v => v.rule === 'G2').map(v => v.reason);
      assert(show(g2) === show(['docs/arch.md does not exist']), 'E-57, R-10: in a sub-folder a deleted architecture file gives G2 although the top holds one at that path, and an added one gives none', show(g2));
    } finally { rmSync(top, { recursive: true, force: true }); }
  });
}

// ---------------------------------------------------------------- N

/** `kg change evidence rerun` with `root` as the current folder. */
async function rerunIn(s: Scene, root = s.g.root): Promise<{ exit: number; text: string }> {
  const o = await openPacket({ root, packetId: s.g.id, sessionId: '', userFile: join(s.g.home, '.knowledge-graph', 'knowledge.json'), env: {}, parse: true, check: fullTemplateCheck });
  const r = await rerunEvidence(o);
  return { exit: r.exit, text: r.lines.join('\n') };
}

/** The stored proofs and the proof file. */
const proofList = (s: Scene): string => `${readdirSync(join(s.g.dir, 'runs')).sort().join(' ')}\n${s.text('EVIDENCE.md')}`;

const lacks = (root: string, end: string, target = 'origin/main'): string =>
  `${root} does not hold commit ${end.slice(0, 7)}, the end of the merged change; nothing was re-run | fix: run it in a checkout of ${target} that holds it`;
const hasOwn = (root: string, end: string, target = 'origin/main'): string =>
  `${root} holds commit ${end.slice(0, 7)} and also local commits with changes of its own; nothing was re-run | fix: run it in a checkout of ${target} without such changes`;

async function refuses(s: Scene, ids: string, where: string, line: string, root = s.g.root): Promise<void> {
  const before = proofList(s);
  const r = await rerunIn(s, root);
  assert(r.exit === 1 && r.text.split('\n').includes(line) && !/^rerun /m.test(r.text) && proofList(s) === before, `${ids}: ${where}: the line, nothing run, the proofs stay, exit 1`, `${show(r)} ${line}`);
}

const runCount = (s: Scene): number => readdirSync(join(s.g.dir, 'runs')).filter(f => f.endsWith('.json')).length;

/** A fitting folder: each out-of-date command runs once, its proofs count, and there is then nothing left. */
async function reruns(s: Scene, ids: string, where: string, root = s.g.root, commands = 2): Promise<void> {
  const before = runCount(s);
  const r = await rerunIn(s, root);
  const made = runCount(s) - before;
  const ran = [...r.text.matchAll(/^rerun \S+: (.*) -> exit 0/gm)].map(m => m[1]);
  const again = await rerunIn(s, root);
  assert(r.exit === 0 && made === commands && ran.length === commands && new Set(ran).size === commands && again.exit === 0 && again.text.startsWith('nothing to re-run'),
    `${ids}: ${where}: each command runs once, its proof counts, exit 0`, `${made} ${show(r)} ${show(again)}`);
}

/** A merged change whose test proofs are out of date: an own commit after the hand-over. Returns its end commit. */
function mergedStale(s: Scene): string {
  const own = s.commit('lib/own.dart');
  s.merge();
  return own;
}

async function partN1(): Promise<void> {
  console.error('\nPart N: the rerun in a folder that cannot prove a merged change');
  await withScene('E-1', async s => {
    const end = mergedStale(s);
    s.onMain('lib/late.dart', 'void late() {}\n');
    gitc(s.g.root, 'reset', '-q', '--hard', `${end}~1`);
    await refuses(s, 'E-1, R-1', 'the main folder, not pulled', lacks(s.g.root, end));
    await refuses(s, 'E-5, R-1', 'from a sub-folder', lacks(s.g.root, end), join(s.g.root, 'lib'));
    writeFileSync(join(s.g.root, 'lib/export.dart'), 'void exportInvoices() {} // not committed\n');
    const dirty = await rerunIn(s);
    assert(dirty.exit === 1 && /^the working tree has changes[^\n]*$/.test(dirty.text), 'E-8, R-4: uncommitted files: that refusal alone', show(dirty));
    gitc(s.g.root, 'checkout', '-q', '--', 'lib/export.dart');
    gitc(s.g.root, 'reset', '-q', '--hard', 'origin/main');
    await reruns(s, 'E-1, R-3', 'the same folder pulled, with later commits of the main line');
    writeFileSync(join(s.g.root, 'lib/export.dart'), 'void exportInvoices() {} // not committed\n');
    const current = await rerunIn(s);
    assert(current.exit === 1 && /^the working tree has changes[^\n]*$/.test(current.text), 'E-8, R-4: uncommitted files and every proof up to date: the same refusal', show(current));
    gitc(s.g.root, 'checkout', '-q', '--', 'lib/export.dart');
    gitc(s.g.root, 'reset', '-q', '--hard', `${end}~1`);
    const quiet = await rerunIn(s);
    assert(quiet.exit === 0 && quiet.text.startsWith('nothing to re-run'), 'R-4: no command out of date: as before, in any folder', show(quiet));
  });
}

async function partN2(): Promise<void> {
  await withScene('E-2', async s => {
    const end = mergedStale(s);
    const before = s.folder(`${end}~1`, 'before');
    gitc(before, 'checkout', '-q', '-b', 'feat/other-before');
    await refuses(s, 'E-2, R-1', 'a worktree cut before the merge', lacks(before, end), before);
    const after = s.folder('main', 'after');
    gitc(after, 'checkout', '-q', '-b', 'feat/other-after');
    writeFileSync(join(after, 'lib/u.dart'), 'void u() {}\n');
    commitAll(after, 'other work');
    await refuses(s, 'E-2, R-2', 'a worktree cut after the merge, with a commit of its own', hasOwn(after, end), after);
  });
  await withScene('E-7', async s => {
    mergedStale(s);
    const back = s.folder('main', 'back');
    writeFileSync(join(back, 'lib/u.dart'), 'void u() {}\n');
    commitAll(back, 'other work');
    gitc(back, 'revert', '--no-edit', 'HEAD');
    await reruns(s, 'E-7, R-3', 'a local commit and its revert', back);
  });
  await withScene('E-7', async s => {
    const end = mergedStale(s);
    s.onMain('lib/same.dart', 'void same() {}\n');
    const local = s.folder(`origin/main~1`, 'local');
    writeFileSync(join(local, 'lib/same.dart'), 'void same() {} // local\n');
    commitAll(local, 'local');
    writeFileSync(join(local, 'lib/same.dart'), 'void same() {}\n');
    commitAll(local, 'the content the main line has');
    gitc(local, 'merge', '-q', '--no-edit', 'origin/main');
    writeFileSync(join(local, 'lib/kept.dart'), 'void kept() {}\n');
    commitAll(local, 'kept here');
    s.onMain('lib/kept.dart', 'void kept() {}\n');
    await refuses(s, 'E-7, R-2', 'a local commit whose content reached the main line under another id', hasOwn(local, end), local);
  });
}

async function partN3(): Promise<void> {
  await withScene('E-3', async s => {
    gitc(s.g.root, 'checkout', '-q', 'main');
    const old = gitc(s.g.root, 'rev-parse', 'HEAD');
    gitc(s.g.root, 'merge', '-q', '--ff-only', s.g.branch);
    gitc(s.g.root, 'push', '-q', 'origin', 'main');
    // a later run of the command in a folder with other work makes the newest proof out of date
    gitc(s.g.root, 'checkout', '-q', '-b', 'feat/unrelated');
    unnamed(s, 'lib/u.dart');
    await s.g.capture(['EV-2', 'EV-4', 'EV-5'], ['make', 'gate']);
    gitc(s.g.root, 'checkout', '-q', 'main');
    gitc(s.g.root, 'reset', '-q', '--hard', old);
    await refuses(s, 'E-3, R-1', 'fast-forward, a folder without the handed-over commit', lacks(s.g.root, s.head));
    gitc(s.g.root, 'reset', '-q', '--hard', 'origin/main');
    await reruns(s, 'E-3, R-3', 'fast-forward, the folder on the main line', s.g.root, 1);
    // a failing command recorded in the other folder: in the fitting one it runs, fails and ends with 1
    gitc(s.g.root, 'checkout', '-q', 'feat/unrelated');
    await captureRun({ root: s.g.root, packetDir: s.g.dir, packet: readPacket(s.g.dir), remote: 'origin', rows: ['EV-2'], argv: ['make', 'fail'], allowDirty: false, tailLines: 5 });
    gitc(s.g.root, 'checkout', '-q', 'main');
    const failing = await rerunIn(s);
    assert(failing.exit === 1 && /^rerun EV-2: make fail -> exit [1-9]/m.test(failing.text), 'E-3, R-3: a failing command ends with 1 as before', show(failing));
  });
  await withScene('E-6', async s => {
    s.commit('lib/own.dart');
    squash(s);
    const r = await rerunIn(s);
    assert(!r.text.includes('nothing was re-run') && /^rerun /m.test(r.text), 'E-6, R-4: after a squash the rerun does what it did, in any folder', show(r));
  });
  await withScene('R-4', async s => {
    s.commit('lib/own.dart');
    await reruns(s, 'R-4', 'not merged, a command out of date');
  });
  await withScene('E-4', async s => {
    s.merge();
    gitc(s.g.root, 'reset', '-q', '--hard', 'HEAD^1');
    await ciProof(s, s.start); // a CI run of another commit than the end of the change
    const r = await rerunIn(s);
    assert(r.exit === 0 && r.text.includes('EV-2 CI run: needs a CI run of') && !r.text.includes('nothing was re-run'), 'E-4, R-4: only a CI proof out of date: the CI line, no refusal', show(r));
  }, ciRow);
  const doc = (file: string): string => readFileSync(join(REPO, file), 'utf-8');
  const bullet = doc('.claude/rules/pr-flow.md').split('\n').find(l => l.includes('Evidence friction')) ?? '';
  assert(/merged change/.test(bullet) && /nothing was re-run/.test(bullet) && /exit (code )?1/.test(bullet) && /git fetch/.test(bullet), 'R-6: the bullet of evidence rerun says when it runs nothing', bullet.slice(0, 200));
  assert(/pr-merged-change-test\.ts N/.test(doc('docs/testing.md')), 'R-6: docs/testing.md names part N');
}

async function partN4(): Promise<void> {
  await withScene('R-5', async s => {
    const end = mergedStale(s);
    await ciProof(s, s.start); // a CI run of another commit than the end of the change
    const before = s.folder(`${end}~1`, 'before');
    const after = s.folder('main', 'after');
    gitc(after, 'checkout', '-q', '-b', 'feat/other-after');
    writeFileSync(join(after, 'lib/u.dart'), 'void u() {}\n');
    commitAll(after, 'other work');
    const source = join(s.g.repo.tmp, 'seen.txt');
    writeFileSync(source, 'seen\n');
    const at = { root: after, packetDir: s.g.dir, packet: readPacket(s.g.dir), remote: 'origin', rows: ['EV-4'] };
    recordManual({ ...at, steps: 'open the export', observed: '500 rows', held: true, by: 'Kiet' });
    attachFile({ ...at, steps: 'open the export', source, by: 'Kiet' });
    for (const [which, root, line] of [['the first', before, lacks(before, end)], ['the second', after, hasOwn(after, end)]]) {
      const r = await rerunIn(s, root);
      assert(r.exit === 1 && r.text.includes(line) && r.text.includes('EV-2 CI run:') && r.text.includes('EV-4 manual check:') && r.text.includes('EV-4 attached file') && !/^rerun /m.test(r.text),
        `R-5: next to ${which} refusal: the CI, manual and file lines`, show(r));
    }
  }, ciRow);
}

/** A local commit on the target branch of the main folder, which is not pushed. */
function unpushed(s: Scene): void {
  writeFileSync(join(s.g.root, 'lib/local.dart'), 'void local() {}\n');
  commitAll(s.g.root, 'not pushed');
}

async function partN5(): Promise<void> {
  await withScene('E-9', async s => {
    const end = mergedStale(s);
    unpushed(s);
    await refuses(s, 'E-9, R-2', 'the local target branch is ahead with a change', hasOwn(s.g.root, end));
    const kept = readdirSync(join(s.g.dir, 'runs')).filter(f => f.endsWith('.json')).sort();
    const texts = kept.map(f => s.text(join('runs', f)));
    const made = (await captureRun({ root: s.g.root, packetDir: s.g.dir, packet: readPacket(s.g.dir), remote: 'origin', rows: ['EV-2'], argv: ['make', 'gate'], allowDirty: false, tailLines: 5 })).record;
    assert(made.diff_hash !== s.judged().hash && kept.every((f, i) => s.text(join('runs', f)) === texts[i]), 'E-9, R-7: a proof recorded there is stored and does not count; the earlier records stay', `${made.diff_hash} ${s.judged().hash}`);
    gitc(s.g.root, 'revert', '--no-edit', 'HEAD');
    await reruns(s, 'E-9, R-3', 'the same commit and its revert');
  });
  await withScene('E-9', async s => {
    mergedStale(s);
    unpushed(s);
    await reruns(s, 'E-9, R-7', 'a second worktree at the remote target, while the local target branch is ahead', s.folder('origin/main', 'at-remote'));
  });
}

async function partN6(): Promise<void> {
  await withScene('E-10', async s => {
    const own = s.commit('lib/own.dart');
    gitc(s.g.root, 'checkout', '-q', 'main');
    gitc(s.g.root, 'merge', '-q', '--no-ff', '-m', 'not pushed', s.g.branch);
    const behind = s.folder('origin/main', 'behind');
    await refuses(s, 'E-10, R-1', 'the merge is only on the local target branch, a folder without it', lacks(behind, own, 'main'), behind);
    await reruns(s, 'E-10, R-3', 'the folder on that branch');
  });
  await withScene('E-11', async s => {
    s.commit('lib/own.dart');
    gitc(s.g.root, 'push', '-q', 'origin', s.g.branch);
    const other = join(s.g.repo.tmp, 'other');
    gitc(s.g.repo.tmp, 'clone', '-q', s.g.repo.origin, other);
    gitc(other, 'merge', '-q', '--no-ff', '-m', 'PR', `origin/${s.g.branch}`);
    gitc(other, 'push', '-q', 'origin', 'main');
    gitc(s.g.root, 'checkout', '-q', 'main');
    const r = await rerunIn(s);
    assert(!r.text.includes('nothing was re-run') && /^rerun /m.test(r.text), 'E-11, R-4: the merge was pushed from another clone and not fetched: the command runs as before', show(r));
  });
}

// ---------------------------------------------------------------- K

interface Made { parents: number[]; refs: string | null; files: Set<number> }

/**
 * E-44: histories from a fixed seed: the packet's branch x, three others and the target, commits of each kind, merges in each
 * direction. A commit's number is its place in the order of making, so a parent's number is lower. The own commits are worked out
 * here from the history, as the output contract words them, and not with src.
 */
function randomHistory(rnd: (n: number) => number) {
  const BEAD = 'knowle-aaaaaaa', OTHER = 'knowle-bbbbbbb';
  const cs: Made[] = [];
  const at: Record<string, number> = {};
  const story: string[] = [];
  const add = (b: string, parents: number[], refs: string | null): number => {
    const id = cs.length + 1;
    const files = new Set(parents.flatMap(p => [...cs[p - 1].files]));
    if (parents.length < 2) files.add(id);
    cs.push({ parents, refs, files });
    at[b] = id;
    story.push(`${id} ${b}: ${parents.length > 1 ? `merge of ${parents.join(' and ')}` : refs ?? '-'}`);
    return id;
  };
  const commit = (b: string, refs: string | null): number => add(b, at[b] ? [at[b]] : [], refs);
  const holds = new Map<number, Set<number>>();
  const up = (c: number): Set<number> => {
    let set = holds.get(c);
    if (!set) holds.set(c, (set = new Set([c, ...cs[c - 1].parents.flatMap(p => [...up(p)])])));
    return set;
  };
  commit('main', null);
  at.x = at.main;
  const h1 = commit('x', BEAD);
  const h = rnd(2) ? commit('x', BEAD) : h1;
  at.b1 = rnd(2) ? h : h1;
  at.b2 = rnd(2) ? 1 : h;
  at.b3 = rnd(2) ? 1 : h1;
  const all = ['x', 'b1', 'b2', 'b3', 'main'];
  for (let i = 0, n = 3 + rnd(9); i < n; i++) {
    const b = all[rnd(5)];
    if (rnd(5) < 3 || (b === 'main' && !rnd(3))) commit(b, b === 'main' ? null : [BEAD, OTHER, null, `${BEAD}/p/T-1.1`, OTHER, null][rnd(6)]);
    else if (b !== 'main') {
      const o = all.filter(q => q !== b)[rnd(4)];
      if (!up(at[b]).has(at[o])) add(b, [at[b], at[o]], null);
    }
  }
  for (let i = 0, n = 1 + rnd(2); i < n; i++) {
    if (rnd(3)) commit('main', null);
    const o = all[rnd(4)];
    if (!up(at.main).has(at[o])) add('main', [at.main, at[o]], null);
  }
  if (!up(at.main).has(h)) return null;

  // the merge: the oldest commit on the target's first-parent line that holds the hand-over
  let mc = at.main;
  while (cs[mc - 1].parents[0] && up(cs[mc - 1].parents[0]).has(h)) mc = cs[mc - 1].parents[0];
  const before = cs[mc - 1].parents[0];
  const merged = new Set([...up(mc)].filter(c => c !== mc && !up(before).has(c)));
  const later = [...merged].filter(c => !up(h).has(c)).sort((p, q) => p - q);
  const single = later.filter(c => cs[c - 1].parents.length < 2);
  const named = single.filter(c => cs[c - 1].refs?.startsWith(BEAD));
  const anchor = [h, ...later].find(c => [h, ...named].every(n => up(c).has(n)))!;
  // lines of first parents that end at the anchor: from the merge's other parent and from what a merge below it brought in
  const unnamedOwn = new Set<number>();
  for (const start of [...cs[mc - 1].parents.slice(1), ...[...merged].flatMap(c => cs[c - 1].parents.slice(1))]) {
    const line: number[] = [];
    let c = start;
    for (; c !== anchor && merged.has(c); c = cs[c - 1].parents[0]) line.push(c);
    if (c === anchor) for (const l of line) if (single.includes(l) && cs[l - 1].refs === null) unnamedOwn.add(l);
  }
  return { cs, main: at.main, h, before, mc, up, named, unnamed: [...unnamedOwn], story, bead: BEAD };
}

async function partK1(): Promise<void> {
  console.error('\nPart K: histories made at random');
  const HISTORIES = 60;
  let state = 7919 + 1;
  const rnd = (n: number): number => { state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff; return (state >> 8) % n; };
  const tally: Record<string, number> = {};
  const bad: string[] = [];
  for (let done = 0; done < HISTORIES;) {
    const x = randomHistory(rnd);
    if (!x) continue;
    done++;
    const r = realpathSync(mkdtempSync(join(tmpdir(), 'kg-rnd-')));
    try {
      gitc(r, 'init', '-q');
      let feed = '';
      x.cs.forEach((c, i) => {
        const message = `c${i + 1}${c.refs ? `\n\nRefs: ${c.refs}` : ''}\n`;
        feed += `commit refs/heads/n${i + 1}\nmark :${i + 1}\ncommitter t <t@t> ${1700000000 + i * 60} +0000\ndata ${Buffer.byteLength(message)}\n${message}\n`;
        feed += c.parents.map((p, j) => `${j ? 'merge' : 'from'} :${p}\n`).join('');
        feed += `deleteall\n${[...c.files].map(f => `M 100644 inline f${f}.txt\ndata ${`l${f}\n`.length}\nl${f}\n\n`).join('')}\n`;
      });
      feed += `reset refs/heads/main\nfrom :${x.main}\n\nreset refs/remotes/origin/main\nfrom :${x.main}\n\n`;
      const marks = join(r, '.git', 'marks');
      const made = spawnSync('git', ['fast-import', '--quiet', '--force', `--export-marks=${marks}`], { cwd: r, input: feed, encoding: 'utf-8', env: { ...process.env, ...GIT_ENV } });
      if (made.status !== 0) throw new Error(`fast-import: ${made.stderr}`);
      const sha = new Map(readFileSync(marks, 'utf-8').trim().split('\n').map(l => l.split(' ')).map(([mark, hex]) => [Number(mark.slice(1)), hex] as const));
      const id = new Map([...sha].map(([number, hex]) => [hex, number] as const));
      const handed = diffHash(r, 'origin', 'main', { base: sha.get(x.before), head: sha.get(x.h) }).hash;
      const d = packetDiffHash(r, 'origin', { target: 'main', branch: 'x-gone', bead: { ref: x.bead }, handed_over: { head: sha.get(x.h), diff_hash: handed } } as Parameters<typeof packetDiffHash>[2]);
      const m = (d as unknown as { merged?: Merged }).merged;
      const own = [...x.named, ...x.unnamed];
      const wrong: string[] = [];
      if (!m) wrong.push('not seen as merged');
      else if (m.why !== undefined) {
        tally.exported = (tally.exported ?? 0) + 1;
        if (d.hash !== handed) wrong.push('git cannot tell, and the hash is not the exported one');
        if (own.length && !/no merge commit/.test(m.why)) wrong.push(`the exported hash counts and ${own.join(',')} are own commits`);
      } else {
        const end = id.get(m.head!)!;
        const kind = x.named.length ? 'named' : x.unnamed.length ? 'unnamed' : 'none';
        tally[kind] = (tally[kind] ?? 0) + 1;
        const missed = own.filter(c => !x.up(end).has(c));
        if (missed.length) wrong.push(`judged up to ${end}, which misses ${missed.join(',')}`);
        if (!x.up(end).has(x.h) || !x.up(x.mc).has(end)) wrong.push(`${end} does not lie between the hand-over ${x.h} and the merge ${x.mc}`);
        if (!x.up(id.get(m.tip!)!).has(end)) wrong.push('the tip is below the end');
      }
      if (wrong.length) bad.push(`history ${done}, hand-over ${x.h}: ${wrong.join('; ')}\n      ${x.story.join('\n      ')}`);
    } catch (e) {
      bad.push(`history ${done}, hand-over ${x.h}: THROWS ${(e as Error).message.split('\n')[0]}\n      ${x.story.join('\n      ')}`);
    } finally { rmSync(r, { recursive: true, force: true }); }
  }
  assert((tally.named ?? 0) > 0 && (tally.unnamed ?? 0) > 0 && (tally.exported ?? 0) > 0, 'E-44: the histories hold own commits of both kinds and cases where git cannot tell', show(tally));
  assert(!bad.length, `E-44, R-1, R-3: ${HISTORIES} histories: an answer, each own commit judged, between hand-over and merge`, `${bad.length} bad ${show(tally)}\n    ${bad.slice(0, 2).join('\n    ')}`);
}

/** A letter runs all its parts; each numbered part takes about a minute. */
const parts: Record<string, () => Promise<void>> = {
  A1: partA1, A2: partA2, A3: partA3, A4: partA4, B1: partB1, B2: partB2, B3: partB3, B4: partB4, C1: partC1, C2: partC2, C3: partC3, C4: partC4,
  D1: partD1, D2: partD2, D3: partD3, E1: partE1, F1: partF1, G1: partG1, G2: partG2, G3: partG3, G4: partG4, H1: partH1, H2: partH2, H3: partH3,
  I1: partI1, I2: partI2, I3: partI3, I4: partI4, I5: partI5, I6: partI6,
  J1: partJ1, J2: partJ2, J3: partJ3, J4: partJ4, J5: partJ5, J6: partJ6, K1: partK1, L1: partL1, L2: partL2, L3: partL3, M1: partM1, M2: partM2, M3: partM3, M4: partM4, M5: partM5, M6: partM6,
  N1: partN1, N2: partN2, N3: partN3, N4: partN4, N5: partN5, N6: partN6,
};
const picked = process.argv[2] ?? '';
const names = Object.keys(parts).filter(n => n.startsWith(picked));
if (!names.length) { console.error(`no part ${picked}; parts: ${Object.keys(parts).join(' ')}`); process.exit(2); }
for (const name of names) {
  const began = Date.now();
  await parts[name]();
  console.error(`part ${name}: ${Math.round((Date.now() - began) / 1000)} s`);
}
console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
