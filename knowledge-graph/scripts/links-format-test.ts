#!/usr/bin/env npx tsx

/**
 * KG links L1: the `Refs:` line of `kg prime` (spec docs/superpowers/specs/2026-12-09-kg-links-design.md 7.4).
 * Part A: pure (source). Part B: built dist/ daemon + `node dist/cli.js prime` in a temp project
 * (no Ollama: state_* never embeds). Run `npm run build` (under /tmp/kg-build.lock) before Part B.
 * Later sub-projects add the JSON/text shapes of section 7 here.
 */

import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { randomUUID } from 'crypto';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import { refsPrimeLine } from '../src/links/format.js';
import { currentIssueFromRows } from '../src/tools/state-context.js';
import { ensureDaemon } from '../dist/daemon-manager.js';
import { loadConfig } from '../dist/config.js';
import { rpcCall } from '../dist/client.js';
import { startFakeOllama } from './fake-ollama.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ok   ${name}`); passed++; }
  else { console.error(`  FAIL ${name}${detail ? ` -- ${detail}` : ''}`); failed++; }
}

const repoRoot = join(fileURLToPath(import.meta.url), '..', '..');
const cliJs = join(repoRoot, 'dist', 'cli.js');

function partA(): void {
  console.error('\n[Part A] pure');
  assert(refsPrimeLine('upcozm-a3f9k2x') === 'Commits on this branch end with: Refs: upcozm-a3f9k2x', 'prime line text, byte for byte');
  assert(currentIssueFromRows([{ refs: ['x'] }, { refs: ['current_issue:kgt-1111111'] }]) === 'kgt-1111111', 'finds the newest marker past rows without one');
  assert(currentIssueFromRows([{ refs: ['current_issue:'] }, { refs: ['current_issue:kgt-1111111'] }]) === null, 'a newer empty marker clears the anchor');
  assert(currentIssueFromRows([]) === null, 'no rows, no anchor');
}

function makeProject() {
  const projectDir = mkdtempSync(join(tmpdir(), 'kg-links-prime-'));
  const kgDir = join(projectDir, '.knowledge-graph');
  mkdirSync(join(kgDir, 'data'), { recursive: true });
  const config = {
    version: 1, project_id: randomUUID(), project_name: 'links-format-test', created_at: new Date().toISOString(),
    daemon: { port_range_start: 0, idle_timeout_ms: 60_000 }, overrides: {},
  };
  const configPath = join(kgDir, 'config.json');
  writeFileSync(configPath, JSON.stringify(config, null, 2) + '\n');
  return {
    projectId: config.project_id, projectName: config.project_name, projectDir, kgDir,
    dbPath: join(kgDir, 'data', 'knowledge'), configPath,
    daemonPortFile: join(kgDir, 'daemon.port'), daemonPidFile: join(kgDir, 'daemon.pid'), config,
  };
}

function prime(projectDir: string, sessionId: string): string {
  const out = execFileSync(process.execPath, [cliJs, 'prime'], {
    input: JSON.stringify({ source: 'compact', session_id: sessionId }),
    cwd: projectDir,
    encoding: 'utf-8',
    env: { ...process.env, KG_SESSIONS_DIR: join(projectDir, '.sessions'), CLAUDE_PROJECT_DIR: projectDir },
  });
  // The hook JSON is the last stdout line that starts with '{' (be robust to any extra stdout line).
  const json = out.trim().split('\n').filter((l) => l.startsWith('{')).pop() ?? '{}';
  return (JSON.parse(json).hookSpecificOutput?.additionalContext ?? '') as string;
}

async function partB(): Promise<void> {
  console.error('\n[Part B] dist daemon + kg prime');
  const project = makeProject();
  // Sync files for three beads; the daemon may import them, so it embeds through a fake Ollama.
  const chunksDir = join(project.kgDir, 'sync', 'chunks');
  mkdirSync(chunksDir, { recursive: true });
  const bead = (ref: string, status: string) => writeFileSync(join(chunksDir, `sync-${ref}.json`), JSON.stringify({
    category: 'issue', content: `bead ${ref}`, summary: `bead ${ref}`, domain: 'links', keywords: ['links'], importance: 'medium',
    issue_ref: ref, issue_status: status, issue_priority: 'p2', blocked_by: [], attachment_refs: [], entities: [], tags: [],
    layer: 'core-knowledge', lifecycle: 'active', source: '', sync_id: `sync-${ref}`, version: 1,
    created_at: '2026-12-09T00:00:00.000Z', updated_at: '2026-12-09T00:00:00.000Z',
  }, null, 2));
  bead('kgt-abc1234', 'open');
  bead('kgt-cls1234', 'closed');
  const fake = await startFakeOllama();
  // Never touch the real ~/.knowledge-graph/sessions/ (the forked daemon inherits this env).
  process.env.KG_SESSIONS_DIR = join(project.projectDir, '.sessions');
  let url: string | null = null;
  try {
    const config = loadConfig();
    config.ollama.url = fake.url;
    url = await ensureDaemon(project as any, config);
    await rpcCall(url, 'state_set_context', {
      client_session_id: 'S1', session_id: 'S1', focus: 'working kgt-abc1234', current_issue: 'kgt-abc1234',
    });
    const anchored = prime(project.projectDir, 'S1');
    assert(anchored.includes('Commits on this branch end with: Refs: kgt-abc1234'), 'an anchored session gets the Refs line', anchored.slice(-400));
    const plain = prime(project.projectDir, 'S2');
    assert(!plain.includes('Commits on this branch end with:'), 'a session with no current_issue gets no Refs line');
    await rpcCall(url, 'state_set_context', { client_session_id: 'S3', session_id: 'S3', focus: 'closed one', current_issue: 'kgt-cls1234' });
    assert(!prime(project.projectDir, 'S3').includes('Commits on this branch end with:'), 'WT-10: no Refs line when the anchored bead is closed');
    await rpcCall(url, 'state_set_context', { client_session_id: 'S4', session_id: 'S4', focus: 'deleted one', current_issue: 'kgt-del1234' });
    assert(!prime(project.projectDir, 'S4').includes('Commits on this branch end with:'), 'WT-10: no Refs line when the anchored bead is deleted (absent from the sync folder)');
  } finally {
    if (url) { try { await fetch(`${url}/rpc/shutdown`, { method: 'POST', signal: AbortSignal.timeout(1500) }); } catch { /* ignore */ } }
    await fake.close();
    // The daemon may still write (shutdown flush) for a moment: retry ENOTEMPTY instead of failing.
    rmSync(project.projectDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

async function main(): Promise<void> {
  console.error('KG links L1: prime Refs line test');
  console.error('='.repeat(50));
  partA();
  await partB();
  console.error('='.repeat(50));
  console.error(`\nResults: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}
main().catch((e) => { console.error('Fatal error:', e); process.exit(1); });
