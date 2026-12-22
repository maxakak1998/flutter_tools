#!/usr/bin/env npx tsx
/**
 * scripts/review-rounds-measure.ts on fixture review records in a temporary folder: rounds until the first converged record
 * (`open` when none), counted findings per round, bead-first-review-after-file-review pairs (equal text below the title line),
 * each bar at its threshold (1 vs 2 pairs; 1 of 5 vs 2 of 8 texts over 4 rounds), skipped records and an empty folder.
 * Usage: npx tsx scripts/review-rounds-measure-test.ts
 */
import { spawnSync } from 'child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { listRecords, writeRecord, type ReviewFinding, type ReviewRecord } from '../src/pr/agent-review.js';
import { NO_EARLIER_REVIEW } from '../src/pr/review-converge.js';
import { formatReport, measure } from './review-rounds-measure.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const REPO = new URL('..', import.meta.url).pathname;
let clock = 0;
const finding = (severity: string, counted?: boolean): ReviewFinding => ({ severity, title: 't', evidence: 'e', expected: 'x', actual: 'a', ...(counted === undefined ? {} : { counted }) });
function rec(o: Partial<ReviewRecord> & { source: string; text?: string }): ReviewRecord {
  clock++;
  const stamp = new Date(Date.UTC(2026, 11, 1, 0, 0, clock)).toISOString();
  const text = o.text ?? `Title\nbody of ${o.source}`;
  return {
    schema: 'kg-review/1', kind: 'epic', sha256: `sha256:${clock.toString(16).padStart(8, '0')}${'a'.repeat(56)}`, status: 'fail', model_status: 'fail', findings: [], text: '', error: null,
    runner: 'claude', launcher: 'claude', model: 'opus', prompt_sha256: 'p', kg_version: '1', started_at: stamp, finished_at: stamp,
    reviewed_text: text, ...o,
  } as ReviewRecord;
}
function folder(records: ReviewRecord[]): string {
  const dir = mkdtempSync(join(tmpdir(), 'kg-rounds-measure-'));
  for (const r of records) writeRecord(dir, r);
  return dir;
}
const run = (records: ReviewRecord[]) => { const dir = folder(records); try { return measure(listRecords(dir)); } finally { rmSync(dir, { recursive: true, force: true }); } };
/** n rounds of one text: the first n-1 fail, the last one is converged (or open). */
const rounds = (source: string, n: number, converged: boolean): ReviewRecord[] =>
  Array.from({ length: n }, (_, i) => rec({ source, findings: i < n - 1 ? [finding('high'), finding('medium')] : [], converged: converged && i === n - 1, status: i === n - 1 && converged ? 'pass' : 'fail' }));
const pair = (name: string, severities: string[], sameText = true): ReviewRecord[] => [
  rec({ source: `${name}-epic.md`, status: 'pass', text: 'Old title\nthe body' }),
  rec({ source: `bead ${name}`, first_review_reason: NO_EARLIER_REVIEW, findings: severities.map(s => finding(s)), text: `${sameText ? 'New title' : 'Old title'}\n${sameText ? 'the body' : 'a different body'}` }),
];

console.error('\n📋 Rounds and counted findings (R-9, R-10)');
{
  const r = run([...rounds('a-epic.md', 3, true), ...rounds('b-epic.md', 2, false), rec({ source: 'c-epic.md', findings: [finding('low'), finding('medium', false)], converged: true, status: 'pass' })]);
  const t = (s: string) => r.texts.find(x => x.source === s);
  assert(t('a-epic.md')?.rounds === 3 && t('a-epic.md')?.open === false, 'a text converged in its third round has 3 rounds and is not open');
  assert(t('b-epic.md')?.rounds === 2 && t('b-epic.md')?.open === true, 'a text with no converged record shows its rounds so far, open');
  assert(t('a-epic.md')?.perRound.join('|') === '1 high, 1 medium|1 high, 1 medium|none', 'counted findings per round by severity', t('a-epic.md')?.perRound.join('|'));
  assert(t('c-epic.md')?.perRound[0] === '1 low', 'a finding marked counted: false is not counted', t('c-epic.md')?.perRound[0]);
  const text = formatReport(r);
  assert(text.includes('epic b-epic.md: 2 rounds (open)') && text.includes('r1: 1 high, 1 medium; r2: 1 high, 1 medium'), 'the report line names the text, the rounds, open and the findings per round', text);
}

console.error('\n📋 Skipped records (E-5)');
{
  const r = run([
    rec({ source: 'x-epic.md', status: 'pass', converged: true }),
    rec({ source: 'no-text-epic.md', reviewed_text: undefined }),
    rec({ source: 'err-epic.md', status: 'error' }),
    rec({ source: 'cov', kind: 'coverage' }),
  ]);
  assert(r.texts.length === 1 && r.skipped === 3, 'a record with no reviewed_text, an error record and a coverage record are skipped and counted', `${r.texts.length} texts, ${r.skipped} skipped`);
  assert(formatReport(r).includes('skipped: 3 records'), 'one skipped line');
}

console.error('\n📋 Pairs and bar (a) (R-10)');
{
  const one = run([...pair('p1', ['high', 'low'])]);
  assert(one.pairs.length === 1 && one.pairs[0].counted === 1, 'a bead first review after a passing file review of equal text below the title is a pair; only MEDIUM or higher counts', JSON.stringify(one.pairs));
  assert(one.barA === false && formatReport(one).includes('bar (a): not met (1 pairs with a counted MEDIUM or higher)'), 'bar (a) is not met at 1 pair');
  const two = run([...pair('p1', ['high']), ...pair('p2', ['medium'])]);
  assert(two.barA === true && formatReport(two).includes('bar (a): met (2 pairs with a counted MEDIUM or higher)'), 'bar (a) is met at 2 pairs');
  assert(run(pair('p3', ['high'], false)).pairs.length === 0, 'no pair when the text below the title line differs');
  const failing = [rec({ source: 'p4-epic.md', status: 'fail', text: 'T\nthe body' }), rec({ source: 'bead p4', first_review_reason: NO_EARLIER_REVIEW, findings: [finding('high')], text: 'T2\nthe body' })];
  assert(run(failing).pairs.length === 0, 'no pair when the file review did not pass');
  const second = [...pair('p5', ['high']).slice(0, 1), rec({ source: 'bead p5', first_review_reason: 'the text changed', findings: [finding('high')], text: 'T2\nthe body' })];
  assert(run(second).pairs.length === 0, 'no pair for a bead review that is not a first review');
  assert(run([...pair('p6', ['low'])]).barA === false && run([...pair('p6', ['low']), ...pair('p7', ['low'])]).barA === false, 'pairs whose findings are all LOW do not meet bar (a)');
}

console.error('\n📋 Bar (b) (R-10)');
{
  const mk = (long: number, short: number): ReviewRecord[] => [
    ...Array.from({ length: long }, (_, i) => rounds(`long${i}-epic.md`, 5, true)).flat(),
    ...Array.from({ length: short }, (_, i) => rounds(`short${i}-epic.md`, 2, true)).flat(),
  ];
  const a = run(mk(1, 4));
  assert(a.barB === false && formatReport(a).includes('bar (b): not met (1 of 5 texts over 4 rounds)'), '1 of 5 texts over 4 rounds is not met');
  const b = run(mk(2, 6));
  assert(b.barB === true && formatReport(b).includes('bar (b): met (2 of 8 texts over 4 rounds)'), '2 of 8 texts over 4 rounds is met');
  assert(run(rounds('four-epic.md', 4, true)).over4 === 0, 'exactly 4 rounds is not over 4');
}

console.error('\n📋 No records (R-9)');
{
  const r = measure([]);
  assert(r.barA === false && r.barB === false && r.texts.length === 0, 'no records: both bars not met');
  const proj = mkdtempSync(join(tmpdir(), 'kg-rounds-empty-'));
  try {
    mkdirSync(join(proj, '.knowledge-graph'), { recursive: true });
    writeFileSync(join(proj, '.knowledge-graph', 'config.json'), JSON.stringify({ project_id: 'p', project_name: 'empty' }));
    const run1 = spawnSync(process.execPath, [join(REPO, 'node_modules', 'tsx', 'dist', 'cli.mjs'), join(REPO, 'scripts', 'review-rounds-measure.ts')], { cwd: proj, encoding: 'utf-8', env: { ...process.env, CLAUDE_PROJECT_DIR: '' } });
    assert(run1.status === 0 && run1.stdout.includes('bar (a): not met (0 pairs with a counted MEDIUM or higher)') && run1.stdout.includes('bar (b): not met (0 of 0 texts over 4 rounds)'), 'the script exits 0 on an empty project and prints both bars not met', `${run1.status} ${run1.stdout}${run1.stderr}`);
  } finally { rmSync(proj, { recursive: true, force: true }); }
}

console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
