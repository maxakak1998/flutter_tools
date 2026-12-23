#!/usr/bin/env npx tsx
/**
 * Epic knowle-e4ud9au: after a branch is merged, the commands that measure the change use the handed-over hash, as the lint does.
 *   Part A: a handed-over branch merged with a merge commit, checked out on the branch and on main (E-1 to E-5).
 *   Part B: a squash merge, an unmerged branch, a merge with no hand-over keep the plain hash (E-6).
 *   Part C: every call of diffHash / diffHashAsync in src/ is marked or goes through packetDiffHash (E-8).
 *   Part D: the docs name the shared function and the marker (E-10).
 * Usage: npx tsx scripts/pr-sync-after-merge-test.ts [A|B|C|D]
 */
import { join } from 'path';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'fs';
import { makeGoodPacket, writeCurrentVerdict, type GoodPacket } from './fixtures/pr-fixture.js';
import { gitc } from './fixtures/pr-git.js';
import { hasRule, lacksRule } from './fixtures/rule-id.js';
import { diffHash } from '../src/pr/diff-hash.js';
import { loadLedger, recordManual } from '../src/pr/evidence.js';
import { openPacket, readPacket, writePacket } from '../src/pr/packet-store.js';
import { packetSubject } from '../src/approvals/subject.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const REPO = new URL('..', import.meta.url).pathname;
const handOver = (g: GoodPacket, hash: string): void => {
  const p = readPacket(g.dir);
  p.handed_over = { head: gitc(g.root, 'rev-parse', g.branch).trim(), at: '2026-12-16T00:00:00Z', diff_hash: hash, packet_hash: 'sha256:x', draft: false, ready: { at: '', diff_hash: '', packet_hash: '' } };
  writePacket(g.dir, p);
};
/** A gate skip recorded after the hand-over. */
const skipAfter = (g: GoodPacket, hash: string): void => {
  const p = readPacket(g.dir);
  p.gate_bypass.push({ at: '2026-12-16T01:00:00Z', kind: 'hook', reason: 'test skip', command: 'git push', diff_hash: hash });
  writePacket(g.dir, p);
};
const evidenceText = (g: GoodPacket): string => readFileSync(join(g.dir, 'EVIDENCE.md'), 'utf-8');
/** Runs `kg pr <args>` for the packet by id: on main the branch name does not find it. */
const kgp = (g: GoodPacket, args: string[]) => { const i = args.indexOf('--'); return g.kg(i < 0 ? ['pr', ...args, '--packet', g.id] : ['pr', ...args.slice(0, i), '--packet', g.id, ...args.slice(i)]); };
const lint = (g: GoodPacket): string => { const r = kgp(g, ['lint', '--complete']); return `${r.out}\n${r.errOut}`; };
/** The hand-over approval subject as it stands now (R-4). */
async function handoverHashNow(g: GoodPacket): Promise<string> {
  const o = await openPacket({ root: g.root, packetId: g.id, sessionId: '', userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {}, parse: true });
  return (await packetSubject(o, 'handover', ''))?.subject.hash ?? '';
}
const bare = (hash: string): string => hash.replace(/^sha256:/, '');

/** A packet handed over at the plain hash, a gate skip after it, the branch merged with a merge commit; the branch or main checked out. */
async function mergedPacket(on: 'branch' | 'main'): Promise<{ g: GoodPacket; handed: string; subject: string }> {
  const g = await makeGoodPacket();
  // the fixture ticks by hand; tick each task through the command, so the packet holds the tick records `status --resume` checks
  const todo = join(g.dir, 'TODO.md');
  writeFileSync(todo, readFileSync(todo, 'utf-8').replace(/- \[x\] \[T-/g, '- [ ] [T-'));
  for (const tid of ['T-1.1', 'T-1.2', 'T-2.1', 'T-2.2', 'T-3.1', 'T-3.2', 'T-4.1']) {
    const t = kgp(g, ['tick', tid]);
    if (t.status !== 0) throw new Error(`fixture: tick ${tid} failed: ${t.out}${t.errOut}`);
  }
  const handed = diffHash(g.root, 'origin', 'main').hash;
  handOver(g, handed);
  skipAfter(g, handed);
  const subject = await handoverHashNow(g);
  gitc(g.root, 'checkout', '-q', 'main');
  gitc(g.root, 'merge', '-q', '--no-ff', '-m', 'Merge pull request', g.branch);
  if (on === 'branch') gitc(g.root, 'checkout', '-q', g.branch);
  return { g, handed, subject };
}

async function mergedCases(on: 'branch' | 'main'): Promise<void> {
  const tag = on === 'branch' ? '' : ' (from main)';
  const { g, handed, subject } = await mergedPacket(on);
  try {
    const before = lint(g);
    assert(!before.includes('bypass lines differ'), `BR-4${tag}: a skip recorded in packet.json after the hand-over gives no bypass-lines line`, before);
    assert(await handoverHashNow(g) === subject, `E-7${tag}: the hand-over approval subject equals the one computed before the merge`);
    // before any sync: the proofs were made at the handed-over hash, so no command may find them out of date
    const n0 = loadLedger(g.dir).records.length;
    const rerun = kgp(g, ['evidence', 'rerun']);
    assert(rerun.status === 0 && !/^rerun /m.test(rerun.out) && loadLedger(g.dir).records.length === n0, `E-3${tag}: rerun re-runs nothing and exits 0`, `${rerun.status} ${rerun.out}${rerun.errOut}`);
    const resume = kgp(g, ['status', '--resume']);
    assert(/every ticked task .* still holds/.test(`${resume.out}${resume.errOut}`) && !/was captured for diff/.test(`${resume.out}${resume.errOut}`), `E-3${tag}: status --resume lists no stale proof`, `${resume.out}${resume.errOut}`);
    const status = kgp(g, ['status']);
    assert(status.status === 0 && !/was captured for diff|stale/i.test(`${status.out}${status.errOut}`), `E-3${tag}: status prints no stale-proof line`, `${status.out}${status.errOut}`);
    assert(await handoverHashNow(g) === subject, `E-7${tag}: a rerun after the merge keeps the base and head printed beside the unchanged diff hash, so the packet hash an approval binds stays`);
    const sync = kgp(g, ['evidence', 'sync']);
    const text = evidenceText(g);
    assert(sync.status === 0 && !text.includes('NOT_PROVEN') && text.includes(`Diff hash: sha256:${bare(handed)}`), `E-1${tag}: sync keeps every proven row and names the handed-over hash`, `${sync.out}${sync.errOut}\n${text.split('\n').filter(l => l.includes('NOT_PROVEN') || l.startsWith('Diff hash')).join('\n')}`);
    assert(await handoverHashNow(g) === subject, `E-7${tag}: a sync after the merge leaves the hand-over approval subject unchanged`);
    const after = lint(g);
    assert(lacksRule(after, 'E1') && lacksRule(after, 'E2') && lacksRule(after, 'E7'), `E-1${tag}: the complete lint has no E1, E2 or E7 after the sync`, after);
    const todo = join(g.dir, 'TODO.md');
    writeFileSync(todo, readFileSync(todo, 'utf-8').replace('- [x] [T-4.1]', '- [ ] [T-4.1]'));
    const tick = kgp(g, ['tick', 'T-4.1']);
    assert(tick.status === 0 && /ticked T-4\.1/.test(tick.out), `E-3${tag}: tick of a task proven at the hand-over hash passes`, `${tick.status} ${tick.out}${tick.errOut}`);
    await writeCurrentVerdict(g, { diff_hash: handed });
    const gate = kgp(g, ['gate']);
    assert(lacksRule(`${gate.out}\n${gate.errOut}`, 'V2') && lacksRule(`${gate.out}\n${gate.errOut}`, 'V3') && lacksRule(`${gate.out}\n${gate.errOut}`, 'E1'), `E-7${tag}: the gate reports no rule the complete lint does not`, `${gate.status} ${gate.out}${gate.errOut}`);
    const n = loadLedger(g.dir).records.length;
    const run = kgp(g, ['evidence', 'run', '--row', 'EV-1', '--', 'true']);
    const capture = join(g.repo.tmp, 'sync-after-merge-capture.log');
    writeFileSync(capture, 'a capture\n');
    const att = kgp(g, ['evidence', 'attach', '--row', 'EV-2', '--steps', 'open the capture', capture]);
    // `evidence manual` needs a terminal, so the function the command calls is used
    recordManual({ root: g.root, packetDir: g.dir, packet: readPacket(g.dir), remote: 'origin', rows: ['EV-3'], steps: 'open it', observed: 'it works', held: true, by: 'Ann Lee' });
    const added = loadLedger(g.dir).records.slice(n);
    assert(run.status === 0 && att.status === 0 && added.length === 3 && added.every(r => r.diff_hash === handed), `E-4${tag}: a new run, attach and manual check store the handed-over hash`, `${run.out}${run.errOut}${att.out}${att.errOut} ${JSON.stringify(added.map(r => r.diff_hash))}`);
  } finally { g.cleanup(); }
}

async function partA(): Promise<void> {
  console.error('\n📋 Part A: a merged, handed-over branch (E-1 to E-4)');
  await mergedCases('branch');
  console.error('\n📋 Part A2: the same from main (E-5)');
  await mergedCases('main');
}

async function partB(): Promise<void> {
  console.error('\n📋 Part B: the plain hash stays (E-6)');
  const plainLine = (g: GoodPacket): string => `Diff hash: ${diffHash(g.root, 'origin', 'main').hash} `;
  {
    const g = await makeGoodPacket();
    try {
      handOver(g, diffHash(g.root, 'origin', 'main').hash);
      gitc(g.root, 'checkout', '-q', 'main');
      gitc(g.root, 'merge', '-q', '--squash', g.branch);
      gitc(g.root, 'commit', '-q', '-m', 'squash');
      gitc(g.root, 'checkout', '-q', g.branch);
      kgp(g, ['evidence', 'sync']);
      assert(evidenceText(g).includes(plainLine(g)), 'E-6: a squash-merged branch syncs at the plain hash');
    } finally { g.cleanup(); }
  }
  {
    const g = await makeGoodPacket();
    try {
      handOver(g, diffHash(g.root, 'origin', 'main').hash);
      kgp(g, ['evidence', 'sync']);
      assert(evidenceText(g).includes(plainLine(g)), 'E-6: a handed-over branch not merged syncs at the plain hash');
    } finally { g.cleanup(); }
  }
  {
    const g = await makeGoodPacket();
    try {
      gitc(g.root, 'checkout', '-q', 'main');
      gitc(g.root, 'merge', '-q', '--no-ff', '-m', 'Merge pull request', g.branch);
      gitc(g.root, 'checkout', '-q', g.branch);
      assert(hasRule(lint(g), 'X0'), 'E-6: a merge with no hand-over is reported X0 as today');
    } finally { g.cleanup(); }
  }
}

/** E-8: every `diffHash(` or `diffHashAsync(` call outside src/pr/diff-hash.ts needs `// plain-diff-hash:` on its line. */
export function unmarkedCalls(file: string, text: string): string[] {
  const out: string[] = [];
  text.split('\n').forEach((line, i) => {
    if (/^\s*import\s/.test(line) || /^\s*(\*|\/\/|\/\*)/.test(line)) return;
    if (/\b(diffHash|diffHashAsync)\(/.test(line) && !line.includes('// plain-diff-hash:')) out.push(`${file}:${i + 1}`);
  });
  return out;
}
function tsFiles(dir: string): string[] {
  return readdirSync(dir).flatMap(n => { const p = join(dir, n); return statSync(p).isDirectory() ? tsFiles(p) : p.endsWith('.ts') ? [p] : []; });
}

function partC(): void {
  console.error('\n📋 Part C: the call sites (E-8)');
  const sample = unmarkedCalls('x.ts', 'const a = 1;\nconst d = diffHash(r, o, t);\nconst e = diffHash(r, o, t); // plain-diff-hash: record only\n');
  assert(sample.length === 1 && sample[0] === 'x.ts:2', 'E-8: the scanner names file and line of an unmarked call', JSON.stringify(sample));
  const found = tsFiles(join(REPO, 'src')).filter(f => !f.endsWith('src/pr/diff-hash.ts')).flatMap(f => unmarkedCalls(f.slice(REPO.length), readFileSync(f, 'utf-8')));
  assert(found.length === 0, 'E-8: every call in src/ is marked or goes through packetDiffHash', found.join(', '));
  // `review --person` and `feedback` need a person record and a runner, so they are checked in the source: each of these files measures the change through packetDiffHash
  const switched = ['src/pr/review.ts', 'src/pr/feedback.ts', 'src/approvals/subject.ts', 'src/pr/gate.ts', 'src/pr/evidence.ts', 'src/pr/rerun.ts', 'src/pr/steps.ts', 'src/pr/lint.ts'].filter(f => !/\bpacketDiffHash\(/.test(readFileSync(join(REPO, f), 'utf-8')));
  assert(switched.length === 0, 'E-7: review, feedback, the approval subject, the gate and the proof commands call packetDiffHash', switched.join(', '));
  assert(!/function afterMerge\b/.test(readFileSync(join(REPO, 'src/pr/lint.ts'), 'utf-8')), 'E-8: src/pr/lint.ts defines no afterMerge');
}

function partD(): void {
  console.error('\n📋 Part D: the docs (E-10)');
  const rules = readFileSync(join(REPO, '.claude/rules/pr-flow.md'), 'utf-8');
  assert(rules.includes('packetDiffHash') && rules.includes('// plain-diff-hash:'), 'E-10: pr-flow.md names packetDiffHash and the marker');
}

const part = process.argv[2];
if (!part || part === 'A') await partA();
if (!part || part === 'B') await partB();
if (!part || part === 'C') partC();
if (!part || part === 'D') partD();
console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
