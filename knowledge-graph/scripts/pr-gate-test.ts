#!/usr/bin/env npx tsx
/**
 * The local gate (spec 9.4, tests 14.5 "the check"): S0, lint --complete with slot numbers, S1,
 * B5 at the gate; V1-V3 (task B5); rebind (task B6). Scratch repos from the fixture; no daemon.
 */
import { readFileSync, writeFileSync, unlinkSync } from 'fs';
import { join } from 'path';
import { spawnSync } from 'child_process';
import { makeGoodPacket, withRefs, TSX, CLI, type GoodPacket } from './fixtures/pr-fixture.js';
import { gitc, commitAll } from './fixtures/pr-git.js';
import { readPacket, writePacket, openPacket } from '../src/pr/packet-store.js';
import { runGate, packetHash, ruleS4, overridesInCi } from '../src/pr/gate.js';
import { formatViolation } from '../src/pr/lint.js';
import { diffHash } from '../src/pr/diff-hash.js';
import { readBead } from '../src/pr/bead.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const kgIn = (g: GoodPacket, cwd: string, args: string[]) => {
  const r = spawnSync(TSX, [CLI, ...args], { cwd, env: g.env, encoding: 'utf-8' });
  return { status: r.status, out: r.stdout ?? '', err: r.stderr ?? '' };
};
const gate = (g: GoodPacket, extra: string[] = []) => kgIn(g, g.root, ['pr', 'gate', ...extra]);
const userFileOf = (g: GoodPacket) => join(g.home, '.knowledge-graph', 'knowledge.json');

console.error('\n📋 the check (task B4)');
{
  const g = await makeGoodPacket();
  try {
    let r = gate(g);
    assert(r.status === 0 && r.out.trim() === '', 'a complete packet: exit 0, nothing on stdout', r.out + r.err);
    r = kgIn(g, join(g.root, 'lib'), ['pr', 'gate']);
    assert(r.status === 0, 'run from a subfolder of the project it finds the packet', r.out + r.err);
    const j = JSON.parse(gate(g, ['--json']).out);
    assert(j.exit === 0 && Array.isArray(j.lines) && j.lines.length === 0, '--json gives exit and lines');
    const pd = gate(g, ['--packet-dir', join(g.repo.tmp, 'no-such-handover'), '--base', 'origin/main']);
    assert(pd.status === 1 && pd.out.startsWith('S0 packet: no hand-over'), '--packet-dir on a folder without ci/packet.json: S0, exit 1', pd.out + pd.err);
    assert(gate(g, ['--packet-dir', join(g.repo.tmp, 'x'), '--hook']).status === 2, '--packet-dir with --hook: exit 2');
    unlinkSync(join(g.dir, 'TODO.md'));
    r = gate(g);
    assert(r.status === 1 && /^P1 slot 3 TODO\.md: missing/m.test(r.out) && r.out.includes('| fix: write it with the kg-pr-flow skill, then kg pr lint'), 'one file missing: P1 with the slot number and its fix', r.out);
  } finally { g.cleanup(); }
}
{
  const g = await makeGoodPacket();
  try {
    const f = join(g.kgDir, 'sync', 'chunks', `${g.beadRef}.json`);
    const b = JSON.parse(readFileSync(f, 'utf-8')); b.issue_approval = ''; writeFileSync(f, JSON.stringify(b));
    const r = gate(g);
    assert(r.status === 1 && r.out.includes(`B2 slot 1 bead ${g.beadRef}: not approved | fix: kg pr approve ${g.beadRef}`), 'an unapproved bead: B2 on slot 1 with its fix', r.out);
  } finally { g.cleanup(); }
}
{
  const g = await makeGoodPacket();
  try {
    unlinkSync(join(g.dir, 'EVIDENCE.md'));
    const r = gate(g);
    assert(/^P1 slot 4 EVIDENCE\.md: missing.*\| fix: kg pr evidence run --row <EV id> -- <test command>, then kg pr evidence sync$/m.test(r.out), 'the evidence slot: its own fix line', r.out);
  } finally { g.cleanup(); }
}
{
  const g = await makeGoodPacket();
  try {
    gitc(g.root, 'checkout', '-q', '-b', 'feat/no-packet');
    const r = gate(g);
    assert(r.status === 1 && /^S0 packet: branch feat\/no-packet has no packet \| fix: kg pr new <slug> --bead <ref>$/m.test(r.out), 'no packet: exit 1 with S0 and its fix line', r.out + r.err);
    const p = readPacket(g.dir); p.template.roles_hash = 'sha256:' + '0'.repeat(64); writePacket(g.dir, p);
    assert(gate(g, ['--packet', g.id]).status === 4, 'K2: exit 4');
    writeFileSync(join(g.dir, 'packet.json'), '{ broken');
    assert(gate(g, ['--branch', g.branch]).status === 2, 'an unreadable packet.json: exit 2');
  } finally { g.cleanup(); }
}
{
  const g = await makeGoodPacket();
  try {
    writeFileSync(join(g.root, 'lib', 'extra.dart'), 'void extra() {}\n'); commitAll(g.root, 'no trailer');
    await g.capture(['EV-1', 'EV-3'], ['make', 'gate', 'TEST=test/export_test.dart']); await g.capture(['EV-2', 'EV-4', 'EV-5'], ['make', 'gate']); await g.resync();
    const r = gate(g);
    assert(r.status === 1 && /^B5 commit [0-9a-f]{7,}: no Refs: trailer names upcozm-fix0001/m.test(r.out), 'B5 at the gate (links 11)', r.out);
  } finally { g.cleanup(); }
}

console.error('\n📋 S1 (task B4)');
{
  const h = await makeGoodPacket({ mode: 'hotfix' });
  try {
    let r = gate(h);
    assert(r.status === 0, 'a hotfix packet created on hotfix/* against a target matching hotfix.target_patterns: exit 0', r.out + r.err);
    const p = readPacket(h.dir); p.origin_branch = 'feat/sneaky'; writePacket(h.dir, p);
    r = gate(h);
    assert(r.status === 1 && /^S1 packet: mode is hotfix, but it was created on feat\/sneaky, which matches no hotfix\.branch_patterns/m.test(r.out), 'created on another branch: S1', r.out);
    const q = readPacket(h.dir); q.origin_branch = h.branch; q.origin_target = 'main'; writePacket(h.dir, q);
    r = gate(h);
    assert(r.status === 1 && /^S1 packet: mode is hotfix, but its target at creation origin\/main matches no hotfix\.target_patterns/m.test(r.out), 'created against a target that is not a hotfix target: S1', r.out);
    const back = readPacket(h.dir); back.origin_target = 'env/prod'; writePacket(h.dir, back);
    const ri = await runGate({ root: h.root, sessionId: '', userFile: userFileOf(h), env: {} });
    assert(ri.exitCode === 0 && ri.violations.length === 0, 'runGate in-process: the same result as the command');
  } finally { h.cleanup(); }
}
console.error('\n📋 V1-V3 (task B5)');
{
  const g = await makeGoodPacket({ shared: { gate: { require_validation: true, accepted_status: ['pass'], require_bead_ref: true } } });
  try {
    const vName = `${g.set().set.validation_file}.md`;
    const current = async () => {
      const o = await openPacket({ root: g.root, sessionId: '', userFile: userFileOf(g), env: {} });
      const bead = (await readBead(o.project, o.packet.bead.ref, '')).bead!;
      return { diff: diffHash(g.root, 'origin', o.packet.target).hash, packet: packetHash(o, bead.contentSha256) };
    };
    const writeVerdict = (v: Record<string, unknown>) => {
      writeFileSync(join(g.dir, vName), '# Validation\nanswer\n');
      writeFileSync(join(g.dir, 'verdict.json'), JSON.stringify({ schema: 'kg-pr-verdict/1', mode: 'full', status: 'pass', model_status: 'pass', ...v }, null, 2));
    };
    let r = gate(g);
    assert(r.status === 1 && /^V1 packet: no local validation \| fix: kg pr validate$/m.test(r.out), 'no verdict: V1', r.out);
    const now = await current();
    writeVerdict({ diff_hash: now.diff, packet_hash: now.packet });
    r = gate(g);
    assert(r.status === 0, 'a current verdict with status pass: exit 0', r.out);
    const p = readPacket(g.dir); p.change.url = 'https://gitlab.example/g/p/-/merge_requests/7'; writePacket(g.dir, p);
    await g.resync();
    r = gate(g);
    assert(r.status === 0, 'opening the change (an address in the change line) does not make the verdict stale', r.out);
    writeVerdict({ diff_hash: now.diff, packet_hash: now.packet, status: 'needs_review' });
    r = gate(g);
    assert(r.status === 1 && r.out.includes(`V3 verdict.json: status is needs_review, accepted: pass | fix: answer the findings in ${vName}, then kg pr validate`), 'status needs_review: V3', r.out);
    writeVerdict({ diff_hash: now.diff, packet_hash: now.packet });
    writeFileSync(join(g.root, 'lib', 'extra.dart'), 'void extra() {}\n'); commitAll(g.root, withRefs('later', g.beadRef));
    await g.capture(['EV-1', 'EV-3'], ['make', 'gate', 'TEST=test/export_test.dart']); await g.capture(['EV-2', 'EV-4', 'EV-5'], ['make', 'gate']); await g.resync();
    const later = await current();
    r = gate(g);
    const short = (h: string) => h.replace(/^sha256:/, '').slice(0, 12);
    assert(r.status === 1 && r.out.includes(`V2 verdict.json: made for diff ${short(now.diff)} / packet ${short(now.packet)}, the change is now ${short(later.diff)} / ${short(later.packet)} | fix: kg pr validate`), 'a commit after the verdict: V2 with both hash pairs', r.out);
  } finally { g.cleanup(); }
}
{
  const g = await makeGoodPacket();
  try { assert(gate(g).status === 0, 'require_validation off (default): no V rule runs without a verdict'); } finally { g.cleanup(); }
}
console.error('\n📋 rebind (task B6)');
const HOT = 'upcozm-hot0001';
/** main moves on in another file; fix/login = main + a squash merge of hotfix/login (optionally "resolved by hand"). */
function squashOntoMain(h: GoodPacket, resolvedByHand = false): void {
  gitc(h.root, 'checkout', '-q', 'main');
  writeFileSync(join(h.root, 'README.md'), 'scratch\nmain moved on\n'); commitAll(h.root, 'main moves'); gitc(h.root, 'push', '-q', 'origin', 'main');
  gitc(h.root, 'checkout', '-q', '-b', 'fix/login');
  gitc(h.root, 'merge', '-q', '--squash', 'hotfix/login');
  if (resolvedByHand) writeFileSync(join(h.root, 'lib', 'export.dart'), 'void exportInvoices() { /* max 500, resolved by hand */ }\n');
  commitAll(h.root, withRefs('fix: login', HOT));
}
{
  const h = await makeGoodPacket({ mode: 'hotfix' });
  try {
    squashOntoMain(h);
    const runsBefore = readPacket(h.dir).origin_diff_hashes.length;
    let r = kgIn(h, h.root, ['pr', 'rebind', '--branch', 'fix/login', '--target', 'main']);
    const p = readPacket(h.dir);
    assert(r.status === 0 && p.mode === 'hotfix' && p.branch === 'fix/login' && p.target === 'main' && p.origin_branch === 'hotfix/login' && p.origin_target === 'env/prod', 'a clean squash merge: hotfix mode kept; only branch and target change', r.out + r.err);
    assert(p.rebinds.length === 1 && p.rebinds[0].from === 'hotfix/login' && p.rebinds[0].to === 'fix/login' && p.rebinds[0].matched === true, 'rebinds records from, to and matched');
    assert(r.out.includes('next: kg pr evidence sync'), 'it names the next step');
    kgIn(h, h.root, ['pr', 'evidence', 'sync']);
    r = gate(h);
    assert(r.status === 0 && readPacket(h.dir).origin_diff_hashes.length === runsBefore, 'the gate passes on the new branch with no new run', r.out + r.err);
    writeFileSync(join(h.root, 'lib', 'more.dart'), 'void more() {}\n'); commitAll(h.root, withRefs('more', HOT));
    r = gate(h);
    assert(r.status === 1 && /^S1 packet: mode is hotfix on fix\/login, whose diff [0-9a-f]{12} was never captured on hotfix\/login/m.test(r.out), 'a commit added after the rebind: S1', r.out);
  } finally { h.cleanup(); }
}
{
  const h = await makeGoodPacket({ mode: 'hotfix' });
  try {
    squashOntoMain(h, true);
    let r = kgIn(h, h.root, ['pr', 'rebind', '--branch', 'fix/login', '--target', 'main']);
    assert(r.status === 1 && /S1 packet: mode is hotfix, and the diff [0-9a-f]{12} of fix\/login was never captured on hotfix\/login \| fix: kg pr rebind --branch fix\/login --full, or --bypass "<reason>"/.test(r.out), 'after a merge resolved by hand: refused, exit 1', r.out + r.err);
    assert(readPacket(h.dir).branch === 'hotfix/login', 'a refused rebind changes nothing');
    r = kgIn(h, h.root, ['pr', 'rebind', '--branch', 'fix/login', '--target', 'main', '--bypass', 'squash merge conflicted']);
    const p = readPacket(h.dir);
    const b = p.gate_bypass.at(-1);
    assert(r.status === 0 && p.mode === 'hotfix' && b?.kind === 'rebind' && b.reason === 'squash merge conflicted' && b.diff_hash.startsWith('sha256:'), '--bypass keeps hotfix mode and records a bypass of kind rebind', r.out + r.err);
    assert(p.rebinds.at(-1)?.matched === false, 'the rebind is recorded as not matched');
    kgIn(h, h.root, ['pr', 'evidence', 'sync']);
    r = gate(h);
    assert(!/^S1 /m.test(r.out), 'S1 accepts the content of a recorded rebind bypass', r.out);
  } finally { h.cleanup(); }
}
{
  const h = await makeGoodPacket({ mode: 'hotfix' });
  try {
    squashOntoMain(h, true);
    const r = kgIn(h, h.root, ['pr', 'rebind', '--branch', 'fix/login', '--target', 'main', '--full']);
    const p = readPacket(h.dir);
    assert(r.status === 0 && p.mode === 'full' && p.template.files.length === 4 && p.template.files.includes('OUTPUT'), '--full switches to full mode and its files', r.out + r.err);
    const gr = gate(h);
    assert(gr.status === 1 && gr.out.includes(`B2 slot 1 bead ${HOT}: not approved`), 'with --full the packet needs an approved bead', gr.out);
    assert(kgIn(h, h.root, ['pr', 'rebind', '--branch', 'x', '--full', '--bypass', 'r']).status === 2, '--full and --bypass together: usage error');
  } finally { h.cleanup(); }
}
{
  const h = await makeGoodPacket({ mode: 'hotfix' });
  try {
    gitc(h.root, 'checkout', '-q', '-b', 'feat/big', 'main');
    writeFileSync(join(h.root, 'lib', 'feature.dart'), 'void feature() {}\n'); commitAll(h.root, withRefs('a whole feature', HOT));
    const r = kgIn(h, h.root, ['pr', 'rebind', '--branch', 'feat/big', '--target', 'main']);
    assert(r.status === 1 && readPacket(h.dir).branch === 'hotfix/login', 'a throwaway hotfix packet onto a feature branch: refused', r.out + r.err);
  } finally { h.cleanup(); }
}
{
  const g = await makeGoodPacket();
  try {
    const { mkdirSync } = await import('fs');
    const other = { ...readPacket(g.dir), id: 'other', branch: 'feat/other' };
    mkdirSync(join(g.kgDir, 'state', 'pr', 'other'), { recursive: true });
    writePacket(join(g.kgDir, 'state', 'pr', 'other'), other);
    gitc(g.root, 'branch', 'feat/other');
    const r = kgIn(g, g.root, ['pr', 'rebind', '--branch', 'feat/other', '--packet', g.id]);
    assert(r.status === 2 && /already has packet other/.test(r.err + r.out), 'rebind to a branch that has a packet: refused', r.out + r.err);
  } finally { g.cleanup(); }
}

console.error('\n📋 S4 and the CI reading of verdict overrides (sub-project 6, task B2)');
{
  const P = (kinds: string[]) => ({ gate_bypass: kinds.map((kind, i) => ({ at: `2026-12-0${i + 1}T10:00:00Z`, kind, reason: `r${i}`, command: 'x', diff_hash: '' })) });
  let s = ruleS4(P([]));
  assert(s.violations.length === 0 && s.info.length === 0, 'S4: no bypass, nothing');
  s = ruleS4(P(['hook']));
  assert(s.violations.length === 0 && s.info[0] === 'info: S4 packet.json: the hook was bypassed on 2026-12-01 ("r0"); the full gate above judged the change', 'S4: a hook bypass is an info line', s.info.join(' / '));
  s = ruleS4(P(['hook', 'rebind']));
  assert(s.violations.length === 1 && formatViolation(s.violations[0]) === 'S4 packet.json: hotfix mode was kept by a bypass on 2026-12-02 ("r1") | fix: none in CI; rebind with --full and capture again, or the project decides whether such a change may merge', 'S4: a rebind bypass fails with the spec line', s.violations.map(formatViolation).join(' / '));
  let o = overridesInCi([{ key: 'pr.runners.claude', layer: 'local' }]);
  assert(o.violations.length === 1 && o.violations[0].rule === 'V3' && o.violations[0].file === 'verdict.json' && o.info.length === 0, 'V3 in CI: a local runner fails');
  o = overridesInCi([{ key: 'pr.steps.validate.runner', layer: 'flag' }]);
  assert(o.violations.length === 1 && o.violations[0].reason.includes('flag'), 'V3 in CI: a --runner flag fails');
  o = overridesInCi([{ key: 'agents.launchers.claude', layer: 'user' }]);
  assert(o.violations.length === 0 && o.info.length === 1 && o.info[0].startsWith('info: V3 verdict.json: launcher agents.launchers.claude'), 'V3 in CI: a launcher is an info line only', o.info.join(' / '));
}

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
