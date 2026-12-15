#!/usr/bin/env npx tsx
/**
 * issue_create answers briefly (Epic knowle-p4knd8w, R-1, E-1, dogfood item 20): at most 3 candidate_orphans, 3 related_beads and
 * 3 auto_linked_chunks, each as id, similarity and a title cut to 60 characters, plus the total counts; one answer for a bead with
 * 20 candidates is under 1,500 characters. The scan itself is unchanged (BR-1): issue_orphans still gives the full text.
 * Temp KuzuDB, fake embedder, no Ollama, no daemon. Usage: npx tsx scripts/issue-create-brief-test.ts
 */
import { mkdtempSync, rmSync, realpathSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { createStorage } from '../src/storage/interface.js';
import { EMBEDDING_DIMENSIONS } from '../src/types.js';
import { Linker } from '../src/engine/linker.js';
import { handleIssueCreate } from '../src/tools/issue.js';
import { handleStore } from '../src/tools/store.js';

let passed = 0, failed = 0;
const assert = (ok: boolean, name: string, d?: string) => { if (ok) { console.error(`  ✅ ${name}`); passed++; } else { console.error(`  ❌ ${name}${d ? ` — ${d}` : ''}`); failed++; } };

const unit = (k: number, s = 1): number[] => { const v = new Array(EMBEDDING_DIMENSIONS).fill(0); v[k] = s; return v; };
/** Cosine `s` with e0, and a private direction k, so the facts differ from each other (cosine s*s) and from the beads. */
const near = (s: number, k: number): number[] => { const v = unit(0, s); v[k] = Math.sqrt(1 - s * s); return v; };
const KIND = (t: string): number[] => {
  const m = /^FACT (\d+)/.exec(t);
  if (m) return near(0.7, 10 + Number(m[1]));       // 0.7: inside the candidate band [0.5, 0.82)
  if (t.startsWith('AUTO ')) return near(0.9, 40 + t.length); // above the auto-link ceiling
  return unit(0);                                    // every bead reads alike
};
const embedder = { embed: async (t: string) => KIND(t) } as any;
const LONG = 'A very long title that goes on and on well past the eighty character cut so the answer cannot carry it whole';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'kg-issue-brief-')));
const storage = await createStorage('kuzu', join(root, 'knowledge'));
try {
  const linker = new Linker(storage, embedder);
  const store = (text: string, summary: string) => handleStore(storage, embedder, linker, text, { summary, keywords: ['brief'], domain: 'issues', category: 'fact', importance: 'medium' });
  const create = (title: string) => handleIssueCreate(storage, embedder, linker, { title }, 'kgtest', undefined, 0.88, 0.82, 0.55);

  console.error('\n📋 R-1: 20 candidates, 5 earlier beads, 4 auto-linked chunks');
  for (let i = 0; i < 20; i++) await store(`FACT ${i} ${LONG}`, `${LONG} number ${i}`);
  for (let i = 0; i < 4; i++) await store(`AUTO ${'x'.repeat(i)}`, `Auto linked chunk ${i} ${LONG}`);
  for (let i = 0; i < 5; i++) await create(`${LONG} earlier bead ${i}`);
  const r = await create(`${LONG} new bead`);
  const text = JSON.stringify(r);
  assert(r.candidate_orphans.length === 3 && r.candidate_total === 20, 'R-1: 3 candidates shown, the total says 20', `${r.candidate_orphans.length} of ${r.candidate_total}`);
  assert(r.related_beads.length === 3 && r.related_total >= 5, 'R-1: 3 related beads shown, the total counts all of them', `${r.related_beads.length} of ${r.related_total}`);
  assert(r.auto_linked_chunks.length === 3 && r.auto_linked_total === 4, 'R-1: 3 auto-linked chunks shown, the total says 4', `${r.auto_linked_chunks.length} of ${r.auto_linked_total}`);
  const all = [...r.candidate_orphans, ...r.related_beads] as Array<Record<string, unknown>>;
  assert(all.every(x => String(x.title ?? '').length > 0 && String(x.title).length <= 60), 'R-1: every entry carries a title cut to 60 characters', all.map(x => String(x.title).length).join(','));
  assert(r.candidate_orphans.every(c => typeof c.id === 'string' && typeof c.similarity === 'number' && c.similarity >= 0.5 && c.similarity < 0.82), 'R-1: a candidate is an id, a similarity and a title');
  assert(text.length < 1500, 'R-1: one answer for a bead with 20 candidates is under 1,500 characters', `${text.length} characters: ${text.slice(0, 400)}`);
  assert(r.next_step.includes('issue_orphans') && r.next_step.includes('state_set_context'), 'the next step names issue_orphans (the full list) and the anchor call');

  console.error('\n📋 E-1: few neighbours come back whole, with totals equal to the counts');
  const root2 = realpathSync(mkdtempSync(join(tmpdir(), 'kg-issue-brief2-')));
  const s2 = await createStorage('kuzu', join(root2, 'knowledge'));
  try {
    const l2 = new Linker(s2, embedder);
    const one = await handleIssueCreate(s2, embedder, l2, { title: 'Lone bead' }, 'kgtest', undefined, 0.88, 0.82, 0.55);
    assert(one.candidate_orphans.length === 0 && one.candidate_total === 0 && one.related_total === 0 && one.auto_linked_total === 0, 'a bead with no neighbours: empty lists, zero totals', JSON.stringify(one).slice(0, 300));
    await handleStore(s2, embedder, l2, 'FACT 1 two', { summary: 'Two', keywords: ['brief'], domain: 'issues', category: 'fact', importance: 'medium' });
    await handleStore(s2, embedder, l2, 'FACT 2 three', { summary: 'Three', keywords: ['brief'], domain: 'issues', category: 'fact', importance: 'medium' });
    const two = await handleIssueCreate(s2, embedder, l2, { title: 'Second bead' }, 'kgtest', undefined, 0.88, 0.82, 0.55);
    assert(two.candidate_orphans.length === 2 && two.candidate_total === 2 && two.related_beads.length === 1 && two.related_total === 1, 'E-1: 2 candidates and 1 related bead come back whole, totals equal to the counts', `${two.candidate_orphans.length}/${two.candidate_total} ${two.related_beads.length}/${two.related_total}`);
  } finally { await s2.close(); rmSync(root2, { recursive: true, force: true }); }
} finally {
  await storage.close();
  rmSync(root, { recursive: true, force: true });
}
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
