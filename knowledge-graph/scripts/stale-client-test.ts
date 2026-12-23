/**
 * Stale client notice (bead knowle-jaeb8hr): a `kg serve` process that started on one build tells its next tool
 * result, once per installed build, that the installed KG is newer.
 *   Part A: the notice state (src/stale-client.ts): build id, once per build, unreadable records.
 *   Part B: a real relay (`kg serve`, needs `npm run build`): a build change restarts the server part, no notice or refusal,
 *           a teammate parent, a closed stdin. Part C: the close refusal. Part D: the server part run directly.
 * Run: npx tsx scripts/stale-client-test.ts
 */
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve, dirname } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'child_process';
import { buildId, createStaleNotice, staleCloseRefusal } from '../src/stale-client.js';
import { makePrProject } from './fixtures/pr-fixture.js';
import { startTempDaemon } from './fixtures/pr-daemon.js';
import { endInput } from './fixtures/child-input.js';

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


/** A temp copy of dist/ as its own package, with its install record beside it: what a `kg serve` there reads as the installed build. */
function makePkg(prefix: string, commit: string): { dir: string; f: string; cli: string } {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));   // realpath: the build reports its own path through the symlink-free form
  const pkg = join(dir, 'pkg');
  mkdirSync(pkg);
  cpSync(join(REPO, 'dist'), join(pkg, 'dist'), { recursive: true });
  symlinkSync(join(REPO, 'node_modules'), join(pkg, 'node_modules'));
  writeFileSync(join(pkg, 'package.json'), readFileSync(join(REPO, 'package.json')));
  const f = join(pkg, '.install-source.json');
  writeFileSync(f, record(commit));
  return { dir, f, cli: join(pkg, 'dist', 'cli.js') };
}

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
    assert(!!line && line.includes('aaaaaaa') && line.includes('bbbbbbb') && /call again/.test(line), 'new build: one line naming both builds and the call-again advice', String(line));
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
    assert(!!close && close.startsWith('Cannot close x-1 in this session:') && close.includes('(aaaaaaa)') && close.includes('(bbbbbbb)') && close.includes('call again'), 'issue_close: the BR-1 line names both builds', String(close));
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

interface Session { child: ChildProcessWithoutNullStreams; call(name: string, args: Record<string, unknown>): Promise<any>; stop(): void }
/** A client process on a temp daemon. `wrapped`: started through a parent whose command line names a teammate (the relay reads its parent's). */
function openSession(root: string, home: string, cli: string, extra: Record<string, string>, wrapped: boolean): Session {
  const env = { ...process.env, HOME: home, KG_SESSIONS_DIR: join(root, '..', 'sessions'), CLAUDE_CODE_SESSION_ID: 'S', CLAUDE_PROJECT_DIR: '', ...extra } as NodeJS.ProcessEnv;
  if (!('KG_MCP_RELAY_PROTOCOL' in extra)) delete env.KG_MCP_RELAY_PROTOCOL;
  const child = wrapped
    ? spawn(process.execPath, ['-e', `const c=require('child_process').spawn(process.execPath,[${JSON.stringify(cli)},'serve'],{stdio:'inherit'});c.on('exit',(x)=>process.exit(x||0))`, '--', '--agent-id', 'mate@team1'], { cwd: root, env, stdio: ['pipe', 'pipe', 'pipe'] })
    : spawn(process.execPath, [cli, 'serve'], { cwd: root, env, stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = '';
  child.stdout.on('data', (x) => { buf += x.toString(); });
  const lines = () => buf.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  const send = (o: unknown) => child.stdin.write(JSON.stringify(o) + '\n');
  let id = 1;
  return {
    child,
    stop: () => child.kill('SIGTERM'),
    async call(name, args) {
      if (id === 1) {
        send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 't', version: '0' } } });
        await waitFor(() => lines().some((m) => m.id === 1));
        send({ jsonrpc: '2.0', method: 'notifications/initialized' });
      }
      const mine = ++id;
      send({ jsonrpc: '2.0', id: mine, method: 'tools/call', params: { name, arguments: args } });
      await waitFor(() => lines().some((m) => m.id === mine));
      return lines().find((m) => m.id === mine)?.result;
    },
  };
}
const pgrepChildren = (pid: number): number[] => spawnSync('pgrep', ['-P', String(pid)], { encoding: 'utf-8' }).stdout.split('\n').filter(Boolean).map(Number);
const isAlive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };

async function partB(): Promise<void> {
  console.error('\n📋 Part B: a real relay process (kg serve), a build change, a teammate parent, a closed stdin');
  const fx = makePrProject({ prefix: 'kg-stale-relay-' });
  const d = await startTempDaemon(fx.root);
  const { dir, f, cli } = makePkg('kg-stale-b-', A);
  mkdirSync(join(fx.home, '.claude', 'teams', 'team1'), { recursive: true });
  writeFileSync(join(fx.home, '.claude', 'teams', 'team1', 'config.json'), JSON.stringify({ leadSessionId: 'L' }));
  const s = openSession(fx.root, fx.home, cli, {}, true);
  try {
    let r = await s.call('session_list', {});
    assert(r?.content?.length === 1, 'on its own build: one block, no notice', JSON.stringify(r).slice(0, 200));
    const relayPid = pgrepChildren(s.child.pid!)[0];
    const partBefore = pgrepChildren(relayPid)[0];
    assert(!!relayPid && !!partBefore, 'a relay with one server part under it');
    const rec = JSON.parse(readFileSync(join(fx.root, '..', 'sessions', 'S.json'), 'utf-8'));
    assert(rec.parent_id === 'L', 'the session record has the teammate\'s lead as parent_id (the relay passes its parent\'s pid)', JSON.stringify(rec).slice(0, 300));
    writeFileSync(f, record(B));
    r = await s.call('session_list', {});
    assert(r?.content?.length === 1 && !r.isError, 'after a build change: no stale notice', JSON.stringify(r).slice(0, 300));
    const partAfter = pgrepChildren(relayPid)[0];
    assert(!!partAfter && partAfter !== partBefore && !isAlive(partBefore), 'a new server part replaced the old one');
    const made = await d.rpc('issue_create', { title: 'close me', description: 'a body for the relay close test' }) as { issue_ref: string };
    writeFileSync(f, record(C));
    r = await s.call('issue_close', { issue_ref: made.issue_ref });
    assert(!/not the installed kg|Cannot close .* in this session/.test(JSON.stringify(r)), 'issue_close after a build change: no stale refusal', JSON.stringify(r).slice(0, 300));
    const part = pgrepChildren(relayPid)[0];
    endInput(s.child);
    const code = await new Promise<number | null>((res) => { s.child.on('exit', (c) => res(c)); setTimeout(() => res(-1), 15000); });
    assert(code === 0, 'closing stdin: the relay exits 0', String(code));
    assert(!isAlive(part), 'its server part is gone');
    const listed = await d.rpc('issue_list', {});
    assert(Array.isArray(listed), 'the temp daemon still answers an issue_list RPC', JSON.stringify(listed).slice(0, 200));
  } finally {
    s.stop();
    await d.stop();
    rmSync(dir, { recursive: true, force: true });
    fx.cleanup();
  }
}

async function partD(): Promise<void> {
  console.error('\n📋 Part D: the server part run directly (KG_MCP_RELAY_PROTOCOL set): notice, close refusal, protocol line');
  const fx = makePrProject({ prefix: 'kg-stale-client-' });
  const d = await startTempDaemon(fx.root);
  const { dir, f, cli } = makePkg('kg-stale-d-', A);
  const s = openSession(fx.root, fx.home, cli, { KG_MCP_RELAY_PROTOCOL: '1', KG_MCP_HOST_PID: String(process.pid) }, false);
  try {
    let r = await s.call('session_list', {});
    assert(r?.content?.length === 1, 'on its own build: one block, no notice, no protocol line', JSON.stringify(r).slice(0, 200));
    const plain = JSON.parse(r.content[0].text);
    writeFileSync(f, record(B));
    r = await s.call('session_list', {});
    assert(r?.content?.length === 2 && /call again; the next KG call starts the installed kg/.test(r.content[1].text) && r.content[1].text.includes('aaaaaaa') && r.content[1].text.includes('bbbbbbb'), 'after a build change: a second block names both builds and says call again', JSON.stringify(r).slice(0, 300));
    assert(JSON.parse(r.content[0].text).ok === true && plain.ok === true && !r.isError, 'the first block is still the untouched result');
    r = await s.call('session_list', {});
    assert(r?.content?.length === 1, 'same installed build again: no notice');
    writeFileSync(f, record(C));
    r = await s.call('knowledge_list', { limit: 1 });
    assert(r?.content?.length === 2 && r.content[1].text.includes('ccccccc'), 'a proxied tool carries the notice for the next build', JSON.stringify(r).slice(0, 300));
    writeFileSync(f, 'broken');
    r = await s.call('session_list', {});
    assert(r?.content?.length === 1 && !r.isError, 'unreadable record: no notice, no error');

    const made = await d.rpc('issue_create', { title: 'close me', description: 'a body for the stale close test' }) as { issue_ref: string };
    const ref = made.issue_ref;
    const before = (await d.rpc('issue_show', { issue_ref: ref }) as { issue: { version: number; priority: string } }).issue;
    writeFileSync(f, record(B));
    r = await s.call('issue_close', { issue_ref: ref });
    assert(!!r?.isError && /Cannot close .* in this session/.test(r.content[0].text) && r.content[0].text.includes('aaaaaaa') && r.content[0].text.includes('bbbbbbb') && r.content[0].text.includes('call again; the next KG call starts the installed kg'), 'issue_close on a stale server part: refused, with the call-again fix', JSON.stringify(r).slice(0, 400));
    r = await s.call('issue_update', { issue_ref: ref, status: 'closed', priority: 'p1' });
    assert(!!r?.isError && /Cannot close/.test(r.content[0].text), 'issue_update to closed on a stale server part: refused');
    const mid = (await d.rpc('issue_show', { issue_ref: ref }) as { issue: { version: number; priority: string; status: string } }).issue;
    assert(mid.version === before.version && mid.priority === before.priority && mid.status !== 'closed', 'a refused close changed nothing (version, priority, status)');
    r = await s.call('issue_update', { issue_ref: ref, priority: 'p1' });
    assert(!r?.isError, 'issue_update without a close passes through', JSON.stringify(r).slice(0, 300));
  } finally {
    s.stop();
    await d.stop();
    rmSync(dir, { recursive: true, force: true });
    fx.cleanup();
  }

  console.error('\n📋 Part D2: an older relay (protocol 0) gets one reconnect line per server part');
  const fx2 = makePrProject({ prefix: 'kg-stale-proto-' });
  const d2 = await startTempDaemon(fx2.root);
  const { dir: dir2, f: f2, cli: cli2 } = makePkg('kg-stale-d2-', A);
  const s2 = openSession(fx2.root, fx2.home, cli2, { KG_MCP_RELAY_PROTOCOL: '0', KG_MCP_HOST_PID: String(process.pid) }, false);
  try {
    let r = await s2.call('session_list', {});
    const proto = /this session's kg relay \(protocol 0\) is older than the installed kg \(protocol 1\): run \/mcp and reconnect knowledge-graph/;
    assert(r?.content?.length === 2 && proto.test(r.content[1].text), 'older relay: the next result carries the reconnect line', JSON.stringify(r).slice(0, 300));
    r = await s2.call('session_list', {});
    assert(r?.content?.length === 1, 'the line comes once per server part');
  } finally {
    s2.stop();
    await d2.stop();
    rmSync(dir2, { recursive: true, force: true });
    fx2.cleanup();
  }
}

/**
 * Dogfood 10 item 55 (R-5): the build checks read the install record beside the running package, never the path in
 * KG_INSTALL_SOURCE_FILE. A temp copy of dist/ with its own record (commit A) and a forged record (commit B) in another
 * folder; a child process imports the copy. Nothing is written into the repository or ~/.knowledge-graph.
 */
function partE(): void {
  console.error('\n📋 Part E: the build checks ignore KG_INSTALL_SOURCE_FILE (R-5, E-7)');
  const base = mkdtempSync(join(tmpdir(), 'kg-stale-e-'));
  try {
    const made = makePkg('kg-stale-e-pkg-', A);
    const pkg = join(made.dir, 'pkg');
    const forgedDir = mkdtempSync(join(tmpdir(), 'kg-stale-e-forged-'));
    const forged = join(forgedDir, 'forged.json');
    writeFileSync(forged, record(B));
    const scriptDir = mkdtempSync(join(tmpdir(), 'kg-stale-e-script-'));
    const script = join(scriptDir, 'child.mjs');
    writeFileSync(script, `
      const [stale, source, forged] = process.argv.slice(2);
      const sc = await import(stale); const is = await import(source);
      delete process.env.KG_INSTALL_SOURCE_FILE;
      const notice = sc.createStaleNotice();
      const own = sc.buildId();
      process.env.KG_INSTALL_SOURCE_FILE = forged;
      const builds = notice.builds();
      console.log(JSON.stringify({
        own, a: sc.buildId(), builds,
        refusal: sc.staleCloseRefusal(builds, 'issue_close', { issue_ref: 'x' }),
        c: is.installSourcePath(),
        d: typeof is.installRecordPath === 'function' ? is.installRecordPath() : 'skipped',
      }));
    `);
    const r = spawnSync(process.execPath, [script, pathToFileURL(join(pkg, 'dist', 'stale-client.js')).href, pathToFileURL(join(pkg, 'dist', 'install-source.js')).href, forged], { encoding: 'utf-8', cwd: base, env: { ...process.env, KG_INSTALL_SOURCE_FILE: '' } });
    let out: { own: string; a: string; builds: unknown; refusal: string | null; c: string; d: string } = { own: '', a: '', builds: null, refusal: null, c: '', d: '' };
    try { out = JSON.parse(r.stdout.trim()); } catch { /* reported by the checks below */ }
    assert(out.own === A, 'E-7: with the variable unset the client\'s own build is the beside-the-package record', `${r.stdout} ${r.stderr}`.slice(-400));
    assert(out.a === A, '(a) with KG_INSTALL_SOURCE_FILE set to a forged record, buildId() with no argument still returns the record beside the package', `got ${out.a}`);
    assert(out.builds === null && out.refusal === null, '(b) the forged variable makes no stale build and no close refusal', `${JSON.stringify(out.builds)} ${out.refusal}`);
    assert(out.c === forged, '(c) installSourcePath() still honours the variable for the doctor line', out.c);
    assert(out.d === join(pkg, '.install-source.json'), '(d) installRecordPath() is the record beside the package', out.d);
    rmSync(made.dir, { recursive: true, force: true });
    rmSync(forgedDir, { recursive: true, force: true });
    rmSync(scriptDir, { recursive: true, force: true });
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
}

partA();
partC();
partE();
await partB();
await partD();
console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
