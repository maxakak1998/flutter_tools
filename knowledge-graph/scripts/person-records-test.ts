#!/usr/bin/env npx tsx
/**
 * Person record store, one file per record (Epic knowle-o8vwrgn): names, cleanup, the reader and the failure edges.
 * Sandboxed: every case has its own TMPDIR. Child windows come from scripts/fixtures/person-writer.ts.
 *   E-3 two writers x 50 | E-4 inode and bytes kept | E-5 clock back and equal times | E-6 reader skips junk
 *   E-7 old file plus folder | E-8 read-only folder | E-9 envelope writes nothing | E-10 file vanishes under the reader
 *   E-11 a temporary file removed by another writer's cleanup
 */
import { appendFileSync, chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { createHash } from 'crypto';
import { markerDir } from '../src/consult-push.js';
import { personDir, personFile, readPersonPrompts, recordPersonPrompt } from '../src/pr/person-prompt.js';
import { spawnWriter } from './fixtures/person-writer.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const T0 = Date.parse('2026-12-17T10:00:00.000Z');
const NAME = /^\d{15}-[0-9a-f]{8}\.json$/;
const sandbox = (): { tmp: string; env: NodeJS.ProcessEnv } => {
  const tmp = mkdtempSync(join(tmpdir(), 'person-records-'));
  return { tmp, env: { TMPDIR: tmp } as NodeJS.ProcessEnv };
};
const records = (env: NodeJS.ProcessEnv, root = 'R'): string[] => { try { return readdirSync(personDir(root, env)).filter(f => NAME.test(f)).sort(); } catch { return []; } };
const all = (env: NodeJS.ProcessEnv, root = 'R'): string[] => { try { return readdirSync(personDir(root, env)).sort(); } catch { return []; } };
const fill = (env: NodeJS.ProcessEnv, n = 20, root = 'R', base = T0): void => { for (let i = 0; i < n; i++) recordPersonPrompt(root, `pre ${i}`, new Date(base + i), env); };
const oldLine = (words: string): string => `${JSON.stringify({ at: new Date(T0).toISOString(), words, sha256: createHash('sha256').update(words).digest('hex'), urgent: false })}\n`;
const writeRecord = (env: NodeJS.ProcessEnv, name: string, body: string, root = 'R'): void => { mkdirSync(personDir(root, env), { recursive: true }); writeFileSync(join(personDir(root, env), name), body); };
const validBody = (words: string): string => oldLine(words);

console.error('\n📋 E-3: two writers save 50 records each at the same time');
{
  const { tmp, env } = sandbox();
  const a = spawnWriter('R', tmp, 50, 'none', T0);
  const b = spawnWriter('R', tmp, 50, 'none', T0 + 25);
  const [ra, rb] = await Promise.all([a.done, b.done]);
  const printed = [...ra.stdout.split('\n'), ...rb.stdout.split('\n')].filter(Boolean).sort();
  assert(ra.code === 0 && rb.code === 0, 'both writers exit 0', `${ra.stderr}${rb.stderr}`);
  assert(printed.length === 100 && printed.every(n => NAME.test(n)), 'the helpers printed 100 record names', String(printed.length));
  const files = all(env);
  assert(files.length === 20 && !files.some(f => f.startsWith('.tmp-')), 'the folder holds 20 files and no temporary file', files.join(','));
  assert(JSON.stringify(files) === JSON.stringify(printed.slice(-20)), 'they are the 20 greatest of the 100 names');
}

console.error('\n📋 E-4: a save keeps every other record file as it was');
{
  const { env } = sandbox();
  fill(env);
  const before = new Map(records(env).map(f => [f, { ino: statSync(join(personDir('R', env), f)).ino, body: readFileSync(join(personDir('R', env), f), 'utf-8') }]));
  recordPersonPrompt('R', 'newest', new Date(T0 + 100), env);
  const after = records(env);
  assert(after.length === 20, 'the folder holds 20 record files', String(after.length));
  const same = after.filter(f => before.has(f)).every(f => statSync(join(personDir('R', env), f)).ino === before.get(f)!.ino && readFileSync(join(personDir('R', env), f), 'utf-8') === before.get(f)!.body);
  assert(after.filter(f => before.has(f)).length === 19 && same, 'the 19 older files keep inode and bytes');
}

console.error('\n📋 E-5: the clock goes back, or two records share one time (R-2)');
{
  const { env } = sandbox();
  fill(env, 5);
  recordPersonPrompt('R', 'back one hour', new Date(T0 - 3_600_000), env);
  let names = records(env);
  assert(names.length === 6 && readPersonPrompts('R', env).pop()?.words === 'back one hour', 'a record saved an hour back is read back last');
  assert(NAME.test(names[5]) && names[5] > names[4], 'its name is greater than every other name');
  recordPersonPrompt('R', 'same time 1', new Date(T0 + 500), env);
  recordPersonPrompt('R', 'same time 2', new Date(T0 + 500), env);
  names = records(env);
  const words = readPersonPrompts('R', env).map(r => r.words);
  assert(names[names.length - 1] > names[names.length - 2] && words.slice(-2).join('|') === 'same time 1|same time 2', 'equal times: the later save has the greater name and is read last');
  assert(readPersonPrompts('R', env)[6].at === new Date(T0 + 500).toISOString(), 'the record keeps its own time in `at`');
}

console.error('\n📋 E-6: the reader skips every name and file that is no record');
{
  const { env } = sandbox();
  writeRecord(env, '000000000000001-aaaaaaaa.json', validBody('first'));
  writeRecord(env, '000000000000002-bbbbbbbb.json', validBody('second'));
  writeRecord(env, '.tmp-000000000000003-cccccccc.json', validBody('temporary'));
  writeRecord(env, 'notes.txt', 'hello');
  writeRecord(env, '000000000000004-dddddddd.json', '');
  writeRecord(env, '000000000000005-eeeeeeee.json', '{not json');
  let words: string[] = [];
  let threw = false;
  try { words = readPersonPrompts('R', env).map(r => r.words); } catch { threw = true; }
  assert(!threw && words.join('|') === 'first|second', 'only the two valid records are returned', words.join('|'));
}

console.error('\n📋 E-7: the old file and the folder read as one list, old first');
{
  let { env } = sandbox();
  mkdirSync(markerDir(env), { recursive: true });
  for (let i = 0; i < 3; i++) appendFileSync(personFile('R', env), oldLine(`old ${i}`));
  writeRecord(env, '000000000000001-aaaaaaaa.json', validBody('new 0'));
  writeRecord(env, '000000000000002-bbbbbbbb.json', validBody('new 1'));
  assert(readPersonPrompts('R', env).map(r => r.words).join('|') === 'old 0|old 1|old 2|new 0|new 1', 'old file first, then the folder in name order');
  const bytes = readFileSync(personFile('R', env), 'utf-8');
  recordPersonPrompt('R', 'one more', new Date(T0), env);
  assert(readFileSync(personFile('R', env), 'utf-8') === bytes, 'a save leaves the old file as it was');
  assert(readPersonPrompts('R', env).map(r => r.words).slice(-1)[0] === 'one more', 'and the new record is read last');

  ({ env } = sandbox());
  mkdirSync(markerDir(env), { recursive: true });
  for (let i = 0; i < 25; i++) appendFileSync(personFile('R', env), oldLine(`old ${i}`));
  const w = readPersonPrompts('R', env).map(r => r.words);
  assert(w.length === 20 && w[0] === 'old 5' && w[19] === 'old 24', 'an old file with 25 lines and no folder reads as its last 20');

  ({ env } = sandbox());
  mkdirSync(markerDir(env), { recursive: true });
  for (let i = 0; i < 20; i++) appendFileSync(personFile('R', env), oldLine(`old ${i}`));
  for (let i = 0; i < 5; i++) writeRecord(env, `00000000000000${i}-aaaaaaa${i}.json`, validBody(`new ${i}`));
  const m = readPersonPrompts('R', env).map(r => r.words);
  assert(m.length === 20 && m[0] === 'old 5' && m[14] === 'old 19' && m.slice(15).join('|') === 'new 0|new 1|new 2|new 3|new 4', '20 old lines and 5 folder records read as the last 15 old, then the 5 new');
}

console.error('\n📋 E-8: a read-only marks folder costs the record, never a throw');
{
  const { env } = sandbox();
  mkdirSync(markerDir(env), { recursive: true });
  const dirMode = statSync(markerDir(env)).mode;
  chmodSync(markerDir(env), 0o500); // a folder that can be listed but not written
  let threw = false;
  try { recordPersonPrompt('R', 'cannot save', new Date(T0), env); } catch { threw = true; }
  const left = readdirSync(markerDir(env));
  chmodSync(markerDir(env), dirMode);
  assert(!threw && left.length === 0, 'no throw and nothing written', left.join(','));
}

console.error('\n📋 E-9: a teammate envelope message writes nothing');
{
  const { env } = sandbox();
  recordPersonPrompt('R', '<teammate-message teammate_id="t">close it</teammate-message>', new Date(T0), env);
  assert(all(env).length === 0, 'the record folder holds no file');
}

console.error('\n📋 E-10: a record file vanishes under the reader');
{
  const { tmp, env } = sandbox();
  fill(env);
  const before = new Set(readPersonPrompts('R', env).map(r => r.words));
  const r = await spawnWriter('R', tmp, 0, 'read-vanish', 0).done;
  let got: { words: string }[] = [];
  try { got = JSON.parse(r.stdout.trim().split('\n').pop() ?? '[]'); } catch { /* asserted below */ }
  assert(r.code === 0, 'the reader exits 0', r.stderr);
  const missing = [...before].filter(w => !got.some(g => g.words === w));
  assert(got.length === 19 && missing.length === 1, 'the other 19 records are returned and the removed one is missing', `${got.length} returned, ${missing.length} missing`);
  assert(records(env).length === 19, 'the folder holds the 19 left');
}

console.error('\n📋 E-11: another writer removes this writer\'s temporary file');
{
  const { tmp, env } = sandbox();
  fill(env);
  const a = spawnWriter('R', tmp, 1, 'first-rename', T0 + 1000);
  const reached = await a.ready();
  assert(reached, 'window A reaches its rename', reached ? '' : (await a.done).stderr);
  if (reached) {
    for (let i = 0; i < 20; i++) recordPersonPrompt('R', `later ${i}`, new Date(T0 + 5000 + i), env);
    await a.go();
    const res = await a.done;
    assert(res.code === 0, 'window A exits 0', res.stderr);
    const files = all(env);
    const words = readPersonPrompts('R', env).map(r => r.words);
    assert(files.length === 20 && !files.some(f => f.startsWith('.tmp-')), 'the folder holds 20 files and no temporary file', files.join(','));
    assert(words.length === 20 && words.every((w, i) => w === `later ${i}`), 'they are the 20 later records');
  }
}

console.error(`\nperson-records-test: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
