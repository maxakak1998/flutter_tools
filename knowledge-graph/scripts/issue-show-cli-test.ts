#!/usr/bin/env npx tsx
/**
 * kg issue show <ref> (Epic knowle-gmk6t27, item at; R-5, E-5). Built CLI (`npm run build` first), a temp daemon from dist/
 * with the fake Ollama (scripts/fixtures/pr-daemon.ts), a temp HOME. The CLI runs as an async child so the in-process fake
 * Ollama keeps answering the daemon.
 */
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from 'fs';
import { spawn } from 'child_process';
import { join } from 'path';
import { tmpdir } from 'os';
import { startTempDaemon } from './fixtures/pr-daemon.js';
import { endInput } from './fixtures/child-input.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const cliJs = join(import.meta.dirname, '..', 'dist', 'cli.js');
const root = realpathSync(mkdtempSync(join(tmpdir(), 'kg-issue-show-')));
process.env.HOME = join(root, 'home');
process.env.KG_SESSIONS_DIR = join(root, 'sessions');
delete process.env.CLAUDE_PROJECT_DIR;
mkdirSync(process.env.HOME, { recursive: true });
const proj = join(root, 'proj');
mkdirSync(join(proj, '.knowledge-graph'), { recursive: true });
writeFileSync(join(proj, '.knowledge-graph', 'config.json'), JSON.stringify({ version: 2, project_id: 'ish', project_name: 'ish', created_at: '2026-12-17T00:00:00Z', daemon: { port_range_start: 0, idle_timeout_ms: 600_000 }, overrides: {} }, null, 2) + '\n');

function kg(args: string[]): Promise<{ code: number; out: string; err: string }> {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, [cliJs, ...args], { cwd: proj, env: { ...process.env, CLAUDE_CODE_SESSION_ID: 'ish-session', KG_PUSH_NO_DEADLINE: '1', TMPDIR: join(root, 'tmp') } });
    let out = ''; let err = '';
    c.stdout.on('data', (d) => { out += d; });
    c.stderr.on('data', (d) => { err += d; });
    c.on('close', (code) => resolve({ code: code ?? -1, out, err }));
    endInput(c);
  });
}

const d = await startTempDaemon(proj);
try {
  const blocker = (await d.rpc('issue_create', { title: 'The blocking bead', description: 'blocks the other one' }) as any).issue_ref as string;
  const main = (await d.rpc('issue_create', { title: 'The shown bead', description: 'Line one of the bead text.\nLine two of the bead text.', priority: 'p1', blocked_by: [blocker] }) as any).issue_ref as string;
  const dec = await d.rpc('decision_record', { content: 'We decided to show beads in the terminal.', summary: 'show beads in the terminal', domain: 'cli', keywords: ['cli'], work: ['none'] }) as any;
  await d.rpc('issue_link', { issue_ref: main, chunk_id: dec.id });

  console.error('\n[case] a bead with a blocker and one linked decision');
  const r = await kg(['issue', 'show', main]);
  const lines = r.out.split('\n');
  assert(r.code === 0, 'exits 0', `${r.code} ${r.err.slice(-300)}`);
  assert(lines[0] === `${main} [open, p1] The shown bead`, 'line 1: ref, status, priority, title', lines[0]);
  assert(lines.includes(`blocked by: ${blocker}`), 'a "blocked by:" line names the blocker', r.out.slice(0, 400));
  assert(r.out.includes('Line one of the bead text.\nLine two of the bead text.'), 'the bead text follows');
  assert(lines.includes('linked:') && lines.some(l => l.startsWith(dec.id.slice(0, 8)) && l.includes('decision') && l.includes('show beads in the terminal')), 'the linked section lists the decision as "<id8> <category> <summary>"', r.out.slice(-300));

  console.error('\n[case] an unknown ref and no ref');
  const u = await kg(['issue', 'show', 'ish-nosuchref']);
  assert(u.code === 1 && u.err.includes('kg issue show: ish-nosuchref not found'), 'an unknown ref exits 1 and names it', `${u.code} ${u.err.slice(-200)}`);
  const n = await kg(['issue', 'show']);
  assert(n.code === 2 && n.err.includes('usage: kg issue show <ref>'), 'no ref exits 2 with the usage line', `${n.code} ${n.err.slice(-200)}`);
  const o = await kg(['issue', 'frobnicate']);
  assert(o.code === 2 && o.err.includes('usage: kg issue show <ref>'), 'another subcommand exits 2 with the usage line', `${o.code} ${o.err.slice(-200)}`);
} finally {
  await d.stop();
  rmSync(root, { recursive: true, force: true });
}
console.error(`\n${failed ? '❌' : '✅'} issue-show-cli-test: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
