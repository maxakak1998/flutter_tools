#!/usr/bin/env npx tsx
/**
 * test-load R-13: scripts/fixtures/detached.sh starts a command in a new session. A shell (its own process group) starts it with a command
 * that sleeps 3 s and then writes a line; the whole group is killed at once; the line is in the log after 4 s. A missing `--` or command exits 2.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'fs';
import { spawn, spawnSync } from 'child_process';
import { tmpdir } from 'os';
import { join } from 'path';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const helper = join(import.meta.dirname, 'fixtures', 'detached.sh');
const dir = mkdtempSync(join(tmpdir(), 'kg-detached-'));
const log = join(dir, 'run.log');
const pause = (ms: number): Promise<void> => new Promise(r => setTimeout(r, ms));
try {
  // the shell is a group leader of its own (detached: true), like the shell of a tool call
  const sh = spawn('bash', ['-c', `bash ${JSON.stringify(helper)} ${JSON.stringify(log)} -- sh -c 'sleep 3; echo finished-after-kill'`], { detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
  let said = '';
  sh.stdout!.on('data', c => { said += c; });
  await new Promise<void>(r => sh.on('close', () => r()));
  assert(/^detached: pid \d+; log /.test(said) && said.includes(log), 'it prints `detached: pid <pid>; log <LOG>` and returns at once', said);
  try { process.kill(-sh.pid!, 'SIGKILL'); } catch { /* the group may already be empty */ }
  await pause(4000);
  assert(existsSync(log) && readFileSync(log, 'utf-8').includes('finished-after-kill'), 'the command survived the kill of the shell group and wrote its line after 4 s', existsSync(log) ? readFileSync(log, 'utf-8') : 'no log');

  for (const [label, args] of [['no arguments', []], ['no `--`', [log, 'echo', 'x']], ['no command', [log, '--']]] as const) {
    const r = spawnSync('bash', [helper, ...args], { encoding: 'utf-8' });
    assert(r.status === 2 && /usage: detached\.sh LOG -- COMMAND/.test(r.stderr), `${label}: exit 2 with a usage line`, `${r.status} ${r.stderr}`);
  }
} finally { rmSync(dir, { recursive: true, force: true }); }
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
