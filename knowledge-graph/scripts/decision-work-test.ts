#!/usr/bin/env npx tsx
/**
 * Decision work field (Epic knowle-n53hs7h). Temp KuzuDB, fake embedder, no Ollama, no daemon.
 *   Part A (T-1.1): decision_record needs a work list (bead refs or "none"), validated before any write;
 *     open_bead creates the bead first.
 *   Part B (T-1.2): decision_set_work sets the field in place.
 *   Part E (knowle-1urqg80): a closed bead the work field names is linked, with one warning; the anchor still skips it.
 * Usage: npx tsx scripts/decision-work-test.ts [A|B|C|D|E]   (no argument: every part)
 */
import { mkdtempSync, rmSync, realpathSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { createStorage, type IStorage } from '../src/storage/interface.js';
import { EMBEDDING_DIMENSIONS } from '../src/types.js';
import { Linker } from '../src/engine/linker.js';
import { handleIssueCreate, autoLinkToIssue } from '../src/tools/issue.js';
import { handleDecisionRecord } from '../src/tools/decision.js';
import { handleStore } from '../src/tools/store.js';
import { parseSetArgs, expandSyncId, setLine } from '../src/promises-cli.js';
import { recordDecisionWithWork, handleDecisionSetWork, linkDecisionToBeads, WORK_FORMS_HINT, workOf } from '../src/tools/decision-work.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const V = new Array(EMBEDDING_DIMENSIONS).fill(0).map((_, j) => (j === 0 ? 1 : 0));

async function fixture(prefix: string, fn: (f: Fx) => Promise<void>): Promise<void> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  const storage = await createStorage('kuzu', join(root, 'data', 'knowledge'));
  const embedder = { embed: async () => V } as any;
  const linker = new Linker(storage, embedder);
  try { await fn({ storage, embedder, linker, dir: root }); } finally { await storage.close(); rmSync(root, { recursive: true, force: true }); }
}
interface Fx { storage: IStorage; embedder: any; linker: Linker; dir: string }

async function bead(f: Fx, title: string): Promise<string> {
  return (await handleIssueCreate(f.storage, f.embedder, f.linker, { title, description: 'text' }, 'kgtest', undefined, 0.88, 0.82, 0.55)).issue_ref;
}
const decisions = async (f: Fx) => f.storage.listChunks({ category: 'decision' }, 1000);
const issues = async (f: Fx) => (await f.storage.listChunks({ category: 'issue' }, 1000)).filter(c => !!c.issue_ref);

function rec(f: Fx, p: { work?: unknown; open_bead?: any; summary?: string }, failWrite = false) {
  return recordDecisionWithWork(
    f.storage, f.embedder, f.linker, { work: p.work as any, open_bead: p.open_bead }, 'kgtest',
    async (tags) => {
      if (failWrite) throw new Error('write blew up');
      return handleDecisionRecord(f.storage, f.embedder, f.linker, 'We decided X.', p.summary ?? 'Decision X', 'kg-test', ['decision', 'test'],
        undefined, undefined, undefined, undefined, 0.88, 0.3, undefined, undefined, undefined, tags);
    },
  );
}
async function refused(p: Promise<unknown>): Promise<string> {
  try { await p; return ''; } catch (e) { return e instanceof Error ? e.message : String(e); }
}

async function partA(): Promise<void> {
  console.error('\n📋 Part A: decision_record work field (T-1.1)');
  await fixture('kg-dwork-a-', async (f) => {
    const b1 = await bead(f, 'Do the thing');
    let m = await refused(rec(f, {}));
    assert(m.includes('work: ["<bead ref>"') && m.includes('work: ["none"]') && m.includes(WORK_FORMS_HINT.slice(0, 20)), 'missing work: refused, message names both forms', m);
    assert((await decisions(f)).length === 0, 'nothing written after the refusal');
    m = await refused(rec(f, { work: [] }));
    assert(m.includes('work: ["none"]'), 'an empty list is refused');
    m = await refused(rec(f, { work: ['none', b1] }));
    assert(m.includes('none') && m.includes('alone'), 'none mixed with refs is refused', m);
    m = await refused(rec(f, { work: ['kgtest-nosuch1'] }));
    assert(m.includes('kgtest-nosuch1') && m.includes('work: ["none"]'), 'an unknown ref is refused', m);
    m = await refused(rec(f, { work: [`${b1}/pkt/T-1.1`] }));
    assert(m.toLowerCase().includes('step'), 'a step ref is refused', m);
    assert((await decisions(f)).length === 0, 'still nothing written');

    const r1 = await rec(f, { work: [b1, b1] });
    const c1 = (await decisions(f))[0];
    assert(c1.tags.includes(`work:${b1}`) && c1.tags.filter(t => t.startsWith('work:')).length === 1, 'success stores one work:<ref> tag (deduped)', JSON.stringify(c1.tags));
    assert(JSON.stringify(workOf(c1.tags)) === JSON.stringify([b1]) && r1.id === c1.id, 'workOf reads the tags');
    await rec(f, { work: ['none'], summary: 'No work' });
    const c2 = (await decisions(f)).find(c => c.summary === 'No work')!;
    assert(c2.tags.includes('work:none') && workOf(c2.tags)[0] === 'none', 'none stores work:none');
  });
  await fixture('kg-dwork-a2-', async (f) => {
    const before = (await issues(f)).length;
    const m = await refused(rec(f, { work: ['none'], open_bead: { title: 'T', description: 'd' } }));
    assert(m.includes('none') && (await issues(f)).length === before, 'E-1: open_bead with an invalid work list creates no bead', m);
    const m2 = await refused(rec(f, { work: ['kgtest-nosuch1'], open_bead: { title: 'T', description: 'd' } }));
    assert(m2.includes('kgtest-nosuch1') && (await issues(f)).length === before, 'E-1: open_bead with an unknown ref creates no bead');
    const r = await rec(f, { open_bead: { title: 'Build it', description: 'do it', priority: 'p1' } }) as any;
    const all = await issues(f);
    assert(all.length === 1 && r.opened_bead === all[0].issue_ref && all[0].issue_priority === 'p1', 'open_bead creates the bead and names it in the result');
    const c = (await decisions(f))[0];
    assert(c.tags.includes(`work:${all[0].issue_ref}`), 'the new bead joins the work tags');
  });
  await fixture('kg-dwork-a3-', async (f) => {
    const b = await bead(f, 'Existing');
    const m = await refused(rec(f, { work: [b], open_bead: { title: 'Second', description: 'd' } }, true));
    const all = await issues(f);
    const created = all.find(c => c.issue_ref !== b);
    assert(m.includes('write blew up') && !!created && m.includes(created.issue_ref), 'E-1: a failing write after open_bead keeps the bead and names it in the error', m);
    assert((await decisions(f)).length === 0, 'no decision stored');
  });
}

async function partB(): Promise<void> {
  console.error('\n📋 Part B: decision_set_work (T-1.2)');
  await fixture('kg-dwork-b-', async (f) => {
    const b1 = await bead(f, 'First');
    const b2 = await bead(f, 'Second');
    await rec(f, { work: ['none'] });
    const d = (await decisions(f))[0];
    const version = d.version;
    d.tags.push('keep-me');
    await f.storage.updateChunk(d.id, { tags: d.tags });
    const r = await handleDecisionSetWork(f.storage, { id: d.id, work: [b1, b2] });
    const after = (await f.storage.getChunk(d.id))!;
    assert(JSON.stringify(workOf(after.tags)) === JSON.stringify([b1, b2]) && !after.tags.includes('work:none') && after.tags.includes('keep-me'), 'work tags replaced in place, other tags kept', JSON.stringify(after.tags));
    assert((await decisions(f)).length === 1 && after.id === d.id, 'no archive version, same chunk');
    assert(after.version > version && r.id === d.id && JSON.stringify(r.work) === JSON.stringify([b1, b2]), 'version raised, result reports the work');
    await handleDecisionSetWork(f.storage, { id: d.id, work: ['none'] });
    assert(JSON.stringify(workOf((await f.storage.getChunk(d.id))!.tags)) === JSON.stringify(['none']), 'back to none');
    let m = await refused(handleDecisionSetWork(f.storage, { id: d.id, work: ['kgtest-nosuch1'] }));
    assert(m.includes('kgtest-nosuch1'), 'same checks: unknown ref refused', m);
    m = await refused(handleDecisionSetWork(f.storage, { id: d.id, work: ['none', b1] }));
    assert(m.includes('alone'), 'same checks: mixed none refused');
    m = await refused(handleDecisionSetWork(f.storage, { id: d.id, work: [] }));
    assert(m.includes('work: ["none"]'), 'same checks: empty refused');
    const issueChunk = (await issues(f))[0];
    m = await refused(handleDecisionSetWork(f.storage, { id: issueChunk.id, work: ['none'] }));
    assert(m.toLowerCase().includes('not a decision'), 'E-5: a chunk that is not a decision is refused', m);
    m = await refused(handleDecisionSetWork(f.storage, { id: 'no-such-id', work: ['none'] }));
    assert(m.toLowerCase().includes('not found'), 'E-5: an unknown id is refused', m);
    // kg promises lists sync ids; on an importing machine the chunk id differs from the sync id.
    const syncId = 'f00dfeed-0000-4000-8000-000000000001';
    await f.storage.updateChunk(d.id, { sync_id: syncId });
    await handleDecisionSetWork(f.storage, { id: syncId, work: [b1] });
    assert(JSON.stringify(workOf((await f.storage.getChunk(d.id))!.tags)) === JSON.stringify([b1]), 'the sync id kg promises prints finds the decision');
    const kgDir = join(f.dir, 'kgdir');
    mkdirSync(join(kgDir, 'sync', 'chunks'), { recursive: true });
    for (const n of [syncId, 'f00dfeed-0000-4000-8000-000000000002', 'abcdef12-0000-4000-8000-000000000003']) writeFileSync(join(kgDir, 'sync', 'chunks', `${n}.json`), '{}');
    assert(expandSyncId(kgDir, 'abcdef12') === 'abcdef12-0000-4000-8000-000000000003', 'kg promises set expands a unique sync id prefix');
    assert(expandSyncId(kgDir, '12345678') === '12345678', 'no sync file: the id is passed on unchanged');
    assert(expandSyncId(kgDir, syncId) === syncId, 'a full sync id is kept');
    assert((await refused(Promise.resolve().then(() => expandSyncId(kgDir, 'f00dfeed')))).includes('ambiguous'), 'an ambiguous prefix is refused');
    // knowle-j74is92 R-4: the confirmation prints the id the person gave (the sync id), never the daemon's local chunk id
    assert(d.id.slice(0, 8) !== syncId.slice(0, 8), 'the local chunk id differs from the sync id here (the importing-machine case)');
    assert(setLine('abcdef12', expandSyncId(kgDir, 'abcdef12'), [b1, b2]) === `abcdef12 work: ${b1}, ${b2} (its sync file is written within seconds)`, 'R-4: a typed sync id prefix is printed back as its 8 characters, not the local chunk id', setLine('abcdef12', expandSyncId(kgDir, 'abcdef12'), [b1, b2]));
    assert(setLine(syncId, syncId, ['none']).startsWith(`${syncId} work: none`), 'R-4: a full sync id is printed as typed');
    assert(setLine('12345678-nofile', expandSyncId(kgDir, '12345678-nofile'), ['none']).startsWith('12345678-nofile work: none'), 'E-5: an id that matches no sync file is printed as typed');
    const pa = parseSetArgs(['abcd1234', 'kg-x', 'kg-y', '--session', 's1']);
    assert(pa.id === 'abcd1234' && pa.work.join() === 'kg-x,kg-y' && pa.session === 's1', 'kg promises set parses id, refs and --session');
    assert((await refused(Promise.resolve().then(() => parseSetArgs(['abcd1234'])))).includes('usage'), 'kg promises set without refs is a usage error');
  });
}

/** Part C (E-1 of knowle-gmk6t27): a decision is linked to each work bead; the session anchor only for work none. */
async function partC(): Promise<void> {
  console.error('\n📋 Part C: decision links its work beads (knowle-gmk6t27 R-1)');
  const ORPHAN = 'ORPHAN-WARNING';
  await fixture('kg-dwork-c-', async (f) => {
    const a = await bead(f, 'Anchor bead');
    const b = await bead(f, 'Work bead B');
    const c = await bead(f, 'Work bead C');
    const idOf = async (ref: string) => (await issues(f)).find(x => x.issue_ref === ref)!.id;
    const edgesTo = async (d: string, ref: string) => (await f.storage.getAllEdges()).filter(e => e.from === d && e.to === ref && e.relation === 'relates_to' && e.auto_created === false).length;
    let n = 0;
    const run = async (work: string[], anchor: string | null) => {
      const d = (await rec(f, { work: work.every(w => w === 'none' || w.startsWith('kgtest-') && w !== 'kgtest-nosuch1') ? work : ['none'], summary: `Decision ${++n}` })) as any;
      const r = await linkDecisionToBeads(f.storage, f.embedder, { id: d.id, content: 'We decided X.' }, work, anchor, 0.55, ORPHAN);
      const links = async (ref: string) => edgesTo(d.id, await idOf(ref));
      return { r, links };
    };
    let { r, links } = await run([b], a);
    assert(r.anchored_issue === a && JSON.stringify(r.linked_issues) === JSON.stringify([b]) && await links(b) === 1 && await links(a) === 0, 'work [B] with anchor A: linked to B only, anchored_issue A, linked_issues [B]', JSON.stringify(r));
    assert(!r.warnings.includes(ORPHAN) && r.warnings.every(w => !w.includes('orphan')), 'work [B]: no orphan warning', JSON.stringify(r.warnings));
    ({ r, links } = await run([b, c], a));
    assert(await links(b) === 1 && await links(c) === 1 && await links(a) === 0, 'work [B, C]: both linked, the anchor not');
    ({ r, links } = await run([b, 'kgtest-nosuch1'], a));
    assert(await links(b) === 1 && r.warnings.some(w => w.includes('kgtest-nosuch1') && w.includes('does not exist')) && !r.warnings.includes(ORPHAN), 'work [B, X]: B linked, a warning names X, no orphan warning', JSON.stringify(r.warnings));
    ({ r, links } = await run(['kgtest-nosuch1'], a));
    assert(r.anchored_issue === a && r.linked_issues.length === 0 && r.warnings.some(w => w.includes('kgtest-nosuch1')) && r.warnings.some(w => w.includes('orphan')) && await links(a) === 0, 'work [X]: nothing linked (anchored_issue is still the anchor, linked_issues empty), X named, orphan warning', JSON.stringify(r));
    ({ r, links } = await run(['none'], a));
    assert(r.anchored_issue === a && await links(a) === 1, 'work none: linked to the anchor as today');
    ({ r } = await run(['none'], null));
    assert(r.anchored_issue === null && r.warnings.includes(ORPHAN), 'work none, no anchor: orphan warning as today');
    const m = await refused(rec(f, { work: [`${b}/pkt/T-1.1`] }));
    assert(m.toLowerCase().includes('step'), 'a step bead ref is still refused', m);
  });
}

/** Part D (packet daemon-tools, items 25 and 26): the no-anchor line, and the decision size target 1500. */
async function partD(): Promise<void> {
  console.error('\n📋 Part D: no-anchor line and decision size target (daemon-tools R-3, R-4)');
  const LINE = 'No current_issue anchor set: knowledge_store and life_store calls made now join no bead until state_set_context{current_issue: <ref>}.';
  const NONE = 'NO-ANCHOR-TODAY';
  await fixture('kg-dwork-d-', async (f) => {
    const a = await bead(f, 'Anchor bead');
    const b = await bead(f, 'Work bead B');
    let n = 0;
    const run = async (work: string[], anchor: string | null) => {
      const d = (await rec(f, { work: work.every(w => w === 'none' || w === b) ? work : ['none'], summary: `Decision D${++n}` })) as any;
      return linkDecisionToBeads(f.storage, f.embedder, { id: d.id, content: 'We decided X.' }, work, anchor, 0.55, NONE);
    };
    let r = await run([b], null);
    assert(r.anchored_issue === null && JSON.stringify(r.linked_issues) === JSON.stringify([b]) && r.warnings.length === 1 && r.warnings[0] === LINE, 'R-3: work [B], no anchor: anchored_issue null, linked_issues [B] and exactly the no-anchor line', JSON.stringify(r));
    r = await run(['kgtest-nosuch1'], null);
    assert(r.warnings.length === 3 && r.warnings[0].includes('does not exist') && r.warnings[1].includes('orphan') && r.warnings[2] === LINE, 'R-3: missing work bead, no anchor: today\'s two lines, then the no-anchor line', JSON.stringify(r.warnings));
    r = await run([b], a);
    assert(!r.warnings.some(w => w.includes('No current_issue anchor')), 'R-3: work [B] with an anchor set: no such line', JSON.stringify(r.warnings));
    r = await run(['none'], null);
    assert(r.warnings.length === 1 && r.warnings[0] === NONE, 'E-8: work none, no anchor: exactly today\'s warning, no second line', JSON.stringify(r.warnings));
    const rd = (len: number) => handleDecisionRecord(f.storage, f.embedder, f.linker, 'x'.repeat(len), `Size ${len}`, 'kg-test', ['size']);
    assert((await rd(1500)).warnings.every(w => !w.includes('target for')), 'E-9 / R-4: a decision of 1500 characters gives no size warning');
    const w1501 = (await rd(1501)).warnings.find(w => w.includes('target for'));
    assert(!!w1501 && w1501.includes('Content is 1501 chars (target for decision: 1500).'), 'R-4: 1501 characters warns with target 1500', w1501);
    const fact = await handleStore(f.storage, f.embedder, f.linker, 'y'.repeat(501), { summary: 's', keywords: ['k'], domain: 'test', category: 'fact', importance: 'medium' } as any, undefined, 0.88, 0.3, undefined, undefined, undefined, true);
    assert(fact.warnings.some(w => w.includes('target for fact: 500')), 'R-4: a fact of 501 characters still warns with target 500', JSON.stringify(fact.warnings));
  });
}

/** Part E (knowle-1urqg80): a named work bead is linked open or closed; a closed session anchor still gets no link. */
async function partE(): Promise<void> {
  console.error('\n📋 Part E: a closed work bead (knowle-1urqg80 K1)');
  const ORPHAN = 'ORPHAN-WARNING';
  const closedLine = (ref: string) => `work bead ${ref} is closed; the decision is linked to it`;
  await fixture('kg-dwork-e-', async (f) => {
    const anchor = await bead(f, 'Anchor bead');
    const open = await bead(f, 'Open bead');
    const done = await bead(f, 'Finished bead');
    const idOf = async (ref: string) => (await issues(f)).find(x => x.issue_ref === ref)!.id;
    await f.storage.updateChunk(await idOf(done), { issue_status: 'closed' });
    const edgesTo = async (d: string, ref: string) => { const to = await idOf(ref); return (await f.storage.getAllEdges()).filter(e => e.from === d && e.to === to && e.relation === 'relates_to' && e.auto_created === false).length; };
    let n = 0;
    const run = async (work: string[], at: string | null) => {
      const d = (await rec(f, { work: ['none'], summary: `Decision E${++n}` })) as any;
      return { d: d.id as string, r: await linkDecisionToBeads(f.storage, f.embedder, { id: d.id, content: 'We decided X.' }, work, at, 0.55, ORPHAN) };
    };
    let { d, r } = await run([done], anchor);
    assert(await edgesTo(d, done) === 1 && JSON.stringify(r.linked_issues) === JSON.stringify([done]), 'R-1: work [closed bead] has one recorded link and linked_issues holds the ref', JSON.stringify(r));
    assert(JSON.stringify(r.warnings) === JSON.stringify([closedLine(done)]) && closedLine(done).length < 120, 'R-1: exactly the closed-bead warning, under 120 characters, no orphan warning', JSON.stringify(r.warnings));
    ({ d, r } = await run([open, done, 'kgtest-nosuch1'], anchor));
    assert(await edgesTo(d, open) === 1 && await edgesTo(d, done) === 1 && r.linked_issues.length === 2, 'R-1 / E-1: open, closed and missing: two links', JSON.stringify(r));
    assert(r.warnings.length === 2 && r.warnings[0] === closedLine(done) && r.warnings[1].includes('kgtest-nosuch1') && r.warnings[1].includes('does not exist'), 'R-1 / E-1: one closed-bead warning, one "does not exist" warning, no orphan warning', JSON.stringify(r.warnings));
    ({ d, r } = await run(['none'], done));
    assert(await edgesTo(d, done) === 0 && r.linked_issues.length === 0 && r.anchored_issue === done && r.warnings.length === 1 && r.warnings[0] === `current_issue "${done}" did not resolve to a known issue — this decision is not linked to any issue (orphan).`, 'R-2: guard: work none with a closed anchor makes no link and answers as before', JSON.stringify(r));
    assert(await autoLinkToIssue(f.storage, d, done) === null && await edgesTo(d, done) === 0, 'R-2: guard: autoLinkToIssue without the new parameter links no closed bead');
  });
  const doc = readFileSync(join(import.meta.dirname, '..', 'docs', 'tools.md'), 'utf-8');
  const row = doc.split('\n').find(l => l.startsWith('| `work` |')) ?? '';
  assert(row.includes('is closed; the decision is linked to it'), 'R-9: the `work` row of docs/tools.md names the closed-bead warning', row.slice(0, 120));
}

const part = process.argv[2]?.toUpperCase();
if (!part || part === 'A') await partA();
if (!part || part === 'B') await partB();
if (!part || part === 'C') await partC();
if (!part || part === 'D') await partD();
if (!part || part === 'E') await partE();
console.error(`\n${failed ? '❌' : '✅'} decision-work-test: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
