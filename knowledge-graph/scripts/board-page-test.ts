#!/usr/bin/env npx tsx
/**
 * kg board page (Epic knowle-79m9b55, packet kg-board, T-4.2): the logic of `src/board/board.html` in Node `vm`.
 * The one inline script starts only when `document` exists, so the context has none; the test calls its pure functions
 * `renderBoard(data, ui)`, `renderPanel(bead, data)`, `esc(s)` and `poller({ fetch, setTimeout, onData, onError, delayMs })`.
 * Real-browser behaviour is shown by scripts/probes/board-browser-probe.ts.
 * Usage: npx tsx scripts/board-page-test.ts
 */
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import vm from 'vm';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const eq = (a: unknown, b: unknown, name: string): void => assert(JSON.stringify(a) === JSON.stringify(b), name, `got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
const count = (hay: string, needle: string | RegExp): number => (typeof needle === 'string' ? hay.split(needle).length - 1 : (hay.match(needle) ?? []).length);

const html = readFileSync(join(REPO, 'src', 'board', 'board.html'), 'utf-8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];

/* eslint-disable @typescript-eslint/no-explicit-any */
type Fn = (...a: any[]) => any;
interface Page { renderBoard: Fn; renderPanel: Fn; esc: Fn; poller: Fn }
function load(): Page {
  const ctx = vm.createContext({ console });
  vm.runInContext(scripts[0][1], ctx);
  return ctx as unknown as Page;
}

const bead = (o: Record<string, unknown> = {}): any => ({
  project: 'alpha', folder: '/w/alpha', color: 2, ref: 'a-1', title: 'A title', priority: 'p2', stage: 'open', k: null, n: null, blocked: false, blocked_by: [],
  packet: null, steps: [], verdicts: { epic: 'none', output: 'none' }, change: null, urgent: false, review_state: null, merge_unknown: false, not_in_sync: false, closed_by: null, ...o,
});
const board = (beads: any[], waiting: any[] = [], extra: Record<string, unknown> = {}): any => ({
  generated_at: '2026-12-16T12:00:00.000Z', projects: [], beads, waiting, faults: [], left_out: 0, ...extra,
});
const ui0 = (o: Record<string, unknown> = {}): any => ({ selected: null, closedOpen: false, unreachable: false, ...o });
const step = (n: number, closed: boolean): any => ({ ref: `a-1/p/T-${n}`, summary: `Do thing ${n}`, closed });

async function main(): Promise<void> {
  assert(scripts.length === 1, 'the page has exactly one inline script', `found ${scripts.length}`);
  assert(!/<script[^>]*\bsrc=/.test(html) && !/<link[^>]*rel=["']stylesheet/.test(html), 'no external script or stylesheet');
  assert(!/(?:src|href)=["']https?:/.test(html) && !/url\(\s*["']?https?:/.test(html) && !/@import/.test(html), 'no external address in the page');
  if (scripts.length !== 1) return;
  const P = load();

  console.error('tokens');
  for (const t of ['#f7f7f5', '#ffffff', '#e6e4df', '#1f1e1c', '#75716b', '#141413', '#1c1c1a', '#2c2b28', '#ecebe7', '#9a968f', '#3b5bdb', '#8ea2f0', '#c4432b']) assert(html.includes(t), `token ${t}`);
  assert(html.includes('prefers-color-scheme: dark') && html.includes('prefers-reduced-motion'), 'dark scheme and reduced motion are handled');
  assert(html.includes('delayMs: 5000'), 'the page polls with delayMs 5000');
  assert(/-apple-system/.test(html) && /ui-monospace/.test(html), 'type stacks');

  console.error('E-19 escaping and links');
  const evil = '<img src=x onerror=alert(1)>';
  const out = P.renderBoard(board([bead({ title: evil, project: evil, ref: evil })], [{ kind: 'answer', label: 'Answer', project: evil, folder: '/x', color: 1, ref: null, title: evil, time: null, age: null }]), ui0({ selected: { folder: '/w/alpha', ref: evil } }));
  assert(!out.includes('<img') && out.includes('&lt;img src=x onerror=alert(1)&gt;'), 'a title with markup renders escaped (rows, waiting row, panel)');
  eq(P.esc('<a href="x">&\'</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;', 'esc covers & < > " \'');
  const withHref = (h: string | null): string => P.renderPanel(bead({ change: { url: h ?? 'not a url', href: h } }), board([]));
  assert(!withHref('javascript:alert(1)').includes('<a '), 'an href of javascript: makes no link');
  assert(!withHref(null).includes('<a '), 'no href makes no link, the address shows as text');
  const link = withHref('https://github.com/acme/kg/pull/1');
  assert(count(link, '<a ') === 1 && link.includes('target="_blank"') && link.includes('rel="noopener noreferrer"') && link.includes('href="https://github.com/acme/kg/pull/1"'), 'an https address draws one safe link');

  console.error('E-19 texts and groups');
  const empty = P.renderBoard(board([]), ui0());
  assert(empty.includes('Nothing waits for you.') && empty.includes('No beads yet.'), 'empty data: both texts');
  const some = P.renderBoard(board([bead()]), ui0());
  assert(some.includes('Nothing waits for you.') && !some.includes('No beads yet.'), 'beads but nothing waiting: one text');
  const two = P.renderBoard(board([bead({ ref: 'a' }), bead({ ref: 'b', stage: 'merged' })]), ui0());
  eq(count(two, /data-stage="/g), 2, 'beads in two stages draw exactly two group headers');
  assert(two.includes('>Open<') && two.includes('>Merged<') && !two.includes('>Planned<'), 'group names are sentence case words');

  console.error('E-19 closed group and state across redraws');
  const closedA = bead({ ref: 'c-1', title: 'Closed one', stage: 'closed' });
  const closedB = bead({ ref: 'c-2', title: 'Closed two', stage: 'closed' });
  const folded = P.renderBoard(board([bead(), closedA]), ui0());
  assert(!folded.includes('Closed one') && folded.includes('data-stage="closed"') && folded.includes('aria-expanded="false"'), 'Closed is folded when the page opens (header only)');
  const ui = ui0({ closedOpen: true });
  const opened = P.renderBoard(board([bead(), closedA]), ui);
  assert(opened.includes('Closed one') && opened.includes('aria-expanded="true"'), 'Closed is open after a toggle');
  assert(P.renderBoard(board([bead(), closedA, closedB]), ui).includes('Closed two'), 'still open after a redraw with new data');
  const p1 = P.renderBoard(board([bead({ steps: [step(1, true), step(2, false)] })]), ui0({ selected: { folder: '/w/alpha', ref: 'a-1' } }));
  const p2 = P.renderBoard(board([bead({ steps: [step(1, true), step(2, true)] })]), ui0({ selected: { folder: '/w/alpha', ref: 'a-1' } }));
  eq([count(p1, 'class="step done"'), count(p2, 'class="step done"')], [1, 2], 'the selected bead panel is redrawn from new data (one more step ticked)');
  assert(!P.renderBoard(board([bead()]), ui0({ selected: { folder: '/w/other', ref: 'a-1' } })).includes('class="panel'), 'a selection with another folder opens no panel');
  assert(P.renderBoard(board([bead()]), ui0({ unreachable: true })).includes('The board cannot be reached. Trying again in 5 s.'), 'the cannot-be-reached line shows');
  assert(!P.renderBoard(board([bead()]), ui0()).includes('cannot be reached'), 'and is gone without the flag');
  const faults = P.renderBoard(board([bead()], [], { faults: ['beta: boom'], left_out: 2 }), ui0());
  assert(faults.includes('beta: boom') && faults.includes('2 projects in the project list were not found on disk'), 'fault lines and the left-out line draw at the page end');

  console.error('E-19 same name, rows, icons');
  const pa = P.renderPanel(bead({ folder: '/one/twin', project: 'twin' }), board([]));
  const pb = P.renderPanel(bead({ folder: '/two/twin', project: 'twin' }), board([]));
  assert(pa.includes('/one/twin') && pb.includes('/two/twin'), 'two projects of one name show their folders in the panel');
  const rich = P.renderBoard(board([bead({ ref: 'r-1', title: 'Rich row', stage: 'in_progress', k: 3, n: 5, priority: 'p1', blocked: true }), bead({ ref: 'plain-1', title: 'Plain row' })]), ui0());
  const rows = rich.split('<button class="row').slice(1);
  const rich1 = rows.find(r => r.includes('Rich row')) ?? '';
  const plain = rows.find(r => r.includes('Plain row')) ?? '';
  assert(rich1.includes('aria-label="In progress"') && rich1.includes('class="dot c2"') && rich1.includes('alpha') && rich1.includes('r-1') && rich1.includes('>3/5<') && rich1.includes('aria-label="Priority p1"') && rich1.includes('aria-label="Blocked"'),
    'a drawn row holds stage icon with label, color dot, project, ref, title, k/n, priority bars and blocked mark', rich1.slice(0, 400));
  assert(!plain.includes('class="kn"') && !plain.includes('Blocked') && plain.includes('aria-label="Open"'), 'a plain row has no k/n and no blocked mark');
  const all = P.renderBoard(board((['open', 'planned', 'in_progress', 'change_open', 'merged', 'closed'] as const).map((s, i) => bead({ ref: `s${i}`, stage: s, k: s === 'in_progress' ? 1 : null, n: s === 'in_progress' ? 2 : null })), []), ui0({ closedOpen: true }));
  for (const w of ['Open', 'Planned', 'In progress', 'Change open', 'Merged', 'Closed']) assert(all.includes(`aria-label="${w}"`), `stage icon labelled ${w}`);
  const svgs = all.match(/<svg[^>]*>/g) ?? [];
  assert(svgs.length > 0 && svgs.every(s => /role="img"/.test(s) && /aria-label="[^"]+"/.test(s)), 'every svg has role img and an aria-label');
  const waitRow = P.renderBoard(board([bead()], [{ kind: 'review', label: 'Review hand-over', project: 'alpha', folder: '/w/alpha', color: 2, ref: 'a-1', title: 'A title', time: '2026-12-16T10:00:00.000Z', age: '2h' }, { kind: 'answer', label: 'Answer', project: 'alpha', folder: '/w/alpha', color: 2, ref: null, title: 'Which port?', time: null, age: null }]), ui0());
  assert(waitRow.includes('Review hand-over') && waitRow.includes('>2h<') && count(waitRow, 'class="wrow') === 2, 'waiting rows draw label, age and title');
  assert(count(waitRow, /<button class="wrow/g) === 1, 'only the bead row is clickable; the Answer row is not');

  console.error('E-19 poller');
  const timers: { fn: () => void; ms: number }[] = [];
  const answers: any[] = [];
  const errors: any[] = [];
  let fetches = 0;
  let mode: 'ok' | 'fail' = 'ok';
  const fakeFetch = async (): Promise<any> => { fetches++; if (mode === 'fail') throw new Error('down'); return { ok: true, json: async () => ({ n: fetches }) }; };
  const flush = (): Promise<void> => new Promise(r => setImmediate(r));
  P.poller({ fetch: fakeFetch, setTimeout: (fn: () => void, ms: number) => { timers.push({ fn, ms }); return timers.length; }, onData: (d: any) => answers.push(d), onError: (e: any) => errors.push(e), delayMs: 5000 });
  assert(fetches === 1 && timers.length === 0, 'it asks at once and sets no timer while the answer is pending');
  await flush();
  eq([answers.length, timers.map(t => t.ms)], [1, [5000]], 'after an answer it waits 5000 ms');
  timers[0].fn(); await flush();
  eq([fetches, timers.length, answers.length], [2, 2, 2], 'and asks again only when that timer fires');
  mode = 'fail';
  timers[1].fn(); await flush();
  eq([errors.length, timers.length, timers[2].ms], [1, 3, 5000], 'after a failure it also waits 5000 ms and reports the error');
  mode = 'ok';
  timers[2].fn(); await flush();
  eq([answers.length, errors.length], [3, 1], 'the next success reports data again (3 answers, 1 error in all)');
}

main().catch(e => { console.error(e); failed++; }).finally(() => {
  console.error(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
});
