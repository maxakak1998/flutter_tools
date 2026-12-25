#!/usr/bin/env npx tsx
/**
 * The local gate (spec 9.4, tests 14.5 "the check"): S0, lint --complete with slot numbers, S1,
 * B5 at the gate; V1-V3 (task B5); rebind (task B6). Scratch repos from the fixture; no daemon.
 */
import { readFileSync, writeFileSync, unlinkSync, symlinkSync } from 'fs';
import { join } from 'path';
import { spawnSync } from 'child_process';
import { mkdtempSync, realpathSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { attachFile } from '../src/pr/evidence.js';
import { makeGoodPacketCopy, withRefs, TSX, CLI, type GoodPacket } from './fixtures/pr-fixture.js';
import { gitc, commitAll } from './fixtures/pr-git.js';
import { writeCurrentVerdict } from './fixtures/pr-fixture.js';
import { readPacket, writePacket, openPacket } from '../src/pr/packet-store.js';
import { runGate, packetHash } from '../src/pr/gate.js';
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
/** `kg change gate` starts the validator on a V1 or V2 alone (knowle-u1n678b): with no claude on PATH it refuses and judges again. */
function noClaude(g: GoodPacket): void {
  symlinkSync(process.execPath, join(g.repo.tmp, 'node'));
  g.env.PATH = `${g.repo.tmp}:/usr/bin:/bin`;
}

console.error('\n📋 the check (task B4)');
{
  const g = await makeGoodPacketCopy();
  try {
    let r = gate(g);
    assert(r.status === 0 && r.out.trim() === '', 'a complete packet: exit 0, nothing on stdout', r.out + r.err);
    r = kgIn(g, join(g.root, 'lib'), ['pr', 'gate']);
    assert(r.status === 0, 'run from a subfolder of the project it finds the packet', r.out + r.err);
    const j = JSON.parse(gate(g, ['--json']).out);
    assert(j.exit === 0 && Array.isArray(j.lines) && j.lines.length === 0, '--json gives exit and lines');
    unlinkSync(join(g.dir, 'TODO.md'));
    r = gate(g);
    assert(r.status === 1 && /^P1 slot 3 TODO\.md: missing/m.test(r.out) && r.out.includes('| fix: write it with the kg-work skill, then kg change lint'), 'one file missing: P1 with the slot number and its fix', r.out);
  } finally { g.cleanup(); }
}
{
  const g = await makeGoodPacketCopy();
  try {
    unlinkSync(join(g.dir, 'EVIDENCE.md'));
    const r = gate(g);
    assert(/^P1 slot 4 EVIDENCE\.md: missing.*\| fix: kg change evidence run --row <EV id> -- <test command>, then kg change evidence sync$/m.test(r.out), 'the evidence slot: its own fix line', r.out);
  } finally { g.cleanup(); }
}
{
  const g = await makeGoodPacketCopy();
  try {
    gitc(g.root, 'checkout', '-q', '-b', 'feat/no-packet');
    const r = gate(g);
    assert(r.status === 1 && /^S0 packet: branch feat\/no-packet has no packet \| fix: kg change new <slug> --bead <ref>$/m.test(r.out), 'no packet: exit 1 with S0 and its fix line', r.out + r.err);
    const p = readPacket(g.dir); p.template.roles_hash = 'sha256:' + '0'.repeat(64); writePacket(g.dir, p);
    assert(gate(g, ['--packet', g.id]).status === 4, 'K2: exit 4');
    writeFileSync(join(g.dir, 'packet.json'), '{ broken');
    assert(gate(g, ['--branch', g.branch]).status === 2, 'an unreadable packet.json: exit 2');
  } finally { g.cleanup(); }
}
{
  const g = await makeGoodPacketCopy();
  try {
    writeFileSync(join(g.root, 'lib', 'extra.dart'), 'void extra() {}\n'); commitAll(g.root, 'no trailer');
    await g.capture(['EV-1', 'EV-3'], ['make', 'gate', 'TEST=test/export_test.dart']); await g.capture(['EV-2', 'EV-4', 'EV-5'], ['make', 'gate']); await g.resync();
    const r = gate(g);
    assert(r.status === 1 && /^B5 commit [0-9a-f]{7,}: no Refs: trailer names upcozm-fix0001/m.test(r.out), 'B5 at the gate (links 11)', r.out);
  } finally { g.cleanup(); }
}

console.error('\n📋 V1-V3 (task B5)');
{
  const g = await makeGoodPacketCopy({ shared: { code_validator: { required: true }, gate: { accepted_status: ['pass'], require_bead_ref: true } } });
  try {
    noClaude(g);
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
    assert(r.status === 1 && /^V1 packet: no local validation \| fix: kg change gate \(it starts the code validator once nothing else is missing\)$/m.test(r.out) && r.out.includes('launcher "claude" for claude is not on PATH'), 'no verdict: V1; without claude the start is refused', r.out);
    const now = await current();
    writeVerdict({ diff_hash: now.diff, packet_hash: now.packet });
    r = gate(g);
    assert(r.status === 0, 'a current verdict with status pass: exit 0', r.out);
    const p = readPacket(g.dir); p.change.url = 'https://gitlab.example/g/p/-/merge_requests/7'; writePacket(g.dir, p);
    await g.resync();
    r = gate(g);
    assert(r.status === 0, 'opening the change (an address in the change line) does not make the verdict stale', r.out);
    writeVerdict({ diff_hash: now.diff, packet_hash: now.packet });
    writeFileSync(join(g.dir, 'verdict.json'), '{"schema": "kg-pr-verdict/1", "status": "pa'); // two writes at one instant can leave half a file (R-13)
    r = gate(g);
    assert(r.status === 1 && /^V1 verdict\.json: does not parse/m.test(r.out), 'a verdict.json that does not parse is V1, never passed (R-13)', r.out);
    writeVerdict({ diff_hash: now.diff, packet_hash: now.packet, status: 'needs_review' });
    r = gate(g);
    assert(r.status === 1 && r.out.includes(`V3 verdict.json: status is needs_review, accepted: pass | fix: answer the findings in ${vName}, then kg change validate`), 'status needs_review: V3', r.out);
    writeVerdict({ diff_hash: now.diff, packet_hash: now.packet });
    writeFileSync(join(g.root, 'lib', 'extra.dart'), 'void extra() {}\n'); commitAll(g.root, withRefs('later', g.beadRef));
    await g.capture(['EV-1', 'EV-3'], ['make', 'gate', 'TEST=test/export_test.dart']); await g.capture(['EV-2', 'EV-4', 'EV-5'], ['make', 'gate']); await g.resync();
    const later = await current();
    r = gate(g);
    const short = (h: string) => h.replace(/^sha256:/, '').slice(0, 12);
    assert(r.status === 1 && r.out.includes(`V2 verdict.json: made for diff ${short(now.diff)} / packet ${short(now.packet)}, the change is now ${short(later.diff)} / ${short(later.packet)} | fix: kg change gate (it starts the code validator once nothing else is missing)`), 'a commit after the verdict: V2 with both hash pairs', r.out);
  } finally { g.cleanup(); }
}
{
  const g = await makeGoodPacketCopy();
  try { assert(gate(g).status === 0, 'code_validator.required off (default): no V rule runs without a verdict'); } finally { g.cleanup(); }
}
console.error('\n📋 rebind (task B6)');
{
  // rebind only renames a branch: no mode, no bypass (decision 311b346c)
  const g = await makeGoodPacketCopy();
  try {
    gitc(g.root, 'checkout', '-q', '-b', 'feat/renamed');
    let r = kgIn(g, g.root, ['pr', 'rebind', '--branch', 'feat/renamed']);
    const p = readPacket(g.dir);
    assert(r.status === 0 && p.mode === 'full' && p.branch === 'feat/renamed' && p.target === 'main' && p.rebinds.length === 1 && p.rebinds[0].from === 'feat/bulk-export' && p.rebinds[0].matched === true, 'rebind moves the branch and records it', r.out + r.err);
    assert(p.gate_bypass.length === 0, 'and records no bypass');
    assert(r.out.includes('next: kg change evidence sync'), 'it names the next step');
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
  const g = await makeGoodPacketCopy();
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
    assert(t.status === 2 && (t.err + t.out).includes('kg change rebind: main is the target branch | fix: git switch -c <type>/<slug> first, then kg change rebind --branch <that branch>'), 'D2: rebind --branch <target> is refused', t.out + t.err);
    assert(readPacket(g.dir).branch === 'feat/bulk-export', 'D2: the refused rebind leaves the packet alone');
    const t2 = kgIn(g, g.root, ['pr', 'rebind', '--branch', 'release', '--target', 'release', '--packet', g.id]);
    assert(t2.status === 2 && (t2.err + t2.out).includes('release is the target branch'), 'D2: rebind --branch X --target X is refused (the given target)', t2.out + t2.err);
  } finally { g.cleanup(); }
}

console.error('\n📋 a linked worktree (worktree-shared KG: the packet is the main checkout\'s, git questions are the worktree\'s)');
{
  const g = await makeGoodPacketCopy();
  try {
    const { existsSync } = await import('fs');
    const wt = join(g.home, 'wt-gate');
    gitc(g.root, 'worktree', 'add', '-q', '-b', 'feat/wt-gate', wt, 'main');
    if (!existsSync(join(wt, '.knowledge-graph', 'config.json'))) assert(false, 'the fixture tracks .knowledge-graph/config.json (needed for a worktree test)');
    else {
      writeFileSync(join(wt, 'lib', 'wtonly.dart'), 'void wtOnly() {}\n'); commitAll(wt, withRefs('wt only', g.beadRef));
      const p = readPacket(g.dir); p.branch = 'feat/wt-gate'; writePacket(g.dir, p);
      const inWt = kgIn(g, wt, ['pr', 'gate']);
      assert(!/^S0 /m.test(inWt.out) && !(inWt.out + inWt.err).includes('has no packet'), 'worktree: the packet of the worktree branch is found in the main checkout', inWt.out + inWt.err);
      const inMain = kgIn(g, g.root, ['pr', 'gate']);
      assert(/^S0 packet: branch .* has no packet/m.test(inMain.out), 'main: its own branch has no packet now (the branch question is per checkout)', inMain.out + inMain.err);
      const hWt = kgIn(g, wt, ['pr', 'diff-hash']);
      const hMain = kgIn(g, g.root, ['pr', 'diff-hash']);
      assert(hWt.out.trim().length > 0 && hWt.out !== hMain.out && /head [0-9a-f]+/.test(hWt.err), 'worktree: the diff hash is the worktree branch\'s, not the main checkout\'s', JSON.stringify([hWt, hMain]).slice(0, 400));
      assert(spawnSync('git', ['status', '--porcelain', '--', '.knowledge-graph'], { cwd: wt, encoding: 'utf-8' }).stdout.trim() === '', 'worktree: git status lists no .knowledge-graph path');
    }
    gitc(g.root, 'worktree', 'remove', '--force', wt);
  } finally { g.cleanup(); }
}

console.error('\n📋 X6 and A2 stop the gate (knowle-og86vs4, R-1, R-2)');
{
  const g = await makeGoodPacketCopy();
  const d = realpathSync(mkdtempSync(join(tmpdir(), 'kg-gate-x6-')));
  try {
    writeFileSync(join(d, 'run.log'), 'password=hunter2\n');
    const rec = attachFile({ root: g.root, packetDir: g.dir, packet: readPacket(g.dir), remote: 'origin', rows: ['EV-1'], source: join(d, 'run.log'), steps: 'Read the log', by: 'test' });
    await g.resync();
    const name = (rec.file_name ?? '').replace(/^evidence\//, '');
    let r = gate(g);
    assert(r.status === 1 && new RegExp(`^X6 .*${name.replace(/\./g, '\\.')}`, 'm').test(r.out), 'a secret-looking proof file: the gate stops with X6', r.out + r.err);
    writeFileSync(join(g.dir, 'TODO.md'), readFileSync(join(g.dir, 'TODO.md'), 'utf-8').replace(/(## Problems\n)[\s\S]*$/, `$1- [PB-1] ${name}: masked test value\n`));
    r = gate(g);
    assert(r.status === 0, 'with the waiver line the gate passes', r.out + r.err);
    writeFileSync(join(g.dir, 'ACCOUNT.md'), readFileSync(join(g.dir, 'ACCOUNT.md'), 'utf-8').replace('## Checks and reviews\n', '## Checks and reviews\n- Risk (flagged by the builder): calls are skipped\n'));
    r = gate(g);
    assert(r.status === 1 && /^A2 ACCOUNT\.md:\d+: /m.test(r.out), 'a "Risk" line outside ## Risks: the gate stops with A2', r.out + r.err);
  } finally { g.cleanup(); rmSync(d, { recursive: true, force: true }); }
}

// knowle-qmv1pu3 R-8: modules.md is part of the review stamp; the gate fails on J1
console.error('\n📋 the review stamp holds modules.md (R-8)');
{
  const g = await makeGoodPacketCopy();
  try {
    noClaude(g);
    const hashNow = async (): Promise<string> => {
      const o = await openPacket({ root: g.root, packetId: g.id, sessionId: '', userFile: userFileOf(g), env: {} });
      return packetHash(o, (await readBead(o.project, g.beadRef, '')).bead?.contentSha256 ?? null);
    };
    const without = await hashNow();
    assert(without === await hashNow(), 'R-8: packetHash is stable for a packet without modules.md');
    writeFileSync(join(g.dir, 'modules.md'), '| M01 Export | changed | a |\n');
    const withFile = await hashNow();
    assert(withFile !== without, 'R-8: a packet with modules.md hashes differently');
    writeFileSync(join(g.dir, 'modules.md'), '| M01 Export | unchanged | a |\n');
    assert(await hashNow() !== withFile, 'R-8: a verdict edit changes the hash');
    unlinkSync(join(g.dir, 'modules.md'));
    assert(await hashNow() === without, 'R-8: removing modules.md gives back the old hash (a packet without the file hashes as before)');
    // the review stamp reaches the gate: a person review (U2) and a validation (V2) recorded before a verdict edit are stale after it
    const f0 = join(g.kgDir, 'settings.json'); const s0 = JSON.parse(readFileSync(f0, 'utf-8')); s0.modules = { impact: 'on' }; s0.pr.code_validator = { ...(s0.pr.code_validator ?? {}), required: true }; writeFileSync(f0, JSON.stringify(s0, null, 2));
    const row = (reason: string): string => `# Module impact\n\n| Module | Verdict | Reason |\n| --- | --- | --- |\n| M01 Export | unchanged | ${reason} |\n`;
    writeFileSync(join(g.dir, 'modules.md'), row('the export rules still hold'));
    await writeCurrentVerdict(g, {});
    let rg = gate(g);
    assert(rg.status === 0, 'R-8: with a current record and a current validation the gate passes', rg.out + rg.err);
    writeFileSync(join(g.dir, 'modules.md'), row('the export rules and limits still hold'));
    rg = gate(g);
    assert(rg.status === 1 && /^V2 verdict\.json: /m.test(rg.out) && !/^J/m.test(rg.out), 'R-8: a validation recorded before a verdict edit fails its packet-hash rule (V2)', rg.out + rg.err);
    await writeCurrentVerdict(g, {});
    const o2 = await openPacket({ root: g.root, packetId: g.id, sessionId: '', userFile: userFileOf(g), env: {} });
    const sha2 = (await readBead(o2.project, g.beadRef, '')).bead?.contentSha256 ?? null;
    const pk = readPacket(g.dir);
    pk.urgent = { words: 'urgent: test', at: new Date().toISOString(), sha256: 'a'.repeat(64) };
    pk.review = { words: 'ok, merge it', at: new Date().toISOString(), sha256: 'b'.repeat(64), packet_hash: packetHash(o2, sha2), diff_hash: diffHash(g.root, 'origin', g.target).hash };
    writePacket(g.dir, pk);
    rg = gate(g);
    assert(rg.status === 0, 'R-8: an urgent packet with a current review passes (urgent packets get the same J rules)', rg.out + rg.err);
    writeFileSync(join(g.dir, 'modules.md'), row('the export rules, limits and contract still hold'));
    rg = gate(g);
    assert(rg.status === 1 && /^U2 packet: /m.test(rg.out), 'R-8: a person review recorded before a verdict edit is stale (U2)', rg.out + rg.err);
    unlinkSync(join(g.dir, 'modules.md'));
    rg = gate(g);
    assert(/^J1 modules\.md M01: /m.test(rg.out), 'BR-12: an urgent packet with no verdict gets J1 at the gate', rg.out + rg.err);
    unlinkSync(join(g.dir, 'verdict.json'));
    const pk2 = readPacket(g.dir); delete pk2.urgent; delete pk2.review; writePacket(g.dir, pk2);
    // the gate fails on J1 once the switch is on
    const f = join(g.kgDir, 'settings.json'); const s = JSON.parse(readFileSync(f, 'utf-8')); s.modules = { impact: 'on' }; writeFileSync(f, JSON.stringify(s, null, 2));
    const r = gate(g);
    assert(r.status === 1 && /^J1 modules\.md M01: /m.test(r.out), 'R-4: the gate stops with J1 when a touched module has no verdict', r.out + r.err);
  } finally { g.cleanup(); }
}

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
