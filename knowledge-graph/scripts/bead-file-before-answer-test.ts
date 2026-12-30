#!/usr/bin/env npx tsx
/**
 * A bead write answers after the bead's file is written (bead knowle-qmww4fj). Needs `npm run build`. A scratch project, a temp
 * daemon from dist/ with the fake Ollama. The file is read in the same turn in which the answer arrives, before any other call.
 *   R-1 each bead write: the file holds the change          R-4 the file cannot be written: the answer says so
 *   R-2 a stopped daemon after the answer: a review reads it  R-5 `kg change bead write` prints that line
 *   R-3 two writes at the same time                          R-6 the same command in a linked worktree
 * The part `queue` (R-4; `... bead-file-before-answer-test.ts queue` runs it alone): a flush that throws loses no work.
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
import { createStorage } from '../src/storage/interface.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const DIST_CLI = join(new URL('..', import.meta.url).pathname, 'dist', 'cli.js');
const BEHIND = "the change is saved, but the bead's file in the sync folder is not up to date, so a review may read the older text";
const LINE = `${BEHIND} | fix: kg sync status names the cause`;
/** The form after an error of the write: the message of that error. */
const hasError = (line: unknown, message: RegExp): boolean => String(line).startsWith(`${BEHIND} (`) && message.test(String(line))
  && String(line).endsWith(') | fix: remove that cause; the next KG write then writes the file');

type Answer = Record<string, any>;
interface Run { status: number | null; out: string; errOut: string }

async function writes(): Promise<void> {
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

    const stepRefs = (a: Answer): string[] => [...a.created, ...a.updated, ...a.dropped, ...(a.epic_blocked_by_changed ? [epic] : [])];
    const steps = [{ tid: 'T-1.1', text: `write the code ${n}`, phase: 1, done: false }, { tid: 'T-1.2', text: `write the docs ${n}`, phase: 1, done: false }];
    await check('issue_steps_sync that creates steps', await write('issue_steps_sync', { epic_ref: epic, packet_id: `pk${n}`, steps }, stepRefs));
    const changed = [{ ...steps[0], text: `write the new code ${n}` }, { ...steps[1], done: true }];
    await check('issue_steps_sync that changes steps', await write('issue_steps_sync', { epic_ref: epic, packet_id: `pk${n}`, steps: changed }, stepRefs));
    const same = await d.rpc('issue_steps_sync', { epic_ref: epic, packet_id: `pk${n}`, steps: changed }) as Answer;
    assert(same.changed_ids.length === 0 && same.sync_behind === undefined, `E-3: issue_steps_sync that changes nothing has no sync_behind (${n})`, JSON.stringify(same));

    await check('issue_steps_sync that drops a step', await write('issue_steps_sync', { epic_ref: epic, packet_id: `pk${n}`, steps: [changed[0]] }, stepRefs));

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
    assert(hasError(done.answer.sync_behind, /EACCES/), `R-4: ${name}: the answer has sync_behind with the message of the error`, JSON.stringify(done.answer));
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
        assert(hasError(shown.sync_behind, /EACCES/) && (await show(a)).description === 'Saved, not exported.', 'R-4: the change is saved in the database', JSON.stringify(shown));
        let run = await runKg(fx.root, ['--new', '--file', put('n.md', '# Protected new\n\nBody.\n')]);
        assert(run.status === 0 && run.errOut.includes(`info: ${BEHIND} (`) && /EACCES/.test(run.errOut) && /created, v1/.test(run.out), 'R-5: --new prints the info line and exits 0', JSON.stringify(run));
        run = await runKg(fx.root, [a, '--file', put('e.md', '# Protected edit\n\nBody.\n'), '--version', String((await show(a)).version)]);
        assert(run.status === 0 && run.errOut.includes(`info: ${BEHIND} (`) && /EACCES/.test(run.errOut) && / -> v/.test(run.out), 'R-5: an existing bead: the info line and exit 0', JSON.stringify(run));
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
      assert(line.startsWith(`${BEHIND} (`) && /EEXIST|ENOTDIR/.test(line) && line.endsWith(') | fix: remove that cause; the next KG write then writes the file'),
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
    assert(!run.errOut.includes(BEHIND), 'R-5: a normal command run prints no info line', run.errOut);
  } catch (e) {
    assert(false, 'no unexpected error', e instanceof Error ? e.stack : String(e));
  } finally {
    await d.stop();
    fx.cleanup();
  }
}

/** R-4: what a throwing flush had taken out of the queues is written later. */
async function queue(): Promise<void> {
  console.error('\n📋 R-4 (queue): a flush that throws loses no work');
  const fx = makePrProject({ prefix: 'kg-bead-queue-' });
  process.env.HOME = fx.env.HOME;
  process.env.KG_SESSIONS_DIR = join(fx.repo.tmp, 'sessions');
  const env = { ...fx.env, KG_SESSIONS_DIR: process.env.KG_SESSIONS_DIR, CLAUDE_CODE_SESSION_ID: 'bead-queue-test-session' };
  delete env.CLAUDE_PROJECT_DIR;
  const syncDir = join(fx.kgDir, 'sync');
  const chunksDir = join(syncDir, 'chunks');
  const edgesDir = join(syncDir, 'edges');
  const logFile = join(fx.kgDir, 'logs', 'daemon.log');
  const control: { failOn?: string } = {};
  // every daemon of this part loads the fixture; it does nothing while the flag file is missing
  const failFlag = join(fx.repo.tmp, 'fail-after-write');
  process.env.KG_TEST_FAIL_AFTER_WRITE = failFlag;
  const nodeOptions = process.env.NODE_OPTIONS;
  process.env.NODE_OPTIONS = `${nodeOptions ?? ''} --import ${new URL('./fixtures/fail-after-write.mjs', import.meta.url).href}`.trim();
  let d = await startTempDaemon(fx.root, control);

  const rpc = async (method: string, params: Record<string, unknown>): Promise<Answer> => await d.rpc(method, params) as Answer;
  const json = (path: string): any => { try { return JSON.parse(readFileSync(path, 'utf-8')); } catch { return null; } };
  const chunkFiles = (): any[] => existsSync(chunksDir) ? itemFiles(chunksDir).map((n) => json(join(chunksDir, n))).filter(Boolean) : [];
  const beadOf = (ref: string): any => chunkFiles().find((f) => f.issue_ref === ref);
  const noteOf = (summary: string): any => chunkFiles().find((f) => f.summary === summary);
  const linked = (a: any, b: any): boolean => existsSync(edgesDir) && statSync(edgesDir).isDirectory()
    && itemFiles(edgesDir).map((n) => json(join(edgesDir, n))).some((e) => e?.from_sync_id === a?.sync_id && e?.to_sync_id === b?.sync_id);
  /** Waits for the timer's flush; the call after it waits for the daemon's lock, so for the whole flush. */
  const until = async (ready: () => boolean): Promise<void> => {
    for (let i = 0; i < 200 && !ready(); i++) await new Promise((r) => setTimeout(r, 50));
    await rpc('issue_list', {});
  };
  const store = async (summary: string, content: string): Promise<string> => {
    const r = await rpc('knowledge_store', { content, metadata: { summary, domain: 'export', category: 'rule', importance: 'medium', keywords: summary.toLowerCase().split(' '), source: 'human:test', layer: 'core-domain' } });
    assert(!r.duplicate_of, `setup: the note "${summary}" is new`, JSON.stringify(r));
    return r.id as string;
  };
  /** The next KG write after the cause is gone, and the wait for its flush. */
  const nextWrite = async (summary: string, content: string): Promise<void> => {
    await store(summary, content);
    await until(() => !!noteOf(summary));
  };
  const breakEdges = (): void => { if (existsSync(edgesDir)) renameSync(edgesDir, `${edgesDir}.kept`); writeFileSync(edgesDir, 'not a folder\n'); };
  const fixEdges = (): void => { rmSync(edgesDir, { force: true }); if (existsSync(`${edgesDir}.kept`)) renameSync(`${edgesDir}.kept`, edgesDir); };
  const thrown = (): number => existsSync(logFile) ? readFileSync(logFile, 'utf-8').split('AutoExporter: flush error').length - 1 : 0;
  const steps = (text: string) => [{ tid: 'T-1.1', text, phase: 1, done: false }];

  try {
    const gone = await store('Gone note', 'Refunds are paid back to the card that was charged, never in cash at the counter.');
    const from = await store('Linked from', 'Parcels over thirty kilos need two couriers because of the lifting law.');
    const to = await store('Linked to', 'A guest account is removed after ninety quiet days to limit stored personal data.');
    const epic = (await rpc('issue_create', { title: 'Queue epic', description: 'Epic text.' })).issue_ref as string;
    const shot = (await rpc('issue_create', { title: 'Picture holder', description: 'Holds a picture.' })).issue_ref as string;
    await until(() => !!noteOf('Linked to'));
    const goneFile = join(chunksDir, `${noteOf('Gone note').sync_id}.json`);
    const png = join(fx.repo.tmp, 'dot.png');
    writeFileSync(png, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'));

    let sha = '';
    let step = '';
    breakEdges();
    try {
      await store('Waiting note', 'Invoices are exported per month because the accountant reads them per month.');
      await rpc('knowledge_delete', { id: gone, reason: 'test' });
      await rpc('knowledge_link', { source_id: from, target_id: to, relation: 'relates_to' });
      sha = (await rpc('attachment_add', { source: png, issue_ref: shot })).sha256 as string;
      const r = await rpc('issue_steps_sync', { epic_ref: epic, packet_id: 'q1', steps: steps('write the code') });
      step = r.created[0];
      assert(!!r.sync_behind, 'R-4: issue_steps_sync with a throwing flush says so', JSON.stringify(r));
    } finally { fixEdges(); }
    await nextWrite('Next one', 'Opening hours follow the time zone of the shop, not the one of the buyer.');
    assert(!!beadOf(step), 'R-4: after the next write the file of the step is there', step);
    assert(!!beadOf(epic)?.blocked_by?.includes(step), 'R-4: after the next write the Epic file holds its blocked_by', JSON.stringify(beadOf(epic)?.blocked_by));
    assert(!!noteOf('Waiting note'), 'R-4: after the next write the file of the note stored before is there');
    assert(!existsSync(goneFile), 'R-4: the removal that waited is done');
    assert(existsSync(join(syncDir, 'attachments', `${sha}.json`)), 'R-4: the picture record that waited is written');
    assert(linked(noteOf('Linked from'), noteOf('Linked to')), 'R-4: the link that waited is written');

    const before = thrown();
    breakEdges();
    try {
      await store('Timer note', 'A voucher cannot be combined with staff discount since finance books both as cost.');
      for (let i = 0; i < 200 && thrown() === before; i++) await new Promise((r) => setTimeout(r, 50));
      assert(thrown() > before, "R-4: the timer's flush threw");
    } finally { fixEdges(); }
    await nextWrite('After timer', 'Night deliveries are billed with a surcharge agreed in the union contract.');
    assert(!!noteOf('Timer note'), "R-4: what the timer's flush had taken out is written");

    console.error('\n📋 R-4 (queue): the next write comes through the dashboard route');
    let dashStep = '';
    breakEdges();
    try {
      dashStep = (await rpc('issue_steps_sync', { epic_ref: epic, packet_id: 'q5', steps: steps('write by the dashboard') })).created[0];
    } finally { fixEdges(); }
    const posted = await fetch(`${d.url}/api/trigger/store`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: 'Parcel lockers are emptied at night so that the morning delivery finds them free.', metadata: { summary: 'Lockers at night', domain: 'export', category: 'rule', importance: 'medium', keywords: ['locker'], source: 'human:test', layer: 'core-domain' } }) });
    assert(posted.ok, 'setup: the dashboard route stored a note', `${posted.status}`);
    await until(() => !!beadOf(dashStep));
    assert(!!beadOf(dashStep), 'R-4: a store through the dashboard route writes the left-out files', dashStep);

    console.error('\n📋 R-4 (queue): the record of a picture cannot be removed');
    if (process.getuid?.() === 0) console.error('  ⏭️  running as root: chmod cannot force a write failure, skipped');
    else {
      const holder = await store('Picture note', 'A photo of the damaged box is attached before the claim is sent to the carrier.');
      const other = join(fx.repo.tmp, 'other.png');
      writeFileSync(other, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWmMIQAAAABJRU5ErkJggg==', 'base64'));
      const picture = (await rpc('attachment_add', { source: other, chunk_id: holder })).sha256 as string;
      const attachDir = join(syncDir, 'attachments');
      const record = join(attachDir, `${picture}.json`);
      await until(() => existsSync(record));
      const mode = statSync(attachDir).mode;
      chmodSync(attachDir, 0o555);
      try {
        await rpc('knowledge_delete', { id: holder, reason: 'test' });
        await rpc('issue_update', { issue_ref: epic, description: 'Flushes the removal.' }); // a bead write flushes before it answers
      } finally { chmodSync(attachDir, mode); }
      assert(existsSync(record), 'setup: the record is still there');
      await nextWrite('After picture', 'A refund over five hundred needs the second signature of a shift lead.');
      assert(!existsSync(record), 'R-4: a picture record whose removal failed is removed by the next write', record);
    }

    console.error('\n📋 R-4 (queue): the next write stores a lesson, which has no file of its own');
    let lifeStep = '';
    breakEdges();
    try {
      lifeStep = (await rpc('issue_steps_sync', { epic_ref: epic, packet_id: 'q3', steps: steps('write the notes') })).created[0];
    } finally { fixEdges(); }
    await rpc('life_store', { content: 'A test that waits on a timer must wait for the file, not for a fixed time.', metadata: { summary: 'Wait for the file', domain: 'testing', category: 'insight', keywords: ['test', 'timer'], importance: 'low', tags: ['life:gotcha'], source: 'agent:test' } });
    await until(() => !!beadOf(lifeStep));
    assert(!!beadOf(lifeStep), 'R-4: life_store as the next write writes the left-out files', lifeStep);

    console.error('\n📋 R-4 (queue): one file of the flush cannot be removed or written');
    if (process.getuid?.() === 0) console.error('  ⏭️  running as root: chmod cannot force a write failure, skipped');
    else {
      const doomed = await store('Doomed note', 'A rented bike must be returned to the same station before midnight.');
      const left = await store('Edge left', 'Loyalty points expire at the end of the second year after they are earned.');
      const right = await store('Edge right', 'A deposit is kept until the damage report has been checked by a person.');
      await until(() => !!noteOf('Edge right'));
      const doomedFile = join(chunksDir, `${noteOf('Doomed note').sync_id}.json`);
      const failedLog = (what: string): number => readFileSync(logFile, 'utf-8').split(what).length - 1;
      for (const [dir, what, act] of [
        [chunksDir, 'failed to remove sync file', () => rpc('knowledge_delete', { id: doomed, reason: 'test' })],
        [edgesDir, 'edge refresh failed', () => rpc('knowledge_link', { source_id: left, target_id: right, relation: 'relates_to' })],
      ] as const) {
        const mode = statSync(dir).mode;
        const seen = failedLog(what);
        chmodSync(dir, 0o555);
        try {
          await act();
          for (let i = 0; i < 200 && failedLog(what) === seen; i++) await new Promise((r) => setTimeout(r, 50));
          assert(failedLog(what) > seen, `setup: ${what}`);
        } finally { chmodSync(dir, mode); }
      }
      await nextWrite('After caught', 'Staff discounts are booked on the cost centre of the person who buys.');
      assert(!existsSync(doomedFile), 'R-4: a removal that failed is done by the next write');
      assert(linked(noteOf('Edge left'), noteOf('Edge right')), 'R-4: an edge file that could not be written is written by the next write');
    }

    console.error('\n📋 R-1: a bead write that fails after it saved its bead');
    control.failOn = 'EMBEDFAILS';
    let message = '';
    try {
      await rpc('decision_record', { content: 'EMBEDFAILS: reports are sent on Mondays because the board meets on Tuesdays.', summary: 'Reports on Monday', domain: 'export', keywords: ['report', 'monday'], importance: 'medium', open_bead: { title: 'Opened then failed', description: 'Kept.' } });
    } catch (e) { message = (e as Error).message; }
    delete control.failOn;
    const kept = /the bead (\S+) was created/.exec(message)?.[1] ?? '';
    assert(!!kept && !!beadOf(kept), 'R-1: the bead kept after a failed decision_record has its file when the call answers', message);

    if (process.getuid?.() !== 0) {
      const mode = statSync(chunksDir).mode;
      chmodSync(chunksDir, 0o555);
      control.failOn = 'EMBEDFAILS';
      let protectedMessage = '';
      try {
        await rpc('decision_record', { content: 'EMBEDFAILS: invoices are printed on Fridays because the courier collects them then.', summary: 'Invoices on Friday', domain: 'export', keywords: ['invoice', 'friday'], importance: 'medium', open_bead: { title: 'Opened while protected', description: 'Kept as well.' } });
      } catch (e) { protectedMessage = (e as Error).message; } finally { delete control.failOn; chmodSync(chunksDir, mode); }
      assert(hasError(protectedMessage.split('; ').slice(1).join('; '), /EACCES/), 'R-4: a failed decision_record whose bead file cannot be written says so at the end', protectedMessage);

      const known = (await rpc('issue_create', { title: 'Known work', description: 'Already there.' })).issue_ref as string;
      chmodSync(chunksDir, 0o555);
      writeFileSync(failFlag, 'link');
      let linkMessage = '';
      try {
        await rpc('decision_record', { content: 'Returned goods are checked in the shop before the refund is paid out.', summary: 'Check before refund', domain: 'export', keywords: ['refund', 'check'], importance: 'medium', work: [known], open_bead: { title: 'Opened before the link', description: 'Linked.' } });
      } catch (e) { linkMessage = (e as Error).message; } finally { rmSync(failFlag, { force: true }); chmodSync(chunksDir, mode); }
      assert(/injected: the read after the first link/.test(linkMessage) && hasError(linkMessage.split('; ').slice(1).join('; '), /EACCES/), 'R-4: a decision_record that fails while it links says that the bead file is behind', linkMessage);
    }

    const failing = async (method: string, params: Record<string, unknown>): Promise<string> => {
      writeFileSync(failFlag, '');
      try { await rpc(method, params); return ''; } catch (e) { return (e as Error).message; } finally { rmSync(failFlag, { force: true }); }
    };
    const halfCreate = await failing('issue_create', { title: 'Saved then failed', description: 'Kept too.', modules: ['M01'] });
    assert(/injected/.test(halfCreate) && chunkFiles().some((f) => String(f.content).startsWith('Saved then failed')), 'R-1: a bead saved by an issue_create that then fails has its file when the call answers', halfCreate);
    const halfSteps = await failing('issue_steps_sync', { epic_ref: epic, packet_id: 'q4', steps: steps('write the half') });
    assert(/injected/.test(halfSteps) && !!beadOf(`${epic}/q4/T-1.1`), 'R-1: the step saved by an issue_steps_sync that then fails has its file when the call answers', halfSteps);

    console.error('\n📋 R-4 (queue): a normal stop with the cause still there');
    const stopFrom = await store('Stop from', 'Gift wrapping is free above the loyalty level that the yearly spend gives.');
    const stopTo = await store('Stop to', 'A courier may leave a parcel at the neighbour only with a written permission.');
    await until(() => !!noteOf('Stop to'));
    let stopStep = '';
    breakEdges();
    try {
      stopStep = (await rpc('issue_steps_sync', { epic_ref: epic, packet_id: 'q2', steps: steps('write the docs') })).created[0];
      await store('Stop note', 'Prices shown to business buyers leave out tax because they reclaim it themselves.');
      await rpc('knowledge_link', { source_id: stopFrom, target_id: stopTo, relation: 'relates_to' });
      await d.stop();
    } finally { fixEdges(); }
    d = await startTempDaemon(fx.root, control);
    await until(() => !!noteOf('Stop note') && !!beadOf(stopStep));
    assert(!!beadOf(stopStep) && !!beadOf(epic)?.blocked_by?.includes(stopStep), 'R-4: after a restart the step file and the Epic blocked_by are written', JSON.stringify(beadOf(epic)?.blocked_by));
    assert(!!noteOf('Stop note'), "R-4: after a restart the note's file is written");
    assert(!linked(noteOf('Stop from'), noteOf('Stop to')), 'R-4: after a restart the edge file is not written by itself');
    await rpc('knowledge_link', { source_id: stopTo, target_id: stopFrom, relation: 'depends_on' });
    await until(() => linked(noteOf('Stop from'), noteOf('Stop to')));
    assert(linked(noteOf('Stop from'), noteOf('Stop to')), 'R-4: after a restart the next edge refresh writes the left-out edge file');
    for (const name of itemFiles(edgesDir)) rmSync(join(edgesDir, name));
    const resync = await new Promise<number | null>((resolve) => spawn(process.execPath, [DIST_CLI, 'sync', 'export'], { cwd: fx.root, env, stdio: 'ignore' }).on('close', resolve));
    assert(resync === 0 && linked(noteOf('Stop from'), noteOf('Stop to')), 'R-4: kg sync export writes the edge file', `exit ${resync}`);

    console.error('\n📋 R-4 (queue): a normal stop with the whole sync folder write-protected');
    if (process.getuid?.() === 0) console.error('  ⏭️  running as root: chmod cannot force a write failure, skipped');
    else {
      const modes = [syncDir, chunksDir].map((p) => ({ p, mode: statSync(p).mode }));
      modes.forEach((m) => chmodSync(m.p, 0o555));
      try {
        const running = await rpc('issue_update', { issue_ref: epic, description: 'Text while the folder was protected.' });
        assert(hasError(running.sync_behind, /EACCES/), 'R-4: the whole sync folder write-protected: the line holds the message', JSON.stringify(running.sync_behind));
        await d.stop();
      } finally { modes.forEach((m) => chmodSync(m.p, m.mode)); }
      d = await startTempDaemon(fx.root, control);
      const code = await new Promise<number | null>((resolve) => spawn(process.execPath, [DIST_CLI, 'sync', 'export'], { cwd: fx.root, env, stdio: 'ignore' }).on('close', resolve));
      assert(code === 0 && String(beadOf(epic)?.content).endsWith('Text while the folder was protected.'), 'R-4: kg sync export writes the bead file after a protected stop', `exit ${code}, ${beadOf(epic)?.content}`);
    }

    console.error('\n📋 R-4 (queue): SIGKILL, then kg sync export');
    breakEdges();
    try {
      await rpc('issue_update', { issue_ref: epic, description: 'Text before the kill.' });
      process.kill(Number(readFileSync(join(fx.kgDir, 'daemon.pid'), 'utf-8').trim()), 'SIGKILL');
      await d.stop();
    } finally { fixEdges(); }
    d = await startTempDaemon(fx.root, control);
    const exported = await new Promise<number | null>((resolve) => spawn(process.execPath, [DIST_CLI, 'sync', 'export'], { cwd: fx.root, env, stdio: 'ignore' }).on('close', resolve));
    assert(exported === 0 && String(beadOf(epic)?.content).endsWith('Text before the kill.'), 'R-4: kg sync export writes the file with the new text', `exit ${exported}, ${beadOf(epic)?.content}`);

    console.error('\n📋 R-4 (queue): a new bead left out, SIGKILL, and another file changed before the next start');
    let fresh = '';
    breakEdges();
    try {
      fresh = (await rpc('issue_create', { title: 'New and left out', description: 'Never had a file.' })).issue_ref as string;
      process.kill(Number(readFileSync(join(fx.kgDir, 'daemon.pid'), 'utf-8').trim()), 'SIGKILL');
      await d.stop();
    } finally { fixEdges(); }
    assert(!beadOf(fresh), 'setup: the new bead has no file', JSON.stringify(beadOf(fresh)));
    // what a `git pull` brings: a changed file of another item
    const pulled = noteOf('Linked from');
    writeFileSync(join(chunksDir, `${pulled.sync_id}.json`), JSON.stringify({ ...pulled, content: `${pulled.content} Changed by a teammate.`, version: pulled.version + 1, updated_at: new Date().toISOString() }, null, 2) + '\n');
    d = await startTempDaemon(fx.root, control);
    const inDb = (await rpc('issue_show', { issue_ref: fresh })).issue;
    const held = json(join(syncDir, '.conflicts.json')) as Array<{ sync_id: string }> | null;
    const id = (held ?? []).map((c) => c.sync_id).find((x) => !existsSync(join(chunksDir, `${x}.json`)));
    assert(!!inDb && !!id && !beadOf(fresh), 'R-4: the new bead is in the database and in .conflicts.json, with no file', `${JSON.stringify(held)} ${inDb?.title}`);
    const resolved = await new Promise<number | null>((resolve) => spawn(process.execPath, [DIST_CLI, 'sync', 'resolve', String(id), 'keep-local'], { cwd: fx.root, env, stdio: 'ignore' }).on('close', resolve));
    assert(resolved === 0 && !!beadOf(fresh), 'R-4: kg sync resolve keep-local writes its file', `exit ${resolved}`);

    console.error('\n📋 R-4 (queue): the folder is writable again');
    if (process.getuid?.() === 0) console.error('  ⏭️  running as root: chmod cannot force a write failure, skipped');
    else {
      const mode = statSync(chunksDir).mode;
      chmodSync(chunksDir, 0o555);
      try { await rpc('issue_update', { issue_ref: epic, description: 'Left out once.' }); } finally { chmodSync(chunksDir, mode); }
      await nextWrite('Writable again', 'Gift cards expire after three years, the shortest term the consumer law allows.');
      assert(String(beadOf(epic)?.content).endsWith('Left out once.'), 'R-4: the next write writes the left-out bead file', String(beadOf(epic)?.content));
    }

    console.error('\n📋 R-4 (queue): a bead whose text in the database is empty');
    const blank = await rpc('issue_create', { title: 'Blank me', description: 'Has a text.' });
    await d.stop();
    const st = await createStorage('kuzu', join(fx.kgDir, 'data', 'knowledge'));
    await st.initialize();
    await st.updateChunk(blank.id as string, { content: '' });
    await st.close();
    d = await startTempDaemon(fx.root, control);
    const r = await rpc('issue_update', { issue_ref: blank.issue_ref, status: 'in_progress' });
    assert(r.sync_behind === `${BEHIND} (the bead's text in the database is empty) | fix: write its title and description again`, 'R-4: an empty text in the database has its own line', JSON.stringify(r));
  } catch (e) {
    assert(false, 'no unexpected error', e instanceof Error ? e.stack : String(e));
  } finally {
    await d.stop();
    fx.cleanup();
    delete process.env.KG_TEST_FAIL_AFTER_WRITE;
    if (nodeOptions === undefined) delete process.env.NODE_OPTIONS; else process.env.NODE_OPTIONS = nodeOptions;
  }
}

async function main(): Promise<void> {
  if (!existsSync(DIST_CLI)) { assert(false, 'dist/cli.js exists (run npm run build)'); process.exit(1); }
  if (process.argv[2] !== 'queue') await writes();
  await queue();
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
}
main().catch((e) => { console.error('Fatal error:', e); process.exit(1); });
