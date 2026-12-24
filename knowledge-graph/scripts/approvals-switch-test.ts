#!/usr/bin/env npx tsx
/**
 * `pr.approvals.<point>` is the one switch for the owner stops (Epic knowle-9xbm4fb): `owner` = a record and the gate waits,
 * `agent` = no record. Parts: A ask, B settings layers, C the gates, D kg init and this repository, E short texts,
 * F skill, spec and docs. Name the parts as arguments (none = all). Each check line starts with its R or E id.
 * Scratch projects only; no daemon.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { tmpdir } from 'os';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { TSX, CLI, BEAD_REF, makeGoodPacketCopy, makePrProject, type GoodPacket } from './fixtures/pr-fixture.js';
import { gitc } from './fixtures/pr-git.js';
import { openPacket, readPacket, writePacket } from '../src/pr/packet-store.js';
import { readBead } from '../src/pr/bead.js';
import { diffHash } from '../src/pr/diff-hash.js';
import { hookDecision, noPacketNudge, packetHash } from '../src/pr/gate.js';
import { reviewLine } from '../src/pr/status.js';
import { setupSettings } from '../src/pr/setup.js';
import { getSetting, loadSettings } from '../src/pr/settings.js';
import { answerApproval, listApprovals } from '../src/approvals/store.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const POINTS = ['epic', 'output', 'handover', 'release'] as const;
const agentLine = (p: string): string => `${p}: the agent decides here; no approval needed`;
const marks = mkdtempSync('/tmp/kgm-'); // short: tsx puts a socket under TMPDIR
mkdirSync(join(marks, 'sessions'), { recursive: true });

/** Write (or, with null, remove) `pr.approvals` of the project's shared settings file. */
function setShared(kgDir: string, approvals: Record<string, string> | null): void {
  const file = join(kgDir, 'settings.json');
  const s = JSON.parse(readFileSync(file, 'utf-8'));
  if (approvals) s.pr.approvals = approvals;
  else delete s.pr.approvals;
  writeFileSync(file, JSON.stringify(s, null, 2));
}
const records = (kgDir: string): string[] => (existsSync(join(kgDir, 'state', 'approvals')) ? readdirSync(join(kgDir, 'state', 'approvals')) : []);
const clearRecords = (kgDir: string): void => rmSync(join(kgDir, 'state', 'approvals'), { recursive: true, force: true });

function runner(root: string, env: NodeJS.ProcessEnv) {
  return (args: string[]) => {
    const r = spawnSync(TSX, [CLI, ...args], { cwd: root, encoding: 'utf-8', env: { ...env, TMPDIR: marks, KG_SESSIONS_DIR: join(marks, 'sessions'), CLAUDE_CODE_SESSION_ID: 'lead-s' } });
    return { status: r.status, out: r.stdout ?? '', all: `${r.stdout ?? ''}${r.stderr ?? ''}` };
  };
}
const decide = (g: GoodPacket) => hookDecision({ command: 'git commit -m fix', cwd: g.root, sessionId: '' }, { userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {} });
function stage(g: GoodPacket, name: string): void {
  mkdirSync(join(g.root, 'lib'), { recursive: true });
  writeFileSync(join(g.root, 'lib', name), 'void fix() {}\n');
  gitc(g.root, 'add', `lib/${name}`);
}
/** The commit gate only judges a project that installed the kg-work skill. */
const installSkill = (kgDir: string): void => writeFileSync(join(kgDir, 'installed.json'), JSON.stringify({ artifacts: { '.claude/skills/kg-work/SKILL.md': 'abc123abc123' } }));
function markUrgent(g: GoodPacket): void {
  const p = readPacket(g.dir);
  p.urgent = { words: 'urgent: bulk export is broken', at: new Date().toISOString(), sha256: 'a'.repeat(64) };
  writePacket(g.dir, p);
}

async function partA(): Promise<void> {
  console.error('\n📋 A: kg change ask');
  const g = await makeGoodPacketCopy({ prefix: 'kg-switch-a-' });
  try {
    const kg = runner(g.root, g.env);
    const ask = (point: string, extra: string[] = []) => kg(['change', 'ask', point, ...extra]);
    const askId = (point: string): string => /^asked ([0-9a-f]{8}):/.exec(ask(point).out)?.[1] ?? '';
    const gate = () => kg(['change', 'gate']).all;
    const answer = (id: string, status: 'approved' | 'rejected'): void => { if (id) answerApproval(g.kgDir, id, { status, via: 'board', reason: status === 'rejected' ? 'no' : '' }); };

    setShared(g.kgDir, { epic: 'agent', output: 'agent', handover: 'agent', release: 'agent' });
    for (const p of ['epic', 'output', 'handover']) {
      const r = ask(p);
      assert(r.status === 0 && r.out.trim() === agentLine(p) && records(g.kgDir).length === 0, `R-1: ask ${p} with agent prints the agent line, exit 0, writes nothing`, `${r.status} ${r.all}`);
      clearRecords(g.kgDir);
    }

    for (const p of ['epic', 'output', 'handover']) {
      setShared(g.kgDir, { [p]: 'owner' });
      clearRecords(g.kgDir);
      const r = ask(p);
      const rec = listApprovals(g.kgDir);
      assert(r.status === 0 && rec.length === 1 && rec[0].status === 'pending' && rec[0].kind === p, `R-2: ask ${p} with owner writes one pending record`, r.all);
    }

    const rel = ['--subject', `dev:${'c'.repeat(40)}`];
    for (const [label, approvals] of [['agent', { release: 'agent' }], ['unset', null]] as const) {
      setShared(g.kgDir, approvals);
      clearRecords(g.kgDir);
      const r = ask('release', rel);
      assert(r.status === 0 && r.out.trim() === agentLine('release') && records(g.kgDir).length === 0, `R-9: ask release with ${label} prints the agent line and writes no record`, r.all);
    }
    setShared(g.kgDir, { release: 'owner' });
    clearRecords(g.kgDir);
    const rr = ask('release', rel);
    assert(rr.status === 0 && listApprovals(g.kgDir).filter(a => a.kind === 'release' && a.status === 'pending').length === 1, 'R-9: ask release with owner writes one pending record', rr.all);

    console.error('\n📋 E-2, E-3, E-4, E-5');
    const bare = makePrProject({ prefix: 'kg-switch-e2-' });
    try {
      setShared(bare.kgDir, { handover: 'agent' });
      const r = runner(bare.root, bare.env)(['change', 'ask', 'handover']);
      assert(r.status !== 0 && /packet/i.test(r.all) && !r.out.includes('the agent decides') && records(bare.kgDir).length === 0, 'E-2: ask handover with no packet on the branch refuses as before, no record', `${r.status} ${r.all}`);
    } finally { bare.cleanup(); }
    const u = ask('merge');
    assert(u.status === 2 && u.all.includes('usage: kg change ask'), 'E-3: an unknown point is the usage error, exit 2', `${u.status} ${u.all}`);

    setShared(g.kgDir, { epic: 'owner' });
    clearRecords(g.kgDir);
    const old = askId('epic');
    const file = join(g.kgDir, 'state', 'approvals', `${old}.json`);
    const before = existsSync(file) ? readFileSync(file, 'utf-8') : '';
    setShared(g.kgDir, { epic: 'agent' });
    const e4 = ask('epic');
    assert(e4.out.trim() === agentLine('epic') && before !== '' && readFileSync(file, 'utf-8') === before && records(g.kgDir).length === 1, 'E-4: an old pending record stays byte for byte when the point is agent', e4.all);

    setShared(g.kgDir, { epic: 'agent' });
    clearRecords(g.kgDir);
    const local = join(g.kgDir, 'settings.local.json');
    writeFileSync(local, JSON.stringify({ pr: { approvals: { epic: 'owner' } } }));
    const e5 = ask('epic');
    assert(/^asked /.test(e5.out) && listApprovals(g.kgDir).length === 1, 'E-5: the local file raises a shared agent to owner: ask writes the record', e5.all);
    rmSync(local, { force: true });

    console.error('\n📋 R-14: a rejected hand-over of a packet that is not urgent, then handover agent');
    setShared(g.kgDir, { handover: 'owner' });
    clearRecords(g.kgDir);
    answer(askId('handover'), 'rejected');
    assert(/^A3 /m.test(gate()), 'R-14: setup: with owner the rejected record gives A3', gate());
    setShared(g.kgDir, { handover: 'agent' });
    const after = gate();
    assert(!/^A[123] /m.test(after), 'R-14: with handover agent the gate gives no A1, A2 or A3 line', after);

    console.error('\n📋 R-6: urgent packet with handover agent');
    clearRecords(g.kgDir);
    markUrgent(g);
    const u1 = () => /^U1 /m.test(gate());
    assert(u1(), 'R-6: nothing asked: U1');
    let id = askId('handover');
    assert(id !== '' && listApprovals(g.kgDir).some(a => a.id === id && a.status === 'pending'), 'R-6: ask handover writes a pending record although handover is agent');
    assert(u1(), 'R-6: the record pending: U1');
    answer(id, 'rejected');
    assert(u1(), 'R-6: the record rejected: U1');

    const o = await openPacket({ root: g.root, packetId: g.id, sessionId: '', userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {} });
    const bead = (await readBead(o.project, g.beadRef, '')).bead;
    const p = readPacket(g.dir);
    p.review = { words: 'ok go', at: new Date().toISOString(), sha256: 'b'.repeat(64), packet_hash: packetHash(o, bead?.contentSha256 ?? null), diff_hash: diffHash(g.root, String(getSetting(o.settings, 'pr.remote')), g.target).hash };
    writePacket(g.dir, p);
    const saved = gate();
    assert(!/^U[12] /m.test(saved), 'R-6: rejected record and a saved review of the same change: no U1', saved);
    const out = join(g.dir, 'OUTPUT.md');
    const text = readFileSync(out, 'utf-8');
    writeFileSync(out, `${text}\nOne more line.\n`);
    assert(/^U2 /m.test(gate()), 'R-6: the change edited after the saved review: U2');
    writeFileSync(out, text);
    const p2 = readPacket(g.dir);
    delete p2.review;
    writePacket(g.dir, p2);

    id = askId('handover');
    answer(id, 'approved');
    const ok = gate();
    assert(id !== '' && !/^U[12] /m.test(ok), 'R-6: the record approved: no U1', ok);
    writeFileSync(out, `${text}\nOne more line.\n`);
    assert(/^U1 /m.test(gate()), 'R-6: the change edited after the approval: U1');
  } finally { g.cleanup(); }
}

async function partB(): Promise<void> {
  console.error('\n📋 B: settings layers');
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'kg-switch-b-')));
  const root = join(tmp, 'proj');
  const kgDir = join(root, '.knowledge-graph');
  const userFile = join(tmp, 'home', '.knowledge-graph', 'knowledge.json');
  mkdirSync(kgDir, { recursive: true });
  mkdirSync(dirname(userFile), { recursive: true });
  const load = (f: { user?: object; shared?: object; local?: object; env?: object }) => {
    writeFileSync(userFile, JSON.stringify({ pr: { approvals: f.user ?? {} } }));
    writeFileSync(join(kgDir, 'settings.json'), JSON.stringify({ pr: { approvals: f.shared ?? {} } }));
    writeFileSync(join(kgDir, 'settings.local.json'), JSON.stringify({ pr: { approvals: f.local ?? {} } }));
    return loadSettings({ projectRoot: root, userFile, env: f.env ? { KG_SETTINGS: JSON.stringify({ pr: { approvals: f.env } }) } : {} });
  };
  const who = (s: ReturnType<typeof load>) => POINTS.map(p => String(getSetting(s, `pr.approvals.${p}`))).join(',');
  try {
    let s = load({});
    assert(who(s) === 'owner,owner,owner,agent', 'R-5: nothing set: epic, output and handover are owner, release is agent', who(s));
    s = load({ shared: { epic: 'agent', output: 'agent', handover: 'agent' } });
    assert(who(s) === 'agent,agent,agent,agent' && s.findings.length === 0, 'R-5: agent in the shared file is the effective value', `${who(s)} ${s.findings.map(f => f.message).join('; ')}`);
    s = load({ user: { epic: 'owner' }, shared: { epic: 'agent' } });
    assert(getSetting(s, 'pr.approvals.epic') === 'owner', 'R-5: owner in the user file is not lowered by the shared agent');
    for (const [layer, source] of [['user', 'knowledge.json'], ['local', 'settings.local.json'], ['env', 'KG_SETTINGS']] as const) {
      s = load({ [layer]: { epic: 'agent' } });
      const f2 = s.findings.filter(f => f.rule === 'F2' && f.key === 'pr.approvals.epic');
      assert(getSetting(s, 'pr.approvals.epic') === 'owner' && f2.length === 1 && f2[0].source.endsWith(source), `R-5: agent in the ${layer} layer with the shared file silent leaves owner and names it once (F2)`, `${who(s)} ${s.findings.map(f => f.message).join('; ')}`);
    }
    s = load({ shared: { handover: 'agent' } });
    assert(who(s) === 'owner,owner,agent,agent', 'E-1: one point set keeps its value, the others are the built-in ones', who(s));
  } finally { rmSync(tmp, { recursive: true, force: true }); }

  const fx = makePrProject({ prefix: 'kg-switch-e6-' });
  try {
    setShared(fx.kgDir, null);
    const kg = runner(fx.root, fx.env);
    const local = kg(['settings', 'set', 'pr.approvals.epic', '"agent"', '--local']);
    assert(local.status === 2 && /stricter-only/.test(local.all), 'E-6: the same set with --local is refused', `${local.status} ${local.all}`);
    const set = kg(['settings', 'set', 'pr.approvals.epic', '"agent"', '--shared']);
    const r = kg(['change', 'ask', 'epic', '--bead', BEAD_REF]);
    assert(set.status === 0 && r.status === 0 && r.out.trim() === agentLine('epic'), 'E-6: after the shared set, ask epic prints the agent line', `${set.all}${r.all}`);
  } finally { fx.cleanup(); }
}

async function partC(): Promise<void> {
  console.error('\n📋 C: the gates');
  const g = await makeGoodPacketCopy({ prefix: 'kg-switch-c-' });
  try {
    setShared(g.kgDir, null);
    installSkill(g.kgDir);
    stage(g, 'one.dart');
    const line = (p: string) => `commit: ${p} needs the owner's approval; none is asked | fix: kg change ask ${p}, then start kg change wait <id> in the background and end the turn`;
    let d = await decide(g);
    let text = d.lines.join('\n');
    assert(d.code === 2 && text.includes(line('epic')) && text.includes(line('output')), 'R-3: with the points unset the commit is refused for epic and output', text);
    const kg = runner(g.root, g.env);
    const gate = kg(['change', 'gate']);
    assert(/^A1 packet: handover needs the owner's approval; none is asked/m.test(gate.out), 'R-3: kg change gate gives A1 for handover', gate.all);

    for (const p of ['epic', 'output']) {
      const id = /^asked ([0-9a-f]{8}):/.exec(kg(['change', 'ask', p]).out)?.[1];
      if (id) answerApproval(g.kgDir, id, { status: 'approved', via: 'board' });
    }
    const first = await decide(g);
    gitc(g.root, 'commit', '-q', '-m', `one\n\nRefs: ${g.beadRef}`);
    stage(g, 'two.dart');
    const second = await decide(g);
    assert(first.code === 0 && second.code === 0, 'R-4: asked and approved once, two later code commits pass', `${first.lines.join('\n')}\n${second.lines.join('\n')}`);

    clearRecords(g.kgDir);
    const p = readPacket(g.dir);
    p.review_mode = 'agent';
    p.author_model = 'claude-sonnet';
    writePacket(g.dir, p);
    setShared(g.kgDir, { epic: 'owner' });
    d = await decide(g);
    assert(d.code === 2 && d.lines.join('\n').includes(line('epic')), 'R-8: a --review agent packet with epic owner is refused at the commit', d.lines.join('\n'));

    setShared(g.kgDir, null);
    markUrgent(g);
    d = await decide(g);
    assert(!/commit: (epic|output) /.test(d.lines.join('\n')), 'R-7: an urgent packet is not refused for a missing epic or output approval', d.lines.join('\n'));
  } finally { g.cleanup(); }
}

function partD(): void {
  console.error('\n📋 D: kg init and this repository');
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'kg-switch-d-')));
  try {
    const project = (name: string, shared: object | null): { root: string; read(): any } => {
      const root = join(tmp, name);
      mkdirSync(join(root, '.knowledge-graph'), { recursive: true });
      const file = join(root, '.knowledge-graph', 'settings.json');
      if (shared) writeFileSync(file, JSON.stringify(shared));
      return { root, read: () => JSON.parse(readFileSync(file, 'utf-8')) };
    };
    const want = JSON.stringify({ epic: 'owner', output: 'owner', handover: 'owner', release: 'agent' });
    const fresh = project('new', null);
    setupSettings(fresh.root);
    assert(JSON.stringify(fresh.read().pr.approvals) === want, 'R-10: a new project gets owner, owner, owner, agent', JSON.stringify(fresh.read().pr.approvals));
    const set = project('set-up', { pr: { version: 1 } });
    setupSettings(set.root);
    assert(set.read().pr.approvals === undefined, 'R-10: a project that already has a pr section gets no approval lines', JSON.stringify(set.read().pr.approvals));
    const noPr = project('no-pr', { modules: { coverage: 'on' } });
    setupSettings(noPr.root);
    assert(JSON.stringify(noPr.read().pr?.approvals) === want && noPr.read().modules?.coverage === 'on', 'E-7: a shared file with no pr section gets the whole section', JSON.stringify(noPr.read()));
  } finally { rmSync(tmp, { recursive: true, force: true }); }
  const mine = JSON.parse(readFileSync(join(REPO, '.knowledge-graph', 'settings.json'), 'utf-8')).pr.approvals ?? {};
  assert(mine.epic === 'agent' && mine.output === 'agent' && mine.handover === 'agent' && mine.release === 'owner', "R-11: this repository's file holds agent, agent, agent, owner", JSON.stringify(mine));
}

function partE(): void {
  console.error('\n📋 E: short texts');
  const fx = makePrProject({ prefix: 'kg-switch-n-' });
  try {
    installSkill(fx.kgDir);
    const nudge = noPacketNudge(fx.project(), 'lib/x.dart', { userFile: join(fx.home, '.knowledge-graph', 'knowledge.json'), env: {} }) ?? '';
    assert(nudge.includes('No packet on main') && !nudge.includes('the person reviews'), 'R-13: the no-packet reminder does not say the person reviews', nudge);
  } finally { fx.cleanup(); }
  const line = reviewLine({ review_mode: 'agent' }) ?? '';
  assert(line.startsWith('Review: agent') && line.includes('extra checks') && line.includes('V4') && !line.includes('stands in for'), 'R-13: the Review: agent line names the extra checks', line);
}

function partF(): void {
  console.error('\n📋 F: skill, spec and docs');
  const flat = (rel: string): string => readFileSync(join(REPO, rel), 'utf-8').replace(/\s+/g, ' ');
  const spec = readFileSync(join(REPO, 'docs/superpowers/specs/2026-12-17-board-approvals-design.md'), 'utf-8');
  const section = (n: number): string => (new RegExp(`^## ${n}\\. [^\\n]*\\n([\\s\\S]*?)(?=^## |$(?![\\s\\S]))`, 'm').exec(spec)?.[1] ?? '').replace(/\s+/g, ' ');
  const row = (readFileSync(join(REPO, 'docs/cli.md'), 'utf-8').split('\n').find(l => l.startsWith('|') && l.includes('change ask ')) ?? '');
  const texts: [string, string][] = [
    ['skill', flat('skills/kg-work/SKILL.md')],
    ['spec section 1', section(1)],
    ['spec section 3', section(3)],
    ['docs/cli.md change ask row', row],
    ['.claude/rules/pr-flow.md', flat('.claude/rules/pr-flow.md')],
  ];
  for (const [name, t] of texts) {
    assert(t.includes('`owner` means stop and record') && t.includes('`agent` means no stop and no record'), `R-12: ${name} says what owner and agent mean`);
    assert(!t.includes('whatever `pr.approvals` says'), `R-12: ${name} does not say to ask whatever pr.approvals says`);
    // the one true use of "whatever the setting says" is the exception for an urgent packet's hand-over
    const anyway = t.split(/(?<=[.;])\s+/).filter(x => x.includes('whatever the setting says') && !/urgent/i.test(x));
    assert(anyway.length === 0, `R-12: ${name} says "whatever the setting says" only of an urgent packet`, anyway.join(' | '));
  }
  const skill = texts[0][1];
  assert(!skill.includes('No exception.'), 'R-12: the skill no longer says "No exception."');
  for (const s of ['`--review agent` decides no stop', "only on the person's words", 'no waiver for one piece of work']) assert(skill.includes(s), `R-12: the skill says "${s}"`);
}

const PARTS: Record<string, () => void | Promise<void>> = { A: partA, B: partB, C: partC, D: partD, E: partE, F: partF };
const asked = process.argv.slice(2);
if (asked.some(p => !PARTS[p])) { console.error(`unknown part: ${asked.join(' ')} | parts: ${Object.keys(PARTS).join(' ')}`); process.exit(2); }
try {
  for (const p of asked.length ? asked : Object.keys(PARTS)) {
    try { await PARTS[p](); }
    catch (e) { console.error(`  ❌ CRASH in part ${p}: ${e instanceof Error ? e.stack : String(e)}`); failed++; }
  }
} finally { rmSync(marks, { recursive: true, force: true }); }
console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
