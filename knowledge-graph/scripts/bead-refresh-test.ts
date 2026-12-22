#!/usr/bin/env npx tsx
/**
 * `kg change bead refresh` (Epic knowle-d3z4522): a packet moves onto the newer version of its bead, prints the changed, new and
 * removed criteria with the files that cite them, rewrites the session goal like `kg change new`, and touches nothing else.
 * Scratch repos and temp session folders; no daemon. Usage: npm run build && npx tsx scripts/bead-refresh-test.ts
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { spawnSync } from 'child_process';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { tmpdir } from 'os';
import { gitc } from './fixtures/pr-git.js';
import { makePrProject, writeBead, epicDescription, FIX_TITLE, TSX, CLI } from './fixtures/pr-fixture.js';
import { packetsDir } from '../src/pr/packet-store.js';
import { readGoal, writeGoal } from '../src/goal-store.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'kg-bead-refresh-')));
process.env.KG_SESSIONS_DIR = join(TMP, 'sessions');
mkdirSync(process.env.KG_SESSIONS_DIR, { recursive: true });
const fx = makePrProject({ prefix: 'kg-bead-refresh-' });
const B = 'upcozm-ref0001';
const lines = (s: string): string[] => s.split('\n').filter(Boolean);

/** Run kg from the scratch repo; `sid` sets CLAUDE_CODE_SESSION_ID (and the sessions folder) for goal cases. */
function kg(args: string[], sid = ''): { status: number | null; out: string; errOut: string } {
  const r = spawnSync(TSX, [CLI, ...args], { cwd: fx.root, env: { ...fx.env, CLAUDE_CODE_SESSION_ID: sid, KG_SESSIONS_DIR: process.env.KG_SESSIONS_DIR }, encoding: 'utf-8' });
  return { status: r.status, out: r.stdout ?? '', errOut: r.stderr ?? '' };
}
const refresh = (packet: string, sid = '') => kg(['change', 'bead', 'refresh', '--packet', packet], sid);
const dirOf = (id: string) => join(packetsDir(fx.kgDir), id);
const read = (id: string, name: string) => readFileSync(join(dirOf(id), name), 'utf-8');
const pj = (id: string) => JSON.parse(read(id, 'packet.json'));
const patchPacket = (id: string, f: (p: any) => void) => { const p = pj(id); f(p); writeFileSync(join(dirOf(id), 'packet.json'), JSON.stringify(p, null, 2) + '\n'); };

try {
  const set = fx.set();
  const D1 = epicDescription(set);
  // v2: AC-1 and AC-2 reworded, BR-3 removed, AC-5 added; BR-1, BR-2 untouched
  const D2 = D1
    .replace('- [AC-1] A customer can export selected invoices in one go.', '- [AC-1] A customer can export selected invoices in one go (v2).')
    .replace('- [AC-2] An export of up to 500 invoices completes and is audited.', '- [AC-2] An export of up to 500 invoices completes and is audited (v2).\n- [AC-5] A refund note is shown.')
    .replace('- [BR-3] Audit trail must be preserved.\n', '');
  assert(D2 !== D1 && !D2.includes('[BR-3]') && D2.includes('[AC-5]'), 'fixture: the v2 Epic text differs as planned');
  writeBead(fx.kgDir, B, FIX_TITLE, D1, 1);
  gitc(fx.root, 'checkout', '-q', '-b', 'feat/refresh');
  assert(kg(['change', 'new', 'px', '--bead', B]).status === 0, 'setup: kg change new px');
  // OUTPUT.md cites AC-1 ("AC-1." with a period) and BR-2 ("BR-2," with a comma); AC-20, AC-2a and AC-2.1 do not cite AC-2 (E-1)
  writeFileSync(join(dirOf('px'), 'OUTPUT.md'), '# Output\n- [R-1] Works (AC-1. and BR-2, here)\nAC-20 and AC-2a and AC-2.1 are other things.\n');
  // TODO.md cites AC-1 and BR-3
  writeFileSync(join(dirOf('px'), 'TODO.md'), '# TODO\n- [ ] [T-1.1] Do it (AC-1, BR-3)\n');
  patchPacket('px', p => { p.ticks = { 'T-1.1': { at: 'x', diff_hash: 'h', served: {}, steps_open: false } }; });
  const frozen = ['OUTPUT.md', 'TODO.md', 'EVIDENCE.md', 'ACCOUNT.md'].map(n => [n, read('px', n)] as const);
  const beforeJson = pj('px');
  const beforeSha = beforeJson.bead.content_sha256;

  console.error('\n📋 R-1, R-2, R-5: a newer version, with stored hashes');
  writeBead(fx.kgDir, B, FIX_TITLE, D2, 2);
  const lintBefore = kg(['change', 'lint', '--packet', 'px']);
  assert((lintBefore.out + lintBefore.errOut).includes('the packet was written against v1'), 'lint prints the older-version note before refresh', lintBefore.errOut);
  assert((lintBefore.out + lintBefore.errOut).includes('info: bead is v2, the packet was written against v1 | fix: kg change bead refresh'), 'R-3: the version note ends with | fix: kg change bead refresh', lintBefore.errOut);
  const r1 = refresh('px');
  assert(r1.status === 0, 'refresh exits 0', r1.out + r1.errOut);
  assert(JSON.stringify(lines(r1.out)) === JSON.stringify([
    `packet px: bead ${B} v1 -> v2`,
    'changed: AC-1 (cited by OUTPUT.md, TODO.md)',
    'changed: AC-2 (not cited)',
    'new: AC-5 (not cited)',
    'removed: BR-3 (cited by TODO.md)',
  ]), 'E-1, E-3, BR-1, BR-3: header, then Epic order, removed last; AC-2 is not taken as cited by AC-20, AC-2a or AC-2.1', r1.out);
  const a = pj('px');
  assert(a.bead.version === 2 && a.bead.content_sha256 !== beforeSha && Object.keys(a.bead.items).join() === 'BR-1,BR-2,AC-1,AC-2,AC-5', 'R-1: packet.json holds the new version, hash and items', JSON.stringify(a.bead));
  assert(frozen.every(([n, t]) => read('px', n) === t), 'R-5, E-6: OUTPUT, TODO, EVIDENCE and ACCOUNT are byte for byte unchanged');
  const strip = (p: any) => { const c = JSON.parse(JSON.stringify(p)); delete c.bead.version; delete c.bead.content_sha256; delete c.bead.items; delete c.updated_at; return JSON.stringify(c); };
  assert(strip(a) === strip(beforeJson) && a.ticks['T-1.1'] !== undefined, 'R-5, E-6: only bead.version, content_sha256 and items changed in packet.json; the tick stays');
  const lintAfter = kg(['change', 'lint', '--packet', 'px']);
  assert(!(lintAfter.out + lintAfter.errOut).includes('written against'), 'R-1: lint no longer prints the older-version note', lintAfter.errOut);

  console.error('\n📋 R-4, E-4: unchanged bead');
  const snap = read('px', 'packet.json');
  const r2 = refresh('px');
  assert(r2.status === 0 && JSON.stringify(lines(r2.out)) === JSON.stringify([`packet px: bead ${B} already at v2`]), 'a second refresh prints only the already-at line', r2.out);
  assert(read('px', 'packet.json') === snap, 'E-4: packet.json is byte for byte the same');

  console.error('\n📋 R-4: same version, another text hash');
  writeBead(fx.kgDir, B, FIX_TITLE, D2.replace('A refund note is shown.', 'A refund note is shown to the customer.'), 2);
  const lintHash = kg(['change', 'lint', '--packet', 'px']);
  assert((lintHash.out + lintHash.errOut).includes('info: bead content changed since the packet was written | fix: kg change bead refresh'), 'R-3, E-1: the same version with other text gets the hash note, ending with | fix: kg change bead refresh', lintHash.errOut);
  const r3 = refresh('px');
  assert(r3.status === 0 && JSON.stringify(lines(r3.out)) === JSON.stringify([`packet px: bead ${B} v2, text changed`, 'changed: AC-5 (not cited)']), 'BR-6: "v2, text changed" and the changed criterion', r3.out);
  assert(refresh('px').out.trim() === `packet px: bead ${B} already at v2`, 'the new hash is stored');

  console.error('\n📋 R-2: an Epic edit that changes no criterion prints the header only');
  writeBead(fx.kgDir, B, FIX_TITLE, D2.replace('A refund note is shown.', 'A refund note is shown to the customer.').replace('Text for out_of_scope.', 'Other text for out_of_scope.'), 3);
  const r4 = refresh('px');
  assert(r4.status === 0 && JSON.stringify(lines(r4.out)) === JSON.stringify([`packet px: bead ${B} v2 -> v3`]), 'only the header line', r4.out);

  console.error('\n📋 R-3: a packet with no stored hashes');
  patchPacket('px', p => { delete p.bead.items; });
  const r5 = refresh('px');
  assert(r5.status === 0 && JSON.stringify(lines(r5.out)) === JSON.stringify([
    `packet px: bead ${B} already at v3`,
    'BR-2 AC-1'.replace(' ', ', ').replace(/^/, 're-check (no earlier copy): '),
    'not cited: BR-1, AC-2, AC-5',
  ]), 'BR-4: already-at, then re-check, then not cited, ids in Epic order', r5.out);
  assert(Object.keys(pj('px').bead.items ?? {}).join() === 'BR-1,BR-2,AC-1,AC-2,AC-5', 'BR-4: the hashes are stored for next time');
  assert(refresh('px').out.trim() === `packet px: bead ${B} already at v3`, 'BR-4: a second refresh prints only already-at');
  patchPacket('px', p => { delete p.bead.items; p.bead.version = 2; p.bead.content_sha256 = 'sha-old'; });
  const r5b = refresh('px');
  assert(JSON.stringify(lines(r5b.out)) === JSON.stringify([`packet px: bead ${B} v2 -> v3`, 're-check (no earlier copy): BR-2, AC-1', 'not cited: BR-1, AC-2, AC-5']), 'BR-4 with a newer version: header, re-check, not cited', r5b.out);

  console.error('\n📋 R-4, E-5: refusals change nothing');
  patchPacket('px', p => { p.bead.version = 5; });
  const snap5 = read('px', 'packet.json');
  const r6 = refresh('px');
  assert(r6.status === 1 && lines(r6.out)[0] === `packet px is at v5 but bead ${B} reads v3 | fix: run where the background program holds the bead, or kg sync import`, 'BR-6: a packet newer than the bead is refused (exit 1)', r6.out + r6.errOut);
  assert(read('px', 'packet.json') === snap5, 'packet.json unchanged by the refusal');
  patchPacket('px', p => { p.bead.version = 3; });

  console.error('\n📋 R-5, E-3: kg change new for an existing packet names the refresh step');
  const rExists = kg(['change', 'new', 'px', '--bead', B]);
  const existsLine = lines(rExists.out + rExists.errOut).find(l => l.includes('packet px exists')) ?? '';
  assert(rExists.status !== 0 && existsLine === `kg change new: packet px exists (bead ${B}, not handed over) | fix: kg change bead refresh --packet px moves it onto the bead's current version; a new packet needs another name: kg change new px-2 --bead ${B}`, 'R-5: the refusal names kg change bead refresh --packet px', rExists.out + rExists.errOut);
  assert(refresh('px').out.trim() === `packet px: bead ${B} already at v3`, 'E-3: refresh on an unchanged bead prints already at v3');
  const rn = refresh('nope');
  const rb = kg(['change', 'rebind', '--packet', 'nope', '--branch', 'feat/q']);
  assert(rn.status !== 0 && rn.status === rb.status && rn.out === rb.out, 'E-5: --packet nope prints what rebind prints (same line, same exit code)', rn.out + ' | ' + rb.out);
  // a second packet, so that no packet is picked by a branch that has none
  gitc(fx.root, 'checkout', '-q', '-b', 'feat/other');
  writeBead(fx.kgDir, 'upcozm-ref0002', FIX_TITLE, D1, 1);
  assert(kg(['change', 'new', 'pz', '--bead', 'upcozm-ref0002']).status === 0, 'setup: kg change new pz');
  gitc(fx.root, 'checkout', '-q', '-b', 'feat/none');
  const rp = kg(['change', 'bead', 'refresh']);
  const rpb = kg(['change', 'rebind', '--branch', 'feat/q']);
  assert(rp.status !== 0 && rp.status === rpb.status && rp.out === rpb.out, 'BR-7: no packet picked and no --packet prints what rebind prints', rp.out + ' | ' + rpb.out);
  rmSync(join(fx.kgDir, 'sync', 'chunks', 'upcozm-ref0002.json'));
  const snapZ = read('pz', 'packet.json');
  const ru = refresh('pz');
  assert(ru.status === 1 && /bead upcozm-ref0002 not found/.test(ru.out), 'BR-7: an unreadable bead is refused with the line kg change new prints (exit 1)', ru.out + ru.errOut);
  assert(read('pz', 'packet.json') === snapZ, 'packet.json unchanged');
  const dup = D2.replace('- [AC-5] A refund note is shown.', '- [AC-5] A refund note is shown.\n- [AC-2] Twin of the second criterion.');
  writeBead(fx.kgDir, B, FIX_TITLE, dup, 4);
  const snapD = read('px', 'packet.json');
  const rd = refresh('px');
  assert(rd.status === 1 && /AC-2/.test(rd.out) && /twice/.test(rd.out), 'a criterion id twice in the Epic is refused naming it (exit 1)', rd.out + rd.errOut);
  assert(read('px', 'packet.json') === snapD, 'packet.json unchanged by the duplicate refusal');

  console.error('\n📋 R-6, E-7: the session goal');
  writeBead(fx.kgDir, B, FIX_TITLE, D2, 4);
  const sid = 'BRS-1';
  assert(readGoal(fx.kgDir, sid) === null, 'setup: no goal');
  const g1 = refresh('px', sid);
  const goal1 = readGoal(fx.kgDir, sid);
  assert(g1.status === 0 && goal1?.origin?.kind === 'epic' && goal1.issue_ref === B && goal1.origin.bead_version === 4, 'no goal: written from the new Epic', JSON.stringify(goal1) + g1.out);
  assert(lines(g1.out).at(-1)?.startsWith('goal: the session goal is now the Epic') === true, 'the goal line comes last', g1.out);
  const setAt = goal1?.set_at;
  const g2 = refresh('px', sid);
  assert(readGoal(fx.kgDir, sid)?.set_at === setAt && lines(g2.out).length === 1, 'bead unchanged, goal present: the goal file is untouched, one line');
  rmSync(join(fx.kgDir, 'state', 'goals', `${sid}.json`), { force: true });
  const g3 = refresh('px', sid);
  assert(readGoal(fx.kgDir, sid)?.issue_ref === B && lines(g3.out).length === 2, 'bead unchanged, no goal: a later refresh writes it (ruling on the dead end)', g3.out);
  writeGoal(fx.kgDir, sid, { goal: 'agent goal', issue_ref: B }, { kind: 'agent' });
  writeBead(fx.kgDir, B, FIX_TITLE, D2.replace('Text for out_of_scope.', 'Changed for the same bead.'), 5);
  refresh('px', sid);
  assert(readGoal(fx.kgDir, sid)?.origin?.kind === 'epic' && readGoal(fx.kgDir, sid)?.origin?.bead_version === 5, 'a goal of the same bead is overwritten by the Epic goal');
  writeGoal(fx.kgDir, sid, { goal: 'umbrella', issue_ref: 'upcozm-umbr001' }, { kind: 'agent' });
  const keptBefore = JSON.stringify(readGoal(fx.kgDir, sid));
  writeBead(fx.kgDir, B, FIX_TITLE, D2.replace('Text for out_of_scope.', 'Changed again.'), 6);
  const g5 = refresh('px', sid);
  assert(lines(g5.out).at(-1) === `Goal kept: the session goal belongs to bead upcozm-umbr001. To make the Epic ${B} the goal: goal_clear {reason: "switching to ${B}"}, then kg change new again.`, 'another bead\'s goal is kept with the Goal kept line', g5.out);
  assert(JSON.stringify(readGoal(fx.kgDir, sid)) === keptBefore, 'E-7: the kept goal file is unchanged');
  assert(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '.claude', 'rules', 'pr-flow.md'), 'utf-8').includes('| fix: kg change bead refresh'), 'R-6: pr-flow.md names the | fix: kg change bead refresh part of the two notes');
} finally {
  fx.cleanup();
  rmSync(TMP, { recursive: true, force: true });
  void existsSync;
}

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
