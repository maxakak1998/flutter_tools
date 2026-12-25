#!/usr/bin/env npx tsx
/**
 * consult-push EV-2, EV-3, EV-4: the KG block of `kg goal pre-edit` (src/consult-push.ts).
 * Feeds the hook's JSON to the built CLI. Needs `npm run build`, bash + jq (cleanup part), git.
 *   Part A (EV-2): temp daemon + fake Ollama with known similarities; 4 beads with a known ranking, decisions and rules
 *     on the top bead, hits straddling the 0.55 floor, a graph-expansion hit, no chunk twice, no daemon -> sync titles.
 *   Part B (EV-3): silences (nothing relevant, exempt, outside the project), dedupe, a changed block, another agent,
 *     and the cleanup script (SubagentStop, SessionEnd, startup, compact keeps the other marks).
 *   Part D (EV-5): `kg init` on a project set up with the old gate retires it; doctor, kg_format 8, the format guard, ARTIFACTS_HASH.
 *   Part C (EV-4): fake git that sleeps, failing git, no daemon, a daemon with a failing search, a daemon that falls back
 *     to keywords or has no similarity field, a daemon slower than 2000 ms: one reason line, exit 0, fast, not repeated.
 * Marker files go to a temp TMPDIR; settings come from a temp HOME; the real Ollama is never called.
 */
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'fs';
import { createHash } from 'crypto';
import { createServer, type Server } from 'http';
import { spawn, spawnSync } from 'child_process';
import { dirname, join, resolve } from 'path';
import { fileURLToPath } from 'url';
import { makeRepo, gitc, GIT_ENV } from './fixtures/pr-git.js';
import { startTempDaemon } from './fixtures/pr-daemon.js';
import type { FakeOllamaControl } from './fake-ollama.js';
import { artifactsDir, artifactsHash, contentVersion } from '../src/artifacts.js';
import { buildPush, consultPush } from '../src/consult-push.js';
import { HOOK_KILL_MS, clockLine, clockPath, judgeClock, judgeLimits, preloadEnv, readClock, readTimeline, standInEnv, timelineEnv, type TimelineEvent } from './fixtures/hook-clock.js';
import { discoverProject } from '../src/project.js';
import { formatRefusal, initFormatRefusal } from '../src/sync/kg-format.js';
import { ARTIFACTS_HASH, KG_FORMAT } from '../src/version.js';
import { writeExe } from './fixtures/exe.js';
import { endInput } from './fixtures/child-input.js';
import { tempDir } from './fixtures/test-cleanup.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
/** The four consult-gate scripts (consult-push R-5); the installer's retired list holds these and later retirements. */
const GATE_SCRIPTS = ['kg-require-consult-before-edit.sh', 'kg-mark-consulted.sh', 'kg-mark-consulted-bash.sh', 'kg-clear-consulted-after-edit.sh'];
const CLI = join(ROOT, 'dist', 'cli.js');
let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

// ---------------------------------------------------------------- fake vectors with a known cosine
const DIM = 1024;
const basis = (k: number, s = 1): number[] => { const v = new Array<number>(DIM).fill(0); v[k] = s; return v; };
/** Search text (a path) -> e0 (or e500 for `zz/`); `[sim=S k=K]` content -> cosine S with e0. Anything else: fakeVector. */
function vectorFor(text: string): number[] | undefined {
  if (/^lib\//.test(text)) return basis(0);
  if (/^zz\//.test(text)) return basis(500);
  const m = /^\[sim=([0-9.]+) k=(\d+)\]/.exec(text);
  if (!m) return undefined;
  const s = Number(m[1]);
  const v = basis(0, s);
  v[Number(m[2])] = Math.sqrt(1 - s * s);
  return v;
}

// ---------------------------------------------------------------- scratch project + hook runner
const TMP = tempDir('kg-consult-push-');
const HOOK_TMP = join(TMP, 'hook-tmp');
const HOME = join(TMP, 'home');
process.env.TMPDIR = join(TMP, 'inproc-tmp'); // the in-process calls of buildPush write their marks folder under TMPDIR: inside this test's folder, not the machine's
mkdirSync(process.env.TMPDIR, { recursive: true });
mkdirSync(HOME, { recursive: true });
const markDir = join(HOOK_TMP, `claude-kg-hooks-${process.getuid!()}`);

/**
 * Async, not spawnSync (dogfood item 38, proven cause as item 36): the temp daemon closes an idle keep-alive socket after 5 s, and a
 * run of synchronous git calls (16 for the commits of Part A under load) blocks this process longer, so the next rpc reused the dead
 * socket and failed with ECONNRESET (3 of 4 copies of this test failed that way under 6 CPU burners).
 */
function gitAsync(cwd: string, args: string[], env: NodeJS.ProcessEnv = {}): Promise<{ status: number | null; stderr: string }> {
  return new Promise(done => {
    const c = spawn('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', ...args], { cwd, env: { ...process.env, ...GIT_ENV, ...env }, stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    c.stderr.on('data', x => { stderr += x; });
    c.on('close', status => done({ status, stderr }));
  });
}
async function commitAt(root: string, iso: string, message: string): Promise<void> {
  const add = await gitAsync(root, ['add', '-A']);
  if (add.status !== 0) throw new Error(`add failed: ${add.stderr}`);
  const r = await gitAsync(root, ['commit', '-q', '--allow-empty', '-m', message], { GIT_AUTHOR_DATE: iso, GIT_COMMITTER_DATE: iso });
  if (r.status !== 0) throw new Error(`commit failed: ${r.stderr}`);
}
function put(root: string, rel: string, text: string): void {
  mkdirSync(join(root, rel, '..'), { recursive: true });
  writeFileSync(join(root, rel), text);
}
function makeProject(label: string): { root: string; kgDir: string; cleanup: () => void } {
  const repo = makeRepo(`kg-cp-${label}-`);
  const kgDir = join(repo.root, '.knowledge-graph');
  put(repo.root, '.knowledge-graph/config.json', JSON.stringify({ project_id: `cp-${label}`, project_name: `cp-${label}` }));
  put(repo.root, 'lib/a.dart', 'a0\n');
  return { root: repo.root, kgDir, cleanup: repo.cleanup };
}

/** `verdict`/`clockMs`: the hook's own clock (scripts/fixtures/hook-clock.cjs), only for a run started with `delayMs`; verdict null = a good clock. */
interface HookRun { code: number; text: string; ms: number; out: string; verdict: string | null; clockMs: number; spawnedAt: number; delayMs: number; timeline: TimelineEvent[] }
let clockSeq = 0;
/** Every hook run (session, file, exit code, time, stdout, stderr): printed when a check fails, so a failure by chance keeps its evidence (dogfood item 38). */
const hookTrace: string[] = [];
/**
 * Async on purpose: the fake Ollama and the stub daemon live in this process and must keep answering while the hook runs.
 * A content check runs with no deadline, so a loaded machine (a parallel suite, a CI runner) cannot turn it into a timeout.
 * The slow-lookup checks run on the stand-in clock (`standin`, the clock file; hook-clock.cjs): the hook starts with START_DELAY_MS
 * already spent, and a `freeze N` line decides the limit of each wait, not the machine's speed. Only the check of a budget already
 * spent at the start runs with the real 2000 ms budget (`realBudget`).
 */
function hook(root: string, sessionId: string, file: string, o: { agent?: string; path?: string; realBudget?: boolean; delayMs?: number; standin?: string } = {}): Promise<HookRun> {
  const t0 = Date.now();
  return new Promise(done => {
    const clockFile = clockPath(TMP, `clock-${clockSeq++}`);
    const timelineFile = join(TMP, `${clockFile.split('/').pop()}.timeline.log`);
    const env = { ...process.env, HOME, CLAUDE_PROJECT_DIR: root, KG_SESSIONS_DIR: join(TMP, 'sessions'), TMPDIR: HOOK_TMP, ...(o.realBudget ? { KG_PUSH_BUDGET_MS: '' } : { KG_PUSH_NO_DEADLINE: '1' }), ...(o.path ? { PATH: o.path } : {}) };
    const child = spawn(process.execPath, [CLI, 'goal', 'pre-edit'], {
      cwd: root,
      env: o.standin !== undefined ? standInEnv(o.standin, START_DELAY_MS, timelineEnv(timelineFile, env))
        : o.delayMs === undefined ? env : timelineEnv(timelineFile, preloadEnv(clockFile, o.delayMs, env)),
    });
    let out = '';
    let err = '';
    let killed = false;
    child.stdout.on('data', c => { out += c; });
    child.stderr.on('data', c => { err += c; });
    // A content check has no kill timer: it ends when the hook exits (a slow git must not decide its result). Only a timed run
    // (`delayMs` or `standin`: the hook must exit by itself) is cut, after HOOK_KILL_MS: it then fails on its exit code.
    const killer = o.delayMs === undefined && o.standin === undefined ? undefined : setTimeout(() => { killed = true; child.kill('SIGKILL'); }, HOOK_KILL_MS);
    child.on('close', code => {
      if (killer) clearTimeout(killer);
      const verdict = o.delayMs === undefined ? null : judgeClock({ killed, clockFile, pid: child.pid! });
      const clockMs = readClock(clockFile)?.clockMs ?? Infinity;
      hookTrace.push(`${new Date().toISOString()} ${sessionId} ${file.replace(root, '')} exit=${code} ${Date.now() - t0}ms stdout=${JSON.stringify(out.slice(0, 400))} stderr=${JSON.stringify(err.slice(0, 600))}`);
      const line = out.trim().split('\n').filter(l => l.startsWith('{')).pop();
      let text = '';
      try { text = line ? JSON.parse(line).hookSpecificOutput?.additionalContext ?? '' : ''; } catch { /* no hook JSON */ }
      done({ code: code ?? -1, text, ms: Date.now() - t0, out, verdict, clockMs, spawnedAt: t0, delayMs: o.delayMs ?? 0, timeline: readTimeline(timelineFile) });
    });
    endInput(child, JSON.stringify({ session_id: sessionId, ...(o.agent ? { agent_id: o.agent } : {}), tool_name: 'Edit', tool_input: { file_path: file } }));
  });
}
/**
 * A git on PATH for the cases about the daemon's time limit: the two calls a hook makes once the file's ranking is cached
 * (the combined `rev-parse`, `for-each-ref`) answer at once with what the real git answered just now, so the budget is spent
 * on the daemon, not on the speed of git. Any other call is logged to `calls` and goes to the real git. `during` is shell text
 * run inside `for-each-ref`, before it answers.
 */
function instantGit(root: string, name: string, during = ''): { path: string; calls: () => string } {
  const realGit = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf-8' }).stdout.trim(); // an absolute path, found before the fake folder is on PATH: the fake must never call itself
  const real = (...a: string[]): string => spawnSync(realGit, ['-C', root, '-c', 'core.quotepath=off', ...a], { encoding: 'utf-8' }).stdout;
  const dir = join(TMP, `instantgit-${name}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'prefix'), real('rev-parse', '--is-inside-work-tree', '--is-shallow-repository', '--show-prefix'));
  writeFileSync(join(dir, 'tips'), real('for-each-ref', '--format=%(objectname)', 'refs/heads', 'refs/remotes', 'refs/tags'));
  const calls = join(dir, 'calls');
  writeFileSync(calls, '');
  writeExe(join(dir, 'git'), `#!/bin/sh\ncase "$*" in\n  --version) exit 0;;\n  *" rev-parse --is-inside-work-tree --is-shallow-repository --show-prefix") cat "${dir}/prefix"; exit 0;;\n  *" for-each-ref "*) ${during}cat "${dir}/tips"; exit 0;;\nesac\necho "$*" >> "${calls}"\nexec "${realGit}" "$@"\n`);
  return { path: `${dir}:${process.env.PATH}`, calls: () => readFileSync(calls, 'utf-8').trim() };
}
/** The time "already spent before the lookup" of a stand-in run, and the preload's start delay of a run with `delayMs`. */
const START_DELAY_MS = 600;
const HOUR = 3_600_000;
/**
 * A replacement for Date.now for a run of buildPush whose budget must end by a jump, not by the speed of git: the first read
 * (buildPush's own, when it sets the deadline) is the real time, so the deadline is 2 s ahead; every later read is one hour
 * before that start until `flag` exists (so each git call gets an hour's limit) and 60 s after it from then on (the deadline has passed).
 */
function clockJumpingAfter(realNow: () => number, flag: string): () => number {
  const t0 = realNow();
  let first = true;
  return () => { if (first) { first = false; return t0; } return existsSync(flag) ? t0 + 60_000 : t0 - HOUR; };
}
/** A clock file for one stand-in run, holding `lines` before the hook starts. */
function standinFile(name: string, lines = ''): string {
  const f = join(TMP, `standin-${name}-${clockSeq++}.txt`);
  writeFileSync(f, lines);
  return f;
}
/** A timed check's failure text: the judge's verdict when there is one, then where the time went (clockLine), then what the hook said. */
const clockDetail = (r: HookRun): string => `${r.verdict ? `${r.verdict} | ` : ''}${clockLine({ spawnedAt: r.spawnedAt, clockMs: r.clockMs, delayMs: r.delayMs, timeline: r.timeline })}: ${r.text}`;
// the reason lines of the Push item: plain lines two spaces in, naming a failed part of the lookup
const pushLines = (t: string): string[] => t.split('\n').filter(l => /^ {2}(no KG daemon running|lookup timed out|git timed out|git failed|KG daemon failed|KG search )/.test(l)).map(l => l.trim());
const waitFor = async (cond: () => boolean, ms = 20_000): Promise<boolean> => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (cond()) return true; await sleep(200); }
  return cond();
};

// ---------------------------------------------------------------- the scratch repositories ignore what kg init ignores (R-1)
function partIgnore(): void {
  console.error('\n📋 R-1: a scratch repository ignores the daemon\'s files');
  const p = makeProject('ignore');
  const at = ['', 'sub/proj/'];
  const rels = (names: string[]): string[] => at.flatMap(dir => names.map(n => `${dir}.knowledge-graph/${n}`));
  const hidden = rels(['data/.write-1.tmp', 'logs/daemon.log', 'daemon.pid', 'daemon.port']);
  const kept = rels(['config.json', 'settings.json', 'sync/chunks/a.json']);
  const ignored = (rel: string): boolean => spawnSync('git', ['check-ignore', '-q', rel], { cwd: p.root }).status === 0;
  assert(hidden.every(ignored), 'R-1: data/, logs/ and daemon.* are ignored, also for a project in a subfolder', hidden.filter(f => !ignored(f)).join(' '));
  assert(!kept.some(ignored), 'R-1: config.json, settings.json and sync/ are not ignored', kept.filter(ignored).join(' '));
  p.cleanup();
}

// ---------------------------------------------------------------- the session-start clean-up of kg prime (hook-dead-chain R-16)
function partPrimeMarks(): void {
  console.error('\n📋 R-16: kg prime removes exactly the marks of its source (no daemon)');
  const p = makeProject('marks');
  const tmp = join(TMP, 'marks-tmp');
  const dir = join(tmp, `claude-kg-hooks-${process.getuid!()}`);
  const shown = ['kg-pushed-X', 'kg-pushed-X-a1', 'kg-shell-pushed-X', 'kg-shell-pushed-X-a1', 'kg-modules-seen-X', 'kg-modules-seen-X-a1'];
  const rest = ['kg-domains-checked-X', 'kg-session-reminder-X', 'kg-domains-checked-X-a1', 'kg-shell-start-X-t1'];
  const others = ['kg-pushed-Y', 'kg-domains-checked-Y', 'kg-shell-start-Y-t1'];
  const all = [...shown, ...rest, ...others];
  const prime = (source: string): { code: number | null; left: string; err: string } => {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    for (const m of all) writeFileSync(join(dir, m), '{}');
    const r = spawnSync(process.execPath, [CLI, 'prime'], {
      cwd: p.root, input: JSON.stringify({ session_id: 'X', source }), encoding: 'utf-8',
      env: { ...process.env, HOME, CLAUDE_PROJECT_DIR: p.root, KG_SESSIONS_DIR: join(TMP, 'sessions'), TMPDIR: tmp },
    });
    return { code: r.status, left: readdirSync(dir).sort().join(' '), err: r.stderr };
  };
  const without = (gone: string[]): string => all.filter(m => !gone.includes(m)).sort().join(' ');
  const cases: Array<[string, string[]]> = [
    ['startup', [...shown, ...rest]],
    ['resume', [...shown, ...rest]],
    ['compact', shown],
    ['clear', ['kg-domains-checked-X']],
  ];
  for (const [source, gone] of cases) {
    const r = prime(source);
    assert(r.code === 0 && r.left === without(gone), `R-16: ${source} removes exactly its marks`, `exit ${r.code} left: ${r.left} ${r.err.slice(-200)}`);
  }
  // the clean-up comes first: it has happened even when the rest of kg prime fails
  put(p.root, '.knowledge-graph/state/goals/X.json', JSON.stringify({ goal: 'g', issue_ref: 1, session_id: 'X' })); // prime throws on it
  const broken = prime('startup');
  assert(broken.code !== 0 && broken.left === without([...shown, ...rest]), 'R-16: a kg prime that fails after reading its input has still removed the marks', `exit ${broken.code} left: ${broken.left}`);
  p.cleanup();
}

// ---------------------------------------------------------------- Part A + B + keyword/hang cases: real daemon
async function partDaemon(): Promise<void> {
  console.error('\n📋 Part A/B: block, silences, dedupe, cleanup (temp daemon + fake Ollama)');
  const p = makeProject('d');
  const control: FakeOllamaControl = { vectorFor };
  const d = await startTempDaemon(p.root, control);
  // a connected client (this process) keeps the daemon from its 60 s idle shutdown while the test runs
  await fetch(`${d.url}/rpc/connect`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ session_id: d.sessionId, pid: process.pid }) });
  const call = (method: string, params: Record<string, unknown>) => d.rpc(method, params) as Promise<any>;
  const store = (category: string, summary: string, content: string) => call('knowledge_store', { content, metadata: { summary, keywords: ['cp', 'test'], domain: 'cp-test', category, importance: 'medium' } });
  const decide = (summary: string, content: string) => call('decision_record', { content, summary, domain: 'cp-test', keywords: ['cp', 'test'], importance: 'medium', work: ['none'] });
  const anchor = (ref: string) => call('state_set_context', { focus: 'cp test', current_issue: ref });
  const id8 = (r: { id: string }) => r.id.slice(0, 8);
  const file = join(p.root, 'lib', 'a.dart');
  try {
    // unanchored chunks first: hits around the floor, a graph neighbour, 55 fillers so the neighbour is outside the top 50
    const h1 = await store('fact', 'Hit one', '[sim=0.8 k=1] hit one text');
    const h2 = await store('fact', 'Hit at the floor', '[sim=0.5501 k=2] hit two text');
    const h3 = await store('fact', 'Hit below the floor', '[sim=0.549 k=3] hit three text');
    const g = await store('fact', 'Graph neighbour only', 'graph neighbour text, no vector of its own');
    await call('knowledge_link', { source_id: h1.id, target_id: g.id, relation: 'relates_to' });
    // (similarity 0.1: they outrank the neighbour in the vector search, but not in the combined score)
    for (let i = 0; i < 55; i++) await store('fact', `Filler ${i}`, `[sim=0.1 k=${10 + i}] filler ${i}`);

    const q = await call('knowledge_query', { query: 'lib/new.dart' });
    const byId = new Map<string, any>((q.chunks ?? []).map((c: any) => [c.id, c]));
    assert(byId.get(h1.id)?.similarity !== undefined && Math.abs(byId.get(h1.id).similarity - 0.8) < 1e-3, 'T-2.1: knowledge_query returns the cosine similarity of a vector hit', JSON.stringify(byId.get(h1.id)?.similarity));
    assert(byId.has(g.id) && byId.get(g.id).similarity === undefined, 'T-2.1: a graph-expansion hit has no similarity field');

    // S1: a file with no history; only hits, at or above the floor
    const s1 = (await hook(p.root, 'S1', join(p.root, 'lib', 'new.dart')));
    assert(s1.code === 0 && s1.text.startsWith('<kg hook="edit">\nPush: lib/new.dart\n  '), 'EV-2: no bead, hits only', s1.text);
    assert(s1.text.includes(id8(h1)) && s1.text.includes('(0.80)'), 'EV-2: the 0.80 hit shows with 2 decimals');
    assert(s1.text.includes(id8(h2)) && s1.text.includes('(0.55)'), 'EV-2: similarity 0.5501 (just above the floor) shows');
    assert(!s1.text.includes(id8(h3)), 'EV-2: similarity 0.549 (just below the floor) does not show');
    assert(!s1.text.includes(id8(g)), 'EV-2: a graph-expansion hit (no similarity) is never shown');
    assert(s1.text.indexOf(id8(h1)) < s1.text.indexOf(id8(h2)), 'EV-2: hits best first');

    await store('fact', 'Hit four', '[sim=0.7 k=4] hit four text');
    await store('fact', 'Hit five', '[sim=0.6 k=5] hit five text');

    // beads with a known ranking: A 3 commits, B 2, C 1 (each only lib/a.dart), D 1 commit with 3 other files
    const beads: Record<string, string> = {};
    for (const [k, t] of [['A', 'Top bead A'], ['B', 'Second bead B'], ['C', 'Third bead C'], ['D', 'Fourth bead D']] as const) beads[k] = (await call('issue_create', { title: t, description: `bead ${k} for the consult push test` })).issue_ref;
    let n = 0;
    const edit = async (ref: string, extra: string[] = []): Promise<void> => {
      put(p.root, 'lib/a.dart', `a${++n}\n`);
      for (const e of extra) put(p.root, e, `${e}${n}\n`);
      await commitAt(p.root, `2026-12-11T${String(9 + n).padStart(2, '0')}:00:00+00:00`, `feat: ${ref} change ${n}\n\nRefs: ${ref}`);
    };
    gitc(p.root, 'add', '-A'); // the scaffold
    await commitAt(p.root, '2026-12-11T08:00:00+00:00', 'chore: scaffold');
    await edit(beads.A); await edit(beads.A); await edit(beads.A); await edit(beads.B); await edit(beads.B); await edit(beads.C);
    await edit(beads.D, ['lib/d1.dart', 'lib/d2.dart', 'lib/d3.dart']);
    const synced = (ref: string): boolean => { const dir = join(p.kgDir, 'sync', 'chunks'); return existsSync(dir) && readdirSync(dir).some(f => { try { return JSON.parse(readFileSync(join(dir, f), 'utf-8')).issue_ref === ref; } catch { return false; } }); };
    assert(await waitFor(() => Object.values(beads).every(synced)), 'the beads reach the sync folder');

    // decisions and rules on A (4, plus a fact), one decision on B; D4 also has a 0.9 similarity to the search text
    await anchor(beads.A);
    const d1 = await decide('A decision one', 'decision one text'); await sleep(15);
    const d2 = await store('rule', 'A rule two', 'rule two text'); await sleep(15);
    const d3 = await decide('A decision three', 'decision three text'); await sleep(15);
    const d4 = await store('rule', 'A rule four', '[sim=0.9 k=6] rule four text'); await sleep(15);
    await store('fact', 'A plain fact', 'plain fact text');
    await anchor(beads.B);
    const db = await decide('B decision', 'b decision text');
    await anchor(beads.A);

    const s2 = (await hook(p.root, 'S2', file));
    const t2 = s2.text;
    assert(s2.code === 0 && t2.startsWith('<kg hook="edit">\nPush: lib/a.dart\n  '), 'EV-2: the block heading and the beads section', t2);
    const pos = (s: string) => t2.indexOf(s);
    assert(pos(beads.A) >= 0 && pos(beads.A) < pos(beads.B) && pos(beads.B) < pos(beads.C), 'EV-2: beads A, B, C in ranking order');
    assert(!t2.includes(beads.D), 'EV-2: the 4th bead is cut (3 beads at most)');
    assert(t2.includes('Top bead A') && t2.includes('Second bead B'), 'EV-2: bead titles from the daemon');
    assert(t2.includes(id8(d4)) && t2.includes(id8(d3)) && t2.includes(id8(d2)) && !t2.includes(id8(d1)), 'EV-2: 3 decisions or rules of the top bead, the oldest cut');
    assert(pos(id8(d4)) < pos(id8(d3)) && pos(id8(d3)) < pos(id8(d2)), 'EV-2: linked chunks newest first');
    assert(t2.includes(id8(db)) && pos(id8(db)) > pos(beads.B) && pos(id8(db)) < pos(beads.C), 'EV-2: the second bead shows its own decision under it');
    assert(!t2.includes('A plain fact'), 'EV-2: only decisions and rules under a bead (a fact is left out)');
    assert(t2.split(id8(d4)).length === 2, 'EV-2: no chunk twice (D4 has similarity 0.9 and is already under its bead)');
    const hitLines = t2.split('\n').filter(l => /^  [0-9a-f]{8} \w+: .* \(\d\.\d\d\)$/.test(l));
    assert(hitLines.length === 3, 'EV-2: 3 search hits at most', t2);
    assert((hitLines[0] ?? '').includes('(0.80)') && (hitLines[1] ?? '').includes('(0.70)') && (hitLines[2] ?? '').includes('(0.60)'), 'EV-2: the best 3 by similarity (0.5501 is cut by the limit)');
    assert(!t2.includes(id8(g)), 'EV-2: still no graph-expansion hit');

    // refuted and archived decisions linked to the top bead are left out; a newer valid one still shows (T-3.7)
    const dRef = await decide('A refuted decision', 'refuted decision text'); await sleep(15);
    await call('knowledge_validate', { id: dRef.id, action: 'refute', evidence: 'test', evidence_kind: 'reality' });
    const dArc = await call('knowledge_store', { content: 'archived rule text', metadata: { summary: 'An archived rule', keywords: ['cp', 'test'], domain: 'cp-test', category: 'rule', importance: 'medium', tags: ['archived'] } }); await sleep(15);
    const dNew = await decide('A newer valid decision', 'newer valid decision text');
    const shownA = (await call('issue_show', { issue_ref: beads.A })).linked as any[];
    assert(shownA.find(c => c.id === dRef.id)?.lifecycle === 'refuted' && shownA.find(c => c.id === dArc.id)?.tags.includes('archived'), 'EV-2: issue_show linked carries lifecycle and tags', JSON.stringify(shownA.map(c => [c.id.slice(0, 8), c.lifecycle, c.tags])));
    const t2b = (await hook(p.root, 'S2', file)).text; // the block changed since s2, so it shows again; Part B then repeats this one
    assert(!t2b.includes(id8(dRef)) && !t2b.includes(id8(dArc)), 'EV-2: a refuted and an archived chunk of the top bead are not shown', t2b);
    assert(t2b.includes(id8(dNew)) && t2b.includes(id8(d4)) && t2b.includes(id8(d3)) && !t2b.includes(id8(d2)), 'EV-2: the 3 newest valid ones show (newer valid, D4, D3)', t2b);

    // a decision that another decision supersedes is marked by issue_show and left out of the block (R-10)
    const dSup = await decide('A superseded decision', 'superseded decision text'); await sleep(15);
    const dSucc = await call('decision_record', { content: 'successor decision text', summary: 'A successor decision', domain: 'cp-test', keywords: ['cp', 'test'], importance: 'medium', work: ['none'], supersedes_id: dSup.id });
    const shownS = (await call('issue_show', { issue_ref: beads.A })).linked as any[];
    assert(shownS.find(c => c.id === dSup.id)?.superseded === true && shownS.find(c => c.id === dSucc.id)?.superseded === undefined, 'EV-10: issue_show marks the superseded decision, not its successor', JSON.stringify(shownS.map(c => [c.id.slice(0, 8), c.superseded])));
    const t2c = (await hook(p.root, 'S2', file)).text;
    assert(!t2c.includes(id8(dSup)) && t2c.includes(id8(dSucc)), 'EV-10: the pre-edit block leaves out the superseded decision and shows its successor', t2c);

    // ---- Part B: silences, dedupe
    console.error('\n📋 Part B: silences, dedupe, a changed block, another agent, the cleanup script');
    assert((await hook(p.root, 'S2', file)).text === '', 'EV-3: the identical block for the same agent and file is not shown twice');
    const other = (await hook(p.root, 'S2', file, { agent: 'ag1' }));
    assert(other.text.includes('Push: lib/a.dart'), 'EV-3: the same file from another agent_id is shown', other.text);
    assert((await hook(p.root, 'S2', file, { agent: 'ag1' })).text === '', 'EV-3: and not again to that agent');
    await store('rule', 'A rule five', 'rule five text');
    const changed = (await hook(p.root, 'S2', file));
    assert(changed.text.includes('Push: lib/a.dart') && changed.text.includes('A rule five'), 'EV-3: a changed block is shown again', changed.text);
    assert((await hook(p.root, 'S3', join(p.root, 'zz', 'none.txt'))).text === '', 'EV-3: a file with nothing relevant adds no text');
    assert((await hook(p.root, 'S3', join(p.root, 'node_modules', 'x', 'y.js'))).text === '', 'EV-3: an exempt path adds no text');
    const outside = join(TMP, 'outside', 'o.ts');
    mkdirSync(dirname(outside), { recursive: true });
    assert((await hook(p.root, 'S3', outside)).text === '', 'EV-3: a file outside the project adds no text');
    assert(existsSync(join(markDir, 'kg-pushed-S2')) && existsSync(join(markDir, 'kg-pushed-S2-ag1')), 'R-3: the record is one file per agent in the hook marks folder');
    const rec = JSON.parse(readFileSync(join(markDir, 'kg-pushed-S2'), 'utf-8'));
    assert(typeof rec.blocks?.['lib/a.dart'] === 'string' && rec.blocks['lib/a.dart'].length > 8, 'R-3: it holds a hash of the block per file', JSON.stringify(rec));

    // cleanup script (generated by setup-hooks.sh)
    const hp = mkdtempSync(join(TMP, 'hooks-proj-'));
    mkdirSync(join(hp, '.knowledge-graph'), { recursive: true });
    writeFileSync(join(hp, '.knowledge-graph', 'config.json'), JSON.stringify({ version: 1, project_id: 'cp-hooks', project_name: 'cp-hooks' }) + '\n');
    // async: setup-hooks.sh takes seconds under load, and the daemon of this part is alive (see gitAsync)
    const inst = await new Promise<{ status: number | null; text: string }>(done => {
      const c = spawn('bash', [join(ROOT, 'scripts', 'setup-hooks.sh')], { cwd: hp, stdio: ['ignore', 'pipe', 'pipe'] });
      let text = '';
      c.stdout.on('data', x => { text += x; }); c.stderr.on('data', x => { text += x; });
      c.on('close', status => done({ status, text }));
    });
    assert(inst.status === 0, 'setup-hooks.sh installs the hooks into a temp project', inst.text.slice(-300));
    // a session start is `kg prime`'s clean-up (hook-dead-chain R-16); the other two events are the script's
    const cleanup = (payload: Record<string, string>) => {
      const start = payload.hook_event_name === 'SessionStart';
      return spawnSync(start ? process.execPath : 'bash', start ? [CLI, 'prime'] : [join(hp, '.claude', 'hooks', 'kg-session-end-cleanup.sh')], {
        cwd: hp, input: JSON.stringify(payload), encoding: 'utf-8', env: { ...process.env, HOME, CLAUDE_PROJECT_DIR: hp, KG_SESSIONS_DIR: join(TMP, 'sessions'), TMPDIR: HOOK_TMP },
      });
    };
    const mk = (name: string) => writeFileSync(join(markDir, name), '{}');
    const has = (name: string) => existsSync(join(markDir, name));
    mk('kg-pushed-X'); mk('kg-pushed-X-a1'); mk('kg-pushed-Y'); mk('kg-domains-checked-X');
    cleanup({ hook_event_name: 'SubagentStop', session_id: 'X', agent_id: 'a1' });
    assert(!has('kg-pushed-X-a1') && has('kg-pushed-X') && has('kg-pushed-Y'), 'EV-3: SubagentStop removes that agent\'s record only');
    mk('kg-pushed-X-a1');
    cleanup({ hook_event_name: 'SessionStart', session_id: 'X', source: 'compact' });
    assert(!has('kg-pushed-X') && !has('kg-pushed-X-a1'), 'EV-3: a compact start removes the session\'s records (lead and agents)');
    assert(has('kg-domains-checked-X') && has('kg-pushed-Y'), 'EV-3: and keeps every other mark, and other sessions\' records');
    mk('kg-pushed-X'); mk('kg-pushed-X-a1');
    cleanup({ hook_event_name: 'SessionEnd', session_id: 'X' });
    assert(!has('kg-pushed-X') && !has('kg-pushed-X-a1') && !has('kg-domains-checked-X'), 'EV-3: SessionEnd removes the record with the other marks');
    mk('kg-pushed-X'); mk('kg-domains-checked-X');
    cleanup({ hook_event_name: 'SessionStart', session_id: 'X', source: 'startup' });
    assert(!has('kg-pushed-X') && !has('kg-domains-checked-X') && has('kg-pushed-Y'), 'EV-3: a startup start removes the record with the other marks');
    mk('kg-pushed-X');
    cleanup({ hook_event_name: 'SessionStart', session_id: 'X', source: 'clear' });
    assert(has('kg-pushed-X'), 'EV-3: a clear start leaves it (a new session id starts with an empty record anyway)');

    // knowle-qvvk5bf R-9, E-8: the shell hook's own record and its leftover start marks
    mk('kg-shell-pushed-X'); mk('kg-shell-pushed-X-ag1'); mk('kg-shell-pushed-Y'); mk('kg-shell-start-X-t1'); mk('kg-shell-start-Y-t1'); mk('kg-domains-checked-X');
    cleanup({ hook_event_name: 'SubagentStop', session_id: 'X', agent_id: 'ag1' });
    assert(!has('kg-shell-pushed-X-ag1') && has('kg-shell-pushed-X') && has('kg-shell-pushed-Y') && has('kg-shell-start-X-t1'), 'E-8: SubagentStop of ag1 removes kg-shell-pushed-X-ag1 only');
    mk('kg-shell-pushed-X-ag1');
    cleanup({ hook_event_name: 'SessionStart', session_id: 'X', source: 'compact' });
    assert(!has('kg-shell-pushed-X') && !has('kg-shell-pushed-X-ag1') && has('kg-shell-pushed-Y') && has('kg-domains-checked-X'), 'R-9: a compact start removes the session\'s shell records (lead and agents) and keeps the other marks');
    mk('kg-shell-pushed-X'); mk('kg-shell-pushed-X-ag1');
    cleanup({ hook_event_name: 'SessionEnd', session_id: 'X' });
    assert(!has('kg-shell-pushed-X') && !has('kg-shell-pushed-X-ag1') && !has('kg-shell-start-X-t1'), 'E-8: SessionEnd of X removes its shell records and a leftover start mark');
    assert(has('kg-shell-start-Y-t1') && has('kg-shell-pushed-Y'), 'E-8: and keeps the start mark and the record of another session');
    mk('kg-shell-pushed-X'); mk('kg-shell-start-X-t2');
    cleanup({ hook_event_name: 'SessionStart', session_id: 'X', source: 'startup' });
    assert(!has('kg-shell-pushed-X') && !has('kg-shell-start-X-t2') && has('kg-shell-pushed-Y'), 'R-9: a startup start removes the session\'s shell record and leftover marks');

    // ---- Part C with the real daemon: keyword-only fallback, then the daemon slower than the budget
    console.error('\n📋 Part C (real daemon): keyword-only fallback and a daemon slower than 2000 ms');
    // new files, so their search texts are not in the daemon's embedding cache
    await edit(beads.A, ['lib/b.dart']);
    await edit(beads.A, ['lib/c.dart']);
    const fileB = join(p.root, 'lib', 'b.dart');
    const fileC = join(p.root, 'lib', 'c.dart');
    control.failEmbed = true;
    // A failed search, not a slow one: it runs with the long test budget (the 2500 ms bound is checked by the slow cases).
    const kw = (await hook(p.root, 'K1', fileB));
    assert(kw.code === 0 && pushLines(kw.text).length === 1 && pushLines(kw.text)[0].includes('fell back to keywords'), 'EV-4: a keyword-only fallback gives one reason line', kw.text);
    assert(kw.text.includes(beads.A), 'EV-4: the beads found before the failure are still shown', kw.text);
    control.failEmbed = false;
    const ok = (await hook(p.root, 'K1', fileB));
    assert(pushLines(ok.text).length === 0 && ok.text.includes('Push: lib/b.dart'), 'EV-4: a lookup that succeeds again shows its block and no reason', ok.text);
    // Rank c.dart once (another session, embedding failing so the daemon caches no vector for its search text): the
    // timed call then spends its budget on the hung embedding, not on a cold git walk of a loaded machine.
    control.failEmbed = true;
    await hook(p.root, 'K2warm', fileC);
    control.failEmbed = false;
    control.hangEmbed = true;
    const clockK2 = standinFile('k2');
    const quick = instantGit(p.root, 'k2', `echo "freeze 1000" >> "${clockK2}"; `);
    const hang = (await hook(p.root, 'K2', fileC, { standin: clockK2, path: quick.path }));
    assert(quick.calls() === '', 'EV-4: the timed call made no git call but the two of a cached ranking', quick.calls());
    assert(hang.code === 0 && pushLines(hang.text).join('|') === 'lookup timed out', 'EV-4: a daemon that does not answer in time (hung Ollama) gives one line and exit 0', clockDetail(hang));
    assert(judgeLimits(hang.timeline, 1000) === null, 'EV-4: each call got the time left of the budget, and none started after the cut one (hung Ollama)', `${judgeLimits(hang.timeline, 1000)} | ${clockDetail(hang)}`);
    control.hangEmbed = false;
  } finally {
    if (failed > 0) { try { console.error(`--- daemon.log (tail) ---\n${readFileSync(join(p.kgDir, 'logs', 'daemon.log'), 'utf-8').split('\n').slice(-25).join('\n')}`); } catch { /* no log */ } }
    await d.stop();
    p.cleanup();
  }
}

// ---------------------------------------------------------------- Part C: no daemon, stub daemon, fake git
async function partFailures(): Promise<void> {
  console.error('\n📋 Part C: failures with no goal and no packet (no daemon, a stub daemon, a fake git)');
  const p = makeProject('f');
  put(p.root, '.knowledge-graph/sync/chunks/kg-x1.json', JSON.stringify({ issue_ref: 'kg-x1', summary: 'Stub bead from the sync folder', issue_status: 'open' }));
  gitc(p.root, 'add', '-A');
  await commitAt(p.root, '2026-12-11T08:00:00+00:00', 'chore: scaffold');
  put(p.root, 'lib/a.dart', 'a1\n');
  await commitAt(p.root, '2026-12-11T09:00:00+00:00', 'feat: x1\n\nRefs: kg-x1');
  // a second bead on the same file (M4: one bead the daemon does not know must not fail the others)
  put(p.root, '.knowledge-graph/sync/chunks/kg-x2.json', JSON.stringify({ issue_ref: 'kg-x2', summary: 'Second stub bead', issue_status: 'open' }));
  put(p.root, 'lib/a.dart', 'a2\n');
  put(p.root, 'lib/a2.dart', 'a2\n');
  await commitAt(p.root, '2026-12-11T09:30:00+00:00', 'feat: x2\n\nRefs: kg-x2');
  const file = join(p.root, 'lib', 'a.dart');
  const portFile = join(p.kgDir, 'daemon.port');

  // no daemon: the title comes from the sync folder, one reason line, not repeated
  const nd = (await hook(p.root, 'F1', file));
  assert(nd.code === 0 && nd.text.includes('kg-x1 Stub bead from the sync folder'), 'EV-2: with no daemon the bead titles come from the sync folder', nd.text);
  assert(pushLines(nd.text).join('|') === 'no KG daemon running', 'EV-4: no daemon gives exactly one reason line', nd.text);
  assert((await hook(p.root, 'F1', file)).text === '', 'EV-4: the same reason (and the same block) is not repeated to the same agent');

  // a stub daemon
  let mode: 'ok' | 'searcherr' | 'nosim' | 'slow' | 'notfound' | 'foreign' | 'oldserver' = 'ok';
  const methods: string[] = [];
  let lastQuery: Record<string, unknown> = {};
  const held: (() => void)[] = []; // the answers a slow daemon holds until the hook has ended
  const server: Server = createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      let method = '';
      let params: Record<string, any> = {};
      try { const j = JSON.parse(body); method = j.method; params = j.params ?? {}; } catch { /* not JSON */ }
      // M3: the hook asks /health first and compares project_id with this project's (makeProject('f') = cp-f)
      if (req.url === '/health') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ status: 'ok', project_id: mode === 'foreign' ? 'some-other-project' : 'cp-f' })); return; }
      const reply = (result: unknown, error?: { message: string }) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(error ? { jsonrpc: '2.0', id: 1, error } : { jsonrpc: '2.0', id: 1, result })); };
      if (method) methods.push(method);
      if (method === 'knowledge_query') lastQuery = params;
      if (method === 'issue_briefs' && mode === 'oldserver') return reply(undefined, { message: 'Unknown method: issue_briefs' });
      // M4: in 'notfound' mode the daemon does not know kg-x1 yet (pulled, not imported); kg-x2 has a decision
      if (method === 'issue_briefs') {
        const refs = (params.issue_refs ?? []) as string[];
        if (mode === 'notfound') {
          return reply({
            beads: refs.filter(r => r !== 'kg-x1').map(r => ({ issue_ref: r, title: 'Title two from the daemon', linked: [{ id: 'dddddddd-9999', category: 'decision', summary: 'Decision of bead two', created_at: '2026-12-11T10:00:00Z' }] })),
            missing: refs.filter(r => r === 'kg-x1'),
          });
        }
        return reply({ beads: refs.map(r => ({ issue_ref: r, title: 'Title from the daemon', linked: [] })), missing: [] });
      }
      if (mode === 'searcherr') return reply(undefined, { message: 'search exploded' });
      if (mode === 'nosim') return reply({ total: 1, chunks: [{ id: 'aaaaaaaa-1111', metadata: { category: 'fact', summary: 'no similarity field' } }] });
      if (mode === 'slow') { held.push(() => reply({ total: 0, chunks: [] })); return; } // answered after the hook has ended
      reply({ total: 1, chunks: [{ id: 'bbbbbbbb-2222', metadata: { category: 'fact', summary: 'stub hit' }, similarity: 0.9 }] });
    });
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', () => r()));
  writeFileSync(portFile, String((server.address() as { port: number }).port));
  try {
    const okRun = (await hook(p.root, 'F2', file));
    assert(methods.filter(m => m === 'issue_briefs').length === 1 && !methods.includes('issue_show'), 'R-5: the edit hook sends ONE issue_briefs request for its beads and no issue_show', methods.join(','));
    assert(okRun.text.includes('kg-x1 Title from the daemon') && okRun.text.includes('bbbbbbbb') && pushLines(okRun.text).length === 0, 'EV-2: a stub daemon: the daemon title and a hit, no reason line', okRun.text);
    mode = 'nosim';
    const ns = (await hook(p.root, 'F3', file));
    assert(pushLines(ns.text).join('|') === 'KG search fell back to keywords (Ollama down?)' && !ns.text.includes('aaaaaaaa'), 'EV-2/EV-4: a reply without the similarity field is a failed search and shows no hit', ns.text);
    mode = 'searcherr';
    const se = (await hook(p.root, 'F4', file));
    assert(se.code === 0 && pushLines(se.text).join('|') === 'KG search failed' && se.text.includes('kg-x1'), 'EV-4: a failing search gives one line and keeps the beads', se.text);
    mode = 'slow';
    // `for-each-ref` takes 1.6 s: a slow git changes nothing, the clock stands while the daemon is asked
    const clockF5 = standinFile('f5');
    const quickF = instantGit(p.root, 'f5', `echo "freeze 1000" >> "${clockF5}"; sleep 1.6; `);
    const sl = (await hook(p.root, 'F5', file, { standin: clockF5, path: quickF.path }));
    for (const answer of held.splice(0)) answer();
    assert(quickF.calls() === '', 'EV-4: the timed call made no git call but the two of a cached ranking', quickF.calls());
    assert(sl.code === 0 && pushLines(sl.text).join('|') === 'lookup timed out', 'EV-4: a daemon that does not answer in time gives one line and exit 0', clockDetail(sl));
    assert(judgeLimits(sl.timeline, 1000) === null, 'EV-4: each call got the time left of the budget, and none started after the cut one (slow daemon)', `${judgeLimits(sl.timeline, 1000)} | ${clockDetail(sl)}`);

    mode = 'ok';
    await hook(p.root, 'F6', file);
    assert((lastQuery.filters as { limit?: number } | undefined)?.limit === undefined, 'L5: the push search sets no limit (the default 25 cuts after the similarity filter, not by combined score first)', JSON.stringify(lastQuery));
    assert(existsSync(markDir) && (statSync(markDir).mode & 0o777) === 0o700, 'L5: the hook marks folder is created with mode 0700', (statSync(markDir).mode & 0o777).toString(8));

    mode = 'notfound';
    const nf = (await hook(p.root, 'F7', file));
    assert(nf.code === 0 && pushLines(nf.text).length === 0, 'M4: one bead the daemon does not know adds no reason line', nf.text);
    assert(nf.text.includes('kg-x1 Stub bead from the sync folder'), 'M4: the unknown bead keeps its sync title', nf.text);
    assert(nf.text.includes('kg-x2 Title two from the daemon') && nf.text.includes('decision dddddddd: Decision of bead two'), 'M4: the other bead still gets its daemon title and its decision', nf.text);

    mode = 'oldserver';
    const old = (await hook(p.root, 'F9', file));
    assert(old.text.includes('kg-x1 Stub bead from the sync folder') && !old.text.includes('decision') && pushLines(old.text).includes('KG daemon failed'), 'R-7 E-6: a server without issue_briefs (Unknown method) gives the sync titles, no decision line and `KG daemon failed`', old.text);

    // E-5: a file whose commits name no bead has no beads to ask about: no issue_briefs request
    put(p.root, 'lib/free.dart', 'f0\n');
    await commitAt(p.root, '2026-12-11T10:00:00+00:00', 'chore: unlinked');
    methods.length = 0;
    mode = 'ok';
    await hook(p.root, 'F10', join(p.root, 'lib', 'free.dart'));
    assert(!methods.includes('issue_briefs') && !methods.includes('issue_show'), 'E-5: a ranking with no beads sends no bead request', methods.join(','));

    mode = 'foreign';
    const fo = (await hook(p.root, 'F8', file));
    assert(pushLines(fo.text).join('|') === 'no KG daemon running' && !fo.text.includes('bbbbbbbb') && !fo.text.includes('Title from the daemon'), "M3: a daemon of another project (project_id differs) is 'no KG daemon running' and its hits never show", fo.text);
  } finally {
    server.closeAllConnections?.();
    await new Promise<void>(r => server.close(() => r()));
    rmSync(portFile, { force: true });
  }

  // M3: a port file left behind by a dead daemon (nothing listens there)
  writeFileSync(portFile, '1');
  const stale = (await hook(p.root, 'F9', file));
  assert(pushLines(stale.text).join('|') === 'no KG daemon running', "M3: a stale port file is 'no KG daemon running'", stale.text);
  rmSync(portFile, { force: true });

  // M6: the per-file ranking is cached under the ref tips; a git that logs its calls shows when the history is walked
  const realGit = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf-8' }).stdout.trim();
  const logBin = join(TMP, 'loggit');
  const gitLog = join(TMP, 'git-calls.log');
  mkdirSync(logBin, { recursive: true });
  writeExe(join(logBin, 'git'), `#!/bin/sh\necho "$*" >> "${gitLog}"\nexec ${realGit} "$@"\n`);
  const logPath = `${logBin}:${process.env.PATH}`;
  const walks = (): number => (existsSync(gitLog) ? readFileSync(gitLog, 'utf-8').split('\n').filter(l => l.includes('--follow')).length : 0);
  const file2 = join(p.root, 'lib', 'a2.dart');
  const cold = await hook(p.root, 'C1', file2, { path: logPath });
  const afterCold = walks();
  assert(cold.text.includes('kg-x2') && afterCold === 1, 'M6: a cold lookup walks the file history once', `${afterCold} walks: ${cold.text}`);
  const warm = await hook(p.root, 'C2', file2, { path: logPath });
  assert(warm.text.includes('kg-x2') && walks() === afterCold, 'M6: a second lookup (another session) reads the cached ranking, no history walk', `${walks()} walks: ${warm.text}`);
  const cacheName = `kg-rank-${createHash('sha256').update(p.root).digest('hex').slice(0, 12)}`; // this project's file (Part A left another)
  const inoBefore = cacheName ? statSync(join(markDir, cacheName)).ino : -1;
  put(p.root, 'lib/a2.dart', 'a3\n');
  await commitAt(p.root, '2026-12-11T10:00:00+00:00', 'feat: x2 again\n\nRefs: kg-x2');
  const moved = await hook(p.root, 'C3', file2, { path: logPath });
  assert(moved.text.includes('kg-x2') && walks() === afterCold + 1, 'M6: a new commit moves the ref tips and the ranking is computed again', `${walks()} walks`);
  assert(cacheName !== '' && statSync(join(markDir, cacheName)).ino !== inoBefore && !readdirSync(markDir).some(n => n.endsWith('.tmp')), 'L2: the rank cache is replaced by a rename (new inode, no temp file left), never rewritten in place', `${cacheName} ${inoBefore}`);

  // L1: a ranking made on a shallow clone is not cached (`git fetch --unshallow` moves no ref tip)
  const shallowBin = join(TMP, 'shallowgit');
  mkdirSync(shallowBin, { recursive: true });
  writeExe(join(shallowBin, 'git'), `#!/bin/sh\ncase "$*" in *--is-shallow-repository*) printf 'true\\ntrue\\n\\n'; exit 0;; esac\necho "$*" >> "${gitLog}"\nexec ${realGit} "$@"\n`);
  const shallowPath = `${shallowBin}:${process.env.PATH}`;
  put(p.root, 'lib/a3.dart', 'a3\n'); // a new file and commit: nothing of it is cached under the new ref tips
  await commitAt(p.root, '2026-12-11T11:00:00+00:00', 'feat: x2 third file\n\nRefs: kg-x2');
  const file3 = join(p.root, 'lib', 'a3.dart');
  const before = walks();
  const sh1 = await hook(p.root, 'C4', file3, { path: shallowPath });
  await hook(p.root, 'C5', file3, { path: shallowPath });
  assert(sh1.text.includes('kg-x2') && walks() === before + 2, 'L1: on a shallow clone the second lookup walks the history again (nothing cached)', `${walks() - before} walks: ${sh1.text}`);

  // L3: a budget used up before /health is "lookup timed out", not "no KG daemon running". In-process buildPush; the fake git
  // drops a flag when `for-each-ref` ends; Date.now reads an hour before the deadline until then and past it from then on, so the ranking (cached) costs nothing
  // and the clock is past the deadline exactly when the port file is read. No timing luck involved.
  {
    const proj = discoverProject(p.root)!;
    const oldTmp = process.env.TMPDIR;
    const oldPath = process.env.PATH;
    const realNow = Date.now;
    const flag = join(TMP, 'tips-done');
    const flagBin = join(TMP, 'flaggit');
    mkdirSync(flagBin, { recursive: true });
    writeExe(join(flagBin, 'git'), `#!/bin/sh\ncase "$*" in *for-each-ref*) ${realGit} "$@"; r=$?; touch "${flag}"; exit $r;; esac\nexec ${realGit} "$@"\n`);
    process.env.TMPDIR = HOOK_TMP;
    try {
      await buildPush({ project: proj, filePath: file2, sessionId: 'L3warm', noDeadline: true, env: { ...process.env } }); // warms the ranking cache for this file and these tips (no deadline: a warm-up cut short is never cached)
      rmSync(flag, { force: true });
      writeFileSync(portFile, '12345');
      process.env.PATH = `${flagBin}:${oldPath}`;
      Date.now = clockJumpingAfter(realNow, flag);
      const r = await buildPush({ project: proj, filePath: file2, sessionId: 'L3', env: { ...process.env } });
      assert(existsSync(flag) && r.reason === 'lookup timed out', 'L3: the budget gone before /health reports `lookup timed out`, not `no KG daemon running`', `${r.reason}`);
    } finally {
      Date.now = realNow;
      process.env.PATH = oldPath;
      if (oldTmp === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = oldTmp;
      rmSync(portFile, { force: true });
    }
  }

  // hook-time: the budget counts from the hook's start; a call is never started with no time left. A stub daemon counts requests.
  {
    let requests = 0;
    const stub = createServer((_req, res) => { requests++; res.end('{}'); });
    await new Promise<void>(r => stub.listen(0, '127.0.0.1', () => r()));
    const port = (stub.address() as { port: number }).port;
    const logOf = (name: string): { path: string; log: string } => {
      const dir = join(TMP, `${name}-bin`);
      const log = join(TMP, `${name}.log`);
      mkdirSync(dir, { recursive: true });
      writeExe(join(dir, 'git'), `#!/bin/sh\necho "$*" >> "${log}"\nexec ${realGit} "$@"\n`);
      writeFileSync(log, '');
      return { path: `${dir}:${process.env.PATH}`, log };
    };
    const calls = (log: string): string[] => readFileSync(log, 'utf-8').split('\n').filter(Boolean);
    try {
      // AC-2 (R-2, R-9, E-4): 2500 ms of the 2000 ms budget are gone before the push: no git call, no request; the note ran and read files.
      put(p.root, '.knowledge-graph/installed.json', JSON.stringify({ artifacts: { '.claude/skills/kg-work/SKILL.md': 'abc123abc123' } }));
      writeFileSync(portFile, String(port));
      const ac2 = logOf('ac2');
      requests = 0;
      const late = await hook(p.root, 'AC2', file2, { path: ac2.path, realBudget: true, delayMs: 2500 });
      assert(late.verdict === null && pushLines(late.text).join('|') === 'lookup timed out', 'AC-2: a budget gone before the push says `lookup timed out`', clockDetail(late));
      assert(late.text.includes('No packet on main'), 'AC-2: the no-packet note still appears (it read files)', clockDetail(late));
      assert(calls(ac2.log).length === 0 && requests === 0, 'AC-2: no git call and no daemon request were made', `${calls(ac2.log).join(' | ')} / ${requests} requests`);
      rmSync(join(p.root, '.knowledge-graph', 'installed.json'), { force: true });

      // E-5 (R-1, R-2): in-process, spentMs equal to the budget, a logging git on PATH
      const proj2 = discoverProject(p.root)!;
      const oldPath = process.env.PATH;
      const oldTmp = process.env.TMPDIR;
      process.env.TMPDIR = HOOK_TMP;
      const e5 = logOf('e5');
      process.env.PATH = e5.path;
      try {
        const r5 = await buildPush({ project: proj2, filePath: file2, sessionId: 'E5', budgetMs: 2000, spentMs: 2000, env: { ...process.env } } as Parameters<typeof buildPush>[0]);
        assert(r5.reason === 'lookup timed out' && calls(e5.log).length === 0, 'E-5: spentMs equal to the budget gives `lookup timed out` and no git call', `${r5.reason}: ${calls(e5.log).join(' | ')}`);
      } finally { process.env.PATH = oldPath; if (oldTmp === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = oldTmp; }

      // E-23 (R-16): the clock jumps past the deadline right after a given git call; the next call is not started.
      const realNow = Date.now;
      const jump = async (after: string, name: string): Promise<{ reason: string | null; log: string[] }> => {
        const flag = join(TMP, `${name}.flag`);
        const dir = join(TMP, `${name}-bin`);
        const log = join(TMP, `${name}.log`);
        mkdirSync(dir, { recursive: true });
        writeFileSync(log, '');
        rmSync(flag, { force: true });
        writeExe(join(dir, 'git'), `#!/bin/sh\necho "$*" >> "${log}"\ncase "$*" in *${after}*) ${realGit} "$@"; r=$?; touch "${flag}"; exit $r;; esac\nexec ${realGit} "$@"\n`);
        writeFileSync(log, '');
        process.env.PATH = `${dir}:${oldPath}`;
        process.env.TMPDIR = HOOK_TMP;
        Date.now = clockJumpingAfter(realNow, flag);
        requests = 0;
        try { const r = await buildPush({ project: proj2, filePath: file2, sessionId: name, env: { ...process.env } }); return { reason: r.reason, log: calls(log) }; }
        finally { Date.now = realNow; process.env.PATH = oldPath; if (oldTmp === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = oldTmp; }
      };
      writeFileSync(portFile, String(port));
      const afterPrefix = await jump('show-prefix', 'e23a');
      assert(afterPrefix.reason === 'git timed out' && !afterPrefix.log.some(l => l.includes('for-each-ref')) && requests === 0, 'E-23: no time left after the combined `rev-parse`: `git timed out`, no `for-each-ref`, no daemon request', `${afterPrefix.reason}: ${afterPrefix.log.join(' | ')} / ${requests} requests`);
      await buildPush({ project: proj2, filePath: file2, sessionId: 'e23warm', noDeadline: true, env: { ...process.env } }); // warm the ranking cache for the next case
      const afterTips = await jump('for-each-ref', 'e23b');
      assert(afterTips.reason === 'lookup timed out' && requests === 0, 'E-23: no time left after `for-each-ref`: `lookup timed out`, no /health request', `${afterTips.reason} / ${requests} requests`);
    } finally {
      rmSync(portFile, { force: true });
      rmSync(join(p.root, '.knowledge-graph', 'installed.json'), { force: true });
      stub.closeAllConnections?.();
      await new Promise<void>(r => stub.close(() => r()));
    }
  }

  // fake git on PATH
  const bin = join(TMP, 'fakegit');
  mkdirSync(bin, { recursive: true });
  const fake = (body: string) => { writeExe(join(bin, 'git'), `#!/bin/sh\n[ "$1" = --version ] && exit 0\n${body}\n`); }; // --version is the warm-up run of writeExe: it never reaches the body
  const path = `${bin}:${process.env.PATH}`;
  fake('exec sleep 5');
  const slowGit = (await hook(p.root, 'G1', file, { path, standin: standinFile('g1', 'freeze 500\n') }));
  assert(slowGit.code === 0 && pushLines(slowGit.text).join('|') === 'git timed out', 'EV-4: a git that sleeps 5 s gives one line and exit 0', clockDetail(slowGit));
  assert(judgeLimits(slowGit.timeline, 500) === null, 'EV-4: the git call got the time left of the budget, and nothing started after it', `${judgeLimits(slowGit.timeline, 500)} | ${clockDetail(slowGit)}`);
  const again = (await hook(p.root, 'G1', file, { path, standin: standinFile('g1b', 'freeze 500\n') }));
  assert(again.code === 0 && pushLines(again.text).length === 0, 'EV-4: a second call with the same reason adds no line', again.text);
  fake('echo boom >&2; exit 3');
  const badGit = (await hook(p.root, 'G2', file, { path }));
  assert(badGit.code === 0 && pushLines(badGit.text).join('|') === 'git failed', 'EV-4: a failing git gives one line', badGit.text);
  assert((await hook(p.root, 'G2', file, { path })).text === '', 'EV-4: and is not repeated');
  p.cleanup();
}


// ---------------------------------------------------------------- Part D: kg init retires the consult gate (EV-5)
function partRetire(): void {
  console.error('\n📋 Part D: kg init retires the consult gate on a project that had it (EV-5)');
  const proj = mkdtempSync(join(TMP, 'old-gate-'));
  const kg = join(proj, '.knowledge-graph');
  mkdirSync(kg, { recursive: true });
  writeFileSync(join(kg, 'config.json'), JSON.stringify({ version: 1, project_id: 'old-gate', project_name: 'old-gate', kg_format: 5 }));
  const hooksDir = join(proj, '.claude', 'hooks');
  mkdirSync(hooksDir, { recursive: true });
  const recorded: Record<string, string> = {};
  for (const n of GATE_SCRIPTS) {
    const text = `#!/bin/bash\n# old ${n}\nexit 0\n`;
    writeFileSync(join(hooksDir, n), text);
    recorded[`.claude/hooks/${n}`] = contentVersion(text);
  }
  const edited = 'kg-mark-consulted-bash.sh';
  writeFileSync(join(hooksDir, edited), '#!/bin/bash\n# edited by a person\nexit 0\n');
  writeFileSync(join(kg, 'installed.json'), JSON.stringify({ artifacts: recorded }));
  const reg = (matcher: string, script: string) => ({ matcher, hooks: [{ type: 'command', command: `.claude/hooks/${script}` }] });
  const GATE = 'kg-require-consult-before-edit.sh';
  const old = {
    hooks: {
      PreToolUse: [reg('Edit', GATE), reg('Write', GATE)],
      PostToolUse: [reg('Edit', 'kg-clear-consulted-after-edit.sh'), reg('Write', 'kg-clear-consulted-after-edit.sh'),
        reg('mcp__knowledge-graph__knowledge_list', 'kg-mark-consulted.sh'), reg('mcp__knowledge-graph__knowledge_query', 'kg-mark-consulted.sh'), reg('Bash', edited)],
      PostToolUseFailure: [reg('Bash', 'kg-tool-failure.sh'), reg('mcp__knowledge-graph__.*', 'kg-tool-failure.sh')],
      Stop: [{ hooks: [{ type: 'command', command: 'echo mine' }] }],
    },
  };
  writeFileSync(join(proj, '.claude', 'settings.local.json'), JSON.stringify(old, null, 2));
  writeFileSync(join(proj, '.claude', 'settings.json'), JSON.stringify({ hooks: { PreToolUse: [reg('Edit', GATE)] } }, null, 2));

  const bin = join(TMP, 'kgshim');
  mkdirSync(bin, { recursive: true });
  writeExe(join(bin, 'kg'), `#!/bin/sh\nexec "${process.execPath}" "${CLI}" "$@"\n`);
  const env = { ...process.env, HOME, CLAUDE_PROJECT_DIR: proj, KG_SESSIONS_DIR: join(TMP, 'sessions'), TMPDIR: HOOK_TMP, OLLAMA_URL: 'http://127.0.0.1:9', PATH: `${bin}:${process.env.PATH}` };
  const init = spawnSync(process.execPath, [CLI, 'init'], { cwd: proj, env, encoding: 'utf-8', timeout: 60_000 });
  const initOut = `${init.stdout}${init.stderr}`;
  assert(init.status === 0, 'kg init runs on the old-gate project', initOut.slice(-400));

  for (const n of GATE_SCRIPTS.filter(x => x !== edited)) assert(!existsSync(join(hooksDir, n)), `EV-5: the unedited ${n} is deleted`);
  assert(existsSync(join(hooksDir, edited)) && initOut.includes(`kept: locally modified .claude/hooks/${edited}`), 'EV-5: an edited script is kept with its line', initOut.slice(-500));
  const installed = JSON.parse(readFileSync(join(kg, 'installed.json'), 'utf-8')).artifacts as Record<string, string>;
  assert(!Object.keys(installed).some(k => GATE_SCRIPTS.some(n => k.includes(n))), 'EV-5: their installed.json entries are gone', JSON.stringify(Object.keys(installed)));

  const sharedText = readFileSync(join(proj, '.claude', 'settings.json'), 'utf-8');
  const localText = readFileSync(join(proj, '.claude', 'settings.local.json'), 'utf-8');
  const shared = JSON.parse(sharedText);
  assert(![...GATE_SCRIPTS].some(n => sharedText.includes(n) && n !== 'kg-mark-consulted-bash.sh') && !sharedText.includes('kg-mark-consulted-bash.sh'), 'EV-5: .claude/settings.json holds no registration of the four scripts (none was moved there)');
  assert(!GATE_SCRIPTS.some(n => localText.includes(n)), 'EV-5: .claude/settings.local.json holds none either');
  const failureBash = (shared.hooks?.PostToolUseFailure ?? []).filter((e: any) => e.matcher === 'Bash');
  assert(failureBash.length === 0, 'EV-5: the Bash failure registration of kg-tool-failure.sh is gone');
  const mcpFailure = (shared.hooks?.PostToolUseFailure ?? []).find((e: any) => e.matcher === 'mcp__knowledge-graph__.*' && (e.hooks ?? []).some((h: any) => String(h.command).includes('kg-tool-failure.sh')));
  assert(!!mcpFailure, 'EV-5: the MCP registration of kg-tool-failure.sh is still there');
  assert(localText.includes('echo mine'), "EV-5: a person's own hook stays");

  // every PreToolUse Edit and Write hook still registered exits 0 for an Edit and a Write input
  const cmds: string[] = [];
  for (const e of shared.hooks?.PreToolUse ?? []) if (e.matcher === 'Edit|Write') for (const h of e.hooks ?? []) cmds.push(h.command);
  assert(cmds.length >= 1 && cmds.every(c => !c.includes('consult')), 'EV-5: the Edit and Write hooks left in the shared settings', cmds.join(' | '));
  const codes = cmds.flatMap(c => ['Edit', 'Write'].map(tool => spawnSync('bash', ['-c', c], {
    cwd: proj, env, encoding: 'utf-8', timeout: 30_000,
    input: JSON.stringify({ session_id: 'old-gate-s', tool_name: tool, tool_input: { file_path: join(proj, 'src', 'x.ts') } }),
  }).status));
  assert(codes.length >= 2 && codes.every(c => c === 0), 'EV-5: an Edit and a Write input exit 0 through every PreToolUse Edit/Write hook', codes.join(','));

  const fail = spawnSync('bash', [join(hooksDir, 'kg-tool-failure.sh')], {
    cwd: proj, env, encoding: 'utf-8',
    input: JSON.stringify({ session_id: 'old-gate-s', hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_input: { command: "kg query 'x'" }, error: 'Exit code 1' }),
  });
  assert(fail.status === 0 && fail.stdout === '' && fail.stderr === '', 'EV-5: a failed Bash input to kg-tool-failure.sh prints nothing');

  const run = spawnSync(process.execPath, [CLI, 'doctor'], { cwd: proj, env, encoding: 'utf-8', timeout: 60_000 });
  const doctor = (run.stdout ?? '').replace(/\x1b\[[0-9;]*m/g, '');
  const hooks = /Hooks: (\d+)\/(\d+) scripts installed/.exec(doctor);
  assert(!!hooks && hooks[1] === hooks[2] && Number(hooks[2]) > 0, 'EV-5: kg doctor reports every hook installed', `exit=${run.status} signal=${run.signal} ${run.error?.message ?? ''} ${doctor.split('\n').filter(l => l.includes('Hooks')).join(' | ')}`);
  assert(!/Hooks:.*missing/.test(doctor) && !/Gate hooks:.*missing/.test(doctor), 'EV-5: and none missing');

  assert(JSON.parse(readFileSync(join(kg, 'config.json'), 'utf-8')).kg_format === KG_FORMAT, 'EV-5: config.json says the current kg_format');
  assert(formatRefusal(KG_FORMAT, KG_FORMAT - 1)?.includes(`needs kg format ${KG_FORMAT}`) === true && initFormatRefusal(proj, KG_FORMAT - 1)?.includes(`needs kg format ${KG_FORMAT}`) === true, 'EV-5: an older kg is refused by the format guard');
  assert(artifactsHash(artifactsDir()) === ARTIFACTS_HASH, 'EV-5: the ARTIFACTS_HASH check passes');
}

// ---------------------------------------------------------------- Part E: any matcher, any command form, --local, hand-run script (H1, L3, L1)
function partRetireForms(): void {
  console.error('\n📋 Part E: the gate goes under any matcher and command form, also by --local and a hand-run setup-hooks.sh (H1, L3, L1)');
  const bin = join(TMP, 'kgshim');
  mkdirSync(bin, { recursive: true });
  writeExe(join(bin, 'kg'), `#!/bin/sh\nexec "${process.execPath}" "${CLI}" "$@"\n`);
  const mkOld = (label: string): { proj: string; kg: string; hooksDir: string; env: NodeJS.ProcessEnv } => {
    const proj = mkdtempSync(join(TMP, `forms-${label}-`));
    const kg = join(proj, '.knowledge-graph');
    mkdirSync(kg, { recursive: true });
    writeFileSync(join(kg, 'config.json'), JSON.stringify({ version: 1, project_id: `forms-${label}`, project_name: `forms-${label}`, kg_format: 5 }));
    const hooksDir = join(proj, '.claude', 'hooks');
    mkdirSync(hooksDir, { recursive: true });
    const recorded: Record<string, string> = {};
    for (const n of GATE_SCRIPTS) {
      const text = `#!/bin/bash\n# old ${n}\nexit 0\n`;
      writeFileSync(join(hooksDir, n), text);
      recorded[`.claude/hooks/${n}`] = contentVersion(text);
    }
    writeFileSync(join(kg, 'installed.json'), JSON.stringify({ artifacts: recorded }));
    const cmd = (c: string) => [{ type: 'command', command: c }];
    const W = '"$CLAUDE_PROJECT_DIR"/.claude/hooks';
    const old = {
      hooks: {
        PreToolUse: [
          { matcher: 'Edit|Write', hooks: cmd(`${W}/kg-run.sh .claude/hooks/kg-require-consult-before-edit.sh`) },
          { matcher: 'MultiEdit', hooks: cmd(`${W}/kg-require-consult-before-edit.sh`) },
        ],
        PostToolUse: [
          { matcher: '', hooks: cmd(`${join(proj, '.claude', 'hooks')}/kg-clear-consulted-after-edit.sh`) },
          { matcher: 'mcp__knowledge-graph__.*', hooks: cmd(`${W}/kg-mark-consulted.sh`) },
          { matcher: 'Bash|Edit', hooks: cmd('.claude/hooks/kg-mark-consulted-bash.sh') },
        ],
        PostToolUseFailure: [
          { matcher: 'Bash', hooks: cmd('.claude/hooks/kg-tool-failure.sh') },
          { matcher: 'mcp__knowledge-graph__.*', hooks: cmd('.claude/hooks/kg-tool-failure.sh') },
        ],
        Stop: [{ hooks: cmd('echo mine') }],
      },
    };
    mkdirSync(join(proj, '.claude'), { recursive: true });
    writeFileSync(join(proj, '.claude', 'settings.local.json'), JSON.stringify(old, null, 2));
    const env = { ...process.env, HOME, CLAUDE_PROJECT_DIR: proj, KG_SESSIONS_DIR: join(TMP, 'sessions'), TMPDIR: HOOK_TMP, OLLAMA_URL: 'http://127.0.0.1:9', PATH: `${bin}:${process.env.PATH}` };
    return { proj, kg, hooksDir, env };
  };
  const gateLeft = (text: string): string[] => GATE_SCRIPTS.filter(n => text.includes(n));
  const failureEntries = (text: string): Array<{ matcher: string }> => (JSON.parse(text).hooks?.PostToolUseFailure ?? []).filter((e: any) => (e.hooks ?? []).some((h: any) => String(h.command).includes('kg-tool-failure.sh')));
  const settingsOf = (proj: string) => ({
    shared: existsSync(join(proj, '.claude', 'settings.json')) ? readFileSync(join(proj, '.claude', 'settings.json'), 'utf-8') : '{}',
    local: readFileSync(join(proj, '.claude', 'settings.local.json'), 'utf-8'),
  });

  // 1: kg init, every matcher and command form (L3), and the --overwrite wording (L1)
  const a = mkOld('init');
  const edited = 'kg-require-consult-before-edit.sh';
  writeFileSync(join(a.hooksDir, edited), '#!/bin/bash\n# edited by a person\nexit 0\n');
  const init = spawnSync(process.execPath, [CLI, 'init'], { cwd: a.proj, env: a.env, encoding: 'utf-8', timeout: 60_000 });
  const initOut = `${init.stdout}${init.stderr}`;
  assert(init.status === 0, 'kg init runs on the project with every form', initOut.slice(-300));
  let s = settingsOf(a.proj);
  assert(gateLeft(s.shared).length === 0 && gateLeft(s.local).length === 0, 'L3: no registration of the four scripts is left, under any matcher or command form (none moved to the shared file)', `${gateLeft(s.shared)} | ${gateLeft(s.local)}`);
  assert(failureEntries(s.shared).map(e => e.matcher).join() === 'mcp__knowledge-graph__.*' && failureEntries(s.local).length === 0, 'L3: only the Bash failure registration of kg-tool-failure.sh goes, the MCP one stays');
  assert(initOut.includes(`kept: locally modified .claude/hooks/${edited} (kg setup-hooks --overwrite deletes it)`), 'L1: the kept line says --overwrite deletes an edited gate script', initOut.slice(-500));
  const again = spawnSync(process.execPath, [CLI, 'init', '--overwrite'], { cwd: a.proj, env: a.env, encoding: 'utf-8', timeout: 60_000 });
  assert(again.status === 0 && !existsSync(join(a.hooksDir, edited)), 'L1: kg init --overwrite deletes it', `${again.stdout}${again.stderr}`.slice(-300));

  // 2: kg setup-hooks --local (H1)
  const b = mkOld('local');
  const loc = spawnSync(process.execPath, [CLI, 'setup-hooks', '--local'], { cwd: b.proj, env: b.env, encoding: 'utf-8', timeout: 60_000 });
  assert(loc.status === 0, 'kg setup-hooks --local runs', `${loc.stdout}${loc.stderr}`.slice(-300));
  s = settingsOf(b.proj);
  assert(gateLeft(s.local).length === 0 && failureEntries(s.local).map(e => e.matcher).join() === 'mcp__knowledge-graph__.*', 'H1: --local leaves no gate registration and keeps the MCP failure one', gateLeft(s.local).join());
  assert(GATE_SCRIPTS.every(n => !existsSync(join(b.hooksDir, n))), 'H1: --local deletes the unedited gate scripts');
  assert(JSON.parse(readFileSync(join(b.kg, 'config.json'), 'utf-8')).kg_format === KG_FORMAT, 'L6: --local raises kg_format like kg init', readFileSync(join(b.kg, 'config.json'), 'utf-8'));
  assert(!Object.keys(JSON.parse(readFileSync(join(b.kg, 'installed.json'), 'utf-8')).artifacts).some(k => GATE_SCRIPTS.some(n => k.includes(n))), 'H1: and drops their installed.json entries');
  assert(s.local.includes('echo mine'), "H1: a person's own hook stays");

  // 3: the generator run by hand
  const c = mkOld('hand');
  // L7: an event left with no entry is deleted, and the Bash failure match needs a word boundary (my-kg-tool-failure.sh stays)
  const cSettings = JSON.parse(readFileSync(join(c.proj, '.claude', 'settings.local.json'), 'utf-8'));
  cSettings.hooks.OnlyGate = [{ matcher: 'x', hooks: [{ type: 'command', command: '.claude/hooks/kg-mark-consulted.sh' }] }];
  cSettings.hooks.PostToolUseFailure.push({ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo my-kg-tool-failure.sh' }] });
  writeFileSync(join(c.proj, '.claude', 'settings.local.json'), JSON.stringify(cSettings, null, 2));
  const hand = spawnSync('bash', [join(ROOT, 'scripts', 'setup-hooks.sh')], { cwd: c.proj, env: c.env, encoding: 'utf-8', timeout: 60_000 });
  assert(hand.status === 0, 'a hand-run setup-hooks.sh runs', `${hand.stdout}${hand.stderr}`.slice(-300));
  s = settingsOf(c.proj);
  assert(gateLeft(s.local).length === 0 && failureEntries(s.local).map(e => e.matcher).sort().join() === 'Bash,mcp__knowledge-graph__.*', 'H1: the generator removes the gate registrations itself (any matcher, any form), keeps the MCP failure one', gateLeft(s.local).join());
  assert(!('OnlyGate' in (JSON.parse(s.local).hooks ?? {})), 'L7: an event whose only entries were gate ones is deleted, not left as an empty array', JSON.stringify(JSON.parse(s.local).hooks?.OnlyGate));
  assert(s.local.includes('echo my-kg-tool-failure.sh'), 'L7: kg-tool-failure.sh is matched on a word boundary (a person\'s my-kg-tool-failure.sh stays)');

  // 4: MED-1: a --local project has no installed.json: unedited gate scripts (any shipped version) go, an edited one stays, no installed.json appears
  const d = mkOld('nofile');
  rmSync(join(d.kg, 'installed.json'));
  const fx = join(ROOT, 'scripts', 'fixtures', 'consult-gate');
  for (const n of GATE_SCRIPTS) writeFileSync(join(d.hooksDir, n), readFileSync(join(fx, n)));
  const editedD = 'kg-mark-consulted.sh';
  writeFileSync(join(d.hooksDir, editedD), '#!/bin/bash\n# edited by a person\nexit 0\n');
  const noFile = spawnSync(process.execPath, [CLI, 'setup-hooks', '--local'], { cwd: d.proj, env: d.env, encoding: 'utf-8', timeout: 60_000 });
  const noFileOut = `${noFile.stdout}${noFile.stderr}`;
  assert(noFile.status === 0, 'kg setup-hooks --local runs on a project with no installed.json', noFileOut.slice(-300));
  assert(GATE_SCRIPTS.filter(n => n !== editedD).every(n => !existsSync(join(d.hooksDir, n))), 'MED-1: unedited gate scripts are deleted by their shipped content version, with no installed.json', noFileOut.slice(-400));
  assert(existsSync(join(d.hooksDir, editedD)) && noFileOut.includes(`kept: locally modified .claude/hooks/${editedD}`), 'MED-1: an edited gate script is kept, with the kept line', noFileOut.slice(-400));
  assert(!existsSync(join(d.kg, 'installed.json')), 'MED-1: --local does not create installed.json', '');

  // 5: L6: a project with a newer kg_format is refused BEFORE anything is written
  const e = mkOld('newer');
  writeFileSync(join(e.kg, 'config.json'), JSON.stringify({ version: 1, project_id: 'forms-newer', project_name: 'forms-newer', kg_format: KG_FORMAT + 1 }));
  const settingsBefore = readFileSync(join(e.proj, '.claude', 'settings.local.json'), 'utf-8');
  const newer = spawnSync(process.execPath, [CLI, 'setup-hooks', '--local'], { cwd: e.proj, env: e.env, encoding: 'utf-8', timeout: 60_000 });
  assert(newer.status === 1 && readFileSync(join(e.proj, '.claude', 'settings.local.json'), 'utf-8') === settingsBefore && !existsSync(join(e.hooksDir, 'kg-prime.sh')) && readdirSync(e.hooksDir).sort().join() === [...GATE_SCRIPTS].sort().join(),
    'L6: --local on a newer kg_format exits 1 and writes nothing (no hook scripts, settings untouched)', `${newer.status} ${readdirSync(e.hooksDir)}`);
}

// ---------------------------------------------------------------- Part F: a linked worktree (worktree-shared KG)
async function partWorktree(): Promise<void> {
  console.error('\n📋 Part F: a linked worktree: the push uses the worktree branch\'s commits and the main checkout\'s beads (R-3, E-4)');
  const p = makeProject('wt');
  await commitAt(p.root, '2026-12-11T08:00:00+00:00', 'chore: scaffold');
  const wt = join(TMP, 'wt-tree');
  gitc(p.root, 'worktree', 'add', '-q', '-b', 'feat/wt-push', wt);
  put(p.kgDir, 'sync/chunks/kg-wt.json', JSON.stringify({ issue_ref: 'kg-wt', summary: 'Bead known only to the main checkout KG', issue_status: 'open' })); // not committed
  put(wt, 'lib/w.dart', 'w0\n');
  await commitAt(wt, '2026-12-11T09:00:00+00:00', 'feat: wt\n\nRefs: kg-wt');
  const r = await hook(wt, 'WT1', join(wt, 'lib', 'w.dart'));
  assert(r.code === 0 && r.text.includes('kg-wt Bead known only to the main checkout KG'), 'F: the push ranks a file by the worktree branch commit and shows the main checkout bead', r.text);
  const outside = await hook(wt, 'WT2', join(p.root, 'lib', 'a.dart'));
  assert(outside.code === 0 && !/^ {2}kg-\S+ /m.test(outside.text) && !outside.text.includes('kg-wt'), 'F: a file in the main checkout is outside the work folder and gets no block (E-4)', outside.text);
  p.cleanup();
}

// ---------------------------------------------------------------- Part G: a cut lookup shows its reason once and no half block (hook-noise R-2, R-3)
/**
 * In-process `consultPush` against a stub daemon. No check reads a duration: the clock is a stand-in that reads one hour
 * before the deadline (every call has an hour's limit) until `flag` exists and 100 ms before it from then on, so the one
 * call the test wants cut is cut after 100 ms by the real timer, however fast the machine. The stub never answers that call.
 */
async function partNoise(): Promise<void> {
  console.error('\n📋 Part G: a cut ranking and a cut daemon part (hook-noise R-2, R-3)');
  const p = makeProject('hn');
  const realGit = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf-8' }).stdout.trim();
  const proj0 = p.root;
  put(proj0, 'lib/a.dart', 'a0\n');
  await commitAt(proj0, '2026-12-11T08:00:00+00:00', 'chore: scaffold');
  for (const [i, ref] of ['kg-one', 'kg-one', 'kg-two'].entries()) {
    put(proj0, 'lib/a.dart', `a${i + 1}\n`);
    await commitAt(proj0, `2026-12-11T${String(9 + i).padStart(2, '0')}:00:00+00:00`, `feat: ${ref} ${i}\n\nRefs: ${ref}`);
  }
  put(p.kgDir, 'sync/chunks/kg-one.json', JSON.stringify({ issue_ref: 'kg-one', summary: 'Sync title one', issue_status: 'open' }));
  put(p.kgDir, 'sync/chunks/kg-two.json', JSON.stringify({ issue_ref: 'kg-two', summary: 'Sync title two', issue_status: 'open' }));
  const file = join(proj0, 'lib', 'a.dart');
  const HOUR_MS = 3_600_000;
  const flag = join(TMP, 'noise.flag');
  let requests = 0;
  const methods: string[] = [];
  let mode: 'normal' | 'show' | 'search' | 'old' = 'normal';
  const brief = (ref: string) => ({ issue_ref: ref, title: `Daemon title ${ref}`, linked: [{ id: `dec${ref.slice(-3)}0000`, category: 'decision', summary: `Decision of ${ref}`, lifecycle: 'active', created_at: '2026-12-11' }] });
  const stub = createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      if (req.url === '/health') {
        res.end(JSON.stringify({ status: 'ok', project_id: 'cp-hn' }));
        if (mode === 'show') writeFileSync(flag, '1'); // from now the clock leaves 100 ms: the one bead request that follows is cut
        return;
      }
      requests++;
      const m = JSON.parse(body || '{}') as { method?: string; params?: { issue_refs?: string[] } };
      if (m.method) methods.push(m.method);
      const reply = (o: unknown): void => { res.end(JSON.stringify(o)); };
      if (m.method === 'issue_briefs') {
        if (mode === 'show') return; // never answered: the client cuts it
        if (mode === 'old') return reply({ jsonrpc: '2.0', id: 1, error: { message: 'Unknown method: issue_briefs' } });
        reply({ jsonrpc: '2.0', id: 1, result: { beads: (m.params?.issue_refs ?? []).map(brief), missing: [] } });
        if (mode === 'search') writeFileSync(flag, '1'); // from now the clock leaves 100 ms
        return;
      }
      if (mode === 'search') {
        if (m.method === 'knowledge_query') return; // the search is never answered
        reply({ jsonrpc: '2.0', id: 1, error: { message: `Unknown method: ${m.method}` } }); // any other request is answered at once (an older client's issue_show too)
        writeFileSync(flag, '1');
        return;
      }
      reply({ jsonrpc: '2.0', id: 1, result: { chunks: [{ id: 'hit00000aaaa', metadata: { category: 'fact', summary: 'A strong hit' }, similarity: 0.9 }] } });
    });
  });
  await new Promise<void>(r => stub.listen(0, '127.0.0.1', () => r()));
  writeFileSync(join(p.kgDir, 'daemon.port'), String((stub.address() as { port: number }).port));
  const oldTmp = process.env.TMPDIR;
  const oldPath = process.env.PATH;
  const realNow = Date.now;
  process.env.TMPDIR = HOOK_TMP;
  const push = (session: string): Promise<string> => consultPush({ project: discoverProject(p.root)!, filePath: file, sessionId: session, budgetMs: HOUR_MS, env: { ...process.env } });
  const withClock = async <T>(fn: () => Promise<T>): Promise<T> => {
    rmSync(flag, { force: true });
    const base = realNow() - HOUR_MS;
    Date.now = () => (existsSync(flag) ? base + HOUR_MS - 100 : base); // deadline = base + HOUR_MS
    try { return await fn(); } finally { Date.now = realNow; }
  };
  /** The deadline is set from the first read (the real time); every later read is 100 ms before it: the first git program is cut after 100 ms. */
  const clockNearDeadline = async <T>(fn: () => Promise<T>): Promise<T> => {
    const t0 = realNow();
    let first = true;
    Date.now = () => { if (first) { first = false; return t0; } return t0 + HOUR_MS - 100; };
    try { return await fn(); } finally { Date.now = realNow; }
  };
  try {
    // R-2: the ranking is cut (the commit search of the candidate beads hangs): the reason alone, once, no daemon request.
    const dir = join(TMP, 'noise-git');
    mkdirSync(dir, { recursive: true });
    writeExe(join(dir, 'git'), `#!/bin/sh\ncase "$*" in\n  *--grep*) exec sleep 20;;\n  *--no-walk*) "${realGit}" "$@"; r=$?; : > "${flag}"; exit $r;;\nesac\nexec "${realGit}" "$@"\n`);
    process.env.PATH = `${dir}:${oldPath}`;
    const edits: string[] = [];
    for (let k = 0; k < 4; k++) edits.push(await withClock(() => push('HN1')));
    process.env.PATH = oldPath;
    assert(edits[0] === 'lib/a.dart\ngit timed out', 'R-2: a cut ranking prints the path and `git timed out`, no bead, no hit', JSON.stringify(edits[0]));
    assert(edits.slice(1).every(t => t === ''), 'R-2: edits 2 to 4 under the same cut print nothing', JSON.stringify(edits));
    assert(requests === 0, 'R-2: a cut ranking makes no daemon request', `${requests} requests`);
    const back = await push('HN1');
    assert(back.startsWith('lib/a.dart\nkg-one ') && back.includes('kg-two ') && !back.includes('git timed out'), 'R-2: when git answers again the next edit prints the full block', back);
    assert(await push('HN1') === '', 'R-2: and the block is printed once');

    // R-3/R-7: the bead request is cut: no decision line, sync titles, nothing repeated.
    mode = 'show';
    const first = await withClock(() => push('HN2'));
    assert(first.includes('kg-one Sync title one') && first.includes('kg-two Sync title two') && !first.includes('decision') && !first.includes('Daemon title') && !first.includes('strong hit'),
      'R-7: a cut issue_briefs drops every decision line and daemon title (sync titles), and the search is skipped', first);
    assert(first.endsWith('\nlookup timed out'), 'R-3: the reason ends the item', first);
    assert(await withClock(() => push('HN2')) === '', 'R-3: a second edit under the same cut prints nothing');
    // R-3: the search is cut: the beads and decisions stay, no hit line.
    mode = 'search';
    const srch = await withClock(() => push('HN3'));
    assert(srch.includes('kg-one Daemon title kg-one') && srch.includes('decision') && !srch.includes('strong hit') && srch.endsWith('\nlookup timed out'), 'R-3: a cut search leaves the bead and decision lines and no hit line', srch);
    assert(await withClock(() => push('HN3')) === '', 'R-3: a second edit under the same cut prints nothing');

    // R-5 / R-1: a cold note starts 6 git programs and sends one issue_briefs request; its text is the one built from the beads' decisions.
    mode = 'normal';
    for (const f of readdirSync(markDir).filter(n => n.startsWith('kg-rank-'))) rmSync(join(markDir, f), { force: true });
    const logGit = join(TMP, 'noise-log-git');
    const gitLog = join(TMP, 'noise-git.log');
    mkdirSync(logGit, { recursive: true });
    writeExe(join(logGit, 'git'), `#!/bin/sh\necho "$*" >> "${gitLog}"\nexec "${realGit}" "$@"\n`);
    writeFileSync(gitLog, '');
    process.env.PATH = `${logGit}:${oldPath}`;
    methods.length = 0;
    const cold = await push('HN4');
    process.env.PATH = oldPath;
    const gitCalls = readFileSync(gitLog, 'utf-8').split('\n').filter(Boolean);
    assert(gitCalls.length === 6, 'R-1: a cold note starts 6 git programs (rev-parse, for-each-ref, history, messages, commit search, file list)', `${gitCalls.length}: ${gitCalls.map(l => l.replace(/^-C \S+ -c \S+ /, '').slice(0, 60)).join(' | ')}`);
    assert(gitCalls.filter(l => l.includes('rev-parse')).length === 1 && gitCalls.filter(l => l.includes('for-each-ref')).length === 1, 'R-1: one rev-parse and one for-each-ref', gitCalls.join(' | '));
    assert(methods.filter(m => m === 'issue_briefs').length === 1 && !methods.includes('issue_show'), 'R-5: one issue_briefs request and no issue_show', methods.join(','));
    const expected = ['lib/a.dart', ...['kg-one', 'kg-two'].flatMap(r => [`${r} Daemon title ${r}`, `  decision dec${r.slice(-3)}00: Decision of ${r}`]), 'hit00000 fact: A strong hit (0.90)'].join('\n');
    assert(cold === expected, 'R-5: the note holds each bead, its decision and the hit, as before', cold);

    // R-7: a server without issue_briefs: sync titles, no decision line, `KG daemon failed`.
    mode = 'old';
    const oldSrv = await push('HN5');
    assert(oldSrv.includes('kg-one Sync title one') && oldSrv.includes('kg-two Sync title two') && !oldSrv.includes('decision') && oldSrv.endsWith('\nKG daemon failed'), 'R-7: an Unknown method answer gives the sync titles, no decision line and `KG daemon failed`', oldSrv);

    // E-4: the combined rev-parse hangs and is cut: `git timed out` once and no beads.
    mode = 'normal';
    const hangDir = join(TMP, 'noise-hang-git');
    mkdirSync(hangDir, { recursive: true });
    writeExe(join(hangDir, 'git'), `#!/bin/sh\ncase "$*" in\n  *--show-prefix*) exec sleep 20;;\nesac\nexec "${realGit}" "$@"\n`);
    process.env.PATH = `${hangDir}:${oldPath}`;
    const cutRev = await clockNearDeadline(() => push('HN6'));
    process.env.PATH = oldPath;
    assert(cutRev === 'lib/a.dart\ngit timed out', 'E-4: a cut combined rev-parse shows `git timed out` once and no bead', JSON.stringify(cutRev));
  } finally {
    Date.now = realNow;
    process.env.PATH = oldPath;
    if (oldTmp === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = oldTmp;
    stub.closeAllConnections?.();
    await new Promise<void>(r => stub.close(() => r()));
    p.cleanup();
  }
}

if (!existsSync(CLI)) { console.error('dist/cli.js missing: run npm run build'); process.exit(1); }
try {
  const rec: HookRun = { code: 0, text: 'x', ms: 0, out: '', verdict: null, clockMs: 9999, spawnedAt: 1000, delayMs: 0, timeline: [{ at: 1700, kind: 'spawn', rest: 'start git -C x' }] };
  assert(clockDetail(rec).includes('hook clock 9999') && clockDetail(rec).includes('timeline: 700 spawn start git -C x'), 'R-5: a failing EV-4 check prints the hook clock and the timeline (a recorded run with a 9,999 ms clock)', clockDetail(rec));
  partIgnore();
  partPrimeMarks();
  await partDaemon();
  await partFailures();
  await partWorktree();
  await partNoise();
  partRetire();
  partRetireForms();
} finally {
  if (failed > 0) console.error(`--- hook runs (last 25) ---\n${hookTrace.slice(-25).join('\n')}`);
  rmSync(TMP, { recursive: true, force: true });
}
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
