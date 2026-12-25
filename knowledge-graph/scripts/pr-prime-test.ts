#!/usr/bin/env npx tsx
/**
 * The prime block (spec 4.3a, 14.5 "prime block"),
 * P4 "edited since stamped" (spec 5.3, 9.1). Part A in-process; Part B `kg prime` and `kg pr status`
 * from source with no daemon; Part C the lint info line.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { spawnSync } from 'child_process';
import { makeGoodPacketCopy, TSX, CLI, type GoodPacket } from './fixtures/pr-fixture.js';
import { gitc } from './fixtures/pr-git.js';
import { readPacket, writePacket } from '../src/pr/packet-store.js';
import { sha256Hex } from '../src/pr/diff-hash.js';
import { runLint } from '../src/pr/lint.js';
import { primeBlock, PR_FLOW_OFF_LINE } from '../src/pr/status.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const HEADING = '## Work packet (needed before a ready MR/PR)';
const RULE = 'Rule: full: EPIC (the KG bead), OUTPUT, TODO, EVIDENCE.';
const NEXT = 'Next: kg change gate (lists each problem with its fix). Skill: kg-work.';
const userFileOf = (g: GoodPacket) => join(g.home, '.knowledge-graph', 'knowledge.json');
const block = (g: GoodPacket) => primeBlock(g.root, { userFile: userFileOf(g), env: {} });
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
  const g = await makeGoodPacketCopy();
  try {
    let b = await block(g);
    const all = () => b.lines.join('\n');
    assert(b.lines[0] === HEADING && b.lines[1] === RULE, 'the heading and the rule line built from the modes', all());
    assert(b.lines.includes(`Branch ${g.branch} -> packet ${g.id}, bead ${g.beadRef}`), 'the branch, packet and bead line', all());
    assert(b.lines.some(l => /^ {2}1 EPIC +ok$/.test(l)) && b.lines.some(l => /^ {2}2 OUTPUT +ok$/.test(l)) && b.lines.some(l => /^ {2}4 EVIDENCE +ok$/.test(l)), 'one line per slot with its state', all());
    assert(b.lines[b.lines.length - 1] === NEXT && b.lines.length <= 10 && b.beadRef === g.beadRef, 'ends with the next step, at most ten lines, returns the bead ref', all());
    unlinkSync(join(g.dir, 'TODO.md'));
    b = await block(g);
    assert(b.lines.some(l => /^ {2}3 TODO +missing$/.test(l)), 'a missing file: missing', all());
    gitc(g.root, 'checkout', '-q', '-b', 'feat/none');
    b = await block(g);
    assert(JSON.stringify(b.lines) === JSON.stringify([HEADING, RULE, 'Branch feat/none has no packet. Start with the kg-work skill.']) && b.beadRef === null, 'a branch without a packet', all());
    gitc(g.root, 'checkout', '-q', 'main');
    b = await block(g);
    assert(JSON.stringify(b.lines) === JSON.stringify([HEADING, RULE]), 'the default branch: the rule only', all());
    dropPrSection(g);
    b = await block(g);
    assert(JSON.stringify(b.lines) === JSON.stringify([PR_FLOW_OFF_LINE]) && b.beadRef === null, 'no pr section: the one PR-flow-off line (AC-3)', all());
  } finally { g.cleanup(); }
}

console.error('\n📋 Part A2: the next ready step (U2)');
{
  const g = await makeGoodPacketCopy();
  try {
    let b = await block(g);
    assert(!b.lines.some(l => l.startsWith('Next ready step')), 'every task ticked: no next-ready line', b.lines.join('\n'));
    const todo = join(g.dir, 'TODO.md');
    writeFileSync(todo, readFileSync(todo, 'utf-8').replace('- [x] [T-3.2]', '- [ ] [T-3.2]').replace('- [x] [T-4.1]', '- [ ] [T-4.1]'));
    b = await block(g);
    const ref = `${g.beadRef}/${g.id}/T-3.2`;
    assert(b.lines.includes(`Next ready step: ${ref} Write the audit entry. | anchor it: state_set_context {current_issue: "${ref}"} (kg change todo sync first if the step bead is missing)`), 'the first unticked task whose blockers are ticked', b.lines.join('\n'));
    b = await primeBlock(g.root, { userFile: userFileOf(g), env: {}, skipNextStep: true });
    assert(!b.lines.some(l => l.startsWith('Next ready step')), 'skipNextStep (an anchored step has its own line): no next-ready line');
  } finally { g.cleanup(); }
}

console.error('\n📋 Part A3: kg change status names the next ready step');
{
  const g = await makeGoodPacketCopy();
  try {
    const todo = join(g.dir, 'TODO.md');
    const done = readFileSync(todo, 'utf-8');
    const lines = () => g.kg(['change', 'status']).out.split('\n').filter(Boolean);
    let out = lines();
    assert(out.some(l => l.startsWith('Next: kg change lint')) && !out.some(l => l.startsWith('Next ready step')), 'R-10: E-7: every task ticked: kg change status prints no next-ready line', out.join('\n'));
    const open = done.replace('- [x] [T-3.2]', '- [ ] [T-3.2]').replace('- [x] [T-4.1]', '- [ ] [T-4.1]');
    writeFileSync(todo, open);
    const primed = (await block(g)).lines.find(l => l.startsWith('Next ready step: '));
    out = lines();
    const at = out.findIndex(l => l.startsWith('Next ready step: '));
    assert(!!primed && out[at] === primed, 'R-10: kg change status prints the same Next ready step line as kg prime', `${primed}\n---\n${out.join('\n')}`);
    assert(at >= 0 && at === out.length - 2 && out[at + 1].startsWith('Next: kg change lint --complete'), 'R-10: it stands directly before the last line', out.join('\n'));
    // two open tasks that wait for each other: none can start
    writeFileSync(todo, open.replace(/(- \[ \] \[T-3\.2\].*)$/m, '$1 (after T-4.1)').replace(/(- \[ \] \[T-4\.1\].*)$/m, '$1 (after T-3.2)'));
    assert(!(await block(g)).lines.some(l => l.startsWith('Next ready step')), 'R-10: E-7: set-up: kg prime has no next-ready line when each open task waits');
    out = lines();
    assert(out.some(l => l.startsWith('Next: kg change lint')) && !out.some(l => l.startsWith('Next ready step')), 'R-10: E-7: no task can start: no next-ready line', out.join('\n'));
  } finally { g.cleanup(); }
}

console.error('\n📋 Part B: kg prime and kg pr status (task C3)');
{
  const g = await makeGoodPacketCopy();
  try {
    const ctx = prime(g, join(g.repo.tmp, 'sessions'));
    assert(ctx.includes(`Packet: ${RULE}\n  Branch ${g.branch} -> packet ${g.id}, bead ${g.beadRef}\n`), 'kg prime holds the rule and the packet line', ctx.slice(-900));
    assert(/^ {2}3 TODO +ok$/m.test(ctx) && ctx.includes(NEXT), 'kg prime holds one line per slot', ctx.slice(-900));
    assert(ctx.includes(`Commits on this branch end with: Refs: ${g.beadRef}`), "with no anchored bead the packet's bead gives the Refs line", ctx.slice(-400));
    assert(!existsSync(join(g.kgDir, 'daemon.port')), 'produced with no daemon running (none was started)');
    const status = () => spawnSync(TSX, [CLI, 'pr', 'status'], { cwd: g.root, env: g.env, encoding: 'utf-8' }).stdout ?? '';
    assert(!/approv/i.test(status()), 'kg pr status has no approve line (there is no approval command)');
  } finally { g.cleanup(); }
}
{
  const g = await makeGoodPacketCopy();
  try {
    dropPrSection(g);
    const ctx = prime(g, join(g.repo.tmp, 'sessions'));
    assert(ctx.length > 0 && !ctx.includes(HEADING) && !ctx.includes('Rule: full'), 'kg prime without a pr section holds nothing of this', ctx.slice(-400));
  } finally { g.cleanup(); }
}

console.error('\n📋 Part D: the three prime states with the flow required (U5a)');
{
  const g = await makeGoodPacketCopy();
  try {
    const WORK = '## Work packet';
    const NOPACKET = 'no packet: open one before writing code (a branch, a bead, kg change new)';
    const require = () => writeFileSync(join(g.kgDir, 'installed.json'), JSON.stringify({ artifacts: { '.claude/skills/kg-work/SKILL.md': 'abc123abc123' } }));
    // flow not required: today's block, heading unchanged (H1)
    let b = await block(g);
    assert(b.lines[0] === HEADING, 'H1: kg-work not recorded: the old heading', b.lines.join('\n'));
    gitc(g.root, 'checkout', '-q', '-b', 'feat/none');
    b = await block(g);
    assert(b.lines.includes('Branch feat/none has no packet. Start with the kg-work skill.') && !b.lines.includes(NOPACKET), 'H1: kg-work not recorded: the old no-packet line', b.lines.join('\n'));
    dropPrSection(g);
    b = await block(g);
    assert(JSON.stringify(b.lines) === JSON.stringify([PR_FLOW_OFF_LINE]), 'AC-3: not adopted, flow not required: the one PR-flow-off line, naming kg init', b.lines.join('\n'));
    // state 1: flow required, not adopted
    require();
    b = await block(g);
    assert(JSON.stringify(b.lines) === JSON.stringify([WORK, 'change flow missing: run kg init']), 'required + not adopted: change flow missing', b.lines.join('\n'));
    // restore the pr section
    const p = join(g.kgDir, 'settings.json'); const sj = JSON.parse(readFileSync(p, 'utf-8')); sj.pr = {}; writeFileSync(p, JSON.stringify(sj));
    // state 2: adopted, branch without a packet; state 3: on the target branch
    b = await block(g);
    assert(b.lines[0] === WORK && b.lines.includes(NOPACKET), 'required + adopted + branch without packet: no packet line under ## Work packet', b.lines.join('\n'));
    gitc(g.root, 'checkout', '-q', 'main');
    b = await block(g);
    assert(b.lines[0] === WORK && b.lines[b.lines.length - 1] === NOPACKET, 'required + adopted + target branch: no packet line', b.lines.join('\n'));
    gitc(g.root, 'checkout', '-q', g.branch);
    b = await block(g);
    assert(b.lines[0] === WORK && !b.lines.includes(NOPACKET) && b.lines.some(l => l.startsWith('Branch ' + g.branch)), 'a branch with its packet: the packet block under the new heading', b.lines.join('\n'));
  } finally { g.cleanup(); }
}

console.error('\n📋 Part C: P4 edited since stamped (task C3)');
{
  const g = await makeGoodPacketCopy();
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

console.error('\n📋 Part E: the local-only warning (knowle-xnzgw4r, R-6, E-2)');
{
  const WARN = 'packets are local only but .gitignore lacks .knowledge-graph/packets/ | fix: kg init, then commit .gitignore';
  const g = await makeGoodPacketCopy();
  try {
    const sessions = join(g.repo.tmp, 'sessions');
    const gi = join(g.root, '.gitignore');
    // the fixture's setup already ran ensureGitignoreEntries: take the packets line out to model an older project
    const strip = () => writeFileSync(gi, readFileSync(gi, 'utf-8').split('\n').filter(l => !l.includes('.knowledge-graph/packets/')).join('\n'));
    strip();
    const before = readFileSync(gi, 'utf-8');
    let ctx = prime(g, sessions);
    assert(ctx.includes(WARN), 'no ignore line: kg prime prints the warning', ctx.slice(-500));
    assert(readFileSync(gi, 'utf-8') === before, 'kg prime never edits .gitignore');
    const init = g.kg(['init']);
    ctx = prime(g, sessions);
    assert(readFileSync(gi, 'utf-8').includes('.knowledge-graph/packets/') && !ctx.includes(WARN), 'after kg init the warning is gone', `${init.status}: ${init.out}${init.errOut}\n${ctx.slice(-500)}`);
    writeFileSync(gi, '.knowledge-graph/\n');
    ctx = prime(g, sessions);
    assert(!ctx.includes(WARN), 'E-2: a broader .knowledge-graph/ line: no warning', ctx.slice(-500));
  } finally { g.cleanup(); }
}
{
  const tmp = mkdtempSync(join(tmpdir(), 'kg-prime-nogit-'));
  try {
    mkdirSync(join(tmp, '.knowledge-graph'), { recursive: true });
    writeFileSync(join(tmp, '.knowledge-graph', 'config.json'), JSON.stringify({ project_id: 'nogit', project_name: 'nogit' }));
    const r = spawnSync(TSX, [CLI, 'prime'], { cwd: tmp, input: JSON.stringify({ session_id: 'P2', source: 'startup' }), encoding: 'utf-8', env: { ...process.env, HOME: tmp, KG_SESSIONS_DIR: join(tmp, 'sessions'), CLAUDE_CODE_SESSION_ID: '', CLAUDE_PROJECT_DIR: '' } });
    assert(r.status === 0 && !(r.stdout ?? '').includes('packets are local only'), 'outside a git repository: no warning', `${r.status}: ${r.stdout}${r.stderr}`);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
