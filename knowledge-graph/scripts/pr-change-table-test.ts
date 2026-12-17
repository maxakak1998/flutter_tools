#!/usr/bin/env npx tsx
/** Spec 6.8 change table and the rest of 14.2: template edits need no source change. */
import { readFileSync, writeFileSync, cpSync, rmSync } from 'fs';
import { join } from 'path';
import { gitc, commitAll } from './fixtures/pr-git.js';
import { makeGoodPacketCopy, withRefs, fixFill, FIX_PHASES, writeBead, FIX_TITLE, epicDescription, type GoodPacket } from './fixtures/pr-fixture.js';
import { runLint } from '../src/pr/lint.js';
import { runGate } from '../src/pr/gate.js';
import { renderDocument } from '../src/pr/render.js';
import { shippedTemplatesDir } from '../src/pr/templates.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const lint = (g: GoodPacket) => runLint({ root: g.root, complete: true, sessionId: '', userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {} });
const rd = (d: string, f: string) => readFileSync(join(d, f), 'utf-8');
const wr = (d: string, f: string, s: string) => writeFileSync(join(d, f), s);
const js = (d: string, f: string) => JSON.parse(rd(d, f));
const wj = (d: string, f: string, v: unknown) => wr(d, f, JSON.stringify(v, null, 2));

const ROWS: Array<[string, (d: string) => void, boolean]> = [
  ['rename an Epic heading', d => { wr(d, 'EPIC.md', rd(d, 'EPIC.md').replace('# Out of scope', '# Non-goals')); const r = js(d, 'EPIC.roles.json'); r.sections.find((x: { heading: string }) => x.heading === '# Out of scope').heading = '# Non-goals'; wj(d, 'EPIC.roles.json', r); }, true],
  ['reorder Output sections', d => {
    wr(d, 'OUTPUT.md', rd(d, 'OUTPUT.md').replace(/(## Expected Behavior\n[\s\S]*?)(## Expected Development Workflow\n[\s\S]*?)(## Acceptance Criteria)/, '$2$1$3'));
    const r = js(d, 'OUTPUT.roles.json'); [r.sections[0], r.sections[1]] = [r.sections[1], r.sections[0]]; wj(d, 'OUTPUT.roles.json', r); }, true],
  ['add a required Epic section', d => { wr(d, 'EPIC.md', rd(d, 'EPIC.md').replace('# Acceptance criteria', '# Risks\n- Export may be slow.\n# Acceptance criteria')); const r = js(d, 'EPIC.roles.json'); r.sections.splice(r.sections.findIndex((x: { heading: string }) => x.heading === '# Acceptance criteria'), 0, { role: 'section', key: 'risks', heading: '# Risks', required: true }); wj(d, 'EPIC.roles.json', r); }, true],
  ['add a text column to the evidence table', d => {
    wr(d, 'EVIDENCE.md', rd(d, 'EVIDENCE.md').replace('| Requirement | Evidence | Status |', '| Requirement | Evidence | Status | Owner |').replace('| ------------------------- | ---------------------------------- | ------------------------ |', '| --- | --- | --- | --- |').replace(/\| PASS \/ FAIL \/ NOT_PROVEN \|/g, '| PASS / FAIL / NOT_PROVEN | |'));
    const r = js(d, 'EVIDENCE.roles.json'); r.sections[1].table.columns.push({ role: 'text', header: 'Owner' }); wj(d, 'EVIDENCE.roles.json', r); }, true],
  ['change the status words', d => {
    wr(d, 'EVIDENCE.md', rd(d, 'EVIDENCE.md').replace(/NOT_PROVEN/g, 'UNVERIFIED'));
    wr(d, 'VALIDATION_PROMPT.md', rd(d, 'VALIDATION_PROMPT.md').replace('PASS / FAIL / NOT_PROVEN', 'PASS / FAIL / UNVERIFIED'));
    const e = js(d, 'EVIDENCE.roles.json'); e.sections[1].table.status_words.not_proven = 'UNVERIFIED'; wj(d, 'EVIDENCE.roles.json', e);
    const v = js(d, 'VALIDATION_PROMPT.roles.json'); v.output.requirement_table.result_words.not_proven = 'UNVERIFIED'; wj(d, 'VALIDATION_PROMPT.roles.json', v); }, true],
  ['reword the validation prompt', d => wr(d, 'VALIDATION_PROMPT.md', rd(d, 'VALIDATION_PROMPT.md').replace('independent Software Validation Agent', 'independent and careful validation agent')), false],
];

/** The 6.7 manual fix: files and bead in the new shape, template value updated, runs captured again. */
async function manualFix(g: GoodPacket): Promise<void> {
  const set = g.set();
  writeBead(g.kgDir, g.beadRef, FIX_TITLE, epicDescription(set), 2, 'Kiet');
  for (const name of ['OUTPUT', 'TODO']) wr(g.dir, `${name}.md`, renderDocument(set.roles[name], FIX_TITLE, fixFill, { phases: FIX_PHASES.length }));
  rmSync(join(g.dir, 'EVIDENCE.md'), { force: true });
  const show = JSON.parse(g.kg(['pr', 'templates', 'show', '--json']).out);
  const p = js(g.dir, 'packet.json'); p.template = show.packet_template.full; p.bead.version = 2; wj(g.dir, 'packet.json', p);
  rmSync(join(g.dir, 'runs'), { recursive: true, force: true });
  await g.capture(['EV-1', 'EV-3'], ['make', 'gate', 'TEST=test/export_test.dart']);
  await g.capture(['EV-2', 'EV-4', 'EV-5'], ['make', 'gate']);
  await g.resync();
}

for (const [name, editSet, changesRoles] of ROWS) {
  // a packet written for the edited set passes with no source change
  const a = await makeGoodPacketCopy({ editTemplates: editSet });
  try {
    const r = await lint(a);
    assert(r.exitCode === 0, `6.8 "${name}": a packet for the edited set lints clean`, r.lines.join('; ') + r.info.join('; '));
  } finally { a.cleanup(); }
  // a packet written before the edit: K2 when the roles changed, and clean after the manual fix
  const b = await makeGoodPacketCopy({ editTemplates: () => {} });
  try {
    const dir = join(b.root, '.knowledge-graph', 'pr-templates');
    editSet(dir); commitAll(b.root, withRefs(`template edit: ${name}`, b.beadRef));
    const r1 = await lint(b);
    if (changesRoles) {
      assert(r1.exitCode === 4 && r1.violations.map(v => v.rule).join() === 'K2', `6.8 "${name}": an older packet gives K2`, r1.lines.join('; '));
      await manualFix(b);
      const r2 = await lint(b);
      assert(r2.exitCode === 0, `6.8 "${name}": clean after the manual fix of 6.7`, r2.lines.join('; '));
    } else {
      assert(!r1.violations.some(v => v.rule === 'K2'), `6.8 "${name}": no K2 (the roles hash is unchanged)`, r1.lines.join('; '));
    }
  } finally { b.cleanup(); }
}

// 6.8 "Require Validation": a settings edit, no template change; V rules are sub-project 3
{
  const g = await makeGoodPacketCopy({ shared: { code_validator: { required: true }, gate: { accepted_status: ['pass'] } } });
  try { assert((await lint(g)).exitCode === 0, '6.8 "require validation": no template change, packet still clean in sub-project 2'); } finally { g.cleanup(); }
}

// a committed project set.json at v1 with a hotfix mode and a claim prefix keeps the gate on [M1]
{
  const h = await makeGoodPacketCopy({ editTemplates: d => {
    const sj = js(d, 'set.json'); sj.version = 1; sj.modes.hotfix = ['EVIDENCE']; wj(d, 'set.json', sj);
    const ev = js(d, 'EVIDENCE.roles.json'); ev.sections[1].table.claim_id_prefix = 'H'; wj(d, 'EVIDENCE.roles.json', ev);
  } });
  try {
    const r = await runGate({ root: h.root, sessionId: '', userFile: join(h.home, '.knowledge-graph', 'knowledge.json'), env: {} });
    assert(r.exitCode === 0 && r.violations.length === 0, 'a committed v1 set.json with a hotfix mode: the gate is on and passes', r.lines.join('; '));
    const tc = h.kg(['pr', 'templates', 'check']);
    assert(tc.status === 0 && tc.errOut.includes('pr.gate.modes hotfix ignored'), 'and the info line says the mode is ignored', tc.out + tc.errOut);
  } finally { h.cleanup(); }
}

// gate.modes naming a hotfix mode: ignored with one info line, the packet is still gated and clean [M1]
{
  const h = await makeGoodPacketCopy({ editTemplates: () => {} });
  try {
    const s = JSON.parse(readFileSync(join(h.kgDir, 'settings.json'), 'utf-8'));
    s.pr.gate = { ...(s.pr.gate ?? {}), modes: { full: ['EPIC', 'OUTPUT', 'TODO', 'EVIDENCE'], hotfix: ['TODO', 'EVIDENCE'] } };
    writeFileSync(join(h.kgDir, 'settings.json'), JSON.stringify(s, null, 2));
    const r = await lint(h);
    assert(r.exitCode === 0 && r.violations.length === 0, 'a hotfix mode in gate.modes is not a template failure: still gated, still clean', r.lines.join('; '));
    const tc = h.kg(['pr', 'templates', 'check']);
    assert(tc.status === 0 && tc.errOut.includes('info: pr.gate.modes hotfix ignored: every packet needs every file (decision 311b346c)'), 'and kg pr templates check says in one info line that it is ignored', tc.out + tc.errOut);
  } finally { h.cleanup(); }
}

// K1: an untracked or edited project template folder is not used, and is not replaced by the shipped set
{
  const g = await makeGoodPacketCopy();
  try {
    cpSync(shippedTemplatesDir(), join(g.root, '.knowledge-graph', 'pr-templates'), { recursive: true });
    const r = await lint(g);
    assert(r.exitCode === 4 && r.lines.some(l => l.startsWith('K1 template: .knowledge-graph/pr-templates/')) && !r.violations.some(v => v.rule === 'K2'), 'untracked project folder: K1 naming the folder, not K2', r.lines.join('; '));
    commitAll(g.root, withRefs('templates', g.beadRef)); await g.capture(['EV-1', 'EV-3'], ['make', 'gate', 'TEST=test/export_test.dart']); await g.capture(['EV-2', 'EV-4', 'EV-5'], ['make', 'gate']); await g.resync();
    wr(join(g.root, '.knowledge-graph', 'pr-templates'), 'EPIC.md', rd(join(g.root, '.knowledge-graph', 'pr-templates'), 'EPIC.md') + '\nextra\n');
    const r2 = await lint(g);
    assert(r2.exitCode === 4 && r2.lines.some(l => l.includes('has uncommitted edits')), 'tracked folder with an uncommitted edit: K1', r2.lines.join('; '));
  } finally { g.cleanup(); }
}

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
