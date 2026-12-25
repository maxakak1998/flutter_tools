#!/usr/bin/env npx tsx
/**
 * kg board day groups (bead knowle-cgri6uk, packet board-day-groups): the time each card moved into its column, decided by
 * `readBoard` from real files and real temp git repositories, and the page functions of `src/board/board.html` in Node `vm`.
 * Every time is fixed and every case that depends on the zone sets `process.env.TZ` itself, so nothing depends on the clock
 * or zone of the machine.
 * Usage: npx tsx scripts/board-days-test.ts
 */
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, realpathSync, readFileSync, utimesSync } from 'fs';
import { join, dirname } from 'path';
import { tmpdir } from 'os';
import { fileURLToPath } from 'url';
import { randomUUID } from 'crypto';
import { execFileSync } from 'child_process';
import vm from 'vm';
import { readBoard, type BoardData } from '../src/board/reader.js';
import { writeExe } from './fixtures/exe.js';
import { diffHash } from '../src/pr/diff-hash.js';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
process.env.KG_PUSH_NO_DEADLINE = '1';
let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const eq = (a: unknown, b: unknown, name: string): void => assert(JSON.stringify(a) === JSON.stringify(b), name, `got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);

const NOW = new Date('2026-12-25T05:00:00.000Z');
const at = (s: string): string => new Date(s).toISOString();
const moved = (kind: string, time: string | null = null, day: string | null = null): unknown => ({ kind, at: time === null ? null : at(time), day });

const REAL_GIT = execFileSync('which', ['git'], { encoding: 'utf-8' }).trim();

interface BeadO { status?: string; created?: string; updated?: string; tags?: string[]; closing?: string; blocked_by?: string[]; prio?: string }
interface PacketO { bead: string; created?: string; ticks?: Record<string, string>; runs?: Record<string, string>; ready_at?: string; ready_diff?: string; opened_at?: string; url?: string; branch?: string; head?: string }

class World {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'kg-board-days-')));
  projects: Record<string, { name: string; path: string; id: string }> = {};
  constructor() { mkdirSync(join(this.home, '.knowledge-graph'), { recursive: true }); }
  project(name: string): string {
    const path = join(this.home, 'work', name);
    for (const d of ['sync/chunks', 'sync/edges', 'state/pr', 'state/steps']) mkdirSync(join(path, '.knowledge-graph', d), { recursive: true });
    this.projects[path] = { name, path, id: randomUUID() };
    writeFileSync(join(this.home, '.knowledge-graph', 'registry.json'), JSON.stringify({ version: 1, projects: this.projects }));
    return path;
  }
  private put(p: string, body: Record<string, unknown>): void {
    writeFileSync(join(p, '.knowledge-graph', 'sync', 'chunks', `${randomUUID()}.json`), JSON.stringify(body));
  }
  bead(p: string, ref: string, o: BeadO = {}): void {
    const title = `Title of ${ref}`;
    this.put(p, {
      sync_id: randomUUID(), category: 'issue', issue_ref: ref, issue_status: o.status ?? 'open', issue_priority: o.prio ?? 'p2', blocked_by: o.blocked_by ?? [],
      summary: title, content: `${title}\n\nBody${o.closing ? `\n\n${o.closing}` : ''}`, tags: o.tags ?? [], lifecycle: 'active',
      created_at: o.created ?? '2026-12-01T01:00:00.000Z', updated_at: o.updated ?? '2026-12-20T01:00:00.000Z', version: 1,
    });
  }
  step(p: string, bead: string, t: string, o: { closed?: boolean; dropped?: boolean; created?: string; updated?: string } = {}): void {
    this.put(p, {
      sync_id: randomUUID(), category: 'issue', issue_ref: `${bead}/pk-${bead}/${t}`, issue_status: o.closed ? 'closed' : 'open', issue_priority: 'p2', blocked_by: [],
      summary: `${t} step`, content: `${t} step`, tags: ['pr-step', ...(o.dropped ? ['pr-step-dropped'] : [])], lifecycle: 'active',
      created_at: o.created ?? '2026-12-02T01:00:00.000Z', updated_at: o.updated ?? '2026-12-02T01:00:00.000Z', version: 1,
    });
  }
  packet(p: string, o: PacketO): void {
    const id = `pk-${o.bead}`;
    const dir = join(p, '.knowledge-graph', 'state', 'pr', id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'packet.json'), JSON.stringify({
      schema: 'kg-pr-packet/1', id, title: `Packet ${id}`, mode: 'full', branch: o.branch ?? `feat/${id}`, target: 'main',
      bead: { ref: o.bead, version: 1, content_sha256: 'x' }, change: { url: o.url ?? '', opened_at: o.opened_at ?? '' },
      handed_over: { at: '', diff_hash: '', packet_hash: '', draft: false, ...(o.head ? { head: o.head } : {}), ready: { at: o.ready_at ?? '', diff_hash: o.ready_at ? o.ready_diff ?? 'sha256:x' : '', packet_hash: '' } },
      ...(o.created === undefined ? {} : { created_at: o.created }), updated_at: '2026-12-20T01:00:00.000Z',
      ticks: Object.fromEntries(Object.entries(o.ticks ?? {}).map(([t, v]) => [t, { at: v }])),
    }));
    writeFileSync(join(dir, 'OUTPUT.md'), '# Output\n');
    for (const [name, time] of Object.entries(o.runs ?? {})) {
      mkdirSync(join(dir, 'runs'), { recursive: true });
      const f = join(dir, 'runs', `${name}.json`);
      writeFileSync(f, '{}');
      utimesSync(f, new Date(time), new Date(time));
    }
  }
  marker(p: string, bead: string, t: string, time: string): void {
    writeFileSync(join(p, '.knowledge-graph', 'state', 'steps', `${randomUUID()}.json`), JSON.stringify({ ref: `${bead}/pk-${bead}/${t}`, at: time }));
  }
}

const worlds: World[] = [];
const world = (): World => { const w = new World(); worlds.push(w); return w; };
const read = (w: World, gitTimeoutMs?: number): Promise<BoardData> => readBoard({ home: w.home, now: NOW, ...(gitTimeoutMs ? { gitTimeoutMs } : {}) });
const bead = (d: BoardData, ref: string): any => d.beads.find(x => x.ref === ref); // eslint-disable-line @typescript-eslint/no-explicit-any
const mv = (d: BoardData, ref: string): unknown => bead(d, ref)?.moved;

async function readerTimes(): Promise<void> {
  console.error('board-days R-1: every stage');
  const w = world();
  const p = w.project('alpha');
  w.bead(p, 'o-1', { created: '2026-12-03T04:05:00.000Z' });
  w.bead(p, 'o-bad', { created: 'not a time' });
  w.bead(p, 'pl-packet'); w.packet(p, { bead: 'pl-packet', created: '2026-12-10T07:53:00.000Z' });
  w.step(p, 'pl-packet', 'T-1', { created: '2026-12-01T01:00:00.000Z' });
  w.bead(p, 'pl-steps'); w.step(p, 'pl-steps', 'T-1', { created: '2026-12-05T10:00:00.000Z', dropped: true }); w.step(p, 'pl-steps', 'T-2', { created: '2026-12-06T10:00:00.000Z' });
  // E-1: a marker at 10:00 and a tick at 12:00; only markers
  w.bead(p, 'b-tick'); w.packet(p, { bead: 'b-tick', ticks: { 'T-1': '2026-12-11T12:00:00.000Z' } }); w.marker(p, 'b-tick', 'T-2', '2026-12-11T10:00:00.000Z');
  w.bead(p, 'b-mark'); w.packet(p, { bead: 'b-mark' }); w.marker(p, 'b-mark', 'T-1', '2026-12-12T11:00:00.000Z'); w.marker(p, 'b-mark', 'T-2', '2026-12-12T09:00:00.000Z');
  w.bead(p, 'b-run'); w.packet(p, { bead: 'b-run', ticks: { 'T-1': '2026-12-13T12:00:00.000Z' }, runs: { r1: '2026-12-13T08:00:00.000Z' } });
  // E-3: no packet folder, a closed step bead; a packet with a tick and a step bead edited later
  w.bead(p, 'b-saved'); w.step(p, 'b-saved', 'T-1', { closed: true, updated: '2026-12-14T03:00:00.000Z' }); w.step(p, 'b-saved', 'T-2', { closed: true, updated: '2026-12-14T02:00:00.000Z' });
  w.step(p, 'b-saved', 'T-3', { closed: true, dropped: true, updated: '2026-12-01T00:00:00.000Z' });
  w.bead(p, 'b-both'); w.packet(p, { bead: 'b-both', ticks: { 'T-1': '2026-12-15T01:00:00.000Z' } }); w.step(p, 'b-both', 'T-1', { closed: true, updated: '2026-12-22T00:00:00.000Z' });
  // E-2: change open
  const url = 'https://github.com/acme/kg/pull/1';
  w.bead(p, 'c-ready'); w.packet(p, { bead: 'c-ready', url, opened_at: '2026-12-16T01:00:00.000Z', ready_at: '2026-12-16T02:00:00.000Z' });
  w.bead(p, 'c-open'); w.packet(p, { bead: 'c-open', url, opened_at: '2026-12-16T04:00:00.000Z', ready_at: '2026-12-16T03:00:00.000Z' });
  w.bead(p, 'c-stale'); w.packet(p, { bead: 'c-stale', ticks: { 'T-1': '2026-12-09T09:00:00.000Z' }, ready_at: '2026-12-16T03:00:00.000Z' });
  // E-11: only in a packet
  w.packet(p, { bead: 'p-only', created: '2026-12-10T07:00:00.000Z' });
  const d = await read(w);
  eq(mv(d, 'o-1'), moved('created', '2026-12-03T04:05:00.000Z'), 'board-days R-1: To do: the bead\'s created_at');
  eq(mv(d, 'o-bad'), moved('unknown'), 'board-days E-11: a damaged created_at: unknown');
  eq(mv(d, 'pl-packet'), moved('planned', '2026-12-10T07:53:00.000Z'), 'board-days R-1: Planned: the packet\'s created_at, not the earlier step bead');
  eq(mv(d, 'pl-steps'), moved('planned', '2026-12-05T10:00:00.000Z'), 'board-days E-3: Planned with no packet folder: the earliest step bead, a dropped one included');
  eq(mv(d, 'b-tick'), moved('started', '2026-12-11T12:00:00.000Z'), 'board-days E-1: a tick wins over an earlier marker');
  eq(mv(d, 'b-mark'), moved('started', '2026-12-12T09:00:00.000Z'), 'board-days E-1: only markers: the earliest');
  eq(mv(d, 'b-run'), moved('started', '2026-12-13T08:00:00.000Z'), 'board-days R-1: the earliest of ticks and run files');
  eq(mv(d, 'b-saved'), moved('started_saved', '2026-12-14T02:00:00.000Z'), 'board-days E-3: no packet: the earliest closed step bead that is not dropped');
  eq(mv(d, 'b-both'), moved('started', '2026-12-15T01:00:00.000Z'), 'board-days E-3: a tick wins over a step bead edited later');
  eq(mv(d, 'c-ready'), moved('ready', '2026-12-16T02:00:00.000Z'), 'board-days E-2: Change open: the hand-over when it is later');
  eq(mv(d, 'c-open'), moved('ready', '2026-12-16T04:00:00.000Z'), 'board-days E-2: Change open: the address when it is later');
  eq([bead(d, 'c-stale')?.stage, mv(d, 'c-stale')], ['building', moved('started', '2026-12-09T09:00:00.000Z')], 'board-days E-2: no address, a hand-over: Building with the first start, not the hand-over');
  eq(mv(d, 'p-only'), moved('planned', '2026-12-10T07:00:00.000Z'), 'board-days E-11: a bead only in a packet: the packet\'s time');
  assert(d.beads.every(b => !('closed_at' in b)), 'board-days R-1: closed_at left the bead');
}

async function readerParents(): Promise<void> {
  console.error('board-days E-4: parents');
  const w = world();
  const p = w.project('alpha');
  w.bead(p, 'u-none', { blocked_by: ['q-done', 'q-todo'] });
  w.bead(p, 'q-done', { status: 'closed' }); w.bead(p, 'q-todo');
  w.bead(p, 'u-two', { blocked_by: ['q-b1', 'q-b2'] });
  w.bead(p, 'q-b1'); w.packet(p, { bead: 'q-b1', ticks: { 'T-1': '2026-12-24T01:00:00.000Z' } });
  w.bead(p, 'q-b2'); w.packet(p, { bead: 'q-b2', ticks: { 'T-1': '2026-12-23T01:00:00.000Z' } });
  // a part that is already closed still counts its start
  w.bead(p, 'u-closed-part', { blocked_by: ['q-c', 'q-todo'] });
  w.bead(p, 'q-c', { status: 'closed' }); w.step(p, 'q-c', 'T-1', { closed: true, updated: '2026-12-07T01:00:00.000Z' });
  w.bead(p, 'u-plan', { blocked_by: ['q-p1', 'q-p2'] });
  w.bead(p, 'q-p1'); w.packet(p, { bead: 'q-p1', created: '2026-12-19T01:00:00.000Z' });
  w.bead(p, 'q-p2'); w.packet(p, { bead: 'q-p2', created: '2026-12-18T01:00:00.000Z' });
  const d = await read(w);
  eq([bead(d, 'u-none')?.stage, mv(d, 'u-none')], ['building', moved('unknown')], 'board-days E-4: a closed part with no start and one in To do: unknown');
  eq([bead(d, 'u-two')?.stage, mv(d, 'u-two')], ['building', moved('started', '2026-12-23T01:00:00.000Z')], 'board-days E-4: two started parts: the earlier');
  eq([bead(d, 'u-closed-part')?.stage, mv(d, 'u-closed-part')], ['building', moved('started_saved', '2026-12-07T01:00:00.000Z')], 'board-days R-1: a closed part\'s start counts, with its kind');
  eq([bead(d, 'u-plan')?.stage, mv(d, 'u-plan')], ['planned', moved('planned', '2026-12-18T01:00:00.000Z')], 'board-days R-1: Planned from parts: the earliest planned time');
}

async function readerClosed(): Promise<void> {
  console.error('board-days R-4: closed beads');
  const w = world();
  const p = w.project('alpha');
  const c = (ref: string, o: BeadO): void => w.bead(p, ref, { status: 'closed', ...o });
  c('tag', { tags: ['closed-at:2026-12-21T08:41:00.000Z'], updated: '2026-12-23T00:00:00.000Z', closing: 'Closed by Kiet on 2026-12-21: packet x passed the complete lint' });
  c('two', { tags: ['closed-at:2026-12-20T01:00:00.000Z', 'closed-at:2026-12-22T01:00:00.000Z'] });
  c('broken', { tags: ['closed-at:soon'], updated: '2026-12-21T05:00:00.000Z', closing: 'Closed by Kiet on 2026-12-21: packet x passed the complete lint' });
  c('saved', { updated: '2026-12-24T20:00:00.000Z', closing: 'Closed by Kiet on 2026-12-24: packet x passed the complete lint' });
  c('day', { updated: '2026-12-23T09:00:00.000Z', closing: 'Closed by Kiet on 2026-12-22 without a packet: old' });
  c('last-line', { updated: '2026-12-23T09:00:00.000Z', closing: 'Closed by Kiet on 2026-12-10: a\n\nClosed by Kiet on 2026-12-23: b' });
  c('none', { updated: '2026-12-01T14:05:00.000Z' });
  c('nothing', { updated: 'bad' });
  c('day-nosave', { updated: 'bad', closing: 'Closed by Kiet on 2026-12-22: x' });
  const d = await read(w);
  eq(mv(d, 'tag'), moved('closed', '2026-12-21T08:41:00.000Z'), 'board-days R-4: the closed-at tag wins over the last save');
  eq(mv(d, 'two'), moved('closed', '2026-12-22T01:00:00.000Z'), 'board-days E-8: two tags: the later');
  eq(mv(d, 'broken'), moved('closed_saved', '2026-12-21T05:00:00.000Z'), 'board-days E-8: an unreadable tag is as if absent');
  eq(mv(d, 'saved'), moved('closed_saved', '2026-12-24T20:00:00.000Z'), 'board-days E-9: the closing day is the UTC day of the last save');
  eq(mv(d, 'day'), moved('closed_day', null, '2026-12-22'), 'board-days R-4: a save on another day: the closing day only');
  eq(mv(d, 'last-line'), moved('closed_saved', '2026-12-23T09:00:00.000Z'), 'board-days R-4: the last closing line counts');
  eq(mv(d, 'none'), moved('changed', '2026-12-01T14:05:00.000Z'), 'board-days R-4: no closing line: last changed');
  eq(mv(d, 'nothing'), moved('unknown'), 'board-days E-11: nothing readable: unknown');
  eq(mv(d, 'day-nosave'), moved('closed_day', null, '2026-12-22'), 'board-days R-4: a closing line and no readable save: the day');
}

// ---- git ----
const gitAt = (cwd: string, time: string, ...args: string[]): string => execFileSync(REAL_GIT, ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], {
  cwd, encoding: 'utf-8', env: { ...process.env, GIT_AUTHOR_DATE: time, GIT_COMMITTER_DATE: time },
});
const T = (h: number): string => `2026-12-20T${String(h).padStart(2, '0')}:00:00.000Z`;
class Repo {
  constructor(readonly path: string) { gitAt(path, T(0), 'init', '-q', '-b', 'main'); this.commit(T(0), 'm0'); }
  commit(time: string, name: string): string { writeFileSync(join(this.path, `${name}.txt`), name); gitAt(this.path, time, 'add', `${name}.txt`); gitAt(this.path, time, 'commit', '-q', '-m', name); return this.head(); }
  head(ref = 'HEAD'): string { return gitAt(this.path, T(0), 'rev-parse', ref).trim(); }
  branch(name: string, from = 'main'): void { gitAt(this.path, T(0), 'checkout', '-q', '-b', name, from); }
  on(name: string): void { gitAt(this.path, T(0), 'checkout', '-q', name); }
  merge(time: string, name: string): string { gitAt(this.path, time, 'merge', '-q', '--no-ff', '-m', `merge ${name}`, name); return this.head(); }
  ff(name: string): void { gitAt(this.path, T(0), 'merge', '-q', '--ff-only', name); }
}
const URL1 = 'https://github.com/acme/kg/pull/1';
/** A merged-candidate bead whose change holds the commit `head`. */
const change = (w: World, p: string, ref: string, head: string): void => { w.bead(p, ref); w.packet(p, { bead: ref, url: URL1, head }); };

/** E-2 with a real branch: a hand-over the branch no longer matches, then a second hand-over. */
async function readerHandOvers(): Promise<void> {
  console.error('board-days E-2: stale and repeated hand-overs');
  const w = world();
  const p = w.project('alpha'); const r = new Repo(p);
  r.branch('s'); const handed = r.commit(T(1), 's1'); r.commit(T(2), 's2'); r.on('main');
  const o = { bead: 's-1', url: URL1, branch: 's', head: handed, ticks: { 'T-1': '2026-12-09T09:00:00.000Z' }, ready_at: '2026-12-16T03:00:00.000Z' };
  w.bead(p, 's-1'); w.packet(p, o);
  const stale = await read(w);
  eq([bead(stale, 's-1')?.stage, mv(stale, 's-1')], ['building', moved('started', '2026-12-09T09:00:00.000Z')], 'board-days E-2: the branch moved on after the hand-over: Building with the first start');
  // ready again: the export records the branch tip and a later time
  w.packet(p, { ...o, head: r.head('s'), ready_at: '2026-12-18T05:00:00.000Z', ready_diff: diffHash(p, 'origin', 'main', { head: 's' }).hash });
  const again = await read(w);
  eq([bead(again, 's-1')?.stage, mv(again, 's-1')], ['change_open', moved('ready', '2026-12-18T05:00:00.000Z')], 'board-days E-2: handed over again: the new hand-over\'s time');
}

/** E-16, E-18: stacked and folded changes; E-17: a packet that `kg change abandon` dropped. */
async function readerStacked(): Promise<void> {
  console.error('board-days E-16, E-17, E-18: stacked, dropped, folded');
  const w = world();
  // E-16: B goes on from the last commit of A, only B is merged (the contrast, a merge of A into another branch, is E-5 below)
  const p1 = w.project('stacked'); const r1 = new Repo(p1);
  r1.branch('a'); const a1 = r1.commit(T(1), 'a1'); r1.branch('b', 'a'); const b1 = r1.commit(T(2), 'b1'); r1.on('main'); r1.merge(T(3), 'b');
  change(w, p1, 's-a', a1); change(w, p1, 's-b', b1);
  // E-18: A is merged into B, then the target is fast-forwarded to B
  const p2 = w.project('folded'); const r2 = new Repo(p2);
  r2.branch('a'); const fa = r2.commit(T(1), 'a1'); r2.on('main'); r2.branch('b'); r2.commit(T(2), 'b1'); r2.merge(T(4), 'a'); r2.on('main'); r2.ff('b');
  change(w, p2, 'f-a', fa);
  // E-17: no packet folder; step beads all dropped, or none
  const p3 = w.project('dropped');
  w.bead(p3, 'd-steps', { created: '2026-12-03T04:00:00.000Z' });
  w.step(p3, 'd-steps', 'T-1', { dropped: true, created: '2026-12-07T10:00:00.000Z' }); w.step(p3, 'd-steps', 'T-2', { dropped: true, created: '2026-12-08T10:00:00.000Z' });
  w.bead(p3, 'd-none', { created: '2026-12-03T04:00:00.000Z' });
  const d = await read(w);
  const got = (ref: string): unknown => [bead(d, ref)?.stage, mv(d, ref)];
  eq([got('s-a'), got('s-b')], [['merged', moved('merged', T(3))], ['merged', moved('merged', T(3))]], 'board-days E-16: stacked changes: both get the time of the upper change\'s merge');
  eq(got('f-a'), ['merged', moved('merged', T(4))], 'board-days E-18: folded in, then fast-forwarded: the time of the folding');
  eq(got('d-steps'), ['planned', moved('planned', '2026-12-07T10:00:00.000Z')], 'board-days E-17: a dropped packet with task entries stays in Planned');
  eq(got('d-none'), ['open', moved('created', '2026-12-03T04:00:00.000Z')], 'board-days E-17: a dropped packet with no task entry is in To do');
}

async function readerMerges(): Promise<void> {
  console.error('board-days R-2: merge times from git');
  const w = world();
  // E-5: two merges one after the other; a commit merged into another branch first
  const p1 = w.project('merges'); const r1 = new Repo(p1);
  r1.branch('a'); r1.commit(T(1), 'a1'); r1.commit(T(2), 'a2'); const a3 = r1.commit(T(3), 'a3'); r1.on('main');
  r1.branch('b'); const b1 = r1.commit(T(4), 'b1'); r1.commit(T(5), 'b2'); r1.on('main');
  r1.merge(T(6), 'a'); r1.merge(T(7), 'b');
  r1.branch('c'); const c1 = r1.commit(T(8), 'c1'); r1.on('main');
  r1.branch('d'); const d1 = r1.commit(T(9), 'd1'); r1.merge(T(10), 'c'); r1.on('main');
  r1.merge(T(11), 'd');
  change(w, p1, 'm-a', a3); change(w, p1, 'm-b', b1); change(w, p1, 'm-c', c1); change(w, p1, 'm-d', d1);
  // E-5: main fast-forwarded to a branch that had merged main
  const p2 = w.project('hidden'); const r2 = new Repo(p2);
  r2.branch('e'); const e1 = r2.commit(T(1), 'e1'); r2.on('main'); r2.merge(T(2), 'e');
  r2.branch('f', 'main~1'); r2.commit(T(3), 'f1'); r2.merge(T(4), 'main'); r2.on('main'); r2.ff('f');
  change(w, p2, 'h-e', e1);
  // E-5: the accepted shape
  const p3 = w.project('accepted'); const r3 = new Repo(p3);
  r3.branch('h'); const h1 = r3.commit(T(1), 'h1'); r3.on('main'); r3.ff('h');
  r3.branch('i', 'main~1'); r3.commit(T(2), 'i1'); r3.merge(T(3), 'main'); r3.on('main'); r3.ff('i');
  change(w, p3, 'x-h', h1);
  // E-6: a fast-forward, and a merge only in the local target
  const p4 = w.project('ff'); const r4 = new Repo(p4);
  r4.branch('k'); const k1 = r4.commit(T(1), 'k1'); r4.on('main'); r4.ff('k');
  change(w, p4, 'f-k', k1);
  const p5 = w.project('local'); const r5 = new Repo(p5);
  gitAt(p5, T(0), 'update-ref', 'refs/remotes/origin/main', r5.head());
  r5.branch('l'); const l1 = r5.commit(T(1), 'l1'); r5.on('main'); r5.merge(T(2), 'l');
  change(w, p5, 'l-l', l1);
  const d = await read(w);
  const at_ = (ref: string): unknown => [bead(d, ref)?.stage, mv(d, ref)];
  eq(at_('m-a'), ['merged', moved('merged', T(6))], 'board-days E-5: a branch of three commits: its merge commit\'s time');
  eq(at_('m-b'), ['merged', moved('merged', T(7))], 'board-days E-5: commits added after the hand-over head: the same merge commit');
  eq(at_('m-c'), ['merged', moved('unknown')], 'board-days E-5: merged first into another branch: unknown');
  eq(at_('m-d'), ['merged', moved('merged', T(11))], 'board-days E-5: the branch that took another in: its own merge');
  eq(at_('h-e'), ['merged', moved('unknown')], 'board-days E-5: main fast-forwarded to a branch that had merged main: unknown, not the branch\'s merge');
  eq(at_('x-h'), ['merged', moved('merged', T(3))], 'board-days E-5: the accepted shape: the time of the branch\'s merge');
  eq(at_('f-k'), ['merged', moved('last_commit', T(1))], 'board-days E-6: a fast-forward: last commit');
  eq(at_('l-l'), ['merged', moved('merged', T(2))], 'board-days E-6: a merge only in the local target is found there');

  console.error('board-days R-2: git calls');
  const log = join(w.home, 'calls.log');
  const wrapper = join(w.home, 'logging-git.sh');
  writeExe(wrapper, `#!/bin/bash\necho "$*" >> "${log}"\ncase " $* " in *" --timestamp "*) if [ -n "$KB_STUCK" ]; then sleep 60; fi;; esac\nexec "${REAL_GIT}" "$@"\n`);
  const run = async (paths: string[], gitTimeoutMs?: number): Promise<{ data: BoardData; calls: string[] }> => {
    writeFileSync(join(w.home, '.knowledge-graph', 'registry.json'), JSON.stringify({ version: 1, projects: Object.fromEntries(paths.map(x => [x, w.projects[x]])) }));
    writeFileSync(log, '');
    const data = await read(w, gitTimeoutMs);
    return { data, calls: readFileSync(log, 'utf-8').split('\n').filter(l => l.includes('--timestamp')) };
  };
  const p6 = w.project('nomerge'); const r6 = new Repo(p6);
  r6.branch('n'); const n1 = r6.commit(T(1), 'n1'); r6.on('main');
  change(w, p6, 'n-n', n1);
  process.env.KG_GIT = wrapper;
  try {
    eq((await run([p6])).calls.length, 0, 'board-days R-2: a project with no merged bead makes no time call');
    const one = await run([p1]);
    eq(one.calls.length, 1, 'board-days R-2: one time call for one target with several merged beads');
    assert(/rev-list --parents --timestamp --max-count=5000 /.test(one.calls[0] ?? ''), 'board-days R-2: the call is rev-list --parents --timestamp --max-count=5000', one.calls[0]);
    process.env.KB_STUCK = '1';
    const stuck = await run([p4], 10_000);
    eq([bead(stuck.data, 'f-k')?.stage, mv(stuck.data, 'f-k')], ['merged', moved('unknown')], 'board-days E-6: the budget runs out in the time call: still Merged, time unknown');
  } finally { delete process.env.KG_GIT; delete process.env.KB_STUCK; }
}

/** E-6: more commits than the time call lists (5,000), the bead's commit the oldest, and a branch from it merged last. */
async function readerCutList(): Promise<void> {
  console.error('board-days E-6: a commit outside the listed history');
  const w = world();
  const p = w.project('long');
  gitAt(p, T(0), 'init', '-q', '-b', 'main');
  const N = 5100;
  const start = Date.parse('2026-02-01T00:00:00.000Z') / 1000;
  const commit = (ref: string, mark: number, time: number, from: number[]): string =>
    `commit ${ref}\nmark :${mark}\ncommitter t <t@t> ${time} +0000\ndata 2\nc\n${from.map((m, i) => `${i ? 'merge' : 'from'} :${m}\n`).join('')}\n`;
  let stream = commit('refs/heads/main', 1, Date.parse('2026-01-01T00:00:00.000Z') / 1000, []);
  for (let i = 2; i <= N; i++) stream += commit('refs/heads/main', i, start + i, [i - 1]);
  stream += commit('refs/heads/side', N + 1, start + N + 1, [1]);
  stream += commit('refs/heads/main', N + 2, start + N + 2, [N, N + 1]);
  execFileSync(REAL_GIT, ['fast-import', '--quiet'], { cwd: p, input: stream });
  const x = gitAt(p, T(0), 'rev-list', '--max-parents=0', 'main').trim();
  eq(Number(gitAt(p, T(0), 'rev-list', '--count', 'main').trim()), N + 2, 'board-days E-6: set-up: the history holds more than 5,000 commits');
  change(w, p, 'z-cut', x);
  const d = await read(w);
  eq([bead(d, 'z-cut')?.stage, mv(d, 'z-cut')], ['merged', moved('unknown')], 'board-days E-6: a merged commit that is not listed: unknown, not the time of the later branch\'s merge');
}

// ---- page ----
/* eslint-disable @typescript-eslint/no-explicit-any */
type Fn = (...a: any[]) => any;
const html = readFileSync(join(REPO, 'src', 'board', 'board.html'), 'utf-8');
const P = ((): { renderBoard: Fn; dayOf?: Fn } => {
  const ctx = vm.createContext({ console });
  vm.runInContext([...html.matchAll(/<script>([\s\S]*?)<\/script>/g)][0][1], ctx);
  return ctx as any;
})();
const dayOf = (m: unknown): unknown => (P.dayOf ? P.dayOf(m) : undefined);

const card = (ref: string, stage: string, m: unknown, o: Record<string, unknown> = {}): any => ({
  project: 'alpha', folder: '/w/alpha', color: 2, ref, title: `T ${ref}`, priority: 'p2', stage, k: null, n: null, blocked: false, marked_blocked: false, blocked_by: [],
  packet: null, steps: [], verdicts: { epic: 'none', output: 'none' }, change: null, urgent: false, review_state: null, merge_unknown: false, not_in_sync: false, closed_by: null,
  last_activity: null, moved: m, parts: null, part_list: [], parents: [], links: [], files: [], packet_notes: [], review_links: true, ...o,
});
const page = (beads: any[], generated = '2026-12-25T05:00:00.000Z', ui: Record<string, unknown> = {}): string => P.renderBoard({
  generated_at: generated, projects: [{ name: 'alpha', folder: '/w/alpha', id: 'a', color: 2, git_timed_out: false }], beads, waiting: [], older_questions: [], faults: [], missing: [],
}, { selected: null, project: null, olderOpen: false, doneOlderOpen: false, unreachable: false, ...ui });
const column = (h: string, stage: string): string => new RegExp(`<section class="col" data-stage="${stage}">[\\s\\S]*?</section>`).exec(h)?.[0] ?? '';
/** The column as a list: `#<day> <count>` for a heading, the ref for a card. */
const flow = (h: string, stage: string): string[] => [...column(h, stage).matchAll(/<h3 class="day"><span>([^<]*)<\/span><span class="count">(\d+)<\/span><\/h3>|<article class="card[^"]*"[^>]*data-ref="([^"]+)"/g)].map(m => (m[3] ?? `#${m[1]} ${m[2]}`));
const line = (h: string, ref: string): [string, string] => {
  const c = new RegExp(`<article class="card[^"]*"[^>]*data-ref="${ref}"[\\s\\S]*?</article>`).exec(h)?.[0] ?? '';
  const m = /<span class="when" title="([^"]*)">([^<]*)<\/span>/.exec(c);
  return [m?.[2] ?? '', m?.[1] ?? ''];
};
const m = (kind: string, time: string | null = null, day: string | null = null): any => ({ kind, at: time, day });

function pageChecks(): void {
  console.error('board-days R-5: the card line');
  process.env.TZ = 'Asia/Ho_Chi_Minh';
  const kinds: [string, string, string, string][] = [
    ['created', 'created', 'created 2026-12-25 08:41', 'When the bead was created.'],
    ['planned', 'planned', 'planned 2026-12-25 08:41', 'When its packet was opened, or its first task entry was made.'],
    ['started', 'building', 'started 2026-12-25 08:41', 'The first sign of work that is on record.'],
    ['started_saved', 'building', 'started 2026-12-25 08:41', 'The last save of its first finished task entry. A later edit of that entry can make it too late.'],
    ['ready', 'change_open', 'ready 2026-12-25 08:41', 'When the change was handed over or its address was recorded, whichever came last.'],
    ['merged', 'merged', 'merged 2026-12-25 08:41', 'The merge that took the change in, as git shows it. The change can have reached the main code at another time.'],
    ['last_commit', 'merged', 'last commit 2026-12-25 08:41', 'The change was added without a merge of its own: the time of its last commit.'],
    ['closed', 'closed', 'closed 2026-12-25 08:41', 'When the bead was closed.'],
    ['closed_saved', 'closed', 'closed 2026-12-25 08:41', 'The last save on the day the bead was closed. The exact time was not recorded, and an edit later that day can make it too late.'],
    ['changed', 'closed', 'last changed 2026-12-25 08:41', 'The last save of the bead. The time of closing was not recorded.'],
  ];
  const h = page(kinds.map(([kind, stage], i) => card(`k-${i}`, stage, m(kind, '2026-12-25T01:41:00.000Z'))));
  kinds.forEach(([kind, , text, title], i) => eq(line(h, `k-${i}`), [text, title], `board-days R-5: kind ${kind}: the line and its title`));
  const cd = page([card('d-1', 'closed', m('closed_day', null, '2026-12-22'))]);
  eq(line(cd, 'd-1'), ['closed 2026-12-22, time not recorded', 'The day of the closing line, in universal time.'], 'board-days R-5: a closing day only');
  const unknown = page([card('u-1', 'open', m('unknown')), card('u-2', 'open', undefined), card('u-3', 'open', m('odd', '2026-12-25T01:00:00.000Z')), card('u-4', 'open', m('closed_day', null, '"><img>')), card('u-5', 'open', m('created', 'bad'))]);
  for (const ref of ['u-1', 'u-2', 'u-3', 'u-4', 'u-5']) eq(line(unknown, ref), ['time not known', 'No readable time is on record.'], `board-days E-11: ${ref}: time not known`);
  assert(!unknown.includes('<img>'), 'board-days R-5: a day that is not a date is not drawn');
  eq(flow(unknown, 'open'), ['#No date 5', 'u-1', 'u-2', 'u-3', 'u-4', 'u-5'], 'board-days E-11: cards with no time stand under No date');
  assert(/<span class="when"[^>]*>[^<]*<\/span><\/button>/.test(h), 'board-days R-5: the line is the last line inside the card\'s button');
  const saved = page([card('e9', 'closed', m('closed_saved', '2026-12-24T20:00:00.000Z'))]);
  eq([line(saved, 'e9')[0], flow(saved, 'closed')], ['closed 2026-12-25 03:00', ['#2026-12-25 1', 'e9']], 'board-days E-9: the card and its heading use the local day');

  console.error('board-days E-10: zones');
  const near = m('created', '2026-12-24T23:30:00.000Z');
  process.env.TZ = 'Asia/Ho_Chi_Minh';
  eq(dayOf(near), '2026-12-25', 'board-days E-10: near midnight in Vietnam');
  process.env.TZ = 'America/New_York';
  eq(dayOf(near), '2026-12-24', 'board-days E-10: the same time in New York');
  const clock = page([card('s-1', 'open', m('created', '2026-11-01T05:30:00.000Z')), card('s-2', 'open', m('created', '2026-11-01T06:30:00.000Z')), card('s-3', 'open', m('created', '2026-11-01T23:00:00.000Z'))], '2026-11-02T05:00:00.000Z');
  eq(flow(clock, 'open'), ['#2026-11-01 3', 's-3', 's-2', 's-1'], 'board-days E-10: the day of a clock change gives one group, newest first');

  process.env.TZ = 'Asia/Ho_Chi_Minh';
  console.error('board-days R-6: groups and order');
  const order = page([
    card('a-old', 'open', m('created', '2026-12-23T03:00:00.000Z'), { priority: 'p0' }),
    card('b-2', 'open', m('created', '2026-12-25T02:00:00.000Z'), { priority: 'p2' }),
    card('a-9', 'open', m('created', '2026-12-25T02:00:00.000Z'), { priority: 'p0' }),
    card('a-10', 'open', m('created', '2026-12-25T02:00:00.000Z'), { priority: 'p0' }),
    card('c-new', 'open', m('created', '2026-12-25T03:00:00.000Z'), { priority: 'p3' }),
    card('z-nodate', 'open', m('unknown'), { priority: 'p0' }),
    card('y-nodate', 'open', m('unknown'), { priority: 'p2' }),
  ]);
  eq(flow(order, 'open'), ['#2026-12-25 4', 'c-new', 'a-9', 'a-10', 'b-2', '#2026-12-23 1', 'a-old', '#No date 2', 'z-nodate', 'y-nodate'], 'board-days E-12: newest day first; newest card first; same time: priority then ref; No date last');
  const days = page([card('t', 'closed', m('closed_saved', '2026-12-22T03:00:00.000Z')), card('d', 'closed', m('closed_day', null, '2026-12-22'), { priority: 'p0' })]);
  eq(flow(days, 'closed'), ['#2026-12-22 2', 't', 'd'], 'board-days E-12: a card with a day and no time stands after the timed cards of its day');
  eq(flow(page([card('one', 'planned', m('planned', '2026-12-25T01:00:00.000Z'))]), 'planned'), ['#2026-12-25 1', 'one'], 'board-days E-14: a column with one card');
  const empty = column(page([card('one', 'planned', m('planned', '2026-12-25T01:00:00.000Z'))]), 'open');
  assert(empty.includes('class="well"') && !empty.includes('class="day"'), 'board-days E-14: an empty column keeps its empty box and has no heading');
  const odd = page([card('w-1', 'weird', m('started', '2026-12-24T03:00:00.000Z'))]);
  eq(flow(odd, 'unknown'), ['#2026-12-24 1', 'w-1'], 'board-days E-15: a card of the Unknown stage column stands under its day');
  assert(/<span>To do<\/span><span class="count">7</.test(order), 'board-days R-6: the column head counts all its cards');

  console.error('board-days R-7: Done');
  // today is 2026-12-25 in Vietnam: the window starts at 2026-12-19 00:00 local = 2026-12-18T17:00Z
  const edge = [card('in', 'closed', m('closed', '2026-12-18T17:01:00.000Z')), card('out', 'closed', m('closed', '2026-12-18T16:59:00.000Z')), card('future', 'closed', m('closed', '2026-12-27T01:00:00.000Z')), card('nodate', 'closed', m('unknown'))];
  eq(flow(page(edge), 'closed'), ['#2026-12-27 1', 'future', '#2026-12-19 1', 'in'], 'board-days E-13: six days before today is shown, the day before is folded, a later day is shown');
  eq(flow(page(edge, undefined, { doneOlderOpen: true }), 'closed'), ['#2026-12-27 1', 'future', '#2026-12-19 1', 'in', '#2026-12-18 1', 'out', '#No date 1', 'nodate'], 'board-days E-13: opened, the older ones are grouped the same way, No date last');
  // E-14: 42 cards over nine days: 6 days of 5 and 3 of 4
  const many: any[] = [];
  [5, 5, 5, 5, 5, 5, 4, 4, 4].forEach((n, i) => { for (let j = 0; j < n; j++) many.push(card(`n${i}-${j}`, 'closed', m('closed', `2026-12-${25 - i}T0${j}:00:00.000Z`))); });
  const big = page(many);
  assert(/Done<\/span><span class="count">42</.test(big) && />8 older</.test(big) && flow(big, 'closed').filter(x => x.startsWith('#')).length === 7, 'board-days E-14: 42 cards in Done: seven days shown, "8 older"');
  const bigOpen = flow(page(many, undefined, { doneOlderOpen: true }), 'closed').filter(x => x.startsWith('#'));
  eq([bigOpen.length, new Set(bigOpen.map(x => x.split(' ')[0])).size], [9, 9], 'board-days R-7: no day has a heading in both parts');

  console.error('board-days R-8: stable');
  eq(page(many) === page(many), true, 'board-days R-8: the same data drawn twice gives the same markup');
}

async function main(): Promise<void> {
  await readerTimes();
  await readerParents();
  await readerClosed();
  await readerHandOvers();
  await readerStacked();
  await readerMerges();
  await readerCutList();
  pageChecks();
}

main().catch(e => { console.error(e); failed++; }).finally(() => {
  for (const w of worlds) rmSync(w.home, { recursive: true, force: true });
  console.error(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
});
