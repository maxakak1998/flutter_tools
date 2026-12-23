#!/usr/bin/env npx tsx
/**
 * Part A (sub-project 2): reading a bead without starting a daemon (spec 4.1).
 * A fake daemon (node http on 127.0.0.1:0) stands in for the real one. Temp folders only.
 * Run with CLAUDE_CODE_SESSION_ID unset: `CLAUDE_CODE_SESSION_ID= npx tsx scripts/pr-bead-test.ts`.
 */
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync, readFileSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { createServer, type Server } from 'http';
import { createHash } from 'crypto';
import { readBead, splitBeadContent } from '../src/pr/bead.js';
import { hasRule } from './fixtures/rule-id.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'kg-pr-bead-')));
const kgDir = join(tmp, '.knowledge-graph');
mkdirSync(join(kgDir, 'sync', 'chunks'), { recursive: true });
const project = { kgDir, projectId: 'proj-1' };
const SYNC_CONTENT = 'Bulk export\n\n# Problem\nOne by one today.';
writeFileSync(join(kgDir, 'sync', 'chunks', 'a.json'), JSON.stringify({ sync_id: 'a', version: 3, content: SYNC_CONTENT, issue_ref: 'upcozm-abc1234', category: 'issue', source: 'https://tracker/FT-1' }));
writeFileSync(join(kgDir, 'sync', 'chunks', 'b.json'), JSON.stringify({ sync_id: 'b', version: 1, content: 'ghost', issue_ref: '', category: 'issue' }));
writeFileSync(join(kgDir, 'sync', 'chunks', 'broken.json'), '{ not json');

async function fakeDaemon(handler: (method: string, params: any) => { result?: unknown; error?: { message: string } }, projectId = 'proj-1'): Promise<Server> {
  const server = createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/health') { res.end(JSON.stringify({ status: 'ok', project_id: projectId })); return; }
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => { const m = JSON.parse(body); res.end(JSON.stringify({ jsonrpc: '2.0', id: m.id, ...handler(m.method, m.params) })); });
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', () => r()));
  const addr = server.address();
  writeFileSync(join(kgDir, 'daemon.port'), String(typeof addr === 'object' && addr ? addr.port : 0));
  return server;
}

try {
  const split = splitBeadContent('T\n\nline 1\n\nline 2');
  assert(split.title === 'T' && split.description === 'line 1\n\nline 2', 'splitBeadContent splits at the first blank line');
  assert(splitBeadContent('only title').description === '', 'a bead without description');

  // sync folder, no daemon, no session id
  let r = await readBead(project, 'upcozm-abc1234', '');
  assert(r.bead?.via === 'sync' && r.bead.version === 3 && r.bead.source === 'https://tracker/FT-1', 'read from the sync folder');
  assert(r.bead?.contentSha256 === createHash('sha256').update(SYNC_CONTENT).digest('hex'), 'content hash = sha256 hex of the content');
  assert(r.bead?.title === 'Bulk export' && r.bead.description.startsWith('# Problem'), 'title and description');
  assert(r.info.some(l => l.startsWith('info: bead read from the sync folder')), 'the sync-folder info line is returned');
  assert((await readBead(project, 'upcozm-nope000', '')).bead === null, 'an unknown ref is null; a no-ref chunk and a broken file are skipped');

  // healthy daemon + session id -> through the daemon (its content wins over a lagging sync file)
  const calls: any[] = [];
  let server = await fakeDaemon((method, params) => {
    calls.push({ method, params });
    if (params.issue_ref === 'upcozm-abc1234') return { result: { issue: { issue_ref: 'upcozm-abc1234', title: 'Bulk export', version: 4, content: 'Bulk export\n\nEdited, not yet exported.' }, linked: [], attachments: [] } };
    return { error: { message: `Issue not found: ${params.issue_ref}` } };
  });
  r = await readBead(project, 'upcozm-abc1234', 'sess-1');
  assert(r.bead?.via === 'daemon' && r.bead.version === 4 && r.bead.description === 'Edited, not yet exported.', 'read through a healthy daemon when a session id is known');
  assert(calls[0]?.method === 'issue_show' && calls[0]?.params.client_session_id === 'sess-1', 'issue_show is called with client_session_id');
  assert(r.info.length === 0, 'no info line when read through the daemon');
  assert((await readBead(project, 'upcozm-nope000', 'sess-1')).bead === null, 'daemon "Issue not found" -> null');
  r = await readBead(project, 'upcozm-abc1234', '');
  assert(r.bead?.via === 'sync', 'no session id: the sync folder even with a daemon up');
  server.close();

  // a daemon of another project is not used
  server = await fakeDaemon(() => ({ result: {} }), 'other-project');
  r = await readBead(project, 'upcozm-abc1234', 'sess-1');
  assert(r.bead?.via === 'sync' && r.info.length === 1, 'project_id mismatch: falls back to the sync folder');
  server.close();
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
// ---------- the bead's source comes from issue_show (there is no approval, KG decision 07a5a90c) ----------
{
  const tmp3 = realpathSync(mkdtempSync(join(tmpdir(), 'kg-bead-source-')));
  const kg3 = join(tmp3, '.knowledge-graph');
  mkdirSync(join(kg3, 'sync', 'chunks'), { recursive: true });
  const project3 = { kgDir: kg3, projectId: 'proj-3' };
  const content = 'Bulk export\n\n# Problem\nSlow.';
  let srv: Server | null = null;
  try {
    writeFileSync(join(kg3, 'sync', 'chunks', 'b3.json'), JSON.stringify({ sync_id: 'b3', issue_ref: 'upcozm-apr0001', content, version: 2, source: 'prompt', issue_approval: '{"by":"old","at":"x","content_sha256":"y"}' }));
    let b = (await readBead(project3, 'upcozm-apr0001', '')).bead!;
    assert(b.source === 'prompt' && !('approval' in b), 'a stored issue_approval is ignored: the bead has no approval field');
    srv = createServer((req, rsp) => {
      if (req.method === 'GET' && req.url === '/health') { rsp.end(JSON.stringify({ status: 'ok', project_id: 'proj-3' })); return; }
      let body = ''; req.on('data', c => { body += c; });
      req.on('end', () => {
        const m = JSON.parse(body);
        rsp.end(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { issue: { issue_ref: 'upcozm-apr0001', version: 5, content, source: 'https://tracker/FT-9' } } }));
      });
    });
    await new Promise<void>(r => srv!.listen(0, '127.0.0.1', () => r()));
    const addr = srv.address();
    writeFileSync(join(kg3, 'daemon.port'), String(typeof addr === 'object' && addr ? addr.port : 0));
    b = (await readBead(project3, 'upcozm-apr0001', 'sess-3')).bead!;
    assert(b.via === 'daemon' && b.source === 'https://tracker/FT-9' && b.version === 5, 'through the daemon: source and version from issue_show');
  } finally { srv?.close(); rmSync(tmp3, { recursive: true, force: true }); }
}

// ---------- sub-project 3 (task A6): bead rules on real packets (spec 14.4) ----------
{
  const { makeGoodPacketCopy } = await import('./fixtures/pr-fixture.js');
  const { createPacket, readPacket, writePacket, openPacket } = await import('../src/pr/packet-store.js');
  const { runLint } = await import('../src/pr/lint.js');
  const { captureRun, syncEvidence } = await import('../src/pr/evidence.js');
  const { effectiveModes } = await import('../src/pr/templates.js');
  const { getSetting } = await import('../src/pr/settings.js');
  const { gitc, commitAll } = await import('./fixtures/pr-git.js');
  const { cpSync } = await import('fs');
  const S1 = ['AC-1', 'BR-1', 'BR-2'];
  const S2 = ['AC-2', 'BR-3'];
  // packet 1 delivers S1 and says that feat/bulk-later carries S2
  const g = await makeGoodPacketCopy({ scope: S1, related: [{ ref: 'feat/bulk-later', relation: 'follows', carries: S2 }] });
  try {
    const userFile = join(g.home, '.knowledge-graph', 'knowledge.json');
    const lint = (id: string) => runLint({ root: g.root, packetId: id, complete: true, sessionId: '', userFile, env: {} });
    let r = await lint(g.id);
    assert(r.exitCode === 0, 'packet 1 of a bead (scope S1, carries S2) lints clean', r.lines.join('; '));
    // packet 2, on another branch, delivers S2 and says packet 1's branch carries S1
    gitc(g.root, 'checkout', '-q', '-b', 'feat/bulk-later', 'main');
    writeFileSync(join(g.root, 'lib', 'export.dart'), 'void exportInvoices() { /* later part */ }\n');
    commitAll(g.root, `later part\n\nRefs: ${g.beadRef}`);
    const set = g.set();
    const bead = (await readBead(g.project(), g.beadRef, '')).bead!;
    const modeFiles = effectiveModes(set, getSetting(g.settings(), 'pr.gate.modes')).full;
    const p2 = createPacket(g.kgDir, { id: 'bulk-later', mode: 'full', branch: 'feat/bulk-later', target: 'main', bead, scope: S2, set, modeFiles, architectDocs: ['docs/architect'] });
    for (const f of ['OUTPUT.md', 'TODO.md', 'ACCOUNT.md', 'sources.json']) cpSync(join(g.dir, f), join(p2.dir, f));
    const pk = readPacket(p2.dir); pk.related = [{ ref: 'feat/bulk-export', relation: 'related', carries: S1 }]; writePacket(p2.dir, pk);
    const runs: Array<[string[], string[]]> = [[['EV-1', 'EV-3'], ['make', 'gate', 'TEST=test/export_test.dart']], [['EV-2', 'EV-4', 'EV-5'], ['make', 'gate']]];
    for (const [rows, argv] of runs) await captureRun({ root: g.root, packetDir: p2.dir, packet: readPacket(p2.dir), remote: 'origin', rows, argv, allowDirty: false, tailLines: 2 });
    await syncEvidence(await openPacket({ root: g.root, packetId: 'bulk-later', sessionId: '', userFile, env: {}, parse: true }), '');
    r = await lint('bulk-later');
    assert(r.exitCode === 0, 'packet 2 of the same bead (scope S2, carries S1) lints clean', r.lines.join('; '));
  } finally { g.cleanup(); }
}

// ---------- sub-project 3 (task A8): kg pr epic check ----------
{
  const { makePrProject, writeBead, epicDescription, FIX_TITLE } = await import('./fixtures/pr-fixture.js');
  const fx = makePrProject({ prefix: 'kg-epic-check-' });
  try {
    const set = fx.set();
    writeBead(fx.kgDir, 'upcozm-epc0001', FIX_TITLE, epicDescription(set));
    let r = fx.kg(['pr', 'epic', 'check', 'upcozm-epc0001']);
    assert(r.status === 0 && r.out.includes('ok: bead upcozm-epc0001'), 'a good bead passes without a daemon (sync folder only)', r.out + r.errOut);
    assert(r.errOut.includes('info: bead read from the sync folder') && !hasRule(r.errOut, 'B2'), 'the sync-folder read is an info line and no approval line is printed', r.errOut);

    const first = set.roles[set.set.bead].sections![0].heading;
    const desc = epicDescription(set);
    const afterFirst = desc.slice(desc.indexOf(first) + first.length + 1);
    writeBead(fx.kgDir, 'upcozm-epc0002', FIX_TITLE, afterFirst.slice(afterFirst.indexOf('\n') + 1));
    r = fx.kg(['pr', 'epic', 'check', 'upcozm-epc0002']);
    assert(r.status === 1 && /^P2 bead upcozm-epc0002/m.test(r.out), 'a missing section gives P2', r.out + r.errOut);

    r = fx.kg(['pr', 'epic', 'check', 'upcozm-nope000']);
    assert(r.status === 1 && /^B1 bead upcozm-nope000: not found/m.test(r.out), 'an unknown ref is B1', r.out + r.errOut);

    const draft = join(fx.root, 'draft-epic.md');
    writeFileSync(draft, `${set.roles[set.set.bead].title!.line.replace('{name}', FIX_TITLE)}\n\n${desc}\n`);
    r = fx.kg(['pr', 'epic', 'check', '--file', draft]);
    assert(r.status === 0 && r.out.includes('ok: draft-epic.md'), 'a good draft file passes', r.out + r.errOut);
    const brHeading = set.roles[set.set.bead].sections!.find(s => s.role === 'business_rules')!.heading;
    writeFileSync(draft, readFileSync(draft, 'utf-8').replace(`${brHeading}\n`, `${brHeading}\n- [BR-1] Twice.\n`));
    r = fx.kg(['pr', 'epic', 'check', '--file', draft]);
    assert(r.status === 1 && /^I1 draft-epic\.md:\d+/m.test(r.out), 'a duplicated id in a draft gives I1', r.out + r.errOut);

    r = fx.kg(['pr', 'epic', 'check']);
    assert(r.status === 2, 'no ref and no --file is a usage error');
  } finally { fx.cleanup(); }
}

// ---------- lint-agree: the Epic check finds what the planning check finds; a citation ends before `;` ----------
{
  const { makeGoodPacket } = await import('./fixtures/pr-fixture.js');
  const { checkEpic, runLint } = await import('../src/pr/lint.js');
  const g = await makeGoodPacket();
  try {
    const set = g.set();
    const chunk = join(g.kgDir, 'sync', 'chunks', `${g.beadRef}.json`);
    const original = JSON.parse(readFileSync(chunk, 'utf-8'));
    const planning = async (content: string): Promise<string[]> => {
      writeFileSync(chunk, JSON.stringify({ ...original, content }));
      const r = await runLint({ root: g.root, packetId: g.id, complete: false, planning: true, sessionId: '', userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {} });
      return r.violations.filter(v => ['I2', 'X1', 'X2'].includes(v.rule) && v.file === 'EPIC.md').map(v => `${v.rule} ${v.reason}`).sort();
    };
    const epicLines = (content: string): string[] =>
      // plan-checks R-9: the Epic check names the short sha and the folder after HEAD, the planning check says HEAD; the rest of the line must agree
      checkEpic(set, content, 'bead x', g.root).filter(v => ['I2', 'X1', 'X2'].includes(v.rule)).map(v => `${v.rule} ${v.reason.replace(/HEAD(?: [0-9a-f]+)? of \S+/, 'HEAD')}`).sort();
    const good = original.content as string;
    assert(epicLines(good).length === 0, 'E-5: the good Epic has no I2, X1 or X2');
    const cases: Array<[string, string, RegExp]> = [
      ['E-1 I2: a criterion ending with (BR-1)', good.replace('audited.', 'audited. (BR-1)'), /^I2 /],
      ['E-2 X1: a cited file that does not exist', good.replace('Text for goal.', 'See `file:lib/missing.dart` for it.'), /^X1 lib\/missing\.dart does not exist/],
      ['E-2 X2: a cited test name the file does not hold', good.replace('Text for goal.', 'See `test:test/export_test.dart::rejects 502 invoices`.'), /^X2 no test named "rejects 502 invoices"/],
      ['E-3 semicolon: existing file then a missing one', good.replace('Text for goal.', 'See `file:lib/export.dart;` and `file:lib/missing.dart`.'), /^X1 lib\/missing\.dart does not exist/],
    ];
    for (const [name, content, re] of cases) {
      const e = epicLines(content);
      assert(e.length >= 1 && re.test(e[0]) && e.every(l => !/export\.dart;/.test(l)), `${name}: the Epic check reports it`, e.join(' | '));
      const pl = await planning(content);
      assert(JSON.stringify(e) === JSON.stringify(pl), `${name}: the planning check prints the same lines`, `epic ${JSON.stringify(e)} planning ${JSON.stringify(pl)}`);
    }
    writeFileSync(chunk, JSON.stringify(original));
  } finally { g.cleanup(); }
}

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
