#!/usr/bin/env npx tsx
/**
 * A packet that changes while the code check runs: what the check saves, and when it stops. Fixture packets and a stand-in
 * `claude` that runs a given shell step before it answers through fixtures/fake-runner.mjs; no model, no daemon. A change
 * "meanwhile" is made at a fixed point: inside the stand-in, or in `copyHooks.beforeFile` while the copy is made.
 *   Part A: changes by other commands during the model run stay in packet.json (R-1: E-1).
 *   Part B: the fingerprint of a verdict (R-5: E-13, E-14).
 *   Part C: the check stops when the text changed (R-6: E-15, E-16, E-19, E-20).
 *   Part D: two checks at once (R-7: E-17).
 * Usage: npx tsx scripts/validate-packet-change-test.ts [A|B|C|D]
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync, rmSync } from 'fs';
import { join, delimiter } from 'path';
import { spawn, spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { makeGoodPacketCopy, writeBead, epicDescription, fakeReviews, TSX, CLI, FIX_TITLE, type GoodPacket, type GoodOptions } from './fixtures/pr-fixture.js';
import { answer, ALL_ROWS } from './fixtures/validation-answer.js';
import { writeExe } from './fixtures/exe.js';
import { runValidate, type ValidateOptions } from '../src/pr/validate.js';
import { runGate } from '../src/pr/gate.js';
import { openPacket } from '../src/pr/packet-store.js';
import { packetHash } from '../src/pr/validation-rules.js';
import { readBead } from '../src/pr/bead.js';
import { sha256Hex } from '../src/pr/diff-hash.js';

process.env.CLAUDE_CODE_SESSION_ID = '';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail.slice(0, 600)}` : ''}`); failed++; }
}

const FAKE = join(fileURLToPath(new URL('..', import.meta.url)), 'scripts', 'fixtures', 'fake-runner.mjs');
const required: GoodOptions = { shared: { code_validator: { required: true, timeout_seconds: 120 } } };
/** Templates with no effect list: the code check asks one question only. */
const oneRun: GoodOptions = {
  ...required,
  editTemplates: dir => {
    const file = join(dir, 'VALIDATION_PROMPT.roles.json');
    const roles = JSON.parse(readFileSync(file, 'utf-8'));
    delete roles.output.effects;
    writeFileSync(file, JSON.stringify(roles, null, 2));
  },
};
const STOP = 'validate: the text of packet bulk-export changed since this command read it; nothing was saved | fix: kg change validate';
const stopBead = (ref: string): string => `validate: bead ${ref} could not be read again, so kg cannot tell whether the text of packet bulk-export changed; nothing was saved | fix: kg change validate`;
const MODULES = "# Module impact\n\n| Module | Verdict | Reason |\n| --- | --- | --- |\n| M01 Export | unchanged | the export rules still hold |\n";
const q = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`;

interface Kit {
  g: GoodPacket;
  env: NodeJS.ProcessEnv;
  /** Run these shell lines once, before the stand-in answers the effect list or the check question. */
  before(run: 'effects' | 'check', ...lines: string[]): void;
  /** True when the step of `before` ran and each of its lines passed. */
  ran(run: 'effects' | 'check'): boolean;
  kgLine(...args: string[]): string;
  appendLine(file: string): string;
  /** A shell line that puts version 2 of the bead, with another AC-1 text, into the sync folder. */
  newBead(): string;
  beadFile: string;
  starts(): number;
  validate(o?: Partial<ValidateOptions>, extra?: Record<string, string>, text?: string): ReturnType<typeof runValidate>;
  kg(args: string[], extra?: Record<string, string>): { status: number | null; out: string; err: string };
  /** `kg change validate` in its own process. */
  start(extra: Record<string, string>, text: string): Promise<{ status: number | null; out: string }>;
  hash(): Promise<string>;
  read(name: string): string | null;
  json(name: string): any;
  cleanup(): void;
}

async function kit(opts: GoodOptions = required): Promise<Kit> {
  const g = await makeGoodPacketCopy(opts);
  const tmp = g.repo.tmp;
  const hooks = join(tmp, 'hooks');
  mkdirSync(hooks);
  const bin = join(tmp, 'bin');
  writeExe(join(bin, 'claude'), [
    '#!/bin/sh',
    '[ "$1" = --version ] && exit 0',
    `question=${q(hooks)}/question.$$`,
    'cat > "$question"',
    `if head -n 1 "$question" | grep -q '^Below are the goal ('; then step=${q(hooks)}/effects; else step=${q(hooks)}/check; fi`,
    'if [ -f "$step" ]; then',
    '  mv "$step" "$step.ran"',
    `  sh -e "$step.ran" >> ${q(hooks)}/log 2>&1 && : > "$step.ok"`,
    'fi',
    `exec ${q(process.execPath)} ${q(FAKE)} "$@" < "$question"`,
    '',
  ].join('\n'));
  const log = join(tmp, 'fake.log');
  const env: NodeJS.ProcessEnv = { ...g.env, PATH: `${bin}${delimiter}${g.env.PATH}`, FAKE_RUNNER_LOG: log, KG_SESSIONS_DIR: join(tmp, 'sessions') };
  const userFile = join(g.home, '.knowledge-graph', 'knowledge.json');
  const beadFile = join(g.kgDir, 'sync', 'chunks', `${g.beadRef}.json`);
  let answers = 0;
  const answerFile = (text: string): string => {
    const file = join(tmp, `answers-${++answers}.json`);
    writeFileSync(file, JSON.stringify([text]));
    return file;
  };
  return {
    g, env, beadFile,
    before: (run, ...lines) => writeFileSync(join(hooks, run), [
      `cd ${q(g.root)}`,
      `export HOME=${q(g.home)} KG_SETTINGS= CLAUDE_CODE_SESSION_ID= CLAUDE_PROJECT_DIR= KG_SESSIONS_DIR=${q(join(tmp, 'sessions'))}`,
      ...lines, '',
    ].join('\n')),
    ran: run => existsSync(join(hooks, `${run}.ok`)),
    kgLine: (...args) => [TSX, CLI, ...args].map(q).join(' '),
    appendLine: file => `printf '\\n<!-- changed meanwhile -->\\n' >> ${q(join(g.dir, file))}`,
    newBead: () => {
      const other = join(tmp, 'bead-v2');
      const next = epicDescription(g.set()).replace('in one go.', 'in one go, as one file.');
      writeBead(other, g.beadRef, FIX_TITLE, next, 2, 'Kiet');
      return `cp ${q(join(other, 'sync', 'chunks', `${g.beadRef}.json`))} ${q(beadFile)}`;
    },
    starts: () => (existsSync(log) ? readFileSync(log, 'utf-8').split('\n').filter(l => l.includes('"argv"')).length : 0),
    validate: (o = {}, extra = {}, text = answer()) => runValidate({ root: g.root, sessionId: '', userFile, env: { ...env, FAKE_RUNNER_ANSWERS: answerFile(text), ...extra }, ...o }),
    kg: (args, extra = {}) => {
      const r = spawnSync(TSX, [CLI, ...args], { cwd: g.root, env: { ...env, FAKE_RUNNER_ANSWERS: answerFile(answer()), ...extra }, encoding: 'utf-8' });
      return { status: r.status, out: r.stdout ?? '', err: r.stderr ?? '' };
    },
    start: (extra, text) => new Promise(res => {
      const c = spawn(TSX, [CLI, 'change', 'validate'], { cwd: g.root, env: { ...env, FAKE_RUNNER_ANSWERS: answerFile(text), ...extra }, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      c.stdout!.on('data', d => { out += d; });
      c.stderr!.on('data', d => { out += d; });
      c.on('close', status => res({ status, out }));
    }),
    hash: async () => {
      const o = await openPacket({ root: g.root, packetId: g.id, sessionId: '', userFile, env: {} });
      return packetHash(o, (await readBead(o.project, g.beadRef, '')).bead?.contentSha256 ?? null);
    },
    read: name => (existsSync(join(g.dir, name)) ? readFileSync(join(g.dir, name), 'utf-8') : null),
    json: name => JSON.parse(readFileSync(join(g.dir, name), 'utf-8')),
    cleanup: () => g.cleanup(),
  };
}

async function withKit(opts: GoodOptions, f: (k: Kit) => Promise<void>): Promise<void> {
  const k = await kit(opts);
  try { await f(k); } finally { k.cleanup(); }
}

const SAVED = ['VALIDATION.md', 'verdict.json', 'verdicts.jsonl', 'packet.json'];
const snapshot = (k: Kit): string => JSON.stringify(SAVED.map(n => k.read(n)));
const gateRules = async (k: Kit): Promise<string[]> =>
  (await runGate({ root: k.g.root, sessionId: '', userFile: join(k.g.home, '.knowledge-graph', 'knowledge.json'), env: {} })).violations.map(v => v.rule);
const shown = (r: { exitCode: number; lines: string[] }): string => `exit ${r.exitCode}: ${r.lines.join(' / ')}`;

async function partA(): Promise<void> {
  console.error('\n📋 Part A: changes by other commands during the model run');
  await withKit(required, async k => {
    const first = k.kg(['change', 'tick', 'T-1.1']);
    assert(first.status === 0 && !!k.json('packet.json').ticks?.['T-1.1'], 'setup: a tick of T-1.1 before the check', first.out + first.err);
    const seen = join(k.g.repo.tmp, 'packet-before-save.json');
    k.before('check',
      k.kgLine('change', 'tick', 'T-4.1'),
      k.kgLine('change', 'tick', 'T-1.1', '--undo'),
      k.newBead(),
      k.kgLine('change', 'bead', 'refresh'),
      `cp ${q(join(k.g.dir, 'packet.json'))} ${q(seen)}`);
    const r = await k.validate();
    assert(k.ran('check') && r.exitCode === 0, 'setup: a tick, an untick and a bead refresh passed during the check, and the check passed', shown(r));
    const p = k.json('packet.json');
    assert(!!p.ticks?.['T-4.1'], 'E-1: the tick made during the check is still in packet.json', JSON.stringify(p.ticks));
    assert(!p.ticks?.['T-1.1'], 'E-1: the untick made during the check is still in effect', JSON.stringify(p.ticks));
    assert(p.bead.version === 2, 'E-1: the bead refresh made during the check is still in packet.json', JSON.stringify(p.bead));
    assert(p.provenance.VALIDATION?.sha256 === sha256Hex(k.read('VALIDATION.md') ?? ''), 'E-1: the new provenance entry stands beside them', JSON.stringify(p.provenance));
    const others = (x: any): string => JSON.stringify({ ...x, provenance: undefined, check_history: undefined, updated_at: undefined });
    const history = k.read('verdicts.jsonl') ?? '';
    assert(existsSync(seen) && others(p) === others(JSON.parse(readFileSync(seen, 'utf-8')))
      && p.check_history?.bytes === Buffer.byteLength(history) && p.check_history?.sha256 === sha256Hex(history), 'R-1: the check sets provenance and check_history only; each other field is as it was on disk', JSON.stringify(p));
  });
}

async function partB(): Promise<void> {
  console.error('\n📋 Part B: the fingerprint of a verdict');
  await withKit(required, async k => {
    const start = await k.hash();
    const r = await k.validate();
    assert(r.exitCode === 0 && k.json('verdict.json').packet_hash === start && !(await gateRules(k)).includes('V2'), 'R-5: with an unchanged text the verdict carries the fingerprint of the start and counts', shown(r));
  });
  const changes: Array<[string, (k: Kit) => string]> = [
    ['the task list', k => k.appendLine('TODO.md')],
    ['the output contract', k => k.appendLine('OUTPUT.md')],
    ['modules.md', k => `printf '%s' ${q(MODULES)} > ${q(join(k.g.dir, 'modules.md'))}`],
    ["the bead's text", k => k.newBead()],
  ];
  for (const [what, change] of changes) {
    await withKit(required, async k => {
      const start = await k.hash();
      k.before('check', change(k));
      const r = await k.validate();
      const v = k.read('verdict.json') ? k.json('verdict.json') : {};
      assert(k.ran('check') && r.exitCode === 0 && v.packet_hash === start && (await k.hash()) !== start, `E-13: ${what} changes during the last run: the verdict is written with the fingerprint of the start`, `${shown(r)}; start ${start}, verdict ${v.packet_hash}`);
      const status = k.kg(['change', 'status']);
      assert(/validation: pass .*stale \(kg change gate\)/.test(status.out), `E-13: ${what}: kg change status says stale`, status.out);
      const rules = await gateRules(k);
      assert(rules.includes('V2'), `E-13: ${what}: the gate gives V2`, rules.join());
    });
  }
  // the run that runs out of time never answers: the product's own limit ends it
  const bad: Array<[string, string[], Record<string, string>, string, number | null]> = [
    ['fails', [], { FAKE_RUNNER_EXIT: '3' }, 'runner_failed', null],
    ['runs out of time', ['exec sleep 600'], {}, 'runner_timeout', 20],
  ];
  for (const [what, tail, extra, code, limit] of bad) {
    await withKit(required, async k => {
      if (limit) writeFileSync(join(k.g.kgDir, 'settings.local.json'), JSON.stringify({ pr: { code_validator: { timeout_seconds: limit } } }));
      const start = await k.hash();
      const mark = join(k.g.repo.tmp, 'changed');
      k.before('check', k.appendLine('TODO.md'), `: > ${q(mark)}`, ...tail);
      const r = await k.validate({}, extra);
      const v = k.read('verdict.json') ? k.json('verdict.json') : {};
      assert(existsSync(mark) && v.error?.code === code && v.packet_hash === start, `E-14: the text changes and the run ${what}: the error verdict carries the fingerprint of the start`, `${shown(r)}; ${v.error?.code}; start ${start}, verdict ${v.packet_hash}`);
      const n = k.starts();
      const g = k.kg(['change', 'gate']);
      assert(k.starts() === n + 1, `E-14: after a run that ${what} on a changed text the gate starts a new check`, g.out + g.err);
    });
  }
}

/** The check stopped: exit 2, the line, nothing saved, and no start of the check question when `checkStarts` is 0. */
function assertStopped(k: Kit, r: { exitCode: number; lines: string[] }, line: string, before: string, checkStarts: number, name: string): void {
  assert(r.exitCode === 2 && r.lines.includes(line), `${name}: exit 2 and the line`, shown(r));
  assert(snapshot(k) === before, `${name}: no file of the packet is written`, snapshot(k));
  assert(k.starts() === checkStarts, `${name}: no run starts for the question`, `${k.starts()} starts of the check question`);
}

async function partC(): Promise<void> {
  console.error('\n📋 Part C: the check stops when the text changed');
  const duringCopy = async (opts: GoodOptions, name: string): Promise<void> => withKit(opts, async k => {
    const before = snapshot(k);
    let done = false;
    const r = await k.validate({ copyHooks: { beforeFile: () => { if (done) return; done = true; writeFileSync(join(k.g.dir, 'TODO.md'), `${k.read('TODO.md')}\n<!-- changed meanwhile -->\n`); } } });
    assertStopped(k, r, STOP, before, 0, name);
  });
  await duringCopy(required, 'E-15: the text changes while the copy is made');
  await duringCopy(oneRun, 'E-15: it changes before the only question (templates with no effect list)');
  const duringList: Array<[string, (k: Kit) => string]> = [
    ['a packet file changes during the first run', k => k.appendLine('OUTPUT.md')],
    ["the bead's text changes during the first run, the folder unchanged", k => k.newBead()],
  ];
  for (const [what, change] of duringList) {
    await withKit(required, async k => {
      const before = snapshot(k);
      k.before('effects', change(k));
      const r = await k.validate();
      assert(k.ran('effects'), `setup: ${what}: the change was made`);
      assertStopped(k, r, STOP, before, 0, `E-15: ${what}`);
    });
  }
  // the other ends of the first run: each with an earlier verdict, so that a saved error would show
  const ends: Array<[string, string[], (k: Kit) => Record<string, string>, number | null]> = [
    ['an answer that cannot be read', [], k => { const f = join(k.g.repo.tmp, 'unreadable.json'); writeFileSync(f, JSON.stringify(['nothing to read'])); return { FAKE_RUNNER_EFFECTS: f }; }, null],
    ['a failed run', [], () => ({ FAKE_RUNNER_EFFECTS_EXIT: '3' }), null],
    ['a time-out', ['exec sleep 600'], () => ({}), 20],
  ];
  for (const [what, tail, extra, limit] of ends) {
    await withKit(required, async k => {
      const first = await k.validate();
      assert(first.exitCode === 0, `setup: an earlier verdict before ${what}`, shown(first));
      if (limit) writeFileSync(join(k.g.kgDir, 'settings.local.json'), JSON.stringify({ pr: { code_validator: { timeout_seconds: limit } } }));
      const before = snapshot(k);
      const mark = join(k.g.repo.tmp, 'changed');
      const effectsLog = join(k.g.repo.tmp, 'fake.log.effects');
      const lists = (): number => (existsSync(effectsLog) ? readFileSync(effectsLog, 'utf-8').split('\n').filter(Boolean).length : 0);
      const listsBefore = lists();
      k.before('effects', k.appendLine('TODO.md'), `: > ${q(mark)}`, ...tail);
      const r = await k.validate({}, extra(k));
      assert(existsSync(mark), `setup: ${what}: the change was made`);
      assertStopped(k, r, STOP, before, 1, `E-15: the text changes during the first run, which ends in ${what}`);
      if (!limit) assert(lists() === listsBefore + 1, `E-15: ${what}: no second try of the first question starts`, `${lists() - listsBefore} starts`);
    });
  }
  await withKit(required, async k => {
    const first = await k.validate();
    assert(first.exitCode === 0, 'setup: an earlier verdict', shown(first));
    const before = snapshot(k);
    k.before('effects', k.appendLine('TODO.md'));
    const r = await k.validate();
    assertStopped(k, r, STOP, before, 1, 'E-16: with an earlier verdict the check stops');
  });
  await withKit(required, async k => {
    const before = snapshot(k);
    k.before('effects', `rm ${q(k.beadFile)}`);
    const r = await k.validate();
    assert(k.ran('effects'), 'setup: the bead is removed during the first run');
    assertStopped(k, r, stopBead(k.g.beadRef), before, 0, 'E-20: the bead cannot be read once a question is built');
  });
  await withKit(required, async k => {
    rmSync(k.beadFile);
    const r = await k.validate();
    assert(r.exitCode !== 2 && k.starts() === 1 && k.read('verdict.json') !== null, 'E-20: a bead that could not be read at the start either: the check goes on as before', shown(r));
  });
  for (const earlier of [false, true]) {
    await withKit(required, async k => {
      if (earlier) {
        const first = await k.validate();
        assert(first.exitCode === 0, 'setup: an earlier verdict, then an edit of the contract', shown(first));
        writeFileSync(join(k.g.dir, 'OUTPUT.md'), `${k.read('OUTPUT.md')}\n<!-- edited -->\n`);
        fakeReviews(k.g, k.g.set(), { title: FIX_TITLE, description: epicDescription(k.g.set()) });
      }
      k.before('effects', k.appendLine('TODO.md'));
      const r = k.kg(['change', 'gate']);
      const rule = earlier ? 'V2' : 'V1';
      assert(k.ran('effects') && r.out.includes(STOP) && r.status === 1 && new RegExp(`^${rule} `, 'm').test(r.out), `E-19: a check the gate started stops: the line, exit 1 and ${rule}`, `exit ${r.status}\n${r.out}${r.err}`);
    });
  }
}

async function partD(): Promise<void> {
  console.error('\n📋 Part D: two checks at once, and a check that ends in an error');
  await withKit(required, async k => {
    const first = await k.validate();
    const p = k.json('packet.json');
    p.provenance.OUTPUT = { producer: 'person', sha256: 'x' };
    writeFileSync(join(k.g.dir, 'packet.json'), `${JSON.stringify(p, null, 2)}\n`);
    assert(first.exitCode === 0 && !!p.provenance.VALIDATION && k.read('VALIDATION.md') !== null, 'setup: a check that passed', shown(first));
    const r = await k.validate({}, { FAKE_RUNNER_EXIT: '3' });
    const after = k.json('packet.json').provenance;
    assert(r.exitCode === 4 && k.json('verdict.json').status === 'error' && k.read('VALIDATION.md') === null && !('VALIDATION' in after), 'E-22: after a run that ends in an error there is its verdict.json, no VALIDATION.md and no provenance entry of it', `${shown(r)}; ${JSON.stringify(after)}`);
    assert(after.OUTPUT?.sha256 === 'x', 'E-22: the other provenance entries stay', JSON.stringify(after));
  });
  await withKit(required, async k => {
    const rows = (word: string) => answer({ rows: ALL_ROWS.map(r => [r[0], r[1], `lib/export.dart:1 ${word}`]) });
    // Two processes. The stand-in holds each check question until both have started. Then the one that writes VALIDATION.md first
    // stands still until the other is stopped by the lock, or, were the save outside it, until the other has saved its verdict.
    const marks = join(k.g.repo.tmp, 'e17');
    mkdirSync(marks);
    const preload = join(marks, 'order.cjs');
    writeFileSync(preload, `const fs = require('fs'); const write = fs.writeFileSync, link = fs.linkSync;
const first = ${JSON.stringify(join(marks, 'first'))}, second = ${JSON.stringify(join(marks, 'second'))}; let mine = false;
fs.writeFileSync = (f, ...a) => {
  const r = write(f, ...a);
  if (String(f).endsWith('VALIDATION.md')) {
    try { write(first, '', { flag: 'wx' }); mine = true; } catch (e) { if (e.code !== 'EEXIST') throw e; }
    while (mine && !fs.existsSync(second)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
  }
  if (String(f).endsWith('verdict.json') && !mine) write(second, '');
  return r;
};
fs.linkSync = (from, to) => { try { return link(from, to); } catch (e) { if (e.code === 'EEXIST' && String(to).endsWith('.packet.lock')) write(second, ''); throw e; } };
require('module').syncBuiltinESMExports();\n`);
    const hold = { FAKE_RUNNER_HOLD_FOR: '2', NODE_OPTIONS: `--require ${preload}` };
    const [a, b] = await Promise.all([k.start(hold, rows('first')), k.start(hold, rows('second'))]);
    const v = k.json('verdict.json');
    const text = k.read('VALIDATION.md') ?? '';
    const word = v.requirements[0]?.reason.split(' ').pop();
    const lines = (k.read('verdicts.jsonl') ?? '').split('\n').filter(Boolean);
    assert(a.status === 0 && b.status === 0 && text.includes(`lib/export.dart:1 ${word}`) && k.json('packet.json').provenance.VALIDATION?.sha256 === sha256Hex(text), 'E-17: VALIDATION.md, verdict.json and the provenance hash are of the same run', `${a.out}; ${b.out}; verdict ${word}`);
    assert(lines.length === 2, 'E-17: verdicts.jsonl has two lines', String(lines.length));
  });
}

const parts: Record<string, () => Promise<void>> = { A: partA, B: partB, C: partC, D: partD };
const only = process.argv[2]?.toUpperCase();
for (const [name, run] of Object.entries(parts)) if (!only || only === name) await run();
console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
