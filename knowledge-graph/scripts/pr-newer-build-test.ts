#!/usr/bin/env npx tsx
/**
 * A block of the installed kg is judged again by a newer build (Epic knowle-btlkh93, packet gate-bootstrap).
 * Calls only `hookDecision` and `closeParams` (and, for E-15, the built `dist/cli.js`), so the same file runs on the old code.
 *   Part A: the hook hand-off (E-1 to E-9, E-12, E-14, E-15).
 *   Part B: the close hand-off (E-10, E-12).
 * The fake candidate is a folder inside the scratch repository: `package.json` named knowledge-graph-mcp, a `dist/cli.js`
 * whose behaviour each case sets, and a stamp the test writes with the hash rule of the output contract (it does not import
 * the stamp module, so the cases fail on the old code for the rule they check, not on a missing import).
 * Needs `npm run build` for E-15.
 */
import { createHash } from 'crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'fs';
import { spawnSync } from 'child_process';
import { tmpdir } from 'os';
import { join, relative } from 'path';
import { makeGoodPacketCopy, withRefs, type GoodPacket } from './fixtures/pr-fixture.js';
import { gitc, commitAll } from './fixtures/pr-git.js';
import { hookDecision } from '../src/pr/gate.js';
import { closeParams } from '../src/close-gate.js';
import { diffHash } from '../src/pr/diff-hash.js';
import { readPacket, writePacket } from '../src/pr/packet-store.js';
import { hasRule } from './fixtures/rule-id.js';

const ROOT = new URL('..', import.meta.url).pathname;
let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const refused = async (p: Promise<unknown>): Promise<string> => { try { await p; return ''; } catch (e) { return (e as Error).message; } };
const c7 = (c: string): string => c.slice(0, 7);

// ---- the fake candidate ----------------------------------------------------------------------------------------------

/** The hash rule of the output contract: path, NUL, bytes, NUL for each file under dist/ except build-stamp.json, in sorted relative-path order. */
function distSha(dist: string): string {
  const files: string[] = [];
  const walk = (d: string): void => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else files.push(relative(dist, p).split('\\').join('/')); } };
  walk(dist);
  const h = createHash('sha256');
  for (const rel of files.filter(f => f !== 'build-stamp.json').sort()) { h.update(rel); h.update(Buffer.from([0])); h.update(readFileSync(join(dist, rel))); h.update(Buffer.from([0])); }
  return h.digest('hex');
}

type Behavior = 'pass' | 'block' | 'exit1' | 'exit3' | 'internal' | 'sleep' | 'signal';
const BEHAVIOR_JS: Record<Behavior, string> = {
  pass: "console.error('child-line: fine'); process.exit(0);",
  block: "console.error('kg-pr-gate: blocked'); console.error('S2 branch x: the newer build blocks it too | fix: do the thing'); process.exit(2);",
  exit1: "for (let i = 1; i <= 7; i++) console.log('newer-line-' + i); process.exit(1);",
  exit3: 'process.exit(3);',
  internal: "console.error('kg-pr-gate: not gated: internal error: boom'); process.exit(0);",
  sleep: 'setTimeout(() => process.exit(0), 5000);',
  signal: "process.kill(process.pid, 'SIGKILL');",
};

interface CandidateOptions {
  behavior?: Behavior;
  mark: string;
  /** Replace the stamp: `none` writes no stamp; an object overrides fields. */
  stamp?: 'none' | { commit?: string | null; inputs_clean?: boolean };
  /** Edit a dist file after the stamp was written. */
  tamper?: boolean;
  /** `package.json` name (default knowledge-graph-mcp); `noCli` leaves dist/cli.js out. */
  pkgName?: string;
  noCli?: boolean;
}

function writeCandidate(folder: string, o: CandidateOptions): string {
  const head = gitc(folder, 'rev-parse', 'HEAD');
  writeFileSync(join(folder, 'package.json'), JSON.stringify({ name: o.pkgName ?? 'knowledge-graph-mcp', version: '0.0.0' }));
  const dist = join(folder, 'dist');
  rmSync(dist, { recursive: true, force: true });
  mkdirSync(join(dist, 'util'), { recursive: true });
  writeFileSync(join(dist, 'util', 'a.js'), '// helper\n');
  if (!o.noCli) {
    writeFileSync(join(dist, 'cli.js'), `const fs = require('fs');
let stdin = '';
process.stdin.on('data', d => { stdin += d; });
process.stdin.on('end', () => {
  fs.writeFileSync(${JSON.stringify(o.mark)}, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd(), stdin, projectDir: process.env.CLAUDE_PROJECT_DIR ?? null, session: process.env.CLAUDE_CODE_SESSION_ID ?? null }));
  ${BEHAVIOR_JS[o.behavior ?? 'pass']}
});
`);
  }
  if (o.stamp !== 'none') {
    const s = o.stamp ?? {};
    const commit = s.commit === undefined ? head : s.commit;
    writeFileSync(join(dist, 'build-stamp.json'), JSON.stringify({ schema: 'kg-build-stamp/1', commit, inputs_clean: s.inputs_clean ?? true, dist_sha256: distSha(dist) }));
  }
  if (o.tamper) writeFileSync(join(dist, 'util', 'a.js'), '// edited after the stamp\n');
  return head;
}

/** A stand-in "installed kg" package folder: an install record, or a stamp, or nothing. */
type OwnSpec = { remote: string } | { local: string; dirty: boolean } | { stamp: string; clean: boolean } | 'none';
let ownCounter = 0;
function writeOwn(tmp: string, spec: OwnSpec): string {
  const dir = join(tmp, `own-${ownCounter++}`);
  mkdirSync(join(dir, 'dist'), { recursive: true });
  if (spec === 'none') return dir;
  if ('remote' in spec) writeFileSync(join(dir, '.install-source.json'), JSON.stringify({ form: 'remote', repo: 'https://example.invalid/kg.git', ref: 'main', kind: 'branch', commit: spec.remote }));
  else if ('local' in spec) writeFileSync(join(dir, '.install-source.json'), JSON.stringify({ form: 'local', folder: '/nowhere', commit: spec.local, dirty: spec.dirty }));
  else writeFileSync(join(dir, 'dist', 'build-stamp.json'), JSON.stringify({ schema: 'kg-build-stamp/1', commit: spec.stamp, inputs_clean: spec.clean, dist_sha256: '0'.repeat(64) }));
  return dir;
}

// ---- the blocked scenarios -------------------------------------------------------------------------------------------

type Kind = 'create' | 'ready' | 'push' | 'commit' | 'plain';
interface Scenario { g: GoodPacket; command: string; branch: string; installed: string; todo: string; restore(): void; mark: string }

/** A packet whose gate blocks `command`; the folder is left without a candidate (call writeCandidate last: it records HEAD). */
async function scenario(kind: Kind): Promise<Scenario> {
  const g = await makeGoodPacketCopy({ prefix: 'kg-newer-build-' });
  const installed = gitc(g.root, 'rev-parse', 'main');
  const todo = join(g.dir, 'TODO.md');
  const text = readFileSync(todo, 'utf-8');
  const restore = (): void => writeFileSync(todo, text);
  let command = 'gh pr create --title x';
  let branch = g.branch;
  gitc(g.root, 'push', '-q', '-u', 'origin', g.branch);
  if (kind === 'create') rmSync(todo);
  if (kind === 'ready') {
    gitc(g.root, 'remote', 'set-url', 'origin', 'https://github.com/acme/app.git');
    gitc(g.root, 'config', 'remote.origin.pushurl', g.repo.origin);
    const p = readPacket(g.dir); p.change.url = 'https://github.com/acme/app/pull/1'; writePacket(g.dir, p);
    rmSync(todo);
    command = 'gh pr ready 1';
  }
  if (kind === 'push') {
    const handed = diffHash(g.root, 'origin', 'main').hash;
    const p = readPacket(g.dir);
    p.handed_over = { at: '2026-12-09T05:00:00Z', diff_hash: handed, packet_hash: 'sha256:x', draft: false, ready: { at: '2026-12-09T05:00:00Z', diff_hash: handed, packet_hash: 'sha256:x' } };
    writePacket(g.dir, p);
    writeFileSync(join(g.root, 'lib', 'more.dart'), 'void more() {}\n'); commitAll(g.root, withRefs('more', g.beadRef));
    command = 'git push';
  }
  if (kind === 'commit') {
    writeFileSync(join(g.kgDir, 'installed.json'), JSON.stringify({ artifacts: { '.claude/skills/kg-work/SKILL.md': 'abc123abc123' } }));
    branch = 'feat/nopkt';
    gitc(g.root, 'checkout', '-q', '-b', branch, 'main');
    writeFileSync(join(g.root, 'notes.txt'), 'one\n'); gitc(g.root, 'add', 'notes.txt'); gitc(g.root, 'commit', '-q', '-m', 'notes');
    writeFileSync(join(g.root, 'lib', 'new.dart'), 'void a() {}\n'); gitc(g.root, 'add', 'lib/new.dart');
    command = 'git commit -m x';
  }
  return { g, command, branch, installed, todo, restore, mark: join(g.repo.tmp, 'child-mark.json') };
}

const depsOf = (s: Scenario, extra: Record<string, unknown> = {}): never =>
  ({ userFile: join(s.g.home, '.knowledge-graph', 'knowledge.json'), env: {}, ...extra }) as never;
const decide = (s: Scenario, extra: Record<string, unknown> = {}, command = s.command) =>
  hookDecision({ command, cwd: s.g.root, sessionId: '' }, depsOf(s, extra));
const activityEvents = (g: GoodPacket): Record<string, unknown>[] => {
  try { return readFileSync(join(g.kgDir, 'activity.log'), 'utf-8').split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch { return []; }
};
const newerRecords = (g: GoodPacket): { kind: string; reason: string; command: string }[] => readPacket(g.dir).gate_bypass.filter(b => b.kind === 'newer-build');
const marked = (s: Scenario): boolean => existsSync(s.mark);
const handOffLine = (head: string, installed: string, ids: string): string =>
  `kg-pr-gate: judged by the newer build ${c7(head)} (the installed kg ${c7(installed)} blocked with ${ids}); recorded in the packet and in .knowledge-graph/activity.log`;

async function partA(): Promise<void> {
  console.error('\n📋 Part A: the hook hand-off');

  // E-1 to E-3: the installed kg blocks, the newer build passes
  for (const [kind, ids, label] of [['ready', 'P1, E6', 'E-1: gh pr ready 1 blocked by a lint violation'], ['push', 'S3', 'E-2: git push blocked by S3'], ['commit', 'other', 'E-3: git commit blocked by the commit check']] as [Kind, string, string][]) {
    const s = await scenario(kind);
    try {
      const before = await decide(s);
      assert(before.code === 2, `${label}: the installed kg blocks (no candidate yet)`, before.lines.join('\n'));
      const head = writeCandidate(s.g.root, { mark: s.mark });
      const own = writeOwn(s.g.repo.tmp, { remote: s.installed });
      const r = await decide(s, { ownPackageDir: own });
      assert(r.code === 0, `${label}: a passing newer build lifts the block`, `${r.code} ${r.lines.join(' | ')}`);
      assert(r.lines.filter(l => l.startsWith('kg-pr-gate: judged by the newer build')).join() === handOffLine(head, s.installed, ids), `${label}: one hand-off line naming both commits and the ids`, r.lines.join('\n'));
      assert(r.lines.includes('child-line: fine'), `${label}: the child's own lines are kept`, r.lines.join('\n'));
      if (kind !== 'commit') {
        const rec = newerRecords(s.g);
        assert(rec.length === 1 && rec[0].reason === `judged by the newer build ${c7(head)}; the installed kg ${c7(s.installed)} blocked with ${ids}` && rec[0].command === s.command, `${label}: one newer-build record in the packet`, JSON.stringify(rec));
      }
      const ev = activityEvents(s.g).filter(e => e.event === 'pr_gate_newer_build');
      assert(ev.length === 1 && JSON.stringify(ev[0]).includes(c7(head)) && JSON.stringify(ev[0]).includes(c7(s.installed)) && JSON.stringify(ev[0]).includes(ids), `${label}: one pr_gate_newer_build event naming both commits and the ids`, JSON.stringify(ev));
      if (kind === 'ready') {
        s.restore();
        await s.g.resync();
        const text = readFileSync(join(s.g.dir, 'EVIDENCE.md'), 'utf-8');
        assert(text.split('\n').some(l => l.startsWith('- Gate bypassed ') && l.includes(`judged by the newer build ${c7(head)}; the installed kg ${c7(s.installed)} blocked with ${ids} (${s.command})`)), 'E-12: the evidence sync writes the hand-off into the proof notes', text.slice(-600));
      }
    } finally { s.g.cleanup(); }
  }

  // E-4: the newer build blocks too
  {
    const s = await scenario('create');
    try {
      writeCandidate(s.g.root, { mark: s.mark, behavior: 'block' });
      const before = readPacket(s.g.dir).gate_bypass.length;
      const r = await decide(s, { ownPackageDir: writeOwn(s.g.repo.tmp, { remote: s.installed }) });
      assert(r.code === 2 && r.lines.join('\n') === 'S2 branch x: the newer build blocks it too | fix: do the thing', 'E-4: a blocking newer build keeps code 2 with only its own lines', `${r.code} ${r.lines.join(' | ')}`);
      assert(readPacket(s.g.dir).gate_bypass.length === before && activityEvents(s.g).every(e => e.event !== 'pr_gate_newer_build'), 'E-4: nothing is recorded', JSON.stringify(readPacket(s.g.dir).gate_bypass));
    } finally { s.g.cleanup(); }
  }

  // E-5: one case per failed condition; the installed block stands, one "not used" line, no child
  type Five = { name: string; cand: Omit<CandidateOptions, 'mark'>; own: (s: Scenario, head: string) => OwnSpec; why: RegExp };
  const fiveCases: Five[] = [
    { name: 'no stamp', cand: { stamp: 'none' }, own: s => ({ remote: s.installed }), why: /stamp/ },
    { name: 'the stamp is for another commit than HEAD', cand: { stamp: { commit: 'a'.repeat(40) } }, own: s => ({ remote: s.installed }), why: /its stamp is for aaaaaaa, the checkout is at [0-9a-f]{7}/ },
    { name: 'the build had unclean inputs (an uncommitted or untracked source edit)', cand: { stamp: { inputs_clean: false } }, own: s => ({ remote: s.installed }), why: /uncommitted|unclean|not clean/ },
    { name: 'a dist file was edited after the stamp', cand: { tamper: true }, own: s => ({ remote: s.installed }), why: /dist|hash/ },
    { name: 'the own commit equals the candidate commit', cand: {}, own: (_s, head) => ({ remote: head }), why: /not newer|same|equal/ },
    { name: 'the own commit is not an ancestor (an older judge cannot be the newer one)', cand: {}, own: s => ({ remote: gitc(s.g.root, 'rev-parse', 'HEAD') + '' }), why: /./ },
    { name: 'the own commit is unknown to the repository', cand: {}, own: () => ({ remote: 'b'.repeat(40) }), why: /bbbbbbb is not in this repository/ },
    { name: 'the installed kg came from a dirty folder', cand: {}, own: s => ({ local: s.installed, dirty: true }), why: /uncommitted changes/ },
    { name: 'the installed kg knows nothing of its own commit', cand: {}, own: () => 'none', why: /does not know its own commit/ },
  ];
  for (const c of fiveCases) {
    const s = await scenario('create');
    try {
      const head = writeCandidate(s.g.root, { mark: s.mark, ...c.cand });
      let spec = c.own(s, head);
      if (c.name.startsWith('the own commit is not an ancestor')) {
        // a commit of another line of history: made in a side branch off main, never merged
        gitc(s.g.root, 'branch', 'side', 'main'); const wt = join(s.g.repo.tmp, 'side-wt');
        gitc(s.g.root, 'worktree', 'add', '-q', wt, 'side'); writeFileSync(join(wt, 'side.txt'), 's\n'); gitc(wt, 'add', 'side.txt'); gitc(wt, 'commit', '-q', '-m', 'side');
        spec = { remote: gitc(wt, 'rev-parse', 'HEAD') }; gitc(s.g.root, 'worktree', 'remove', '--force', wt);
      }
      const r = await decide(s, { ownPackageDir: writeOwn(s.g.repo.tmp, spec) });
      const used = r.lines.filter(l => l.startsWith('kg-pr-gate: newer build not used: '));
      assert(r.code === 2 && hasRule(r.lines.join('\n'), 'P1'), `E-5 ${c.name}: the installed block stands`, `${r.code} ${r.lines.join(' | ')}`);
      assert(used.length === 1 && c.why.test(used[0]), `E-5 ${c.name}: one "not used" line giving the reason`, r.lines.join('\n'));
      assert(!marked(s), `E-5 ${c.name}: no child ran`);
      assert(newerRecords(s.g).length === 0 && activityEvents(s.g).every(e => e.event !== 'pr_gate_newer_build'), `E-5 ${c.name}: nothing recorded`);
    } finally { s.g.cleanup(); }
  }
  // E-5: the two qualifying own packages
  for (const [name, spec] of [['a remote install record', (s: Scenario): OwnSpec => ({ remote: s.installed })], ['a clean own stamp and no install record', (s: Scenario): OwnSpec => ({ stamp: s.installed, clean: true })], ['a local install record that is clean', (s: Scenario): OwnSpec => ({ local: s.installed, dirty: false })]] as const) {
    const s = await scenario('create');
    try {
      writeCandidate(s.g.root, { mark: s.mark });
      const r = await decide(s, { ownPackageDir: writeOwn(s.g.repo.tmp, spec(s)) });
      assert(r.code === 0 && marked(s), `E-5: ${name} identifies the own commit and the hand-off runs`, `${r.code} ${r.lines.join(' | ')}`);
    } finally { s.g.cleanup(); }
  }

  // E-6: the installed judgment passes: no child
  {
    const s = await scenario('create');
    try {
      s.restore();
      writeCandidate(s.g.root, { mark: s.mark });
      const r = await decide(s, { ownPackageDir: writeOwn(s.g.repo.tmp, { remote: s.installed }) });
      assert(r.code === 0 && !marked(s) && !r.lines.some(l => l.includes('newer build')), 'E-6: the installed judgment passes and a qualifying candidate exists: code 0, no child run, no line', `${r.code} ${r.lines.join(' | ')}`);
    } finally { s.g.cleanup(); }
  }

  // E-7: no usable answer
  for (const [behavior, text] of [['exit1', 'exit 1'], ['internal', 'internal error'], ['sleep', 'killed after'], ['signal', 'killed by']] as [Behavior, string][]) {
    const s = await scenario('create');
    try {
      const head = writeCandidate(s.g.root, { mark: s.mark, behavior });
      const r = await decide(s, { ownPackageDir: writeOwn(s.g.repo.tmp, { remote: s.installed }), ...(behavior === 'sleep' ? { handoffTimeoutMs: 300 } : {}) }); // only the sleeping child needs the short limit; the others must answer within the default one, whatever the load
      const line = r.lines.filter(l => l.startsWith(`kg-pr-gate: newer build ${c7(head)} gave no answer: `));
      assert(r.code === 2 && hasRule(r.lines.join('\n'), 'P1') && line.length === 1 && line[0].includes(text), `E-7 ${behavior}: the installed block stands with one "gave no answer" line`, `${r.code} ${r.lines.join(' | ')}`);
      assert(newerRecords(s.g).length === 0 && activityEvents(s.g).every(e => e.event !== 'pr_gate_newer_build'), `E-7 ${behavior}: nothing recorded`);
    } finally { s.g.cleanup(); }
  }

  // E-8: argv, stdin, cwd and the environment of the child; handoff:false runs none
  {
    const s = await scenario('create');
    const before = process.env.CLAUDE_PROJECT_DIR;
    try {
      writeCandidate(s.g.root, { mark: s.mark });
      process.env.CLAUDE_PROJECT_DIR = '/forged/project';
      const r = await hookDecision({ command: s.command, cwd: s.g.root, sessionId: 'sess-77' }, depsOf(s, { ownPackageDir: writeOwn(s.g.repo.tmp, { remote: s.installed }) }));
      const m = marked(s) ? JSON.parse(readFileSync(s.mark, 'utf-8')) : null;
      assert(r.code === 0 && m && m.argv.join(' ') === 'change gate --hook --no-handoff', 'E-8: the child gets `change gate --hook --no-handoff`', JSON.stringify(m));
      const stdin = m ? JSON.parse(m.stdin) : {};
      assert(stdin.tool_input?.command === s.command && stdin.cwd === s.g.root && stdin.session_id === 'sess-77', 'E-8: stdin holds the same command, cwd and session id', m?.stdin);
      assert(m && m.cwd === s.g.root && m.projectDir === null, 'E-8: the child runs in the hook cwd and without CLAUDE_PROJECT_DIR', JSON.stringify(m));
      rmSync(s.mark, { force: true });
      const off = await decide(s, { ownPackageDir: writeOwn(s.g.repo.tmp, { remote: s.installed }), handoff: false });
      assert(off.code === 2 && !marked(s) && !off.lines.some(l => l.includes('newer build')), 'E-8: deps.handoff === false runs no child and adds no line', `${off.code} ${off.lines.join(' | ')}`);
    } finally { if (before === undefined) delete process.env.CLAUDE_PROJECT_DIR; else process.env.CLAUDE_PROJECT_DIR = before; s.g.cleanup(); }
  }

  // knowle-y7px3gs R-13: the hook's cwd is elsewhere and the line names this repository: the newer build gets the longer line
  {
    const s = await scenario('ready');
    try {
      const away = join(s.g.repo.tmp, 'no-repo');
      mkdirSync(away);
      const command = 'gh pr ready https://github.com/acme/app/pull/1';
      const head = writeCandidate(s.g.root, { mark: s.mark });
      const own = writeOwn(s.g.repo.tmp, { remote: s.installed });
      const r = await hookDecision({ command, cwd: away, sessionId: '', sessionDir: s.g.root }, depsOf(s, { ownPackageDir: own }));
      const m = marked(s) ? JSON.parse(readFileSync(s.mark, 'utf-8')) : null;
      assert(r.code === 0 && r.lines.includes(handOffLine(head, s.installed, 'P1, E6')), 'R-13: the newer build in the folder of the branch lifts the block of a command run elsewhere', `${r.code} ${r.lines.join(' | ')}`);
      const stdin = m ? JSON.parse(m.stdin) : {};
      assert(stdin.cwd === s.g.root && stdin.tool_input?.command === `cd '${away}' && ${command}` && m.cwd === s.g.root, "R-13: it is asked about the line with `cd <cwd> &&` in front, from the session's folder", m?.stdin);
    } finally { s.g.cleanup(); }
  }

  // E-9: not the kg package, no cli, two folders
  for (const [name, cand] of [['a package.json of another package', { pkgName: 'some-app' }], ['no dist/cli.js', { noCli: true }]] as [string, Omit<CandidateOptions, 'mark'>][]) {
    const s = await scenario('create');
    try {
      writeCandidate(s.g.root, { mark: s.mark, ...cand });
      const r = await decide(s, { ownPackageDir: writeOwn(s.g.repo.tmp, { remote: s.installed }) });
      assert(r.code === 2 && !marked(s) && !r.lines.some(l => l.includes('newer build')), `E-9: ${name}: installed block, no added line, no child run`, `${r.code} ${r.lines.join(' | ')}`);
    } finally { s.g.cleanup(); }
  }
  {
    // blocks on two branches that are checked out in two folders: gh pr merge A && gh pr merge B would need two judges
    const s = await scenario('create');
    try {
      const wt = join(s.g.repo.tmp, 'second-wt');
      gitc(s.g.root, 'worktree', 'add', '-q', '-b', 'feat/second', wt, 'main');
      writeCandidate(s.g.root, { mark: s.mark });
      const own = writeOwn(s.g.repo.tmp, { remote: s.installed });
      const r = await decide(s, { ownPackageDir: own }, `gh pr create --head ${s.branch} --title a && gh pr create --head feat/second --title b`);
      assert(r.code === 2 && !marked(s) && !r.lines.some(l => l.includes('newer build')), 'E-9: blocks on two branches in two folders: installed block, no child run', `${r.code} ${r.lines.join(' | ')}`);
    } finally { s.g.cleanup(); }
  }

  // flow-faults E-22: only the part acting on a linked worktree is refused, and the build in that worktree is newer
  {
    const s = await scenario('push');
    try {
      gitc(s.g.root, 'checkout', '-q', 'main');
      const wt = join(s.g.repo.tmp, 'branch-wt');
      gitc(s.g.root, 'worktree', 'add', '-q', wt, s.branch);
      mkdirSync(join(wt, '.knowledge-graph'), { recursive: true });
      for (const f of ['config.json', 'settings.json']) writeFileSync(join(wt, '.knowledge-graph', f), readFileSync(join(s.g.kgDir, f)));
      const head = writeCandidate(wt, { mark: s.mark });
      const r = await decide(s, { ownPackageDir: writeOwn(s.g.repo.tmp, { remote: s.installed }) }, `git -C ${wt} push`);
      assert(r.code === 0 && marked(s) && r.lines.includes(handOffLine(head, s.installed, 'S3')), 'E-22 / R-6: the newer build in the worktree judges the whole line and lifts the block', `${r.code} ${r.lines.join(' | ')}`);
      // the session stands in main, the block is in the worktree: the record measures the blocked branch's folder
      const record = readPacket(s.g.dir).gate_bypass.filter(b => b.kind === 'newer-build')[0];
      const [there, here] = [diffHash(wt, 'origin', 'main').hash, diffHash(s.g.root, 'origin', 'main').hash];
      assert(there !== here && record?.diff_hash === there, 'R-10: the newer-build record holds the diff hash of the worktree\'s branch, not of the session\'s folder', `${record?.diff_hash} want ${there} (session folder ${here})`);
    } finally { s.g.cleanup(); }
  }

  // E-14: an env-forged install record cannot pick the judge
  {
    const s = await scenario('create');
    const before = process.env.KG_INSTALL_SOURCE_FILE;
    try {
      writeCandidate(s.g.root, { mark: s.mark });
      const forged = join(s.g.repo.tmp, 'forged-install.json');
      writeFileSync(forged, JSON.stringify({ form: 'remote', repo: 'https://example.invalid/kg.git', ref: 'main', kind: 'branch', commit: s.installed }));
      process.env.KG_INSTALL_SOURCE_FILE = forged;
      const own = writeOwn(s.g.repo.tmp, { local: s.installed, dirty: true });
      const r = await decide(s, { ownPackageDir: own, env: { KG_INSTALL_SOURCE_FILE: forged } });
      const used = r.lines.filter(l => l.startsWith('kg-pr-gate: newer build not used: '));
      assert(r.code === 2 && !marked(s) && used.length === 1 && /uncommitted changes/.test(used[0]), 'E-14: KG_INSTALL_SOURCE_FILE (process.env and deps.env) does not pick the own commit: no child, the dirty reason', `${r.code} ${r.lines.join(' | ')}`);
    } finally { if (before === undefined) delete process.env.KG_INSTALL_SOURCE_FILE; else process.env.KG_INSTALL_SOURCE_FILE = before; s.g.cleanup(); }
  }

  // E-15: the built CLI with --no-handoff
  {
    const s = await scenario('create');
    try {
      writeCandidate(s.g.root, { mark: s.mark });
      const env: NodeJS.ProcessEnv = { ...process.env, HOME: s.g.home, KG_SETTINGS: '', CLAUDE_CODE_SESSION_ID: '', CLAUDE_PROJECT_DIR: '' };
      const input = JSON.stringify({ tool_name: 'Bash', cwd: s.g.root, session_id: '', tool_input: { command: s.command } });
      const r = spawnSync(process.execPath, [join(ROOT, 'dist', 'cli.js'), 'change', 'gate', '--hook', '--no-handoff'], { cwd: s.g.root, env, input, encoding: 'utf-8' });
      const err = r.stderr ?? '';
      assert(r.status === 2 && err.includes('kg-pr-gate: blocked') && hasRule(err, 'P1'), 'E-15: the built `change gate --hook --no-handoff` exits 2 with the block lines', `${r.status} ${err.slice(0, 300)}`);
      assert(!marked(s) && !/judged by the newer build|newer build not used|gave no answer/.test(err), 'E-15: it ran no child and printed no hand-off line', err.slice(0, 300));
    } finally { s.g.cleanup(); }
  }

  // R-8: a line that undoes and marks ready again: the newer build applies it in order; the installed build must not apply its own share on top
  {
    const s = await scenario('ready');
    try {
      const p = readPacket(s.g.dir);
      p.handed_over.ready = { at: '2026-12-09T05:00:00Z', diff_hash: 'sha256:old', packet_hash: 'sha256:x' }; writePacket(s.g.dir, p);
      writeCandidate(s.g.root, { mark: s.mark });
      const r = await decide(s, { ownPackageDir: writeOwn(s.g.repo.tmp, { remote: s.installed }) }, 'gh pr ready --undo 1 && gh pr ready 1');
      const after = readPacket(s.g.dir).handed_over;
      assert(r.code === 0 && after.ready.at === '2026-12-09T05:00:00Z' && after.draft !== true, 'R-8: after a hand-off the installed build leaves the ready record to the newer build', `${r.code} ${r.lines.join(' | ')} ${JSON.stringify(after.ready)}`);
    } finally { s.g.cleanup(); }
  }

  // R-8: one build writes the ready record. The installed build writes none for the action it blocked; the newer build writes it through its own hook
  {
    const s = await scenario('ready');
    try {
      writeCandidate(s.g.root, { mark: s.mark });
      const r = await decide(s, { ownPackageDir: writeOwn(s.g.repo.tmp, { remote: s.installed }) });
      assert(r.code === 0 && readPacket(s.g.dir).handed_over.ready.at === '', 'R-8: the installed build blocked gh pr ready: after the hand-off it wrote no ready record itself', `${r.code} ${r.lines.join(' | ')}`);
      s.restore();
      await s.g.resync();
      const env: NodeJS.ProcessEnv = { ...process.env, HOME: s.g.home, KG_SETTINGS: '', CLAUDE_CODE_SESSION_ID: '', CLAUDE_PROJECT_DIR: '' };
      const input = JSON.stringify({ tool_name: 'Bash', cwd: s.g.root, session_id: '', tool_input: { command: s.command } });
      const run = spawnSync(process.execPath, [join(ROOT, 'dist', 'cli.js'), 'change', 'gate', '--hook', '--no-handoff'], { cwd: s.g.root, env, input, encoding: 'utf-8' });
      const ready = readPacket(s.g.dir).handed_over.ready;
      const want = diffHash(s.g.root, 'origin', 'main', { head: gitc(s.g.root, 'rev-parse', s.g.branch) }).hash;
      assert(run.status === 0 && ready.at !== '' && ready.diff_hash === want, 'R-8: the newer build lets gh pr ready through and its ready record holds the branch\'s S3 measure', `${run.status} ${(run.stderr ?? '').slice(0, 300)} ${JSON.stringify(ready)} want ${want}`);
    } finally { s.g.cleanup(); }
  }
}

async function partB(): Promise<void> {
  console.error('\n📋 Part B: the close hand-off');
  const mkClose = async (): Promise<{ s: Scenario; g: GoodPacket; broken: boolean }> => {
    const s = await scenario('plain'); // a complete packet; each case edits the task file or not
    return { s, g: s.g, broken: false };
  };
  const breakTodo = (g: GoodPacket): void => { const todo = join(g.dir, 'TODO.md'); writeFileSync(todo, readFileSync(todo, 'utf-8').replace('- [x] [T-4.1]', '- [ ] [T-4.1]')); };
  const closeAt = (g: GoodPacket, extra: Record<string, unknown>) => closeParams(g.project(), { issue_ref: g.beadRef }, { userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {}, sessionId: 'cg-sess', ...extra } as never);

  // E-10, passing
  {
    const { s, g } = await mkClose();
    try {
      gitc(g.root, 'config', 'user.name', 'Ann Lee');
      breakTodo(g);
      const head = writeCandidate(g.root, { mark: s.mark });
      const own = writeOwn(g.repo.tmp, { remote: s.installed });
      const p = await closeAt(g, { ownPackageDir: own }).catch((e: Error) => ({ refused: e.message } as Record<string, unknown>));
      assert(p.packet_lint_passed === true && p.packet_id === g.id, 'E-10: a failing installed lint and a candidate whose lint exits 0: the close params hold packet_lint_passed', JSON.stringify(p));
      const rec = newerRecords(g);
      assert(rec.length === 1 && rec[0].command === `issue_close ${g.beadRef}` && rec[0].reason.includes(`judged by the newer build ${c7(head)}`), 'E-10: one newer-build record naming the close', JSON.stringify(rec));
      const m = marked(s) ? JSON.parse(readFileSync(s.mark, 'utf-8')) : { argv: [], cwd: '', session: '', projectDir: '' };
      assert(m.argv.join(' ') === `change lint --complete --packet ${g.id}` && m.cwd === g.root && m.session === 'cg-sess' && m.projectDir === null, 'E-10: the child runs `change lint --complete --packet <id>` in the folder with the session id', JSON.stringify(m));
      assert(activityEvents(g).filter(e => e.event === 'pr_gate_newer_build').length === 1, 'E-10: one activity event');
      writeFileSync(join(g.dir, 'TODO.md'), readFileSync(join(g.dir, 'TODO.md'), 'utf-8').replace('- [ ] [T-4.1]', '- [x] [T-4.1]'));
      await g.resync();
      const text = readFileSync(join(g.dir, 'EVIDENCE.md'), 'utf-8');
      assert(text.split('\n').some(l => l.startsWith('- Gate bypassed ') && l.includes(`judged by the newer build ${c7(head)}`) && l.endsWith(`(issue_close ${g.beadRef})`)), 'E-12: the evidence sync writes the close hand-off into the proof notes', text.slice(-500));
    } finally { g.cleanup(); }
  }
  // E-10, the candidate refuses
  {
    const { s, g } = await mkClose();
    try {
      breakTodo(g);
      writeCandidate(g.root, { mark: s.mark, behavior: 'exit1' });
      const m = await refused(closeAt(g, { ownPackageDir: writeOwn(g.repo.tmp, { remote: s.installed }) }));
      assert(m.startsWith(`Cannot close ${g.beadRef}: packet ${g.id} fails the complete lint`) && m.includes('newer-line-1') && m.includes('newer-line-5') && !m.includes('newer-line-6'), 'E-10: the candidate exits 1: the refusal holds its first five lines', m);
      assert(newerRecords(g).length === 0, 'E-10: nothing recorded when it refuses');
    } finally { g.cleanup(); }
  }
  // E-10, a candidate that does not qualify
  {
    const { s, g } = await mkClose();
    try {
      breakTodo(g);
      writeCandidate(g.root, { mark: s.mark, stamp: 'none' });
      const m = await refused(closeAt(g, { ownPackageDir: writeOwn(g.repo.tmp, { remote: s.installed }) }));
      assert(m.startsWith(`Cannot close ${g.beadRef}: packet ${g.id} fails the complete lint`) && /newer build not used: /.test(m) && !marked(s), 'E-10: a candidate that does not qualify: today\'s refusal plus the "not used" text, no child', m);
    } finally { g.cleanup(); }
  }
  // E-10, no usable answer
  for (const behavior of ['exit3', 'block', 'sleep', 'signal'] as Behavior[]) {
    const { s, g } = await mkClose();
    try {
      breakTodo(g);
      const head = writeCandidate(g.root, { mark: s.mark, behavior });
      const m = await refused(closeAt(g, { ownPackageDir: writeOwn(g.repo.tmp, { remote: s.installed }), ...(behavior === 'sleep' ? { handoffTimeoutMs: 300 } : {}) }));
      assert(m.startsWith(`Cannot close ${g.beadRef}: packet ${g.id} fails the complete lint`) && m.includes(`newer build ${c7(head)} gave no answer`), `E-10 ${behavior}: today's refusal plus one "gave no answer" text`, m);
      assert(newerRecords(g).length === 0, `E-10 ${behavior}: no newer-build record`);
    } finally { g.cleanup(); }
  }
  // E-10, the installed lint passes: no child
  {
    const { s, g } = await mkClose();
    try {
      writeCandidate(g.root, { mark: s.mark });
      const p = await closeAt(g, { ownPackageDir: writeOwn(g.repo.tmp, { remote: s.installed }) }).catch((e: Error) => ({ refused: e.message } as Record<string, unknown>));
      assert(p.packet_lint_passed === true && !marked(s) && newerRecords(g).length === 0, 'E-10: the installed lint passes and a qualifying candidate exists: the close goes ahead, no child run, nothing recorded', JSON.stringify(p));
    } finally { g.cleanup(); }
  }
}

console.error('pr-newer-build-test');
await partA();
await partB();
console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
