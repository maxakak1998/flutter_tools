#!/usr/bin/env npx tsx
/**
 * `kg pr export` (spec 7.8, 8.6; tests 14.5 row a). The `ci/` point of row a is sub-project 6
 * (spec 16.2). Scratch repos from the fixture; no daemon, no network.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'fs';
import { join } from 'path';
import { spawnSync } from 'child_process';
import { makeGoodPacket, writeBead, TSX, CLI, FIX_TITLE, type GoodPacket } from './fixtures/pr-fixture.js';
import { readPacket, writePacket, openPacket } from '../src/pr/packet-store.js';
import { packetHash } from '../src/pr/gate.js';
import { diffHash } from '../src/pr/diff-hash.js';
import { readBead } from '../src/pr/bead.js';
import { runLint, fullTemplateCheck } from '../src/pr/lint.js';
import { runExport, mirrorPacket, HANDOVER_MARK, handOverRow, handOverCallLine, recordHandOver } from '../src/pr/export.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const exportCli = (g: GoodPacket, args: string[] = []) => {
  const r = spawnSync(TSX, [CLI, 'pr', 'export', ...args], { cwd: g.root, env: g.env, encoding: 'utf-8' });
  return { status: r.status, out: r.stdout ?? '', err: r.stderr ?? '' };
};
const userFileOf = (g: GoodPacket) => join(g.home, '.knowledge-graph', 'knowledge.json');
const hoDir = (g: GoodPacket) => join(g.root, '.knowledge-graph', 'packets', g.id); // U5b: the default tracked folder
const mdIn = (dir: string) => (existsSync(dir) ? readdirSync(dir).filter(f => f.endsWith('.md')).sort() : []);
const beadFile = (g: GoodPacket) => join(g.kgDir, 'sync', 'chunks', `${g.beadRef}.json`);
const prefixOf = (g: GoodPacket, role: string): string => {
  for (const r of Object.values(g.set().roles)) for (const s of r.sections ?? []) for (const p of s.parts ?? []) if (p.role === role && p.line_prefix) return p.line_prefix;
  return '';
};
const URL = 'https://gitlab.example/g/p/-/merge_requests/7';

console.error('\n📋 incomplete, then --draft (task C1)');
{
  const g = await makeGoodPacket();
  try {
    unlinkSync(join(g.dir, 'TODO.md'));
    let r = exportCli(g);
    assert(r.status === 1 && /^P1 slot 3 TODO\.md: missing/m.test(r.out), 'incomplete: exit 1 with the gate lines', r.out + r.err);
    assert(!existsSync(hoDir(g)), 'incomplete: no hand-over folder is created');
    assert(readPacket(g.dir).handed_over.at === '', 'incomplete: nothing recorded in handed_over');
    const good = await makeGoodPacket();
    try {
      assert(exportCli(good).status === 0 && mdIn(hoDir(good)).length > 0, 'setup: a complete export wrote the folder');
      const before = mdIn(hoDir(good)).join(',');
      unlinkSync(join(good.dir, 'TODO.md'));
      const failed = exportCli(good);
      assert(failed.status === 1 && mdIn(hoDir(good)).join(',') === before && existsSync(join(hoDir(good), HANDOVER_MARK)), 'LOW-6: a failed ready export leaves the old hand-over folder as it was', failed.out + failed.err + mdIn(hoDir(good)).join(','));
    } finally { good.cleanup(); }
    r = exportCli(g, ['--draft']);
    assert(r.status === 0 && r.out.includes('draft'), '--draft: exit 0 and the output says it is a draft', r.out + r.err);
    assert(JSON.stringify(mdIn(hoDir(g))) === JSON.stringify(['EPIC.md', 'EVIDENCE.md', 'OUTPUT.md']), '--draft writes what exists', mdIn(hoDir(g)).join(','));
    const h = readPacket(g.dir).handed_over;
    assert(h.draft === true && h.at !== '' && h.ready.at === '', 'a draft export alone records draft and leaves handed_over.ready empty', JSON.stringify(h));
  } finally { g.cleanup(); }
}

console.error('\n📋 complete, the Epic file, --url, draft after ready (task C1)');
{
  const g = await makeGoodPacket();
  try {
    const changePrefix = prefixOf(g, 'change_ref');
    let r = exportCli(g);
    assert(r.status === 0, 'complete: exit 0', r.out + r.err);
    assert(JSON.stringify(mdIn(hoDir(g))) === JSON.stringify(['EPIC.md', 'EVIDENCE.md', 'OUTPUT.md', 'TODO.md']), 'one file per slot', mdIn(hoDir(g)).join(','));
    assert(r.out.includes(hoDir(g)) && r.out.includes('  TODO.md'), 'prints the folder and the file names', r.out);
    let ev = readFileSync(join(hoDir(g), 'EVIDENCE.md'), 'utf-8');
    assert(ev.split('\n').includes(`${changePrefix} ${g.branch}`), 'without --url the change line holds the branch name', ev);
    assert(readFileSync(join(hoDir(g), 'OUTPUT.md'), 'utf-8') === readFileSync(join(g.dir, 'OUTPUT.md'), 'utf-8'), 'the other files are copies');
    const bead = (await readBead(g.project(), g.beadRef, '')).bead!;
    const set = g.set();
    const head = set.roles[set.set.bead].title!.line.replace('{name}', FIX_TITLE);
    const epic = readFileSync(join(hoDir(g), 'EPIC.md'), 'utf-8');
    assert(epic.startsWith(`${head}\n\n${bead.description}\n\n---\n`), 'Epic file: title line, blank, the description as stored, blank, ---', epic.slice(0, 200));
    assert(epic.endsWith(`---\nBead: ${g.beadRef}\nSource: prompt\nVersion: 1\n`), 'Epic footer: bead, source, version (no approval line)', epic.slice(-300));
    assert(existsSync(join(hoDir(g), HANDOVER_MARK)), 'the folder carries the export mark');
    const o = await openPacket({ root: g.root, sessionId: '', userFile: userFileOf(g), env: {} });
    const dh = diffHash(g.root, 'origin', 'main').hash;
    const h = readPacket(g.dir).handed_over;
    assert(h.draft === false && h.diff_hash === dh && h.ready.diff_hash === dh && h.ready.packet_hash === packetHash(o, bead.contentSha256) && h.ready.at !== '', 'a ready export records the hashes in handed_over and handed_over.ready', JSON.stringify(h));

    r = exportCli(g, ['--url', URL]);
    assert(r.status === 0, '--url: exit 0', r.out + r.err);
    const p = readPacket(g.dir);
    assert(p.change.url === URL && p.change.opened_at !== '', '--url records the address in packet.json');
    ev = readFileSync(join(hoDir(g), 'EVIDENCE.md'), 'utf-8');
    assert(ev.split('\n').includes(`${changePrefix} ${URL}`), 'with --url the change line holds the address', ev);
    const ready = JSON.stringify(p.handed_over.ready);
    r = exportCli(g, ['--draft']);
    const q = readPacket(g.dir);
    assert(r.status === 0 && q.handed_over.draft === true && JSON.stringify(q.handed_over.ready) === ready, '--draft after a ready export leaves handed_over.ready unchanged', JSON.stringify(q.handed_over));
    const evPath = join(g.dir, 'EVIDENCE.md');
    writeFileSync(evPath, readFileSync(evPath, 'utf-8').replace(`${changePrefix} ${URL}`, `${changePrefix} ${g.branch}`));
    const lint = await runLint({ root: g.root, complete: true, sessionId: '', userFile: userFileOf(g), env: {} });
    assert(lint.violations.some(v => v.rule === 'E6'), 'once an address is recorded, E6 rejects the branch name in the change line', lint.lines.join('; '));
  } finally { g.cleanup(); }
}

console.error('\n📋 the local verdict (task C1)');
{
  const g = await makeGoodPacket();
  try {
    const vName = `${g.set().set.validation_file}.md`;
    const o = await openPacket({ root: g.root, sessionId: '', userFile: userFileOf(g), env: {} });
    const bead = (await readBead(o.project, g.beadRef, '')).bead!;
    const now = { diff_hash: diffHash(g.root, 'origin', 'main').hash, packet_hash: packetHash(o, bead.contentSha256) };
    const verdict = (v: Record<string, unknown>) => {
      writeFileSync(join(g.dir, vName), '# Validation\nanswer\n');
      writeFileSync(join(g.dir, 'verdict.json'), JSON.stringify({ schema: 'kg-pr-verdict/1', mode: 'full', status: 'pass', model_status: 'pass', ...now, ...v }, null, 2));
    };
    verdict({});
    let r = exportCli(g);
    assert(r.status === 0 && mdIn(hoDir(g)).includes(vName), 'a current verdict: its Validation file is exported', r.out + r.err);
    verdict({ diff_hash: `sha256:${'0'.repeat(64)}` });
    r = exportCli(g);
    assert(r.status === 0 && !mdIn(hoDir(g)).includes(vName) && r.err.includes(`${vName} not exported`), 'a stale verdict is not exported (one info line)', r.err);
    verdict({ model_status: 'needs_review' });
    r = exportCli(g);
    assert(r.status === 0 && !mdIn(hoDir(g)).includes(vName), 'a verdict whose status differs from its model status is not exported', r.err);
  } finally { g.cleanup(); }
}

console.error('\n📋 bypass, scope, approval footers, --out (task C1)');
{
  const g = await makeGoodPacket();
  try {
    const p = readPacket(g.dir);
    p.gate_bypass.push({ at: '2026-12-09T05:00:00Z', kind: 'hook', reason: 'host down', command: 'gh pr create', diff_hash: '' });
    writePacket(g.dir, p);
    const r = exportCli(g);
    const ev = existsSync(join(hoDir(g), 'EVIDENCE.md')) ? readFileSync(join(hoDir(g), 'EVIDENCE.md'), 'utf-8') : '';
    assert(r.status === 0 && ev.includes('- Gate bypassed 2026-12-09T05:00:00Z: host down (gh pr create)'), 'a recorded bypass appears in the notes of the exported evidence file', r.out + r.err);
  } finally { g.cleanup(); }
}
{
  const g = await makeGoodPacket({ scope: ['AC-1', 'BR-1', 'BR-2', 'BR-3'], related: [{ ref: 'feat/bulk-later', relation: 'follows', carries: ['AC-2'] }] });
  try {
    const r = await runExport({ root: g.root, draft: false, sessionId: '', userFile: userFileOf(g), env: {} });
    const epic = existsSync(join(hoDir(g), 'EPIC.md')) ? readFileSync(join(hoDir(g), 'EPIC.md'), 'utf-8') : '';
    assert(r.exitCode === 0 && epic.includes('\nThis change delivers: AC-1, BR-1, BR-2, BR-3\nAC-2: feat/bulk-later (follows)\n'), "a scoped packet's Epic file names the scope and what each related change carries", `${r.lines.join('; ')}\n${epic.slice(-300)}`);
  } finally { g.cleanup(); }
}
{
  const g = await makeGoodPacket();
  try {
    const f = beadFile(g);
    const b = JSON.parse(readFileSync(f, 'utf-8'));
    b.content += '\nOne more line.';
    writeFileSync(f, JSON.stringify(b));
    const r = exportCli(g, ['--draft']);
    const epic = readFileSync(join(hoDir(g), 'EPIC.md'), 'utf-8');
    assert(r.status === 0 && !epic.includes('Approved:'), 'a bead edited after the evidence: the footer has no Approved: line (there is no approval)', epic.slice(-300));
  } finally { g.cleanup(); }
}
{
  const g = await makeGoodPacket();
  try {
    const mine = join(g.repo.tmp, 'mine');
    mkdirSync(mine);
    writeFileSync(join(mine, 'keep.txt'), 'mine\n');
    let r = exportCli(g, ['--out', mine]);
    assert(r.status === 2 && existsSync(join(mine, 'keep.txt')), '--out on a folder no export wrote: refused, nothing deleted', r.out + r.err);
    const fresh = join(g.repo.tmp, 'ho');
    r = exportCli(g, ['--out', fresh]);
    assert(r.status === 0 && mdIn(fresh).length === 4, '--out to a new folder writes there', r.out + r.err);
    r = exportCli(g, ['--out', fresh]);
    assert(r.status === 0 && mdIn(fresh).length === 4, 'an export may empty a folder an export wrote', r.out + r.err);
  } finally { g.cleanup(); }
}

console.error('\n📋 W4: the hand-over row (workflow-tools design 7; task T4)');
{
  const g = await makeGoodPacket();
  try {
    let r = await runExport({ root: g.root, draft: true, sessionId: '', userFile: userFileOf(g), env: {} });
    assert(r.exitCode === 0 && !r.lines.some(l => l.includes('state_set_context')), 'a draft export records no hand-over and prints no call', r.lines.join('\n'));
    r = await runExport({ root: g.root, draft: false, url: URL, sessionId: '', userFile: userFileOf(g), env: {} });
    const row = handOverRow(g.id, g.beadRef, URL);
    assert(row.focus === `Handed over ${g.id} for ${g.beadRef}` && row.next_step === 'wait for review; then kg pr feedback <file>' && JSON.stringify(row.refs) === JSON.stringify([URL]), 'the row holds the packet, the bead and the change address', JSON.stringify(row));
    assert(r.exitCode === 0 && r.lines[r.lines.length - 1] === handOverCallLine(row) && handOverCallLine(row).startsWith('next: record the hand-over: state_set_context {'), 'a ready export without a daemon or session prints the ready call last', r.lines.join('\n'));
    assert(JSON.stringify(handOverRow('p', 'r', '').refs) === '[]', 'no address recorded yet: refs is empty');
    const secret = 'https://oauth2:TOKEN@host.example/x/-/merge_requests/1';
    r = await runExport({ root: g.root, draft: false, url: secret, sessionId: '', userFile: userFileOf(g), env: {} });
    assert(!r.lines.join('\n').includes('TOKEN') && handOverRow('p', 'r', secret).refs[0] === 'https://host.example/x/-/merge_requests/1', 'a change address with userinfo: the printed call and the row never hold the credentials', r.lines.join('\n'));
    assert(handOverRow('p', 'r', 'not a url').refs[0] === 'not a url', 'a non-URL address is left unchanged');
  } finally { g.cleanup(); }
}

// needs `npm run build`: a temp daemon of a scratch project (fake Ollama)
{
  if (!existsSync(join(new globalThis.URL('..', import.meta.url).pathname, 'dist', 'cli.js'))) assert(false, 'dist/cli.js exists (run npm run build)');
  else {
    const { startTempDaemon } = await import('./fixtures/pr-daemon.js');
    const { makePrProject } = await import('./fixtures/pr-fixture.js');
    const fx = makePrProject({ prefix: 'kg-w4-' });
    const d = await startTempDaemon(fx.root);
    try {
      const row = handOverRow('bulk-export', 'upcozm-fix0001', URL);
      assert(await recordHandOver(fx.project(), d.sessionId, row), 'a healthy daemon and a session id: the row is recorded');
      const ctx = await d.rpc('state_get_context', { session_id: d.sessionId }) as { latest: { focus: string; next_step: string | null; refs: string[] } | null };
      assert(ctx.latest?.focus === row.focus && ctx.latest?.next_step === row.next_step && (ctx.latest?.refs ?? []).includes(URL), 'state_get_context returns the hand-over row', JSON.stringify(ctx.latest));
      assert(JSON.stringify(await d.rpc('state_resume', {})).includes(row.focus), 'state_resume (what the next session reads) returns it');
      assert(!(await recordHandOver(fx.project(), '', row)), 'no session id: nothing recorded (the call is printed instead)');
    } finally { await d.stop(); fx.cleanup(); }
  }
}

console.error('\n📋 the Epic footer names the stored related beads (links L2, task C3)');
{
  const g = await makeGoodPacket();
  try {
    writeBead(g.kgDir, 'upcozm-0000001', 'Old feature', 'The feature the fix repairs.');
    const older = join(g.kgDir, 'sync', 'chunks', 'upcozm-0000001.json');
    const o = JSON.parse(readFileSync(older, 'utf-8'));
    o.bead_links = [`${g.beadRef}|fixed_by|Kiet|2026-12-09T08:00:00.000Z|blame of export.dart`];
    writeFileSync(older, JSON.stringify(o));
    const mine = JSON.parse(readFileSync(beadFile(g), 'utf-8'));
    mine.bead_links = ['upcozm-zzzzzzz|related|agent:s1|2026-12-09T09:00:00.000Z|', 'upcozm-yyyyyyy|rejected|Kiet|2026-12-09T09:00:00.000Z|not this one'];
    writeFileSync(beadFile(g), JSON.stringify(mine));
    const r = exportCli(g);
    assert(r.status === 0, 'export with stored links: exit 0', r.out + r.err);
    const epic = readFileSync(join(hoDir(g), 'EPIC.md'), 'utf-8');
    assert(epic.endsWith('\nVersion: 1\nRelated beads: upcozm-0000001 (fixes, confirmed by Kiet), upcozm-zzzzzzz (related, proposed by agent)\n'), 'the footer line: stored links from both sides, confirmed or proposed, a rejected pair left out', epic.slice(-300));
  } finally { g.cleanup(); }
}

import { writeCurrentVerdict, withRefs } from './fixtures/pr-fixture.js';
import { gitc } from './fixtures/pr-git.js';

console.error('\n📋 ci/ (sub-project 6, spec 7.8 step 5)');
{
  const g = await makeGoodPacket();
  try {
    const r = exportCli(g, ['--url', URL]);
    const ci = join(hoDir(g), 'ci');
    assert(r.status === 0 && existsSync(join(ci, 'packet.json')), 'a ready export writes ci/packet.json', r.out + r.err);
    const cp = JSON.parse(readFileSync(join(ci, 'packet.json'), 'utf-8'));
    const local = readPacket(g.dir);
    assert(cp.handed_over.ready.at !== '' && cp.handed_over.ready.diff_hash === local.handed_over.ready.diff_hash && cp.change.url === URL, 'ci/packet.json is written after the hashes and the address are recorded', JSON.stringify(cp.handed_over));
    const runs = readdirSync(join(g.dir, 'runs')).filter(n => n.endsWith('.json')).sort();
    assert(runs.length > 0 && JSON.stringify(readdirSync(join(ci, 'runs')).sort()) === JSON.stringify(runs), 'ci/runs holds one record per ledger entry and no .log file', readdirSync(join(ci, 'runs')).join(','));
    assert(!existsSync(join(ci, 'verdict.json')), 'no ci/verdict.json while gate.require_validation is off');
    assert(r.out.includes('ci/'), 'the output names the ci/ folder', r.out);
  } finally { g.cleanup(); }
}
{
  const gate = { require_validation: true, accepted_status: ['pass'], require_bead_ref: true };
  const g = await makeGoodPacket({ shared: { gate } });
  try {
    await writeCurrentVerdict(g);
    const r = exportCli(g, ['--url', URL]);
    assert(r.status === 0 && existsSync(join(hoDir(g), 'ci', 'verdict.json')), 'with gate.require_validation on, ci/verdict.json is written', r.out + r.err);
  } finally { g.cleanup(); }
}
console.error('\n📋 pr.handover.dir: the tracked folder (decision 05566306)');
{
  const g = await makeGoodPacket({ shared: { handover: { dir: '.knowledge-graph/reports/pr' } } });
  try {
    const before = diffHash(g.root, 'origin', g.target).hash;
    const r = exportCli(g, ['--url', URL]);
    const dir = join(g.root, '.knowledge-graph', 'reports', 'pr', g.id);
    assert(r.status === 0 && existsSync(join(dir, 'ci', 'packet.json')) && existsSync(join(dir, 'EVIDENCE.md')) && !existsSync(hoDir(g)), 'the export writes <pr.handover.dir>/<packet id>/', r.out + r.err);
    gitc(g.root, 'add', '.knowledge-graph/reports');
    gitc(g.root, 'commit', '-q', '-m', withRefs('hand-over', g.beadRef));
    assert(diffHash(g.root, 'origin', g.target).hash === before, 'committing the hand-over leaves the diff hash unchanged');
    const again = exportCli(g, ['--url', URL]);
    assert(again.status === 0, 'a second export may empty the committed folder (it holds the mark)', again.out + again.err);
    const out = exportCli(g, ['--url', URL, '--out', join(g.repo.tmp, 'elsewhere')]);
    assert(out.status === 0 && existsSync(join(g.repo.tmp, 'elsewhere', 'ci', 'packet.json')), '--out still wins over the setting', out.out + out.err);
  } finally { g.cleanup(); }
  const bad = await makeGoodPacket({ shared: { handover: { dir: 'docs/handover' } } });
  try {
    const r = exportCli(bad, ['--url', URL]);
    assert(r.status === 2 && (r.out + r.err).includes('pr.handover.dir') && !existsSync(join(bad.root, 'docs', 'handover')), 'a pr.handover.dir outside .knowledge-graph/reports/: exit 2, nothing written', r.out + r.err);
    assert(readPacket(bad.dir).change.url === '', 'and nothing is recorded in packet.json');
  } finally { bad.cleanup(); }
}

console.error('\n📋 the tracked packet mirror (U5b, W5.6)');
{
  const g = await makeGoodPacket();
  try {
    const mirror = hoDir(g);
    const before = JSON.stringify(readPacket(g.dir).handed_over);
    const r = g.kg(['pr', 'evidence', 'sync']);
    assert(r.status === 0 && !existsSync(join(mirror, 'ci')), 'evidence sync mirrors the packet and writes no ci/', r.out + r.errOut);
    assert(JSON.stringify(mdIn(mirror)) === JSON.stringify(['EPIC.md', 'EVIDENCE.md', 'OUTPUT.md', 'TODO.md']) && existsSync(join(mirror, 'packet.json')) && existsSync(join(mirror, HANDOVER_MARK)), 'the mirror holds the four slot files, packet.json and the mark', readdirSync(mirror).join(','));
    assert(JSON.stringify(readPacket(g.dir).handed_over) === before && JSON.stringify(readPacket(mirror).handed_over) === before, 'the mirror never touches handed_over (M4)');
    assert(readFileSync(join(mirror, 'TODO.md'), 'utf-8') === readFileSync(join(g.dir, 'TODO.md'), 'utf-8'), 'the mirror copy of TODO.md equals the working file');
    // an export in the same folder keeps working: it writes ci/, and a later mirror leaves ci/ alone
    const e = exportCli(g, ['--url', URL]);
    assert(e.status === 0 && existsSync(join(mirror, 'ci', 'packet.json')), 'an export still writes ci/ into the same folder', e.out + e.err);
    const handed = JSON.stringify(readPacket(g.dir).handed_over);
    const again = g.kg(['pr', 'stamp', 'OUTPUT', '--producer', 'person']);
    const m = mirrorPacket(await openPacket({ root: g.root, packetId: g.id, userFile: userFileOf(g), env: {}, parse: true, check: fullTemplateCheck }));
    assert(m.files.includes('packet.json') && existsSync(join(mirror, 'ci', 'packet.json')) && JSON.stringify(readPacket(g.dir).handed_over) === handed, 'a later mirror keeps ci/ and the hand-over marks', again.out + again.errOut);
    // a folder kg did not write is never overwritten
    const foreign = join(g.root, '.knowledge-graph', 'packets', 'foreign');
    mkdirSync(foreign, { recursive: true }); writeFileSync(join(foreign, 'mine.txt'), 'x\n');
    const o = await openPacket({ root: g.root, packetId: g.id, userFile: userFileOf(g), env: {}, parse: true, check: fullTemplateCheck });
    o.packet.id = 'foreign';
    const f = mirrorPacket(o);
    assert(f.files.length === 0 && f.info.some(l => l.includes('not empty')) && readdirSync(foreign).join() === 'mine.txt', 'a folder kg did not write is not touched', f.info.join('\n'));
  } finally { g.cleanup(); }
  const bad = await makeGoodPacket({ shared: { handover: { dir: 'docs/handover' } } });
  try {
    const m = mirrorPacket(await openPacket({ root: bad.root, packetId: bad.id, userFile: userFileOf(bad), env: {}, parse: true, check: fullTemplateCheck }));
    assert(m.files.length === 0 && m.info.some(l => l.includes('pr.handover.dir')) && !existsSync(join(bad.root, 'docs', 'handover')), 'a pr.handover.dir outside packets/ and reports/: nothing mirrored, one info line');
  } finally { bad.cleanup(); }
}

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
