#!/usr/bin/env npx tsx
/**
 * Part A (sub-project 2): reading a bead without starting a daemon (spec 4.1).
 * A fake daemon (node http on 127.0.0.1:0) stands in for the real one. Temp folders only.
 * Run with CLAUDE_CODE_SESSION_ID unset: `CLAUDE_CODE_SESSION_ID= npx tsx scripts/pr-bead-test.ts`.
 */
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync, readFileSync, existsSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { createServer, type Server } from 'http';
import { createHash } from 'crypto';
import { readBead, splitBeadContent, approvalValid, approvalLabel, approveBead, waitForSyncApproval, readBeadFromSync } from '../src/pr/bead.js';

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
// ---------- sub-project 3 (task A5): the approval ----------
{
  const tmp3 = realpathSync(mkdtempSync(join(tmpdir(), 'kg-bead-approval-')));
  const kg3 = join(tmp3, '.knowledge-graph');
  mkdirSync(join(kg3, 'sync', 'chunks'), { recursive: true });
  const project3 = { kgDir: kg3, projectId: 'proj-3' };
  const content = 'Bulk export\n\n# Problem\nSlow.';
  const sha = createHash('sha256').update(content).digest('hex');
  const fileOf = (approval: string) => JSON.stringify({ sync_id: 'b3', issue_ref: 'upcozm-apr0001', content, version: 2, source: 'prompt', issue_approval: approval });
  const f3 = join(kg3, 'sync', 'chunks', 'b3.json');
  let srv: Server | null = null;
  try {
    writeFileSync(f3, fileOf(''));
    let b = (await readBead(project3, 'upcozm-apr0001', '')).bead!;
    assert(b.approval === null && !approvalValid(b) && approvalLabel(b) === 'not approved', 'no approval in the sync file: null, invalid, "not approved"');
    writeFileSync(f3, fileOf(JSON.stringify({ by: 'Kiet', at: '2026-12-09T03:10:00Z', content_sha256: sha })));
    b = (await readBead(project3, 'upcozm-apr0001', '')).bead!;
    assert(approvalValid(b) && approvalLabel(b) === 'approved by Kiet 2026-12-09', 'a matching approval is valid and labelled with name and date');
    writeFileSync(f3, fileOf(JSON.stringify({ by: 'Kiet', at: '2026-12-09T03:10:00Z', content_sha256: '0'.repeat(64) })));
    b = (await readBead(project3, 'upcozm-apr0001', '')).bead!;
    assert(!approvalValid(b) && approvalLabel(b) === 'approval void: edited after approval', 'an approval of other content is void');
    writeFileSync(f3, fileOf('{not json'));
    assert((await readBead(project3, 'upcozm-apr0001', '')).bead!.approval === null, 'an unreadable mark approves nothing');

    // through the daemon: approval and source come from issue_show
    const calls: any[] = [];
    srv = createServer((req, rsp) => {
      if (req.method === 'GET' && req.url === '/health') { rsp.end(JSON.stringify({ status: 'ok', project_id: 'proj-3' })); return; }
      let body = ''; req.on('data', c => { body += c; });
      req.on('end', () => {
        const m = JSON.parse(body); calls.push(m);
        const result = m.method === 'issue_show'
          ? { issue: { issue_ref: 'upcozm-apr0001', version: 5, content, source: 'https://tracker/FT-9', approval: { by: 'Ann', at: '2026-12-10T00:00:00Z', content_sha256: sha, valid: true } } }
          : { issue_ref: 'upcozm-apr0001', id: 'c1', approval: { by: m.params.by, at: '2026-12-10T01:00:00Z', content_sha256: sha } };
        rsp.end(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }));
      });
    });
    await new Promise<void>(r => srv!.listen(0, '127.0.0.1', () => r()));
    const addr = srv.address();
    writeFileSync(join(kg3, 'daemon.port'), String(typeof addr === 'object' && addr ? addr.port : 0));
    b = (await readBead(project3, 'upcozm-apr0001', 'sess-3')).bead!;
    assert(b.via === 'daemon' && b.source === 'https://tracker/FT-9' && b.approval?.by === 'Ann' && approvalValid(b), 'through the daemon: source and approval from issue_show');

    const a = await approveBead(project3, { ref: 'upcozm-apr0001', by: 'Kiet', expectedVersion: 5, expectedContentSha256: sha, sessionId: 'sess-3' });
    const call = calls.find(c => c.method === 'issue_approve');
    assert(a.by === 'Kiet' && call?.params.issue_ref === 'upcozm-apr0001' && call.params.by === 'Kiet' && call.params.expected_version === 5 && call.params.expected_content_sha256 === sha && call.params.client_session_id === 'sess-3', 'approveBead calls issue_approve with ref, by, expected_version and the session id');
    srv.close(); srv = null;
    rmSync(join(kg3, 'daemon.port'));
    let refused = '';
    try { await approveBead(project3, { ref: 'upcozm-apr0001', by: 'Kiet', expectedVersion: 5, sessionId: 'sess-3' }); } catch (e) { refused = (e as Error).message; }
    assert(/no running daemon/.test(refused), 'approveBead without a healthy daemon refuses and starts none', refused);

    // the sync file is polled until it carries the approval
    writeFileSync(f3, fileOf(''));
    setTimeout(() => writeFileSync(f3, fileOf(JSON.stringify({ by: 'Kiet', at: '2026-12-10T01:00:00Z', content_sha256: sha }))), 300);
    assert(await waitForSyncApproval(kg3, 'upcozm-apr0001', sha, 3000, 50), 'waitForSyncApproval sees the approval once the export lands');
    writeFileSync(f3, fileOf(''));
    const t0 = Date.now();
    assert(!(await waitForSyncApproval(kg3, 'upcozm-apr0001', sha, 300, 50)) && Date.now() - t0 >= 300, 'waitForSyncApproval gives up after its timeout');
  } finally { srv?.close(); rmSync(tmp3, { recursive: true, force: true }); }
}

// ---------- sub-project 3 (task A6): bead rules on real packets (spec 14.4) ----------
{
  const { makeGoodPacket } = await import('./fixtures/pr-fixture.js');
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
  const g = await makeGoodPacket({ scope: S1, related: [{ ref: 'feat/bulk-later', relation: 'follows', carries: S2 }] });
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
    for (const f of ['OUTPUT.md', 'TODO.md', 'sources.json']) cpSync(join(g.dir, f), join(p2.dir, f));
    const pk = readPacket(p2.dir); pk.related = [{ ref: 'feat/bulk-export', relation: 'related', carries: S1 }]; writePacket(p2.dir, pk);
    const runs: Array<[string[], string[]]> = [[['EV-1', 'EV-3'], ['make', 'gate', 'TEST=test/export_test.dart']], [['EV-2', 'EV-4', 'EV-5'], ['make', 'gate']]];
    for (const [rows, argv] of runs) await captureRun({ root: g.root, packetDir: p2.dir, packet: readPacket(p2.dir), remote: 'origin', rows, argv, allowDirty: false, tailLines: 2 });
    await syncEvidence(await openPacket({ root: g.root, packetId: 'bulk-later', sessionId: '', userFile, env: {}, parse: true }), '');
    r = await lint('bulk-later');
    assert(r.exitCode === 0, 'packet 2 of the same bead (scope S2, carries S1) lints clean', r.lines.join('; '));
  } finally { g.cleanup(); }

  // a hotfix packet: a free description, no approval -> clean (only B1 applies to its bead)
  const h = await makeGoodPacket({ mode: 'hotfix' });
  try {
    const userFile = join(h.home, '.knowledge-graph', 'knowledge.json');
    let r = await runLint({ root: h.root, complete: true, sessionId: '', userFile, env: {} });
    assert(r.exitCode === 0 && !r.violations.some(v => v.rule === 'B2'), 'a hotfix packet on an unapproved free-text bead lints clean', r.lines.join('; '));
    rmSync(join(h.kgDir, 'sync', 'chunks', `${h.beadRef}.json`));
    r = await runLint({ root: h.root, complete: true, sessionId: '', userFile, env: {} });
    assert(r.violations.length === 1 && r.violations[0].rule === 'B1', 'a hotfix packet whose bead does not exist is B1', r.lines.join('; '));
  } finally { h.cleanup(); }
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
    assert(r.errOut.includes('info: bead read from the sync folder') && r.errOut.includes('info: B2 bead upcozm-epc0001: not approved'), 'the approval state is an info line, not a violation', r.errOut);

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

// ---------- sub-project 3 (task A9): kg pr approve ----------
{
  const { makePrProject, writeBead, epicDescription, FIX_TITLE } = await import('./fixtures/pr-fixture.js');
  const fx = makePrProject({ prefix: 'kg-approve-' });
  try {
    writeBead(fx.kgDir, 'upcozm-app0001', FIX_TITLE, epicDescription(fx.set()));
    const before = readFileSync(join(fx.kgDir, 'sync', 'chunks', 'upcozm-app0001.json'), 'utf-8');
    // spawnSync gives the child a pipe, never a terminal
    const r = fx.kg(['pr', 'approve', 'upcozm-app0001', '--by', 'Kiet', '--session', 's-1'], 'y\n');
    assert(r.status === 2 && /needs a terminal/.test(r.errOut), 'stdin not a terminal: refused, exit 2', r.out + r.errOut);
    assert(readFileSync(join(fx.kgDir, 'sync', 'chunks', 'upcozm-app0001.json'), 'utf-8') === before, 'nothing is written');
  } finally { fx.cleanup(); }
}

// Part B (needs `npm run build`): runApprove in-process against a temp daemon with a fake Ollama
{
  const distCli = join(new URL('..', import.meta.url).pathname, 'dist', 'cli.js');
  if (!existsSync(distCli)) assert(false, 'dist/cli.js exists (run npm run build)');
  else {
    const { startTempDaemon } = await import('./fixtures/pr-daemon.js');
    const { runApprove } = await import('../src/pr/cli.js');
    const { makePrProject, epicDescription, FIX_TITLE } = await import('./fixtures/pr-fixture.js');
    const fx = makePrProject({ prefix: 'kg-approve-b-' });
    const d = await startTempDaemon(fx.root);
    try {
      const userFile = join(fx.home, '.knowledge-graph', 'knowledge.json');
      const created = await d.rpc('issue_create', { title: FIX_TITLE, description: epicDescription(fx.set()), source: 'prompt' }) as { issue_ref: string };
      const ref = created.issue_ref;
      const shown: string[] = [];
      let code = await runApprove({ root: fx.root, ref, by: 'Kiet', sessionId: d.sessionId, waitMs: 20000, userFile, env: {}, confirm: async (text) => { shown.push(text); return false; }, print: () => {} });
      assert(code === 1 && (shown[0] ?? '').includes(FIX_TITLE), 'the Epic is shown; "no" approves nothing (exit 1)');
      code = await runApprove({ root: fx.root, ref, by: 'Kiet', sessionId: d.sessionId, waitMs: 20000, userFile, env: {}, confirm: async () => true, print: () => {} });
      assert(code === 0, 'confirmed: exit 0 after the sync file carries the approval');
      assert(readBeadFromSync(fx.kgDir, ref)?.approval?.by === 'Kiet', "the bead's sync file holds the approval");
      const show = await d.rpc('issue_show', { issue_ref: ref }) as { issue: { approval: { valid: boolean } } };
      assert(show.issue.approval.valid === true, 'issue_show reports it valid');
    } finally { await d.stop(); fx.cleanup(); }
  }
}

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
