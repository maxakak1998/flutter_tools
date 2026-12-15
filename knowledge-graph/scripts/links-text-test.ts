#!/usr/bin/env npx tsx
/**
 * KG links L3, a text as the subject (Epic knowle-614t9xv, R-2, R-7): an error message, a log line or a
 * user's words. Part A: the code part on a scratch git repository (translation key first, then `git log -S`),
 * no daemon. Part B: the daemon's part (beads by meaning, chunks by search) on a temp KuzuDB + fake embedder.
 */
import { mkdtempSync, mkdirSync, rmSync, realpathSync, writeFileSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { execFileSync } from 'child_process';
import { createStorage } from '../src/storage/interface.js';
import { EMBEDDING_DIMENSIONS } from '../src/types.js';
import { handleIssueRelatedBase } from '../src/tools/issue.js';
import { computeRelated } from '../src/links/related.js';
import { formatRelatedText } from '../src/links/format.js';
import { LINKS_DEFAULTS } from '../src/links/config.js';
import type { BeadBrief } from '../src/links/bead-links.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const tmp = (p: string): string => realpathSync(mkdtempSync(join(tmpdir(), p)));
const brief = (ref: string): BeadBrief => ({ ref, title: `Title ${ref}`, status: 'open', source: '', bead_links: [] });
const beads = [brief('kg-0000001'), brief('kg-0000002')];

function repo(): string {
  const dir = tmp('kg-links-text-');
  const git = (...a: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=T', '-c', 'user.email=t@t', ...a], { encoding: 'utf-8' });
  git('init', '-q', '-b', 'main');
  const put = (f: string, s: string) => { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), s); };
  const commit = (msg: string) => { git('add', '-A'); git('commit', '-q', '-m', msg); };
  put('assets/translations/en-US.json', JSON.stringify({ quick_bet: { failed: 'Failed to update Quick Bet settings' } }, null, 2));
  put('lib/quick_bet.dart', "Text(context.tr('quick_bet.failed'));\n");
  commit('feat(quickbet): settings\n\nRefs: kg-0000001');
  put('lib/other.dart', "log('TypeError: cannot read x');\n");
  commit('fix(other): log the failure\n\nRefs: kg-0000002');
  put('lib/stray.dart', "log('TypeError: cannot read x');\n");
  commit('chore: stray log, names no bead');
  put('docs/notes.md', 'quick_bet.failed is documented here\n');
  commit('docs: notes\n\nRefs: kg-0000002');
  return dir;
}
const run = (root: string, text: string, settings = LINKS_DEFAULTS) => computeRelated({
  subject: { text }, base: { beads, meaning: [], current_issue: null, missing: [] }, root, kgDir: join(root, '.knowledge-graph'), settings,
});

console.error('\n📋 Part A: the code part (translation key, then git log -S)');
const root = repo();
try {
  const t = run(root, 'Failed to update Quick Bet settings');
  const l1 = t.links.find(l => l.ref === 'kg-0000001');
  assert(!!l1 && l1.kind === 'code' && (l1.evidence[0] as any).matched === 'quick_bet.failed', 'a translated text is found through its key', JSON.stringify(t.links));
  assert(t.links.some(l => l.ref === 'kg-0000002' && (l.evidence[0] as any).subject.startsWith('docs: notes')), 'with no source_paths the whole repository is searched');
  const lim = run(root, 'Failed to update Quick Bet settings', { ...LINKS_DEFAULTS, source_paths: ['lib'] });
  assert(lim.links.length === 1 && lim.links[0].ref === 'kg-0000001', 'source_paths limits the code search');
  const raw = run(root, 'TypeError: cannot read x');
  assert(raw.links.length === 1 && raw.links[0].ref === 'kg-0000002' && (raw.links[0].evidence[0] as any).matched === 'TypeError: cannot read x', 'a text that is no translation is searched as it is', JSON.stringify(raw.links));
  assert(raw.commits_without_bead.length === 1 && raw.commits_without_bead[0].subject.startsWith('chore: stray'), 'a commit that names no bead is listed apart');
  const none = run(root, 'a sentence nobody ever wrote');
  assert(none.links.length === 0 && none.commits_without_bead.length === 0, 'no match, no links');
  const text = formatRelatedText(t);
  assert(text.startsWith('Related to text "Failed to update Quick Bet settings"') && /code +text/.test(text) && text.includes('quick_bet.failed'), 'the text shape names the text and the key it matched', text);
  let threw = '';
  try { run(root, '   '); } catch (e) { threw = (e as Error).message; }
  assert(/text is empty/.test(threw), 'a blank text is refused');
  const plain = tmp('kg-links-text-nogit-');
  const ng = run(plain, 'anything');
  assert(ng.missing.includes('code: not a git repository'), 'no git: the gap is listed under missing');
  rmSync(plain, { recursive: true, force: true });
} finally {
  rmSync(root, { recursive: true, force: true });
}

console.error('\n📋 Part B: meaning and chunks by search (daemon part)');
const dbRoot = tmp('kg-links-text-db-');
const S = await createStorage('kuzu', join(dbRoot, 'db', 'knowledge'));
const ZERO = new Array(EMBEDDING_DIMENSIONS).fill(0);
const V = ZERO.map((_, j) => (j === 0 ? 1 : 0));
const U = ZERO.map((_, j) => (j === 1 ? 1 : 0));
const embedder = { embed: async () => V } as any;
const mk = (id: string, over: Record<string, unknown>) => S.createChunk({
  id, sync_id: `sync-${id}`, content: `Text ${id}`, summary: `Summary ${id}`, embedding: V, source: '', category: 'decision',
  domain: 'kg', importance: 'medium', layer: 'core-knowledge', keywords: ['kg'], entities: [], tags: [], version: 1,
  confidence: 0.5, validation_count: 0, refutation_count: 0, last_validated_at: '', lifecycle: 'active', access_count: 0, ...over,
} as any);
try {
  await mk('b1', { category: 'issue', summary: 'Quick bet settings fail', issue_ref: 'kg-0000001', issue_status: 'open', issue_priority: 'p2', blocked_by: [] });
  await mk('b2', { category: 'issue', summary: 'Unrelated', embedding: U, issue_ref: 'kg-0000002', issue_status: 'open', issue_priority: 'p2', blocked_by: [] });
  await mk('d1', { summary: 'Quick bet settings are saved per user' });
  await mk('d2', { summary: 'Far away decision', embedding: U });
  await mk('dx', { summary: 'Archived near decision', tags: ['archived'] });
  await S.createRelation('d1', 'b1', 'RELATES_TO', { auto_created: 'false' });
  const base = await handleIssueRelatedBase(S, embedder, { text: 'quick bet settings failed', meaning_floor: 0.55, hub_chunk_beads: 8, knowledge_floor: 2.0 } as any);
  const r = computeRelated({ subject: { text: 'quick bet settings failed' }, base: { ...base, current_issue: null } as any, root: dbRoot, kgDir: join(dbRoot, '.knowledge-graph'), settings: LINKS_DEFAULTS, kinds: ['meaning'] });
  assert(r.links.length === 1 && r.links[0].ref === 'kg-0000001' && r.links[0].kind === 'meaning', 'beads whose text reads alike come back as a meaning hint', JSON.stringify(r.links));
  assert(r.chunks?.length === 1 && r.chunks[0].id === 'd1' && r.chunks[0].beads.join() === 'kg-0000001' && r.chunks[0].category === 'decision', 'chunks by search come back with the beads they are linked to (archived and distant ones left out)', JSON.stringify(r.chunks));
  assert(/Chunks: .*d1 decision "Quick bet settings are saved per user".*kg-0000001/.test(formatRelatedText(r)), 'the text shape lists the chunk and its beads', formatRelatedText(r));
  const down = await handleIssueRelatedBase(S, { embed: async () => { throw new Error('down'); } } as any, { text: 'anything', meaning_floor: 0.55 } as any);
  assert(down.missing.includes('meaning: Ollama not reachable') && down.meaning.length === 0, 'no Ollama: the gap is listed under missing');
} finally {
  await S.close();
  rmSync(dbRoot, { recursive: true, force: true });
}
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
