#!/usr/bin/env npx tsx
/**
 * kg board reader (Epic knowle-79m9b55, packet kg-board, T-1.2): `readBoard` turns the machine's project list into the
 * board's data, read only. Fixtures are real folders in a temp folder: a fake HOME with `.knowledge-graph/registry.json`,
 * KG projects with `sync/chunks`, `sync/edges`, `state/pr/<id>/packet.json` + OUTPUT.md, `state/reviews`, and real git
 * repositories where a case needs a remote or committed templates. The merge state itself is tested in board-git-test.ts.
 * Usage: npx tsx scripts/board-reader-test.ts
 */
import fs, { mkdtempSync, mkdirSync, rmSync, writeFileSync, realpathSync, readFileSync, readdirSync, cpSync, symlinkSync, utimesSync, renameSync } from 'fs';
import { syncBuiltinESMExports } from 'module';
import { join, dirname } from 'path';
import { tmpdir } from 'os';
import { fileURLToPath } from 'url';
import { randomUUID } from 'crypto';
import { execFileSync } from 'child_process';
import { readBoard, BOARD_ACTIVE_DAYS, ageText, chooseSet, type BoardData, type BoardBead } from '../src/board/reader.js';
import { classifyFolder } from '../src/project-missing.js';
import { writeExe } from './fixtures/exe.js';
import { activeTemplateSet, fileDeclaring, rolesHash, shippedTemplatesDir } from '../src/pr/templates.js';
import { splitBeadContent } from '../src/pr/bead.js';
import { epicText } from '../src/pr/render.js';
import { approvalCheck } from '../src/approvals/check.js';
import { epicSubject, outputSubject } from '../src/approvals/subject.js';
import { PR_DEFAULTS } from '../src/pr/config.js';
import { writeRecord, textHash, epicKeyOfText, type ReviewRecord, type ReviewKind, type ReviewStatus } from '../src/pr/agent-review.js';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
// Every check below is about what the board shows, so git gets no budget (the test-only switch, src/board/reader.ts): a loaded
// machine cannot turn a Merge-in row into "git timed out". The one case about the budget itself sets `gitTimeoutMs` (E-8b).
process.env.KG_PUSH_NO_DEADLINE = '1';
let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const eq = (a: unknown, b: unknown, name: string): void => assert(JSON.stringify(a) === JSON.stringify(b), name, `got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);

const NOW = new Date('2026-12-16T12:00:00.000Z');
const ago = (ms: number): string => new Date(NOW.getTime() - ms).toISOString();
const MIN = 60_000; const HOUR = 60 * MIN; const DAY = 24 * HOUR;

interface PacketOpts {
  bead: string; title?: string; updated_at?: string | null; url?: string; opened_at?: string; branch?: string; target?: string;
  urgent?: boolean; handed_at?: string; handed_packet?: string; handed_diff?: string;
  review?: { packet_hash: string; diff_hash: string } | null; output?: string; raw?: string; abandoned?: boolean;
  ticks?: Record<string, { at: string }>;
  /** A ready hand-over (`handed_over.ready.at`): with an address it makes the change open (Epic knowle-g6sa315). */
  ready_at?: string; ready_diff?: string; head?: string; draft?: boolean;
}
interface BeadOpts {
  title?: string; desc?: string; status?: string; prio?: string; blocked_by?: string[]; tags?: string[]; lifecycle?: string;
  updated?: string; version?: number; id?: string; links?: string[];
}

class World {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'kg-board-reader-')));
  projects: Record<string, { name: string; path: string; id: string }> = {};
  rawRegistry: string | null = null;
  constructor() { mkdirSync(join(this.home, '.knowledge-graph'), { recursive: true }); }
  project(name: string, folder?: string): string {
    const path = folder ?? join(this.home, 'work', name);
    mkdirSync(join(path, '.knowledge-graph', 'sync', 'chunks'), { recursive: true });
    mkdirSync(join(path, '.knowledge-graph', 'sync', 'edges'), { recursive: true });
    mkdirSync(join(path, '.knowledge-graph', 'state', 'pr'), { recursive: true });
    this.projects[path] = { name, path, id: randomUUID() };
    this.save();
    return path;
  }
  save(): void {
    const body = this.rawRegistry ?? JSON.stringify({ version: 1, projects: this.projects });
    writeFileSync(join(this.home, '.knowledge-graph', 'registry.json'), body);
  }
  kg(p: string): string { return join(p, '.knowledge-graph'); }
  /** Make the project folder a real git repository whose `origin` is `url`. */
  remote(p: string, url: string): void {
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: p, stdio: 'ignore' });
    execFileSync('git', ['remote', 'add', 'origin', url], { cwd: p, stdio: 'ignore' });
  }
  private put(p: string, sub: string, name: string, body: unknown): void { writeFileSync(join(this.kg(p), 'sync', sub, `${name}.json`), typeof body === 'string' ? body : JSON.stringify(body)); }
  bead(p: string, ref: string, o: BeadOpts = {}): string {
    const id = o.id ?? randomUUID();
    const title = o.title ?? `Title of ${ref}`;
    this.put(p, 'chunks', id, {
      sync_id: id, category: 'issue', issue_ref: ref, issue_status: o.status ?? 'open', issue_priority: o.prio ?? 'p2',
      blocked_by: o.blocked_by ?? [], summary: title, content: `${title}\n\n${o.desc ?? `Body of ${ref}`}`, tags: o.tags ?? [],
      lifecycle: o.lifecycle ?? 'active', created_at: ago(9 * DAY), updated_at: o.updated ?? ago(DAY), version: o.version ?? 1,
      bead_links: o.links ?? [],
    });
    return id;
  }
  step(p: string, bead: string, t: string, o: { closed?: boolean; dropped?: boolean; summary?: string; updated?: string; packet?: string } = {}): void {
    const ref = `${bead}/${o.packet ?? `pk-${bead}`}/${t}`;
    const id = randomUUID();
    this.put(p, 'chunks', id, {
      sync_id: id, category: 'issue', issue_ref: ref, issue_status: o.closed ? 'closed' : 'open', issue_priority: 'p2', blocked_by: [],
      summary: o.summary ?? `${t} do the thing`, content: o.summary ?? `${t} do the thing`,
      tags: ['pr-step', ...(o.dropped ? ['pr-step-dropped'] : [])], lifecycle: 'active', created_at: ago(8 * DAY), updated_at: o.updated ?? ago(DAY), version: 1,
    });
  }
  question(p: string, summary: string, o: { created?: string | null; lifecycle?: string; tags?: string[]; id?: string } = {}): string {
    const id = o.id ?? randomUUID();
    this.put(p, 'chunks', id, {
      sync_id: id, category: 'question', summary, content: summary, tags: o.tags ?? [], lifecycle: o.lifecycle ?? 'active', issue_ref: '',
      ...(o.created === null ? {} : { created_at: o.created ?? ago(DAY) }), updated_at: ago(DAY), version: 1,
    });
    return id;
  }
  edge(p: string, from: string, to: string, relation: string): void {
    this.put(p, 'edges', randomUUID().slice(0, 16), { from_sync_id: from, to_sync_id: to, relation, created_at: ago(DAY) });
  }
  packet(p: string, id: string, o: PacketOpts): string {
    const dir = join(this.kg(p), 'state', o.abandoned ? 'pr-abandoned' : 'pr', id);
    mkdirSync(dir, { recursive: true });
    if (o.raw !== undefined) writeFileSync(join(dir, 'packet.json'), o.raw);
    else {
      const body: Record<string, unknown> = {
        schema: 'kg-pr-packet/1', id, title: o.title ?? `Packet ${id}`, mode: 'full', branch: o.branch ?? `feat/${id}`, target: o.target ?? 'main',
        bead: { ref: o.bead, version: 1, content_sha256: 'x' }, change: { url: o.url ?? '', opened_at: o.opened_at ?? (o.url ? ago(2 * DAY) : '') },
        handed_over: { at: o.handed_at ?? '', diff_hash: o.handed_diff ?? '', packet_hash: o.handed_packet ?? '', ...(o.head !== undefined ? { head: o.head } : {}), draft: o.draft ?? false, ready: { at: o.ready_at ?? '', diff_hash: o.ready_diff ?? '', packet_hash: '' } },
        created_at: ago(5 * DAY),
      };
      if (o.updated_at !== null) body.updated_at = o.updated_at ?? ago(DAY);
      if (o.ticks) body.ticks = o.ticks;
      if (o.urgent) body.urgent = { words: 'urgent', at: ago(3 * DAY), sha256: 'y' };
      if (o.review) body.review = { words: 'ok', at: ago(HOUR), sha256: 'z', ...o.review };
      writeFileSync(join(dir, 'packet.json'), JSON.stringify(body));
    }
    writeFileSync(join(dir, 'OUTPUT.md'), o.output ?? `# Output\nbody of ${id}\n`);
    return dir;
  }
  /** One approval record file under `state/approvals/` (board-approvals-ui, E-1); `raw` writes the text as is. */
  approval(p: string, id: string, o: { kind?: string; work?: string; bead?: string; packet?: string; status?: string; asked_at?: string; text?: string; url?: string; raw?: string; hash?: string; reason?: string } = {}): void {
    const dir = join(this.kg(p), 'state', 'approvals');
    mkdirSync(dir, { recursive: true });
    const body = o.raw ?? JSON.stringify({
      schema: 'kg-approval/1', id, kind: o.kind ?? 'handover', work: o.work ?? o.packet ?? '', subject: { hash: o.hash ?? 'sha256:x', ...(o.text !== undefined ? { text: o.text } : {}), ...(o.url ? { url: o.url } : {}) },
      bead: o.bead ?? '', packet: o.packet ?? '', asked_by: 's', asked_at: o.asked_at ?? ago(HOUR), status: o.status ?? 'pending', reason: o.reason ?? '', via: '', answered_at: '', replaced_by: '',
    });
    writeFileSync(join(dir, o.raw !== undefined ? id : `${id}.json`), body);
  }
  cleanup(): void { rmSync(this.home, { recursive: true, force: true }); }
}

const worlds: World[] = [];
const world = (): World => { const w = new World(); worlds.push(w); return w; };
async function read(w: World): Promise<BoardData> {
  return readBoard({ home: w.home, now: NOW });
}
const bead = (d: BoardData, ref: string, folder?: string): BoardBead => {
  const b = d.beads.find(x => x.ref === ref && (!folder || x.folder === folder));
  if (!b) throw new Error(`bead ${ref} not in the board`);
  return b;
};
const git = (cwd: string, ...args: string[]): void => { execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { cwd, stdio: 'ignore' }); };

async function main(): Promise<void> {
  console.error('E-1 project list');
  {
    const w = world();
    const d = await read(w);
    eq([d.projects.length, d.beads.length, d.waiting.length, d.faults.length, (d.missing ?? []).length], [0, 0, 0, 0, 0], 'no registry.json: nothing, no fault');
    w.rawRegistry = '{oops'; w.save();
    const d2 = await read(w);
    assert(d2.faults.length === 1 && d2.faults[0].includes('registry.json') && /JSON|token|position|Expected/i.test(d2.faults[0]), 'broken registry.json: one fault naming the file and the parse error', d2.faults[0]);
    eq(d2.projects.length, 0, 'broken registry: no projects');
    w.rawRegistry = JSON.stringify({ version: 1, projects: [] }); w.save();
    const d3 = await read(w);
    assert(d3.faults.length === 1 && d3.faults[0].includes('registry.json'), '"projects" not an object: one fault');
    assert(typeof d3.generated_at === 'string' && d3.generated_at === NOW.toISOString(), 'generated_at is now');
  }

  console.error('E-2 missing and unreadable projects');
  {
    const w = world();
    const a = w.project('alpha'); w.bead(a, 'a-1');
    w.projects['/nonexistent/folder'] = { name: 'ghost', path: '/nonexistent/folder', id: 'g1' };
    const bare = join(w.home, 'work', 'bare'); mkdirSync(bare, { recursive: true });
    w.projects[bare] = { name: 'bare', path: bare, id: 'g2' };
    const locked = w.project('locked');
    w.save();
    // a project whose .knowledge-graph cannot be read for a reason other than "not there": a symbolic link that points at itself (ELOOP)
    rmSync(join(locked, '.knowledge-graph'), { recursive: true, force: true });
    symlinkSync('.knowledge-graph', join(locked, '.knowledge-graph'));
    const d = await read(w);
    eq((d.missing ?? []).map(m => `${m.name}:${m.kind}`).sort(), ['bare:not_found', 'ghost:not_found'], 'two projects missing, both not found (missing folder, no .knowledge-graph)');
    assert(d.faults.length === 1 && d.faults[0].startsWith('locked:'), 'unreadable project: one fault with its name', d.faults.join('|'));
    eq(d.beads.map(b => b.ref), ['a-1'], 'the other project is complete');
    assert(!d.projects.some(p => p.name === 'ghost' || p.name === 'bare'), 'left-out projects are not shown');
  }

  console.error('E-3 broken files');
  {
    const w = world();
    const p = w.project('alpha'); w.bead(p, 'a-1');
    writeFileSync(join(w.kg(p), 'sync', 'chunks', 'bad.json'), '{');
    writeFileSync(join(w.kg(p), 'sync', 'chunks', 'arr.json'), '[]');
    w.packet(p, 'weird', { bead: 'a-1', raw: '[]' });
    w.packet(p, 'broken', { bead: 'a-1', raw: '{' });
    const d = await read(w);
    eq([d.faults.length, d.beads.map(b => b.ref)], [0, ['a-1']], 'bad chunk and packets are skipped, the rest shows');
    eq(bead(d, 'a-1').packet, null, 'a packet.json holding [] is not a packet');
  }

  console.error('E-4 stages');
  {
    const w = world();
    const p = w.project('alpha');
    w.remote(p, 'git@github.com:acme/kg.git');
    w.bead(p, 'b-closed', { status: 'closed', desc: 'text\nClosed by Kiet on 2026-12-01\nmore' });
    w.packet(p, 'k-closed', { bead: 'b-closed', url: 'https://github.com/acme/kg/pull/1' });
    w.bead(p, 'b-change'); w.packet(p, 'k-change', { bead: 'b-change', url: 'https://github.com/acme/kg/pull/2', ready_at: ago(DAY) });
    w.bead(p, 'b-draft'); w.packet(p, 'k-draft', { bead: 'b-draft', url: 'https://github.com/acme/kg/pull/8', draft: true });
    w.bead(p, 'b-draft-work'); w.step(p, 'b-draft-work', 'T-1', { closed: true }); w.packet(p, 'k-draft-work', { bead: 'b-draft-work', url: 'https://github.com/acme/kg/pull/9' });
    w.bead(p, 'b-ready-noaddr'); w.packet(p, 'k-rna', { bead: 'b-ready-noaddr', ready_at: ago(DAY) });
    w.bead(p, 'b-ready-nobranch'); w.packet(p, 'k-rnb', { bead: 'b-ready-nobranch', url: 'https://github.com/acme/kg/pull/10', ready_at: ago(DAY), branch: 'feat/missing' });
    w.bead(p, 'b-prog'); for (const [t, c] of [['T-1', 1], ['T-2', 1], ['T-3', 1], ['T-4', 0], ['T-5', 0]] as const) w.step(p, 'b-prog', t, { closed: !!c });
    w.packet(p, 'k-prog', { bead: 'b-prog' });
    w.bead(p, 'b-dropped'); w.step(p, 'b-dropped', 'T-1', { closed: true, dropped: true }); w.step(p, 'b-dropped', 'T-2'); w.step(p, 'b-dropped', 'T-3');
    w.bead(p, 'b-steps-only'); w.step(p, 'b-steps-only', 'T-1');
    w.bead(p, 'b-steps-closed'); w.step(p, 'b-steps-closed', 'T-1', { closed: true }); w.step(p, 'b-steps-closed', 'T-2');
    w.bead(p, 'b-packet-only'); w.packet(p, 'k-po', { bead: 'b-packet-only' });
    w.bead(p, 'b-open');
    const d = await read(w);
    const st = (ref: string): string => `${bead(d, ref).stage}${bead(d, ref).k !== null ? ` ${bead(d, ref).k}/${bead(d, ref).n}` : ''}`;
    eq(st('b-closed'), 'closed', 'closed bead with a packet and an address is Closed');
    eq(st('b-change'), 'change_open', 'an address and a ready hand-over, no merge known: Change open');
    eq([st('b-draft'), bead(d, 'b-draft').change?.url], ['planned', 'https://github.com/acme/kg/pull/8'], 'R-4: an address and no ready hand-over (a draft export): Planned, the card keeps its change link');
    eq(st('b-draft-work'), 'building 1/1', 'R-4: an address, no ready hand-over, a sign of work: Building');
    eq(st('b-ready-noaddr'), 'planned', 'E-5: a ready hand-over without an address is not Change open');
    eq(st('b-ready-nobranch'), 'change_open', 'R-6: a ready hand-over whose branch is missing stays Change open');
    eq(st('b-prog'), 'building 3/5', '3 of 5 steps closed: Building 3/5');
    eq(st('b-dropped'), 'planned', 'only closed step is dropped: Planned, no k/n');
    eq(st('b-steps-only'), 'planned', 'step bead, no packet: Planned');
    eq(st('b-steps-closed'), 'building 1/2', 'step bead with one closed: Building');
    eq(st('b-packet-only'), 'planned', 'a packet and no steps: Planned');
    eq(st('b-open'), 'open', 'nothing: Open');
    assert(!d.beads.some(b => b.ref.includes('/')), 'step beads are never rows');
    assert(bead(d, 'b-closed').closed_by === 'Closed by Kiet on 2026-12-01', 'closed bead shows its "Closed by" line', String(bead(d, 'b-closed').closed_by));
  }

  console.error('E-5 blocked');
  {
    const w = world();
    const p = w.project('alpha');
    w.bead(p, 'dep-open'); w.bead(p, 'dep-closed', { status: 'closed' });
    w.bead(p, 'x-status', { status: 'blocked' });
    w.bead(p, 'x-open-dep', { blocked_by: ['dep-open'] });
    w.bead(p, 'x-closed-dep', { blocked_by: ['dep-closed'] });
    w.bead(p, 'x-step-ref', { blocked_by: ['dep-open/pk/T-1'] });
    w.bead(p, 'x-unknown', { blocked_by: ['nope-1'] });
    w.bead(p, 'x-closed-blocked', { status: 'closed', blocked_by: ['dep-open'] });
    const d = await read(w);
    const bl = (r: string): boolean => bead(d, r).blocked;
    eq([bl('x-status'), bl('x-open-dep'), bl('x-closed-dep'), bl('x-step-ref'), bl('x-unknown'), bl('x-closed-blocked')], [true, true, false, false, false, false], 'blocked rules');
    eq(bead(d, 'x-open-dep').blocked_by, [{ ref: 'dep-open', status: 'open' }], 'blocked-by beads come with their status');
  }

  console.error('E-6 packet choice');
  {
    const w = world();
    const p = w.project('alpha');
    w.bead(p, 'b-1');
    w.packet(p, 'old', { bead: 'b-1', updated_at: ago(3 * DAY), branch: 'feat/old' });
    w.packet(p, 'new', { bead: 'b-1', updated_at: ago(HOUR), branch: 'feat/new' });
    w.packet(p, 'newer-abandoned', { bead: 'b-1', updated_at: ago(MIN), branch: 'feat/abandoned', abandoned: true });
    w.bead(p, 'b-2');
    w.packet(p, 'b-pkt', { bead: 'b-2', updated_at: ago(HOUR), branch: 'feat/b' });
    w.packet(p, 'a-pkt', { bead: 'b-2', updated_at: ago(HOUR), branch: 'feat/a' });
    w.bead(p, 'b-3');
    w.packet(p, 'no-time', { bead: 'b-3', updated_at: null, branch: 'feat/none' });
    w.packet(p, 'with-time', { bead: 'b-3', updated_at: ago(30 * DAY), branch: 'feat/with' });
    const d = await read(w);
    eq(bead(d, 'b-1').packet?.branch, 'feat/new', 'later updated_at wins; an abandoned packet changes nothing');
    eq(bead(d, 'b-2').packet?.id, 'a-pkt', 'equal times: a-pkt over b-pkt');
    eq(bead(d, 'b-3').packet?.id, 'with-time', 'a packet with no updated_at loses');
  }

  console.error('E-7 urgent hand-over');
  {
    const w = world();
    const p = w.project('alpha');
    const H = { handed_packet: 'sha256:p1', handed_diff: 'sha256:d1' };
    const mk = (ref: string, o: Partial<PacketOpts>, b: BeadOpts = {}): void => { w.bead(p, ref, b); w.packet(p, `k-${ref}`, { bead: ref, ...o }); };
    mk('u-none', { urgent: true, handed_at: ago(2 * HOUR), ...H });
    mk('u-ok', { urgent: true, handed_at: ago(2 * HOUR), ...H, review: { packet_hash: 'sha256:p1', diff_hash: 'sha256:d1' } });
    mk('u-diff', { urgent: true, handed_at: ago(2 * HOUR), ...H, review: { packet_hash: 'sha256:p1', diff_hash: 'sha256:d2' } });
    mk('u-pkt', { urgent: true, handed_at: ago(2 * HOUR), ...H, review: { packet_hash: 'sha256:p2', diff_hash: 'sha256:d1' } });
    mk('u-closed', { urgent: true, handed_at: ago(2 * HOUR), ...H }, { status: 'closed' });
    mk('u-not-handed', { urgent: true });
    mk('n-handed', { handed_at: ago(2 * HOUR), ...H });
    const d = await read(w);
    const rows = (ref: string): number => d.waiting.filter(r => r.ref === ref && r.label === 'Review hand-over').length;
    eq(['u-none', 'u-ok', 'u-diff', 'u-pkt', 'u-closed', 'u-not-handed', 'n-handed'].map(rows), [1, 0, 1, 1, 0, 0, 0], 'review hand-over rows');
    const r = d.waiting.find(x => x.ref === 'u-none')!;
    eq([r.age, r.time, r.project], ['2h', ago(2 * HOUR), 'alpha'], 'row age comes from handed_over.at');
    eq([bead(d, 'u-none').review_state, bead(d, 'u-ok').review_state, bead(d, 'u-diff').review_state, bead(d, 'u-not-handed').review_state, bead(d, 'n-handed').review_state],
      ['waiting', 'reviewed', 'review covers an older hand-over', null, null], 'review state of the panel');
    eq([bead(d, 'u-none').urgent, bead(d, 'n-handed').urgent], [true, false], 'urgent mark');
  }

  console.error('E-8 other repository');
  {
    const w = world();
    const p = w.project('alpha');
    const q = w.project('norem');
    const mk = (pp: string, ref: string, url: string, b: BeadOpts = {}): void => { w.bead(pp, ref, b); w.packet(pp, `k-${ref}`, { bead: ref, url, ready_at: ago(DAY) }); };
    mk(p, 'own', 'https://github.com/acme/kg/pull/12');
    mk(p, 'other', 'https://github.com/other/app/pull/3');
    mk(p, 'gitlab', 'https://gitlab.com/grp/sub/app/-/merge_requests/166');
    mk(p, 'closed-other', 'https://github.com/other/app/pull/4', { status: 'closed' });
    mk(p, 'text', 'not a url');
    mk(q, 'no-remote', 'https://github.com/other/app/pull/5');
    w.remote(p, 'git@github.com:Acme/KG.git');
    const d = await read(w);
    const merge = d.waiting.filter(r => r.kind === 'merge').map(r => `${r.ref}:${r.label}`).sort();
    eq(merge, ['gitlab:Merge in grp/sub/app', 'other:Merge in other/app'], 'Merge-in rows only for another repository, not closed');
    assert(bead(d, 'other').stage === 'change_open' && bead(d, 'gitlab').stage === 'change_open', 'another repository is never Merged');
    eq(bead(d, 'text').change, { url: 'not a url', href: null }, 'an address that is not a link has no href');
    eq(bead(d, 'own').change?.href, 'https://github.com/acme/kg/pull/12', 'an https address has an href');
    const row = d.waiting.find(r => r.ref === 'other')!;
    eq([row.time, row.age], [ago(2 * DAY), '2d'], 'merge row time is change.opened_at');
  }

  console.error('E-8b git budget');
  {
    // The budget itself: a git that never answers (it sleeps 30 s) is cut at the caller's `gitTimeoutMs`, whatever the machine's speed.
    const w = world();
    const p = w.project('alpha');
    w.bead(p, 'hung'); w.packet(p, 'k-hung', { bead: 'hung', url: 'https://github.com/other/app/pull/9', ready_at: ago(DAY) });
    w.remote(p, 'git@github.com:acme/kg.git');
    const fake = join(w.home, 'fakegit'); mkdirSync(fake, { recursive: true });
    writeExe(join(fake, 'git'), '#!/bin/sh\n[ "$1" = --version ] && exit 0\nexec sleep 30\n'); // --version is the warm-up run of writeExe: it never reaches the sleep
    const before = process.env.KG_GIT;
    process.env.KG_GIT = join(fake, 'git');
    let d: BoardData;
    try { d = await readBoard({ home: w.home, now: NOW, gitTimeoutMs: 300 }); } finally { if (before === undefined) delete process.env.KG_GIT; else process.env.KG_GIT = before; }
    eq([d.projects[0].git_timed_out, bead(d, 'hung').merge_unknown, d.waiting.filter(r => r.kind === 'merge').length], [true, true, 0], 'a git that never answers: the project is marked, the merge state unknown, no Merge-in row');
    assert(d.faults.length === 1 && d.faults[0].startsWith('alpha: git timed out after 0.3 s;'), 'a git that never answers: exactly one fault, naming the project and the budget', JSON.stringify(d.faults));
  }

  console.error('E-12 questions');
  {
    const w = world();
    const p = w.project('alpha');
    const open = w.question(p, 'Which port?', { created: ago(3 * HOUR) });
    w.question(p, 'Refuted one', { lifecycle: 'refuted' });
    w.question(p, 'Archived one', { tags: ['archived'] });
    const old = w.question(p, 'Superseded one'); const nw = w.question(p, 'Newer one', { created: ago(HOUR) });
    w.edge(p, nw, old, 'supersedes');
    w.question(p, 'No time', { created: null });
    const d = await read(w);
    const answers = d.waiting.filter(r => r.kind === 'answer');
    eq(answers.map(r => r.title), ['No time', 'Which port?', 'Newer one'], 'open questions only; no-time first, then oldest first');
    eq([answers[0].time, answers[0].age, answers[1].age, answers[0].label], [null, null, '3h', 'Answer'], 'ages and label');
    assert(open.length > 0, 'fixture ok');
  }

  console.error('E-13 ages and order');
  {
    eq([30 * 1000, 59 * MIN, 90 * MIN, 23 * HOUR + 59 * MIN, 49 * HOUR, -3 * MIN].map(ms => ageText(ago(ms), NOW)),
      ['0m', '59m', '1h', '23h', '2d', '0m'], 'age text rounds down; the future reads 0m');
    eq([ageText('yesterday', NOW), ageText(null, NOW)], [null, null], 'a time that does not parse has no age');
    const w = world();
    const a = w.project('zeta'); const b = w.project('alpha');
    w.question(a, 'b question', { created: ago(HOUR) });
    w.question(b, 'b question', { created: ago(HOUR) });
    w.question(b, 'a question', { created: ago(HOUR) });
    w.question(a, 'oldest', { created: ago(2 * DAY) });
    w.question(a, 'bad time', { created: 'yesterday' });
    const d = await read(w);
    eq(d.waiting.map(r => `${r.project}/${r.title}`), ['zeta/bad time', 'zeta/oldest', 'alpha/a question', 'alpha/b question', 'zeta/b question'], 'order: no time, oldest, project, title');
  }

  console.error('E-14 verdicts');
  {
    const w = world();
    const own = w.project('own'); // project pr-templates, committed
    const shp = w.project('shipped');
    cpSync(shippedTemplatesDir(), join(own, '.knowledge-graph', 'pr-templates'), { recursive: true });
    git(own, 'init', '-q', '-b', 'main');
    git(own, 'add', '-f', '.knowledge-graph/pr-templates');
    git(own, 'commit', '-q', '-m', 'templates');
    const rec = (kg: string, kind: ReviewKind, text: string, status: ReviewStatus, o: { at?: string; key?: string } = {}): void => {
      writeRecord(kg, {
        schema: 'kg-review/1', kind, sha256: textHash(text), ...(o.key ? { epic_key: o.key } : {}), status, model_status: status, findings: [], text: '', error: status === 'error' ? { code: 'x', message: 'y' } : null,
        source: 't', runner: 'r', launcher: 'l', model: 'm', prompt_sha256: 'p', kg_version: '0', started_at: o.at ?? ago(HOUR), finished_at: o.at ?? ago(HOUR),
      } as unknown as ReviewRecord);
    };
    for (const [proj, label] of [[own, 'project'], [shp, 'shipped']] as const) {
      const active = activeTemplateSet(proj, undefined);
      assert(!!active.set && active.source === label, `${label}: activeTemplateSet gives the ${label} set`, active.k1.join('|'));
      const set = active.set!;
      const mine = chooseSet(proj);
      eq([mine?.dir, mine ? rolesHash(mine, mine.set.files) : null], [set.dir, rolesHash(set, set.set.files)], `${label}: the board chooses the same set (dir, rolesHash)`);
      const outFile = `${fileDeclaring(set, 'requirements')}.md`;
      const kg = w.kg(proj);
      const mk = (ref: string, epicStatus: ReviewStatus | null, outStatus: ReviewStatus | null, b: BeadOpts = {}, withPacket = true): void => {
        w.bead(proj, ref, b);
        const { title, description } = splitBeadContent(`${b.title ?? `Title of ${ref}`}\n\n${b.desc ?? `Body of ${ref}`}`);
        const et = epicText(set.roles[set.set.bead], title, description);
        if (epicStatus) rec(kg, 'epic', et, epicStatus);
        if (withPacket) {
          const outText = `# Output for ${ref}\n`;
          w.packet(proj, `k-${ref}`, { bead: ref, output: outText });
          if (outStatus) rec(kg, 'output', outText, outStatus);
        }
      };
      mk('v-pass', 'pass', 'pass'); mk('v-nr', 'needs_review', 'fail'); mk('v-err', 'error', 'error'); mk('v-none', null, null);
      mk('v-closed', 'pass', 'pass', { status: 'closed' }); mk('v-nopkt', 'pass', null, {}, false);
      // text edited after the review: record made for the old text
      w.bead(proj, 'v-edited', { desc: 'new body' });
      { const { title, description } = splitBeadContent('Title of v-edited\n\nold body'); rec(kg, 'epic', epicText(set.roles[set.set.bead], title, description), 'pass'); }
      // Epic knowle-n1z37og: the "# T" file's record is found by its Epic key; a newer fail with the same key counts over an older pass
      for (const ref of ['v-key', 'v-keyfail']) w.bead(proj, ref, {});
      const fileOf = (ref: string, head: string): string => `${head}Title of ${ref}\n\nBody of ${ref}`;
      const keyOf = (t: string): string | undefined => epicKeyOfText(t, set.roles[set.set.bead]);
      rec(kg, 'epic', fileOf('v-key', '# '), 'pass', { key: keyOf(fileOf('v-key', '# ')) });
      rec(kg, 'epic', fileOf('v-keyfail', '# '), 'pass', { key: keyOf(fileOf('v-keyfail', '# ')), at: ago(2 * HOUR) });
      rec(kg, 'epic', fileOf('v-keyfail', 'EPIC: '), 'fail', { key: keyOf(fileOf('v-keyfail', 'EPIC: ')), at: ago(HOUR) });
      w.packet(proj, 'k-v-edited', { bead: 'v-edited', output: '# edited output\n' }); rec(kg, 'output', '# original output\n', 'pass');
      // Epic knowle-g6sa315 D10: a reopened bead keeps its close note in the stored text; the review was made for the text without it
      w.bead(proj, 'v-reopen', { desc: 'Body of v-reopen\n\nClosed by Kiet on 2026-12-01: packet kg-x passed the complete lint' });
      { const { title, description } = splitBeadContent('Title of v-reopen\n\nBody of v-reopen'); rec(kg, 'epic', epicText(set.roles[set.set.bead], title, description), 'pass'); }
      // an author paragraph that only starts with "Closed by" is not a close note: it stays in the text the review hashes
      w.bead(proj, 'v-author', { desc: 'Body of v-author\n\nClosed by hand in the old flow' });
      { const { title, description } = splitBeadContent('Title of v-author\n\nBody of v-author\n\nClosed by hand in the old flow'); rec(kg, 'epic', epicText(set.roles[set.set.bead], title, description), 'pass'); }
      const d = await read(w);
      const v = (r: string): string => { const b = bead(d, r, proj); return `${b.verdicts.epic}/${b.verdicts.output}`; };
      eq([v('v-pass'), v('v-nr'), v('v-err'), v('v-none')], ['pass/pass', 'needs_review/fail', 'none/none', 'none/none'], `${label}: verdict values`);
      eq([v('v-closed'), v('v-nopkt'), v('v-edited')], ['none/none', 'pass/none', 'none/none'], `${label}: closed none, no packet only Epic, edited text none`);
      eq([v('v-key').split('/')[0], v('v-keyfail').split('/')[0]], ['pass', 'fail'], `${label}: a key-matched pass shows pass; an older pass under a newer fail shows fail`);
      eq([v('v-reopen').split('/')[0], v('v-author').split('/')[0]], ['pass', 'pass'], `${label}: R-9 a reopened bead's verdict is read on the text without its close note; an author paragraph starting "Closed by" stays in the text`);
      assert(!d.waiting.some(r => r.folder === proj && /^v-/.test(r.ref ?? '')), `${label}: verdicts make no waiting rows`);
    }
  }

  console.error('R-5 E-5 one read of the review records per answer');
  {
    const w = world();
    const p = w.project('reads');
    const q = w.project('closed-only');
    const set = activeTemplateSet(p, undefined).set!;
    const textOf = (ref: string): string => { const s = splitBeadContent(`Title of ${ref}\n\nBody of ${ref}`); return epicText(set.roles[set.set.bead], s.title, s.description); };
    const rec = (kg: string, text: string, status: ReviewStatus, at: string): void => {
      writeRecord(kg, {
        schema: 'kg-review/1', kind: 'epic', sha256: textHash(text), status, model_status: status, findings: [], text: '', error: null,
        source: 't', runner: 'r', launcher: 'l', model: 'm', prompt_sha256: 'p', kg_version: '0', started_at: at, finished_at: at,
      } as unknown as ReviewRecord);
    };
    for (const ref of ['n-1', 'n-2', 'n-3']) w.bead(p, ref);
    rec(w.kg(p), textOf('n-1'), 'pass', ago(HOUR));
    rec(w.kg(p), textOf('n-2'), 'fail', ago(HOUR));
    for (const other of ['x-1', 'x-2', 'x-3']) rec(w.kg(p), textOf(other), 'pass', ago(HOUR));
    w.bead(q, 'z-1', { status: 'closed' });
    rec(w.kg(q), textOf('z-1'), 'pass', ago(HOUR));
    const reads: string[] = [];
    const real = fs.readFileSync;
    fs.readFileSync = ((file: unknown, ...rest: unknown[]) => {
      if (String(file).includes(join('state', 'reviews'))) reads.push(String(file));
      return (real as (...a: unknown[]) => unknown)(file, ...rest);
    }) as typeof fs.readFileSync;
    syncBuiltinESMExports();
    let d: BoardData;
    try { d = await read(w); } finally { fs.readFileSync = real; syncBuiltinESMExports(); }
    eq(['n-1', 'n-2', 'n-3'].map(r => bead(d, r, p).verdicts.epic), ['pass', 'fail', 'none'], 'R-5: the Epic verdicts are those of the records');
    eq([reads.filter(f => f.startsWith(p)).length, new Set(reads.filter(f => f.startsWith(p))).size], [5, 5], 'R-5: E-5: 3 open beads and 5 review records: 5 reads of record files, each file once');
    eq(reads.filter(f => f.startsWith(q)).length, 0, 'R-5: E-5: a project with closed beads only reads no record file');
  }

  console.error('E-15 panel');
  {
    const w = world();
    const p = w.project('alpha');
    w.bead(p, 'big', { blocked_by: ['dep'] }); w.bead(p, 'dep', { status: 'in_progress' });
    for (let i = 1; i <= 11; i++) w.step(p, 'big', `T-${String(i).padStart(2, '0')}`, { closed: i <= 3, dropped: i === 6 });
    w.packet(p, 'bigpkt', { bead: 'big', branch: 'feat/big', target: 'develop' });
    const d = await read(w);
    const b = bead(d, 'big');
    eq(b.steps.length, 10, '11 steps, one dropped: 10 listed');
    eq(b.steps.map(s => s.ref.split('/').pop()), ['T-01', 'T-02', 'T-03', 'T-04', 'T-05', 'T-07', 'T-08', 'T-09', 'T-10', 'T-11'], 'steps in ref order');
    eq(b.steps.map(s => s.closed), [true, true, true, false, false, false, false, false, false, false], 'closed marks');
    eq([b.packet, b.priority, b.merge_unknown, b.not_in_sync], [{ id: 'bigpkt', branch: 'feat/big', target: 'develop' }, 'p2', false, false], 'packet, priority and flags');
    eq(b.blocked_by, [{ ref: 'dep', status: 'in_progress' }], 'blocked-by with status');
  }

  console.error('E-21 colors');
  {
    const w = world();
    const a = w.project('twin', join(w.home, 'one', 'twin')); const b = w.project('twin', join(w.home, 'two', 'twin'));
    w.bead(a, 'x-1'); w.bead(b, 'x-1');
    const d1 = await read(w); const d2 = await read(w);
    eq(d1.beads.map(x => x.color), d2.beads.map(x => x.color), 'same color index on every answer');
    eq(d1.beads.map(x => x.folder).sort(), [a, b].sort(), 'two projects of one name keep their own folders');
    assert(d1.beads.every(x => Number.isInteger(x.color) && x.color >= 0 && x.color <= 7), 'color index 0 to 7');
    const w2 = world(); const c = w2.project('twin', a); w2.bead(c, 'x-2');
    eq((await read(w2)).projects[0].color, d1.projects.find(p => p.folder === a)!.color, 'the index follows the folder path alone');
  }

  console.error('E-22 sync items');
  {
    const w = world();
    const p = w.project('alpha');
    const oldId = w.bead(p, 'sup', { title: 'old', version: 1, updated: ago(5 * DAY) });
    const newId = w.bead(p, 'sup', { title: 'new', status: 'in_progress', version: 2, updated: ago(DAY) });
    w.edge(p, newId, oldId, 'supersedes');
    w.bead(p, 'arch', { tags: ['archived'] });
    w.bead(p, 'two', { title: 'stale', version: 1, updated: ago(4 * DAY) }); w.bead(p, 'two', { title: 'fresh', version: 1, updated: ago(HOUR) });
    const d = await read(w);
    eq(d.beads.map(b => b.ref).sort(), ['sup', 'two'], 'superseded and archived items make no row; one row per ref');
    eq([bead(d, 'sup').title, bead(d, 'two').title], ['new', 'fresh'], 'the newest item gives the title');
  }

  console.error('E-23 packet without a bead in the sync files');
  {
    const w = world();
    const p = w.project('alpha');
    w.packet(p, 'orphan', { bead: 'missing-1', title: 'Packet only title', urgent: true, handed_at: ago(HOUR), handed_packet: 'a', handed_diff: 'b' });
    const d = await read(w);
    const b = bead(d, 'missing-1');
    eq([b.title, b.not_in_sync, b.stage, b.priority], ['Packet only title', true, 'planned', null], 'row made from the packet alone');
    assert(d.waiting.some(r => r.ref === 'missing-1' && r.label === 'Review hand-over'), 'its hand-over row exists');
  }

  console.error('E-25 a readable label for every row');
  {
    const w = world();
    const p = w.project('alpha');
    // a real item of the trading project: category question, summary empty, the text is in content
    const raw = (id: string, o: Record<string, unknown>): void => writeFileSync(join(w.kg(p), 'sync', 'chunks', `${id}.json`), JSON.stringify({ sync_id: id, lifecycle: 'active', tags: [], updated_at: ago(DAY), version: 1, ...o }));
    raw('q-empty', { category: 'question', summary: '', content: 'Option B collides with the queue.\nSecond line that is not the label.', created_at: ago(2 * DAY), issue_ref: '' });
    raw('q-none', { category: 'question', summary: '', content: '', created_at: ago(3 * DAY), issue_ref: '' });
    raw('q-long', { category: 'question', summary: '  ', content: `${'long '.repeat(80)}\nrest`, created_at: ago(4 * DAY), issue_ref: '' });
    raw('b-bare', { category: 'issue', issue_ref: 'bare-1', issue_status: 'open', issue_priority: 'p2', summary: '', content: '', blocked_by: [], created_at: ago(DAY) });
    raw('b-sum', { category: 'issue', issue_ref: 'sum-1', issue_status: 'open', issue_priority: 'p2', summary: 'Summary only', content: '', blocked_by: [], created_at: ago(DAY) });
    const d = await read(w);
    const titles = new Map(d.waiting.map(r => [r.age, r.title]));
    eq(titles.get('2d'), 'Option B collides with the queue.', 'an empty summary falls back to the first line of the content');
    eq(titles.get('3d'), 'Untitled question', 'no summary and no content: "Untitled question"');
    const long = titles.get('4d') ?? '';
    assert(long.length <= 200 && long.endsWith('…') && long.startsWith('long long'), 'a long first line is cut at 200 characters with an ellipsis', `${long.length}`);
    assert(d.waiting.every(r => r.title.trim() !== ''), 'no waiting row has an empty label');
    eq([bead(d, 'bare-1').title, bead(d, 'sum-1').title], ['bare-1', 'Summary only'], 'a bead with no title uses its summary, else its ref');
    assert(d.beads.every(b => b.title.trim() !== ''), 'no bead row has an empty label');
  }

  console.error('E-1 questions: recent and older');
  {
    const w = world();
    const p = w.project('alpha');
    const qid = (c: string): string => `${c.repeat(8)}-0000-4000-8000-000000000000`;
    w.question(p, 'ten days', { created: ago(10 * DAY), id: qid('a') });
    w.question(p, 'exactly thirty', { created: ago(30 * DAY), id: qid('b') });
    w.question(p, 'thirty and a minute', { created: ago(30 * DAY + MIN), id: qid('c') });
    w.question(p, 'thirty-one days', { created: ago(31 * DAY), id: qid('d') });
    w.question(p, 'now a decision', { created: ago(40 * DAY), id: qid('e'), tags: ['archived'] });
    const dec = randomUUID();
    writeFileSync(join(w.kg(p), 'sync', 'chunks', `${dec}.json`), JSON.stringify({ sync_id: dec, category: 'decision', summary: 'now a decision', content: 'now a decision', tags: [], lifecycle: 'active', issue_ref: '', created_at: ago(40 * DAY), updated_at: ago(DAY), version: 1 }));
    const d = await read(w);
    const answers = d.waiting.filter(r => r.kind === 'answer');
    eq(answers.map(r => `${r.title}|${(r as { id?: string }).id}`), ['exactly thirty|bbbbbbbb', 'ten days|aaaaaaaa'], 'waiting: 30 x 24 h exactly and 10 days, with 8-character ids, oldest first');
    eq((d.older_questions ?? []).map(r => `${r.title}|${r.id}`), ['thirty-one days|dddddddd', 'thirty and a minute|cccccccc'], 'older_questions: the other two, oldest first; the evolved one is in neither');
  }

  console.error('E-2 to E-6 building');
  {
    const w = world();
    const p = w.project('alpha');
    const steps = (b: string, n: number, closed = 0): void => { for (let i = 1; i <= n; i++) w.step(p, b, `T-1.${i}`, { closed: i <= closed }); };
    // E-2: 4 live steps, none closed, no tick, one run file
    w.bead(p, 'e2'); steps('e2', 4); const d2 = w.packet(p, 'pk-e2', { bead: 'e2' });
    mkdirSync(join(d2, 'runs')); writeFileSync(join(d2, 'runs', 'r-1.json'), '{}');
    // E-3: only a marker; one for another packet id of the same bead
    w.bead(p, 'e3'); steps('e3', 2); w.packet(p, 'pk-e3', { bead: 'e3' });
    w.bead(p, 'e3x'); steps('e3x', 2); w.packet(p, 'pk-e3x', { bead: 'e3x' });
    mkdirSync(join(w.kg(p), 'state', 'steps'), { recursive: true });
    writeFileSync(join(w.kg(p), 'state', 'steps', 'a.json'), JSON.stringify({ ref: 'e3/pk-e3/T-1.1', at: ago(HOUR) }));
    writeFileSync(join(w.kg(p), 'state', 'steps', 'b.json'), JSON.stringify({ ref: 'e3x/other/T-1.1', at: ago(HOUR) }));
    // E-4: nothing
    w.bead(p, 'e4'); steps('e4', 2); w.packet(p, 'pk-e4', { bead: 'e4' });
    // E-5: closed step only; a tick whose step is still open; a dropped closed step
    w.bead(p, 'e5a'); steps('e5a', 3, 1); w.packet(p, 'pk-e5a', { bead: 'e5a' });
    w.bead(p, 'e5b'); steps('e5b', 3); w.packet(p, 'pk-e5b', { bead: 'e5b', ticks: { 'T-1.2': { at: ago(2 * HOUR) } } });
    w.bead(p, 'e5c'); w.step(p, 'e5c', 'T-1.1', { closed: true, dropped: true }); steps('e5c', 0); w.step(p, 'e5c', 'T-1.2'); w.packet(p, 'pk-e5c', { bead: 'e5c' });
    // E-6: run 3 h, tick 5 h, marker 4 h
    w.bead(p, 'e6'); steps('e6', 2); const d6 = w.packet(p, 'pk-e6', { bead: 'e6', ticks: { 'T-1.1': { at: ago(5 * HOUR) } } });
    mkdirSync(join(d6, 'runs')); writeFileSync(join(d6, 'runs', 'r-1.json'), '{}');
    utimesSync(join(d6, 'runs', 'r-1.json'), new Date(NOW.getTime() - 3 * HOUR), new Date(NOW.getTime() - 3 * HOUR));
    writeFileSync(join(w.kg(p), 'state', 'steps', 'c.json'), JSON.stringify({ ref: 'e6/pk-e6/T-1.2', at: ago(4 * HOUR) }));
    const d = await read(w);
    const st = (ref: string): string => `${bead(d, ref).stage} ${bead(d, ref).k}/${bead(d, ref).n}`;
    eq(st('e2'), 'building 0/4', 'E-2: a run file makes it Building 0/4');
    eq(bead(d, 'e3').stage, 'building', 'E-3: a matching step marker makes it Building');
    eq(bead(d, 'e3x').stage, 'planned', 'E-3: a marker naming another packet id does not count');
    eq(bead(d, 'e4').stage, 'planned', 'E-4: nothing but the packet and its steps: Planned');
    eq(st('e5a'), 'building 1/3', 'E-5: one closed step, no other signal: Building, k 1');
    eq(st('e5b'), 'building 1/3', 'E-5: a ticked task counts in k though its step bead is open');
    eq(bead(d, 'e5c').stage, 'planned', 'E-5: a dropped closed step counts in neither k nor n and is no signal');
    eq((bead(d, 'e6') as { last_activity: string | null }).last_activity, ago(3 * HOUR), 'E-6: last_activity is the run file time');
    eq((bead(d, 'e2') as { last_activity: string | null }).last_activity !== null, true, 'E-2: a run file gives a last_activity');
  }

  console.error('R-1 the list of steps and the count say the same (Epic knowle-jypwxik)');
  {
    const w = world();
    const p = w.project('alpha');
    const T = (n: number): Record<string, { at: string }> => ({ [`T-${n}`]: { at: ago(2 * HOUR) } });
    const steps = (ref: string, n: number, closed: number[] = []): void => { for (let i = 1; i <= n; i++) w.step(p, ref, `T-${i}`, { closed: closed.includes(i) }); };
    w.bead(p, 'tick'); steps('tick', 3); w.packet(p, 'pk-tick', { bead: 'tick', ticks: T(2) });
    w.bead(p, 'shut'); steps('shut', 2, [1]); w.packet(p, 'pk-shut', { bead: 'shut' });
    w.bead(p, 'far'); steps('far', 2, [2]);
    w.bead(p, 'back'); steps('back', 2, [1]); w.packet(p, 'pk-back', { bead: 'back', ticks: T(2) });
    w.bead(p, 'drop'); w.step(p, 'drop', 'T-1', { dropped: true }); w.step(p, 'drop', 'T-2', { closed: true, dropped: true }); w.step(p, 'drop', 'T-3', { closed: true }); w.packet(p, 'pk-drop', { bead: 'drop', ticks: T(1) });
    // two packets with steps of their own and one task id in both: `<bead>-a` ticks it, `<bead>-b` does not, `gone` is not here
    for (const [ref, shown] of [['mine', 'a'], ['other', 'b']]) {
      w.bead(p, ref);
      for (const [k, t, closed] of [['a', 'T-1', false], ['b', 'T-1', false], ['b', 'T-2', true], ['gone', 'T-1', false]] as const) w.step(p, ref, t, { closed, packet: `${ref}-${k}` });
      for (const k of ['a', 'b']) w.packet(p, `${ref}-${k}`, { bead: ref, updated_at: ago(k === shown ? HOUR : 5 * DAY), ...(k === 'a' ? { ticks: T(1) } : {}) });
    }
    // the only tick is in the packet the card does not show, and every step bead is open
    w.bead(p, 'hid');
    for (const k of ['a', 'b']) w.step(p, 'hid', 'T-1', { packet: `hid-${k}` });
    w.packet(p, 'hid-a', { bead: 'hid', updated_at: ago(5 * DAY), ticks: T(1) }); w.packet(p, 'hid-b', { bead: 'hid', updated_at: ago(HOUR) });
    w.bead(p, 'open'); steps('open', 2); w.packet(p, 'pk-open', { bead: 'open', ticks: T(1), url: 'https://example.com/pr/1', ready_at: ago(HOUR) });
    const seen = (d: BoardData, ref: string): unknown => { const b = bead(d, ref); return [b.stage, b.k, b.n, b.steps.map(x => x.closed)]; };
    let d = await read(w);
    eq(seen(d, 'tick'), ['building', 1, 3, [false, true, false]], 'R-1: a ticked step with an open step bead is closed in the list and counted');
    eq(seen(d, 'shut'), ['building', 1, 2, [true, false]], 'R-2: closed without a tick is closed; R-2: neither ticked nor closed is not');
    eq(seen(d, 'far'), ['building', 1, 2, [false, true]], 'R-2: no packet on this machine: the closed step bead decides');
    eq(seen(d, 'back'), ['building', 2, 2, [true, true]], 'R-2: before the tick is taken back both steps are closed');
    eq(seen(d, 'drop'), ['building', 1, 1, [true]], 'E-1: a dropped step, ticked or closed, is in neither the list nor the count');
    for (const [ref, shown] of [['mine', 'the ticked packet'], ['other', 'the other packet']]) {
      const b = bead(d, ref);
      eq([b.packet?.id, b.k, b.n, Object.fromEntries(b.steps.map(x => [x.ref, x.closed]))],
        [`${ref}-${ref === 'mine' ? 'a' : 'b'}`, 2, 4, { [`${ref}/${ref}-a/T-1`]: true, [`${ref}/${ref}-b/T-1`]: false, [`${ref}/${ref}-b/T-2`]: true, [`${ref}/${ref}-gone/T-1`]: false }],
        `E-2: the card shows ${shown}: each step is judged by the tick of its own packet, a packet not here by its step bead`);
    }
    eq(seen(d, 'open'), ['change_open', null, null, [true, false]], 'E-3: a card with no count lists a ticked step as closed');
    eq([bead(d, 'hid').packet?.id, seen(d, 'hid')], ['hid-b', ['building', 1, 2, [true, false]]], 'E-2: a tick only in the packet the card does not show still puts the card in Building, with its count');
    w.packet(p, 'pk-back', { bead: 'back', ticks: {} });
    d = await read(w);
    eq(seen(d, 'back'), ['building', 1, 2, [true, false]], 'R-2: tick taken back: the step is not closed and not counted');
  }

  console.error('small-faults R-3, R-4: the start of a Building card reads the ticks of every packet (Epic knowle-jnl3vog)');
  {
    const w = world();
    const p = w.project('alpha');
    const tick = (ms: number, t = 'T-1'): Record<string, { at: string }> => ({ [t]: { at: ago(ms) } });
    /** Two packets of one bead with a step `T-1` each: `<ref>-a` is the one the card shows, `<ref>-b` is not. */
    const two = (ref: string, shown: Partial<PacketOpts> = {}, hidden: Partial<PacketOpts> = {}, hiddenStep: Parameters<World['step']>[3] = {}): { a: string; b: string } => {
      w.bead(p, ref);
      w.step(p, ref, 'T-1', { packet: `${ref}-a` });
      w.step(p, ref, 'T-1', { ...hiddenStep, packet: `${ref}-b` });
      return { a: w.packet(p, `${ref}-a`, { bead: ref, updated_at: ago(HOUR), ...shown }), b: w.packet(p, `${ref}-b`, { bead: ref, updated_at: ago(5 * DAY), ...hidden }) };
    };
    const runFile = (dir: string, ms: number): void => {
      mkdirSync(join(dir, 'runs'), { recursive: true });
      const f = join(dir, 'runs', 'r-1.json');
      writeFileSync(f, '{}');
      utimesSync(f, new Date(NOW.getTime() - ms), new Date(NOW.getTime() - ms));
    };
    const marker = (name: string, ref: string, ms: number): void => {
      mkdirSync(join(w.kg(p), 'state', 'steps'), { recursive: true });
      writeFileSync(join(w.kg(p), 'state', 'steps', `${name}.json`), JSON.stringify({ ref, at: ago(ms) }));
    };
    two('ra', {}, { ticks: tick(6 * HOUR) });
    two('rb1', { ticks: tick(2 * HOUR) }, { ticks: tick(7 * HOUR) });
    two('rb2', { ticks: tick(8 * HOUR) }, { ticks: tick(3 * HOUR) });
    runFile(two('rc1', {}, { ticks: tick(9 * HOUR) }).a, 2 * HOUR);
    runFile(two('rc2', {}, { ticks: tick(2 * HOUR) }).a, 9 * HOUR);
    two('rd', {}, { ticks: tick(10 * HOUR) }, { closed: true, updated: ago(MIN) });
    two('re1', {}, { ticks: tick(4 * HOUR) }); marker('s-re1', 're1/re1-a/T-1', 12 * HOUR);
    two('re2', {}, { ticks: tick(4 * HOUR) }); marker('s-re2', 're2/re2-a/T-1', HOUR);
    // R-4: parts of a parent: one with a tick only in the packet it does not show (closed since), one Building, one with no known start
    two('part1', {}, { ticks: tick(20 * HOUR) }, { closed: true });
    two('part2', { ticks: tick(5 * HOUR) });
    two('part3', {}, { ticks: { 'T-1': { at: 'not a time' } } });
    w.bead(p, 'whole', { blocked_by: ['part1', 'part2', 'part3'] });
    // E-2: a dropped step's tick in the other packet
    two('drop1', {}, { ticks: tick(6 * HOUR) }, { dropped: true });
    two('drop2', { ticks: tick(2 * HOUR) }, { ticks: tick(6 * HOUR) }, { dropped: true });
    // E-3: a tick without a readable time, alone and beside a closed step bead
    two('bad1', {}, { ticks: { 'T-1': { at: 'not a time' } } });
    two('bad2', {}, { ticks: { 'T-1': { at: 'not a time' } } }, { closed: true, updated: ago(3 * HOUR) });
    two('one', {}, { ticks: tick(11 * HOUR) });
    // E-5: the step's packet is not on this machine
    w.bead(p, 'gone'); w.step(p, 'gone', 'T-1', { closed: true, updated: ago(13 * HOUR), packet: 'gone-x' });
    w.packet(p, 'gone-a', { bead: 'gone', updated_at: ago(HOUR) });
    // E-8: a tick in the hidden packet of a step whose bead this machine does not hold
    for (const [ref, shown] of [['nobead1', {}], ['nobead2', { ticks: tick(2 * HOUR) }]] as const) {
      w.bead(p, ref);
      w.packet(p, `${ref}-a`, { bead: ref, updated_at: ago(HOUR), ...shown });
      w.packet(p, `${ref}-b`, { bead: ref, updated_at: ago(5 * DAY), ticks: tick(9 * HOUR) });
    }
    two('none1', {}, { ticks: { 'T-1': { at: 'not a time' } } });
    two('none2', {}, { ticks: { 'T-1': { at: 'not a time' } } });
    w.bead(p, 'nostart', { blocked_by: ['none1', 'none2'] });
    const both = two('old', {}, { ticks: tick(HOUR) });
    runFile(both.b, 15 * HOUR); marker('s-old', 'old/old-b/T-1', 16 * HOUR);
    const d = await read(w);
    const of = (ref: string): unknown => bead(d, ref).moved;
    const started = (ms: number, kind = 'started'): unknown => ({ kind, at: ago(ms), day: null });
    const unknown = { kind: 'unknown', at: null, day: null };
    eq([bead(d, 'ra').stage, of('ra')], ['building', started(6 * HOUR)], 'R-3 (a): the only tick is in the packet the card does not show: started at its time');
    eq([of('rb1'), of('rb2')], [started(7 * HOUR), started(8 * HOUR)], 'R-3 (b): ticks in both packets: the earlier one, whichever packet has it');
    eq([of('rc1'), of('rc2')], [started(9 * HOUR), started(9 * HOUR)], 'R-3 (c): a run file in the shown packet and a tick in the other: the earlier one');
    eq(of('rd'), started(10 * HOUR), 'R-3 (d): a tick in the other packet and its step bead closed later: the tick, not the save time');
    eq([of('re1'), of('re2')], [started(4 * HOUR), started(4 * HOUR)], 'R-3 (e): a step marker of the shown packet and a tick in the other: the tick, also when the marker is earlier');
    eq([bead(d, 'whole').stage, of('whole')], ['building', started(20 * HOUR)], 'R-4: a parent shows the earliest start of its parts, a tick in a hidden packet included, a part with no known start left out');
    eq([bead(d, 'drop1').stage, (of('drop1') as { kind: string }).kind], ['planned', 'planned'], 'E-2: a dropped step ticked in the other packet gives no start and no Building');
    eq(of('drop2'), started(2 * HOUR), 'E-2: with a later tick in the shown packet the card shows the later time');
    eq([bead(d, 'bad1').stage, of('bad1'), of('bad2')], ['building', unknown, started(3 * HOUR, 'started_saved')], 'E-3: a tick without a readable time: the next point decides (unknown, or started_saved)');
    eq(of('one'), started(11 * HOUR), 'E-4: one task id in both packets, ticked in one: the time of that tick');
    eq(of('gone'), started(13 * HOUR, 'started_saved'), 'E-5: a step whose packet is not on this machine gives the save time of its closed bead');
    eq(of('nobead2'), started(2 * HOUR), 'E-8: a hidden tick of a step with no bead here gives no start: the later tick of the shown packet counts');
    eq([bead(d, 'nobead1').stage, (of('nobead1') as { kind: string }).kind], ['planned', 'planned'], 'E-8: without that later tick the card is not in Building');
    eq([bead(d, 'nostart').stage, of('nostart')], ['building', unknown], 'E-6: no part has a known start: unknown');
    eq(of('old'), started(HOUR), 'E-7: a run file and a marker of the hidden packet, both earlier than its tick: the tick');
  }

  console.error('E-7 parts');
  {
    const w = world();
    const p = w.project('alpha');
    w.bead(p, 'dc', { status: 'closed' }); w.bead(p, 'db'); w.step(p, 'db', 'T-1', { closed: true }); w.bead(p, 'do');
    w.bead(p, 'top1', { blocked_by: ['dc', 'db', 'do'] });
    w.bead(p, 'top2', { blocked_by: ['do', 'ghost-9'] });
    w.bead(p, 'top3', { blocked_by: ['top3/pk-top3/T-1'] });
    const d = await read(w);
    const t1 = bead(d, 'top1') as BoardBead & { parts: { n: number; k: number; m: number } | null; part_list: { ref: string; stage: string }[] };
    eq([t1.parts, t1.stage, t1.blocked], [{ n: 3, k: 1, m: 1 }, 'building', true], 'R-3: parts n 3, k 1, m 1; no packet and parts Done, Building, To do: the umbrella is Building; blocked');
    const t2 = bead(d, 'top2') as typeof t1;
    eq([t2.parts, (t2.part_list ?? []).map(x => `${x.ref}:${x.stage}`)], [{ n: 1, k: 0, m: 0 }, ['do:open', 'ghost-9:unknown']], 'E-7: unknown ref listed as unknown, never counted');
    eq([(bead(d, 'top3') as typeof t1).parts, (bead(d, 'top3') as typeof t1).part_list], [null, []], 'E-7: only its own step ref: no parts, no part list');
  }

  console.error('R-1 parents (Epic knowle-vib4568)');
  {
    const w = world();
    const p = w.project('alpha');
    w.bead(p, 'u-1', { blocked_by: ['p-1', 'p-2', 'ghost-9', 'u-1/pk-u-1/T-1'] });
    w.bead(p, 'p-1'); w.bead(p, 'p-2', { blocked_by: ['p-1'] });
    w.bead(p, 'x-2'); w.bead(p, 'x-10'); w.bead(p, 'tie-b', { blocked_by: ['x-2', 'x-10'] }); w.bead(p, 'tie-a', { blocked_by: ['x-2'] });
    w.bead(p, 'c-1', { blocked_by: ['c-2'] }); w.bead(p, 'c-2', { blocked_by: ['c-1'] });
    w.bead(p, 'solo');
    const d = await read(w);
    const par = (r: string): string[] => (bead(d, r) as BoardBead & { parents?: string[] }).parents ?? ['<missing>'];
    eq(par('p-2'), ['u-1'], 'R-1: a part of one parent lists that parent');
    eq(par('p-1'), ['u-1', 'p-2'], 'R-1: a part of two parents lists the one with more parts first (u-1 has 2 counted parts, p-2 has 1)');
    eq(par('x-2'), ['tie-b', 'tie-a'], 'R-1: the parent with more counted parts first (tie-b 2, tie-a 1)');
    eq(par('x-10'), ['tie-b'], 'R-1: one parent');
    eq([par('u-1'), par('solo'), par('tie-b')], [[], [], []], 'R-1: a parent nobody lists, and a lone bead, have no parents; a step ref or an unknown ref makes none');
    eq([par('c-1'), par('c-2')], [['c-2'], ['c-1']], 'E-2: a blocked-by cycle: each lists the other');
    // ties by ref order, numeric
    const w2 = world();
    const p2 = w2.project('beta');
    w2.bead(p2, 'x'); w2.bead(p2, 'u-10', { blocked_by: ['x'] }); w2.bead(p2, 'u-2', { blocked_by: ['x'] });
    eq(((bead(await read(w2), 'x') as BoardBead & { parents?: string[] }).parents), ['u-2', 'u-10'], 'R-1: equal part counts: ties by ref, numeric');
  }

  console.error('R-4 marked_blocked (Epic knowle-vib4568)');
  {
    const w = world();
    const p = w.project('alpha');
    w.bead(p, 'hand', { status: 'blocked' }); w.bead(p, 'dep'); w.bead(p, 'by-part', { blocked_by: ['dep'] }); w.bead(p, 'plain');
    const d = await read(w);
    const mb = (r: string): unknown => (bead(d, r) as BoardBead & { marked_blocked?: boolean }).marked_blocked;
    eq([mb('hand'), mb('by-part'), mb('plain')], [true, false, false], 'R-4: marked_blocked is the bead\'s own blocked status, not an open part');
    eq([bead(d, 'hand').blocked, bead(d, 'by-part').blocked], [true, true], 'R-4: blocked stays true for both');
  }

  console.error('R-7 project activity (Epic knowle-vib4568)');
  {
    const w = world();
    const old = ago(60 * DAY);
    const mk = (name: string): string => { const p = w.project(name); w.bead(p, `${name}-1`, { updated: old }); return p; };
    const project = (d: BoardData, name: string): BoardData['projects'][number] & { last_work?: string | null; active?: boolean } => d.projects.find(x => x.name === name)!;
    const pBead = mk('via-bead'); w.bead(pBead, 'via-bead-2', { updated: ago(3 * DAY) });
    const pStep = mk('via-step'); w.bead(pStep, 'vs-2', { updated: old }); w.step(pStep, 'vs-2', 'T-1', { updated: ago(4 * DAY) });
    const pPkt = mk('via-packet'); w.packet(pPkt, 'k-vp', { bead: 'via-packet-1', updated_at: ago(5 * DAY) });
    const pTick = mk('via-tick'); w.packet(pTick, 'k-vt', { bead: 'via-tick-1', updated_at: null, ticks: { 'T-1': { at: ago(6 * DAY) } } });
    const pRun = mk('via-run'); const runDir = w.packet(pRun, 'k-vr', { bead: 'via-run-1', updated_at: null });
    mkdirSync(join(runDir, 'runs'), { recursive: true }); writeFileSync(join(runDir, 'runs', 'r-1.json'), '{}');
    utimesSync(join(runDir, 'runs', 'r-1.json'), new Date(NOW.getTime() - 7 * DAY), new Date(NOW.getTime() - 7 * DAY));
    const pMark = mk('via-marker'); w.packet(pMark, 'k-vm', { bead: 'via-marker-1', updated_at: null });
    mkdirSync(join(w.kg(pMark), 'state', 'steps'), { recursive: true });
    writeFileSync(join(w.kg(pMark), 'state', 'steps', 's-1.json'), JSON.stringify({ ref: 'via-marker-1/k-vm/T-1', at: ago(8 * DAY) }));
    const p14 = w.project('edge-14'); w.bead(p14, 'e14', { updated: ago(14 * DAY) });
    const p15 = w.project('edge-15'); w.bead(p15, 'e15', { updated: ago(15 * DAY) });
    const pFuture = w.project('future'); w.bead(pFuture, 'f1', { updated: new Date(NOW.getTime() + DAY).toISOString() });
    w.project('empty');
    const d = await read(w);
    for (const [name, when] of [['via-bead', 3], ['via-step', 4], ['via-packet', 5], ['via-tick', 6], ['via-run', 7], ['via-marker', 8]] as const) {
      const pr = project(d, name);
      eq([pr.last_work, pr.active], [ago(when * DAY), true], `R-7: ${name}: the newest sign of work is last_work, and it is active`);
    }
    eq([project(d, 'edge-14').active, project(d, 'edge-15').active, BOARD_ACTIVE_DAYS], [true, false, 14], 'R-7: 14 days old is active, 15 days old is not (BOARD_ACTIVE_DAYS = 14)');
    eq([project(d, 'edge-15').last_work], [ago(15 * DAY)], 'R-7: a not-active project still has its last_work');
    eq([project(d, 'future').active], [true], 'E-7: a work time after now counts as now: active');
    eq([project(d, 'empty').last_work, project(d, 'empty').active], [null, false], 'E-6: no sign of work: null and not active');

    // Epic knowle-fgunzd8 R-7: a project's last work counts every packet of a bead, not only the one saved last
    const w2 = world();
    const two = w2.project('two-packets'); w2.bead(two, 'tp-1', { updated: old });
    w2.packet(two, 'k-p1', { bead: 'tp-1', updated_at: ago(30 * DAY) });
    w2.packet(two, 'k-p2', { bead: 'tp-1', updated_at: ago(20 * DAY) });
    w2.packet(two, 'k-broken', { bead: 'tp-1', raw: '{not json' });
    mkdirSync(join(w2.kg(two), 'state', 'steps'), { recursive: true });
    writeFileSync(join(w2.kg(two), 'state', 'steps', 'p1.json'), JSON.stringify({ ref: 'tp-1/k-p1/T-1', at: ago(DAY) }));
    const d2 = await read(w2);
    eq([project(d2, 'two-packets').last_work, project(d2, 'two-packets').active], [ago(DAY), true], 'R-7 E-5: the step marker of the older packet is the last work; an unreadable packet.json is left out');
  }

  console.error('R-1 R-2 umbrella stage (Epic knowle-g6sa315, D8)');
  {
    const w = world();
    const p = w.project('alpha');
    w.bead(p, 'pd', { status: 'closed' }); w.bead(p, 'pd2', { status: 'closed' });
    w.bead(p, 'pb'); w.step(p, 'pb', 'T-1', { closed: true });
    w.bead(p, 'pp'); w.step(p, 'pp', 'T-1');
    w.bead(p, 'pt'); w.bead(p, 'pt2');
    w.bead(p, 'pc'); w.packet(p, 'k-pc', { bead: 'pc', url: 'https://github.com/acme/kg/pull/21', ready_at: ago(DAY) });
    const um = (ref: string, parts: string[], o: BeadOpts = {}): void => { w.bead(p, ref, { blocked_by: parts, ...o }); };
    um('u-mixed', ['pd', 'pb', 'pt']); um('u-alldone', ['pd', 'pd2']); um('u-done-todo', ['pd', 'pt']); um('u-change-todo', ['pc', 'pt']);
    um('u-planned-todo', ['pp', 'pt']); um('u-todo', ['pt', 'pt2']); um('u-unknown', ['ghost-1', 'other/pk/T-1']);
    um('u-packet', ['pb']); w.packet(p, 'k-u-packet', { bead: 'u-packet' });
    um('u-steps', ['pb']); w.step(p, 'u-steps', 'T-1');
    um('u-dropped', ['pb']); w.step(p, 'u-dropped', 'T-1', { dropped: true });
    um('u-closed', ['pb'], { status: 'closed' });
    um('u-nested', ['u-mixed']);
    um('u-cyc-a', ['u-cyc-b']); um('u-cyc-b', ['u-cyc-a']);
    const d = await read(w);
    const st = (r: string): string => `${bead(d, r).stage}${bead(d, r).blocked ? ' blocked' : ''}`;
    eq(['u-mixed', 'u-done-todo', 'u-change-todo'].map(st), ['building blocked', 'building blocked', 'building blocked'], 'R-1: parts Done, Building or To do; Done and To do; Change open and To do: Building');
    eq(st('u-alldone'), 'open', 'R-1: all counted parts Done: To do, not blocked');
    eq([st('u-planned-todo'), st('u-todo'), st('u-unknown')], ['planned blocked', 'open blocked', 'open'], 'R-1: Planned and To do: Planned; To do only: To do; unknown or cross-project refs only: To do');
    eq(['u-packet', 'u-steps', 'u-dropped'].map(r => bead(d, r).stage), ['planned', 'planned', 'planned'], 'R-2: an own packet, own steps or a dropped step keep the packet rule');
    eq(st('u-closed'), 'closed', 'R-2: a closed umbrella is Closed');
    const um1 = bead(d, 'u-mixed');
    eq([um1.k, um1.n, um1.last_activity], [null, null, null], 'R-2: k, n and last_activity of an umbrella stay null');
    eq([bead(d, 'u-nested').stage, bead(d, 'u-nested').parts, bead(d, 'u-nested').part_list], ['open', { n: 1, k: 0, m: 0 }, [{ ref: 'u-mixed', stage: 'open' }]], 'R-2: a part that is itself an umbrella counts with its first-pass stage (To do): the nested umbrella is To do; its parts line reads that stage');
    eq([bead(d, 'u-cyc-a').stage, bead(d, 'u-cyc-b').stage], ['open', 'open'], 'E-1: a blocked_by cycle reads first-pass stages, no loop');
  }

  console.error('E-8 bead links from both sides');
  {
    const w = world();
    const p = w.project('alpha');
    w.bead(p, 'A', { links: ['B|related|person:kiet|2026-12-01T00:00:00Z|', 'D|rejected|person:kiet|2026-12-01T00:00:00Z|'] });
    w.bead(p, 'B', { links: ['C|fixes|agent:s1|2026-12-02T00:00:00Z|'] }); w.bead(p, 'C'); w.bead(p, 'D');
    const d = await read(w);
    const L = (r: string): string[] => ((bead(d, r) as unknown as { links?: { ref: string; relation: string; proposed: boolean }[] }).links ?? []).map(l => `${l.ref}:${l.relation}${l.proposed ? ':proposed' : ''}`).sort();
    eq(L('A'), ['B:related'], 'E-8: A shows B (rejected D left out)');
    eq(L('B'), ['A:related', 'C:fixes:proposed'], 'E-8: B shows A and C (agent link proposed)');
    eq(L('C'), ['B:fixed_by:proposed'], 'E-8: C shows B flipped');
    eq(L('D'), [], 'E-8: D shows nothing');
  }

  console.error('E-9 missing projects');
  {
    const w = world();
    const a = w.project('alpha'); w.bead(a, 'a-1');
    const gone = join(w.home, 'work', 'gone');
    const nokg = join(w.home, 'work', 'nokg'); mkdirSync(nokg, { recursive: true });
    const plain = join(w.home, 'work', 'plainfile'); writeFileSync(plain, 'x');
    const disk = `/Volumes/kg-no-such-disk-${randomUUID().slice(0, 8)}/proj`;
    for (const [n, f] of [['gone', gone], ['nokg', nokg], ['plain', plain], ['disk', disk]] as const) w.projects[f] = { name: n, path: f, id: n };
    w.save();
    const d = await read(w);
    eq((d.missing ?? []).map(m => `${m.name}:${m.kind}`).sort(), ['disk:disk_not_attached', 'gone:not_found', 'nokg:not_found', 'plain:not_found'], 'E-9: three not found, one disk not attached');
    eq((d.missing ?? []).find(m => m.name === 'gone')?.folder, gone, 'E-9: the entry names its folder');
    eq(d.beads.map(b => b.ref), ['a-1'], 'E-9: the present project shows');
    const mounts = join(w.home, 'mnt'); mkdirSync(join(mounts, 'emptydisk'), { recursive: true }); mkdirSync(join(mounts, 'fulldisk', 'x'), { recursive: true });
    eq(classifyFolder(join(mounts, 'emptydisk', 'proj'), [mounts]), 'disk_not_attached', 'E-9: under an empty disk folder: disk not attached');
    eq(classifyFolder(join(mounts, 'fulldisk', 'proj'), [mounts]), 'not_found', 'E-9: under a disk folder that holds files: not found');
    eq(classifyFolder(join(mounts, 'nodisk', 'proj'), [mounts]), 'disk_not_attached', 'E-9: under a missing disk folder: disk not attached');
    eq(classifyFolder(a, [mounts]), 'present', 'E-9: a project folder is present');
  }

  console.error('approvals E-1 (board-approvals-ui)');
  {
    const w = world();
    const p = w.project('alpha');
    w.bead(p, 'a-1', { title: 'Approve me' });
    w.approval(p, 'aaaaaaaa', { kind: 'handover', bead: 'a-1', packet: 'pk-1', asked_at: ago(2 * HOUR), text: 'Hello <script>x</script>', url: 'https://example.com/pr/1' });
    w.approval(p, 'bbbbbbbb', { kind: 'epic', bead: 'a-1', status: 'approved' });
    w.approval(p, 'cccccccc', { kind: 'epic', bead: 'a-1', status: 'stale' });
    w.approval(p, 'notes.json', { raw: '{"schema":"kg-approval/1"}' });
    w.approval(p, 'dddddddd.json', { raw: '{oops' });
    const sha = '1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d';
    w.approval(p, 'eeeeeeee', { kind: 'release', work: `dev:${sha}`, asked_at: ago(3 * HOUR) });
    w.approval(p, '11111111', { kind: 'output', packet: 'pk-9', work: 'pk-9', asked_at: ago(HOUR) });
    w.question(p, 'An older question', { created: ago(5 * HOUR) });
    const d = await read(w);
    const rows = d.waiting.filter(r => r.kind === 'approval');
    eq(rows.map(r => r.id), ['eeeeeeee', 'aaaaaaaa', '11111111'], 'E-1: only the pending records show, oldest first');
    eq(d.waiting.slice(0, 3).map(r => r.kind), ['approval', 'approval', 'approval'], 'E-1: approval rows come before the other rows');
    const a = rows.find(r => r.id === 'aaaaaaaa')!;
    eq([a.label, a.ref, a.title, a.time, a.age], ['Approve handover', 'a-1', 'Approve me', ago(2 * HOUR), '2h'], 'E-1: label, bead, bead title, time and age');
    eq(a.approval, { point: 'handover', packet: 'pk-1', text: 'Hello <script>x</script>', url: 'https://example.com/pr/1', files: [{ name: 'EPIC', label: 'Epic', present: true }], notes: ['No packet yet.'] }, 'E-1: the approval part');
    const rel = rows.find(r => r.id === 'eeeeeeee')!;
    eq([rel.label, rel.ref, rel.title], ['Approve release', null, 'dev 1a2b3c4'], 'E-1: a release record has no bead and reads <channel> <short sha>');
    const out = rows.find(r => r.id === '11111111')!;
    eq([out.ref, out.title], [null, 'pk-9'], 'E-1: no bead and no release: the packet id is the title');
    eq(d.waiting.filter(r => r.kind !== 'approval').length, 1, 'E-1: the question row stays');
    assert(d.faults.length === 1 && d.faults[0].includes('dddddddd.json'), 'E-1: the unparsable record file adds one fault', d.faults.join('|'));
    assert(d.waiting.every(r => 'approval' in r), 'E-1: every waiting row has an approval field (null off the approval kind)');
  }

  console.error('approval-link: the Files list of an approval question (packet board-approval-link)');
  {
    const w = world();
    const p = w.project('alpha');
    type F = { name: string; label: string; present: boolean };
    const f = (name: string, label: string, present = true): F => ({ name, label, present });
    const EPIC = f('EPIC', 'Epic');
    const account = (present = true): F => f('ACCOUNT', 'Account', present);
    const other = (id: string): string => `Packet ${id}: this board opens the files of another packet of this bead.`;
    w.bead(p, 'f-1'); w.bead(p, 'f-two'); w.bead(p, 'f-bare'); w.bead(p, 'f-away');
    writeFileSync(join(w.packet(p, 'pk-f1', { bead: 'f-1' }), 'ACCOUNT.md'), '# Account\n');
    w.approval(p, '00000001', { kind: 'epic', bead: 'f-1' });
    w.approval(p, '00000002', { kind: 'output', bead: 'f-1', packet: 'pk-f1' });
    w.approval(p, '00000003', { kind: 'handover', bead: 'f-1', packet: 'pk-f1' });
    w.approval(p, '00000004', { kind: 'release', work: 'dev:1a2b3c4d' });
    w.approval(p, '00000005', { kind: 'epic', bead: 'f-gone' });
    for (const [id, updated] of [['pk-old', ago(5 * DAY)], ['pk-new', ago(HOUR)]]) writeFileSync(join(w.packet(p, id, { bead: 'f-two', updated_at: updated }), 'ACCOUNT.md'), `# Account of ${id}\n`);
    w.approval(p, '00000006', { kind: 'output', bead: 'f-two', packet: 'pk-old' });
    w.approval(p, '00000007', { kind: 'handover', bead: 'f-two', packet: 'pk-old' });
    w.approval(p, '00000008', { kind: 'handover', bead: 'f-two', packet: 'pk-new' });
    const bare = w.packet(p, 'pk-bare', { bead: 'f-bare' });
    w.approval(p, '00000009', { kind: 'handover', bead: 'f-bare', packet: 'pk-bare' });
    w.step(p, 'f-away', 'T-1');
    w.approval(p, '0000000a', { kind: 'handover', bead: 'f-away', packet: 'pk-f-away' });

    const listOf = (d: BoardData, id: string): { files?: F[]; notes?: string[] } => (d.waiting.find(x => x.id === id)?.approval ?? {}) as { files?: F[]; notes?: string[] };
    const d = await read(w);
    const sameAsBead = (id: string, ref: string, check: string, more: F[] = []): void =>
      eq([listOf(d, id).files, listOf(d, id).notes], [[...bead(d, ref).files, ...more], bead(d, ref).packet_notes], check);
    sameAsBead('00000001', 'f-1', 'approval-link R-1: an epic question lists what the bead panel lists');
    sameAsBead('00000002', 'f-1', 'approval-link R-1: an output question lists what the bead panel lists');
    assert((listOf(d, '00000002').files ?? []).some(x => !x.present), 'approval-link R-1: a file that is not written is listed as not there');
    sameAsBead('00000003', 'f-1', 'approval-link R-2: a handover question ends with the account', [account()]);
    eq([listOf(d, '00000004').files, listOf(d, '00000004').notes], [[], []], 'approval-link R-3: a release question lists nothing');
    eq([listOf(d, '00000005').files, listOf(d, '00000005').notes], [[f('EPIC', 'Epic', false)], ['No packet yet.']], 'approval-link E-7: a bead that is nowhere on this machine');
    for (const id of ['00000006', '00000007']) eq([listOf(d, id).files, listOf(d, id).notes], [[EPIC], [other('pk-old')]], `approval-link E-3: ${id}, a question naming the older packet lists the Epic and the line`);
    sameAsBead('00000008', 'f-two', 'approval-link E-3: a question naming the newer packet lists everything', [account()]);
    sameAsBead('00000009', 'f-bare', 'approval-link E-4: an account that is not written is listed as not there', [account(false)]);
    sameAsBead('0000000a', 'f-away', 'approval-link E-11: a packet that is not on this machine gives the Epic and the bead panel line');
    eq(listOf(d, '0000000a').notes, ['Packet pk-f-away: its files are on the machine that built it.'], 'approval-link E-11: the line');
    writeFileSync(join(bare, 'ACCOUNT.md'), '# Account\n');
    eq((listOf(await read(w), '00000009').files ?? []).at(-1), account(), 'approval-link E-4: once the account is written the next answer has it');

    const own = w.project('own');
    const tpl = join(w.kg(own), 'pr-templates');
    cpSync(shippedTemplatesDir(), tpl, { recursive: true });
    renameSync(join(tpl, 'OUTPUT.md'), join(tpl, 'SPEC.md')); renameSync(join(tpl, 'OUTPUT.roles.json'), join(tpl, 'SPEC.roles.json'));
    for (const name of ['set.json', 'SPEC.roles.json', 'PR_BODY.roles.json']) writeFileSync(join(tpl, name), readFileSync(join(tpl, name), 'utf-8').replace(/"OUTPUT"/g, '"SPEC"'));
    w.bead(own, 'o-1');
    writeFileSync(join(w.packet(own, 'pk-o', { bead: 'o-1' }), 'SPEC.md'), '# Spec\n');
    w.approval(own, '000000e5', { kind: 'output', bead: 'o-1', packet: 'pk-o' });
    eq((listOf(await read(w), '000000e5').files ?? []).find(x => x.name === 'SPEC'), f('SPEC', 'SPEC.md'), 'approval-link E-5: an own set lists its own names');

    const noAccount = w.project('noaccount');
    const tpl2 = join(w.kg(noAccount), 'pr-templates');
    cpSync(shippedTemplatesDir(), tpl2, { recursive: true });
    const setJson = JSON.parse(readFileSync(join(tpl2, 'set.json'), 'utf-8'));
    delete setJson.account;
    writeFileSync(join(tpl2, 'set.json'), JSON.stringify(setJson));
    w.bead(noAccount, 'n-1');
    writeFileSync(join(w.packet(noAccount, 'pk-n', { bead: 'n-1' }), 'ACCOUNT.md'), '# Account\n');
    w.approval(noAccount, '000000a0', { kind: 'handover', bead: 'n-1', packet: 'pk-n' });
    const na = listOf(await read(w), '000000a0').files;
    assert(!!na && !na.some(x => x.name === 'ACCOUNT'), 'approval-link R-2: a set with no account adds no account entry');

    const broken = w.project('broken');
    mkdirSync(join(w.kg(broken), 'pr-templates'), { recursive: true });
    writeFileSync(join(w.kg(broken), 'pr-templates', 'set.json'), '{ not json');
    w.bead(broken, 'b-1');
    writeFileSync(join(w.packet(broken, 'pk-b', { bead: 'b-1' }), 'ACCOUNT.md'), '# Account\n');
    w.approval(broken, '000000b3', { kind: 'handover', bead: 'b-1', packet: 'pk-b' });
    eq(listOf(await read(w), '000000b3').files, [EPIC], 'approval-link E-6: a broken set lists the Epic only');
  }

  console.error('board-approval: the state of an owner point');
  {
    const w = world();
    const settingsFile = (p: string, approvals: Record<string, string> | string): void =>
      writeFileSync(join(w.kg(p), 'settings.json'), typeof approvals === 'string' ? approvals : JSON.stringify({ pr: { approvals } }));
    const OWNER = { epic: 'owner', output: 'owner', handover: 'owner', release: 'agent' };
    const p = w.project('owner'); settingsFile(p, OWNER);
    const set = chooseSet(p)!;
    const roles = set.roles[set.set.bead];
    const epicHash = (ref: string, desc = `Body of ${ref}`): string => epicSubject(roles, `Title of ${ref}`, desc).hash;
    let n = 0;
    const record = (ref: string, kind: 'epic' | 'output', o: { status?: string; hash?: string; reason?: string; asked_at?: string; work?: string; packet?: string } = {}): void => {
      n++;
      w.approval(p, n.toString(16).padStart(8, '0'), { kind, work: o.work ?? (kind === 'epic' ? ref : `pk-${ref}`), bead: ref, packet: o.packet ?? (kind === 'output' ? `pk-${ref}` : ''), status: o.status, hash: o.hash, reason: o.reason, asked_at: o.asked_at });
    };
    const withPacket = (ref: string, o: Partial<PacketOpts> = {}): string => w.packet(p, `pk-${ref}`, { bead: ref, output: `# Output of ${ref}\n`, ...o });
    const outHash = (ref: string): string => outputSubject(`# Output of ${ref}\n`).hash;

    // the five results of the gate's check, for both points
    const CASES: [string, { status: string; same: boolean; reason?: string } | null, string][] = [
      ['pass', { status: 'approved', same: true }, 'approved'],
      ['pending', { status: 'pending', same: true }, 'waiting'],
      ['rejected', { status: 'rejected', same: true, reason: 'the pictures are missing' }, 'rejected'],
      ['stale', { status: 'approved', same: false }, 'changed'],
      ['missing', null, 'not_asked'],
    ];
    for (const [ref, rec] of CASES) {
      w.bead(p, ref); withPacket(ref);
      if (!rec) continue;
      record(ref, 'epic', { status: rec.status, reason: rec.reason, hash: rec.same ? epicHash(ref) : 'sha256:old' });
      record(ref, 'output', { status: rec.status, reason: rec.reason, hash: rec.same ? outHash(ref) : 'sha256:old' });
    }
    // E-1: the text edited after the answer
    w.bead(p, 'open-edit'); record('open-edit', 'epic', { status: 'pending', hash: 'sha256:old' });
    w.bead(p, 'rej-edit'); record('rej-edit', 'epic', { status: 'rejected', reason: 'no', hash: 'sha256:old' });
    w.bead(p, 'asked-again'); record('asked-again', 'epic', { status: 'rejected', reason: 'no', hash: 'sha256:old', asked_at: ago(2 * HOUR) }); record('asked-again', 'epic', { status: 'pending', hash: epicHash('asked-again'), asked_at: ago(HOUR) });
    // E-2: step beads and no packet
    w.bead(p, 'no-packet');
    w.bead(p, 'steps-away'); w.step(p, 'steps-away', 'T-1');
    w.bead(p, 'steps-answered'); w.step(p, 'steps-answered', 'T-1'); record('steps-answered', 'epic', { status: 'approved', hash: epicHash('steps-answered') });
    w.bead(p, 'steps-dropped'); w.step(p, 'steps-dropped', 'T-1', { dropped: true });
    // E-3: urgent
    w.bead(p, 'urgent'); withPacket('urgent', { urgent: true });
    w.bead(p, 'urgent-ok'); withPacket('urgent-ok', { urgent: true }); record('urgent-ok', 'epic', { status: 'approved', hash: epicHash('urgent-ok') });
    w.bead(p, 'no-output'); rmSync(join(withPacket('no-output'), 'OUTPUT.md'));
    w.bead(p, 'done', { status: 'closed' }); withPacket('done'); record('done', 'epic', { status: 'pending', hash: epicHash('done') });
    withPacket('not-synced');
    // a reopened bead keeps its close note: the gate reads the text without it
    w.bead(p, 'reopened', { desc: 'Body of reopened\n\nClosed by Kiet on 2026-12-01: packet kg-x passed the complete lint' });
    record('reopened', 'epic', { status: 'approved', hash: epicHash('reopened', 'Body of reopened') });

    const agent = w.project('agentside'); settingsFile(agent, { epic: 'agent', output: 'agent', handover: 'agent', release: 'agent' });
    w.bead(agent, 'ag-1'); w.packet(agent, 'pk-ag-1', { bead: 'ag-1' });
    const mixed = w.project('mixed'); settingsFile(mixed, { ...OWNER, output: 'agent' });
    w.bead(mixed, 'mx-1'); w.packet(mixed, 'pk-mx-1', { bead: 'mx-1' });
    const broken = w.project('brokentpl'); settingsFile(broken, OWNER);
    mkdirSync(join(w.kg(broken), 'pr-templates'), { recursive: true }); writeFileSync(join(w.kg(broken), 'pr-templates', 'set.json'), '{ not json');
    w.bead(broken, 'br-1'); w.packet(broken, 'pk-br-1', { bead: 'br-1' });
    const badSettings = w.project('badsettings'); settingsFile(badSettings, '{ not json');
    w.bead(badSettings, 'bs-1'); w.packet(badSettings, 'pk-bs-1', { bead: 'bs-1' });

    const d = await read(w);
    type St = { state: string; reason: string } | null;
    const st = (ref: string, folder = p): { epic: St; output: St } => (bead(d, ref, folder) as unknown as { approvals: { epic: St; output: St } }).approvals;
    const state = (ref: string, point: 'epic' | 'output', folder = p): string | null => st(ref, folder)?.[point]?.state ?? null;
    const BY_RESULT: Record<string, string> = { pass: 'approved', pending: 'waiting', rejected: 'rejected', stale: 'changed', missing: 'not_asked' };
    for (const [ref, rec, want] of CASES) {
      eq([state(ref, 'epic'), state(ref, 'output')], [want, want], `board-approval R-1: ${ref} gives ${want} for both points`);
      for (const [point, work, hash] of [['epic', ref, epicHash(ref)], ['output', `pk-${ref}`, outHash(ref)]] as const) {
        const gate = approvalCheck(w.kg(p), point, work, hash).status;
        eq([gate, state(ref, point)], [ref, BY_RESULT[gate]], `board-approval R-4: ${ref} ${point}: the board's state agrees with the gate's check`);
      }
      eq(st(ref)?.epic?.reason ?? '', rec?.reason ?? '', `board-approval R-1: ${ref} carries the reason of a rejection only`);
    }
    eq([state('open-edit', 'epic'), state('rej-edit', 'epic'), st('rej-edit')?.epic?.reason, state('asked-again', 'epic')], ['changed', 'rejected', 'no', 'waiting'], 'board-approval E-1: edited while asked is changed, a rejection stands, a new question waits');
    eq([state('no-packet', 'epic'), state('steps-away', 'epic'), state('steps-answered', 'epic'), state('steps-dropped', 'epic')], ['not_asked', 'unknown', 'approved', 'not_asked'], 'board-approval E-2: step beads without a packet are unknown unless a record is here; dropped steps do not count');
    eq(['no-packet', 'steps-away'].map(r => st(r)?.output ?? null), [null, null], 'board-approval R-3: no packet folder: no output state');
    eq([state('urgent', 'epic'), state('urgent', 'output'), state('urgent-ok', 'epic')], ['urgent', 'urgent', 'approved'], 'board-approval E-3: an urgent packet with no record, and with an approved one');
    eq([state('no-output', 'output'), state('reopened', 'epic'), state('not-synced', 'epic')], ['not_asked', 'approved', 'unknown'], 'board-approval R-1: no output contract yet; a reopened bead; a bead not in the sync files');
    eq(st('done'), { epic: null, output: null }, 'board-approval R-3: a closed bead has no state');
    eq(st('ag-1', agent), { epic: null, output: null }, 'board-approval R-3: an agent point has no state');
    eq([state('mx-1', 'epic', mixed), st('mx-1', mixed).output], ['not_asked', null], 'board-approval R-3: each point is judged by its own setting');
    eq([state('br-1', 'epic', broken), state('br-1', 'output', broken)], ['unknown', 'unknown'], 'board-approval E-4: a broken template set is unknown');
    const dflt = (point: 'epic' | 'output'): string | null => (PR_DEFAULTS.approvals[point] === 'owner' ? 'not_asked' : null);
    eq([state('bs-1', 'epic', badSettings), state('bs-1', 'output', badSettings), d.faults.length], [dflt('epic'), dflt('output'), 0], 'board-approval E-4: settings that do not parse count as the built-in defaults, and the board answers');
  }

  console.error('board-approval: a damaged approval record');
  {
    const w = world();
    const p = w.project('damaged');
    writeFileSync(join(w.kg(p), 'settings.json'), JSON.stringify({ pr: { approvals: { epic: 'owner', output: 'owner', handover: 'owner', release: 'agent' } } }));
    const other = w.project('fine');
    w.bead(p, 'dm-1'); w.bead(other, 'ok-1');
    // parses, has the schema and its id, but lacks the fields the judgement reads
    w.approval(p, 'deadbee1', { raw: JSON.stringify({ schema: 'kg-approval/1', id: 'deadbee1', kind: 'epic', work: 'dm-1', status: 'pending' }) });
    w.approval(p, 'deadbee2', { raw: JSON.stringify({ schema: 'kg-approval/1', id: 'deadbee2', kind: 'epic', work: 'dm-1', status: 'approved', asked_at: ago(HOUR) }) });
    renameSync(join(w.kg(p), 'state', 'approvals', 'deadbee1'), join(w.kg(p), 'state', 'approvals', 'deadbee1.json'));
    renameSync(join(w.kg(p), 'state', 'approvals', 'deadbee2'), join(w.kg(p), 'state', 'approvals', 'deadbee2.json'));
    let d: BoardData | null = null;
    let thrown = '';
    try { d = await read(w); } catch (e) { thrown = (e as Error).message; }
    assert(!!d && d.beads.some(b => b.ref === 'ok-1') && d.beads.some(b => b.ref === 'dm-1'), 'board-approval R-1: a damaged record does not stop the board', thrown);
  }

  console.error('R-11 source scan');
  {
        const files = readdirSync(join(REPO, 'src', 'board')).filter(f => f.endsWith('.ts')).map(f => join('board', f));
    files.push('project-missing.ts');
    assert(files.length > 1, 'src/board has source files');
    const bad = /\b(writeFile|writeFileSync|appendFile|appendFileSync|mkdir|mkdirSync|rename|renameSync|unlink|unlinkSync|rmSync|rmdir|copyFile|copyFileSync|createWriteStream|truncate|utimes|symlink|chmod)\b|\bopen(Sync)?\([^)]*['"][wax+]|activeTemplateSet|loadRegistry|registerProject|updateLastAccessed|discoverProject|ensureDaemon|readBead\b|\bfetch\(|http\.request|http\.get|https\.|net\.connect|net\.createConnection|\bdns\./;
    // port-file.ts is the one place that writes (the port kept in ~/.knowledge-graph/board.json): it may use writeFileSync, mkdirSync, renameSync and rmSync and nothing else on the list
    const portFile = join('board', 'port-file.ts');
    const scanFor = (f: string): RegExp => (f === portFile ? new RegExp(bad.source.replace('writeFileSync|', '').replace('mkdirSync|', '').replace('renameSync|', '').replace('rmSync|', '')) : bad);
    for (const f of files) {
      const text = readFileSync(join(REPO, 'src', f), 'utf-8').split('\n').filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
      const m = scanFor(f).exec(text);
      assert(!m, `src/${f} has no write call, forbidden helper or outgoing network call`, m ? `found ${m[0]}` : undefined);
    }
    assert(files.includes(portFile), 'the scan covers src/board/port-file.ts');
    // the scan still catches a planted write: any write call in another board file, and a fifth helper in port-file.ts
    for (const planted of ['writeFileSync(x, y)', 'mkdirSync(d)', 'appendFileSync(x, y)', 'unlinkSync(x)', 'createWriteStream(x)']) assert(scanFor(join('board', 'reader.ts')).test(planted), `the scan catches ${planted} in another board file`);
    for (const planted of ['appendFileSync(x, y)', 'unlinkSync(x)', 'copyFileSync(a, b)', 'createWriteStream(x)', 'writeFile(x, y)']) assert(scanFor(portFile).test(planted), `the scan catches ${planted} in port-file.ts`);
    for (const allowed of ['writeFileSync(x, y)', 'mkdirSync(d)', 'renameSync(a, b)', 'rmSync(x)']) assert(!scanFor(portFile).test(allowed), `the scan lets port-file.ts use ${allowed.split('(')[0]}`);
    // the file it writes is the board.json of the user's ~/.knowledge-graph, named in cli.ts and nowhere else
    const cliText = readFileSync(join(REPO, 'src', 'board', 'cli.ts'), 'utf-8');
    assert(/join\(homedir\(\), '\.knowledge-graph', 'board\.json'\)/.test(cliText) && files.filter(f => /board\.json/.test(readFileSync(join(REPO, 'src', f), 'utf-8').split('\n').filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n'))).join() === join('board', 'cli.ts'), 'the port file path is ~/.knowledge-graph/board.json, built in cli.ts only');
  }
}

main().catch(e => { console.error(e); failed++; }).finally(() => {
  for (const w of worlds) w.cleanup();
  console.error(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
});
