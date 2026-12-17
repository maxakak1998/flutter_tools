#!/usr/bin/env npx tsx
/**
 * kg board page (Epic knowle-79m9b55, packet kg-board, T-4.2): the logic of `src/board/board.html` in Node `vm`.
 * The one inline script starts only when `document` exists, so the context has none; the test calls its pure functions
 * `renderBoard(data, ui)`, `renderPanel(bead, data)`, `esc(s)` and `poller({ fetch, setTimeout, onData, onError, delayMs })`.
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
interface Page { renderBoard: Fn; renderPanel: Fn; esc: Fn; poller: Fn; projectHash: Fn; projectFromHash: Fn }
function load(): Page {
  const ctx = vm.createContext({ console });
  vm.runInContext(scripts[0][1], ctx);
  return ctx as unknown as Page;
}

const bead = (o: Record<string, unknown> = {}): any => ({
  project: 'alpha', folder: '/w/alpha', color: 2, ref: 'a-1', title: 'A title', priority: 'p2', stage: 'open', k: null, n: null, blocked: false, blocked_by: [],
  packet: null, steps: [], verdicts: { epic: 'none', output: 'none' }, change: null, urgent: false, review_state: null, merge_unknown: false, not_in_sync: false, closed_by: null,
  last_activity: null, closed_at: null, parts: null, part_list: [], links: [], ...o,
});
const board = (beads: any[], waiting: any[] = [], extra: Record<string, unknown> = {}): any => ({
  generated_at: '2026-12-16T12:00:00.000Z', projects: [...new Map(beads.map(b => [b.folder, { name: b.project, folder: b.folder, id: b.folder, color: b.color, git_timed_out: false }])).values()],
  beads, waiting, older_questions: [], faults: [], missing: [], ...extra,
});
const ui0 = (o: Record<string, unknown> = {}): any => ({ selected: null, project: null, olderOpen: false, doneOlderOpen: false, unreachable: false, ...o });
const DAY = 86_400_000;
const GEN = Date.parse('2026-12-16T12:00:00.000Z');
const iso = (msAgo: number): string => new Date(GEN - msAgo).toISOString();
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

  console.error('E-19 texts');
  const empty = P.renderBoard(board([]), ui0());
  assert(empty.includes('Nothing waits for you.') && empty.includes('No beads yet.'), 'empty data: both texts');
  const some = P.renderBoard(board([bead()]), ui0());
  assert(some.includes('Nothing waits for you.') && !some.includes('No beads yet.'), 'beads but nothing waiting: one text');
  assert(P.renderBoard(board([bead()]), ui0({ unreachable: true })).includes('The board cannot be reached. Trying again in 5 s.'), 'the cannot-be-reached line shows');
  assert(!P.renderBoard(board([bead()]), ui0()).includes('cannot be reached'), 'and is gone without the flag');
  const pa = P.renderPanel(bead({ folder: '/one/twin', project: 'twin' }), board([]));
  const pb = P.renderPanel(bead({ folder: '/two/twin', project: 'twin' }), board([]));
  assert(pa.includes('/one/twin') && pb.includes('/two/twin'), 'two projects of one name show their folders in the panel');
  const p1 = P.renderBoard(board([bead({ steps: [step(1, true), step(2, false)] })]), ui0({ selected: { folder: '/w/alpha', ref: 'a-1' } }));
  const p2 = P.renderBoard(board([bead({ steps: [step(1, true), step(2, true)] })]), ui0({ selected: { folder: '/w/alpha', ref: 'a-1' } }));
  eq([count(p1, 'class="step done"'), count(p2, 'class="step done"')], [1, 2], 'the selected bead panel is redrawn from new data (one more step ticked)');
  assert(!P.renderBoard(board([bead()]), ui0({ selected: { folder: '/w/other', ref: 'a-1' } })).includes('class="panel'), 'a selection with another folder opens no panel');

  console.error('E-13 six columns of one picked project');
  const mk = (project: string, folder: string, ref: string, stage: string, o: Record<string, unknown> = {}): any => bead({ project, folder, ref, stage, title: `T ${ref}`, ...o });
  const two = board([mk('a', '/w/a', 'a-1', 'open'), mk('a', '/w/a', 'a-2', 'planned'), mk('b', '/w/b', 'b-1', 'open'), mk('b', '/w/b', 'b-2', 'building', { k: 1, n: 2 }), mk('b', '/w/b', 'b-3', 'merged'), mk('b', '/w/b', 'b-4', 'change_open')]);
  const picked = P.renderBoard(two, ui0({ project: '/w/a' }));
  eq([...picked.matchAll(/class="colhead"[^>]*>[\s\S]*?<span>([^<]+)<\/span>/g)].map((m: any) => m[1]), ['To do', 'Planned', 'Building', 'Change open', 'Merged', 'Done'], 'six columns in order, with the column words');
  assert(picked.includes('T a-1') && picked.includes('T a-2') && !picked.includes('T b-1'), 'only the picked project\'s beads show');
  eq(count(picked, /class="well"/g), 4, 'an empty column shows its header and an empty well');
  const dflt = P.renderBoard(two, ui0());
  assert(dflt.includes('T b-1') && !dflt.includes('T a-1'), 'no choice: the project with the most beads not closed (b)');
  assert(P.renderBoard(two, ui0({ project: '/w/nope' })).includes('T b-1'), 'a choice naming no project: the default');

  console.error('E-14 Done: last 7 days and "n older"');
  const done = [1, 2, 3].map(i => mk('a', '/w/a', `d-${i}`, 'closed', { closed_at: iso(i * DAY) })).concat([8, 20].map(i => mk('a', '/w/a', `o-${i}`, 'closed', { closed_at: iso(i * DAY) })));
  const dboard = board(done);
  const dh = P.renderBoard(dboard, ui0());
  assert(/Done<\/span><span class="count">5</.test(dh), 'the Done header counts all five');
  eq([...dh.matchAll(/class="card[^"]*"[^>]*data-ref="([^"]+)"/g)].map((m: any) => m[1]), ['d-1', 'd-2', 'd-3'], 'three cards, newest first');
  assert(dh.includes('2 older') && dh.includes('aria-expanded="false"') && !dh.includes('o-8'), 'a "2 older" line, folded');
  const dopen = P.renderBoard(dboard, ui0({ doneOlderOpen: true }));
  assert(dopen.includes('o-8') && dopen.includes('o-20') && dopen.includes('aria-expanded="true"'), 'it shows the two older ones when opened and stays open across a redraw');
  assert(!P.renderBoard(board([mk('a', '/w/a', 'x-1', 'closed', { closed_at: null })]), ui0()).includes('data-ref="x-1"'), 'a closed bead with no readable time counts as older');

  console.error('E-15 waiting list follows the picker');
  const row = (o: Record<string, unknown> = {}): any => ({ kind: 'answer', label: 'Answer', project: 'b', folder: '/w/b', color: 1, ref: null, title: 'Which port?', time: iso(DAY), age: '1d', id: 'abcd1234', ...o });
  const wboard = board([mk('a', '/w/a', 'a-1', 'open'), mk('b', '/w/b', 'b-1', 'open')], [row(), row({ project: 'a', folder: '/w/a', title: 'Which db?', id: '99998888' })], { older_questions: [row({ title: 'Old b', id: 'oldb0001' }), row({ project: 'a', folder: '/w/a', title: 'Old a', id: 'olda0001' })] });
  const wa = P.renderBoard(wboard, ui0({ project: '/w/a', olderOpen: true }));
  assert(wa.includes('Which db?') && wa.includes('99998888') && !wa.includes('Which port?') && wa.includes('Old a') && !wa.includes('Old b') && wa.includes('Older questions (1)'), 'project a picked: only a\'s questions, waiting and older');
  const wb = P.renderBoard(wboard, ui0({ project: '/w/b' }));
  assert(wb.includes('Which port?') && wb.includes('abcd1234') && !wb.includes('Which db?') && wb.includes('1 waiting</span>'), 'project b picked: only b\'s question, with its id; the header counts 1');
  assert(/>a \(1, 1 waiting\)</.test(wb) && />b \(1, 1 waiting\)</.test(wb), 'the picker entries show how many items wait in each project');
  assert(!P.renderBoard(board([mk('a', '/w/a', 'a-1', 'open')]), ui0()).includes(' waiting)'), 'no waiting items: the entry shows no waiting count');
  assert(!P.renderBoard(board([mk('a', '/w/a', 'p-1', 'open', { parts: null, part_list: [] })]), ui0()).includes('class="parts"'), 'a card with no parts shows no parts line');

  console.error('E-16 card order');
  const ord = P.renderBoard(board([mk('a', '/w/a', 'x-10', 'open', { priority: 'p2' }), mk('a', '/w/a', 'x-2', 'open', { priority: 'p2' }), mk('a', '/w/a', 'x-30', 'open', { priority: null }), mk('a', '/w/a', 'x-40', 'open', { priority: 'p0' })]), ui0());
  eq([...ord.matchAll(/class="card[^"]*"[^>]*data-ref="([^"]+)"/g)].map((m: any) => m[1]), ['x-40', 'x-2', 'x-10', 'x-30'], 'p0, then p2 with x-2 before x-10, then no priority');

  console.error('E-19 picking');
  const twins = board([mk('app', '/one/app', 'a-1', 'open'), mk('app', '/one/app', 'a-2', 'closed', { closed_at: iso(DAY) }), mk('app', '/two/app', 'b-1', 'open')]);
  const sel = P.renderBoard(twins, ui0());
  assert(sel.includes('<select') && count(sel, '<option') === 2 && sel.includes('title="/one/app"') && sel.includes('title="/two/app"') && count(sel, />app \(1\)</g) === 2, 'two options "app (1)" (closed beads not counted) with their folders as title');
  assert(/<option[^>]*value="\/one\/app"[^>]*selected/.test(sel), 'equal counts: the folder that sorts first is the default');
  eq(P.projectHash('/w/b c'), '#project=%2Fw%2Fb%20c', 'the address holds the encoded folder');
  eq([P.projectFromHash('#project=%2Fw%2Fb%20c'), P.projectFromHash(''), P.projectFromHash('#other=1')], ['/w/b c', null, null], 'and reads back');

  console.error('E-20 values from the reader');
  const q = (id: string, t: string): any => row({ id, title: t, folder: '/w/a', project: 'a' });
  const rich = board([
    mk('a', '/w/a', 'p-1', 'building', { k: 0, n: 4, last_activity: iso(3 * 3600_000) }),
    mk('a', '/w/a', 'p-2', 'building', { k: null, n: null, last_activity: iso(2 * 3600_000) }),
    mk('a', '/w/a', 'r-1', 'open', { blocked: true, parts: { n: 3, k: 1, m: 1 }, part_list: [{ ref: 'a-d', stage: 'closed' }, { ref: 'a-e', stage: 'building' }, { ref: 'a-f', stage: 'open' }, { ref: 'zz-9', stage: 'unknown' }],
      links: [{ ref: 'a-9', relation: 'related', stage: 'merged', proposed: true }, { ref: 'a-8', relation: 'fixes', stage: 'closed', proposed: false }] }),
  ], [q('11112222', 'Fresh q')], { older_questions: [q('aaaabbbb', 'Old one'), q('ccccdddd', 'Old two')], missing: [{ name: 'g', folder: '/gone/x', kind: 'not_found' }, { name: 'd', folder: '/Volumes/disk/y', kind: 'disk_not_attached' }] });
  const rh = P.renderBoard(rich, ui0({ project: '/w/a' }));
  assert(rh.includes('11112222') && rh.includes('Older questions (2)') && !rh.includes('Old one'), 'an answer row shows its id; older questions are folded under "Older questions (2)"');
  const ro = P.renderBoard(rich, ui0({ project: '/w/a', olderOpen: true }));
  assert(ro.includes('Old one') && ro.includes('Old two') && ro.includes('aaaabbbb'), 'the fold shows the two older rows when opened');
  assert(rh.includes('0/4 · 3h') && rh.includes('Building · 2h'), 'a building card shows k/n and age; without step beads it reads "Building"');
  assert(rh.includes('parts 1/3 done, 1 building'), 'a card shows the parts line');
  assert(rh.includes('/gone/x: not found') && rh.includes('/Volumes/disk/y: disk not attached') && rh.includes('<code>kg projects prune</code>'), 'the foot names each missing folder and the prune line');
  const onlyDisk = P.renderBoard(board([bead()], [], { missing: [{ name: 'd', folder: '/Volumes/disk/y', kind: 'disk_not_attached' }] }), ui0());
  assert(onlyDisk.includes('disk not attached') && !onlyDisk.includes('kg projects prune'), 'only disk-not-attached entries: no prune line');
  const panel = P.renderBoard(rich, ui0({ project: '/w/a', selected: { folder: '/w/a', ref: 'r-1' } }));
  assert(panel.includes('Parts') && panel.includes('a-d') && panel.includes('>unknown<') && panel.includes('Linked beads') && panel.includes('related') && panel.includes('a-9') && panel.includes('proposed') && panel.includes('Merged'), 'the side panel lists parts with stage words (unknown) and linked beads with relation, stage and "proposed"');

  assert(P.renderBoard(board([bead()], [], { faults: ['beta: boom'] }), ui0()).includes('beta: boom'), 'a fault line still draws at the page end');

  console.error('E-19 card, icons');
  const card = P.renderBoard(board([bead({ ref: 'r-1', title: 'Rich card', stage: 'building', k: 3, n: 5, priority: 'p1', blocked: true }), bead({ ref: 'plain-1', title: 'Plain card' })]), ui0());
  const cards = card.split('<button class="card').slice(1);
  const rich1 = cards.find(r => r.includes('Rich card')) ?? '';
  const plain = cards.find(r => r.includes('Plain card')) ?? '';
  assert(rich1.includes('r-1') && rich1.includes('>3/5<') && rich1.includes('aria-label="Priority p1"') && rich1.includes('aria-label="Blocked"'), 'a card holds ref, title, k/n, priority bars and the blocked mark', rich1.slice(0, 400));
  assert(!plain.includes('class="kn"') && !plain.includes('Blocked'), 'a plain card has no k/n and no blocked mark');
  const all = P.renderBoard(board((['open', 'planned', 'building', 'change_open', 'merged', 'closed'] as const).map((st, i) => mk('a', '/w/a', `s${i}`, st, { k: st === 'building' ? 1 : null, n: st === 'building' ? 2 : null, closed_at: iso(DAY) }))), ui0());
  for (const w of ['To do', 'Planned', 'Building', 'Change open', 'Merged', 'Done']) assert(all.includes(`aria-label="${w}"`), `stage icon labelled ${w}`);
  const svgs = all.match(/<svg[^>]*>/g) ?? [];
  assert(svgs.length > 0 && svgs.every(s => /role="img"/.test(s) && /aria-label="[^"]+"/.test(s)), 'every svg has role img and an aria-label');
  const waitRow = P.renderBoard(board([bead()], [{ kind: 'review', label: 'Review hand-over', project: 'alpha', folder: '/w/alpha', color: 2, ref: 'a-1', title: 'A title', time: '2026-12-16T10:00:00.000Z', age: '2h', id: null }, { kind: 'answer', label: 'Answer', project: 'alpha', folder: '/w/alpha', color: 2, ref: null, title: 'Which port?', time: null, age: null, id: null }]), ui0());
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
