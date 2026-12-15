#!/usr/bin/env npx tsx
/**
 * Urgent work (Epic knowle-0579qjm): Part A the person record and the `kg context` hook; Part B `kg pr new --urgent`;
 * Part C `kg pr review --person` and the gate rules U1/U2; Part D the status and prime line. Scratch repos, no daemon.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { spawnSync } from 'child_process';
import { TSX, CLI } from './fixtures/pr-fixture.js';
import { declaresUrgent, isAgentEnvelope, personFile, recordPersonPrompt, readPersonPrompts, latestUrgent, latestAfter, URGENT_WINDOW_MS, MAX_RECORDS } from '../src/pr/person-prompt.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const tmp = mkdtempSync(join(tmpdir(), 'kg-urgent-'));
const marks = join(tmp, 'tmp');
const sessions = join(tmp, 'sessions');
mkdirSync(marks, { recursive: true });
mkdirSync(sessions, { recursive: true });
const env = { TMPDIR: marks } as NodeJS.ProcessEnv;

console.error('\n📋 Part A: the person record (T-1.1)');
{
  assert(declaresUrgent('this is urgent, fix the login'), 'the word "urgent" declares');
  assert(declaresUrgent('URGENT: prod is down') && declaresUrgent('please do it, urgent.'), 'case and punctuation do not matter');
  assert(declaresUrgent('/kg-work urgent fix the crash'), '`/kg-work urgent` declares');
  assert(!declaresUrgent('this is urgently needed') && !declaresUrgent('a nonurgent chore') && !declaresUrgent('fix the login'), 'urgently, nonurgent and plain prompts do not (E-1)');

  assert(isAgentEnvelope('<teammate-message teammate_id="x">urgent</teammate-message>') && isAgentEnvelope('  <task-notification>urgent') && !isAgentEnvelope('urgent <b>'), 'an agent or harness envelope is not the person');
  recordPersonPrompt('agent-only', '<teammate-message teammate_id="x">this is urgent</teammate-message>', new Date(), env);
  assert(readPersonPrompts('agent-only', env).length === 0, 'an envelope is never recorded (BR-1)');

  const t0 = new Date('2026-12-15T10:00:00Z');
  assert(readPersonPrompts('lead-1', env).length === 0 && latestUrgent('lead-1', t0, env) === null, 'no file reads as no record (E-6)');
  recordPersonPrompt('lead-1', 'fix the login, urgent', t0, env);
  const rec = readPersonPrompts('lead-1', env);
  assert(rec.length === 1 && rec[0].urgent === true && rec[0].words === 'fix the login, urgent' && rec[0].at === t0.toISOString() && /^[0-9a-f]{64}$/.test(rec[0].sha256), 'one record: words, time, sha256, urgent flag (R-1)');
  recordPersonPrompt('lead-1', 'ok merge', new Date(t0.getTime() + 60_000), env);
  assert(readPersonPrompts('lead-1', env).length === 2 && readPersonPrompts('lead-1', env)[1].urgent === false, 'a plain prompt is recorded, not flagged');
  recordPersonPrompt('lead-1', 'x'.repeat(900), new Date(t0.getTime() + 120_000), env);
  assert(readPersonPrompts('lead-1', env)[2].words.length === 500, 'the words are cut to 500 characters');
  for (let i = 0; i < 30; i++) recordPersonPrompt('lead-1', `p${i}`, new Date(t0.getTime() + 200_000 + i), env);
  const all = readPersonPrompts('lead-1', env);
  assert(all.length === MAX_RECORDS && all[all.length - 1].words === 'p29', `only the last ${MAX_RECORDS} records are kept`);

  recordPersonPrompt('lead-2', 'urgent: other lead', t0, env);
  assert(latestUrgent('lead-2', new Date(t0.getTime() + URGENT_WINDOW_MS - 1000), env)?.words === 'urgent: other lead', 'an urgent record is found inside the 30 minute window');
  assert(latestUrgent('lead-2', new Date(t0.getTime() + URGENT_WINDOW_MS + 1000), env) === null, 'and not after it (E-2)');
  assert(latestUrgent('lead-3', t0, env) === null, 'another root session has no record (E-2)');
  assert(latestAfter('lead-2', t0.toISOString(), env) === null && latestAfter('lead-2', new Date(t0.getTime() - 1).toISOString(), env)?.words === 'urgent: other lead', 'latestAfter wants a strictly newer record');
  writeFileSync(personFile('broken', env), '{not json\n');
  assert(readPersonPrompts('broken', env).length === 0, 'a broken record file reads as no record (E-6)');
}

console.error('\n📋 Part A: the kg context hook writes the record (R-1)');
{
  const proj = join(tmp, 'proj');
  mkdirSync(join(proj, '.knowledge-graph'), { recursive: true });
  writeFileSync(join(proj, '.knowledge-graph', 'config.json'), JSON.stringify({ project_id: 'u', project_name: 'u' }));
  const hook = (sid: string, prompt: string) => spawnSync(TSX, [CLI, 'context'], {
    cwd: proj, encoding: 'utf-8', input: JSON.stringify({ session_id: sid, prompt }),
    env: { ...process.env, TMPDIR: marks, KG_SESSIONS_DIR: sessions, CLAUDE_CODE_SESSION_ID: '', CLAUDE_PROJECT_DIR: '' },
  });
  let r = hook('hs-1', 'ok merge');
  const rec = readPersonPrompts('hs-1', env);
  assert(r.status === 0 && rec.length === 1 && rec[0].words === 'ok merge' && !rec[0].urgent, 'a short prompt (skipped by the KG query) is still recorded', r.stderr);
  r = hook('hs-1', '/kg-work urgent login crashes');
  assert(readPersonPrompts('hs-1', env)[1]?.urgent === true, 'an urgent prompt is flagged');
  // a teammate prompt lands under the root: the dictionary says hs-2 belongs to hs-1
  writeFileSync(join(sessions, 'hs-1.json'), JSON.stringify({ id: 'hs-1' }));
  writeFileSync(join(sessions, 'hs-2.json'), JSON.stringify({ id: 'hs-2', parent_id: 'hs-1' }));
  hook('hs-2', 'a prompt typed in the teammate pane');
  assert(readPersonPrompts('hs-1', env).some(x => x.words.startsWith('a prompt typed in the teammate')), 'a prompt of a teammate pane is recorded under its lead\'s root');
}

rmSync(tmp, { recursive: true, force: true });
console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
