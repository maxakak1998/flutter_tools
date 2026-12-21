#!/usr/bin/env npx tsx
/**
 * `kg change` is the new name of `kg pr` (Epic knowle-nxvw46h, R-1 to R-3, E-1 to E-4).
 * Two copies of one fixture project hold the same filled packet. Each command runs as `kg change ...` in copy A and
 * as `kg pr ...` in copy B, through the built dist/cli.js (run `npm run build` first). After times, ids and the temp
 * folder are normalized, stdout, stderr and the exit code must be equal.
 * No model is ever started: the agent programs are a fake `claude` (scripts/fixtures/fake-runner.mjs).
 */
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { spawn, spawnSync } from 'child_process';
import { join } from 'path';
import { tmpdir } from 'os';
import { makeGoodPacketCopy, BEAD_REF, type GoodPacket } from './fixtures/pr-fixture.js';
import { readPacket } from '../src/pr/packet-store.js';
import { writeExe } from './fixtures/exe.js';
import { reviewAnswer } from './fixtures/review-answer.js';
import { WORDS, withoutAllowed } from './fixtures/change-words.js';
import { lacksRule } from './fixtures/rule-id.js';
import { makePrProject, writeBead, epicDescription, FIX_TITLE } from './fixtures/pr-fixture.js';
import { gitc, commitAll } from './fixtures/pr-git.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const REPO = new URL('..', import.meta.url).pathname;
const DIST = join(REPO, 'dist', 'cli.js');
const FAKE = join(REPO, 'scripts', 'fixtures', 'fake-runner.mjs');

interface Run { status: number | null; out: string; err: string }

// A PATH holding only node and the fake `claude`: the node folder itself may hold a real claude, which a test must never start.
const BIN = realpathSync(mkdtempSync(join(tmpdir(), 'kg-change-bin-')));
symlinkSync(process.execPath, join(BIN, 'node'));
writeExe(join(BIN, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`);
writeFileSync(join(BIN, 'answers.json'), JSON.stringify([reviewAnswer()]));
const PATH = `${BIN}:/usr/bin:/bin`;

/** Everything the runs printed: the AC-2 words are searched in it at the end (R-4). */
const captured: Array<{ label: string; text: string }> = [];

/** `kg` without blocking this process: a test that hosts the daemon's embedder (the fake Ollama) must keep its event loop running while kg waits for the daemon. */
function kgAsync(g: GoodPacket, args: string[], extraEnv: Record<string, string> = {}): Promise<Run> {
  const env = { ...g.env, PATH, FAKE_RUNNER_ANSWERS: join(BIN, 'answers.json'), ...extraEnv };
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [DIST, ...args], { cwd: g.root, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = ''; let err = '';
    child.stdout.on('data', (c: Buffer) => { out += c.toString(); });
    child.stderr.on('data', (c: Buffer) => { err += c.toString(); });
    child.on('close', (status) => {
      const run = { status, out, err };
      captured.push({ label: `kg ${args.join(' ')}`, text: normalize(g, `${out}\n${err}`) });
      resolve(run);
    });
  });
}

function kg(g: GoodPacket, args: string[], input?: string, extraEnv: Record<string, string> = {}): Run {
  const env = { ...g.env, PATH, FAKE_RUNNER_ANSWERS: join(BIN, 'answers.json'), ...extraEnv };
  const r = spawnSync(process.execPath, [DIST, ...args], { cwd: g.root, env, encoding: 'utf-8', input });
  const run = { status: r.status, out: r.stdout ?? '', err: r.stderr ?? '' };
  captured.push({ label: `kg ${args.join(' ')}`, text: normalize(g, `${run.out}\n${run.err}`) });
  return run;
}

/** Times, generated ids, hashes and the temp folder of one copy, so the two copies print equal text. */
function normalize(g: GoodPacket, text: string): string {
  return text.split(g.repo.tmp).join('<TMP>')
    .replace(/\d{4}-\d\d-\d\dT[\d:.]+Z?/g, '<TIME>')
    .replace(/\br-[0-9a-f]{8}\b/g, '<RUN>')
    .replace(/\b[0-9a-f]{12,64}\b/g, '<HEX>');
}

/** The same command under both names, each in its own copy; true when the outputs are equal. */
function parity(a: GoodPacket, b: GoodPacket, args: string[], label = args.join(' ')): Run {
  const c = kg(a, ['change', ...args]);
  const p = kg(b, ['pr', ...args]);
  const same = c.status === p.status && normalize(a, c.out) === normalize(b, p.out) && normalize(a, c.err) === normalize(b, p.err);
  assert(same, `kg change ${label} equals kg pr ${label} (exit ${c.status})`,
    `change: ${c.status} ${JSON.stringify(normalize(a, c.out + '|' + c.err)).slice(0, 300)}\n     pr: ${p.status} ${JSON.stringify(normalize(b, p.out + '|' + p.err)).slice(0, 300)}`);
  return c;
}

/**
 * The violations of `kg lint --json` on an unfilled packet as main 1d42b1e printed them: rule, file, line or item, and the
 * keys of each entry. The words of `fix` change (R-5); everything a program reads stays.
 */
const MAIN_LINT: string[] = [
  'P2 OUTPUT.md:2 [file,fix,line,reason,rule]', 'P2 OUTPUT.md:3 [file,fix,line,reason,rule]', 'P2 OUTPUT.md:4 [file,fix,line,reason,rule]',
  'P2 OUTPUT.md:5 [file,fix,line,reason,rule]', 'P2 OUTPUT.md:6 [file,fix,line,reason,rule]', 'P2 TODO.md:3 [file,fix,line,reason,rule]',
  'P2 TODO.md:2 [file,fix,line,reason,rule]', 'P2 TODO.md:4 [file,fix,line,reason,rule]', 'P2 EVIDENCE.md:3 [file,fix,line,reason,rule]',
  'P2 EVIDENCE.md:4 [file,fix,line,reason,rule]', 'P2 EVIDENCE.md:12 [file,fix,line,reason,rule]', 'C1 EPIC.md:AC-1 [file,fix,item,reason,rule]',
  'C1 EPIC.md:AC-2 [file,fix,item,reason,rule]', 'C3 EPIC.md:BR-1 [file,item,reason,rule]', 'C3 EPIC.md:BR-2 [file,item,reason,rule]',
  'C3 EPIC.md:BR-3 [file,item,reason,rule]', 'E1 EVIDENCE.md: [file,fix,reason,rule]', 'E6 EVIDENCE.md:3 [file,line,reason,rule]', 'E6 EVIDENCE.md:5 [file,line,reason,rule]',
];

function lintJson(): void {
  const fx = makePrProject({ prefix: 'kg-change-unfilled-' });
  try {
    gitc(fx.root, 'checkout', '-q', '-b', 'feat/unfilled');
    writeBead(fx.kgDir, BEAD_REF, FIX_TITLE, epicDescription(fx.set()), 1, 'Kiet');
    writeFileSync(join(fx.root, 'lib', 'export.dart'), 'void exportInvoices() { /* x */ }\n');
    commitAll(fx.root, `feature\n\nRefs: ${BEAD_REF}`);
    const run = (args: string[]): Run => {
      const r = spawnSync(process.execPath, [DIST, ...args], { cwd: fx.root, env: { ...fx.env, PATH }, encoding: 'utf-8' });
      return { status: r.status, out: r.stdout ?? '', err: r.stderr ?? '' };
    };
    const made = run(['change', 'new', 'unfilled', '--bead', BEAD_REF]);
    assert(made.status === 0, 'kg change new opens the unfilled packet', made.err);
    const l = run(['change', 'lint', '--json']);
    const j = JSON.parse(l.out) as { exit: number; violations: Array<Record<string, unknown>>; info: string[]; lines: string[] };
    const shown = j.violations.map(v => `${v.rule} ${v.file}:${v.line ?? v.item ?? ''} [${Object.keys(v).sort().join(',')}]`);
    assert(l.status === 1 && JSON.stringify(shown) === JSON.stringify(MAIN_LINT), 'the keys and the rule ids equal those of main for the same packet', shown.join('\n     '));
    assert(Object.keys(j).join() === 'exit,violations,info,lines', 'the top-level keys are unchanged');
    const fixes = j.violations.map(v => v.fix).filter((f): f is string => typeof f === 'string');
    const naming = fixes.filter(f => /\bkg \w+/.test(f));
    assert(naming.length > 0 && naming.every(f => /\bkg change\b/.test(f)), 'every fix that names a command names kg change', naming.join(' | '));
    captured.push({ label: 'kg change lint --json (unfilled)', text: `${l.out}\n${l.err}`.split(fx.repo.tmp).join('<TMP>') });
    const t = run(['change', 'lint']);
    captured.push({ label: 'kg change lint (unfilled)', text: `${t.out}\n${t.err}`.split(fx.repo.tmp).join('<TMP>') });
  } finally { fx.cleanup(); }
}

async function mcpErrors(): Promise<void> {
  const { startTempDaemon } = await import('./fixtures/pr-daemon.js');
  const g = await makeGoodPacketCopy({ prefix: 'kg-change-mcp-' });
  // The startup import embeds the fixture's sync folder under the daemon's RPC mutex, and the embedder is this process: slow it down on purpose
  // so the call below always meets a daemon that is still waiting for it (on CI it did so by chance).
  const d = await startTempDaemon(g.root, { delayEmbedMs: 1500 });
  try {
    const synced = await kgAsync(g, ['change', 'todo', 'sync'], { CLAUDE_CODE_SESSION_ID: d.sessionId });
    assert(synced.status === 0, 'kg change todo sync creates the step beads through the daemon', synced.err);
    const step = `${g.beadRef}/${g.id}/T-1.1`;
    const msgs: string[] = [];
    for (const [method, params] of [['issue_close', { issue_ref: g.beadRef }], ['issue_update', { issue_ref: g.beadRef, status: 'closed' }], ['issue_close', { issue_ref: step }], ['issue_update', { issue_ref: step, priority: 'p1' }]] as Array<[string, Record<string, unknown>]>) {
      try { await d.rpc(method, params); msgs.push(`${method} ${JSON.stringify(params)}: no error`); } catch (e) { msgs.push((e as Error).message); }
    }
    assert(msgs.every(m => /kg change/.test(m)), 'each refusal names kg change', msgs.join('\n     '));
    for (const m of msgs) captured.push({ label: 'MCP error', text: m });
  } finally { await d.stop(); g.cleanup(); }
}

(async () => {
  if (!existsSync(DIST)) { console.error('dist/cli.js is missing: run npm run build'); process.exit(1); }
  const a = await makeGoodPacketCopy({ prefix: 'kg-change-a-' });
  const b = await makeGoodPacketCopy({ prefix: 'kg-change-b-' });
  try {
    console.error('\n📋 the family: bare, help, unknown (R-1, E-2, E-3)');
    const bare = kg(a, ['change']);
    assert(bare.status === 2 && bare.err.startsWith('usage: kg change <subcommand> [flags]\n'), 'kg change alone prints the usage and exits 2', bare.err);
    const h1 = kg(a, ['change', '-h']);
    const h2 = kg(b, ['change', '--help']);
    const h3 = kg(b, ['pr', '--help']);
    assert(h1.status === 0 && h2.status === 0 && h3.status === 0, 'kg change -h, kg change --help and kg pr --help exit 0');
    assert(h1.err === h2.err && h2.err === h3.err && h1.err.startsWith('usage: kg change <subcommand> [flags]\n'), 'the three help texts are equal and start with the change usage', h3.err);
    assert(h1.err.includes('subcommands: abandon, approve, approved, ask, bead, coverage, diff-hash, epic, evidence, export, feedback, gate, lint, list, modules, new, output, rebind, reject, review, setup, stamp, status, templates, tick, todo, validate, wait'), 'the help lists the sub-commands');
    for (const name of ['change', 'pr']) {
      const bad = kg(a, [name, 'nosuch']);
      assert(bad.status === 2 && bad.err.startsWith('kg change: unknown or not yet available subcommand "nosuch"\nusage: kg change <subcommand> [flags]'), `kg ${name} nosuch: the change error and the usage, exit 2`, bad.err);
    }
    const st = kg(a, ['settings', 'nosuch']);
    assert(st.status === 2 && st.err.startsWith('kg settings: unknown or not yet available subcommand "nosuch"'), 'kg settings keeps its own texts', st.err);

    console.error('\n📋 the main help (R-2)');
    const help = kg(a, ['--help']);
    const main = help.out + help.err;
    assert(/^\s+change <sub>\s+\S/m.test(main), 'kg --help lists "change <sub>" with a description', main);
    assert((main.match(/kg pr/g) ?? []).length === 1, 'kg --help names "kg pr" exactly once (the old-name sentence)', String((main.match(/kg pr/g) ?? []).length));
    assert(/kg pr[^\n]*old name[^\n]*kg change|old name[^\n]*kg pr/.test(main), 'that sentence says kg pr is the old name of kg change');

    console.error('\n📋 every command under both names (R-3, E-1, E-4)');
    const table: string[][] = [
      ['list'], ['list', '--json'], ['list', '--bead', BEAD_REF],
      ['status'], ['status', '--resume'],
      ['lint'], ['lint', '--json'], ['lint', '--planning'], ['lint', '--complete'],
      ['gate'], ['gate', '--json'],
      ['diff-hash'],
      ['modules', '--paths', 'lib/export.dart'], ['modules', '--paths', 'lib/export.dart', '--json'], ['modules', '--diff'], ['modules'],
      ['templates'], ['templates', 'show'], ['templates', 'show', '--json'], ['templates', 'show', '--short'], ['templates', 'check'], ['templates', 'init'], ['templates', 'init'],
      ['epic'], ['epic', 'check', BEAD_REF], ['epic', 'check'], ['epic', 'review'], ['epic', 'review', BEAD_REF],
      ['output'], ['output', 'review'],
      ['new'], ['new', 'x'],
      ['review'], ['review', '--person'],
      ['feedback'], ['feedback', 'no-such-file.md'],
      ['stamp'], ['stamp', 'OUTPUT'],
      ['rebind'],
      ['export'],
      ['evidence'], ['evidence', 'run'], ['evidence', 'manual'], ['evidence', 'attach'], ['evidence', 'detach'], ['evidence', 'retire'], ['evidence', 'sync'],
      ['validate'],
      ['todo'], ['todo', 'sync'],
      ['tick'], ['tick', 'T-9.9'],
      ['setup', '--check'], ['setup'], ['setup', '--check'],
      ['abandon'],
    ];
    for (const args of table) parity(a, b, args);

    console.error('\n📋 a packet made by main opens under both names (R-8, R-10, E-8, EV-6)');
    // The roles files are unchanged, so the roles hash of the full set is the one main's kg wrote into every open packet (K2).
    const MAIN_ROLES = 'sha256:b4bb95a5ea5c5d559bc28d9a684254b575bbfcd05f7a58fa7d3c3e6bf719c097';
    // the table above ran `templates init` in a and b (an uncommitted template folder is K1), so this uses two fresh copies
    const f1 = await makeGoodPacketCopy({ prefix: 'kg-change-c-' });
    const f2 = await makeGoodPacketCopy({ prefix: 'kg-change-d-' });
    try {
      const shown = JSON.parse(kg(f1, ['change', 'templates', 'show', '--json']).out) as { packet_template: { full: { roles_hash: string } } };
      assert(shown.packet_template.full.roles_hash === MAIN_ROLES, 'the shipped roles hash equals the one of main 1d42b1e', shown.packet_template.full.roles_hash);
      for (const [g, name] of [[f1, 'change'], [f2, 'pr']] as const) {
        const rec = readPacket(g.dir).template.roles_hash;
        const st = kg(g, [name, 'status']);
        assert(rec === MAIN_ROLES && st.status === 0 && lacksRule(st.out + st.err, 'K2') && g.dir.includes(join('.knowledge-graph', 'state', 'pr')), `kg ${name} status opens a packet written with main's roles hash: no K2, same folder`, `${rec} ${st.status} ${st.out}${st.err}`);
      }
    } finally { f1.cleanup(); f2.cleanup(); }

    console.error('\n📋 no pr section (E-4)');
    const rmA = join(a.kgDir, 'settings.json');
    const rmB = join(b.kgDir, 'settings.json');
    writeFileSync(rmA, '{}\n');
    writeFileSync(rmB, '{}\n');
    for (const args of [['status'], ['lint'], ['list'], ['new', 'x', '--bead', 'y']]) parity(a, b, args, `${args.join(' ')} (no pr section)`);
    const none = kg(a, ['change', 'status']);
    assert(none.status === 2 && /not adopted the change flow/.test(none.out + none.err) && /fix: kg init/.test(none.out + none.err), 'a project with no pr section: "not adopted the change flow ... fix: kg init"', none.out + none.err);

    console.error('\n📋 init, doctor and prime in the fixture (R-4)');
    kg(a, ['doctor']);
    kg(a, ['prime'], JSON.stringify({ session_id: 'cn-1', source: 'startup' }));
    kg(a, ['init']);
    console.error('\n📋 lint JSON on an unfilled packet (R-5, E-5, EV-2)');
    lintJson();

    console.error('\n📋 MCP tool errors through a temp daemon (R-4)');
    await mcpErrors();

    console.error('\n📋 the AC-2 words in everything printed (R-4, EV-1)');
    // K4 (the old-name sentence of the main help) is removed by its exact text; the shipped template folder is a path inside the
    // package (dist/pr/assets/templates), not a text a reader is given: like the temp folder, it is normalized.
    const clean = (t: string): string => withoutAllowed(t.split('kg pr is the old name of kg change').join(' ').split(join(REPO, 'dist', 'pr')).join('<DIST>'));
    const left = captured.flatMap(c => [...clean(c.text).matchAll(WORDS)].map(m => `${c.label}: ...${clean(c.text).slice(Math.max(0, (m.index ?? 0) - 40), (m.index ?? 0) + 40).replace(/\s+/g, ' ')}...`));
    assert(captured.length > 100 && left.length === 0, `no AC-2 word is left in ${captured.length} captured outputs (K1 to K3 removed)`, '\n     ' + left.slice(0, 15).join('\n     '));
    const mainHelp = kg(a, ['--help']).out;
    assert((mainHelp.match(/kg pr/g) ?? []).length === 1, 'kg --help names "kg pr" exactly once');
  } finally {
    a.cleanup();
    b.cleanup();
    rmSync(BIN, { recursive: true, force: true });
  }
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
