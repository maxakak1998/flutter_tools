#!/usr/bin/env npx tsx
/** kg pr new and packet lookup (spec 7.1, 4.1, 5.0, 8.5, 13). Scratch repos; no daemon. */
import { existsSync, readFileSync, writeFileSync, mkdirSync, cpSync, rmSync } from 'fs';
import { spawnSync } from 'child_process';
import { join } from 'path';
import { gitc } from './fixtures/pr-git.js';
import { makePrProject, writeBead, makeGoodPacket, TSX, CLI } from './fixtures/pr-fixture.js';
import { findPacket, listPackets, PacketLookupError, packetsDir } from '../src/pr/packet-store.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const fx = makePrProject({ shared: { hotfix: { branch_patterns: ['hotfix/*'], target_patterns: ['origin/env/*'] } } });
try {
  writeBead(fx.kgDir, 'upcozm-aaa0001', 'Bulk export', '# Problem\nSlow.', 4);
  gitc(fx.root, 'checkout', '-q', '-b', 'feat/bulk');

  const nb = fx.kg(['pr', 'new', 'bulk', '--bead', 'upcozm-nope000']);
  assert(nb.status === 1 && nb.out.includes('B1 packet.json: bead upcozm-nope000 not found'), 'an unknown bead is refused with the B1 line', nb.out + nb.errOut);

  const n1 = fx.kg(['pr', 'new', 'bulk', '--bead', 'upcozm-aaa0001', '--scope', 'AC-1,BR-1']);
  assert(n1.status === 0, 'kg pr new exits 0', n1.errOut);
  const dir = join(packetsDir(fx.kgDir), 'bulk');
  const p = JSON.parse(readFileSync(join(dir, 'packet.json'), 'utf-8'));
  assert(p.schema === 'kg-pr-packet/1' && p.id === 'bulk' && p.mode === 'full' && p.title === 'Bulk export', 'packet.json: schema, id, mode, title from the bead');
  assert(p.branch === 'feat/bulk' && p.origin_branch === 'feat/bulk' && p.target === 'main' && p.origin_target === 'main', 'branch and target, origin copies');
  assert(p.bead.ref === 'upcozm-aaa0001' && p.bead.version === 4 && /^[0-9a-f]{64}$/.test(p.bead.content_sha256), 'bead ref, version and content hash recorded');
  assert(p.scope.join() === 'AC-1,BR-1' && p.related.length === 0 && p.claims.length === 0, 'scope from --scope');
  assert(p.template.name === 'company-2026-12' && p.template.files.join() === 'EPIC,OUTPUT,TODO,EVIDENCE' && /^sha256:/.test(p.template.roles_hash), 'template recorded with the mode files and roles hash');
  assert(p.grounding.kg === 'used' && p.grounding.architect_docs.join() === 'docs/architect', 'grounding');
  assert(['OUTPUT.md', 'TODO.md', 'EVIDENCE.md'].every(f => existsSync(join(dir, f))) && !existsSync(join(dir, 'EPIC.md')), 'skeletons for every mode file except the bead');
  assert(readFileSync(join(dir, 'TODO.md'), 'utf-8').startsWith('# TODO: Bulk export'), 'skeleton title from the packet title');

  assert(fx.kg(['pr', 'new', 'bulk2', '--bead', 'upcozm-aaa0001']).status === 2, 'a second packet for the same branch is refused (exit 2)');
  assert(fx.kg(['pr', 'new', 'bulk', '--bead', 'upcozm-aaa0001', '--branch', 'other']).status === 2, 'an existing packet id is refused');
  assert(fx.kg(['pr', 'new', 'Bad Slug', '--bead', 'upcozm-aaa0001', '--branch', 'x']).status === 2, 'a slug that is not lower-case kebab is refused');

  // lookup
  assert(findPacket(fx.kgDir, fx.root, {}).packet.id === 'bulk', 'found by the current branch');
  assert(findPacket(fx.kgDir, fx.root, { id: 'bulk' }).packet.id === 'bulk', 'found by id');
  gitc(fx.root, 'checkout', '-q', '-b', 'feat/none');
  let kind = '';
  try { findPacket(fx.kgDir, fx.root, {}); } catch (e) { kind = e instanceof PacketLookupError ? e.kind : 'other'; }
  assert(kind === 'none', 'a branch without a packet: lookup error kind none');
  cpSync(dir, join(packetsDir(fx.kgDir), 'twin'), { recursive: true });
  const twin = JSON.parse(readFileSync(join(packetsDir(fx.kgDir), 'twin', 'packet.json'), 'utf-8')); twin.id = 'twin';
  writeFileSync(join(packetsDir(fx.kgDir), 'twin', 'packet.json'), JSON.stringify(twin));
  kind = '';
  try { findPacket(fx.kgDir, fx.root, { branch: 'feat/bulk' }); } catch (e) { kind = e instanceof PacketLookupError ? e.kind : 'other'; }
  assert(kind === 'ambiguous', 'two packets claim one branch: ambiguous');
  writeFileSync(join(packetsDir(fx.kgDir), 'twin', 'packet.json'), '{ broken');
  kind = '';
  try { findPacket(fx.kgDir, fx.root, { branch: 'feat/bulk' }); } catch (e) { kind = e instanceof PacketLookupError ? e.kind : 'other'; }
  assert(kind === 'unreadable', 'an unreadable packet.json stops lookup by branch');
  assert(listPackets(fx.kgDir).some(e => e.id === 'twin' && e.error !== null), 'listPackets reports the parse error');

  // hotfix mode
  gitc(fx.root, 'branch', 'env/prod', 'main'); gitc(fx.root, 'push', '-q', 'origin', 'env/prod');
  gitc(fx.root, 'checkout', '-q', '-b', 'hotfix/login', 'env/prod');
  writeBead(fx.kgDir, 'upcozm-hot0001', 'Login crash', 'Crashes on an expired token.');
  const h = fx.kg(['pr', 'new', 'login', '--bead', 'upcozm-hot0001', '--hotfix', '--target', 'env/prod']);
  const hp = JSON.parse(readFileSync(join(packetsDir(fx.kgDir), 'login', 'packet.json'), 'utf-8'));
  assert(h.status === 0 && hp.mode === 'hotfix' && hp.template.files.join() === 'EVIDENCE', 'hotfix branch + matching target: hotfix mode, evidence only', h.errOut);
  assert(existsSync(join(packetsDir(fx.kgDir), 'login', 'EVIDENCE.md')) && !existsSync(join(packetsDir(fx.kgDir), 'login', 'OUTPUT.md')), 'a hotfix packet has the evidence file only');
  gitc(fx.root, 'checkout', '-q', '-b', 'hotfix/x', 'main');
  const hx = fx.kg(['pr', 'new', 'hx', '--bead', 'upcozm-hot0001', '--hotfix']);
  const hxp = JSON.parse(readFileSync(join(packetsDir(fx.kgDir), 'hx', 'packet.json'), 'utf-8'));
  assert(hx.status === 0 && hxp.mode === 'full' && hx.out.includes('origin/main matches no hotfix.target_patterns'), 'hotfix/x against main: a full packet, and the command says why', hx.out);
  // --- C2: kg pr diff-hash, kg pr modules
  rmSync(join(packetsDir(fx.kgDir), 'twin'), { recursive: true, force: true }); // the broken twin above would stop every lookup
  gitc(fx.root, 'checkout', '-q', 'feat/bulk');
  writeFileSync(join(fx.root, 'lib', 'export.dart'), 'void exportInvoices() { /* 500 max */ }\n');
  gitc(fx.root, 'add', '-A'); gitc(fx.root, 'commit', '-q', '-m', 'feature');
  const dh = fx.kg(['pr', 'diff-hash']);
  assert(dh.status === 0 && /^sha256:[0-9a-f]{64}\n$/.test(dh.out) && dh.errOut.includes('base origin/main'), 'diff-hash prints the hash; base and head on stderr', dh.out + dh.errOut);
  const sub = spawnSync(TSX, [CLI, 'pr', 'diff-hash'], { cwd: join(fx.root, 'lib'), env: fx.env, encoding: 'utf-8' });
  assert(sub.stdout === dh.out, 'the same hash from the lib/ subfolder');
  const mods = fx.kg(['pr', 'modules', '--diff', '--json']);
  const mj = JSON.parse(mods.out);
  assert(mods.status === 0 && mj.modules[0]?.id === 'M01' && mj.modules[0].paths.join() === 'lib/export.dart', 'modules --diff maps the changed path to its module', mods.out + mods.errOut);
  const mp = fx.kg(['pr', 'modules', '--paths', 'lib/a.dart', 'README.md']);
  assert(mp.status === 0 && mp.out.includes('M01 Export') && mp.out.includes('docs/architect/M01-export/contract.yaml') && mp.out.includes('unowned: README.md'), 'modules --paths text output', mp.out);
} finally {
  fx.cleanup();
}
// --- C11: kg pr status
{
  const g = await makeGoodPacket();
  try {
    const s = g.kg(['pr', 'status']);
    assert(s.status === 0 && /1 EPIC\s+ok/.test(s.out) && /4 EVIDENCE\s+ok/.test(s.out), 'status: every slot ok for the good packet', s.out + s.errOut);
    writeFileSync(join(g.dir, 'TODO.md'), '');
    const s2 = g.kg(['pr', 'status', '--json']);
    const j = JSON.parse(s2.out);
    assert(j.slots.find((x: { name: string }) => x.name === 'TODO').state === 'missing' && j.packet === 'bulk-export' && j.mode === 'full', 'status --json: an emptied file is missing', s2.out);
    assert(s2.status === 1, 'status exits 1 when a slot has problems');
  } finally { g.cleanup(); }
}

// LOW-5: findPacket rejects an id that is not a slug
{
  const fx2 = makePrProject();
  try {
    let msg = '';
    try { findPacket(fx2.kgDir, fx2.root, { id: '../../x' }); } catch (e) { msg = (e as Error).message; }
    assert(/must be|not a valid|slug/i.test(msg) && !msg.startsWith('no packet'), 'LOW-5: --packet ../../x is refused as a bad id', msg);
  } finally { fx2.cleanup(); }
}

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
