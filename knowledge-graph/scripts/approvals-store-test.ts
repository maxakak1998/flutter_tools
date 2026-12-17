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
import { listApprovals, readApproval, approvalsDir, answerApproval } from '../src/approvals/store.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const fx = makePrProject({ prefix: 'kg-approvals-store-' });
// a short path: tsx puts a unix socket under TMPDIR, and a socket path has a length limit
const marks = mkdtempSync('/tmp/kgm-');
const sessions = join(fx.repo.tmp, 'sessions');
mkdirSync(sessions, { recursive: true });
const env: NodeJS.ProcessEnv = { ...fx.env, TMPDIR: marks, KG_SESSIONS_DIR: sessions, CLAUDE_CODE_SESSION_ID: 'sess-A' };
const dir = approvalsDir(fx.kgDir);
const KGENV = { TMPDIR: marks } as NodeJS.ProcessEnv;

function kg(args: string[], extra: NodeJS.ProcessEnv = {}): { status: number | null; out: string; errOut: string } {
  const r = spawnSync(TSX, [CLI, ...args], { cwd: fx.root, env: { ...env, ...extra }, encoding: 'utf-8' });
  return { status: r.status, out: r.stdout ?? '', errOut: r.stderr ?? '' };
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
  const done = new Promise<{ code: number | null; out: string; ms: number }>(res => c.on('close', code => res({ code, out, ms: Date.now() - t0 })));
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
  const m1 = /^asked ([0-9a-f]{8}): release for dev:1{40} \| next: start kg change wait \1 as a background command, then end the turn$/m.exec(r.out);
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
  assert(readApproval(fx.kgDir, id2)?.status === 'pending' && readApproval(fx.kgDir, idOther)?.status === 'pending', 'another subject leaves the first alone');
  r = kg(['change', 'ask', 'release']);
  assert(r.status === 2 && /--subject/.test(text(r)), 'release without --subject is a usage error', text(r));
  r = kg(['change', 'wait', id1]);
  assert(r.status === 1 && r.out.includes(`stale ${id1}: replaced by ${id2}`), 'E-4: wait on the stale one prints stale and replaced by, exit 1', text(r));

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
  assert(r.status === 1 && text(r).includes(`no message of the person after the ask names ${id} with approve`) && text(r).includes('fix: show the person the question'), 'no person record after the ask: refused', text(r));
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
