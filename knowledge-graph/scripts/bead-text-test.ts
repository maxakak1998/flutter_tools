#!/usr/bin/env npx tsx
/**
 * The change flow reads a bead's text with one light request (Epic knowle-i1ijone, BR-1, BR-2): `issue_show` with `text_only`
 * answers the bead alone, equal to the whole view's `issue`, and makes no embedding call. Needs `npm run build`.
 *   Part A: a temp daemon from dist/ with the fake Ollama: both forms of the request, an unknown bead, the change flow's reader
 *   Part B: a stand-in daemon from before the field: it answers in full, and the reader gets the same text
 *   Part C (alone with the argument `docs`): no other reader of the change flow asks for the whole view; the docs name the field and the limit
 */
import { readdirSync, readFileSync, writeFileSync } from 'fs';
import { createServer } from 'http';
import { join } from 'path';
import type { FakeOllamaControl } from './fake-ollama.js';
import { startTempDaemon } from './fixtures/pr-daemon.js';
import { makePrProject } from './fixtures/pr-fixture.js';
import { readBeadFromDaemon } from '../src/pr/bead.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const failure = async (f: () => Promise<unknown>): Promise<string> => { try { await f(); return ''; } catch (e) { return (e as Error).message; } };

const ROOT = new URL('..', import.meta.url).pathname;
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf-8');
/** The text files of `dir` (relative to the package) at any depth. */
const files = (dir: string): string[] => readdirSync(join(ROOT, dir), { recursive: true, withFileTypes: true })
  .filter(e => e.isFile() && /\.(ts|md|sh|cjs|mjs)$/.test(e.name)).map(e => join(e.parentPath, e.name).slice(ROOT.length));

function sourceAndDocs(): void {
  console.error('Part C: the source and the docs');
  const callers = [...files('src/pr'), ...files('src/approvals')].filter(f => read(f).includes("'issue_show'")).sort();
  assert(callers.join() === 'src/pr/bead-write.ts,src/pr/bead.ts', 'R-9: only the shared reader and bead write ask issue_show', callers.join(', '));
  const calls = read('src/pr/bead.ts').split('\n').filter(l => l.includes("'issue_show'"));
  assert(calls.length === 1 && calls[0].includes('text_only: true'), 'R-9: the one call of the reader sends text_only', calls.join('\n'));
  const gone = ['reading the packet', 'took too long'].join(' ');
  const left = ['src', 'docs', '.claude/rules', 'scripts'].flatMap(files).filter(f => read(f).includes(gone));
  // fixed copies of past work keep the words of their day
  const now = left.filter(f => !f.startsWith('scripts/fixtures/checker-cases/') && !f.startsWith('docs/superpowers/'));
  assert(now.length === 0, 'R-10: no text of today says that the read took too long', now.join(', '));
  assert(read('docs/tools.md').includes('`text_only: true`'), 'R-10: docs/tools.md names the field');
  const testing = read('docs/testing.md');
  assert(testing.includes('scripts/bead-text-test.ts') && testing.includes('scripts/pr-hook-hang-test.ts') && testing.includes('5 s read limit') && !testing.includes('2 s read limit'), 'R-10: docs/testing.md names both tests and the limit');
  assert(read('docs/key-files.md').includes('scripts/bead-text-test.ts'), 'R-10: docs/key-files.md names the new test');
}

async function daemons(): Promise<void> {
  const fx = makePrProject({ prefix: 'kg-bead-text-' });
  process.env.HOME = fx.env.HOME;
  process.env.KG_SESSIONS_DIR = join(fx.repo.tmp, 'sessions');
  let whole: { issue: Record<string, unknown> };
  let ref = '';
  console.error('Part A: a real daemon');
  const maker = await startTempDaemon(fx.root);
  try {
    ref = (await maker.rpc('issue_create', { title: 'Export of invoices stops', description: 'It stops at 500.\n\nSecond paragraph.', source: 'https://tracker.example/FT-1', modules: ['M01'] }) as { issue_ref: string }).issue_ref;
  } finally { await maker.stop(); }
  // a new daemon: it holds no vector of the bead's text in memory, so a search for related beads has to ask the embedder
  const ollama: FakeOllamaControl = {};
  const d = await startTempDaemon(fx.root, ollama);
  try {
    const before = ollama.embedsAnswered ?? 0;
    const light = await d.rpc('issue_show', { issue_ref: ref, text_only: true }) as typeof whole;
    assert(JSON.stringify(Object.keys(light)) === '["issue"]', 'R-1: the text answer holds the bead and nothing else', Object.keys(light).join(', '));
    const after = ollama.embedsAnswered ?? 0;
    whole = await d.rpc('issue_show', { issue_ref: ref }) as typeof whole;
    assert(after === before && (ollama.embedsAnswered ?? 0) > after, 'R-1: the text answer asks the embedder nothing, the whole view does', `${before}, ${after}, ${ollama.embedsAnswered}`);
    assert(JSON.stringify(light.issue) === JSON.stringify(whole.issue) && light.issue.source === 'https://tracker.example/FT-1', "R-2: its bead equals the whole view's bead", `${JSON.stringify(light.issue)} vs ${JSON.stringify(whole.issue)}`);
    assert(['linked', 'steps', 'related'].every(k => k in whole), 'R-2: the whole view still holds links, steps and related beads', Object.keys(whole).join(', '));
    const [a, b] = [await failure(() => d.rpc('issue_show', { issue_ref: 'kg-none', text_only: true })), await failure(() => d.rpc('issue_show', { issue_ref: 'kg-none' }))];
    assert(a !== '' && a === b, 'R-2: an unknown bead gives the same error both ways', `${a} vs ${b}`);
    const bead = await readBeadFromDaemon(fx.project(), ref, d.sessionId);
    assert(bead?.via === 'daemon' && bead.content === whole.issue.content && bead.version === whole.issue.version && bead.modules.join() === 'M01', "R-1: the change flow's reader gets the bead", JSON.stringify(bead));
    assert(await readBeadFromDaemon(fx.project(), 'kg-none', d.sessionId) === null, 'R-2: the reader says null for an unknown bead');
  } finally { await d.stop(); }

  console.error('Part B: a daemon from before the field');
  let asked: Record<string, unknown> = {};
  const old = createServer((req, res) => {
    let body = '';
    req.on('data', x => { body += x; });
    req.on('end', () => {
      if (req.url === '/health') { res.end(JSON.stringify({ status: 'ok', project_id: fx.project().projectId })); return; }
      asked = JSON.parse(body);
      res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: whole }));
    });
  });
  await new Promise<void>(ok => old.listen(0, '127.0.0.1', ok));
  writeFileSync(join(fx.kgDir, 'daemon.port'), String((old.address() as { port: number }).port));
  try {
    const bead = await readBeadFromDaemon(fx.project(), ref, 'sess-text');
    assert(asked.method === 'issue_show' && (asked.params as Record<string, unknown>).text_only === true, 'R-1: the reader asks issue_show with text_only', JSON.stringify(asked));
    assert(bead?.content === whole.issue.content && bead?.version === whole.issue.version, 'R-3: the whole view of an older daemon gives the same text', JSON.stringify(bead));
  } finally { old.closeAllConnections(); old.close(); fx.cleanup(); }
}

async function main(): Promise<void> {
  if (process.argv[2] !== 'docs') await daemons();
  sourceAndDocs();
}

main().then(() => {
  console.error(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}, e => { console.error(e); process.exit(1); });
