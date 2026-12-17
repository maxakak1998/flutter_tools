/**
 * Stale client notice (bead knowle-jaeb8hr): a `kg serve` process that started on one build tells its next tool
 * result, once per installed build, that the installed KG is newer.
 *   Part A: the notice state (src/stale-client.ts): build id, once per build, unreadable records.
 *   Part B: a real client process (needs `npm run build`): a build change, a repeat, a second change, an error result.
 * Run: npx tsx scripts/stale-client-test.ts
 */
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { spawn } from 'child_process';
import { buildId, createStaleNotice, staleCloseRefusal } from '../src/stale-client.js';
import { makePrProject } from './fixtures/pr-fixture.js';
import { startTempDaemon } from './fixtures/pr-daemon.js';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const C = 'c'.repeat(40);
const record = (commit: string) => JSON.stringify({ form: 'remote', repo: 'r', ref: 'env/dev', kind: 'branch', commit, installed_at: '2026-12-15T00:00:00Z' });

function partA(): void {
  console.error('\n📋 Part A: the notice state');
  const dir = mkdtempSync(join(tmpdir(), 'kg-stale-a-'));
  const f = join(dir, '.install-source.json');
  try {
    writeFileSync(f, record(A));
    assert(buildId(f) === A, 'buildId: the commit of a remote record');
    writeFileSync(f, JSON.stringify({ form: 'local', folder: '/x', commit: A, dirty: true, installed_at: 'T1' }));
    const dirty1 = buildId(f);
    writeFileSync(f, JSON.stringify({ form: 'local', folder: '/x', commit: A, dirty: true, installed_at: 'T2' }));
    assert(!!dirty1 && dirty1 !== buildId(f), 'buildId: a dirty local record is a new build with each install');
    writeFileSync(f, JSON.stringify({ form: 'local', folder: '/x', commit: '', dirty: false }));
    assert(buildId(f) === null, 'buildId: no commit -> null');
    writeFileSync(f, 'not json');
    assert(buildId(f) === null && buildId(join(dir, 'missing.json')) === null, 'buildId: not JSON or missing -> null');

    writeFileSync(f, record(A));
    let n = createStaleNotice(f);
    assert(n.next() === null, 'same build: no notice');
    writeFileSync(f, record(B));
    const line = n.next();
    assert(!!line && line.includes('aaaaaaa') && line.includes('bbbbbbb') && /restart/i.test(line), 'new build: one line naming both builds and the restart', String(line));
    assert(n.next() === null, 'same installed build again: nothing (once per build)');
    writeFileSync(f, record(C));
    assert(!!n.next() && n.next() === null, 'a third build: once more, then nothing');
    writeFileSync(f, record(A));
    assert(n.next() === null, 'back on the client\'s own build: nothing');

    writeFileSync(f, 'broken');
    n = createStaleNotice(f);
    writeFileSync(f, record(B));
    assert(n.next() === null, 'no id at start: never a notice (E-1)');
    writeFileSync(f, record(A));
    n = createStaleNotice(f);
    rmSync(f);
    assert(n.next() === null, 'record gone after start: nothing, no throw (E-2)');
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

function partC(): void {
  console.error('\n📋 Part C: the close refusal (BR-1, BR-2)');
  const dir = mkdtempSync(join(tmpdir(), 'kg-stale-c-'));
  const f = join(dir, '.install-source.json');
  try {
    writeFileSync(f, record(A));
    const n = createStaleNotice(f);
    assert(n.builds() === null, 'same build: builds() is null');
    writeFileSync(f, record(B));
    const b = n.builds();
    assert(!!b && b.own === A && b.installed === B, 'other build: builds() names both ids');
    const close = staleCloseRefusal(b, 'issue_close', { issue_ref: 'x-1' });
    assert(!!close && close.startsWith('Cannot close x-1 in this session:') && close.includes('(aaaaaaa)') && close.includes('(bbbbbbb)') && close.includes('/mcp'), 'issue_close: the BR-1 line names both builds', String(close));
    assert(!!staleCloseRefusal(b, 'issue_update', { issue_ref: 'x-1', status: 'closed', priority: 'p1' }), 'issue_update to closed with other fields: refused');
    assert(staleCloseRefusal(b, 'issue_update', { issue_ref: 'x-1', priority: 'p1' }) === null, 'issue_update without a close: passes');
    assert(staleCloseRefusal(b, 'knowledge_query', {}) === null, 'another tool: passes');
    assert(staleCloseRefusal(null, 'issue_close', { issue_ref: 'x-1' }) === null, 'no stale build: passes');
    writeFileSync(f, record(A));
    writeFileSync(f, record(B));
    const roll = createStaleNotice(f);
    writeFileSync(f, record(A));
    const rb = roll.builds();
    assert(!!rb && /is not the installed kg/.test(String(staleCloseRefusal(rb, 'issue_close', { issue_ref: 'x-1' }))), 'rollback: refused with the same "is not" wording');
    writeFileSync(f, 'broken');
    assert(roll.builds() === null, 'installed record unreadable: no refusal');
    writeFileSync(f, 'broken');
    const none = createStaleNotice(f);
    writeFileSync(f, record(B));
    assert(none.builds() === null, 'own record unreadable at start: no refusal');
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

async function waitFor(cond: () => boolean, ms = 30000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (cond()) return true; await new Promise((r) => setTimeout(r, 100)); }
  return cond();
}

async function partB(): Promise<void> {
  console.error('\n📋 Part B: a real client process');
  const fx = makePrProject({ prefix: 'kg-stale-client-' });
  const d = await startTempDaemon(fx.root);
  const dir = mkdtempSync(join(tmpdir(), 'kg-stale-b-'));
  const f = join(dir, '.install-source.json');
  writeFileSync(f, record(A));
  const env = { ...process.env, HOME: fx.home, KG_SESSIONS_DIR: join(fx.root, '..', 'sessions'), CLAUDE_CODE_SESSION_ID: 'S', CLAUDE_PROJECT_DIR: '', KG_INSTALL_SOURCE_FILE: f } as NodeJS.ProcessEnv;
  const child = spawn(process.execPath, [join(REPO, 'dist', 'cli.js'), 'serve'], { cwd: fx.root, env, stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = '';
  child.stdout.on('data', (x) => { buf += x.toString(); });
  const lines = () => buf.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  const send = (o: unknown) => child.stdin.write(JSON.stringify(o) + '\n');
  let id = 1;
  const call = async (name: string, args: Record<string, unknown>): Promise<any> => {
    const mine = ++id;
    send({ jsonrpc: '2.0', id: mine, method: 'tools/call', params: { name, arguments: args } });
    await waitFor(() => lines().some((m) => m.id === mine));
    return lines().find((m) => m.id === mine)?.result;
  };
  try {
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 't', version: '0' } } });
    await waitFor(() => lines().some((m) => m.id === 1));
    send({ jsonrpc: '2.0', method: 'notifications/initialized' });

    let r = await call('session_list', {});
    assert(r?.content?.length === 1, 'on its own build: one block, no notice', JSON.stringify(r).slice(0, 200));
    const plain = JSON.parse(r.content[0].text);
    writeFileSync(f, record(B));
    r = await call('session_list', {});
    assert(r?.content?.length === 2 && /restart/i.test(r.content[1].text) && r.content[1].text.includes('aaaaaaa') && r.content[1].text.includes('bbbbbbb'), 'after a build change: a second block names both builds', JSON.stringify(r).slice(0, 300));
    assert(JSON.parse(r.content[0].text).ok === true && plain.ok === true && !r.isError, 'the first block is still the untouched result');
    r = await call('session_list', {});
    assert(r?.content?.length === 1, 'same installed build again: no notice');
    writeFileSync(f, record(C));
    r = await call('knowledge_list', { limit: 1 });
    assert(r?.content?.length === 2 && r.content[1].text.includes('ccccccc'), 'a proxied tool carries the notice for the next build', JSON.stringify(r).slice(0, 300));
    writeFileSync(f, 'broken');
    r = await call('session_list', {});
    assert(r?.content?.length === 1 && !r.isError, 'unreadable record: no notice, no error');

    // E-1: the stale client refuses a close, the daemon is never reached
    const made = await d.rpc('issue_create', { title: 'close me', description: 'a body for the stale close test' }) as { issue_ref: string };
    const ref = made.issue_ref;
    const before = (await d.rpc('issue_show', { issue_ref: ref }) as { issue: { version: number; priority: string } }).issue;
    writeFileSync(f, record(B));
    r = await call('issue_close', { issue_ref: ref });
    assert(!!r?.isError && /Cannot close .* in this session/.test(r.content[0].text) && r.content[0].text.includes('aaaaaaa') && r.content[0].text.includes('bbbbbbb'), 'issue_close on a stale client: refused with the BR-1 line', JSON.stringify(r).slice(0, 400));
    r = await call('issue_update', { issue_ref: ref, status: 'closed', priority: 'p1' });
    assert(!!r?.isError && /Cannot close/.test(r.content[0].text), 'issue_update to closed on a stale client: refused');
    const mid = (await d.rpc('issue_show', { issue_ref: ref }) as { issue: { version: number; priority: string; status: string } }).issue;
    assert(mid.version === before.version && mid.priority === before.priority && mid.status !== 'closed', 'a refused close changed nothing (version, priority, status)');
    r = await call('issue_update', { issue_ref: ref, priority: 'p1' });
    assert(!r?.isError, 'issue_update without a close passes through a stale client', JSON.stringify(r).slice(0, 300));
    writeFileSync(f, record(C));
    r = await call('knowledge_list', { limit: 1 });
    assert(r?.content?.length === 2 && !r.isError, 'knowledge_list on a stale client: its result plus the notice');
  } finally {
    child.kill('SIGTERM');
    await d.stop();
    rmSync(dir, { recursive: true, force: true });
    fx.cleanup();
  }
}

partA();
partC();
await partB();
console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
