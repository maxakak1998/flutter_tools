#!/usr/bin/env npx tsx
/**
 * Step beads and the plan lint (Epic knowle-hx04pu1, E-5): a failing `lint --planning` syncs no step beads and says so;
 * a passing one syncs; a task removed from the plan is named in the sync line after planning, plain and complete lint.
 * Needs a build: a temp daemon runs from dist/. This file never builds (a build deletes dist/ under the other files of a
 * parallel suite run): `npm run build` first, or let a suite runner do it once.
 */
import { existsSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { spawn } from 'child_process';
import { makeGoodPacketCopy, TSX, CLI, type GoodPacket } from './fixtures/pr-fixture.js';
import { startTempDaemon } from './fixtures/pr-daemon.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const REPO = new URL('..', import.meta.url).pathname;
function runCli(args: string[], cwd: string, env: NodeJS.ProcessEnv): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise(resolve => {
    const child = spawn(TSX, [CLI, ...args], { cwd, env });
    let stdout = ''; let stderr = '';
    child.stdout.on('data', x => { stdout += x; });
    child.stderr.on('data', x => { stderr += x; });
    child.on('close', status => resolve({ status, stdout, stderr }));
  });
}

async function main(): Promise<void> {
  if (!existsSync(join(REPO, 'dist', 'cli.js'))) { console.error('dist/cli.js is missing: run npm run build'); process.exit(1); }
  const g: GoodPacket = await makeGoodPacketCopy();
  const d = await startTempDaemon(g.root);
  const env = { ...g.env, CLAUDE_CODE_SESSION_ID: d.sessionId };
  const lintArgs = (mode: string[]) => runCli(['pr', 'lint', ...mode], g.root, env);
  const stepsOf = async (): Promise<Array<{ issue_ref: string; status: string; dropped: boolean }>> =>
    ((await d.rpc('issue_show', { issue_ref: g.beadRef })) as { steps: Array<{ issue_ref: string; status: string; dropped: boolean }> }).steps;
  const outputPath = join(g.dir, 'OUTPUT.md');
  const todoPath = join(g.dir, 'TODO.md');
  const goodOutput = readFileSync(outputPath, 'utf-8');
  const goodTodo = readFileSync(todoPath, 'utf-8');
  const r3 = goodOutput.split('\n').find(l => l.includes('[R-3]'))!;
  const faulty = goodOutput.replace(r3, r3.replace(/\s*\([^)]*\)\s*$/, ''));
  const t22 = goodTodo.split('\n').find(l => l.includes('[T-2.2]'))!;
  const ref = (t: string): string => `${g.beadRef}/${g.id}/${t}`;
  try {
    writeFileSync(outputPath, faulty);
    let r = await lintArgs(['--planning']);
    assert(r.status === 1, 'E-5: a plan with one fault: lint --planning exits 1', `${r.status} ${r.stdout}`);
    assert(r.stderr.includes('info: step beads not synced: the plan fails kg change lint --planning'), 'E-5: it says the steps were not synced because the plan fails', r.stderr);
    assert((await stepsOf()).length === 0, 'E-5: no step bead exists');

    writeFileSync(outputPath, goodOutput);
    r = await lintArgs(['--planning']);
    assert(r.status === 0 && /step beads of \S+: 7 created/.test(r.stderr), 'E-5: the fixed plan syncs: 7 created', `${r.status} ${r.stderr}`);

    writeFileSync(todoPath, goodTodo.replace(`${t22}\n`, ''));
    writeFileSync(outputPath, faulty);
    r = await lintArgs(['--planning']);
    const open = await stepsOf();
    assert(r.status === 1 && open.length === 7 && open.every(s => !s.dropped) && !r.stderr.includes('dropped'), 'E-5: a failing plan with a task removed: the steps are neither closed nor updated', `${r.status} ${JSON.stringify(open)} ${r.stderr}`);

    writeFileSync(outputPath, goodOutput);
    r = await lintArgs(['--planning']);
    assert(r.status === 0 && r.stderr.includes(`1 dropped (T-2.2)`), 'E-5: the passing plan lint names the dropped task: "1 dropped (T-2.2)"', `${r.status} ${r.stderr}`);
    const after = await stepsOf();
    assert(after.find(s => s.issue_ref === ref('T-2.2'))?.dropped === true, 'E-5: the dropped step is closed with the dropped tag');
    r = await lintArgs(['--planning']);
    assert(!r.stderr.includes('dropped'), 'E-5: a task already dropped is not named again', r.stderr);

    // plain and complete lint keep syncing, also when they fail, and name a dropped task
    const t31 = goodTodo.split('\n').find(l => l.includes('[T-3.1]'))!;
    writeFileSync(todoPath, goodTodo.replace(`${t22}\n`, '').replace(`${t31}\n`, ''));
    r = await lintArgs([]);
    assert(r.stderr.includes('1 dropped (T-3.1)'), 'E-5: plain lint still syncs and names a dropped task', `${r.status} ${r.stderr}`);
    const t32 = goodTodo.split('\n').find(l => l.includes('[T-3.2]'))!;
    writeFileSync(todoPath, goodTodo.replace(`${t22}\n`, '').replace(`${t31}\n`, '').replace(`${t32}\n`, ''));
    r = await lintArgs(['--complete']);
    assert(r.stderr.includes('1 dropped (T-3.2)'), 'E-5: complete lint names a dropped task, passing or failing', `${r.status} ${r.stderr}`);
  } finally { await d.stop(); g.cleanup(); }
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
