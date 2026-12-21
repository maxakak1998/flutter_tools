#!/usr/bin/env npx tsx
/**
 * The KG note after a shell command (Epic knowle-p4knd8w, then knowle-qvvk5bf): `kg goal post-shell` (PostToolUse on Bash) names
 * the beads of the tracked files THIS command wrote, in a few lines, within one 2,000 ms budget, and never asks the KG server.
 * The pre hook `kg-shell-start.sh` (PreToolUse on Bash) leaves the start mark the post hook compares file times with. Built CLI,
 * the real generated start hook (setup-hooks.sh), a scratch repository with beads that have commits on lib/*.dart.
 * Usage: npx tsx scripts/shell-edit-hook-test.ts  (needs npm run build)
 */
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'fs';
import { createServer } from 'http';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { spawn, spawnSync } from 'child_process';
import { makeRepo, commitAll, gitc } from './fixtures/pr-git.js';
import { writeExe } from './fixtures/exe.js';
import { clockPath, judgeClock, preloadEnv, readClock } from './fixtures/hook-clock.js';

let passed = 0, failed = 0;
const assert = (ok: boolean, name: string, d?: string) => { if (ok) { console.error(`  ✅ ${name}`); passed++; } else { console.error(`  ❌ ${name}${d ? ` — ${d}` : ''}`); failed++; } };

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = join(HERE, '..', 'dist', 'cli.js');
const repo = makeRepo('kg-post-shell-');
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'kg-post-shell-home-')));
const uid = process.getuid?.() ?? 0;
const marksOf = (t: string): string => join(t, `claude-kg-hooks-${uid}`);

interface Proc { code: number; stdout: string; stderr: string }
const run = (cmd: string, args: string[], o: { cwd: string; env: NodeJS.ProcessEnv; input: string }): Promise<Proc> => new Promise(done => {
  const c = spawn(cmd, args, { cwd: o.cwd, env: o.env });
  let stdout = '', stderr = '';
  c.stdout.on('data', d => { stdout += d; });
  c.stderr.on('data', d => { stderr += d; });
  c.on('close', code => done({ code: code ?? -1, stdout, stderr }));
  // a child may end without reading its input (the no-jq hook does): EPIPE is then a legal outcome, `close` still gives its exit code
  c.stdin.on('error', (e: NodeJS.ErrnoException) => { if (e.code !== 'EPIPE') stderr += `stdin error: ${e.code}\n`; });
  c.stdin.end(o.input);
});
const ctxOf = (stdout: string): string => { try { return JSON.parse(stdout.trim().split('\n').pop() ?? '').hookSpecificOutput.additionalContext; } catch { return ''; } };
/** The same cleaning as the hooks: only letters, digits, `_` and `-` stay. */
const clean = (s: string): string => s.replace(/[^A-Za-z0-9_-]/g, '');

async function main(): Promise<void> {
  const root = repo.root;
  const kgDir = join(root, '.knowledge-graph');
  mkdirSync(join(kgDir, 'sync', 'chunks'), { recursive: true });
  mkdirSync(join(root, 'lib'), { recursive: true });
  writeFileSync(join(kgDir, 'config.json'), JSON.stringify({ project_id: 'ps', project_name: 'ps' }));
  const LONG_REF = 'kg-averyveryverylongbeadreference-0001';
  const LONG_TITLE = 'é'.repeat(60); // 120 bytes
  const LONG_DIR = `lib/${'d'.repeat(40)}/${'e'.repeat(40)}/${'f'.repeat(40)}`;
  const bead = (ref: string, summary: string): void => writeFileSync(join(kgDir, 'sync', 'chunks', `${ref}.json`), JSON.stringify({ issue_ref: ref, summary, issue_status: 'open', category: 'issue' }));
  bead('kg-ps1', 'Bead behind lib/a.dart');
  bead('kg-ps2', 'Second bead of lib/a.dart');
  bead(LONG_REF, LONG_TITLE);
  for (const f of ['a', 'b', 'c', 'd', 'e']) writeFileSync(join(root, 'lib', `${f}.dart`), `${f}0\n`);
  commitAll(root, 'feat: a to e\n\nRefs: kg-ps1');
  appendFileSync(join(root, 'lib', 'a.dart'), 'a-second\n');
  commitAll(root, 'feat: a again\n\nRefs: kg-ps2');
  for (const f of ['x', 'y', 'z']) writeFileSync(join(root, 'lib', `${f}.dart`), `${f}0\n`);
  commitAll(root, 'chore: misc files with no bead');
  mkdirSync(join(root, LONG_DIR), { recursive: true });
  writeFileSync(join(root, LONG_DIR, 'long.dart'), 'l0\n');
  commitAll(root, `feat: long path\n\nRefs: ${LONG_REF}`);
  const LONG_FILE = `${LONG_DIR}/long.dart`;
  // the worst-case block: five long-path files, each with three beads that have long refs and 100-byte titles
  const WORST_DIR = `lib/${'p'.repeat(30)}/${'q'.repeat(30)}/${'r'.repeat(30)}`;
  const WORST_FILES = [1, 2, 3, 4, 5].map(i => `${WORST_DIR}/w${i}.dart`);
  mkdirSync(join(root, WORST_DIR), { recursive: true });
  for (const f of WORST_FILES) writeFileSync(join(root, f), 'w0\n');
  for (const i of [1, 2, 3]) {
    bead(`kg-worstcasebeadreference-000${i}`, 'ü'.repeat(50));
    for (const f of WORST_FILES) appendFileSync(join(root, f), `bead ${i}\n`);
    commitAll(root, `feat: worst case ${i}\n\nRefs: kg-worstcasebeadreference-000${i}`);
  }

  // The real generated start hook, from setup-hooks.sh run in a separate project folder (never in the scratch repository).
  const hooksProj = join(tmp, 'hooks-proj');
  mkdirSync(join(hooksProj, '.knowledge-graph'), { recursive: true });
  writeFileSync(join(hooksProj, '.knowledge-graph', 'config.json'), JSON.stringify({ project_id: 'hp', project_name: 'hp' }));
  spawnSync('bash', [join(HERE, 'setup-hooks.sh')], { cwd: hooksProj, encoding: 'utf-8' });
  const START = join(hooksProj, '.claude', 'hooks', 'kg-shell-start.sh');
  assert(existsSync(START), 'setup-hooks.sh writes .claude/hooks/kg-shell-start.sh');

  // A fake KG server that counts every request: the shell note must make none.
  let requests = 0;
  const server = createServer((req, res) => { requests++; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(req.url === '/health' ? { status: 'ok', project_id: 'ps' } : { jsonrpc: '2.0', id: 1, result: {} })); });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const portFile = join(kgDir, 'daemon.port');
  const port = (server.address() as { port: number }).port;
  writeFileSync(portFile, String(port));

  const baseEnv = (t: string): NodeJS.ProcessEnv => ({ ...process.env, HOME: tmp, KG_SESSIONS_DIR: join(tmp, 'sessions'), TMPDIR: t, CLAUDE_PROJECT_DIR: root, OLLAMA_URL: 'http://127.0.0.1:9' });
  let seq = 0;
  const reset = (): void => { gitc(root, 'checkout', '--', '.'); };
  const bump = (rel: string, offsetMs = 0, base = root): void => { appendFileSync(join(base, rel), `w${seq}\n`); const t = new Date(Date.now() + offsetMs); utimesSync(join(base, rel), t, t); };
  const dirty = (rel: string, ageMs = 120_000, base = root): void => { appendFileSync(join(base, rel), `dirty${seq}\n`); const t = new Date(Date.now() - ageMs); utimesSync(join(base, rel), t, t); };

  interface RunOpts { sid?: string; tid?: string | null; cwd?: string; agent?: string; write?: () => void; markAt?: number; real?: boolean; budgetMs?: number; path?: string; delayMs?: number; tmpdir?: string; command?: string }
  interface RunResult { text: string; code: number; stdout: string; stderr: string; markPath: string; markBefore: boolean; markAfter: boolean; sid: string; clock?: string }
  /** The start hook, the command's writes, then the post hook: the three steps of one Bash call, with one tool_use_id. */
  async function shellRun(o: RunOpts = {}): Promise<RunResult> {
    const t = o.tmpdir ?? tmp;
    const sid = o.sid ?? `PS${seq++}`;
    const tid = o.tid === undefined ? `toolu_${seq++}` : o.tid;
    const cwd = o.cwd ?? root;
    const env = { ...baseEnv(t), ...(o.real ? { KG_PUSH_NO_DEADLINE: '', KG_PUSH_BUDGET_MS: o.budgetMs ? String(o.budgetMs) : '' } : { KG_PUSH_NO_DEADLINE: '1' }), ...(o.path ? { PATH: o.path } : {}) };
    const input = JSON.stringify({ session_id: sid, cwd, ...(o.agent ? { agent_id: o.agent } : {}), ...(tid === null ? {} : { tool_use_id: tid }), tool_name: 'Bash', tool_input: { command: o.command ?? 'a command' } });
    const markPath = join(marksOf(t), `kg-shell-start-${clean(sid)}-${clean(tid ?? '')}`);
    if (existsSync(START)) await run('bash', [START], { cwd, env: baseEnv(t), input });
    const markBefore = existsSync(markPath);
    if (markBefore && o.markAt !== undefined) utimesSync(markPath, new Date(o.markAt), new Date(o.markAt));
    o.write?.();
    const clockFile = clockPath(tmp, `clock-${seq++}`);
    const r = await run(process.execPath, [CLI, 'goal', 'post-shell'], { cwd, env: o.delayMs === undefined ? env : preloadEnv(clockFile, o.delayMs, env), input });
    return { text: ctxOf(r.stdout), code: r.code, stdout: r.stdout, stderr: r.stderr, markPath, markBefore, markAfter: existsSync(markPath), sid, clock: o.delayMs === undefined ? undefined : clockFile };
  }
  const noteHeads = (text: string): string[] => text.split('\n').filter(l => /^(Push: |  )lib\//.test(l)).map(l => l.replace(/^(Push: |\s+)/, ''));

  console.error('\n📋 R-1: a command that writes no file prints nothing');
  let r = await shellRun();
  assert(r.code === 0 && r.stdout.trim() === '', 'a clean tree: exit 0, no output', JSON.stringify(r.stdout));
  dirty('lib/a.dart'); dirty('lib/b.dart');
  r = await shellRun();
  assert(r.code === 0 && r.stdout.trim() === '', 'a read-only command on a dirty tree: exit 0, no output', JSON.stringify(r.stdout));

  console.error('\n📋 R-2, R-3, R-8: a file the command rewrote gets a note: its path and its beads, no KG server call');
  requests = 0;
  const sidA = 'PS-A';
  r = await shellRun({ sid: sidA, write: () => bump('lib/a.dart') });
  const lines = r.text.split('\n');
  assert(r.code === 0 && lines[0] === '<kg hook="shell">' && lines[1] === 'Push: lib/a.dart' && lines[lines.length - 1] === '</kg>', 'the note starts with the path of the rewritten file', JSON.stringify(r.text));
  assert(lines.slice(2, -1).length >= 1 && lines.slice(2, -1).length <= 3 && lines.slice(2, -1).every(l => /^ {2}kg-ps[12] \S/.test(l)), 'then 1 to 3 bead lines "<ref> <title>", two spaces in', JSON.stringify(r.text));
  assert(!/lib\/b\.dart/.test(r.text), 'the file that was dirty before and not rewritten has no note', r.text);
  assert(!/decision|rule |\(0\.\d\d\)/.test(r.text), 'no decision line and no hit line', r.text);
  assert(requests === 0, 'no request reached the KG server (health, issue_show, query)', `requests=${requests}`);
  assert(JSON.parse(r.stdout.trim().split('\n').pop()!).hookSpecificOutput.hookEventName === 'PostToolUse', 'it is a PostToolUse context');
  assert(r.markBefore && !r.markAfter, 'the start mark of the call existed and post-shell deleted it', `${r.markBefore} ${r.markAfter}`);

  console.error('\n📋 R-7, E-7: the same bead lines are not shown twice to one agent; the edit hook record is not used');
  r = await shellRun({ sid: sidA, write: () => bump('lib/a.dart') });
  assert(r.text === '', 'the same file rewritten again, same agent: nothing', r.text);
  r = await shellRun({ sid: sidA, agent: 'ag1', write: () => bump('lib/a.dart') });
  assert(r.text.includes('Push: lib/a.dart'), 'another agent of the session is shown the note once', r.text);
  const marks = existsSync(marksOf(tmp)) ? readdirSync(marksOf(tmp)) : [];
  assert(marks.includes(`kg-shell-pushed-${sidA}`) && marks.includes(`kg-shell-pushed-${sidA}-ag1`), 'the record is kg-shell-pushed-<session>[-<agent>]', marks.join(','));
  assert(!marks.some(m => m.startsWith('kg-pushed-')), 'the edit hook record kg-pushed-* is neither read nor written', marks.join(','));

  console.error('\n📋 R-4, E-9: at most 3 notes per command, newest first; the rest in one skipped line; 1,500 bytes');
  reset();
  const five = (): void => { bump('lib/e.dart', 1000); bump('lib/d.dart', 2000); bump('lib/c.dart', 3000); bump('lib/b.dart', 4000); bump('lib/a.dart', 5000); };
  const sidF = 'PS-F';
  r = await shellRun({ sid: sidF, write: five });
  assert(noteHeads(r.text).filter(l => l.endsWith('.dart') && !l.includes(' ')).slice(0, 3).join(',') === 'lib/a.dart,lib/b.dart,lib/c.dart', 'the 3 newest files get a note, newest first', JSON.stringify(r.text));
  assert(/\n {2}skipped \(over 3 files\): lib\/d\.dart, lib\/e\.dart\n<\/kg>$/.test(r.text), 'the 2 others are named in one skipped line, the last Push item', JSON.stringify(r.text));
  assert(Buffer.byteLength(r.text) <= 1500, 'the block is at most 1,500 bytes', String(Buffer.byteLength(r.text)));
  r = await shellRun({ sid: sidF, write: five });
  assert(noteHeads(r.text).join(',') === 'lib/d.dart,lib/e.dart' && !/skipped/.test(r.text), 'the same 5 files again: the other 2 get their notes, no skipped line', JSON.stringify(r.text));
  r = await shellRun({ sid: sidF });
  assert(r.stdout.trim() === '', 'a read-only command next: no reason from an earlier command shows again', JSON.stringify(r.stdout));
  reset();
  r = await shellRun({ write: () => { bump('lib/b.dart', 1000); bump('lib/a.dart', 2000); bump('lib/z.dart', 3000); bump('lib/y.dart', 4000); bump('lib/x.dart', 5000); } });
  assert(noteHeads(r.text).join(',') === 'lib/a.dart,lib/b.dart' && !/skipped/.test(r.text), 'three newest files with no bead use no slot: the 4th and 5th get notes', JSON.stringify(r.text));

  console.error('\n📋 R-6: no reason text from a lookup, even with no KG daemon');
  reset();
  rmSync(portFile);
  r = await shellRun({ write: () => bump('lib/a.dart') });
  assert(r.text.includes('Push: lib/a.dart') && !/no KG daemon running|lookup timed out|git timed out|KG daemon failed/.test(r.text), 'no daemon: the note still shows, with no bare reason line', JSON.stringify(r.text));
  writeFileSync(portFile, String(port));

  console.error('\n📋 R-6: a reason from one command never shows again on a later, read-only command');
  reset();
  const sidR = 'PS-R';
  rmSync(portFile);
  await shellRun({ sid: sidR, write: () => bump('lib/a.dart') });
  writeFileSync(portFile, String(port));
  await shellRun({ sid: sidR, write: () => bump('lib/b.dart') });
  rmSync(portFile);
  r = await shellRun({ sid: sidR });
  writeFileSync(portFile, String(port));
  assert(r.stdout.trim() === '' && !/no KG daemon running|timed out/.test(r.stdout), 'daemon down, then up, then down again: the read-only command prints nothing, no reason line', JSON.stringify(r.stdout));

  console.error('\n📋 R-4: the worst block (5 long-path files, 3 long beads each) stays within 1,500 bytes');
  reset();
  r = await shellRun({ write: () => WORST_FILES.forEach((f, i) => bump(f, (5 - i) * 1000)) });
  const worstBeadLines = r.text.split('\n').filter(l => /^ +kg-worstcasebeadreference-/.test(l));
  assert(worstBeadLines.length === 9 && /\n {2}skipped \(over 3 files\): /.test(r.text), '3 notes of 3 bead lines each and the skipped line', JSON.stringify(r.text));
  assert(Buffer.byteLength(r.text) <= 1500 && Buffer.byteLength(r.text) >= 1300, 'about the worst case, and at most 1,500 bytes', String(Buffer.byteLength(r.text)));
  assert(!r.text.includes('\uFFFD'), 'every cut is on a character boundary');

  console.error('\n📋 E-2: a session id with a line break: both hooks build the same mark name');
  reset();
  r = await shellRun({ sid: 'PSNL\nX', write: () => bump('lib/a.dart') });
  assert(r.markBefore && r.text.includes('Push: lib/a.dart') && !r.markAfter, 'the mark exists under the cleaned name, the note shows and the mark is deleted', JSON.stringify({ t: r.text, before: r.markBefore }));

  {
    const odd = 'PS/..\nY';
    r = await shellRun({ sid: odd, agent: 'ag/../2', write: () => bump('lib/a.dart') });
    const recs = readdirSync(marksOf(tmp)).filter(n => n.startsWith('kg-shell-pushed-PS'));
    assert(r.text.includes('Push: lib/a.dart') && recs.includes('kg-shell-pushed-PSY-ag2') && existsSync(marksOf(tmp)) && !existsSync(join(tmp, 'kg-shell-pushed-PS')), 'E-2: the record name is cleaned too (a slash or a line break cannot leave the marks folder)', JSON.stringify(recs));
  }

  console.error('\n📋 R-8, E-2: no start mark, no note; an odd tool_use_id');
  reset();
  r = await shellRun({ tid: null, write: () => bump('lib/a.dart') });
  assert(r.code === 0 && r.stdout.trim() === '', 'no tool_use_id: no mark, no note, exit 0', JSON.stringify(r.stdout));
  r = await shellRun({ tid: '///', write: () => bump('lib/a.dart') });
  assert(r.code === 0 && r.stdout.trim() === '' && !r.markBefore, 'a tool_use_id with no usable character counts as none', JSON.stringify(r.stdout));
  reset();
  r = await shellRun({ tid: 'toolu_a/b"c', write: () => bump('lib/b.dart') });
  assert(r.markBefore && r.text.includes('Push: lib/b.dart') && !r.markAfter, 'quotes and a slash are cleaned out of the mark name: mark inside the marks folder, note shown, mark deleted', JSON.stringify({ t: r.text, before: r.markBefore, after: r.markAfter }));
  const stray = readdirSync(tmp).filter(n => n.includes('b"c') || n === 'toolu_a');
  assert(stray.length === 0, 'nothing was written outside the marks folder', stray.join(','));

  console.error('\n📋 E-3: no jq, the start hook is silent and writes nothing');
  const emptyBin = join(tmp, 'emptybin');
  mkdirSync(emptyBin);
  if (existsSync(START)) {
    const nj = await run('/bin/bash', [START], { cwd: root, env: { ...baseEnv(tmp), PATH: emptyBin }, input: JSON.stringify({ session_id: 'NOJQ', tool_use_id: 'toolu_nojq' }) });
    assert(nj.code === 0 && nj.stdout === '' && nj.stderr === '', 'exit 0 and no output with no jq', JSON.stringify(nj));
    assert(!(existsSync(marksOf(tmp)) && readdirSync(marksOf(tmp)).some(n => n.includes('NOJQ'))), 'no mark is written');
  } else assert(false, 'the start hook exists');

  console.error('\n📋 E-1: the 2-second rounding of the start mark');
  reset();
  const S = Math.floor((Date.now() - 30_000) / 2000) * 2000;
  r = await shellRun({
    markAt: S + 1700,
    write: () => {
      appendFileSync(join(root, 'lib', 'a.dart'), 'in the window\n'); utimesSync(join(root, 'lib', 'a.dart'), new Date(S + 200), new Date(S + 200));
      appendFileSync(join(root, 'lib', 'b.dart'), 'before the window\n'); utimesSync(join(root, 'lib', 'b.dart'), new Date(S - 1000), new Date(S - 1000));
    },
  });
  assert(r.text.includes('Push: lib/a.dart') && !r.text.includes('lib/b.dart'), 'a file written 1.5 s before the mark (same even second) is counted; one from the second before is not', JSON.stringify(r.text));

  console.error('\n📋 E-4, E-10: byte cuts: a long path, a long ref and a long non-ASCII title');
  reset();
  r = await shellRun({ write: () => bump(LONG_FILE) });
  const pl = r.text.split('\n').find(l => l.startsWith('Push: ')) ?? '';
  const bl = r.text.split('\n').filter(l => l.startsWith('  ') && l.includes(LONG_REF.slice(0, 10)));
  assert(Buffer.byteLength(pl.slice(6)) <= 100 && pl.endsWith('…'), 'the path line is at most 100 bytes and ends in an ellipsis', `${Buffer.byteLength(pl.slice(6))} ${pl}`);
  assert(bl.length === 1 && Buffer.byteLength(bl[0].slice(2)) <= 100 && bl[0].endsWith('…') && !r.text.includes('\uFFFD'), 'the bead line (long ref, 120-byte title) is at most 100 bytes, valid UTF-8', JSON.stringify(bl));

  console.error('\n📋 E-6: a command run in a linked worktree');
  const wt = join(tmp, 'wt');
  spawnSync('git', ['-C', root, 'worktree', 'add', '-q', '-b', 'feat/wt', wt], { encoding: 'utf-8' });
  r = await shellRun({ cwd: wt, write: () => bump('lib/a.dart', 0, wt) });
  assert(r.text.includes('Push: lib/a.dart') && r.text.includes('kg-ps1'), 'the note of a file changed in the worktree, with the main KG bead', JSON.stringify(r.text));

  console.error('\n📋 R-6: a failed file listing prints nothing');
  const realGit = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf-8' }).stdout.trim();
  const failBin = join(tmp, 'failgit');
  writeExe(join(failBin, 'git'), `#!/bin/sh\ncase "$*" in *"status --porcelain"*) exit 1;; esac\nexec "${realGit}" "$@"\n`);
  reset();
  r = await shellRun({ path: `${failBin}:${process.env.PATH}`, write: () => bump('lib/a.dart') });
  assert(r.code === 0 && r.stdout.trim() === '', 'git status fails: exit 0, no note, no skipped line', JSON.stringify(r.stdout));

  console.error('\n📋 R-5, E-5: one 2,000 ms budget; no git call starts after it; a hung git leaves a skipped line');
  const logger = (name: string, body: string): { bin: string; log: string } => {
    const bin = join(tmp, name);
    const log = join(tmp, `${name}.log`);
    writeExe(join(bin, 'git'), `#!/bin/sh\necho "$(perl -MTime::HiRes=time -e 'printf("%d",time*1000)') $*" >> ${log}\n${body}\nexec "${realGit}" "$@"\n`);
    rmSync(log, { force: true });
    return { bin, log };
  };
  const starts = (log: string): number[] => (existsSync(log) ? readFileSync(log, 'utf-8').split('\n').filter(Boolean).map(l => Number(l.split(' ')[0])) : []);
  const fresh = (name: string): string => { const d = join(tmp, name); mkdirSync(d); return d; };
  {
    const t2 = fresh('t-hang');
    const g = logger('hanggit', 'case " $* " in *" log "*) sleep 20;; esac');
    reset();
    const clockBefore = Date.now();
    r = await shellRun({ tmpdir: t2, real: true, delayMs: 0, path: `${g.bin}:${process.env.PATH}`, write: () => { bump('lib/c.dart', 1000); bump('lib/b.dart', 2000); bump('lib/a.dart', 3000); } });
    const clock = readClock(r.clock!);
    const origin = clock ? clock.exitAt - clock.clockMs : clockBefore;
    assert(/skipped \(git timed out\): lib\/a\.dart; \(no time left\): lib\/b\.dart, lib\/c\.dart/.test(r.text), 'a hung ranking: the first file is "git timed out", the later ones "no time left", in one line', `${JSON.stringify(r.text)} (hook clock at exit: ${clock?.clockMs} ms, ${r.code}, ${JSON.stringify(r.stderr.slice(-200))})`);
    assert(starts(g.log).every(s => s <= origin + 2000 + 300), 'no git call started after 2,000 ms from the hook start (300 ms for the process to spawn)', JSON.stringify(starts(g.log).map(s => s - origin)));
    assert(!/Push: lib\/[abc]\.dart\n/.test(r.text), 'no note for the cut files', r.text);
  }
  {
    const t3 = fresh('t-slow');
    const g = logger('slowgit', 'sleep 0.3');
    reset();
    r = await shellRun({ tmpdir: t3, real: true, delayMs: 1000, path: `${g.bin}:${process.env.PATH}`, write: five });
    const clock = readClock(r.clock!);
    const origin = clock ? clock.exitAt - clock.clockMs : 0;
    assert(r.code === 0 && clock !== null && judgeClock({ killed: false, clockFile: r.clock!, pid: clock.pid }) === null, 'the hook ran to its own end with its clock file');
    assert(starts(g.log).length > 0 && starts(g.log).every(s => s <= origin + 2000 + 300), 'with 1,000 ms spent before the lookup and 0.3 s per git call, no git call starts after 2,000 ms from the hook start', JSON.stringify(starts(g.log).map(s => s - origin)));
  }

  console.error('\n📋 R-5: the default cut of the file listing is kept (a hung `git status`)');
  {
    const bin = join(tmp, 'slowgit-status');
    const log = join(tmp, 'slowgit-status.log');
    writeExe(join(bin, 'git'), `#!/bin/sh\ncase "$*" in *"status --porcelain"*) echo start >> ${log}; sleep 20; echo end >> ${log};; esac\nexec "${realGit}" "$@"\n`);
    reset();
    const cut = await shellRun({ real: true, delayMs: 0, path: `${bin}:${process.env.PATH}`, write: () => bump('lib/a.dart') });
    const cutClock = readClock(cut.clock!);
    const logged = existsSync(log) ? readFileSync(log, 'utf-8').split('\n').filter(Boolean) : [];
    assert(cut.code === 0 && cut.stdout.trim() === '', 'exit 0 and an empty block', JSON.stringify({ status: cut.code, out: cut.stdout, err: cut.stderr?.slice(-200) }));
    assert(logged.join(',') === 'start', 'the slow git was started and cut before it ended (only a cut gives start without end)', logged.join(','));
    // the listing ends with the budget, not with runGit's 30 s limit: the hook's own clock at exit stays far below the 20 s the git would hang
    assert(cutClock !== null && cutClock.clockMs < 5000, 'the hook exited within the budget plus slack by its own clock (2,000 ms budget, hang of 20 s)', String(cutClock?.clockMs));
  }

  console.error('\n📋 hook-noise R-4: a failure reason is printed once per agent; a cut ranking gives no note; over 3 files always prints');
  {
    // lib/slow.dart has a bead, and every git call naming it hangs: its ranking is cut at the 2,000 ms budget (the same cut as the case above).
    writeFileSync(join(root, 'lib', 'slow.dart'), 's0\n');
    commitAll(root, 'feat: slow file\n\nRefs: kg-ps1');
    const slowBin = join(tmp, 'slowfile-git');
    writeExe(join(slowBin, 'git'), `#!/bin/sh\ncase "$*" in *slow.dart*) sleep 20;; esac\nexec "${realGit}" "$@"\n`);
    const slowPath = `${slowBin}:${process.env.PATH}`;
    const recordOf = (t: string, sid: string): string => { try { return readFileSync(join(marksOf(t), `kg-shell-pushed-${sid}`), 'utf-8'); } catch { return ''; } };
    const recJson = (t: string, sid: string): { notes?: Record<string, string>; reasons?: string[] } => { try { return JSON.parse(recordOf(t, sid)); } catch { return {}; } };
    const skippedCount = (text: string): number => text.split('\n').filter(l => /skipped \(/.test(l)).length;
    // a 6 s budget: the quick files must finish under any load; only the slow file's hang is cut (at the budget)
    const go = (t: string, sid: string, write?: () => void): Promise<RunResult> => shellRun({ tmpdir: t, sid, real: true, budgetMs: 6000, path: slowPath, write });

    // AC-5: three slow commands with a write-nothing command between them: one skipped line in total.
    {
      const t = fresh('hn-1'); reset();
      const c1 = await go(t, 'HN1', () => bump('lib/slow.dart'));
      const rec = recordOf(t, 'HN1');
      const c2 = await go(t, 'HN1');
      const c3 = await go(t, 'HN1', () => bump('lib/slow.dart'));
      const c4 = await go(t, 'HN1');
      const c5 = await go(t, 'HN1', () => bump('lib/slow.dart'));
      assert(/skipped \(git timed out\): lib\/slow\.dart/.test(c1.text) && !c1.text.includes('Push: lib/slow.dart\n'), 'R-4: the first slow command prints the skipped line and no note for the cut file', JSON.stringify(c1.text));
      assert(c2.text === '' && recordOf(t, 'HN1') === rec, 'E-6: a command that writes nothing prints nothing and leaves the record as it was', recordOf(t, 'HN1'));
      assert(skippedCount(c1.text) + skippedCount(c2.text) + skippedCount(c3.text) + skippedCount(c4.text) + skippedCount(c5.text) === 1, 'R-4: three slow commands with a write-nothing command between print one skipped line in total', JSON.stringify([c1.text, c2.text, c3.text, c4.text, c5.text]));
      assert((recJson(t, 'HN1').reasons ?? []).join() === 'git timed out', 'R-4: the record keeps the reason', recordOf(t, 'HN1'));
    }
    // AC-6: a command that writes and looks up a quick file with no failure clears the record: the next slow command prints again.
    {
      const t = fresh('hn-2'); reset();
      const c1 = await go(t, 'HN2', () => bump('lib/slow.dart'));
      const c2 = await go(t, 'HN2', () => bump('lib/b.dart'));
      const cleared = recJson(t, 'HN2');
      const c3 = await go(t, 'HN2', () => bump('lib/slow.dart'));
      assert(skippedCount(c1.text) === 1 && skippedCount(c3.text) === 1 && skippedCount(c2.text) === 0, 'R-4: a quick lookup with no failure clears the record, so the next slow command prints the skipped line again', JSON.stringify([c1.text, c2.text, c3.text]));
      assert(Array.isArray(cleared.reasons) && cleared.reasons.length === 0 && typeof cleared.notes === 'object', 'R-4: the record is { notes, reasons } and reasons is empty after the quick command', JSON.stringify(cleared));
    }
    // AC-7: with the reason recorded, a command writing a quick file and a slow file prints the quick note and no skipped line.
    {
      const t = fresh('hn-3'); reset();
      await go(t, 'HN3', () => bump('lib/slow.dart'));
      const c2 = await go(t, 'HN3', () => { bump('lib/slow.dart', 1000); bump('lib/c.dart', 3000); });
      assert(c2.text.includes('Push: lib/c.dart') && skippedCount(c2.text) === 0, 'R-4: the quick file keeps its note and the recorded reason is not printed again', JSON.stringify(c2.text));
      assert((recJson(t, 'HN3').reasons ?? []).join() === 'git timed out', 'R-4: and the record still holds the reason', recordOf(t, 'HN3'));
      const c3 = await go(t, 'HN3', () => bump('lib/slow.dart'));
      assert(skippedCount(c3.text) === 0, 'R-4: so the next slow command prints no skipped line', JSON.stringify(c3.text));
    }
    // AC-12: `over 3 files` is not a failure reason: two commands that each write 5 files both print it.
    {
      const t = fresh('hn-4'); reset();
      const c1 = await shellRun({ tmpdir: t, sid: 'HN4', write: five });
      reset();
      const c2 = await shellRun({ tmpdir: t, sid: 'HN4', write: () => WORST_FILES.forEach((f, i) => bump(f, (5 - i) * 1000)) });
      assert(/skipped \(over 3 files\)/.test(c1.text) && /skipped \(over 3 files\)/.test(c2.text), 'R-4: two commands writing 5 files each both print `over 3 files`', JSON.stringify([c1.text, c2.text]));
    }
    // E-7: an old flat record is read as notes, and rewritten in the new shape.
    {
      const t = fresh('hn-5'); reset();
      mkdirSync(marksOf(t), { recursive: true });
      writeFileSync(join(marksOf(t), 'kg-shell-pushed-HN5'), JSON.stringify({ 'lib/old.dart': 'abcdabcdabcdabcd' }));
      const c1 = await go(t, 'HN5', () => bump('lib/a.dart'));
      const rec = recJson(t, 'HN5');
      assert(c1.code === 0 && c1.text.includes('Push: lib/a.dart') && rec.notes?.['lib/old.dart'] === 'abcdabcdabcdabcd' && typeof rec.notes?.['lib/a.dart'] === 'string' && Array.isArray(rec.reasons), 'E-7: an old flat record is read as notes and rewritten as { notes, reasons }', recordOf(t, 'HN5'));
    }
    reset();
  }

  console.error('\n📋 E-8 of the shell hook: no error outside a repository');
  const plain = join(tmp, 'plain');
  mkdirSync(plain);
  const pr = await run(process.execPath, [CLI, 'goal', 'post-shell'], { cwd: plain, env: { ...baseEnv(tmp), CLAUDE_PROJECT_DIR: plain }, input: JSON.stringify({ session_id: 'PS2', cwd: plain, tool_input: { command: 'ls' } }) });
  assert(pr.code === 0 && pr.stdout.trim() === '', 'a folder with no KG project: exit 0, silent', `${pr.code} ${pr.stdout}${pr.stderr}`);

  // R-7: a child that ends without reading its input (the no-jq hook is one) must not crash the helper, however large the input:
  // 1 MiB is more than the pipe buffer of macOS or Linux holds, so the write is still open when the child has gone (EPIPE)
  console.error('\n📋 R-7: a child that does not read its input, 1 MiB written to it');
  const big = await run('/bin/bash', ['-c', 'exit 0'], { cwd: tmp, env: baseEnv(tmp), input: 'x'.repeat(1024 * 1024) });
  assert(big.code === 0 && big.stdout === '' && big.stderr === '', 'exit 0 and no output for a child that never reads 1 MiB of input', JSON.stringify(big));
  server.close();
}

try { await main(); } finally { repo.cleanup(); rmSync(tmp, { recursive: true, force: true }); }
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
