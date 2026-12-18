#!/usr/bin/env npx tsx
/**
 * `kg change bead write` (Epic knowle-qhvtilb). Needs `npm run build`. A scratch project, a temp daemon from dist/ with the fake
 * Ollama, and the built CLI run as a child process (async, so the in-process fake Ollama keeps answering the daemon).
 *   Part A: create, update, no title line, BOM, CRLF, priority, status kept, the output lines
 *   Part B: file and option faults (exit 2, nothing written), the 30,000 cap through the command and a raw /rpc call
 *   Part C: daemon refusals printed unchanged (unknown ref, copied title), an unreachable daemon
 *   Part D: a reviewed Epic file written with the command needs no new review; the no-title-line exception
 */
import { mkdirSync, writeFileSync, readFileSync, mkdtempSync, rmSync, realpathSync, chmodSync, symlinkSync, existsSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { spawn } from 'child_process';
import { startTempDaemon } from './fixtures/pr-daemon.js';
import { makePrProject } from './fixtures/pr-fixture.js';
import { writeExe } from './fixtures/exe.js';
import { reviewAnswer } from './fixtures/review-answer.js';
import { runReview, currentEpicRecord } from '../src/pr/agent-review.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const REPO = new URL('..', import.meta.url).pathname;
const DIST_CLI = join(REPO, 'dist', 'cli.js');
const FAKE = join(REPO, 'scripts', 'fixtures', 'fake-runner.mjs');
const REFUSAL = (n: string): string => `description is ${n} characters, over the limit of 30,000 | fix: shorten the Epic`;

interface Run { status: number | null; out: string; errOut: string }
function runKg(cwd: string, env: NodeJS.ProcessEnv, args: string[]): Promise<Run> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [DIST_CLI, 'change', 'bead', 'write', ...args], { cwd, env });
    let out = ''; let errOut = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { errOut += d; });
    child.on('close', status => resolve({ status, out, errOut }));
  });
}

async function main(): Promise<void> {
  if (!existsSync(DIST_CLI)) { assert(false, 'dist/cli.js exists (run npm run build)'); process.exit(1); }
  const fx = makePrProject({ prefix: 'kg-bead-write-' });
  process.env.HOME = fx.env.HOME;
  process.env.KG_SESSIONS_DIR = join(fx.repo.tmp, 'sessions');
  const env = { ...fx.env, KG_SESSIONS_DIR: process.env.KG_SESSIONS_DIR, CLAUDE_CODE_SESSION_ID: 'bead-write-test-session' };
  delete env.CLAUDE_PROJECT_DIR;
  const files = mkdtempSync(join(realpathSync(tmpdir()), 'kg-bead-write-files-'));
  const put = (name: string, content: string | Buffer): string => { const p = join(files, name); writeFileSync(p, content); return p; };
  const d = await startTempDaemon(fx.root);
  const show = async (ref: string): Promise<{ title: string; description: string; status: string; priority: string; version: number }> => {
    const r = await d.rpc('issue_show', { issue_ref: ref }) as { issue: { title: string; description: string; status: string; priority: string; version: number } };
    return r.issue;
  };
  // A write to an existing bead names the version it is based on (BR-4): the helper reads it first, as a person would.
  const kg = async (args: string[]): Promise<Run> => {
    const ref = args[0] && !args[0].startsWith('--') ? args[0] : undefined;
    if (!ref || args.includes('--version')) return runKg(fx.root, env, args);
    let v: number | undefined;
    try { v = (await show(ref)).version; } catch { /* an unknown ref: the command reports it */ }
    return runKg(fx.root, env, v === undefined ? args : [...args, '--version', String(v)]);
  };
  const refOf = (r: Run): string => /bead (\S+) created/.exec(r.out)?.[1] ?? '';
  const list = async (): Promise<number> => (await d.rpc('issue_list', { status: 'all' }) as unknown[]).length;
  try {
    console.error('\n📋 Part A: create and update');
    let r = await kg(['--new', '--file', put('a1.md', '# Epic one\n\nThe body.\n\nMore.\n')]);
    const ref = refOf(r);
    assert(r.status === 0 && /^bead \S+ created, v1, description 16 characters$/.test(r.out.trim()), 'R-1: --new creates the bead and prints ref, version and size', JSON.stringify(r));
    let b = await show(ref);
    assert(b.title === 'Epic one' && b.description === 'The body.\n\nMore.' && b.priority === 'p2', 'R-1: title from the title line, only the body stored, priority p2 by default', JSON.stringify(b));
    r = await kg(['--new', '--priority', 'p0', '--file', put('a2.md', 'EPIC: Urgent one\n\nBody.\n')]);
    assert(r.status === 0 && (await show(refOf(r))).priority === 'p0', 'E-8: --priority p0 stores p0', JSON.stringify(r));

    await d.rpc('issue_update', { issue_ref: ref, status: 'in_progress' });
    r = await kg([ref, '--file', put('a3.md', '# Epic one renamed\n\nNew body.\n')]);
    b = await show(ref);
    assert(r.status === 0 && r.out.trim() === `bead ${ref} v2 -> v3, description 9 characters`, 'R-2: an update prints old -> new version and size', JSON.stringify(r));
    assert(b.title === 'Epic one renamed' && b.description === 'New body.' && b.status === 'in_progress', 'R-2, E-8: title and description replaced, status in_progress kept', JSON.stringify(b));

    r = await kg([ref, '--file', put('a4.md', 'Only a description.\n')]);
    b = await show(ref);
    assert(r.status === 0 && b.title === 'Epic one renamed' && b.description === 'Only a description.' && r.errOut.includes('the file has no title line; the bead keeps its title "Epic one renamed"'), 'R-2: no title line keeps the title and says so', JSON.stringify({ r, b }));

    r = await kg([ref, '--file', put('a5.md', Buffer.concat([Buffer.from([0xEF, 0xBB, 0xBF]), Buffer.from('EPIC: Bom title\n\nBom body.\n')]))]);
    b = await show(ref);
    assert(r.status === 0 && b.title === 'Bom title' && b.description === 'Bom body.', 'E-4: a leading byte-order mark is removed before the title line is looked for', JSON.stringify(b));

    r = await kg([ref, '--file', put('a6.md', '# Crlf\r\n\r\nline one\r\nline two\r\n')]);
    b = await show(ref);
    assert(r.status === 0 && b.description === 'line one\nline two' && r.out.includes('description 17 characters'), 'E-9: CRLF is stored as LF and the size counts the LF text', JSON.stringify({ b, out: r.out }));

    r = await kg([ref, '--file', put('a7.md', '# Crlf\n\nline one\nline two\n')]);
    assert(r.status === 0 && /v\d+ -> v\d+/.test(r.out), 'PB-1/8: an identical write goes through and prints what the daemon returned', JSON.stringify(r));

    console.error('\n📋 Part A2: --version (E-2)');
    const vref = refOf(await kg(['--new', '--file', put('v1.md', '# Versioned\n\nbody one\n')]));
    await d.rpc('issue_update', { issue_ref: vref, priority: 'p1' }); await d.rpc('issue_update', { issue_ref: vref, priority: 'p2' });
    const cur = (await show(vref)).version;
    const vfile = put('v2.md', '# Versioned\n\nbody two\n');
    r = await runKg(fx.root, env, [vref, '--file', vfile]);
    assert(r.status === 2 && r.out.includes('--version N is required') && r.out.includes(`v${cur}`) && (await show(vref)).description === 'body one', 'E-2: no --version: exit 2, the line names the current version, nothing written', JSON.stringify(r));
    r = await runKg(fx.root, env, [vref, '--file', vfile, '--version', String(cur)]);
    assert(r.status === 0 && r.out.trim() === `bead ${vref} v${cur} -> v${cur + 1}, description 8 characters`, 'E-2: --version at the current version writes', JSON.stringify(r));
    r = await runKg(fx.root, env, [vref, '--file', put('v3.md', '# Versioned\n\nbody three\n'), '--version', String(cur)]);
    assert(r.status === 1 && r.out.includes(`is v${cur + 1}, your text is based on v${cur}`) && r.out.includes('fix:') && (await show(vref)).description === 'body two', 'E-2: a stale --version: exit 1, current version and fix, nothing written', JSON.stringify(r));
    const v2 = (await show(vref)).version;
    const pair = await Promise.all([
      runKg(fx.root, env, [vref, '--file', put('p1.md', '# Versioned\n\npair A\n'), '--version', String(v2)]),
      runKg(fx.root, env, [vref, '--file', put('p2.md', '# Versioned\n\npair B\n'), '--version', String(v2)]),
    ]);
    const codes = pair.map(x => x.status).sort();
    assert(codes[0] === 0 && codes[1] === 1 && (await show(vref)).version === v2 + 1, 'E-2: two writes at one version: one lands, one is refused', JSON.stringify(pair));
    r = await runKg(fx.root, env, ['--new', '--version', '2', '--file', put('nv.md', '# T\n\nb\n')]);
    assert(r.status === 2, 'E-2: --new with --version is a usage fault', JSON.stringify(r));
    r = await runKg(fx.root, env, [vref, '--file', vfile, '--version', '0']);
    assert(r.status === 2, 'E-2: --version 0 is a usage fault', JSON.stringify(r));

    console.error('\n📋 Part B: faults and the cap');
    const before = await list();
    const stable = await show(ref);
    const nothingWritten = async (): Promise<boolean> => (await list()) === before && JSON.stringify(await show(ref)) === JSON.stringify(stable);
    const folder = join(files, 'a-folder'); mkdirSync(folder);
    const noRead = put('noread.md', '# T\n\nbody\n'); chmodSync(noRead, 0o000);
    const faults: Array<[string, string[]]> = [
      ['missing file', [ref, '--file', join(files, 'nope.md')]],
      ['a folder', [ref, '--file', folder]],
      ['no read permission', [ref, '--file', noRead]],
      ['empty file', [ref, '--file', put('empty.md', '')]],
      ['blank file', [ref, '--file', put('blank.md', '  \n\n \n')]],
      ['title line with empty body', [ref, '--file', put('nobody.md', '# Only a title\n')]],
      ['invalid UTF-8', [ref, '--file', put('bad.md', Buffer.from([0x23, 0x20, 0x54, 0x0a, 0x0a, 0xff, 0xfe, 0x0a]))]],
      ['--new with no title line', ['--new', '--file', put('nt.md', 'Just text, no title.\n')]],
      ['--new with a ref', ['--new', ref, '--file', put('nr.md', '# T\n\nb\n')]],
      ['--priority without --new', [ref, '--priority', 'p1', '--file', put('pp.md', '# T\n\nb\n')]],
      ['--priority p9', ['--new', '--priority', 'p9', '--file', put('p9.md', '# T\n\nb\n')]],
      ['no --file', [ref]],
      ['neither a ref nor --new', ['--file', put('nn.md', '# T\n\nb\n')]],
    ];
    for (const [name, args] of faults) {
      const f = await kg(args);
      assert(f.status === 2 && f.out.trim().length > 0 && await nothingWritten(), `E-3: ${name}: exit 2, one line, nothing written`, JSON.stringify(f));
    }
    chmodSync(noRead, 0o644);
    const noSession = await runKg(fx.root, { ...env, CLAUDE_CODE_SESSION_ID: '' }, [ref, '--file', put('ns.md', '# T\n\nb\n')]);
    assert(noSession.status === 2 && noSession.out.includes('no session id') && await nothingWritten(), 'E-3: no session id: exit 2, nothing written', JSON.stringify(noSession));

    const limit = async (n: number, unit: string, expectOk: boolean, extra: string[], label: string): Promise<void> => {
      const f = await kg([...extra, '--file', put(`cap-${label}.md`, `# Cap ${label}\n\n${unit.repeat(n)}\n`)]);
      const size = (unit.length * n).toLocaleString('en-US');
      if (expectOk) assert(f.status === 0 && f.out.includes(`description ${size} characters`), `E-1: ${label}: written (exit 0)`, JSON.stringify(f).slice(0, 300));
      else assert(f.status === 2 && f.out.trim() === REFUSAL(size), `E-1, E-7: ${label}: refused, exit 2, the one line`, JSON.stringify(f).slice(0, 300));
    };
    await limit(30000, 'x', true, [ref], '30,000 characters to a ref');
    await limit(15000, '😀', true, [ref], '15,000 emoji to a ref');
    const capRef = (await kg(['--new', '--file', put('capnew.md', `# Cap new\n\n${'x'.repeat(30000)}\n`)]));
    assert(capRef.status === 0, 'E-1: --new with exactly 30,000 characters', JSON.stringify(capRef).slice(0, 200));
    const n1 = await list();
    await limit(30001, 'x', false, ['--new'], '30,001 characters with --new');
    assert((await list()) === n1, 'E-6: an over-cap file with --new creates no bead');
    const s2 = await show(ref);
    await limit(30001, 'x', false, [ref], '30,001 characters to a ref');
    await limit(15001, '😀', false, [ref], '15,001 emoji to a ref');
    assert(JSON.stringify(await show(ref)) === JSON.stringify(s2), 'E-6: an over-cap file leaves the bead unchanged');

    let raw = '';
    try { await d.rpc('issue_update', { issue_ref: ref, description: 'y'.repeat(30001) }); } catch (e) { raw = (e as Error).message; }
    assert(raw.includes(REFUSAL('30,001')), 'E-7: a raw /rpc update over the cap gets the same line', raw);
    raw = '';
    try { await d.rpc('issue_create', { title: 'raw', description: 'y'.repeat(30001) }); } catch (e) { raw = (e as Error).message; }
    assert(raw.includes(REFUSAL('30,001')), 'E-7: a raw /rpc create over the cap gets the same line', raw);

    // dogfood5b (Epic knowle-hx04pu1, E-7): the message names the expected title line form
    {
      const nt = await kg(['--new', '--file', put('e7.md', 'Just text, no title.\n')]);
      assert(nt.status === 2 && nt.out.includes('has no title line (expected "EPIC: <title>")'), 'E-7: --new with no title line names the form "EPIC: <title>"', JSON.stringify(nt));
      const ex = await kg([ref, '--file', put('e7b.md', 'Only a description.\n')]);
      assert(ex.status === 0 && ex.errOut.includes('(expected "EPIC: <title>")'), 'E-7: an existing bead gets the info line naming the same form', JSON.stringify(ex));
      const story = makePrProject({ prefix: 'kg-bead-write-story-', editTemplates: dir => {
        const f = join(dir, 'EPIC.roles.json');
        writeFileSync(f, readFileSync(f, 'utf-8').replace('"EPIC: {name}"', '"STORY: {name}"'));
      } });
      try {
        const senv = { ...story.env, CLAUDE_CODE_SESSION_ID: 'bead-write-test-session' }; delete senv.CLAUDE_PROJECT_DIR;
        const sr = await runKg(story.root, senv, ['--new', '--file', put('e7c.md', 'Just text, no title.\n')]);
        assert(sr.status === 2 && sr.out.includes('(expected "STORY: <title>")'), 'E-7: a project template set with another title line shows that form', JSON.stringify(sr));
      } finally { story.cleanup(); }
    }

    console.error('\n📋 Part C0: a bare title line (Epic knowle-zgymje5, R-7)');
    {
      const bt = refOf(await kg(['--new', '--file', put('bt0.md', 'EPIC: Bare title bead\n\nOriginal body.\n')]));
      const was = await show(bt);
      const unchanged = async (): Promise<boolean> => JSON.stringify(await show(bt)) === JSON.stringify(was);
      const form = 'starts with the bead\'s title "Bare title bead" as a plain line | fix: write that line as "EPIC: Bare title bead"';
      let f = await kg([bt, '--file', put('bt1.md', 'Bare title bead\n\nA new body.\n')]);
      assert(f.status === 2 && f.out.includes(form) && f.out.trim().split('\n').length === 1 && await unchanged(), 'R-7: the first line is the bead\'s bare title: exit 2, the line names "EPIC: <T>", the bead is unchanged', JSON.stringify(f));
      f = await kg([bt, '--file', put('bt2.md', '\n\n  Bare title bead  \n\nA new body.\n')]);
      assert(f.status === 2 && f.out.includes(form) && await unchanged(), 'E-9: blank lines before the bare title: refused the same way', JSON.stringify(f));
      f = await kg([bt, '--file', put('bt3.md', 'Bare title bead\n')]);
      assert(f.status === 2 && f.out.includes(form) && await unchanged(), 'E-9: a file that holds only the bare title: refused the same way', JSON.stringify(f));
      f = await kg([bt, '--file', put('bt4.md', 'Bare title bead\nBody straight after it, no blank line.\n')]);
      assert(f.status === 0 && (await show(bt)).description.startsWith('Bare title bead\nBody straight'), 'E-5: a title line followed directly by body text is not refused by the new check', JSON.stringify(f));
      f = await kg([bt, '--file', put('bt5.md', 'Another plain paragraph.\n')]);
      assert(f.status === 0 && f.errOut.includes('the file has no title line'), 'R-8: a file with no title line is still stored with the info line', JSON.stringify(f));
      f = await kg([bt, '--file', put('bt6.md', 'EPIC: Bare title bead\n\nWith its title line.\n')]);
      assert(f.status === 0, 'R-8: a file with "EPIC: T" is stored', JSON.stringify(f));
      f = await kg([bt, '--file', put('bt7.md', '# Bare title bead\n\nWith a hash title line.\n')]);
      assert(f.status === 0, 'R-8: a file with "# T" is stored', JSON.stringify(f));
      const story = makePrProject({ prefix: 'kg-bead-write-story2-', editTemplates: dir => {
        const rf = join(dir, 'EPIC.roles.json');
        writeFileSync(rf, readFileSync(rf, 'utf-8').replace('"EPIC: {name}"', '"STORY: {name}"'));
      } });
      const sd = await startTempDaemon(story.root);
      try {
        const senv = { ...story.env, CLAUDE_CODE_SESSION_ID: 'bead-write-test-session' }; delete senv.CLAUDE_PROJECT_DIR;
        const sref = (await sd.rpc('issue_create', { title: 'Story bead', description: 'A body.' }) as { issue_ref: string }).issue_ref;
        const sr = await runKg(story.root, senv, [sref, '--version', '1', '--file', put('bt8.md', 'Story bead\n\nNew.\n')]);
        assert(sr.status === 2 && sr.out.includes('as "STORY: Story bead"'), 'E-6: a project template set with another title line shows that form', JSON.stringify(sr));
      } finally { await sd.stop(); story.cleanup(); }
    }

    console.error('\n📋 Part C: daemon refusals and an unreachable daemon');
    r = await kg(['kg-zzzzzzz', '--file', put('c1.md', '# T\n\nbody\n')]);
    assert(r.status === 1 && /not found/i.test(r.out), 'E-5: an unknown ref prints the daemon refusal, exit 1', JSON.stringify(r));
    r = await kg([ref, '--file', put('c2.md', '# T\n\nT\n\nbody again\n')]);
    assert(r.status === 1 && r.out.includes('description repeats the title'), 'E-5, PB-1/6: a body whose first line repeats the title: the daemon refusal of knowle-n1z37og, exit 1', JSON.stringify(r));
    r = await kg(['--new', '--file', put('c3.md', '# Clean\n\nA body that does not repeat it.\n')]);
    assert(r.status === 0, 'PB-1/6: a file with a title line writes cleanly (no repeated-title refusal)', JSON.stringify(r));
  } catch (e) {
    console.error(`  💥 ${e instanceof Error ? e.stack : e}`); failed++;
  } finally {
    await runDReview(fx, d, env, put, kg).catch((e) => { console.error(`  💥 ${e instanceof Error ? e.stack : e}`); failed++; });
    await d.stop();
    await unreachable();
    rmSync(files, { recursive: true, force: true });
    fx.cleanup();
  }
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
}

/** Part D: the review of an Epic file still counts after the file is written with the command. */
async function runDReview(fx: ReturnType<typeof makePrProject>, d: Awaited<ReturnType<typeof startTempDaemon>>, env: NodeJS.ProcessEnv, put: (n: string, c: string) => string, kg: (a: string[]) => Promise<Run>): Promise<void> {
  console.error('\n📋 Part D: a reviewed file needs no new review');
  const bin = join(fx.repo.tmp, 'bin');
  writeExe(join(bin, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`);
  const nodeBin = mkdtempSync(join(tmpdir(), 'kg-bw-node-'));
  symlinkSync(process.execPath, join(nodeBin, 'node'));
  const answers = join(fx.repo.tmp, 'answers.json');
  writeFileSync(answers, JSON.stringify([reviewAnswer()]));
  const set = fx.set();
  const roles = set.roles[set.set.bead];
  const text = '# Reviewed epic\n\nThe reviewed body.\n';
  const rr = await runReview({
    kgDir: fx.kgDir, settings: fx.settings(), set, kind: 'epic', text, epic: text, source: 'file epic.md',
    env: { PATH: `${bin}:${nodeBin}:/usr/bin:/bin`, FAKE_RUNNER_ANSWERS: answers },
  });
  assert(rr.exitCode === 0 && rr.record?.status === 'pass', 'the fake review of the Epic file passes', rr.lines.join('; '));
  const r = await kg(['--new', '--file', put('d1.md', text)]);
  const ref = /bead (\S+) created/.exec(r.out)?.[1] ?? '';
  const b = (await d.rpc('issue_show', { issue_ref: ref }) as { issue: { title: string; description: string } }).issue;
  assert(!!currentEpicRecord(fx.kgDir, roles, b.title, b.description), 'R-6: the bead written from the reviewed file has a current review (kg change new asks for none)', JSON.stringify(b));
  const r2 = await kg([ref, '--file', put('d2.md', 'A description with no title line.\n')]);
  const b2 = (await d.rpc('issue_show', { issue_ref: ref }) as { issue: { title: string; description: string } }).issue;
  assert(r2.status === 0 && !currentEpicRecord(fx.kgDir, roles, b2.title, b2.description), 'E-9: a file with no title line written to an existing bead needs a new review', JSON.stringify(b2));
  rmSync(nodeBin, { recursive: true, force: true });
}

/** E-8: a daemon that cannot start (its data folder is a plain file) gives exit 1 and the fix line. */
async function unreachable(): Promise<void> {
  console.error('\n📋 Part C2: an unreachable daemon');
  const fx = makePrProject({ prefix: 'kg-bead-write-dead-' });
  try {
    mkdirSync(join(fx.kgDir, 'data'), { recursive: true });
    writeFileSync(join(fx.kgDir, 'data', 'knowledge'), 'not a database folder');
    const file = join(fx.repo.tmp, 'dead.md');
    writeFileSync(file, '# T\n\nbody\n');
    const env = { ...fx.env, CLAUDE_CODE_SESSION_ID: 'bead-write-test-session' }; delete env.CLAUDE_PROJECT_DIR;
    const r = await runKg(fx.root, env, ['--new', '--file', file]);
    assert(r.status === 1 && /^the KG daemon could not be reached: .+ \| fix: kg doctor$/.test(r.out.trim()), 'E-8: an unreachable daemon: exit 1 and the fix line', JSON.stringify(r));
  } finally { fx.cleanup(); }
}

await main();
