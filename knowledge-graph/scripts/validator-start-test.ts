#!/usr/bin/env npx tsx
/**
 * kg starts the required code validator itself (Epic knowle-u1n678b). Fixture packets and the fake `claude`; no model.
 *   Part A: `kg change gate` starts it, and when it does not.
 *   Part B: the next line at the last tick and in `kg change status`.
 *   Part C: the one diff rule.
 *   Part D: the retired size-limit key.
 *   Part E: the skill text; no test of the suite can start a real model.
 * Usage: npx tsx scripts/validator-start-test.ts [A|B|C|D|E]
 */
import { existsSync, readFileSync, writeFileSync, unlinkSync, readdirSync, mkdirSync } from 'fs';
import { join, delimiter } from 'path';
import { spawn, spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { makeGoodPacketCopy, withRefs, fakeReviews, TSX, CLI, FIX_TITLE, epicDescription, type GoodPacket, type GoodOptions } from './fixtures/pr-fixture.js';
import { gitc, commitAll } from './fixtures/pr-git.js';
import { answer, ALL_ROWS } from './fixtures/validation-answer.js';
import { writeExe } from './fixtures/exe.js';
import { runGate } from '../src/pr/gate.js';
import { runValidate, type ValidateOptions } from '../src/pr/validate.js';
import { readPacket, writePacket } from '../src/pr/packet-store.js';
import { loadSettings, getSetting } from '../src/pr/settings.js';
import { setupSettings } from '../src/pr/setup.js';
import { setSetting } from '../src/pr/settings-write.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail.slice(0, 600)}` : ''}`); failed++; }
}

const REPO = fileURLToPath(new URL('..', import.meta.url));
const FAKE = join(REPO, 'scripts', 'fixtures', 'fake-runner.mjs');
const NEXT = 'every task is ticked | next: kg change lint --complete, then kg change gate in the background: it runs the code validator; a draft does not wait';
const START = /^kg change gate: starting the code validator \(claude, opus\); it has two runs, each can take up to (\d+) s, twice that when an answer cannot be read; run this command in the background$/m;
const FIX = 'kg change gate (it starts the code validator once nothing else is missing)';
const userFileOf = (g: GoodPacket) => join(g.home, '.knowledge-graph', 'knowledge.json');
const required: GoodOptions = { shared: { code_validator: { required: true, timeout_seconds: 120 } } };

interface Cmd { status: number | null; out: string; err: string }
interface Kit {
  g: GoodPacket;
  env: NodeJS.ProcessEnv;
  starts(): number;
  answers(...texts: string[]): void;
  kg(args: string[], extra?: Record<string, string>, input?: string): Cmd;
  gate(args?: string[], extra?: Record<string, string>): Cmd;
  verdict(): { status?: string; error?: { code: string; message: string } | null };
  commit(name: string): Promise<void>;
  cleanup(): void;
}

async function kit(opts: GoodOptions = required): Promise<Kit> {
  const g = await makeGoodPacketCopy(opts);
  const bin = join(g.repo.tmp, 'bin');
  const log = join(g.repo.tmp, 'fake.log');
  const answersFile = join(g.repo.tmp, 'answers.json');
  writeExe(join(bin, 'claude'), `#!/bin/sh\n[ "$1" = --version ] && exit 0\nexec "${process.execPath}" "${FAKE}" "$@"\n`);
  const env: NodeJS.ProcessEnv = { ...g.env, PATH: `${bin}${delimiter}${g.env.PATH}`, FAKE_RUNNER_LOG: log, FAKE_RUNNER_ANSWERS: answersFile };
  const answers = (...texts: string[]) => writeFileSync(answersFile, JSON.stringify(texts));
  answers(answer());
  const kg = (args: string[], extra: Record<string, string> = {}, input?: string): Cmd => {
    const r = spawnSync(TSX, [CLI, ...args], { cwd: g.root, env: { ...env, ...extra }, encoding: 'utf-8', input });
    return { status: r.status, out: r.stdout ?? '', err: r.stderr ?? '' };
  };
  return {
    g, env, answers, kg,
    starts: () => (existsSync(log) ? readFileSync(log, 'utf-8').split('\n').filter(l => l.includes('"argv"')).length : 0),
    gate: (args = [], extra = {}) => kg(['change', 'gate', ...args], extra),
    verdict: () => JSON.parse(existsSync(join(g.dir, 'verdict.json')) ? readFileSync(join(g.dir, 'verdict.json'), 'utf-8') : '{}'),
    commit: async (name) => {
      writeFileSync(join(g.root, 'lib', `${name}.dart`), `void ${name}() {}\n`);
      commitAll(g.root, withRefs(name, g.beadRef));
      await g.capture(['EV-1', 'EV-3'], ['make', 'gate', 'TEST=test/export_test.dart']);
      await g.capture(['EV-2', 'EV-4', 'EV-5'], ['make', 'gate']);
      await g.resync();
    },
    cleanup: () => g.cleanup(),
  };
}

const all = (c: Cmd) => `exit ${c.status}\n${c.out}${c.err}`;
const gateInProcess = (g: GoodPacket) => runGate({ root: g.root, sessionId: '', userFile: userFileOf(g), env: {} });

async function partA(): Promise<void> {
  console.error('\n📋 Part A: the start');
  let k = await kit();
  try {
    let r = k.gate();
    assert(r.status === 0 && k.starts() === 1 && k.verdict().status === 'pass', 'R-1: a finished packet with no result: one run, then exit 0', all(r));
    assert(START.exec(r.err)?.[1] === '120', 'R-18: the start line names the time limit in force and the background advice, on stderr', r.err);
    r = k.gate();
    assert(r.status === 0 && k.starts() === 1 && !START.test(r.err), 'R-1: a valid pass is not made again', all(r));
    const file = join(k.g.dir, 'OUTPUT.md');
    writeFileSync(file, `${readFileSync(file, 'utf-8')}\n<!-- edited -->\n`);
    fakeReviews(k.g, k.g.set(), { title: FIX_TITLE, description: epicDescription(k.g.set()) });
    r = k.gate();
    assert(r.status === 0 && k.starts() === 2, 'R-2: after an edit of a packet file the next gate starts one new run', all(r));
    await k.commit('later');
    r = k.gate();
    assert(r.status === 0 && k.starts() === 3, 'R-2: after a code commit with fresh proofs the next gate starts one new run', all(r));

    await k.commit('third');
    k.answers(answer({ rows: [...ALL_ROWS.slice(0, 4), ['[R-5] requirement R-5', 'FAIL', 'no test']] }));
    r = k.gate();
    assert(r.status === 1 && k.starts() === 4 && /^V3 verdict\.json: status is fail/m.test(r.out), 'R-4: a run that says fail is judged again in the same command: V3', all(r));
    r = k.gate();
    assert(r.status === 1 && k.starts() === 4 && /^V3 /m.test(r.out), 'R-4: a valid fail starts no run', all(r));
    k.answers(answer({ rows: [...ALL_ROWS.slice(0, 4), ['[R-5] requirement R-5', 'NOT_PROVEN', 'no run']] }));
    await k.commit('repair');
    r = k.gate();
    assert(r.status === 1 && k.starts() === 5 && !/^V2 /m.test(r.out), 'E-11: a repair commit after a fail: the old result is V2 alone and one new run starts', all(r));
    r = k.gate();
    assert(r.status === 1 && k.starts() === 5 && /status is needs_review/.test(r.out), 'R-4: a valid needs_review starts no run', all(r));

    writeFileSync(join(k.g.dir, 'verdict.json'), '{"schema": "kg-pr-verdict/1", "st');
    k.answers(answer());
    r = k.gate();
    assert(r.status === 0 && k.starts() === 6, 'E-3: a verdict.json that does not parse: a run starts', all(r));

    await k.commit('noclaude');
    const none = k.gate([], { PATH: nodeOnlyPath(k.g) });
    assert(none.status === 1 && /launcher "claude" for claude is not on PATH/.test(none.out + none.err) && /^V[12] /m.test(none.out) && k.starts() === 6, 'E-5: claude not on PATH: the refusal line, no run, exit 1', all(none));
    writeFileSync(join(k.g.root, 'lib', 'export.dart'), 'void exportInvoices() { /* dirty */ }\n');
    const d = k.gate();
    assert(k.starts() === 6 && d.status === 1 && /commit or drop the uncommitted edits first/.test(d.out + d.err) && /^V[12] /m.test(d.out), 'E-5: a changed tracked file: the refusal line, no run, exit 1', all(d));
    gitc(k.g.root, 'checkout', '--', 'lib/export.dart');

    const j = k.gate(['--json']);
    let parsed: { exit?: number } = {};
    try { parsed = JSON.parse(j.out); } catch { /* asserted below */ }
    assert(parsed.exit === 0 && k.starts() === 7 && /^validation pass/m.test(j.err), 'E-6: --json with a run: stdout is one JSON object, the run\'s lines on stderr', all(j));

    await k.commit('other');
    gitc(k.g.root, 'checkout', '-q', '-b', 'feat/elsewhere');
    const o = k.gate(['--branch', k.g.branch]);
    assert(o.status === 1 && k.starts() === 7 && /no code check started: this folder has feat\/elsewhere checked out/.test(o.out + o.err), 'R-16, E-7: a folder on another branch: no run, with the reason', all(o));
  } finally { k.cleanup(); }

  k = await kit();
  try {
    const task = join(k.g.dir, 'TODO.md');
    writeFileSync(task, readFileSync(task, 'utf-8').replace('- [x] [T-4.1]', '- [ ] [T-4.1]'));
    const r = k.gate();
    assert(r.status === 1 && k.starts() === 0 && !START.test(r.err), 'R-3: an open task: the findings are printed and no run starts', all(r));
    writeFileSync(task, readFileSync(task, 'utf-8').replace('- [ ] [T-4.1]', '- [x] [T-4.1]'));
    const mod = await import('../src/pr/commands/checks.js') as Record<string, unknown>;
    const startWhy = mod.validatorStart as undefined | ((r: unknown, sessionId?: string) => Promise<{ start: boolean }>);
    const base = await gateInProcess(k.g);
    const v1 = base.violations.filter(v => v.rule === 'V1');
    const with3 = async (rule: string) => startWhy ? (await startWhy({ ...base, violations: [...v1, { rule, file: 'packet', reason: 'x', fix: 'y' }] }, '')).start : undefined;
    assert(await with3('A3') === false && await with3('X6') === false, 'R-3, E-2: V1 with A3 (or any other finding) starts no run');
    assert(await with3('A1') === true && await with3('A2') === true && await with3('U1') === true && await with3('U2') === true, 'R-1: an open answer of the person does not hold the run back');
    assert(startWhy !== undefined && (await startWhy({ ...base, violations: [] }, '')).start === false, 'R-3: a clean gate starts nothing');
  } finally { k.cleanup(); }

  k = await kit();
  try {
    const fail = { FAKE_RUNNER_EXIT: '3', FAKE_RUNNER_STDERR: `login refused ${'x'.repeat(200)}` };
    let r = k.gate([], fail);
    const line = /^V1 packet: the last validation ended with runner_failed: exit 3: .* \| fix: remove the cause, then kg change validate$/m;
    assert(r.status === 1 && k.starts() === 1 && line.test(r.out), 'R-5: a failed run: exit 1 with the V1 error text', all(r));
    const text = line.exec(r.out)?.[0] ?? '';
    assert(text.length > 0 && text.length <= 220, 'R-8: the V1 error text has at most 220 characters', String(text.length));
    writeFileSync(join(k.g.kgDir, 'settings.local.json'), JSON.stringify({ pr: { code_validator: { timeout_seconds: 900 } } }));
    r = k.gate();
    assert(r.status === 1 && k.starts() === 1 && line.test(r.out), 'R-5: the same state starts no new run, also after the time limit changed', all(r));
    assert(k.kg(['change', 'status']).out.includes(text), 'R-5: kg change status prints the same text');
    assert(text !== '' && (await gateInProcess(k.g)).lines.includes(text), 'R-5: the hook\'s judge prints the same text');
    const x = k.kg(['change', 'export']);
    assert(text !== '' && (x.out + x.err).includes(text) && k.starts() === 1, 'R-5, R-9: the export prints the same text and starts nothing', all(x));
    let v = k.kg(['change', 'validate']);
    assert(v.status === 0 && k.starts() === 2, 'R-10: kg change validate starts a run although an error result exists', all(v));
    v = k.kg(['change', 'validate']);
    assert(v.status === 0 && k.starts() === 3, 'R-10: and although a valid result exists', all(v));
    await k.commit('after');
    k.gate([], fail);
    await k.commit('newer');
    r = k.gate();
    assert(r.status === 0 && k.starts() === 5, 'E-4: an error result of an older diff: a run starts', all(r));
  } finally { k.cleanup(); }

  k = await kit();
  try {
    const q = await gateInProcess(k.g);
    assert(q.lines.includes(`V1 packet: no local validation | fix: ${FIX}`) && k.starts() === 0, 'R-9: the judge starts nothing and its V1 line names kg change gate', q.lines.join('\n'));
    const x = k.kg(['change', 'export']);
    assert((x.out + x.err).includes(FIX) && k.starts() === 0, 'R-9: the export starts nothing and names kg change gate', all(x));
    const h = k.kg(['change', 'gate', '--hook'], {}, JSON.stringify({ tool_name: 'Bash', cwd: k.g.root, tool_input: { command: 'gh pr create --title t --body b' } }));
    assert(h.status === 2 && h.err.includes(FIX) && k.starts() === 0, 'R-9: the hook starts nothing and names kg change gate', all(h));
    k.kg(['change', 'validate']);
    await k.commit('stale');
    const s = await gateInProcess(k.g);
    assert(s.lines.some(l => l.startsWith('V2 ') && l.endsWith(`| fix: ${FIX}`)), 'R-9: the V2 line names kg change gate', s.lines.join('\n'));
    assert(/validation: pass .*stale \(kg change gate\)/.test(k.kg(['change', 'status']).out), 'R-9: the status line of a stale result names kg change gate');
  } finally { k.cleanup(); }

  // R-6 and the order of R-18: a held runner, SIGTERM during the run
  k = await kit();
  try {
    const loader = join(REPO, 'node_modules', 'tsx', 'dist', 'esm', 'index.mjs');
    const hold = join(k.g.repo.tmp, 'never');
    const log = String(k.env.FAKE_RUNNER_LOG);
    const child = spawn(process.execPath, ['--import', loader, CLI, 'change', 'gate'], { cwd: k.g.root, env: { ...k.env, FAKE_RUNNER_GATE: hold }, stdio: ['ignore', 'pipe', 'pipe'] });
    let errText = '';
    child.stderr.on('data', d => { errText += String(d); });
    child.stdout.on('data', () => {});
    const ended = new Promise<number | null>(res => child.on('close', code => res(code)));
    let over = false;
    void ended.then(() => { over = true; });
    while (!over && !(existsSync(log) && readFileSync(log, 'utf-8').includes('"argv"'))) await new Promise(res => setTimeout(res, 50));
    const running = !over;
    const cwd = running ? String(JSON.parse(readFileSync(log, 'utf-8').split('\n')[0]).cwd) : '';
    assert(running && START.test(errText), 'R-18: the start line is printed before the runner answers', errText);
    if (running) child.kill('SIGTERM');
    const code = await ended;
    assert(running && code === 130 && !existsSync(join(k.g.dir, 'verdict.json')) && !existsSync(cwd), 'R-6: SIGTERM during the run: exit 130, no verdict.json, no sealed copy', `exit ${code} ${errText}`);
    const r = k.gate();
    assert(r.status === 0 && k.starts() === 2, 'R-6: the next gate starts a run', all(r));
  } finally { k.cleanup(); }

  // E-1: agent review mode requires the validation although the setting is off
  k = await kit({});
  try {
    const p = readPacket(k.g.dir);
    p.review_mode = 'agent';
    p.author_model = 'sonnet';
    writePacket(k.g.dir, p);
    await k.g.resync();
    const r = k.gate();
    assert(r.status === 0 && k.starts() === 1, 'E-1: a packet in agent review mode with the setting off: the gate starts the run', all(r));
  } finally { k.cleanup(); }

  // R-7: nothing required
  k = await kit({});
  try {
    const r = k.gate();
    assert(r.status === 0 && k.starts() === 0 && r.err.indexOf('code validator') === -1, 'R-7: a packet that does not require validation: the gate starts nothing', all(r));
    k.kg(['change', 'tick', 'T-4.1', '--undo']);
    const t = k.kg(['change', 'tick', 'T-4.1']);
    const s = k.kg(['change', 'status']);
    assert(t.status === 0 && k.starts() === 0 && !(t.out + t.err + s.out + s.err).includes('every task is ticked'), 'R-7: and tick and status print no new line', all(t) + all(s));
  } finally { k.cleanup(); }
}

/** A PATH with node, git and make but no `claude` at all. */
function nodeOnlyPath(g: GoodPacket): string {
  const bin = join(g.repo.tmp, 'node-only');
  mkdirSync(bin, { recursive: true });
  if (!existsSync(join(bin, 'node'))) writeExe(join(bin, 'node'), `#!/bin/sh\nexec "${process.execPath}" "$@"\n`);
  return `${bin}${delimiter}/usr/bin${delimiter}/bin`;
}

async function partB(): Promise<void> {
  console.error('\n📋 Part B: the next line');
  assert(NEXT.length <= 220, 'R-8: the next line has at most 220 characters', String(NEXT.length));
  const k = await kit();
  try {
    const has = (c: Cmd) => (c.out + c.err).includes(NEXT);
    k.kg(['change', 'tick', 'T-4.1', '--undo']);
    k.kg(['change', 'tick', 'T-3.2', '--undo']);
    let t = k.kg(['change', 'tick', 'T-3.2']);
    assert(t.status === 0 && !has(t), 'R-8: a tick with another task open prints no next line', all(t));
    assert(!has(k.kg(['change', 'status'])), 'R-17: status with a task open prints no next line');
    t = k.kg(['change', 'tick', 'T-4.1']);
    assert(t.status === 0 && t.out.split('\n').includes(NEXT), 'R-8: the tick of the last open task prints the next line', all(t));
    let s = k.kg(['change', 'status']);
    assert(s.out.split('\n').includes(NEXT), 'R-17: status prints the next line while there is no result', all(s));
    t = k.kg(['change', 'tick', 'T-4.1', '--undo']);
    assert(!has(t) && !has(k.kg(['change', 'status'])), 'E-8: taking the last tick back prints no next line', all(t));
    k.kg(['change', 'tick', 'T-4.1']);
    k.kg(['change', 'validate']);
    s = k.kg(['change', 'status']);
    assert(!has(s), 'R-17: with a valid result status prints no next line', all(s));
    await k.commit('after');
    s = k.kg(['change', 'status']);
    assert(has(s), 'R-17: with a stale result (V2) status prints it again', all(s));
    k.kg(['change', 'validate'], { FAKE_RUNNER_EXIT: '3' });
    s = k.kg(['change', 'status']);
    assert(!has(s) && /^V1 packet: the last validation ended with runner_failed/m.test(s.out), 'R-8: after a failed run the V1 error text takes its place', all(s));
    k.kg(['change', 'tick', 'T-4.1', '--undo']);
    t = k.kg(['change', 'tick', 'T-4.1']);
    assert(!has(t), 'R-8: the tick prints the V1 error text, not the next line, when the last run failed for this state', all(t));
  } finally { k.cleanup(); }
}

async function partC(): Promise<void> {
  console.error('\n📋 Part C: the diff rule');
  const k = await kit();
  try {
    const g = k.g;
    const file = join(g.repo.tmp, 'prompt.md');
    const print = async () => { await runValidate({ root: g.root, printPrompt: file, sessionId: '', userFile: userFileOf(g), env: {} }); return readFileSync(file, 'utf-8'); };
    const rawDiff = () => spawnSync('git', ['-c', 'core.quotepath=off', 'diff', '--no-color', '--no-ext-diff', '--no-renames', '--unified=3', 'main', 'HEAD', '--', '.', ':(exclude,glob)**/.knowledge-graph/**'], { cwd: g.root, encoding: 'utf-8', maxBuffer: 1 << 26 }).stdout;
    const big = join(g.root, 'lib', 'big.txt');
    const sized = (n: number) => { writeFileSync(big, `${'a'.repeat(n)}\n`); commitAll(g.root, withRefs('big', g.beadRef)); return Buffer.byteLength(rawDiff()); };
    const first = sized(1000);
    assert(sized(1000 + 400000 - first) === 400000, 'fixture: a diff of exactly 400,000 bytes');
    let p = await print();
    assert(p.includes(rawDiff().trimEnd()), 'R-11: a diff of 400,000 bytes is in the question');
    assert(sized(1000 + 400001 - first) === 400001, 'fixture: a diff of 400,001 bytes');
    p = await print();
    assert(p.includes('The diff is 400001 bytes, above 400000') && !p.includes('diff --git'), 'R-11: a diff of 400,001 bytes is not in the question');
    unlinkSync(join(g.root, 'lib', 'export.dart'));
    commitAll(g.root, withRefs('delete', g.beadRef));
    // the deletion takes less room in the diff than the change it replaces, so the big file grows to stay above the limit
    assert(sized(1000 + 400000 - first + 2000) > 400000, 'fixture: with a deleted file the diff is above the limit');
    const expected = rawDiff().trimEnd();
    p = await print();
    assert(/The diff is \d+ bytes, above 400000, so it is in \.knowledge-graph\/packet\/change\.diff of your working folder: read it in parts with Read \(offset, limit\) or search it with Grep\./.test(p) && !p.includes('diff --git'), 'R-11: above 400,000 bytes the question names the file', p.slice(p.indexOf('----- diff -----')));
    assert(p.includes('- lib/export.dart (deleted by this change)'), 'E-10: the deleted file stays in the Not viewable list');
    const out = join(g.repo.tmp, 'packet-out');
    const v = await runValidate({ root: g.root, sessionId: '', userFile: userFileOf(g), env: { ...k.env, FAKE_RUNNER_PACKET_OUT: out } });
    const got = existsSync(join(out, 'change.diff')) ? readFileSync(join(out, 'change.diff'), 'utf-8') : '';
    assert(got === expected, 'R-11: change.diff of the sealed copy is byte for byte the text the question would have held', `${v.lines.join('; ')} ${got.length}/${expected.length}`);
    assert(got.includes('-void exportInvoices()'), 'E-10: the deleted lines are in the diff file');
    const small = join(g.repo.tmp, 'small.md');
    await runValidate({ root: g.root, printPrompt: small, sessionId: '', userFile: userFileOf(g), env: {}, inlineDiffBytes: 10 } as ValidateOptions);
    assert(readFileSync(small, 'utf-8').includes('above 10, so it is in .knowledge-graph/packet/change.diff'), 'R-11: a test reaches another limit only through the code field', '');
  } finally { k.cleanup(); }
}

async function partD(): Promise<void> {
  console.error('\n📋 Part D: the retired key');
  const k = await kit({});
  try {
    const g = k.g;
    const shared = join(g.kgDir, 'settings.json');
    const local = join(g.kgDir, 'settings.local.json');
    const read = (f: string) => JSON.parse(readFileSync(f, 'utf-8'));
    const put = (f: string, v: unknown) => writeFileSync(f, `${JSON.stringify(v, null, 2)}\n`);
    const keys = ['code_validator', 'validator'];
    for (const [where, f] of [['shared', shared], ['local', local], ['user', userFileOf(g)]] as const) {
      for (const block of keys) {
        const before = existsSync(f) ? readFileSync(f, 'utf-8') : null;
        const obj = before ? JSON.parse(before) : {};
        obj.pr = { ...(obj.pr ?? {}), [block]: { ...(obj.pr?.[block] ?? {}), max_diff_bytes: 10 } };
        put(f, obj);
        const s = loadSettings({ projectRoot: g.root, userFile: userFileOf(g), env: {} });
        const found = s.findings.filter(x => /max_diff_bytes/.test(x.message));
        assert(found.length === 0 && getSetting(s, `pr.${block}.max_diff_bytes`) === undefined && getSetting(s, 'pr.code_validator.max_diff_bytes') === undefined, `R-12: pr.${block}.max_diff_bytes in the ${where} file loads with no finding and no value`, JSON.stringify(found));
        const file = join(g.repo.tmp, 'p.md');
        await runValidate({ root: g.root, printPrompt: file, sessionId: '', userFile: userFileOf(g), env: {} });
        assert(readFileSync(file, 'utf-8').includes('diff --git'), `R-12: a value of 10 in the ${where} file (${block}) leaves a small diff in the question`);
        const show = k.kg(['settings', 'show']);
        const doctor = k.kg(['doctor']);
        assert(show.status === 0 && !/max_diff_bytes/.test(show.out + show.err + doctor.out + doctor.err), `R-12: kg settings show and kg doctor do not list it (${where}, ${block})`, show.out + doctor.out);
        if (before === null) unlinkSync(f); else writeFileSync(f, before);
      }
    }
    const s0 = read(shared);
    s0.pr.code_validator = { ...s0.pr.code_validator, max_diff_bytes: 5 };
    s0.pr.remote = 'origin';
    put(shared, s0);
    put(local, { pr: { validator: { max_diff_bytes: 6 }, evidence: { tail_lines: 3 } } });
    let r = setupSettings(g.root, { userFile: userFileOf(g) });
    assert(r.messages.includes('removed pr.code_validator.max_diff_bytes (no longer used) from .knowledge-graph/settings.json; commit it') && r.messages.includes('removed pr.validator.max_diff_bytes (no longer used) from .knowledge-graph/settings.local.json') && !r.messages.some(m => m.startsWith('renamed')), 'R-13: kg init removes the key from both files and says so', r.messages.join('\n'));
    assert(!/max_diff_bytes/.test(readFileSync(shared, 'utf-8') + readFileSync(local, 'utf-8')) && read(shared).pr.remote === 'origin' && read(local).pr.evidence.tail_lines === 3 && read(shared).pr.code_validator.model === 'opus', 'R-13: each other key is kept');
    const bytes = readFileSync(shared, 'utf-8') + readFileSync(local, 'utf-8');
    r = setupSettings(g.root, { userFile: userFileOf(g) });
    assert(r.messages.length === 0 && readFileSync(shared, 'utf-8') + readFileSync(local, 'utf-8') === bytes, 'R-13: a second run changes nothing', r.messages.join('\n'));
    const s1 = read(shared);
    s1.pr.code_validator = { max_diff_bytes: 5 };
    put(shared, s1);
    unlinkSync(local);
    setupSettings(g.root, { userFile: userFileOf(g) });
    const cv = read(shared).pr.code_validator;
    assert(!('max_diff_bytes' in cv) && cv.runner === 'claude' && cv.model === 'opus' && cv.timeout_seconds === 1500 && cv.required === false, 'E-9: a block holding only the retired key: the usual fields are filled and the key is gone', JSON.stringify(cv));
    const before = readFileSync(shared, 'utf-8');
    const set = k.kg(['settings', 'set', 'pr.code_validator.max_diff_bytes', '5']);
    assert(set.status === 2 && (set.out + set.err).includes('pr.code_validator.max_diff_bytes is no longer a setting: kg decides how the validator receives the diff | fix: nothing to set; kg settings unset pr.code_validator.max_diff_bytes removes an old line') && readFileSync(shared, 'utf-8') === before, 'R-14: kg settings set of the retired key exits 2 with the refusal and writes nothing', all(set));
    let threw = '';
    try { setSetting({ projectRoot: g.root, layer: 'shared', key: 'pr.validator.max_diff_bytes' }, 5); } catch (e) { threw = (e as Error).message; }
    assert(/pr\.validator\.max_diff_bytes is no longer a setting/.test(threw), 'R-14: so does the older name', threw);
  } finally { k.cleanup(); }
}

async function partE(): Promise<void> {
  console.error('\n📋 Part E: the skill text; no real model in the suite');
  const skill = readFileSync(join(REPO, 'skills', 'kg-work', 'SKILL.md'), 'utf-8');
  assert(/kg change gate` starts the code validator/.test(skill) && /background/.test(skill) && /draft is no reason to wait/.test(skill), 'R-15: the kg-work skill says the gate starts the validator, in the background, and a draft is no reason to wait');
  assert(!/(run the draft open|push)[^\n]*`kg change validate`/.test(skill), 'R-15: the push-first order names kg change gate, not kg change validate');

  // the guard: the fixture puts a claude that starts no model first on PATH, so a test without its own fake reaches only that one
  const g = await makeGoodPacketCopy(required);
  try {
    const which = spawnSync('/bin/sh', ['-c', 'command -v claude'], { env: g.env, encoding: 'utf-8' }).stdout.trim();
    assert(which === join(REPO, 'scripts', 'fixtures', 'no-model', 'claude'), 'R-19: a test with no fake of its own reaches the stand-in, never a real claude', which);
    const r = spawnSync(which, [], { encoding: 'utf-8' });
    assert(r.status === 97 && /no test may start a real model/.test(r.stderr), 'R-19: the stand-in starts nothing');
  } finally { g.cleanup(); }
  // every test file that can run the gate command on a finished packet takes its packet from that fixture
  const bad = readdirSync(join(REPO, 'scripts')).filter(f => f.endsWith('.ts')).filter((f) => {
    const t = readFileSync(join(REPO, 'scripts', f), 'utf-8');
    return /'(?:pr|change)',\s*'gate'/.test(t) && !t.includes('fixtures/pr-fixture') && /code_validator|review_mode|require_validation/.test(t);
  });
  assert(bad.length === 0, 'R-19: each test that runs the gate command with a required validation uses the guarded fixture', bad.join(', '));
}

const only = process.argv[2];
for (const [name, part] of [['A', partA], ['B', partB], ['C', partC], ['D', partD], ['E', partE]] as const) {
  if (only && only !== name) continue;
  try { await part(); }
  catch (e) { assert(false, `part ${name} threw`, (e as Error).stack); }
}
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
