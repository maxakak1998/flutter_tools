#!/usr/bin/env npx tsx
/**
 * Two windows of one root session save a person record at once (Epic knowle-o8vwrgn). Window A is a child process
 * stopped at a chosen point of its file work (scripts/fixtures/person-writer.ts); window B saves in this process while A
 * waits. Imports only the two public functions, so the same file runs against the code before the fix.
 *   E-1: store full, A stopped before its first write, B saves, A finishes: B's record is still read back.
 *   E-2: store full, A stopped before its first delete, B saves, A finishes: both are read back, 20 record files remain.
 */
import { mkdirSync, mkdtempSync, readdirSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { markerDir } from '../src/consult-push.js';
import { readPersonPrompts, recordPersonPrompt } from '../src/pr/person-prompt.js';
import { spawnWriter } from './fixtures/person-writer.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const T0 = Date.parse('2026-12-17T10:00:00.000Z');

function fullStore(): { tmp: string; env: NodeJS.ProcessEnv } {
  const tmp = mkdtempSync(join(tmpdir(), 'person-race-'));
  mkdirSync(tmp, { recursive: true });
  const env = { TMPDIR: tmp } as NodeJS.ProcessEnv;
  for (let i = 0; i < 20; i++) recordPersonPrompt('R', `pre ${i}`, new Date(T0 + i), env);
  return { tmp, env };
}

async function twoWindows(mode: string): Promise<{ words: string[]; env: NodeJS.ProcessEnv; tmp: string; reason: string }> {
  const { tmp, env } = fullStore();
  const a = spawnWriter('R', tmp, 1, mode, T0 + 1000);
  const reached = await a.ready();
  if (reached) recordPersonPrompt('R', 'window B', new Date(T0 + 2000), env);
  if (reached) await a.go();
  const res = await a.done;
  const reason = reached ? '' : `window A exited ${res.code} before its stop: ${res.stderr.trim().split('\n').slice(-3).join(' | ')}`;
  if (res.code !== 0 && reached) assert(false, 'window A exits 0', res.stderr);
  return { words: readPersonPrompts('R', env).map(r => r.words), env, tmp, reason };
}

console.error('\n📋 E-1: B saves while A is stopped before its first write');
{
  const r = await twoWindows('first-write');
  assert(r.words.includes('window B'), `window B's record is read back`, r.reason || `LOST window B; records: ${JSON.stringify(r.words.slice(-3))}`);
  assert(r.words.includes(`rec ${T0 + 1000}`), `window A's record is read back`, r.reason || `LOST window A`);
}

console.error('\n📋 E-2: B saves while A is stopped before its first delete');
{
  const r = await twoWindows('first-delete');
  assert(r.reason === '', 'window A reaches its first delete', r.reason);
  assert(r.words.includes('window B') && r.words.includes(`rec ${T0 + 1000}`), 'both new records are read back', JSON.stringify(r.words.slice(-3)));
  const dir = join(markerDir(r.env), 'kg-person-R.d');
  let files: string[] = [];
  try { files = readdirSync(dir); } catch { /* no folder: asserted below */ }
  assert(files.filter(f => f.endsWith('.json') && !f.startsWith('.tmp-')).length === 20, 'the folder holds exactly 20 record files', `${files.length} entries`);
}

console.error(`\nperson-race-test: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
