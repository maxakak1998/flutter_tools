#!/usr/bin/env npx tsx
/**
 * A bead write answers after the bead's file is written (bead knowle-qmww4fj). Needs `npm run build`. A scratch project, a temp
 * daemon from dist/ with the fake Ollama. The file is read in the same turn in which the answer arrives, before any other call.
 *   R-1 each bead write: the file holds the change          R-4 the file cannot be written: the answer says so
 *   R-2 a stopped daemon after the answer: a review reads it  R-5 `kg change bead write` prints that line
 *   R-3 two writes at the same time                          R-6 the same command in a linked worktree
 */
import { chmodSync, existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync, statSync } from 'fs';
import { join } from 'path';
import { spawn } from 'child_process';
import { startTempDaemon } from './fixtures/pr-daemon.js';
import { makePrProject } from './fixtures/pr-fixture.js';
import { gitc } from './fixtures/pr-git.js';
import { itemFiles } from './fixtures/sync-files.js';
import { readBead, readBeadFromSync } from '../src/pr/bead.js';
import { modulesOfTags } from '../src/bead-modules.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const DIST_CLI = join(new URL('..', import.meta.url).pathname, 'dist', 'cli.js');
const BEHIND = "the change is saved, but the bead's file in the sync folder is not up to date, so a review may read the older text";
const LINE = `${BEHIND} | fix: kg sync status names the cause`;

type Answer = Record<string, any>;
interface Run { status: number | null; out: string; errOut: string }

async function main(): Promise<void> {
  if (!existsSync(DIST_CLI)) { assert(false, 'dist/cli.js exists (run npm run build)'); process.exit(1); }
  const fx = makePrProject({ prefix: 'kg-bead-file-' });
  process.env.HOME = fx.env.HOME;
  process.env.KG_SESSIONS_DIR = join(fx.repo.tmp, 'sessions');
  const env = { ...fx.env, KG_SESSIONS_DIR: process.env.KG_SESSIONS_DIR, CLAUDE_CODE_SESSION_ID: 'bead-file-test-session' };
  delete env.CLAUDE_PROJECT_DIR;
  const syncDir = join(fx.kgDir, 'sync');
  const chunksDir = join(syncDir, 'chunks');
  const configPath = join(fx.kgDir, 'config.json');
  const project = { kgDir: fx.kgDir, projectId: 'fixture' };

  /** The path and content of a bead's file, or null. */
  const fileOf = (ref: string): { path: string; f: any } | null => {
    if (!existsSync(chunksDir)) return null;
    for (const name of itemFiles(chunksDir)) {
      const path = join(chunksDir, name);
      try {
        const f = JSON.parse(readFileSync(path, 'utf-8'));
        if (f.issue_ref === ref) return { path, f };
      } catch { /* a file with conflict lines */ }
    }
    return null;
  };

  const d = await startTempDaemon(fx.root);
  const show = async (ref: string): Promise<any> => (await d.rpc('issue_show', { issue_ref: ref }) as any).issue;
  /** What a file holds, in the shape of issue_show. */
  const fields = (f: any) => ({
    content: f.content, status: f.issue_status, priority: f.issue_priority,
    blocked_by: f.blocked_by ?? [], version: f.version, modules: modulesOfTags(f.tags ?? []),
  });
  const shownFields = (i: any) => ({
    content: i.description ? `${i.title}\n\n${i.description}` : i.title, status: i.status, priority: i.priority,
    blocked_by: i.blocked_by ?? [], version: i.version, modules: i.modules ?? [],
  });

  interface Done { answer: Answer; refs: string[]; files: (any | null)[] }
  /** One write; the files of its beads are read in the turn in which the answer arrives. */
  const write = async (method: string, params: Record<string, unknown>, refsOf: (a: Answer) => string[]): Promise<Done> => {
    const answer = await d.rpc(method, params) as Answer;
    const refs = refsOf(answer);
    return { answer, refs, files: refs.map((r) => fileOf(r)?.f ?? null) };
  };

  let serial = 0;
  /** Each way of R-1, in order; `check` judges one write before the next starts. */
  const eachWrite = async (check: (name: string, done: Done) => Promise<void>): Promise<void> => {
    const n = ++serial;
    const create = await write('issue_create', { title: `Task ${n} alpha`, description: `First text ${n}.` }, (a) => [a.issue_ref]);
    const ref = create.refs[0];
    await check('issue_create', create);
    const other = (await d.rpc('issue_create', { title: `Task ${n} beta`, description: `Another text ${n}.` }) as Answer).issue_ref as string;
    const one = () => [ref];
    await check('issue_update of title and description', await write('issue_update', { issue_ref: ref, title: `Task ${n} renamed`, description: `Second text ${n}.` }, one));
    await check('issue_update of status, priority, blocked_by and modules', await write('issue_update', { issue_ref: ref, status: 'in_progress', priority: 'p0', blocked_by: [other], modules: ['M01'] }, one));
    await check('issue_update to closed', await write('issue_update', { issue_ref: ref, status: 'closed', packet_lint_passed: true, packet_id: 'p1' }, one));
    await check('issue_close', await write('issue_close', { issue_ref: other, packet_lint_passed: true, packet_id: 'p1' }, () => [other]));

    const epic = (await d.rpc('issue_create', { title: `Task ${n} epic`, description: `An epic ${n}.` }) as Answer).issue_ref as string;
    const relate = await write('issue_relate', { issue_ref: epic, other_ref: ref, relation: 'related', by: 'agent:test' }, (a) => [a.stored_on]);
    const linked = relate.files[0]?.bead_links ?? [];
    if (n === 1) assert(linked.length === 1, 'R-1: issue_relate: the file holds the link', JSON.stringify(linked)); // round 2 cannot write
    await check('issue_relate', relate);

    const stepRefs = (a: Answer): string[] => [...a.created, ...a.updated, ...(a.epic_blocked_by_changed ? [epic] : [])];
    const steps = [{ tid: 'T-1.1', text: `write the code ${n}`, phase: 1, done: false }, { tid: 'T-1.2', text: `write the docs ${n}`, phase: 1, done: false }];
    await check('issue_steps_sync that creates steps', await write('issue_steps_sync', { epic_ref: epic, packet_id: `pk${n}`, steps }, stepRefs));
    const changed = [{ ...steps[0], text: `write the new code ${n}` }, { ...steps[1], done: true }];
    await check('issue_steps_sync that changes steps', await write('issue_steps_sync', { epic_ref: epic, packet_id: `pk${n}`, steps: changed }, stepRefs));
    const same = await d.rpc('issue_steps_sync', { epic_ref: epic, packet_id: `pk${n}`, steps: changed }) as Answer;
    assert(same.changed_ids.length === 0 && same.sync_behind === undefined, `E-3: issue_steps_sync that changes nothing has no sync_behind (${n})`, JSON.stringify(same));

    await check('decision_record with open_bead', await write('decision_record', {
      content: `Decision ${n}: invoices are exported in one file per month because the accountant reads them by month.`,
      summary: `Export per month ${n}`, domain: 'export', keywords: ['export', `month${n}`], importance: 'medium',
      open_bead: { title: `Task ${n} opened by a decision`, description: `Opened ${n}.` },
    }, (a) => [a.opened_bead]));
  };

  const holdsTheChange = async (name: string, done: Done): Promise<void> => {
    assert(done.refs.length > 0, `R-1: ${name}: the answer names its beads`, JSON.stringify(done.answer));
    for (let i = 0; i < done.refs.length; i++) {
      const file = done.files[i];
      const now = shownFields(await show(done.refs[i]));
      const held = file ? fields(file) : null;
      assert(JSON.stringify(held) === JSON.stringify(now), `R-1: ${name}: the file holds the change (${done.refs[i]})`, `file ${JSON.stringify(held)} | issue_show ${JSON.stringify(now)}`);
    }
    assert(done.answer.sync_behind === undefined, `R-5: ${name}: no sync_behind in a normal write`, JSON.stringify(done.answer.sync_behind));
  };
  const saysBehind = async (name: string, done: Done): Promise<void> => {
    assert(done.answer.sync_behind === LINE, `R-4: ${name}: the answer has sync_behind with the line`, JSON.stringify(done.answer));
  };

  const runKg = (cwd: string, args: string[]): Promise<Run> => new Promise((resolve) => {
    const child = spawn(process.execPath, [DIST_CLI, 'change', 'bead', 'write', ...args], { cwd, env });
    let out = ''; let errOut = '';
    child.stdout.on('data', (x) => { out += x; });
    child.stderr.on('data', (x) => { errOut += x; });
    child.on('close', (status) => resolve({ status, out, errOut }));
  });
  const put = (name: string, content: string): string => { const p = join(fx.repo.tmp, name); writeFileSync(p, content); return p; };

  const locked = process.getuid?.() !== 0;
  try {
    console.error('\n📋 R-1: each bead write');
    await eachWrite(holdsTheChange);

    console.error('\n📋 R-2: the daemon stops answering after the answer');
    const r2 = (await d.rpc('issue_create', { title: 'Review me', description: 'The old text.' }) as Answer).issue_ref as string;
    // let the old code write its first text too: without this the old-code run would read no file at all, not the old text
    await d.rpc('issue_show', { issue_ref: r2 });
    for (let i = 0; i < 200 && !fileOf(r2); i++) await new Promise((r) => setTimeout(r, 50));
    const pid = Number(readFileSync(join(fx.kgDir, 'daemon.pid'), 'utf-8').trim());
    await d.rpc('issue_update', { issue_ref: r2, description: 'The new text.' });
    process.kill(pid, 'SIGSTOP');
    try {
      const read = await readBead(project, r2, 'bead-file-test-session');
      assert(read.bead?.via === 'sync' && read.bead.description === 'The new text.', 'R-2: the review reads the new text from the sync folder', JSON.stringify(read.bead));
      assert(readBeadFromSync(fx.kgDir, r2)?.description === 'The new text.', 'R-2: readBeadFromSync returns the new text');
    } finally {
      process.kill(pid, 'SIGCONT');
    }

    console.error('\n📋 R-3: two writes at the same time');
    const a = (await d.rpc('issue_create', { title: 'Parallel one', description: 'Start one.' }) as Answer).issue_ref as string;
    const b = (await d.rpc('issue_create', { title: 'Parallel two', description: 'Start two.' }) as Answer).issue_ref as string;
    const atAnswer = async (ref: string, params: Record<string, unknown>): Promise<{ version: number; file: any }> => {
      const answer = await d.rpc('issue_update', { issue_ref: ref, ...params }) as Answer;
      return { version: answer.version, file: fileOf(ref)?.f ?? null };
    };
    let both = await Promise.all([atAnswer(a, { description: 'One, changed.' }), atAnswer(b, { description: 'Two, changed.' })]);
    assert(both.every((w) => (w.file?.version ?? 0) >= w.version), 'R-3: two beads: each file has the answered version when its write answers', JSON.stringify(both));
    both = await Promise.all([atAnswer(a, { description: 'First of two.' }), atAnswer(a, { description: 'Second of two.' })]);
    assert(both.every((w) => (w.file?.version ?? 0) >= w.version), 'R-3: one bead, no expected_version: the file has at least the answered version', JSON.stringify(both));
    const v = (await show(a)).version as number;
    const race = await Promise.allSettled(['Winner or loser A.', 'Winner or loser B.'].map((description) => atAnswer(a, { description, expected_version: v })));
    const won = race.map((r, i) => ({ r, i })).filter((x) => x.r.status === 'fulfilled');
    const text = ['Winner or loser A.', 'Winner or loser B.'][won[0]?.i ?? 0];
    assert(won.length === 1 && String(fileOf(a)?.f.content).endsWith(text), 'R-3: the same expected_version: one is refused and the file holds the other', JSON.stringify(race));

    console.error('\n📋 E-2: a refused write writes no file');
    // the old code writes on a timer: wait for the last write, so that this part judges the refusals only
    const last = (await show(a)).version as number;
    for (let i = 0; i < 200 && fileOf(a)?.f.version !== last; i++) await new Promise((r) => setTimeout(r, 50));
    const before = readFileSync(fileOf(a)!.path, 'utf-8');
    const names = readdirSync(chunksDir).length;
    const refused = async (params: Record<string, unknown>): Promise<string> => {
      try { await d.rpc('issue_update', params); return ''; } catch (e) { return (e as Error).message; }
    };
    assert(/Version conflict/.test(await refused({ issue_ref: a, description: 'Stale.', expected_version: 1 })), 'E-2: a wrong version gives its error');
    assert(/not found/i.test(await refused({ issue_ref: 'fixtur-nothere', description: 'x' })), 'E-2: an unknown bead gives its error');
    assert(readFileSync(fileOf(a)!.path, 'utf-8') === before && readdirSync(chunksDir).length === names, 'E-2: no file is written');

    console.error('\n📋 R-4 and R-5: the chunks folder is write-protected');
    if (!locked) console.error('  ⏭️  running as root: chmod cannot force a write failure, skipped');
    else {
      const mode = statSync(chunksDir).mode;
      chmodSync(chunksDir, 0o555);
      try {
        await eachWrite(saysBehind);
        const shown = await d.rpc('issue_update', { issue_ref: a, description: 'Saved, not exported.' }) as Answer;
        assert(shown.sync_behind === LINE && (await show(a)).description === 'Saved, not exported.', 'R-4: the change is saved in the database', JSON.stringify(shown));
        let run = await runKg(fx.root, ['--new', '--file', put('n.md', '# Protected new\n\nBody.\n')]);
        assert(run.status === 0 && run.errOut.includes(`info: ${LINE}`) && /created, v1/.test(run.out), 'R-5: --new prints the info line and exits 0', JSON.stringify(run));
        run = await runKg(fx.root, [a, '--file', put('e.md', '# Protected edit\n\nBody.\n'), '--version', String((await show(a)).version)]);
        assert(run.status === 0 && run.errOut.includes(`info: ${LINE}`) && / -> v/.test(run.out), 'R-5: an existing bead: the info line and exit 0', JSON.stringify(run));
      } finally {
        chmodSync(chunksDir, mode);
      }
    }

    console.error('\n📋 R-4: the other causes');
    const c = (await d.rpc('issue_create', { title: 'Held bead', description: 'Held.' }) as Answer).issue_ref as string;
    await d.rpc('issue_update', { issue_ref: c, description: 'Held, written.' });
    for (let i = 0; i < 200 && !fileOf(c); i++) await new Promise((r) => setTimeout(r, 50));
    const cFile = fileOf(c)!;
    const edit = async (description: string): Promise<Answer> => d.rpc('issue_update', { issue_ref: c, description }) as Promise<Answer>;

    const config = readFileSync(configPath, 'utf-8');
    writeFileSync(configPath, JSON.stringify({ ...JSON.parse(config), kg_format: 999 }));
    try {
      const r = await edit('Newer format.');
      assert(r.sync_behind === LINE, 'R-4: a newer kg_format: sync_behind with the line', JSON.stringify(r));
    } finally { writeFileSync(configPath, config); }

    const conflicts = join(syncDir, '.conflicts.json');
    writeFileSync(conflicts, JSON.stringify([{ sync_id: cFile.f.sync_id }]));
    try {
      const r = await edit('Held by a conflict.');
      assert(r.sync_behind === LINE, 'R-4: a bead held in .conflicts.json: sync_behind with the line', JSON.stringify(r));
    } finally { rmSync(conflicts, { force: true }); }

    await edit('Written again.');
    for (let i = 0; i < 200 && !readFileSync(cFile.path, 'utf-8').includes('Written again.'); i++) await new Promise((r) => setTimeout(r, 50));
    const good = readFileSync(cFile.path, 'utf-8');
    writeFileSync(cFile.path, `<<<<<<< HEAD\n${good}=======\n${good}>>>>>>> theirs\n`);
    try {
      const r = await edit('Behind a git conflict.');
      assert(r.sync_behind === LINE, 'R-4: a file with git conflict lines: sync_behind with the line', JSON.stringify(r));
    } finally { writeFileSync(cFile.path, good); }

    const edges = join(syncDir, 'edges');
    await edit('Before the throw.');
    if (existsSync(edges)) renameSync(edges, `${edges}.kept`);
    writeFileSync(edges, 'not a folder\n');
    try {
      const r = await edit('The flush throws.');
      const line = String(r.sync_behind ?? '');
      assert(line.startsWith(`${BEHIND} (`) && /EEXIST|ENOTDIR/.test(line) && line.endsWith(') | fix: remove that cause and write the bead again; kg sync status shows the state'),
        'R-4: the flush throws: the line holds the message', JSON.stringify(r));
      assert((await show(c)).description === 'The flush throws.', 'R-4: and the bead write itself succeeds');
    } finally {
      rmSync(edges, { force: true });
      if (existsSync(`${edges}.kept`)) renameSync(`${edges}.kept`, edges);
    }

    console.error('\n📋 R-6: a linked worktree');
    const tree = join(fx.repo.tmp, 'linked');
    gitc(fx.root, 'worktree', 'add', '-q', '-b', 'linked', tree);
    const run = await runKg(tree, [a, '--file', put('w.md', '# From the worktree\n\nThe worktree text.\n'), '--version', String((await show(a)).version)]);
    assert(run.status === 0 && fileOf(a)?.f.content === 'From the worktree\n\nThe worktree text.', 'R-6: the file in the main checkout holds the new text', JSON.stringify(run));
  } catch (e) {
    assert(false, 'no unexpected error', e instanceof Error ? e.stack : String(e));
  } finally {
    await d.stop();
    fx.cleanup();
  }
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
}
main().catch((e) => { console.error('Fatal error:', e); process.exit(1); });
