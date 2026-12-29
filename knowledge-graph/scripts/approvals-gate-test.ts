#!/usr/bin/env npx tsx
/**
 * Owner approval points at the gates (board-approvals R-6, R-7; E-8, E-9, E-10, E-15): `kg change gate` (A1 to A3), the
 * commit hook decision, an urgent packet. A copy of the good packet fixture, fake person records; no daemon.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import { spawnSync } from 'child_process';
import { TSX, CLI, makeGoodPacketCopy } from './fixtures/pr-fixture.js';
import { gitc } from './fixtures/pr-git.js';
import { openPacket, readPacket, writePacket } from '../src/pr/packet-store.js';
import { hookDecision } from '../src/pr/gate.js';
import { recordPersonPrompt } from '../src/pr/person-prompt.js';
import { answerApproval, createApproval, readApproval, listApprovals } from '../src/approvals/store.js';
import { packetSubject } from '../src/approvals/subject.js';
import { approvalCheck, approvalLine } from '../src/approvals/check.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const marks = mkdtempSync('/tmp/kgm-'); // short: tsx puts a socket under TMPDIR
const sessions = join(marks, 'sessions');
mkdirSync(sessions, { recursive: true });

const g = await makeGoodPacketCopy({ prefix: 'kg-approvals-gate-' });
try {
  const env: NodeJS.ProcessEnv = { ...g.env, TMPDIR: marks, KG_SESSIONS_DIR: sessions, CLAUDE_CODE_SESSION_ID: 'lead-g' };
  const kg = (args: string[]) => {
    const r = spawnSync(TSX, [CLI, ...args], { cwd: g.root, encoding: 'utf-8', env });
    return { status: r.status, out: r.stdout ?? '', err: r.stderr ?? '', all: `${r.stdout ?? ''}${r.stderr ?? ''}` };
  };
  const local = join(g.kgDir, 'settings.local.json');
  const setWho = (o: Record<string, string>): void => writeFileSync(local, JSON.stringify({ pr: { approvals: o } }));
  const ask = (point: string): string => {
    const r = kg(['change', 'ask', point]);
    const m = /^asked ([0-9a-f]{8}):/.exec(r.out);
    if (!m) throw new Error(`ask ${point} failed: ${r.all}`);
    return m[1];
  };
  const answer = (id: string, status: 'approved' | 'rejected', reason = ''): void => { answerApproval(g.kgDir, id, { status, via: 'board', reason }); };
  const userFile = join(g.home, '.knowledge-graph', 'knowledge.json');
  /** A record under an `agent` point: `ask` writes none there, so the records that must block nothing are made directly. */
  const seed = async (point: 'epic' | 'output' | 'handover'): Promise<string> => {
    const o = await openPacket({ root: g.root, packetId: g.id, sessionId: '', userFile, env: {} });
    const a = await packetSubject(o, point, '');
    if (!a) throw new Error(`no subject for ${point}`);
    return createApproval(g.kgDir, { kind: point, work: a.work, subject: a.subject, bead: a.bead, packet: a.packet, askedBy: 'lead-g' }).id;
  };

  console.error('\n📋 E-1 and R-6: with every point agent, nothing changes');
  assert(kg(['change', 'gate']).status === 0, 'baseline: the good packet passes the gate with no record');
  assert(kg(['change', 'approved', 'handover']).out.includes('the agent decides'), '`approved handover` says the agent decides');

  console.error('\n📋 R-10: every point agent: a pending or rejected record blocks nothing');
  for (const point of ['epic', 'output', 'handover']) {
    const idP = await seed(point);
    assert(kg(['change', 'gate']).status === 0, `agent ${point}: a pending record does not make the gate refuse`, kg(['change', 'gate']).all);
    answer(idP, 'rejected', 'split it');
    const rr = kg(['change', 'gate']);
    assert(rr.status === 0 && !/^A[123]/m.test(rr.out), `agent ${point}: a rejected record does not make the gate refuse`, rr.all);
  }
  rmSync(join(g.kgDir, 'state', 'approvals'), { recursive: true, force: true }); // the later cases start with no record

  console.error('\n📋 E-8: handover owner');
  setWho({ handover: 'owner' });
  let r = kg(['change', 'gate']);
  assert(r.status === 1 && /^A1 packet: handover needs the owner's approval; none is asked \| fix: kg change ask handover/m.test(r.out), 'no record: A1 "none is asked"', r.all);
  const idH = ask('handover');
  r = kg(['change', 'gate']);
  assert(r.status === 1 && r.out.includes(`A1 packet: handover ${idH} waits for the owner | fix: kg change wait ${idH}`), 'pending: A1 "waits for the owner"', r.all);
  r = kg(['change', 'approved', 'handover']);
  assert(r.status === 1 && r.out.includes('waits for the owner'), '`approved handover` refuses with the same line', r.all);
  answer(idH, 'approved');
  r = kg(['change', 'gate']);
  assert(r.status === 0 && r.out.trim() === '', 'approved: the gate passes', r.all);
  assert(kg(['change', 'approved', 'handover']).status === 0, '`approved handover` exits 0');

  writeFileSync(join(g.dir, 'OUTPUT.md'), `${readFileSync(join(g.dir, 'OUTPUT.md'), 'utf-8')}\nOne more line.\n`);
  r = kg(['change', 'gate']);
  assert(r.out.includes(`A2 packet: handover ${idH} was answered for another version | fix: kg change ask handover`), 'a packet file changed after the answer: A2', r.all);
  writeFileSync(join(g.dir, 'OUTPUT.md'), readFileSync(join(g.dir, 'OUTPUT.md'), 'utf-8').replace('\nOne more line.\n', ''));
  assert(kg(['change', 'gate']).status === 0, 'putting the packet file back passes again (the hash is the content)');

  writeFileSync(join(g.root, 'extra.txt'), 'one more commit\n');
  gitc(g.root, 'add', 'extra.txt');
  gitc(g.root, 'commit', '-q', '-m', `more\n\nRefs: ${g.beadRef}`);
  r = kg(['change', 'approved', 'handover']);
  assert(r.status === 1 && r.out.includes(`handover ${idH} was answered for another version`), 'one more commit that changes the diff: the answer is for another version', r.all);
  gitc(g.root, 'reset', '-q', '--hard', 'HEAD~1');
  const idH2 = ask('handover');
  assert(readApproval(g.kgDir, idH)?.status === 'stale' && readApproval(g.kgDir, idH)?.replaced_by === idH2, 'asking again stales the old record');
  answer(idH2, 'rejected', 'split it');
  r = kg(['change', 'gate']);
  assert(r.status === 1 && r.out.includes(`A3 packet: handover ${idH2} rejected: split it | fix: address the reason, then kg change ask handover`), 'rejected: A3 with the reason', r.all);
  const idH3 = ask('handover');
  answer(idH3, 'approved');
  assert(kg(['change', 'gate']).status === 0, 'ask again and approve: the gate passes');
  assert(!/^A[123]/m.test(kg(['change', 'gate']).out), 'epic and output stay agent: no A-rule for them');

  console.error('\n📋 E-15: the target branch moves, the branch is rebased with the same change');
  gitc(g.root, 'switch', '-q', 'main');
  writeFileSync(join(g.root, 'unrelated.txt'), 'main moved\n');
  gitc(g.root, 'add', 'unrelated.txt');
  gitc(g.root, 'commit', '-q', '-m', 'main moves');
  gitc(g.root, 'push', '-q', 'origin', 'main');
  gitc(g.root, 'switch', '-q', g.branch);
  gitc(g.root, 'rebase', '-q', 'origin/main');
  r = kg(['change', 'gate']);
  assert(r.status === 0, 'after the rebase the approved handover still passes', r.all);

  console.error('\n📋 E-9: epic and output owner at the commit gate');
  writeFileSync(join(g.kgDir, 'installed.json'), JSON.stringify({ artifacts: { '.claude/skills/kg-work/SKILL.md': 'abc123abc123' } }));
  mkdirSync(join(g.root, 'lib'), { recursive: true });
  writeFileSync(join(g.root, 'lib', 'owner_fix.dart'), 'void fix() {}\n');
  gitc(g.root, 'add', 'lib/owner_fix.dart');
  const decide = () => hookDecision({ command: 'git commit -m fix', cwd: g.root, sessionId: '' }, { userFile, env: {} });
  setWho({});
  let d = await decide();
  assert(d.code === 0 && d.lines.length === 0, 'baseline: agent points, the code commit passes', d.lines.join('\n'));
  setWho({ epic: 'owner', output: 'owner' });
  d = await decide();
  const text = d.lines.join('\n');
  assert(d.code === 2 && text.includes("commit: epic needs the owner's approval; none is asked | fix: kg change ask epic, then start kg change wait <id> in the background and end the turn"), 'epic owner, no record: refused', text);
  assert(text.includes("commit: output needs the owner's approval; none is asked | fix: kg change ask output, then start kg change wait <id> in the background and end the turn"), 'output owner, no record: refused', text);
  const idE = ask('epic');
  const idO = ask('output');
  d = await decide();
  assert(d.lines.join('\n').includes(`commit: epic ${idE} waits for the owner`) && d.lines.join('\n').includes(`commit: output ${idO} waits for the owner`), 'both pending: the pending lines', d.lines.join('\n'));
  answer(idE, 'approved');
  answer(idO, 'rejected', 'too wide');
  d = await decide();
  assert(!d.lines.join('\n').includes('commit: epic') && d.lines.join('\n').includes(`commit: output ${idO} rejected: too wide | fix: address the reason, then kg change ask output`), 'epic approved passes, output rejected: the rejected line', d.lines.join('\n'));
  const idO2 = ask('output');
  answer(idO2, 'approved');
  d = await decide();
  assert(d.code === 0, 'both approved: the commit passes', d.lines.join('\n'));
  // the Epic text changes after the answer
  const beadFile = listBeadFile(g.kgDir, g.beadRef);
  const bead = JSON.parse(readFileSync(beadFile, 'utf-8'));
  bead.content = `${bead.content}\n\nAn added sentence.`;
  writeFileSync(beadFile, JSON.stringify(bead));
  d = await decide();
  assert(d.lines.join('\n').includes(`commit: epic ${idE} was answered for another version | fix: kg change ask epic`), 'the bead text changed: epic answered for another version', d.lines.join('\n'));

  console.error('\n📋 E-10: urgent packet, handover agent in the settings');
  setWho({});
  const p = readPacket(g.dir);
  p.urgent = { words: 'urgent: bulk export is broken', at: new Date().toISOString(), sha256: 'a'.repeat(64) };
  writePacket(g.dir, p);
  r = kg(['change', 'gate']);
  assert(r.status === 1 && /^U1 packet:/m.test(r.out) && !/^A[123]/m.test(r.out), 'no review and no record: U1 only, no A-rule', r.all);
  const idU = ask('handover');
  answer(idU, 'approved');
  r = kg(['change', 'gate']);
  assert(r.status === 0, 'an approved handover record for the current change passes', r.all);
  const idU2 = ask('handover');
  assert(kg(['change', 'gate']).out.includes('U1 packet:'), 'a new pending ask for the same change: U1 again (the old record is stale)');
  answer(idU2, 'rejected', 'no');
  const p2 = readPacket(g.dir);
  p2.review = { words: 'ok go', at: new Date().toISOString(), sha256: 'b'.repeat(64), packet_hash: 'x', diff_hash: 'y' };
  writePacket(g.dir, p2);
  assert(kg(['change', 'gate']).out.includes('U2 packet:'), 'a person review bound to other hashes: U2');
  assert(kg(['change', 'approved', 'handover']).out.includes('rejected'), 'an urgent packet counts as owner for `approved handover` whatever the settings say');
  assert(listApprovals(g.kgDir).length >= 6 && approvalLine('epic', approvalCheck(g.kgDir, 'epic', 'none', 'sha256:0')) !== null, 'the check function reports missing for unknown work');
  console.error('\n📋 R-10: every point agent at the commit gate: pending and rejected epic and output records');
  setWho({});
  const pe = await seed('epic');
  const po = await seed('output');
  d = await decide();
  assert(!d.lines.join('\n').includes('commit: epic') && !d.lines.join('\n').includes('commit: output'), 'agent: pending epic and output records do not refuse the commit', d.lines.join('\n'));
  answer(pe, 'rejected', 'x');
  answer(po, 'rejected', 'x');
  d = await decide();
  assert(!d.lines.join('\n').includes('commit: epic') && !d.lines.join('\n').includes('commit: output'), 'agent: rejected epic and output records do not refuse the commit', d.lines.join('\n'));
} finally {
  g.cleanup();
  rmSync(marks, { recursive: true, force: true });
}
console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

function listBeadFile(kgDir: string, ref: string): string {
  const dir = join(kgDir, 'sync', 'chunks');
  const f = `${dir}/${ref}.json`;
  if (existsSync(f)) return f;
  throw new Error(`no bead file for ${ref}`);
}
