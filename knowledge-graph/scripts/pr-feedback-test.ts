#!/usr/bin/env npx tsx
/**
 * kg pr feedback (spec 11.3, 13, 14.6; workflow-tools W4). Fixture packets, no model, no runner.
 *   Part A (task A1): findings, keys, the ready life_store call (pure).
 *   Part B (task A2): runFeedback: copy, listing, marks, JSON, a file that does not parse.
 *   Part C (task A3): the CLI dispatch.
 *   Part D (task A4): the printed calls, stored through a temp daemon, are what the next Output step retrieves (needs npm run build).
 *   Part E (knowle-k48w6ey): a returned file whose issues cannot be read is refused.
 * Usage: npx tsx scripts/pr-feedback-test.ts [A|B|C|D|E]
 */
import { createHash } from 'crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import { findingKey, findingsOf, lifeStoreCall, runFeedback, type Finding } from '../src/pr/feedback.js';
import { makeGoodPacketCopy, type GoodPacket } from './fixtures/pr-fixture.js';
import { answer } from './fixtures/validation-answer.js';
import { startTempDaemon } from './fixtures/pr-daemon.js';
import { itemFiles } from './fixtures/sync-files.js';
import { diffHash } from '../src/pr/diff-hash.js';
import { readPacket, writePacket } from '../src/pr/packet-store.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

async function partA(): Promise<void> {
  console.error('\n📋 Part A: findings, keys, the ready call (task A1)');
  const parsed = {
    requirements: [
      { id: 'R-1', text: '[R-1] requirement R-1', result: 'pass', reason: 'proved' },
      { id: 'R-2', text: '[R-2] requirement R-2', result: 'fail', reason: 'no test at exactly 500' },
      { id: null, text: 'the export keeps the order', result: 'not_proven', reason: 'no run shows it' },
    ],
    issues: [
      { severity: 'high', title: 'Export accepts 501 invoices', evidence: 'lib/export.dart', expected: 'rejected', actual: 'accepted' },
      { severity: 'low', title: 'Log line is noisy', evidence: '', expected: '', actual: '' },
    ],
    missing_evidence: ['boundary test at 500'],
  };
  const f = findingsOf(parsed);
  assert(f.length === 5 && !f.some(x => x.text.includes('R-1')), 'every non-pass row, every issue, every missing line; the pass row is not a finding', JSON.stringify(f.map(x => x.text)));
  assert(f.map(x => x.kind).join() === 'row,row,issue,issue,missing', 'in file order: rows, issues, missing evidence');
  assert(f.every(x => /^f-[0-9a-f]{10}$/.test(x.key)) && new Set(f.map(x => x.key)).size === 5, 'each finding has its own key f-<10 hex>');
  assert(findingKey('row', 'fail', '[R-2]  requirement\nR-2') === f[0].key, 'the key folds whitespace (a re-wrapped line keeps its key)');
  assert(findingKey('row', 'not_proven', '[R-2] requirement R-2') !== f[0].key, 'the key changes with the result');
  assert(f[2].detail.includes('expected rejected') && f[2].detail.includes('actual accepted'), 'an issue keeps its expected and actual text as detail', f[2].detail);
  assert(findingsOf({ ...parsed, missing_evidence: ['boundary test at 500', 'boundary test at 500'] }).length === 5, 'two identical findings are one');
  const twin = findingsOf({ requirements: [], missing_evidence: [], issues: [
    { severity: 'high', title: 'Same title', evidence: 'a.dart', expected: 'x', actual: 'y' },
    { severity: 'high', title: 'Same title', evidence: 'b.dart', expected: 'x', actual: 'z' },
    { severity: 'high', title: 'Same title', evidence: 'b.dart', expected: 'x', actual: 'z' },
  ] });
  assert(twin.length === 2 && twin[0].key !== twin[1].key, 'MED-1: same title with different evidence stays two findings; only byte-identical ones collapse', JSON.stringify(twin.map(x => x.key)));
  const esc = findingsOf({ requirements: [], missing_evidence: [], issues: [
    { severity: 'low', title: 'bad \x1b]52;c;ZXZpbA==\x07 title\r', evidence: 'a\x1b[2Jb', expected: '', actual: '' },
  ] });
  assert(!/[\x00-\x08\x0b-\x1f\x7f-\x9f]/.test(JSON.stringify([esc[0].text, esc[0].detail]).replace(/\\n/g, '')) && !esc[0].text.includes('\x1b') && !esc[0].detail.includes('\x1b') && !esc[0].text.includes('\r'), 'MED-2: control characters (ESC, BEL, CR) are stripped from finding text and detail', JSON.stringify(esc));
  const blocking = new Set(['blocker', 'high']);
  const calls = f.map(x => lifeStoreCall(x, 'code-review:https://git.example/mr/7', blocking));
  const c = calls[0];
  assert(c.metadata.category === 'insight' && JSON.stringify(c.metadata.tags) === '["life:gotcha","pr-finding"]', 'category insight, tags life:gotcha and pr-finding (11.3)');
  assert(c.metadata.source === 'code-review:https://git.example/mr/7' && c.metadata.domain === 'pr-findings', 'LOW-5: source is code-review:<change address>; one domain for findings');
  assert(calls.every(x => x.metadata.summary.length >= 1 && x.metadata.summary.length <= 200), 'summary 1..200 characters');
  assert(calls.every(x => x.metadata.keywords.length >= 1 && x.metadata.keywords.length <= 15 && x.metadata.keywords.every(k => k.length >= 2 && k.length <= 40)), 'keywords pass the life_store schema (1..15, each 2..40 characters)');
  assert(calls.every(x => x.content.length >= 1 && x.content.length <= 5000) && c.content.includes('no test at exactly 500'), 'content holds the finding and its reason, within 5000 characters');
  assert(calls.map(x => x.metadata.importance).join() === 'high,medium,high,medium,medium', 'importance: high for a failed row or a blocking issue, else medium', calls.map(x => x.metadata.importance).join());
  const long: Finding = { key: 'f-0', kind: 'missing', result: 'missing', text: 'x'.repeat(6000), detail: '' };
  const lc = lifeStoreCall(long, 'code-review:packet:p', blocking);
  assert(lc.content.length <= 5000 && lc.metadata.summary.length === 200 && lc.metadata.keywords.every(k => k.length <= 40), 'a very long finding is cut to the schema limits');
}

const userFileOf = (g: GoodPacket) => join(g.home, '.knowledge-graph', 'knowledge.json');
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
/** A returned file as a host's reviewer writes it: a launcher notice in front, a row with no id. */
const RETURNED = '[i] Joined existing CLIProxy on port 8317 (http)\n' + answer({
  status: 'FAIL',
  rows: [['[R-1] requirement R-1', 'PASS', 'proved'], ['[R-2] requirement R-2', 'FAIL', 'no test at exactly 500'], ['the export keeps the order', 'NOT_PROVEN', 'no run shows it']],
  issues: ['* [HIGH] Export accepts 501 invoices', '* Expected: rejected', '* Actual: accepted', '* [LOW] Log line is noisy'],
  missing: ['boundary test at 500'],
});
const copies = (g: GoodPacket) => { const d = join(g.dir, 'validations'); return existsSync(d) ? readdirSync(d).filter(n => n.endsWith('.md')) : []; };
const callsOf = (lines: string[]) => lines.filter(l => l.startsWith('life_store ')).map(l => JSON.parse(l.slice('life_store '.length)));

async function partB(): Promise<void> {
  console.error('\n📋 Part B: runFeedback (task A2)');
  const g = await makeGoodPacketCopy();
  try {
    const file = join(g.repo.tmp, 'returned.md');
    writeFileSync(file, RETURNED);
    const base = { root: g.root, file, sessionId: '', userFile: userFileOf(g), env: {}, now: () => new Date('2026-12-10T08:00:00Z') };
    let r = await runFeedback(base);
    assert(r.exitCode === 0, 'exit 0 on a file that parses, whatever its status (local never blocks on a verdict)', r.lines.join(' / '));
    assert(r.lines[0] === 'feedback: fail (the file said fail), 5 finding(s), 0 marked', 'first line: tightened status, the file\'s status, counts', r.lines[0]);
    const listed = r.lines.filter(l => /^ {2}f-[0-9a-f]{10} /.test(l));
    assert(listed.length === 5 && listed.some(l => l.includes('row fail: [R-2]')) && listed.some(l => l.includes('row not_proven: the export keeps the order')), 'lists the fail and not_proven rows (the second has no id) with keys (14.6)', listed.join(' / '));
    assert(!listed.some(l => l.includes('[R-1]')), 'a pass row is not listed');
    const tail = r.lines.slice(-5);
    assert(tail.every(l => l.startsWith('life_store {')), 'the text output ends with one ready life_store call per unmarked finding (W4)', tail.join(' / '));
    assert(callsOf(r.lines).every(c => c.metadata.source === 'code-review:packet:bulk-export'), 'source is code-review:packet:<id> while the change has no address');
    const md = copies(g);
    assert(md.length === 1 && md[0] === `2026-12-10T08-00-00-000Z-${sha(RETURNED).slice(0, 8)}.md` && readFileSync(join(g.dir, 'validations', md[0]), 'utf-8') === RETURNED, 'the file is copied byte for byte into validations/ (7.1)', md.join());
    const side = JSON.parse(readFileSync(join(g.dir, 'validations', md[0].replace(/\.md$/, '.json')), 'utf-8'));
    assert(side.schema === 'kg-pr-feedback/1' && side.diff_hash === diffHash(g.root, 'origin', 'main').hash && /^sha256:/.test(side.packet_hash) && side.status === 'fail' && side.from === file, 'the sidecar holds the packet\'s hashes at that moment', JSON.stringify(side));
    const keys = listed.map(l => l.trim().split(' ')[0]);
    r = await runFeedback({ ...base, now: () => new Date('2026-12-10T09:00:00Z') });
    assert(JSON.stringify(r.lines.filter(l => /^ {2}f-/.test(l)).map(l => l.trim().split(' ')[0])) === JSON.stringify(keys) && copies(g).length === 1 && r.lines[1].startsWith('already in '), 'a second run: the same keys, no second copy');
    r = await runFeedback({ ...base, mark: ['f-0000000000'] });
    assert(r.exitCode === 2 && readPacket(g.dir).feedback_marked.length === 0, 'an unknown key exits 2 and marks nothing', r.lines.join(' / '));
    r = await runFeedback({ ...base, mark: keys.slice(0, 2) });
    assert(r.exitCode === 0 && JSON.stringify(readPacket(g.dir).feedback_marked) === JSON.stringify(keys.slice(0, 2)), '--mark records the keys in packet.json feedback_marked');
    assert(r.lines[0].endsWith('5 finding(s), 2 marked') && r.lines.filter(l => /^ {2}f-/.test(l)).length === 3 && callsOf(r.lines).length === 3, 'marked findings leave the listing and the calls (14.6)', r.lines.join(' / '));
    r = await runFeedback({ ...base, json: true });
    const j = JSON.parse(r.lines[0]);
    assert(r.exitCode === 0 && j.status === 'fail' && j.findings.length === 3 && j.findings.every((x: { key: string }) => /^f-[0-9a-f]{10}$/.test(x.key)) && j.life_store.length === 3, '--json: the unmarked findings with keys, and their calls (11.3 step 4)');
    const p = readPacket(g.dir); p.change.url = 'https://git.example/mr/7'; writePacket(g.dir, p);
    r = await runFeedback(base);
    assert(callsOf(r.lines).every(c => c.metadata.source === 'code-review:https://git.example/mr/7'), 'source is code-review:<address> once the export recorded it');
    const bad = join(g.repo.tmp, 'bad.md');
    writeFileSync(bad, RETURNED.replace('### Missing Evidence', '### Something else'));
    r = await runFeedback({ ...base, file: bad });
    assert(r.exitCode === 4 && r.lines.join('\n').includes('"### Missing Evidence" is missing') && copies(g).length === 1 && readPacket(g.dir).feedback_marked.length === 2, 'a missing heading exits 4, names it, copies and stores nothing (13, 14.6)', r.lines.join(' / '));
    r = await runFeedback({ ...base, file: join(g.repo.tmp, 'absent.md') });
    assert(r.exitCode === 2, 'a file that does not exist exits 2');
    const oddName = join(g.repo.tmp, "Validation (1) $(x) it's.md");
    writeFileSync(oddName, RETURNED.replace('Log line is noisy', 'Noisy \x1b]52;c;ZXZpbA==\x07 line\r'));
    r = await runFeedback({ ...base, file: oddName });
    assert(!r.lines.join('\n').includes('\x1b') && !r.lines.join('\n').includes('\x07') && !r.lines.join('\n').includes('\r'), 'MED-2: no ESC, BEL or CR reaches the printed lines', JSON.stringify(r.lines));
    const markLine = r.lines.find(l => l.startsWith('after storing them: ')) ?? '';
    assert(markLine.startsWith(`after storing them: kg change feedback '${oddName.replace(/'/g, "'\\''")}' --mark `), 'LOW-3: the printed --mark line single-quotes the path (a quote becomes \'\\\'\')', markLine);
  } finally { g.cleanup(); }
}

async function partC(): Promise<void> {
  console.error('\n📋 Part C: the CLI (task A3)');
  const g = await makeGoodPacketCopy();
  try {
    const file = join(g.repo.tmp, 'returned.md');
    writeFileSync(file, RETURNED);
    let r = g.kg(['pr', 'feedback', file]);
    const outLines = r.out.trimEnd().split('\n');
    assert(r.status === 0 && outLines[0].startsWith('feedback: fail') && outLines[outLines.length - 1].startsWith('life_store {'), 'kg pr feedback <file>: exit 0, stdout ends with a ready call', r.out + r.errOut);
    r = g.kg(['pr', 'feedback', file, '--json']);
    let doc: { findings: Array<{ key: string }> } | null = null;
    try { doc = JSON.parse(r.out); } catch { /* not JSON */ }
    assert(r.status === 0 && doc?.findings.length === 5, '--json prints one JSON document on stdout', r.out);
    const key = doc?.findings[0].key ?? '';
    r = g.kg(['pr', 'feedback', file, '--mark', key]);
    assert(r.status === 0 && readPacket(g.dir).feedback_marked.includes(key), '--mark KEYS through the CLI', r.errOut);
    r = g.kg(['pr', 'feedback']);
    assert(r.status === 2 && r.errOut.includes('usage: kg change feedback <file>'), 'no file: exit 2 with the usage line', r.errOut);
    r = g.kg(['pr', '--help']);
    assert(/subcommands: .*\bfeedback\b/.test(r.errOut), 'kg pr --help lists feedback', r.errOut);
  } finally { g.cleanup(); }
}

async function partD(): Promise<void> {
  console.error('\n📋 Part D: the learning loop through a temp daemon (task A4; needs npm run build)');
  const g = await makeGoodPacketCopy();
  const d = await startTempDaemon(g.root);
  try {
    const file = join(g.repo.tmp, 'returned.md');
    writeFileSync(file, RETURNED);
    const j = JSON.parse((await runFeedback({ root: g.root, file, json: true, sessionId: '', userFile: userFileOf(g), env: {} })).lines[0]);
    const ids: string[] = [];
    for (const call of j.life_store) {
      const res = await d.rpc('life_store', call) as { id: string; duplicate_of?: string };
      ids.push(res.duplicate_of ?? res.id);
    }
    assert(ids.length === 5 && ids.every(Boolean), 'every printed call is accepted by life_store as printed (schema, life: tag)', JSON.stringify(ids));
    const q = await d.rpc('knowledge_query', { query: j.life_store[1].content, filters: { layer: 'operational', tags: ['pr-finding'] } }) as { chunks: Array<{ id: string }> };
    assert(q.chunks.some(c => c.id === ids[1]), 'the next Output step\'s query (layer operational, tag pr-finding) retrieves the learning (15 item 5)', JSON.stringify(q.chunks.map(c => c.id)));
    const plain = await d.rpc('knowledge_query', { query: j.life_store[1].content }) as { chunks: Array<{ id: string }> };
    assert(!plain.chunks.some(c => ids.includes(c.id)), 'without the layer filter the query returns none of them (11.1)');
    await new Promise(res => setTimeout(res, 3000)); // let a debounced export run, if one were queued
    const syncChunks = join(g.kgDir, 'sync', 'chunks');
    const exported = itemFiles(syncChunks).map(n => readFileSync(join(syncChunks, n), 'utf-8')).filter(t => t.includes('pr-finding'));
    assert(exported.length === 0, 'the learnings stay local: none reaches .knowledge-graph/sync/ (11.3, EXCLUDED_LAYERS)');
  } finally { await d.stop(); g.cleanup(); }
}

async function partE(): Promise<void> {
  console.error('\n📋 Part E: a returned file with an issue that cannot be read (knowle-k48w6ey)');
  const g = await makeGoodPacketCopy();
  try {
    const cases: Array<[string, string, string]> = [
      ['a sign', answer({ issues: ['HIGH: Boundary not tested'] }), 'the first is "HIGH: Boundary not tested"'],
      ['an empty issues section', answer().replace('### Issues Found\nNone.', '### Issues Found'), '"### Issues Found" holds neither an issue nor "None."'],
    ];
    for (const [name, text, problem] of cases) {
      const file = join(g.repo.tmp, 'unread.md');
      writeFileSync(file, text);
      const r = await runFeedback({ root: g.root, file, sessionId: '', userFile: userFileOf(g), env: {} });
      console.error(r.lines.map(l => `     ${l}`).join('\n'));
      assert(r.exitCode === 4 && r.lines.join('\n').includes(problem) && copies(g).length === 0 && readPacket(g.dir).feedback_marked.length === 0, `R-9: a file with ${name} is refused with exit 4, the problem is printed, nothing is copied or stored`, `exit ${r.exitCode}, ${copies(g).length} copies`);
    }
    const two = join(g.repo.tmp, 'two.md');
    writeFileSync(two, answer({ issues: ['* [HIGH] Boundary not tested', '* Evidence: no test at 500', '* Evidence: no test at 501'] }));
    const t = await runFeedback({ root: g.root, file: two, sessionId: '', userFile: userFileOf(g), env: {} });
    assert(t.exitCode === 0 && t.lines.join('\n').includes('no test at 500\nno test at 501'), 'R-3: a returned file: a finding with two evidence lines keeps both (knowle-5grc3ck)', t.lines.join(' / ').slice(0, 400));
  } finally { g.cleanup(); }
}

async function main(): Promise<void> {
  const only = process.argv[2];
  if (!only || only === 'A') await partA();
  if (!only || only === 'B') await partB();
  if (!only || only === 'C') await partC();
  if (!only || only === 'D') await partD();
  if (!only || only === 'E') await partE();
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
