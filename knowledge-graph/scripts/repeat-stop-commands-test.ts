#!/usr/bin/env npx tsx
/**
 * The commands around the stop after repeated fails of the code check (knowle-6ce0k8n): validate, gate, status,
 * `ask recheck` and `new`. Fixture packets, the command line and the stand-in AI program, whose log shows how often it was
 * started; no model, no daemon. Part A writes the history itself and needs nothing of the new code, so on the old code it
 * fails because the runner was started.
 * Usage: npx tsx scripts/repeat-stop-commands-test.ts
 */
import { spawn } from 'child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join, relative } from 'path';
import { standIn, type Stand } from './fixtures/early-read-run.js';
import { CLI, TSX, makeGoodPacketCopy, writeBead, type GoodPacket } from './fixtures/pr-fixture.js';
import { gitc } from './fixtures/pr-git.js';
import { answer, ALL_ROWS, type RowSpec } from './fixtures/validation-answer.js';
import { sha256Hex } from '../src/pr/diff-hash.js';
import { openPacket, readPacket, writePacket } from '../src/pr/packet-store.js';
import { fullTemplateCheck } from '../src/pr/lint.js';
import { abandonPacket } from '../src/pr/steps.js';
import { recordPersonPrompt } from '../src/pr/person-prompt.js';
import { answerApproval, approvalsDir, listApprovals, readApproval } from '../src/approvals/store.js';
import { closeAsks } from '../src/approvals/close-asks.js';
import { readBoard } from '../src/board/reader.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

interface Out { status: number | null; out: string; err: string }
interface Kit {
  g: GoodPacket; s: Stand; history: string;
  kg(args: string[], session?: string, cwd?: string): Promise<Out>;
  /** Starts of the stand-in since the last `reset`. */
  starts(): number;
  reset(answers?: string[]): void;
  records(): ReturnType<typeof listApprovals>;
}

const marks = mkdtempSync(join(tmpdir(), 'kg-stopc-marks-'));
const KGENV = { TMPDIR: marks } as NodeJS.ProcessEnv;

async function kit(prefix: string, editTemplates?: (dir: string) => void): Promise<Kit> {
  const g = await makeGoodPacketCopy({ prefix, editTemplates });
  const s = standIn(g);
  const dir = join(g.repo.tmp, 'stand');
  const sessions = join(g.repo.tmp, 'sessions');
  mkdirSync(sessions, { recursive: true });
  // the gate starts the code check only where the project requires it
  writeFileSync(s.userFile, JSON.stringify({ pr: { code_validator: { required: true } } }));
  const env = { ...g.env, ...s.env(), TMPDIR: marks, KG_SESSIONS_DIR: sessions, KG_PUSH_NO_DEADLINE: '1' };
  const logs = [s.log, `${s.log}.effects`];
  return {
    g, s, history: join(g.dir, 'verdicts.jsonl'),
    kg: (args, session = '', cwd = g.root) => new Promise(resolve => {
      const c = spawn(TSX, [CLI, ...args], { cwd, env: { ...env, CLAUDE_CODE_SESSION_ID: session } });
      let out = '';
      let err = '';
      c.stdout.on('data', d => { out += d; });
      c.stderr.on('data', d => { err += d; });
      c.on('close', status => resolve({ status, out, err }));
    }),
    starts: () => logs.reduce((n, f) => n + (existsSync(f) ? readFileSync(f, 'utf-8').split('\n').filter(l => l.includes('"argv"')).length : 0), 0),
    reset: (answers = [answer()]) => {
      for (const f of [...logs, join(dir, 'count')]) rmSync(f, { force: true });
      writeFileSync(join(dir, 'answers.json'), JSON.stringify(answers));
    },
    records: () => listApprovals(g.kgDir),
  };
}

const IDS = ['R-1', 'R-2', 'R-3', 'R-4', 'R-5'];
const check = (...fails: string[]): string => JSON.stringify({ requirements: IDS.map(id => ({ id, result: fails.includes(id) ? 'fail' : 'pass', reason: fails.includes(id) ? `no handling of ${id}` : 'lib/export.dart:1' })) });
/** The history as an older kg left it: lines and no mark. */
function writeHistory(k: Kit, ...lines: string[]): void {
  writeFileSync(k.history, lines.map(l => `${l}\n`).join(''));
  const p = readPacket(k.g.dir) as any;
  delete p.check_history;
  writePacket(k.g.dir, p);
}
const failing = (id: string): string => answer({ rows: ALL_ROWS.map((r): RowSpec => (r[0].startsWith(`[${id}]`) ? [r[0], 'FAIL', `no handling of ${id}`] : r)) });
const walk = (dir: string): string[] => readdirSync(dir).flatMap(f => { const p = join(dir, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
const snapshot = (dir: string): string => walk(dir).sort().map(f => `${relative(dir, f)} ${sha256Hex(readFileSync(f, 'utf-8'))}`).join('\n');
const PREFIX = 'no further code check: ';
const nonEmpty = (t: string): string[] => t.split('\n').filter(Boolean);
/** The stop lines and the form of a table that follows them. */
const onlyStop = (text: string): boolean => nonEmpty(text).every(l => l.startsWith(PREFIX) || l.startsWith('### Situations of ') || l.startsWith('Test: ') || l.startsWith('|'));

// ── Part A: the ways to start a check (R-6, E-11) ──────────────────────────
async function ways(): Promise<void> {
  console.error('\n📋 A: the ways to start a check while the packet is held (R-6, E-11)');
  const k = await kit('kg-stopc-a-');
  try {
    for (const [name, checks, first] of [
      ['two fails', [check('R-1'), check('R-1')], `${PREFIX}R-1 failed 2 checks: no table of situations in OUTPUT.md`],
      ['three fails', [check('R-1'), check('R-1'), check('R-1')], `${PREFIX}R-1 failed 3 checks | the person decides | `],
    ] as Array<[string, string[], string]>) {
      writeHistory(k, ...checks);
      for (const [way, args] of [['validate', []], ['validate --runner --base --packet', ['--runner', 'claude', '--base', 'main', '--packet', k.g.id]]] as Array<[string, string[]]>) {
        k.reset();
        const before = snapshot(k.g.dir);
        const r = await k.kg(['change', 'validate', ...args]);
        assert(k.starts() === 0, `R-6: ${name}: ${way} starts no runner`, `${k.starts()} start(s), exit ${r.status}: ${r.out.slice(0, 200)}`);
        assert(r.status === 2 && r.out.startsWith(first) && onlyStop(r.out), `R-6: ${name}: ${way}: exit 2 and only the stop lines`, `${r.status}: ${r.out}${r.err}`);
        assert(snapshot(k.g.dir) === before, `R-6: ${name}: ${way}: no file of the packet folder changes`);
      }
      for (const json of [false, true]) {
        writeHistory(k, ...checks);
        k.reset();
        rmSync(join(k.g.dir, 'verdict.json'), { force: true }); // only the check is missing, so gate would start one
        const r = await k.kg(['change', 'gate', ...(json ? ['--json'] : [])]);
        const way = json ? 'gate --json' : 'gate';
        assert(k.starts() === 0, `R-6: ${name}: ${way} starts no runner`, `${k.starts()} start(s), exit ${r.status}`);
        assert(r.status === 1, `R-6: ${name}: ${way}: the exit number of the findings`, `${r.status}: ${r.out}${r.err}`);
        if (json) {
          let parsed: any = null;
          try { parsed = JSON.parse(r.out); } catch { /* reported below */ }
          assert(parsed?.exit === 1 && nonEmpty(r.err).some(l => l.startsWith(first)), `R-6: ${name}: gate --json: one object on stdout, the lines on stderr`, `${r.out.slice(0, 100)} / ${r.err}`);
        } else assert(nonEmpty(r.out).some(l => l.startsWith(first)), `R-6: ${name}: gate prints the lines on stdout`, r.out);
      }
    }
    k.reset();
    const early = await k.kg(['change', 'validate', '--early']);
    assert(k.starts() > 0 && !early.out.includes(PREFIX), 'R-6: validate --early runs as today', `${early.status}: ${early.out}`);
    const file = join(k.g.repo.tmp, 'question.txt');
    const printed = await k.kg(['change', 'validate', '--print-prompt', file]);
    assert(printed.status === 0 && existsSync(file) && !printed.out.includes(PREFIX), 'R-6: validate --print-prompt as today', printed.out);
    const src = new URL('../src', import.meta.url).pathname;
    const callers = walk(src).filter(f => f.endsWith('.ts') && /\brepeatStop\(/.test(readFileSync(f, 'utf-8'))).map(f => relative(src, f)).sort();
    assert(callers.join() === 'pr/commands/checks.ts,pr/commands/packet.ts,pr/commands/status.ts,pr/repeat-stop.ts,pr/validate.ts' || callers.join() === 'pr/commands/checks.ts,pr/commands/status.ts,pr/repeat-stop.ts,pr/validate.ts',
      'R-6: lint, output review, evidence run, export and the commit check do not call repeatStop', callers.join());
    const linked = join(k.g.repo.tmp, 'linked');
    gitc(k.g.root, 'worktree', 'add', '-q', '--detach', linked, 'HEAD');
    k.reset();
    const w = await k.kg(['change', 'validate', '--packet', k.g.id], '', linked);
    assert(w.status === 2 && w.out.startsWith(PREFIX) && k.starts() === 0, 'E-11: from a linked worktree the same history holds', `${w.status}: ${w.out}${w.err}`);
  } finally { k.g.cleanup(); }
}

// ── Part B: the lines after a check and in status (R-7, E-8) ───────────────
async function lines(): Promise<void> {
  console.error('\n📋 B: the lines after a check and in status (R-7, E-8)');
  const k = await kit('kg-stopc-b-');
  try {
    const status = async (): Promise<string[]> => nonEmpty((await k.kg(['change', 'status'])).out);
    k.reset([failing('R-1')]);
    const one = await k.kg(['change', 'validate']);
    assert(one.status === 1 && !one.out.includes(PREFIX), 'R-7: after a first fail no line', one.out);
    assert(!(await status()).some(l => l.startsWith(PREFIX)), 'R-7: status prints no line when nothing is held');
    k.reset([failing('R-1')]);
    const two = await k.kg(['change', 'validate']);
    const out = nonEmpty(two.out);
    const at = out.findIndex(l => l.startsWith(PREFIX));
    const table = `${PREFIX}R-1 failed 2 checks: no table of situations in OUTPUT.md | fix: complete each table in OUTPUT.md, then kg change output review, then repair the code for each situation | reasons of all checks: ${k.history}`;
    assert(two.status === 1 && at > 0 && out[at] === table && out.length === at + 5 && out[at + 1] === '### Situations of R-1' && !two.out.includes('failed again'), 'R-7: validate prints the lines of the new state last', two.out);
    const shown = await status();
    const v = shown.findIndex(l => l.startsWith('validation:'));
    assert(v >= 0 && shown[v + 1] === table, 'R-7: status prints them below the validation line', shown.join('\n'));
    writeHistory(k, ...Array.from({ length: 18 }, (_, i) => check(...[i >= 8 ? 'R-1' : '', i >= 13 ? 'R-2' : '', i >= 15 ? 'R-3' : ''])));
    const old = (await status()).filter(l => l.startsWith(PREFIX));
    assert(old.length === 2 && old[0].startsWith(`${PREFIX}R-1 failed 10 checks, R-2 failed 5 checks, R-3 failed 3 checks | the person decides | `) && old[1].startsWith(`${PREFIX}R-1 failed 10 checks: `), 'E-8: 18 failed checks and no mark: both lines', old.join('\n'));
  } finally { k.g.cleanup(); }
}

// ── Part C: the question (R-8, R-9, E-4, E-6) ──────────────────────────────
async function question(): Promise<void> {
  console.error('\n📋 C: kg change ask recheck (R-8, R-9, E-4, E-6)');
  const k = await kit('kg-stopc-c-');
  try {
    const long = 'x'.repeat(400);
    const three = [check('R-1', 'R-2'), check('R-1', 'R-2'), check('R-1', 'R-2').replace('no handling of R-2', long)];
    const answered = (): string[] => readFileSync(k.history, 'utf-8').split('\n').filter(Boolean).filter(l => JSON.parse(l).requirements.length > 0);
    const ask = (args: string[], session = 'asker'): Promise<Out> => k.kg(['change', 'ask', 'recheck', ...args, '--packet', k.g.id], session);
    const asked = (o: Out): string => /^asked ([0-9a-f]{8}): recheck for /m.exec(o.out)?.[1] ?? '';
    const forget = (): void => rmSync(approvalsDir(k.g.kgDir), { recursive: true, force: true });
    const changed = (how: 'edited' | 'removed'): void => {
      writeHistory(k, ...three);
      const p = readPacket(k.g.dir) as any;
      const text = readFileSync(k.history, 'utf-8');
      p.check_history = { bytes: Buffer.byteLength(text), sha256: sha256Hex(text) };
      writePacket(k.g.dir, p);
      if (how === 'removed') rmSync(k.history);
      else writeFileSync(k.history, text.replace('no handling of R-1', 'No handling of R-1'));
    };
    const title = readPacket(k.g.dir).title;
    const settings = JSON.parse(readFileSync(join(k.g.kgDir, 'settings.json'), 'utf-8'));
    assert(Object.values(settings.pr.approvals).every(v => v === 'agent'), 'the fixture: the four points are agent');

    for (const [way, args, choice] of [
      ['split', ['--split', 'R-1'], { way: 'split', ids: ['R-1'] }],
      ['limit', ['--limit', 'A run older than a day is not repeated'], { way: 'limit', sentence: 'A run older than a day is not repeated' }],
      ['go-on', ['--go-on'], { way: 'go-on' }],
    ] as Array<[string, string[], object]>) {
      forget();
      writeHistory(k, ...three);
      const o = await ask(args);
      const id = asked(o);
      const rec = id ? readApproval(k.g.kgDir, id) : null;
      assert(o.status === 0 && rec?.kind === 'recheck' && rec.status === 'pending' && rec.work === k.g.id && JSON.stringify((rec as any).choice) === JSON.stringify(choice), `R-8: ${way}: a pending record with the choice`, `${o.status}: ${o.out}${o.err}`);
      assert(rec?.subject.hash === `sha256:${sha256Hex(answered().join('\n'))}`, `R-8: ${way}: the record is for the answered lines`);
      const text = rec?.subject.text ?? '';
      assert(o.out.includes(`Approve recheck ${id}?`) && o.out.endsWith(`${text}\n`), `R-8: ${way}: the line of the other points and below it the text`, o.out);
      for (const [what, want] of [['title', title], ['packet', k.g.id], ['counts', '3 answered checks, 3 failed'], ['fails of R-1', 'R-1 failed 3'], ['fails of R-2', 'R-2 failed 3'],
        ['the text of the requirement', 'User can export up to 500 invoices.'], ['the last reason', 'no handling of R-1'], ['one more check', 'one more code check'], ['another way', 'another']] as const) {
        assert(text.includes(want), `R-8: ${way}: the text holds the ${what}`, text);
      }
      assert(text.includes('x'.repeat(300)) && !text.includes('x'.repeat(301)), `R-8: ${way}: the reason is cut at 300 characters`, text);
      assert(text.includes('second packet') === (way === 'split'), `R-8: ${way}: the split says that kg does not check the second packet`, text);
      assert(!text.includes('removed or changed'), `R-8: ${way}: nothing about a changed history`);
    }
    for (const how of ['edited', 'removed'] as const) {
      for (const args of [['--limit', 'One run at a time'], ['--go-on']]) {
        forget();
        changed(how);
        const o = await ask(args);
        const text = readApproval(k.g.kgDir, asked(o))?.subject.text ?? '';
        assert(o.status === 0 && text.includes('verdicts.jsonl was removed or changed') && text.includes('lines that are left'), `R-8: ${args[0]} with an ${how} history`, `${o.status}: ${o.out}${o.err}`);
      }
    }
    forget();
    writeHistory(k, ...three, JSON.stringify({ status: 'fail', requirements: IDS.map(id => ({ id, result: 'pass' })) }), check('R-1'));
    const counted = readApproval(k.g.kgDir, asked(await ask(['--go-on'])))?.subject.text ?? '';
    assert(counted.includes('5 answered checks, 5 failed'), 'R-8: a check kg stored as fail without a failed requirement counts as failed', counted);
    forget();
    changed('edited');
    assert(asked(await ask(['--split', 'R-2'])) !== '', 'R-8: --split with an edited history whose newest check failed the named requirement');
    forget();
    writeHistory(k, ...three);
    const order = readApproval(k.g.kgDir, asked(await ask(['--go-on'])))?.subject.text ?? '';
    assert(order.indexOf('The agent proposes') < order.indexOf('R-1 failed') && order.indexOf('one more code check') < order.indexOf('R-1 failed'), 'R-8: the proposed way and what a yes means stand before the list, where no cut reaches them', order);

    // answered in the chat, by id and on the board
    forget();
    writeHistory(k, ...three);
    let sent = 0;
    const say = (session: string, words: string, tr?: string): void => recordPersonPrompt(session, words, new Date(Date.now() + 5000 + (++sent) * 10), KGENV, tr);
    const transcript = (name: string, text: string): string => {
      const p = join(marks, `${name}.jsonl`);
      writeFileSync(p, `${JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } })}\n`);
      return p;
    };
    for (const [name, words, kind, byLine] of [['yes', 'ok', 'approve', true], ['no', 'không, tách ra', 'reject', true], ['id', '', 'approve', false]] as const) {
      const session = `chat-${name}`;
      const id = asked(await ask(['--go-on'], session));
      say(session, byLine ? words : `approve ${id}`, byLine ? transcript(session, `The question.\nApprove recheck ${id}?`) : undefined);
      const r = await k.kg(['change', kind, id, ...(kind === 'reject' ? ['--reason', 'split it first'] : [])], session);
      assert(r.status === 0 && readApproval(k.g.kgDir, id)?.status === (kind === 'approve' ? 'approved' : 'rejected'), `R-8: answered in the chat (${name})`, `${r.status}: ${r.out}${r.err}`);
    }
    forget();
    const id = asked(await ask(['--go-on']));
    const home = mkdtempSync(join(marks, 'home-'));
    mkdirSync(join(home, '.knowledge-graph'), { recursive: true });
    writeFileSync(join(home, '.knowledge-graph', 'registry.json'), JSON.stringify({ version: 1, projects: { [k.g.root]: { name: 'fx', path: k.g.root, id: 'p-fx' } } }));
    const row = (await readBoard({ home, now: new Date() })).waiting.find(x => x.kind === 'approval' && x.id === id) as any;
    assert(!!row && row.label === 'Approve recheck' && JSON.stringify(row).includes('one more code check'), 'R-8: the board lists the question with its text', JSON.stringify(row));
    const closed = closeAsks({ projects: [k.g.root], userFile: k.s.userFile, env: {} });
    assert(readApproval(k.g.kgDir, id)?.status === 'pending' && closed[closed.length - 1] === '0 closed', 'R-8: kg projects close-asks leaves it open', closed.join('; '));
    const waits = await k.kg(['change', 'status']);
    assert(waits.out.includes(`recheck ${id} waits for the person | fix: kg change wait ${id} in the background`), 'R-7: a question that waits is named', waits.out);
    answerApproval(k.g.kgDir, id, { status: 'rejected', via: 'board', reason: 'split it first' });
    const no = await k.kg(['change', 'status']);
    assert(no.out.includes(`recheck ${id} rejected: split it first | fix: do what it says, then kg change ask recheck again`), 'R-7: a rejected question shows the reason', no.out);
    const second = asked(await ask(['--go-on']));
    assert(second !== '' && second !== id && readApproval(k.g.kgDir, id)?.replaced_by === second, 'E-6: a second ask after a no replaces the older record');

    // the yes and the next check
    answerApproval(k.g.kgDir, second, { status: 'approved', via: 'board' });
    k.reset();
    const held = await k.kg(['change', 'validate']);
    assert(held.status === 2 && k.starts() === 0 && held.out.includes('complete each table') && !held.out.includes('the person decides'), 'the yes lifts the person\'s line and the tables stay', held.out);
    writeHistory(k, check('R-1'));
    changed('edited');
    forget();
    const third = asked(await ask(['--go-on']));
    answerApproval(k.g.kgDir, third, { status: 'approved', via: 'board' });
    writeHistory(k, check('R-1'));
    const p = readPacket(k.g.dir) as any;
    p.check_history = { bytes: 1, sha256: '0' };
    writePacket(k.g.dir, p);
    forget();
    const fourth = asked(await ask(['--go-on']));
    answerApproval(k.g.kgDir, fourth, { status: 'approved', via: 'board' });
    k.reset(['garbage']);
    const error = await k.kg(['change', 'validate']);
    assert(error.status === 4 && k.starts() > 0, 'E-4: after the yes a check runs', `${error.status}: ${error.out}`);
    k.reset();
    const again = await k.kg(['change', 'validate']);
    assert(again.status === 0 && k.starts() > 0, 'E-4: an error check does not use the yes up', `${again.status}: ${again.out}`);

    // R-9: what writes nothing
    forget();
    writeHistory(k, ...three);
    const refused = async (name: string, args: string[], want: RegExp, point = 'recheck'): Promise<void> => {
      const n = k.records().length;
      const o = await k.kg(['change', 'ask', point, ...args, '--packet', k.g.id], 'asker');
      assert(o.status !== 0 && want.test(o.out + o.err) && k.records().length === n, `R-9: ${name}`, `${o.status}: ${o.out}${o.err}`);
    };
    await refused('none of the ways', [], /one of --split, --limit or --go-on/);
    await refused('two of the ways', ['--go-on', '--limit', 'x'], /one of --split, --limit or --go-on/);
    await refused('an empty sentence', ['--limit', '  '], /sentence/);
    await refused('a sentence with a line end', ['--limit', 'one\ntwo'], /sentence/);
    await refused('a sentence of 301 characters', ['--limit', 'y'.repeat(301)], /300/);
    await refused('a split that names no id', ['--split', ' , '], /R-1, R-2/);
    await refused('a split of a requirement that did not fail', ['--split', 'R-1,R-4'], /R-1, R-2/);
    await refused('a way with another point', ['--go-on'], /recheck/, 'epic');
    writeHistory(k, check('R-1'), check());
    await refused('the newest check failed nothing and the history is whole', ['--go-on'], /failed no requirement|failed nothing/);
    await refused('a split after a check that failed nothing', ['--split', 'R-1'], /none|no requirement/);
    changed('removed');
    await refused('a split with a removed history', ['--split', 'R-1'], /none|no requirement/);
    writeHistory(k, ...three);
    const s300 = await ask(['--limit', 'z'.repeat(300)]);
    assert(s300.status === 0, 'R-9: 300 characters are taken', s300.err);
  } finally { k.g.cleanup(); }
}

// ── Part D: a second packet of the bead (R-10) ─────────────────────────────
async function second(): Promise<void> {
  console.error('\n📋 D: kg change new beside a held packet (R-10)');
  const k = await kit('kg-stopc-d-');
  try {
    gitc(k.g.root, 'checkout', '-q', '-b', 'feat/second');
    const folder = join(k.g.kgDir, 'state', 'pr', 'second');
    const open = async (bead = k.g.beadRef): Promise<Out> => k.kg(['change', 'new', 'second', '--bead', bead]);
    const created = (): void => rmSync(folder, { recursive: true, force: true });
    const refused = async (name: string, want: RegExp): Promise<void> => {
      const o = await open();
      assert(o.status === 2 && !existsSync(folder) && o.err.includes(k.g.id) && want.test(o.err), `R-10: ${name}: refused`, `${o.status}: ${o.out}${o.err}`);
      created();
    };
    const free = async (name: string, bead?: string): Promise<void> => {
      const o = await open(bead);
      assert(o.status === 0 && existsSync(folder), `R-10: ${name}: opened`, `${o.status}: ${o.out}${o.err}`);
      created();
    };
    writeHistory(k, check('R-1'), check('R-1'));
    await refused('a requirement that failed twice', /R-1 failed 2 checks.*--split/);
    const o = await k.kg(['change', 'ask', 'recheck', '--split', 'R-1', '--packet', k.g.id], 'asker');
    const id = /^asked ([0-9a-f]{8})/m.exec(o.out)?.[1] ?? '';
    await refused('a split that waits', /R-1/);
    answerApproval(k.g.kgDir, id, { status: 'approved', via: 'board' });
    await free('an approved split for its answered lines');
    writeHistory(k, check('R-1'), check('R-1'), check('R-1'));
    await refused('the split was given for other lines', /R-1 failed 3 checks/);
    rmSync(approvalsDir(k.g.kgDir), { recursive: true, force: true });
    writeHistory(k, check('R-1'), check());
    await free('the other packet is free');
    writeHistory(k, check('R-1'));
    await free('one fail');
    writeHistory(k, check('R-1'), check('R-1'));
    const bead = JSON.parse(readFileSync(join(k.g.kgDir, 'sync', 'chunks', `${k.g.beadRef}.json`), 'utf-8'));
    const [title, ...rest] = bead.content.split('\n\n');
    writeBead(k.g.kgDir, 'upcozm-other01', title, rest.join('\n\n'));
    await free('another bead', 'upcozm-other01');
    writeHistory(k, check());
    const p = readPacket(k.g.dir) as any;
    p.check_history = { bytes: 1, sha256: '0' };
    writePacket(k.g.dir, p);
    await refused('a changed history that names no failed requirement', /changed.*go on in packet|changed.*that packet/);
    rmSync(k.history);
    mkdirSync(k.history);
    await refused('a history that cannot be read', /history cannot be read/);
    rmSync(k.history, { recursive: true });
    writeHistory(k, check('R-1'), check('R-1'));
    const opened = await openPacket({ root: k.g.root, packetId: k.g.id, sessionId: '', parse: true, check: fullTemplateCheck });
    const dropped = await abandonPacket(opened, { sessionId: '', reason: 'dropped' });
    assert(dropped.exitCode === 0, 'the fixture: the held packet is dropped', dropped.lines.join('; '));
    await free('the held packet was dropped with kg change abandon');
  } finally { k.g.cleanup(); }
}

// ── Part E: a template set whose contract has another name (R-7) ───────────
async function renamed(): Promise<void> {
  console.error('\n📋 E: the lines name the contract of the set (R-7)');
  const k = await kit('kg-stopc-e-', t => {
    renameSync(join(t, 'OUTPUT.md'), join(t, 'SPEC.md'));
    renameSync(join(t, 'OUTPUT.roles.json'), join(t, 'SPEC.roles.json'));
    for (const f of ['set.json', 'SPEC.roles.json', 'PR_BODY.roles.json']) writeFileSync(join(t, f), readFileSync(join(t, f), 'utf-8').replace(/"OUTPUT"/g, '"SPEC"'));
  });
  try {
    writeHistory(k, check('R-1'), check('R-1'));
    const two = await k.kg(['change', 'validate']);
    assert(two.status === 2 && two.out.includes('R-1 failed 2 checks: no table of situations in SPEC.md | fix: complete each table in SPEC.md, ') && !two.out.includes('OUTPUT'), 'R-7: the table line names SPEC.md', `${two.out}${two.err}`);
    const contract = join(k.g.dir, 'SPEC.md');
    writeFileSync(contract, readFileSync(contract, 'utf-8').split('\n').filter(l => !/^- \[.\] \[R-1\]/.test(l)).join('\n'));
    const gone = await k.kg(['change', 'validate']);
    assert(gone.status === 2 && gone.out.includes('R-1 is gone from SPEC.md (put it back, or ask for a split)'), "R-7: the person's line names SPEC.md", `${gone.out}${gone.err}`);
  } finally { k.g.cleanup(); }
}

try {
  const results = await Promise.allSettled([ways(), lines(), question(), second(), renamed()]);
  for (const r of results) if (r.status === 'rejected') assert(false, 'a part ended with an error', String((r.reason as Error)?.stack ?? r.reason));
} finally { rmSync(marks, { recursive: true, force: true }); }
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
