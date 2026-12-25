#!/usr/bin/env npx tsx
/**
 * `pr.approvals` (board-approvals R-1; E-1, E-2, E-3): the four owner approval points, their built-in values,
 * the stricter-only policy, F6 findings, and this repository's own release setting. Temp project and HOME; no daemon.
 */
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync, readFileSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { loadSettings, getSetting, type LoadOptions } from '../src/pr/settings.js';
import { makePrProject } from './fixtures/pr-fixture.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'kg-approvals-settings-')));
const root = join(tmp, 'proj');
const kg = join(root, '.knowledge-graph');
const userFile = join(tmp, 'home', '.knowledge-graph', 'knowledge.json');
mkdirSync(kg, { recursive: true });
mkdirSync(join(tmp, 'home', '.knowledge-graph'), { recursive: true });
const POINTS = ['epic', 'output', 'handover', 'release'];

function files(f: { user?: object; shared?: object; local?: object }): void {
  writeFileSync(userFile, JSON.stringify(f.user ?? {}));
  writeFileSync(join(kg, 'settings.json'), JSON.stringify(f.shared ?? {}));
  if (f.local) writeFileSync(join(kg, 'settings.local.json'), JSON.stringify(f.local));
  else rmSync(join(kg, 'settings.local.json'), { force: true });
}
const load = (extra: Partial<LoadOptions> = {}) => loadSettings({ projectRoot: root, userFile, env: {}, ...extra });
const A = (o: Record<string, string>) => ({ pr: { approvals: o } });

const fx = makePrProject({ prefix: 'kg-approvals-settings-fx-' });
try {
  console.error('\n📋 E-1: nothing set, epic and handover are owner, output and release are agent');
  files({});
  let s = load();
  for (const p of POINTS) { const want = p === 'release' || p === 'output' ? 'agent' : 'owner'; assert(getSetting(s, `pr.approvals.${p}`) === want, `${p} is ${want} by default`); }
  assert(s.findings.length === 0, 'no finding for the defaults', s.findings.map(f => f.message).join('; '));

  console.error('\n📋 E-2: the stricter value wins, never the other way');
  files({ shared: A({ handover: 'owner' }), local: A({ handover: 'agent' }) });
  s = load();
  assert(getSetting(s, 'pr.approvals.handover') === 'owner', 'shared owner, local agent: owner');
  assert(s.findings.some(f => f.rule === 'F2' && f.key === 'pr.approvals.handover' && f.source.endsWith('settings.local.json') && !f.fatal), 'F2 ignored line names the local file');
  files({ shared: A({ handover: 'agent' }), local: A({ handover: 'owner' }) });
  s = load();
  assert(getSetting(s, 'pr.approvals.handover') === 'owner' && !s.findings.some(f => f.rule === 'F2'), 'shared agent, local owner: owner, no F2');
  files({ user: A({ epic: 'owner' }), shared: A({ epic: 'agent' }) });
  assert(getSetting(load(), 'pr.approvals.epic') === 'owner', 'user owner is not lowered by the team agent');
  files({ shared: A({ release: 'owner' }) });
  assert(getSetting(load(), 'pr.approvals.release') === 'owner' && getSetting(load(), 'pr.approvals.epic') === 'owner', 'one point set leaves the others at their built-in value');
  files({ shared: A({ epic: 'agent' }) });
  assert(getSetting(load(), 'pr.approvals.epic') === 'agent', 'the shared agent replaces the built-in owner');

  let r = fx.kg(['settings', 'set', 'pr.approvals.handover', '"owner"', '--shared']);
  assert(r.status === 0, 'set owner in the shared file works', r.out + r.errOut);
  r = fx.kg(['settings', 'set', 'pr.approvals.handover', '"agent"', '--local']);
  assert(r.status === 2 && /stricter-only/.test(r.out + r.errOut), 'set agent in the local file over a team owner is refused as stricter-only', r.out + r.errOut);
  r = fx.kg(['settings', 'set', 'pr.approvals.handover', '"owner"', '--local']);
  assert(r.status === 0, 'set owner in the local file works', r.out + r.errOut);

  console.error('\n📋 E-3: F6 fatal findings');
  files({ shared: A({ handover: 'yes' }) });
  s = load();
  assert(s.findings.some(f => f.rule === 'F6' && f.fatal && f.message.startsWith('F6 .knowledge-graph/settings.json: pr.approvals.handover must be "agent" or "owner"')), 'a bad value is F6', s.findings.map(f => f.message).join('; '));
  files({ shared: A({ merge: 'owner' }) });
  s = load();
  assert(s.findings.some(f => f.rule === 'F6' && f.fatal && f.message.includes('pr.approvals.merge is not an approval point (epic, output, handover, release)')), 'an unknown point is F6', s.findings.map(f => f.message).join('; '));
  r = fx.kg(['settings', 'show']);
  assert(r.status === 0, 'setup: show works on the fixture');
  writeFileSync(join(fx.kgDir, 'settings.local.json'), JSON.stringify(A({ handover: 'yes' })));
  r = fx.kg(['settings', 'show']);
  assert(r.status === 2 && r.errOut.includes('F6 .knowledge-graph/settings.local.json'), 'the command exits 2 with the F6 line', r.out + r.errOut);
  rmSync(join(fx.kgDir, 'settings.local.json'), { force: true });
  r = fx.kg(['settings', 'set', 'pr.approvals.handover', '"yes"', '--shared']);
  assert(r.status === 2 && (r.out + r.errOut).includes('F6 .knowledge-graph/settings.json'), 'set of a bad value in the shared file is refused with F6', r.out + r.errOut);

  console.error('\n📋 this repository: epic, output and handover agent, release owner');
  const repoRoot = new URL('..', import.meta.url).pathname;
  const mine = JSON.parse(readFileSync(join(repoRoot, '.knowledge-graph', 'settings.json'), 'utf-8'));
  assert(JSON.stringify(mine.pr?.approvals) === JSON.stringify({ epic: 'agent', output: 'agent', handover: 'agent', release: 'owner' }), 'the four points of .knowledge-graph/settings.json', JSON.stringify(mine.pr?.approvals));
} finally {
  fx.cleanup();
  rmSync(tmp, { recursive: true, force: true });
}
console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
