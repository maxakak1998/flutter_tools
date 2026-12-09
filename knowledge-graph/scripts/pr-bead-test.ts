#!/usr/bin/env npx tsx
/**
 * Part A (sub-project 2): reading a bead without starting a daemon (spec 4.1).
 * A fake daemon (node http on 127.0.0.1:0) stands in for the real one. Temp folders only.
 * Run with CLAUDE_CODE_SESSION_ID unset: `CLAUDE_CODE_SESSION_ID= npx tsx scripts/pr-bead-test.ts`.
 */
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { createServer, type Server } from 'http';
import { createHash } from 'crypto';
import { readBead, splitBeadContent } from '../src/pr/bead.js';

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
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
