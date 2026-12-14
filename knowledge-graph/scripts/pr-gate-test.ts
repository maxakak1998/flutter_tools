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
    assert(r.status === 1 && /^P1 slot 3 TODO\.md: missing/m.test(r.out) && r.out.includes('| fix: write it with the kg-work skill, then kg pr lint'), 'one file missing: P1 with the slot number and its fix', r.out);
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
{
  // rebind only renames a branch: no mode, no bypass (decision 311b346c)
  const g = await makeGoodPacket();
  try {
    gitc(g.root, 'checkout', '-q', '-b', 'feat/renamed');
    let r = kgIn(g, g.root, ['pr', 'rebind', '--branch', 'feat/renamed']);
    const p = readPacket(g.dir);
    assert(r.status === 0 && p.mode === 'full' && p.branch === 'feat/renamed' && p.target === 'main' && p.rebinds.length === 1 && p.rebinds[0].from === 'feat/bulk-export' && p.rebinds[0].matched === true, 'rebind moves the branch and records it', r.out + r.err);
    assert(p.gate_bypass.length === 0, 'and records no bypass');
    assert(r.out.includes('next: kg pr evidence sync'), 'it names the next step');
    for (const flag of [['--full'], ['--bypass', 'why']]) {
      r = kgIn(g, g.root, ['pr', 'rebind', '--branch', 'feat/renamed', ...flag]);
      assert(r.status === 2, `rebind ${flag[0]} is gone: usage error`, r.out + r.err);
    }
    // --target moves the packet's target; the content is the same, so the gate passes on the new branch
    gitc(g.root, 'branch', 'release', 'main'); gitc(g.root, 'push', '-q', 'origin', 'release');
    r = kgIn(g, g.root, ['pr', 'rebind', '--branch', 'feat/renamed', '--target', 'release']);
    assert(r.status === 0 && readPacket(g.dir).target === 'release', 'rebind --target changes the packet target', r.out + r.err);
    r = kgIn(g, g.root, ['pr', 'evidence', 'sync']);
    r = gate(g);
    assert(r.status === 0, 'rebind, evidence sync, gate: exit 0 on the new branch', r.out + r.err);
    // a commit after the rebind: the next rebind is not matched
    writeFileSync(join(g.root, 'lib', 'more.dart'), 'void more() {}\n'); commitAll(g.root, withRefs('more', g.beadRef));
    gitc(g.root, 'checkout', '-q', '-b', 'feat/renamed2');
    r = kgIn(g, g.root, ['pr', 'rebind', '--branch', 'feat/renamed2']);
    const p2 = readPacket(g.dir);
    assert(r.status === 0 && p2.rebinds.at(-1)?.matched === false, 'a commit before a second rebind: matched false', r.out + r.err);
  } finally { g.cleanup(); }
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
    // D2: a packet never lives on its own target branch
    const t = kgIn(g, g.root, ['pr', 'rebind', '--branch', 'main', '--packet', g.id]);
    assert(t.status === 2 && (t.err + t.out).includes('kg pr rebind: main is the target branch | fix: git switch -c <type>/<slug> first, then kg pr rebind --branch <that branch>'), 'D2: rebind --branch <target> is refused', t.out + t.err);
    assert(readPacket(g.dir).branch === 'feat/bulk-export', 'D2: the refused rebind leaves the packet alone');
    const t2 = kgIn(g, g.root, ['pr', 'rebind', '--branch', 'release', '--target', 'release', '--packet', g.id]);
    assert(t2.status === 2 && (t2.err + t2.out).includes('release is the target branch'), 'D2: rebind --branch X --target X is refused (the given target)', t2.out + t2.err);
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
  assert(s.violations.length === 0 && s.info.length === 1, 'S4: an old rebind bypass is no violation (hotfix mode is gone)', s.violations.map(formatViolation).join(' / '));
  let o = overridesInCi([{ key: 'pr.runners.claude', layer: 'local' }]);
  assert(o.violations.length === 1 && o.violations[0].rule === 'V3' && o.violations[0].file === 'verdict.json' && o.info.length === 0, 'V3 in CI: a local runner fails');
  o = overridesInCi([{ key: 'pr.steps.validate.runner', layer: 'flag' }]);
  assert(o.violations.length === 1 && o.violations[0].reason.includes('flag'), 'V3 in CI: a --runner flag fails');
  o = overridesInCi([{ key: 'agents.launchers.claude', layer: 'user' }]);
  assert(o.violations.length === 0 && o.info.length === 1 && o.info[0].startsWith('info: V3 verdict.json: launcher agents.launchers.claude'), 'V3 in CI: a launcher is an info line only', o.info.join(' / '));
}

console.error('\n📋 the tracked mirror and the hand-over check (U5b M4)');
{
  const g = await makeGoodPacket();
  try {
    const folder = join(g.root, '.knowledge-graph', 'packets', g.id);
    const e = kgIn(g, g.root, ['pr', 'export', '--url', 'https://gitlab.example/g/p/-/merge_requests/7']);
    assert(e.status === 0, 'setup: a ready export', e.out + e.err);
    const dirGate = () => gate(g, ['--packet-dir', folder, '--base', 'origin/main']);
    const first = dirGate();
    assert(first.status === 0, 'gate --packet-dir passes after the export', first.out + first.err);
    const ciBefore = readFileSync(join(folder, 'ci', 'packet.json'), 'utf-8');
    const m = kgIn(g, g.root, ['pr', 'evidence', 'sync']);
    assert(m.status === 0 && dirGate().status === 0, 'and still passes after an identical mirror', m.out + m.err + dirGate().out);
    assert(readFileSync(join(folder, 'ci', 'packet.json'), 'utf-8') === ciBefore, 'the mirror leaves ci/packet.json alone');
    const readyBefore = JSON.stringify(readPacket(g.dir).handed_over.ready);
    const t = kgIn(g, g.root, ['pr', 'tick', 'T-4.1', '--undo']);
    assert(t.status === 0 && JSON.stringify(readPacket(g.dir).handed_over.ready) === readyBefore && JSON.stringify(readPacket(folder).handed_over.ready) === readyBefore, 'after a tick neither packet.json changes handed_over.ready (S5 compares against the last export)', t.out + t.err);
    const after = gate(g);
    assert(!/^S5/m.test(after.out), 'the mirror adds no S5 line (only the unticked task is reported)', after.out);
  } finally { g.cleanup(); }
}

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
