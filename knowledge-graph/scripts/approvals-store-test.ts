#!/usr/bin/env npx tsx
/**
 * Approval records and `kg change ask|wait|approve|reject` (board-approvals R-2 to R-5; E-4 to E-7): a temp project,
 * fake HOME, fake person prompt records, real child processes for the race and the wait. No daemon.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'fs';
import { join } from 'path';
import { spawn, spawnSync } from 'child_process';
import { TSX, CLI, makePrProject, writeBead } from './fixtures/pr-fixture.js';
import { recordPersonPrompt } from '../src/pr/person-prompt.js';
import { listApprovals, readApproval, approvalsDir, answerApproval, createApproval } from '../src/approvals/store.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const fx = makePrProject({ prefix: 'kg-approvals-store-', shared: { approvals: { epic: 'owner', output: 'owner', handover: 'owner', release: 'owner' } } });
// a short path: tsx puts a unix socket under TMPDIR, and a socket path has a length limit
const marks = mkdtempSync('/tmp/kgm-');
const sessions = join(fx.repo.tmp, 'sessions');
mkdirSync(sessions, { recursive: true });
const env: NodeJS.ProcessEnv = { ...fx.env, TMPDIR: marks, KG_SESSIONS_DIR: sessions, CLAUDE_CODE_SESSION_ID: 'sess-A' };
const dir = approvalsDir(fx.kgDir);
const KGENV = { TMPDIR: marks } as NodeJS.ProcessEnv;

// The test's own hang guard: `kg change wait` has no timer by design (src/approvals/wait.ts), so a wait that never ends
// would hold this file forever. A correct run ends every child in a few seconds and never nears it; a stopped child fails its check by name.
const DEADLINE_MS = 30000;
const deadlineLine = (ms: number): string => `deadline ${ms} ms reached\n`;
function kg(args: string[], extra: NodeJS.ProcessEnv = {}, deadlineMs = DEADLINE_MS): { status: number | null; out: string; errOut: string; errCode?: string } {
  const r = spawnSync(TSX, [CLI, ...args], { cwd: fx.root, env: { ...env, ...extra }, encoding: 'utf-8', timeout: deadlineMs });
  const errCode = (r.error as NodeJS.ErrnoException | undefined)?.code;
  return { status: r.status, out: r.stdout ?? '', errOut: (errCode === 'ETIMEDOUT' ? deadlineLine(deadlineMs) : '') + (r.stderr ?? ''), errCode };
}
let n = 0;
/** A fresh pending release question; returns its id. */
function ask(): string {
  const r = kg(['change', 'ask', 'release', '--subject', `dev:${String(++n).padStart(40, 'a')}`]);
  const m = /^asked ([0-9a-f]{8}): /.exec(r.out);
  if (!m) throw new Error(`ask failed: ${r.out}${r.errOut}`);
  return m[1];
}
const say = (session: string, words: string, offset = 5000): void => recordPersonPrompt(session, words, new Date(Date.now() + offset), KGENV);
const text = (r: { out: string; errOut: string }): string => r.out + r.errOut;

/** A `kg change wait <id>` child process: resolves with its exit code and output. */
function startWait(id: string): { done: Promise<{ code: number | null; out: string; ms: number }>; kill: (s: NodeJS.Signals) => void } {
  const t0 = Date.now();
  const c = spawn(TSX, [CLI, 'change', 'wait', id], { cwd: fx.root, env });
  let out = '';
  c.stdout.on('data', d => { out += d; });
  c.stderr.on('data', d => { out += d; });
  const timer = setTimeout(() => { out = deadlineLine(DEADLINE_MS) + out; c.kill('SIGTERM'); }, DEADLINE_MS);
  const done = new Promise<{ code: number | null; out: string; ms: number }>(res => c.on('close', code => { clearTimeout(timer); res({ code, out, ms: Date.now() - t0 }); }));
  return { done, kill: s => c.kill(s) };
}
const markers = (id: string): string[] => (existsSync(dir) ? readdirSync(dir).filter(f => f.startsWith(`${id}.wait-`)) : []);
async function until(cond: () => boolean, ms = 20000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (cond()) return true; await new Promise(r => setTimeout(r, 50)); }
  return cond();
}

try {
  console.error('\n📋 R-2, R-3: ask writes one record per question and marks the older ones stale (E-4)');
  let r = kg(['change', 'ask', 'release', '--subject', 'dev:1111111111111111111111111111111111111111']);
  const m1 = /^asked ([0-9a-f]{8}): release for dev:1{40} \| next: start kg change wait \1 as a background command, end your message with the line "Approve release \1\?", then end the turn \| accepted replies: /m.exec(r.out);
  assert(r.status === 0 && !!m1, 'ask prints the id and the next step', text(r));
  const id1 = m1?.[1] ?? '';
  const rec1 = readApproval(fx.kgDir, id1);
  assert(rec1?.status === 'pending' && rec1.kind === 'release' && rec1.asked_by === 'sess-A' && rec1.schema === 'kg-approval/1' && /^sha256:[0-9a-f]{64}$/.test(rec1.subject.hash), 'the record: pending, kind, asked_by, schema, subject hash', JSON.stringify(rec1));
  r = kg(['change', 'ask', 'release', '--subject', 'dev:1111111111111111111111111111111111111111']);
  const id2 = /^asked ([0-9a-f]{8}):/.exec(r.out)?.[1] ?? '';
  assert(readApproval(fx.kgDir, id1)?.status === 'stale' && readApproval(fx.kgDir, id1)?.replaced_by === id2, 'the first record is stale with replaced_by = the second id');
  assert(readApproval(fx.kgDir, id2)?.status === 'pending', 'the second stays pending');
  r = kg(['change', 'ask', 'release', '--subject', 'dev:2222222222222222222222222222222222222222']);
  const idOther = /^asked ([0-9a-f]{8}):/.exec(r.out)?.[1] ?? '';
  assert(readApproval(fx.kgDir, id2)?.status === 'stale' && readApproval(fx.kgDir, id2)?.replaced_by === idOther && readApproval(fx.kgDir, idOther)?.status === 'pending', 'R-1: another commit of the same channel turns the pending one stale, replaced_by the new id');
  r = kg(['change', 'ask', 'release']);
  assert(r.status === 2 && /--subject/.test(text(r)), 'release without --subject is a usage error', text(r));
  r = kg(['change', 'wait', id1]);
  assert(r.status === 1 && r.out.includes(`stale ${id1}: replaced by ${id2}`), 'E-4: wait on the stale one prints stale and replaced by, exit 1', text(r));

  console.error('\n📋 release supersede by channel (R-1 to R-4, E-1, E-2, E-7)');
  {
    const askWork = (point: string, subject: string, extra: string[] = []): string => {
      const x = kg(['change', 'ask', point, ...(point === 'release' ? ['--subject', subject] : []), ...extra]);
      const m = /^asked ([0-9a-f]{8}):/.exec(x.out);
      if (!m) throw new Error(`ask failed: ${x.out}${x.errOut}`);
      return m[1];
    };
    const st = (i: string): string => readApproval(fx.kgDir, i)?.status ?? 'missing';
    const rb = (i: string): string => readApproval(fx.kgDir, i)?.replaced_by ?? 'missing';
    const A = 'dev:' + 'a'.repeat(40), B = 'dev:' + 'b'.repeat(40), C = 'dev:' + 'c'.repeat(40), D = 'dev:' + 'd'.repeat(40);
    // R-2: answered records of another commit are kept
    const apr = askWork('release', A);
    answerApproval(fx.kgDir, apr, { status: 'approved', via: 'terminal' });
    const rej = askWork('release', B);
    answerApproval(fx.kgDir, rej, { status: 'rejected', via: 'board', reason: 'no' });
    // E-1, R-4: another channel, and other points
    const live = askWork('release', 'live:' + 'a'.repeat(40));
    writeBead(fx.kgDir, 'knowle-ep9', 'Other', 'Body of another epic.');
    const epic = askWork('epic', '', ['--bead', 'knowle-ep9']);
    // E-2: a no-colon work
    const nocolon = askWork('release', 'test');
    const pend = askWork('release', C);
    const nid = askWork('release', D);
    assert(st(pend) === 'stale' && rb(pend) === nid, 'R-1: the pending dev record of another commit is stale with replaced_by the new id', `${st(pend)} ${rb(pend)}`);
    assert(st(apr) === 'approved' && rb(apr) === '' && st(rej) === 'rejected' && rb(rej) === '', 'R-2: approved and rejected records of another commit keep status and an empty replaced_by');
    assert(st(live) === 'pending', 'E-1/R-4: a pending live: record stays pending after a dev: ask', st(live));
    assert(st(epic) === 'pending', 'R-4: an epic record is not touched by a release ask', st(epic));
    assert(st(nocolon) === 'pending', 'R-4: a record with no colon in its work is not touched', st(nocolon));
    const nc2 = askWork('release', 'test:abc');
    assert(st(nocolon) === 'pending' && st(nc2) === 'pending', 'E-2: a "test" record stays pending after a "test:abc" ask');
    const nc3 = askWork('release', 'test');
    assert(st(nocolon) === 'stale' && rb(nocolon) === nc3, 'R-3/R-4: a no-colon work replaces only the same work', `${st(nocolon)} ${rb(nocolon)}`);
    const dev2 = askWork('release', 'dev2:' + 'a'.repeat(40));
    askWork('release', 'dev:' + 'e'.repeat(40));
    assert(st(dev2) === 'pending', 'E-1: a channel named dev2 is not matched by dev:', st(dev2));
    const same = askWork('release', 'dev:' + 'f'.repeat(40));
    answerApproval(fx.kgDir, same, { status: 'approved', via: 'terminal' });
    const again = askWork('release', 'dev:' + 'f'.repeat(40));
    assert(st(same) === 'stale' && rb(same) === again, 'R-3: the same point and work turns stale whatever its status', `${st(same)} ${rb(same)}`);
    // E-7: an already stale record is not rewritten
    const first = askWork('release', 'dev:' + '1'.repeat(40));
    const second = askWork('release', 'dev:' + '2'.repeat(40));
    askWork('release', 'dev:' + '3'.repeat(40));
    assert(st(first) === 'stale' && rb(first) === second, 'E-7: an already stale record keeps its first replaced_by', rb(first));
    // wait and the Stop reminder
    r = kg(['change', 'wait', pend]);
    assert(r.status === 1 && r.out.includes(`stale ${pend}: replaced by ${nid}`), 'R-1: wait on the superseded record prints stale and exits 1', text(r));
    const { stopAnswer } = await import('../src/approvals/hooks.js');
    // a folder of its own, so the reminder's cap of 3 records cannot hide the old one
    const own = mkdtempSync(join(marks, 'own-'));
    const oldOne = createApproval(own, { kind: 'release', work: 'dev:old', subject: { hash: 'sha256:1' }, askedBy: 'sess-S' });
    const newOne = createApproval(own, { kind: 'release', work: 'dev:new', subject: { hash: 'sha256:2' }, askedBy: 'sess-S' });
    const ans = stopAnswer(own, 'sess-S', {}, () => false) ?? '';
    assert(ans.includes(newOne.id) && !ans.includes(oldOne.id), 'R-1: the Stop reminder names the newest request and no longer the superseded one');
    const cli = (await import('fs')).readFileSync(new URL('../docs/cli.md', import.meta.url).pathname, 'utf-8');
    const row = cli.split('\n').find(l => l.startsWith('| `change ask')) ?? '';
    assert(/same channel/.test(row) && /pending release/.test(row), 'R-9: the docs/cli.md change ask row names the channel rule');
  }

  console.error('\n📋 R-3: an epic subject is the bead text and its key');
  writeBead(fx.kgDir, 'knowle-ep1', 'Add export', 'Users can export invoices.');
  r = kg(['change', 'ask', 'epic', '--bead', 'knowle-ep1']);
  const idE = /^asked ([0-9a-f]{8}): epic for knowle-ep1 /.exec(r.out)?.[1] ?? '';
  const recE = readApproval(fx.kgDir, idE);
  assert(!!idE && recE?.bead === 'knowle-ep1' && /^[0-9a-f]{64}$/.test(recE.subject.hash.replace('sha256:', '')) && (recE.subject.text ?? '').includes('Users can export invoices.'), 'epic record holds the Epic text and a hash', text(r));
  const first = recE?.subject.hash;
  writeBead(fx.kgDir, 'knowle-ep1', 'Add export', 'Users can export invoices, now as CSV.');
  r = kg(['change', 'ask', 'epic', '--bead', 'knowle-ep1']);
  const idE2 = /^asked ([0-9a-f]{8}):/.exec(r.out)?.[1] ?? '';
  assert(readApproval(fx.kgDir, idE2)?.subject.hash !== first && readApproval(fx.kgDir, idE)?.status === 'stale', 'a changed Epic gives another hash and stales the old record');

  console.error('\n📋 R-4: wait (E-5)');
  const idW = ask();
  let w = startWait(idW);
  assert(await until(() => markers(idW).length === 1), 'a marker <id>.wait-<pid> exists while waiting');
  const pid = Number(markers(idW)[0].split('wait-')[1]);
  assert(Number.isInteger(pid) && pid > 0, 'the marker name holds a process id');
  const tAns = Date.now();
  assert(answerApproval(fx.kgDir, idW, { status: 'approved', via: 'terminal' }).ok, 'setup: answer the record from another process');
  let res = await w.done;
  assert(res.code === 0 && res.out.includes(`approved ${idW} (terminal)`), 'approved: prints approved <id> (terminal), exit 0', res.out);
  assert(Date.now() - tAns < 2000 + 1000, 'it ends within 2 seconds of the answer (plus process teardown)', `${Date.now() - tAns} ms`);
  assert(markers(idW).length === 0, 'the marker is gone after the end');

  const idR = ask();
  w = startWait(idR);
  await until(() => markers(idR).length === 1);
  answerApproval(fx.kgDir, idR, { status: 'rejected', via: 'board', reason: 'split it' });
  res = await w.done;
  assert(res.code === 1 && res.out.includes(`rejected ${idR}: split it`), 'rejected: prints the reason, exit 1', res.out);

  r = kg(['change', 'wait', idW]);
  assert(r.status === 0 && r.out.includes(`approved ${idW}`), 'an already approved record ends the wait at once');
  r = kg(['change', 'wait', 'deadbeef']);
  assert(r.status === 2 && text(r).includes('no approval deadbeef') && text(r).includes('fix: kg change ask <point>'), 'unknown id: exit 2 with the fix', text(r));

  const idD = ask();
  w = startWait(idD);
  await until(() => markers(idD).length === 1);
  rmSync(join(dir, `${idD}.json`));
  res = await w.done;
  assert(res.code === 2 && res.out.includes(`no approval ${idD}`), 'the record deleted while waiting: exit 2', res.out);
  assert(markers(idD).length === 0, 'and the marker is gone');

  const idT = ask();
  w = startWait(idT);
  await until(() => markers(idT).length === 1);
  w.kill('SIGTERM');
  await w.done;
  assert(markers(idT).length === 0, 'SIGTERM removes the marker');
  assert(readApproval(fx.kgDir, idT)?.status === 'pending', 'and leaves the record pending');

  // R-4 (test-faults): a wait on a pending record nobody answers is the one hang correct code produces on purpose, so the deadline is exercised on every run
  const idH = ask();
  r = kg(['change', 'wait', idH], {}, 3000);
  assert(r.errCode === 'ETIMEDOUT' && r.errOut.startsWith('deadline 3000 ms reached\n'), 'a wait nobody answers is stopped at the 3000 ms deadline and says so first', `${r.errCode} ${text(r)}`);
  assert(markers(idH).length === 0 && readApproval(fx.kgDir, idH)?.status === 'pending', 'and the stopped wait leaves no marker and the record pending', markers(idH).join(','));

  console.error('\n📋 R-2: two answers race, one wins (E-6)');
  const idX = ask();
  const run = (status: string, via: string) => new Promise<string>(res2 => {
    const p = spawn(TSX, [new URL('./fixtures/approval-answer.ts', import.meta.url).pathname, fx.kgDir, idX, status, via], { env });
    let o = '';
    p.stdout.on('data', d => { o += d; });
    p.on('close', () => res2(o.trim()));
  });
  const [a, b] = await Promise.all([run('approved', 'board'), run('rejected', 'terminal')]);
  const winners = [a, b].filter(x => x === 'ok');
  assert(winners.length === 1, 'exactly one process wins', `${a} | ${b}`);
  const loser = [a, b].find(x => x !== 'ok') ?? '';
  const final = readApproval(fx.kgDir, idX);
  assert(/^already answered: (approved|rejected) via (board|terminal)$/.test(loser) && loser.includes(`${final?.status} via ${final?.via}`), 'the other prints already answered and names the winner', `${loser} / ${JSON.stringify(final)}`);
  assert(!existsSync(join(dir, `${idX}.lock`)), 'no lock file stays behind');
  assert(listApprovals(fx.kgDir).every(x => x.schema === 'kg-approval/1'), 'every record reads back');

  console.error('\n📋 R-5: terminal answers need the owner\'s words (E-7)');
  let id = ask();
  r = kg(['change', 'approve', id]);
  assert(r.status === 1 && text(r).includes(`approve: the person wrote nothing after the ask of ${id}`) && text(r).includes('fix: show the person the question'), 'no person record after the ask: refused', text(r));
  assert(readApproval(fx.kgDir, id)?.status === 'pending', 'and the record is unchanged');
  say('sess-A', 'fix the typo');
  assert(kg(['change', 'approve', id]).status === 1, '"fix the typo" does not name the id: refused');
  say('sess-A', `approve ${id}?`);
  assert(kg(['change', 'approve', id]).status === 1, 'a question is refused');
  say('sess-A', `reject ${id}`);
  assert(kg(['change', 'approve', id]).status === 1 && readApproval(fx.kgDir, id)?.status === 'pending', '"reject <id>" refuses approve');
  say('sess-A', `don't approve ${id} yet`);
  assert(kg(['change', 'approve', id]).status === 1, '"don\'t approve <id> yet" refuses approve');
  r = kg(['change', 'reject', id, '--reason', 'no']);
  assert(r.status === 1, 'and refuses reject too (it holds an approve word)', text(r));
  say('sess-A', `reject ${id}`);
  r = kg(['change', 'reject', id]);
  assert(r.status === 2 && /--reason/.test(text(r)), 'reject needs --reason', text(r));
  r = kg(['change', 'reject', id, '--reason', 'x'.repeat(501)]);
  assert(r.status === 2, 'a reason over 500 characters is refused', text(r));
  r = kg(['change', 'reject', id, '--reason', 'too big']);
  assert(r.status === 0 && readApproval(fx.kgDir, id)?.status === 'rejected' && readApproval(fx.kgDir, id)?.reason === 'too big' && readApproval(fx.kgDir, id)?.via === 'terminal', '"reject <id>" accepts reject with a reason', text(r));
  r = kg(['change', 'approve', id]);
  assert(r.status === 1 && text(r).includes('already answered: rejected via terminal'), 'a second answer says already answered', text(r));

  id = ask();
  say('sess-A', `ok ${id}`);
  r = kg(['change', 'approve', id]);
  const ok = readApproval(fx.kgDir, id);
  assert(r.status === 0 && r.out.includes(`approved ${id} (terminal)`) && ok?.status === 'approved' && ok.words === `ok ${id}` && /^[0-9a-f]{64}$/.test(ok.prompt_sha256 ?? ''), '"ok <id>" approves via terminal and keeps the words', text(r));

  id = ask();
  say('sess-B', `approve ${id}`);
  assert(kg(['change', 'approve', id]).status === 1, 'a prompt of another root session does not count');
  r = kg(['change', 'approve', id], { CLAUDE_CODE_SESSION_ID: 'sess-B' });
  assert(r.status === 0 && readApproval(fx.kgDir, id)?.status === 'approved', 'asked in A, owner words in B, run in B: accepted');

  id = ask();
  say('sess-A', `duyệt ${id}`);
  assert(kg(['change', 'approve', id]).status === 0, '"duyệt <id>" approves');
  id = ask();
  say('sess-A', `${id} không`);
  assert(kg(['change', 'approve', id]).status === 1, '"<id> không" refuses approve');
} finally {
  fx.cleanup();
  rmSync(marks, { recursive: true, force: true });
}
console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
