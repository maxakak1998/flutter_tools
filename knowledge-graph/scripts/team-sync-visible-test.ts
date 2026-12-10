#!/usr/bin/env npx tsx
/**
 * The two-machine test of team readiness 8.2, sub-project 3: T-8 (a failed export) and T-9 (no Ollama on B).
 * Same fixture as scripts/team-sync-test.ts (index decision 1). Temp folders, real git, no Ollama.
 * Run one case: npx tsx scripts/team-sync-visible-test.ts T-9
 */
import { chmodSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { spawnSync } from 'child_process';
import { newTop, firstMachine, cloneMachine, chunkInput, beadInput, type Machine } from './fixtures/team-sync.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const only = process.argv[2];
const sorted = (a: string[] = []) => JSON.stringify([...a].sort());

async function run(name: string, fn: (top: string, bare: string, keep: (m: Machine) => Machine) => Promise<void>): Promise<void> {
  if (only && only !== name) return;
  console.error(`\n📋 ${name}`);
  const { top, bare } = newTop(`kg-team-${name}-`);
  const machines: Machine[] = [];
  try { await fn(top, bare, (m) => { machines.push(m); return m; }); }
  catch (e) { console.error(`  💥 ${name}: ${e instanceof Error ? e.stack : e}`); failed++; }
  finally {
    for (const m of machines) { try { await m.close(); } catch { /* ignore */ } }
    rmSync(top, { recursive: true, force: true });
  }
}

/** A and B with chunks `sids` and beads (`sid -> ref`) created on A, pushed, imported by B. */
async function pair(top: string, bare: string, keep: (m: Machine) => Machine, sids: string[], beads: Record<string, string> = {}): Promise<[Machine, Machine]> {
  const A = keep(await firstMachine(top, bare, 'A'));
  await A.write(async () => {
    for (const s of sids) await A.store(chunkInput(s));
    for (const [s, ref] of Object.entries(beads)) await A.store(beadInput(s, ref));
  });
  await A.flush();
  A.commit('seed');
  A.push();
  const B = keep(await cloneMachine(top, bare, 'B'));
  await B.sync();
  return [A, B];
}
async function ship(m: Machine, msg: string): Promise<void> { await m.flush(); m.commit(msg); m.push(); }

/** The prompt hook, installed in its own folder; run with CLAUDE_PROJECT_DIR = a machine's root. */
function installHooks(top: string, home: string): string {
  const hp = join(top, 'hooks');
  mkdirSync(join(hp, '.knowledge-graph'), { recursive: true });
  mkdirSync(home, { recursive: true });
  writeFileSync(join(hp, '.knowledge-graph', 'config.json'), JSON.stringify({ version: 2, project_id: 'hooks', project_name: 'hooks', kg_format: 1 }));
  const r = spawnSync('bash', [join(ROOT, 'scripts', 'setup-hooks.sh')], { cwd: hp, encoding: 'utf-8', env: { ...process.env, HOME: home } });
  if (r.status !== 0) throw new Error(`setup-hooks.sh failed: ${r.stderr}`);
  return hp;
}
function hookContext(projectRoot: string, home: string, hp: string): string {
  const r = spawnSync('bash', [join(hp, '.claude', 'hooks', 'kg-sync-conflict-check.sh')], { cwd: projectRoot, input: '{}', encoding: 'utf-8', env: { ...process.env, HOME: home, CLAUDE_PROJECT_DIR: projectRoot } });
  const out = (r.stdout ?? '').trim();
  if (!out) return '';
  try { return JSON.parse(out).hookSpecificOutput.additionalContext as string; } catch { return out; }
}
function syncStatus(projectRoot: string, home: string): string {
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, KG_SESSIONS_DIR: join(home, 'sessions'), OLLAMA_URL: 'http://127.0.0.1:9' };
  delete env.CLAUDE_PROJECT_DIR;
  const r = spawnSync('npx', ['tsx', join(ROOT, 'src', 'cli.ts'), 'sync', 'status'], { cwd: projectRoot, encoding: 'utf-8', env });
  return `${r.stdout ?? ''}${r.stderr ?? ''}`;
}

async function main(): Promise<void> {
  console.error('🧪 Team sync visible test (two clones, one bare remote)');

  await run('T-8', async (top, bare, keep) => {
    if (process.getuid?.() === 0) { console.error('  ⏭️  running as root: chmod cannot force a write failure, T-8 skipped'); return; }
    const [A, B] = await pair(top, bare, keep, ['o']);
    const home = join(top, 'home');
    const hp = installHooks(top, home);
    const chunks = join(B.syncDir, 'chunks');
    chmodSync(chunks, 0o555);
    try {
      await B.write(() => B.store(chunkInput('n8')));
      await B.flush();
      let st = B.status();
      assert(st?.export_failed?.[0]?.sync_id === 'n8' && st.export_failed[0].attempts === 1, 'T-8: the failed export is listed in export_failed', JSON.stringify(st));
      const ctx = hookContext(B.root, home, hp);
      assert(ctx.includes('KG sync problem: 1 chunk(s) not exported') && ctx.includes('n8'), "T-8: the next prompt's hook output shows it", ctx.slice(0, 600));
      const out = syncStatus(B.root, home);
      assert(out.includes('Not exported: 1 chunk(s)') && out.includes('n8'), 'T-8: kg sync status shows it', out.slice(-800));
      const r = await B.importNow();   // claim 4: a pull cannot write into the read-only folder; this is what kg sync import runs
      assert(!!(await B.find('n8')) && r.deleted_chunks === 0, 'T-8: the chunk survives the import', JSON.stringify(r));
      st = B.status();
      assert((st?.export_failed?.[0]?.attempts ?? 0) >= 2, "T-8: the import's flush retried it and it is still listed", JSON.stringify(st));
    } finally { chmodSync(chunks, 0o755); }
    await B.flush();
    assert(B.fileOf('n8')?.summary === 'summary n8', 'T-8: written after the fix');
    assert(B.status() === null, 'T-8: the status file is gone', JSON.stringify(B.status()));
    assert(hookContext(B.root, home, hp) === '', 'T-8: the hook is silent again');
    await ship(B, 'B stores n8');
    A.pull();
    await A.sync();
    assert(!!(await A.find('n8')), 'T-8: A gets n8 once B pushes');
  });

  await run('T-9', async (top, bare, keep) => {
    const [A, B] = await pair(top, bare, keep, ['o', 'x', 'p'], { z: 'Z-1' });
    const zero = B.embedder;
    let calls = 0;
    B.embedder = { embed: async () => { calls++; throw new Error('Ollama embed failed: connect ECONNREFUSED 127.0.0.1:11434'); } };
    await A.write(async () => {
      await A.store(chunkInput('n9'));
      await A.link('n9', 'o');
      await A.edit('x', { content: 'x rewritten by A' });
      await A.edit('z', { issue_status: 'in_progress' });
    });
    await ship(A, 'A: a new chunk n9 linked to o, an edited text x, a status change z');
    const edgeFiles = () => existsSync(join(B.syncDir, 'edges')) ? readdirSync(join(B.syncDir, 'edges')).sort() : [];
    B.pull();
    const pulledEdges = edgeFiles();   // holds A's edge file n9 -> o
    const r = await B.sync();
    assert((await B.byS('z')).issue_status === 'in_progress', 'T-9: B imports the status change (no embedding needed)');
    assert((await B.find('n9')) === null && (await B.byS('x')).content === 'content of x', 'T-9: the new chunk and the edited text are not imported');
    assert(sorted(r?.deferred) === sorted(['n9', 'x']) && sorted((B.status()?.import_deferred ?? []).map((d: any) => d.sync_id)) === sorted(['n9', 'x']), 'T-9: both are in import_deferred', JSON.stringify(B.status()));
    assert(calls === 1, 'T-9: one embedding attempt for the whole import', `calls=${calls}`);
    assert(B.rawFile('x') === A.rawFile('x') && B.rawFile('n9') === A.rawFile('n9'), "T-9: B's files are A's (not deleted)");

    // Not exported while deferred: a queued export of x and an edge refresh write nothing over the pulled files.
    const xId = (await B.byS('x')).id;
    B.exporter.queueChunkExport(xId);
    await B.write(() => B.link('o', 'p'));
    await B.flush();
    assert(B.rawFile('x') === A.rawFile('x') && B.exporter.pendingChunkIds().includes(xId), 'T-9: x is held, not exported over the pulled file');
    assert(pulledEdges.every((f) => edgeFiles().includes(f)), 'T-9: the edge file to the deferred chunk stays (R6)', JSON.stringify({ pulledEdges, now: edgeFiles() }));
    assert(B.porcelain('.knowledge-graph/sync/chunks').length === 0, "T-9: B's chunk files are unchanged in git", JSON.stringify(B.porcelain('.knowledge-graph/sync/chunks')));

    // Ollama back: nothing before 30 s on the test clock, everything after.
    B.embedder = zero;
    B.clock += 10_000;
    await B.write(async () => undefined);
    assert((await B.find('n9')) === null, 'T-9: no retry within 30 s');
    B.clock += 30_000;
    await B.write(async () => undefined);
    assert(!!(await B.find('n9')) && (await B.byS('x')).content === 'x rewritten by A', 'T-9: the next retry imports both (R8)');
    assert((await B.edges()).includes('depends_on:n9>o'), 'T-9: and the edge n9 -> o', JSON.stringify(await B.edges()));
    await B.flush();
    assert(B.status() === null && B.rawFile('x') === A.rawFile('x') && B.porcelain('.knowledge-graph/sync/chunks').length === 0, 'T-9: status cleared, x not rewritten', JSON.stringify(B.status()));
  });

  await run('T-9b', async (top, bare, keep) => {
    // LOW-2: a local delete of a chunk whose pulled change is deferred must not delete the teammate's file.
    const [A, B] = await pair(top, bare, keep, ['o', 'x']);
    B.embedder = { embed: async () => { throw new Error('Ollama embed failed: connect ECONNREFUSED 127.0.0.1:11434'); } };
    await A.write(async () => { await A.edit('x', { content: 'x rewritten by A' }); });
    await ship(A, 'A: an edited text x');
    B.pull();
    await B.sync();
    assert(sorted((B.status()?.import_deferred ?? []).map((d: any) => d.sync_id)) === sorted(['x']), 'T-9b: x is deferred');
    await B.write(() => B.remove('x'));
    await B.flush();
    assert(B.rawFile('x') === A.rawFile('x') && B.porcelain('.knowledge-graph/sync/chunks').length === 0, "T-9b: the teammate's x.json stays while x is deferred", JSON.stringify(B.porcelain('.knowledge-graph/sync/chunks')));
  });

  console.error(`\n📊 Results: ${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
}
main().catch((e) => { console.error('Fatal error:', e); process.exit(1); });
