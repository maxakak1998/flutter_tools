#!/usr/bin/env npx tsx
/**
 * `kg pr export` (spec 7.8, 8.6; tests 14.5 row a): records the hashes, writes the PR body into local state and
 * writes no hand-over folder (knowle-xnzgw4r). Scratch repos from the fixture; no daemon, no network.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, unlinkSync, writeFileSync } from 'fs';
import { join } from 'path';
import { homedir, tmpdir } from 'os';
import { commitAll, gitc } from './fixtures/pr-git.js';
import { writeExe } from './fixtures/exe.js';
import { attachFile, looksLikeSecret } from '../src/pr/evidence.js';
import { bodyFiles, cutRequirement, detectHost, hostCommand, hostOf, pathCleaner, type BodyFile } from '../src/pr/pr-body.js';
import { spawnSync } from 'child_process';
import { makeGoodPacketCopy, writeBead, injectRun, withRefs, TSX, CLI, FIX_TITLE, type GoodPacket } from './fixtures/pr-fixture.js';
import { readPacket, writePacket, openPacket } from '../src/pr/packet-store.js';
import { packetHash } from '../src/pr/gate.js';
import { diffHash } from '../src/pr/diff-hash.js';
import { readBead } from '../src/pr/bead.js';
import { runLint } from '../src/pr/lint.js';
import { briefsFromSync, relatedBeadsLine } from '../src/links/bead-links.js';
import { runExport, renderEpicFile, handOverRow, handOverCallLine, recordHandOver } from '../src/pr/export.js';

let passed = 0;
let failed = 0;
const labels: string[] = []; // every label the assert helpers print, for the final check (knowle-frcnol9 R-6)
function assert(condition: boolean, name: string, detail?: string): void {
  labels.push(name);
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const exportCli = (g: GoodPacket, args: string[] = []) => {
  const r = spawnSync(TSX, [CLI, 'pr', 'export', ...args], { cwd: g.root, env: g.env, encoding: 'utf-8' });
  return { status: r.status, out: r.stdout ?? '', err: r.stderr ?? '' };
};
const userFileOf = (g: GoodPacket) => join(g.home, '.knowledge-graph', 'knowledge.json');
const hoDir = (g: GoodPacket) => join(g.root, '.knowledge-graph', 'packets', g.id); // no packet file is ever written here (knowle-xnzgw4r)
const beadFile = (g: GoodPacket) => join(g.kgDir, 'sync', 'chunks', `${g.beadRef}.json`);
const prefixOf = (g: GoodPacket, role: string): string => {
  for (const r of Object.values(g.set().roles)) for (const s of r.sections ?? []) for (const p of s.parts ?? []) if (p.role === role && p.line_prefix) return p.line_prefix;
  return '';
};
const URL = 'https://gitlab.example/g/p/-/merge_requests/7';

console.error('\n📋 incomplete, then --draft (task C1)');
{
  const g = await makeGoodPacketCopy();
  try {
    unlinkSync(join(g.dir, 'TODO.md'));
    let r = exportCli(g);
    assert(r.status === 1 && /^P1 slot 3 TODO\.md: missing/m.test(r.out), 'incomplete: exit 1 with the gate lines', r.out + r.err);
    assert(!existsSync(hoDir(g)), 'incomplete: no hand-over folder is created');
    assert(readPacket(g.dir).handed_over.at === '', 'incomplete: nothing recorded in handed_over');
    r = exportCli(g, ['--draft']);
    assert(r.status === 0 && r.out.includes('draft'), '--draft: exit 0 and the output says it is a draft', r.out + r.err);
    const h = readPacket(g.dir).handed_over;
    assert(h.draft === true && h.at !== '' && h.ready.at === '', 'a draft export alone records draft and leaves handed_over.ready empty', JSON.stringify(h));
    assert(!existsSync(hoDir(g)) && !existsSync(join(g.kgDir, 'packets')), 'a draft writes no folder outside state/pr/ (knowle-xnzgw4r)');
  } finally { g.cleanup(); }
}

console.error('\n📋 complete, --url, draft after ready (task C1)');
{
  const g = await makeGoodPacketCopy();
  try {
    const changePrefix = prefixOf(g, 'change_ref');
    let r = exportCli(g);
    assert(r.status === 0, 'complete: exit 0', r.out + r.err);
    assert(!existsSync(join(g.kgDir, 'packets')) && !existsSync(join(g.kgDir, 'reports')), 'a ready export writes no hand-over folder and no ci/ (knowle-xnzgw4r)', r.out + r.err);
    let ev = readFileSync(join(g.dir, 'EVIDENCE.md'), 'utf-8');
    assert(ev.split('\n').includes(`${changePrefix} ${g.branch}`), 'without --url the change line holds the branch name', ev);
    const bead = (await readBead(g.project(), g.beadRef, '')).bead!;
    const o = await openPacket({ root: g.root, sessionId: '', userFile: userFileOf(g), env: {} });
    const dh = diffHash(g.root, 'origin', 'main').hash;
    const h = readPacket(g.dir).handed_over;
    assert(h.draft === false && h.diff_hash === dh && h.packet_hash === packetHash(o, bead.contentSha256) && h.ready.at === '' && h.ready.diff_hash === '', 'a ready export records the hashes in handed_over and leaves handed_over.ready to the hook (BR-3)', JSON.stringify(h));

    r = exportCli(g, ['--url', URL]);
    assert(r.status === 0, '--url: exit 0', r.out + r.err);
    const p = readPacket(g.dir);
    assert(p.change.url === URL && p.change.opened_at !== '', '--url records the address in packet.json');
    ev = readFileSync(join(g.dir, 'EVIDENCE.md'), 'utf-8');
    assert(ev.split('\n').includes(`${changePrefix} ${URL}`), 'with --url the change line holds the address', ev);
    const ready = JSON.stringify(p.handed_over.ready);
    r = exportCli(g, ['--draft']);
    const q = readPacket(g.dir);
    assert(r.status === 0 && q.handed_over.draft === true && JSON.stringify(q.handed_over.ready) === ready, '--draft after a ready export leaves handed_over.ready unchanged', JSON.stringify(q.handed_over));
    const evPath = join(g.dir, 'EVIDENCE.md');
    writeFileSync(evPath, readFileSync(evPath, 'utf-8').replace(`${changePrefix} ${URL}`, `${changePrefix} ${g.branch}`));
    const lint = await runLint({ root: g.root, complete: true, sessionId: '', userFile: userFileOf(g), env: {} });
    assert(lint.violations.some(v => v.rule === 'E6'), 'once an address is recorded, E6 rejects the branch name in the change line', lint.lines.join('; '));
    // Epic knowle-18kyfji R-12: the record time is stored with the address, kept for the same address, renewed for a new one
    writeFileSync(evPath, readFileSync(evPath, 'utf-8').replace(`${changePrefix} ${g.branch}`, `${changePrefix} ${URL}`));
    const old = '2026-01-01T00:00:00.000Z';
    const pt = readPacket(g.dir); pt.change.opened_at = old; writePacket(g.dir, pt);
    r = exportCli(g, ['--url', URL]);
    assert(r.status === 0 && readPacket(g.dir).change.opened_at === old, 'R-12: exporting the same address again keeps its record time', r.out + r.err);
    r = exportCli(g, ['--draft', '--url', 'https://github.com/acme/app/pull/77']);
    const p77 = readPacket(g.dir).change;
    assert(r.status === 0 && p77.url.endsWith('/pull/77') && p77.opened_at !== old && p77.opened_at !== '', 'R-12: kg pr export --draft --url stores the record time with the new address', r.out + r.err);
    // R-11: an urgent packet's hand-over prints the mark-ready command with the note; others and a reviewed one print none
    r = exportCli(g, ['--url', 'https://github.com/acme/app/pull/78']);
    assert(r.status === 0 && !/mark ready after the person/.test(r.out), 'R-11: a packet that is not urgent prints no mark-ready note', r.out);
    const pu = readPacket(g.dir); pu.urgent = { words: 'urgent: x', at: new Date().toISOString(), sha256: 'a'.repeat(64) }; writePacket(g.dir, pu);
    r = exportCli(g, ['--url', 'https://github.com/acme/app/pull/78']);
    assert(r.status === 0 && /next.*: mark ready after the person's review.*gh pr ready 78/.test(r.out) && /glab mr update 78 --ready/.test(r.out), "R-11: an urgent packet without its review prints the mark-ready command with the note to run it only after the person's review", r.out + r.err);
    const pr2 = readPacket(g.dir); pr2.review = { words: 'ok', at: new Date().toISOString(), session: 's', sha256: 'b'.repeat(64), packet_hash: 'x', diff_hash: 'y' } as never; writePacket(g.dir, pr2);
    r = exportCli(g, ['--url', 'https://github.com/acme/app/pull/78']);
    assert(!/mark ready after the person/.test(r.out), 'R-11: after the person\'s review no note is printed', r.out);
  } finally { g.cleanup(); }
}

console.error('\n📋 the Epic text the validation prompt reads (renderEpicFile)');
{
  const g = await makeGoodPacketCopy({ scope: ['AC-1', 'BR-1', 'BR-2', 'BR-3'], related: [{ ref: 'feat/bulk-later', relation: 'follows', carries: ['AC-2'] }] });
  try {
    const set = g.set();
    const bead = (await readBead(g.project(), g.beadRef, '')).bead!;
    const head = set.roles[set.set.bead].title!.line.replace('{name}', FIX_TITLE);
    const packet = readPacket(g.dir);
    const epic = renderEpicFile(set.roles[set.set.bead], bead, packet);
    assert(epic.startsWith(`${head}\n\n${bead.description}\n\n---\n`), 'title line, blank, the description as stored, blank, ---', epic.slice(0, 200));
    assert(epic.includes(`---\nBead: ${g.beadRef}\nSource: prompt\nVersion: 1\n`), 'footer: bead, source, version (no approval line)', epic.slice(-300));
    assert(epic.includes('\nThis change delivers: AC-1, BR-1, BR-2, BR-3\nAC-2: feat/bulk-later (follows)\n'), "a scoped packet's text names the scope and what each related change carries", epic.slice(-300));
  } finally { g.cleanup(); }
}
{
  const g = await makeGoodPacketCopy();
  try {
    writeBead(g.kgDir, 'upcozm-0000001', 'Old feature', 'The feature the fix repairs.');
    const older = join(g.kgDir, 'sync', 'chunks', 'upcozm-0000001.json');
    const o = JSON.parse(readFileSync(older, 'utf-8'));
    o.bead_links = [`${g.beadRef}|fixed_by|Kiet|2026-12-09T08:00:00.000Z|blame of export.dart`];
    writeFileSync(older, JSON.stringify(o));
    const mine = JSON.parse(readFileSync(beadFile(g), 'utf-8'));
    mine.bead_links = ['upcozm-zzzzzzz|related|agent:s1|2026-12-09T09:00:00.000Z|', 'upcozm-yyyyyyy|rejected|Kiet|2026-12-09T09:00:00.000Z|not this one'];
    writeFileSync(beadFile(g), JSON.stringify(mine));
    const set = g.set();
    const bead = (await readBead(g.project(), g.beadRef, '')).bead!;
    const epic = renderEpicFile(set.roles[set.set.bead], bead, readPacket(g.dir), relatedBeadsLine(bead.ref, briefsFromSync(g.kgDir)));
    assert(epic.endsWith('\nVersion: 1\nRelated beads: upcozm-0000001 (fixes, confirmed by Kiet), upcozm-zzzzzzz (related, proposed by agent)\n'), 'the footer line: stored links from both sides, confirmed or proposed, a rejected pair left out', epic.slice(-300));
  } finally { g.cleanup(); }
}

console.error('\n📋 bypass notes in the evidence file (task C1)');
{
  const g = await makeGoodPacketCopy();
  try {
    const p = readPacket(g.dir);
    p.gate_bypass.push({ at: '2026-12-09T05:00:00Z', kind: 'hook', reason: 'host down', command: 'gh pr create', diff_hash: '' });
    writePacket(g.dir, p);
    const r = exportCli(g);
    const ev = existsSync(join(g.dir, 'EVIDENCE.md')) ? readFileSync(join(g.dir, 'EVIDENCE.md'), 'utf-8') : '';
    assert(r.status === 0 && ev.includes('- Gate bypassed 2026-12-09T05:00:00Z: host down (gh pr create)'), 'a recorded bypass appears in the notes of the evidence file', r.out + r.err);
  } finally { g.cleanup(); }
}
{
  const g = await makeGoodPacketCopy();
  try {
    const r = exportCli(g, ['--out', join(g.repo.tmp, 'mine')]);
    assert(r.status === 2 && /unknown flag --out/.test(r.err + r.out), '--out is gone: an unknown flag, exit 2', r.out + r.err);
  } finally { g.cleanup(); }
}

console.error('\n📋 W4: the hand-over row (workflow-tools design 7; task T4)');
{
  const g = await makeGoodPacketCopy();
  try {
    let r = await runExport({ root: g.root, draft: true, sessionId: '', userFile: userFileOf(g), env: {} });
    assert(r.exitCode === 0 && !r.lines.some(l => l.includes('state_set_context')), 'a draft export records no hand-over and prints no call', r.lines.join('\n'));
    r = await runExport({ root: g.root, draft: false, url: URL, sessionId: '', userFile: userFileOf(g), env: {} });
    const row = handOverRow(g.id, g.beadRef, URL);
    assert(row.focus === `Handed over ${g.id} for ${g.beadRef}` && row.next_step === 'wait for review; then kg change feedback <file>' && JSON.stringify(row.refs) === JSON.stringify([URL]), 'the row holds the packet, the bead and the change address', JSON.stringify(row));
    assert(r.exitCode === 0 && r.lines[r.lines.length - 1] === handOverCallLine(row) && handOverCallLine(row).startsWith('next: record the hand-over: state_set_context {'), 'a ready export without a daemon or session prints the ready call last', r.lines.join('\n'));
    assert(JSON.stringify(handOverRow('p', 'r', '').refs) === '[]', 'no address recorded yet: refs is empty');
    const secret = 'https://oauth2:TOKEN@host.example/x/-/merge_requests/1';
    r = await runExport({ root: g.root, draft: false, url: secret, sessionId: '', userFile: userFileOf(g), env: {} });
    assert(r.lines.some(l => l.includes('glab mr update') || l.includes('gh pr edit')) && !r.lines.join('\n').includes('oauth2'), 'R-7: the update command never holds the credentials of the address', r.lines.join('\n'));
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
      // hook-noise R-5 / E-8: a teammate's row goes under the teammate's own actor, a lead's under the root.
      const { writeSession } = await import('../src/session-store.js');
      const TM = 'pr-hn-teammate';
      writeSession({ id: d.sessionId });
      writeSession({ id: TM, parent_id: d.sessionId });
      const tmRow = handOverRow('hook-noise', 'upcozm-tm00001', URL);
      assert(await recordHandOver(fx.project(), TM, tmRow), 'R-5: a teammate session: the row is recorded');
      const own = await d.rpc('state_get_context', { session_id: TM, actor_id: TM, root_session_id: d.sessionId }) as { latest: { focus: string } | null };
      const lead = await d.rpc('state_get_context', { session_id: d.sessionId }) as { latest: { focus: string } | null };
      assert(own.latest?.focus === tmRow.focus, 'R-5: the row is in the teammate\'s own state_get_context trail', JSON.stringify(own.latest));
      assert(lead.latest?.focus === row.focus && !JSON.stringify(lead).includes(tmRow.focus), 'R-5: and none in the lead\'s root trail (its latest row is still the lead\'s own)', JSON.stringify(lead.latest));
      const leadRow = handOverRow('hook-noise', 'upcozm-ld00001', URL);
      assert(await recordHandOver(fx.project(), d.sessionId, leadRow), 'R-5: a lead session: the row is recorded');
      const lead2 = await d.rpc('state_get_context', { session_id: d.sessionId }) as { latest: { focus: string } | null };
      assert(lead2.latest?.focus === leadRow.focus, 'R-5: a lead\'s row lands in the root trail', JSON.stringify(lead2.latest));
    } finally { await d.stop(); fx.cleanup(); }
  }
}


console.error('\n📋 the PR/MR body and the one host command (U6b)');
{
  // pure: host detection and quoting
  const none = { github: [] as string[], gitlab: [] as string[] };
  assert(hostOf('git@github.com:o/r.git') === 'github.com' && hostOf('https://user@gitlab.corp:8443/o/r') === 'gitlab.corp' && hostOf('ssh://git@host.example:2222/o/r.git') === 'host.example' && hostOf('/tmp/bare.git') === '', 'hostOf: scp form, https with user, ssh with port, a local path');
  assert(detectHost('git@github.com:o/r.git', none) === 'gh' && detectHost('https://gitlab.com/o/r', none) === 'glab' && detectHost('https://git.corp.example/o/r', none) === 'both' && detectHost('https://github.corp.example/o/r', none) === 'gh', 'detectHost: github.com or a github host (Enterprise) -> gh, a gitlab host -> glab, unknown -> both');
  assert(detectHost('https://git.corp.example/o/r', { github: ['git.corp.example'], gitlab: [] }) === 'gh' && detectHost('https://code.example/o/r', { github: [], gitlab: ['CODE.example'] }) === 'glab', 'detectHost: a configured host decides (case-insensitive)');
  const fake = (name: string, kind: string, bytes: number): BodyFile => ({ rows: ['EV-1'], abs: `/nowhere/${name}`, rel: `evidence/${name}`, rec: { schema: 'kg-pr-run/1', id: 'r-00000000', kind: 'file', rows: ['EV-1'], exit_code: 0, started_at: '', duration_ms: 0, diff_hash: '', head_sha: '', dirty: false, kg_version: '', file_name: `evidence/${name}`, file_kind: kind, file_bytes: bytes } });
  const quoted = hostCommand({ remoteUrl: 'git@github.com:o/r.git', hosts: none, title: "it's a title", draft: false, bodyPath: "/nowhere/my body's.md", files: [fake('a b.png', 'image', 1)] });
  assert(quoted.lines.length === 1 && quoted.lines[0] === "next: gh pr create --title 'it'\\''s a title' --body-file '/nowhere/my body'\\''s.md' --attach '/nowhere/a b.png'", 'a gh command quotes the title, the body path and every attached path (absolute, M7)', quoted.lines.join('\n'));
  const many = hostCommand({ remoteUrl: 'git@github.com:o/r.git', hosts: none, title: 't', draft: false, bodyPath: '/b.md', files: [...Array.from({ length: 51 }, (_, i) => fake(`f${i}.log`, 'log', 1)), fake('big.png', 'image', 11 * 1048576), fake('big.mp4', 'video', 101 * 1048576), fake('ok.mp4', 'video', 99 * 1048576)] });
  assert(many.warnings.length === 3 && !many.warnings.some(w => w.includes('files to attach')) && many.warnings.some(w => w.includes('big.png') && w.includes('10 MB')) && many.warnings.some(w => w.includes('big.mp4') && w.includes('100 MB')) && !many.warnings.some(w => w.includes('ok.mp4')) && many.warnings.some(w => w.startsWith('warning: GitHub gets no upload for')), 'warnings: an image over 10 MB, a video over 100 MB, files GitHub cannot upload (L2); the count only covers what gh attaches (L1)', many.warnings.join('\n'));
  const manyGl = hostCommand({ remoteUrl: 'https://gitlab.com/o/r', hosts: none, title: 't', draft: false, bodyPath: '/b.md', files: [...Array.from({ length: 51 }, (_, i) => fake(`f${i}.log`, 'log', 1)), fake('a.png', 'image', 1), fake('b.png', 'image', 1)] });
  assert(manyGl.warnings.some(w => w.includes('53 files to attach')) && manyGl.lines[0] === "next: glab mr create --title 't' --description-file '/b.md'" && !manyGl.warnings.some(w => w.startsWith('warning: GitHub')), 'glab: --description-file, the count warning stays, and a known GitLab host attaches no evidence file (they are uploaded, knowle-og86vs4)', manyGl.warnings.join('\n'));
  assert(!hostCommand({ remoteUrl: 'https://gitlab.com/o/r', hosts: none, title: 't', draft: false, bodyPath: '/b.md', files: [fake('../../s.json', 'json', 1), fake('ok.png', 'image', 1)] }).lines[0].includes('s.json'), 'M2: a record with an unsafe name is left out of the command');
  assert(bodyFiles({ dir: '/p' }, [{ ...fake('x', 'log', 1).rec, file_sha256: 'a', file_name: 'evidence/../../s.json' }]).length === 0, 'M2: bodyFiles skips an unsafe name');
  assert(!many.lines[0].includes('f0.log') && many.lines[0].includes('big.png') && many.lines[0].includes('ok.mp4'), 'gh attaches images and videos only', many.lines[0].slice(0, 200));

  const g = await makeGoodPacketCopy();
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'kg-u6b-exp-')));
  try {
    const mk = (name: string, content: string | Buffer) => { const p = join(scratch, name); writeFileSync(p, content); return p; };
    const attach = (source: string, rows: string[], steps: string) => attachFile({ root: g.root, packetDir: g.dir, packet: readPacket(g.dir), remote: 'origin', rows, source, steps, by: 'test' });
    const big = `${'x'.repeat(10)}\`\`\`\n${'y'.repeat(5000)}`;
    const shot = attach(mk('shot.png', 'png'), ['EV-1'], 'Open the app; tap export');
    const flow = attach(mk('flow.mp4', 'mp4'), ['EV-2'], 'Record the export flow');
    const alog = attach(mk('api.log', 'GET /export 200\n'), ['EV-3'], 'curl the export endpoint');
    attach(mk('big.json', big), ['EV-4'], 'Dump the response');
    const pdf = attach(mk('report.pdf', 'pdf'), ['EV-5'], 'Run the QC suite');
    const har = attach(mk('leak.har', '{"headers": {"Authorization": "Bearer abc"}}'), ['EV-1'], 'Record with token=abc123');
    attach(mk('tok.log', 'see {{test_result}} here\n'), ['EV-2'], 'Read the log');
    await g.resync();
    // X6 (knowle-og86vs4): the secret-looking capture stops a ready export unless the task file's Problems list waives it
    writeFileSync(join(g.dir, 'TODO.md'), readFileSync(join(g.dir, 'TODO.md'), 'utf-8').replace(/(## Problems\n)[\s\S]*$/, `$1- [PB-1] ${(har.file_name ?? '').replace(/^evidence\//, '')}: the token in this capture is a made-up test value\n`));
    const draft = await runExport({ root: g.root, draft: true, sessionId: '', userFile: userFileOf(g), env: {} });
    assert(draft.exitCode === 0 && draft.lines.some(l => l.startsWith('next (GitHub): gh pr create --draft ')) && draft.lines.some(l => l.startsWith('next (GitLab): glab mr create --draft ')), 'a local remote is unknown: both host forms, --draft passed on', draft.lines.join('\n'));
    const r = await runExport({ root: g.root, draft: false, sessionId: '', userFile: userFileOf(g), env: {} });
    assert(r.exitCode === 0, 'a ready export with attached files succeeds', r.lines.join('\n'));
    const body = readFileSync(join(g.dir, 'PR_BODY.md'), 'utf-8');
    assert(existsSync(join(g.dir, 'PR_BODY.md')) && !existsSync(hoDir(g)), 'the body is written to the working folder; no other folder exists');
    assert(r.lines.some(l => l === `  body: ${join(g.dir, 'PR_BODY.md')}`), 'export prints the body path');
    const leaks = r.lines.filter(l => l.startsWith('warning:') && l.includes('looks like it holds a secret'));
    assert(leaks.length === 1 && leaks[0].includes(har.file_name ?? '?') && leaks[0].includes('its replay steps and its content'), 'H2: one warning per file that looks like it holds a secret (content and steps), nothing edited', leaks.join('\n'));
    assert(readFileSync(join(g.dir, har.file_name ?? 'x'), 'utf-8').includes('Bearer abc') && body.includes('Bearer abc'), 'H2: the file and the body are left as they are');
    assert(body.includes('see {{test_result}} here'), 'L3: a slot token inside an embedded log is not substituted again');
    assert(body.includes('Text for summary.') && body.includes('## Packet files') && body.includes(`<summary>EPIC.md: the Epic of ${g.beadRef}</summary>`) && body.includes('| Proof row | Evidence file | Kind | SHA-256 | Replay steps |') && body.includes('| Requirement | Evidence | Status |') && /^Diff hash: sha256:/m.test(body), 'the body: the account, the packet files, with the output table, the files table and the test result inside the proof file block', body);
    assert(body.includes(`![EV-1 shot.png](./${shot.file_name})`) && body.includes(`![EV-2 flow.mp4](./${flow.file_name})`), 'an image and a video: relative reference with the EV id and the label');
    assert(body.includes(`<details>\n<summary>EV-3 api.log (log, sha256 ${alog.file_sha256})</summary>`) && body.includes('GET /export 200') && body.includes('Replay: curl the export endpoint'), 'a text file: an inline collapsed block with the full sha256 and the replay steps');
    assert(body.includes('first 4000 of 5014 characters') && body.includes('````text\n') && !body.includes('y'.repeat(4500)), 'a long text is truncated, says so, and its fence is longer than any run of backticks inside it');
    assert(body.includes(`[EV-5 report.pdf](./${pdf.file_name}) (report, sha256 ${pdf.file_sha256})`), 'a file that is neither media nor text: a link');
    const gh = r.lines.find(l => l.startsWith('next (GitHub): ')) ?? '';
    const glab = r.lines.find(l => l.startsWith('next (GitLab): ')) ?? '';
    assert(gh.startsWith("next (GitHub): gh pr create --title '") && (gh.match(/--attach/g) ?? []).length === 2 && !gh.includes('api.log'), 'gh: the body file and --attach for the image and the video only', gh);
    assert(gh.includes(`--body-file '${join(g.dir, 'PR_BODY.md')}'`), 'L7: the paths are absolute');
    assert((glab.match(/--attach/g) ?? []).length === 7 && glab.includes(`--attach '${join(g.dir, 'body', 'EPIC.md')}'`) && glab.includes(`--description-file '${join(g.dir, 'PR_BODY.md')}'`) && !glab.includes('api.log') && !glab.includes('big.json') && !glab.includes('leak.har') && glab.includes('report.pdf'), 'glab: --description-file and --attach for the files the body does not inline (M1)', glab);
    assert(r.lines.filter(l => l.startsWith('next (')).length === 2 && !r.lines.some(l => l.startsWith('next: gh') || l.startsWith('next: glab')), 'an unknown host prints both forms, nothing else');
    // a GitLab remote: media are linked, not embedded (glab does not rewrite ./evidence references)
    gitc(g.root, 'remote', 'set-url', 'origin', 'git@gitlab.com:o/r.git');
    const gl = await runExport({ root: g.root, draft: true, sessionId: '', userFile: userFileOf(g), env: {} });
    const glBody = readFileSync(join(g.dir, 'PR_BODY.md'), 'utf-8');
    assert(gl.lines.filter(l => l.startsWith('next: glab mr create')).length === 1 && glBody.includes(`[EV-1 shot.png](./${shot.file_name}) (image, sha256 ${shot.file_sha256})`) && !glBody.includes('![EV-1'), 'M1: a gitlab remote gets one glab command and a body whose media are links', gl.lines.join('\n') + glBody);
    // a GitHub remote prints one command
    gitc(g.root, 'remote', 'set-url', 'origin', 'git@github.com:o/r.git');
    const gh1 = await runExport({ root: g.root, draft: true, sessionId: '', userFile: userFileOf(g), env: {} });
    assert(gh1.lines.filter(l => l.startsWith('next: gh pr create')).length === 1 && !gh1.lines.some(l => l.includes('glab')), 'a github.com remote: one gh command', gh1.lines.join('\n') + gh1.info.join('\n'));
  } finally { rmSync(scratch, { recursive: true, force: true }); g.cleanup(); }
}

console.error('\n📋 the body of the account and the four packet files (EV-2)');
{
  const draft = (g: GoodPacket) => runExport({ root: g.root, draft: true, sessionId: '', userFile: userFileOf(g), env: {} });
  const remote = (g: GoodPacket, url: string) => gitc(g.root, 'remote', 'set-url', 'origin', url);
  const bodyOf = (g: GoodPacket) => readFileSync(join(g.dir, 'PR_BODY.md'), 'utf-8');
  const copyOf = (g: GoodPacket, name: string) => readFileSync(join(g.dir, 'body', `${name}.md`), 'utf-8');
  const NAMES = ['EPIC', 'OUTPUT', 'TODO', 'EVIDENCE'];
  assert(cutRequirement('[R-1] short text') === '[R-1] short text', 'a requirement cell of 60 characters or less is not cut');
  // knowle-jt539zw R-7: with a change address the command replaces the body; unknown host gives both
  {
    const none = { github: [] as string[], gitlab: [] as string[] };
    const fake = (name: string, kind: string, bytes: number) => ({ rows: ['EV-1'], abs: `/nowhere/${name}`, rel: `evidence/${name}`, rec: { schema: 'kg-pr-run/1', id: 'r-00000000', kind: 'file', rows: ['EV-1'], exit_code: 0, started_at: '', duration_ms: 0, diff_hash: '', head_sha: '', dirty: false, kg_version: '', file_name: `evidence/${name}`, file_kind: kind, file_bytes: bytes } as any }) as BodyFile;
    const gh = hostCommand({ remoteUrl: 'git@github.com:o/r.git', hosts: none, title: 't', draft: false, bodyPath: '/b.md', files: [fake('a.png', 'image', 1)], changeUrl: 'https://github.com/o/r/pull/7' });
    assert(gh.lines.length === 1 && gh.lines[0] === "next: gh pr edit 'https://github.com/o/r/pull/7' --body-file '/b.md'", 'R-7: GitHub with an address: gh pr edit <url> --body-file, no open command', gh.lines.join('\n'));
    const gl = hostCommand({ remoteUrl: 'https://gitlab.com/o/r', hosts: none, title: 't', draft: false, bodyPath: '/b.md', files: [], changeUrl: 'https://gitlab.com/o/r/-/merge_requests/42' });
    assert(gl.lines.length === 1 && gl.lines[0] === "next: glab mr update '42' --description-file '/b.md'", 'R-7: GitLab with an address: glab mr update <iid> --description-file', gl.lines.join('\n'));
    const both = hostCommand({ remoteUrl: 'https://git.corp.example/o/r', hosts: none, title: 't', draft: false, bodyPath: '/b.md', files: [], changeUrl: 'https://git.corp.example/o/r/-/merge_requests/9' });
    assert(both.lines.length === 2 && both.lines[0].startsWith('next (GitHub): gh pr edit ') && both.lines[1].startsWith('next (GitLab): glab mr update \'9\' --description-file'), 'R-7/E-8: an unknown host prints both update commands', both.lines.join('\n'));
    const none2 = hostCommand({ remoteUrl: 'git@github.com:o/r.git', hosts: none, title: 't', draft: false, bodyPath: '/b.md', files: [], changeUrl: '' });
    assert(none2.lines[0].startsWith('next: gh pr create'), 'E-8: an empty address still prints the open command');
  }

  assert(cutRequirement(`[R-1] ${'word '.repeat(20)}`) === `[R-1] ${'word '.repeat(12).trim()} …` && cutRequirement(`[R-2] ${'x'.repeat(100)}`) === `[R-2] ${'x'.repeat(60)} …`, 'a long requirement cell is cut at a word (else at 60) and ends with a space and an ellipsis');

  // GitHub: the account, then four collapsed blocks, one gh command; the unknown host gives the same blocks and both commands
  {
    const g = await makeGoodPacketCopy();
    try {
      remote(g, 'git@github.com:o/r.git');
      const r = await draft(g);
      const body = bodyOf(g);
      assert(r.exitCode === 0 && body.startsWith('## Summary\nText for summary.') && !body.includes('# Account:'), 'GitHub: the body starts with the account without its title line', body.slice(0, 200));
      assert(body.indexOf('## Packet files') > body.indexOf('Text for summary.') && NAMES.every(n => existsSync(join(g.dir, 'body', `${n}.md`))), 'GitHub: a Packet files section follows the account and the four copies are in body/');
      assert((body.match(/<details>\n<summary>(EPIC|OUTPUT|TODO|EVIDENCE)\.md: /g) ?? []).length === 4 && body.includes(`<summary>EPIC.md: the Epic of ${g.beadRef}</summary>`) && body.includes(`${copyOf(g, 'OUTPUT').trimEnd()}\n`), 'GitHub: each copy is one collapsed block holding the copy as it is');
      assert(r.lines.filter(l => l.startsWith('next: gh pr create')).length === 1 && !r.lines.some(l => l.includes('glab')) && !r.lines.some(l => l.includes('body/')), 'GitHub: one gh command, unchanged (no copy attached)', r.lines.join('\n'));
      const withUrl = exportCli(g, ['--url', 'https://github.com/o/r/pull/7']);
      assert(withUrl.status === 0 && withUrl.out.includes("next: gh pr edit 'https://github.com/o/r/pull/7' --body-file ") && !withUrl.out.includes('gh pr create'), 'R-7: kg pr export after --url prints gh pr edit and no gh pr create', withUrl.out + withUrl.err);
      remote(g, '/nowhere/bare.git');
      const u = await draft(g);
      assert(u.lines.filter(l => l.startsWith('next (')).length === 2 && (bodyOf(g).match(/<summary>(EPIC|OUTPUT|TODO|EVIDENCE)\.md: /g) ?? []).length === 4, 'unknown host: the four blocks and both commands', u.lines.join('\n'));
    } finally { g.cleanup(); }
  }

  // GitLab: a list of the four files, a glab command attaching the four copies; no limit
  {
    const g = await makeGoodPacketCopy();
    try {
      remote(g, 'git@gitlab.com:o/r.git');
      const r = await draft(g);
      const body = bodyOf(g);
      const glab = r.lines.find(l => l.startsWith('next: glab mr create')) ?? '';
      assert(r.exitCode === 0 && !body.includes('<summary>EPIC.md') && NAMES.every(n => body.includes(`- ${n}.md: `) || body.includes(`${n}.md: `)) && body.includes(`EPIC.md: the Epic of ${g.beadRef}`), 'GitLab: the body lists the four files, no collapsed block', body);
      assert(NAMES.every(n => glab.includes(`--attach '${join(g.dir, 'body', `${n}.md`)}'`)) && !r.lines.some(l => l.includes('gh pr create')), 'GitLab: the glab command attaches the four copies', glab);
    } finally { g.cleanup(); }
  }

  // the EVIDENCE copy: only the records of the current diff, requirement cells cut
  {
    const g = await makeGoodPacketCopy();
    try {
      remote(g, 'git@github.com:o/r.git');
      writeFileSync(join(g.dir, 'OUTPUT.md'), readFileSync(join(g.dir, 'OUTPUT.md'), 'utf-8').replace('User can export up to 500 invoices.', 'User can export up to 500 invoices in one single request without any paging'));
      writeFileSync(join(g.root, 'lib', 'export.dart'), 'void exportInvoices() { /* later */ }\n'); commitAll(g.root, withRefs('later', g.beadRef));
      let r = await draft(g);
      const onDisk = (n: string) => (readFileSync(join(g.dir, n), 'utf-8').match(/^- run:/gm) ?? []).length;
      assert(onDisk('EVIDENCE.md') === 0 && (copyOf(g, 'EVIDENCE').match(/^- run:/gm) ?? []).length === 0 && copyOf(g, 'EVIDENCE').includes('- earlier: 2 record(s)'), 'EVIDENCE copy and proof file: records of an earlier diff are not listed, one line counts them (R-4)', copyOf(g, 'EVIDENCE'));
      await g.capture(['EV-1'], ['make', 'gate']);
      r = await draft(g);
      const ev = copyOf(g, 'EVIDENCE');
      assert(onDisk('EVIDENCE.md') === 1 && (ev.match(/^- run:/gm) ?? []).length === 1 && /^Diff hash: sha256:/m.test(ev) && ev.includes('- earlier: 2 record(s)'), 'EVIDENCE copy: only the run made at the current diff is listed, the proof file agrees', ev);
      assert(ev.includes('| [R-1] User can export up to 500 invoices in one single request … |') && !ev.includes('without any paging') && ev.includes('| [R-2] User can only export invoices they may access. |') && copyOf(g, 'OUTPUT').includes('without any paging'), 'EVIDENCE copy: a long requirement cell is cut to its id and 60 characters; the OUTPUT copy keeps the whole text');
    } finally { g.cleanup(); }
  }

  // machine paths: a home path, a repository path, a temporary path in the Epic and in run output; a look-alike folder stays
  {
    const g = await makeGoodPacketCopy();
    try {
      remote(g, 'git@github.com:o/r.git');
      const home = homedir();
      const repo = realpathSync(g.root);
      const elsewhere = join(realpathSync(tmpdir()), 'kg-elsewhere');
      const lookalike = `${home}2/keep/this.txt`;
      const text = `home ${home}/Documents/p/a.dart, repo ${repo}/lib/export.dart, temp ${elsewhere}/out.log, like ${lookalike}, inside ${repo}x/no`;
      const f = JSON.parse(readFileSync(beadFile(g), 'utf-8')); f.content += `\n\n${text}\n`; writeFileSync(beadFile(g), JSON.stringify(f));
      await injectRun(g, 'make gate', { tail: `${text}\n    \`\`\`\n    after the fence` });
      const r = await draft(g);
      const body = bodyOf(g);
      const wanted = ['home ~/Documents/p/a.dart', 'repo <repo>/lib/export.dart', 'temp $TMPDIR/kg-elsewhere/out.log', `like ${lookalike}`, `inside ${repo.replace(realpathSync(tmpdir()), '$TMPDIR')}x/no`]; // a folder that only starts like the repository: its own start is not cut, but it still lies under the temporary folder
      for (const [name, text2] of [['the body', body], ['the Epic copy', copyOf(g, 'EPIC')], ['the EVIDENCE copy', copyOf(g, 'EVIDENCE')]] as const) {
        assert(wanted.every(w => text2.includes(w)) && !text2.includes(`${home}/`) && !text2.includes(`${repo}/`) && !text2.includes(`${elsewhere}/`), `paths: ${name} has ~, <repo> and $TMPDIR, and the look-alike folders unchanged`, wanted.filter(w => !text2.includes(w)).join(' | ') || text2.slice(0, 300));
      }
      assert(r.exitCode === 0 && body.includes('````text\n') && (body.match(/<\/details>/g) ?? []).length === 4, 'a run output holding a fence stays inside its block (the fence is one longer)', r.lines.join('\n'));
      const c = pathCleaner(g.root);
      assert(c(`${home}/x ${home}`) === '~/x ~' && c(`a${home}/x`) === `a${home}/x` && c(`--p=${home}/x`) === '--p=~/x', 'pathCleaner: a whole path start only', c(`${home}/x`));
    } finally { g.cleanup(); }
  }

  // the body size is a warning line, never a refusal (item 58, handover-flow R-9): the host command is always printed
  {
    const g = await makeGoodPacketCopy();
    try {
      const out = join(g.dir, 'ACCOUNT.md'); // the account is the one part no cut can shorten (handover-cmds R-1)
      const original = readFileSync(out, 'utf-8');
      remote(g, 'git@github.com:o/r.git');
      const sizeOf = () => readFileSync(join(g.dir, 'PR_BODY.md'), 'utf-8').length;
      const WARN = /^warning: body: (\d+) characters, over 65536; largest part: account \((\d+) characters\)$/m;
      writeFileSync(out, `${original}\n${'padding line of the account\n'.repeat(2400)}`);
      const r = await draft(g);
      const size = sizeOf();
      const m = WARN.exec(r.lines.join('\n'));
      assert(r.exitCode === 0 && m !== null && Number(m[1]) === size && Number(m[2]) > 65000 && r.lines.filter(l => l.startsWith('warning: body:')).length === 1, 'GitHub: a body over the limit exits 0 and gives one warning line with the size and the largest part', r.lines.join('\n'));
      assert(r.lines.some(l => l.startsWith('next: gh pr create')) && !r.lines.some(l => l.startsWith('fix: ') || l.startsWith('body: ')), 'GitHub: the gh command is printed, no refusal lines', r.lines.join('\n'));
      assert(existsSync(join(g.dir, 'PR_BODY.md')) && NAMES.every(n => existsSync(join(g.dir, 'body', `${n}.md`))), 'the body file and the copies are written');
      remote(g, '/nowhere/bare.git');
      const un = await draft(g);
      assert(un.exitCode === 0 && un.lines.some(l => l.startsWith('next (GitHub): gh pr create')) && un.lines.some(l => l.startsWith('warning: body:')), 'an unknown host: both commands, the warning line, exit 0', un.lines.join('\n'));
      remote(g, 'git@gitlab.com:o/r.git');
      const gl = await draft(g);
      assert(gl.exitCode === 0 && gl.lines.some(l => l.startsWith('next: glab mr create')) && !gl.lines.some(l => l.startsWith('warning: body:')), 'GitLab: the glab command, no size line (no threshold there)', gl.lines.join('\n'));
      // the threshold: 65536 gives no line, 65537 gives one
      remote(g, 'git@github.com:o/r.git');
      let k = 66000; // the account alone is over the limit, so every cut part is empty and the size grows with k one for one
      for (let i = 0; i < 6; i++) {
        writeFileSync(out, `${original}\n${'a'.repeat(k)}\n`);
        await draft(g);
        const d = 65536 - sizeOf();
        if (d === 0) break;
        k += d;
      }
      let t = await draft(g);
      assert(sizeOf() === 65536 && !t.lines.some(l => l.startsWith('warning: body:')) && t.exitCode === 0, 'a body of exactly 65536 characters gets no warning line', `size ${sizeOf()}`);
      writeFileSync(out, `${original}\n${'a'.repeat(k + 1)}\n`);
      t = await draft(g);
      assert(sizeOf() === 65537 && t.lines.some(l => l.startsWith('warning: body: 65537 characters, over 65536; largest part: ')) && t.exitCode === 0, 'a body of 65537 characters gets the warning line', `size ${sizeOf()} ${t.lines.join('|')}`);
      // handover-flow R-8: run outputs share the room the other text leaves under the limit (water-filling)
      {
        const h = await makeGoodPacketCopy();
        const scratch3 = realpathSync(mkdtempSync(join(tmpdir(), 'kg-f15-exp-')));
        try {
          remote(h, 'git@github.com:o/r.git');
          const mk3 = (name: string, content: string) => { const p = join(scratch3, name); writeFileSync(p, content); return p; };
          const att = (name: string, text: string, row: string) => attachFile({ root: h.root, packetDir: h.dir, packet: readPacket(h.dir), remote: 'origin', rows: [row], source: mk3(name, text), steps: `Read ${name}`, by: 'test' });
          const longA = att('long-a.log', Array.from({ length: 5000 }, (_, i) => `a line ${String(i).padStart(5, '0')}`).join('\n').slice(0, 50000), 'EV-1');
          const longB = att('long-b.log', Array.from({ length: 5000 }, (_, i) => `b line ${String(i).padStart(5, '0')}`).join('\n').slice(0, 50000), 'EV-2');
          const shortC = att('short-c.log', 'c'.repeat(1000), 'EV-3');
          await h.resync();
          const hout = join(h.dir, 'ACCOUNT.md');
          const horig = readFileSync(hout, 'utf-8');
          const sizeH = () => readFileSync(join(h.dir, 'PR_BODY.md'), 'utf-8').length;
          const bodyH = () => readFileSync(join(h.dir, 'PR_BODY.md'), 'utf-8');
          await draft(h);
          // the other text (everything but the three outputs) is brought to leave about 5,500 characters
          const other0 = sizeH() - (4000 + 4000 + 1000);
          writeFileSync(hout, `${horig}\n${'p'.repeat(Math.max(0, 65536 - 5500 - other0))}\n`);
          const w8 = await draft(h);
          const b8 = bodyH();
          const cuts = [...b8.matchAll(/first (\d+) of (\d+) characters/g)].map(m => ({ n: Number(m[1]), of: Number(m[2]) }));
          const cutA = cuts.find(c => c.of === 50000 && c.n > 0);
          const cutsLong = cuts.filter(c => c.of >= 49000);
          assert(w8.exitCode === 0 && sizeH() <= 65536 && !w8.lines.some(l => l.startsWith('warning: body:')), 'R-8: GitHub: the written body is at most github_limit and gives no size warning', `${sizeH()} ${w8.lines.join('\n')}`);
          assert(cutsLong.length === 2 && Math.abs(cutsLong[0].n - cutsLong[1].n) <= 14 && /a line \d{5}\n\[cut to fit the host limit: \d+ of 50000 characters shown\]/.test(b8) && cutA !== undefined && cutA.n < 4000 && !cuts.some(c => c.of === 1000) && b8.includes('c'.repeat(1000)), 'R-8: the short output is whole, the two long ones share the rest, each cut at a line end with its notice line, and differ by at most one line', JSON.stringify(cuts));
          assert([longA, longB, shortC].every(r => b8.includes(r.file_sha256 ?? '?')), 'R-8: every output keeps its fingerprint');
          // export-status R-1, R-2, E-1..E-4: pr.body_footer is part of the measured body on every host
          {
            const FOOT = '\u{1F916} Generated with [Claude Code](https://claude.com/claude-code)';
            const setLocal = (v: unknown | undefined) => { const f = join(h.kgDir, 'settings.local.json'); if (v === undefined) rmSync(f, { force: true }); else writeFileSync(f, JSON.stringify({ pr: { body_footer: v } })); };
            const setShared = (v: unknown | undefined) => { const f = join(h.kgDir, 'settings.json'); const j = JSON.parse(readFileSync(f, 'utf-8')); if (v === undefined) delete j.pr.body_footer; else j.pr.body_footer = v; writeFileSync(f, JSON.stringify(j, null, 2)); };
            const footInfo = (r: { info: string[]; lines: string[] }) => [...r.info, ...r.lines].filter(l => l.startsWith('info: pr.body_footer is not a text'));
            const cutsOf = (b: string) => [...b.matchAll(/first (\d+) of (\d+) characters/g)].map(m => ({ n: Number(m[1]), of: Number(m[2]) })).filter(c => c.of >= 49000);
            // no footer: unset and "" give the same bytes, one line end at the end
            setLocal(undefined); await draft(h); const plain = bodyH();
            setLocal(''); const e0 = await draft(h);
            assert(bodyH() === plain && plain.endsWith('\n') && !plain.endsWith('\n\n') && footInfo(e0).length === 0, 'R-2: no footer and footer "" give the same body, ending in one line end', plain.slice(-80));
            // GitHub and an unknown host: the footer is the last line, inside the limit, the outputs still share the room
            for (const url of ['git@github.com:o/r.git', 'git@example.com:o/r.git']) {
              remote(h, url); setLocal(FOOT);
              const w = await draft(h); const b = bodyH(); const c = cutsOf(b);
              assert(b.endsWith(`\n\n${FOOT}\n`) && b.length <= 65536 && !w.lines.some(l => l.startsWith('warning: body:')), `R-1: ${url}: the body ends with the footer, at most 65536 characters, no size warning`, `${b.length} ${b.slice(-120)}`);
              assert(c.length === 2 && Math.abs(c[0].n - c[1].n) <= 1, `R-1: ${url}: the two long outputs share the room within one character`, JSON.stringify(c));
            }
            // E-3: the other text alone is over the limit, with a footer: every output empty, the footer still last
            remote(h, 'git@github.com:o/r.git'); writeFileSync(hout, `${horig}\n${'q'.repeat(70000)}\n`);
            const o3 = await draft(h); const b3 = bodyH();
            assert((b3.match(/first 0 of \d+ characters/g) ?? []).length === 3 && b3.endsWith(`\n\n${FOOT}\n`) && o3.lines.filter(l => l.startsWith('warning: body: ')).length === 1, 'E-3: over the limit with a footer: every output first 0, one warning, the footer last', b3.slice(-120));
            writeFileSync(hout, `${horig}\n${'p'.repeat(Math.max(0, 65536 - 5500 - other0))}\n`);
            // GitLab: the footer ends the body and the outputs keep their cut
            remote(h, 'git@gitlab.com:o/r.git'); await draft(h);
            assert(bodyH().endsWith(`\n\n${FOOT}\n`) && !/first 0 of/.test(bodyH()), 'R-2: GitLab: the body ends with the footer, no extra cut', bodyH().slice(-120));
            remote(h, 'git@github.com:o/r.git');
            // E-1, E-2, E-4 and non-text values (the host does not matter)
            setLocal(`${FOOT}\n\n`); await draft(h);
            assert(bodyH().endsWith(`\n\n${FOOT}\n`) && !bodyH().endsWith('\n\n\n'), 'E-1: trailing line ends of the footer are written once', bodyH().slice(-60));
            setLocal('   '); const e2 = await draft(h);
            assert(bodyH() === plain && footInfo(e2).length === 0, 'E-2: a footer of spaces is no footer and no info line', '');
            setLocal('see {{files}}'); await draft(h);
            assert(bodyH().endsWith('\n\nsee {{files}}\n'), 'E-4: a slot token in the footer is written as it is', bodyH().slice(-60));
            setLocal(42); const n42 = await draft(h);
            assert(bodyH() === plain && footInfo(n42).length === 1, 'R-2: footer 42: no footer and exactly one info line', JSON.stringify(footInfo(n42)));
            // a footer from the shared layer, "" from the local layer: no footer
            setShared(FOOT); setLocal(''); await draft(h);
            assert(bodyH() === plain, 'R-2: shared footer, local "": no footer', bodyH().slice(-60));
            setLocal(undefined); setShared(undefined); await draft(h);
            assert(bodyH() === plain, 'R-2: footer removed again: the body is the plain body', '');
          }
          // R-9: the other text alone is over the limit: every output is empty, one warning, exit 0
          writeFileSync(hout, `${horig}\n${'q'.repeat(70000)}\n`);
          const w9 = await draft(h);
          const b9 = bodyH();
          assert(w9.exitCode === 0 && (b9.match(/first 0 of \d+ characters/g) ?? []).length === 3 && b9.includes('first 0 of 50000 characters') && b9.includes('first 0 of 1000 characters'), 'R-9: every output says first 0 of M characters', b9.slice(0, 300));
          const warn = w9.lines.filter(l => l.startsWith('warning: body: '));
          assert(warn.length === 1 && /^warning: body: \d+ characters, over 65536; largest part: .+ \(\d+ characters\)$/.test(warn[0]) && !w9.info.some(l => l.startsWith('info: body:')) && w9.lines.some(l => l.startsWith('next: gh pr create')), 'R-9: one warning line among the lines, no info line, the host command printed', w9.lines.join('\n'));
          // GitLab: nothing changes (no limit)
          remote(h, 'git@gitlab.com:o/r.git');
          await draft(h);
          assert(!/first 0 of/.test(bodyH()), 'R-8: on GitLab the outputs keep their 4,000-character cut', '');
        } finally { h.cleanup(); rmSync(scratch3, { recursive: true, force: true }); }
      }
    } finally { g.cleanup(); }
  }

  // handover-cmds R-1, R-2: a GitHub body over the limit is cut to fit, the export names the cuts and the footer
  {
    const LIMIT = 65536;
    const cutLine = (r: { lines: string[] }) => r.lines.filter(l => l.startsWith('  body: cut to fit '));
    const runsWithOutput = (t: string) => t.split('\n').filter((l, i, a) => l.startsWith('- run:') && (a[i + 1] ?? '').startsWith('    ')).length;
    // E-3: run output alone makes the difference: only the Test Result is cut, one notice line
    {
      const g = await makeGoodPacketCopy();
      try {
        remote(g, 'git@gitlab.com:o/r.git');
        for (let i = 0; i < 3; i++) await injectRun(g, `make gate-big-${i}`, { tail: Array.from({ length: 300 }, (_, k) => `big output ${i} line ${String(k).padStart(4, '0')} ${'o'.repeat(40)}`).join('\n') });
        await draft(g);
        const whole = Object.fromEntries(NAMES.map(n => [n, copyOf(g, n)]));
        const ph = readPacket(g.dir).handed_over.packet_hash;
        const n = runsWithOutput(whole.EVIDENCE);
        assert(n >= 3, 'cut: the fixture holds the injected runs with output', String(n));
        remote(g, 'git@github.com:o/r.git');
        const r = await draft(g);
        const b = bodyOf(g);
        assert(r.exitCode === 0 && b.length <= LIMIT && !r.lines.some(l => l.startsWith('warning: body:')), 'R-1: run output alone over the limit: the body is at most 65536 characters, no size warning', `${b.length} ${r.lines.join('\n')}`);
        assert(b.includes(`    (output lines of ${n} runs cut to fit the host limit)`) && (b.match(/output lines of \d+ runs cut to fit/g) ?? []).length === 1 && !b.includes('[cut to fit the host limit:') && !b.includes('big output 0 line 0000'), 'R-1: only the Test Result is cut: one notice line, no packet copy and no log cut', b.slice(0, 200));
        assert(cutLine(r).length === 1 && cutLine(r)[0].startsWith(`  body: cut to fit ${LIMIT} characters: `) && cutLine(r)[0].includes(`Test Result run output of ${n} runs`), 'R-1: the export prints one body: cut to fit line naming the Test Result and the number of runs', r.lines.join('\n'));
        assert(NAMES.every(x => copyOf(g, x) === whole[x]) && readPacket(g.dir).handed_over.packet_hash === ph && readFileSync(join(g.dir, 'EVIDENCE.md'), 'utf-8').includes('big output 0 line 0000'), 'R-1: body/ copies, the packet files and the packet hash are the same as without the cut', '');
      } finally { g.cleanup(); }
    }
    // larger copies: the longest copy is cut at a line end and ends with its notice line
    {
      const g = await makeGoodPacketCopy();
      try {
        const out = join(g.dir, 'OUTPUT.md');
        writeFileSync(out, `${readFileSync(out, 'utf-8')}\n${'padding line of the output contract\n'.repeat(2000)}`);
        remote(g, 'git@gitlab.com:o/r.git'); await draft(g);
        const ph = readPacket(g.dir).handed_over.packet_hash;
        const whole = Object.fromEntries(NAMES.map(n => [n, copyOf(g, n)]));
        remote(g, 'git@github.com:o/r.git');
        const r = await draft(g);
        const b = bodyOf(g);
        const m = /padding line of the output contract\n\[cut to fit the host limit: (\d+) of (\d+) characters shown\]/.exec(b);
        assert(r.exitCode === 0 && b.length <= LIMIT && !r.lines.some(l => l.startsWith('warning: body:')) && m !== null && Number(m[2]) === whole.OUTPUT.trimEnd().length && Number(m[1]) < Number(m[2]), 'R-1: an OUTPUT copy over the limit is cut at a line end and ends with the notice line', `${b.length} ${m?.[0]}`);
        assert(cutLine(r).length === 1 && cutLine(r)[0].includes('OUTPUT.md') && !cutLine(r)[0].includes('EPIC.md'), 'R-1: one body: cut to fit line naming only the copy that was cut', r.lines.join('\n'));
        assert(NAMES.every(x => copyOf(g, x) === whole[x]) && readPacket(g.dir).handed_over.packet_hash === ph, 'R-1: the body/ copies and the packet hash stay whole', '');
      } finally { g.cleanup(); }
    }
    // E-1: a body under the limit has no cut line
    {
      const g = await makeGoodPacketCopy();
      try {
        remote(g, 'git@github.com:o/r.git');
        const r = await draft(g);
        assert(cutLine(r).length === 0 && !bodyOf(g).includes('cut to fit'), 'E-1: a body under the limit has no cut line and no notice', r.lines.join('\n'));
      } finally { g.cleanup(); }
    }
    // R-2: the footer line follows pr.body_footer
    {
      const g = await makeGoodPacketCopy();
      try {
        remote(g, 'git@github.com:o/r.git');
        const FOOT_LINE = '  footer: written from pr.body_footer; do not add it again';
        const setFooter = (v: unknown) => { const f = join(g.kgDir, 'settings.local.json'); if (v === undefined) rmSync(f, { force: true }); else writeFileSync(f, JSON.stringify({ pr: { body_footer: v } })); };
        setFooter(undefined);
        assert(!(await draft(g)).lines.some(l => l.startsWith('  footer:')), 'R-2: no footer setting: no footer line');
        setFooter('closing line');
        const w = await draft(g);
        assert(w.lines.filter(l => l === FOOT_LINE).length === 1 && w.lines.indexOf(FOOT_LINE) > 0 && w.lines[w.lines.indexOf(FOOT_LINE) - 1].startsWith('  body: '), 'R-2: a footer setting: one footer line right after the body line', w.lines.join('\n'));
        setFooter(42);
        assert(!(await draft(g)).lines.some(l => l.startsWith('  footer:')), 'E-4: a footer that is not a text: no footer line');
        setFooter('   ');
        assert(!(await draft(g)).lines.some(l => l.startsWith('  footer:')), 'R-2: a footer of spaces: no footer line');
      } finally { g.cleanup(); }
    }
  }

  // handover-cmds R-3: a missing or untouched account gives one line, not one per placeholder
  {
    const g = await makeGoodPacketCopy();
    try {
      const acc = join(g.dir, 'ACCOUNT.md');
      const accLines = (ls: string[]) => ls.filter(l => l.includes('ACCOUNT.md') && /\bP3\b/.test(l));
      const ONE = 'ACCOUNT.md is not written yet';
      unlinkSync(acc);
      const l1 = await runLint({ root: g.root, complete: true, sessionId: '', userFile: userFileOf(g), env: {} });
      assert(accLines(l1.lines).length === 1 && accLines(l1.lines)[0].includes(ONE) && existsSync(acc), 'R-3: lint --complete with no ACCOUNT.md: exactly one account line', l1.lines.join('\n'));
      const l2 = await runLint({ root: g.root, complete: true, sessionId: '', userFile: userFileOf(g), env: {} });
      assert(accLines(l2.lines).length === 1 && accLines(l2.lines)[0].includes(ONE) && !l2.lines.some(l => /\bA[123]\b/.test(l) && l.includes('ACCOUNT.md')), 'R-3: lint --complete with the file still equal to the template: exactly one account line, no risk lines', l2.lines.join('\n'));
      const e1 = await runExport({ root: g.root, draft: true, sessionId: '', userFile: userFileOf(g), env: {} });
      assert(accLines(e1.lines).length === 1 && accLines(e1.lines)[0].includes(ONE), 'R-3: export --draft: exactly one account line', e1.lines.join('\n'));
      const e2 = await runExport({ root: g.root, draft: false, sessionId: '', userFile: userFileOf(g), env: {} });
      assert(e2.exitCode === 1 && accLines(e2.lines).length === 1, 'R-3: a non-draft export still fails on the account line', `${e2.exitCode} ${e2.lines.join('\n')}`);
      // one placeholder left: that placeholder's own line
      writeFileSync(acc, readFileSync(acc, 'utf-8').replace(/<[^<>\n]+>/g, 'Written.').replace('Written.', '<one short paragraph: what this change does and why it was made>'));
      const l3 = await runLint({ root: g.root, complete: true, sessionId: '', userFile: userFileOf(g), env: {} });
      assert(accLines(l3.lines).length === 1 && accLines(l3.lines)[0].includes('placeholder <one short paragraph') && !accLines(l3.lines)[0].includes(ONE), 'R-3: one placeholder left: that placeholder\'s line', l3.lines.join('\n'));
    } finally { g.cleanup(); }
  }

  // export-status R-2: on a small fixture with no cut, the footer is the no-footer body with its last line end replaced by a blank line, the footer and one line end
  {
    const sm = await makeGoodPacketCopy();
    try {
      remote(sm, 'git@github.com:o/r.git');
      await draft(sm); const plain = bodyOf(sm);
      const F = 'closing line';
      writeFileSync(join(sm.kgDir, 'settings.local.json'), JSON.stringify({ pr: { body_footer: F } }));
      await draft(sm);
      assert(bodyOf(sm) === `${plain.replace(/\n$/, '')}\n\n${F}\n`, 'R-2: small fixture: the body with a footer is the plain body plus a blank line, the footer and one line end', bodyOf(sm).slice(-80));
    } finally { sm.cleanup(); }
  }

  // the secret check (item 59): GitHub's masked values and a quoted path do not warn; every real match still does
  {
    const g = await makeGoodPacketCopy();
    const scratch2 = realpathSync(mkdtempSync(join(tmpdir(), 'kg-secret-exp-')));
    try {
      remote(g, 'git@github.com:o/r.git');
      const HOME = '/home/runner/work/_temp/a53dc2db-a45a-43c5-ab67-807da39854e8';
      const attachText = (name: string, content: string) => {
        const p = join(scratch2, name); writeFileSync(p, content);
        return attachFile({ root: g.root, packetDir: g.dir, packet: readPacket(g.dir), remote: 'origin', rows: ['EV-1'], source: p, steps: 'Read the log', by: 'test' }).file_name ?? '';
      };
      const quiet: Record<string, string> = {
        'q1.log': '  token: ***\n', 'q2.log': 'token=***\n', 'q3.log': 'token = basic ***\n',
        'q4.log': '[command]/usr/bin/git config --local http.https://github.com/.extraheader AUTHORIZATION: basic ***\n',
        'q5.log': `Temporarily overriding HOME='${HOME}' before making global git config changes\n`,
        'q6.log': `Temporarily overriding HOME="${HOME}" before making global git config changes\n`,
        'q7.log': 'Authorization: Bearer ***\n',
        // E-17: five lines of CI run 49478723202 (gh run view --log): job TAB step TAB timestamp text
        'q8.log': [
          'suite\tRun actions/checkout@v4\t2026-12-15T06:22:45.5406138Z   token: ***',
          `suite\tRun actions/checkout@v4\t2026-12-15T06:22:45.7763165Z Temporarily overriding HOME='${HOME}' before making global git config changes`,
          'suite\tRun actions/checkout@v4\t2026-12-15T06:22:45.9206589Z [command]/usr/bin/git config --local http.https://github.com/.extraheader AUTHORIZATION: basic ***',
          'suite\tRun actions/setup-node@v4\t2026-12-15T06:22:46.7954501Z   token: ***',
          "suite\tPost Run actions/checkout@v4\t2026-12-15T06:26:29.9983149Z Temporarily overriding HOME='/home/runner/work/_temp/bf844aa0-7d48-43ea-8df8-22b770b394ac' before making global git config changes",
        ].join('\n') + '\n',
        // E-4: the rule sentence and a certificate are not secrets
        'q9.log': 'the -----BEGIN rule\n', 'q10.log': '-----BEGIN CERTIFICATE-----\n',
        // knowle-1csz67m E-1: passing test lines, and placeholders
        'q11.log': '  ✅ E-3: with a token: Accept and Reject buttons\n',
        'q12.log': '  ✅ E-4: first stdout line is the address with #token= of 32 hex characters\n',
        'q13.log': '  ✅ E-3: got token: ghp_abc123\n', 'q14.log': '✓ password: in a header\n', 'q15.log': 'ok 7 - secret: masked\n',
        // lint-agree-c6 R-9: an unquoted folder path after = is no secret (item 59 had kept it loud: HOME=/home/runner/...)
        'q19.log': `HOME=${HOME}\n`,
        'q16.log': 'token=…\n', 'q17.log': 'token=<value>\n', 'q18.log': 'token=\n',
      };
      const loud: Record<string, string> = {
        'w1.log': 'password: hunter2 ***\n', 'w2.log': 'token: *** abc123\n', 'w3.log': 'token=*** abc123\n', 'w4.log': 'token: two words ***\n',
        'w5.log': 'token: ghp_0123456789abcdefghij\n', 'w7.log': 'KEY="AbCdEfGhIjKlMnOpQrStUvWxYz012345"\n',
        'w8.log': 'token: *** password: x\n', 'w9.log': '-----BEGIN PRIVATE KEY-----\n',
        'w10.log': `  token: ***\nrequest header: Authorization: Bearer abc.def\n`,
        'w13.log': '-----BEGIN RSA PRIVATE KEY-----\n', 'w14.log': '    -----BEGIN OPENSSH PRIVATE KEY-----\n',
        'w15.log': '-----BEGIN PGP PRIVATE KEY BLOCK-----\n',
        'w11.log': `HOME='${HOME}\n`, 'w12.log': `HOME='${HOME}"\n`,
        'w16.log': '  ✅ E-3: token=ghp_abc123\n', 'w17.log': '  ❌ E-1: got token: ghp_abc123\n', 'w18.log': 'not ok 7 - token: ghp_abc123\n',
        'w19.log': 'okay token: ghp_abc123\n', 'w20.log': 'token= abc123\n', 'w21.log': 'token=...abc\n', 'w22.log': 'token=<v>x\n',
        'w23.log': '  ✅ E-2: build HASH=AbCdEfGhIjKlMnOpQrStUvWxYz012345\n', 'w24.log': '  ✅ -----BEGIN PRIVATE KEY-----\n',
        'w25.log': '  ✅ E-3: got token: ghp_0123456789abcdefghij\n  ✅ E-9: x=AbCdEfGhIjKlMnOpQrStUvWxYz0123456\n',
      };
      const names: Record<string, string> = {};
      for (const [n, c] of [...Object.entries(quiet), ...Object.entries(loud)]) names[n] = attachText(n, c);
      const r = await draft(g);
      const warned = (n: string) => r.lines.some(l => l.startsWith('warning:') && l.includes('looks like it holds a secret') && l.includes(names[n]));
      for (const n of Object.keys(quiet)) assert(!warned(n), `no warning: case ${n}`, r.lines.filter(l => l.includes(names[n])).join('\n'));
      for (const n of Object.keys(loud)) assert(warned(n), `still warns: case ${n}`);
    } finally { g.cleanup(); rmSync(scratch2, { recursive: true, force: true }); }
  }
}

// ---------- knowle-1csz67m E-1: the one scanner function, direct (export warning and lint X6 call it) ----------
console.error('\n📋 looksLikeSecret: passing test lines and placeholders (1csz67m)');
{
  const quietLines = [
    '  ✅ E-3: got token: ghp_0123456789abcdefghij0123456789abcd', 'open the printed address (with #token=...), press Reject',
    'ok 12 - password: masked', '✔ secret: shown', 'token=<value>', 'token=<a-b_1>',
  ];
  const loudLines = ['token=<v>x', 'token=<v>1', 'token=<v>+', 'token=<v>-', 'token=<>', 'token=<a b>', 'not ok 7 - token: ghp_abc123', 'ok7 token: ghp_abc123', 'ok 7x token: ghp_abc123', 'token=...abc'];
  quietLines.forEach((l, i) => assert(!looksLikeSecret(l), `scanner quiet: line ${i + 1}`));
  loudLines.forEach((l, i) => assert(looksLikeSecret(l), `scanner loud: line ${i + 1}`));
  // lint-agree-c6 R-9 / E-9: a folder path after an equals sign is not a secret, quoted or not; every other long value is
  const path = '/var/folders/zz/abcdefghijklmnopqrstuvwxyz0123456789/T';
  [`TMPDIR=${path}`, `OUT = ${path}`, `OUT="${path}"`, `OUT='${path}'`].forEach((l, i) => assert(!looksLikeSecret(l), `R-9: a folder path value is quiet: form ${i + 1}`));
  const hex = '0123456789abcdef0123456789abcdef01';
  ['token=abc123', `ID=${hex}`, `ID="${hex}"`, `OUT="${path}`, `OUT='${path}`].forEach((l, i) => assert(looksLikeSecret(l), `E-9: still loud: form ${i + 1}`));
}

// ---------- dogfood-5 (knowle-og86vs4): GitLab uploads and the read-back (R-3 to R-6, E-3 to E-6) ----------
console.error('\n📋 GitLab evidence uploads (aw)');
{
  const g = await makeGoodPacketCopy();
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'kg-aw-')));
  const stubs = join(scratch, 'bin'); mkdirSync(stubs);
  const marker = join(scratch, 'marker');
  for (const n of ['glab', 'gh']) writeExe(join(stubs, n), `#!/bin/sh\necho ${n} >> '${marker}'\n`);
  rmSync(marker, { force: true }); // writeExe warms each stand-in by running it once; only a start after this line counts
  const CANARY = 'canary-token-5f3a9';
  const env = { ...g.env, PATH: `${stubs}:${g.env.PATH ?? process.env.PATH}`, GITLAB_TOKEN: CANARY, GITHUB_TOKEN: CANARY, GH_TOKEN: CANARY };
  const cli = (args: string[]) => { const r = spawnSync(TSX, [CLI, 'pr', 'export', ...args], { cwd: g.root, env, encoding: 'utf-8' }); return { status: r.status, out: r.stdout ?? '', err: r.stderr ?? '' }; };
  const walk = (d: string): string[] => readdirSync(d).flatMap(n => { const f = join(d, n); return statSync(f).isDirectory() ? walk(f) : [f]; });
  try {
    const mk = (name: string, content: string | Buffer) => { const q = join(scratch, name); writeFileSync(q, content); return q; };
    const attach = (source: string, rows: string[], steps: string) => attachFile({ root: g.root, packetDir: g.dir, packet: readPacket(g.dir), remote: 'origin', rows, source, steps, by: 'test' });
    const shot = attach(mk('shot.png', 'png'), ['EV-1'], 'Open the app');
    const bundle = attach(mk('bundle.zip', 'zip'), ['EV-2'], 'Zip the report');
    attach(mk('run.log', 'GET /export 200\n'), ['EV-3'], 'Read the log');
    const spaced = attach(mk('a b.png', 'png2'), ['EV-4'], 'Open the second screen');
    await g.resync();
    gitc(g.root, 'remote', 'set-url', 'origin', 'git@gitlab.com:o/r.git');
    const base = (rec: { file_name?: string }) => (rec.file_name ?? '').replace(/^evidence\//, '');
    const upLine = (rec: { file_name?: string }) => `next: glab api projects/:fullpath/uploads --form 'file=@${join(g.dir, rec.file_name ?? '')}' >> '${join(g.dir, 'uploads.json')}'`;
    // E-3: three linked files (png, zip, second png), the log is inlined
    let r = cli([]);
    assert(r.status === 0, 'E-3: a ready GitLab export succeeds', r.out + r.err);
    assert(r.out.includes('warning: 3 evidence files are linked by a link that does not open on GitLab yet; upload them, then read the answers back'), 'E-3: one count warning', r.out);
    assert([shot, bundle, spaced].every(f => r.out.split('\n').includes(upLine(f))) && r.out.split('\n').filter(l => l.startsWith('next: glab api ')).length === 3 && !r.out.split('\n').some(l => l.startsWith('next: glab api') && l.includes('run.log')), 'E-3: one upload line per linked file (three), never for the inlined log', r.out);
    assert(r.out.split('\n').includes(`next: kg change export --uploads '${join(g.dir, 'uploads.json')}'`), 'E-3: the read-back line', r.out);
    const create = r.out.split('\n').find(l => l.startsWith('next: glab mr create')) ?? '';
    assert(create !== '' && !create.includes(`--attach '${join(g.dir, 'evidence')}`) && create.includes(`--attach '${join(g.dir, 'body', 'EPIC.md')}'`), 'E-3: glab mr create keeps the copies and drops the evidence --attach', create);
    assert(r.out.indexOf('warning: 3 evidence') < r.out.indexOf('next: glab api') && r.out.indexOf('next: kg change export --uploads') < r.out.indexOf('next: glab mr create'), 'E-3: order: warning, uploads, read-back, host command');
    // E-4: the answers file in GitLab's format
    const sName = base(shot); const bName = base(bundle); const spName = base(spaced);
    const answers = [
      JSON.stringify({ alt: 'shot', url: `/uploads/aa11/${sName}`, full_path: `/o/r/uploads/aa11/${sName}`, markdown: `![shot](/uploads/aa11/${sName})` }, null, 2),
      JSON.stringify({ url: '/uploads/zz00/unrelated.png' }),
      `${JSON.stringify({ url: `/uploads/b1/${bName}` })}${JSON.stringify({ url: `/uploads/b2/${bName}` })}`,
      JSON.stringify({ url: `/uploads/cc22/${spName.replace(/[^A-Za-z0-9._+-]/g, '_')}` }, null, 2),
    ].join('\n');
    const up = join(g.dir, 'uploads.json');
    writeFileSync(up, `${answers}\n`);
    r = cli(['--uploads', up]);
    assert(r.status === 0, 'E-4: the read-back export succeeds', r.out + r.err);
    assert(r.err.includes('info: uploads: unrelated.png is not linked by the change text; ignored') || r.out.includes('info: uploads: unrelated.png is not linked by the change text; ignored'), 'E-4: an answer for no linked file is an info line', r.out + r.err);
    let body = readFileSync(join(g.dir, 'PR_BODY.md'), 'utf-8');
    const kept = readPacket(g.dir) as unknown as { uploads?: { file_name: string; sha256: string; url: string; at: string }[] };
    assert(body.includes(`](/uploads/aa11/${sName})`) && body.includes(`](/uploads/b2/${bName})`) && !body.includes('/uploads/b1/') && body.includes(`](/uploads/cc22/`), 'E-4: each linked file links by its upload url; the second answer for a file wins; the stored-name rule matches', body);
    assert(!body.includes(`](./${shot.file_name})`) && !body.includes(`](./${bundle.file_name})`), 'E-4: no ./evidence/ link is left for them');
    assert(kept.uploads?.length === 3 && kept.uploads.every(u => /^[0-9a-f]{64}$/.test(u.sha256) && u.at && u.url.startsWith('/uploads/')) && kept.uploads.find(u => u.file_name === bundle.file_name)?.url === `/uploads/b2/${bName}`, 'E-4: packet.json keeps file name, sha256, url and time for each', JSON.stringify(kept.uploads));
    assert(!r.out.includes('next: glab api') && !/evidence files are linked/.test(r.out), 'E-4: every linked file has a kept address: no upload line, no count warning', r.out);
    r = cli(['--url', 'https://gitlab.com/o/r/-/merge_requests/9']);
    assert(r.status === 0 && !r.out.includes('next: glab api') && !/evidence files are linked/.test(r.out), 'E-4: a later export with --url reuses the kept urls: no upload line', r.out + r.err);
    assert(readFileSync(join(g.dir, 'PR_BODY.md'), 'utf-8').includes(`](/uploads/aa11/${sName})`), 'E-4: and the body keeps the same links');
    // a changed file and a new file need uploads again
    const shot2 = attach(mk('shot.png', 'png-changed'), ['EV-1'], 'Open the app again');
    const extra = attach(mk('extra.pdf', 'pdf'), ['EV-5'], 'Run the QC suite');
    await g.resync();
    r = cli(['--url', 'https://gitlab.com/o/r/-/merge_requests/9']);
    const lines2 = r.out.split('\n');
    assert(lines2.includes('warning: 2 evidence files are linked by a link that does not open on GitLab yet; upload them, then read the answers back') && lines2.includes(upLine(shot2)) && lines2.includes(upLine(extra)) && lines2.filter(l => l.startsWith('next: glab api')).length === 2, 'E-4: after one file changed and one was added, the warning says 2 and exactly those two get upload lines', r.out + r.err);
    assert(lines2.includes(`next: kg change export --uploads '${up}' --url 'https://gitlab.com/o/r/-/merge_requests/9'`), 'E-4: the read-back line carries --url once the packet has an address', r.out);
    // E-5: a broken answers file stops and writes nothing
    const snap = () => `${readFileSync(join(g.dir, 'packet.json'), 'utf-8')}\n${readFileSync(join(g.dir, 'PR_BODY.md'), 'utf-8')}`;
    const before = snap();
    writeFileSync(up, `${JSON.stringify({ url: `/uploads/q1/${base(shot2)}`, alt: 'x' }, null, 2)}\nglab: 401 Unauthorized\n${JSON.stringify({ url: `/uploads/q2/${base(extra)}` })}\n`);
    r = cli(['--uploads', up]);
    assert(r.status === 1 && `${r.out}${r.err}`.includes('uploads: answer 2 (line 5): ') && `${r.out}${r.err}`.includes('| fix: remove this answer from the file and run its upload command again'), 'E-5: glab error text on line 5: answer 2 (line 5) with the fix', r.out + r.err);
    assert(snap() === before, 'E-5: packet.json and the body are unchanged');
    writeFileSync(up, '{"message":"401 Unauthorized"}\n');
    r = cli(['--uploads', up]);
    assert(r.status === 1 && `${r.out}${r.err}`.includes('uploads: answer 1 (line 1): ') && snap() === before, 'E-5: an object with no url field is answer 1, nothing written', r.out + r.err);
    writeFileSync(up, 'not json\n');
    r = cli(['--uploads', up]);
    assert(r.status === 1 && `${r.out}${r.err}`.includes('uploads: answer 1 (line 1): ') && snap() === before, 'E-5: text that is not an object is answer 1 line 1', r.out + r.err);
    r = cli(['--uploads', join(g.dir, 'nope.json')]);
    assert(r.status === 1 && `${r.out}${r.err}`.includes('not found'), 'E-5: a missing file exits 1 with "not found"', r.out + r.err);
    writeFileSync(up, '');
    r = cli(['--uploads', up]);
    assert(r.status === 0, 'E-5: an empty file is zero answers and the export runs', r.out + r.err);
    // E-6: no process of a host was started, no token reached an output or a file
    assert(!existsSync(marker), 'E-6: the stand-in glab and gh were never started');
    const leaked = walk(g.dir).filter(f => readFileSync(f).includes(CANARY));
    assert(leaked.length === 0 && !r.out.includes(CANARY) && !r.err.includes(CANARY), 'E-6: the canary token appears in no file or output', leaked.join(', '));
    // E-6: GitHub and unknown hosts print no upload line
    for (const url of ['git@github.com:o/r.git', '/nowhere/bare.git']) {
      gitc(g.root, 'remote', 'set-url', 'origin', url);
      const o2 = cli(['--draft']);
      assert(o2.status === 0 && !/glab api|--uploads|evidence files are linked/.test(o2.out), `E-6: ${url} prints no upload line or count warning`, o2.out + o2.err);
    }
    assert(!existsSync(marker), 'E-6: still no host program started');
  } finally { g.cleanup(); rmSync(scratch, { recursive: true, force: true }); }
}

// knowle-qmv1pu3 R-7: the module impact table in the change body (gate 3)
console.error('\n📋 the module impact block (R-7)');
{
  const setSwitch = (g: GoodPacket, on: boolean): void => {
    const f = join(g.kgDir, 'settings.json'); const s = JSON.parse(readFileSync(f, 'utf-8'));
    if (on) s.modules = { impact: 'on' }; else delete s.modules;
    writeFileSync(f, JSON.stringify(s, null, 2));
  };
  const bodyAfterDraft = async (g: GoodPacket): Promise<string> => { await runExport({ root: g.root, draft: true, sessionId: '', userFile: userFileOf(g), env: {} }); return readFileSync(join(g.dir, 'PR_BODY.md'), 'utf-8'); };
  const ROW = '| M01 Export | unchanged | the export rules still hold |';
  const MD = `# Module impact\n\nOne row per module the change touches.\n\n| Module | Verdict | Reason |\n| --- | --- | --- |\n${ROW}\n`;
  const g = await makeGoodPacketCopy();
  try {
    writeFileSync(join(g.dir, 'modules.md'), MD);
    setSwitch(g, true);
    const body = await bodyAfterDraft(g);
    const at = body.indexOf('## Module impact');
    assert(at > body.indexOf('Text for summary.') && at < body.indexOf('## Packet files') && body.includes(`## Module impact\n\n| Module | Verdict | Reason |\n| --- | --- | --- |\n${ROW}`), 'R-7: ## Module impact and the table sit after the account text, before ## Packet files', body.slice(0, 500));
    setSwitch(g, false);
    assert(!(await bodyAfterDraft(g)).includes('Module impact'), 'R-7: the switch off gives no block');
    setSwitch(g, true);
    writeFileSync(join(g.dir, 'modules.md'), '# Module impact\n\n| Module | Verdict | Reason |\n| --- | --- | --- |\n');
    assert(!(await bodyAfterDraft(g)).includes('Module impact'), 'R-7: a record with no rows gives no block');
    writeFileSync(join(g.dir, 'modules.md'), MD);
    rmSync(join(g.dir, 'modules.md'));
    assert(!(await bodyAfterDraft(g)).includes('Module impact'), 'R-7: no modules.md gives no block');
    writeFileSync(join(g.dir, 'modules.md'), MD);
    rmSync(join(g.root, 'docs'), { recursive: true });
    assert(!(await bodyAfterDraft(g)).includes('Module impact'), 'R-5: no module map gives no block even when a record is left');
    gitc(g.root, 'checkout', '-q', '--', 'docs');
    // a body text with no {{account}} slot: the block follows the body text, before the footer
    writeFileSync(join(g.dir, 'modules.md'), MD);
    const o = await openPacket({ root: g.root, packetId: g.id, sessionId: '', userFile: userFileOf(g), env: {}, parse: true });
    const name = o.set.set.pr_body as string;
    o.set.texts[name] = o.set.texts[name].replace('{{account}}\n\n', '');
    const { writePrBody } = await import('../src/pr/pr-body.js');
    writePrBody(o, 'gh');
    const b2 = readFileSync(join(g.dir, 'PR_BODY.md'), 'utf-8');
    assert(b2.includes('## Module impact') && b2.indexOf('## Module impact') > b2.indexOf('## Packet files'), 'R-7: a body text with no {{account}} slot gets the block after the body text', b2.slice(0, 300));
  } finally { g.cleanup(); }
}

// R-6: a failing line prints its label, and a CI log scanner reads that line: no label may look like a secret
const flagged = labels.find(l => looksLikeSecret(`  ❌ ${l}`));
assert(flagged === undefined, 'no label looks like a secret, read as a failing line', labels.filter(l => looksLikeSecret(`  ❌ ${l}`)).join(' | '));
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
