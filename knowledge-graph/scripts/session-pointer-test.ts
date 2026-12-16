#!/usr/bin/env npx tsx

/**
 * Pointer guard test (R-1, R-2, E-1 to E-4, E-46): only a REAL session start (hook input with
 * transcript_path = <session_id>.jsonl, session without parent_id) moves the per-process pointer.
 * A hand-run `kg prime` registers its session but never steals the pointer, so the lead's next
 * /clear still chains to the lead's own root and keeps its goal and rules.
 * Runs the BUILT dist/cli.js; every path is a temp folder (KG_SESSIONS_DIR), nothing real is touched.
 */

import { join } from 'path';
import { fileURLToPath } from 'url';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
import { spawnSync } from 'child_process';

let passed = 0;
let failed = 0;
function assert(ok: boolean, name: string, detail?: string): void {
  if (ok) { console.error(`  ✅ ${name}`); passed++; } else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const repoRoot = join(fileURLToPath(import.meta.url), '..', '..');
const cliJs = join(repoRoot, 'dist', 'cli.js');
const proj = mkdtempSync(join(tmpdir(), 'kg-ptr-proj-'));
mkdirSync(join(proj, '.knowledge-graph'), { recursive: true });
writeFileSync(join(proj, '.knowledge-graph', 'config.json'), JSON.stringify({ project_id: 'ptr-test', project_name: 'ptr-test' }), 'utf-8');
const sdir = join(proj, '.sessions');

function run(args: string[], stdin: string, env: Record<string, string> = {}) {
  const e: Record<string, string | undefined> = { ...process.env, KG_SESSIONS_DIR: sdir, CLAUDE_CODE_MESSAGING_SOCKET: '/tmp/x/123.sock', ...env };
  delete e.TMUX_PANE;
  delete e.CLAUDE_CODE_SESSION_ID;
  const r = spawnSync(process.execPath, [cliJs, ...args], { input: stdin, cwd: proj, encoding: 'utf-8', env: e as NodeJS.ProcessEnv });
  return { out: r.stdout ?? '', err: r.stderr ?? '', code: r.status };
}
const real = (source: string, id: string) => JSON.stringify({ source, session_id: id, transcript_path: `/tmp/projects/${id}.jsonl` });
const hand = (source: string, id: string) => JSON.stringify({ source, session_id: id });
const pointer = (key = 'pid-123') => { try { return readFileSync(join(sdir, '.proc', key), 'utf-8').trim(); } catch { return ''; } };
const rec = (id: string): Record<string, unknown> | null => { try { return JSON.parse(readFileSync(join(sdir, `${id}.json`), 'utf-8')); } catch { return null; } };

console.error('\nPointer guard');
run(['prime'], real('startup', 'lead-1'));
assert(pointer() === 'lead-1', 'a real start sets the pointer');

// E-1 + R-2: a hand-run prime with another id keeps the lead's pointer; the next real /clear links to the lead
run(['prime'], hand('startup', 'gate-d-t2f17'));
assert(pointer() === 'lead-1', 'E-1: a hand-run prime (no transcript_path) keeps the lead id in the pointer', `pointer=${pointer()}`);
assert(rec('gate-d-t2f17')?.status === 'active', 'the hand-run session is still registered');
run(['prime'], real('clear', 'lead-2'));
assert(rec('lead-2')?.continues_id === 'lead-1', 'R-2: the /clear successor continues the lead root', `continues_id=${rec('lead-2')?.continues_id}`);
assert(pointer() === 'lead-2', 'the pointer follows the real /clear');

// E-3: transcript_path of another session
run(['prime'], JSON.stringify({ source: 'startup', session_id: 'other-1', transcript_path: '/tmp/projects/lead-2.jsonl' }));
assert(pointer() === 'lead-2', 'E-3: a transcript_path naming another session leaves the pointer');

// E-2: a real start of a session whose record has parent_id does not move the pointer
writeFileSync(join(sdir, 'tm-1.json'), JSON.stringify({ id: 'tm-1', parent_id: 'lead-1', status: 'active' }), 'utf-8');
run(['prime'], real('resume', 'tm-1'));
assert(pointer() === 'lead-2', 'E-2: a known teammate (parent_id) start leaves the pointer');

// E-4 + E-46: one pane T1, /clear, T2, /clear, T3 (same process key, own key from the lead's)
const tm = { CLAUDE_CODE_MESSAGING_SOCKET: '/tmp/x/777.sock' };
run(['prime'], real('startup', 'T1'), tm);
writeFileSync(join(sdir, 'T1.json'), JSON.stringify({ ...(rec('T1') ?? { id: 'T1' }), parent_id: 'lead-1' }), 'utf-8');
run(['prime'], real('clear', 'T2'), tm);
run(['prime'], real('clear', 'T3'), tm);
assert(pointer('pid-777') === 'T3', 'E-46: the pointer ends on T3', `pointer=${pointer('pid-777')}`);
assert(rec('T2')?.parent_id === 'lead-1' && rec('T2')?.continues_id === undefined, 'E-4: T2 stays a teammate of the root');
assert(rec('T3')?.parent_id === 'lead-1' && rec('T3')?.continues_id === undefined, 'E-46: T3 stays a teammate of the same root');

console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
