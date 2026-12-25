#!/usr/bin/env npx tsx
/**
 * `pr.approvals.<point>` is the one switch for the owner stops (Epic knowle-9xbm4fb): `owner` = a record and the gate waits,
 * `agent` = no record. Parts: A ask, B settings layers, C the gates, D kg init and this repository, E short texts,
 * F skill, spec and docs,
 * G `kg projects close-asks` (its own HOME and project list, real linked git worktrees). Name the parts as arguments (none = all). Each check line starts with its R or E id.
 * Scratch projects only; no daemon.
 */
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { tmpdir } from 'os';
import { spawn, spawnSync } from 'child_process';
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
import { answerApproval, createApproval, listApprovals, readApproval } from '../src/approvals/store.js';
import { endOf } from '../src/approvals/wait.js';
import { approvalsLine, stopAnswer } from '../src/approvals/hooks.js';
import { readProject } from '../src/board/reader.js';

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
    assert(who(s) === 'owner,agent,owner,agent', 'R-1: nothing set: epic and handover are owner, output and release are agent', who(s));
    s = load({ shared: { output: 'owner' } });
    assert(who(s) === 'owner,owner,owner,agent', 'R-1: owner in the shared file replaces the built-in agent', who(s));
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
    assert(who(s) === 'owner,agent,agent,agent', 'R-1: one point set keeps its value, the others are the built-in ones', who(s));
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
    assert(d.code === 2 && text.includes(line('epic')) && !text.includes('commit: output '), 'R-2: with the points unset the commit is refused for epic and not for output', text);
    const kg = runner(g.root, g.env);
    const gate = kg(['change', 'gate']);
    assert(/^A1 packet: handover needs the owner's approval; none is asked/m.test(gate.out), 'R-2: kg change gate gives A1 for handover', gate.all);

    const approve = (p: string): void => {
      const id = /^asked ([0-9a-f]{8}):/.exec(kg(['change', 'ask', p]).out)?.[1];
      if (id) answerApproval(g.kgDir, id, { status: 'approved', via: 'board' });
    };
    setShared(g.kgDir, { output: 'owner' });
    approve('epic');
    d = await decide(g);
    assert(d.code === 2 && d.lines.join('\n').includes(line('output')), 'R-3: output owner in the shared file refuses the commit until it is approved', d.lines.join('\n'));
    setShared(g.kgDir, null);
    const first = await decide(g);
    gitc(g.root, 'commit', '-q', '-m', `one\n\nRefs: ${g.beadRef}`);
    stage(g, 'two.dart');
    const second = await decide(g);
    assert(first.code === 0 && second.code === 0, 'R-2: the Epic approved once and no output question: two later code commits pass', `${first.lines.join('\n')}\n${second.lines.join('\n')}`);

    const outFile = join(g.dir, 'OUTPUT.md');
    const outText = readFileSync(outFile, 'utf-8');
    writeFileSync(outFile, `${outText}\nOne more line.\n`);
    stage(g, 'three.dart');
    d = await decide(g);
    text = d.lines.join('\n');
    assert(d.code === 2 && /^commit: .*kg change output review/m.test(text), 'R-4: output agent and a text with no current agent review is refused', text);
    writeFileSync(outFile, outText);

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
    const want = JSON.stringify({ epic: 'owner', output: 'agent', handover: 'owner', release: 'agent' });
    const fresh = project('new', null);
    setupSettings(fresh.root);
    assert(JSON.stringify(fresh.read().pr.approvals) === want, 'R-5: a new project gets owner, agent, owner, agent', JSON.stringify(fresh.read().pr.approvals));
    const set = project('set-up', { pr: { version: 1 } });
    setupSettings(set.root);
    assert(set.read().pr.approvals === undefined, 'R-5: a project that already has a pr section gets no approval lines', JSON.stringify(set.read().pr.approvals));
    const noPr = project('no-pr', { modules: { coverage: 'on' } });
    setupSettings(noPr.root);
    assert(JSON.stringify(noPr.read().pr?.approvals) === want && noPr.read().modules?.coverage === 'on', 'R-5: a shared file with no pr section gets the whole section', JSON.stringify(noPr.read()));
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
  for (const [name, t] of [texts[1], texts[3], texts[4]]) {
    assert(t.includes('epic `owner`, output `agent`, handover `owner`, release `agent`'), `R-14: ${name} names the built-in values`);
    assert(/install/i.test(t) && t.includes('kg projects close-asks'), `R-14: ${name} says the install closes questions the agent now decides`);
  }
  const closeRow = readFileSync(join(REPO, 'docs/cli.md'), 'utf-8').split('\n').some(l => l.startsWith('|') && l.split('|')[1]?.includes('projects close-asks'));
  assert(closeRow, 'R-14: docs/cli.md has a projects close-asks row');
  const skill = texts[0][1];
  assert(!skill.includes('No exception.'), 'R-12: the skill no longer says "No exception."');
  for (const s of ['`--review agent` decides no stop', "only on the person's words", 'no waiver for one piece of work']) assert(skill.includes(s), `R-12: the skill says "${s}"`);
}

/** A HOME with its own project list for `kg projects close-asks`, and scratch projects registered in it. No daemon, never the real list. */
function closeAsksHome(tmp: string, name: string) {
  const home = join(tmp, name);
  mkdirSync(join(home, '.knowledge-graph'), { recursive: true });
  const list: Record<string, unknown> = {};
  const save = (): void => writeFileSync(join(home, '.knowledge-graph', 'registry.json'), JSON.stringify({ version: 1, projects: list }));
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, KG_SETTINGS: '', CLAUDE_PROJECT_DIR: '' };
  const register = (root: string): void => { list[root] = { id: root, name: root, path: root, last_accessed: '' }; save(); };
  return { home, env, register, run: (args: string[] = []) => runner(home, env)(['projects', 'close-asks', ...args]) };
}

/** A project (git repo unless `git: false`) whose committed shared settings hold `approvals` (null: none set). */
function scratchProject(tmp: string, name: string, approvals: Record<string, string> | null, git = true): { root: string; kgDir: string } {
  const root = join(tmp, name);
  const kgDir = join(root, '.knowledge-graph');
  mkdirSync(kgDir, { recursive: true });
  writeFileSync(join(kgDir, 'config.json'), JSON.stringify({ project_id: name, project_name: name }));
  writeFileSync(join(root, '.gitignore'), '.knowledge-graph/state/\n.knowledge-graph/settings.local.json\n');
  setupSettings(root, { userFile: join(tmp, 'no-user-file.json') });
  setShared(kgDir, approvals);
  if (git) {
    gitc(root, 'init', '-q', '-b', 'main');
    gitc(root, 'add', '-A');
    gitc(root, 'commit', '-q', '-m', 'kg project');
  }
  return { root, kgDir };
}

/** A linked worktree on a new branch, with its own shared approvals (null: none set). */
function linked(p: { root: string }, dir: string, branch: string, approvals: Record<string, string> | null): string {
  gitc(p.root, 'worktree', 'add', '-q', '-b', branch, dir);
  setShared(join(dir, '.knowledge-graph'), approvals);
  return dir;
}

function pend(p: { kgDir: string }, kind: 'epic' | 'output' | 'handover' | 'release', packet = ''): string {
  const n = records(p.kgDir).length;
  return createApproval(p.kgDir, { kind, work: kind === 'release' ? `c${n}:${'c'.repeat(40)}` : `${kind}-${packet || n}`, subject: { hash: `sha256:${'a'.repeat(64)}` }, packet, askedBy: 'lead-s' }).id;
}
function packetOf(p: { kgDir: string }, id: string, branch: string, urgent = false): string {
  const dir = join(p.kgDir, 'state', 'pr', id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'packet.json'), JSON.stringify({ id, branch, ...(urgent ? { urgent: { words: 'urgent', at: '', sha256: '' } } : {}) }));
  return id;
}
const recordFile = (p: { kgDir: string }, id: string): string => join(p.kgDir, 'state', 'approvals', `${id}.json`);
const bytes = (p: { kgDir: string }, id: string): string => readFileSync(recordFile(p, id), 'utf-8');

async function partG(): Promise<void> {
  console.error('\n📋 G: kg projects close-asks');
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'kg-switch-g-')));
  const locked: [string, number][] = []; // folders made read-only, with the mode to give back
  try {
    const h = closeAsksHome(tmp, 'home');
    const add = (name: string, approvals: Record<string, string> | null, git = true) => { const p = scratchProject(tmp, name, approvals, git); h.register(p.root); return p; };
    const closedLine = (p: { root: string }, point: string, id: string): string => `closed ${point} ${id} in ${p.root}: the agent decides ${point} here`;
    const leftLine = (p: { root: string }, point: string, id: string, why: string): string => `${p.root}: ${point} ${id}: ${why}, left open`;
    const isClosed = (p: { kgDir: string }, id: string, point: string): boolean => {
      const r = readApproval(p.kgDir, id);
      return r?.status === 'stale' && r.reason === `the agent decides ${point} here` && r.replaced_by === '';
    };

    const e3 = h.run();
    assert(e3.status === 0 && e3.out.trim() === '0 closed', 'R-6: E-3: a missing project list: 0 closed, exit 0', `${e3.status} ${e3.all}`);
    const e7 = h.run(['extra']);
    assert(e7.status === 2 && e7.all.includes('usage: kg projects') && e7.all.includes('close-asks'), 'R-6: E-7: an extra argument is the usage line, exit 2', `${e7.status} ${e7.all}`);

    // a project that sets nothing
    const bare = add('bare', null);
    const bEpic = pend(bare, 'epic');
    const bOut = pend(bare, 'output', packetOf(bare, 'b1', 'main'));
    const bOk = pend(bare, 'output');
    answerApproval(bare.kgDir, bOk, { status: 'approved', via: 'board' });
    const bNo = pend(bare, 'output');
    answerApproval(bare.kgDir, bNo, { status: 'rejected', via: 'board', reason: 'no' });
    const bSame = [bEpic, bOk, bNo].map(id => bytes(bare, id));
    // its own settings say agent
    const own = add('own-agent', { epic: 'agent', release: 'agent' });
    const oEpic = pend(own, 'epic');
    const oRel = pend(own, 'release');
    // hand-over
    const hand = add('hand', { handover: 'agent' });
    const hUrgent = pend(hand, 'handover', packetOf(hand, 'u1', 'main', true));
    const hPlain = pend(hand, 'handover', packetOf(hand, 'n1', 'main'));
    const urgentBefore = bytes(hand, hUrgent);
    const owners = add('owners', { output: 'owner' });
    const wOut = pend(owners, 'output', packetOf(owners, 'o1', 'main'));
    const wBefore = bytes(owners, wOut);
    const local = add('local-owner', null);
    writeFileSync(join(local.kgDir, 'settings.local.json'), JSON.stringify({ pr: { approvals: { output: 'owner' } } }));
    const lOut = pend(local, 'output');
    const quiet = add('quiet-broken', null);
    writeFileSync(join(quiet.kgDir, 'settings.json'), 'not json');
    h.register(join(tmp, 'folder-gone'));

    // failures, each in its own project
    const badSet = add('bad-settings', null);
    const sOut = pend(badSet, 'output');
    const goodSettings = readFileSync(join(badSet.kgDir, 'settings.json'), 'utf-8');
    writeFileSync(join(badSet.kgDir, 'settings.json'), 'not json');
    const badRec = add('bad-record', null);
    const rOut = pend(badRec, 'output');
    const goodRecord = bytes(badRec, rOut);
    writeFileSync(recordFile(badRec, rOut), 'not json');
    const badPacket = add('bad-packet', null);
    const pOut = pend(badPacket, 'output', 'p404');
    const ro = add('read-only', null);
    const roOut = pend(ro, 'output');
    const roDir = join(ro.kgDir, 'state', 'approvals');
    locked.push([roDir, statSync(roDir).mode]);
    chmodSync(roDir, 0o500);
    const noGit = add('no-git', null, false);
    const gOut = pend(noGit, 'output');

    // linked worktrees: the packet's branch decides
    const main = add('wt-main-agent', null);
    linked(main, join(tmp, 'wt-owner'), 'feat/x', { output: 'owner' });
    const xOut = pend(main, 'output', packetOf(main, 'px', 'feat/x'));
    const goneOut = pend(main, 'output', packetOf(main, 'pg', 'feat/gone'));
    const xBefore = bytes(main, xOut);
    const main2 = add('wt-main-owner', { output: 'owner' });
    linked(main2, join(tmp, 'wt-agent'), 'feat/y', { output: 'agent' });
    const yOut = pend(main2, 'output', packetOf(main2, 'py', 'feat/y'));
    // no packet: every working copy
    const all = add('all-agent', null);
    linked(all, join(tmp, 'all-wt'), 'feat/a', null);
    const aRel = pend(all, 'release');
    const differ = add('differ', null);
    const differWt = linked(differ, join(tmp, 'differ-wt'), 'feat/d', { release: 'owner' });
    const dRel = pend(differ, 'release');
    const dBefore = bytes(differ, dRel);
    const deleted = add('deleted-wt', null);
    rmSync(linked(deleted, join(tmp, 'deleted-wt-copy'), 'feat/r', { release: 'owner' }), { recursive: true, force: true });
    const nokg = linked(deleted, join(tmp, 'nokg-wt'), 'feat/k', { release: 'owner' });
    rmSync(join(nokg, '.knowledge-graph'), { recursive: true, force: true });
    const delRel = pend(deleted, 'release');

    // a working copy whose kg project file does not parse (R-11)
    const damage = (dir: string): string => { writeFileSync(join(dir, '.knowledge-graph', 'config.json'), '{broken'); return dir; };
    const dmgOther = add('damaged-other', null);
    damage(linked(dmgOther, join(tmp, 'dmg-other-wt'), 'feat/m', null));
    const e8Closed = pend(dmgOther, 'output', packetOf(dmgOther, 'pm', 'main'));
    const dmgOwn = add('damaged-own', null);
    const dmgOwnWt = damage(linked(dmgOwn, join(tmp, 'dmg-own-wt'), 'feat/n', { output: 'owner' }));
    const e8Open = pend(dmgOwn, 'output', packetOf(dmgOwn, 'pn', 'feat/n'));
    const dmgAny = add('damaged-no-packet', null);
    const dmgAnyWt = damage(linked(dmgAny, join(tmp, 'dmg-any-wt'), 'feat/q', { release: 'owner' }));
    const e9 = pend(dmgAny, 'release');

    const run = h.run();
    const out = run.out.split('\n');
    const has = (l: string): boolean => out.includes(l);
    assert(run.status === 0, 'R-12: the run exits 0 with projects it cannot read', `${run.status} ${run.all}`);

    assert(has(closedLine(bare, 'output', bOut)) && isClosed(bare, bOut, 'output'), 'R-6: the open output question of a project that sets nothing is closed', run.all);
    assert(bytes(bare, bEpic) === bSame[0], 'R-6: its Epic question is left byte for byte');
    assert(bytes(bare, bOk) === bSame[1] && bytes(bare, bNo) === bSame[2], 'R-10: approved and rejected records are byte for byte the same');
    const read = readProject('bare', bare.root, 'bare');
    const onBoard = 'state' in read ? read.state.approvals.map(a => a.id) : [];
    const prime = approvalsLine(bare.kgDir, '', '') ?? '';
    const stop = stopAnswer(bare.kgDir, 'lead-s', {}) ?? '';
    assert(onBoard.join() === bEpic && prime.includes(bEpic) && !prime.includes(bOut) && stop.includes(bEpic) && !stop.includes(bOut), 'R-6: the board, the Approvals line and the Stop reminder name the Epic question only', `${onBoard} | ${prime} | ${stop}`);

    assert(has(closedLine(own, 'epic', oEpic)) && isClosed(own, oEpic, 'epic'), 'R-7: epic agent in the shared file: the question is closed, the record kept with the reason', run.all);
    assert(has(closedLine(own, 'release', oRel)) && isClosed(own, oRel, 'release'), 'R-7: E-9: an open release question at release agent is closed', run.all);
    assert(bytes(hand, hUrgent) === urgentBefore && isClosed(hand, hPlain, 'handover'), 'R-9: the urgent hand-over stays open byte for byte, the other one is closed', run.all);
    assert(bytes(owners, wOut) === wBefore && !run.out.includes(wOut), 'R-6: a question at an owner point stays open with no line', run.all);
    assert(readApproval(local.kgDir, lOut)?.status === 'pending', 'R-6: E-6: the local file raises output to owner: the question stays open', run.all);
    assert(!run.out.includes(quiet.root) && !run.out.includes('folder-gone'), 'R-12: E-1, E-2: no line for unreadable settings with no question, or a folder that is gone', run.all);

    assert(out.some(l => l.startsWith(`${badSet.root}: output ${sOut}: settings of ${badSet.root} cannot be read: `) && l.endsWith(', left open')) && readApproval(badSet.kgDir, sOut)?.status === 'pending', 'R-12: unreadable settings: the line, the question left open', run.all);
    assert(has(`${badRec.root}: ${rOut}.json: cannot be read, left open`), 'R-12: an unreadable record: the line', run.all);
    assert(has(leftLine(badPacket, 'output', pOut, 'packet p404 cannot be read')) && readApproval(badPacket.kgDir, pOut)?.status === 'pending', 'R-19: a packet that cannot be read: the line, the question left open', run.all);
    assert(out.some(l => l.startsWith(`${ro.root}: output ${roOut}: cannot be closed, left open: `)) && readApproval(ro.kgDir, roOut)?.status === 'pending', 'R-12: E-10: a record that cannot be written: the line, the question left open', run.all);
    assert(out.some(l => l.startsWith(`${noGit.root}: output ${gOut}: the working copies cannot be listed: `)) && readApproval(noGit.kgDir, gOut)?.status === 'pending', 'R-12: E-15: a folder outside git: the question stays open with the line', run.all);

    assert(bytes(main, xOut) === xBefore && !run.out.includes(xOut), 'R-16: E-12: the packet\'s working copy says owner: open, although the main folder says agent', run.all);
    assert(isClosed(main2, yOut, 'output'), 'R-16: the packet\'s working copy says agent: closed, although the main folder says owner', run.all);
    assert(has(leftLine(main, 'output', goneOut, 'no working copy has branch feat/gone')) && readApproval(main.kgDir, goneOut)?.status === 'pending', 'R-18: no working copy has the branch: open, with the line', run.all);
    assert(isClosed(all, aRel, 'release'), 'R-17: no packet, every working copy says agent: closed', run.all);
    assert(bytes(differ, dRel) === dBefore && has(leftLine(differ, 'release', dRel, `${differWt} says owner`)), 'R-17: E-13: the working copies differ: open, the line names the one that says owner', run.all);
    assert(isClosed(deleted, delRel, 'release'), 'R-17: E-14: a deleted worktree and one with no kg folder are left out', run.all);
    assert(isClosed(dmgOther, e8Closed, 'output'), 'R-11: E-8: the packet\'s copy is readable and another copy is damaged: closed as before', run.all);
    const unreadable = (wt: string): string => `the kg project file of ${wt} cannot be read`;
    assert(readApproval(dmgOwn.kgDir, e8Open)?.status === 'pending' && has(leftLine(dmgOwn, 'output', e8Open, unreadable(dmgOwnWt))), 'R-11: E-8: the packet\'s copy is the damaged one: open, with the line', run.all);
    assert(readApproval(dmgAny.kgDir, e9)?.status === 'pending' && has(leftLine(dmgAny, 'release', e9, unreadable(dmgAnyWt))), 'R-11: E-9: no packet, the main copy says agent, a linked copy is damaged: open, with the line', run.all);
    const count = out.filter(l => l.startsWith('closed ')).length;
    assert(count > 0 && has(`${count} closed`), 'R-6: the last line counts the closed questions', run.all);

    for (const [d, mode] of locked) chmodSync(d, mode);
    writeFileSync(join(badSet.kgDir, 'settings.json'), goodSettings);
    writeFileSync(recordFile(badRec, rOut), goodRecord);
    packetOf(badPacket, 'p404', 'main');
    const again = h.run();
    assert(isClosed(badSet, sOut, 'output') && isClosed(badRec, rOut, 'output') && isClosed(badPacket, pOut, 'output') && isClosed(ro, roOut, 'output'), 'R-12: E-11: once the obstacle is gone the next run closes the question', again.all);
    const snapshot = (): string => [bare, own, hand, badSet, all].map(p => records(p.kgDir).sort().map(f => readFileSync(join(p.kgDir, 'state', 'approvals', f), 'utf-8')).join('')).join('');
    const before = snapshot();
    const third = h.run();
    assert(third.status === 0 && third.out.trim().endsWith('0 closed') && snapshot() === before, 'R-6: E-4: a run with nothing left says 0 closed and changes no file', third.all);

    console.error('\n📋 R-8: a running wait ends when its question is closed');
    const w = add('waiting', null);
    const wid = pend(w, 'output');
    const child = spawn(TSX, [CLI, 'change', 'wait', wid], { cwd: w.root, env: { ...h.env, TMPDIR: marks, KG_SESSIONS_DIR: join(marks, 'sessions') } });
    let text = '';
    child.stdout.on('data', d => { text += d; });
    child.stderr.resume(); // the log lines; the answer is on stdout
    const ended = new Promise<number | null>(res => child.on('close', res));
    let exited = false;
    void ended.then(() => { exited = true; });
    const dir = join(w.kgDir, 'state', 'approvals');
    const end = Date.now() + 30_000;
    while (!exited && !readdirSync(dir).some(f => f.startsWith(`${wid}.wait-`)) && Date.now() < end) await new Promise(r => setTimeout(r, 50));
    h.run();
    // the wait has no timer of its own: this is the test's hang guard
    const guard = setTimeout(() => child.kill('SIGTERM'), 30_000);
    const code = await ended;
    clearTimeout(guard);
    assert(code === 1 && text.trim() === `stale ${wid}: the agent decides output here`, 'R-8: the wait prints the reason and exits 1', `${code} ${text}`);
    const stale = { ...readApproval(w.kgDir, wid)!, status: 'stale' as const };
    assert(endOf({ ...stale, replaced_by: 'abcdef01', reason: '' })?.line === `stale ${wid}: replaced by abcdef01`, 'R-8: E-8: a replaced question ends with replaced by, as before');

    console.error('\n📋 E-5, E-16: the function itself');
    const store = await import('../src/approvals/store.js') as Record<string, any>;
    const answered = pend(w, 'epic');
    answerApproval(w.kgDir, answered, { status: 'approved', via: 'board' });
    const kept = bytes(w, answered);
    store.closeApproval?.(w.kgDir, answered, 'the agent decides epic here');
    assert(typeof store.closeApproval === 'function' && bytes(w, answered) === kept, 'R-10: E-5: a question answered before the lock keeps its answer');

    const mounts = join(tmp, 'mounts');
    mkdirSync(join(mounts, 'disk'), { recursive: true });
    const far = scratchProject(tmp, 'far', null);
    const farWt = linked(far, join(mounts, 'disk', 'wt'), 'feat/f', null);
    const fRel = pend(far, 'release');
    const fOut = pend(far, 'output', packetOf(far, 'pf', 'feat/f'));
    rmSync(join(mounts, 'disk'), { recursive: true, force: true });
    const mod = await import('../src/approvals/close-asks.js').catch(() => null) as { closeAsks(o: Record<string, unknown>): string[] } | null;
    const lines = mod?.closeAsks({ projects: [far.root], mounts: [mounts], userFile: join(tmp, 'no-user-file.json'), env: {} }) ?? [];
    const why = `the disk of ${farWt} is not attached`;
    assert(lines.includes(leftLine(far, 'release', fRel, why)) && readApproval(far.kgDir, fRel)?.status === 'pending', 'R-17: E-16: a working copy on a disk that is not attached keeps a question without a packet open', lines.join('\n'));
    assert(lines.includes(leftLine(far, 'output', fOut, why)) && readApproval(far.kgDir, fOut)?.status === 'pending', 'R-17: E-16 (packet): the packet\'s branch on a disk that is not attached keeps the question open', lines.join('\n'));

    console.error('\n📋 R-17: the main checkout of a submodule, which git lists by its git folder');
    const h3 = closeAsksHome(tmp, 'home-sub');
    const source = scratchProject(tmp, 'sub-source', null);
    const superRoot = join(tmp, 'super');
    gitc(tmp, 'init', '-q', '-b', 'main', superRoot);
    const submodule = (name: string): { root: string; kgDir: string } => {
      gitc(superRoot, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', source.root, name);
      const root = join(superRoot, name);
      h3.register(root);
      return { root, kgDir: join(root, '.knowledge-graph') };
    };
    const alone = submodule('alone');
    const sRel = pend(alone, 'release');
    const sOutP = pend(alone, 'output', packetOf(alone, 'ps', 'main'));
    const pair = submodule('pair');
    setShared(pair.kgDir, { release: 'owner' });
    linked(pair, join(tmp, 'pair-wt'), 'feat/s', null);
    const sPair = pend(pair, 'release');
    const sr = h3.run();
    assert(isClosed(alone, sRel, 'release'), 'R-17: submodule: no packet and the main checkout says agent: closed', sr.all);
    assert(isClosed(alone, sOutP, 'output'), 'R-17: submodule: the packet\'s branch checked out in the main checkout is found', sr.all);
    assert(readApproval(pair.kgDir, sPair)?.status === 'pending' && sr.out.split('\n').includes(`${pair.root}: release ${sPair}: ${pair.root} says owner, left open`), 'R-17: submodule: the main checkout says owner, a worktree says agent: open, with the line', sr.all);

    console.error('\n📋 E-6: the user file of this computer');
    const h2 = closeAsksHome(tmp, 'home-owner');
    writeFileSync(join(h2.home, '.knowledge-graph', 'knowledge.json'), JSON.stringify({ pr: { approvals: { output: 'owner' } } }));
    const u = scratchProject(tmp, 'user-owner', null);
    h2.register(u.root);
    const uOut = pend(u, 'output');
    const ur = h2.run();
    assert(ur.status === 0 && ur.out.trim() === '0 closed' && readApproval(u.kgDir, uOut)?.status === 'pending', 'R-6: E-6: the user file raises output to owner: the question stays open', ur.all);

    console.error('\n📋 R-11: a closed question is not an approval');
    const g = await makeGoodPacketCopy({ prefix: 'kg-switch-g-r11-' });
    try {
      installSkill(g.kgDir);
      stage(g, 'one.dart');
      setShared(g.kgDir, { output: 'owner' });
      const kg = runner(g.root, g.env);
      const id = /^asked ([0-9a-f]{8}):/.exec(kg(['change', 'ask', 'output']).out)?.[1] ?? '';
      setShared(g.kgDir, { output: 'agent' });
      h.register(g.root);
      const r = h.run();
      setShared(g.kgDir, { output: 'owner' });
      const d = await decide(g);
      assert(id !== '' && r.out.includes(`closed output ${id} `) && d.code === 2 && d.lines.join('\n').includes("commit: output needs the owner's approval; none is asked"), 'R-11: after the close and output owner again the commit is refused with none is asked', `${r.all}\n${d.lines.join('\n')}`);
    } finally { g.cleanup(); }
  } finally {
    for (const [d, mode] of locked) { try { chmodSync(d, mode); } catch { /* already removed */ } }
    rmSync(tmp, { recursive: true, force: true });
  }
}

const PARTS: Record<string, () => void | Promise<void>> = { A: partA, B: partB, C: partC, D: partD, E: partE, F: partF, G: partG };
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
