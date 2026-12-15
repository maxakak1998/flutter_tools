#!/usr/bin/env npx tsx
/**
 * issue_close capture count (Epic knowle-ig3nuc4, EV-1): src/close-capture.ts over a fake storage that holds
 * chunks and edges in memory. No daemon, no Ollama.
 */
import { closeCapture, captureLine } from '../src/close-capture.js';
import type { IStorage } from '../src/storage/interface.js';
import type { StoredChunk } from '../src/types.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const chunks: StoredChunk[] = [];
const edges: Array<[string, string]> = [];
const mk = (id: string, o: Partial<StoredChunk>): StoredChunk => {
  const c = { id, summary: id, category: 'fact', tags: [], lifecycle: 'active', ...o } as unknown as StoredChunk;
  chunks.push(c);
  return c;
};
const link = (a: StoredChunk, b: StoredChunk): void => { edges.push([a.id, b.id]); };
const storage = {
  listChunks: async (f: { category?: string }) => chunks.filter(c => !f.category || c.category === f.category),
  getRelatedChunks: async (id: string) => edges.flatMap(([a, b]) => (a === id ? [b] : b === id ? [a] : [])).map(x => chunks.find(c => c.id === x)!),
} as unknown as IStorage;

const epic = mk('E', { category: 'issue', issue_ref: 'kg-e', issue_status: 'closed' });
const step1 = mk('S1', { category: 'issue', issue_ref: 'kg-e/p/T-1', issue_status: 'closed' });
const step2 = mk('S2', { category: 'issue', issue_ref: 'kg-e/p/T-2', issue_status: 'closed' });
const other = mk('O', { category: 'issue', issue_ref: 'kg-e2', issue_status: 'open' }); // prefix-alike, not a step
const dec = mk('d1', { category: 'decision' });
const decStep = mk('d2', { category: 'decision' });                  // linked to a step only: E-1
const decBoth = mk('d3', { category: 'decision' });                  // linked to the bead and a step: once
const life = mk('l1', { category: 'decision', tags: ['life:gotcha'] }); // life tag wins over decision: E-2
const life2 = mk('l2', { category: 'fact', tags: ['life:pattern'] });
const rule = mk('r1', { category: 'rule' });
const ruleOld = mk('r2', { category: 'rule', tags: ['archived'] });  // E-3
const ruleBad = mk('r3', { category: 'rule', lifecycle: 'refuted' }); // E-3
const fact = mk('f1', { category: 'fact' });
const otherDec = mk('d9', { category: 'decision' });                 // belongs to kg-e2
link(epic, dec); link(step1, decStep); link(epic, decBoth); link(step2, decBoth);
link(life, epic); link(step2, life2); link(epic, rule); link(epic, ruleOld); link(epic, ruleBad); link(epic, fact);
link(epic, step1); link(other, otherDec); link(epic, other);

async function main(): Promise<void> {
  console.error('issue_close capture count');
  const c = await closeCapture(storage, epic);
  assert(c.decisions === 3 && c.learnings === 2 && c.rules === 1, 'counts: decisions, learnings (life: tag first), rules; step captures fold in; once each', JSON.stringify(c));
  assert(captureLine('kg-e', c) === 'Captured by kg-e: 3 decisions, 2 learnings, 1 rules.', 'the count line', captureLine('kg-e', c));
  assert(!captureLine('kg-e', c).includes('life_store'), 'a non-zero line carries no life_store call');

  const empty = mk('E0', { category: 'issue', issue_ref: 'kg-z', issue_status: 'closed' });
  link(empty, fact); link(empty, ruleOld);
  const z = await closeCapture(storage, empty);
  assert(z.decisions === 0 && z.learnings === 0 && z.rules === 0, 'nothing but a fact and an archived rule: all zero', JSON.stringify(z));
  const zl = captureLine('kg-z', z);
  assert(zl.startsWith('Captured by kg-z: 0 decisions, 0 learnings, 0 rules.') && zl.includes('life_store {content:') && zl.includes('kg-z') && zl.includes('life:gotcha'), 'the zero line holds one ready life_store call naming the bead', zl);
  assert(zl.split('life_store {').length === 2 && !zl.includes('\n'), 'one call, one line');

  const boom = { ...storage, getRelatedChunks: async () => { throw new Error('db down'); } } as unknown as IStorage;
  const safe = await closeCapture(boom, epic).then(() => 'resolved', (e: Error) => e.message);
  assert(safe === 'db down', 'a storage failure surfaces from closeCapture (the daemon catches it, E-4)', safe);

  console.error(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
main();
