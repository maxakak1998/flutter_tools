#!/usr/bin/env npx tsx
/**
 * `kg change evidence rerun` (Epic knowle-sihi315, R-5, E-5): after a rebase or a new commit, re-run each out-of-date
 * recorded test command once and list what only a person can redo. Needs `npm run build`.
 * Usage: npx tsx scripts/pr-evidence-rerun-test.ts
 */
import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { makeGoodPacketCopy, withRefs, type GoodPacket } from './fixtures/pr-fixture.js';
import { commitAll } from './fixtures/pr-git.js';
import { loadLedger, recordId } from '../src/pr/evidence.js';
import { spawnSync } from 'child_process';
import { lacksRule } from './fixtures/rule-id.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const runs = (g: GoodPacket) => loadLedger(g.dir).records.filter(r => r.kind === 'run');
const rerun = (g: GoodPacket) => g.kg(['pr', 'evidence', 'rerun', '--packet', g.id]);
const text = (r: { out: string; errOut: string }) => `${r.out}\n${r.errOut}`;
const own = (g: GoodPacket, body: string) => { writeFileSync(join(g.root, 'lib', 'export.dart'), body); commitAll(g.root, withRefs('own line', g.beadRef)); };

const g = await makeGoodPacketCopy();
try {
  const n0 = runs(g).length;
  let r = rerun(g);
  assert(r.status === 0 && text(r).includes('nothing to re-run: every proof is for the current change') && runs(g).length === n0, 'every proof current: nothing to re-run, exit 0, nothing run', text(r));

  // a red-first run kept on purpose: a failing run named by a problem line
  await g.capture(['EV-5'], ['false']);
  const red = runs(g).find(x => x.command === 'false')!;
  const todo = join(g.dir, 'TODO.md');
  writeFileSync(todo, readFileSync(todo, 'utf-8').replace(/## Problems[\s\S]*$/, `## Problems\n- [PB-1] pre-fix failing run kept on purpose ${red.id}\n`));
  // an attached file for EV-4
  const f = join(g.repo.tmp, 'capture.txt'); writeFileSync(f, 'a capture\n');
  const att = g.kg(['pr', 'evidence', 'attach', '--row', 'EV-4', '--steps', 'open the capture', '--packet', g.id, f]);
  assert(att.status === 0, 'setup: a file is attached for EV-4', text(att));

  own(g, 'void exportInvoices() { /* max 1000 */ }\n');
  const before = runs(g).length;
  writeFileSync(join(g.root, 'dirty.txt'), 'uncommitted\n');
  r = rerun(g);
  assert(r.status === 1 && /working tree/.test(text(r)) && runs(g).length === before, 'E-5: a dirty tree: exit 1, nothing run', text(r));
  commitAll(g.root, withRefs('clean again', g.beadRef));
  const before2 = runs(g).length;

  r = rerun(g);
  const added = runs(g).slice(before2);
  const cmds = added.map(x => x.command);
  assert(added.length === 2 && cmds.includes('make gate TEST=test/export_test.dart') && cmds.includes('make gate'), 'E-5: each out-of-date command ran once (two commands, not five rows)', JSON.stringify(cmds));
  assert(added.find(x => x.command === 'make gate TEST=test/export_test.dart')?.rows.join() === 'EV-1,EV-3', 'E-5: a command that proved two rows ran once and keeps both rows');
  assert(!cmds.includes('false'), 'E-5: the red-first run is left alone');
  assert(/rerun EV-1,EV-3: make gate TEST=test\/export_test\.dart -> exit 0 \(r-[0-9a-f]{8}\)/.test(text(r)), 'E-5: one line per run with rows, command, exit and id', text(r));
  assert(/EV-4 attached file capture\.txt: kg change evidence attach --row EV-4 --steps 'open the capture'/.test(text(r)), 'E-5: the attached file is listed with its attach command', text(r));
  assert(r.status === 1, 'E-5: exit 1 while an attached file is left to redo', text(r));

  const g2 = g.kg(['pr', 'evidence', 'attach', '--row', 'EV-4', '--steps', 'open the capture', '--packet', g.id, f]);
  assert(g2.status === 0, 'setup: the file is attached again');
  r = rerun(g);
  assert(r.status === 0 && text(r).includes('nothing to re-run') && runs(g).length === before2 + 2, 'E-5: after the attach again: nothing to re-run, exit 0', text(r));
  // the flow ends a red-first run with its retirement (the attached log is the proof); then nothing stale is left
  assert(g.kg(['pr', 'evidence', 'retire', red.id, '--reason', 'pre-fix failing run kept as attached log', '--packet', g.id]).status === 0, 'setup: the red-first run is retired');
  r = rerun(g);
  assert(r.status === 0 && text(r).includes('nothing to re-run'), 'E-5: after the retirement: nothing to re-run, exit 0', text(r));
  const lint = g.kg(['pr', 'lint', '--complete', '--packet', g.id]);
  assert(['W4', 'E1', 'E7'].every(id => lacksRule(lint.out + lint.errOut, id)), 'E-5: lint --complete has no stale-proof line', lint.out + lint.errOut);

  // a command that now fails is recorded with its exit code, exit 1
  own(g, 'void exportInvoices() { /* max 2000 */ }\n');
  writeFileSync(join(g.root, 'Makefile'), 'gate:\n\t@exit 3\nfail:\n\t@exit 1\n');
  commitAll(g.root, withRefs('break the gate', g.beadRef));
  const before3 = runs(g).length;
  r = rerun(g);
  const failedRuns = runs(g).slice(before3).filter(x => x.exit_code !== 0);
  assert(r.status === 1 && failedRuns.length >= 1 && /-> exit [1-9]/.test(text(r)), 'E-5: a command that now fails is recorded with its exit code, exit 1', text(r));
} finally { g.cleanup(); }

// Epic knowle-jpcdd00: an old-code proof is never re-run, and the attach line keeps its steps whole
const g3 = await makeGoodPacketCopy();
try {
  const gate = runs(g3).find(x => x.command === 'make gate')!;
  const oldRec: Record<string, unknown> = { ...gate, old_code: true, rows: ['EV-4'], command: 'make gate TEST=old', exit_code: 1, diff_hash: 'sha256:' + 'a'.repeat(64), started_at: new Date(Date.now() + 1000).toISOString() };
  delete oldRec.id; oldRec.id = recordId(oldRec);
  writeFileSync(join(g3.dir, 'runs', `${oldRec.id}.json`), `${JSON.stringify(oldRec, null, 2)}\n`);
  own(g3, 'void exportInvoices() { /* max 3000 */ }\n');
  const known = new Set(runs(g3).map(x => x.id)); // the ledger is sorted by start time, so new records are found by id, not by position
  const r4 = rerun(g3);
  const cmds4 = runs(g3).filter(x => !known.has(x.id)).map(x => x.command);
  assert(cmds4.length > 0 && !cmds4.some(c => c?.includes('TEST=old')) && !/TEST=old/.test(r4.out), 'E-4: rerun runs the current-code commands only, never an old-code one, and does not list it', `${cmds4.join(' | ')}\n${text(r4)}`);

  const steps = `list "$f" with \`ls\` in "$CLAUDE_PROJECT_DIR" and see it's red`;
  const cap = join(g3.repo.tmp, 'capture.txt'); writeFileSync(cap, 'a capture\n');
  const att = g3.kg(['pr', 'evidence', 'attach', '--row', 'EV-5', '--steps', steps, '--packet', g3.id, cap]);
  assert(att.status === 0, 'setup: a file with awkward steps is attached', text(att));
  own(g3, 'void exportInvoices() { /* max 4000 */ }\n');
  const r8 = rerun(g3);
  const line = r8.out.split('\n').find(l => l.includes('attached file capture.txt')) ?? '';
  const m = line.match(/--steps (.*) \/tmp\/\S+$/);
  assert(!!m, 'E-8: the rerun line has --steps <steps> /tmp/<file>', r8.out);
  if (m) {
    const shown = spawnSync('bash', ['-c', `printf %s ${m[1]}`], { encoding: 'utf-8', env: { ...process.env, f: 'EXPANDED', CLAUDE_PROJECT_DIR: '/expanded' } }).stdout;
    assert(shown === steps, 'E-8: the printed steps, run through bash, are the stored steps byte for byte', `${JSON.stringify(shown)} vs ${JSON.stringify(steps)}`);
  }
} finally { g3.cleanup(); }

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
