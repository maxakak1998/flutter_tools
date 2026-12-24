#!/usr/bin/env npx tsx
/**
 * Capture audit (bead knowle-7ztnu3i, EV-1): scripts/capture-audit.ts over fixture sync, sessions and activity files
 * and a fake daemon over HTTP that records every method it is asked for. No real daemon, no Ollama.
 */
import { createServer, type Server } from 'http';
import { mkdtempSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { buildReport, daemonReader } from './capture-audit.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const put = (file: string, text: string): void => { mkdirSync(join(file, '..'), { recursive: true }); writeFileSync(file, text); };
const row = (report: string, ref: string): string => report.split('\n').find(l => l.startsWith(`| ${ref} |`)) ?? '';
const cells = (line: string): string[] => line.split('|').slice(1, -1).map(s => s.trim());

const root = mkdtempSync(join(tmpdir(), 'kg-capture-audit-'));
const kg = join(root, 'proj', '.knowledge-graph');
const sessions = join(root, 'sessions');
const PROJ = join(root, 'proj');

// --- Sync folder ---
const chunk = (id: string, c: Record<string, unknown>): void => put(join(kg, 'sync', 'chunks', `${id}.json`), JSON.stringify({ sync_id: id, ...c }));
chunk('sA', { category: 'issue', issue_ref: 'kg-a', issue_status: 'closed', created_at: '2026-12-10T00:00:00Z', updated_at: '2026-12-11T00:00:00Z', summary: 'Bead A | with a pipe' });
chunk('sAstep', { category: 'issue', issue_ref: 'kg-a/p/T-1', issue_status: 'closed', created_at: '2026-12-10T01:00:00Z', updated_at: '2026-12-11T00:00:00Z' });
chunk('sB', { category: 'issue', issue_ref: 'kg-b', issue_status: 'closed', created_at: '2026-12-10T00:00:00Z', updated_at: '2026-12-12T00:00:00Z', summary: 'Bead B' });
chunk('sC', { category: 'issue', issue_ref: 'kg-c', issue_status: 'open', created_at: '2026-12-10T00:00:00Z', updated_at: '2026-12-12T00:00:00Z', summary: 'Bead C open' });
chunk('sD', { category: 'issue', issue_ref: 'kg-d', issue_status: 'closed', created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-08T00:00:00Z', summary: 'Bead D before' });
chunk('sE', { category: 'issue', issue_ref: 'kg-e', issue_status: 'closed', created_at: '2026-12-10T00:00:00Z', updated_at: '2026-12-13T00:00:00Z', summary: 'Bead E' });
chunk('sd1', { category: 'decision', created_at: '2026-12-11T00:00:00Z' });
chunk('sd2', { category: 'decision', created_at: '2026-12-01T00:00:00Z' });
chunk('sd3', { category: 'decision', created_at: '2026-12-11T00:00:00Z' });
chunk('srule', { category: 'rule', created_at: '2026-12-11T00:00:00Z' });
put(join(kg, 'sync', 'chunks', 'broken.json'), '{ not json');
const edge = (name: string, from: string, to: string): void => put(join(kg, 'sync', 'edges', `${name}.json`), JSON.stringify({ from_sync_id: from, to_sync_id: to, relation: 'relates_to' }));
edge('e1', 'sA', 'sd1');
edge('e2', 'sd2', 'sA');        // reverse direction, created before the bead: not in the sync column
edge('e3', 'sAstep', 'sd3');    // a step's decision counts for its Epic
edge('e4', 'sA', 'srule');      // a rule is not a decision
put(join(kg, 'config.json'), JSON.stringify({ project_id: 'p' }));

// --- Activity log ---
const act = (ts: string, session: string, event: string, edits: number): string => JSON.stringify({ ts, session, event, edits });
put(join(kg, 'activity.log'), [
  act('2026-12-10T00:00:00Z', 's1', 'turn_stop', 2),
  act('2026-12-10T00:00:00Z', 's1', 'turn_stop', 0),
  act('2026-12-01T00:00:00Z', 's1', 'turn_stop', 1),
  act('2026-12-10T00:00:00Z', 's3', 'session_stop', 1),
  '{bad',
].join('\n'));
put(join(kg, 'activity.log.1'), [act('2026-12-09T05:00:00Z', 's2', 'turn_stop', 3),
  JSON.stringify({ ts: '2026-12-10T00:00:00Z', session: 's4', event: 'turn_stop', edits: 5, kg_consulted: false, areas: 'x' })].join('\n'));

// --- Sessions: records and audit logs ---
put(join(sessions, 'root1.json'), JSON.stringify({ id: 'root1', project_dir: PROJ }));
put(join(sessions, 'root2.json'), JSON.stringify({ id: 'root2', project_dir: join(root, 'other') }));
put(join(sessions, 'root3.json'), JSON.stringify({ id: 'root3' }));
put(join(sessions, 'root4.json'), JSON.stringify({ id: 'root4', project_dir: `${PROJ}X` }));
put(join(sessions, 'root5.json'), JSON.stringify({ id: 'root5', project_dir: join(PROJ, 'sub') }));
const audit = (rootId: string, tool: string, ts: string, refs: string[], ok = true): string => JSON.stringify({ ts, session_id: rootId, root_id: rootId, tool, ok, refs });
put(join(sessions, 'root1.audit.jsonl'), [
  audit('root1', 'decision_record', '2026-12-11T00:00:00Z', ['L-d1']),
  audit('root1', 'life_store', '2026-12-11T00:00:00Z', ['L-life1']),
  audit('root1', 'decision_record', '2026-12-11T00:00:00Z', ['L-orphan']),
  audit('root1', 'decision_record', '2026-12-11T00:00:00Z', ['L-gone']),
  audit('root1', 'decision_record', '2026-12-11T00:00:00Z', ['L-fail'], false),
  audit('root1', 'decision_record', '2026-12-01T00:00:00Z', ['L-d2']),
  audit('root1', 'issue_close', '2026-12-11T00:00:00Z', ['kg-a']),
  audit('root1', 'knowledge_query', '2026-12-11T00:00:00Z', []),
  'not json',
].join('\n'));
put(join(sessions, 'root5.audit.jsonl'), audit('root5', 'life_store', '2026-12-12T00:00:00Z', ['L-life-orphan']));
put(join(sessions, 'root2.audit.jsonl'), audit('root2', 'decision_record', '2026-12-11T00:00:00Z', ['L-other']));
put(join(sessions, 'root3.audit.jsonl'), audit('root3', 'decision_record', '2026-12-11T00:00:00Z', ['L-x']));
put(join(sessions, 'root4.audit.jsonl'), audit('root4', 'decision_record', '2026-12-11T00:00:00Z', ['L-y']));

// --- Fake daemon: the local database ---
const L = (id: string, category: string, created_at: string, tags: string[] = []): Record<string, unknown> => ({ id, category, created_at, tags, summary: `summary ${id}` });
const LINKED: Record<string, Record<string, unknown>[]> = {
  'kg-a': [L('L-d1', 'decision', '2026-12-11T00:00:00Z'), L('L-d2', 'decision', '2026-12-01T00:00:00Z'),
    L('L-life1', 'insight', '2026-12-11T00:00:00Z', ['life:gotcha']), L('L-rule', 'fact', '2026-12-11T00:00:00Z'),
    L('L-shared', 'decision', '2026-12-11T00:00:00Z'), L('kg-b-id', 'issue', '2026-12-10T00:00:00Z')],
  'kg-a/p/T-1': [L('L-d3', 'decision', '2026-12-11T00:00:00Z'), L('L-d1', 'decision', '2026-12-11T00:00:00Z')],
  'kg-b': [], 'kg-c': [], 'kg-d': [],
  'kg-e': [L('L-shared', 'decision', '2026-12-11T00:00:00Z')],
};
const LIST_DEFAULT = ['L-d1', 'L-d2', 'L-d3', 'L-rule', 'L-shared', 'L-orphan'].map(id => ({ id, category: id === 'L-rule' ? 'fact' : 'decision', summary: `summary ${id}`, tags: [] }));
const LIST_OPS = ['L-life1', 'L-life-orphan'].map(id => ({ id, category: 'insight', summary: `summary ${id}`, tags: ['life:pattern'], layer: 'operational' }));
const asked: string[] = [];
let healthProject = 'p';
const server: Server = createServer((req, res) => {
  let body = '';
  req.on('data', d => { body += d; });
  req.on('end', () => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/health') { res.end(JSON.stringify({ status: 'ok', project_id: healthProject })); return; }
    const { method, params, id } = JSON.parse(body);
    asked.push(method);
    if (!params.client_session_id) { res.end(JSON.stringify({ jsonrpc: '2.0', id, error: { message: 'client_session_id required' } })); return; }
    if (method === 'issue_show' && params.issue_ref in LINKED) {
      res.end(JSON.stringify({ jsonrpc: '2.0', id, result: { issue: {}, linked: LINKED[params.issue_ref] } })); return;
    }
    if (method === 'knowledge_list') {
      res.end(JSON.stringify({ jsonrpc: '2.0', id, result: { chunks: params.filters?.layer === 'operational' ? LIST_OPS : LIST_DEFAULT } })); return;
    }
    res.end(JSON.stringify({ jsonrpc: '2.0', id, error: { message: `unexpected ${method}` } }));
  });
});

function snapshot(dir: string, acc: string[] = []): string[] {
  for (const n of readdirSync(dir).sort()) {
    const p = join(dir, n);
    const s = statSync(p);
    if (s.isDirectory()) snapshot(p, acc); else acc.push(`${p}:${s.size}:${s.mtimeMs}`);
  }
  return acc;
}

async function main(): Promise<void> {
  await new Promise<void>(r => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as { port: number }).port;
  put(join(kg, 'daemon.port'), String(port));
  const opts = { kg, sessions, projects: [PROJ], since: '2026-12-09' };
  const before = [...snapshot(kg), ...snapshot(sessions)].join('\n');

  console.error('\n📋 with the daemon');
  const rpc = await daemonReader(kg, 'test-session');
  assert(rpc !== null, 'daemonReader finds the daemon of this project');
  const report = await buildReport(opts, rpc);
  const a = cells(row(report, 'kg-a'));
  assert(a[2] === 'Bead A / with a pipe', 'a pipe in a title does not break the table', a[2]);
  assert(a[3] === '3' && a[4] === '1' && a[5] === '1' && a[6] === '1', 'bead A: 3 decisions (one via its step, one shared), 1 learning, 1 rule, 1 linked earlier', a.join(' | '));
  assert(a[7] === '2', 'bead A: 2 decisions in sync (step folded, earlier and rule left out)', a[7]);
  const e = cells(row(report, 'kg-e'));
  assert(e[3] === '1', 'a capture linked to two beads counts for each', e.join(' | '));
  const b = cells(row(report, 'kg-b'));
  assert(b[3] === '0' && b[4] === '0' && b[5] === '0', 'bead B: zero captures, known', b.join(' | '));
  assert(!row(report, 'kg-c') && !row(report, 'kg-d') && !row(report, 'kg-a/p/T-1'), 'open beads, beads closed before the start and steps are not rows');
  assert(report.indexOf('| kg-a |') < report.indexOf('| kg-b |') && report.indexOf('| kg-b |') < report.indexOf('| kg-e |'), 'rows ordered by last update');
  assert(report.includes('**3 beads**'), 'total line counts 3 beads');
  assert(/### Beads with no capture produced\n\n- kg-b\n/.test(report), 'bead B listed as having no capture');
  assert(report.includes('5 captures: 2 linked to a bead, 2 linked to no bead, 1 not found.'), 'orphan summary: other projects, a prefix-only folder, failed and earlier calls left out', report.split('\n').find(l => l.includes('captures:')));
  assert(report.includes('| L-orphan | decision_record | 2026-12-11 | decision |') && report.includes('| L-life-o | life_store | 2026-12-12 | learning |'), 'orphans listed with tool, date and kind');
  assert(report.includes('Not found by tool: decision_record 1.'), 'a missing id is listed apart, not as an orphan');
  assert(report.includes('decision_record: 3, life_store: 2, knowledge_store: 0, issue_close: 1'), 'call totals for this project only');
  assert(report.includes('2 over 2 sessions'), 'turn_stop with edits since the start, both activity files');
  assert(report.includes('lines written the old way, not turns (they marked every later turn of a session with an edit): 1'), 'R-5: a line of the removed Stop hook is shown apart, not counted as a turn');
  assert(report.includes('chunks 1, edges 0, audit lines 1, activity lines 1'), 'unparseable files and lines are counted, not fatal');
  assert(asked.length > 0 && asked.every(m => m === 'issue_show' || m === 'knowledge_list'), 'only read methods are called', [...new Set(asked)].join(','));
  assert(!report.includes(root), 'the report holds no fixture path');

  let refused = false;
  try { await rpc!('knowledge_store' as 'issue_show', {}); } catch { refused = true; }
  assert(refused && !asked.includes('knowledge_store'), 'the reader refuses a write method before calling the daemon');

  console.error('\n📋 without the daemon');
  const noDaemon = await buildReport(opts, null);
  const a2 = cells(row(noDaemon, 'kg-a'));
  assert(a2[3] === 'unknown' && a2[4] === 'unknown' && a2[5] === 'unknown' && a2[7] === '2', 'local columns unknown, sync column still counted', a2.join(' | '));
  assert(noDaemon.includes('unknown: 5 captures'), 'orphan list unknown without a daemon');
  assert(noDaemon.includes('- kg-b (synced decisions only; local unknown)'), 'a bead with no synced decision is flagged as local unknown, not zero');

  console.error('\n📋 another project\'s daemon');
  healthProject = 'other';
  assert(await daemonReader(kg, 'test-session') === null, 'a daemon of another project is not used');
  rmSync(join(kg, 'daemon.port'));
  assert(await daemonReader(kg, 'test-session') === null, 'no port file: no daemon');
  put(join(kg, 'daemon.port'), String(port));

  const after = [...snapshot(kg), ...snapshot(sessions)].join('\n');
  assert(before.split('\n').filter(l => !l.includes('daemon.port')).join() === after.split('\n').filter(l => !l.includes('daemon.port')).join(), 'nothing under the KG or sessions folder was written');

  server.close();
  rmSync(root, { recursive: true, force: true });
  console.error(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch(err => { console.error(err); server.close(); rmSync(root, { recursive: true, force: true }); process.exit(1); });
