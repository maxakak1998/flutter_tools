#!/usr/bin/env npx tsx
/**
 * kg board browser probe (Epic knowle-79m9b55, packet kg-board, T-4.3), NOT in the suite: serves a fixture board, opens it
 * in headless Chrome at 1280 by 800 through its DevTools protocol (Node's global WebSocket, no package), in light and dark,
 * clicks a row (the panel opens), scrolls, waits for one refresh after a fixture change (panel still open, one more step
 * ticked, scroll kept), stops the server (the cannot-be-reached line shows) and saves screenshots and a log.
 * The fixture has no git remote, so the page does not depend on git's speed.
 * Output: /tmp/kg-board-probe-{light,dark,panel,refreshed,unreachable}.png and /tmp/kg-board-probe.log.
 * Exit 0 all checks hold; 1 a check failed; 2 Chrome or WebSocket is missing.
 * Usage: npx tsx scripts/probes/board-browser-probe.ts
 */
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, realpathSync, existsSync, readdirSync, appendFileSync } from 'fs';
import { join } from 'path';
import { tmpdir, homedir } from 'os';
import { randomUUID } from 'crypto';
import { spawn, type ChildProcess } from 'child_process';
import { startBoard } from '../../src/board/server.js';

const LOG = '/tmp/kg-board-probe.log';
writeFileSync(LOG, '');
const log = (m: string): void => { console.error(m); appendFileSync(LOG, `${m}\n`); };

function findChrome(): string | null {
  const mac = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  if (existsSync(mac)) return mac;
  const base = join(homedir(), 'Library', 'Caches', 'ms-playwright');
  if (!existsSync(base)) return null;
  for (const d of readdirSync(base).filter(n => /^chromium-\d+$/.test(n)).sort().reverse()) {
    for (const sub of readdirSync(join(base, d))) {
      const bin = join(base, d, sub, 'Chromium.app', 'Contents', 'MacOS', 'Chromium');
      if (existsSync(bin)) return bin;
    }
  }
  return null;
}
const chrome = findChrome();
if (!chrome || typeof WebSocket === 'undefined') {
  console.error(`board probe cannot run: ${!chrome ? 'Chrome not found (/Applications/Google Chrome.app, or a Playwright Chromium under ~/Library/Caches/ms-playwright)' : 'Node has no global WebSocket (needs Node 22 or newer)'}`);
  process.exit(2);
}

const home = realpathSync(mkdtempSync(join(tmpdir(), 'kg-board-probe-home-')));
const profile = realpathSync(mkdtempSync(join(tmpdir(), 'kg-board-probe-chrome-')));
const iso = (daysAgo: number): string => new Date(Date.now() - daysAgo * 86_400_000).toISOString();
let failures = 0;
const check = (ok: boolean, name: string, detail = ''): void => { log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`); if (!ok) failures++; };

function project(name: string): string {
  const p = join(home, 'work', name);
  for (const d of ['sync/chunks', 'sync/edges', 'state/pr']) mkdirSync(join(p, '.knowledge-graph', d), { recursive: true });
  return p;
}
const chunkFile = (p: string, id: string): string => join(p, '.knowledge-graph', 'sync', 'chunks', `${id}.json`);
function bead(p: string, ref: string, title: string, o: { status?: string; prio?: string; blocked_by?: string[] } = {}): void {
  const id = randomUUID();
  writeFileSync(chunkFile(p, id), JSON.stringify({
    sync_id: id, category: 'issue', issue_ref: ref, issue_status: o.status ?? 'open', issue_priority: o.prio ?? 'p2', blocked_by: o.blocked_by ?? [], summary: title,
    content: `${title}\n\nBody of ${ref}`, tags: [], lifecycle: 'active', created_at: iso(9), updated_at: iso(1), version: 1,
  }));
}
function step(p: string, parent: string, t: string, summary: string, closed: boolean): string {
  const id = randomUUID();
  writeFileSync(chunkFile(p, id), JSON.stringify({
    sync_id: id, category: 'issue', issue_ref: `${parent}/pk/${t}`, issue_status: closed ? 'closed' : 'open', issue_priority: 'p2', blocked_by: [], summary, content: summary,
    tags: ['pr-step'], lifecycle: 'active', created_at: iso(8), updated_at: iso(1), version: 1,
  }));
  return id;
}
function packet(p: string, id: string, ref: string, o: { url?: string; urgent?: boolean; handed?: boolean } = {}): void {
  const dir = join(p, '.knowledge-graph', 'state', 'pr', id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'packet.json'), JSON.stringify({
    schema: 'kg-pr-packet/1', id, title: `Packet ${id}`, mode: 'full', branch: `feat/${id}`, target: 'main', bead: { ref, version: 1, content_sha256: 'x' },
    change: { url: o.url ?? '', opened_at: o.url ? iso(2) : '' }, handed_over: { at: o.handed ? iso(0.1) : '', diff_hash: 'd', packet_hash: 'p' },
    ...(o.urgent ? { urgent: { words: 'urgent', at: iso(1), sha256: 'x' } } : {}), updated_at: iso(1),
  }));
  writeFileSync(join(dir, 'OUTPUT.md'), '# Output\n');
}

const alpha = project('upcoz-mobile');
const beta = project('knowledge-graph');
const gamma = project('pos-manager');
const TOKEN_STEP = step(beta, 'kg-3', 'T-2', 'Write the server', false);
let stepFile = chunkFile(beta, '');
function build(): void {
  bead(alpha, 'upcozm-41', 'Wallet top-up limits', { prio: 'p1' }); packet(alpha, 'wallet', 'upcozm-41', { urgent: true, handed: true });
  bead(alpha, 'upcozm-55', 'Deep link drop on cold start', { prio: 'p2' });
  bead(alpha, 'upcozm-12', 'Geo-block copy for Tasmania', { prio: 'p3', blocked_by: ['upcozm-41'] });
  bead(alpha, 'upcozm-90', 'Withdrawal flow v2', { prio: 'p0', status: 'blocked' });
  bead(alpha, 'upcozm-60', 'Quick bet slip', { prio: 'p2' }); packet(alpha, 'qbs', 'upcozm-60', { url: 'https://github.com/acme/upcoz/pull/60' });
  bead(alpha, 'upcozm-61', 'Referral banner', { prio: 'p2' }); packet(alpha, 'ref', 'upcozm-61', { url: 'https://github.com/other/app/pull/3' });
  bead(beta, 'kg-3', 'Step beads of the task file', { prio: 'p1' });
  stepFile = chunkFile(beta, TOKEN_STEP);
  step(beta, 'kg-3', 'T-1', 'Read the packet', true); step(beta, 'kg-3', 'T-3', 'Write the page', false); step(beta, 'kg-3', 'T-4', 'Prove it', false); step(beta, 'kg-3', 'T-5', 'Hand over', false);
  packet(beta, 'steps', 'kg-3');
  bead(beta, 'kg-4', 'Epic review of a long title that should be cut off with an ellipsis at the end of the row because it is much too long', { prio: 'p2' }); packet(beta, 'e4', 'kg-4');
  bead(gamma, 'pos-7', 'Printer retry', { prio: 'p3' });
  for (let i = 1; i <= 24; i++) bead(i % 2 ? beta : gamma, `done-${i}`, `Closed item number ${i}`, { status: 'closed', prio: 'p2' });
  for (let i = 1; i <= 14; i++) bead(i % 2 ? beta : alpha, `todo-${i}`, `Open item number ${i}`, { prio: ['p0', 'p1', 'p2', 'p3'][i % 4] });
  const qid = randomUUID();
  writeFileSync(chunkFile(gamma, qid), JSON.stringify({ sync_id: qid, category: 'question', summary: 'Which port range should the board stay within?', content: 'q', tags: [], lifecycle: 'active', created_at: iso(3), updated_at: iso(3), version: 1, issue_ref: '' }));
  mkdirSync(join(home, '.knowledge-graph'), { recursive: true });
  writeFileSync(join(home, '.knowledge-graph', 'registry.json'), JSON.stringify({ version: 1, projects: Object.fromEntries([['upcoz-mobile', alpha], ['knowledge-graph', beta], ['pos-manager', gamma]].map(([n, p]) => [p, { name: n, path: p, id: randomUUID() }])) }));
}

class Cdp {
  private id = 0;
  private pending = new Map<number, (v: { result?: unknown; error?: { message: string } }) => void>();
  constructor(private ws: WebSocket) {
    ws.addEventListener('message', ev => {
      const m = JSON.parse(String(ev.data)) as { id?: number; result?: unknown; error?: { message: string } };
      if (m.id !== undefined) { this.pending.get(m.id)?.(m); this.pending.delete(m.id); }
    });
  }
  static async open(url: string): Promise<Cdp> {
    const ws = new WebSocket(url);
    await new Promise<void>((res, rej) => { ws.addEventListener('open', () => res()); ws.addEventListener('error', () => rej(new Error('devtools socket failed'))); });
    return new Cdp(ws);
  }
  send<T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, m => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve((m.result ?? {}) as T)));
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval<T>(expr: string): Promise<T> {
    const r = await this.send<{ result: { value: T }; exceptionDetails?: { text: string } }>('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(`page error: ${r.exceptionDetails.text}`);
    return r.result.value;
  }
  close(): void { this.ws.close(); }
}

/** Poll a page condition until it holds or `ms` pass (a bounded wait for an asynchronous page event, never a fixed sleep). */
async function until(cdp: Cdp, expr: string, ms: number, what: string): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await cdp.eval<boolean>(expr).catch(() => false)) return;
    await new Promise(r => setTimeout(r, 50));
  }
  throw new Error(`timed out waiting for ${what}`);
}
async function shot(cdp: Cdp, name: string): Promise<void> {
  await until(cdp, `document.getAnimations().length === 0`, 3000, 'the panel animation to end');
  const r = await cdp.send<{ data: string }>('Page.captureScreenshot', { format: 'png' });
  writeFileSync(`/tmp/kg-board-probe-${name}.png`, Buffer.from(r.data, 'base64'));
  log(`screenshot /tmp/kg-board-probe-${name}.png`);
}

async function main(): Promise<void> {
  build();
  const board = await startBoard({ port: 0, home });
  const url = `http://127.0.0.1:${board.port}/`;
  log(`board at ${url}`);
  const debugPort = 9300 + Math.floor(Math.random() * 500);
  const proc: ChildProcess = spawn(chrome!, ['--headless=new', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--window-size=1280,800', 'about:blank'], { stdio: 'ignore' });
  let cdp: Cdp | null = null;
  let stopped = false;
  try {
    let wsUrl = '';
    for (const end = Date.now() + 15_000; Date.now() < end && !wsUrl;) {
      try {
        const list = (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()) as { type: string; webSocketDebuggerUrl: string }[];
        wsUrl = list.find(t => t.type === 'page')?.webSocketDebuggerUrl ?? '';
      } catch { await new Promise(r => setTimeout(r, 100)); }
    }
    if (!wsUrl) throw new Error('Chrome did not open its DevTools port');
    cdp = await Cdp.open(wsUrl);
    await cdp.send('Page.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    const scheme = (v: 'light' | 'dark'): Promise<unknown> => cdp!.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: v }] });

    await scheme('light');
    await cdp.send('Page.navigate', { url });
    await until(cdp, `document.querySelectorAll('.row').length > 10`, 10_000, 'rows to draw');
    const counts = await cdp.eval<{ rows: number; waiting: number; groups: string[]; closedFolded: boolean; tall: number }>(
      `({ rows: document.querySelectorAll('.row').length, waiting: document.querySelectorAll('.wrow').length, groups: [...document.querySelectorAll('[data-stage]')].map(e => e.getAttribute('data-stage')), closedFolded: document.querySelector('[data-toggle-closed]').getAttribute('aria-expanded') === 'false', tall: document.documentElement.scrollHeight })`);
    // The fixture has no git remote on purpose: the Merge-in rows depend on git answering within its 2 s budget, which this probe is not about (board-git-test.ts is).
    const labels = await cdp.eval<string[]>(`[...document.querySelectorAll('.wrow .label')].map(e => e.textContent)`);
    check(labels.join() === 'Answer,Review hand-over', 'the waiting list shows the answer and the hand-over rows, oldest first', labels.join());
    check(counts.groups.join() === 'open,planned,in_progress,change_open,closed', 'groups drawn in order, empty ones left out', counts.groups.join());
    check(counts.closedFolded, 'Closed is folded when the page opens');
    check(counts.tall > 1100, 'the page is taller than the window (scroll check is real)', `${counts.tall} px`);
    await shot(cdp, 'light');
    await scheme('dark');
    await until(cdp, `getComputedStyle(document.body).backgroundColor === 'rgb(20, 20, 19)'`, 3000, 'the dark scheme');
    check(true, 'the dark scheme applies (body #141413)');
    await shot(cdp, 'dark');
    await scheme('light');

    await cdp.eval(`document.querySelector('.row[data-ref="kg-3"]').click()`);
    await until(cdp, `!!document.querySelector('.panel')`, 3000, 'the panel');
    const doneBefore = await cdp.eval<number>(`document.querySelectorAll('.panel .step.done').length`);
    check(doneBefore === 1, 'the panel lists the steps, one done', `${doneBefore}`);
    const panelBox = await cdp.eval<{ w: number; r: number }>(`(() => { const b = document.querySelector('.panel').getBoundingClientRect(); return { w: Math.round(b.width), r: Math.round(innerWidth - b.right) }; })()`);
    check(panelBox.w === 420, 'the panel is 420 px wide', `${panelBox.w}`);
    await cdp.eval(`window.scrollTo(0, 260)`);
    await until(cdp, `window.scrollY > 100`, 2000, 'the scroll');
    const y0 = await cdp.eval<number>('window.scrollY');
    await shot(cdp, 'panel');

    // one fixture change, then one refresh of the page (5 s poll)
    const f = JSON.parse(readFileSync(stepFile, 'utf-8')) as Record<string, unknown>;
    f.issue_status = 'closed'; f.updated_at = new Date().toISOString(); f.version = 2;
    writeFileSync(stepFile, JSON.stringify(f));
    await until(cdp, `document.querySelectorAll('.panel .step.done').length === 2`, 12_000, 'the refresh');
    const y1 = await cdp.eval<number>('window.scrollY');
    check(await cdp.eval<boolean>(`!!document.querySelector('.panel')`), 'after the refresh the panel is still open');
    check(y0 > 0 && y1 === y0, 'after the refresh the scroll position is unchanged', `${y0} -> ${y1}`);
    check(await cdp.eval<boolean>(`document.querySelector('.row[data-ref="kg-3"]').textContent.includes('2/5')`), 'the row shows 2/5 after the refresh');
    await shot(cdp, 'refreshed');

    await board.close();
    stopped = true;
    await until(cdp, `document.body.textContent.includes('The board cannot be reached. Trying again in 5 s.')`, 12_000, 'the cannot-be-reached line');
    check(true, 'with the server stopped the page shows the cannot-be-reached line and keeps its data');
    check(await cdp.eval<boolean>(`document.querySelectorAll('.row').length > 10`), 'the last data stays on screen');
    await shot(cdp, 'unreachable');
  } finally {
    cdp?.close();
    proc.kill('SIGKILL');
    if (!stopped) await board.close();
  }
}

main().catch(e => { log(`FAIL probe error: ${e instanceof Error ? e.message : String(e)}`); failures++; }).finally(() => {
  rmSync(home, { recursive: true, force: true });
  rmSync(profile, { recursive: true, force: true });
  log(failures ? `${failures} check(s) failed` : 'all checks hold');
  process.exit(failures ? 1 : 0);
});
