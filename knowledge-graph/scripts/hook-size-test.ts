#!/usr/bin/env npx tsx

/**
 * Byte budgets of the KG hook injections (knowle-qkylt3j R-15, BR-12): drives the BUILT dist/cli.js for every row of the
 * Epic's table on fixtures copied from the measure of 2026-12-16 and asserts Buffer.byteLength(additionalContext) <= budget.
 * Fixtures: scripts/fixtures/hook-size/ (the lead's goal exactly as written, the daemon answers recorded that day), a temp
 * project with eight named beads, 19 open promises, a git repository with a module card and three beads for the edit rows,
 * and a fake daemon (node http) that answers from the recorded JSON. Nothing real is touched: every path is a temp folder.
 *
 * Per row three verdicts: bytes (always), shape (KG_SIZE_SHAPE=0 turns it off), content (KG_SIZE_CONTENT=0 turns it off).
 * KG_SIZE_REPORT=1 prints each row's bytes next to the Epic's old figure and fails a row whose bytes are farther from it than its
 * tolerance (meant for the run on the old code, where the bytes are the old figures).
 */

import { createServer, type Server } from 'http';
import { spawn, spawnSync } from 'child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { makeRepo, commitAll } from './fixtures/pr-git.js';
import { endInput } from './fixtures/child-input.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = join(HERE, '..', 'dist', 'cli.js');
const FX = join(HERE, 'fixtures', 'hook-size');
const SHAPE = process.env.KG_SIZE_SHAPE !== '0';
const CONTENT = process.env.KG_SIZE_CONTENT !== '0';
const REPORT = process.env.KG_SIZE_REPORT === '1';

let failed = 0;
const fixture = (name: string): any => JSON.parse(readFileSync(join(FX, name), 'utf-8'));
const answer = (name: string): any => fixture(name).response.result;

// ---- the project ------------------------------------------------------------------------------------------------
const NAMED = ['x8jj4wv', '3gym1f1', 'nxvw46h', '0xlvmyk', '79m9b55', 'qkylt3j', 'z2lrhvq', 'zi4muuv'].map((s) => `knowle-${s}`);
const repo = makeRepo('kg-size-');
const root = repo.root;
const kgDir = join(root, '.knowledge-graph');
const home = realpathSync(mkdtempSync(join(tmpdir(), 'kg-size-home-')));
const put = (rel: string, text: string): void => { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), text); };
const bead = (ref: string, title: string, status = 'open'): void => put(`.knowledge-graph/sync/chunks/sync-${ref}.json`, JSON.stringify({
  attachment_refs: [], blocked_by: [], category: 'issue', content: title, domain: 'issues', entities: [], importance: 'medium', issue_priority: 'p2',
  issue_ref: ref, issue_status: status, keywords: ['x', 'y'], layer: 'core-knowledge', lifecycle: 'active', source: '', summary: title,
  sync_id: `sync-${ref}`, tags: [], version: 1, created_at: '2026-12-16T00:00:00.000Z', updated_at: '2026-12-16T00:00:00.000Z',
}));
const TITLES: Record<string, string> = {
  'knowle-x8jj4wv': 'The edit hook keeps its time promise on a busy machine, and its timed tests check that promise instead of the machine speed',
  'knowle-qkylt3j': 'KG hook injections stay current, clean and lean: stale or drifted goals and person rules are caught by hooks',
  'knowle-uykhm7y': 'The KG suite runs on every pull request so a broken change never reaches main',
};
put('.knowledge-graph/config.json', JSON.stringify({ project_id: 'size-test', project_name: 'size-test' }));
put('.knowledge-graph/installed.json', JSON.stringify({ artifacts: { '.claude/skills/kg-work/SKILL.md': 'abc123abc123' } }));
NAMED.forEach((r) => bead(r, TITLES[r] ?? `Bead ${r}`));
bead('knowle-uykhm7y', TITLES['knowle-uykhm7y']);
for (let i = 0; i < 19; i++) put(`.knowledge-graph/sync/chunks/sync-d${i}.json`, JSON.stringify({ sync_id: `sync-d${i}`, category: 'decision', summary: `Decision ${i}`, tags: [], lifecycle: 'active', created_at: '2026-12-16T00:00:00.000Z', content: `Decision ${i}` }));
// the edit rows: a module card and three beads with Refs commits on lib/a.dart
const EDIT_BEADS = [
  ['knowle-sz00001', 'Consult push: show each file bead and its decisions before an edit'],
  ['knowle-sz00002', 'KG hooks judge the folder an edit happens in, so a worktree sees its branch'],
  ['knowle-sz00003', 'The KG stops tripping its users on eight known faults'],
];
EDIT_BEADS.forEach(([r, t]) => bead(r, t));
put('docs/arch/arch-kit.yaml', 'title: fixture\n');
put('docs/arch/M09-hooks/module.yaml', 'id: M09\nname: "Hooks"\npurpose: "Hook commands that inject KG text into the conversation of a session"\nowns:\n  - "lib/**"\n');
writeFileSync(join(root, '.gitignore'), '.knowledge-graph/\n');
mkdirSync(join(root, 'lib'), { recursive: true });
writeFileSync(join(root, 'lib', 'a.dart'), 'a0\n');
writeFileSync(join(root, 'lib', 'b.dart'), 'b0\n');
for (const f of ['c', 'd', 'e', 'f']) writeFileSync(join(root, 'lib', `${f}.dart`), `${f}0\n`);
for (const [r] of EDIT_BEADS) { writeFileSync(join(root, 'lib', 'a.dart'), `${readFileSync(join(root, 'lib', 'a.dart'), 'utf-8')}${r}\n`); commitAll(root, `feat: change a\n\nRefs: ${r}`); }
writeFileSync(join(root, 'lib', 'b.dart'), 'b0\nb1\n'); // the shell row: one tracked file changed
commitAll(root, 'chore: b');
writeFileSync(join(root, 'lib', 'b.dart'), 'b0\nb1\nb2\n');
for (const f of ['c', 'd', 'e', 'f']) writeFileSync(join(root, 'lib', `${f}.dart`), `${f}0\n${f}1\n`); // the shell rows: five tracked files changed since HEAD
const SHELL_FILES = ['b', 'c', 'd', 'e', 'f'].map((f) => `lib/${f}.dart`);
const START_HOOK = join(home, 'hooks-proj', '.claude', 'hooks', 'kg-shell-start.sh'); // the real generated pre hook (made in main)
const hasBeadOnB = (): void => { /* lib/b.dart is changed since HEAD; its bead is the third one (the last commit touching b names none) */ };
void hasBeadOnB;

// ---- the fake daemon ---------------------------------------------------------------------------------------------
const PUSH_QUERY_ANSWER = { chunks: [], total: 0 };
function rpcAnswer(method: string, params: any): unknown {
  switch (method) {
    case 'state_resume': return answer('state_resume.json');
    case 'knowledge_briefing': return answer('knowledge_briefing.json');
    case 'issue_orphans': return answer('issue_orphans.json');
    case 'state_get_context': return { trail: [] };
    case 'issue_show': {
      const ref = String(params?.issue_ref);
      const title = EDIT_BEADS.find(([r]) => r === ref)?.[1] ?? ref;
      // the first bead has no decision (the shell row shows only it); the others one short decision each
      const linked = ref === 'knowle-sz00001' ? [] : [{ id: `${ref.slice(-4)}aaaa1-0000-4000-8000-000000000000`, category: 'decision', summary: `Decision of ${ref}: one block per file`, created_at: '2026-12-16T10:00:00.000Z', lifecycle: 'active' }];
      return { issue: { title }, linked };
    }
    case 'knowledge_query': {
      const q = String(params?.query ?? '');
      if (q.startsWith('<task-notification')) return answer('query-task-notification.json');
      if (q.startsWith('why does the session goal')) return answer('query-real-question.json');
      if (q.startsWith('từ giờ không được retry')) return answer('query-person-rule.json');
      return PUSH_QUERY_ANSWER;
    }
    default: return {};
  }
}
const server: Server = createServer((req, res) => {
  if (req.url === '/health') { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ status: 'ok', project_id: 'size-test' })); return; }
  const chunks: Buffer[] = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    let body: any = {};
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf-8')); } catch { /* none */ }
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id ?? 1, result: rpcAnswer(body.method, body.params) }));
  });
});

// ---- running the hooks -------------------------------------------------------------------------------------------
let rowNo = 0;
/** A fresh session id, goal file and marker folder per row; returns the additionalContext of the hook. */
async function hook(args: string[], payload: Record<string, unknown>, o: { sid: string; goal?: boolean; env?: Record<string, string>; closed?: number; before?: string[][]; sessions?: string; shell?: { tid: string; write: string[] } }): Promise<string> {
  const tmp = join(home, `row-${++rowNo}`);
  mkdirSync(tmp, { recursive: true });
  const sessions = o.sessions ?? join(tmp, 'sessions');
  mkdirSync(join(kgDir, 'state', 'goals'), { recursive: true });
  if (o.goal !== false) {
    const g = fixture('lead-goal-2026-12-16.json');
    writeFileSync(join(kgDir, 'state', 'goals', `${o.sid}.json`), JSON.stringify({ ...g, session_id: o.sid, set_at: new Date(Date.now() - 2 * 3_600_000).toISOString() }));
  }
  NAMED.forEach((r, i) => bead(r, TITLES[r] ?? `Bead ${r}`, i < (o.closed ?? 0) ? 'closed' : 'open'));
  const transcript = join(tmp, `${o.sid}.jsonl`);
  const usage = { input_tokens: 100000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 10 };
  writeFileSync(transcript, [{ type: 'user', message: { role: 'user', content: 'hi' } }, { type: 'assistant', message: { role: 'assistant', content: [], usage } }].map((r) => JSON.stringify(r)).join('\n') + '\n');
  const env = {
    ...process.env, HOME: home, KG_SESSIONS_DIR: sessions, TMPDIR: tmp, CLAUDE_PROJECT_DIR: root, KG_PUSH_NO_DEADLINE: '1', OLLAMA_URL: 'http://127.0.0.1:9',
    CLAUDE_CODE_MESSAGING_SOCKET: '', TMUX_PANE: '', ...(o.env ?? {}),
  } as NodeJS.ProcessEnv;
  const run = (a: string[], p: Record<string, unknown>): Promise<string> => new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, ...a], { cwd: root, env });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.on('close', () => resolve(out));
    endInput(child, JSON.stringify({ session_id: o.sid, transcript_path: transcript, cwd: root, ...p }));
  });
  if (o.shell) {
    // one Bash call: the files are old (backdated), the real start hook leaves its mark, then the command writes `write`
    for (const f of SHELL_FILES) { const old = new Date(Date.now() - 120_000); utimesSync(join(root, f), old, old); }
    await new Promise<void>((res) => { const c = spawn('bash', [START_HOOK], { env }); c.on('close', () => res()); endInput(c, JSON.stringify({ session_id: o.sid, tool_use_id: o.shell!.tid })); });
    for (const f of o.shell.write) appendFileSync(join(root, f), 'written by the command\n');
  }
  for (const pre of o.before ?? []) await run(pre.slice(0, -1), JSON.parse(pre[pre.length - 1]));
  const out = await run(args, payload);
  try { return JSON.parse(out.trim().split('\n').pop() ?? '').hookSpecificOutput.additionalContext ?? ''; } catch { return ''; }
}

// ---- the rows ----------------------------------------------------------------------------------------------------
interface Row {
  name: string; budget: number; old?: number; tol?: number; cut?: boolean;
  run: () => Promise<string>;
  /** content the row must hold (KG_SIZE_CONTENT); empty = only "prints something" when budget > 0 */
  has?: string[]; name_hook: string;
}
const TASK_NOTIFICATION = '<task-notification>\n<task-id>abc123</task-id>\n<status>completed</status>\n<summary>Agent "plan hook injections" completed</summary>\n<result>The planner finished the Epic for the hook injections bead and the review passed with no findings.</result>\n</task-notification>';
const REAL_QUESTION = 'why does the session goal disappear after clear when I anchor a bead?';
const PERSON_RULE = 'từ giờ không được retry test khi nó fail';
const prime = (sid: string, source: string, env: Record<string, string> = {}, goal = true) => hook(['prime'], { source }, { sid, goal, env });
/** Prime first (writes the goal ledger with this build's own hash), then the prompt: "goal not due". */
const promptNotDue = (sid: string, prompt: string) => hook(['context'], { prompt }, { sid, before: [['prime', JSON.stringify({ source: 'startup' })]] });
const EDIT_FILE = join(root, 'lib', 'a.dart');
const edit = (sid: string, file = EDIT_FILE, before?: string[][]) => hook(['goal', 'pre-edit'], { tool_name: 'Edit', tool_input: { file_path: file } }, { sid, before });
const ok = (res: unknown): string => JSON.stringify({ content: [{ type: 'text', text: JSON.stringify({ ok: true, data: res }) }] });
void ok;
const envelopeResp = [{ type: 'text', text: JSON.stringify({ ok: true, data: {} }) }];

const ROWS: Row[] = [
  { name: 'Start', name_hook: 'start', budget: 3200, old: 4671, tol: 400, cut: true, run: () => prime('SZ-START', 'startup'), has: ['Goal:', 'Focus:', 'Next:', 'Tasks:', 'Plans:', 'Decisions:', 'Knowledge:', 'Promises:', 'Session:'] },
  { name: 'Start after compaction', name_hook: 'start', budget: 3200, old: 4665, tol: 400, cut: true, run: () => prime('SZ-COMPACT', 'compact'), has: ['Goal:', 'Focus:', 'Next:', 'Tasks:', 'Plans:', 'Decisions:', 'Knowledge:', 'Promises:', 'Session:'] },
  { name: 'Start after /clear', name_hook: 'start', budget: 1200, /* old 1250: the recorded inputs print 1508 on the old code (packet block of the real project differs): no old-figure check */ cut: true, has: ['Goal:', 'Promises:', 'Session:'], run: async () => {
    // the pointer names the lead's earlier session: a real /clear start links the new id to it and finds the goal
    const sock = { CLAUDE_CODE_MESSAGING_SOCKET: '/tmp/x/123.sock' };
    const sessions = join(home, 'clear-sessions');
    await hook(['prime'], { source: 'startup' }, { sid: 'SZ-LEAD', env: sock, sessions });
    return hook(['prime'], { source: 'clear' }, { sid: 'SZ-CLEAR', goal: false, env: sock, sessions });
  } },
  { name: 'Prompt "ok", goal not due', name_hook: 'prompt', budget: 0, old: 0, tol: 30, run: () => promptNotDue('SZ-OK1', 'ok') },
  { name: 'Prompt "ok", goal due', name_hook: 'prompt', budget: 1000, old: 983, tol: 30, has: ['Goal:'], run: () => hook(['context'], { prompt: 'ok' }, { sid: 'SZ-OK2' }) },
  { name: 'Prompt task notification, goal not due', name_hook: 'prompt', budget: 0, old: 1506, tol: 30, cut: true, run: () => promptNotDue('SZ-TN', TASK_NOTIFICATION) },
  { name: 'Prompt real question, goal not due', name_hook: 'prompt', budget: 400, /* old 1498: the recorded answer prints 1408 on the old code (the Epic chunk grew between measure and record) */ cut: true, has: ['Hits:'], run: () => promptNotDue('SZ-RQ', REAL_QUESTION) },
  { name: 'Prompt with a person rule, goal not due', name_hook: 'prompt', budget: 600, /* old 594: the recorded answer holds no hit at the old 0.45 gate, so the old code prints 0 */ has: ['standing rule'], run: () => promptNotDue('SZ-PR', PERSON_RULE) },
  { name: 'Edit, first edit of a file', name_hook: 'edit', budget: 1100, old: 1994, tol: 100, cut: true, has: ['Goal:', 'Packet:', 'Module:', 'Push:'], run: () => edit('SZ-E1') },
  { name: 'Edit, same file again', name_hook: 'edit', budget: 400, old: 1755, /* no tol: the recorded inputs do not explain the 1755 figure (see the report) */ cut: true, has: ['Goal:'], run: () => edit('SZ-E2', EDIT_FILE, [['goal', 'pre-edit', JSON.stringify({ tool_name: 'Edit', tool_input: { file_path: EDIT_FILE } })]]) },
  { name: 'Shell, one changed file with one bead', name_hook: 'shell', budget: 250, old: 210, tol: 100, has: ['Push: lib/b.dart'], run: () => hook(['goal', 'post-shell'], { tool_name: 'Bash', tool_use_id: 'toolu_sz1', tool_input: { command: 'sed -i s/b1/b2/ lib/b.dart' } }, { sid: 'SZ-SH', shell: { tid: 'toolu_sz1', write: ['lib/b.dart'] } }) },
  { name: 'Shell, read-only command on a dirty tree', name_hook: 'shell', budget: 0, run: () => hook(['goal', 'post-shell'], { tool_name: 'Bash', tool_use_id: 'toolu_sz2', tool_input: { command: 'git status' } }, { sid: 'SZ-SH0', shell: { tid: 'toolu_sz2', write: [] } }) },
  { name: 'Shell, five changed files', name_hook: 'shell', budget: 1500, has: ['Push: lib/', 'skipped (over 3 files)'], run: () => hook(['goal', 'post-shell'], { tool_name: 'Bash', tool_use_id: 'toolu_sz3', tool_input: { command: 'dart format lib' } }, { sid: 'SZ-SH5', shell: { tid: 'toolu_sz3', write: SHELL_FILES } }) },
  { name: 'Anchor with no goal', name_hook: 'anchor', budget: 400, old: 244, tol: 100, has: ['Check: no session goal'], run: () => hook(['hook', 'post-tool'], { tool_name: 'mcp__knowledge-graph__state_set_context', tool_input: { current_issue: 'knowle-x8jj4wv' }, tool_response: envelopeResp }, { sid: 'SZ-AN', goal: false }) },
  { name: 'Anchor drift, umbrella goal', name_hook: 'anchor', budget: 250, has: ['the goal does not name knowle-uykhm7y'], run: () => hook(['hook', 'post-tool'], { tool_name: 'mcp__knowledge-graph__state_set_context', tool_input: { current_issue: 'knowle-uykhm7y' }, tool_response: envelopeResp }, { sid: 'SZ-AD' }) },
  { name: 'Close of a named bead', name_hook: 'close', budget: 250, has: ['Check: 5 of 8 named beads closed: goal_set to refresh, or goal_clear'], run: () => hook(['hook', 'post-tool'], { tool_name: 'mcp__knowledge-graph__issue_close', tool_input: { issue_ref: 'knowle-79m9b55' }, tool_response: envelopeResp }, { sid: 'SZ-CL', closed: 4 }) },
  { name: 'Goal set by a subagent (not changed)', name_hook: 'goal', budget: 150, old: 108, tol: 20, has: ['goal not changed'], run: () => hook(['hook', 'post-tool'], { agent_id: 'ag1', tool_name: 'mcp__knowledge-graph__goal_set', tool_input: { goal: 'x' } }, { sid: 'SZ-SA' }) },
];

const LABELS = ['Goal', 'Rules', 'Check', 'Focus', 'Next', 'Tasks', 'Plans', 'Decisions', 'Knowledge', 'Promises', 'Packet', 'Step', 'Files', 'Module', 'Push', 'Hits', 'Session'];
function shapeProblem(text: string, name: string): string {
  if (!text) return '';
  const lines = text.split('\n');
  if (lines[0] !== `<kg hook="${name}">`) return `first line is ${JSON.stringify(lines[0])}`;
  if (lines[lines.length - 1] !== '</kg>') return 'no closing line';
  let last = -1;
  for (const l of lines.slice(1, -1)) {
    if (l.startsWith('#')) return `heading line ${JSON.stringify(l.slice(0, 40))}`;
    const m = /^([A-Z][a-z]+): /.exec(l);
    if (m && LABELS.includes(m[1])) {
      const i = LABELS.indexOf(m[1]);
      if (i <= last) return `label ${m[1]} out of order or twice`;
      last = i;
    } else if (!l.startsWith('  ')) return `a line that is no label and no list line: ${JSON.stringify(l.slice(0, 40))}`;
  }
  if (text.includes('**')) return 'bold';
  if (/\p{Extended_Pictographic}/u.test(text)) return 'emoji';
  return '';
}

const texts = new Map<string, string>();
/** The item lines under one label of a block: the label line and its list lines. */
function under(text: string, label: string): string[] {
  const out: string[] = [];
  let on = false;
  for (const l of text.split('\n')) {
    if (l === '</kg>') break;
    if (/^[A-Z][a-z]+: /.test(l)) on = l.startsWith(`${label}: `);
    if (on) out.push(l);
  }
  return out;
}

async function main(): Promise<void> {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  writeFileSync(join(kgDir, 'daemon.port'), String(port));
  mkdirSync(join(home, 'hooks-proj', '.knowledge-graph'), { recursive: true });
  writeFileSync(join(home, 'hooks-proj', '.knowledge-graph', 'config.json'), JSON.stringify({ project_id: 'size-hooks', project_name: 'size-hooks' }));
  spawnSync('bash', [join(HERE, 'setup-hooks.sh')], { cwd: join(home, 'hooks-proj') });
  console.error('Hook injection sizes (bytes/budget)');
  for (const row of ROWS) {
    let text = '';
    try { text = await row.run(); } catch (e) { text = ''; console.error(`  (row ${row.name} threw: ${(e as Error).message})`); }
    const bytes = Buffer.byteLength(text, 'utf-8');
    if (process.env.KG_SIZE_PRINT === '1') console.error(`--- ${row.name}\n${text}`);
    const verdicts: string[] = [];
    const okBytes = bytes <= row.budget;
    verdicts.push(`bytes ${okBytes ? 'ok' : 'FAIL'}`);
    let okShape = true;
    if (SHAPE) { const p = shapeProblem(text, row.name_hook); okShape = !p; verdicts.push(`shape ${okShape ? 'ok' : `FAIL (${p})`}`); }
    let okContent = true;
    if (CONTENT) {
      const need = row.budget > 0 ? (row.has ?? []) : [];
      const missing = need.filter((n) => !text.includes(n));
      okContent = missing.length === 0 && (row.budget === 0 || text !== '');
      verdicts.push(`content ${okContent ? 'ok' : `FAIL (missing ${JSON.stringify(missing)})`}`);
    }
    let okOld = true;
    if (REPORT && row.old !== undefined && row.tol !== undefined) {
      okOld = Math.abs(bytes - row.old) <= row.tol;
      verdicts.push(`old ${row.old} ${okOld ? 'within' : 'OUTSIDE'} ${row.tol}`);
    }
    texts.set(row.name, text);
    const good = okBytes && okShape && okContent && okOld;
    if (!good) failed++;
    console.error(`  ${good ? '✅' : '❌'} ${row.name}${row.cut ? ' (cut)' : ''} ${bytes}/${row.budget}  ${verdicts.join(', ')}`);
  }
  // E-25 / E-41: the caps of the start text and of the hits, on the recorded answers
  const check = (name: string, good: boolean, detail = ''): void => { if (!good) failed++; console.error(`  ${good ? '✅' : '❌'} ${name}${good ? '' : ` ${detail}`}`); };
  if (CONTENT) {
  const st = texts.get('Start') ?? '';
  const tasks = under(st, 'Tasks');
  check('E-25: at most 5 task lines under "N open"', tasks.length >= 2 && tasks.length - 1 <= 6 && /^Tasks: \d+ open/.test(tasks[0]), JSON.stringify(tasks.slice(0, 3)));
  const plans = under(st, 'Plans');
  check('E-25: 3 plan titles, no path, no version', plans.length === 3 && plans.every((l) => !l.includes('/') && !/\(v\d+\)/.test(l)), JSON.stringify(plans));
  const decisions = under(st, 'Decisions');
  check('E-25: 3 decisions, each at most 120 characters', decisions.length === 3 && decisions.every((l) => Array.from(l.replace(/^(Decisions: |  )/, '')).length <= 120), JSON.stringify(decisions.map((l) => l.length)));
  const know = under(st, 'Knowledge');
  check('BR-8: one Knowledge line with counts and the unlinked captures', know.length === 1 && /\d+ chunks; active by domain: .+; \d+ not linked to a bead \(issue_orphans\)/.test(know[0]), know[0]);
  const hits = under(texts.get('Prompt real question, goal not due') ?? '', 'Hits');
  check('E-41: at most 2 hit lines, each an 8-character id and a summary of at most 100 characters', hits.length >= 1 && hits.length <= 2 && hits.every((l) => /^(Hits: |  )[0-9a-f]{8} /.test(l) && Array.from(l.replace(/^(Hits: |  )[0-9a-f]{8} /, '')).length <= 100), JSON.stringify(hits));
  check('the start text holds no old header and no plan path', !/Knowledge Graph active|Session Resume|\.md\b/.test(st), '');
  }
  server.close();
  rmSync(home, { recursive: true, force: true });
  repo.cleanup();
  console.error(`\n${failed === 0 ? 'all passed' : `${failed} failed`}`);
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(2); });
