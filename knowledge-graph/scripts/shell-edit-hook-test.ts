#!/usr/bin/env npx tsx
/**
 * The KG block after a shell edit (Epic knowle-p4knd8w, R-5, E-5, dogfood item 6): `kg goal post-shell` (PostToolUse on Bash) shows the
 * block of each tracked file a shell command changed, once per agent and file; nothing for a command that changed nothing, and no
 * error for a folder that is not a repository. Built CLI, a scratch repository with one bead that has a commit on lib/a.dart.
 * Usage: npx tsx scripts/shell-edit-hook-test.ts  (needs npm run build)
 */
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { spawnSync } from 'child_process';
import { makeRepo, commitAll } from './fixtures/pr-git.js';
import { writeExe } from './fixtures/exe.js';

let passed = 0, failed = 0;
const assert = (ok: boolean, name: string, d?: string) => { if (ok) { console.error(`  ✅ ${name}`); passed++; } else { console.error(`  ❌ ${name}${d ? ` — ${d}` : ''}`); failed++; } };

const CLI = new URL('../dist/cli.js', import.meta.url).pathname;
const repo = makeRepo('kg-post-shell-');
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'kg-post-shell-home-')));
try {
  const root = repo.root;
  mkdirSync(join(root, '.knowledge-graph', 'sync', 'chunks'), { recursive: true });
  mkdirSync(join(root, 'lib'), { recursive: true });
  writeFileSync(join(root, '.knowledge-graph', 'config.json'), JSON.stringify({ project_id: 'ps', project_name: 'ps' }));
  writeFileSync(join(root, '.knowledge-graph', 'sync', 'chunks', 'kg-ps1.json'), JSON.stringify({ issue_ref: 'kg-ps1', summary: 'Bead behind lib/a.dart', issue_status: 'open', category: 'issue' }));
  writeFileSync(join(root, 'lib', 'a.dart'), 'a0\n');
  writeFileSync(join(root, 'lib', 'b.dart'), 'b0\n');
  commitAll(root, 'feat: a and b\n\nRefs: kg-ps1');
  const env = { ...process.env, HOME: tmp, KG_SESSIONS_DIR: join(tmp, 'sessions'), TMPDIR: tmp, CLAUDE_PROJECT_DIR: root, OLLAMA_URL: 'http://127.0.0.1:9', KG_PUSH_NO_DEADLINE: '1' }; // the cases judge content, not the 2000 ms promise: no deadline, so speed cannot fail them
  const post = (session: string, cwd = root, agent?: string) => spawnSync(process.execPath, [CLI, 'goal', 'post-shell'], {
    cwd, env, encoding: 'utf-8',
    input: JSON.stringify({ session_id: session, cwd, ...(agent ? { agent_id: agent } : {}), tool_name: 'Bash', tool_input: { command: "sed -i '' s/a0/a1/ lib/a.dart" } }),
  });
  const ctx = (r: { stdout: string | null }): string => { try { return JSON.parse((r.stdout ?? '').trim().split('\n').pop() ?? '').hookSpecificOutput.additionalContext; } catch { return ''; } };

  console.error('\n📋 E-5: nothing changed, nothing printed');
  let r = post('PS1');
  assert(r.status === 0 && ctx(r) === '' && (r.stdout ?? '').trim() === '', 'a clean tree: exit 0, no output', JSON.stringify(r.stdout));

  console.error('\n📋 R-5: a shell command changed tracked files');
  appendFileSync(join(root, 'lib', 'a.dart'), 'a1\n');          // what `sed -i` or a formatter would do
  appendFileSync(join(root, 'lib', 'b.dart'), 'b1\n');
  r = post('PS1');
  const t1 = ctx(r);
  assert(r.status === 0 && t1.includes('lib/a.dart') && t1.includes('lib/b.dart') && t1.includes('kg-ps1'), 'the block of each changed file, with its bead', JSON.stringify({ t1, err: r.stderr?.slice(-200) }));
  assert(JSON.parse((r.stdout ?? '').trim().split('\n').pop()!).hookSpecificOutput.hookEventName === 'PostToolUse', 'it is a PostToolUse context');
  r = post('PS1');
  assert(ctx(r) === '', 'R-5: the same files again to the same agent: nothing (not shown twice)', ctx(r));
  r = post('PS1', root, 'ag1');
  assert(ctx(r).includes('lib/a.dart'), 'another agent of the session is shown the block once', ctx(r));

  console.error('\n📋 R-5: a command run in a linked worktree');
  const wt = join(tmp, 'wt');
  spawnSync('git', ['-C', root, 'worktree', 'add', '-q', '-b', 'feat/wt', wt], { encoding: 'utf-8' });
  appendFileSync(join(wt, 'lib', 'a.dart'), 'worktree edit\n');
  r = post('PS3', wt);
  assert(ctx(r).includes('lib/a.dart') && ctx(r).includes('kg-ps1'), 'the block of a file changed in the worktree, with the main KG bead', JSON.stringify({ t: ctx(r), err: r.stderr?.slice(-200) }));

  console.error('\n📋 R-8: without the no-deadline switch the file list is still cut after 5 s (E-13)');
  {
    // A git whose `status` call hangs 20 s, far past the 5 s cut and under runGit's own 30 s limit: only the cut ends it, and
    // the cut kills the wrapper's shell before it can log its end. Every other git call runs the real git at once.
    const realGit = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf-8' }).stdout.trim();
    const bin = join(tmp, 'slowgit');
    const log = join(tmp, 'slowgit.log');
    writeExe(join(bin, 'git'), `#!/bin/sh\ncase "$*" in *"status --porcelain"*) echo start >> ${log}; sleep 20; echo end >> ${log};; esac\nexec "${realGit}" "$@"\n`);
    const { KG_PUSH_NO_DEADLINE: _off, ...cutEnv } = env;
    const input = JSON.stringify({ session_id: 'PS4', cwd: root, tool_name: 'Bash', tool_input: { command: "sed -i '' s/a0/a1/ lib/a.dart" } });
    const cut = spawnSync(process.execPath, [CLI, 'goal', 'post-shell'], { cwd: root, env: { ...cutEnv, PATH: `${bin}:${process.env.PATH}` }, encoding: 'utf-8', input });
    const logged = existsSync(log) ? readFileSync(log, 'utf-8').split('\n').filter(Boolean) : [];
    assert(cut.status === 0 && ctx(cut) === '' && (cut.stdout ?? '').trim() === '', 'the default cut is kept: exit 0 and an empty block', JSON.stringify({ status: cut.status, out: cut.stdout, err: cut.stderr?.slice(-200) }));
    assert(logged.join(',') === 'start', 'the slow git was started and cut before it ended (only a cut gives start without end)', logged.join(','));
  }

  console.error('\n📋 E-5: no error outside a repository');
  const plain = join(tmp, 'plain');
  mkdirSync(plain);
  r = spawnSync(process.execPath, [CLI, 'goal', 'post-shell'], { cwd: plain, env: { ...env, CLAUDE_PROJECT_DIR: plain }, input: JSON.stringify({ session_id: 'PS2', cwd: plain, tool_input: { command: 'ls' } }), encoding: 'utf-8' });
  assert(r.status === 0 && (r.stdout ?? '').trim() === '', 'a folder with no KG project: exit 0, silent', `${r.status} ${r.stdout}${r.stderr}`);
} finally { repo.cleanup(); rmSync(tmp, { recursive: true, force: true }); }
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
