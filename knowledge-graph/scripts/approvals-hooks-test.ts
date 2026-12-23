#!/usr/bin/env npx tsx
/**
 * What the hooks say about approval questions (board-approvals R-9, R-10, R-11; E-12, E-13, E-14): `kg prime`'s Approvals
 * line, the Stop hook `kg goal stop` with live and dead wait markers, and the repository files that register them.
 * A copy of the good packet fixture, fake person-free records, child processes for the pids; no daemon.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import { spawnSync } from 'child_process';
import { TSX, CLI, makeGoodPacketCopy } from './fixtures/pr-fixture.js';
import { createApproval, answerApproval, approvalsDir } from '../src/approvals/store.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; } else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const marks = mkdtempSync('/tmp/kgm-');
const sessions = join(marks, 'sessions');
mkdirSync(sessions, { recursive: true });
const REPO = new URL('..', import.meta.url).pathname;

const g = await makeGoodPacketCopy({ prefix: 'kg-approvals-hooks-' });
try {
  const env: NodeJS.ProcessEnv = { ...g.env, TMPDIR: marks, KG_SESSIONS_DIR: sessions };
  const run = (args: string[], input: object) => {
    const r = spawnSync(TSX, [CLI, ...args], { cwd: g.root, encoding: 'utf-8', env, input: JSON.stringify(input) });
    return { status: r.status, out: r.stdout ?? '', err: r.stderr ?? '' };
  };
  const prime = (): string => {
    const r = run(['prime'], { session_id: 'P1', source: 'startup' });
    const json = r.out.trim().split('\n').filter(l => l.startsWith('{')).pop() ?? '{}';
    return (JSON.parse(json).hookSpecificOutput?.additionalContext ?? '') as string;
  };
  const stop = (session: string, extra: object = {}) => run(['goal', 'stop'], { session_id: session, ...extra });
  const hoursAgo = (h: number): Date => new Date(Date.now() - h * 3600 * 1000);
  const dir = approvalsDir(g.kgDir);
  const mk = (kind: 'epic' | 'handover', by: string, at: Date) => createApproval(g.kgDir, { kind, work: kind === 'epic' ? g.beadRef : g.id, subject: { hash: `sha256:${kind}` }, bead: g.beadRef, packet: g.id, askedBy: by }, at);
  const dead = (): number => { const r = spawnSync(process.execPath, ['-e', '0']); return (r as unknown as { pid: number }).pid; };

  console.error('\n📋 E-12: the Approvals line of the start block');
  assert(!prime().includes('Approvals:'), 'no records: no Approvals line');
  const e = mk('epic', 'sess-x', hoursAgo(3));
  const h = mk('handover', 'sess-x', hoursAgo(3));
  answerApproval(g.kgDir, h.id, { status: 'approved', via: 'board' }, hoursAgo(2));
  const text = prime();
  assert(text.includes(`Approvals: handover ${h.id} approved (board, 2h ago); epic ${e.id} pending, no wait, question "Approve epic ${e.id}?" | fix: kg change wait ${e.id}`), 'a handover answered 2 hours ago and a pending epic with no wait: one line with the fix', text);
  writeFileSync(join(dir, `${e.id}.wait-${process.pid}`), '1\n');
  assert(prime().includes(`epic ${e.id} pending, waiting`) && !prime().includes('| fix: kg change wait'), 'a live wait marker: "waiting", no fix');
  rmSync(join(dir, `${e.id}.wait-${process.pid}`));
  const e2 = mk('epic', 'sess-x', new Date());
  const t2 = prime();
  assert(!t2.includes(e.id) && t2.includes(`epic ${e2.id} pending`), 'a newer ask of the point replaces the old one in the line (the old record is stale)', t2);

  console.error('\n📋 E-13: the Stop hook');
  let r = stop('sess-x');
  let ans = r.out.trim() ? JSON.parse(r.out.trim()) : null;
  assert(r.status === 0 && ans?.decision === 'block' && ans.reason.startsWith('<kg hook="stop">') && ans.reason.includes(`Approval: epic ${e2.id} is pending and no wait runs | fix: start kg change wait ${e2.id} as a background command, then end the turn`), 'own pending record, no marker: block with the reminder', r.out + r.err);
  assert(!ans.reason.includes(h.id), 'an answered record is not reminded');
  const alive = join(dir, `${e2.id}.wait-${process.pid}`);
  writeFileSync(alive, '1\n');
  r = stop('sess-x');
  assert(r.status === 0 && r.out.trim() === '', 'a marker of a live process: silent', r.out + r.err);
  rmSync(alive);
  writeFileSync(join(dir, `${e2.id}.wait-${dead()}`), '1\n');
  r = stop('sess-x');
  assert(r.status === 0 && r.out.includes('is pending and no wait runs'), 'a marker of a dead process: the reminder', r.out + r.err);
  r = stop('sess-x', { stop_hook_active: true });
  assert(r.status === 0 && r.out.trim() === '', 'stop_hook_active true: silent', r.out + r.err);
  r = stop('sess-other');
  assert(r.status === 0 && r.out.trim() === '', 'a pending record of another root session: silent', r.out + r.err);
  rmSync(dir, { recursive: true });
  writeFileSync(dir, 'not a folder');
  r = stop('sess-x');
  assert(r.status === 0 && r.out.trim() === '', 'an unreadable approvals folder: silent, exit 0', r.out + r.err);
  rmSync(dir);
  // four channels: a newer ask of one channel now makes the older pending ones of it stale, so one channel would list only one
  const many = [1, 2, 3, 4].map(i => createApproval(g.kgDir, { kind: 'release', work: `ch${i}:${i}`, subject: { hash: `sha256:${i}` }, askedBy: 'sess-y' }));
  r = stop('sess-y');
  assert((JSON.parse(r.out.trim()).reason as string).split('\n').filter(l => l.startsWith('Approval:') || l.startsWith('  ')).length === 3 && many.length === 4, 'at most 3 records are listed');

  console.error('\n📋 E-14: this repository registers the hook and the spec exists');
  const settings = JSON.parse(readFileSync(join(REPO, '.claude', 'settings.json'), 'utf-8'));
  const stops: string[] = (settings.hooks?.Stop ?? []).flatMap((s: { hooks: { command: string }[] }) => s.hooks.map(x => x.command));
  assert(stops.some(c => c.endsWith('kg-run.sh goal stop')), '.claude/settings.json registers kg-run.sh goal stop under Stop', stops.join(' | '));
  assert(/add_hook "Stop" "" "kg goal stop"/.test(readFileSync(join(REPO, 'scripts', 'setup-hooks.sh'), 'utf-8')), 'scripts/setup-hooks.sh registers it');
  assert(existsSync(join(REPO, 'docs', 'superpowers', 'specs', '2026-12-17-board-approvals-design.md')), 'the design spec is in docs/superpowers/specs');
  assert(JSON.parse(readFileSync(join(REPO, '.knowledge-graph', 'settings.json'), 'utf-8')).pr.approvals.release === 'owner', 'this repository sets pr.approvals.release to owner');
} finally {
  g.cleanup();
  rmSync(marks, { recursive: true, force: true });
}
console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
