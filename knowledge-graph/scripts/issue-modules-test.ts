#!/usr/bin/env npx tsx
/**
 * Module awareness EV-1 (Epic knowle-nwzd3t9): a bead names its modules.
 * issue_create / issue_update `modules` become tags `module:<ID>`; issue_show returns them, issue_list filters by one;
 * widening a bead that already names modules needs `modules_reason`, which is added to the description with the date.
 * Runs the tool handlers on a temp KuzuDB with a fake embedder; no daemon, no Ollama.
 */
import { mkdtempSync, realpathSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { EMBEDDING_DIMENSIONS } from '../src/types.js';
import { createStorage } from '../src/storage/interface.js';
import { Linker } from '../src/engine/linker.js';
import { findByRef, handleIssueCreate, handleIssueList, handleIssueShow, handleIssueUpdate } from '../src/tools/issue.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
async function fails(p: Promise<unknown>): Promise<string> {
  try { await p; return ''; } catch (e) { return (e as Error).message; }
}

const V = new Array<number>(EMBEDDING_DIMENSIONS).fill(0).map((_, j) => (j === 0 ? 1 : 0));
const embedder = { embed: async () => V } as any;

async function main(): Promise<void> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'kg-issue-modules-')));
  const storage = await createStorage('kuzu', join(root, 'db', 'knowledge'));
  try {
    const linker = new Linker(storage, embedder);
    const create = (a: Parameters<typeof handleIssueCreate>[3]) => handleIssueCreate(storage, embedder, linker, a, 'kgtest', undefined, 0.88, 0.82, 0.55);

    // ---- AC-1: create with modules
    const a = (await create({ title: 'Fix wallet sync', description: 'Alpha text.', modules: ['m03', 'M01', 'M03'] })).issue_ref;
    const stored = (await findByRef(storage, a))!;
    assert(stored.tags.join() === 'module:M01,module:M03', 'create: modules become tags module:<ID>, upper case, sorted, no duplicates', stored.tags.join());
    const shown = await handleIssueShow(storage, { issue_ref: a });
    assert(shown.issue.modules.join() === 'M01,M03', 'issue_show returns issue.modules', JSON.stringify(shown.issue));
    const b = (await create({ title: 'No modules here' })).issue_ref;
    assert((await handleIssueShow(storage, { issue_ref: b })).issue.modules.length === 0, 'a bead without modules shows an empty list');
    const c = (await create({ title: 'Only M07', modules: ['M07'] })).issue_ref;

    // ---- E-1: a bad id is refused before anything is written
    const before = (await handleIssueList(storage, { include_closed: true })).length;
    let msg = await fails(create({ title: 'Bad module', modules: ['Wallet'] }));
    assert(/Invalid module id "Wallet"/.test(msg) && (await handleIssueList(storage, { include_closed: true })).length === before, 'E-1: create with a bad module id is refused and writes nothing', msg);

    // ---- issue_list filter
    const m3 = (await handleIssueList(storage, { module: 'm03' })).map(i => i.issue_ref);
    assert(m3.join() === a, 'issue_list filters by one module id (any case)', m3.join());
    assert((await handleIssueList(storage, { module: 'M07' })).map(i => i.issue_ref).join() === c, 'and finds the other bead');
    assert((await handleIssueList(storage, {})).length === 3 && (await handleIssueList(storage, {})).every(i => Array.isArray(i.modules)), 'no filter lists every bead, each with its modules');
    msg = await fails(handleIssueList(storage, { module: 'nope' }));
    assert(/Invalid module id/.test(msg), 'a bad filter value is refused');

    // ---- naming the first modules and narrowing need no reason
    let r = await handleIssueUpdate(storage, { issue_ref: b, modules: ['M02'] }, embedder);
    assert(r.modules.join() === 'M02' && (await findByRef(storage, b))!.tags.join() === 'module:M02', 'update: the first modules need no reason');
    assert(!(await findByRef(storage, b))!.content.includes('Modules widened'), 'and add no line to the description');
    r = await handleIssueUpdate(storage, { issue_ref: a, modules: ['M01'] }, embedder);
    assert(r.modules.join() === 'M01', 'narrowing needs no reason');
    r = await handleIssueUpdate(storage, { issue_ref: a, modules: ['M01'], priority: 'p1' }, embedder);
    assert(r.modules.join() === 'M01', 'the same set again is no widening');

    // ---- AC-1: widening without a reason is refused; with a reason the dated line is added
    const v0 = (await findByRef(storage, a))!.version;
    msg = await fails(handleIssueUpdate(storage, { issue_ref: a, modules: ['M01', 'M07'] }, embedder));
    assert(/modules_reason is missing/.test(msg) && (await findByRef(storage, a))!.tags.join() === 'module:M01' && (await findByRef(storage, a))!.version === v0, 'E-1: widening without a reason is refused and changes nothing', msg);
    msg = await fails(handleIssueUpdate(storage, { issue_ref: a, modules: ['M01', 'M07'], modules_reason: '   ' }, embedder));
    assert(/modules_reason is missing/.test(msg), 'E-1: a blank reason is no reason');
    r = await handleIssueUpdate(storage, { issue_ref: a, modules: ['M01', 'M07'], modules_reason: 'the fix spans\nsync' }, embedder);
    const widened = (await findByRef(storage, a))!;
    const today = new Date().toISOString().slice(0, 10);
    assert(r.modules.join() === 'M01,M07' && widened.tags.join() === 'module:M01,module:M07', 'with a reason the module set is widened', widened.tags.join());
    assert(widened.content.endsWith(`Alpha text.\n\nModules widened on ${today} to M01, M07: the fix spans sync`), 'the dated line (ids and reason) is added to the description', widened.content);
    assert(widened.summary === 'Fix wallet sync' && widened.version === v0 + 1, 'the title is kept and the version is raised once');
    r = await handleIssueUpdate(storage, { issue_ref: a, modules: ['M01', 'M07', 'M09'], modules_reason: 'also sockets' }, embedder);
    const twice = (await findByRef(storage, a))!.content;
    assert(twice.includes('to M01, M07: the fix spans sync') && twice.endsWith('to M01, M07, M09: also sockets'), 'a second widening adds a second line, the first stays');

    // ---- modules is independent of the other fields
    r = await handleIssueUpdate(storage, { issue_ref: a, title: 'Fix wallet sync v2' }, embedder);
    assert(r.modules.join() === 'M01,M07,M09' && (await findByRef(storage, a))!.tags.join() === 'module:M01,module:M07,module:M09', 'a title edit keeps the modules');
    r = await handleIssueUpdate(storage, { issue_ref: a, modules: [] }, embedder);
    assert(r.modules.length === 0 && (await findByRef(storage, a))!.tags.length === 0, 'an empty list clears them');
    msg = await fails(handleIssueUpdate(storage, { issue_ref: a, modules: ['X9'] }, embedder));
    assert(/Invalid module id "X9"/.test(msg), 'E-1: update with a bad id is refused');

    // ---- other tags survive, closing keeps the modules
    const t = (await findByRef(storage, c))!;
    await storage.updateChunk(t.id, { tags: [...t.tags, 'keep-me'] });
    await handleIssueUpdate(storage, { issue_ref: c, modules: ['M07', 'M08'], modules_reason: 'also M08' }, embedder);
    assert((await findByRef(storage, c))!.tags.join() === 'keep-me,module:M07,module:M08', 'a tag that is not a module tag is kept');
    await handleIssueUpdate(storage, { issue_ref: c, status: 'closed', no_packet_reason: 'test fixture' }, embedder);
    const closed = (await findByRef(storage, c))!;
    assert(closed.issue_status === 'closed' && closed.tags.includes('module:M07') && closed.tags.includes('module:M08') && closed.tags.includes('closed-no-packet'), 'closing keeps the module tags next to its own tag');
  } finally { await storage.close(); rmSync(root, { recursive: true, force: true }); }
  console.error(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
