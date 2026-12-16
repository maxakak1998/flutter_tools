#!/usr/bin/env npx tsx
/**
 * `kg change` is the new name of `kg pr` (Epic knowle-nxvw46h, R-1 to R-3, E-1 to E-4).
 * Two copies of one fixture project hold the same filled packet. Each command runs as `kg change ...` in copy A and
 * as `kg pr ...` in copy B, through the built dist/cli.js (run `npm run build` first). After times, ids and the temp
 * folder are normalized, stdout, stderr and the exit code must be equal.
 * No model is ever started: the agent programs are a fake `claude` (scripts/fixtures/fake-runner.mjs).
 */
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { spawnSync } from 'child_process';
import { join } from 'path';
import { tmpdir } from 'os';
import { makeGoodPacketCopy, BEAD_REF, type GoodPacket } from './fixtures/pr-fixture.js';
import { writeExe } from './fixtures/exe.js';
import { reviewAnswer } from './fixtures/review-answer.js';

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

function kg(g: GoodPacket, args: string[], input?: string): Run {
  const env = { ...g.env, PATH, FAKE_RUNNER_ANSWERS: join(BIN, 'answers.json') };
  const r = spawnSync(process.execPath, [DIST, ...args], { cwd: g.root, env, encoding: 'utf-8', input });
  return { status: r.status, out: r.stdout ?? '', err: r.stderr ?? '' };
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
    assert(h1.err.includes('subcommands: abandon, diff-hash, epic, evidence, export, feedback, gate, lint, list, modules, new, output, rebind, review, setup, stamp, status, templates, tick, todo, validate'), 'the help lists the sub-commands');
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

    console.error('\n📋 no pr section (E-4)');
    const rmA = join(a.kgDir, 'settings.json');
    const rmB = join(b.kgDir, 'settings.json');
    writeFileSync(rmA, '{}\n');
    writeFileSync(rmB, '{}\n');
    for (const args of [['status'], ['lint'], ['list'], ['new', 'x', '--bead', 'y']]) parity(a, b, args, `${args.join(' ')} (no pr section)`);
    // The wording of these texts ("not adopted the change flow") and the AC-2 word scan are added with the rewording (T-2.2).
  } finally {
    a.cleanup();
    b.cleanup();
    rmSync(BIN, { recursive: true, force: true });
  }
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
