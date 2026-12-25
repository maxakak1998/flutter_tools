#!/usr/bin/env npx tsx
/**
 * kg board media (packet board-approval-media): `GET /api/media` lists a bead's attachments and proof captures and
 * `GET /media` hands out their bytes, and nothing else. The board runs in this process from `src/` with a temp HOME and is
 * asked over HTTP only.
 * Usage: npx tsx scripts/board-media-test.ts
 */
import { mkdirSync, writeFileSync, readFileSync, readdirSync, lstatSync, rmSync, symlinkSync, realpathSync, renameSync, truncateSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { createHash, randomUUID } from 'crypto';
import { request, type IncomingHttpHeaders } from 'http';
import { tempDir } from './fixtures/test-cleanup.js';
import { startBoard } from '../src/board/server.js';
import { recordId } from '../src/pr/evidence.js';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const eq = (a: unknown, b: unknown, name: string): void => assert(JSON.stringify(a) === JSON.stringify(b), name, `got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');
const bytes = (tag: string, n = 100): Buffer => Buffer.from(Array.from({ length: n }, (_, i) => (i + tag.length * 7 + tag.charCodeAt(0)) % 251));

const home = realpathSync(tempDir('kg-board-media-'));
process.env.HOME = home;
const outside = join(home, 'outside');
mkdirSync(outside, { recursive: true });
const SECRET = Buffer.from('SECRET-BYTES-OUTSIDE-THE-FOLDERS');
writeFileSync(join(outside, 'secret.png'), SECRET);

const projects: Record<string, { name: string; path: string; id: string }> = {};
function register(name: string, path: string): void {
  projects[path] = { name, path, id: randomUUID() };
  mkdirSync(join(home, '.knowledge-graph'), { recursive: true });
  writeFileSync(join(home, '.knowledge-graph', 'registry.json'), JSON.stringify({ version: 1, projects }));
}
function project(name: string): string {
  const p = join(home, 'work', name);
  for (const d of ['sync/chunks', 'sync/attachments', 'attachments', 'state/pr']) mkdirSync(join(p, '.knowledge-graph', d), { recursive: true });
  register(name, p);
  return p;
}
const kg = (p: string): string => join(p, '.knowledge-graph');

function bead(p: string, ref: string, refs: string[] = []): void {
  const id = randomUUID();
  writeFileSync(join(kg(p), 'sync', 'chunks', `${id}.json`), JSON.stringify({
    sync_id: id, category: 'issue', issue_ref: ref, issue_status: 'open', issue_priority: 'p2', blocked_by: [], summary: ref, content: `${ref}\n\nbody`,
    tags: [], lifecycle: 'active', created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-10T00:00:00.000Z', version: 1, attachment_refs: refs,
  }));
}
/** An attachment as `attachment_add` leaves it; `here: false` keeps only its sync file. */
function attachment(p: string, content: Buffer, filename: string | null, ext: string, here = true): string {
  const h = sha(content);
  if (filename !== null) writeFileSync(join(kg(p), 'sync', 'attachments', `${h}.json`), JSON.stringify({ sha256: h, filename, mime: 'x', size_bytes: content.length }));
  if (here) writeFileSync(join(kg(p), 'attachments', `${h}.${ext}`), content);
  return h;
}
function packet(p: string, id: string, ref: string, updated: string): string {
  const dir = join(kg(p), 'state', 'pr', id);
  mkdirSync(join(dir, 'runs'), { recursive: true });
  mkdirSync(join(dir, 'evidence'), { recursive: true });
  writeFileSync(join(dir, 'packet.json'), JSON.stringify({ schema: 'kg-pr-packet/1', id, title: id, branch: 'b', target: 'main', bead: { ref, version: 1, content_sha256: 'x' }, updated_at: updated }));
  return dir;
}
let clock = 0;
/** One attached-file record, as `attachFile` writes it; returns the stored file name. */
function capture(dir: string, name: string, content: Buffer, rows: string[], steps: string, o: { diff?: string; old?: boolean; retired?: boolean; keep?: boolean; fileName?: string } = {}): string {
  const stored = `${sha(content).slice(0, 8)}-${name}`;
  if (o.keep !== false) writeFileSync(join(dir, 'evidence', stored), content);
  const body = {
    schema: 'kg-pr-run/1', kind: 'file', rows, steps, by: 't', file_name: o.fileName ?? `evidence/${stored}`, file_kind: 'image', file_sha256: sha(content), file_bytes: content.length,
    exit_code: 0, started_at: new Date(Date.parse('2026-12-12T00:00:00.000Z') + 1000 * clock++).toISOString(), duration_ms: 0,
    diff_hash: o.diff ?? 'sha256:now', head_sha: 'h', dirty: false, kg_version: '0', ...(o.old ? { old_code: true } : {}),
  };
  const id = recordId(body);
  writeFileSync(join(dir, 'runs', `${id}.json`), JSON.stringify({ ...body, id }));
  if (o.retired) {
    mkdirSync(join(dir, 'retired'), { recursive: true });
    writeFileSync(join(dir, 'retired', `${id}.json`), JSON.stringify({ schema: 'kg-pr-retire/1', id, reason: 'x', by: 't', at: '2026-12-13T00:00:00.000Z' }));
  }
  return stored;
}

interface Res { status: number; headers: IncomingHttpHeaders; body: Buffer }
let port = 0;
function ask(path: string, o: { method?: string; headers?: Record<string, string> } = {}): Promise<Res> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method: o.method ?? 'GET', headers: o.headers, agent: false }, res => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end();
  });
}
const enc = encodeURIComponent;
const media = (folder: string, pkt: string, file: string): string => `/media?folder=${enc(folder)}&packet=${enc(pkt)}&file=${enc(file)}`;
/* eslint-disable @typescript-eslint/no-explicit-any */
async function items(folder: string, ref: string, pkt = ''): Promise<{ status: number; items: any[] }> {
  const r = await ask(`/api/media?folder=${enc(folder)}&ref=${enc(ref)}&packet=${enc(pkt)}`);
  let body: any = {};
  try { body = JSON.parse(r.body.toString()); } catch { /* not JSON */ }
  return { status: r.status, items: body.items ?? [] };
}

/** Size and time of every entry under `dir`, links not followed. */
function snapshot(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    const st = lstatSync(path);
    out.push(`${path} ${st.size} ${st.mtimeMs}`);
    if (st.isDirectory()) out.push(...snapshot(path));
  }
  return out;
}
const names = (dir: string): string[] => snapshot(dir).map(l => l.split(' ')[0]);

async function main(): Promise<void> {
  const p = project('alpha');
  const A = bytes('a'), MISSING = bytes('missing'), SHARED = bytes('shared'), ONLYCAP = bytes('onlycap'), OLD = bytes('older'), NEW = bytes('newer'), BEFORE = bytes('before'), VIDEO = bytes('video', 1000), PDF = bytes('pdf'), OTHER = bytes('other');
  const a = attachment(p, A, 'login screen.png', 'png');
  const miss = attachment(p, MISSING, 'checkout.png', 'png', false);
  const shared = attachment(p, SHARED, null, 'png');
  const onlycap = attachment(p, ONLYCAP, 'attached.png', 'png', false);
  bead(p, 'm-1', [`${a}|the login screen`, `${miss}|`, `${shared}|shared shot`, `${onlycap}|`]);
  bead(p, 'm-none');
  const older = packet(p, 'pk-0', 'm-1', '2026-12-02T00:00:00.000Z');
  capture(older, 'older-packet.png', bytes('pk0'), ['EV-1'], 'old packet');
  const dir = packet(p, 'pk-1', 'm-1', '2026-12-11T00:00:00.000Z');
  const sharedFile = capture(dir, 'shared.png', SHARED, ['EV-1'], 'open the board');
  capture(dir, 'shared-again.png', SHARED, ['EV-2'], 'open the panel');
  const onlyFile = capture(dir, 'only.png', ONLYCAP, ['EV-9'], 'from the capture');
  capture(dir, 'first.png', OLD, ['EV-3'], 'first try', { diff: 'sha256:before' });
  const newFile = capture(dir, 'second.png', NEW, ['EV-3'], 'second try');
  const beforeFile = capture(dir, 'fault.png', BEFORE, ['EV-4'], 'see the fault', { old: true, diff: 'sha256:before' });
  const videoFile = capture(dir, 'checkout.mp4', VIDEO, ['EV-5'], 'play it');
  const pdfFile = capture(dir, 'report.pdf', PDF, ['EV-6', 'EV-7'], 'read it');
  const goneFile = capture(dir, 'gone.png', OTHER, ['EV-8'], 'deleted copy', { keep: false });
  capture(dir, 'run.log', bytes('log'), ['EV-10'], 'a text log');
  capture(dir, 'retired.png', bytes('retired'), ['EV-11'], 'withdrawn', { retired: true });
  capture(dir, 'unsafe.png', bytes('unsafe'), ['EV-12'], 'unsafe name', { fileName: 'evidence/../../x.png' });

  const board = await startBoard({ port: 0, home });
  port = board.port;
  const before = snapshot(home);

  console.error('board-media: the items of a bead');
  const item = (packetId: string, file: string, kind: string, name: string, notes: string[], present = true): any => ({ packet: packetId, file, kind, name, notes, present });
  const all = await items(p, 'm-1');
  const want = [
    item('', `${a}.png`, 'image', 'login screen.png', ['the login screen']),
    item('', '', 'image', 'checkout.png', [], false),
    item('', `${shared}.png`, 'image', `${shared}.png`, ['shared shot', 'EV-1: open the board', 'EV-2: open the panel']),
    item('pk-1', onlyFile, 'image', 'attached.png', ['EV-9: from the capture']),
    item('pk-1', newFile, 'image', 'second.png', ['EV-3: second try']),
    item('pk-1', beforeFile, 'image', 'fault.png', ['EV-4 (before the change): see the fault']),
    item('pk-1', videoFile, 'video', 'checkout.mp4', ['EV-5: play it']),
    item('pk-1', pdfFile, 'file', 'report.pdf', ['EV-6, EV-7: read it']),
    item('pk-1', goneFile, 'image', 'gone.png', ['EV-8: deleted copy'], false),
  ];
  eq([all.status, all.items.length], [200, want.length], 'board-media R-5: the list answers with one item per content');
  want.forEach((w, i) => {
    const got = all.items[i] ?? {};
    // a copy that is nowhere has no file to name: only the other fields are compared
    const seen = w.present ? got : { ...got, file: w.file };
    eq(seen, w, `board-media R-5: item ${i + 1} is ${w.name}`);
  });
  eq((await items(p, 'm-1', 'pk-1')).items, all.items, 'board-media R-6: a question of the bead\'s packet gets everything');
  const oth = (await items(p, 'm-1', 'pk-0')).items;
  eq(oth.map(x => [x.name, x.present, x.notes]), [['login screen.png', true, ['the login screen']], ['checkout.png', false, []], [`${shared}.png`, true, ['shared shot']], ['attached.png', false, []]], 'board-media E-10: a question of another packet gets the attachments only');
  eq(await items(p, 'm-none'), { status: 200, items: [] }, 'board-media R-5: a bead with no media has an empty list');
  eq([(await items(p, 'nope')).status, (await items(join(home, 'nowhere'), 'm-1')).status], [404, 404], 'board-media R-5: an unknown bead or folder answers 404');
  const api = await ask(`/api/media?folder=${enc(p)}&ref=m-1&packet=`);
  assert(!(await ask('/api/board')).body.toString().includes('login screen.png') && api.status === 200, 'board-media R-5: the answer of /api/board holds no media');

  console.error('board-media: bytes, types and headers');
  const q = media(p, '', `${a}.png`);
  const full = await ask(q);
  assert(full.status === 200 && full.body.equals(A), 'board-media R-7: an attachment is sent byte for byte', `${full.status} ${full.body.length}`);
  eq(['content-type', 'x-content-type-options', 'cross-origin-resource-policy', 'referrer-policy', 'cache-control', 'accept-ranges', 'content-length', 'content-disposition', 'x-frame-options'].map(h => full.headers[h] ?? null),
    ['image/png', 'nosniff', 'same-origin', 'no-referrer', 'private, max-age=3600', 'bytes', '100', null, 'SAMEORIGIN'], 'board-media R-7: the headers of a picture');
  const cap = await ask(media(p, 'pk-1', videoFile));
  assert(cap.status === 200 && cap.body.equals(VIDEO) && cap.headers['content-type'] === 'video/mp4', 'board-media R-7: a capture is sent with its type', `${cap.status} ${cap.headers['content-type']}`);
  for (const [name, type, download] of [['x.svg', 'application/octet-stream', true], ['x.heic', 'application/octet-stream', true], ['x.mkv', 'application/octet-stream', true], ['SHOT.PNG', 'image/png', false], ['x.pdf', 'application/pdf', false], ['x.jpeg', 'image/jpeg', false], ['x.mov', 'video/quicktime', false], ['x.webm', 'video/webm', false]] as const) {
    writeFileSync(join(kg(p), 'attachments', name), name);
    const r = await ask(media(p, '', name));
    eq([r.status, r.headers['content-type'] ?? null, String(r.headers['content-disposition'] ?? '').startsWith('attachment'), r.body.toString()], [200, type, download, name], `board-media E-14: ${name}`);
    rmSync(join(kg(p), 'attachments', name));
  }

  console.error('board-media: ranges');
  const range = (value: string): Promise<Res> => ask(q, { headers: { Range: value } });
  for (const [value, from, to] of [['bytes=0-9', 0, 9], ['bytes=40-59', 40, 59], ['bytes=-10', 90, 99], ['bytes=90-', 90, 99], ['bytes=95-500', 95, 99], ['bytes=-500', 0, 99]] as const) {
    const r = await range(value);
    eq([r.status, r.headers['content-range'] ?? null, r.headers['content-length'] ?? null, r.body.equals(A.subarray(from, to + 1))], [206, `bytes ${from}-${to}/100`, String(to - from + 1), true], `board-media E-13: ${value}`);
  }
  for (const value of ['bytes=100-', 'bytes=200-300', 'bytes=-0']) {
    const r = await range(value);
    eq([r.status, r.headers['content-range'] ?? null, r.body.length], [416, 'bytes */100', 0], `board-media E-13: ${value} starts past the end`);
  }
  for (const value of ['bytes=5-2', 'bytes=0-1,3-4', 'bytes=-', 'words', 'items=0-1']) {
    const r = await range(value);
    eq([r.status, r.body.equals(A)], [200, true], `board-media E-13: "${value}" gets the whole file`);
  }

  console.error('board-media: a linked .knowledge-graph');
  {
    const real = join(home, 'elsewhere', 'kg-data');
    const linked = join(home, 'work', 'linked');
    const src = project('linked-src');
    mkdirSync(dirname(real), { recursive: true });
    mkdirSync(linked, { recursive: true });
    renameSync(kg(src), real);
    symlinkSync(real, kg(linked));
    register('linked', linked);
    writeFileSync(join(real, 'attachments', 'in.png'), A);
    const r = await ask(media(linked, '', 'in.png'));
    assert(r.status === 200 && r.body.equals(A), 'board-media E-12: a linked .knowledge-graph serves its media', `${r.status}`);
  }

  console.error('board-media: refusals');
  mkdirSync(join(dir, 'evidence', 'x.png'));
  symlinkSync(join(outside, 'secret.png'), join(dir, 'evidence', 'link.png'));
  symlinkSync(join(outside, 'secret.png'), join(kg(p), 'attachments', 'link.png'));
  const linkDir = packet(p, 'pk-link', 'm-none', '2026-12-01T00:00:00.000Z');
  rmSync(join(linkDir, 'evidence'), { recursive: true });
  symlinkSync(outside, join(linkDir, 'evidence'));
  writeFileSync(join(kg(p), 'settings.json'), 'SETTINGS');
  writeFileSync(join(kg(p), 'attachments', 'note.txt'), 'text');
  const REFUSED: [string, string][] = [
    ['an unknown folder', media(join(home, 'nowhere'), '', `${a}.png`)],
    ['a folder that is not on the list', media(outside, '', 'secret.png')],
    ['an unknown packet', media(p, 'pk-none', sharedFile)],
    ['.. as the packet', media(p, '..', `${a}.png`)],
    ['.. in the packet', media(p, '../pr/pk-1', sharedFile)],
    ['.. in the file', media(p, '', '../settings.json')],
    ['.. and a media name', media(p, 'pk-1', `../evidence/${sharedFile}`)],
    ['a full path', media(p, '', join(outside, 'secret.png'))],
    ['an encoded slash', `/media?folder=${enc(p)}&packet=&file=..%2F..%2Foutside%2Fsecret.png`],
    ['an empty file', media(p, '', '')],
    ['no file parameter', `/media?folder=${enc(p)}&packet=`],
    ['a text log in evidence', media(p, 'pk-1', `${sha(bytes('log')).slice(0, 8)}-run.log`)],
    ['a text file in attachments', media(p, '', 'note.txt')],
    ['a folder named x.png', media(p, 'pk-1', 'x.png')],
    ['a link in evidence that leaves it', media(p, 'pk-1', 'link.png')],
    ['a link in attachments that leaves it', media(p, '', 'link.png')],
    ['an evidence folder that is a link', media(p, 'pk-link', 'secret.png')],
    ['a file that is not there', media(p, '', 'absent.png')],
  ];
  for (const [what, path] of REFUSED) {
    const r = await ask(path);
    assert(r.status === 404 && !r.body.includes(SECRET) && r.body.length < 100 && !r.body.includes('SETTINGS') && String(r.headers['content-type']).startsWith('application/json'), `board-media E-11: ${what} is refused with 404 and no content`, `${r.status} ${r.body.subarray(0, 60)}`);
  }
  for (const path of [q, `/api/media?folder=${enc(p)}&ref=m-1&packet=`]) {
    const host = await ask(path, { headers: { Host: 'evil.example' } });
    const origin = await ask(path, { headers: { Origin: 'https://evil.example' } });
    const post = await ask(path, { method: 'POST' });
    eq([host.status, origin.status, post.status, [host, origin, post].some(r => r.body.includes(A))], [403, 403, 405, false], `board-media E-15: foreign Host, foreign Origin and POST on ${path.split('?')[0]}`);
  }

  console.error('board-media: large files');
  {
    const big = Buffer.alloc(32 * 1024 * 1024, 7);
    const path = join(kg(p), 'attachments', 'big.mp4');
    writeFileSync(path, big);
    // the client leaves after the first piece
    await new Promise<void>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port, path: media(p, '', 'big.mp4'), agent: false }, res => { res.once('data', () => { req.destroy(); resolve(); }); });
      req.on('error', e => { if (!req.destroyed) reject(e); });
      req.end();
    });
    const next = await ask(q);
    assert(next.status === 200 && next.body.equals(A), 'board-media E-16: the client leaves in the middle; the board answers the next request');
    // the file ends early: it is cut while the client has not read it yet
    const cut = await new Promise<{ got: number; complete: boolean }>(resolve => {
      const req = request({ host: '127.0.0.1', port, path: media(p, '', 'big.mp4'), agent: false }, res => {
        let got = 0;
        res.pause();
        truncateSync(path, 1024);
        res.on('data', (c: Buffer) => { got += c.length; });
        res.on('error', () => { /* the cut connection */ });
        res.on('close', () => resolve({ got, complete: res.complete }));
        res.resume();
      });
      req.on('error', () => resolve({ got: -1, complete: false }));
      req.end();
    });
    assert(cut.got >= 0 && cut.got < big.length && !cut.complete, 'board-media R-7: a file that ends early closes the connection', JSON.stringify(cut));
    eq((await ask(q)).status, 200, 'board-media R-7: and the board goes on');
    rmSync(path);
  }

  console.error('board-media: nothing written, no daemon');
  {
    // what this file itself added after the first snapshot is removed again, then the two are compared without folder times
    rmSync(join(dir, 'evidence', 'x.png'), { recursive: true });
    for (const f of [join(dir, 'evidence', 'link.png'), join(kg(p), 'attachments', 'link.png'), join(kg(p), 'settings.json'), join(kg(p), 'attachments', 'note.txt'), linkDir, join(home, 'elsewhere'), join(home, 'work', 'linked'), join(home, 'work', 'linked-src')]) rmSync(f, { recursive: true, force: true });
    delete projects[join(home, 'work', 'linked')];
    delete projects[join(home, 'work', 'linked-src')];
    const files = (l: string[]): string[] => l.filter(x => !lstatSync(x.split(' ')[0]).isDirectory() && !x.startsWith(join(home, '.knowledge-graph', 'registry.json')));
    eq(files(snapshot(home)), files(before), 'board-media R-8: every file has the size and time it had before the requests');
    assert(!names(home).some(n => /daemon\.(pid|port|log|lock)$|\/daemon$/.test(n)), 'board-media R-8: no daemon file under the HOME or a project', names(home).filter(n => n.includes('daemon')).join(' '));
    const sources = readdirSync(join(REPO, 'src', 'board')).filter(f => f.endsWith('.ts'));
    const bad = sources.filter(f => /from '[^']*(daemon-manager|\/client)\.js'/.test(readFileSync(join(REPO, 'src', 'board', f), 'utf-8')));
    assert(sources.includes('media.ts') && bad.length === 0, 'board-media R-8: src/board/media.ts is there and no file of src/board imports the daemon manager or the client', bad.join(' '));
  }
  await board.close();
}

main().catch(e => { console.error(e); failed++; }).finally(() => {
  console.error(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
});
