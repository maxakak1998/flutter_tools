#!/usr/bin/env npx tsx
/**
 * Closing a bead adds a trailing close note to its stored text; the change flow must read the bead without it
 * (Epic knowle-zgymje5), or the packet hash and the Epic review fingerprint change at the close and the gate fails V2 and V5.
 *   Part A: `withoutCloseNotes` on the six endings and the kept cases (loaded by dynamic import: a missing function fails here only)
 *   Part B: real closes through a temp daemon in four ways, read through the daemon and through the sync folder
 *   Part C: `runGate` and `hookDecision` on an autonomy packet and an urgent packet before and after a close
 * Needs `npm run build` (Part B). Fixture packets and a temp daemon; no model is ever started.
 */
import { existsSync, rmSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { startTempDaemon } from './fixtures/pr-daemon.js';
import { itemFiles } from './fixtures/sync-files.js';
import { makePrProject, makeGoodPacketCopy, writeCurrentVerdict, fakeReview, fakeReviews, epicOf, type GoodPacket } from './fixtures/pr-fixture.js';
import { hasRule, lacksRule } from './fixtures/rule-id.js';
import { readBeadFromDaemon, readBeadFromSync, splitBeadContent } from '../src/pr/bead.js';
import { sha256Hex } from '../src/pr/diff-hash.js';
import { hookDecision, runGate } from '../src/pr/gate.js';
import { diffHash } from '../src/pr/diff-hash.js';
import { packetHash } from '../src/pr/validation-rules.js';
import { openPacket, readPacket, writePacket } from '../src/pr/packet-store.js';
import { reviewsDir } from '../src/pr/agent-review.js';
import { getSetting } from '../src/pr/settings.js';
import { gitc } from './fixtures/pr-git.js';
import { beadDoneState } from '../src/promises.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const REPO = new URL('..', import.meta.url).pathname;
if (!existsSync(join(REPO, 'dist', 'cli.js'))) { assert(false, 'dist/cli.js exists (run npm run build)'); process.exit(1); }

const NOTES = {
  packet: 'Closed by Ann Lee on 2026-12-18: packet bulk-export passed the complete lint',
  merged: 'Closed by Ann Lee on 2026-12-18: work merged in another repository: https://github.com/acme/app/pull/12',
  none: 'Closed by Ann Lee on 2026-12-18 without a packet: the developer left',
  noneAsked: 'Closed by Ann Lee on 2026-12-18 without a packet (the person asked at 2026-12-18T01:02:03.000Z): the developer left',
  umbrella: 'Closed by Ann Lee on 2026-12-18 as an umbrella: children done: upcozm-aaa1111, upcozm-bbb2222',
  umbrellaAsked: 'Closed by Ann Lee on 2026-12-18 as an umbrella (the person asked at 2026-12-18T01:02:03Z): children done: upcozm-aaa1111',
  umbrellaCoverage: 'Closed by Ann Lee on 2026-12-18 as an umbrella (coverage review 0123456789ab passed): children done: upcozm-aaa1111, upcozm-bbb2222',
};
const BODY = 'Epic title\n\n# Problem\nOne by one today.\n\nA second paragraph.';

async function partA(): Promise<void> {
  console.error('\n📋 Part A: withoutCloseNotes');
  const mod = await import('../src/pr/bead.js') as { withoutCloseNotes?: (c: string) => string };
  const fn = mod.withoutCloseNotes;
  assert(typeof fn === 'function', 'R-1: src/pr/bead.ts exports withoutCloseNotes');
  if (typeof fn !== 'function') return;
  for (const [name, note] of Object.entries(NOTES)) {
    assert(fn(`${BODY}\n\n${note}`) === BODY, `R-1, E-3: the "${name}" ending is removed, the text before it byte for byte`);
  }
  assert(fn(`${BODY}\n\n${NOTES.packet}\n\n${NOTES.none}`) === BODY, 'E-1: two notes in a row (closed, reopened, closed again) are both removed');
  assert(fn(`Title only\n\n${NOTES.none}`) === 'Title only', 'E-4: a title-only bead read after its close is the title alone');
  assert(fn(BODY) === BODY, 'R-2: a text with no note comes back unchanged');
  const quoted = `${BODY}\n\n${NOTES.packet}\n\nAn author paragraph after it.`;
  assert(fn(quoted) === quoted, 'R-2, E-2: a note-shaped line that is not at the end stays');
  const lookalike = `${BODY}\n\nClosed by the board on Friday, as usual.`;
  assert(fn(lookalike) === lookalike, 'R-2: a last paragraph that starts "Closed by" but has no ending stays');
  const glued = `${BODY}\n${NOTES.packet}`;
  assert(fn(glued) === glued, 'R-2: a note with no blank line before it stays');
  const twoLines = `${BODY}\n\n${NOTES.packet}\nand more text`;
  assert(fn(twoLines) === twoLines, 'R-2: a note followed by more lines in its paragraph stays');
}

type Closed = { ref: string; before: ReturnType<typeof snap>; after: ReturnType<typeof snap> };
const snap = (b: { title: string; description: string; contentSha256: string } | null | undefined) => ({ title: b?.title, description: b?.description, sha: b?.contentSha256 });

async function partB(): Promise<void> {
  console.error('\n📋 Part B: real closes through a temp daemon');
  const fx = makePrProject({ prefix: 'kg-close-note-' });
  const d = await startTempDaemon(fx.root);
  const project = { kgDir: fx.kgDir, projectId: JSON.parse(readFileSync(join(fx.kgDir, 'config.json'), 'utf-8')).project_id as string };
  try {
    const mk = async (title: string, description?: string): Promise<string> =>
      (await d.rpc('issue_create', { title, ...(description ? { description } : {}) }) as { issue_ref: string }).issue_ref;
    const viaDaemon = async (ref: string) => snap(await readBeadFromDaemon(project, ref, d.sessionId));
    const close = async (ref: string, params: Record<string, unknown>): Promise<void> => { await d.rpc('issue_close', { issue_ref: ref, closed_by: 'Ann Lee', ...params }); };
    const kids = [await mk('Child one', 'first child body'), await mk('Child two', 'second child body')];
    const ways: Array<[string, string, Record<string, unknown>]> = [
      ['packet proof', 'bead one', { packet_lint_passed: true, packet_id: 'bulk-export' }],
      ['merged elsewhere', 'bead two', { merged_change: 'https://github.com/acme/app/pull/12' }],
      ['without a packet', 'bead three', { no_packet_reason: 'the developer left' }],
      ['as an umbrella', 'bead four', { umbrella_children: kids }],
      ['as an umbrella (coverage review)', 'bead five', { umbrella_children: kids, coverage_review: '0123456789ab' }],
    ];
    const closed: Closed[] = [];
    const states: Array<[string, string]> = [];
    for (const [name, title, params] of ways) {
      const ref = await mk(title, `# Problem\nBody of ${title}.\n\nSecond paragraph.`);
      const before = await viaDaemon(ref);
      await close(ref, params);
      const after = await viaDaemon(ref);
      closed.push({ ref, before, after });
      states.push([name, ref]);
      assert(before.sha !== undefined && JSON.stringify(before) === JSON.stringify(after), `R-3: ${name}: title, description and hash read through the daemon are the same after the close`, JSON.stringify({ before, after }));
      const shown = await d.rpc('issue_show', { issue_ref: ref }) as { issue: { description: string } };
      assert(/\n\nClosed by Ann Lee on \d{4}-\d{2}-\d{2}[^\n]*$/.test(shown.issue.description), `R-4: ${name}: issue_show still ends with the close note`, shown.issue.description.slice(-160));
    }
    // title only bead (E-4)
    const bare = await mk('Title only bead');
    const bareBefore = await viaDaemon(bare);
    await close(bare, { no_packet_reason: 'no description at all' });
    const bareAfter = await viaDaemon(bare);
    assert(bareBefore.sha !== undefined && JSON.stringify(bareBefore) === JSON.stringify(bareAfter) && bareAfter.description === '', 'E-4: a title-only bead reads as the title alone after the close', JSON.stringify({ bareBefore, bareAfter }));
    // close, reopen, close again (E-1)
    const again = await mk('Closed twice', 'Body of the twice closed bead.');
    const againBefore = await viaDaemon(again);
    await close(again, { no_packet_reason: 'first close' });
    await d.rpc('issue_update', { issue_ref: again, status: 'open' });
    await close(again, { packet_lint_passed: true, packet_id: 'second-close' });
    assert(JSON.stringify(againBefore) === JSON.stringify(await viaDaemon(again)), 'R-3, E-1: after a close, a reopen and a second close the hash is the first one', JSON.stringify(await viaDaemon(again)));
    // raw packet id with a line break (E-8)
    const raw = await mk('Raw close', 'Body of the raw close.');
    const rawBefore = await viaDaemon(raw);
    await close(raw, { packet_lint_passed: true, packet_id: 'line one\nline two\n\nline three' });
    const rawShown = await d.rpc('issue_show', { issue_ref: raw }) as { issue: { description: string } };
    const lastPara = rawShown.issue.description.split('\n\n').pop() ?? '';
    assert(lastPara.startsWith('Closed by Ann Lee on') && !lastPara.includes('\n') && lastPara.includes('packet line one line two line three passed'), 'R-10, E-8: a packet id holding line breaks gives a one-line note', JSON.stringify(rawShown.issue.description.slice(-200)));
    assert(JSON.stringify(rawBefore) === JSON.stringify(await viaDaemon(raw)), 'E-8: the read removes that note', JSON.stringify(await viaDaemon(raw)));

    // the sync folder after the daemon has stopped
    await d.stop();
    for (const c of closed) {
      assert(JSON.stringify(c.before) === JSON.stringify(snap(readBeadFromSync(fx.kgDir, c.ref))), `R-3: the sync folder gives the pre-close hash for ${c.ref}`, JSON.stringify(snap(readBeadFromSync(fx.kgDir, c.ref))));
    }
    for (const [name, ref, before] of [['title only', bare, bareBefore], ['closed, reopened, closed again', again, againBefore], ['raw packet id', raw, rawBefore]] as Array<[string, string, ReturnType<typeof snap>]>) {
      assert(JSON.stringify(before) === JSON.stringify(snap(readBeadFromSync(fx.kgDir, ref))), `R-3, E-1, E-4, E-8: the sync folder gives the pre-close hash for the ${name} bead`, JSON.stringify(snap(readBeadFromSync(fx.kgDir, ref))));
    }
    const dir = join(fx.kgDir, 'sync', 'chunks');
    const fileOf = (ref: string): { content: string } => {
      for (const n of itemFiles(dir)) { const f = JSON.parse(readFileSync(join(dir, n), 'utf-8')); if (f.issue_ref === ref) return f; }
      throw new Error(`no sync file for ${ref}`);
    };
    assert(closed.every(c => /Closed by Ann Lee on/.test(fileOf(c.ref).content)), 'R-4: the sync files still hold the close note');
    // kg promises reads the note (R-4); the board reader has its own test (scripts/board-reader-test.ts, EV-6)
    const state = beadDoneState(fx.kgDir, closed[1].ref);
    assert(state.done === true && state.text.includes('merged elsewhere'), 'R-4: kg promises still counts a bead closed as merged elsewhere as done', JSON.stringify(state));
    const stateNone = beadDoneState(fx.kgDir, closed[2].ref);
    assert(stateNone.done === false && stateNone.text.includes('closed without a packet (the developer left)'), 'R-4: kg promises still reads the reason of a bead closed without a packet', JSON.stringify(stateNone));
  } finally {
    await d.stop().catch(() => undefined);
    fx.cleanup();
  }
}

async function addNote(g: GoodPacket, note: string): Promise<{ raw: string }> {
  const file = join(g.kgDir, 'sync', 'chunks', `${g.beadRef}.json`);
  const f = JSON.parse(readFileSync(file, 'utf-8'));
  f.content = `${f.content}\n\n${note}`;
  f.version = Number(f.version) + 1;
  f.issue_status = 'closed';
  writeFileSync(file, JSON.stringify(f, null, 2));
  return { raw: f.content };
}

const ruleLines = (x: { lines: string[] }): string => x.lines.join('\n');

async function partC(): Promise<void> {
  console.error('\n📋 Part C: the gate and the hook across a close');
  const userFileOf = (g: GoodPacket): string => join(g.home, '.knowledge-graph', 'knowledge.json');
  const autonomy = (g: GoodPacket): void => { const q = readPacket(g.dir); q.review_mode = 'agent'; q.author_model = 'sonnet'; writePacket(g.dir, q); };
  const recordCurrent = async (g: GoodPacket): Promise<void> => {
    const set = g.set();
    const { readBead } = await import('../src/pr/bead.js');
    const bead = (await readBead(g.project(), g.beadRef, '')).bead;
    if (!bead) throw new Error('fixture bead missing');
    await writeCurrentVerdict(g, { model: 'opus' });
    fakeReviews(g, set, bead);
  };
  const gate = (g: GoodPacket) => runGate({ root: g.root, sessionId: '', userFile: userFileOf(g), env: {} });
  const hook = (g: GoodPacket) => hookDecision({ command: 'gh pr merge 1', cwd: g.root, sessionId: '' }, { userFile: userFileOf(g), env: {} });

  // R-5: a passing autonomy packet still passes after its bead gains a close note
  const g = await makeGoodPacketCopy({ prefix: 'kg-close-hash-a-' });
  try {
    autonomy(g);
    await recordCurrent(g);
    // the hook finds change #1 by its address: the remote names the repository, the packet and its evidence file hold the address
    const url = 'https://github.com/acme/app/pull/1';
    gitc(g.root, 'push', '-q', '-u', 'origin', g.branch); // the hook judges a pushed branch (S2)
    gitc(g.root, 'remote', 'set-url', 'origin', 'https://github.com/acme/app.git');
    const rec = readPacket(g.dir); rec.change.url = url; rec.change.opened_at = new Date().toISOString(); writePacket(g.dir, rec);
    const ev = join(g.dir, 'EVIDENCE.md');
    writeFileSync(ev, readFileSync(ev, 'utf-8').split('\n').map(l => (l.includes(g.branch) ? l.replace(g.branch, url) : l)).join('\n'));
    let x = await gate(g);
    assert(x.exitCode === 0, 'baseline: the autonomy packet passes the gate', ruleLines(x));
    await addNote(g, NOTES.packet);
    x = await gate(g);
    assert(x.exitCode === 0 && lacksRule(ruleLines(x), 'V2') && lacksRule(ruleLines(x), 'V5'), 'R-5: after the close the gate has no V2 and no V5', ruleLines(x));
    const h = await hook(g);
    assert(h.code === 0 && lacksRule(h.lines.join('\n'), 'V2') && lacksRule(h.lines.join('\n'), 'V5'), 'R-5: the hook for `gh pr merge 1` passes after the close', h.lines.join('\n'));
  } finally { g.cleanup(); }

  // R-6, E-2: a real edit of the Epic is still caught, with and without a note after the edit
  const e = await makeGoodPacketCopy({ prefix: 'kg-close-hash-b-' });
  try {
    autonomy(e);
    await recordCurrent(e);
    const file = join(e.kgDir, 'sync', 'chunks', `${e.beadRef}.json`);
    const f = JSON.parse(readFileSync(file, 'utf-8'));
    f.content = `${f.content}\n\nAn added paragraph of the author.`; f.version = Number(f.version) + 1;
    writeFileSync(file, JSON.stringify(f, null, 2));
    let x = await gate(e);
    assert(hasRule(ruleLines(x), 'V2') && hasRule(ruleLines(x), 'V5'), 'R-6: a real edit of the Epic gives V2 and V5', ruleLines(x));
    await addNote(e, NOTES.none);
    x = await gate(e);
    assert(hasRule(ruleLines(x), 'V2') && hasRule(ruleLines(x), 'V5'), 'R-6: the same edit followed by a close note still gives V2 and V5', ruleLines(x));
  } finally { e.cleanup(); }

  // E-7: records made while the bead already held a note (the old reading) are stale after the fix
  const o = await makeGoodPacketCopy({ prefix: 'kg-close-hash-c-' });
  try {
    autonomy(o);
    const { raw } = await addNote(o, NOTES.packet);
    const opened = await openPacket({ root: o.root, packetId: o.id, sessionId: '', userFile: userFileOf(o), env: {} });
    const oldSha = sha256Hex(raw);
    const oldBead = splitBeadContent(raw);
    await writeCurrentVerdict(o, { model: 'opus', packet_hash: packetHash(opened, oldSha) });
    rmSync(reviewsDir(o.kgDir), { recursive: true, force: true }); // the fixture's own review of the clean text would match the note-free reading
    fakeReview(o.kgDir, 'epic', epicOf(o.set(), oldBead.title, oldBead.description));
    const out = readFileSync(join(o.dir, 'OUTPUT.md'), 'utf-8');
    fakeReview(o.kgDir, 'output', out);
    const x = await gate(o);
    const t = ruleLines(x);
    assert(hasRule(t, 'V2') && t.includes('kg change gate'), 'E-7: a verdict made over the note-bearing text gives V2 naming `kg change gate`', t);
    assert(hasRule(t, 'V5') && t.includes('kg change epic review'), 'E-7: an Epic review made over the note-bearing text gives V5 naming `kg change epic review`', t);
  } finally { o.cleanup(); }

  // E-10: an urgent packet's person review
  const u = await makeGoodPacketCopy({ prefix: 'kg-close-hash-d-' });
  try {
    const record = async (rawSha?: string): Promise<void> => {
      const opened = await openPacket({ root: u.root, packetId: u.id, sessionId: '', userFile: userFileOf(u), env: {} });
      const { readBead } = await import('../src/pr/bead.js');
      const bead = (await readBead(u.project(), u.beadRef, '')).bead;
      const remote = String(getSetting(opened.settings, 'pr.remote'));
      const p = readPacket(u.dir);
      p.urgent = { words: 'urgent: fix it', at: new Date().toISOString(), sha256: 'a'.repeat(64) };
      p.review = { words: 'ok, merge it', at: new Date().toISOString(), packet_hash: packetHash(opened, rawSha ?? bead?.contentSha256 ?? null), diff_hash: diffHash(u.root, remote, u.target).hash } as never;
      writePacket(u.dir, p);
    };
    await record();
    let x = await gate(u);
    assert(lacksRule(ruleLines(x), 'U1') && lacksRule(ruleLines(x), 'U2'), 'E-10: the person review recorded before the close is baseline-clean', ruleLines(x));
    await addNote(u, NOTES.packet);
    x = await gate(u);
    assert(lacksRule(ruleLines(x), 'U2'), 'E-10: the same review still passes U2 after the close', ruleLines(x));
    const raw = JSON.parse(readFileSync(join(u.kgDir, 'sync', 'chunks', `${u.beadRef}.json`), 'utf-8')).content as string;
    await record(sha256Hex(raw));
    x = await gate(u);
    const t = ruleLines(x);
    assert(hasRule(t, 'U2') && t.includes('kg change export') && t.includes('kg change review --person'), 'E-10: a review recorded over the note-bearing text gives U2 naming the export and `kg change review --person`', t);
  } finally { u.cleanup(); }
}

try {
  await partA();
  await partB();
  await partC();
} catch (err) {
  console.error(`  💥 ${err instanceof Error ? err.stack : err}`); failed++;
}
console.error(`\n📊 Results: ${passed} passed, ${failed} failed\n`);
process.exit(failed > 0 ? 1 : 0);
