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
import { looksLikeSecret } from '../src/pr/evidence.js';

// board-days: a card's day is the reader's local day, so the zone is fixed here
process.env.TZ = 'UTC';
const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
let failed = 0;
const labels: string[] = []; // every label the assert helpers print, for the final check (knowle-frcnol9 R-6)
function assert(condition: boolean, name: string, detail?: string): void {
  labels.push(name);
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const eq = (a: unknown, b: unknown, name: string): void => assert(JSON.stringify(a) === JSON.stringify(b), name, `got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
const count = (hay: string, needle: string | RegExp): number => (typeof needle === 'string' ? hay.split(needle).length - 1 : (hay.match(needle) ?? []).length);

const html = readFileSync(join(REPO, 'src', 'board', 'board.html'), 'utf-8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];

/* eslint-disable @typescript-eslint/no-explicit-any */
type Fn = (...a: any[]) => any;
interface Page { renderBoard: Fn; renderPanel: Fn; esc: Fn; poller: Fn; projectHash: Fn; projectFromHash: Fn; tokenFromHash: Fn; sendAnswer: Fn; redrawKeeping: Fn; noteBoardRun: Fn; mediaBlock: Fn }
function load(): Page {
  const ctx = vm.createContext({ console });
  vm.runInContext(scripts[0][1], ctx);
  return ctx as unknown as Page;
}

const bead = (o: Record<string, unknown> = {}): any => ({
  project: 'alpha', folder: '/w/alpha', color: 2, ref: 'a-1', title: 'A title', priority: 'p2', stage: 'open', k: null, n: null, blocked: false, marked_blocked: false, blocked_by: [],
  packet: null, steps: [], verdicts: { epic: 'none', output: 'none' }, change: null, urgent: false, review_state: null, merge_unknown: false, not_in_sync: false, closed_by: null,
  last_activity: null, moved: { kind: 'created', at: '2026-12-16T10:00:00.000Z', day: null }, parts: null, part_list: [], parents: [], links: [], files: [], packet_notes: [], review_links: true, ...o,
});
const board = (beads: any[], waiting: any[] = [], extra: Record<string, unknown> = {}): any => ({
  generated_at: '2026-12-16T12:00:00.000Z', projects: [...new Map(beads.map(b => [b.folder, { name: b.project, folder: b.folder, id: b.folder, color: b.color, git_timed_out: false }])).values()],
  beads, waiting, older_questions: [], faults: [], missing: [], ...extra,
});
const proj = (name: string, folder: string, o: Record<string, unknown> = {}): any => ({ name, folder, id: folder, color: 1, git_timed_out: false, last_work: null, active: false, ...o });
const ui0 = (o: Record<string, unknown> = {}): any => ({ selected: null, project: null, olderOpen: false, doneOlderOpen: false, unreachable: false, ...o });
const DAY = 86_400_000;
const GEN = Date.parse('2026-12-16T12:00:00.000Z');
const iso = (msAgo: number): string => new Date(GEN - msAgo).toISOString();
/** A closed bead's `moved` (packet board-day-groups replaced `closed_at`). */
const closedAt = (at: string | null): any => ({ kind: at === null ? 'unknown' : 'closed', at, day: null });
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


  console.error('R-3, R-4, E-2 files and review links (packet board-files)');
  {
    const F = (name: string, label: string, present: boolean): any => ({ name, label, present });
    const files = [F('EPIC', 'Epic', true), F('OUTPUT', 'Output contract', true), F('TODO', 'Task file', true), F('EVIDENCE', 'Proof file', false), F('VALIDATION', 'Validation', false)];
    const pkt = { id: 'pk', branch: 'feat/x', target: 'main' };
    const panel = (o: Record<string, unknown>): string => P.renderPanel(bead(o), board([]));
    const lnk = (folder: string, ref: string, file: string, text: string): string => `<a href="/view?folder=${encodeURIComponent(folder)}&amp;ref=${encodeURIComponent(ref)}&amp;file=${file}" target="_blank" rel="noopener noreferrer">${text}</a>`;
    const f1 = panel({ stage: 'planned', packet: pkt, files, steps: [step(1, false)] });
    assert(f1.includes('<h3>Files</h3>') && f1.indexOf('<h3>Packet</h3>') < f1.indexOf('<h3>Files</h3>') && f1.indexOf('<h3>Files</h3>') < f1.indexOf('<h3>Steps</h3>'), 'the Files section follows the Packet section');
    assert(f1.includes(lnk('/w/alpha', 'a-1', 'EPIC', 'Epic')) && f1.includes(lnk('/w/alpha', 'a-1', 'OUTPUT', 'Output contract')) && f1.includes(lnk('/w/alpha', 'a-1', 'TODO', 'Task file')), 'a present file is a link to /view in a new window');
    assert(f1.includes('Proof file: not written yet') && f1.includes('Validation: not written yet') && !f1.includes('file=EVIDENCE') && !f1.includes('file=VALIDATION'), 'a missing file reads "not written yet" and has no link');
    for (const stage of ['open', 'planned', 'building', 'change_open', 'merged', 'closed']) assert(panel({ stage, files }).includes('<h3>Files</h3>'), `the Files section shows in ${stage}`);
    const notes = panel({ files: [F('EPIC', 'Epic', true)], packet_notes: ['Packet pk-a: its files are on the machine that built it.', 'Packet <b>x</b> was dropped.'] });
    assert(notes.includes('<p class="meta">Packet pk-a: its files are on the machine that built it.</p>') && notes.includes('Packet &lt;b&gt;x&lt;/b&gt; was dropped.') && !notes.includes('<b>x</b>'), 'packet_notes lines show as text, escaped');
    assert(panel({ files: [F('EPIC', 'Epic', true)], packet_notes: ['No packet yet.'] }).includes('<p class="meta">No packet yet.</p>'), '"No packet yet." shows');

    for (const v of ['pass', 'needs_review', 'fail']) {
      const r = panel({ stage: 'building', packet: pkt, verdicts: { epic: v, output: v }, files });
      const word = ({ pass: 'passed', needs_review: 'needs review', fail: 'failed' } as any)[v];
      assert(r.includes(lnk('/w/alpha', 'a-1', 'epic-review', `Epic: ${word}`)) && r.includes(lnk('/w/alpha', 'a-1', 'output-review', `Output contract: ${word}`)), `verdict ${v}: both review lines are links`);
    }
    const none = panel({ stage: 'building', packet: pkt, verdicts: { epic: 'none', output: 'none' }, files });
    assert(none.includes('<p>Epic: not reviewed yet</p>') && none.includes('<p>Output contract: not reviewed yet</p>') && !none.includes('file=epic-review') && !none.includes('file=output-review'), 'verdict none: plain text, no link');
    const noPkt = panel({ stage: 'open', packet: null, verdicts: { epic: 'pass', output: 'none' }, files: [F('EPIC', 'Epic', true)] });
    assert(noPkt.includes('file=epic-review') && !noPkt.includes('Output contract'), 'no packet: only the Epic line');

    const dn = panel({ stage: 'closed', packet: pkt, verdicts: { epic: 'none', output: 'none' }, files });
    assert(dn.includes(lnk('/w/alpha', 'a-1', 'epic-review', 'Epic review')) && dn.includes(lnk('/w/alpha', 'a-1', 'output-review', 'Output contract review')) && !dn.includes('not reviewed yet') && !/Epic: /.test(dn), 'Done with a packet folder: two links, no status word');
    const dn2 = panel({ stage: 'closed', packet: null, files: [F('EPIC', 'Epic', true)] });
    assert(dn2.includes('file=epic-review') && !dn2.includes('file=output-review'), 'Done without a packet folder: the Epic review link only');

    const off = panel({ stage: 'building', packet: pkt, verdicts: { epic: 'pass', output: 'pass' }, files: [F('EPIC', 'Epic', true)], review_links: false });
    assert(off.includes('<p>Epic: passed</p>') && off.includes('<p>Output contract: passed</p>') && !off.includes('epic-review') && !off.includes('output-review'), 'review_links false before Done: plain review lines');
    const offDone = panel({ stage: 'closed', packet: pkt, files: [F('EPIC', 'Epic', true)], review_links: false });
    assert(!offDone.includes('epic-review') && !offDone.includes('output-review') && offDone.includes('file=EPIC'), 'review_links false in Done: no review link, the Epic link stays');

    const odd = panel({ folder: '/w/<a "b" & c', ref: 'x<1 "q" & y', files: [F('EPIC', 'Epic', true)] });
    assert(odd.includes('folder=%2Fw%2F%3Ca%20%22b%22%20%26%20c') && odd.includes('ref=x%3C1%20%22q%22%20%26%20y') && !odd.includes('<a "b"'), 'folder and ref are URI-encoded in the address and escaped in the page');
    assert(!/<[a-z][^>]*\son[a-z]+=/i.test(odd), 'no event attribute from a folder or ref');
  }

  console.error('board-approval: the lines of an owner point');
  {
    const pkt = { id: 'pk', branch: 'feat/x', target: 'main' };
    const panel = (o: Record<string, unknown>): string => P.renderPanel(bead({ packet: pkt, stage: 'planned', ...o }), board([]));
    const reviews = (h: string): string => (/<h3>Reviews<\/h3>([\s\S]*?)(?=<h3>|<\/aside>)/.exec(h) ?? ['', ''])[1];
    const ap = (epic: any, output: any = null): any => ({ epic, output });
    const WORDS: [string, string][] = [
      ['approved', 'approved'], ['waiting', 'waits for your approval'], ['changed', 'changed after the question to you, not approved yet'],
      ['unknown', 'approval not known on this machine'], ['urgent', 'part of your one review of this urgent change'], ['not_asked', 'not approved yet (you have not been asked)'],
    ];
    for (const [state, words] of WORDS) {
      const r = reviews(panel({ verdicts: { epic: 'pass', output: 'fail' }, approvals: ap({ state, reason: '' }, { state, reason: '' }) }));
      assert(r.includes(`<p>Epic: ${words}</p>`) && r.includes(`<p>Output contract: ${words}</p>`), `board-approval R-2: state ${state} prints its line for both points`, r);
      assert(r.includes('>Agent review of the Epic: passed</a></p>') && r.includes('>Agent review of the output contract: failed</a></p>') && !/>(Epic|Output contract): passed/.test(r), `board-approval R-2: state ${state}: the agent review is named under it, with its link`, r);
    }
    const two = reviews(panel({ verdicts: { epic: 'pass', output: 'none' }, approvals: ap({ state: 'waiting', reason: '' }) }));
    assert(two.indexOf('Epic: waits') < two.indexOf('Agent review of the Epic') && two.includes('file=epic-review') && two.includes('<p>Output contract: not reviewed yet</p>'), 'board-approval R-2: the answer first, then the agent; the other point keeps its own line', two);
    const rej = reviews(panel({ verdicts: { epic: 'none', output: 'none' }, approvals: ap({ state: 'rejected', reason: 'the <b>pictures</b> are missing' }, { state: 'rejected', reason: '' }) }));
    assert(rej.includes('<p>Epic: rejected: the &lt;b&gt;pictures&lt;/b&gt; are missing</p>') && !rej.includes('<b>') && rej.includes('<p>Output contract: rejected</p>'), 'board-approval E-5: a reason is shown as text; no reason, no colon', rej);
    assert(rej.includes('<p>Agent review of the Epic: not reviewed yet</p>') && !rej.includes('file=epic-review'), 'board-approval E-6: no agent review: the answer line, then "not reviewed yet" without a link', rej);
    const plain = panel({ verdicts: { epic: 'pass', output: 'needs_review' } });
    eq(panel({ verdicts: { epic: 'pass', output: 'needs_review' }, approvals: ap(null) }), plain, 'board-approval R-3: an agent point draws the markup of today');
    assert(plain.includes('>Epic: passed</a>') && !plain.includes('Agent review'), 'board-approval R-3: today\'s lines are unchanged');
    const done = panel({ stage: 'closed' });
    eq(panel({ stage: 'closed', approvals: ap(null) }), done, 'board-approval R-3: a done bead draws the markup of today');
  }

  console.error('E-13 six columns of one picked project');
  const mk = (project: string, folder: string, ref: string, stage: string, o: Record<string, unknown> = {}): any => bead({ project, folder, ref, stage, title: `T ${ref}`, ...o });
  const two = board([mk('a', '/w/a', 'a-1', 'open'), mk('a', '/w/a', 'a-2', 'planned'), mk('b', '/w/b', 'b-1', 'open'), mk('b', '/w/b', 'b-2', 'building', { k: 1, n: 2 }), mk('b', '/w/b', 'b-3', 'merged'), mk('b', '/w/b', 'b-4', 'change_open')]);
  const picked = P.renderBoard(two, ui0({ project: '/w/a' }));
  eq([...picked.matchAll(/class="colhead"[^>]*>[\s\S]*?<span>([^<]+)<\/span>/g)].map((m: any) => m[1]), ['To do', 'Planned', 'Building', 'Change open', 'Merged', 'Done'], 'six columns in order, with the column words');
  assert(picked.includes('T a-1') && picked.includes('T a-2') && !picked.includes('T b-1'), 'only the picked project\'s beads show');
  eq(count(picked, /class="well"/g), 4, 'an empty column shows its header and an empty well');
  const dflt = P.renderBoard(two, ui0());
  assert(dflt.includes('T a-1') && !dflt.includes('T b-1'), 'BR-9: no choice: the first card of the project row (a: no work signs, so by name)');
  assert(P.renderBoard(two, ui0({ project: '/w/nope' })).includes('T a-1'), 'E-9: a choice naming no project: the first card');

  console.error('board-days E-13 Done: the last seven days and "n older"');
  const done = [1, 2, 3].map(i => mk('a', '/w/a', `d-${i}`, 'closed', { moved: closedAt(iso(i * DAY)) })).concat([8, 20].map(i => mk('a', '/w/a', `o-${i}`, 'closed', { moved: closedAt(iso(i * DAY)) })));
  const dboard = board(done);
  const dh = P.renderBoard(dboard, ui0());
  assert(/Done<\/span><span class="count">5</.test(dh), 'the Done header counts all five');
  eq([...dh.matchAll(/class="card[^"]*"[^>]*data-ref="([^"]+)"/g)].map((m: any) => m[1]), ['d-1', 'd-2', 'd-3'], 'three cards, newest first');
  assert(dh.includes('2 older') && dh.includes('aria-expanded="false"') && !dh.includes('o-8'), 'a "2 older" line, folded');
  const dopen = P.renderBoard(dboard, ui0({ doneOlderOpen: true }));
  assert(dopen.includes('o-8') && dopen.includes('o-20') && dopen.includes('aria-expanded="true"'), 'it shows the two older ones when opened and stays open across a redraw');
  assert(!P.renderBoard(board([mk('a', '/w/a', 'x-1', 'closed', { moved: closedAt(null) })]), ui0()).includes('data-ref="x-1"'), 'a closed bead with no readable time counts as older');

  console.error('E-15 waiting list follows the picker');
  const row = (o: Record<string, unknown> = {}): any => ({ kind: 'answer', label: 'Answer', project: 'b', folder: '/w/b', color: 1, ref: null, title: 'Which port?', time: iso(DAY), age: '1d', id: 'abcd1234', ...o });
  const wboard = board([mk('a', '/w/a', 'a-1', 'open'), mk('b', '/w/b', 'b-1', 'open')], [row(), row({ project: 'a', folder: '/w/a', title: 'Which db?', id: '99998888' })], { older_questions: [row({ title: 'Old b', id: 'oldb0001' }), row({ project: 'a', folder: '/w/a', title: 'Old a', id: 'olda0001' })] });
  const wa = P.renderBoard(wboard, ui0({ project: '/w/a', olderOpen: true }));
  assert(wa.includes('Which db?') && wa.includes('99998888') && !wa.includes('Which port?') && wa.includes('Old a') && !wa.includes('Old b') && wa.includes('Older questions (1)'), 'project a picked: only a\'s questions, waiting and older');
  const wb = P.renderBoard(wboard, ui0({ project: '/w/b' }));
  assert(wb.includes('Which port?') && wb.includes('abcd1234') && !wb.includes('Which db?') && wb.includes('1 waiting</span>'), 'project b picked: only b\'s question, with its id; the header counts 1');
  eq(count(wb, /1 waiting for you<\/span>/g), 2, 'R-8: each project card shows how many rows wait for the owner');
  assert(!/\d+ waiting for you/.test(P.renderBoard(board([mk('a', '/w/a', 'a-1', 'open')]), ui0())), 'R-8: no waiting rows: the card shows no waiting text');
  assert(!P.renderBoard(board([mk('a', '/w/a', 'p-1', 'open', { parts: null, part_list: [] })]), ui0()).includes('class="parts"'), 'a card with no parts shows no parts line');

  console.error('E-16 card order');
  const ord = P.renderBoard(board([mk('a', '/w/a', 'x-10', 'open', { priority: 'p2' }), mk('a', '/w/a', 'x-2', 'open', { priority: 'p2' }), mk('a', '/w/a', 'x-30', 'open', { priority: null }), mk('a', '/w/a', 'x-40', 'open', { priority: 'p0' })]), ui0());
  eq([...ord.matchAll(/class="card[^"]*"[^>]*data-ref="([^"]+)"/g)].map((m: any) => m[1]), ['x-40', 'x-2', 'x-10', 'x-30'], 'board-days E-12: at one time: p0, then p2 with x-2 before x-10, then no priority');
  const newest = P.renderBoard(board([mk('a', '/w/a', 'x-40', 'open', { priority: 'p0' }), mk('a', '/w/a', 'x-30', 'open', { priority: null, moved: { kind: 'created', at: '2026-12-16T11:00:00.000Z', day: null } })]), ui0());
  eq([...newest.matchAll(/class="card[^"]*"[^>]*data-ref="([^"]+)"/g)].map((m: any) => m[1]), ['x-30', 'x-40'], 'board-days E-12: the newer card stands above a higher priority');

  console.error('E-19 picking');
  const twins = board([mk('app', '/one/app', 'a-1', 'open'), mk('app', '/one/app', 'a-2', 'closed', { moved: closedAt(iso(DAY)) }), mk('app', '/two/app', 'b-1', 'open')]);
  const sel = P.renderBoard(twins, ui0());
  assert(!sel.includes('<select') && count(sel, /<a class="pcard/g) === 2 && sel.includes('title="/one/app"') && sel.includes('title="/two/app"') && count(sel, />1 to do</g) === 2, 'R-8: two cards of one name, each with its folder as title and "1 to do" (closed beads not counted)');
  assert(/<a class="pcard[^"]*is-selected[^"]*"[^>]*title="\/one\/app"[^>]*aria-current="true"/.test(sel), 'R-9: equal work: the folder that sorts first is the first card and is picked');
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
  assert(rh.includes('parts 1/3 done · 1 to do · 1 building') && !rh.includes('parts 1/4'), 'a card shows the parts line: done over the named parts, then every other non-zero stage in column order (an unknown part is not counted)');
  assert(rh.includes('/gone/x: not found') && rh.includes('/Volumes/disk/y: disk not attached') && rh.includes('<code>kg projects prune</code>'), 'the foot names each missing folder and the prune line');
  const onlyDisk = P.renderBoard(board([bead()], [], { missing: [{ name: 'd', folder: '/Volumes/disk/y', kind: 'disk_not_attached' }] }), ui0());
  assert(onlyDisk.includes('disk not attached') && !onlyDisk.includes('kg projects prune'), 'only disk-not-attached entries: no prune line');
  const panel = P.renderBoard(rich, ui0({ project: '/w/a', selected: { folder: '/w/a', ref: 'r-1' } }));
  assert(panel.includes('Parts') && panel.includes('a-d') && panel.includes('zz-9</span> <span class="meta">not on this board</span>') && panel.includes('Linked beads') && panel.includes('related') && panel.includes('a-9') && panel.includes('proposed') && panel.includes('Merged'), 'the side panel lists parts with stage words (an unknown one as "not on this board") and linked beads with relation, stage and "proposed"');

  assert(P.renderBoard(board([bead()], [], { faults: ['beta: boom'] }), ui0()).includes('beta: boom'), 'a fault line still draws at the page end');

  console.error('E-19 card, icons');
  const card = P.renderBoard(board([bead({ ref: 'r-1', title: 'Rich card', stage: 'building', k: 3, n: 5, priority: 'p1', blocked: true }), bead({ ref: 'plain-1', title: 'Plain card' })]), ui0());
  const cards = card.split('<article class="card').slice(1);
  const rich1 = cards.find(r => r.includes('Rich card')) ?? '';
  const plain = cards.find(r => r.includes('Plain card')) ?? '';
  assert(rich1.includes('r-1') && rich1.includes('>3/5<') && rich1.includes('aria-label="Priority p1"') && rich1.includes('aria-label="Blocked"'), 'a card holds ref, title, k/n, priority bars and the blocked mark', rich1.slice(0, 400));
  assert(!plain.includes('class="kn"') && !plain.includes('Blocked'), 'a plain card has no k/n and no blocked mark');
  const all = P.renderBoard(board((['open', 'planned', 'building', 'change_open', 'merged', 'closed'] as const).map((st, i) => mk('a', '/w/a', `s${i}`, st, { k: st === 'building' ? 1 : null, n: st === 'building' ? 2 : null, moved: closedAt(iso(DAY)) }))), ui0());
  for (const w of ['To do', 'Planned', 'Building', 'Change open', 'Merged', 'Done']) assert(all.includes(`aria-label="${w}"`), `stage icon labelled ${w}`);
  const svgs = all.match(/<svg[^>]*>/g) ?? [];
  assert(svgs.length > 0 && svgs.every(s => /role="img"/.test(s) && /aria-label="[^"]+"/.test(s)), 'every svg has role img and an aria-label');
  const waitRow = P.renderBoard(board([bead()], [{ kind: 'review', label: 'Review hand-over', project: 'alpha', folder: '/w/alpha', color: 2, ref: 'a-1', title: 'A title', time: '2026-12-16T10:00:00.000Z', age: '2h', id: null }, { kind: 'answer', label: 'Answer', project: 'alpha', folder: '/w/alpha', color: 2, ref: null, title: 'Which port?', time: null, age: null, id: null }]), ui0());
  assert(waitRow.includes('Review hand-over') && waitRow.includes('>2h<') && count(waitRow, 'class="wrow') === 2, 'waiting rows draw label, age and title');
  assert(count(waitRow, /<button class="wrow/g) === 1, 'only the bead row is clickable; the Answer row is not');

  console.error('approvals E-2 rows and panel (board-approvals-ui)');
  const TOKEN = 'ab'.repeat(16);
  const arow = (o: Record<string, unknown> = {}): any => ({
    kind: 'approval', label: 'Approve handover', project: 'alpha', folder: '/w/alpha', color: 2, ref: 'a-1', title: 'A title', time: iso(2 * 3600_000), age: '2h', id: 'aaaaaaaa',
    approval: { point: 'handover', packet: 'pk-1', text: 'Read this <script>alert(1)</script> text', url: 'https://example.com/pr/1' }, ...o,
  });
  const aboard = board([bead()], [arow(), { kind: 'answer', label: 'Answer', project: 'alpha', folder: '/w/alpha', color: 2, ref: null, title: 'Which port?', time: null, age: null, id: 'q1q1q1q1', approval: null }]);
  const rows = P.renderBoard(aboard, ui0());
  assert(rows.includes('Approve handover') && rows.includes('a-1') && rows.includes('aaaaaaaa') && rows.includes('>2h<') && rows.indexOf('Approve handover') < rows.indexOf('Which port?'), 'E-2: an approval row shows label, bead, id and age, before the question');
  assert(/<button class="wrow[^>]*data-approval="aaaaaaaa"/.test(rows), 'E-2: the approval row is a clickable button');
  assert(!rows.includes('class="panel'), 'E-2: no panel until a click');
  const asel = { folder: '/w/alpha', approvalId: 'aaaaaaaa' };
  const aopen = P.renderBoard(aboard, ui0({ selected: asel, token: TOKEN }));
  assert(aopen.includes('class="panel') && aopen.includes('pk-1') && aopen.includes('a-1') && aopen.includes('handover'), 'E-2: a click shows the panel with point, bead and packet');
  assert(aopen.includes('&lt;script&gt;alert(1)&lt;/script&gt;') && !aopen.includes('<script>alert'), 'E-2: text holding <script> shows as text');
  assert(/<pre[^>]*>[^<]*Read this/.test(aopen), 'E-2: the text sits in a <pre>');
  assert(aopen.includes('href="https://example.com/pr/1"') && aopen.includes('rel="noopener noreferrer"'), 'E-2: an https url draws a safe link');
  const js = P.renderBoard(board([bead()], [arow({ approval: { point: 'handover', packet: '', text: '', url: 'javascript:alert(1)' } })]), ui0({ selected: asel, token: TOKEN }));
  assert(!js.includes('<a href=') && !js.includes('href="javascript'), 'E-2: a url of javascript: shows no link');
  assert(!P.renderBoard(board([bead()], [arow()]), ui0({ selected: { folder: '/w/alpha', approvalId: 'zzzzzzzz' }, token: TOKEN })).includes('class="panel'), 'E-2: a selection naming no record opens no panel');

  console.error('approval-link: the Files list of the approval panel (packet board-approval-link)');
  {
    const F = (name: string, label: string, present: boolean): any => ({ name, label, present });
    const files = [F('EPIC', 'Epic', true), F('OUTPUT', 'Output contract', true), F('VALIDATION', 'Validation', false), F('ACCOUNT', 'Account', true)];
    const open = (o: Record<string, unknown>, list: any[], notes: string[] = [], id = 'aaaaaaaa'): string => {
      const row = arow({ ...o, id, approval: { point: 'handover', packet: 'pk-1', text: 'the text', url: 'https://example.com/pr/1', files: list, notes } });
      return P.renderBoard(board([bead()], [row]), ui0({ selected: { folder: row.folder, approvalId: id }, token: TOKEN }));
    };
    const lnk = (folder: string, ref: string, file: string, text: string): string => `<a href="/view?folder=${encodeURIComponent(folder)}&amp;ref=${encodeURIComponent(ref)}&amp;file=${encodeURIComponent(file)}" target="_blank" rel="noopener noreferrer">${text}</a>`;
    const on = open({}, files, ['A line about the packet.']);
    const beadPanel = P.renderPanel(bead({ files, packet_notes: ['A line about the packet.'] }), board([]));
    const block = beadPanel.slice(beadPanel.indexOf('<h3>Files</h3>'), beadPanel.indexOf('<h3>Reviews</h3>'));
    assert(block.includes('Validation: not written yet') && on.includes(block + '<h3>Text</h3>'), 'approval-link R-5: the list is the bead panel list, directly above Text');
    eq(count(on, '/view?'), 3, 'approval-link R-5: one link per file that is there');
    assert(on.includes('<pre class="atext">the text</pre>') && on.includes('href="https://example.com/pr/1"') && on.includes('data-answer="approve"') && on.includes('data-reject-open'), 'approval-link R-5: the text box, change address and buttons are drawn as before');
    const off = open({}, []);
    assert(!off.includes('<h3>Files</h3>') && !off.includes('/view?') && off.includes('<pre class="atext">the text</pre>'), 'approval-link R-3: with an empty list there is no heading');
    const odd = open({ folder: '/w/<a "b" & c', ref: 'x<1 "q" & y' }, [F('SP <EC>', '<b>SP</b>.md', true)], ['<i>line</i>']);
    assert(odd.includes(lnk('/w/<a "b" & c', 'x<1 "q" & y', 'SP <EC>', '&lt;b&gt;SP&lt;/b&gt;.md')) && odd.includes('&lt;i&gt;line&lt;/i&gt;') && !odd.includes('<b>SP') && !odd.includes('<i>line'), 'approval-link E-8: the address is encoded and escaped, the label and the line escaped');
    const other = open({ folder: '/w/beta', project: 'beta' }, files, [], 'bbbbbbbb');
    assert(other.includes(lnk('/w/beta', 'a-1', 'ACCOUNT', 'Account')) && !other.includes('folder=%2Fw%2Falpha'), 'approval-link R-6: each link carries the folder of the question\'s own project');
  }

  console.error('approvals E-3 buttons and token');
  assert(aopen.includes('data-answer="approve"') && aopen.includes('>Accept<') && aopen.includes('data-reject-open') && aopen.includes('>Reject<'), 'E-3: with a board token, Accept and Reject buttons are shown');
  assert(!aopen.includes('data-send') && !aopen.includes('<textarea'), 'E-3: no reason box until Reject is pressed');
  const rej = P.renderBoard(aboard, ui0({ selected: asel, token: TOKEN, rejecting: true, reason: '' }));
  assert(rej.includes('<textarea') && rej.includes('maxlength="500"') && /<button[^>]*data-send[^>]*disabled/.test(rej), 'E-3: Reject opens the reason box; Send is disabled while it is empty');
  const rej2 = P.renderBoard(aboard, ui0({ selected: asel, token: TOKEN, rejecting: true, reason: 'split it' }));
  assert(rej2.includes('split it') && /<button[^>]*data-send/.test(rej2) && !/<button[^>]*data-send[^>]*disabled/.test(rej2), 'E-3: with a reason Send is enabled and the box keeps the text');
  assert(!/<button[^>]*data-send[^>]*disabled/.test(P.renderBoard(aboard, ui0({ selected: asel, token: TOKEN, rejecting: true, reason: 'x' }))), 'E-3: one character is enough');
  assert(/<button[^>]*data-send[^>]*disabled/.test(P.renderBoard(aboard, ui0({ selected: asel, token: TOKEN, rejecting: true, reason: '   ' }))), 'E-3: spaces only keep Send disabled');
  const notok = P.renderBoard(aboard, ui0({ selected: asel, token: null }));
  assert(!notok.includes('data-answer') && !notok.includes('data-reject-open') && notok.includes('Open the address kg board printed to answer here.') && notok.includes('Read this'), 'E-3: without a board token the text and the line, no buttons');
  assert(P.renderBoard(aboard, ui0({ selected: asel, token: TOKEN, answerError: 'already answered: approved via board' })).includes('already answered: approved via board'), 'E-3: a refused answer shows its message in the panel');
  eq([P.tokenFromHash(`#token=${TOKEN}`), P.tokenFromHash('#token=zz'), P.tokenFromHash(''), P.tokenFromHash('#project=%2Fw')], [TOKEN, null, null, null], 'E-3: the token is read from the address after #');
  const sent: any[] = [];
  const okFetch = async (u: string, init: any): Promise<any> => { sent.push([u, init]); return { ok: true, status: 200, json: async () => ({ status: 'rejected' }) }; };
  const r1 = await P.sendAnswer({ fetch: okFetch, token: TOKEN, folder: '/w/alpha', id: 'aaaaaaaa', answer: 'reject', reason: 'split it' });
  eq([sent[0][0], sent[0][1].method, sent[0][1].headers['X-KG-Board-Token'], sent[0][1].headers['Content-Type'], JSON.parse(sent[0][1].body)], ['/api/answer', 'POST', TOKEN, 'application/json', { folder: '/w/alpha', id: 'aaaaaaaa', answer: 'reject', reason: 'split it' }], 'E-3: Send posts {answer: reject, reason: "split it"} with the token header');
  eq(r1, { ok: true, message: '' }, 'E-3: an accepted answer reports ok');
  await P.sendAnswer({ fetch: okFetch, token: TOKEN, folder: '/w/alpha', id: 'aaaaaaaa', answer: 'approve' });
  eq(JSON.parse(sent[1][1].body), { folder: '/w/alpha', id: 'aaaaaaaa', answer: 'approve' }, 'E-3: Accept posts no reason');
  const bad = await P.sendAnswer({ fetch: async () => ({ ok: false, status: 409, json: async () => ({ error: 'already answered: approved via board' }) }), token: TOKEN, folder: '/w', id: 'aaaaaaaa', answer: 'approve' });
  eq(bad, { ok: false, message: 'already answered: approved via board' }, 'E-3: a refusal gives its message');
  const down = await P.sendAnswer({ fetch: async () => { throw new Error('down'); }, token: TOKEN, folder: '/w', id: 'aaaaaaaa', answer: 'approve' });
  assert(down.ok === false && down.message.length > 0, 'E-3: a failed request gives a message');
  assert(!html.includes(TOKEN) && !/#token=[0-9a-f]{32}/.test(html), 'E-3: the page file holds no token');
  assert(html.includes('sessionStorage') && html.includes('kg-board-token') && html.includes('replaceState'), 'E-3: the page keeps the token in sessionStorage and removes it from the address');

  console.error('approvals: a redraw keeps the reason box the owner is typing in');
  const mkBox = (value: string, s0: number, e0: number, key = 'reason'): any => {
    const b: any = { value, selectionStart: s0, selectionEnd: e0, focused: false, getAttribute: (k: string) => (k === 'data-key' ? key : null), focus: () => { b.focused = true; }, setSelectionRange: (a: number, c: number) => { b.selectionStart = a; b.selectionEnd = c; } };
    return b;
  };
  {
    const typing = mkBox('split it, then', 5, 5); typing.focused = true; // the caret sits after "split", in the middle of the text
    const fresh = mkBox('', 14, 14); // what the redraw renders: a new node whose caret is at the end
    const app: any = { innerHTML: 'old', querySelector: (q: string) => (q === '[data-reason]' && app.innerHTML !== 'old' ? fresh : null) };
    P.redrawKeeping(app, typing, '<new>');
    eq([app.innerHTML, fresh.value, fresh.selectionStart, fresh.selectionEnd, fresh.focused], ['<new>', 'split it, then', 5, 5, true], 'the redraw keeps the text, the caret and the focus of the reason box');
    const sel = mkBox('abcdef', 1, 4); sel.focused = true;
    const fresh2 = mkBox('', 6, 6);
    const app2: any = { innerHTML: 'old', querySelector: () => fresh2 };
    P.redrawKeeping(app2, sel, '<x>');
    eq([fresh2.selectionStart, fresh2.selectionEnd], [1, 4], 'a selected range is kept too');
    const other = mkBox('x', 0, 0, 'answer:approve'); other.focused = true;
    const fresh3 = mkBox('', 0, 0);
    const app3: any = { innerHTML: 'old', querySelector: () => fresh3 };
    P.redrawKeeping(app3, other, '<y>');
    eq([app3.innerHTML, fresh3.value, fresh3.focused], ['<y>', '', false], 'another focused element leaves the new box alone');
    const app4: any = { innerHTML: 'old', querySelector: () => null };
    P.redrawKeeping(app4, typing, '<z>');
    eq(app4.innerHTML, '<z>', 'a redraw without a reason box still draws');
  }

  console.error('item 6: unknown stage column and restart line');
  {
    const withUnknown = P.renderBoard(board([bead({ ref: 'a-1', stage: 'left_out' }), bead({ ref: 'a-2', stage: 'building' })]), ui0());
    assert(/Unknown stage/.test(withUnknown) && withUnknown.includes('left_out'), 'E-3: a card with an unknown stage shows in an Unknown stage column with its stage name');
    assert(withUnknown.includes('>1 building<'), 'E-3: the project card counts the known stages (the unknown one has its own column)', (withUnknown.match(/class="pcounts">[^<]*/) ?? [''])[0]);
    const known = P.renderBoard(board([bead({ ref: 'a-1', stage: 'open' }), bead({ ref: 'a-2', stage: 'building' })]), ui0());
    assert(!/Unknown stage/.test(known), 'E-4: only known stages: no Unknown stage column');
    const evilStage = P.renderBoard(board([bead({ ref: 'a-3', stage: '<b>x</b>' })]), ui0());
    assert(!evilStage.includes('<b>x</b>') && evilStage.includes('&lt;b&gt;x&lt;/b&gt;'), 'an unknown stage name is escaped');
    const ui: any = ui0();
    const feed = (run: string): void => P.noteBoardRun(ui, { ...board([bead()]), board_run: run });
    feed('aaaaaaaa'); feed('aaaaaaaa');
    assert(!P.renderBoard(board([bead()]), ui).includes('kg board was restarted: reload this page'), 'E-5: a, a: no restart line');
    feed('bbbbbbbb');
    const line = P.renderBoard(board([bead()]), ui);
    assert(line.includes('kg board was restarted: reload this page') && /role="status"/.test(line), 'E-5: a, a, b: the restart line shows (role status) and the board still renders', line.slice(0, 200));
    const ui2: any = ui0();
    P.noteBoardRun(ui2, { ...board([]), board_run: 'aaaaaaaa' });
    P.noteBoardRun(ui2, undefined);
    P.noteBoardRun(ui2, { ...board([]), board_run: 'bbbbbbbb' });
    assert(P.renderBoard(board([bead()]), ui2).includes('kg board was restarted: reload this page'), 'E-5: a, a failed refresh, b: the line appears after b');
    const ui3: any = ui0();
    P.noteBoardRun(ui3, { ...board([]), board_run: 'bbbbbbbb' });
    assert(!P.renderBoard(board([bead()]), ui3).includes('kg board was restarted'), 'E-5: a first answer of b shows no line');
  }

  console.error('R-2 R-13 part of line');
  const cardOf = (html: string, ref: string): string => (html.split('<article class="card').slice(1).find(c => (c.split('>')[0] ?? '').includes(`data-ref="${ref}"`)) ?? '');
  {
    const h = P.renderBoard(board([
      mk('a', '/w/a', 'p-1', 'open', { parents: ['u-1'] }),
      mk('a', '/w/a', 'p-2', 'open', { parents: ['u-1', 'u-2', 'u-3'] }),
      mk('a', '/w/a', 'u-1', 'open', { title: 'Umbrella <one>', parts: { n: 2, k: 0, m: 1 }, part_list: [{ ref: 'p-1', stage: 'open' }, { ref: 'p-2', stage: 'open' }] }),
      mk('a', '/w/a', 'u-2', 'open'), mk('a', '/w/a', 'u-3', 'open'), mk('a', '/w/a', 'u-4', 'open', { title: '' }),
      mk('a', '/w/a', 'both', 'open', { parents: ['u-1'], parts: { n: 1, k: 0, m: 0 }, part_list: [{ ref: 'p-1', stage: 'open' }] }),
      mk('a', '/w/a', 'none', 'open'),
      mk('a', '/w/a', 'lost', 'open', { parents: ['gone-1'] }),
      mk('a', '/w/a', 'untitled', 'open', { parents: ['u-4'] }),
    ]), ui0());
    const c1 = cardOf(h, 'p-1'); const c2 = cardOf(h, 'p-2'); const cu = cardOf(h, 'u-1'); const cb = cardOf(h, 'both'); const cn = cardOf(h, 'none'); const cl = cardOf(h, 'lost'); const ct = cardOf(h, 'untitled');
    assert(/<button class="partof" data-select data-folder="\/w\/a" data-ref="u-1"[^>]*aria-label="part of Umbrella &lt;one&gt;, u-1"[^>]*>part of <span class="ptitle">Umbrella &lt;one&gt;<\/span><\/button>/.test(c1), 'R-2: a part of one parent: a button for that parent that reads "part of <title>" (title escaped, ellipsis span, accessible name with title and ref)', c1.slice(0, 700));
    assert(/<span class="partrow" title="part of Umbrella &lt;one&gt; \(u-1\)">/.test(c1), 'R-2: the wrapper title names the parent with its title and ref');
    assert(!c1.includes('parts '), 'R-2: a part shows no parts line');
    assert(/<span class="partrow" title="part of Umbrella &lt;one&gt; \(u-1\), T u-2 \(u-2\), T u-3 \(u-3\)">/.test(c2) && c2.includes('<span class="more">+2</span>') && /data-ref="u-1"/.test(c2.slice(c2.indexOf('class="partof"'))), 'R-2: three parents: the first parent as the button, "+2", every parent with title and ref in the title');
    assert(cu.includes('parts 0/2 done · 2 to do') && !cu.includes('part of') && !cu.includes('class="partof"'), 'R-2: a parent keeps its parts line and shows no "part of"');
    assert(cb.includes('part of') && cb.includes('parts 0/1 done · 1 to do'), 'R-2: a bead that is both shows both');
    assert(!cn.includes('part of') && !cn.includes('parts ') && !cn.includes('class="partof"'), 'R-2: a bead that is neither shows neither');
    // R-13: no button inside a button, two tab stops
    const mainOf = (c: string): string => { const i = c.indexOf('<button class="cmain"'); return i === -1 ? '' : c.slice(i, c.indexOf('</button>', i)); };
    assert(mainOf(c1).length > 0 && !mainOf(c1).includes('<button', 10) && !mainOf(c1).includes('partof') && count(c1, /<button/g) === 2, 'R-13: the card has its own button and the part-of button beside it, not inside it (two tab stops)', mainOf(c1).slice(0, 300));
    assert(/<article class="card[^"]*"[^>]*data-ref="p-1"/.test(c1.length ? '<article class="card' + c1 : ''), 'R-13: the card itself is an article');
    assert(/<button class="cmain" data-select[^>]*data-ref="p-1"/.test(c1) && count(mainOf(c1), 'p-1') >= 1, 'R-13: the card button still selects the part');
    // E-11: a parent the board cannot name or does not have is plain text with its ref
    assert(cl.includes('<span class="partof">part of gone-1</span>') && !/<button class="partof"/.test(cl), 'R-13: a parent not in the data: its ref as plain text, no button');
    assert(ct.includes('<span class="partof">part of u-4</span>') && !/<button class="partof"/.test(ct), 'R-13: a parent with an empty title: its ref as plain text, no button');
  }

  console.error('R-3 family marks and panel entries');
  {
    const fam = board([
      mk('a', '/w/a', 'u-1', 'open', { part_list: [{ ref: 'p-1', stage: 'open' }, { ref: 'p-2', stage: 'building' }, { ref: 'p-3', stage: 'closed' }], parts: { n: 3, k: 1, m: 1 } }),
      mk('a', '/w/a', 'p-1', 'open', { parents: ['u-1'] }),
      mk('a', '/w/a', 'p-2', 'building', { parents: ['u-1'], k: 0, n: 1 }),
      mk('a', '/w/a', 'p-3', 'closed', { parents: ['u-1'], moved: closedAt(iso(DAY)) }),
      mk('a', '/w/a', 'other', 'open'),
    ]);
    const marked = (html: string): string[] => html.split('<article class="card').slice(1).filter(c => /^[^"]*\bin-family\b/.test(c)).map(c => (/data-ref="([^"]+)"/.exec(c) ?? [])[1]).sort();
    const onPart = P.renderBoard(fam, ui0({ selected: { folder: '/w/a', ref: 'p-1' } }));
    eq(marked(onPart), ['p-2', 'p-3', 'u-1'], 'R-3: with a part open, its parent and the parent\'s other parts are marked; the open card and strangers are not');
    assert(cardOf(onPart, 'u-1').includes('in the open family') && !cardOf(onPart, 'other').includes('in the open family') && !cardOf(onPart, 'p-1').includes('in the open family'), 'R-3: a marked card holds the hidden text "in the open family", others do not');
    const onParent = P.renderBoard(fam, ui0({ selected: { folder: '/w/a', ref: 'u-1' } }));
    eq(marked(onParent), ['p-1', 'p-2', 'p-3'], 'R-3: with a parent open, its parts are marked');
    eq(marked(P.renderBoard(fam, ui0())), [], 'R-3: with nothing open, nothing is marked');
    const pp = P.renderPanel(fam.beads[1], fam);
    assert(pp.includes('<h3>Part of</h3>') && /<button class="entry"[^>]*data-select[^>]*data-ref="u-1"[^>]*>[^]*?<span class="esub">[^]*?To do<\/span>/.test(pp), 'R-3: the panel of a part lists "Part of" with the parent as a data-select button and its stage word');
    const pu = P.renderPanel(fam.beads[0], fam);
    assert(pu.includes('<h3>Parts</h3>') && count(pu, /<button class="entry"/g) === 3 && /data-ref="p-2"[^>]*>[^]*?<span class="esub">[^]*?Building<\/span>/.test(pu) && !pu.includes('<h3>Part of</h3>'), 'R-3: the panel of a parent lists its three parts as buttons with stage words, and no "Part of"');
    // items 1 and 2 of knowle-i6upzvn: two-line entries and the parts line counted from part_list
    const ent = (html: string, kind: string, ref: string): string => { const m = new RegExp('<(?:button|p) class="entry[^"]*"[^>]*data-key="entry:' + kind + ':' + ref + '"[^]*?</(?:button|p)>').exec(html); return m ? m[0] : ''; };
    const e1 = ent(pp, 'parent', 'u-1');
    assert(/^<button class="entry" data-select data-folder="\/w\/a" data-ref="u-1"/.test(e1) && e1.includes('title="T u-1"') && e1.includes('aria-label="T u-1, u-1, To do"') && /<span class="etitle">T u-1<\/span>/.test(e1) && /<span class="esub"><span class="ref">u-1<\/span> · To do<\/span>/.test(e1), 'R-1: a "Part of" entry is one button: the title over "<ref> · <stage>", full title and accessible name', e1);
    const e2 = ent(pu, 'part', 'p-2');
    assert(e2.includes('aria-label="T p-2, p-2, Building"') && /<span class="etitle">T p-2<\/span>/.test(e2) && /<span class="esub"><span class="ref">p-2<\/span> · Building<\/span>/.test(e2), 'R-1: a "Parts" entry has the same two lines', e2);
    assert(/\.etitle\b[^}]*text-overflow: ellipsis/.test(html) && /\.etitle\b[^}]*var\(--accent\)/.test(html) && /\.esub\b[^}]*var\(--muted\)/.test(html), 'R-1: the title line is accent and cut with an ellipsis, the second line muted');
    const mix = board([
      mk('a', '/w/a', 'm-1', 'open', { title: 'Mixed', part_list: [{ ref: 'm-2', stage: 'closed' }, { ref: 'm-3', stage: 'building' }, { ref: 'zz-1', stage: 'unknown' }, { ref: 'm-4', stage: 'open' }, { ref: 'm-5', stage: 'open' }] }),
      mk('a', '/w/a', 'm-2', 'closed', { parents: ['m-1'], moved: closedAt(iso(DAY)) }), mk('a', '/w/a', 'm-3', 'building', { parents: ['m-1'] }),
      mk('a', '/w/a', 'm-4', 'open', { title: '  ', parents: ['m-1'] }), mk('a', '/w/a', 'm-5', 'open', { title: '<b>&"x"', parents: ['m-1'] }),
    ]);
    const mp = P.renderPanel(mix.beads[0], mix);
    const e4 = ent(mp, 'part', 'm-4');
    assert(/<span class="etitle">m-4<\/span>/.test(e4) && e4.includes('aria-label="m-4, To do"'), 'R-1: an empty title puts the ref on the first line and in the accessible name', e4);
    const e5 = ent(mp, 'part', 'm-5');
    assert(e5.includes('&lt;b&gt;&amp;&quot;x&quot;') && !e5.includes('<b>') && !e5.includes('"x"'), 'E-1: a title with markup is escaped in the line, the title attribute and the accessible name', e5);
    assert(mp.includes('<p class="entry-x"><span class="ref">zz-1</span> <span class="meta">not on this board</span></p>') && !/data-ref="zz-1"/.test(mp), 'R-1: an unknown part is plain text "<ref> not on this board", no button');
    const lineOf = (parts: any[], extra: Record<string, unknown> = {}): string => { const c = cardOf(P.renderBoard(board([mk('a', '/w/a', 'u-1', 'open', { part_list: parts, ...extra })]), ui0()), 'u-1'); return (/<span class="parts">([^<]*)<\/span>/.exec(c) ?? [])[1] ?? ''; };
    const ps = (...st: string[]): any[] => st.map((s, i) => ({ ref: `x-${i}`, stage: s }));
    eq(lineOf(ps('closed', 'closed', 'closed', 'closed', 'closed', 'closed', 'closed', 'building', 'change_open', 'change_open')), 'parts 7/10 done · 1 building · 2 change open', 'R-2: "parts 7/10 done · 1 building · 2 change open"');
    eq(lineOf(ps('merged', 'open', 'planned', 'closed')), 'parts 1/4 done · 1 to do · 1 planned · 1 merged', 'R-2: every non-zero stage in column order');
    eq(lineOf(ps('closed', 'closed')), 'parts 2/2 done', 'R-2: all parts done');
    eq(lineOf(ps('unknown', 'unknown')), '', 'R-2: parts that are all unknown give no line');
    eq(lineOf(ps('closed', 'unknown', 'open')), 'parts 1/2 done · 1 to do', 'E-2: one named, one unknown');
    const sum = (line: string): number => [...line.matchAll(/(\d+)\/(\d+) done|· (\d+) /g)].reduce((a, m) => a + (m[1] !== undefined ? Number(m[1]) : Number(m[3])), 0);
    eq(sum(lineOf(ps('closed', 'building', 'building', 'open', 'merged'))), 5, 'R-2: the counts add up to n');
    // E-2: a cycle has no loop
    const cyc = board([mk('a', '/w/a', 'c-1', 'open', { parents: ['c-2'], part_list: [{ ref: 'c-2', stage: 'open' }] }), mk('a', '/w/a', 'c-2', 'open', { parents: ['c-1'], part_list: [{ ref: 'c-1', stage: 'open' }] }), mk('a', '/w/a', 'c-3', 'open')]);
    eq(marked(P.renderBoard(cyc, ui0({ selected: { folder: '/w/a', ref: 'c-1' } }))), ['c-2'], 'E-2: a cycle: the family of c-1 is c-1 and c-2');
    // E-1: a parent closed long ago sits behind "n older"
    const old = board([mk('a', '/w/a', 'u-9', 'closed', { moved: closedAt(iso(30 * DAY)), part_list: [{ ref: 'p-9', stage: 'open' }] }), mk('a', '/w/a', 'p-9', 'open', { parents: ['u-9'] })]);
    const oh = P.renderBoard(old, ui0({ selected: { folder: '/w/a', ref: 'p-9' } }));
    assert(oh.includes('part of <span class="ptitle">T u-9</span>') && cardOf(oh, 'u-9') === '' && marked(oh).length === 0, 'E-1: the part still reads "part of u-9"; the hidden parent has no card, so nothing is marked and nothing breaks');
  }

  console.error('R-4 Blocked once');
  {
    const withParts = bead({ blocked: true, blocked_by: [{ ref: 'p-1', status: 'open' }], part_list: [{ ref: 'p-1', stage: 'open' }], parts: { n: 1, k: 0, m: 0 } });
    const a1 = P.renderPanel(withParts, board([withParts]));
    assert(count(a1, 'p-1') >= 1 && count(a1, /data-ref="p-1"/g) === 1 && !a1.includes('<h3>Blocked</h3>') && a1.includes('<h3>Parts</h3>'), 'R-4: a parent blocked by its open part: the part is listed once, under Parts; no Blocked heading');
    const marked = bead({ blocked: true, marked_blocked: true, blocked_by: [], part_list: [] });
    const a2 = P.renderPanel(marked, board([marked]));
    assert(a2.includes('<h3>Blocked</h3>') && a2.includes('Marked blocked.') && !a2.includes('<h3>Parts</h3>'), 'R-4: a bead marked blocked with no part: Blocked, "Marked blocked."');
    const closedPart = bead({ blocked: true, marked_blocked: true, blocked_by: [{ ref: 'p-1', status: 'closed' }], part_list: [{ ref: 'p-1', stage: 'closed' }] });
    assert(P.renderPanel(closedPart, board([closedPart])).includes('Marked blocked.'), 'R-4: marked blocked while every part is done: "Marked blocked."');
    const both = bead({ blocked: true, marked_blocked: true, blocked_by: [{ ref: 'p-1', status: 'open' }], part_list: [{ ref: 'p-1', stage: 'open' }], parts: { n: 1, k: 0, m: 0 } });
    const a3 = P.renderPanel(both, board([both]));
    assert(a3.includes('Marked blocked.') && count(a3, /data-ref="p-1"/g) === 1, 'R-4: marked blocked by hand and with an open part: "Marked blocked." and the part still once');
    const free = bead({ blocked: false, part_list: [{ ref: 'p-1', stage: 'open' }] });
    assert(!P.renderPanel(free, board([free])).includes('Blocked'), 'R-4: not blocked: no Blocked heading');
  }

  console.error('R-5 stale code line');
  {
    const line = 'This board runs older code than the kg on this machine: stop kg board and start it again.';
    const on = P.renderBoard(board([bead()], [], { code_changed: true }), ui0());
    assert(on.includes(line) && /role="status"[^>]*>This board runs older code/.test(on), 'R-5: code_changed true: the line shows with role status');
    assert(!P.renderBoard(board([bead()], [], { code_changed: false }), ui0()).includes('older code') && !P.renderBoard(board([bead()]), ui0()).includes('older code'), 'R-5: false or absent: no line');
  }

  console.error('R-8 project row');
  {
    const GEN_ISO = '2026-12-16T12:00:00.000Z';
    const bs = [
      mk('alpha', '/w/alpha', 'a1', 'open'), mk('alpha', '/w/alpha', 'a2', 'open'), mk('alpha', '/w/alpha', 'a3', 'open'),
      mk('alpha', '/w/alpha', 'a4', 'building', { k: 0, n: 1 }), mk('alpha', '/w/alpha', 'a5', 'building', { k: 0, n: 1 }), mk('alpha', '/w/alpha', 'a6', 'building', { k: 0, n: 1 }),
      mk('alpha', '/w/alpha', 'a7', 'change_open'), mk('alpha', '/w/alpha', 'a8', 'closed', { moved: closedAt(iso(DAY)) }), mk('alpha', '/w/alpha', 'a9', 'closed', { moved: closedAt(iso(DAY)) }),
      mk('zeta', '/w/zeta', 'z1', 'merged'),
      mk('delta', '/w/delta', 'd1', 'open'),
      mk('beta', '/w/beta', 'b1', 'planned'),
      mk('gamma', '/w/gamma', 'g1', 'closed', { moved: closedAt(iso(DAY)) }),
      mk('omega', '/w/omega', 'o1', 'open'),
    ];
    const wrow = (folder: string, name: string, n: number): any[] => Array.from({ length: n }, (_, i) => ({ kind: 'answer', label: 'Answer', project: name, folder, color: 1, ref: null, title: `q${i}`, time: iso(DAY), age: '1d', id: `0000000${i}`, approval: null }));
    const d = board(bs, [...wrow('/w/delta', 'delta', 2)], {
      projects: [
        proj('zeta', '/w/zeta', { last_work: iso(1 * DAY), active: true }), proj('alpha', '/w/alpha', { last_work: iso(3 * DAY), active: true }),
        proj('beta', '/w/beta', { last_work: iso(40 * DAY) }), proj('gamma', '/w/gamma'), proj('delta', '/w/delta', { last_work: iso(30 * DAY) }), proj('omega', '/w/omega', { last_work: iso(60 * DAY) }),
      ],
      older_questions: wrow('/w/omega', 'omega', 1),
      generated_at: GEN_ISO,
    });
    const h = P.renderBoard(d, ui0());
    assert(!h.includes('<select'), 'R-8: no select');
    assert(/<nav class="projects" aria-label="Projects">/.test(h), 'R-8: one nav named Projects');
    const order = [...h.matchAll(/<a class="pcard[^"]*"[^>]*href="#project=([^"]+)"/g)].map((m: any) => decodeURIComponent(m[1]));
    eq(order, ['/w/zeta', '/w/alpha', '/w/delta', '/w/beta', '/w/omega', '/w/gamma'], 'R-8: active or waiting first by newest work; then the rest (no work last)');
    const labelAt = h.indexOf('Not active');
    assert(count(h, 'Not active') === 1 && labelAt > h.indexOf('href="#project=%2Fw%2Fdelta"') && labelAt < h.indexOf('href="#project=%2Fw%2Fbeta"'), 'R-8: one "Not active" label, after the first group and before the second');
    const pc = (folder: string): string => (h.split('<a class="pcard').slice(1).find(c => c.includes(`title="${folder}"`)) ?? '');
    const alpha = pc('/w/alpha'); const beta = pc('/w/beta'); const gamma = pc('/w/gamma'); const delta = pc('/w/delta'); const zeta = pc('/w/zeta'); const omega = pc('/w/omega');
    assert(alpha.includes('>3 to do · 3 building · 1 change open<'), 'R-8: counts: non-empty stages in column order, Done left out', alpha.slice(0, 400));
    assert(zeta.includes('>1 merged<') && gamma.includes('>nothing open<'), 'R-8: a merged count; a project with only done beads reads "nothing open"');
    assert(zeta.includes('>worked 1d ago<') && alpha.includes('>worked 3d ago<') && delta.includes('>worked 30d ago<'), 'R-8: first group: "worked <age> ago"');
    assert(beta.includes('>last work 40d ago<') && gamma.includes('>no work yet<'), 'R-8: second group: "last work <age> ago", or "no work yet"');
    assert(delta.includes('class="wdot"') && delta.includes('>2 waiting for you<') && !/\bquiet\b/.test((/^([^"]*)"/.exec(delta) ?? [])[1]), 'R-8: a not-active project with waiting rows is in the first group, normal look, with the red dot and "2 waiting for you"');
    assert(!zeta.includes('wdot') && !zeta.includes('waiting for you') && /\bquiet\b/.test((/^([^"]*)"/.exec(beta) ?? [])[1]) && !/\bquiet\b/.test((/^([^"]*)"/.exec(zeta) ?? [])[1]), 'R-8: no waiting rows: no dot; the second group is quiet, the first is not');
    assert(!omega.includes('wdot') && !omega.includes('waiting for you') && order.indexOf('/w/omega') > order.indexOf('/w/beta'), 'E-10: a project whose only question is in "Older questions" gets no dot and is grouped by its own work');
    eq(count(h, 'aria-current="true"'), 1, 'R-9: exactly one card is the current one');
    assert(/<a class="pcard[^"]*is-selected[^"]*"[^>]*title="\/w\/zeta"[^>]*aria-current="true"/.test(h), 'R-9 E-9: no address: the first card is picked');
    assert(/title="\/w\/beta"[^>]*aria-current="true"/.test(P.renderBoard(d, ui0({ project: '/w/beta' }))) && /title="\/w\/zeta"[^>]*aria-current="true"/.test(P.renderBoard(d, ui0({ project: '/w/nowhere' }))), 'R-9 E-9: a known address picks that card; an unknown one the first');
    assert(h.includes('data-key="project:/w/zeta"') && h.includes('href="#project=%2Fw%2Fzeta"'), 'R-9: a card is a link to #project=<folder> with a data-key');
    assert(P.renderBoard(d, ui0({ project: '/w/alpha' })).includes('a1') && !P.renderBoard(d, ui0({ project: '/w/alpha' })).includes('data-ref="z1"'), 'R-9: the picked card sets the columns');
    // a Merge-in row counts for the project whose bead it is about, not for the repository its label names
    const mergeRow = board([mk('x', '/w/x', 'x1', 'open'), mk('y', '/w/y', 'y1', 'open')], [{ kind: 'merge', label: 'Merge in y/app', project: 'x', folder: '/w/x', color: 1, ref: 'x1', title: 'T x1', time: iso(DAY), age: '1d', id: null, approval: null }], { projects: [proj('x', '/w/x'), proj('y', '/w/y')] });
    const mr = P.renderBoard(mergeRow, ui0());
    assert(/title="\/w\/x"[^>]*>[^]*?>1 waiting for you</.test(mr) && count(mr, /waiting for you<\/span>/g) === 1, 'R-8: a "Merge in <repository>" row counts for the project of its bead (x), not the repository named (y)');
    // no Not active label when every project is in the first group
    const allActive = board([mk('x', '/w/x', 'x1', 'open')], [], { projects: [proj('x', '/w/x', { last_work: iso(DAY), active: true })] });
    assert(!P.renderBoard(allActive, ui0()).includes('Not active'), 'R-8: no second group: no label');
  }

  console.error('R-9 R-10 page behaviour through mount()');
  {
    const GEN_ISO = '2026-12-16T12:00:00.000Z';
    const dA = board([mk('alpha', '/w/alpha', 'a-1', 'open'), mk('alpha', '/w/alpha', 'a-2', 'open'), mk('beta', '/w/beta', 'b-1', 'open')], [], {
      generated_at: GEN_ISO, projects: [proj('alpha', '/w/alpha', { last_work: iso(DAY), active: true }), proj('beta', '/w/beta', { last_work: iso(2 * DAY), active: true })],
    });
    const mountPage = async (hash: string, opts: { store?: Record<string, string> | 'throws'; fetch?: 'ok' | 'reject' | '500'; first?: any; media?: (url: string) => Promise<any> } = {}): Promise<any> => {
      let current: any = opts.first ?? dA;
      let fetchMode: 'ok' | 'reject' | '500' = opts.fetch ?? 'ok';
      const replaced: any[] = [];
      const store: any = opts.store === 'throws'
        ? { getItem(): string { throw new Error('no storage'); }, setItem(): void { throw new Error('no storage'); }, removeItem(): void { throw new Error('no storage'); } }
        : opts.store ? { getItem: (k: string) => (opts.store as Record<string, string>)[k] ?? null, setItem: (k: string, v: string) => { (opts.store as Record<string, string>)[k] = v; }, removeItem: (k: string) => { delete (opts.store as Record<string, string>)[k]; } }
        : { getItem: () => null, setItem(): void {}, removeItem(): void {} };
      const timers: Fn[] = [];
      const app: any = {
        l: {} as Record<string, Fn[]>, _html: '', row: null as any, scrollCalls: [] as any[],
        get innerHTML(): string { return this._html; },
        set innerHTML(v: string) { this._html = v; this.panelEl = v.includes('class="panel') ? { scrollTop: 0 } : null; this.textEl = v.includes('class="atext"') ? { scrollTop: 0 } : null; this.row = v.includes('class="projects"') ? { scrollLeft: 0 } : null; },
        addEventListener(t: string, f: Fn): void { (this.l[t] ??= []).push(f); },
        querySelector(q: string): any {
          if (q === '.projects') return this.row;
          if (q === '.panel') return this.panelEl;
          if (q === '.panel .atext') return this.textEl;
          if (q === '.projects [aria-current="true"]' && this.row) return { scrollIntoView: (o: any) => this.scrollCalls.push(o) };
          return null;
        },
        querySelectorAll(): any[] { return []; },
      };
      const win: any = {
        location: { hash, pathname: '/', search: '' }, history: { replaceState(...a: any[]): void { replaced.push(a); } }, sessionStorage: store,
        scrollY: 0, scrollTo(): void {}, l: {} as Record<string, Fn[]>,
        addEventListener(t: string, f: Fn): void { (this.l[t] ??= []).push(f); },
        fetch: (u: string) => String(u).startsWith('/api/media') ? (opts.media ? opts.media(String(u)) : Promise.resolve({ ok: false, status: 404 })) : fetchMode === 'reject' ? Promise.reject(new Error('connection refused')) : fetchMode === '500' ? Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({ error: 'boom' }) }) : Promise.resolve({ ok: true, json: () => Promise.resolve(current) }),
        setTimeout: (fn: Fn) => { timers.push(fn); return timers.length; },
      };
      const doc: any = { l: {} as Record<string, Fn[]>, activeElement: null, getElementById: () => app, addEventListener(t: string, f: Fn): void { (this.l[t] ??= []).push(f); } };
      const ctx = vm.createContext({ console, document: doc, window: win });
      vm.runInContext(scripts[0][1], ctx);
      const flush = async (): Promise<void> => { for (let i = 0; i < 5; i++) await new Promise<void>(r => setImmediate(r)); };
      await flush();
      const target = (m: Record<string, any>): any => ({ closest: (sel: string) => m[sel] ?? null });
      const attrs = (o: Record<string, string>): any => ({ getAttribute: (k: string) => o[k] ?? null });
      return {
        app, win, doc, flush, replaced, timers, setFetch: (m: 'ok' | 'reject' | '500'): void => { fetchMode = m; },
        openApproval: (folder: string, id: string): void => app.l.click.forEach((f: Fn) => f({ target: target({ '[data-select]': attrs({ 'data-folder': folder, 'data-approval': id }) }) })),
        html: (): string => app._html,
        open: (folder: string, ref: string): void => app.l.click.forEach((f: Fn) => f({ target: target({ '[data-select]': attrs({ 'data-folder': folder, 'data-ref': ref }) }) })),
        clickEmpty: (): void => app.l.click.forEach((f: Fn) => f({ target: target({}) })),
        showAll: (): void => app.l.click.forEach((f: Fn) => f({ target: target({ '[data-media-all]': attrs({}) }) })),
        clickClose: (): void => app.l.click.forEach((f: Fn) => f({ target: target({ '[data-close]': {} }) })),
        escape: (): void => doc.l.keydown.forEach((f: Fn) => f({ key: 'Escape' })),
        setHash: (h: string): void => { win.location.hash = h; (win.l.hashchange ?? []).forEach((f: Fn) => f({})); },
        refresh: async (d: any): Promise<void> => { current = d; await timers.shift()!(); await flush(); },
      };
    };
    const hasPanel = (h: any): boolean => h.html().includes('class="panel');
    const m = await mountPage('');
    assert(m.html().includes('class="projects"') && !hasPanel(m), 'the page draws the project row and no panel at first');
    eq(m.app.scrollCalls.length, 1, 'R-9: the picked card is scrolled into view on the first draw');
    eq(m.app.scrollCalls[0], { block: 'nearest', inline: 'nearest' }, 'R-9: with block and inline nearest');
    m.open('/w/alpha', 'a-1');
    assert(hasPanel(m) && m.html().includes('class="panel enter"'), 'R-10: a click on a card opens the panel (with the enter animation)');
    eq(m.app.scrollCalls.length, 1, 'R-9: later redraws do not scroll the picked card again');
    m.clickEmpty();
    assert(hasPanel(m), 'R-10: a click on empty board space keeps the panel open');
    m.open('/w/alpha', 'a-2');
    assert(hasPanel(m) && m.html().includes('<h2>T a-2</h2>') && m.html().includes('class="panel enter"'), 'R-10: a click on another card switches the panel');
    m.open('/w/alpha', 'a-2');
    assert(hasPanel(m) && m.html().includes('<h2>T a-2</h2>') && !m.html().includes('class="panel enter"'), 'R-10: a second click on the open card keeps it, with no enter animation');
    m.escape();
    assert(!hasPanel(m), 'R-10: Escape closes the panel');
    {
      const pm = await mountPage('');
      const withPart = board([mk('alpha', '/w/alpha', 'a-1', 'open', { title: 'The umbrella', part_list: [{ ref: 'a-2', stage: 'open' }] }), mk('alpha', '/w/alpha', 'a-2', 'open', { title: 'The part', parents: ['a-1'] })], [], { generated_at: GEN_ISO, projects: [proj('alpha', '/w/alpha', { last_work: iso(DAY), active: true })] });
      await pm.refresh(withPart);
      const btn = /<button class="partof" data-select data-folder="([^"]+)" data-ref="([^"]+)"/.exec(pm.html());
      assert(!!btn, 'R-13: the part card draws a part-of button');
      if (btn) {
        pm.open(btn[1], btn[2]);
        assert(hasPanel(pm) && pm.html().includes('<h2>The umbrella</h2>') && !pm.html().includes('<h2>The part</h2>'), 'R-13: a click on the part-of button opens the parent\'s panel, not the part\'s');
        assert(/in-family/.test(cardOf(pm.html(), 'a-2')), 'R-13: and marks the family (the part gets the mark)');
        pm.open(btn[1], btn[2]);
        assert(hasPanel(pm) && pm.html().includes('<h2>The umbrella</h2>') && !pm.html().includes('class="panel enter"'), 'R-13: a second click keeps the parent\'s panel');
      }
    }
    {
      const em = await mountPage('');
      const fam2 = board([mk('alpha', '/w/alpha', 'a-1', 'open', { title: 'The umbrella', part_list: [{ ref: 'a-2', stage: 'open' }] }), mk('alpha', '/w/alpha', 'a-2', 'open', { title: 'The part', parents: ['a-1'] })], [], { generated_at: GEN_ISO, projects: [proj('alpha', '/w/alpha', { last_work: iso(DAY), active: true })] });
      await em.refresh(fam2);
      em.open('/w/alpha', 'a-1');
      const eb = /<button class="entry" data-select data-folder="([^"]+)" data-ref="([^"]+)"/.exec(em.html());
      assert(!!eb && eb[2] === 'a-2' && em.html().includes('<span class="etitle">The part</span>'), 'R-1: the open umbrella panel draws its part as a titled entry button');
      if (eb) {
        em.open(eb[1], eb[2]);
        assert(em.html().includes('<h2>The part</h2>') && !em.html().includes('<h2>The umbrella</h2>'), 'R-1: a click on the entry opens that bead\'s panel');
      }
    }
    m.open('/w/alpha', 'a-1'); m.clickClose();
    assert(!hasPanel(m), 'R-10: the Close button closes the panel');
    m.open('/w/alpha', 'a-1');
    m.setHash('#project=%2Fw%2Fbeta');
    assert(!hasPanel(m) && m.html().includes('data-ref="b-1"') && !m.html().includes('data-ref="a-1"'), 'R-10: a hash change to another project closes the panel and shows that project');
    m.setHash('#project=%2Fw%2Falpha');
    m.open('/w/alpha', 'a-1');
    m.setHash('#project=%2Fw%2Falpha');
    assert(hasPanel(m), 'R-10: a hash change that keeps the project keeps the panel');
    await m.refresh(board([mk('alpha', '/w/alpha', 'a-2', 'open'), mk('beta', '/w/beta', 'b-1', 'open')], [], { generated_at: GEN_ISO, projects: dA.projects }));
    assert(!hasPanel(m), 'R-10: a refresh without the selected bead clears the panel');
    await m.refresh(dA);
    assert(!hasPanel(m), 'R-10: and the bead coming back does not reopen it');
    // R-9: scrollLeft kept across a redraw
    m.app.row.scrollLeft = 120;
    m.open('/w/alpha', 'a-1');
    eq(m.app.row.scrollLeft, 120, 'R-9: the project row keeps its scrollLeft across a redraw');
    const m2 = await mountPage('#project=%2Fw%2Fnowhere');
    assert(/title="\/w\/alpha"[^>]*aria-current="true"/.test(m2.html()), 'E-9: an address naming an unknown folder: the first card is picked');

    console.error('board-media: the media section of a panel');
    {
      const it = (o: Record<string, unknown> = {}): any => ({ packet: '', file: 'aa.png', kind: 'image', name: 'shot.png', notes: ['a caption'], present: true, ...o });
      const five = [1, 2, 3, 4, 5].map(i => it({ name: `shot ${i}.png`, file: `${i}.png` }));
      const block = (items: any, ui: any = {}): string => (typeof (P as any).mediaBlock === 'function' ? P.mediaBlock('/w/a & "b"', items, ui) : 'no mediaBlock');
      eq([block(null), block([])], ['', ''], 'board-media R-9: a bead with no media draws nothing, not even the heading');
      const h = block([it(), it({ packet: 'pk-1', file: 'v #1.mp4', kind: 'video', name: 'checkout.mp4', notes: ['EV-5: play it', 'EV-6: again'] }), it({ kind: 'file', file: 'r.pdf', name: 'report.pdf', notes: [] }), it({ present: false, file: '', name: 'checkout.png', notes: [] })]);
      const href = `/media?folder=${encodeURIComponent('/w/a & "b"')}&amp;packet=&amp;file=aa.png`;
      assert(h.startsWith('<h3>Media</h3>'), 'board-media R-9: the section has the heading Media', h.slice(0, 80));
      assert(h.includes(`href="${href}" target="_blank" rel="noopener noreferrer"`) && h.includes(`<img loading="lazy" alt="" src="${href}">`), 'board-media R-9: a picture is a link in a new tab with a lazy picture inside', h);
      assert(h.includes('packet=pk-1&amp;file=v%20%231.mp4') && h.includes('>Recording<') && count(h, '<img') === 1 && h.includes('>PDF<'), 'board-media R-9: a recording and a PDF show a tile, every address part is encoded', h);
      assert(h.includes('>shot.png<') && h.includes('title="EV-5: play it\nEV-6: again"') && h.includes('EV-5: play it'), 'board-media R-9: the name, then the notes, whole in the title', h);
      assert(h.includes('<p class="meta">checkout.png: not on this machine</p>') && count(h, '<a ') === 3, 'board-media E-9: a missing file is one line and no link', h);
      assert(/\.mnote\s*\{[^}]*-webkit-line-clamp: 3/.test(html) && /\.thumb\s*\{[^}]*width: 96px; height: 96px/.test(html) && /\.thumb img\s*\{[^}]*object-fit: contain/.test(html), 'board-media R-9: a 96 by 96 box, the picture not cropped, the notes cut to three lines');
      const x = block([it({ name: '<b>n</b>', notes: ['<img src=x> "q"'] }), it({ present: false, name: '<i>gone</i>' })]);
      assert(!x.includes('<b>n') && !x.includes('<img src=x') && !x.includes('<i>gone') && x.includes('&lt;b&gt;n&lt;/b&gt;') && x.includes('&lt;img src=x&gt; &quot;q&quot;'), 'board-media E-5: a name or a caption with markup shows as text', x);
      const four = block(five.slice(0, 4));
      assert(count(four, '<a ') === 4 && !four.includes('Show all'), 'board-media E-18: four items: no button', four);
      const shut = block(five);
      assert(count(shut, '<a ') === 4 && !shut.includes('shot 5') && /<button[^>]*data-media-all[^>]*aria-expanded="false"[^>]*><i class="caret"[^>]*><\/i><span>Show all 5<\/span>/.test(shut), 'board-media R-10: five items: the first four and Show all 5', shut);
      const open = block(five, { mediaAll: true });
      assert(count(open, '<a ') === 5 && open.includes('aria-expanded="true"'), 'board-media R-10: opened, all five show', open);

      console.error('board-media: asking through mount()');
      const answers: Record<string, any[]> = { 'a-1': five, 'a-2': [it({ name: 'of-a-2.png' })] };
      const asked: string[] = [];
      let hold: (() => void) | null = null;
      let mode: 'ok' | 'fail' | 'held' = 'ok';
      const fetchMedia = (url: string): Promise<any> => {
        asked.push(url);
        const ref = new URLSearchParams(url.split('?')[1]).get('ref')!;
        const res = { ok: true, json: () => Promise.resolve({ items: answers[ref] ?? [] }) };
        if (mode === 'fail') return Promise.reject(new Error('down'));
        if (mode === 'held') { mode = 'ok'; return new Promise(r => { hold = () => r(res); }); }
        return Promise.resolve(res);
      };
      const q = (id: string, o: Record<string, unknown>): any => ({ kind: 'approval', label: 'Approve handover', project: 'alpha', folder: '/w/alpha', color: 2, ref: 'a-1', title: 'T', time: iso(DAY), age: '1d', id, approval: { point: 'handover', packet: 'pk-1', text: 'the account', url: '', files: [{ name: 'EPIC', label: 'Epic', present: true }], notes: [] }, ...o });
      const qs = [q('aaaaaaaa', {}), q('bbbbbbbb', { ref: null, label: 'Approve release', approval: { point: 'release', packet: '', text: 't', url: '', files: [], notes: [] } })];
      const data = board([mk('alpha', '/w/alpha', 'a-1', 'open', { files: [{ name: 'EPIC', label: 'Epic', present: true }] }), mk('alpha', '/w/alpha', 'a-2', 'open')], qs, { generated_at: GEN_ISO, projects: dA.projects });
      const md = await mountPage('', { first: data, media: fetchMedia });
      eq(asked.length, 0, 'board-media R-9: no panel, no request');
      md.open('/w/alpha', 'a-1'); await md.flush();
      eq(asked, ['/api/media?folder=%2Fw%2Falpha&ref=a-1&packet='], 'board-media R-9: a bead panel asks with an empty packet');
      assert(md.html().includes('<h3>Media</h3>') && md.html().indexOf('<h3>Files</h3>') < md.html().indexOf('<h3>Media</h3>') && md.html().includes('Show all 5'), 'board-media R-9: the section follows Files');
      md.showAll();
      assert(md.html().includes('shot 5'), 'board-media R-10: Show all opens the rest');
      await md.refresh(data); await md.flush();
      eq([asked.length, md.html().includes('shot 5')], [2, true], 'board-media R-9: asked again after each answer of the board, and it stays open');
      mode = 'fail';
      await md.refresh(data); await md.flush();
      assert(md.html().includes('shot 5') && !md.html().includes('cannot be reached'), 'board-media R-9: a failed request keeps what is shown and shows no error');
      mode = 'ok';
      md.open('/w/alpha', 'a-2'); await md.flush();
      assert(md.html().includes('of-a-2.png') && !md.html().includes('shot 1'), 'board-media R-9: another panel shows its own media');
      md.open('/w/alpha', 'a-1'); await md.flush();
      assert(md.html().includes('Show all 5') && !md.html().includes('shot 5'), 'board-media R-10: another panel was opened: folded again');
      md.clickClose();
      mode = 'held';
      md.open('/w/alpha', 'a-1');
      md.open('/w/alpha', 'a-2'); await md.flush();
      assert(!!hold, 'board-media E-17: the answer for the first bead is still out');
      (hold as unknown as () => void)?.(); await md.flush();
      assert(md.html().includes('of-a-2.png') && !md.html().includes('shot 1'), 'board-media E-17: it arrives late and is dropped');
      asked.length = 0;
      md.openApproval('/w/alpha', 'aaaaaaaa'); await md.flush();
      eq(asked, ['/api/media?folder=%2Fw%2Falpha&ref=a-1&packet=pk-1'], 'board-media R-6: an approval panel names the packet of its question');
      const h2 = md.html();
      assert(h2.indexOf('<h3>Files</h3>') < h2.indexOf('<h3>Media</h3>') && h2.indexOf('<h3>Media</h3>') < h2.indexOf('<h3>Text</h3>'), 'board-media R-9: in the approval panel it stands after Files, above the text');
      asked.length = 0;
      md.openApproval('/w/alpha', 'bbbbbbbb'); await md.flush();
      assert(asked.length === 0 && !md.html().includes('<h3>Media</h3>'), 'board-media R-6: a release question asks for no media');

      console.error('board-media: the scroll position (R-11)');
      md.openApproval('/w/alpha', 'aaaaaaaa'); await md.flush();
      md.app.panelEl.scrollTop = 300; md.app.textEl.scrollTop = 40;
      await md.refresh(data); await md.flush();
      eq([md.app.panelEl.scrollTop, md.app.textEl.scrollTop], [300, 40], 'board-media R-11: a refresh keeps the scroll of the panel and of its text box');
      md.open('/w/alpha', 'a-1'); await md.flush();
      eq(md.app.panelEl.scrollTop, 0, 'board-media R-11: a newly opened panel starts at the top');
    }

    console.error('R-6 R-7 R-8 R-9 stopped line, token per run, stale-code line (knowle-i6upzvn item 3)');
    {
      const pad = (n: number): string => String(n).padStart(2, '0');
      const hhmm = `${pad(new Date(GEN_ISO).getHours())}:${pad(new Date(GEN_ISO).getMinutes())}`;
      const STOPPED_TAIL = '. Start kg board again; this tab picks it up when it runs at this address.';
      const run1 = { ...dA, board_run: 'aaaaaaaa' };
      // R-6: the fetch is rejected: the sticky line with the time of the last answer, the cards kept, polling goes on
      const st = await mountPage('', { first: run1 });
      assert(!st.html().includes('has stopped'), 'R-6: a board that answers shows no stopped line');
      st.setFetch('reject');
      await st.refresh(run1);
      assert(st.html().includes(`<p class="note stopped" role="status">kg board has stopped: what you see is from ${hhmm}${STOPPED_TAIL}</p>`), 'R-6: a rejected fetch draws the stopped line with HH:MM of the last answer\'s generated_at', st.html().slice(0, 400));
      assert(st.html().includes('data-ref="a-1"') && !st.html().includes('cannot be reached'), 'R-6: the cards stay drawn and the hiccup line is not used');
      assert(st.html().indexOf('has stopped') > -1 && st.html().indexOf('has stopped') < st.html().indexOf('<h1>'), 'R-6: the line is the first thing in the main column');
      assert(/\.note\.stopped\s*\{[^}]*position: sticky[^}]*top: 0/.test(html), 'R-6: the line is sticky at the top');
      let polled = true;
      try { await st.refresh(run1); } catch { polled = false; }
      assert(polled && st.html().includes('has stopped: what you see is from'), 'R-6: the poll goes on after a failure and the line stays');
      // R-7: the board comes back with another run: the stopped line goes, the new cards and the reload line show
      st.setFetch('ok');
      await st.refresh({ ...dA, board_run: 'bbbbbbbb', beads: [mk('alpha', '/w/alpha', 'a-9', 'open')] });
      assert(!st.html().includes('has stopped') && st.html().includes('data-ref="a-9"') && st.html().includes('kg board was restarted: reload this page'), 'R-7: a good answer with another board_run: no stopped line, the new cards, the reload line', st.html().slice(0, 300));
      // E-7: the same process answered again: no stopped line and no restart line
      const same = await mountPage('', { first: run1 });
      same.setFetch('reject'); await same.refresh(run1); same.setFetch('ok'); await same.refresh(run1);
      assert(!same.html().includes('has stopped') && !same.html().includes('was restarted'), 'E-7: the same board_run after a gap: neither line');
      // R-6: no answer ever: the line without a time; a bad generated_at: the same
      const none = await mountPage('', { fetch: 'reject' });
      assert(none.html().includes(`<p class="note stopped" role="status">kg board has stopped${STOPPED_TAIL}</p>`) && !none.html().includes('what you see is from'), 'R-6: no answer yet: the line without a time');
      const bad = await mountPage('', { first: { ...run1, generated_at: 'not a date' } });
      bad.setFetch('reject'); await bad.refresh(run1);
      assert(bad.html().includes(`kg board has stopped${STOPPED_TAIL}`) && !bad.html().includes('what you see is from'), 'E-6: a generated_at that is not a date: the line without a time');
      // R-6: an HTTP error means the board is up: today's line, not the stopped one
      const five = await mountPage('', { first: run1 });
      five.setFetch('500'); await five.refresh(run1);
      assert(five.html().includes('The board cannot be reached. Trying again in 5 s.') && !five.html().includes('has stopped'), 'R-6: an answer with status 500 keeps the old line');

      // R-8: the token is tied to the board_run of the first answer
      const TOK = 'a'.repeat(32); const TOK2 = 'b'.repeat(32);
      const withApproval = (run: string): any => ({ ...board([bead()], [{ kind: 'approval', label: 'Approve handover', project: 'alpha', folder: '/w/alpha', color: 2, ref: 'a-1', title: 'A title', time: iso(3600_000), age: '1h', id: 'aaaaaaaa', approval: { point: 'handover', packet: 'pk-1', text: 't', url: '' } }], { projects: [proj('alpha', '/w/alpha', { last_work: iso(DAY), active: true })] }), board_run: run });
      const canAnswer = (h: any): boolean => h.html().includes('data-answer="approve"') && h.html().includes('data-reject-open');
      const store: Record<string, string> = {};
      const tk = await mountPage(`#token=${TOK}`, { store, first: withApproval('aaaaaaaa') });
      assert(store['kg-board-token'] === TOK && store['kg-board-token-run'] === 'aaaaaaaa', 'R-8: a token from the address is stored with the board_run of the first answer', JSON.stringify(store));
      tk.openApproval('/w/alpha', 'aaaaaaaa');
      assert(canAnswer(tk), 'R-8: with the token, Accept and Reject show');
      await tk.refresh(withApproval('bbbbbbbb'));
      assert(!canAnswer(tk) && tk.html().includes('Open the address kg board printed to answer here.') && !('kg-board-token' in store) && !('kg-board-token-run' in store), 'R-8: an answer with another board_run drops the token (and both stored keys)', JSON.stringify(store));
      // R-8: a stored token whose run differs from the first answer of a fresh load is dropped
      const old: Record<string, string> = { 'kg-board-token': TOK, 'kg-board-token-run': 'aaaaaaaa' };
      const fresh = await mountPage('', { store: old, first: withApproval('cccccccc') });
      fresh.openApproval('/w/alpha', 'aaaaaaaa');
      assert(!canAnswer(fresh) && Object.keys(old).length === 0, 'R-8: a fresh load whose stored run differs from the first answer drops the token', JSON.stringify(old));
      const kept: Record<string, string> = { 'kg-board-token': TOK, 'kg-board-token-run': 'cccccccc' };
      const same2 = await mountPage('', { store: kept, first: withApproval('cccccccc') });
      same2.openApproval('/w/alpha', 'aaaaaaaa');
      assert(canAnswer(same2) && kept['kg-board-token'] === TOK, 'R-8: a stored token of the same run is kept');
      // R-8: a hashchange token sets the new token, leaves the address, keeps the picked project, and Accept shows again
      fresh.setHash(`#token=${TOK2}`);
      assert(canAnswer(fresh) && old['kg-board-token'] === TOK2 && !('kg-board-token-run' in old), 'R-8: a token change in the address hash sets the new token and clears the stored run', JSON.stringify(old));
      assert(fresh.replaced.length >= 1 && fresh.replaced[fresh.replaced.length - 1][2] === '/', 'R-8: and removes the token from the address');
      await fresh.refresh(withApproval('cccccccc'));
      assert(canAnswer(fresh) && old['kg-board-token-run'] === 'cccccccc', 'R-8: the next answer ties the new token to its run');
      // the project stays picked after a token-only hash
      const two = await mountPage('#project=%2Fw%2Fbeta');
      two.open('/w/beta', 'b-1');
      two.setHash(`#token=${TOK}`);
      assert(hasPanel(two) && two.html().includes('data-ref="b-1"') && !two.html().includes('data-ref="a-1"'), 'R-8: a token-only hash keeps the picked project and its panel');
      // E-8: no session storage: the rule runs on the page's own memory
      const ns = await mountPage(`#token=${TOK}`, { store: 'throws', first: withApproval('aaaaaaaa') });
      ns.openApproval('/w/alpha', 'aaaaaaaa');
      assert(canAnswer(ns), 'E-8: with no session storage the token from the address still works');
      await ns.refresh(withApproval('bbbbbbbb'));
      assert(!canAnswer(ns), 'E-8: and another board_run still drops it');
      // R-9: the stale-code line is one sentence
      const stale = P.renderBoard({ ...dA, code_changed: true }, ui0());
      assert(stale.includes('This board runs older code than the kg on this machine: stop kg board and start it again.') && !stale.includes('this tab will not follow it'), 'R-9: the stale-code line has no "this tab will not follow it"');
    }
  }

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
  // R-6: a failing line prints its label, and a CI log scanner reads that line: no label may look like a secret
  const flagged = labels.find(l => looksLikeSecret(`  ❌ ${l}`));
  assert(flagged === undefined, 'no label looks like a secret, read as a failing line', labels.filter(l => looksLikeSecret(`  ❌ ${l}`)).join(' | '));

  console.error(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
});
