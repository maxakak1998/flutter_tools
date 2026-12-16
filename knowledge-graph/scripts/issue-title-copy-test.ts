#!/usr/bin/env npx tsx
/**
 * A bead's title is never stored twice (Epic knowle-n1z37og, BR-6, BR-7): `issue_show` returns `description` on its own, and
 * `issue_create` / `issue_update` refuse a description that repeats the title. Temp KuzuDB, fake embedder, no Ollama, no daemon;
 * calls the handlers the daemon dispatches every tool call to.
 * Usage: npx tsx scripts/issue-title-copy-test.ts
 */
import { mkdtempSync, realpathSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { createStorage } from '../src/storage/interface.js';
import { EMBEDDING_DIMENSIONS } from '../src/types.js';
import { Linker } from '../src/engine/linker.js';
import { handleIssueCreate, handleIssueShow, handleIssueUpdate } from '../src/tools/issue.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const V = new Array(EMBEDDING_DIMENSIONS).fill(0).map((_, j) => (j === 0 ? 1 : 0));
const line = (t: string): string => `description repeats the title "${t}" | fix: pass issue_show's description field, without the title`;

async function main(): Promise<void> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'kg-title-copy-')));
  const storage = await createStorage('kuzu', join(root, 'data', 'knowledge'));
  const embedder = { embed: async () => V } as any;
  const linker = new Linker(storage, embedder);
  const create = (title: string, description?: string) => handleIssueCreate(storage, embedder, linker, { title, description }, 'kgtest', undefined, 0.88, 0.82, 0.55);
  const update = (issue_ref: string, a: { title?: string; description?: string; status?: 'open' | 'in_progress'; priority?: 'p1' | 'p2' }) => handleIssueUpdate(storage, { issue_ref, ...a }, embedder);
  const show = (ref: string) => handleIssueShow(storage, { issue_ref: ref });
  const fails = async (f: () => Promise<unknown>): Promise<string> => { try { await f(); return ''; } catch (e) { return (e as Error).message; } };
  const refs = async (): Promise<string[]> => (await storage.listChunks({ category: 'issue' }, 1000)).map(c => c.issue_ref as string).filter(Boolean);
  try {
    console.error('\n📋 issue_show returns the description on its own (R-5, E-10)');
    const a = await create('Fix the login timeout', 'It times out.\n\nSecond paragraph.');
    let s = (await show(a.issue_ref)).issue;
    assert(s.description === 'It times out.\n\nSecond paragraph.' && s.content === `Fix the login timeout\n\n${s.description}`, 'description is the text after the title; content is title, blank line, description');
    const b = await create('Title only');
    assert((await show(b.issue_ref)).issue.description === '' && (await show(b.issue_ref)).issue.content === 'Title only', 'a bead with no description shows an empty description');
    assert(await fails(() => update(a.issue_ref, { description: s.content })) === line('Fix the login timeout'), 'E-10: content passed back as the description is refused');
    const before = (await show(a.issue_ref)).issue;
    await update(a.issue_ref, { description: s.description });
    const after = (await show(a.issue_ref)).issue;
    assert(after.content === before.content && after.description === before.description, 'E-10: description passed back is accepted and leaves the text unchanged');

    console.error('\n📋 issue_create refuses a copied title (E-13, E-9)');
    const n0 = (await refs()).length;
    assert(await fails(() => create('T', 'T\n\nbody')) === line('T') && (await refs()).length === n0, 'title "T" with description "T\\n\\nbody": exactly the one line, no bead made');
    assert(await fails(() => create('T', '\r\n\r\nT  \r\n\r\nbody')) === line('T'), 'blank lines, CRLF and trailing spaces around the copied title: refused');
    assert(await fails(() => create('EPIC: X', 'EPIC: X\n\nbody')) === line('EPIC: X'), 'a bead titled "EPIC: X" with description "EPIC: X\\n\\nbody": refused');
    assert(await fails(() => create('T', 'T')) === line('T'), 'a description that is only the title: refused');
    const ok1 = await create('Same words', 'EPIC: Same words\n\nbody');
    const ok2 = await create('Same words again', 'Same words again\nand more on the next line');
    assert(!!ok1.issue_ref && !!ok2.issue_ref, 'E-9: "EPIC: <title>" then the body, and the title followed directly by a non-blank line, are accepted');

    console.error('\n📋 issue_update: rename, description, status (E-6, E-7, E-9)');
    const legacy = await create('Old copied', 'a');
    // a bead that already repeats its title (written before the refusal): force the stored text
    const chunk = (await storage.listChunks({ category: 'issue' }, 1000)).find(c => c.issue_ref === legacy.issue_ref)!;
    await storage.updateChunk(chunk.id, { content: 'Old copied\n\nOld copied\n\nbody' });
    await update(legacy.issue_ref, { status: 'in_progress' });
    await update(legacy.issue_ref, { priority: 'p1' });
    assert((await show(legacy.issue_ref)).issue.content === 'Old copied\n\nOld copied\n\nbody', 'E-6: a status-only or priority-only update of a bead that repeats its title is accepted and leaves the text');
    const r = await create('Fix A', 'body');
    assert(await fails(() => update(r.issue_ref, { title: 'Fix B', description: 'Fix A\n\nbody' })) === line('Fix A'), 'E-7: a rename that leaves the old title on top of the description is refused');
    const r2 = await create('Rename me', 'First line of text\n\nrest');
    assert(await fails(() => update(r2.issue_ref, { title: 'First line of text' })) === line('First line of text'), 'E-7: a rename to the description\'s first line is refused');
    assert(await fails(() => update(r2.issue_ref, { description: 'Rename me' })) === line('Rename me') && (await show(r2.issue_ref)).issue.description === 'First line of text\n\nrest', 'E-9: a description that is only the title is refused and the bead reads back unchanged');
    await update(r2.issue_ref, { title: 'Brand new title' });
    assert((await show(r2.issue_ref)).issue.content === 'Brand new title\n\nFirst line of text\n\nrest', 'a plain rename still works');
    await update(r.issue_ref, { description: 'EPIC: Fix A\n\nnew body' });
    assert((await show(r.issue_ref)).issue.description === 'EPIC: Fix A\n\nnew body', 'E-9: "EPIC: <same title>" then the body is accepted on update');
  } finally { await storage.close(); rmSync(root, { recursive: true, force: true }); }
  console.error(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}
main().catch(e => { console.error(e); process.exit(1); });
