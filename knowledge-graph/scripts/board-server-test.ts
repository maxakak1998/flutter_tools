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
import { execFileSync, spawn, spawnSync, type ChildProcess } from 'child_process';
import { cpSync, symlinkSync, unlinkSync } from 'fs';
import { request, createServer, type IncomingHttpHeaders } from 'http';
import { connect } from 'net';
import { makePrProject } from './fixtures/pr-fixture.js';
import { recordPersonPrompt } from '../src/pr/person-prompt.js';
import { startBoard } from '../src/board/server.js';
import { utimesSync, appendFileSync } from 'fs';
import { createApproval, readApproval, answerApproval, approvalsDir } from '../src/approvals/store.js';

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
  const appr = approvalsDir(kg);
  mkdirSync(appr, { recursive: true });
  const record = (id: string, status: string, via: string): void => writeFileSync(join(appr, `${id}.json`), `${JSON.stringify({
    schema: 'kg-approval/1', id, kind: 'handover', work: `pk-${id}`, subject: { hash: 'sha256:x', text: 'the text' }, bead: 'a-1', packet: `pk-${id}`, asked_by: 's',
    asked_at: '2026-12-16T10:00:00.000Z', status, reason: '', via, answered_at: status === 'pending' ? '' : '2026-12-16T11:00:00.000Z', replaced_by: '',
  }, null, 2)}\n`);
  for (const id of ['a1b2c3d4', 'c0ffee01', 'c0ffee02', 'c0ffee03', '99999999']) record(id, 'pending', '');
  record('5a5a5a5a', 'stale', ''); record('7e7e7e7e', 'rejected', 'cli');
  mkdirSync(join(home, '.knowledge-graph'), { recursive: true });
  const gone = join(home, 'work', 'gone');
  writeFileSync(registryFile, JSON.stringify({ version: 1, projects: { [p]: { name: 'alpha', path: p, id: randomUUID() }, [gone]: { name: 'gone', path: gone, id: randomUUID() } } }));
  return p;
}

interface Running { child: ChildProcess; port: number; token: string; stdout: string; stderr: string; exit: Promise<number | null> }
function run(args: string[], cli: string = CLI, homeDir: string = home): Promise<Running> {
  const child = spawn(process.execPath, [cli, 'board', ...args], { cwd: cwdFolder, env: { ...process.env, HOME: homeDir, KG_PUSH_NO_DEADLINE: '1' }, stdio: ['ignore', 'pipe', 'pipe'] }); // git gets no budget: the checks are about what the board shows (src/board/reader.ts)
  children.push(child);
  const r: Running = { child, port: 0, token: '', stdout: '', stderr: '', exit: new Promise(res => child.on('close', c => res(c))) };
  return new Promise(resolve => {
    child.stderr!.on('data', (c: Buffer) => { r.stderr += c.toString(); });
    child.stdout!.on('data', (c: Buffer) => {
      r.stdout += c.toString();
      // the first line decides: a start that prints no token still resolves, so the assertions on it fail instead of hanging
      const m = /^kg board: http:\/\/127\.0\.0\.1:(\d+)\/(?:#token=([0-9a-f]{32}))?$/m.exec(r.stdout);
      if (m && !r.port) { r.port = Number(m[1]); r.token = m[2] ?? ''; resolve(r); }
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
interface PostOpts { origin?: string | null; token?: string | null; type?: string | null; host?: string }
/** POST /api/answer; the defaults are a valid request (board origin, the token, JSON); null drops a header. */
function post(port: number, token: string, body: unknown, o: PostOpts = {}): Promise<Reply> {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  const headers: Record<string, string> = { 'Content-Length': String(Buffer.byteLength(text)) };
  const origin = o.origin === undefined ? `http://127.0.0.1:${port}` : o.origin;
  if (origin !== null) headers.Origin = origin;
  const tok = o.token === undefined ? token : o.token;
  if (tok !== null) headers['X-KG-Board-Token'] = tok;
  const type = o.type === undefined ? 'application/json' : o.type;
  if (type !== null) headers['Content-Type'] = type;
  if (o.host) headers.Host = o.host;
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path: '/api/answer', method: 'POST', headers }, res => {
      let out = '';
      res.on('data', (c: Buffer) => { out += c.toString(); });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: out }));
    });
    req.on('error', reject);
    req.end(text);
  });
}
const errOf = (r: Reply): string => { try { return String(JSON.parse(r.body).error ?? ''); } catch { return r.body; } };

/** Files only (name -> content hash); directories only by name, since an answer renames a file in a folder and so moves its time. */
function fileSnapshot(roots: string[]): Map<string, string> {
  const snap = new Map<string, string>();
  const add = (path: string): void => {
    const st = statSync(path);
    if (st.isDirectory()) { snap.set(path, 'dir'); for (const n of readdirSync(path)) add(join(path, n)); }
    else snap.set(path, createHash('sha256').update(readFileSync(path)).digest('hex'));
  };
  for (const r of roots) add(r);
  return snap;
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
  assert(live.port > 0 && /^kg board: http:\/\/127\.0\.0\.1:\d+\/#token=[0-9a-f]{32}\n$/.test(live.stdout.split('\n').slice(0, 1).join('\n') + '\n'), 'E-4: first stdout line is the address with #token= of 32 hex characters', live.stdout);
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

  console.error('E-4 token');
  assert(!page.body.includes(live.token), 'E-4: the HTML of GET / does not hold the token value');
  const second = await run([]);
  assert(second.token !== '' && second.token !== live.token, 'E-4: a second start prints another token', `${second.token} / ${live.token}`);
  eq((await post(second.port, live.token, { folder: proj, id: 'a1b2c3d4', answer: 'approve' })).status, 403, 'E-4: the token of an older start is useless');
  second.child.kill('SIGTERM'); await second.exit;

  console.error('E-5 refusals leave the record alone');
  const apprDir = approvalsDir(join(proj, '.knowledge-graph'));
  const recText = (id: string): string => readFileSync(join(apprDir, `${id}.json`), 'utf-8');
  const good = { folder: proj, id: 'a1b2c3d4', answer: 'approve' };
  const untouched = recText('a1b2c3d4');
  const refused: [string, Reply, number, string][] = [
    ['no token header', await post(port, live.token, good, { token: null }), 403, 'token missing or wrong'],
    ['a wrong token', await post(port, live.token, good, { token: 'f'.repeat(32) }), 403, 'token missing or wrong'],
    ['no Origin', await post(port, live.token, good, { origin: null }), 403, 'origin not allowed'],
    ['Origin evil.example', await post(port, live.token, good, { origin: 'http://evil.example' }), 403, 'origin not allowed'],
    ['Origin of another local port', await post(port, live.token, good, { origin: `http://127.0.0.1:${port + 1}` }), 403, 'origin not allowed'],
    ['Host evil.example', await post(port, live.token, good, { host: 'evil.example' }), 403, 'host not allowed'],
    ['a folder outside the project list', await post(port, live.token, { ...good, folder: cwdFolder }), 404, 'no such approval'],
    ['id ../x', await post(port, live.token, { ...good, id: '../x' }), 404, 'no such approval'],
    ['an id that has no record', await post(port, live.token, { ...good, id: 'deadbeef' }), 404, 'no such approval'],
    ['a content type that is not JSON', await post(port, live.token, JSON.stringify(good), { type: 'text/plain' }), 400, ''],
    ['a body that does not parse', await post(port, live.token, '{oops'), 400, ''],
    ['a body over 64 KB', await post(port, live.token, JSON.stringify({ ...good, reason: 'x'.repeat(70_000) })), 400, ''],
    ['an answer that is neither approve nor reject', await post(port, live.token, { ...good, answer: 'maybe' }), 400, ''],
  ];
  for (const [name, r, status, msg] of refused) assert(r.status === status && (!msg || errOf(r) === msg), `E-5: ${name}: ${status}${msg ? ` ${msg}` : ''}`, `${r.status} ${r.body.slice(0, 120)}`);
  eq(recText('a1b2c3d4'), untouched, 'E-5: the record file is the same byte for byte after every refusal');
  assert(!readdirSync(apprDir).some(f => f.endsWith('.lock')), 'E-5: no lock file left');

  console.error('E-6 approve, and a second answer');
  const ok = await post(port, live.token, { folder: proj, id: 'c0ffee01', answer: 'approve' });
  assert(ok.status === 200 && JSON.parse(ok.body).status === 'approved', 'E-6: approve with the token and the board origin: 200 {status: approved}', ok.body);
  const rec = readApproval(join(proj, '.knowledge-graph'), 'c0ffee01');
  eq([rec?.status, rec?.via, rec?.reason], ['approved', 'board', ''], 'E-6: the record is approved via board');
  const once = recText('c0ffee01');
  const again = await post(port, live.token, { folder: proj, id: 'c0ffee01', answer: 'approve' });
  assert(again.status === 409 && errOf(again) === 'already answered: approved via board', 'E-6: a second POST: 409 already answered: approved via board', again.body);
  for (const [id, line] of [['5a5a5a5a', 'already answered: stale'], ['7e7e7e7e', 'already answered: rejected via cli']] as const) {
    const before409 = recText(id);
    const r = await post(port, live.token, { folder: proj, id, answer: 'approve' });
    assert(r.status === 409 && errOf(r) === line, `E-6: ${id} gives 409 ${line}`, r.body);
    eq(recText(id), before409, `E-6: ${id} unchanged byte for byte`);
  }
  eq(recText('c0ffee01'), once, 'E-6: the answered record is unchanged byte for byte');
  const late = answerApproval(join(proj, '.knowledge-graph'), 'c0ffee01', { status: 'rejected', via: 'cli', reason: 'late' });
  assert(!late.ok && late.line === 'already answered: approved via board', 'E-6: a later terminal reject is refused (part 1 rule)');

  console.error('E-10 reject needs a reason');
  for (const [name, reason] of [['an empty reason', ''], ['no reason', undefined], ['a reason of 501 characters', 'x'.repeat(501)]] as const) {
    const r = await post(port, live.token, { folder: proj, id: 'c0ffee02', answer: 'reject', ...(reason === undefined ? {} : { reason }) });
    eq(r.status, 400, `E-10: reject with ${name}: 400`);
  }
  assert(readApproval(join(proj, '.knowledge-graph'), 'c0ffee02')?.status === 'pending', 'E-10: the record is still pending');
  const rj = await post(port, live.token, { folder: proj, id: 'c0ffee02', answer: 'reject', reason: 'split it' });
  const rjRec = readApproval(join(proj, '.knowledge-graph'), 'c0ffee02');
  assert(rj.status === 200 && rjRec?.status === 'rejected' && rjRec.reason === 'split it' && rjRec.via === 'board', 'E-10: reject with "split it": 200, rejected, reason, via board', rj.body);
  assert((await post(port, live.token, { folder: proj, id: 'c0ffee03', answer: 'reject', reason: 'x'.repeat(500) })).status === 200, 'E-10: a reason of exactly 500 characters is accepted');

  console.error('E-7 and E-10 a waiting command is woken');
  const fx = makePrProject({ prefix: 'kg-board-wait-' });
  const waitHome = realpathSync(fx.root);
  const reg = JSON.parse(readFileSync(registryFile, 'utf-8'));
  reg.projects[waitHome] = { name: 'waiter', path: waitHome, id: randomUUID() };
  writeFileSync(registryFile, JSON.stringify(reg));
  const WAIT_DEADLINE_MS = 30_000;
  const waitStart = (id: string): { out: () => string; done: Promise<number | null> } => {
    const c = spawn(process.execPath, [CLI, 'change', 'wait', id], { cwd: fx.root, env: fx.env, stdio: ['ignore', 'pipe', 'pipe'] });
    children.push(c);
    let o = '';
    c.stdout!.on('data', (d: Buffer) => { o += d.toString(); }); c.stderr!.on('data', (d: Buffer) => { o += d.toString(); });
    // The wait has no limit of its own: a wait that is never woken would hang this file. SIGTERM ends it, and the first line of its
    // output names the deadline, so the check below fails under its own name (same value and signal as the F17 guard).
    const timer = setTimeout(() => { o = `deadline ${WAIT_DEADLINE_MS} ms reached\n${o}`; c.kill('SIGTERM'); }, WAIT_DEADLINE_MS);
    return { out: () => o, done: new Promise(res => c.on('close', code => { clearTimeout(timer); res(code); })) };
  };
  const armed = async (id: string): Promise<boolean> => {
    const end = Date.now() + 20000;
    while (Date.now() < end) { if (readdirSync(approvalsDir(fx.kgDir)).some(f => f.startsWith(`${id}.wait-`))) return true; await new Promise(r => setTimeout(r, 50)); }
    return false;
  };
  for (const [answer, reason, line, code] of [['approve', undefined, (id: string) => `approved ${id} (board)`, 0], ['reject', 'split it', (id: string) => `rejected ${id}: split it`, 1]] as const) {
    const w = createApproval(fx.kgDir, { kind: 'release', work: `dev:${answer.padEnd(40, 'a')}`, subject: { hash: 'sha256:x' }, askedBy: 't' });
    const proc = waitStart(w.id);
    assert(await armed(w.id), `${answer}: the wait command is running`);
    const t0 = Date.now();
    const r = await post(port, live.token, { folder: waitHome, id: w.id, answer, ...(reason ? { reason } : {}) });
    const exit = await proc.done;
    assert(r.status === 200 && exit === code && proc.out().includes(line(w.id)) && Date.now() - t0 < 2000, `${answer}: the wait command ends within 2 s with "${line(w.id)}" and exit ${code}`, `${r.status} ${exit} ${proc.out()} ${Date.now() - t0} ms`);
    // E-6: after a board answer a terminal answer is refused, whatever the person typed (part 1 rule, through the real CLI)
    const sessions = join(fx.repo.tmp, 'sessions'); mkdirSync(sessions, { recursive: true });
    const marks = mkdtempSync('/tmp/kgm-');
    const cenv = { ...fx.env, TMPDIR: marks, KG_SESSIONS_DIR: sessions, CLAUDE_CODE_SESSION_ID: 'sess-A' };
    const before = readFileSync(join(approvalsDir(fx.kgDir), `${w.id}.json`), 'utf-8');
    const winner = answer === 'approve' ? 'approved' : 'rejected';
    for (const [cmd, words, extra] of [['reject', `reject ${w.id}`, ['--reason', 'late']], ['approve', `ok ${w.id}`, []]] as const) {
      recordPersonPrompt('sess-A', words, new Date(Date.now() + 5000), { TMPDIR: marks } as NodeJS.ProcessEnv);
      const t = spawnSync(process.execPath, [CLI, 'change', cmd, w.id, ...extra], { cwd: fx.root, env: cenv, encoding: 'utf-8' });
      const said = `${t.stdout}${t.stderr}`;
      assert(t.status === 1 && said.includes(`already answered: ${winner} via board`), `E-6: a terminal \`change ${cmd}\` after the board ${answer} is refused with "already answered: ${winner} via board"`, `${t.status} ${said}`);
    }
    eq(readFileSync(join(approvalsDir(fx.kgDir), `${w.id}.json`), 'utf-8'), before, `E-6: the record is unchanged byte for byte after the terminal attempts (${answer})`);
    rmSync(marks, { recursive: true, force: true });
  }
  rmSync(fx.repo.tmp, { recursive: true, force: true });

  console.error('E-9 read only but for one record');
  {
    const roots = [join(home, 'work', 'alpha')];
    const extras = [join(home, '.knowledge-graph')];
    const snap = (): Map<string, string> => { const m = fileSnapshot(roots); for (const f of fileSnapshot(extras)) m.set(...f); return m; };
    const b = snap();
    for (let i = 0; i < 100; i++) { const r = await get(port, '/api/board'); if (r.status !== 200) { assert(false, `answer ${i} is 200`); break; } }
    const acc = await post(port, live.token, { folder: proj, id: '99999999', answer: 'approve' });
    const a = snap();
    const changed = [...new Set([...b.keys(), ...a.keys()])].filter(k => b.get(k) !== a.get(k)).map(k => relative(proj, k));
    assert(acc.status === 200, 'E-9: the Accept is 200', acc.body);
    eq(changed, [join('.knowledge-graph', 'state', 'approvals', '99999999.json')], 'E-9: 100 GET answers and one POST Accept change exactly that record file');
    assert(![...a.keys()].some(k => k.endsWith('.lock') || k.endsWith('.tmp')), 'E-9: no lock or temp file left');
  }

  // Item 6 (Epic knowle-99jqzd4): one process, one version of page and reader; a missing page fails at start; board_run tells a restart.
  console.error('item 6: page read once at start, board_run, missing page');
  const copyOfDist = (): { dir: string; cli: string; page: string } => {
    const dir = realpathSync(mkdtempSync(join('/tmp', 'kg-bd-')));
    cpSync(join(REPO, 'dist'), join(dir, 'dist'), { recursive: true });
    writeFileSync(join(dir, 'package.json'), readFileSync(join(REPO, 'package.json')));
    symlinkSync(join(REPO, 'node_modules'), join(dir, 'node_modules'));
    return { dir, cli: join(dir, 'dist', 'cli.js'), page: join(dir, 'dist', 'board', 'board.html') };
  };
  {
    const c = copyOfDist();
    const first = await run([], c.cli);
    const before = await get(first.port, '/');
    writeFileSync(c.page, '<!doctype html><html><body>a different page, written after the start</body></html>');
    const after = await get(first.port, '/');
    assert(before.status === 200 && after.body === before.body, 'E-1: a page file replaced after the start changes nothing the board sends', `before ${before.body.length} bytes, after ${after.body.length} bytes`);
    const second = await run([], c.cli);
    const b1 = (JSON.parse((await get(first.port, '/api/board')).body) as { board_run?: string }).board_run;
    const b1again = (JSON.parse((await get(first.port, '/api/board')).body) as { board_run?: string }).board_run;
    const b2 = (JSON.parse((await get(second.port, '/api/board')).body) as { board_run?: string }).board_run;
    assert(typeof b1 === 'string' && /^[0-9a-f]{8}$/.test(b1) && b1 === b1again, 'E-6: one board gives the same board_run on two requests (8 hex characters)', String(b1));
    assert(typeof b2 === 'string' && b2 !== b1, 'E-6: two boards give two different board_run values', `${b1} ${b2}`);
    first.child.kill('SIGTERM'); second.child.kill('SIGTERM');
    await first.exit; await second.exit;
    rmSync(c.dir, { recursive: true, force: true });
  }
  {
    const c = copyOfDist();
    unlinkSync(c.page);
    const probe = createServer();
    await new Promise<void>(res => probe.listen(0, '127.0.0.1', res));
    const freePort = (probe.address() as { port: number }).port;
    await new Promise<void>(res => probe.close(() => res()));
    const r = await run(['--port', String(freePort)], c.cli);
    // A board that starts anyway never exits: bound the wait so a regression fails this check instead of hanging the file.
    const code = await Promise.race([r.exit, new Promise<string>(res => setTimeout(() => res('still running'), 8000))]);
    if (code === 'still running') { r.child.kill('SIGKILL'); await r.exit; }
    const lines = r.stderr.split('\n').filter(l => l.startsWith('kg board:'));
    assert(code === 1 && lines.length === 1 && lines[0].startsWith(`kg board: cannot read the page ${c.page}: `), 'E-2: kg board with the page file missing exits 1 with the one cannot-read line', `${code} ${r.stderr}`);
    const again = createServer();
    const bound = await new Promise<boolean>(res => { again.once('error', () => res(false)); again.listen(freePort, '127.0.0.1', () => res(true)); });
    again.close();
    assert(bound, 'E-2: the port is still free afterwards (nothing listened)');
    rmSync(c.dir, { recursive: true, force: true });
  }

  // Epic knowle-vib4568 BR-4: a board that started before a newer install knows its code changed (server.js, reader.js and board.html stand for the build).
  console.error('R-5 code_changed');
  {
    const files = ['server.js', 'reader.js', 'board.html'];
    // one fresh folder and board per case, so each case starts from "unchanged"
    const caseOf = async (name: string, mutate: (file: string) => void, want: boolean, file: string): Promise<void> => {
      const codeDir = realpathSync(mkdtempSync(join('/tmp', 'kg-board-code-')));
      for (const f of files) writeFileSync(join(codeDir, f), `// ${f}\n`);
      const srv = await startBoard({ port: 0, home, codeDir } as Parameters<typeof startBoard>[0]);
      const changed = async (): Promise<unknown> => (JSON.parse((await get(srv.port, '/api/board')).body) as { code_changed?: boolean }).code_changed;
      if (!want) { eq(await changed(), false, `R-5: ${name}: false while the watched files are unchanged`); eq(await changed(), false, `R-5: ${name}: false on a second request`); }
      else {
        eq(await changed(), false, `R-5: ${name}: false before the change`);
        mutate(join(codeDir, file));
        eq(await changed(), true, `R-5: ${name}: true after the change`);
      }
      await srv.close();
      rmSync(codeDir, { recursive: true, force: true });
    };
    await caseOf('unchanged', () => undefined, false, 'server.js');
    for (const f of files) await caseOf(`${f} gets a new modification time`, file => { const t = new Date(Date.now() + 60_000); utimesSync(file, t, t); }, true, f);
    await caseOf('reader.js changes size, same modification time', file => { const mt = statSync(file).mtime; appendFileSync(file, 'x'); utimesSync(file, mt, mt); }, true, 'reader.js');
    await caseOf('E-8 board.html is missing', file => unlinkSync(file), true, 'board.html');
    {
      // a board run from src/ (no .js files in its folder) watches nothing and never says changed
      const srv = await startBoard({ port: 0, home });
      eq((JSON.parse((await get(srv.port, '/api/board')).body) as { code_changed?: boolean }).code_changed, false, 'R-5: a board run from source reports code_changed false');
      await srv.close();
    }
  }

  console.error('last port: board.json keeps the port (knowle-i6upzvn item 3)');
  {
    const homes: string[] = [];
    const freshHome = (): string => { const h = realpathSync(mkdtempSync(join(tmpdir(), 'kg-board-port-'))); homes.push(h); return h; };
    const fileOf = (h: string): string => join(h, '.knowledge-graph', 'board.json');
    const saved = (h: string): unknown => { try { return JSON.parse(readFileSync(fileOf(h), 'utf-8')); } catch { return undefined; } };
    const stopIt = async (r: Running): Promise<void> => { r.child.kill('SIGTERM'); await r.exit; };
    const listener = async (): Promise<{ port: number; close: () => void }> => {
      const srv = createServer();
      await new Promise<void>(res => srv.listen(0, '127.0.0.1', res));
      return { port: (srv.address() as { port: number }).port, close: () => { srv.close(); } };
    };
    const freePort = async (): Promise<number> => { const l = await listener(); l.close(); return l.port; };
    const lastUsed = (p: number): string => `kg board: port ${p} (last used) is in use: this board uses another one`;

    // R-3 and E-4: no file (and no ~/.knowledge-graph folder): a system port, written; the next start has the same port
    const h1 = freshHome();
    const a = await run([], CLI, h1);
    assert(a.port > 0 && JSON.stringify(saved(h1)) === JSON.stringify({ port: a.port }), 'R-3 E-4: no board.json: a system port, written to a folder the write created', `${a.port} ${JSON.stringify(saved(h1))} ${a.stderr}`);
    await stopIt(a);
    const a2 = await run([], CLI, h1);
    eq(a2.port, a.port, 'R-3: started again after a stop it listens on the same port');
    assert(!a2.stderr.includes('last used'), 'R-3: and prints no fallback line', a2.stderr);
    // E-3 and R-4: a second board of the same user falls back, the file keeps the first port
    const a3 = await run([], CLI, h1);
    assert(a3.port > 0 && a3.port !== a.port && a3.stderr.includes(lastUsed(a.port)) && JSON.stringify(saved(h1)) === JSON.stringify({ port: a.port }), 'E-3 R-4: a second board: the line, another port, board.json still holds the first', `${a3.port} ${a3.stderr}`);
    assert(a3.stdout.startsWith('kg board: http://127.0.0.1:'), 'R-4: the address line is still printed');
    await stopIt(a2); await stopIt(a3);

    // R-3: a broken file is no file and is rewritten
    for (const [label, body] of [['not json', 'not json'], ['no port', '{}'], ['port 0', '{"port":0}'], ['port above 65535', '{"port":70000}'], ['port as text', '{"port":"8080"}'], ['port not whole', '{"port":1.5}']]) {
      const h = freshHome();
      mkdirSync(join(h, '.knowledge-graph'), { recursive: true });
      writeFileSync(fileOf(h), body);
      const r = await run([], CLI, h);
      assert(r.port > 0 && !r.stderr.includes('last used') && JSON.stringify(saved(h)) === JSON.stringify({ port: r.port }), `R-3: a broken board.json (${label}) is treated as none and rewritten`, `${r.stderr} ${JSON.stringify(saved(h))}`);
      await stopIt(r);
    }

    // R-4: the saved port is held by another listener
    const h2 = freshHome();
    const held = await listener();
    mkdirSync(join(h2, '.knowledge-graph'), { recursive: true });
    writeFileSync(fileOf(h2), JSON.stringify({ port: held.port }));
    const b = await run([], CLI, h2);
    assert(b.port > 0 && b.port !== held.port && b.stderr.includes(lastUsed(held.port)) && JSON.stringify(saved(h2)) === JSON.stringify({ port: held.port }), 'R-4: the saved port is taken: the line, another port, board.json unchanged', `${b.port} ${b.stderr}`);
    await stopIt(b);

    // R-5: --port N is written; a taken N exits 2 and leaves the file
    const h3 = freshHome();
    const n = await freePort();
    const c = await run(['--port', String(n)], CLI, h3);
    assert(c.port === n && JSON.stringify(saved(h3)) === JSON.stringify({ port: n }), 'R-5: --port N listens on N and board.json then holds N', `${c.port} ${JSON.stringify(saved(h3))}`);
    await stopIt(c);
    const before = readFileSync(fileOf(h3), 'utf-8');
    const d = await run(['--port', String(held.port)], CLI, h3);
    eq(await d.exit, 2, 'R-5: --port N held by another listener exits 2');
    assert(d.stderr.includes(`kg board: port ${held.port} is in use | fix: pick another with --port, or leave --port out`) && readFileSync(fileOf(h3), 'utf-8') === before, 'R-5: with today\'s message and board.json unchanged', d.stderr);
    held.close();

    // E-5 and R-5: board.json is a folder: no saved port, the write fails with one line, the board serves
    const h4 = freshHome();
    mkdirSync(fileOf(h4), { recursive: true });
    const e = await run([], CLI, h4);
    assert(e.port > 0 && e.stderr.includes(`kg board: cannot keep the port in ${fileOf(h4)}: `) && !e.stderr.includes('last used'), 'E-5 R-5: board.json that cannot be written: one line with the file, no fallback line', e.stderr);
    eq((await get(e.port, '/')).status, 200, 'R-5: and the board serves');
    await stopIt(e);
    for (const h of homes) rmSync(h, { recursive: true, force: true });
  }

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
