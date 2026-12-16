#!/usr/bin/env npx tsx
/**
 * hook-time EV-5: the test-only clock preload (scripts/fixtures/hook-clock.cjs) and the judge helper (hook-clock.ts).
 *   E-18: the parent's pid and clock, the delay once (a child Node process sees no variable), no variable = no effect,
 *         nothing of the preload under src/ or in dist/.
 *   E-22: each judgeClock failure line, with a 1000 ms kill time.
 * Needs no daemon and no Ollama; `dist/` is only searched when it exists.
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs';
import { spawn, spawnSync } from 'child_process';
import { tmpdir } from 'os';
import { dirname, join, resolve } from 'path';
import { fileURLToPath } from 'url';
import { HOOK_KILL_MS, clockPath, judgeClock, preloadEnv, readClock } from './fixtures/hook-clock.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = mkdtempSync(join(tmpdir(), 'kg-hook-clock-'));
let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

/** Runs `node -e <code>` with `env`; kills it after `killMs`. */
function runNode(code: string, env: NodeJS.ProcessEnv, killMs: number): Promise<{ pid: number; killed: boolean; stdout: string }> {
  return new Promise(done => {
    const c = spawn(process.execPath, ['-e', code], { env, stdio: ['ignore', 'pipe', 'ignore'] });
    let stdout = '';
    let killed = false;
    c.stdout.on('data', x => { stdout += x; });
    const t = setTimeout(() => { killed = true; c.kill('SIGKILL'); }, killMs);
    c.on('close', () => { clearTimeout(t); done({ pid: c.pid!, killed, stdout }); });
  });
}

async function main(): Promise<void> {
  console.error('E-18: the preload');
  const f1 = clockPath(TMP, 'parent');
  const parentCode = `const r=require('child_process').spawnSync(process.execPath,['-e','console.log(JSON.stringify({seen:process.env.KG_TEST_HOOK_CLOCK===undefined&&process.env.KG_TEST_HOOK_DELAY_MS===undefined}))'],{encoding:'utf8'});process.stdout.write(r.stdout)`;
  const p = await runNode(parentCode, preloadEnv(f1, 300), HOOK_KILL_MS);
  const c1 = readClock(f1);
  assert(!!c1 && c1.pid === p.pid, 'the clock file holds the parent pid', JSON.stringify(c1));
  assert(!!c1 && c1.clockMs >= 300, 'clockMs includes the 300 ms start delay', String(c1?.clockMs));
  assert(!!c1 && c1.exitAt > c1.clockMs, 'exitAt is performance.timeOrigin + clockMs');
  assert(p.stdout.includes('"seen":true'), 'a child Node process finds no preload variable');
  assert(judgeClock({ killed: false, clockFile: f1, pid: p.pid }) === null, 'judgeClock accepts the good run');

  const f2 = clockPath(TMP, 'novar');
  const env2 = preloadEnv(f2, 60_000);
  delete env2.KG_TEST_HOOK_CLOCK; // the delay variable alone must do nothing
  const n = await runNode('0', env2, 5000);
  assert(!n.killed && !existsSync(f2), 'with no KG_TEST_HOOK_CLOCK the preload adds no delay and writes nothing');

  const hit = spawnSync('grep', ['-rn', 'hook-clock', join(ROOT, 'src')], { encoding: 'utf-8' });
  assert(hit.status === 1 && hit.stdout === '', 'grep -rn hook-clock src/ finds nothing', hit.stdout);
  const distHas = (d: string): boolean => readdirSync(d).some(e => { const p2 = join(d, e); return e.includes('hook-clock') || (statSync(p2).isDirectory() && distHas(p2)); });
  assert(!existsSync(join(ROOT, 'dist')) || !distHas(join(ROOT, 'dist')), 'dist/ holds no hook-clock file');

  console.error('E-22: judgeClock lines with a 1000 ms kill');
  const f3 = clockPath(TMP, 'hang');
  const h = await runNode('setInterval(()=>{},1000)', preloadEnv(f3, 0), 1000);
  assert(h.killed && judgeClock({ killed: h.killed, clockFile: f3, pid: h.pid, killMs: 1000 }) === 'killed after 1000 ms', 'a hung child is killed and judged "killed after 1000 ms"');
  assert(!existsSync(f3) && judgeClock({ killed: false, clockFile: f3, pid: h.pid }) === 'no clock file', 'a killed child leaves no clock file: "no clock file"');
  const other = judgeClock({ killed: false, clockFile: f1, pid: p.pid + 1 });
  assert(other === `clock written by pid ${p.pid}, not the hook's ${p.pid + 1}`, 'another pid gives its line', String(other));
  const bad = join(TMP, 'bad.json');
  writeFileSync(bad, JSON.stringify({ pid: p.pid, clockMs: 5 }));
  assert(judgeClock({ killed: false, clockFile: bad, pid: p.pid }) === 'clock file without a numeric clockMs or exitAt', 'a clock without exitAt gives its line');
  assert(judgeClock({ killed: false, clockFile: f1, pid: p.pid, receivedAt: undefined }) === 'the daemon never received the call', 'U5c with no receivedAt: "the daemon never received the call"');
  assert(judgeClock({ killed: false, clockFile: f1, pid: p.pid, receivedAt: 1 }) === null, 'U5c with a receivedAt and a good clock: null');
  assert(HOOK_KILL_MS === 20_000 && readFileSync(f1, 'utf-8').length > 0, 'HOOK_KILL_MS is 20000');
}

main().then(() => {
  rmSync(TMP, { recursive: true, force: true });
  console.error(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}, e => { console.error(e); process.exit(1); });
