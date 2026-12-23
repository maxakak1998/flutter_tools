/**
 * mcp-relay-test (bead knowle-8w8nntq): `kg serve` is a relay that restarts its server part after an install.
 * A fake server part (a script written to a temp folder, it ignores the relay variables except to log them) stands in for
 * today's client; the same script file is the launcher: without KG_MCP_RELAY_PROTOCOL it runs the relay of dist/mcp-relay.js.
 * Needs `npm run build`. No daemon, no Ollama.
 * Run: npx tsx scripts/mcp-relay-test.ts
 */
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve, dirname } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import { endInput } from './fixtures/child-input.js';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
let failed = 0;
function assert(c: boolean, name: string, detail?: string): void {
  if (c) { console.error(`  ok   ${name}`); passed++; } else { console.error(`  FAIL ${name}${detail ? ` -- ${detail}` : ''}`); failed++; }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const C = 'c'.repeat(40);
const record = (commit: string) => JSON.stringify({ form: 'remote', repo: 'r', ref: 'env/dev', kind: 'branch', commit, installed_at: '2026-12-21T00:00:00Z' });

const LAUNCHER = (relayUrl: string) => `
import { appendFileSync, readFileSync, existsSync } from 'fs';
const dir = process.env.RELAY_TEST_DIR;
if (!process.env.KG_MCP_RELAY_PROTOCOL) {
  const m = await import(${JSON.stringify(relayUrl)});
  await m.runRelay(process.env.RELAY_TEST_REC);
} else {
  const log = (o) => appendFileSync(dir + '/part.log', JSON.stringify({ pid: process.pid, ...o }) + '\\n');
  log({ hello: true, protocol: process.env.KG_MCP_RELAY_PROTOCOL, host: process.env.KG_MCP_HOST_PID, ppid: process.ppid, args: process.argv.slice(2) });
  const out = (o) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\\n');
  let buf = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\\n')) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1);
      if (!line) continue;
      log({ line });
      let m; try { m = JSON.parse(line); } catch { continue; }
      if (m.method === 'initialize') {
        if (existsSync(dir + '/die-on-init')) process.exit(5);
        out({ id: m.id, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '0' } } });
      } else if (m.method === 'tools/list') {
        out({ id: m.id, result: { tools: JSON.parse(readFileSync(dir + '/tools.json', 'utf-8')) } });
      } else if (m.method === 'tools/call') {
        const n = m.params.name;
        if (n === 'big') { out({ id: m.id, result: { content: [{ type: 'text', text: m.params.arguments.text }] } }); continue; }
        if (n === 'hang') continue;
        if (n === 'die') process.exit(3);
        out({ id: m.id, result: { content: [{ type: 'text', text: 'pid ' + process.pid }] } });
      }
    }
  });
  process.stdin.on('end', () => process.exit(0));
}
`;

interface Rel { child: ChildProcessWithoutNullStreams; send(o: unknown): void; msgs(): any[]; stderr(): string; exited(): Promise<number | null>; dir: string; rec: string; partLog(): any[] }
function start(dir: string, rec: string | null, extraEnv: Record<string, string> = {}, args: string[] = ['serve']): Rel {
  const script = join(dir, 'launcher.mjs');
  if (!existsSync(script)) writeFileSync(script, LAUNCHER(pathToFileURL(join(REPO, 'dist', 'mcp-relay.js')).href));
  const f = join(dir, '.install-source.json');
  if (rec) writeFileSync(f, rec);
  const env: NodeJS.ProcessEnv = { ...process.env, RELAY_TEST_DIR: dir, RELAY_TEST_REC: f, ...extraEnv };
  delete env.KG_MCP_RELAY_PROTOCOL;
  const child = spawn(process.execPath, [script, ...args], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  let out = ''; let err = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (x: string) => { out += x; });
  child.stderr.on('data', (x) => { err += x.toString(); });
  const code = new Promise<number | null>((r) => child.on('exit', (c) => r(c)));
  return {
    child, dir, rec: f,
    send: (o) => child.stdin.write(JSON.stringify(o) + '\n'),
    msgs: () => out.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean),
    stderr: () => err,
    exited: () => code,
    partLog: () => (existsSync(join(dir, 'part.log')) ? readFileSync(join(dir, 'part.log'), 'utf-8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []),
  };
}
async function waitFor(c: () => boolean, ms = 8000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (c()) return true; await sleep(30); }
  return c();
}
let nextId = 100;
async function req(r: Rel, method: string, params: unknown = {}): Promise<any> {
  const id = ++nextId;
  r.send({ jsonrpc: '2.0', id, method, params });
  await waitFor(() => r.msgs().some((m) => m.id === id));
  return r.msgs().find((m) => m.id === id);
}
const call = (r: Rel, name: string) => req(r, 'tools/call', { name, arguments: {} });
const pidOf = (m: any): string => String(m?.result?.content?.[0]?.text ?? '');
async function handshake(r: Rel, list = true): Promise<void> {
  await req(r, 'initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 't', version: '0' } });
  r.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  if (list) await req(r, 'tools/list');
}
const tool = (n: string) => ({ name: n, description: n, inputSchema: { type: 'object' } });
function newDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'kg-relay-'));
  writeFileSync(join(d, 'tools.json'), JSON.stringify([tool('t1')]));
  return d;
}
function stop(r: Rel): void { try { r.child.kill('SIGKILL'); } catch { /* gone */ } }
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

async function unit(): Promise<void> {
  console.error('\nreadRelayEnv');
  const { readRelayEnv, RELAY_PROTOCOL } = await import('../src/mcp-relay.js');
  assert(RELAY_PROTOCOL === 1, 'RELAY_PROTOCOL is 1');
  let env: NodeJS.ProcessEnv = { KG_MCP_RELAY_PROTOCOL: '1', KG_MCP_HOST_PID: '42', X: 'y' };
  let got = readRelayEnv(env);
  assert(got.protocol === 1 && got.hostPid === 42, 'both values read');
  assert(!('KG_MCP_RELAY_PROTOCOL' in env) && !('KG_MCP_HOST_PID' in env) && env.X === 'y', 'both keys deleted, others kept');
  got = readRelayEnv({});
  assert(got.protocol === null && got.hostPid === null, 'missing -> null');
  got = readRelayEnv({ KG_MCP_RELAY_PROTOCOL: 'abc', KG_MCP_HOST_PID: '1.5' });
  assert(got.protocol === null && got.hostPid === null, 'not a whole number -> null');
  env = { KG_MCP_RELAY_PROTOCOL: 'abc' };
  readRelayEnv(env);
  assert(!('KG_MCP_RELAY_PROTOCOL' in env), 'key deleted even when invalid');
}

async function restartFlow(): Promise<void> {
  console.error('\nR-1..R-4: restart after a build change, replay, list_changed');
  const dir = newDir();
  const r = start(dir, record(A));
  try {
    await handshake(r);
    const first = pidOf(await call(r, 'echo'));
    const hello = r.partLog().find((l) => l.hello);
    assert(hello?.protocol === '1' && hello?.host === String(process.pid), 'server part env: protocol 1, host pid = the relay\'s parent', JSON.stringify(hello));
    assert(pidOf(await call(r, 'echo')) === first, 'same build: same server part');
    writeFileSync(r.rec, record(B));
    const second = pidOf(await call(r, 'echo'));
    assert(first !== second && second !== '', 'build change: the next call is answered by a new server part', `${first} / ${second}`);
    const log2 = r.partLog().filter((l) => `pid ${l.pid}` === second && l.line).map((l) => JSON.parse(l.line));
    const methods = log2.map((m) => m.method);
    assert(methods[0] === 'initialize' && String(log2[0].id).startsWith('kg-relay-') && methods[1] === 'notifications/initialized' && methods[2] === 'tools/list' && String(log2[2].id).startsWith('kg-relay-'), 'new server part got initialize, initialized, tools/list from the relay', methods.join(','));
    assert(!r.msgs().some((m) => String(m.id ?? '').startsWith('kg-relay-')), 'relay answers never reach the client');
    assert(!r.msgs().some((m) => m.method === 'notifications/tools/list_changed'), 'same tool list: no list_changed');
    // tool list changes with the next build
    writeFileSync(join(dir, 'tools.json'), JSON.stringify([tool('t1'), tool('t2')]));
    writeFileSync(r.rec, record(C));
    await call(r, 'echo');
    const all = r.msgs();
    const iChanged = all.findIndex((m) => m.method === 'notifications/tools/list_changed');
    const iAnswer = all.map((m, i) => (m.id > 100 ? i : -1)).filter((i) => i >= 0).pop() ?? -1;
    assert(iChanged >= 0 && iChanged < iAnswer, 'tool list differs: list_changed comes before the waiting call is answered');
    writeFileSync(r.rec, record(B)); // rollback restarts like a newer build (E-6)
    const before = pidOf(await call(r, 'echo'));
    assert(before !== '' && before !== second, 'rollback (older id) restarts too');
  } finally { stop(r); rmSync(dir, { recursive: true, force: true }); }

  console.error('\nE-7: no tools/list before the restart -> no list_changed');
  const d2 = newDir();
  const r2 = start(d2, record(A));
  try {
    await handshake(r2, false);
    await call(r2, 'echo');
    writeFileSync(join(d2, 'tools.json'), JSON.stringify([tool('x')]));
    writeFileSync(r2.rec, record(B));
    await call(r2, 'echo');
    assert(!r2.msgs().some((m) => m.method === 'notifications/tools/list_changed'), 'no list_changed');
  } finally { stop(r2); rmSync(d2, { recursive: true, force: true }); }
}

async function portArgument(): Promise<void> {
  console.error('\nR-1: serve:PORT reaches the first server part only');
  const dir = newDir();
  const r = start(dir, record(A), {}, ['serve:4321']);
  try {
    await handshake(r);
    await call(r, 'echo');
    writeFileSync(r.rec, record(B));
    await call(r, 'echo');
    const hellos = r.partLog().filter((l) => l.hello);
    assert(hellos.length === 2 && JSON.stringify(hellos[0].args) === '["serve:4321"]' && JSON.stringify(hellos[1].args) === '["serve"]', 'first part: serve:4321, restarted part: serve', JSON.stringify(hellos.map((h) => h.args)));
  } finally { stop(r); rmSync(dir, { recursive: true, force: true }); }
}

async function recordEdges(): Promise<void> {
  console.error('\nE-1: no record at start');
  let dir = newDir();
  let r = start(dir, null);
  try {
    await handshake(r);
    const p = pidOf(await call(r, 'echo'));
    writeFileSync(r.rec, record(A));
    writeFileSync(r.rec, record(B));
    assert(pidOf(await call(r, 'echo')) === p, 'a record that appears later never restarts');
    await call(r, 'die');
    const q = pidOf(await call(r, 'echo'));
    writeFileSync(r.rec, record(C));
    assert(q !== '' && pidOf(await call(r, 'echo')) === q, 'a server part restarted after it died still never restarts on a build change');
  } finally { stop(r); rmSync(dir, { recursive: true, force: true }); }

  console.error('\nE-2: unreadable record for one request');
  dir = newDir();
  r = start(dir, record(A));
  try {
    await handshake(r);
    const p = pidOf(await call(r, 'echo'));
    writeFileSync(r.rec, 'not json');
    assert(pidOf(await call(r, 'echo')) === p, 'unreadable: the old server part answers');
    writeFileSync(r.rec, record(B));
    assert(pidOf(await call(r, 'echo')) !== p, 'next request reads again and restarts');
  } finally { stop(r); rmSync(dir, { recursive: true, force: true }); }

  console.error('\nE-3 and E-5: a request in progress blocks the restart; its cancel goes to its server part');
  dir = newDir();
  r = start(dir, record(A));
  try {
    await handshake(r);
    const p = pidOf(await call(r, 'echo'));
    r.send({ jsonrpc: '2.0', id: 900, method: 'tools/call', params: { name: 'hang', arguments: {} } });
    await waitFor(() => r.partLog().some((l) => l.line?.includes('"hang"')));
    writeFileSync(r.rec, record(B));
    assert(pidOf(await call(r, 'echo')) === p, 'while a call hangs, later calls go to the old server part');
    r.send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 900 } });
    await waitFor(() => r.partLog().some((l) => l.line?.includes('notifications/cancelled')));
    const c = r.partLog().find((l) => l.line?.includes('notifications/cancelled'));
    assert(c?.pid === Number(p.replace('pid ', '')), 'cancel reached the old server part');
    const afterCancel = pidOf(await call(r, 'echo'));
    assert(afterCancel !== '' && afterCancel !== p, 'once the hanging call is cancelled, the restart goes ahead');
  } finally { stop(r); rmSync(dir, { recursive: true, force: true }); }
}

async function failures(): Promise<void> {
  console.error('\nR-5: a server part that dies');
  let dir = newDir();
  let r = start(dir, record(A));
  try {
    await handshake(r);
    const p = pidOf(await call(r, 'echo'));
    const dead = await call(r, 'die');
    assert(dead?.error?.code === -32603 && /kg server part exited \(code 3\); the next KG call starts it again/.test(dead.error.message), 'error -32603 with the exit code', JSON.stringify(dead));
    const q = pidOf(await call(r, 'echo'));
    assert(q !== '' && q !== p, 'the next call starts a new server part');
    const replay = r.partLog().filter((l) => `pid ${l.pid}` === q && l.line).map((l) => JSON.parse(l.line).method);
    assert(replay[0] === 'initialize' && replay[1] === 'notifications/initialized' && replay[2] === 'tools/list', 'handshake replayed', replay.join(','));
  } finally { stop(r); rmSync(dir, { recursive: true, force: true }); }

  console.error('\nE-4: the new server part exits during the replay');
  dir = newDir();
  r = start(dir, record(A));
  try {
    await handshake(r);
    await call(r, 'echo');
    writeFileSync(join(dir, 'die-on-init'), '');
    writeFileSync(r.rec, record(B));
    const id1 = ++nextId; const id2 = ++nextId;
    r.send({ jsonrpc: '2.0', id: id1, method: 'tools/call', params: { name: 'echo', arguments: {} } });
    r.send({ jsonrpc: '2.0', id: id2, method: 'tools/call', params: { name: 'echo', arguments: {} } });
    await waitFor(() => r.msgs().filter((m) => m.id === id1 || m.id === id2).length >= 2);
    const e = r.msgs().filter((m) => m.id === id1 || m.id === id2);
    assert(e.length === 2 && e.every((m) => m.error?.code === -32603), 'trigger and waiting request both get the error answer', JSON.stringify(e));
    rmSync(join(dir, 'die-on-init'));
    const p = pidOf(await call(r, 'echo'));
    assert(p !== '', 'the next request starts a server part again');
  } finally { stop(r); rmSync(dir, { recursive: true, force: true }); }
}

async function passThrough(): Promise<void> {
  console.error('\nR-1: large non-ASCII lines pass unchanged both ways; R-3: waiting requests keep their order');
  const dir = newDir();
  const r = start(dir, record(A));
  try {
    await handshake(r);
    const text = '\u20ac\u{1F600}'.repeat(60000);   // ~300 KB of multi-byte characters: several pipe chunks, boundaries inside characters
    const answer = await req(r, 'tools/call', { name: 'big', arguments: { text } });
    assert(answer?.result?.content?.[0]?.text === text, 'a 300 KB non-ASCII request and answer arrive unchanged');
    writeFileSync(r.rec, record(B));
    const i1 = ++nextId; const i2 = ++nextId; const i3 = ++nextId;
    r.child.stdin.write([
      { jsonrpc: '2.0', id: i1, method: 'tools/call', params: { name: 'echo', arguments: {} } },
      { jsonrpc: '2.0', id: i2, method: 'tools/call', params: { name: 'echo', arguments: {} } },
      { jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: i2 } },
      { jsonrpc: '2.0', id: i3, method: 'tools/call', params: { name: 'echo', arguments: {} } },
    ].map((o) => JSON.stringify(o)).join('\n') + '\n');
    await waitFor(() => r.msgs().some((m) => m.id === i3));
    const seen = r.partLog().filter((l) => l.line).map((l) => JSON.parse(l.line)).filter((m) => m.id === i1 || m.id === i2 || m.id === i3 || m.method === 'notifications/cancelled');
    const order = seen.map((m) => (m.method === 'notifications/cancelled' ? 'cancel' : m.id === i1 ? 'r1' : m.id === i2 ? 'r2' : 'r3'));
    assert(order.slice(-4).join(',') === 'r1,r2,cancel,r3', 'waiting requests and the waiting cancel reach the new server part in arrival order', order.join(','));
  } finally { stop(r); rmSync(dir, { recursive: true, force: true }); }
}

async function shutdown(): Promise<void> {
  console.error('\nR-6: the four ways a session ends');
  for (const how of ['stdin', 'SIGINT', 'SIGTERM', 'SIGHUP']) {
    const dir = newDir();
    const r = start(dir, record(A));
    try {
      await handshake(r);
      const pid = Number(pidOf(await call(r, 'echo')).replace('pid ', ''));
      if (how === 'stdin') endInput(r.child); else r.child.kill(how as NodeJS.Signals);
      const code = await Promise.race([r.exited(), sleep(8000).then(() => 'timeout')]);
      assert(code === 0, `${how}: relay exits 0`, String(code));
      await sleep(100);
      assert(!alive(pid), `${how}: the server part is gone`);
    } finally { stop(r); rmSync(dir, { recursive: true, force: true }); }
  }
}

await unit();
await restartFlow();
await portArgument();
await recordEdges();
await failures();
await passThrough();
await shutdown();
console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
