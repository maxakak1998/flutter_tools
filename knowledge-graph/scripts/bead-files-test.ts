#!/usr/bin/env npx tsx
/**
 * Workflow-tools W2 (design 6, 9 row bead-files-test): a bead's files are derived from the commits whose
 * Refs: trailer names it, through links L2's git reader; nothing is stored.
 *   Part A (source): beadFiles / withBeadFiles on a scratch repository, not a repository, the timeout;
 *     attachment_add refuses a document and names the trailer, a PNG passes.
 *   Part B (built dist/ + temp daemon + fake Ollama): kg prime prints the Files line and the Full list line
 *     for an anchored bead, and "not checked" past links.git_timeout_ms. Run `npm run build` first.
 */
import { mkdtempSync, rmSync, realpathSync, mkdirSync, writeFileSync, readFileSync } from 'fs';
import { join, resolve, dirname } from 'path';
import { tmpdir } from 'os';
import { fileURLToPath } from 'url';
import { execFileSync } from 'child_process';
import { makeRepo, commitAll } from './fixtures/pr-git.js';
import { makePrProject } from './fixtures/pr-fixture.js';
import { startTempDaemon } from './fixtures/pr-daemon.js';
import { itemFiles } from './fixtures/sync-files.js';
import { beadFiles } from '../src/links/related.js';
import { LINKS_DEFAULTS } from '../src/links/config.js';
import { withBeadFiles } from '../src/client.js';
import { createStorage } from '../src/storage/interface.js';
import { handleAttachmentAdd } from '../src/tools/attachment.js';
import { EMBEDDING_DIMENSIONS } from '../src/types.js';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
function put(root: string, rel: string, text: string): void {
  mkdirSync(join(root, rel, '..'), { recursive: true });
  writeFileSync(join(root, rel), text);
}

async function partA(): Promise<void> {
  console.error('\n📋 Part A: beadFiles, withBeadFiles, attachment_add (source)');
  const repo = makeRepo('kg-bead-files-');
  const R = repo.root;
  const s = { ...LINKS_DEFAULTS, refs_only_since: '2000-01-01' }; // every commit here falls under the trailer rule
  try {
    put(R, 'docs/spec.md', '# spec\n'); put(R, 'lib/a.dart', 'a\n'); commitAll(R, 'docs: spec\n\nRefs: kg-x000001');
    put(R, 'lib/a.dart', 'a2\n'); commitAll(R, 'feat: a\n\nRefs: kg-x000001');
    put(R, 'lib/b.dart', 'b\n'); commitAll(R, 'chore: b\n\nrelated to kg-x000001 in free text');
    put(R, '.knowledge-graph/sync/chunks/x.json', '{}\n'); commitAll(R, 'chore: sync\n\nRefs: kg-x000001');
    const f = beadFiles(R, 'kg-x000001', s);
    assert(JSON.stringify(f.files) === JSON.stringify([{ path: 'lib/a.dart', commits: 2 }, { path: 'docs/spec.md', commits: 1 }]) && f.missing.length === 0,
      'files of the commits whose Refs: trailer names the bead, with commit counts; free text and ignore_paths left out', JSON.stringify(f));
    const shown = withBeadFiles({ issue: { issue_ref: 'kg-x000001' } }, R, 'kg-x000001') as any;
    assert(shown.issue.issue_ref === 'kg-x000001' && Array.isArray(shown.files) && !('missing' in shown), 'withBeadFiles adds files to the issue_show answer');
    const plain = realpathSync(mkdtempSync(join(tmpdir(), 'kg-bead-files-nogit-')));
    try {
      const none = beadFiles(plain, 'kg-x000001', s);
      assert(none.files.length === 0 && none.missing[0] === 'code: not a git repository', 'outside a git repository: no files, missing names code');
      assert((withBeadFiles({}, plain, 'kg-x000001') as any).missing?.[0] === 'code: not a git repository', 'issue_show says so under missing');
    } finally { rmSync(plain, { recursive: true, force: true }); }
    assert(beadFiles(R, 'kg-x000001', s, 1).missing[0] === 'code: git timed out', 'past the timeout: git timed out');

    const kgDir = join(repo.tmp, 'kg');
    const st = await createStorage('kuzu', join(kgDir, 'data', 'knowledge'));
    try {
      const v = new Array(EMBEDDING_DIMENSIONS).fill(0).map((_, i) => (i === 0 ? 1 : 0));
      await st.createChunk({ id: 'b1', sync_id: 'sb1', content: 'Bead', summary: 'Bead', embedding: v, source: '', category: 'issue', domain: 'issues', importance: 'medium', layer: 'core-knowledge', keywords: ['issue'], entities: [], tags: [], version: 1, confidence: 0.5, validation_count: 0, refutation_count: 0, last_validated_at: '', lifecycle: 'active', access_count: 0, issue_ref: 'kg-x000001', issue_status: 'open', issue_priority: 'p2', blocked_by: [] } as any);
      let msg = '';
      try { await handleAttachmentAdd(st, kgDir, { source: join(R, 'docs', 'spec.md'), issue_ref: 'kg-x000001' }); } catch (e) { msg = (e as Error).message; }
      assert(/attachments must be images or PDF/.test(msg) && /Refs: kg-x000001/.test(msg), 'attachment_add of a .md file is refused with the trailer line', msg);
      const png = join(repo.tmp, 'shot.png');
      writeFileSync(png, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 1)]));
      const ok = await handleAttachmentAdd(st, kgDir, { source: png, issue_ref: 'kg-x000001' });
      assert(ok.mime === 'image/png', 'a PNG still passes');
    } finally { await st.close(); }
  } finally { repo.cleanup(); }
}

function prime(projectDir: string, sessionId: string, env: Record<string, string> = {}): string {
  const out = execFileSync(process.execPath, [join(REPO, 'dist', 'cli.js'), 'prime'], {
    input: JSON.stringify({ source: 'compact', session_id: sessionId }), cwd: projectDir, encoding: 'utf-8',
    env: { ...process.env, CLAUDE_PROJECT_DIR: projectDir, ...env },
  });
  const json = out.trim().split('\n').filter(l => l.startsWith('{')).pop() ?? '{}';
  return (JSON.parse(json).hookSpecificOutput?.additionalContext ?? '') as string;
}

async function partB(): Promise<void> {
  console.error('\n📋 Part B: kg prime Files and Full list lines (dist, temp daemon)');
  const fx = makePrProject({ prefix: 'kg-bead-files-prime-' });
  const d = await startTempDaemon(fx.root);
  try {
    const ref = (await d.rpc('issue_create', { title: 'Feature: invoice export' }) as { issue_ref: string }).issue_ref;
    writeFileSync(join(fx.root, 'lib', 'export.dart'), 'void exportInvoices() { /* v2 */ }\n');
    commitAll(fx.root, `feat: export\n\nRefs: ${ref}`);
    await d.rpc('state_set_context', { focus: `working ${ref}`, current_issue: ref });
    const dir = join(fx.kgDir, 'sync', 'chunks');
    const end = Date.now() + 20000;
    while (Date.now() < end && !itemFiles(dir).some(f => readFileSync(join(dir, f), 'utf-8').includes(ref))) await new Promise(r => setTimeout(r, 250));
    const text = prime(fx.root, d.sessionId, { KG_PUSH_NO_DEADLINE: '1' }); // a check of the line's content: git has no deadline (test-only switch, src/cli.ts)
    assert(text.includes(`Files of ${ref}: lib/export.dart`), 'prime: the Files line of the anchored bead', text.slice(-600));
    assert(text.includes(`Commits on this branch end with: Refs: ${ref}`) && text.includes(`Full list: kg links ${ref}`), 'prime: the Refs line and the Full list line', text.slice(-600));
    const slow = prime(fx.root, d.sessionId, { KG_SETTINGS: JSON.stringify({ links: { git_timeout_ms: 1 } }) });
    assert(slow.includes(`Files of ${ref}: not checked (git timed out)`), 'prime past links.git_timeout_ms: not checked', slow.slice(-600));
  } finally {
    await d.stop();
    fx.cleanup();
  }
}

await partA();
await partB();
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
