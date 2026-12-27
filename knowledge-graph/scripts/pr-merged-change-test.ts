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
 *   Part I: a branch continued in another copy that pulled the hand-over in, CI proofs in the main folder, another branch's folder (E-35 to E-38).
 * Usage: npx tsx scripts/pr-merged-change-test.ts [A|B|C|D|E|F|G|H|I][n]  (a letter runs all its parts, B2 one part)
 */
import { existsSync, readFileSync, writeFileSync } from 'fs';
import { delimiter, join } from 'path';
import { fileURLToPath } from 'url';
import { copyGoodPacket, epicDescription, fakeReviews, FIX_TITLE, makeGoodPacketCopy, withRefs, type GoodPacket, type GoodOptions } from './fixtures/pr-fixture.js';
import { commitAll, gitc } from './fixtures/pr-git.js';
import { answer } from './fixtures/validation-answer.js';
import { writeExe } from './fixtures/exe.js';
import { runGate, packetHash } from '../src/pr/gate.js';
import { runExport } from '../src/pr/export.js';
import { runValidate } from '../src/pr/validate.js';
import { fullTemplateCheck, runLint } from '../src/pr/lint.js';
import { rerunEvidence } from '../src/pr/rerun.js';
import { validatorStart } from '../src/pr/commands/checks.js';
import { openPacket, readPacket } from '../src/pr/packet-store.js';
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
const FEATURE = fn('void one() {', '  feature();\n');
const RENAMED = fn('void one(int renamed) {', '  feature();\n');

interface SceneOptions {
  /** Runs before the proofs, the code check and the hand-over, on the packet's branch. */
  before?: (g: GoodPacket) => void;
  /** Runs after the hand-over and before the records are read. */
  after?: (g: GoodPacket) => void;
}

/** The helpers of a case around one packet: the fake runner lies in the packet's own temporary folder. */
function around(g: GoodPacket): Scene {
  const userFile = join(g.home, '.knowledge-graph', 'knowledge.json');
  const bin = join(g.repo.tmp, 'bin');
  const log = join(g.repo.tmp, 'fake.log');
  const answers = join(g.repo.tmp, 'answers.json');
  writeExe(join(bin, 'claude'), `#!/bin/sh\n[ "$1" = --version ] && exit 0\nexec "${process.execPath}" "${FAKE}" "$@"\n`);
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
  o.before?.(g);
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
  one('docs/testing.md', /pr-merged-change-test/, /\[A\|B\|C\|D\|E\|F\|G\|H\|I\]/);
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
  // the other direction of E-35: a commit that names this bead and does not hold the hand-over is merged into the branch
  await withScene('E-35', async s => {
    gitc(s.g.root, 'checkout', '-q', '-b', 'side', `${s.head}~1`);
    s.commit('lib/x.dart');
    s.back();
    gitc(s.g.root, 'merge', '-q', '--no-ff', '-m', 'take the side branch in', 'side');
    s.merge();
    const c = await s.gate();
    assert(c.rules === 'pass' && s.judged().hash === s.hash && /brought in other lines/.test(s.judged().merged?.why ?? ''), 'E-35, R-3: a line that does not hold the hand-over is not looked at: the exported hash counts', `${show(c)} ${show(s.judged())}`);
    await noStart(s, 'E-35', /brought in other lines/);
  });
  await withScene('E-37', async s => {
    writeFileSync(join(s.g.root, CTX), fn('void one() {', '  feature2();\n'));
    gitc(s.g.root, 'add', '-A');
    gitc(s.g.root, 'commit', '-q', '--amend', '--no-edit');
    s.merge();
    gitc(s.g.root, 'checkout', '-q', '-b', 'feat/third', 'main');
    unnamed(s, 'lib/u.dart');
    const c = await s.check();
    assert(c.exit === 2 && c.runs === 0 && c.text.includes(s.g.branch) && c.text.includes('feat/third') && c.text.includes('rewritten') && c.text.includes('owner\'s consent'),
      'E-37, R-5: rewritten and merged, a third branch checked out: both branches and the owner\'s consent are named', show(c));
  });
}

async function partI6(): Promise<void> {
  await withScene('E-36', async s => {
    s.commit('lib/own.dart');
    await s.prove();
    const own = gitc(s.g.root, 'rev-parse', 'HEAD');
    await ciProof(s, own);
    s.merge();
    const c = await s.check(s.g.root, { base: s.start });
    assert(c.exit === 0 && c.runs > 0, 'E-36, R-5, R-7: with --base the code check counts the CI proof of the end commit, as the packet check does', show(c));
  }, ciRow);
}

/** A letter runs all its parts; each numbered part takes about a minute. */
const parts: Record<string, () => Promise<void>> = {
  A1: partA1, A2: partA2, A3: partA3, A4: partA4, B1: partB1, B2: partB2, B3: partB3, B4: partB4, C1: partC1, C2: partC2, C3: partC3, C4: partC4,
  D1: partD1, D2: partD2, D3: partD3, E1: partE1, F1: partF1, G1: partG1, G2: partG2, G3: partG3, G4: partG4, H1: partH1, H2: partH2, H3: partH3,
  I1: partI1, I2: partI2, I3: partI3, I4: partI4, I5: partI5, I6: partI6,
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
