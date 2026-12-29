#!/usr/bin/env npx tsx
/**
 * [knowle-28ctmpl] kg says so when the code check fails the same requirement again. Fixture packets and the fake
 * `claude`; no model.
 *   Part A: the rule over the history.
 *   Part B: the notice line of an opened packet.
 *   Part C: `kg change validate`, `gate` and `status`.
 * Usage: npx tsx scripts/repeat-fail-test.ts [A|B|C]
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { delimiter, isAbsolute, join } from 'path';
import { spawn, spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { makeGoodPacketCopy, TSX, CLI, type GoodPacket } from './fixtures/pr-fixture.js';
import { answer, ALL_ROWS, type RowSpec } from './fixtures/validation-answer.js';
import { writeExe } from './fixtures/exe.js';
import { runValidate } from '../src/pr/validate.js';
import { openPacket, type Opened } from '../src/pr/packet-store.js';
import { fullTemplateCheck } from '../src/pr/lint.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail.slice(0, 900)}` : ''}`); failed++; }
}

const REPO = fileURLToPath(new URL('..', import.meta.url));
const FAKE = join(REPO, 'scripts', 'fixtures', 'fake-runner.mjs');

type Repeat = { id: string; checks: number };
const mod = await import('../src/pr/validate.js') as Record<string, unknown>;
const repeatFails = mod.repeatFails as undefined | ((history: string, ids: string[]) => Repeat[]);
const repeatNotice = mod.repeatNotice as undefined | ((o: Opened) => string | null);

/** One history line; `rows` are [id, result] pairs, none of them is a check that ended with an error. */
const line = (...rows: Array<[string, string]>): string =>
  JSON.stringify(rows.length ? { requirements: rows.map(([id, result]) => ({ id, result, reason: 'x' })) } : { status: 'error', requirements: [], error: { code: 'runner_failed' } });
/** A history of one requirement: F fail, P pass, N not_proven, X a check with an error. */
const of = (letters: string): string => [...letters].map(c => (c === 'X' ? line() : line(['R-1', { F: 'fail', P: 'pass', N: 'not_proven' }[c]!]))).join('\n') + '\n';
const twice = (id: string): string => `${line([id, 'fail'])}\n${line([id, 'fail'])}\n`;

function partA(): void {
  console.error('\n📋 Part A: the rule');
  if (!repeatFails) { assert(false, 'R-1: src/pr/validate.ts has repeatFails'); return; }
  const is = (name: string, history: string, ids: string[], want: Repeat[]) => {
    const got = repeatFails(history, ids);
    assert(JSON.stringify(got) === JSON.stringify(want), name, `got ${JSON.stringify(got)}`);
  };
  const one = (n: number): Repeat[] => (n ? [{ id: 'R-1', checks: n }] : []);
  const cases: Array<[string, number]> = [['FF', 2], ['FPF', 2], ['F', 0], ['FFP', 0], ['FFN', 0], ['FNF', 2], ['FFX', 2], ['FXF', 2], ['FFPF', 3], ['FFNF', 3]];
  for (const [letters, n] of cases) is(`R-1: the history ${letters} ${n ? `names R-1 with ${n}` : 'names nothing'}`, of(letters), ['R-1'], one(n));
  is('R-1: two ids that both fail twice, in the order of the ids', `${line(['R-2', 'fail'], ['R-1', 'fail'])}\n${line(['R-2', 'fail'], ['R-1', 'fail'])}`, ['R-1', 'R-2'], [{ id: 'R-1', checks: 2 }, { id: 'R-2', checks: 2 }]);
  is('R-1: two ids of which one fails twice and one once', `${line(['R-1', 'fail'], ['R-2', 'pass'])}\n${line(['R-1', 'fail'], ['R-2', 'fail'])}`, ['R-1', 'R-2'], one(2));
  const noise = ['', '{"requirements":[{"id":"R-1","resu', 'null', '{}', '{"requirements":[]}'];
  is('E-1: lines that are no answered check are passed over, between two fails and after them', [line(['R-1', 'fail']), ...noise, line(['R-1', 'fail']), ...noise].join('\n'), ['R-1'], one(2));
  is('E-1: an empty history names nothing', '', ['R-1'], []);
  is('E-3: an id that is not asked for is not named', twice('R-9'), ['R-1'], []);
  is('E-4: R-1 and R-10 failed once each: neither is named', `${line(['R-1', 'fail'])}\n${line(['R-10', 'fail'])}`, ['R-1', 'R-10'], []);
  is('E-5: two fail rows of one id in one check count once', line(['R-1', 'fail'], ['R-1', 'fail']), ['R-1'], []);
  is('E-5: and a second check makes it 2, not 3', `${line(['R-1', 'fail'], ['R-1', 'fail'])}\n${line(['R-1', 'fail'])}`, ['R-1'], one(2));
}

const userFileOf = (g: GoodPacket): string => join(g.home, '.knowledge-graph', 'knowledge.json');
const open = (g: GoodPacket): Promise<Opened> => openPacket({ root: g.root, check: fullTemplateCheck, parse: true, userFile: userFileOf(g), env: {} });
const historyOf = (dir: string): string => join(dir, 'verdicts.jsonl');
const expected = (parts: string, history: string): string =>
  `failed again: ${parts} | fix: rewrite each in OUTPUT.md as one rule or a closed list of cases, not for one more case, then kg change output review, then change the code; where it is one already, try the code on each case it covers | reasons of all checks: ${history}`;

async function partB(): Promise<void> {
  console.error('\n📋 Part B: the line');
  if (!repeatNotice) { assert(false, 'R-2: src/pr/validate.ts has repeatNotice'); return; }
  const g = await makeGoodPacketCopy({});
  try {
    const o = await open(g);
    const file = historyOf(o.dir);
    const is = (name: string, history: string | null, want: string | null) => {
      if (history === null) rmSync(file, { force: true }); else writeFileSync(file, history);
      const got = repeatNotice(o);
      assert(got === want, name, `got ${got}`);
    };
    is('E-2: no history file: no notice', null, null);
    is('E-2: an empty history file: no notice', '', null);
    is('R-2: the line for one id', twice('R-2'), expected('R-2 failed 2 checks', file));
    is('R-2: the line for two ids', `${line(['R-2', 'fail'])}\n${line(['R-2', 'fail'], ['R-4', 'fail'])}\n${line(['R-2', 'fail'], ['R-4', 'fail'])}`, expected('R-2 failed 3 checks, R-4 failed 2 checks', file));
    assert(isAbsolute(file), 'R-2: the path of the history is absolute', file);
    is('E-3: an id the contract no longer holds, and E-1 and EV-1 rows, are not named', twice('R-9') + twice('E-1') + twice('EV-1'), null);
  } finally { g.cleanup(); }
}

interface Cmd { status: number | null; out: string; err: string }
const all = (c: Cmd): string => `exit ${c.status}\n${c.out}${c.err}`;
const FAILS: RowSpec[] = [['[R-1] requirement R-1', 'FAIL', 'no test'], ...ALL_ROWS.slice(1)];
const notices = (text: string): string[] => text.split('\n').filter(l => l.startsWith('failed again: '));
const noticeFor = (text: string, n: number): boolean => notices(text).length === 1 && notices(text)[0].startsWith(`failed again: R-1 failed ${n} checks | `);
const after = (text: string): string => { const lines = text.split('\n'); return lines[lines.findIndex(l => l.startsWith('validation: ')) + 1] ?? ''; };

async function kit() {
  const g = await makeGoodPacketCopy({ shared: { code_validator: { required: true, timeout_seconds: 120 } } });
  const bin = join(g.repo.tmp, 'bin');
  const log = join(g.repo.tmp, 'fake.log');
  const answersFile = join(g.repo.tmp, 'answers.json');
  writeExe(join(bin, 'claude'), `#!/bin/sh\n[ "$1" = --version ] && exit 0\nexec "${process.execPath}" "${FAKE}" "$@"\n`);
  const env: NodeJS.ProcessEnv = { ...g.env, PATH: `${bin}${delimiter}${g.env.PATH}`, FAKE_RUNNER_LOG: log, FAKE_RUNNER_ANSWERS: answersFile };
  const kg = (args: string[], extra: Record<string, string> = {}): Cmd => {
    const r = spawnSync(TSX, [CLI, ...args], { cwd: g.root, env: { ...env, ...extra }, encoding: 'utf-8' });
    return { status: r.status, out: r.stdout ?? '', err: r.stderr ?? '' };
  };
  const answers = (rows: RowSpec[]) => writeFileSync(answersFile, JSON.stringify([answer({ rows })]));
  return {
    g, env, log, kg, answers,
    cleanup: () => g.cleanup(),
    run: (extra: Record<string, string> = {}) => runValidate({ root: g.root, sessionId: '', userFile: userFileOf(g), env: { ...env, ...extra } }),
    starts: () => (existsSync(log) ? readFileSync(log, 'utf-8').split('\n').filter(l => l.includes('"argv"')).length : 0),
    history: () => (existsSync(historyOf(g.dir)) ? readFileSync(historyOf(g.dir), 'utf-8') : ''),
    verdict: () => JSON.parse(readFileSync(join(g.dir, 'verdict.json'), 'utf-8')) as Record<string, unknown>,
  };
}

async function partC(): Promise<void> {
  console.error('\n📋 Part C: the commands');
  let k = await kit();
  try {
    const none = k.kg(['change', 'status']);
    writeFileSync(historyOf(k.g.dir), '');
    const empty = k.kg(['change', 'status']);
    assert(empty.out === none.out && empty.status === none.status && !notices(none.out).length, 'E-2: with no history and with an empty one status prints the same and no notice', all(none) + all(empty));

    k.answers(FAILS);
    let v = k.kg(['change', 'validate']);
    let s = k.kg(['change', 'status']);
    assert(v.status === 1 && !notices(v.out).length && !notices(s.out).length, 'R-3: the first fail of a requirement: no notice in validate or status', all(v) + all(s));

    v = k.kg(['change', 'validate']);
    assert(v.status === 1 && noticeFor(v.out, 2) && v.out.trimEnd().split('\n').at(-1)!.startsWith('failed again: '), 'R-3: kg change validate prints the notice as its last result line', all(v));
    s = k.kg(['change', 'status']);
    assert(noticeFor(s.out, 2) && after(s.out).startsWith('failed again: '), 'R-3: kg change status prints it below the validation line', all(s));

    const before = k.starts();
    let gate = k.kg(['change', 'gate']);
    assert(k.starts() === before && !notices(gate.out + gate.err).length, 'E-8: with nothing changed the gate starts no check and prints no notice', all(gate));
    assert(noticeFor(k.kg(['change', 'status']).out, 2), 'E-8: and status shows it');

    rmSync(join(k.g.dir, 'verdict.json'));
    gate = k.kg(['change', 'gate']);
    assert(k.starts() === before + 1 && noticeFor(gate.out, 3), 'R-3: the gate that starts the check prints the notice on stdout', all(gate));
    rmSync(join(k.g.dir, 'verdict.json'));
    gate = k.kg(['change', 'gate', '--json']);
    assert(noticeFor(gate.err, 4) && !notices(gate.out).length && JSON.parse(gate.out).exit === 1, 'R-3: with --json it is on stderr', all(gate));

    k.answers(ALL_ROWS);
    v = k.kg(['change', 'validate']);
    s = k.kg(['change', 'status']);
    assert(v.status === 0 && !notices(v.out).length && !notices(s.out).length, 'R-3: a check that passes the requirement takes the notice away', all(v) + all(s));
  } finally { k.cleanup(); }

  // R-4: the same answer with and without the notice
  k = await kit();
  try {
    k.answers(FAILS);
    const plain = await k.run();
    const plainVerdict = k.verdict();
    const plainHistory = JSON.parse(k.history().trim()) as Record<string, unknown>;
    const noisy = await k.run();
    const noisyHistory = JSON.parse(k.history().trim().split('\n').at(-1)!) as Record<string, unknown>;
    const same = (lines: string[]) => lines.filter(l => !l.startsWith('failed again: ')).map(l => l.replace(/\d+ s\b/g, 'N s'));
    assert(noisy.exitCode === plain.exitCode && JSON.stringify(same(noisy.lines)) === JSON.stringify(same(plain.lines)) && noisy.lines.length === plain.lines.length + 1,
      'R-4: the exit number and the other printed lines are those of a check without the notice', `${plain.lines.join(' / ')} || ${noisy.lines.join(' / ')}`);
    assert(k.verdict().status === plainVerdict.status && JSON.stringify(Object.keys(noisyHistory)) === JSON.stringify(Object.keys(plainHistory)),
      'R-4: verdict.json has the same status and the history line the same fields', Object.keys(noisyHistory).join());

    const withIt = k.kg(['change', 'status', '--json']);
    const textWith = k.kg(['change', 'status']);
    const history = k.history();
    rmSync(historyOf(k.g.dir));
    const without = k.kg(['change', 'status', '--json']);
    const textWithout = k.kg(['change', 'status']);
    assert(withIt.out === without.out && withIt.status === without.status, 'R-4: kg change status --json prints what it prints without the notice', all(withIt) + all(without));
    assert(textWith.status === textWithout.status && noticeFor(textWith.out, 2), 'R-4: kg change status keeps its exit number', all(textWith) + all(textWithout));
    writeFileSync(historyOf(k.g.dir), history);

    const broken = k.kg(['change', 'validate'], { FAKE_RUNNER_EXIT: '3' });
    assert(broken.status === 4 && noticeFor(broken.out, 2), 'E-6: the runner fails in the third check: exit 4 and the notice says 2 checks', all(broken));
    assert(noticeFor(k.kg(['change', 'status']).out, 2), 'E-6: and kg change status says 2 checks too');

    // E-7: an interrupted check
    const kept = k.history();
    const starts = k.starts();
    const loader = join(REPO, 'node_modules', 'tsx', 'dist', 'esm', 'index.mjs');
    const child = spawn(process.execPath, ['--import', loader, CLI, 'change', 'validate'], { cwd: k.g.root, env: { ...k.env, FAKE_RUNNER_GATE: join(k.g.repo.tmp, 'never') }, stdio: ['ignore', 'pipe', 'pipe'] });
    let text = '';
    child.stdout.on('data', d => { text += String(d); });
    child.stderr.on('data', () => {});
    let over = false;
    const ended = new Promise<number | null>(res => child.on('close', code => { over = true; res(code); }));
    while (!over && k.starts() === starts) await new Promise(res => setTimeout(res, 50));
    if (!over) child.kill('SIGTERM');
    const code = await ended;
    assert(code === 130 && text === 'interrupted\n' && k.history() === kept, 'E-7: an interrupted check: exit 130, no history line and only the line interrupted', `exit ${code} ${text}`);
  } finally { k.cleanup(); }
}

const only = process.argv[2];
if (!only || only === 'A') partA();
if (!only || only === 'B') await partB();
if (!only || only === 'C') await partC();
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
