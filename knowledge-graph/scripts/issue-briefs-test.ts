#!/usr/bin/env npx tsx
/**
 * hook-speed R-6 / R-12 / E-5: the server request `issue_briefs` (the edit hook's one request for its top beads).
 * It reads the bead list once, returns title and linked chunks per known bead with `issue_show`'s filter (a replaced
 * chunk marked), names unknown refs in `missing` and answers a repeated ref once; `handleIssueShow`'s `linked` is unchanged.
 * Temp KuzuDB, no daemon, no Ollama.
 */
import { mkdtempSync, rmSync, realpathSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { createStorage } from '../src/storage/interface.js';
import type { IStorage } from '../src/storage/interface.js';
import { EMBEDDING_DIMENSIONS } from '../src/types.js';
import * as issueTools from '../src/tools/issue.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const U = new Array(EMBEDDING_DIMENSIONS).fill(0).map((_, j) => (j === 1 ? 1 : 0));

const root = realpathSync(mkdtempSync(join(tmpdir(), 'kg-issue-briefs-')));
const S = await createStorage('kuzu', join(root, 'db', 'knowledge'));
const mk = (id: string, over: Record<string, unknown>) => S.createChunk({
  id, sync_id: `sync-${id}`, content: `Text ${id}`, summary: `Summary ${id}`, embedding: U, source: '', category: 'decision',
  domain: 'kg', importance: 'medium', layer: 'core-knowledge', keywords: ['kg'], entities: [], tags: [], version: 1,
  confidence: 0.5, validation_count: 0, refutation_count: 0, last_validated_at: '', lifecycle: 'active', access_count: 0,
  created_at: `2026-12-1${over.n ?? 1}T10:00:00Z`, ...over,
} as any);
const link = (a: string, b: string) => S.createRelation(a, b, 'RELATES_TO', { auto_created: 'false' });
const bead = (id: string, n: number) => mk(id, { category: 'issue', summary: `Bead ${n}`, content: `Bead ${n}\n\nText`, issue_ref: `kg-b${n}`, issue_status: 'open', issue_priority: 'p2', blocked_by: [] });

/** The same storage with a count of `listChunks` calls: the handler's one read of the bead list. */
function counting(s: IStorage): { storage: IStorage; lists: () => number; reset: () => void } {
  let n = 0;
  const storage = new Proxy(s, {
    get(t, k) {
      const v = (t as any)[k];
      if (k === 'listChunks') return (...a: unknown[]) => { n++; return (v as Function).apply(t, a); };
      return typeof v === 'function' ? v.bind(t) : v;
    },
  }) as IStorage;
  return { storage, lists: () => n, reset: () => { n = 0; } };
}

try {
  await bead('b1', 1); await bead('b2', 2); await bead('b3', 3);
  await mk('d1', { summary: 'Decision one', n: 2 }); await link('d1', 'b1');
  await mk('d2', { summary: 'Decision old', n: 1 }); await link('d2', 'b1');
  await mk('d3', { summary: 'Decision new', n: 3 }); await link('d3', 'b1');
  await mk('r1', { summary: 'A rule', category: 'rule', n: 4 }); await link('r1', 'b2');
  await mk('f1', { summary: 'A fact', category: 'fact' }); await link('f1', 'b2'); // not a decision or a rule: still in `linked`
  await link('b1', 'b3'); // a bead-to-bead edge: not in `linked`
  // d3 replaces d2: the replaced chunk is marked, never dropped
  await S.createRelation('d3', 'd2', 'SUPERSEDES', { reason: 'newer' });

  const briefs = (issueTools as any).handleIssueBriefs as ((s: IStorage, a: { issue_refs: string[] }) => Promise<{ beads: Array<{ issue_ref: string; title: string; linked: Array<Record<string, unknown>> }>; missing: string[] }>) | undefined;
  assert(typeof briefs === 'function', 'handleIssueBriefs is exported');
  if (briefs) {
    const c = counting(S);
    const r = await briefs(c.storage, { issue_refs: ['kg-b1', 'kg-b2'] });
    assert(c.lists() === 1, 'R-6: the bead list is read once for two beads', `${c.lists()} listChunks calls`);
    assert(r.beads.map(b => b.issue_ref).join(',') === 'kg-b1,kg-b2' && r.beads[0].title === 'Bead 1' && r.missing.length === 0, 'R-6: a title per known bead, in the order asked', JSON.stringify(r));

    c.reset();
    const dup = await briefs(c.storage, { issue_refs: ['kg-b1', 'kg-nope', 'kg-b1', 'kg-nope2', 'kg-nope'] });
    assert(dup.beads.length === 1 && dup.beads[0].issue_ref === 'kg-b1', 'E-5: a ref listed twice gets one entry', JSON.stringify(dup.beads.map(b => b.issue_ref)));
    assert(dup.missing.join(',') === 'kg-nope,kg-nope2', 'E-5: an unknown ref is named in missing, once', JSON.stringify(dup.missing));
    assert(c.lists() === 1, 'E-5: still one read of the bead list', `${c.lists()} calls`);

    const none = await briefs(c.storage, { issue_refs: [] });
    assert(none.beads.length === 0 && none.missing.length === 0, 'an empty request answers empty', JSON.stringify(none));

    // R-12 / R-6: `linked` of a brief equals `linked` of issue_show (same filter, the replaced chunk marked)
    for (const ref of ['kg-b1', 'kg-b2', 'kg-b3']) {
      const shown = await issueTools.handleIssueShow(S, { issue_ref: ref });
      const b = (await briefs(S, { issue_refs: [ref] })).beads[0];
      // The storage lists neighbours in no fixed order (two calls can differ, issue_show's own too): the promise is the same chunks with the same marks.
      const byId = (l: Array<{ id: unknown }>): string => JSON.stringify([...l].sort((x, y) => String(x.id) < String(y.id) ? -1 : 1));
      assert(byId(b.linked as Array<{ id: unknown }>) === byId(shown.linked), `R-6: ${ref} linked equals issue_show's linked (the same chunks and marks)`, `${JSON.stringify(b.linked)} vs ${JSON.stringify(shown.linked)}`);
    }
  }

  const shown1 = await issueTools.handleIssueShow(S, { issue_ref: 'kg-b1' });
  assert(shown1.linked.map(x => x.id).sort().join() === 'd1,d2,d3', 'R-12: issue_show linked holds chunks only (no bead)', JSON.stringify(shown1.linked.map(x => x.id)));
  assert(shown1.linked.find(x => x.id === 'd2')?.superseded === true && shown1.linked.find(x => x.id === 'd3')?.superseded === undefined, 'R-12: issue_show marks the replaced chunk, not its successor', JSON.stringify(shown1.linked.map(x => [x.id, x.superseded])));
  assert(Array.isArray(shown1.steps) && Array.isArray(shown1.attachments) && shown1.issue.title === 'Bead 1', 'R-12: issue_show still returns issue, steps and attachments');
} finally {
  await S.close();
  rmSync(root, { recursive: true, force: true });
}
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
