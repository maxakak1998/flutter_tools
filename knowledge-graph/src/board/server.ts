/**
 * kg board server (Epic knowle-79m9b55): `http.createServer` on 127.0.0.1 serving the page and one JSON address.
 * Everything is a GET; a foreign Host (DNS rebinding) or Origin is refused before any board data is read; the board is
 * read once per request and nothing is kept between requests.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'http';
import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { isAllowedLocalOrigin } from '../http-utils.js';
import { readBoard } from './reader.js';

const PAGE_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src data:";
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

export interface BoardServer { port: number; close: () => Promise<void> }
export interface StartOptions { port: number; home?: string }

function hostAllowed(header: string | undefined): boolean {
  if (!header) return false;
  try { return LOCAL_HOSTS.has(new URL(`http://${header}`).hostname); } catch { return false; }
}

function send(res: ServerResponse, status: number, type: string, body: string, extra: Record<string, string> = {}): void {
  res.writeHead(status, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', ...extra });
  res.end(body);
}
const refuse = (res: ServerResponse, status: number, message: string): void => send(res, status, 'application/json', JSON.stringify({ error: message }));

export function startBoard(opts: StartOptions): Promise<BoardServer> {
  const pagePath = join(dirname(fileURLToPath(import.meta.url)), 'board.html');
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    if (!hostAllowed(req.headers.host)) return refuse(res, 403, 'host not allowed');
    if (!isAllowedLocalOrigin(req.headers.origin)) return refuse(res, 403, 'origin not allowed');
    if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return refuse(res, 405, 'only GET is served'); }
    const path = (req.url ?? '/').split('?')[0];
    if (path === '/') {
      try { return send(res, 200, 'text/html; charset=utf-8', readFileSync(pagePath, 'utf-8'), { 'Content-Security-Policy': PAGE_CSP, 'Cache-Control': 'no-store' }); }
      catch { return refuse(res, 500, 'the page file is missing'); }
    }
    if (path === '/api/board') {
      readBoard({ home: opts.home }).then(
        data => send(res, 200, 'application/json', JSON.stringify(data), { 'Cache-Control': 'no-store' }),
        e => refuse(res, 500, e instanceof Error ? e.message : String(e)),
      );
      return;
    }
    refuse(res, 404, 'not found');
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port, '127.0.0.1', () => {
      server.off('error', reject);
      const addr = server.address();
      resolve({
        port: typeof addr === 'object' && addr ? addr.port : opts.port,
        close: () => new Promise<void>(done => { server.close(() => done()); server.closeAllConnections(); }),
      });
    });
  });
}
