#!/usr/bin/env npx tsx
/**
 * Urgent work (Epic knowle-0579qjm): Part A the person record and the `kg context` hook; Part B `kg pr new --urgent`;
 * Part C `kg pr review --person` and the gate rules U1/U2; Part D the status and prime line. Scratch repos, no daemon.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { spawnSync } from 'child_process';
import { TSX, CLI, makePrProject, makeGoodPacketCopy, writeBead } from './fixtures/pr-fixture.js';
import { gitc } from './fixtures/pr-git.js';
import { shippedTemplatesDir } from '../src/pr/templates.js';
import { readPacket, writePacket, packetsDir } from '../src/pr/packet-store.js';
import { hookDecision } from '../src/pr/gate.js';
import { primeBlock } from '../src/pr/status.js';
import { runLint } from '../src/pr/lint.js';
import { gitc as git } from './fixtures/pr-git.js';
import { listRecords } from '../src/pr/agent-review.js';
import { declaresUrgent, isAgentEnvelope, personFile, recordPersonPrompt, readPersonPrompts, latestUrgent, latestAfter, URGENT_WINDOW_MS, MAX_RECORDS } from '../src/pr/person-prompt.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const tmp = mkdtempSync(join(tmpdir(), 'kg-urgent-'));
const marks = join(tmp, 'tmp');
const sessions = join(tmp, 'sessions');
mkdirSync(marks, { recursive: true });
mkdirSync(sessions, { recursive: true });
const env = { TMPDIR: marks } as NodeJS.ProcessEnv;

console.error('\n📋 Part A: the person record (T-1.1)');
{
  assert(declaresUrgent('this is urgent, fix the login'), 'the word "urgent" declares');
  assert(declaresUrgent('URGENT: prod is down') && declaresUrgent('please do it, urgent.'), 'case and punctuation do not matter');
  assert(declaresUrgent('/kg-work urgent fix the crash'), '`/kg-work urgent` declares');
  assert(!declaresUrgent('this is urgently needed') && !declaresUrgent('a nonurgent chore') && !declaresUrgent('fix the login'), 'urgently, nonurgent and plain prompts do not (E-1)');

  assert(isAgentEnvelope('<teammate-message teammate_id="x">urgent</teammate-message>') && isAgentEnvelope('  <task-notification>urgent') && !isAgentEnvelope('urgent <b>'), 'an agent or harness envelope is not the person');
  recordPersonPrompt('agent-only', '<teammate-message teammate_id="x">this is urgent</teammate-message>', new Date(), env);
  assert(readPersonPrompts('agent-only', env).length === 0, 'an envelope is never recorded (BR-1)');

  const t0 = new Date('2026-12-15T10:00:00Z');
  assert(readPersonPrompts('lead-1', env).length === 0 && latestUrgent('lead-1', t0, env) === null, 'no file reads as no record (E-6)');
  recordPersonPrompt('lead-1', 'fix the login, urgent', t0, env);
  const rec = readPersonPrompts('lead-1', env);
  assert(rec.length === 1 && rec[0].urgent === true && rec[0].words === 'fix the login, urgent' && rec[0].at === t0.toISOString() && /^[0-9a-f]{64}$/.test(rec[0].sha256), 'one record: words, time, sha256, urgent flag (R-1)');
  recordPersonPrompt('lead-1', 'ok merge', new Date(t0.getTime() + 60_000), env);
  assert(readPersonPrompts('lead-1', env).length === 2 && readPersonPrompts('lead-1', env)[1].urgent === false, 'a plain prompt is recorded, not flagged');
  recordPersonPrompt('lead-1', 'x'.repeat(900), new Date(t0.getTime() + 120_000), env);
  assert(readPersonPrompts('lead-1', env)[2].words.length === 500, 'the words are cut to 500 characters');
  for (let i = 0; i < 30; i++) recordPersonPrompt('lead-1', `p${i}`, new Date(t0.getTime() + 200_000 + i), env);
  const all = readPersonPrompts('lead-1', env);
  assert(all.length === MAX_RECORDS && all[all.length - 1].words === 'p29', `only the last ${MAX_RECORDS} records are kept`);

  recordPersonPrompt('lead-2', 'urgent: other lead', t0, env);
  assert(latestUrgent('lead-2', new Date(t0.getTime() + URGENT_WINDOW_MS - 1000), env)?.words === 'urgent: other lead', 'an urgent record is found inside the 30 minute window');
  assert(latestUrgent('lead-2', new Date(t0.getTime() + URGENT_WINDOW_MS + 1000), env) === null, 'and not after it (E-2)');
  assert(latestUrgent('lead-3', t0, env) === null, 'another root session has no record (E-2)');
  assert(latestAfter('lead-2', t0.toISOString(), env) === null && latestAfter('lead-2', new Date(t0.getTime() - 1).toISOString(), env)?.words === 'urgent: other lead', 'latestAfter wants a strictly newer record');
  writeFileSync(personFile('broken', env), '{not json\n');
  assert(readPersonPrompts('broken', env).length === 0, 'a broken record file reads as no record (E-6)');
}

console.error('\n📋 Part A: the kg context hook writes the record (R-1)');
{
  const proj = join(tmp, 'proj');
  mkdirSync(join(proj, '.knowledge-graph'), { recursive: true });
  writeFileSync(join(proj, '.knowledge-graph', 'config.json'), JSON.stringify({ project_id: 'u', project_name: 'u' }));
  const hook = (sid: string, prompt: string) => spawnSync(TSX, [CLI, 'context'], {
    cwd: proj, encoding: 'utf-8', input: JSON.stringify({ session_id: sid, prompt }),
    env: { ...process.env, TMPDIR: marks, KG_SESSIONS_DIR: sessions, CLAUDE_CODE_SESSION_ID: '', CLAUDE_PROJECT_DIR: '' },
  });
  let r = hook('hs-1', 'ok merge');
  const rec = readPersonPrompts('hs-1', env);
  assert(r.status === 0 && rec.length === 1 && rec[0].words === 'ok merge' && !rec[0].urgent, 'a short prompt (skipped by the KG query) is still recorded', r.stderr);
  r = hook('hs-1', '/kg-work urgent login crashes');
  assert(readPersonPrompts('hs-1', env)[1]?.urgent === true, 'an urgent prompt is flagged');
  // a teammate prompt lands under the root: the dictionary says hs-2 belongs to hs-1
  writeFileSync(join(sessions, 'hs-1.json'), JSON.stringify({ id: 'hs-1' }));
  writeFileSync(join(sessions, 'hs-2.json'), JSON.stringify({ id: 'hs-2', parent_id: 'hs-1' }));
  hook('hs-2', 'a prompt typed in the teammate pane');
  assert(readPersonPrompts('hs-1', env).some(x => x.words.startsWith('a prompt typed in the teammate')), 'a prompt of a teammate pane is recorded under its lead\'s root');
}

console.error('\n📋 Part B: kg pr new --urgent (T-2.1)');
{
  const fx = makePrProject({ prefix: 'kg-urgent-fx-' });
  try {
    const epic = readFileSync(join(shippedTemplatesDir(), 'short', 'EPIC.md'), 'utf-8');
    // no review record on purpose: an urgent packet is never refused for a missing agent review (Epic knowle-mpwa6d9 BR-5, AC-5)
    writeBead(fx.kgDir, 'upcozm-urg0001', 'Login crashes', epic.slice(epic.indexOf('\n') + 1), 1, undefined, false);
    const kg = (cwd: string, sid: string, args: string[]) => {
      const r = spawnSync(TSX, [CLI, ...args], { cwd, encoding: 'utf-8', env: { ...fx.env, TMPDIR: marks, KG_SESSIONS_DIR: sessions, CLAUDE_CODE_SESSION_ID: sid } });
      return { status: r.status, out: r.stdout ?? '', err: r.stderr ?? '' };
    };
    const folder = (slug: string) => join(packetsDir(fx.kgDir), slug);
    gitc(fx.root, 'checkout', '-q', '-b', 'hotfix/login');
    let r = kg(fx.root, 'lead-b', ['pr', 'new', 'login', '--bead', 'upcozm-urg0001', '--urgent']);
    assert(r.status === 2 && /no declaration of urgent by the person.*\| fix:/.test(r.out + r.err) && !existsSync(folder('login')), 'no record: refused, exit 2, nothing created (E-2)', r.out + r.err);
    recordPersonPrompt('lead-b', 'urgent: login crashes on start', new Date(Date.now() - URGENT_WINDOW_MS - 60_000), env);
    r = kg(fx.root, 'lead-b', ['pr', 'new', 'login', '--bead', 'upcozm-urg0001', '--urgent']);
    assert(r.status === 2 && !existsSync(folder('login')), 'a record older than 30 minutes: refused (E-2)', r.out + r.err);
    recordPersonPrompt('other-lead', 'urgent: not mine', new Date(), env);
    r = kg(fx.root, 'lead-b', ['pr', 'new', 'login', '--bead', 'upcozm-urg0001', '--urgent']);
    assert(r.status === 2, 'a record of another root session does not count (E-3)', r.out + r.err);
    recordPersonPrompt('lead-b', 'urgent: login crashes on start', new Date(), env);
    gitc(fx.root, 'checkout', '-q', '-b', 'fix/not-hotfix');
    r = kg(fx.root, 'lead-b', ['pr', 'new', 'login', '--bead', 'upcozm-urg0001', '--urgent']);
    assert(r.status === 2 && /hotfix\//.test(r.out + r.err) && !existsSync(folder('login')), 'a branch outside hotfix/ is refused', r.out + r.err);
    gitc(fx.root, 'checkout', '-q', 'hotfix/login');
    // a teammate pane: its dictionary entry points at the lead
    writeFileSync(join(sessions, 'lead-b.json'), JSON.stringify({ id: 'lead-b' }));
    writeFileSync(join(sessions, 'mate-b.json'), JSON.stringify({ id: 'mate-b', parent_id: 'lead-b' }));
    r = kg(fx.root, 'stranger', ['pr', 'new', 'login', '--bead', 'upcozm-urg0001', '--urgent']);
    assert(r.status === 2, 'an unrelated session is refused (E-3)', r.out + r.err);
    r = kg(fx.root, 'mate-b', ['pr', 'new', 'login', '--bead', 'upcozm-urg0001', '--urgent']);
    assert(r.status === 0 && existsSync(folder('login')), 'the teammate uses its lead\'s record', r.out + r.err);
    const p = readPacket(folder('login')) as unknown as { urgent?: { words: string; at: string; sha256: string } };
    assert(p.urgent?.words === 'urgent: login crashes on start' && /^\d{4}-/.test(p.urgent.at) && /^[0-9a-f]{64}$/.test(p.urgent.sha256), 'packet.json holds the words, time and sha256 (R-2)');
    assert(readFileSync(join(folder('login'), 'TODO.md'), 'utf-8').startsWith('# TODO: Login crashes'), 'the short texts were written (urgent implies --short)');
    assert(existsSync(folder('login')) && listRecords(fx.kgDir).length === 0, 'the urgent packet opened with no agent review record at all (BR-5, AC-5)');
    // a plain packet carries no urgent field
    gitc(fx.root, 'checkout', '-q', '-b', 'fix/plain');
    r = kg(fx.root, 'lead-b', ['pr', 'new', 'plain', '--bead', 'upcozm-urg0001']);
    assert(r.status === 2 && /no current agent review of the Epic/.test(r.out + r.err) && !existsSync(folder('plain')), 'the same bead without --urgent is refused for the missing review (BR-4)', r.out + r.err);
    writeBead(fx.kgDir, 'upcozm-urg0001', 'Login crashes', epic.slice(epic.indexOf('\n') + 1), 1);
    r = kg(fx.root, 'lead-b', ['pr', 'new', 'plain', '--bead', 'upcozm-urg0001']);
    assert(r.status === 0 && !('urgent' in readPacket(folder('plain'))), 'a packet made without --urgent has no urgent field (AC-1)', r.out + r.err);

    // R-8: from a linked worktree the packet lands in the main checkout's folder
    const wt = join(tmp, 'wt-login2');
    gitc(fx.root, 'worktree', 'add', '-q', '-b', 'hotfix/login2', wt, 'main');
    recordPersonPrompt('lead-b', 'urgent again', new Date(), env);
    r = kg(wt, 'mate-b', ['pr', 'new', 'login2', '--bead', 'upcozm-urg0001', '--urgent']);
    assert(r.status === 0 && existsSync(folder('login2')) && !existsSync(join(wt, '.knowledge-graph', 'state', 'pr', 'login2')), 'run in a linked worktree: the packet is in the main checkout (R-8, BR-6)', r.out + r.err);
    const st = kg(fx.root, 'lead-b', ['pr', 'list']);
    assert(/login2/.test(st.out), 'the lead lists it from the main checkout (BR-6)', st.out);
  } finally { fx.cleanup(); }
}

console.error('\n📋 Part C: kg pr review --person and the gate (T-3.1)');
{
  const g = await makeGoodPacketCopy({ prefix: 'kg-urgent-gd-' });
  try {
    const kg = (args: string[], sid = 'lead-c') => {
      const r = spawnSync(TSX, [CLI, ...args], { cwd: g.root, encoding: 'utf-8', env: { ...g.env, TMPDIR: marks, KG_SESSIONS_DIR: sessions, CLAUDE_CODE_SESSION_ID: sid } });
      return { status: r.status, out: r.stdout ?? '', err: r.stderr ?? '' };
    };
    const later = (min: number) => new Date(Date.now() + min * 60_000);
    assert(kg(['pr', 'gate']).status === 0, 'baseline: the good packet passes the gate');
    let r = kg(['pr', 'review', '--person']);
    assert(r.status === 2 && /not an urgent packet/.test(r.out + r.err), 'review --person on a packet that is not urgent is refused', r.out + r.err);
    const p0 = readPacket(g.dir);
    p0.urgent = { words: 'urgent: bulk export is broken', at: new Date().toISOString(), sha256: 'a'.repeat(64) };
    writePacket(g.dir, p0);
    r = kg(['pr', 'gate']);
    assert(r.status === 1 && /^U1 packet: .*one review before merge.*\| fix: .*kg change review --person/m.test(r.out) && r.out.trim().split('\n').length === 1, 'an urgent packet without a review: only U1 (R-4)', r.out + r.err);
    r = kg(['pr', 'review', '--person']);
    assert(r.status === 2 && /hand-over/.test(r.out + r.err) && !readPacket(g.dir).review, 'review before any hand-over export is refused (R-3)', r.out + r.err);
    r = kg(['pr', 'export', '--url', 'https://gitlab.example/g/p/-/merge_requests/9']);
    assert(r.status === 0 && readPacket(g.dir).handed_over.at !== '', 'a ready export works before the review (the gate there skips U1)', r.out + r.err);
    r = kg(['pr', 'review', '--person']);
    assert(r.status === 2 && /no prompt of the person after the hand-over/.test(r.out + r.err) && !readPacket(g.dir).review, 'no person prompt after the export: refused (E-4)', r.out + r.err);
    // pr-frictions R-6, E-1, E-2: a reply that is not a plain yes saves nothing
    const packetBytes = () => readFileSync(join(g.dir, 'packet.json'));
    let turn = 0;
    const refused = (name: string, words: string[], shown: string) => {
      for (const w of words) recordPersonPrompt('lead-c', w, later(++turn / 100), env);
      const before = packetBytes();
      const x = kg(['pr', 'review', '--person']);
      const line = `the person's newest message after the hand-over is not a plain yes: "${shown}" | fix: after a no or a wish for changes, change the work and run kg change export again; after an unclear answer, ask the person for a plain "ok", then run kg change review --person`;
      assert(x.status === 2 && (x.out + x.err).includes(line) && packetBytes().equals(before), `${name}: refused with their words, packet.json unchanged`, `${x.status} ${x.out}${x.err}`);
      const gate = kg(['pr', 'gate']);
      assert(gate.status === 1 && /^U1 packet: /m.test(gate.out), `${name}: the gate still gives U1`, gate.out + gate.err);
    };
    for (const w of ['no, fix the total first', 'fix the total first', 'ok?', 'looks fine', 'merge it']) refused(`R-6: "${w}"`, [w], w);
    refused('R-6, E-1: an older "ok" does not count', ['ok', 'wait, what about the total?'], 'wait, what about the total?');
    const long = 'no, please do not merge this yet\n\nthe total on the invoice   screen is still wrong\nand the date is too';
    refused('R-6, E-2: several lines, more than 80 characters', [long], long.replace(/\s+/g, ' ').slice(0, 80));
    recordPersonPrompt('lead-c', 'ok, merge it', later(1), env);
    r = kg(['pr', 'review', '--person'], 'stranger');
    assert(r.status === 2 && !readPacket(g.dir).review, 'another session cannot record the review (E-3)', r.out + r.err);
    r = kg(['pr', 'review', '--person']);
    const rv = readPacket(g.dir).review;
    assert(r.status === 0 && rv?.words === 'ok, merge it' && rv.packet_hash === readPacket(g.dir).handed_over.packet_hash && rv.diff_hash === readPacket(g.dir).handed_over.diff_hash, 'the review stores the words and binds the packet and diff hashes (R-3)', r.out + r.err);
    r = kg(['pr', 'gate']);
    assert(r.status === 0 && r.out.trim() === '', 'after the review the gate passes (R-4)', r.out + r.err);
    // the packet changes after the review
    writeFileSync(join(g.dir, 'OUTPUT.md'), `${readFileSync(join(g.dir, 'OUTPUT.md'), 'utf-8')}\nOne more line.\n`);
    r = kg(['pr', 'gate']);
    assert(r.status === 1 && /^U2 packet: .*\| fix: /m.test(r.out), 'a packet file changed after the review: U2 (E-5)', r.out + r.err);
    r = kg(['pr', 'review', '--person']);
    assert(r.status === 2 && /changed since the hand-over/.test(r.out + r.err), 'review of a changed packet is refused until it is exported again', r.out + r.err);
    r = kg(['pr', 'export', '--url', 'https://gitlab.example/g/p/-/merge_requests/9']);
    recordPersonPrompt('lead-c', 'looks fine, go', later(2), env);
    r = kg(['pr', 'review', '--person']);
    assert(r.status === 0 && readPacket(g.dir).review?.words === 'looks fine, go' && kg(['pr', 'gate']).status === 0, 'export again, a new person prompt, a new review: the gate passes (E-5)', r.out + r.err);
    recordPersonPrompt('lead-c', 'ok', later(3), env);
    r = kg(['pr', 'review', '--person']);
    assert(r.status === 0 && readPacket(g.dir).review?.words === 'ok' && kg(['pr', 'gate']).status === 0, 'R-7: the plain "ok" is saved and the gate passes', r.out + r.err);
  } finally { g.cleanup(); }
}

console.error('\n📋 Part D: urgent commits freely, passes the same lint, shows its line (T-4.1)');
{
  const g = await makeGoodPacketCopy({ prefix: 'kg-urgent-gd-' });
  try {
    const userFile = join(g.home, '.knowledge-graph', 'knowledge.json');
    const decide = (command: string) => hookDecision({ command, cwd: g.root, sessionId: '' }, { userFile, env: {} });
    // the flow is required here: kg init recorded the work skill
    writeFileSync(join(g.kgDir, 'installed.json'), JSON.stringify({ artifacts: { '.claude/skills/kg-work/SKILL.md': 'abc123abc123' } }));
    const p = readPacket(g.dir);
    p.urgent = { words: 'urgent: bulk export is broken', at: new Date().toISOString(), sha256: 'a'.repeat(64) };
    writePacket(g.dir, p);
    mkdirSync(join(g.root, 'lib'), { recursive: true });
    writeFileSync(join(g.root, 'lib', 'urgent_fix.dart'), 'void fix() {}\n');
    git(g.root, 'add', 'lib/urgent_fix.dart');
    let r = await decide('git commit -m fix');
    assert(r.code === 0 && r.lines.length === 0, 'a code commit on an urgent packet with filled Epic, output contract and task file passes, with no review recorded (R-5, AC-2)', r.lines.join('\n'));
    const lint = await runLint({ root: g.root, complete: true, sessionId: '', userFile, env: {} });
    assert(lint.exitCode === 0 && lint.violations.length === 0, 'the same lint passes the urgent packet (R-5, BR-2)', lint.lines.join('\n'));
    // nothing is dropped: an unfilled file still blocks the commit, as on any packet
    const out = readFileSync(join(g.dir, 'OUTPUT.md'), 'utf-8');
    writeFileSync(join(g.dir, 'OUTPUT.md'), '# Output\n## Expected Behavior\n');
    r = await decide('git commit -m fix');
    assert(r.code === 2 && /fill the Epic, output contract and task file first/.test(r.lines.join('\n')), 'an urgent packet with an unfilled output contract is still blocked (BR-2)', r.lines.join('\n'));
    writeFileSync(join(g.dir, 'OUTPUT.md'), out);

    const cli = (args: string[]) => { const x = spawnSync(TSX, [CLI, ...args], { cwd: g.root, encoding: 'utf-8', env: g.env }); return { status: x.status, out: x.stdout ?? '' }; };
    const LINE = 'urgent: one review before merge';
    assert(cli(['pr', 'status']).out.includes(LINE), '`kg pr status` shows the urgent line (R-6, AC-5)', cli(['pr', 'status']).out);
    const pb = await primeBlock(g.root, { userFile, env: {} });
    assert(pb.lines.some(l => l.includes(LINE)), '`kg prime` shows the urgent line (R-6, AC-5)', pb.lines.join('\n'));
    const q = readPacket(g.dir); delete q.urgent; writePacket(g.dir, q);
    assert(!cli(['pr', 'status']).out.includes(LINE) && !(await primeBlock(g.root, { userFile, env: {} })).lines.some(l => l.includes(LINE)), 'a packet that is not urgent shows no such line');
  } finally { g.cleanup(); }
}

rmSync(tmp, { recursive: true, force: true });
console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
