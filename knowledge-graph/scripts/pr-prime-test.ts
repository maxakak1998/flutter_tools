#!/usr/bin/env npx tsx
/**
 * The prime block (spec 4.3a, 14.5 "prime block"), the approve line of kg pr status (spec 4.1),
 * P4 "edited since stamped" (spec 5.3, 9.1). Part A in-process; Part B `kg prime` and `kg pr status`
 * from source with no daemon; Part C the lint info line.
 */
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'fs';
import { join } from 'path';
import { spawnSync } from 'child_process';
import { makeGoodPacket, TSX, CLI, type GoodPacket } from './fixtures/pr-fixture.js';
import { gitc } from './fixtures/pr-git.js';
import { readPacket, writePacket } from '../src/pr/packet-store.js';
import { sha256Hex } from '../src/pr/diff-hash.js';
import { runLint } from '../src/pr/lint.js';
import { primeBlock, approveLine } from '../src/pr/status.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const HEADING = '## PR packet (needed before a ready MR/PR)';
const RULE = 'Rule: full: EPIC (an approved KG bead), OUTPUT, TODO, EVIDENCE; hotfix: a bead and EVIDENCE.';
const NEXT = 'Next: kg pr gate (lists each problem with its fix). Skill: kg-pr-flow.';
const userFileOf = (g: GoodPacket) => join(g.home, '.knowledge-graph', 'knowledge.json');
const block = (g: GoodPacket) => primeBlock(g.root, { userFile: userFileOf(g), env: {} });
const unapprove = (g: GoodPacket) => {
  const f = join(g.kgDir, 'sync', 'chunks', `${g.beadRef}.json`);
  const b = JSON.parse(readFileSync(f, 'utf-8')); b.issue_approval = ''; writeFileSync(f, JSON.stringify(b));
};
const dropPrSection = (g: GoodPacket) => {
  const p = join(g.kgDir, 'settings.json');
  const s = JSON.parse(readFileSync(p, 'utf-8')); delete s.pr; writeFileSync(p, JSON.stringify(s));
};
function prime(g: GoodPacket, sessions: string): string {
  const r = spawnSync(TSX, [CLI, 'prime'], { cwd: g.root, input: JSON.stringify({ session_id: 'P1', source: 'startup' }), encoding: 'utf-8', env: { ...g.env, KG_SESSIONS_DIR: sessions } });
  const json = (r.stdout ?? '').trim().split('\n').filter(l => l.startsWith('{')).pop() ?? '{}';
  return (JSON.parse(json).hookSpecificOutput?.additionalContext ?? '') as string;
}

console.error('\n📋 Part A: primeBlock (task C3)');
{
  const g = await makeGoodPacket();
  try {
    let b = await block(g);
    const all = () => b.lines.join('\n');
    assert(b.lines[0] === HEADING && b.lines[1] === RULE, 'the heading and the rule line built from the modes', all());
    assert(b.lines.includes(`Branch ${g.branch} -> packet ${g.id}, bead ${g.beadRef}`), 'the branch, packet and bead line', all());
    assert(b.lines.some(l => /^ {2}1 EPIC +ok, approved by Kiet 2026-12-09$/.test(l)) && b.lines.some(l => /^ {2}2 OUTPUT +ok$/.test(l)) && b.lines.some(l => /^ {2}4 EVIDENCE +ok$/.test(l)), 'one line per slot with its state; the bead slot shows the approval', all());
    assert(b.lines[b.lines.length - 1] === NEXT && b.lines.length <= 10 && b.beadRef === g.beadRef, 'ends with the next step, at most ten lines, returns the bead ref', all());
    unapprove(g);
    b = await block(g);
    assert(b.lines.some(l => /^ {2}1 EPIC +1 problems, not approved$/.test(l)), 'an unapproved bead: its slot says so', all());
    unlinkSync(join(g.dir, 'TODO.md'));
    b = await block(g);
    assert(b.lines.some(l => /^ {2}3 TODO +missing$/.test(l)), 'a missing file: missing', all());
    gitc(g.root, 'checkout', '-q', '-b', 'feat/none');
    b = await block(g);
    assert(JSON.stringify(b.lines) === JSON.stringify([HEADING, RULE, 'Branch feat/none has no packet. Start with the kg-pr-flow skill.']) && b.beadRef === null, 'a branch without a packet', all());
    gitc(g.root, 'checkout', '-q', 'main');
    b = await block(g);
    assert(JSON.stringify(b.lines) === JSON.stringify([HEADING, RULE]), 'the default branch: the rule only', all());
    dropPrSection(g);
    b = await block(g);
    assert(b.lines.length === 0 && b.beadRef === null, 'no pr section: nothing', all());
  } finally { g.cleanup(); }
}

console.error('\n📋 Part A2: the next ready step (U2)');
{
  const g = await makeGoodPacket();
  try {
    let b = await block(g);
    assert(!b.lines.some(l => l.startsWith('Next ready step')), 'every task ticked: no next-ready line', b.lines.join('\n'));
    const todo = join(g.dir, 'TODO.md');
    writeFileSync(todo, readFileSync(todo, 'utf-8').replace('- [x] [T-3.2]', '- [ ] [T-3.2]').replace('- [x] [T-4.1]', '- [ ] [T-4.1]'));
    b = await block(g);
    const ref = `${g.beadRef}/${g.id}/T-3.2`;
    assert(b.lines.includes(`Next ready step: ${ref} Write the audit entry. | anchor it: state_set_context {current_issue: "${ref}"} (kg pr todo sync first if the step bead is missing)`), 'the first unticked task whose blockers are ticked', b.lines.join('\n'));
    b = await primeBlock(g.root, { userFile: userFileOf(g), env: {}, skipNextStep: true });
    assert(!b.lines.some(l => l.startsWith('Next ready step')), 'skipNextStep (an anchored step has its own line): no next-ready line');
  } finally { g.cleanup(); }
}

console.error('\n📋 Part B: kg prime and kg pr status (task C3)');
{
  const g = await makeGoodPacket();
  try {
    const ctx = prime(g, join(g.repo.tmp, 'sessions'));
    assert(ctx.includes(`${HEADING}\n${RULE}\nBranch ${g.branch} -> packet ${g.id}, bead ${g.beadRef}\n`), 'kg prime holds the rule and the packet line', ctx.slice(-900));
    assert(/^ {2}3 TODO +ok$/m.test(ctx) && ctx.includes(NEXT), 'kg prime holds one line per slot', ctx.slice(-900));
    assert(ctx.includes(`Commits on this branch end with: Refs: ${g.beadRef}`), "with no anchored bead the packet's bead gives the Refs line", ctx.slice(-400));
    assert(!existsSync(join(g.kgDir, 'daemon.port')), 'produced with no daemon running (none was started)');
    const s2 = join(g.repo.tmp, 'sessions2');
    mkdirSync(s2, { recursive: true });
    const rec = (id: string, dir: string, seen: string) => writeFileSync(join(s2, `${id}.json`), JSON.stringify({ id, project_dir: dir, last_seen: seen }));
    rec('S-old', g.root, '2026-12-08T00:00:00Z'); rec('S-new', g.root, '2026-12-09T00:00:00Z'); rec('S-other', '/elsewhere', '2026-12-10T00:00:00Z');
    const status = () => spawnSync(TSX, [CLI, 'pr', 'status'], { cwd: g.root, env: { ...g.env, KG_SESSIONS_DIR: s2 }, encoding: 'utf-8' }).stdout ?? '';
    assert(!status().includes('To approve'), 'an approved bead: no approve line');
    unapprove(g);
    const out = status();
    assert(out.includes(`To approve, at a terminal: kg pr approve ${g.beadRef} --session S-new`), 'kg pr status prints the approve line with the newest session of this project', out);
    assert(approveLine('upcozm-x', '/p', []) === 'To approve, at a terminal: kg pr approve upcozm-x --session <session id>', 'no session of this project: a placeholder');
  } finally { g.cleanup(); }
}
{
  const g = await makeGoodPacket();
  try {
    dropPrSection(g);
    const ctx = prime(g, join(g.repo.tmp, 'sessions'));
    assert(ctx.length > 0 && !ctx.includes(HEADING) && !ctx.includes('Rule: full'), 'kg prime without a pr section holds nothing of this', ctx.slice(-400));
  } finally { g.cleanup(); }
}

console.error('\n📋 Part C: P4 edited since stamped (task C3)');
{
  const g = await makeGoodPacket();
  try {
    const lint = () => runLint({ root: g.root, complete: true, sessionId: '', userFile: userFileOf(g), env: {} });
    const p = readPacket(g.dir);
    const entry = { producer: 'person', runner: '', model: 'unknown', model_source: 'none', session_id: '', at: '2026-12-09T04:00:00Z', sha256: sha256Hex(readFileSync(join(g.dir, 'OUTPUT.md'), 'utf-8')) };
    p.provenance.OUTPUT = entry;
    writePacket(g.dir, p);
    let r = await lint();
    assert(r.exitCode === 0 && !r.info.some(l => l.includes('edited since stamped')), 'a stamp of the current content: no drift line', r.info.join('\n'));
    p.provenance.OUTPUT = { ...entry, sha256: 'f'.repeat(64) };
    writePacket(g.dir, p);
    r = await lint();
    assert(r.exitCode === 0 && r.info.includes('info: P4 OUTPUT.md: edited since stamped'), 'a stamp of other content: one info line, never a violation', r.info.join('\n'));
  } finally { g.cleanup(); }
}

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
