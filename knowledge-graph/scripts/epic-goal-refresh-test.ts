#!/usr/bin/env npx tsx
/**
 * An epic-origin goal follows the Epic's current text (Epic knowle-p4knd8w, R-4, E-4, dogfood item 25): after the Epic's content
 * changes, `freshGoal` (used by kg prime, kg goal pre-edit and kg context) rewrites a goal whose origin is `epic`; agent and
 * manual goals are never touched (BR-3). Temp folders only. Usage: npx tsx scripts/epic-goal-refresh-test.ts
 */
import { mkdtempSync, mkdirSync, realpathSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { readGoal, writeGoal } from '../src/goal-store.js';
import { makePrProject, writeBead, epicDescription, FIX_TITLE, BEAD_REF } from './fixtures/pr-fixture.js';
import { readBeadFromSync } from '../src/pr/bead.js';
import { applyEpicGoal, freshGoal } from '../src/pr/epic-goal.js';

let passed = 0, failed = 0;
const assert = (ok: boolean, name: string, d?: string) => { if (ok) { console.error(`  ✅ ${name}`); passed++; } else { console.error(`  ❌ ${name}${d ? ` — ${d}` : ''}`); failed++; } };

const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'kg-goal-refresh-')));
process.env.KG_SESSIONS_DIR = join(TMP, 'sessions');
mkdirSync(process.env.KG_SESSIONS_DIR, { recursive: true });
const fx = makePrProject({ prefix: 'kg-goal-refresh-' });
try {
  const set = fx.set();
  const project = { kgDir: fx.kgDir, projectDir: fx.root };
  writeBead(fx.kgDir, BEAD_REF, FIX_TITLE, epicDescription(set), 1, 'Kiet');
  const v1 = readBeadFromSync(fx.kgDir, BEAD_REF)!;
  applyEpicGoal({ kgDir: fx.kgDir, sessionId: 'RS1', bead: v1, set, scope: [] });
  const before = readGoal(fx.kgDir, 'RS1')!;
  console.error('\n📋 R-4: the Epic did not change');
  assert(freshGoal(project, 'RS1')?.set_at === before.set_at && before.origin?.kind === 'epic', 'an unchanged Epic leaves the goal as it is');

  console.error('\n📋 R-4: the Epic changed (version 2, a new acceptance criterion)');
  writeBead(fx.kgDir, BEAD_REF, FIX_TITLE, epicDescription(set).replace('- [AC-2]', '- [AC-9] A brand new criterion about refunds.\n- [AC-2]'), 2, 'Kiet');
  const v2 = readBeadFromSync(fx.kgDir, BEAD_REF)!;
  const g = freshGoal(project, 'RS1')!;
  assert(g.origin?.kind === 'epic' && g.origin.content_sha256 === v2.contentSha256 && g.origin.bead_version === 2, 'the goal origin names the new version and hash', JSON.stringify(g.origin));
  assert((g.done_criteria ?? '').includes('AC-9 A brand new criterion about refunds.'), 'the done criteria come from the new text', g.done_criteria);
  assert(readGoal(fx.kgDir, 'RS1')?.done_criteria === g.done_criteria, 'the file on disk holds the new goal, so the next prime and pre-edit show it');
  assert(freshGoal(project, 'RS1')?.set_at === g.set_at, 'a second call changes nothing (the hash matches now)');

  console.error('\n📋 E-4: agent and manual goals are never rewritten');
  writeGoal(fx.kgDir, 'RS2', { goal: 'agent goal', issue_ref: BEAD_REF, done_criteria: 'mine' }, { kind: 'agent' });
  writeGoal(fx.kgDir, 'RS3', { goal: 'manual goal', issue_ref: BEAD_REF, done_criteria: 'theirs' }, { kind: 'manual' });
  assert(freshGoal(project, 'RS2')?.done_criteria === 'mine' && freshGoal(project, 'RS3')?.done_criteria === 'theirs', 'BR-3: an agent goal and a manual goal for the same bead stay as written');
  assert(freshGoal(project, 'NOGOAL') === null, 'no goal: null');
  writeGoal(fx.kgDir, 'RS4', { goal: 'epic goal without a hash', issue_ref: BEAD_REF }, { kind: 'epic' });
  assert(freshGoal(project, 'RS4')?.goal === 'epic goal without a hash', 'an epic-origin goal with no recorded hash is kept (nothing to compare)');
} finally { fx.cleanup(); rmSync(TMP, { recursive: true, force: true }); }
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
