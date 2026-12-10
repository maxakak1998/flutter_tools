#!/usr/bin/env npx tsx
/**
 * Fixes from the 2026-12-10 live checks (bead knowle-cwu6t2g).
 *   Part A (1): kg sync status lists the chunks held in sync/.conflicts.json with the ready resolve line.
 *   Part B (2): the PR dirty check ignores KG-owned files (config.json, installed.json, sync/); code still counts.
 *   Part C (3): approveBead with no daemon names `kg serve-standalone` (it never starts one, by design).
 *   Part D (6): an evolve archive is never an auto-link source (autoLink and relinkChunk).
 *   Part E (7): knowledge_evolve writes nothing when the re-embedding fails.
 * Temp KuzuDB / temp git repo, fake deterministic embedder, no Ollama, no daemon.
 * Run: npx tsx scripts/live-findings-test.ts
 */
import { mkdtempSync, rmSync, realpathSync, mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { spawnSync } from 'child_process';
import { createStorage } from '../src/storage/interface.js';
import { EMBEDDING_DIMENSIONS, isArchived } from '../src/types.js';
import { Linker } from '../src/engine/linker.js';
import { handleStore } from '../src/tools/store.js';
import { handleEvolve } from '../src/tools/evolve.js';
import { formatConflictLines } from '../src/sync/status.js';
import { isDirty } from '../src/pr/diff-hash.js';
import { approveBead } from '../src/pr/bead.js';

let passed = 0;
let failed = 0;
function assert(cond: boolean, name: string, detail?: string): void {
  if (cond) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

function vec(deg: number): number[] {
  const v = new Array(EMBEDDING_DIMENSIONS).fill(0);
  v[0] = Math.cos((deg * Math.PI) / 180);
  v[1] = Math.sin((deg * Math.PI) / 180);
  return v;
}
let failEmbed = false;
const embedder = {
  embed: async (t: string) => {
    if (failEmbed && t.startsWith('new claim')) throw new Error('embedding backend down');
    if (t.startsWith('old claim') || t.startsWith('new claim')) return vec(0);
    if (t.startsWith('sibling')) return vec(30); // cos 0.866: links (>= 0.82), does not dedup (< 0.88)
    return vec(90);
  },
} as any;
const META = { keywords: ['claim'], domain: 'live-test', importance: 'medium' as const };

function partA(): void {
  console.error('\n📋 Part A: kg sync status lists held conflicts');
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'kg-live-a-')));
  try {
    assert(formatConflictLines(root).length === 0, 'no file: no lines');
    writeFileSync(join(root, '.conflicts.json'), JSON.stringify([
      { sync_id: 'abcdef12-0000', kind: 'edit', summary: 's', fields: ['content', 'tags'], local_updated: '', remote_updated: '' },
      { sync_id: '12345678-0000', kind: 'delete', summary: 's', fields: [], local_updated: '', remote_updated: '' },
    ]));
    const lines = formatConflictLines(root);
    assert(lines[0].includes('2 chunk(s)'), 'header counts the conflicts', lines[0]);
    assert(lines[1].includes('abcdef12') && lines[1].includes('edit: content, tags'), 'edit line: prefix, kind, fields', lines[1]);
    assert(lines[1].includes('kg sync resolve abcdef12 keep-local') && lines[1].includes('kg sync resolve abcdef12 accept-remote'), 'edit line: ready resolve commands');
    assert(lines[2].includes('12345678') && lines[2].includes('(delete)'), 'delete line: kind without fields', lines[2]);
    writeFileSync(join(root, '.conflicts.json'), 'not json');
    assert(formatConflictLines(root).length === 0, 'unparseable file: no lines, no throw');
  } finally { rmSync(root, { recursive: true, force: true }); }
}

function partB(): void {
  console.error('\n📋 Part B: dirty check ignores KG-owned files');
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'kg-live-b-')));
  const git = (...a: string[]) => spawnSync('git', ['-C', root, ...a], { encoding: 'utf-8' });
  try {
    git('init', '-q');
    git('config', 'user.email', 't@t'); git('config', 'user.name', 't');
    mkdirSync(join(root, '.knowledge-graph', 'sync'), { recursive: true });
    mkdirSync(join(root, 'src'));
    writeFileSync(join(root, '.knowledge-graph', 'config.json'), '{"a":1}');
    writeFileSync(join(root, '.knowledge-graph', 'installed.json'), '{}');
    writeFileSync(join(root, '.knowledge-graph', 'sync', 'x.json'), '{}');
    writeFileSync(join(root, 'src', 'a.ts'), 'a');
    git('add', '-A'); git('commit', '-q', '-m', 'init');
    assert(!isDirty(root), 'clean tree is not dirty');
    writeFileSync(join(root, '.knowledge-graph', 'config.json'), '{"a":2}');
    writeFileSync(join(root, '.knowledge-graph', 'installed.json'), '{"x":"y"}');
    writeFileSync(join(root, '.knowledge-graph', 'sync', 'x.json'), '{"n":1}');
    writeFileSync(join(root, '.knowledge-graph', 'sync', 'new.json'), '{}');
    assert(!isDirty(root), 'config.json, installed.json and sync/ changes are not dirty');
    writeFileSync(join(root, 'src', 'a.ts'), 'changed');
    assert(isDirty(root), 'a code change is dirty');
    git('checkout', '--', 'src/a.ts');
    writeFileSync(join(root, 'src', 'untracked.ts'), 'u');
    assert(isDirty(root), 'an untracked code file is dirty');
  } finally { rmSync(root, { recursive: true, force: true }); }
}

async function partC(): Promise<void> {
  console.error('\n📋 Part C: approve with no daemon names kg serve-standalone');
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'kg-live-c-')));
  try {
    let msg = '';
    try { await approveBead({ kgDir: root, projectId: 'p' }, { ref: 'x-1', by: 'me', expectedVersion: 1, sessionId: 's' }); } catch (e) { msg = (e as Error).message; }
    assert(msg.includes('kg serve-standalone'), 'message names kg serve-standalone', msg);
    assert(msg.includes('never starts one'), 'the rule (never starts a daemon) is kept in the message', msg);
  } finally { rmSync(root, { recursive: true, force: true }); }
}

async function partD(): Promise<void> {
  console.error('\n📋 Part D: an archive is never an auto-link source');
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'kg-live-d-')));
  const s = await createStorage('kuzu', join(root, 'knowledge'));
  try {
    const linker = new Linker(s, embedder);
    const orig = await handleStore(s, embedder, linker, 'old claim about promotions', { ...META, summary: 'the claim', category: 'fact' });
    await handleEvolve(s, embedder, linker, orig.id, 'new claim about promotions', undefined, 'corrected');
    const archive = (await s.listChunks({}, 100)).find(c => isArchived(c))!;
    assert(!!archive, 'evolve left an archive');
    const viaAuto = await linker.autoLink(archive.id, vec(0), undefined, archive.layer, archive.domain);
    assert(viaAuto.length === 0, 'autoLink(archive): no links', JSON.stringify(viaAuto));
    const viaRelink = await linker.relinkChunk(archive.id, vec(0), undefined, archive.layer, archive.domain);
    assert(viaRelink.length === 0, 'relinkChunk(archive): no links', JSON.stringify(viaRelink));
    const related = (await s.getRelatedChunks(archive.id, 1)).map(c => c.id);
    assert(related.length === 1 && related[0] === orig.id, 'the archive keeps only its SUPERSEDES edge to the live chunk', JSON.stringify(related));
    // a live chunk still links as before
    const sib = await handleStore(s, embedder, linker, 'sibling claim about promotions', { ...META, summary: 'sibling', category: 'fact', domain: 'live-test' } as any);
    const relSib = (await s.getRelatedChunks(sib.id, 1)).map(c => c.id);
    assert(relSib.includes(orig.id), 'a live chunk still auto-links to its live neighbour', JSON.stringify(relSib));
  } finally { await s.close(); rmSync(root, { recursive: true, force: true }); }
}

async function partE(): Promise<void> {
  console.error('\n📋 Part E: evolve writes nothing when re-embedding fails');
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'kg-live-e-')));
  const s = await createStorage('kuzu', join(root, 'knowledge'));
  try {
    const linker = new Linker(s, embedder);
    const orig = await handleStore(s, embedder, linker, 'old claim about refunds', { ...META, summary: 'refunds', category: 'fact' });
    const before = await s.listChunks({}, 100);
    failEmbed = true;
    let err = '';
    try { await handleEvolve(s, embedder, linker, orig.id, 'new claim about refunds', undefined, 'fix'); } catch (e) { err = (e as Error).message; }
    failEmbed = false;
    assert(err.includes('embedding backend down'), 'evolve rejects with the embedding error', err);
    const after = await s.listChunks({}, 100);
    assert(after.length === before.length && !after.some(c => isArchived(c)), 'no archive chunk was created', `${before.length} -> ${after.length}`);
    const live = await s.getChunk(orig.id);
    assert(live?.version === 1 && live.content.startsWith('old claim'), 'the live chunk is untouched');
    assert((await s.getRelatedChunks(orig.id, 1)).length === 0, 'no SUPERSEDES edge was created');
    await handleEvolve(s, embedder, linker, orig.id, 'new claim about refunds', undefined, 'fix');
    const done = await s.listChunks({}, 100);
    assert(done.filter(c => isArchived(c)).length === 1, 'a later successful evolve still archives once');
  } finally { await s.close(); rmSync(root, { recursive: true, force: true }); }
}

partA();
partB();
await partC();
await partD();
await partE();
console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
