#!/usr/bin/env npx tsx
/**
 * KG links L3, the related block of `kg prime` (Epic knowle-614t9xv, R-5, E-9, E-10). Part A: the cache and the
 * block (pure, temp folder). Part B: built dist/ CLI and a temp daemon: a lookup of a bead writes the cache,
 * `kg prime` for a session anchored on it prints at most 5 lines from it. Run `npm run build` before Part B.
 */
import { rmSync, realpathSync, readFileSync, existsSync, writeFileSync, utimesSync } from 'fs';
import { join } from 'path';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { cacheable, linksCachePath, primeRelatedBlock, readLinksCache, writeLinksCache } from '../src/links/cache.js';
import type { RelatedLink, RelatedResult } from '../src/links/related.js';
import { makePrProject } from './fixtures/pr-fixture.js';
import { startTempDaemon } from './fixtures/pr-daemon.js';
import { endInput } from './fixtures/child-input.js';
import { tempDir } from './fixtures/test-cleanup.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const REPO = join(fileURLToPath(import.meta.url), '..', '..');
const link = (ref: string, over: Partial<RelatedLink>): RelatedLink => ({ ref, title: `Title ${ref}`, status: 'open', kind: 'code', evidence: [], ...over } as RelatedLink);
const result = (links: RelatedLink[]): RelatedResult => ({ subject: { issue_ref: 'kg-0000001' }, links, commits_without_bead: [], moved_by: [], hidden_rejected: 0, missing: [] });

console.error('\n📋 Part A: cache and block');
const kg = realpathSync(tempDir('kg-links-cache-'));
try {
  assert(primeRelatedBlock(kg, 'kg-0000001') === '', 'no cache: no block (the two existing lines only)');
  const many = Array.from({ length: 7 }, (_, n) => link(`kg-000000${n + 2}`, { kind: 'knowledge', score: 4.6 - n * 0.1 }));
  writeLinksCache(kg, 'kg-0000001', result([link('kg-0000009', { kind: 'confirmed', relation: 'fixes' }), ...many]), new Date('2026-12-09T08:10:00Z'));
  assert(existsSync(linksCachePath(kg, 'kg-0000001')) && linksCachePath(kg, 'kg-0000001').includes(join('state', 'links')), 'the cache sits under state/links (git-ignored)');
  const lines = primeRelatedBlock(kg, 'kg-0000001').split('\n');
  assert(lines[0] === 'Related beads (kg-0000001, computed 2026-12-09 08:10)', 'the header carries the bead and the date', lines[0]);
  assert(lines.length === 6 && lines[1].startsWith('fixes kg-0000009 Title kg-0000009 (open)') && lines[2].startsWith('knowledge 4.6 kg-0000002'), 'at most 5 lines, the confirmed link first', lines.join('\n'));
  assert(readLinksCache(kg, 'kg-0000001')?.computed_at === '2026-12-09T08:10:00.000Z', 'the cache keeps the computed date');
  assert(primeRelatedBlock(kg, 'kg-0000001').includes('computed 2026-12-09'), 'an old cache still shows its date (E-9)');
  writeFileSync(linksCachePath(kg, 'kg-0000003'), '{not json');
  assert(primeRelatedBlock(kg, 'kg-0000003') === '', 'an unreadable cache is no cache');
  writeLinksCache(kg, 'kg-0000004', result([]), new Date());
  assert(primeRelatedBlock(kg, 'kg-0000004') === '', 'a cache with no related bead prints no block');
  writeLinksCache(kg, 'kg-0000005/pk/T-1.1', result([link('kg-0000002', {})]), new Date());
  assert(readLinksCache(kg, 'kg-0000005/pk/T-1.1') !== null, 'a step ref is a safe file name');
  assert(cacheable({}) && !cacheable({ kinds: ['code'] }) && !cacheable({ limit: 2 }) && !cacheable({ all: true }), 'a lookup with restricted kinds, a limit or --all is never cached (E-10)');
} finally { rmSync(kg, { recursive: true, force: true }); }

console.error('\n📋 Part B: a lookup writes the cache, kg prime reads it');
const fx = makePrProject({ prefix: 'kg-links-prime-' });
const d = await startTempDaemon(fx.root);
const run = (args: string[], env: Record<string, string> = {}, input = '') => new Promise<{ status: number | null; stdout: string; stderr: string }>(res => {
  const c = spawn(process.execPath, [join(REPO, 'dist', 'cli.js'), ...args], { cwd: fx.root, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, HOME: fx.home, CLAUDE_PROJECT_DIR: fx.root, CLAUDE_CODE_SESSION_ID: '', ...env } });
  let stdout = ''; let stderr = '';
  c.stdout.on('data', x => { stdout += x; }); c.stderr.on('data', x => { stderr += x; });
  c.on('close', status => res({ status, stdout, stderr }));
  endInput(c, input);
});
// This is a check of the related block's content: git gets no deadline (KG_PUSH_NO_DEADLINE, as scripts/bead-files-test.ts) and a
// 1 ms budget on top, so the output is the same whatever git's speed. The "not checked (git timed out)" line is checked in bead-files-test.
const prime = async (sid: string): Promise<string> => {
  const r = await run(['prime'], { KG_PUSH_NO_DEADLINE: '1', KG_SETTINGS: JSON.stringify({ links: { git_timeout_ms: 1 } }) }, JSON.stringify({ source: 'compact', session_id: sid }));
  const json = r.stdout.trim().split('\n').filter(l => l.startsWith('{')).pop() ?? '{}';
  return (JSON.parse(json).hookSpecificOutput?.additionalContext ?? '') as string;
};
try {
  const a = (await d.rpc('issue_create', { title: 'Hotfix: label is grey' }) as { issue_ref: string }).issue_ref;
  const b = (await d.rpc('issue_create', { title: 'Feature: price promotion label' }) as { issue_ref: string }).issue_ref;
  await d.rpc('issue_relate', { issue_ref: a, other_ref: b, relation: 'fixes', note: 'same label', by: 'Kiet' });
  await d.rpc('state_set_context', { client_session_id: 'S1', session_id: 'S1', focus: 'working', current_issue: a });
  const before = await prime('S1');
  assert(before.includes(`Commits on this branch end with: Refs: ${a}`) && before.includes(`Full list: kg links ${a}`) && !before.includes('Related beads ('), 'no cache: prime prints the two existing lines only', before.slice(-400));
  const r = await run(['links', a, '--json'], { CLAUDE_CODE_SESSION_ID: d.sessionId });
  assert(r.status === 0 && existsSync(linksCachePath(join(fx.root, '.knowledge-graph'), a)), 'kg links <ref> writes the cache', r.stdout + r.stderr);
  const after = await prime('S1');
  const i = after.indexOf('Related beads (');
  const block = i >= 0 ? after.slice(i) : '';
  assert(i >= 0 && /^Related beads \(\S+, computed \d{4}-\d\d-\d\d \d\d:\d\d\)\n {2}fixes \S+ Feature: price promotion label/.test(block), 'prime prints the related block with the bead and the date', after.slice(-500));
  assert(block.indexOf('Commits on this branch end with:') > block.indexOf('Related beads (') && (block.split('\n').findIndex(l => l.trimStart().startsWith('Commits on this branch')) - 1) <= 5, 'the block comes before the Refs line, at most 5 lines');
  const cache = linksCachePath(join(fx.root, '.knowledge-graph'), a);
  const mtime = new Date('2026-01-01T00:00:00Z'); const before2 = readFileSync(cache, 'utf-8');
  utimesSync(cache, mtime, mtime);
  const r2 = await run(['links', a, '--path', 'x'], { CLAUDE_CODE_SESSION_ID: d.sessionId });
  assert(r2.status === 2 && readFileSync(cache, 'utf-8') === before2, 'a usage error leaves the cache alone');
} finally {
  await d.stop();
  fx.cleanup(); // the project fixture is this test's own folder
}
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
