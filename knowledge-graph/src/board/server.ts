/**
 * kg board server (Epic knowle-79m9b55): `http.createServer` on 127.0.0.1 serving the page and one JSON address.
 * Reading is GET only; a foreign Host (DNS rebinding) or Origin is refused before any board data is read; the board is
 * read once per request and nothing is kept between requests, except the page text (read once at start, so one process
 * serves one version of page and reader), `board_run`, a per-process id the page uses to notice a restart, and `code_changed`: each
 * `/api/board` answer says whether the files that stand for the build (`server.js`, `reader.js`, `board.html`) differ from what this process started with. The one write is `POST /api/answer` (board-approvals-ui):
 * it needs the start's token and the board's own origin, and it changes only one approval record, through part 1's
 * `answerApproval`.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'http';
import { readFileSync, statSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { isAllowedLocalOrigin } from '../http-utils.js';
import { randomBytes, timingSafeEqual } from 'crypto';
import { readBoard, readProject, readRegistryEntries } from './reader.js';
import { mediaItems, mediaPath, sendMedia } from './media.js';
import { answerApproval } from '../approvals/store.js';
import { readView } from './view.js';

const PAGE_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:";
/** `/view` pages carry no script and load nothing from outside; only inline style. */
const VIEW_CSP = "default-src 'none'; style-src 'unsafe-inline'";
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

export interface BoardServer { port: number; token: string; close: () => Promise<void> }
export interface StartOptions {
  port: number; home?: string;
  /** Test only: the folder holding the three watched files; default the folder of this module. */
  codeDir?: string;
}

/** The files that stand for the build: `npm run build` empties `dist/` first, so a new install replaces each of them. */
const WATCHED = ['server.js', 'reader.js', 'board.html'];
const stamp = (file: string): string => { try { const st = statSync(file); return `${st.mtimeMs}:${st.size}`; } catch { return 'unreadable'; } };

function hostAllowed(header: string | undefined): boolean {
  if (!header) return false;
  try { return LOCAL_HOSTS.has(new URL(`http://${header}`).hostname); } catch { return false; }
}

function send(res: ServerResponse, status: number, type: string, body: string, extra: Record<string, string> = {}): void {
  res.writeHead(status, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', ...extra });
  res.end(body);
}
const refuse = (res: ServerResponse, status: number, message: string): void => send(res, status, 'application/json', JSON.stringify({ error: message }));

const MAX_BODY = 64 * 1024;
const MAX_REASON = 500;
const APPROVAL_ID = /^[0-9a-f]{8}$/;

function tokenMatches(given: string | string[] | undefined, token: string): boolean {
  if (typeof given !== 'string') return false;
  const a = Buffer.from(given);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** The body as text, or null when it is longer than MAX_BODY (the rest is read and dropped so the answer can go out). */
function readBody(req: IncomingMessage): Promise<string | null> {
  return new Promise(resolve => {
    const chunks: Buffer[] = [];
    let size = 0;
    let over = false;
    req.on('data', (c: Buffer) => { size += c.length; if (size > MAX_BODY) over = true; else chunks.push(c); });
    req.on('end', () => resolve(over ? null : Buffer.concat(chunks).toString('utf-8')));
    req.on('error', () => resolve(null));
  });
}

/** `POST /api/answer`: the checks run in order, each refusal writes nothing. */
async function answer(req: IncomingMessage, res: ServerResponse, port: number, token: string, home: string | undefined): Promise<void> {
  const origin = req.headers.origin;
  if (origin !== `http://127.0.0.1:${port}` && origin !== `http://localhost:${port}`) return refuse(res, 403, 'origin not allowed');
  if (!tokenMatches(req.headers['x-kg-board-token'], token)) return refuse(res, 403, 'token missing or wrong');
  const body = await readBody(req);
  if (!/^application\/json\s*(;|$)/i.test(req.headers['content-type'] ?? '')) return refuse(res, 400, 'content type must be application/json');
  if (body === null) return refuse(res, 400, `body is longer than ${MAX_BODY} bytes`);
  let input: unknown;
  try { input = JSON.parse(body); } catch { return refuse(res, 400, 'body is not JSON'); }
  const b = typeof input === 'object' && input !== null && !Array.isArray(input) ? input as Record<string, unknown> : {};
  const { folder, id, answer: choice, reason } = b;
  if (typeof folder !== 'string' || typeof id !== 'string' || !APPROVAL_ID.test(id) || !readRegistryEntries(home).entries.some(e => e.folder === folder)) return refuse(res, 404, 'no such approval');
  if (choice !== 'approve' && choice !== 'reject') return refuse(res, 400, 'answer must be approve or reject');
  if (choice === 'reject' && (typeof reason !== 'string' || reason.trim() === '' || reason.length > MAX_REASON)) return refuse(res, 400, `a rejection needs a reason of 1 to ${MAX_REASON} characters`);
  const r = answerApproval(join(folder, '.knowledge-graph'), id, choice === 'approve'
    ? { status: 'approved', via: 'board' }
    : { status: 'rejected', via: 'board', reason: reason as string });
  if (r.ok) return send(res, 200, 'application/json', JSON.stringify({ status: r.record.status }), { 'Cache-Control': 'no-store' });
  refuse(res, r.code === 'answered' ? 409 : 404, r.code === 'answered' ? r.line : 'no such approval');
}

/** `GET /api/media?folder=&ref=&packet=`: the media of one bead; an unknown folder or bead is a 404. */
function mediaList(res: ServerResponse, q: URLSearchParams, home: string | undefined): void {
  const entry = readRegistryEntries(home).entries.find(e => e.folder === q.get('folder'));
  const read = entry ? readProject(entry.name, entry.folder, entry.id) : null;
  const ref = q.get('ref') ?? '';
  if (!read || !('state' in read) || !(read.state.beads.has(ref) || read.state.packets.has(ref))) return refuse(res, 404, 'not found');
  send(res, 200, 'application/json', JSON.stringify({ items: mediaItems(read.state, ref, q.get('packet') ?? '') }), { 'Cache-Control': 'no-store' });
}

/** `GET /media?folder=&packet=&file=`: the bytes of one media file of a listed project. */
function mediaBytes(res: ServerResponse, q: URLSearchParams, home: string | undefined, range: string | undefined): void {
  const folder = q.get('folder') ?? '';
  const path = readRegistryEntries(home).entries.some(e => e.folder === folder) ? mediaPath(folder, q.get('packet') ?? '', q.get('file') ?? '') : null;
  if (!path) return refuse(res, 404, 'not found');
  sendMedia(res, path, range);
}

export function startBoard(opts: StartOptions): Promise<BoardServer> {
  const pagePath = join(dirname(fileURLToPath(import.meta.url)), 'board.html');
  // Read once, before listening: a page read per request next to a reader loaded once mixed two versions after an install (dogfood item 6).
  let page: string;
  try { page = readFileSync(pagePath, 'utf-8'); }
  catch (e) { return Promise.reject(new Error(`cannot read the page ${pagePath}: ${(e as NodeJS.ErrnoException).code === 'ENOENT' ? 'no such file' : (e as Error).message}`)); }
  const codeDir = opts.codeDir ?? dirname(fileURLToPath(import.meta.url));
  // only files that exist at start are watched: a board run from `src/` by tsx has no `.js` files and never reports a change
  const started = WATCHED.map(f => stamp(join(codeDir, f)));
  // a watched file that cannot be read now (an install is replacing it) counts as changed
  const codeChanged = (): boolean => WATCHED.some((f, i) => started[i] !== 'unreadable' && stamp(join(codeDir, f)) !== started[i]);
  const token = randomBytes(16).toString('hex');
  const boardRun = randomBytes(4).toString('hex'); // not secret: it only tells a page that the process behind it changed
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    if (!hostAllowed(req.headers.host)) return refuse(res, 403, 'host not allowed');
    if (!isAllowedLocalOrigin(req.headers.origin)) return refuse(res, 403, 'origin not allowed');
    if (req.method === 'POST' && (req.url ?? '').split('?')[0] === '/api/answer') {
      answer(req, res, boardPort, token, opts.home).catch(e => refuse(res, 500, e instanceof Error ? e.message : String(e)));
      return;
    }
    if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return refuse(res, 405, 'only GET is served'); }
    const path = (req.url ?? '/').split('?')[0];
    if (path === '/') {
      return send(res, 200, 'text/html; charset=utf-8', page, { 'Content-Security-Policy': PAGE_CSP, 'Cache-Control': 'no-store' });
    }
    if (path === '/favicon.ico') { res.writeHead(204, { 'X-Content-Type-Options': 'nosniff' }); res.end(); return; } // a browser asks for it: no icon, no error line
    if (path === '/api/board') {
      readBoard({ home: opts.home }).then(
        data => send(res, 200, 'application/json', JSON.stringify({ ...data, board_run: boardRun, code_changed: codeChanged() }), { 'Cache-Control': 'no-store' }),
        e => refuse(res, 500, e instanceof Error ? e.message : String(e)),
      );
      return;
    }
    if (path === '/api/media' || path === '/media') {
      const q = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams;
      try { return path === '/media' ? mediaBytes(res, q, opts.home, req.headers.range) : mediaList(res, q, opts.home); }
      catch (e) { return refuse(res, 500, e instanceof Error ? e.message : String(e)); }
    }
    if (path === '/view') {
      const q = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams;
      let v;
      try { v = readView({ home: opts.home, folder: q.get('folder') ?? '', ref: q.get('ref') ?? '', file: q.get('file') ?? '' }); }
      catch (e) { return refuse(res, 500, e instanceof Error ? e.message : String(e)); }
      return send(res, v.status, 'text/html; charset=utf-8', v.html, { 'Content-Security-Policy': VIEW_CSP, 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' });
    }
    refuse(res, 404, 'not found');
  });
  let boardPort = opts.port;
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port, '127.0.0.1', () => {
      server.off('error', reject);
      const addr = server.address();
      boardPort = typeof addr === 'object' && addr ? addr.port : opts.port;
      resolve({
        port: boardPort, token,
        close: () => new Promise<void>(done => { server.close(() => done()); server.closeAllConnections(); }),
      });
    });
  });
}
