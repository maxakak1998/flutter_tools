/**
 * Shared helpers of the three pr-lint test files (pr-lint-test.ts, pr-lint-extra-test.ts, pr-lint-proof-test.ts):
 * the check counter, the lint call, re-proving after a commit, file edits and the one-mutation-per-rule runner.
 */
import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { makeGoodPacketCopy, type GoodPacket, type GoodOptions } from './pr-fixture.js';
import { runLint, type LintRun } from '../../src/pr/lint.js';

let passed = 0;
let failed = 0;
export function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
export const lint = (g: GoodPacket, complete = true): Promise<LintRun> =>
  runLint({ root: g.root, complete, sessionId: '', userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {} });
/** Capture every row set of the fixture again and re-sync: after a new commit only the rule under test fires. */
export async function reprove(g: GoodPacket): Promise<void> {
  if (g.beadRef.includes('hot')) await g.capture(['H-1'], ['make', 'gate']);
  else { await g.capture(['EV-1', 'EV-3'], ['make', 'gate', 'TEST=test/export_test.dart']); await g.capture(['EV-2', 'EV-4', 'EV-5'], ['make', 'gate']); }
  await g.resync();
}
export const ids = (r: LintRun) => [...new Set(r.violations.map(v => v.rule))].sort().join(',');
export const edit = (g: GoodPacket, file: string, f: (s: string) => string) => writeFileSync(join(g.dir, file), f(readFileSync(join(g.dir, file), 'utf-8')));
export const editJson = (g: GoodPacket, file: string, f: (o: any) => void) => { const o = JSON.parse(readFileSync(join(g.dir, file), 'utf-8')); f(o); writeFileSync(join(g.dir, file), JSON.stringify(o, null, 2)); };

export interface Case { rule: string; complete?: boolean; opts?: GoodOptions; mutate: (g: GoodPacket) => void | Promise<void>; also?: (r: LintRun) => boolean; note?: string }

/** Run one mutation per case on a fresh good packet; each must produce its rule's id and no other. */
export async function runCases(cases: Case[]): Promise<void> {
  for (const c of cases) {
    const g = await makeGoodPacketCopy(c.opts);
    try {
      await c.mutate(g);
      const r = await lint(g, c.complete ?? true);
      const label = `${c.rule}${c.note ? ` (${c.note})` : ''}`;
      assert(ids(r) === c.rule && (c.also ? c.also(r) : true), `${label}: exactly ${c.rule}`, `got [${ids(r)}] ${r.violations.map(v => `${v.rule} ${v.file}:${v.line ?? ''} ${v.item ?? ''} ${v.reason}`).join(' / ')}`);
    } finally { g.cleanup(); }
  }
}

/** Print the totals and exit; the last line of every pr-lint test file. */
export function finish(): never {
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}
