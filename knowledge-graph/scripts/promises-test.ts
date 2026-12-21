#!/usr/bin/env npx tsx
/**
 * Open promises (Epic knowle-n53hs7h): decisions whose promised work is not done. Fixture sync folders, no daemon,
 * no Ollama.
 *   Part A (T-2.1): the reader and its done-bead rule (src/promises.ts).
 *   Part B (T-2.1): `kg promises` text and JSON through the built CLI (needs `npm run build`).
 *   Part W (packet dogfood6b, E-3): a broken item file is named by a warning, in `kg promises` and in `decision_promises`.
 *   Part C (T-2.2): the `Open promises: N | list: kg promises` line of `kg prime`.
 * Usage: npx tsx scripts/promises-test.ts [A|B|C]   (no argument: every part)
 */
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, realpathSync } from 'fs';
import { join, dirname } from 'path';
import { tmpdir } from 'os';
import { fileURLToPath } from 'url';
import { randomUUID } from 'crypto';
import { execFileSync, spawn, spawnSync } from 'child_process';
import { makePrProject } from './fixtures/pr-fixture.js';
import { startTempDaemon } from './fixtures/pr-daemon.js';
import { openPromises, formatPromises, beadDoneState } from '../src/promises.js';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

class Fx {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'kg-promises-')));
  kgDir = join(this.root, '.knowledge-graph');
  private n = 0;
  constructor(sync = true) {
    mkdirSync(join(this.kgDir, 'data'), { recursive: true });
    writeFileSync(join(this.kgDir, 'config.json'), JSON.stringify({
      version: 1, project_id: randomUUID(), project_name: 'promises-test', created_at: new Date().toISOString(),
      daemon: { port_range_start: 0, idle_timeout_ms: 60_000 }, overrides: {},
    }));
    if (sync) { mkdirSync(join(this.kgDir, 'sync', 'chunks'), { recursive: true }); mkdirSync(join(this.kgDir, 'sync', 'edges'), { recursive: true }); }
  }
  private put(sub: string, name: string, body: object): void { writeFileSync(join(this.kgDir, 'sync', sub, `${name}.json`), JSON.stringify(body)); }
  decision(id: string, summary: string, tags: string[], extra: Record<string, unknown> = {}): string {
    this.put('chunks', id, { sync_id: id, category: 'decision', summary, content: summary, tags, lifecycle: 'active', created_at: `2026-12-1${(this.n++ % 9)}T10:00:00.000Z`, issue_ref: '', ...extra });
    return id;
  }
  bead(ref: string, status: string, tags: string[] = [], content = 'Title\n\nbody'): void {
    this.put('chunks', `bead-${ref.replace(/\//g, '_')}`, { sync_id: `bead-${ref}`, category: 'issue', summary: ref, content, tags, issue_ref: ref, issue_status: status, lifecycle: 'active' });
  }
  step(epic: string, tid: string, status: string, dropped = false): void { this.bead(`${epic}/pkt/${tid}`, status, dropped ? ['pr-step', 'pr-step-dropped'] : ['pr-step']); }
  supersedes(from: string, to: string): void { this.put('edges', `e-${from}-${to}`, { from_sync_id: from, relation: 'supersedes', to_sync_id: to }); }
  done(epic: string): void { this.bead(epic, 'closed'); this.step(epic, 'T-1', 'closed'); }
  cleanup(): void { rmSync(this.root, { recursive: true, force: true }); }
}
const ids = (fx: Fx) => openPromises(fx.kgDir).map(p => p.id);

function partA(): void {
  console.error('\n📋 Part A: the reader (T-2.1)');
  const fx = new Fx();
  try {
    fx.decision('d-nowork', 'No work field', []);
    fx.decision('d-none', 'Promises nothing', ['work:none']);
    fx.done('kg-done'); fx.decision('d-done', 'Work is done', ['work:kg-done']);
    fx.bead('kg-open', 'open'); fx.decision('d-open', 'Bead still open', ['work:kg-open']);
    fx.bead('kg-nosteps', 'closed'); fx.decision('d-nosteps', 'Closed with no steps', ['work:kg-nosteps']);
    fx.bead('kg-openstep', 'closed'); fx.step('kg-openstep', 'T-1', 'closed'); fx.step('kg-openstep', 'T-2', 'open');
    fx.decision('d-openstep', 'A step is open', ['work:kg-openstep']);
    fx.bead('kg-dropped', 'closed'); fx.step('kg-dropped', 'T-1', 'closed', true); fx.step('kg-dropped', 'T-2', 'closed', true);
    fx.decision('d-dropped', 'All steps dropped', ['work:kg-dropped']);
    fx.bead('kg-nopacket', 'closed', ['closed-no-packet'], 'Title\n\nbody\n\nClosed by Ann on 2026-12-15 without a packet: the developer left');
    fx.step('kg-nopacket', 'T-1', 'closed');
    fx.decision('d-nopacket', 'Closed without a packet', ['work:kg-nopacket']);
    fx.bead('kg-elsewhere', 'closed', ['closed-elsewhere'], 'Title\n\nbody\n\nClosed by Ann on 2026-12-16: work merged in another repository: https://gitlab.com/a/b/-/merge_requests/1');
    fx.decision('d-elsewhere', 'Done in another repository', ['work:kg-elsewhere']);
    fx.bead('kg-elsewhere-open', 'open', ['closed-elsewhere']);
    fx.decision('d-elsewhere-open', 'Reopened, a stale tag', ['work:kg-elsewhere-open']);
    fx.decision('d-missing', 'Bead not synced', ['work:kg-ghost']);
    fx.decision('d-oneof', 'One done one open', ['work:kg-done', 'work:kg-open']);
    fx.decision('d-superseded', 'Old and replaced', []); fx.decision('d-newer', 'Newer decision', ['work:none']); fx.supersedes('d-newer', 'd-superseded');
    fx.decision('d-refuted', 'Refuted', [], { lifecycle: 'refuted' });
    fx.decision('d-archived', 'Archived version', ['archived']);
    fx.bead('kg-reopened', 'open'); fx.step('kg-reopened', 'T-1', 'closed'); fx.decision('d-reopened', 'Reopened bead', ['work:kg-reopened']);
    const got = ids(fx);
    const expected = ['d-nowork', 'd-open', 'd-nosteps', 'd-openstep', 'd-dropped', 'd-nopacket', 'd-missing', 'd-reopened', 'd-elsewhere-open'];
    assert(JSON.stringify([...got].sort()) === JSON.stringify([...expected].sort()), 'exactly the open promises, E-2, E-3, E-6', got.join(','));
    const by = (id: string) => openPromises(fx.kgDir).find(p => p.id === id)!;
    assert(by('d-nowork').reason.includes('no work field'), 'reason: no work field');
    assert(by('d-open').reason.includes('kg-open') && by('d-open').reason.includes('open'), 'reason names the open bead');
    assert(by('d-nosteps').reason.includes('closed without steps'), 'reason: closed without steps');
    assert(by('d-openstep').reason.includes('open step'), 'reason: closed with an open step');
    assert(by('d-dropped').reason.includes('dropped'), 'E-2: all steps dropped is open, reason says dropped');
    assert(by('d-nopacket').reason.includes('without a packet') && by('d-nopacket').reason.includes('the developer left'), 'reason: closed without a packet, with its reason', by('d-nopacket').reason);
    assert(by('d-missing').reason.includes('kg-ghost') && by('d-missing').reason.includes('missing'), 'reason: bead missing');
    assert(!ids(fx).includes('d-done') && !ids(fx).includes('d-none'), 'a done bead and work:none are never open');
    assert(!ids(fx).includes('d-elsewhere'), 'a closed bead tagged closed-elsewhere is done without step beads (E-10)');
    assert(by('d-elsewhere-open').reason.includes('open'), 'an open bead is not done whatever its tags hold');
  } finally { fx.cleanup(); }

  const fx2 = new Fx();
  try {
    fx2.done('kg-a'); fx2.decision('d-two', 'Two beads, one done', ['work:kg-a', 'work:kg-b']);
    assert(ids(fx2).length === 0, 'E-2: a decision with one done bead and one open one is kept (not open)');
    fx2.decision('d-1', 'First', [], {});
    const p = openPromises(fx2.kgDir)[0];
    assert(p.id === 'd-1' && /^2026-12-\d\d$/.test(p.date) && p.summary === 'First', 'fields: id, date, summary');
    assert(formatPromises(openPromises(fx2.kgDir)).includes('d-1'.slice(0, 8)) && formatPromises([]).trim() === 'no open promises', 'format: id, and "no open promises" when empty');
  } finally { fx2.cleanup(); }

  const fx3 = new Fx(false);
  try { assert(openPromises(fx3.kgDir).length === 0, 'E-3: a missing sync folder gives no promises'); } finally { fx3.cleanup(); }
}

function cli(fx: Fx, args: string[], command = 'promises') {
  return spawnSync(process.execPath, [join(REPO, 'dist', 'cli.js'), command, ...args], {
    cwd: fx.root, encoding: 'utf-8',
    env: { ...process.env, HOME: fx.root, CLAUDE_PROJECT_DIR: '', CLAUDE_CODE_SESSION_ID: '', KG_SESSIONS_DIR: join(fx.root, '.sessions') },
  });
}

function partB(): void {
  console.error('\n📋 Part B: kg promises through the built CLI (T-2.1)');
  const fx = new Fx();
  try {
    let r = cli(fx, []);
    assert(r.status === 0 && r.stdout.trim() === 'no open promises', 'E-3: an empty sync folder prints no open promises, exit 0', r.stdout + r.stderr);
    fx.decision('abcd1234-0000', 'Add the exporter', []);
    fx.bead('kg-open', 'open'); fx.decision('ef567890-1111', 'Build the report', ['work:kg-open']);
    fx.decision('none00000-2', 'Nothing promised', ['work:none']);
    r = cli(fx, []);
    assert(r.status === 0 && r.stdout.includes('abcd1234') && r.stdout.includes('Add the exporter') && r.stdout.includes('no work field') && r.stdout.includes('ef567890') && !r.stdout.includes('none0000'), 'text: id, date, summary, reason per open promise', r.stdout);
    r = cli(fx, ['--json']);
    const j = JSON.parse(r.stdout) as Array<{ id: string; date: string; summary: string; reason: string }>;
    assert(r.status === 0 && j.length === 2 && j.every(p => p.id && p.date && p.summary && p.reason), 'json: the same list with id, date, summary, reason', r.stdout);
    assert(cli(fx, ['--bogus']).status === 2, 'unknown flag is a usage error');
    fx.bead('kg-else', 'closed', ['closed-elsewhere'], 'T\n\nb\n\nClosed by Ann on 2026-12-16: work merged in another repository: https://github.com/o/a/pull/3');
    fx.decision('else0000-3333', 'Merged elsewhere', ['work:kg-else']);
    r = cli(fx, []);
    assert(r.status === 0 && !r.stdout.includes('else0000') && !r.stdout.includes('Merged elsewhere'), 'E-10: through the built CLI, a decision whose bead closed elsewhere is gone from the list', r.stdout);
    r = cli(fx, ['--json']);
    assert(!r.stdout.includes('else0000'), 'E-10: and from the json list');
  } finally { fx.cleanup(); }
}

/** Two open promises, one cut-off item file, one item file holding `[]`, one broken edge file and a `.DS_Store`. */
function writeBrokenSync(chunks: string, edges: string): void {
  const dec = (id: string, summary: string): void => writeFileSync(join(chunks, `${id}.json`), JSON.stringify({ sync_id: id, category: 'decision', summary, content: summary, tags: [], lifecycle: 'active', created_at: '2026-12-10T10:00:00.000Z', issue_ref: '' }));
  mkdirSync(chunks, { recursive: true }); mkdirSync(edges, { recursive: true });
  dec('aaaa1111-0000', 'First promise'); dec('bbbb2222-0000', 'Second promise');
  writeFileSync(join(chunks, 'cut-off.json'), '{"sync_id": "cc');
  writeFileSync(join(chunks, 'array.json'), '[]');
  writeFileSync(join(edges, 'cut-edge.json'), '{"from_sync_id"');
  writeFileSync(join(chunks, '.DS_Store'), 'x');
}

async function partW(): Promise<void> {
  console.error('\n📋 Part W: a broken item file is named (packet dogfood6b, E-3)');
  const fx = new Fx();
  try {
    writeBrokenSync(join(fx.kgDir, 'sync', 'chunks'), join(fx.kgDir, 'sync', 'edges'));
    const r = cli(fx, []);
    const warnings = r.stderr.split('\n').filter(l => l.startsWith('warning:'));
    assert(r.status === 0 && r.stdout.includes('aaaa1111') && r.stdout.includes('bbbb2222') && !r.stdout.includes('warning'), 'kg promises lists both promises on stdout, exit 0', r.stdout + r.stderr);
    assert(warnings.length === 2, 'kg promises prints exactly two warnings on stderr', r.stderr);
    assert(warnings.some(w => w.startsWith('warning: .knowledge-graph/sync/chunks/cut-off.json does not parse (') && w.includes('a decision or bead in it is not read')), 'the cut-off file is named with its parse message', r.stderr);
    assert(warnings.some(w => w.startsWith('warning: .knowledge-graph/sync/chunks/array.json is not a JSON object')), 'the [] file is named as not a JSON object', r.stderr);
    assert(warnings.length === 2 && warnings.every(w => w.includes('| fix: restore a good copy from git history')), 'each warning carries the fix', r.stderr);
    assert(!r.stderr.includes('cut-edge') && !r.stderr.includes('DS_Store'), 'a broken link file and a .DS_Store give no warning', r.stderr);
    const j = cli(fx, ['--json']);
    assert(j.status === 0 && JSON.parse(j.stdout).length === 2, '--json stdout is the same list, still valid JSON', j.stdout);
  } finally { fx.cleanup(); }

  // decision_promises through a real MCP client process
  const px = makePrProject({ prefix: 'kg-promises-mcp-' });
  const d = await startTempDaemon(px.root);
  const env = { ...process.env, HOME: px.home, KG_SESSIONS_DIR: join(px.root, '..', 'sessions'), CLAUDE_CODE_SESSION_ID: 'S', CLAUDE_PROJECT_DIR: '' } as NodeJS.ProcessEnv;
  const child = spawn(process.execPath, [join(REPO, 'dist', 'cli.js'), 'serve'], { cwd: px.root, env, stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = '';
  child.stdout.on('data', (x) => { buf += x.toString(); });
  const lines = (): any[] => buf.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  const send = (o: unknown): void => { child.stdin.write(JSON.stringify(o) + '\n'); };
  const waitFor = async (cond: () => boolean): Promise<void> => { const end = Date.now() + 30000; while (Date.now() < end && !cond()) await new Promise(r => setTimeout(r, 100)); };
  try {
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 't', version: '0' } } });
    await waitFor(() => lines().some(m => m.id === 1));
    send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    const kg = join(px.root, '.knowledge-graph');
    writeBrokenSync(join(kg, 'sync', 'chunks'), join(kg, 'sync', 'edges'));
    send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'decision_promises', arguments: {} } });
    await waitFor(() => lines().some(m => m.id === 2));
    const res = lines().find(m => m.id === 2)?.result;
    const text: string[] = (res?.content ?? []).map((c: { text: string }) => c.text);
    const list = text[0] ? JSON.parse(text[0]) : null;
    const ids2 = JSON.stringify(list).includes('aaaa1111') && JSON.stringify(list).includes('bbbb2222');
    assert(text.length === 3 && ids2 && !res?.isError, 'decision_promises: the same JSON result plus two more text blocks', JSON.stringify(res).slice(0, 400));
    assert(text.length === 3 && text.slice(1).every(t => t.startsWith('warning: .knowledge-graph/sync/chunks/')) && text.slice(1).some(t => t.includes('cut-off.json does not parse (')) && text.slice(1).some(t => t.includes('array.json is not a JSON object')), 'decision_promises: one block per broken item file, not for the edge file', JSON.stringify(text.slice(1)));
  } finally {
    child.kill('SIGTERM');
    await d.stop();
    px.cleanup();
  }
}

function partC(): void {
  console.error('\n📋 Part C: the kg prime line (T-2.2)');
  const prime = (fx: Fx, source: string): string => {
    const out = execFileSync(process.execPath, [join(REPO, 'dist', 'cli.js'), 'prime'], {
      input: JSON.stringify({ source, session_id: 'prime-promises-test' }), cwd: fx.root, encoding: 'utf-8',
      env: { ...process.env, HOME: fx.root, KG_SESSIONS_DIR: join(fx.root, '.sessions'), CLAUDE_PROJECT_DIR: fx.root },
    });
    const json = out.trim().split('\n').filter(l => l.startsWith('{')).pop() ?? '{}';
    return (JSON.parse(json).hookSpecificOutput?.additionalContext as string) ?? out;
  };
  const fx = new Fx();
  try {
    for (const s of ['startup', 'clear', 'resume']) assert(!prime(fx, s).includes('Promises:'), `no promises: nothing printed on ${s}`);
    fx.decision('d1', 'One', []); fx.decision('d2', 'Two', []);
    fx.decision('d3', 'Fine', ['work:none']);
    for (const s of ['startup', 'clear', 'resume']) {
      const t = prime(fx, s);
      assert(t.includes('Promises: 2 open (kg promises)') && t.split('Promises:').length === 2, `2 open promises: one line on ${s}`, t.slice(-300));
    }
  } finally { fx.cleanup(); }
}

function partU(): void {
  console.error('\n📋 Part U: an umbrella bead counts done through its recorded children (Epic knowle-z2lrhvq, R-12)');
  const fx = new Fx();
  const umbrella = (ref: string, children: string[], extra: string[] = []): void => fx.bead(ref, 'closed', ['closed-umbrella', ...children.map(c => `umbrella-of:${c}`), ...extra]);
  try {
    fx.done('kg-a'); fx.done('kg-b');
    umbrella('kg-u', ['kg-a', 'kg-b']);
    fx.decision('d-u', 'The umbrella is promised', ['work:kg-u']);
    assert(!ids(fx).includes('d-u'), 'E-36: an umbrella closed over two done children counts done');
    assert(beadDoneState(fx.kgDir, 'kg-u').done && beadDoneState(fx.kgDir, 'kg-u').text === 'kg-u: done (umbrella)', 'beadDoneState exports the same rule');

    // E-38: a child reopened after the umbrella closed
    fx.bead('kg-b', 'open');
    assert(ids(fx).includes('d-u') && !beadDoneState(fx.kgDir, 'kg-u').done && beadDoneState(fx.kgDir, 'kg-u').text.includes('kg-b'), 'E-38: a child reopened: the umbrella no longer counts done and the text names the child');
    fx.done('kg-b');
    // a blocked_by edited after the close changes nothing: only the recorded tags decide
    fx.bead('kg-u', 'closed', ['closed-umbrella', 'umbrella-of:kg-a', 'umbrella-of:kg-b']);
    assert(!ids(fx).includes('d-u'), 'E-38: the recorded children decide, not a later blocked_by');
    // two umbrellas that list each other
    umbrella('kg-l1', ['kg-l2']); umbrella('kg-l2', ['kg-l1']);
    assert(!beadDoneState(fx.kgDir, 'kg-l1').done && !beadDoneState(fx.kgDir, 'kg-l2').done, 'E-38: two umbrellas listing each other: neither counts done (a loop)');
    // a done grandchild shared by two branches
    fx.done('kg-d'); umbrella('kg-b2', ['kg-d']); umbrella('kg-c2', ['kg-d']); umbrella('kg-top', ['kg-b2', 'kg-c2']);
    assert(beadDoneState(fx.kgDir, 'kg-top').done, 'E-38: a done grandchild shared by two branches still counts');
    // E-41: a child closed elsewhere, and a child that is itself a done umbrella
    fx.bead('kg-e', 'closed', ['closed-elsewhere']); umbrella('kg-top2', ['kg-e', 'kg-u']);
    assert(beadDoneState(fx.kgDir, 'kg-top2').done, 'E-41: children closed elsewhere or closed as umbrella count');
    // E-37: closed without a packet never counts; the line carries the person-asked part
    fx.bead('kg-np', 'closed', ['closed-no-packet'], 'T\n\nClosed by Ann on 2026-12-16 without a packet (the person asked at 2026-12-16T14:20:05.123Z): lost');
    assert(beadDoneState(fx.kgDir, 'kg-np').text === 'kg-np: closed without a packet (lost)', 'E-37: the reason shows through the (the person asked at) part', beadDoneState(fx.kgDir, 'kg-np').text);
    umbrella('kg-up', ['kg-np']);
    // a coverage-closed umbrella (Epic knowle-quswalr, R-10, E-9): the same tags, the same rule; a consent-closed one keeps today's count
    fx.done('kg-c1'); fx.done('kg-c2');
    fx.bead('kg-cov', 'closed', ['closed-umbrella', 'umbrella-of:kg-c1', 'umbrella-of:kg-c2'], 'T\n\nClosed by Ann on 2026-12-21 as an umbrella (coverage review 0123456789ab passed): children done: kg-c1, kg-c2');
    fx.bead('kg-con', 'closed', ['closed-umbrella', 'umbrella-of:kg-c1', 'umbrella-of:kg-c2'], 'T\n\nClosed by Ann on 2026-12-21 as an umbrella (the person asked at 2026-12-21T01:02:03Z): children done: kg-c1, kg-c2');
    assert(beadDoneState(fx.kgDir, 'kg-cov').done && beadDoneState(fx.kgDir, 'kg-con').done, 'R-10: a coverage-closed umbrella and a consent-closed one both count done while every child is done');
    fx.bead('kg-c2', 'open');
    assert(!beadDoneState(fx.kgDir, 'kg-cov').done && beadDoneState(fx.kgDir, 'kg-cov').text.includes('kg-c2') && !beadDoneState(fx.kgDir, 'kg-con').done, 'E-9: a child of a coverage-closed umbrella is reopened: not done, the text names the child');
    assert(!beadDoneState(fx.kgDir, 'kg-up').done, 'an umbrella over a child closed without a packet is not done');
  } finally { fx.cleanup(); }
}

const part = process.argv[2]?.toUpperCase();
if (!part || part === 'A') partA();
if (!part || part === 'B') partB();
if (!part || part === 'W') await partW();
if (!part || part === 'C') partC();
if (!part || part === 'U') partU();
console.error(`\n${failed ? '❌' : '✅'} promises-test: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
