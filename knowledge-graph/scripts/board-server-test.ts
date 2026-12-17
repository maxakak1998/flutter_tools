#!/usr/bin/env npx tsx
/**
 * kg board server and command (Epic knowle-79m9b55, packet kg-board, T-3.2): `node dist/cli.js board` with HOME set to
 * a fixture. Covers the command line (E-17), the refusals and headers (E-16) and the no-write snapshot over 100 answers
 * (E-18). Needs the build: `npm run build` first (the suite runners build once).
 * Usage: npx tsx scripts/board-server-test.ts
 */
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, realpathSync, readFileSync, readdirSync, statSync, existsSync } from 'fs';
import { join, dirname, relative } from 'path';
import { tmpdir } from 'os';
import { fileURLToPath } from 'url';
import { randomUUID, createHash } from 'crypto';
import { execFileSync, spawn, type ChildProcess } from 'child_process';
import { request, createServer, type IncomingHttpHeaders } from 'http';
import { connect } from 'net';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = join(REPO, 'dist', 'cli.js');
let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const eq = (a: unknown, b: unknown, name: string): void => assert(JSON.stringify(a) === JSON.stringify(b), name, `got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);

const home = realpathSync(mkdtempSync(join(tmpdir(), 'kg-board-server-')));
const cwdFolder = realpathSync(mkdtempSync(join(tmpdir(), 'kg-board-cwd-')));
const registryFile = join(home, '.knowledge-graph', 'registry.json');
const children: ChildProcess[] = [];

const git = (cwd: string, ...args: string[]): void => { execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { cwd, stdio: 'ignore' }); };

function fixture(): string {
  const p = join(home, 'work', 'alpha');
  mkdirSync(join(p, '.knowledge-graph', 'sync', 'chunks'), { recursive: true });
  mkdirSync(join(p, '.knowledge-graph', 'state', 'pr', 'k-1'), { recursive: true });
  git(p, 'init', '-q', '-b', 'main');
  writeFileSync(join(p, 'f.txt'), '1'); git(p, 'add', 'f.txt'); git(p, 'commit', '-q', '-m', 'one');
  git(p, 'branch', 'feat/x');
  writeFileSync(join(p, 'f.txt'), '2'); git(p, 'commit', '-q', '-am', 'two');
  const chunk = (ref: string, status: string): void => {
    const id = randomUUID();
    writeFileSync(join(p, '.knowledge-graph', 'sync', 'chunks', `${id}.json`), JSON.stringify({
      sync_id: id, category: 'issue', issue_ref: ref, issue_status: status, issue_priority: 'p1', blocked_by: [], summary: `Title ${ref}`, content: `Title ${ref}\n\nbody`,
      tags: [], lifecycle: 'active', created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-10T00:00:00.000Z', version: 1,
    }));
  };
  chunk('a-1', 'open'); chunk('a-2', 'closed');
  writeFileSync(join(p, '.knowledge-graph', 'state', 'pr', 'k-1', 'packet.json'), JSON.stringify({
    schema: 'kg-pr-packet/1', id: 'k-1', title: 'P', mode: 'full', branch: 'feat/x', target: 'main', bead: { ref: 'a-1', version: 1, content_sha256: 'x' },
    change: { url: 'https://github.com/acme/kg/pull/1', opened_at: '2026-12-10T00:00:00.000Z' }, handed_over: { at: '', diff_hash: '', packet_hash: '' }, updated_at: '2026-12-10T00:00:00.000Z',
  }));
  // what the board reads besides the sync files: packet run files, step markers, ticks, a step bead and questions (one recent, one old)
  const kg = join(p, '.knowledge-graph');
  mkdirSync(join(kg, 'state', 'pr', 'k-1', 'runs'), { recursive: true });
  writeFileSync(join(kg, 'state', 'pr', 'k-1', 'runs', 'r-1.json'), '{}');
  mkdirSync(join(kg, 'state', 'steps'), { recursive: true });
  writeFileSync(join(kg, 'state', 'steps', 's-1.json'), JSON.stringify({ ref: 'a-1/k-1/T-1', at: '2026-12-10T00:00:00.000Z' }));
  const stepId = randomUUID();
  writeFileSync(join(kg, 'sync', 'chunks', `${stepId}.json`), JSON.stringify({ sync_id: stepId, category: 'issue', issue_ref: 'a-1/k-1/T-1', issue_status: 'open', issue_priority: 'p1', blocked_by: [], summary: 'T-1 step', content: 'T-1 step', tags: ['pr-step'], lifecycle: 'active', created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-10T00:00:00.000Z', version: 1 }));
  for (const [label, at] of [['recent question', new Date().toISOString()], ['old question', '2026-01-01T00:00:00.000Z']]) {
    const qid = randomUUID();
    writeFileSync(join(kg, 'sync', 'chunks', `${qid}.json`), JSON.stringify({ sync_id: qid, category: 'question', summary: label, content: label, tags: [], lifecycle: 'active', issue_ref: '', created_at: at, updated_at: at, version: 1 }));
  }
  mkdirSync(join(home, '.knowledge-graph'), { recursive: true });
  const gone = join(home, 'work', 'gone');
  writeFileSync(registryFile, JSON.stringify({ version: 1, projects: { [p]: { name: 'alpha', path: p, id: randomUUID() }, [gone]: { name: 'gone', path: gone, id: randomUUID() } } }));
  return p;
}

interface Running { child: ChildProcess; port: number; stdout: string; stderr: string; exit: Promise<number | null> }
function run(args: string[]): Promise<Running> {
  const child = spawn(process.execPath, [CLI, 'board', ...args], { cwd: cwdFolder, env: { ...process.env, HOME: home }, stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(child);
  const r: Running = { child, port: 0, stdout: '', stderr: '', exit: new Promise(res => child.on('close', c => res(c))) };
  return new Promise(resolve => {
    child.stderr!.on('data', (c: Buffer) => { r.stderr += c.toString(); });
    child.stdout!.on('data', (c: Buffer) => {
      r.stdout += c.toString();
      const m = /^kg board: http:\/\/127\.0\.0\.1:(\d+)\/$/m.exec(r.stdout);
      if (m && !r.port) { r.port = Number(m[1]); resolve(r); }
    });
    r.exit.then(() => resolve(r));
  });
}

interface Reply { status: number; headers: IncomingHttpHeaders; body: string }
function get(port: number, path: string, o: { method?: string; headers?: Record<string, string> } = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method: o.method ?? 'GET', headers: o.headers }, res => {
      let body = '';
      res.on('data', (c: Buffer) => { body += c.toString(); });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}
function raw(port: number, text: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const s = connect(port, '127.0.0.1', () => s.write(text));
    let out = '';
    s.on('data', (c: Buffer) => { out += c.toString(); });
    s.on('end', () => resolve(out)); s.on('error', reject);
  });
}

function snapshot(roots: string[], extra: string[]): Map<string, string> {
  const snap = new Map<string, string>();
  const add = (path: string, base: string): void => {
    const st = statSync(path);
    snap.set(relative(base, path) || '.', `${st.isDirectory() ? 'dir' : st.size}|${st.isFile() ? createHash('sha256').update(readFileSync(path)).digest('hex') : ''}|${st.mtimeMs}`);
    if (st.isDirectory()) for (const n of readdirSync(path)) add(join(path, n), base);
  };
  for (const r of roots) add(r, dirname(r));
  for (const f of extra) add(f, dirname(f));
  return snap;
}

async function main(): Promise<void> {
  if (!existsSync(CLI)) { console.error('dist/cli.js missing: run `npm run build` first'); process.exit(2); }
  const proj = fixture();

  console.error('E-17 command');
  for (const bad of ['abc', '70000', '0', '-1']) {
    const r = await run(['--port', bad]);
    eq(await r.exit, 2, `--port ${bad} exits 2`);
    assert(/usage: kg board/.test(r.stderr), `--port ${bad} prints a usage line`, r.stderr);
  }
  const holder = createServer();
  await new Promise<void>(res => holder.listen(0, '127.0.0.1', res));
  const busy = (holder.address() as { port: number }).port;
  const inUse = await run(['--port', String(busy)]);
  eq(await inUse.exit, 2, 'port in use exits 2');
  assert(inUse.stderr.includes(`kg board: port ${busy} is in use | fix: pick another with --port, or leave --port out`), 'port in use prints the fix line', inUse.stderr);
  holder.close();

  const live = await run([]);
  assert(live.port > 0 && /^kg board: http:\/\/127\.0\.0\.1:\d+\/\n$/.test(live.stdout.split('\n').slice(0, 1).join('\n') + '\n'), 'first stdout line is the address', live.stdout);
  const port = live.port;

  console.error('E-16 refusals and headers');
  const page = await get(port, '/');
  eq([page.status, page.headers['content-type']], [200, 'text/html; charset=utf-8'], 'GET / serves the page');
  eq(page.headers['content-security-policy'], "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src data:", 'the page carries the CSP');
  const api = await get(port, '/api/board');
  eq([api.status, api.headers['content-type'], api.headers['cache-control']], [200, 'application/json', 'no-store'], 'GET /api/board is JSON, no-store');
  const data = JSON.parse(api.body) as { projects: unknown[]; beads: { ref: string; stage: string }[] };
  assert(data.projects.length === 1 && (data as unknown as { missing: unknown[] }).missing.length === 1 && (data as unknown as { older_questions: unknown[] }).older_questions.length === 1 && data.beads.some(b => b.ref === 'a-1' && b.stage === 'merged'), 'the board data holds the fixture (a-1 merged by real git)', api.body.slice(0, 300));
  assert([page, api].every(r => r.headers['x-content-type-options'] === 'nosniff'), 'every answer carries nosniff');
  const evil = await get(port, '/api/board', { headers: { Host: 'evil.example' } });
  assert(evil.status === 403 && !evil.body.includes('a-1') && !!JSON.parse(evil.body).error, 'Host evil.example: 403, short JSON error, no board data');
  const origin = await get(port, '/api/board', { headers: { Origin: 'http://evil.example' } });
  assert(origin.status === 403 && !origin.body.includes('a-1'), 'Origin evil.example: 403, no board data');
  for (const m of ['POST', 'PUT', 'OPTIONS', 'HEAD']) eq((await get(port, '/api/board', { method: m })).status, 405, `${m} gives 405`);
  eq((await get(port, '/nope')).status, 404, '/nope gives 404');
  eq((await get(port, '/api/board', { headers: { Host: `localhost:${port}` } })).status, 200, 'Host localhost is allowed');
  eq((await get(port, '/api/board', { headers: { Host: `[::1]:${port}` } })).status, 200, 'Host [::1] is allowed');
  eq((await get(port, '/api/board', { headers: { Origin: `http://localhost:${port}` } })).status, 200, 'a local Origin is allowed');
  assert((await raw(port, 'GET /api/board HTTP/1.0\r\n\r\n')).split('\r\n')[0].includes(' 403 '), 'HTTP/1.0 with no Host header gets 403');

  console.error('E-18 no write');
  const before = snapshot([join(home, 'work')], [join(home, '.knowledge-graph')]);
  for (let i = 0; i < 100; i++) { const r = await get(port, '/api/board'); if (r.status !== 200) { assert(false, `answer ${i} is 200`); break; } }
  const after = snapshot([join(home, 'work')], [join(home, '.knowledge-graph')]);
  const diff = [...new Set([...before.keys(), ...after.keys()])].filter(k => before.get(k) !== after.get(k));
  assert(before.size > 20 && diff.length === 0, '100 answers: no file added, removed, changed or touched (.git included)', diff.slice(0, 5).join(', '));
  assert(![...after.keys()].some(k => k.endsWith('index.lock')), 'no index.lock left');

  console.error('E-17 shutdown');
  live.child.kill('SIGTERM');
  eq(await live.exit, 0, 'SIGTERM ends it with exit 0');
  assert(!existsSync(join(proj, '.knowledge-graph', 'daemon.pid')) && !existsSync(join(proj, '.knowledge-graph', 'data', 'daemon.pid')), 'no daemon.pid appeared in the fixture project');
  assert(readdirSync(join(proj, '.knowledge-graph')).sort().join() === ['state', 'sync'].join(), 'the project .knowledge-graph folder holds only what the fixture put there');
  // A signal sent the moment the address line is read must find its handler already installed (before the fix, about 1 start in 10 died by the signal: exit null)
  const codes: (number | null)[] = [];
  for (let i = 0; i < 25; i++) {
    const r = await run([]);
    r.child.kill(i % 2 ? 'SIGINT' : 'SIGTERM');
    codes.push(await r.exit);
  }
  eq(codes.filter(c => c !== 0), [], 'SIGINT and SIGTERM sent at once after the address line always end it with exit 0 (25 starts)');
}

main().catch(e => { console.error(e); failed++; }).finally(() => {
  for (const c of children) if (c.exitCode === null) c.kill('SIGKILL');
  rmSync(home, { recursive: true, force: true }); rmSync(cwdFolder, { recursive: true, force: true });
  console.error(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
});
