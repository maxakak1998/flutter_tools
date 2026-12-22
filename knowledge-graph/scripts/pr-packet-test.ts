#!/usr/bin/env npx tsx
/** kg pr new and packet lookup (spec 7.1, 4.1, 5.0, 8.5, 13). Scratch repos; no daemon. */
import { existsSync, readFileSync, writeFileSync, mkdirSync, cpSync, rmSync } from 'fs';
import { spawnSync } from 'child_process';
import { join } from 'path';
import { gitc } from './fixtures/pr-git.js';
import { makePrProject, writeBead, makeGoodPacketCopy, epicDescription, FIX_TITLE, TSX, CLI } from './fixtures/pr-fixture.js';
import { shippedTemplatesDir } from '../src/pr/templates.js';
import { sha256Hex } from '../src/pr/diff-hash.js';
import { readBeadFromSync } from '../src/pr/bead.js';
import { parseFile } from '../src/pr/roles-parse.js';
import { epicText } from '../src/pr/render.js';
import { findPacket, listPackets, PacketLookupError, packetsDir, openPacket } from '../src/pr/packet-store.js';
import { hasRule } from './fixtures/rule-id.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const fx = makePrProject();
try {
  writeBead(fx.kgDir, 'upcozm-aaa0001', 'Bulk export', '# Problem\nSlow.', 4);
  gitc(fx.root, 'checkout', '-q', '-b', 'feat/bulk');

  const nb = fx.kg(['pr', 'new', 'bulk', '--bead', 'upcozm-nope000']);
  assert(nb.status === 1 && nb.out.includes('B1 packet.json: bead upcozm-nope000 not found'), 'an unknown bead is refused with the B1 line', nb.out + nb.errOut);

  // D2: a packet never lives on its own target branch (explicit --branch, and the checked-out target branch)
  const onT = fx.kg(['pr', 'new', 'bulk', '--bead', 'upcozm-aaa0001', '--branch', 'main']);
  assert(onT.status === 2 && (onT.errOut + onT.out).includes('kg change new: main is the target branch | fix: git switch -c <type>/<slug> first, then kg change new') && !(onT.errOut + onT.out).includes('kg change new: kg change new'), 'D2: kg change new --branch <target> is refused (exit 2, one fix line)', onT.out + onT.errOut);
  gitc(fx.root, 'checkout', '-q', 'main');
  const onM = fx.kg(['pr', 'new', 'bulk', '--bead', 'upcozm-aaa0001']);
  assert(onM.status === 2 && !existsSync(join(packetsDir(fx.kgDir), 'bulk')), 'D2: kg pr new on the checked-out target branch is refused and writes nothing', onM.out + onM.errOut);
  const onG = fx.kg(['pr', 'new', 'bulk', '--bead', 'upcozm-aaa0001', '--branch', 'feat/own', '--target', 'feat/own']);
  assert(onG.status === 2 && (onG.errOut + onG.out).includes('feat/own is the target branch'), 'D2: kg pr new --branch X --target X is refused (the given target)', onG.out + onG.errOut);
  const onS = fx.kg(['pr', 'new', 'bulk', '--bead', 'upcozm-aaa0001', '--branch', 'main', '--target', 'develop']);
  assert(onS.status === 2 && (onS.errOut + onS.out).includes('main is the target branch'), 'D2: --target develop does not make main a fine branch (the pr.target_branch setting counts too)', onS.out + onS.errOut);
  gitc(fx.root, 'checkout', '-q', 'feat/bulk');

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
  const acct = existsSync(join(dir, 'ACCOUNT.md')) ? readFileSync(join(dir, 'ACCOUNT.md'), 'utf-8') : '';
  assert(acct.startsWith('# Account: Bulk export\n') && (acct.match(/^## /gm) ?? []).length === 8 && (acct.match(/<[^<>\n]+>/g) ?? []).length === 8 && n1.out.includes('ACCOUNT.md'), 'EV-1: kg pr new writes ACCOUNT.md with the title filled, eight sections and their placeholders', acct);
  assert(!('ACCOUNT' in p.provenance) && !p.template.files.includes('ACCOUNT'), 'the account file is not a packet slot');

  // U4b: --short writes the short texts, title substituted; every task serves EV-1 since C7 (a tick needs a proof to rest on)
  const shortEpic = readFileSync(join(shippedTemplatesDir(), 'short', 'EPIC.md'), 'utf-8');
  writeBead(fx.kgDir, 'upcozm-short01', 'Bulk export', shortEpic.slice(shortEpic.indexOf('\n') + 1), 1);
  const ns = fx.kg(['pr', 'new', 'quick', '--bead', 'upcozm-short01', '--branch', 'fix/quick', '--short']);
  assert(ns.status === 0, 'kg pr new --short exits 0', ns.errOut);
  const sdir = join(packetsDir(fx.kgDir), 'quick');
  const sTodo = readFileSync(join(sdir, 'TODO.md'), 'utf-8');
  assert(sTodo.startsWith('# TODO: Bulk export\n') && !sTodo.includes('{name}'), '--short: the title replaces {name}');
  assert(/\[T-1\.1\][^\n]*\(E-1, EV-1\)\s*$/m.test(sTodo) && /\[T-1\.2\][^\n]*EV-1/.test(sTodo), '--short: T-1.1 and T-1.2 serve EV-1 too (C7)');
  assert(/\[T-1\.3\][^\n]*\(EV-1\)/.test(sTodo), '--short: T-1.3 proves EV-1');
  assert(readFileSync(join(sdir, 'OUTPUT.md'), 'utf-8').includes('[EV-1]') && !existsSync(join(sdir, 'EPIC.md')), '--short: OUTPUT is the short text, no EPIC file');
  const shortLint = fx.kg(['pr', 'lint', '--packet', 'quick']);
  const shortRules = [...new Set([...shortLint.out.matchAll(/^([A-Z]\d+) /gm)].map(m => m[1]))];
  // structure and id rules stay silent; P3 forces the agent to fill the placeholders (C/E/X are the unfinished work)
  assert(shortLint.status === 1 && shortRules.includes('P3') && !shortRules.some(r => /^(K2|P1|P2|I\d)$/.test(r)), 'a short packet: P3 on the placeholders, no structure or id violation', shortRules.join() + '\n' + shortLint.out);
  const tick11 = fx.kg(['pr', 'tick', 'T-1.1', '--packet', 'quick']);
  assert(tick11.status !== 0 && hasRule(tick11.out + tick11.errOut, 'W4'), 'W4 refuses T-1.1 (serves EV-1) with no passing proof', tick11.out + tick11.errOut);
  const tick13 = fx.kg(['pr', 'tick', 'T-1.3', '--packet', 'quick']);
  assert(tick13.status !== 0 && hasRule(tick13.out + tick13.errOut, 'W4'), 'W4 refuses T-1.3 (serves EV-1) with no passing proof', tick13.out + tick13.errOut);
  const shw = fx.kg(['pr', 'templates', 'show', '--short']);
  assert(shw.status === 0 && shw.out.startsWith('# In short') && !shw.out.includes('{name}') && shw.out.includes('# Acceptance criteria'), 'templates show --short prints the short EPIC text without the title line', shw.out + shw.errOut);
  // a title with replace patterns (`$&`, `$'`) lands verbatim
  writeBead(fx.kgDir, 'upcozm-dollar01', "Fix $& and $' and $1", shortEpic.slice(shortEpic.indexOf('\n') + 1), 1);
  const nd = fx.kg(['pr', 'new', 'dollar', '--bead', 'upcozm-dollar01', '--branch', 'fix/dollar', '--short']);
  assert(nd.status === 0 && readFileSync(join(packetsDir(fx.kgDir), 'dollar', 'TODO.md'), 'utf-8').startsWith("# TODO: Fix $& and $' and $1\n"), '--short: a title with $& and $\' is written verbatim', nd.errOut);
  const nd2 = fx.kg(['pr', 'new', 'dollar2', '--bead', 'upcozm-dollar01', '--branch', 'fix/dollar2']);
  assert(nd2.status === 0 && readFileSync(join(packetsDir(fx.kgDir), 'dollar2', 'TODO.md'), 'utf-8').startsWith("# TODO: Fix $& and $' and $1\n"), 'skeleton: the same title is written verbatim', nd2.errOut);

  assert(fx.kg(['pr', 'new', 'bulk2', '--bead', 'upcozm-aaa0001']).status === 2, 'a second packet for the same branch is refused (exit 2)');
  assert(fx.kg(['pr', 'new', 'bulk', '--bead', 'upcozm-aaa0001', '--branch', 'other']).status === 2, 'an existing packet id is refused');
  assert(fx.kg(['pr', 'new', 'Bad Slug', '--bead', 'upcozm-aaa0001', '--branch', 'x']).status === 2, 'a slug that is not lower-case kebab is refused');

  // export-status R-3, R-4, R-5, E-5, E-6, E-7: a refusal names the old packet and a free name; status names no mode
  {
    const txt = (r: { out: string; errOut: string }) => r.out + r.errOut;
    const bf = fx.kg(['pr', 'new', 'bulk2', '--bead', 'upcozm-aaa0001']);
    assert(bf.status === 2 && txt(bf).includes('branch feat/bulk already has packet bulk (bead upcozm-aaa0001, not handed over) | fix: git switch -c feat/bulk-2, then run kg change new there'), 'R-4: a held branch: the old packet, its bead, its hand-over state and a free branch', txt(bf));
    gitc(fx.root, 'branch', 'feat/bulk-2');
    const bf2 = fx.kg(['pr', 'new', 'bulk2', '--bead', 'upcozm-aaa0001']);
    assert(txt(bf2).includes('git switch -c feat/bulk-3, then'), 'R-4: a local git branch -2 makes the hint -3', txt(bf2));
    gitc(fx.root, 'branch', '-q', '-D', 'feat/bulk-2');
    const idf = fx.kg(['pr', 'new', 'bulk', '--bead', 'upcozm-aaa0001', '--branch', 'other', '--scope', 'AC-1,BR-1', '--short']);
    assert(idf.status === 2 && txt(idf).includes('packet bulk exists (bead upcozm-aaa0001, not handed over) | fix: kg change bead refresh --packet bulk moves it onto the bead\'s current version; a new packet needs another name: kg change new bulk-2 --bead upcozm-aaa0001 --branch other --scope AC-1,BR-1 --short'), 'R-3 / E-6: a taken id: the old packet and a free id with the given options in the fixed order', txt(idf));
    const bulkJson = join(packetsDir(fx.kgDir), 'bulk', 'packet.json');
    const bulkOrig = readFileSync(bulkJson, 'utf-8');
    const pj = JSON.parse(bulkOrig); pj.handed_over.at = '2026-12-20T10:00:00.000Z';
    writeFileSync(bulkJson, JSON.stringify(pj, null, 2));
    const idh = fx.kg(['pr', 'new', 'bulk', '--bead', 'upcozm-aaa0001', '--branch', 'other']);
    writeFileSync(bulkJson, bulkOrig);
    assert(txt(idh).includes('packet bulk exists (bead upcozm-aaa0001, handed over 2026-12-20) | fix: kg change bead refresh --packet bulk moves it onto the bead\'s current version; a new packet needs another name: kg change new bulk-2 --bead upcozm-aaa0001 --branch other'), 'R-3: a handed-over packet says handed over <date>', txt(idh));
    const mk2 = fx.kg(['pr', 'new', 'bulk-2', '--bead', 'upcozm-aaa0001', '--branch', 'other']);
    assert(mk2.status === 0, 'setup: bulk-2 made', txt(mk2));
    assert(txt(fx.kg(['pr', 'new', 'bulk', '--bead', 'upcozm-aaa0001', '--branch', 'other2'])).includes('another name: kg change new bulk-3 --bead'), 'R-3: with bulk-2 taken the hint is bulk-3');
    assert(txt(fx.kg(['pr', 'new', 'bulk-2', '--bead', 'upcozm-aaa0001', '--branch', 'other2'])).includes('another name: kg change new bulk-2-2 --bead'), 'E-7: the suffix is added to the name as typed (bulk-2-2)');
    mkdirSync(join(packetsDir(fx.kgDir), 'broken'), { recursive: true });
    writeFileSync(join(packetsDir(fx.kgDir), 'broken', 'packet.json'), '{ not json');
    const br = fx.kg(['pr', 'new', 'broken', '--bead', 'upcozm-aaa0001', '--branch', 'other2']);
    assert(br.status === 2 && txt(br).includes('packet broken exists (bead unknown, not handed over) | fix: kg change bead refresh --packet broken moves it onto the bead\'s current version; a new packet needs another name: kg change new broken-2 --bead'), 'E-5: an unreadable packet folder: bead unknown, still a free id', txt(br));
    rmSync(join(packetsDir(fx.kgDir), 'broken'), { recursive: true, force: true });
    const st = fx.kg(['pr', 'status']);
    assert(st.out.split('\n')[0] === 'Branch feat/bulk -> packet bulk, bead upcozm-aaa0001', 'R-5: the status line names no mode', st.out.split('\n')[0]);
    assert(JSON.parse(fx.kg(['pr', 'status', '--json']).out).mode === 'full', 'R-5: status --json keeps the mode');
    rmSync(join(packetsDir(fx.kgDir), 'bulk-2'), { recursive: true, force: true });
  }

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

  // hotfix mode is gone (decision 311b346c): the flag is a usage error, an old hotfix packet opens as full
  gitc(fx.root, 'checkout', '-q', '-b', 'hotfix/login', 'main');
  writeBead(fx.kgDir, 'upcozm-hot0001', 'Login crash', 'Crashes on an expired token.');
  const h = fx.kg(['pr', 'new', 'login', '--bead', 'upcozm-hot0001', '--hotfix']);
  assert(h.status === 2 && !existsSync(join(packetsDir(fx.kgDir), 'login')), 'kg pr new --hotfix: a usage error, no packet', h.out + h.errOut);
  const nf = fx.kg(['pr', 'new', 'login', '--bead', 'upcozm-hot0001']);
  const np = JSON.parse(readFileSync(join(packetsDir(fx.kgDir), 'login', 'packet.json'), 'utf-8'));
  assert(nf.status === 0 && np.mode === 'full' && np.template.files.join() === 'EPIC,OUTPUT,TODO,EVIDENCE', 'a hotfix/* branch gets a full packet', nf.errOut);
  assert(['OUTPUT', 'TODO', 'EVIDENCE'].every(n => existsSync(join(packetsDir(fx.kgDir), 'login', `${n}.md`))), 'with every file');
  np.mode = 'hotfix'; np.claims = [{ id: 'H-1', text: 'Login no longer crashes' }];
  writeFileSync(join(packetsDir(fx.kgDir), 'login', 'packet.json'), JSON.stringify(np, null, 2));
  const old = await openPacket({ root: fx.root, packetId: 'login', userFile: join(fx.home, '.knowledge-graph', 'knowledge.json'), env: {} });
  assert(old.packet.mode === 'full' && old.modeFiles.join() === 'EPIC,OUTPUT,TODO,EVIDENCE' && old.notes.includes('info: packet login was a hotfix packet; it now needs every file (decision 311b346c)'), 'an old hotfix packet opens as full, with the info line', old.notes.join('; '));
  const rb = fx.kg(['pr', 'rebind', '--branch', 'x', '--full']);
  assert(rb.status === 2, 'rebind --full is gone: usage error', rb.out + rb.errOut);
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
  const g = await makeGoodPacketCopy();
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

// R-3 (bead-refresh): `kg change new` stores the item hash of every criterion (AC and BR) of the Epic in packet.json
{
  const fx3 = makePrProject();
  try {
    const set = fx3.set();
    writeBead(fx3.kgDir, 'upcozm-items01', FIX_TITLE, epicDescription(set), 1);
    gitc(fx3.root, 'checkout', '-q', '-b', 'feat/items');
    const r = fx3.kg(['pr', 'new', 'items', '--bead', 'upcozm-items01']);
    assert(r.status === 0, 'items: kg change new exits 0', r.out + r.errOut);
    const pj = JSON.parse(readFileSync(join(packetsDir(fx3.kgDir), 'items', 'packet.json'), 'utf-8'));
    const bead = readBeadFromSync(fx3.kgDir, 'upcozm-items01')!;
    const roles = set.roles[set.set.bead];
    const want = parseFile(set.set.bead, epicText(roles, bead.title, bead.description), roles).items
      .filter(i => i.role === 'acceptance_criteria' || i.role === 'business_rules');
    assert(want.length >= 3, 'items: the fixture Epic has criteria', String(want.length));
    assert(JSON.stringify(Object.keys(pj.bead.items ?? {})) === JSON.stringify(want.map(i => i.id)), 'items: one entry per criterion, in Epic order', JSON.stringify(pj.bead.items));
    assert(want.every(i => pj.bead.items?.[i.id] === sha256Hex(i.text)), 'items: each value is the sha256 of the criterion text');
  } finally { fx3.cleanup(); }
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
